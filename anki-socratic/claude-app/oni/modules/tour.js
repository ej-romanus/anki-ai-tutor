/* Neurogenesis first-run tour: four short steps (study, tutor, grading, sync).
   Opens once for a new collection and again from Settings > Profile > Quick tour. */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function icon(path) {
    return '<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + "</svg>";
  }
  var STEPS = [
    {
      title: "Study what's due",
      icon: icon('<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5Z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5Z"/>'),
      body: "Pick a deck on Home and press Study. FSRS brings each card back just before you'd forget it, so a short daily session is enough."
    },
    {
      title: "Explain it to the tutor",
      icon: icon('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/><path d="M9 10h6M9 13.5h4"/>'),
      body: "On a card, answer in your own words. The tutor asks direct follow-up questions until it can tell whether you really understand, then suggests a grade."
    },
    {
      title: "Grade honestly",
      icon: icon('<rect x="3" y="14" width="4" height="6" rx="1"/><rect x="10" y="10" width="4" height="10" rx="1"/><rect x="17" y="5" width="4" height="15" rx="1"/>'),
      body: "Press Again, Hard, Good or Easy (keys 1 to 4). The button you press is what schedules the card, so pick the one that matches how well you recalled it."
    },
    {
      title: "Keep Anki in sync",
      icon: icon('<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>'),
      body: "Settings > Sync links AnkiWeb, AnkiConnect or a .colpkg file, so your reviews and new cards reach Anki on your other devices.",
      action: ["Open Sync settings", function (O) { O.openSettingsPage && O.openSettingsPage("sync"); }]
    }
  ];

  G.OSROnigiriUI.openTour = function () {
    var O = G.OSROnigiri;
    if (!O) return null;
    var idx = 0;
    var m = O.showModal({ title: "Welcome to Neurogenesis", subtitle: "A one-minute tour" });
    if (!m) return null;
    m.box.style.width = "min(520px, 96vw)";

    function render() {
      var doc = m.doc, s = STEPS[idx], last = idx === STEPS.length - 1;
      m.body.innerHTML =
        '<div class="oni-tour" style="text-align:center;padding:8px 4px 4px;">' +
          '<div style="color:var(--rf-link,var(--rf-accent,#0077c8));margin-bottom:10px;">' + s.icon + "</div>" +
          '<h3 style="margin:0 0 8px;font-size:17px;font-weight:600;">' + s.title + "</h3>" +
          '<p style="margin:0 auto 18px;max-width:42ch;font-size:14px;line-height:1.55;">' + s.body + "</p>" +
          '<p class="oni-tour-step" style="margin:0 0 16px;font-size:12px;color:var(--rf-ink-dim,inherit);">Step ' + (idx + 1) + " of " + STEPS.length + "</p>" +
          '<div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">' +
            (idx ? '<button type="button" class="oni-m-btn is-ghost" data-tour="back">Back</button>' : '<button type="button" class="oni-m-btn is-ghost" data-tour="skip">Skip</button>') +
            (s.action ? '<button type="button" class="oni-m-btn is-ghost" data-tour="action">' + s.action[0] + "</button>" : "") +
            '<button type="button" class="oni-m-btn" data-tour="next">' + (last ? "Start studying" : "Next") + "</button>" +
          "</div>" +
        "</div>";
      function on(k, fn) { var b = m.body.querySelector('[data-tour="' + k + '"]'); if (b) b.onclick = fn; }
      on("back", function () { idx--; render(); });
      on("skip", function () { m.close(); });
      on("action", function () { m.close(); s.action[1](O); });
      on("next", function () { if (last) m.close(); else { idx++; render(); } });
      // After showModal's own first-focus, so Enter moves on.
      setTimeout(function () { var next = m.body.querySelector('[data-tour="next"]'); if (next) next.focus(); }, 10);
    }
    render();
    return m;
  };
})(window);
