/* One Anki "webview" inside the app. The host page (index.html) owns the
   collection; each screen is rebuilt here the way Anki rebuilds its
   webviews: Onigiri's stylesheets, its page scripts and the data they
   expect, plus pycmd() routed back to the host.

   Normally each screen is its own frame (view.html loads this file). Where
   the viewer runs the app with an opaque origin (a sandbox without
   same-origin, as some Claude apps do), a frame can't reach the host, so the
   host loads this file too and shows each screen in its own page instead:
   OSRView.show() below, which clears what the last screen left behind. */
(function () {
  "use strict";
  var W = window;
  document.addEventListener("touchstart", function () {}, { passive: true });

  // Fill the document D of window W with spec's screen; done() once its
  // scripts have run.
  function fill(W, host, spec, scripts, done) {
    var D = W.document, d = D.documentElement;
    W.ONIGIRI_LOCALIZATION = { locale: "en", literals: {} };
    W.pycmd = function (cmd) { return host.cmd(String(cmd), W); };
    W.bridgeCommand = W.pycmd;
    for (var k in spec.globals) W[k] = spec.globals[k];
    if (spec.theme) d.dataset.rfTheme = spec.theme;
    if (spec.cardStyle === "native") d.dataset.rfCardstyle = "native";
    if (spec.bg) d.dataset.rfBackground = spec.bg; else delete d.dataset.rfBackground;
    d.dataset.rfDensity = "comfortable";
    d.dataset.page = spec.page;
    D.body.className = spec.bodyClass || "";
    D.body.innerHTML = spec.body;
    // Fetch every script at once; async=false still runs them in order.
    var left = scripts.length;
    function end() { if (spec.after) spec.after(W); d.classList.add("osr-ready"); done && done(); }
    if (!left) return end();
    scripts.forEach(function (src) {
      var s = D.createElement("script");
      s.dataset.osrPage = "1";
      if (W.__OSR_JS__ && W.__OSR_JS__[src] != null) {
        s.textContent = W.__OSR_JS__[src] + "\n//# sourceURL=https://osr.local/" + src;
        D.body.appendChild(s);
        if (--left === 0) setTimeout(end, 0);
        return;
      }
      s.src = src; s.async = false;
      s.onload = s.onerror = function () { if (--left === 0) end(); };
      D.body.appendChild(s);
    });
  }
  function scriptsFor(host, spec) {
    var bundle = host.bundle && host.bundle(spec.page);
    // a page's bundle is one file, or several to load in order (shared ones first)
    return bundle ? [].concat(bundle) : ["oni/localization.js"].concat(spec.js);
  }
  function styleEl(D, text, id) { var st = D.createElement("style"); st.textContent = text; if (id) st.id = id; return st; }
  function linkEl(D, href) { var l = D.createElement("link"); l.rel = "stylesheet"; l.href = href; return l; }

  // ------------------------------------------------------------ in the host's page
  if (W.OSR) {
    // the screen scripts; listeners, observers and timers they start are theirs
    var PAGE_JS = /\/(?:oni\/[\w-]+|js\/tabsx?|b\/[\w-]+)\.js/;
    var URL_RE = /((?:https?|blob|file):[^\s()@]+?):\d+:\d+/;
    var live = null, first = null, seq = 0;
    // Whether the code calling a wrapper below is a screen's: the stack is
    // fromPage, the wrapper, then its caller. Safari sometimes leaves the
    // wrapper's frame out (WebKit bug 276187), so the caller is the first
    // frame after fromPage's that isn't in the wrapper's own file. Without
    // this the screen's observers outlived it, and home's sidebar drew
    // itself, unstyled, onto the review screen.
    function fromPage() {
      // Most registrations happen synchronously in our own script tags.
      // Keep the stack fallback for delayed callbacks in file/sandbox mode.
      if (W.document.currentScript) return !!W.document.currentScript.dataset.osrPage;
      var urls = [];
      String(new Error().stack || "").split("\n").forEach(function (l) { var m = URL_RE.exec(l); if (m) urls.push(m[1]); });
      if (urls.length >= 2) {
        var caller = urls[1] !== urls[0] ? urls[1] : urls[2];
        if (caller) return PAGE_JS.test(caller);
      }
      // No usable stack: a screen script running its own top-level code is
      // still the one starting the observer or timer.
      var cs = W.document.currentScript;
      return !!cs && (PAGE_JS.test(cs.src || "") || PAGE_JS.test(String(cs.text || "").slice(-200)));
    }
    function patch() {
      var D = W.document;
      [W, D, D.documentElement, D.body].forEach(function (t) {
        var add = t.addEventListener;
        t.addEventListener = function (type, fn, o) {
          if (live && fromPage()) live.listeners.push([t, type, fn, o]);
          return add.call(this, type, fn, o);
        };
      });
      ["MutationObserver", "ResizeObserver", "IntersectionObserver"].forEach(function (n) {
        var C = W[n], p = C && C.prototype, observe = p && p.observe;
        if (!observe) return;
        p.observe = function () { if (live && fromPage()) live.observers.push(this); return observe.apply(this, arguments); };
      });
      [["setTimeout", "clearTimeout"], ["setInterval", "clearInterval"], ["requestAnimationFrame", "cancelAnimationFrame"]].forEach(function (pair) {
        var start = W[pair[0]], stop = W[pair[1]];
        if (!start || !stop) return;
        W[pair[0]] = function (fn) {
          var L = live && fromPage() ? live : null, args = arguments, rec = null;
          // a one-off timer leaves the list once it has fired
          if (L && pair[0] !== "setInterval" && typeof fn === "function") {
            args = [].slice.call(arguments);
            args[0] = function () { var i = L.timers.indexOf(rec); if (i >= 0) L.timers.splice(i, 1); return fn.apply(this, arguments); };
          }
          var id = start.apply(W, args);
          if (L) L.timers.push(rec = [stop, id]);
          return id;
        };
      });
    }
    // Put the page back as it was before the last screen.
    function clear() {
      var D = W.document, d = D.documentElement;
      if (!live) return;
      live.listeners.forEach(function (l) { try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) {} });
      live.observers.forEach(function (o) { try { o.disconnect(); } catch (e) {} });
      live.timers.forEach(function (t) { try { t[0].call(W, t[1]); } catch (e) {} });
      live.head.forEach(function (n) { n.remove(); });
      live.globals.forEach(function (k) { try { delete W[k]; } catch (e) { W[k] = undefined; } });
      d.className = first.htmlClass;
      if (first.htmlStyle == null) d.removeAttribute("style"); else d.setAttribute("style", first.htmlStyle);
      ["rfTheme", "rfCardstyle", "rfDensity", "rfBackground", "page"].forEach(function (k) { delete d.dataset[k]; });
      D.body.removeAttribute("style");
      live = null;
    }
    var sheets = Object.create(null);
    function styles(D, spec) {
      var head = [styleEl(D, spec.style, "osr-look")], adopted = [];
      spec.css.forEach(function (href) {
        var text = W.__OSR_CSS__ && W.__OSR_CSS__[href];
        if (text == null) { head.push(linkEl(D, href)); return; }
        if (D.adoptedStyleSheets && W.CSSStyleSheet && W.CSSStyleSheet.prototype.replaceSync) {
          if (!sheets[href]) {
            var sheet = new W.CSSStyleSheet();
            sheet.replaceSync(text); sheets[href] = sheet;
          }
          adopted.push(sheets[href]);
        } else head.push(styleEl(D, text));
      });
      if (adopted.length) D.adoptedStyleSheets = adopted;
      return head;
    }
    W.OSRView = {
      show: function (spec, host) {
        var D = W.document, me = ++seq;
        if (!host.mounts && host.trace) host.trace("in-page screen: " + spec.page);
        D.documentElement.classList.remove("osr-ready");
        if (!first) {
          var d = D.documentElement;
          first = { htmlClass: d.className, htmlStyle: d.getAttribute("style"), boot: D.getElementById("boot") };
          patch();
          // The host page's own styles are for the boot screen only from here on.
          var hs = D.getElementById("osr-host-css");
          if (hs) hs.textContent = hs.textContent.split("/* boot */")[1] || "";
        }
        // The next screen's styles load first, switched off, so nothing shows unstyled.
        var head = styles(D, spec);
        var waiting = head.filter(function (n) { return n.tagName === "LINK"; }).length;
        head.forEach(function (n, i) {
          n.media = "not all";
          if (n.tagName === "LINK") n.onload = n.onerror = function () { if (--waiting === 0) go(); };
          D.head.appendChild(n);
        });
        var timer = setTimeout(go, 4000);
        if (!waiting) go();
        function go() {
          clearTimeout(timer);
          if (me !== seq || !head[0].parentNode) { head.forEach(function (n) { n.remove(); }); return; }
          if (head.done) return; head.done = true;
          clear();
          head.forEach(function (n) { n.media = "all"; n.onload = n.onerror = null; });
          var before = {}; Object.keys(W).forEach(function (k) { before[k] = 1; });
          live = { listeners: [], observers: [], timers: [], head: head, globals: Object.keys(spec.globals || {}) };
          W.scrollTo(0, 0);
          fill(W, host, spec, scriptsFor(host, spec), function () {
            Object.keys(W).forEach(function (k) { if (!before[k] && live && live.globals.indexOf(k) < 0) live.globals.push(k); });
          });
          if (first.boot && !first.boot.parentNode) D.body.appendChild(first.boot);
        }
      }
    };
    return;
  }

  // ------------------------------------------------------------ in a frame
  W.__osrView = 1; // the host's start-up record looks for this
  var host = null;
  try { host = W.parent !== W && W.parent.OSR; } catch (e) { host = null; }
  if (!host) return;
  var T = function (m) { try { if (host.trace) host.trace(m); } catch (e) {} };
  W.addEventListener("error", function (e) { var t = e.target; T("frame: " + (t && t !== W && (t.src || t.href) ? "could not load " + (t.src || t.href).split("/").slice(-2).join("/") : "error: " + e.message + (e.filename ? " (" + e.filename.split("/").pop().split("?")[0] + ":" + e.lineno + ")" : ""))); }, true);
  var D = document;
  // The first view opens while the collection is still loading: fetch what
  // the home page needs now, and build the page once its data is here.
  if (host.whenSpec) {
    var warm = host.warmAssets && host.warmAssets();
    if (warm) {
      var pre = function (href, as) { var l = D.createElement("link"); l.rel = "preload"; l.href = href; l.as = as; if (as === "font") l.crossOrigin = "anonymous"; D.head.appendChild(l); };
      warm.css.forEach(function (h) { pre(h, "style"); });
      var wb = host.bundle && host.bundle(warm.page);
      (wb ? [].concat(wb) : warm.js).forEach(function (h) { pre(h, "script"); });
      (warm.fonts || []).forEach(function (h) { pre(h, "font"); });
    }
    host.whenSpec(W, build);
  } else build(host.spec(W));

  function build(spec) {
    D.head.appendChild(styleEl(D, spec.style, "osr-look"));
    spec.css.forEach(function (href) { D.head.appendChild(linkEl(D, href)); });
    function start() { fill(W, host, spec, scriptsFor(host, spec)); }
    if (D.readyState === "loading") D.addEventListener("DOMContentLoaded", start);
    else start();
  }
})();
