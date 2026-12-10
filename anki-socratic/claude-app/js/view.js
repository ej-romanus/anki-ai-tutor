/* One Anki "webview" inside the app. The host page (index.html) owns the
   collection; each screen is rebuilt here the way Anki rebuilds its
   webviews: Onigiri's stylesheets, its page scripts and the data they
   expect, plus pycmd() routed back to the host. */
(function () {
  "use strict";
  var host = window.parent && window.parent.OSR;
  if (!host) return;
  var spec = host.spec(window);
  var d = document.documentElement;
  window.ONIGIRI_LOCALIZATION = { locale: "en", literals: {} };
  window.pycmd = function (cmd) { return host.cmd(String(cmd), window); };
  window.bridgeCommand = window.pycmd;
  for (var k in spec.globals) window[k] = spec.globals[k];
  if (spec.theme) d.dataset.rfTheme = spec.theme;
  if (spec.cardStyle === "native") d.dataset.rfCardstyle = "native";
  d.dataset.rfDensity = "comfortable";
  d.dataset.page = spec.page;
  var st = document.createElement("style");
  st.textContent = spec.style;
  document.head.appendChild(st);
  spec.css.forEach(function (href) {
    var l = document.createElement("link");
    l.rel = "stylesheet"; l.href = href;
    document.head.appendChild(l);
  });
  function load(list, done) {
    if (!list.length) return done();
    var s = document.createElement("script");
    s.src = list[0];
    s.onload = s.onerror = function () { load(list.slice(1), done); };
    document.body.appendChild(s);
  }
  function start() {
    document.body.className = spec.bodyClass || "";
    document.body.innerHTML = spec.body;
    load(["oni/localization.js"].concat(spec.js), function () {
      if (spec.after) spec.after(window);
      d.classList.add("osr-ready");
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
