/* Onigiri 1:1 Settings WebUI Renderer for Socrates HTML App
   Declaratively renders every Onigiri & Neurogenesis page in Onigiri's `.osw-*` design,
   live-reparenting Socrates-native panels (AI, Sync, Data, Appearance, Profile, Updates)
   without detaching their live DOM event listeners. */
(function (G) {
  "use strict";

  var SVG_ICONS = {
    collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 17h16M9 4v6M15 14v6"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1.2" fill="currentColor"/><circle cx="13" cy="8.5" r="1.2" fill="currentColor"/><circle cx="16" cy="12" r="1.2" fill="currentColor"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
    sidebar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
    checkCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/></svg>',
    bookOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5h7a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H2z"/><path d="M22 5h-7a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h8z"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>',
    fileText: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    gamepad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="7" width="18" height="10" rx="5"/><path d="M8 10v4M6 12h4"/><circle cx="15.5" cy="11" r="1" fill="currentColor"/><circle cx="17.5" cy="13" r="1" fill="currentColor"/></svg>',
    sparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg>',
    paw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="7" cy="9" r="1.5"/><circle cx="12" cy="7" r="1.5"/><circle cx="17" cy="9" r="1.5"/><path d="M12 12c-3.5 0-5.5 2.4-5.5 4.5 0 1.4 1.3 2.5 2.8 2.5h5.4c1.5 0 2.8-1.1 2.8-2.5 0-2.1-2-4.5-5.5-4.5z"/></svg>',
    hexagon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z"/></svg>',
    message: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 19h16M7 16v-5M12 16V7M17 16v-3"/></svg>',
    plug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5M9 8V2M15 8V2M7 8h10v4a5 5 0 0 1-10 0z"/></svg>',
    database: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 20h14"/></svg>'
  };

  function el(doc, tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function assetUrl(rel) {
    var O = G.OSROnigiri;
    return O ? O.assetUrl(rel) : rel;
  }

  function getByPath(obj, path, fallback) {
    if (!obj || !path) return fallback;
    var parts = path.split(".");
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null || typeof cur !== "object") return fallback;
      cur = cur[parts[i]];
    }
    return cur === undefined ? fallback : cur;
  }

  function setByPath(obj, path, val) {
    var parts = path.split(".");
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = val;
  }

  function getFieldVal(field) {
    var O = G.OSROnigiri;
    if (field.path === "onigiriThemeMode" && G.OSR && typeof G.OSR.themeMode === "function") {
      return G.OSR.themeMode();
    }
    if (field.storeIn === "osr") {
      var osr = (G.OSR && G.OSR.settings && G.OSR.settings()) || {};
      return getByPath(osr, field.path, field.defaultVal);
    }
    var cfg = O ? O.getConfig() : {};
    return getByPath(cfg, field.path, field.defaultVal);
  }

  function setFieldVal(field, val) {
    var O = G.OSROnigiri;
    if (field.path === "onigiriThemeMode" && G.OSR && typeof G.OSR.setThemeMode === "function") {
      if (O) { var cfgM = O.getConfig(); cfgM.onigiriThemeMode = val; }
      G.OSR.setThemeMode(val);
      if (O && O.applyChrome) O.applyChrome(G);
      return;
    }
    if (field.storeIn === "osr") {
      var osr = (G.OSR && G.OSR.settings && G.OSR.settings()) || {};
      setByPath(osr, field.path, val);
      if (G.OSR && G.OSR.col) G.OSR.col.touchView();
      if (G.OSR && G.OSR.save) G.OSR.save();
      return;
    }
    if (!O) return;
    var cfg = O.getConfig();
    setByPath(cfg, field.path, val);
    // Keep Socrates profile name synced with Onigiri userName
    if (field.path === "userName" && G.OSR && G.OSR.settings) {
      var s = G.OSR.settings();
      s.profile = s.profile || {};
      s.profile.name = String(val || "").slice(0, 40);
    }
    O.save();
    // the screen showing (a view frame, or this page when screens share one)
    if (O.applyChrome) {
      O.applyChrome(G);
      var vw = G.OSR && G.OSR.win;
      if (vw && vw !== G) { try { O.applyChrome(vw); } catch (e) {} }
    }
    if (field.path === "language" && O.ensureTranslations) {
      O.ensureTranslations().then(function () { O.applyTranslations && O.applyTranslations(G.document); });
    }
  }

  function triggerAction(act, rerenderFn) {
    var O = G.OSROnigiri;
    var A = G.OSRAddons;
    if (!O || !act) return;
    var parts = act.split(":");
    if (parts[0] === "open") {
      var map = {
        nook: "openNook",
        store: "openStore",
        communications: "openCommunications",
        hexagon: "openHexagon",
        onigimon: "openOnigimon",
        hashi: "openHashiNotes",
        hashi_gallery: "openHashiGallery",
        prep: "openPrepStation",
        kitchen: "openKitchen",
        birthday: "openBirthday",
        guide: "openGuide"
      };
      if (parts[1] === "bento" && O.openBentoGame) {
        O.openBentoGame(parts[2] || "516325516");
        return;
      }
      var fn = map[parts[1]];
      if (fn && O[fn]) O[fn]();
      return;
    }
    if (parts[0] === "pomo") {
      if (parts[1] === "test") {
        var tone = O.getConfig().pomodoro.end_sound || "soft_bell";
        O.pomodoro.playTone(tone, O.getConfig().pomodoro.volume);
        O.notify({ title: "Pomodoro Chime", body: "Playing " + tone, emoji: "⏱️", badge: "Tone" });
      } else if (parts[1] === "start") {
        O.pomodoro.start("work");
        O.notify({ title: "Pomodoro Started", body: O.getConfig().pomodoro.work_minutes + " min focus session running.", emoji: "🍅", badge: "Focus" });
      }
      return;
    }
    if (parts[0] === "notif" && parts[1] === "test") {
      O.notify({ title: "Reviewer Toast Preview", body: "Notifications appear cleanly at this anchor.", emoji: "🍙", badge: "Preview" });
      return;
    }
    if (parts[0] === "mochi" && parts[1] === "test") {
      O.mochi.triggerMessage(false);
      return;
    }
    if ((parts[0] === "hex" || parts[0] === "nook") && !O.nook) { if (O.pack) O.pack.offer(); return; }
    if (parts[0] === "hex" && parts[1] === "keys") {
      var hx = O.hexagon.getState();
      if (hx.keys_of_the_island) {
        O.notify({ title: "Keys Already Unlocked", body: "Earning +" + O.hexagon.coinRate() + " Hexagon Coins per review.", emoji: "🔑", badge: "Unlocked" });
      } else {
        var r = O.hexagon.buyKeys();
        if (r && r.ok) {
          O.notify({ title: "Keys of the Island Unlocked!", body: "You now earn 1.5 Hexagon Coins per review and can rename your island.", emoji: "🔑", badge: "Unlocked" });
          rerenderFn && rerenderFn();
        } else {
          O.notify({ title: "Need More Hexagon Coins", body: (hx.hex_coins || 0) + " / " + O.hexagon.KEYS_COST + " Hexagon Coins.", emoji: "⬡", badge: "Hexagon" });
        }
      }
      return;
    }
    if (parts[0] === "nook") {
      if (parts[1] === "reset_progress") O.nook.resetProgress();
      else if (parts[1] === "reset_coins") O.nook.resetCoins();
      rerenderFn && rerenderFn();
      return;
    }
    if (parts[0] === "addon" && A) {
      var aid = parts[2];
      if (parts[1] === "bridge") {
        A.importFromBridge(aid).then(function () {
          O.notify({ title: "Add-on Imported", body: "Installed via local Anki Bridge.", emoji: "🧩", badge: "Ready" });
          rerenderFn && rerenderFn();
        }, function (e) {
          O.notify({ title: "Bridge Import Failed", body: (e && e.message) || "Start Anki or connect Neurogenesis Bridge.", emoji: "⚠️", badge: "Notice" });
        });
      } else if (parts[1] === "starter") {
        A.installStarterPack(aid, parts[3] || 25).then(function () {
          O.notify({ title: "Starter Pack Installed", body: "Compatible add-on unlocked inside Socrates.", emoji: "✨", badge: "Installed" });
          rerenderFn && rerenderFn();
        });
      } else if (parts[1] === "remove") {
        A.uninstall(aid).then(function () {
          O.notify({ title: "Add-on Removed", body: "Game add-on uninstalled.", emoji: "🗑️", badge: "Removed" });
          rerenderFn && rerenderFn();
        });
      }
    }
  }

  function mount(container, opts) {
    opts = opts || {};
    var doc = container.ownerDocument;
    var O = G.OSROnigiri;
    var S = G.OSROnigiriSettingsSchema;
    var A = G.OSRAddons;
    if (!O || !S) return null;

    var cfg = O.getConfig();
    // Game pages only once the optional games pack is on.
    var packOn = !!(O.pack && O.pack.on());
    var pages = S.buildPages().filter(function (p) { return !p.needsPack || packOn; });
    pages.forEach(function (p) {
      (p.sections || []).forEach(function (sec) { if (sec.fields) sec.fields = sec.fields.filter(function (f) { return !f.needsPack || packOn; }); });
    });
    var pageMap = {};
    pages.forEach(function (p) { pageMap[p.id] = p; });

    var currentPage = (opts.initialPage && pageMap[opts.initialPage]) ? opts.initialPage : (cfg.activeTab && pageMap[cfg.activeTab] ? cfg.activeTab : "profile");
    var activeSubtab = {};
    var searchQuery = "";
    var collapsed = false;
    var complexity = cfg.settingsComplexity === "advanced" ? "advanced" : "simple";

    var legacyBundles = opts.legacyBundles || {};
    container.innerHTML = "";

    var stash = el(doc, "div", "osw-legacy-stash");
    stash.hidden = true;
    Object.keys(legacyBundles).forEach(function (bk) {
      var wrap = el(doc, "div", "osw-socrates-bundle");
      wrap.dataset.bundle = bk;
      (legacyBundles[bk] || []).forEach(function (n) { if (n) wrap.appendChild(n); });
      legacyBundles[bk] = [wrap];
      stash.appendChild(wrap);
    });
    container.appendChild(stash);

    var host = el(doc, "div", "osw-host");
    host.dataset.settingsComplexity = complexity;
    container.appendChild(host);

    var shell = el(doc, "div", "osw-shell");
    host.appendChild(shell);

    // ── Rail ──
    var rail = el(doc, "aside", "osw-rail osw-panel");
    shell.appendChild(rail);

    var railTop = el(doc, "div", "osw-rail-top");
    var backBtn = el(doc, "button", "osw-icon-btn osw-back-btn");
    backBtn.type = "button";
    backBtn.title = "Back to decks";
    backBtn.setAttribute("aria-label", "Back to decks");
    backBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
    backBtn.onclick = function () {
      var hw = G.OSRHostWin || G.parent || G;
      if (hw.OSR && typeof hw.OSR.go === "function") hw.OSR.go("home");
    };
    railTop.appendChild(backBtn);

    var collapseBtn = el(doc, "button", "osw-icon-btn osw-rail-toggle");
    collapseBtn.type = "button";
    collapseBtn.title = "Collapse sidebar";
    collapseBtn.innerHTML = SVG_ICONS.collapse;
    collapseBtn.onclick = function () {
      collapsed = !collapsed;
      shell.classList.toggle("is-collapsed", collapsed);
    };
    railTop.appendChild(collapseBtn);

    var searchBox = el(doc, "label", "osw-search");
    var searchIcon = el(doc, "span", "osw-search-icon");
    searchIcon.innerHTML = SVG_ICONS.search;
    var searchInput = el(doc, "input");
    searchInput.type = "search";
    searchInput.placeholder = "Search settings…";
    searchInput.setAttribute("aria-label", "Search Onigiri settings");
    searchBox.appendChild(searchIcon);
    searchBox.appendChild(searchInput);
    railTop.appendChild(searchBox);
    rail.appendChild(railTop);

    var compWrap = el(doc, "div", "osw-complexity");
    ["simple", "advanced"].forEach(function (mode) {
      var b = el(doc, "button", mode === complexity ? "is-active" : "", mode === "simple" ? "Simple" : "Advanced");
      b.type = "button";
      b.dataset.complexity = mode;
      b.onclick = function () {
        complexity = mode;
        cfg.settingsComplexity = mode;
        host.dataset.settingsComplexity = mode;
        O.save();
        [].slice.call(compWrap.querySelectorAll("button")).forEach(function (x) {
          x.classList.toggle("is-active", x.dataset.complexity === mode);
        });
      };
      compWrap.appendChild(b);
    });
    rail.appendChild(compWrap);

    var navEl = el(doc, "nav", "osw-nav");
    const picker = el(doc, "select", "osw-picker");
    picker.setAttribute("aria-label", "Settings category");
    rail.appendChild(picker);
    picker.onchange = () => { searchQuery = searchInput.value = ""; selectPage(picker.value); };
    rail.appendChild(navEl);

    var navBtns = {};
    const priority = ["socrates", "general", "study", "menu"];
    const order = id => priority.includes(id) ? priority.indexOf(id) : 10;
    S.GROUPS.slice().sort((a,b) => order(a.id)-order(b.id)).forEach(function (grp) {
      var grpPages = pages.filter(function (p) { return p.group === grp.id; });
      if (!grpPages.length) return;
      var grpLbl = el(doc, "div", "osw-nav-group-label", O.tr ? O.tr(grp.id, grp.label) : grp.label);
      grpLbl.setAttribute("data-oni-tr", grp.id);
      grpLbl.setAttribute("data-oni-tr-fallback", grp.label);
      navEl.appendChild(grpLbl);
      grpPages.forEach(function (p) {
        var btn = el(doc, "button", "osw-nav-item");
        btn.type = "button";
        const opt = el(doc,"option","",O.tr(p.id,p.title));
        opt.value=p.id; opt.dataset.oniTr=p.id; opt.dataset.oniTrFallback=p.title; picker.appendChild(opt);
        btn.dataset.oswPage = p.id;
        if (p.dataGroup) btn.dataset.group = p.dataGroup;
        var ic = el(doc, "span", "osw-nav-icon");
        ic.innerHTML = SVG_ICONS[p.icon] || SVG_ICONS.sliders;
        btn.appendChild(ic);
        var navLbl = el(doc, "span", "osw-nav-label", O.tr ? O.tr(p.id, p.title) : p.title);
        navLbl.setAttribute("data-oni-tr", p.id);
        navLbl.setAttribute("data-oni-tr-fallback", p.title);
        btn.appendChild(navLbl);
        btn.onclick = function () {
          searchQuery = "";
          searchInput.value = "";
          selectPage(p.id);
        };
        navEl.appendChild(btn);
        navBtns[p.id] = btn;
      });
    });

    var railBottom = el(doc, "div", "osw-rail-bottom");
    var commsBtn = el(doc, "button", "osw-rail-action");
    commsBtn.type = "button";
    commsBtn.innerHTML = SVG_ICONS.message + '<span class="osw-rail-action-label">Mail &amp; Rewards</span>';
    commsBtn.onclick = function () { O.openCommunications(); };
    railBottom.appendChild(commsBtn);
    rail.appendChild(railBottom);

    // ── Main ──
    var main = el(doc, "section", "osw-main osw-panel");
    shell.appendChild(main);

    var head = el(doc, "header", "osw-page-head");
    var headRow = el(doc, "div", "osw-page-head-row");
    var titleEl = el(doc, "h1");
    var subtabsEl = el(doc, "div", "osw-subtabs");
    var autosaveEl = el(doc, "span", "osw-autosave", "Auto-saved");
    headRow.appendChild(titleEl);
    headRow.appendChild(subtabsEl);
    headRow.appendChild(autosaveEl);
    var descEl = el(doc, "p", "osw-page-desc");
    head.appendChild(headRow);
    head.appendChild(descEl);
    main.appendChild(head);

    var scrollEl = el(doc, "div", "osw-page-scroll");
    var pageEl = el(doc, "div", "osw-page");
    scrollEl.appendChild(pageEl);
    main.appendChild(scrollEl);

    var saveFlashTimer = null;
    function flashSaved() {
      clearTimeout(saveFlashTimer);
      const store = G.OSRStore;
      if (store && store.pending && store.pending()) {
        autosaveEl.textContent = "Saving…";
        saveFlashTimer = setTimeout(flashSaved, 120);
        return;
      }
      if (store && (store.S.localOk === false || store.S.error)) {
        autosaveEl.textContent = "Save failed";
        return;
      }
      autosaveEl.textContent = "Saved";
      autosaveEl.classList.add("is-saved");
      clearTimeout(saveFlashTimer);
      saveFlashTimer = setTimeout(function () {
        autosaveEl.textContent = "Auto-saved";
        autosaveEl.classList.remove("is-saved");
      }, 1100);
    }

    function returnAllBundlesToStash() {
      Object.keys(legacyBundles).forEach(function (bk) {
        (legacyBundles[bk] || []).forEach(function (node) {
          if (node && node.parentNode !== stash) stash.appendChild(node);
        });
      });
    }

    function renderSwitch(val, onToggle) {
      var btn = el(doc, "button", "osw-switch-btn");
      btn.type = "button";
      btn.setAttribute("role", "switch");
      btn.setAttribute("aria-checked", String(!!val));
      var sw = el(doc, "span", "osw-switch" + (val ? " is-on" : ""));
      btn.appendChild(sw);
      // Name the switch after the row or card it sits in, once it is placed.
      setTimeout(function () {
        if (btn.getAttribute("aria-label")) return;
        var host = btn.closest(".osw-row, .osw-modecard, .osw-gamecard, [class*=\"card\"]");
        var lab = host && host.querySelector(".osw-row-label, .osw-modecard-label, .osw-gamecard-title, strong, b, h3, h4");
        var t = lab && lab.textContent.trim();
        if (t) btn.setAttribute("aria-label", t);
      }, 0);
      btn.onclick = function () {
        var next = btn.getAttribute("aria-checked") !== "true";
        btn.setAttribute("aria-checked", String(next));
        sw.classList.toggle("is-on", next);
        onToggle(next);
        flashSaved();
      };
      return btn;
    }

    // Settings > Games: download, turn on/off or remove the optional games pack.
    function gamesPackCard(doc) {
      var P = O.pack;
      var wrap = el(doc, "div", "osw-fields osw-games-pack");
      if (!P) return wrap;
      var mb = Math.max(1, Math.round((P.size() || 0) / 1048576));
      var row = el(doc, "div", "osw-row");
      var txt = el(doc, "div", "osw-row-text");
      txt.appendChild(el(doc, "div", "osw-row-label", "Games pack"));
      var status = P.on() ? (P.stale() ? "On. A newer version is available." : "On. Downloaded to this device.")
        : P.installed() ? "Off. Still downloaded to this device."
        : "Off. Nook Level, Hexagon Land, Onigimon, Onigiri Kitchen, Bento games and the Taiyaki store are a separate " + (P.size() ? "download of about " + mb + " MB" : "download") + ", so Neurogenesis opens quickly without them.";
      var desc = el(doc, "div", "osw-row-desc", status);
      desc.setAttribute("role", "status");
      txt.appendChild(desc);
      var bar = el(doc, "div", "osw-pack-bar");
      bar.hidden = true;
      var fill = el(doc, "i");
      bar.appendChild(fill);
      txt.appendChild(bar);
      row.appendChild(txt);
      var btns = el(doc, "div", "osw-pack-btns");
      row.appendChild(btns);
      wrap.appendChild(row);
      function reopen() { O.openSettingsPage("gamification", "select_games"); }
      function busy(on) { [].slice.call(btns.querySelectorAll("button")).forEach(function (b) { b.disabled = on; }); }
      function run(work, doneMsg) {
        busy(true);
        bar.hidden = false; fill.style.width = "4%";
        desc.textContent = "Downloading the games pack…";
        work(function (f) { fill.style.width = Math.round(Math.max(.04, f) * 100) + "%"; }).then(function () {
          O.notify({ title: doneMsg, body: "", emoji: "🎮", badge: "Games" });
          reopen();
        }, function (err) {
          busy(false);
          bar.hidden = true;
          desc.textContent = (err && err.message) || "The games pack couldn't be downloaded.";
        });
      }
      function btn(label, cls, fn) {
        var b = el(doc, "button", "osw-action-btn " + (cls || "is-neutral"), label);
        b.type = "button";
        b.onclick = fn;
        btns.appendChild(b);
        return b;
      }
      if (!P.on()) btn(P.installed() ? "Turn on" : "Download and turn on", "is-primary", function () { run(P.enable, "Games are on"); });
      else {
        if (P.stale()) btn("Update", "is-neutral", function () { run(P.download, "Games pack updated"); });
        btn("Turn off", "is-neutral", function () { P.disable(); reopen(); });
      }
      if (P.installed()) btn("Remove from this device", "is-danger", function () { busy(true); P.remove().then(reopen); });
      // Offline route: the .osrpack file from the release page.
      var file = el(doc, "input");
      file.type = "file"; file.accept = ".osrpack"; file.hidden = true;
      file.onchange = function () {
        var f = file.files && file.files[0];
        if (f) run(function () { return P.importFile(f); }, "Games are on");
      };
      wrap.appendChild(file);
      if (!P.on()) btn("Import pack file…", "is-neutral", function () { file.click(); });
      return wrap;
    }

    function renderField(field, pageId) {
      var val = field.path ? getFieldVal(field) : undefined;
      if (field.type === "toggle") {
        var row = el(doc, "div", "osw-row");
        if (field.advanced) row.dataset.advancedSetting = "true";
        var txt = el(doc, "div", "osw-row-text");
        txt.appendChild(el(doc, "div", "osw-row-label", field.label));
        if (field.desc) txt.appendChild(el(doc, "div", "osw-row-desc", field.desc));
        row.appendChild(txt);
        var ctl = el(doc, "div", "osw-row-control");
        ctl.appendChild(renderSwitch(!!val, function (nv) { setFieldVal(field, nv); }));
        row.appendChild(ctl);
        return row;
      }
      if (field.type === "text" || field.type === "number") {
        var rowT = el(doc, "div", "osw-row" + (field.type === "text" ? " osw-row-field" : ""));
        if (field.advanced) rowT.dataset.advancedSetting = "true";
        var txtT = el(doc, "div", "osw-row-text");
        txtT.appendChild(el(doc, "div", "osw-row-label", field.label));
        if (field.desc) txtT.appendChild(el(doc, "div", "osw-row-desc", field.desc));
        rowT.appendChild(txtT);
        var ctlT = el(doc, "div", "osw-row-control");
        var inp = el(doc, "input", "osw-input" + (field.type === "number" ? " is-num" : " is-wide"));
        inp.type = field.type === "number" ? "number" : "text";
        if (field.min != null) inp.min = field.min;
        if (field.max != null) inp.max = field.max;
        if (field.placeholder) inp.placeholder = field.placeholder;
        inp.value = val == null ? "" : String(val);
        inp.onchange = function () {
          var v = field.type === "number" ? Math.max(field.min || 0, Math.min(field.max || 99999, Number(inp.value) || 0)) : inp.value;
          setFieldVal(field, v);
          flashSaved();
        };
        ctlT.appendChild(inp);
        rowT.appendChild(ctlT);
        return rowT;
      }
      if (field.type === "select") {
        var rowS = el(doc, "div", "osw-row");
        if (field.advanced) rowS.dataset.advancedSetting = "true";
        var txtS = el(doc, "div", "osw-row-text");
        txtS.appendChild(el(doc, "div", "osw-row-label", field.label));
        rowS.appendChild(txtS);
        var ctlS = el(doc, "div", "osw-row-control");
        var sel = el(doc, "select", "osw-select");
        (field.options || []).forEach(function (opt) {
          var o = el(doc, "option", "", opt[1]);
          o.value = opt[0];
          if (String(val) === String(opt[0])) o.selected = true;
          sel.appendChild(o);
        });
        sel.onchange = function () { setFieldVal(field, sel.value); flashSaved(); };
        ctlS.appendChild(sel);
        rowS.appendChild(ctlS);
        return rowS;
      }
      if (field.type === "segmented") {
        var rowSg = el(doc, "div", "osw-row osw-row-seg");
        if (field.advanced) rowSg.dataset.advancedSetting = "true";
        var txtSg = el(doc, "div", "osw-row-text");
        txtSg.appendChild(el(doc, "div", "osw-row-label", field.label));
        rowSg.appendChild(txtSg);
        var seg = el(doc, "div", "osw-seg");
        (field.options || []).forEach(function (opt) {
          var b = el(doc, "button", String(val) === String(opt[0]) ? "is-active" : "", opt[1]);
          b.type = "button";
          b.onclick = function () {
            setFieldVal(field, opt[0]);
            [].slice.call(seg.querySelectorAll("button")).forEach(function (x) { x.classList.toggle("is-active", x === b); });
            flashSaved();
          };
          seg.appendChild(b);
        });
        rowSg.appendChild(seg);
        return rowSg;
      }
      if (field.type === "slider") {
        var cardSl = el(doc, "div", "osw-slider-card");
        if (field.advanced) cardSl.dataset.advancedSetting = "true";
        var scale = field.scale || 1;
        var dispVal = Math.round((Number(val != null ? val : field.min) / scale));
        var hdr = el(doc, "div", "osw-slider-header");
        hdr.appendChild(el(doc, "span", "osw-slider-title", field.label));
        var valEl = el(doc, "span", "osw-slider-value", dispVal + (field.unit || ""));
        hdr.appendChild(valEl);
        cardSl.appendChild(hdr);
        var trk = el(doc, "div", "osw-slider-track");
        var fill = el(doc, "div", "osw-slider-fill");
        var rng = el(doc, "input", "osw-slider-range");
        rng.type = "range";
        rng.min = field.min;
        rng.max = field.max;
        rng.step = field.step || 1;
        rng.value = dispVal;
        function syncFill(v) {
          var pct = ((v - field.min) / Math.max(1, field.max - field.min)) * 100;
          fill.style.width = Math.max(4, Math.min(100, pct)) + "%";
          valEl.textContent = v + (field.unit || "");
        }
        syncFill(dispVal);
        rng.oninput = function () { syncFill(Number(rng.value)); };
        rng.onchange = function () {
          setFieldVal(field, scale === 1 ? Number(rng.value) : Number((Number(rng.value) * scale).toFixed(2)));
          flashSaved();
        };
        trk.appendChild(fill);
        trk.appendChild(rng);
        cardSl.appendChild(trk);
        return cardSl;
      }
      if (field.type === "action") {
        var rowA = el(doc, "div", "osw-row");
        if (field.advanced) rowA.dataset.advancedSetting = "true";
        var txtA = el(doc, "div", "osw-row-text");
        txtA.appendChild(el(doc, "div", "osw-row-label", field.label));
        if (field.desc) txtA.appendChild(el(doc, "div", "osw-row-desc", field.desc));
        rowA.appendChild(txtA);
        var btnA = el(doc, "button", "osw-action-btn" + (field.danger ? " is-danger" : " is-neutral"), field.buttonText);
        btnA.type = "button";
        btnA.onclick = function () { triggerAction(field.action, function () { selectPage(pageId); }); };
        rowA.appendChild(btnA);
        return rowA;
      }
      if (field.type === "game_hero") {
        var hero = el(doc, "div", "osw-row is-hero osw-game-hero");
        var mark = el(doc, "div", "osw-game-hero-mark");
        var im = el(doc, "img");
        im.src = assetUrl(field.thumb);
        im.alt = "";
        // The single-file build leaves game art out; show the empty tile, not the alt text.
        im.onerror = function () { im.remove(); };
        mark.appendChild(im);
        hero.appendChild(mark);
        var ht = el(doc, "div", "osw-row-text");
        ht.appendChild(el(doc, "div", "osw-row-label", field.title));
        ht.appendChild(el(doc, "div", "osw-row-desc", field.desc));
        hero.appendChild(ht);
        var hc = el(doc, "div", "osw-row-control");
        if (field.action && field.actionText) {
          var ob = el(doc, "button", "osw-btn is-neutral", field.actionText);
          ob.type = "button";
          ob.onclick = function () { triggerAction(field.action, function () { selectPage(pageId); }); };
          hc.appendChild(ob);
        }
        hc.appendChild(renderSwitch(!!val, function (nv) { setFieldVal(field, nv); }));
        hero.appendChild(hc);
        return hero;
      }
      if (field.type === "immersion_ladder") {
        var wrap = el(doc, "div", "osw-ladder");
        var curStep = cfg.maxHide ? "zen" : cfg.flowMode ? "flow" : cfg.hideNativeHeaderAndBottomBar === false ? "off" : "focus";
        var activeIdx = Math.max(0, field.steps.findIndex(function (x) { return x.id === curStep; }));
        var activeObj = field.steps[activeIdx] || field.steps[0];
        if (curStep === "off") wrap.classList.add("is-off");

        var headTop = el(doc, "div", "osw-ladder-head-top");
        var headText = el(doc, "div", "osw-ladder-head-text");
        headText.appendChild(el(doc, "div", "osw-ladder-eyebrow", "IMMERSION"));
        var stateTitle = el(doc, "div", "osw-ladder-state", activeObj.label);
        var stateCap = el(doc, "div", "osw-ladder-caption", activeObj.subtitle || activeObj.caption);
        headText.appendChild(stateTitle);
        headText.appendChild(stateCap);
        headTop.appendChild(headText);

        var notesUl = el(doc, "ul", "osw-ladder-notes");
        (activeObj.notes || []).forEach(function (n) {
          notesUl.appendChild(el(doc, "li", "", n));
        });
        headTop.appendChild(notesUl);
        wrap.appendChild(headTop);

        // Capsule horizontal ladder slider matching Onigiri WebUI Modes screenshot
        var slCard = el(doc, "div", "osw-ladder-capsule");
        var marks = el(doc, "div", "osw-ladder-marks");
        field.steps.forEach(function (st, idx) {
          var tick = el(doc, "button", "osw-ladder-tick" + (idx === activeIdx ? " is-active" : ""));
          tick.type = "button";
          tick.title = st.label;
          tick.setAttribute("aria-label", st.label);
          tick.onclick = function () {
            cfg.maxHide = st.id === "zen";
            cfg.flowMode = st.id === "flow" || st.id === "zen";
            cfg.hideNativeHeaderAndBottomBar = st.id !== "off";
            O.save();
            O.applyChrome && O.applyChrome(G);
            flashSaved();
            selectPage(pageId);
          };
          marks.appendChild(tick);
        });
        var thumbPct = (activeIdx / Math.max(1, field.steps.length - 1)) * 100;
        var fillBar = el(doc, "div", "osw-ladder-cap-fill");
        fillBar.style.width = Math.max(8, thumbPct) + "%";
        var thumb = el(doc, "div", "osw-ladder-cap-thumb");
        thumb.style.left = "calc(" + thumbPct + "% - 4px)";
        slCard.appendChild(fillBar);
        slCard.appendChild(marks);
        slCard.appendChild(thumb);
        wrap.appendChild(slCard);
        return wrap;
      }
      if (field.type === "mode_card") {
        var onVal = !!val;
        var mc = el(doc, "div", "osw-modecard" + (onVal ? " is-on" : ""));
        var badge = el(doc, "div", "osw-modecard-ico", field.icon === "cup" ? "☕" : "▭");
        mc.appendChild(badge);
        var txtM = el(doc, "div", "osw-modecard-body");
        txtM.appendChild(el(doc, "div", "osw-row-label", field.label));
        if (field.desc) txtM.appendChild(el(doc, "div", "osw-row-desc", field.desc));
        if (field.notes && field.notes.length) {
          var ul = el(doc, "ul", "osw-modecard-notes");
          field.notes.forEach(function (nt) { ul.appendChild(el(doc, "li", "", nt)); });
          txtM.appendChild(ul);
        }
        mc.appendChild(txtM);
        mc.appendChild(renderSwitch(onVal, function (nv) {
          setFieldVal(field, nv);
          mc.classList.toggle("is-on", !!nv);
        }));
        return mc;
      }
      if (field.type === "color") {
        var rowC = el(doc, "div", "osw-row");
        if (field.advanced) rowC.dataset.advancedSetting = "true";
        var txtC = el(doc, "div", "osw-row-text");
        txtC.appendChild(el(doc, "div", "osw-row-label", field.label));
        if (field.desc) txtC.appendChild(el(doc, "div", "osw-row-desc", field.desc));
        rowC.appendChild(txtC);
        var ctlC = el(doc, "div", "osw-row-control");
        var cp = el(doc, "input", "osw-color");
        cp.type = "color";
        cp.setAttribute("aria-label", field.label || "Colour");
        cp.value = /^#[0-9a-f]{6}$/i.test(val || "") ? val : "#2386d8";
        cp.oninput = function () { setFieldVal(field, cp.value); flashSaved(); };
        var clr = el(doc, "button", "osw-btn is-neutral", "Reset");
        clr.type = "button";
        clr.onclick = function () { setFieldVal(field, ""); flashSaved(); selectPage(pageId); };
        ctlC.appendChild(cp);
        ctlC.appendChild(clr);
        rowC.appendChild(ctlC);
        return rowC;
      }
      if (field.type === "profile_preview") {
        var ppWrap = el(doc, "div", "osw-pcard");
        // The preview starts in the app's own light/dark mode; the moon button flips it.
        var appDark = (function () { var t = doc.documentElement.dataset.rfTheme; var w = doc.defaultView || window; return t ? t === "dark" : !!(w.matchMedia && w.matchMedia("(prefers-color-scheme: dark)").matches); })();
        var previewDark = cfg._previewDark === undefined ? appDark : !!cfg._previewDark;
        function drawPreview() {
          ppWrap.innerHTML = "";
          var top = el(doc, "div", "osw-pcard-top");
          top.appendChild(el(doc, "div", "osw-pcard-title", "Preview"));

          var rCtl = el(doc, "div", "osw-pcard-controls");
          var dynLbl = el(doc, "label", "osw-pcard-dyn", "DYNAMIC MODE");
          dynLbl.appendChild(renderSwitch(cfg.profileDynamicMode !== false, function (nv) {
            cfg.profileDynamicMode = !!nv; O.save(); drawPreview();
          }));
          rCtl.appendChild(dynLbl);

          var styLbl = el(doc, "span", "osw-pcard-lbl", "PROFILE STYLE");
          rCtl.appendChild(styLbl);
          var segP = el(doc, "div", "osw-seg");
          [["bar", "Bar"], ["ring", "Ring"], ["minimal", "Minimal"]].forEach(function (pair) {
            var b = el(doc, "button", (cfg.profileStyle || "ring") === pair[0] ? "is-active" : "", pair[1]);
            b.type = "button";
            b.onclick = function () { cfg.profileStyle = pair[0]; O.save(); flashSaved(); drawPreview(); };
            segP.appendChild(b);
          });
          rCtl.appendChild(segP);

          var moonBtn = el(doc, "button", "osw-btn is-neutral", previewDark ? "☀️" : "🌙");
          moonBtn.type = "button"; moonBtn.title = "Toggle preview Light/Dark";
          moonBtn.onclick = function () { cfg._previewDark = !previewDark; previewDark = cfg._previewDark; drawPreview(); };
          rCtl.appendChild(moonBtn);

          var rstBtn = el(doc, "button", "osw-btn is-neutral", "Reset");
          rstBtn.type = "button";
          rstBtn.onclick = function () {
            cfg.profileStyle = "ring"; cfg.profilePictureMode = "image"; cfg.profilePictureContentType = "image";
            cfg.profilePictureDataLight = ""; cfg.profilePictureDataDark = ""; cfg.profilePictureFileName = "";
            cfg.profileRingColorLight = "#0077c8"; cfg.profileRingColorDark = "#38bdf8";
            O.save(); selectPage(pageId);
          };
          rCtl.appendChild(rstBtn);
          top.appendChild(rCtl);
          ppWrap.appendChild(top);

          var stage = el(doc, "div", "osw-pcard-stage" + (previewDark ? " is-dark" : " is-light"));
          var nookP = O.nook && O.pack && O.pack.on() ? O.nook.getProgress() : { level: 1, pct: 0 };
          var sty = cfg.profileStyle || "ring";
          var pm = cfg.profilePictureMode || "image";
          var ct = cfg.profilePictureContentType || "image";
          var picData = previewDark ? (cfg.profilePictureDataDark || cfg.profilePictureDataLight) : (cfg.profilePictureDataLight || cfg.profilePictureDataDark);
          var picBg = pm === "accent" ? "var(--rf-settings-accent,#0ea5e9)" : pm === "color" ? (previewDark ? (cfg.profilePictureColorDark || "#475569") : (cfg.profilePictureColorLight || "#cbd5e1")) : (picData ? "transparent" : "#9ca3af");
          var ringCol = previewDark ? (cfg.profileRingColorDark || "#38bdf8") : (cfg.profileRingColorLight || "#0077c8");
          var av = el(doc, "div", "osw-pcard-av" + (sty === "ring" ? " has-ring" : ""));
          av.style.background = picBg;
          if (sty === "ring") av.style.boxShadow = "0 0 0 3px " + ringCol;
          if (pm === "image" && ct === "image" && picData) {
            var im = el(doc, "img"); im.src = picData; im.alt = "";
            av.appendChild(im);
          } else if (ct === "letter") {
            av.textContent = ((cfg.profilePictureLetter || cfg.userName || "U")[0]).toUpperCase();
          } else if (ct === "icon") {
            av.textContent = "🍙";
          }
          var meta = el(doc, "div", "osw-pcard-meta");
          meta.appendChild(el(doc, "div", "osw-pcard-name", (cfg.userName && cfg.userName !== "USER" ? cfg.userName : "Your profile")));
          meta.appendChild(el(doc, "div", "osw-pcard-sub", (doc.querySelector(".osr-prof-t span") || {}).textContent || ("Level " + nookP.level)));
          if (sty === "bar") {
            var bar = el(doc, "div", "osw-pcard-bar");
            var fillB = el(doc, "i"); fillB.style.width = Math.max(12, nookP.pct) + "%"; fillB.style.background = ringCol;
            bar.appendChild(fillB);
            meta.appendChild(bar);
          }
          stage.appendChild(av);
          stage.appendChild(meta);
          ppWrap.appendChild(stage);
        }
        drawPreview();
        return ppWrap;
      }
      if (field.type === "profile_pic_picker") {
        var pk = el(doc, "div", "osw-picdrop");
        var lblP = el(doc, "div", "osw-row-label", field.label || "Profile Picture");
        var rowP = el(doc, "div", "osw-picdrop-box");
        var fileInpP = el(doc, "input"); fileInpP.type = "file"; fileInpP.accept = "image/*"; fileInpP.style.display = "none";
        fileInpP.onchange = function () {
          var f = fileInpP.files && fileInpP.files[0]; if (!f) return;
          var rdr = new FileReader();
          rdr.onload = function () {
            cfg.profilePictureFileName = f.name;
            cfg.profilePictureDataLight = String(rdr.result || "");
            cfg.profilePictureMode = "image";
            cfg.profilePictureContentType = "image";
            if (O.gallery) O.gallery.add("profile", f.name, cfg.profilePictureDataLight);
            O.save(); flashSaved(); selectPage(pageId, "picture");
          };
          rdr.readAsDataURL(f);
        };
        var chooseBtn = el(doc, "button", "osw-picdrop-btn"); chooseBtn.type = "button";
        chooseBtn.innerHTML = '<span style="opacity:.75;">🖼</span> <span>' + (cfg.profilePictureFileName || "Click to choose profile image…") + '</span>';
        chooseBtn.onclick = function () { fileInpP.click(); };
        rowP.appendChild(fileInpP);
        rowP.appendChild(chooseBtn);
        if (cfg.profilePictureDataLight || cfg.profilePictureFileName) {
          var rmPic = el(doc, "button", "osw-btn is-neutral", "Clear");
          rmPic.type = "button";
          rmPic.onclick = function () {
            cfg.profilePictureDataLight = ""; cfg.profilePictureDataDark = ""; cfg.profilePictureFileName = "";
            O.save(); selectPage(pageId, "picture");
          };
          rowP.appendChild(rmPic);
        }
        pk.appendChild(lblP);
        pk.appendChild(rowP);
        return pk;
      }
      if (field.type === "theme_gallery") {
        var tg = el(doc, "div", "osw-tgal");
        var ytHead = el(doc, "div", "osw-tgal-head");
        var ytTxt = el(doc, "div");
        ytTxt.appendChild(el(doc, "div", "osw-section-title", "YOUR THEMES"));
        ytTxt.appendChild(el(doc, "div", "osw-row-desc", "Themes you've created or imported."));
        ytHead.appendChild(ytTxt);

        var ytActs = el(doc, "div", "osw-tgal-acts");
        var impInp = el(doc, "input"); impInp.type = "file"; impInp.accept = ".onigiri,.json,.zip"; impInp.style.display = "none";
        impInp.onchange = function () {
          var f = impInp.files && impInp.files[0]; if (!f) return;
          f.arrayBuffer().then(function (buf) {
            var res = O.themes.importOnigiriBytes(new Uint8Array(buf), f.name);
            if (!res.ok) O.notify({ title: "Theme Import Error", body: res.error, emoji: "⚠️" });
            else { O.notify({ title: "Theme Imported", body: "Applied " + res.theme.name, emoji: "🎨" }); selectPage(pageId); }
          });
        };
        var impB = el(doc, "button", "osw-btn is-neutral", "Import Theme"); impB.type = "button"; impB.onclick = function () { impInp.click(); };
        var expB = el(doc, "button", "osw-btn is-neutral", "Export Current Theme"); expB.type = "button";
        expB.onclick = function () {
          O.themes.exportOnigiriFile(cfg.activeThemeName || "My Onigiri Theme");
          O.notify({ title: "Theme Exported", body: "Downloaded .onigiri theme bundle.", emoji: "📦" });
        };
        var rstB = el(doc, "button", "osw-btn is-neutral", "Reset Theme to Default"); rstB.type = "button";
        rstB.onclick = function () { O.themes.resetTheme(); O.notify({ title: "Theme Reset", body: "Restored default Neurogenesis colors.", emoji: "🍙" }); selectPage(pageId); };
        ytActs.appendChild(impInp); ytActs.appendChild(impB); ytActs.appendChild(expB); ytActs.appendChild(rstB);
        ytHead.appendChild(ytActs);
        tg.appendChild(ytHead);

        var userList = O.themes ? O.themes.listUser() : [];
        if (!userList.length) {
          var emp = el(doc, "div", "osw-tgal-empty");
          emp.innerHTML = '<div style="font-weight:600;margin-bottom:3px;">No custom themes have been imported yet.</div><div style="font-size:12px;opacity:.68;">Import a .onigiri file, or export your current setup to start one.</div>';
          tg.appendChild(emp);
        } else {
          var uGrid = el(doc, "div", "osw-tgal-grid");
          userList.forEach(function (ut) { uGrid.appendChild(renderWaveCard(ut, true)); });
          tg.appendChild(uGrid);
        }

        var offHead = el(doc, "div", "osw-tgal-offhead");
        offHead.appendChild(el(doc, "div", "osw-section-title", "OFFICIAL THEMES"));
        offHead.appendChild(el(doc, "div", "osw-row-desc", "Choose from 30 built-in Onigiri color palettes."));
        tg.appendChild(offHead);

        var offGrid = el(doc, "div", "osw-tgal-grid");
        offGrid.innerHTML = "<div style='opacity:.6;font-size:12px;'>Loading palettes…</div>";
        tg.appendChild(offGrid);

        function renderWaveCard(th, isUser) {
          var lt = th.light || {}, dk = th.dark || {};
          var bgL = lt["--bg"] || "#eef2f8";
          var acc = lt["--accent-color"] || dk["--accent-color"] || "#2563eb";
          var bgD = dk["--bg"] || "#171c2b";
          var isActive = cfg.activeThemeName === th.name;
          var card = el(doc, "button", "osw-tcard" + (isActive ? " is-active" : ""));
          card.type = "button";
          card.innerHTML =
            '<div class="osw-tcard-wave">' +
              '<svg viewBox="0 0 160 112" preserveAspectRatio="none" aria-hidden="true">' +
                '<rect width="160" height="112" fill="' + bgL + '"/>' +
                '<path d="M0 44 Q80 24 160 44 L160 112 L0 112 Z" fill="' + acc + '"/>' +
                '<path d="M0 78 Q80 58 160 78 L160 112 L0 112 Z" fill="' + bgD + '"/>' +
              '</svg>' +
            '</div>' +
            '<div class="osw-tcard-name">' + th.name + '</div>' +
            '<div class="osw-tcard-dots"><i style="background:' + bgL + ';border:1px solid rgba(127,127,127,.3)"></i><i style="background:' + acc + '"></i><span>Light · Dark</span></div>';
          card.onclick = function () {
            O.themes.applyTheme(th, th.name);
            flashSaved();
            selectPage(pageId);
          };
          return card;
        }

        O.themes.listOfficial().then(function (arr) {
          if (!offGrid.isConnected) return;
          offGrid.innerHTML = "";
          (arr || []).forEach(function (th) { offGrid.appendChild(renderWaveCard(th, false)); });
        });
        return tg;
      }
      if (field.type === "image_gallery") {
        var ig = el(doc, "div", "osw-fields");
        var folders = (O.gallery && O.gallery.FOLDERS) || [];
        var curFolder = cfg._galleryFolder || (folders[0] && folders[0][0]) || "profile";
        var fTabs = el(doc, "div", "osw-tabs-row");
        folders.forEach(function (pair) {
          var b = el(doc, "button", "osw-subtab" + (curFolder === pair[0] ? " is-active" : ""), pair[1]);
          b.type = "button";
          b.onclick = function () { cfg._galleryFolder = pair[0]; selectPage(pageId); };
          fTabs.appendChild(b);
        });
        ig.appendChild(fTabs);

        var upRow = el(doc, "div", "osw-row");
        upRow.appendChild(el(doc, "div", "osw-row-label", "Upload into " + ((folders.find(function (x) { return x[0] === curFolder; }) || ["", curFolder])[1])));
        var gInp = el(doc, "input"); gInp.type = "file"; gInp.accept = "image/*"; gInp.style.display = "none";
        gInp.onchange = function () {
          var f = gInp.files && gInp.files[0]; if (!f) return;
          var r = new FileReader();
          r.onload = function () {
            O.gallery.add(curFolder, f.name, String(r.result || ""));
            flashSaved();
            selectPage(pageId);
          };
          r.readAsDataURL(f);
        };
        var gUp = el(doc, "button", "osw-btn", "+ Upload Image"); gUp.type = "button"; gUp.onclick = function () { gInp.click(); };
        upRow.appendChild(gInp); upRow.appendChild(gUp);
        ig.appendChild(upRow);

        var listI = (O.gallery && O.gallery.list(curFolder)) || [];
        var gGrid = el(doc, "div", "osw-scenario-grid");
        if (!listI.length) {
          gGrid.appendChild(el(doc, "div", "osw-row-desc", "No images uploaded in this category yet."));
        } else {
          listI.forEach(function (item) {
            var card = el(doc, "div", "osw-scenario-item");
            var im = el(doc, "img"); im.src = item.dataUrl; im.alt = item.name;
            var cap = el(doc, "span", "", item.name);
            var delB = el(doc, "button", "osw-btn is-danger", "×");
            delB.type = "button";
            delB.style.cssText = "position:absolute;top:5px;right:5px;height:22px;padding:0 7px;font-size:12px;";
            delB.onclick = function (e) { e.stopPropagation(); O.gallery.remove(curFolder, item.id); selectPage(pageId); };
            card.onclick = function () {
              if (curFolder === "profile") {
                cfg.profilePictureDataLight = item.dataUrl;
                cfg.profilePictureFileName = item.name;
                cfg.profilePictureMode = "image";
              } else if (curFolder === "main_bg") {
                cfg.things_theme.background_image = item.dataUrl;
                if (G.OSR && typeof G.OSR.setImage === "function") G.OSR.setImage("wallpaper", item.dataUrl);
              } else if (curFolder === "sidebar_bg") {
                cfg.things_theme.sidebar_background_image = item.dataUrl;
              } else if (curFolder === "reviewer_bg") {
                cfg.things_theme.reviewer_background_image = item.dataUrl;
              } else if (curFolder === "profile_bg") {
                cfg.profileBgImage = item.dataUrl;
                cfg.profileBgMode = "image";
              }
              O.save(); O.applyChrome && O.applyChrome(G); flashSaved();
              O.notify({ title: "Image Applied", body: item.name, emoji: "🖼️" });
            };
            card.appendChild(im); card.appendChild(cap); card.appendChild(delB);
            gGrid.appendChild(card);
          });
        }
        ig.appendChild(gGrid);
        return ig;
      }
      if (field.type === "language_selector") {
        var lwrap = el(doc, "div", "osw-lang");
        var curLang = field.languages.filter(function (l) { return l.id === val; })[0] || field.languages[0];
        var lhero = el(doc, "div", "osw-lang-hero");
        var ltop = el(doc, "div", "osw-lang-hero-top");
        ltop.appendChild(el(doc, "div", "osw-lang-hero-flag", curLang.flag));
        var ltitles = el(doc, "div");
        ltitles.appendChild(el(doc, "div", "osw-lang-hero-greeting", curLang.greeting));
        ltitles.appendChild(el(doc, "div", "osw-lang-hero-name", curLang.nativeName + " (" + curLang.code + ")"));
        ltop.appendChild(ltitles);
        ltop.appendChild(el(doc, "span", "osw-lang-badge", "Active"));
        lhero.appendChild(ltop);
        var plist = el(doc, "div", "osw-lang-preview-list");
        curLang.pairs.forEach(function (pr) {
          var pair = el(doc, "div", "osw-lang-pair");
          pair.appendChild(el(doc, "span", "osw-lang-pair-from", pr[0]));
          pair.appendChild(el(doc, "span", "", "->"));
          pair.appendChild(el(doc, "span", "", pr[1]));
          plist.appendChild(pair);
        });
        lhero.appendChild(plist);
        lwrap.appendChild(lhero);
        var gridL = el(doc, "div", "osw-choice-grid");
        field.languages.forEach(function (l) {
          var cb = el(doc, "button", "osw-choice" + (l.id === curLang.id ? " is-selected" : ""));
          cb.type = "button";
          cb.appendChild(el(doc, "span", "osw-choice-emoji", l.flag));
          var ct = el(doc, "div", "osw-choice-text");
          ct.appendChild(el(doc, "div", "osw-choice-label", l.nativeName));
          ct.appendChild(el(doc, "div", "osw-choice-sub", l.sub));
          cb.appendChild(ct);
          cb.onclick = async function () {
            const data = await O.ensureTranslations(l.id);
            if(l.code !== "en" && !data?.translations?.[O.languageCode(l.id)]) {
              autosaveEl.textContent="Language unavailable · retry"; return;
            }
            setFieldVal(field, l.id);
            flashSaved();
            if (O.ensureTranslations) {
              O.ensureTranslations().then(function () {
                O.applyTranslations && O.applyTranslations(doc);
                selectPage(pageId);
              });
            } else {
              selectPage(pageId);
            }
          };
          gridL.appendChild(cb);
        });
        lwrap.appendChild(gridL);
        return lwrap;
      }
      if (field.type === "games_launcher") {
        var gg = el(doc, "div", "osw-gamegrid");
        var cards = [
          { needsPack: true, page: "nook_level", title: "Nook Level", desc: "Earn XP & Taiyaki Coins per review, complete Daily Specials, and shop at Mr. Taiyaki's Store.", thumb: "oni/assets/games/nook_folder/sushi/onigiri_stand.jpg", on: !!cfg.restaurant_level.enabled, wide: true },
          { needsPack: true, page: "onigimon", title: "Onigimon", desc: "Care for your Ankimon companion with berries, scenarios & live Reviewer HUD.", thumb: "oni/assets/pokesprite/items/ball-poke.png", on: !!cfg.onigimon.enabled },
          { needsPack: true, page: "hexagon_land", title: "Hexagon Land", desc: "Build and decorate an interactive hexagonal SVG island tile by tile.", thumb: "oni/assets/games/hexagon_land/onigiri_san.svg", on: !!cfg.hexagon_land.enabled },
          { needsPack: true, page: "bento_games", title: "Bento Games", desc: "Onigiri Kitchen, Focumon, Lofi Town, and Senchado add-on integrations.", thumb: "oni/assets/profile_default/onigiri-san.png", on: !!(A && A.isInstalled("427107295")) },
          { page: "focus_dango", title: "Focus Dango", desc: "Motivation & strict PIN shield before backing out of unfinished review sessions.", thumb: "oni/assets/games/nook_folder/restaurants/focus_dango.jpg", on: !!cfg.focus_dango.enabled },
          { page: "mochi_messages", title: "Mochi Messages", desc: "Friendly study affirmations triggered every N reviews.", thumb: "oni/assets/games/nook_folder/restaurants/motivated_mochi.jpg", on: !!cfg.mochi_messages.enabled }
        ];
        if (!(O.pack && O.pack.on())) cards = cards.filter(function (c) { return !c.needsPack; });
        cards.forEach(function (c) {
          var b = el(doc, "button", "osw-gamecard" + (c.wide ? " is-wide" : "") + (c.on ? " is-on" : ""));
          b.type = "button";
          var th = el(doc, "div", "osw-gamecard-thumb");
          var im = el(doc, "img"); im.src = assetUrl(c.thumb); im.alt = ""; im.onerror = function () { this.remove(); };
          th.appendChild(im);
          b.appendChild(th);
          var bd = el(doc, "div", "osw-gamecard-body");
          var hd = el(doc, "div", "osw-gamecard-head");
          hd.appendChild(el(doc, "span", "osw-gamecard-title", c.title));
          hd.appendChild(el(doc, "span", "osw-gamecard-state", c.on ? "Active" : "Configure"));
          bd.appendChild(hd);
          bd.appendChild(el(doc, "div", "osw-gamecard-desc", c.desc));
          b.appendChild(bd);
          b.onclick = function () { selectPage(c.page); };
          gg.appendChild(b);
        });
        return gg;
      }
      if (field.type === "notification_position") {
        var np = el(doc, "div", "osw-notifpos");
        np.appendChild(el(doc, "div", "osw-row-label", "Anchor position"));
        var bodyNp = el(doc, "div", "osw-notifpos-body");
        var pad = el(doc, "div", "osw-notifpos-pad");
        var stage = el(doc, "div", "osw-notif-stage");
        var mock = el(doc, "div", "osw-notif-mock", "🍙 +5 XP · Streak!");
        stage.appendChild(mock);
        function placeMock(pos) {
          var map = {
            "top-left": { top: "12px", left: "12px", right: "auto", bottom: "auto", transform: "none" },
            "top-center": { top: "12px", left: "50%", right: "auto", bottom: "auto", transform: "translateX(-50%)" },
            "top-right": { top: "12px", left: "auto", right: "12px", bottom: "auto", transform: "none" },
            "bottom-left": { top: "auto", left: "12px", right: "auto", bottom: "12px", transform: "none" },
            "bottom-center": { top: "auto", left: "50%", right: "auto", bottom: "12px", transform: "translateX(-50%)" },
            "bottom-right": { top: "auto", left: "auto", right: "12px", bottom: "12px", transform: "none" }
          };
          var st = map[pos] || map["top-center"];
          Object.keys(st).forEach(function (k) { mock.style[k] = st[k]; });
        }
        placeMock(val || "top-center");
        [
          ["top-left", "↖"], ["top-center", "↑"], ["top-right", "↗"],
          ["bottom-left", "↙"], ["bottom-center", "↓"], ["bottom-right", "↘"]
        ].forEach(function (item) {
          var b = el(doc, "button", "osw-notifpos-btn" + (val === item[0] ? " is-active" : ""), item[1]);
          b.type = "button";
          b.title = item[0];
          b.onclick = function () {
            setFieldVal(field, item[0]);
            placeMock(item[0]);
            [].slice.call(pad.querySelectorAll("button")).forEach(function (x) { x.classList.toggle("is-active", x === b); });
            flashSaved();
          };
          pad.appendChild(b);
        });
        bodyNp.appendChild(pad);
        bodyNp.appendChild(stage);
        np.appendChild(bodyNp);
        return np;
      }
      if (field.type === "profile_level_picker" && !O.nook) {
        return el(doc, "div", "osw-row-desc", "Your level comes from your study streak. Turn on the games pack above to show a game's level instead.");
      }
      if (field.type === "games_pack") return gamesPackCard(doc, field);
      if (field.type === "profile_level_picker") {
        var pw = el(doc, "div", "osw-fields");
        var chipPlate = el(doc, "div", "osw-chipstage-plate");
        var curSrc = val || "nook";
        var nook = O.nook.getProgress();
        var hexSt = O.hexagon.getState();
        var hexLvl = O.hexagon.levelFromLands(Object.keys(hexSt.tiles || {}).length);
        var mon = O.onigimon.activeCompanion();
        var descTxt = curSrc === "hexagon"
          ? ("Hexagon Land Lv " + hexLvl + " · " + O.hexagon.levelTitle(hexLvl))
          : curSrc === "onigimon"
            ? (mon ? (mon.nickname || mon.name) + " Lv " + (mon.level || 1) : "Onigimon Companion")
            : ((cfg.restaurant_level.name || "Nook Level") + " Lv " + nook.level);
        var cp = el(doc, "div", "osw-chip-preview");
        cp.appendChild(el(doc, "span", "", curSrc === "hexagon" ? "⬡" : curSrc === "onigimon" ? "🐾" : "🍙"));
        var ctext = el(doc, "div");
        ctext.appendChild(el(doc, "b", "", descTxt));
        var bar = el(doc, "div", "osw-chip-preview-bar");
        var pctFill = el(doc, "i");
        pctFill.style.width = curSrc === "nook" ? nook.pct + "%" : "65%";
        bar.appendChild(pctFill);
        ctext.appendChild(bar);
        cp.appendChild(ctext);
        chipPlate.appendChild(cp);
        pw.appendChild(chipPlate);
        var opts = [
          { id: "nook", emoji: "🍙", label: "Nook Level", sub: "XP & Taiyaki progression" },
          { id: "hexagon", emoji: "⬡", label: "Hexagon Land", sub: "Island level & tiles" },
          { id: "onigimon", emoji: "🐾", label: "Onigimon", sub: "Companion level & mood" }
        ];
        var gridP = el(doc, "div", "osw-choice-grid");
        opts.forEach(function (o) {
          var b = el(doc, "button", "osw-choice" + (curSrc === o.id ? " is-selected" : ""));
          b.type = "button";
          b.appendChild(el(doc, "span", "osw-choice-emoji", o.emoji));
          var t = el(doc, "div", "osw-choice-text");
          t.appendChild(el(doc, "div", "osw-choice-label", o.label));
          t.appendChild(el(doc, "div", "osw-choice-sub", o.sub));
          b.appendChild(t);
          b.onclick = function () { setFieldVal(field, o.id); flashSaved(); selectPage(pageId); };
          gridP.appendChild(b);
        });
        pw.appendChild(gridP);
        return pw;
      }
      if (field.type === "addon_status_banner") {
        var box = el(doc, "div", "osw-note-tone is-warn");
        box.appendChild(el(doc, "div", "osw-note-dot"));
        var bodyB = el(doc, "div", "osw-note-body");
        var lblB = el(doc, "div", "osw-note-label", "Checking " + field.addonId + " status…");
        var subB = el(doc, "div", "", "");
        var actsB = el(doc, "div", "osw-note-actions");
        bodyB.appendChild(lblB);
        bodyB.appendChild(subB);
        bodyB.appendChild(actsB);
        box.appendChild(bodyB);

        function refreshBanner() {
          if (!A) { lblB.textContent = "Add-on runtime not loaded."; return; }
          var st = field.addonId === "1908235722" ? A.ankimon.status() : { installed: A.isInstalled(field.addonId), record: A.getInstalled(field.addonId) };
          actsB.innerHTML = "";
          if (st.installed) {
            box.className = "osw-note-tone is-ok";
            lblB.textContent = "Installed (" + (st.source || (st.record && st.record.source) || "ready") + ")";
            subB.textContent = field.addonId === "1908235722"
              ? (st.collectionCount + " Pokémon detected" + (st.main ? " · Active: " + st.main.name + " Lv " + st.main.level : ""))
              : "Unlocked and ready to launch inside Socrates.";
            var launchBtn = el(doc, "button", "osw-btn", "Open " + field.gameTitle);
            launchBtn.type = "button";
            launchBtn.onclick = function () { triggerAction(field.openAction); };
            actsB.appendChild(launchBtn);
          } else {
            box.className = "osw-note-tone is-warn";
            lblB.textContent = "Ankimon add-on (" + field.addonId + ") required to unlock " + field.gameTitle;
            subB.textContent = "Import directly from local Anki via Bridge, upload an .ankiaddon / .zip, or install a Starter Pack right now.";
            var b1 = el(doc, "button", "osw-btn", "Install Starter Pack (Squirtle)");
            b1.type = "button";
            b1.onclick = function () { triggerAction("addon:starter:" + field.addonId + ":7", function () { selectPage(pageId); }); };
            actsB.appendChild(b1);
            var b2 = el(doc, "button", "osw-btn is-neutral", "Import from Local Anki");
            b2.type = "button";
            b2.onclick = function () { triggerAction("addon:bridge:" + field.addonId, function () { selectPage(pageId); }); };
            actsB.appendChild(b2);
            var b3 = el(doc, "button", "osw-btn is-neutral", "Go to Add-on Manager");
            b3.type = "button";
            b3.onclick = function () { selectPage("addons"); };
            actsB.appendChild(b3);
          }
        }
        refreshBanner();
        return box;
      }
      if (field.type === "scenario_picker") {
        var sg = el(doc, "div", "osw-scenario-grid");
        (field.scenarios || []).forEach(function (sc) {
          var sb = el(doc, "button", "osw-scenario-item" + (val === sc.path ? " is-selected" : ""));
          sb.type = "button";
          var im = el(doc, "img"); im.src = assetUrl(sc.path); im.alt = ""; im.onerror = function () { this.remove(); };
          sb.appendChild(im);
          sb.appendChild(el(doc, "span", "", sc.label));
          sb.onclick = function () {
            setFieldVal(field, sc.path);
            [].slice.call(sg.querySelectorAll("button")).forEach(function (x) { x.classList.toggle("is-selected", x === sb); });
            flashSaved();
          };
          sg.appendChild(sb);
        });
        return sg;
      }
      if (field.type === "bento_cards") {
        var bw = el(doc, "div", "osw-bento");
        var list = [
          { id: "427107295", title: "Onigiri Kitchen", thumb: "oni/assets/games/nook_folder/sushi/onigiri_stand.jpg", desc: "Cook handcrafted onigiri and bento orders with ingredients earned from daily card reviews.", playable: true, openAct: "open:kitchen" },
          { id: "516325516", title: "Focumon", thumb: "oni/assets/peace_logos/Focumon.png", desc: "Focus session monster trainer integration.", playable: true, openAct: "open:bento:516325516" },
          { id: "1799253175", title: "Lofi Town", thumb: "oni/assets/peace_logos/lofi_town.png", desc: "Cozy ambient study town integration.", playable: true, openAct: "open:bento:1799253175" },
          { id: "585575504", title: "Senchado", thumb: "oni/assets/peace_logos/Senchado.png", desc: "Tea brewing timer and study mindfulness companion.", playable: true, openAct: "open:bento:585575504" }
        ];
        list.forEach(function (item) {
          var inst = A && A.isInstalled(item.id);
          var card = el(doc, "div", "osw-bento-card" + (inst ? " is-detected" : ""));
          var colT = el(doc, "div", "osw-bento-thumb-col");
          var th = el(doc, "div", "osw-bento-thumb");
          var im = el(doc, "img"); im.src = assetUrl(item.thumb); im.alt = ""; im.onerror = function () { this.remove(); };
          th.appendChild(im);
          colT.appendChild(th);
          colT.appendChild(el(doc, "div", "osw-bento-pill", inst ? "Installed" : "Locked"));
          card.appendChild(colT);
          var bd = el(doc, "div", "osw-bento-body");
          bd.appendChild(el(doc, "div", "osw-bento-title", item.title + " (" + item.id + ")"));
          bd.appendChild(el(doc, "div", "osw-bento-desc", item.desc));
          var acts = el(doc, "div", "osw-bento-actions");
          if (inst) {
            if (item.playable) {
              var playBtn = el(doc, "button", "osw-btn", "Play " + item.title);
              playBtn.type = "button";
              playBtn.onclick = function () { triggerAction(item.openAct || "open:kitchen"); };
              acts.appendChild(playBtn);
            }
            var rmBtn = el(doc, "button", "osw-btn is-danger", "Uninstall");
            rmBtn.type = "button";
            rmBtn.onclick = function () { triggerAction("addon:remove:" + item.id, function () { selectPage(pageId); }); };
            acts.appendChild(rmBtn);
          } else {
            var stBtn = el(doc, "button", "osw-btn", "Install Starter Pack");
            stBtn.type = "button";
            stBtn.onclick = function () { triggerAction("addon:starter:" + item.id, function () { selectPage(pageId); }); };
            acts.appendChild(stBtn);
            var brBtn = el(doc, "button", "osw-btn is-neutral", "Import from Local Anki");
            brBtn.type = "button";
            brBtn.onclick = function () { triggerAction("addon:bridge:" + item.id, function () { selectPage(pageId); }); };
            acts.appendChild(brBtn);
          }
          bd.appendChild(acts);
          card.appendChild(bd);
          bw.appendChild(card);
        });
        return bw;
      }
      if (field.type === "message_list") {
        var ml = el(doc, "div", "osw-msglist");
        ml.appendChild(el(doc, "div", "osw-row-label", field.label));
        var listArr = Array.isArray(val) ? val.slice() : [];
        var rowsHost = el(doc, "div", "osw-fields");
        function drawRows() {
          rowsHost.innerHTML = "";
          listArr.forEach(function (msg, idx) {
            var r = el(doc, "div", "osw-msglist-row");
            var inp = el(doc, "input", "osw-input");
            inp.type = "text";
            inp.value = msg;
            inp.onchange = function () {
              listArr[idx] = inp.value;
              setFieldVal(field, listArr.slice());
              flashSaved();
            };
            var del = el(doc, "button", "osw-btn is-danger", "×");
            del.type = "button";
            del.style.width = "32px";
            del.style.padding = "0";
            del.onclick = function () {
              listArr.splice(idx, 1);
              setFieldVal(field, listArr.slice());
              flashSaved();
              drawRows();
            };
            r.appendChild(inp);
            r.appendChild(del);
            rowsHost.appendChild(r);
          });
        }
        drawRows();
        ml.appendChild(rowsHost);
        var addRow = el(doc, "div", "osw-msglist-add");
        var addInp = el(doc, "input", "osw-input");
        addInp.placeholder = field.placeholder || "New message…";
        var addBtn = el(doc, "button", "osw-btn is-neutral", "Add");
        addBtn.type = "button";
        addBtn.onclick = function () {
          var v = addInp.value.trim();
          if (!v) return;
          listArr.push(v);
          addInp.value = "";
          setFieldVal(field, listArr.slice());
          flashSaved();
          drawRows();
        };
        addRow.appendChild(addInp);
        addRow.appendChild(addBtn);
        ml.appendChild(addRow);
        return ml;
      }
      if (field.type === "flags_editor") {
        var fg = el(doc, "div", "osw-flags-grid");
        var defs = [
          { num: 1, name: "Red", color: "#ef4444" },
          { num: 2, name: "Orange", color: "#f97316" },
          { num: 3, name: "Green", color: "#22c55e" },
          { num: 4, name: "Blue", color: "#3b82f6" },
          { num: 5, name: "Pink", color: "#ec4899" },
          { num: 6, name: "Turquoise", color: "#14b8a6" },
          { num: 7, name: "Purple", color: "#a855f7" }
        ];
        var custom = cfg.onigiri_reviewer_flag_icons || {};
        defs.forEach(function (d) {
          var curF = custom[d.num] || {};
          var rowF = el(doc, "div", "osw-flag-row");
          var dot = el(doc, "input", "osw-color");
          dot.type = "color";
          dot.setAttribute("aria-label", "Flag " + d.num + " colour");
          dot.value = /^#[0-9a-f]{6}$/i.test(curF.color || d.color) ? (curF.color || d.color) : d.color;
          var inpF = el(doc, "input", "osw-input");
          inpF.value = curF.label || ("Flag " + d.num + " · " + d.name);
          inpF.setAttribute("aria-label", "Flag " + d.num + " name");
          function saveFlag() {
            if (!cfg.onigiri_reviewer_flag_icons) cfg.onigiri_reviewer_flag_icons = {};
            cfg.onigiri_reviewer_flag_icons[d.num] = { label: inpF.value, color: dot.value };
            O.save();
            flashSaved();
          }
          dot.oninput = saveFlag;
          inpF.onchange = saveFlag;
          rowF.appendChild(dot);
          rowF.appendChild(inpF);
          fg.appendChild(rowF);
        });
        return fg;
      }
      if (field.type === "addons_manager") {
        var am = el(doc, "div", "osw-bento");
        if (!A) {
          am.appendChild(el(doc, "div", "osw-note-tone is-error", "OSRAddons not loaded."));
          return am;
        }
        // Upload .ankiaddon / .zip row
        var uploadRow = el(doc, "div", "osw-row");
        var utxt = el(doc, "div", "osw-row-text");
        utxt.appendChild(el(doc, "div", "osw-row-label", "Import Anki Add-on Package (.ankiaddon / .zip)"));
        utxt.appendChild(el(doc, "div", "osw-row-desc", "Drop or pick an Ankimon (1908235722) or Onigiri Kitchen (427107295) archive — works completely offline."));
        uploadRow.appendChild(utxt);
        var fileInp = el(doc, "input");
        fileInp.type = "file";
        fileInp.accept = ".ankiaddon,.zip";
        fileInp.style.display = "none";
        fileInp.onchange = function () {
          var f = fileInp.files && fileInp.files[0];
          if (!f) return;
          f.arrayBuffer().then(function (buf) {
            return A.installFromArchiveBytes(new Uint8Array(buf), f.name);
          }).then(function (rec) {
            O.notify({ title: "Add-on Installed!", body: (rec.name || rec.id) + " installed from archive.", emoji: "📦", badge: "Installed" });
            selectPage(pageId);
          }).catch(function (err) {
            O.notify({ title: "Archive Error", body: (err && err.message) || "Could not parse add-on zip.", emoji: "⚠️", badge: "Error" });
          });
        };
        var upBtn = el(doc, "button", "osw-btn", "Upload .ankiaddon…");
        upBtn.type = "button";
        upBtn.onclick = function () { fileInp.click(); };
        var scanBtn = el(doc, "button", "osw-btn is-neutral", "Scan Local Anki");
        scanBtn.type = "button";
        scanBtn.onclick = function () {
          A.probeLocalAnki().then(function (res) {
            var found = (res && res.addons) ? res.addons.filter(function (x) { return x.present; }).length : 0;
            O.notify({ title: "Local Anki Scan", body: found ? ("Found " + found + " add-on(s) in Anki2/addons21.") : "No local Anki add-ons detected (connect Neurogenesis Bridge).", emoji: "🔍", badge: "Bridge" });
          });
        };
        uploadRow.appendChild(fileInp);
        uploadRow.appendChild(upBtn);
        uploadRow.appendChild(scanBtn);
        am.appendChild(uploadRow);

        A.listAll().forEach(function (item) {
          var rec = A.getInstalled(item.id);
          var cardA = el(doc, "div", "osw-bento-card" + (rec ? " is-detected" : ""));
          var bdA = el(doc, "div", "osw-bento-body");
          bdA.appendChild(el(doc, "div", "osw-bento-title", item.name + " (" + item.id + ") · " + (rec ? "Installed (" + rec.source + ")" : "Not installed")));
          var extra = item.id === "1908235722" && rec && rec.collection ? (" · " + rec.collection.length + " Pokémon in PC") : "";
          bdA.appendChild(el(doc, "div", "osw-bento-desc", item.desc + extra));
          var actsA = el(doc, "div", "osw-bento-actions");
          if (rec) {
            if (item.game === "onigimon" || item.game === "kitchen") {
              var openG = el(doc, "button", "osw-btn", "Open " + (item.game === "onigimon" ? "Onigimon" : "Kitchen"));
              openG.type = "button";
              openG.onclick = function () { triggerAction("open:" + item.game); };
              actsA.appendChild(openG);
            } else if (item.id === "516325516" || item.id === "1799253175" || item.id === "585575504") {
              var openB = el(doc, "button", "osw-btn", "Play " + item.name);
              openB.type = "button";
              openB.onclick = function () { triggerAction("open:bento:" + item.id); };
              actsA.appendChild(openB);
            }
            var unBtn = el(doc, "button", "osw-btn is-danger", "Uninstall");
            unBtn.type = "button";
            unBtn.onclick = function () { triggerAction("addon:remove:" + item.id, function () { selectPage(pageId); }); };
            actsA.appendChild(unBtn);
          } else {
            var spBtn = el(doc, "button", "osw-btn", "Install Starter Pack");
            spBtn.type = "button";
            spBtn.onclick = function () { triggerAction("addon:starter:" + item.id + ":7", function () { selectPage(pageId); }); };
            actsA.appendChild(spBtn);
            var brA = el(doc, "button", "osw-btn is-neutral", "Import from Local Anki");
            brA.type = "button";
            brA.onclick = function () { triggerAction("addon:bridge:" + item.id, function () { selectPage(pageId); }); };
            actsA.appendChild(brA);
          }
          bdA.appendChild(actsA);
          cardA.appendChild(bdA);
          am.appendChild(cardA);
        });
        return am;
      }
      return el(doc, "div");
    }

    function renderSearch(q) {
      returnAllBundlesToStash();
      titleEl.textContent = "Search Results";
      descEl.textContent = 'Matches for "' + q + '"';
      subtabsEl.innerHTML = "";
      pageEl.innerHTML = "";
      var list = el(doc, "div", "osw-search-results");
      var needle = q.toLowerCase();
      var count = 0;
      pages.forEach(function (p) {
        (p.sections || []).forEach(function (sec) {
          const aliases = { "daily goal":"dailyGoal", "auto sync":"autoSync", "reminder":"rem", "read aloud":"readAloud", "rollover":"rollover", "pass/fail":"passFail", "api key":"tutorMode" };
          const key = aliases[needle];
          let target;
          for (const bundle of (legacyBundles[sec.bundle] || [])) {
            target = key && bundle.querySelector('[data-x="'+key+'"],[data-es="'+key+'"]');
            if(!target) target = Array.from(bundle.querySelectorAll("label,button,h3")).find(n=>n.textContent.toLowerCase().includes(needle));
            if(target)break;
          }
          var hitSec = (p.title + " " + p.desc + " " + (sec.title || "")).toLowerCase().indexOf(needle) >= 0;
          var matchedFields = (sec.fields || []).filter(function (f) {
            return (f.label || f.title || f.desc || "").toLowerCase().indexOf(needle) >= 0;
          });
          if (target || hitSec || matchedFields.length) {
            count++;
            var item = el(doc, "button", "osw-search-result");
            item.type = "button";
            item.appendChild(el(doc, "div", "osw-search-result-trail", p.navGroup + " › " + p.title + (sec.title ? " › " + sec.title : "")));
            item.appendChild(el(doc, "div", "osw-search-result-title", target ? (target.closest("label")?.querySelector("span")?.textContent || q) : matchedFields.length ? matchedFields[0].label || matchedFields[0].title : p.title));
            item.onclick = function () {
              searchInput.value = "";
              searchQuery = "";
              selectPage(p.id, sec.subtab);
              const section = Array.from(pageEl.querySelectorAll("[data-section]")).find(x=>x.dataset.section===sec.id);
              let node = target || (matchedFields.length && section && section.querySelector(".osw-fields")?.children[sec.fields.indexOf(matchedFields[0])]) || section;
              if(node){
                if (node.closest("[data-advanced-setting=true]")) compWrap.querySelector('[data-complexity="advanced"]').click();
                const field = node.matches("input,select,button")?node:node.querySelector("input,select,button");
                if(field)field.focus({preventScroll:true});
                node.scrollIntoView({block:"center"});
              }
            };
            list.appendChild(item);
          }
        });
      });
      if (!count) list.appendChild(el(doc, "div", "osw-row", "No settings found matching \"" + q + "\"."));
      pageEl.appendChild(list);
    }

    // A page built around Socrates controls this host didn't bring (the
    // Profile and Appearance tabs bring only their own) opens where they live.
    var ownBundles = Object.keys(legacyBundles);
    function missingBundle(page) {
      return (page.sections || []).some(function (sec) { return sec.type === "socrates_slot" && ownBundles.indexOf(sec.bundle) < 0; });
    }
    function selectPage(pageId, forcedSubtab) {
      var page = pageMap[pageId] || pages[0];
      if (!page) return;
      if (opts.openPage && missingBundle(page) && opts.openPage(page.id, forcedSubtab) !== false) {
        cfg.activeTab = page.id;
        return;
      }
      currentPage = picker.value = page.id;
      cfg.activeTab = currentPage;

      Object.keys(navBtns).forEach(function (id) {
        navBtns[id].classList.toggle("is-active", id === currentPage);
      });

      if (searchQuery.trim()) {
        renderSearch(searchQuery.trim());
        return;
      }

      returnAllBundlesToStash();
      titleEl.textContent = O.tr ? O.tr(page.id, page.title) : page.title;
      titleEl.setAttribute("data-oni-tr", page.id);
      titleEl.setAttribute("data-oni-tr-fallback", page.title);
      descEl.textContent = page.desc || "";
      subtabsEl.innerHTML = "";
      pageEl.innerHTML = "";

      var subId = null;
      if (page.subtabs && page.subtabs.length) {
        subId = forcedSubtab || activeSubtab[page.id] || page.subtabs[0].id;
        activeSubtab[page.id] = subId;
        page.subtabs.forEach(function (st) {
          var b = el(doc, "button", "osw-subtab" + (st.id === subId ? " is-active" : ""), st.label);
          b.type = "button";
          b.onclick = function () {
            activeSubtab[page.id] = st.id;
            selectPage(page.id, st.id);
          };
          subtabsEl.appendChild(b);
        });
      }

      (page.sections || []).forEach(function (sec) {
        if (subId && sec.subtab && sec.subtab !== subId) return;
        var secEl = el(doc, "section", "osw-section");
        secEl.dataset.section = sec.id;
        if (sec.advanced) secEl.dataset.advancedSetting = "true";
        if (sec.title) {
          var sh = el(doc, "h2", "osw-section-title", O.tr ? O.tr(sec.id, sec.title) : sec.title);
          sh.setAttribute("data-oni-tr", sec.id);
          sh.setAttribute("data-oni-tr-fallback", sec.title);
          secEl.appendChild(sh);
        }

        if (sec.type === "socrates_slot") {
          var slot = el(doc, "div", "osw-socrates-slot");
          slot.dataset.slotBundle = sec.bundle;
          (legacyBundles[sec.bundle] || []).forEach(function (node) {
            if (node) slot.appendChild(node);
          });
          secEl.appendChild(slot);
        } else {
          var fieldsWrap = el(doc, "div", "osw-fields");
          (sec.fields || []).forEach(function (f) {
            fieldsWrap.appendChild(renderField(f, page.id));
          });
          secEl.appendChild(fieldsWrap);
        }
        pageEl.appendChild(secEl);
      });

      if (scrollEl) scrollEl.scrollTop = 0;
    }

    searchInput.oninput = function () {
      searchQuery = searchInput.value || "";
      if (searchQuery.trim()) renderSearch(searchQuery.trim());
      else selectPage(currentPage);
    };

    selectPage(currentPage, opts.subtab);

    return {
      selectPage: selectPage,
      getPage: function () { return currentPage; }
    };
  }

  G.OSROnigiriSettings = {
    mount: mount
  };
})(window);
