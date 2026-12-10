/* One Anki "webview" inside the app. The host page (index.html) owns the
   collection; each screen is rebuilt here the way Anki rebuilds its
   webviews: Onigiri's stylesheets, its page scripts and the data they
   expect, plus pycmd() routed back to the host. */
(function () {
  "use strict";
  var host = window.parent && window.parent.OSR;
  if (!host) return;
  var d = document.documentElement;
  // The first view opens while the collection is still loading: fetch what
  // the home page needs now, and build the page once its data is here.
  if (host.whenSpec) {
    var warm = host.warmAssets && host.warmAssets();
    if (warm) {
      var pre = function (href, as) { var l = document.createElement("link"); l.rel = "preload"; l.href = href; l.as = as; if (as === "font") l.crossOrigin = "anonymous"; document.head.appendChild(l); };
      warm.css.forEach(function (h) { pre(h, "style"); });
      var wb = host.bundle && host.bundle(warm.page);
      (wb ? [wb] : warm.js).forEach(function (h) { pre(h, "script"); });
      (warm.fonts || []).forEach(function (h) { pre(h, "font"); });
    }
    host.whenSpec(window, build);
  } else build(host.spec(window));

  function build(spec) {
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
    // Fetch every script at once; async=false still runs them in order.
    function load(list, done) {
      var left = list.length;
      if (!left) return done();
      list.forEach(function (src) {
        var s = document.createElement("script");
        s.src = src; s.async = false;
        s.onload = s.onerror = function () { if (--left === 0) done(); };
        document.body.appendChild(s);
      });
    }
    function start() {
      document.body.className = spec.bodyClass || "";
      document.body.innerHTML = spec.body;
      var bundle = host.bundle && host.bundle(spec.page);
      load(bundle ? [bundle] : ["oni/localization.js"].concat(spec.js), function () {
        if (spec.after) spec.after(window);
        d.classList.add("osr-ready");
      });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
  }
})();
