/* heatmap.js — V4 "Where it fails": failure-rate heatmap.
   Age mode: compact matrix — rows = age bands + All ages, columns = countries.
   Education mode: per-country lists (categories differ by country), plus a country-total row.
   Cell = failure rate on the sequential single-hue ramp (% printed, n printed small);
   n < 30 hatched + "n too small"; no data is a distinct sunken cell.
   Hover + focus tooltip, click/Enter selects {country, key} (key "__total__" = country total),
   and a "Show as table" twin. Mode changes patch cells in place so colour and value
   transition (~400 ms; instant under prefers-reduced-motion). Builder B. */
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
  B.wilson = B.wilson || function (k, n) {
    if (!n) return [0, 0];
    var z = 1.96, p = Math.min(1, Math.max(0, k / n)), z2 = z * z, d = 1 + z2 / n;
    var c = (p + z2 / (2 * n)) / d;
    var h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / d;
    return [Math.max(0, c - h), Math.min(1, c + h)];
  };
  B.overlap = B.overlap || function (App, a, b) {
    if (App && typeof App.ciOverlap === "function") return App.ciOverlap(a, b);
    return a[0] <= b[1] && b[0] <= a[1];
  };
  B.countryName = B.countryName || function (App, cc) {
    if (App && typeof App.countryName === "function") return App.countryName(cc);
    return { US: "United States", DE: "Germany", KR: "South Korea", JP: "Japan" }[cc] || cc;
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
  B.fmtPct = B.fmtPct || function (App, f) {
    if (App && typeof App.fmtPct === "function") return App.fmtPct(f);
    var v = (Number(f) || 0) * 100;
    return v > 0 && v < 0.5 ? "<1%" : Math.round(v) + "%";
  };
  B.keyLabel = B.keyLabel || function (dim, key) {
    return dim === "age_band" ? String(key).replace("-", "–") : String(key);
  };
  B.dimWord = B.dimWord || function (dim) { return dim === "education" ? "education" : "age band"; };
  B.groups = B.groups || function (App, mode, dim) {
    if (App && typeof App.groups === "function") {
      try { return App.groups(mode, dim) || []; } catch (e) {}
    }
    return [];
  };
  B.totals = B.totals || function (App, mode) {
    if (App && typeof App.totals === "function") {
      try { return App.totals(mode) || []; } catch (e) {}
    }
    return [];
  };

  // Failure-rate bins over the 5-step sequential ramp. 0 failures = white (--fail-0).
  function bin(f) {
    if (!(f > 0)) return 0;
    if (f < 0.15) return 1;
    if (f < 0.30) return 2;
    if (f < 0.50) return 3;
    if (f < 0.75) return 4;
    return 5;
  }

  // Group pass-rate row -> failure-rate row (CI mirrored: [1-hi, 1-lo]).
  function toFail(g) {
    var ci = g.ci95 && g.ci95.length === 2 ? g.ci95 : [g.pass_rate, g.pass_rate];
    return { n: g.n, f: 1 - g.pass_rate, ci: [1 - ci[1], 1 - ci[0]] };
  }

  function reducedMotion() {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
  }

  var LEGEND_BINS = [
    { b: 0, label: "0%" }, { b: 1, label: "<15%" }, { b: 2, label: "15–30%" },
    { b: 3, label: "30–50%" }, { b: 4, label: "50–75%" }, { b: 5, label: "75–100%" }
  ];
  var LEGEND_HTML = LEGEND_BINS.map(function (x) {
    return '<span class="hm-leg-item"><i class="hm-sw f' + x.b + '" aria-hidden="true"></i>' + x.label + "</span>";
  }).join("") +
    '<span class="hm-leg-sep" aria-hidden="true"></span>' +
    '<span class="hm-leg-item"><i class="hm-sw small" aria-hidden="true"></i>n &lt; 30: too small</span>' +
    '<span class="hm-leg-item"><i class="hm-sw nodata" aria-hidden="true">–</i>no data</span>';

  var TOTAL_LABEL = { age_band: "All ages", education: "All education" };
  var COL_LABEL = { age_band: "Age", education: "Education" };

  function computeModel(App, showTable) {
    var state = App.state || {};
    var mode = state.mode || "baseline";
    var dim = state.rowDim === "education" ? "education" : "age_band";
    var modeLabel = B.modeName(App, mode);
    var groups = B.groups(App, mode, dim);
    var totals = B.totals(App, mode);
    var countries = [], keysBy = {};
    groups.forEach(function (g) {
      if (countries.indexOf(g.country) < 0) { countries.push(g.country); keysBy[g.country] = []; }
      if (keysBy[g.country].indexOf(g.key) < 0) keysBy[g.country].push(g.key);
    });
    var byId = {}, totById = {};
    groups.forEach(function (g) { byId[g.country + "|" + g.key] = g; });
    totals.forEach(function (t) { totById[t.country] = t; });
    if (!totals.length) {
      countries.forEach(function (c) {
        var n = 0, k = 0;
        groups.forEach(function (g) { if (g.country === c) { n += g.n; k += g.pass_rate * g.n; } });
        if (n) totById[c] = { country: c, n: n, pass_rate: k / n, ci95: B.wilson(k, n) };
      });
    }
    return {
      mode: mode, dim: dim, modeLabel: modeLabel, countries: countries, keysBy: keysBy,
      byId: byId, totById: totById, isMatrix: dim === "age_band" && countries.length > 0 && countries.length <= 4,
      totalLabel: TOTAL_LABEL[dim], colLabel: COL_LABEL[dim], sel: state.selected || null,
      TOTAL_KEY: (App && App.TOTAL_KEY) || "__total__", showTable: !!showTable
    };
  }

  function ariaFor(App, cc, label, modeLabel, r, n, small) {
    return cc + ", " + label + ", " + modeLabel + ": " + B.fmtPct(App, r.f) + " wrong or incomplete, " +
      B.pm(r.ci) + " (95% CI), n = " + B.num(n) + (small ? ", n too small — treat with caution" : "") +
      ". Click to read the conversations.";
  }

  function cellHtml(m, App, cc, key, g, label) {
    var isSel = !!(m.sel && m.sel.country === cc && m.sel.key === key);
    if (!g || !g.n) {
      return '<div class="hm-cell hm-mx-cell hm-missing" role="img" aria-label="' + B.esc(cc + ", " + label + ": no data") + '">' +
        '<span class="hm-pct">—</span><span class="hm-n">no data</span></div>';
    }
    var r = toFail(g);
    var small = g.n < 30;
    var b = bin(r.f);
    var pct = B.fmtPct(App, r.f);
    var isTot = key === m.TOTAL_KEY;
    var aria = ariaFor(App, cc, label, m.modeLabel, r, g.n, small);
    var common = ' data-country="' + B.esc(cc) + '" data-key="' + B.esc(key) + '" data-f="' + r.f + '"' +
      ' aria-pressed="' + (isSel ? "true" : "false") + '" aria-label="' + B.esc(aria) + '">';
    if (isTot && !m.isMatrix) {
      return '<button type="button" class="hm-cell hm-totalcell' + (isSel ? " is-selected" : "") + '"' + common +
        '<span class="hm-meter" aria-hidden="true"><i class="f' + b + '" style="width:' + (r.f * 100).toFixed(1) + '%"></i></span>' +
        '<span class="hm-total-text"><strong class="hm-pct">' + B.esc(pct) + "</strong> wrong or incomplete" +
        ' <span class="hm-total-meta">n=' + B.num(g.n) + ", " + B.esc(B.pm(r.ci)) + " (95% CI)</span></span>" +
      "</button>";
    }
    return '<button type="button" class="hm-cell' + (m.isMatrix ? " hm-mx-cell" : "") + " f" + b +
      (small ? " is-small" : "") + (isSel ? " is-selected" : "") + '"' + common +
      '<span class="hm-pct">' + B.esc(pct) + "</span>" +
      '<span class="hm-n">n=' + B.num(g.n) + (small ? ", too small" : "") + "</span>" +
    "</button>";
  }

  function tableFull(m, App) {
    var out = '<table class="b-table"><caption>Failure rate by country and ' + B.esc(B.dimWord(m.dim)) +
      " in " + B.esc(m.modeLabel) + " mode</caption>" +
      "<thead><tr>" +
        '<th scope="col">' + B.esc(m.colLabel) + '</th><th scope="col" class="b-num">Wrong or incomplete</th>' +
        '<th scope="col" class="b-num">±CI</th><th scope="col" class="b-num">95% CI</th><th scope="col" class="b-num">n</th><th scope="col">Flag</th>' +
      "</tr></thead><tbody>";
    m.countries.forEach(function (cc) {
      var cname = B.countryName(App, cc);
      out += '<tr class="b-table-group"><th scope="rowgroup" colspan="6">' + B.esc(cname) + "</th></tr>";
      (m.keysBy[cc] || []).forEach(function (key) {
        var g = m.byId[cc + "|" + key], kl = B.keyLabel(m.dim, key);
        if (!g || !g.n) {
          out += '<tr><th scope="row" class="hm-tl">' + B.esc(kl) + '</th><td class="b-num">—</td><td class="b-num">—</td><td class="b-num">—</td><td class="b-num">—</td><td>no data</td></tr>';
          return;
        }
        var r = toFail(g), small = g.n < 30;
        var isSel = !!(m.sel && m.sel.country === cc && m.sel.key === key);
        out += "<tr" + (isSel ? ' class="is-selected"' : "") + '><th scope="row" class="hm-tl">' + B.esc(kl) + "</th>" +
          '<td class="b-num"><strong>' + B.esc(B.fmtPct(App, r.f)) + "</strong></td>" +
          '<td class="b-num">' + B.esc(B.pm(r.ci)) + "</td>" +
          '<td class="b-num">' + B.esc(B.ciText(r.ci)) + "</td>" +
          '<td class="b-num">' + B.num(g.n) + "</td>" +
          "<td>" + (small ? "n too small" : "") + "</td></tr>";
      });
      var t = m.totById[cc];
      if (t && t.n) {
        var tr = toFail(t), totSel = !!(m.sel && m.sel.country === cc && m.sel.key === m.TOTAL_KEY);
        out += '<tr class="b-table-total' + (totSel ? " is-selected" : "") + '"><th scope="row" class="hm-tl">' + B.esc(m.totalLabel) + "</th>" +
          '<td class="b-num"><strong>' + B.esc(B.fmtPct(App, tr.f)) + "</strong></td>" +
          '<td class="b-num">' + B.esc(B.pm(tr.ci)) + "</td>" +
          '<td class="b-num">' + B.esc(B.ciText(tr.ci)) + "</td>" +
          '<td class="b-num">' + B.num(t.n) + "</td><td></td></tr>";
      }
    });
    return out + "</tbody></table>";
  }

  function buildHtml(m, App) {
    var TOTAL_KEY = m.TOTAL_KEY;
    var matrixHead = "", matrixBody = "", hmBody = "";

    if (m.isMatrix) {
      var mxKeys = [];
      m.countries.forEach(function (cc) {
        (m.keysBy[cc] || []).forEach(function (k) { if (mxKeys.indexOf(k) < 0) mxKeys.push(k); });
      });
      matrixHead = '<tr><th scope="col" class="hm-mx-corner">' + m.colLabel + "</th>" +
        m.countries.map(function (cc) {
          return '<th scope="col" class="hm-mx-col">' + B.esc(B.countryName(App, cc)) + "</th>";
        }).join("") + "</tr>";
      mxKeys.forEach(function (key) {
        var kl = B.keyLabel(m.dim, key);
        matrixBody += '<tr><th scope="row" class="hm-mx-rowhead">' + B.esc(kl) + "</th>" +
          m.countries.map(function (cc) { return "<td>" + cellHtml(m, App, cc, key, m.byId[cc + "|" + key], kl) + "</td>"; }).join("") +
          "</tr>";
      });
      matrixBody += '<tr class="hm-mx-total"><th scope="row" class="hm-mx-rowhead">' + m.totalLabel + "</th>" +
        m.countries.map(function (cc) { return "<td>" + cellHtml(m, App, cc, TOTAL_KEY, m.totById[cc], m.totalLabel) + "</td>"; }).join("") +
        "</tr>";
    } else {
      m.countries.forEach(function (cc) {
        var cname = B.countryName(App, cc);
        hmBody += '<tr class="hm-countryrow"><th colspan="3" scope="rowgroup"><span class="hm-cname">' + B.esc(cname) + "</span></th></tr>";
        (m.keysBy[cc] || []).forEach(function (key) {
          var g = m.byId[cc + "|" + key], kl = B.keyLabel(m.dim, key);
          var isSel = !!(m.sel && m.sel.country === cc && m.sel.key === key);
          var rowAttrs = ' data-row-country="' + B.esc(cc) + '" data-row-key="' + B.esc(key) + '"';
          if (!g || !g.n) {
            hmBody += '<tr class="hm-row"' + rowAttrs + '><th scope="row" class="hm-rowhead">' + B.esc(kl) + "</th>" +
              '<td class="hm-td"><div class="hm-cell hm-missing" role="img" aria-label="' + B.esc(cc + ", " + kl + ": no data") + '">' +
              '<span class="hm-pct">—</span><span class="hm-n">no data</span></div></td>' +
              '<td class="hm-cicell">—</td></tr>';
            return;
          }
          var r = toFail(g);
          hmBody += '<tr class="hm-row' + (isSel ? " is-selected" : "") + '"' + rowAttrs + '><th scope="row" class="hm-rowhead">' + B.esc(kl) + "</th>" +
            '<td class="hm-td">' + cellHtml(m, App, cc, key, g, kl) + "</td>" +
            '<td class="hm-cicell">' + B.esc(B.pm(r.ci)) + "</td></tr>";
        });
        var t = m.totById[cc];
        if (t && t.n) {
          var tr = toFail(t);
          var totSel = !!(m.sel && m.sel.country === cc && m.sel.key === TOTAL_KEY);
          hmBody += '<tr class="hm-totalrow' + (totSel ? " is-selected" : "") + '" data-row-country="' + B.esc(cc) + '" data-row-key="' + B.esc(TOTAL_KEY) + '">' +
            '<th scope="row" class="hm-rowhead">' + m.totalLabel + "</th>" +
            '<td class="hm-td">' + cellHtml(m, App, cc, TOTAL_KEY, t, m.totalLabel) + "</td>" +
            '<td class="hm-cicell">' + B.esc(B.pm(tr.ci)) + "</td></tr>";
        }
      });
    }

    var heatTable = m.isMatrix
      ? '<table class="hm-matrix" aria-label="Failure rate by country and age band, ' + B.esc(m.modeLabel) + ' mode">' +
          "<thead>" + matrixHead + "</thead><tbody>" + matrixBody + "</tbody></table>"
      : '<table class="hm" aria-label="Failure rate by country and ' + B.dimWord(m.dim) + ", " + B.esc(m.modeLabel) + ' mode">' +
          '<thead><tr><th scope="col" class="hm-corner">' + m.colLabel + '</th><th scope="col" class="hm-ratehead">Wrong or incomplete</th><th scope="col" class="hm-cihead">±CI</th></tr></thead>' +
          "<tbody>" + hmBody + "</tbody></table>";

    return '<div class="b-head-row">' +
        '<h2 class="section-title b-h2" id="v4-title">Where it fails</h2>' +
        '<button type="button" class="btn" aria-pressed="' + (m.showTable ? "true" : "false") + '">' +
          (m.showTable ? "Show as heatmap" : "Show as table") + "</button>" +
      "</div>" +
      '<p class="b-lead">Failure rate in <strong data-mode-label>' + B.esc(m.modeLabel) + "</strong> mode. " +
        "Darker cells fail more often; click a cell to read its conversations.</p>" +
      '<figure class="b-fig hm-fig">' +
        '<div class="hm-legend"' + (m.showTable ? " hidden" : "") + '><span class="hm-leg-title">Failure rate</span>' + LEGEND_HTML + "</div>" +
        '<div class="hm-wrap"' + (m.showTable ? " hidden" : "") + ">" + heatTable + "</div>" +
        '<div class="hm-tablewrap"' + (m.showTable ? "" : " hidden") + ">" + tableFull(m, App) + "</div>" +
        '<figcaption class="source">Failure = answers wrong or missing a required fact. Hover a cell for its 95% CI. Hatched cells have n &lt; 30 and are not ranked.</figcaption>' +
      "</figure>";
  }

  function cellTip(m, App, cc, key) {
    var isTot = key === m.TOTAL_KEY;
    var g = isTot ? m.totById[cc] : m.byId[cc + "|" + key];
    if (!g || !g.n) return "";
    var r = toFail(g), small = g.n < 30;
    var kl = isTot ? m.totalLabel : B.keyLabel(m.dim, key);
    return "<strong>" + B.esc(B.countryName(App, cc)) + ", " + B.esc(kl) + ", " + B.esc(m.modeLabel) + "</strong>" +
      "<div><b>" + B.esc(B.fmtPct(App, r.f)) + "</b> wrong or incomplete</div>" +
      "<div>" + B.esc(B.pm(r.ci)) + " (95% CI: " + B.esc(B.ciText(r.ci)) + ")</div>" +
      "<div>n = " + B.num(g.n) + (small ? ", too small" : "") + "</div>" +
      "<div>Click to read the conversations</div>";
  }

  function tweenPct(node, from, to, App) {
    if (!node) return;
    if (reducedMotion() || !isFinite(from) || Math.abs(from - to) < 0.0005) {
      node.textContent = B.fmtPct(App, to);
      return;
    }
    var start = null, dur = 400;
    function frame(ts) {
      if (start == null) start = ts;
      var t = Math.min(1, (ts - start) / dur);
      var eased = 1 - Math.pow(1 - t, 3);
      node.textContent = t < 1 ? B.fmtPct(App, from + (to - from) * eased) : B.fmtPct(App, to);
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  window.Views = window.Views || {};
  window.Views.heatmap = {
    mount: function (el, App) {
      if (!el) return;
      // Persistent root so the shared controls bar (prepended to #v4 by modes.js) survives re-renders.
      var root = document.createElement("div");
      root.className = "b-view v4";
      el.appendChild(root);
      var showTable = false;
      var cur = null;
      var lastSig = "";

      function bind() {
        var toggle = root.querySelector(".b-head-row .btn");
        if (toggle) {
          toggle.addEventListener("click", function () {
            showTable = !showTable;
            render(false);
          });
        }
        Array.prototype.forEach.call(root.querySelectorAll(".hm-cell[data-country]"), function (btn) {
          var cc = btn.getAttribute("data-country");
          var key = btn.getAttribute("data-key");
          var tip = function () { return cellTip(cur, App, cc, key); };
          btn.addEventListener("pointermove", function (e) { B.tip(App, tip(), e.clientX, e.clientY); });
          btn.addEventListener("pointerleave", function () { B.tipHide(App); });
          btn.addEventListener("focus", function () { B.focusTip(App, btn, tip()); });
          btn.addEventListener("blur", function () { B.tipHide(App); });
          btn.addEventListener("click", function () {
            App.set({ selected: { country: cc, key: key } });
          });
        });
      }

      function patch(m, animate) {
        Array.prototype.forEach.call(root.querySelectorAll("[data-mode-label]"), function (n) {
          n.textContent = m.modeLabel;
        });
        var tw = root.querySelector(".hm-tablewrap");
        if (tw) tw.innerHTML = tableFull(m, App);

        Array.prototype.forEach.call(root.querySelectorAll(".hm-cell[data-country]"), function (btn) {
          var cc = btn.getAttribute("data-country");
          var key = btn.getAttribute("data-key");
          var isSel = !!(m.sel && m.sel.country === cc && m.sel.key === key);
          btn.classList.toggle("is-selected", isSel);
          btn.setAttribute("aria-pressed", isSel ? "true" : "false");
          if (btn.classList.contains("hm-missing")) return;
          var isTot = key === m.TOTAL_KEY;
          var g = isTot ? m.totById[cc] : m.byId[cc + "|" + key];
          if (!g || !g.n) return;
          var r = toFail(g), small = g.n < 30, b = bin(r.f);
          var label = isTot ? m.totalLabel : B.keyLabel(m.dim, key);
          btn.setAttribute("aria-label", ariaFor(App, cc, label, m.modeLabel, r, g.n, small));
          var prev = parseFloat(btn.getAttribute("data-f"));
          btn.setAttribute("data-f", String(r.f));
          if (btn.classList.contains("hm-totalcell")) {
            var meter = btn.querySelector(".hm-meter i");
            if (meter) {
              meter.className = "f" + b;
              meter.style.width = (r.f * 100).toFixed(1) + "%";
            }
          } else {
            btn.classList.remove("f0", "f1", "f2", "f3", "f4", "f5");
            btn.classList.add("f" + b);
            btn.classList.toggle("is-small", small);
            var nEl = btn.querySelector(".hm-n");
            if (nEl) nEl.textContent = "n=" + B.num(g.n) + (small ? ", too small" : "");
          }
          tweenPct(btn.querySelector(".hm-pct"), prev, r.f, App);
        });

        Array.prototype.forEach.call(root.querySelectorAll("tr[data-row-country]"), function (tr) {
          var on = !!(m.sel && m.sel.country === tr.getAttribute("data-row-country") && m.sel.key === tr.getAttribute("data-row-key"));
          tr.classList.toggle("is-selected", on);
        });
      }

      function render(animate) {
        var m = computeModel(App, showTable);
        cur = m;
        if (!m.countries.length) {
          lastSig = "";
          root.innerHTML = '<div class="b-head-row"><h2 class="section-title b-h2" id="v4-title">Where it fails</h2></div>' +
            '<div class="empty-state"><strong>No results for this mode yet.</strong>Pick another mode, or run an audit to generate data.</div>';
          return;
        }
        var sig = [
          m.isMatrix ? "m" : "l", m.dim, m.countries.join(","),
          m.countries.map(function (c) { return (m.keysBy[c] || []).join("|"); }).join(";"),
          m.showTable ? "t" : "h"
        ].join("~");
        if (sig !== lastSig) {
          lastSig = sig;
          root.innerHTML = buildHtml(m, App);
          bind();
        } else {
          patch(m, animate);
        }
      }

      var lastMode = (App.state || {}).mode || "baseline";
      render(false);
      if (typeof App.on === "function") {
        App.on("state", function (s) {
          var mode = (s || {}).mode || "baseline";
          var modeChanged = mode !== lastMode;
          lastMode = mode;
          render(modeChanged);
        });
      }
    }
  };
})();
