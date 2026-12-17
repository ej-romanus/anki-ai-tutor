/* Prep Station FSRS Exam Readiness Planner Modal (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  var BANNERS = [
    ["", "Classic"],
    ["linear-gradient(135deg,#2563eb,#1d4ed8)", "Cobalt"],
    ["linear-gradient(135deg,#059669,#047857)", "Emerald"],
    ["linear-gradient(135deg,#d97706,#b45309)", "Amber"],
    ["linear-gradient(135deg,#7c3aed,#5b21b6)", "Violet"]
  ];

  function forecastSvg(proj) {
    var days = Math.max(1, Math.min(30, proj.daysLeft || 14));
    var w = 420, h = 90, pad = 10;
    var vals = [];
    for (var i = 0; i < days; i++) {
      var decay = Math.max(0.35, 1 - (i / (days * 1.45)));
      vals.push(Math.max(1, Math.round((proj.dailyPace || 10) * decay + (i === days - 1 ? 2 : 0))));
    }
    var mx = Math.max(1, Math.max.apply(null, vals));
    var bw = (w - pad * 2) / vals.length;
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:96px;display:block;">' +
      vals.map(function (v, idx) {
        var bh = Math.max(4, Math.round((v / mx) * (h - 24)));
        var x = pad + idx * bw + 1.5;
        var y = h - 14 - bh;
        return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + Math.max(3, bw - 3).toFixed(1) + '" height="' + bh + '" rx="2.5" fill="var(--rf-accent,#2386d8)" opacity="' + (0.45 + 0.5 * (1 - idx / vals.length)).toFixed(2) + '"><title>Day +' + (idx + 1) + ': ~' + v + ' reviews</title></rect>';
      }).join("") +
      '<text x="' + pad + '" y="' + (h - 2) + '" font-size="9" fill="currentColor" opacity="0.6">Today</text>' +
      '<text x="' + (w - pad) + '" y="' + (h - 2) + '" text-anchor="end" font-size="9" fill="currentColor" opacity="0.6">Day +' + days + ' (Exam Horizon)</text>' +
      '</svg>';
  }

  G.OSROnigiriUI.openPrep = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var m = O.showModal({
      title: "Prep Station",
      subtitle: "Plan your deck readiness, cover countdowns & FSRS daily review forecast",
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
      retention: 0.90,
      banner: BANNERS[1][0]
    };

    function render() {
      var doc = m.doc;
      var proj = O.prep.projectDeck(draft.did, draft.targetDate, draft.retention);
      var plans = O.prep.listPlans();
      m.body.innerHTML = "";

      var top = doc.createElement("div");
      top.className = "oni-m-card";
      var deckOpts = decks.map(function (d) {
        return '<option value="' + d.id + '"' + (Number(d.id) === Number(draft.did) ? " selected" : "") + '>' + esc(d.name) + '</option>';
      }).join("");

      top.innerHTML =
        (draft.banner ? '<div style="height:44px;border-radius:12px;margin-bottom:12px;padding:0 14px;display:flex;align-items:center;justify-content:space-between;color:#fff;font-weight:600;background:' + draft.banner + ';"><span>🎯 ' + esc(draft.title || "Exam Countdown") + '</span><span>' + proj.daysLeft + ' days left</span></div>' : '') +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:12px;">' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Plan name<input type="text" id="oni-pr-title" value="' + esc(draft.title) + '" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;"></label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Deck<select id="oni-pr-deck" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;">' + deckOpts + '</select></label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Exam / Target Date<input type="date" id="oni-pr-date" value="' + esc(draft.targetDate) + '" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;"></label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Desired Retention (' + Math.round(draft.retention * 100) + '%)<input type="range" id="oni-pr-ret" min="75" max="97" value="' + Math.round(draft.retention * 100) + '"></label>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:12px;font-size:12px;">' +
          '<span style="opacity:.7;">Banner:</span>' +
          BANNERS.map(function (bn, idx) {
            return '<button type="button" class="oni-m-tab' + (draft.banner === bn[0] ? " on" : "") + '" data-pr-bn="' + idx + '">' + bn[1] + '</button>';
          }).join("") +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:12px;">' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.daysLeft + 'd</b><div style="font-size:11.5px;opacity:.7;">Days Remaining</div></div>' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.dailyPace + '</b><div style="font-size:11.5px;opacity:.7;">Est. Reviews / Day</div></div>' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.newPerDay + '</b><div style="font-size:11.5px;opacity:.7;">New Cards / Day</div></div>' +
          '<div class="oni-m-card" style="margin:0;text-align:center;"><b style="font-size:20px;">' + proj.mature + '/' + proj.total + '</b><div style="font-size:11.5px;opacity:.7;">Mature / Total</div></div>' +
        '</div>' +
        '<div class="oni-m-card" style="margin-bottom:12px;padding:10px 14px;"><div style="font-size:11.5px;font-weight:600;opacity:.7;margin-bottom:6px;">Projected Daily Workload Curve</div>' + forecastSvg(proj) + '</div>' +
        '<div style="display:flex;justify-content:flex-end;"><button type="button" class="oni-m-btn" id="oni-pr-save">Save Study Plan &amp; Apply Exam Date</button></div>';
      m.body.appendChild(top);

      top.querySelectorAll("[data-pr-bn]").forEach(function (b) {
        b.onclick = function () { draft.banner = BANNERS[Number(b.dataset.prBn)][0]; render(); };
      });
      doc.getElementById("oni-pr-title").onchange = function (e) { draft.title = e.target.value; };
      doc.getElementById("oni-pr-deck").onchange = function (e) { draft.did = Number(e.target.value); render(); };
      doc.getElementById("oni-pr-date").onchange = function (e) { draft.targetDate = e.target.value; render(); };
      doc.getElementById("oni-pr-ret").onchange = function (e) { draft.retention = Number(e.target.value) / 100; render(); };
      doc.getElementById("oni-pr-save").onclick = function () {
        O.prep.savePlan(draft);
        O.notify({ title: "Prep Plan Saved", body: draft.title + " target set for " + draft.targetDate + ".", emoji: "🎯" });
        render();
      };

      var listCard = doc.createElement("div");
      listCard.className = "oni-m-card";
      listCard.innerHTML = "<b>Saved Exam Countdowns</b>";
      if (!plans.length) listCard.innerHTML += "<div style='font-size:12px;opacity:.68;margin-top:6px;'>No saved plans yet. Configure a deck above and click Save Study Plan.</div>";
      plans.forEach(function (pl) {
        var pr = O.prep.projectDeck(pl.did, pl.targetDate, pl.retention);
        var row = doc.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:9px 10px;border-radius:10px;margin-top:8px;border:1px solid rgba(127,127,127,.14);" + (pl.banner ? "border-left:5px solid #2563eb;" : "");
        row.innerHTML = '<div><b>' + esc(pl.title) + '</b><div style="font-size:11.5px;opacity:.7;">' + esc(pl.targetDate) + ' · ' + pr.daysLeft + ' days left · ' + pr.dailyPace + ' rev/day</div></div>';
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
