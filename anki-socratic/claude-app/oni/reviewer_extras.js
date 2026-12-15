/* Onigiri Reviewer Custom Flags, Immersion Modes & Pomodoro Completion Hook */
(function (W) {
  "use strict";
  var host = W.OSRHostWin || W.parent;
  var O = host && host.OSR;
  var Oni = host && host.OSROnigiri;
  if (!O || !Oni) return;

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

    // Apply custom flag colors (1..7) into --om-flag1..7 on :root
    var customFlags = cfg.onigiri_reviewer_flag_icons || {};
    for (var i = 1; i <= 7; i++) {
      var meta = customFlags[i];
      if (meta && meta.color) root.style.setProperty("--om-flag" + i, meta.color);
      else root.style.removeProperty("--om-flag" + i);
    }

    // Apply custom Reviewer Progress Bar & Bottom Bar colors if enabled
    var rev = cfg.things_theme || cfg;
    if (rev.reviewer_progress_bar_colors && rev.reviewer_progress_bar_colors.enabled) {
      var pbc = rev.reviewer_progress_bar_colors;
      root.setAttribute("data-oni-prog-colored", "1");
      if (pbc.fg) root.style.setProperty("--oni-prog-fg", pbc.fg);
      if (pbc.bg) root.style.setProperty("--oni-prog-bg", pbc.bg);
    } else {
      root.removeAttribute("data-oni-prog-colored");
      root.style.removeProperty("--oni-prog-fg");
      root.style.removeProperty("--oni-prog-bg");
    }
    if (rev.reviewer_bottom_bar_colors && rev.reviewer_bottom_bar_colors.enabled) {
      var bbc = rev.reviewer_bottom_bar_colors;
      root.setAttribute("data-oni-bar-colored", "1");
      if (bbc.bg) root.style.setProperty("--oni-rv-bar-bg", bbc.bg);
      if (bbc.fg) root.style.setProperty("--oni-rv-bar-fg", bbc.fg);
    } else {
      root.removeAttribute("data-oni-bar-colored");
      root.style.removeProperty("--oni-rv-bar-bg");
      root.style.removeProperty("--oni-rv-bar-fg");
    }
  }

  host.addEventListener("osr-onigiri-save", applyReviewerExtras);
  if (W.document.readyState !== "loading") setTimeout(applyReviewerExtras, 20);
  else W.document.addEventListener("DOMContentLoaded", function () { setTimeout(applyReviewerExtras, 20); });
})(window);
