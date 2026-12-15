/* Prep Station FSRS Exam Readiness Planner Modal (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  G.OSROnigiriUI.openPrep = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var m = O.showModal({
      title: "Prep Station",
      subtitle: "Plan your deck readiness & FSRS daily review workload before exam day",
      wide: true
    });
    if (!m) return;

    var col = G.OSR && G.OSR.col;
    var decks = col ? col.decksSorted() : [{ id: 1, name: "Default" }];
    var defaultDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    var draft = {
      title: "Upcoming Exam",
      did: (decks[0] && decks[0].id) || 1,
      targetDate: defaultDate,
      retention: 0.90
    };

    function render() {
      var doc = m.doc;
      var proj = O.prep.projectDeck(draft.did, draft.targetDate, draft.retention);
      var plans = O.prep.listPlans();
      m.body.innerHTML = "";

      // Planner Form + Projection
      var top = doc.createElement("div");
      top.className = "oni-m-card";
      var deckOpts = decks.map(function (d) {
        return '<option value="' + d.id + '"' + (Number(d.id) === Number(draft.did) ? " selected" : "") + '>' + d.name + '</option>';
      }).join("");

      top.innerHTML =
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:14px;">' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Plan name<input type="text" id="oni-pr-title" value="' + draft.title.replace(/"/g, "&quot;") + '" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;"></label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Deck<select id="oni-pr-deck" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;">' + deckOpts + '</select></label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Exam / Target Date<input type="date" id="oni-pr-date" value="' + draft.targetDate + '" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;"></label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Desired Retention (' + Math.round(draft.retention * 100) + '%)<input type="range" id="oni-pr-ret" min="75" max="97" value="' + Math.round(draft.retention * 100) + '"></label>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:12px;">' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.daysLeft + 'd</b><div style="font-size:11.5px;opacity:.7;">Days Remaining</div></div>' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.dailyPace + '</b><div style="font-size:11.5px;opacity:.7;">Est. Reviews / Day</div></div>' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.newPerDay + '</b><div style="font-size:11.5px;opacity:.7;">New Cards / Day</div></div>' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.mature + '/' + proj.total + '</b><div style="font-size:11.5px;opacity:.7;">Mature / Total</div></div>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;"><button type="button" class="oni-m-btn" id="oni-pr-save">Save Study Plan &amp; Apply Exam Date</button></div>';
      m.body.appendChild(top);

      doc.getElementById("oni-pr-title").onchange = function (e) { draft.title = e.target.value; };
      doc.getElementById("oni-pr-deck").onchange = function (e) { draft.did = Number(e.target.value); render(); };
      doc.getElementById("oni-pr-date").onchange = function (e) { draft.targetDate = e.target.value; render(); };
      doc.getElementById("oni-pr-ret").onchange = function (e) { draft.retention = Number(e.target.value) / 100; render(); };
      doc.getElementById("oni-pr-save").onclick = function () {
        O.prep.savePlan(draft);
        O.notify({ title: "Prep Plan Saved", body: draft.title + " target set for " + draft.targetDate + ".", emoji: "🎯" });
        render();
      };

      // Saved Plans
      var listCard = doc.createElement("div");
      listCard.className = "oni-m-card";
      listCard.innerHTML = "<b>Saved Exam Plans</b>";
      if (!plans.length) listCard.innerHTML += "<div style='font-size:12px;opacity:.68;margin-top:6px;'>No saved plans yet. Configure a deck above and click Save Study Plan.</div>";
      plans.forEach(function (pl) {
        var pr = O.prep.projectDeck(pl.did, pl.targetDate, pl.retention);
        var row = doc.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-top:1px solid rgba(127,127,127,.14);margin-top:8px;";
        row.innerHTML = '<div><b>' + pl.title + '</b><div style="font-size:11.5px;opacity:.7;">' + pl.targetDate + ' · ' + pr.daysLeft + ' days left · ' + pr.dailyPace + ' rev/day</div></div>';
        var del = doc.createElement("button");
        del.type = "button"; del.className = "oni-m-btn is-ghost"; del.textContent = "Delete";
        del.onclick = function () { O.prep.deletePlan(pl.id); render(); };
        row.appendChild(del);
        listCard.appendChild(row);
      });
      m.body.appendChild(listCard);
    }
    render();
  };
})(window);
