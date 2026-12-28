/* Socratic Review — the app around Onigiri's pages.
   Plays the part of Anki's Python side: it owns the collection, routes
   every pycmd() from the pages, runs the reviewer, asks Claude (the
   Socratic tutor and the card maker), and syncs with Anki. */
import {core as K, pages as Pg, store as Store, Sync, jobs} from "./engine.mjs";
import {createRouter, destination, usesShell} from "./router.mjs";
import {createView} from "./view.js";

function createApplication(G) {
  "use strict";
  var esc = K.esc;

  G.claudeUse = function (/** @type {string} */ name) {
    try { return G.claude && G.claude.use ? Promise.resolve(G.claude.use(name)).catch(function () { return null; }) : Promise.resolve(null); }
    catch (e) { return Promise.resolve(null); }
  };

  var MODELS = [
    { id: "auto", label: "Automatic", sub: "Chosen for each task" },
    { id: "tier:quick", label: "Fastest", sub: "Quick replies, lightest model" },
    { id: "tier:default", label: "Balanced", sub: "The usual model" },
    { id: "tier:complex", label: "Most capable", sub: "Slower, for hard material" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2" }
  ];

  /** @type {OSRModule} */
  var app = {
    cmd: dispatchCommand, col: null, page: "home", tab: null, review: null,
    settings: function () { return this.col.d.settings; },
    changed: function () { clearTimeout(this._ch); var self = this; this._ch = setTimeout(function () { self.refreshChrome(); }, 60); }
  };
  app.jobs = jobs;
  const view = createView(G);
  const router = createRouter(G, () => app.col ? app.page : null, page => app.go(page, {}));
  app.K = K; app.esc = esc; app.MODELS = MODELS;

  // Keep the tutor visible above the phone keyboard. Some browsers shrink the page for the
  // keyboard and some only cover it, so the height to compare with is the tallest one seen
  // at this width while nothing was being typed.
  /** @type {Record<number, number>} */
  var tallest = {};
  function fitTutor() {
    var viewport = G.visualViewport, doc = G.document, at = doc.activeElement;
    if (!viewport) return;
    var typing = !!(at && at.matches("textarea, input, [contenteditable='true']")) && G.matchMedia("(pointer: coarse)").matches;
    var w = Math.round(G.innerWidth), full = tallest[w] = Math.max(typing && tallest[w] || 0, G.innerHeight);
    var compact = viewport.scale === 1 && (typing ? full : G.innerHeight) - viewport.height > 90;
    doc.documentElement.classList.toggle("osr-typing", compact);
    // iPhone slides the page up behind the clock while typing: the strip there goes with it
    doc.documentElement.style.setProperty("--osr-pan", compact ? viewport.offsetTop + "px" : "0px");
    var panel = app.win && app.win.document.getElementById("osr-tutor");
    if (!panel) return;
    panel.style.top = compact ? viewport.offsetTop + "px" : "";
    panel.style.height = compact ? viewport.height + "px" : "";
    panel.classList.toggle("osr-keyboard", compact);
  }
  if (G.visualViewport) {
    G.visualViewport.addEventListener("resize", fitTutor);
    G.visualViewport.addEventListener("scroll", fitTutor);
    // the keyboard slides in and out for about a third of a second after the focus moves
    ["focusin", "focusout"].forEach(function (k) { G.document.addEventListener(k, function () { setTimeout(fitTutor, 60); setTimeout(fitTutor, 450); }); });
    setTimeout(fitTutor, 0);
  }

  // ------------------------------------------------------------ boot
  // The starter collection a new user sees: a few decks in different subjects and note types
  // (Socratic Cards with an explanation, a cloze, plain front/back), all marked as examples.
  // Examples never sync to Anki, and they go once real cards arrive.
  /** @type {Array<[string, string, string[][]]>} */
  var SAMPLE = [
    ["Examples::Biology::Nerves", "socratic", [
      ["Why does a neuron's resting membrane potential sit close to the potassium equilibrium potential?", "At rest the membrane is far more permeable to K⁺ than to Na⁺.", "Leak K⁺ channels stay open; the Na⁺/K⁺-ATPase keeps the gradients, but permeability sets the voltage."],
      ["What happens to a neuron's membrane potential when voltage-gated Na⁺ channels open?", "It depolarises quickly towards the Na⁺ equilibrium potential.", "Na⁺ rushes in down its gradient; the channels then inactivate, which ends the upstroke."],
      ["Why can't a second action potential fire during the absolute refractory period?", "The Na⁺ channels are inactivated and can't reopen until the membrane repolarises.", "That's what makes impulses travel one way along an axon."]]],
    ["Examples::Biology::Cells", "socratic", [
      ["How do mitosis and meiosis differ in the cells they produce?", "Mitosis: two identical diploid cells. Meiosis: four genetically different haploid gametes.", "Crossing over and independent assortment in meiosis I create the variation."]]],
    ["Examples::Biology::Cells", "cloze", [
      ["The {{c1::mitochondrion}} is the site of {{c2::aerobic respiration}} in the cell.", "Its inner membrane folds into cristae, where the electron transport chain sits."]]],
    ["Examples::Pharmacology", "socratic", [
      ["Which enzyme breaks down native GLP-1 within minutes?", "DPP-4.", "Semaglutide resists it with an Aib at position 8, and binds albumin for a week-long half-life."],
      ["A patient on warfarin starts co-trimoxazole. What happens to their INR, and why?", "It rises: sulfamethoxazole inhibits CYP2C9, slowing clearance of S-warfarin.", "More free warfarin means more bleeding risk; check the INR within days."]]],
    ["Examples::Spanish", "basic", [
      ["el perro", "the dog"],
      ["la manzana", "the apple"]]]
  ];
  var SAMPLE_NOTES = SAMPLE.reduce(function (n, g) { return n + g[2].length; }, 0);
  function sampleCol() {
    var col = /** @type {OSRCol} */ (new K.Col()), /** @type {number|null} */ first = null;
    SAMPLE.forEach(function (g) {
      var did = col.deckId(g[0], true);
      if (!first) first = did;
      g[2].forEach(function (f) { col.addNote(g[1], f.map(function (x) { return g[1] === "cloze" ? x : esc(x); }), did).example = 1; });
    });
    col.d.decks.forEach(function (/** @type {any} */ x) { if (x.id !== 1) x.example = true; });
    col.d.decks = col.d.decks.filter(function (x) { return x.id !== 1; }); col.reindex();
    col.d.conf.curDeck = (col.deckByName.examples || { id: first }).id; col.d.sample = true;
    return col;
  }
  function migrate(old) {
    var col = /** @type {OSRCol} */ (new K.Col()), map = /** @type {Record<string, any>} */ ({});
    (old.decks || []).forEach(function (/** @type {OSRDeck} */ dk) { map[dk.id] = col.deckId(dk.name || "Deck", true); });
    var t = K.today();
    (old.cards || []).forEach(function (/** @type {OSRCard} */ c) {
      var did = map[c.deckId]; if (!did) return;
      var n = col.addNote("socratic", [esc(c.front || ""), esc(c.answer || ""), esc(c.elab || "")], did);
      var cd = col.cardsOf[n.id][0];
      if (c.reps) {
        Object.assign(cd, { type: 2, queue: 2, ivl: Math.max(1, Math.round(c.ivl || 1)), due: K.dayKey(c.due || Date.now()), reps: c.reps, lapses: c.lapses || 0,
          s: Math.max(1, c.ivl || 1), d: 5, lastReview: Math.floor(((c.due || Date.now()) - (c.ivl || 1) * 864e5) / 1000) });
      }
    });
    col.d.sources = (old.sources || []).map(function (s) { return { id: s.id || String(Date.now()), did: map[s.deckId] || 1, name: s.name || "Source", text: s.text || "" }; });
    if (col.d.decks.length > 1) col.d.decks = col.d.decks.filter(function (x) { return x.id !== 1 || col.d.cards.some(function (c) { return c.did === 1; }); });
    col.d.conf.curDeck = (col.d.decks[0] || {}).id || 1;
    col.reindex();
    return col;
  }
  // What this browser has saved, as a collection with nothing left to save.
  /** @param {any} data */
  function opened(data) {
    var col = /** @type {OSRCol} */ (new K.Col(data, true));
    col.dirty = { notes: {}, meta: false, revlog: false };
    return col;
  }
  function setCol(/** @type {OSRCol} */ col) {
    positions = Object.create(null);
    app.col = col;
    var s = col.d.settings = col.d.settings || {};
    if (!s.model) s.model = "auto";
    if (!s.effort) s.effort = "medium";
    if (!s.tutorMode) s.tutorMode = "sources";
    if (!col.d.sources) col.d.sources = [];
    col.unburyOld();
  }

  var T = app.trace = function (/** @type {string} */ m) { if (G.osrTrace) G.osrTrace(m); };
  // Icon colours belong to the device and never travel with an Anki collection.
  var iconVersion = 0;
  app.iconColours = function () {
    var pair;
    try { pair = JSON.parse(G.localStorage.getItem("osr.icon")); } catch (_) {}
    return Array.isArray(pair) && pair.length === 2 && pair.every(function (v) {
      return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
    }) ? pair : ["#192561", "#95f5df"];
  };
  app.applyIcon = function (pair) {
    if (!G.OSRIcon || !G.document) return;
    if (pair) {
      try { G.localStorage.setItem("osr.icon", JSON.stringify(pair)); }
      catch (_) { app.toast("Icon colours could not be saved on this device."); }
    }
    var colours = app.iconColours(), version = ++iconVersion;
    var mac = G.webkit && G.webkit.messageHandlers && G.webkit.messageHandlers.socrates;
    var win = G.chrome && G.chrome.webview;
    var img = new Image();
    img.onload = function () {
      if (version !== iconVersion) return;
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = 512;
      var ctx = canvas.getContext("2d");
      ctx.scale(512 / 30, 512 / 30);
      ctx.fillStyle = colours[0];
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(0, 0, 30, 30, 6.5);
      else ctx.rect(0, 0, 30, 30);
      ctx.fill();
      ctx.drawImage(img, 3, 3, 24, 24);
      var link = document.querySelector('link[rel="icon"]');
      if (link) link.setAttribute("href", canvas.toDataURL());
      var msg = { op: "appIcon", png: canvas.toDataURL().split(",")[1] };
      if (mac) mac.postMessage(msg);
      if (win) win.postMessage(msg);
    };
    img.src = G.OSRIcon.url("brain", colours[1]);
  };
  app.boot = function () {
    app.applyIcon();
    try {
      var summary = JSON.parse(localStorage.getItem("osr:last-home"));
      if (summary && summary.day === K.today()) document.getElementById("bootmsg").textContent =
        summary.cards.toLocaleString() + " cards · " + summary.reviews + " reviews today · Updating…";
      history.scrollRestoration = "manual";
    } catch (_) {}
    watchBoot();
    // say what it's waiting for if the account is slow to answer
    setTimeout(function () { var m = document.getElementById("bootmsg"), bt = document.getElementById("boot"); if (m && bt && !bt.hidden && Store.S.mode === "pending" && /^Opening/.test(m.textContent)) m.textContent = "Getting your collection from your Claude account…"; }, 3500);
    Store.S.onStatus = function () { app.changed(); };
    var shown = false, late = false, /** @type {any} */ loaded = null;
    Store.load(function (local) {
      if (local && local.d) {
        T("browser copy found"); setCol(opened(local.d)); shown = true; app.go("home");
        // Rewrite an older browser copy in the faster format once, when idle.
        Store.upgrade(app.col);
        const owner = app.col, work = owner.indexWork;
        if (work) idle(function indexSlice() {
          if (owner !== app.col || owner.indexWork !== work) return;
          const start = performance.now();
          while (work.length && performance.now()-start < 4) if (work[0]()) work.shift();
          if (work.length) idle(indexSlice);
          else owner.indexWork = null;
        });
      }
    }, function () {
      // The account is slow to answer: open with the example decks meanwhile.
      T("account slow (step: " + Store.S.step + ")" + (shown ? "" : "; opening with the example decks"));
      if (shown) return;
      setCol(sampleCol()); shown = late = true; app.go("home");
    }).then(function (r) {
      loaded = r;
      if (r.mode === "db" && r.data && typeof r.data === "object") {
        var was = app.mounts || 0;
        setCol(new K.Col(r.data)); app.go("home");
        if (late) toastSoon("Your collection has loaded from your Claude account.", was);
        return;
      }
      if (r.mode === "db" && r.data === "empty") {
        return Store.legacy().then(function (old) {
          if (old) { setCol(migrate(old)); Store.saveAll(app.col); app.toast("Your decks from the earlier version are here, now scheduled with FSRS."); }
          else if (!shown) setCol(sampleCol());
          else if (late && !app.col.d.sample) Store.saveAll(app.col); // changed while the account was slow
          app.go("home");
        });
      }
      if (!shown) { setCol(sampleCol()); app.go("home"); }
      if (r.mode === "unread") toastSoon(UNREAD);
    }).then(function () {
      return applyInbox(loaded && loaded.map);
    }).then(function () {
      // a daily copy of the collection, once start-up has settled
      setTimeout(function () { idle(function () { Store.daily(app.col); }); }, 12000);
      app.sync = new Sync(app);
      app.sync.connect().then(function (/** @type {boolean} */ ok) {
        if (ok && app.settings().autoSync !== false && !G.OSR_NO_AUTOSYNC) app.runSync({ quiet: true });
      });
      app.dictation = G.claudeUse("dictation");
      app.dictation.then(function (d) {
        app.dict = d; app.hasDictation = !!d;
        if (!d) return;
        // One set of listeners; whichever screen is listening gets the words.
        d.onPartial(function (e) { if (app.dictSink) app.dictSink("partial", e.text); });
        d.onFinal(function (e) { if (app.dictSink) app.dictSink("final", e.text); });
        d.onState(function (e) { if (app.dictSink) app.dictSink("state", e.state); });
      });
      if (app.studyLab && app.studyLab.checkMonthlyOptimize) app.studyLab.checkMonthlyOptimize(app.col);
      if (app.studyLab && app.studyLab.reminders) app.studyLab.reminders.start(app);
      app.changed();
    }).catch(function (e) {
      // Say so rather than wait for ever; nothing is saved from a failed start.
      T("start-up failed: " + ((e && (e.stack || e.message)) || e));
      var m = document.getElementById("bootmsg"), bt = document.getElementById("boot");
      if (m && bt && !bt.hidden) m.textContent = "Your decks couldn't be opened. Nothing was changed. Close the app and open it again; if this keeps happening, the details are below.";
    });
  };
  // The account answered but its decks couldn't be read: nothing is saved to it
  // (what's open may be the example decks or an old browser copy) until a retry
  // has read it. The decks list shows this with a Retry button.
  var UNREAD = "Couldn't load your account. Changes stay on this device until it loads.";
  app.accountUnread = function () { return Store.S.mode === "unread"; };
  app.retryAccount = function (/** @type {boolean} */ quiet) {
    if (!app.accountUnread()) return Promise.resolve(false);
    if (!quiet) app.toast("Loading your account…", "progress");
    return Store.retry().then(function (r) {
      if (!app.accountUnread()) return false;
      var was = app.mounts || 0;
      if (r.data && typeof r.data === "object") {
        setCol(new K.Col(r.data)); Store.allow(); app.go("home");
        toastSoon("Your collection has loaded from your Claude account.", was);
        return applyInbox(r.map).then(function () { return true; });
      }
      if (r.data === "empty") {
        // Really empty: nothing there to overwrite, so what's open here goes up.
        return Store.legacy().then(function (old) {
          if (old) { setCol(migrate(old)); Store.allow(); Store.saveAll(app.col); app.go("home"); toastSoon("Your decks from the earlier version are here, now scheduled with FSRS.", was); return true; }
          Store.allow();
          if (!app.col.d.sample) Store.saveAll(app.col);
          app.toast("Your account is connected; changes are saved to it now.");
          return true;
        });
      }
      if (!quiet) app.toast("Still couldn't load your account. Changes stay on this device; try again in a moment.", "error");
      return false;
    });
  };
  G.addEventListener("online", function () { if (app.accountUnread()) app.retryAccount(true); });
  // Another tab or window has saved since this one read the collection: open
  // what it saved before anything can be done here.
  /** @type {boolean} */ var rereading = false;
  function catchUp() {
    if (rereading || !app.col || !Store.outdated()) return;
    if (app.sync && app.sync.busy) { G.location.reload(); return; } // half a sync can't move to another copy
    rereading = true;
    var old = app.col, page = app.page, args = app.args, rev = app.review, was = app.mounts;
    document.body.inert = true;
    old.retired = true; // it saves nothing more, even while the new copy is being read
    Store.reread().then(function (/** @type {any} */ data) {
      var missed = Store.S.missed; Store.S.missed = false;
      if (!data) { old.retired = false; if (missed) app.save(); return; }
      leavePanel(); // keeps what's typed on the Add page
      app.review = null;
      setCol(opened(data));
      if (page !== "review") app.go(page, args);
      else {
        var nx = rev && !rev.custom && app.col.deck[rev.did] && app.col.nextCard(rev.did);
        if (nx && nx.card) {
          app.review = { did: rev.did, total: 0, card: null, state: "question", shownAt: 0, tutor: null };
          app.go("review", { name: app.col.deck[rev.did].name, counts: nx.counts });
        } else app.go("home");
      }
      toastSoon("Updated with your changes from another window.", was);
    }).catch(function () { G.location.reload(); }).finally(function () {
      rereading = false; document.body.inert = false;
      catchUp(); // it may have saved again meanwhile
    });
  }
  Store.S.onOutdated = catchUp;
  ["focus", "pointerdown", "keydown"].forEach(function (type) { G.addEventListener(type, catchUp, true); });
  G.addEventListener("storage", function () { if (!document.hidden && document.hasFocus()) catchUp(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) catchUp(); });
  // An app left open past the start of a new day (4 am unless changed): bring back the
  // cards hidden until tomorrow, show today's numbers, and do what a fresh start would.
  /** @type {number|null} */ var openDay = null;
  function newDay() {
    if (!app.col || !app.ready || document.hidden || K.today() === openDay) return;
    var first = openDay === null;
    openDay = K.today();
    if (first) return;
    app.col.unburyOld(); app.col.touchView();
    if (app.page === "home" || app.page === "stats") app.go(app.page, app.args);
    idle(function () { Store.daily(app.col); });
    if (app.page !== "review" && app.sync && app.sync.state === "on" && !app.sync.busy && app.settings().autoSync !== false && !G.OSR_NO_AUTOSYNC) app.runSync({ quiet: true });
  }
  setInterval(newDay, 30000);
  G.addEventListener("osr-ready", newDay);
  G.addEventListener("focus", newDay);
  document.addEventListener("visibilitychange", newDay);
  // Side by side, a window isn't hidden when you turn to the other one: save what's waiting.
  G.addEventListener("blur", function () { if (app.col && !app.col.d.sample) Store.flush(app.col); });
  // A toast lives in the page, so wait for the page that's opening.
  // Pass app.mounts to wait for the screen after the one showing now.
  /** @param {any=} after */ function toastSoon(/** @type {string} */ msg, after) {
    var tries = 0;
    (function show() { var w = app.win; if (w && (after == null || app.mounts > after) && w.OSRTabs && w.document.readyState === "complete") app.toast(msg); else if (tries++ < 50) setTimeout(show, 100); })();
  }
  // Changes a sync run elsewhere left in the account (cloud/README.md).
  function applyInbox(map) {
    var I = G.OSRInbox;
    if (!map || !I || !Store.S.db) return Promise.resolve();
    return I.read(map).then(function (all) {
      // a damaged one can't be applied; the next sync sends the same work again
      var bad = all.filter(function (x) { return x.damaged; }), list = all.filter(function (x) { return !x.damaged; });
      bad.forEach(function (x) { x.keys.forEach(Store.remove); });
      if (bad.length && !list.length) { toastSoon("The last AnkiWeb sync arrived damaged, so it was left out. Run it again; nothing is lost."); return; }
      if (!list.length) return;
      var tot = { notes: 0, cards: 0, reviews: 0, settings: 0, removed: 0, kept: 0 };
      list.forEach(function (x) { var r = I.apply(app.col, x.delta); for (var k in tot) tot[k] += r[k]; });
      Store.saveAll(app.col);
      list.forEach(function (x) { x.keys.forEach(Store.remove); });
      var bits = [];
      if (tot.cards) bits.push(tot.cards.toLocaleString() + (tot.cards === 1 ? " card" : " cards"));
      if (tot.notes) bits.push(tot.notes.toLocaleString() + (tot.notes === 1 ? " note" : " notes"));
      if (tot.reviews) bits.push(tot.reviews.toLocaleString() + (tot.reviews === 1 ? " review" : " reviews"));
      var msg = "Synced with AnkiWeb while you were away" + (bits.length ? ": " + bits.join(", ") : "") + "." +
        (tot.kept ? " " + tot.kept.toLocaleString() + " you changed here since then stay as you left them, and go to Anki at the next sync." : "");
      app.go("home");
      toastSoon(msg);
    }).catch(function (e) { toastSoon("Couldn't bring in the AnkiWeb sync: " + ((e && e.message) || e)); });
  }
  app.editNote = function (/** @type {OSRNote} */ note, fields, /** @type {string[]} */ tags) {
    var C = /** @type {OSRCol} */ (this.col), before = C.d.cards.length;
    var clean = !C.dirty.meta && !Object.keys(C.dirty.notes).length && !C.d.sample;
    C.updateNote(note, fields, tags); note.fdirty = 1;
    if (!clean || C.d.cards.length !== before || !Store.saveNote(C, note)) this.save(true);
  };
  app.save = function (now, grade, /** @type {{cid: any, rid: any}|null=} */ undone) {
    if (app.col.d.sample && (app.col.d.notes.length !== SAMPLE_NOTES || app.col.d.revlog.length)) delete app.col.d.sample;
    if (app.col.d.sample) return;
    Store.save(app.col, now, grade, undone);
    if (app.studyLab && app.studyLab.reminders) app.studyLab.reminders.notifyNative(app.col);
  };
  app.storageNote = function () {
    var S = Store.S;
    if (S.mode === "pending") return "Opening your collection…";
    if (S.mode === "unread") return "Couldn't load your account, so changes stay on this device until it loads";
    if (S.error) return "Couldn't save to your account: " + S.error;
    if (S.mode === "db") return "Saved to your account";
    return S.localOk === false ? "Not saved: this browser's storage is full" : "Saved in this browser only";
  };

  // ------------------------------------------------------------ views
  function normalizeThemeMode(/** @type {string} */ v) {
    return v === "light" || v === "dark" ? v : "system";
  }
  function themeMode() {
    var s = app.settings();
    var extMode = s.onigiriExt && s.onigiriExt.onigiriThemeMode;
    var oniMode = s.onigiri && s.onigiri.onigiriThemeMode;
    var pref = s.theme;
    // Migration: if s.theme is unset or default "system" while onigiriExt holds an explicit mode, honour it.
    if ((pref !== "light" && pref !== "dark") && (extMode === "light" || extMode === "dark")) {
      pref = extMode;
      s.theme = pref;
    } else if (!pref && (oniMode === "light" || oniMode === "dark")) {
      pref = oniMode;
      s.theme = pref;
    }
    pref = normalizeThemeMode(pref);
    if (s.onigiriExt && s.onigiriExt.onigiriThemeMode !== pref) s.onigiriExt.onigiriThemeMode = pref;
    return pref;
  }
  function theme() {
    var pref = themeMode();
    if (pref === "light" || pref === "dark") return pref;
    var t = document.documentElement.getAttribute("data-theme");
    return t === "light" || t === "dark" ? t : null;
  }
  app.themeMode = themeMode;
  app.setThemeMode = function (mode) {
    var s = app.settings();
    var m = normalizeThemeMode(mode);
    s.theme = m;
    s.onigiriExt = s.onigiriExt || {};
    s.onigiriExt.onigiriThemeMode = m;
    if (app.col) app.col.touchView();
    app.save();
    app.applyLook();
    try { G.dispatchEvent(new CustomEvent("osr-theme-mode-changed", { detail: { mode: m } })); } catch (e) {}
    return m;
  };
  app.cfg = function () {
    var s = app.settings(), c = Pg.cfg(s.useOnigiri === false ? null : s.onigiri, s.look, Store.image("wallpaper"), s.onigiriExt);
    if (c.image) c.tone = wallTone(c.image);
    return c;
  };
  // The wallpaper's tone (its darkest and brightest tenth), sampled in
  // Appearance (look.js) when the picture is chosen; it sets the scrim.
  function wallTone(img) {
    try { var t = JSON.parse(Store.image("wallpaper-tone")); return t.n === img.length ? t : null; } catch (e) { return null; }
  }
  app.theme = theme;
  app.image = function (n) { return Store.image(n); };
  app.setImage = function (n, data) { Store.setImage(n, data); };
  // Put a changed look on the screen now, without reloading it.
  app.applyLook = function () {
    var c = app.cfg(), th = theme();
    if (th) document.documentElement.dataset.rfTheme = th; else delete document.documentElement.dataset.rfTheme;
    var w = app.win; if (!w || !w.document) return;
    var d = w.document.documentElement, st = w.document.getElementById("osr-look");
    // writing it again, even unchanged, restyles the whole page
    var css = Pg.style(c, th); if (st && st.textContent !== css) st.textContent = css;
    if (th) d.dataset.rfTheme = th; else delete d.dataset.rfTheme;
    if (w.document.body && w.document.body.classList.contains("card")) {
      var dark = nightMode(w);
      w.document.body.classList.toggle("nightMode", dark);
      w.document.body.classList.toggle("night_mode", dark);
    }
    if (c.image && (app.page === "home" || app.page === "congrats")) d.dataset.rfBackground = "image"; else delete d.dataset.rfBackground;
  };
  function idle(/** @type {(...args: any[]) => any} */ fn) {
    if (G.requestIdleCallback) G.requestIdleCallback(fn, { timeout: 1500 });
    else setTimeout(fn, 80);
  }
  /** @type {any} */ var shell, navigation = 0, press = 0, visited = /** @type {Record<string, any>} */ ({});
  function currentShell() {
    return shell && shell.win === app.win && shell.col === app.col && shell.tree === app.col.treeCounts() &&
      shell.did === app.col.d.conf.curDeck && shell.style === Pg.style(app.cfg(), theme());
  }
  app.prepare = function (/** @type {string} */ page) {
    var owner = shell;
    idle(function () {
      if (!owner || shell !== owner || app.page === "review" || !currentShell()) return;
      if (page === "card") prepareCard(null);
      else owner.win.OSRTabs.prepare(page);
    });
  };
  // Give the browser a paint before doing the work. A later press, keyboard
  // navigation or a collection replacement supersedes a queued action.
  app.press = function (cmd, w) {
    var token = ++press;
    if (destination(cmd) && w.__baSetActive) {
      w.__baSetActive(cmd);
      if (destination(cmd) === app.page && currentShell()) {
        w.document.documentElement.classList.remove("osr-pressed");
        return;
      }
    }
    w.document.documentElement.classList.add("osr-pressed");
    G.requestAnimationFrame(function () {
      setTimeout(function () {
        if (token !== press || w !== app.win) return;
        w.document.documentElement.classList.remove("osr-pressed");
        app.cmd(cmd, w);
      }, 0);
    });
  };
  var positions = Object.create(null), warmGeneration = 0;
  /** @param {any=} hide */ function leavePanel(hide) {
    var tabs = app.win && app.win.OSRTabs;
    if (tabs && tabs.leavePanel) tabs.leavePanel(hide);
  }
  app.go = function (/** @type {string} */ page, args) {
    leavePanel();
    if (!app.mounts && page === "home") page = router.initial();
    if (page === "options" && (!args || !app.col || !app.col.deck[args.did])) page = "home";
    if (app.win && app.mounts) {
      var tw = app.win.document.querySelector(".osr-tablewrap");
      positions[app.page] = { y: app.win.scrollY, table: tw && tw.scrollTop };
    }
    if (!app.mounts) T("open " + page);
    if (!app.col) return;
    if (page !== "review" && app.review) {
      if (args && args.back === "review") {
        clearTimeout(auto.timer); clearInterval(auto.tick); app.stopAudio();
        if (app.review.card) app.review.front = app.review.card.id;
      } else app.endReview();
    }
    var id = ++navigation, c = app.cfg(), th = theme(), spec;
    press++;
    if (app.win && app.win.document) app.win.document.documentElement.classList.remove("osr-pressed");
    var shared = usesShell(page);
    var reuse = shared && currentShell() && (page !== app.page || page === "home");
    var first = shared && !reuse;
    if (reuse) spec = null;
    else if (first) spec = Pg.home(app.col, c, th);
    else if (page === "congrats") spec = Pg.congrats(app.col, c, th, args.did);
    else if (page === "review") spec = Pg.reviewer(app.col, c, th, args.name, args.counts);
    else spec = Pg.tab(app.col, c, th, page, args);
    if (spec) {
      shell = null;
      var owner = first ? { col: app.col, tree: app.col.treeCounts(), did: app.col.d.conf.curDeck, style: spec.style } : null;
      spec.after = function (w) {
        if (id !== navigation) return;
        if (owner) { shell = owner; owner.win = w; }
        if (owner && page !== "home") {
          w.OSRTabs.switchPanel(page, args || {});
          app.mounted(w, page, args, false, true);
        } else app.mounted(w, page, args);
      };
    }
    app.page = page; app.args = args || {};
    router.commit(page, !app.mounts);
    if (reuse) {
      app.win.document.documentElement.classList.toggle("osr-return", !!visited[page]);
      app.win.OSRTabs.switchPanel(page, app.args);
      app.mounted(app.win, page, args, true);
    } else view.show(spec, /** @type {any} */ (app));
  };
  // If the app hasn't opened after 8 seconds, show what happened and keep a
  // copy in the account, so a stuck start can be looked into.
  function watchBoot() {
    var t0 = Date.now(), saved = 0;
    (function tick() {
      var bt = document.getElementById("boot"), el = document.getElementById("bootdiag");
      if (!bt || bt.hidden) return;
      var secs = (Date.now() - t0) / 1000;
      if (secs >= 8 && el) {
        if (el.hidden) { T("still on the loading screen"); el.hidden = false; }
        el.textContent = "This is taking too long. What happened so far:\n" + G.OSRTrace.map(function (x) { return (x[0] / 1000).toFixed(1) + "s  " + x[1]; }).join("\n");
        if ((secs >= 9 && !saved) || (secs >= 25 && saved === 1)) { saved++; saveReport(); }
      }
      setTimeout(tick, 1000);
    })();
  }
  function saveReport() {
    var S = Store.S, key = app.reportKey = app.reportKey || "diag-" + Date.now().toString(36);
    if (!S.db || !S.base) { T("report not saved: the account hasn't answered"); return; }
    var data = { at: Date.now(), build: G.OSR_BUILD || "", ua: navigator.userAgent, trace: G.OSRTrace.map(function (x) { return x[0] + " " + x[1]; }) };
    try {
      Promise.resolve(S.db.collection(S.base).doc(key).set(data)).then(function () { T("report saved to the account"); }, function (e) { T("report not saved: " + ((e && e.message) || e)); });
    } catch (e) { T("report not saved: " + e.message); }
  }
  app.bundle = function (page) { return (G.OSRBundles || {})[page] || null; };
  app.mounted = function (w, /** @type {string} */ page, args, reused, switched) {
    if (!app.mounts) T("opened " + page);
    app.win = w; app.mounts = (app.mounts || 0) + 1;
    var boot = document.getElementById("boot");
    if (boot) boot.hidden = true;
    if (!reused) {
      w.document.documentElement.classList.toggle("osr-return", !!visited[page]);
      if (!switched && w.OSRTabs) w.OSRTabs.mount(page, args || {});
    }
    visited[page] = true;
    var pos = positions[page];
    if (pos && pos.table && !(args && (args.q != null || args.edit))) {
      var table = w.document.querySelector(".osr-tablewrap");
      if (table) { if (table.hasAttribute("aria-busy")) table._restore = pos.table; table.scrollTop = pos.table; }
    }
    w.scrollTo(0, pos ? pos.y : 0);
    if (page === "home") {
      if (w.__osrRows) w.__osrRows();
      var source = app.col;
      var job = ++warmGeneration;
      idle(function warm() {
        if (job !== warmGeneration) return;
        if (source !== app.col || app.page === "review") return;
        if (!source.indexBatch(250)) setTimeout(warm, 8);
      });
    }
    if (page === "review") { app.showQuestion(); if (G.OSROnigiri && G.OSROnigiri.focusDango) G.OSROnigiri.focusDango.resetSession(); }
    if (page === "congrats" && args && args.drill) app.studyLab.finish(w.document, args.drill);
    if (G.OSROnigiri && G.OSROnigiri.applyChrome) G.OSROnigiri.applyChrome(w);
    app.refreshChrome(true);
    var id = navigation;
    G.requestAnimationFrame(function () {
      setTimeout(function () {
        if (id !== navigation) return;
        if (shell && page === "home") {
          app.prepare("card"); app.prepare("browse"); app.prepare("stats");
        }
      }, 0);
    });
    if (!app.ready) {
      app.ready = true;
      G.dispatchEvent(new Event("osr-ready"));
    }
  };
  // Live bits on whatever screen is showing.
  app.refreshChrome = function (mounted) {
    var w = app.win; if (!w || !app.col) return;
    if (w.__baSetSync) {
      var pend = app.sync && app.sync.state === "on" ? app.sync.pendingCount() : 0;
      w.__baSetSync(app.sync && app.sync.busy ? "active" : pend ? "pending" : "");
    }
    if (w.OSRTabs && mounted !== true) w.OSRTabs.refresh();
  };
  // ------------------------------------------------------------ offline
  // Browsers word a failed request differently ("Failed to fetch" in Chrome,
  // "Load failed" in Safari, "NetworkError…" in Firefox). Say it once, plainly.
  var NET = /failed to fetch|load failed|networkerror|network connection was lost|internet connection appears to be offline|err_internet_disconnected|err_network_changed|err_name_not_resolved|could not connect to the server/i;
  app.offline = function () { return !!(G.navigator && G.navigator.onLine === false); };
  // Read a file the user picked as text, refusing binaries: a PDF, Word file or
  // image read with file.text() is noise, and must never reach a prompt.
  var BINARY_EXT = /\.(pdf|docx?|pptx?|xlsx?|odt|ods|odp|rtf|pages|key|numbers|epub|zip|apkg|colpkg|gz|7z|rar|mp3|m4a|wav|mp4|mov|png|jpe?g|gif|webp|heic|bmp|tiff?)$/i;
  app.binaryText = function (/** @type {string} */ text) {
    var t = String(text || "").slice(0, 8192), bad = 0;
    if (t.indexOf("\u0000") >= 0) return true;
    for (var i = 0; i < t.length; i++) { var c = t.charCodeAt(i); if (c === 0xfffd || (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12)) bad++; }
    return t.length > 0 && bad / t.length > 0.02;
  };
  app.readTextFile = function (/** @type {File} */ file) {
    var name = (file && file.name) || "file";
    if (BINARY_EXT.test(name)) {
      var kind = /\.pdf$/i.test(name) ? "PDF" : /\.docx?$/i.test(name) ? "Word" : "binary";
      return Promise.reject(new Error("This page can't read " + kind + " files here. Copy the text out of " + name + " and paste it, or save it as .txt."));
    }
    return file.text().then(function (t) {
      if (app.binaryText(t)) throw new Error(name + " isn't plain text. Copy its text and paste it, or save it as .txt.");
      return t;
    });
  };
  app.isNetError = function (e) {
    var m = typeof e === "string" ? e : e && (e.message || e.code) || "";
    return NET.test(String(m)) || (app.offline() && !!e && (e.name === "TypeError" || e.name === "AbortError"));
  };
  app.netText = function (what) {
    return app.offline()
      ? "You're offline, so " + (what || "this") + " has to wait. Studying keeps working and everything is saved here."
      : "Couldn't reach " + (what || "the server") + ". Check your connection and try again.";
  };
  app.toast = function (/** @type {string} */ msg, kind) {
    if (typeof msg === "string" && NET.test(msg)) msg = app.netText();
    var w = app.win;
    if (w && w.OSRTabs) return w.OSRTabs.toast(msg, kind);
    var b = document.getElementById("bootmsg"); if (b) b.textContent = msg;
  };
  app.standing = function () { return Pg.standing(app.col, app.cfg()); };

  // ------------------------------------------------------------ commands
  function dispatchCommand(cmd, w) {
    /** @type {any} */ var m;
    if (cmd.indexOf("ba:") === 0) cmd = cmd.slice(3);
    if (destination(cmd)) {
      if (app.page === "review" && cmd === "decks" && G.OSROnigiri && G.OSROnigiri.focusDango) {
        if (typeof G.OSROnigiri.openFocusDangoGuard === "function") {
          var fdCfg = G.OSROnigiri.getConfig().focus_dango || {};
          if (fdCfg.enabled) {
            G.OSROnigiri.openFocusDangoGuard(function () { app.go(destination(cmd), {}); });
            return true;
          }
        }
        var check = G.OSROnigiri.focusDango.checkExit();
        if (!check.allow) {
          if (w && w.OSRTabs && w.OSRTabs.showFocusDangoLock) {
            w.OSRTabs.showFocusDangoLock(check, function () { app.go(destination(cmd), {}); });
            return true;
          }
          app.toast(check.message + (check.attemptsLeft ? " (" + check.attemptsLeft + " tries left)" : ""));
          return true;
        }
      }
      app.go(destination(cmd), {});
      return true;
    }
    if ((m = /^open:(\d+)$/.exec(cmd)) || (m = /^study:(\d+)$/.exec(cmd))) { app.study(+m[1]); return true; }
    if ((m = /^create:(.*)$/.exec(cmd))) {
      var name = m[1]; try { name = decodeURIComponent(name); } catch (e) {} name = name.trim(); if (!name) return true;
      var did = app.col.deckId(name, true); app.col.d.conf.curDeck = did; app.save(); app.go("home"); return true;
    }
    if (cmd === "sync") { app.runSync({}); return true; }
    if (cmd === "mistakes") { if (app.mistakesSession) app.mistakesSession(null); return true; }
    if ((m = /^mistakes:(\d+)$/.exec(cmd))) { if (app.mistakesSession) app.mistakesSession(+m[1]); return true; }
    if (cmd === "filtered") { if (w && w.OSRTabs && w.OSRTabs.filteredDialog) w.OSRTabs.filteredDialog(null); return true; }
    if (cmd === "checkdb") { var rep = app.col.checkDatabase(); app.save(); app.toast(rep.length ? rep.join("; ") + "." : "Database checked: nothing needed fixing."); return true; }
    if ((m = /^donut-open:(\w+)$/.exec(cmd))) {
      var q = { new: "is:new", learning: "is:learn -is:review -is:suspended", relearning: "is:learn is:review -is:suspended", young: "-is:new -is:learn -is:suspended prop:ivl<21", mature: "-is:new -is:learn -is:suspended prop:ivl>=21" }[m[1]] || "";
      app.go("browse", { q: q }); return true;
    }
    if ((m = /^task-add:(.*)$/.exec(cmd))) { var tx = decodeURIComponent(m[1]).trim().slice(0, 200); if (tx) { app.col.d.tasks.push({ id: Math.random().toString(16).slice(2, 10), text: tx, done: false }); app.col.touch(); app.save(); } app.pushTasks(); return true; }
    if ((m = /^task-toggle:(\w+)$/.exec(cmd))) { app.col.d.tasks.forEach(function (t) { if (t.id === m[1]) t.done = !t.done; }); app.col.touch(); app.save(); app.pushTasks(); return true; }
    if ((m = /^task-remove:(\w+)$/.exec(cmd))) { app.col.d.tasks = app.col.d.tasks.filter(function (t) { return t.id !== m[1]; }); app.col.touch(); app.save(); app.pushTasks(); return true; }
    if ((m = /^deck:collapse:(\d+):([01])$/.exec(cmd))) { var cl = app.col.d.conf.collapsed = app.col.d.conf.collapsed || {}; if (m[2] === "1") cl[m[1]] = 1; else delete cl[m[1]]; app.col.touchView(); app.save(); return true; }
    if ((m = /^deck:reparent:(\d+):(\d*)$/.exec(cmd))) { try { app.col.reparent(+m[1], m[2] ? +m[2] : 0); app.save(); } catch (e) { app.toast(e.message); } app.go("home"); return true; }
    if ((m = /^deck:rename-to:(\d+):(.*)$/.exec(cmd))) {
      var dk = app.col.deck[+m[1]]; if (!dk) return true;
      var leaf = decodeURIComponent(m[2]).trim(), parts = dk.name.split("::"); parts[parts.length - 1] = leaf;
      try { app.col.renameDeck(dk.id, parts.join("::")); app.save(); } catch (e) { app.toast(e.message); }
      app.go(app.page === "congrats" ? "home" : app.page, app.args); return true;
    }
    if ((m = /^deck:(rename|options|export|delete|change-icon|addon-actions|rebuild|empty|move|hidden|hide-deck|unhide-deck|exam):(\d+)$/.exec(cmd))) { app.deckAction(m[1], +m[2]); return true; }
    if (cmd.indexOf("onigiri_ctx_change_icon:") === 0) return true;
    if ((m = /^cmdk-search:(\d+):(.*)$/.exec(cmd))) { app.cmdkSearch(+m[1], decodeURIComponent(m[2]), w); return true; }
    if ((m = /^cmdk-do:(.*)$/.exec(cmd))) { app.cmdkDo(m[1]); return true; }
    if (cmd === "cmdk-open") { if (w.__baCmdkOpen) w.__baCmdkOpen(); return true; }
    if (cmd === "cmdk-closed") return true;
    if (cmd === "customStudy") { if (w.OSRTabs) w.OSRTabs.customStudy(app.args && app.args.did); return true; }
    // reviewer
    if (cmd === "ans") { app.showAnswer(); return true; }
    if ((m = /^ease([1-4])$/.exec(cmd))) { app.answer(+m[1]); return true; }
    if (cmd === "edit") { if (w.__baEnterEdit) w.__baEnterEdit(); return true; }
    if (cmd === "hidden-decks:show" || cmd === "hidden-decks:hide") { app.col.d.conf.showHiddenDecks = cmd === "hidden-decks:show"; app.col.touch(); app.save(); app.go("home"); return true; }
    if (cmd === "hide") { if (w.OSRTabs && w.OSRTabs.hideMenu) w.OSRTabs.hideMenu(); return true; }
    if (cmd === "more") { if (w.OSRTabs) w.OSRTabs.moreMenu(); return true; }
    if (cmd === "osr:tutor") { if (w.OSRTabs) w.OSRTabs.toggleTutor(); return true; }
    if ((m = /^edit-save:([\s\S]*)$/.exec(cmd))) { app.saveInlineEdit(m[1]); return true; }
    if (cmd.indexOf("edit-full") === 0) { var rc = app.review && app.review.card; if (rc) app.go("browse", { q: "nid:" + rc.nid, edit: rc.id, back: "review" }); return true; }
    if (cmd.indexOf("edit-state") === 0 || cmd === "embed-ready") return true;
    if ((m = /^ready:(inbox|warm_up|today|cool_down)$/.exec(cmd))) { app.studyReady(m[1]); return true; }
    if (cmd.indexOf("ready:") === 0) return true;
    return false;
  };
  // Onigiri's "Ready to go" shortcuts: study the deck named like
  // "Onigiri Ready — Warm up" (any dash, any parent deck). A filtered one is
  // rebuilt first, as Onigiri does.
  var READY = { inbox: "inbox", warm_up: "warm ?-?up", today: "today", cool_down: "cool ?-?down" };
  app.studyReady = function (key) {
    var re = new RegExp("^onigiri ready\\s*[\u2014\u2013:-]+\\s*" + READY[key] + "$", "i"), loose = new RegExp("^" + READY[key] + "$", "i");
    var decks = app.col.d.decks, /** @type {any} */ dk = null;
    decks.forEach(function (d) { if (!dk && re.test(d.name.split("::").pop().trim())) dk = d; });
    if (!dk) decks.forEach(function (d) { if (!dk && loose.test(d.name.split("::").pop().trim()) && /onigiri ready/i.test(d.name)) dk = d; });
    var label = { inbox: "Inbox", warm_up: "Warm up", today: "Today", cool_down: "Cool-Down" }[key];
    if (!dk) { app.toast("There’s no “Onigiri Ready — " + label + "” deck yet. Sync it from Anki, or make one with that name."); return; }
    if (dk.dyn) { app.col.rebuildDyn(dk.id); app.save(); }
    app.study(dk.id);
  };
  app.pushTasks = function () { if (app.win && app.win.__baSetTasks) app.win.__baSetTasks(app.col.d.tasks); };
  app.deckAction = function (action, /** @type {OSRDid} */ did) {
    var w = app.win, dk = app.col.deck[did]; if (!dk) return;
    if (action === "rename") { if (w.__adStartDeckRename) w.__adStartDeckRename(did); return; }
    if (action === "options") { if (dk.dyn && w.OSRTabs && w.OSRTabs.filteredDialog) w.OSRTabs.filteredDialog(did); else app.go("options", { did: did }); return; }
    if (action === "rebuild" && dk.dyn) { var nb = app.col.rebuildDyn(did); app.save(); app.go("home"); app.toast(nb + " card" + (nb === 1 ? "" : "s") + " gathered."); return; }
    if (action === "empty" && dk.dyn) { app.col.emptyDyn(did); app.col.touch(); app.save(); app.go("home"); app.toast("Filtered deck emptied."); return; }
    if (action === "move") { if (w.OSRTabs && w.OSRTabs.moveDeck) w.OSRTabs.moveDeck(did); return; }
    if (action === "export") { if (w.OSRTabs) w.OSRTabs.exportDeck(did); return; }
    if (action === "hide-deck" || action === "unhide-deck") {
      var on = action === "hide-deck"; app.col.setDeckHidden(did, on); app.save(); app.go("home");
      var short = dk.name.split("::").pop();
      if (on) { var wt = app.win && app.win.OSRTabs; var m = "“" + short + "” is hidden. It won’t show in the deck list or when you study its parent deck.";
        if (wt) wt.toast(m, "", { label: "Undo", fn: function () { app.col.setDeckHidden(did, false); app.save(); app.go("home"); } }); else app.toast(m); }
      else app.toast("“" + short + "” is back in the deck list.");
      return;
    }
    if (action === "exam") { app.go("exam", { did: did }); return; }
    if (action === "hidden") { app.go("browse", { q: '"deck:' + dk.name.replace(/[\\"*_]/g, function (x) { return "\\" + x; }) + '" (is:suspended OR is:buried)' }); return; }
    if (action === "delete") {
      var sub = app.col.subtreeIds(did), n = app.col.d.cards.filter(function (/** @type {OSRCard} */ c) { return sub[c.did]; }).length;
      w.OSRTabs.confirm("Delete “" + dk.name + "”?", n ? "Its " + n.toLocaleString() + " card" + (n === 1 ? "" : "s") + " go too" + (dk.anki ? ", from Anki as well when you next sync." : ".") : "It has no cards.", "Delete deck", function () {
        app.col.deleteDeck(did); app.save(); app.go("home"); app.toast("Deck deleted.");
      }, true);
      return;
    }
    app.toast("That's an Anki action; use it in Anki.");
  };

  // ------------------------------------------------------------ cmd-K
  app.cmdkSearch = function (seq, /** @type {string} */ q, w) {
    var col = /** @type {OSRCol} */ (app.col), ql = q.toLowerCase().trim(), sections = [];
    var acts = [["decks", "Decks", "Go to your deck list", "home"], ["add", "Add cards", "Write a note or make cards with AI", "add"], ["browse", "Browse", "Search and edit cards", "browse"],
      ["stats", "Statistics", "Reviews, forecast and retention", "stats"], ["mistakes", "Review mistakes", "Re-quiz the cards you got wrong lately", "flag"], ["exam", "Exam practice", "A timed practice paper from your cards", "card"], ["reading", "Incremental reading", "Read sources a passage at a time and make cards", "card"], ["sync", "Sync with Anki", "Send reviews, get Anki's changes", "sync"], ["settings", "Settings", "Model, studying, Anki link", "settings"], ["profile", "Profile", "Your name, photo, level and milestones", "user"], ["appearance", "Appearance", "Colours, wallpaper and fonts", "palette"],
      ["import", "Import", "Text, CSV or a backup", "import"], ["undo", "Undo", "Undo the last answer", "undo"],
      ["filtered", "Create filtered deck", "Study cards from a search", "deck"], ["notetypes", "Note types", "Fields, card templates and styling", "settings"], ["checkdb", "Check database", "Find and fix problems", "settings"]];
    var items = acts.filter(function (a) { return !ql || (a[1] + " " + a[2]).toLowerCase().indexOf(ql) >= 0; }).slice(0, 6)
      .map(function (a) { return { do: "action:" + a[0], title: a[1], sub: a[2], icon: a[3], chip: "Action" }; });
    if (items.length) sections.push({ title: "Actions", items: items });
    var tc = col.treeCounts();
    // "3 due · 6 new", or only the part that isn't zero ("0 due" hid new cards)
    var deckMeta = function (c) { var due = (c.review || 0) + (c.learn || 0), nw = c.new || 0, out = []; if (due) out.push(due + " due"); if (nw) out.push(nw + " new"); return out.join(" · ") || "Nothing due"; };
    var decks = col.decksSorted().filter(function (d) { return !ql || d.name.toLowerCase().indexOf(ql) >= 0; }).slice(0, 8).map(function (d) {
      var c = tc[d.id] || {}; return { do: "deck:" + d.id, title: d.name.split("::").pop(), sub: d.name.indexOf("::") > 0 ? d.name : "", meta: deckMeta(c), icon: "deck" };
    });
    if (decks.length) sections.push({ title: "Decks", items: decks });
    if (ql.length >= 2) {
      var cards = [];
      for (var i = 0; i < col.d.notes.length && cards.length < 8; i++) {
        var n = col.d.notes[i], entry = col.indexNote(n), txt = entry.summary;
        var at = entry.lower.indexOf(ql);
        if (at >= 0) { var cs = col.cardsOf[n.id] || []; if (cs[0]) cards.push({ do: "card:" + cs[0].id, title: K.stripHtml(n.f[0]).slice(0, 90), sub: txt.slice(Math.max(0, at - 30), at + 60), icon: "card" }); }
      }
      if (cards.length) sections.push({ title: "Cards", items: cards });
      var tg = col.allTags().map(function (t) { return t.tag; }).filter(function (/** @type {string} */ t) { return t.toLowerCase().indexOf(ql) >= 0; }).slice(0, 5).map(function (t) { return { do: "tag:" + encodeURIComponent(t), title: t, icon: "tag" }; });
      if (tg.length) sections.push({ title: "Tags", items: tg });
      sections.push({ title: "Search", items: [{ do: "search:" + encodeURIComponent(q), title: "Search cards for “" + q + "”", icon: "search" }] });
    }
    if (w.__baCmdkResults) w.__baCmdkResults({ seq: seq, q: q, sections: sections });
  };
  app.cmdkDo = function (/** @type {string} */ raw) {
    var m = /^(\w+):(.*)$/.exec(raw); if (!m) return;
    if (app.win && app.win.__baCmdkClose) app.win.__baCmdkClose();
    if (m[1] === "action") { if (m[2] === "undo") return app.undo(); return app.cmd(m[2], app.win); }
    if (m[1] === "deck") return app.study(+m[2]);
    if (m[1] === "card") { var c = app.col.card[+m[2]]; return app.go("browse", { q: "nid:" + (c ? c.nid : ""), edit: +m[2] }); }
    if (m[1] === "tag") return app.go("browse", { q: "tag:" + decodeURIComponent(m[2]) });
    if (m[1] === "search") return app.go("browse", { q: decodeURIComponent(m[2]) });
  };

  // ------------------------------------------------------------ reviewer
  app.study = function (/** @type {OSRDid} */ did) {
    if (!app.col.deck[did]) return;
    var s = app.settings();
    s.recentDecks = [did].concat((s.recentDecks || []).filter(function (id) { return id !== did; })).slice(0, 4);
    app.col.touchView(); app.save();
    if (app.col.d.conf.curDeck !== did) {
      app.col.d.conf.curDeck = did; app.col.touchView(); app.save(true);
    }
    var nx = app.col.nextCard(did);
    if (!nx.card) { app.go("congrats", { did: did }); return; }
    app.review = { did: did, total: 0, card: null, state: "question", shownAt: 0, tutor: null };
    app.go("review", { name: app.col.deck[did].name, counts: nx.counts });
  };
  // Custom study: a fixed list of cards, answered with the normal scheduler.
  // Third arg can be boolean `practice` or `{ practice, concept, title }`.
  app.customSession = function (/** @type {OSRDid} */ did, /** @type {number[]} */ cids, opts) {
    var isObj = opts && typeof opts === "object";
    var practice = isObj ? !!opts.practice : opts === true;
    var concept = isObj ? (opts.concept || "") : "";
    var title = isObj && opts.title ? opts.title : (concept ? concept + " (concept review)" : (app.col.deck[did] ? app.col.deck[did].name + " (custom)" : "Custom study"));
    app.review = { did: did, total: cids.length, card: null, state: "question", custom: cids.slice(), seen: {}, practice: practice, concept: concept };
    app.go("review", { name: title, counts: app.col.counts(did) });
  };
  function customNext(r) {
    var col = /** @type {OSRCol} */ (app.col), now = K.nowS(), list = r.custom.map(function (id) { return col.card[id]; }).filter(Boolean);
    var lrn = list.filter(function (/** @type {OSRCard} */ c) { return c.queue === 1 && c.due <= now + 1200 && r.seen[c.id]; }).sort(function (a, b) { return a.due - b.due; })[0];
    if (lrn) return lrn;
    return list.filter(function (/** @type {OSRCard} */ c) { return !r.seen[c.id] && c.queue >= 0; })[0] || null;
  }
  app.restore = function (data) {
    leavePanel();
    if (app.win && app.win.OSRTabs) app.win.OSRTabs.captureDraft = null;
    try { G.sessionStorage.removeItem("osr:add-draft:v1"); } catch (e) {}
    var col = data ? new K.Col(data) : new K.Col();
    if (!data) col.d.settings = app.col.d.settings;
    setCol(col); Store.saveAll(col); app.go("home");
    app.toast(data ? "Backup restored." : "Everything was deleted. Anki still has its copy.");
  };
  app.endReview = function () { clearTimeout(auto.timer); clearInterval(auto.tick); app.stopAudio(); if (app.review && app.review.tutor && app.review.tutor.abort) app.review.tutor.abort.abort(); app.review = null; };
  function counts() { return app.col.counts(app.review.did); }
  app.progress = function (current) {
    var r = app.review, w = app.win, c = current || counts(), rem = c.new + c.learn + c.review;
    if (r.custom) { rem = r.custom.filter(function (id) { var x = app.col.card[id]; return x && (!r.seen[id] || (x.queue === 1 && x.due <= K.nowS() + 1200)); }).length; }
    if (rem > r.total) r.total = rem;
    var total = r.total || 1, done = Math.max(0, total - rem);
    if (w.__reforgeProgress) w.__reforgeProgress(Math.min(100, Math.floor(done * 100 / total)), done, rem);
    var set = function (/** @type {string} */ id, v) { var e = w.document.getElementById(id); if (e) e.textContent = v; };
    set("ba-rv-c-new", c.new); set("ba-rv-c-learn", c.learn); set("ba-rv-c-due", c.review);
    var kind = !r.card ? "" : r.card.type === 0 ? "new" : (r.card.type === 1 || r.card.type === 3) ? "learn" : "due";
    w.document.body.dataset.cardKind = kind;
  };
  // Prediction is a rendering hint only. The scheduler still chooses after
  // the grade, including burial, relearning, filtered and custom sessions.
  /** @type {any} */ var prepared;
  function prepareCard(r) {
    var col = /** @type {OSRCol} */ (app.col), did = r ? r.did : col.d.conf.curDeck;
    if (!col.deck[did] || (app.review || null) !== r) return;
    var card = r && r.custom ? customNext(r) : col.queue(did).list.find(function (c) {
      return !r || c !== r.card;
    });
    if (!card || (r && card === r.card)) return;
    var html = col.renderCard(card);
    var hint = prepared = { col: col, gen: col.gen, card: card, html: html, images: [] };
    // A template is inert. Don't run card scripts, play audio or contact
    // third-party image hosts for a question the learner might never see.
    var template = document.createElement("template");
    template.innerHTML = html.q;
    template.content.querySelectorAll("img[src]").forEach(function (img) {
      var src = img.getAttribute("src");
      if (/^(?:https?:|\/\/)/i.test(src)) return;
      var name = src.split("/").pop();
      try { name = decodeURIComponent(name); } catch (e) {}
      var url = /^(?:data:|blob:)/i.test(src) ? Promise.resolve(src) : mediaGet(name);
      url.then(function (u) {
        if (!u || prepared !== hint) return;
        var pic = new Image(); hint.images.push(pic); pic.src = u;
        if (pic.decode) pic.decode().catch(function () {});
      }).catch(function () {});
    });
    html.q.replace(/\[sound:([^\]]+)\]/g, function (_, /** @type {string} */ name) { mediaGet(name).catch(function () {}); });
  }
  app.showQuestion = function () {
    var r = app.review, w = app.win; if (!r || !w) return;
    var fc = r.front && app.col.card[r.front]; r.front = null;
    var nx = fc && fc.queue >= 0 && !K.isBuried(fc, K.today()) ? { card: fc } : r.custom ? { card: customNext(r) } : app.col.nextCard(r.did);
    if (!nx.card) { var did = r.did; if (r.custom) { app.review = null; app.toast(r.concept ? "Concept review done: " + r.concept + "." : r.mistakes ? "Mistakes session done." : "Custom session done."); } app.go("congrats", { did: did, drill:(r.drill || []).map(function (x) { return x.cid; }) }); return; }
    if (r.custom) r.seen[nx.card.id] = 1;
    r.confidence = null; r.lockedConfidence = false;
    r.card = nx.card; r.state = "question"; r.shownAt = Date.now(); r.tutorNote = null; r.typed = null;
    var hint = prepared;
    prepared = null;
    r.html = hint && hint.col === app.col && hint.card === nx.card && hint.gen === app.col.gen
      ? hint.html : app.col.renderCard(nx.card);
    var qa = w.document.getElementById("qa");
    w.document.body.className = "card card" + (r.card.ord + 1) + (nightMode(w) ? " nightMode night_mode" : "") + (app.settings().passFail ? " osr-passfail" : "") + (app.settings().buttonLabels !== false ? " osr-labels" : "") + (auto.on ? " osr-auto" : "");
    w.document.body.classList.toggle("osr-focus", !!app.settings().focusMode);
    qa.innerHTML = app.wrapFields(r.card, r.html.q, false);
    // Keep the question readable from the first frame.
    var tabs = w.OSRTabs;
    if (r.shownOnce && tabs && tabs.fx && !(tabs.tutorOpen && tabs.tutorOpen())) tabs.fx(qa, [{ opacity: 0.85 }, { opacity: 1 }], 120);
    r.shownOnce = true;
    app.stopAudio();
    // media first: it can rewrite the card's HTML, which would drop the scripts
    r.qSounds = app.media(qa, { side: "q", onEnter: function () { app.showAnswer(); } });
    runScripts(qa, w);
    app.studyLab.confidence(qa);
    r.qKeys = r.qSounds.map(soundKey);
    var cf = app.col.cconf(r.card), played = Promise.resolve();
    if (cf.autoplay !== false) played = app.playAll(r.qSounds); else if (!r.qSounds.length) readAloud(r.html.qText);
    startTimer(); armAuto("q", played);
    var fl = w.document.getElementById("_flag"); if (fl) { fl.hidden = !r.card.flags; fl.dataset.flag = r.card.flags || 0; }
    var mk = w.document.getElementById("_mark"); if (mk) mk.hidden = (app.col.note[r.card.nid].tags.indexOf("marked") < 0);
    if (w.__baSetEase) w.__baSetEase({}, 3, false);
    app.progress(nx.counts);
    if (w.OSRTabs) { w.OSRTabs.newCard(r.card); announce(w, false); }
    idle(function () { if (app.review === r && r.card === nx.card) prepareCard(r); });
  };
  // Answer timer and auto advance (Anki's deck options: Timers, Auto Advance).
  var auto = { on: false, timer: /** @type {ReturnType<typeof setTimeout>|undefined} */ (undefined), tick: /** @type {ReturnType<typeof setTimeout>|undefined} */ (undefined) };
  app.autoAdvance = function (on) {
    auto.on = on == null ? !auto.on : !!on; clearTimeout(auto.timer);
    var r = app.review, w = app.win;
    if (w && w.document.body) w.document.body.classList.toggle("osr-auto", auto.on);
    if (auto.on && r && r.card) {
      var cf = app.col.cconf(r.card);
      if (!(+cf.secsQ > 0) && !(+cf.secsA > 0)) app.toast("Set the seconds in this deck's options (Auto advance) first.");
      armAuto(r.state === "answer" ? "a" : "q", Promise.resolve());
    }
    return auto.on;
  };
  function armAuto(side, /** @type {Promise<void>} */ played) {
    clearTimeout(auto.timer);
    var r = app.review; if (!auto.on || !r || !r.card) return;
    var cf = app.col.cconf(r.card), secs = side === "q" ? +cf.secsQ : +cf.secsA; if (!(secs > 0)) return;
    var card = r.card, want = side === "q" ? "question" : "answer";
    (cf.waitAudio !== false ? played : Promise.resolve()).then(function () {
      if (!auto.on || app.review !== r || r.card !== card || r.state !== want) return;
      auto.timer = setTimeout(function () {
        if (!auto.on || app.review !== r || r.card !== card || r.state !== want) return;
        if (app.win.document.querySelector(".osr-selection:not([hidden]), .osr-modal .osr-passage, .osr-modal .osr-fieldrow")) {
          armAuto(side, Promise.resolve());
          return;
        }
        if (side === "q") { if (cf.questionAction === "reminder") app.toast("Time to show the answer."); else app.showAnswer(); return; }
        var a = cf.answerAction;
        if (a === "reminder") app.toast("Time to answer.");
        else if (a === "bury") { app.col.bury([card.id]); app.save(); r.state = "question"; app.showQuestion(); }
        else app.answer({ again: 1, hard: 2, good: 3 }[a] || 3);
      }, secs * 1000);
    });
  }
  function startTimer() {
    clearInterval(auto.tick);
    var w = app.win, r = app.review; if (!r || !w || !r.card) return;
    var cf = app.col.cconf(r.card), t = w.document.getElementById("osr-timer");
    if (!cf.showTimer) { if (t) t.hidden = true; return; }
    if (!t) { var host = w.document.querySelector(".ba-rv-counts"); if (!host) return; t = w.document.createElement("span"); t.id = "osr-timer"; t.className = "osr-timer"; t.setAttribute("aria-label", "Time on this card"); host.parentNode.insertBefore(t, host); }
    t.hidden = false;
    var max = cf.maxAnswerSecs || 60;
    function upd() { var sec = Math.min(max, Math.floor((Date.now() - r.shownAt) / 1000)); t.textContent = Math.floor(sec / 60) + ":" + ("0" + sec % 60).slice(-2); t.classList.toggle("over", sec >= max); }
    upd(); auto.tick = setInterval(upd, 1000);
  }
  app.wrapFields = function (/** @type {OSRCard} */ card, /** @type {string} */ html) { return html; };
  // Anki marks the reviewer body "nightMode night_mode" in dark mode, and
  // note types style their dark variant from it (.nightMode .card, ...).
  function nightMode(w) {
    var t = w.document.documentElement.dataset.rfTheme;
    return t === "dark" || (t !== "light" && !!w.matchMedia && w.matchMedia("(prefers-color-scheme: dark)").matches);
  }
  // off unless turned on: a shared deck's template must not run code beside your tokens
  function scriptsOn() { return app.settings().cardScripts === true; }
  // The host always renders sanitized markup. Scripted cards have an
  // opaque origin and no access to storage, native handlers or the parent.
  function runScripts(/** @type {HTMLElement} */ root, w) {
    if (!scriptsOn() || root.querySelector("#typeans")) return;
    var r = app.review, doc = w.document, t = doc.createElement("template");
    var raw = app.col.renderCard(r.card, { scripts:true, typed:r.typed });
    t.innerHTML = r.state === "answer" ? raw.a : raw.q;
    if (!t.content.querySelector("script")) return;
    var frame = doc.createElement("iframe");
    frame.title = "Interactive card";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.style.cssText = "border:0;width:100%;height:55vh";
    root.replaceChildren(frame);
    var images = Array.from(t.content.querySelectorAll("img[src]"));
    Promise.all(images.map(async function (img) {
      var src = img.getAttribute("src");
      if (/[:/]/.test(src)) return;
      try { var url = await mediaGet(decodeURIComponent(src)); if (url) img.src = url; } catch (_) {}
    })).then(function () {
      if (!frame.isConnected) return;
      var policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'";
      frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
        '<body class="' + doc.body.className + '"><script>var onUpdateHook=[],onShownHook=[],anki={};<\/script>' +
        t.innerHTML + "<script>(" + w.OSRTabs.bindHandlers + ")()<\/script><script>onUpdateHook.concat(onShownHook).forEach(function(f){f()})<\/script>";
    });
  }
  // The card changes without a page load or a focus move, so a screen reader is told what is on it now.
  function announce(/** @type {any} */ w, /** @type {boolean} */ answer) { w.OSRTabs.announce(answer); }
  app.showAnswer = function () {
    var r = app.review, w = app.win; if (!r || !r.card || r.state !== "question") return;
    r.state = "answer";
    var qa = w.document.getElementById("qa"), ti = qa.querySelector("input#typeans");
    if (ti) r.typed = ti.value;
    qa.innerHTML = app.col.renderCardEditable(r.card, { typed: r.typed });
    app.stopAudio();
    var all = app.media(qa, { side: "a" }), qk = r.qKeys || [];
    runScripts(qa, w);
    r.aSounds = all; r.aOnly = all.filter(function (b) { return qk.indexOf(soundKey(b)) < 0; });
    app.studyLab.link(qa,app.col.note[r.card.nid]);
    var cf = app.col.cconf(r.card), played = Promise.resolve();
    if (cf.autoplay !== false) played = app.playAll(r.aOnly); else if (!all.length) readAloud(app.col.renderCard(r.card, { typed: r.typed }).aText);
    clearInterval(auto.tick); armAuto("a", played);
    var st = app.col.nextStates(r.card, app.depthOpts(r)), lab = /** @type {Record<string, any>} */ ({});
    [1, 2, 3, 4].forEach(function (g) { lab[g] = st[g].label; });
    r.labels = lab;
    if (w.__baSetEase) w.__baSetEase(lab, r.suggest || 3, true);
    if (w.OSRTabs) { w.OSRTabs.answerShown(r.card); announce(w, true); }
  };
  // Depth of understanding the tutor found: 1 = recall only, 2 = explained why, 3 = applied or defended.
  // Recall without understanding fades faster, so a recall-only pass comes back sooner. FSRS memory is not changed.
  app.DEPTH_SCALE = 0.7;
  app.depthOpts = function (r) {
    var tn = r && r.tutorNote, rules = app.settings().tutorRules || {};
    if (!tn || tn.depth !== 1 || rules.depthSchedule === false) return null;
    return { ivlScale: app.DEPTH_SCALE };
  };
  app.answer = function (/** @type {number} */ ease) {
    var r = app.review, w = app.win; if (!r || !r.card || r.state === "answered") return;
    if (r.state !== "answer") { app.showAnswer(); return; }
    if (app.settings().passFail && (ease === 2 || ease === 4)) ease = 3;
    clearTimeout(auto.timer);
    if (w.__baEaseFx) { try { w.__baEaseFx(ease); } catch (e) {} }
    var card = r.card, tn = r.tutorNote, res = app.col.answer(card, ease, Date.now() - r.shownAt, app.depthOpts(r));
    if (res.revlog && r.confidence) res.revlog.confidence = r.confidence;
    if (res.revlog && ease <= 2) (r.drill || (r.drill = [])).push(res.revlog);
    r.state = "answered"; // until the next card shows: a second key or click is ignored
    // Only the answered note and its siblings may have changed.
    if (prepared && prepared.gen === app.col.gen - 1 && prepared.card.nid !== card.nid) prepared.gen++;
    // what the tutor sees of the session so far + record self-rating in tutorLog for the audit
    if (tn) {
      var lg = app.col.d.tutorLog || (app.col.d.tutorLog = []);
      var lastLog = lg.length && lg[lg.length - 1];
      if (lastLog && lastLog.cid === card.id && Date.now() - (lastLog.t || 0) < 600000) {
        lastLog.self = ease;
        if (tn.assisted) lastLog.assisted = true;
        if (tn.depth) lastLog.dp = tn.depth;
      } else {
        lg.push({ t: Date.now(), cid: card.id, g: tn.grade || 0, self: ease, assisted: !!tn.assisted, dp: tn.depth || 0, m: tn.missed ? String(tn.missed).slice(0, 240) : "" });
        if (lg.length > 400) lg.splice(0, lg.length - 400);
      }
    }
    (r.history || (r.history = [])).push({ front: app.cardFront(card), ease: ease, next: (r.labels || {})[ease] || "", tutored: !!tn, suggested: tn ? tn.grade : 0, depth: tn ? tn.depth || 0 : 0, summary: tn ? tn.summary : "", missed: tn ? tn.missed : "" });
    if (r.history.length > 30) r.history.shift();
    if (res.leech) app.toast("That card is a leech: it's been forgotten " + card.lapses + " times." + (card.queue === -1 ? " It's suspended." : " It's tagged leech."));
    var revMs = Date.now() - r.shownAt;
    r.suggest = null;
    // Persist every answer before yielding. Only visual updates may be coalesced.
    app.save(false, res.revlog);
    if (res.revlog && G.OSROnigiri && G.OSROnigiri.onReview) {
      try { G.OSROnigiri.onReview(card, ease, revMs); } catch (e) {}
    }
    if (app.review === r) app.showQuestion();
  };
  app.undo = function () {
    var u = app.col.undo[app.col.undo.length - 1], c = app.col.undoLast();
    if (!c) { app.toast("Nothing to undo."); return; }
    if (G.OSROnigiri && G.OSROnigiri.onUndo && u.kind !== "hide") {
      try { G.OSROnigiri.onUndo(); } catch (e) {}
    }
    app.save(false, null, u.rid ? { cid: c.id, rid: u.rid } : null); app.toast(u.kind === "hide" ? (u.before.length === 1 ? "Card is back." : u.before.length + " cards are back.") : "Undid the last answer.");
    // the card comes straight back, not wherever the queue would put it
    if (app.review && app.review.drill) app.review.drill = app.review.drill.filter(function (x) { return x.id !== u.rid; });
    if (app.review) { app.review.front = c.id; app.review.state = "question"; app.showQuestion(); } else if (u.kind !== "hide") app.study(c.did);
  };
  // Hide the card being studied: "today" (bury) or "always" (suspend), the
  // note's other cards too when note is set. Undo brings it back.
  app.hideCard = function (/** @type {string} */ mode, /** @type {OSRNote} */ note) {
    var r = app.review, card = r && r.card; if (!card) return;
    var ids = note ? (app.col.cardsOf[card.nid] || []).map(function (x) { return x.id; }) : [card.id];
    var n = app.col.hide(ids, mode); app.save();
    var what = note && n > 1 ? n + " cards" : "Card";
    var msg = mode === "always" ? what + " hidden until you unhide " + (note && n > 1 ? "them" : "it") + "." : what + " hidden until tomorrow.";
    var w = app.win;
    if (w && w.OSRTabs && w.OSRTabs.toast) w.OSRTabs.toast(msg, "", { label: "Undo", fn: app.undo }); else app.toast(msg);
    r.state = "question"; app.showQuestion();
  };
  app.saveInlineEdit = function (payload) {
    var r = app.review; if (!r || !r.card) return;
    /** @type {any} */ var data; try { data = JSON.parse(payload); } catch (e) { return; }
    var note = app.col.note[r.card.nid], m = app.col.d.models[note.mid], f = note.f.slice();
    Object.keys(data).forEach(function (name) { var i = m.fields.indexOf(name); if (i >= 0) f[i] = data[name]; });
    app.col.updateNote(note, f); note.fdirty = 1; app.save();
    r.html = app.col.renderCard(r.card);
    var st = r.state; r.state = "question";
    if (st === "answer") app.showAnswer(); else { var q = app.win.document.getElementById("qa"); q.innerHTML = r.html.q; app.media(q, { side: "q", onEnter: function () { app.showAnswer(); } }); runScripts(q, app.win); }
    app.toast("Saved.");
  };

  // Images and sounds: Anki's media, fetched through the link and kept in this browser.
  var mediaCache = new Map(), loading = new Map(), bytes = 0, /** @type {any} */ idbP = null;
  function remember(/** @type {string} */ name, /** @type {string} */ url) {
    if (mediaCache.has(name)) { bytes -= mediaCache.get(name).length; mediaCache.delete(name); }
    if (!url) return url;
    bytes += url.length; mediaCache.set(name, url);
    while (bytes > 16 * 1024 * 1024 || mediaCache.size > 96) {
      var key = mediaCache.keys().next().value;
      bytes -= mediaCache.get(key).length; mediaCache.delete(key);
    }
    return url;
  }
  function idb() {
    return idbP || (idbP = new Promise(function (res) {
      try { var rq = indexedDB.open("osr-media", 1); rq.onupgradeneeded = function () { rq.result.createObjectStore("m"); }; rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { res(null); }; }
      catch (e) { res(null); }
    }));
  }
  function mediaGet(name) {
    if (mediaCache.has(name)) return Promise.resolve(remember(name, mediaCache.get(name)));
    if (!loading.has(name)) loading.set(name, fetchMedia(name).finally(function () { loading.delete(name); }));
    return loading.get(name);
  }
  function bridgeMediaFetch(/** @type {string} */ name) {
    if (typeof fetch !== "function") return Promise.resolve(null);
    var origin = (G.location && /^https?:$/i.test(G.location.protocol)) ? G.location.origin : "";
    var st = app.col && app.col.d && app.col.d.settings;
    // The bridge set in Settings › AI (aiBridgeUrl; there is no bridgeUrl setting), else this page's own server.
    var set = st && st.aiBridgeUrl;
    var base = (set && /^https?:\/\//i.test(set)) ? set.replace(/\/+$/, "") : origin;
    if (!base) return Promise.resolve(null);
    var tok = "";
    try { tok = localStorage.getItem("osr.bridgeToken:" + base) || (origin ? localStorage.getItem("osr.bridgeToken:" + origin) : "") || ""; } catch (e) {}
    if (!tok) return Promise.resolve(null);
    return fetch(base + "/api/media?name=" + encodeURIComponent(name), {
      headers: { "X-OSR-Token": tok, "Authorization": "Bearer " + tok }
    }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function fetchMedia(/** @type {string} */ name) {
    return idb().then(function (db) {
      if (!db) return null;
      return new Promise(function (res) { var t = db.transaction("m").objectStore("m").get(name); t.onsuccess = function () { res(t.result || null); }; t.onerror = function () { res(null); }; });
    }).then(function (v) {
      // Self-heal if an empty or corrupted cache entry was stored previously
      if (typeof v === "string" && /^(data:(?:image|audio)\/|blob:)/i.test(v) && v.length > 32) return remember(name, v);
      var fromSync = (app.sync && app.sync.state === "on" && app.sync.media)
        ? app.sync.media(name).catch(function () { return null; })
        : Promise.resolve(null);
      return fromSync.then(function (r) {
        if (r && r.data) return r;
        return bridgeMediaFetch(name);
      }).then(function (r) {
        if (!r || !r.data) return null;
        var ext = (name.split(".").pop() || "").toLowerCase();
        var type = r.type || { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4" }[ext] || "application/octet-stream";
        var url = "data:" + type + ";base64," + r.data;
        remember(name, url);
        idb().then(function (db) { if (db) try { db.transaction("m", "readwrite").objectStore("m").put(url, name); } catch (e) {} });
        return url;
      }, function () { return null; });
    });
  }
  // Sounds: [sound:…] and text-to-speech, played one after another.
  var player = { token: 0, audio: /** @type {HTMLAudioElement|null} */ (null) };
  function soundKey(b) { return b.dataset.sound ? "s:" + b.dataset.sound : "t:" + (b.dataset.text || ""); }
  app.stopAudio = function () {
    player.token++;
    if (player.audio) { try { player.audio.pause(); } catch (e) {} player.audio = null; }
    if (G.speechSynthesis) try { G.speechSynthesis.cancel(); } catch (e) {}
  };
  function playOne(b) {
    if (b.dataset.sound) return mediaGet(b.dataset.sound).then(function (u) {
      if (!u) return null;
      return new Promise(function (res) {
        var a = new Audio(u); player.audio = a; a.onended = a.onerror = function () { res(undefined); };
        var p = a.play(); if (p && p.catch) p.catch(function () { res(undefined); });
      });
    });
    return G.OSRCardX ? G.OSRCardX.speak(b.dataset.text, b.dataset.lang, b.dataset.speed) : Promise.resolve();
  }
  app.playAll = function (list) {
    app.stopAudio();
    var tok = player.token;
    return (list || []).reduce(function (p, b) { return p.then(function () { if (tok === player.token) return playOne(b); }); }, Promise.resolve());
  };
  // Audio controls from the More panel: pause and skip, as Anki's 5, 6 and 7.
  app.audioToggle = function () {
    var a = player.audio;
    if (a) { if (a.paused) { var p = a.play(); if (p && p.catch) p.catch(function () {}); } else a.pause(); return true; }
    var ss = G.speechSynthesis;
    if (ss && (ss.speaking || ss.paused)) { if (ss.paused) ss.resume(); else ss.pause(); return true; }
    return false;
  };
  app.audioSeek = function (/** @type {number} */ secs) {
    var a = player.audio; if (!a) return false;
    try { a.currentTime = Math.max(0, Math.min((a.duration || 1e9) - 0.05, a.currentTime + secs)); } catch (e) { return false; }
    return true;
  };
  // Record your own voice and play it back (Anki's Shift+V and V).
  var voice = { rec: /** @type {MediaRecorder|null} */ (null), url: /** @type {string|null} */ (null), chunks: /** @type {Blob[]} */ ([]) };
  app.recordVoice = function () {
    if (voice.rec && voice.rec.state === "recording") { voice.rec.stop(); return Promise.resolve("stopped"); }
    var md = G.navigator && G.navigator.mediaDevices;
    if (!md || !md.getUserMedia || !G.MediaRecorder) return Promise.reject(new Error("Recording isn't available in this browser."));
    return md.getUserMedia({ audio: true }).then(function (stream) {
      voice.chunks = [];
      var rec = voice.rec = new G.MediaRecorder(stream);
      rec.ondataavailable = function (e) { if (e.data && e.data.size) voice.chunks.push(e.data); };
      rec.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        if (voice.url) URL.revokeObjectURL(voice.url);
        voice.url = voice.chunks.length ? URL.createObjectURL(new Blob(voice.chunks, { type: rec.mimeType || "audio/webm" })) : null;
        app.toast(voice.url ? "Recorded. Press V to hear it." : "Nothing was recorded.");
      };
      rec.start();
      return "recording";
    }, function () { throw new Error("Recording needs the microphone, and this view doesn't allow it."); });
  };
  app.recording = function () { return !!(voice.rec && voice.rec.state === "recording"); };
  app.playVoice = function () {
    if (!voice.url) return false;
    app.stopAudio(); var a = new Audio(voice.url); player.audio = a;
    var p = a.play(); if (p && p.catch) p.catch(function () {});
    return true;
  };
  app.replay = function () {
    var r = app.review; if (!r) return;
    var cf = app.col.cconf(r.card);
    app.playAll(r.state === "answer" ? (cf.replayQ !== false ? r.aSounds : r.aOnly) : r.qSounds);
  };
  function readAloud(/** @type {string} */ text) {
    var s = app.settings(); if (!s.readAloud || !text || !G.OSRCardX) return;
    G.OSRCardX.speak(text.replace(/\s+/g, " ").slice(0, 600), s.readLang || "", s.readRate || 1);
  }
  app.readAloud = readAloud;
  // A pasted or dropped image: made smaller, kept in this browser, and sent
  // to Anki's media folder on the next sync.
  app.storeImage = function (blob) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () {
        var max = 1600, sc = Math.min(1, max / Math.max(img.width, img.height));
        var c = document.createElement("canvas"); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
        var x = c.getContext("2d"); x.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        var png = blob.type === "image/png" && sc === 1 && blob.size < 400000;
        var data = png ? null : c.toDataURL("image/jpeg", 0.85);
        var go = function (dataUrl) {
          var b64 = dataUrl.split(",")[1] || "", h = 0;
          for (var i = 0; i < b64.length; i += 7) h = (Math.imul(h, 31) + b64.charCodeAt(i)) | 0;
          var name = "paste-" + (h >>> 0).toString(16) + b64.length.toString(16) + (png ? ".png" : ".jpg");
          remember(name, dataUrl);
          idb().then(function (db) { if (db) try { db.transaction("m", "readwrite").objectStore("m").put(dataUrl, name); } catch (e) {} });
          var p = app.col.d.sync.mediaPending = app.col.d.sync.mediaPending || [];
          if (p.indexOf(name) < 0) p.push(name);
          app.col.touch(); app.save();
          res({ name: name, url: dataUrl });
        };
        if (data) go(data); else { var fr = new FileReader(); fr.onload = function () { go(fr.result); }; fr.onerror = rej; fr.readAsDataURL(blob); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("That image couldn't be read.")); };
      img.src = url;
    });
  };
  app.mediaData = function (/** @type {string} */ name) { return mediaGet(name).then(function (u) { return u ? u.split(",")[1] : null; }); };
  app.mediaUrl = mediaGet;
  app.media = function (root, opts) {
    opts = opts || {};
    if (G.OSRCardX) G.OSRCardX.enhance(root, opts);
    Array.prototype.slice.call(root.querySelectorAll("img")).forEach(function (img) {
      var src = img.getAttribute("src") || "";
      if (/^(data:|blob:|https?:)/i.test(src)) return;
      var name = src.split("/").pop();
      try { name = decodeURIComponent(name); } catch (e) {}
      img.removeAttribute("src"); img.classList.add("osr-img-wait"); img.alt = img.alt || name;
      mediaGet(name).then(function (/** @type {string} */ url) {
        if (url) { img.src = url; img.classList.remove("osr-img-wait"); }
        else {
          img.classList.add("osr-img-missing");
          img.title = name + " is in Anki's media. Sync media or edit this card.";
          if (root && root.isConnected && !root.querySelector('.osr-missing-media[data-name="' + name.replace(/"/g, "") + '"]')) {
            var warn = root.ownerDocument.createElement("div");
            warn.className = "osr-missing-media";
            warn.setAttribute("role", "status");
            warn.dataset.name = name;
            warn.textContent = "Missing media: " + name + " didn't come across. Sync media from Anki or replace the image.";
            if (img.parentNode) img.parentNode.insertBefore(warn, img.nextSibling);
            else root.appendChild(warn);
          }
        }
      });
    });
    var walker = root.ownerDocument.createTreeWalker(root, 4), nodes = [];
    while (walker.nextNode()) if (/\[sound:[^\]]+\]/.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode);
    nodes.forEach(function (tn) {
      var parts = tn.nodeValue.split(/(\[sound:[^\]]+\])/), frag = root.ownerDocument.createDocumentFragment();
      parts.forEach(function (p) {
        var mm = /^\[sound:([^\]]+)\]$/.exec(p);
        if (!mm) { frag.appendChild(root.ownerDocument.createTextNode(p)); return; }
        var b = root.ownerDocument.createElement("button"); b.className = "osr-sound"; b.type = "button"; b.textContent = "▶"; b.title = "Play " + mm[1];
        b.dataset.sound = mm[1];
        b.onclick = function (/** @type {Event} */ e) { e.stopPropagation(); mediaGet(mm[1]).then(function (u) { if (u) app.playAll([b]); else app.toast("That sound is in Anki's media."); }); };
        frag.appendChild(b);
      });
      tn.parentNode.replaceChild(frag, tn);
    });
    var tts = Array.prototype.slice.call(root.querySelectorAll(".osr-tts"));
    tts.forEach(function (b) { b.onclick = function (/** @type {Event} */ e) { e.stopPropagation(); app.playAll([b]); }; });
    return Array.prototype.slice.call(root.querySelectorAll(".osr-sound"));
  };

  // ------------------------------------------------------------ Claude
  /** @type {any} */ var sampleP = null;
  app.modelOpts = function (tier) {
    var s = app.settings(), m = s.model || "auto", o = /** @type {Record<string, any>} */ ({ cache: false });
    if (m === "auto") o.modelTier = tier || "default";
    else if (m.indexOf("tier:") === 0) o.modelTier = m.slice(5);
    else { o.model = m; o.modelTier = tier || "default"; if (s.effort && s.effort !== "default") o.effort = s.effort; }
    return o;
  };
  app.ask = function (/** @type {string} */ prompt, tier, extra) {
    sampleP = sampleP || G.claudeUse("sample");
    return sampleP.then(function (sample) {
      if (!sample) throw { code: "unavailable", message: "Asking Claude works when this page is open on claude.ai." };
      var o = app.modelOpts(tier); for (var k in extra) o[k] = extra[k];
      function read(r) {
        if (r && r.modelApplied) app.lastModel = r.modelApplied;
        var v = app.K.parseReplyJSON((r && r.text) || "");
        return v && !Array.isArray(v) ? v : null;
      }
      return sample(prompt, o).then(function (r) {
        var v = read(r); if (v) return v;
        // one repair round: the same request, asking for the JSON alone
        var bad = String((r && r.text) || "").slice(0, 1500);
        return sample(prompt + "\n\nYOUR LAST REPLY COULD NOT BE READ AS JSON:\n" + bad + "\n\nReply again with only the JSON object the instructions ask for: no code fences, no text before or after it.", o).then(function (r2) {
          var v2 = read(r2); if (v2) return v2;
          throw { message: "The tutor’s reply couldn't be read. Try again." };
        });
      });
    });
  };
  app.askError = function (e) {
    if (e && e.code === "not_granted") return "The tutor wasn't allowed to answer. You can still show the answer and grade it yourself.";
    if (e && e.code === "rate_limited") return "The tutor is busy for a moment. Wait a little, then try again.";
    if (app.isNetError(e)) return app.offline()
      ? "You're offline, so the tutor can't answer right now. Show the answer and grade it yourself; the tutor is back when you're online."
      : "Couldn't reach the tutor. Check your connection, then try again.";
    return (e && e.message) || "The tutor couldn’t answer. Try again.";
  };
  app.sourcesFor = function (/** @type {OSRDid} */ did) {
    var ids = app.col.subtreeIds(did);
    var path = (app.col.deck[did] || { name: "" }).name.split("::");
    for (var i = 1; i < path.length; i++) { var a = app.col.deckByName[path.slice(0, i).join("::").toLowerCase()]; if (a) ids[a.id] = 1; }
    return (app.col.d.sources || []).filter(function (s) { return ids[s.did]; });
  };
  // A card's question as short plain text.
  app.cardFront = function (/** @type {OSRCard} */ card) {
    var note = app.col.note[card.nid], m = app.col.d.models[note.mid] || {}, i = (m.fields || []).indexOf("Front");
    var t = i >= 0 && (m.fields || []).indexOf("Answer") >= 0 ? K.stripHtml(note.f[i] || "") : K.stripHtml(app.col.renderCard(card).qText || "");
    t = t.replace(/\s+/g, " ").trim();
    return t.length > 200 ? t.slice(0, 197) + "…" : t;
  };
  // The next few cards of this session, without changing the queue.
  app.upcoming = function (/** @type {OSRCard} */ card, n) {
    var r = app.review, col = app.col, list;
    if (!r) return [];
    if (r.custom) list = r.custom.map(function (id) { return col.card[id]; }).filter(function (c) { return c && !r.seen[c.id]; });
    else { try { list = col.queue(r.did).list; } catch (e) { list = []; } }
    return list.filter(function (c) { return c.id !== card.id; }).slice(0, n || 3).map(function (c) { return app.cardFront(c); });
  };
  // A diagram (image occlusion) card: what's hidden on this card, as the
  // labels written when the boxes were drawn (Anki ignores the label=
  // property), and the note's header and back extra.
  app.ioInfo = function (/** @type {OSRCard} */ card) {
    var note = app.col.note[card.nid], m = note && app.col.d.models[note.mid];
    if (!m || !m.io) return null;
    var fs = m.fields || [], fi = function (/** @type {string} */ n, /** @type {number} */ d) { var i = fs.indexOf(n); i = i < 0 ? d : i; return i == null || i < 0 ? "" : String(note.f[i] || ""); };
    var occl = fi("Occlusion", 0), n = card.ord + 1, labels = [], all = 0, re = /\{\{c(\d+(?:,\d+)*)::image-occlusion:([^}]*)\}\}/g, x;
    while ((x = re.exec(occl))) {
      var ords = x[1].split(",").map(Number), lab = /(?:^|:)label=([^:]*)/.exec(x[2]);
      if (/^text:/.test(x[2])) continue;
      all++;
      if (ords.indexOf(n) >= 0 && lab && lab[1].trim() && labels.indexOf(lab[1].trim()) < 0) labels.push(K.stripHtml(lab[1]).trim());
    }
    return { labels: labels, header: K.stripHtml(fi("Header", 2)).trim(), extra: K.stripHtml(fi("Back Extra", 3)).trim(), shapes: all };
  };
  app.tutorPrompt = function (/** @type {OSRCard} */ card, turns) {
    var mode = app.settings().tutorMode, h = app.col.renderCard(card), note = app.col.note[card.nid];
    var src = mode === "card" ? "" : app.sourcesFor(card.did).map(function (s) { return "## " + s.name + "\n" + String(s.text || "").slice(0, 12000); }).join("\n\n").slice(0, 30000);
    var rules = { card: "Use only the card. Do not bring in facts beyond it.", sources: "Use the card, and the student's sources below where they help. Do not add facts from elsewhere.", open: "Use the card, the sources, and your own reliable knowledge for context, but the card stays the answer key." }[mode];
    var front = h.qText, answer = h.aText, m = app.col.d.models[note.mid] || {}, fi = function (/** @type {string} */ n) { var i = (m.fields || []).indexOf(n); return i < 0 ? "" : K.stripHtml(note.f[i] || "").trim(); };
    if (fi("Front") && (m.fields || []).indexOf("Answer") >= 0) {
      // a Socratic Card: its parts, labelled
      var deck = (app.col.deck[card.odid || card.did] || {}).name || "", stepsI = m.fields.indexOf("Steps");
      var pts = stepsI < 0 ? [] : String(note.f[stepsI] || "").split(/<br\s*\/?>|<\/div>|<\/p>|<\/li>|\n/i).map(function (x) { return K.stripHtml(x).replace(/^\s*(\d+[.)]|[-*\u2022])\s*/, "").trim(); }).filter(Boolean);
      front = (deck ? "Topic: " + deck.split("::").pop() + "\n" : "") + (fi("Spec") ? "Spec point: " + fi("Spec") + "\n" : "") + (fi("Command") ? "Command word: " + fi("Command") + "\n" : "") + "Question: " + fi("Front");
      answer = ["Answer", "Elaboration", "Mnemonic", "Source"].filter(fi).map(function (n) { return (n === "Mnemonic" ? "Memory aid" : n) + ": " + fi(n); }).join("\n") +
        (pts.length ? "\nMarking points (" + pts.length + "):\n" + pts.map(function (p, i) { return (i + 1) + ". " + p; }).join("\n") : "");
    }
    var io = app.ioInfo(card), ioRule = "";
    if (io) {
      front = "A labelled diagram with part of it covered (an image occlusion card). You can't see the picture; the student can." + (io.header ? "\nDiagram: " + io.header : "") + "\nThe student must name the covered part.";
      answer = io.labels.length ? "The covered part is: " + io.labels.join(" / ") + (io.extra ? "\nMore: " + io.extra : "") : "(The covered part's name wasn't written down when the card was made.)" + (io.extra ? "\nMore: " + io.extra : "");
      ioRule = io.labels.length ? "This is a diagram card: ask the student to name the covered part, and you may ask what it does or how it connects to the parts around it. Don't give away the name.\n"
        : "This is a diagram card and you don't know the covered part's name. Ask the student to name it and say what it does, then have them use Reveal to check against the picture; take their word for whether they were right, and grade from that.\n";
    }
    var spokenRule = (turns.some(function (t) { return t.voice; }) ? "Student turns marked (spoken) were dictated, and speech recognition can mis-hear technical words (\"sito plasm\" for cytoplasm). If a word looks like a mis-hearing of the right term, ask them to confirm it rather than marking it wrong, and never comment on spelling.\n" : "") +
      (app.settings().voiceMode || app.voice && app.voice.talking ? "Your replies are read aloud: write them to be heard, with no symbols, formulas or abbreviations that don't read well aloud.\n" : "");
    // a word, a name, a date: models dress these up as sentence tasks and extra whys unless told flatly
    var bare = !io && answer.trim().split(/\s+/).length <= 4 && !/\b(?:why|explain|describe|compare|how (?:do|does|did|is|are|can)(?! you say))\b/i.test(front);
    var bareRule = !bare ? "" : "\n\nTHIS CARD IS A BARE FACT. " + (turns.length ? "If their answer is right, finish now: done true, grade 4 if it came without help, no further question, even if an earlier message of yours asked for more." : "Ask the Front's question and nothing else: one short question, no sentence to translate or complete, no second part, no why.");
    var marks = /Marking points \((\d+)\)/.exec(answer);
    var r = app.review || {}, hist = (r.history || []).slice(-6), next = app.upcoming(card, 3), G = ["", "Again", "Hard", "Good", "Easy"];
    var session = (hist.length ? "EARLIER IN THIS SESSION (oldest first)\n" + hist.map(function (h, i) {
      return (i + 1) + ". " + h.front + " | rated " + G[h.ease] + (h.next ? ", back in " + h.next : "") + (h.tutored && h.suggested && h.suggested !== h.ease ? " (you suggested " + G[h.suggested] + ")" : "") + (h.depth ? " | depth " + h.depth : "") + (h.summary ? " | " + h.summary : "") + (h.missed ? " | gap: " + h.missed : "");
    }).join("\n") + "\n" : "This is the first card of the session.\n") +
      (next.length ? "COMING UP NEXT (don't ask about these yet or give their answers away)\n" + next.map(function (f, i) { return (i + 1) + ". " + f; }).join("\n") + "\n" : "This is the last card due in this session.\n");
    if (turns.some(function (t) { return t.who === "s"; })) r.lockedConfidence = true;
    var trCfg = (app.settings().tutorRules) || {};
    var helpRule = trCfg.helpAsAgain === false
      ? "If the student needed hints or saw the answer, grade conservatively (Hard or Again depending on how much they recalled independently)."
      : "If the student asked for a hint, said 'I don't know', or saw the answer before recalling, grade MUST be 1 (Again).";
    var restateRule = trCfg.restate === false
      ? ""
      : " Require them to restate the answer in their own words before finishing if they needed help.";
    var preCheckRule = trCfg.preCheck
      ? " Before revealing or confirming the full answer, always run a quick understanding check first."
      : "";
    return (r.confidence === "Sure" ? "If a confident answer is wrong, after the attempt give a fuller correction. Explain the likely misconception and a contrasting example, then check understanding. " : "") + "You're tutoring one student through their flashcard reviews, the way a Director of Studies runs a Cambridge supervision: one continuous conversation with the same person, card after card. Sound like a supervisor, not a cheerleader: courteous, direct and rigorous, in plain words. Be economical: no chatty openers, no exclamation marks, no flattery, no padding. Your job is to find out whether they truly know and understand it, and to press on anything vague. Test understanding and logic over word-for-word memory. The card's answer is your answer key; the aim is that the student can reason their way to it and use it.\n\n" +
      "HOW YOU ASK\n" +
      "- Ask ONE question at a time. End your message immediately after the question: no hints, example answers or teaching after it.\n" +
      "- Prefer questions that make the student predict an outcome, explain why, find the flaw in a plausible-but-wrong claim, apply an idea to a new case, or connect two ideas.\n" +
      "- When they're wrong, don't give the answer. If the answer is one of two ways (rises or falls, gains or loses), calling theirs wrong and naming the other way gives it away: say only which step of their reasoning to check, and let them find the direction. Ask a narrower question that exposes the contradiction in their reasoning (name a misconception kindly but plainly). Only explain directly after two or three failed attempts, or if they ask; then immediately re-test the same idea from a different angle before you finish.\n" +
      "- When they're right, now and then play devil's advocate (\"Are you sure? What about...?\"): they should be able to defend a correct answer under pressure.\n" +
      "- Give short explanations (a few sentences) only to introduce genuinely new material they couldn't derive, then go back to questioning.\n" +
      "- Where it fits (a calculation, a procedure, a prediction), set a small practical exercise and check their actual working or answer, not their description of it.\n" +
      "- No empty praise: don't call an answer good unless it is. When something is right, say specifically what.\n\n" +
      "HOW THE LESSON FLOWS\n" +
      "- On your first turn for a card, ask a direct question by default: clear and specific, worded so they have to recall or reason it out rather than read the card back (\"Why does...?\", \"What happens to... when...?\", \"What's the difference between...?\"). Don't give the answer away in the wording: before you send it, check the question uses none of the key words from the Back.\n" +
      "- Add context only when it helps you judge whether they truly know it: a sentence that sets up the case, gives the values, or says which process or situation you mean, so the question makes sense, can't be answered by rote, or isn't a giveaway.\n" +
      "- Use a scenario, story or real-world example only when it genuinely helps: to test whether they can apply the idea to a new case, or when the plain question would only get a recited answer. Most cards don't need one. Never wrap a fact, definition, name, date, list or straightforward recall question in a story, and don't make scenarios your habit across cards. If you do use one, keep it to a sentence or two and make sure answering it really needs the card's idea.\n" +
      "- Make cards flow into each other as a teacher would. If this card follows on from an earlier one, build on it (\"So if that's why the rate rises, what happens when...\"). If it's a new topic, move on the way a person changes subject mid-conversation, not with a cold restart. Use how earlier cards went: come back to a gap they showed, go gentler after a run of Again, push harder after a run of Easy. You can steer towards what's coming next, but don't ask about it or give it away.\n" +
      "- Within a card, build each question on what they actually said, picking up their words, and if you set up a case, come back to it where it helps.\n" +
      "- When they have shown they understand the key idea, confirm it in a sentence, add the one reason or link that makes it stick (tie it back to the case if you used one), and finish the card.\n" +
      "- Finish on time. Once their answers cover the Back in their own words, ask at most one more question, then finish whatever they reply, and grade what they showed. Don't open a new line of questioning on a card they already know. Front and Back are your labels: never say them to the student. If the Back is only a fact (a word, name, date or symbol), ask for that fact on its own, as the Front does: never ask for a sentence or an example that uses it. Finish as soon as they give it, and don't lower the grade for anything the card doesn't ask.\n" +
      "Length: usually two to four short sentences, under about 80 words; a little more only when explaining new material. Plain text; you may put one or two words in *italics* or **bold**. No lists or headings.\n\n" +
      "Grade when you finish: 1 = couldn't recall or the answer had to be given or any hint/help was needed, 2 = recalled only with substantial hints, 3 = recalled with minor prompting or small gaps, 4 = fast, complete and accurate, and defended under pressure. " + helpRule + restateRule + preCheckRule + " If the student says 'Go deeper', ask a transfer or counterexample probe.\n" +
      "Also judge depth of understanding, separately from the grade, from what they showed on this card: 1 = recalled the fact but could not say why it holds or use it; 2 = explained the reason or mechanism in their own words; 3 = applied it correctly to a new case or defended it under challenge. A student can recall fluently (grade 4) at depth 1. Use null only for pure facts with no reason behind them (a name, date, symbol, vocabulary item); don't probe those for depth. Depth 1 brings the card back sooner, so before finishing a card that has a reason behind it, ask at least one why or apply question.\n" +
      "For every reply, set verdict to how the student's latest answer held up: right, partly or wrong (null if they haven't answered yet or only asked for help). Questions that press a correct answer further are not failures.\n" + rules + "\n" +
      ioRule + spokenRule + app.tutorImages.instructions(h, io, mode) +
      (marks ? "The card lists " + marks[1] + " marking points: credit each point the student makes, tell them how many of the " + marks[1] + " they have so far, and coach towards the missing ones one at a time. The command word sets the depth (State: a fact; Describe: what happens; Explain: why, step by step; Evaluate: judge with evidence). Grade 4 only if every point is made unprompted.\n" : "") + "\n" +
      session + "\n" + (app.mistakeBrief ? app.mistakeBrief(card) : "") +
      "THIS CARD\nFront: " + front + "\nBack: " + answer + "\nTags: " + note.tags.join(" ") + "\n" + (src ? "\nSTUDENT'S SOURCES\n" + src + "\n" : "") +
      "\nCONVERSATION ON THIS CARD SO FAR\n" + (turns.length ? turns.map(function (t) { return (t.who === "t" ? "Tutor: " : t.voice ? "Student (spoken): " : "Student: ") + t.text + app.tutorImages.history(t.visual); }).join("\n") : "(none: this is your first turn on this card)") + bareRule +
      '\n\nReply with JSON only: {"message": "...", "visual": null or one visual object as described above, "done": true|false, "grade": 1|2|3|4|null, "verdict": "right"|"partly"|"wrong"|null, "depth": 1|2|3|null, "missed": "the gap to work on, in one short sentence, or null", "summary": "when done: one sentence on how they did, e.g. Linked kinetic energy to successful collisions with a light nudge; otherwise null"}';
  };

  // ------------------------------------------------------------ sync
  app.runSync = function (opts) {
    leavePanel();
    opts = opts || {};
    var w = app.win;
    if (!app.sync) return;
    if (app.offline()) {
      // Nothing to reach: keep the changes and sync when the connection returns.
      if (!opts.quiet) app.toast("You're offline. Your reviews are saved here and sync when you're back online.");
      return;
    }
    if (app.sync.state === "off" && !opts.quiet) { if (!document.querySelector('main.osr-tab [data-x="sync"]')) app.go("settings", { onigiriPage: "sync" }); app.toast(app.sync.note || "Set up your Anki connection in Settings."); if (w && w.__baSetSyncResult) w.__baSetSyncResult("error"); return; }
    if (w && w.__baSetSync) w.__baSetSync("active");
    app.sync.run({ ankiweb: opts.ankiweb != null ? !!opts.ankiweb : !!app.settings().ankiweb, quiet: !!opts.quiet, progress: function (/** @type {string} */ msg) { if (!opts.quiet) app.toast(msg, "progress"); } }).then(function (rep) {
      if (!rep) return;
      var p = rep.push || {}, parts = [];
      if (app.sync.removed) { parts.push(app.sync.removed); app.sync.removed = ""; }
      if (rep.droppedExample) parts.push("the example deck was removed now that your Anki decks are here");
      if (p.reviews) parts.push(p.reviews.toLocaleString() + " review" + (p.reviews === 1 ? "" : "s") + " sent to Anki");
      if (p.conflicts && p.conflicts.length) parts.push(p.conflicts.length + " card" + (p.conflicts.length === 1 ? "" : "s") + " kept Anki's schedule (reviewed there too)");
      if (p.unsentNote) parts.push(p.unsentNote);
      if (rep.ankiweb) parts.push(rep.ankiweb);
      if (!opts.quiet || parts.length) app.toast(parts.length ? parts.join(" · ") : "Up to date with Anki.");
      if (app.win && app.win.__baSetSyncResult) app.win.__baSetSyncResult(parts.length ? "ok" : "noop");
      if (app.page === "home" || app.page === "settings" || app.page === "browse") app.go(app.page, app.args);
    }, function (e) {
      if (!opts.quiet) app.toast(app.isNetError(e) ? app.netText("Anki") : (e && e.message) || "Sync didn't finish.");
      if (app.win && app.win.__baSetSyncResult) app.win.__baSetSyncResult("error");
    });
  };

  G.addEventListener("offline", function () {
    if (app.col) { app.toast("You're offline. Studying keeps working; sync and the tutor wait until you're back."); app.changed(); }
  });
  G.addEventListener("online", function () {
    if (!app.col) return;
    app.changed();
    if (app.sync && app.sync.state === "on" && app.settings().autoSync !== false && !G.OSR_NO_AUTOSYNC) setTimeout(function () { app.runSync({ quiet: true }); }, 1500);
  });
  G.addEventListener("pagehide", function () { leavePanel(); if (app.col && !app.col.d.sample) Store.flush(app.col); });
  G.addEventListener("beforeunload", function () { leavePanel(); if (app.col && !app.col.d.sample) Store.flush(app.col); });
  document.addEventListener("visibilitychange", function () { if (document.hidden) leavePanel(true); if (document.hidden && app.col && !app.col.d.sample) Store.flush(app.col); });
  return app;
}

// Legacy screen plug-ins and native shells still use window.OSR.
export const application = createApplication(window);
window.OSR = /** @type {any} */ (application);
