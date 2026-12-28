// Continuous Scrollable Socratic Tutor + Corner Feedback Notification
// Replaces the full-screen per-card verdict view with:
//   1. One continuous scrollable conversation across all flashcards in the session
//   2. Compact inline rating strip when the tutor makes its judgement
//   3. A clickable corner notification + popover showing:
//      What you got right | Partially right | What you got wrong | What to improve

(function (win) {
  "use strict";
  var host = win;
  var app = host && host.OSR;
  var tabs = win.OSRTabs;
  if (!app || !tabs || !tabs._) return;

  var doc = win.document;
  var K = app.K;
  var esc = K.esc;
  var $ = tabs._.$;
  var save = tabs._.save;

  var GRADES = ["", "Again", "Hard", "Good", "Easy"];
  var GRADE_DESC = [
    "",
    "Not recalled this time — coming back soon.",
    "Recalled with hints or help.",
    "Solid recall with minor prompting.",
    "Fast, complete, and defended under pressure.",
  ];

  // Depth of understanding the tutor judged: 1 recall only, 2 explained why, 3 applied or defended.
  var DEPTH = ["", "Recall only: knew the fact, not yet why it holds", "Explained why in own words", "Applied to a new case or defended it"];

  // Icons from oni/icons.js, the app's one Lucide set (1.75 stroke).
  var MIC_SVG = win.OSRIcon("mic");
  var SPEAKER_SVG = win.OSRIcon("volume-2", { parts: ["", "w1", "w2"] });
  var SEND_SVG = win.OSRIcon("arrow-up");
  var CLOSE_SVG = win.OSRIcon("x");

  function fmtMd(text) {
    return esc(String(text || ""))
      .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
      .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![\w*])/g, "$1<em>$2</em>")
      .replace(/\n/g, "<br>");
  }

  function normList(val) {
    if (!val || val === "null" || val === "none") return [];
    if (Array.isArray(val)) {
      return val
        .map(function (x) { return String(x || "").trim(); })
        .filter(function (x) { return x && x.toLowerCase() !== "null" && x.toLowerCase() !== "none"; });
    }
    var s = String(val).trim();
    if (!s || s.toLowerCase() === "null" || s.toLowerCase() === "none") return [];
    return [s];
  }

  var _decEl = null;
  function decodeEntities(str) {
    var s = String(str || "");
    if (s.indexOf("&") < 0) return s;
    if (!_decEl) _decEl = doc.createElement("textarea");
    _decEl.innerHTML = s;
    return _decEl.value;
  }

  var _summaryCache = Object.create(null);
  function cardSummaryText(card) {
    var col = app.col;
    var note = col.note[card.nid];
    var cacheKey = card.id + ":" + ((note && note.mod) || 0) + ":" + (card.ord || 0);
    if (_summaryCache[cacheKey]) return _summaryCache[cacheKey];
    var model = col.d.models[note.mid] || {};
    var fields = model.fields || [];
    var getF = function (name) {
      var idx = fields.indexOf(name);
      return idx < 0 ? "" : decodeEntities(K.stripHtml(note.f[idx] || "")).replace(/\s+/g, " ").trim();
    };
    var res;
    var io = app.ioInfo ? app.ioInfo(card) : null;
    if (io) {
      res = { q: io.header || "Diagram", a: io.labels.length ? io.labels.join(" / ") : "(See the picture on the card.)" };
    } else if (getF("Front") && fields.indexOf("Answer") >= 0) {
      res = { q: getF("Front"), a: getF("Answer") };
    } else {
      var r = col.renderCard(card);
      var q = decodeEntities(K.stripHtml(r.qText || "")).replace(/\s+/g, " ").trim();
      var a = decodeEntities(K.stripHtml(r.aText || "")).replace(/\s+/g, " ").trim();
      if (q && a.indexOf(q) === 0) a = a.slice(q.length).trim();
      res = { q: q, a: a || "(See the card for media/answer)" };
    }
    _summaryCache[cacheKey] = res;
    return res;
  }

  function activeModelLabel() {
    const local = app.localModel && app.localModel();
    if (local) return local.model + " · local";
    var ai = host.OSRAI;
    var st = app.settings();
    if (ai && ai.getSelection) {
      // Say which provider answers, and say so when none is set up yet.
      if (ai.isAISetup && !ai.isAISetup(st)) return "AI not set up";
      if (st.aiPhoneHandoffOnly && ai.getEnabledProviders && !ai.getEnabledProviders(st).length) return "Copy & Paste mode";
      var sel = ai.getSelection(st);
      var pm = (ai.PROVIDERS || []).find(function (x) { return x.id === sel.provider; });
      var label = sel.model.label;
      if (pm && label.toLowerCase().indexOf(pm.label.toLowerCase()) !== 0) label = pm.label + " · " + label;
      return label + (app.lastModel && app.lastModel.indexOf("fallback") >= 0 ? " · fallback" : "");
    }
    return app.lastModel || "AI Tutor";
  }

  function ensureSession() {
    var rev = app.review;
    if (!rev) return null;
    if (!rev.tt) {
      rev.tt = {
        open: false,
        thread: [],       // Continuous session chat across all cards (no dividers)
        feedbacks: [],    // All card feedback breakdowns in this session
        cardCount: 0,
        renderedCount: 0,
        cur: null,        // Current card state: { cid, cardNum, turns, busy, err, done, rated, grade, feedbackIdx }
        reqSeq: 0,
        abortCtrl: null,
        notifVisible: false,
        notifIdx: -1,
        preserveNotif: false,
        pulseUntil: 0,
        autoTimer: null,
        pendingAutoEase: 0,
        drawerOpen: false,
        drawerIdx: -1,
        queueOpen: false,
        queueLimit: 15,
        expandedNextCid: null,
        lastQSig: "",
        lastFbSig: "",
      };
    }
    return rev.tt;
  }

  function abortInFlight(tt) {
    if (tt && tt.abortCtrl) {
      try { tt.abortCtrl.abort(); } catch {}
      tt.abortCtrl = null;
    }
  }

  function clearAutoTimer(tt) {
    if (tt && tt.autoTimer) {
      clearTimeout(tt.autoTimer);
      tt.autoTimer = null;
    }
    if (tt) tt.pendingAutoEase = 0;
  }

  function cardStateMeta(card) {
    if (!card) return { cls: "st-new", label: "Card", shortLabel: "Card", sub: "" };
    var nowS = Math.floor(Date.now() / 1000);
    if (card.queue === 0 || card.type === 0) {
      return { cls: "st-new", label: "New", shortLabel: "New", sub: "" };
    }
    if (card.queue === 1 || card.queue === 3) {
      var isRelearn = card.type === 3 || card.type === 2;
      var sub = "";
      if (card.queue === 1 && card.due > nowS) {
        var mins = Math.max(1, Math.round((card.due - nowS) / 60));
        sub = "in " + mins + "m";
      }
      return {
        cls: isRelearn ? "st-relearn" : "st-learn",
        label: isRelearn ? "Relearning" : "Learning",
        shortLabel: isRelearn ? "Relearn" : "Learn",
        sub: sub,
      };
    }
    return { cls: "st-rev", label: "Review", shortLabel: "Due", sub: "" };
  }

  function deckLeafName(did) {
    var d = app.col && app.col.deck && app.col.deck[did];
    if (!d || !d.name) return "";
    var parts = d.name.split("::");
    return parts[parts.length - 1] || d.name;
  }

  function getQueueSnapshot() {
    var rev = app.review;
    var curCard = rev && rev.card;
    if (!rev || !app.col) return { current: null, upcoming: [], counts: { new: 0, learn: 0, review: 0 } };
    var list = [];
    var counts = { new: 0, learn: 0, review: 0 };
    if (rev.custom && Array.isArray(rev.custom)) {
      var seen = rev.seen || {};
      var nowS = Math.floor(Date.now() / 1000);
      var all = rev.custom.map(function (id) { return app.col.card[id]; }).filter(Boolean);
      var learnDue = all.filter(function (c) { return c.queue === 1 && c.due <= nowS + 1200 && seen[c.id]; })
        .sort(function (a, b) { return a.due - b.due; });
      var unseen = all.filter(function (c) { return !seen[c.id] && c.queue >= 0; });
      list = learnDue.concat(unseen);
      counts = app.col.counts ? app.col.counts(rev.did) : counts;
    } else if (app.col.queue && rev.did != null) {
      try {
        var q = app.col.queue(rev.did);
        list = (q && q.list) || [];
        counts = (q && q.counts) || counts;
      } catch (e) {
        list = [];
      }
    }
    var curId = curCard ? curCard.id : null;
    var upcoming = [];
    var seenIds = {};
    if (curId != null) seenIds[curId] = true;
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (!c || seenIds[c.id]) continue;
      seenIds[c.id] = true;
      upcoming.push(c);
    }
    return { current: curCard || null, upcoming: upcoming, counts: counts };
  }

  function getOverlay() {
    return $("#osr-tutor");
  }

  var voiceCtl = null;
  function buildShell(el) {
    if (el.dataset.osrContinuous) {
      var mEl = $(".osr-tt-model", el);
      if (mEl) mEl.textContent = activeModelLabel();
      return;
    }
    el.dataset.osrContinuous = "1";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Socratic Tutor");
    el.innerHTML =
      '<header class="osr-tt-top">' +
        '<div class="osr-tt-top-left">' +
          '<button type="button" class="osr-tt-back" data-x="close" title="Back to card (Esc)" aria-label="Back to card">' + win.OSRIcon("chevron-left") + ' Card</button>' +
        '</div>' +
        '<span class="osr-tt-title">Tutor</span>' +
        '<div class="osr-tt-top-right">' +
          '<div class="osr-tt-prog" data-x="ttProg" role="progressbar" aria-label="Session progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
            '<div class="osr-tt-prog-track"><div class="osr-tt-prog-fill" data-x="ttProgFill"></div></div>' +
            '<span class="osr-tt-prog-txt" data-x="ttProgTxt">0%</span>' +
          '</div>' +
          '<button type="button" class="osr-icon-btn osr-tt-layout" data-x="layout"></button>' +
          '<button type="button" class="osr-tt-q-btn osr-tt-hide-btn" data-x="hideCard" title="Hide this card" aria-haspopup="menu">Hide</button>' +
          '<button type="button" class="osr-tt-q-btn" data-x="qToggle" title="Current card &amp; upcoming cards"></button>' +
          '<button type="button" class="osr-tt-fb-btn" data-x="fbToggle" hidden title="Open card feedback"></button>' +
          '<span class="osr-tt-model">' + esc(activeModelLabel()) + '</span>' +
          (app.voice && app.voice.canSpeak()
            ? '<button type="button" class="osr-icon-btn osr-tt-voice" data-x="voice" aria-label="Read the tutor aloud">' + SPEAKER_SVG + '</button>'
            : '') +
        '</div>' +
      '</header>' +
      '<div class="osr-tt-stage osr-tt-cont-stage">' +
        '<div class="osr-tt-chat osr-tt-cont-chat">' +
          '<div class="osr-tt-log osr-tt-cont-log" aria-live="polite"></div>' +
          '<div class="osr-tt-ratebar" data-x="ratebar" hidden></div>' +
          '<form class="osr-tt-in">' +
            '<div class="osr-tt-field">' +
              '<textarea rows="1" placeholder="Your answer\u2026" aria-label="Your answer"></textarea>' +
              (app.voice && app.voice.canListen()
                ? '<button type="button" class="osr-icon-btn osr-tt-mic" data-x="mic" title="Speak your answer" aria-label="Speak your answer">' + MIC_SVG + '</button>'
                : '') +
              '<button type="submit" class="osr-tt-send" aria-label="Send" title="Send (Enter)">' + SEND_SVG + '</button>' +
            '</div>' +
            '<div class="osr-tt-hints">' +
              (app.voice && app.voice.canSpeak() && app.voice.canListen()
                ? '<button type="button" class="osr-talk-go" data-x="talk" title="Talk with the tutor out loud, hands-free">' + MIC_SVG + 'Speak mode</button>'
                : '') +
              '<button type="button" class="osr-link" data-x="dunno">I don\u2019t know</button>' +
              '<button type="button" class="osr-link" data-x="deeper">Go deeper</button>' +
              '<span class="osr-tt-kbd">Enter sends \xB7 Shift+Enter new line \xB7 Scroll up for earlier cards</span>' +
            '</div>' +
          '</form>' +
          '<div class="osr-talk" data-x="talkPanel" role="group" aria-label="Speak mode" hidden></div>' +
        '</div>' +
      '</div>' +
      '<div class="osr-tt-drawers" data-x="drawers">' +
        '<div class="osr-q-drawer" data-x="qDrawer" hidden role="region" aria-label="Current and upcoming cards"></div>' +
        '<div class="osr-fb-corner" data-x="fbCorner" hidden></div>' +
        '<div class="osr-fb-drawer" data-x="fbDrawer" hidden role="region" aria-label="Card feedback breakdown"></div>' +
      '</div>';

    $('[data-x="close"]', el).onclick = function () { tabs.toggleTutor(false); };
    // Full screen (the default) or side by side with the card (960px and wider).
    var layoutBtn = $('[data-x="layout"]', el);
    function showLayout() {
      var split = app.settings().tutorLayout === "split";
      doc.body.classList.toggle("osr-split", split);
      layoutBtn.innerHTML = win.OSRIcon(split ? "rectangle-horizontal" : "panel-left");
      layoutBtn.setAttribute("aria-label", split ? "Tutor full screen" : "Tutor beside the card");
      layoutBtn.title = split ? "Full screen" : "Side by side with the card";
    }
    showLayout();
    layoutBtn.onclick = function () {
      var st = app.settings();
      st.tutorLayout = st.tutorLayout === "split" ? "full" : "split";
      app.col.touch(); save(); showLayout();
    };
    var hideBtn = $('[data-x="hideCard"]', el);
    if (hideBtn) {
      if (!tabs.hideMenu) hideBtn.hidden = true;
      else hideBtn.onclick = function () { tabs.hideMenu(hideBtn); };
    }

    var progEl = $('[data-x="ttProg"]', el);
    if (progEl) {
      progEl.onclick = function () {
        var tt = ensureSession();
        if (!tt) return;
        tt.queueOpen = !tt.queueOpen;
        if (tt.queueOpen && win.innerWidth < 780) tt.drawerOpen = false;
        renderQueueUI();
        renderFeedbackUI();
        if (!tt.queueOpen && !tt.drawerOpen) focusInput();
      };
    }

    $('[data-x="qToggle"]', el).onclick = function () {
      var tt = ensureSession();
      if (!tt) return;
      tt.queueOpen = !tt.queueOpen;
      if (tt.queueOpen && win.innerWidth < 780) {
        tt.drawerOpen = false;
      }
      renderQueueUI();
      renderFeedbackUI();
      if (!tt.queueOpen && !tt.drawerOpen) focusInput();
    };

    $('[data-x="fbToggle"]', el).onclick = function () {
      var tt = ensureSession();
      if (!tt || !tt.feedbacks.length) return;
      if (tt.drawerOpen) {
        tt.drawerOpen = false;
      } else {
        tt.drawerOpen = true;
        tt.drawerIdx = tt.feedbacks.length - 1;
        tt.notifVisible = false;
        if (win.innerWidth < 780) tt.queueOpen = false;
      }
      renderQueueUI();
      renderFeedbackUI();
      if (!tt.queueOpen && !tt.drawerOpen) focusInput();
    };

    var ta = $("textarea", el);
    var form = $("form", el);
    var resize = function () {
      ta.style.height = "auto";
      ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
    };
    ta.addEventListener("input", resize);
    ta.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        sendStudentInput();
      }
    });
    form.onsubmit = function (ev) {
      ev.preventDefault();
      sendStudentInput();
    };

    function ensureGuard(cur) {
      if (!cur.guard && app.studyLab && app.studyLab.tutorGuard) cur.guard = app.studyLab.tutorGuard.create(app.settings().tutorRules);
      return cur.guard;
    }
    app.tutorImages.actions(el, sendStudentInput);
    $(".osr-tt-cont-log", el).addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-say]");
      if (b) sendStudentInput(b.dataset.say);
    });
    function sendStudentInput(request) {
      var tt = ensureSession();
      if (!tt || !tt.cur || tt.cur.busy || tt.cur.rated || !app.review || !app.review.card) return;
      var txt = typeof request === "string" ? request : ta.value.trim();
      if (!txt) return;
      clearAutoTimer(tt);
      if (typeof request !== "string") { ta.value = ""; resize(); }
      if (typeof request !== "string" && app.studyLab && app.studyLab.tutorGuard) app.studyLab.tutorGuard.onStudentTurn(ensureGuard(tt.cur), txt, app.review.state === "answer");
      var spoken = !!(voiceCtl && voiceCtl.spoken());
      tt.cur.turns.push({ who: "s", text: txt, voice: spoken });
      tt.thread.push({ kind: "s", text: txt });
      askTutor();
    }

    $('[data-x="dunno"]', el).onclick = function () {
      var tt = ensureSession();
      if (!tt || !tt.cur || tt.cur.busy || tt.cur.rated || !app.review || !app.review.card) return;
      clearAutoTimer(tt);
      if (app.studyLab && app.studyLab.tutorGuard) app.studyLab.tutorGuard.onStudentTurn(ensureGuard(tt.cur), "Hint", app.review.state === "answer");
      var msg = "I don't know. Please give me a hint.";
      tt.cur.turns.push({ who: "s", text: msg });
      tt.thread.push({ kind: "s", text: msg });
      askTutor();
    };

    var deeperBtn = $('[data-x="deeper"]', el);
    if (deeperBtn) deeperBtn.onclick = function () {
      var tt = ensureSession();
      if (!tt || !tt.cur || tt.cur.busy || tt.cur.rated || !app.review || !app.review.card) return;
      clearAutoTimer(tt);
      if (app.studyLab && app.studyLab.tutorGuard) app.studyLab.tutorGuard.onStudentTurn(ensureGuard(tt.cur), "Go deeper", app.review.state === "answer");
      var msg = "Go deeper";
      tt.cur.turns.push({ who: "s", text: msg });
      tt.thread.push({ kind: "s", text: msg });
      askTutor();
    };

    // Voice: the mic for spoken answers and the speaker that reads replies (js/voice.js)
    if (app.voice) {
      voiceCtl = app.voice.attach({
        root: el, ta: ta, mic: $('[data-x="mic"]', el), speaker: $('[data-x="voice"]', el),
        send: sendStudentInput, resize: resize,
        open: function () { var t = ensureSession(); return !!(t && t.open); },
        toast: function (m) { if (tabs.toast) tabs.toast(m); },
        talk: $('[data-x="talk"]', el) ? {
          go: $('[data-x="talk"]', el), panel: $('[data-x="talkPanel"]', el), form: form,
          busy: function () { var c = ensureSession().cur; return !!(c && c.busy); },
          failed: function () { var c = ensureSession().cur; return !!(c && c.err); },
          retry: askTutor,
          hint: function () { $('[data-x="dunno"]', el).click(); },
          last: function () {
            var c = ensureSession().cur, last = c && c.turns[c.turns.length - 1];
            return last && last.who === "t" ? last.text : "";
          },
          finish: function () {
            var c = ensureSession().cur;
            if (!c || !c.done || c.rated) return false;
            rateFromContinuousTutor(app.settings().passFail && c.grade !== 1 ? 3 : c.grade);
            return true;
          }
        } : null
      });
    }
  }

  function focusInput() {
    if (doc.defaultView.matchMedia("(pointer: coarse)").matches) return;
    var el = getOverlay();
    var tt = ensureSession();
    if (!el || !tt || !tt.open || tt.drawerOpen || tt.queueOpen) return;
    var ta = $("textarea", el);
    if (ta && !(tt.cur && tt.cur.busy)) {
      try { ta.focus({ preventScroll: true }); } catch { ta.focus(); }
    }
  }

  // the interface translator leaves the conversation alone, so its own few words are translated here
  function ours(text) { return host.onigiriPhrase ? host.onigiriPhrase(text) : text; }
  function renderThread(scrollToBottom) {
    var el = getOverlay();
    var tt = ensureSession();
    if (!el || !tt) return;
    if (app.studyLab) app.studyLab.tutorConfidence(el);
    var log = $(".osr-tt-cont-log", el);
    if (!log) return;

    // Remove transient busy/error indicators
    [].slice.call(log.querySelectorAll(".osr-msg.busy, .osr-msg.err, .osr-tt-connect, .osr-tt-choices")).forEach(function (n) { n.remove(); });

    if (tt.renderedCount > tt.thread.length) {
      log.innerHTML = "";
      tt.renderedCount = 0;
    }

    var appended = false;
    for (var i = tt.renderedCount; i < tt.thread.length; i++) {
      var item = tt.thread[i];
      var node = null;
      if (item.kind === "t") {
        node = doc.createElement("div");
        node.className = "osr-msg t";
        node.innerHTML = '<div class="osr-who">' + ours("Tutor") + '</div><div class="osr-say">' + fmtMd(item.text) + '</div>';
        app.tutorImages.render(node, item.visual);
      } else if (item.kind === "s") {
        node = doc.createElement("div");
        node.className = "osr-msg s";
        node.textContent = item.text;
      }
      if (node) {
        log.appendChild(node);
        appended = true;
      }
    }
    tt.renderedCount = tt.thread.length;

    // Answers that can be pressed as well as typed (the tutor without AI)
    if (tt.cur && tt.cur.choices && !tt.cur.busy && !tt.cur.err && !tt.cur.rated) {
      var row = doc.createElement("div");
      row.className = "osr-tt-choices";
      tt.cur.choices.forEach(function (c) {
        var b = doc.createElement("button");
        b.type = "button"; b.className = "osr-btn"; b.textContent = c; b.dataset.say = c;
        row.appendChild(b);
      });
      log.appendChild(row);
      appended = true;
      // once the answer is given, how sure you were is settled
      var sure = $(".sr-confidence", el);
      if (sure && tt.cur.choices.length > 1) sure.remove();
    }

    if (tt.cur && tt.cur.busy) {
      var busy = doc.createElement("div");
      busy.className = "osr-msg t busy";
      busy.setAttribute("aria-label", ours("The tutor is thinking"));
      busy.innerHTML = '<div class="osr-who">' + ours("Tutor") + '</div><div class="osr-dots"><i></i><i></i><i></i></div>';
      log.appendChild(busy);
      appended = true;
      var waiting = tt.cur, seq = tt.reqSeq;
      setTimeout(function () {
        if (!busy.isConnected || tt.cur !== waiting || tt.reqSeq !== seq || (host.OSRAI && !host.OSRAI.isAISetup(app.settings()))) return;
        var note = doc.createElement("p");
        note.className = "dim small";
        note.setAttribute("role", "status");
        note.innerHTML = '<span>' + ours("Still thinking. A long answer can take a minute.") + '</span> <button type="button" class="osr-link">' + ours("Stop") + '</button>';
        note.lastChild.onclick = function () {
          abortInFlight(tt);
          tt.reqSeq++;
          waiting.busy = false;
          waiting.err = "Stopped.";
          renderThread(true);
        };
        busy.appendChild(note);
        log.scrollTop = log.scrollHeight;
      }, 12000);
    }

    if (tt.cur && tt.cur.err) {
      var errEl = doc.createElement("div");
      errEl.className = "osr-msg err";
      errEl.textContent = tt.cur.err + " ";
      var retry = doc.createElement("button");
      retry.type = "button";
      retry.className = "osr-link";
      retry.textContent = ours("Try again");
      retry.onclick = function () { askTutor(); };
      errEl.appendChild(retry);
      log.appendChild(errEl);
      appended = true;
    }

    if (tt.cur && !tt.cur.busy && !tt.cur.err && tt.cur.turns.length === 1 && host.OSRAI && !host.OSRAI.isAISetup(app.settings())) {
      var connect = doc.createElement("button");
      connect.type = "button";
      connect.className = "osr-link osr-tt-connect";
      connect.style.alignSelf = "flex-start";
      connect.textContent = ours("Connect an AI");
      connect.onclick = connectAI;
      log.appendChild(connect);
    }

    if (appended || scrollToBottom) {
      log.scrollTop = log.scrollHeight;
    }

    var sendBtn = $(".osr-tt-send", el);
    if (sendBtn) sendBtn.disabled = !!(tt.cur && tt.cur.busy);

    var ta = $("textarea", el);
    if (ta) ta.placeholder = (tt.cur && tt.cur.done && !autoRates(tt)) ? "Ask a follow-up, or pick a rating above\u2026" : "Your answer\u2026";
    var dunnoBtn = $('[data-x="dunno"]', el);
    if (dunnoBtn) dunnoBtn.hidden = !!(tt.cur && tt.cur.done);

    var snap = getQueueSnapshot();
    renderRateBar();
    renderProgressUI(snap);
    renderQueueUI({ snap: snap });
    renderFeedbackUI();
  }

  function cardRemainingSteps(card) {
    if (!card || !app.col) return 1;
    var conf = app.col.cconf ? app.col.cconf(card) : {};
    if (card.queue === 0 || card.type === 0) {
      var ls = conf.learnSteps || [];
      return Math.max(1, ls.length || 1);
    }
    if (card.queue === 1 || card.queue === 3) {
      var steps = (card.type === 3 ? conf.relearnSteps : conf.learnSteps) || [];
      var idx = card.left || 0;
      return Math.max(1, steps.length - idx);
    }
    return 1;
  }

  function renderProgressUI(preSnap) {
    var el = getOverlay();
    var rev = app.review;
    if (!el || !rev || !app.col) return;
    var wrap = $('[data-x="ttProg"]', el);
    var fill = $('[data-x="ttProgFill"]', el);
    var txt = $('[data-x="ttProgTxt"]', el);
    if (!wrap || !fill || !txt) return;

    // Calculate true remaining learning/review steps across today's queue so:
    // - Getting a card right (even step 1 of a New card) visibly advances the % bar
    // - Getting a card wrong (Again / lapse) keeps the % from going up (or dips it honestly)
    var snap = preSnap || getQueueSnapshot();
    var allActive = [];
    if (snap.current) allActive.push(snap.current);
    for (var i = 0; i < snap.upcoming.length; i++) allActive.push(snap.upcoming[i]);

    var remSteps = 0;
    for (var j = 0; j < allActive.length; j++) {
      remSteps += cardRemainingSteps(allActive[j]);
    }
    var remCards = allActive.length;
    if (!rev.totalSteps || remSteps > rev.totalSteps) rev.totalSteps = Math.max(1, remSteps);
    var totalSteps = Math.max(1, rev.totalSteps);
    var doneSteps = Math.max(0, totalSteps - remSteps);
    var pct = Math.max(0, Math.min(100, Math.round((doneSteps * 100) / totalSteps)));

    wrap.setAttribute("aria-valuenow", String(pct));
    wrap.title = pct + "% complete \xB7 " + remCards + " card" + (remCards === 1 ? "" : "s") + " left today";
    fill.style.width = pct + "%";
    fill.classList.toggle("started", pct > 0);
    fill.classList.toggle("almost", pct >= 80);
    txt.textContent = pct + "%";
  }

  function renderQueueUI(opts) {
    var el = getOverlay();
    var tt = ensureSession();
    if (!el || !tt) return;

    var snap = (opts && opts.snap) || getQueueSnapshot();
    var curCard = snap.current;
    var upcoming = snap.upcoming;
    var counts = snap.counts || { new: 0, learn: 0, review: 0 };
    var meta = cardStateMeta(curCard);

    // Header pill button immediately to the left of Feedback (similarly shaped, no "Card 1 / Card 2" numbering)
    var qBtn = $('[data-x="qToggle"]', el);
    if (qBtn) {
      qBtn.hidden = !curCard;
      qBtn.className = "osr-tt-q-btn " + meta.cls + (tt.queueOpen ? " on" : "");
      var upText = upcoming.length ? ' <span class="osr-q-btn-sub">\xB7 ' + upcoming.length + ' next</span>' : "";
      qBtn.innerHTML = '<span class="osr-q-dot"></span>Cards' + upText;
    }

    // Floating Current & Upcoming Cards drawer (matching Feedback drawer shape, sitting to its left)
    var qDrawer = $('[data-x="qDrawer"]', el);
    if (!qDrawer) return;

    if (!tt.open || !tt.queueOpen || !curCard) {
      qDrawer.hidden = true;
      tt.lastQSig = "";
      return;
    }

    var shown = Math.min(upcoming.length, tt.queueLimit || 15);
    var sigParts = [curCard.id, curCard.queue, curCard.type, curCard.left, counts.new, counts.learn, counts.review, tt.expandedNextCid || 0, shown];
    for (var sIdx = 0; sIdx < shown; sIdx++) sigParts.push(upcoming[sIdx].id);
    var qSig = sigParts.join("|");
    if (!qDrawer.hidden && tt.lastQSig === qSig && !(opts && opts.force)) {
      return;
    }
    tt.lastQSig = qSig;

    // Preserve scroll position (and anchor clicked card) so opening later cards never jumps back to the top!
    var prevBody = !qDrawer.hidden ? $(".osr-fb-body", qDrawer) : null;
    var savedScroll = prevBody ? prevBody.scrollTop : 0;
    var anchorCid = opts && opts.anchorCid != null ? opts.anchorCid : null;
    var anchorOffset = null;
    if (prevBody && anchorCid != null) {
      var prevItem = qDrawer.querySelector('[data-next-cid="' + anchorCid + '"]');
      if (prevItem) anchorOffset = prevItem.offsetTop - savedScroll;
    }

    var curInfo = cardSummaryText(curCard);
    var curDeck = deckLeafName(curCard.did);
    var nextRows = "";

    if (upcoming.length) {
      nextRows = '<div class="osr-q-list">';
      for (var i = 0; i < shown; i++) {
        var nc = upcoming[i];
        var nInfo = cardSummaryText(nc);
        var nMeta = cardStateMeta(nc);
        var isExp = tt.expandedNextCid === nc.id;
        var nDeck = deckLeafName(nc.did);
        nextRows +=
          '<div class="osr-q-item ' + nMeta.cls + (isExp ? " exp" : "") + '" data-next-cid="' + nc.id + '">' +
            '<button type="button" class="osr-q-item-btn" data-toggle-next="' + nc.id + '" aria-expanded="' + (isExp ? "true" : "false") + '">' +
              '<span class="osr-q-pos">' + (i + 1) + '</span>' +
              '<span class="osr-q-item-main">' +
                '<span class="osr-q-item-q">' + esc(nInfo.q || "(Media card)") + '</span>' +
                '<span class="osr-q-item-meta">' +
                  '<span class="osr-q-tag ' + nMeta.cls + '">' + esc(nMeta.shortLabel) + (nMeta.sub ? " \xB7 " + esc(nMeta.sub) : "") + '</span>' +
                  (nDeck && nDeck !== curDeck ? '<span class="osr-q-deck">' + esc(nDeck) + '</span>' : '') +
                '</span>' +
              '</span>' +
              '<span class="osr-q-chev" aria-hidden="true">' + win.OSRIcon(isExp ? "chevron-down" : "chevron-right") + '</span>' +
            '</button>' +
            (isExp
              ? '<div class="osr-q-item-exp">' +
                  '<p class="osr-q-exp-q">' + esc(nInfo.q || "(Media card)") + '</p>' +
                  '<details class="osr-q-peek">' +
                    '<summary>Peek answer</summary>' +
                    '<p>' + esc(nInfo.a) + '</p>' +
                  '</details>' +
                '</div>'
              : '') +
          '</div>';
      }
      if (upcoming.length > shown) {
        nextRows +=
          '<button type="button" class="osr-q-more" data-x="showMoreQ">Show more (' + (upcoming.length - shown) + ' more in queue)</button>';
      }
      nextRows += '</div>';
    } else {
      nextRows = '<p class="dim" style="margin:2px 0 0">This is the last card in today\u2019s queue.</p>';
    }

    qDrawer.className = "osr-q-drawer " + meta.cls;
    qDrawer.innerHTML =
      '<div class="osr-fb-head">' +
        '<div class="osr-fb-head-l">' +
          '<span class="osr-q-pill ' + meta.cls + '">' + esc(meta.label) + '</span>' +
          '<span class="osr-fb-cardnum">Current card</span>' +
        '</div>' +
        '<div class="osr-fb-head-r">' +
          '<span class="osr-q-counts" title="Remaining in deck today (New / Learning / Due)">' +
            '<i class="c-new">' + (counts.new || 0) + '</i>' +
            '<i class="c-lrn">' + (counts.learn || 0) + '</i>' +
            '<i class="c-rev">' + (counts.review || 0) + '</i>' +
          '</span>' +
          '<button type="button" class="osr-fb-close" data-x="closeQ" aria-label="Close cards panel">' + CLOSE_SVG + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="osr-fb-body">' +
        '<section class="osr-fb-sec osr-q-cur ' + meta.cls + '">' +
          '<div class="osr-q-sec-top">' +
            '<h4>Current card</h4>' +
            (curDeck ? '<span class="osr-q-deck-badge">' + esc(curDeck) + '</span>' : '') +
          '</div>' +
          '<p class="osr-q-cur-text">' + esc(curInfo.q || "(Media card)") + '</p>' +
          '<details class="osr-q-peek">' +
            '<summary>Peek card answer</summary>' +
            '<p>' + esc(curInfo.a) + '</p>' +
          '</details>' +
        '</section>' +
        '<section class="osr-fb-sec osr-q-next">' +
          '<h4>Up next (' + upcoming.length + ')</h4>' +
          nextRows +
        '</section>' +
      '</div>';
    qDrawer.hidden = false;

    // Restore scroll position so expanding/collapsing later cards or clicking "Show more" never jumps back up
    var newBody = $(".osr-fb-body", qDrawer);
    if (newBody && prevBody) {
      if (anchorCid != null && anchorOffset != null) {
        var newItem = qDrawer.querySelector('[data-next-cid="' + anchorCid + '"]');
        if (newItem) {
          newBody.scrollTop = Math.max(0, newItem.offsetTop - anchorOffset);
          var itemBottom = newItem.offsetTop + newItem.offsetHeight;
          var viewBottom = newBody.scrollTop + newBody.clientHeight;
          if (itemBottom > viewBottom) {
            newBody.scrollTop = Math.min(newItem.offsetTop - 8, itemBottom - newBody.clientHeight + 10);
          }
        } else {
          newBody.scrollTop = savedScroll;
        }
      } else {
        newBody.scrollTop = savedScroll;
      }
    }

    $('[data-x="closeQ"]', qDrawer).onclick = function () {
      tt.queueOpen = false;
      renderQueueUI();
      if (!tt.drawerOpen) focusInput();
    };

    [].slice.call(qDrawer.querySelectorAll("[data-toggle-next]")).forEach(function (btn) {
      btn.onclick = function () {
        var cid = Number(btn.getAttribute("data-toggle-next"));
        tt.expandedNextCid = tt.expandedNextCid === cid ? null : cid;
        renderQueueUI({ anchorCid: cid });
      };
    });

    var moreBtn = $('[data-x="showMoreQ"]', qDrawer);
    if (moreBtn) {
      moreBtn.onclick = function () {
        tt.queueLimit = (tt.queueLimit || 15) + 15;
        renderQueueUI();
      };
    }
  }

  // Automatic rating is on and still going to rate this card. Closing the tutor or
  // asking something more calls it off, and then the grade is the student's to press.
  // Speak mode has no buttons to press, so it uses the tutor's rating too.
  function autoRateOn() { return !!(app.settings().tutorAutoRate || app.voice && app.voice.talking); }
  function autoRates(tt) {
    return autoRateOn() && !!(tt.autoTimer || tt.pendingAutoEase || (tt.cur && tt.cur.busy));
  }

  function renderRateBar() {
    var el = getOverlay();
    var tt = ensureSession();
    if (!el || !tt) return;
    var bar = $('[data-x="ratebar"]', el);
    if (!bar) return;

    // Automatic rating moves on by itself, so its buttons would only flash past.
    if (!tt.cur || !tt.cur.done || autoRates(tt)) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }

    var sug = tt.cur.grade || 3;
    var labels = (app.review && app.review.labels) || {};
    var pf = app.settings().passFail;
    var buttons = (pf ? [1, 3] : [1, 2, 3, 4]).map(function (ease) {
      var isSug = ease === (pf && sug !== 1 ? 3 : sug);
      return '<button type="button" class="osr-rb-btn g' + ease + (isSug ? " sug" : "") + '" data-ease="' + ease + '">' +
        '<b>' + (pf ? (ease === 1 ? "Fail" : "Pass") : GRADES[ease]) + '</b>' +
        '<span>' + esc(labels[ease] || "") + '</span>' +
      '</button>';
    }).join("");

    bar.innerHTML =
      '<div class="osr-rb-label">Rate &amp; continue</div>' +
      '<div class="osr-rb-btns" role="group" aria-label="Rate this card">' + buttons + '</div>';
    bar.hidden = false;

    [].slice.call(bar.querySelectorAll("[data-ease]")).forEach(function (btn) {
      btn.onclick = function () {
        rateFromContinuousTutor(Number(btn.getAttribute("data-ease")));
      };
    });
  }

  function renderFeedbackUI() {
    var el = getOverlay();
    var tt = ensureSession();
    if (!el || !tt) return;

    // Header badge button (always accessible for any judged card in the session)
    var fbBtn = $('[data-x="fbToggle"]', el);
    if (fbBtn) {
      if (tt.feedbacks.length) {
        var latest = tt.feedbacks[tt.feedbacks.length - 1];
        var pulsing = tt.pulseUntil && Date.now() < tt.pulseUntil;
        fbBtn.hidden = false;
        fbBtn.className = "osr-tt-fb-btn g" + latest.grade + (tt.drawerOpen ? " on" : "") + (pulsing ? " pulse" : "");
        fbBtn.innerHTML = '<span class="osr-fb-dot"></span>Feedback (' + tt.feedbacks.length + ')';
      } else {
        fbBtn.hidden = true;
      }
    }

    // Corner notification pill (non-blocking, slides into top-right corner with colour-coded side bar!)
    var corner = $('[data-x="fbCorner"]', el);
    if (corner) {
      if (tt.open && tt.notifVisible && !tt.drawerOpen && tt.notifIdx >= 0 && tt.feedbacks[tt.notifIdx]) {
        var nf = tt.feedbacks[tt.notifIdx];
        corner.className = "osr-fb-corner g" + nf.grade;
        corner.innerHTML =
          '<button type="button" class="osr-fb-corner-main" data-x="openNotif">' +
            '<span class="osr-fb-dot"></span>' +
            '<span class="osr-fb-corner-txt">' +
              '<b>' + esc(nf.gradeLabel) + (nf.autoRated ? ' \xB7 Auto-rated' : ' \xB7 New feedback') + '</b>' +
              '<small>Open feedback breakdown</small>' +
            '</span>' +
          '</button>' +
          '<button type="button" class="osr-fb-corner-x" data-x="dismissNotif" aria-label="Dismiss">' + CLOSE_SVG + '</button>';
        corner.hidden = false;
        $('[data-x="openNotif"]', corner).onclick = function () {
          tt.drawerOpen = true;
          tt.drawerIdx = tt.notifIdx;
          tt.notifVisible = false;
          if (win.innerWidth < 780) tt.queueOpen = false;
          renderQueueUI();
          renderFeedbackUI();
        };
        $('[data-x="dismissNotif"]', corner).onclick = function () {
          tt.notifVisible = false;
          renderFeedbackUI();
        };
      } else {
        corner.hidden = true;
      }
    }

    // Expandable 4-part Feedback Drawer in the corner
    var drawer = $('[data-x="fbDrawer"]', el);
    if (drawer) {
      if (tt.open && tt.drawerOpen && tt.drawerIdx >= 0 && tt.feedbacks[tt.drawerIdx]) {
        var fb = tt.feedbacks[tt.drawerIdx];
        var total = tt.feedbacks.length;
        var fbSig = tt.drawerIdx + "|" + total + "|" + fb.at;
        if (!drawer.hidden && tt.lastFbSig === fbSig) return;
        tt.lastFbSig = fbSig;
        var renderSec = function (cls, title, items, emptyText) {
          if (!items.length && !emptyText) return "";
          var body = items.length
            ? "<ul>" + items.map(function (it) { return "<li>" + esc(it) + "</li>"; }).join("") + "</ul>"
            : '<p class="dim">' + esc(emptyText) + "</p>";
          return '<section class="osr-fb-sec ' + cls + '"><h4>' + esc(title) + "</h4>" + body + "</section>";
        };

        drawer.className = "osr-fb-drawer g" + fb.grade;
        drawer.innerHTML =
          '<div class="osr-fb-head">' +
            '<div class="osr-fb-head-l">' +
              '<span class="osr-fb-pill g' + fb.grade + '">' + esc(fb.gradeLabel) + '</span>' +
              '<span class="osr-fb-cardnum">' + (fb.autoRated ? 'Auto-rated' : 'Feedback') + '</span>' +
            '</div>' +
            '<div class="osr-fb-head-r">' +
              (total > 1
                ? '<button type="button" class="osr-fb-nav" data-x="prev"' + (tt.drawerIdx <= 0 ? " disabled" : "") + ' aria-label="Previous card feedback">' + win.OSRIcon("chevron-left") + '</button>' +
                  '<span class="osr-fb-pager">' + (tt.drawerIdx + 1) + '/' + total + '</span>' +
                  '<button type="button" class="osr-fb-nav" data-x="next"' + (tt.drawerIdx >= total - 1 ? " disabled" : "") + ' aria-label="Next card feedback">' + win.OSRIcon("chevron-right") + '</button>'
                : '') +
              '<button type="button" class="osr-fb-close" data-x="closeDrawer" aria-label="Close feedback">' + CLOSE_SVG + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="osr-fb-body">' +
            '<p class="osr-fb-desc">' + esc(fb.summary || GRADE_DESC[fb.grade] || "") + '</p>' +
            (fb.depth ? '<p class="osr-fb-depth d' + fb.depth + '"><b>Depth</b> \u00B7 ' + esc(DEPTH[fb.depth]) + (fb.sooner ? '. Good and Easy come back sooner.' : '') + '</p>' : '') +
            renderSec("right", "What you got right", fb.gotRight, "Nothing recalled yet on this attempt.") +
            renderSec("partial", "Partially right", fb.partial, null) +
            renderSec("wrong", "What you got wrong / missed", fb.wrong, null) +
            renderSec("improve", "What to improve", fb.improve, null) +
            '<details class="osr-fb-card">' +
              '<summary>Show card front &amp; answer</summary>' +
              '<div class="osr-fb-card-in">' +
                '<h5>Front</h5><p>' + esc(fb.front) + '</p>' +
                '<h5>Answer</h5><p>' + esc(fb.answer) + '</p>' +
              '</div>' +
            '</details>' +
          '</div>';
        drawer.hidden = false;

        $('[data-x="closeDrawer"]', drawer).onclick = function () {
          tt.drawerOpen = false;
          renderFeedbackUI();
          if (tt.pendingAutoEase && app.review && app.review.card && tt.cur && !tt.cur.rated) {
            var pe = tt.pendingAutoEase;
            tt.pendingAutoEase = 0;
            rateFromContinuousTutor(pe);
            return;
          }
          focusInput();
        };
        var prevBtn = $('[data-x="prev"]', drawer);
        if (prevBtn) prevBtn.onclick = function () { if (tt.drawerIdx > 0) { tt.drawerIdx--; renderFeedbackUI(); } };
        var nextBtn = $('[data-x="next"]', drawer);
        if (nextBtn) nextBtn.onclick = function () { if (tt.drawerIdx < total - 1) { tt.drawerIdx++; renderFeedbackUI(); } };
      } else {
        drawer.hidden = true;
        tt.lastFbSig = "";
      }
    }
  }

  function startCardInThread(card, forceNew) {
    var tt = ensureSession();
    if (!tt || !card) return;
    if (!forceNew && tt.cur && tt.cur.cid === card.id) return;
    abortInFlight(tt);
    tt.cardCount++;
    tt.cur = {
      cid: card.id,
      cardNum: tt.cardCount,
      turns: [],
      busy: false,
      err: null,
      done: false,
      rated: false,
      grade: 0,
      feedbackIdx: -1,
    };
  }

  function askTutor() {
    var rev = app.review;
    var card = rev && rev.card;
    var tt = ensureSession();
    if (!card || !tt || !tt.cur || tt.cur.rated) return;
    var cid = card.id;
    var cur = tt.cur;

    abortInFlight(tt);
    var reqId = ++tt.reqSeq;
    var ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    tt.abortCtrl = ac;

    cur.busy = true;
    cur.err = null;
    renderThread(true);

    if (!cur.guard && app.studyLab && app.studyLab.tutorGuard) cur.guard = app.studyLab.tutorGuard.create(app.settings().tutorRules);
    if (rev.state === "answer" && app.studyLab && app.studyLab.tutorGuard) app.studyLab.tutorGuard.onReveal(cur.guard);

    function handleSuccess(res) {
        if (tt.reqSeq !== reqId || tt.cur !== cur || !app.review || !app.review.card || app.review.card.id !== cid) return;
        tt.abortCtrl = null;
        cur.busy = false;
        if (app.studyLab && app.studyLab.tutorGuard && res && !res.offline) {
          res = app.studyLab.tutorGuard.applyReply(cur.guard, res, cardSummaryText(card).a);
        }
        var replyText = String((res && res.message) || "").trim() || "\u2026";
        var visual = app.tutorImages.reply(card, cur.turns, res || {}, cur.guard);
        cur.turns.push({ who: "t", text: replyText, visual: visual });
        tt.thread.push({ kind: "t", text: replyText, visual: visual });
        cur.choices = res && !res.done && res.choices || null;
        if (voiceCtl) voiceCtl.reply(replyText, !!(res && res.done));

        var firstDone = !!(res && res.done) && !cur.done;
        if (res && res.done) {
          cur.done = true;
          cur.grade = [1, 2, 3, 4].indexOf(Number(res.grade)) >= 0 ? Number(res.grade) : cur.grade || 3;
          rev.suggest = cur.grade;

          var gotRight = normList(res.gotRight);
          var partial = normList(res.partial);
          var wrong = normList(res.wrong);
          var improve = normList(res.improve);
          var missed = res.missed && res.missed !== "null" ? String(res.missed).trim() : "";
          var summary = res.summary && res.summary !== "null" ? String(res.summary).trim() : "";

          if (!wrong.length && missed) wrong.push(missed);
          if (!improve.length && missed) improve.push("Review and actively recall: " + missed);

          var wasAssisted = !!(cur.guard && cur.guard.assisted);
          if ([1, 2, 3].indexOf(Number(res.depth)) >= 0) cur.depth = Number(res.depth);
          rev.tutorNote = { grade: cur.grade, depth: cur.depth || 0, summary: summary, missed: missed || wrong[0] || "", assisted: wasAssisted };
          // Grade-button intervals follow the depth found (recall-only passes come back sooner).
          if (rev.state === "answer" && app.depthOpts && app.col && app.col.nextStates) {
            var dns = app.col.nextStates(card, app.depthOpts(rev)), dlb = {};
            [1, 2, 3, 4].forEach(function (g) { dlb[g] = dns[g].label; });
            rev.labels = dlb;
          }

          var autoRate = autoRateOn();
          var info = cardSummaryText(card);
          var fbObj = {
            cardNum: cur.cardNum,
            cid: card.id,
            front: info.q,
            answer: info.a,
            grade: cur.grade,
            gradeLabel: GRADES[cur.grade] || "Good",
            autoRated: autoRate,
            depth: cur.depth || 0,
            sooner: !!(app.depthOpts && app.depthOpts(rev)),
            summary: summary,
            gotRight: gotRight,
            partial: partial,
            wrong: wrong,
            improve: improve,
            at: Date.now(),
          };

          if (cur.feedbackIdx >= 0) {
            tt.feedbacks[cur.feedbackIdx] = fbObj;
          } else {
            cur.feedbackIdx = tt.feedbacks.length;
            tt.feedbacks.push(fbObj);
          }

          if (firstDone) {
            var logArr = (app.col.d.tutorLog = app.col.d.tutorLog || []);
            logArr.push({ t: Date.now(), cid: card.id, g: cur.grade, dp: cur.depth || 0, assisted: wasAssisted, m: (missed || wrong[0] || "").slice(0, 240) });
            if (logArr.length > 600) logArr.splice(0, logArr.length - 600);
            app.col.touch();
            save();

            tt.notifVisible = true;
            tt.notifIdx = cur.feedbackIdx;
            tt.pulseUntil = Date.now() + 1800;
            setTimeout(function () {
              var ov = getOverlay();
              var btn = ov && $('[data-x="fbToggle"]', ov);
              if (btn) btn.classList.remove("pulse");
            }, 1850);
          }

          // Only flip card & auto-rate while Tutor is still open
          if (tt.open) {
            if (rev.state !== "answer") {
              app.showAnswer();
            } else if (win.__baSetEase) {
              win.__baSetEase(rev.labels, cur.grade, true);
            }

            if (firstDone && autoRate) {
              clearAutoTimer(tt);
              var autoEase = app.settings().passFail ? (cur.grade === 1 ? 1 : 3) : cur.grade;
              var snapNow = getQueueSnapshot();
              var ns = app.col && app.col.nextStates ? app.col.nextStates(card, app.depthOpts ? app.depthOpts(rev) : null) : null;
              var graduates = ns && ns[autoEase] ? ns[autoEase].queue === 2 : (autoEase === 4 || cardRemainingSteps(card) <= 1);
              var isLastCard = !snapNow.upcoming.length && graduates;
              var delayMs = isLastCard ? 1600 : 420;
              tt.autoTimer = setTimeout(function () {
                tt.autoTimer = null;
                if (!tt.open || tt.cur !== cur || cur.rated || !app.review || !app.review.card || app.review.card.id !== cid) return;
                if (isLastCard && tt.drawerOpen) {
                  tt.pendingAutoEase = autoEase;
                  return;
                }
                cur.rated = true;
                tt.keepOpen = true;
                tt.preserveNotif = true;
                if (app.review.state !== "answer") app.showAnswer();
                app.answer(autoEase);
              }, delayMs);
            }
          }
        }

        var el = getOverlay();
        if (el) {
          var mEl = $(".osr-tt-model", el);
          if (mEl) mEl.textContent = res && res.offline ? "Offline hints" : activeModelLabel();
        }
        renderThread(true);
        focusInput();
    }

    var lastS = cur.turns.slice().reverse().filter(function (t) { return t.who === "s"; })[0];
    function answerOffline() { app.studyLab.offlineReply(app.col, card, lastS ? lastS.text : "", cur.turns).then(handleSuccess, handleError); }
    if (app.studyLab && app.studyLab.offlineTutor && app.settings().tutorOffline) { answerOffline(); return; }
    app.studyLab.askTutor(app, card, cur.turns, ac ? { signal: ac.signal } : undefined).then(
      handleSuccess,
      function (err) {
        // only a cancel of this request (a newer one, or rating) is silent;
        // any other failure must clear the spinner and show the error
        if (err && err.name === "AbortError" && ac && ac.signal.aborted) return;
        if (tt.reqSeq !== reqId || tt.cur !== cur || !app.review || !app.review.card || app.review.card.id !== cid) return;
        if (app.studyLab && app.studyLab.offlineTutor && app.studyLab.offlineFallback(err)) {
          answerOffline();
          return;
        }
        handleError(err);
      }
    );
    function handleError(err) {
      if (tt.reqSeq !== reqId || tt.cur !== cur) return;
      tt.abortCtrl = null;
      cur.busy = false;
      cur.err = app.askError ? app.askError(err) : String((err && err.message) || err);
      renderThread(true);
      if (voiceCtl) voiceCtl.failed();
    }
  }

  // Choosing an AI from inside the tutor, after starting without one.
  function connectAI() {
    host.OSRTabs.aiSetupDialog({ fromTutor: true }).then(function (ok) {
      var tt = ensureSession();
      if (!ok || !tt || !tt.open || !host.OSRAI.isAISetup(app.settings())) return;
      app.settings().tutorOffline = false;
      app.col.touch();
      renderThread(true);
      if (tt.cur && !tt.cur.busy && !tt.cur.done) askTutor();
    });
  }

  function rateFromContinuousTutor(ease) {
    var rev = app.review;
    var tt = ensureSession();
    if (!rev || !rev.card || !tt || !tt.cur || tt.cur.rated) return;
    tt.cur.rated = true;
    clearAutoTimer(tt);
    abortInFlight(tt);
    var ov = getOverlay();
    if (ov) {
      [].slice.call(ov.querySelectorAll('.osr-tt-ratebar [data-ease]')).forEach(function (b) { b.disabled = true; });
    }
    tt.drawerOpen = false;
    tt.notifVisible = false;
    tt.preserveNotif = false;
    if (rev.state !== "answer") app.showAnswer();
    tt.keepOpen = true;
    app.answer(ease);
  }

  // Override OSRTabs tutor hooks with the continuous scrollable version!
  tabs.toggleTutor = function (force) {
    var el = getOverlay();
    var tt = ensureSession();
    if (!el || !tt) return;
    var next = force == null ? !tt.open : !!force;
    if (next === tt.open) {
      if (next) focusInput();
      return;
    }
    tt.open = next;
    doc.body.classList.toggle("osr-tutoring", next);
    if (next) {
      buildShell(el);
      el.hidden = false;
      if (app.review && app.review.card) {
        startCardInThread(app.review.card, false);
      }
      renderThread(true);
      // Nothing said yet, or closed while the tutor was still answering: ask (again).
      var said = tt.cur ? tt.cur.turns : [];
      if (tt.cur && !tt.cur.busy && !tt.cur.err && !tt.cur.rated && (!said.length || said[said.length - 1].who === "s")) {
        askTutor();
      } else {
        focusInput();
      }
    } else {
      clearAutoTimer(tt);
      abortInFlight(tt);
      if (tt.cur && tt.cur.busy) { tt.cur.busy = false; tt.reqSeq++; } // a late reply isn't added twice
      if (voiceCtl) voiceCtl.quiet();
      tt.keepOpen = false;
      tt.drawerOpen = false;
      tt.queueOpen = false;
      el.hidden = true;
      if (doc.activeElement && doc.activeElement.blur) doc.activeElement.blur();
    }
  };

  tabs.newCard = function (card) {
    var tt = ensureSession();
    if (!tt) return;
    if (voiceCtl) voiceCtl.next();
    clearAutoTimer(tt);
    abortInFlight(tt);
    var shouldBeOpen = tt.keepOpen || tt.open || !!app.settings().tutorAuto;
    var keepNotif = !!tt.preserveNotif;
    tt.keepOpen = false;
    tt.preserveNotif = false;
    if (!keepNotif) {
      tt.drawerOpen = false;
    }
    tt.expandedNextCid = null;
    if (win.innerWidth < 780) tt.queueOpen = false;
    if (shouldBeOpen) {
      startCardInThread(card, true);
      if (!tt.open) {
        tabs.toggleTutor(true);
      } else {
        doc.body.classList.add("osr-tutoring");
        buildShell(getOverlay());
        renderThread(true);
        askTutor();
      }
    } else {
      tt.cur = null;
    }
  };

  tabs.answerShown = function () {
    var tt = ensureSession();
    if (tt && tt.open) renderRateBar();
  };

  tabs.tutorOpen = function () {
    var tt = ensureSession();
    return !!(tt && tt.open);
  };

  tabs.rateFromTutor = rateFromContinuousTutor;

  // Capture-phase keyboard guard while Tutor is open:
  // - Prevents b/review.js from treating Tutor as closed (stops Esc exiting to Home & stops Space/1-4/e/z/u/-/@ leaking!)
  // - Routes Esc cleanly (drawers first -> then close Tutor) and 1-4 when manual ratebar is active
  doc.addEventListener("keydown", function (ev) {
    var tt = ensureSession();
    if (!tt || !tt.open) return;
    if ($(".osr-modal") || $(".osr-menu:not(.closing)") || $(".osr-more:not(.closing)") || $('.ba-cmdk-back[data-open="true"]')) return;

    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (tt.drawerOpen || tt.queueOpen) {
        tt.drawerOpen = false;
        tt.queueOpen = false;
        renderQueueUI();
        renderFeedbackUI();
        if (tt.pendingAutoEase && app.review && app.review.card && tt.cur && !tt.cur.rated) {
          var pe = tt.pendingAutoEase;
          tt.pendingAutoEase = 0;
          rateFromContinuousTutor(pe);
          return;
        }
        focusInput();
      } else {
        tabs.toggleTutor(false);
      }
      return;
    }

    var tgt = ev.target;
    var inEditable = tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName || ""));
    if (inEditable) return;

    // Allow browser/OS shortcuts (Cmd/Ctrl+C, Cmd/Ctrl+K, etc.) except Delete/Backspace which b/review.js binds to delete note!
    if (ev.ctrlKey || ev.metaKey || ev.altKey) {
      if ((ev.ctrlKey || ev.metaKey) && (ev.key === "Delete" || ev.key === "Backspace")) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
      return;
    }

    var k = ev.key;
    if (/^[1-4]$/.test(k)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (tt.cur && tt.cur.done && !tt.cur.busy && !tt.cur.rated && !autoRates(tt) && !tt.drawerOpen && !tt.queueOpen) {
        var ease = Number(k);
        if (app.settings().passFail) ease = ease === 1 ? 1 : 3;
        rateFromContinuousTutor(ease);
      }
      return;
    }

    if (k === "t" || k === "T") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      tabs.toggleTutor(false);
      return;
    }

    // Block single-key reviewer shortcuts from firing behind the Tutor overlay
    if (k === " " || k === "Enter" || /^[ezumroav567i\-=@!*]$/i.test(k)) {
      if ((k === " " || k === "Enter") && tgt && tgt.closest && tgt.closest("button, a, summary")) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
  }, true);
})(window);
