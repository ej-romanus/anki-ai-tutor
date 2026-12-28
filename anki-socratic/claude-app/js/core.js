/* Socratic Review — the offline collection.
   An Anki-shaped collection (decks, presets, notes, cards, review log) with
   Anki's v3 queue rules and the FSRS-6 scheduler, so cards can be studied
   for weeks away from Anki and the reviews replayed into Anki later.
   Pure logic: no DOM, no storage. */
(function installCore(/** @type {any} */ G) {
  "use strict";
  var DAY = 86400;

  // ---------------------------------------------------------------- time
  // msIds: the companion build sets window.OSR_MS_IDS (first lines of
  // js/app.bundle.js) for Anki's plain millisecond ids; see uid() below.
  var C = { rollover: 4, msIds: G.OSR_MS_IDS === true, now: function () { return Date.now(); } };
  // The time-zone offset for each hour, kept: making a Date for every review
  // was most of the cost of the stats and the home screen.
  var tzCache = /** @type {Record<string, any>} */ ({}), tzN = 0, tzLastH = NaN, tzLastO = 0;
  function tzOff(/** @type {number} */ ms) {
    var h = Math.floor(ms / 3600000);
    if (h === tzLastH) return tzLastO;
    var o = tzCache[h];
    if (o === undefined) { if (++tzN > 60000) { tzCache = /** @type {Record<string, any>} */ ({}); tzN = 1; } o = tzCache[h] = new Date(ms).getTimezoneOffset(); }
    tzLastH = h; tzLastO = o;
    return o;
  }
  function dayKey(/** @type {number} */ ms) {
    return Math.floor((ms - tzOff(ms) * 60000 - C.rollover * 3600000) / 86400000);
  }
  function today() { return dayKey(C.now()); }
  function nowS() { return Math.floor(C.now() / 1000); }
  // Unix seconds when the current study day ends.
  function dayEndS() {
    var t = today();
    // find the first ms whose dayKey is t+1 (timezone-safe within an hour)
    var guess = (t + 1) * 86400000 + C.rollover * 3600000 + new Date(C.now()).getTimezoneOffset() * 60000;
    return Math.floor(guess / 1000);
  }

  // ---------------------------------------------------------------- FSRS-6
  var W6 = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722,
    0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912,
    0.0658, 0.1542];
  function params(/** @type {number[] | null | undefined} */ w) {
    w = (w && w.length >= 17) ? w.slice() : W6.slice();
    if (w.length < 19) w = w.concat([0.5425, 0.0912].slice(w.length - 17));
    if (w.length < 21) { w[19] = 0; w[20] = 0.5; } // FSRS-5 parameters
    return w;
  }
  function fsrs(/** @type {number[] | null | undefined} */ given) {
    var w = params(given);
    var decay = -w[20], factor = Math.pow(0.9, 1 / decay) - 1;
    function clampD(/** @type {number} */ d) { return Math.min(10, Math.max(1, d)); }
    function d0(/** @type {number} */ g) { return w[4] - Math.exp(w[5] * (g - 1)) + 1; }
    var f = {
      w: w,
      R: function (/** @type {number} */ t, /** @type {number} */ s) { return Math.pow(1 + factor * t / s, decay); },
      days: function (/** @type {number} */ s, /** @type {number} */ r) { return s / factor * (Math.pow(r, 1 / decay) - 1); },
      ivl: function (/** @type {number} */ s, /** @type {number} */ r, /** @type {number} */ max) {
        return Math.min(max || 36500, Math.max(1, Math.round(f.days(s, r))));
      },
      init: function (/** @type {number} */ g) { return { s: Math.max(w[g - 1], 0.001), d: clampD(d0(g)) }; },
      next: function (/** @type {OSRMemory} */ mem, /** @type {number} */ g, /** @type {number} */ elapsed) {
        var s = Math.min(36500, mem.s), d = mem.d, ns;
        var nd = clampD(w[7] * d0(4) + (1 - w[7]) * (d + (-w[6] * (g - 3)) * (10 - d) / 9));
        if (elapsed < 1) {
          var inc = Math.exp(w[17] * (g - 3 + w[18])) * Math.pow(s, -w[19]);
          // same-day Hard, Good and Easy never lower stability (fsrs-rs / Anki)
          if (g >= 2) inc = Math.max(inc, 1);
          ns = s * inc;
        } else {
          var r = f.R(elapsed, s);
          if (g === 1) {
            var lt = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]);
            ns = Math.min(lt, s / Math.exp(w[17] * w[18]));
          } else {
            ns = s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) *
              (Math.exp((1 - r) * w[10]) - 1) * (g === 2 ? w[15] : 1) * (g === 4 ? w[16] : 1));
          }
        }
        return { s: Math.min(36500, Math.max(0.001, ns)), d: nd };
      }
    };
    return f;
  }

  // FSRS memory state from a card's review log, the way Anki and the optimizer
  // read it: graded reviews only (no manual reschedules, no cramming), each
  // review once (the same id twice counts once), in time order, with elapsed
  // whole study days between them. The same rows in any order or repeated give
  // the same state, so two devices' merged logs agree. null when the log
  // doesn't start at the card's first learning review.
  function replayMemory(/** @type {OSRReview[]} */ rows, /** @type {number[] | null | undefined} */ w) {
    var seen = /** @type {Record<string, any>} */ ({}), l = (rows || []).filter(function (/** @type {OSRReview} */ r) {
      return r && r.ease && r.type !== 4 && !(r.type === 3 && !r.ivl) && !seen[r.id] && (seen[r.id] = 1);
    }).sort(function (/** @type {OSRReview} */ a, /** @type {OSRReview} */ b) { return a.id - b.id; });
    if (!l[0] || l[0].type) return null;
    var F = fsrs(w), m = F.init(l[0].ease), i = 1;
    for (; i < l.length; i++) m = F.next(m, l[i].ease, dayKey(l[i].id) - dayKey(l[i - 1].id));
    function r4(/** @type {number} */ x) { return Math.round(x * 1e4) / 1e4; }
    return { s: r4(m.s), d: r4(m.d), lastReview: Math.floor(l[i - 1].id / 1000) };
  }

  // Anki's interval fuzz, seeded per card and review so a preview and the
  // answer agree.
  function rng(/** @type {number} */ seed) {
    var x = (seed >>> 0) || 1;
    return function () { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  }
  // The days Anki may pick from for an interval, none below min.
  function fuzzRange(/** @type {number} */ ivl, /** @type {number} */ min, /** @type {number} */ max) {
    min = Math.min(Math.max(1, min || 1), max); ivl = Math.min(max, Math.max(min, ivl));
    var delta = 0, R = [[2.5, 7, 0.15], [7, 20, 0.1], [20, Infinity, 0.05]];
    if (ivl >= 2.5) { delta = 1; for (var i = 0; i < 3; i++) delta += R[i][2] * Math.max(Math.min(ivl, R[i][1]) - R[i][0], 0); }
    var lo = Math.min(max, Math.max(min, Math.round(ivl - delta))), hi = Math.min(max, Math.max(min, Math.round(ivl + delta)));
    return [lo, hi === lo && hi > 2 && hi < max ? lo + 1 : hi];
  }
  function fuzz(/** @type {number} */ ivl, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ seed) {
    var r = fuzzRange(ivl, min, max);
    return Math.floor(rng(seed)() * (r[1] - r[0] + 1)) + r[0];
  }
  // A stable per-card, per-day number for "random" orders.
  function hash(/** @type {number} */ id, /** @type {number} */ t) {
    var x = ((id % 2147483647) ^ Math.imul(t | 0, 2654435761)) | 0;
    x = Math.imul(x ^ (x >>> 16), 2246822507); x = Math.imul(x ^ (x >>> 13), 3266489909);
    return (x ^ (x >>> 16)) >>> 0;
  }
  // Weekday of a study day, Monday = 0.
  function weekday(/** @type {number} */ day) { return (new Date(day * 864e5).getUTCDay() + 6) % 7; }

  // ---------------------------------------------------------------- model
  // Ids are milliseconds times a thousand plus a little randomness (the
  // companion build switches to Anki's plain milliseconds with C.msIds), and
  // always rising, so notes made in the same millisecond never share one.
  // They also stay above every id the collection already holds (seeUid, on
  // each reindex): Anki hands out ids ahead of the clock after adding notes
  // in bulk, so a pulled note's id can be later than now.
  var lastUid = 0;
  function uid() {
    var x = C.msIds ? C.now() : C.now() * 1000 + Math.floor(Math.random() * 100);
    if (x <= lastUid) x = lastUid + 1;
    lastUid = x; return x;
  }
  function seeUid(/** @type {number} */ id) {
    id = +id;
    // in millisecond mode an old microsecond id would drag new ids up to its scale
    if (id > lastUid && (!C.msIds || id < 1e14)) lastUid = id;
  }
  // When a note or card was made: Anki ids are milliseconds, the app's are
  // milliseconds times a thousand.
  function idMs(/** @type {number} */ id) { return id > 1e14 ? Math.floor(id / 1000) : id; }
  var DEFAULT_CONF = /** @type {OSRPreset} */ ({
    id: 1, name: "Default",
    newPerDay: 20, revPerDay: 200, learnSteps: [1, 10], relearnSteps: [10],
    retention: 0.9, maxIvl: 36500, leechFails: 8, leechAction: "tag",
    buryNew: true, buryRev: true, buryInterday: false, newOrder: "due", w: null,
    // display order (Anki's deck options)
    newGather: "deck", newSort: "template", reviewSort: "day", newMix: "mix", interdayMix: "mix",
    newIgnoreRevLimit: false, limitsFromTop: false,
    // audio, timer and auto advance
    autoplay: true, replayQ: true, showTimer: false, maxAnswerSecs: 60,
    secsQ: 0, secsA: 0, questionAction: "answer", answerAction: "bury", waitAudio: true,
    // easy days (Mon..Sun: 1 normal, 0.5 reduced, 0 minimum) and load balancing
    easyDays: [1, 1, 1, 1, 1, 1, 1], loadBalance: true,
    desc: ""
  });
  var IO_Q = '{{#Header}}<div>{{Header}}</div>{{/Header}}\n<div style="display: none">{{cloze:Occlusion}}</div>\n<div id="err"></div>\n<div id="image-occlusion-container">\n    {{Image}}\n    <canvas id="image-occlusion-canvas"></canvas>\n</div>\n<script>\ntry {\n    anki.imageOcclusion.setup();\n} catch (exc) {\n    document.getElementById("err").innerHTML = `Error loading image occlusion. Is your Anki version up to date?<br><br>${exc}`;\n}\n</script>\n';
  var NOTETYPES = /** @type {Record<string, any>} */ ({
    basic: { name: "Basic", fields: ["Front", "Back"],
      tmpls: [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}" }] },
    reversed: { name: "Basic (and reversed card)", fields: ["Front", "Back"],
      tmpls: [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}" },
              { name: "Card 2", q: "{{Back}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Front}}" }] },
    optional: { name: "Basic (optional reversed card)", fields: ["Front", "Back", "Add Reverse"],
      tmpls: [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}" },
              { name: "Card 2", q: "{{#Add Reverse}}{{Back}}{{/Add Reverse}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{Front}}" }] },
    typein: { name: "Basic (type in the answer)", fields: ["Front", "Back"],
      tmpls: [{ name: "Card 1", q: "{{Front}}\n\n{{type:Back}}", a: "{{Front}}\n\n<hr id=answer>\n\n{{type:Back}}" }] },
    cloze: { name: "Cloze", cloze: true, fields: ["Text", "Back Extra"],
      tmpls: [{ name: "Cloze", q: "{{cloze:Text}}", a: "{{cloze:Text}}<br>\n{{Back Extra}}" }] },
    io: { name: "Image Occlusion", cloze: true, io: true, fields: ["Occlusion", "Image", "Header", "Back Extra", "Comments"],
      tmpls: [{ name: "Image Occlusion", q: IO_Q,
        a: IO_Q + '\n<div><button id="toggle">Toggle Masks</button></div>\n{{#Back Extra}}<div>{{Back Extra}}</div>{{/Back Extra}}\n' }],
      css: "#image-occlusion-canvas {\n    --inactive-shape-color: #ffeba2;\n    --active-shape-color: #ff8e8e;\n    --inactive-shape-border: 1px #212121;\n    --active-shape-border: 1px #212121;\n    --highlight-shape-color: #ff8e8e00;\n    --highlight-shape-border: 1px #ff8e8e;\n}\n\n.card {\n    font-family: arial;\n    font-size: 20px;\n    line-height: 1.5;\n    text-align: center;\n}\n" },
    // the add-on's note type (addon/cards.py): keep the two in step
    socratic: { name: "Socratic Card", fields: ["Front", "Answer", "Elaboration", "Visual", "Mnemonic", "Hook", "Source", "Spec", "Command", "Steps"],
      tmpls: [{ name: "Recall", q: "<div class=\"sc-head\"><div class=\"sc-crumb\"><b>{{Subdeck}}</b>{{#Spec}}<span class=\"sc-spec\"> \u203a {{Spec}}</span>{{/Spec}}</div>{{#Command}}<span class=\"sc-cmd\" data-cmd=\"{{text:Command}}\">{{Command}}</span>{{/Command}}</div>\n<div class=\"sc-front\">{{Front}}</div>\n{{#Steps}}<details class=\"sc-steps\"><summary>Steps</summary><section class=\"sc-steps-body\">{{Steps}}</section></details>{{/Steps}}\n<script>\n(function () {\n  document.querySelectorAll(\"details.sc-steps\").forEach(function (d) {\n    var b = d.querySelector(\".sc-steps-body\");\n    if (!b || b.getAttribute(\"data-n\")) return;\n    var items = b.querySelectorAll(\"li\");\n    if (!items.length) {\n      var parts = b.innerHTML.split(/<br\\s*\\/?>|<\\/div>|<\\/p>|\\n/i).map(function (x) {\n        return x.replace(/<\\/?(div|p)[^>]*>/gi, \"\").replace(/^\\s*(\\d+[.)]|[-*\\u2022])\\s*/, \"\").trim();\n      }).filter(function (x) { return x.replace(/<[^>]+>/g, \"\").trim(); });\n      b.innerHTML = \"<ol>\" + parts.map(function (x) { return \"<li>\" + x + \"</li>\"; }).join(\"\") + \"</ol>\";\n      items = b.querySelectorAll(\"li\");\n    }\n    b.setAttribute(\"data-n\", items.length);\n    d.querySelector(\"summary\").textContent = items.length + (items.length === 1 ? \" step\" : \" steps\");\n    if (document.getElementById(\"answer\")) d.open = true;\n  });\n})();\n</script>",
        a: "{{FrontSide}}\n<hr id=answer>\n<div class=\"sc-answer\">{{Answer}}</div>\n{{#Elaboration}}<div class=\"sc-elab\">{{Elaboration}}</div>{{/Elaboration}}\n{{#Visual}}<pre class=\"sc-visual\">{{Visual}}</pre>{{/Visual}}\n{{#Mnemonic}}<div class=\"sc-extra\"><b>Memory aid:</b> {{Mnemonic}}</div>{{/Mnemonic}}\n{{#Hook}}<div class=\"sc-extra\"><b>Your example:</b> {{Hook}}</div>{{/Hook}}\n{{#Source}}<div class=\"sc-source\">{{Source}}</div>{{/Source}}\n<script>document.querySelectorAll(\"details.sc-steps\").forEach(function (d) { d.open = true; });</script>" }],
      css: ".card { font-family: -apple-system, system-ui, sans-serif; font-size: 20px; line-height: 1.45;\n  text-align: left; max-width: 42em; margin: 0 auto; padding: 0 12px; }\n.sc-head { margin-bottom: .8em; }\n.sc-crumb { font-size: 15px; line-height: 1.4; margin-bottom: .75em; }\n.sc-crumb b { font-weight: 700; opacity: .85; }\n.sc-spec { opacity: .6; }\n.sc-cmd { display: inline-block; padding: .3em .85em; border-radius: 999px; font-size: 15px; font-weight: 700;\n  letter-spacing: .01em; color: #fff; background: #2b7f7c; }\n.sc-cmd[data-cmd=\"State\" i], .sc-cmd[data-cmd=\"Name\" i], .sc-cmd[data-cmd=\"Define\" i], .sc-cmd[data-cmd=\"Give\" i],\n.sc-cmd[data-cmd=\"List\" i], .sc-cmd[data-cmd=\"Identify\" i], .sc-cmd[data-cmd=\"Label\" i] { background: #3768b8; }\n.sc-cmd[data-cmd=\"Calculate\" i], .sc-cmd[data-cmd=\"Suggest\" i], .sc-cmd[data-cmd=\"Predict\" i], .sc-cmd[data-cmd=\"Deduce\" i],\n.sc-cmd[data-cmd=\"Determine\" i], .sc-cmd[data-cmd=\"Estimate\" i], .sc-cmd[data-cmd=\"Use\" i], .sc-cmd[data-cmd=\"Sketch\" i],\n.sc-cmd[data-cmd=\"Draw\" i], .sc-cmd[data-cmd=\"Plot\" i] { background: #a5620f; }\n.sc-cmd[data-cmd=\"Evaluate\" i], .sc-cmd[data-cmd=\"Discuss\" i], .sc-cmd[data-cmd=\"Compare\" i], .sc-cmd[data-cmd=\"Contrast\" i],\n.sc-cmd[data-cmd=\"Assess\" i], .sc-cmd[data-cmd=\"Justify\" i], .sc-cmd[data-cmd=\"Analyse\" i], .sc-cmd[data-cmd=\"Analyze\" i] { background: #7a4bb0; }\n.sc-front { font-size: 1.3em; font-weight: 700; line-height: 1.3; }\n.sc-steps { margin-top: .9em; }\n.sc-steps summary { cursor: pointer; list-style: none; font-size: 17px; font-weight: 600; font-style: italic; opacity: .6; }\n.sc-steps summary::-webkit-details-marker { display: none; }\n.sc-steps summary::before { content: \"\\25B8\\00a0\"; font-style: normal; }\n.sc-steps[open] summary::before { content: \"\\25BE\\00a0\"; }\n.sc-steps ol { margin: .45em 0 0; padding-left: 1.4em; }\n.sc-steps li { margin: .2em 0; }\n.sc-answer { font-weight: 600; }\n.sc-elab { margin-top: .6em; font-style: italic; opacity: .85; }\n.sc-visual { font-size: 14px; background: rgba(127,127,127,.12); padding: 8px; border-radius: 6px; overflow-x: auto; }\n.sc-extra { margin-top: .6em; font-size: 16px; }\n.sc-source { margin-top: .8em; font-size: 13px; opacity: .6; }\n" }
  });
  var BASE_CSS = ".card{font-family:inherit;font-size:var(--rf-card-font-size,28px);text-align:center}";

  // The app's Socratic Card of an earlier version (three fields, a plain
  // front) gains the add-on's fields and its exam-style layout.
  var OLD_SOCRATIC_Q = ["{{Front}}"];
  function upgradeSocratic(/** @type {OSRNotetype} */ m) {
    if (!m || m.anki) return;
    var want = NOTETYPES.socratic;
    want.fields.forEach(function (/** @type {string} */ f) { if (m.fields.indexOf(f) < 0) m.fields.push(f); });
    if (m.tmpls.length === 1 && OLD_SOCRATIC_Q.indexOf(m.tmpls[0].q) >= 0) {
      m.tmpls[0] = JSON.parse(JSON.stringify(want.tmpls[0])); m.css = want.css;
    }
  }

  // Exam command words, and what a plain question word asks for.
  var COMMANDS = ["Explain", "Describe", "State", "Suggest", "Compare", "Contrast", "Calculate", "Evaluate", "Discuss",
    "Define", "Outline", "Identify", "Name", "Give", "List", "Justify", "Analyse", "Analyze", "Interpret",
    "Predict", "Deduce", "Sketch", "Draw", "Determine", "Estimate", "Show", "Assess", "Distinguish",
    "Summarise", "Summarize", "Label", "Complete", "Plot", "Use", "Comment"];
  function commandWord(/** @type {string} */ front) {
    var text = stripHtml(front || "").trim(), m = /^([A-Za-z]+)/.exec(text);
    if (!m) return "";
    var first = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase(), low = text.toLowerCase();
    if (COMMANDS.indexOf(first) >= 0) return first;
    if (low.indexOf("what is meant by") === 0 || low.indexOf("what is the meaning of") === 0) return "Define";
    if (first === "How" || first === "Why") return "Explain";
    return "";
  }
  // A Socratic Card's marking points, folded away as "▸ N steps" (open on
  // the back): what the note type's script does in Anki.
  function steps(/** @type {string} */ html, /** @type {boolean} */ open) {
    return String(html).replace(/<details class="sc-steps"><summary>Steps<\/summary><section class="sc-steps-body">([\s\S]*?)<\/section><\/details>/g, function (all, body) {
      var n = (body.match(/<li[\s>]/gi) || []).length, list = body;
      if (!n) {
        var parts = body.split(/<br\s*\/?>|<\/div>|<\/p>|\n/i).map(function (/** @type {string} */ x) {
          return x.replace(/<\/?(div|p)[^>]*>/gi, "").replace(/^\s*(\d+[.)]|[-*\u2022])\s*/, "").trim();
        }).filter(function (/** @type {string} */ x) { return x.replace(/<[^>]+>/g, "").trim(); });
        n = parts.length;
        list = "<ol>" + parts.map(function (/** @type {string} */ x) { return "<li>" + x + "</li>"; }).join("") + "</ol>";
      }
      if (!n) return "";
      return '<details class="sc-steps"' + (open ? " open" : "") + "><summary>" + n + (n === 1 ? " step" : " steps") + '</summary><section class="sc-steps-body" data-n="' + n + '">' + list + "</section></details>";
    });
  }

  function emptyCol() {
    return {
      ver: 2, crt: today(), conf: { rollover: 4, curDeck: 1, nextPos: 1, collapsed: {} },
      decks: [{ id: 1, name: "Default", conf: 1 }],
      dconf: [JSON.parse(JSON.stringify(DEFAULT_CONF))],
      models: {}, notes: [], cards: [], revlog: [], dayCounts: {}, tasks: [],
      sync: { last: 0, deletedNotes: [], deletedDecks: [], conflicts: [] }
    };
  }

  /** @this {OSRCol} */
  function Col(/** @type {OSRData | null} */ data, deferIndexes = false) {
    this.d = data || emptyCol();
    var d = this.d;
    if (!d.models) d.models = {};
    for (var k in NOTETYPES) if (!d.models[k] && (d.hiddenStock || []).indexOf(k) < 0) d.models[k] = JSON.parse(JSON.stringify(NOTETYPES[k]));
    upgradeSocratic(d.models.socratic);
    if (!d.dayCounts) d.dayCounts = {};
    if (!d.tasks) d.tasks = [];
    if (!d.sync) d.sync = { last: 0, deletedNotes: [], deletedDecks: [], conflicts: [] };
    if (!d.dconf || !d.dconf.length) d.dconf = [JSON.parse(JSON.stringify(DEFAULT_CONF))];
    d.dconf.forEach(function (/** @type {OSRPreset} */ cf) {
      for (var k in DEFAULT_CONF) if (cf[k] === undefined) cf[k] = JSON.parse(JSON.stringify(DEFAULT_CONF[k]));
      if (cf.newOrder === "random") { cf.newGather = "randomCards"; cf.newOrder = "due"; }
    });
    C.rollover = d.conf.rollover == null ? 4 : d.conf.rollover;
    this.reindex(deferIndexes);
    this.undo = [];
    this.dirty = { notes: {}, meta: true, revlog: true };
  }
  /** @type {OSRCol} */ var P = Col.prototype;

  // Home needs deck counts, but usually no individual notes. Index saved
  // rows in idle slices. A synchronous lookup completes only its own index.
  function deferIndex(/** @type {OSRCol} */ col, /** @type {string} */ key, /** @type {any[]} */ rows, /** @type {boolean} */ group) {
    var index = /** @type {Record<string, any>} */ ({}), i = 0, end = rows.length;
    function fill(/** @type {number} */ limit) {
      for (; i < limit; i++) {
        var row = rows[i];
        if (group) (index[row.nid] || (index[row.nid] = [])).push(row);
        else index[row.id] = row;
      }
      if (i === end) Object.defineProperty(col, key, { value:index, writable:true, configurable:true, enumerable:true });
      return index;
    }
    Object.defineProperty(col, key, { configurable:true, enumerable:true, get:function () { return fill(end); } });
    return function () { fill(Math.min(i + 512, end)); return i === end; };
  }
  P.reindex = function (defer = false) {
    var d = this.d; this._dbd = this._rbd = this._today = this._hierarchy = null;
    this._index = this._agenda = this._sortedNew = null;
    this.gen = (this.gen || 0) + 1;
    this.deck = {}; this.deckByName = {}; var lazy = /** @type {any} */ (this); delete lazy.note; delete lazy.card; delete lazy.cardsOf;
    this.indexWork = null;
    defer = defer === true && d.cards.length >= 5000;
    if (defer) this.indexWork = [deferIndex(this,"note",d.notes,false), deferIndex(this,"card",d.cards,false), deferIndex(this,"cardsOf",d.cards,true)];
    else { this.note = {}; this.card = {}; this.cardsOf = {}; }
    var top = 0;
    for (var i = 0; i < d.decks.length; i++) { this.deck[d.decks[i].id] = d.decks[i]; this.deckByName[d.decks[i].name.toLowerCase()] = d.decks[i]; if (d.decks[i].id > top && (!C.msIds || d.decks[i].id < 1e14)) top = d.decks[i].id; }
    for (i = 0; i < d.notes.length; i++) { if (!defer) this.note[d.notes[i].id] = d.notes[i]; if (d.notes[i].id > top && (!C.msIds || d.notes[i].id < 1e14)) top = d.notes[i].id; }
    for (i = 0; i < d.cards.length; i++) {
      var c = d.cards[i]; if (!defer) this.card[c.id] = c;
      if (c.id > top && (!C.msIds || c.id < 1e14)) top = c.id;
      if (!defer) (this.cardsOf[c.nid] = this.cardsOf[c.nid] || []).push(c);
    }
    this.revByCard = {};
    for (i = 0; i < d.revlog.length; i++) {
      var r = d.revlog[i]; (this.revByCard[r.cid] = this.revByCard[r.cid] || []).push(r);
    }
    seeUid(top);
  };
  // Presentation-only edits must not discard scheduler or search results.
  P.touchView = function () { this.dirty.meta = true; this.viewGen = (this.viewGen || 0) + 1; };
  P.touch = function (note) {
    if (this._index && note) {
      var previous = this._index.notes.get(note.id);
      if (previous) previous.fields = null;
      this.indexNote(note);
    }
    this._agenda = null;
    if (note) { note.dirty = 1; this.dirty.notes[note.k || 0] = 1; } this.dirty.meta = true; this.gen = (this.gen || 0) + 1; };
  P.confFor = function (did) {
    var dk = did === undefined ? null : this.deck[did]; if (dk && dk.dyn) dk = null;
    var id = dk ? dk.conf : 1;
    for (var i = 0; i < this.d.dconf.length; i++) if (this.d.dconf[i].id === id) return this.d.dconf[i];
    return this.d.dconf[0];
  };

  // A card's preset: its home deck's, also while it sits in a filtered deck.
  P.cconf = function (c) { return this.confFor(c.odid || c.did); };

  // ------------------------------------------------------------ decks
  var deckOrder = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  function hierarchy(/** @type {OSRCol} */ col) {
    if (col._hierarchy) return col._hierarchy;
    var direct = /** @type {Record<string, any>} */ ({}), all = /** @type {Record<string, any>} */ ({}), parts = /** @type {Record<string, any>} */ ({});
    var sorted = col.d.decks.slice();
    sorted.forEach(function (/** @type {OSRDeck} */ dk) {
      var path = parts[dk.id] = dk.name.split("::"), prefix = "";
      for (var i = 0; i < path.length - 1; i++) {
        prefix += (i ? "::" : "") + path[i].toLowerCase();
        var parent = col.deckByName[prefix];
        if (!parent) continue;
        (all[parent.id] || (all[parent.id] = [])).push(dk);
        if (i === path.length - 2) (direct[parent.id] || (direct[parent.id] = [])).push(dk);
      }
    });
    sorted.sort(function (a, b) {
      var A = parts[a.id], B = parts[b.id];
      for (var i = 0; i < Math.min(A.length, B.length); i++) {
        var c = deckOrder.compare(A[i], B[i]);
        if (c) return c;
      }
      return A.length - B.length;
    });
    return col._hierarchy = { sorted: sorted, direct: direct, all: all };
  }
  P.decksSorted = function () { return hierarchy(this).sorted.slice(); };
  P.deckId = function (name, create) {
    name = String(name).split("::").map(function (s) { return s.trim(); }).filter(Boolean).join("::") || "Default";
    var hit = this.deckByName[name.toLowerCase()];
    if (hit || !create) return hit ? hit.id : null;
    var parts = name.split("::"), /** @type {number | string} */ parentConf = 1;
    for (var i = 1; i <= parts.length; i++) {
      var sub = parts.slice(0, i).join("::"), ex = this.deckByName[sub.toLowerCase()];
      if (ex) { parentConf = ex.conf; continue; }
      var dk = { id: uid(), name: sub, conf: parentConf, dirty: 1 };
      this._hierarchy = null;
      this.d.decks.push(dk); this.deck[dk.id] = dk; this.deckByName[sub.toLowerCase()] = dk;
    }
    this.touch();
    return this.deckByName[name.toLowerCase()].id;
  };
  P.children = function (did, all) {
    var h = hierarchy(this);
    return ((all ? h.all : h.direct)[did] || []).slice();
  };
  // Decks hidden from the deck list and from studying their parents (the
  // app's own setting, kept in the collection's local conf, never sent to
  // Anki). A hidden deck hides its subdecks too.
  P.hiddenDeckIds = function () {
    var set = (this.d.conf && this.d.conf.hiddenDecks) || {}, out = {}, self = this;
    Object.keys(set).forEach(function (k) { if (set[k] && self.deck[k]) Object.assign(out, self.subtreeIds(+k)); });
    return out;
  };
  P.setDeckHidden = function (did, on) {
    var c = this.d.conf, h = c.hiddenDecks || (c.hiddenDecks = {}), self = this;
    if (on) h[did] = 1;
    else {
      // unhiding a deck also unhides whatever hid it from above or below
      var sub = this.subtreeIds(did), dk = this.deck[did];
      Object.keys(h).forEach(function (k) {
        var x = self.deck[k];
        if (sub[k] || (x && dk && dk.name.toLowerCase().indexOf(x.name.toLowerCase() + "::") === 0)) delete h[k];
      });
      if (!Object.keys(h).length) c.showHiddenDecks = false;
    }
    this.touch();
  };
  P.subtreeIds = function (did) {
    var ids = /** @type {Record<string, any>} */ ({}); ids[did] = 1;
    this.children(did, true).forEach(function (x) { ids[x.id] = 1; });
    return ids;
  };
  P.renameDeck = function (did, newName) {
    var dk = this.deck[did]; if (!dk) return;
    newName = newName.split("::").map(function (s) { return s.trim(); }).filter(Boolean).join("::");
    if (!newName) return;
    var old = dk.name, kids = this.children(did, true);
    if (this.deckByName[newName.toLowerCase()] && this.deckByName[newName.toLowerCase()] !== dk) throw new Error("A deck with that name already exists.");
    dk.name = newName; dk.dirty = 1;
    kids.forEach(function (k) { k.name = newName + k.name.slice(old.length); k.dirty = 1; });
    this.reindex(); this.touch();
  };
  P.reparent = function (did, target) {
    var dk = this.deck[did]; if (!dk) return;
    var leaf = dk.name.split("::").pop() || "";
    var t = target ? this.deck[target] : null;
    if (t && (t.id === did || t.name.toLowerCase().indexOf(dk.name.toLowerCase() + "::") === 0)) return;
    this.renameDeck(did, t ? t.name + "::" + leaf : leaf);
  };
  // A filtered deck gives its cards back to their home decks.
  P.emptyDyn = function (did) {
    var self = this, n = 0;
    this.d.cards.forEach(function (c) { if (c.did === did && c.odid) { self.returnHome(c); c.mod = nowS(); self.touch(self.note[c.nid]); n++; } });
    this.touch(); return n;
  };
  P.deleteDeck = function (did) {
    var self = this, ids = this.subtreeIds(did);
    Object.keys(ids).forEach(function (k) { if (self.deck[k] && self.deck[k].dyn) { self.emptyDyn(+k); } });
    var nids = /** @type {Record<string, any>} */ ({});
    this.d.cards.forEach(function (c) { if ((ids[c.did] && !self.deck[c.did].dyn) || (c.odid && ids[c.odid])) nids[c.nid] = 1; });
    Object.keys(nids).forEach(function (nid) { self.deleteNote(+nid, true); });
    this.d.decks = this.d.decks.filter(function (x) {
      if (ids[x.id]) { if (x.anki && !x.dyn) self.d.sync.deletedDecks.push(x.anki); return false; }
      return true;
    });
    if (!this.d.decks.length) this.d.decks.push({ id: 1, name: "Default", conf: 1 });
    if (ids[this.d.conf.curDeck]) this.d.conf.curDeck = this.d.decks[0].id;
    this.reindex(); this.touch();
  };

  // ------------------------------------------------------------ notes
  P.addNote = function (mid, fields, did, tags, chunk) {
    var m = this.d.models[mid]; if (!m) throw new Error("Unknown note type");
    var note = { id: uid(), mid: mid, f: m.fields.map(function (n, i) { return fields[i] != null ? String(fields[i]) : ""; }),
      tags: tags || [], mod: nowS(), k: chunk || 0, dirty: 1 };
    var ords = this.ords(note);
    if (!ords.length) throw new Error(m.cloze ? "Add a cloze such as {{c1::answer}}." : "The front can't be empty.");
    this.d.notes.push(note); this.note[note.id] = note;
    var self = this;
    ords.forEach(function (ord) { self._newCard(note, ord, did); });
    this.touch(note);
    return note;
  };
  P._newCard = function (note, ord, did) {
    var c = { id: uid(), nid: note.id, did: did, ord: ord, type: 0, queue: 0,
      due: this.d.conf.nextPos++, ivl: 0, left: 0, reps: 0, lapses: 0, flags: 0, mod: nowS(), dirty: 1 };
    this.d.cards.push(c); this.card[c.id] = c; (this.cardsOf[note.id] = this.cardsOf[note.id] || []).push(c);
    return c;
  };
  // Which cards a note makes, by Anki's rules: a cloze type makes one card
  // per cloze number used in the fields its template runs {{cloze:}} on;
  // any other type makes a card for each template whose front isn't empty.
  P.ords = function (note) {
    var m = this.d.models[note.mid];
    if (m.cloze) {
      var set = /** @type {Record<string, any>} */ ({}), names = clozeFields(m);
      m.fields.forEach(function (n, i) {
        if (names.length && names.indexOf(n) < 0) return;
        clozeOrds(note.f[i] || "").forEach(function (o) { set[o - 1] = 1; });
      });
      return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
    }
    var out = [];
    for (var i = 0; i < m.tmpls.length; i++) {
      var q = render(m, m.tmpls[i].q, note, i, { probe: true });
      if (stripHtml(q).trim() || /<img/i.test(q)) out.push(i);
    }
    return out;
  };
  // The first edit records the common ancestor, persisted with its note chunk.
  P.beforeEdit = function (note) {
    if (note.anki && !note.fdirty && !note.baseEdit)
      note.baseEdit = { fields: note.f.slice(), tags: note.tags.slice() };
  };
  P.updateNote = function (note, fields, tags) {
    this.beforeEdit(note);
    note.fdirty = 1;
    var self = this;
    if (fields) note.f = note.f.map(function (v, i) { return fields[i] != null ? String(fields[i]) : v; });
    if (tags) note.tags = tags;
    note.mod = nowS();
    // a cloze edit may add cards
    var have = /** @type {Record<string, any>} */ ({}); (this.cardsOf[note.id] || []).forEach(function (c) { have[c.ord] = c; });
    var first = (this.cardsOf[note.id] || [])[0];
    this.ords(note).forEach(function (o) { if (!have[o] && first) self._newCard(note, o, first.did); });
    this.touch(note);
  };
  P.deleteNote = function (nid, quiet) {
    var note = this.note[nid]; if (!note) return;
    if (note.anki) this.d.sync.deletedNotes.push(note.anki);
    var cids = /** @type {Record<string, any>} */ ({}); (this.cardsOf[nid] || []).forEach(function (c) { cids[c.id] = 1; });
    this.d.notes = this.d.notes.filter(function (n) { return n.id !== nid; });
    this.d.cards = this.d.cards.filter(function (c) { return !cids[c.id]; });
    this.dirty.notes[note.k || 0] = 1;
    if (!quiet) { this.reindex(); this.touch(); }
  };

  // Many notes at once: one pass over notes and cards, one reindex.
  P.deleteNotes = function (nids) {
    var self = this, gone = /** @type {Record<string, any>} */ ({}), cids = /** @type {Record<string, any>} */ ({});
    nids.forEach(function (nid) {
      var note = self.note[nid]; if (!note || gone[nid]) return;
      gone[nid] = 1;
      if (note.anki) self.d.sync.deletedNotes.push(note.anki);
      (self.cardsOf[nid] || []).forEach(function (c) { cids[c.id] = 1; });
      self.dirty.notes[note.k || 0] = 1;
    });
    if (!Object.keys(gone).length) return;
    this.d.notes = this.d.notes.filter(function (n) { return !gone[n.id]; });
    this.d.cards = this.d.cards.filter(function (c) { return !cids[c.id]; });
    this.reindex(); this.touch();
  };

  // ------------------------------------------------------------ templates
  function stripHtml(/** @type {any} */ s) { return String(s).replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"); }
  var ESC = /** @type {Record<string, string>} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });
  function esc(/** @type {any} */ s) { return String(s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  // ---- clozes, as Anki parses them: nested, several numbers ({{c1,2::…}}),
  // hints, and image occlusion shapes.
  function clozeFields(/** @type {OSRNotetype} */ m) {
    /** @type {string[]} */ var out = [], re = /\{\{[^}]*?cloze:([^}:]+?)\s*\}\}/g, x;
    m.tmpls.forEach(function (/** @type {OSRTemplate} */ t) { re.lastIndex = 0; while ((x = re.exec(t.q))) if (out.indexOf(x[1].trim()) < 0) out.push(x[1].trim()); });
    return out;
  }
  function clozeOrds(/** @type {string} */ txt) {
    /** @type {number[]} */ var out = [], re = /\{\{c(\d+(?:,\d+)*)::/g, x;
    while ((x = re.exec(String(txt)))) x[1].split(",").forEach(function (s) { var n = +s; if (n > 0 && out.indexOf(n) < 0) out.push(n); });
    return out;
  }
  /** A cloze deletion: the numbers it belongs to, its text and nested deletions, and its hint.
   * @typedef {{ kids: (string | Cloze)[], ords: number[], open: string, hint?: string }} Cloze */
  function parseCloze(/** @type {string} */ txt) {
    var root = /** @type {Cloze} */ ({ kids: [], ords: [], open: "" }), stack = [root], re = /\{\{c(\d+(?:,\d+)*)::|\}\}/g, x, last = 0;
    txt = String(txt);
    function text(/** @type {string} */ t) { if (t) stack[stack.length - 1].kids.push(t); }
    while ((x = re.exec(txt))) {
      if (x[0] === "}}" && stack.length === 1) continue;
      text(txt.slice(last, x.index)); last = re.lastIndex;
      if (x[0] === "}}") {
        var node = /** @type {Cloze} */ (stack.pop()), lk = node.kids[node.kids.length - 1];
        if (typeof lk === "string" && lk.indexOf("::") >= 0) {
          var at = lk.indexOf("::");
          node.hint = lk.slice(at + 2); node.kids[node.kids.length - 1] = lk.slice(0, at);
        }
        stack[stack.length - 1].kids.push(node);
      } else {
        var nd = /** @type {Cloze} */ ({ ords: x[1].split(",").map(Number), kids: [], open: x[0] });
        stack.push(nd);
      }
    }
    text(txt.slice(last));
    // unclosed: back to plain text, each level's marker then its contents, in
    // one pass (folding them into each parent in turn was quadratic)
    for (var u = 1; u < stack.length; u++) {
      root.kids.push(stack[u].open);
      for (var j = 0; j < stack[u].kids.length; j++) root.kids.push(stack[u].kids[j]);
    }
    return root.kids;
  }
  function ioShape(/** @type {string} */ body) {
    var parts = body.split(":"); if (parts[0] !== "image-occlusion") return null;
    var sh = /** @type {Record<string, string>} */ ({ shape: parts[1] || "rect" });
    parts.slice(2).forEach(function (/** @type {string} */ p) { var i = p.indexOf("="); if (i > 0) sh[p.slice(0, i)] = p.slice(i + 1); });
    return sh;
  }
  /** @returns {string} */
  function flat(/** @type {(string | Cloze)[]} */ nodes) { return nodes.map(/** @returns {string} */ function (/** @type {string | Cloze} */ k) { return typeof k === "string" ? k : flat(k.kids); }).join(""); }
  function cloze(/** @type {string} */ txt, /** @type {number} */ ord, /** @type {any} */ answer) {
    var n = ord + 1;
    /** @returns {string} */
    function out(/** @type {(string | Cloze)[]} */ nodes) {
      return nodes.map(/** @returns {string} */ function (/** @type {string | Cloze} */ x) {
        if (typeof x === "string") return x;
        var active = x.ords.indexOf(n) >= 0, body = flat(x.kids), shape = ioShape(body);
        if (shape) {
          var io = shape, attrs = Object.keys(io).map(function (k) { return " data-" + k.replace(/[^a-z0-9-]/gi, "") + '="' + esc(io[k]) + '"'; }).join("");
          return '<div class="' + (active ? (answer ? "cloze-highlight" : "cloze") : "cloze-inactive") + '" data-ordinal="' + x.ords.join(",") + '"' + attrs + "></div>";
        }
        if (!active) return '<span class="cloze-inactive" data-ordinal="' + x.ords.join(",") + '">' + out(x.kids) + "</span>";
        if (answer) return '<span class="cloze" data-ordinal="' + n + '">' + out(x.kids) + "</span>";
        return '<span class="cloze" data-cloze="' + esc(out(x.kids)) + '" data-ordinal="' + n + '">[' + (x.hint != null ? x.hint : "...") + "]</span>";
      }).join("");
    }
    return out(parseCloze(txt));
  }
  /** @param {string} txt @param {number} ord @param {boolean} [question] */
  function clozeOnly(txt, ord, question) {
    var n = ord + 1, got = /** @type {string[]} */ ([]);
    (function walk(/** @type {(string | Cloze)[]} */ nodes) {
      nodes.forEach(function (x) {
        if (typeof x === "string") return;
        if (x.ords.indexOf(n) >= 0) got.push(question ? x.hint || "..." : flat(x.kids)); else walk(x.kids);
      });
    })(parseCloze(txt));
    return got.join(", ");
  }

  // ---- typing the answer: Anki's comparison, character by character.
  function normType(/** @type {any} */ s, /** @type {boolean} */ nc) {
    s = stripHtml(String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<\/(div|p)>/gi, " ")).replace(/\s+/g, " ").trim();
    if (s.normalize) s = s.normalize("NFC");
    if (nc && s.normalize) s = s.normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC");
    return s;
  }
  function typeCompare(/** @type {string} */ given, /** @type {string} */ expected, /** @type {boolean} */ nc) {
    var a = normType(given, nc), b = normType(expected, nc);
    if (!a) return '<code id="typeans">' + esc(b) + "</code>";
    if (a === b) return '<code id="typeans"><span class="typeGood">' + esc(b) + "</span></code>";
    var A = Array.from(a.slice(0, 1500)), B = Array.from(b.slice(0, 1500)), n = A.length, m = B.length;
    var L = []; for (var i = 0; i <= n; i++) { L.push(new Uint16Array(m + 1)); }
    for (i = n - 1; i >= 0; i--) for (var j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    var ga = [], gb = []; i = 0; j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { ga.push([A[i], 1]); gb.push([B[j], 1]); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) { ga.push([A[i], 0]); i++; }
      else { gb.push([B[j], 0]); j++; }
    }
    for (; i < n; i++) ga.push([A[i], 0]);
    for (; j < m; j++) gb.push([B[j], 0]);
    function spans(/** @type {any[][]} */ list, /** @type {string} */ bad) {
      var html = "", /** @type {any} */ cur = null, buf = "";
      list.forEach(function (p) { if (p[1] !== cur) { if (buf) html += '<span class="' + (cur ? "typeGood" : bad) + '">' + esc(buf) + "</span>"; buf = ""; cur = p[1]; } buf += p[0]; });
      if (buf) html += '<span class="' + (cur ? "typeGood" : bad) + '">' + esc(buf) + "</span>";
      return html;
    }
    return '<code id="typeans">' + spans(ga, "typeBad") + '<br><span id="typearrow">&darr;</span><br>' + spans(gb, "typeMissed") + "</code>";
  }
  var TYPE_INPUT = '<input type="text" id="typeans" class="osr-typeans" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Type the answer" placeholder="Type the answer">';

  function render(/** @type {OSRNotetype} */ m, /** @type {string} */ tmpl, /** @type {{mid: string, f: string[], tags?: string[], [extra: string]: any}} */ note, /** @type {number} */ ord, /** @type {any} */ ctx) {
    var fmap = /** @type {Record<string, string>} */ ({});
    m.fields.forEach(function (n, i) { fmap[n] = note.f[i] || ""; });
    // names and tags are text, not HTML (as {{text:}} gives them)
    fmap.Tags = esc((note.tags || []).join(" "));
    fmap.Deck = esc(ctx.deck || ""); fmap.Subdeck = esc((ctx.deck || "").split("::").pop());
    fmap.Type = esc(m.name); fmap.Card = esc((m.tmpls[ord] || m.tmpls[0]).name);
    fmap.CardFlag = "flag" + (ctx.flag || 0);
    if (ctx.front != null) fmap.FrontSide = String(ctx.front).replace(/<input[^>]*id="typeans"[^>]*>/, "");
    function has(/** @type {string} */ name) {
      var v = fmap[name] || "";
      if (m.cloze && ctx.ord != null && /\{\{c\d/.test(v) && clozeFields(m).indexOf(name) >= 0) return clozeOrds(v).indexOf(ord + 1) >= 0;
      return !/^(?:[ \t-\r]|<\/?(?:br|div) ?\/?>)*$/i.test(v);  // Anki's own rule: &nbsp; or an empty <b> counts as filled
    }
    if (m.cloze && !fmap["c" + (ord + 1)]) fmap["c" + (ord + 1)] = "1";  // {{#c1}}: only on that cloze's card
    tmpl = tmpl.replace(/<!--[\s\S]*?-->/g, "");
    // sections, innermost first
    var prev;
    do {
      prev = tmpl;
      tmpl = tmpl.replace(/\{\{([#^])\s*([^}]+?)\s*\}\}((?:(?!\{\{[#^])[\s\S])*?)\{\{\/\s*\2\s*\}\}/g, function (all, /** @type {string} */ kind, /** @type {string} */ name, inner) {
        var key = name.split(":").pop() || "";
        var on = has(key);
        return (kind === "#" ? on : !on) ? inner : "";
      });
    } while (tmpl !== prev);
    var typed = false;
    tmpl = tmpl.replace(/\{\{([^}]+?)\}\}/g, function (all, expr) {
      expr = expr.trim();
      var parts = expr.split(":"), name = parts.pop().trim(), filters = parts.map(function (/** @type {string} */ f) { return f.trim(); });
      var v = fmap[name];
      if (v == null) return "";
      if (filters[0] === "type") {
        if (typed) return ""; typed = true;
        if (ctx.probe) return "";
        if (!ctx.answer) return TYPE_INPUT;
        var nc = filters.indexOf("nc") >= 0, exp = filters.indexOf("cloze") >= 0 ? clozeOnly(v, ord) : v;
        return typeCompare(ctx.typed, exp, nc);
      }
      if (ctx.wrap && !filters.length && m.fields.indexOf(name) >= 0) return '<span data-ba-field="' + esc(name) + '">' + v + "</span>";
      for (var i = filters.length - 1; i >= 0; i--) {
        var fl = filters[i], arg = "", sp = fl.indexOf(" ");
        if (sp > 0) { arg = fl.slice(sp + 1).trim(); fl = fl.slice(0, sp); }
        if (fl === "cloze") v = cloze(v, ord, ctx.answer);
        else if (fl === "cloze-only") v = clozeOnly(v, ord, !ctx.answer);
        else if (fl === "text") v = esc(stripHtml(v));
        else if (fl === "tts") v = "[anki:tts " + esc(arg) + "]" + esc(stripHtml(v)) + "[/anki:tts]";
        else if (fl === "hint") v = has(name) ? '<a class="hint" href="#" onclick="this.style.display=\'none\';this.nextSibling.style.display=\'block\';return false;" draggable="false">' + esc(name) + '</a><div class="hint" style="display:none">' + v + "</div>" : "";
        else if (/^(furigana|kana|kanji)$/.test(fl)) v = v.replace(/ ?([^ >]+?)\[(?!sound:)(.+?)\]/g, fl === "kanji" ? "$1" : fl === "kana" ? "$2" : "<ruby><rb>$1</rb><rt>$2</rt></ruby>");
      }
      return v;
    });
    return tmpl;
  }
  // ------------------------------------------------------------ cleaning
  // Card and field HTML comes from synced and imported decks, and runs in
  // this app's own origin: unless the user lets note types run their code,
  // it goes through a parse with a strict allowlist. The browser parses it
  // (inertly, in a <template>), so entities and odd spellings are decoded
  // before any check, then only known tags, attributes and URL schemes are
  // written back out.
  var SAFE_TAGS = ("a abbr address article aside audio b bdi bdo big blockquote br button canvas caption center cite code col colgroup " +
    "dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label li main mark nav " +
    "ol p pre q rb rp rt rtc ruby s samp section small source span strike strong style sub summary sup table tbody td tfoot th thead " +
    "time tr track tt u ul var video wbr").split(" ");
  // dropped with everything inside them
  var DROP_TAGS = ("script noscript template iframe frame frameset object embed applet param base basefont link meta title head " +
    "svg math xmp plaintext noembed noframes textarea select option optgroup datalist output portal slot dialog").split(" ");
  var SAFE_ATTRS = ("class id style title alt dir lang width height align valign colspan rowspan span start reversed type open " +
    "border cellpadding cellspacing bgcolor nowrap color face size controls loop muted preload poster src href target role hidden " +
    "placeholder autocomplete autocapitalize autocorrect spellcheck label kind srclang datetime").split(" ");
  var URL_ATTRS = /** @type {Record<string, number>} */ ({ src: 1, href: 1, poster: 1 });
  function urlScheme(/** @type {string} */ v) {
    var t = String(v).replace(/[\u0000-\u0020\u007f-\u00a0\u1680\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff]+/g, "").toLowerCase();
    var m = /^([a-z][a-z0-9+.\-]*):/.exec(t);
    return { scheme: m ? m[1] : "", t: t };
  }
  // A link or media URL: http(s), blob:, data: media for media, or a
  // relative name (Anki's media files). Checked on the parsed value, so
  // entities and spaces can't hide a javascript: scheme.
  function safeUrl(/** @type {string} */ v, /** @type {string} */ attr) {
    var u = urlScheme(v), s = u.scheme;
    if (!s || s === "http" || s === "https" || s === "blob") return true;
    if (s === "mailto" || s === "tel") return attr === "href";
    if (s === "data") return attr !== "href" && /^data:(image|audio|video)\//.test(u.t);
    return false;
  }
  function cssUrlOk(/** @type {string} */ u) { var s = urlScheme(u.replace(/^\s*["']?|["']?\s*$/g, "")).scheme; return !s || /^(https?|data|blob)$/.test(s); }
  // CSS that could run code or pull in other sheets: expression(),
  // script URLs, behaviors and bindings, @import. Escapes and comments are
  // undone before the check; what can't be fixed in place is dropped whole.
  function cssDecoded(/** @type {string} */ css) {
    return String(css).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\\([0-9a-f]{1,6})\s?/gi, function (a, h) { var n = parseInt(h, 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; }).replace(/\\([\s\S])/g, "$1");
  }
  function cssBad(/** @type {string} */ css) {
    var d = cssDecoded(css), bad = false;
    if (/expression\s*\(|@import|behavior\s*:|-moz-binding|<\/style|(java|vb|live)script\s*:/i.test(d)) return true;
    d.replace(/url\s*\(([^)]*)\)/gi, function (a, u) { if (!cssUrlOk(u)) bad = true; return a; });
    return bad;
  }
  function cleanCss(/** @type {string} */ css) {
    css = String(css);
    if (!cssBad(css)) return css;
    var out = css.replace(/@import[^;]*;?/gi, "").replace(/expression\s*\(/gi, "(").replace(/(behavior|-moz-binding)\s*:/gi, "x-$1:")
      .replace(/url\s*\(([^)]*)\)/gi, function (a, u) { return cssUrlOk(u) ? a : "none"; });
    return cssBad(out) ? "" : out;
  }
  function cleanAttr(/** @type {Element} */ el, /** @type {string} */ tag, /** @type {Attr} */ a) {
    var name = a.name.toLowerCase(), v = a.value;
    if (/^on/.test(name)) return false;
    if (/^data-[a-z0-9_.\-]+$/.test(name) || /^aria-[a-z]+$/.test(name)) return true;
    if (SAFE_ATTRS.indexOf(name) < 0) return false;
    if (URL_ATTRS[name]) return (name !== "href" || tag === "a") && safeUrl(v, name);
    if (name === "style") { var c = cleanCss(v); if (c !== v) { if (c) el.setAttribute("style", c); return !!c; } return true; }
    if (name === "target") return /^_(blank|self)$/i.test(v);
    return true;
  }
  function scrub(/** @type {Node} */ node) {
    var kids = Array.prototype.slice.call(node.childNodes);
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.nodeType === 3) continue;
      if (k.nodeType !== 1) { node.removeChild(k); continue; }
      var tag = k.localName;
      if (k.namespaceURI !== "http://www.w3.org/1999/xhtml" || DROP_TAGS.indexOf(tag) >= 0 || (tag === "input" && (k.getAttribute("type") || "text").toLowerCase() !== "text")) { node.removeChild(k); continue; }
      if (SAFE_TAGS.indexOf(tag) < 0) {
        // unknown or unsafe wrapper (form, custom elements, o:p, ...): keep what's inside
        scrub(k);
        while (k.firstChild) node.insertBefore(k.firstChild, k);
        node.removeChild(k);
        continue;
      }
      Array.prototype.slice.call(k.attributes).forEach(function (a) { if (!cleanAttr(k, tag, a)) k.removeAttribute(a.name); });
      if (tag === "button") k.setAttribute("type", "button");
      if (tag === "a" && k.hasAttribute("target")) k.setAttribute("rel", "noopener noreferrer");
      if (tag === "style") {
        var css = cleanCss(k.textContent);
        while (k.firstChild) k.removeChild(k.firstChild);
        if (css) k.appendChild(k.ownerDocument.createTextNode(css));
        continue;
      }
      scrub(k);
    }
  }
  var tplDoc = /** @type {any} */ (null);
  function sanitize(/** @type {string} */ html) {
    html = String(html == null ? "" : html);
    if (html.indexOf("<") < 0) return html;
    var doc = G.document;
    if (!doc || !doc.createElement) return esc(stripHtml(html));
    // an inert document: nothing in it loads or runs while it's cleaned
    if (!tplDoc) tplDoc = doc.implementation.createHTMLDocument("");
    var t = tplDoc.createElement("template");
    t.innerHTML = html;
    scrub(t.content);
    return t.innerHTML;
  }
  // keep: the user lets note types run their scripts and handlers, as Anki does
  function clean(/** @type {string} */ html, /** @type {any} */ keep) {
    if (keep) return String(html);
    return sanitize(html);
  }
  // A note type's CSS goes inside a <style>: it must never be able to close it.
  function safeCss(/** @type {string} */ css) { return String(css || "").replace(/<\/?(style|script)\b/gi, "").replace(/<!--|-->/g, ""); }
  // A note type's CSS sits in the card layer, above the app's sheets as in
  // Anki (its fonts and sizes apply); the theme keeps card colours readable
  // with !important rules in the app layer. @import must stay at the top level.
  function cardCss(/** @type {string} */ css) {
    /** @type {string[]} */ var imports = [], body = safeCss(cleanCss(css || "")).replace(/@import\s[^;]*;/gi, function (m) { imports.push(m); return ""; });
    return imports.join("\n") + "\n@layer oni, app, card, ui;\n@layer card {\n" + BASE_CSS + body + "\n}";
  }
  // A note's id across Anki: Anki's own when known, else one made from the
  // app's id. Here (not only in apkg.js) so sync's worker has it too.
  var GUID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~";
  function guid(/** @type {{id: number, guid?: string, [extra: string]: any}} */ n) {
    if (n.guid) return n.guid;
    var x = BigInt(Math.floor(n.id)), s = "";
    do { s = GUID_CHARS[Number(x % 91n)] + s; x /= 91n; } while (x > 0n);
    return "osr" + s;
  }
  // HTML as text only: what's read aloud or shown in a list
  function textOnly(/** @type {any} */ h) { return String(h).replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ""); }
  P.tmplFor = function (c, note) { var m = this.d.models[(note || this.note[c.nid]).mid]; return m.cloze ? m.tmpls[0] : (m.tmpls[c.ord] || m.tmpls[0]); };
  // opts.typed: what was typed into a {{type:}} box on the front.
  P.renderCard = function (c, opts) {
    opts = opts || {};
    var note = opts.note || this.note[c.nid], m = this.d.models[note.mid], t = this.tmplFor(c, note);
    var deck = (this.deck[c.odid || c.did || 0] || {}).name || "", base = { deck: deck, flag: c.flags, ord: c.ord };
    var q = render(m, t.q, note, c.ord, Object.assign({ answer: false }, base));
    var a = render(m, t.a, note, c.ord, Object.assign({ answer: true, front: q, typed: opts.typed }, base));
    var css = "<style>" + cardCss(m.css || "") + "</style>";
    var plain = function (/** @type {any} */ h) { return stripHtml(textOnly(h).replace(/<details class="sc-steps"[\s\S]*?<\/details>/g, "")).replace(/\[\/?anki:tts[^\]]*\]/g, "").trim(); };
    // The answer's own text: after <hr id=answer> when the template has one
    // (a {{type:}} front renders differently on the back, so the front can't
    // simply be cut out), else the back without the front.
    var hr = /<hr[^>]*\bid\s*=\s*["']?answer\b[^>]*>/i.exec(a);
    var qt = plain(q), at = plain(hr ? a.slice(hr.index + hr[0].length) : a.replace(q, ""));
    q = steps(q, false); a = steps(a, true);
    // cleaned when read: lists and sorting only want the text
    var out = { qText: qt, aText: at }, memo = /** @type {Record<string, any>} */ ({});
    [["q", q], ["a", a]].forEach(function (p) {
      Object.defineProperty(out, p[0], { enumerable: true, configurable: true, get: function () { return p[0] in memo ? memo[p[0]] : (memo[p[0]] = css + clean(p[1], opts.scripts)); } });
    });
    return out;
  };

  // The answer side with each field in a span Onigiri's inline editor can edit.
  P.renderCardEditable = function (c, opts) {
    opts = opts || {};
    var note = this.note[c.nid], m = this.d.models[note.mid], t = this.tmplFor(c);
    var deck = (this.deck[c.odid || c.did || 0] || {}).name || "", base = { deck: deck, flag: c.flags, ord: c.ord };
    var q = m.cloze ? render(m, t.q, note, c.ord, Object.assign({ answer: false }, base)) : render(m, t.q, note, c.ord, Object.assign({ answer: false, wrap: true }, base));
    var a = render(m, t.a, note, c.ord, Object.assign({ answer: true, front: q, wrap: !m.cloze, typed: opts.typed }, base));
    if (m.cloze && !m.io) a = a.replace(/(<br>\s*)([\s\S]*)$/, function (all, br, rest) { return br + (rest.trim() ? rest : ""); });
    return "<style>" + cardCss(m.css || "") + "</style>" + clean(steps(a, true), opts.scripts);
  };

  // ------------------------------------------------------------ counting
  function tally(/** @type {any} */ out, /** @type {OSRReview} */ r, /** @type {OSRCard} */ c) {
    out.n++; out.ms += r.time || 0; out.byEase[r.ease]++;
    if (!c) return;
    out.byDeck[c.did] = (out.byDeck[c.did] || 0) + 1;
    if (r.type === 0 && !r.notFirst) out.newDone[c.did] = (out.newDone[c.did] || 0) + 1;
    if (r.type === 1) out.revDone[c.did] = (out.revDone[c.did] || 0) + 1;
  }
  // Rolling 30-day comparison and forecast. Drilldowns combine buckets,
  // so changing a deck path never scans the review history again.
  function countCard(/** @type {any} */ out, /** @type {OSRCard} */ c, /** @type {number} */ sign) {
    var did = c.odid || c.did, decks = out.decks;
    var b = decks[did] || (decks[did] = { cards: 0, due7: 0, cur: [0,0], prev: [0,0] });
    b.cards += sign;
    if (out.hidden[did]) return;
    if (c.queue === 2 || c.queue === 3) {
      var n = c.due - out.day;
      if (n < 7) b.due7 += sign;
      if (n < 0) out.overdue += sign;
      if (n < 14) out.fut[Math.max(n, 0)] += sign;
    } else if (c.queue === 1) out.fut[0] += sign;
  }
  function countReview(/** @type {any} */ out, /** @type {OSRReview} */ r, /** @type {OSRCard} */ c) {
    var k = out.day - dayKey(r.id); if (k < 0 || k >= 60) return;
    var ms = Math.min(r.time || 0, 60000);
    if (k < 7) { out.week.n++; out.week.ms += ms; }
    if (k < 30) { out.msN++; out.msSum += ms; }
    if (r.type !== 1 && r.type !== 3) return;
    var key = k < 30 ? "cur" : "prev", ok = r.ease > 1 ? 1 : 0;
    out.all[key][0]++; out.all[key][1] += ok;
    var deck = c && out.decks[c.odid || c.did];
    if (deck) { deck[key][0]++; deck[key][1] += ok; }
  }
  function summary(/** @type {{cards: OSRCard[], log: OSRReview[], [extra: string]: any}} */ input) {
    C.rollover = input.roll;
    var out = { day: input.day, gen: input.gen, roll: input.roll, hidden: input.hidden, decks: {},
      all: { cur: [0,0], prev: [0,0] }, week: { n: 0, ms: 0 }, msN: 0, msSum: 0, fut: Array(14).fill(0), overdue: 0 };
    var cards = /** @type {Record<string, any>} */ ({});
    input.cards.forEach(function (/** @type {OSRCard} */ c) { cards[c.id] = c; countCard(out, c, 1); });
    input.log.forEach(function (/** @type {OSRReview} */ r) { countReview(out, r, cards[r.cid]); });
    return out;
  }
  P.summaryInput = function () {
    var day = today(), log = this.d.revlog, i = log.length;
    while (i && dayKey(log[i-1].id) > day - 60) i--;
    return { cards: this.d.cards, log: log.slice(i), day: day, gen: this.gen, roll: C.rollover, hidden: this.hiddenDeckIds() };
  };
  P.summaryCached = function () {
    var x = this._summary;
    return x && x.day === today() && x.gen === this.gen && x.roll === C.rollover ? x : null;
  };
  P.revToday = function () {
    var t = today(), cache = this._today, list = this.d.revlog;
    if (cache && cache.gen === this.gen && cache.day === t && cache.roll === C.rollover && cache.n === list.length) return cache.out;
    var out = { newDone: {}, revDone: {}, byDeck: {}, n: 0, ms: 0, byEase: [0, 0, 0, 0, 0] };
    for (var i = list.length - 1; i >= 0; i--) {
      var r = list[i], day = dayKey(r.id);
      if (day < t) break;
      if (day === t) tally(out, r, this.card[r.cid]);
    }
    this._today = { gen: this.gen, day: t, roll: C.rollover, n: list.length, out: out };
    return out;
  };
  // Remaining limit for each deck when studying `root` (Anki v3: limits of
  // the selected deck and of each deck on the way down all apply).
  P.limits = function (root) {
    var self = this, done = this.revToday(), out = /** @type {Record<string, any>} */ ({});
    var ids = this.subtreeIds(root);
    function doneIn(/** @type {OSRDid} */ did, /** @type {string} */ kind) {
      var sub = self.subtreeIds(did), n = 0;
      for (var k in sub) n += (kind === "new" ? done.newDone : done.revDone)[k] || 0;
      return n;
    }
    var cache = /** @type {Record<string, any>} */ ({});
    function own(/** @type {OSRDid} */ did, /** @type {string} */ kind) {
      var key = did + kind; if (key in cache) return cache[key];
      var cf = self.confFor(did), dk = self.deck[did];
      var lim = kind === "new" ? (dk && dk.newToday != null && dk.newTodayDay === today() ? dk.newToday : cf.newPerDay)
        : (dk && dk.revToday != null && dk.revTodayDay === today() ? dk.revToday : cf.revPerDay);
      return (cache[key] = Math.max(0, lim - doneIn(did, kind)));
    }
    var fromTop = this.confFor(root).limitsFromTop;
    Object.keys(ids).forEach(function (did) {
      var dk = self.deck[did], path = dk.name.split("::"), rootDepth = fromTop ? 1 : self.deck[root].name.split("::").length;
      if (dk.dyn) { out[did] = { new: Infinity, rev: Infinity }; return; }
      var nl = Infinity, rl = Infinity;
      for (var i = rootDepth; i <= path.length; i++) {
        var anc = self.deckByName[path.slice(0, i).join("::").toLowerCase()];
        if (!anc) continue;
        nl = Math.min(nl, own(anc.id, "new")); rl = Math.min(rl, own(anc.id, "rev"));
      }
      out[did] = { new: nl, rev: rl };
    });
    return out;
  };
  // The queue a card goes back to when unburied or unsuspended. A learning card
  // due later today keeps a timestamp (queue 1); one due on a later day keeps a
  // day number (queue 3), and must not be read as seconds.
  function restoreQueue(/** @type {OSRCard} */ c) { return c.type === 1 || c.type === 3 ? (c.due > 1e9 ? 1 : 3) : c.type; }
  function isBuried(/** @type {OSRCard} */ c, /** @type {number} */ t) { return (c.queue === -2 || c.queue === -3) && c.buriedDay === t; }
  P.unburyOld = function () {
    var t = today();
    this.d.cards.forEach(function (c) {
      if ((c.queue === -2 || c.queue === -3) && c.buriedDay !== t) { c.queue = restoreQueue(c); c.dirty = 1; }
    });
  };
  // Build the study queue for a deck (root) — the order Anki's v3 scheduler
  // would show, following the preset's display order: due learning first,
  // then reviews and new cards gathered, sorted and mixed as set.
  // Answering a card patches the queue instead of rebuilding it (as Anki's v3
  // queue does): the card and the siblings it buried leave, and a card back in
  // learning rejoins by due time. A full build replaces the patched queue when
  // the page is next idle, and after a minute at most (new learning cards
  // entering the 20-minute window; new cards mixed in afresh).
  P.queue = function (root) {
    var now = nowS(), last = this._agenda;
    if (last && last.root === root && last.roll === C.rollover && last.gen === this.gen && last.day === today()) {
      if (last.at === now) return last.value;
      if (last.patched && now - last.built < 60) return (last.value = splitLearn(last.value, now), last.at = now, last.value);
    }
    var value = this.buildQueue(root);
    this._agenda = { root: root, at: now, built: now, day: today(), gen: this.gen, roll: C.rollover, value: value };
    return value;
  };
  function splitLearn(/** @type {any} */ v, /** @type {number} */ now) {
    /** @type {any[]} */ var nowL = [], /** @type {any[]} */ later = [];
    v.learn.forEach(function (/** @type {OSRCard} */ c) { (c.due <= now ? nowL : later).push(c); });
    return { list: nowL.concat(v.mixed).concat(later), counts: v.counts, laterLearn: later, learn: v.learn, mixed: v.mixed };
  }
  P._patchQueue = function (ag, c, before, buried) {
    var v = ag && ag.value, now = nowS();
    if (!v || !v.mixed || v.list.indexOf(c) < 0) return;
    var gone = /** @type {Record<string, any>} */ ({}), n = { new: v.counts.new, learn: v.counts.learn, review: v.counts.review };
    [before].concat(buried).forEach(function (b) {
      if (!v.list.some(function (/** @type {any} */ x) { return x.id === b.id; })) return;
      gone[b.id] = 1;
      if (b.queue === 0) n.new--; else if (b.queue === 2) n.review--; else n.learn--;
    });
    function keep(/** @type {any} */ x) { return !gone[x.id]; }
    var learn = v.learn.filter(keep), mixed = v.mixed.filter(keep);
    if (c.queue === 1 && c.due <= now + 20 * 60) {
      var i = 0; while (i < learn.length && learn[i].due <= c.due) i++;
      learn.splice(i, 0, c); n.learn++;
    }
    this._agenda = { root: ag.root, at: now, built: ag.built, day: ag.day, gen: this.gen, roll: ag.roll, patched: true,
      value: splitLearn({ learn: learn, mixed: mixed, counts: n }, now) };
    var self = this;
    function rebuild() { var a = self._agenda; if (a && a.patched && a.gen === self.gen) { self._agenda = null; self.queue(a.root); } }
    if (G.requestIdleCallback) G.requestIdleCallback(rebuild, { timeout: 10000 });
    else if (typeof setTimeout === "function") setTimeout(rebuild, 1500);
  };
  P.buildQueue = function (root) {
    var rd = this.deck[root];
    if (rd && rd.dyn) return this.dynQueue(root);
    var self = this, t = today(), now = nowS(), cf = this.confFor(root), lim = this.limits(root), ids = this.subtreeIds(root);
    var hid = this.hiddenDeckIds();
    if (!hid[root]) Object.keys(hid).forEach(function (k) { delete ids[k]; });
    /** @type {OSRCard[]} */ var learn = [], /** @type {OSRCard[]} */ dayLearn = [], /** @type {OSRCard[]} */ rev = [], /** @type {OSRCard[]} */ neu = [];
    var cut = now + 20 * 60;
    var deckOrder = cf.newGather === "deck" || cf.newGather === "deckRandom";
    var buckets = new Map();
    this.d.cards.forEach(function (c) {
      if (!ids[c.did] || c.queue < 0 || isBuried(c, t)) return;
      var dk = self.deck[c.did]; if (!dk || dk.dyn) return;
      if (c.queue === 1) { if (c.due <= cut) learn.push(c); }
      else if (c.queue === 3) { if (c.due <= t) dayLearn.push(c); }
      else if (c.queue === 2) { if (c.due <= t) rev.push(c); }
      else if (c.queue === 0) {
        if (!deckOrder) neu.push(c);
        else {
          var bucket = buckets.get(c.did);
          if (!bucket) buckets.set(c.did, bucket = []);
          bucket.push(c);
        }
      }
    });
    learn.sort(function (a, b) { return a.due - b.due; });
    // sort keys are worked out once per card, not on every comparison
    var Hc = new Map();
    function H(/** @type {OSRCard} */ c) { var v = Hc.get(c); if (v === undefined) Hc.set(c, v = hash(c.id, t)); return v; }
    function dn(/** @type {OSRCard} */ c) { return self.deck[c.did].name; }
    var Rc = /** @type {Record<string, any>} */ ({});
    function R(/** @type {OSRCard} */ c) { if (!(c.id in Rc)) Rc[c.id] = c.s ? fsrs(self.cconf(c).w).R(elapsedDays(c), c.s) : 0; return Rc[c.id]; }
    var RS = /** @type {Record<string, (a: OSRCard, b: OSRCard) => number>} */ ({
      day: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.due - b.due || H(a) - H(b); },
      dayDeck: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.due - b.due || dn(a).localeCompare(dn(b)) || H(a) - H(b); },
      deckDay: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return dn(a).localeCompare(dn(b)) || a.due - b.due || H(a) - H(b); },
      ivlAsc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.ivl - b.ivl || H(a) - H(b); },
      ivlDesc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return b.ivl - a.ivl || H(a) - H(b); },
      easeAsc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (b.d || 5) - (a.d || 5) || H(a) - H(b); },
      easeDesc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (a.d || 5) - (b.d || 5) || H(a) - H(b); },
      rAsc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return R(a) - R(b) || H(a) - H(b); },
      rDesc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return R(b) - R(a) || H(a) - H(b); },
      overdue: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return R(a) - R(b) || H(a) - H(b); },
      random: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return H(a) - H(b); },
      added: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.nid - b.nid || a.ord - b.ord; },
      addedDesc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return b.nid - a.nid || a.ord - b.ord; }
    });
    var rsBase = RS[cf.reviewSort] || RS.day;
    var hasPri = !!(self.d.settings && ((self.d.settings.deckPriorities && Object.keys(self.d.settings.deckPriorities).length) || (self.d.settings.cardPriorities && Object.keys(self.d.settings.cardPriorities).length)));
    function priOf(/** @type {OSRCard} */ c) {
      var dp = (self.d.settings && self.d.settings.deckPriorities && self.d.settings.deckPriorities[c.odid || c.did]) || 3;
      var cp = c.priority != null ? c.priority : ((self.d.settings && self.d.settings.cardPriorities && self.d.settings.cardPriorities[c.id]) || 3);
      return dp + cp;
    }
    var rs = hasPri ? function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return priOf(a) - priOf(b) || rsBase(a, b); } : rsBase;
    var revAll;
    if (cf.interdayMix === "after") revAll = rev.sort(rs).concat(dayLearn.sort(RS.day));
    else if (cf.interdayMix === "before") revAll = dayLearn.sort(RS.day).concat(rev.sort(rs));
    else revAll = dayLearn.concat(rev).sort(rs);
    var used = /** @type {Record<string, any>} */ ({}), /** @type {any[]} */ revOut = [], rootDepth = cf.limitsFromTop ? 1 : this.deck[root].name.split("::").length;
    var paths = /** @type {Record<string, any>} */ ({});
    function ancestors(/** @type {OSRCard} */ c) {
      if (paths[c.did]) return paths[c.did];
      var path = self.deck[c.did].name.split("::"), out = [];
      for (var i = rootDepth; i <= path.length; i++) { var anc = self.deckByName[path.slice(0, i).join("::").toLowerCase()]; if (anc && lim[anc.id]) out.push(anc); }
      return paths[c.did] = out;
    }
    function take(/** @type {OSRCard[]} */ list, /** @type {string} */ kind, /** @type {OSRCard[]} */ out) {
      cards: for (var j = 0; j < list.length && out.length < lim[root][kind]; j++) {
        var c = list[j];
        var anc = ancestors(c);
        for (var i = 0; i < anc.length; i++) {
          var a = anc[i];
          if ((used[a.id + kind] || 0) >= lim[a.id][kind]) continue cards;
          // new cards also count against the review limit unless the preset says not to
          if (kind === "new" && !cf.newIgnoreRevLimit && (used[a.id + "rev"] || 0) + (used[a.id + "new"] || 0) >= lim[a.id].rev) continue cards;
        }
        anc.forEach(function (/** @type {OSRDeck} */ a) { used[a.id + kind] = (used[a.id + kind] || 0) + 1; });
        out.push(c);
      }
    }
    take(revAll, "rev", revOut);
    var G = /** @type {Record<string, (a: OSRCard, b: OSRCard) => number>} */ ({
      deck: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return dn(a).localeCompare(dn(b)) || a.due - b.due || a.ord - b.ord; },
      deckRandom: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return dn(a).localeCompare(dn(b)) || hash(a.nid, t) - hash(b.nid, t) || a.ord - b.ord; },
      posAsc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.due - b.due || a.ord - b.ord; },
      posDesc: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return b.due - a.due || a.ord - b.ord; },
      randomNotes: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return hash(a.nid, t) - hash(b.nid, t) || a.ord - b.ord; },
      randomCards: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return H(a) - H(b); }
    });
    // Visit deck buckets in display order. Once the parent quota is full,
    // later decks cannot contribute, so don't sort their cards.
    /** @type {any[]} */ var newOut = [];
    if (deckOrder) {
      var groups = new Map();
      buckets.forEach(function (cards, id) {
        var name = self.deck[id].name.normalize();
        if (!groups.has(name)) groups.set(name, cards);
        else cards.forEach(function (/** @type {OSRCard} */ card) { groups.get(name).push(card); });
      });
      var names = Array.from(groups.keys()).sort(function (a, b) { return a.localeCompare(b); });
      var compare = cf.newGather === "deck" ? G.posAsc : G.randomNotes;
      for (var index = 0; index < names.length && newOut.length < lim[root].new; index++) {
        take(groups.get(names[index]).sort(compare), "new", newOut);
      }
    } else take(neu.sort(G[cf.newGather] || G.deck), "new", newOut);
    var gi = /** @type {Record<string, any>} */ ({}); newOut.forEach(function (c, i) { gi[c.id] = i; });
    var NS = /** @type {Record<string, (a: OSRCard, b: OSRCard) => number>} */ ({
      template: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.ord - b.ord || gi[a.id] - gi[b.id]; },
      templateRandom: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.ord - b.ord || H(a) - H(b); },
      noteRandomTemplate: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return hash(a.nid, t) - hash(b.nid, t) || a.ord - b.ord; },
      random: function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return H(a) - H(b); }
    });
    if (NS[cf.newSort]) newOut.sort(NS[cf.newSort]);
    var nowLearn = learn.filter(function (c) { return c.due <= now; });
    var laterLearn = learn.filter(function (c) { return c.due > now; });
    var mixed;
    if (cf.newMix === "after") mixed = revOut.concat(newOut);
    else if (cf.newMix === "before") mixed = newOut.concat(revOut);
    else {
      mixed = [];
      var step = newOut.length ? Math.max(1, Math.floor((revOut.length + newOut.length) / newOut.length)) : 0, ri = 0, ni = 0;
      while (ri < revOut.length || ni < newOut.length) {
        if (ni < newOut.length && (ri >= revOut.length || (mixed.length + 1) % step === 0)) mixed.push(newOut[ni++]);
        else mixed.push(revOut[ri++]);
      }
    }
    return {
      list: nowLearn.concat(mixed).concat(laterLearn), learn: learn, mixed: mixed,
      counts: { new: newOut.length, learn: learn.length + revOut.filter(function (c) { return c.queue === 3; }).length, review: revOut.filter(function (c) { return c.queue !== 3; }).length },
      laterLearn: laterLearn
    };
  };
  // A filtered deck: no limits, cards in the order the deck was built.
  P.dynQueue = function (did) {
    var now = nowS(), t = today(), /** @type {OSRCard[]} */ learn = [], /** @type {OSRCard[]} */ rest = [];
    this.d.cards.forEach(function (c) {
      if (c.did !== did || c.queue < 0 || isBuried(c, t)) return;
      if (c.previewDue) { if (c.previewDue <= now + 1200) learn.push(c); return; }
      if (c.queue === 1) { if (c.due <= now + 1200) learn.push(c); return; }
      if (c.queue === 3 && c.due > t) return;
      rest.push(c);
    });
    function due(/** @type {OSRCard} */ c) { return c.previewDue || c.due; }
    learn.sort(function (a, b) { return due(a) - due(b); });
    rest.sort(function (a, b) { return (a.dynPos || 0) - (b.dynPos || 0); });
    var nowL = learn.filter(function (c) { return due(c) <= now; }), later = learn.filter(function (c) { return due(c) > now; });
    return { list: nowL.concat(rest).concat(later), laterLearn: later,
      counts: { new: rest.filter(function (c) { return c.type === 0; }).length, learn: learn.length + rest.filter(function (c) { return c.queue === 3; }).length,
        review: rest.filter(function (c) { return c.type !== 0 && c.queue !== 3; }).length } };
  };
  P.counts = function (root) { return this.queue(root).counts; };
  // Due counts for every deck at once, limits applied bottom-up (as the
  // deck list shows them).
  P.treeCounts = function () {
    var self = this, t = today(), end = dayEndS(), raw = /** @type {Record<string, any>} */ ({}), done = this.revToday();
    var cached = this._tree, now = nowS();
    if (cached && cached.gen === this.gen && cached.end === end && cached.day === t &&
        cached.roll === C.rollover && now >= cached.at && now < cached.until) return cached.out;
    var until = Infinity;
    this.d.decks.forEach(function (/** @type {OSRDeck} */ dk) { raw[dk.id] = { new: 0, learn: 0, review: 0, doneNew: done.newDone[dk.id] || 0, doneRev: done.revDone[dk.id] || 0 }; });
    this.d.cards.forEach(function (/** @type {OSRCard} */ c) {
      // A filtered deck counts a learning card when it enters the 20-minute window.
      var due = c.previewDue || (c.queue === 1 && c.due);
      if (due && due > now + 1200 && self.deck[c.did] && self.deck[c.did].dyn) until = Math.min(until, due - 1200);
      var r = raw[c.did]; if (!r || c.queue < 0 || isBuried(c, t) || c.odid) return;
      if (c.queue === 0) r.new++;
      else if (c.queue === 1) { if (c.due < end) r.learn++; }
      else if ((c.queue === 2 || c.queue === 3) && c.due <= t) { if (c.queue === 3) r.learn++; else r.review++; }
    });
    var sorted = this.decksSorted(), out = /** @type {Record<string, any>} */ ({}), hid = this.hiddenDeckIds();
    for (var i = sorted.length - 1; i >= 0; i--) {
      var dk = sorted[i], r = raw[dk.id], kids = this.children(dk.id, false).filter(function (k) { return !k.dyn && (!hid[k.id] || hid[dk.id]); });
      if (dk.dyn) { var dq = this.dynQueue(dk.id).counts; out[dk.id] = { new: dq.new, learn: dq.learn, review: dq.review, doneNew: 0, doneRev: 0 }; continue; }
      var n = r.new, l = r.learn, v = r.review, dn = r.doneNew, dr = r.doneRev;
      kids.forEach(function (k) { var o = out[k.id]; if (!o) return; n += o.new; l += o.learn; v += o.review; dn += o.doneNew; dr += o.doneRev; });
      var cf = this.confFor(dk.id);
      var nl = dk.newToday != null && dk.newTodayDay === t ? dk.newToday : cf.newPerDay;
      var rl = dk.revToday != null && dk.revTodayDay === t ? dk.revToday : cf.revPerDay;
      out[dk.id] = { new: Math.min(n, Math.max(0, nl - dn)), learn: l, review: Math.min(v, Math.max(0, rl - dr)), doneNew: dn, doneRev: dr };
    }
    this._tree = { gen: this.gen, day: t, end: end, roll: C.rollover, at: now, until: until, out: out };
    return out;
  };
  P.nextCard = function (root) {
    var q = this.queue(root), now = nowS();
    for (var i = 0; i < q.list.length; i++) {
      var c = q.list[i];
      if ((c.previewDue || (c.queue === 1 ? c.due : 0)) > now) {
        // learn-ahead: only when nothing else is waiting
        if (i === 0) return { card: c, counts: q.counts };
        continue;
      }
      return { card: c, counts: q.counts };
    }
    return { card: null, counts: q.counts };
  };

  // ------------------------------------------------------------ answering
  function elapsedDays(/** @type {OSRCard} */ c) {
    if (!c.lastReview) return 0;
    return Math.max(0, today() - dayKey(c.lastReview * 1000));
  }
  function fmtIvl(/** @type {number} */ secs) {
    if (secs < 60) return "<1m";
    if (secs < 3600) return Math.round(secs / 60) + "m";
    if (secs < DAY) return Math.round(secs / 3600) + "h";
    var d = secs / DAY;
    if (d < 30) return Math.round(d) + "d";
    if (d < 365) return (Math.round(d / 30 * 10) / 10).toString().replace(/\.0$/, "") + "mo";
    return (Math.round(d / 365 * 10) / 10).toString().replace(/\.0$/, "") + "y";
  }
  // Every possible next state for a card, as Anki's describe_next_states.
  // opts.ivlScale (0-1): shorten Good/Easy day intervals, e.g. when the tutor found only rote recall.
  P.nextStates = function (c, opts) {
    var dk = this.deck[c.did];
    if (dk && dk.dyn && dk.resched === false) {
      var pv = /** @type {Record<string, any>} */ ({}), secs = [0, dk.previewAgain == null ? 60 : dk.previewAgain, dk.previewHard == null ? 600 : dk.previewHard, dk.previewGood || 0, 0];
      for (var p = 1; p <= 4; p++) pv[p] = { preview: true, secs: secs[p], label: secs[p] ? fmtIvl(secs[p]) : "End" };
      return pv;
    }
    var self = this, cf = this.cconf(c), F = fsrs(cf.w), now = nowS(), t = today();
    var el = elapsedDays(c), out = /** @type {Record<string, any>} */ ({});
    var steps = (c.type === 3 || c.type === 2) ? cf.relearnSteps : cf.learnSteps;
    var max = cf.maxIvl || 36500, seed = (c.id % 100000) * 31 + c.reps;
    var plan = G.OSR && G.OSR.studyLab && G.OSR.studyLab.plan(this,c);
    // No positive day interval fits once the last pre-exam day arrives.
    var deadline = plan && plan.days > 1 ? plan.days - 1 : max;
    var memNow = c.s ? { s: c.s, d: c.d || 5 } : null;
    function mem(/** @type {number} */ g) { return memNow ? F.next(memNow, g, el) : F.init(g); }
    // Interval in days before rounding, and the day picked for it (Anki's fuzz).
    function raw(/** @type {OSRMemory} */ m) { return F.days(m.s, plan ? plan.target : cf.retention); }
    function days(/** @type {number} */ iv, /** @type {OSRMemory} */ m) { return { type: 2, queue: 2, due: t + iv, ivl: iv, left: 0, s: m.s, d: m.d, secs: iv * DAY }; }
    function whole(/** @type {OSRMemory} */ m) { return F.ivl(m.s, plan ? plan.target : cf.retention, max); }
    // With no steps set, FSRS picks the delay, which can be under a day.
    function short(/** @type {number} */ type, /** @type {OSRMemory} */ m) { return raw(m) < 0.5 ? stepState(type, 0, m, Math.floor(raw(m) * DAY)) : null; }
    // A learning card leaves its steps; Easy is always later than Good.
    function grad(/** @type {OSRMemory} */ m, /** @type {number} */ g) {
      function pick(/** @type {number} */ x, /** @type {number} */ min) { return self.pickIvl(Math.max(1, Math.round(x)), min, max, seed, cf); }
      return days(pick(raw(m), g === 4 ? self.pickIvl(raw(mem(3)), 1, max, seed, cf) + 1 : 1), m);
    }
    function stepState(/** @type {number} */ type, /** @type {number} */ idx, /** @type {OSRMemory} */ m, /** @type {number} */ delaySecs) {
      var due = now + delaySecs, st = { type: type, ivl: c.ivl, left: idx, s: m.s, d: m.d, secs: delaySecs, queue: 1, due: due };
      if (delaySecs >= DAY) { st.queue = 3; st.due = dayKey(due * 1000); }
      return st;
    }
    for (var g = 1; g <= 4; g++) {
      var m = mem(g), st;
      if (c.type === 0 || c.type === 1 || c.type === 3) {
        var learning = c.type !== 3, S = learning ? cf.learnSteps : cf.relearnSteps;
        // steps may have been shortened since the card was last seen
        var idx = c.type === 0 ? 0 : Math.max(0, Math.min(c.left || 0, S.length - 1));
        var kind = learning ? 1 : 3;
        if (!S.length) st = (g < 4 && short(kind, m)) || (g === 1 && !learning ? days(whole(m), m) : grad(m, g));
        else if (g === 1) st = stepState(kind, 0, m, S[0] * 60);
        else if (g === 2) {
          var hs = idx === 0 ? (S.length > 1 ? (S[0] + S[1]) / 2 : Math.min(S[0] * 1.5, S[0] + 1440)) : S[idx];
          if (hs > 1440) hs = Math.round(hs / 1440) * 1440;
          st = stepState(kind, idx, m, Math.round(hs * 60));
        } else if (g === 3) {
          if (idx + 1 < S.length) st = stepState(kind, idx + 1, m, S[idx + 1] * 60);
          else st = grad(m, g);
        } else st = grad(m, g);
      } else {
        // review card
        if (g === 1) {
          if (cf.relearnSteps.length) st = stepState(3, 0, m, cf.relearnSteps[0] * 60);
          else st = short(3, m) || days(whole(m), m);
          /** @type {any} */ (st).lapse = 1;
        } else {
          // an interval no shorter than the last one stays that way, and Hard < Good < Easy
          var iv = raw(m), least = Math.round(iv) > c.ivl ? c.ivl + 1 : fuzzRange(iv, 1, max)[1] >= c.ivl ? c.ivl : 1;
          st = days(self.pickIvl(iv, g > 2 ? Math.max(least, out[g - 1].ivl + 1) : least, max, seed, cf), m);
        }
      }
      out[g] = st;
    }
    // Apply after fuzz, load balancing and grade ordering. Never change FSRS memory.
    var scale = opts && opts.ivlScale;
    if (scale > 0 && scale < 1) for (g = 3; g <= 4; g++) {
      var sc = out[g];
      if (sc.queue !== 2) continue;
      var floor = out[2].queue === 2 ? out[2].ivl : 1;
      var iv2 = Math.max(1, floor, Math.round(sc.ivl * scale));
      if (g === 4 && out[3].queue === 2) iv2 = Math.max(iv2, out[3].ivl + 1);
      if (iv2 < sc.ivl) { sc.ivl = iv2; sc.due = t + iv2; sc.secs = iv2 * DAY; sc.scaled = 1; }
    }
    if (plan && plan.days > 1) for (g = 1; g <= 4; g++) {
      var next = out[g];
      if (next.queue === 2 && next.ivl > deadline) {
        next.ivl = deadline; next.due = t + deadline; next.secs = deadline * DAY;
      }
    }
    for (g = 1; g <= 4; g++) out[g].label = fmtIvl(out[g].secs);
    return out;
  };
  P.answer = function (c, ease, ms, opts) {
    var cf = this.cconf(c), st = this.nextStates(c, opts)[ease], now = nowS();
    var ag = this._agenda && this._agenda.gen === this.gen && this._agenda.day === today() ? this._agenda : null;
    var before = JSON.parse(JSON.stringify(c));
    if (st.preview) {
      if (st.secs > 0) c.previewDue = now + st.secs; else this.returnHome(c);
      c.mod = now; c.dirty = 1;
      this.undo.push({ kind: "answer", before: before, rid: null, buried: [] });
      this.touch(this.note[c.nid]);
      return { revlog: null, leech: false };
    }
    var rtype = c.type === 0 || c.type === 1 ? 0 : c.type === 2 ? 1 : 2;
    var lastIvl = c.type === 2 ? c.ivl : -(c.lastStep || 0);
    var prevReviews = (this.revByCard[c.id] || []).length;
    c.type = st.type; c.queue = st.queue; c.due = st.due; c.ivl = st.queue === 2 ? st.ivl : c.ivl;
    if (st.queue === 2) c.ivl = st.ivl;
    c.left = st.left; c.s = st.s; c.d = st.d; c.reps++; c.lastReview = now; c.lastStep = st.queue !== 2 ? st.secs : 0;
    if (st.lapse) c.lapses++;
    c.mod = now; c.dirty = 1;
    var tagged = false;
    if (st.lapse && cf.leechFails && c.lapses >= cf.leechFails && (c.lapses - cf.leechFails) % Math.max(1, Math.ceil(cf.leechFails / 2)) === 0) {
      var note = this.note[c.nid];
      if (note.tags.indexOf("leech") < 0) { note.tags.push("leech"); this.touch(note); }
      if (cf.leechAction === "suspend") c.queue = -1;
      tagged = true;
    }
    var rid = C.now(); while (this._ridUsed(rid)) rid++;
    var r = /** @type {OSRReview} */ ({ id: rid, cid: c.id, ease: ease, ivl: st.queue === 2 ? st.ivl : -st.secs, lastIvl: lastIvl,
      time: Math.min((cf.maxAnswerSecs || 60) * 1000, Math.max(0, ms || 0)), type: rtype, s: c.s, d: c.d, local: 1,
      after: { type: c.type, queue: c.queue, due: c.due, ivl: c.ivl, left: c.left, reps: c.reps, lapses: c.lapses, s: c.s, d: c.d, lastReview: now } });
    if (rtype === 0 && prevReviews) r.notFirst = 1;
    this.d.revlog.push(r); (this.revByCard[c.id] = this.revByCard[c.id] || []).push(r);
    // bury siblings for the rest of the day
    var self = this, /** @type {any[]} */ buried = [];
    (this.cardsOf[c.nid] || []).forEach(function (sib) {
      if (sib.id === c.id) return;
      if ((sib.queue === 0 && cf.buryNew) || (sib.queue === 2 && cf.buryRev && sib.due <= today()) || (sib.queue === 3 && cf.buryInterday && sib.due <= today())) {
        buried.push(JSON.parse(JSON.stringify(sib)));
        sib.queue = -3; sib.buriedDay = today(); sib.dirty = 1;
      }
    });
    if (c.odid && c.queue === 2) this.returnHome(c);
    this._dbd = null;
    this.undo.push({ kind: "answer", before: before, rid: rid, buried: buried });
    if (this.undo.length > 30) this.undo.shift();
    this.touch(this.note[c.nid]); this.dirty.revlog = true;
    this._patchQueue(ag, c, before, buried);
    var cache = this._today;
    if (cache && cache.gen === this.gen - 1 && cache.n === this.d.revlog.length - 1 &&
        cache.day === dayKey(r.id) && cache.roll === C.rollover && before.did === c.did) {
      tally(cache.out, r, c);
      cache.gen = this.gen; cache.n++;
    }
    var stats = this._summary;
    if (stats && stats.gen === this.gen - 1 && stats.day === today() && stats.roll === C.rollover &&
        (before.odid || before.did) === (c.odid || c.did)) {
      countCard(stats, before, -1); countCard(stats, c, 1);
      buried.forEach(function (sib) { countCard(stats, sib, -1); countCard(stats, self.card[sib.id], 1); });
      countReview(stats, r, c); delete stats.mistakes; stats.gen = this.gen;
    }
    return { revlog: r, leech: tagged };
  };
  P._ridUsed = function (rid) {
    var l = this.d.revlog;
    for (var i = l.length - 1; i >= 0 && i > l.length - 50; i--) if (l[i].id === rid) return true;
    return false;
  };
  P.undoLast = function () {
    var u = this.undo.pop(); if (!u) return null;
    var self = this;
    if (u.kind === "answer") {
      var c = this.card[u.before.id]; if (!c) return null;
      Object.keys(c).forEach(function (k) { delete c[k]; });
      Object.assign(c, u.before); c.dirty = 1;
      this.d.revlog = this.d.revlog.filter(function (r) { return r.id !== u.rid; });
      this.revByCard[c.id] = (this.revByCard[c.id] || []).filter(function (r) { return r.id !== u.rid; });
      u.buried.forEach(function (/** @type {OSRCard} */ b) { var s = self.card[b.id]; if (s) { Object.assign(s, b); s.dirty = 1; } });
      this.touch(this.note[c.nid]); this.dirty.revlog = true;
      return c;
    }
    if (u.kind === "hide") {
      /** @type {any} */ var first = null;
      u.before.forEach(function (/** @type {OSRCard} */ b) {
        var h = self.card[b.id]; if (!h) return;
        h.queue = b.queue; h.mod = b.mod; h.dirty = 1;
        if (b.buriedDay == null) delete h.buriedDay; else h.buriedDay = b.buriedDay;
        self.touch(self.note[h.nid]); first = first || h;
      });
      return first;
    }
    return null;
  };

  P.returnHome = function (c) {
    if (c.odid) { c.did = this.deck[c.odid] ? c.odid : 1; }
    delete c.odid; delete c.previewDue; delete c.dynPos; c.dirty = 1;
  };
  // Review cards due on each day, for load balancing.
  P.dueByDay = function () {
    if (this._dbd) return this._dbd;
    var o = /** @type {Record<string, any>} */ ({}); this.d.cards.forEach(function (/** @type {OSRCard} */ c) { if (c.queue === 2) o[c.due] = (o[c.due] || 0) + 1; });
    return (this._dbd = o);
  };
  // The interval to use from the fuzz range: as Anki's load balancer, days
  // with fewer reviews are likelier, and easy days are avoided.
  P.pickIvl = function (ivl, min, max, seed, cf) {
    var ed = cf.easyDays || [1, 1, 1, 1, 1, 1, 1], plain = ed.every(function (x) { return x >= 1; });
    if (!cf.loadBalance && plain) return fuzz(ivl, min, max, seed);
    var r = fuzzRange(ivl, min, max), t = today(), dbd = this.dueByDay(), ws = [], tot = 0;
    for (var d = r[0]; d <= r[1]; d++) {
      var e = ed[weekday(t + d)], w = cf.loadBalance ? Math.pow(1 / ((dbd[t + d] || 0) + 1), 2.15) : 1;
      w *= e >= 1 ? 1 : e > 0 ? e : 0.0001;
      ws.push(w); tot += w;
    }
    var x = rng(seed)() * tot;
    for (var i = 0; i < ws.length; i++) { x -= ws[i]; if (x <= 0) return r[0] + i; }
    return r[1];
  };

  // ------------------------------------------------------------ card ops
  P.suspend = function (cids, on) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.queue = on ? -1 : restoreQueue(c); c.queueEdited = true; c.mod = nowS(); c.dirty = 1; self.touch(self.note[c.nid]); });
  };
  P.bury = function (cids) {
    var self = this, t = today();
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.queue = -2; c.buriedDay = t; c.dirty = 1; self.touch(self.note[c.nid]); });
  };
  // Hide cards from review: "today" buries them until tomorrow, "always"
  // suspends them (Anki's suspend, so it reaches Anki on sync) until unhidden.
  // Undo (Z) puts them back as they were.
  P.hide = function (cids, mode) {
    var self = this, /** @type {any[]} */ before = [];
    cids.forEach(function (id) { var c = self.card[id]; if (c) before.push({ id: id, queue: c.queue, buriedDay: c.buriedDay, mod: c.mod }); });
    if (!before.length) return 0;
    if (mode === "always") this.suspend(cids, true); else this.bury(cids);
    this.undo.push({ kind: "hide", before: before });
    if (this.undo.length > 50) this.undo.shift();
    return before.length;
  };
  // Back into review: unsuspends and unburies.
  P.unhide = function (cids) {
    var self = this, n = 0;
    cids.forEach(function (id) {
      var c = self.card[id]; if (!c || c.queue >= 0) return;
      c.queue = restoreQueue(c); c.queueEdited = true; delete c.buriedDay; c.mod = nowS(); c.dirty = 1; self.touch(self.note[c.nid]); n++;
    });
    return n;
  };
  P.isHidden = function (c) { return c.queue === -1 || c.queue === -2 || c.queue === -3; };
  P.forget = function (cids) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return;
      Object.assign(c, { type: 0, queue: 0, due: self.d.conf.nextPos++, ivl: 0, left: 0, reps: 0, lapses: 0, s: null, d: null, lastReview: null, mod: nowS(), dirty: 1, forgot: 1 });
      self.touch(self.note[c.nid]); });
  };
  P.setDue = function (cids, days) {
    var self = this, t = today();
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return;
      c.type = 2; c.queue = 2; c.due = t + days; c.ivl = Math.max(1, days); c.mod = nowS(); c.dirty = 1; c.manual = 1; self.touch(self.note[c.nid]); });
    this._dbd = null;
  };
  P.setDeck = function (cids, did) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.did = did; c.mod = nowS(); c.dirty = 1; self.touch(self.note[c.nid]); });
  };
  P.flag = function (cids, n) {
    var self = this;
    cids.forEach(function (id) { var c = self.card[id]; if (!c) return; c.flags = c.flags === n ? 0 : n; c.flagEdited = true; c.mod = nowS(); c.dirty = 1; self.touch(self.note[c.nid]); });
  };

  // Searching (P.search, Anki's whole syntax) is in colx.js.
  // ------------------------------------------------------------ stats
  // Reviews per study day. Kept until the review log, the day counts from
  // Anki or the rollover hour change; callers only read it.
  P.reviewsByDay = function () {
    var log = this.d.revlog, dc = this.d.dayCounts, cache = this._rbd;
    if (!cache || cache.log !== log || cache.roll !== C.rollover || cache.dc !== dc ||
        cache.n > log.length || (cache.n && cache.last !== log[cache.n - 1])) {
      cache = this._rbd = { log: log, dc: dc, roll: C.rollover, n: 0, local: {}, out: Object.assign({}, dc) };
    }
    // Imported totals can overlap the local log. Count only appended entries.
    while (cache.n < log.length) {
      var r = cache.last = log[cache.n++], day = dayKey(r.id);
      cache.local[day] = (cache.local[day] || 0) + 1;
      cache.out[day] = Math.max(dc[day] || 0, cache.local[day]);
    }
    return cache.out;
  };
  P.stateCounts = function (dids) {
    var out = { new: 0, learning: 0, relearning: 0, young: 0, mature: 0, suspended: 0 };
    this.d.cards.forEach(function (c) {
      if (dids && !dids[c.did]) return;
      if (c.queue === -1) { out.suspended++; return; }
      if (c.type === 0) out.new++; else if (c.type === 1) out.learning++; else if (c.type === 3) out.relearning++;
      else if (c.ivl < 21) out.young++; else out.mature++;
    });
    return out;
  };
  P.retrievability = function (c) {
    if (!c.s || c.type === 0) return null;
    return fsrs(this.cconf(c).w).R(elapsedDays(c), c.s);
  };

  // A model's JSON reply, read the forgiving way: code fences and prose around it
  // are dropped, the first balanced {...} (or [...]) is taken, and common slips
  // (smart quotes, trailing commas, // comments) are repaired. null when it can't be read.
  function parseReplyJSON(/** @type {string} */ text) {
    var t = String(text == null ? "" : text).replace(/^\uFEFF/, "").trim();
    var fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(t);
    var tries = [];
    if (fence) tries.push(fence[1].trim());
    tries.push(t);
    for (var i = 0; i < tries.length; i++) {
      var body = balanced(tries[i]);
      if (!body) continue;
      var v = attempt(body);
      if (v !== undefined) return v;
      // curly quotes are usually part of the text, so straighten them only as a last try
      v = attempt(repairJSON(body)) || attempt(repairJSON(body.replace(/[\u201C-\u201F]/g, '"').replace(/[\u2018\u2019]/g, "'")));
      if (v !== undefined) return v;
    }
    return null;
  }
  function attempt(/** @type {string} */ s) { try { var v = JSON.parse(s); return v && typeof v === "object" ? v : undefined; } catch (e) { return undefined; } }
  // The first complete top-level object or array, ignoring braces inside strings.
  function balanced(/** @type {string} */ t) {
    var start = -1, open = "", depth = 0, inStr = false, q = "", esc2 = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      if (start < 0) { if (ch === "{" || ch === "[") { start = i; open = ch; depth = 1; } continue; }
      if (inStr) {
        if (esc2) esc2 = false; else if (ch === "\\") esc2 = true; else if (ch === q) inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; q = ch; }
      else if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") { depth--; if (!depth) return t.slice(start, i + 1); }
    }
    // cut off mid-reply: hand back what there is and let the repair close it
    return start >= 0 ? t.slice(start) : "";
  }
  function repairJSON(/** @type {string} */ s) {
    var out = String(s);
    // drop // and /* */ comments outside strings, and trailing commas
    var res = "", inStr = false, esc2 = false, stack = [];
    for (var i = 0; i < out.length; i++) {
      var ch = out[i];
      if (inStr) {
        if (esc2) esc2 = false;
        else if (ch === "\\") esc2 = true;
        else if (ch === '"') inStr = false;
        else if (ch === "\n") { res += "\\n"; continue; }
        else if (ch === "\r") continue;
        else if (ch === "\t") { res += "\\t"; continue; }
        res += ch; continue;
      }
      if (ch === "/" && out[i + 1] === "/") { while (i < out.length && out[i] !== "\n") i++; continue; }
      if (ch === "/" && out[i + 1] === "*") { var e = out.indexOf("*/", i + 2); i = e < 0 ? out.length : e + 1; continue; }
      if (ch === '"') inStr = true;
      else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
      else if (ch === "}" || ch === "]") stack.pop();
      res += ch;
    }
    if (inStr) res += '"';
    res = res.replace(/,\s*$/, "");
    while (stack.length) res += stack.pop();
    return res.replace(/,(\s*[}\]])/g, "$1");
  }

  G.OSRCore = { summary: summary, install: installCore, idMs: idMs, hash: hash, weekday: weekday, fuzzRange: fuzzRange, isBuried: isBuried, Col: Col, emptyCol: emptyCol, fsrs: fsrs, replayMemory: replayMemory, params: params, W6: W6, fuzz: fuzz,
    dayKey: dayKey, today: today, nowS: nowS, dayEndS: dayEndS, fmtIvl: fmtIvl, clock: C,
    stripHtml: stripHtml, esc: esc, render: render, NOTETYPES: NOTETYPES, DEFAULT_CONF: DEFAULT_CONF,
    cloze: cloze, clozeOnly: clozeOnly, clozeOrds: clozeOrds, clozeFields: clozeFields, parseCloze: parseCloze, ioShape: ioShape,
    typeCompare: typeCompare, parseReplyJSON: parseReplyJSON, guid: guid, clean: clean, sanitize: sanitize, steps: steps, commandWord: commandWord, COMMANDS: COMMANDS, uid: uid, seeUid: seeUid, rng: rng, elapsedDays: function (/** @type {OSRCard} */ c) { return elapsedDays(c); }, BASE_CSS: BASE_CSS };
})(typeof window !== "undefined" ? window : globalThis);
