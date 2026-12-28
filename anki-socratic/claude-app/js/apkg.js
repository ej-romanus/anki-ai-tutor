/* Socratic Review — Anki deck packages (.apkg).
   Builds the package Anki's File → Import, AnkiMobile and AnkiDroid read:
   a zip holding a SQLite collection in Anki's schema 11, a media map and
   the media files. The SQLite file and the zip are written here byte by
   byte (no libraries can load in the artifact). */
(function (G) {
  "use strict";

  // ------------------------------------------------------------ bytes
  function utf8(s) { return new TextEncoder().encode(s); }
  function concat(parts) {
    var n = 0; parts.forEach(function (p) { n += p.length; });
    var out = new Uint8Array(n), o = 0;
    parts.forEach(function (p) { out.set(p, o); o += p.length; });
    return out;
  }

  // SHA-1, for Anki's duplicate checksum (first 8 hex digits).
  function sha1(/** @type {Uint8Array<ArrayBuffer>} */ bytes) {
    var ml = bytes.length, wl = (((ml + 8) >> 6) + 1) * 16, w = new Int32Array(wl);
    for (var i = 0; i < ml; i++) w[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
    w[ml >> 2] |= 0x80 << (24 - (ml % 4) * 8);
    w[wl - 1] = ml * 8;
    var h0 = 0x67452301, h1 = 0xefcdab89 | 0, h2 = 0x98badcfe | 0, h3 = 0x10325476, h4 = 0xc3d2e1f0 | 0, x = new Int32Array(80);
    for (var b = 0; b < wl; b += 16) {
      for (var t = 0; t < 80; t++) {
        if (t < 16) x[t] = w[b + t]; else { var v = x[t - 3] ^ x[t - 8] ^ x[t - 14] ^ x[t - 16]; x[t] = (v << 1) | (v >>> 31); }
      }
      var a = h0, bb = h1, c = h2, d = h3, e = h4;
      for (t = 0; t < 80; t++) {
        var f, k;
        if (t < 20) { f = (bb & c) | (~bb & d); k = 0x5a827999; }
        else if (t < 40) { f = bb ^ c ^ d; k = 0x6ed9eba1; }
        else if (t < 60) { f = (bb & c) | (bb & d) | (c & d); k = 0x8f1bbcdc | 0; }
        else { f = bb ^ c ^ d; k = 0xca62c1d6 | 0; }
        var tmp = (((a << 5) | (a >>> 27)) + f + e + k + x[t]) | 0;
        e = d; d = c; c = (bb << 30) | (bb >>> 2); bb = a; a = tmp;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + bb) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
    }
    return h0 >>> 0;
  }

  var CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

  // ------------------------------------------------------------ zip (stored)
  function zip(files) {
    /** @type {any[]} */ var parts = [], /** @type {Uint8Array<ArrayBuffer>[]} */ central = [], off = 0, now = new Date();
    var dtime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var ddate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    files.forEach(function (f) {
      var name = utf8(f.name), data = f.data, crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dtime, true); h.setUint16(12, ddate, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dtime, true); c.setUint16(14, ddate, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    });
    var cd = concat(central), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cd.length, true); e.setUint32(16, off, true);
    return concat(parts.concat([cd, new Uint8Array(e.buffer)]));
  }

  // ------------------------------------------------------------ SQLite file
  var PAGE = 4096;
  function varint(v) {
    // SQLite's big-endian varint; values here are below 2^53
    var big = BigInt(v);
    if (big < 0n) big = BigInt.asUintN(64, big);
    if (big > 0x00ffffffffffffffn) {
      var out = new Uint8Array(9), x = big;
      out[8] = Number(x & 0xffn); x >>= 8n;
      for (var i = 7; i >= 0; i--) { out[i] = Number(x & 0x7fn) | 0x80; x >>= 7n; }
      return out;
    }
    var bytes = [];
    do { bytes.unshift(Number(big & 0x7fn)); big >>= 7n; } while (big > 0n);
    for (var j = 0; j < bytes.length - 1; j++) bytes[j] |= 0x80;
    return new Uint8Array(bytes);
  }
  function intBytes(v, /** @type {number} */ n) {
    var b = new Uint8Array(n), x = BigInt.asUintN(n * 8, BigInt(v));
    for (var i = n - 1; i >= 0; i--) { b[i] = Number(x & 0xffn); x >>= 8n; }
    return b;
  }
  // One row as a SQLite record (null for the integer primary key column).
  function record(vals) {
    /** @type {number[]} */ var types = [], /** @type {Uint8Array<ArrayBuffer>[]} */ bodies = [];
    vals.forEach(function (v) {
      if (v === null || v === undefined) { types.push(0); bodies.push(new Uint8Array(0)); }
      else if (typeof v === "number") {
        v = Math.round(v);
        if (v === 0) { types.push(8); bodies.push(new Uint8Array(0)); }
        else if (v === 1) { types.push(9); bodies.push(new Uint8Array(0)); }
        else if (v >= -128 && v <= 127) { types.push(1); bodies.push(intBytes(v, 1)); }
        else if (v >= -32768 && v <= 32767) { types.push(2); bodies.push(intBytes(v, 2)); }
        else if (v >= -8388608 && v <= 8388607) { types.push(3); bodies.push(intBytes(v, 3)); }
        else if (v >= -2147483648 && v <= 2147483647) { types.push(4); bodies.push(intBytes(v, 4)); }
        else if (v >= -140737488355328 && v <= 140737488355327) { types.push(5); bodies.push(intBytes(v, 6)); }
        else { types.push(6); bodies.push(intBytes(v, 8)); }
      } else { var s = utf8(String(v)); types.push(13 + 2 * s.length); bodies.push(s); }
    });
    var hdr = types.map(varint), hlen = hdr.reduce(function (a, b) { return a + b.length; }, 0);
    // the header size counts its own varint
    var hv = varint(hlen + 1); if (hv.length > 1) hv = varint(hlen + hv.length);
    return concat([hv].concat(hdr, bodies));
  }

  function Db() { this.pages = [null]; } // page 1 is filled last
  Db.prototype.alloc = function () { this.pages.push(new Uint8Array(PAGE)); return this.pages.length; };
  Db.prototype.page = function (/** @type {number} */ n) { return this.pages[n - 1]; };

  // A table's b-tree from rows sorted by rowid; returns the root page.
  Db.prototype.table = function (rows, rootPage) {
    var self = this, U = PAGE, X = U - 35, M = Math.floor((U - 12) * 32 / 255) - 23;
    function cellFor(r) {
      var P = r.payload.length, local = P, over = null;
      if (P > X) {
        var K = M + ((P - M) % (U - 4));
        local = K <= X ? K : M;
        // overflow chain
        var rest = r.payload.subarray(local), first = 0, prev = null;
        for (var o = 0; o < rest.length; o += U - 4) {
          var pn = self.alloc(), pg = self.page(pn);
          pg.set(rest.subarray(o, o + U - 4), 4);
          if (prev) new DataView(prev.buffer).setUint32(0, pn);
          else first = pn;
          prev = pg;
        }
        over = first;
      }
      var parts = [varint(P), varint(r.rowid), r.payload.subarray(0, local)];
      if (over) parts.push(intBytes(over, 4));
      return concat(parts);
    }
    /** @param {any=} right */ function fill(pg, /** @type {number} */ start, /** @type {number} */ type, cells, right) {
      var hl = type === 0x05 ? 12 : 8, dv = new DataView(pg.buffer), end = PAGE;
      pg[start] = type;
      dv.setUint16(start + 3, cells.length);
      cells.forEach(function (c, /** @type {number} */ i) { end -= c.length; pg.set(c, end); dv.setUint16(start + hl + i * 2, end); });
      dv.setUint16(start + 5, end);
      if (type === 0x05) dv.setUint32(start + 8, right);
    }
    var hdrOff = rootPage === 1 ? 100 : 0;
    // leaves
    var leaves = [], /** @type {any[]} */ cur = [], used = 0, room = PAGE - 8 - hdrOff;
    rows.forEach(function (r) {
      var c = cellFor(r);
      if (cur.length && used + c.length + 2 > room) { leaves.push(cur); cur = []; used = 0; room = PAGE - 8; }
      cur.push({ cell: c, key: r.rowid }); used += c.length + 2;
    });
    leaves.push(cur);
    if (rootPage === 1) {
      if (leaves.length > 1) throw new Error("schema too large");
      fill(this.page(1), 100, 0x0d, leaves[0].map(function (x) { return x.cell; }));
      return 1;
    }
    var level = leaves.map(function (cells) {
      var pn = self.alloc();
      fill(self.page(pn), 0, 0x0d, cells.map(function (x) { return x.cell; }));
      return { page: pn, key: cells.length ? cells[cells.length - 1].key : 0 };
    });
    while (level.length > 1) {
      /** @type {any[]} */ var next = [], /** @type {any[]} */ group = [], gused = 0;
      var flush = function () {
        var pn = self.alloc(), last = group[group.length - 1];
        var cells = group.slice(0, -1).map(function (g) { return concat([intBytes(g.page, 4), varint(g.key)]); });
        fill(self.page(pn), 0, 0x05, cells, last.page);
        next.push({ page: pn, key: last.key });
        group = []; gused = 0;
      };
      level.forEach(function (ch) {
        var size = 4 + varint(ch.key).length + 2;
        if (group.length && gused + size > PAGE - 12) flush();
        group.push(ch); gused += size;
      });
      if (group.length) flush();
      level = next;
    }
    return level[0].page;
  };
  Db.prototype.bytes = function (tables) {
    var self = this;
    this.pages[0] = new Uint8Array(PAGE);
    /** @type {any[]} */ var master = [];
    tables.forEach(function (t, i) {
      var root = self.table(t.rows.map(function (r) { return { rowid: r[0], payload: record([t.pk ? null : r[0]].concat(r.slice(1)).slice(t.pk ? 0 : 1)) }; }));
      master.push({ rowid: i + 1, payload: record(["table", t.name, t.name, root, t.sql]) });
    });
    this.table(master, 1);
    var p1 = this.page(1), dv = new DataView(p1.buffer);
    p1.set(utf8("SQLite format 3\0"), 0);
    dv.setUint16(16, PAGE); p1[18] = 1; p1[19] = 1; p1[20] = 0; p1[21] = 64; p1[22] = 32; p1[23] = 32;
    dv.setUint32(24, 1); dv.setUint32(28, this.pages.length); dv.setUint32(40, 1); dv.setUint32(44, 4);
    dv.setUint32(56, 1); dv.setUint32(92, 1); dv.setUint32(96, 3045000);
    return concat(this.pages);
  };

  // ------------------------------------------------------------ Anki
  var SQL = {
    col: "CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null)",
    notes: "CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null)",
    cards: "CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null)",
    revlog: "CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null)",
    graves: "CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null)"
  };
  // A note's id across Anki (core.js has the one definition).
  function guid(/** @type {OSRNote} */ n) { return G.OSRCore.guid(n); }
  function stripHtml(/** @type {string} */ s) {
    return String(s || "").replace(/<img[^>]*src=["']?([^"' >]+)[^>]*>/gi, " $1 ").replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();
  }
  function stableId(/** @type {string} */ key, /** @type {number} */ base) {
    var h = 0; for (var i = 0; i < key.length; i++) h = (Math.imul(h, 31) + key.charCodeAt(i)) | 0;
    return base + ((h >>> 0) % 99999999);
  }
  function mediaRefs(/** @type {string} */ html) {
    // A quoted src may hold spaces ("my picture.jpg"); only an unquoted one ends at a space.
    var out = [], re = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^"'\s>]+))|\[sound:([^\]]+)\]/gi, m;
    while ((m = re.exec(html || ""))) { var nm = m[1] || m[2] || m[3] || m[4]; if (nm && nm.indexOf("&") >= 0) nm = nm.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'"); if (nm && !/^(https?:|data:|blob:)/.test(nm)) out.push(nm); }
    return out;
  }

  // What would go in a package: notes, cards and history.
  // opts: { did (deck and its subdecks; all when absent), onlyNew (notes
  //         not yet in Anki), sched (keep scheduling and history) }
  function select(/** @type {OSRCol} */ col, opts) {
    var d = col.d, inDeck = opts.did ? col.subtreeIds(opts.did) : null;
    var nids = /** @type {Record<string, any>} */ ({});
    d.cards.forEach(function (/** @type {OSRCard} */ c) {
      var home = c.odid || c.did;
      if (inDeck && !inDeck[home]) return;
      var n = col.note[c.nid]; if (!n || n.example) return;
      if (opts.onlyNew && n.anki) return;
      nids[n.id] = 1;
    });
    var notes = d.notes.filter(function (n) { return nids[n.id]; });
    var cards = d.cards.filter(function (/** @type {OSRCard} */ c) { return nids[c.nid]; });
    return { notes: notes, cards: cards };
  }

  function build(col, opts, mediaData) {
    opts = opts || {};
    var K = G.OSRCore, d = col.d, sel = select(col, opts), now = Date.now(), nowS = Math.floor(now / 1000);
    var today = K.today(), rollover = d.conf.rollover == null ? 4 : d.conf.rollover;
    var base = Math.min(d.crt || today, today);
    var crtMs = base * 864e5 + rollover * 36e5; crtMs += new Date(crtMs).getTimezoneOffset() * 6e4;
    var crt = Math.floor(crtMs / 1000);
    var used = /** @type {Record<string, any>} */ ({});
    function uniq(id) { id = Math.floor(id); while (used[id]) id++; used[id] = 1; return id; }

    // note types: one in Anki keeps its id; the app's stock types use the
    // matching type pulled from Anki, else a fixed id, so packages agree
    var models = /** @type {Record<string, any>} */ ({}), midOf = /** @type {Record<string, any>} */ ({});
    function ankiTwin(m) {
      for (var k in d.models) {
        var x = d.models[k];
        if (x.anki && x.name === m.name && x.fields.length === m.fields.length && x.tmpls.length === m.tmpls.length && !!x.cloze === !!m.cloze) return x;
      }
      return null;
    }
    sel.notes.forEach(function (n) {
      if (midOf[n.mid]) return;
      var m = d.models[n.mid] || K.NOTETYPES.basic, src = m.anki ? m : (ankiTwin(m) || m);
      var id = src.anki || stableId("osr-nt:" + n.mid + ":" + m.name, 1500000000000);
      midOf[n.mid] = id;
      var nt = /** @type {Record<string, any>} */ ({ id: id, name: src.name, type: src.cloze ? 1 : 0, mod: nowS, usn: -1, sortf: src.sortf || 0, did: 1,
        tmpls: src.tmpls.map(function (t, i) { return { name: t.name, ord: src.tmplOrds ? src.tmplOrds[i] : i, qfmt: t.q, afmt: t.a, bqfmt: "", bafmt: "", did: null, bfont: "", bsize: 0 }; }),
        flds: src.fields.map(function (f, i) { return { name: f, ord: src.fieldOrds ? src.fieldOrds[i] : i, sticky: false, rtl: false, font: "Arial", size: 20, media: [] }; }),
        css: src.css || ".card {\n    font-family: arial;\n    font-size: 20px;\n    text-align: center;\n    color: black;\n    background-color: white;\n}\n",
        latexPre: "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
        latexPost: "\\end{document}", latexsvg: false, req: src.tmpls.map(function (_, i) { return [i, "any", [0]]; }), tags: [], vers: [] });
      if (src.io || m.io) nt.originalStockKind = 6;
      models[id] = nt;
    });

    // decks and their presets
    var decks = /** @type {Record<string, any>} */ ({}), dconf = /** @type {Record<string, any>} */ ({}), didOf = /** @type {Record<string, any>} */ ({}), confOf = {};
    function presetId(/** @type {OSRPreset} */ cf) { return cf.anki || (cf.id === 1 ? 1 : stableId("osr-conf:" + cf.id, 1500000000000)); }
    function addPreset(/** @type {OSRPreset} */ cf) {
      var id = presetId(cf); if (dconf[id]) return id;
      dconf[id] = { id: id, name: cf.name, mod: nowS, usn: -1, maxTaken: cf.maxAnswerSecs || 60, autoplay: cf.autoplay !== false, timer: cf.showTimer ? 1 : 0,
        replayq: cf.replayQ !== false, dyn: false,
        new: { delays: cf.learnSteps, ints: [1, 4, 0], initialFactor: 2500, order: 1, perDay: cf.newPerDay, bury: !!cf.buryNew, separate: true },
        rev: { perDay: cf.revPerDay, ease4: 1.3, ivlFct: 1, maxIvl: cf.maxIvl, bury: !!cf.buryRev, hardFactor: 1.2, fuzz: 0.05 },
        lapse: { delays: cf.relearnSteps, mult: 0, minInt: 1, leechFails: cf.leechFails, leechAction: cf.leechAction === "suspend" ? 0 : 1 },
        desiredRetention: cf.retention || 0.9, fsrsWeights: cf.w || [], fsrsParams6: cf.w && cf.w.length >= 19 ? cf.w : [] };
      return id;
    }
    addPreset(K.DEFAULT_CONF);
    function addDeck(/** @type {OSRDid} */ did) {
      if (didOf[did]) return didOf[did];
      var dk = col.deck[did];
      if (!dk || dk.dyn) {
        if (did !== 1) return (didOf[did] = addDeck(1));
        dk = { id: 1, name: "Default", conf: 1 };
      }
      var parts = dk.name.split("::");
      if (parts.length > 1) { var parent = col.deckByName[parts.slice(0, -1).join("::").toLowerCase()]; if (parent) addDeck(parent.id); }
      var id = dk.id === 1 ? 1 : (dk.anki || stableId("osr-deck:" + dk.id, 1500000000000));
      didOf[did] = id;
      var cf = d.dconf.find(function (x) { return x.id === dk.conf; }) || K.DEFAULT_CONF;
      decks[id] = { id: id, name: dk.name, mod: nowS, usn: -1, desc: dk.desc || "", dyn: 0, conf: addPreset(cf), collapsed: false, browserCollapsed: false,
        newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0], extendNew: 0, extendRev: 0 };
      return id;
    }
    addDeck(1);

    // notes
    var nidOf = /** @type {Record<string, any>} */ ({}), /** @type {any[]} */ noteRows = [], files = /** @type {Record<string, any>} */ ({}), tagSet = /** @type {Record<string, any>} */ ({});
    sel.notes.forEach(function (n) {
      var id = n.anki ? uniq(n.anki) : uniq(K.idMs(n.id)); nidOf[n.id] = id;
      var m = d.models[n.mid] || {}, flds = (n.f || []).slice();
      var nt = models[midOf[n.mid]]; while (flds.length < nt.flds.length) flds.push("");
      var sf = stripHtml(flds[nt.sortf] || flds[0] || ""), first = stripHtml(flds[0] || "");
      var csum = sha1(utf8(first)) >>> 0; csum = parseInt(("00000000" + csum.toString(16)).slice(-8), 16);
      var tags = (n.tags || []).filter(Boolean);
      tags.forEach(function (t) { tagSet[t] = 1; });
      noteRows.push([id, guid(n), midOf[n.mid], Math.floor(n.mod || nowS), -1, tags.length ? " " + tags.join(" ") + " " : "", flds.join("\x1f"), /^\d+$/.test(sf) ? +sf : sf, csum, 0, ""]);
      flds.forEach(function (f) { mediaRefs(f).forEach(function (nm) { files[nm] = 1; }); });
      void m;
    });
    noteRows.sort(function (a, b) { return a[0] - b[0]; });

    // cards
    var cidOf = /** @type {Record<string, any>} */ ({}), /** @type {any[]} */ cardRows = [], pos = 1, lastRev = /** @type {Record<string, any>} */ ({});
    d.revlog.forEach(function (r) { if (!lastRev[r.cid] || r.id > lastRev[r.cid]) lastRev[r.cid] = r.id; });
    sel.cards.slice().sort(function (a, b) { return (a.type === 0 ? a.due : 0) - (b.type === 0 ? b.due : 0); }).forEach(function (/** @type {OSRCard} */ c) {
      var id = c.anki ? uniq(c.anki) : uniq(K.idMs(c.id)); cidOf[c.id] = id;
      var did = addDeck(c.odid || c.did), cf = col.cconf(c);
      var type = c.type || 0, queue = c.queue || 0, due, ivl = c.ivl || 0, left = 0, data = "";
      if (!opts.sched || type === 0) {
        type = 0; queue = opts.sched && queue === -1 ? -1 : 0; due = opts.sched && c.type === 0 ? c.due : pos++; ivl = 0;
      } else {
        if (type === 1 || type === 3) {
          var steps = type === 3 ? cf.relearnSteps : cf.learnSteps;
          // Anki's encoding: steps left today * 1000 + steps left in total (the v3 scheduler
          // reads the last three digits). All remaining steps can be done today here.
          var rem = Math.max(1, steps.length - (c.left || 0));
          left = rem * 1000 + rem;
        }
        if (queue === 1 || ((queue < 0) && (type === 1 || type === 3) && c.due > 1e9)) due = c.due;
        else due = c.due - base;
        var mem = {};
        if (c.s) { mem.s = +c.s.toFixed(4); mem.d = +(c.d || 5).toFixed(4); mem.dr = +(cf.retention || 0.9).toFixed(2); }
        var lr = lastRev[c.id] || (c.lastReview ? c.lastReview * (c.lastReview > 1e11 ? 1 : 1000) : 0);
        if (lr) mem.lrt = Math.floor(lr / 1000);
        if (Object.keys(mem).length) data = JSON.stringify(mem);
      }
      cardRows.push([id, nidOf[c.nid], did, c.ord || 0, Math.floor((c.mod || nowS)), -1, type, queue, Math.round(due), ivl,
        opts.sched && type ? (c.factor || 2500) : 0, opts.sched ? c.reps || 0 : 0, opts.sched ? c.lapses || 0 : 0, left, 0, 0, c.flags || 0, data]);
    });
    cardRows.sort(function (a, b) { return a[0] - b[0]; });

    // history
    /** @type {any[]} */ var revRows = [];
    if (opts.sched) {
      var rused = /** @type {Record<string, any>} */ ({});
      d.revlog.forEach(function (r) {
        var cid = cidOf[r.cid]; if (!cid) return;
        var rid = r.id; while (rused[rid]) rid++; rused[rid] = 1;
        revRows.push([rid, cid, -1, r.ease, r.ivl || 0, r.lastIvl || 0, 0, Math.min(60000, r.time || 0), r.type || 0]);
      });
      revRows.sort(function (a, b) { return a[0] - b[0]; });
    }

    var conf = { activeDecks: [1], curDeck: 1, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true,
      curModel: null, nextPos: pos + (d.conf.nextPos || 0), sortType: "noteFld", sortBackwards: false, addToCur: true,
      schedVer: 2, sched2021: true, rollover: rollover, fsrs: true, creationOffset: new Date().getTimezoneOffset() };
    var tags = /** @type {Record<string, any>} */ ({}); Object.keys(tagSet).forEach(function (t) { tags[t] = 0; });
    var colRow = [1, crt, now, now, 11, 0, 0, 0, JSON.stringify(conf), JSON.stringify(models), JSON.stringify(decks), JSON.stringify(dconf), JSON.stringify(tags)];

    var db = new Db().bytes([
      { name: "col", sql: SQL.col, pk: true, rows: [colRow] },
      { name: "notes", sql: SQL.notes, pk: true, rows: noteRows },
      { name: "cards", sql: SQL.cards, pk: true, rows: cardRows },
      { name: "revlog", sql: SQL.revlog, pk: true, rows: revRows },
      { name: "graves", sql: SQL.graves, pk: false, rows: [] }
    ]);

    var names = Object.keys(files);
    return Promise.all(names.map(function (nm) {
      return Promise.resolve(mediaData ? mediaData(nm) : null).then(function (b64) { return b64 ? { name: nm, b64: b64 } : null; }, function () { return null; });
    })).then(function (got) {
      // collection.anki21 for Anki 2.1+; collection.anki2 for older Anki and AnkiDroid (opts.legacy).
      // A .colpkg is the same package, of the whole collection (opts.colpkg).
      var entries = [{ name: opts.legacy ? "collection.anki2" : "collection.anki21", data: db }], map = /** @type {Record<string, any>} */ ({}), i = 0, /** @type {string[]} */ missing = [];
      got.forEach(function (g, k) {
        if (!g) { missing.push(names[k]); return; }
        var bin = atob(g.b64), arr = new Uint8Array(bin.length);
        for (var j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j);
        map[i] = g.name; entries.push({ name: String(i), data: arr }); i++;
      });
      entries.splice(1, 0, { name: "media", data: utf8(JSON.stringify(map)) });
      return { bytes: zip(entries), notes: noteRows.length, cards: cardRows.length, reviews: revRows.length, media: i, missingMedia: missing };
    });
  }

  G.OSRApkg = { build: build, select: select, guid: guid, sha1: sha1, crc32: crc32, zip: zip, _Db: Db, _record: record, _varint: varint };
})(typeof window !== "undefined" ? window : globalThis);
