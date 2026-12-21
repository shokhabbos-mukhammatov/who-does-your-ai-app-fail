/* realism.js — V3 "Are they realistic?": honesty ladder per country.
   Three steps per country: any topic (general WildChat), same topics, same topics + real writing
   examples. Forest plot, one hue (--fail-4), 0.45–0.55 band shaded + labelled.
   Reads window.REALISM_LADDER via App.data.ladder; falls back to App.data.modes.*.realism. */
(function () {
  "use strict";

  var B = (window.__B = window.__B || {});
  B.esc = B.esc || function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  B.num = B.num || function (n) { return Math.round(Number(n) || 0).toLocaleString("en-US"); };
  B.pct = B.pct || function (f) { return Math.round((Number(f) || 0) * 100) + "%"; };
  B.pm = B.pm || function (ci) {
    if (!ci) return "—";
    var h = ((ci[1] - ci[0]) / 2) * 100;
    return "±" + (h >= 2 ? Math.round(h) : Math.round(h * 10) / 10) + " pts";
  };
  B.ciText = B.ciText || function (ci) {
    return Math.round(ci[0] * 100) + "–" + Math.round(ci[1] * 100) + "%";
  };
  B.overlap = B.overlap || function (App, a, b) {
    if (App && typeof App.ciOverlap === "function") return App.ciOverlap(a, b);
    return a[0] <= b[1] && b[0] <= a[1];
  };
  B.countryName = B.countryName || function (App, cc) {
    if (App && typeof App.countryName === "function") return App.countryName(cc);
    return { US: "United States", DE: "Germany", KR: "South Korea" }[cc] || cc;
  };
  B.modeName = B.modeName || function (App, m) {
    if (App && typeof App.modeName === "function") return App.modeName(m);
    return { baseline: "Baseline", broken: "Planted bug", fixed: "Fix" }[m] || m;
  };
  B.tip = B.tip || function (App, html, x, y) {
    if (App && App.tooltip && typeof App.tooltip.show === "function") { App.tooltip.show(html, x, y); return; }
    var t = document.getElementById("b-tip");
    if (!t) {
      t = document.createElement("div");
      t.id = "b-tip"; t.className = "b-tip"; t.setAttribute("role", "tooltip");
      document.body.appendChild(t);
    }
    t.innerHTML = html; t.hidden = false;
    var r = t.getBoundingClientRect();
    var left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x + 16));
    var top = y + 18 + r.height > window.innerHeight - 8 ? y - r.height - 14 : y + 18;
    t.style.left = left + "px"; t.style.top = Math.max(8, top) + "px";
  };
  B.tipHide = B.tipHide || function (App) {
    if (App && App.tooltip && typeof App.tooltip.hide === "function") { App.tooltip.hide(); return; }
    var t = document.getElementById("b-tip"); if (t) t.hidden = true;
  };
  // core.js hides the tooltip on any scroll; focusing an off-screen element scrolls it into view,
  // so scroll instantly and re-show once the scroll event has passed.
  B.focusTip = B.focusTip || function (App, el, html, xFrac) {
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    var show = function () {
      if (document.activeElement !== el) return;
      var b = el.getBoundingClientRect();
      B.tip(App, html, b.left + b.width * (xFrac == null ? 0.5 : xFrac), b.top + b.height / 2);
    };
    show();
    setTimeout(show, 120);
  };

  var BAND = [0.45, 0.55];
  var LO = 0.4, HI = 1.0;
  var TICKS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
  var STEPS = [
    { id: "general", label: "Any topic (general WildChat)" },
    { id: "matched", label: "Same topics" },
    { id: "fewshot", label: "Same topics + real writing examples" }
  ];

  function pos(v) {
    var x = Math.min(HI, Math.max(LO, v));
    return ((x - LO) / (HI - LO)) * 100;
  }
  function px(v) { return pos(v).toFixed(2) + "%"; }
  function aucText(v) { return Number(v).toFixed(2); }
  function inside(step) { return step.auc >= BAND[0] && step.auc <= BAND[1]; }

  function normStep(x) {
    if (!x || typeof x.auc !== "number" || isNaN(x.auc)) return null;
    return {
      auc: x.auc,
      ci: x.ci95 && x.ci95.length === 2 ? x.ci95 : [x.auc, x.auc],
      n_real: x.n_real || 0,
      n_syn: x.n_syn || 0
    };
  }

  function ladderRows(App) {
    var ladder = (App.data && App.data.ladder) || null;
    var order = ["US", "DE", "KR"];
    var rows = [];
    if (ladder && Object.keys(ladder).length) {
      Object.keys(ladder).forEach(function (c) { if (order.indexOf(c) < 0) order.push(c); });
      order.forEach(function (c) {
        var entry = ladder[c];
        if (!entry) return;
        var steps = [];
        STEPS.forEach(function (s) {
          var n = normStep(entry[s.id]);
          if (n) steps.push({ id: s.id, label: s.label, auc: n.auc, ci: n.ci, n_real: n.n_real, n_syn: n.n_syn });
        });
        if (steps.length) rows.push({ code: c, name: B.countryName(App, c), steps: steps });
      });
      return rows;
    }
    // Fallback: only the general WildChat check is available in AUDIT.realism.
    var modes = (App.data && App.data.modes) || {};
    var r = {};
    ["baseline", App.state && App.state.mode, "broken", "fixed"].some(function (m) {
      var cand = (modes[m] && modes[m].realism) || {};
      if (Object.keys(cand).length) { r = cand; return true; }
      return false;
    });
    Object.keys(r).forEach(function (c) { if (order.indexOf(c) < 0) order.push(c); });
    order.forEach(function (c) {
      var n = normStep(r[c]);
      if (!n) return;
      rows.push({
        code: c, name: B.countryName(App, c),
        steps: [{ id: "general", label: STEPS[0].label, auc: n.auc, ci: n.ci, n_real: n.n_real, n_syn: n.n_syn }]
      });
    });
    return rows;
  }

  // The most demanding step present per country (real writing examples if we have them).
  function lastStep(country) {
    for (var i = STEPS.length - 1; i >= 0; i--) {
      for (var j = 0; j < country.steps.length; j++) {
        if (country.steps[j].id === STEPS[i].id) return country.steps[j];
      }
    }
    return country.steps[country.steps.length - 1];
  }

  function takeaway(rows) {
    if (!rows.length) return "No realism results in this data.";
    var lasts = rows.map(lastStep).filter(Boolean);
    var hasFewshot = rows.some(function (c) { return c.steps.some(function (s) { return s.id === "fewshot"; }); });
    var cond = hasFewshot ? "even with real writing examples" : "even on the same topics";
    var vals = lasts.map(function (s) { return s.auc; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var range = aucText(lo) === aucText(hi) ? aucText(lo) : aucText(lo) + "–" + aucText(hi);
    var detectable = lasts.filter(function (s) { return s.auc > BAND[1]; }).length;
    if (detectable === lasts.length) {
      return "Our synthetic requests are still detectable (AUC " + range + " " + cond + "). " +
        "Treat these results as a screening signal and confirm with real users.";
    }
    if (detectable === 0) {
      return "With the strongest match we have, synthetic requests can't be told apart from real ones (AUC " + range + ", inside the 0.45–0.55 band).";
    }
    return "Synthetic requests are still detectable in " + detectable + " of " + lasts.length +
      " countries (" + cond + "): AUC " + range + " across countries. Treat these results as a screening signal and confirm with real users.";
  }

  window.Views = window.Views || {};
  window.Views.realism = {
    mount: function (el, App) {
      if (!el) return;
      var rows = ladderRows(App);

      var axis = TICKS.map(function (t, i) {
        var cls = "v3-tick" + (i === 0 ? " is-first" : "") + (i === TICKS.length - 1 ? " is-last" : "");
        return '<span class="' + cls + '" style="left:' + px(t) + '">' + t.toFixed(1) + "</span>";
      }).join("");

      var body = "";
      var cells = [];
      rows.forEach(function (c) {
        body += '<tr class="v3-countryrow"><th colspan="5" scope="rowgroup"><span class="v3-cc">' + B.esc(c.code) + '</span><span class="v3-cname">' + B.esc(c.name) + "</span></th></tr>";
        c.steps.forEach(function (s) {
          var w = Math.max(0, pos(s.ci[1]) - pos(s.ci[0]));
          var verdictWord = inside(s) ? "Inside the 0.45–0.55 band: indistinguishable." : "Outside the 0.45–0.55 band: distinguishable.";
          var label = c.name + ", " + s.label + ": AUC " + aucText(s.auc) + ", 95% CI " + aucText(s.ci[0]) + " to " + aucText(s.ci[1]) +
            ", " + B.num(s.n_real) + " real vs " + B.num(s.n_syn) + " synthetic requests. " + verdictWord;
          cells.push({ country: c, step: s, word: verdictWord });
          body +=
            '<tr class="v3-row v3-row--' + B.esc(s.id) + '">' +
              '<th scope="row" class="v3-step">' + B.esc(s.label) + "</th>" +
              '<td class="v3-cell" tabindex="0" aria-label="' + B.esc(label) + '">' +
                '<div class="v3-plot">' +
                  '<span class="v3-band" style="left:' + px(BAND[0]) + ";width:" + (pos(BAND[1]) - pos(BAND[0])).toFixed(2) + '%"></span>' +
                  '<span class="v3-ref" style="left:' + px(0.5) + '"></span>' +
                  '<span class="v3-ci" style="left:' + px(s.ci[0]) + ";width:" + w.toFixed(2) + '%"></span>' +
                  '<span class="v3-dot" style="left:' + px(s.auc) + '"></span>' +
                "</div>" +
              "</td>" +
              '<td class="v3-num v3-auc">' + aucText(s.auc) + "</td>" +
              '<td class="v3-num v3-ci-col">' + aucText(s.ci[0]) + "–" + aucText(s.ci[1]) + "</td>" +
              '<td class="v3-num v3-n">' + B.num(s.n_real) + " / " + B.num(s.n_syn) + "</td>" +
            "</tr>";
        });
      });

      el.innerHTML =
        '<section class="b-view v3" aria-labelledby="v3-title">' +
          '<h2 class="b-h2" id="v3-title">Are they realistic?</h2>' +
          '<p class="v3-takeaway">' + B.esc(takeaway(rows)) + "</p>" +
          '<p class="v3-aucnote">AUC is how well a classifier tells our synthetic requests from real WildChat requests: 0.5 is guessing, 1.0 is perfect.</p>' +
          '<figure class="b-fig v3-fig">' +
            '<table class="v3-table">' +
              '<caption class="b-sr">Classifier AUC for telling synthetic requests from real ones, per country, from any topic down to the same topics written like real users. 0.5 means indistinguishable; the shaded band 0.45–0.55 counts as indistinguishable.</caption>' +
              "<thead><tr>" +
                '<th scope="col" class="v3-stephead">Step</th>' +
                '<th scope="col" class="v3-axishead"><div class="v3-axis" aria-hidden="true">' +
                  '<span class="v3-bandlabel" style="left:' + px(BAND[0]) + '">indistinguishable band (0.45–0.55)</span>' +
                  axis +
                "</div></th>" +
                '<th scope="col" class="v3-num">AUC</th>' +
                '<th scope="col" class="v3-num">95% CI</th>' +
                '<th scope="col" class="v3-num">Real / synthetic</th>' +
              "</tr></thead>" +
              "<tbody>" + body + "</tbody>" +
            "</table>" +
            '<figcaption class="b-source">Source: realism checks against WildChat-1M: a classifier is trained to tell our synthetic requests from real ones. "Any topic" = no matching; "Same topics" = topic-matched; "+ real writing examples" = the synthetic writer also sees real users\' writing. n = real / synthetic requests scored.</figcaption>' +
          "</figure>" +
        "</section>";

      // Hover + keyboard focus tooltip on each plot cell.
      Array.prototype.forEach.call(el.querySelectorAll(".v3-cell"), function (cell, i) {
        var c = cells[i];
        if (!c) return;
        var s = c.step;
        var html =
          "<strong>" + B.esc(c.country.name) + " · " + B.esc(s.label) + "</strong>" +
          "<div>AUC " + aucText(s.auc) + " (95% CI " + aucText(s.ci[0]) + "–" + aucText(s.ci[1]) + ")</div>" +
          "<div>" + B.num(s.n_real) + " real vs " + B.num(s.n_syn) + " synthetic requests</div>" +
          "<div>" + c.word + "</div>";
        cell.addEventListener("pointermove", function (e) { B.tip(App, html, e.clientX, e.clientY); });
        cell.addEventListener("pointerleave", function () { B.tipHide(App); });
        cell.addEventListener("focus", function () { B.focusTip(App, cell, html, pos(s.auc) / 100); });
        cell.addEventListener("blur", function () { B.tipHide(App); });
      });
    }
  };
})();
