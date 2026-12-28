/* Socratic Review — what every screen shares: dialogs, menus, toasts, the
   tab panels and how they mount, streaks, the phones' More sheet, keyboard
   shortcuts, custom study, export and the card dialogs. Runs inside a view,
   before the screen's own files, which register through T._ (H):
     tabs-editor.js   the note field editor (Add, Browse, the reviewer)
     tabs-review.js   the reviewer's More menu, hide menu and the tutor
     tabs-add.js      Add and Make with AI
     tabs-browse.js   Browse
     tabs-stats.js    Statistics and the charts Settings and progress.js draw
     tabs-import.js   Import
     tabs-settings.js Settings
   pages.js says which page loads which; Review loads only the editor and
   the reviewer, so it never parses Browse, Stats or Settings. */
(function (W) {
  "use strict";
  var O = W.OSR; if (!O) return;
  var K = O.K, esc = K.esc, D = W.document;
  var col = function () { return /** @type {OSRCol} */ (O.col); };
  /** @type {OSRModule} */
  var T = {};
  W.OSRTabs = /** @type {any} */ (T);
  // Shared with the screen files and with tabsx.js, look.js and the rest;
  // filled in at the end of this file, and by each screen file as it loads.
  /** @type {OSRModule} */
  var H = {}; T._ = H;

  // ------------------------------------------------------------ helpers
  /** @param {any=} root */ function $(/** @type {string} */ sel, root) { return (root || D).querySelector(sel); }
  /** @param {any=} root */ function $$(sel, root) { return Array.prototype.slice.call((root || D).querySelectorAll(sel)); }
  function el(/** @type {string} */ html) { var t = D.createElement("template"); t.innerHTML = html.trim(); return /** @type {HTMLElement & {_opener?: Element, _off?: () => void}} */ (t.content.firstElementChild); }
  function plural(n, /** @type {string} */ w) { return n.toLocaleString() + " " + w + (n === 1 ? "" : "s"); }
  function fmtDate(/** @type {number} */ ms) { var d = new Date(ms); return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); }
  function dueText(/** @type {OSRCard} */ c) {
    var t = K.today();
    if (c.queue === -1) return "Suspended";
    if (c.queue === -2 || c.queue === -3) return "Buried";
    if (c.type === 0) return "New #" + c.due;
    if (c.queue === 1) return c.due * 1000 <= Date.now() ? "Now" : new Date(c.due * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    var dd = c.due - t;
    return dd <= 0 ? (dd === 0 ? "Today" : plural(-dd, "day") + " overdue") : dd === 1 ? "Tomorrow" : fmtDate(Date.now() + dd * 864e5);
  }
  function ivlText(/** @type {OSRCard} */ c) { return c.type === 0 ? "—" : c.type === 2 ? K.fmtIvl(c.ivl * 86400) : "Learning"; }
  function deckOptions(sel) {
    return col().decksSorted().map(function (d) {
      var depth = d.name.split("::").length - 1;
      return '<option value="' + d.id + '"' + (d.id === sel ? " selected" : "") + ">" + "&nbsp;&nbsp;".repeat(depth) + esc(d.name.split("::").pop()) + "</option>";
    }).join("");
  }
  function save() { col().touchView(); O.save(); }
  // ---- motion: short, purposeful, and a plain fade when the system asks for less motion
  var RM = W.matchMedia ? W.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() { return !!(RM && RM.matches); }
  var EASE_OUT = "cubic-bezier(.2,.8,.2,1)", EASE_IN = "cubic-bezier(.4,0,1,1)";
  /** @param {any=} ease */ function fx(node, frames, /** @type {number} */ ms, ease) {
    if (!node || !node.animate) return Promise.resolve();
    if (reduced()) { frames = frames.map(function (f) { return { opacity: f.opacity == null ? 1 : f.opacity }; }); ms = Math.min(ms, 140); }
    try {
      var a = node.animate(frames, { duration: ms, easing: ease || EASE_OUT, fill: "both" });
      var end = function () { try { a.cancel(); } catch (e) {} };
      return (a.finished ? a.finished : new Promise(function (res) { setTimeout(res, ms); })).then(end, end);
    } catch (e) { return Promise.resolve(); }
  }
  T.fx = fx;

  /** @type {number} */ var toastTimer;
  // action: { label, fn } adds a button (Undo) to the toast
  T.toast = function (/** @type {string} */ msg, /** @type {string} */ kind, action) {
    var t = $("#osr-toast");
    if (!t) { t = el('<div id="osr-toast" class="osr-toast" role="status" aria-live="polite"></div>'); D.body.appendChild(t); }
    t.textContent = msg; t.dataset.kind = kind || ""; t.classList.add("on");
    t.classList.toggle("has-act", !!action);
    if (action) {
      var b = el('<button type="button" class="osr-toast-act"></button>'); b.textContent = action.label;
      b.onclick = function () { clearTimeout(toastTimer); t.classList.remove("on", "has-act"); action.fn(); };
      t.appendChild(b);
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("on", "has-act"); }, kind === "progress" ? 15000 : action ? 6000 : 4200);
  };
  /** @param {any=} opts */ function modal(/** @type {string} */ html, opts) {
    opts = opts || {};
    closeModal();
    var m = el('<div class="osr-modal" role="dialog" aria-modal="true"><div class="osr-dialog' + (opts.wide ? " wide" : "") + '">' + html + "</div></div>");
    m._opener = D.activeElement;
    m.setAttribute("aria-label", (m.querySelector("h2,h3") || {}).textContent || "Dialog");
    m.addEventListener("keydown", function (e) {
      if (e.key !== "Tab") return;
      var list = $$('input,textarea,select,button,[href],[tabindex="0"],[contenteditable="true"]', m)
        .filter(function (x) { return !x.disabled && x.getClientRects().length; });
      var first = list[0], last = list[list.length - 1];
      if (!first || (e.shiftKey ? D.activeElement === first : D.activeElement === last)) {
        e.preventDefault(); if (first) (e.shiftKey ? last : first).focus();
      }
    });
    D.body.appendChild(m);
    m.addEventListener("mousedown", function (e) { if (e.target === m) closeModal(); });
    sheetDrag(m);
    var f = /** @type {HTMLElement} */ (m.querySelector("[autofocus], input, select, textarea, button.primary"));
    m.tabIndex = -1;
    setTimeout(function () { if (m.classList.contains("osr-modal")) (f || m).focus({ preventScroll: true }); }, 20);
    return m.firstElementChild;
  }
  // Phone bottom sheets: drag the top edge (the handle) down to close. A real grab
  // strip with touch-action:none, so a finger drag isn't taken over by scrolling;
  // the pointer is captured only once it moves, so taps still reach controls.
  function sheetDrag(m) {
    var d = m.firstElementChild, y0 = 0, t0 = 0, dy = 0, on = false, cap = false;
    var g = el('<div class="osr-grab" aria-hidden="true"></div>');
    d.insertBefore(g, d.firstChild);
    g.addEventListener("pointerdown", function (e) {
      if (m.classList.contains("osr-center") || W.innerWidth > 700 || e.button > 0 || reduced()) return;
      on = true; cap = false; y0 = e.clientY; t0 = e.timeStamp; dy = 0;
    });
    g.addEventListener("pointermove", function (e) {
      if (!on) return;
      dy = Math.max(0, e.clientY - y0);
      if (!cap && dy > 4) { cap = true; d.style.transition = "none"; try { g.setPointerCapture(e.pointerId); } catch (x) {} }
      if (cap) d.style.transform = "translateY(" + dy + "px)";
    });
    function end(/** @type {Event} */ e) {
      if (!on) return; on = false;
      if (!cap) return;
      d.style.transition = "";
      if (dy > 90 || (dy > 30 && dy / Math.max(1, e.timeStamp - t0) > 0.5)) { d.style.transform = "translateY(100%)"; closeModal(); }
      else d.style.transform = "";
    }
    g.addEventListener("pointerup", end); g.addEventListener("pointercancel", end);
  }
  // Numbers count up from zero when a stats or results screen opens.
  function countUp(/** @type {HTMLElement} */ root, sel) {
    if (reduced() || !root.isConnected || D.documentElement.classList.contains("osr-return")) return;
    $$(sel || ".osr-tile b", root).forEach(function (b) {
      var m = /^(\d[\d,]*)(\D.*)?$/.exec(b.textContent.trim()); if (!m) return;
      var n = +m[1].replace(/,/g, ""), rest = m[2] || ""; if (n < 2) return;
      var t0 = performance.now();
      (function step(t) { var k = Math.min(1, (t - t0) / 150), e = 1 - Math.pow(1 - k, 3); b.textContent = Math.round(n * e).toLocaleString() + rest; if (k < 1) requestAnimationFrame(step); })(t0);
    });
  }
  T.countUp = countUp;
  // Closing eases out; the old dialog stops counting as open at once.
  function closeModal() {
    $$(".osr-modal").forEach(function (m) {
      m.inert = true;
      if (m._opener && m._opener.isConnected) m._opener.focus({ preventScroll: true });
      m.className = "osr-modal-out" + (m.classList.contains("osr-center") ? " osr-center" : ""); m.setAttribute("aria-hidden", "true");
      setTimeout(function () { m.remove(); }, reduced() ? 0 : 200);
    });
  }
  T.confirm = function (/** @type {string} */ title, /** @type {HTMLElement} */ body, /** @type {boolean} */ ok, /** @type {(...args: any[]) => any} */ fn, danger) {
    var d = modal("<h2>" + esc(title) + "</h2><p>" + esc(body) + '</p><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary' + (danger ? " danger" : "") + '" data-x="yes">' + esc(ok) + "</button></div>");
    /** @type {HTMLButtonElement} */ (d.querySelector('button[data-x="no"]')).onclick = closeModal;
    /** @type {HTMLButtonElement} */ (d.querySelector('button[data-x="yes"]')).onclick = function () { closeModal(); fn(); };
  };
  /** @param {any=} type */ function ask(/** @type {string} */ title, /** @type {string} */ label, /** @type {string} */ value, /** @type {string} */ ok, fn, type) {
    var d = modal("<h2>" + esc(title) + '</h2><label class="osr-field"><span>' + esc(label) + '</span><input type="' + (type || "text") + '" value="' + esc(value == null ? "" : value) + '" autofocus></label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="yes">' + esc(ok) + "</button></div>");
    var inp = d.querySelector("input"); inp.select();
    function go() { var v = inp.value; closeModal(); fn(v); }
    /** @type {HTMLButtonElement} */ (d.querySelector('button[data-x="no"]')).onclick = closeModal;
    /** @type {HTMLButtonElement} */ (d.querySelector('button[data-x="yes"]')).onclick = go;
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
  }
  // New deck: a centred dialog instead of the sidebar's inline field, so the
  // name being typed sits in the middle of the screen on every size.
  function newDeckDialog() {
    if ($(".osr-modal .osr-newdeck")) { $(".osr-modal .osr-newdeck input").focus(); return; }
    var d = modal('<form class="osr-newdeck"><h2>New deck</h2><label class="osr-field"><span>Name</span>' +
      '<input type="text" name="deck" autocomplete="off" spellcheck="false" maxlength="200" placeholder="e.g. Biology::Cells" autofocus></label>' +
      '<p class="osr-newdeck-hint" aria-live="polite">Use :: to put it inside another deck.</p>' +
      '<div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="submit" class="osr-btn primary" data-x="yes" disabled>Create</button></div></form>');
    var m = d.parentElement, vv = W.visualViewport;
    m.classList.add("osr-center");
    // On phones the keyboard shrinks the visible area: centre within what is left.
    if (vv) {
      var fit = function () {
        if (!m.isConnected) { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); return; }
        m.style.top = vv.offsetTop + "px"; m.style.height = vv.height + "px"; m.style.bottom = "auto";
      };
      vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); fit();
    }
    var f = d.querySelector("form"), inp = f.querySelector("input"), ok = /** @type {HTMLButtonElement} */ (f.querySelector('button[data-x="yes"]')), hint = f.querySelector(".osr-newdeck-hint");
    function clean() { return inp.value.split("::").map(function (s) { return s.trim(); }).filter(Boolean).join("::"); }
    inp.oninput = function () {
      var n = clean(), parts = n.split("::"), have = n && col().deckByName[n.toLowerCase()];
      ok.disabled = !n;
      ok.textContent = have ? "Open" : "Create";
      hint.textContent = have ? "You already have this deck: it will open." :
        parts.length > 1 ? "Goes inside " + parts.slice(0, -1).join(" › ") + "." : "Use :: to put it inside another deck.";
    };
    f.onsubmit = function (e) {
      e.preventDefault();
      var n = clean(); if (!n) return;
      closeModal();
      O.cmd("create:" + encodeURIComponent(n), W);
    };
    /** @type {HTMLButtonElement} */ (f.querySelector('button[data-x="no"]')).onclick = closeModal;
    inp.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); closeModal(); } });
  }
  T.newDeck = newDeckDialog;
  // The vendored sidebar row opens an inline field; catch the click first.
  D.addEventListener("click", function (e) {
    var row = e.target instanceof W.Element && e.target.closest(".ba-side-newdeck");
    if (!row) return;
    e.preventDefault(); e.stopPropagation();
    newDeckDialog();
  }, true);
  D.addEventListener("keydown", function (e) {
    if ((e.key === "Enter" || e.key === " ") && e.target instanceof W.Element && e.target.classList.contains("ba-side-newdeck")) {
      e.preventDefault(); e.stopPropagation(); newDeckDialog();
    }
  }, true);
  try {
    Object.defineProperty(W, "__baFocusNewDeck", { configurable: true, get: function () { return newDeckDialog; }, set: function () {} });
  } catch (e) {}
  function menu(anchor, items) {
    closeMenu();
    var m = el('<div class="osr-menu" role="menu"></div>');
    items.forEach(function (it) {
      if (it === "-") { m.appendChild(el('<hr>')); return; }
      var b = el('<button type="button" role="menuitem" class="' + (it.danger ? "danger" : "") + '"><span>' + esc(it.label) + "</span>" + (it.key ? "<kbd>" + esc(keyLabel(it.key)) + "</kbd>" : "") + "</button>");
      b.onclick = function () { closeMenu(); it.fn(); };
      m.appendChild(b);
    });
    D.body.appendChild(m);
    var r = anchor.getBoundingClientRect();
    m.style.top = Math.min(W.innerHeight - m.offsetHeight - 8, r.bottom + 6) + "px";
    m.style.left = Math.max(8, Math.min(W.innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + "px";
    setTimeout(function () { D.addEventListener("mousedown", outside, true); }, 0);
    function outside(e) { if (!m.contains(e.target)) { closeMenu(); } }
    m._off = function () { D.removeEventListener("mousedown", outside, true); };
    var first = m.querySelector("button"); if (first) first.focus();
  }
  function closeMenu() {
    $$(".osr-menu:not(.closing), .osr-more:not(.closing)").forEach(function (m) {
      if (m._off) m._off();
      m.classList.add("closing"); m.setAttribute("aria-hidden", "true");
      setTimeout(function () { if (m.parentNode) m.parentNode.removeChild(m); }, reduced() ? 0 : 140);
    });
  }
  // Exports are saved as files where the viewer allows it, else offered as
  // text to copy (paste it into a file named as shown, or into Import).
  // Save a file through the artifact's downloads capability; text that
  // can't be saved is offered to copy instead.
  /** @param {any=} onDone */ function saveFile(/** @type {string} */ name, data, onDone) {
    var use = W.claudeUse ? W.claudeUse("downloads") : Promise.resolve(null);
    return use.then(function (dl) {
      if (!dl) {
        var url = URL.createObjectURL(new Blob([data], { type: /\.json$/i.test(name) ? "application/json" : "application/octet-stream" }));
        var a = D.createElement("a");
        a.href = url; a.download = name;
        D.body.appendChild(a); a.click(); a.remove();
        W.setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
        T.toast("Download started."); if (onDone) onDone(true); return;
      }
      return dl.save({ filename: name, data: data }).then(function () { T.toast("Saved " + name + "."); if (onDone) onDone(true); });
    }).catch(function (e) {
      var code = (e && e.code) || "unavailable";
      if (code === "declined") { T.toast("Not saved."); if (onDone) onDone(false); return; }
      if (code === "rate_limited") { T.toast("A save is already waiting for an answer. Try again in a moment.", "error"); if (onDone) onDone(false); return; }
      if (code === "host_unavailable") { T.toast("Open the app in a browser to download files.", "error"); if (onDone) onDone(false); return; }
      if (typeof data === "string") { copyText(name, data); if (onDone) onDone(false); return; }
      T.toast("This browser could not start the download.", "error"); if (onDone) onDone(false);
    });
  }
  function download(/** @type {string} */ name, /** @type {string} */ text) { return saveFile(name, text); }
  function copyText(/** @type {string} */ name, /** @type {string} */ text) {
    var big = text.length > 40000;
    var d = modal("<h2>Copy “" + esc(name) + "”</h2><p>Files can’t be saved from here, so copy the text and paste it into a new file called <b>" + esc(name) + "</b>" + (/json$/.test(name) ? ", or into this app’s Import page" : "") + "." + (big ? " The preview shows the start only; Copy takes all " + Math.round(text.length / 1024) + " KB." : "") + '</p><textarea class="osr-copy" readonly rows="10"></textarea><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Close</button><button type="button" class="osr-btn primary" data-x="copy" autofocus>Copy</button></div>', { wide: true });
    var ta = $("textarea", d); ta.value = big ? text.slice(0, 40000) + "\n…" : text;
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="copy"]', d).onclick = function () {
      function fallback() {
        var t = D.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
        D.body.appendChild(t); t.select(); var ok = false;
        try { ok = D.execCommand("copy"); } catch (e) {}
        t.remove(); return ok;
      }
      var done = function (/** @type {boolean} */ ok) { T.toast(ok ? "Copied " + name + "." : "Couldn’t copy. Select the text and copy it by hand.", ok ? "" : "error"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallback()); });
      else done(fallback());
    };
  }

  // ------------------------------------------------------------ mount
  var TITLES = { add: "Add", browse: "Browse", stats: "Statistics", settings: "Settings", options: "Deck options", import: "Import", reading: "Reading" };
  var ACTIVE = { home: "decks", add: "add", browse: "browse", stats: "stats", settings: "settings", import: "import", notetypes: "none", options: "decks", congrats: "decks", exam: "exam", reading: "reading" };
  // On phones these pages live behind the tab bar's More button, so More is the one lit.
  var MORE_PAGES = { settings: 1, import: 1, notetypes: 1, profile: 1, appearance: 1, exam: 1, reading: 1 };
  // Only the active main is attached. This preserves editors and scroll
  // positions without exposing duplicate IDs or hidden keyboard targets.
  var panels = Object.create(null), restoring = false;
  function panel(/** @type {string} */ page, args) {
    var main = D.createElement("main");
    main.className = "osr-tab"; main.dataset.tab = page;
    draw(main, page, args);
    return main;
  }
  function draw(main, /** @type {string} */ page, args) {
    main.innerHTML = '<header class="osr-tab-head"><h1>' + esc(TITLES[page] || page) + '</h1><div class="osr-tab-tools"></div></header><div class="osr-tab-body"></div>';
    TABS[page]($(".osr-tab-body", main), args, $(".osr-tab-tools", main));
  }
  T.prepare = function (/** @type {string} */ page) {
    if ((page === "browse" || page === "stats" || page === "settings") && !panels[page] && T.page !== page)
      panels[page] = panel(page, {});
  };
  T.switchPanel = function (/** @type {string} */ page, args) {
    var home = $("center.ba-home"), old = $("main.osr-tab");
    closeModal(); closeMenu();
    if (old) {
      var previous = old.dataset.tab;
      if (!/^(browse|stats|settings)$/.test(previous)) delete panels[previous];
      old.remove();
    }
    home.hidden = page !== "home";
    D.body.classList.toggle("osr-tab-page", home.hidden);
    D.documentElement.dataset.page = home.hidden ? "tab" : "home";
    // Add, options and review-linked editors read the route during draw.
    T.page = page; T.args = args;
    if (home.hidden) {
      var needBuild = !panels[page] || Object.keys(args).length;
      if (!needBuild && page === "settings" && W.OSROnigiri && !panels[page].querySelector(".osw-host")) {
        needBuild = true;
      }
      if (needBuild) {
        if (/^(browse|stats|settings)$/.test(page)) panels[page] = panel(page, args);
        else {
          var node = D.createElement("main");
          node.className = "osr-tab"; node.dataset.tab = page;
          panels[page] = node; D.body.appendChild(node); draw(node, page, args);
        }
      }
      D.body.appendChild(panels[page]);
    }
    restoring = true;
    try { T.mount(page, args); } finally { restoring = false; }
    var input = page === "browse" && $("#osr-search");
    if (input && !args.edit && !W.matchMedia("(pointer:coarse)").matches)
      W.requestAnimationFrame(function () { if (input.isConnected) input.focus({ preventScroll: true }); });
  };
  T.mount = function (/** @type {string} */ page, args) {
    if (page !== "review") homeExtras();
    T.page = page; T.args = args;
    if (page === "settings") {
      if (args.onigiriPage) T._pendingOnigiriPage = args.onigiriPage;
      if (args.group) {
        T._pendingSettingsGroup = args.group;
        var button = $$("[data-group]").find(function (b) { return b.dataset.group === args.group; });
        if (button) button.click();
      }
    }
    if (page === "review" && H.mountReview) H.mountReview();
    if (W.__baSetActive && ACTIVE[page]) W.__baSetActive(ACTIVE[page]);
    var more = $(".osr-more-tab");
    if (more) { more.classList.toggle("osr-on", !!MORE_PAGES[page]); if (MORE_PAGES[page]) more.setAttribute("aria-current", "page"); else more.removeAttribute("aria-current"); }
    var main = $("main.osr-tab");
    if (!restoring && main && TABS[page]) draw(main, page, args || {});
    T.refresh();
  };
  T.refresh = function () {
    var n = $("#osr-store-note");
    if (n) n.textContent = O.storageNote();
    var tag = $(".osr-sidebar-note");
    if (tag) {
      var s = O.sync, txt = !s ? "" : s.state === "on" ? (O.offline && O.offline() ? "Offline" + (s.pendingCount() ? " · " + plural(s.pendingCount(), "change") + " to send later" : "") : s.busy ? "Syncing with Anki…" : s.pendingCount() ? plural(s.pendingCount(), "change") + " to send to Anki" : "Linked to Anki") : col().d.sync.lastAt ? "Last synced " + fmtDate(col().d.sync.lastAt) : "Working offline";
      if (O.accountUnread && O.accountUnread()) {
        tag.innerHTML = 'Couldn’t load your account. Changes stay on this device until it loads. <button type="button" class="osr-link">Retry</button>';
        tag.querySelector("button").onclick = function () { O.retryAccount(); };
      } else if (col().d.sample) {
        tag.innerHTML = 'Example deck · <button type="button" class="osr-link">Link to Anki</button>';
        tag.querySelector("button").onclick = function () { O.settingsGroup = "Sync"; O.go("settings", { group: "Sync" }); };
      } else tag.textContent = txt;
      if (T.page === "home" && col().timeEstimate) {
        var tc = col().treeCounts(), tot = { new: 0, learn: 0, review: 0 };
        col().d.decks.forEach(function (dk) { if (dk.name.indexOf("::") < 0 && tc[dk.id]) { tot.new += tc[dk.id].new; tot.learn += tc[dk.id].learn; tot.review += tc[dk.id].review; } });
        var mins = col().timeEstimate(tot);
        if (tot.new + tot.learn + tot.review) tag.appendChild(el('<div class="osr-est">About ' + (mins < 1 ? "a minute" : plural(mins, "minute")) + " of study left today</div>"));
      }
    }
    if (T.page === "settings" && T.refreshSettings) T.refreshSettings();
    if (T.page === "home") {
      todayCard();
    }
  };

  // ---- habit: streaks and the daily goal. A streak counts any day with a
  // review; the goal is separate, so a short day still keeps the streak.
  function habit(/** @type {OSRCol} */ C) {
    var by = C.reviewsByDay(), t = K.today(), days = Object.keys(by).map(Number).filter(function (d) { return by[d] > 0; }).sort(function (a, b) { return a - b; });
    var cur = 0, p = by[t] > 0 ? t : t - 1; while (by[p] > 0) { cur++; p--; }
    var best = 0, run = 0; days.forEach(function (d, i) { run = i && days[i - 1] === d - 1 ? run + 1 : 1; if (run > best) best = run; });
    var goal = Math.max(1, +O.settings().dailyGoal || 50), rt = C.revToday();
    return { by: by, cur: cur, best: Math.max(best, cur), today: by[t] || 0, goal: goal, mins: Math.round(rt.ms / 60000), atRisk: !(by[t] > 0) && cur > 0 };
  }
  T.habit = function () { return habit(col()); };
  function ring(/** @type {number} */ pct, /** @type {number} */ size) {
    var r = 15.5, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct));
    return '<svg class="osr-ring" viewBox="0 0 36 36" width="' + size + '" height="' + size + '" aria-hidden="true"><circle cx="18" cy="18" r="' + r + '" class="bg"/><circle cx="18" cy="18" r="' + r + '" class="fg"' + (p > 0 ? "" : ' stroke-opacity="0"') + ' stroke-dasharray="' + (c * p).toFixed(2) + " " + c.toFixed(2) + '" transform="rotate(-90 18 18)"/></svg>';
  }
  // The home screen's unified Today panel: goal ring, timed plan and next deck.
  function todayCard() {
    var home = $("center.ba-home"); if (!home || T.page !== "home") return;
    var C = col(), h = habit(C), pct = h.today / h.goal, done = h.today >= h.goal;
    var st = O.settings(), S = O.studyLab;
    var planMins = st.dailyPlanMinutes || 20;
    var plan = S && S.planSummary ? S.planSummary(C, planMins) : null;
    var card = $(".osr-todaycard");
    if (!card) { card = el('<section class="osr-todaycard" aria-label="Today"></section>'); var t = $(".ad-list--home", home) || $("#decktree", home); (t ? t.parentNode : home).insertBefore(card, t || home.firstChild); }
    var current = C.d.conf.curDeck, hidden = C.hiddenDeckIds();
    var ids = [current].concat(st.recentDecks || []).filter(function (id, i, list) {
      return C.deck[id] && !hidden[id] && list.indexOf(id) === i;
    });
    var tree = C.treeCounts(), active = ids.find(function (id) {
      var x = tree[id]; return x && x.new + x.review + x.learn;
    }) || C.decksSorted().map(function (dk) { return dk.id; }).find(function (id) {
      var x = tree[id]; return !hidden[id] && x && x.new + x.review + x.learn;
    });
    var activeName = active && C.deck[active] ? C.deck[active].name.split("::").pop() : "";
    var headline = plan && plan.count
      ? plural(plan.count, "card") + " fit in " + plan.minutes + " min"
      : done ? "Daily goal reached" : h.today ? (h.goal - h.today) + " reviews to today's goal" : "Today's goal: " + h.goal + " reviews";
    var subStats = '<span><b>' + h.today + "/" + h.goal + '</b> goal</span>' +
      '<span><b>' + h.cur + "</b> day streak" + (h.atRisk ? " · study today" : "") + '</span>' +
      '<span><b>' + h.mins + "</b> min today</span>";
    var actionHtml = plan && plan.count
      ? '<button type="button" class="osr-btn primary osr-continue" data-start-plan="' + plan.minutes + '">Start ' + plan.minutes + ' min</button>'
      : active
        ? '<button type="button" class="osr-btn primary osr-continue" data-study="' + active + '">' + (h.today ? "Continue" : "Study") + '</button>'
        : '<button type="button" class="osr-btn" data-add>Add cards</button>';
    var deckLine = activeName
      ? '<div class="osr-today-deck"><span>Up next: <b>' + esc(activeName) + '</b></span>' +
          (plan && plan.count ? ' <button type="button" class="osr-link small" data-study="' + active + '">Study deck</button>' : "") +
        '</div>'
      : "";
    var recent = ids.filter(function (id) { return id !== active && (st.recentDecks || []).includes(id); }).slice(0, 3);
    var recentHtml = recent.length
      ? '<div class="osr-recent-decks">Recent ' + recent.map(function (id) {
          return '<button type="button" class="osr-link" data-study="' + id + '">' + esc(C.deck[id].name.split("::").pop()) + '</button>';
        }).join("") + '</div>'
      : "";
    var html =
      '<div class="osr-today-main">' +
        '<div class="osr-today-ring">' + ring(pct, 60) + '<b>' + (done ? "✓" : Math.round(Math.min(1, pct) * 100) + "%") + '</b></div>' +
        '<div class="osr-today-txt">' +
          '<div class="osr-today-h">' + esc(headline) + '</div>' +
          '<div class="osr-today-s">' + subStats + '</div>' +
          deckLine +
        '</div>' +
        '<div class="osr-today-cta">' + actionHtml + '</div>' +
      '</div>' +
      recentHtml +
      '<div class="osr-today-slot"></div>';
    try { W.localStorage.setItem("osr:last-home", JSON.stringify({ day: K.today(), cards: C.d.cards.length, reviews: h.today })); } catch (_) {}
    if (card._html === html) return;
    card._html = html;
    card.onclick = function (/** @type {Event} */ e) {
      var btn = e.target instanceof W.Element && e.target.closest("button");
      if (!btn) return;
      if (btn.dataset.startPlan && S && S.dailyPlan) {
        var p = S.dailyPlan(col(), +btn.dataset.startPlan || planMins);
        if (p.cards.length) {
          var firstDid = p.cards[0].odid || p.cards[0].did;
          O.customSession(firstDid, p.cards.map(function (c) { return c.id; }), { title: "Daily plan (" + p.minutes + " min)" });
        }
        return;
      }
      if (btn.dataset.study) O.study(+btn.dataset.study);
      if (btn.hasAttribute("data-add")) O.go("add", {});
    };
    var was = card.dataset.v; card.innerHTML = html; card.dataset.v = h.today + "/" + h.goal;
    var fg = $(".osr-ring .fg", card);
    if (fg && was !== card.dataset.v && fg.animate) fx(fg, [{ strokeDasharray: "0 100" }, { strokeDasharray: fg.getAttribute("stroke-dasharray") }], 700);
  }
  // Home: an example-deck note on first run, and the offline/linked line.
  function homeExtras() {
    var side = $(".ba-side-foot");
    var barRoot = $(".ba-side");
    if (barRoot && !$(".osr-rail-toggle", barRoot)) {
      var toggleRail = el('<button type="button" class="osr-link osr-rail-toggle"></button>');
      var rail = el('<nav class="osr-rail" aria-label="Sidebar shortcuts"></nav>');
      ["decks", "add", "browse", "stats", "exam", "settings"].forEach(function (cmd) {
        var source = $('[data-cmd="' + cmd + '"]', barRoot);
        if (!source) return;
        var button = D.createElement("button"), icon = $("svg", source);
        button.className = "osr-btn icon"; button.title = $(".ba-side-l-text", source).textContent;
        button.setAttribute("aria-label", button.title);
        if (icon) button.appendChild(icon.cloneNode(true)); else button.textContent = button.title[0];
        button.onclick = function () { O.press(cmd, W); };
        rail.appendChild(button);
      });
      function resize() {
        var on = !!O.settings().rail;
        D.body.classList.toggle("osr-rail-on", on);
        toggleRail.setAttribute("aria-expanded", String(!on));
        toggleRail.setAttribute("aria-label", on ? "Expand sidebar" : "Collapse sidebar");
        toggleRail.textContent = on ? "›" : "‹";
        if (W.__osrRows) W.requestAnimationFrame(W.__osrRows);
      }
      toggleRail.onclick = function () { O.settings().rail = !O.settings().rail; resize(); save(); };
      barRoot.prepend(toggleRail, rail); resize();
    }
    if (side && !$(".osr-sidebar-note")) side.insertAdjacentElement("beforebegin", el('<div class="osr-sidebar-note"></div>'));
    // Phones: the tab bar ends in More (CSS hides it on wider screens).
    var bar = $(".ba-side-actions-grid");
    if (bar && !$(".osr-more-tab", bar)) {
      var b = el('<button type="button" class="ba-side-item osr-more-tab" aria-haspopup="dialog">' +
        W.OSRIcon("ellipsis", { cls: "ba-side-icon osr-more-ico" }) +
        '<span class="ba-side-l"><span class="ba-side-l-text">More</span></span></button>');
      b.onclick = function (e) { e.preventDefault(); moreSheet(); };
      bar.appendChild(b);
    }
  }

  // ---- phones: the More sheet. Everything the tab bar has no room for.
  var MORE_ICONS = { newdeck: "folder-plus", "import": "download", settings: "settings", sync: "refresh-cw", exam: "timer",
    profile: "user", appearance: "palette", reading: "book-open", notetypes: "file-text" };

  function syncLine() {
    var s = O.sync;
    if (!s) return "";
    if (s.state === "on") return O.offline && O.offline() ? "Offline" : s.busy ? "Syncing…" : s.pendingCount() ? plural(s.pendingCount(), "change") + " to send" : "Linked to Anki";
    return col().d.sync.lastAt ? "Last synced " + fmtDate(col().d.sync.lastAt) : "Working offline";
  }
  function moreSheet() {
    var groups = [
      [["reading", "Reading"], ["exam", "Exam practice"], ["newdeck", "New deck"], ["import", "Import file"]],
      [["settings", "Settings"], ["sync", "Sync now", syncLine()], ["profile", "Profile"], ["appearance", "Appearance"], ["notetypes", "Note types"]]
    ];
    var d = modal('<h2 class="osr-sheet-title">More</h2>' + groups.map(function (g) {
      return '<div class="osr-sheet-list" role="list">' + g.map(function (it) {
        return '<button type="button" role="listitem" class="osr-sheet-row' + (T.page === it[0] ? " on" : "") + '" data-go="' + it[0] + '"' + (T.page === it[0] ? ' aria-current="page"' : "") + '>' +
          W.OSRIcon(MORE_ICONS[it[0]]) + "<span>" + esc(it[1]) + "</span>" + (it[2] ? '<small>' + esc(it[2]) + "</small>" : "") + "</button>";
      }).join("") + "</div>";
    }).join(""));
    d.classList.add("osr-sheet");
    d.parentElement.setAttribute("aria-label", "More");
    $$("[data-go]", d).forEach(function (b) {
      b.onclick = function () {
        var k = b.dataset.go; closeModal();
        if (k === "newdeck") setTimeout(newDeckDialog, 0);
        else if (k === "sync") O.cmd("sync", W);
        else O.go(k, {});
      };
    });
  }
  T.moreSheet = moreSheet;

  // ------------------------------------------------------------ keys
  function tutorOpen() { return !!(T.tutorOpen && T.tutorOpen()); }
  function typing(e) {
    var t = e.target; if (!t || !t.tagName) return false;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
  }
  // Keyboard shortcuts, listed where they are handled: each screen file adds
  // its own group with H.addKeys, and the ? sheet is drawn from this list.
  var NAV_KEYS = [["d", "decks", "Decks"], ["a", "add", "Add cards"], ["b", "browse", "Browse"], ["t", "stats", "Statistics"],
    ["y", "sync", "Sync"], [",", "settings", "Settings"], ["i", "import", "Import"]];
  /** @type {any[]} */ var KEY_GROUPS = [];
  H.addKeys = function (/** @type {string} */ title, rows, pages) {
    KEY_GROUPS = KEY_GROUPS.filter(function (g) { return g.title !== title; });
    KEY_GROUPS.push({ title: title, rows: rows, pages: pages || null });
  };
  H.addKeys("Everywhere", [["Ctrl+K", "Command palette"], ["Ctrl+Z", "Undo"], ["?", "This list"], ["Esc", "Close or go back"]]);
  H.addKeys("Go to", NAV_KEYS.map(function (x) { return [x[0] === "," ? "," : x[0].toUpperCase(), x[2]]; }).concat([["S", "Study the current deck"]]), ["home", "congrats", "browse", "stats", "add", "settings", "import", "exam", "reading"]);
  function shortcutSheet() {
    var cmdkOff = W.__baOpts && W.__baOpts.cmdk === false;
    return '<div class="oni-kbd-grid">' + KEY_GROUPS.filter(function (g) { return !g.pages || g.pages.indexOf(T.page) >= 0; }).map(function (g) {
      var rows = g.rows.filter(function (r) { return !(cmdkOff && r[0] === "Ctrl+K" && g.title === "Everywhere"); });
      return '<div class="oni-m-card"><b>' + esc(g.title) + "</b>" + rows.map(function (r) {
        return '<div class="oni-kbd-row"><span>' + esc(r[1]) + "</span><kbd>" + esc(keyLabel(r[0])) + "</kbd></div>";
      }).join("") + "</div>";
    }).join("") + "</div>";
  }
  D.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if ($(".osr-menu:not(.closing), .osr-more:not(.closing)")) { closeMenu(); e.preventDefault(); return; }
      if ($(".osr-modal")) { closeModal(); e.preventDefault(); return; }
      if ($('.ba-cmdk-back[data-open="true"]')) return;
      if (D.body.classList.contains("ba-editing")) return;
      if (tutorOpen() && e.target instanceof W.Element && e.target.closest("#osr-tutor")) { T.toggleTutor(false); e.preventDefault(); return; }
      if (typing(e)) { if (e.target instanceof W.HTMLElement) e.target.blur(); return; }
      if (T.page === "review" && tutorOpen()) { T.toggleTutor(false); e.preventDefault(); return; }
      if (T.page !== "home") {
        // opened from the card being studied (Edit in Browse): Esc goes back to it, as the Back button does
        var R = O.review, C0 = col();
        if (T.args && T.args.back === "review" && R && C0.deck[R.did]) O.go("review", { name: C0.deck[R.did].name, counts: C0.counts(R.did) });
        else O.go("home", {});
        e.preventDefault();
      }
      return;
    }
    if (typing(e) || $(".osr-modal") || D.body.classList.contains("ba-editing")) return;
    if (e.target instanceof W.Element && e.target.closest(".osr-selection")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { O.undo(); e.preventDefault(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (T.page === "review" && (e.ctrlKey || e.metaKey) && H.reviewModKey) H.reviewModKey(e);
      return;
    }
    var k = e.key;
    if (k === "?" && !tutorOpen()) {
      var Oni = W.OSROnigiri;
      if (Oni && Oni.showModal) {
        var existingKbd = D.getElementById("oni-active-modal");
        if (existingKbd && existingKbd.dataset.oniKbd === "1") { existingKbd.remove(); e.preventDefault(); return; }
        var km = Oni.showModal({ title: "Keyboard Shortcuts", subtitle: "Press ? or Esc to close", wide: true });
        if (km) {
          km.back.dataset.oniKbd = "1";
          km.body.innerHTML = shortcutSheet();
        }
        e.preventDefault();
        return;
      }
    }
    if (T.page === "review") { if (H.reviewKey) H.reviewKey(e, k); return; }
    var nav = /** @type {Record<string, any>} */ ({}); NAV_KEYS.forEach(function (x) { nav[x[0]] = x[1]; });
    if (nav[k.toLowerCase()] && T.page !== nav[k.toLowerCase()]) { O.cmd(nav[k.toLowerCase()], W); e.preventDefault(); return; }
    if ((T.page === "home" || T.page === "congrats") && (k === "s" || k === "Enter") && col().deck[col().d.conf.curDeck]) {
      if (T.page === "home" || k === "s") { O.study(col().d.conf.curDeck); e.preventDefault(); }
    }
    if (k === "/" && T.page === "browse") { var s = $("#osr-search"); if (s) { s.focus(); s.select(); e.preventDefault(); } }
  });


  // ------------------------------------------------------------ shared card dialogs
  function rc() { return O.review && O.review.card; }
  function setDueDialog(ids, after) {
    ask("Set due date", "Days from today (0 = today; a range like 3-7 picks at random)", "0", "Set due", function (v) {
      var m = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(v); if (!m) return;
      var a = +m[1], b = m[2] ? +m[2] : a;
      ids.forEach(function (id) { col().setDue([id], a + Math.floor(Math.random() * (b - a + 1))); });
      save(); after();
    });
  }
  function cardInfo(/** @type {number} */ cid) {
    var c = cid ? col().card[cid] : rc(); if (!c) return;
    var n = col().note[c.nid], m = col().d.models[n.mid], R = col().retrievability(c);
    var revs = col().d.revlog.filter(function (r) { return r.cid === c.id; }).slice(-40).reverse();
    var TYPES = ["Learn", "Review", "Relearn", "Filtered", "Manual"];
    modal("<h2>Card info</h2>" +
      '<dl class="osr-info">' +
      "<dt>Added</dt><dd>" + fmtDate(K.idMs(n.id)) + "</dd>" +
      "<dt>Due</dt><dd>" + esc(dueText(c)) + "</dd>" +
      "<dt>Interval</dt><dd>" + esc(ivlText(c)) + "</dd>" +
      "<dt>Stability</dt><dd>" + (c.s ? K.fmtIvl(c.s * 86400) : "—") + "</dd>" +
      "<dt>Difficulty</dt><dd>" + (c.d ? Math.round((c.d - 1) / 9 * 100) + "%" : "—") + "</dd>" +
      "<dt>Retrievability</dt><dd>" + (R == null ? "—" : Math.round(R * 100) + "%") + "</dd>" +
      "<dt>Reviews</dt><dd>" + (c.reps || 0) + "</dd><dt>Lapses</dt><dd>" + (c.lapses || 0) + "</dd>" +
      "<dt>Note type</dt><dd>" + esc(m.name) + "</dd><dt>Deck</dt><dd>" + esc((col().deck[c.did] || {}).name || "") + "</dd></dl>" +
      (revs.length ? '<table class="osr-table compact"><thead><tr><th>Date</th><th>Type</th><th>Rating</th><th>Interval</th><th>Time</th></tr></thead><tbody>' +
        revs.map(function (r) { return "<tr><td>" + fmtDate(r.id) + "</td><td>" + (TYPES[r.type] || "") + '</td><td class="g' + r.ease + '">' + ["", "Again", "Hard", "Good", "Easy"][r.ease] + "</td><td>" + (r.ivl > 0 ? K.fmtIvl(r.ivl * 86400) : r.ivl < 0 ? K.fmtIvl(-r.ivl) : "—") + "</td><td>" + Math.round((r.time || 0) / 1000) + "s</td></tr>"; }).join("") +
        "</tbody></table>" : "<p class='dim'>No reviews yet.</p>") +
      '<div class="osr-actions"><button type="button" class="osr-btn primary" data-do="close">Close</button></div>', { wide: true });
  }
  T.close = closeModal;
  // Shortcuts are written "Ctrl+Shift+D" in the code and shown the way this
  // device spells them: ⌘⇧D on a Mac, iPad or iPhone, Ctrl+Shift+D on
  // Windows and Linux. Works on any text holding one or more shortcuts.
  var MAC = W.OSRIcon ? W.OSRIcon.apple : /Mac|iPhone|iPad|iPod/.test(W.navigator.platform || W.navigator.userAgent || "");
  function keyLabel(/** @type {string} */ k) {
    k = String(k);
    return MAC ? k.replace(/Ctrl\+/g, "\u2318").replace(/Shift\+/g, "\u21E7").replace(/Alt\+/g, "\u2325").replace(/Backspace/g, "\u232B").replace(/\bDel(ete)?\b/g, "\u2326") : k;
  }
  function modelLabel() {
    var local = O.localModel && O.localModel();
    if (local) return local.model + " · local";
    var s = O.settings(), m = O.MODELS.filter(function (x) { return x.id === s.model; })[0];
    var ai = W.OSRAI;
    if (ai) {
      var choice = ai.getSelection(s), provider = ai.PROVIDERS.find(function (p) { return p.id === choice.provider; });
      if (provider) {
        var selected = choice.model && (choice.model.label || choice.model.id);
        return !selected ? provider.label : selected.startsWith(provider.label) ? selected : provider.label + " · " + selected;
      }
    }
    var label = m ? m.label : "Claude";
    if (!/^Claude\b/.test(label)) label = "Claude · " + label; // name the provider, not just the tier
    return label + (O.lastModel && s.model === "auto" ? " · " + O.lastModel : "");
  }
  // ------------------------------------------------------------ congrats: custom study
  T.customStudy = function (/** @type {OSRDid} */ did) {
    did = did || col().d.conf.curDeck;
    var dk = col().deck[did]; if (!dk) return;
    var cf = col().confFor(did);
    var d = modal('<h2>Custom study</h2><p class="dim">' + esc(dk.name) + "</p>" +
      '<div class="osr-choices">' +
      ['<label><input type="radio" name="cs" value="new" checked> Increase today\'s new card limit by</label>',
       '<label><input type="radio" name="cs" value="rev"> Increase today\'s review limit by</label>',
       (O.mistakes ? '<label><input type="radio" name="cs" value="mistakes"> Fix my mistakes from the last … days, with the tutor aiming at what went wrong</label>' : ""),
       '<label><input type="radio" name="cs" value="forgot"> Review cards forgotten in the last … days</label>',
       '<label><input type="radio" name="cs" value="ahead"> Review ahead by … days</label>',
       '<label><input type="radio" name="cs" value="random"> Study a random selection of … cards</label>',
       '<label><input type="radio" name="cs" value="tag"> Study cards with a tag</label>'].join("") +
      '</div><label class="osr-field"><span data-x="lab">Amount</span><input type="number" min="1" value="10" data-x="n"></label>' +
      '<label class="osr-field" hidden data-x="tagf"><span>Tag</span><input type="text" data-x="tag" placeholder="e.g. pharmacology"></label>' +
      '<p class="dim small">Extra sessions schedule cards normally; nothing is moved out of the deck.</p>' +
      '<div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Study</button></div>');
    var n = $('[data-x="n"]', d);
    $$('input[name="cs"]', d).forEach(function (r) { r.onchange = function () { $('[data-x="tagf"]', d).hidden = r.value !== "tag" || !r.checked; n.parentNode.hidden = r.value === "tag"; if (r.checked && r.value === "mistakes" && +n.value === 10) n.value = 30; }; });
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var kind = $('input[name="cs"]:checked', d).value, v = Math.max(1, Math.min(9999, +n.value || 10)), t = K.today();
      var c = col(), ids = c.subtreeIds(did), list;
      if (kind === "new" || kind === "rev") {
        var lim = c.limits(did)[did], done = kind === "new" ? (cf.newPerDay - lim.new) : (cf.revPerDay - lim.rev);
        if (kind === "new") { dk.newToday = Math.max(0, done) + lim.new + v; dk.newTodayDay = t; } else { dk.revToday = Math.max(0, done) + lim.rev + v; dk.revTodayDay = t; }
        dk.dirtyLocal = 1; c.touch(); save(); closeModal(); O.study(did); return;
      }
      var now = Date.now();
      if (kind === "mistakes") { closeModal(); O.mistakesSession(did, { days: v }); return; }
      if (kind === "forgot") {
        // one pass over the history, not one per card
        var forgot = /** @type {Record<string, any>} */ ({}); c.d.revlog.forEach(function (r) { if (r.ease === 1 && now - r.id < v * 864e5) forgot[r.cid] = 1; });
        list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue >= 0 && forgot[x.id]; });
      }
      else if (kind === "ahead") list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue === 2 && x.due > t && x.due <= t + v; }).sort(function (a, b) { return a.due - b.due; });
      else if (kind === "random") list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue >= 0; }).sort(function () { return Math.random() - 0.5; }).slice(0, v);
      else { var tag = $('[data-x="tag"]', d).value.trim().toLowerCase(); list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue >= 0 && c.note[x.nid].tags.some(function (g) { return g.toLowerCase() === tag || g.toLowerCase().indexOf(tag + "::") === 0; }); }); }
      closeModal();
      if (!list.length) { T.toast("No cards match that."); return; }
      O.customSession(did, list.map(function (x) { return x.id; }));
    };
  };

  // ------------------------------------------------------------ export
  function toCsv(/** @type {string[][]} */ rows) { return rows.map(function (r) { return r.map(function (/** @type {string} */ v) { v = String(v == null ? "" : v); return /[\t\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join("\t"); }).join("\n"); }
  T.exportDeck = function (/** @type {OSRDid} */ did) {
    var c = col(), ids = did ? c.subtreeIds(did) : null, dk = did ? c.deck[did] : { name: "All decks" };
    var nids = /** @type {Record<string, any>} */ ({}); c.d.cards.forEach(function (x) { if (!ids || ids[x.odid || x.did]) nids[x.nid] = 1; });
    var notes = c.d.notes.filter(function (n) { return nids[n.id] && !n.example; });
    var fresh = notes.filter(function (n) { return !n.anki; }).length, fromAnki = notes.length - fresh;
    var A = W.OSRApkg;
    // Saved through claude.ai's downloads, a package keeps a .zip ending (it may not take .apkg)
    var zipName = !!(W.claude && W.claude.use);
    var d = modal("<h2>Export “" + esc(dk.name) + "”</h2><p>" + plural(notes.length, "note") + (fromAnki ? " (" + plural(fresh, "new note") + " made here, " + fromAnki + " from Anki)" : "") + '.</p><div class="osr-choices">' +
      (A ? '<label><input type="radio" name="ex" value="apkg" checked> Anki deck package (.apkg) for AnkiMobile, AnkiDroid or Anki</label>' : "") +
      '<div class="osr-sub" data-x="apkgopts">' +
      '<label class="osr-check"><input type="checkbox" data-x="onlynew"' + (fromAnki ? " checked" : "") + "> Only notes not in Anki yet" + (fromAnki ? " (" + fresh + ")" : "") + "</label>" +
      '<label class="osr-check"><input type="checkbox" data-x="sched" checked> Include scheduling and review history</label>' +
      '<label class="osr-check"><input type="checkbox" data-x="legacy"> For Anki older than 2.1 or an old AnkiDroid</label>' +
      '<p class="dim small">Anki adds new notes from a package and skips ones it already has, so reviews of cards that came from Anki can’t travel this way: they go with a sync.' + (zipName ? " The file is saved as <b>.apkg.zip</b>; rename it to end in <b>.apkg</b> (in Files, press and hold, Rename) and open it in AnkiMobile, which then syncs it to AnkiWeb." : " Open the .apkg in Anki, AnkiMobile or AnkiDroid.") + '</p></div>' +
      (A && !did ? '<label><input type="radio" name="ex" value="colpkg"> Whole collection for Anki (.colpkg): replaces everything in the Anki you open it in, with scheduling and history</label>' : "") +
      '<label><input type="radio" name="ex" value="txt"' + (A ? "" : " checked") + '> Notes as plain text (tab-separated; Anki\'s File → Import reads it)</label><label><input type="radio" name="ex" value="json"> Deck backup with scheduling (this app\'s Import reads it)</label></div><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Export</button></div>');
    var opts = $('[data-x="apkgopts"]', d);
    function showOpts() { var r = $('input[name="ex"]:checked', d); opts.hidden = !r || r.value !== "apkg"; }
    $$('input[name="ex"]', d).forEach(function (r) { r.onchange = showOpts; }); showOpts();
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var kind = $('input[name="ex"]:checked', d).value, safe = dk.name.replace(/::/g, " - ").replace(/[\\/:*?"<>|]+/g, "_");
      if (kind === "apkg" || kind === "colpkg") {
        var whole = kind === "colpkg";
        var o = whole ? { did: null, onlyNew: false, sched: true, colpkg: true } : { did: did || null, onlyNew: $('[data-x="onlynew"]', d).checked, sched: $('[data-x="sched"]', d).checked, legacy: $('[data-x="legacy"]', d).checked };
        if (!A.select(c, o).notes.length) { T.toast(o.onlyNew ? "Every note here is already in Anki." : "No notes to export.", "error"); return; }
        var btn = $('[data-x="go"]', d); btn.disabled = true; btn.textContent = "Building…";
        A.build(c, o, O.mediaData).then(function (r) {
          closeModal();
          var ext = whole ? ".colpkg" : ".apkg";
          saveFile((whole ? "collection" : safe) + ext + (zipName ? ".zip" : ""), r.bytes, function (/** @type {boolean} */ ok) {
            if (ok && r.missingMedia.length) T.toast(plural(r.missingMedia.length, "image") + " left out: " + (r.missingMedia.length > 1 ? "they are" : "it is") + " only in Anki’s media.");
          });
        }, function (e) { btn.disabled = false; btn.textContent = "Export"; T.toast("Couldn’t build the package: " + ((e && e.message) || e), "error"); });
        return;
      }
      closeModal();
      if (kind === "txt") {
        var rows = notes.map(function (n) { return n.f.concat([n.tags.join(" "), c.deck[c.cardsOf[n.id][0].did].name, c.d.models[n.mid].name]); });
        download(safe + ".txt", "#separator:tab\n#html:true\n#tags column:" + (Math.max.apply(null, notes.map(function (n) { return n.f.length; }).concat([1])) + 1) + "\n" + toCsv(rows));
      } else {
        var cids = /** @type {Record<string, any>} */ ({}), cards = c.d.cards.filter(function (x) { if (nids[x.nid]) { cids[x.id] = 1; return true; } return false; });
        download(safe + ".osr.json", JSON.stringify({ kind: "osr-deck", ver: 1, decks: c.d.decks.filter(function (x) { return !ids || ids[x.id]; }), models: c.d.models, notes: notes, cards: cards, revlog: c.d.revlog.filter(function (r) { return cids[r.cid]; }) }));
      }
    };
  };

  // ============================================================ tabs
  var TABS = {};
  // Leaving a screen: keep what was typed (Add's draft, a pending Browse search, the exam).
  T.leavePanel = function (hide) {
    if (T.flushEditor) T.flushEditor();
    if (T.page === "add" && T.captureDraft) { T.captureDraft(); if (!hide) T.captureDraft = null; }
    if (T.page === "exam" && T.flushExam) T.flushExam();
    if (hide) return;
    if (T.page === "exam" && T.stopClock) T.stopClock();
    if (H.flushBrowse) H.flushBrowse();
  };
  // ------------------------------------------------------------ shared
  Object.assign(H, { O: O, col: col, copyText: copyText, saveFile: saveFile, $: $, $$: $$, el: el, plural: plural, fmtDate: fmtDate, dueText: dueText, ivlText: ivlText, deckOptions: deckOptions, save: save,
    modal: modal, closeModal: closeModal, ask: ask, menu: menu, closeMenu: closeMenu, download: download, TABS: TABS, TITLES: TITLES, typing: typing,
    fx: fx, reduced: reduced, EASE_OUT: EASE_OUT, EASE_IN: EASE_IN, countUp: countUp, habit: habit, ring: ring,
    rc: rc, cardInfo: cardInfo, setDueDialog: setDueDialog, keyLabel: keyLabel, modelLabel: modelLabel });
})(window);
