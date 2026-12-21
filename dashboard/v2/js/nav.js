/* nav.js — shared top nav. Include css/nav.css + this script on any page with <nav id="site-nav"></nav>. */
(function () {
  "use strict";
  var nav = document.getElementById("site-nav");
  if (!nav) return;
  nav.classList.add("site-nav");
  if (!nav.getAttribute("aria-label")) nav.setAttribute("aria-label", "Site");

  var LINKS = [
    { page: "run", href: "run.html", label: "Run an audit" },
    { page: "results", href: "index.html", label: "Results" },
    { page: "how", href: "how.html", label: "How it works" }
  ];
  var here = (nav.getAttribute("data-page") || location.pathname.split("/").pop() || "run.html").toLowerCase();
  var current = here === "index.html" ? "results" : here === "how.html" ? "how" : "run";

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }

  var inner = el("div", { class: "nav-inner" });
  inner.appendChild(el("a", { class: "nav-brand", href: "run.html" }, "Who does your AI app fail?"));

  var list = el("ul", { class: "nav-links" });
  LINKS.forEach(function (l) {
    var li = el("li");
    var a = el("a", { class: "nav-link", href: l.href }, l.label);
    if (l.page === current) a.setAttribute("aria-current", "page");
    li.appendChild(a);
    list.appendChild(li);
  });
  inner.appendChild(list);
  nav.textContent = "";
  nav.appendChild(inner);
})();
