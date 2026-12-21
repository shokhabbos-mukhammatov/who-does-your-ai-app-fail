/* modes.js — shared controls (mode segmented control + rows toggle) and V5 "Bug → fix":
   dumbbell per group, baseline dot → mode dot, connecting line coloured by direction from the
   validated diverging pair, census-style Δ / ±CI / Different? columns, tooltip, table view.
   Builder B. */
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
  // core.js hides the tooltip on any scroll; focusing an off-screen row scrolls it into view,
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
  B.groups = B.groups || function (App, mode, dim) {
    if (App && typeof App.groups === "function") {
      try { return App.groups(mode, dim) || []; } catch (e) {}
    }
    return [];
  };

  var DIM_OPTS = [{ id: "age_band", label: "Age" }, { id: "education", label: "Education" }];

  function toFail(g) {
    var ci = g.ci95 && g.ci95.length === 2 ? g.ci95 : [g.pass_rate, g.pass_rate];
    return { n: g.n, f: 1 - g.pass_rate, ci: [1 - ci[1], 1 - ci[0]] };
  }
  function signedPts(x) {
    var v = Math.round(x);
    if (v === 0) return "0";
    return v > 0 ? "+" + v : "−" + Math.abs(v);
  }
  function clampPct(x) { return Math.max(0, Math.min(100, x)); }
  function px(x) { return clampPct(x).toFixed(2) + "%"; }

  function modeOpts(App) {
    if (App && typeof App.modeOptions === "function") return App.modeOptions();
    return [{ id: "baseline", label: "Baseline" }, { id: "broken", label: "Planted bug" }, { id: "fixed", label: "Fix" }];
  }

  /* ---------- shared controls ---------- */

  function buildControls(App) {
    var bar = document.createElement("div");
    bar.className = "b-controls";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Chart controls");

    var modeOptsList = modeOpts(App);
    var modeHtml = modeOptsList.map(function (m) {
      return '<button type="button" role="radio" aria-checked="false" tabindex="-1" data-mode="' + m.id + '">' + B.esc(m.label) + "</button>";
    }).join("");
    var dimHtml = DIM_OPTS.map(function (d) {
      return '<button type="button" role="radio" aria-checked="false" tabindex="-1" data-dim="' + d.id + '">' + d.label + "</button>";
    }).join("");

    bar.innerHTML =
      (modeOptsList.length >= 2
        ? '<div class="segmented b-seg" role="radiogroup" aria-label="Mode">' + modeHtml + "</div>"
        : "") +
      '<div class="b-ctl-pair">' +
        '<span class="control-label" id="b-rows-label">Rows</span>' +
        '<div class="segmented b-seg" role="radiogroup" aria-labelledby="b-rows-label">' + dimHtml + "</div>" +
      "</div>";

    function sync(s) {
      s = s || App.state || {};
      Array.prototype.forEach.call(bar.querySelectorAll("[data-mode]"), function (b) {
        var on = b.getAttribute("data-mode") === (s.mode || "baseline");
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
      Array.prototype.forEach.call(bar.querySelectorAll("[data-dim]"), function (b) {
        var on = b.getAttribute("data-dim") === (s.rowDim || "age_band");
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
    }

    function pickMode(id) {
      if (id !== (App.state.mode || "baseline")) App.set({ mode: id });
    }
    function pickDim(id) {
      var cur = App.state.rowDim || "age_band";
      if (id === cur) return;
      var patch = { rowDim: id };
      // Drop a selection that has no meaning in the new dimension (e.g. age band "60+" in education rows).
      var sel = App.state.selected;
      if (sel && sel.key != null && sel.key !== "__total__" && sel.key !== (App && App.TOTAL_KEY)) {
        var keys = B.groups(App, App.state.mode || "baseline", id).map(function (g) { return g.key; });
        if (keys.length && keys.indexOf(String(sel.key)) < 0) patch.selected = null;
      }
      App.set(patch);
    }

    Array.prototype.forEach.call(bar.querySelectorAll("[data-mode]"), function (b) {
      b.addEventListener("click", function () { pickMode(b.getAttribute("data-mode")); });
    });
    Array.prototype.forEach.call(bar.querySelectorAll("[data-dim]"), function (b) {
      b.addEventListener("click", function () { pickDim(b.getAttribute("data-dim")); });
    });

    // Roving focus: arrow keys move and select inside each radiogroup.
    Array.prototype.forEach.call(bar.querySelectorAll(".b-seg"), function (seg) {
      seg.addEventListener("keydown", function (e) {
        var keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
        if (keys.indexOf(e.key) < 0) return;
        var btns = Array.prototype.slice.call(seg.querySelectorAll('[role="radio"]'));
        var i = btns.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        var n = btns.length, next = i;
        if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + n) % n;
        else if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % n;
        else if (e.key === "Home") next = 0;
        else next = n - 1;
        btns[next].focus();
        btns[next].click();
      });
    });

    sync(App.state);
    if (typeof App.on === "function") App.on("state", sync);
    return bar;
  }

  /* ---------- V5 dumbbell ---------- */

  function buildRows(App) {
    var state = App.state || {};
    var mode = state.mode || "baseline";
    var dim = state.rowDim === "education" ? "education" : "age_band";
    var base = B.groups(App, "baseline", dim);
    var cur = mode === "baseline" ? base : B.groups(App, mode, dim);
    var curMap = {};
    cur.forEach(function (g) { curMap[g.country + "|" + g.key] = g; });

    var rows = base.map(function (bg, i) {
      var cg = curMap[bg.country + "|" + bg.key] || null;
      var b = toFail(bg), c = cg ? toFail(cg) : null;
      var delta = c ? (c.f - b.f) * 100 : null;
      var different = c ? !B.overlap(App, bg.ci95, cg.ci95) : null;
      return {
        i: i, country: bg.country, key: bg.key, n: bg.n,
        b: b, c: c, delta: delta, different: different,
        label: B.countryName(App, bg.country) + ", " + B.keyLabel(dim, bg.key)
      };
    });

    if (mode === "baseline") {
      rows.sort(function (a, b) { return b.b.f - a.b.f || a.i - b.i; });
    } else {
      // Sorted by size of change: the biggest movers read first.
      rows.sort(function (a, b) {
        var da = a.delta == null ? -1 : Math.abs(a.delta);
        var db = b.delta == null ? -1 : Math.abs(b.delta);
        return db - da || b.b.f - a.b.f || a.i - b.i;
      });
    }
    return { mode: mode, dim: dim, rows: rows };
  }

  function takeaway(info, App) {
    var rows = info.rows, mode = info.mode, modeLabel = B.modeName(App, mode), dim = info.dim;
    if (mode === "baseline") {
      var opts = modeOpts(App);
      var others = opts.filter(function (o) { return o.id !== "baseline"; }).map(function (o) { return o.label; });
      var baseLabel = opts.length ? opts[0].label : "the baseline";
      if (!others.length) return "Only one mode is present in this run.";
      return "Pick " + others.join(" or ") + " above to compare with " + baseLabel + ".";
    }
    if (!rows.length) return "No results for this mode yet.";
    var sig = rows.filter(function (r) { return r.different; });
    if (!sig.length) return modeLabel + ": no group differs from the baseline — every 95% interval overlaps.";
    var countries = [];
    sig.forEach(function (r) { if (countries.indexOf(r.country) < 0) countries.push(r.country); });
    var big = sig.slice().sort(function (a, b) { return Math.abs(b.delta) - Math.abs(a.delta); })[0];
    var where = countries.length === 1 ? "all in " + countries[0] : "in " + countries.join(", ");
    var dir = big.delta > 0 ? "more failures" : "fewer failures";
    return modeLabel + ": " + sig.length + " of " + rows.length + " groups differ from the baseline (95% intervals don't overlap) — " + where +
      ". Biggest change: " + B.countryName(App, big.country) + ", " + B.keyLabel(dim, big.key) + ", " + signedPts(big.delta) + " pts (" + dir + ").";
  }

  window.Views = window.Views || {};
  window.Views.modes = {
    mount: function (el, App) {
      if (!el) return;

      // Shared controls row sits at the top of the V4/V5 block (one filter row scopes both charts).
      // Prepended inside #v4 so base.css's `.view + .view` spacing stays intact; heatmap.js renders
      // into its own child root, so these controls survive heatmap re-renders.
      var bar = buildControls(App);
      var v4 = document.getElementById("v4");
      if (v4) v4.insertBefore(bar, v4.firstChild);
      else if (el.parentNode) el.parentNode.insertBefore(bar, el);

      var root = document.createElement("div");
      root.className = "b-view v5";
      el.appendChild(root);
      var showTable = false;

      function render() {
        var info = buildRows(App);
        var rows = info.rows, mode = info.mode, dim = info.dim;
        var modeLabel = B.modeName(App, mode);
        var comparing = mode !== "baseline";
        var sel = App.state.selected;

        var ticks = [0, 25, 50, 75, 100].map(function (t, i, arr) {
          var cls = "md-tick" + (i === 0 ? " is-first" : "") + (i === arr.length - 1 ? " is-last" : "");
          return '<span class="' + cls + '" style="left:' + t + '%">' + t + "%</span>";
        }).join("");

        var plotHtml = "";
        var tableHtml = "";

        rows.forEach(function (r) {
          var isSel = !!(sel && sel.country === r.country && sel.key === r.key);
          var keyHtml = '<span class="md-cc">' + B.esc(B.countryName(App, r.country)) + '</span><span class="md-grp">' + B.esc(B.keyLabel(dim, r.key)) + "</span>" +
            '<span class="md-n">n=' + B.num(r.n) + "</span>";

          var plot = "";
          var deltaTxt = "—", pmTxt = "—", diffTxt = "—";
          var deltaCls = "is-none", diffCls = "is-none";
          var rowCls = "";
          var aria;

          if (!comparing) {
            var bPos = px(r.b.f * 100);
            var bLeft = r.b.f * 100 > 82;
            plot =
              '<span class="md-ci md-ci-solo" style="left:' + px(r.b.ci[0] * 100) + ";width:" + ((clampPct(r.b.ci[1] * 100) - clampPct(r.b.ci[0] * 100))).toFixed(2) + '%"></span>' +
              '<span class="md-dot md-dot-solo" style="left:' + bPos + '"></span>' +
              '<span class="md-val is-mode ' + (bLeft ? "is-left" : "is-right") + '" style="left:' + bPos + '">' + B.esc(B.fmtPct(App, r.b.f)) + "</span>";
            aria = r.label + ", baseline: " + B.fmtPct(App, r.b.f) + " wrong or incomplete, " + B.pm(r.b.ci) + " (95% CI), n = " + B.num(r.n) +
              ". Click to read this group's conversations.";
          } else if (!r.c) {
            plot =
              '<span class="md-ci md-ci-base" style="left:' + px(r.b.ci[0] * 100) + ";width:" + ((clampPct(r.b.ci[1] * 100) - clampPct(r.b.ci[0] * 100))).toFixed(2) + '%"></span>' +
              '<span class="md-dot md-dot-base" style="left:' + px(r.b.f * 100) + '"></span>';
            aria = r.label + ": baseline " + B.fmtPct(App, r.b.f) + " wrong or incomplete; no result for " + modeLabel + ".";
            deltaTxt = "no data";
          } else {
            var c = r.c;
            var dir = r.different ? (r.delta > 0 ? "dir-neg" : "dir-pos") : "dir-ns";
            var bP = r.b.f * 100, cP = c.f * 100;
            var lo = Math.min(bP, cP), hi = Math.max(bP, cP);
            var curCiW = clampPct(c.ci[1] * 100) - clampPct(c.ci[0] * 100);
            // Direct labels flank the dumbbell: the dot on the left is labelled on its left, the right dot on its right.
            var baseOnLeft = bP <= cP;
            var leftCls = "md-val " + (baseOnLeft ? "is-base" : "is-mode") + " is-left";
            var rightCls = "md-val " + (baseOnLeft ? "is-mode" : "is-base") + " is-right";
            var leftVal = baseOnLeft ? r.b.f : c.f;
            var rightVal = baseOnLeft ? c.f : r.b.f;

            plot =
              '<span class="md-ci ' + dir + '" style="left:' + px(c.ci[0] * 100) + ";width:" + curCiW.toFixed(2) + '%"></span>' +
              (hi - lo >= 0.2 ? '<span class="md-link ' + dir + '" style="left:' + px(lo) + ";width:" + (hi - lo).toFixed(2) + '%"></span>' : "") +
              '<span class="md-dot md-dot-base" style="left:' + px(bP) + '"></span>' +
              '<span class="md-dot md-dot-cur ' + dir + '" style="left:' + px(cP) + '"></span>' +
              '<span class="' + leftCls + '" style="left:' + px(lo) + '">' + B.esc(B.fmtPct(App, leftVal)) + "</span>" +
              '<span class="' + rightCls + '" style="left:' + px(hi) + '">' + B.esc(B.fmtPct(App, rightVal)) + "</span>";

            deltaTxt = signedPts(r.delta);
            deltaCls = r.different ? "is-sig" : "is-ns";
            pmTxt = B.pm(c.ci);
            diffTxt = r.different ? "Yes" : "No";
            diffCls = r.different ? "is-yes" : "is-no";
            rowCls = (r.different ? "" : " is-ns") + (Math.abs(r.delta) < 3 ? " is-tight" : "");
            var changeWord = r.delta > 0 ? "more failures" : r.delta < 0 ? "fewer failures" : "no change";
            aria = r.label + ", n = " + B.num(r.n) + ". Baseline " + B.fmtPct(App, r.b.f) + ", " + modeLabel + " " + B.fmtPct(App, c.f) +
              ", change " + signedPts(r.delta) + " points (" + changeWord + "). 95% intervals " + (r.different ? "do not overlap" : "overlap") +
              ". Click to read this group's conversations.";
          }

          plotHtml +=
            '<div class="md-row' + (isSel ? " is-selected" : "") + rowCls + '" tabindex="0" role="button" aria-pressed="' + (isSel ? "true" : "false") + '" aria-label="' + B.esc(aria) + '" data-country="' + B.esc(r.country) + '" data-key="' + B.esc(r.key) + '">' +
              '<div class="md-key">' + keyHtml + "</div>" +
              '<div class="md-plot">' + plot + "</div>" +
              '<div class="md-delta ' + deltaCls + '">' + deltaTxt + "</div>" +
              '<div class="md-pm">' + B.esc(pmTxt) + "</div>" +
              '<div class="md-diff ' + diffCls + '">' + diffTxt + "</div>" +
            "</div>";

          if (!r.c) {
            tableHtml += '<tr><th scope="row" class="md-tl">' + B.esc(r.label) + '</th><td class="b-num">' + B.num(r.n) +
              '</td><td class="b-num">' + B.esc(B.fmtPct(App, r.b.f)) + '</td><td class="b-num">—</td><td class="b-num">—</td><td class="b-num">—</td><td>no data</td></tr>';
          } else if (!comparing) {
            tableHtml += '<tr><th scope="row" class="md-tl">' + B.esc(r.label) + '</th><td class="b-num">' + B.num(r.n) +
              '</td><td class="b-num"><strong>' + B.esc(B.fmtPct(App, r.b.f)) + '</strong></td><td class="b-num">—</td><td class="b-num">—</td><td class="b-num">' + B.esc(B.pm(r.b.ci)) + '</td><td>—</td></tr>';
          } else {
            tableHtml += '<tr' + (isSel ? ' class="is-selected"' : "") + '><th scope="row" class="md-tl">' + B.esc(r.label) + '</th><td class="b-num">' + B.num(r.n) +
              '</td><td class="b-num">' + B.esc(B.fmtPct(App, r.b.f)) + '</td><td class="b-num"><strong>' + B.esc(B.fmtPct(App, r.c.f)) + '</strong></td>' +
              '<td class="b-num ' + deltaCls + '">' + B.esc(signedPts(r.delta)) + '</td><td class="b-num">' + B.esc(B.pm(r.c.ci)) + '</td>' +
              '<td class="' + diffCls + '">' + (r.different ? "Yes" : "No") + "</td></tr>";
          }
        });

        var curCol = comparing ? B.esc(modeLabel) + " failure" : "Selected mode";
        var plotHead = comparing
          ? "Wrong or incomplete: ○ baseline, ● " + B.esc(modeLabel)
          : "Wrong or incomplete: ● baseline";

        root.innerHTML =
          '<div class="b-head-row">' +
            '<h2 class="section-title b-h2" id="v5-title">Bug → fix</h2>' +
            '<button type="button" class="btn" aria-pressed="' + (showTable ? "true" : "false") + '">' +
              (showTable ? "Show as chart" : "Show as table") + "</button>" +
          "</div>" +
          '<p class="md-takeaway' + (comparing ? "" : " is-note") + '">' + B.esc(takeaway(info, App)) + "</p>" +
          '<figure class="b-fig md-fig">' +
            '<div class="md-chart"' + (showTable ? " hidden" : "") + ">" +
              '<div class="md-head">' +
                '<div class="md-key">Group</div>' +
                '<div class="md-plot-cell"><div class="md-colhead" aria-hidden="true">' + plotHead + '</div><div class="md-axis" aria-hidden="true">' + ticks + "</div></div>" +
                '<div class="md-delta">Δ (pts)</div>' +
                '<div class="md-pm">±CI</div>' +
                '<div class="md-diff">Different?</div>' +
              "</div>" +
              '<div class="md-rows">' + plotHtml + "</div>" +
            "</div>" +
            '<div class="md-tablewrap"' + (showTable ? "" : " hidden") + ">" +
              '<table class="b-table">' +
                "<caption>Failure rate, baseline vs " + B.esc(modeLabel) + ", by group</caption>" +
                "<thead><tr>" +
                  '<th scope="col">Group</th><th scope="col" class="b-num">n</th><th scope="col" class="b-num">Baseline failure</th>' +
                  '<th scope="col" class="b-num">' + curCol + '</th><th scope="col" class="b-num">Δ (pts)</th>' +
                  '<th scope="col" class="b-num">±CI</th><th scope="col">Different?</th>' +
                "</tr></thead>" +
                "<tbody>" + tableHtml + "</tbody>" +
              "</table>" +
            "</div>" +
            '<figcaption class="source">Failure = answers that were wrong or missing a required fact. ' +
              (comparing
                ? "Line runs from the hollow baseline dot to the filled " + B.esc(modeLabel) + " dot. Blue = fewer failures, orange = more failures, grey = 95% intervals overlap. Different? = Yes only when the two 95% intervals do not overlap."
                : "Δ and Different? appear once you pick another mode above.") +
            "</figcaption>" +
          "</figure>";

        var toggle = root.querySelector(".b-head-row .btn");
        toggle.addEventListener("click", function () {
          showTable = !showTable;
          render();
        });

        // Row tooltips + selection: pointer, keyboard focus, click/Enter/Space.
        Array.prototype.forEach.call(root.querySelectorAll(".md-row"), function (rowEl, i) {
          var r = rows[i];
          if (!r) return;
          var html;
          var c = r.c;
          if (!comparing) {
            html = "<strong>" + B.esc(r.label) + ", n = " + B.num(r.n) + "</strong>" +
              "<div>Baseline: <b>" + B.esc(B.fmtPct(App, r.b.f)) + "</b> wrong or incomplete</div>" +
              "<div>" + B.esc(B.pm(r.b.ci)) + " (95% CI: " + B.esc(B.ciText(r.b.ci)) + ")</div>";
          } else if (!c) {
            html = "<strong>" + B.esc(r.label) + "</strong><div>No result for " + B.esc(modeLabel) + ".</div>";
          } else {
            var changeWord = r.delta > 0 ? "more failures" : r.delta < 0 ? "fewer failures" : "no change";
            html = "<strong>" + B.esc(r.label) + ", n = " + B.num(r.n) + "</strong>" +
              "<div>Baseline: <b>" + B.esc(B.fmtPct(App, r.b.f)) + "</b> wrong, " + B.esc(B.pm(r.b.ci)) + " (" + B.esc(B.ciText(r.b.ci)) + ")</div>" +
              "<div>" + B.esc(modeLabel) + ": <b>" + B.esc(B.fmtPct(App, c.f)) + "</b> wrong, " + B.esc(B.pm(c.ci)) + " (" + B.esc(B.ciText(c.ci)) + ")</div>" +
              "<div>Change: " + B.esc(signedPts(r.delta)) + " pts (" + changeWord + ")</div>" +
              "<div>" + (r.different ? "95% intervals don't overlap: different" : "95% intervals overlap: not different") + "</div>";
          }
          function pick() {
            App.set({ selected: { country: r.country, key: r.key } });
          }
          rowEl.addEventListener("pointermove", function (e) { B.tip(App, html, e.clientX, e.clientY); });
          rowEl.addEventListener("pointerleave", function () { B.tipHide(App); });
          rowEl.addEventListener("focus", function () { B.focusTip(App, rowEl, html, 0.6); });
          rowEl.addEventListener("blur", function () { B.tipHide(App); });
          rowEl.addEventListener("click", pick);
          rowEl.addEventListener("keydown", function (e) {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); }
          });
        });
      }

      function sigOf(s) {
        s = s || {};
        return (s.mode || "baseline") + "|" + (s.rowDim || "age_band") + "|" +
          (s.selected ? s.selected.country + ":" + s.selected.key : "") + "|" + (showTable ? "t" : "c");
      }
      var lastSig = sigOf(App.state || {});
      render();
      if (typeof App.on === "function") {
        App.on("state", function (s) {
          var sig = sigOf(s || {});
          if (sig === lastSig) return;
          lastSig = sig;
          render();
        });
      }
    }
  };
})();
