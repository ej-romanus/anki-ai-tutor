/* Socratic Review — the parts of Anki that Onigiri embeds as tabs (Add,
   Browse, Stats, Settings, deck options, import), plus the reviewer's
   tutor, More menu, dialogs and keyboard shortcuts. Runs inside a view. */
(function (W) {
  "use strict";
  var O = W.parent.OSR; if (!O) return;
  var K = O.K, esc = K.esc, D = W.document;
  var col = function () { return O.col; };
  var T = {};
  W.OSRTabs = T;

  // ------------------------------------------------------------ helpers
  function $(sel, root) { return (root || D).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || D).querySelectorAll(sel)); }
  function el(html) { var t = D.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }
  function plural(n, w) { return n.toLocaleString() + " " + w + (n === 1 ? "" : "s"); }
  function fmtDate(ms) { var d = new Date(ms); return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); }
  function dueText(c) {
    var t = K.today();
    if (c.queue === -1) return "Suspended";
    if (c.queue === -2 || c.queue === -3) return "Buried";
    if (c.type === 0) return "New #" + c.due;
    if (c.queue === 1) return c.due * 1000 <= Date.now() ? "Now" : new Date(c.due * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    var dd = c.due - t;
    return dd <= 0 ? (dd === 0 ? "Today" : plural(-dd, "day") + " overdue") : dd === 1 ? "Tomorrow" : fmtDate(Date.now() + dd * 864e5);
  }
  function ivlText(c) { return c.type === 0 ? "—" : c.type === 2 ? K.fmtIvl(c.ivl * 86400) : "Learning"; }
  function deckOptions(sel) {
    return col().decksSorted().map(function (d) {
      var depth = d.name.split("::").length - 1;
      return '<option value="' + d.id + '"' + (d.id === sel ? " selected" : "") + ">" + "&nbsp;&nbsp;".repeat(depth) + esc(d.name.split("::").pop()) + "</option>";
    }).join("");
  }
  function save() { O.save(); }

  var toastTimer;
  T.toast = function (msg, kind) {
    var t = $("#osr-toast");
    if (!t) { t = el('<div id="osr-toast" class="osr-toast" role="status" aria-live="polite"></div>'); D.body.appendChild(t); }
    t.textContent = msg; t.dataset.kind = kind || ""; t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("on"); }, kind === "progress" ? 15000 : 4200);
  };
  function modal(html, opts) {
    opts = opts || {};
    closeModal();
    var m = el('<div class="osr-modal" role="dialog" aria-modal="true"><div class="osr-dialog' + (opts.wide ? " wide" : "") + '">' + html + "</div></div>");
    D.body.appendChild(m);
    m.addEventListener("mousedown", function (e) { if (e.target === m) closeModal(); });
    var f = m.querySelector("[autofocus], input, select, textarea, button.primary");
    if (f) setTimeout(function () { f.focus(); }, 20);
    return m.firstElementChild;
  }
  function closeModal() { $$(".osr-modal").forEach(function (m) { m.remove(); }); }
  T.confirm = function (title, body, ok, fn, danger) {
    var d = modal("<h2>" + esc(title) + "</h2><p>" + esc(body) + '</p><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary' + (danger ? " danger" : "") + '" data-x="yes">' + esc(ok) + "</button></div>");
    d.querySelector('[data-x="no"]').onclick = closeModal;
    d.querySelector('[data-x="yes"]').onclick = function () { closeModal(); fn(); };
  };
  function ask(title, label, value, ok, fn, type) {
    var d = modal("<h2>" + esc(title) + '</h2><label class="osr-field"><span>' + esc(label) + '</span><input type="' + (type || "text") + '" value="' + esc(value == null ? "" : value) + '" autofocus></label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="yes">' + esc(ok) + "</button></div>");
    var inp = d.querySelector("input"); inp.select();
    function go() { var v = inp.value; closeModal(); fn(v); }
    d.querySelector('[data-x="no"]').onclick = closeModal;
    d.querySelector('[data-x="yes"]').onclick = go;
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
  }
  function menu(anchor, items) {
    closeMenu();
    var m = el('<div class="osr-menu" role="menu"></div>');
    items.forEach(function (it) {
      if (it === "-") { m.appendChild(el('<hr>')); return; }
      var b = el('<button type="button" role="menuitem" class="' + (it.danger ? "danger" : "") + '"><span>' + esc(it.label) + "</span>" + (it.key ? "<kbd>" + esc(it.key) + "</kbd>" : "") + "</button>");
      b.onclick = function () { closeMenu(); it.fn(); };
      m.appendChild(b);
    });
    D.body.appendChild(m);
    var r = anchor.getBoundingClientRect();
    m.style.top = Math.min(W.innerHeight - m.offsetHeight - 8, r.bottom + 6) + "px";
    m.style.left = Math.max(8, Math.min(W.innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + "px";
    setTimeout(function () { D.addEventListener("mousedown", outside, true); }, 0);
    function outside(e) { if (!m.contains(e.target)) { closeMenu(); } }
    m._off = function () { D.removeEventListener("mousedown", outside, true); };
    var first = m.querySelector("button"); if (first) first.focus();
  }
  function closeMenu() { $$(".osr-menu").forEach(function (m) { if (m._off) m._off(); m.remove(); }); }
  // The artifact viewer blocks file downloads, so exports are offered as
  // text to copy (paste it into a file named as shown, or into Import).
  function download(name, text) {
    var big = text.length > 40000;
    var d = modal("<h2>Copy “" + esc(name) + "”</h2><p>Files can’t be saved from here, so copy the text and paste it into a new file called <b>" + esc(name) + "</b>" + (/json$/.test(name) ? ", or into this app’s Import page" : "") + "." + (big ? " The preview shows the start only; Copy takes all " + Math.round(text.length / 1024) + " KB." : "") + '</p><textarea class="osr-copy" readonly rows="10"></textarea><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Close</button><button type="button" class="osr-btn primary" data-x="copy" autofocus>Copy</button></div>', { wide: true });
    var ta = $("textarea", d); ta.value = big ? text.slice(0, 40000) + "\n…" : text;
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="copy"]', d).onclick = function () {
      function fallback() {
        var t = D.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
        D.body.appendChild(t); t.select(); var ok = false;
        try { ok = D.execCommand("copy"); } catch (e) {}
        t.remove(); return ok;
      }
      var done = function (ok) { T.toast(ok ? "Copied " + name + "." : "Couldn’t copy. Select the text and copy it by hand.", ok ? "" : "error"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallback()); });
      else done(fallback());
    };
  }

  // ------------------------------------------------------------ mount
  var TITLES = { add: "Add", browse: "Browse", stats: "Statistics", settings: "Settings", options: "Deck options", import: "Import" };
  var ACTIVE = { home: "decks", add: "add", browse: "browse", stats: "stats", settings: "settings", import: "import", options: "decks", congrats: "decks" };
  T.mount = function (page, args) {
    if (page !== "review") homeExtras();
    T.page = page; T.args = args;
    if (W.__baSetActive && ACTIVE[page]) W.__baSetActive(ACTIVE[page]);
    var main = $("main.osr-tab");
    if (main && TABS[page]) {
      main.innerHTML = '<header class="osr-tab-head"><h1>' + esc(TITLES[page] || page) + '</h1><div class="osr-tab-tools"></div></header><div class="osr-tab-body"></div>';
      TABS[page]($(".osr-tab-body", main), args || {}, $(".osr-tab-tools", main));
    }
    T.refresh();
  };
  T.refresh = function () {
    var n = $("#osr-store-note");
    if (n) n.textContent = O.storageNote();
    var tag = $(".osr-sidebar-note");
    if (tag) {
      var s = O.sync, txt = !s ? "" : s.state === "on" ? (s.busy ? "Syncing with Anki…" : s.pendingCount() ? plural(s.pendingCount(), "change") + " to send to Anki" : "Linked to Anki") : col().d.sync.lastAt ? "Last synced " + fmtDate(col().d.sync.lastAt) : "Working offline";
      if (col().d.sample) {
        tag.innerHTML = 'Example deck · <button type="button" class="osr-link">Link to Anki</button>';
        tag.querySelector("button").onclick = function () { O.go("settings", {}); };
      } else tag.textContent = txt;
    }
    if (T.page === "settings" && T.refreshSettings) T.refreshSettings();
  };

  // Home: an example-deck note on first run, and the offline/linked line.
  function homeExtras() {
    var side = $(".ba-side-foot");
    if (side && !$(".osr-sidebar-note")) side.insertAdjacentElement("beforebegin", el('<div class="osr-sidebar-note"></div>'));
  }

  // ------------------------------------------------------------ keys
  function typing(e) {
    var t = e.target; if (!t || !t.tagName) return false;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
  }
  D.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if ($(".osr-menu")) { closeMenu(); e.preventDefault(); return; }
      if ($(".osr-modal")) { closeModal(); e.preventDefault(); return; }
      if ($('.ba-cmdk-back[data-open="true"]')) return;
      if (D.body.classList.contains("ba-editing")) return;
      if (tutor.open && e.target.closest && e.target.closest("#osr-tutor")) { T.toggleTutor(false); e.preventDefault(); return; }
      if (typing(e)) { e.target.blur(); return; }
      if (T.page === "review" && tutor.open) { T.toggleTutor(false); e.preventDefault(); return; }
      if (T.page !== "home") { O.go(T.args && T.args.back === "review" && O.review ? "home" : "home", {}); e.preventDefault(); }
      return;
    }
    if (typing(e) || $(".osr-modal") || D.body.classList.contains("ba-editing")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { O.undo(); e.preventDefault(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (T.page === "review" && /^[1-4]$/.test(e.key) && (e.ctrlKey || e.metaKey)) { flagCard(+e.key); e.preventDefault(); }
      if (T.page === "review" && e.key === "Delete") { deleteCard(); e.preventDefault(); }
      return;
    }
    var k = e.key;
    if (T.page === "review") {
      var r = O.review; if (!r) return;
      if (k === " " || k === "Enter") { if (r.state === "question") O.showAnswer(); else O.answer(r.suggest || 3); e.preventDefault(); return; }
      if (/^[1-4]$/.test(k)) { if (r.state === "answer") O.answer(+k); e.preventDefault(); return; }
      var acts = { e: function () { W.__baEnterEdit && W.__baEnterEdit(); }, m: function () { T.moreMenu(); }, t: function () { T.toggleTutor(); },
        z: O.undo, "-": buryCard, "=": buryNote, "@": suspendCard, "!": suspendNote, "*": markNote, i: cardInfo, u: O.undo, r: replay };
      if (acts[k.toLowerCase()] || acts[k]) { (acts[k] || acts[k.toLowerCase()])(); e.preventDefault(); }
      return;
    }
    var nav = { d: "decks", a: "add", b: "browse", t: "stats", y: "sync", ",": "settings", i: "import" };
    if (nav[k.toLowerCase()] && T.page !== nav[k.toLowerCase()]) { O.cmd(nav[k.toLowerCase()], W); e.preventDefault(); return; }
    if ((T.page === "home" || T.page === "congrats") && (k === "s" || k === "Enter") && col().deck[col().d.conf.curDeck]) {
      if (T.page === "home" || k === "s") { O.study(col().d.conf.curDeck); e.preventDefault(); }
    }
    if (k === "/" && T.page === "browse") { var s = $("#osr-search"); if (s) { s.focus(); s.select(); e.preventDefault(); } }
  });

  // ------------------------------------------------------------ reviewer
  function rc() { return O.review && O.review.card; }
  function next(msg) { save(); if (msg) T.toast(msg); O.review.state = "question"; O.showQuestion(); }
  function buryCard() { var c = rc(); if (!c) return; col().bury([c.id]); next("Card buried until tomorrow."); }
  function buryNote() { var c = rc(); if (!c) return; col().bury(col().cardsOf[c.nid].map(function (x) { return x.id; })); next("Note buried until tomorrow."); }
  function suspendCard() { var c = rc(); if (!c) return; col().suspend([c.id], true); next("Card suspended."); }
  function suspendNote() { var c = rc(); if (!c) return; col().suspend(col().cardsOf[c.nid].map(function (x) { return x.id; }), true); next("Note suspended."); }
  function flagCard(n) {
    var c = rc(); if (!c) return;
    col().flag([c.id], c.flags === n ? 0 : n); save();
    var f = $("#_flag"); if (f) { f.hidden = !c.flags; f.dataset.flag = c.flags; }
  }
  function markNote() {
    var c = rc(); if (!c) return;
    var n = col().note[c.nid], on = n.tags.indexOf("marked") < 0;
    col().updateNote(n, n.f, on ? n.tags.concat(["marked"]) : n.tags.filter(function (t) { return t !== "marked"; }));
    save(); var m = $("#_mark"); if (m) m.hidden = !on;
  }
  function deleteCard() {
    var c = rc(); if (!c) return;
    T.confirm("Delete this note?", "Its " + plural(col().cardsOf[c.nid].length, "card") + " and review history go.", "Delete", function () {
      col().deleteNote(c.nid); next("Note deleted.");
    }, true);
  }
  function replay() { var b = $("#qa .osr-sound"); if (b) b.click(); }
  function setDueDialog(ids, after) {
    ask("Set due date", "Days from today (0 = today; a range like 3-7 picks at random)", "0", "Set due", function (v) {
      var m = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(v); if (!m) return;
      var a = +m[1], b = m[2] ? +m[2] : a;
      ids.forEach(function (id) { col().setDue([id], a + Math.floor(Math.random() * (b - a + 1))); });
      save(); after();
    });
  }
  function cardInfo(cid) {
    var c = cid ? col().card[cid] : rc(); if (!c) return;
    var n = col().note[c.nid], m = col().d.models[n.mid], R = col().retrievability(c);
    var revs = col().d.revlog.filter(function (r) { return r.cid === c.id; }).slice(-40).reverse();
    var TYPES = ["Learn", "Review", "Relearn", "Filtered", "Manual"];
    modal("<h2>Card info</h2>" +
      '<dl class="osr-info">' +
      "<dt>Added</dt><dd>" + fmtDate(n.id) + "</dd>" +
      "<dt>Due</dt><dd>" + esc(dueText(c)) + "</dd>" +
      "<dt>Interval</dt><dd>" + esc(ivlText(c)) + "</dd>" +
      "<dt>Stability</dt><dd>" + (c.s ? K.fmtIvl(c.s * 86400) : "—") + "</dd>" +
      "<dt>Difficulty</dt><dd>" + (c.d ? Math.round((c.d - 1) / 9 * 100) + "%" : "—") + "</dd>" +
      "<dt>Retrievability</dt><dd>" + (R == null ? "—" : Math.round(R * 100) + "%") + "</dd>" +
      "<dt>Reviews</dt><dd>" + (c.reps || 0) + "</dd><dt>Lapses</dt><dd>" + (c.lapses || 0) + "</dd>" +
      "<dt>Note type</dt><dd>" + esc(m.name) + "</dd><dt>Deck</dt><dd>" + esc((col().deck[c.did] || {}).name || "") + "</dd></dl>" +
      (revs.length ? '<table class="osr-table compact"><thead><tr><th>Date</th><th>Type</th><th>Rating</th><th>Interval</th><th>Time</th></tr></thead><tbody>' +
        revs.map(function (r) { return "<tr><td>" + fmtDate(r.id) + "</td><td>" + (TYPES[r.type] || "") + '</td><td class="g' + r.ease + '">' + ["", "Again", "Hard", "Good", "Easy"][r.ease] + "</td><td>" + (r.ivl > 0 ? K.fmtIvl(r.ivl * 86400) : r.ivl < 0 ? K.fmtIvl(-r.ivl) : "—") + "</td><td>" + Math.round((r.time || 0) / 1000) + "s</td></tr>"; }).join("") +
        "</tbody></table>" : "<p class='dim'>No reviews yet.</p>") +
      '<div class="osr-actions"><button type="button" class="osr-btn primary" onclick="OSRTabs.close()">Close</button></div>', { wide: true });
  }
  T.close = closeModal;
  T.moreMenu = function () {
    var c = rc(); if (!c) return;
    var btn = $$(".ba-rv-icon-btn").pop() || D.body;
    var fl = function (n, name) { return { label: (c.flags === n ? "Remove " : "") + name + " flag", key: "Ctrl+" + n, fn: function () { flagCard(n); } }; };
    menu(btn, [
      { label: "Ask the tutor", key: "T", fn: function () { T.toggleTutor(true); } },
      { label: "Edit", key: "E", fn: function () { W.__baEnterEdit && W.__baEnterEdit(); } },
      { label: "Edit in Browse", fn: function () { O.cmd("edit-full", W); } },
      "-", fl(1, "Red"), fl(2, "Orange"), fl(3, "Green"), fl(4, "Blue"),
      { label: col().note[c.nid].tags.indexOf("marked") >= 0 ? "Unmark note" : "Mark note", key: "*", fn: markNote },
      "-",
      { label: "Bury card", key: "-", fn: buryCard }, { label: "Bury note", key: "=", fn: buryNote },
      { label: "Suspend card", key: "@", fn: suspendCard }, { label: "Suspend note", key: "!", fn: suspendNote },
      { label: "Set due date", fn: function () { setDueDialog([c.id], function () { next("Due date set."); }); } },
      { label: "Forget card", fn: function () { col().forget([c.id]); next("Card reset to new."); } },
      { label: "Card info", key: "I", fn: function () { cardInfo(); } },
      { label: "Undo", key: "Z", fn: O.undo },
      "-",
      { label: "Delete note", key: "Ctrl+Del", danger: true, fn: deleteCard }
    ]);
  };

  // ---- the Socratic tutor panel
  var tutor = { open: false, turns: [], busy: false, cid: null };
  T.toggleTutor = function (on) {
    var p = $("#osr-tutor"); if (!p) return;
    tutor.open = on == null ? !tutor.open : on;
    p.hidden = !tutor.open;
    D.body.classList.toggle("osr-tutoring", tutor.open);
    if (tutor.open) { renderTutor(); if (!tutor.turns.length && rc()) tutorTurn(); else focusTutor(); }
    else if (D.activeElement && D.activeElement.blur) D.activeElement.blur();
  };
  T.newCard = function (c) {
    tutor.turns = []; tutor.cid = c.id; tutor.busy = false; tutor.err = null; tutor.done = false;
    if (O.settings().tutorAuto) T.toggleTutor(true); else if (tutor.open) T.toggleTutor(false);
  };
  T.answerShown = function () { if (tutor.open) renderTutor(); };
  function focusTutor() { var i = $("#osr-tutor textarea"); if (i) i.focus(); }
  function renderTutor() {
    var p = $("#osr-tutor"); if (!p) return;
    var mic = O.hasDictation ? '<button type="button" class="osr-icon-btn" data-x="mic" title="Speak your answer" aria-label="Speak your answer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>' : "";
    p.innerHTML = '<div class="osr-tutor-head"><span>Tutor</span><span class="dim">' + esc(modelLabel()) + '</span><button type="button" class="osr-icon-btn" data-x="close" aria-label="Close tutor" title="Close (Esc)">×</button></div>' +
      '<div class="osr-tutor-log" aria-live="polite">' + tutor.turns.map(function (t) { return '<div class="osr-msg ' + t.who + '">' + esc(t.text) + "</div>"; }).join("") +
      (tutor.busy ? '<div class="osr-msg t busy"><i></i><i></i><i></i></div>' : "") +
      (tutor.err ? '<div class="osr-msg err">' + esc(tutor.err) + ' <button type="button" class="osr-link" data-x="retry">Try again</button></div>' : "") +
      (tutor.done ? '<div class="osr-msg note">Suggested rating: <b>' + ["", "Again", "Hard", "Good", "Easy"][tutor.grade || 3] + "</b>. Show the answer and rate it (Space accepts).</div>" : "") +
      '</div><form class="osr-tutor-in"><textarea rows="2" placeholder="' + (tutor.done ? "Ask a follow-up…" : "Your answer…") + '" aria-label="Your answer"></textarea>' + mic +
      '<button type="submit" class="osr-btn primary">Send</button></form>';
    var log = $(".osr-tutor-log", p); log.scrollTop = log.scrollHeight;
    $('[data-x="close"]', p).onclick = function () { T.toggleTutor(false); };
    var rt = $('[data-x="retry"]', p); if (rt) rt.onclick = function () { tutorTurn(); };
    var ta = $("textarea", p), form = $("form", p);
    ta.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.onsubmit = function (e) {
      e.preventDefault(); var v = ta.value.trim(); if (!v || tutor.busy) return;
      tutor.turns.push({ who: "s", text: v }); tutorTurn();
    };
    var mb = $('[data-x="mic"]', p); if (mb) mb.onclick = function () { dictate(ta, mb); };
    if (!tutor.busy) focusTutor();
  }
  function modelLabel() {
    var s = O.settings(), m = O.MODELS.filter(function (x) { return x.id === s.model; })[0];
    return (m ? m.label : "Claude") + (O.lastModel && s.model === "auto" ? " · " + O.lastModel : "");
  }
  function tutorTurn() {
    var c = rc(); if (!c) return;
    var cid = c.id; tutor.busy = true; tutor.err = null; renderTutor();
    O.ask(O.tutorPrompt(c, tutor.turns), tutor.turns.length < 2 ? "quick" : "default").then(function (r) {
      if (!rc() || rc().id !== cid) return;
      tutor.busy = false;
      tutor.turns.push({ who: "t", text: String(r.message || "").trim() || "…" });
      if (r.done) {
        tutor.done = true; tutor.grade = [1, 2, 3, 4].indexOf(+r.grade) >= 0 ? +r.grade : 3;
        O.review.suggest = tutor.grade;
        if (r.missed && r.missed !== "null") O.review.missed = r.missed;
        if (O.review.state !== "answer") O.showAnswer(); else if (W.__baSetEase) W.__baSetEase(O.review.labels, tutor.grade, true);
      }
      renderTutor();
    }, function (e) {
      if (!rc() || rc().id !== cid) return;
      tutor.busy = false; tutor.err = O.askError(e); renderTutor();
    });
  }
  var listening = false;
  function dictate(ta, btn) {
    var d = O.dict; if (!d) return;
    if (listening) { d.stop().catch(function () {}); return; }
    var base = ta.value ? ta.value.replace(/\s*$/, " ") : "", said = "";
    O.dictSink = function (kind, v) {
      if (!ta.isConnected) return;
      if (kind === "partial") ta.value = base + said + v;
      else if (kind === "final") { said += v + " "; ta.value = base + said; }
      else { listening = v === "listening"; btn.classList.toggle("rec", listening); if (!listening) ta.focus(); }
    };
    listening = true; btn.classList.add("rec");
    d.start().catch(function (e) {
      listening = false; btn.classList.remove("rec");
      if (e && e.code === "not_granted") { O.hasDictation = false; btn.remove(); }
    });
  }

  // ------------------------------------------------------------ congrats: custom study
  T.customStudy = function (did) {
    did = did || col().d.conf.curDeck;
    var dk = col().deck[did]; if (!dk) return;
    var cf = col().confFor(did);
    var d = modal('<h2>Custom study</h2><p class="dim">' + esc(dk.name) + "</p>" +
      '<div class="osr-choices">' +
      ['<label><input type="radio" name="cs" value="new" checked> Increase today\'s new card limit by</label>',
       '<label><input type="radio" name="cs" value="rev"> Increase today\'s review limit by</label>',
       '<label><input type="radio" name="cs" value="forgot"> Review cards forgotten in the last … days</label>',
       '<label><input type="radio" name="cs" value="ahead"> Review ahead by … days</label>',
       '<label><input type="radio" name="cs" value="random"> Study a random selection of … cards</label>',
       '<label><input type="radio" name="cs" value="tag"> Study cards with a tag</label>'].join("") +
      '</div><label class="osr-field"><span data-x="lab">Amount</span><input type="number" min="1" value="10" data-x="n"></label>' +
      '<label class="osr-field" hidden data-x="tagf"><span>Tag</span><input type="text" data-x="tag" placeholder="e.g. pharmacology"></label>' +
      '<p class="dim small">Extra sessions schedule cards normally; nothing is moved out of the deck.</p>' +
      '<div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Study</button></div>');
    var n = $('[data-x="n"]', d);
    $$('input[name="cs"]', d).forEach(function (r) { r.onchange = function () { $('[data-x="tagf"]', d).hidden = r.value !== "tag" || !r.checked; n.parentNode.hidden = r.value === "tag"; }; });
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var kind = $('input[name="cs"]:checked', d).value, v = Math.max(1, Math.min(9999, +n.value || 10)), t = K.today();
      var c = col(), ids = c.subtreeIds(did), list;
      if (kind === "new" || kind === "rev") {
        var lim = c.limits(did)[did], done = kind === "new" ? (cf.newPerDay - lim.new) : (cf.revPerDay - lim.rev);
        if (kind === "new") { dk.newToday = Math.max(0, done) + lim.new + v; dk.newTodayDay = t; } else { dk.revToday = Math.max(0, done) + lim.rev + v; dk.revTodayDay = t; }
        dk.dirtyLocal = 1; c.touch(); save(); closeModal(); O.study(did); return;
      }
      var now = Date.now();
      if (kind === "forgot") list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue >= 0 && c.d.revlog.some(function (r) { return r.cid === x.id && r.ease === 1 && now - r.id < v * 864e5; }); });
      else if (kind === "ahead") list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue === 2 && x.due > t && x.due <= t + v; }).sort(function (a, b) { return a.due - b.due; });
      else if (kind === "random") list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue >= 0; }).sort(function () { return Math.random() - 0.5; }).slice(0, v);
      else { var tag = $('[data-x="tag"]', d).value.trim().toLowerCase(); list = c.d.cards.filter(function (x) { return ids[x.did] && x.queue >= 0 && c.note[x.nid].tags.some(function (g) { return g.toLowerCase() === tag || g.toLowerCase().indexOf(tag + "::") === 0; }); }); }
      closeModal();
      if (!list.length) { T.toast("No cards match that."); return; }
      O.customSession(did, list.map(function (x) { return x.id; }));
    };
  };

  // ------------------------------------------------------------ export
  function toCsv(rows) { return rows.map(function (r) { return r.map(function (v) { v = String(v == null ? "" : v); return /[\t\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join("\t"); }).join("\n"); }
  T.exportDeck = function (did) {
    var c = col(), ids = c.subtreeIds(did), dk = c.deck[did];
    var nids = {}; c.d.cards.forEach(function (x) { if (ids[x.did]) nids[x.nid] = 1; });
    var notes = c.d.notes.filter(function (n) { return nids[n.id]; });
    var d = modal("<h2>Export “" + esc(dk.name) + "”</h2><p>" + plural(notes.length, "note") + '.</p><div class="osr-choices"><label><input type="radio" name="ex" value="txt" checked> Notes as plain text (tab-separated; Anki\'s File → Import reads it)</label><label><input type="radio" name="ex" value="json"> Deck backup with scheduling (this app\'s Import reads it)</label></div><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Export</button></div>');
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var kind = $('input[name="ex"]:checked', d).value, safe = dk.name.replace(/::/g, " - ").replace(/[\\/:*?"<>|]+/g, "_");
      if (kind === "txt") {
        var rows = notes.map(function (n) { return n.f.concat([n.tags.join(" "), c.deck[c.cardsOf[n.id][0].did].name, c.d.models[n.mid].name]); });
        download(safe + ".txt", "#separator:tab\n#html:true\n#tags column:" + (Math.max.apply(null, notes.map(function (n) { return n.f.length; }).concat([1])) + 1) + "\n" + toCsv(rows));
      } else {
        var cids = {}, cards = c.d.cards.filter(function (x) { if (ids[x.did]) { cids[x.id] = 1; return true; } return false; });
        download(safe + ".osr.json", JSON.stringify({ kind: "osr-deck", ver: 1, decks: c.d.decks.filter(function (x) { return ids[x.id]; }), models: c.d.models, notes: notes, cards: cards, revlog: c.d.revlog.filter(function (r) { return cids[r.cid]; }) }));
      }
    };
  };

  // ============================================================ tabs
  var TABS = {};

  // ------------------------------------------------------------ Add
  var addState = { mid: null, did: null, tags: "", sticky: {} };
  TABS.add = function (body, args, tools) {
    var c = col(), s = O.settings();
    addState.mid = addState.mid || s.lastMid || "socratic";
    if (!c.d.models[addState.mid]) addState.mid = "socratic";
    addState.did = args.did || addState.did || c.d.conf.curDeck;
    if (!c.deck[addState.did]) addState.did = (c.d.decks[0] || {}).id;
    tools.innerHTML = '<div class="osr-seg" role="tablist"><button type="button" role="tab" data-m="write" class="on">Write</button><button type="button" role="tab" data-m="claude">Make with Claude</button><button type="button" role="tab" data-m="sources">Sources</button></div>';
    $$("[data-m]", tools).forEach(function (b) { b.onclick = function () { $$("[data-m]", tools).forEach(function (x) { x.classList.toggle("on", x === b); }); show(b.dataset.m); }; });
    function show(m) { body.innerHTML = ""; ({ write: addWrite, claude: addClaude, sources: addSources })[m](body); }
    show(args.mode || "write");
    if (args.mode) $$("[data-m]", tools).forEach(function (x) { x.classList.toggle("on", x.dataset.m === args.mode); });
  };
  function editorToolbar() {
    return '<div class="osr-fmt" role="toolbar" aria-label="Formatting"><button type="button" data-c="bold" title="Bold (Ctrl+B)"><b>B</b></button><button type="button" data-c="italic" title="Italic (Ctrl+I)"><i>I</i></button><button type="button" data-c="underline" title="Underline (Ctrl+U)"><u>U</u></button><button type="button" data-c="cloze" title="Cloze deletion (Ctrl+Shift+C)">[…]</button><button type="button" data-c="removeFormat" title="Clear formatting">⌫</button></div>';
  }
  function wireEditor(root) {
    var last = null;
    $$(".osr-fld", root).forEach(function (f) { f.addEventListener("focus", function () { last = f; }); });
    $$(".osr-fmt [data-c]", root).forEach(function (b) {
      b.onmousedown = function (e) { e.preventDefault(); };
      b.onclick = function () { if (b.dataset.c === "cloze") cloze(last); else D.execCommand(b.dataset.c); };
    });
    root.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") { e.preventDefault(); cloze(D.activeElement); }
    });
    root.addEventListener("paste", function (e) {
      if (!e.target.closest || !e.target.closest(".osr-fld")) return;
      var html = e.clipboardData.getData("text/html"), txt = e.clipboardData.getData("text/plain");
      e.preventDefault();
      if (html) D.execCommand("insertHTML", false, sanitize(html)); else D.execCommand("insertText", false, txt);
    });
  }
  function sanitize(html) {
    var t = D.createElement("div"); t.innerHTML = html;
    $$("script,style,meta,link,iframe,object", t).forEach(function (x) { x.remove(); });
    $$("*", t).forEach(function (x) { Array.prototype.slice.call(x.attributes).forEach(function (a) { if (!/^(href|src|alt|colspan|rowspan)$/.test(a.name)) x.removeAttribute(a.name); }); });
    return t.innerHTML;
  }
  function cloze(f) {
    if (!f || !f.classList || !f.classList.contains("osr-fld")) return;
    var all = $$(".osr-fld").map(function (x) { return x.innerHTML; }).join(" "), n = 0;
    all.replace(/\{\{c(\d+)::/g, function (m, k) { n = Math.max(n, +k); });
    var sel = W.getSelection(), txt = sel.toString();
    f.focus();
    D.execCommand("insertHTML", false, "{{c" + (n + 1) + "::" + esc(txt) + "}}");
  }
  function fieldsHtml(m, values) {
    return m.fields.map(function (name, i) {
      return '<label class="osr-fieldrow"><span>' + esc(name) + '</span><div class="osr-fld" contenteditable="true" role="textbox" aria-multiline="true" aria-label="' + esc(name) + '" data-i="' + i + '">' + (values && values[i] || "") + "</div></label>";
    }).join("");
  }
  function readFields(root) { return $$(".osr-fld", root).map(function (f) { var h = f.innerHTML.trim(); return h === "<br>" ? "" : h; }); }
  function addWrite(body) {
    var c = col(), m = c.d.models[addState.mid];
    body.innerHTML = '<div class="osr-card-panel osr-add"><div class="osr-row">' +
      '<label class="osr-field"><span>Type</span><select data-x="mid">' + Object.keys(c.d.models).map(function (k) { return '<option value="' + esc(k) + '"' + (k === addState.mid ? " selected" : "") + ">" + esc(c.d.models[k].name) + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(addState.did) + "</select></label></div>" +
      editorToolbar() + '<div data-x="fields">' + fieldsHtml(m, addState.sticky[addState.mid]) + "</div>" +
      '<label class="osr-field"><span>Tags</span><input type="text" data-x="tags" value="' + esc(addState.tags) + '" placeholder="space-separated"></label>' +
      '<div class="osr-actions"><span class="dim small" data-x="hint">' + (m.cloze ? "Select text and press Ctrl+Shift+C to hide it." : "") + '</span><button type="button" class="osr-btn primary" data-x="add">Add <kbd>Ctrl+Enter</kbd></button></div></div>' +
      '<section class="osr-card-panel"><h3>Added just now</h3><ul class="osr-recent" data-x="recent"><li class="dim">Nothing yet.</li></ul></section>';
    wireEditor(body);
    $('[data-x="mid"]', body).onchange = function (e) { addState.mid = e.target.value; O.settings().lastMid = addState.mid; addWrite(body); };
    $('[data-x="did"]', body).onchange = function (e) { addState.did = +e.target.value; };
    $('[data-x="tags"]', body).oninput = function (e) { addState.tags = e.target.value; };
    function add() {
      var f = readFields(body);
      if (!K.stripHtml(f[0]).trim() && !/<img/i.test(f[0])) { T.toast("The first field is empty."); $(".osr-fld", body).focus(); return; }
      if (m.cloze && !/\{\{c\d+::/.test(f[0])) { T.toast("A cloze note needs at least one {{c1::…}}."); return; }
      var tags = addState.tags.split(/\s+/).filter(Boolean);
      var n = c.addNote(addState.mid, f, addState.did, tags);
      if (!c.cardsOf[n.id] || !c.cardsOf[n.id].length) { T.toast("That note made no cards; check the fields."); c.deleteNote(n.id, true); return; }
      save();
      var li = el('<li><span>' + esc(K.stripHtml(f[0]).slice(0, 90)) + '</span><span class="dim">' + plural(c.cardsOf[n.id].length, "card") + "</span></li>");
      var rl = $('[data-x="recent"]', body); if (rl.querySelector(".dim:only-child")) rl.innerHTML = ""; rl.insertBefore(li, rl.firstChild);
      $$(".osr-fld", body).forEach(function (x) { x.innerHTML = ""; });
      $(".osr-fld", body).focus();
      T.toast("Added.");
    }
    $('[data-x="add"]', body).onclick = add;
    body.addEventListener("keydown", function (e) { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); add(); } });
    setTimeout(function () { var f = $(".osr-fld", body); if (f) f.focus(); }, 30);
  }

  // ---- Make with Claude
  function genPrompt(material, n, deckName, existing, style) {
    return "You write spaced-repetition flashcards for a student, to be reviewed with a Socratic tutor.\n" +
      "Write " + n + " cards from the material below. Rules:\n" +
      "- One idea per card. The front is a question that makes the student retrieve or reason, not recognise; prefer why/how/what-happens-if over bare definitions where the material supports it.\n" +
      "- The answer is the shortest complete answer (one sentence or a short phrase). The elaboration (optional, under 30 words) gives the reason or link that makes it stick.\n" +
      "- Use only what the material states or directly implies. Never invent figures, names, dates or claims. If the material can't support " + n + " good cards, write fewer.\n" +
      "- No duplicates of each other or of the existing cards listed. No cards about the material's formatting or authors.\n" +
      (style ? "- The student asks: " + style + "\n" : "") +
      "Deck: " + deckName + "\n" + (existing.length ? "Existing cards (don't repeat):\n" + existing.join("\n") + "\n" : "") +
      "\nMATERIAL\n" + material +
      '\n\nReply with JSON only: {"cards":[{"front":"...","answer":"...","elaboration":"...","tags":["..."]}]}';
  }
  function addClaude(body) {
    var c = col(), srcs = O.sourcesFor(addState.did);
    body.innerHTML = '<div class="osr-card-panel"><div class="osr-row"><label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(addState.did) + "</select></label>" +
      '<label class="osr-field narrow"><span>Cards</span><input type="number" min="1" max="40" value="10" data-x="n"></label></div>' +
      '<label class="osr-field"><span>From</span><select data-x="from"><option value="text">The text below</option>' + srcs.map(function (s) { return '<option value="' + esc(s.id) + '">Source: ' + esc(s.name) + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-field" data-x="textf"><span>Notes, a passage or a topic</span><textarea rows="7" data-x="text" placeholder="Paste lecture notes or a passage. A bare topic works too, but then Claude writes from its own knowledge: check those cards."></textarea></label>' +
      '<label class="osr-field"><span>Anything to focus on (optional)</span><input type="text" data-x="style" placeholder="e.g. mechanisms, not dates"></label>' +
      '<div class="osr-actions"><span class="dim small">' + esc(modelLabel()) + ' · change the model in Settings</span><button type="button" class="osr-btn primary" data-x="go">Make cards</button></div></div><div data-x="out"></div>';
    var from = $('[data-x="from"]', body);
    from.onchange = function () { $('[data-x="textf"]', body).hidden = from.value !== "text"; };
    $('[data-x="did"]', body).onchange = function (e) { addState.did = +e.target.value; addClaude(body); };
    $('[data-x="go"]', body).onclick = function () {
      var btn = this, n = Math.max(1, Math.min(40, +$('[data-x="n"]', body).value || 10)), material;
      if (from.value === "text") material = $('[data-x="text"]', body).value.trim();
      else { var s = srcs.filter(function (x) { return x.id === from.value; })[0]; material = s ? s.text : ""; }
      if (!material) { T.toast(from.value === "text" ? "Paste something to make cards from." : "That source's text isn't loaded yet."); return; }
      var ids = c.subtreeIds(addState.did), existing = [];
      c.d.cards.forEach(function (x) { if (ids[x.did] && existing.length < 80 && x.ord === 0) existing.push("- " + K.stripHtml(c.note[x.nid].f[0]).slice(0, 120)); });
      btn.disabled = true; btn.textContent = "Writing cards…";
      var out = $('[data-x="out"]', body); out.innerHTML = '<p class="dim osr-pad">Claude is reading and writing cards. This can take half a minute.</p>';
      O.ask(genPrompt(material.slice(0, 60000), n, c.deck[addState.did].name, existing, $('[data-x="style"]', body).value.trim()), "complex").then(function (r) {
        btn.disabled = false; btn.textContent = "Make cards";
        var cards = (r.cards || []).filter(function (x) { return x && x.front && x.answer; });
        if (!cards.length) { out.innerHTML = '<p class="osr-pad">Claude didn\'t find enough in that to make cards.</p>'; return; }
        out.innerHTML = '<div class="osr-card-panel"><h3>' + plural(cards.length, "card") + ' to review</h3><p class="dim small">Untick any you don\'t want. Click a field to edit it.</p><ul class="osr-gen">' +
          cards.map(function (x, i) {
            return '<li><label class="osr-check"><input type="checkbox" checked data-i="' + i + '"></label><div><div class="osr-g-f" contenteditable="true">' + esc(x.front) + '</div><div class="osr-g-a" contenteditable="true">' + esc(x.answer) + '</div><div class="osr-g-e dim" contenteditable="true">' + esc(x.elaboration || "") + "</div></div></li>";
          }).join("") + '</ul><div class="osr-actions"><button type="button" class="osr-btn primary" data-x="keep">Add the ticked cards</button></div></div>';
        $('[data-x="keep"]', out).onclick = function () {
          var k = 0;
          $$(".osr-gen li", out).forEach(function (li, i) {
            if (!$("input", li).checked) return;
            var f = [$(".osr-g-f", li).innerHTML, $(".osr-g-a", li).innerHTML, $(".osr-g-e", li).innerHTML];
            c.addNote("socratic", f, addState.did, (cards[i].tags || []).map(function (t) { return String(t).replace(/\s+/g, "_"); }).concat(["claude"])); k++;
          });
          save(); T.toast(plural(k, "card") + " added to " + c.deck[addState.did].name + ".");
          out.innerHTML = "";
        };
      }, function (e) { btn.disabled = false; btn.textContent = "Make cards"; out.innerHTML = '<p class="osr-pad err">' + esc(O.askError(e)) + "</p>"; });
    };
  }
  function addSources(body) {
    var c = col(), srcs = O.sourcesFor(addState.did);
    body.innerHTML = '<div class="osr-card-panel"><p class="dim">Sources are your notes for a deck. The tutor uses them when it questions you, and Claude can make cards from them. Sources on a parent deck apply to its subdecks.</p>' +
      '<div class="osr-row"><label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(addState.did) + "</select></label></div>" +
      '<ul class="osr-srcs">' + (srcs.length ? srcs.map(function (s) { return '<li><div><b>' + esc(s.name) + '</b><span class="dim small">' + esc(c.deck[s.did] ? c.deck[s.did].name : "") + " · " + ((s.text || "").length / 1000).toFixed(1) + 'k characters</span></div><button type="button" class="osr-btn" data-del="' + esc(s.id) + '">Remove</button></li>'; }).join("") : '<li class="dim">No sources for this deck yet.</li>') + "</ul></div>" +
      '<div class="osr-card-panel"><h3>Add a source</h3><label class="osr-field"><span>Name</span><input type="text" data-x="name" placeholder="e.g. Lecture 4: membrane potentials"></label>' +
      '<label class="osr-field"><span>Text</span><textarea rows="8" data-x="text" placeholder="Paste notes here, or choose a text file."></textarea></label>' +
      '<div class="osr-actions"><label class="osr-btn"><input type="file" accept=".txt,.md,.csv,.html,.htm,text/*" data-x="file" hidden>Choose a file…</label><button type="button" class="osr-btn primary" data-x="add">Add source</button></div></div>';
    $('[data-x="did"]', body).onchange = function (e) { addState.did = +e.target.value; addSources(body); };
    $('[data-x="file"]', body).onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      if (f.size > 3e6) { T.toast("That file is too big; paste the part you need."); return; }
      f.text().then(function (t) {
        if (/\.html?$/i.test(f.name)) t = K.stripHtml(t.replace(/<(br|p|div|li|h\d)[^>]*>/gi, "\n$&"));
        $('[data-x="text"]', body).value = t; if (!$('[data-x="name"]', body).value) $('[data-x="name"]', body).value = f.name.replace(/\.[^.]+$/, "");
      });
    };
    $('[data-x="add"]', body).onclick = function () {
      var name = $('[data-x="name"]', body).value.trim() || "Notes", text = $('[data-x="text"]', body).value.trim();
      if (!text) { T.toast("Add some text first."); return; }
      var s = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), did: addState.did, name: name.slice(0, 120), text: text.slice(0, 400000) };
      c.d.sources.push(s); c.dirty.sources = c.dirty.sources || {}; c.dirty.sources[s.id] = 1; c.touch(); save();
      T.toast("Source added."); addSources(body);
    };
    $$("[data-del]", body).forEach(function (b) {
      b.onclick = function () {
        c.d.sources = c.d.sources.filter(function (s) { return s.id !== b.dataset.del; });
        c.dirty.sources = c.dirty.sources || {}; c.dirty.sources[b.dataset.del] = "delete"; c.touch(); save(); addSources(body);
      };
    });
  }

  // ------------------------------------------------------------ Browse
  var br = { q: "", sel: {}, sort: "due", dir: 1, limit: 300, active: null, last: null };
  var COLS = [["sfld", "Question"], ["deck", "Deck"], ["due", "Due"], ["ivl", "Interval"], ["dif", "Difficulty"], ["reps", "Reviews"], ["lapses", "Lapses"]];
  TABS.browse = function (body, args, tools) {
    if (args.q != null) br.q = args.q;
    if (args.edit) { br.active = args.edit; br.sel = {}; br.sel[args.edit] = 1; }
    tools.innerHTML = '<input type="search" id="osr-search" class="osr-search" placeholder="Search: deck:Name tag:x is:due flag:1 prop:ivl>21 …" aria-label="Search cards" value="' + esc(br.q) + '">';
    body.innerHTML = '<div class="osr-browse"><div class="osr-bulk" data-x="bulk"></div><div class="osr-tablewrap" data-x="tw"></div><aside class="osr-editor" data-x="ed"></aside></div>';
    var s = $("#osr-search"), timer;
    s.oninput = function () { clearTimeout(timer); timer = setTimeout(function () { br.q = s.value; br.limit = 300; run(body); }, 180); };
    s.onkeydown = function (e) { if (e.key === "Enter") { br.q = s.value; run(body); } };
    run(body);
    if (!args.edit) setTimeout(function () { s.focus(); }, 30);
  };
  function sortKey(c, k, C) {
    if (k === "sfld") return K.stripHtml(C.note[c.nid].f[0]).toLowerCase();
    if (k === "deck") return (C.deck[c.did] || {}).name || "";
    if (k === "due") return c.queue < 0 ? 1e12 + c.queue : c.type === 0 ? 1e11 + c.due : c.queue === 1 ? K.dayKey(c.due * 1000) : c.due;
    if (k === "ivl") return c.type === 2 ? c.ivl : -1;
    if (k === "dif") return c.d || 0;
    return c[k] || 0;
  }
  function run(body) {
    var C = col(), res;
    try { res = C.search(br.q); } catch (e) { $('[data-x="tw"]', body).innerHTML = '<p class="osr-pad err">' + esc(e.message || "That search couldn't be read.") + "</p>"; return; }
    var k = br.sort, dir = br.dir;
    res.sort(function (a, b) { var x = sortKey(a, k, C), y = sortKey(b, k, C); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    br.res = res;
    var rows = res.slice(0, br.limit);
    var tw = $('[data-x="tw"]', body);
    tw.innerHTML = '<table class="osr-table osr-cards"><thead><tr><th class="ck"><input type="checkbox" data-x="all" aria-label="Select all"></th>' +
      COLS.map(function (cc) { return '<th data-k="' + cc[0] + '" class="' + (k === cc[0] ? "sorted " + (dir > 0 ? "asc" : "desc") : "") + '">' + cc[1] + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (c) {
        var cls = (br.sel[c.id] ? "sel " : "") + (c.queue === -1 ? "susp " : "") + (c.queue < -1 ? "buried " : "") + (c.flags ? "flag" + c.flags + " " : "") + (C.note[c.nid].tags.indexOf("marked") >= 0 ? "marked " : "") + (br.active === c.id ? "active" : "");
        return '<tr data-id="' + c.id + '" class="' + cls + '"><td class="ck"><input type="checkbox" ' + (br.sel[c.id] ? "checked" : "") + ' aria-label="Select"></td><td class="q">' + esc(K.stripHtml(C.renderCard(c).qText || C.note[c.nid].f[0]).slice(0, 140)) + "</td><td>" + esc(((C.deck[c.did] || {}).name || "").split("::").pop()) + "</td><td>" + esc(dueText(c)) + "</td><td>" + esc(ivlText(c)) + "</td><td>" + (c.d ? Math.round((c.d - 1) / 9 * 100) + "%" : "—") + "</td><td>" + (c.reps || 0) + "</td><td>" + (c.lapses || 0) + "</td></tr>";
      }).join("") + "</tbody></table>" +
      (res.length > rows.length ? '<div class="osr-pad"><button type="button" class="osr-btn" data-x="more">Show more (' + (res.length - rows.length).toLocaleString() + " left)</button></div>" : "") +
      (!res.length ? '<p class="osr-pad dim">No cards match.</p>' : "");
    $$("th[data-k]", tw).forEach(function (th) { th.onclick = function () { if (br.sort === th.dataset.k) br.dir = -br.dir; else { br.sort = th.dataset.k; br.dir = 1; } run(body); }; });
    var more = $('[data-x="more"]', tw); if (more) more.onclick = function () { br.limit += 500; run(body); };
    $('[data-x="all"]', tw).onchange = function (e) { br.sel = {}; if (e.target.checked) res.forEach(function (c) { br.sel[c.id] = 1; }); run(body); };
    $$("tbody tr", tw).forEach(function (tr) {
      tr.onclick = function (e) {
        var id = +tr.dataset.id;
        if (e.target.type === "checkbox") { if (e.target.checked) br.sel[id] = 1; else delete br.sel[id]; br.last = id; bulk(body); tr.classList.toggle("sel", !!br.sel[id]); return; }
        if (e.shiftKey && br.last) {
          var ids = rows.map(function (r) { return r.id; }), a = ids.indexOf(br.last), b = ids.indexOf(id);
          ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(function (x) { br.sel[x] = 1; });
        } else if (e.metaKey || e.ctrlKey) { if (br.sel[id]) delete br.sel[id]; else br.sel[id] = 1; }
        else { br.sel = {}; br.sel[id] = 1; }
        br.last = id; br.active = id; run(body);
      };
    });
    bulk(body); editor(body);
    var act = $("tr.active", tw); if (act && act.scrollIntoViewIfNeeded) act.scrollIntoViewIfNeeded(); else if (act) act.scrollIntoView({ block: "nearest" });
  }
  function selected() { return Object.keys(br.sel).map(Number).filter(function (id) { return col().card[id]; }); }
  function bulk(body) {
    var ids = selected(), b = $('[data-x="bulk"]', body), C = col();
    b.innerHTML = '<span class="dim">' + (br.res ? plural(br.res.length, "card") + (ids.length ? " · " + ids.length + " selected" : "") : "") + "</span>" +
      (ids.length ? '<button type="button" class="osr-btn" data-b="deck">Change deck</button><button type="button" class="osr-btn" data-b="susp">' + (ids.every(function (i) { return C.card[i].queue === -1; }) ? "Unsuspend" : "Suspend") + '</button><button type="button" class="osr-btn" data-b="more">More…</button>' : "");
    if (!ids.length) return;
    function done(msg) { save(); T.toast(msg); run(body); }
    $('[data-b="susp"]', b).onclick = function () { var on = !ids.every(function (i) { return C.card[i].queue === -1; }); C.suspend(ids, on); done(on ? "Suspended." : "Unsuspended."); };
    $('[data-b="deck"]', b).onclick = function () {
      var d = modal('<h2>Change deck</h2><label class="osr-field"><span>Move ' + plural(ids.length, "card") + ' to</span><select data-x="did">' + deckOptions(C.d.conf.curDeck) + '</select></label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Move</button></div>');
      $('[data-x="no"]', d).onclick = closeModal;
      $('[data-x="go"]', d).onclick = function () { C.setDeck(ids, +$('[data-x="did"]', d).value); closeModal(); done("Moved."); };
    };
    $('[data-b="more"]', b).onclick = function () {
      var notes = {}; ids.forEach(function (i) { notes[C.card[i].nid] = 1; });
      var nids = Object.keys(notes).map(Number);
      menu(this, [
        { label: "Flag red", fn: function () { C.flag(ids, 1); done("Flagged."); } }, { label: "Flag orange", fn: function () { C.flag(ids, 2); done("Flagged."); } },
        { label: "Flag green", fn: function () { C.flag(ids, 3); done("Flagged."); } }, { label: "Flag blue", fn: function () { C.flag(ids, 4); done("Flagged."); } },
        { label: "Remove flag", fn: function () { C.flag(ids, 0); done("Flag removed."); } }, "-",
        { label: "Add tags…", fn: function () { ask("Add tags", "Tags (space-separated)", "", "Add", function (v) { var tg = v.split(/\s+/).filter(Boolean); nids.forEach(function (n) { var nt = C.note[n]; C.updateNote(nt, nt.f, nt.tags.concat(tg.filter(function (t) { return nt.tags.indexOf(t) < 0; }))); }); done("Tags added."); }); } },
        { label: "Remove tags…", fn: function () { ask("Remove tags", "Tags (space-separated)", "", "Remove", function (v) { var tg = v.split(/\s+/).filter(Boolean).map(function (t) { return t.toLowerCase(); }); nids.forEach(function (n) { var nt = C.note[n]; C.updateNote(nt, nt.f, nt.tags.filter(function (t) { return tg.indexOf(t.toLowerCase()) < 0; })); }); done("Tags removed."); }); } },
        "-",
        { label: "Bury until tomorrow", fn: function () { C.bury(ids); done("Buried."); } },
        { label: "Set due date…", fn: function () { setDueDialog(ids, function () { run(body); T.toast("Due date set."); }); } },
        { label: "Forget (reset to new)", fn: function () { T.confirm("Reset " + plural(ids.length, "card") + " to new?", "Their review history stays, but they start again as new cards.", "Reset", function () { C.forget(ids); done("Reset to new."); }); } },
        "-",
        { label: "Delete " + plural(nids.length, "note"), danger: true, fn: function () { T.confirm("Delete " + plural(nids.length, "note") + "?", "All their cards go too, and from Anki when you next sync.", "Delete", function () { nids.forEach(function (n) { C.deleteNote(n); }); br.sel = {}; br.active = null; done("Deleted."); }, true); } }
      ]);
    };
  }
  function editor(body) {
    var ed = $('[data-x="ed"]', body), C = col(), c = br.active && C.card[br.active];
    if (!c) { ed.innerHTML = '<p class="dim osr-pad">Choose a card to edit it.</p>'; return; }
    var n = C.note[c.nid], m = C.d.models[n.mid];
    ed.innerHTML = '<div class="osr-ed-head"><b>' + esc(m.name) + '</b><span class="dim small">' + esc((C.deck[c.did] || {}).name) + '</span><button type="button" class="osr-link" data-x="info">Card info</button></div>' +
      editorToolbar() + fieldsHtml(m, n.f) +
      '<label class="osr-field"><span>Tags</span><input type="text" data-x="tags" value="' + esc(n.tags.join(" ")) + '"></label>' +
      '<div class="osr-preview" data-x="pv"></div>' +
      (T.args && T.args.back === "review" && O.review ? '<div class="osr-actions"><button type="button" class="osr-btn primary" data-x="back">Back to studying</button></div>' : "");
    wireEditor(ed);
    function preview() { var h = C.renderCard(c); $('[data-x="pv"]', ed).innerHTML = '<div class="card">' + h.a + "</div>"; O.media($('[data-x="pv"]', ed)); }
    preview();
    var timer;
    function store() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var f = readFields(ed), tags = $('[data-x="tags"]', ed).value.split(/\s+/).filter(Boolean);
        if (f.join("\u001f") === n.f.join("\u001f") && tags.join(" ") === n.tags.join(" ")) return;
        C.updateNote(n, f, tags); n.fdirty = 1; save(); preview();
        var tr = $('tr[data-id="' + c.id + '"] td.q'); if (tr) tr.textContent = K.stripHtml(C.renderCard(c).qText).slice(0, 140);
      }, 400);
    }
    ed.addEventListener("input", store);
    $('[data-x="info"]', ed).onclick = function () { cardInfo(c.id); };
    var bk = $('[data-x="back"]', ed); if (bk) bk.onclick = function () { O.go("review", { name: C.deck[O.review.did].name, counts: C.counts(O.review.did) }); };
  }

  // ------------------------------------------------------------ Stats
  var stx = { scope: "deck", days: 30 };
  var PAL = { light: { learn: "#d08a1e", review: "#3b7fc4", relearn: "#c8435f" }, dark: { learn: "#b97f22", review: "#5a9ae0", relearn: "#e0657f" } };
  function isDark() { var t = D.documentElement.dataset.rfTheme; return t ? t === "dark" : W.matchMedia("(prefers-color-scheme: dark)").matches; }
  TABS.stats = function (body, args, tools) {
    var C = col();
    tools.innerHTML = '<div class="osr-seg"><button type="button" data-s="deck"' + (stx.scope === "deck" ? ' class="on"' : "") + ">" + esc(((C.deck[C.d.conf.curDeck] || {}).name || "Deck").split("::").pop()) + '</button><button type="button" data-s="all"' + (stx.scope === "all" ? ' class="on"' : "") + '>Collection</button></div><div class="osr-seg">' +
      [[30, "1 month"], [90, "3 months"], [365, "1 year"]].map(function (p) { return '<button type="button" data-d="' + p[0] + '"' + (stx.days === p[0] ? ' class="on"' : "") + ">" + p[1] + "</button>"; }).join("") + "</div>";
    $$("[data-s]", tools).forEach(function (b) { b.onclick = function () { stx.scope = b.dataset.s; T.mount("stats", {}); }; });
    $$("[data-d]", tools).forEach(function (b) { b.onclick = function () { stx.days = +b.dataset.d; T.mount("stats", {}); }; });
    var ids = stx.scope === "deck" && C.deck[C.d.conf.curDeck] ? C.subtreeIds(C.d.conf.curDeck) : null;
    var cards = C.d.cards.filter(function (c) { return !ids || ids[c.did]; }), cset = {};
    cards.forEach(function (c) { cset[c.id] = 1; });
    var revs = C.d.revlog.filter(function (r) { return cset[r.cid]; });
    var t = K.today(), pal = PAL[isDark() ? "dark" : "light"];
    // today
    var tr = revs.filter(function (r) { return K.dayKey(r.id) === t; });
    var again = tr.filter(function (r) { return r.ease === 1; }).length, ms = tr.reduce(function (a, r) { return a + (r.time || 0); }, 0);
    var html = '<section class="osr-card-panel osr-today"><h3>Today</h3><div class="osr-tiles">' +
      tile(tr.length, "reviews") + tile(Math.round(ms / 60000), "minutes") + tile(tr.length ? Math.round((1 - again / tr.length) * 100) + "%" : "—", "passed") +
      tile(tr.filter(function (r) { return r.type === 0 && !r.notFirst; }).length, "new cards") + "</div></section>";
    // future due
    var fut = []; for (var i = 0; i < stx.days; i++) fut.push(0);
    var overdue = 0;
    cards.forEach(function (c) {
      if (c.queue === 2 || c.queue === 3) { var dd = c.due - t; if (dd < 0) overdue++; else if (dd < stx.days) fut[dd]++; }
      else if (c.queue === 1) fut[0]++;
    });
    html += chartBox("Future due", "Cards due each day" + (overdue ? " · " + overdue.toLocaleString() + " overdue counted in today" : ""), bars(fut.map(function (v, i) { return { v: i === 0 ? v + overdue : v, label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : "In " + i + " days" }; }), "var(--rf-accent)", ["Today", "+" + Math.floor(stx.days / 2) + "d", "+" + (stx.days - 1) + "d"]));
    // reviews per day, stacked
    var per = []; for (i = 0; i < stx.days; i++) per.push({ learn: 0, review: 0, relearn: 0 });
    revs.forEach(function (r) { var k = t - K.dayKey(r.id); if (k >= 0 && k < stx.days) { var x = per[stx.days - 1 - k]; if (r.type === 0) x.learn++; else if (r.type === 2) x.relearn++; else x.review++; } });
    var tot = per.reduce(function (a, x) { return a + x.learn + x.review + x.relearn; }, 0);
    html += chartBox("Reviews", tot.toLocaleString() + " in the last " + stx.days + " days", stacked(per, pal, stx.days), legend([["Learning", pal.learn], ["Review", pal.review], ["Relearning", pal.relearn]]));
    // card counts
    var sc = C.stateCounts(ids);
    var states = [["New", sc.new, "var(--rf-active-new)"], ["Learning", sc.learning, "var(--rf-active-learning)"], ["Relearning", sc.relearning, "var(--rf-active-relearning)"], ["Young", sc.young, "var(--rf-active-young)"], ["Mature", sc.mature, "var(--rf-active-mature)"], ["Suspended", sc.suspended, "var(--rf-ink-faint)"]];
    var all = states.reduce(function (a, s) { return a + s[1]; }, 0) || 1;
    html += '<section class="osr-card-panel"><h3>Card counts</h3><div class="osr-meter" role="img" aria-label="Card counts by state">' + states.filter(function (s) { return s[1]; }).map(function (s) { return '<span style="flex:' + s[1] + ";background:" + s[2] + '" title="' + s[0] + ": " + s[1] + '"></span>'; }).join("") + '</div><table class="osr-table compact"><tbody>' +
      states.map(function (s) { return '<tr><td><i class="osr-sw" style="background:' + s[2] + '"></i>' + s[0] + '</td><td class="num">' + s[1].toLocaleString() + '</td><td class="num dim">' + Math.round(s[1] * 100 / all) + "%</td></tr>"; }).join("") + "</tbody></table></section>";
    // retention
    function ret(fromDay, mature) {
      var rs = revs.filter(function (r) { return r.type === 1 && K.dayKey(r.id) >= fromDay && (mature == null || (mature ? r.lastIvl >= 21 : r.lastIvl < 21)); });
      if (!rs.length) return "—";
      return Math.round(rs.filter(function (r) { return r.ease > 1; }).length * 100 / rs.length) + "%<small> of " + rs.length + "</small>";
    }
    html += '<section class="osr-card-panel"><h3>True retention</h3><p class="dim small">Share of review cards you remembered (anything but Again). Your target is ' + Math.round(C.confFor(C.d.conf.curDeck).retention * 100) + '%.</p><table class="osr-table compact"><thead><tr><th></th><th>Young</th><th>Mature</th><th>All</th></tr></thead><tbody>' +
      [["Today", t], ["Last 7 days", t - 6], ["Last 30 days", t - 29], ["Last year", t - 364]].map(function (p) { return "<tr><td>" + p[0] + '</td><td class="num">' + ret(p[1], false) + '</td><td class="num">' + ret(p[1], true) + '</td><td class="num">' + ret(p[1]) + "</td></tr>"; }).join("") + "</tbody></table></section>";
    // intervals, stability, difficulty, retrievability
    var rv = cards.filter(function (c) { return c.type === 2 && c.queue !== -1; });
    html += chartBox("Card intervals", rv.length ? "Median " + K.fmtIvl(median(rv.map(function (c) { return c.ivl; })) * 86400) : "No review cards yet", hist(rv.map(function (c) { return c.ivl; }), [1, 3, 7, 14, 21, 30, 60, 90, 180, 365, 730, 1e9], ["1d", "3d", "1w", "2w", "3w", "1mo", "2mo", "3mo", "6mo", "1y", "2y+"], "var(--rf-accent)"));
    var withS = cards.filter(function (c) { return c.s && c.type !== 0 && c.queue !== -1; });
    html += chartBox("Stability", withS.length ? "How long until recall drops to 90% · median " + K.fmtIvl(median(withS.map(function (c) { return c.s; })) * 86400) : "Appears after your first reviews", hist(withS.map(function (c) { return c.s; }), [1, 3, 7, 14, 30, 60, 120, 365, 730, 1e9], ["1d", "3d", "1w", "2w", "1mo", "2mo", "4mo", "1y", "2y+"], "var(--rf-accent)"));
    html += chartBox("Difficulty", withS.length ? "Average " + Math.round(avg(withS.map(function (c) { return (c.d - 1) / 9 * 100; }))) + "%" : "", hist(withS.map(function (c) { return (c.d - 1) / 9 * 100; }), [10, 20, 30, 40, 50, 60, 70, 80, 90, 101], ["0–10%", "10–20%", "20–30%", "30–40%", "40–50%", "50–60%", "60–70%", "70–80%", "80–90%", "90–100%"], "var(--rf-accent)"));
    var Rs = withS.map(function (c) { return C.retrievability(c); }).filter(function (x) { return x != null; });
    html += chartBox("Retrievability", Rs.length ? "Average chance you'd recall a card right now: " + Math.round(avg(Rs) * 100) + "%" : "", hist(Rs.map(function (x) { return x * 100; }), [50, 60, 70, 80, 85, 90, 95, 101], ["<50%", "50–60%", "60–70%", "70–80%", "80–85%", "85–90%", "90–100%"], "var(--rf-accent)"));
    // hours
    var hrs = []; for (i = 0; i < 24; i++) hrs.push({ n: 0, ok: 0 });
    revs.forEach(function (r) { if (t - K.dayKey(r.id) < stx.days) { var h = new Date(r.id).getHours(); hrs[h].n++; if (r.ease > 1) hrs[h].ok++; } });
    html += chartBox("Hourly breakdown", "Reviews by hour of day, last " + stx.days + " days", bars(hrs.map(function (x, h) { return { v: x.n, label: h + ":00 · " + (x.n ? Math.round(x.ok * 100 / x.n) + "% passed" : "no reviews") }; }), "var(--rf-accent)", ["0:00", "12:00", "23:00"]));
    body.innerHTML = '<div class="osr-stats">' + html + "</div>";
    wireCharts(body);
  };
  function tile(v, l) { return '<div class="osr-tile"><b>' + (typeof v === "number" ? v.toLocaleString() : v) + "</b><span>" + l + "</span></div>"; }
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length ? a[Math.floor(a.length / 2)] : 0; }
  function avg(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; }
  function legend(items) { return '<div class="osr-legend">' + items.map(function (i) { return '<span><i class="osr-sw" style="background:' + i[1] + '"></i>' + i[0] + "</span>"; }).join("") + "</div>"; }
  function chartBox(title, sub, svg, leg) {
    return '<section class="osr-card-panel osr-chart"><div class="osr-chart-head"><h3>' + esc(title) + '</h3><span class="dim small">' + esc(sub || "") + '</span><button type="button" class="osr-link small" data-x="tbl">Table</button></div>' + (leg || "") + svg + "</section>";
  }
  // Bars: thin marks, 2px gaps, 4px rounded tops on the baseline, hover tooltips.
  function bars(items, color, axis) {
    var Wd = 600, H = 150, n = items.length || 1, peak = Math.max.apply(null, items.map(function (x) { return x.v; }).concat([1]));
    var bw = Wd / n, gap = Math.min(2, bw * 0.3);
    var marks = items.map(function (x, i) {
      var h = x.v ? Math.max(2, x.v / peak * (H - 18)) : 0, X = i * bw + gap / 2, w = bw - gap;
      return '<g class="osr-bar" data-tip="' + esc(x.label + ": " + x.v.toLocaleString()) + '"><rect class="hit" x="' + X.toFixed(1) + '" y="0" width="' + w.toFixed(1) + '" height="' + H + '"/>' +
        (h ? '<path d="' + topRounded(X, H - h, w, h) + '" fill="' + color + '"/>' : "") + "</g>";
    }).join("");
    return svgWrap(Wd, H, marks, axis, items.map(function (x) { return [x.label, x.v]; }), ["", "Cards"]);
  }
  function topRounded(x, y, w, h) {
    var r = Math.min(4, w / 2, h);
    return "M" + x.toFixed(1) + "," + (y + h).toFixed(1) + "V" + (y + r).toFixed(1) + "Q" + x.toFixed(1) + "," + y.toFixed(1) + " " + (x + r).toFixed(1) + "," + y.toFixed(1) +
      "H" + (x + w - r).toFixed(1) + "Q" + (x + w).toFixed(1) + "," + y.toFixed(1) + " " + (x + w).toFixed(1) + "," + (y + r).toFixed(1) + "V" + (y + h).toFixed(1) + "Z";
  }
  function stacked(per, pal, days) {
    var Wd = 600, H = 150, n = per.length, peak = Math.max.apply(null, per.map(function (x) { return x.learn + x.review + x.relearn; }).concat([1]));
    var bw = Wd / n, gap = Math.min(2, bw * 0.3), t = K.today();
    var marks = per.map(function (x, i) {
      var X = i * bw + gap / 2, w = bw - gap, y = H, parts = "", segs = [["learn", x.learn], ["review", x.review], ["relearn", x.relearn]].filter(function (s) { return s[1]; });
      segs.forEach(function (s, j) {
        var h = s[1] / peak * (H - 18), top = j === segs.length - 1;
        var hh = Math.max(1, h - (j ? 2 : 0));
        parts += top ? '<path d="' + topRounded(X, y - hh, w, hh) + '" fill="' + pal[s[0]] + '"/>' : '<rect x="' + X.toFixed(1) + '" y="' + (y - hh).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hh.toFixed(1) + '" fill="' + pal[s[0]] + '"/>';
        y -= h;
      });
      var day = new Date(Date.now() - (n - 1 - i) * 864e5);
      return '<g class="osr-bar" data-tip="' + esc(day.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) + " · learning " + x.learn + ", review " + x.review + ", relearning " + x.relearn) + '"><rect class="hit" x="' + X.toFixed(1) + '" y="0" width="' + w.toFixed(1) + '" height="' + H + '"/>' + parts + "</g>";
    }).join("");
    void t;
    return svgWrap(Wd, H, marks, [days - 1 + " days ago", "", "Today"], per.map(function (x, i) { return [new Date(Date.now() - (n - 1 - i) * 864e5).toLocaleDateString(), x.learn + " / " + x.review + " / " + x.relearn]; }), ["Day", "Learning / Review / Relearning"]);
  }
  function hist(vals, edges, labels, color) {
    var counts = labels.map(function () { return 0; });
    vals.forEach(function (v) { for (var i = 0; i < edges.length; i++) if (v < edges[i]) { counts[i]++; return; } });
    return bars(counts.map(function (v, i) { return { v: v, label: labels[i] }; }), color, [labels[0], "", labels[labels.length - 1]]);
  }
  function svgWrap(Wd, H, marks, axis, rows, heads) {
    return '<div class="osr-plot"><svg viewBox="0 0 ' + Wd + " " + H + '" preserveAspectRatio="none" role="img"><line class="base" x1="0" x2="' + Wd + '" y1="' + (H - 0.5) + '" y2="' + (H - 0.5) + '"/>' + marks + '</svg><div class="osr-axis">' + (axis || []).map(function (a) { return "<span>" + esc(a) + "</span>"; }).join("") + '</div><div class="osr-tip" hidden></div></div>' +
      '<table class="osr-table compact osr-datatable" hidden><thead><tr><th>' + esc(heads[0]) + "</th><th>" + esc(heads[1]) + "</th></tr></thead><tbody>" + rows.map(function (r) { return "<tr><td>" + esc(r[0]) + '</td><td class="num">' + esc(String(r[1])) + "</td></tr>"; }).join("") + "</tbody></table>";
  }
  function wireCharts(root) {
    $$(".osr-plot", root).forEach(function (p) {
      var tip = $(".osr-tip", p);
      p.addEventListener("mousemove", function (e) {
        var g = e.target.closest && e.target.closest(".osr-bar");
        $$(".osr-bar.on", p).forEach(function (x) { if (x !== g) x.classList.remove("on"); });
        if (!g) { tip.hidden = true; return; }
        g.classList.add("on"); tip.textContent = g.dataset.tip; tip.hidden = false;
        var r = p.getBoundingClientRect(), x = e.clientX - r.left;
        tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, x - tip.offsetWidth / 2)) + "px";
      });
      p.addEventListener("mouseleave", function () { tip.hidden = true; $$(".osr-bar.on", p).forEach(function (x) { x.classList.remove("on"); }); });
    });
    $$('[data-x="tbl"]', root).forEach(function (b) {
      b.onclick = function () { var box = b.closest(".osr-chart"), t = $(".osr-datatable", box), p = $(".osr-plot", box); var on = t.hidden; t.hidden = !on; p.hidden = on; b.textContent = on ? "Chart" : "Table"; };
    });
  }

  // ------------------------------------------------------------ Deck options
  TABS.options = function (body, args) {
    var C = col(), did = args.did || C.d.conf.curDeck, dk = C.deck[did]; if (!dk) { body.innerHTML = ""; return; }
    var cf = C.confFor(did), users = C.d.decks.filter(function (x) { return x.conf === cf.id; }).length;
    $("main.osr-tab h1").textContent = "Options: " + dk.name.split("::").pop();
    var steps = function (a) { return (a || []).map(function (m) { return m >= 1440 && m % 1440 === 0 ? m / 1440 + "d" : m >= 60 && m % 60 === 0 ? m / 60 + "h" : m + "m"; }).join(" "); };
    body.innerHTML = '<form class="osr-opts">' +
      '<section class="osr-card-panel"><div class="osr-row"><label class="osr-field"><span>Preset</span><select data-x="preset">' + C.d.dconf.map(function (p) { return '<option value="' + p.id + '"' + (p.id === cf.id ? " selected" : "") + ">" + esc(p.name) + " (" + C.d.decks.filter(function (x) { return x.conf === p.id; }).length + ")</option>"; }).join("") + '</select></label><button type="button" class="osr-btn" data-x="pmenu">Preset…</button></div>' +
      '<p class="dim small">' + (users > 1 ? "This preset is shared by " + users + " decks; changes apply to all of them." : "Only this deck uses this preset.") + (String(cf.id).charAt(0) === "a" ? " It came from Anki, and syncing brings Anki's version back." : "") + "</p></section>" +
      '<section class="osr-card-panel"><h3>Daily limits</h3><div class="osr-row">' + num("newPerDay", "New cards/day", cf.newPerDay, 0, 9999) + num("revPerDay", "Maximum reviews/day", cf.revPerDay, 0, 99999) + "</div></section>" +
      '<section class="osr-card-panel"><h3>Learning</h3><div class="osr-row">' + txt("learnSteps", "Learning steps", steps(cf.learnSteps)) + txt("relearnSteps", "Relearning steps", steps(cf.relearnSteps)) + '</div><p class="dim small">Steps like “1m 10m” or “10m 1d”. Empty means none.</p></section>' +
      '<section class="osr-card-panel"><h3>FSRS</h3><label class="osr-field"><span>Desired retention: <b data-x="rv">' + Math.round(cf.retention * 100) + '%</b></span><input type="range" min="70" max="99" step="1" value="' + Math.round(cf.retention * 100) + '" data-k="retention"></label>' +
      '<p class="dim small">How likely you want to be to remember a card when it comes up. Higher means more reviews: 90% is a good default; above 95% costs a lot more time.</p>' +
      '<div class="osr-row">' + num("maxIvl", "Maximum interval (days)", cf.maxIvl, 1, 36500) + "</div>" +
      '<label class="osr-field"><span>FSRS parameters</span><textarea rows="3" data-k="w" placeholder="' + K.W6.join(", ") + '">' + (cf.w ? cf.w.join(", ") : "") + '</textarea></label><p class="dim small">Empty uses FSRS-6 defaults. Anki\'s optimiser fits these to your history; when this preset comes from Anki, its parameters come with it.</p></section>' +
      '<section class="osr-card-panel"><h3>Lapses and burying</h3><div class="osr-row">' + num("leechFails", "Leech threshold", cf.leechFails, 1, 99) +
      '<label class="osr-field"><span>Leech action</span><select data-k="leechAction"><option value="tag"' + (cf.leechAction === "tag" ? " selected" : "") + '>Tag only</option><option value="suspend"' + (cf.leechAction === "suspend" ? " selected" : "") + ">Suspend card</option></select></label></div>" +
      '<label class="osr-check"><input type="checkbox" data-k="buryNew"' + (cf.buryNew ? " checked" : "") + "> Bury new siblings until the next day</label>" +
      '<label class="osr-check"><input type="checkbox" data-k="buryRev"' + (cf.buryRev ? " checked" : "") + "> Bury review siblings until the next day</label>" +
      '<label class="osr-field"><span>New card order</span><select data-k="newOrder"><option value="due"' + (cf.newOrder !== "random" ? " selected" : "") + '>In order added</option><option value="random"' + (cf.newOrder === "random" ? " selected" : "") + ">Random</option></select></label></section>" +
      '<div class="osr-actions sticky"><button type="button" class="osr-btn" data-x="cancel">Cancel</button><button type="submit" class="osr-btn primary">Save</button></div></form>';
    function num(k, l, v, mn, mx) { return '<label class="osr-field"><span>' + l + '</span><input type="number" min="' + mn + '" max="' + mx + '" value="' + v + '" data-k="' + k + '"></label>'; }
    function txt(k, l, v) { return '<label class="osr-field"><span>' + l + '</span><input type="text" value="' + esc(v) + '" data-k="' + k + '"></label>'; }
    var form = $("form", body);
    $('[data-k="retention"]', form).oninput = function (e) { $('[data-x="rv"]', form).textContent = e.target.value + "%"; };
    $('[data-x="preset"]', form).onchange = function (e) { dk.conf = isNaN(+e.target.value) ? e.target.value : +e.target.value; dk.dirtyLocal = 1; C.touch(); save(); TABS.options(body, args); };
    $('[data-x="cancel"]', form).onclick = function () { O.go("home", {}); };
    $('[data-x="pmenu"]', form).onclick = function () {
      menu(this, [
        { label: "Add preset", fn: function () { ask("New preset", "Name", "", "Add", function (v) { var p = JSON.parse(JSON.stringify(K.DEFAULT_CONF)); p.id = Date.now(); p.name = v.trim() || "Preset"; C.d.dconf.push(p); dk.conf = p.id; C.touch(); save(); TABS.options(body, args); }); } },
        { label: "Clone preset", fn: function () { ask("Clone preset", "Name", cf.name + " copy", "Clone", function (v) { var p = JSON.parse(JSON.stringify(cf)); p.id = Date.now(); p.name = v.trim() || cf.name + " copy"; C.d.dconf.push(p); dk.conf = p.id; C.touch(); save(); TABS.options(body, args); }); } },
        { label: "Rename preset", fn: function () { ask("Rename preset", "Name", cf.name, "Rename", function (v) { if (v.trim()) { cf.name = v.trim(); C.touch(); save(); TABS.options(body, args); } }); } },
        { label: "Apply to all subdecks", fn: function () { var ids = C.subtreeIds(did); C.d.decks.forEach(function (x) { if (ids[x.id]) x.conf = cf.id; }); C.touch(); save(); T.toast("Applied to subdecks."); } },
        "-",
        { label: "Delete preset", danger: true, fn: function () {
          if (C.d.dconf.length < 2) { T.toast("You need at least one preset."); return; }
          T.confirm("Delete preset “" + cf.name + "”?", "Decks using it switch to " + C.d.dconf.filter(function (p) { return p !== cf; })[0].name + ".", "Delete", function () {
            C.d.dconf = C.d.dconf.filter(function (p) { return p !== cf; }); var fb = C.d.dconf[0].id; C.d.decks.forEach(function (x) { if (x.conf === cf.id) x.conf = fb; }); C.touch(); save(); TABS.options(body, args);
          }, true);
        } }
      ]);
    };
    form.onsubmit = function (e) {
      e.preventDefault();
      function parseSteps(v) {
        var out = []; var bad = false;
        String(v).trim().split(/[\s,]+/).filter(Boolean).forEach(function (s) { var m = /^(\d+(?:\.\d+)?)(s|m|h|d)?$/.exec(s); if (!m) { bad = true; return; } var n = +m[1] * ({ s: 1 / 60, m: 1, h: 60, d: 1440 }[m[2] || "m"]); out.push(Math.max(1 / 60, n)); });
        return bad ? null : out;
      }
      var ls = parseSteps($('[data-k="learnSteps"]', form).value), rs = parseSteps($('[data-k="relearnSteps"]', form).value);
      if (!ls || !rs) { T.toast("Steps should look like “1m 10m 1d”."); return; }
      var w = $('[data-k="w"]', form).value.trim(), wv = null;
      if (w) { wv = w.split(/[\s,]+/).map(Number); if (wv.length < 17 || wv.some(isNaN)) { T.toast("FSRS parameters should be 17, 19 or 21 numbers."); return; } }
      cf.newPerDay = Math.max(0, +$('[data-k="newPerDay"]', form).value || 0);
      cf.revPerDay = Math.max(0, +$('[data-k="revPerDay"]', form).value || 0);
      cf.learnSteps = ls; cf.relearnSteps = rs;
      cf.retention = Math.max(0.7, Math.min(0.99, +$('[data-k="retention"]', form).value / 100));
      cf.maxIvl = Math.max(1, Math.min(36500, +$('[data-k="maxIvl"]', form).value || 36500));
      cf.leechFails = Math.max(1, +$('[data-k="leechFails"]', form).value || 8);
      cf.leechAction = $('[data-k="leechAction"]', form).value;
      cf.buryNew = $('[data-k="buryNew"]', form).checked; cf.buryRev = $('[data-k="buryRev"]', form).checked;
      cf.newOrder = $('[data-k="newOrder"]', form).value; cf.w = wv; cf.dirtyLocal = 1;
      C.touch(); save(); T.toast("Options saved."); O.go("home", {});
    };
  };

  // ------------------------------------------------------------ Import
  TABS.import = function (body) {
    var C = col();
    body.innerHTML = '<div class="osr-card-panel"><h3>From a file</h3><p class="dim">Plain text or CSV with one note per line (Anki’s “Notes in plain text” export works), or a backup or deck file from this app. For .apkg decks, import them in Anki and sync.</p>' +
      '<div class="osr-actions left"><label class="osr-btn primary"><input type="file" accept=".txt,.csv,.tsv,.json" data-x="file" hidden>Choose a file…</label></div></div>' +
      '<div class="osr-card-panel"><h3>Or paste</h3><textarea rows="6" data-x="paste" placeholder="Question&#9;Answer, one note per line (tabs, semicolons or commas between fields)"></textarea><div class="osr-actions"><button type="button" class="osr-btn" data-x="parse">Continue</button></div></div><div data-x="map"></div>';
    $('[data-x="file"]', body).onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      if (f.size > 40e6) { T.toast("That file is too big."); return; }
      f.text().then(function (txt) { if (/\.json$/i.test(f.name)) importJson(txt, body); else mapping(txt, body); });
    };
    $('[data-x="parse"]', body).onclick = function () { var v = $('[data-x="paste"]', body).value; if (v.trim()) mapping(v, body); };
    void C;
  };
  function parseDelimited(text) {
    var lines = text.replace(/\r\n?/g, "\n").split("\n"), meta = {}, body = [];
    lines.forEach(function (l) { var m = /^#([a-z ]+):(.*)$/i.exec(l); if (m && !body.length) meta[m[1].trim().toLowerCase()] = m[2].trim(); else body.push(l); });
    var src = body.join("\n"), sep = { tab: "\t", semicolon: ";", comma: ",", pipe: "|", colon: ":", space: " " }[meta.separator] || meta.separator;
    if (!sep) { var first = body.filter(function (x) { return x.trim(); }).slice(0, 5).join("\n"); sep = /\t/.test(first) ? "\t" : /;/.test(first) ? ";" : ","; }
    var rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
      if (ch === '"' && cell === "") { q = true; continue; }
      if (ch === sep) { row.push(cell); cell = ""; continue; }
      if (ch === "\n") { row.push(cell); if (row.some(function (x) { return x.trim(); })) rows.push(row); row = []; cell = ""; continue; }
      cell += ch;
    }
    row.push(cell); if (row.some(function (x) { return x.trim(); })) rows.push(row);
    return { rows: rows, meta: meta, html: meta.html === "true" };
  }
  function mapping(text, body) {
    var C = col(), p = parseDelimited(text), rows = p.rows; if (!rows.length) { T.toast("Nothing to import."); return; }
    var ncol = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    var tagCol = p.meta["tags column"] ? +p.meta["tags column"] - 1 : -1;
    var mid = ncol >= 3 ? "socratic" : "basic", out = $('[data-x="map"]', body);
    function draw() {
      var m = C.d.models[mid];
      out.innerHTML = '<div class="osr-card-panel"><h3>' + plural(rows.length, "note") + ' found</h3><div class="osr-row"><label class="osr-field"><span>Type</span><select data-x="mid">' + Object.keys(C.d.models).map(function (k) { return '<option value="' + k + '"' + (k === mid ? " selected" : "") + ">" + esc(C.d.models[k].name) + "</option>"; }).join("") + '</select></label><label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(C.d.conf.curDeck) + "</select></label></div>" +
        '<table class="osr-table compact"><thead><tr><th>Column</th><th>First value</th><th>Goes to</th></tr></thead><tbody>' +
        Array.apply(null, Array(ncol)).map(function (_, i) {
          var opts = ['<option value="-1">Nothing</option>'].concat(m.fields.map(function (f, j) { return '<option value="' + j + '"' + ((i === j && i !== tagCol) ? " selected" : "") + ">" + esc(f) + "</option>"; })).concat(['<option value="tags"' + (i === tagCol ? " selected" : "") + ">Tags</option>"]);
          return "<tr><td>" + (i + 1) + '</td><td class="q">' + esc(K.stripHtml(rows[0][i] || "").slice(0, 80)) + '</td><td><select data-col="' + i + '">' + opts.join("") + "</select></td></tr>";
        }).join("") + '</tbody></table><label class="osr-check"><input type="checkbox" data-x="html"' + (p.html ? " checked" : "") + '> Fields contain HTML</label><label class="osr-check"><input type="checkbox" data-x="dupe" checked> Skip notes whose first field is already in the deck</label>' +
        '<div class="osr-actions"><button type="button" class="osr-btn primary" data-x="go">Import</button></div></div>';
      $('[data-x="mid"]', out).onchange = function (e) { mid = e.target.value; draw(); };
      $('[data-x="go"]', out).onclick = function () {
        var did = +$('[data-x="did"]', out).value, html = $('[data-x="html"]', out).checked, dupe = $('[data-x="dupe"]', out).checked;
        var map = $$("[data-col]", out).map(function (s) { return s.value; }), have = {}, added = 0, skipped = 0;
        if (dupe) C.d.cards.forEach(function (c) { if (c.did === did) have[K.stripHtml(C.note[c.nid].f[0]).trim().toLowerCase()] = 1; });
        rows.forEach(function (r) {
          var f = m.fields.map(function () { return ""; }), tags = [];
          map.forEach(function (to, i) { var v = r[i] == null ? "" : r[i]; if (!html) v = esc(v).replace(/\n/g, "<br>"); if (to === "tags") tags = K.stripHtml(v).split(/\s+/).filter(Boolean); else if (+to >= 0) f[+to] = v; });
          var key = K.stripHtml(f[0]).trim().toLowerCase();
          if (!key || (dupe && have[key])) { skipped++; return; }
          have[key] = 1; var n = C.addNote(mid, f, did, tags);
          if (!C.cardsOf[n.id].length) { C.deleteNote(n.id, true); skipped++; return; }
          added++;
        });
        save(); T.toast(plural(added, "note") + " imported" + (skipped ? ", " + skipped + " skipped" : "") + "."); O.go("home", {});
      };
    }
    draw();
  }
  function importJson(txt, body) {
    var data; try { data = JSON.parse(txt); } catch (e) { T.toast("That file isn't a backup from this app."); return; }
    if (data && data.kind === "osr-backup" && data.col) {
      T.confirm("Replace your collection with this backup?", "From " + fmtDate(data.at || Date.now()) + ": " + plural((data.col.notes || []).length, "note") + ". What's here now is replaced.", "Restore", function () { O.restore(data.col); }, true);
      return;
    }
    if (data && data.kind === "osr-deck") {
      var C = col(), dmap = {}, nmap = {}, cmap = {}, added = 0;
      (data.decks || []).forEach(function (dk) { dmap[dk.id] = C.deckId(dk.name, true); });
      for (var k in data.models || {}) if (!C.d.models[k]) C.d.models[k] = data.models[k];
      var exist = {}; C.d.notes.forEach(function (n) { if (n.guid) exist[n.guid] = 1; });
      (data.notes || []).forEach(function (n) {
        if (n.guid && exist[n.guid]) return;
        var first = (data.cards || []).filter(function (c) { return c.nid === n.id; })[0];
        var nn = C.addNote(C.d.models[n.mid] ? n.mid : "basic", n.f, first ? dmap[first.did] || C.d.conf.curDeck : C.d.conf.curDeck, n.tags);
        if (n.guid) nn.guid = n.guid; nmap[n.id] = nn; added++;
      });
      (data.cards || []).forEach(function (c) {
        var nn = nmap[c.nid]; if (!nn) return;
        var mine = (C.cardsOf[nn.id] || []).filter(function (x) { return x.ord === c.ord; })[0]; if (!mine) return;
        ["type", "queue", "due", "ivl", "left", "reps", "lapses", "flags", "s", "d", "lastReview"].forEach(function (f) { if (c[f] != null) mine[f] = c[f]; });
        if (dmap[c.did]) mine.did = dmap[c.did]; mine.dirty = 1; cmap[c.id] = mine.id;
      });
      (data.revlog || []).forEach(function (r) { if (cmap[r.cid] && !C._ridUsed(r.id)) { var x = JSON.parse(JSON.stringify(r)); x.cid = cmap[r.cid]; x.local = 1; C.d.revlog.push(x); } });
      C.d.revlog.sort(function (a, b) { return a.id - b.id; });
      C.reindex(); C.dirty.revlog = true; C.dirty.allMonths = true; C.touch(); save();
      T.toast(plural(added, "note") + " imported."); O.go("home", {});
      return;
    }
    T.toast("That file isn't a backup from this app.");
  }

  // ------------------------------------------------------------ Settings
  TABS.settings = function (body) {
    var C = col(), s = O.settings(), sy = O.sync || {};
    var named = s.model && s.model.indexOf("claude-") === 0;
    var oni = s.onigiri;
    body.innerHTML =
      '<section class="osr-card-panel"><h3>Claude</h3><p class="dim small">Which model the tutor and the card maker use. Automatic picks a fast model for quick replies and a stronger one for making cards.</p>' +
      '<div class="osr-models" role="radiogroup" aria-label="Model">' + O.MODELS.map(function (m) {
        return '<label class="osr-model' + (s.model === m.id ? " on" : "") + '"><input type="radio" name="model" value="' + m.id + '"' + (s.model === m.id ? " checked" : "") + "><b>" + esc(m.label) + "</b>" + (m.sub ? '<span class="dim small">' + esc(m.sub) + "</span>" : "") + "</label>";
      }).join("") + "</div>" +
      '<label class="osr-field' + (named ? "" : " off") + '" data-x="effortf"><span>Thinking effort</span><select data-x="effort">' + ["low", "medium", "high"].map(function (e) { return '<option value="' + e + '"' + (s.effort === e ? " selected" : "") + ">" + e.charAt(0).toUpperCase() + e.slice(1) + "</option>"; }).join("") + "</select></label>" +
      '<p class="dim small" data-x="applied">' + (O.lastModel ? "Last answer came from " + esc(O.lastModel) + "." : "") + "</p>" +
      '<label class="osr-field"><span>What the tutor may use</span><select data-x="tutorMode"><option value="card"' + (s.tutorMode === "card" ? " selected" : "") + '>The card only</option><option value="sources"' + (s.tutorMode === "sources" ? " selected" : "") + '>The card and my sources</option><option value="open"' + (s.tutorMode === "open" ? " selected" : "") + ">The card, my sources and Claude's own knowledge</option></select></label>" +
      '<label class="osr-check"><input type="checkbox" data-x="tutorAuto"' + (s.tutorAuto ? " checked" : "") + "> Open the tutor on every card (otherwise press T)</label></section>" +

      '<section class="osr-card-panel"><h3>Anki</h3><div class="osr-status" data-x="sync"></div>' +
      '<p class="dim small">The app works on its own. When the Claude desktop app on your Mac has the Anki connector and Anki is open, Sync sends everything you did here to Anki (your reviews at the times you did them, new and edited cards, deck changes) and brings Anki’s changes back. If you also studied a card in Anki, Anki’s schedule wins for that card, and both sets of reviews are kept.</p>' +
      '<div class="osr-actions left"><button type="button" class="osr-btn primary" data-x="syncnow">Sync now</button><button type="button" class="osr-btn" data-x="connect">Check the link</button></div>' +
      '<label class="osr-check"><input type="checkbox" data-x="autoSync"' + (s.autoSync !== false ? " checked" : "") + "> Sync when the app opens, if Anki is reachable</label>" +
      '<label class="osr-check"><input type="checkbox" data-x="ankiweb"' + (s.ankiweb ? " checked" : "") + "> After syncing, have Anki sync to AnkiWeb too</label>" +
      '<div data-x="decks"></div></section>' +

      '<section class="osr-card-panel"><h3>Appearance</h3><div class="osr-row"><label class="osr-field"><span>Theme</span><select data-x="theme">' + [["system", "Match Claude"], ["light", "Light"], ["dark", "Dark"]].map(function (o) { return '<option value="' + o[0] + '"' + ((s.theme || "system") === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></label></div>" +
      '<label class="osr-check"><input type="checkbox" data-x="useOnigiri"' + (s.useOnigiri !== false ? " checked" : "") + (oni ? "" : " disabled") + "> Use my Onigiri colours and layout from Anki" + (oni ? "" : " (comes with the first sync)") + "</label>" +
      '<label class="osr-field"><span>New day starts at</span><select data-x="rollover">' + Array.apply(null, Array(24)).map(function (_, h) { return '<option value="' + h + '"' + ((C.d.conf.rollover == null ? 4 : C.d.conf.rollover) === h ? " selected" : "") + ">" + (h < 10 ? "0" : "") + h + ":00</option>"; }).join("") + "</select></label></section>" +

      '<section class="osr-card-panel"><h3>Your data</h3><p><span id="osr-store-note"></span>. ' + plural(C.d.notes.length, "note") + ", " + plural(C.d.cards.length, "card") + ", " + plural(C.d.revlog.length, "review") + ".</p>" +
      '<div class="osr-actions left"><button type="button" class="osr-btn" data-x="backup">Download a backup</button><button type="button" class="osr-btn" data-x="restore">Restore a backup…</button><button type="button" class="osr-btn danger" data-x="reset">Start over…</button></div></section>' +
      '<section class="osr-card-panel osr-credits"><h3>About</h3><p class="dim small">The deck list, sidebar, reviewer and congratulations screens are Onigiri’s “Things” theme by Noah Lloyd Robson (MIT licence), running here as it does in Anki. Type is Poppins (SIL Open Font Licence); sidebar icons are Font Awesome Free (CC BY 4.0). Scheduling is FSRS-6, matching Anki’s.</p></section>';
    $$('input[name="model"]', body).forEach(function (r) {
      r.onchange = function () {
        s.model = r.value; C.touch(); save();
        $$(".osr-model", body).forEach(function (l) { l.classList.toggle("on", l.querySelector("input").checked); });
        $('[data-x="effortf"]', body).classList.toggle("off", r.value.indexOf("claude-") !== 0);
      };
    });
    function bind(k, fn) { var e = $('[data-x="' + k + '"]', body); e.onchange = function () { fn(e.type === "checkbox" ? e.checked : e.value); C.touch(); save(); }; }
    bind("effort", function (v) { s.effort = v; });
    bind("tutorMode", function (v) { s.tutorMode = v; });
    bind("tutorAuto", function (v) { s.tutorAuto = v; });
    bind("autoSync", function (v) { s.autoSync = v; });
    bind("ankiweb", function (v) { s.ankiweb = v; });
    bind("theme", function (v) { s.theme = v; O.go("settings", {}); });
    bind("useOnigiri", function (v) { s.useOnigiri = v; O.go("settings", {}); });
    bind("rollover", function (v) { C.d.conf.rollover = +v; K.clock.rollover = +v; });
    $('[data-x="syncnow"]', body).onclick = function () { O.runSync({ ankiweb: s.ankiweb }); };
    $('[data-x="connect"]', body).onclick = function () { if (O.sync) O.sync.connect().then(function () { T.refreshSettings(); }); };
    $('[data-x="backup"]', body).onclick = function () {
      O.save(true);
      download("socratic-review-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify({ kind: "osr-backup", ver: 1, at: Date.now(), col: C.d }));
    };
    $('[data-x="restore"]', body).onclick = function () { O.go("import", {}); };
    $('[data-x="reset"]', body).onclick = function () {
      ask("Start over?", "Type DELETE to remove every deck, card and review in this app. Anki keeps its own copy.", "", "Delete everything", function (v) { if (v.trim() === "DELETE") O.restore(null); else T.toast("Nothing was deleted."); });
    };
    T.refreshSettings();
  };
  T.refreshSettings = function () {
    var box = $('main.osr-tab [data-x="sync"]'); if (!box) return;
    var sy = O.sync, C = col(), s = O.settings();
    var st = !sy ? "Starting…" : sy.state === "on" ? "Linked to Anki" + (sy.meta && sy.meta.cardCount != null ? " · " + plural(sy.meta.cardCount, "card") + " there" : "") : sy.state === "unreachable" ? "Anki isn't reachable right now" : "Not linked";
    var last = C.d.sync.lastAt ? "Last synced " + new Date(C.d.sync.lastAt).toLocaleString() : "Never synced";
    var pend = sy && sy.pendingCount ? sy.pendingCount() : 0;
    box.innerHTML = '<span class="osr-dot ' + (sy && sy.state === "on" ? "ok" : "") + '"></span><b>' + esc(st) + '</b><span class="dim small">' + esc(last) + (pend ? " · " + plural(pend, "change") + " waiting" : "") + "</span>" + (sy && sy.note && sy.state !== "on" ? '<p class="dim small">' + esc(sy.note) + "</p>" : "");
    var conf = (C.d.sync.conflicts || []).length;
    if (conf) box.innerHTML += '<p class="small">' + plural(conf, "card") + " kept Anki’s schedule at the last sync because you had studied them in Anki too.</p>";
    var dbox = $('main.osr-tab [data-x="decks"]');
    if (dbox && sy && sy.meta && sy.meta.decks) {
      var chosen = s.syncDecks || [];
      var tops = sy.meta.decks.filter(function (d) { return d.name.indexOf("::") < 0; });
      dbox.innerHTML = '<h4>Decks to keep offline</h4><p class="dim small">Untick decks you don’t need here, to keep the app light. None ticked means all.</p><div class="osr-deckpick">' +
        tops.map(function (d) { return '<label class="osr-check"><input type="checkbox" value="' + esc(d.name) + '"' + (chosen.indexOf(d.name) >= 0 ? " checked" : "") + "> " + esc(d.name) + "</label>"; }).join("") + "</div>";
      $$("input", dbox).forEach(function (i) { i.onchange = function () { s.syncDecks = $$("input:checked", dbox).map(function (x) { return x.value; }); C.touch(); save(); }; });
    }
  };
})(window);
