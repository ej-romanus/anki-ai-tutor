/* Socratic Review — study planning, priorities, backlog rescue, incremental reading,
   transcript/photo sources, offline tutor & rules, tutor audit, review report,
   monthly FSRS optimiser check, CMRR optimal retention, concept review, welcome starter
   cards, and study reminders. Runs in the host window after study.js/calibration.js/coverage.js. */
(function (G) {
  "use strict";
  var K = G.OSRCore, O = G.OSR || (G.OSR = {});
  var S = O.studyLab || (O.studyLab = {});

  function settings(col) { return (col.d.settings = col.d.settings || {}); }
  function clampPriority(p) { var n = Math.round(+p || 3); return Math.max(1, Math.min(5, n)); }
  function cleanText(s) { return String(s || "").replace(/\s+/g, " ").trim(); }

  // ------------------------------------------------------------ Priorities (1 = highest, 5 = lowest, default 3)
  S.deckPriority = function (col, did) {
    var map = (settings(col).deckPriorities) || {};
    var v = map[did];
    return v == null ? 3 : clampPriority(v);
  };
  S.setDeckPriority = function (col, did, p) {
    var map = (settings(col).deckPriorities = settings(col).deckPriorities || {});
    var v = clampPriority(p);
    if (v === 3) delete map[did]; else map[did] = v;
    col.touch();
    return v;
  };
  S.cardPriority = function (col, c) {
    if (!c) return 3;
    var map = (settings(col).cardPriorities) || {};
    var v = c.priority != null ? c.priority : map[c.id];
    return v == null ? 3 : clampPriority(v);
  };
  S.setCardPriority = function (col, c, p) {
    if (!c) return 3;
    var map = (settings(col).cardPriorities = settings(col).cardPriorities || {});
    var v = clampPriority(p);
    if (v === 3) { delete map[c.id]; delete c.priority; }
    else { map[c.id] = v; c.priority = v; }
    col.touch();
    return v;
  };
  S.priorityScore = function (col, c) {
    return S.cardPriority(col, c) + S.deckPriority(col, c.odid || c.did);
  };
  // The same score for many cards: reads the settings once, not per comparison.
  function scorer(col) {
    var st = settings(col), cmap = st.cardPriorities || {}, dmap = st.deckPriorities || {}, dcache = {};
    return function (c) {
      var did = c.odid || c.did, dp = dcache[did];
      if (dp == null) dp = dcache[did] = dmap[did] == null ? 3 : clampPriority(dmap[did]);
      var v = c.priority != null ? c.priority : cmap[c.id];
      return (v == null ? 3 : clampPriority(v)) + dp;
    };
  }
  // Sort by key(card) (an array of numbers), working each key out once.
  function sortByKey(list, key) {
    return list.map(function (c) { return { c: c, k: key(c) }; }).sort(function (a, b) {
      for (var i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i];
      return 0;
    }).map(function (x) { return x.c; });
  }

  // ------------------------------------------------------------ Daily plan ("I have N minutes")
  S.answerSeconds = function (col) {
    var rev = col.d.revlog || [], recent = rev.slice(-120).map(function (r) { return Math.min(90, Math.max(3, (r.time || 0) / 1000)); }).filter(function (x) { return x > 0; });
    if (!recent.length) return 30;
    recent.sort(function (a, b) { return a - b; });
    var med = recent[Math.floor(recent.length / 2)];
    return Math.min(90, Math.max(10, Math.round(med)));
  };
  // What's due today across the visible decks, with new cards capped by each
  // deck's remaining "new cards/day" (as the deck list counts them), so the
  // plan never offers 2,000 new cards because the deck has them.
  S.visibleDue = function (col) {
    var t = K.today(), now = K.nowS(), hid = col.hiddenDeckIds(), out = [];
    var tree = col.treeCounts ? col.treeCounts() : null, left = {};
    var roots = Object.create(null), cached = col._visibleDue, until = Infinity;
    if (tree && cached && cached.tree === tree && now >= cached.at && now < cached.until)
      return cached.cards.slice();
    function rootOf(dk) {
      var top = dk.name.split("::")[0].toLowerCase(), r = col.deckByName[top];
      return r ? r.id : dk.id;
    }
    (col.d.cards || []).forEach(function (c) {
      var did = c.odid || c.did;
      if (hid[did] || c.queue < 0 || K.isBuried(c, t)) return;
      var dk = col.deck[c.did]; if (!dk || dk.dyn) return;
      if (c.queue === 0) {
        if (tree) {
          // the limits of the card's own deck and of its top-level deck both apply
          var own = c.did, root = roots[own] || (roots[own] = rootOf(dk));
          if (!(own in left)) left[own] = tree[own] ? tree[own].new : Infinity;
          if (!(root in left)) left[root] = tree[root] ? tree[root].new : Infinity;
          if (left[own] <= 0 || left[root] <= 0) return;
          left[own]--; if (root !== own) left[root]--;
        }
        out.push(c);
      } else if ((c.queue === 1 && c.due <= now + 1200) || (c.queue === 3 && c.due <= t) || (c.queue === 2 && c.due <= t)) out.push(c);
      else if (c.queue === 1 && c.due > now + 1200) until = Math.min(until, c.due - 1200);
    });
    // treeCounts invalidates on a collection change or rollover. Learning
    // cards also become available when they enter the learn-ahead window.
    if (tree) col._visibleDue = { tree: tree, cards: out.slice(), at: now, until: until };
    return out;
  };
  // How many cards fit in N minutes, without ordering them: Home's summary.
  S.planSummary = function (col, minutes) {
    var mins = Math.max(5, Math.min(180, Math.round(+minutes || 20)));
    var sec = S.answerSeconds(col), n = S.visibleDue(col).length;
    return { minutes: mins, secondsPerCard: sec, totalAvailable: n,
      totalMinutes: Math.max(1, Math.ceil(n * sec / 60)), count: Math.min(n, Math.max(1, Math.floor(mins * 60 / sec))) };
  };
  S.dailyPlan = function (col, minutes) {
    var sum = S.planSummary(col, minutes), score = scorer(col);
    var available = sortByKey(S.visibleDue(col), function (c) {
      return [(c.queue === 1 || c.queue === 3) ? 0 : (c.queue === 2 ? 1 : 2), score(c), c.due || 0, c.id];
    });
    return {
      minutes: sum.minutes,
      secondsPerCard: sum.secondsPerCard,
      totalAvailable: sum.totalAvailable,
      totalMinutes: sum.totalMinutes,
      cards: available.slice(0, sum.count)
    };
  };

  // ------------------------------------------------------------ Backlog rescue (spread overdue cards)
  function isOverdue(col, c, t, hid) {
    var did = c.odid || c.did;
    if (hid[did] || c.queue !== 2 || c.due > t || K.isBuried(c, t)) return false;
    var dk = col.deck[c.did];
    return !!(dk && !dk.dyn);
  }
  S.overdueCount = function (col) {
    var t = K.today(), hid = col.hiddenDeckIds(), n = 0;
    (col.d.cards || []).forEach(function (c) { if (isOverdue(col, c, t, hid)) n++; });
    return n;
  };
  S.overdueCards = function (col) {
    var t = K.today(), hid = col.hiddenDeckIds(), score = scorer(col);
    // Lower priority (higher number) and stronger recall get pushed out first; urgent high-priority cards stay closest.
    return sortByKey((col.d.cards || []).filter(function (c) { return isOverdue(col, c, t, hid); }), function (c) {
      return [-score(c), c.due || 0];
    });
  };
  S.previewSpread = function (col, limit, days) {
    var t = K.today();
    var span = Math.max(2, Math.min(30, Math.round(+days || 7)));
    var list = S.overdueCards(col);
    var n = Math.max(1, Math.min(list.length, Math.round(+limit || list.length)));
    var chosen = list.slice(0, n);
    var changes = [], byDay = {};
    chosen.forEach(function (c, i) {
      var offset = 1 + (i % span);
      var target = t + offset;
      var plan = S.plan ? S.plan(col, c) : null;
      if (plan && plan.days >= 1) {
        var examLimit = t + Math.max(1, Math.floor(plan.days) - 1);
        if (target > examLimit) target = examLimit;
      }
      if (target <= c.due) target = t + 1;
      changes.push({ card: c, cid: c.id, oldDue: c.due, newDue: target });
      byDay[target] = (byDay[target] || 0) + 1;
    });
    return { days: span, totalOverdue: list.length, count: changes.length, changes: changes, byDay: byDay };
  };
  S.applySpread = function (col, preview) {
    if (!preview || !preview.changes || !preview.changes.length) return 0;
    var applied = 0, now = K.nowS();
    preview.undo = [];
    preview.changes.forEach(function (ch) {
      var c = col.card[ch.cid];
      if (!c || c.queue !== 2) return;
      preview.undo.push({ cid: c.id, due: c.due, manual: c.manual, mod: c.mod, spread: ch.newDue });
      c.due = ch.newDue;
      c.manual = 1;
      c.dirty = 1;
      c.mod = now;
      applied++;
    });
    if (applied) col.touch();
    return applied;
  };
  // Put spread cards back where they were, unless they've been studied or moved since.
  S.undoSpread = function (col, preview) {
    var n = 0, now = K.nowS();
    ((preview && preview.undo) || []).forEach(function (u) {
      var c = col.card[u.cid];
      if (!c || c.queue !== 2 || c.due !== u.spread) return;
      c.due = u.due; if (u.manual) c.manual = u.manual; else delete c.manual;
      c.dirty = 1; c.mod = now; n++;
    });
    if (n) col.touch();
    if (preview) preview.undo = [];
    return n;
  };

  // ------------------------------------------------------------ Optimal retention per deck (CMRR)
  // Computes the retention target R in [0.70, 0.97] minimizing study seconds per memorized card
  // over a 365-day horizon using the deck's FSRS-6 weights and observed answer times.
  S.cmrr = function (col, did, opts) {
    opts = opts || {};
    var cf = did && col.deck[did] ? col.confFor(did) : (col.d.dconf[0] || K.DEFAULT_CONF);
    var F = K.fsrs(cf.w);
    var horizon = Math.max(90, Math.min(730, +opts.horizon || 365));
    var trials = Math.max(40, Math.min(300, +opts.trials || 120));
    var sub = did && col.deck[did] ? col.subtreeIds(did) : null;
    // Measure per-grade answer times (seconds) from revlog, falling back to realistic defaults.
    var times = { 1: [], 2: [], 3: [], 4: [] };
    (col.d.revlog || []).forEach(function (r) {
      if (sub) { var c = col.card[r.cid]; if (!c || !sub[c.odid || c.did]) return; }
      if (r.ease >= 1 && r.ease <= 4 && r.time > 0) times[r.ease].push(Math.min(90, Math.max(2, r.time / 1000)));
    });
    var defaults = { 1: 20, 2: 15, 3: 10, 4: 7 };
    var cost = {};
    [1, 2, 3, 4].forEach(function (g) {
      var a = times[g];
      if (a.length >= 5) { a.sort(function (x, y) { return x - y; }); cost[g] = a[Math.floor(a.length / 2)]; }
      else cost[g] = defaults[g];
    });
    // Estimate pass-grade distribution (Hard / Good / Easy) when recalled.
    var passTotal = times[2].length + times[3].length + times[4].length;
    var pHard = passTotal >= 20 ? times[2].length / passTotal : 0.12;
    var pEasy = passTotal >= 20 ? times[4].length / passTotal : 0.10;
    var pGood = Math.max(0.1, 1 - pHard - pEasy);
    var maxIvl = Math.max(30, cf.maxIvl || 36500);

    function simulate(rTarget) {
      var rng = K.rng((Math.round(rTarget * 1000) * 2654435761) >>> 0);
      var totalSec = 0, memorized = 0;
      for (var k = 0; k < trials; k++) {
        // Stagger card introduction across the horizon so steady-state workload is captured.
        var startDay = Math.floor((k / trials) * (horizon * 0.7));
        var initGrade = rng() < 0.25 ? 1 : rng() < 0.85 ? 3 : 4;
        var mem = F.init(initGrade);
        totalSec += cost[initGrade];
        var day = startDay;
        var lastReview = startDay;
        var ivl = Math.max(1, F.ivl(mem.s, rTarget, maxIvl));
        day += ivl;
        var safety = 0;
        while (day <= horizon && safety++ < 200) {
          var elapsed = Math.max(1, day - lastReview);
          var recallP = F.R(elapsed, mem.s);
          var pass = rng() < recallP;
          var g;
          if (!pass) {
            g = 1;
            totalSec += cost[1] + cost[3]; // lapse + relearn pass
          } else {
            var u = rng();
            g = u < pHard ? 2 : u < pHard + pGood ? 3 : 4;
            totalSec += cost[g];
          }
          mem = F.next(mem, g, elapsed);
          lastReview = day;
          ivl = g === 1 ? 1 : Math.max(1, F.ivl(mem.s, rTarget, maxIvl));
          day += ivl;
        }
        memorized += F.R(Math.max(0, horizon - lastReview), mem.s);
      }
      var secPerMemorized = memorized > 0.001 ? totalSec / memorized : 1e9;
      var minutesPerDay = (totalSec / trials) * ((cf.newPerDay || 10) / 60);
      return { r: rTarget, cost: secPerMemorized, minutesPerDay: minutesPerDay, avgMemorized: memorized / trials };
    }

    var curve = [], best = null, curR = Math.round((cf.retention || 0.9) * 100) / 100;
    for (var pct = 70; pct <= 97; pct++) {
      var res = simulate(pct / 100);
      curve.push(res);
      if (!best || res.cost < best.cost) best = res;
    }
    var curEntry = curve.filter(function (x) { return Math.round(x.r * 100) === Math.round(curR * 100); })[0] || simulate(curR);
    return {
      optimal: best.r,
      optimalPct: Math.round(best.r * 100),
      current: curR,
      currentPct: Math.round(curR * 100),
      costOptimal: Math.round(best.cost),
      costCurrent: Math.round(curEntry.cost),
      minutesOptimal: Math.round(best.minutesPerDay * 10) / 10,
      minutesCurrent: Math.round(curEntry.minutesPerDay * 10) / 10,
      curve: curve
    };
  };

  // ------------------------------------------------------------ Concept review
  S.concepts = function (col, did) {
    var sub = did && col.deck[did] ? col.subtreeIds(did) : null;
    var hid = col.hiddenDeckIds();
    var t = K.today();
    var active = (col.d.cards || []).filter(function (c) {
      var d = c.odid || c.did;
      if (hid[d] || (sub && !sub[d]) || c.queue < 0 || K.isBuried(c, t)) return false;
      var dk = col.deck[c.did]; return !!(dk && !dk.dyn);
    });
    var groups = {};
    function add(kind, key, label, c) {
      var id = kind + ":" + key;
      if (!groups[id]) groups[id] = { id: id, kind: kind, key: key, label: label, cids: [], recallSum: 0, recallN: 0 };
      if (groups[id].cids.indexOf(c.id) < 0) {
        groups[id].cids.push(c.id);
        var r = S.prediction ? S.prediction(col, c, 0) : 0;
        if (c.s && c.type) { groups[id].recallSum += r; groups[id].recallN++; }
      }
    }
    var rootName = did && col.deck[did] ? col.deck[did].name : "";
    active.forEach(function (c) {
      var note = col.note[c.nid]; if (!note) return;
      var m = col.d.models[note.mid] || {}, fi = (m.fields || []).indexOf("Spec");
      if (fi >= 0) {
        var sp = cleanText(K.stripHtml(note.f[fi] || ""));
        if (sp) add("spec", sp.toLowerCase(), sp, c);
      }
      var dk = col.deck[c.odid || c.did];
      if (dk && dk.name && dk.name !== rootName) {
        var leaf = dk.name.split("::").pop();
        add("deck", String(dk.id), leaf, c);
      }
      (note.tags || []).forEach(function (tag) {
        if (!tag || /^(marked|leech|claude)$/i.test(tag)) return;
        add("tag", tag.toLowerCase(), "#" + tag, c);
      });
    });
    // Also include explicit spec points configured for this deck via coverage.js
    if (did && S.coverage) {
      var pts = (settings(col).specPoints || {})[did] || [];
      pts.forEach(function (pt) {
        var matched = S.conceptCards(col, did, "spec-point", pt);
        if (matched.length) {
          var id = "spec-point:" + pt.toLowerCase();
          if (!groups[id]) {
            var sum = 0, rn = 0;
            matched.forEach(function (cid) { var c = col.card[cid]; if (c && c.s && c.type) { sum += S.prediction(col, c, 0); rn++; } });
            groups[id] = { id: id, kind: "spec-point", key: pt, label: pt, cids: matched, recallSum: sum, recallN: rn };
          }
        }
      });
    }
    return Object.keys(groups).map(function (k) {
      var g = groups[k];
      g.count = g.cids.length;
      g.recall = g.recallN ? Math.round(g.recallSum * 100 / g.recallN) : null;
      return g;
    }).filter(function (g) { return g.count > 0; }).sort(function (a, b) {
      if (a.recall != null && b.recall != null && a.recall !== b.recall) return a.recall - b.recall;
      return b.count - a.count;
    });
  };
  S.conceptCards = function (col, did, kind, value) {
    var sub = did && col.deck[did] ? col.subtreeIds(did) : null;
    var hid = col.hiddenDeckIds(), t = K.today();
    var target = cleanText(value).toLowerCase();
    var norm = function (s) { return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); };
    var normTarget = norm(value), phrase = normTarget.replace(/^(?:\d+ )+/, "");
    return (col.d.cards || []).filter(function (c) {
      var d = c.odid || c.did;
      if (hid[d] || (sub && !sub[d]) || c.queue < 0 || K.isBuried(c, t)) return false;
      var dk = col.deck[c.did]; if (!dk || dk.dyn) return false;
      var note = col.note[c.nid]; if (!note) return false;
      if (kind === "deck") return String(d) === String(value);
      if (kind === "tag") return (note.tags || []).some(function (tg) { return tg.toLowerCase() === target; });
      var m = col.d.models[note.mid] || {}, fi = (m.fields || []).indexOf("Spec");
      var sp = fi >= 0 ? cleanText(K.stripHtml(note.f[fi] || "")) : "";
      if (kind === "spec") return sp.toLowerCase() === target;
      if (kind === "spec-point") {
        if (norm(sp) === normTarget) return true;
        var cue = norm(K.stripHtml(note.f[0] || ""));
        return phrase.length >= 4 && (" " + cue + " ").indexOf(" " + phrase + " ") >= 0;
      }
      return false;
    }).map(function (c) { return c.id; });
  };

  // ------------------------------------------------------------ Incremental reading
  S.readings = function (col) {
    if (!Array.isArray(col.d.readings)) col.d.readings = [];
    return col.d.readings;
  };
  S.passages = function (reading) {
    return String((reading && reading.text) || "").split(/\r?\n+/).map(function (p) { return p.trim(); }).filter(Boolean);
  };
  S.currentPassage = function (reading) {
    var list = S.passages(reading), cur = Math.max(0, +(reading && reading.cursor) || 0);
    return cur < list.length ? list[cur] : null;
  };
  S.addReading = function (col, item) {
    var list = S.readings(col);
    var r = {
      id: String(K.uid()),
      title: cleanText(item.title) || "Untitled reading",
      source: cleanText(item.source),
      text: String(item.text || "").trim(),
      did: +item.did || (col.d.conf && col.d.conf.curDeck) || 1,
      priority: clampPriority(item.priority || 3),
      cursor: 0,
      due: 0,
      added: Date.now()
    };
    list.push(r);
    col.touch();
    return r;
  };
  S.advanceReading = function (col, id) {
    var r = S.readings(col).filter(function (x) { return x.id === id; })[0];
    if (!r) return null;
    r.cursor = Math.min(S.passages(r).length, (r.cursor || 0) + 1);
    r.due = 0;
    col.touch();
    return r;
  };
  S.postponeReading = function (col, id, days) {
    var r = S.readings(col).filter(function (x) { return x.id === id; })[0];
    if (!r) return null;
    var d = Math.max(1, Math.round(+days || 1));
    r.due = K.today() + d;
    col.touch();
    return r;
  };
  S.setReadingPriority = function (col, id, p) {
    var r = S.readings(col).filter(function (x) { return x.id === id; })[0];
    if (!r) return null;
    r.priority = clampPriority(p);
    col.touch();
    return r;
  };
  S.removeReading = function (col, id) {
    col.d.readings = S.readings(col).filter(function (x) { return x.id !== id; });
    col.touch();
  };
  S.makeClozeFromPassage = function (col, reading, phrase) {
    var passage = S.currentPassage(reading);
    var p = String(phrase || "").trim();
    if (!passage || !p) throw new Error("Enter part of this passage exactly as written.");
    // a selection may have different spacing or line breaks from the stored text
    var re = new RegExp(p.split(/\s+/).map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("\\s+"), "i");
    var m = re.exec(passage);
    if (!m || passage.length <= m[0].length) throw new Error("Enter part of this passage exactly as written.");
    var idx = m.index, exact = m[0];
    var clozeText = passage.slice(0, idx) + "{{c1::" + exact + "}}" + passage.slice(idx + exact.length);
    var extra = reading.source ? reading.title + " · " + reading.source : reading.title;
    var note = col.addNote("cloze", [K.esc(clozeText), K.esc(extra)], reading.did || 1, ["reading"]);
    if (S.source) {
      var src = S.source(col, reading.did || 1, reading.text);
      note.evidence = { id: src.id, name: reading.title, passage: passage.slice(0, 900) };
    }
    var card = (col.cardsOf[note.id] || [])[0];
    if (card && reading.priority && reading.priority !== 3) S.setCardPriority(col, card, reading.priority);
    col.touch();
    return note;
  };

  // ------------------------------------------------------------ Photo & transcript source import
  S.parseTranscript = function (text, filename) {
    var ext = String(filename || "").split(".").pop().toLowerCase();
    var lines = String(text || "").split(/\r?\n/).map(function (l) { return l.trim(); });
    if (ext === "txt" || ext === "md") return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    // SRT / VTT captions: drop headers, cue numbers, timestamps and inline tags,
    // then join the cues into paragraphs (Reading shows one paragraph at a time,
    // and a two-second caption is not one): a new paragraph starts after a pause
    // of 2 s or more, or at the end of a sentence once one runs past ~500 characters.
    function secs(t) { var m = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(t); return m ? (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000 : null; }
    var paras = [], cur = [], len = 0, lastEnd = null, startNext = null, prev = "";
    function close() { if (cur.length) paras.push(cur.join(" ").replace(/\s+/g, " ").trim()); cur = []; len = 0; }
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (!l) continue;
      if (/^WEBVTT\b|^NOTE\b|^STYLE\b|^Kind:|^Language:/i.test(l)) continue;
      if (/^\d+$/.test(l)) continue;
      if (l.indexOf("-->") >= 0) {
        var ends = l.split("-->");
        startNext = secs(ends[0]);
        if (lastEnd != null && startNext != null && startNext - lastEnd >= 2) close();
        lastEnd = secs(ends[1]);
        continue;
      }
      var cleaned = l.replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "").replace(/\s+/g, " ").trim();
      if (!cleaned || cleaned === prev) continue;
      prev = cleaned;
      cur.push(cleaned); len += cleaned.length + 1;
      if (len >= 500 && /[.!?]["')\]]?$/.test(cleaned)) close();
    }
    close();
    return paras.join("\n\n");
  };
  S.scanImageFile = function (file) {
    if (!file) return Promise.reject(new Error("No file selected."));
    if (file.size > 12 * 1024 * 1024) return Promise.reject(new Error("Choose a file under 12 MB."));
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error("Could not read image.")); };
      fr.onload = function () {
        var dataUrl = String(fr.result || ""), b64 = dataUrl.split(",")[1] || "";
        // 1. Try local Mac companion /api/ocr (Apple Vision) when paired/available
        var ai = G.OSRAI, bridgeUrl = (O.settings && O.settings().aiBridgeUrl) || (ai && ai.defaultBridgeUrl ? ai.defaultBridgeUrl() : "http://127.0.0.1:18765");
        var tok = "";
        try { tok = localStorage.getItem("osr.bridgeToken:" + new URL(bridgeUrl).origin) || ""; } catch (e) {}
        var tryBridge = tok ? fetch(bridgeUrl.replace(/\/$/, "") + "/api/ocr", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-OSR-Token": tok },
          body: JSON.stringify({ data: b64 })
        }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { return j && j.text ? String(j.text).trim() : ""; }).catch(function () { return ""; }) : Promise.resolve("");
        tryBridge.then(function (txt) {
          if (txt) return resolve(txt);
          // 2. Try browser Shape Detection TextDetector API if available
          if (typeof G.TextDetector === "function" && typeof G.createImageBitmap === "function") {
            return G.createImageBitmap(file).then(function (bmp) {
              return new G.TextDetector().detect(bmp).then(function (blocks) {
                var joined = (blocks || []).map(function (b) { return b.rawValue || ""; }).filter(Boolean).join("\n").trim();
                if (joined) return resolve(joined);
                reject(new Error("No text found in that photo. Connect the Mac companion for on-device Vision OCR or paste the text directly."));
              });
            }).catch(function () {
              reject(new Error("Photo OCR needs the Mac companion running (Apple Vision) or a browser with TextDetector."));
            });
          }
          reject(new Error("Photo OCR needs the Mac companion running (Apple Vision). On other browsers, import a .txt/.srt/.vtt file or paste text."));
        });
      };
      fr.readAsDataURL(file);
    });
  };
  S.importSourceFile = function (file) {
    if (!file) return Promise.reject(new Error("No file selected."));
    if (file.size > 12 * 1024 * 1024) return Promise.reject(new Error("Choose a file under 12 MB."));
    if (/^image\//.test(file.type) || /\.(png|jpe?g|webp|heic|gif)$/i.test(file.name)) return S.scanImageFile(file);
    return (O.readTextFile ? O.readTextFile(file) : file.text()).then(function (raw) {
      var parsed = S.parseTranscript(raw, file.name);
      if (!parsed) throw new Error("No text found in that file.");
      return parsed;
    });
  };

  // ------------------------------------------------------------ Offline tutor & Tutor rules
  // The tutor with no AI: a short, honest routine instead of a conversation.
  //   1. Answer in your own words. Each answer is checked against the answer's key terms
  //      (stopwords left out, plurals and -ing/-ed endings folded), and you hear which you missed.
  //   2. "Hint" reveals the answer step by step, like a cloze: how many key terms and their first
  //      letters, then the answer with every key term masked, then half of them shown, then all.
  //      Any hint marks the card as helped (capped at Again under the tutor rules).
  //   3. Once you've covered most of it, you rate your own depth (1 recalled, 2 could explain,
  //      3 could apply), and the turn finishes with a grade for FSRS from what you covered,
  //      the hints you used and the depth you claimed.
  // State lives per card here, not in the chat: a new card (or a new chat) starts again.
  var OFFLINE_STOP = {};
  ("a an the and or but if then than so of to in on at by for from with without into onto over under about above below " +
   "between through during before after is are was were be been being am do does did done has have had having it its " +
   "this that these those there here which who whom whose what when where why how not no nor can could will would " +
   "shall should may might must also just very more most less least such some any each every both all other another " +
   "same own only as while because until via per i you he she we they me him her us them my your his our their " +
   "one two etc ie eg e.g i.e out up down off again further once toward towards quickly slowly rapidly usually often always never mainly mostly largely").split(" ").forEach(function (w) { OFFLINE_STOP[w] = 1; });
  function offStem(w) {
    w = w.toLowerCase();
    if (w.length > 5) w = w.replace(/(ations?|ing|edly|ed|ies|es|ly|s)$/, function (m) { return m === "ies" ? "y" : ""; });
    else if (w.length > 3) w = w.replace(/s$/, "");
    return w;
  }
  // Symbols and their names count as the same word ("K+" answers "potassium").
  /** @type {Record<string, string>} */
  var SYMBOL = { na: "sodium", k: "potassium", ca: "calcium", cl: "chloride", mg: "magnesium", fe: "iron", zn: "zinc", cu: "copper", h: "hydrogen", o2: "oxygen", h2o: "water", n2: "nitrogen" };
  // The key terms of an answer, in the order they first appear: [{ word, stem }]
  S.keyTerms = function (text, all) {
    var seen = {}, out = [];
    var words = String(text || "").match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
    words.forEach(function (w) {
      var lw = w.toLowerCase().replace(/['’]s$/, "");
      // two letters or fewer is noise unless it is written like a symbol: Na, K, pH, CO2
      var symbol = /\d/.test(lw) || (w !== lw && !OFFLINE_STOP[lw]);
      if (!all && (OFFLINE_STOP[lw] || (lw.length < 3 && !symbol))) return;
      var st = offStem(symbol && SYMBOL[lw] || lw);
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
  S.keywordCheck = function (answer, said, /** @type {string} */ question) {
    var terms = S.answerTerms(answer, question), have = said && typeof said === "object" ? said : {};
    if (have !== said) S.keyTerms(said).forEach(function (t) { have[t.stem] = 1; });
    var hit = [], miss = [];
    terms.forEach(function (t) {
      var ok = have[t.stem] || Object.keys(have).some(function (h) { return h.length >= 5 && t.stem.length >= 5 && (h.indexOf(t.stem) === 0 || t.stem.indexOf(h) === 0); });
      (ok ? hit : miss).push(t);
    });
    return { hit: hit, miss: miss, ratio: terms.length ? hit.length / terms.length : 0 };
  };
  // The answer the offline tutor checks against: a cloze card's own deletions, else the back.
  S.offlineAnswer = function (col, card) {
    var note = col.note[card.nid], m = note && col.d.models[note.mid];
    if (m && m.cloze) {
      var re = new RegExp("\\{\\{c" + (card.ord + 1) + "::([\\s\\S]*?)(?:::[\\s\\S]*?)?\\}\\}", "g"), parts = [], x;
      (note.f || []).forEach(function (f) { re.lastIndex = 0; while ((x = re.exec(f))) parts.push(K.stripHtml(x[1])); });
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
  function maskWord(w) { return w.slice(0, 1) + new Array(Math.min(10, Math.max(1, w.length - 1)) + 1).join("·"); }
  // The answer with key terms masked, except those whose stems are in `show`.
  function maskAnswer(answer, show, terms) {
    var isTerm = {};
    terms.forEach(function (t) { isTerm[t.stem] = 1; });
    return answer.replace(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu, function (w) {
      var st = offStem(w.toLowerCase().replace(/['’]s$/, ""));
      return !isTerm[st] || show[st] ? w : maskWord(w);
    });
  }
  // Errors that mean "no AI to talk to" (not a mistake by one that answered): fall back to offline.
  S.offlineFallback = function (e) {
    return !e || e.code === "unavailable" || e.code === "not_setup" || e.code === "local_unreachable" || !!(O.isNetError && O.isNetError(e)) ||
      /Set up AI|Set up an AI|works when this page is open on claude\.ai|isn't reachable|not reachable/i.test(String(e.message || ""));
  };
  var offline = { cid: null };
  S.offlineReset = function () { offline = { cid: null }; };
  S.offlineTutor = function (col, card, input, turns) {
    var answer = S.offlineAnswer(col, card), q = cleanText(input || ""), question = S.offlineQuestion(col, card);
    var studentTurns = (turns || []).filter(function (t) { return t.who === "s"; }).length;
    if (offline.cid !== card.id || studentTurns <= 1 && offline.turns > 1) offline = { cid: card.id, hints: 0, tries: 0, best: null, phase: "answer", said: {}, turns: 0 };
    var st = offline; st.turns = studentTurns;
    var terms = S.answerTerms(answer, question), N = terms.length;
    // the tutor covers the card, so its first message has to ask the question
    var ask = question ? "**" + question.slice(0, 600).replace(/\*/g, "") + "**\n\n" : "";
    function reply(o) { return Object.assign({ done: false, grade: null, assisted: st.hints > 0, offline: true }, o); }
    function finish(grade, depth, verdict, extra) {
      st.phase = "done";
      var b = st.best || { hit: [], miss: terms };
      return reply(Object.assign({
        done: true, grade: grade, depth: depth || null, verdict: verdict,
        gotRight: b.hit.length ? ["Key terms you used: " + b.hit.slice(0, 12).map(function (t) { return t.word; }).join(", ")] : [],
        wrong: b.miss.length ? ["Key terms you left out: " + b.miss.slice(0, 12).map(function (t) { return t.word; }).join(", ")] : [],
        improve: st.hints ? ["You needed " + st.hints + (st.hints === 1 ? " hint" : " hints") + ". Try it again from memory before your next review."] : [],
        missed: b.miss.length ? "Left out: " + b.miss.slice(0, 6).map(function (t) { return t.word; }).join(", ") : null,
        summary: "Offline check: " + b.hit.length + " of " + N + " key terms" + (st.hints ? ", with hints" : "") + (depth ? ", self-rated depth " + depth : "") + "."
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
      if (!dm) return reply({ message: "Reply 1, 2 or 3: 1 = I recalled it, 2 = I could explain why it's true, 3 = I could apply it to a new case." });
      var depth = +dm[1], ratio = st.best.ratio, grade;
      if (st.hints) grade = 1;
      else if (depth === 1 || ratio < 0.6) grade = 2;
      else if (depth === 3 && ratio >= 0.9) grade = 4;
      else grade = 3;
      return finish(grade, depth, grade >= 3 ? "right" : grade === 2 ? "partly" : "wrong", {
        message: grade === 1 ? "You got there with hints, so this one comes back soon. Read the answer once more and say it in your own words." :
          grade === 2 ? "Close enough to pass, but not secure: it comes back sooner." :
          "Good. Your answer covered the key terms" + (depth === 3 ? " and you say you could apply it." : ".")
      });
    }
    if (!q) {
      return reply({ message: ask + "Offline tutor (no AI connected). Answer in your own words and I'll check it against the key terms. Type “hint” for a clue (it counts as help), or “1/2/3” after you answer to rate your depth." });
    }
    if (/^go deeper/i.test(q)) {
      return reply({ message: "What changes if you reverse the premise? Give a concrete counterexample, then explain where the original answer still holds." });
    }
    if (/^(i don['’]t know|hint|help|clue|tell me|give me the answer|show)/i.test(q)) {
      st.hints++;
      var shown = {};
      Object.keys(st.said).forEach(function (k) { shown[k] = 1; });
      if (st.hints === 1) return reply({ assisted: true, message: "Hint 1 of 4: the answer has " + N + " key " + (N === 1 ? "term" : "terms") + ". They start with: " + terms.slice(0, 20).map(function (t) { return maskWord(t.word); }).join("  ") + (N > 20 ? " …" : "") });
      if (st.hints === 2) return reply({ assisted: true, message: "Hint 2 of 4, the answer with its key terms masked:\n\n" + maskAnswer(answer, shown, terms).slice(0, 600) });
      if (st.hints === 3) {
        terms.forEach(function (t, i) { if (i % 2 === 0) shown[t.stem] = 1; });
        return reply({ assisted: true, message: "Hint 3 of 4, half the key terms shown:\n\n" + maskAnswer(answer, shown, terms).slice(0, 600) });
      }
      st.phase = "depth"; st.best = st.best || { hit: [], miss: terms, ratio: 0 };
      return reply({ assisted: true, message: "The answer:\n\n" + answer.slice(0, 800) + "\n\nSay it back in your own words, then rate your depth: 1 recalled, 2 could explain, 3 could apply." });
    }
    var chk = S.keywordCheck(answer, q, question);
    chk.hit.forEach(function (t) { st.said[t.stem] = 1; });
    // what counts is everything said so far: a second try can add what the first left out
    var all = S.keywordCheck(answer, st.said, question);
    st.best = all; st.tries++;
    if (all.ratio >= 0.6) {
      st.phase = "depth";
      return reply({ message: "You covered " + all.hit.length + " of " + N + " key terms" + (all.miss.length ? " (not yet: " + all.miss.slice(0, 5).map(function (t) { return maskWord(t.word); }).join(", ") + ")" : "") + ". How deep is it? Reply 1 = I recalled it, 2 = I could explain why, 3 = I could apply it to a new case." });
    }
    if (st.tries >= 3) return finish(1, 1, "wrong", { message: "That's three tries with " + all.hit.length + " of " + N + " key terms. Reveal the answer and study the gap: it comes back soon." });
    return reply({ message: "So far " + all.hit.length + " of " + N + " key terms. Still missing " + all.miss.length + ", starting with: " + all.miss.slice(0, 4).map(function (t) { return maskWord(t.word); }).join(", ") + ". Try again with what's missing, or type “hint”." });
  };

  // Strict Socratic guardrails matching native Teaching.swift:
  // - Marks assisted if student asks for Hint / I don't know, reveals answer before answering, or tutor gives answer.
  // - After 3 failed scaffolds, asserts the answer and requires restatement in student's own words.
  //   Only wrong answers (1) and partly right ones (0.5) count as failed: a supervisor pressing a correct
  //   answer further ("why?", "what if...?") is not a failure. Replies without a verdict count 0.5.
  // - Any assisted card caps the suggested grade at 1 (Again), unless "Count tutor-assisted cards as Again" is off.
  S.tutorGuard = {
    create: function (rules) {
      rules = rules || {};
      return { assisted: false, steps: 0, revealed: false, closure: false, firstAttemptDone: false, capAssisted: rules.helpAsAgain !== false, restate: rules.restate !== false };
    },
    onStudentTurn: function (state, text, cardRevealed) {
      if (!state) return;
      var q = cleanText(text);
      if (/^(i don['’]t know|hint\b|tell me|give me the answer)/i.test(q)) { state.assisted = true; state.steps++; }
      else if (cardRevealed && !state.firstAttemptDone) { state.assisted = true; state.revealed = true; }
      else if (/^go deeper/i.test(q)) { /* transfer probe */ }
      else {
        if (!state.firstAttemptDone) state.firstAttemptDone = true;
        if (state.revealed || state.steps >= 3) state.closure = true;
      }
    },
    // "Show image" / "Occlude" / "Web image" ask for a picture, not an answer:
    // the reply that answers one must not count as a failed scaffold.
    onVisualRequest: function (state) { if (state) state.visualPending = true; },
    onReveal: function (state) {
      if (!state) return;
      state.revealed = true;
      if (!state.firstAttemptDone) state.assisted = true;
    },
    applyReply: function (state, reply, cardAnswer) {
      if (!state || !reply) return reply;
      var out = Object.assign({}, reply), visual = !!state.visualPending;
      state.visualPending = false;
      if (!out.done) {
        var v = String(out.verdict || "").toLowerCase();
        if (state.firstAttemptDone && !visual) state.steps += v === "right" ? 0 : v === "wrong" ? 1 : 0.5;
        if (state.steps >= 3 && !state.closure) {
          state.assisted = true;
          state.revealed = true;
          state.closure = true;
          var key = cleanText(cardAnswer);
          // an image card with no text labels: point at the picture instead of quoting nothing
          out.message = key && !/^\(see the picture/i.test(key)
            ? "The reference answer is: " + key.slice(0, 600).replace(/\?/g, ".") + ". How would you explain it in your own words?"
            : (out.message ? out.message + " " : "") + "Reveal the masks on the picture and check the labels. How would you explain them in your own words?";
          out.done = false;
          out.grade = null;
          return out;
        }
      } else {
        if (state.revealed && !state.closure && state.restate !== false) {
          state.closure = true;
          out.done = false;
          out.grade = null;
          out.message = (out.message ? out.message + " " : "") + "Before we finish, restate the core idea in your own words?";
          return out;
        }
        if (state.assisted && state.capAssisted && out.grade && +out.grade > 1) {
          out.grade = 1;
          out.summary = (out.summary ? out.summary + " " : "") + "(Assisted — capped at Again.)";
        }
      }
      return out;
    }
  };

  // ------------------------------------------------------------ Tutor vs self-rating audit
  S.tutorAudit = function (col, opts) {
    opts = opts || {};
    var log = (opts.log || col.d.tutorLog || []).slice();
    var sub = opts.did && col.deck[opts.did] ? col.subtreeIds(opts.did) : null;
    if (sub) log = log.filter(function (e) { var c = col.card[e.cid]; return c && sub[c.odid || c.did]; });
    var total = log.length, assisted = 0, compared = 0, higher = 0, same = 0, lower = 0, sumT = 0, sumS = 0;
    var depth = [0, 0, 0, 0], kindRote = 0;
    log.forEach(function (e) {
      // help is what the guard recorded: an Again the student earned alone isn't help
      if (e.assisted) assisted++;
      if (e.dp >= 1 && e.dp <= 3) { depth[e.dp]++; if (e.dp === 1 && e.self >= 3) kindRote++; }
      if (e.g >= 1 && e.g <= 4 && e.self >= 1 && e.self <= 4) {
        compared++;
        sumT += e.g;
        sumS += e.self;
        if (e.self > e.g) higher++;
        else if (e.self < e.g) lower++;
        else same++;
      }
    });
    return {
      total: total,
      assisted: assisted,
      assistedPct: total ? Math.round(assisted * 100 / total) : 0,
      compared: compared,
      higher: higher,
      same: same,
      lower: lower,
      avgTutor: compared ? Math.round((sumT / compared) * 100) / 100 : null,
      avgSelf: compared ? Math.round((sumS / compared) * 100) / 100 : null,
      // Tutored reviews by depth: 1 recall only, 2 explained why, 3 applied or defended.
      depth: { recall: depth[1], explained: depth[2], applied: depth[3], judged: depth[1] + depth[2] + depth[3] },
      // Self-rated Good or Easy although the tutor found recall without understanding.
      roteKind: kindRote,
      // More than a quarter of compared reviews rated above the tutor's grade.
      lenient: compared >= 8 && higher / compared > 0.25
    };
  };

  // ------------------------------------------------------------ Review report (deck + date filter, 30-day periods, JSON export)
  S.reviewReport = function (col, opts) {
    opts = opts || {};
    var t = K.today();
    var sub = opts.did && col.deck[opts.did] ? col.subtreeIds(opts.did) : null;
    var fromDay = opts.fromDay != null ? +opts.fromDay : (opts.days ? t - (+opts.days - 1) : null);
    var toDay = opts.toDay != null ? +opts.toDay : t;
    var revs = (col.d.revlog || []).filter(function (r) {
      var dk = K.dayKey(r.id);
      if (fromDay != null && dk < fromDay) return false;
      if (toDay != null && dk > toDay) return false;
      if (sub) { var c = col.card[r.cid]; if (!c || !sub[c.odid || c.did]) return false; }
      return true;
    });
    var buckets = {};
    var total = 0, passed = 0, ms = 0, grades = [0, 0, 0, 0, 0];
    revs.forEach(function (r) {
      var dk = K.dayKey(r.id);
      var idx = Math.floor((toDay - dk) / 30);
      var endDay = toDay - idx * 30;
      var startDay = endDay - 29;
      var key = startDay + ":" + endDay;
      var b = buckets[key] || (buckets[key] = { startDay: startDay, endDay: endDay, reviews: 0, passed: 0, again: 0, hard: 0, good: 0, easy: 0, ms: 0 });
      b.reviews++; total++;
      if (r.ease >= 1 && r.ease <= 4) grades[r.ease]++;
      if (r.ease === 1) b.again++;
      else { b.passed++; passed++; if (r.ease === 2) b.hard++; else if (r.ease === 3) b.good++; else if (r.ease === 4) b.easy++; }
      var dt = Math.min(r.time || 0, 60000);
      b.ms += dt; ms += dt;
    });
    function dayStr(d) { return new Date(d * 86400000).toISOString().slice(0, 10); }
    var periods = Object.keys(buckets).map(function (k) {
      var b = buckets[k];
      return {
        start: dayStr(b.startDay),
        end: dayStr(b.endDay),
        startDay: b.startDay,
        reviews: b.reviews,
        recallPct: b.reviews ? Math.round(b.passed * 100 / b.reviews) : 0,
        again: b.again, hard: b.hard, good: b.good, easy: b.easy,
        minutes: Math.round(b.ms / 60000 * 10) / 10
      };
    }).sort(function (a, b) { return b.startDay - a.startDay; });
    var deckName = opts.did && col.deck[opts.did] ? col.deck[opts.did].name : "All decks";
    return {
      generatedAt: new Date().toISOString(),
      deck: deckName,
      from: fromDay != null ? dayStr(fromDay) : "all",
      to: dayStr(toDay),
      totalReviews: total,
      recallPct: total ? Math.round(passed * 100 / total) : 0,
      minutes: Math.round(ms / 60000 * 10) / 10,
      grades: { again: grades[1], hard: grades[2], good: grades[3], easy: grades[4] },
      periods: periods
    };
  };

  // ------------------------------------------------------------ Monthly FSRS optimiser check
  S.checkMonthlyOptimize = function (col, force) {
    var st = settings(col);
    if (!force && !st.monthlyOptimize) return Promise.resolve(null);
    var now = Date.now(), THIRTY_DAYS = 30 * 86400000;
    if (!force && st.lastOptCheck && now - st.lastOptCheck < THIRTY_DAYS) return Promise.resolve(st.optSuggestion || null);
    if (!K.fsrsOptimize || !col.trainingSet || !(col.d.dconf || []).length) return Promise.resolve(null);
    st.lastOptCheck = now;
    // Every preset is fitted on its own decks' history: trainingSet wants a
    // map of deck id -> true, and a deck belongs to the preset confFor gives it.
    var found = [];
    return col.d.dconf.reduce(function (p, cf) {
      return p.then(function () {
        var dids = {}, any = false;
        col.d.decks.forEach(function (d) { if (!d.dyn && col.confFor(d.id) === cf) { dids[d.id] = true; any = true; } });
        if (!any) return;
        var set = col.trainingSet(dids);
        if (!set || set.items < 50) return;
        return K.fsrsOptimize(set.seqs, cf.w || K.W6).then(function (r) {
          if (r && r.after && r.before && r.after.loss < r.before.loss - 0.00001) {
            found.push({ at: now, confId: cf.id, confName: cf.name || "Default", items: r.items, before: r.before.loss, after: r.after.loss, w: r.w });
          }
        }).catch(function () {});
      });
    }, Promise.resolve()).then(function () {
      st.optSuggestion = found[0] || null;
      st.optQueue = found.slice(1);
      if (!st.optSuggestion) delete st.optSuggestion;
      if (!st.optQueue.length) delete st.optQueue;
      col.touch();
      if (O.save) O.save();
      return st.optSuggestion || null;
    });
  };
  // Apply (or skip) the suggestion on show and move to the next preset's, if any.
  S.resolveOptSuggestion = function (col, apply) {
    var st = settings(col), sg = st.optSuggestion;
    if (sg && apply) {
      var cf = col.d.dconf.filter(function (x) { return x.id === sg.confId; })[0];
      if (cf) { cf.w = sg.w.slice(); cf.dirtyLocal = 1; }
    }
    var q = st.optQueue || [];
    if (q.length) st.optSuggestion = q.shift(); else delete st.optSuggestion;
    if (q.length) st.optQueue = q; else delete st.optQueue;
    col.touch();
    return st.optSuggestion || null;
  };

  // ------------------------------------------------------------ 5 Starter cards for Welcome Guide
  S.addStarterCards = function (col) {
    var did = col.deckId("Starter deck", true);
    var existing = {};
    col.d.notes.forEach(function (n) { existing[cleanText(K.stripHtml(n.f[0] || "")).toLowerCase()] = 1; });
    var starters = [
      ["Why does active recall strengthen memory more than re-reading?", "Retrieving an answer forces the brain to reconstruct the memory pathway, making future retrieval easier.", "Testing yourself reveals gaps that passive reading hides.", "Explain"],
      ["What is the spacing effect in spaced repetition?", "Reviews spread over expanding intervals produce stronger long-term retention than massed cramming.", "Each successful retrieval right before forgetting multiplies stability.", "Define"],
      ["Why should each flashcard test one atomic idea?", "A single clear cue prevents partial recall and makes scheduling accurate.", "Split multi-part lists into separate questions or clozes.", "Explain"],
      ["What does FSRS desired retention control?", "The probability of recalling a card at the moment it comes due again.", "Higher retention shortens intervals and increases daily workload.", "Describe"],
      ["When you miss a card you felt sure about, what should you do?", "Compare the misconception with a contrasting example and check the card's wording.", "High-confidence errors are the fastest wins to fix.", "Suggest"]
    ];
    var added = 0;
    starters.forEach(function (s) {
      if (existing[s[0].toLowerCase()]) return;
      var m = col.d.models.socratic;
      if (m) {
        var fields = m.fields.map(function (fn) {
          if (fn === "Front") return K.esc(s[0]);
          if (fn === "Answer") return K.esc(s[1]);
          if (fn === "Elaboration") return K.esc(s[2]);
          if (fn === "Command") return K.esc(s[3]);
          return "";
        });
        col.addNote("socratic", fields, did, ["starter"]);
      } else {
        col.addNote("basic", [K.esc(s[0]), K.esc(s[1])], did, ["starter"]);
      }
      added++;
    });
    if (added) { delete col.d.sample; col.d.conf.curDeck = did; col.touch(); }
    return { did: did, added: added };
  };

  // ------------------------------------------------------------ Study reminders (Mac + browser)
  var remTimer = null, nativeTimer = null;
  S.reminders = {
    dueCount: function (col) { return S.visibleDue(col).length; },
    // Only the Mac and iPad apps listen. Counting every due card takes a
    // while on a big collection, so it waits until answering pauses.
    notifyNative: function (col) {
      var mh = G.webkit && G.webkit.messageHandlers && G.webkit.messageHandlers.socrates;
      if (!mh) return;
      clearTimeout(nativeTimer);
      nativeTimer = setTimeout(function () { S.reminders.sendNative(col, mh); }, 1500);
    },
    sendNative: function (col, mh) {
      try {
        var st = settings(col), due = S.visibleDue(col).length;
        if (mh) mh.postMessage({ op: "status", status: { due: due, today: col.revToday().n, goal: st.dailyGoal || 50, reminders: !!st.reminders, reminderHour: st.reminderHour != null ? +st.reminderHour : 17 } });
      } catch (e) {}
    },
    fireNow: function (col, force) {
      var st = settings(col);
      if (!force && !st.reminders) return false;
      var due = S.visibleDue(col).length;
      if (!force && due <= 0) return false;
      var hr = st.reminderHour != null ? +st.reminderHour : 17;
      var now = new Date(), day = K.today();
      if (!force && (now.getHours() < hr || st.lastReminderDay === day)) return false;
      st.lastReminderDay = day;
      var body = due > 0 ? due + " card" + (due === 1 ? "" : "s") + " due for review today." : "All caught up for today!";
      S.reminders.notifyNative(col);
      if (typeof G.Notification === "function" && G.Notification.permission === "granted") {
        try { new G.Notification("Neurogenesis · Time to study", { body: body }); return true; } catch (e) {}
      }
      if (force && O.toast) O.toast("Study reminder: " + body);
      return false;
    },
    start: function (app) {
      if (remTimer) clearInterval(remTimer);
      if (!app || !app.col) return;
      S.reminders.notifyNative(app.col);
      S.reminders.fireNow(app.col, false);
      remTimer = setInterval(function () { if (app.col) S.reminders.fireNow(app.col, false); }, 60000);
    }
  };
})(typeof window === "undefined" ? globalThis : window);
