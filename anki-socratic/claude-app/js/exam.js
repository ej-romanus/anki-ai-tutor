/* Socratic Review — exam practice. A timed practice paper for whatever
   subject your cards cover (or the exam you name), written by the tutor
   from your own cards and marked against a mark scheme. It never answers cards, so nothing here
   changes the review schedule; only "Study these cards" at the end starts
   an ordinary review session. It makes no Anki calls of its own (no AnkiMCP
   quota is used). Runs in each screen after tabs.js and tabsx.js. */
(function (W) {
  "use strict";
  var O = W.OSR, T = W.OSRTabs; if (!O || !T || !T._) return;
  var K = O.K, esc = K.esc, D = W.document, H = T._;
  var $ = H.$, $$ = H.$$, el = H.el, plural = H.plural, modal = H.modal, closeModal = H.closeModal, save = H.save, TABS = H.TABS;
  H.TITLES.exam = "Exam practice";
  var col = function () { return /** @type {OSRCol} */ (O.col); };

  var LENGTHS = { short: { q: 6, marks: 20, label: "Short" }, standard: { q: 10, marks: 35, label: "Standard" }, long: { q: 15, marks: 55, label: "Long" } };
  // A common written-exam pace: 135 minutes for 100 marks, 81 seconds a mark.
  var PACE = { exam: { f: 1, label: "Exam pace" }, extra: { f: 1.25, label: "25% extra time" }, none: { f: 0, label: "Untimed" } };
  var SEC_PER_MARK = 81;
  var KEEP_FULL = 5, KEEP_ALL = 60;

  function store() {
    var d = col().d, x = d.exams;
    if (!x || typeof x !== "object") x = d.exams = { history: [], run: null };
    if (!Array.isArray(x.history)) x.history = [];
    return x;
  }
  function commit() { col().touchView(); save(); }
  // older papers kept a spec reference in place of a topic
  function topicOf(q) { return q.topic || q.ref || "General"; }
  function titleOf(h) { return h.subject || (h.deckName ? String(h.deckName).split("::").pop() + " paper" : "Practice paper"); }
  function fmtClock(/** @type {number} */ s) { s = Math.max(0, Math.round(s)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (x < 10 ? "0" : "") + x; }
  function fmtMins(s) { var m = Math.round(s / 60); return m < 1 ? "under a minute" : plural(m, "minute"); }
  function clean(s) { return K.stripHtml(String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<\/(div|p|li)>/gi, " ")).replace(/\[sound:[^\]]*\]/g, "").replace(/\s+/g, " ").trim(); }
  function cut(s, /** @type {number} */ n) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function live(/** @type {HTMLElement} */ body) { return body && body.isConnected && T.page === "exam"; }

  // ------------------------------------------------------------ cards
  // Cards the exam may draw on: shared selection rule via O.studyLab.selectCards
  // (one card per note so sibling cards don't duplicate exam questions).
  function poolInfo(dids, includeSubdecks) {
    var C = col(), S = O.studyLab;
    var list = Array.isArray(dids) ? dids.map(Number).filter(Boolean) : (dids ? [+dids] : []);
    if (S && S.selectCardsMulti) {
      return S.selectCardsMulti(C, { dids: list, includeSubdecks: includeSubdecks !== false, onePerNote: true, includeFiltered: false });
    }
    var did = list[0] || 0;
    if (S && S.selectCards) {
      return S.selectCards(C, { did: did, includeSubdecks: includeSubdecks !== false, onePerNote: true, includeFiltered: false });
    }
    var sub = did ? (includeSubdecks !== false ? C.subtreeIds(did) : (function () { var o = /** @type {Record<string, any>} */ ({}); o[did] = 1; return o; })()) : null;
    var hid = C.hiddenDeckIds(), seen = /** @type {Record<string, any>} */ ({}), /** @type {OSRCard[]} */ cards = [];
    C.d.cards.forEach(function (c) {
      var d = c.odid || c.did;
      if (c.queue < 0 || hid[d] || c.odid || (sub && !sub[d]) || seen[c.nid]) return;
      seen[c.nid] = 1; cards.push(c);
    });
    return { cards: cards, excluded: { hidden: 0, hiddenDeck: 0, filtered: 0, siblingCards: 0 }, totalInScope: cards.length };
  }
  function pool(/** @type {OSRDid} */ dids, /** @type {boolean} */ includeSubdecks) { return poolInfo(dids, includeSubdecks).cards; }
  function cardEvidence(/** @type {OSRCard} */ c) {
    var C = col(), S = O.studyLab;
    if (S && S.cardEvidence) return S.cardEvidence(C, c);
    try {
      var h = C.renderCard(c), q = clean(h.qText), a = clean(h.aText);
      if (q && a.indexOf(q) === 0) a = a.slice(q.length).trim();
      return { cid: c.id, nid: c.nid, q: q, a: a, spec: "", extraFields: [], passage: "", uninspected: [], hasMediaOnly: false, extract: { q: cut(q, 160), a: cut(a, 180) } };
    } catch (e) { return null; }
  }
  function formatCardForPrompt(ev, /** @type {string} */ label) {
    var S = O.studyLab;
    if (S && S.formatCardEvidence) return S.formatCardEvidence(ev, { label: label });
    return (label ? label + ". " : "") + "[card:" + ev.cid + "] " + (ev.spec ? "[spec " + ev.spec + "] " : "") + "Q: " + ev.q + "\nA: " + ev.a;
  }
  // Studied cards first (that's what you know), shuffled, then new ones.
  function pick(/** @type {OSRDid} */ did, /** @type {number} */ n, /** @type {boolean} */ includeSubdecks) {
    var all = pool(did, includeSubdecks), seen = shuffle(all.filter(function (/** @type {OSRCard} */ c) { return c.reps > 0; })), fresh = shuffle(all.filter(function (/** @type {OSRCard} */ c) { return !(c.reps > 0); }));
    return seen.concat(fresh).slice(0, n);
  }
  function defaultDeck() {
    var C = col(), hid = C.hiddenDeckIds(), cur = C.d.conf.curDeck;
    if (!cur || !C.deck[cur] || hid[cur] || C.deck[cur].dyn) return 0;
    var ids = C.subtreeIds(cur);  // an empty deck (often Default) would open on "No eligible cards"
    return C.d.cards.some(function (/** @type {any} */ c) { return ids[c.odid || c.did]; }) ? cur : 0;
  }

  // ------------------------------------------------------------ writing the paper
  function genPrompt(style, /** @type {OSRCard[]} */ cards, /** @type {number} */ n, /** @type {number} */ marks, /** @type {number} */ mcqN, /** @type {boolean} */ extended) {
    return [
      "You are an experienced examiner writing a practice exam paper" + (style ? " for " + style : "") + ".",
      "Write " + n + " exam questions that test the ideas in the student's flashcards below, " + (style ? "in the style, wording and difficulty of real " + style + " exams." : "in the style, wording and difficulty of real exams for this subject and level. Work out the subject and level from the cards.") + " Together they should be worth about " + marks + " marks.",
      "",
      "Rules:",
      "- Base every question on one or more flashcards and list their labels (like \"c4\") in \"cards\". Read the complete text of each card, including worked steps, extra fields and points near the end. Skip flashcards that don't belong to " + (style ? "this exam" : "the subject most of the cards are about") + ". If fewer good questions are possible, write fewer: never pad with questions the cards don't support.",
      "- If a flashcard notes [Uninspected evidence: ...] (such as an image or audio clip you cannot see), do not invent details from that uninspected media. Only test facts clearly supported by the text, or skip the card if the text alone is insufficient.",
      "- Give each question a short \"topic\" (two to five words) naming the part of the course it tests. Use the same wording for questions on the same topic. Where a flashcard gives a [spec] point, name the topic from it.",
      "- Use the command words this kind of exam uses (for example State, Describe, Explain, Suggest, Compare, Calculate, Evaluate, Discuss). Put the one you used in \"command\".",
      mcqN ? "- Make " + mcqN + " of them multiple choice: four options (no letters in the option text), exactly one correct, plausible distractors based on common misconceptions, 1 mark, \"answer\" is the letter A–D." : "- Do not write multiple-choice questions.",
      "- Write the rest as structured questions worth 1 to 4 marks. Vary the demand: some recall, some application to an unfamiliar context, and data, sources or calculations where the subject uses them." + (extended ? " Make exactly one of them an extended response worth 6 marks, marked by levels of response, with type \"extended\"." : ""),
      "- When a question needs a scenario, source, extract, experiment or data, put it in \"context\" as plain text. A small table may be written one row per line with cells separated by \" | \". No images or diagrams.",
      "- Mark schemes: \"scheme\" is a list of marking points, each worth 1 mark, written like a real mark scheme: \"/\" between alternatives and notes in brackets such as (ALLOW ...), (IGNORE ...), (DO NOT ALLOW ...). Give at least as many points as the question has marks. For a calculation give the correct answer with units, and a point for the working.",
      extended ? "- For the 6-mark question, \"levels\" holds descriptors for Level 3 (5–6 marks), Level 2 (3–4 marks) and Level 1 (1–2 marks), and \"scheme\" holds the indicative content." : "",
      "- Never give away the answer in the question or the context. Keep each question self-contained. Write in the language and spelling of the flashcards, in plain text only.",
      "- \"subject\" names the exam in a few words, for example \"A Level Chemistry\" or \"GCSE History\"" + (style ? " (here: " + style + ")" : "") + ".",
      "",
      "Reply with JSON only: {\"subject\": \"...\", \"questions\": [{\"topic\": \"...\", \"type\": \"mcq\" | \"short\" | \"extended\", \"command\": \"Explain\", \"context\": \"\", \"q\": \"the question\", \"marks\": 3, \"options\": [\"...\", \"...\", \"...\", \"...\"] or null, \"answer\": \"B\" or null, \"scheme\": [\"...\"], \"levels\": {\"3\": \"...\", \"2\": \"...\", \"1\": \"...\"} or null, \"cards\": [\"c4\"]}]}",
      "",
      "Flashcards (complete evidence):",
      cards.map(function (c, i) { return formatCardForPrompt(c.t, "c" + (i + 1)); }).join("\n\n")
    ].filter(function (l) { return l !== ""; }).join("\n");
  }
  function tidyQ(x, /** @type {OSRCard[]} */ cards) {
    if (!x || typeof x !== "object" || !String(x.q || "").trim()) return null;
    var type = x.type === "mcq" ? "mcq" : x.type === "extended" ? "extended" : "short";
    var q = /** @type {Record<string, any>} */ ({ topic: cut(String(x.topic || "").replace(/\s+/g, " ").trim(), 60) || "General", type: type, command: cut(String(x.command || ""), 20),
      context: cut(String(x.context || "").trim(), 1500), q: cut(String(x.q).trim(), 800), cards: [] });
    (Array.isArray(x.cards) ? x.cards : []).forEach(function (l) { var m = /(\d+)/.exec(String(l)), c = m && cards[+m[1] - 1]; if (c && q.cards.indexOf(c.c.id) < 0) q.cards.push(c.c.id); });
    if (type === "mcq") {
      var opts = Array.isArray(x.options) ? x.options.map(function (o) { return cut(String(o || "").replace(/^\s*[A-D][).:]\s+/, "").trim(), 300); }).filter(Boolean) : [];
      var ans = String(x.answer || "").trim().toUpperCase().charAt(0);
      if (opts.length !== 4 || "ABCD".indexOf(ans) < 0 || !ans) return null;
      q.options = opts; q.answer = ans; q.marks = 1; q.scheme = [ans + ": " + opts["ABCD".indexOf(ans)]];
      return q;
    }
    q.scheme = (Array.isArray(x.scheme) ? x.scheme : []).map(function (s) { return cut(String(s || "").trim(), 400); }).filter(Boolean).slice(0, 14);
    if (!q.scheme.length) return null;
    q.marks = Math.max(1, Math.min(type === "extended" ? 6 : 9, Math.round(+x.marks) || 1));
    if (type === "extended") {
      q.marks = 6;
      var L = x.levels && typeof x.levels === "object" ? x.levels : {};
      q.levels = { 3: cut(String(L[3] || L["3"] || L.L3 || ""), 600), 2: cut(String(L[2] || L["2"] || L.L2 || ""), 600), 1: cut(String(L[1] || L["1"] || L.L1 || ""), 600) };
    } else if (q.marks > q.scheme.length) q.marks = q.scheme.length;
    return q;
  }
  function buildBatches(picked, /** @type {number} */ targetBatches) {
    var S = O.studyLab;
    var maxCards = Math.max(3, Math.ceil(picked.length / Math.max(1, targetBatches)));
    if (S && S.batchEvidence) return S.batchEvidence(picked, { maxBatchChars: 16000, maxCards: maxCards });
    var out = [];
    for (var i = 0; i < picked.length; i += maxCards) out.push(picked.slice(i, i + maxCards));
    return out;
  }
  // A few calls side by side, each writing up to five questions from its own
  // cards, reducing batch size automatically when cards are long so evidence
  // is not truncated.
  function writePaper(opt, onStep) {
    var L = LENGTHS[opt.len], n = L.q, mcqTotal = opt.mcq ? Math.round(n / 4) : 0;
    var picked = pick(opt.dids && opt.dids.length ? opt.dids : opt.did, Math.min(150, n * 7), opt.sub !== false).map(function (c) { return { c: c, t: cardEvidence(c) }; }).filter(function (x) { return x.t && (x.t.q || x.t.a || (x.t.extraFields && x.t.extraFields.length) || x.t.hasMediaOnly); });
    if (O.offline && O.offline()) return Promise.reject({ message: "You're offline. Writing a paper needs the tutor: reconnect and try again." });
    // A picture-only card gives the writer nothing to read: leave it out.
    var mediaOnly = picked.length; picked = picked.filter(function (x) { return !x.t.hasMediaOnly; }); mediaOnly -= picked.length;
    var textUsable = picked;
    if (picked.length < 3 || textUsable.length < 1) return Promise.reject({ message: picked.length || mediaOnly ? "That deck has too few text-backed cards to write an exam from. Pick a bigger deck or include subdecks." : "That deck has no eligible cards the exam can use (hidden and filtered cards are left out)." });
    var cardBatches = buildBatches(picked, Math.max(1, Math.ceil(n / 5)));
    if (cardBatches.length > n) cardBatches = cardBatches.slice(0, n);
    var batches = cardBatches.length, jobs = [], left = n, mcqLeft = mcqTotal, done = 0, subject = "";
    for (var b = 0; b < batches; b++) {
      var bn = Math.max(1, Math.ceil(left / (batches - b))), bm = Math.min(bn, Math.ceil(mcqLeft / (batches - b)));
      left = Math.max(0, left - bn); mcqLeft = Math.max(0, mcqLeft - bm);
      jobs.push({ n: bn, mcq: bm, cards: cardBatches[b], extended: b === 0 && opt.len !== "short", marks: Math.max(1, Math.round(L.marks * bn / n)) });
    }
    onStep(0, jobs.length);
    return limit(jobs.map(function (j) {
      return function () {
        return O.ask(genPrompt(opt.style, j.cards, j.n, j.marks, j.mcq, j.extended), "complex").then(function (r) {
          done++; onStep(done, jobs.length);
          if (r && r.subject && !subject) subject = cut(String(r.subject).trim(), 60);
          return (r && Array.isArray(r.questions) ? r.questions : []).map(function (x) { return tidyQ(x, j.cards); }).filter(Boolean).slice(0, j.n + 1);
        }, function (/** @type {Event} */ e) { done++; onStep(done, jobs.length); return { error: e }; });
      };
    }), 3).then(function (res) {
      /** @type {any[]} */ var qs = [], /** @type {any} */ err = null, seenQ = /** @type {Record<string, any>} */ ({}), ext = 0;
      res.forEach(function (r) { if (r && r.error) err = err || r.error; else qs = qs.concat(r); });
      qs = qs.filter(function (q) { var k = q.q.toLowerCase().slice(0, 80); if (seenQ[k]) return false; seenQ[k] = 1; if (q.type === "extended" && ext++) return false; return true; });
      if (!qs.length) throw err || { message: "The tutor couldn't write questions from these cards" + (opt.style ? " for " + opt.style : "") + ". Try another deck" + (opt.style ? " or clear the exam name" : "") + "." };
      // multiple choice first, then grouped by topic, the long answer last
      var rank = function (q) { return q.type === "mcq" ? 0 : q.type === "extended" ? 2 : 1; }, first = /** @type {Record<string, any>} */ ({});
      qs.forEach(function (q, i) { if (!(q.topic in first)) first[q.topic] = i; });
      qs = qs.map(function (q, i) { return { q: q, i: i }; }).sort(function (a, b) { return rank(a.q) - rank(b.q) || (rank(a.q) === 1 ? first[a.q.topic] - first[b.q.topic] : 0) || a.i - b.i; }).map(function (x) { return x.q; });
      return { qs: qs, subject: opt.style || subject };
    });
  }
  function limit(fns, /** @type {number} */ k) {
    var out = new Array(fns.length), i = 0;
    function next() { if (i >= fns.length) return Promise.resolve(); var j = i++; return fns[j]().then(function (v) { out[j] = v; return next(); }); }
    var ps = []; for (var x = 0; x < Math.min(k, fns.length); x++) ps.push(next());
    return Promise.all(ps).then(function () { return out; });
  }

  // ------------------------------------------------------------ marking
  function markPrompt(q, answer, subject) {
    var C = col(), /** @type {any[]} */ uninspected = [];
    var cards = (q.cards || []).map(function (id, /** @type {number} */ idx) {
      var c = C.card[id], ev = c && cardEvidence(c);
      if (!ev) return "";
      if (ev.uninspected && ev.uninspected.length) uninspected = uninspected.concat(ev.uninspected);
      return formatCardForPrompt(ev, "Source " + (idx + 1));
    }).filter(Boolean).join("\n\n");
    return [
      "You are an experienced examiner" + (subject ? " for " + subject : "") + ". Mark one student answer strictly against the mark scheme, the way real examiners do.",
      "",
      (q.context ? "Context: " + q.context + "\n" : "") + "Question (" + plural(q.marks, "mark") + "): " + q.q,
      "",
      q.type === "extended"
        ? "This is a levels-of-response question. Level 3 (5–6 marks): " + q.levels[3] + "\nLevel 2 (3–4 marks): " + q.levels[2] + "\nLevel 1 (1–2 marks): " + q.levels[1] + "\n0 marks: no response or nothing worthy of credit.\nIndicative content:\n" + q.scheme.map(function (s, i) { return (i + 1) + ". " + s; }).join("\n")
        : "Mark scheme (1 mark a point, " + q.marks + " marks at most):\n" + q.scheme.map(function (s, i) { return (i + 1) + ". " + s; }).join("\n"),
      cards ? "\nComplete source flashcards (for reference):\n" + cards : "",
      uninspected.length ? "\nNote on uninspected evidence: " + uninspected.join("; ") + ". If any marking point depends on visual or audio evidence you could not inspect, do not guess — state this clearly in \"insufficientEvidence\" and in feedback." : "",
      "",
      "Student's answer:\n\"\"\"\n" + answer + "\n\"\"\"",
      "",
      "Rules: credit a point only when the answer clearly makes it, in any wording that means the same thing. Follow the scheme's ALLOW, IGNORE and DO NOT ALLOW notes. Check the complete source flashcard evidence (including later steps, calculations and extra fields). A wrong statement that contradicts a correct one cancels that mark. Ignore spelling unless it changes the meaning (for example a different technical term) or the scheme says spelling counts. Never give more than " + q.marks + " marks." +
        (q.type === "extended" ? " Decide the level from the content first, then the mark within the level from how clear and well linked the answer is." : ""),
      "",
      "Reply with JSON only: {\"marks\": 2, \"hit\": [1, 3], \"feedback\": \"one or two sentences to the student: what earned marks and what was missing\", \"model\": \"a short answer that would get full marks\", \"tip\": \"one exam-technique tip for this kind of question, or null\", \"insufficientEvidence\": \"note if any point could not be verified from text alone, or null\"}",
      "\"hit\" lists the numbers of the points credited."
    ].join("\n");
  }
  function markOne(run, i) {
    var q = run.qs[i], a = String(run.ans[i] || "").trim();
    if (q.type === "mcq") { var ok = a === q.answer; run.res[i] = { marks: ok ? 1 : 0, hit: ok ? [1] : [], feedback: ok ? "" : "The answer is " + q.answer + "." }; return Promise.resolve(); }
    if (!a) { run.res[i] = { marks: 0, hit: [], feedback: "No answer given.", model: "" }; return Promise.resolve(); }
    return O.ask(markPrompt(q, cut(a, 4000), run.subject), "default").then(function (r) {
      var m = Math.max(0, Math.min(q.marks, Math.round(+(r && r.marks)) || 0));
      var hit = (Array.isArray(r && r.hit) ? r.hit : []).map(Number).filter(function (n, k, arr) { return n >= 1 && n <= q.scheme.length && arr.indexOf(n) === k; });
      // Point-marked questions: the mark can't be more than the points hit.
      if (!(q.levels && q.type === "extended") && Array.isArray(r && r.hit)) m = Math.min(m, hit.length);
      run.res[i] = { marks: m, hit: hit, feedback: cut(String((r && r.feedback) || ""), 600), model: cut(String((r && r.model) || ""), 1200), tip: r && r.tip ? cut(String(r.tip), 300) : "", insufficientEvidence: r && r.insufficientEvidence ? cut(String(r.insufficientEvidence), 300) : "" };
    }, function (/** @type {Event} */ e) { run.res[i] = { error: O.askError(e) }; });
  }
  // Marks every answer still unmarked (or whose marking failed), three at a time.
  function markAll(run, onStep) {
    run.res = run.res || {};
    var todo = run.qs.map(function (q, i) { return i; }).filter(function (i) { return !run.res[i] || run.res[i].error; });
    if (todo.length && !run.marking && O.offline && O.offline()) return Promise.reject({ message: "You're offline. Your answers are saved: reconnect and press Try again to mark them." });
    todo.forEach(function (i) { delete run.res[i]; });
    if (run.marking) return run.marking;
    var n = 0;
    run.marking = limit(todo.map(function (i) { return function () { return markOne(run, i).then(function () { n++; commit(); onStep && onStep(n, todo.length); }); }; }), 3)
      .then(function () { delete run.marking; finishRun(run); }, function (e) { delete run.marking; throw e; });
    return run.marking;
  }
  function score(run) {
    var got = 0, max = 0, topics = /** @type {Record<string, any>} */ ({});
    run.qs.forEach(function (q, i) {
      var r = run.res && run.res[i], g = r && !r.error ? r.marks : 0;
      got += g; max += q.marks;
      var k = topicOf(q), t = topics[k] || (topics[k] = [0, 0]); t[0] += g; t[1] += q.marks;
    });
    return { got: got, max: max, topics: topics };
  }
  function finishRun(run) {
    var X = store(), s = score(run);
    run.phase = "done"; run.got = s.got; run.max = s.max; run.topics = s.topics;
    if (X.run && X.run.id === run.id) X.run = null;
    X.history = X.history.filter(function (h) { return h.id !== run.id; });
    X.history.unshift(run);
    // keep the full paper for the last few; older ones keep their scores
    X.history = X.history.slice(0, KEEP_ALL).map(function (h, i) {
      if (i < KEEP_FULL || !h.qs) return h;
      return { id: h.id, at: h.at, subject: titleOf(h), len: h.len, deckName: h.deckName, used: h.used, got: h.got, max: h.max, topics: h.topics, n: h.qs.length };
    });
    commit();
  }

  // ------------------------------------------------------------ the page
  D.addEventListener("keydown", function (e) { if (W.__osrExamKeys && T.page === "exam") W.__osrExamKeys(e); });
  if (W.osrDispose) W.osrDispose(function () { stopTick(); W.__osrExamKeys = null; });
  /** @type {number | null} */ var tick = null;
  T.stopClock = stopTick;
  function stopTick() { if (tick) { clearInterval(tick); tick = null; } }

  TABS.exam = function (/** @type {HTMLElement} */ body, args, tools) {
    stopTick();
    var X = store(), run = X.run;
    body.classList.add("osr-exam");
    if (args.result) {
      var h = X.history.filter(function (x) { return x.id === args.result; })[0];
      if (h) return results(body, tools, h);
    }
    if (run && run.phase === "taking") return taking(body, tools, run);
    if (run && run.phase === "marking") return marking(body, tools, run);
    setup(body, tools, args);
    if (T.sandbox) T.sandbox(body, tools, args);
  };
  function again(args) { T.mount("exam", args || {}); }

  // ---- setup and past papers
  function setup(/** @type {HTMLElement} */ body, tools, args) {
    var X = store(), C = col(), s = O.settings(), pref = s.exam || {};
    var initDids = args.did != null ? (+args.did ? [+args.did] : [])
      : Array.isArray(pref.dids) ? pref.dids.map(Number).filter(function (id) { return C.deck[id] && !C.deck[id].dyn; })
      : (pref.did && C.deck[pref.did] ? [+pref.did] : (defaultDeck() ? [defaultDeck()] : []));
    var subDefault = pref.sub != null ? pref.sub !== false : (C.d.settings && C.d.settings.examIncludeSubdecks !== false);
    var opt = { did: initDids[0] || 0, dids: initDids, sub: subDefault, style: String(pref.style || ""), len: LENGTHS[pref.len] ? pref.len : "standard", pace: PACE[pref.pace] ? pref.pace : "exam", mcq: pref.mcq !== false };
    function seg(/** @type {string} */ key, map, /** @type {string} */ lab) {
      return '<div class="osr-field"><span>' + lab + '</span><div class="osr-seg osr-exam-seg" role="radiogroup" aria-label="' + lab + '" data-k="' + key + '">' + Object.keys(map).map(function (k) {
        return '<button type="button" role="radio" data-v="' + k + '" aria-checked="' + (opt[key] === k) + '" class="' + (opt[key] === k ? "on" : "") + '">' + esc(map[k].label || map[k].name) + "</button>";
      }).join("") + "</div></div>";
    }
    body.innerHTML =
      '<section class="osr-card-panel osr-exam-setup">' +
        '<h3>Sit a practice paper</h3>' +
        '<p class="dim small">The tutor writes exam questions from your ticked decks, with marks in brackets as on a real paper. When you finish or time runs out, it marks each answer against a mark scheme. Your cards’ schedules don’t change.</p>' +
        '<div class="osr-field"><span>Questions from <i class="dim">(tick one or more decks, or leave blank for all)</i></span><div data-x="dtick"></div></div>' +
        '<label class="osr-field"><span>Exam or subject <i class="dim">(optional)</i></span><input type="text" data-x="style" maxlength="80" autocomplete="off" value="' + esc(opt.style) + '" placeholder="' + esc(stylePlaceholder()) + '"></label>' +
        '<p class="dim small osr-exam-paperline">Name the exam to match its style, such as an exam board and level. Leave it empty and the tutor works out the subject from your cards.</p>' +
        seg("len", LENGTHS, "Length") +
        seg("pace", PACE, "Time") +
        '<label class="osr-check" data-x="mcqrow"><input type="checkbox" data-x="mcq"' + (opt.mcq ? " checked" : "") + "> Start with multiple-choice questions</label>" +
        '<div class="osr-exam-elig" data-x="elig" hidden></div>' +
        '<div class="osr-actions"><span class="dim small" data-x="sum"></span><button type="button" class="osr-btn primary" data-x="go">Write my paper</button></div>' +
        '<div class="osr-exam-gen" data-x="gen" hidden></div>' +
      "</section>" + past(X) + weak();
    // a past paper opens its marked results
    $$(".osr-exam-pastrow[data-id]", body).forEach(function (b) { b.onclick = function () { again({ result: b.dataset.id }); }; });
    wireTrends(body);
    var tickBox = $('[data-x="dtick"]', body);
    var go = $('[data-x="go"]', body), gen = $('[data-x="gen"]', body), eligBox = $('[data-x="elig"]', body);
    /** @type {any} */ var picker = null;
    /** @type {number} */ var poolGen, /** @type {string} */ poolKey, /** @type {any} */ info;
    function sync() {
      opt.did = opt.dids[0] || 0;
      var key = opt.dids.join(",") + ":" + (opt.sub ? 1 : 0);
      if (poolGen !== col().gen || poolKey !== key) {
        poolKey = key; poolGen = col().gen; info = poolInfo(opt.dids, opt.sub);
      }
      var L = LENGTHS[opt.len], secs = Math.round(L.marks * SEC_PER_MARK * PACE[opt.pace].f), n = info.cards.length;
      var S = O.studyLab;
      var excl = S && S.formatExclusions ? S.formatExclusions(info.excluded) : "";
      $('[data-x="sum"]', body).textContent = "About " + L.q + " questions and " + L.marks + " marks" + (secs ? " in " + fmtMins(secs) : ", no time limit") + ". " +
        (n ? plural(n, "eligible card") + " (one per note)" : "No eligible cards") + (excl ? " · excluding " + excl : "") + ".";
      var eligible = n >= 3;
      if (!O._examGen) go.disabled = !eligible;
      if (!eligible) {
        var msg = n ? "Needs at least 3 eligible cards to write a practice paper (currently " + n + ")." : "No eligible cards in this selection" + (excl ? " (" + excl + " excluded)." : ".");
        var suggest = opt.dids.length === 1 && S && S.nearestSuitableParent ? S.nearestSuitableParent(col(), opt.dids[0], 3, { onePerNote: true, includeFiltered: false }) : null;
        var canEnableSub = opt.dids.length > 0 && !opt.sub && poolInfo(opt.dids, true).cards.length >= 3;
        eligBox.hidden = false;
        eligBox.innerHTML = '<p class="dim small" style="margin:6px 0 0;">' + esc(msg) +
          (canEnableSub ? ' <button type="button" class="osr-link" data-x="enablesub">Include subdecks</button>' : "") +
          (!canEnableSub && suggest ? ' <button type="button" class="osr-link" data-x="useparent">Use ' + esc(suggest.name.split("::").pop()) + " (" + plural(suggest.count, "card") + ")</button>" : "") +
          (!canEnableSub && !suggest && opt.dids.length ? ' <button type="button" class="osr-link" data-x="useall">Use all decks</button>' : "") +
          "</p>";
        var enSub = $('[data-x="enablesub"]', eligBox);
        if (enSub) enSub.onclick = function () { opt.sub = true; if (picker) picker.setSelection(opt.dids, true); else { sync(); commit(); } };
        var useP = $('[data-x="useparent"]', eligBox);
        if (useP && suggest) useP.onclick = function () { opt.dids = suggest.did ? [suggest.did] : []; opt.sub = true; if (picker) picker.setSelection(opt.dids, true); else { sync(); commit(); } };
        var useAll = $('[data-x="useall"]', eligBox);
        if (useAll) useAll.onclick = function () { opt.dids = []; opt.sub = true; if (picker) picker.setSelection([], true); else { sync(); commit(); } };
      } else {
        eligBox.hidden = true; eligBox.innerHTML = "";
      }
      s.exam = { did: opt.did, dids: opt.dids.slice(), sub: opt.sub, style: opt.style, len: opt.len, pace: opt.pace, mcq: opt.mcq };
      if (col().d.settings) col().d.settings.examIncludeSubdecks = opt.sub;
    }
    if (O.studyLab && O.studyLab.deckTicklist) {
      picker = O.studyLab.deckTicklist(tickBox, {
        col: C, selected: opt.dids, includeSubdecks: opt.sub, onePerNote: true, maxHeight: "190px", emptyLabel: "All decks",
        onChange: function (st) { opt.dids = st.dids; opt.sub = st.includeSubdecks; sync(); commit(); }
      });
    }
    $$(".osr-exam-seg", body).forEach(function (g) {
      $$("button", g).forEach(function (b) {
        b.onclick = function () {
          opt[g.dataset.k] = b.dataset.v;
          $$("button", g).forEach(function (x) { var on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", String(on)); });
          sync(); commit();
        };
      });
    });
    $('[data-x="mcq"]', body).onchange = function (e) { opt.mcq = e.target.checked; sync(); commit(); };
    var sty = $('[data-x="style"]', body);
    sty.oninput = function () { opt.style = sty.value.replace(/\s+/g, " ").trim().slice(0, 80); sync(); };
    sty.onchange = function () { sync(); commit(); };
    sync();
    // A paper still being written when the page was left: show its progress.
    if (O._examGen) { go.disabled = true; gen.hidden = false; gen.innerHTML = genHtml(O._examGen.step, O._examGen.of); O._examGen.view = gen; }
    go.onclick = function () {
      if (O._examGen) return;
      go.disabled = true; gen.hidden = false;
      var job = O._examGen = { step: 0, of: 1, view: gen };
      var show = function (i, n) { job.step = i; job.of = n; if (job.view && job.view.isConnected) job.view.innerHTML = genHtml(i, n); };
      writePaper(opt, show).then(function (paper) {
        var qs = paper.qs;
        O._examGen = null;
        var X2 = store(), secs = Math.round(qs.reduce(function (a, q) { return a + q.marks; }, 0) * SEC_PER_MARK * PACE[opt.pace].f);
        var names = opt.dids.map(function (id) { return C.deck[id] && C.deck[id].name; }).filter(Boolean);
        var deckName = !names.length ? "All decks" : names.length === 1 ? names[0] : names[0].split("::").pop() + " + " + (names.length - 1) + " more";
        X2.run = { id: uid(), at: Date.now(), did: opt.did, dids: opt.dids.slice(), deckName: deckName, subject: paper.subject, len: opt.len, pace: opt.pace,
          secs: secs, deadline: 0, started: 0, qs: qs, ans: {}, flags: {}, cur: 0, phase: "taking" };
        commit();
        if (live(gen)) again({}); else O.toast("Your practice paper is ready in Exam practice. The clock starts when you open it.");
      }, function (e) {
        O._examGen = null;
        if (job.view && job.view.isConnected) { job.view.innerHTML = '<p class="osr-exam-err">' + esc(O.askError(e)) + "</p>"; go.disabled = false; }
        else O.toast(O.askError(e), "error");
      });
    };
  }
  // what the profile says you're studying for, as an example
  function stylePlaceholder() {
    var p = O.settings().profile || {}, b = String(p.bio || "").trim();
    return b ? "e.g. " + b : "e.g. A Level Chemistry, GCSE History, MCAT";
  }
  function genHtml(/** @type {number} */ i, /** @type {number} */ n) {
    return '<div class="osr-exam-genbar"><i' + (i ? ' style="width:' + Math.round(i / n * 100) + '%"' : "") + '></i></div><p class="dim small">Writing your paper' + (n > 1 && i ? ": " + i + " of " + n + " parts done" : "") + ". This takes a minute or two.</p>";
  }
  function past(X) {
    if (!X.history.length) return "";
    return '<section class="osr-card-panel"><h3>Past papers</h3><div class="osr-exam-past">' + X.history.slice(0, 12).map(function (h) {
      var pct = h.max ? Math.round(h.got / h.max * 100) : 0;
      return '<button type="button" class="osr-exam-pastrow"' + (h.qs ? ' data-id="' + esc(h.id) + '"' : " disabled") + '><span class="osr-exam-pastpct">' + pct + '%</span><span class="osr-exam-pastw"><b>' + esc(titleOf(h)) + "</b><small>" +
        esc(new Date(h.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })) + ", " + h.got + " of " + h.max + " marks, " + esc(String(h.deckName || "").split("::").pop()) + "</small></span></button>";
    }).join("") + "</div></section>";
  }
  // Each syllabus point (topic) across past papers, oldest sitting first:
  //   [{ topic, got, max, runs: [{ at, got, max }], trend (points of %, last vs first; null with
  //      one sitting), cards: [card ids behind marks lost on it], did }], weakest first.
  // cardExists(id) leaves out cards since removed.
  function topicTrends(history, cardExists) {
    var t = /** @type {Record<string, any>} */ ({});
    history.slice().sort(function (a, b) { return a.at - b.at; }).forEach(function (h) {
      var per = /** @type {Record<string, any>} */ ({});
      if (h.qs && h.res) {
        h.qs.forEach(function (q, i) {
          var r = h.res[i] || {}, name = topicOf(q), x = per[name] || (per[name] = [0, 0, {}]);
          x[0] += r.error ? 0 : Math.max(0, +r.marks || 0); x[1] += +q.marks || 0;
          if (r.error || (+r.marks || 0) < (+q.marks || 0)) (q.cards || []).forEach(function (id) { x[2][id] = 1; });
        });
      } else {
        for (var name in h.topics || {}) per[name] = [h.topics[name][0], h.topics[name][1], {}];
      }
      Object.keys(per).forEach(function (name) {
        var row = t[name] || (t[name] = { topic: name, got: 0, max: 0, runs: [], lostIds: {}, did: null });
        row.got += per[name][0]; row.max += per[name][1];
        row.runs.push({ at: h.at, got: per[name][0], max: per[name][1] });
        Object.assign(row.lostIds, per[name][2]);
        if (h.did) row.did = h.did;
      });
    });
    return Object.keys(t).map(function (k) {
      var row = t[k], f = row.runs[0], l = row.runs[row.runs.length - 1];
      return {
        topic: row.topic, got: row.got, max: row.max, runs: row.runs, did: row.did,
        trend: row.runs.length > 1 && f.max && l.max ? Math.round(100 * (l.got / l.max - f.got / f.max)) : null,
        cards: Object.keys(row.lostIds).map(Number).filter(function (id) { return !cardExists || cardExists(id); })
      };
    }).filter(function (r) { return r.max >= 3; }).sort(function (a, b) { return a.got / a.max - b.got / b.max || b.max - a.max; });
  }
  function spark(runs) {
    if (runs.length < 2) return '<span class="osr-exam-spark dim small">1 paper</span>';
    var W = 64, Hh = 18, last = runs.slice(-8), pts = last.map(function (r, /** @type {number} */ i, a) {
      var x = i * W / (a.length - 1), y = Hh - 2 - (r.max ? r.got / r.max : 0) * (Hh - 4);
      return x.toFixed(1) + "," + y.toFixed(1);
    });
    return '<svg class="osr-exam-spark" viewBox="-2 0 ' + (W + 4) + " " + Hh + '" width="' + (W + 4) + '" height="' + Hh + '" role="img" aria-label="Score on each paper: ' +
      last.map(function (r) { return r.max ? Math.round(100 * r.got / r.max) + "%" : "0%"; }).join(", ") + '"><polyline points="' + pts.join(" ") + '"/></svg>';
  }
  // Syllabus points by marks: weakest first, with the trend over papers and the way back in:
  // drill the cards behind lost marks, or make new cards for a point the deck barely covers.
  function trendRows() { return topicTrends(store().history, function (id) { return !!col().card[id]; }).slice(0, 8); }
  function weak() {
    var rows = trendRows();
    if (!rows.length) return "";
    return '<section class="osr-card-panel"><h3>Syllabus points by marks</h3><p class="dim small">Across your past papers, weakest first, with how each moved from your first paper to your latest.</p>' +
      '<div class="osr-exam-trends">' + rows.map(function (r, i) {
        var pct = r.max ? r.got / r.max : 0, tr = r.trend;
        return '<div class="osr-exam-trow"><div class="osr-exam-topic"><span class="osr-exam-tname">' + esc(r.topic) + '</span><span class="osr-exam-tbar" aria-hidden="true"><i style="width:' + Math.round(pct * 100) + '%" class="' + (pct >= 0.7 ? "ok" : pct >= 0.4 ? "mid" : "low") + '"></i></span><b>' + r.got + "/" + r.max + "</b></div>" +
          '<div class="osr-exam-tmeta">' + spark(r.runs) + (tr == null ? "" : '<span class="osr-exam-trend ' + (tr > 0 ? "up" : tr < 0 ? "down" : "") + '">' + (tr > 0 ? "\u25B2 " + tr + " pts" : tr < 0 ? "\u25BC " + -tr + " pts" : "no change") + "</span>") +
          '<span class="osr-exam-tacts">' + (r.cards.length ? '<button type="button" class="osr-btn small" data-tdrill="' + i + '">Drill ' + plural(r.cards.length, "card") + "</button>" : "") +
          '<button type="button" class="osr-btn small" data-tmake="' + i + '">Make cards</button></span></div></div>';
      }).join("") + "</div></section>";
  }
  function wireTrends(/** @type {HTMLElement} */ body) {
    var rows = trendRows();
    $$("[data-tdrill]", body).forEach(function (b) {
      b.onclick = function () {
        var r = rows[+b.dataset.tdrill], c0 = col().card[r.cards[0]];
        O.customSession(r.did && col().deck[r.did] ? r.did : c0.odid || c0.did, r.cards, { title: "Lost marks: " + r.topic });
      };
    });
    $$("[data-tmake]", body).forEach(function (b) {
      b.onclick = function () {
        var r = rows[+b.dataset.tmake];
        O.go("add", { did: r.did && col().deck[r.did] ? r.did : col().d.conf.curDeck, mode: "claude", point: r.topic });
      };
    });
  }
  function topicRows(/** @type {any[][]} */ rows) {
    return '<div class="osr-exam-topics">' + rows.map(function (r) {
      var pct = r[2] ? r[1] / r[2] : 0;
      return '<div class="osr-exam-topic"><span class="osr-exam-tname">' + esc(r[0]) + '</span><span class="osr-exam-tbar" aria-hidden="true"><i style="width:' + Math.round(pct * 100) + '%" class="' + (pct >= 0.7 ? "ok" : pct >= 0.4 ? "mid" : "low") + '"></i></span><b>' + r[1] + "/" + r[2] + "</b></div>";
    }).join("") + "</div>";
  }

  // ---- sitting the paper
  function taking(/** @type {HTMLElement} */ body, tools, run) {
    // the clock starts when the paper is first opened
    if (!run.started) { run.started = Date.now(); run.deadline = run.secs ? run.started + run.secs * 1000 : 0; commit(); }
    var total = run.qs.reduce(function (a, q) { return a + q.marks; }, 0);
    tools.innerHTML = (run.secs ? '<div class="osr-exam-clock" role="timer" aria-live="off" data-x="clock"></div>' : '<div class="osr-exam-clock untimed">Untimed</div>');
    body.innerHTML =
      '<div class="osr-exam-paper">' +
        '<header class="osr-exam-cover"><div><b>' + esc(titleOf(run)) + "</b><span>" + esc(String(run.deckName || "").split("::").pop()) + "</span></div><div class=\"osr-exam-total\">" + plural(total, "mark") + "</div></header>" +
        '<article class="osr-exam-q" data-x="q" aria-live="polite"></article>' +
        '<nav class="osr-exam-nav"><button type="button" class="osr-btn" data-x="prev">Previous</button><button type="button" class="osr-btn" data-x="flag" aria-pressed="false">Flag</button><button type="button" class="osr-btn primary" data-x="next">Next</button></nav>' +
      "</div>" +
      '<section class="osr-card-panel osr-exam-map"><div class="osr-exam-dots" role="list" data-x="dots"></div><div class="osr-actions"><span class="dim small" data-x="left"></span><button type="button" class="osr-btn" data-x="quit">Abandon</button><button type="button" class="osr-btn primary" data-x="finish">Finish and mark</button></div></section>';
    var qBox = $('[data-x="q"]', body), dots = $('[data-x="dots"]', body), /** @type {any} */ saveT = null;
    function answered(i) { return String(run.ans[i] || "").trim() !== ""; }
    function show(i) {
      run.cur = Math.max(0, Math.min(run.qs.length - 1, i));
      var q = run.qs[run.cur], n = run.cur + 1;
      qBox.innerHTML = '<div class="osr-exam-qhead"><span class="osr-exam-qn">' + n + '</span><span class="dim small">' + esc(topicOf(q)) + "</span></div>" +
        (q.context ? '<div class="osr-exam-ctx">' + ctxHtml(q.context) + "</div>" : "") +
        '<p class="osr-exam-stem"><span>' + esc(q.q) + '</span><span class="osr-exam-marks">[' + q.marks + "]</span></p>" +
        (q.type === "mcq"
          ? '<div class="osr-exam-opts" role="radiogroup" aria-label="Your answer">' + q.options.map(function (o, k) {
              var L = "ABCD"[k], on = run.ans[run.cur] === L;
              return '<button type="button" role="radio" aria-checked="' + on + '" class="osr-exam-opt' + (on ? " on" : "") + '" data-l="' + L + '"><span class="osr-exam-letter">' + L + "</span><span>" + esc(o) + "</span></button>";
            }).join("") + "</div>"
          : '<textarea class="osr-exam-lines" data-x="ans" rows="' + (q.type === "extended" ? 14 : Math.max(3, q.marks * 2)) + '" aria-label="Your answer to question ' + n + '" placeholder="Write your answer" spellcheck="true">' + esc(run.ans[run.cur] || "") + "</textarea>" +
            (q.type === "extended" ? '<p class="dim small">The quality of your extended response will be assessed in this question.</p>' : ""));
      $$(".osr-exam-opt", qBox).forEach(function (b) {
        b.onclick = function () {
          run.ans[run.cur] = run.ans[run.cur] === b.dataset.l ? "" : b.dataset.l;
          $$(".osr-exam-opt", qBox).forEach(function (x) { var on = run.ans[run.cur] === x.dataset.l; x.classList.toggle("on", on); x.setAttribute("aria-checked", String(on)); });
          commit(); paintDots();
        };
      });
      var ta = $('[data-x="ans"]', qBox);
      if (ta) ta.oninput = function () { run.ans[run.cur] = ta.value; clearTimeout(saveT); saveT = setTimeout(commit, 1200); paintDots(); };
      // speak an answer instead of typing it (Settings > Voice)
      var mic = ta && O.voice && O.voice.micFor(ta, { toast: function (m) { O.toast(m); } });
      if (mic) { var mw = D.createElement("div"); mw.className = "osr-exam-dictate"; mw.appendChild(mic); ta.parentNode.insertBefore(mw, ta.nextSibling); }
      $('[data-x="prev"]', body).disabled = run.cur === 0;
      $('[data-x="next"]', body).textContent = run.cur === run.qs.length - 1 ? "Review answers" : "Next";
      var fl = $('[data-x="flag"]', body); fl.setAttribute("aria-pressed", String(!!run.flags[run.cur])); fl.classList.toggle("on", !!run.flags[run.cur]);
      paintDots();
    }
    function paintDots() {
      dots.innerHTML = run.qs.map(function (q, i) {
        return '<button type="button" role="listitem" class="osr-exam-dot' + (answered(i) ? " done" : "") + (run.flags[i] ? " flag" : "") + (i === run.cur ? " cur" : "") + '" data-i="' + i + '" aria-label="Question ' + (i + 1) + (answered(i) ? ", answered" : ", not answered") + (run.flags[i] ? ", flagged" : "") + '"' + (i === run.cur ? ' aria-current="step"' : "") + ">" + (i + 1) + "</button>";
      }).join("");
      $$(".osr-exam-dot", dots).forEach(function (b) { b.onclick = function () { flushText(); show(+b.dataset.i); scrollTop(); }; });
      var un = run.qs.filter(function (q, i) { return !answered(i); }).length;
      $('[data-x="left"]', body).textContent = un ? plural(un, "question") + " not answered" : "Every question answered";
    }
    T.flushExam = flushText;
    function flushText() { if (saveT) { clearTimeout(saveT); saveT = null; commit(); } }
    function scrollTop() { var p = $(".osr-exam-paper", body); if (p && p.getBoundingClientRect().top < 0) p.scrollIntoView({ block: "start" }); }
    $('[data-x="prev"]', body).onclick = function () { flushText(); show(run.cur - 1); scrollTop(); };
    $('[data-x="next"]', body).onclick = function () {
      flushText();
      if (run.cur < run.qs.length - 1) { show(run.cur + 1); scrollTop(); }
      else $('[data-x="finish"]', body).focus();
    };
    $('[data-x="flag"]', body).onclick = function () { if (run.flags[run.cur]) delete run.flags[run.cur]; else run.flags[run.cur] = 1; commit(); show(run.cur); };
    $('[data-x="finish"]', body).onclick = function () {
      flushText();
      var un = run.qs.filter(function (q, i) { return !answered(i); }).length, fl = Object.keys(run.flags).length;
      if (!un && !fl) return submit(false);
      T.confirm("Finish and mark your paper?", (un ? plural(un, "question") + " still " + (un === 1 ? "has" : "have") + " no answer. " : "") + (fl ? plural(fl, "question") + " flagged. " : "") + "You can’t change answers after this.", "Finish and mark", function () { submit(false); });
    };
    $('[data-x="quit"]', body).onclick = function () {
      T.confirm("Abandon this paper?", "Your answers are thrown away and nothing is marked.", "Abandon paper", function () { stopTick(); store().run = null; commit(); again({}); }, true);
    };
    function submit(/** @type {boolean} */ timeUp) {
      stopTick();
      run.used = Math.max(0, Math.round((Date.now() - (run.started || run.at)) / 1000));
      if (run.secs) run.used = Math.min(run.secs, run.used);
      run.phase = "marking"; run.timeUp = !!timeUp; commit();
      if (timeUp) T.toast("Time’s up. Pens down: your paper is being marked.");
      again({});
    }
    // the clock
    function paintClock() {
      if (!live(body)) { stopTick(); return; }
      if (!run.secs) return;
      var left = (run.deadline - Date.now()) / 1000, c = $('[data-x="clock"]', W.document);
      if (left <= 0) { flushText(); submit(true); return; }
      if (c) {
        c.textContent = fmtClock(left);
        c.classList.toggle("low", left <= Math.min(300, run.secs * 0.1));
        c.setAttribute("aria-label", fmtMins(left) + " left");
        // the clock speaks at five minutes and one minute
        var warn = left <= 61 ? 1 : left <= 301 ? 5 : 0;
        if (warn && run.warned !== warn && run.secs > warn * 120) { run.warned = warn; c.setAttribute("aria-live", "assertive"); T.toast(warn === 1 ? "One minute left." : "Five minutes left."); setTimeout(function () { c.setAttribute("aria-live", "off"); }, 1500); }
      }
    }
    if (run.secs) {
      if (run.deadline && run.deadline <= Date.now()) { submit(true); return; }
      paintClock(); tick = setInterval(paintClock, 1000);
    }
    // keys: [ and ] (or Alt+arrows) move between questions while not typing
    W.__osrExamKeys = function (e) {
      if (!live(body) || store().run !== run || run.phase !== "taking") return;
      var t = H.typing(e);
      if ((!t && e.key === "]") || (e.altKey && e.key === "ArrowRight")) { e.preventDefault(); $('[data-x="next"]', body).click(); }
      else if ((!t && e.key === "[") || (e.altKey && e.key === "ArrowLeft")) { e.preventDefault(); $('[data-x="prev"]', body).click(); }
    };

    show(run.cur || 0);
  }
  // Context text: plain paragraphs, and tables written as "a | b" or Markdown
  // "| a | b |" rows. A table needs two or more rows; Markdown's |---| divider
  // is dropped, and short rows are padded so every row has the header's cells.
  var TABLE_DIV = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  function ctxHtml(s) {
    var lines = String(s).split(/\n/), /** @type {string[]} */ out = [], /** @type {any[]} */ rows = [];
    function cells(/** @type {string} */ l) { return l.replace(/^\s*\||\|\s*$/g, "").split("|").map(function (c) { return c.trim(); }); }
    function flush() {
      if (!rows.length) return;
      if (rows.length < 2) { out.push("<p>" + esc(rows[0].raw.trim()) + "</p>"); rows = []; return; }
      var width = rows.reduce(function (m, r) { return Math.max(m, r.c.length); }, 0);
      out.push('<div class="osr-scrollx"><table class="osr-exam-table">' + rows.map(function (r, i) {
        var tag = i === 0 ? "th" : "td", c = r.c.slice(); while (c.length < width) c.push("");
        return "<tr>" + c.map(function (x) { return "<" + tag + (tag === "th" ? ' scope="col"' : "") + ">" + esc(x) + "</" + tag + ">"; }).join("") + "</tr>";
      }).join("") + "</table></div>");
      rows = [];
    }
    lines.forEach(function (l) {
      if (TABLE_DIV.test(l) && l.indexOf("-") >= 0 && (rows.length || l.indexOf("|") >= 0)) return;
      if (l.indexOf(" | ") >= 0 || /^\s*\|.*\|\s*$/.test(l)) rows.push({ raw: l, c: cells(l) });
      else { flush(); if (l.trim()) out.push("<p>" + esc(l.trim()) + "</p>"); }
    });
    flush();
    return out.join("");
  }

  // ---- marking
  function marking(/** @type {HTMLElement} */ body, tools, run) {
    tools.innerHTML = "";
    var n = run.qs.length;
    body.innerHTML = '<section class="osr-card-panel osr-exam-marking"><h3>' + (run.timeUp ? "Time’s up. " : "") + 'Marking your paper</h3><p class="dim">Each answer is checked against its mark scheme.</p><div class="osr-exam-genbar"><i data-x="bar"></i></div><p class="dim small" data-x="m"></p><div class="osr-actions" data-x="act" hidden></div></section>';
    function step(/** @type {number} */ i, of) { var b = $('[data-x="bar"]', body), m = $('[data-x="m"]', body); if (!b) return; var done = n - of + i; b.style.width = Math.round(Math.max(0.06, done / n) * 100) + "%"; m.textContent = done + " of " + n + " marked"; }
    step(0, run.qs.filter(function (q, i) { return !run.res || !run.res[i] || run.res[i].error; }).length);
    markAll(run, step).then(function () {
      if (live(body)) again({ result: run.id });
      else O.toast("Your practice paper is marked: " + run.got + " of " + run.max + " marks.");
    }, function (/** @type {Event} */ e) {
      if (!live(body)) return;
      var a = $('[data-x="act"]', body); a.hidden = false;
      a.innerHTML = '<span class="osr-exam-err">' + esc(O.askError(e)) + '</span><button type="button" class="osr-btn primary">Try again</button>';
      $("button", a).onclick = function () { again({}); };
    });
  }

  // ---- results
  function results(/** @type {HTMLElement} */ body, tools, h) {
    var s = score(h), pct = s.max ? Math.round(s.got / s.max * 100) : 0;
    var failed = h.qs.filter(function (q, i) { return h.res[i] && h.res[i].error; }).length;
    var lost = /** @type {Record<string, any>} */ ({}), /** @type {any[]} */ missedQs = [];
    h.qs.forEach(function (q, i) { var r = h.res[i]; if (!r || r.error || r.marks < q.marks) { missedQs.push(JSON.parse(JSON.stringify(q))); q.cards.forEach(function (id) { if (col().card[id]) lost[id] = 1; }); } });
    var lostIds = Object.keys(lost).map(Number);
    var topics = Object.keys(s.topics).map(function (r) { return [r, s.topics[r][0], s.topics[r][1]]; });
    tools.innerHTML = '<button type="button" class="osr-btn" data-x="new">New paper</button>';
    body.innerHTML =
      '<section class="osr-card-panel osr-exam-score">' +
        '<div class="osr-exam-big"><b>' + s.got + "</b><span>out of " + s.max + "</span></div>" +
        '<div class="osr-exam-scorew"><div class="osr-exam-pct">' + pct + "%</div>" +
          "<p>" + esc(titleOf(h)) + ". " + plural(h.qs.length, "question") + " from " + esc(String(h.deckName || "").split("::").pop()) + ". " +
          (h.secs ? (h.timeUp ? "You used all " + fmtMins(h.secs) + "." : "You took " + fmtMins(h.used || 0) + " of " + fmtMins(h.secs) + ".") : "Untimed.") + "</p>" +
          (failed ? '<p class="osr-exam-err">' + plural(failed, "answer") + ' couldn’t be marked. <button type="button" class="osr-link" data-x="remark">Mark again</button></p>' : "") +
          '<div class="osr-actions left">' +
            (missedQs.length ? '<button type="button" class="osr-btn primary" data-x="retryMissed">Retry missed questions (' + missedQs.length + ')</button>' : "") +
            (lostIds.length ? '<button type="button" class="osr-btn' + (missedQs.length ? "" : " primary") + '" data-x="study">Study the ' + plural(lostIds.length, "card") + " behind lost marks</button>" : "") +
          "</div>" +
        "</div></section>" +
      '<section class="osr-card-panel"><h3>By topic</h3>' + topicRows(topics) + "</section>" +
      '<section class="osr-exam-review" aria-label="Your answers">' + h.qs.map(function (q, i) { return reviewQ(h, q, i); }).join("") + "</section>";
    $('[data-x="new"]', tools).onclick = function () { again({}); };
    var retryBtn = $('[data-x="retryMissed"]', body);
    if (retryBtn) retryBtn.onclick = function () {
      var marks = missedQs.reduce(function (sum, q) { return sum + (q.marks || 1); }, 0);
      var f = (PACE[h.pace] || PACE.exam).f;
      var secs = f ? Math.round(marks * SEC_PER_MARK * f) : 0;
      var now = Date.now();
      store().run = { id: uid(), phase: "taking", at: now, started: now, deadline: secs ? now + secs * 1000 : 0, secs: secs,
        pace: h.pace || "exam", did: h.did || 0, deckName: h.deckName || "", subject: titleOf(h) + " (missed)",
        qs: missedQs, ans: {}, flags: {}, cur: 0 };
      commit(); again({});
    };
    var st = $('[data-x="study"]', body);
    if (st) st.onclick = function () {
      var did = h.did && col().deck[h.did] ? h.did : col().card[lostIds[0]].odid || col().card[lostIds[0]].did;
      O.customSession(did, lostIds);
    };
    var rm = $('[data-x="remark"]', body);
    if (rm) rm.onclick = function () {
      var X = store(); X.history = X.history.filter(function (x) { return x.id !== h.id; }); h.phase = "marking"; X.run = h; commit(); again({});
    };
    $$("[data-cid]", body).forEach(function (a) {
      a.onclick = function (/** @type {Event} */ e) { e.preventDefault(); T.mount("browse", { edit: +a.dataset.cid }); };
    });
  }
  function reviewQ(h, q, i) {
    var r = h.res[i] || { error: "Not marked." }, a = String(h.ans[i] || ""), full = !r.error && r.marks === q.marks, zero = !r.error && r.marks === 0;
    var hit = /** @type {Record<string, any>} */ ({}); (r.hit || []).forEach(function (n) { hit[n] = 1; });
    var yours = q.type === "mcq"
      ? '<div class="osr-exam-opts static">' + q.options.map(function (o, k) {
          var L = "ABCD"[k], cls = L === q.answer ? " right" : L === a ? " wrong" : "";
          return '<div class="osr-exam-opt' + cls + '"><span class="osr-exam-letter">' + L + "</span><span>" + esc(o) + "</span>" + (L === a ? '<small>Your answer</small>' : "") + "</div>";
        }).join("") + "</div>"
      : '<div class="osr-exam-yours"><h4>Your answer</h4>' + (a.trim() ? "<p>" + esc(a).replace(/\n/g, "<br>") + "</p>" : '<p class="dim">No answer.</p>') + "</div>";
    var scheme = q.type === "mcq" ? "" :
      '<div class="osr-exam-ms"><h4>Mark scheme</h4>' + (q.type === "extended" ? '<dl class="osr-exam-levels">' + [3, 2, 1].map(function (l) { return "<dt>Level " + l + " (" + (l * 2 - 1) + "–" + l * 2 + ")</dt><dd>" + esc(q.levels[l] || "") + "</dd>"; }).join("") + "</dl>" : "") +
        '<ol class="osr-exam-points">' + q.scheme.map(function (p, k) {
          var on = hit[k + 1];
          return '<li class="' + (on ? "hit" : "") + '"><span class="osr-exam-tick" aria-label="' + (on ? "Credited" : "Not credited") + '">' + (on ? "✓" : "") + "</span><span>" + esc(p) + "</span></li>";
        }).join("") + "</ol></div>";
    var fb = r.error ? '<p class="osr-exam-err">' + esc(r.error) + "</p>" :
      (r.feedback ? '<p class="osr-exam-fb">' + esc(r.feedback) + "</p>" : "") +
      (r.insufficientEvidence ? '<p class="osr-exam-tip"><b>Evidence note.</b> ' + esc(r.insufficientEvidence) + "</p>" : "") +
      (r.model ? '<div class="osr-exam-model"><h4>A full-mark answer</h4><p>' + esc(r.model) + "</p></div>" : "") +
      (r.tip ? '<p class="osr-exam-tip"><b>Exam tip.</b> ' + esc(r.tip) + "</p>" : "");
    var srcIds = (q.cards || []).filter(function (id) { return col().card[id]; });
    var srcNote = srcIds.length ? '<p class="dim small" style="margin-top:8px;">Source ' + plural(srcIds.length, "card") + ': ' + srcIds.map(function (id) { return '<a href="#browse" class="osr-link" data-cid="' + id + '">#' + id + "</a>"; }).join(", ") + "</p>" : "";
    return '<details class="osr-exam-rq ' + (r.error ? "err" : full ? "full" : zero ? "zero" : "part") + '"' + (full ? "" : " open") + ">" +
      '<summary><span class="osr-exam-qn">' + (i + 1) + '</span><span class="osr-exam-rqt">' + esc(cut(q.q, 140)) + '</span><span class="osr-exam-rqref">' + esc(topicOf(q)) + '</span><span class="osr-exam-got">' + (r.error ? "–" : r.marks) + "/" + q.marks + "</span></summary>" +
      '<div class="osr-exam-rqb">' + (q.context ? '<div class="osr-exam-ctx">' + ctxHtml(q.context) + "</div>" : "") +
        '<p class="osr-exam-stem"><span>' + esc(q.q) + '</span><span class="osr-exam-marks">[' + q.marks + "]</span></p>" + yours + scheme + fb + srcNote +
        "</div></details>";
  }
  T._exam = { topicTrends: topicTrends, poolInfo: poolInfo, cardEvidence: cardEvidence, genPrompt: genPrompt, markPrompt: markPrompt, buildBatches: buildBatches };

})(window);
