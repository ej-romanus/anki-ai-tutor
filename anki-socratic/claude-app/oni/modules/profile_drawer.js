/* Onigiri Full Profile Panel / Drawer (1:1 Onigiri Profile Page)
   Renders avatar, bio, music link, custom profile background (image/color/blur/opacity),
   custom typography, live EyeTracker mascot, and all 6 toggleable profile panel widgets. */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function safeUrl(u) {
    var s = String(u || "").trim();
    return /^https?:\/\//i.test(s) ? s : "";
  }

  G.OSROnigiriUI.openProfileDrawer = function () {
    var O = G.OSROnigiri;
    var A = G.OSRAddons;
    var OSR = G.OSR;
    if (!O) return;
    var cfg = O.getConfig();
    var panel = cfg.onigiriProfilePanel || {};
    var isDark = (G.document && G.document.documentElement.getAttribute("data-rf-theme") === "dark");
    var tracker = null;

    var m = O.showModal({
      title: O.tr("profile", "Profile"),
      subtitle: cfg.profile_bio || "Your study identity, stats & companion overview",
      wide: true,
      onClose: function () {
        if (tracker && typeof tracker.destroy === "function") {
          try { tracker.destroy(); } catch (e) {}
        }
      }
    });
    if (!m) return;
    var doc = m.doc;

    // Background styling from profilePageBgMode / profileBgMode / color / image / opacity / blur
    var bgMode = cfg.profileBgMode || cfg.profilePageBgMode || "default";
    var bgCol = isDark ? (cfg.profileBgColorDark || "#1c1f2b") : (cfg.profileBgColorLight || "#f4f6fb");
    var bgImg = cfg.profileBgImage || "";
    var bgOp = cfg.profileBgOpacity != null ? Math.max(15, Math.min(100, Number(cfg.profileBgOpacity))) / 100 : 1;
    var bgBlur = cfg.profileBgBlur != null ? Math.max(0, Math.min(30, Number(cfg.profileBgBlur))) : 0;

    var hero = doc.createElement("div");
    hero.className = "oni-prof-hero";
    hero.style.cssText =
      "position:relative;overflow:hidden;border-radius:16px;padding:22px;margin-bottom:14px;border:1px solid rgba(127,127,127,.22);" +
      (bgMode === "color" ? ("background:" + bgCol + ";") : "background:rgba(127,127,127,.07);");

    if (bgMode === "image" && bgImg) {
      var bgLayer = doc.createElement("div");
      bgLayer.style.cssText =
        "position:absolute;inset:0;background:url('" + bgImg.replace(/'/g, "\\'") + "') center/cover no-repeat;" +
        "opacity:" + bgOp + ";filter:blur(" + bgBlur + "px);transform:scale(1.06);pointer-events:none;";
      hero.appendChild(bgLayer);
    }

    var pStyle = cfg.profileStyle || "ring";
    var pMode = cfg.profilePictureMode || "image";
    var cType = cfg.profilePictureContentType || "image";
    var picData = isDark ? (cfg.profilePictureDataDark || cfg.profilePictureDataLight) : (cfg.profilePictureDataLight || cfg.profilePictureDataDark);
    var picCol = isDark ? (cfg.profilePictureColorDark || "#475569") : (cfg.profilePictureColorLight || "#cbd5e1");
    var ringCol = isDark ? (cfg.profileRingColorDark || "#38bdf8") : (cfg.profileRingColorLight || "#0077c8");
    var avBg = pMode === "accent" ? "var(--rf-accent,#0077c8)" : pMode === "color" ? picCol : (picData ? "transparent" : picCol);
    var avInner = (pMode === "image" && cType === "image" && picData)
      ? '<img src="' + esc(picData) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">'
      : cType === "letter"
        ? '<span style="font-weight:700;font-size:26px;color:#fff;">' + esc((cfg.profilePictureLetter || cfg.userName || "U")[0].toUpperCase()) + '</span>'
        : '<span style="font-size:28px;">🍙</span>';

    var nameFont = cfg.profileNameFont ? ("font-family:" + cfg.profileNameFont + ",sans-serif;") : "";
    var nameSize = cfg.profileNameSize ? ("font-size:" + Math.max(14, Math.min(36, Number(cfg.profileNameSize))) + "px;") : "font-size:20px;";
    var lvlSize = cfg.profileLevelSize ? ("font-size:" + Math.max(10, Math.min(20, Number(cfg.profileLevelSize))) + "px;") : "font-size:12.5px;";
    var barColor = cfg.profileLevelBarMode === "custom" && cfg.profileLevelBarCustomColor
      ? cfg.profileLevelBarCustomColor
      : cfg.profileLevelBarMode === "gradient"
        ? "linear-gradient(90deg," + ringCol + ",#a855f7)"
        : ringCol;

    // Game levels only with the optional games pack on.
    var games = !!(O.pack && O.pack.on() && O.nook);
    var nookP = games ? O.nook.getProgress() : null;
    var hexS = games ? O.hexagon.getState() : null;
    var mon = games ? O.onigimon.activeCompanion() : null;
    var musicLink = safeUrl(cfg.studyMusicUrl);

    var headInner = doc.createElement("div");
    headInner.style.cssText = "position:relative;z-index:1;display:flex;align-items:center;gap:16px;flex-wrap:wrap;";
    headInner.innerHTML =
      '<div style="width:68px;height:68px;border-radius:50%;flex:0 0 68px;display:grid;place-items:center;overflow:hidden;background:' + avBg + ';' + (pStyle === "ring" ? ("box-shadow:0 0 0 3px " + ringCol + ";") : "") + '">' + avInner + '</div>' +
      '<div style="flex:1;min-width:180px;">' +
        '<div style="font-weight:700;line-height:1.2;' + nameFont + nameSize + '">' + esc(cfg.userName || "USER") + '</div>' +
        (cfg.profile_bio ? '<div style="font-size:13px;opacity:.8;margin-top:3px;">' + esc(cfg.profile_bio) + '</div>' : '') +
        (!nookP ? '' : '<div style="margin-top:6px;opacity:.82;' + lvlSize + '">Level ' + nookP.level + ' · ' + esc(nookP.name || "Nook") + ' (' + nookP.pct + '%)</div>') +
        (nookP && cfg.g_nook_profile_bar !== false ? '<div style="height:6px;max-width:260px;border-radius:999px;background:rgba(127,127,127,.22);margin-top:5px;overflow:hidden;"><i style="display:block;height:100%;width:' + nookP.pct + '%;background:' + barColor + ';"></i></div>' : '') +
        (musicLink ? '<div style="margin-top:8px;"><a href="' + esc(musicLink) + '" target="_blank" rel="noopener" class="oni-m-btn is-ghost" style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;font-size:12px;text-decoration:none;">🎵 Study Music</a></div>' : '') +
      '</div>' +
      '<div class="oni-prof-mascot" style="position:relative;width:72px;height:72px;flex:0 0 72px;display:grid;place-items:center;" title="Onigiri-san watches your cursor"></div>' +
      '<button type="button" class="oni-m-btn is-ghost" id="oni-prof-edit">Customize Profile</button>';
    hero.appendChild(headInner);
    m.body.appendChild(hero);

    var editBtn = headInner.querySelector("#oni-prof-edit");
    if (editBtn) editBtn.onclick = function () { m.close(); O.openSettingsPage("profile"); };

    // Mount live cursor-following EyeTracker if loaded
    var mascotEl = headInner.querySelector(".oni-prof-mascot");
    if (mascotEl) {
      mascotEl.innerHTML = '<svg viewBox="0 0 128 128" style="width:72px;height:72px;"><path d="M64 14 C86 14 114 78 106 102 C98 118 30 118 22 102 C14 78 42 14 64 14 Z" fill="#f8fafc" stroke="#334155" stroke-width="5"/><rect x="44" y="84" width="40" height="28" rx="6" fill="#1e293b"/></svg>';
      var EyeCtor = (G.OnigiriEyeTracker && G.OnigiriEyeTracker.EyeTracker) || G.EyeTracker;
      if (EyeCtor) {
        try { tracker = new EyeCtor(mascotEl, { frame: m.box }); } catch (e) {}
      }
    }

    // Toggleable Profile Panel Widgets (6 onigiriProfilePanel switches)
    var grid = doc.createElement("div");
    grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;";

    var col = OSR && OSR.col;
    var cards = (col && col.d && col.d.cards) || [];
    var revlog = (col && col.d && col.d.revlog) || [];
    var todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    var todayRevs = revlog.filter(function (r) { return Number(r.id) >= todayStart.getTime(); });

    if (panel.show_active_cards !== false) {
      var nNew = 0, nLearn = 0, nYoung = 0, nMature = 0;
      cards.forEach(function (c) {
        if (c.queue === -1) return;
        if (c.type === 0) nNew++;
        else if (c.type === 1 || c.type === 3) nLearn++;
        else if ((c.ivl || 0) >= 21) nMature++;
        else nYoung++;
      });
      var c1 = doc.createElement("div");
      c1.className = "oni-m-card";
      c1.innerHTML = '<div style="font-size:11px;font-weight:700;opacity:.65;text-transform:uppercase;">Active Cards</div>' +
        '<div style="font-size:22px;font-weight:700;margin:4px 0;">' + cards.length.toLocaleString() + '</div>' +
        '<div style="font-size:12px;opacity:.8;">New ' + nNew + ' · Learn ' + nLearn + ' · Young ' + nYoung + ' · Mature ' + nMature + '</div>';
      grid.appendChild(c1);
    }

    if (panel.show_today_stats !== false) {
      var mins = Math.round(todayRevs.reduce(function (s, r) { return s + Math.min(180000, Number(r.time) || 0); }, 0) / 60000);
      var pass = todayRevs.filter(function (r) { return Number(r.ease) > 1; }).length;
      var ret = todayRevs.length ? Math.round((pass / todayRevs.length) * 100) : 100;
      var c2 = doc.createElement("div");
      c2.className = "oni-m-card";
      c2.innerHTML = '<div style="font-size:11px;font-weight:700;opacity:.65;text-transform:uppercase;">Today\'s Study</div>' +
        '<div style="font-size:22px;font-weight:700;margin:4px 0;">' + todayRevs.length + ' reviews</div>' +
        '<div style="font-size:12px;opacity:.8;">' + mins + 'm studied · ' + ret + '% retention</div>';
      grid.appendChild(c2);
    }

    if (panel.show_weekly_chart !== false) {
      var bars = [];
      for (var d = 6; d >= 0; d--) {
        var ds = new Date(todayStart.getTime() - d * 86400000);
        var de = ds.getTime() + 86400000;
        var cnt = revlog.filter(function (r) { var t = Number(r.id); return t >= ds.getTime() && t < de; }).length;
        bars.push(cnt);
      }
      var maxB = Math.max(1, Math.max.apply(null, bars));
      var c3 = doc.createElement("div");
      c3.className = "oni-m-card";
      c3.innerHTML = '<div style="font-size:11px;font-weight:700;opacity:.65;text-transform:uppercase;">7-Day Reviews</div>' +
        '<div style="display:flex;align-items:flex-end;gap:6px;height:46px;margin-top:8px;">' +
        bars.map(function (b) {
          var h = Math.max(4, Math.round((b / maxB) * 42));
          return '<div style="flex:1;height:' + h + 'px;border-radius:4px;background:' + ringCol + ';opacity:' + (b ? ".9" : ".22") + ';" title="' + b + ' reviews"></div>';
        }).join("") + '</div>';
      grid.appendChild(c3);
    }

    if (nookP && panel.show_nook_level !== false) {
      var c4 = doc.createElement("div");
      c4.className = "oni-m-card";
      c4.style.cursor = "pointer";
      c4.innerHTML = '<div style="font-size:11px;font-weight:700;opacity:.65;text-transform:uppercase;">🍙 Nook Level</div>' +
        '<div style="font-size:20px;font-weight:700;margin:4px 0;">Lv ' + nookP.level + ' · ' + nookP.taiyaki_coins + ' 🥐</div>' +
        '<div style="font-size:12px;opacity:.8;">' + nookP.currentLevelXp + '/' + nookP.neededXp + ' XP · Specials: ' + O.nook.getSpecialsBook().length + '</div>';
      c4.onclick = function () { m.close(); O.openNook(); };
      grid.appendChild(c4);
    }

    if (hexS && panel.show_hexagon_land !== false) {
      var c5 = doc.createElement("div");
      c5.className = "oni-m-card";
      c5.style.cursor = "pointer";
      c5.innerHTML = '<div style="font-size:11px;font-weight:700;opacity:.65;text-transform:uppercase;">⬡ Hexagon Land</div>' +
        '<div style="font-size:20px;font-weight:700;margin:4px 0;">Lv ' + hexS.level + ' · ' + hexS.lands + ' lands</div>' +
        '<div style="font-size:12px;opacity:.8;">' + hexS.hex_coins + ' Hex Coins · ' + esc(hexS.island_name || "Hexagon Island") + '</div>';
      c5.onclick = function () { m.close(); O.openHexagon(); };
      grid.appendChild(c5);
    }

    if (panel.show_onigimon_hp !== false && A && A.isInstalled("1908235722") && mon) {
      var c6 = doc.createElement("div");
      c6.className = "oni-m-card";
      c6.style.cursor = "pointer";
      c6.innerHTML = '<div style="font-size:11px;font-weight:700;opacity:.65;text-transform:uppercase;">🐾 Ankimon Companion</div>' +
        '<div style="font-size:18px;font-weight:700;margin:4px 0;">' + esc(mon.nickname || mon.name) + ' · Lv ' + (mon.level || 5) + '</div>' +
        '<div style="font-size:12px;opacity:.8;">HP ' + (mon.hp || 0) + '/' + (mon.max_hp || 45) + ' · ' + esc((mon.types || [mon.type || "Normal"]).join("/")) + '</div>';
      c6.onclick = function () { m.close(); O.openOnigimon(); };
      grid.appendChild(c6);
    }

    m.body.appendChild(grid);
  };
})(window);
