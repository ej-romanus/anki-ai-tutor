(function (G) {
  "use strict";
  const O = G.OSR, K = G.OSRCore, S = O.studyLab;
  const levels = ["Sure","Unsure","Guess"];
  S.confidence = function (container) {
    if (!container) return;
    const old = container.querySelector(".sr-confidence");
    if (old) old.remove();
    const r = O.review;
    if (!r || !r.card || r.state !== "question" || r.lockedConfidence) return;
    const bar = container.ownerDocument.createElement("div");
    bar.className = "sr-confidence";
    bar.setAttribute("role","group"); bar.setAttribute("aria-label","How sure are you?");
    const cid = r.card.id;
    levels.forEach(level => {
      const b = S.button(bar,level,() => {
        if (O.review !== r || r.card.id !== cid || r.lockedConfidence || r.state !== "question") return;
        r.confidence = level;
        container.ownerDocument.querySelectorAll(".sr-confidence button").forEach(x => x.setAttribute("aria-pressed",String(x.textContent === level)));
      });
      b.dataset.level = level.toLowerCase();
      b.setAttribute("aria-pressed",String(r.confidence === level));
    });
    if (container.id === "qa") container.appendChild(bar); else container.before(bar);
  };
  S.tutorConfidence = function (el) {
    const old = el.querySelector(".sr-confidence");
    if (old) old.remove();
    S.confidence(el.querySelector(".osr-tt-in"));
  };
  S.calibration = function (col,ids) {
    const counts = levels.map(level => ({level,n:0,correct:0}));
    col.d.revlog.forEach(r => {
      const bucket = counts[levels.indexOf(r.confidence)];
      if (!bucket || !ids.has(r.cid) || !(r.ease >= 1 && r.ease <= 4)) return;
      bucket.n++;
      if (r.ease > 1) bucket.correct++;
    });
    return counts;
  };
  // Index question words once. Cap postings so common terms cannot cause a quadratic scan.
  const words = s => new Set((String(s).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])
    .filter(w => !/^(the|what|which|does|with|how|are|and|that|from|this|for|why|when|where)$/.test(w)).slice(0,40));
  // Possible mix-ups: cards you missed (in the tutor, or by pressing Again in
  // any review over the last 90 days) paired with cards whose question or
  // answer shares their words.
  S.pairs = function (col,cards) {
    const index = new Map(), tokens = new Map(), candidates = [];
    cards.forEach(c => {
      const n = col.note[c.nid], t = words(K.stripHtml((n.f[0] || "") + " " + (n.f[1] || "")));
      tokens.set(c.id,t);
      t.forEach(w => {
        if (!index.has(w)) index.set(w,[]);
        if (index.get(w).length < 65) index.get(w).push(c);
      });
    });
    const seen = new Set(), misses = (col.d.tutorLog || []).slice(-600).reverse(), since = Date.now() - 90 * 86400000, lapsed = new Set();
    for (let i = (col.d.revlog || []).length - 1; i >= 0 && lapsed.size < 300; i--) {
      const r = col.d.revlog[i]; if (r.id < since) break;
      if (r.ease === 1 && r.type !== 0 && tokens.has(r.cid) && !lapsed.has(r.cid)) { lapsed.add(r.cid); misses.push({ cid: r.cid, g: 1, m: "" }); }
    }
    misses.forEach(log => {
      const a = col.card[log.cid], ta = tokens.get(log.cid);
      if (!ta || !a || !(log.g === 1 || log.g === 2 || log.m)) return;
      const missed = words(log.m || ""), matches = new Set();
      new Set([...ta,...missed]).forEach(w => {
        const list = index.get(w) || [];
        if (list.length <= 64) list.forEach(c => matches.add(c));
      });
      matches.forEach(b => {
        if (b.nid === a.nid) return;
        const key = [a.id,b.id].sort().join("/");
        if (seen.has(key)) return;
        const tb = tokens.get(b.id);
        let overlap = 0, mentioned = 0;
        tb.forEach(w => { if (ta.has(w)) overlap++; else if (missed.has(w)) mentioned++; });
        const score = overlap/Math.max(1,ta.size+tb.size-overlap) + Math.min(1,mentioned*.6);
        if (score >= .3) { seen.add(key); candidates.push({a,b,score}); }
      });
    });
    const used = new Set();
    return candidates.sort((x,y) => y.score-x.score).filter(p => {
      if (used.has(p.a.id) || used.has(p.b.id)) return false;
      used.add(p.a.id); used.add(p.b.id); return true;
    }).slice(0,20);
  };
  S.contrast = function (doc,pairs) {
    const el = S.modal(doc,"Confusables drill");
    let i = 0;
    function next() {
      const pair = pairs[i++];
      if (!pair) { el.textContent = "Practice complete. Your review dates are unchanged."; return; }
      const a = O.col.renderCard(pair.a), b = O.col.renderCard(pair.b);
      el.innerHTML = '<small>Pair '+i+' / '+pairs.length+' · Possible mix-up</small><h3>How do these differ?</h3><p>1. '+K.esc(a.qText)+'</p><p>2. '+K.esc(b.qText)+'</p><label>Recall both answers and name the difference<textarea></textarea></label>';
      const compare = S.button(el,"Compare answers",() => {
        compare.remove();
        el.querySelector("textarea").readOnly = true;
        [a,b].forEach((card,j) => {
          const p = doc.createElement("p"); p.textContent = (j+1)+". "+card.aText; el.appendChild(p);
        });
        if (O.customSession) S.button(el,"Study both now",() => { el.parentNode.close(); O.customSession(pair.a.odid || pair.a.did,[pair.a.id,pair.b.id],{ practice: true, title: "Mix-up drill" }); });
        S.button(el,"Next pair",next,true);
      },true);
      S.button(el,"Skip pair",next);
    }
    next();
  };
  S.extra = function (panel,row,cards,did,render,selDids) {
    const doc = panel.ownerDocument;
    const previous = panel.querySelector(".sr-chart");
    if (previous) previous.remove();
    const pairs = S.pairs(O.col,cards);
    S.button(row,"Confusables · "+pairs.length,() => S.contrast(doc,pairs)).disabled = !pairs.length;
    const counts = S.calibration(O.col,new Set(cards.map(c => c.id)));
    const chart = doc.createElement("div");
    chart.className = "sr-chart";
    chart.innerHTML = '<h3>Confidence and recall</h3><small>Share of rated attempts recalled (Hard, Good or Easy)</small>'+counts.map(b => {
      const pct = b.n ? Math.round(100*b.correct/b.n) : 0;
      return '<div><span>'+b.level+'</span><span class="sr-track"><i style="width:'+pct+'%"></i></span><span>'+(b.n ? pct+'% · '+b.n : 'No ratings')+'</span></div>';
    }).join("");
    panel.appendChild(chart);
    // Hypercorrection: errors made with high confidence are the ones most worth re-testing.
    if (O.mistakes && O.mistakesSession) {
      const ids = new Set(cards.map(c => c.id));
      const over = O.mistakes({ days: 90 }).filter(m => m.confident && !m.passedToday && ids.has(m.cid));
      const p = doc.createElement("p");
      p.className = "sr-over";
      const sure = counts[0];
      p.textContent = over.length ? over.length + (over.length === 1 ? " card" : " cards") + " you marked Sure and then got wrong." : (sure.n ? "No overconfident misses waiting." : "");
      chart.appendChild(p);
      const b = S.button(chart,"Drill overconfident misses" + (over.length ? " · " + over.length : ""),() => {
        O.mistakesSession(null,{ days: 90, cids: over.map(m => m.cid), confidentOnly: true });
      },true);
      b.disabled = !over.length;
    }
    if (S.spec) S.spec(panel,row,cards,did,render,selDids);
  };
})(typeof window === "undefined" ? globalThis : window);
