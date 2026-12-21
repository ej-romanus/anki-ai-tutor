/* One screen at a time. Dispose its resources before mounting the next. */
/** @typedef {Window & typeof globalThis & {ONIGIRI_LOCALIZATION?:object,bridgeCommand?:Window["pycmd"],__OSR_JS__?:Record<string,string>}} ScreenWindow */
/** @typedef {{globals?:Record<string,unknown>,theme?:string,cardStyle?:string,bg?:string,page:string,bodyClass?:string,body:string,after?:(win:ScreenWindow)=>void,js:string[],css:string[],style:string}} Screen */
/** @typedef {{cmd:(command:string,win:ScreenWindow)=>unknown,bundle?:(page:string)=>string|string[]|null,mounts?:number,trace?:(s:string)=>void}} Host */
/** @typedef {HTMLStyleElement | HTMLLinkElement} Sheet */
/** @typedef {[(id:number)=>void, number]} Timer */
/** @typedef {{cleanup:(()=>void)[],listeners:[EventTarget,string,EventListenerOrEventListenerObject,boolean|AddEventListenerOptions|undefined][],observers:{disconnect:()=>void}[],timers:Timer[],head:Sheet[],globals:string[]}} Resources */
/** @param {ScreenWindow} W */
export function createView(W) {
  document.addEventListener("touchstart", function () {}, { passive: true });
  // The page's policy refuses inline handlers (script-src-attr 'none'), so a
  // button names its command in data-do instead of an onclick attribute.
  document.addEventListener("click", function (e) {
    const b = e.target instanceof Element && e.target.closest("[data-do]"), cmd = b && b.getAttribute("data-do");
    if (cmd === "close") Reflect.get(W, "OSRTabs").close(); else if (cmd) W.pycmd?.(cmd);
  });

  // Fill the document D of window W with spec's screen; done() once its
  // scripts have run.
  /** @param {ScreenWindow} W @param {Host} host @param {Screen} spec @param {string[]} scripts @param {()=>void} done */
  function fill(W, host, spec, scripts, done) {
    var D = W.document, d = D.documentElement;
    W.ONIGIRI_LOCALIZATION = { locale: "en", literals: {} };
    W.pycmd = function (cmd) { return host.cmd(String(cmd), W); };
    W.bridgeCommand = W.pycmd;
    for (var k in spec.globals) Reflect.set(W,k,spec.globals[k]);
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
  /** @param {Host} host @param {Screen} spec */
  function scriptsFor(host, spec) {
    var bundle = host.bundle && host.bundle(spec.page);
    // a page's bundle is one file, or several to load in order (shared ones first)
    return bundle ? (Array.isArray(bundle) ? bundle : [bundle]) : ["oni/localization.js"].concat(spec.js);
  }
  /** @param {Document} D @param {string} text @param {string} [id] */
  function styleEl(D, text, id) { var st = D.createElement("style"); st.textContent = text; if (id) st.id = id; return st; }
  /** @param {Document} D @param {string} href */
  function linkEl(D, href) { var l = D.createElement("link"); l.rel = "stylesheet"; l.href = href; return l; }

  W.osrHostListen = function (host, type, h) {
    var off = function () { try { host.removeEventListener(type, h); } catch (e) {} };
    host.addEventListener(type, h);
    if (W.osrDispose) W.osrDispose(off);
    return off;
  };

    /** @type {Resources|null} */
    var live = null;
    /** @type {{htmlClass:string,htmlStyle:string|null,boot:HTMLElement|null}|undefined} */
    var first;
    var seq = 0;
    // Screen scripts own synchronous registrations. Delayed resources
    // explicitly register disposal rather than inspecting a JS stack.
    W.osrDispose = function (/** @type {()=>void} */ fn) { if (live) live.cleanup.push(fn); };
    function fromPage() {
      var tag = W.document.currentScript;
      return !!(tag && tag.dataset.osrPage);
    }
    function patch() {
      var D = W.document;
      /** @type {EventTarget[]} */ ([W, D, D.documentElement, D.body]).forEach(function (t) {
        var add = t.addEventListener;
        t.addEventListener = function (type, fn, o) {
          if (live && fn && fromPage()) live.listeners.push([t, type, fn, o]);
          return add.call(this, type, fn, o);
        };
      });
      ["MutationObserver", "ResizeObserver", "IntersectionObserver"].forEach(function (n) {
        /** @type {{observe:(...args:unknown[])=>void,disconnect:()=>void}|undefined} */
        const p = Reflect.get(W,n)?.prototype, observe = p?.observe;
        if (!p || !observe) return;
        p.observe = function (...args) { if (live && fromPage()) live.observers.push(this); return observe.apply(this, args); };
      });
      [["setTimeout", "clearTimeout"], ["setInterval", "clearInterval"], ["requestAnimationFrame", "cancelAnimationFrame"]].forEach(function (pair) {
        /** @type {(...args:unknown[])=>number} */
        var start = Reflect.get(W,pair[0]);
        /** @type {(id:number)=>void} */
        var stop = Reflect.get(W,pair[1]);
        if (!start || !stop) return;
        Reflect.set(W,pair[0],function (/** @type {unknown} */ fn, /** @type {unknown[]} */ ...args) {
          const L = live && fromPage() ? live : null;
          /** @type {Timer} */
          let rec;
          let callback = fn;
          if (L && pair[0] !== "setInterval" && typeof fn === "function") {
            callback = function (/** @type {unknown[]} */ ...values) {
              const i = L.timers.indexOf(rec);
              if (i >= 0) L.timers.splice(i, 1);
              return fn.apply(W, values);
            };
          }
          const id = start.call(W,callback,...args);
          if (L) L.timers.push(rec = [stop,id]);
          return id;
        });
      });
    }
    // Put the page back as it was before the last screen.
    function clear() {
      var D = W.document, d = D.documentElement;
      if (!live || !first) return;
      live.cleanup.forEach(function (fn) { fn(); });
      live.listeners.forEach(function (l) { try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) {} });
      live.observers.forEach(function (o) { try { o.disconnect(); } catch (e) {} });
      live.timers.forEach(function (t) { try { t[0].call(W, t[1]); } catch (e) {} });
      live.head.forEach(function (n) { n.remove(); });
      live.globals.forEach(function (k) { if (!Reflect.deleteProperty(W,k)) Reflect.set(W,k,undefined); });
      d.className = first.htmlClass;
      if (first.htmlStyle == null) d.removeAttribute("style"); else d.setAttribute("style", first.htmlStyle);
      ["rfTheme", "rfCardstyle", "rfDensity", "rfBackground", "page"].forEach(function (k) { delete d.dataset[k]; });
      D.body.removeAttribute("style");
      live = null;
    }
    /** @type {Record<string,CSSStyleSheet>} */
    var sheets = Object.create(null);
    /** @param {Document} D @param {Screen} spec */
  function styles(D, spec) {
      var look = styleEl(D, spec.style, "osr-look");
      /** @type {Sheet[]} */
      var head = [];
      /** @type {CSSStyleSheet[]} */
      var adopted = [];
      spec.css.forEach(function (href) {
        var text = W.__OSR_CSS__ && W.__OSR_CSS__[href];
        if (text == null) { head.push(linkEl(D, href)); return; }
        if (D.adoptedStyleSheets && W.CSSStyleSheet && typeof W.CSSStyleSheet.prototype.replaceSync === "function") {
          if (!sheets[href]) {
            var sheet = new W.CSSStyleSheet();
            sheet.replaceSync(text); sheets[href] = sheet;
          }
          adopted.push(sheets[href]);
        } else head.push(styleEl(D, text));
      });
      if (adopted.length) D.adoptedStyleSheets = adopted;
      head.push(look); // after the linked ones; its own rules are specific enough to beat adopted sheets
      return head;
    }
    return {
      show: function (/** @type {Screen} */ spec, /** @type {Host} */ host) {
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
        var head = styles(D, spec), mounted = false;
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
          if (mounted) return; mounted = true;
          clear();
          head.forEach(function (n) { n.media = "all"; n.onload = n.onerror = null; });
          var before = new Set(Object.keys(W));
          live = { cleanup: [], listeners: [], observers: [], timers: [], head: head, globals: Object.keys(spec.globals || {}) };
          W.scrollTo(0, 0);
          fill(W, host, spec, scriptsFor(host, spec), function () {
            Object.keys(W).forEach(function (k) { if (!before.has(k) && live && live.globals.indexOf(k) < 0) live.globals.push(k); });
          });
          if (first?.boot && !first.boot.parentNode) D.body.appendChild(first.boot);
        }
      }
    };
}
