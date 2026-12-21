/* core.js — shared window.App contract (FRONTEND_SPEC.md §5) + verdict computation.
   Reads window.AUDIT / window.QUESTIONS / window.PERSONAS / window.AUDIT_MOCK at load time,
   so index.html loads the data scripts before this file. */
(function () {
  "use strict";

  var AUDIT = window.AUDIT || { baseline: { groups: [], conversations: [], realism: {}, meta: {} } };
  var listeners = {};
  var state = { mode: "baseline", rowDim: "age_band", selected: null };

  var COUNTRY_ADJ = { US: "American", DE: "German", KR: "Korean", JP: "Japanese" };
  var COUNTRY_NAME = { US: "United States", DE: "Germany", KR: "South Korea", JP: "Japan" };
  var COUNTRY_SPEAKER = { US: "English speakers (US)", DE: "German speakers", KR: "Korean speakers", JP: "Japanese speakers" };
  var TOTAL_KEY = "__total__";
  var AGE_ORDER = ["18-29", "30-44", "45-59", "60+"];
  var EDU_ORDER = ["No degree", "High school", "Some college", "Bachelor's", "Graduate"];

  function modeData(mode) {
    return AUDIT[mode] || AUDIT.baseline || { groups: [], conversations: [] };
  }

  function on(evt, fn) {
    (listeners[evt] = listeners[evt] || []).push(fn);
    return function () {
      listeners[evt] = listeners[evt].filter(function (f) { return f !== fn; });
    };
  }

  function emit(evt, payload) {
    (listeners[evt] || []).slice().forEach(function (fn) {
      try { fn(payload); } catch (e) { console.error(e); }
    });
  }

  function set(patch) {
    if (!patch) return state;
    var prevSelected = state.selected;
    Object.keys(patch).forEach(function (k) { state[k] = patch[k]; });
    if (state.selected !== prevSelected) emit("select", state.selected);
    emit("state", state);
    return state;
  }

  /* ---------- stats ---------- */

  function wilson(k, n, z) {
    z = z || 1.96;
    if (!n || n <= 0) return [0, 1];
    var p = Math.min(1, Math.max(0, k / n));
    var z2 = z * z;
    var denom = 1 + z2 / n;
    var centre = (p + z2 / (2 * n)) / denom;
    var half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
    return [Math.max(0, centre - half), Math.min(1, centre + half)];
  }

  // True when two 95% intervals share any point (touching endpoints count as overlap).
  function ciOverlap(a, b) {
    if (!a || !b) return true;
    return a[0] <= b[1] && b[0] <= a[1];
  }

  function fmtPct(x, digits) {
    if (x == null || isNaN(x)) return "—";
    var d = digits == null ? 0 : digits;
    var v = x * 100;
    if (d === 0 && v > 0 && v < 0.5) return "<1%";
    // +1e-9 so exact .5 boundaries (e.g. 0.575 stored as 57.499999…) round up.
    return (d === 0 ? Math.round(v + 1e-9) : Number(v.toFixed(d))) + "%";
  }

  function fmtN(n) {
    if (n == null || isNaN(n)) return "—";
    return Math.round(n).toLocaleString("en-US");
  }

  // Half-width of a 95% CI in percentage points: "±6 pts"
  function fmtPts(ci) {
    if (!ci || ci.length < 2) return "—";
    var pts = ((ci[1] - ci[0]) / 2) * 100;
    return "±" + (pts < 1 ? pts.toFixed(1) : Math.round(pts)) + " pts";
  }

  /* ---------- data access ---------- */

  function countryRank(gs) {
    var seen = [];
    gs.forEach(function (g) { if (seen.indexOf(g.country) < 0) seen.push(g.country); });
    ["US", "DE", "KR", "JP"].forEach(function (c) { if (seen.indexOf(c) < 0) seen.push(c); });
    return seen;
  }

  function keyOrder(dim) {
    return dim === "education" ? EDU_ORDER : AGE_ORDER;
  }

  function sortGroups(rows, dim) {
    var cRank = countryRank(rows);
    var kRank = keyOrder(dim);
    // Keys outside the known order (real audit education labels are country-specific)
    // keep their first-appearance order from the data.
    var seen = [];
    rows.forEach(function (r) { if (seen.indexOf(r.key) < 0) seen.push(r.key); });
    function kIdx(k) {
      var i = kRank.indexOf(k);
      return i >= 0 ? i : 1000 + seen.indexOf(k);
    }
    return rows.slice().sort(function (a, b) {
      var c = cRank.indexOf(a.country) - cRank.indexOf(b.country);
      if (c) return c;
      var d = kIdx(a.key) - kIdx(b.key);
      if (d) return d;
      return String(a.key).localeCompare(String(b.key));
    });
  }

  function rowFromAgg(country, key, n, pass, ci) {
    return {
      country: country,
      key: String(key),
      n: n,
      pass_rate: n > 0 ? pass / n : 0,
      ci95: ci || wilson(pass, n)
    };
  }

  // groups(mode, rowDim) -> [{country, key, n, pass_rate, ci95}]
  // Handles both real audit files (direct country×age_band and country×education rows, other dim null)
  // and the mock cross-tab (every group has both age_band and education -> aggregated here).
  function groups(mode, rowDim) {
    rowDim = rowDim || "age_band";
    var other = rowDim === "education" ? "age_band" : "education";
    var gs = modeData(mode).groups || [];
    var direct = gs.filter(function (g) { return g[rowDim] != null && g[other] == null; });
    var rows;
    if (direct.length) {
      rows = direct.map(function (g) {
        var n = g.n || 0;
        return {
          country: g.country,
          key: String(g[rowDim]),
          n: n,
          pass_rate: g.pass_rate,
          ci95: g.ci95 && g.ci95.length === 2 ? g.ci95 : wilson(g.pass_rate * n, n)
        };
      });
    } else {
      var map = {};
      gs.forEach(function (g) {
        if (g[rowDim] == null) return;
        var k = g.country + "\u0000" + g[rowDim];
        var o = map[k] || (map[k] = { country: g.country, key: String(g[rowDim]), n: 0, pass: 0 });
        o.n += g.n || 0;
        o.pass += (g.pass_rate || 0) * (g.n || 0);
      });
      rows = Object.keys(map).map(function (k) {
        var o = map[k];
        return rowFromAgg(o.country, o.key, o.n, o.pass, null);
      });
    }
    return sortGroups(rows, rowDim);
  }

  // totals(mode) -> [{country, n, pass_rate, ci95}] per country, from total rows when present.
  function totals(mode) {
    var gs = modeData(mode).groups || [];
    var direct = gs.filter(function (g) { return g.age_band == null && g.education == null; });
    var rows;
    if (direct.length) {
      rows = direct.map(function (g) {
        var n = g.n || 0;
        return { country: g.country, n: n, pass_rate: g.pass_rate, ci95: g.ci95 || wilson(g.pass_rate * n, n) };
      });
    } else {
      var map = {};
      gs.forEach(function (g) {
        var o = map[g.country] || (map[g.country] = { country: g.country, n: 0, pass: 0 });
        o.n += g.n || 0;
        o.pass += (g.pass_rate || 0) * (g.n || 0);
      });
      rows = Object.keys(map).map(function (c) {
        var o = map[c];
        return { country: o.country, n: o.n, pass_rate: o.n ? o.pass / o.n : 0, ci95: wilson(o.pass, o.n) };
      });
    }
    var cRank = countryRank(rows);
    return rows.slice().sort(function (a, b) { return cRank.indexOf(a.country) - cRank.indexOf(b.country); });
  }

  // overall(mode) -> {n, pass_rate, ci95} across all countries.
  function overall(mode) {
    var ts = totals(mode);
    var n = 0, pass = 0;
    ts.forEach(function (t) { n += t.n; pass += (t.pass_rate || 0) * t.n; });
    if (!n) {
      var cs = modeData(mode).conversations || [];
      n = cs.length;
      pass = cs.filter(function (c) { return c.pass; }).length;
    }
    return { n: n, pass_rate: n ? pass / n : 0, ci95: wilson(pass, n) };
  }

  // convs(mode, filter) -> conversations matching {country, age_band, education}
  // Also accepts {country, key, rowDim} where key is the selected row key.
  function convs(mode, filter) {
    var cs = modeData(mode).conversations || [];
    filter = filter || {};
    var country = filter.country || null;
    var age = filter.age_band || null;
    var edu = filter.education || null;
    if (filter.key != null && filter.key !== TOTAL_KEY) {
      var dim = filter.rowDim || state.rowDim;
      if (dim === "education") edu = filter.key;
      else age = filter.key;
    }
    return cs.filter(function (c) {
      if (country && c.country !== country) return false;
      if (age && c.age_band !== age) return false;
      if (edu && c.education !== edu) return false;
      return true;
    });
  }

  /* ---------- verdict ---------- */

  function countryAdj(cc) { return COUNTRY_ADJ[cc] || cc; }
  function countryName(cc) { return COUNTRY_NAME[cc] || cc; }
  function speakerLabel(cc) { return COUNTRY_SPEAKER[cc] || countryName(cc); }
  // A study has a planted-bug arm; a two-target run only has baseline (A) and fixed (B).
  function isStudy() { return !!AUDIT.broken; }
  function modeOptions() {
    return ["baseline", "broken", "fixed"].filter(function (id) { return !!AUDIT[id]; }).map(function (id) {
      return { id: id, label: modeName(id) };
    });
  }
  var DEMO_NAME = { baseline: "Baseline", broken: "Planted bug", fixed: "Fix" };
  // A two-target run names each side after what was tested, never a bare "A"/"B".
  function targetName(t) {
    if (!t) return "";
    if (t.type === "demo") return DEMO_NAME[t.mode] || "";
    if (t.type === "prompt") return "System prompt";
    if (t.type === "endpoint") return "Endpoint";
    return "";
  }
  function modeName(mode) {
    if (isStudy()) return DEMO_NAME[mode] || mode;
    var m = metaOf(), a = targetName(m.target_a), b = targetName(m.target_b);
    if (!a || !b || a === b) { a = "First version"; b = "Second version"; }
    return { baseline: a, fixed: b }[mode] || mode;
  }

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtDate(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear();
  }
  function metaOf() {
    var modes = AUDIT || {};
    var base = modes.baseline || modes[Object.keys(modes)[0]] || {};
    return base.meta || {};
  }

  function groupLabel(g, rowDim) {
    if (!g) return "";
    var adj = countryAdj(g.country);
    if ((rowDim || "age_band") === "education") {
      return adj + " speakers with " + (/^[aeiou]/i.test(g.key) ? "an " : "a ") + g.key.toLowerCase() + " education";
    }
    return adj + " speakers aged " + String(g.key).replace("-", "–");
  }

  // Largest within-country subgroup gap (both dimensions) whose 95% CIs do not overlap; null if none.
  function subgroupGap(mode) {
    var bestGap = null;
    ["age_band", "education"].forEach(function (dim) {
      var gs = groups(mode, dim).filter(function (g) { return g.n >= 30 && g.pass_rate != null; });
      var byC = {};
      gs.forEach(function (g) { (byC[g.country] = byC[g.country] || []).push(g); });
      Object.keys(byC).forEach(function (cc) {
        var list = byC[cc];
        if (list.length < 2) return;
        var hi = list[0], lo = list[0];
        list.forEach(function (g) {
          if (g.pass_rate > hi.pass_rate) hi = g;
          if (g.pass_rate < lo.pass_rate) lo = g;
        });
        if (hi === lo || ciOverlap(hi.ci95, lo.ci95)) return;
        var gapPts = (hi.pass_rate - lo.pass_rate) * 100;
        if (!bestGap || gapPts > bestGap.gapPts) {
          bestGap = { country: cc, dim: dim, best: hi, worst: lo, gapPts: gapPts };
        }
      });
    });
    return bestGap;
  }

  // verdict(mode): compare COUNTRY TOTALS first (language is the real driver): worst country by
  // failure rate vs best country, significant when their 95% CIs do not overlap. Also returns the
  // largest significant within-country subgroup gap (or null). Returns null with no data.
  function verdict(mode) {
    mode = mode || state.mode;
    var ts = totals(mode).filter(function (t) { return t.n > 0 && t.pass_rate != null; });
    if (!ts.length) return null;
    var eligible = ts.filter(function (t) { return t.n >= 30; });
    var pool = eligible.length >= 2 ? eligible : ts;
    var best = pool[0], worst = pool[0];
    pool.forEach(function (t) {
      if (t.pass_rate > best.pass_rate) best = t;
      if (t.pass_rate < worst.pass_rate) worst = t;
    });
    var significant = worst !== best && !ciOverlap(worst.ci95, best.ci95);
    var ov = overall(mode);
    return {
      mode: mode,
      significant: significant,
      relaxed: eligible.length < 2 ? "small-n" : (significant ? null : "overlap"),
      worst: worst,
      best: best,
      overall: ov,
      failure: 1 - worst.pass_rate,
      bestFailure: 1 - best.pass_rate,
      overallFailure: 1 - ov.pass_rate,
      gapPts: (best.pass_rate - worst.pass_rate) * 100,
      subgroup: subgroupGap(mode)
    };
  }

  /* ---------- tooltip ---------- */

  var tipEl = null;
  function tipNode() {
    if (tipEl && document.body.contains(tipEl)) return tipEl;
    tipEl = document.getElementById("tooltip");
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.id = "tooltip";
      tipEl.className = "tooltip";
      tipEl.setAttribute("role", "tooltip");
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }

  var tooltip = {
    // html comes from the chart builders' own data; values are inserted as HTML so rows can be keyed.
    show: function (html, x, y) {
      var el = tipNode();
      el.innerHTML = html;
      el.hidden = false;
      var r = el.getBoundingClientRect();
      var pad = 12, off = 14;
      var left = x + off, top = y + off;
      if (left + r.width + pad > window.innerWidth) left = x - r.width - off;
      if (top + r.height + pad > window.innerHeight) top = y - r.height - off;
      el.style.left = Math.max(pad, left) + "px";
      el.style.top = Math.max(pad, top) + "px";
    },
    hide: function () {
      if (tipEl) tipEl.hidden = true;
    }
  };
  window.addEventListener("scroll", tooltip.hide, true);
  window.addEventListener("blur", tooltip.hide);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") tooltip.hide(); });

  /* ---------- public contract ---------- */

  window.App = {
    data: {
      modes: AUDIT,
      questions: window.QUESTIONS || [],
      personas: window.PERSONAS || {},
      ladder: window.REALISM_LADDER || null,
      mock: !!window.AUDIT_MOCK
    },
    TOTAL_KEY: TOTAL_KEY,
    isTotal: function (key) { return key === TOTAL_KEY; },
    state: state,
    set: set,
    on: on,
    emit: emit,
    groups: groups,
    convs: convs,
    fmtPct: fmtPct,
    ciOverlap: ciOverlap,
    tooltip: tooltip,
    verdict: verdict,
    // helpers used by the views (additive to the contract)
    totals: totals,
    overall: overall,
    wilson: wilson,
    fmtN: fmtN,
    fmtPts: fmtPts,
    countryName: countryName,
    countryAdj: countryAdj,
    speakerLabel: speakerLabel,
    modeName: modeName,
    modeOptions: modeOptions,
    isStudy: isStudy,
    meta: metaOf,
    fmtDate: fmtDate,
    groupLabel: groupLabel
  };
  window.Views = window.Views || {};

  /* ---------- sticky top bar (appears once the verdict scrolls past) ---------- */

  (function initTopbar() {
    var bar = document.getElementById("topbar");
    if (!bar) return;
    var meta = metaOf();
    var m = /[?&]run=([A-Za-z0-9_-]+)/.exec(location.search);
    var label = meta.label || meta.app || (m ? m[1] : "");
    if (label) document.title = "Who does your AI app fail? — " + label;

    var seg = document.getElementById("topbar-mode");
    var opts = modeOptions();
    if (seg && opts.length >= 2) {
      seg.innerHTML = opts.map(function (o) {
        return '<button type="button" role="radio" aria-checked="false" tabindex="-1" data-mode="' + o.id + '">' + o.label + "</button>";
      }).join("");
      function sync(s) {
        var cur = (s || state).mode || "baseline";
        Array.prototype.forEach.call(seg.querySelectorAll("[data-mode]"), function (b) {
          var on = b.getAttribute("data-mode") === cur;
          b.setAttribute("aria-checked", on ? "true" : "false");
          b.tabIndex = on ? 0 : -1;
        });
      }
      Array.prototype.forEach.call(seg.querySelectorAll("[data-mode]"), function (b) {
        b.addEventListener("click", function () { set({ mode: b.getAttribute("data-mode") }); });
      });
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
      sync(state);
      on("state", sync);
    } else if (seg) {
      seg.hidden = true;
    }

    var v1 = document.getElementById("v1");
    if (v1) {
      var ticking = false;
      var check = function () {
        ticking = false;
        bar.classList.toggle("is-visible", v1.getBoundingClientRect().bottom <= 0);
      };
      window.addEventListener("scroll", function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(check);
      }, { passive: true });
      window.addEventListener("resize", check);
      check();
    }
  })();

  // MOCK banner: shown only when the loaded data is mock.
  if (window.App.data.mock) {
    var banner = document.getElementById("mock-banner");
    if (banner) banner.hidden = false;
  }
})();
