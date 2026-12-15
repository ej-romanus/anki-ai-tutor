/* Nook Level Dashboard Modal with Daily Specials Book, Evolution Timeline & Chip Colors (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  var RARITY_BADGE = {
    common:    { label: "Common", bg: "rgba(100,116,139,.18)", fg: "inherit" },
    rare:      { label: "Rare", bg: "rgba(59,130,246,.2)", fg: "#2563eb" },
    epic:      { label: "Epic", bg: "rgba(168,85,247,.22)", fg: "#9333ea" },
    legendary: { label: "Legendary", bg: "rgba(245,158,11,.24)", fg: "#d97706" }
  };

  var TIERS = [
    [0, "Onigiri Stand", "oni/assets/games/nook_folder/sushi/onigiri_stand.jpg"],
    [2, "Restaurant I", "oni/assets/games/nook_folder/sushi/restaurant_i.jpg"],
    [4, "Restaurant II", "oni/assets/games/nook_folder/sushi/restaurant_ii.jpg"],
    [6, "Restaurant III", "oni/assets/games/nook_folder/sushi/restaurant_iii.jpg"],
    [8, "Restaurant IV", "oni/assets/games/nook_folder/sushi/restaurant_iv.jpg"],
    [10, "Paradise Dining", "oni/assets/games/nook_folder/sushi/paradise_restaurant.jpg"],
    [12, "Garden Palace", "oni/assets/games/nook_folder/sushi/garden_palace_restaurant.jpg"],
    [14, "Heaven Restaurant", "oni/assets/games/nook_folder/sushi/heaven_restaurant.jpg"],
    [16, "Legendary Restaurant", "oni/assets/games/nook_folder/sushi/legendary_restaurant.jpg"]
  ];

  G.OSROnigiriUI.openNook = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    O.ensureTranslations && O.ensureTranslations();
    var m = O.showModal({
      title: O.getConfig().restaurant_level.name || "Nook Level",
      subtitle: "Earn XP, Taiyaki Coins & Daily Specials on every review",
      wide: true
    });
    if (!m) return;

    var tab = "overview";
    var rarityFilter = "all";

    function render() {
      var cfg = O.getConfig();
      var rl = cfg.restaurant_level;
      var prog = O.nook.getProgress();
      var ds = rl.daily_special || {};
      var book = O.nook.getSpecialsBook ? O.nook.getSpecialsBook() : [];
      var tier = TIERS[Math.min(TIERS.length - 1, Math.floor(prog.level / 2))] || TIERS[0];
      var imgPath = O.assetUrl(tier[2]);
      var doc = m.doc;
      m.body.innerHTML = "";

      // Header hero card
      var top = doc.createElement("div");
      top.className = "oni-m-card";
      top.style.cssText = "display:flex;gap:16px;align-items:center;flex-wrap:wrap;";
      var img = doc.createElement("img");
      img.src = imgPath;
      img.alt = "Nook Level";
      img.style.cssText = "width:88px;height:88px;border-radius:18px;object-fit:cover;border:1px solid rgba(127,127,127,.2);";
      img.onerror = function () { img.src = O.assetUrl("oni/assets/games/nook_folder/sushi/onigiri_stand.jpg"); };
      top.appendChild(img);

      var info = doc.createElement("div");
      info.style.cssText = "flex:1;min-width:220px;";
      info.innerHTML =
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<b style="font-size:19px;">' + esc(rl.name || "Nook Level") + ' · Lv ' + prog.level + '</b>' +
          '<span style="padding:3px 10px;border-radius:999px;background:rgba(245,158,11,.15);color:#d97706;font-size:12px;font-weight:600;">🥐 ' + (rl.taiyaki_coins || 0) + ' Taiyaki</span>' +
          '<span style="padding:3px 10px;border-radius:999px;background:rgba(59,130,246,.14);color:#2563eb;font-size:12px;font-weight:600;">⚡ ' + prog.totalXp + ' XP</span>' +
        '</div>' +
        '<div style="margin:9px 0 4px;height:10px;border-radius:999px;background:rgba(127,127,127,.16);overflow:hidden;">' +
          '<div style="height:100%;width:' + prog.pct + '%;background:' + esc(rl.chip_progress_color || "var(--rf-accent,#2386d8)") + ';transition:width .25s;"></div>' +
        '</div>' +
        '<div style="font-size:12px;opacity:.72;">' + prog.currentLevelXp + ' / ' + prog.neededXp + ' XP to Lv ' + (prog.level + 1) + ' (' + prog.pct + '%) · ' + esc(tier[1]) + '</div>';
      top.appendChild(info);
      m.body.appendChild(top);

      // Tabs
      var tabs = doc.createElement("div");
      tabs.className = "oni-m-tabs";
      [
        ["overview", "Restaurant & Goal"],
        ["specials", "Specials Book (" + book.length + ")"],
        ["timeline", "Evolution Timeline"],
        ["colors", "Chip Colors"]
      ].forEach(function (t) {
        var b = doc.createElement("button"); b.type = "button";
        b.className = "oni-m-tab" + (tab === t[0] ? " on" : "");
        b.textContent = t[1];
        b.onclick = function () { tab = t[0]; render(); };
        tabs.appendChild(b);
      });
      m.body.appendChild(tabs);

      if (tab === "overview") {
        var dsCard = doc.createElement("div");
        dsCard.className = "oni-m-card";
        var dsPct = Math.min(100, Math.round(((ds.progress || 0) / Math.max(1, ds.target || 50)) * 100));
        dsCard.innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
            '<div><b>Daily Special</b><div style="font-size:12px;opacity:.72;">' +
              (ds.completed
                ? (ds.dish ? ("Today's dish: " + esc(ds.dish.jp + " " + ds.dish.name) + " (" + esc(ds.dish.rarity) + ")") : "Completed today! Bonus XP & Coins awarded.")
                : ((ds.progress || 0) + " / " + (ds.target || 50) + " cards reviewed today")) +
            '</div></div>' +
            '<div style="display:flex;gap:8px;align-items:center;">' +
              '<input type="number" min="5" max="2000" step="5" value="' + (ds.target || 50) + '" id="oni-nook-target" style="width:74px;height:32px;border-radius:9px;border:1px solid rgba(127,127,127,.24);background:transparent;text-align:center;">' +
              '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-save-target">Set Goal</button>' +
              (ds.completed && !ds.claimed ? '<button type="button" class="oni-m-btn" id="oni-nook-cook">Serve Special</button>' : '') +
            '</div>' +
          '</div>' +
          '<div style="margin-top:8px;height:7px;border-radius:999px;background:rgba(127,127,127,.16);overflow:hidden;">' +
            '<div style="height:100%;width:' + dsPct + '%;background:' + (ds.completed ? "#22c55e" : "var(--rf-accent,#2386d8)") + ';"></div>' +
          '</div>';
        m.body.appendChild(dsCard);

        var actionsCard = doc.createElement("div");
        actionsCard.className = "oni-m-card";
        actionsCard.style.cssText = "display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;";
        actionsCard.innerHTML =
          '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
            '<input type="text" id="oni-nook-name-inp" value="' + esc(rl.name || "Nook Level") + '" placeholder="Nook Name" style="height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.24);background:transparent;">' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-rename">Rename (Lv 5+)</button>' +
          '</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-toggle">' + (rl.enabled ? "Disable Nook" : "Enable Nook") + '</button>' +
            '<button type="button" class="oni-m-btn" id="oni-nook-store">Mr. Taiyaki\'s Store</button>' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-nook-comms">Comms &amp; Mail</button>' +
          '</div>';
        m.body.appendChild(actionsCard);

        doc.getElementById("oni-nook-save-target").onclick = function () {
          O.nook.setDailyTarget(Number(doc.getElementById("oni-nook-target").value) || 50, ds.difficulty || "medium");
          render();
        };
        var cookBtn = doc.getElementById("oni-nook-cook");
        if (cookBtn) cookBtn.onclick = function () {
          var cr = O.nook.claimDailySpecial();
          if (cr.ok) O.notify({ title: "Added to Specials Book!", body: cr.dish.jp + " " + cr.dish.name, emoji: "🍙" });
          render();
        };
        doc.getElementById("oni-nook-rename").onclick = function () {
          var res = O.nook.setName(doc.getElementById("oni-nook-name-inp").value);
          if (!res.ok) O.notify({ title: "Nook Level", body: "Reach Level " + (res.needLevel || 5) + " to customize your Nook name.", emoji: "🍙" });
          else render();
        };
        doc.getElementById("oni-nook-toggle").onclick = function () { rl.enabled = !rl.enabled; O.save(); render(); };
        doc.getElementById("oni-nook-store").onclick = function () { m.close(); O.openStore(); };
        doc.getElementById("oni-nook-comms").onclick = function () { m.close(); O.openCommunications(); };
      } else if (tab === "specials") {
        var fBar = doc.createElement("div");
        fBar.className = "oni-m-tabs";
        [["all", "All"], ["common", "Common"], ["rare", "Rare"], ["epic", "Epic"], ["legendary", "Legendary"]].forEach(function (rf) {
          var b = doc.createElement("button"); b.type = "button";
          b.className = "oni-m-tab" + (rarityFilter === rf[0] ? " on" : "");
          b.textContent = rf[1];
          b.onclick = function () { rarityFilter = rf[0]; render(); };
          fBar.appendChild(b);
        });
        m.body.appendChild(fBar);

        var shown = book.filter(function (d) { return rarityFilter === "all" || d.rarity === rarityFilter; });
        var spCard = doc.createElement("div");
        spCard.className = "oni-m-card";
        if (!shown.length) {
          spCard.innerHTML = '<div style="text-align:center;padding:24px 10px;opacity:.75;">Hit your Daily Special card goal to collect signature Japanese specials (Common → Legendary) &amp; unlock bonus Onigiri Kitchen tips!</div>';
        } else {
          var grid = doc.createElement("div");
          grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;";
          shown.forEach(function (d) {
            var rb = RARITY_BADGE[d.rarity] || RARITY_BADGE.common;
            var item = doc.createElement("div");
            item.className = "oni-m-card";
            item.style.cssText = "margin:0;";
            item.innerHTML =
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">' +
                '<b>' + esc(d.name) + '</b>' +
                '<span style="padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;background:' + rb.bg + ';color:' + rb.fg + ';">' + rb.label + '</span>' +
              '</div>' +
              '<div style="font-size:12px;opacity:.7;margin-bottom:4px;">' + esc(d.jp) + ' · Collected ×' + (d.count || 1) + ' (+' + (d.tipBonus || 1) + ' 文 tip bonus)</div>' +
              '<div style="font-size:12px;opacity:.85;">' + esc(d.desc) + '</div>';
            grid.appendChild(item);
          });
          spCard.appendChild(grid);
        }
        m.body.appendChild(spCard);
      } else if (tab === "timeline") {
        var tl = doc.createElement("div");
        tl.className = "oni-m-card";
        tl.innerHTML = '<b>Restaurant Evolution Stages</b>';
        var gridT = doc.createElement("div");
        gridT.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:10px;margin-top:10px;";
        TIERS.forEach(function (t) {
          var unlocked = prog.level >= t[0];
          var elT = doc.createElement("div");
          elT.className = "oni-m-card";
          elT.style.cssText = "margin:0;text-align:center;opacity:" + (unlocked ? "1" : ".48");
          elT.innerHTML =
            '<img src="' + O.assetUrl(t[2]) + '" style="width:100%;height:78px;object-fit:cover;border-radius:10px;margin-bottom:6px;">' +
            '<div style="font-weight:600;font-size:13px;">' + esc(t[1]) + '</div>' +
            '<div style="font-size:11px;opacity:.7;">Unlocks Lv ' + t[0] + (unlocked ? " · Unlocked" : " · Locked") + '</div>';
          gridT.appendChild(elT);
        });
        tl.appendChild(gridT);
        m.body.appendChild(tl);
      } else {
        var cCard = doc.createElement("div");
        cCard.className = "oni-m-card";
        cCard.innerHTML =
          '<b>Nook Level Chip Appearance</b>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:12px;">' +
            '<label style="display:flex;align-items:center;justify-content:space-between;font-size:13px;">Chip Background <input type="color" id="oni-nc-bg" value="' + esc(rl.chip_bg_color || "#ffffff") + '"></label>' +
            '<label style="display:flex;align-items:center;justify-content:space-between;font-size:13px;">Chip Text <input type="color" id="oni-nc-fg" value="' + esc(rl.chip_fg_color || "#1d1d1f") + '"></label>' +
            '<label style="display:flex;align-items:center;justify-content:space-between;font-size:13px;">Progress Bar <input type="color" id="oni-nc-pr" value="' + esc(rl.chip_progress_color || "#2386d8") + '"></label>' +
            '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="oni-nc-dyn" ' + (rl.dynamic_chip_colors ? "checked" : "") + '> Auto-match theme colors</label>' +
          '</div>' +
          '<div style="margin-top:14px;"><button type="button" class="oni-m-btn is-ghost" id="oni-nc-reset">Reset Chip Colors</button></div>';
        m.body.appendChild(cCard);
        doc.getElementById("oni-nc-bg").oninput = function (e) { rl.chip_bg_color = e.target.value; O.save(); };
        doc.getElementById("oni-nc-fg").oninput = function (e) { rl.chip_fg_color = e.target.value; O.save(); };
        doc.getElementById("oni-nc-pr").oninput = function (e) { rl.chip_progress_color = e.target.value; O.save(); };
        doc.getElementById("oni-nc-dyn").onchange = function (e) { rl.dynamic_chip_colors = !!e.target.checked; O.save(); };
        doc.getElementById("oni-nc-reset").onclick = function () { rl.chip_bg_color = ""; rl.chip_fg_color = ""; rl.chip_progress_color = ""; rl.dynamic_chip_colors = false; O.save(); render(); };
      }
    }
    render();
  };
})(window);
