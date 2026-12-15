/* Onigiri Communications, Birthday & Reward Redemption Modal (1:1 port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  G.OSROnigiriUI.openCommunications = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var m = O.showModal({
      title: "Communications & Rewards",
      subtitle: "Onigiri announcements, birthday wishes & gift code redemption"
    });
    if (!m) return;

    function render() {
      var doc = m.doc;
      var msgs = O.comms.list();
      var bday = O.comms.isBirthdayToday();
      m.body.innerHTML = "";

      if (bday) {
        var bd = doc.createElement("div");
        bd.className = "oni-m-card";
        bd.style.cssText = "background:linear-gradient(135deg,rgba(244,114,182,.16),rgba(251,191,36,.16));border-color:rgba(244,114,182,.35);";
        bd.innerHTML = "<b>🎂 Happy Birthday, " + (O.getConfig().userName || "Scholar") + "!</b><div style='font-size:12.5px;margin-top:4px;'>Onigiri-san baked a special celebration taiyaki for your study milestone today.</div>";
        m.body.appendChild(bd);
      }

      var redeemCard = doc.createElement("div");
      redeemCard.className = "oni-m-card";
      redeemCard.innerHTML =
        '<div style="font-weight:600;margin-bottom:8px;">Redeem Gift Code</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          '<input type="text" id="oni-code-inp" placeholder="e.g. ONIGIRI-WELCOME, TAIYAKI-100, HEXAGON-ISLE" style="flex:1;min-width:210px;height:34px;padding:0 11px;border-radius:10px;border:1px solid rgba(127,127,127,.25);background:transparent;">' +
          '<button type="button" class="oni-m-btn" id="oni-code-btn">Redeem</button>' +
        '</div>';
      m.body.appendChild(redeemCard);
      doc.getElementById("oni-code-btn").onclick = function () {
        var inp = doc.getElementById("oni-code-inp");
        var res = O.comms.redeem(inp.value);
        if (res.ok) {
          O.notify({ title: "Reward Redeemed!", body: "Added to your purse.", emoji: "🎁", badge: "Gift" });
          inp.value = "";
          render();
        } else {
          O.notify({ title: "Code Notice", body: res.error || "Invalid code.", emoji: "⚠️" });
        }
      };

      msgs.forEach(function (msg) {
        var c = doc.createElement("div");
        c.className = "oni-m-card";
        c.style.opacity = msg.read ? "0.78" : "1";
        c.innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
            '<b>' + msg.title + (msg.read ? "" : ' <span style="font-size:10px;padding:2px 7px;border-radius:999px;background:var(--rf-accent,#2386d8);color:#fff;">NEW</span>') + '</b>' +
            '<span style="font-size:11px;opacity:.6;">' + msg.date + '</span>' +
          '</div>' +
          '<p style="margin:6px 0 0;font-size:12.5px;line-height:1.45;">' + msg.body + '</p>';
        if (!msg.read) {
          c.style.cursor = "pointer";
          c.onclick = function () { O.comms.markRead(msg.id); render(); };
        }
        m.body.appendChild(c);
      });
    }
    render();
  };
})(window);
