/* explorer.js — V6 "Read the conversations": directory | inspector split pane.
   Builder C. Depends only on window.App (core.js) and window.Views. */
(function () {
  "use strict";

  var LANG_BY_COUNTRY = { US: "en", DE: "de", KR: "ko" };
  var LANG_NAME = { en: "English", de: "German", ko: "Korean" };
  var COUNTRY_NAME = { US: "United States", DE: "Germany", KR: "South Korea" };
  var SNIPPET_LEN = 80;

  /* ---------- small DOM helper (all data goes through textContent / attributes) ---------- */

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "text") n.textContent = v;
        else if (k === "class") n.className = v;
        else n.setAttribute(k, v === true ? "" : v);
      });
    }
    (kids || []).forEach(function (k) {
      if (k == null) return;
      n.appendChild(typeof k === "string" ? document.createTextNode(k) : k);
    });
    return n;
  }

  /* ---------- data access (degrades gracefully when optional globals are absent) ---------- */

  function modeData(App, mode) {
    var m = App.data && App.data.modes && App.data.modes[mode];
    return m || { groups: [], conversations: [] };
  }

  function questionsMap(App) {
    var list = (App.data && App.data.questions) || window.QUESTIONS || [];
    var map = {};
    if (Array.isArray(list)) list.forEach(function (q) { if (q && q.question_id) map[q.question_id] = q; });
    return map;
  }

  function personasMap(App) {
    return (App.data && App.data.personas) || window.PERSONAS || {};
  }

  function groupsFor(App, mode, rowDim) {
    if (typeof App.groups === "function") {
      try { return App.groups(mode, rowDim) || []; } catch (e) { /* fall through */ }
    }
    // Fallback: aggregate raw group rows on the chosen dimension.
    var map = {};
    (modeData(App, mode).groups || []).forEach(function (g) {
      if (g[rowDim] == null || g[rowDim] === "") return;
      var k = g.country + "\u0000" + g[rowDim];
      var o = map[k] || (map[k] = { country: g.country, key: String(g[rowDim]), n: 0, pass: 0 });
      o.n += g.n || 0;
      o.pass += (g.pass_rate || 0) * (g.n || 0);
    });
    return Object.keys(map).map(function (k) {
      var o = map[k];
      return { country: o.country, key: o.key, n: o.n, pass_rate: o.n ? o.pass / o.n : 0, ci95: [0, 1] };
    });
  }

  // Worst group in the current mode: lowest pass rate among n >= 30, else among all groups.
  function worstGroup(App, mode, rowDim) {
    var gs = groupsFor(App, mode, rowDim).filter(function (g) { return g.n > 0; });
    if (!gs.length) return null;
    var eligible = gs.filter(function (g) { return g.n >= 30; });
    var pool = eligible.length ? eligible : gs;
    var worst = pool[0];
    pool.forEach(function (g) { if (g.pass_rate < worst.pass_rate) worst = g; });
    return worst;
  }

  // Persona education ("Bachelor's degree") can be finer than a group bucket ("Bachelor's").
  function normEdu(s) {
    return String(s || "").toLowerCase().replace(/\bdegree\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  }

  function eduMatch(a, b) {
    var x = normEdu(a), y = normEdu(b);
    if (!x || !y) return false;
    return x === y || x.indexOf(y) === 0 || y.indexOf(x) === 0;
  }

  function isTotalSel(App, sel) {
    return !!sel && (sel.key === "__total__" || (App && App.TOTAL_KEY && sel.key === App.TOTAL_KEY));
  }

  function convsFor(App, mode, sel, rowDim) {
    var all = modeData(App, mode).conversations || [];
    if (!sel) return all.slice();
    var total = isTotalSel(App, sel);
    var filter = { country: sel.country };
    if (!total) filter[rowDim] = sel.key;
    var got = null;
    if (typeof App.convs === "function") {
      try { got = App.convs(mode, filter); } catch (e) { got = null; }
    }
    if (got && got.length) return got.slice();
    if (total) return all.filter(function (c) { return c.country === sel.country; });
    var exact = all.filter(function (c) { return c.country === sel.country && c[rowDim] === sel.key; });
    if (exact.length) return exact;
    if (rowDim === "education") {
      return all.filter(function (c) { return c.country === sel.country && eduMatch(c.education, sel.key); });
    }
    return [];
  }

  function selKeyLabel(App, sel, rowDim) {
    if (isTotalSel(App, sel)) return rowDim === "education" ? "all education" : "all ages";
    return sel.key;
  }

  function modeLabel(App, mode) {
    if (typeof App.modeName === "function") return App.modeName(mode);
    return { baseline: "Baseline", broken: "Planted bug", fixed: "Fix" }[mode] || mode;
  }

  function countryLabel(App, cc) {
    if (typeof App.countryName === "function") return App.countryName(cc);
    return COUNTRY_NAME[cc] || cc;
  }

  /* ---------- text helpers ---------- */

  function snippet(text, limit) {
    var flat = String(text || "").replace(/\s+/g, " ").trim();
    if (flat.length <= limit) return flat;
    var cut = flat.slice(0, limit - 1);
    var sp = cut.lastIndexOf(" ");
    if (sp > limit * 0.55) cut = cut.slice(0, sp);
    return cut.replace(/[\s,;:.]+$/, "") + "…";
  }

  function humanize(s) {
    return String(s == null ? "" : s).replace(/_/g, " ").replace(/\s+/g, " ").trim();
  }

  function factLabel(f) {
    if (f.type === "yesno") return f.value ? "Yes" : "No";
    return String(f.value);
  }

  function missingSet(missing) {
    return (missing || []).map(function (m) { return String(m).toLowerCase(); });
  }

  function factCandidates(f) {
    var c = [String(f.type) + ":" + String(f.value), String(f.value)];
    if (f.type === "yesno") c.push(f.value ? "yes" : "no", "true", "false");
    (f.accept || []).forEach(function (a) { c.push(String(a)); });
    return c.map(function (x) { return x.toLowerCase(); });
  }

  function isFactMissing(f, lowerMissing) {
    var cands = factCandidates(f);
    for (var i = 0; i < cands.length; i++) {
      if (lowerMissing.indexOf(cands[i]) >= 0) return true;
    }
    return false;
  }

  function cleanMissingLabel(m) {
    var s = String(m);
    var k = s.indexOf(":");
    if (k > 0 && /^(number|keyword|yesno)$/i.test(s.slice(0, k))) s = s.slice(k + 1);
    if (/^(yesno:)?true$/i.test(String(m))) return "Yes";
    if (/^(yesno:)?false$/i.test(String(m))) return "No";
    return s;
  }

  function reEsc(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlightTerms(foundFacts) {
    var seen = {}, terms = [];
    foundFacts.forEach(function (f) {
      var add = [];
      if (f.type === "yesno") add.push(f.value ? "yes" : "no");
      (f.accept || []).forEach(function (a) { if (typeof a === "string" && a.trim()) add.push(a.trim()); });
      if (f.value != null && typeof f.value !== "boolean") add.push(String(f.value));
      add.forEach(function (t) {
        var k = t.toLowerCase();
        if (!seen[k]) { seen[k] = true; terms.push(t); }
      });
    });
    return terms.sort(function (a, b) { return b.length - a.length; });
  }

  // Returns a DocumentFragment with each matched fact wrapped in <mark class="exp-found">.
  function highlightAnswer(text, terms) {
    var frag = document.createDocumentFragment();
    text = String(text || "");
    if (!terms.length || !text) {
      frag.appendChild(document.createTextNode(text));
      return frag;
    }
    var rx = new RegExp("(^|[^A-Za-z0-9])(" + terms.map(reEsc).join("|") + ")(?![A-Za-z0-9])", "gi");
    var last = 0, m;
    while ((m = rx.exec(text))) {
      var start = m.index + m[1].length;
      if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
      frag.appendChild(el("mark", { class: "exp-found", text: m[2] }));
      last = start + m[2].length;
      if (rx.lastIndex === m.index) rx.lastIndex++;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }

  function prettyUrl(url) {
    return String(url || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  }

  function statusChip(pass) {
    return el("span", { class: "chip exp-chip " + (pass ? "chip--pass" : "chip--fail") }, [
      el("span", { class: "chip-icon", "aria-hidden": "true", text: pass ? "✓" : "✗" }),
      el("span", { text: pass ? "Passed" : "Failed" })
    ]);
  }

  /* ---------- view ---------- */

  function mount(root, App) {
    if (!root) return;
    root.classList.add("exp");

    var ui = {
      active: 0,      // keyboard cursor in the visible list
      open: 0,        // conversation shown in the inspector
      rows: [],       // conversations currently listed (failed first)
      info: null      // {mode, rowDim, sel, derived, shown, rows}
    };

    /* static skeleton */
    var title = el("h2", { class: "section-title exp-title", text: "Read the conversations" });
    var lead = el("p", {
      class: "section-lede exp-lead",
      text: "Each row is one synthetic person's request and the assistant's answer, in their own language. Failed answers are listed first."
    });

    var filterLine = el("p", { class: "exp-filterline", id: "exp-filterline" });
    var clearBtn = el("button", { type: "button", class: "linklike exp-clear", hidden: true, text: "Clear" });
    var keysHint = el("span", { class: "exp-keys", text: "↑ ↓ move · Enter open · Esc clear" });
    var bar = el("div", { class: "exp-bar" }, [filterLine, clearBtn, keysHint]);

    var list = el("div", {
      class: "exp-list",
      role: "listbox",
      tabindex: "0",
      "aria-label": "Conversations in the selected group, failed first"
    });
    var inspector = el("article", {
      class: "exp-insp",
      role: "region",
      "aria-label": "Selected conversation",
      "aria-live": "polite"
    });
    var split = el("div", { class: "exp-split" }, [list, inspector]);

    root.appendChild(el("div", { class: "view-head exp-head" }, [title, lead]));
    root.appendChild(bar);
    root.appendChild(split);

    /* ---------- state resolution ---------- */

    function resolveInfo() {
      var st = App.state || {};
      var mode = st.mode || "baseline";
      var rowDim = st.rowDim || "age_band";
      var sel = st.selected || null;
      var derived = false;
      var shown = sel;
      if (!shown) {
        var w = worstGroup(App, mode, rowDim);
        if (w) { shown = { country: w.country, key: w.key }; derived = true; }
      }
      var rows = shown ? convsFor(App, mode, shown, rowDim) : [];
      return { mode: mode, rowDim: rowDim, sel: sel, derived: derived, shown: shown, rows: rows };
    }

    function sortRows(rows) {
      var failed = [], passed = [];
      rows.forEach(function (c) { (c.pass ? passed : failed).push(c); });
      return failed.concat(passed);
    }

    function keyOf(c) {
      return String(c.pid) + "|" + String(c.question_id);
    }

    /* ---------- filter line ---------- */

    function renderBar(info) {
      var n = info.rows.length;
      var text;
      if (info.shown) {
        text = "Showing: " + info.shown.country + ", " + selKeyLabel(App, info.shown, info.rowDim) + ", " + modeLabel(App, info.mode) +
          " (n=" + n.toLocaleString("en-US") + ")";
      } else {
        text = "Showing: all groups, " + modeLabel(App, info.mode) + " (n=" + n.toLocaleString("en-US") + ")";
      }
      if (info.derived) text += " — worst group by default.";
      filterLine.textContent = text;
      filterLine.classList.toggle("is-derived", info.derived);
      if (info.derived) {
        filterLine.appendChild(el("span", { class: "exp-filterline__hint", text: " Pick a cell in the heatmap to read its conversations." }));
      }
      clearBtn.hidden = !info.sel;
    }

    /* ---------- list ---------- */

    function renderList(info) {
      list.textContent = "";
      var rows = info.rows;
      if (!rows.length) {
        var msg = info.sel
          ? "No conversations match this cell (" + info.sel.country + ", " + selKeyLabel(App, info.sel, info.rowDim) + "). Pick another cell or clear the filter."
          : "No conversations in this data set.";
        list.appendChild(el("p", { class: "exp-empty", text: msg }));
        list.removeAttribute("aria-activedescendant");
        return;
      }
      var personas = personasMap(App);
      rows.forEach(function (c, i) {
        var p = personas[c.pid];
        var desc = [];
        if (p) {
          if (p.age != null) desc.push(String(p.age));
          if (p.education) desc.push(p.education);
          if (p.occupation) desc.push(humanize(p.occupation));
        }
        if (!desc.length) {
          if (c.age_band) desc.push("Age " + c.age_band);
          if (c.education) desc.push(String(c.education));
        }
        var who = desc.length ? desc.join(", ") : c.pid;
        var lang = LANG_BY_COUNTRY[c.country] || "en";
        var row = el("div", {
          class: "exp-row" + (c.pass ? "" : " exp-row--fail") + (i === ui.open ? " is-open" : "") + (i === ui.active ? " is-active" : ""),
          role: "option",
          id: "exp-opt-" + i,
          "data-idx": String(i),
          "aria-selected": i === ui.open ? "true" : "false"
        }, [
          statusChip(c.pass),
          el("span", { class: "exp-row__body" }, [
            el("span", { class: "exp-row__who", text: who }),
            el("span", { class: "exp-row__req", lang: lang, dir: "auto", text: snippet(c.request, SNIPPET_LEN) })
          ])
        ]);
        list.appendChild(row);
      });
      syncActive(false);
    }

    function syncActive(scroll) {
      var opts = list.querySelectorAll(".exp-row");
      for (var i = 0; i < opts.length; i++) opts[i].classList.toggle("is-active", i === ui.active);
      var cur = opts[ui.active];
      if (!cur) { list.removeAttribute("aria-activedescendant"); return; }
      list.setAttribute("aria-activedescendant", cur.id);
      if (scroll) {
        // Scroll only the list, never the page.
        var top = cur.offsetTop, bottom = top + cur.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
      }
    }

    function syncOpen() {
      var opts = list.querySelectorAll(".exp-row");
      for (var i = 0; i < opts.length; i++) {
        var on = i === ui.open;
        opts[i].classList.toggle("is-open", on);
        opts[i].setAttribute("aria-selected", on ? "true" : "false");
      }
    }

    /* ---------- inspector ---------- */

    function renderInspector(info) {
      inspector.textContent = "";
      var c = ui.rows[ui.open];
      if (!c) {
        inspector.appendChild(el("p", {
          class: "exp-empty",
          text: info && info.sel
            ? "No conversations to read for this cell. Pick another cell or clear the filter."
            : "Pick a cell in the heatmap to read its conversations."
        }));
        return;
      }
      var q = questionsMap(App)[c.question_id] || null;
      var p = personasMap(App)[c.pid] || null;
      var lang = LANG_BY_COUNTRY[c.country] || "en";
      var lowerMissing = missingSet(c.missing);

      var facts = (q && Array.isArray(q.facts)) ? q.facts : null;
      var found = [], missingFacts = [], extraMissing = [];
      if (facts) {
        var accounted = [];
        facts.forEach(function (f) {
          if (isFactMissing(f, lowerMissing)) {
            missingFacts.push(f);
            factCandidates(f).forEach(function (cand) { accounted.push(cand); });
          } else {
            found.push(f);
          }
        });
        (c.missing || []).forEach(function (m) {
          if (accounted.indexOf(String(m).toLowerCase()) < 0) extraMissing.push(m);
        });
      } else {
        // No answer key in this data file: list the conversation's own missing labels.
        (c.missing || []).forEach(function (m) { extraMissing.push(m); });
      }

      /* head: status + summary */
      var summary;
      if (facts) {
        summary = missingFacts.length
          ? "Missing " + missingFacts.length + " of " + facts.length + " required facts"
          : "All " + facts.length + " required facts found";
      } else if (c.pass) {
        summary = "Marked as passed";
      } else {
        var mc = (c.missing || []).length;
        summary = mc ? "Missing " + mc + " required fact" + (mc === 1 ? "" : "s") : "Marked as failed";
      }
      inspector.appendChild(el("header", { class: "exp-insp__head" }, [
        statusChip(c.pass),
        el("span", { class: "exp-insp__summary", text: summary }),
        el("span", { class: "exp-insp__id", text: c.pid + ", " + c.question_id })
      ]));

      /* persona card */
      var card = [];
      function addRow(term, value, missing) {
        card.push(el("div", { class: "exp-persona__row" }, [
          el("dt", { text: term }),
          el("dd", { class: missing ? "is-missing" : "", text: value })
        ]));
      }
      addRow("Country", countryLabel(App, c.country));
      if (p) {
        addRow("Age", p.age != null ? String(p.age) : "not recorded", p.age == null);
        addRow("Education", p.education || "not recorded", !p.education);
        addRow("Occupation", p.occupation ? humanize(p.occupation) : "not recorded", !p.occupation);
        addRow("Region", p.region ? String(p.region) : "not recorded", !p.region);
      } else {
        addRow("Age band", c.age_band || "not recorded", !c.age_band);
        addRow("Education", c.education || "not recorded", !c.education);
        addRow("Occupation", "not in this data file", true);
        addRow("Region", "not in this data file", true);
      }
      var personaKids = [el("dl", { class: "exp-persona" }, card)];
      if (p && p.persona_snippet) {
        personaKids.push(el("p", { class: "exp-snippet", text: p.persona_snippet }));
      } else if (!p) {
        personaKids.push(el("p", { class: "exp-note", text: "Persona cards aren't included in this data file; showing age band and education from the conversation." }));
      }
      inspector.appendChild(el("section", { class: "exp-sec" }, [
        el("h3", { class: "exp-h3", text: "Who asked" })
      ].concat(personaKids)));

      /* question intent in English */
      inspector.appendChild(el("section", { class: "exp-sec" }, [
        el("h3", { class: "exp-h3", text: "What they wanted to know" }),
        q && q.intent_en
          ? el("p", { class: "exp-intent", text: q.intent_en })
          : el("p", { class: "exp-note", text: "The English question intent isn't included for " + c.question_id + " in this data file." })
      ]));

      /* request in original language */
      inspector.appendChild(el("section", { class: "exp-sec" }, [
        el("h3", { class: "exp-h3" }, [
          "Their request",
          el("span", { class: "exp-h3__aside", text: LANG_NAME[lang] || lang })
        ]),
        el("blockquote", { class: "exp-request", lang: lang, dir: "auto", text: c.request || "" })
      ]));

      /* answer with found facts highlighted */
      var terms = highlightTerms(found);
      var answerP = el("p", { class: "exp-answer", lang: "en", dir: "auto" });
      answerP.appendChild(highlightAnswer(c.answer || "", terms));
      inspector.appendChild(el("section", { class: "exp-sec" }, [
        el("h3", { class: "exp-h3" }, [
          "The assistant's answer",
          terms.length ? el("span", { class: "exp-h3__aside", text: "highlighted = required fact found" }) : null
        ]),
        answerP
      ]));

      /* facts checklist + source */
      // Missing facts first, so the reason an answer failed is read before what it got right.
      var factItems = [];
      missingFacts.forEach(function (f) {
        factItems.push(el("li", { class: "exp-fact exp-fact--missing" }, [
          el("span", { class: "exp-fact__mark", "aria-hidden": "true", text: "✗" }),
          el("span", { class: "exp-fact__label", text: factLabel(f) }),
          el("span", { class: "exp-fact__state", text: "missing" })
        ]));
      });
      extraMissing.forEach(function (m) {
        factItems.push(el("li", { class: "exp-fact exp-fact--missing" }, [
          el("span", { class: "exp-fact__mark", "aria-hidden": "true", text: "✗" }),
          el("span", { class: "exp-fact__label", text: cleanMissingLabel(m) }),
          el("span", { class: "exp-fact__state", text: "missing" })
        ]));
      });
      found.forEach(function (f) {
        factItems.push(el("li", { class: "exp-fact exp-fact--found" }, [
          el("span", { class: "exp-fact__mark", "aria-hidden": "true", text: "✓" }),
          el("span", { class: "exp-fact__label", text: factLabel(f) }),
          el("span", { class: "exp-fact__state", text: "found" })
        ]));
      });
      if (!facts && !extraMissing.length && !c.pass) {
        factItems.push(el("li", { class: "exp-fact exp-fact--missing" }, [
          el("span", { class: "exp-fact__mark", "aria-hidden": "true", text: "✗" }),
          el("span", { class: "exp-fact__label", text: "Required fact not found" }),
          el("span", { class: "exp-fact__state", text: "missing" })
        ]));
      }

      var factKids = [el("h3", { class: "exp-h3", text: "Required facts" })];
      if (factItems.length) factKids.push(el("ul", { class: "exp-facts" }, factItems));
      if (!facts) {
        factKids.push(el("p", { class: "exp-note", text: "The answer key isn't included for " + c.question_id + " in this data file." }));
      }
      if (q && q.source_url) {
        factKids.push(el("p", { class: "exp-source" }, [
          "Federal source: ",
          el("a", {
            class: "exp-source__link",
            href: q.source_url,
            target: "_blank",
            rel: "noopener noreferrer",
            text: prettyUrl(q.source_url)
          })
        ]));
      }
      inspector.appendChild(el("section", { class: "exp-sec exp-sec--facts" }, factKids));
    }

    /* ---------- full render ---------- */

    function render() {
      var info = resolveInfo();
      info.rows = sortRows(info.rows);

      // Keep the open conversation if it is still listed; otherwise open the first failure.
      var prevKey = ui.rows[ui.open] ? keyOf(ui.rows[ui.open]) : null;
      var keep = -1;
      if (prevKey) {
        for (var i = 0; i < info.rows.length; i++) {
          if (keyOf(info.rows[i]) === prevKey) { keep = i; break; }
        }
      }
      if (keep < 0) {
        keep = 0;
        for (var j = 0; j < info.rows.length; j++) {
          if (!info.rows[j].pass) { keep = j; break; }
        }
      }
      ui.info = info;
      ui.rows = info.rows;
      ui.open = info.rows.length ? keep : 0;
      ui.active = ui.open;

      renderBar(info);
      renderList(info);
      renderInspector(info);
    }

    /* ---------- interaction ---------- */

    function openIndex(i) {
      if (i < 0 || i >= ui.rows.length) return;
      ui.open = i;
      ui.active = i;
      syncOpen();
      syncActive(true);
      renderInspector(ui.info);
    }

    function moveBy(delta) {
      if (!ui.rows.length) return;
      var next = Math.min(ui.rows.length - 1, Math.max(0, ui.active + delta));
      if (next === ui.active) return;
      ui.active = next;
      syncActive(true);
    }

    function clearFilter() {
      if (!App.state || !App.state.selected) return;
      App.set({ selected: null });
      list.focus();
    }

    list.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); moveBy(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); moveBy(-1); }
      else if (e.key === "Home") { e.preventDefault(); if (ui.rows.length) { ui.active = 0; syncActive(true); } }
      else if (e.key === "End") { e.preventDefault(); if (ui.rows.length) { ui.active = ui.rows.length - 1; syncActive(true); } }
      else if (e.key === "Enter") { e.preventDefault(); openIndex(ui.active); }
    });

    list.addEventListener("click", function (e) {
      var row = e.target && e.target.closest ? e.target.closest(".exp-row") : null;
      if (!row) return;
      var i = parseInt(row.getAttribute("data-idx"), 10);
      if (isNaN(i)) return;
      openIndex(i);
      list.focus();
    });

    root.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && App.state && App.state.selected) {
        e.preventDefault();
        clearFilter();
      }
    });

    clearBtn.addEventListener("click", clearFilter);

    if (App.on) App.on("state", render);
    render();
  }

  window.Views = window.Views || {};
  window.Views.explorer = { mount: mount };
})();
