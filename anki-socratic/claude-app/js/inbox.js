/* Socratic Review — changes that arrive while the app is closed.
   A sync run elsewhere (the cloud AnkiWeb runner, cloud/README.md) starts
   from a snapshot of the collection in your account, syncs it, and leaves
   the difference as "inbox" documents: what each changed note, card,
   review, deck, preset, note type and setting is now, with a fingerprint
   of what it was in the snapshot. The app applies a change only where its
   own copy still matches that fingerprint, so anything you did in the
   meantime stays as you left it and goes out at the next sync. */
(function (G) {
  "use strict";
  var META = ["crt", "conf", "decks", "dconf", "models", "tasks", "sync", "dayCounts", "settings", "tutorLog"];
  var PART = 60000;

  // Key order differs between readers, so compare sorted copies.
  function canon(x) {
    if (x === undefined) return "null";
    if (x === null || typeof x !== "object") return JSON.stringify(x);
    if (Array.isArray(x)) return "[" + x.map(canon).join(",") + "]";
    return "{" + Object.keys(x).filter(function (k) { return x[k] !== undefined; }).sort().map(function (k) { return JSON.stringify(k) + ":" + canon(x[k]); }).join(",") + "}";
  }
  function hash(x) {
    var s = canon(x), h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519) + (h2 >>> 13); }
    return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + s.length.toString(36);
  }
  function revKey(a) { return a[0] + ":" + a[1]; }

  // What changed from base to post, record by record. keyOf picks a record's key.
  function diff(base, post, keyOf) {
    var b = /** @type {Record<string, any>} */ ({}), p = /** @type {Record<string, any>} */ ({}), /** @type {any[]} */ set = [], /** @type {any[]} */ gone = [];
    base.forEach(function (x) { b[keyOf(x)] = x; });
    post.forEach(function (x) { p[keyOf(x)] = x; });
    Object.keys(p).forEach(function (k) {
      if (!(k in b)) set.push({ k: k, v: p[k], h: null });
      else if (canon(b[k]) !== canon(p[k])) set.push({ k: k, v: p[k], h: hash(b[k]) });
    });
    Object.keys(b).forEach(function (k) { if (!(k in p)) gone.push({ k: k, h: hash(b[k]) }); });
    return { set: set, gone: gone };
  }
  function entries(o) { return Object.keys(o || {}).map(function (k) { return { k: k, v: o[k] }; }); }

  // base and post are collection data (col.d); revlog entries are packed.
  function compute(base, post, pack) {
    var out = { v: 1, meta: {}, notes: diff(base.notes, post.notes, function (n) { return String(n.id); }),
      cards: diff(base.cards, post.cards, function (c) { return String(c.id); }),
      revlog: diff(base.revlog.map(pack), post.revlog.map(pack), revKey) };
    META.forEach(function (key) {
      var a = base[key], b = post[key];
      if (canon(a) === canon(b)) return;
      if (Array.isArray(a) && Array.isArray(b)) out.meta[key] = Object.assign({ t: "arr" }, diff(a, b, function (x) { return String(x.id); }));
      else if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
        var d = diff(entries(a), entries(b), function (e) { return e.k; });
        out.meta[key] = { t: "obj", set: d.set.map(function (s) { return { k: s.k, v: s.v.v, h: s.h && hash(a[s.k]) }; }), gone: d.gone.map(function (g) { return { k: g.k, h: hash(a[g.k]) }; }) };
      } else out.meta[key] = { t: "val", v: b, h: hash(a) };
    });
    return out;
  }
  function count(delta) {
    var n = 0;
    ["notes", "cards", "revlog"].forEach(function (k) { n += delta[k].set.length + delta[k].gone.length; });
    Object.keys(delta.meta).forEach(function (k) { var m = delta.meta[k]; n += m.t === "val" ? 1 : m.set.length + m.gone.length; });
    return n;
  }

  // Apply a delta to the collection. Returns what was taken and what was kept.
  function apply(/** @type {OSRCol} */ col, delta, unpack) {
    var d = col.d, rep = { notes: 0, cards: 0, reviews: 0, settings: 0, removed: 0, kept: 0 };
    if (d.sample) {
      var ex = /** @type {Record<string, any>} */ ({}); d.notes.forEach(function (n) { if (n.example) ex[n.id] = 1; });
      d.notes = d.notes.filter(function (n) { return !ex[n.id]; });
      d.cards = d.cards.filter(function (/** @type {OSRCard} */ c) { return !ex[c.nid]; });
      d.decks = d.decks.filter(function (x) { return !x.example; });
      delete d.sample;
    }
    // one list of records: apply set and gone where the fingerprint matches
    function merge(list, part, keyOf, toRec, /** @type {string} */ tally) {
      var at = /** @type {Record<string, any>} */ ({}); list.forEach(function (x, i) { at[keyOf(x)] = i; });
      var drop = /** @type {Record<string, any>} */ ({});
      part.set.forEach(function (s) {
        var i = at[s.k], v = toRec(s.v);
        if (i == null) {
          if (s.h == null) { list.push(v); at[s.k] = list.length - 1; rep[tally]++; } else rep.kept++;
          return;
        }
        var cur = list[i];
        if (canon(cur) === canon(v)) return;
        if (s.h != null && hash(cur) === s.h) { list[i] = v; rep[tally]++; } else rep.kept++;
      });
      part.gone.forEach(function (g) {
        var i = at[g.k]; if (i == null) return;
        if (hash(list[i]) === g.h) { drop[i] = 1; rep.removed++; } else rep.kept++;
      });
      return Object.keys(drop).length ? list.filter(function (_, i) { return !drop[i]; }) : list;
    }
    var id = function (x) { return String(x.id); }, same = function (x) { return x; };
    Object.keys(delta.meta).forEach(function (key) {
      var m = delta.meta[key];
      if (m.t === "val") {
        if (canon(d[key]) === canon(m.v)) return;
        if (hash(d[key]) === m.h) { d[key] = m.v; rep.settings++; } else rep.kept++;
      } else if (m.t === "arr") d[key] = merge(d[key] || [], m, id, same, "settings");
      else {
        var obj = d[key] = d[key] || {};
        m.set.forEach(function (s) {
          if (canon(obj[s.k]) === canon(s.v)) return;
          if (s.h == null ? !(s.k in obj) : hash(obj[s.k]) === s.h) { obj[s.k] = s.v; rep.settings++; } else rep.kept++;
        });
        m.gone.forEach(function (g) { if (!(g.k in obj)) return; if (hash(obj[g.k]) === g.h) { delete obj[g.k]; rep.settings++; } else rep.kept++; });
      }
    });
    d.notes = merge(d.notes, delta.notes, id, same, "notes");
    d.cards = merge(d.cards, delta.cards, id, same, "cards");
    // reviews are compared packed, as the snapshot holds them
    var packed = d.revlog.map(G.OSRStore.packRev);
    packed = merge(packed, delta.revlog, revKey, same, "reviews");
    d.revlog = packed.map(unpack || G.OSRStore.unpackRev).sort(function (a, b) { return a.id - b.id; });
    col.reindex();
    return rep;
  }

  // Inbox documents carry the delta as plain JSON, split by records into
  // parts of about PART characters, each with a checksum of its content.
  function pack(delta, id) {
    /** @type {any[]} */ var parts = [], /** @type {any} */ cur = null, size = 0, at = Date.now();
    function fresh() { cur = { meta: {}, notes: { set: [], gone: [] }, cards: { set: [], gone: [] }, revlog: { set: [], gone: [] } }; parts.push(cur); size = 0; }
    fresh();
    function add(/** @type {string} */ kind, /** @type {string} */ list, x) { var n = canon(x).length; if (size && size + n > PART) fresh(); cur[kind][list].push(x); size += n; }
    Object.keys(delta.meta).forEach(function (k) { var n = canon(delta.meta[k]).length; if (size && size + n > PART) fresh(); cur.meta[k] = delta.meta[k]; size += n; });
    ["notes", "cards", "revlog"].forEach(function (kind) { ["set", "gone"].forEach(function (list) { delta[kind][list].forEach(function (x) { add(kind, list, x); }); }); });
    return Promise.resolve(parts.map(function (d, i) {
      return { key: "x-" + id + "-" + i, doc: { inbox: id, part: i, of: parts.length, at: at, sum: hash(d), d: d } };
    }));
  }
  // map: doc id -> data. Complete inboxes, oldest first: [{id, keys, delta}].
  // A part whose checksum doesn't match marks its whole inbox damaged.
  function read(map) {
    var by = /** @type {Record<string, any>} */ ({});
    Object.keys(map).forEach(function (k) {
      var v = map[k]; if (k.indexOf("x-") !== 0 || !v || !v.inbox) return;
      (by[v.inbox] = by[v.inbox] || { id: v.inbox, of: v.of, at: v.at || 0, parts: {}, keys: [] }).parts[v.part] = v;
      by[v.inbox].keys.push(k);
    });
    var ready = Object.keys(by).map(function (k) { return by[k]; }).filter(function (x) { return Object.keys(x.parts).length === x.of; })
      .sort(function (a, b) { return a.at - b.at; });
    return Promise.resolve(ready.map(function (x) {
      var delta = { v: 1, meta: {}, notes: { set: [], gone: [] }, cards: { set: [], gone: [] }, revlog: { set: [], gone: [] } };
      for (var i = 0; i < x.of; i++) {
        var p = x.parts[i];
        if (!p.d || hash(p.d) !== p.sum) return { id: x.id, keys: x.keys, damaged: true };
        Object.assign(delta.meta, p.d.meta || {});
        ["notes", "cards", "revlog"].forEach(function (kind) { ["set", "gone"].forEach(function (list) { delta[kind][list] = delta[kind][list].concat((p.d[kind] || {})[list] || []); }); });
      }
      return { id: x.id, keys: x.keys, delta: delta };
    }));
  }

  G.OSRInbox = { compute: compute, apply: apply, count: count, pack: pack, read: read, canon: canon, hash: hash };
})(window);
