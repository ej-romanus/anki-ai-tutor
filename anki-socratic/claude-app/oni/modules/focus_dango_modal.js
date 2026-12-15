/* Focus Dango Animated Lockout Guard + 6-Digit Strict PIN Keypad */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  G.OSROnigiriUI.openFocusDangoGuard = function (onAllowExit) {
    var O = G.OSROnigiri;
    if (!O || !O.focusDango) return;
    var check = O.focusDango.checkExit();
    if (check.allow) {
      if (typeof onAllowExit === "function") onAllowExit();
      return;
    }

    var m = O.showModal({
      title: "Focus Dango Guard",
      subtitle: check.strict ? "Strict Lockout · Enter your 6-digit PIN to end studying early" : "Gentle Lockout · Stay focused on your review session"
    });
    if (!m) return;

    var enteredPin = "";
    var pinErr = "";

    function render() {
      var doc = m.doc;
      m.body.innerHTML = "";
      var card = doc.createElement("div");
      card.className = "oni-m-card";
      card.style.cssText = "text-align:center;padding:20px;";

      var dots = "";
      for (var i = 0; i < 6; i++) {
        dots += '<span style="display:inline-block;width:14px;height:14px;border-radius:50%;margin:0 5px;border:2px solid var(--rf-accent,#2386d8);background:' + (i < enteredPin.length ? "var(--rf-accent,#2386d8)" : "transparent") + ';"></span>';
      }

      var keypadHtml = check.strict ? (
        '<div style="margin:12px 0;">' + dots + '</div>' +
        (pinErr ? '<div style="color:#ef4444;font-size:12px;margin-bottom:8px;">' + esc(pinErr) + '</div>' : '') +
        '<div style="display:grid;grid-template-columns:repeat(3,62px);gap:8px;justify-content:center;margin:10px auto 16px;">' +
          ["1","2","3","4","5","6","7","8","9","⌫","0","✓"].map(function (k) {
            return '<button type="button" class="oni-m-btn is-ghost" data-pin-key="' + k + '" style="height:44px;font-size:16px;font-weight:600;">' + k + '</button>';
          }).join("") +
        '</div>'
      ) : (
        '<p style="font-size:13px;opacity:.75;margin:8px 0 16px;">Exiting early takes ' + (check.attemptsLeft || 1) + ' more confirmation' + (check.attemptsLeft === 1 ? "" : "s") + '.</p>'
      );

      card.innerHTML =
        '<style>@keyframes oniDangoBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}</style>' +
        '<img src="' + O.assetUrl("oni/assets/games/dango.webp") + '" alt="Focus Dango" style="width:94px;height:94px;object-fit:contain;animation:oniDangoBob 2.2s ease-in-out infinite;">' +
        '<h3 style="margin:10px 0 6px;">' + esc(check.message || "Stay focused — you are doing great!") + '</h3>' +
        keypadHtml +
        '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">' +
          '<button type="button" class="oni-m-btn" id="oni-fd-stay">Keep Studying</button>' +
          (!check.strict ? '<button type="button" class="oni-m-btn is-ghost" id="oni-fd-exit">Exit Anyway (' + (check.attemptsLeft || 0) + ' left)</button>' : '') +
        '</div>';
      m.body.appendChild(card);

      doc.getElementById("oni-fd-stay").onclick = function () { m.close(); };
      var exBtn = doc.getElementById("oni-fd-exit");
      if (exBtn) exBtn.onclick = function () {
        var nextCheck = O.focusDango.checkExit();
        if (nextCheck.allow) {
          m.close();
          if (typeof onAllowExit === "function") onAllowExit();
        } else {
          check = nextCheck;
          render();
        }
      };

      card.querySelectorAll("[data-pin-key]").forEach(function (kb) {
        kb.onclick = function () {
          var k = kb.dataset.pinKey;
          pinErr = "";
          if (k === "⌫") { enteredPin = enteredPin.slice(0, -1); render(); return; }
          if (k === "✓") {
            if (O.focusDango.verifyPin(enteredPin)) {
              m.close();
              if (typeof onAllowExit === "function") onAllowExit();
            } else {
              enteredPin = "";
              pinErr = "Incorrect 6-digit Focus Dango PIN.";
              render();
            }
            return;
          }
          if (enteredPin.length < 6) {
            enteredPin += k;
            if (enteredPin.length === 6 && O.focusDango.verifyPin(enteredPin)) {
              m.close();
              if (typeof onAllowExit === "function") onAllowExit();
              return;
            } else if (enteredPin.length === 6) {
              pinErr = "Incorrect PIN — try again.";
              enteredPin = "";
            }
            render();
          }
        };
      });
    }
    render();
  };
})(window);
