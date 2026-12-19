/* Neurogenesis first-run tour: four short steps (study, tutor, grading, sync).
   Opens once for a new collection and again from Settings > Profile > Quick tour. */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function icon(name) { return G.OSRIcon(name, { size: 40 }); }
  var STEPS = [
    {
      title: "Study what's due",
      icon: icon("book-open"),
      body: "Pick a deck on Home and press Study. FSRS brings each card back just before you'd forget it, so a short daily session is enough."
    },
    {
      title: "Explain it to the tutor",
      icon: icon("message-circle"),
      body: "On a card, answer in your own words. The tutor asks direct follow-up questions until it can tell whether you really understand, then suggests a grade."
    },
    {
      title: "Grade honestly",
      icon: icon("chart-no-axes-column"),
      body: "Press Again, Hard, Good or Easy (keys 1 to 4). The button you press is what schedules the card, so pick the one that matches how well you recalled it."
    },
    {
      title: "Keep Anki in sync",
      icon: icon("refresh-cw"),
      body: "Settings > Sync links AnkiWeb, AnkiConnect or a .colpkg file, so your reviews and new cards reach Anki on your other devices.",
      action: ["Open Sync settings", function (O) { O.openSettingsPage && O.openSettingsPage("sync"); }]
    }
  ];

  G.OSROnigiriUI.openTour = function () {
    var O = G.OSROnigiri;
    if (!O) return null;
    var idx = 0, app = G.OSR;
    // A disposable collection lets people try the actual scheduler without
    // adding sample reviews to their history or changing their rollover.
    var data = app.K.emptyCol();
    data.conf.rollover = app.col.d.conf.rollover;
    var demo = new app.K.Col(data);
    var note = demo.addNote("basic", ["Which city is the capital of Japan?", "Tokyo"], 1, []);
    var card = demo.cardsOf[note.id][0];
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
          (idx === 1 ? '<form data-demo><label>Which city is the capital of Japan?<input type="text" autocomplete="off" style="display:block;margin:8px auto;padding:8px"></label><button type="submit" class="oni-m-btn is-ghost">Check answer</button><p role="status"></p></form>' : "") +
          (idx === 2 ? '<div data-demo><p>Tokyo · Try a practice grade</p>' +
            ["Again", "Hard", "Good", "Easy"].map(function (label, i) {
              return '<button type="button" class="oni-m-btn is-ghost" data-grade="' + (i+1) + '">' + label + '</button>';
            }).join(" ") + '<p role="status"></p></div>' : "") +
          '<p class="oni-tour-step" style="margin:0 0 16px;font-size:12px;color:var(--rf-ink-dim,inherit);">Step ' + (idx + 1) + " of " + STEPS.length + "</p>" +
          '<div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">' +
            (idx ? '<button type="button" class="oni-m-btn is-ghost" data-tour="back">Back</button>' : '<button type="button" class="oni-m-btn is-ghost" data-tour="skip">Skip</button>') +
            (s.action ? '<button type="button" class="oni-m-btn is-ghost" data-tour="action">' + s.action[0] + "</button>" : "") +
            '<button type="button" class="oni-m-btn" data-tour="next">' + (last ? "Start studying" : "Next") + "</button>" +
          "</div>" +
        "</div>";
      var practice = m.body.querySelector("[data-demo]");
      if (idx === 1) practice.onsubmit = function (e) {
        e.preventDefault();
        var check = app.studyLab.keywordCheck(note.f[1], practice.querySelector("input").value);
        practice.querySelector("[role=status]").textContent = check.hit.length ?
          "Correct. Tokyo is the capital. Can you name the island it lies on?" : "Hint: the name starts with T and ends in o. Try again.";
      };
      if (idx === 2) practice.onclick = function (e) {
        var grade = +e.target.dataset.grade;
        if (!grade) return;
        var state = demo.nextStates(card)[grade];
        practice.querySelector("[role=status]").textContent = "Next review in " + state.label + ". Your real cards are unchanged.";
      };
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
