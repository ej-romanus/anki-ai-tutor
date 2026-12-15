/* Nook Level Dashboard Modal (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  G.OSROnigiriUI.openNook = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    O.ensureTranslations && O.ensureTranslations();
    var m = O.showModal({
      title: O.getConfig().restaurant_level.name || "Nook Level",
      subtitle: "Earn XP and Taiyaki Coins on every review and Daily Special"
    });
    if (!m) return;

    function render() {
      var cfg = O.getConfig();
      var rl = cfg.restaurant_level;
      var prog = O.nook.getProgress();
      var ds = rl.daily_special || {};
      var tiers = [
        "oni/assets/games/nook_folder/sushi/onigiri_stand.jpg",
        "oni/assets/games/nook_folder/sushi/restaurant_i.jpg",
        "oni/assets/games/nook_folder/sushi/restaurant_ii.jpg",
        "oni/assets/games/nook_folder/sushi/restaurant_iii.jpg",
        "oni/assets/games/nook_folder/sushi/restaurant_iv.jpg",
        "oni/assets/games/nook_folder/sushi/paradise_restaurant.jpg",
        "oni/assets/games/nook_folder/sushi/garden_palace_restaurant.jpg",
        "oni/assets/games/nook_folder/sushi/heaven_restaurant.jpg",
        "oni/assets/games/nook_folder/sushi/legendary_restaurant.jpg"
      ];
      var imgPath = O.assetUrl(tiers[Math.min(tiers.length - 1, Math.floor(prog.level / 2))] || tiers[0]);
      var doc = m.doc;
      m.body.innerHTML = "";

      var top = doc.createElement("div");
      top.className = "oni-m-card";
      top.style.cssText = "display:flex;gap:16px;align-items:center;flex-wrap:wrap;";
      var img = doc.createElement("img");
      img.src = imgPath;
      img.alt = "Nook Level";
      img.style.cssText = "width:96px;height:96px;border-radius:18px;object-fit:cover;border:1px solid rgba(127,127,127,.2);";
      img.onerror = function () { img.src = O.assetUrl("oni/assets/games/nook_folder/sushi/onigiri_stand.jpg"); };
      top.appendChild(img);

      var info = doc.createElement("div");
      info.style.cssText = "flex:1;min-width:220px;";
      info.innerHTML =
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<b style="font-size:20px;">' + (rl.name || "Nook Level") + ' · Lv ' + prog.level + '</b>' +
          '<span style="padding:3px 10px;border-radius:999px;background:rgba(245,158,11,.15);color:#d97706;font-size:12px;font-weight:600;">🥐 ' + (rl.taiyaki_coins || 0) + ' Taiyaki Coins</span>' +
          '<span style="padding:3px 10px;border-radius:999px;background:rgba(59,130,246,.14);color:#2563eb;font-size:12px;font-weight:600;">⚡ ' + prog.totalXp + ' Total XP</span>' +
        '</div>' +
        '<div style="margin:10px 0 4px;height:10px;border-radius:999px;background:rgba(127,127,127,.16);overflow:hidden;">' +
          '<div style="height:100%;width:' + prog.pct + '%;background:var(--rf-accent,#2386d8);transition:width .25s;"></div>' +
        '</div>' +
        '<div style="font-size:12px;opacity:.72;">' + prog.currentLevelXp + ' / ' + prog.neededXp + ' XP to Level ' + (prog.level + 1) + ' (' + prog.pct + '%) · Multiplier: ' + (rl.difficulty || "Apprendice") + '</div>';
      top.appendChild(info);
      m.body.appendChild(top);

      // Daily Special
      var dsCard = doc.createElement("div");
      dsCard.className = "oni-m-card";
      var dsPct = Math.min(100, Math.round(((ds.progress || 0) / Math.max(1, ds.target || 50)) * 100));
      dsCard.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<div><b>Daily Special</b><div style="font-size:12px;opacity:.7;">' +
            (ds.completed ? "Completed today! Bonus XP awarded." : (ds.progress || 0) + " / " + (ds.target || 50) + " cards reviewed today") +
          '</div></div>' +
          '<div style="display:flex;gap:8px;align-items:center;">' +
            '<input type="number" min="10" max="300" step="5" value="' + (ds.target || 50) + '" id="oni-nook-target" style="width:74px;height:32px;border-radius:9px;border:1px solid rgba(127,127,127,.24);background:transparent;text-align:center;">' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-save-target">Set Goal</button>' +
          '</div>' +
        '</div>' +
        '<div style="margin-top:8px;height:7px;border-radius:999px;background:rgba(127,127,127,.16);overflow:hidden;">' +
          '<div style="height:100%;width:' + dsPct + '%;background:' + (ds.completed ? "#22c55e" : "var(--rf-accent,#2386d8)") + ';"></div>' +
        '</div>';
      m.body.appendChild(dsCard);

      // Custom name (Lv 5+) + Toggle enable + Quick links
      var actionsCard = doc.createElement("div");
      actionsCard.className = "oni-m-card";
      actionsCard.style.cssText = "display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;";
      actionsCard.innerHTML =
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
          '<input type="text" id="oni-nook-name-inp" value="' + (rl.name || "Nook Level") + '" placeholder="Nook Name" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;">' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-rename">Rename (Lv 5+)</button>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-toggle">' + (rl.enabled ? "Disable Nook" : "Enable Nook") + '</button>' +
          '<button type="button" class="oni-m-btn" id="oni-nook-store">Mr. Taiyaki\'s Store</button>' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-comms">Comms &amp; Mail</button>' +
        '</div>';
      m.body.appendChild(actionsCard);

      doc.getElementById("oni-nook-save-target").onclick = function () {
        var v = Number(doc.getElementById("oni-nook-target").value) || 50;
        O.nook.setDailyTarget(v, ds.difficulty || "medium");
        render();
      };
      doc.getElementById("oni-nook-rename").onclick = function () {
        var res = O.nook.setName(doc.getElementById("oni-nook-name-inp").value);
        if (!res.ok) O.notify({ title: "Nook Level", body: "Reach Level " + res.needLevel + " to customize your Nook name.", emoji: "🍙" });
        else render();
      };
      doc.getElementById("oni-nook-toggle").onclick = function () {
        rl.enabled = !rl.enabled;
        O.save();
        render();
      };
      doc.getElementById("oni-nook-store").onclick = function () { m.close(); O.openStore(); };
      doc.getElementById("oni-nook-comms").onclick = function () { m.close(); O.openCommunications(); };
    }
    render();
  };
})(window);
