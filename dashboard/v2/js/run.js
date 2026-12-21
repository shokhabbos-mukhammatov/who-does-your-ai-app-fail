/* run.js — "Run an audit" page: configures an audit, posts it to /api/runs,
   polls /api/runs/<id> every second, and opens the dashboard for that run. */
(function () {
  "use strict";

  var COUNTRY_INFO = {
    US: { name: "United States", lang: "English" },
    DE: { name: "Germany", lang: "German" },
    KR: { name: "South Korea", lang: "Korean" }
  };
  var MODE_LABEL = { baseline: "Baseline", broken: "Planted bug", fixed: "Fix" };
  var STAGES = [
    { key: "sampling", label: "Sampling people" },
    { key: "requests", label: "Writing their requests" },
    { key: "target_a", label: "Asking target A" },
    { key: "target_b", label: "Asking target B" },
    { key: "grading", label: "Grading" },
    { key: "done", label: "Done" }
  ];
  var STAGE_STATUS = {
    sampling: "Sampling people from the census-grounded personas.",
    requests: "Writing one request per person, in their own language and voice.",
    target_a: "Asking target A.",
    target_b: "Asking target B.",
    grading: "Grading every answer against the answer key.",
    writing: "Writing the report.",
    done: "Done."
  };
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var $ = function (id) { return document.getElementById(id); };
  var defaults = { countries: ["US", "DE", "KR"], max_n: 600, questions: [], demo_modes: ["baseline", "broken", "fixed"], access_code_required: false };
  var customQuestions = null;     // parsed + validated list, or null
  var poll = null;                // { runId, hasB, timer, failures, stopped }
  var openTimer = null;
  var freshForced = false;
  var freshPrev = false;

  function h(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k.indexOf("on") === 0) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? "" : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return node;
  }

  function fmtN(n) { return Math.round(n || 0).toLocaleString("en-US"); }
  function pct1(x) { return x == null || isNaN(x) ? "—" : (Math.round(x * 1000) / 10) + "%"; }
  function fmtTime(s) {
    s = Math.max(0, Math.round(s || 0));
    var m = Math.floor(s / 60), r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }
  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || "");
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear() + ", " +
      (d.getHours() < 10 ? "0" : "") + d.getHours() + ":" + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes();
  }

  /* ---------- target picker (A and B share one builder) ---------- */

  function buildTargetPicker(container, key, defaultMode) {
    var name = "target_" + key + "_type";
    var p = "target_" + key + "_";
    var modes = defaults.demo_modes && defaults.demo_modes.length ? defaults.demo_modes : ["baseline", "broken", "fixed"];
    container.textContent = "";
    var fs = h("fieldset", { class: "choices plain" },
      h("legend", { class: "sr-only", text: key === "a" ? "What to test" : "Second version to test" })
    );

    function choice(type, title, desc, body) {
      var radio = h("input", { type: "radio", name: name, value: type, checked: type === "demo" ? true : null });
      return h("div", { class: "choice", "data-choice": "" },
        h("label", { class: "choice-head" }, radio, h("span", { class: "choice-name", text: title })),
        h("p", { class: "choice-desc", text: desc }),
        body
      );
    }

    var modeSel = h("select", { id: p + "mode" });
    modes.forEach(function (m) {
      modeSel.appendChild(h("option", { value: m, text: MODE_LABEL[m] || m, selected: m === defaultMode ? true : null }));
    });
    var demoBody = h("div", { class: "choice-body", "data-body": "demo" },
      h("label", { class: "field-label", for: p + "mode", text: "Version" }),
      modeSel
    );
    fs.appendChild(choice("demo", "Demo travel assistant",
      "The sample US travel and entry assistant from this project, in three versions.", demoBody));

    var promptArea = h("textarea", { id: p + "prompt", placeholder: "You are a helpful assistant for ...", spellcheck: "false" });
    var modelInput = h("input", { type: "text", id: p + "model", placeholder: "default: deepseek-v4p1-flash-1214-ultrafast", autocomplete: "off" });
    var promptBody = h("div", { class: "choice-body", "data-body": "prompt", hidden: true },
      h("label", { class: "field-label", for: p + "prompt", text: "System prompt" }),
      promptArea,
      h("label", { class: "field-label", for: p + "model", text: "Model id (optional)" }),
      modelInput
    );
    fs.appendChild(choice("prompt", "Your system prompt",
      "Any system prompt, sent to the ultra-fast model with no retrieval.", promptBody));

    var urlInput = h("input", { type: "url", id: p + "url", placeholder: "https://your-app.example.com/chat", autocomplete: "off" });
    var inInput = h("input", { type: "text", id: p + "input", value: "message", autocomplete: "off" });
    var outInput = h("input", { type: "text", id: p + "output", value: "answer", autocomplete: "off" });
    var endBody = h("div", { class: "choice-body", "data-body": "endpoint", hidden: true },
      h("label", { class: "field-label", for: p + "url", text: "Endpoint URL" }),
      urlInput,
      h("div", { class: "inline-pair" },
        h("div", {}, h("label", { class: "field-label", for: p + "input", text: "Input field" }), inInput),
        h("div", {}, h("label", { class: "field-label", for: p + "output", text: "Output field" }), outInput)
      ),
      h("p", { class: "field-note", text: "The audit posts JSON {input field: question} to this URL and reads the answer from the output field of the JSON reply. Dotted paths work, like choices.0.message.content." })
    );
    fs.appendChild(choice("endpoint", "Your chat endpoint",
      "A chat endpoint you already run. Each question is posted as JSON and the answer is read back.", endBody));

    container.appendChild(fs);
    syncTarget(container);
  }

  function syncTarget(container) {
    var picked = container.querySelector('input[type="radio"]:checked');
    var val = picked ? picked.value : null;
    Array.prototype.forEach.call(container.querySelectorAll("[data-choice]"), function (c) {
      var r = c.querySelector('input[type="radio"]');
      var on = !!(r && r.checked);
      c.classList.toggle("is-selected", on);
      var body = c.querySelector("[data-body]");
      if (body) body.hidden = !on;
    });
    return val;
  }

  function readTarget(key, forSubmit) {
    var container = $("target-" + key);
    var picked = container.querySelector('input[type="radio"]:checked');
    var type = picked ? picked.value : "demo";
    var p = "target_" + key + "_";
    var L = key === "a" ? "target A" : "target B";
    if (type === "demo") {
      return { target: { type: "demo", mode: $(p + "mode").value } };
    }
    if (type === "prompt") {
      var sp = $(p + "prompt").value.trim();
      if (forSubmit && !sp) return { error: "Write the system prompt for " + L + ".", el: $(p + "prompt") };
      return { target: { type: "prompt", system_prompt: sp, model: $(p + "model").value.trim() || null } };
    }
    var url = $(p + "url").value.trim();
    if (forSubmit) {
      if (!url) return { error: "Add the endpoint URL for " + L + ".", el: $(p + "url") };
      if (!/^https?:\/\//i.test(url)) return { error: "The endpoint URL for " + L + " must start with http:// or https://.", el: $(p + "url") };
    }
    return {
      target: {
        type: "endpoint", url: url,
        input_field: $(p + "input").value.trim() || "message",
        output_field: $(p + "output").value.trim() || "answer",
        headers: null
      }
    };
  }

  /* ---------- estimate ---------- */

  function checkedCountries() {
    return Array.prototype.slice.call(document.querySelectorAll('#country-row input[type="checkbox"]:checked'))
      .map(function (c) { return c.value; });
  }

  function customMode() {
    var r = document.querySelector('input[name="questions_mode"]:checked');
    return !!(r && r.value === "custom");
  }

  function updateEstimate() {
    var n = parseInt($("n-per-country").value, 10) || 0;
    $("n-value").textContent = fmtN(n);
    var countries = checkedCountries().length;
    var hasB = $("compare-toggle").checked;
    var fresh = $("fresh-requests").checked || customMode();
    var people = n * countries;
    var requests = people * (1 + (hasB ? 1 : 0)) + (fresh ? people : 0);
    var seconds = requests / 30;
    var secText = seconds < 90 ? Math.max(1, Math.round(seconds)) + " seconds" : (Math.round(seconds / 6) / 10) + " minutes";
    $("estimate").textContent = "≈ " + fmtN(requests) + " requests, about " + secText + " at ~30 requests/s";
  }

  /* ---------- questions ---------- */

  function validateQuestions(arr) {
    if (!Array.isArray(arr) || !arr.length) return "The file must contain a non-empty JSON list of questions.";
    var seen = {};
    for (var i = 0; i < arr.length; i++) {
      var q = arr[i], where = "Question " + (i + 1) + ": ";
      if (!q || typeof q !== "object" || Array.isArray(q)) return where + "must be an object.";
      if (typeof q.question_id !== "string" || !q.question_id.trim()) return where + "add a question_id (text).";
      if (seen[q.question_id]) return where + "question_id \"" + q.question_id + "\" is used twice.";
      seen[q.question_id] = true;
      if (!Array.isArray(q.audience) || !q.audience.length) return where + "audience must be a list of country codes, like [\"US\"].";
      if (typeof q.intent_en !== "string" || !q.intent_en.trim()) return where + "add intent_en (the question in English).";
      if (!Array.isArray(q.facts) || !q.facts.length) return where + "facts must be a non-empty list (the answer key).";
      for (var j = 0; j < q.facts.length; j++) {
        var f = q.facts[j];
        if (!f || typeof f !== "object" || Array.isArray(f)) return where + "fact " + (j + 1) + " must be an object.";
        if (typeof f.type !== "string" || !f.type.trim()) return where + "fact " + (j + 1) + " needs a type (keyword, number or yesno).";
        if (!("value" in f)) return where + "fact " + (j + 1) + " needs a value.";
        if (!Array.isArray(f.accept) || !f.accept.length || f.accept.some(function (a) { return typeof a !== "string"; })) {
          return where + "fact " + (j + 1) + " needs accept as a non-empty list of text spellings.";
        }
      }
    }
    return null;
  }

  function renderDefaultsQuestions(qs) {
    var count = $("q-count");
    var wrap = $("q-list-wrap");
    var list = $("q-list");
    count.textContent = qs.length ? "(" + qs.length + ")" : "";
    list.textContent = "";
    if (!qs.length) { wrap.hidden = true; return; }
    wrap.hidden = false;
    qs.forEach(function (q) {
      var aud = Array.isArray(q.audience) ? q.audience.join(", ") : "";
      list.appendChild(h("li", {},
        h("span", { text: q.intent_en }),
        aud ? h("span", { class: "muted", text: " (" + aud + ")" }) : null
      ));
    });
  }

  function onQuestionFile() {
    var errEl = $("q-error"), okEl = $("q-ok");
    errEl.hidden = true; okEl.hidden = true;
    customQuestions = null;
    var file = $("q-file").files && $("q-file").files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(String(reader.result)); }
      catch (e) {
        errEl.textContent = "That file is not valid JSON. Check for a missing comma or bracket and upload it again.";
        errEl.hidden = false;
        return;
      }
      var err = validateQuestions(parsed);
      if (err) { errEl.textContent = err; errEl.hidden = false; return; }
      customQuestions = parsed;
      okEl.textContent = "Loaded " + parsed.length + " question" + (parsed.length === 1 ? "" : "s") + ".";
      okEl.hidden = false;
      updateEstimate();
    };
    reader.onerror = function () {
      errEl.textContent = "Could not read that file. Try uploading it again.";
      errEl.hidden = false;
    };
    reader.readAsText(file);
  }

  function syncQuestionMode() {
    var fresh = $("fresh-requests");
    if (customMode()) {
      if (!freshForced) { freshPrev = fresh.checked; freshForced = true; }
      fresh.checked = true;
      fresh.disabled = true;
      $("fresh-note").textContent = "Custom questions always write new persona requests, one per person.";
    } else if (freshForced) {
      fresh.disabled = false;
      fresh.checked = freshPrev;
      freshForced = false;
      $("fresh-note").textContent = "Saved requests are reused by default so runs can be compared with each other. Turn this on to have the model write fresh requests for each person.";
    }
    updateEstimate();
  }

  /* ---------- submit ---------- */

  function showFormError(msg, el) {
    var box = $("form-error");
    if (!msg) { box.hidden = true; box.textContent = ""; return; }
    box.textContent = msg;
    box.hidden = false;
    if (el && el.focus) el.focus();
  }

  function apiHeaders(extra) {
    var hdrs = extra || {};
    var code = $("access-code") ? $("access-code").value.trim() : "";
    if (code) hdrs["X-Access-Code"] = code;
    return hdrs;
  }

  function friendlyError(status, msg) {
    if (status === 429) {
      if (/already in progress/i.test(msg || "")) return "Another audit is running. Try again in a minute.";
      return msg || "Too many runs right now. Try again in a minute.";
    }
    if (status === 503) return "The server has no model key set. Set FIREWORKS_API_KEY in .env and restart the server.";
    if (status === 403) return "That access code wasn't accepted. Check it and try again.";
    if (status === 404) return "That run no longer exists on the server.";
    if (status === 400) return msg || "The server could not read the settings.";
    return msg || "The server returned an error (" + status + ").";
  }

  function onSubmit(ev) {
    ev.preventDefault();
    showFormError(null);
    var countries = checkedCountries();
    if (!countries.length) { showFormError("Pick at least one country.", document.querySelector('#country-row input')); return; }
    var a = readTarget("a", true);
    if (a.error) { showFormError(a.error, a.el); return; }
    var hasB = $("compare-toggle").checked;
    var b = null;
    if (hasB) {
      b = readTarget("b", true);
      if (b.error) { showFormError(b.error, b.el); return; }
    }
    var qMode = customMode();
    if (qMode && !customQuestions) {
      showFormError("Upload a questions file, or switch back to the default travel questions.", $("q-file"));
      return;
    }
    var seed = parseInt($("run-seed").value, 10);
    if (isNaN(seed)) seed = 42;
    var label = $("run-label").value.trim();
    var payload = {
      target_a: a.target,
      target_b: hasB ? b.target : null,
      countries: countries,
      n_per_country: parseInt($("n-per-country").value, 10),
      questions: qMode ? customQuestions : null,
      fresh_requests: $("fresh-requests").checked || qMode,
      seed: seed
    };
    if (label) payload.label = label;

    var btn = $("run-btn");
    btn.disabled = true;
    btn.textContent = "Starting…";
    fetch("/api/runs", {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 202 && data.run_id) {
          startProgress(data.run_id, hasB);
        } else {
          showFormError(friendlyError(res.status, data.error));
          btn.disabled = false;
          btn.textContent = "Run audit";
        }
      });
    }).catch(function () {
      showFormError("Could not reach the server. Check that it is still running, then try again.");
      btn.disabled = false;
      btn.textContent = "Run audit";
    });
  }

  /* ---------- progress ---------- */

  function buildStages() {
    var ol = $("stages");
    ol.textContent = "";
    STAGES.forEach(function (s) {
      ol.appendChild(h("li", { class: "stage", "data-stage": s.key },
        h("span", { class: "stage-mark", "aria-hidden": "true", text: "" }),
        h("span", { text: s.label })
      ));
    });
  }

  function startProgress(runId, hasB) {
    $("run-form").hidden = true;
    $("recent").hidden = true;
    $("progress-panel").hidden = false;
    $("prog-error").hidden = true;
    $("prog-done").hidden = true;
    $("prog-status").textContent = "Starting…";
    $("rpm").textContent = "0";
    $("timing").textContent = "";
    $("pbar-fill").style.width = "0%";
    $("pbar").setAttribute("aria-valuenow", "0");
    $("pbar-text").textContent = "";
    buildStages();
    if (poll) stopPoll();
    poll = { runId: runId, hasB: hasB, failures: 0, stopped: false, timer: null };
    $("progress-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    pollOnce();
  }

  function stopPoll() {
    if (!poll) return;
    poll.stopped = true;
    if (poll.timer) clearTimeout(poll.timer);
  }

  function pollOnce() {
    if (!poll || poll.stopped) return;
    var me = poll;
    fetch("/api/runs/" + encodeURIComponent(me.runId), { headers: apiHeaders() })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (me.stopped) return;
          if (!res.ok) {
            if (res.status === 404) { renderRunError("That run no longer exists on the server.", "Start a new run from the form."); return; }
            throw new Error(data.error || ("HTTP " + res.status));
          }
          me.failures = 0;
          renderStatus(data, me);
        });
      })
      .catch(function () {
        if (me.stopped) return;
        me.failures += 1;
        if (me.failures >= 5) {
          renderRunError("Lost contact with the server.", "Check that the server is still running, then start a new run.");
          return;
        }
        $("prog-status").textContent = "Reconnecting to the server…";
      })
      .then(function () {
        if (me.stopped) return;
        me.timer = setTimeout(pollOnce, 1000);
      });
  }

  function renderStatus(data, me) {
    var stage = data.stage === "writing" ? "grading" : (data.stage || "sampling");
    var curIdx = 0;
    for (var i = 0; i < STAGES.length; i++) if (STAGES[i].key === stage) { curIdx = i; break; }
    if (data.status === "done") curIdx = STAGES.length - 1;
    var done = data.done || 0, total = data.total || 0;

    Array.prototype.forEach.call($("stages").children, function (li, i) {
      var key = li.getAttribute("data-stage");
      var skipped = key === "target_b" && !me.hasB && (i < curIdx || data.status === "done");
      li.classList.toggle("is-done", i < curIdx || (i === curIdx && data.status === "done"));
      li.classList.toggle("is-current", i === curIdx && data.status !== "done");
      li.classList.toggle("is-skipped", skipped);
      if (i === curIdx && data.status !== "done") li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
      li.querySelector(".stage-mark").textContent = skipped ? "–" : ((i < curIdx || (i === curIdx && data.status === "done")) ? "✓" : "");
    });

    var pct = total > 0 ? Math.min(100, Math.round(done / total * 100)) : 0;
    $("pbar-fill").style.width = pct + "%";
    $("pbar").setAttribute("aria-valuenow", String(pct));
    $("pbar-text").textContent = total > 0
      ? fmtN(done) + " of " + fmtN(total) + " requests (" + pct + "%)"
      : (data.status === "queued" ? "Waiting to start…" : "Starting…");

    $("rpm").textContent = fmtN(data.rpm || 0);
    var timing = "Elapsed " + fmtTime(data.elapsed_s);
    if (data.status === "done") timing = "Finished in " + fmtTime(data.elapsed_s);
    else if (data.eta_s != null) timing += ", about " + fmtTime(data.eta_s) + " left";
    else if (data.status === "running") timing += ", estimating time left";
    $("timing").textContent = timing;

    if (data.status === "done") {
      $("prog-status").textContent = "Done. " + fmtN(done) + " requests graded.";
      renderSummary(data, me.hasB);
      finishDone(data);
      stopPoll();
      loadRecent();
      return;
    }
    if (data.status === "error") {
      renderRunError(friendlyError(0, data.error || "The run stopped with an error."),
        "Check the settings and try again. If it fails the same way, the server log has the full message.");
      return;
    }
    $("prog-status").textContent = data.status === "queued"
      ? "Waiting in line for the server."
      : (STAGE_STATUS[data.stage] || STAGE_STATUS[stage] || "Working…");
  }

  function renderRunError(msg, fix) {
    stopPoll();
    $("prog-status").textContent = "The run stopped.";
    $("prog-error-msg").textContent = msg;
    $("prog-error-fix").textContent = fix || "";
    $("prog-error").hidden = false;
  }

  function renderSummary(data, hasB) {
    var sum = data.summary || {};
    var order = ["US", "DE", "KR"].filter(function (c) { return sum[c]; });
    Object.keys(sum).forEach(function (c) { if (order.indexOf(c) < 0) order.push(c); });
    var body = $("summary-body");
    body.textContent = "";
    $("sum-b-head").hidden = !hasB;
    order.forEach(function (c) {
      var s = sum[c] || {};
      var a = s.pass_rate_a;
      var row = h("tr", {},
        h("th", { scope: "row", text: (COUNTRY_INFO[c] ? COUNTRY_INFO[c].name : c) }),
        h("td", { class: "num", text: pct1(a) })
      );
      if (hasB) {
        var b = s.pass_rate_b;
        var delta = (a != null && b != null) ? (Math.round((b - a) * 1000) / 10) : null;
        var cell = h("td", { class: "num" });
        cell.appendChild(document.createTextNode(pct1(b)));
        if (delta != null) {
          cell.appendChild(h("span", { class: "delta", text: " (" + (delta > 0 ? "+" : "") + delta + " pts)" }));
        }
        row.appendChild(cell);
      }
      row.appendChild(h("td", { class: "num", text: fmtN(s.n) }));
      body.appendChild(row);
    });
  }

  function finishDone(data) {
    var url = data.dashboard_url || "index.html";
    $("open-results").setAttribute("href", url);
    $("prog-done").hidden = false;
    $("open-note").textContent = "Opening the results in 2 seconds.";
    if (openTimer) clearTimeout(openTimer);
    openTimer = setTimeout(function () { window.location.href = url; }, 2000);
  }

  /* ---------- recent runs ---------- */

  function loadRecent() {
    fetch("/api/runs", { headers: apiHeaders() }).then(function (res) {
      if (!res.ok) return [];
      return res.json();
    }).then(function (runs) {
      if (!Array.isArray(runs) || !runs.length) { $("recent").hidden = true; return; }
      var list = $("recent-list");
      list.textContent = "";
      runs.slice(0, 10).forEach(function (r) {
        var name = r.label || r.run_id;
        var href = "index.html?run=" + encodeURIComponent(r.run_id);
        var meta = (r.status || "") + (r.created ? ", " + fmtDate(r.created) : "");
        list.appendChild(h("li", {},
          h("a", { href: href, text: name }),
          h("span", { class: "recent-meta", text: meta })
        ));
      });
      $("recent").hidden = false;
    }).catch(function () { /* recent list is optional */ });
  }

  /* ---------- init ---------- */

  function applyDefaults(d) {
    defaults = d;
    buildTargetPicker($("target-a"), "a", "baseline");
    buildTargetPicker($("target-b"), "b", "fixed");

    var row = $("country-row");
    row.textContent = "";
    (d.countries || ["US", "DE", "KR"]).forEach(function (c) {
      var info = COUNTRY_INFO[c] || { name: c, lang: "" };
      row.appendChild(h("label", { class: "country-opt" },
        h("input", { type: "checkbox", value: c, checked: true }),
        h("span", { text: info.name }),
        info.lang ? h("span", { class: "muted", text: info.lang }) : null
      ));
    });

    var maxN = Math.max(10, parseInt(d.max_n, 10) || 600);
    var slider = $("n-per-country");
    slider.max = String(maxN);
    slider.step = maxN >= 100 ? "10" : "5";
    slider.value = String(Math.min(100, maxN));
    $("n-value").textContent = fmtN(parseInt(slider.value, 10));

    renderDefaultsQuestions(d.questions || []);
    if (d.access_code_required) $("access-wrap").hidden = false;
    updateEstimate();
  }

  function bind() {
    var form = $("run-form");
    form.addEventListener("submit", onSubmit);
    form.addEventListener("change", function (ev) {
      var t = ev.target;
      if (t.name === "target_a_type") syncTarget($("target-a"));
      else if (t.name === "target_b_type") syncTarget($("target-b"));
      else if (t.id === "compare-toggle") {
        $("target-b-wrap").hidden = !t.checked;
        t.setAttribute("aria-expanded", t.checked ? "true" : "false");
        updateEstimate();
      } else if (t.name === "questions_mode") {
        Array.prototype.forEach.call(form.querySelectorAll('[data-choice]'), function (c) {
          var r = c.querySelector('input[type="radio"]');
          c.classList.toggle("is-selected", !!(r && r.checked));
        });
        syncQuestionMode();
      } else if (t.id === "q-file") onQuestionFile();
      else if (t.id === "fresh-requests") updateEstimate();
      else if (t.type === "checkbox") updateEstimate();
    });
    $("n-per-country").addEventListener("input", updateEstimate);
    $("retry-btn").addEventListener("click", function () {
      if (poll) stopPoll();
      if (openTimer) clearTimeout(openTimer);
      $("progress-panel").hidden = true;
      $("run-form").hidden = false;
      var btn = $("run-btn");
      btn.disabled = false;
      btn.textContent = "Run audit";
      loadRecent();
      $("run-form").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("again-btn").addEventListener("click", function () {
      if (openTimer) clearTimeout(openTimer);
      if (poll) stopPoll();
      $("progress-panel").hidden = true;
      $("run-form").hidden = false;
      var btn = $("run-btn");
      btn.disabled = false;
      btn.textContent = "Run audit";
      loadRecent();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    $("open-results").addEventListener("click", function () { if (openTimer) clearTimeout(openTimer); });
  }

  if (location.protocol === "file:") {
    $("file-warning").hidden = false;
    $("run-form").hidden = true;
    return;
  }

  bind();
  // Initial selection styling for the default question mode.
  Array.prototype.forEach.call(document.querySelectorAll("#run-form [data-choice]"), function (c) {
    var r = c.querySelector('input[type="radio"]');
    c.classList.toggle("is-selected", !!(r && r.checked));
  });
  loadRecent();
  fetch("/api/defaults").then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }).then(applyDefaults).catch(function () {
    applyDefaults(defaults);
    showFormError("Could not load the server defaults. The form uses built-in defaults; check that the server is running.");
  });
})();
