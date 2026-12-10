/* Socratic Review — syncing the offline collection with Anki.
   Through the "anki" connector in the Claude desktop app (the add-on's
   mcp_bridge.py): first the app's offline work is pushed (reviews at
   their real times with the app's FSRS schedule, new and edited notes,
   card and deck changes, deletions), then Anki's current state is
   pulled. Anki's own AnkiWeb sync carries it on to other devices. */
(function (G) {
  "use strict";
  var K = G.OSRCore;
  var SERVER = "host:anki";

  function Sync(app) { this.app = app; this.mcp = null; this.state = "off"; this.note = ""; this.busy = false; }
  var P = Sync.prototype;

  P.call = function (tool, input) {
    var self = this;
    if (!this.mcp) return Promise.reject({ code: "server_not_connected" });
    return this.mcp.callTool(SERVER, tool, input || {}).then(function (r) {
      var p = r && (r.payload || r.structuredContent || r);
      if (p && p.error) throw { code: "tool_error", message: p.error };
      return p;
    }, function (e) {
      var msg = e && e.code === "server_not_connected" ? "The Anki connector isn't set up in this Claude app."
        : e && e.code === "cancelled" ? "The request to Anki was declined."
        : e && e.code === "tool_error" ? ((e.result && e.result.structuredContent && e.result.structuredContent.error) || e.message || "Anki couldn't do that.")
        : e && e.code === "server_unavailable" ? "Anki isn't reachable. Open Anki on your Mac and try again."
        : (e && e.message) || "Anki couldn't be reached.";
      self.note = msg;
      throw { code: (e && e.code) || "error", message: msg };
    });
  };

  P.connect = function () {
    var self = this;
    return G.claudeUse("mcp").then(function (m) {
      self.mcp = m;
      if (!m) { self.state = "off"; self.note = "Linking to Anki works in the Claude desktop app, with the Anki connector set up."; self.app.changed(); return false; }
      return self.call("pull_meta", { decks: self.app.col.d.settings.syncDecks || [] }).then(function (meta) {
        self.state = "on"; self.meta = meta; self.note = ""; self.app.changed(); return true;
      }, function (e) {
        // An older connector setup offers the reviewing tools but not the sync ones.
        if (e && !/reachable|declined/.test(e.message || "")) self.note = "Syncing needs the Anki link's sync tools turned on for this app. In a Claude session on your Mac, ask Claude to declare them (see the add-on's README). Everything you do here is kept until then.";
        self.state = "unreachable"; self.app.changed(); return false;
      });
    });
  };

  // Everything the app changed since it last talked to Anki.
  P.changes = function () {
    var col = this.app.col, d = col.d, today = K.today();
    var decks = d.decks.filter(function (x) { return x.dirty && !(x.id === 1 && !x.anki && x.name === "Default"); })
      .map(function (x) { return { id: x.id, anki: x.anki || null, name: x.name }; });
    function deckRef(did) { var dk = col.deck[did]; return dk && dk.anki ? dk.anki : did; }
    var localRev = {};
    d.revlog.forEach(function (r) { if (r.local) (localRev[r.cid] = localRev[r.cid] || []).push({ id: r.id, ease: r.ease, ivl: r.ivl, lastIvl: r.lastIvl, time: r.time, type: r.type }); });
    function state(c) {
      var cf = col.confFor(c.did), st = { type: c.type, queue: c.queue, ivl: c.ivl || 0, reps: c.reps || 0, lapses: c.lapses || 0 };
      if (c.queue === 1 || ((c.queue < 0) && (c.type === 1 || c.type === 3) && c.due > 1e9)) st.dueSecs = c.due;
      else if (c.queue === 2 || c.queue === 3 || (c.queue < 0 && c.type === 2)) st.dueDays = c.due - today;
      var steps = c.type === 3 ? cf.relearnSteps : cf.learnSteps;
      if (c.type === 1 || c.type === 3) st.stepsLeft = Math.max(1, steps.length - (c.left || 0));
      if (c.s) { st.s = c.s; st.d = c.d; }
      return st;
    }
    var notesNew = [], notesEdit = [], cards = [];
    d.notes.forEach(function (n) {
      var m = d.models[n.mid] || {};
      var cs = col.cardsOf[n.id] || [];
      if (!n.anki) {
        notesNew.push({ id: n.id, kind: m.anki ? null : n.mid, ankiMid: m.anki || null, did: deckRef(cs[0] ? cs[0].did : 1), f: n.f, tags: n.tags,
          cards: cs.map(function (c) { return { id: c.id, ord: c.ord, did: deckRef(c.did) }; }) });
      } else if (n.fdirty) notesEdit.push({ anki: n.anki, f: n.f, tags: n.tags, mod: n.mod });
      cs.forEach(function (c) {
        if (!c.dirty && !localRev[c.id]) return;
        var e = { id: c.id, anki: c.anki || null, flags: c.flags || 0, did: deckRef(c.did) };
        if (!c.anki) e.new = true;
        if (localRev[c.id]) e.reviews = localRev[c.id];
        if (localRev[c.id] || c.forgot || c.manual || c.queue < 0 || c.wasSuspended || !c.anki) e.state = state(c);
        if (c.anki && !localRev[c.id] && !c.forgot && !c.manual) {
          // only a suspend/bury/flag/deck change: send the queue, keep Anki's schedule
          e.state = { type: c.type, queue: c.queue };
          if (c.queue === 2 || c.queue === 3 || (c.queue < 0 && c.type === 2)) e.state.dueDays = c.due - today;
          else if (c.queue === 1) e.state.dueSecs = c.due;
        }
        cards.push(e);
      });
    });
    return { decks: decks, notesNew: notesNew, notesEdit: notesEdit, cards: cards,
      notesDelete: (d.sync.deletedNotes || []).slice(), decksDelete: (d.sync.deletedDecks || []).slice() };
  };
  P.pendingCount = function () {
    var col = this.app.col, c = this.changes(), ex = {};
    col.d.notes.forEach(function (n) { if (n.example) ex[n.id] = 1; });
    function real(x) { return !ex[x.nid != null ? x.nid : x.id]; }
    return c.notesNew.filter(real).length + c.notesEdit.length + c.cards.filter(function (x) { var cd = col.card[x.id]; return !cd || !ex[cd.nid]; }).length +
      c.notesDelete.length + c.decksDelete.length + c.decks.filter(function (x) { return !(col.deck[x.id] || {}).example; }).length;
  };

  P.push = function (progress) {
    var self = this, col = this.app.col, d = col.d, all = this.changes();
    if (all.decks.length) {
      // decks first, so every later batch can name them by their Anki id
      var db = { lastPull: d.sync.last || 0, decks: all.decks, notesNew: [], notesEdit: [], cards: [], notesDelete: [], decksDelete: [] };
      return this.call("push", db).then(function (out) { self.applyPush(db, out); return self.push(progress); });
    }
    var total = all.notesNew.length + all.notesEdit.length + all.cards.length + all.decks.length + all.notesDelete.length + all.decksDelete.length;
    if (!total) return Promise.resolve({ pushed: 0, conflicts: [] });
    // batches: new notes travel with their cards
    var batches = [], cur = null, n = 0;
    function fresh() { cur = { lastPull: d.sync.last || 0, decks: [], notesNew: [], notesEdit: [], cards: [], notesDelete: [], decksDelete: [] }; batches.push(cur); n = 0; }
    fresh();
    cur.decks = all.decks; cur.notesDelete = all.notesDelete; cur.decksDelete = all.decksDelete;
    var newCardIds = {};
    all.notesNew.forEach(function (nn) {
      if (n > 250) fresh();
      cur.notesNew.push(nn); n++;
      nn.cards.forEach(function (c) { newCardIds[c.id] = cur; });
    });
    all.cards.forEach(function (c) {
      var b = newCardIds[c.id];
      if (b) { b.cards.push(c); return; }
      if (n > 250) fresh();
      cur.cards.push(c); n++;
    });
    all.notesEdit.forEach(function (e) { if (n > 250) fresh(); cur.notesEdit.push(e); n++; });
    var result = { pushed: 0, conflicts: [], reviews: 0 };
    var chain = Promise.resolve(), i = 0;
    batches.forEach(function (b) {
      chain = chain.then(function () {
        if (progress) progress("Sending to Anki… " + Math.round(++i / batches.length * 100) + "%");
        return self.call("push", b).then(function (out) { self.applyPush(b, out); result.pushed += b.cards.length + b.notesNew.length + b.notesEdit.length; result.reviews += out.reviews || 0; result.conflicts = result.conflicts.concat(out.conflicts || []); });
      });
    });
    return chain.then(function () {
      d.sync.deletedNotes = []; d.sync.deletedDecks = [];
      d.sync.conflicts = result.conflicts;
      col.touch(); return result;
    });
  };
  P.applyPush = function (b, out) {
    var col = this.app.col;
    (b.decks || []).forEach(function (x) { var dk = col.deck[x.id]; if (dk) { dk.anki = out.decks[String(x.id)] || dk.anki; delete dk.dirty; } });
    b.notesNew.forEach(function (nn) {
      var r = out.notes[String(nn.id)], note = col.note[nn.id]; if (!r || !note) return;
      note.anki = r.nid; delete note.dirty; delete note.fdirty;
      (col.cardsOf[note.id] || []).forEach(function (c) { var a = r.cards[String(c.id)]; if (a) c.anki = a; });
      col.dirty.notes[note.k || 0] = 1;
    });
    b.notesEdit.forEach(function (e) { var note = col.d.notes.find(function (n) { return n.anki === e.anki; }); if (note) { delete note.fdirty; delete note.dirty; col.dirty.notes[note.k || 0] = 1; } });
    var done = {};
    b.cards.forEach(function (c) { done[c.id] = 1; var card = col.card[c.id]; if (card) { delete card.dirty; delete card.forgot; delete card.manual; delete card.wasSuspended; var n = col.note[card.nid]; if (n) col.dirty.notes[n.k || 0] = 1; } });
    col.d.revlog.forEach(function (r) { if (r.local && done[r.cid]) { delete r.local; var card = col.card[r.cid]; if (card && card.anki && card.anki !== r.cid) r.cid0 = r.cid; } });
    col.dirty.revlog = true; col.dirty.allMonths = true; col.dirty.meta = true;
  };

  // Bring Anki's state in: decks, presets, note types, notes and cards, history.
  P.pull = function (progress) {
    var self = this, col = this.app.col, d = col.d, started = Math.floor(Date.now() / 1000) - 5;
    var decks = d.settings.syncDecks || [];
    return this.call("pull_meta", { decks: decks }).then(function (meta) {
      self.meta = meta;
      var t = K.today(), byAnki = {};
      d.decks.forEach(function (dk) { if (dk.anki) byAnki[dk.anki] = dk; });
      meta.decks.forEach(function (ad) {
        if (ad.dyn) return;
        var dk = byAnki[ad.id] || col.deckByName[ad.name.toLowerCase()];
        if (!dk) { dk = { id: ad.id, name: ad.name, conf: ad.conf }; d.decks.push(dk); }
        if (!dk.dirty) dk.name = ad.name;
        dk.anki = ad.id; dk.conf = "a" + ad.conf;
        if (ad.collapsed) (d.conf.collapsed = d.conf.collapsed || {})[dk.id] = 1;
      });
      // drop decks deleted in Anki (only ones that came from Anki and hold no unsynced work)
      var live = {}; meta.decks.forEach(function (x) { live[x.id] = 1; });
      d.decks = d.decks.filter(function (dk) { return !dk.anki || live[dk.anki] || dk.dirty; });
      meta.configs.forEach(function (c) {
        var id = "a" + c.id, ex = d.dconf.find(function (x) { return x.id === id; });
        var v = { id: id, anki: c.id, name: c.name, newPerDay: c.newPerDay, revPerDay: c.revPerDay, learnSteps: c.learnSteps,
          relearnSteps: c.relearnSteps, retention: c.retention, maxIvl: c.maxIvl, leechFails: c.leechFails, leechAction: c.leechAction,
          buryNew: c.buryNew, buryRev: c.buryRev, newOrder: c.newOrder, w: c.w };
        if (ex) Object.assign(ex, v); else d.dconf.push(v);
      });
      meta.models.forEach(function (m) {
        d.models["a" + m.id] = { anki: m.id, name: m.name, cloze: m.cloze, fields: m.fields, tmpls: m.tmpls, css: m.css };
      });
      d.dayCounts = {};
      Object.keys(meta.daysAgo || {}).forEach(function (k) { d.dayCounts[t - (+k)] = meta.daysAgo[k]; });
      if (meta.onigiri) d.settings.onigiri = meta.onigiri;
      if (meta.rollover != null) d.conf.rollover = meta.rollover;
      col.reindex();
      return self.pullNotes(meta, progress).then(function () { return self.pullRevlog(progress); }).then(function () {
        d.sync.last = started; d.sync.lastAt = Date.now();
        col.reindex(); col.unburyOld();
        G.OSRStore.saveAll(col);
        return meta;
      });
    });
  };
  P.pullNotes = function (meta, progress) {
    var self = this, col = this.app.col, d = col.d, since = d.sync.last || 0, t = K.today();
    var decks = d.settings.syncDecks || [], got = 0;
    var byAnkiNote = {}, byAnkiCard = {};
    d.notes.forEach(function (n) { if (n.anki) byAnkiNote[n.anki] = n; });
    d.cards.forEach(function (c) { if (c.anki) byAnkiCard[c.anki] = c; });
    var deckByAnki = {}; d.decks.forEach(function (dk) { if (dk.anki) deckByAnki[dk.anki] = dk.id; });
    var fill = d.conf.fillChunk || 0, inFill = d.notes.filter(function (n) { return (n.k || 0) === fill; }).length;
    function page(offset) {
      return self.call("pull_notes", { decks: decks, since: since, offset: offset, limit: 400 }).then(function (r) {
        r.notes.forEach(function (an) {
          var note = byAnkiNote[an.id];
          if (!note) {
            if (inFill >= 300) { fill++; inFill = 0; }
            note = { id: an.id, anki: an.id, mid: "a" + an.mid, f: an.f, tags: an.tags, mod: an.mod, k: fill };
            inFill++; d.notes.push(note); byAnkiNote[an.id] = note;
          } else if (!note.fdirty) { note.f = an.f; note.tags = an.tags; note.mod = an.mod; note.mid = "a" + an.mid; }
          col.dirty.notes[note.k || 0] = 1;
          an.cards.forEach(function (ac) {
            var c = byAnkiCard[ac.id];
            if (!c) { c = { id: ac.id, anki: ac.id, nid: note.id }; d.cards.push(c); byAnkiCard[ac.id] = c; }
            else if (c.dirty) return; // unsynced work here wins; the next push sends it
            var cf = col.confFor(deckByAnki[ac.did] || ac.did);
            c.did = deckByAnki[ac.did] || ac.did; c.ord = ac.ord; c.type = ac.type; c.queue = ac.queue;
            c.ivl = ac.ivl; c.reps = ac.reps; c.lapses = ac.lapses; c.flags = ac.flags; c.mod = ac.mod;
            if ("dueDays" in ac) c.due = t + ac.dueDays; else if ("dueSecs" in ac) c.due = ac.dueSecs; else { c.due = ac.pos; d.conf.nextPos = Math.max(d.conf.nextPos || 1, ac.pos + 1); }
            var steps = c.type === 3 ? cf.relearnSteps : cf.learnSteps;
            c.left = (c.type === 1 || c.type === 3) ? Math.max(0, Math.min(steps.length - 1, steps.length - (ac.left || steps.length))) : 0;
            c.s = ac.s || null; c.d = ac.d || null; c.lastReview = ac.lastReview || null;
            if (c.queue === -2 || c.queue === -3) c.buriedDay = t;
          });
        });
        got += r.notes.length;
        if (progress) progress("Getting your cards from Anki… " + got.toLocaleString());
        col.reindex();
        return r.next != null ? page(r.next) : null;
      });
    }
    return page(0).then(function () {
      // notes deleted in Anki
      var live = {}; (meta.noteIds || []).forEach(function (id) { live[id] = 1; });
      var syncAll = !decks.length;
      var gone = d.notes.filter(function (n) {
        if (!n.anki || live[n.anki] || n.dirty || n.fdirty) return false;
        var cs = col.cardsOf[n.id] || [];
        if (cs.some(function (c) { return c.dirty; })) return false;
        if (syncAll) return true;
        return cs.some(function (c) { var dk = col.deck[c.did]; return dk && dk.anki && decks.some(function (x) { return col.subtreeIds(x)[c.did]; }); });
      });
      gone.forEach(function (n) { col.deleteNote(n.id, true); });
      col.d.sync.deletedNotes = (col.d.sync.deletedNotes || []).filter(function (id) { return !gone.some(function (n) { return n.anki === id; }); });
      col.reindex();
    });
  };
  P.pullRevlog = function (progress) {
    var self = this, col = this.app.col, d = col.d;
    var days = d.sync.last ? Math.min(365, Math.ceil((Date.now() / 1000 - d.sync.last) / 86400) + 2) : 365;
    var have = {}; d.revlog.forEach(function (r) { have[r.id + ":" + r.cid] = 1; have["id:" + r.id] = 1; });
    function page(offset) {
      return self.call("pull_revlog", { days: days, offset: offset }).then(function (r) {
        r.revlog.forEach(function (a) {
          if (have[a[0] + ":" + a[1]] || have["id:" + a[0]]) return;
          d.revlog.push({ id: a[0], cid: a[1], ease: a[2], ivl: a[3], lastIvl: a[4], time: a[5], type: a[6] });
        });
        if (progress) progress("Getting your review history…");
        return r.next != null ? page(r.next) : null;
      });
    }
    return page(0).then(function () { d.revlog.sort(function (a, b) { return a.id - b.id; }); col.dirty.revlog = true; col.dirty.allMonths = true; });
  };

  P.run = function (opts) {
    var self = this;
    opts = opts || {};
    if (this.busy) return Promise.resolve(null);
    if (this.state !== "on") return this.connect().then(function (ok) { return ok ? self.run(opts) : Promise.reject({ message: self.note }); });
    this.busy = true; this.app.changed();
    var report = {}, col = this.app.col;
    // The example deck stays in the app; it never goes to Anki.
    col.d.notes.filter(function (n) { return n.example; }).forEach(function (n) { col.deleteNote(n.id, true); report.droppedExample = true; });
    col.d.decks.filter(function (x) { return x.example; }).forEach(function (x) {
      if (!col.d.cards.some(function (c) { return col.subtreeIds(x.id)[c.did]; })) col.deleteDeck(x.id); else delete x.example;
    });
    delete col.d.sample;
    return this.push(opts.progress).then(function (r) { report.push = r; return self.pull(opts.progress); })
      .then(function () {
        if (opts.ankiweb) return self.call("sync", {}).then(function (s) { report.ankiweb = s && s.status; }, function () { report.ankiweb = "AnkiWeb sync didn't start."; });
      })
      .then(function () { self.busy = false; self.app.changed(); return report; },
        function (e) { self.busy = false; self.app.changed(); throw e; });
  };
  P.media = function (name) { return this.call("media", { name: name }); };

  G.OSRSync = Sync;
})(window);
