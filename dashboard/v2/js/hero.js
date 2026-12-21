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
