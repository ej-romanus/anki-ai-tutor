/* Lightweight view-window bridge to host OSROnigiri & OSRAddons (avoids bundling 170 KB into every page). */
(function (G) {
  "use strict";
  var host = G.OSRHostWin || (G.parent && G.parent !== G ? G.parent : null);
  if (!host) return;
  if (host.OSROnigiri) {
    G.OSROnigiri = host.OSROnigiri;
    G.onigiriText = host.onigiriText || G.onigiriText;
  }
  if (host.OSRAddons) {
    G.OSRAddons = host.OSRAddons;
  }
})(typeof window !== "undefined" ? window : globalThis);
