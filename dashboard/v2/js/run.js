/* run.js — the front door: finding from /api/showcase, one-click live demo,
   custom builder, live crowd (700 ms poll), done dumbbell, recent runs. */
(function () {
  "use strict";

  var COUNTRY_INFO = {
    US: { name: "United States", short: "US", lang: "English", flag: "\uD83C\uDDFA\uD83C\uDDF8", seed: 11 },
    DE: { name: "Germany", short: "DE", lang: "German", flag: "\uD83C\uDDE9\uD83C\uDDEA", seed: 23 },
    KR: { name: "South Korea", short: "KR", lang: "Korean", flag: "\uD83C\uDDF0\uD83C\uDDF7", seed: 37 }
  };
  var MODE_LABEL = { baseline: "Baseline", broken: "Planted bug", fixed: "Fix" };
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var $ = function (id) { return document.getElementById(id); };
  var FALLBACK_DEFAULTS = { countries: ["US", "DE", "KR"], max_n: 100, questions: [], demo_modes: ["baseline", "broken", "fixed"], access_code_required: false };
  var defaults = FALLBACK_DEFAULTS;
  var customQuestions = null;
  var live = null;          // { runId, hasB, names, countries, n, timer, failures, stopped, grids, prevKeys, primed, ariaAt, ariaText }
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
  function fmtTime(s) {
    s = Math.max(0, Math.round(s || 0));
    var m = Math.floor(s / 60), r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }
  function relTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var s = Math.max(0, (Date.now() - d.getTime()) / 1000);
    if (s < 45) return "just now";
    if (s < 90) return "1 min ago";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    return d.getDate() + " " + MONTHS[d.getMonth()];
  }
  function joinList(arr) {
    if (arr.length <= 1) return arr.join("");
    if (arr.length === 2) return arr[0] + " and " + arr[1];
    return arr.slice(0, -1).join(", ") + " and " + arr[arr.length - 1];
  }
  function countryName(c) { return COUNTRY_INFO[c] ? COUNTRY_INFO[c].name : c; }
  function langOf(c) { return COUNTRY_INFO[c] ? COUNTRY_INFO[c].lang : c; }
  function speaker(c) { return langOf(c) + " speakers"; }

  /* ---------- opening: finding from /api/showcase ---------- */

  function renderShowcase(sc) {
    if (!sc || !sc.countries || !Object.keys(sc.countries).length) return;
    var keys = Object.keys(sc.countries);
    var order = ["US", "DE", "KR"].filter(function (c) { return sc.countries[c]; })
      .concat(keys.filter(function (c) { return ["US", "DE", "KR"].indexOf(c) < 0; }));
    var items = order.map(function (c) {
      var s = sc.countries[c] || {};
      var f = typeof s.fail_baseline === "number" ? s.fail_baseline : 0;
      var pass = Math.round((1 - f) * 100);
      return { c: c, lang: s.lang || langOf(c), failExact: f, fail: 100 - pass, pass: pass, n: s.n };
    });

    var h1 = $("finding");
    var lo = items[0], hi = items.reduce(function (m, it) { return it.failExact > m.failExact ? it : m; }, items[0]);
    h1.textContent = "The same travel assistant gets " + hi.lang + " speakers wrong " + hi.fail +
      "% of the time. " + lo.lang + " speakers: " + lo.fail + "%.";

    // One dot per person; wrong answers first so each cluster reads as a share.
    var svgNS = "http://www.w3.org/2000/svg", COLS = 40, STEP = 10, R = 3.6;
    var field = $("hero-dots");
    field.textContent = "";
    var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    items.forEach(function (it, ci) {
      var n = it.n || 0, wrong = Math.round(it.failExact * n), rows = Math.ceil(n / COLS);
      var svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", "0 0 " + (COLS * STEP) + " " + (rows * STEP));
      svg.setAttribute("class", "dots");
      svg.setAttribute("aria-hidden", "true");
      for (var i = 0; i < n; i++) {
        var c = document.createElementNS(svgNS, "circle");
        c.setAttribute("cx", (i % COLS) * STEP + STEP / 2);
        c.setAttribute("cy", Math.floor(i / COLS) * STEP + STEP / 2);
        c.setAttribute("r", R);
        c.setAttribute("class", i < wrong ? "d-wrong" : "d-right");
        if (!still) c.style.animationDelay = (ci * 120 + Math.floor(i / COLS) * 8) + "ms";
        svg.appendChild(c);
      }
      field.appendChild(h("div", {
        class: "cluster" + (it === hi ? " is-worst" : ""),
        "data-country": it.c,
        role: "img",
        "aria-label": it.lang + " speakers in " + countryName(it.c) + ": " + wrong + " of " + fmtN(n) + " got a wrong or incomplete answer"
      },
        h("div", { class: "cluster-head" },
          h("span", { class: "cluster-pct num", text: it.fail + "%" }),
          h("span", { class: "cluster-name", text: countryName(it.c) }),
          h("span", { class: "cluster-sub num", text: it.lang + ", " + wrong + " of " + fmtN(n) + " wrong" })
        ),
        svg
      ));
    });
    if (!still) field.classList.add("is-settling");

    var href = sc.dashboard_url || "index.html";
    var src = $("hero-source");
    src.textContent = "";
    src.appendChild(document.createTextNode(
      "Each dot is one synthetic person; blue dots got a wrong or incomplete answer. Baseline run of the US Travel & Entry Assistant, " + fmtN(sc.n_total || 0) + " questions" +
      (sc.requests_per_minute ? " at " + fmtN(sc.requests_per_minute) + " requests a minute" : "") + ". "
    ));
    src.appendChild(h("a", { href: href, text: "Read the full study" }));
    $("hero-fig").hidden = false;
  }

  function loadShowcase() {
    fetch("/api/showcase").then(function (r) { return r.ok ? r.json() : null; })
      .then(renderShowcase).catch(function () { /* keep the plain opening */ });
  }

  /* ---------- targets (A and B share one builder) ---------- */

  function buildTarget(container, key, defaultMode) {
    var p = "target_" + key + "_";
    var name = "target_" + key + "_type";
    var modes = defaults.demo_modes && defaults.demo_modes.length ? defaults.demo_modes : ["baseline", "broken", "fixed"];
    container.textContent = "";

    var typeSeg = h("div", { class: "seg", role: "radiogroup", "aria-label": key === "a" ? "What to test" : "Second version to test" });
    [["demo", "Demo assistant"], ["prompt", "System prompt"], ["endpoint", "Endpoint"]].forEach(function (o) {
      typeSeg.appendChild(h("label", {},
        h("input", { type: "radio", name: name, value: o[0], checked: o[0] === "demo" ? true : null }),
        h("span", { text: o[1] })
      ));
    });

    var modeSeg = h("div", { class: "seg seg-sm", role: "radiogroup", "aria-label": "Demo version" });
    modes.forEach(function (m) {
      modeSeg.appendChild(h("label", {},
        h("input", { type: "radio", name: "target_" + key + "_mode", value: m, checked: m === defaultMode ? true : null }),
        h("span", { text: MODE_LABEL[m] || m })
      ));
    });

    var demoBox = h("div", { class: "target-fields", "data-for": "demo" }, modeSeg);
    var promptBox = h("div", { class: "target-fields", "data-for": "prompt", hidden: true },
      h("label", { class: "field-label", for: p + "prompt", text: "System prompt" }),
      h("textarea", { id: p + "prompt", placeholder: "You are a helpful assistant for ...", spellcheck: "false" }),
      h("label", { class: "field-label", for: p + "model", text: "Model id (optional)" }),
      h("input", { type: "text", id: p + "model", placeholder: "default: deepseek-v4p1-flash-1214-ultrafast", autocomplete: "off" })
    );
    var endBox = h("div", { class: "target-fields", "data-for": "endpoint", hidden: true },
      h("label", { class: "field-label", for: p + "url", text: "Endpoint URL" }),
      h("input", { type: "url", id: p + "url", placeholder: "https://your-app.example.com/chat", autocomplete: "off" }),
      h("div", { class: "inline-pair" },
        h("div", {}, h("label", { class: "field-label", for: p + "input", text: "Input field" }), h("input", { type: "text", id: p + "input", value: "message", autocomplete: "off" })),
        h("div", {}, h("label", { class: "field-label", for: p + "output", text: "Output field" }), h("input", { type: "text", id: p + "output", value: "answer", autocomplete: "off" }))
      ),
      h("p", { class: "field-note", text: "We post JSON {input field: question} to this URL and read the answer from the output field of the JSON reply. Dotted paths work, like choices.0.message.content." })
    );

    container.appendChild(typeSeg);
    container.appendChild(demoBox);
    container.appendChild(promptBox);
    container.appendChild(endBox);
    syncTarget(container);
  }

  function syncTarget(container) {
    var picked = container.querySelector('input[type="radio"]:checked');
    var val = picked ? picked.value : "demo";
    Array.prototype.forEach.call(container.querySelectorAll("[data-for]"), function (box) {
      box.hidden = box.getAttribute("data-for") !== val;
    });
    return val;
  }

  function readTarget(key, forSubmit) {
    var container = $("target-" + key);
    var picked = container.querySelector('input[name="target_' + key + '_type"]:checked');
    var type = picked ? picked.value : "demo";
    var p = "target_" + key + "_";
    var L = key === "a" ? "target A" : "target B";
    if (type === "demo") {
      var m = container.querySelector('input[name="target_' + key + '_mode"]:checked');
      return { target: { type: "demo", mode: m ? m.value : "baseline" } };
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

  function targetName(key) {
    var t = readTarget(key, false).target;
    if (t.type === "demo") return MODE_LABEL[t.mode] || t.mode;
    return t.type === "prompt" ? "Your prompt" : "Your endpoint";
  }

  /* ---------- builder fields ---------- */

  function checkedCountries() {
    return Array.prototype.slice.call(document.querySelectorAll('#country-row input[type="checkbox"]:checked'))
      .map(function (c) { return c.value; });
  }
  function customMode() {
    var r = document.querySelector('input[name="questions_mode"]:checked');
    return !!(r && r.value !== "default");
  }
  function qMode() {
    var r = document.querySelector('input[name="questions_mode"]:checked');
    return r ? r.value : "default";
  }

  // One English question + comma-separated accepted spellings -> app/questions.json schema.
  function oneQuestion(q, factsText, countries) {
    q = (q || "").trim();
    var accept = (factsText || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    if (q.length < 10) return { error: "Write a question of at least 10 characters." , field: "q" };
    if (q.length > 300) return { error: "Keep the question under 300 characters.", field: "q" };
    if (!accept.length) return { error: "Add at least one thing a correct answer must mention, like $21.", field: "facts" };
    if (!countries.length) return { error: "Pick at least one country to ask.", field: "c" };
    return { questions: [{ question_id: "custom_1", audience: countries.slice(), intent_en: q,
      facts: [{ type: "keyword", value: accept[0], accept: accept }], source_url: "" }] };
  }
  function updateSliderFill() {
    var s = $("n-per-country");
    var min = parseFloat(s.min) || 0, max = parseFloat(s.max) || 100, v = parseFloat(s.value) || 0;
    s.style.setProperty("--pct", ((v - min) / Math.max(1, max - min) * 100) + "%");
  }
  function updateEstimate() {
    var n = parseInt($("n-per-country").value, 10) || 0;
    $("n-value").textContent = fmtN(n);
    updateSliderFill();
    var countries = checkedCountries().length;
    var hasB = $("compare-toggle").checked;
    var fresh = $("fresh-requests").checked || customMode();
    var people = n * countries;
    var requests = people * (1 + (hasB ? 1 : 0)) + (fresh ? people : 0);
    var seconds = requests / 30;
    var secText = seconds < 90 ? Math.max(1, Math.round(seconds)) + " seconds" : (Math.round(seconds / 6) / 10) + " minutes";
    $("estimate").textContent = "\u2248 " + fmtN(requests) + " requests, about " + secText + " at about 30 requests a second";
  }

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
    $("q-default-label").textContent = "Default travel questions" + (qs.length ? " (" + qs.length + ")" : "");
    var wrap = $("q-list-wrap");
    var list = $("q-list");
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

  function onQuestionFile(fileArg) {
    var errEl = $("q-error"), okEl = $("q-ok");
    errEl.hidden = true; okEl.hidden = true;
    customQuestions = null;
    var file = fileArg || ($("q-file").files && $("q-file").files[0]);
    if (!file) return;
    $("q-drop-title").textContent = file.name || "Selected file";
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(String(reader.result)); }
      catch (e) {
        errEl.textContent = "That file is not valid JSON. Check for a missing comma or bracket, then upload it again.";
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
    var custom = customMode();
    var mode = qMode();
    $("q-default-wrap").hidden = custom;
    $("q-upload-wrap").hidden = mode !== "custom";
    $("q-one-wrap").hidden = mode !== "one";
    var fresh = $("fresh-requests");
    if (custom) {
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
  function showOpenError(msg) {
    var box = $("open-error");
    if (!msg) { box.hidden = true; box.textContent = ""; return; }
    box.textContent = msg;
    box.hidden = false;
  }
  function apiHeaders(extra) {
    var hdrs = extra || {};
    var code = ($("access-code").value || $("ask-access").value || "").trim();
    if (code) hdrs["X-Access-Code"] = code;
    return hdrs;
  }
  function friendlyError(status, msg) {
    if (status === 429) {
      if (/already in progress/i.test(msg || "")) return "Another audit is running right now. Wait for it to finish, then start this one again.";
      return "This server has reached its limit of runs for the hour. Try again later, or run the server yourself.";
    }
    if (status === 503) return "The server has no model key set. Add FIREWORKS_API_KEY to .env and restart the server.";
    if (status === 403) return "That access code wasn't accepted. Check the code and try again.";
    if (status === 404) return "That run no longer exists on the server. Start a new one from the top of the page.";
    if (status === 400) return msg || "The server could not read these settings. Check the fields and try again.";
    return msg || "The server returned an error (" + status + "). Try again in a moment.";
  }

  function postRun(payload, cfg) {
    return fetch("/api/runs", {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 202 && data.run_id) {
          startLive(data.run_id, cfg);
          return true;
        }
        return { error: friendlyError(res.status, data.error) };
      });
    }).catch(function () {
      return { error: "Could not reach the server. Check that it is still running, then try again." };
    });
  }

  function runLive() {
    var btn = $("live-btn");
    if (btn.disabled) return;
    showOpenError(null);
    btn.disabled = true;
    btn.textContent = "Starting\u2026";
    defaultsReady.then(function (d) {
      if (!d) {
        btn.disabled = false; btn.textContent = "Run it live";
        showOpenError("Could not reach the server. Check that it is running, then try again.");
        return;
      }
      var countries = (d.countries || ["US", "DE", "KR"]).slice();
      var n = Math.max(10, parseInt(d.max_n, 10) || 100);
      var payload = {
        target_a: { type: "demo", mode: "baseline" },
        target_b: { type: "demo", mode: "fixed" },
        countries: countries, n_per_country: n, questions: null, fresh_requests: false, seed: 42
      };
      postRun(payload, { hasB: true, names: { a: "Baseline", b: "Fix" }, n: n, countries: countries }).then(function (r) {
        if (r !== true) {
          btn.disabled = false; btn.textContent = "Run it live";
          showOpenError(r.error);
        }
      });
    });
  }

  function onSubmit(ev) {
    ev.preventDefault();
    showFormError(null);
    var countries = checkedCountries();
    if (!countries.length) { showFormError("Pick at least one country to test.", document.querySelector('#country-row input')); return; }
    var a = readTarget("a", true);
    if (a.error) { showFormError(a.error, a.el); return; }
    var hasB = $("compare-toggle").checked;
    var b = null;
    if (hasB) {
      b = readTarget("b", true);
      if (b.error) { showFormError(b.error, b.el); return; }
    }
    var qm = qMode(), qs = null;
    if (qm === "custom") {
      if (!customQuestions) {
        showFormError("Upload a questions file, or switch back to the default travel questions.", $("q-file"));
        return;
      }
      qs = customQuestions;
    } else if (qm === "one") {
      var one = oneQuestion($("b-q").value, $("b-facts").value, countries);
      if (one.error) { showFormError(one.error, one.field === "facts" ? $("b-facts") : $("b-q")); return; }
      qs = one.questions;
    }
    var seed = parseInt($("run-seed").value, 10);
    if (isNaN(seed)) seed = 42;
    var label = $("run-label").value.trim();
    var n = parseInt($("n-per-country").value, 10) || 10;
    var payload = {
      target_a: a.target,
      target_b: hasB ? b.target : null,
      countries: countries,
      n_per_country: n,
      questions: qs,
      fresh_requests: $("fresh-requests").checked || qs !== null,
      seed: seed
    };
    if (label) payload.label = label;

    var btn = $("run-btn");
    btn.disabled = true;
    btn.textContent = "Starting\u2026";
    postRun(payload, { hasB: hasB, names: { a: targetName("a"), b: hasB ? targetName("b") : null }, n: n, countries: countries,
      title: qm === "one" ? "\u201C" + qs[0].intent_en + "\u201D" : null }).then(function (r) {
      if (r !== true) {
        showFormError(r.error);
        btn.disabled = false;
        btn.textContent = "Run the audit";
      }
    });
  }

  function onAsk(ev) {
    ev.preventDefault();
    var err = $("ask-error");
    err.hidden = true;
    var countries = Array.prototype.slice.call(document.querySelectorAll('#ask-countries input:checked')).map(function (c) { return c.value; });
    var one = oneQuestion($("ask-q").value, $("ask-facts").value, countries);
    if (one.error) {
      err.textContent = one.error;
      err.hidden = false;
      var f = { q: "ask-q", facts: "ask-facts" }[one.field];
      (f ? $(f) : document.querySelector("#ask-countries input")).focus();
      return;
    }
    var n = parseInt($("ask-n").value, 10) || 20;
    var mode = (document.querySelector('input[name="ask_mode"]:checked') || {}).value || "baseline";
    var btn = $("ask-btn");
    btn.disabled = true;
    btn.textContent = "Starting\u2026";
    postRun({ target_a: { type: "demo", mode: mode }, target_b: null, countries: countries, n_per_country: n,
      questions: one.questions, fresh_requests: true, seed: 42 },
      { hasB: false, names: { a: MODE_LABEL[mode] }, n: n, countries: countries, title: "\u201C" + one.questions[0].intent_en + "\u201D" })
      .then(function (r) {
        if (r === true) return;
        btn.disabled = false;
        btn.textContent = "Ask the crowd";
        err.textContent = r.error;
        err.hidden = false;
      });
  }

  /* ---------- live crowd ---------- */

  function seededOrder(n, seed) {
    var a = seed >>> 0, arr = [], i;
    for (i = 0; i < n; i++) arr.push(i);
    function rnd() {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    for (i = n - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
  }

  function buildGrid(colEl, n, seed) {
    var dotsWrap = colEl.querySelector(".dots");
    dotsWrap.textContent = "";
    var cols = n > 200 ? 20 : 12;
    dotsWrap.style.gridTemplateColumns = "repeat(" + cols + ", 1fr)";
    var grid = { dotsWrap: dotsWrap, col: colEl, n: n, order: seededOrder(n, seed), dots: [], states: [] };
    for (var i = 0; i < n; i++) {
      var d = document.createElement("span");
      d.className = "dot wait";
      dotsWrap.appendChild(d);
      grid.dots.push(d);
      grid.states.push("wait");
    }
    return grid;
  }

  function updateGrid(grid, done, pass) {
    done = Math.max(0, Math.min(grid.n, done || 0));
    pass = Math.max(0, Math.min(done, pass || 0));
    grid.lastLit = [];
    for (var i = 0; i < grid.n; i++) {
      var st = i < done ? (i < pass ? "ok" : "bad") : "wait";
      var pos = grid.order[i];
      if (grid.states[pos] !== st) {
        grid.dots[pos].className = "dot " + st;
        grid.states[pos] = st;
        if (st !== "wait") grid.lastLit.push(grid.dots[pos]);
      }
    }
  }

  /* ---------- live: Wilson interval (95%, z = 1.96), computed from done/pass ---------- */

  function wilson(k, n) {
    if (!n) return null;
    var z = 1.96, p = k / n, z2 = z * z, d = 1 + z2 / n;
    var c = (p + z2 / (2 * n)) / d;
    var h = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / d;
    var lo = Math.max(0, c - h), hi = Math.min(1, c + h);
    return { p: p, lo: lo, hi: hi, half: Math.max(p - lo, hi - p) };
  }

  function targetRowLabel(key, names) {
    if (!live.hasB) return names[key];
    return names[key] + (names.a === names.b ? (key === "a" ? " (first)" : " (second)") : "");
  }

  function buildCrowd(cfg) {
    var crowd = $("crowd");
    crowd.textContent = "";
    live.grids = {};
    live.rates = {};
    crowd.appendChild(h("div", { class: "crowd-top" },
      h("h3", { class: "crowd-title", text: "By country" }),
      h("ul", { class: "dot-legend", "aria-label": "What each dot means" },
        h("li", {}, h("span", { class: "sw sw-ok", "aria-hidden": "true" }), "right"),
        h("li", {}, h("span", { class: "sw sw-bad", "aria-hidden": "true" }), "wrong"),
        h("li", {}, h("span", { class: "sw sw-wait", "aria-hidden": "true" }), "waiting")
      )
    ));
    var cols = h("div", { class: "crowd-cols" });
    cfg.countries.forEach(function (c) {
      var info = COUNTRY_INFO[c] || { name: c, lang: "", flag: "", seed: 7 };
      var col = h("div", { class: "crowd-col", "data-country": c });
      col.appendChild(h("div", { class: "col-head" },
        h("span", { class: "col-country", text: info.name }),
        info.lang ? h("span", { class: "col-lang", text: info.lang }) : null
      ));
      var ivs = h("div", { class: "iv-list" });
      var blocks = [];
      ["a", "b"].forEach(function (t) {
        if (t === "b" && !cfg.hasB) return;
        ivs.appendChild(h("div", { class: "iv-row" + (cfg.hasB ? "" : " is-solo"), "data-target": t },
          cfg.hasB ? h("p", { class: "iv-name" }, h("span", { class: "iv-key", "aria-hidden": "true" }), targetRowLabel(t, cfg.names)) : null,
          h("p", { class: "iv-line num" },
            h("strong", { class: "iv-pct", text: "\u2014" }),
            h("span", { class: "iv-sub", text: " no answers yet" })
          ),
          h("div", { class: "iv-scale", "aria-hidden": "true" },
            h("span", { class: "iv-track" }),
            h("span", { class: "iv-band" }),
            h("span", { class: "iv-mark" })
          ),
          h("div", { class: "iv-ends num", "aria-hidden": "true" }, h("span", { text: "0" }), h("span", { text: "100% wrong" }))
        ));
        blocks.push(h("div", { class: "grid-block", "data-target": t },
          cfg.hasB ? h("p", { class: "grid-label", text: targetRowLabel(t, cfg.names) }) : null,
          h("div", { class: "dots", role: "img", "aria-label": info.name + ": 0 of " + cfg.n + " answered" })
        ));
      });
      col.appendChild(h("p", { class: "col-say", text: speaker(c) + ": no answers yet." }));
      col.appendChild(ivs);
      if (cfg.hasB) col.appendChild(h("p", { class: "col-gap", hidden: true }));
      blocks.forEach(function (b) { col.appendChild(b); });
      cols.appendChild(col);
      ["a", "b"].forEach(function (t) {
        if (t === "b" && !cfg.hasB) return;
        var block = col.querySelector('.grid-block[data-target="' + t + '"]');
        var grid = buildGrid(block, cfg.n, info.seed + (t === "b" ? 100 : 0));
        grid.block = block;
        grid.lastLit = [];
        live.grids[t + c] = grid;
      });
    });
    crowd.appendChild(cols);
  }

  function renderLiveCounts(liveData) {
    if (!liveData) return;
    live.countries.forEach(function (c) {
      var col = document.querySelector('.crowd-col[data-country="' + c + '"]');
      if (!col) return;
      var rates = {};
      ["a", "b"].forEach(function (t) {
        var td = liveData[t];
        var grid = live.grids[t + c];
        if (!grid || !td) return;
        var s = td[c] || { n: live.n, done: 0, pass: 0 };
        if (s.n && s.n !== grid.n) {
          var fresh = buildGrid(grid.block, s.n, (COUNTRY_INFO[c] ? COUNTRY_INFO[c].seed : 7) + (t === "b" ? 100 : 0));
          fresh.block = grid.block; fresh.lastLit = [];
          grid = live.grids[t + c] = fresh;
        }
        updateGrid(grid, s.done, s.pass);
        var done = Math.max(0, Math.min(grid.n, s.done || 0));
        var pass = Math.max(0, Math.min(done, s.pass || 0));
        var wrong = done - pass;
        grid.block.classList.toggle("has-data", done > 0);
        var row = col.querySelector('.iv-row[data-target="' + t + '"]');
        var w = wilson(wrong, done);
        rates[t] = w;
        var pctEl = row.querySelector(".iv-pct"), subEl = row.querySelector(".iv-sub");
        var band = row.querySelector(".iv-band"), mark = row.querySelector(".iv-mark");
        if (w) {
          var pct = Math.round(w.p * 100), half = Math.round(w.half * 100);
          pctEl.textContent = pct + "%";
          subEl.textContent = " wrong, \u00B1" + half + (half === 1 ? " pt" : " pts") + ", " + fmtN(wrong) + " of " + fmtN(done);
          band.style.transform = "translateX(" + (w.lo * 100).toFixed(2) + "%) scaleX(" + ((w.hi - w.lo) * 100).toFixed(2) + "%)";
          mark.style.transform = "translateX(" + (w.p * 100).toFixed(2) + "%)";
          row.classList.add("has-data");
          row.setAttribute("aria-label", targetRowLabel(t, live.names) + ", " + (COUNTRY_INFO[c] ? COUNTRY_INFO[c].name : c) +
            ": " + pct + "% wrong, plus or minus " + half + " points, " + fmtN(wrong) + " of " + fmtN(done) + " answered");
        } else {
          pctEl.textContent = "\u2014";
          subEl.textContent = " no answers yet";
          row.classList.remove("has-data");
          row.setAttribute("aria-label", targetRowLabel(t, live.names) + ": no answers yet");
        }
        var failPct = w ? Math.round(w.p * 100) + "%" : null;
        grid.dotsWrap.setAttribute("aria-label",
          (COUNTRY_INFO[c] ? COUNTRY_INFO[c].name : c) + ", " + targetRowLabel(t, live.names) + ": " + fmtN(done) + " of " + fmtN(grid.n) +
          " answered, " + (failPct ? failPct + " wrong" : "no answers yet"));
      });
      live.rates[c] = rates;
      var say = col.querySelector(".col-say");
      var cnt = function (t) {
        var s = liveData[t] && liveData[t][c];
        return s && s.done ? fmtN(s.done - (s.pass || 0)) + " of " + fmtN(s.done) : null;
      };
      var ca = cnt("a"), cb = live.hasB ? cnt("b") : null;
      say.textContent = !ca ? speaker(c) + ": no answers yet." : speaker(c) + ": " + ca +
        " got a wrong or incomplete answer" + (live.hasB ? " from " + live.names.a + (cb ? ", " + cb + " from " + live.names.b : "") : "") + " so far.";
      var gapEl = col.querySelector(".col-gap");
      if (gapEl) {
        var wa = rates.a, wb = rates.b;
        if (wa && wb) {
          var gap = Math.round((wa.p - wb.p) * 100);
          var unit = Math.abs(gap) === 1 ? " pt" : " pts";
          gapEl.textContent = gap > 0 ? gap + unit + " fewer wrong with " + live.names.b
            : (gap < 0 ? Math.abs(gap) + unit + " more wrong with " + live.names.b : "No gap between them yet");
          gapEl.hidden = false;
          var bRow = col.querySelector('.iv-row[data-target="b"]');
          if (bRow) bRow.classList.toggle("is-bad", wb.p > wa.p);
        } else {
          gapEl.hidden = true;
        }
      }
    });
  }

  /* ---------- live: process pipeline (driven by real `recent` events) ---------- */

  var PIPE_STATIONS = ["people", "question", "assistant", "grader"];
  var TOKEN_MS = 600, LEG_MS = 150, MAX_TOKENS = 3, LAUNCH_GAP = 190;
  var TOKEN_W = 10, TOKEN_H = 10;

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function setStation(key, text, opts) {
    opts = opts || {};
    var val = $("st-" + key);
    if (!val) return;
    val.textContent = text;
    val.classList.remove("is-hint");
    val.classList.toggle("is-pass", opts.pass === true);
    val.classList.toggle("is-fail", opts.pass === false);
    if (opts.lang) val.setAttribute("lang", opts.lang); else val.removeAttribute("lang");
    var st = val.parentNode;
    st.classList.add("is-live");
    clearTimeout(st._liveT);
    st._liveT = setTimeout(function () { st.classList.remove("is-live"); }, 240);
    if (!reducedMotion() && val.animate) {
      val.animate([{ opacity: 0.3, transform: "translateY(3px)" }, { opacity: 1, transform: "none" }],
        { duration: 160, easing: "cubic-bezier(0.2,0.7,0.2,1)" });
    }
  }

  function resetPipe() {
    var hints = {
      people: "Sampled from the census",
      question: "In their own language",
      assistant: live.hasB ? live.names.a + " or " + live.names.b : live.names.a,
      grader: "Checks the facts"
    };
    PIPE_STATIONS.forEach(function (k) {
      var val = $("st-" + k);
      if (!val) return;
      val.textContent = hints[k];
      val.className = "station-val is-hint";
      val.removeAttribute("lang");
      val.parentNode.classList.remove("is-live");
    });
    $("pipe-tokens").textContent = "";
    $("pipe-more").hidden = true;
  }

  function markSkipped() {
    if (!live) return;
    live.skipped.push(Date.now());
  }
  function queueEvent(it) {
    if (!live) return;
    if (live.queue.length >= 4) { markSkipped(); return; }
    live.queue.push(it);
  }
  function updateMore() {
    if (!live) return;
    var now = Date.now();
    while (live.skipped.length && now - live.skipped[0] > 1000) live.skipped.shift();
    var el = $("pipe-more");
    if (!el) return;
    if (live.skipped.length) {
      el.textContent = "+" + live.skipped.length + " more this second";
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }
  function pump() {
    if (!live || live.stopped) return;
    var now = Date.now();
    if (live.queue.length && live.active < MAX_TOKENS && now - live.lastLaunch >= LAUNCH_GAP) {
      live.lastLaunch = now;
      launchToken(live.queue.shift());
    }
    updateMore();
    live.pumpT = setTimeout(pump, 70);
  }

  function pickDot(grid, pass) {
    if (!grid || !grid.lastLit || !grid.lastLit.length) return null;
    var want = pass ? "ok" : "bad";
    for (var i = 0; i < grid.lastLit.length; i++) {
      if (grid.lastLit[i].className.indexOf(want) >= 0) return grid.lastLit.splice(i, 1)[0];
    }
    return grid.lastLit.shift();
  }

  function dropToken(tok, it, fromT) {
    var track = $("pipe-track");
    var grid = live.grids[it.target + it.country];
    var dot = pickDot(grid, it.pass);
    var finished = false;
    function done() {
      if (finished) return;
      finished = true;
      if (tok.parentNode) tok.parentNode.removeChild(tok);
      if (dot && !reducedMotion() && dot.animate) {
        dot.animate([{ transform: "scale(1.8)" }, { transform: "scale(1)" }],
          { duration: 260, easing: "cubic-bezier(0.2,0.7,0.2,1)" });
      }
    }
    if (!dot || !track || !tok.animate) { done(); return; }
    var tr = track.getBoundingClientRect(), dr = dot.getBoundingClientRect();
    var x = dr.left - tr.left + dr.width / 2, y = dr.top - tr.top + dr.height / 2;
    var endT = "translate(" + (x - TOKEN_W / 2) + "px," + (y - TOKEN_H / 2) + "px) scale(0.6)";
    var a = tok.animate([{ transform: fromT, opacity: 1 }, { transform: endT, opacity: 0.25 }],
      { duration: 240, easing: "cubic-bezier(0.4,0,1,1)", fill: "forwards" });
    a.onfinish = done;
    setTimeout(done, 420);
  }

  function launchToken(it) {
    var track = $("pipe-track"), layer = $("pipe-tokens");
    if (!track || !layer) return;
    var stEls = PIPE_STATIONS.map(function (k) { return track.querySelector('.station[data-st="' + k + '"]'); });
    if (stEls.some(function (s) { return !s; })) return;
    var anchor = stEls.map(function (s) {
      return { x: s.offsetLeft + s.offsetWidth / 2, y: s.offsetTop + 12 };
    });
    function tf(a) { return "translate(" + (a.x - TOKEN_W / 2) + "px," + (a.y - TOKEN_H / 2) + "px)"; }
    var tok = document.createElement("span");
    tok.className = "tok" + (live.hasB ? (it.target === "b" ? " is-b" : " is-a") : "");
    tok.style.transform = tf(anchor[0]);
    layer.appendChild(tok);
    live.active += 1;

    if (tok.animate) {
      tok.animate([
        { transform: tf(anchor[0]), offset: 0 },
        { transform: tf(anchor[1]), offset: 0.25 },
        { transform: tf(anchor[2]), offset: 0.5 },
        { transform: tf(anchor[3]), offset: 0.75 },
        { transform: tf(anchor[3]), offset: 1 }
      ], { duration: TOKEN_MS, easing: "cubic-bezier(0.2,0.7,0.2,1)" });
    }

    setTimeout(function () { setStation("people", it.persona || "A sampled person"); }, 0);
    setTimeout(function () { setStation("question", it.request || "\u2014", { lang: it.lang || null }); }, LEG_MS);
    setTimeout(function () { setStation("assistant", live.names[it.target] || (it.target === "b" ? "the new version" : "the current version")); }, LEG_MS * 2);
    setTimeout(function () { setStation("grader", it.pass ? "\u2713 right" : "\u2717 wrong", { pass: !!it.pass }); }, LEG_MS * 3);
    setTimeout(function () {
      dropToken(tok, it, tf(anchor[3]));
      live.active = Math.max(0, live.active - 1);
    }, TOKEN_MS);
  }

  function sameItem(a, b) {
    return !!(a && b && a.target === b.target && a.country === b.country &&
      a.request === b.request && a.persona === b.persona && a.pass === b.pass);
  }
  function freshItems(items) {
    var prev = live.prevRecent;
    if (!prev || !prev.length) return items.slice();
    if (!items.length) return [];
    for (var i = 0; i < items.length; i++) {
      if (sameItem(items[i], prev[0])) return items.slice(0, i);
    }
    return items.slice(); // the previous newest fell out of the 14-item window: all of these are new
  }
  function onNewEvents(fresh) {
    if (!fresh.length) return;
    if (reducedMotion()) {
      var it = fresh[0];
      setStation("people", it.persona || "A sampled person");
      setStation("question", it.request || "\u2014", { lang: it.lang || null });
      setStation("assistant", live.names[it.target] || (it.target === "b" ? "the new version" : "the current version"));
      setStation("grader", it.pass ? "\u2713 right" : "\u2717 wrong", { pass: !!it.pass });
      return;
    }
    fresh.forEach(function (ev) { queueEvent(ev); });
  }

  function renderTicker(items) {
    var list = $("ticker-list");
    var all = items || [];
    var fresh = freshItems(all);
    live.prevRecent = all.slice();
    onNewEvents(fresh);
    var top = all.slice(0, 4);
    $("ticker-empty").hidden = top.length > 0;
    list.textContent = "";
    top.forEach(function (it, i) {
      var isNew = i === 0 && fresh.length > 0 && !reducedMotion();
      var who = (live.hasB && it.target ? targetRowLabel(it.target, live.names) + ", " : "") +
        (it.persona || (COUNTRY_INFO[it.country] ? COUNTRY_INFO[it.country].name : it.country));
      list.appendChild(h("li", { class: "tick" + (isNew ? " is-new" : "") },
        h("p", { class: "tick-req", lang: it.lang || null, dir: "auto", text: it.request }),
        h("p", { class: "tick-meta" },
          h("span", { class: "tick-mark " + (it.pass ? "is-pass" : "is-fail"), text: it.pass ? "\u2713 right" : "\u2717 wrong" }),
          h("span", { class: "tick-who", text: who })
        )
      ));
    });
  }

  function updateAria(liveData) {
    if (!liveData || !liveData.a) return;
    var now = Date.now();
    if (now - live.ariaAt < 3000) return;
    var parts = live.countries.map(function (c) {
      var s = liveData.a[c] || { done: 0, pass: 0, n: live.n };
      var done = s.done || 0;
      var pctText = done > 0 ? Math.round((done - (s.pass || 0)) / done * 100) + "% wrong" : "no answers yet";
      return c + ": " + fmtN(done) + " of " + fmtN(s.n || live.n) + " answered, " + pctText;
    });
    var text = parts.join(". ") + ".";
    if (text !== live.ariaText) {
      live.ariaText = text;
      $("live-aria").textContent = text;
      live.ariaAt = now;
    }
  }

  function stageText(data) {
    switch (data.stage) {
      case "sampling": return "Sampling people from the census\u2026";
      case "requests": return "They are writing their questions in their own language\u2026";
      case "target_a": return "Now the assistant" + (live.hasB ? " (" + live.names.a + ")" : "") + " is answering\u2026";
      case "target_b": return "Now the assistant (" + live.names.b + ") is answering\u2026";
      case "grading": case "writing": return "Now we check each answer against the official facts\u2026";
      case "done": return "Done.";
      default: return data.status === "queued" ? "Waiting in line for the server." : "Working\u2026";
    }
  }

  function startLive(runId, cfg) {
    stopPoll();
    $("opening").hidden = true;
    $("builder").hidden = true;
    $("done").hidden = true;
    $("recent").hidden = true;
    $("live").hidden = false;
    $("prog-error").hidden = true;
    $("live-title").textContent = cfg.title || (cfg.hasB ? cfg.names.a + " vs " + cfg.names.b : cfg.names.a);
    $("numbers").open = false;
    $("live").classList.remove("show-numbers");
    $("done-ex").hidden = true;
    $("live-stage").textContent = "Starting\u2026";
    $("rpm").textContent = "0";
    $("timing").textContent = "0:00 elapsed";
    $("pbar-fill").style.width = "0%";
    $("pbar").setAttribute("aria-valuenow", "0");
    $("pbar-text").textContent = "";
    $("ticker-list").textContent = "";
    $("ticker-empty").hidden = false;
    $("live-aria").textContent = "";
    $("spark-line").setAttribute("points", "");
    live = {
      runId: runId, title: cfg.title || null, hasB: !!cfg.hasB, names: cfg.names, countries: cfg.countries.slice(), n: cfg.n,
      timer: null, failures: 0, stopped: false, grids: {}, rates: {}, prevRecent: null,
      queue: [], active: 0, lastLaunch: 0, skipped: [], pumpT: null,
      prevDone: null, prevT: 0, spark: [], ariaAt: 0, ariaText: ""
    };
    buildCrowd(live);
    resetPipe();
    pump();
    window.scrollTo(0, 0);
    pollOnce();
  }

  function stopPoll() {
    if (!live) return;
    live.stopped = true;
    if (live.timer) clearTimeout(live.timer);
    if (live.pumpT) clearTimeout(live.pumpT);
  }

  function drawSpark(samples, now) {
    var line = $("spark-line");
    if (!line) return;
    if (samples.length < 2) { line.setAttribute("points", ""); return; }
    var max = 30;
    samples.forEach(function (s) { if (s.v > max) max = s.v; });
    max = max * 1.1;
    var pts = samples.map(function (s) {
      var x = 2 + (s.t - (now - 30000)) / 30000 * 116;
      var y = 34 - Math.min(1, s.v / max) * 30;
      return x.toFixed(1) + "," + y.toFixed(1);
    });
    line.setAttribute("points", pts.join(" "));
  }

  function pollOnce() {
    if (!live || live.stopped) return;
    var me = live;
    fetch("/api/runs/" + encodeURIComponent(me.runId), { headers: apiHeaders() })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (me.stopped) return;
          if (!res.ok) {
            if (res.status === 404) {
              renderRunError("That run no longer exists on the server.", "Start a new run from the top of the page.");
              return;
            }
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
        $("live-stage").textContent = "Reconnecting to the server\u2026";
      })
      .then(function () {
        if (me.stopped) return;
        me.timer = setTimeout(pollOnce, 700);
      });
  }

  function renderStatus(data, me) {
    var done = data.done || 0, total = data.total || 0;
    var now = Date.now();
    if (data.status !== "done" && data.status !== "error") {
      if (me.prevT) {
        var dt = (now - me.prevT) / 1000;
        if (dt > 0.05) me.spark.push({ t: now, v: Math.max(0, (done - me.prevDone) / dt * 60) });
      }
      me.prevT = now;
      me.prevDone = done;
      while (me.spark.length && now - me.spark[0].t > 30000) me.spark.shift();
      drawSpark(me.spark, now);
    }
    var pct = total > 0 ? Math.min(100, Math.round(done / total * 100)) : 0;
    $("pbar-fill").style.width = pct + "%";
    $("pbar").setAttribute("aria-valuenow", String(pct));
    $("pbar-text").textContent = total > 0
      ? fmtN(done) + " of " + fmtN(total) + " requests (" + pct + "%)"
      : (data.status === "queued" ? "Waiting to start\u2026" : "Starting\u2026");
    $("rpm").textContent = fmtN(data.rpm || 0);
    var timing = "Elapsed " + fmtTime(data.elapsed_s);
    if (data.status === "done") timing = "Finished in " + fmtTime(data.elapsed_s);
    else if (data.eta_s != null) timing += ", about " + fmtTime(data.eta_s) + " left";
    $("timing").textContent = timing;

    if (data.live) renderLiveCounts(data.live);
    renderTicker(data.recent || []);
    updateAria(data.live);

    if (data.status === "done") {
      $("live-stage").textContent = "Done. " + fmtN(done) + " requests graded.";
      finishRun(data);
      return;
    }
    if (data.status === "error") {
      renderRunError(friendlyError(0, data.error || "The run stopped with an error."),
        "Check the settings and try again. If it fails the same way, the server log has the full message.");
      return;
    }
    $("live-stage").textContent = stageText(data);
  }

  function renderRunError(msg, fix) {
    stopPoll();
    $("live-stage").textContent = "The run stopped.";
    $("prog-error-msg").textContent = msg;
    $("prog-error-fix").textContent = fix || "";
    $("prog-error").hidden = false;
  }

  /* ---------- done: before → after ---------- */

  function renderDone(data) {
    var sum = data.summary || {};
    var keys = Object.keys(sum);
    var order = ["US", "DE", "KR"].filter(function (c) { return sum[c]; })
      .concat(keys.filter(function (c) { return ["US", "DE", "KR"].indexOf(c) < 0; }));
    var rows = order.map(function (c) {
      var s = sum[c] || {};
      var a = typeof s.pass_rate_a === "number" ? s.pass_rate_a : null;
      var b = typeof s.pass_rate_b === "number" ? s.pass_rate_b : null;
      var failA = a == null ? null : (1 - a) * 100;
      var failB = b == null ? null : (1 - b) * 100;
      return {
        c: c, n: s.n, failA: failA, failB: failB,
        pa: failA == null ? null : Math.round(failA),
        pb: failB == null ? null : Math.round(failB),
        delta: (failA != null && failB != null) ? Math.round(failB - failA) : null
      };
    });
    var hasB = live.hasB && rows.some(function (r) { return r.failB != null; });

    $("done-title").textContent = live.title || (hasB ? live.names.a + " vs " + live.names.b : live.names.a);

    var take = $("takeaway");
    var valid = rows.filter(function (r) { return r.pa != null; });
    if (!valid.length) {
      take.textContent = "The run finished, but it returned no country totals.";
    } else if (!hasB) {
      var worst = valid.reduce(function (m, r) { return r.failA > m.failA ? r : m; }, valid[0]);
      var rest = valid.filter(function (r) { return r !== worst; });
      take.textContent = speaker(worst.c) + " got a wrong or incomplete answer " + worst.pa + "% of the time" +
        (rest.length ? "; " + joinList(rest.map(function (r) { return speaker(r.c) + " " + r.pa + "%"; })) : "") + ".";
    } else {
      var both = valid.filter(function (r) { return r.delta != null; });
      var big = both.reduce(function (m, r) { return !m || Math.abs(r.delta) > Math.abs(m.delta) ? r : m; }, null);
      if (!big || Math.abs(big.delta) < 1) take.textContent = "The fix did not change wrong answers for any language.";
      else take.textContent = (big.delta < 0 ? "The fix cut" : "The fix raised") + " wrong answers for " + speaker(big.c) +
        " from " + big.pa + "% to " + big.pb + "%.";
    }

    // One plain bar per version, per country, on a shared 0-100% scale.
    var bars = $("bars");
    bars.textContent = "";
    bars.classList.toggle("has-b", hasB);
    valid.forEach(function (r) {
      var row = h("div", { class: "bar-row", role: "img", "aria-label": speaker(r.c) + ": " +
        (hasB && r.pb != null ? r.pa + "% wrong before, " + r.pb + "% after" : r.pa + "% wrong") });
      row.appendChild(h("p", { class: "bar-name", text: speaker(r.c) }));
      var pair = [["before", live.names.a, r.failA, r.pa]];
      if (hasB && r.failB != null) pair.push(["after", live.names.b, r.failB, r.pb]);
      pair.forEach(function (x) {
        row.appendChild(h("div", { class: "bar-line is-" + x[0], "aria-hidden": "true" },
          hasB ? h("span", { class: "bar-lab", text: x[0] === "before" ? "Before" : "After" }) : null,
          h("span", { class: "bar-track" }, h("span", { class: "bar-fill", style: "width:" + Math.max(0.5, Math.min(100, x[2])) + "%" })),
          h("span", { class: "bar-val num", text: x[3] + "%" })
        ));
      });
      bars.appendChild(row);
    });
    $("db-cap").textContent = hasB
      ? "Wrong or incomplete answers, before (" + live.names.a + ") and after (" + live.names.b + ")"
      : "Wrong or incomplete answers";

    var nFirst = rows.length ? rows[0].n : null;
    $("done-source").textContent = (nFirst != null ? fmtN(nFirst) + " people per country" : "Every person answered") +
      ". Every answer was checked against the facts a right answer must mention.";

    loadExample(live.runId, valid);

    var url = data.dashboard_url || "index.html";
    $("open-results").setAttribute("href", url);
  }

  // One real failed answer from this run's data.js (the worst country's first failure).
  function loadExample(runId, rows) {
    var sc = document.createElement("script");
    sc.src = "/runs/" + encodeURIComponent(runId) + "/data.js";
    sc.onload = function () {
      var A = window.AUDIT || {}, P = window.PERSONAS || {};
      var convs = (A.baseline && A.baseline.conversations) || [];
      var order = rows.slice().sort(function (x, y) { return y.failA - x.failA; }).map(function (r) { return r.c; });
      var pick = null;
      order.some(function (c) {
        pick = convs.filter(function (x) { return x.country === c && !x.pass; })[0] || null;
        return !!pick;
      });
      if (!pick) return;
      var p = P[pick.pid];
      $("dx-persona").textContent = p ? p.age + ", " + p.education + ", " + (p.region ? p.region + ", " : "") + countryName(pick.country)
        : "A sampled person in " + countryName(pick.country);
      var lang = { US: "en", DE: "de", KR: "ko" }[pick.country] || null;
      ["dx-request", "dx-answer"].forEach(function (id) { if (lang) $(id).setAttribute("lang", lang); });
      $("dx-request").textContent = pick.request;
      $("dx-answer").textContent = pick.answer;
      $("dx-missing").textContent = (pick.missing || []).map(function (m) { return m.replace(/^[a-z]+:/, ""); }).join(", ") || "the required fact";
      $("done-ex").hidden = false;
    };
    sc.onerror = function () { /* the example is optional */ };
    document.body.appendChild(sc);
  }

  function finishRun(data) {
    stopPoll();
    renderDone(data);
    $("live").hidden = true;
    $("done").hidden = false;
    window.scrollTo(0, 0);
    loadRecent();
  }

  function backToStart() {
    stopPoll();
    $("live").hidden = true;
    $("done").hidden = true;
    $("opening").hidden = false;
    var btn = $("live-btn");
    btn.disabled = false;
    btn.textContent = "Run it live";
    var rbtn = $("run-btn");
    rbtn.disabled = false;
    rbtn.textContent = "Run the audit";
    $("ask-btn").disabled = false;
    $("ask-btn").textContent = "Ask the crowd";
    loadRecent();
    window.scrollTo(0, 0);
  }

  /* ---------- recent runs ---------- */

  function loadRecent() {
    fetch("/api/runs", { headers: apiHeaders() }).then(function (res) {
      if (!res.ok) return [];
      return res.json();
    }).then(function (runs) {
      if (!Array.isArray(runs)) runs = [];
      runs = runs.filter(function (r) { return r && r.status !== "error"; }).slice(0, 8);
      if (!runs.length) { $("recent").hidden = true; return; }
      var list = $("recent-list");
      list.textContent = "";
      runs.forEach(function (r) {
        var title = r.title || r.label || "Audit run";
        var running = r.status === "queued" || r.status === "running";
        var meta = relTime(r.created) + (running ? ", running now" : "");
        list.appendChild(h("li", {},
          h("a", { class: "recent-link", href: "index.html?run=" + encodeURIComponent(r.run_id) },
            h("span", { class: "recent-name", text: title }),
            h("span", { class: "recent-meta", text: meta })
          )
        ));
      });
      $("recent").hidden = false;
    }).catch(function () { /* recent list is optional */ });
  }

  /* ---------- init ---------- */

  var defaultsReady;

  function applyDefaults(d) {
    defaults = d;
    buildTarget($("target-a"), "a", "baseline");
    buildTarget($("target-b"), "b", "fixed");

    var row = $("country-row");
    row.textContent = "";
    (d.countries || ["US", "DE", "KR"]).forEach(function (c) {
      var info = COUNTRY_INFO[c] || { name: c, lang: "", flag: "" };
      row.appendChild(h("label", { class: "pick" },
        h("input", { type: "checkbox", value: c, checked: true }),
        h("span", { class: "pick-ui" },
          h("span", { class: "pick-check", "aria-hidden": "true", text: "\u2713" }),
          h("span", { class: "pick-name", text: info.name }),
          info.lang ? h("span", { class: "pick-lang", text: info.lang }) : null
        )
      ));
    });

    var maxN = Math.max(10, parseInt(d.max_n, 10) || 600);
    var slider = $("n-per-country");
    slider.max = String(maxN);
    slider.step = maxN >= 100 ? "10" : "5";
    slider.value = String(Math.min(100, maxN));

    var ask = $("ask-countries");
    ask.textContent = "";
    (d.countries || ["US", "DE", "KR"]).forEach(function (c) {
      var info = COUNTRY_INFO[c] || { name: c, lang: "" };
      ask.appendChild(h("label", { class: "pick" },
        h("input", { type: "checkbox", value: c, checked: true }),
        h("span", { class: "pick-ui" },
          h("span", { class: "pick-check", "aria-hidden": "true", text: "\u2713" }),
          h("span", { class: "pick-name", text: info.name }),
          info.lang ? h("span", { class: "pick-lang", text: info.lang }) : null
        )
      ));
    });
    var askN = $("ask-n");
    askN.max = String(maxN);
    askN.value = String(Math.min(20, maxN));
    syncAskN();
    $("ask-access-wrap").hidden = !d.access_code_required;

    renderDefaultsQuestions(d.questions || []);
    if (d.access_code_required) $("access-wrap").hidden = false;
    syncQuestionMode();
  }

  function syncAskN() {
    var s = $("ask-n");
    $("ask-n-value").textContent = s.value;
    var min = parseFloat(s.min) || 0, max = parseFloat(s.max) || 100;
    s.style.setProperty("--pct", ((parseFloat(s.value) - min) / Math.max(1, max - min) * 100) + "%");
  }

  function toggleBuilder(open) {
    var b = $("builder");
    var btn = $("custom-btn");
    b.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      b.scrollIntoView({ behavior: "smooth", block: "start" });
      b.focus({ preventScroll: true });
    } else {
      btn.focus({ preventScroll: true });
    }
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
        syncQuestionMode();
      } else if (t.id === "q-file") onQuestionFile();
      else if (t.id === "fresh-requests") updateEstimate();
      else if (t.type === "checkbox") updateEstimate();
    });
    $("n-per-country").addEventListener("input", updateEstimate);

    var drop = $("q-drop");
    ["dragenter", "dragover"].forEach(function (evName) {
      drop.addEventListener(evName, function (e) { e.preventDefault(); drop.classList.add("is-over"); });
    });
    ["dragleave", "drop"].forEach(function (evName) {
      drop.addEventListener(evName, function (e) { e.preventDefault(); drop.classList.remove("is-over"); });
    });
    drop.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      try { $("q-file").files = e.dataTransfer.files; } catch (err) { /* older browsers */ }
      onQuestionFile(f);
    });

    $("live-btn").addEventListener("click", runLive);
    $("ask-form").addEventListener("submit", onAsk);
    $("ask-n").addEventListener("input", syncAskN);
    $("numbers").addEventListener("toggle", function () { $("live").classList.toggle("show-numbers", $("numbers").open); });
    $("custom-btn").addEventListener("click", function () { toggleBuilder($("builder").hidden); });
    $("builder-close").addEventListener("click", function () { toggleBuilder(false); });
    $("builder-cancel").addEventListener("click", function () { toggleBuilder(false); });
    $("retry-btn").addEventListener("click", backToStart);
    $("again-btn").addEventListener("click", backToStart);
  }

  if (location.protocol === "file:") {
    $("file-warning").hidden = false;
    $("opening-actions").hidden = true;
    $("builder").hidden = true;
    $("recent").hidden = true;
    return;
  }

  bind();
  defaultsReady = fetch("/api/defaults").then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }).then(function (d) {
    applyDefaults(d);
    return d;
  }).catch(function () {
    applyDefaults(FALLBACK_DEFAULTS);
    showOpenError("Could not load the server defaults. The custom builder uses built-in settings; check that the server is running.");
    return FALLBACK_DEFAULTS;
  });
  loadShowcase();
  loadRecent();
})();
