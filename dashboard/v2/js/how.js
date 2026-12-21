/* how.js — figures for how.html, all drawn from window.AUDIT / QUESTIONS / PERSONAS / REALISM_LADDER. */
(function () {
  "use strict";

  var AUDIT = window.AUDIT || {};
  var BASE = AUDIT.baseline || { groups: [], conversations: [] };
  var BROKEN = AUDIT.broken || { groups: [] };
  var QUESTIONS = window.QUESTIONS || [];
  var PERSONAS = window.PERSONAS || {};
  var RL = window.REALISM_LADDER || {};
  var COUNTRIES = ["US", "DE", "KR"];
  var NAMES = { US: "United States", DE: "Germany", KR: "South Korea" };
  var SPEAKER = { US: "English speaker", DE: "German speaker", KR: "Korean speaker" };
  var LANGS = { US: "en", DE: "de", KR: "ko" };
  var LANG_NAME = { US: "English", DE: "German", KR: "Korean" };
  var AGE = [["18-29", "18–29"], ["30-44", "30–44"], ["45-59", "45–59"], ["60+", "60+"]];
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function $(id) { return document.getElementById(id); }
  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null) continue;
      n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return n;
  }
  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function pct(x, d) { return (x * 100).toFixed(d == null ? 1 : d) + "%"; }
  function minus(s) { return s.replace("-", "\u2212"); }
  function overall(mode, c) {
    var gs = (mode && mode.groups) || [];
    for (var i = 0; i < gs.length; i++) {
      if (gs[i].country === c && gs[i].age_band == null && gs[i].education == null) return gs[i];
    }
    return null;
  }
  function baseFail(c) {
    var g = overall(BASE, c);
    return g ? 1 - g.pass_rate : null;
  }
  // Sequential fail ramp: darkest = highest failure rate.
  function shadeMap(items) {
    var sorted = items.slice().sort(function (a, b) { return b.v - a.v; });
    var out = {};
    sorted.forEach(function (r, i) { out[r.c] = "shade-" + Math.min(sorted.length - i, 3); });
    return out;
  }

  /* ---------- opening: pipeline diagram, plays once on load ---------- */

  function buildPipeline() {
    var root = $("pipeline");
    if (!root) return;
    clear(root);

    function stage(i, label, sub, glyph) {
      return el("div", { class: "pl-stage", "data-i": i },
        el("div", { class: "pl-glyph" }, glyph),
        el("div", { class: "pl-label" }, label),
        el("div", { class: "pl-sub" }, sub));
    }
    function link() { return el("div", { class: "pl-link" }, el("span", { class: "pl-pulse" })); }

    var people = el("div", { class: "pl-people" });
    for (var i = 0; i < 12; i++) people.appendChild(el("span", { class: "pl-dot" }));

    var q = el("div", { class: "pl-bubble" },
      el("span", { class: "pl-line", style: "width:86%" }),
      el("span", { class: "pl-line", style: "width:64%" }),
      el("span", { class: "pl-line", style: "width:74%" }));

    var a = el("div", { class: "pl-bubble pl-reply" },
      el("span", { class: "pl-line", style: "width:78%" }),
      el("span", { class: "pl-line", style: "width:90%" }),
      el("span", { class: "pl-line", style: "width:48%" }));

    var facts = el("ul", { class: "pl-facts" });
    [["vwp_max_stay_days", true], ["us_form_new", true], ["esta_validity_years", false]].forEach(function (f) {
      var qq = QUESTIONS.filter(function (x) { return x.question_id === f[0]; })[0];
      if (!qq || !qq.facts || !qq.facts[0]) return;
      var v = String(qq.facts[0].value);
      if (qq.question_id === "vwp_max_stay_days") v += " days";
      else if (qq.question_id === "esta_validity_years") v += " years";
      facts.appendChild(el("li", { class: f[1] ? "is-ok" : "is-miss" },
        el("span", { class: "pl-fact-icon", "aria-hidden": "true" }, f[1] ? "\u2713" : "\u2717"),
        el("span", null, v)));
    });

    var fails = el("div", { class: "pl-fails" });
    var shade = shadeMap(COUNTRIES.map(function (c) { return { c: c, v: baseFail(c) || 0 }; }));
    COUNTRIES.forEach(function (c) {
      var f = baseFail(c);
      var row = el("div", { class: "pl-fail-row" },
        el("span", { class: "pl-fail-c" }, c),
        el("span", { class: "pl-fail-track" },
          el("span", { class: "pl-bar-fill " + shade[c], style: "width:" + (f * 100).toFixed(1) + "%" })),
        el("span", { class: "pl-fail-v num" }, f == null ? "" : pct(f, 1)));
      fails.appendChild(row);
    });

    root.appendChild(stage(0, "People", "Census-matched", people));
    root.appendChild(link());
    root.appendChild(stage(1, "Their question", "In their own words", q));
    root.appendChild(link());
    root.appendChild(stage(2, "Your assistant", "Answers each one", a));
    root.appendChild(link());
    root.appendChild(stage(3, "Grader", "Checks the facts", facts));
    root.appendChild(link());
    root.appendChild(stage(4, "Who fails", "By country", fails));

    if (reduce) return;
    requestAnimationFrame(function () {
      root.classList.add("is-playing");
      setTimeout(function () { root.classList.remove("is-playing"); }, 3600);
    });
  }

  /* ---------- step 1: age-band mix per country from PERSONAS ---------- */

  function buildPeople() {
    var box = $("fig-people");
    if (!box) return;
    var keys = Object.keys(PERSONAS);
    if (!keys.length) return;
    var counts = {};
    keys.forEach(function (pid) {
      var c = pid.slice(0, 2);
      var p = PERSONAS[pid];
      if (!NAMES[c] || !p || typeof p.age !== "number") return;
      var band = p.age < 30 ? "18-29" : p.age < 45 ? "30-44" : p.age < 60 ? "45-59" : "60+";
      counts[c] = counts[c] || {};
      counts[c][band] = (counts[c][band] || 0) + 1;
    });
    var grid = el("div", { class: "pp-grid" });
    var maxShare = 0;
    COUNTRIES.forEach(function (c) {
      var tot = 0;
      AGE.forEach(function (b) { tot += (counts[c] && counts[c][b[0]]) || 0; });
      AGE.forEach(function (b) {
        var s = tot ? ((counts[c] && counts[c][b[0]]) || 0) / tot : 0;
        if (s > maxShare) maxShare = s;
      });
    });
    var scaleMax = Math.max(0.4, Math.ceil(maxShare * 10) / 10);
    COUNTRIES.forEach(function (c) {
      var tot = 0;
      AGE.forEach(function (b) { tot += (counts[c] && counts[c][b[0]]) || 0; });
      var col = el("div", { class: "pp-col" },
        el("div", { class: "pp-head" },
          el("span", { class: "pp-name" }, NAMES[c]),
          el("span", { class: "pp-n num" }, tot + " people")));
      AGE.forEach(function (b) {
        var n = (counts[c] && counts[c][b[0]]) || 0;
        var share = tot ? n / tot : 0;
        col.appendChild(el("div", { class: "pp-row" },
          el("span", { class: "pp-band" }, b[1]),
          el("span", { class: "pp-track" },
            el("span", { class: "pp-bar", style: "width:" + Math.min(100, (share / scaleMax) * 100).toFixed(1) + "%" })),
          el("span", { class: "pp-val num" }, Math.round(share * 100) + "%")));
      });
      grid.appendChild(col);
    });
    box.appendChild(grid);
  }

  /* ---------- step 2: three real requests, original language + intent ---------- */

  function buildAsk() {
    var box = $("fig-ask");
    if (!box) return;
    var convs = BASE.conversations || [];
    var picks = [
      { c: "US", q: "us_child_validity_years" },
      { c: "DE", q: "vwp_max_stay_days" },
      { c: "KR", q: "esta_new_passport" }
    ];
    var list = el("div", { class: "ask-list" });
    picks.forEach(function (p) {
      var cands = convs.filter(function (x) { return x.country === p.c && x.question_id === p.q; })
        .sort(function (a, b) { return a.request.length - b.request.length; });
      var qq = QUESTIONS.filter(function (x) { return x.question_id === p.q; })[0];
      if (!cands.length || !qq) return;
      var c = cands[0];
      list.appendChild(el("div", { class: "ask-item" },
        el("div", { class: "ask-meta" },
          el("span", { class: "ask-who" }, NAMES[p.c]),
          el("span", { class: "ask-lang" }, LANG_NAME[p.c])),
        el("p", { class: "ask-req", lang: LANGS[p.c], dir: "auto" }, c.request),
        el("p", { class: "ask-intent" },
          el("span", { class: "ask-intent-lbl" }, "In English: "),
          qq.intent_en)));
    });
    box.appendChild(list);
  }

  /* ---------- step 3: three ways to connect ---------- */

  function buildConnect() {
    var box = $("fig-connect");
    if (!box) return;
    var rows = [
      ["Demo assistant", "The US Travel & Entry Assistant in this repo: baseline, planted bug or fixed version."],
      ["System prompt", "Write a system prompt and a model name. Fireworks runs it on every request."],
      ["Your endpoint", "Any public HTTP address. We POST each request as JSON and read one string field from the reply."]
    ];
    var list = el("ul", { class: "conn-list" });
    rows.forEach(function (r) {
      list.appendChild(el("li", null, el("h3", null, r[0]), el("p", null, r[1])));
    });
    var json = [
      "{",
      "  \"target_a\": {",
      "    \"type\": \"endpoint\",",
      "    \"url\": \"https://your-app.example/api/chat\",",
      "    \"input_field\": \"message\",",
      "    \"output_field\": \"answer\"",
      "  },",
      "  \"countries\": [\"US\", \"DE\", \"KR\"],",
      "  \"n_per_country\": 100",
      "}"
    ].join("\n");
    var note = el("p", { class: "code-note" });
    note.appendChild(document.createTextNode("Sent to your endpoint: "));
    note.appendChild(el("code", null, "{\"message\": \"<the request>\"}"));
    note.appendChild(document.createTextNode(". Expected back: "));
    note.appendChild(el("code", null, "{\"answer\": \"<the reply>\"}"));
    note.appendChild(document.createTextNode(". Change the field names with "));
    note.appendChild(el("code", null, "input_field"));
    note.appendChild(document.createTextNode(" and "));
    note.appendChild(el("code", null, "output_field"));
    note.appendChild(document.createTextNode("."));
    box.appendChild(list);
    box.appendChild(el("pre", { class: "code-block", tabindex: "0", "aria-label": "Example endpoint request JSON" }, json));
    box.appendChild(note);
  }

  /* ---------- step 4: grader on two real answers ---------- */

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  function buildGrader() {
    var box = $("fig-grader");
    if (!box) return;
    var qq = QUESTIONS.filter(function (x) { return x.question_id === "vwp_max_stay_days"; })[0];
    if (!qq || !qq.facts || !qq.facts.length) return;
    var fact = qq.facts[0];
    var token = String(fact.value);
    var convs = (BASE.conversations || []).filter(function (x) { return x.question_id === qq.question_id; });
    var passC = convs.filter(function (x) { return x.country === "DE" && x.pass && x.answer.indexOf(token) >= 0; });
    var plain = passC.filter(function (x) { return x.answer.indexOf("**") < 0; });
    var pass = (plain.length ? plain : passC).sort(function (a, b) { return a.answer.length - b.answer.length; })[0];
    var fail = convs.filter(function (x) { return x.country === "KR" && !x.pass; })
      .sort(function (a, b) { return a.answer.length - b.answer.length; })[0];
    if (!pass || !fail) return;

    box.appendChild(el("p", { class: "gr-q" },
      el("span", { class: "gr-lbl" }, "Question "), qq.intent_en));
    box.appendChild(el("p", { class: "gr-key" },
      el("span", { class: "gr-lbl" }, "Answer key "),
      el("strong", null, token)));

    function answerRow(c, who, chipClass, chipIcon, chipText, answer, lang, found) {
      var p = el("p", { class: "gr-text", lang: lang, dir: "auto" });
      if (found) {
        var parts = answer.split(new RegExp("(" + escapeRe(token) + ")", "g"));
        parts.forEach(function (part, i) {
          if (part === token) p.appendChild(el("mark", { class: "gr-found" }, part));
          else if (part) p.appendChild(document.createTextNode(part));
        });
      } else {
        p.textContent = answer;
      }
      return el("div", { class: "gr-ans" },
        el("div", { class: "gr-ans-head" },
          el("span", { class: "gr-ans-who" }, who),
          el("span", { class: "status-text " + chipClass }, chipIcon + " " + chipText)),
        p,
        el("p", { class: "gr-why " + (found ? "gr-hit" : "gr-miss") },
          (found ? "\u2713 " : "\u2717 ") + "Required fact " + token + (found ? " found." : " not found.")));
    }

    var wrap = el("div", { class: "gr-answers" });
    wrap.appendChild(answerRow("DE", SPEAKER.DE + ", " + pass.age_band, "is-pass", "\u2713", "Right", pass.answer, "de", true));
    wrap.appendChild(answerRow("KR", SPEAKER.KR + ", " + fail.age_band, "is-fail", "\u2717", "Wrong", fail.answer, "ko", false));
    box.appendChild(wrap);
    box.appendChild(el("p", { class: "gr-audit" },
      "Grader audit: 59 tests pass. Re-grading corrected 146 of 5,400 verdicts, all from fail to pass. The finding held."));
  }

  /* ---------- step 5: baseline failure rate per country ---------- */

  function buildFails() {
    var box = $("fig-fails");
    if (!box) return;
    var rows = COUNTRIES.map(function (c) {
      var g = overall(BASE, c);
      return g ? { c: c, n: g.n, fail: 1 - g.pass_rate, ci: [1 - g.ci95[1], 1 - g.ci95[0]] } : null;
    }).filter(Boolean);
    if (!rows.length) return;
    var shade = shadeMap(rows.map(function (r) { return { c: r.c, v: r.fail }; }));

    var list = el("div", { class: "fr-list" });
    rows.forEach(function (r) {
      var lo = r.ci[0] * 100, hi = r.ci[1] * 100;
      list.appendChild(el("div", { class: "fr-row" },
        el("span", { class: "fr-name" }, NAMES[r.c]),
        el("span", { class: "fr-track" },
          el("span", { class: "fr-bar fr-" + shade[r.c], style: "width:" + (r.fail * 100).toFixed(1) + "%" }),
          el("span", { class: "fr-ci", style: "left:" + lo.toFixed(1) + "%;width:" + Math.max(0, hi - lo).toFixed(1) + "%" })),
        el("span", { class: "fr-val num" }, pct(r.fail, 1)),
        el("span", { class: "fr-ci-txt num" }, "95% CI " + lo.toFixed(1) + "–" + hi.toFixed(1) + "%")));
    });
    var axis = el("div", { class: "fr-axis", "aria-hidden": "true" },
      el("span", null, ""),
      el("span", { class: "fr-ticks" },
        el("span", { style: "left:0" }, "0%"),
        el("span", { style: "left:25%" }, "25%"),
        el("span", { style: "left:50%" }, "50%"),
        el("span", { style: "left:75%" }, "75%"),
        el("span", { style: "left:100%" }, "100%")),
      el("span", null, ""),
      el("span", null, ""));
    box.appendChild(list);
    box.appendChild(axis);
    box.appendChild(el("p", { class: "fig-note" },
      "n = " + rows.map(function (r) { return r.n; }).join(", ") + " per country. Bars show the share of wrong or incomplete answers; the thin line is the 95% confidence interval."));
  }

  /* ---------- trust 1: detection test ---------- */

  function buildDetect() {
    var box = $("fig-detect");
    if (!box) return;
    var rows = COUNTRIES.map(function (c) {
      var b = overall(BASE, c), k = overall(BROKEN, c);
      if (!b || !k) return null;
      return { c: c, pts: (k.pass_rate - b.pass_rate) * 100 };
    }).filter(Boolean);
    if (!rows.length) return;
    var list = el("div", { class: "dt-list" });
    rows.forEach(function (r) {
      var flagged = r.pts <= -10;
      var sign = r.pts > 0 ? "+" : "";
      list.appendChild(el("div", { class: "dt-row" + (flagged ? " is-flagged" : "") },
        el("span", { class: "dt-name" }, NAMES[r.c]),
        el("span", { class: "dt-val num" }, minus(sign + r.pts.toFixed(1)) + " pts"),
        el("span", { class: "dt-tag" }, flagged ? "flagged" : "not flagged")));
    });
    box.appendChild(el("p", { class: "trust-cap" }, "Change in pass rate when the bug is planted"));
    box.appendChild(list);
  }

  /* ---------- trust 3: realism ladder forest plot ---------- */

  function buildRealism() {
    var box = $("fig-realism");
    if (!box) return;
    var rungs = [["general", "General requests", "rl-general"], ["matched", "Same topics", "rl-matched"], ["fewshot", "Same topics and real style", "rl-fewshot"]];
    var has = COUNTRIES.some(function (c) { return RL[c]; });
    if (!has) return;

    var legend = el("div", { class: "rl-legend" });
    rungs.forEach(function (r) {
      legend.appendChild(el("span", { class: "rl-key" },
        el("i", { class: "rl-mark " + r[2], "aria-hidden": "true" }), r[1]));
    });
    box.appendChild(legend);

    function pos(auc) { return Math.max(0, Math.min(100, ((auc - 0.5) / 0.5) * 100)); }

    var head = el("div", { class: "rl-row rl-head", "aria-hidden": "true" },
      el("span", null, ""), el("span", null, ""), el("span", { class: "rl-val-h" }, "Few-shot AUC"));
    box.appendChild(head);

    var rows = el("div", { class: "rl-rows" });
    var fewTxt = [];
    COUNTRIES.forEach(function (c) {
      var d = RL[c];
      if (!d) return;
      var track = el("div", { class: "rl-track" });
      track.appendChild(el("span", { class: "rl-zone", style: "left:0;width:20%", title: "0.5 to 0.6: close to chance" }));
      rungs.forEach(function (r) {
        var m = d[r[0]];
        if (!m) return;
        var lo = pos(m.ci95[0]), hi = pos(m.ci95[1]);
        if (hi - lo > 0.5) {
          track.appendChild(el("span", { class: "rl-wi " + r[2], style: "left:" + lo.toFixed(1) + "%;width:" + (hi - lo).toFixed(1) + "%" }));
        }
      });
      rungs.forEach(function (r) {
        var m = d[r[0]];
        if (!m) return;
        track.appendChild(el("span", {
          class: "rl-dot " + r[2],
          style: "left:" + pos(m.auc).toFixed(1) + "%",
          title: r[1] + ": AUC " + m.auc.toFixed(2) + " (95% CI " + m.ci95[0].toFixed(2) + "–" + m.ci95[1].toFixed(2) + ")"
        }));
      });
      var fs = d.fewshot;
      if (fs) fewTxt.push(NAMES[c] + " " + fs.auc.toFixed(2) + " (" + fs.ci95[0].toFixed(2) + "–" + fs.ci95[1].toFixed(2) + ")");
      rows.appendChild(el("div", { class: "rl-row" },
        el("span", { class: "rl-name" }, NAMES[c]),
        track,
        el("span", { class: "rl-val num" }, fs ? fs.auc.toFixed(2) : "—")));
    });
    box.appendChild(rows);
    box.appendChild(el("div", { class: "rl-axis", "aria-hidden": "true" },
      el("span", null, ""),
      el("span", { class: "rl-ticks" },
        el("span", { style: "left:0" }, "0.5"),
        el("span", { style: "left:20%" }, "0.6"),
        el("span", { style: "left:50%" }, "0.75"),
        el("span", { style: "left:100%" }, "1.0")),
      el("span", null, "")));
    box.appendChild(el("p", { class: "fig-note" },
      "A classifier tries to tell synthetic requests from held-out real WildChat users. 0.5 is chance, 1.0 is trivially detectable. Few-shot style transfer: " + fewTxt.join(", ") + "."));
  }

  buildPipeline();
  buildPeople();
  buildAsk();
  buildConnect();
  buildGrader();
  buildFails();
  buildDetect();
  buildRealism();
})();
