(function (G) {
  "use strict";
  const O = G.OSR, K = G.OSRCore, S = O.studyLab, esc = K.esc;
  const clean = text => String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  S.points = text => Array.from(new Set(text.split(/\r?\n/).map(line => line.replace(/^\s*[-*•]\s+/,"").trim()).filter(Boolean)));
  S.coverage = function (col,cards,points) {
    const matches = new Map(), byWord = new Map();
    cards.forEach(c => {
      const n = col.note[c.nid], m = col.d.models[n.mid];
      const spec = clean(K.stripHtml(n.f[m.fields.indexOf("Spec")] || ""));
      if (spec) {
        if (!matches.has(spec)) matches.set(spec,[]);
        matches.get(spec).push(c);
      }
      const cue = clean(K.stripHtml(n.f[0] || ""));
      new Set(cue.split(" ")).forEach(w => {
        if (!byWord.has(w)) byWord.set(w,[]);
        byWord.get(w).push({c,cue});
      });
    });
    return points.map(point => {
      const key = clean(point);
      const found = new Set(matches.get(key) || []);
      // Only match entire phrases when there isn't a structured Spec field.
      const phrase = key.replace(/^(?:\d+ )+/,"");
      if (phrase.length >= 4) (byWord.get(phrase.split(" ")[0]) || []).forEach(x => {
        if ((" "+x.cue+" ").includes(" "+phrase+" ")) found.add(x.c);
      });
      let sum = 0;
      found.forEach(c => { sum += S.prediction(col,c,(S.plan(col,c) || {}).days || 0); });
      return {point,count:found.size,recall:found.size ? Math.round(sum*100/found.size) : null};
    });
  };
  S.spec = function (panel,row,cards,did,render) {
    const doc = panel.ownerDocument, col = O.col, settings = col.d.settings;
    const previous = panel.querySelector(".sr-spec");
    if (previous) previous.remove();
    const points = (settings.specPoints || {})[did] || [];
    const area = doc.createElement("section"); area.className = "sr-spec";
    panel.appendChild(area);
    const data = S.coverage(col,cards,points), gaps = data.filter(x => !x.count).length;
    area.innerHTML = '<div class="sr-row"><h3>Spec coverage'+(points.length ? ' · '+(points.length-gaps)+' / '+points.length : '')+'</h3></div>';
    S.button(area.firstChild,points.length ? "Edit spec" : "Import spec",() => {
      const el = S.modal(doc,"Exam specification");
      el.innerHTML = '<label>One point per line<textarea rows="8"></textarea></label><input type="file" accept=".txt,.md,text/plain"><p role="status"></p>';
      const field = el.querySelector("textarea"), msg = el.querySelector("p");
      field.value = points.join("\n");
      el.querySelector("input").onchange = async e => {
        const file = e.target.files[0]; if (!file) return;
        if (file.size > 100000) { msg.textContent = "Choose a smaller text file."; return; }
        try { field.value = await file.text(); } catch (_) { msg.textContent = "Could not read file."; }
      };
      S.button(el,"Save spec",() => {
        const list = S.points(field.value);
        if (list.length > 500 || field.value.length > 30000 || list.some(p => p.length > 500)) {
          msg.textContent = "Use up to 500 short points and 30,000 characters per deck."; return;
        }
        (settings.specPoints || (settings.specPoints = {}))[did] = list;
        col.touch(); O.save(); el.parentNode.close(); render();
      },true);
    });
    if (data.length) {
      const caption = doc.createElement("small");
      caption.textContent = "Matched by Spec field or phrase in the question. Mean FSRS recall "+(cards.length && S.plan(col,cards[0]) ? "on exam day." : "today.");
      area.appendChild(caption);
    }
    data.forEach(item => {
      const line = doc.createElement("div");
      line.className = "sr-row sr-point"+(item.count ? "" : " gap");
      line.innerHTML = '<div>'+esc(item.point)+'<br><b>'+(item.count ? item.count+' card'+(item.count === 1 ? "" : "s")+' · '+item.recall+'% recall' : 'Gap · No cards')+'</b></div>';
      if (item.count && S.conceptCards) {
        S.button(line,"Concept review",() => {
          const ids = S.conceptCards(col,did,"spec-point",item.point);
          if (ids.length) O.customSession(did,ids,{concept:item.point});
        });
      }
      S.button(line,"Make cards for this point",() => O.go("add",{did,mode:"claude",point:item.point}));
      area.appendChild(line);
    });
  };
  S.verified = (material,quote) => typeof quote === "string" && quote.trim().length > 0 && quote.length <= 900 && material.includes(quote.trim());
  S.source = function (col,did,text) {
    const sources = col.d.sources || (col.d.sources = []);
    const existing = sources.find(s => s.did === did && s.text === text);
    if (existing) return existing;
    const s = {id:String(K.uid()),did,text,name:"Card notes · "+text.slice(0,48)};
    sources.push(s);
    (col.dirty.sources || (col.dirty.sources = {}))[s.id] = 1;
    col.touch();
    return s;
  };
  S.link = function (container,note) {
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
