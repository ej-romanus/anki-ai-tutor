/* Socratic Review — the Mistake Notebook: every card you got wrong lately, in
   one filterable list, with your own note on why, the misconceptions that keep
   coming back across decks, and one-click drills (all mistakes, overconfident
   misses only, or one recurring concept). The third view of Statistics.
   Reads only the local collection (review log, tutor log, mistakeNotes).
   Runs in each tab screen after progress.js. */
(function (W) {
  "use strict";
  var O = W.OSR, T = W.OSRTabs; if (!O || !T || !T._ || !O.mistakes) return;
  var K = O.K, esc = K.esc, D = W.document, H = T._;
  var $ = H.$ || function (s, r) { return (r || D).querySelector(s); };
  var $$ = H.$$ || function (s, r) { return Array.prototype.slice.call((r || D).querySelectorAll(s)); };
  var plural = H.plural || function (n, w) { return n + " " + w + (n === 1 ? "" : "s"); };
  var DAY = 864e5;
  // what the filters were set to, kept while the screen stays open
  var nb = { days: 30, did: "", kind: "all", q: "" };

  function deckName(/** @type {OSRCol} */ C, /** @type {OSRDid} */ did) { var d = C.deck[did]; return d ? d.name.split("::").pop() : ""; }
  function ago(t) {
    var d = Math.round((Date.now() - t) / DAY);
    return d <= 0 ? "today" : d === 1 ? "yesterday" : d + " days ago";
  }

  function gather() {
    var C = /** @type {OSRCol} */ (O.col), dids = nb.did && C.deck[nb.did] ? C.subtreeIds(+nb.did) : null;
    var all = O.mistakes({ days: nb.days, dids: dids }), q = nb.q.trim().toLowerCase();
    var list = all.filter(function (m) {
      var mine = O.mistakeNote(m.cid);
      if (nb.kind === "confident" && !m.confident) return false;
      if (nb.kind === "tutor" && !m.gaps.length) return false;
      if (nb.kind === "noted" && !mine) return false;
      if (nb.kind === "unnoted" && mine) return false;
      if (q) {
        var c = C.card[m.cid], text = ((O.cardFront(c) || "") + " " + m.gaps.join(" ") + " " + (mine ? mine.text : "")).toLowerCase();
        if (text.indexOf(q) < 0) return false;
      }
      return true;
    });
    return { C: C, all: all, list: list, concepts: O.mistakeConcepts ? O.mistakeConcepts(all, 6) : [] };
  }

  T.mistakeNotebook = function (/** @type {HTMLElement} */ body) {
    css();
    var d = gather(), C = d.C;
    var confident = d.all.filter(function (m) { return m.confident && !m.passedToday; }).length;
    var ready = d.all.filter(function (m) { return !m.passedToday; }).length;
    var html = '<div class="osr-nb">';
    html += '<section class="osr-card-panel osr-nb-head"><div class="osr-pg-head"><h3>Mistake Notebook</h3><div class="osr-actions">' +
      '<button type="button" class="osr-btn" data-drill="confident"' + (confident ? "" : " disabled") + ' title="Cards you marked Sure and then got wrong">Drill overconfident misses' + (confident ? " (" + confident + ")" : "") + "</button>" +
      '<button type="button" class="osr-btn primary" data-drill="all"' + (ready ? "" : " disabled") + ">Review " + plural(Math.min(ready, 60), "mistake") + "</button></div></div>" +
      '<p class="dim small">Cards you got wrong and haven’t yet passed on two separate days since. Write down why you missed one: the tutor reads your note the next time it comes up.</p>' +
      '<div class="osr-nb-filters" role="group" aria-label="Filter mistakes">' +
      '<label class="osr-field narrow"><span>Period</span><select data-f="days">' + [[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last year"]].map(function (o) { return '<option value="' + o[0] + '"' + (nb.days === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-field narrow"><span>Deck</span><select data-f="did"><option value="">All decks</option>' + C.decksSorted().map(function (dk) {
        var depth = dk.name.split("::").length - 1;
        return '<option value="' + dk.id + '"' + (String(dk.id) === String(nb.did) ? " selected" : "") + ">" + "&nbsp;&nbsp;".repeat(depth) + esc(dk.name.split("::").pop()) + "</option>";
      }).join("") + "</select></label>" +
      '<label class="osr-field narrow"><span>Show</span><select data-f="kind">' + [["all", "All mistakes"], ["confident", "Overconfident (marked Sure)"], ["tutor", "With a tutor note"], ["noted", "With my reflection"], ["unnoted", "Without my reflection"]].map(function (o) { return '<option value="' + o[0] + '"' + (nb.kind === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-field"><span>Search</span><input type="search" data-f="q" value="' + esc(nb.q) + '" placeholder="Words on the card or in the notes"></label>' +
      "</div></section>";

    // recurring misconceptions, across decks
    html += '<section class="osr-card-panel osr-nb-concepts"><h3>Keeps coming back</h3>';
    if (!d.concepts.length) html += '<p class="dim small">Once two or more missed cards share an idea, it shows here, even when the cards are in different decks.</p>';
    else html += '<p class="dim small">Ideas behind more than one of your mistakes, from the cards, the tutor’s notes and yours. Ones that span decks come first.</p><ul class="osr-nb-clist">' + d.concepts.map(function (g, i) {
      return '<li><div><b>' + esc(g.label) + '</b><span class="dim small">' + plural(g.n, "card") + (g.decks > 1 ? " · across " + g.decks + " decks: " + esc(g.dids.slice(0, 3).map(function (id) { return deckName(C, id); }).filter(Boolean).join(", ")) : " · " + esc(deckName(C, g.dids[0]))) + "</span></div>" +
        '<button type="button" class="osr-btn small" data-concept="' + i + '">Drill these</button></li>';
    }).join("") + "</ul>";
    html += "</section>";

    // the cards
    html += '<section class="osr-card-panel osr-nb-list"><div class="osr-pg-head"><h3>' + plural(d.list.length, "mistake") + "</h3>" +
      (d.list.length !== d.all.length ? '<span class="dim small">of ' + d.all.length + "</span>" : "") + "</div>";
    if (!d.list.length) html += '<p class="dim">' + (d.all.length ? "Nothing matches these filters." : "No mistakes in this period. Nice work.") + "</p>";
    else html += '<ol class="osr-nb-cards">' + d.list.slice(0, 200).map(function (m) {
      var c = C.card[m.cid], mine = O.mistakeNote(m.cid);
      return '<li class="osr-nb-card" data-cid="' + m.cid + '">' +
        '<div class="osr-nb-top"><button type="button" class="osr-nb-front" data-open="' + m.cid + '">' + esc(O.cardFront(c) || "(card)") + "</button>" +
        '<span class="osr-pg-miss" title="Times missed">' + m.n + "×</span></div>" +
        '<div class="osr-nb-meta dim small">' + esc(deckName(C, m.did)) + " · last missed " + ago(m.last) +
        (m.confident ? ' · <span class="osr-nb-tag">Overconfident</span>' : "") + (m.passedToday ? " · passed today" : "") + "</div>" +
        (m.gaps.length ? '<ul class="osr-gaps">' + m.gaps.map(function (g) { return "<li>" + esc(g) + "</li>"; }).join("") + "</ul>" : "") +
        '<label class="osr-nb-note"><span class="dim small">Why I got it wrong</span><textarea rows="2" data-note="' + m.cid + '" placeholder="e.g. I mixed it up with…">' + esc(mine ? mine.text : "") + "</textarea></label>" +
        "</li>";
    }).join("") + "</ol>" + (d.list.length > 200 ? '<p class="dim small">Showing the first 200. Narrow the filters to see the rest.</p>' : "");
    html += "</section></div>";
    body.innerHTML = html;

    $$("[data-f]", body).forEach(function (f) {
      var key = f.dataset.f;
      var apply = function () { nb[key] = key === "days" ? +f.value : f.value; T.mistakeNotebook(body); var again = $('[data-f="' + key + '"]', body); if (again && key === "q") { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } };
      if (key === "q") { /** @type {number} */ /** @type {number} */ var tm; f.oninput = function () { clearTimeout(tm); tm = setTimeout(apply, 250); }; }
      else f.onchange = apply;
    });
    $$("[data-drill]", body).forEach(function (b) {
      b.onclick = function () {
        var opts = /** @type {Record<string, any>} */ ({ days: nb.days, dids: nb.did && C.deck[nb.did] ? C.subtreeIds(+nb.did) : null });
        if (b.dataset.drill === "confident") opts.confidentOnly = true;
        O.mistakesSession(nb.did ? +nb.did : null, opts);
      };
    });
    $$("[data-concept]", body).forEach(function (b) {
      b.onclick = function () {
        var g = d.concepts[+b.dataset.concept]; if (!g) return;
        O.mistakesSession(null, { days: Math.max(nb.days, 90), cids: g.cids, title: "Concept: " + g.label });
      };
    });
    $$("[data-open]", body).forEach(function (b) { b.onclick = function () { O.go("browse", { q: "cid:" + b.dataset.open }); }; });
    $$("[data-note]", body).forEach(function (ta) {
      /** @type {number} */ var tm;
      function store() { clearTimeout(tm); O.mistakeNote(+ta.dataset.note, ta.value); O.save(); }
      ta.oninput = function () { clearTimeout(tm); tm = setTimeout(store, 600); };
      ta.onblur = store;
    });
  };

  function css() {
    if (D.getElementById("osr-nb-css")) return;
    var s = D.createElement("style"); s.id = "osr-nb-css";
    s.textContent = "@layer oni, app, card, ui;\n@layer app {\n" + [
      ".osr-nb { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); grid-template-areas: 'head head' 'list concepts'; gap: 16px; align-items: start; }",
      ".osr-nb-head { grid-area: head; } .osr-nb-list { grid-area: list; } .osr-nb-concepts { grid-area: concepts; }",
      ".osr-nb-head .osr-actions { margin: 0; flex-wrap: wrap; }",
      ".osr-nb-filters { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: flex-end; margin-top: 8px; }",
      ".osr-nb-filters .osr-field { margin: 0; min-width: 150px; } .osr-nb-filters .osr-field:last-child { flex: 1 1 200px; }",
      ".osr-nb-clist { list-style: none; margin: 8px 0 0; padding: 0; }",
      ".osr-nb-clist li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 0; border-top: 1px solid var(--rf-line); min-height: 44px; }",
      ".osr-nb-clist li:first-child { border-top: 0; }",
      ".osr-nb-clist div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }",
      ".osr-nb-clist b { text-transform: capitalize; }",
      ".osr-nb-cards { list-style: none; margin: 8px 0 0; padding: 0; }",
      ".osr-nb-card { padding: 12px 0; border-top: 1px solid var(--rf-line); display: flex; flex-direction: column; gap: 6px; }",
      ".osr-nb-card:first-child { border-top: 0; }",
      ".osr-nb-top { display: flex; align-items: flex-start; gap: 10px; }",
      ".osr-nb-front { flex: 1 1 auto; min-width: 0; text-align: left; border: 0; background: none; padding: 6px 8px; margin: -6px -8px; border-radius: 8px; color: inherit; font: inherit; font-weight: 600; cursor: pointer; user-select: text; min-height: 36px; }",
      "@media (hover:hover) and (pointer:fine) { .osr-nb-front:hover { background: var(--rf-row-hover); } }",
      ".osr-nb-front:focus-visible { outline: 2px solid var(--rf-accent); outline-offset: 2px; }",
      ".osr-nb-tag { font-weight: 600; color: var(--rf-again, var(--rf-ink-strong)); }",
      ".osr-nb-note { display: flex; flex-direction: column; gap: 4px; }",
      ".osr-nb-note textarea { width: 100%; box-sizing: border-box; resize: vertical; min-height: 44px; font: inherit; font-size: 13.5px; padding: 8px 10px; border-radius: var(--rf-radius-sm, 8px); border: 1px solid var(--rf-line); background: var(--rf-surface, transparent); color: inherit; }",
      ".osr-nb-note textarea:focus-visible { outline: 2px solid var(--rf-accent); outline-offset: 1px; }",
      ".osr-nb .osr-gaps { margin: 0; }",
      "@media (max-width: 900px) { .osr-nb { grid-template-columns: 1fr; grid-template-areas: 'head' 'concepts' 'list'; } }"
    ].join("\n") + "\n}";
    D.head.appendChild(s);
  }
})(window);
