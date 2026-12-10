/* Socratic Review — Anki through a file, for when there is no computer.
   A .colpkg (Anki's whole-collection backup, from Anki or AnkiMobile) is
   opened in the browser with SQLite (vendor/sqlite3.mjs), and this module
   answers the same calls the add-on's bridge answers (addon/sync.py):
   pull_meta, pull_notes, pull_revlog, media and push. The app's own sync
   (sync.js) then runs unchanged against it, and the result is written
   back as a .colpkg for Anki to import and upload to AnkiWeb.
   A deck package (.apkg) can be read the same way, one way only. */
(function (G) {
  "use strict";
  // A new preset starts as Anki's default one (deck_config row 1 of a fresh collection).
  var DEFAULT_PRESET = "CggAAIA/AAAgQRIEAAAgQSIcAACAPwAAgD8AAIA/AACAPwAAgD8AAIA/AACAP0gUUMgBXQAAIEBlZmamP22amZk/fQAAgD+AAZSdAogBAZABAZgBBKgBAbABCMABPK0CZmZmP8UCZmZmP+ACAQ==";
  var NOTE_PAGE = 400, REV_PAGE = 5000, MAX_PUSH = 2000, MEDIA_MAX = 6000000;
  var STOCK = { basic: "Basic", reversed: "Basic (and reversed card)", optional: "Basic (optional reversed card)",
    typein: "Basic (type in the answer)", cloze: "Cloze", io: "Image Occlusion", socratic: "Socratic Card" };

  // ------------------------------------------------------------ loading the tools
  var tools = null;
  function base() { return new URL(".", (G.document && G.document.baseURI) || G.location.href).href; }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = G.document.createElement("script"); s.src = src; s.onload = res; s.onerror = function () { rej(new Error("couldn't load " + src)); };
      G.document.head.appendChild(s);
    });
  }
  function loadTools() {
    if (tools) return tools;
    if (G.OSRFileAnkiTools) return (tools = Promise.resolve(G.OSRFileAnkiTools));
    var b = base();
    tools = Promise.all([
      G.fzstd ? null : loadScript(b + "vendor/fzstd.js"),
      import(b + "vendor/sqlite3.mjs").then(function (m) { return m.default({ print: function () {}, printErr: function () {} }); })
    ]).then(function (r) { return { S: r[1], zstd: G.fzstd }; }, function (e) { tools = null; throw e; });
    return tools;
  }

  // ------------------------------------------------------------ zip
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function unzip(bytes) {
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 70000); i--) if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("This isn't an Anki file (not a zip).");
    var n = u16(bytes, eocd + 10), p = u32(bytes, eocd + 16), out = {};
    for (var k = 0; k < n; k++) {
      if (u32(bytes, p) !== 0x02014b50) break;
      var method = u16(bytes, p + 10), csize = u32(bytes, p + 20), nl = u16(bytes, p + 28), el = u16(bytes, p + 30), cl = u16(bytes, p + 32), lo = u32(bytes, p + 42);
      var name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl));
      var start = lo + 30 + u16(bytes, lo + 26) + u16(bytes, lo + 28);
      out[name] = { method: method, data: bytes.subarray(start, start + csize) };
      p += 46 + nl + el + cl;
    }
    return out;
  }
  function inflate(data) {
    if (typeof DecompressionStream === "undefined") return Promise.reject(new Error("This browser can't open older Anki files. Export without “Support older Anki versions”."));
    var ds = new DecompressionStream("deflate-raw");
    var w = ds.writable.getWriter(); w.write(data); w.close();
    return new Response(ds.readable).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function entryBytes(e, zstd) {
    if (!e) return Promise.resolve(null);
    var p = e.method === 8 ? inflate(e.data) : Promise.resolve(e.data);
    return p.then(function (b) { return isZstd(b) ? zstd.decompress(b) : b; });
  }
  function isZstd(b) { return b && b.length > 4 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd; }
  // A zstd frame of raw (stored) blocks: valid for any zstd reader, no compressor needed.
  function zstdStore(data) {
    var blocks = Math.max(1, Math.ceil(data.length / 131072)), out = new Uint8Array(4 + 1 + 8 + blocks * 3 + data.length), o = 0;
    out.set([0x28, 0xb5, 0x2f, 0xfd, 0xe0], 0); o = 5;
    var n = data.length; for (var i = 0; i < 8; i++) { out[o++] = n % 256; n = Math.floor(n / 256); }
    for (var b = 0; b < blocks; b++) {
      var part = data.subarray(b * 131072, Math.min(data.length, (b + 1) * 131072)), h = (part.length << 3) | (b === blocks - 1 ? 1 : 0);
      out[o++] = h & 255; out[o++] = (h >> 8) & 255; out[o++] = (h >> 16) & 255;
      out.set(part, o); o += part.length;
    }
    return out;
  }

  // ------------------------------------------------------------ protobuf, kept field by field
  // A message is a list of [field, wiretype, value]; unknown fields pass through untouched.
  function pbDecode(b) {
    var out = [], o = 0;
    function varint() { var x = 0n, s = 0n, c; do { c = b[o++]; x |= BigInt(c & 127) << s; s += 7n; } while (c & 128); return x; }
    while (o < b.length) {
      var key = Number(varint()), f = key >>> 3, t = key & 7, v;
      if (t === 0) v = varint();
      else if (t === 1) { v = b.slice(o, o + 8); o += 8; }
      else if (t === 2) { var len = Number(varint()); v = b.slice(o, o + len); o += len; }
      else if (t === 5) { v = b.slice(o, o + 4); o += 4; }
      else throw new Error("unexpected protobuf wire type " + t);
      out.push([f, t, v]);
    }
    return out;
  }
  function pbEncode(msg) {
    var parts = [];
    function varint(x) { x = BigInt.asUintN(64, BigInt(x)); var a = []; do { var c = Number(x & 127n); x >>= 7n; a.push(x ? c | 128 : c); } while (x); return a; }
    msg.forEach(function (e) {
      parts.push(Uint8Array.from(varint((e[0] << 3) | e[1])));
      if (e[1] === 0) parts.push(Uint8Array.from(varint(e[2])));
      else if (e[1] === 2) { parts.push(Uint8Array.from(varint(e[2].length))); parts.push(e[2]); }
      else parts.push(e[2]);
    });
    var n = 0; parts.forEach(function (p) { n += p.length; });
    var out = new Uint8Array(n), o = 0; parts.forEach(function (p) { out.set(p, o); o += p.length; });
    return out;
  }
  var PB = {
    last: function (m, f) { for (var i = m.length - 1; i >= 0; i--) if (m[i][0] === f) return m[i]; return null; },
    int: function (m, f, d) { var e = PB.last(m, f); return e && e[1] === 0 ? Number(BigInt.asIntN(64, e[2])) : (d || 0); },
    bool: function (m, f) { return !!PB.int(m, f); },
    str: function (m, f) { var e = PB.last(m, f); return e && e[1] === 2 ? new TextDecoder().decode(e[2]) : ""; },
    msg: function (m, f) { var e = PB.last(m, f); return e && e[1] === 2 ? pbDecode(e[2]) : null; },
    float: function (m, f, d) { var e = PB.last(m, f); return e && e[1] === 5 ? new DataView(e[2].buffer, e[2].byteOffset, 4).getFloat32(0, true) : (d == null ? 0 : d); },
    floats: function (m, f) {
      var out = [];
      m.forEach(function (e) {
        if (e[0] !== f) return;
        if (e[1] === 5) out.push(new DataView(e[2].buffer, e[2].byteOffset, 4).getFloat32(0, true));
        else if (e[1] === 2) { var dv = new DataView(e[2].buffer, e[2].byteOffset, e[2].length); for (var i = 0; i + 4 <= e[2].length; i += 4) out.push(dv.getFloat32(i, true)); }
      });
      return out;
    },
    set: function (m, f, entry) {
      var at = -1;
      for (var i = m.length - 1; i >= 0; i--) if (m[i][0] === f) { at = i; m.splice(i, 1); }
      if (entry == null) return m;
      if (at < 0) { at = m.length; for (var j = 0; j < m.length; j++) if (m[j][0] > f) { at = j; break; } }
      m.splice(at, 0, entry);
      return m;
    },
    setInt: function (m, f, v) { return PB.set(m, f, v ? [f, 0, BigInt(Math.round(v))] : null); },
    setBool: function (m, f, v) { return PB.setInt(m, f, v ? 1 : 0); },
    setStr: function (m, f, s) { return PB.set(m, f, s ? [f, 2, new TextEncoder().encode(s)] : null); },
    setFloat: function (m, f, v) { if (!v) return PB.set(m, f, null); var b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return PB.set(m, f, [f, 5, b]); },
    setFloats: function (m, f, arr) {
      if (!arr || !arr.length) return PB.set(m, f, null);
      var b = new Uint8Array(arr.length * 4), dv = new DataView(b.buffer);
      arr.forEach(function (v, i) { dv.setFloat32(i * 4, v, true); });
      return PB.set(m, f, [f, 2, b]);
    }
  };

  // ------------------------------------------------------------ helpers
  function int(v, d) { var n = parseInt(v, 10); return isFinite(n) ? n : (d || 0); }
  function now() { return Math.floor(Date.now() / 1000); }
  function inList(ids) { return "(" + ids.map(function (x) { return String(Math.floor(Number(x))); }).join(",") + ")"; }
  function round4(x) { return Math.round(x * 10000) / 10000; }
  function stripHtmlMedia(s) {
    return String(s || "").replace(/<img[^>]*src=["']?([^"' >]+)[^>]*>/gi, " $1 ").replace(/\[sound:[^\]]*\]/g, "")
      .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();
  }
  function csum(s) { return G.OSRApkg.sha1(new TextEncoder().encode(stripHtmlMedia(s))) >>> 0; }
  function sortText(s) { return stripHtmlMedia(s).replace(/\s+/g, " "); }
  function b64(bytes) { var s = ""; for (var i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); }
  function unb64(s) { var bin = atob(s), a = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }
  // Anki's unicase collation: case-insensitive, by code point.
  function fold(s) { return s.toLowerCase(); }
  function cmp(a, b) {
    a = fold(a); b = fold(b);
    var ai = a[Symbol.iterator](), bi = b[Symbol.iterator]();
    for (;;) {
      var x = ai.next(), y = bi.next();
      if (x.done || y.done) return x.done && y.done ? 0 : x.done ? -1 : 1;
      var cx = x.value.codePointAt(0), cy = y.value.codePointAt(0);
      if (cx !== cy) return cx < cy ? -1 : 1;
    }
  }

  // ------------------------------------------------------------ the collection
  function Coll(S, bytes, pkg) {
    this.S = S; this.pkg = pkg;
    var c = S.capi, w = S.wasm;
    bytes = bytes.slice(); bytes[18] = 1; bytes[19] = 1; // rollback journal: an in-memory copy can't use WAL
    this.db = new S.oo1.DB();
    var p = w.allocFromTypedArray(bytes);
    var rc = c.sqlite3_deserialize(this.db.pointer, "main", p, bytes.length, bytes.length, c.SQLITE_DESERIALIZE_FREEONCLOSE | c.SQLITE_DESERIALIZE_RESIZEABLE);
    if (rc) throw new Error("Couldn't open the collection (" + rc + ").");
    var dec = new TextDecoder();
    c.sqlite3_create_collation_v2(this.db.pointer, "unicase", c.SQLITE_UTF8, 0, function (_, n1, p1, n2, p2) {
      var h = w.heap8u();
      return cmp(dec.decode(h.slice(p1, p1 + n1)), dec.decode(h.slice(p2, p2 + n2)));
    }, 0);
    var ver = this.val("select ver from col");
    this.legacy = ver < 18;
    if (this.val("pragma quick_check") !== "ok") throw new Error("The collection in this file is damaged. Export it again from Anki.");
  }
  var C = Coll.prototype;
  C.all = function (sql, bind) { return this.db.selectArrays(sql, bind); };
  C.list = function (sql, bind) { return this.db.selectValues(sql, bind); };
  C.val = function (sql, bind) { return this.db.selectValue(sql, bind); };
  C.run = function (sql, bind) { this.db.exec({ sql: sql, bind: bind }); };
  C.close = function () { try { this.db.close(); } catch (e) {} };
  C.bytes = function () { var b = this.S.capi.sqlite3_js_db_export(this.db.pointer); return b; };

  // config values (JSON): schema 18 keeps them in a table, older files in col.conf
  C.conf = function (key, d) {
    if (this.legacy) { this._lc = this._lc || JSON.parse(this.val("select conf from col") || "{}"); return key in this._lc ? this._lc[key] : d; }
    var v = this.val("select val from config where key = ?", [key]);
    if (v == null) return d;
    try { return JSON.parse(typeof v === "string" ? v : new TextDecoder().decode(v)); } catch (e) { return d; }
  };
  C.setConf = function (key, value) {
    this.run("insert or replace into config (key, usn, mtime_secs, val) values (?, -1, ?, ?)", [key, now(), new TextEncoder().encode(JSON.stringify(value))]);
  };

  // Anki's "today" and the next day's start (rslib scheduler/timing.rs)
  C.timing = function () {
    var crt = this.val("select crt from col"), t = now(), roll = int(this.conf("rollover", 4), 4);
    var created = this.conf("creationOffset", null);
    if (created == null) { var days = Math.floor((t - crt) / 86400); return { today: days, cutoff: crt + (days + 1) * 86400 }; }
    var west = new Date(t * 1000).getTimezoneOffset();
    function localDay(secs, mw) { return Math.floor((secs - mw * 60) / 86400); }
    var todayDay = localDay(t, west), createdDay = localDay(crt, created);
    var rollAt = todayDay * 86400 + roll * 3600 + west * 60, passed = rollAt <= t;
    return { today: Math.max(0, todayDay - createdDay - (passed ? 0 : 1)), cutoff: passed ? rollAt + 86400 : rollAt };
  };

  // decks, presets and note types as the bridge reports them
  C.decks = function () {
    if (this.legacy) {
      var dj = JSON.parse(this.val("select decks from col"));
      return Object.keys(dj).map(function (k) { var d = dj[k]; return { id: d.id, name: d.name, conf: d.dyn ? 1 : (d.conf || 1), dyn: !!d.dyn, collapsed: !!d.collapsed, desc: d.desc || "" }; });
    }
    return this.all("select id, name, common, kind from decks").map(function (r) {
      var common = pbDecode(r[2]), kind = pbDecode(r[3]), normal = PB.msg(kind, 1);
      return { id: r[0], name: r[1].split("\x1f").join("::"), conf: normal ? PB.int(normal, 1, 1) || 1 : 1, dyn: !normal,
        collapsed: PB.bool(common, 1), desc: normal ? PB.str(normal, 4) : "" };
    });
  };
  function legacyConf(conf) {
    var nw = conf.new || {}, rv = conf.rev || {}, lp = conf.lapse || {};
    var w = conf.fsrsParams6 || conf.fsrsParams5 || conf.fsrsWeights || [];
    return { id: conf.id, name: conf.name || "", newPerDay: int(nw.perDay, 20), revPerDay: int(rv.perDay, 200),
      learnSteps: (nw.delays || [1, 10]).map(Number), relearnSteps: (lp.delays || [10]).map(Number),
      retention: Number(conf.desiredRetention) || 0.9, maxIvl: int(rv.maxIvl, 36500), leechFails: int(lp.leechFails, 8),
      leechAction: int(lp.leechAction, 1) === 0 ? "suspend" : "tag", buryNew: !!nw.bury, buryRev: !!rv.bury,
      newOrder: int(nw.order, 1) === 0 ? "random" : "due", w: w.length >= 17 ? w.map(Number) : null,
      newGather: int(conf.newGatherPriority), newSort: int(conf.newSortOrder), reviewSort: int(conf.reviewOrder), newMix: int(conf.newMix),
      interdayMix: int(conf.interdayLearningMix), buryInterday: !!conf.buryInterdayLearning, autoplay: conf.autoplay !== false, replayQ: conf.replayq !== false,
      showTimer: !!conf.timer, maxAnswerSecs: int(conf.maxTaken, 60), secsQ: Number(conf.secondsToShowQuestion) || 0, secsA: Number(conf.secondsToShowAnswer) || 0,
      questionAction: int(conf.questionAction), answerAction: int(conf.answerAction), waitAudio: conf.waitForAudio !== false,
      easyDays: (conf.easyDaysPercentages || [1, 1, 1, 1, 1, 1, 1]).map(Number).slice(0, 7) };
  }
  function f32(x) { return Math.round(x * 1e6) / 1e6; }
  function protoConf(id, name, m) {
    var w = PB.floats(m, 6); if (!w.length) w = PB.floats(m, 5); if (!w.length) w = PB.floats(m, 3);
    var ed = PB.floats(m, 4);
    return { id: id, name: name, newPerDay: PB.int(m, 9), revPerDay: PB.int(m, 10), learnSteps: PB.floats(m, 1).map(f32), relearnSteps: PB.floats(m, 2).map(f32),
      retention: f32(PB.float(m, 37)) || 0.9, maxIvl: PB.int(m, 16), leechFails: PB.int(m, 22), leechAction: PB.int(m, 21) === 0 ? "suspend" : "tag",
      buryNew: PB.bool(m, 27), buryRev: PB.bool(m, 28), newOrder: PB.int(m, 20) === 1 ? "random" : "due", w: w.length >= 17 ? w.map(f32) : null,
      newGather: PB.int(m, 34), newSort: PB.int(m, 32), reviewSort: PB.int(m, 33), newMix: PB.int(m, 30), interdayMix: PB.int(m, 31),
      buryInterday: PB.bool(m, 29), autoplay: !PB.bool(m, 23), replayQ: !PB.bool(m, 26), showTimer: PB.bool(m, 25), maxAnswerSecs: PB.int(m, 24),
      secsQ: f32(PB.float(m, 41)), secsA: f32(PB.float(m, 42)), questionAction: PB.int(m, 36), answerAction: PB.int(m, 43), waitAudio: PB.bool(m, 44),
      easyDays: ed.length === 7 ? ed.map(f32) : [1, 1, 1, 1, 1, 1, 1] };
  }
  C.configs = function () {
    if (this.legacy) { var j = JSON.parse(this.val("select dconf from col")); return Object.keys(j).map(function (k) { return legacyConf(j[k]); }); }
    return this.all("select id, name, config from deck_config").map(function (r) { return protoConf(r[0], r[1], pbDecode(r[2])); });
  };
  C.models = function () {
    if (this.legacy) {
      var j = JSON.parse(this.val("select models from col"));
      return Object.keys(j).map(function (k) { var m = j[k]; return { id: m.id, name: m.name, cloze: m.type === 1, fields: m.flds.map(function (f) { return f.name; }),
        tmpls: m.tmpls.map(function (t) { return { name: t.name, q: t.qfmt, a: t.afmt }; }), css: m.css || "", sortf: int(m.sortf) }; });
    }
    var fl = {}, tm = {};
    this.all("select ntid, name from fields order by ntid, ord").forEach(function (r) { (fl[r[0]] = fl[r[0]] || []).push(r[1]); });
    this.all("select ntid, name, config from templates order by ntid, ord").forEach(function (r) { var c = pbDecode(r[2]); (tm[r[0]] = tm[r[0]] || []).push({ name: r[1], q: PB.str(c, 1), a: PB.str(c, 2) }); });
    return this.all("select id, name, config from notetypes").map(function (r) {
      var c = pbDecode(r[2]);
      return { id: r[0], name: r[1], cloze: PB.int(c, 1) === 1, fields: fl[r[0]] || [], tmpls: tm[r[0]] || [], css: PB.str(c, 3), sortf: PB.int(c, 2) };
    });
  };
  C.deckIds = function (decks) {
    if (!decks || !decks.length) return null;
    var all = this.decks(), out = {};
    decks.forEach(function (d) {
      var top = all.find(function (x) { return x.id === int(d); }); if (!top) return;
      all.forEach(function (x) { if (x.id === top.id || x.name.indexOf(top.name + "::") === 0) out[x.id] = 1; });
    });
    return Object.keys(out).map(Number).sort(function (a, b) { return a - b; });
  };

  // ------------------------------------------------------------ pull
  C.pull_meta = function (args) {
    var dids = this.deckIds(args.decks), tm = this.timing();
    var where = dids ? " where did in " + inList(dids) : "";
    var counts = {};
    this.all("select cast((" + tm.cutoff + " - 1 - id/1000) / 86400 as int) as d, count() from revlog group by d").forEach(function (r) { counts[String(r[0])] = r[1]; });
    return { today: tm.today, dayCutoff: tm.cutoff, rollover: int(this.conf("rollover", 4), 4), fsrs: !!this.conf("fsrs", false),
      decks: this.decks(), configs: this.configs(), models: this.models(), noteIds: this.list("select distinct nid from cards" + where),
      daysAgo: counts, cardCount: this.val("select count() from cards") };
  };
  C.pull_notes = function (args) {
    var dids = this.deckIds(args.decks), since = int(args.since), offset = Math.max(0, int(args.offset)), limit = Math.max(1, Math.min(NOTE_PAGE, int(args.limit, NOTE_PAGE)));
    var where = [];
    if (dids) where.push("c.did in " + inList(dids));
    if (since) where.push("(c.mod > " + since + " or n.mod > " + since + ")");
    var nids = this.list("select distinct n.id from notes n join cards c on c.nid = n.id" + (where.length ? " where " + where.join(" and ") : "") + " order by n.id limit ? offset ?", [limit, offset]);
    var today = this.timing().today, rows = {}, last = {}, notes = [];
    if (nids.length) {
      this.all("select id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses, left, flags, mod, odid, odue, data from cards where nid in " + inList(nids)).forEach(function (r) { (rows[r[1]] = rows[r[1]] || []).push(r); });
      this.all("select r.cid, max(r.id) from revlog r join cards c on c.id = r.cid where c.nid in " + inList(nids) + " group by r.cid").forEach(function (r) { last[r[0]] = r[1]; });
      var nrow = {};
      this.all("select id, guid, mid, flds, tags, mod from notes where id in " + inList(nids)).forEach(function (r) { nrow[r[0]] = r; });
    }
    nids.forEach(function (nid) {
      var n = nrow[nid];
      var cards = (rows[nid] || []).map(function (r) {
        var did = r[2], due = r[6], queue = r[5], ctype = r[4];
        if (r[14]) { did = r[14]; due = r[15]; }
        var c = { id: r[0], did: did, ord: r[3], type: ctype, queue: queue, ivl: r[7], factor: r[8], reps: r[9], lapses: r[10], left: r[11] % 1000, flags: r[12], mod: r[13] };
        if (queue === 2 || queue === 3 || ((queue === -1 || queue === -2 || queue === -3) && ctype === 2)) c.dueDays = due - today;
        else if (queue === 1 || (queue < 0 && (ctype === 1 || ctype === 3) && due > 1000000000)) c.dueSecs = due;
        else c.pos = due;
        try { var d = r[16] ? JSON.parse(r[16]) : null; if (d && d.s) { c.s = round4(d.s); c.d = round4(d.d); } } catch (e) {}
        if (last[r[0]]) c.lastReview = Math.floor(last[r[0]] / 1000);
        return c;
      });
      notes.push({ id: nid, guid: n[1], mid: n[2], f: n[3].split("\x1f"), tags: n[4].trim() ? n[4].trim().split(/\s+/) : [], mod: n[5], cards: cards });
    });
    return { notes: notes, offset: offset, next: nids.length === limit ? offset + nids.length : null };
  };
  C.pull_revlog = function (args) {
    var days = Math.max(1, Math.min(3650, int(args.days, 365))), offset = Math.max(0, int(args.offset));
    var sinceMs = (this.timing().cutoff - days * 86400) * 1000;
    var rows = this.all("select id, cid, ease, ivl, lastIvl, time, type from revlog where id > ? order by id limit ? offset ?", [sinceMs, REV_PAGE, offset]);
    return { revlog: rows, next: rows.length === REV_PAGE ? offset + rows.length : null };
  };

  // ------------------------------------------------------------ push (schema 18 only)
  C.uniqueId = function (table, id) {
    id = Math.floor(Number(id)) || Date.now();
    if (id > Date.now() || id < 1e12) id = Date.now(); // Anki's ids are milliseconds; the app's own can be finer
    while (this.val("select 1 from " + table + " where id = ?", [id])) id++;
    return id;
  };
  C.tagsUsed = function (tags) {
    var self = this;
    tags.forEach(function (t) { if (t) self.run("insert or ignore into tags (tag, usn, collapsed, config) values (?, -1, 0, null)", [t]); });
  };
  C.applyPreset = function (m, p) {
    if (p.newPerDay != null) PB.setInt(m, 9, Math.max(0, int(p.newPerDay, 20)));
    if (p.revPerDay != null) PB.setInt(m, 10, Math.max(0, int(p.revPerDay, 200)));
    if (Array.isArray(p.learnSteps)) PB.setFloats(m, 1, p.learnSteps.slice(0, 20).map(function (x) { return Math.max(0, Number(x)); }));
    if (Array.isArray(p.relearnSteps)) PB.setFloats(m, 2, p.relearnSteps.slice(0, 20).map(function (x) { return Math.max(0, Number(x)); }));
    if (p.retention) PB.setFloat(m, 37, Math.min(0.99, Math.max(0.7, Number(p.retention))));
    if (p.maxIvl != null) PB.setInt(m, 16, Math.max(1, int(p.maxIvl, 36500)));
    if (p.leechFails != null) PB.setInt(m, 22, Math.max(0, int(p.leechFails, 8)));
    if (p.leechAction != null) PB.setInt(m, 21, p.leechAction === "suspend" ? 0 : 1);
    if (p.buryNew != null) PB.setBool(m, 27, p.buryNew);
    if (p.buryRev != null) PB.setBool(m, 28, p.buryRev);
    if (Array.isArray(p.w) && p.w.length >= 19) PB.setFloats(m, p.w.length >= 21 ? 6 : 5, p.w.map(Number));
    [["newGather", 34], ["newSort", 32], ["reviewSort", 33], ["newMix", 30], ["interdayMix", 31], ["questionAction", 36], ["answerAction", 43], ["maxAnswerSecs", 24]]
      .forEach(function (k) { if (p[k[0]] != null) PB.setInt(m, k[1], int(p[k[0]])); });
    if (p.buryInterday != null) PB.setBool(m, 29, p.buryInterday);
    if (p.autoplay != null) PB.setBool(m, 23, !p.autoplay);
    if (p.replayQ != null) PB.setBool(m, 26, !p.replayQ);
    if (p.waitAudio != null) PB.setBool(m, 44, p.waitAudio);
    if (p.showTimer != null) PB.setBool(m, 25, p.showTimer);
    if (p.secsQ != null) PB.setFloat(m, 41, Math.max(0, Number(p.secsQ) || 0));
    if (p.secsA != null) PB.setFloat(m, 42, Math.max(0, Number(p.secsA) || 0));
    if (Array.isArray(p.easyDays) && p.easyDays.length === 7) PB.setFloats(m, 4, p.easyDays.map(function (x) { return Math.min(1, Math.max(0, Number(x))); }));
    return m;
  };
  C.pushPresets = function (presets, out) {
    var self = this;
    presets.slice(0, 200).forEach(function (p) {
      if (!p || typeof p !== "object") return;
      var aid = int(p.anki), row = aid ? self.all("select id, name, config from deck_config where id = ?", [aid])[0] : null;
      var name = String(p.name || (row ? row[1] : "Preset")).slice(0, 200);
      if (!row) {
        var m = self.applyPreset(pbDecode(unb64(DEFAULT_PRESET)), p);
        aid = self.uniqueId("deck_config", Date.now());
        while (self.val("select 1 from deck_config where name = ?", [name])) name += "+";
        self.run("insert into deck_config (id, name, mtime_secs, usn, config) values (?, ?, ?, -1, ?)", [aid, name, now(), pbEncode(m)]);
      } else {
        var m2 = self.applyPreset(pbDecode(row[2]), p);
        if (self.val("select 1 from deck_config where name = ? and id != ?", [name, aid])) name = row[1];
        self.run("update deck_config set name = ?, config = ?, mtime_secs = ?, usn = -1 where id = ?", [name, pbEncode(m2), now(), aid]);
      }
      out.presets[String(p.id)] = aid;
    });
  };
  C.ntName = function (name, except) {
    name = String(name || "Note type");
    var n = name, i = 2;
    while (this.val("select 1 from notetypes where name = ? and id != ?", [n, except || 0])) n = name + " (" + (i++) + ")";
    return n;
  };
  function rid() { return BigInt.asIntN(64, BigInt(Math.floor(Math.random() * 9007199254740991)) * 1024n + BigInt(Math.floor(Math.random() * 1024))); }
  C.writeModel = function (mid, name, cloze, css, sortf, flds, tmpls) {
    // flds: [{name, config}], tmpls: [{name, q, a, config}]; configs are kept from the old rows where they existed
    var self = this, t = now(), row = this.all("select config from notetypes where id = ?", [mid])[0];
    var c = row ? pbDecode(row[0]) : (function () {
      var b = self.all("select config from notetypes order by id limit 1")[0], m = b ? pbDecode(b[0]) : [];
      PB.set(m, 8, null); PB.set(m, 9, null); PB.set(m, 10, null); PB.set(m, 255, null);
      return m;
    })();
    PB.setInt(c, 1, cloze ? 1 : 0); PB.setInt(c, 2, sortf); PB.setStr(c, 3, css || "");
    if (!row) PB.set(c, 8, null);
    var nm = this.ntName(name, mid);
    if (row) this.run("update notetypes set name = ?, config = ?, mtime_secs = ?, usn = -1 where id = ?", [nm, pbEncode(c), t, mid]);
    else this.run("insert into notetypes (id, name, mtime_secs, usn, config) values (?, ?, ?, -1, ?)", [mid, nm, t, pbEncode(c)]);
    this.run("delete from fields where ntid = ?", [mid]);
    var used = {};
    flds.forEach(function (f, i) {
      var nmf = String(f.name || "Field"), base = nmf, k = 2; while (used[fold(nmf)]) nmf = base + k++; used[fold(nmf)] = 1;
      var fc = f.config || (function () { var m = []; PB.setStr(m, 3, "Arial"); PB.setInt(m, 4, 20); PB.set(m, 9, [9, 0, rid()]); return m; })();
      self.run("insert into fields (ntid, ord, name, config) values (?, ?, ?, ?)", [mid, i, nmf, pbEncode(fc)]);
    });
    this.run("delete from templates where ntid = ?", [mid]);
    used = {};
    tmpls.forEach(function (tp, i) {
      var nmt = String(tp.name || "Card " + (i + 1)), base = nmt, k = 2; while (used[fold(nmt)]) nmt = base + k++; used[fold(nmt)] = 1;
      var tc = tp.config || (function () { var m = []; PB.set(m, 8, [8, 0, rid()]); return m; })();
      PB.setStr(tc, 1, tp.q || ""); PB.setStr(tc, 2, tp.a || "");
      self.run("insert into templates (ntid, ord, name, mtime_secs, usn, config) values (?, ?, ?, ?, -1, ?)", [mid, i, nmt, t, pbEncode(tc)]);
    });
    return mid;
  };
  C.pushModels = function (models, out) {
    var self = this;
    models.slice(0, 50).forEach(function (mo) {
      if (!mo || !mo.fields || !mo.fields.length || !mo.tmpls || !mo.tmpls.length) return;
      var aid = int(mo.anki), exists = aid && self.val("select 1 from notetypes where id = ?", [aid]);
      var cloze = !!mo.cloze, tl = cloze ? mo.tmpls.slice(0, 1) : mo.tmpls;
      if (!exists) {
        var mid = self.writeModel(self.uniqueId("notetypes", Date.now()), mo.name, cloze, mo.css, Math.max(0, Math.min(mo.fields.length - 1, int(mo.sortf))),
          mo.fields.map(function (f) { return { name: f.name }; }), tl.map(function (t) { return { name: t.name, q: t.q, a: t.a }; }));
        out.models[String(mo.key)] = mid; self.made[String(mo.key)] = mid;
        return;
      }
      var oldF = {}, oldT = {};
      self.all("select ord, config from fields where ntid = ?", [aid]).forEach(function (r) { oldF[r[0]] = pbDecode(r[1]); });
      self.all("select ord, config from templates where ntid = ?", [aid]).forEach(function (r) { oldT[r[0]] = pbDecode(r[1]); });
      var nF = Object.keys(oldF).length, nT = Object.keys(oldT).length;
      var fmap = mo.fields.map(function (f) { var o = f.ord; return o != null && oldF[int(o)] ? int(o) : -1; });
      var tmap = tl.map(function (t) { var o = t.ord; return o != null && oldT[int(o)] ? int(o) : -1; });
      var flds = mo.fields.map(function (f, i) { return { name: f.name, config: fmap[i] >= 0 ? oldF[fmap[i]] : null }; });
      var tmpls = tl.map(function (t, i) { return { name: t.name, q: t.q, a: t.a, config: tmap[i] >= 0 ? oldT[tmap[i]] : null }; });
      // notes keep their content when fields move; cards follow their template
      var sameF = fmap.length === nF && fmap.every(function (o, i) { return o === i; });
      if (!sameF) {
        self.all("select id, flds from notes where mid = ?", [aid]).forEach(function (r) {
          var old = r[1].split("\x1f"), nf = fmap.map(function (o) { return o >= 0 ? (old[o] || "") : ""; });
          self.run("update notes set flds = ?, sfld = ?, csum = ?, usn = -1 where id = ?", [nf.join("\x1f"), sortText(nf[Math.max(0, Math.min(nf.length - 1, int(mo.sortf)))] || ""), csum(nf[0] || ""), r[0]]);
        });
      }
      if (!cloze && !(tmap.length === nT && tmap.every(function (o, i) { return o === i; }))) {
        var inv = {}; tmap.forEach(function (o, i) { if (o >= 0) inv[o] = i; });
        var gone = self.list("select c.id from cards c join notes n on n.id = c.nid where n.mid = ? and c.ord not in " + inList(Object.keys(inv).length ? Object.keys(inv) : [-1]), [aid]);
        if (gone.length) self.removeCards(gone);
        Object.keys(inv).forEach(function (o) { if (+o !== inv[o]) self.run("update cards set ord = ? + 100000, mod = ?, usn = -1 where ord = ? and nid in (select id from notes where mid = ?)", [inv[o], now(), +o, aid]); });
        self.run("update cards set ord = ord - 100000 where ord >= 100000 and nid in (select id from notes where mid = ?)", [aid]);
      }
      self.writeModel(aid, mo.name, cloze, mo.css, Math.max(0, Math.min(flds.length - 1, int(mo.sortf))), flds, tmpls);
      out.models[String(mo.key)] = aid; self.made[String(mo.key)] = aid;
    });
  };
  C.modelFor = function (n) {
    var mid = int(n.ankiMid);
    if (mid && this.val("select 1 from notetypes where id = ?", [mid])) return mid;
    var key = n.modelKey;
    if (key && this.made[key]) return this.made[key];
    var kind = n.kind || "basic", name = STOCK[kind] || "Basic";
    var found = this.val("select id from notetypes where name = ?", [name]);
    if (found) return found;
    var def = (G.OSRCore.NOTETYPES || {})[kind] || G.OSRCore.NOTETYPES.basic;
    return this.writeModel(this.uniqueId("notetypes", Date.now()), def.name, !!def.cloze, def.css || G.OSRCore.NOTETYPES.basic.css || "", 0,
      def.fields.map(function (f) { return { name: f }; }), def.tmpls.map(function (t) { return { name: t.name, q: t.q, a: t.a }; }));
  };
  C.addDeck = function (name) {
    var parts = name.split("::").map(function (s) { return s.trim(); }).filter(Boolean), id = 1, self = this;
    if (!parts.length) return 1;
    for (var i = 1; i <= parts.length; i++) {
      var nm = parts.slice(0, i).join("\x1f"), ex = this.val("select id from decks where name = ?", [nm]);
      if (ex) { id = ex; continue; }
      id = this.uniqueId("decks", Date.now());
      var kind = []; PB.set(kind, 1, [1, 2, pbEncode([[1, 0, 1n]])]);
      self.run("insert into decks (id, name, mtime_secs, usn, common, kind) values (?, ?, ?, -1, ?, ?)", [id, nm, now(), pbEncode([[1, 0, 1n], [2, 0, 1n]]), pbEncode(kind)]);
    }
    return id;
  };
  C.renameDeck = function (id, name) {
    var old = this.val("select name from decks where id = ?", [id]), nw = name.split("::").map(function (s) { return s.trim(); }).filter(Boolean).join("\x1f");
    if (!old || !nw || old === nw) return;
    if (this.val("select 1 from decks where name = ? and id != ?", [nw, id])) return;
    var parent = nw.split("\x1f").slice(0, -1).join("::"), self = this;
    this.all("select id, name from decks where name = ? or substr(name, 1, ?) = ?", [old, old.length + 1, old + "\x1f"]).forEach(function (r) {
      self.run("update decks set name = ?, mtime_secs = ?, usn = -1 where id = ?", [nw + r[1].slice(old.length), now(), r[0]]);
    });
    if (parent) this.addDeck(parent);
  };
  C.saveDeck = function (id, conf, desc) {
    var r = this.all("select kind from decks where id = ?", [id])[0]; if (!r) return;
    var kind = pbDecode(r[0]), normal = PB.msg(kind, 1); if (!normal) return;
    var changed = false;
    if (conf && PB.int(normal, 1) !== conf) { PB.setInt(normal, 1, conf); changed = true; }
    if (typeof desc === "string" && PB.str(normal, 4) !== desc) { PB.setStr(normal, 4, desc); changed = true; }
    if (!changed) return;
    PB.set(kind, 1, [1, 2, pbEncode(normal)]);
    this.run("update decks set kind = ?, mtime_secs = ?, usn = -1 where id = ?", [pbEncode(kind), now(), id]);
  };
  C.grave = function (oid, type) { this.run("insert or ignore into graves (oid, type, usn) values (?, ?, -1)", [oid, type]); };
  C.removeNotes = function (nids) {
    var self = this; if (!nids.length) return;
    this.list("select id from cards where nid in " + inList(nids)).forEach(function (cid) { self.grave(cid, 0); });
    this.run("delete from cards where nid in " + inList(nids));
    nids.forEach(function (nid) { self.grave(nid, 1); });
    this.run("delete from notes where id in " + inList(nids));
  };
  C.removeCards = function (cids) {
    var self = this; if (!cids.length) return;
    var nids = this.list("select distinct nid from cards where id in " + inList(cids));
    cids.forEach(function (cid) { self.grave(cid, 0); });
    this.run("delete from cards where id in " + inList(cids));
    var orphans = nids.filter(function (nid) { return !self.val("select 1 from cards where nid = ?", [nid]); });
    if (orphans.length) { orphans.forEach(function (nid) { self.grave(nid, 1); }); this.run("delete from notes where id in " + inList(orphans)); }
  };
  C.removeDeck = function (did) {
    var name = this.val("select name from decks where id = ?", [did]); if (!name || did === 1) return false;
    var ids = this.list("select id from decks where name = ? or substr(name, 1, ?) = ?", [name, name.length + 1, name + "\x1f"]), self = this;
    this.removeCards(this.list("select id from cards where did in " + inList(ids)));
    this.run("update cards set did = odid, odid = 0, odue = 0 where did in " + inList(ids) + " and odid != 0");
    ids.forEach(function (id) { self.grave(id, 2); });
    this.run("delete from decks where id in " + inList(ids));
    return true;
  };
  C.insertCard = function (nid, did, ord, wantId) {
    var id = this.uniqueId("cards", wantId), pos = int(this.conf("nextPos", 1), 1);
    this.setConf("nextPos", pos + 1);
    this.run("insert into cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data) values (?,?,?,?,?,-1,0,0,?,0,0,0,0,0,0,0,0,?)",
      [id, nid, did, ord, now(), pos, JSON.stringify({ pos: pos })]);
    return id;
  };
  C.applyState = function (cid, st, today) {
    var r = this.all("select type, queue, due, ivl, factor, reps, lapses, left, data from cards where id = ?", [cid])[0];
    var ctype = int(st.type), queue = int(st.queue), due = r[2], ivl = r[3], factor = r[4], reps = r[5], lapses = r[6], left = r[7];
    if ("dueDays" in st) due = today + int(st.dueDays); else if ("dueSecs" in st) due = int(st.dueSecs);
    if ("ivl" in st) ivl = Math.max(0, int(st.ivl));
    if ("reps" in st) reps = Math.max(0, int(st.reps));
    if ("lapses" in st) lapses = Math.max(0, int(st.lapses));
    if ("stepsLeft" in st) left = Math.max(0, int(st.stepsLeft));
    var data = {}; try { data = r[8] ? JSON.parse(r[8]) : {}; } catch (e) {}
    if (st.s && st.d) { data.s = Number(st.s); data.d = Number(st.d); }
    if (st.lastReview) data.lrt = st.lastReview;
    if (ctype === 2 && !factor) factor = 2500;
    this.run("update cards set type = ?, queue = ?, due = ?, ivl = ?, factor = ?, reps = ?, lapses = ?, left = ?, odid = 0, odue = 0, data = ? where id = ?",
      [ctype, queue, due, ivl, factor, reps, lapses, left, Object.keys(data).length ? JSON.stringify(data) : "", cid]);
  };
  C.push = function (args) {
    if (this.legacy) throw new Error("This file was exported with “Support older Anki versions”. Export again with that box unticked.");
    var self = this, since = int(args.lastPull), t = now(), today = this.timing().today;
    var out = { decks: {}, notes: {}, conflicts: [], missing: [], reviews: 0, notesAdded: 0, notesEdited: 0, cardsChanged: 0, deleted: 0, presets: {}, models: {}, media: {}, retyped: 0 };
    this.made = this.made || {};
    this.db.exec("begin");
    try {
      this.pushPresets(args.presets || [], out);
      this.pushModels(args.models || [], out);
      (args.media || []).slice(0, 20).forEach(function (f) {
        var name = String((f && f.name) || "");
        if (!name || /[\\/]/.test(name) || name.charAt(0) === "." || !f.data) return;
        try { self.mediaOut[name] = unb64(f.data); out.media[name] = name; } catch (e) {}
      });
      function presetOf(v) {
        var key = String(v); if (key in out.presets) return out.presets[key];
        if (key.charAt(0) === "a") key = key.slice(1);
        var id = int(key); return id && self.val("select 1 from deck_config where id = ?", [id]) ? id : 0;
      }
      (args.decks || []).slice(0, MAX_PUSH).forEach(function (d) {
        var name = String(d.name || "").trim(); if (!name) return;
        var aid = int(d.anki);
        if (aid && self.val("select 1 from decks where id = ?", [aid])) self.renameDeck(aid, name);
        else aid = self.addDeck(name);
        out.decks[String(d.id)] = aid;
        self.saveDeck(aid, d.conf != null ? presetOf(d.conf) : 0, typeof d.desc === "string" ? d.desc : null);
      });
      (args.retype || []).slice(0, 100).forEach(function (r) {
        var old = int(r.fromAnki), nw = int(r.toAnki) || int(out.models[String(r.to)]) || int(self.made[String(r.to)]);
        if (!nw && r.toKind) nw = self.modelFor({ kind: r.toKind });
        if (!old || !nw || !self.val("select 1 from notetypes where id = ?", [old]) || !self.val("select 1 from notetypes where id = ?", [nw])) return;
        var nids = (r.notes || []).map(function (x) { return int(x); }).filter(function (n) { return self.val("select 1 from notes where id = ? and mid = ?", [n, old]); });
        if (!nids.length) return;
        var nf = (r.fields || []).map(function (x) { return int(x, -1); }), nt = (r.tmpls || []).map(function (x) { return int(x, -1); });
        var newCount = self.val("select count() from fields where ntid = ?", [nw]), cloze = PB.int(pbDecode(self.val("select config from notetypes where id = ?", [nw])), 1) === 1;
        nids.forEach(function (nid) {
          var old = self.val("select flds from notes where id = ?", [nid]).split("\x1f"), f = [];
          for (var i = 0; i < newCount; i++) f.push(nf[i] >= 0 ? (old[nf[i]] || "") : "");
          self.run("update notes set mid = ?, flds = ?, sfld = ?, csum = ?, mod = ?, usn = -1 where id = ?", [nw, f.join("\x1f"), sortText(f[0] || ""), csum(f[0] || ""), t, nid]);
          if (cloze) return;
          var inv = {}; nt.forEach(function (o, i) { if (o >= 0) inv[o] = i; });
          var gone = self.list("select id from cards where nid = ? and ord not in " + inList(Object.keys(inv).length ? Object.keys(inv) : [-1]), [nid]);
          if (gone.length) self.removeCards(gone);
          Object.keys(inv).forEach(function (o) { self.run("update cards set ord = ? + 100000 where nid = ? and ord = ?", [inv[o], nid, +o]); });
          self.run("update cards set ord = ord - 100000, mod = ?, usn = -1 where nid = ? and ord >= 100000", [t, nid]);
        });
        out.retyped += nids.length;
      });
      function deckOf(v) {
        var key = String(v); if (key in out.decks) return out.decks[key];
        var did = int(v); return did && self.val("select 1 from decks where id = ?", [did]) ? did : 1;
      }
      var cardMap = {};
      (args.notesNew || []).slice(0, MAX_PUSH).forEach(function (n) {
        var guid = String(n.guid || "").slice(0, 64), known = guid ? self.val("select id from notes where guid = ?", [guid]) : null;
        var cards = {};
        if (known) {
          (n.cards || []).forEach(function (lc) {
            var cid = self.val("select id from cards where nid = ? and ord = ?", [known, int(lc.ord)]) || self.insertCard(known, deckOf(lc.did), int(lc.ord), lc.id);
            cards[String(lc.id)] = cid; cardMap[String(lc.id)] = cid;
          });
          out.notes[String(n.id)] = { nid: known, cards: cards }; out.notesKnown = (out.notesKnown || 0) + 1;
          return;
        }
        var mid = self.modelFor(n), nfld = self.val("select count() from fields where ntid = ?", [mid]), sortf = PB.int(pbDecode(self.val("select config from notetypes where id = ?", [mid])), 2);
        var f = []; for (var i = 0; i < nfld; i++) f.push(String((n.f || [])[i] == null ? "" : n.f[i]));
        var tags = (n.tags || []).map(String).filter(Boolean);
        var nid = self.uniqueId("notes", n.id);
        self.run("insert into notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) values (?,?,?,?,-1,?,?,?,?,0,'')",
          [nid, guid || ("osr" + nid.toString(36)), mid, t, tags.length ? " " + tags.join(" ") + " " : "", f.join("\x1f"), sortText(f[Math.min(sortf, f.length - 1)] || ""), csum(f[0] || "")]);
        self.tagsUsed(tags);
        (n.cards || []).forEach(function (lc) {
          var cid = self.insertCard(nid, deckOf(lc.did != null ? lc.did : n.did), int(lc.ord), lc.id);
          cards[String(lc.id)] = cid; cardMap[String(lc.id)] = cid;
        });
        out.notes[String(n.id)] = { nid: nid, cards: cards }; out.notesAdded++;
      });
      (args.notesEdit || []).slice(0, MAX_PUSH).forEach(function (n) {
        var nid = int(n.anki), r = self.all("select mid, mod, flds from notes where id = ?", [nid])[0];
        if (!r) { out.missing.push(nid); return; }
        if (since && r[1] > since && r[1] > int(n.mod)) { out.conflicts.push({ note: nid, kept: "anki" }); return; }
        var old = r[2].split("\x1f"), f = old.slice();
        (n.f || []).forEach(function (v, i) { if (i < f.length) f[i] = String(v); });
        var sortf = PB.int(pbDecode(self.val("select config from notetypes where id = ?", [r[0]])), 2);
        var sets = "flds = ?, sfld = ?, csum = ?, mod = ?, usn = -1", vals = [f.join("\x1f"), sortText(f[Math.min(sortf, f.length - 1)] || ""), csum(f[0] || ""), t];
        if (Array.isArray(n.tags)) { var tags = n.tags.map(String).filter(Boolean); sets += ", tags = ?"; vals.push(tags.length ? " " + tags.join(" ") + " " : ""); self.tagsUsed(tags); }
        vals.push(nid);
        self.run("update notes set " + sets + " where id = ?", vals);
        out.notesEdited++;
      });
      (args.cards || []).slice(0, MAX_PUSH).forEach(function (c) {
        var key = String(c.id), cid = cardMap[key] || int(c.anki), fresh = !!c.new;
        if (!cid && int(c.nid)) {
          var anid = int(c.nid), aord = int(c.ord);
          if (self.val("select 1 from notes where id = ?", [anid])) {
            cid = self.val("select id from cards where nid = ? and ord = ?", [anid, aord]) || self.insertCard(anid, deckOf(c.did), aord, c.id);
            (out.cardIds = out.cardIds || {})[key] = cid; fresh = true;
          }
        }
        if (!cid || !self.val("select 1 from cards where id = ?", [cid])) { out.missing.push(cid || key); return; }
        var reviews = (c.reviews || []).filter(function (r) { return r && typeof r === "object"; });
        var firstLocal = reviews.length ? Math.min.apply(null, reviews.map(function (r) { return int(r.id); })) : 0;
        var lastAnki = self.val("select max(id) from revlog where cid = ?", [cid]) || 0, mod = self.val("select mod from cards where id = ?", [cid]);
        var conflict = !!since && (mod > since || lastAnki > since * 1000) && !fresh;
        var lastRev = 0;
        reviews.forEach(function (r) {
          var id = int(r.id); if (id <= 0) return;
          if (self.val("select 1 from revlog where id = ? and cid = ?", [id, cid])) return;
          while (self.val("select 1 from revlog where id = ?", [id])) id++;
          self.run("insert into revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) values (?,?,-1,?,?,?,?,?,?)",
            [id, cid, Math.max(1, Math.min(4, int(r.ease, 3))), int(r.ivl), int(r.lastIvl), int(r.factor), Math.max(0, Math.min(60000, int(r.time))), Math.max(0, Math.min(4, int(r.type)))]);
          out.reviews++; lastRev = Math.max(lastRev, Math.floor(id / 1000));
        });
        if (conflict && lastAnki > firstLocal) { out.conflicts.push({ card: cid, kept: "anki" }); return; }
        if (c.state && typeof c.state === "object") self.applyState(cid, Object.assign({}, c.state, lastRev ? { lastReview: lastRev } : {}), today);
        var sets = "mod = ?, usn = -1", vals = [t];
        if (c.did != null) { sets += ", did = ?"; vals.push(deckOf(c.did)); }
        if ("flags" in c) { sets += ", flags = ?"; vals.push(Math.max(0, Math.min(7, int(c.flags)))); }
        vals.push(cid);
        self.run("update cards set " + sets + " where id = ?", vals);
        out.cardsChanged++;
      });
      var gone = (args.notesDelete || []).slice(0, MAX_PUSH).map(function (x) { return int(x); }).filter(function (id) { return id && self.val("select 1 from notes where id = ?", [id]); });
      if (gone.length) { self.removeNotes(gone); out.deleted += gone.length; }
      (args.decksDelete || []).slice(0, 200).forEach(function (did) { if (self.removeDeck(int(did))) out.deleted++; });
      var cids = (args.cardsDelete || []).slice(0, MAX_PUSH).map(function (x) { return int(x); }).filter(function (id) { return id && self.val("select 1 from cards where id = ?", [id]); });
      if (cids.length) { self.removeCards(cids); out.deleted += cids.length; }
      out.modelsKept = [];
      (args.modelsDelete || []).slice(0, 50).forEach(function (mid) {
        mid = int(mid); if (!mid || !self.val("select 1 from notetypes where id = ?", [mid])) return;
        if (self.val("select 1 from notes where mid = ?", [mid])) { out.modelsKept.push(mid); return; }
        self.run("delete from fields where ntid = ?", [mid]); self.run("delete from templates where ntid = ?", [mid]);
        self.run("delete from notetypes where id = ?", [mid]); self.grave(mid, 3); out.deleted++;
      });
      this.run("update col set mod = ?", [Date.now()]);
      this.db.exec("commit");
    } catch (e) { try { this.db.exec("rollback"); } catch (x) {} throw e; }
    this.changed = true;
    return out;
  };

  // ------------------------------------------------------------ the bridge
  function FileAnki(coll, entries, zstd, meta) {
    this.coll = coll; this.entries = entries; this.zstd = zstd; this.meta = meta;
    coll.mediaOut = {}; coll.made = {};
  }
  var F = FileAnki.prototype;
  F.callTool = function (server, tool, input) {
    var self = this;
    return Promise.resolve().then(function () {
      var c = self.coll, r;
      if (tool === "pull_meta") r = c.pull_meta(input || {});
      else if (tool === "pull_notes") r = c.pull_notes(input || {});
      else if (tool === "pull_revlog") r = c.pull_revlog(input || {});
      else if (tool === "push") { if (self.readOnly) throw { code: "tool_error", message: "A deck package can only bring cards in." }; r = c.push(input || {}); }
      else if (tool === "media") return self.mediaB64(String((input || {}).name || "")).then(function (d) { return d ? { name: input.name, data: d } : { name: input.name, missing: true }; });
      else if (tool === "sync") r = { status: "file" };
      else throw { code: "tool_error", message: "unknown tool " + tool };
      return { structuredContent: r };
    }).then(function (r) { return r && r.structuredContent ? r : { structuredContent: r }; }, function (e) {
      throw { code: "tool_error", message: (e && e.message) || String(e) };
    });
  };
  F.mediaB64 = function (name) {
    var i = this.meta.mediaIndex[name];
    if (this.coll.mediaOut[name]) return Promise.resolve(b64(this.coll.mediaOut[name]));
    if (i == null || !this.entries[String(i)]) return Promise.resolve(null);
    return entryBytes(this.entries[String(i)], this.zstd).then(function (b) { return b && b.length <= MEDIA_MAX ? b64(b) : null; });
  };
  F.mediaNames = function () { return Object.keys(this.meta.mediaIndex); };
  // The whole collection, back as a .colpkg for Anki to import.
  F.exportColpkg = function () {
    var self = this, mo = this.coll.mediaOut, names = Object.keys(mo);
    return Promise.all(names.map(function (n) { return crypto.subtle.digest("SHA-1", mo[n]); })).then(function (hashes) {
      var h = {}; names.forEach(function (n, k) { h[n] = new Uint8Array(hashes[k]); });
      return self.packColpkg(h);
    });
  };
  F.packColpkg = function (hashes) {
    var db = this.coll.bytes(), files = [], entries = [], i = 0, mo = this.coll.mediaOut;
    files.push({ name: "meta", data: Uint8Array.from([8, 3]) });
    files.push({ name: "collection.anki21b", data: zstdStore(db) });
    var dummy = this.entries["collection.anki2"];
    if (dummy && dummy.method === 0) files.push({ name: "collection.anki2", data: dummy.data });
    Object.keys(mo).forEach(function (name) {
      var data = mo[name], hb = hashes[name];
      entries.push([1, 2, pbEncode([[1, 2, new TextEncoder().encode(name)], [2, 0, BigInt(data.length)], [3, 2, hb]])]);
      files.push({ name: String(i++), data: zstdStore(data) });
    });
    files.splice(dummy && dummy.method === 0 ? 3 : 2, 0, { name: "media", data: zstdStore(pbEncode(entries)) });
    return G.OSRApkg.zip(files);
  };
  F.close = function () { this.coll.close(); };

  // Open a .colpkg or .apkg (bytes).
  function open(bytes) {
    return loadTools().then(function (T) {
      var entries = unzip(bytes), meta = { version: 1, mediaIndex: {} };
      return entryBytes(entries.meta, T.zstd).then(function (m) {
        if (m && m.length) meta.version = PB.int(pbDecode(m), 1) || 1;
        var colEntry = entries["collection.anki21b"] || entries["collection.anki21"] || entries["collection.anki2"];
        if (!colEntry) throw new Error("This file has no Anki collection in it.");
        return Promise.all([entryBytes(colEntry, T.zstd), entryBytes(entries.media, T.zstd)]);
      }).then(function (r) {
        var media = r[1];
        if (media && media.length) {
          if (meta.version >= 3 || isZstd(entries.media.data)) {
            pbDecode(media).forEach(function (e, idx) { if (e[0] === 1) meta.mediaIndex[PB.str(pbDecode(e[2]), 1)] = idx; });
          } else {
            try { var j = JSON.parse(new TextDecoder().decode(media)); Object.keys(j).forEach(function (k) { meta.mediaIndex[j[k]] = k; }); } catch (e) {}
          }
        }
        return new FileAnki(new Coll(T.S, r[0]), entries, T.zstd, meta);
      });
    });
  }

  G.OSRFileAnki = { open: open, loadTools: loadTools, _pb: { decode: pbDecode, encode: pbEncode, PB: PB }, _zstdStore: zstdStore, _unzip: unzip, _Coll: Coll };
})(typeof window !== "undefined" ? window : globalThis);
