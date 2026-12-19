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
    var col = app.col, days = opts.days || 30, since = Date.now() - days * DAY, t = K.today(), dids = opts.dids || null;
    var hid = col.hiddenDeckIds ? col.hiddenDeckIds() : {}, by = {};
    function rec(cid) { return by[cid] || (by[cid] = { cid: cid, n: 0, last: 0, gaps: [], tutorG: 0 }); }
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
    var out = [];
    Object.keys(by).forEach(function (k) {
      var m = by[k], c = col.card[m.cid];
      if (!c || c.queue < 0 || (dids && !dids[c.odid || c.did])) return;
      if (!dids && hid[c.odid || c.did]) return;
      if (K.isBuried && K.isBuried(c, t)) return;
      var revs = col.revByCard[c.id] || [], passDays = {}, passedToday = false;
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
  app.mistakesSession = function (did, opts) {
    opts = opts || {};
    var col = app.col, dk = did && col.deck[did];
    var list = app.mistakes({ days: opts.days, dids: dk ? col.subtreeIds(did) : null }).filter(function (m) { return !m.passedToday; });
    if (!list.length) { app.toast(dk ? "No mistakes to fix in “" + dk.name.split("::").pop() + "”." : "No mistakes to fix. Nice work."); return false; }
    list = list.slice(0, opts.max || 60);
    var home = dk ? did : (col.deck[col.d.conf.curDeck] ? col.d.conf.curDeck : list[0].did), info = {};
    list.forEach(function (m) { info[m.cid] = { n: m.n, gaps: m.gaps, last: m.last, confident:m.confident }; });
    app.review = { did: home, total: list.length, card: null, state: "question", custom: list.map(function (m) { return m.cid; }), seen: {}, mistakes: info };
    app.go("review", { name: "Mistakes" + (dk ? " · " + dk.name.split("::").pop() : ""), counts: col.counts(home) });
    return true;
  };

  // What the tutor hears about a card in a Mistakes session.
  app.mistakeBrief = function (card) {
    var r = app.review, m = r && r.mistakes && r.mistakes[card.id];
    if (!m) return "";
    var when = Math.max(0, Math.round((Date.now() - m.last) / DAY));
    return (m.confident ? "This was a confident error. After recall give a detailed correction with an example. " : "") + "WHY THIS CARD IS HERE\nThis is a Mistakes session: it re-tests only cards the student got wrong recently. They missed this card " +
      (m.n === 1 ? "once" : m.n + " times") + " in the last few weeks (most recently " + (when === 0 ? "today" : when === 1 ? "yesterday" : when + " days ago") + ").\n" +
      (m.gaps.length ? "What went wrong before, as the tutor noted it:\n" + m.gaps.map(function (g) { return "- " + g; }).join("\n") + "\n" : "") +
      "Aim your first question straight at that misconception (or, with no note, at the part of the answer people most often get wrong), without giving the answer away. Once they get it right, check it holds from a second angle before you finish. Grade on today's answer only.\n";
  };
})(typeof window !== "undefined" ? window : globalThis);
