/* Socratic Review — where the collection lives.
   Your account's private storage (db) when the page runs on claude.ai,
   mirrored in this browser so it opens fast and works offline; this
   browser alone otherwise. The collection is split into documents: one
   for decks/presets/settings, notes and their cards in chunks of a few
   hundred, the review log by month, and one per source. */
(function (G) {
  "use strict";
  var K = G.OSRCore;
  var LS = "osr-col-v1", CHUNK_BYTES = 450000;
  var T = function (/** @type {string} */ m) { if (G.osrTrace) G.osrTrace(m); };
  var SLOW_MS = 4000, GIVE_UP_MS = 90000;
  /** @type {OSRModule} */
  var S = { db: null, base: "", mode: "pending", writing: {}, queued: {}, failed: {}, timer: null, onStatus: function () {}, last: {} };

  // Claude's storage hands back read-only (frozen) data; the collection is
  // edited in place, so work on a copy.
  function own(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  // Read older browser copies and keep a fallback for environments
  // without IndexedDB. Preserve the existing account document format.
  var LP = LS + ":doc:", LIDX = LS + ":docs", /** @type {any} */ lsKeys = null;
  function lsIndex() {
    if (lsKeys) return lsKeys;
    try { var idx = JSON.parse(localStorage.getItem(LIDX) || "null"); if (idx && idx.keys) { lsKeys = {}; idx.keys.forEach(function (k) { lsKeys[k] = 1; }); } } catch (e) {}
    return lsKeys;
  }
  function lsGet() {
    try {
      var idx = lsIndex();
      if (idx) {
        var map = /** @type {Record<string, any>} */ ({}), ok = true;
        Object.keys(idx).forEach(function (k) { var v = localStorage.getItem(LP + k); if (v == null) ok = false; else map[k] = JSON.parse(v); });
        var d = ok && map.meta ? assemble(map) : null;
        if (d) return { d: d };
      }
      var s = localStorage.getItem(LS); return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  }
  function lsWrite(out, /** @type {boolean} */ full) {
    try {
      var keys = full ? {} : (lsIndex() || {});
      Object.keys(out).forEach(function (k) {
        var v = out[k];
        if (v === null || (k.indexOf("n-") === 0 && !v.notes.length)) { localStorage.removeItem(LP + k); delete keys[k]; }
        else { localStorage.setItem(LP + k, JSON.stringify(v)); keys[k] = 1; }
      });
      if (full && lsKeys) Object.keys(lsKeys).forEach(function (k) { if (!keys[k]) localStorage.removeItem(LP + k); });
      lsKeys = keys;
      localStorage.setItem(LIDX, JSON.stringify({ v: 1, keys: Object.keys(keys), at: Date.now() }));
      localStorage.removeItem(LS);
      return true;
    } catch (e) { return false; }
  }
  function lsRemove(key) { try { localStorage.removeItem(LP + key); if (lsKeys && lsKeys[key]) { delete lsKeys[key]; localStorage.setItem(LIDX, JSON.stringify({ v: 1, keys: Object.keys(lsKeys), at: Date.now() })); } } catch (e) {} }

  // Two tabs or windows of the app share one browser copy. Each save leaves a
  // mark; a window that finds someone else's mark holds an old copy, so it
  // saves nothing (that would undo the other window's work) until it has read
  // the collection again. app.js does that through onOutdated.
  var MARK = "osr-saved-by", TAB = Math.random().toString(36).slice(2), marks = 0;
  // Safari passes localStorage between windows a moment late, so the mark is
  // also a record in the database, checked inside each save (persist).
  /** @type {string|null} */ var seen = null;
  /** @type {string|null} */ var wasThere = null;
  /** @type {string|undefined} */ var inDb;
  function mark() { try { return localStorage.getItem(MARK); } catch (e) { return seen; } }
  function leaveMark() { try { localStorage.setItem(MARK, TAB + "." + (++marks)); seen = wasThere = mark(); } catch (e) {} return TAB + "." + marks; }
  function outdated() { var m = mark(); return S.mode !== "pending" && (!!S.stale || (m !== seen && m !== wasThere)); }
  /** @param {any} col */
  function closed(col) {
    if (!col.retired && !outdated()) return false;
    S.missed = true; // a save to make after all, if no other window has saved
    if (col.retired) return true;
    cancelSave();
    if (S.onOutdated) S.onOutdated();
    return true;
  }

  // The browser mirror is a transactionally replaced set of ordinary
  // collection documents plus a small overlay for answers. A grade never
  // has to serialise a chunk, pack a month, or wait for the account.
  /** @type {any} */ var mirror;
  /** @type {any} */ var baseline, patches = /** @type {Record<string, any>} */ ({}), months = /** @type {Record<string, any>} */ ({}), writes = 0, deltaCount = 0;
  function openMirror() {
    return new Promise(function (resolve) {
      // The iOS wrapper copies its old server origin via localStorage
      // during migration. Keep that copy readable by existing installations.
      if (G.navigator && /SocratesiOS/.test(G.navigator.userAgent) && /^https?:$/.test(G.location.protocol)) return resolve(null);
      /** @type {IDBOpenDBRequest} */ var req;
      try { req = G.indexedDB.open("osr-collection", 1); }
      catch (e) { resolve(null); return; }
      req.onupgradeneeded = function () { req.result.createObjectStore("docs"); };
      req.onerror = function () { resolve(null); };
      req.onsuccess = function () { resolve(req.result); };
    });
  }
  // The browser copy's records (their keys and stored values) as a collection, or null.
  /** @param {any[]} keys @param {any[]} values @returns {any} */
  function decode(keys, values) {
    /** @type {any} */ var map = {}; /** @type {any[]} */ /** @type {any[]} */ /** @type {any[]} */ var overlay = [];
    keys.forEach(function (key, i) {
      // Documents are stored as JSON text: reading text and parsing it
      // is several times faster than structured-clone reads, above
      // all in Safari. Older copies hold objects; rewrite them once.
      var v = values[i];
      if (typeof v === "string") v = JSON.parse(v); else if (v && !/^(grade-|delta-)/.test(key)) S.oldMirror = true;
      if (/^(grade-|delta-)/.test(key)) overlay.push(v);
      else map[key] = v;
    });
    if (!map.meta) return null;
    var chunks = 0, bytes = 0;
    keys.forEach(function (key, i) { if (key.indexOf("n-") === 0) { chunks++; bytes += typeof values[i] === "string" ? values[i].length : 0; } });
    if (chunks > 2 * Math.ceil(bytes / CHUNK_BYTES) + 2) S.oldMirror = true;
    var data = assemble(map);
    if (overlay.length) {
      /** @type {any} */ var notes = {}; /** @type {any} */ var cards = /** @type {Record<string, any>} */ ({}); /** @type {any} */ var have = {}, /** @type {any} */ hadCard = {}, /** @type {any} */ undone = {};
      overlay.sort(function (a, b) { return (a.rev ? a.rev.id : Infinity) - (b.rev ? b.rev.id : Infinity); }).forEach(function (g) {
        if (g.change) {
          if (g.change === "note") { deltaCount++; notes[g.note.id] = g.note; patches[g.note.k || 0] = 1; }
          if (g.change === "card") cards[g.card.id] = g.card;
          if (g.change === "review") { data.revlog.push(g.rev); months[month(g.rev.id)] = 1; deltaCount++; }
          if (g.change === "undo") { undone[g.id] = 1; months[month(g.id)] = 1; deltaCount++; }
          if (g.change === "meta" && /^(tutorLog|dayCounts)$/.test(g.key)) { data[g.key] = g.value; }
          return;
        }
        notes[g.note.id] = g.note;
        g.cards.forEach(function (/** @type {any} */ c) { cards[c.id] = c; });
        data.revlog.push(g.rev);
        patches[g.note.k || 0] = months[month(g.rev.id)] = 1;
      });
      // a card added and answered before its own save was done
      data.notes.forEach(function (/** @type {any} */ n) { have[n.id] = 1; });
      Object.keys(notes).forEach(function (id) { if (!have[id]) data.notes.push(notes[id]); });
      data.cards.forEach(function (/** @type {any} */ c) { hadCard[c.id] = 1; });
      Object.keys(cards).forEach(function (id) { if (!hadCard[id] && notes[cards[id].nid]) data.cards.push(cards[id]); });
      data.notes = data.notes.map(function (/** @type {any} */ n) { return notes[n.id] || n; });
      data.cards = data.cards.map(function (/** @type {any} */ c) { return cards[c.id] || c; });
      data.revlog = data.revlog.filter(function (/** @type {any} */ x) { return !undone[x.id]; });
      data.revlog.sort(function (/** @type {any} */ a, /** @type {any} */ b) { return a.id - b.id; });
    }
    return data;
  }
  function browserCopy() {
    seen = wasThere = mark(); S.stale = false;
    return (mirror ? Promise.resolve(mirror) : openMirror()).then(function (db) {
      if (!db) return lsGet();
      mirror = db;
      return replay(db).then(function () { return new Promise(function (resolve, reject) {
        var tx = db.transaction("docs"), st = tx.objectStore("docs");
        var keys = st.getAllKeys(), values = st.getAll();
        tx.onabort = function () { reject(tx.error); };
        tx.oncomplete = function () {
          try {
            var data = decode(keys.result, values.result), at = keys.result.indexOf("mark");
            inDb = at < 0 ? undefined : values.result[at];
            base = inDb;
            if (inDb) seen = JSON.parse(inDb);
            if (!data) return resolve(lsGet());
            baseline = data;
            resolve({ d: data });
          } catch (e) { reject(e); }
        };
      }); });
    });
  }
  /** Was the mark in the database left by this window, or there when it read the collection?
   * @param {string|undefined} by */
  function known(by) { return !by || by === inDb || by.indexOf('"' + TAB + ".") === 0; }
  // The collection as another window left it, or null when none has saved.
  // The database decides; localStorage only hints, and in Safari can be behind.
  /** @returns {Promise<any>} */
  function reread() {
    if (!mirror || S.stale) return readAgain();
    return new Promise(function (resolve, reject) {
      var last = mirror.transaction("docs").objectStore("docs").get("mark");
      last.onerror = function () { reject(last.error); };
      last.onsuccess = function () { if (known(last.result)) { seen = wasThere = mark(); resolve(null); } else resolve(readAgain()); };
    });
  }
  /** @returns {Promise<any>} */
  function readAgain() {
    cancelSave(); S.col = null; lsKeys = null;
    patches = {}; months = {}; deltaCount = 0;
    return browserCopy().then(function (/** @type {any} */ local) { return local && local.d; });
  }
  // Saves on their way. When the page is being left they are committed at once,
  // so the storage process finishes them even though the page is gone.
  /** @type {Set<any>} */ var open = new Set();
  function commitOpen() { open.forEach(function (tx) { try { tx.commit(); } catch (e) {} }); }
  // A slow page that is closed right after an answer can lose a database save
  // still on its way. So an answer or a card edit is also noted in localStorage,
  // which keeps it at once, until the database has it. The next start puts in
  // what never arrived (replay), unless another window has saved since.
  var NOTED = "osr-noted:", /** @type {any[]} */ noted = [], /** @type {string|undefined} */ base;
  function keepNoted() {
    try {
      if (noted.length) localStorage.setItem(NOTED + TAB, JSON.stringify({ base: base, saves: noted }));
      else localStorage.removeItem(NOTED + TAB);
    } catch (e) {}
  }
  /** @param {any} db @returns {Promise<any>} */
  function replay(db) {
    /** @type {string[]} */ var keys = [];
    try { keys = Object.keys(localStorage).filter(function (k) { return k.indexOf(NOTED) === 0; }); } catch (e) {}
    if (!keys.length) return Promise.resolve();
    return new Promise(function (resolve) {
      var tx = db.transaction("docs", "readwrite"), st = tx.objectStore("docs"), last = st.get("mark");
      last.onsuccess = function () {
        var by = last.result;
        keys.forEach(function (key) {
          try {
            /** @type {any} */ var j = JSON.parse(localStorage.getItem(key) || ""), own = '"' + key.slice(NOTED.length) + ".";
            var had = by && by.indexOf(own) === 0 ? parseInt(by.slice(own.length), 10) : by === j.base ? 0 : Infinity;
            j.saves.forEach(function (/** @type {any} */ s) {
              if (s.n <= had) return;
              Object.keys(s.out).forEach(function (k) { if (s.out[k]) st.put(JSON.stringify(s.out[k]), k); else st.delete(k); });
              st.put(by = own + s.n + '"', "mark");
            });
          } catch (e) {}
        });
      };
      tx.oncomplete = function () { try { keys.forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {} resolve(null); };
      tx.onabort = function () { resolve(null); };
    });
  }
  /** @param {any=} full @param {any=} compact @param {boolean=} small */ function persist(out, full, compact, small) {
    /** @type {any} */ var tx, n = 0;
    var done = false, late = false;
    writes++;
    function status(/** @type {boolean} */ ok) {
      if (done) return;
      done = true; writes--; open.delete(tx);
      if (ok) base = '"' + TAB + "." + n + '"';
      // what reached the database, or came after another window's save, is settled
      if ((ok || late) && noted.length) { noted = noted.filter(function (s) { return s.n > n; }); keepNoted(); }
      if (late) { S.stale = true; cancelSave(); if (S.onOutdated) S.onOutdated(); return; }
      if (!ok) { baseline = null; T("Browser save failed"); }
      if (S.localOk !== ok) { S.localOk = ok; S.onStatus(); }
    }
    try {
      tx = mirror.transaction("docs", "readwrite");
      var st = tx.objectStore("docs");
      var last = st.get("mark");
      last.onsuccess = function () {
        if (known(last.result)) return;
        late = true; // another window saved after this one read: undo this save
        try { tx.abort(); } catch (e) { late = false; }
      };
      if (full) st.clear();
      else if (compact) ["grade-", "delta-"].forEach(function (key) { st.delete(G.IDBKeyRange.bound(key, key + "\uffff")); });
      Object.keys(out).forEach(function (key) {
        var val = out[key];
        if (val === null || (key.indexOf("n-") === 0 && !val.notes.length)) st.delete(key);
        else st.put(JSON.stringify(val), key);
      });
      tx.oncomplete = function () { status(true); };
      tx.onabort = function () { status(false); };
      st.put(JSON.stringify(leaveMark()), "mark"); n = marks;
      if (small) { noted.push({ n: n, out: out }); keepNoted(); }
      open.add(tx);
      if (G.document && G.document.visibilityState === "hidden") commitOpen();
    } catch (e) {
      if (tx) tx.abort();
      status(false);
    }
  }
  function month(id) { var d = new Date(id); return d.getFullYear() * 100 + d.getMonth() + 1; }
  function packRev(r) { return [r.id, r.cid, r.ease, r.ivl, r.lastIvl || 0, r.time || 0, r.type || 0, r.local ? 1 : 0, r.notFirst ? 1 : 0].concat(r.confidence ? [r.confidence] : []); }
  function unpackRev(a) { var r = /** @type {Record<string, any>} */ ({ id: a[0], cid: a[1], ease: a[2], ivl: a[3], lastIvl: a[4], time: a[5], type: a[6] }); if (a[7]) r.local = 1; if (a[8]) r.notFirst = 1; if (a[9]) r.confidence = a[9]; return r; }

  // Split a collection into documents.
  /** @param {any=} only */ function docs(/** @type {OSRCol} */ col, only) {
    var d = col.d, out = /** @type {Record<string, any>} */ ({});
    if (!only || only.meta) {
      out.meta = { v: 1, crt: d.crt, conf: d.conf, decks: d.decks, dconf: d.dconf, models: d.models, tasks: d.tasks,
        sync: d.sync, dayCounts: d.dayCounts, settings: d.settings || {}, tutorLog: d.tutorLog || [], exams: d.exams || null, readings: d.readings || [], mistakeNotes: d.mistakeNotes || {}, sources: (d.sources || []).map(function (s) { return { id: s.id, did: s.did, name: s.name, len: (s.text || "").length }; }) };
    }
    var chunks = /** @type {Record<string, any>} */ ({});
    if (!only || only.notes) {
      d.notes.forEach(function (n) {
        var k = n.k || 0;
        if (only && only.notes && !only.notes[k]) return;
        (chunks[k] = chunks[k] || { notes: [], cards: [] }).notes.push(n);
      });
      d.cards.forEach(function (/** @type {OSRCard} */ c) {
        var n = col.note[c.nid]; if (!n) return;
        var k = n.k || 0; if (chunks[k]) chunks[k].cards.push(c);
      });
      if (only && only.notes) for (var k in only.notes) if (!chunks[k]) chunks[k] = { notes: [], cards: [] };
      for (k in chunks) out["n-" + k] = chunks[k];
    }
    if (!only || only.revlog) {
      var months = /** @type {Record<string, any>} */ ({});
      d.revlog.forEach(function (r) { var m = month(r.id); if (only && only.months && !only.months[m]) return; (months[m] = months[m] || []).push(packRev(r)); });
      if (only && only.months) for (var mm in only.months) if (!months[mm]) months[mm] = [];
      for (var m in months) out["r-" + m] = { rev: months[m] };
    }
    if (!only || only.sources) (d.sources || []).forEach(function (s) { if (!only || !only.sources || only.sources[s.id]) out["s-" + s.id] = s; });
    if (only && only.sources) Object.keys(only.sources).forEach(function (id) {
      if (only.sources[id] === "delete") out["s-" + id] = null;
    });
    return out;
  }
  function assemble(map) {
    var meta = map.meta; if (!meta) return null;
    var d = K.emptyCol();
    ["crt", "conf", "decks", "dconf", "models", "tasks", "sync", "dayCounts", "settings", "tutorLog", "exams", "readings", "mistakeNotes"].forEach(function (k) { if (meta[k] != null) d[k] = meta[k]; });
    d.notes = []; d.cards = []; d.revlog = []; d.sources = [];
    Object.keys(map).forEach(function (key) {
      var v = map[key];
      if (key.indexOf("n-") === 0) { (v.notes || []).forEach(function (n) { d.notes.push(n); }); (v.cards || []).forEach(function (c) { d.cards.push(c); }); }
      else if (key.indexOf("r-") === 0) (v.rev || []).forEach(function (a) { d.revlog.push(unpackRev(a)); });
      else if (key.indexOf("s-") === 0 && v && (!meta.sources || meta.sources.some(function (s) { return s.id === v.id; }))) d.sources.push(v);
    });
    d.revlog.sort(function (a, b) { return a.id - b.id; });
    var srcMeta = meta.sources || [];
    srcMeta.forEach(function (sm) { if (!d.sources.some(function (s) { return s.id === sm.id; })) d.sources.push({ id: sm.id, did: sm.did, name: sm.name, text: "" }); });
    return d;
  }

  // Keep chunks under the document cap. A full save packs every note in
  // order; otherwise notes from an over-full chunk move to the newest chunk
  // with room (earlier versions opened a new chunk for every moved note,
  // which left thousands of one-note chunks).
  function rechunk(col) {
    var all = col.dirty.full || col.d.conf.fillChunk == null, max = 0;
    function cost(n) { return JSON.stringify(n).length + JSON.stringify(col.cardsOf[n.id] || []).length; }
    function move(n, /** @type {number} */ k) { col.dirty.notes[n.k || 0] = 1; n.k = k; col.dirty.notes[k] = 1; }
    if (all) {
      var k = 0, used = 0;
      col.d.notes.forEach(function (n) {
        var b = cost(n);
        if (used && used + b > CHUNK_BYTES) { k++; used = 0; }
        used += b;
        if ((n.k || 0) !== k) move(n, k);
      });
      col.d.conf.fillChunk = k;
      return;
    }
    col.d.notes.forEach(function (n) { if (n.k > max) max = n.k; });
    max = Math.max(max, col.d.conf.fillChunk || 0);
    var look = /** @type {Record<string, any>} */ ({}), size = /** @type {Record<string, any>} */ ({}), /** @type {any[]} */ todo = [];
    for (var d in col.dirty.notes) look[d] = 1;
    look[max] = 1;
    col.d.notes.forEach(function (n) {
      var k = n.k || 0; if (!look[k]) return;
      var b = cost(n); todo.push([n, b]); size[k] = (size[k] || 0) + b;
    });
    var bytesByChunk = /** @type {Record<string, any>} */ ({}), fill = max;
    todo.forEach(function (x) {
      var n = x[0], b = x[1], k = n.k || 0;
      if (!bytesByChunk[k] || bytesByChunk[k] + b <= CHUNK_BYTES) { bytesByChunk[k] = (bytesByChunk[k] || 0) + b; return; }
      var t = fill; while (t === k || (size[t] || 0) + b > CHUNK_BYTES) t++;
      size[k] -= b; size[t] = (size[t] || 0) + b; fill = t;
      move(n, t);
    });
    col.d.conf.fillChunk = fill;
  }

  // Pictures for the look (wallpaper, profile photo): kept out of the
  // collection record, so saving a review never rewrites them.
  var IMG = /** @type {Record<string, any>} */ ({});
  function imgKey(/** @type {string} */ n) { return LS + ":img:" + n; }
  function image(/** @type {string} */ name) {
    if (name in IMG) return IMG[name];
    try { IMG[name] = localStorage.getItem(imgKey(name)) || ""; } catch (e) { IMG[name] = ""; }
    return IMG[name];
  }
  function setImage(/** @type {string} */ name, data) {
    IMG[name] = data || "";
    try { if (data) localStorage.setItem(imgKey(name), data); else localStorage.removeItem(imgKey(name)); } catch (e) {}
    if (S.mode === "db" && S.db) write("x-" + name, data ? { data: data } : null);
  }
  function takeImages(map) {
    Object.keys(map || {}).forEach(function (k) {
      if (k.indexOf("x-") !== 0) return;
      var n = k.slice(2), v = map[k] && map[k].data;
      if (typeof v !== "string") return;
      IMG[n] = v; try { localStorage.setItem(imgKey(n), v); } catch (e) {}
    });
  }

  // Read the account's documents. "unknown" when only an empty offline cache answered.
  function readAccount() {
    return S.db.collection(S.base).get().then(function (snap) {
      T("collection received: " + snap.docs.length + " documents" + (snap.metadata && snap.metadata.fromCache ? " (from cache)" : ""));
      if (snap.metadata && snap.metadata.fromCache && !snap.docs.length) return { data: "unknown", map: null };
      var map = /** @type {Record<string, any>} */ ({});
      snap.docs.forEach(function (doc) { map[doc.id] = own(doc.data()); });
      takeImages(map);
      return { data: map.meta ? assemble(map) : "empty", map: map };
    });
  }

  // Load the collection: the browser copy first (fast), then the account's.
  // If the account is there but its documents couldn't be read, the mode is
  // "unread": nothing is written to the account (what's open may be the
  // example decks or an old browser copy) until retry() has read it.
  // onSlow runs once if the account hasn't answered after a few seconds, so the
  // app can open anyway; the account's answer is still taken if it comes later.
  function load(onLocal, onSlow) {
    return browserCopy().then(function (local) { return loadAccount(local, onLocal, onSlow); });
  }
  function loadAccount(local, onLocal, onSlow) {
    if (local && onLocal) onLocal(local);
    return new Promise(function (resolve) {
      var done = false;
      /** @param {any=} map */ function finish(/** @type {string} */ mode, data, map) { if (done) return; done = true; clearTimeout(slow); S.mode = mode; S.onStatus(); resolve({ mode: mode, data: data, local: local, map: map || null }); }
      var slow = setTimeout(function () { if (!done && onSlow) onSlow(S.step); }, SLOW_MS);
      var timer = setTimeout(function () { T("gave up waiting for the account"); finish(S.db ? "unread" : "local", S.db ? "unknown" : null); }, GIVE_UP_MS);
      S.step = "storage";
      Promise.all([G.claudeUse("db"), G.claudeUse("user")]).then(function (r) {
        var db = r[0], user = r[1];
        T("account storage " + (db ? "available" : "not available") + ", user " + (user ? "available" : "not available"));
        if (!db || !user) { clearTimeout(timer); return finish("local", null); }
        S.step = "account";
        return user.id().then(function (id) {
          T("user id received");
          S.db = db; S.base = "data/users/" + id + "/lists/osr"; S.step = "collection";
          return readAccount().then(function (r) {
            clearTimeout(timer);
            finish(r.data === "unknown" ? "unread" : "db", r.data, r.map);
          });
        });
      }).catch(function (e) { T("account failed: " + ((e && (e.message || e.code)) || e)); clearTimeout(timer); finish(S.db ? "unread" : "local", S.db ? "unknown" : null); });
    });
  }

  // Read the account again after "unread". Resolves { data, map } with data an
  // assembled collection, "empty" or "unknown"; writes stay off until the app
  // has opened what was read and calls allow().
  function retry() {
    if (S.mode !== "unread" || !S.db || !S.base) return Promise.resolve({ data: "unknown", map: null });
    if (S.retrying) return S.retrying;
    T("reading the account again");
    S.retrying = readAccount().catch(function (e) { T("account failed again: " + ((e && (e.message || e.code)) || e)); return { data: "unknown", map: null }; })
      .then(function (r) { S.retrying = null; return r; });
    return S.retrying;
  }
  // The account has been read and its collection is open: save to it from now on.
  // A save still waiting belongs to what was open before, so it's dropped.
  function allow() {
    cancelSave(); S.col = null;
    S.mode = "db"; S.error = null; S.onStatus();
  }

  // The previous version of the app kept decks, cards and sources here.
  function legacy() {
    if (!S.db) return Promise.resolve(null);
    var base = S.base.replace(/osr$/, "");
    return Promise.all(["decks", "cards", "sources"].map(function (k) {
      return S.db.collection(base + k).get().then(function (s) { return s.docs.map(function (d) { return own(d.data()); }); }).catch(function () { return []; });
    })).then(function (r) { return r[0].length || r[1].length ? { decks: r[0], cards: r[1], sources: r[2] } : null; });
  }

  function write(key, value) {
    if (S.mode !== "db" || !S.db) return; // never before the account has been read
    if (S.writing[key]) { S.queued[key] = value; return; }
    S.writing[key] = true;
    var ref = S.db.collection(S.base).doc(key);
    var p = value === null ? ref.delete() : ref.set(JSON.parse(JSON.stringify(value)));
    p.then(function () { S.last[key] = Date.now(); delete S.failed[key]; if (!Object.keys(S.failed).length) S.error = null; },
      function (/** @type {any} */ e) { S.failed[key] = { value: value }; S.error = (e && e.message) || String(e); retryLater(); })
      .then(function () {
        S.writing[key] = false;
        if (key in S.queued) { var v = S.queued[key]; delete S.queued[key]; write(key, v); } else S.onStatus();
      });
  }
  // A document the account didn't take is sent again: after 5 seconds, then
  // less and less often up to 5 minutes apart, and when the connection returns.
  var wait = 5000;
  function retryLater() {
    if (S.again) return;
    S.again = setTimeout(retryFailed, wait);
    wait = Math.min(wait * 2, 300000);
  }
  function retryFailed() {
    clearTimeout(S.again); S.again = null;
    var keys = Object.keys(S.failed);
    if (!keys.length) { wait = 5000; return; }
    // a newer value already on its way replaces the one that failed
    keys.forEach(function (key) { if (!S.writing[key]) write(key, S.failed[key].value); });
    S.again = setTimeout(retryFailed, wait);
  }
  if (G.addEventListener) G.addEventListener("online", retryFailed);
  // Save what changed, a moment after the last change.
  function cancelSave() {
    clearTimeout(S.timer);
    if (S.idle != null) G.cancelIdleCallback(S.idle);
    S.timer = S.idle = null;
  }
  // A field-only edit cannot change chunk membership. Fall back to the
  // document path for added clozes, sync, other dirty work or compaction.
  function saveNote(/** @type {OSRCol} */ col, /** @type {OSRNote} */ note) {
    if (closed(col)) return false;
    if (!mirror || S.oldMirror || baseline !== col.d || S.mode !== "local" || S.timer || S.idle != null ||
        deltaCount >= 128 || col.dirty.full || col.dirty.sources || col.dirty.revlog) return false;
    var out = /** @type {Record<string, any>} */ ({});
    out["delta-note-" + note.id] = { change: "note", note: note };
    patches[note.k || 0] = 1; deltaCount++;
    persist(out, false, false, true);
    delete col.dirty.notes[note.k || 0];
    col.dirty.meta = false; // editNote only takes this path when nothing else was waiting
    return true;
  }
  // grade: the review an answer made. undone: { cid, rid } of an answer taken back.
  /** @param {any=} now @param {any=} grade @param {any=} undone */ function save(/** @type {OSRCol} */ col, now, grade, undone) {
    if (closed(col)) return;
    // General edits, undo and account writes use the normal document path.
    // A grade is written at once even while such a save waits: on a slow device
    // that save may be too big to finish if the page is closed first. The grade
    // stays in the waiting save too, which then replaces its small records.
    var waiting = !!S.timer || S.idle != null;
    if ((undone || (grade && deltaCount < 128)) && !S.oldMirror && mirror && baseline === col.d && S.mode === "local") {
      var card = col.card[(grade || undone).cid], note = col.note[card.nid], out = /** @type {Record<string, any>} */ ({});
      if (grade) { out["delta-review-" + grade.id] = { change: "review", rev: grade }; out["delta-undo-" + grade.id] = null; }
      else { out["delta-review-" + undone.rid] = null; out["delta-undo-" + undone.rid] = { change: "undo", id: undone.rid }; }
      out["delta-note-" + note.id] = { change: "note", note: note };
      col.cardsOf[note.id].forEach(function (c) { out["delta-card-" + c.id] = { change: "card", card: c }; });
      deltaCount++;
      patches[note.k || 0] = months[month(grade ? grade.id : undone.rid)] = 1;
      // what a grade changes in meta (the tutor's log of this answer, day counts) rides
      // along as one record per key, replaced each grade, so it isn't lost on reload
      ["tutorLog", "dayCounts"].forEach(function (k) { if (col.d[k] != null) out["delta-meta-" + k] = { change: "meta", key: k, value: col.d[k] }; });
      persist(out, false, false, true);
      if (!waiting) { col.dirty = { notes: {}, meta: false, revlog: false }; return; }
    }
    cancelSave(); S.col = col;
    S.timer = setTimeout(function () {
      S.timer = null;
      if (now || !G.requestIdleCallback) flush(col);
      else S.idle = G.requestIdleCallback(function () { S.idle = null; flush(col); }, { timeout: 1200 });
    }, now ? 0 : 900);
  }
  function flush(/** @type {OSRCol} */ col) {
    if (col === S.col) cancelSave();
    var dirty = col.dirty;
    if (!dirty.meta && !Object.keys(dirty.notes).length && !dirty.revlog && !dirty.sources) return;
    if (closed(col)) return;
    var compact = mirror && Object.keys(patches).length && (dirty.revlog || Object.keys(dirty.notes).length);
    // compaction drops the delta records, the meta ones too: meta must be written with it
    if (compact) { Object.assign(dirty.notes, patches); dirty.meta = true; }
    if (Object.keys(dirty.notes).length || col.d.conf.fillChunk == null) rechunk(col);
    var only = { meta: dirty.meta, notes: Object.keys(dirty.notes).length ? dirty.notes : null, revlog: dirty.revlog, months: null, sources: dirty.sources || null };
    if (dirty.revlog) {
      only.months = {};
      var m = dirty.months || {};
      if (!Object.keys(m).length) { var t = Date.now(); m[month(t)] = 1; m[month(t - 40 * 864e5)] = 1; }
      only.months = dirty.allMonths ? null : m;
    }
    if (compact) {
      only.revlog = true;
      if (!dirty.allMonths) only.months = Object.assign({}, only.months, months);
    }
    var full = !!dirty.full, out = docs(col, full ? null : only);
    // chunks a full repack emptied must go from the account copy too
    if (full) Object.keys(dirty.notes).forEach(function (k) { if (!out["n-" + k]) out["n-" + k] = null; });
    col.dirty = { notes: {}, meta: false, revlog: false };
    // the first time, the browser copy needs every document
    if (mirror) {
      var replace = full || baseline !== col.d || S.oldMirror;
      S.oldMirror = false;
      if (replace || compact) { deltaCount = 0; patches = {}; months = {}; }
      baseline = col.d;
      var local = replace && !full ? docs(col) : out;
      // meta written whole supersedes the per-grade meta records
      if (local.meta && !replace) local = Object.assign({ "delta-meta-tutorLog": null, "delta-meta-dayCounts": null }, local);
      persist(local, replace, compact);
    } else { S.localOk = lsIndex() || full ? lsWrite(out, full) : lsWrite(docs(col), true); leaveMark(); }
    if (S.mode !== "db" || !S.db) { S.onStatus(); return; }
    Object.keys(out).forEach(function (k) {
      if (out[k] === null || (k.indexOf("n-") === 0 && !out[k].notes.length)) write(k, null);
      else write(k, out[k]);
    });
  }
  // Save straight away if the page is closing with a save still waiting.
  function flushPending() { if ((S.timer || S.idle != null) && S.col) flush(S.col); commitOpen(); }
  G.addEventListener && G.addEventListener("pagehide", flushPending);
  G.document && G.document.addEventListener("visibilitychange", function () { if (G.document.visibilityState === "hidden") flushPending(); });
  function saveAll(/** @type {OSRCol} */ col) {
    cancelSave();
    col.dirty = { notes: {}, meta: true, revlog: true, allMonths: true, sources: null, full: true };
    col.d.notes.forEach(function (n) { col.dirty.notes[n.k || 0] = 1; });
    flush(col);
  }
  // Rewrite the whole browser copy (new format, packed chunks) when idle.
  function upgrade(/** @type {OSRCol} */ col) {
    if (!S.oldMirror) return;
    col.dirty = { notes: {}, meta: true, revlog: true, allMonths: true, sources: null, full: true };
    col.d.notes.forEach(function (n) { col.dirty.notes[n.k || 0] = 1; });
    save(col);
  }
  function remove(key) { if (mirror) persist({ [key]: null }, false, false); else lsRemove(key); if (S.mode === "db" && S.db) write(key, null); }
  function pending() { return writes > 0 || !!S.timer || S.idle != null || Object.keys(S.writing).some(function (k) { return S.writing[k]; }); }

  // Automatic backups: a copy of the browser's records, made at most once a day
  // while the page is idle and before anything that replaces the collection.
  // The records are copied as they are stored, so nothing is packed again, and
  // compressed. The newest 7 days are kept, then one a week for 4 weeks.
  /** @returns {Promise<any>} */
  function backupDb() {
    return new Promise(function (ok, no) {
      var r = G.indexedDB.open("osr-backups", 2);
      r.onupgradeneeded = function (/** @type {any} */ e) {
        if (!e.oldVersion) { r.result.createObjectStore("copies", { keyPath: "at" }); r.result.createObjectStore("list", { keyPath: "at" }); }
        r.result.createObjectStore("folder");
      };
      r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); };
    });
  }
  /** @param {any} tx @param {() => any} [value] @returns {Promise<any>} */
  function done(tx, value) { return new Promise(function (ok, no) { tx.oncomplete = function () { ok(value && value()); }; tx.onabort = tx.onerror = function () { no(tx.error); }; }); }
  /** @param {any} blob @param {any} Stream */
  function pipe(blob, Stream) { return new Response(blob.stream().pipeThrough(new Stream("gzip"))); }
  function backups() {
    return backupDb().then(function (db) { var tx = db.transaction("list"), r = tx.objectStore("list").getAll(); return done(tx, function () { db.close(); return r.result.reverse(); }); });
  }
  /** @param {{at: number, why: string}[]} list newest first @param {number} now */
  function keepBackups(list, now) {
    /** @type {any} */ var days = {}; /** @type {any} */ var weeks = /** @type {Record<string, any>} */ ({});
    return list.filter(function (b, i) {
      var age = (now - b.at) / 864e5, day = new Date(b.at).toDateString(), week = Math.floor(b.at / 6048e5);
      if (i === 0) { days[day] = 1; return true; }
      if (age < 7) { if (days[day] && !b.why) return false; days[day] = 1; return true; }
      if (age > 35 || weeks[week]) return false;
      weeks[week] = 1; return true;
    }).slice(0, 14);
  }
  // why: "" for the daily one, else what was about to happen. Resolves true when a copy was made.
  /** @param {string} why @returns {Promise<boolean>} */
  function backup(why) {
    var src = mirror;
    if (!src || !G.CompressionStream) return Promise.resolve(false);
    var now = Date.now();
    if (why) flushPending();
    return backups().then(function (/** @type {any[]} */ list) {
      if (!why && list[0] && new Date(list[0].at).toDateString() === new Date(now).toDateString()) return false;
      var tx = src.transaction("docs"), st = tx.objectStore("docs"), keys = st.getAllKeys(), values = st.getAll();
      return done(tx).then(function () {
        if (keys.result.indexOf("meta") < 0) return false;
        var parts = ["["];
        keys.result.forEach(function (/** @type {any} */ k, /** @type {number} */ i) { var v = values.result[i]; parts.push((i ? "," : "") + JSON.stringify([k, typeof v === "string" ? v : JSON.stringify(v)])); });
        parts.push("]");
        // bytes, not a Blob: Safari can refuse to store Blobs in IndexedDB
        return pipe(new Blob(parts), G.CompressionStream).arrayBuffer().then(function (data) {
          var entry = { at: now, why: why || "", bytes: data.byteLength }; /** @type {any} */ var keep = /** @type {Record<string, any>} */ ({});
          keepBackups([entry].concat(list), now).forEach(function (b) { keep[b.at] = 1; });
          return backupDb().then(function (db) {
            var w = db.transaction(["copies", "list"], "readwrite");
            list.forEach(function (b) { if (!keep[b.at]) { w.objectStore("copies").delete(b.at); w.objectStore("list").delete(b.at); } });
            w.objectStore("copies").put({ at: now, data: data }); w.objectStore("list").put(entry);
            return done(w, function () { db.close(); return true; });
          });
        });
      });
    }).catch(function (e) { T("backup failed: " + ((e && e.message) || e)); return false; });
  }
  /** @param {number} at */
  function readBackup(at) {
    return backupDb().then(function (db) { var tx = db.transaction("copies"), r = tx.objectStore("copies").get(at); return done(tx, function () { db.close(); return r.result; }); })
      .then(function (row) { return pipe(new Blob([row.data]), G.DecompressionStream).json(); })
      .then(function (/** @type {any[]} */ rows) {
        var data = decode(rows.map(function (r) { return r[0]; }), rows.map(function (r) { return r[1]; }));
        if (!data) throw new Error("This backup can't be read.");
        return data;
      });
  }
  /** @param {any} col */
  function daily(col) { if (col && !col.d.sample) { protect(); backup("").then(function () { return toFolder(col); }).catch(function (e) { T("folder backup failed: " + ((e && e.message) || e)); }); } }
  // A folder on the computer the daily copy also goes to (browsers that can: Chrome, Edge).
  // Row "now" is {dir, day, ok}. Pass a row to set it, null to forget it, nothing to read it.
  /** @param {any} [row] @returns {Promise<any>} */
  function folder(row) {
    return backupDb().then(function (db) {
      var tx = db.transaction("folder", row === undefined ? "readonly" : "readwrite"), st = tx.objectStore("folder");
      var r = row === undefined ? st.get("now") : row ? st.put(row, "now") : st.delete("now");
      return done(tx, function () { db.close(); return row === undefined ? r.result : row; });
    });
  }
  // One file a day, the newest 14 kept. Resolves false when there is nothing to do.
  /** @param {any} col */
  async function toFolder(col) {
    var f = await folder(), now = new Date(), day = now.getFullYear() + "-" + ("0" + (now.getMonth() + 1)).slice(-2) + "-" + ("0" + now.getDate()).slice(-2);
    if (!f || f.day === day) return false;
    var ok = await f.dir.queryPermission({ mode: "readwrite" }) === "granted";
    if (ok) try {
      var w = await (await f.dir.getFileHandle("neurogenesis-" + day + ".json", { create: true })).createWritable();
      await w.write(JSON.stringify({ kind: "osr-backup", ver: 1, at: +now, col: col.d })); await w.close();
      var old = [];
      for await (var name of f.dir.keys()) if (/^neurogenesis-\d{4}-\d\d-\d\d\.json$/.test(name)) old.push(name);
      for (name of old.sort().slice(0, -14)) await f.dir.removeEntry(name);
    } catch (e) { ok = false; }
    await folder({ dir: f.dir, day: ok ? day : f.day, ok: ok });
    return ok;
  }
  // Ask the browser not to clear this site's data when space runs low.
  function protect() {
    var st = G.navigator && G.navigator.storage;
    if (!st || !st.persist) return Promise.resolve(null);
    return st.persisted().then(function (yes) { return yes || st.persist(); }).catch(function () { return null; });
  }

  G.OSRStore = { backup: backup, keepBackups: keepBackups, backups: backups, readBackup: readBackup, protect: protect, daily: daily, folder: folder, toFolder: toFolder, S: S, load: load, retry: retry, outdated: outdated, reread: reread, allow: allow, legacy: legacy, save: save, flush: flush, saveAll: saveAll, lsGet: lsGet, pending: pending, month: month,
    saveNote: saveNote, upgrade: upgrade, remove: remove, image: image, setImage: setImage, assemble: assemble, docs: docs, packRev: packRev, unpackRev: unpackRev };
})(window);
