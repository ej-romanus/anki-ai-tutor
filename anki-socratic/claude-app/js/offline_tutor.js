/* Socratic Review — the tutor without AI: checks a typed answer against the card's key
   terms, on the device. Loaded with the review screen, not at start-up. */
(function (G) {
  "use strict";
  /** @type {any} */ var host = G; var K = host.OSRCore, S = host.OSR.studyLab;
  function cleanText(/** @type {unknown} */ s) { return String(s || "").replace(/\s+/g, " ").trim(); }

  // The tutor with no AI: a short, honest routine instead of a conversation.
  //   1. Answer in your own words. Each answer is checked against the answer's key terms
  //      (stopwords left out, plurals and -ing/-ed endings folded), and you hear which you missed.
  //   2. "Hint" reveals the answer step by step, like a cloze: how many key terms and their first
  //      letters, then the answer with every key term masked, then half of them shown, then all.
  //      Any hint marks the card as helped (capped at Again under the tutor rules).
  //   3. A word check can't recognise every good answer. When it doesn't know yours, you can
  //      compare it with the card and say yourself whether it makes the same point.
  //   4. Once you've covered most of it, you rate your own depth (1 recalled, 2 could explain,
  //      3 could apply), and the turn finishes with a grade for FSRS from what you covered,
  //      the hints you used and the depth you claimed.
  // State lives per card here, not in the chat: a new card (or a new chat) starts again.
  /** @type {Record<string, number>} */
  var OFFLINE_STOP = {};
  ("a an the and or but if then than so of to in on at by for from with without into onto over under about above below " +
   "between through during before after is are was were be been being am do does did done has have had having it its " +
   "this that these those there here which who whom whose what when where why how not no nor can could will would " +
   "shall should may might must also just very more most less least such some any each every both all other another " +
   "same own only as while because until via per i you he she we they me him her us them my your his our their " +
   "one two etc ie eg e.g i.e out up down off again further once toward towards quickly slowly rapidly usually often always never mainly mostly largely far much many even").split(" ").forEach(function (w) { OFFLINE_STOP[w] = 1; });
  function offStem(/** @type {any} */ w) {
    w = w.toLowerCase();
    if (w.length > 5) w = w.replace(/(abilit(?:y|ies)|able|ations?|ing|edly|ed|ies|es|ly|s)$/, function (/** @type {any} */ m) { return m === "ies" ? "y" : ""; }).replace(/(.{4})e$/, "$1");
    else if (w.length > 3) w = w.replace(/s$/, "");
    return w;
  }
  // Symbols and their names count as the same word ("K+" answers "potassium").
  /** @type {Record<string, string>} */
  var SYMBOL = { na: "sodium", k: "potassium", ca: "calcium", cl: "chloride", mg: "magnesium", fe: "iron", zn: "zinc", cu: "copper", h: "hydrogen", o2: "oxygen", h2o: "water", n2: "nitrogen" };
  // Words that mean the same in an answer. The first of each line stands for the rest.
  /** @type {Record<string, string>} */
  var SAME = {};
  ("increase rise raise raised rises rose grow grew growth climb elevate elevated high higher greater upregulate faster quicker accelerate speed speeds\n" +
   "decrease fall falls fell fallen drop dropped decline reduce reduction lessen low lower lowered smaller diminish downregulate slow slower slowed decelerate\n" +
   "large big huge\nsmall little tiny\n" +
   "begin start starts initiate commence\nstop end cease halt terminate\n" +
   "inhibit block blocks blocked prevent suppress\nactivate stimulate trigger promote\n" +
   "break split cleave breakdown broken\nmake produce create form forms synthesise synthesize generate made\n" +
   "release secrete discharge\nabsorb uptake\nattach bind binds bound join\nsurround enclose\n" +
   "need require\nuse uses utilise utilize\nkeep maintain retain\nshow demonstrate display\nhelp aid assist\n" +
   "lose losing lost loss\n" +
   "gain gaining gained\nspend spent\nhold held\n" +
   "open opened\nclose closed shut\nstrong powerful\nweak feeble\nimportant key crucial vital essential\n" +
   "change alter modify\nmove travel\nbuy bought purchase\ncountry nation\ncollide collision\nwar conflict\nking monarch\ndoctor physician\n" +
   "let allow permit enable\ngive provide supply offer\nget obtain receive acquire\nstay remain persist\nseparate divide\nconnect link\n" +
   "repair fix mend\nhalve half halves halved\nrebuild reconstruct rebuilt\nintend intention\npoor poverty\nillness disease sickness\nmedicine drug medication\nkill destroy\neat ingest consume\n" +
   "send transmit\ncarry transport deliver\nsurplus excess\nshortage scarcity\ncost price\npay payment paid\nsell sale sold\nmiddle centre center\nedge border boundary\n" +
   "answer response reply respond\nexact precise\nstage phase\nrotate spin\ntilt lean slant\n" +
   "heart cardiac\nkidney renal\nliver hepatic\nlung pulmonary\n" +
   "adrenaline epinephrine\nnoradrenaline norepinephrine\nglucose dextrose\nerythrocyte rbc\nleukocyte leucocyte wbc\nthrombocyte platelet\n" +
   "colour color\nhaemoglobin hemoglobin\noxidation oxidise oxidize oxidised oxidized\ndefeat beat\nshort shorter\nlong longer\nhypertension hypertensive").split("\n").forEach(function (line) {
    var ws = line.split(" "); ws.forEach(function (w) { SAME[offStem(w)] = offStem(ws[0]); });
  });
  // Opposites: saying one where the card says the other is wrong, not just missing.
  /** @type {Record<string, string>} */
  var OPPOSITE = {};
  ("increase decrease,short long,large small,begin stop,inhibit activate,break make,release absorb,open close,strong weak," +
   "hot cold,left right,before after,inside outside,positive negative,anterior posterior,proximal distal,medial lateral,superior inferior,dorsal ventral," +
   "afferent efferent,sympathetic parasympathetic,hypertonic hypotonic,anabolic catabolic,aerobic anaerobic,acidic alkaline,acid base," +
   "depolarise hyperpolarise,depolarize hyperpolarize,systole diastole,systolic diastolic,arteries veins,artery vein,agonist antagonist," +
   "exothermic endothermic,double halve,shortage surplus,legal illegal,visible invisible,win lose,gain lose,early late,maximum minimum,import export,influx efflux,vasodilation vasoconstriction").split(",").forEach(function (p) {
    var ab = p.split(" ").map(function (w) { return canon(w); }); OPPOSITE[ab[0]] = ab[1]; OPPOSITE[ab[1]] = ab[0];
  });
  /** @param {string} w */
  function canon(w) { var st = offStem(w); return Object.prototype.hasOwnProperty.call(SAME, st) ? SAME[st] : st; }
  // One slip of the finger inside a long word: "mitochondira", "photosynthsis". Never in the
  // first four or last three letters, where real words differ (hypo/hyper, sulfate/sulfite).
  /** @param {string} a @param {string} b */
  function typo(a, b) {
    var once = /(.)\1/g;  // a missed or doubled letter: "canbera"
    if (a.length > 5 && a.replace(once, "$1") === b.replace(once, "$1")) return true;
    if (a.length > b.length) { var t = a; a = b; b = t; }
    if (a.length < 6 || b.length - a.length > 1 || a.slice(0, 4) !== b.slice(0, 4) || a.slice(-3) !== b.slice(-3)) return false;
    for (var i = 0; i < a.length && a[i] === b[i];) i++;
    if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) || a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  // Words said to be not so: "does not increase", "no longer binds", "without oxygen".
  /** @param {string} text @returns {Record<string, number>} */
  function negated(text) {
    /** @type {Record<string, number>} */ var out = {};
    plain(text).toLowerCase().split(/[.,;:!?]|\b(?:but|because|so|and|as|which|while)\b/).forEach(function (part) {
      var m = /(?:\b(?:not|no|never|without|unless|cannot|neither|nor|except|exclud(?:es?|ed|ing)|(?:left|leaves?|leaving) out)\b|n['’]t\b)([\s\S]*)/.exec(part);
      if (m) {
        // "without lowering the maximum" is about the lowering
        var ts = S.keyTerms(m[1]);
        ts.slice(0, ts[0] && OPPOSITE[ts[0].stem] ? 1 : 2).forEach(function (/** @type {any} */ t) { out[t.stem] = 1; });
      }
    });
    return out;
  }
  // "more ATP", "less permeable": which way each thing goes. A thing that goes both ways is left out.
  var MORE = /\b(more|greater|higher|larger|bigger|increased|extra|less|fewer|lower|smaller|reduced|decreased)\s+(?!than\b)([\p{L}\p{N}]+)/giu;
  /** @param {string} text @returns {Record<string, number>} */
  function ways(text) {
    /** @type {Record<string, number>} */ var out = {};
    var x; MORE.lastIndex = 0;
    while ((x = MORE.exec(text))) {
      var k = canon(x[2]), up = /^(?:more|gre|hi|la|bi|in|ex)/i.test(x[1]) ? 1 : -1;
      if (!OFFLINE_STOP[x[2].toLowerCase()]) out[k] = out[k] && out[k] !== up ? 0 : up;
    }
    return out;
  }
  // "demand is greater than supply": what is compared with what, bigger or faster first
  /** @param {string} text @returns {string[]|null} */
  function versus(text) {
    var m = /([^.,;]*?)\b(more|greater|higher|larger|bigger|faster|quicker|hotter|warmer|denser|stronger|heavier|longer|less|fewer|lower|smaller|slower|cooler|colder|weaker|lighter|shorter)\b([^.,;]*?)\bthan\b([^.,;]*)/i.exec(text);
    if (!m) return null;
    var a = S.keyTerms(m[1])[0], b = S.keyTerms(m[4])[0];
    if (!a || !b || a.stem === b.stem) return null;
    return /^(?:less|fewer|lower|smaller|slower|cooler|colder|weaker|lighter|shorter)$/i.test(m[2]) ? [b.stem, a.stem, m[0].trim()] : [a.stem, b.stem, m[0].trim()];
  }
  var SIZES = /^(?:big|larg|small|long|short|high|low|fast|slow|thick|thin|wide|narrow|strong|weak|hot|cold|great)(?:e?r|e?st|e)?$/i;
  // The terms where the student says the opposite of the card: [{ word, stem, said }]
  S.contradictions = function (/** @type {string} */ answer, /** @type {string} */ said) {
    /** @type {Record<string, number>} */ var card = {}, noCard = negated(answer), noSaid = negated(said), out = /** @type {any[]} */ ([]);
    /** @type {Record<string, string>} */ var spoke = {};
    S.keyTerms(answer).forEach(function (/** @type {any} */ t) { card[t.stem] = 1; });
    S.keyTerms(said).forEach(function (/** @type {any} */ t) { spoke[t.stem] = t.word; });
    S.keyTerms(answer).forEach(function (/** @type {any} */ t) {
      var opp = OPPOSITE[t.stem], same = !!noCard[t.stem];
      // both ends on the card ("rises, then falls") or both said: order matters, and that is beyond a word check
      if (opp && spoke[opp] && !card[opp] && !spoke[t.stem] && !!noSaid[opp] === same) out.push({ word: t.word, stem: t.stem, said: spoke[opp] });
      else if (spoke[t.stem] && !!noSaid[t.stem] !== same) out.push({ word: t.word, stem: t.stem, said: (same ? "" : "not ") + spoke[t.stem] });
    });
    var goes = ways(answer), went = ways(said), va = versus(answer), vb = versus(said);
    Object.keys(goes).forEach(function (k) {
      if (goes[k] && went[k] === -goes[k] && !noSaid[k] && !noCard[k] && !out.length) out.push({ word: k, stem: k, said: (went[k] > 0 ? "more " : "less ") + (spoke[k] || k) });
    });
    // "the land heats slower than the sea" is "the sea heats faster than the land"
    if (va && vb && va[0] === vb[0] && va[1] === vb[1]) out = out.filter(function (o) { return !/^(?:increas|decreas|larg|small|strong|weak|long|short)/.test(o.stem); });
    if (va && vb && va[0] === vb[1] && va[1] === vb[0] && !/\b(?:not|n['’]t)\b/i.test(va[2] + vb[2])) out.push({ word: va[0], stem: va[0], said: vb[2] });
    // "from high to low" said as "from low to high"
    /** @param {string} text @returns {string[]|null} */
    function way(text) { var m = /\bfrom (?:an? |the |areas? of |regions? of )*([\p{L}]+)[^.;]*? to (?:an? |the |areas? of |regions? of )*([\p{L}]+)/iu.exec(plain(text)); return m && [canon(m[1]), canon(m[2])]; }
    var a = way(answer), b = way(said);
    // "-cos x" for "cos x", in an answer short enough to be a formula
    /** @param {string} text */
    function minus(text) { return (text.match(/(?:^|[\s=(+])[-\u2212](?=[\p{L}\d(])/gu) || []).length; }
    if (S.keyTerms(answer).length <= 4 && minus(answer) !== minus(said)) out.push({ word: answer, stem: "", said: said.trim() });
    if (a && b && OPPOSITE[a[0]] === a[1] && a[0] === b[1] && a[1] === b[0]) out.push({ word: a[0], stem: a[0], said: (/\bfrom .*? to (?:an? |the )?[\p{L}]+/iu.exec(said) || [said])[0] });
    return out;
  };
  // Phrases that say one thing in several words, as the one word the check knows.
  var PHRASES = /** @type {[RegExp, string][]} */ ([
    [/\b(?:(?:do|does|did|is|are|was|were)(?:n['’]?t| not) (?:be )?(?:chang(?:e|ed|ing)|affected|altered)|(?:stay|remain|keep)(?:s|ed)? (?:(?:exactly )?the same|constant)|(?:has |have )?no (?:change|effect)|unaffected|unaltered)\b/gi, "unchanged"],
    [/\b(?:un|not )able to\b/gi, "cannot"],
    [/\b(?:lets?|letting|allows?)\b(?=[^.;,]{1,30}\bthrough\b)/gi, "permeable to"],
    [/\b(?:go|goes|going|went|gone|speed|speeds|sped)(?: it| them)? up\b/gi, "increases"],
    [/\b(?:go|goes|going|went|gone|slow|slows|slowed)(?: it| them)? down\b/gi, "decreases"],
    [/\b(?:give|gives|giving|given|gave)(?: it)? (?:out|off|up)\b/gi, "releases"],
    [/\b(?:take|takes|taking|taken|took)(?: it)? (?:in|up)\b/gi, "absorbs"]
  ]);
  /** @param {string} text */
  function plain(text) { return PHRASES.reduce(function (t, p) { return t.replace(p[0], p[1]); }, String(text || "")); }
  // "CNS" for "central nervous system", either way round
  /** @param {string} text @param {string} other */
  function expand(text, other) {
    var words = String(other || "").match(/[\p{L}\p{N}]+/gu) || [], extra = "";
    (String(text || "").match(/\b\p{Lu}{2,5}\b/gu) || []).forEach(function (abbr) {
      for (var i = 0; i + abbr.length <= words.length; i++) {
        var run = words.slice(i, i + abbr.length);
        if (run.map(function (w) { return w[0]; }).join("").toUpperCase() === abbr) { extra += " " + run.join(" "); break; }
      }
    });
    return text + extra;
  }
  // The key terms of an answer, in the order they first appear: [{ word, stem }]
  S.keyTerms = function (/** @type {any} */ text, /** @type {any} */ all) {
    /** @type {Record<string, number>} */ var seen = {};
    /** @type {{word: string, stem: string}[]} */ var out = [];
    var words = plain(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
    words.forEach(function (w) {
      var lw = w.toLowerCase().replace(/['’]s$/, "").replace(/^(\d+)(?:st|nd|rd|th)$/, "$1");
      // two letters or fewer is noise unless it is written like a symbol: Na, K, pH, CO2
      var symbol = /\d/.test(lw) || (w !== lw && !OFFLINE_STOP[lw]);
      if (!all && (OFFLINE_STOP[lw] || (lw.length < 3 && !symbol))) return;
      var st = canon(symbol && SYMBOL[lw] || lw);
      if (seen[st]) return;
      seen[st] = 1; out.push({ word: w, stem: st });
    });
    // a very short answer ("A", "pH", "Na"): every word is a key term
    return out.length || all ? out : S.keyTerms(text, true);
  };
  // Which key terms a student's answer covers: { hit: [terms], miss: [terms], ratio }
  // Words the question already gives away don't count, unless nothing else is left.
  S.answerTerms = function (/** @type {string} */ answer, /** @type {string} */ question) {
    /** @type {any} */ var given = {}; var terms = S.keyTerms(answer);
    S.keyTerms(question || "").forEach(function (/** @type {any} */ t) { given[t.stem] = 1; });
    var own = terms.filter(function (/** @type {any} */ t) { return !given[t.stem]; });
    return own.length ? own : terms;
  };
  // said: the student's words, or the stems collected from earlier answers.
  S.keywordCheck = function (/** @type {any} */ answer, /** @type {any} */ said, /** @type {string} */ question) {
    var terms = S.answerTerms(answer, question), have = said && typeof said === "object" ? said : {};
    if (have !== said) S.keyTerms(expand(said, answer)).forEach(function (/** @type {any} */ t) { have[t.stem] = 1; });
    /** @type {any[]} */ var hit = [];
    /** @type {any[]} */ var miss = [];
    terms.forEach(function (/** @type {any} */ t) {
      var ok = have[t.stem] || Object.keys(have).some(function (h) { 
        // a one-word answer has to be that word, give or take a slip
        return typo(h, t.stem) || terms.length > 1 && h.length >= 5 && t.stem.length >= 5 && (h.indexOf(t.stem) === 0 || t.stem.indexOf(h) === 0); });
      (ok ? hit : miss).push(t);
    });
    return { hit: hit, miss: miss, ratio: terms.length ? hit.length / terms.length : 0 };
  };
  // The answer the offline tutor checks against: a cloze card's own deletions, else the back.
  S.offlineAnswer = function (/** @type {any} */ col, /** @type {any} */ card) {
    var note = col.note[card.nid], m = note && col.d.models[note.mid];
    if (m && m.cloze) {
      var re = new RegExp("\\{\\{c" + (card.ord + 1) + "::([\\s\\S]*?)(?:::[\\s\\S]*?)?\\}\\}", "g"), x;
    /** @type {string[]} */ var parts = [];
      (note.f || []).forEach(function (/** @type {any} */ f) { re.lastIndex = 0; while ((x = re.exec(f))) parts.push(K.stripHtml(x[1])); });
      if (parts.length) return cleanText(parts.join(" · "));
    }
    // a front/back note's own answer field, without the explanation or extra fields the back also shows
    var fi = m && card.ord === 0 && m.fields ? m.fields.findIndex(function (/** @type {any} */ f, /** @type {number} */ i) { return i > 0 && /^(answer|back)$/i.test(String(f.name || f)); }) : -1;
    if (fi > 0 && cleanText(K.stripHtml(note.f[fi] || ""))) return cleanText(K.stripHtml(note.f[fi]));
    return cleanText(col.renderCard(card).aText || "");
  };
  // The question as asked: the front field itself when the front only adds things
  // around it (a deck name, a tag), else everything the front shows.
  S.offlineQuestion = function (/** @type {any} */ col, /** @type {any} */ card) {
    var front = cleanText(col.renderCard(card).qText || ""), note = col.note[card.nid];
    var first = card.ord === 0 && note ? cleanText(K.stripHtml(note.f[0] || "")) : "";
    return first && front.indexOf(first) >= 0 ? first : front;
  };
  function maskWord(/** @type {any} */ w) { return w.slice(0, 1) + new Array(Math.min(10, Math.max(1, w.length - 1)) + 1).join("·"); }
  // The answer with key terms masked, except those whose stems are in `show`.
  function maskAnswer(/** @type {any} */ answer, /** @type {any} */ show, /** @type {any} */ terms) {
    /** @type {Record<string, number>} */ var isTerm = {};
    terms.forEach(function (/** @type {any} */ t) { isTerm[t.stem] = 1; });
    return answer.replace(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu, function (/** @type {any} */ w) {
      var st = canon(w.toLowerCase().replace(/['’]s$/, ""));
      return !isTerm[st] || show[st] ? w : maskWord(w);
    });
  }
  /** @type {any} */
  var offline = { cid: null };
  S.offlineReset = function () { offline = { cid: null }; };
  function stateFor(/** @type {any} */ card, /** @type {any} */ turns) {
    var studentTurns = (turns || []).filter(function (/** @type {any} */ t) { return t.who === "s"; }).length;
    if (offline.cid !== card.id || studentTurns <= 1 && offline.turns > 1) offline = { cid: card.id, hints: 0, tries: 0, best: null, phase: "answer", said: {}, heard: "", turns: 0 };
    offline.turns = studentTurns;
    return offline;
  }
  var COMPARE = "Compare with the card";
  // What can be pressed instead of typed
  var DEPTHS = ["Recalled it", "Could explain why", "Could apply it"], SAME_POINT = ["Yes", "Partly", "No"];
  var WANTS_HELP = /^(i don['’]t know|hint|help|clue|tell me|give me the answer|show)/i, DEEPER = /^go deeper/i;
  // A date, year or amount has to be the right one, however much else matches.
  function wrongNumber(/** @type {any[]} */ terms, /** @type {any[]} */ miss) {
    return terms.length <= 6 && miss.some(function (/** @type {any} */ t) { return /^\d+$/.test(t.word); });
  }
  /** What the word check and the model (js/meaning.js) make of an answer together:
   * "same", "clash", or "" to leave it to the words. The cut-offs come from
   * tests/fixtures/offline_answers.json; tools/answer_check scores them.
   * @param {string} answer @param {string} said @param {string} question @param {any} view */
  S.sameMeaning = function (answer, said, question, view) {
    var chk = S.keywordCheck(answer, said, question), against = S.contradictions(answer, said).length;
    if (!view || wrongNumber(S.answerTerms(answer, question), chk.miss)) return "";
    if (view.clash > 0.7 && view.same < 0.9) return "clash";
    if (against) return view.same > 0.98 && view.sameLow > 0.5 && view.clash < 0.1 ? "same" : "";
    return view.same > 0.98 && view.clash < 0.7 ? "same" : "";
  };
  /** The tutor's next message, with the model's view of the answer where it is turned on.
   * @param {any} col @param {any} card @param {any} input @param {any} turns @returns {Promise<any>} */
  S.offlineReply = async function (col, card, input, turns) {
    var st = stateFor(card, turns), q = cleanText(input || ""), verdict = "";
    if (S.meaning && S.meaning.on() && q && st.phase === "answer" && !WANTS_HELP.test(q) && !DEEPER.test(q)) {
      var answer = S.offlineAnswer(col, card), question = S.offlineQuestion(col, card), terms = S.answerTerms(answer, question);
      var words = S.keywordCheck(answer, q, question);
      // one or two words, a date: right words are enough, and the model is poor at spelling and symbols
      if (terms.length && !(terms.length <= 4 && words.ratio >= 0.6 && (terms.length <= 2 || /\d/.test(answer)))) {
        var tries = st.heard ? [q, st.heard + " " + q] : [q];
        for (var i = 0; i < tries.length && verdict !== "same"; i++) {
          var v = S.sameMeaning(answer, tries[i], question, await S.meaning.judge(question + " " + answer, question + " " + tries[i]));
          if (!i || v === "same") verdict = v;
        }
      }
    }
    return S.offlineTutor(col, card, input, turns, verdict);
  };
  // verdict: "same" or "clash" when the model has judged the answer (S.offlineReply)
  S.offlineTutor = function (/** @type {any} */ col, /** @type {any} */ card, /** @type {any} */ input, /** @type {any} */ turns, /** @type {string|undefined} */ verdict) {
    var answer = S.offlineAnswer(col, card), q = cleanText(input || ""), question = S.offlineQuestion(col, card);
    var st = stateFor(card, turns);
    var terms = S.answerTerms(answer, question), N = terms.length;
    // the tutor covers the card, so its first message has to ask the question
    var ask = question ? "**" + question.slice(0, 600).replace(/\*/g, "") + "**\n\n" : "";
    function reply(/** @type {any} */ o) { return Object.assign({ done: false, grade: null, assisted: st.hints > 0, offline: true }, o); }
    function finish(/** @type {any} */ grade, /** @type {any} */ depth, /** @type {any} */ verdict, /** @type {any} */ extra) {
      st.phase = "done";
      var b = st.best || { hit: [], miss: terms };
      return reply(Object.assign({
        done: true, grade: grade, depth: depth || null, verdict: verdict,
        gotRight: b.same ? ["Your answer means the same as the card."] : b.hit.length ? ["Key terms you used: " + b.hit.slice(0, 12).map(function (/** @type {any} */ t) { return t.word; }).join(", ")] : [],
        wrong: b.miss.length ? ["Key terms you left out: " + b.miss.slice(0, 12).map(function (/** @type {any} */ t) { return t.word; }).join(", ")] : [],
        improve: st.hints ? ["You needed " + st.hints + (st.hints === 1 ? " hint" : " hints") + ". Try it again from memory before your next review."] : [],
        missed: b.miss.length ? "Left out: " + b.miss.slice(0, 6).map(function (/** @type {any} */ t) { return t.word; }).join(", ") : null,
        summary: "Offline check: " + (b.same ? "same meaning as the card" : b.hit.length + " of " + N + " key terms") + (st.hints ? ", with hints" : "") + (depth ? ", self-rated depth " + depth : "") + "."
      }, extra || {}));
    }
    if (!N) {
      // nothing to check against (a picture-only answer): rate it yourself
      if (/^[1-4]\b/.test(q)) return finish(+q[0], null, null, { summary: "Offline: you rated this yourself." });
      return reply({ message: ask + "Offline tutor: this answer has no words to check against. Say your answer aloud or in the box, reveal the card, then reply 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy)." });
    }
    if (st.phase === "done") return reply({ message: "This card is finished. Rate it below, or move on." });
    if (st.phase === "depth") {
      var dm = /^\s*([123])\b/.exec(q) || (/recall/i.test(q) ? [0, "1"] : /explain/i.test(q) ? [0, "2"] : /apply/i.test(q) ? [0, "3"] : null);
      if (!dm) return reply({ choices: DEPTHS, message: "Reply 1, 2 or 3: 1 = I recalled it, 2 = I could explain why it's true, 3 = I could apply it to a new case." });
      var depth = +dm[1], ratio = st.best.ratio, grade;
      if (st.hints) grade = 1;
      else if (depth === 1 || ratio < 0.6 || st.slips) grade = 2;
      else if (depth === 3 && ratio >= 0.9 && !st.best.judged) grade = 4;
      else grade = 3;
      return finish(grade, depth, grade >= 3 ? "right" : grade === 2 ? "partly" : "wrong", {
        message: grade === 1 ? "You got there with hints, so this one comes back soon. Read the answer once more and say it in your own words." :
          grade === 2 ? "Close enough to pass, but not secure: it comes back sooner." :
          "Good. Your answer " + (st.best.same ? "means the same as the card" : "covered the key terms") + (depth === 3 ? " and you say you could apply it." : ".")
      });
    }
    if (st.phase === "judge") {
      var said = /^(?:y|yes|yeah|yep|same)\b/i.test(q) ? 3 : /^(?:part|half|almost|nearly|some)/i.test(q) ? 2 : /^(?:n|no|nope|not)\b/i.test(q) ? 1 : 0;
      if (!said) return reply({ choices: SAME_POINT, message: "Does your answer make the same point as the card? Reply yes, partly or no." });
      if (said === 1) return finish(1, 1, "wrong", { message: "Then it comes back soon. Say the card's answer once in your own words before you move on." });
      if (said === 2) return finish(st.hints ? 1 : 2, 1, "partly", { message: "Partly right, so it comes back sooner. Say the part you left out before you move on." });
      st.phase = "depth"; st.best = { hit: S.keywordCheck(answer, st.said, question).hit, miss: [], ratio: 1, same: true, judged: true };
      return reply({ choices: DEPTHS, message: "Taken as right. How deep is it? Reply 1 = I recalled it, 2 = I could explain why, 3 = I could apply it to a new case." });
    }
    // The card beside what was said, for the student to judge
    function compare(/** @type {string} */ lead) {
      st.phase = "judge"; st.best = st.best || S.keywordCheck(answer, st.said, question);
      return reply({ choices: SAME_POINT, message: lead + "**The card:** " + answer.slice(0, 800) + "\n\n**You:** " + st.heard.slice(0, 800) + "\n\nDoes yours make the same point? Be strict: a missing step or a wrong direction is “partly” or “no”." });
    }
    // enough of an answer to be right in other words
    function substantial() { return S.keyTerms(st.heard).length >= Math.min(3, N) && !/^(?:no idea|not sure|dunno|idk|pass|skip)\b/i.test(st.heard); }
    if (/^compare\b/i.test(q)) {
      if (st.heard) return compare("");
      return reply({ message: "Answer first, then compare it with the card." });
    }
    if (!q) {
      return reply({ message: ask + "Offline tutor (no AI connected). Answer in your own words and I'll check it against the key terms. Type “hint” for a clue (it counts as help), or “1/2/3” after you answer to rate your depth." });
    }
    if (DEEPER.test(q)) {
      return reply({ message: "What changes if you reverse the premise? Give a concrete counterexample, then explain where the original answer still holds." });
    }
    if (WANTS_HELP.test(q)) {
      st.hints++;
      /** @type {Record<string, number>} */ var shown = {};
      Object.keys(st.said).forEach(function (k) { shown[k] = 1; });
      if (st.hints === 1) return reply({ assisted: true, message: "Hint 1 of 4: the answer has " + N + " key " + (N === 1 ? "term" : "terms") + ". They start with: " + terms.slice(0, 20).map(function (/** @type {any} */ t) { return maskWord(t.word); }).join("  ") + (N > 20 ? " …" : "") });
      if (st.hints === 2) return reply({ assisted: true, message: "Hint 2 of 4, the answer with its key terms masked:\n\n" + maskAnswer(answer, shown, terms).slice(0, 600) });
      if (st.hints === 3) {
        terms.forEach(function (/** @type {any} */ t, /** @type {any} */ i) { if (i % 2 === 0) shown[t.stem] = 1; });
        return reply({ assisted: true, message: "Hint 3 of 4, half the key terms shown:\n\n" + maskAnswer(answer, shown, terms).slice(0, 600) });
      }
      st.phase = "depth"; st.best = st.best || { hit: [], miss: terms, ratio: 0 };
      return reply({ assisted: true, choices: DEPTHS, message: "The answer:\n\n" + answer.slice(0, 800) + "\n\nSay it back in your own words, then rate your depth: 1 recalled, 2 could explain, 3 could apply." });
    }
    // said the wrong way round: name it, and don't let the other words carry the answer
    if (verdict === "same") {
      st.tries++; st.phase = "depth";
      st.best = { hit: S.keywordCheck(answer, q, question).hit, miss: [], ratio: 1, same: true };
      return reply({ choices: DEPTHS, message: "That means the same as the card. How deep is it? Reply 1 = I recalled it, 2 = I could explain why, 3 = I could apply it to a new case." });
    }
    var wrong = S.contradictions(answer, q);
    // "because they are big", when the card calls something else small: a size on its own
    // doesn't say what it describes, so it isn't the card the wrong way round.
    if (N > 2 && !S.keywordCheck(answer, q, question).hit.length) wrong = wrong.filter(function (/** @type {any} */ w) { return !SIZES.test(w.said); });
    // "the king wasn't above the law" for "subject to the law": a "not" the card lacks may be
    // the same thing put another way, so it is a question for the student, not a mistake.
    if (wrong.length && N > 1 && wrong.every(function (/** @type {any} */ w) { return /^not /.test(w.said); })) {
      st.tries++; st.heard = (st.heard + " " + q).trim();
      if (st.tries >= 3) return compare("I can't tell from the words whether this agrees with the card, so judge it yourself.\n\n");
      return reply({ choices: [COMPARE], message: "Check the direction: you say what is not so, and the card doesn't put it that way. If yours comes to the same thing, compare it with the card. If not, answer again." });
    }
    if (wrong.length) {
      st.tries++; st.slips = (st.slips || 0) + 1; st.heard = (st.heard + " " + q).trim();
      st.best = st.best || S.keywordCheck(answer, st.said, question);
      if (st.tries >= 3) return finish(1, 1, "wrong", { message: "The card says the opposite of “" + wrong[0].said + "”. Reveal the answer and compare it with yours: it comes back soon." });
      return reply({ verdict: "wrong", message: "Check the direction: you said “" + wrong[0].said + "”. The card says otherwise. Think it through and answer again.", choices: [COMPARE] });
    }
    var chk = S.keywordCheck(answer, q, question);
    chk.hit.forEach(function (/** @type {any} */ t) { st.said[t.stem] = 1; });
    // what counts is everything said so far: a second try can add what the first left out
    var all = S.keywordCheck(answer, st.said, question);
    st.best = all; st.tries++; st.heard = (st.heard + " " + q).trim();
    var clash = verdict === "clash", number = wrongNumber(terms, all.miss);
    if (all.ratio >= 0.6 && !clash && !number) {
      st.phase = "depth";
      return reply({ choices: DEPTHS, message: "You covered " + all.hit.length + " of " + N + " key terms" + (all.miss.length ? " (not yet: " + all.miss.slice(0, 5).map(function (/** @type {any} */ t) { return maskWord(t.word); }).join(", ") + ")" : "") + ". How deep is it? Reply 1 = I recalled it, 2 = I could explain why, 3 = I could apply it to a new case." });
    }
    if (st.tries >= 3 && !number && substantial()) return compare("I can't match this to the card by its words, so judge it yourself.\n\n");
    if (st.tries >= 3) return finish(1, 1, "wrong", { message: "That's three tries with " + all.hit.length + " of " + N + " key terms. Reveal the answer and study the gap: it comes back soon." });
    if (clash || number && all.ratio >= 0.6) return reply({ verdict: "wrong", message: number ? "Close, but check the number and answer again." : "That doesn't agree with the card. Check each part of what you said, and answer again." });
    return reply({ choices: substantial() ? [COMPARE] : null, message: "So far " + all.hit.length + " of " + N + " key terms. Still missing " + all.miss.length + ", starting with: " + all.miss.slice(0, 4).map(function (/** @type {any} */ t) { return maskWord(t.word); }).join(", ") + ". Try again with what's missing, or type “hint”." + (substantial() ? " If you already said it in other words, compare it with the card." : "") +
      (st.tries === 1 && S.meaning && !S.meaning.on() ? "\n\nThis check looks for the card's own words. To have the meaning checked as well, turn on “Judge meaning too” in Settings › AI & tutor." : "") });
  };

  // ------------------------------------------------------------ An AI tutor's first question
  // The part of the answer a first question gives away, or "". A word the question
  // already has is no secret. A short answer is given away by any telling word of its own,
  // a longer one by two that stand together in it or by half of them.
  S.givenAway = function (/** @type {string} */ message, /** @type {string} */ answer, /** @type {string} */ question) {
    var secret = S.answerTerms(answer, question), order = S.keyTerms(answer);
    var known = S.keyTerms(question || "", true).map(function (/** @type {any} */ t) { return t.stem; });
    if (secret.every(function (/** @type {any} */ t) { return known.indexOf(t.stem) >= 0; })) return "";
    /** @type {Record<string, number>} */ var said = {};
    S.keyTerms(message, true).forEach(function (/** @type {any} */ t) { said[t.stem] = 1; });
    var out = secret.filter(function (/** @type {any} */ t) { return said[t.stem]; });
    if (!out.length) return "";
    var words = out.map(function (/** @type {any} */ t) { return t.word; });
    // one word is a secret only if it is telling: not Na, not "increases"
    // (in a middling answer it takes a longer one, like "potassium")
    var telling = out.filter(function (/** @type {any} */ t) { return t.word.length > (secret.length < 6 ? 5 : 7) && !OPPOSITE[t.stem]; });
    if (secret.length > 1 && secret.length < 12 && telling.length) return words.join(", ");
    if (secret.length === 2 && out.length === 1) return "";
    if (out.length * 2 >= secret.length) return words.join(", ");
    var stems = out.map(function (/** @type {any} */ t) { return t.stem; });
    for (var i = 1; i < order.length; i++) if (stems.indexOf(order[i - 1].stem) >= 0 && stems.indexOf(order[i].stem) >= 0) return words.join(", ");
    return "";
  };
  S.askAgain = function (/** @type {string} */ prompt, /** @type {string} */ message, /** @type {string} */ words) {
    return prompt + "\n\nYOUR FIRST QUESTION GAVE AWAY PART OF THE ANSWER (" + words + "):\n" + message.slice(0, 600) + "\n\nAsk a different first question that uses none of the answer's words or ideas. Reply with only the JSON object the instructions ask for.";
  };
  // The tutor's next reply. A first question that gives the answer away is asked for once more.
  S.askTutor = function (/** @type {any} */ app, /** @type {any} */ card, /** @type {any[]} */ turns, /** @type {any} */ opts) {
    var prompt = app.tutorPrompt(card, turns), tier = turns.length < 2 ? "quick" : "default";
    opts = Object.assign({ tutor: true }, opts);
    return app.ask(prompt, tier, opts).then(function (/** @type {any} */ v) {
      if (turns.length || !v || !v.message || app.settings().aiPhoneHandoffOnly) return v;
      var words = S.givenAway(v.message, S.offlineAnswer(app.col, card), app.cardFront(card));
      return words ? app.ask(S.askAgain(prompt, v.message, words), tier, opts).then(function (/** @type {any} */ w) { return w && w.message ? w : v; }, function (/** @type {any} */ e) { if (e && e.name === "AbortError") throw e; return v; }) : v;
    });
  };
})(typeof window === "undefined" ? globalThis : window);
