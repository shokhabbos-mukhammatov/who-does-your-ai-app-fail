/* Hero attract mode + story sections on run.html.
   Replays the recorded baseline study (window.AUDIT from data.js, loaded after first paint)
   through the pipeline and into run.js's dot field (#hero-dots, built by renderShowcase). */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var ORDER = ["US", "DE", "KR"];
  var NAME = { US: "the US", DE: "Germany", KR: "South Korea" };
  var LANG = { US: "en", DE: "de", KR: "ko" };
  var LANG_NAME = { US: "English", DE: "German", KR: "Korean" };
  var FILL_MS = 20000, HOLD_MS = 6000, FEATURE_EVERY = 140, LEG_MS = 140, TEXT_MIN_MS = 450;
  var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var field = $("hero-dots");
  if (!field) return;
  if ("scrollRestoration" in history) history.scrollRestoration = "manual"; // always open on the hero
  if (!still) field.classList.add("is-replay"); // dots render empty until the replay fills them
  var bg = heroBg();

  /* ---------- headline background: one faint dot per participant, lit as the replay grades them ---------- */
  function heroBg() {
    var cv = $("hero-bg"), box = $("hero-top") || $("opening"), head = $("finding"), what = $("what") || head;
    var noop = { lit: function () {}, reset: function () {}, run: function () {} };
    if (!cv || !cv.getContext || !box || !what || !head) return noop;
    var ctx = cv.getContext("2d"), N = 1800, DUR = 400;
    var css = getComputedStyle(document.documentElement);
    var NEU = css.getPropertyValue("--ink").trim() || "#0d0d0c";
    var ACC = css.getPropertyValue("--hot").trim() || "#ff4a14";
    // [loud, under-text] alpha per state: quiet values keep text >= 4.5:1 over a lit dot.
    var A = { u: [0.14, 0.04], r: [0.3, 0.06], w: [0.85, 0.12] };
    var jx = new Float32Array(N), jy = new Float32Array(N), order = [], i;
    for (i = 0; i < N; i++) { jx[i] = Math.random(); jy[i] = Math.random(); order.push(i); }
    for (i = N - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
    var xs = new Float32Array(N), ys = new Float32Array(N), quiet = new Uint8Array(N);
    var litAt = new Float64Array(N), wrong = new Uint8Array(N), w = 0, h = 0, dpr = 1, running = false, raf = 0, last = 0;

    function layout() {
      var br = box.getBoundingClientRect();
      h = Math.max(40, Math.round(br.height));
      cv.style.height = h + "px";
      var cr = cv.getBoundingClientRect();
      w = cr.width; dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      var cols = Math.max(1, Math.round(Math.sqrt(N * w / h))), rows = Math.ceil(N / cols), cw = w / cols, ch = h / rows;
      var rects = [head, what].map(function (e) {
        var q = e.getBoundingClientRect();
        return [q.left - cr.left - 12, q.top - cr.top - 12, q.right - cr.left + 12, q.bottom - cr.top + 12];
      });
      for (var k = 0; k < N; k++) {
        var x = ((k % cols) + 0.2 + jx[k] * 0.6) * cw, y = (Math.floor(k / cols) + 0.2 + jy[k] * 0.6) * ch;
        xs[k] = x; ys[k] = y;
        quiet[k] = rects.some(function (r) { return x > r[0] && x < r[2] && y > r[1] && y < r[3]; }) ? 1 : 0;
      }
      draw(performance.now());
    }
    function dot(k, dx, dy, s) { var z = Math.round(3 * s); ctx.rect(Math.round((xs[k] + dx) / 3) * 3, Math.round((ys[k] + dy) / 3) * 3, z, z); } // pixel squares on a 3px grid: dithered look
    function batch(list, color, alpha, dx, dy) {
      if (!list.length) return;
      ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath();
      for (var n = 0; n < list.length; n++) dot(list[n], dx, dy, 1);
      ctx.fill();
    }
    function draw(now) {
      var dx = still ? 0 : 2 * Math.sin(now / 5300), dy = still ? 0 : 2 * Math.sin(now / 7300 + 1); // drift <= 4 px
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      var b = { u: [[], []], r: [[], []], w: [[], []] }, anim = [];
      for (var k = 0; k < N; k++) {
        if (!litAt[k]) b.u[quiet[k]].push(k);
        else if (now - litAt[k] < DUR) anim.push(k);
        else b[wrong[k] ? "w" : "r"][quiet[k]].push(k);
      }
      ["u", "r", "w"].forEach(function (s) {
        for (var q = 0; q < 2; q++) batch(b[s][q], s === "u" ? NEU : ACC, A[s][q], dx, dy);
      });
      anim.forEach(function (k) {
        var p = (now - litAt[k]) / DUR, e = 1 - Math.pow(1 - p, 3), sc = 1 + 0.8 * Math.sin(Math.PI * p), q = quiet[k];
        ctx.globalAlpha = A.u[q] * (1 - e); ctx.fillStyle = NEU; ctx.beginPath(); dot(k, dx, dy, sc); ctx.fill();
        ctx.globalAlpha = A[wrong[k] ? "w" : "r"][q] * e; ctx.fillStyle = ACC; ctx.beginPath(); dot(k, dx, dy, sc); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    function loop(now) {
      raf = 0;
      if (!running) return;
      if (now - last >= 32) { last = now; draw(now); } // ~30 fps is plenty for a 4 px drift
      raf = requestAnimationFrame(loop);
    }
    if ("ResizeObserver" in window) new ResizeObserver(layout).observe(box);
    else window.addEventListener("resize", layout);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
    layout();
    return {
      lit: function (n, pass) { var k = order[n % N]; litAt[k] = performance.now(); wrong[k] = pass ? 0 : 1; },
      reset: function () { litAt.fill(0); if (!running) draw(performance.now()); },
      run: function (on) { running = on && !still; if (running && !raf) raf = requestAnimationFrame(loop); }
    };
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function pct(x) { return Math.round(x * 100) + "%"; }
  function fmt(n) { return Math.round(n).toLocaleString("en-US"); }
  function place(c) { return NAME[c].replace(/^the /, ""); }
  function personaLine(p, c) {
    if (!p) return "A sampled person in " + NAME[c.country];
    return p.age + ", " + p.education + ", " + (p.region ? p.region + ", " : "") + place(c.country);
  }

  // Load data.js (3.9 MB) only after the page has painted.
  function loadData() {
    var s = document.createElement("script");
    s.src = "data.js";
    s.onload = onData;
    document.body.appendChild(s);
  }
  if (document.readyState === "complete") setTimeout(loadData, 0);
  else window.addEventListener("load", function () { setTimeout(loadData, 0); });

  function onData() {
    var A = window.AUDIT;
    if (!A || !A.baseline) return;
    try { buildStory(A); } catch (e) { if (window.console) console.warn("story", e); }
    waitForField(function () { startReplay(A.baseline.conversations, window.PERSONAS || {}); });
  }
  function waitForField(cb) {
    if (field.querySelector(".cluster[data-country]")) return cb();
    var mo = new MutationObserver(function () {
      if (field.querySelector(".cluster[data-country]")) { mo.disconnect(); cb(); }
    });
    mo.observe(field, { childList: true });
  }

  /* ---------- replay ---------- */
  function startReplay(convs, P) {
    var clusters = {};
    Array.prototype.forEach.call(field.querySelectorAll(".cluster[data-country]"), function (cl) {
      var c = cl.getAttribute("data-country");
      var items = convs.filter(function (x) { return x.country === c; });
      clusters[c] = {
        circles: cl.querySelectorAll("circle"), items: items, lang: LANG_NAME[c] || c,
        wrongTotal: items.filter(function (x) { return !x.pass; }).length,
        pctEl: cl.querySelector(".cluster-pct"), subEl: cl.querySelector(".cluster-sub")
      };
    });
    var cs = ORDER.filter(function (c) { return clusters[c] && clusters[c].items.length; });
    if (!cs.length || still) return; // reduced motion: run.js already drew the static final state

    // Round-robin across countries so all three fields fill together.
    var queue = [], maxLen = Math.max.apply(null, cs.map(function (c) { return clusters[c].items.length; }));
    for (var i = 0; i < maxLen; i++) cs.forEach(function (c) { var it = clusters[c].items[i]; if (it) queue.push(it); });

    var stations = ["people", "question", "assistant", "grader"].map(function (k) { return $("hx-" + k); });
    var tokens = $("hx-tokens"), track = $("hx-track"), btn = $("hx-toggle"), count = $("hx-count");
    var lastText = [0, 0, 0, 0];
    var state, running = false, userPaused = false, onScreen = true, raf = 0, prevT = 0;

    function reset() {
      cs.forEach(function (c) {
        var k = clusters[c];
        k.done = 0; k.wrong = 0;
        Array.prototype.forEach.call(k.circles, function (ci) { ci.classList.remove("on"); });
        k.pctEl.textContent = "0%";
        k.subEl.textContent = k.lang + ", 0 of " + fmt(k.items.length) + " graded";
      });
      state = { t: 0, cursor: 0, filled: 0, nextFeature: 0, hold: 0 };
      bg.reset();
      tokens.textContent = "";
      count.textContent = "0 of " + fmt(queue.length) + " graded";
    }
    // Wrong answers take the first slots, right answers the rest: the final field matches run.js's static one.
    function fill(it) {
      var k = clusters[it.country];
      var slot = it.pass ? k.wrongTotal + (k.done - k.wrong) : k.wrong;
      k.done++; if (!it.pass) k.wrong++;
      var ci = k.circles[slot];
      if (ci) ci.classList.add("on");
      bg.lit(state.filled, it.pass);
      k.pctEl.textContent = pct(k.wrong / k.done);
      k.subEl.textContent = k.lang + ", " + k.wrong + " of " + fmt(k.done) + " wrong";
      state.filled++;
      count.textContent = fmt(state.filled) + " of " + fmt(queue.length) + " graded";
    }
    function setText(i, text, opts) {
      var now = performance.now();
      if (now - lastText[i] < TEXT_MIN_MS) return; // keep station text readable at replay speed
      lastText[i] = now;
      var v = stations[i];
      v.textContent = text;
      v.className = "station-val" + (opts && opts.cls ? " " + opts.cls : "");
      if (opts && opts.lang) v.setAttribute("lang", opts.lang); else v.removeAttribute("lang");
    }
    function anchors() {
      var tr = track.getBoundingClientRect();
      return Array.prototype.map.call(track.querySelectorAll(".station-name"), function (s) {
        var r = s.getBoundingClientRect();
        return { x: r.left - tr.left - 16, y: r.top - tr.top + r.height / 2 - 4 };
      });
    }
    function feature(it) {
      var pts = anchors();
      var tok = el("span", "tok" + (it.pass ? "" : " is-wrong"));
      tok.style.transform = "translate(" + pts[0].x + "px," + pts[0].y + "px)";
      tokens.appendChild(tok);
      setText(0, personaLine(P[it.pid], it));
      var step = 0;
      (function leg() {
        step++;
        if (step > 3) { tok.remove(); fill(it); return; }
        tok.style.transform = "translate(" + pts[step].x + "px," + pts[step].y + "px)";
        setTimeout(function () {
          if (step === 1) setText(1, it.request, { lang: LANG[it.country] });
          if (step === 2) setText(2, "US Travel & Entry Assistant");
          if (step === 3) setText(3, it.pass ? "\u2713 right" : "\u2717 wrong", { cls: it.pass ? "is-pass" : "is-fail" });
          leg();
        }, LEG_MS);
      })();
    }
    function tick(now) {
      raf = 0;
      if (!running) return;
      var dt = Math.min(100, prevT ? now - prevT : 0);
      prevT = now;
      if (state.filled >= queue.length) {
        state.hold += dt;
        if (state.hold >= HOLD_MS) reset();
      } else {
        state.t += dt;
        var target = Math.min(queue.length, Math.floor(state.t / FILL_MS * queue.length));
        while (state.cursor < target) {
          var it = queue[state.cursor++];
          if (state.t >= state.nextFeature) { state.nextFeature = state.t + FEATURE_EVERY; feature(it); }
          else fill(it);
        }
      }
      raf = requestAnimationFrame(tick);
    }
    function sync() {
      var want = !userPaused && onScreen && !document.hidden;
      if (want === running) return;
      running = want;
      bg.run(running);
      if (running) { prevT = 0; if (!raf) raf = requestAnimationFrame(tick); }
    }
    btn.hidden = false;
    btn.addEventListener("click", function () {
      userPaused = !userPaused;
      btn.textContent = userPaused ? "Play" : "Pause";
      btn.setAttribute("aria-pressed", userPaused ? "true" : "false");
      sync();
    });
    document.addEventListener("visibilitychange", sync);
    if ("IntersectionObserver" in window) {
      var vis = new Map();
      var io = new IntersectionObserver(function (es) { es.forEach(function (e) { vis.set(e.target, e.isIntersecting); }); onScreen = Array.from(vis.values()).some(Boolean); sync(); });
      ["hero-top", "hx-track", "hero-fig"].forEach(function (id) { if ($(id)) io.observe($(id)); });
    }
    reset();
    sync();
  }

  /* ---------- problem: one question, English graded right vs Korean graded wrong ---------- */
  function buildChats(convs) {
    var box = $("prob-chats");
    // Question sets are per country, so pair the shortest English right answer with the shortest Korean wrong one.
    function pick(c, pass) {
      return convs.filter(function (x) { return x.country === c && x.pass === pass && x.request.length > 40; })
        .sort(function (a, b) { return a.request.length - b.request.length; })[0];
    }
    var pair = [pick("US", true), pick("KR", false)];
    if (!pair[0] || !pair[1]) pair = null;
    if (!box || !pair) return;
    pair.forEach(function (it) {
      var col = el("div", "dv-chat" + (it.pass ? "" : " is-wrong"));
      col.appendChild(el("p", "dv-silk dv-chat-h", LANG_NAME[it.country] + " \u00b7 " + (it.age_band || "") + " \u00b7 " + (it.education || "")));
      var q = el("p", "dv-bub is-user", it.request); q.setAttribute("lang", LANG[it.country]); col.appendChild(q);
      var a = el("p", "dv-bub is-bot", it.answer.length > 360 ? it.answer.slice(0, 357) + "\u2026" : it.answer); a.setAttribute("lang", LANG[it.country]); col.appendChild(a);
      col.appendChild(el("p", "dv-silk dv-verdict " + (it.pass ? "is-pass" : "is-fail"), it.pass ? "\u2713 Graded right" : "\u2717 Graded wrong" + (it.missing && it.missing.length ? " \u00b7 missing " + it.missing.map(function (m) { return /^yesno:/.test(m) ? "a clear yes/no" : m.replace(/^\w+:/, ""); }).join(", ") : "")));
      box.appendChild(col);
    });
  }

  /* ---------- story sections ---------- */
  function buildStory(A) {
    var convs = A.baseline.conversations, P = window.PERSONAS || {};
    function groups(run) {
      var o = {};
      (A[run] ? A[run].groups : []).forEach(function (g) { if (!g.age_band && !g.education) o[g.country] = g; });
      return o;
    }
    var base = groups("baseline"), fix = groups("fixed");
    var byC = {};
    ORDER.forEach(function (c) { byC[c] = convs.filter(function (x) { return x.country === c; }); });

    // Before -> after per country.
    var ba = $("ba-rows");
    ORDER.forEach(function (c) {
      if (!base[c] || !fix[c]) return;
      var b = 1 - base[c].pass_rate, f = 1 - fix[c].pass_rate;
      var row = el("div", "bar-row");
      row.setAttribute("role", "img");
      row.setAttribute("aria-label", place(c) + ": " + pct(b) + " wrong before the fix, " + pct(f) + " after");
      row.appendChild(el("p", "bar-name", c === "US" ? "United States" : place(c)));
      [["before", b], ["after", f]].forEach(function (x) {
        var line = el("div", "bar-line is-" + x[0]);
        var tr = el("span", "bar-track"), fill = el("span", "bar-fill");
        fill.style.width = Math.max(0.5, x[1] * 100) + "%";
        tr.appendChild(fill); line.appendChild(tr);
        line.appendChild(el("span", "bar-val num", pct(x[1])));
        row.appendChild(line);
      });
      ba.appendChild(row);
    });

    buildChats(convs);
    try { buildExtras(A, base, fix, P); } catch (e) { if (window.console) console.warn("extras", e); }
    $("story").hidden = false;
  }

  function miss(m) { return /^yesno:/.test(m) ? "a clear yes/no" : m.replace(/^\w+:/, ""); }
  function cut(s, n) { return s.length > n ? s.slice(0, n - 1) + "\u2026" : s; }

  /* ---------- real failures carousel, English-only vs audit, CI report, subgroup strip ---------- */
  function buildExtras(A, base, fix, P) {
    var convs = A.baseline.conversations, fixed = {};
    (A.fixed ? A.fixed.conversations : []).forEach(function (x) { fixed[x.pid + "|" + x.question_id] = x; });
    var wrong = function (c) { return 1 - c.pass_rate; };

    // Carousel: up to 3 per country of baseline failures whose fixed answer passed, shortest requests first.
    var picks = [];
    ["KR", "DE", "US"].forEach(function (c) {
      var seen = {}, n = 0;
      convs.filter(function (x) { var f = fixed[x.pid + "|" + x.question_id]; return x.country === c && !x.pass && f && f.pass && x.request.length > 30; })
        .sort(function (a, b) { return a.request.length - b.request.length; })
        .forEach(function (x) { if (n < 3 && !seen[x.question_id]) { seen[x.question_id] = 1; n++; picks.push(x); } });
    });
    var body = $("cx-body"), idx = 0, timer = 0, cx = $("cx"), cxOn = true;
    function side(it, after) {
      var col = el("div", "cx-col" + (after ? " is-after" : " is-before"));
      col.appendChild(el("p", "dv-silk cx-tag", after ? "\u2713 Fixed prompt" : "\u2717 Baseline"));
      var a = el("p", "dv-bub is-bot", cut(it.answer, 240)); a.setAttribute("lang", LANG[it.country]); col.appendChild(a);
      if (!after) it.missing.forEach(function (m) { col.appendChild(el("span", "cx-chip dv-silk", "missing " + miss(m))); });
      return col;
    }
    function show(i) {
      if (!picks.length) return;
      idx = (i + picks.length) % picks.length;
      var it = picks[idx], f = fixed[it.pid + "|" + it.question_id];
      body.textContent = "";
      body.appendChild(el("p", "dv-silk cx-who", LANG_NAME[it.country] + " \u00b7 " + personaLine(P[it.pid], it)));
      var q = el("p", "dv-bub is-user cx-q", it.request); q.setAttribute("lang", LANG[it.country]); body.appendChild(q);
      var row = el("div", "cx-cols"); row.appendChild(side(it, false)); row.appendChild(side(f, true)); body.appendChild(row);
      $("cx-count").textContent = (idx + 1) + " / " + picks.length;
    }
    function auto() { clearInterval(timer); if (!still) timer = setInterval(function () { if (!document.hidden && cxOn) show(idx + 1); }, 5000); }
    if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { cxOn = es[0].isIntersecting; }).observe(cx);
    $("cx-prev").addEventListener("click", function () { show(idx - 1); auto(); });
    $("cx-next").addEventListener("click", function () { show(idx + 1); auto(); });
    cx.addEventListener("mouseenter", function () { clearInterval(timer); });
    cx.addEventListener("mouseleave", auto);
    if (picks.length) { show(0); auto(); } else cx.hidden = true;

    // English-only eval vs this audit.
    var cmp = $("cmp");
    if (base.US && base.DE && base.KR) {
      var l = el("div", "cmp-col");
      l.appendChild(el("p", "dv-silk cmp-h", "Typical English test set"));
      l.appendChild(el("p", "dv-num cmp-big", pct(base.US.pass_rate)));
      l.appendChild(el("p", "cmp-cap", "pass rate \u00b7 looks ready to ship"));
      var r = el("div", "cmp-col is-hot");
      r.appendChild(el("p", "dv-silk cmp-h", "This audit, same assistant"));
      var nums = el("div", "cmp-pair");
      [["KR", "South Korea"], ["DE", "Germany"]].forEach(function (x) {
        var d = el("div"); d.appendChild(el("p", "dv-num cmp-big", pct(wrong(base[x[0]])))); d.appendChild(el("p", "cmp-cap", "wrong \u00b7 " + x[1])); nums.appendChild(d);
      });
      r.appendChild(nums);
      r.appendChild(el("p", "cmp-cap cmp-verdict", "Not ready for 2 of 3 markets"));
      cmp.appendChild(l); cmp.appendChild(r);
    }

    // CI-style audit report.
    var rep = $("rep"), hd = el("div", "rep-head");
    hd.appendChild(el("span", "dv-silk", "who-does-your-ai-app-fail \u00b7 audit #1 \u00b7 baseline vs fix"));
    hd.appendChild(el("span", "dv-silk rep-st", ORDER.filter(function (c) { return base[c] && wrong(base[c]) > 0.1; }).length + " failing"));
    rep.appendChild(hd);
    var tbl = el("div", "rep-rows"), th = el("div", "rep-row is-th");
    ["", "Market", "Wrong", "vs English", "After fix", "Top missing facts"].forEach(function (t) { th.appendChild(el("span", "dv-silk", t)); });
    tbl.appendChild(th);
    ORDER.forEach(function (c) {
      if (!base[c]) return;
      var w = wrong(base[c]), fail = w > 0.1, cnt = {};
      convs.forEach(function (x) { if (x.country === c && !x.pass) x.missing.forEach(function (m) { cnt[m] = (cnt[m] || 0) + 1; }); });
      var top = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; }).slice(0, 2).map(miss).join(", ") || "\u2014";
      var row = el("div", "rep-row");
      row.appendChild(el("span", "rep-sq" + (fail ? " is-fail" : "")));
      row.appendChild(el("span", "", (c === "US" ? "United States" : place(c)) + " \u00b7 " + LANG_NAME[c]));
      row.appendChild(el("span", "dv-num" + (fail ? " is-hot" : ""), pct(w)));
      row.appendChild(el("span", "dv-num", c === "US" ? "\u2014" : "+" + Math.round((w - wrong(base.US)) * 100) + " pts"));
      row.appendChild(el("span", "dv-num", fix[c] ? pct(wrong(fix[c])) : "\u2014"));
      row.appendChild(el("span", "rep-miss", top));
      tbl.appendChild(row);
    });
    rep.appendChild(tbl);
    var m = A.baseline.meta || {};
    rep.appendChild(el("p", "dv-silk rep-foot", fmt(m.n_requests || convs.length) + " requests \u00b7 ~" + Math.max(1, Math.round((m.wall_seconds || 60) / 60)) + " min on Fireworks"));

    // Korea wrong rate by education (groups with n >= 30).
    var sub = (A.baseline.groups || []).filter(function (g) { return g.country === "KR" && g.education && !g.age_band && g.n >= 30; })
      .sort(function (a, b) { return wrong(b) - wrong(a); });
    if (sub.length) {
      var box = $("sub-rows");
      sub.forEach(function (g) {
        var r2 = el("div", "sub-row");
        r2.title = "n = " + g.n;
        r2.appendChild(el("span", "sub-name", g.education));
        var tr = el("span", "sub-track"), fl = el("span", "sub-fill"); fl.style.width = pct(wrong(g)); tr.appendChild(fl); r2.appendChild(tr);
        r2.appendChild(el("span", "dv-num sub-val", pct(wrong(g))));
        box.appendChild(r2);
      });
      $("sub-wrap").hidden = false;
    }
  }

})();
