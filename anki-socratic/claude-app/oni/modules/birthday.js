/* Onigiri Birthday Celebration Modal (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  G.OSROnigiriUI.openBirthday = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var cfg = O.getConfig();
    var userName = (cfg.userName || "Friend");
    var raf = null;

    var m = O.showModal({
      title: "Happy Birthday, " + userName + "! 🎂",
      subtitle: "Wishing you bright focus, happy memories & effortless recall all year round",
      onClose: function () { if (raf) cancelAnimationFrame(raf); }
    });
    if (!m) return;

    var doc = m.doc;
    var wrap = doc.createElement("div");
    wrap.className = "oni-m-card";
    wrap.style.cssText = "position:relative;overflow:hidden;text-align:center;padding:28px 18px;";
    wrap.innerHTML =
      '<canvas id="oni-bday-cv" width="600" height="280" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;"></canvas>' +
      '<div style="position:relative;z-index:1;">' +
        '<img src="' + O.assetUrl("oni/assets/games/birthday.webp") + '" alt="Birthday Onigiri" style="width:128px;height:128px;object-fit:contain;border-radius:20px;">' +
        '<h2 style="margin:12px 0 6px;font-size:22px;">お誕生日おめでとう, ' + esc(userName) + '!</h2>' +
        '<p style="font-size:13.5px;opacity:.8;max-width:46ch;margin:0 auto 16px;">Onigiri-san baked a special celebration bento just for your birthday! Enjoy +100 Taiyaki Coins &amp; +100 Hexagon Coins if this is your birthday treat today.</p>' +
        '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">' +
          '<button type="button" class="oni-m-btn" id="oni-bday-claim">🎁 Claim Birthday Gift (+100 🥐 / +100 ⬡)</button>' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-bday-close">Back to Study</button>' +
        '</div>' +
      '</div>';
    m.body.appendChild(wrap);

    var yr = String(new Date().getFullYear());
    var claimedBtn = doc.getElementById("oni-bday-claim");
    if (cfg._bdayClaimedYear === yr) {
      claimedBtn.disabled = true;
      claimedBtn.textContent = "Birthday Gift Claimed for " + yr + " ✓";
    }
    claimedBtn.onclick = function () {
      if (cfg._bdayClaimedYear === yr) return;
      cfg._bdayClaimedYear = yr;
      cfg.restaurant_level.taiyaki_coins = (cfg.restaurant_level.taiyaki_coins || 0) + 100;
      cfg.hexagon_land.hex_coins = (cfg.hexagon_land.hex_coins || 0) + 100;
      O.save(true);
      claimedBtn.disabled = true;
      claimedBtn.textContent = "Claimed +100 🥐 & +100 ⬡ ✓";
    };
    doc.getElementById("oni-bday-close").onclick = function () { m.close(); };

    var cv = doc.getElementById("oni-bday-cv");
    if (cv) {
      var ctx = cv.getContext("2d");
      var pcs = [];
      var palette = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#ec4899", "#a855f7"];
      for (var i = 0; i < 48; i++) {
        pcs.push({ x: Math.random() * 600, y: Math.random() * 280, vy: 0.7 + Math.random() * 1.4, vx: (Math.random() - 0.5) * 0.8, c: palette[i % palette.length], s: 4 + Math.random() * 4 });
      }
      function tick() {
        ctx.clearRect(0, 0, 600, 280);
        pcs.forEach(function (p) {
          p.x += p.vx; p.y += p.vy;
          if (p.y > 280) { p.y = -6; p.x = Math.random() * 600; }
          ctx.fillStyle = p.c;
          ctx.fillRect(p.x, p.y, p.s, p.s * 0.7);
        });
        raf = requestAnimationFrame(tick);
      }
      tick();
    }
  };
})(window);
