/* Socratic Review — UI for Daily plan, Backlog rescue, Priorities, Monthly FSRS check,
   Incremental reading, Photo/transcript import, One-fact-per-card warning, Tutor audit,
   Review report, CMRR optimal retention, Concept review, Welcome guide & Study reminders.
   Runs inside each view frame after tabs.js / tabsx.js / look.js / progress.js / exam.js. */
(function (W) {
  "use strict";
  var host = W;
  var O = host && host.OSR, T = W.OSRTabs;
  if (!O || !T || !T._ || !O.studyLab) return;
  var K = O.K, S = O.studyLab, esc = K.esc, D = W.document, H = T._;
  var $ = H.$, $$ = H.$$, el = H.el, plural = H.plural, modal = H.modal, closeModal = H.closeModal, save = H.save, TABS = H.TABS;
  var col = function () { return /** @type {OSRCol} */ (O.col); };

  H.TITLES.reading = "Reading";

  function downloadJson(/** @type {string} */ name, obj) {
    var text = JSON.stringify(obj, null, 2);
    if (H.download) { H.download(name, text, "application/json"); return; }
    var blob = new Blob([text], { type: "application/json" });
    var u = URL.createObjectURL(blob), a = D.createElement("a");
    a.href = u; a.download = name; D.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 5000);
    T.toast("Exported " + name + ".");
  }

  function deckOptionsHtml(/** @type {number} */ selectedDid) {
    return col().decksSorted().filter(function (d) { return !d.dyn; }).map(function (d) {
      return '<option value="' + d.id + '"' + (+selectedDid === d.id ? " selected" : "") + ">" + esc(d.name) + "</option>";
    }).join("");
  }

  // ------------------------------------------------------------ Welcome guide (4 steps + 5 starter cards)
  function showWelcomeGuide() {
    var step = 0;
    var steps = [
      { title: "Study with FSRS-6", body: "Neurogenesis schedules every card with FSRS-6 spaced repetition. Rate each card honestly (Again, Hard, Good, Easy), use Daily plan when short on time, or set an Exam date to peak on exam day." },
      { title: "Think with the Socratic Tutor", body: "Press T during any review to talk through an answer. Ask for a hint or click Go deeper to test your understanding from a new angle. Offline hints work even without AI configured." },
      { title: "Read, scan and practise exams", body: "Use Reading to work through long articles paragraph by paragraph, import lecture captions (.srt/.vtt) or scan textbook photos, and sit timed practice papers in Exam." },
      { title: "Start your library", body: "Import an Anki deck, sync with Anki, or add five starter Socratic cards right now to try the reviewer and tutor." }
    ];
    var d = modal('<div class="osr-welcome"></div>');
    function draw() {
      var st = steps[step], box = $(".osr-welcome", d);
      box.innerHTML =
        '<div class="osr-welcome-dots">' + steps.map(function (_, i) { return '<span class="' + (i === step ? "on" : "") + '"></span>'; }).join("") + "</div>" +
        '<p class="dim small">Step ' + (step + 1) + " of " + steps.length + "</p>" +
        "<h2>" + esc(st.title) + "</h2><p>" + esc(st.body) + "</p>" +
        '<div class="osr-actions">' +
          (step > 0 ? '<button type="button" class="osr-btn" data-x="prev">Back</button>' : '<button type="button" class="osr-btn" data-x="skip">Skip</button>') +
          (step === steps.length - 1
            ? '<button type="button" class="osr-btn" data-x="starters">Add 5 starter cards</button><button type="button" class="osr-btn primary" data-x="done">Start studying</button>'
            : '<button type="button" class="osr-btn primary" data-x="next">Next</button>') +
        "</div>";
      var prev = $('[data-x="prev"]', box), next = $('[data-x="next"]', box), skip = $('[data-x="skip"]', box), done = $('[data-x="done"]', box), stBtn = $('[data-x="starters"]', box);
      function markSeen() { O.settings().welcomeSeen = true; col().touch(); save(); }
      if (prev) prev.onclick = function () { step--; draw(); };
      if (next) next.onclick = function () { step++; draw(); };
      if (skip) skip.onclick = function () { markSeen(); closeModal(); };
      if (done) done.onclick = function () { markSeen(); closeModal(); };
      if (stBtn) stBtn.onclick = function () {
        var res = S.addStarterCards(col());
        markSeen(); save(); closeModal();
        T.toast(res.added ? "Added " + plural(res.added, "starter card") + "." : "Starter cards are already in your library.");
        O.go("home", {});
      };
    }
    draw();
  }
  T.showWelcomeGuide = showWelcomeGuide;

  // ------------------------------------------------------------ Concept review modal
  function showConceptPicker(/** @type {number} */ initialDid) {
    var C = col();
    var selDids = initialDid ? [+initialDid] : [];
    var d = modal('<h2>Concept review</h2><p class="dim small">Tick one or more decks (or leave unticked for all visible decks) to study every active card for a topic, spec point or tag together, then return to your normal mixed queue.</p>' +
      '<div data-x="dtick" style="margin:10px 0;"></div>' +
      '<div class="osr-concept-list" data-x="list"></div><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Close</button></div>', { wide: true });
    $('[data-x="no"]', d).onclick = closeModal;
    var tickBox = $('[data-x="dtick"]', d), listBox = $('[data-x="list"]', d);
    function draw() {
      /** @type {any[]} */ var items = [];
      if (!selDids.length) {
        items = S.concepts(C, 0);
      } else if (selDids.length === 1) {
        items = S.concepts(C, selDids[0]);
      } else {
        var merged = /** @type {Record<string, any>} */ ({});
        selDids.forEach(function (did) {
          S.concepts(C, did).forEach(function (g) {
            var key = g.kind + ":" + g.key;
            if (!merged[key]) merged[key] = { kind: g.kind, key: g.key, label: g.label, cids: [] };
            g.cids.forEach(function (/** @type {number} */ cid) { if (merged[key].cids.indexOf(cid) < 0) merged[key].cids.push(cid); });
          });
        });
        items = Object.keys(merged).map(function (k) {
          var g = merged[k];
          g.count = g.cids.length;
          return g;
        }).sort(function (a, b) { return b.count - a.count; });
      }
      if (!items.length) {
        listBox.innerHTML = '<p class="dim small">No spec points, subdecks or tags found in the selected decks yet. Add Spec points in Stats or tag your cards.</p>';
        return;
      }
      listBox.innerHTML = items.slice(0, 40).map(function (g, i) {
        return '<div class="osr-concept-row"><div><b>' + esc(g.label) + '</b><div class="dim small">' + plural(g.count, "card") + (g.recall != null ? " · " + g.recall + "% recall" : "") + "</div></div>" +
          '<button type="button" class="osr-btn primary small" data-ci="' + i + '">Study concept</button></div>';
      }).join("");
      $$("[data-ci]", listBox).forEach(function (b) {
        b.onclick = function () {
          var g = items[+b.dataset.ci];
          closeModal();
          var targetDid = selDids[0] || (C.card[g.cids[0]] ? (C.card[g.cids[0]].odid || C.card[g.cids[0]].did) : 1);
          O.customSession(targetDid, g.cids, { concept: g.label });
        };
      });
    }
    if (S.deckTicklist) {
      S.deckTicklist(tickBox, {
        col: C, selected: selDids, includeSubdecks: true, showSubToggle: false, maxHeight: "170px", emptyLabel: "All visible decks",
        onChange: function (st) { selDids = st.dids; draw(); }
      });
    }
    draw();
  }
  T.showConceptPicker = showConceptPicker;

  // ------------------------------------------------------------ Home: Daily plan, Backlog rescue, Mobile tasks, Monthly opt banner, Priorities
  function enhanceHome() {
    var home = $("center.ba-home");
    if (!home) return;
    var C = col(), st = O.settings();
    // Home refreshes after every save and sync step: rebuild only when the
    // collection, the day or the banner has changed, and keep the plan open.
    var key = [C.gen, K.today(), st.optSuggestion ? st.optSuggestion.confId + "." + st.optSuggestion.at : 0, st.dailyPlanMinutes || 20].join(":");
    if (home.__osrExtras === key && home.__osrExtrasCol === C && $(".osr-plan-card", home)) return;
    home.__osrExtras = key; home.__osrExtrasCol = C;
    var wasOpen = !!$(".osr-plan-details[open]", home);

    // Remove previous injected sections on refresh
    $$(".osr-home-extra", home).forEach(function (x) { x.remove(); });

    // Monthly optimiser suggestion banner (if ready)
    if (st.optSuggestion && st.optSuggestion.w) {
      var sg = st.optSuggestion;
      var banner = el('<section class="osr-card-panel osr-home-extra osr-opt-banner"><div class="osr-row"><div><b>Monthly FSRS check ready</b><div class="dim small">' +
        esc(sg.confName || "Default") + " · " + plural(sg.items, "review") + " · loss " + sg.before.toFixed(4) + " → " + sg.after.toFixed(4) + '</div></div>' +
        '<div class="osr-actions"><button type="button" class="osr-btn primary small" data-x="apply">Apply weights</button><button type="button" class="osr-btn small" data-x="dismiss">Dismiss</button></div></div></section>');
      $('[data-x="apply"]', banner).onclick = function () {
        var more = S.resolveOptSuggestion(C, true); save(); banner.remove();
        T.toast("Fitted FSRS weights applied to " + (sg.confName || "this preset") + "." + (more ? " Another preset has a suggestion too." : ""));
        if (more) O.go("home", {});
      };
      $('[data-x="dismiss"]', banner).onclick = function () { var more = S.resolveOptSuggestion(C, false); save(); banner.remove(); if (more) O.go("home", {}); };
      home.prepend(banner);
    }

    // Put the full available pool, time picker, backlog rescue and quick tools
    // behind one clean disclosure inside the unified Today panel.
    var plan = S.planSummary(C, st.dailyPlanMinutes || 20);
    var overdueN = S.overdueCount(C);
    var reading = S.readings(C).filter(function (r) { return S.currentPassage(r); }).length;
    var slot = $(".osr-todaycard .osr-today-slot", home);
    var panel = el('<div class="osr-home-extra osr-plan-card' + (slot ? ' osr-plan-inline' : ' osr-card-panel') + '">' +
      '<details class="osr-plan-details"' + (wasOpen ? " open" : "") + '>' +
        '<summary><span>Plan options and all cards (' + plural(plan.totalAvailable, "card") + " · ~" + plan.totalMinutes + ' min)</span>' +
        (overdueN > 1 ? '<span class="osr-pill warn">' + overdueN + ' overdue</span>' : '') + '</summary>' +
        '<div class="osr-plan-body">' +
          '<div class="osr-row"><label class="osr-field narrow"><span>I have (minutes)</span><input type="number" min="5" max="180" step="5" value="' + plan.minutes + '" data-x="mins"></label>' +
          '<button type="button" class="osr-btn primary" data-x="startPlan"' + (plan.count ? "" : " disabled") + '>Start ' + plan.minutes + ' min</button></div>' +
          '<p class="dim small" data-x="planNote">' + plural(plan.count, "card") + ' fit · about ' + plan.secondsPerCard + 's per answer. Learning cards come first, then priorities.</p>' +
          (overdueN > 1
            ? '<hr class="osr-sep"><div class="osr-row"><label class="osr-field narrow"><span>Spread overdue</span><input type="number" min="1" max="' + overdueN + '" value="' + Math.min(50, overdueN) + '" data-x="spCount"></label>' +
              '<label class="osr-field narrow"><span>Over days</span><input type="number" min="2" max="30" value="7" data-x="spDays"></label>' +
              '<button type="button" class="osr-btn" data-x="spPreview">Preview backlog rescue</button></div>'
            : '') +
          '<div class="osr-actions left osr-home-quick" style="margin-top:8px;">' +
            '<button type="button" class="osr-btn small" data-x="goRead">Reading' + (reading ? " (" + reading + ")" : "") + '</button>' +
            '<button type="button" class="osr-btn small" data-x="goConcept">Concept review</button>' +
          '</div>' +
        '</div>' +
      '</details>' +
    '</div>');
    if (slot) { slot.innerHTML = ""; slot.appendChild(panel); }
    else { var charts = $(".ba-practice, .ba-analytics", home); if (charts) charts.before(panel); else home.appendChild(panel); }

    var minsIn = $('[data-x="mins"]', panel), startBtn = $('[data-x="startPlan"]', panel), planNote = $('[data-x="planNote"]', panel);
    function updatePlanUI() {
      var m = Math.max(5, Math.min(180, +minsIn.value || 20));
      st.dailyPlanMinutes = m;
      home.__osrExtras = [C.gen, K.today(), st.optSuggestion ? st.optSuggestion.confId + "." + st.optSuggestion.at : 0, m].join(":");
      var p = S.planSummary(C, m);
      startBtn.textContent = "Start " + m + " min";
      startBtn.disabled = !p.count;
      planNote.textContent = plural(p.count, "card") + " fit · about " + p.secondsPerCard + "s per answer. Learning cards come first, then priorities.";
      var topBtn = $(".osr-todaycard [data-start-plan]", home);
      var topH = $(".osr-todaycard .osr-today-h", home);
      if (topBtn) { topBtn.dataset.startPlan = String(m); topBtn.textContent = "Start " + m + " min"; }
      if (topH && p.count) topH.textContent = plural(p.count, "card") + " fit in " + m + " min";
      return p;
    }
    minsIn.oninput = updatePlanUI;
    startBtn.onclick = function () {
      var p = S.dailyPlan(C, updatePlanUI().minutes);
      if (!p.cards.length) return;
      var firstDid = p.cards[0].odid || p.cards[0].did;
      O.customSession(firstDid, p.cards.map(function (c) { return c.id; }), { title: "Daily plan (" + p.minutes + " min)" });
    };
    var spBtn = $('[data-x="spPreview"]', panel);
    if (spBtn) spBtn.onclick = function () {
      var cnt = +$('[data-x="spCount"]', panel).value || overdueN;
      var days = +$('[data-x="spDays"]', panel).value || 7;
      var prev = S.previewSpread(C, cnt, days);
      var t = K.today();
      var dayLines = Object.keys(prev.byDay).map(Number).sort(function (a, b) { return a - b; }).map(function (dk) {
        var delta = dk - t;
        return "<li>+" + delta + " day" + (delta === 1 ? "" : "s") + ": <b>" + plural(prev.byDay[dk], "card") + "</b></li>";
      }).join("");
      var m = modal('<h2>Backlog rescue preview</h2><p>Reschedule <b>' + plural(prev.count, "overdue review") + '</b> over ' + prev.days + ' days? Memory state and ratings stay unchanged; cards with exam dates stay before exam day.</p>' +
        '<ul class="osr-spread-list">' + dayLines + '</ul>' +
        '<div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Spread reviews</button></div>');
      $('[data-x="no"]', m).onclick = closeModal;
      $('[data-x="go"]', m).onclick = function () {
        var n = S.applySpread(C, prev);
        save(); closeModal();
        O.go("home", {});
        T.toast("Spread " + plural(n, "overdue review") + " over " + prev.days + " days.", "", { label: "Undo", fn: function () {
          var back = S.undoSpread(C, prev); save();
          T.toast(plural(back, "review") + " back on " + (back === 1 ? "its" : "their") + " old due date" + (back === 1 ? "" : "s") + ".");
          O.go("home", {});
        } });
      };
    };
    $('[data-x="goRead"]', panel).onclick = function () { O.go("reading", {}); };
    $('[data-x="goConcept"]', panel).onclick = function () { showConceptPicker(0); };

    // Compact Home tasks widget for narrow screens (desktop already shows sidebar tasks)
    var tasksPanel = el('<section class="osr-card-panel osr-home-extra osr-home-tasks"><h3>Tasks</h3><form data-x="tf"><input type="text" placeholder="Add a study task…" maxlength="200" data-x="ti"><button type="submit" class="osr-btn small">Add</button></form><ul class="osr-task-list" data-x="tl"></ul></section>');
    home.appendChild(tasksPanel);
    function renderHomeTasks() {
      var list = C.d.tasks || [], ul = $('[data-x="tl"]', tasksPanel);
      if (!list.length) { ul.innerHTML = '<li class="dim small">No tasks yet.</li>'; return; }
      ul.innerHTML = list.map(function (t) {
        return '<li class="' + (t.done ? "done" : "") + '"><label><input type="checkbox" data-tid="' + esc(t.id) + '"' + (t.done ? " checked" : "") + '> <span>' + esc(t.text) + '</span></label><button type="button" class="osr-link small" data-tdel="' + esc(t.id) + '" aria-label="Remove">' + W.OSRIcon("x") + '</button></li>';
      }).join("");
      $$("[data-tid]", ul).forEach(function (cb) { cb.onchange = function () { O.cmd("task-toggle:" + cb.dataset.tid); renderHomeTasks(); }; });
      $$("[data-tdel]", ul).forEach(function (b) { b.onclick = function () { O.cmd("task-remove:" + b.dataset.tdel); renderHomeTasks(); }; });
    }
    $('[data-x="tf"]', tasksPanel).onsubmit = function (/** @type {Event} */ e) {
      e.preventDefault();
      var inp = $('[data-x="ti"]', tasksPanel), v = inp.value.trim();
      if (!v) return;
      inp.value = "";
      O.cmd("task-add:" + encodeURIComponent(v));
      renderHomeTasks();
    };
    renderHomeTasks();

    // Priority pills next to decks with non-default priority
    var priMap = st.deckPriorities || {};
    $$("#decktree tr[data-did], #decktree [data-did], .ad-list-row[data-did]", home).forEach(function (row) {
      var did = +row.dataset.did, p = priMap[did];
      if (!p || p === 3 || row.querySelector(".osr-pri-tag")) return;
      var nameEl = row.querySelector(".ad-list-name, .deck, a, .ba-deck-name") || row.firstElementChild;
      if (nameEl) {
        var b = D.createElement("span");
        b.className = "osr-pri-tag p" + p;
        b.textContent = "P" + p;
        b.title = "Priority " + p + " (1 is highest)";
        nameEl.appendChild(b);
      }
    });

    // The first-run tour (oni/modules/tour.js) is the only welcome: it opens once from applyChrome.
  }

  // ------------------------------------------------------------ Reading tab (Incremental reading)
  var readState = /** @type {Record<string, any>} */ ({ adding: false, archive: false, openId: null, drafts: {} });
  TABS.reading = function (/** @type {HTMLElement} */ body, args, tools) {
    var C = col(), all = S.readings(C);
    tools.innerHTML = '<button type="button" class="osr-btn primary" data-x="toggleAdd">' + (readState.adding ? "Cancel" : "Add source") + '</button>' +
      '<button type="button" class="osr-btn' + (readState.archive ? " on" : "") + '" data-x="toggleArch">' + (readState.archive ? "Showing finished" : "Finished") + '</button>';
    $('[data-x="toggleAdd"]', tools).onclick = function () { readState.adding = !readState.adding; T.mount("reading", {}); };
    $('[data-x="toggleArch"]', tools).onclick = function () { readState.archive = !readState.archive; T.mount("reading", {}); };

    var html = "";
    if (readState.adding || !all.length) {
      html += '<section class="osr-card-panel"><h3>Read a paragraph at a time</h3>' +
        '<div class="osr-row"><label class="osr-field"><span>Title</span><input type="text" data-r="title" placeholder="Chapter 4: Enzymes"></label>' +
        '<label class="osr-field"><span>Source or URL (optional)</span><input type="text" data-r="source" placeholder="Textbook p. 84"></label></div>' +
        '<div class="osr-row"><label class="osr-field"><span>Deck</span><select data-r="did">' + deckOptionsHtml(C.d.conf.curDeck) + '</select></label>' +
        '<label class="osr-field narrow"><span>Priority (1 highest)</span><select data-r="pri">' + [1, 2, 3, 4, 5].map(function (p) { return '<option value="' + p + '"' + (p === 3 ? " selected" : "") + '>P' + p + '</option>'; }).join("") + '</select></label></div>' +
        '<div class="osr-actions left"><label class="osr-btn">Import a recording, transcript or photo…<input type="file" accept=".txt,.md,.srt,.vtt,image/*,audio/*,video/*" data-r="file" hidden></label><span class="dim small" data-r="fstat"></span></div>' +
        '<label class="osr-field"><span>Text (separate paragraphs with blank lines)</span><textarea rows="7" data-r="text" placeholder="Paste an article, notes, or import a recording, .srt/.vtt transcript or page photo…"></textarea></label>' +
        '<div class="osr-actions left"><button type="button" class="osr-btn primary" data-r="save">Save to reading inbox</button></div></section>';
    }

    var t = K.today();
    var list = all.filter(function (r) { return (S.currentPassage(r) == null) === readState.archive; }).sort(function (a, b) {
      var da = (a.due || 0) <= t ? 0 : 1, db = (b.due || 0) <= t ? 0 : 1;
      if (da !== db) return da - db;
      return (a.priority || 3) - (b.priority || 3) || (a.due || 0) - (b.due || 0);
    });

    if (!list.length && all.length) {
      html += '<p class="dim">' + (readState.archive ? "No finished readings yet." : "All readings finished. Click Finished to review them or Add source for new material.") + "</p>";
    }

    list.forEach(function (r) {
      var ps = S.passages(r), cur = S.currentPassage(r), open = readState.openId === r.id;
      var pct = ps.length ? Math.round(Math.min(ps.length, r.cursor || 0) * 100 / ps.length) : 100;
      html += '<section class="osr-card-panel osr-read-item" data-rid="' + esc(r.id) + '">' +
        '<div class="osr-row"><button type="button" class="osr-link osr-read-head" data-open="' + esc(r.id) + '"><b>' + esc(r.title) + '</b>' +
        ' <span class="osr-pri-tag p' + (r.priority || 3) + '">P' + (r.priority || 3) + '</span>' +
        ' <span class="dim small">' + Math.min(r.cursor || 0, ps.length) + " / " + ps.length + " paragraphs" + ((r.due || 0) > t ? " · postponed +" + (r.due - t) + "d" : "") + '</span></button>' +
        '<div class="osr-actions"><select aria-label="Priority" data-rpri="' + esc(r.id) + '">' + [1, 2, 3, 4, 5].map(function (p) { return '<option value="' + p + '"' + ((r.priority || 3) === p ? " selected" : "") + '>P' + p + '</option>'; }).join("") + '</select>' +
        '<button type="button" class="osr-btn small" data-rrestart="' + esc(r.id) + '">Restart</button>' +
        '<button type="button" class="osr-btn small danger" data-rdel="' + esc(r.id) + '">Remove</button></div></div>' +
        '<div class="osr-read-bar"><i style="width:' + pct + '%"></i></div>';
      if (open) {
        if (cur) {
          html += '<div class="osr-read-passage">' + (r.source ? '<div class="dim small">' + esc(r.source) + '</div>' : '') +
            '<p class="osr-read-text">' + esc(cur) + '</p>' +
            '<div class="osr-row"><input type="text" data-phrase="' + esc(r.id) + '" aria-label="Phrase to hide" placeholder="Select a phrase above, or type it, to hide as a cloze…">' +
            '<button type="button" class="osr-btn" data-cloze="' + esc(r.id) + '">Make cloze</button></div>' +
            '<div class="osr-actions left">' +
              '<button type="button" class="osr-btn" data-wcard="' + esc(r.id) + '">Write card</button>' +
              '<button type="button" class="osr-btn" data-gencards="' + esc(r.id) + '">Generate cards</button>' +
              '<button type="button" class="osr-btn" data-postpone="' + esc(r.id) + '">Postpone 1 day</button>' +
              '<button type="button" class="osr-btn primary" data-nextp="' + esc(r.id) + '">' + ((r.cursor || 0) + 1 >= ps.length ? "Finish" : "Next paragraph") + '</button>' +
            '</div><div data-drafts="' + esc(r.id) + '"></div></div>';
        } else {
          html += '<div class="osr-read-passage"><p class="dim small">Finished reading.</p><p class="osr-read-text">' + esc(r.text.slice(0, 1500)) + (r.text.length > 1500 ? "…" : "") + '</p></div>';
        }
      }
      html += '</section>';
    });
    body.innerHTML = html;

    // Wire add form
    var fileIn = $('[data-r="file"]', body);
    if (fileIn) fileIn.onchange = function () {
      var f = fileIn.files && fileIn.files[0]; if (!f) return;
      var stat = $('[data-r="fstat"]', body), ta = $('[data-r="text"]', body), ti = $('[data-r="title"]', body);
      stat.textContent = "Reading " + f.name + "…";
      S.importSourceFile(f, stat).then(function (/** @type {string} */ txt) {
        ta.value = (ta.value ? ta.value + "\n\n" : "") + txt;
        if (!ti.value.trim()) ti.value = f.name.replace(/\.[^.]+$/, "");
        stat.textContent = "Imported " + f.name + ".";
      }, function (e) { stat.textContent = (e && e.message) || "Couldn't read file."; });
      fileIn.value = "";
    };
    var saveBtn = $('[data-r="save"]', body);
    if (saveBtn) saveBtn.onclick = function () {
      var title = $('[data-r="title"]', body).value.trim(), text = $('[data-r="text"]', body).value.trim();
      if (!title || !text) { T.toast("Enter a title and some text.", "error"); return; }
      var item = S.addReading(C, { title: title, source: $('[data-r="source"]', body).value, text: text, did: +$('[data-r="did"]', body).value, priority: +$('[data-r="pri"]', body).value });
      save(); readState.adding = false; readState.archive = false; readState.openId = item.id;
      T.toast("Saved to reading inbox.");
      T.mount("reading", {});
    };

    // Wire reading list controls
    $$("[data-open]", body).forEach(function (b) { b.onclick = function () { readState.openId = readState.openId === b.dataset.open ? null : b.dataset.open; T.mount("reading", {}); }; });
    $$("[data-rpri]", body).forEach(function (s) { s.onchange = function () { S.setReadingPriority(C, s.dataset.rpri, +s.value); save(); T.mount("reading", {}); }; });
    $$("[data-rrestart]", body).forEach(function (b) {
      b.onclick = function () {
        var r = all.filter(function (x) { return x.id === b.dataset.rrestart; })[0];
        if (r) { r.cursor = 0; r.due = 0; C.touch(); save(); readState.archive = false; readState.openId = r.id; T.mount("reading", {}); }
      };
    });
    $$("[data-rdel]", body).forEach(function (b) {
      b.onclick = function () { T.confirm("Remove reading?", "Cards you already made stay in your decks.", "Remove", function () { S.removeReading(C, b.dataset.rdel); save(); T.mount("reading", {}); }, true); };
    });
    // Select words in the paragraph to fill the cloze box (mouse, touch or keyboard).
    // One listener for the page, found again through the selection itself.
    if (!readState.selHook) {
      readState.selHook = true;
      D.addEventListener("selectionchange", function () {
        var sel = W.getSelection && W.getSelection();
        if (!sel || sel.isCollapsed || !sel.anchorNode) return;
        var node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentNode;
        var pEl = node instanceof W.Element && node.closest(".osr-read-text");
        if (!pEl || !pEl.contains(sel.focusNode)) return;
        var item = pEl.closest("[data-rid]"), inp = item && D.querySelector('[data-phrase="' + item.getAttribute("data-rid") + '"]');
        var txt = sel.toString().replace(/\s+/g, " ").trim();
        if (inp && "value" in inp && txt) inp.value = txt;
      });
    }
    $$("[data-cloze]", body).forEach(function (b) {
      b.onclick = function () {
        var r = all.filter(function (x) { return x.id === b.dataset.cloze; })[0];
        var phrase = $('[data-phrase="' + b.dataset.cloze + '"]', body).value;
        try {
          S.makeClozeFromPassage(C, r, phrase); save();
          $('[data-phrase="' + b.dataset.cloze + '"]', body).value = "";
          T.toast("Cloze card created and linked to source.");
        } catch (e) { T.toast(e.message, "error"); }
      };
    });
    $$("[data-wcard]", body).forEach(function (b) {
      b.onclick = function () {
        var r = all.filter(function (x) { return x.id === b.dataset.wcard; })[0];
        if (r) O.go("add", { did: r.did, mode: "claude", point: r.title });
      };
    });
    $$("[data-postpone]", body).forEach(function (b) { b.onclick = function () { S.postponeReading(C, b.dataset.postpone, 1); save(); T.toast("Postponed one day."); T.mount("reading", {}); }; });
    $$("[data-nextp]", body).forEach(function (b) { b.onclick = function () { S.advanceReading(C, b.dataset.nextp); save(); T.mount("reading", {}); }; });
    $$("[data-gencards]", body).forEach(function (b) {
      b.onclick = function () {
        var r = all.filter(function (x) { return x.id === b.dataset.gencards; })[0];
        var p = r && S.currentPassage(r); if (!p) return;
        var out = $('[data-drafts="' + r.id + '"]', body);
        b.disabled = true; out.innerHTML = '<p class="dim small">Generating verified cards from this passage…</p>';
        var prompt = S.rules + ' Write up to 6 atomic flashcards strictly supported by PASSAGE. Include exact source quote in "evidence". JSON only: {"cards":[{"question":"...","answer":"...","evidence":"exact quote"}]}\n\nPASSAGE\n' + p;
        O.ask(prompt, "complex").then(function (res) {
          b.disabled = false;
          var cards = (res && Array.isArray(res.cards) ? res.cards : []).filter(function (x) { return x && x.question && x.answer && S.verified(p, x.evidence); });
          if (!cards.length) { out.innerHTML = '<p class="dim small">No cards with matching quotes returned. Try Make cloze or Write card.</p>'; return; }
          var src = S.source ? S.source(C, r.did || 1, r.text) : null;
          out.innerHTML = cards.map(function (c, i) {
            return '<div class="osr-read-draft"><b>' + esc(c.question) + '</b><p>' + esc(c.answer) + '</p><small class="dim">“' + esc(c.evidence) + '”</small>' +
              '<div class="osr-actions left"><button type="button" class="osr-btn primary small" data-keep="' + i + '">Save card</button></div></div>';
          }).join("");
          $$("[data-keep]", out).forEach(function (kb) {
            kb.onclick = function () {
              var item = cards[+kb.dataset.keep], m = C.d.models.socratic, note;
              // a Socratic Card when the collection has the type: the source and quote travel with it
              if (m) note = C.addNote("socratic", m.fields.map(function (f) {
                return f === "Front" ? K.esc(item.question) : f === "Answer" ? K.esc(item.answer) : f === "Source" ? K.esc(r.title + (r.source ? " · " + r.source : "") + " — “" + item.evidence + "”") : "";
              }), r.did || 1, ["reading"]);
              else note = C.addNote("basic", [K.esc(item.question), K.esc(item.answer)], r.did || 1, ["reading"]);
              if (src) note.evidence = { id: src.id, name: r.title, passage: item.evidence };
              if (r.priority && r.priority !== 3 && C.cardsOf[note.id] && C.cardsOf[note.id][0]) S.setCardPriority(C, C.cardsOf[note.id][0], r.priority);
              save(); kb.textContent = "Saved"; kb.disabled = true;
            };
          });
        }, function (/** @type {Event} */ e) { b.disabled = false; out.innerHTML = '<p class="osr-exam-err">' + esc(O.askError(e)) + '</p>'; });
      };
    });
  };

  // ------------------------------------------------------------ Add tab: Transcript/Photo import + One-fact-per-card warning
  function enhanceAdd(body) {
    // 1. Photo / transcript import in Make with Claude and Sources
    var ta = $('[data-x="text"]', body) || $("textarea", body);
    // (Sources has its own file button, which reads transcripts and photos too: one button, not two.)
    if (ta && !body.querySelector(".osr-src-import") && !body.querySelector('[data-x="file"]')) {
      var bar = el('<div class="osr-actions left osr-src-import"><label class="osr-btn small">Import a recording, transcript or photo…<input type="file" accept=".txt,.md,.srt,.vtt,image/*,audio/*,video/*" hidden></label><span class="dim small" data-x="sstat"></span></div>');
      ta.parentNode.insertBefore(bar, ta);
      var inp = $("input", bar), stat = $('[data-x="sstat"]', bar);
      inp.onchange = function () {
        var f = inp.files && inp.files[0]; if (!f) return;
        stat.textContent = "Reading " + f.name + "…";
        S.importSourceFile(f, stat).then(function (/** @type {string} */ txt) {
          ta.value = (ta.value ? ta.value + "\n\n" : "") + txt;
          stat.textContent = "Added " + f.name + ".";
        }, function (e) { stat.textContent = (e && e.message) || "Couldn't read file."; });
        inp.value = "";
      };
    }
    // 2. Live "One fact per card" warning on Add/Write fields
    var flds = $$(".osr-fld", body);
    if (flds.length >= 2 && !body.querySelector(".osr-onefact-warn")) {
      var warn = el('<div class="osr-onefact-warn dim small" role="status"></div>');
      flds[1].parentNode.appendChild(warn);
      // which fields are the question and the answer depends on the note type
      function roles() {
        var sel = $('[data-x="mid"]', body), m = sel && col().d.models[sel.value];
        if (!m) return { q: 0, a: 1, cloze: false };
        var q = m.fields.findIndex(function (f) { return /^(Front|Text|Question)$/i.test(f); });
        var a = m.fields.findIndex(function (f) { return /^(Back|Answer)$/i.test(f); });
        return { q: q < 0 ? 0 : q, a: a < 0 ? 1 : a, cloze: !!m.cloze };
      }
      function checkLint() {
        var r = roles(), all = $$(".osr-fld", body), qf = all[r.q], af = all[r.a];
        var q = ((qf && qf.textContent) || "").trim(), a = ((af && af.textContent) || "").trim();
        if (r.cloze ? !q : !a) { warn.textContent = ""; return; }
        var issues = S.lint ? S.lint(q, a, [], { cloze: r.cloze }) : [];
        if (!r.cloze && a.length > 200 && issues.indexOf("Test one idea") < 0) issues.push("Answer is long — consider splitting into one fact per card");
        warn.textContent = issues.length ? "One fact per card: " + issues.join(" · ") + "." : "";
      }
      body.addEventListener("input", function (e) { if (e.target.closest && e.target.closest(".osr-fld")) checkLint(); });
      checkLint();
    }
  }

  // ------------------------------------------------------------ Deck options: Deck Priority + CMRR Optimal Retention
  function enhanceOptions(/** @type {HTMLElement} */ body, args) {
    var form = $("form.osr-opts", body);
    if (!form || form.querySelector(".osr-cmrr-row")) return;
    var C = col(), did = (args && args.did) || C.d.conf.curDeck || 1;
    var pri = S.deckPriority(C, did);
    var priSec = el('<section class="osr-card-panel"><h3>Deck priority</h3><div class="osr-row"><label class="osr-field"><span>Priority (1 is highest; sets the order of the daily plan and queue)</span><select data-x="dpri">' +
      [1, 2, 3, 4, 5].map(function (p) { return '<option value="' + p + '"' + (pri === p ? " selected" : "") + '>Priority ' + p + (p === 1 ? " (Highest)" : p === 3 ? " (Default)" : p === 5 ? " (Lowest)" : "") + '</option>'; }).join("") +
      '</select></label></div></section>');
    $('[data-x="dpri"]', priSec).onchange = function (e) { S.setDeckPriority(C, did, +e.target.value); save(); T.toast("Deck priority set to P" + e.target.value + "."); };
    form.insertBefore(priSec, form.firstChild);

    // CMRR button inside FSRS section
    var fsrsOut = $('[data-x="fsrs"]', form);
    var optBtn = $('[data-x="opt"]', form);
    if (optBtn && fsrsOut) {
      var cmrrBtn = el('<button type="button" class="osr-btn osr-cmrr-row">Compute optimal retention (CMRR)</button>');
      optBtn.parentNode.appendChild(cmrrBtn);
      cmrrBtn.onclick = function () {
        cmrrBtn.disabled = true;
        fsrsOut.textContent = "Simulating retention targets (70%–97%)…";
        setTimeout(function () {
          var r = S.cmrr(C, did);
          cmrrBtn.disabled = false;
          fsrsOut.innerHTML = 'Recommended retention: <b>' + r.optimalPct + '%</b> (~' + r.minutesOptimal + ' min/day, ' + r.costOptimal + 's per memorized card vs ' + r.costCurrent + 's at ' + r.currentPct + '%). ' +
            '<button type="button" class="osr-link" data-x="applyCmrr">Apply ' + r.optimalPct + '%</button>';
          $('[data-x="applyCmrr"]', fsrsOut).onclick = function () {
            var slider = $('[data-k="retention"]', form);
            if (slider) { slider.value = String(r.optimalPct); slider.dispatchEvent(new Event("input")); }
            T.toast("Set desired retention to " + r.optimalPct + "%. Click Save to keep it.");
          };
        }, 20);
      };
    }
  }

  // ------------------------------------------------------------ Stats: Concept review, Tutor vs self-rating audit, Review report
  function enhanceStats(/** @type {HTMLElement} */ body) {
    if (body.querySelector(".osr-report-panel") || body.querySelector(".osr-nb")) return;
    var C = col();

    // 1. Concept review card
    var conceptCard = el('<section class="osr-card-panel"><h3>Concept review</h3><p class="dim small">Study all active cards for one topic, spec point or tag together, then return to your normal mixed queue.</p><div class="osr-actions left"><button type="button" class="osr-btn" data-x="pickConcept">Choose a concept…</button></div></section>');
    $('[data-x="pickConcept"]', conceptCard).onclick = function () { showConceptPicker(0); };
    body.appendChild(conceptCard);

    // (The tutor vs self-rating audit lives in the Stats Tutor panel.)

    // 3. Review report (deck + date filter, 30-day recall periods, JSON export)
    var repCard = el('<section class="osr-card-panel osr-report-panel"><h3>Review report</h3>' +
      '<div class="osr-row">' +
        '<label class="osr-field"><span>Deck</span><select data-rp="did"><option value="0">All decks</option></select></label>' +
        '<label class="osr-field narrow"><span>Range</span><select data-rp="days"><option value="30">Last 30 days</option><option value="90" selected>Last 90 days</option><option value="365">Last year</option><option value="0">All time</option></select></label>' +
        '<button type="button" class="osr-btn" data-rp="export">Export JSON</button>' +
      '</div><div data-rp="out"></div></section>');
    body.appendChild(repCard);
    // hundreds of decks are hundreds of rows, so they wait until the screen is up
    setTimeout(function () { var s = $('[data-rp="did"]', repCard); if (s.isConnected) s.insertAdjacentHTML("beforeend", deckOptionsHtml(0)); }, 400);
    function drawReport() {
      var did = +$('[data-rp="did"]', repCard).value || 0;
      var days = +$('[data-rp="days"]', repCard).value || 0;
      var rep = S.reviewReport(C, { did: did || null, days: days || null });
      var out = $('[data-rp="out"]', repCard);
      if (!rep.totalReviews) { out.innerHTML = '<p class="dim small">No reviews in this range.</p>'; return rep; }
      out.innerHTML = '<p class="small"><b>' + plural(rep.totalReviews, "review") + '</b> · <b>' + rep.recallPct + '%</b> recall · ' + rep.minutes + ' min (' +
        'Again ' + rep.grades.again + ', Hard ' + rep.grades.hard + ', Good ' + rep.grades.good + ', Easy ' + rep.grades.easy + ')</p>' +
        '<table class="osr-rep-table"><thead><tr><th>30-day period</th><th>Reviews</th><th>Recall</th><th>Time</th></tr></thead><tbody>' +
        rep.periods.map(function (p) {
          return '<tr><td>' + esc(p.start) + ' → ' + esc(p.end) + '</td><td>' + p.reviews + '</td><td><b>' + p.recallPct + '%</b></td><td>' + p.minutes + ' min</td></tr>';
        }).join("") + '</tbody></table>';
      return rep;
    }
    $('[data-rp="did"]', repCard).onchange = drawReport;
    $('[data-rp="days"]', repCard).onchange = drawReport;
    $('[data-rp="export"]', repCard).onclick = function () {
      var rep = drawReport();
      downloadJson("socrates-report-" + new Date().toISOString().slice(0, 10) + ".json", rep);
    };
    drawReport();
  }

  // ------------------------------------------------------------ Settings: Monthly optimiser, Study reminders, Welcome guide
  function enhanceSettings(/** @type {HTMLElement} */ body) {
    if (body.querySelector(".osr-extra-settings")) return;
    var C = col(), st = O.settings();
    var hr = st.reminderHour != null ? +st.reminderHour : 17;
    var sec = el('<section class="osr-card-panel osr-extra-settings"><h3>Planning &amp; reminders</h3>' +
      '<label class="osr-check"><input type="checkbox" data-es="monthly"' + (st.monthlyOptimize ? " checked" : "") + '> Check once a month if your scheduling can be improved (it asks before changing anything)</label>' +
      '<div class="osr-actions left"><button type="button" class="osr-btn small" data-es="checkOpt">Run optimiser check now</button><span class="dim small" data-es="optMsg"></span></div>' +
      '<hr class="osr-sep">' +
      '<label class="osr-check"><input type="checkbox" data-es="rem"' + (st.reminders ? " checked" : "") + '> Study reminders when cards are due (Mac &amp; browser notifications)</label>' +
      '<div class="osr-row"><label class="osr-field narrow"><span>Reminder hour</span><select data-es="remHr">' +
      Array.from({ length: 24 }, function (_, h) { return '<option value="' + h + '"' + (h === hr ? " selected" : "") + '>' + (h < 10 ? "0" : "") + h + ':00</option>'; }).join("") +
      '</select></label><button type="button" class="osr-btn small" data-es="testRem">Test reminder</button></div>' +
      '<hr class="osr-sep">' +
      '<div class="osr-actions left"><button type="button" class="osr-btn small" data-es="welcome">Take the quick tour</button><button type="button" class="osr-btn small" data-es="starters">Add 5 starter cards</button></div>' +
      '</section>');
    var study = $('[data-settings-panel="Studying"]', body);
    (study || body).appendChild(sec);
    var content = $(".osr-tab-body", body);
    if (content && content._filterSettings) content._filterSettings();

    $('[data-es="monthly"]', sec).onchange = function (e) { st.monthlyOptimize = !!e.target.checked; C.touch(); save(); };
    $('[data-es="checkOpt"]', sec).onclick = function () {
      var msg = $('[data-es="optMsg"]', sec);
      msg.textContent = "Checking review history…";
      S.checkMonthlyOptimize(C, true).then(function (sg) {
        if (sg) {
          var offer = function (sg) {
            msg.textContent = "";
            msg.append((sg.confName || "Default") + ": improvement found (loss " + sg.before.toFixed(4) + " → " + sg.after.toFixed(4) + "). ");
            var b = el('<button type="button" class="osr-link" data-es="applyNow">Apply weights</button>');
            msg.appendChild(b);
            b.onclick = function () {
              var next = S.resolveOptSuggestion(C, true); save();
              if (next) offer(next); else msg.textContent = "Applied.";
            };
          };
          offer(sg);
        } else msg.textContent = "No improvement found (or fewer than 50 eligible reviews).";
      });
    };
    $('[data-es="rem"]', sec).onchange = function (e) {
      st.reminders = !!e.target.checked; C.touch(); save();
      if (st.reminders && typeof W.Notification === "function" && W.Notification.permission === "default") {
        try { W.Notification.requestPermission(); } catch (err) {}
      }
      if (S.reminders) S.reminders.start(O);
    };
    $('[data-es="remHr"]', sec).onchange = function (e) { st.reminderHour = +e.target.value; C.touch(); save(); if (S.reminders) S.reminders.notifyNative(C); };
    $('[data-es="testRem"]', sec).onclick = function () { if (S.reminders) S.reminders.fireNow(C, true); };
    $('[data-es="welcome"]', sec).onclick = function () { var On = (host && host.OSROnigiri) || W.OSROnigiri; if (On && On.openTour) On.openTour(); else showWelcomeGuide(); };
    $('[data-es="starters"]', sec).onclick = function () {
      var res = S.addStarterCards(C); save();
      T.toast(res.added ? "Added " + plural(res.added, "starter card") + "." : "Starter cards are already in your library.");
    };
  }

  // ------------------------------------------------------------ Reviewer: Priority badge & Concept review pill
  function enhanceReviewer(/** @type {OSRCard} */ card) {
    if (!card) return;
    var head = $(".ba-rv-head, .ba-rv-top") || D.body;
    var existing = $(".osr-rv-meta", head);
    if (existing) existing.remove();
    var C = col(), cp = S.cardPriority(C, card), dp = S.deckPriority(C, card.odid || card.did);
    var concept = O.review && O.review.concept;
    var meta = el('<span class="osr-rv-meta">' +
      (concept ? '<span class="osr-pill concept">Concept: ' + esc(concept) + '</span>' : '') +
      '<button type="button" class="osr-pri-tag p' + cp + '" title="Card priority P' + cp + ' (deck P' + dp + '). Click to change.">P' + cp + (dp !== 3 ? "·D" + dp : "") + '</button>' +
      '</span>');
    var priBtn = $("button", meta);
    priBtn.onclick = function () {
      var next = (cp % 5) + 1;
      S.setCardPriority(C, card, next); save();
      T.toast("Card priority set to P" + next + ".");
      enhanceReviewer(card);
    };
    var titleEl = $(".ba-rv-deck", head);
    if (titleEl && titleEl.parentNode) titleEl.parentNode.insertBefore(meta, titleEl.nextSibling);
    else head.appendChild(meta);
  }

  // ------------------------------------------------------------ Hook mount / refresh / newCard
  var origMount = T.mount;
  T.mount = function (/** @type {string} */ page, args) {
    origMount(page, args);
    var body = $("main.osr-tab");
    // Home's extras come from T.refresh, which mount has just run.
    if (page === "add" && body) {
      setTimeout(function () { enhanceAdd(body); }, 0);
      // Re-run when switching Add subtabs (Write / Make with Claude / Sources)
      if (!body.__osrAddObs) {
        body.__osrAddObs = true;
        body.addEventListener("click", function () { setTimeout(function () { enhanceAdd(body); }, 30); });
      }
    }
    else if (page === "options" && body) setTimeout(function () { enhanceOptions(body, args); }, 0);
    else if (page === "stats" && body) setTimeout(function () { enhanceStats(body); }, 0);
    else if (page === "settings" && body) setTimeout(function () { enhanceSettings(body); }, 0);
  };
  var origRefresh = T.refresh;
  T.refresh = function () {
    origRefresh();
    if (T.page === "home") enhanceHome();
  };
  var origNewCard = T.newCard;
  T.newCard = function (c) {
    origNewCard(c);
    enhanceReviewer(c);
  };
  if (T.page === "home") setTimeout(enhanceHome, 0);
})(window);
