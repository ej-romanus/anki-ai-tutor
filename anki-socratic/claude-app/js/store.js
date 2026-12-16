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
  var T = function (m) { if (G.osrTrace) G.osrTrace(m); };
  var SLOW_MS = 4000, GIVE_UP_MS = 90000;
  var S = { db: null, base: "", mode: "pending", writing: {}, queued: {}, timer: null, onStatus: function () {}, last: {} };

  // Claude's storage hands back read-only (frozen) data; the collection is
  // edited in place, so work on a copy.
  function own(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  // The browser's own copy, for a fast start: the same documents as the
  // account's, one storage key each, so a save rewrites only what changed
  // (writing the whole collection after every answer made the app stutter).
  var LP = LS + ":doc:", LIDX = LS + ":docs", lsKeys = null;
  function lsIndex() {
    if (lsKeys) return lsKeys;
    try { var idx = JSON.parse(localStorage.getItem(LIDX) || "null"); if (idx && idx.keys) { lsKeys = {}; idx.keys.forEach(function (k) { lsKeys[k] = 1; }); } } catch (e) {}
    return lsKeys;
  }
  function lsGet() {
    try {
      var idx = lsIndex();
      if (idx) {
        var map = {}, ok = true;
        Object.keys(idx).forEach(function (k) { var v = localStorage.getItem(LP + k); if (v == null) ok = false; else map[k] = JSON.parse(v); });
        var d = ok && map.meta ? assemble(map) : null;
        if (d) return { d: d };
      }
      var s = localStorage.getItem(LS); return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  }
  function lsWrite(out, full) {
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

  function month(id) { var d = new Date(id); return d.getFullYear() * 100 + d.getMonth() + 1; }
  function packRev(r) { return [r.id, r.cid, r.ease, r.ivl, r.lastIvl || 0, r.time || 0, r.type || 0, r.local ? 1 : 0, r.notFirst ? 1 : 0].concat(r.confidence ? [r.confidence] : []); }
  function unpackRev(a) { var r = { id: a[0], cid: a[1], ease: a[2], ivl: a[3], lastIvl: a[4], time: a[5], type: a[6] }; if (a[7]) r.local = 1; if (a[8]) r.notFirst = 1; if (a[9]) r.confidence = a[9]; return r; }

  // Split a collection into documents.
  function docs(col, only) {
    var d = col.d, out = {};
    if (!only || only.meta) {
      out.meta = { v: 1, crt: d.crt, conf: d.conf, decks: d.decks, dconf: d.dconf, models: d.models, tasks: d.tasks,
        sync: d.sync, dayCounts: d.dayCounts, settings: d.settings || {}, tutorLog: d.tutorLog || [], exams: d.exams || null, sources: (d.sources || []).map(function (s) { return { id: s.id, did: s.did, name: s.name, len: (s.text || "").length }; }) };
    }
    var chunks = {};
    if (!only || only.notes) {
      d.notes.forEach(function (n) {
        var k = n.k || 0;
        if (only && only.notes && !only.notes[k]) return;
        (chunks[k] = chunks[k] || { notes: [], cards: [] }).notes.push(n);
      });
      d.cards.forEach(function (c) {
        var n = col.note[c.nid]; if (!n) return;
        var k = n.k || 0; if (chunks[k]) chunks[k].cards.push(c);
      });
      if (only && only.notes) for (var k in only.notes) if (!chunks[k]) chunks[k] = { notes: [], cards: [] };
      for (k in chunks) out["n-" + k] = chunks[k];
    }
    if (!only || only.revlog) {
      var months = {};
      d.revlog.forEach(function (r) { var m = month(r.id); if (only && only.months && !only.months[m]) return; (months[m] = months[m] || []).push(packRev(r)); });
      if (only && only.months) for (var mm in only.months) if (!months[mm]) months[mm] = [];
      for (var m in months) out["r-" + m] = { rev: months[m] };
    }
    if (!only || only.sources) (d.sources || []).forEach(function (s) { if (!only || !only.sources || only.sources[s.id]) out["s-" + s.id] = s; });
    return out;
  }
  function assemble(map) {
    var meta = map.meta; if (!meta) return null;
    var d = K.emptyCol();
    ["crt", "conf", "decks", "dconf", "models", "tasks", "sync", "dayCounts", "settings", "tutorLog", "exams"].forEach(function (k) { if (meta[k] != null) d[k] = meta[k]; });
    d.notes = []; d.cards = []; d.revlog = []; d.sources = [];
    Object.keys(map).forEach(function (key) {
      var v = map[key];
      if (key.indexOf("n-") === 0) { d.notes = d.notes.concat(v.notes || []); d.cards = d.cards.concat(v.cards || []); }
      else if (key.indexOf("r-") === 0) (v.rev || []).forEach(function (a) { d.revlog.push(unpackRev(a)); });
      else if (key.indexOf("s-") === 0) d.sources.push(v);
    });
    d.revlog.sort(function (a, b) { return a.id - b.id; });
    var srcMeta = meta.sources || [];
    srcMeta.forEach(function (sm) { if (!d.sources.some(function (s) { return s.id === sm.id; })) d.sources.push({ id: sm.id, did: sm.did, name: sm.name, text: "" }); });
    return d;
  }

  // Keep chunks under the document cap: move notes on from a full chunk.
  function rechunk(col) {
    var size = {}, max = 0;
    col.d.notes.forEach(function (n) {
      var k = n.k || 0, cs = col.cardsOf[n.id] || [];
      var b = JSON.stringify(n).length + JSON.stringify(cs).length;
      if ((size[k] || 0) + b > CHUNK_BYTES) {
        var fresh = Math.max(max, k) + 1; while ((size[fresh] || 0) + b > CHUNK_BYTES) fresh++;
        col.dirty.notes[k] = 1; n.k = fresh; k = fresh; col.dirty.notes[k] = 1;
      }
      size[k] = (size[k] || 0) + b; if (k > max) max = k;
    });
    col.d.conf.fillChunk = max;
  }

  // Pictures for the look (wallpaper, profile photo): kept out of the
  // collection record, so saving a review never rewrites them.
  var IMG = {};
  function imgKey(n) { return LS + ":img:" + n; }
  function image(name) {
    if (name in IMG) return IMG[name];
    try { IMG[name] = localStorage.getItem(imgKey(name)) || ""; } catch (e) { IMG[name] = ""; }
    return IMG[name];
  }
  function setImage(name, data) {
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
      var map = {};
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
    var local = lsGet();
    if (local && onLocal) onLocal(local);
    return new Promise(function (resolve) {
      var done = false;
      function finish(mode, data, map) { if (done) return; done = true; clearTimeout(slow); S.mode = mode; S.onStatus(); resolve({ mode: mode, data: data, local: local, map: map || null }); }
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
    clearTimeout(S.timer); S.timer = null; S.col = null;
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
    p.then(function () { S.last[key] = Date.now(); }, function (e) { S.error = (e && e.message) || String(e); S.onStatus(); })
      .then(function () {
        S.writing[key] = false;
        if (key in S.queued) { var v = S.queued[key]; delete S.queued[key]; write(key, v); } else S.onStatus();
      });
  }
  // Save what changed, a moment after the last change.
  function save(col, now) {
    clearTimeout(S.timer); S.col = col;
    S.timer = setTimeout(function () { S.timer = null; flush(col); }, now ? 0 : 900);
  }
  function flush(col) {
    var dirty = col.dirty;
    if (!dirty.meta && !Object.keys(dirty.notes).length && !dirty.revlog && !dirty.sources) return;
    if (Object.keys(dirty.notes).length || col.d.conf.fillChunk == null) rechunk(col);
    var only = { meta: dirty.meta, notes: Object.keys(dirty.notes).length ? dirty.notes : null, revlog: dirty.revlog, months: null, sources: dirty.sources || null };
    if (dirty.revlog) {
      only.months = {};
      var m = dirty.months || {};
      if (!Object.keys(m).length) { var t = Date.now(); m[month(t)] = 1; m[month(t - 40 * 864e5)] = 1; }
      only.months = dirty.allMonths ? null : m;
    }
    var full = !!dirty.full, out = docs(col, full ? null : only);
    col.dirty = { notes: {}, meta: false, revlog: false };
    // the first time, the browser copy needs every document
    S.localOk = lsIndex() || full ? lsWrite(out, full) : lsWrite(docs(col), true);
    if (S.mode !== "db" || !S.db) { S.onStatus(); return; }
    Object.keys(out).forEach(function (k) {
      if (k.indexOf("n-") === 0 && !out[k].notes.length) write(k, null);
      else write(k, out[k]);
    });
  }
  // Save straight away if the page is closing with a save still waiting.
  function flushPending() { if (S.timer && S.col) { clearTimeout(S.timer); S.timer = null; flush(S.col); } }
  G.addEventListener && G.addEventListener("pagehide", flushPending);
  G.document && G.document.addEventListener("visibilitychange", function () { if (G.document.visibilityState === "hidden") flushPending(); });
  function saveAll(col) {
    col.dirty = { notes: {}, meta: true, revlog: true, allMonths: true, sources: null, full: true };
    col.d.notes.forEach(function (n) { col.dirty.notes[n.k || 0] = 1; });
    flush(col);
  }
  function remove(key) { lsRemove(key); if (S.mode === "db" && S.db) write(key, null); }
  function pending() { return Object.keys(S.writing).some(function (k) { return S.writing[k]; }); }

  G.OSRStore = { S: S, load: load, retry: retry, allow: allow, legacy: legacy, save: save, flush: flush, saveAll: saveAll, lsGet: lsGet, pending: pending, month: month,
    remove: remove, image: image, setImage: setImage, assemble: assemble, docs: docs, packRev: packRev, unpackRev: unpackRev };
})(window);
