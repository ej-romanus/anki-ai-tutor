/* Socratic Review — the offline collection.
   An Anki-shaped collection (decks, presets, notes, cards, review log) with
   Anki's v3 queue rules and the FSRS-6 scheduler, so cards can be studied
   for weeks away from Anki and the reviews replayed into Anki later.
   Pure logic: no DOM, no storage. */
(function (G) {
  "use strict";
  var DAY = 86400;

  // ---------------------------------------------------------------- time
  var C = { rollover: 4, now: function () { return Date.now(); } };
  function dayKey(ms) {
    var d = new Date(ms);
    return Math.floor((ms - d.getTimezoneOffset() * 60000 - C.rollover * 3600000) / 86400000);
  }
  function today() { return dayKey(C.now()); }
  function nowS() { return Math.floor(C.now() / 1000); }
  // Unix seconds when the current study day ends.
  function dayEndS() {
    var t = today();
    // find the first ms whose dayKey is t+1 (timezone-safe within an hour)
    var guess = (t + 1) * 86400000 + C.rollover * 3600000 + new Date(C.now()).getTimezoneOffset() * 60000;
    return Math.floor(guess / 1000);
  }

  // ---------------------------------------------------------------- FSRS-6
  var W6 = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722,
    0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912,
    0.0658, 0.1542];
  function params(w) {
    w = (w && w.length >= 17) ? w.slice() : W6.slice();
    if (w.length < 19) w = w.concat([0.5425, 0.0912].slice(w.length - 17));
    if (w.length < 21) { w[19] = 0; w[20] = 0.5; } // FSRS-5 parameters
    return w;
  }
  function fsrs(w) {
    w = params(w);
    var decay = -w[20], factor = Math.pow(0.9, 1 / decay) - 1;
    function clampD(d) { return Math.min(10, Math.max(1, d)); }
    function d0(g) { return w[4] - Math.exp(w[5] * (g - 1)) + 1; }
    var f = {
      w: w,
      R: function (t, s) { return Math.pow(1 + factor * t / s, decay); },
      ivl: function (s, r, max) {
        var i = s / factor * (Math.pow(r, 1 / decay) - 1);
        return Math.min(max || 36500, Math.max(1, Math.round(i)));
      },
      init: function (g) { return { s: Math.max(w[g - 1], 0.001), d: clampD(d0(g)) }; },
      next: function (mem, g, elapsed) {
        var s = mem.s, d = mem.d, ns;
        var nd = clampD(w[7] * d0(4) + (1 - w[7]) * (d + (-w[6] * (g - 3)) * (10 - d) / 9));
        if (elapsed < 1) {
          var inc = Math.exp(w[17] * (g - 3 + w[18])) * Math.pow(s, -w[19]);
          if (g >= 3) inc = Math.max(inc, 1);
          ns = s * inc;
        } else {
          var r = f.R(elapsed, s);
          if (g === 1) {
            var lt = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]);
            ns = Math.min(lt, s / Math.exp(w[17] * w[18]));
          } else {
            ns = s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) *
              (Math.exp((1 - r) * w[10]) - 1) * (g === 2 ? w[15] : 1) * (g === 4 ? w[16] : 1));
          }
        }
        return { s: Math.min(36500, Math.max(0.001, ns)), d: nd };
      }
    };
    return f;
  }

  // Anki's interval fuzz, seeded per card and review so a preview and the
  // answer agree.
  function rng(seed) {
    var x = (seed >>> 0) || 1;
    return function () { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  }
  function fuzz(ivl, elapsed, max, seed) {
    if (ivl < 2.5) return Math.max(1, Math.round(ivl));
    var delta = 1, R = [[2.5, 7, 0.15], [7, 20, 0.1], [20, Infinity, 0.05]];
    for (var i = 0; i < 3; i++) delta += R[i][2] * Math.max(Math.min(ivl, R[i][1]) - R[i][0], 0);
    var lo = Math.max(2, Math.round(ivl - delta)), hi = Math.min(max, Math.round(ivl + delta));
    if (ivl > elapsed) lo = Math.max(lo, elapsed + 1);
    lo = Math.min(lo, hi);
    return Math.floor(rng(seed)() * (hi - lo + 1)) + lo;
  }

  // ---------------------------------------------------------------- model
  function uid() { return C.now() * 1000 + Math.floor(Math.random() * 1000); }
  var DEFAULT_CONF = {
    id: 1, name: "Default",
    newPerDay: 20, revPerDay: 200, learnSteps: [1, 10], relearnSteps: [10],
    retention: 0.9, maxIvl: 36500, leechFails: 8, leechAction: "tag",
    buryNew: true, buryRev: true, newOrder: "due", w: null
  };
  var NOTETYPES = {
    basic: { name: "Basic", fields: ["Front", "Back"],
      tmpls: [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}" }] },
    reversed: { name: "Basic (and reversed card)", fields: ["Front", "Back"],
      tmpls: [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}" },
              { name: "Card 2", q: "{{Back}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Front}}" }] },
    cloze: { name: "Cloze", cloze: true, fields: ["Text", "Back Extra"],
      tmpls: [{ name: "Cloze", q: "{{cloze:Text}}", a: "{{cloze:Text}}<br>\n{{Back Extra}}" }] },
    socratic: { name: "Socratic Card", fields: ["Front", "Answer", "Elaboration"],
      tmpls: [{ name: "Card 1", q: "{{Front}}",
        a: "{{FrontSide}}\n\n<hr id=answer>\n\n<b>{{Answer}}</b>{{#Elaboration}}<div class=\"osr-elab\">{{Elaboration}}</div>{{/Elaboration}}" }] }
  };
  var BASE_CSS = ".card{font-family:inherit;font-size:var(--rf-card-font-size,28px);text-align:center}";

  function emptyCol() {
    return {
      ver: 2, crt: today(), conf: { rollover: 4, curDeck: 1, nextPos: 1, collapsed: {} },
      decks: [{ id: 1, name: "Default", conf: 1 }],
      dconf: [JSON.parse(JSON.stringify(DEFAULT_CONF))],
      models: {}, notes: [], cards: [], revlog: [], dayCounts: {}, tasks: [],
      sync: { last: 0, deletedNotes: [], deletedDecks: [], conflicts: [] }
    };
  }

  function Col(data) {
    this.d = data || emptyCol();
    var d = this.d;
    if (!d.models) d.models = {};
    for (var k in NOTETYPES) if (!d.models[k]) d.models[k] = JSON.parse(JSON.stringify(NOTETYPES[k]));
    if (!d.dayCounts) d.dayCounts = {};
    if (!d.tasks) d.tasks = [];
    if (!d.sync) d.sync = { last: 0, deletedNotes: [], deletedDecks: [], conflicts: [] };
    if (!d.dconf || !d.dconf.length) d.dconf = [JSON.parse(JSON.stringify(DEFAULT_CONF))];
    C.rollover = d.conf.rollover == null ? 4 : d.conf.rollover;
    this.reindex();
    this.undo = [];
    this.dirty = { notes: {}, meta: true, revlog: true };
  }
  var P = Col.prototype;

  P.reindex = function () {
    var d = this.d;
    this.deck = {}; this.deckByName = {}; this.note = {}; this.card = {}; this.cardsOf = {};
    for (var i = 0; i < d.decks.length; i++) { this.deck[d.decks[i].id] = d.decks[i]; this.deckByName[d.decks[i].name.toLowerCase()] = d.decks[i]; }
    for (i = 0; i < d.notes.length; i++) this.note[d.notes[i].id] = d.notes[i];
    for (i = 0; i < d.cards.length; i++) {
      var c = d.cards[i]; this.card[c.id] = c;
      (this.cardsOf[c.nid] = this.cardsOf[c.nid] || []).push(c);
    }
    this.revByCard = {};
    for (i = 0; i < d.revlog.length; i++) {
      var r = d.revlog[i]; (this.revByCard[r.cid] = this.revByCard[r.cid] || []).push(r);
    }
  };
  P.touch = function (note) { if (note) { note.dirty = 1; this.dirty.notes[note.k || 0] = 1; } this.dirty.meta = true; };
  P.confFor = function (did) {
    var dk = this.deck[did]; var id = dk ? dk.conf : 1;
    for (var i = 0; i < this.d.dconf.length; i++) if (this.d.dconf[i].id === id) return this.d.dconf[i];
    return this.d.dconf[0];
  };

  // ------------------------------------------------------------ decks
  P.decksSorted = function () {
    return this.d.decks.slice().sort(function (a, b) {
      var A = a.name.split("::"), B = b.name.split("::");
      for (var i = 0; i < Math.min(A.length, B.length); i++) {
        var c = A[i].localeCompare(B[i], undefined, { sensitivity: "base", numeric: true });
        if (c) return c;
      }
      return A.length - B.length;
    });
  };
  P.deckId = function (name, create) {
    name = String(name).split("::").map(function (s) { return s.trim(); }).filter(Boolean).join("::") || "Default";
    var hit = this.deckByName[name.toLowerCase()];
    if (hit || !create) return hit ? hit.id : null;
    var parts = name.split("::"), parentConf = 1;
    for (var i = 1; i <= parts.length; i++) {
      var sub = parts.slice(0, i).join("::"), ex = this.deckByName[sub.toLowerCase()];
      if (ex) { parentConf = ex.conf; continue; }
      var dk = { id: uid(), name: sub, conf: parentConf, dirty: 1 };
      this.d.decks.push(dk); this.deck[dk.id] = dk; this.deckByName[sub.toLowerCase()] = dk;
    }
    this.touch();
    return this.deckByName[name.toLowerCase()].id;
  };
  P.children = function (did, all) {
    var dk = this.deck[did]; if (!dk) return [];
    var pre = dk.name.toLowerCase() + "::";
    return this.d.decks.filter(function (x) {
      var n = x.name.toLowerCase();
      return n.indexOf(pre) === 0 && (all || n.slice(pre.length).indexOf("::") < 0);
    });
  };
  P.subtreeIds = function (did) {
    var ids = {}; ids[did] = 1;
    this.children(did, true).forEach(function (x) { ids[x.id] = 1; });
    return ids;
  };
  P.renameDeck = function (did, newName) {
    var dk = this.deck[did]; if (!dk) return;
    newName = newName.split("::").map(function (s) { return s.trim(); }).filter(Boolean).join("::");
    if (!newName) return;
    var old = dk.name, kids = this.children(did, true);
    if (this.deckByName[newName.toLowerCase()] && this.deckByName[newName.toLowerCase()] !== dk) throw new Error("A deck with that name already exists.");
    dk.name = newName; dk.dirty = 1;
    kids.forEach(function (k) { k.name = newName + k.name.slice(old.length); k.dirty = 1; });
    this.reindex(); this.touch();
  };
  P.reparent = function (did, target) {
    var dk = this.deck[did]; if (!dk) return;
    var leaf = dk.name.split("::").pop();
    var t = target ? this.deck[target] : null;
    if (t && (t.id === did || t.name.toLowerCase().indexOf(dk.name.toLowerCase() + "::") === 0)) return;
    this.renameDeck(did, t ? t.name + "::" + leaf : leaf);
  };
  P.deleteDeck = function (did) {
    var self = this, ids = this.subtreeIds(did);
    var nids = {};
    this.d.cards.forEach(function (c) { if (ids[c.did]) nids[c.nid] = 1; });
    Object.keys(nids).forEach(function (nid) { self.deleteNote(+nid, true); });
    this.d.decks = this.d.decks.filter(function (x) {
      if (ids[x.id]) { if (x.anki) self.d.sync.deletedDecks.push(x.anki); return false; }
      return true;
    });
    if (!this.d.decks.length) this.d.decks.push({ id: 1, name: "Default", conf: 1 });
    if (ids[this.d.conf.curDeck]) this.d.conf.curDeck = this.d.decks[0].id;
    this.reindex(); this.touch();
  };

  // ------------------------------------------------------------ notes
  P.addNote = function (mid, fields, did, tags, chunk) {
    var m = this.d.models[mid]; if (!m) throw new Error("Unknown note type");
    var note = { id: uid(), mid: mid, f: m.fields.map(function (n, i) { return fields[i] != null ? String(fields[i]) : ""; }),
      tags: tags || [], mod: nowS(), k: chunk || 0, dirty: 1 };
    var ords = this.ords(note);
    if (!ords.length) throw new Error(m.cloze ? "Add a cloze such as {{c1::answer}}." : "The front can't be empty.");
    this.d.notes.push(note); this.note[note.id] = note;
    var self = this;
    ords.forEach(function (ord) { self._newCard(note, ord, did); });
    this.touch(note);
    return note;
  };
  P._newCard = function (note, ord, did) {
    var c = { id: uid() + ord, nid: note.id, did: did, ord: ord, type: 0, queue: 0,
      due: this.d.conf.nextPos++, ivl: 0, left: 0, reps: 0, lapses: 0, flags: 0, mod: nowS(), dirty: 1 };
    this.d.cards.push(c); this.card[c.id] = c; (this.cardsOf[note.id] = this.cardsOf[note.id] || []).push(c);
    return c;
  };
  P.ords = function (note) {
    var m = this.d.models[note.mid];
    if (m.cloze) {
      var set = {}, re = /\{\{c(\d+)::/g, x, txt = note.f.join(" ");
      while ((x = re.exec(txt))) set[+x[1] - 1] = 1;
      return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
    }
    var out = [];
    for (var i = 0; i < m.tmpls.length; i++) {
      var q = render(m, m.tmpls[i].q, note, i, {});
      if (stripHtml(q).trim() || /<img/i.test(q)) out.push(i);
    }
    return out;
  };
  P.updateNote = function (note, fields, tags) {
    var self = this;
    if (fields) note.f = note.f.map(function (v, i) { return fields[i] != null ? String(fields[i]) : v; });
    if (tags) note.tags = tags;
    note.mod = nowS();
    // a cloze edit may add cards
    var have = {}; (this.cardsOf[note.id] || []).forEach(function (c) { have[c.ord] = c; });
    var first = (this.cardsOf[note.id] || [])[0];
    this.ords(note).forEach(function (o) { if (!have[o] && first) self._newCard(note, o, first.did); });
    this.touch(note);
  };
  P.deleteNote = function (nid, quiet) {
    var note = this.note[nid]; if (!note) return;
    if (note.anki) this.d.sync.deletedNotes.push(note.anki);
    var cids = {}; (this.cardsOf[nid] || []).forEach(function (c) { cids[c.id] = 1; });
    this.d.notes = this.d.notes.filter(function (n) { return n.id !== nid; });
    this.d.cards = this.d.cards.filter(function (c) { return !cids[c.id]; });
    this.dirty.notes[note.k || 0] = 1;
    if (!quiet) { this.reindex(); this.touch(); }
  };

  // ------------------------------------------------------------ templates
  function stripHtml(s) { return String(s).replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function cloze(txt, ord, answer) {
    var n = ord + 1;
    return txt.replace(/\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g, function (m, k, body, hint) {
      if (+k !== n) return body;
      if (answer) return '<span class="cloze">' + body + "</span>";
      return '<span class="cloze">[' + (hint ? hint : "...") + "]</span>";
    });
  }
  function render(m, tmpl, note, ord, ctx) {
    var fmap = {};
    m.fields.forEach(function (n, i) { fmap[n] = note.f[i] || ""; });
    fmap.Tags = (note.tags || []).join(" ");
    fmap.Deck = ctx.deck || ""; fmap.Subdeck = (ctx.deck || "").split("::").pop();
    fmap.Type = m.name; fmap.Card = (m.tmpls[ord] || m.tmpls[0]).name;
    if (ctx.front != null) fmap.FrontSide = ctx.front;
    function has(name) { return stripHtml(fmap[name] || "").trim() !== "" || /<img/i.test(fmap[name] || ""); }
    // sections, innermost first
    var prev;
    do {
      prev = tmpl;
      tmpl = tmpl.replace(/\{\{([#^])\s*([^}]+?)\s*\}\}((?:(?!\{\{[#^])[\s\S])*?)\{\{\/\s*\2\s*\}\}/g, function (all, kind, name, inner) {
        var key = name.split(":").pop();
        var on = has(key);
        return (kind === "#" ? on : !on) ? inner : "";
      });
    } while (tmpl !== prev);
    return tmpl.replace(/\{\{([^}]+?)\}\}/g, function (all, expr) {
      expr = expr.trim();
      var parts = expr.split(":"), name = parts.pop(), filters = parts;
      var v = fmap[name];
      if (v == null) return "";
      if (ctx.wrap && !filters.length && m.fields.indexOf(name) >= 0) return '<span data-ba-field="' + esc(name) + '">' + v + "</span>";
      for (var i = filters.length - 1; i >= 0; i--) {
        var fl = filters[i].trim();
        if (fl === "cloze") v = cloze(v, ord, ctx.answer);
        else if (fl === "text") v = esc(stripHtml(v));
        else if (fl === "type") v = "";
        else if (fl === "hint") v = has(name) ? '<a class="hint" href="#" onclick="this.style.display=\'none\';this.nextSibling.style.display=\'block\';return false;">Show ' + esc(name) + '</a><div class="hint" style="display:none">' + v + "</div>" : "";
        else if (/^(furigana|kana|kanji)$/.test(fl)) v = v.replace(/ ?([^ >]+?)\[(.+?)\]/g, fl === "kanji" ? "$1" : fl === "kana" ? "$2" : "<ruby><rb>$1</rb><rt>$2</rt></ruby>");
      }
      return v;
    });
  }
  function clean(html) {
    return String(html).replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, function (m) {
      return /onclick="this\.style\.display='none'/.test(m) ? m : "";
    }).replace(/javascript:/gi, "");
  }
  P.renderCard = function (c) {
    var note = this.note[c.nid], m = this.d.models[note.mid];
    var t = m.cloze ? m.tmpls[0] : (m.tmpls[c.ord] || m.tmpls[0]);
    var deck = (this.deck[c.did] || {}).name || "";
    var q = render(m, t.q, note, c.ord, { deck: deck, answer: false });
    var a = render(m, t.a, note, c.ord, { deck: deck, answer: true, front: q });
    var css = "<style>" + BASE_CSS + (m.css || "") + "</style>";
    return { q: css + clean(q), a: css + clean(a), qText: stripHtml(q).trim(), aText: stripHtml(a.replace(q, "")).trim() };
  };

  // The answer side with each field in a span Onigiri's inline editor can edit.
  P.renderCardEditable = function (c) {
    var note = this.note[c.nid], m = this.d.models[note.mid];
    var t = m.cloze ? m.tmpls[0] : (m.tmpls[c.ord] || m.tmpls[0]);
    var deck = (this.deck[c.did] || {}).name || "";
    var q = m.cloze ? render(m, t.q, note, c.ord, { deck: deck, answer: false }) : render(m, t.q, note, c.ord, { deck: deck, answer: false, wrap: true });
    var a = render(m, t.a, note, c.ord, { deck: deck, answer: true, front: q, wrap: !m.cloze });
    if (m.cloze) a = a.replace(/(<br>\s*)([\s\S]*)$/, function (all, br, rest) { return br + (rest.trim() ? rest : ""); });
    return "<style>" + BASE_CSS + (m.css || "") + "</style>" + clean(a);
  };

  // ------------------------------------------------------------ counting
  P.revToday = function () {
    var t = today(), out = { newDone: {}, revDone: {}, n: 0, ms: 0, byEase: [0, 0, 0, 0, 0] };
    var list = this.d.revlog;
    for (var i = list.length - 1; i >= 0; i--) {
      var r = list[i]; if (dayKey(r.id) !== t) { if (dayKey(r.id) < t) break; continue; }
      var c = this.card[r.cid]; out.n++; out.ms += r.time || 0; out.byEase[r.ease]++;
      if (!c) continue;
      if (r.type === 0 && !r.notFirst) { out.newDone[c.did] = (out.newDone[c.did] || 0) + 1; }
      if (r.type === 1) out.revDone[c.did] = (out.revDone[c.did] || 0) + 1;
    }
    return out;
  };
  // Remaining limit for each deck when studying `root` (Anki v3: limits of
  // the selected deck and of each deck on the way down all apply).
  P.limits = function (root) {
    var self = this, done = this.revToday(), out = {};
    var ids = this.subtreeIds(root);
    function doneIn(did, kind) {
      var sub = self.subtreeIds(did), n = 0;
      for (var k in sub) n += (kind === "new" ? done.newDone : done.revDone)[k] || 0;
      return n;
    }
    var cache = {};
    function own(did, kind) {
      var key = did + kind; if (key in cache) return cache[key];
      var cf = self.confFor(did), dk = self.deck[did];
      var lim = kind === "new" ? (dk && dk.newToday != null && dk.newTodayDay === today() ? dk.newToday : cf.newPerDay)
        : (dk && dk.revToday != null && dk.revTodayDay === today() ? dk.revToday : cf.revPerDay);
      return (cache[key] = Math.max(0, lim - doneIn(did, kind)));
    }
    Object.keys(ids).forEach(function (did) {
      var dk = self.deck[did], path = dk.name.split("::"), rootDepth = self.deck[root].name.split("::").length;
      var nl = Infinity, rl = Infinity;
      for (var i = rootDepth; i <= path.length; i++) {
        var anc = self.deckByName[path.slice(0, i).join("::").toLowerCase()];
        if (!anc) continue;
        nl = Math.min(nl, own(anc.id, "new")); rl = Math.min(rl, own(anc.id, "rev"));
      }
      out[did] = { new: nl, rev: rl };
    });
    return out;
  };
  function isBuried(c, t) { return (c.queue === -2 || c.queue === -3) && c.buriedDay === t; }
  P.unburyOld = function () {
    var t = today();
    this.d.cards.forEach(function (c) {
      if ((c.queue === -2 || c.queue === -3) && c.buriedDay !== t) { c.queue = c.type === 3 ? 1 : c.type; c.dirty = 1; }
    });
  };
  // Build the study queue for a deck (root) — the order Anki's v3 scheduler
  // would show: due learning first, then reviews with new cards mixed in.
  P.queue = function (root, opts) {
    opts = opts || {};
    var self = this, t = today(), now = nowS(), lim = this.limits(root), ids = this.subtreeIds(root);
    var learn = [], dayLearn = [], rev = [], neu = [], ahead = [];
    var cut = now + 20 * 60;
    this.d.cards.forEach(function (c) {
      if (!ids[c.did] || c.queue < 0 || isBuried(c, t)) return;
      if (c.queue === 1) { if (c.due <= cut) learn.push(c); }
      else if (c.queue === 3) { if (c.due <= t) dayLearn.push(c); }
      else if (c.queue === 2) { if (c.due <= t) rev.push(c); }
      else if (c.queue === 0) neu.push(c);
    });
    learn.sort(function (a, b) { return a.due - b.due; });
    // reviews: per-deck limits, oldest first, deterministic shuffle within a day
    rev.sort(function (a, b) { return a.due - b.due || ((a.id * 7 + t) % 97) - ((b.id * 7 + t) % 97); });
    var used = {}, revOut = [];
    function take(list, kind, out) {
      list.forEach(function (c) {
        var path = self.deck[c.did].name.split("::"), ok = true, rootDepth = self.deck[root].name.split("::").length;
        for (var i = rootDepth; i <= path.length; i++) {
          var anc = self.deckByName[path.slice(0, i).join("::").toLowerCase()];
          if (!anc || !lim[anc.id]) continue;
          var k = anc.id + kind; if ((used[k] || 0) >= lim[anc.id][kind]) { ok = false; break; }
        }
        if (!ok) return;
        for (i = rootDepth; i <= path.length; i++) {
          anc = self.deckByName[path.slice(0, i).join("::").toLowerCase()];
          if (anc) used[anc.id + kind] = (used[anc.id + kind] || 0) + 1;
        }
        out.push(c);
      });
    }
    take(dayLearn.concat(rev), "rev", revOut);
    var order = this.confFor(root).newOrder;
    neu.sort(order === "random" ? function (a, b) { return ((a.id % 1009) * 31 + t) % 1009 - ((b.id % 1009) * 31 + t) % 1009; }
      : function (a, b) { return self.deck[a.did].name.localeCompare(self.deck[b.did].name) || a.due - b.due || a.ord - b.ord; });
    var newOut = []; take(neu, "new", newOut);
    // learning cards due now vs. later today
    var nowLearn = learn.filter(function (c) { return c.due <= now; });
    var laterLearn = learn.filter(function (c) { return c.due > now; });
    // mix new evenly among reviews
    var mixed = [], step = newOut.length ? Math.max(1, Math.floor((revOut.length + newOut.length) / newOut.length)) : 0;
    var ri = 0, ni = 0;
    while (ri < revOut.length || ni < newOut.length) {
      if (ni < newOut.length && (ri >= revOut.length || (mixed.length + 1) % step === 0)) mixed.push(newOut[ni++]);
      else mixed.push(revOut[ri++]);
    }
    return {
      list: nowLearn.concat(mixed).concat(laterLearn),
      counts: { new: newOut.length, learn: learn.length, review: revOut.length },
      laterLearn: laterLearn
    };
  };
  P.counts = function (root) { return this.queue(root).counts; };
  // Due counts for every deck at once, limits applied bottom-up (as the
  // deck list shows them).
  P.treeCounts = function () {
    var self = this, t = today(), end = dayEndS(), raw = {}, done = this.revToday();
    this.d.decks.forEach(function (dk) { raw[dk.id] = { new: 0, learn: 0, review: 0, doneNew: done.newDone[dk.id] || 0, doneRev: done.revDone[dk.id] || 0 }; });
    this.d.cards.forEach(function (c) {
      var r = raw[c.did]; if (!r || c.queue < 0 || isBuried(c, t)) return;
      if (c.queue === 0) r.new++;
      else if (c.queue === 1) { if (c.due < end) r.learn++; }
      else if ((c.queue === 2 || c.queue === 3) && c.due <= t) { if (c.queue === 3) r.learn++; else r.review++; }
    });
    var sorted = this.decksSorted(), out = {};
    for (var i = sorted.length - 1; i >= 0; i--) {
      var dk = sorted[i], r = raw[dk.id], kids = this.children(dk.id, false);
      var n = r.new, l = r.learn, v = r.review, dn = r.doneNew, dr = r.doneRev;
      kids.forEach(function (k) { var o = out[k.id]; if (!o) return; n += o.new; l += o.learn; v += o.review; dn += o.doneNew; dr += o.doneRev; });
      var cf = this.confFor(dk.id);
      var nl = dk.newToday != null && dk.newTodayDay === t ? dk.newToday : cf.newPerDay;
      var rl = dk.revToday != null && dk.revTodayDay === t ? dk.revToday : cf.revPerDay;
      out[dk.id] = { new: Math.min(n, Math.max(0, nl - dn)), learn: l, review: Math.min(v, Math.max(0, rl - dr)), doneNew: dn, doneRev: dr };
    }
    return out;
  };
  P.nextCard = function (root) {
    var q = this.queue(root), now = nowS();
    for (var i = 0; i < q.list.length; i++) {
      var c = q.list[i];
      if (c.queue === 1 && c.due > now) {
        // learn-ahead: only when nothing else is waiting
        if (i === 0) return { card: c, counts: q.counts };
        continue;
      }
      return { card: c, counts: q.counts };
    }
    return { card: null, counts: q.counts };
  };

  // ------------------------------------------------------------ answering
  function elapsedDays(c) {
    if (!c.lastReview) return 0;
    return Math.max(0, today() - dayKey(c.lastReview * 1000));
  }
  function fmtIvl(secs) {
    if (secs < 60) return "<1m";
    if (secs < 3600) return Math.round(secs / 60) + "m";
    if (secs < DAY) return Math.round(secs / 3600) + "h";
    var d = secs / DAY;
    if (d < 30) return Math.round(d) + "d";
    if (d < 365) return (Math.round(d / 30 * 10) / 10).toString().replace(/\.0$/, "") + "mo";
    return (Math.round(d / 365 * 10) / 10).toString().replace(/\.0$/, "") + "y";
  }
  // Every possible next state for a card, as Anki's describe_next_states.
  P.nextStates = function (c) {
    var cf = this.confFor(c.did), F = fsrs(cf.w), now = nowS(), t = today();
    var el = elapsedDays(c), out = {};
    var steps = (c.type === 3 || c.type === 2) ? cf.relearnSteps : cf.learnSteps;
    var max = cf.maxIvl || 36500, seed = (c.id % 100000) * 31 + c.reps;
    var memNow = c.s ? { s: c.s, d: c.d } : null;
    function mem(g) { return memNow ? F.next(memNow, g, el) : F.init(g); }
    function grad(m, g, minIvl) {
      var iv = F.ivl(m.s, cf.retention, max);
      iv = fuzz(Math.max(iv, minIvl || 1), el, max, seed + g);
      return { type: 2, queue: 2, due: t + iv, ivl: iv, left: 0, s: m.s, d: m.d, secs: iv * DAY };
    }
    function stepState(type, idx, m, delaySecs) {
      var due = now + delaySecs, st = { type: type, ivl: c.ivl, left: idx, s: m.s, d: m.d, secs: delaySecs };
      if (delaySecs >= DAY) { st.queue = 3; st.due = dayKey(due * 1000); }
      else { st.queue = 1; st.due = due; }
      return st;
    }
    for (var g = 1; g <= 4; g++) {
      var m = mem(g), st;
      if (c.type === 0 || c.type === 1 || c.type === 3) {
        var learning = c.type !== 3, S = learning ? cf.learnSteps : cf.relearnSteps;
        var idx = c.type === 0 ? 0 : (c.left || 0);
        if (!S.length) { st = grad(m, g); }
        else if (g === 1) st = stepState(c.type === 0 ? 1 : c.type, 0, m, S[0] * 60);
        else if (g === 2) {
          var hs = idx === 0 ? (S.length > 1 ? (S[0] + S[1]) / 2 : Math.min(S[0] * 1.5, S[0] + 1440)) : S[idx];
          st = stepState(c.type === 0 ? 1 : c.type, idx, m, Math.round(hs * 60));
        } else if (g === 3) {
          if (idx + 1 < S.length) st = stepState(c.type === 0 ? 1 : c.type, idx + 1, m, S[idx + 1] * 60);
          else st = c.type === 3 ? grad(m, g) : grad(m, g);
        } else st = grad(m, g);
      } else {
        // review card
        if (g === 1) {
          if (cf.relearnSteps.length) st = stepState(3, 0, m, cf.relearnSteps[0] * 60);
          else st = grad(m, g);
          st.lapse = 1;
        } else st = grad(m, g);
      }
      out[g] = st;
    }
    // keep Hard <= Good < Easy for day intervals (Anki does the same)
    if (out[3].queue === 2 && out[2].queue === 2 && out[2].ivl > out[3].ivl) { out[2].ivl = out[3].ivl; out[2].due = t + out[2].ivl; out[2].secs = out[2].ivl * DAY; }
    if (out[3].queue === 2 && out[4].queue === 2 && out[4].ivl <= out[3].ivl) { out[4].ivl = Math.min(max, out[3].ivl + 1); out[4].due = t + out[4].ivl; out[4].secs = out[4].ivl * DAY; }
    if (c.type === 2 && out[3].ivl <= out[2].ivl && out[2].queue === 2) { out[3].ivl = Math.min(max, out[2].ivl + 1); out[3].due = t + out[3].ivl; out[3].secs = out[3].ivl * DAY; if (out[4].ivl <= out[3].ivl) { out[4].ivl = Math.min(max, out[3].ivl + 1); out[4].due = t + out[4].ivl; out[4].secs = out[4].ivl * DAY; } }
    for (g = 1; g <= 4; g++) out[g].label = fmtIvl(out[g].secs);
    return out;
  };
  P.answer = function (c, ease, ms) {
    var cf = this.confFor(c.did), st = this.nextStates(c)[ease], now = nowS();
    var before = JSON.parse(JSON.stringify(c));
    var rtype = c.type === 0 || c.type === 1 ? 0 : c.type === 2 ? 1 : 2;
    var lastIvl = c.type === 2 ? c.ivl : -(c.lastStep || 0);
    var prevReviews = (this.revByCard[c.id] || []).length;
    c.type = st.type; c.queue = st.queue; c.due = st.due; c.ivl = st.queue === 2 ? st.ivl : c.ivl;
    if (st.queue === 2) c.ivl = st.ivl;
    c.left = st.left; c.s = st.s; c.d = st.d; c.reps++; c.lastReview = now; c.lastStep = st.queue !== 2 ? st.secs : 0;
    if (st.lapse) c.lapses++;
    c.mod = now; c.dirty = 1;
    var tagged = false;
    if (st.lapse && cf.leechFails && c.lapses >= cf.leechFails && (c.lapses - cf.leechFails) % Math.max(1, Math.ceil(cf.leechFails / 2)) === 0) {
      var note = this.note[c.nid];
      if (note.tags.indexOf("leech") < 0) { note.tags.push("leech"); this.touch(note); }
      if (cf.leechAction === "suspend") c.queue = -1;
      tagged = true;
    }
    var rid = C.now(); while (this._ridUsed(rid)) rid++;
    var r = { id: rid, cid: c.id, ease: ease, ivl: st.queue === 2 ? st.ivl : -st.secs, lastIvl: lastIvl,
      time: Math.min(60000, Math.max(0, ms || 0)), type: rtype, s: c.s, d: c.d, local: 1,
      after: { type: c.type, queue: c.queue, due: c.due, ivl: c.ivl, left: c.left, reps: c.reps, lapses: c.lapses, s: c.s, d: c.d, lastReview: now } };
    if (rtype === 0 && prevReviews) r.notFirst = 1;
    this.d.revlog.push(r); (this.revByCard[c.id] = this.revByCard[c.id] || []).push(r);
    // bury siblings for the rest of the day
    var self = this, buried = [];
    (this.cardsOf[c.nid] || []).forEach(function (sib) {
      if (sib.id === c.id) return;
      if ((sib.queue === 0 && cf.buryNew) || (sib.queue === 2 && cf.buryRev && sib.due <= today())) {
        buried.push(JSON.parse(JSON.stringify(sib)));
        sib.queue = -3; sib.buriedDay = today(); sib.dirty = 1;
      }
    });
    this.undo.push({ kind: "answer", before: before, rid: rid, buried: buried });
    if (this.undo.length > 30) this.undo.shift();
    this.touch(this.note[c.nid]); this.dirty.revlog = true;
    return { revlog: r, leech: tagged };
  };
  P._ridUsed = function (rid) {
    var l = this.d.revlog;
    for (var i = l.length - 1; i >= 0 && i > l.length - 50; i--) if (l[i].id === rid) return true;
    return false;
  };
  P.undoLast = function () {
    var u = this.undo.pop(); if (!u) return null;
    var self = this;
    if (u.kind === "answer") {
      var c = this.card[u.before.id]; if (!c) return null;
      Object.keys(c).forEach(function (k) { delete c[k]; });
      Object.assign(c, u.before); c.dirty = 1;
      this.d.revlog = this.d.revlog.filter(function (r) { return r.id !== u.rid; });
      this.revByCard[c.id] = (this.revByCard[c.id] || []).filter(function (r) { return r.id !== u.rid; });
      u.buried.forEach(function (b) { var s = self.card[b.id]; if (s) { Object.assign(s, b); s.dirty = 1; } });
      this.touch(this.note[c.nid]); this.dirty.revlog = true;
      return c;
    }
    return null;
  };

  // ------------------------------------------------------------ card ops
  P.suspend = function (cids, on) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.queue = on ? -1 : (c.type === 3 ? 1 : c.type); c.mod = nowS(); c.dirty = 1; self.touch(self.note[c.nid]); });
  };
  P.bury = function (cids) {
    var self = this, t = today();
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.queue = -2; c.buriedDay = t; c.dirty = 1; self.touch(self.note[c.nid]); });
  };
  P.forget = function (cids) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return;
      Object.assign(c, { type: 0, queue: 0, due: self.d.conf.nextPos++, ivl: 0, left: 0, reps: 0, lapses: 0, s: null, d: null, lastReview: null, mod: nowS(), dirty: 1, forgot: 1 });
      self.touch(self.note[c.nid]); });
  };
  P.setDue = function (cids, days) {
    var self = this, t = today();
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return;
      c.type = 2; c.queue = 2; c.due = t + days; c.ivl = Math.max(1, days); c.mod = nowS(); c.dirty = 1; c.manual = 1; self.touch(self.note[c.nid]); });
  };
  P.setDeck = function (cids, did) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.did = did; c.mod = nowS(); c.dirty = 1; self.touch(self.note[c.nid]); });
  };
  P.flag = function (cids, n) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.flags = c.flags === n ? 0 : n; c.mod = nowS(); c.dirty = 1; self.touch(self.note[c.nid]); });
  };

  // ------------------------------------------------------------ search
  // A practical subset of Anki's search syntax.
  P.search = function (q) {
    var self = this, t = today();
    var toks = [], re = /(-?)(\w+:)?("([^"]*)"|\S+)/g, m;
    q = String(q || "").trim();
    while ((m = re.exec(q))) {
      var neg = !!m[1], key = (m[2] || "").slice(0, -1).toLowerCase(), val = m[4] != null ? m[4] : m[3];
      if (!m[2] && /^".*"$/.test(m[3])) val = m[4];
      if (!key && (val === "and" || val === "AND")) continue;
      toks.push({ neg: neg, key: key, val: val });
    }
    function glob(s) { return new RegExp("^" + s.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/_/g, ".") + "$", "i"); }
    function test(c, tk) {
      var note = self.note[c.nid], dk = self.deck[c.did] || { name: "" }, v = tk.val;
      switch (tk.key) {
        case "deck":
          if (v === "current") v = (self.deck[self.d.conf.curDeck] || {}).name || "";
          var g = glob(v), n = dk.name;
          return g.test(n) || n.split("::").some(function (_, i, a) { return g.test(a.slice(0, i + 1).join("::")); });
        case "tag": return note.tags.some(function (tg) { var gg = glob(v); return gg.test(tg) || gg.test(tg.split("::")[0]); });
        case "is":
          if (v === "new") return c.type === 0;
          if (v === "learn") return c.type === 1 || c.type === 3;
          if (v === "review") return c.type === 2 || c.type === 3;
          if (v === "due") return (c.queue === 2 || c.queue === 3) && c.due <= t || c.queue === 1;
          if (v === "suspended") return c.queue === -1;
          if (v === "buried") return c.queue === -2 || c.queue === -3;
          if (v === "flagged") return !!c.flags;
          if (v === "local") return !c.anki;
          if (v === "unsynced") return !!c.dirty || !!note.dirty;
          return false;
        case "flag": return String(c.flags || 0) === v;
        case "note": return glob(v).test(self.d.models[note.mid].name);
        case "card": return /^\d+$/.test(v) ? c.ord === +v - 1 : true;
        case "rated": var days = +v.split(":")[0] || 1;
          return (self.revByCard[c.id] || []).some(function (r) { return dayKey(r.id) > t - days; });
        case "added": var ad = +v || 1; return dayKey(Math.floor(c.id / 1000)) > t - ad;
        case "prop":
          var pm = /^(ivl|due|reps|lapses|ease|s|d|r)(<=|>=|!=|=|<|>)(-?[\d.]+)$/.exec(v); if (!pm) return false;
          var val = pm[1] === "due" ? c.due - t : pm[1] === "r" ? (c.s ? fsrs(self.confFor(c.did).w).R(elapsedDays(c), c.s) : 0) : c[pm[1]] || 0, x = +pm[3];
          return { "<": val < x, ">": val > x, "<=": val <= x, ">=": val >= x, "=": val === x, "!=": val !== x }[pm[2]];
        case "":
          var hay = stripHtml(note.f.join(" ")).toLowerCase();
          return v.indexOf("*") >= 0 ? glob("*" + v + "*").test(hay) : hay.indexOf(v.toLowerCase()) >= 0;
        default:
          var mm = self.d.models[note.mid], fi = mm.fields.findIndex(function (f) { return f.toLowerCase() === tk.key; });
          if (fi < 0) return stripHtml(note.f.join(" ")).toLowerCase().indexOf((tk.key + ":" + v).toLowerCase()) >= 0;
          return glob(v).test(stripHtml(note.f[fi] || ""));
      }
    }
    return this.d.cards.filter(function (c) {
      if (!self.note[c.nid]) return false;
      for (var i = 0; i < toks.length; i++) if (test(c, toks[i]) === toks[i].neg) return false;
      return true;
    });
  };

  // ------------------------------------------------------------ stats
  P.reviewsByDay = function () {
    var out = {}, k;
    for (k in this.d.dayCounts) out[k] = this.d.dayCounts[k];
    // the local revlog wins for days it covers
    var local = {};
    this.d.revlog.forEach(function (r) { var d = dayKey(r.id); local[d] = (local[d] || 0) + 1; });
    for (k in local) out[k] = Math.max(out[k] || 0, local[k]);
    return out;
  };
  P.stateCounts = function (dids) {
    var out = { new: 0, learning: 0, relearning: 0, young: 0, mature: 0, suspended: 0 };
    this.d.cards.forEach(function (c) {
      if (dids && !dids[c.did]) return;
      if (c.queue === -1) { out.suspended++; return; }
      if (c.type === 0) out.new++; else if (c.type === 1) out.learning++; else if (c.type === 3) out.relearning++;
      else if (c.ivl < 21) out.young++; else out.mature++;
    });
    return out;
  };
  P.retrievability = function (c) {
    if (!c.s || c.type === 0) return null;
    return fsrs(this.confFor(c.did).w).R(elapsedDays(c), c.s);
  };

  G.OSRCore = { Col: Col, emptyCol: emptyCol, fsrs: fsrs, params: params, W6: W6, fuzz: fuzz,
    dayKey: dayKey, today: today, nowS: nowS, dayEndS: dayEndS, fmtIvl: fmtIvl, clock: C,
    stripHtml: stripHtml, esc: esc, render: render, NOTETYPES: NOTETYPES, DEFAULT_CONF: DEFAULT_CONF };
})(typeof window !== "undefined" ? window : globalThis);
