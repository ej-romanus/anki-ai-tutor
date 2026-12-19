/* Onigiri + Socrates Quick-Start Tour & Guide Overlay */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  var SLIDES = [
    {
      title: "1. Study Modes & Things Aesthetics",
      emoji: "🍙",
      body: "Use Appearance & Kome Sidebar Settings to toggle Zen Mode, Flow Mode, Heatmap Particles, Things Advanced Stats, and custom deck counts or bottom/progress bar tints."
    },
    {
      title: "2. Gamified Rewards on Every Card",
      emoji: "🍱",
      body: "Enable Nook Level for XP, Taiyaki Coins & Collectible Daily Specials; grow an island in Hexagon Land (7 placement spots per tile); or cook for pixel-art customers in Onigiri Kitchen!"
    },
    {
      title: "3. Onigimon & Ankimon Companion",
      emoji: "⚡",
      body: "Open Settings > Add-ons & Extensions (or Onigimon in the Sidebar) to import your real Ankimon collection or pick a starter, battle wild encounters on reviews, catch, evolve, and manage your 6-slot Party."
    },
    {
      title: "4. Focus Dango, Prep Station & Hashi Notes",
      emoji: "🍡",
      body: "Stay locked into your reviews with Focus Dango (3-attempt gentle mode or 6-digit strict PIN), forecast exam workload in Prep Station, and take color-coded Hashi Notes while reviewing."
    }
  ];

  G.OSROnigiriUI.openGuide = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var idx = 0;
    var m = O.showModal({
      title: "Onigiri Guide & Features",
      subtitle: "Explore every feature ported inside Neurogenesis"
    });
    if (!m) return;

    function render() {
      var doc = m.doc;
      var s = SLIDES[idx];
      m.body.innerHTML = "";
      var card = doc.createElement("div");
      card.className = "oni-m-card";
      card.style.cssText = "padding:24px;text-align:center;";
      card.innerHTML =
        '<div style="font-size:48px;margin-bottom:8px;">' + s.emoji + '</div>' +
        '<h3 style="margin:6px 0 8px;">' + s.title + '</h3>' +
        '<p style="font-size:13.5px;opacity:.8;max-width:52ch;margin:0 auto 18px;line-height:1.55;">' + s.body + '</p>' +
        '<div style="display:flex;justify-content:center;gap:6px;margin-bottom:16px;">' +
          SLIDES.map(function (_, i) {
            return '<span style="width:8px;height:8px;border-radius:50%;background:' + (i === idx ? "var(--rf-accent,#2386d8)" : "rgba(127,127,127,.28)") + ';"></span>';
          }).join("") +
        '</div>' +
        '<div style="display:flex;justify-content:center;gap:10px;">' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-gd-prev" ' + (idx === 0 ? "disabled" : "") + '>Previous</button>' +
          (idx < SLIDES.length - 1
            ? '<button type="button" class="oni-m-btn" id="oni-gd-next">Next Tip</button>'
            : '<button type="button" class="oni-m-btn" id="oni-gd-done">Done!</button>') +
        '</div>';
      m.body.appendChild(card);
      doc.getElementById("oni-gd-prev").onclick = function () { if (idx > 0) { idx--; render(); } };
      var nx = doc.getElementById("oni-gd-next");
      if (nx) nx.onclick = function () { idx++; render(); };
      var dn = doc.getElementById("oni-gd-done");
      if (dn) dn.onclick = function () { m.close(); };
    }
    render();
  };
})(window);
