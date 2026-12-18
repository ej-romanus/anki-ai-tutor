/* Onigiri Reviewer Custom Flags, Immersion Modes & Pomodoro Completion Hook */
(function (W) {
  "use strict";
  var host = W.OSRHostWin || W.parent;
  var O = host && host.OSR;
  var Oni = host && host.OSROnigiri;
  if (!O || !Oni) return;

  // The Onigimon battle HUD comes with the optional games pack.
  var oc = Oni.getConfig().onigimon;
  if (Oni.pack && Oni.pack.on() && oc && oc.enabled && oc.show_reviewer_hud !== false) {
    Oni.pack.ready().then(function () { return host.OSRAddons && host.OSRAddons.ensureLoaded && host.OSRAddons.ensureLoaded(); })
      .then(function () { return Oni.pack.injectScreen(W, ["oni/onigimon_hud.css", "oni/onigimon_hud.js"]); }).catch(function () {});
  }

  function applyReviewerExtras() {
    var doc = W.document;
    if (!doc) return;
    // Remove legacy floating bottom-left dock if present
    var oldDock = doc.getElementById("oni-rv-dock");
    if (oldDock) oldDock.remove();
    var oldPop = doc.getElementById("oni-rv-pop");
    if (oldPop) oldPop.remove();

    var cfg = Oni.getConfig();
    var root = doc.documentElement;
    if (!root) return;

    // Apply custom flag colors (1..7) into --rf-menu-flag1..7 on :root
    var customFlags = cfg.onigiri_reviewer_flag_icons || {};
    for (var i = 1; i <= 7; i++) {
      var meta = customFlags[i];
      if (meta && meta.color) root.style.setProperty("--rf-menu-flag" + i, meta.color);
      else root.style.removeProperty("--rf-menu-flag" + i);
    }

    // Apply custom Reviewer Progress Bar & Bottom Bar colors if enabled
    var rev = cfg.things_theme || cfg;
    if (rev.reviewer_progress_bar_colors && rev.reviewer_progress_bar_colors.enabled) {
      var pbc = rev.reviewer_progress_bar_colors;
      root.setAttribute("data-oni-prog-colored", "1");
      if (pbc.fg) root.style.setProperty("--rf-prog-fg", pbc.fg);
      if (pbc.bg) root.style.setProperty("--rf-prog-bg", pbc.bg);
    } else {
      root.removeAttribute("data-oni-prog-colored");
      root.style.removeProperty("--rf-prog-fg");
      root.style.removeProperty("--rf-prog-bg");
    }
    if (rev.reviewer_bottom_bar_colors && rev.reviewer_bottom_bar_colors.enabled) {
      var bbc = rev.reviewer_bottom_bar_colors;
      root.setAttribute("data-oni-bar-colored", "1");
      if (bbc.bg) root.style.setProperty("--rf-rv-bar-bg", bbc.bg);
      if (bbc.fg) root.style.setProperty("--rf-rv-bar-fg", bbc.fg);
    } else {
      root.removeAttribute("data-oni-bar-colored");
      root.style.removeProperty("--rf-rv-bar-bg");
      root.style.removeProperty("--rf-rv-bar-fg");
    }

    // Compact Pomodoro pill inside the existing top-right header only when enabled or actively running
    var headRight = doc.querySelector(".ba-rv-head-right");
    var chip = doc.getElementById("oni-rv-pomo-chip");
    var pst = Oni.pomodoro ? Oni.pomodoro.state() : { running: false, remainingSec: 1500, phase: "idle" };
    var showPomo = (cfg.pomodoro && cfg.pomodoro.show_reviewer_chip === true) || !!pst.running;
    if (headRight && showPomo) {
      var mm = String(Math.floor((pst.remainingSec || 0) / 60)).padStart(2, "0");
      var ss = String((pst.remainingSec || 0) % 60).padStart(2, "0");
      if (!chip) {
        chip = doc.createElement("button");
        chip.type = "button";
        chip.id = "oni-rv-pomo-chip";
        chip.className = "oni-rv-pomo-chip";
        chip.title = "Toggle Pomodoro timer";
        chip.onclick = function () {
          var st = Oni.pomodoro.state();
          if (st.running) Oni.pomodoro.pause();
          else Oni.pomodoro.start(st.phase === "idle" ? "work" : st.phase);
        };
        headRight.insertBefore(chip, headRight.firstChild);
      }
      chip.classList.toggle("is-running", !!pst.running);
      chip.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5"/><path d="M9 2h6"/></svg>' + mm + ":" + ss;
    } else if (chip) {
      chip.remove();
    }
  }

  (window.osrHostListen ? window.osrHostListen(host, "osr-onigiri-save", applyReviewerExtras) : host.addEventListener("osr-onigiri-save", applyReviewerExtras));
  if (Oni.pomodoro && Oni.pomodoro.onChange) Oni.pomodoro.onChange(applyReviewerExtras);
  if (W.document.readyState !== "loading") setTimeout(applyReviewerExtras, 20);
  else W.document.addEventListener("DOMContentLoaded", function () { setTimeout(applyReviewerExtras, 20); });
})(window);
