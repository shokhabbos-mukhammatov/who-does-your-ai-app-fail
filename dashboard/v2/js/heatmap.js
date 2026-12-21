/* heatmap.js — V4 "Where it fails": failure-rate heatmap.
   Age mode: compact matrix — rows = age bands + All ages, columns = countries.
   Education mode: per-country lists (categories differ by country), plus a country-total row.
   Cell = failure rate on the sequential single-hue ramp (% printed, n printed small);
   n < 30 hatched + "n too small"; no data is a distinct sunken cell.
   Hover + focus tooltip, click/Enter selects {country, key} (key "__total__" = country total),
   and a "Show as table" twin. Builder B. */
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

  var LEGEND_BINS = [
    { b: 0, label: "0%" }, { b: 1, label: "<15%" }, { b: 2, label: "15–30%" },
    { b: 3, label: "30–50%" }, { b: 4, label: "50–75%" }, { b: 5, label: "75–100%" }
  ];
  var LEGEND_HTML = LEGEND_BINS.map(function (x) {
    return '<span class="hm-leg-item"><i class="hm-sw f' + x.b + '" aria-hidden="true"></i>' + x.label + "</span>";
  }).join("") +
    '<span class="hm-leg-sep" aria-hidden="true"></span>' +
    '<span class="hm-leg-item"><i class="hm-sw small" aria-hidden="true"></i>n &lt; 30 · too small</span>' +
    '<span class="hm-leg-item"><i class="hm-sw nodata" aria-hidden="true">–</i>no data</span>';

  window.Views = window.Views || {};
  window.Views.heatmap = {
    mount: function (el, App) {
      if (!el) return;
      // Persistent root so the shared controls bar (prepended to #v4 by modes.js) survives re-renders.
      var root = document.createElement("div");
      root.className = "b-view v4";
      el.appendChild(root);
      var showTable = false;

      function render() {
        var state = App.state || {};
        var mode = state.mode || "baseline";
        var dim = state.rowDim === "education" ? "education" : "age_band";
        var sel = state.selected;
        var modeLabel = B.modeName(App, mode);
        var groups = B.groups(App, mode, dim);
        var totals = B.totals(App, mode);

        // Country order and each country's own key order, as returned by App.groups.
        var countries = [];
        var keysBy = {};
        groups.forEach(function (g) {
          if (countries.indexOf(g.country) < 0) { countries.push(g.country); keysBy[g.country] = []; }
          if (keysBy[g.country].indexOf(g.key) < 0) keysBy[g.country].push(g.key);
        });
        if (!countries.length) {
          root.innerHTML = '<h2 class="section-title b-h2" id="v4-title">Where it fails</h2>' +
            '<p class="b-empty">No results for this mode yet.</p>';
          return;
        }
        var byId = {};
        groups.forEach(function (g) { byId[g.country + "|" + g.key] = g; });
        var totById = {};
        totals.forEach(function (t) { totById[t.country] = t; });
        if (!totals.length) {
          countries.forEach(function (c) {
            var n = 0, k = 0;
            groups.forEach(function (g) { if (g.country === c) { n += g.n; k += g.pass_rate * g.n; } });
            if (n) totById[c] = { country: c, n: n, pass_rate: k / n, ci95: B.wilson(k, n) };
          });
        }

        var legend = LEGEND_HTML;
        var totalLabel = dim === "education" ? "All education" : "All ages";
        var colLabel = dim === "education" ? "Education" : "Age";
        var TOTAL_KEY = (App && App.TOTAL_KEY) || "__total__";
        var isMatrix = dim === "age_band" && countries.length <= 4;
        var hmBody = "";
        var matrixHead = "";
        var matrixBody = "";
        var tableBody = "";

        function cellHtml(cc, key, g, label) {
          if (!g || !g.n) {
            return '<div class="hm-cell hm-mx-cell hm-missing" role="img" aria-label="' + B.esc(cc + ", " + label + ": no data") + '">' +
              '<span class="hm-pct">—</span><span class="hm-n">no data</span></div>';
          }
          var r = toFail(g);
          var small = g.n < 30;
          var b = bin(r.f);
          var isSel = !!(sel && sel.country === cc && sel.key === key);
          var pct = B.fmtPct(App, r.f);
          var aria = cc + ", " + label + ", " + modeLabel + ": " + pct + " wrong or incomplete, " +
            B.pm(r.ci) + " (95% CI), n = " + B.num(g.n) + (small ? ", n too small — treat with caution" : "") +
            ". Click to read the conversations.";
          return '<button type="button" class="hm-cell hm-mx-cell f' + b + (small ? " is-small" : "") + (isSel ? " is-selected" : "") + '"' +
            ' data-country="' + B.esc(cc) + '" data-key="' + B.esc(key) + '" aria-pressed="' + (isSel ? "true" : "false") + '"' +
            ' aria-label="' + B.esc(aria) + '">' +
            '<span class="hm-pct">' + B.esc(pct) + "</span>" +
            '<span class="hm-n">n=' + B.num(g.n) + (small ? " · n too small" : "") + "</span>" +
          "</button>";
        }

        // Age mode: compact matrix — rows = age bands + All ages, columns = countries.
        if (isMatrix) {
          var mxKeys = [];
          countries.forEach(function (cc) {
            (keysBy[cc] || []).forEach(function (k) { if (mxKeys.indexOf(k) < 0) mxKeys.push(k); });
          });
          matrixHead = '<tr><th scope="col" class="hm-mx-corner">' + colLabel + "</th>" +
            countries.map(function (cc) {
              return '<th scope="col" class="hm-mx-col">' + B.esc(B.countryName(App, cc)) + "</th>";
            }).join("") + "</tr>";
          mxKeys.forEach(function (key) {
            var kl = B.keyLabel(dim, key);
            matrixBody += '<tr><th scope="row" class="hm-mx-rowhead">' + B.esc(kl) + "</th>" +
              countries.map(function (cc) { return "<td>" + cellHtml(cc, key, byId[cc + "|" + key], kl) + "</td>"; }).join("") +
              "</tr>";
          });
          matrixBody += '<tr class="hm-mx-total"><th scope="row" class="hm-mx-rowhead">' + totalLabel + "</th>" +
            countries.map(function (cc) { return "<td>" + cellHtml(cc, TOTAL_KEY, totById[cc], totalLabel) + "</td>"; }).join("") +
            "</tr>";
        }

        countries.forEach(function (cc) {
          var cname = B.countryName(App, cc);
          var keys = keysBy[cc] || [];
          if (!isMatrix) {
            hmBody += '<tr class="hm-countryrow"><th colspan="3" scope="rowgroup"><span class="hm-cc">' + B.esc(cc) + '</span><span class="hm-cname">' + B.esc(cname) + "</span></th></tr>";
          }
          tableBody += '<tr class="b-table-group"><th scope="rowgroup" colspan="6"><span class="hm-cc">' + B.esc(cc) + "</span> " + B.esc(cname) + "</th></tr>";

          keys.forEach(function (key) {
            var g = byId[cc + "|" + key];
            var kl = B.keyLabel(dim, key);
            if (!g || !g.n) {
              if (!isMatrix) {
                hmBody += '<tr class="hm-row"><th scope="row" class="hm-rowhead">' + B.esc(kl) + "</th>" +
                  '<td class="hm-td"><div class="hm-cell hm-missing" role="img" aria-label="' + B.esc(cc + ", " + kl + ": no data") + '">' +
                  '<span class="hm-pct">—</span><span class="hm-n">no data</span></div></td>' +
                  '<td class="hm-cicell">—</td></tr>';
              }
              tableBody += '<tr><th scope="row" class="hm-tl">' + B.esc(kl) + '</th><td class="b-num">—</td><td class="b-num">—</td><td class="b-num">—</td><td class="b-num">—</td><td>no data</td></tr>';
              return;
            }
            var r = toFail(g);
            var small = g.n < 30;
            var b = bin(r.f);
            var isSel = !!(sel && sel.country === cc && sel.key === key);
            var pct = B.fmtPct(App, r.f);
            if (!isMatrix) {
              var aria = cc + ", " + kl + ", " + modeLabel + ": " + pct + " wrong or incomplete, " +
                B.pm(r.ci) + " (95% CI), n = " + B.num(g.n) + (small ? ", n too small — treat with caution" : "") +
                ". Click to read the conversations.";
              hmBody += '<tr class="hm-row' + (isSel ? " is-selected" : "") + '"><th scope="row" class="hm-rowhead">' + B.esc(kl) + "</th>" +
                '<td class="hm-td"><button type="button" class="hm-cell f' + b + (small ? " is-small" : "") + (isSel ? " is-selected" : "") + '"' +
                  ' data-country="' + B.esc(cc) + '" data-key="' + B.esc(key) + '" aria-pressed="' + (isSel ? "true" : "false") + '"' +
                  ' aria-label="' + B.esc(aria) + '">' +
                  '<span class="hm-pct">' + B.esc(pct) + "</span>" +
                  '<span class="hm-n">n=' + B.num(g.n) + (small ? " · n too small" : "") + "</span>" +
                "</button></td>" +
                '<td class="hm-cicell">' + B.esc(B.pm(r.ci)) + "</td></tr>";
            }
            tableBody += "<tr" + (isSel ? ' class="is-selected"' : "") + '><th scope="row" class="hm-tl">' + B.esc(kl) + "</th>" +
              '<td class="b-num"><strong>' + B.esc(pct) + "</strong></td>" +
              '<td class="b-num">' + B.esc(B.pm(r.ci)) + "</td>" +
              '<td class="b-num">' + B.esc(B.ciText(r.ci)) + "</td>" +
              '<td class="b-num">' + B.num(g.n) + "</td>" +
              "<td>" + (small ? "n too small" : "") + "</td></tr>";
          });

          // Country-total row (education mode list; age mode shows totals in the matrix): selectable.
          var t = totById[cc];
          if (t && t.n) {
            var tr = toFail(t);
            var tb = bin(tr.f);
            var totSel = !!(sel && sel.country === cc && sel.key === TOTAL_KEY);
            var totAria = cc + ", " + totalLabel + ", " + modeLabel + ": " + B.fmtPct(App, tr.f) + " wrong or incomplete, " +
              B.pm(tr.ci) + " (95% CI), n = " + B.num(t.n) + ". Click to read the conversations.";
            if (!isMatrix) {
              hmBody += '<tr class="hm-totalrow' + (totSel ? " is-selected" : "") + '"><th scope="row" class="hm-rowhead">' + totalLabel + "</th>" +
                '<td class="hm-td"><button type="button" class="hm-cell hm-totalcell' + (totSel ? " is-selected" : "") + '"' +
                  ' data-country="' + B.esc(cc) + '" data-key="' + TOTAL_KEY + '" aria-pressed="' + (totSel ? "true" : "false") + '"' +
                  ' aria-label="' + B.esc(totAria) + '">' +
                  '<span class="hm-meter" aria-hidden="true"><i class="f' + tb + '" style="width:' + (tr.f * 100).toFixed(1) + '%"></i></span>' +
                  '<span class="hm-total-text"><strong>' + B.esc(B.fmtPct(App, tr.f)) + '</strong> wrong or incomplete' +
                  ' <span class="hm-total-meta">n=' + B.num(t.n) + " · " + B.esc(B.pm(tr.ci)) + " (95% CI)</span></span>" +
                "</button></td>" +
                '<td class="hm-cicell">' + B.esc(B.pm(tr.ci)) + "</td></tr>";
            }
            tableBody += '<tr class="b-table-total' + (totSel ? " is-selected" : "") + '"><th scope="row" class="hm-tl">' + totalLabel + "</th>" +
              '<td class="b-num"><strong>' + B.esc(B.fmtPct(App, tr.f)) + "</strong></td>" +
              '<td class="b-num">' + B.esc(B.pm(tr.ci)) + "</td>" +
              '<td class="b-num">' + B.esc(B.ciText(tr.ci)) + "</td>" +
              '<td class="b-num">' + B.num(t.n) + "</td><td></td></tr>";
          }
        });

        var heatTable = isMatrix
          ? '<table class="hm-matrix" aria-label="Failure rate by country and age band, ' + B.esc(modeLabel) + ' mode">' +
              "<thead>" + matrixHead + "</thead><tbody>" + matrixBody + "</tbody></table>"
          : '<table class="hm" aria-label="Failure rate by country and ' + B.dimWord(dim) + ", " + B.esc(modeLabel) + ' mode">' +
              '<thead><tr><th scope="col" class="hm-corner">' + colLabel + '</th><th scope="col" class="hm-ratehead">Wrong or incomplete</th><th scope="col" class="hm-cihead">±CI</th></tr></thead>' +
              "<tbody>" + hmBody + "</tbody></table>";

        root.innerHTML =
          '<div class="b-head-row">' +
            '<h2 class="section-title b-h2" id="v4-title">Where it fails</h2>' +
            '<button type="button" class="btn" aria-pressed="' + (showTable ? "true" : "false") + '">' +
              (showTable ? "Show as heatmap" : "Show as table") + "</button>" +
          "</div>" +
          '<p class="b-lead">Failure rate by country and ' + B.dimWord(dim) + " in <strong>" + B.esc(modeLabel) + "</strong> mode. " +
            "Darker cells fail more often; click one to read its conversations.</p>" +
          '<figure class="b-fig hm-fig">' +
            '<div class="hm-legend"' + (showTable ? " hidden" : "") + '><span class="hm-leg-title">Failure rate</span>' + legend + "</div>" +
            '<div class="hm-wrap"' + (showTable ? " hidden" : "") + '>' + heatTable + "</div>" +
            '<div class="hm-tablewrap"' + (showTable ? "" : " hidden") + '>' +
              '<table class="b-table">' +
                "<caption>Failure rate by country and " + B.dimWord(dim) + " in " + B.esc(modeLabel) + " mode</caption>" +
                "<thead><tr>" +
                  '<th scope="col">' + colLabel + '</th><th scope="col" class="b-num">Wrong or incomplete</th>' +
                  '<th scope="col" class="b-num">±CI</th><th scope="col" class="b-num">95% CI</th><th scope="col" class="b-num">n</th><th scope="col">Flag</th>' +
                "</tr></thead>" +
                "<tbody>" + tableBody + "</tbody>" +
              "</table>" +
            "</div>" +
            '<figcaption class="source">Source: audit results, ' + B.esc(modeLabel) + " mode. Failure = answers wrong or missing a required fact; hover a cell for its 95% CI. n &lt; 30 is hatched.</figcaption>" +
          "</figure>";

        // Toggle table view.
        var toggle = root.querySelector(".b-head-row .btn");
        toggle.addEventListener("click", function () {
          showTable = !showTable;
          toggle.setAttribute("aria-pressed", showTable ? "true" : "false");
          toggle.textContent = showTable ? "Show as heatmap" : "Show as table";
          root.querySelector(".hm-legend").hidden = showTable;
          root.querySelector(".hm-wrap").hidden = showTable;
          root.querySelector(".hm-tablewrap").hidden = !showTable;
        });

        // Cell tooltips + selection (groups and country totals).
        Array.prototype.forEach.call(root.querySelectorAll(".hm-cell[data-country]"), function (btn) {
          var cc = btn.getAttribute("data-country");
          var key = btn.getAttribute("data-key");
          var isTot = key === TOTAL_KEY;
          var g = isTot ? totById[cc] : byId[cc + "|" + key];
          if (!g) return;
          var r = toFail(g);
          var small = g.n < 30;
          var kl = isTot ? totalLabel : B.keyLabel(dim, key);
          var html =
            "<strong>" + B.esc(B.countryName(App, cc)) + " · " + B.esc(kl) + " · " + B.esc(modeLabel) + "</strong>" +
            "<div><b>" + B.esc(B.fmtPct(App, r.f)) + "</b> wrong or incomplete</div>" +
            "<div>" + B.esc(B.pm(r.ci)) + " (95% CI: " + B.esc(B.ciText(r.ci)) + ")</div>" +
            "<div>n = " + B.num(g.n) + (small ? " · n too small" : "") + "</div>" +
            "<div>Click to read the conversations</div>";
          btn.addEventListener("pointermove", function (e) { B.tip(App, html, e.clientX, e.clientY); });
          btn.addEventListener("pointerleave", function () { B.tipHide(App); });
          btn.addEventListener("focus", function () { B.focusTip(App, btn, html); });
          btn.addEventListener("blur", function () { B.tipHide(App); });
          btn.addEventListener("click", function () {
            App.set({ selected: { country: cc, key: key } });
          });
        });
      }

      function sigOf(s) {
        return (s.mode || "baseline") + "|" + (s.rowDim || "age_band") + "|" +
          (s.selected ? s.selected.country + ":" + s.selected.key : "");
      }
      var lastSig = sigOf(App.state || {});
      render();
      if (typeof App.on === "function") {
        App.on("state", function (s) {
          // Only re-render on the state this view reads.
          var sig = sigOf(s || {});
          if (sig === lastSig) return;
          lastSig = sig;
          render();
        });
      }
    }
  };
})();
