// Loaded at document start only in the bundled, isolated native tools view.
// Keep rich notes and sync IDs intact. Reconcile only fields edited in Swift.
(function (G) {
  "use strict";
  const kinds = {basic:"Basic",reversed:"Basic (and reversed card)",optional:"Basic (optional reversed card)",
    typein:"Basic (type in the answer)",cloze:"Cloze",io:"Image Occlusion",socratic:"Socratic Card"};
  const byName = new Map(Object.keys(kinds).map(k => [kinds[k],k]));
  const escape = x => G.OSRCore.esc(String(x || "")).replace(/\n/g,"<br>");
  function stable(o) {
    if (o == null) return "null";
    if (!o || typeof o !== "object") return JSON.stringify(o);
    if (Array.isArray(o)) return "["+o.map(stable).join(",")+"]";
    return "{"+Object.keys(o).sort().map(k=>JSON.stringify(k)+":"+stable(o[k])).join(",")+"}";
  }
  function signature(f) {
    const m = f.memory || {};
    return [stable([f.front,f.back,f.noteKind,f.noteFields,f.source,f.extract,f.clozeText,f.mask,f.questionTemplate,f.answerTemplate,f.layout,f.regions]),
      stable([f.days,f.due,f.lapses,m.phase,m.reps,m.step,m.last,m.stability,m.difficulty,f.buriedUntil,f.suspended]),
      stable([f.tags,f.starred]),f.deck];
  }
  function mapSchedule(c,f) {
    const K = G.OSRCore, m = f.memory || {};
    c.type = m.phase || (!f.due ? 0 : f.days ? 2 : 1);
    c.queue = c.type === 3 ? 1 : c.type;
    if (c.type) c.due = c.type === 2 ? K.dayKey(f.due*1000) : Math.floor(f.due);
    if (f.suspended) c.queue = -1;
    else if (f.buriedUntil > Date.now()/1000) { c.queue = -2; c.buriedDay = K.today(); }
    Object.assign(c,{ivl:f.days,left:m.step || 0,reps:m.reps || 0,lapses:f.lapses || 0,
      s:m.stability || null,d:m.difficulty || null,lastReview:m.last || null});
  }
  function images(list) {
    return (list || []).map(data => {
      if (!/^[A-Za-z0-9+/=]+$/.test(data)) return "";
      const mime = data.startsWith("/9j") ? "jpeg" : data.startsWith("R0lG") ? "gif" : data.startsWith("UklG") ? "webp" : "png";
      return '<img src="data:image/'+mime+';base64,'+data+'">';
    }).join("");
  }
  function fields(f,model) {
    const extra = new Map(Object.entries(f.noteFields || {}).map(([k,v])=>[k.toLowerCase(),escape(v)]));
    let front = escape(f.front)+images(f.questionImages), back = escape(f.back)+images(f.answerImages);
    if (f.variant === 1 && /reversed card/.test(f.noteKind)) [front,back] = [back,front];
    const values = {front,back,answer:back,text:escape(f.clozeText),source:escape(f.source),
      "add reverse":f.reverseEnabled ? "y" : ""};
    if (f.mask) {
      values.occlusion = (f.regions || [f.mask]).map((m,i)=>"{{c"+(i+1)+"::image-occlusion:rect:left="+m.x+":top="+m.y+":width="+m.width+":height="+m.height+":oi=1}}").join("");
      values.header = escape(f.front); values.image = images(f.questionImages); values["back extra"] = back;
    }
    return model.fields.map(key=> {
      const name = key.toLowerCase();
      return Object.prototype.hasOwnProperty.call(values,name) ? values[name] : extra.get(name) || "";
    });
  }
  function newNote(col,f,group) {
    const K = G.OSRCore;
    let mid = byName.get(f.noteKind) || "basic";
    if (mid === "cloze" && !f.clozeText || mid === "io" && !f.mask) mid = "basic";
    if (group.length === 1 && ["reversed","optional"].includes(mid)) mid = "basic";
    if (f.noteKind === "Custom text template") {
      mid = "native"+K.uid();
      const keys = Array.from(new Set(["Front","Back","Source"].concat(Object.keys(f.noteFields || {}))));
      col.d.models[mid] = {name:f.layout?.name || "Custom "+mid.slice(-6),fields:keys,tmpls:f.layout?.cards.map(t=>({name:t.name,q:escape(t.question),a:escape(t.answer)})) || [{name:"Recall",
        q:escape(f.questionTemplate || "{{Front}}"),a:escape(f.answerTemplate || "{{Back}}")}]};
    }
    if (!col.d.models[mid]) {
      const stock = "studio"+mid;
      col.d.models[stock] = JSON.parse(JSON.stringify(K.NOTETYPES[mid])); mid = stock;
    }
    const n = {id:K.uid(),mid,f:fields(f,col.d.models[mid]),tags:f.tags || [],mod:K.nowS(),k:0,dirty:1};
    col.d.notes.push(n); col.note[n.id] = n;
    return n;
  }
  function reconcile(input) {
    const K = G.OSRCore;
    const saved = input.tools ? JSON.parse(input.tools) : {};
    const col = new K.Col(saved.d), d = col.d;
    const links = saved.links || {}, eventIDs = saved.eventIDs || {}, marks = saved.marks || {};
    const index = new Map(input.cards.map(f=>[f.id,f]));
    const reverse = new Map(), groups = new Map();
    d.settings = d.settings || {autoSync:false,cardScripts:false};
    d.sources = d.sources || [];
    for (const f of input.cards) {
      const id = f.family || f.id;
      if (!groups.has(id)) groups.set(id,[]);
      groups.get(id).push(f);
    }
    for (const c of d.cards) {
      const key = links[c.id];
      if (key && index.has(key)) reverse.set(key,c);
    }
    const removed = d.cards.filter(c=>links[c.id] && !index.has(links[c.id]));
    if (removed.length) {
      const ids = new Set(removed.map(c=>c.id));
      d.cards = d.cards.filter(c=>!ids.has(c.id));
      col.reindex();
      for (const c of removed) {
        delete links[c.id];
        if (col.note[c.nid] && !col.cardsOf[c.nid]) col.deleteNote(c.nid);
      }
    }
    for (const group of groups.values()) {
      let n = group.map(f=>reverse.get(f.id)).filter(Boolean).map(c=>col.note[c.nid])[0];
      for (const f of group) {
        let c = reverse.get(f.id);
        const prev = marks[f.id] || [], now = signature(f);
        if (!c) {
          if (!n) n = newNote(col,f,group);
          c = col._newCard(n,f.noteKind === kinds.cloze && f.clozeText ? f.variant-1 : group.length > 1 ? f.variant || 0 : 0,col.deckId(f.deck,true));
          links[c.id] = f.id; reverse.set(f.id,c);
        }
        const note = col.note[c.nid];
        if (prev[0] !== now[0]) {
          if (prev.length && !f.fullOnly) {
            const before = JSON.parse(prev[0]);
            if (stable(before[2]) !== stable(f.noteKind) || stable([before[8],before[9],before[10]]) !== stable([f.questionTemplate,f.answerTemplate,f.layout])) {
              const fresh = newNote(col,f,group);
              note.mid = fresh.mid; note.f = fresh.f;
              d.notes.pop(); delete col.note[fresh.id];
            }
            const formatted = fields(f,d.models[note.mid]);
            const previous = fields(Object.assign({},f,{front:before[0],back:before[1],noteFields:before[3],source:before[4],clozeText:before[6],mask:before[7],regions:before[11]}),d.models[note.mid]);
            note.f = note.f.map((v,i)=>formatted[i] !== previous[i] ? formatted[i] : v);
          }
          if (f.extract) note.evidence = {name:f.source || "",id:f.sourceID,passage:f.extract};
          note.fdirty = 1; note.mod = K.nowS(); col.touch(note);
        }
        if (prev[1] !== now[1]) { mapSchedule(c,f); c.dirty = 1; c.mod = K.nowS(); }
        if (prev[2] !== now[2]) {
          note.tags = (f.tags || []).filter(t=>t !== "marked");
          if (f.starred) note.tags.push("marked");
          note.fdirty = 1; col.touch(note);
        }
        if (prev[3] !== f.deck) { c.did = col.deckId(f.deck,true); c.dirty = 1; }
      }
    }
    const eventSet = new Set(Object.values(eventIDs));
    const valid = new Set((input.records || []).map(r=>r.id));
    d.revlog = d.revlog.filter(r=>!eventIDs[r.id] || valid.has(eventIDs[r.id]));
    const times = new Set(d.revlog.map(r=>r.id));
    for (const r of input.records || []) {
      const c = reverse.get(r.cardID);
      if (!c || eventSet.has(r.id)) continue;
      let id = Math.round(r.date*1000);
      while (times.has(id)) id++;
      times.add(id); eventIDs[id] = r.id;
      const detail = (input.details || {})[r.id] || {};
      const phase = r.phase == null ? detail.phase : r.phase;
      d.revlog.push({id,cid:c.id,ease:r.rating+1,ivl:c.ivl || -60,time:Math.round((detail.seconds || 0)*1000),
        type:phase === 2 ? 1 : phase === 3 ? 2 : 0,notFirst:phase === 1 ? 1 : 0,confidence:r.confidence,local:r.id.startsWith("classic-") ? 0 : 1});
      if (r.summary || r.repair) (d.tutorLog || (d.tutorLog=[])).push({cid:c.id,t:id,g:r.rating+1,m:r.repair || r.summary});
    }
    d.revlog.sort((a,b)=>a.id-b.id);
    const readingIDs = new Set((input.readings || []).map(x=>x.id));
    d.sources = d.sources.filter(s=>!s.nativeReading || readingIDs.has(String(s.id)));
    const sources = new Map(d.sources.map(s=>[String(s.id),s]));
    for (const r of input.readings || []) {
      let source = sources.get(r.id);
      if (!source) { source = {id:r.id}; d.sources.push(source); }
      Object.assign(source,{did:col.deckId(r.deck,true),text:r.text,name:r.title,nativeReading:true});
    }
    col.reindex();
    return {col,links,eventIDs,index,initial:new Map(d.cards.map(c=>[c.id,stamp(col,c)])),input};
  }
  function stamp(col,c) {
    const n = col.note[c.nid];
    return [stable([n.mid,n.f,n.tags,col.d.models[n.mid]]),
      stable([c.type,c.queue,c.due,c.ivl,c.left,c.reps,c.lapses,c.s,c.d,c.lastReview,c.odid,c.odue]),
      (col.deck[c.odid || c.did] || {}).name || "Default"];
  }
  function project(state,col) {
    const K = G.OSRCore, d = col.d, marks = Object.create(null), links = {}, eventIDs = {}, cards = [], events = [], seen = new Set();
    for (const c of d.cards) {
      const n = col.note[c.nid], model = d.models[n.mid];
      const id = state.links[c.id] || "tool-"+c.id;
      if (seen.has(id)) throw Error("Duplicate card identifier.");
      seen.add(id); links[c.id] = id;
      const f = Object.assign({id,days:0,due:0,starred:false},state.index.get(id));
      const before = state.index.has(id) && state.initial.get(c.id) || [], now = stamp(col,c);
      f.deck = now[2];
      if (before.length && before[0] === now[0] && before[1] === now[1] && before[2] === now[2]) {
        marks[id] = signature(f);
        continue;
      }
      if (before[0] !== now[0]) {
        const render = col.renderCard(c);
        const plain = s=>K.stripHtml(String(s || "").replace(/<br\s*\/?>/gi,"\n")).trim();
        const get = name=>plain(n.f[model.fields.indexOf(name)]);
        const nativeLayout = n.mid.toString().startsWith("native") && f.layout && model.tmpls.length === f.layout.cards.length &&
          model.tmpls.every((t,i)=>t.q===escape(f.layout.cards[i].question) && t.a===escape(f.layout.cards[i].answer));
        const rich = (!nativeLayout && (!kinds[n.mid] || stable(model.tmpls)!==stable(K.NOTETYPES[n.mid].tmpls))) || model.io ||
          n.f.some(v=>/<img|\[sound:|<audio|<video/i.test(v));
        f.front = !rich && get("Front") || render.qText || "Rich card";
        f.back = !rich && (get("Answer") || get("Back")) || render.aText || "Open in full reviewer";
        if (!rich) {
          f.family = f.family || "tool-note-"+n.id;
          f.variant = c.ord || 0;
          if (model.cloze) {
            f.clozeText = get("Text");
            f.variant++;
          } else if (n.mid === "optional" || n.mid === "reversed") {
            f.reverseEnabled = n.mid === "reversed" || !!get("Add Reverse");
            if (c.ord === 1) [f.front,f.back] = [f.back,f.front];
          }
        } else {
          delete f.layout; delete f.questionTemplate; delete f.answerTemplate;
        }
        f.fullOnly = !!rich;
        f.noteKind = kinds[n.mid] || "Custom text template";
        f.tags = n.tags || []; f.starred = f.tags.includes("marked");
        f.noteFields = Object.fromEntries(model.fields.map((k,i)=>[k,plain(n.f[i])]).filter(([k,v])=>v && !["Front","Answer","Back","Image","Occlusion"].includes(k)));
        if (get("Source")) f.source = get("Source");
        if (n.evidence) { f.extract = n.evidence.passage; f.sourceID = String(n.evidence.id || ""); }
      }
      if (before[1] !== now[1]) {
        const due = c.odid ? c.odue : c.due;
        f.due = !c.type ? 0 : c.queue === 1 || due > 2900000 ? Math.max(0,due || 0) : Math.max(0,(due || 0)*86400+14400);
        if (c.type && due <= 2900000 && c.queue !== 1) f.due += new Date(f.due*1000).getTimezoneOffset()*60;
        f.days = Math.max(0,Math.min(36500,c.ivl || 0)); f.lapses = c.lapses || 0;
        f.suspended = c.queue === -1; f.buriedUntil = K.isBuried(c,K.today()) ? K.dayEndS() : null;
        f.memory = c.type ? {phase:c.type,stability:c.s || 0,difficulty:c.d || 5,last:c.lastReview || 0,reps:c.reps || 0,step:Math.min(1,Math.max(0,c.left || 0))} : null;
      }
      marks[id] = signature(f);
      if (!before.length || before.some((v,i)=>v!==now[i])) cards.push(f);
    }
    const tutors = new Map((d.tutorLog || []).map(t=>[t.cid,t]));
    for (const r of d.revlog) {
      if (!links[r.cid] || r.ease < 1 || r.ease > 4 || r.type > 3) continue;
      const id = state.eventIDs[r.id] || "tool-review-"+r.id;
      eventIDs[r.id] = id;
      if (state.eventIDs[r.id]) continue;
      const t = tutors.get(r.cid), near = t && Math.abs(t.t-r.id)<60000;
      events.push({id,cardID:links[r.cid],date:r.id/1000,rating:r.ease-1,phase:r.type === 0 ? (r.notFirst ? 1 : 0) : r.type === 2 ? 3 : 2,
        confidence:r.confidence,seconds:(r.time || 0)/1000,assisted:false,summary:near ? String(t.m || "") : "",repair:""});
    }
    const remove = Array.from(state.index.keys()).filter(k=>!seen.has(k));
    const prior = new Map((state.input.readings || []).map(r=>[r.id,r]));
    const readings = [];
    for (const s of d.sources || []) {
      if (!s.text?.trim()) continue;
      const id = String(s.id), old = prior.get(id);
      prior.delete(id);
      const deck = (col.deck[s.did] || {}).name || "Default", title = s.name || "Source";
      s.nativeReading = true;
      if (old && old.deck === deck && old.title === title && old.text === s.text) continue;
      readings.push({...{source:"",priority:3,due:0,added:Date.now()/1000},...old,
        id,title,deck,text:s.text,cursor:old && old.text === s.text ? old.cursor : 0});
    }
    const removeReadings = Array.from(prior.keys());
    return {cards,events,remove,readings,removeReadings,tools:JSON.stringify({d,marks,links,eventIDs})};
  }
  G.CollectionTools = {reconcile,project};
})(typeof window === "undefined" ? globalThis : window);

(function(G) {
  if (!G.document) return;
  const api = G.CollectionTools;
  api.open = function(raw,route,deck,preferences) {
    const O = G.OSR, store = G.OSRStore;
    const state = api.reconcile(JSON.parse(raw)), d = state.col.d;
    const did = state.col.deckId(deck,false) || d.conf.curDeck || d.decks[0].id;
    if (state.col.deck[did]) d.conf.curDeck = did;
    if (!state.input.tools) {
      Object.assign(d.dconf[0],{retention:preferences.retention,newPerDay:preferences.newLimit,revPerDay:preferences.reviewLimit,w:preferences.weights});
      d.settings.examDates = {}; d.settings.specPoints = {};
      d.decks.forEach(x=>{
        const day = preferences.examDays[x.name], spec = preferences.specs[x.name];
        if (day) d.settings.examDates[x.id] = new Date(day*86400000).toISOString().slice(0,10);
        if (spec) d.settings.specPoints[x.id] = spec.split(/\r?\n/).filter(Boolean);
      });
    }
    G.OSR_NO_AUTOSYNC = true;
    // Leave metered discovery to an explicit connection or sync action.
    if (G.OSRSync && d.settings.syncMethod !== "colpkg") {
      const proto = G.OSRSync.prototype, connect = proto.connect;
      proto.connect = function() {
        proto.connect = connect;
        this.state = "unreachable";
        this.note = "Connect when you are ready to sync.";
        return Promise.resolve(false);
      };
    }
    d.settings.autoSync = false;
    d.settings.cardScripts = false;
    store.load = function(ready) {
      store.S.mode = "local";
      ready({d});
      return Promise.resolve({mode:"local"});
    };
    // Collections are committed to SQLite by the native host. Never touch legacy collection storage.
    let changed = false;
    store.flush = store.save = store.saveAll = function(){ changed = true; };
    O.storageNote = () => "Use Save and close to commit to your native library.";
    const go = O.go;
    O.go = function(page,args) {
      O.go = go;
      if (preferences.edit || preferences.queue?.length) {
        const ids = new Map(O.col.d.cards.map(c=>[state.links[c.id],c]));
        const edit = ids.get(preferences.edit);
        if (edit && route === "browse") return go("browse",{q:"nid:"+edit.nid,edit:edit.id});
        const queue = (preferences.queue || []).map(id=>ids.get(id)).filter(Boolean);
        if (route === "home" && queue.length) {
          return O.customSession(did,queue.map(c=>c.id),!!preferences.practice);
        }
      }
      const selected = {packages:["import",{}],sources:["add",{mode:"sources",did}],make:["add",{mode:"claude",did}],details:["stats",{view:"details"}]}[route];
      return selected ? go(selected[0],selected[1]) : go(route || page,{did});
    };
    api.snapshot = () => {
      if (!O.col || O.sync && O.sync.busy) throw Error("Finish the current sync before saving.");
      return JSON.stringify(api.project(state,O.col));
    };
    api.route = function(page) {
      if (page === "packages") O.go("import",{});
      else if (page === "sources" || page === "make") O.go("add",{mode:page === "sources" ? "sources" : "claude",did:O.col.d.conf.curDeck});
      else if (page === "details") O.go("stats",{view:"details"});
      else O.go(page,{did:O.col.d.conf.curDeck});
    };
    api.dirty = () => changed;
    O.boot();
    return true;
  };
})(typeof window === "undefined" ? globalThis : window);
