/* Socratic Review — mistakes: the cards you got wrong lately, and a
   session that re-quizzes only those, with the tutor told what went wrong
   last time. Runs in the app (host) window, after app.js. */
(function (G) {
  "use strict";
  var app = G.OSR; if (!app) return;
  var K = app.K, DAY = 864e5;

  // A mistake is an Again on a card you had already learned (a review,
  // relearn or filtered answer), or a tutored card graded Again or Hard.
  // A card is fixed once you have passed it on two different days after the
  // day of its last mistake (same-day relearning steps don't count, nor the
  // rating pressed right after a tutored Hard). Cards you already passed today wait for another day, so a
  // second Mistakes session doesn't ask the same cards again.
  //   opts.days: how far back to look (default 30)
  //   opts.dids: only cards in these decks ({did: 1}); null for all
  // Hidden cards (suspended or buried) never count. Hidden decks are left out
  // too, unless you asked for one by name (opts.dids inside it).
  app.mistakes = function (opts) {
    opts = opts || {};
    var col = /** @type {OSRCol} */ (app.col), days = opts.days || 30, since = Date.now() - days * DAY, t = K.today(), dids = opts.dids || null;
    var hid = col.hiddenDeckIds ? col.hiddenDeckIds() : {}, by = /** @type {Record<string, any>} */ ({});
    function rec(/** @type {number} */ cid) { return by[cid] || (by[cid] = { cid: cid, n: 0, last: 0, gaps: [], tutorG: 0 }); }
    for (var i = col.d.revlog.length - 1; i >= 0; i--) {
      var r = col.d.revlog[i];
      if (r.id < since) break;
      if (r.ease !== 1 || (r.type === 0 && r.confidence !== "Sure") || r.type > 3) continue;
      var m = rec(r.cid); if (!m.n) m.confident = r.confidence === "Sure"; m.n++; if (r.id > m.last) m.last = r.id;  // the newest mistake decides "confident"
    }
    (col.d.tutorLog || []).forEach(function (x) {
      if (x.t < since || !(x.g === 1 || x.g === 2)) return;
      var m = rec(x.cid);
      // a tutored Again usually has its own revlog Again a moment later: count it once
      if (!(x.g === 1 && m.last && Math.abs(m.last - x.t) < 15 * 60000)) m.n++;
      if (x.t > m.last) m.last = x.t;
      m.tutorG = x.g; m.tutorAt = x.t;
      if (x.m && m.gaps.indexOf(x.m) < 0) m.gaps.push(x.m);
    });
    /** @type {any[]} */ var out = [];
    Object.keys(by).forEach(function (k) {
      var m = by[k], c = col.card[m.cid];
      if (!c || c.queue < 0 || (dids && !dids[c.odid || c.did])) return;
      if (!dids && hid[c.odid || c.did]) return;
      if (K.isBuried && K.isBuried(c, t)) return;
      var revs = col.revByCard[c.id] || [], passDays = /** @type {Record<string, any>} */ ({}), passedToday = false;
      var mDay = K.dayKey(m.last), skipTo = m.tutorG === 2 && m.tutorAt === m.last ? m.last + 15 * 60000 : 0;
      revs.forEach(function (r) {
        if (r.id <= m.last || r.ease < 2 || r.id < skipTo) return;
        var dk = K.dayKey(r.id); if (dk === t) passedToday = true; if (dk > mDay) passDays[dk] = 1;
      });
      if (Object.keys(passDays).length >= 2) return;
      if (Object.keys(passDays).length) m.confident = false;  // passed on a later day: no longer a confident error
      m.did = c.odid || c.did; m.passedToday = passedToday; m.gaps = m.gaps.slice(-3);
      out.push(m);
    });
    // most-missed first, then the most recent
    out.sort(function (a, b) { return (Number(!!b.confident) - Number(!!a.confident)) || (b.n - a.n) || (b.last - a.last); });
    return out;
  };

  // Start a Mistakes session for a deck (and its subdecks) or, with no deck,
  // the whole collection. Returns false when there's nothing to fix.
  app.mistakesSession = function (/** @type {OSRDid} */ did, opts) {
    opts = opts || {};
    var col = /** @type {OSRCol} */ (app.col), dk = did && col.deck[did];
    var only = opts.cids ? {} : null;
    if (only) opts.cids.forEach(function (id) { only[id] = 1; });
    var list = app.mistakes({ days: opts.days, dids: opts.dids || (dk ? col.subtreeIds(did) : null) }).filter(function (m) {
      return !m.passedToday && (!opts.confidentOnly || m.confident) && (!only || only[m.cid]);
    });
    if (!list.length) {
      app.toast(opts.confidentOnly ? "No overconfident misses to drill right now." : dk ? "No mistakes to fix in “" + dk.name.split("::").pop() + "”." : "No mistakes to fix. Nice work.");
      return false;
    }
    list = list.slice(0, opts.max || 60);
    var home = dk ? did : (col.deck[col.d.conf.curDeck] ? col.d.conf.curDeck : list[0].did), info = /** @type {Record<string, any>} */ ({});
    list.forEach(function (m) { info[m.cid] = { n: m.n, gaps: m.gaps, last: m.last, confident:m.confident }; });
    app.review = { did: home, total: list.length, card: null, state: "question", custom: list.map(function (m) { return m.cid; }), seen: {}, mistakes: info };
    app.go("review", { name: (opts.title || (opts.confidentOnly ? "Overconfident misses" : "Mistakes")) + (dk ? " · " + dk.name.split("::").pop() : ""), counts: col.counts(home) });
    return true;
  };

  // ---------------------------------------------------------- Mistake Notebook
  // Your own note on why you got a card wrong ("I mixed up X and Y"), kept in
  // col.d.mistakeNotes[cid] = { t, text }. The tutor hears it in a Mistakes session.
  app.mistakeNote = function (/** @type {number} */ cid, /** @type {string} */ text) {
    var notes = app.col.d.mistakeNotes || (app.col.d.mistakeNotes = {});
    if (arguments.length < 2) return notes[cid] || null;
    text = String(text || "").trim().slice(0, 2000);
    if (text) notes[cid] = { t: Date.now(), text: text }; else delete notes[cid];
    app.col.touch();
    return notes[cid] || null;
  };

  // Recurring misconceptions across decks: the words that keep turning up in
  // the cards you miss and in what the tutor said went wrong, wherever the cards
  // live. A concept needs 2+ missed cards; ones that span decks rank first.
  //   returns [{ label, cids, dids, n, decks }]
  var STOP = /^(the|and|for|with|that|this|from|what|which|when|where|why|how|are|was|were|does|did|has|have|had|not|but|its|their|they|them|than|then|into|onto|about|between|answer|student|card|said|wrong|missed|forgot|left|out|correct|right|part|explain|explained|define|describe|give|name|state|one|two|three|more|less|also|only|some|any|each|other|such)$/;
  function stems(/** @type {string} */ text) {
    var out = /** @type {Record<string, any>} */ ({});
    (String(text || "").toLowerCase().match(/[\p{L}][\p{L}\p{N}-]{3,}/gu) || []).forEach(function (word) {
      if (STOP.test(word)) return;
      var st = word.length > 5 ? word.replace(/(ations?|ing|ed|ies|es|s)$/, function (m) { return m === "ies" ? "y" : ""; }) : word;
      out[st] = out[st] || word;  // shown as the word first met, keyed by its stem
    });
    return out;
  }
  app.mistakeConcepts = function (list, max) {
    var col = /** @type {OSRCol} */ (app.col), by = /** @type {Record<string, any>} */ ({});
    (list || app.mistakes({ days: 90 })).forEach(function (m) {
      var c = col.card[m.cid]; if (!c) return;
      var note = col.note[c.nid], mine = app.mistakeNote(m.cid);
      var text = K.stripHtml((note.f[0] || "") + " " + (note.f[1] || "")) + " " + m.gaps.join(" ") + " " + (mine ? mine.text : "") + " " + (note.tags || []).join(" ");
      var did = c.odid || c.did, seen = stems(text);
      Object.keys(seen).forEach(function (st) {
        var g = by[st] || (by[st] = { label: seen[st], cids: [], dids: {}, gap: 0 });
        g.cids.push(m.cid); g.dids[did] = 1;
        if (m.gaps.join(" ").toLowerCase().indexOf(st) >= 0) g.gap++;
      });
    });
    var groups = Object.keys(by).map(function (k) { var g = by[k]; g.n = g.cids.length; g.decks = Object.keys(g.dids).length; return g; })
      .filter(function (g) { return g.n >= 2; });
    // a word in every card is no concept; prefer words the tutor named and words that span decks
    var total = (list || []).length || 1;
    groups = groups.filter(function (g) { return g.n < Math.max(3, total * 0.6); });
    groups.sort(function (a, b) { return Number(b.decks > 1) - Number(a.decks > 1) || (b.gap - a.gap) || (b.n - a.n) || a.label.localeCompare(b.label); });
    var used = /** @type {Record<string, any>} */ ({}), /** @type {any[]} */ out = [];
    groups.forEach(function (g) {
      if (out.length >= (max || 8)) return;
      var key = g.cids.slice().sort().join(",");
      if (used[key]) return;  // the same cards under another word
      used[key] = 1;
      out.push({ label: g.label, cids: g.cids, dids: Object.keys(g.dids).map(Number), n: g.n, decks: g.decks });
    });
    return out;
  };

  // What the tutor hears about a card in a Mistakes session.
  app.mistakeBrief = function (/** @type {OSRCard} */ card) {
    var r = app.review, m = r && r.mistakes && r.mistakes[card.id];
    if (!m) return "";
    var when = Math.max(0, Math.round((Date.now() - m.last) / DAY));
    return (m.confident ? "This was a confident error. After recall give a detailed correction with an example. " : "") + "WHY THIS CARD IS HERE\nThis is a Mistakes session: it re-tests only cards the student got wrong recently. They missed this card " +
      (m.n === 1 ? "once" : m.n + " times") + " in the last few weeks (most recently " + (when === 0 ? "today" : when === 1 ? "yesterday" : when + " days ago") + ").\n" +
      (m.gaps.length ? "What went wrong before, as the tutor noted it:\n" + m.gaps.map(function (g) { return "- " + g; }).join("\n") + "\n" : "") +
      (app.mistakeNote(card.id) ? "The student's own reflection on this mistake: " + app.mistakeNote(card.id).text.slice(0, 400) + "\n" : "") +
      "Aim your first question straight at that misconception (or, with no note, at the part of the answer people most often get wrong), without giving the answer away. Once they get it right, check it holds from a second angle before you finish. Grade on today's answer only.\n";
  };
})(typeof window !== "undefined" ? window : globalThis);
