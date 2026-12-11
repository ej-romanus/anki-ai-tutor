// Injected by the Socrates iPad / iPhone app. Reports how many cards are due
// (now and over the next week), today's reviews and the daily goal to the app,
// which uses them for study reminders and the icon badge. Read-only: it never
// changes the page's data.
(function () {
  "use strict";
  if (window.top !== window || window.__socratesReminders) return;
  window.__socratesReminders = true;
  var native = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.socrates;
  if (!native) return;

  function status() {
    var O = window.OSR, K = window.OSRCore;
    if (!O || !O.col || !O.col.d || !K) return null;
    var col = O.col, t = K.today(), dueNow = 0, newNow = 0, hid = {};
    try { hid = col.hiddenDeckIds ? col.hiddenDeckIds() : {}; } catch (e) {}
    try {
      // Top-level decks with limits applied, as the deck list shows them.
      var tree = col.treeCounts();
      col.d.decks.forEach(function (dk) {
        if (String(dk.name).indexOf("::") >= 0 || hid[dk.id] || dk.dyn) return;
        var c = tree[dk.id]; if (c) { dueNow += (c.learn || 0) + (c.review || 0); newNow += c.new || 0; }
      });
    } catch (e) { dueNow = 0; }
    // Review cards due by the end of each of the next 7 days (no limits; an estimate).
    var byDay = [0, 0, 0, 0, 0, 0, 0];
    col.d.cards.forEach(function (c) {
      if ((c.queue !== 2 && c.queue !== 3) || c.odid || hid[c.did]) return;
      var d = c.due - t;
      for (var k = Math.max(1, d); k <= 7; k++) byDay[k - 1]++;
    });
    var rt = col.revToday(), s = (O.settings && O.settings()) || {};
    var days = {}; try { days = col.reviewsByDay(); } catch (e) {}
    var streak = 0, p = days[t] > 0 ? t : t - 1; while (days[p] > 0) { streak++; p--; }
    return {
      dueNow: dueNow, newNow: newNow, dueByDay: byDay, reviewsToday: (rt && rt.n) || 0,
      goal: Math.max(1, +s.dailyGoal || 50), streak: streak, sample: !!col.d.sample,
    };
  }
  function report() {
    try { var s = status(); if (s && !s.sample) native.postMessage({ op: "status", status: s }); } catch (e) {}
  }
  window.__socratesReport = report;
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") report(); });
  window.addEventListener("pagehide", report);
  setTimeout(report, 8000);
  setInterval(report, 300000);
})();
