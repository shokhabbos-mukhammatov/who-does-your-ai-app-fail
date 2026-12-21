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
    var cv = $("hero-bg"), box = $("opening"), what = $("what"), head = $("finding");
    var noop = { lit: function () {}, reset: function () {}, run: function () {} };
    if (!cv || !cv.getContext || !box || !what || !head) return noop;
    var ctx = cv.getContext("2d"), N = 1800, DUR = 400;
    var css = getComputedStyle(document.documentElement);
    var NEU = css.getPropertyValue("--muted").trim() || "#5D6675";
    var ACC = css.getPropertyValue("--accent").trim() || "#2a3fc7";
    // [loud, under-text] alpha per state: quiet values keep text >= 4.5:1 over a lit dot.
    var A = { u: [0.16, 0.05], r: [0.2, 0.06], w: [0.6, 0.1] };
    var jx = new Float32Array(N), jy = new Float32Array(N), order = [], i;
    for (i = 0; i < N; i++) { jx[i] = Math.random(); jy[i] = Math.random(); order.push(i); }
    for (i = N - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
    var xs = new Float32Array(N), ys = new Float32Array(N), quiet = new Uint8Array(N);
    var litAt = new Float64Array(N), wrong = new Uint8Array(N), w = 0, h = 0, dpr = 1, running = false, raf = 0, last = 0;

    function layout() {
      var br = box.getBoundingClientRect();
      h = Math.max(40, Math.round(what.getBoundingClientRect().bottom - br.top + 32));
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
    function dot(k, dx, dy, s) { ctx.moveTo(xs[k] + dx + 1.5 * s, ys[k] + dy); ctx.arc(xs[k] + dx, ys[k] + dy, 1.5 * s, 0, 6.2832); }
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
      new IntersectionObserver(function (es) { onScreen = es[0].isIntersecting; sync(); }).observe($("hero-fig"));
    }
    reset();
    sync();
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

    // Step 1: age mix per country.
    var people = $("hw-people");
    ORDER.forEach(function (c) {
      var n = byC[c].length; if (!n) return;
      var bands = {};
      byC[c].forEach(function (x) { if (x.age_band) bands[x.age_band] = (bands[x.age_band] || 0) + 1; });
      var row = el("div", "hw-bar-row");
      row.appendChild(el("span", "hw-bar-lab", place(c)));
      var bar = el("span", "hw-bar");
      Object.keys(bands).sort().forEach(function (b, i) {
        var seg = el("i");
        seg.style.width = (bands[b] / n * 100) + "%";
        seg.style.opacity = String(0.3 + i * 0.22);
        seg.title = b + ": " + bands[b];
        bar.appendChild(seg);
      });
      row.appendChild(bar);
      people.appendChild(row);
    });
    people.appendChild(el("p", "hw-note", "Age mix, 18\u201329 to 60+, 600 people each"));

    // Step 2: real opening lines in each language.
    var langs = $("hw-langs");
    ORDER.forEach(function (c) {
      var x = byC[c].filter(function (y) { return y.request.length > 40; })[0];
      if (!x) return;
      var q = el("p", "hw-quote", x.request.length > 64 ? x.request.slice(0, 62) + "\u2026" : x.request);
      q.setAttribute("lang", LANG[c]);
      langs.appendChild(q);
    });

    // Steps 3 and 4.
    var meta = A.baseline.meta || {};
    var nRight = convs.filter(function (x) { return x.pass; }).length;
    $("hw-assistant").textContent = meta.app || "US Travel & Entry Assistant";
    $("hw-assistant-n").textContent = fmt(convs.length) + " answers" +
      (meta.requests_per_minute ? ", " + fmt(meta.requests_per_minute) + " requests a minute" : "");
    var g = $("hw-grade");
    g.textContent = "";
    g.appendChild(el("span", "is-pass", "\u2713 " + fmt(nRight) + " right"));
    g.appendChild(document.createTextNode(", "));
    g.appendChild(el("span", "is-fail", "\u2717 " + fmt(convs.length - nRight) + " wrong"));

    // Before -> after per country.
    var ba = $("ba-rows");
    ORDER.forEach(function (c) {
      if (!base[c] || !fix[c]) return;
      var b = 1 - base[c].pass_rate, f = 1 - fix[c].pass_rate;
      var row = el("div", "ba-row");
      row.setAttribute("role", "img");
      row.setAttribute("aria-label", place(c) + ": " + pct(b) + " wrong before the fix, " + pct(f) + " after");
      row.appendChild(el("span", "ba-name", place(c) + ", " + LANG_NAME[c]));
      var t = el("span", "ba-track");
      var line = el("i", "ba-line"); line.style.left = (f * 100) + "%"; line.style.width = Math.max(0, (b - f) * 100) + "%";
      var mb = el("i", "ba-dot is-before"); mb.style.left = (b * 100) + "%";
      var mf = el("i", "ba-dot is-after"); mf.style.left = (f * 100) + "%";
      t.appendChild(line); t.appendChild(mb); t.appendChild(mf);
      row.appendChild(t);
      row.appendChild(el("span", "ba-val num", pct(b) + " \u2192 " + pct(f)));
      ba.appendChild(row);
    });

    // One real failing Korean conversation.
    var k = convs.filter(function (x) {
      return x.country === "KR" && !x.pass && x.missing.length && /^(keyword|number)/.test(x.missing[0]) &&
        x.request.length > 40 && x.request.length < 160 && x.answer.length < 280;
    })[0];
    if (k) {
      $("ex-persona").textContent = personaLine(P[k.pid], k);
      $("ex-request").textContent = k.request;
      $("ex-answer").textContent = k.answer;
      $("ex-missing").textContent = k.missing.map(function (m) { return m.replace(/^[a-z]+:/, ""); }).join(", ");
      $("ex-wrap").hidden = false;
    }
    $("story").hidden = false;
  }

  // Closing CTAs reuse the hero buttons so run.js behaviour stays in one place.
  Array.prototype.forEach.call(document.querySelectorAll("[data-proxy]"), function (b) {
    b.addEventListener("click", function () { var t = $(b.getAttribute("data-proxy")); if (t) t.click(); });
  });
})();
