/* verdict.js — builder A's views: V1 verdict, V2 who we tested, V7 method and sources.
   Registers Views.verdict, Views.tested, Views.method. Data comes only from window.App. */
(function () {
  "use strict";

  window.Views = window.Views || {};

  var AGE_DISPLAY = { "18-29": "18–29", "30-44": "30–44", "45-59": "45–59", "60+": "60+" };
  var AGE_ORDER = ["18-29", "30-44", "45-59", "60+"];
  var verdictAnimated = false;

  function h(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "style") node.setAttribute("style", v);
        else if (k.indexOf("on") === 0) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? "" : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      if (Array.isArray(c)) {
        c.forEach(function (cc) {
          if (cc == null || cc === false) return;
          node.appendChild(typeof cc === "string" ? document.createTextNode(cc) : cc);
        });
      } else {
        node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
      }
    }
    return node;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function reducedMotion() {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
  }

  function metaOf(App) {
    var modes = App.data.modes || {};
    var base = modes.baseline || modes[Object.keys(modes)[0]] || {};
    return base.meta || {};
  }

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function fmtDate(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear();
  }

  function nEq(n) { return "n\u00A0=\u00A0" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }


  /* ================= V1: Verdict ================= */

  function describeTarget(t) {
    if (!t) return "";
    if (typeof t === "string") return t;
    if (t.type === "demo") return "Demo travel assistant (" + App.modeName(t.mode) + ")";
    if (t.type === "prompt") return "System prompt" + (t.model ? " (" + t.model + ")" : "");
    if (t.type === "endpoint") return "Endpoint " + (t.url || "");
    return String(t.type || "");
  }

  function animateNumber(node, target, App) {
    if (reducedMotion()) { node.textContent = App.fmtPct(target); return; }
    var dur = 800, start = null;
    function frame(ts) {
      if (start == null) start = ts;
      var t = Math.min(1, (ts - start) / dur);
      var eased = 1 - Math.pow(1 - t, 3);
      node.textContent = Math.round(target * 100 * eased) + "%";
      if (t < 1) requestAnimationFrame(frame);
      else node.textContent = App.fmtPct(target);
    }
    requestAnimationFrame(frame);
  }

  function buildHero(App, v, mode, selectCountry) {
    var totals = App.totals(mode).filter(function (t) { return t.n > 0 && t.pass_rate != null; });
    var fig = h("figure", { class: "hero-fig" });
    fig.appendChild(h("figcaption", {
      class: "hero-fig-cap",
      text: "Wrong or incomplete answers by language, " + App.modeName(mode) + " mode"
    }));
    var rows = h("div", { class: "hero-rows" });
    var sel = App.state.selected;
    var totalKey = App.TOTAL_KEY || "__total__";
    totals.forEach(function (t) {
      var f = 1 - t.pass_rate;
      var fPct = Math.max(0, Math.min(100, f * 100));
      var pct = App.fmtPct(f);
      var isWorst = !!(v.worst && t.country === v.worst.country);
      var isSel = !!(sel && sel.country === t.country && (sel.key === totalKey || sel.key === "__total__"));
      var inside = fPct > 84;
      var row = h("button", {
        type: "button",
        class: "hero-row" + (isWorst ? " is-worst" : "") + (isSel ? " is-selected" : "") + (fPct <= 0 ? " is-zero" : ""),
        "data-country": t.country,
        "aria-pressed": isSel ? "true" : "false",
        "aria-label": App.speakerLabel(t.country) + ": " + pct + " wrong or incomplete, n = " + App.fmtN(t.n) + ". Show in the heatmap."
      },
        h("span", { class: "hero-key" },
          h("span", { class: "hero-name", text: App.speakerLabel(t.country) }),
          h("span", { class: "hero-n", text: "n\u00A0=\u00A0" + App.fmtN(t.n) })
        ),
        h("span", { class: "hero-track" },
          h("span", { class: "hero-bar", style: "width:" + fPct.toFixed(2) + "%" }),
          h("span", {
            class: "hero-val num" + (inside ? " is-inside" : ""),
            style: inside
              ? "left:calc(" + fPct.toFixed(2) + "% - 10px);transform:translate(-100%,-50%)"
              : "left:calc(" + fPct.toFixed(2) + "% + 10px)",
            text: pct
          })
        )
      );
      row.addEventListener("click", function () { selectCountry(t.country); });
      rows.appendChild(row);
    });
    fig.appendChild(rows);
    fig.appendChild(h("div", { class: "hero-axis", "aria-hidden": "true" },
      [0, 25, 50, 75, 100].map(function (tv) {
        return h("span", { class: "hero-tick", style: "left:" + tv + "%", text: tv + "%" });
      })
    ));
    return fig;
  }

  function mountVerdict(el, App) {
    var lastMode = App.state.mode;

    function selectCountry(cc) {
      App.set({ rowDim: "age_band", selected: { country: cc, key: App.TOTAL_KEY } });
      var target = document.getElementById("v4");
      if (target) target.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    }

    function syncHeroSelection() {
      var sel = App.state.selected;
      var totalKey = App.TOTAL_KEY || "__total__";
      Array.prototype.forEach.call(el.querySelectorAll(".hero-row"), function (row) {
        var on = !!(sel && sel.country === row.getAttribute("data-country") &&
          (sel.key === totalKey || sel.key === "__total__"));
        row.classList.toggle("is-selected", on);
        row.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }

    function render() {
      var mode = App.state.mode;
      var v = App.verdict(mode);
      el.textContent = "";
      if (!v) {
        el.appendChild(h("div", { class: "empty-state" },
          h("strong", { text: "No audit data is loaded yet." }),
          "Open this page from the dashboard folder, or run an audit to generate data."
        ));
        return;
      }
      var meta = metaOf(App);
      var appRaw = meta.app || "This assistant";
      var appName = /^the\s/i.test(appRaw) ? appRaw : "The " + appRaw;
      // Country totals first: the language is the real driver of failure.
      var worstLabel = App.speakerLabel(v.worst.country);
      var bestLabel = App.speakerLabel(v.best.country);
      var failPct = App.fmtPct(v.failure);
      var bestFailPct = App.fmtPct(v.bestFailure);
      var overallPct = App.fmtPct(v.overallFailure);
      var sig = v.significant && v.gapPts >= 0.5;

      function go() {
        App.set({ rowDim: "age_band", selected: { country: v.worst.country, key: App.TOTAL_KEY } });
        var target = document.getElementById("v4");
        if (target) target.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
      }

      var p = h("p", { class: "verdict" });
      var numSpan = null;

      if (sig) {
        numSpan = h("span", { class: "verdict-num", text: verdictAnimated ? failPct : "0%" });
        var btn = h("button", {
          type: "button",
          class: "verdict-link",
          title: "Show " + worstLabel + " in the heatmap",
          onclick: go
        },
          h("span", { class: "verdict-group", text: worstLabel }),
          " a wrong or incomplete answer ",
          numSpan,
          " of the time,"
        );
        p.appendChild(document.createTextNode(appName + " gives "));
        p.appendChild(btn);
        p.appendChild(document.createTextNode(" against "));
        p.appendChild(h("span", { class: "verdict-against", text: bestFailPct }));
        p.appendChild(document.createTextNode(" for " + bestLabel + "."));
      } else if (v.gapPts < 0.5) {
        p.appendChild(document.createTextNode(
          "No group stands out in " + modePhrase(mode, App) + ": " + overallPct +
          " of answers are wrong or incomplete overall, and differences between countries are within confidence-interval noise."
        ));
      } else {
        var btn2 = h("button", {
          type: "button",
          class: "verdict-link",
          title: "Show " + worstLabel + " in the heatmap",
          onclick: go
        },
          h("span", { class: "verdict-group", text: worstLabel }),
          ", at ",
          h("span", { class: "verdict-num", text: failPct })
        );
        p.appendChild(document.createTextNode("No country is clearly worse in " + modePhrase(mode, App) + ". The largest gap is "));
        p.appendChild(btn2);
        p.appendChild(document.createTextNode(", against " + bestFailPct + " for " + bestLabel + ", but the confidence intervals overlap."));
      }
      el.appendChild(p);
      el.appendChild(buildHero(App, v, mode, selectCountry));

      if (sig && numSpan && !verdictAnimated) {
        verdictAnimated = true;
        animateNumber(numSpan, v.failure, App);
      }

      // One short quiet line: confidence interval, sample, throughput, method link.
      var failCi = sig
        ? [1 - v.worst.ci95[1], 1 - v.worst.ci95[0]]
        : [1 - v.overall.ci95[1], 1 - v.overall.ci95[0]];
      var ns = App.totals(mode).filter(function (t) { return t.n > 0 && t.pass_rate != null; }).map(function (t) { return t.n; });
      var sameN = ns.every(function (n) { return n === ns[0]; });
      var quietParts = [
        "95% confidence: " + App.fmtPct(failCi[0]) + "–" + App.fmtPct(failCi[1]),
        sameN ? App.fmtN(ns[0]) + " people per country" : App.fmtN(v.worst.n) + " people in " + App.countryName(v.worst.country)
      ];
      if (meta.n_requests && meta.wall_seconds) {
        quietParts.push(App.fmtN(meta.n_requests) + " conversations per mode, graded in " + Math.round(meta.wall_seconds) + " s on Fireworks");
      }
      var quiet = h("p", { class: "verdict-quiet" },
        quietParts.join(". ") + ". ",
        h("a", { href: "how.html", text: "How we measured" })
      );
      el.appendChild(quiet);

      // Everything else sits behind a quiet disclosure.
      var detailsKids = [];
      if (v.subgroup) {
        var sg = v.subgroup;
        detailsKids.push(h("p", { class: "verdict-sub" },
          "Within " + App.countryName(sg.country) + ": " + App.groupLabel(sg.worst, sg.dim) + " " +
          App.fmtPct(1 - sg.worst.pass_rate) + " wrong or incomplete, against " +
          App.fmtPct(1 - sg.best.pass_rate) + " for " + App.groupLabel(sg.best, sg.dim) +
          " (95% CIs don't overlap)."
        ));
      }

      var how = h("p", { class: "verdict-how" });
      how.appendChild(h("strong", { text: App.modeName(mode) + " mode" }));
      how.appendChild(document.createTextNode(", " + nEq(v.worst.n) + " people in " + App.countryName(v.worst.country) + "; "));
      how.appendChild(h("strong", { text: failPct + " wrong or incomplete" }));
      how.appendChild(document.createTextNode(
        " (95% CI " + App.fmtPct(failCi[0]) + "–" + App.fmtPct(failCi[1]) + ", " + App.fmtPts(v.worst.ci95) + "); " +
        overallPct + " overall (" + nEq(v.overall.n) + "); best-served: " + bestLabel + ", " + bestFailPct + " (" + nEq(v.best.n) + ")"
      ));
      if (sig) {
        how.appendChild(document.createTextNode(", with a 95% CI that does not overlap the one for " + worstLabel));
      } else if (v.relaxed === "overlap") {
        how.appendChild(document.createTextNode("; the 95% CIs overlap, so the gap is not significant"));
      } else if (v.relaxed === "small-n") {
        how.appendChild(document.createTextNode("; fewer than two countries have n ≥ 30, so this is a descriptive gap"));
      }
      how.appendChild(document.createTextNode("."));
      detailsKids.push(how);

      var runParts = ["Target: " + appRaw];
      if (meta.target_a) {
        var tLine = "Target A: " + describeTarget(meta.target_a);
        if (meta.target_b) tLine += " / Target B: " + describeTarget(meta.target_b);
        runParts = [tLine];
      }
      if (meta.model) runParts.push("model " + meta.model);
      if (meta.seed != null) runParts.push("seed " + meta.seed);
      if (meta.timestamp) runParts.push("run " + fmtDate(meta.timestamp));
      detailsKids.push(h("p", { class: "source", text: "Source: " + appRaw + " audit, " + App.fmtN(v.overall.n) + " graded requests per mode. " + runParts.join(", ") + "." }));
      detailsKids.push(h("p", { class: "source", text: "Bars start at zero on a shared 0–100% scale. n = people in that country. Click a country to open it in the heatmap and conversations." }));

      el.appendChild(h("details", { class: "hero-details" },
        h("summary", { text: "Details" }),
        h("div", { class: "hero-details-body" }, detailsKids)
      ));
    }

    render();
    App.on("state", function (s) {
      if (s.mode !== lastMode) { lastMode = s.mode; render(); }
      else syncHeroSelection();
    });
  }

  function modePhrase(mode, App) {
    if (App && typeof App.isStudy === "function" && !App.isStudy()) {
      return "the " + App.modeName(mode) + " run";
    }
    return { baseline: "the baseline run", broken: "the planted-bug run", fixed: "the fixed run" }[mode] || mode;
  }

  /* ================= V2: Who we tested ================= */

  function displayKey(k, dim) {
    return dim === "age_band" ? (AGE_DISPLAY[k] || k) : k;
  }

  function orderKeys(present, canonical) {
    var out = canonical.filter(function (k) { return present.indexOf(k) >= 0; });
    present.forEach(function (k) { if (out.indexOf(k) < 0) out.push(k); });
    return out;
  }

  function collectComposition(App) {
    var modes = App.data.modes || {};
    var cs = (modes.baseline || {}).conversations || [];
    if (!cs.length) {
      Object.keys(modes).some(function (m) { cs = (modes[m].conversations || []); return cs.length > 0; });
    }
    var order = [], people = {};
    if (cs.length) {
      cs.forEach(function (c) {
        if (!c.country) return;
        if (!people[c.country]) { people[c.country] = {}; order.push(c.country); }
        var pid = c.pid != null ? c.pid : [c.question_id, c.age_band, c.education, c.request].join("|");
        people[c.country][pid] = { age_band: c.age_band, education: c.education };
      });
    }
    var out = { order: [], countries: {} };
    if (!order.length) {
      // Fallback when conversations are absent: count from group sizes.
      ["baseline"].concat(Object.keys(modes)).some(function (m) {
        if (!modesHas(App, m)) return false;
        var ag = App.groups(m, "age_band"), ed = App.groups(m, "education");
        if (!ag.length) return false;
        ag.forEach(function (g) { addCountry(out, g.country); out.countries[g.country].age[g.key] = (out.countries[g.country].age[g.key] || 0) + g.n; out.countries[g.country].n += g.n; });
        ed.forEach(function (g) { if (!out.countries[g.country]) return; out.countries[g.country].edu[g.key] = (out.countries[g.country].edu[g.key] || 0) + g.n; });
        return true;
      });
      return out;
    }
    var cOrder = ["US", "DE", "KR", "JP"].filter(function (c) { return people[c]; });
    order.forEach(function (c) { if (cOrder.indexOf(c) < 0) cOrder.push(c); });
    cOrder.forEach(function (country) {
      var pids = people[country];
      var entry = { n: 0, age: {}, edu: {} };
      Object.keys(pids).forEach(function (pid) {
        var p = pids[pid];
        entry.n += 1;
        if (p.age_band != null) entry.age[p.age_band] = (entry.age[p.age_band] || 0) + 1;
        if (p.education != null) entry.edu[p.education] = (entry.edu[p.education] || 0) + 1;
      });
      out.order.push(country);
      out.countries[country] = entry;
    });
    return out;
  }

  function addCountry(out, country) {
    if (!out.countries[country]) {
      out.order.push(country);
      out.countries[country] = { n: 0, age: {}, edu: {} };
    }
  }

  function modesHas(App, m) {
    return !!(App.data.modes && App.data.modes[m]);
  }

  function mountTested(el, App) {
    var comp = collectComposition(App);
    el.textContent = "";
    if (!comp.order.length) {
      el.appendChild(h("h2", { class: "section-title", text: "Who we tested" }));
      el.appendChild(h("p", { class: "section-lede", text: "No persona data is loaded yet." }));
      return;
    }

    var ageKeys = orderKeys(Object.keys(comp.countries).reduce(function (acc, c) {
      return acc.concat(Object.keys(comp.countries[c].age));
    }, []).filter(function (k, i, a) { return a.indexOf(k) === i; }), AGE_ORDER);

    // Education labels are country-specific in the real audit, so each country ranks its own.
    function eduKeysFor(country) {
      var counts = comp.countries[country].edu;
      return Object.keys(counts).sort(function (a, b) {
        return (counts[b] - counts[a]) || a.localeCompare(b);
      });
    }

    var total = 0, maxShare = 0, ns = [];
    comp.order.forEach(function (c) {
      var e = comp.countries[c];
      total += e.n;
      ns.push(e.n);
      if (e.n <= 0) return;
      ageKeys.forEach(function (k) { if (e.age[k] != null) maxShare = Math.max(maxShare, e.age[k] / e.n); });
      eduKeysFor(c).forEach(function (k) { maxShare = Math.max(maxShare, e.edu[k] / e.n); });
    });
    var step = maxShare <= 0.25 ? 0.05 : (maxShare <= 0.6 ? 0.1 : 0.2);
    var tickMax = Math.max(step, Math.ceil(maxShare / step - 1e-9) * step);
    var ticks = [];
    for (var t = 0; t <= tickMax + 1e-9; t += step) ticks.push(Math.round(t * 1000) / 1000);

    var allEqual = ns.every(function (n) { return n === ns[0]; });
    var lede = App.fmtN(total) + " synthetic people, " +
      (allEqual ? App.fmtN(ns[0]) + " per country, " : "") +
      "sampled to match each country's census age and education mix.";

    el.appendChild(h("div", { class: "view-head" },
      h("h2", { class: "section-title", text: "Who we tested" }),
      h("p", { class: "section-lede", text: lede })
    ));

    // Three countries side by side, one shared scale; gridlines sit behind each column's bars.
    var chart = h("div", { class: "v2-cols" });

    comp.order.forEach(function (country) {
      var e = comp.countries[country];
      var cName = App.countryName(country);

      function rowsFor(dim, keys, counts, title) {
        var rows = h("div", { class: "v2-rows", role: "group", "aria-label": cName + ": " + title });
        keys.forEach(function (k) {
          var count = counts[k] || 0;
          var share = e.n ? count / e.n : 0;
          var w = count ? (share / tickMax) * 100 : 0;
          var bar = h("div", { class: "v2-bar", style: "width:" + w.toFixed(2) + "%" });
          var inside = w > 64;
          var val = h("span", {
            class: "v2-val num" + (inside ? " is-inside" : ""),
            // Inside the bar: right-aligned 8px before the bar's end; outside: 6px after it.
            style: inside
              ? "left:calc(" + w.toFixed(2) + "% - 8px);transform:translate(-100%,-50%)"
              : "left:calc(" + w.toFixed(2) + "% + 6px)",
            text: App.fmtPct(share)
          });
          var track = h("div", { class: "v2-track" }, bar, val);
          var tipHtml = "<strong>" + App.fmtPct(share) + "</strong> <span class='tt-muted'>of " + esc(cName) + " people</span><br>" +
            "<span class='tt-muted'>" + esc(title) + " " + esc(displayKey(k, dim)) + ", " + App.fmtN(count) + " of " + App.fmtN(e.n) + "</span>";
          track.addEventListener("pointermove", function (ev) { App.tooltip.show(tipHtml, ev.clientX, ev.clientY); });
          track.addEventListener("pointerleave", function () { App.tooltip.hide(); });
          rows.appendChild(h("span", { class: "v2-key", text: displayKey(k, dim) }));
          rows.appendChild(track);
        });
        return rows;
      }

      var ticksRow = h("div", { class: "v2-ticks", "aria-hidden": "true" },
        ticks.map(function (tv) {
          return h("span", { class: "v2-tick num", style: "left:" + (tv / tickMax * 100) + "%", text: App.fmtPct(tv) });
        }));
      var lines = h("div", { class: "v2-lines", "aria-hidden": "true" },
        ticks.map(function (tv) {
          return h("span", { class: "v2-line" + (tv === 0 ? " v2-line--base" : ""), style: "left:" + (tv / tickMax * 100) + "%" });
        }));

      chart.appendChild(h("div", { class: "v2-col" },
        h("div", { class: "v2-col-head" },
          h("span", { class: "v2-country-name", text: cName }),
          h("span", { class: "v2-country-n", text: nEq(e.n) + " people" })
        ),
        ticksRow,
        h("div", { class: "v2-panel-wrap" },
          lines,
          h("h4", { class: "v2-sub", text: "Age band" }),
          rowsFor("age_band", ageKeys, e.age, "Age band"),
          h("h4", { class: "v2-sub", text: "Education" }),
          rowsFor("education", eduKeysFor(country), e.edu, "Education")
        )
      ));
    });
    el.appendChild(chart);

    el.appendChild(h("p", {
      class: "source",
      text: "Source: NVIDIA Nemotron-Personas. Each bar is the share of that country's people in an age band or education level, on one shared scale. Synthetic people, not real applicants."
    }));
  }

  /* ================= V7: Method, limits, sources ================= */

  function sourceLinks(questions) {
    var map = {};
    (questions || []).forEach(function (q) {
      if (!q || !q.source_url) return;
      try {
        var u = new URL(q.source_url);
        var host = u.hostname.replace(/^www\./, "");
        if (!map[host]) map[host] = u.href;
      } catch (e) { /* ignore malformed URL */ }
    });
    return Object.keys(map).map(function (host) { return { host: host, url: map[host] }; });
  }

  function mountMethod(el, App) {
    var meta = metaOf(App);
    var ov = App.overall("baseline");
    var appRaw = meta.app || "the assistant";
    el.textContent = "";

    var howP = h("p", {},
      "Each synthetic persona's request went to " + appRaw + " in three modes: baseline, planted bug, and fix. ",
      "An answer counts as wrong or incomplete if it misses any required fact. ",
      "Rates carry 95% Wilson intervals; a country is called worse only when its interval does not overlap the best-served country's. ",
      "Subgroups are compared only within a country."
    );
    var runParts = [];
    if (ov.n) runParts.push(App.fmtN(ov.n) + " graded requests per mode");
    if (meta.model) runParts.push("model " + meta.model);
    if (meta.seed != null) runParts.push("seed " + meta.seed);
    if (meta.timestamp) runParts.push("run " + fmtDate(meta.timestamp));
    if (runParts.length) howP.appendChild(h("span", { text: " Run: " + runParts.join(", ") + "." }));

    var limitsP = h("p", {},
      "The people are synthetic personas matched to census age and education, not real applicants. ",
      "Their requests stay distinguishable from real WildChat writing, so treat results as a screening signal. ",
      "Groups with n < 30 are shown but not ranked."
    );

    var creditsP = h("p", {},
      "Personas: NVIDIA Nemotron-Personas (United States, Germany, South Korea, Japan), CC BY 4.0. ",
      "Real-user comparison: allenai WildChat-1M, ODC-BY. ",
      "Facts: US federal public-domain pages"
    );
    var links = sourceLinks(App.data.questions);
    if (links.length) {
      creditsP.appendChild(document.createTextNode(" ("));
      links.forEach(function (l, i) {
        if (i) creditsP.appendChild(document.createTextNode(", "));
        creditsP.appendChild(h("a", { href: l.url, target: "_blank", rel: "noopener noreferrer", text: l.host }));
      });
      creditsP.appendChild(document.createTextNode(")"));
    } else {
      creditsP.appendChild(document.createTextNode(" (travel.state.gov, CBP ESTA FAQ)"));
    }
    creditsP.appendChild(document.createTextNode(". "));
    creditsP.appendChild(h("strong", { text: "Built with Fireworks Nexus." }));

    el.appendChild(h("footer", { class: "method" },
      h("h2", { class: "method-title", text: "Method and limits" }),
      h("p", { class: "method-how-link" }, h("a", { href: "how.html", text: "See the full walkthrough on How it works" })),
      h("div", { class: "method-grid" },
        h("div", { class: "method-col" }, h("h3", { text: "How we measured" }), howP),
        h("div", { class: "method-col" }, h("h3", { text: "What this can't tell you" }), limitsP),
        h("div", { class: "method-col" }, h("h3", { text: "Sources and credits" }), creditsP)
      )
    ));
  }

  window.Views.verdict = { mount: mountVerdict };
  window.Views.tested = { mount: mountTested };
  window.Views.method = { mount: mountMethod };
})();
