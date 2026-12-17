// Injected by the Socrates Mac app into the Socratic Review page.
// Saves a lasting record of study activity to the Mac (through the app, into
// ~/Documents/Socrates Study Data):
//   study-log.jsonl      one line per card answered in this app: what was asked,
//                        the rating, right or wrong, and the tutor's verdict
//   tutor-log.jsonl      every question sent to the AI tutor and its reply
//   review-history.csv   the full review history (including reviews synced from
//                        Anki), rewritten on each save
//   backup-latest.json   a full backup in the app's own format ("Restore a backup")
//   backups/DATE.json    one backup per day
// It only reads the page's data; it never changes it.
(function () {
  "use strict";
  if (window.top !== window || window.__socratesRecorder) return;
  window.__socratesRecorder = true;

  var native = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.socrates;
  if (!native) return;
  window.__socratesBundledEngine = true;
  function ready() { native.postMessage({ op: "ready" }); }
  if (window.OSR && window.OSR.ready) ready();
  else window.addEventListener("osr-ready", ready, { once: true });
  function write(path, content, append) {
    try { native.postMessage({ op: "write", path: path, content: content, append: !!append }); } catch (e) {}
  }

  var RATINGS = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
  var TYPES = ["Learn", "Review", "Relearn", "Filtered", "Manual"];
  function iso(ms) { try { return new Date(ms).toISOString(); } catch (e) { return ""; } }
  function localDay(ms) {
    var d = new Date(ms);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function plain(html) {
    if (html == null) return "";
    var s = String(html).replace(/<br\s*\/?>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ");
    var t = document.createElement("textarea"); t.innerHTML = s;
    return t.value.replace(/\s+/g, " ").trim();
  }
  function csv(v) {
    var s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function osr() { return window.OSR && window.OSR.col && window.OSR.col.d ? window.OSR : null; }
  function deckName(O, did) { var d = O.col.deck && O.col.deck[did]; return d ? d.name : ""; }
  function cardInfo(O, card) {
    var front = "", back = "";
    try { front = plain(O.cardFront(card)); } catch (e) {}
    try {
      var note = O.col.note && O.col.note[card.nid];
      if (note && note.f) {
        if (!front) front = plain(note.f[0]);
        back = note.f.slice(1).map(plain).filter(Boolean).join(" | ");
      }
    } catch (e) {}
    return { front: front.slice(0, 1000), back: back.slice(0, 2000), deck: deckName(O, card.did) };
  }

  // Answers given in this app, with the tutor's verdict.
  function hookAnswer(O) {
    if (O.__socratesAnswerHooked || typeof O.answer !== "function") return;
    var orig = O.answer;
    O.answer = function (ease) {
      try {
        var t = O.review;
        if (t && t.card && t.state === "answer") {
          var c = t.card, info = cardInfo(O, c), v = t.tutorNote || null, e = ease;
          try { if (O.settings && O.settings().passFail && (e === 2 || e === 4)) e = 3; } catch (x) {}
          var rec = {
            time: iso(Date.now()), deck: info.deck, cardId: c.id, question: info.front, answer: info.back,
            rating: RATINGS[e] || String(e), correct: e > 1, secondsOnCard: t.shownAt ? Math.round((Date.now() - t.shownAt) / 1000) : null,
            lapsesBefore: c.lapses, intervalBeforeDays: c.ivl,
          };
          if (v) {
            rec.tutor = { suggestedRating: RATINGS[v.grade] || v.grade, summary: v.summary || "", missed: v.missed || "" };
            for (var k in v) if (!(k in { grade: 1, summary: 1, missed: 1 }) && typeof v[k] !== "function" && typeof v[k] !== "object") rec.tutor[k] = v[k];
          }
          try {
            var tt = t.tt || {};
            if (tt.thread && tt.thread.length) rec.tutorConversation = JSON.parse(JSON.stringify(tt.thread));
            if (tt.feedbacks && tt.feedbacks.length) rec.tutorFeedback = JSON.parse(JSON.stringify(tt.feedbacks));
          } catch (x) {}
          if (t.typed || t.myAnswer || t.userAnswer) rec.yourAnswer = String(t.typed || t.myAnswer || t.userAnswer);
          write("study-log.jsonl", JSON.stringify(rec) + "\n", true);
          scheduleSave(4000);
        }
      } catch (err) {}
      return orig.apply(this, arguments);
    };
    O.__socratesAnswerHooked = true;
  }

  // Every exchange with the AI tutor.
  function hookAsk(O) {
    if (O.__socratesAskHooked || typeof O.ask !== "function") return;
    var orig = O.ask;
    O.ask = function (prompt) {
      var started = Date.now(), card = null;
      try { card = O.review && O.review.card ? cardInfo(O, O.review.card) : null; } catch (e) {}
      var p = orig.apply(this, arguments);
      function log(reply, error) {
        try {
          write("tutor-log.jsonl", JSON.stringify({
            time: iso(started), deck: card && card.deck, question: card && card.front,
            model: O.lastModel || "", prompt: typeof prompt === "string" ? prompt : JSON.stringify(prompt),
            reply: reply == null ? null : (typeof reply === "string" ? reply : JSON.stringify(reply)),
            error: error || undefined,
          }) + "\n", true);
        } catch (e) {}
      }
      if (p && typeof p.then === "function") {
        p.then(function (r) { log(r); }, function (e) { log(null, (e && e.message) || String(e)); });
      }
      return p;
    };
    O.__socratesAskHooked = true;
  }

  // Full history + backups.
  var lastSig = "", lastDay = "";
  function saveAll(force) {
    var O = osr();
    if (!O || O.col.d.sample) return;
    var d = O.col.d, rl = d.revlog || [];
    var sig = rl.length + ":" + (rl.length ? rl[rl.length - 1].id : 0) + ":" + (d.cards || []).length + ":" + (d.notes || []).length + ":" + O.col.gen;
    var today = localDay(Date.now());
    if (!force && sig === lastSig && today === lastDay) return;

    var rows = ["date,deck,question,answer,rating,correct,review_type,interval_days,previous_interval_days,seconds,card_id"];
    var byCard = O.col.card || {};
    var cache = {};
    for (var i = 0; i < rl.length; i++) {
      var r = rl[i], c = byCard[r.cid];
      var info = cache[r.cid] || (cache[r.cid] = c ? cardInfo(O, c) : { front: "", back: "", deck: "" });
      var ivl = r.ivl < 0 ? Math.round(-r.ivl / 86400 * 100) / 100 : r.ivl;
      var last = r.lastIvl < 0 ? Math.round(-r.lastIvl / 86400 * 100) / 100 : r.lastIvl;
      rows.push([iso(r.id), info.deck, info.front, info.back, RATINGS[r.ease] || (r.ease === 0 ? "Manual" : r.ease),
        r.ease === 0 ? "" : (r.ease > 1 ? "yes" : "no"), TYPES[r.type] || r.type, ivl, last,
        r.time ? Math.round(r.time / 100) / 10 : "", r.cid].map(csv).join(","));
    }
    write("review-history.csv", rows.join("\n") + "\n", false);

    var backup = JSON.stringify({ kind: "osr-backup", ver: 1, at: Date.now(), col: d });
    write("backup-latest.json", backup, false);
    write("backups/" + today + ".json", backup, false);
    lastSig = sig; lastDay = today;
  }

  var timer = null;
  function scheduleSave(ms) {
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (window.requestIdleCallback) window.requestIdleCallback(function () { saveAll(false); }, { timeout: 3000 });
      else saveAll(false);
    }, ms);
  }
  window.__socratesSaveNow = function () { saveAll(true); };

  function boot() {
    var O = osr();
    if (!O) return setTimeout(boot, 1000);
    hookAnswer(O); hookAsk(O);
    scheduleSave(5000);
    setInterval(function () { var X = osr(); if (X) { hookAnswer(X); hookAsk(X); } saveAll(false); }, 120000);
    document.addEventListener("visibilitychange", function () { if (document.hidden) saveAll(false); });
    window.addEventListener("pagehide", function () { saveAll(false); });
  }
  boot();
})();
