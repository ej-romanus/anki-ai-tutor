/* Socratic Review — syncing the offline collection with Anki.
   Through the "anki" connector in the Claude desktop app (the add-on's
   mcp_bridge.py): first the app's offline work is pushed (reviews at
   their real times with the app's FSRS schedule, new and edited notes,
   card and deck changes, deletions), then Anki's current state is
   pulled. Anki's own AnkiWeb sync carries it on to other devices. */
(function installSync(G) {
  "use strict";
  var K = G.OSRCore;
  var SERVER = "host:anki";

  // Anki's deck option enums, both ways.
  var GATHER = /** @type {Record<string, string>} */ ({ 0: "deck", 5: "deckRandom", 1: "posAsc", 2: "posDesc", 3: "randomNotes", 4: "randomCards" });
  var NSORT = /** @type {Record<string, string>} */ ({ 0: "template", 1: "gather", 2: "templateRandom", 3: "noteRandomTemplate", 4: "random" });
  var RSORT = /** @type {Record<string, string>} */ ({ 0: "day", 1: "dayDeck", 2: "deckDay", 3: "ivlAsc", 4: "ivlDesc", 5: "easeAsc", 6: "easeDesc", 7: "rAsc", 11: "rDesc", 12: "overdue", 8: "random", 9: "added", 10: "addedDesc" });
  var MIX = /** @type {Record<string, string>} */ ({ 0: "mix", 1: "after", 2: "before" });
  var QACT = /** @type {Record<string, string>} */ ({ 0: "answer", 1: "reminder" }), AACT = /** @type {Record<string, string>} */ ({ 0: "bury", 1: "again", 2: "good", 3: "hard", 4: "reminder" });
  function inv(/** @type {Record<string, string>} */ o) { var r = /** @type {Record<string, any>} */ ({}); Object.keys(o).forEach(function (k) { r[o[k]] = +k; }); return r; }
  G.OSRSyncEnums = { GATHER: GATHER, NSORT: NSORT, RSORT: RSORT, MIX: MIX, QACT: QACT, AACT: AACT };
  function presetOut(/** @type {OSRPreset} */ cf) {
    return { id: cf.id, anki: cf.anki || null, name: cf.name, newPerDay: cf.newPerDay, revPerDay: cf.revPerDay, learnSteps: cf.learnSteps,
      relearnSteps: cf.relearnSteps, retention: cf.retention, maxIvl: cf.maxIvl, leechFails: cf.leechFails, leechAction: cf.leechAction,
      buryNew: cf.buryNew, buryRev: cf.buryRev, buryInterday: !!cf.buryInterday, w: cf.w || null,
      newGather: inv(GATHER)[cf.newGather] || 0, newSort: inv(NSORT)[cf.newSort] || 0, reviewSort: inv(RSORT)[cf.reviewSort] || 0,
      newMix: inv(MIX)[cf.newMix] || 0, interdayMix: inv(MIX)[cf.interdayMix] || 0,
      autoplay: cf.autoplay !== false, replayQ: cf.replayQ !== false, showTimer: !!cf.showTimer, maxAnswerSecs: cf.maxAnswerSecs || 60,
      secsQ: cf.secsQ || 0, secsA: cf.secsA || 0, questionAction: inv(QACT)[cf.questionAction] || 0, answerAction: inv(AACT)[cf.answerAction] || 0,
      waitAudio: cf.waitAudio !== false, easyDays: cf.easyDays || [1, 1, 1, 1, 1, 1, 1] };
  }
  function modelOut(/** @type {string} */ key, /** @type {OSRNotetype} */ m) {
    return { key: key, anki: m.anki || null, name: m.name, cloze: !!m.cloze, css: m.css || "", sortf: m.sortf || 0,
      fields: m.fields.map(function (f, i) { return { name: f, ord: m.fieldOrds ? m.fieldOrds[i] : (m.anki ? i : null) }; }),
      tmpls: m.tmpls.map(function (t, i) { return { name: t.name, q: t.q, a: t.a, ord: m.tmplOrds ? m.tmplOrds[i] : (m.anki ? i : null) }; }) };
  }

  class Sync {
    constructor(/** @type {OSRModule} */ app) {
      this.app = app;
      /** @type {any} */ this.mcp = null;
      this.state = "off";
      this.note = "";
      this.busy = false;
      /** @type {any} */ this.pendCache = null;
      /** @type {OSRWire} */ this.meta = null;
      this.removed = "";
    }


    call(/** @type {string} */ tool, /** @type {Record<string, any>=} */ input) {
      var self = this;
      if (!this.mcp) return Promise.reject({ code: "server_not_connected" });
      return this.mcp.callTool(SERVER, tool, input || {}).then(function (/** @type {OSRWire} */ r) {
        var p = r && (r.payload || r.structuredContent || r);
        if (p && p.error) throw { code: "tool_error", message: p.error };
        // replies can be read-only, like the account's data (store.js)
        return p == null ? p : JSON.parse(JSON.stringify(p));
      }, function (/** @type {Error & {code?: string, result?: OSRWire}} */ e) {
        var msg = e && e.code === "server_not_connected" ? "The Anki connector isn't set up in this Claude app."
          : e && e.code === "cancelled" ? "The request to Anki was declined."
          : e && e.code === "tool_error" ? ((e.result && e.result.structuredContent && e.result.structuredContent.error) || e.message || "Anki couldn't do that.")
          : e && e.code === "server_unavailable" ? "Anki isn't reachable. Open Anki on your Mac and try again."
          : (e && e.message) || "Anki couldn't be reached.";
        self.note = msg;
        throw { code: (e && e.code) || "error", message: msg };
      });
    }

    connect() {
      var self = this;
      return G.claudeUse("mcp").then(function (/** @type {OSRWire} */ m) {
        self.mcp = m;
        if (!m) { self.state = "off"; self.note = "This link only works inside a Claude chat with the Anki connector. Use AnkiWeb, AnkiConnect or a .colpkg file in Settings > Sync instead."; self.app.changed(); return false; }
        return self.call("pull_meta", { decks: (self.app.col.d.settings || {}).syncDecks || [] }).then(function (/** @type {OSRWire} */ meta) {
          self.state = "on"; self.meta = meta; self.note = ""; self.app.changed(); return true;
        }, function (/** @type {Error} */ e) {
          // An older connector setup offers the reviewing tools but not the sync ones.
          if (e && !/reachable|declined/.test(e.message || "")) self.note = "Syncing needs the Anki link's sync tools turned on for this app. In a Claude session on your Mac, ask Claude to declare them (see the add-on's README). Everything you do here is kept until then.";
          self.state = "unreachable"; self.app.changed(); return false;
        });
      });
    }

    // Everything the app changed since it last talked to Anki.
    changes() {
      var col = /** @type {OSRCol} */ (this.app.col), d = col.d, today = K.today();
      function presetRef(/** @type {string | number} */ id) { var cf = d.dconf.find(function (x) { return x.id === id; }); return cf && cf.anki ? cf.anki : id; }
      var decks = d.decks.filter(function (x) { return x.dirty && !x.dyn && !x.example && !(x.id === 1 && !x.anki && x.name === "Default" && !x.confDirty); })
        .map(function (x) { var o = /** @type {Record<string, any>} */ ({ id: x.id, anki: x.anki || null, name: x.name }); if (x.confDirty) o.conf = presetRef(x.conf); if (x.descDirty) o.desc = x.desc || ""; return o; });
      function deckRef(/** @type {OSRDid} */ did) { var dk = col.deck[did]; if (dk && dk.dyn) return 1; return dk && dk.anki ? dk.anki : did; }
      var presets = d.dconf.filter(function (/** @type {OSRPreset} */ cf) { return cf.dirtyLocal; }).map(presetOut);
      var models = Object.keys(d.models).filter(function (k) {
        var m = d.models[k];
        if (m.mdirty) return true;
        // a type of the app's own that a new note needs in Anki
        return !m.anki && !K.NOTETYPES[k] && d.notes.some(function (n) { return n.mid === k && !n.anki; });
      }).map(function (k) { return modelOut(k, d.models[k]); });
      var localRev = /** @type {Record<string, any>} */ ({});
      d.revlog.forEach(function (r) { if (r.local) (localRev[r.cid] = localRev[r.cid] || []).push({ id: r.id, ease: r.ease, ivl: r.ivl, lastIvl: r.lastIvl, time: r.time, type: r.type }); });
      function state(/** @type {OSRCard} */ c) {
        var cf = col.cconf(c), st = /** @type {Record<string, any>} */ ({ type: c.type, queue: c.queue, ivl: c.ivl || 0, reps: c.reps || 0, lapses: c.lapses || 0 });
        if (c.queue === 1 || ((c.queue < 0) && (c.type === 1 || c.type === 3) && c.due > 1e9)) st.dueSecs = c.due;
        else if (c.queue === 2 || c.queue === 3 || (c.queue < 0 && c.type === 2)) st.dueDays = c.due - today;
        var steps = c.type === 3 ? cf.relearnSteps : cf.learnSteps;
        if (c.type === 1 || c.type === 3) st.stepsLeft = Math.max(1, steps.length - (c.left || 0));
        if (c.s) { st.s = c.s; st.d = c.d; }
        return st;
      }
      /** @type {any[]} */ var notesNew = [], /** @type {any[]} */ notesEdit = [], /** @type {any[]} */ cards = [];
      d.notes.forEach(function (n) {
        if (n.example && !n.anki) return; // the example deck stays in the app; it never goes to Anki
        var m = d.models[n.mid] || /** @type {any} */ ({});
        var cs = col.cardsOf[n.id] || [];
        if (!n.anki) {
          notesNew.push({ id: n.id, guid: K.guid(n), kind: m.anki ? null : (K.NOTETYPES[n.mid] ? n.mid : null), modelKey: m.anki || K.NOTETYPES[n.mid] ? null : n.mid, ankiMid: m.anki || null, did: deckRef(cs[0] ? (cs[0].odid || cs[0].did) : 1), f: n.f, tags: n.tags,
            cards: cs.map(function (/** @type {OSRCard} */ c) { return { id: c.id, ord: c.ord, did: deckRef(c.odid || c.did) }; }) });
        } else if (n.fdirty) notesEdit.push({ anki: n.anki, f: n.f.slice(), tags: n.tags.slice(), mod: n.mod, base: n.baseEdit });
        cs.forEach(function (c) {
          if (!c.dirty && !localRev[c.id]) return;
          var e = /** @type {Record<string, any>} */ ({ id: c.id, anki: c.anki || null, flags: c.flags || 0, did: deckRef(c.odid || c.did) });
          e.flagEdited = !!c.flagEdited; e.queueEdited = !!c.queueEdited;
          if (!c.anki) { e.new = true; if (n.anki) { e.nid = n.anki; e.ord = c.ord; } }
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
      var retype = (d.sync.retype || []).map(function (/** @type {OSRWire} */ r) {
        var to = d.models[r.to] || /** @type {any} */ ({}), from = d.models[r.from] || /** @type {any} */ ({});
        return { fromAnki: r.fromAnki || from.anki || null, to: r.to, toAnki: to.anki || null, toKind: K.NOTETYPES[r.to] ? r.to : null, fields: r.fields, tmpls: r.tmpls, notes: r.notes };
      });
      return { presets: presets, models: models, decks: decks, retype: retype, notesNew: notesNew, notesEdit: notesEdit, cards: cards,
        media: (d.sync.mediaPending || []).slice(),
        cardsDelete: (d.sync.deletedCards || []).slice(), modelsDelete: (d.sync.deletedModels || []).slice(),
        notesDelete: (d.sync.deletedNotes || []).slice(), decksDelete: (d.sync.deletedDecks || []).slice() };
    }
    // counted again only once the collection has changed (col.touch) or a sync has run
    pendingCount() {
      var col = /** @type {OSRCol} */ (this.app.col), pc = this.pendCache;
      if (pc && pc.col === col && pc.gen === col.gen && !this.busy) return pc.n;
      var n = this.countPending();
      this.pendCache = this.busy ? null : { col: col, gen: col.gen, n: n };
      return n;
    }
    // The number of changes() would send, without building them: the sidebar
    // asks after every answer, and changes() walks every note and card.
    countPending() {
      var d = this.app.col.d, n = 0, localRev = new Set(), newMid = /** @type {Record<string, any>} */ ({}), example = new Set();
      d.revlog.forEach(function (/** @type {OSRReview} */ r) { if (r.local) localRev.add(r.cid); });
      d.notes.forEach(function (/** @type {OSRNote} */ note) {
        if (note.example) {
          example.add(note.id);
          if (!note.anki) { newMid[note.mid] = 1; return; }
          if (note.fdirty) n++;
          return; // its cards are the example deck's: never counted
        }
        if (!note.anki) { n++; newMid[note.mid] = 1; }
        else if (note.fdirty) n++;
      });
      // Sets, not objects: looking 100,000 long ids up as object keys takes
      // most of a second at iPad speed.
      d.cards.forEach(function (/** @type {OSRCard} */ c) {
        if ((c.dirty || localRev.has(c.id)) && !example.has(c.nid)) n++;
      });
      d.decks.forEach(function (/** @type {OSRWire} */ x) {
        if (x.dirty && !x.dyn && !x.example && !(x.id === 1 && !x.anki && x.name === "Default" && !x.confDirty)) n++;
      });
      d.dconf.forEach(function (/** @type {OSRPreset} */ cf) { if (cf.dirtyLocal) n++; });
      Object.keys(d.models).forEach(function (k) {
        var m = d.models[k];
        if (m.mdirty || (!m.anki && !K.NOTETYPES[k] && newMid[k])) n++;
      });
      var sy = d.sync || {};
      ["retype", "mediaPending", "deletedCards", "deletedModels", "deletedNotes", "deletedDecks"].forEach(function (k) { n += (sy[k] || []).length; });
      return n;
    }
    // ctx is one push's own state: how many structure rounds it has sent and which images it
    // has tried, so a note type or image Anki won't take can't loop the push for ever.
    /** @param {OSRProgress} progress @param {{mediaTried: Record<string, any>, [extra: string]: any}} [ctx] */
    push(progress, ctx) {
      var self = this, col = this.app.col, gen = col.gen;
      ctx = ctx || { rounds: 0, mediaTried: {} };
      function local() { return self.changes(); }
      if (!this.app.jobs || col.d.cards.length < 2000) return this.pushChanges(progress, local(), ctx);
      return this.app.jobs.task("sync", col.d, local).then(function (/** @type {OSRWire} */ all) {
        if (col !== self.app.col) throw Error("Collection changed during sync");
        return self.pushChanges(progress, col.gen === gen ? all : local(), ctx);
      });
    }
    // What a push batch changed is saved before the next one goes, so a reload or crash
    // part-way through doesn't send the same work again or lose Anki's new ids.
    saveProgress() {
      try { if (this.app.save) this.app.save(true); } catch (e) {}
    }
    pushChanges(/** @type {OSRProgress} */ progress, /** @type {OSRWire} */ all, /** @type {{mediaTried: Record<string, any>, [extra: string]: any}} */ ctx) {
      var self = this, col = this.app.col, d = col.d;
      ctx = ctx || { rounds: 0, mediaTried: {} };
      var media = all.media.filter(function (/** @type {string} */ nm) { return !ctx.mediaTried[nm]; });
      if (ctx.rounds < 3 && (all.decks.length || all.presets.length || all.models.length || all.retype.length)) {
        ctx.rounds++;
        // presets, note types and decks first, so every later batch can name
        // them by their Anki ids; then notes that changed type
        var db = { lastPull: d.sync.last || 0, presets: all.presets, models: all.models, decks: all.decks, retype: all.retype,
          notesNew: [], notesEdit: [], cards: [], notesDelete: [], decksDelete: [] };
        if (progress) progress("Sending note types and decks to Anki…");
        return this.call("push", db).then(function (/** @type {OSRWire} */ out) { self.applyPush(db, out); col.touch(); self.saveProgress(); return self.push(progress, ctx); });
      }
      if (media.length) {
        // images made here, a few at a time
        var names = media.slice(0, 8);
        names.forEach(function (/** @type {string} */ nm) { ctx.mediaTried[nm] = 1; });
        if (progress) progress("Sending images to Anki…");
        return Promise.all(names.map(function (/** @type {string} */ nm) { return self.app.mediaData(nm).then(function (/** @type {OSRWire} */ data) { return { name: nm, data: data }; }); })).then(function (files) {
          var mb = { lastPull: d.sync.last || 0, media: files.filter(function (f) { return f.data; }), notesNew: [], notesEdit: [], cards: [], notesDelete: [], decksDelete: [] };
          var send = mb.media.length ? self.call("push", mb) : Promise.resolve({});
          return send.then(function (/** @type {OSRWire} */ out) {
            // Drop only images Anki stored, and ones this device no longer has (they can never
            // go); the rest wait for the next sync.
            var stored = (out && out.media) || {}, gone = /** @type {Record<string, any>} */ ({});
            files.forEach(function (f) { if (!f.data || Object.prototype.hasOwnProperty.call(stored, f.name)) gone[f.name] = 1; });
            d.sync.mediaPending = (d.sync.mediaPending || []).filter(function (/** @type {string} */ x) { return !gone[x]; });
            col.dirty.meta = true;
            col.touch(); self.saveProgress(); return self.push(progress, ctx);
          });
        });
      }
      var total = all.notesNew.length + all.notesEdit.length + all.cards.length + all.decks.length + all.notesDelete.length + all.decksDelete.length + all.cardsDelete.length + all.modelsDelete.length;
      if (!total) return Promise.resolve({ pushed: 0, conflicts: [] });
      // batches: new notes travel with their cards
      /** @type {any[]} */ var batches = [], /** @type {any} */ cur = null, n = 0;
      function fresh() { cur = { lastPull: d.sync.last || 0, decks: [], notesNew: [], notesEdit: [], cards: [], notesDelete: [], decksDelete: [], cardsDelete: [] }; batches.push(cur); n = 0; }
      fresh();
      cur.decks = all.decks; cur.notesDelete = all.notesDelete; cur.decksDelete = all.decksDelete; cur.cardsDelete = all.cardsDelete; cur.modelsDelete = all.modelsDelete;
      var newCardIds = /** @type {Record<string, any>} */ ({});
      all.notesNew.forEach(function (/** @type {OSRWire} */ nn) {
        if (n > 250) fresh();
        cur.notesNew.push(nn); n++;
        nn.cards.forEach(function (/** @type {OSRCard} */ c) { newCardIds[c.id] = cur; });
      });
      all.cards.forEach(function (/** @type {OSRWire} */ c) {
        var b = newCardIds[c.id];
        if (b) { b.cards.push(c); return; }
        if (n > 250) fresh();
        cur.cards.push(c); n++;
      });
      all.notesEdit.forEach(function (/** @type {Event} */ e) { if (n > 250) fresh(); cur.notesEdit.push(e); n++; });
      var result = { pushed: 0, conflicts: [], reviews: 0 };
      var chain = Promise.resolve(), i = 0;
      batches.forEach(function (b) {
        chain = chain.then(function () {
          if (progress) progress("Sending to Anki… " + Math.round(++i / batches.length * 100) + "%");
          return self.call("push", b).then(function (/** @type {OSRWire} */ out) { self.applyPush(b, out); col.touch(); self.saveProgress(); result.pushed += b.cards.length + b.notesNew.length + b.notesEdit.length; result.reviews += out.reviews || 0; result.conflicts = result.conflicts.concat(out.conflicts || []); });
        });
      });
      return chain.then(function () {
        d.sync.conflicts = result.conflicts;
        col.touch(); return result;
      });
    }
    applyPush(/** @type {OSRWire} */ b, /** @type {OSRWire} */ out) {
      var col = /** @type {OSRCol} */ (this.app.col), d = col.d;
      (b.presets || []).forEach(function (/** @type {OSRWire} */ p) {
        var cf = d.dconf.find(function (x) { return x.id === p.id; }); if (!cf) return;
        var aid = (out.presets || {})[String(p.id)]; delete cf.dirtyLocal;
        if (aid && String(cf.id).charAt(0) !== "a") {
          var newId = "a" + aid, oldId = cf.id;
          cf.id = newId; cf.anki = aid;
          d.decks.forEach(function (dk) { if (dk.conf === oldId) dk.conf = newId; });
        } else if (aid) cf.anki = aid;
      });
      (b.models || []).forEach(function (/** @type {OSRWire} */ mo) {
        var m = d.models[mo.key]; if (!m) return;
        var aid = (out.models || {})[mo.key]; delete m.mdirty;
        if (!aid) return;
        m.anki = aid; m.fieldOrds = m.fields.map(function (_, i) { return i; }); m.tmplOrds = m.tmpls.map(function (_, i) { return i; });
        if (mo.key !== "a" + aid) {
          // the app's own type is now Anki's: one key for both
          var nk = "a" + aid; d.models[nk] = m; delete d.models[mo.key];
          d.notes.forEach(function (n) { if (n.mid === mo.key) { n.mid = nk; col.dirty.notes[n.k || 0] = 1; } });
          (d.sync.retype || []).forEach(function (/** @type {OSRWire} */ r) { if (r.to === mo.key) r.to = nk; if (r.from === mo.key) r.from = nk; });
        }
      });
      if (b.retype && b.retype.length) d.sync.retype = [];
      (b.decks || []).forEach(function (/** @type {OSRWire} */ x) { var dk = col.deck[x.id]; if (dk) { delete dk.confDirty; delete dk.descDirty; } });
      (b.decks || []).forEach(function (/** @type {OSRWire} */ x) { var dk = col.deck[x.id]; if (dk) { dk.anki = out.decks[String(x.id)] || dk.anki; delete dk.dirty; } });
      b.notesNew.forEach(function (/** @type {OSRWire} */ nn) {
        var r = out.notes[String(nn.id)], note = col.note[nn.id]; if (!r || !note) return;
        note.anki = r.nid; delete note.dirty; delete note.fdirty;
        (col.cardsOf[note.id] || []).forEach(function (c) { var a = r.cards[String(c.id)]; if (a) c.anki = a; });
        col.dirty.notes[note.k || 0] = 1;
      });
      // what Anki couldn't find stays waiting: it isn't marked as sent
      var missing = /** @type {Record<string, any>} */ ({}); (out.missing || []).forEach(function (/** @type {OSRWire} */ x) { missing[String(x)] = 1; });
      if (b.notesEdit.length) {
        var byRemote = new Map(col.d.notes.map(function (n) { return [n.anki, n]; }));
        b.notesEdit.forEach(function (/** @type {OSRWire} */ e) {
          var note = byRemote.get(e.anki);
          if (!note || missing[String(e.anki)]) return;
          // An edit made while this batch was in flight belongs to the next batch.
          if (JSON.stringify([note.f, note.tags]) !== JSON.stringify([e.f, e.tags])) {
            note.baseEdit = { fields: e.f, tags: e.tags };
            return;
          }
          delete note.baseEdit; delete note.fdirty; delete note.dirty;
          col.dirty.notes[note.k || 0] = 1;
        });
      }
      // Only what this batch carried is marked as sent: the reviews it listed
      // (not ones made while it was on its way), and a card's other changes
      // unless the sender could only send part of them (keepDirty).
      var sentRev = /** @type {Record<string, any>} */ ({});
      var newIds = out.cardIds || {};
      b.cards.forEach(function (/** @type {OSRCard} */ c) {
        if (missing[String(c.id)] || (c.anki && missing[String(c.anki)])) return;
        (c.reviews || []).forEach(function (/** @type {OSRWire} */ r) { sentRev[r.id + ":" + c.id] = 1; });
        var card = col.card[c.id]; if (!card) return;
        if (!card.anki && newIds[String(c.id)]) card.anki = newIds[String(c.id)];
        if (c.keepDirty) {
          // its reviews are in Anki but its schedule isn't: send the whole state next time
          if (c.reviews && c.reviews.length) card.manual = 1;
          return;
        }
        if (card.flagEdited && (card.flags || 0) !== c.flags) return;
        if (card.queueEdited && (!c.state || c.state.queue !== card.queue)) return;
        delete card.flagEdited; delete card.queueEdited;
        delete card.dirty; delete card.forgot; delete card.manual; delete card.wasSuspended;
        var n = col.note[card.nid]; if (n) { if (!n.fdirty) delete n.dirty; col.dirty.notes[n.k || 0] = 1; }
      });
      col.d.revlog.forEach(function (r) { if (r.local && sentRev[r.id + ":" + r.cid]) { delete r.local; if (out.reviewIds) r.id = out.reviewIds[r.cid + ":" + r.id] || r.id; var card = col.card[r.cid]; if (card && card.anki && card.anki !== r.cid) r.cid0 = r.cid; } });
      // deletions and images: drop just the ones sent
      function sent(/** @type {any[]} */ list) { var m = /** @type {Record<string, any>} */ ({}); (list || []).forEach(function (/** @type {OSRWire} */ x) { m[typeof x === "object" && x ? x.name : x] = 1; }); return m; }
      [["notesDelete", "deletedNotes"], ["decksDelete", "deletedDecks"], ["cardsDelete", "deletedCards"], ["modelsDelete", "deletedModels"], ["media", "mediaPending"]].forEach(function (p) {
        var gone = sent(b[p[0]]); if (!(b[p[0]] || []).length || !d.sync[p[1]]) return;
        d.sync[p[1]] = d.sync[p[1]].filter(function (/** @type {OSRWire} */ x) { return !gone[x]; });
      });
      col.dirty.revlog = true; col.dirty.allMonths = true; col.dirty.meta = true;
    }

    // Bring Anki's state in: decks, presets, note types, notes and cards, history.
    pull(/** @type {OSRProgress} */ progress) {
      var self = this, col = this.app.col, d = col.d, started = Math.floor(Date.now() / 1000) - 5;
      var decks = (d.settings || {}).syncDecks || [];
      return this.call("pull_meta", { decks: decks }).then(function (/** @type {OSRWire} */ meta) {
        self.meta = meta;
        // "changed since" is compared with Anki's mod times, so take it from Anki's clock
        if (meta && +meta.now > 0) started = Math.floor(+meta.now) - 5;
        var t = K.today(), byAnki = /** @type {Record<string, any>} */ ({});
        d.decks.forEach(function (/** @type {OSRDeck} */ dk) { if (dk.anki) byAnki[dk.anki] = dk; });
        meta.decks.forEach(function (/** @type {OSRWire} */ ad) {
          if (ad.dyn) return;
          var dk = byAnki[ad.id] || col.deckByName[ad.name.toLowerCase()];
          if (!dk) { dk = { id: ad.id, name: ad.name, conf: ad.conf }; d.decks.push(dk); }
          if (!dk.dirty) dk.name = ad.name;
          dk.anki = ad.id;
          if (!dk.confDirty) dk.conf = "a" + ad.conf;
          if (!dk.descDirty && ad.desc != null) dk.desc = ad.desc;
          if (ad.collapsed) (d.conf.collapsed = d.conf.collapsed || {})[dk.id] = 1;
        });
        // drop decks deleted in Anki (only ones that came from Anki and hold no unsynced work)
        var live = /** @type {Record<string, any>} */ ({}); meta.decks.forEach(function (/** @type {OSRWire} */ x) { live[x.id] = 1; });
        d.decks = d.decks.filter(function (/** @type {OSRDeck} */ dk) { return !dk.anki || live[dk.anki] || dk.dirty; });
        meta.configs.forEach(function (/** @type {OSRWire} */ c) {
          var id = "a" + c.id, ex = d.dconf.find(function (/** @type {OSRWire} */ x) { return x.id === id; });
          if (ex && ex.dirtyLocal) return; // the app's edits go to Anki on the next push
          var v = /** @type {Record<string, any>} */ ({ id: id, anki: c.id, name: c.name, newPerDay: c.newPerDay, revPerDay: c.revPerDay, learnSteps: c.learnSteps,
            relearnSteps: c.relearnSteps, retention: c.retention, maxIvl: c.maxIvl, leechFails: c.leechFails, leechAction: c.leechAction,
            buryNew: c.buryNew, buryRev: c.buryRev, newOrder: "due", w: c.w });
          if (c.newGather != null) {
            Object.assign(v, { newGather: GATHER[c.newGather] || "deck", newSort: NSORT[c.newSort] || "template", reviewSort: RSORT[c.reviewSort] || "day",
              newMix: MIX[c.newMix] || "mix", interdayMix: MIX[c.interdayMix] || "mix", buryInterday: !!c.buryInterday,
              autoplay: c.autoplay !== false, replayQ: c.replayQ !== false, showTimer: !!c.showTimer, maxAnswerSecs: c.maxAnswerSecs || 60,
              secsQ: c.secsQ || 0, secsA: c.secsA || 0, questionAction: QACT[c.questionAction] || "answer", answerAction: AACT[c.answerAction] || "bury",
              waitAudio: c.waitAudio !== false, easyDays: c.easyDays && c.easyDays.length === 7 ? c.easyDays : [1, 1, 1, 1, 1, 1, 1] });
          } else if (c.newOrder === "random") v.newGather = "randomCards";
          if (ex) Object.assign(ex, v); else { d.dconf.push(Object.assign(JSON.parse(JSON.stringify(K.DEFAULT_CONF)), v)); }
        });
        meta.models.forEach(function (/** @type {OSRWire} */ m) {
          var key = "a" + m.id, ex = d.models[key];
          if (ex && ex.mdirty) return; // edited here: the next push sends it
          d.models[key] = { anki: m.id, name: m.name, cloze: m.cloze, fields: m.fields, tmpls: m.tmpls, css: m.css, sortf: m.sortf || 0,
            io: /image-occlusion/.test((m.tmpls[0] || {}).q || ""), fieldOrds: m.fields.map(function (/** @type {OSRWire} */ _, /** @type {number} */ i) { return i; }), tmplOrds: m.tmpls.map(function (/** @type {OSRWire} */ _, /** @type {number} */ i) { return i; }) };
        });
        // note types deleted in Anki (with no unsent notes here)
        var liveM = /** @type {Record<string, any>} */ ({}); meta.models.forEach(function (/** @type {OSRWire} */ m) { liveM["a" + m.id] = 1; });
        Object.keys(d.models).forEach(function (k) {
          if (k.charAt(0) === "a" && !liveM[k] && !d.models[k].mdirty && !d.notes.some(function (/** @type {OSRNote} */ n) { return n.mid === k; })) delete d.models[k];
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
    }
    // Most of the collection gone from Anki at once can be a new Anki profile or an emptied
    // account rather than a clear-out, so there is a backup to go back to before it goes here.
    /** @param {any[]} gone the notes about to be removed @returns {Promise<void>} */
    beforeRemoving(gone) {
      var self = this, synced = this.app.col.d.notes.filter(function (/** @type {any} */ n) { return n.anki; }).length;
      if (gone.length < 20 || gone.length * 2 <= synced) return Promise.resolve();
      var count = gone.length.toLocaleString();
      return G.OSRStore.backup("Before a sync removed " + count + " notes").then(function (/** @type {boolean} */ kept) {
        if (!kept) throw new Error("Anki no longer has " + count + " of the notes here, and a backup couldn't be made, so none were removed. Check which profile is open in Anki.");
        self.removed = count + " notes that Anki no longer has were removed. To get them back, go to Settings \u203a Data & backup";
      });
    }
    pullNotes(/** @type {OSRWire} */ meta, /** @type {OSRProgress} */ progress) {
      var self = this, col = this.app.col, d = col.d, since = d.sync.last || 0, t = K.today();
      var decks = (d.settings || {}).syncDecks || [], got = 0;
      var byAnkiNote = /** @type {Record<string, any>} */ ({}), byAnkiCard = /** @type {Record<string, any>} */ ({});
      d.notes.forEach(function (/** @type {OSRNote} */ n) { if (n.anki) byAnkiNote[n.anki] = n; });
      d.cards.forEach(function (/** @type {OSRCard} */ c) { if (c.anki) byAnkiCard[c.anki] = c; });
      var deckByAnki = /** @type {Record<string, any>} */ ({}); d.decks.forEach(function (/** @type {OSRDeck} */ dk) { if (dk.anki) deckByAnki[dk.anki] = dk.id; });
      var fill = d.conf.fillChunk || 0, inFill = d.notes.filter(function (/** @type {OSRNote} */ n) { return (n.k || 0) === fill; }).length;
      /** @param {any=} after */ function page(/** @type {number} */ offset, after) {
        var args = /** @type {Record<string, any>} */ ({ decks: decks, since: since, offset: offset, limit: 400 });
        if (after) args.after = after;
        return self.call("pull_notes", args).then(function (/** @type {OSRWire} */ r) {
          r.notes.forEach(function (/** @type {OSRWire} */ an) {
            var note = byAnkiNote[an.id];
            if (!note) {
              if (inFill >= 300) { fill++; inFill = 0; }
              note = { id: an.id, anki: an.id, mid: "a" + an.mid, f: an.f, tags: an.tags, mod: an.mod, k: fill };
              if (an.guid) note.guid = an.guid;
              inFill++; d.notes.push(note); byAnkiNote[an.id] = note;
            } else if (!note.fdirty && !note.dirty) { note.f = an.f; note.tags = an.tags; note.mod = an.mod; note.mid = "a" + an.mid; }
            if (an.guid) note.guid = an.guid;
            col.dirty.notes[note.k || 0] = 1;
            an.cards.forEach(function (/** @type {OSRWire} */ ac) {
              var c = byAnkiCard[ac.id];
              if (!c) { c = { id: ac.id, anki: ac.id, nid: note.id }; d.cards.push(c); byAnkiCard[ac.id] = c; }
              else if (c.dirty) return; // unsynced work here wins; the next push sends it
              var cf = col.confFor(deckByAnki[ac.did] || ac.did), home = deckByAnki[ac.did] || ac.did;
              // a card in one of the app's filtered decks stays there; its home deck follows Anki
              if (c.odid && (col.deck[c.did] || {}).dyn) c.odid = home; else c.did = home;
              c.ord = ac.ord; c.type = ac.type; c.queue = ac.queue;
              c.ivl = ac.ivl; c.reps = ac.reps; c.lapses = ac.lapses; c.flags = ac.flags; c.mod = ac.mod;
              if ("dueDays" in ac) c.due = t + ac.dueDays; else if ("dueSecs" in ac) c.due = ac.dueSecs; else { c.due = ac.pos; d.conf.nextPos = Math.max(d.conf.nextPos || 1, ac.pos + 1); }
              var steps = c.type === 3 ? cf.relearnSteps : cf.learnSteps;
              c.left = (c.type === 1 || c.type === 3) ? Math.max(0, Math.min(steps.length - 1, steps.length - (ac.left || steps.length))) : 0;
              c.s = ac.s || null; c.d = ac.d || null; c.lastReview = ac.lastReview || null;
              if (c.queue === -2 || c.queue === -3) c.buriedDay = t;
              if (ac.factor) c.factor = ac.factor;
            });
          });
          got += r.notes.length;
          if (progress) progress("Getting your cards from Anki… " + got.toLocaleString());
          // Reindex once after the final page, avoiding quadratic work.
          // by note id when Anki offers it (older add-ons: by offset)
          return r.after != null ? page(0, r.after) : r.next != null ? page(r.next) : null;
        });
      }
      return page(0).then(function () {
        col.reindex();
        // Absence of a live-ID snapshot never authorizes deleting the local collection.
        if (!Array.isArray(meta.noteIds)) return;
        // notes deleted in Anki
        var live = /** @type {Record<string, any>} */ ({}); (meta.noteIds || []).forEach(function (/** @type {OSRWire} */ id) { live[id] = 1; });
        var syncAll = !decks.length;
        var gone = d.notes.filter(function (/** @type {OSRNote} */ n) {
          if (!n.anki || live[n.anki] || n.dirty || n.fdirty) return false;
          var cs = col.cardsOf[n.id] || [];
          if (cs.some(function (/** @type {OSRCard} */ c) { return c.dirty; })) return false;
          if (syncAll) return true;
          return cs.some(function (/** @type {OSRCard} */ c) { var dk = col.deck[c.did]; return dk && dk.anki && decks.some(function (/** @type {OSRWire} */ x) { return col.subtreeIds(x)[c.did]; }); });
        });
        return self.beforeRemoving(gone).then(remove);
        function remove() {
          var ids = /** @type {Record<string, any>} */ ({});
          gone.forEach(function (/** @type {OSRNote} */ n) { ids[n.anki] = 1; col.deleteNote(n.id, true); });
          col.d.sync.deletedNotes = (col.d.sync.deletedNotes || []).filter(function (/** @type {number} */ id) { return !ids[id]; });
          col.reindex();
        }
      });
    }
    pullRevlog(/** @type {OSRProgress} */ progress) {
      var self = this, col = this.app.col, d = col.d;
      var days = d.sync.last ? Math.min(365, Math.ceil((Date.now() / 1000 - d.sync.last) / 86400) + 2) : 365;
      var have = new Set(), aliases = new Map(), grew = /** @type {Record<string, any>} */ ({});
      d.cards.forEach(function (/** @type {OSRCard} */ card) { if (card.anki) aliases.set(card.anki, card.id); });
      function key(/** @type {number} */ id, /** @type {number} */ cid) { return id + ":" + (aliases.get(cid) || cid); }
      d.revlog.forEach(function (/** @type {OSRReview} */ r) { have.add(key(r.id, r.cid)); });
      function page(/** @type {number} */ offset) {
        return self.call("pull_revlog", { days: days, offset: offset }).then(function (/** @type {OSRWire} */ r) {
          r.revlog.forEach(function (/** @type {OSRWire} */ a) {
            var event = key(a[0], a[1]);
            if (have.has(event)) return;
            have.add(event);
            var cid = aliases.get(a[1]) || a[1], row = { id: a[0], cid: cid, ease: a[2], ivl: a[3], lastIvl: a[4], time: a[5], type: a[6] };
            d.revlog.push(row); (col.revByCard[cid] = col.revByCard[cid] || []).push(row);
            grew[cid] = 1;
          });
          if (progress) progress("Getting your review history…");
          return r.next != null ? page(r.next) : null;
        });
      }
      return page(0).then(function () {
        d.revlog.sort(function (/** @type {OSRReview} */ a, /** @type {OSRReview} */ b) { return a.id - b.id || a.cid - b.cid; }); col.dirty.revlog = true; col.dirty.allMonths = true;
        // Another device's reviews arrived: memory from the merged log (same
        // reviews, same state, in any order).
        if (col.replayCards) col.replayCards(Object.keys(grew));
      });
    }

    run(/** @type {{progress?: OSRProgress, [extra: string]: any}} */ opts) {
      var self = this;
      opts = opts || {};
      if (this.busy) return Promise.resolve(null);
      if (this.state !== "on") return this.connect().then(function (/** @type {boolean} */ ok) { return ok ? self.run(opts) : Promise.reject({ message: self.note }); });
      this.busy = true; this.app.changed();
      var report = /** @type {Record<string, any>} */ ({}), col = this.app.col;
      // The example deck stays in the app; it never goes to Anki.
      col.d.notes.filter(function (/** @type {OSRNote} */ n) { return n.example; }).forEach(function (/** @type {OSRNote} */ n) { col.deleteNote(n.id, true); report.droppedExample = true; });
      col.d.decks.filter(function (/** @type {OSRDeck} */ x) { return x.example; }).forEach(function (/** @type {OSRDeck} */ x) {
        if (!col.d.cards.some(function (/** @type {OSRCard} */ c) { return col.subtreeIds(x.id)[c.did]; })) col.deleteDeck(x.id); else delete x.example;
      });
      delete col.d.sample;
      return this.push(opts.progress).then(function (/** @type {OSRWire} */ r) { report.push = r; return self.pull(opts.progress); })
        .then(function () {
          if (opts.ankiweb) return self.call("sync", {}).then(function (/** @type {OSRWire} */ s) { report.ankiweb = s && s.status; }, function () { report.ankiweb = "AnkiWeb sync didn't start."; });
        })
        .then(function () { self.busy = false; self.pendCache = null; self.app.changed(); return report; },
          function (/** @type {Event} */ e) { self.busy = false; self.pendCache = null; self.app.changed(); throw e; });
    }
    media(/** @type {string} */ name) { return this.call("media", { name: name }); }
  }

  K.installSync = installSync;
  G.OSRSync = Sync;
})(window);
