(function (G) {
  "use strict";
  const O = G.OSR, K = G.OSRCore, S = O.studyLab, esc = K.esc;
  const clean = (/** @type {string} */ text) => String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();

  S.SPEC_RUBRIC = {
    1: "Unfamiliar",
    2: "Surface recall",
    3: "Core grasp",
    4: "Strong",
    5: "Mastery"
  };

  S.points = (/** @type {string} */ text) => Array.from(new Set(String(text || "").split(/\r?\n/).map(line => line.replace(/^\s*[-*•]\s+/,"").trim()).filter(Boolean)));
  S.specKey = point => clean(point).slice(0, 140);

  S.getSpecRating = function (/** @type {OSRCol} */ col, /** @type {OSRDid} */ did, point) {
    const ratings = (col.d.settings || {}).specRatings || {};
    const key = S.specKey(point);
    if (!key) return null;
    return (ratings[did] && ratings[did][key]) || (ratings[0] && ratings[0][key]) || null;
  };

  S.setSpecRating = function (/** @type {OSRCol} */ col, /** @type {OSRDid} */ did, point, rating, /** @type {OSRNote} */ note) {
    const r = Math.max(1, Math.min(5, Math.round(Number(rating) || 0)));
    const key = S.specKey(point);
    if (!key || !r) return null;
    const settings = col.d.settings || (col.d.settings = {});
    const map = settings.specRatings || (settings.specRatings = {});
    const bucket = map[did || 0] || (map[did || 0] = {});
    const prev = bucket[key];
    const entry = {
      rating: r,
      note: String(note || "").trim().slice(0, 260),
      at: Date.now(),
      attempts: (prev && prev.attempts ? prev.attempts : 0) + 1
    };
    bucket[key] = entry;
    col.touch();
    if (O && typeof O.save === "function") O.save();
    return entry;
  };

  S.getStructuredSpec = function (/** @type {OSRCol} */ col, /** @type {OSRDid} */ did) {
    const settings = col.d.settings || {};
    const structured = (settings.specStructured || {})[did];
    if (structured && Array.isArray(structured.topics) && structured.topics.length) {
      return structured;
    }
    const flat = (settings.specPoints || {})[did] || [];
    if (!flat.length) return { title: "", topics: [] };
    return {
      title: (col.deck[did] && col.deck[did].name.split("::").pop()) || "Specification",
      topics: [{
        topic: "Specification points",
        points: flat.map(p => ({ code: "", text: p, full: p }))
      }]
    };
  };

  S.saveStructuredSpec = function (/** @type {OSRCol} */ col, /** @type {OSRDid} */ did, spec) {
    const settings = col.d.settings || (col.d.settings = {});
    const topics = (Array.isArray(spec.topics) ? spec.topics : []).map(t => {
      const topicName = String(t.topic || t.name || "General").trim().slice(0, 120);
      const pts = (Array.isArray(t.points) ? t.points : []).map(p => {
        if (typeof p === "string") {
          const text = p.trim();
          return text ? { code: "", text, full: text } : null;
        }
        const code = String(p.code || "").trim().slice(0, 32);
        const text = String(p.text || p.point || "").trim().slice(0, 420);
        if (!text) return null;
        const full = code ? (text.indexOf(code) === 0 ? text : code + " " + text) : text;
        return { code, text, full };
      }).filter(Boolean);
      return pts.length ? { topic: topicName, points: pts } : null;
    }).filter(Boolean);
    const title = String(spec.title || "Exam specification").trim().slice(0, 120);
    /** @type {any[]} */ const flat = [];
    const seen = new Set();
    topics.forEach(t => t.points.forEach(p => {
      if (!seen.has(p.full)) { seen.add(p.full); flat.push(p.full); }
    }));
    (settings.specStructured || (settings.specStructured = {}))[did] = { title, topics };
    (settings.specPoints || (settings.specPoints = {}))[did] = flat.slice(0, 500);
    col.touch();
    if (O && typeof O.save === "function") O.save();
    return { title, topics, flat };
  };

  S.discoverSpec = async function (/** @type {OSRCol} */ col, opts) {
    opts = opts || {};
    const query = String(opts.query || "").trim();
    const dids = Array.isArray(opts.dids) && opts.dids.length ? opts.dids : (opts.did ? [opts.did] : []);
    const deckNames = dids.map(id => col.deck[id] && col.deck[id].name).filter(Boolean).slice(0, 20);
    const sampleCards = S.selectCardsMulti
      ? S.selectCardsMulti(col, { dids, includeSubdecks: true, onePerNote: true }).cards.slice(0, 18)
      : [];
    const samples = sampleCards.map(c => {
      const ev = S.cardEvidence ? S.cardEvidence(col, c) : null;
      return ev ? (ev.spec ? "[" + ev.spec + "] " : "") + ev.extract.q : "";
    }).filter(Boolean);

    const prompt = [
      "You are an expert curriculum and exam-specification specialist. You cannot browse the web: work from what you know of published specifications and say when you are unsure of an exact code or wording.",
      query
        ? "Find the exact official exam specification for: " + JSON.stringify(query) + "."
        : "Determine the exact official exam specification from the student's deck names and sample flashcards below.",
      "Separate the entire specification cleanly into Topics / Modules and individual testable Spec points.",
      "Keep each spec point concise, specific, and faithful to the official syllabus (include the official spec code like 2.1.1(a) when the specification uses codes).",
      deckNames.length ? "Deck names: " + JSON.stringify(deckNames) : "",
      samples.length ? "Sample flashcards: " + JSON.stringify(samples) : "",
      'Reply with JSON only: {"title": "Official exam board, qualification & code", "topics": [{"topic": "Module / Topic name", "points": [{"code": "2.1.1(a)", "text": "concise testable spec point"}]}]}'
    ].filter(Boolean).join("\n");

    const res = await O.ask(prompt, "complex");
    if (!res || !Array.isArray(res.topics) || !res.topics.length) {
      throw Error("Could not determine a structured specification. Try naming the exam board and subject.");
    }
    return { title: String(res.title || query || "Exam specification"), topics: res.topics };
  };

  // Content words, roughly stemmed, so "membranes" meets "membrane" and "permeability" meets "permeable".
  const STOP = new Set("the and for with from that this which what when where their there into onto over under about between within without each other than then also such these those using used describe explain state outline including include includes role roles function functions structure structures example examples type types".split(" "));
  function stem(/** @type {string} */ w) { return w.replace(/(ations?|ities|ity|ing|ed|ies|es|s|al|ive|ion|ions)$/,"").slice(0, 8); }
  function keywords(/** @type {string} */ text) {
    const out = new Set();
    clean(text).split(" ").forEach(w => { if (w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w)) out.add(stem(w)); });
    return out;
  }
  // A card covers a point when its Spec field names the point, when AI matching
  // linked it (settings.specLinks), or when it shares most of the point's
  // content words, each word weighted by how rare it is across these cards
  // (TF-IDF style): "membrane" counts for more than "cell" in a biology deck.
  S.coverage = function (/** @type {OSRCol} */ col,/** @type {OSRCard[]} */ cards,points,/** @type {OSRDid} */ did) {
    const matches = new Map(), byStem = new Map(), byId = new Map();
    cards.forEach((/** @type {OSRCard} */ c) => {
      byId.set(c.id, c);
      const n = col.note[c.nid], m = col.d.models[n.mid];
      const spec = clean(K.stripHtml(n.f[m.fields.indexOf("Spec")] || ""));
      if (spec) {
        if (!matches.has(spec)) matches.set(spec,[]);
        matches.get(spec).push(c);
      }
      // the question and answer, not just a verbatim front
      keywords(K.stripHtml((n.f[0] || "") + " " + (n.f[1] || ""))).forEach(w => {
        if (!byStem.has(w)) byStem.set(w,new Set());
        byStem.get(w).add(c);
      });
    });
    const N = Math.max(1, cards.length);
    const idf = w => Math.log((N + 1) / ((byStem.get(w) || new Set()).size + 1)) + 1;
    const links = (((col.d.settings || {}).specLinks || {})[did || 0]) || {};
    return points.map(point => {
      const key = clean(point);
      const found = new Set(matches.get(key) || []);
      // spec codes like "2.1.1(a)" are labels, not content
      const kw = [...keywords(point.replace(/^\s*(?=[\d(])[\d.()a-z]{1,12}\s+(?=\S)/i,""))];
      if (kw.length) {
        const weight = new Map(kw.map(w => [w, idf(w)])), total = [...weight.values()].reduce((x,y) => x + y, 0);
        const need = kw.length <= 2 ? total - 1e-9 : total * 0.6, hits = new Map();
        kw.forEach(w => (byStem.get(w) || []).forEach(c => hits.set(c,(hits.get(c) || 0) + weight.get(w))));
        hits.forEach((n,c) => { if (n >= need) found.add(c); });
      }
      (links[S.specKey(point)] || []).forEach(id => { const c = byId.get(id); if (c) found.add(c); });
      let sum = 0;
      found.forEach(c => { sum += S.prediction(col,c,(S.plan(col,c) || {}).days || 0); });
      return {point,count:found.size,recall:found.size ? Math.round(sum*100/found.size) : null};
    });
  };

  // Ask the AI which cards test each uncovered point, in small batches, and
  // keep only ids that were offered. Links are saved per deck and point.
  S.matchSpecWithAI = async function (col,did,cards,gaps,progress) {
    const settings = col.d.settings || (col.d.settings = {});
    const store = (settings.specLinks || (settings.specLinks = {}));
    const bucket = store[did || 0] || (store[did || 0] = {});
    const fronts = cards.map((/** @type {OSRCard} */ c) => {
      const n = col.note[c.nid];
      return { c, text: K.stripHtml((n.f[0] || "") + " — " + (n.f[1] || "")).replace(/\s+/g," ").slice(0, 160), kw: keywords(K.stripHtml((n.f[0] || "") + " " + (n.f[1] || ""))) };
    });
    let linked = 0;
    for (let i = 0; i < gaps.length; i += 12) {
      const batch = gaps.slice(i, i + 12);
      if (progress) progress(i, gaps.length);
      // candidates: the cards sharing the most content words with any point in the batch
      const want = new Set(); batch.forEach(p => keywords(p).forEach(w => want.add(w)));
      const scored = fronts.map(f => { let n = 0; f.kw.forEach(w => { if (want.has(w)) n++; }); return [n, f]; })
        .filter(x => x[0] > 0).sort((a,b) => b[0] - a[0]).slice(0, 80).map(x => x[1]);
      if (!scored.length) continue;
      const offered = new Set(scored.map(f => f.c.id));
      const prompt = "Match exam specification points to the flashcards that test them. A card matches only if answering it requires knowing that point. " +
        'Reply with JSON only: {"links":[{"point":1,"cards":[card ids]}]}. Leave a point out when no card matches.\n\nPOINTS\n' +
        batch.map((p,j) => (j + 1) + ". " + p).join("\n") + "\n\nCARDS (id: front — back)\n" + scored.map(f => f.c.id + ": " + f.text).join("\n");
      const res = await O.ask(prompt, "default");
      (res && Array.isArray(res.links) ? res.links : []).forEach(l => {
        const p = batch[(+l.point || 0) - 1]; if (!p || !Array.isArray(l.cards)) return;
        const ids = l.cards.map(Number).filter(id => offered.has(id)).slice(0, 30);
        if (!ids.length) return;
        bucket[S.specKey(p)] = ids; linked++;
      });
    }
    col.touch();
    if (O && typeof O.save === "function") O.save();
    return linked;
  };

  function ratingBadgeHtml(entry) {
    if (!entry || !entry.rating) return '<span class="osr-rating-pill r0">Unrated</span>';
    const r = entry.rating;
    const label = S.SPEC_RUBRIC[r] || "";
    const title = entry.note ? r + "/5 " + label + " — " + entry.note : r + "/5 " + label;
    return '<span class="osr-rating-pill r' + r + '" title="' + esc(title) + '">' + r + '/5 · ' + esc(label) + '</span>';
  }

  S.spec = function (panel,row,/** @type {OSRCard[]} */ cards,/** @type {OSRDid} */ did,render,selDids) {
    const doc = panel.ownerDocument, col = O.col, settings = col.d.settings;
    const previous = panel.querySelector(".sr-spec");
    if (previous) previous.remove();
    const spec = S.getStructuredSpec(col, did);
    /** @type {any[]} */ const flatPoints = [];
    spec.topics.forEach(t => t.points.forEach(p => flatPoints.push(p.full)));
    const area = doc.createElement("section"); area.className = "sr-spec";
    panel.appendChild(area);
    const covList = S.coverage(col, cards, flatPoints, did);
    const covByPoint = new Map(covList.map(x => [x.point, x]));
    const gaps = covList.filter(x => !x.count).length;
    const rated = flatPoints.map(p => S.getSpecRating(col, did, p)).filter(Boolean);
    const avgRating = rated.length ? (rated.reduce((a, x) => a + x.rating, 0) / rated.length).toFixed(1) : null;

    const head = doc.createElement("div");
    head.className = "sr-row";
    head.innerHTML = '<div><h3>Spec coverage' + (spec.title ? ' · ' + esc(spec.title) : '') + '</h3>' +
      (flatPoints.length
        ? '<small class="dim">' + (flatPoints.length - gaps) + '/' + flatPoints.length + ' covered by cards' +
          (avgRating ? ' · Mastery ' + avgRating + '/5 (' + rated.length + ' rated)' : ' · Not yet rated in Socratic tutor') + '</small>'
        : '<small class="dim">Let AI find and structure your exact exam specification, or paste your own points.</small>') +
      '</div>';
    const headBtns = doc.createElement("div");
    headBtns.className = "sr-actions";
    head.appendChild(headBtns);
    area.appendChild(head);

    S.button(headBtns, "Find spec with AI", () => {
      const el = S.modal(doc, "Find exam specification with AI");
      el.innerHTML = '<p class="dim small">Enter your exam board &amp; subject (or leave blank to detect from your selected decks). AI will separate the specification into topics and individual spec points.</p>' +
        '<label class="osr-field"><span>Specification <i class="dim">(optional)</i></span><input type="text" data-sq placeholder="e.g. OCR A-Level Biology A (H420), AQA GCSE Chemistry"></label>' +
        '<p class="dim small" data-sm role="status"></p>';
      const inp = el.querySelector("[data-sq]"), msg = el.querySelector("[data-sm]");
      const goBtn = S.button(el, "Find & structure spec", async () => {
        goBtn.disabled = true;
        msg.textContent = "Finding official specification and separating topics…";
        try {
          const found = await S.discoverSpec(col, { query: inp.value, did, dids: selDids || (did ? [did] : []) });
          S.saveStructuredSpec(col, did, found);
          el.parentNode.close();
          render();
        } catch (e) {
          msg.textContent = O.askError ? O.askError(e) : (e.message || "Could not fetch specification.");
          goBtn.disabled = false;
        }
      }, true);
    }, !flatPoints.length);

    if (flatPoints.length) {
      S.button(headBtns, "Socratic quiz (1–5)", () => {
        O.go("exam", { sandboxSpec: { did, dids: selDids && selDids.length ? selDids : [did], specTitle: spec.title } });
      }, true);
    }

    if (gaps && cards.length) {
      const mb = S.button(headBtns, "Match gaps with AI", async () => {
        mb.disabled = true;
        const gapPts = covList.filter(x => !x.count).map(x => x.point);
        try {
          const n = await S.matchSpecWithAI(col, did, cards, gapPts, (i, total) => { mb.textContent = "Matching " + Math.min(total, i + 12) + "/" + total + "…"; });
          if (O.toast) O.toast(n ? "Linked cards to " + n + " more spec point" + (n === 1 ? "" : "s") + "." : "No cards matched the uncovered points.");
          render();
        } catch (e) {
          mb.disabled = false; mb.textContent = "Match gaps with AI";
          if (O.toast) O.toast(O.askError ? O.askError(e) : (e.message || "Couldn't match."));
        }
      });
      mb.title = "Ask the AI which of your cards test the points shown as gaps";
    }
    // Close the loop: cards for every uncovered point, a batch of up to 8 at a time.
    if (gaps) {
      const gapPts = covList.filter(x => !x.count).map(x => x.point);
      const gb = S.button(headBtns, "Make cards for " + Math.min(8, gapPts.length) + " gap" + (Math.min(8, gapPts.length) === 1 ? "" : "s"), () => {
        O.go("add", { did, mode: "claude", points: gapPts.slice(0, 8) });
      });
      gb.title = "Have the AI write cards for the spec points no card covers yet" + (gapPts.length > 8 ? " (the first 8 of " + gapPts.length + ")" : "");
    }
    S.button(headBtns, flatPoints.length ? "Edit spec" : "Import spec", () => {
      const el = S.modal(doc,"Exam specification");
      el.innerHTML = '<label>One point per line (prefix # Topic name to group)<textarea rows="10"></textarea></label><input type="file" accept=".txt,.md,text/plain"><p role="status"></p>';
      const field = el.querySelector("textarea"), msg = el.querySelector("p");
      field.value = spec.topics.map(t => (spec.topics.length > 1 || t.topic !== "Specification points" ? "# " + t.topic + "\n" : "") + t.points.map(p => p.full).join("\n")).join("\n\n");
      el.querySelector("input").onchange = async e => {
        const file = e.target.files[0]; if (!file) return;
        if (file.size > 100000) { msg.textContent = "Choose a smaller text file."; return; }
        try { field.value = await O.readTextFile(file); } catch (e) { msg.textContent = (e && e.message) || "Could not read file."; }
      };
      S.button(el,"Save spec",() => {
        const lines = field.value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (lines.length > 600 || field.value.length > 40000) {
          msg.textContent = "Use up to 500 short points and 40,000 characters per deck."; return;
        }
        const topics = [];
        let cur = { topic: "Specification points", points: [] };
        lines.forEach(line => {
          if (/^#+\s+/.test(line)) {
            if (cur.points.length) topics.push(cur);
            cur = { topic: line.replace(/^#+\s+/, "").trim(), points: [] };
          } else {
            const p = line.replace(/^\s*[-*•]\s+/, "").trim();
            if (p) cur.points.push({ code: "", text: p, full: p });
          }
        });
        if (cur.points.length) topics.push(cur);
        S.saveStructuredSpec(col, did, { title: spec.title || (col.deck[did] && col.deck[did].name.split("::").pop()) || "Specification", topics });
        el.parentNode.close(); render();
      },true);
    });

    spec.topics.forEach((t, ti) => {
      const tPts = t.points;
      const tCov = tPts.filter(p => (covByPoint.get(p.full) || {}).count > 0).length;
      const tRated = tPts.map(p => S.getSpecRating(col, did, p.full)).filter(Boolean);
      const tAvg = tRated.length ? (tRated.reduce((a, x) => a + x.rating, 0) / tRated.length).toFixed(1) : null;
      const det = doc.createElement("details");
      det.className = "sr-spec-topic";
      if (ti === 0 || spec.topics.length <= 2) det.open = true;
      det.innerHTML = '<summary><span><b>' + esc(t.topic) + '</b></span><span class="dim small">' +
        tCov + '/' + tPts.length + ' cards' + (tAvg ? ' · ' + tAvg + '/5' : '') + '</span></summary><div class="sr-spec-list"></div>';
      const listEl = det.querySelector(".sr-spec-list");
      tPts.forEach(p => {
        const item = covByPoint.get(p.full) || { point: p.full, count: 0, recall: null };
        const rating = S.getSpecRating(col, did, p.full);
        const line = doc.createElement("div");
        line.className = "sr-row sr-point" + (item.count ? "" : " gap");
        line.innerHTML = '<div style="flex:1;min-width:0;">' + esc(p.full) +
          '<div class="dim small" style="margin-top:3px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;">' +
            ratingBadgeHtml(rating) +
            '<span>' + (item.count ? item.count + ' card' + (item.count === 1 ? "" : "s") + ' · ' + item.recall + '% recall' : 'Gap · No cards') + '</span>' +
          '</div></div>';
        const acts = doc.createElement("div");
        acts.className = "sr-actions";
        S.button(acts, "Quiz (1–5)", () => {
          O.go("exam", { sandboxSpec: { did, dids: selDids && selDids.length ? selDids : [did], topic: t.topic, point: p.full, specTitle: spec.title } });
        });
        if (item.count && S.conceptCards) {
          S.button(acts, "Cards", () => {
            const ids = S.conceptCards(col, did, "spec-point", p.full);
            if (ids.length) O.customSession(did, ids, { concept: p.full });
          });
        }
        S.button(acts, "Make cards", () => O.go("add", { did, mode: "claude", point: p.full }));
        line.appendChild(acts);
        listEl.appendChild(line);
      });
      area.appendChild(det);
    });
  };
  S.verified = (material,quote) => typeof quote === "string" && quote.trim().length > 0 && quote.length <= 900 && material.includes(quote.trim());
  S.source = function (/** @type {OSRCol} */ col,/** @type {OSRDid} */ did,/** @type {string} */ text) {
    const sources = col.d.sources || (col.d.sources = []);
    const existing = sources.find(s => s.did === did && s.text === text);
    if (existing) return existing;
    const s = {id:String(K.uid()),did,text,name:"Card notes · "+text.slice(0,48)};
    sources.push(s);
    (col.dirty.sources || (col.dirty.sources = {}))[s.id] = 1;
    col.touch();
    return s;
  };
  S.link = function (container,/** @type {OSRNote} */ note) {
    const e = note && note.evidence;
    if (!e || !e.passage) return;
    S.button(container,"Show in notes",() => {
      const source = (O.col.d.sources || []).find(x => x.id === e.id);
      const el = S.modal(container.ownerDocument,"Source notes");
      const text = source && source.text || "", start = text.indexOf(e.passage);
      el.innerHTML = '<h3>'+esc(source ? source.name : e.name || "Saved excerpt")+'</h3>';
      if (start < 0) el.append("Source missing or changed. Saved excerpt follows.");
      else el.append(text.slice(Math.max(0,start-350),start));
      const mark = el.ownerDocument.createElement("mark");
      mark.textContent = e.passage; el.appendChild(mark);
      if (start >= 0) el.append(text.slice(start+e.passage.length,start+e.passage.length+350));
    });
  };
})(typeof window === "undefined" ? globalThis : window);
