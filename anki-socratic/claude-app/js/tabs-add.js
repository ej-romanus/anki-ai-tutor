/* Socratic Review — the Add screen: write a note, Make with AI and Sources.
   Split out of tabs.js, which loads first and shares its helpers as T._ (H);
   pages.js loads this on the home and tab pages. */
(function (W) {
  "use strict";
  var T = W.OSRTabs, H = T && T._; if (!H || !H.O) return;
  var O = H.O, K = O.K, esc = K.esc, col = H.col;
  var $ = H.$, $$ = H.$$, el = H.el, plural = H.plural, deckOptions = H.deckOptions, save = H.save, TABS = H.TABS, modelLabel = H.modelLabel,
    editorToolbar = H.editorToolbar, wireEditor = H.wireEditor, fieldsHtml = H.fieldsHtml, readFields = H.readFields, tagBox = H.tagBox,
    dupeWatch = H.dupeWatch;


  // ------------------------------------------------------------ Add
  /** @type {{ mid: any, did: any, tags: string, sticky: Record<string, any>, [more: string]: any }} */
  var addState = { mid: null, did: null, tags: "", sticky: {} };
  var draftKey = "osr:add-draft:v1";
  try {
    var draft = JSON.parse(W.sessionStorage.getItem(draftKey));
    if (draft && draft.sticky && draft.mid && col().d.models[draft.mid]) addState = draft;
  } catch (e) {}
  function rememberDraft() {
    try { W.sessionStorage.setItem(draftKey, JSON.stringify(addState)); }
    catch (e) { if (!T.warnedDraft) T.toast("Draft kept only while this page stays open."); T.warnedDraft = true; }
  }
  TABS.add = function (/** @type {HTMLElement} */ body, args, tools) {
    var c = col(), s = O.settings();
    if (O.addCopy) {
      // Create Copy: the note's type, deck, fields and tags, ready to change
      var cp = O.addCopy; O.addCopy = null;
      addState.mid = cp.mid; addState.did = cp.did; addState.tags = cp.tags; addState.sticky[cp.mid] = cp.f.slice();
      args = Object.assign({}, args, { did: cp.did });
    }
    // a newcomer starts with two fields, not the ten of a Socratic Card
    addState.mid = addState.mid || s.lastMid || (c.d.notes.length > 50 ? "socratic" : "basic");
    if (!c.d.models[addState.mid]) addState.mid = "socratic";
    addState.did = args.did || addState.did || c.d.conf.curDeck;
    if (!c.deck[addState.did]) addState.did = (c.d.decks[0] || {}).id;
    tools.innerHTML = '<div class="osr-seg" role="tablist"><button type="button" role="tab" data-m="write" class="on">Write</button><button type="button" role="tab" data-m="claude">Make with AI</button><button type="button" role="tab" data-m="sources">Sources</button></div>';
    $$("[data-m]", tools).forEach(function (b) { b.onclick = function () { $$("[data-m]", tools).forEach(function (x) { x.classList.toggle("on", x === b); }); show(b.dataset.m); }; });
    function show(m) { if (T.captureDraft) T.captureDraft(); T.captureDraft = null; body.innerHTML = ""; ({ write: addWrite, claude: addClaude, sources: addSources })[m](body); }
    show(args.mode || "write");
    if (args.mode) $$("[data-m]", tools).forEach(function (x) { x.classList.toggle("on", x.dataset.m === args.mode); });
  };
  function addWrite(body) {
    var c = col(), m = c.d.models[addState.mid];
    var pins = (addState.pins = addState.pins || {})[addState.mid] = addState.pins[addState.mid] || {};
    var io = m.io && T.ioEditor;
    body.innerHTML = '<div class="osr-card-panel osr-add"><div class="osr-row">' +
      '<label class="osr-field"><span>Type</span><select data-x="mid">' + c.models().map(function (x) { return '<option value="' + esc(x.key) + '"' + (x.key === addState.mid ? " selected" : "") + ">" + esc(x.m.name) + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(addState.did) + "</select></label></div>" +
      (io ? '<div data-x="io"></div>' : "") +
      editorToolbar() + '<div data-x="fields">' + fieldsHtml(m, addState.sticky[addState.mid], pins) + "</div>" +
      '<label class="osr-field"><span>Tags</span><input type="text" data-x="tags" value="' + esc(addState.tags) + '" placeholder="space-separated" autocomplete="off"></label>' +
      '<div class="osr-actions"><span class="dim small" data-x="hint">' + (m.cloze && !io ? "Select text and press " + esc(H.keyLabel("Ctrl+Shift+C")) + " to hide it." : "") + '</span><span class="osr-dupe" data-x="dupe" role="status"></span><button type="button" class="osr-btn primary" data-x="add">Add <kbd>' + esc(H.keyLabel("Ctrl+Enter")) + '</kbd></button></div></div>' +
      '<section class="osr-card-panel"><h3>Added just now</h3><ul class="osr-recent" data-x="recent"><li class="dim">Nothing yet.</li></ul></section>';
    wireEditor(body);
    tagBox($('[data-x="tags"]', body));
    dupeWatch(body, function () { return addState.mid; });
    /** @type {any} */ var ioEd = null;
    if (io) {
      $$(".osr-fieldrow", body).forEach(function (r, i) { if (i < 2) r.hidden = true; });
      ioEd = T.ioEditor($('[data-x="io"]', body), addState.occlusion || {});
    }
    var type = addState.mid;
    function capture() {
      if (!$(".osr-add", body)) return;
      addState.sticky[type] = readFields(body);
      addState.tags = $('[data-x="tags"]', body).value;
      if (ioEd) addState.occlusion = ioEd.value();
      rememberDraft();
    }
    T.captureDraft = capture;
    body.addEventListener("input", capture, { signal: body._edAbort.signal });
    $$("[data-pin]", body).forEach(function (b) { b.onclick = function () { var i = +b.dataset.pin; pins[i] = !pins[i]; b.classList.toggle("on", pins[i]); b.setAttribute("aria-pressed", pins[i]); capture(); }; });
    $('[data-x="mid"]', body).onchange = function (e) { capture(); addState.mid = e.target.value; rememberDraft(); O.settings().lastMid = addState.mid; addWrite(body); };
    $('[data-x="did"]', body).onchange = function (e) { addState.did = +e.target.value; capture(); };
    $('[data-x="tags"]', body).oninput = function (e) { addState.tags = e.target.value; };
    function add() {
      var f = readFields(body);
      if (ioEd) { var r = ioEd.value(); if (!r.image) { T.toast("Choose an image first."); return; } if (!r.occl) { T.toast("Draw at least one box over the image."); return; } f[0] = r.occl; f[1] = '<img src="' + esc(r.image) + '">'; }
      if (!K.stripHtml(f[0]).trim() && !/<img/i.test(f[0])) { T.toast("The first field is empty."); $(".osr-fld", body).focus(); return; }
      if (m.cloze && !/\{\{c\d+::/.test(f.join(" "))) { T.toast("A cloze note needs at least one {{c1::…}}."); return; }
      // a question with a Command field gets its command word when left empty
      var ci = m.fields.indexOf("Command"), fi0 = m.fields.indexOf("Front");
      if (ci >= 0 && fi0 >= 0 && !K.stripHtml(f[ci] || "").trim()) f[ci] = K.commandWord(f[fi0]);
      var tags = addState.tags.split(/\s+/).filter(Boolean);
      var n = c.addNote(addState.mid, f, addState.did, tags);
      if (!c.cardsOf[n.id] || !c.cardsOf[n.id].length) { T.toast("That note made no cards; check the fields."); c.deleteNote(n.id, true); return; }
      save();
      var li = el('<li><span>' + esc(K.stripHtml(ioEd ? f[2] || "Image occlusion" : f[0]).slice(0, 90) || "Image") + '</span><span class="dim">' + plural(c.cardsOf[n.id].length, "card") + "</span></li>");
      li.style.cursor = "pointer"; li.onclick = function () { O.go("browse", { q: "nid:" + n.id, edit: c.cardsOf[n.id][0].id }); };
      var rl = $('[data-x="recent"]', body); if (rl.querySelector(".dim:only-child")) rl.innerHTML = ""; rl.insertBefore(li, rl.firstChild);
      var keep = addState.sticky[addState.mid] = [];
      $$(".osr-fld", body).forEach(function (x, i) { if (pins[i]) keep[i] = f[i]; else x.innerHTML = ""; });
      $$(".osr-htmled", body).forEach(function (x) { x.parentNode.removeChild(x); });
      if (ioEd) ioEd.reset(true);
      capture();
      $('[data-x="dupe"]', body).textContent = "";
      var first = $$(".osr-fld", body).filter(function (x, i) { return !pins[i] && !x.closest("[hidden]"); })[0] || $(".osr-fld", body);
      first.focus();
      T.toast("Added.");
    }
    $('[data-x="add"]', body).onclick = add;
    body.addEventListener("keydown", function (e) { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); add(); } }, { signal: body._edAbort.signal });
    setTimeout(function () { var f = $$(".osr-fld", body).filter(function (x) { return !x.closest("[hidden]"); })[0]; if (f && !io && !W.matchMedia("(pointer: coarse)").matches) f.focus(); }, 30);
  }

  // ---- Make with AI
  function genPrompt(material, /** @type {number} */ n, /** @type {string} */ deckName, /** @type {string[]} */ existing, style, /** @type {boolean} */ topic) {
    return "You write spaced-repetition flashcards for a student, to be reviewed with a Socratic tutor.\n" +
      O.studyLab.rules + "\n" +
      "Write " + n + " cards from the material below. Rules:\n" +
      "- For every card include passage, an exact continuous quote from MATERIAL supporting the answer (up to 900 characters).\\n" +
      "- One idea per card. The front is a question that makes the student retrieve or reason, not recognise; prefer why/how/what-happens-if over bare definitions where the material supports it.\n" +
      "- The answer is the shortest complete answer (one sentence or a short phrase). The elaboration (optional, under 30 words) gives the reason or link that makes it stick.\n" +
      (topic ? "" : "- Use only what the material states or directly implies. Never invent figures, names, dates or claims. If the material can't support " + n + " good cards, write fewer.\n") +
      "- No duplicates of each other or of the existing cards listed. No cards about the material's formatting or authors.\n" +
      "- command: the exam command word the question asks with (State, Describe, Explain, Compare, Evaluate, Calculate, Suggest, …); write the front so it fits that word.\n" +
      "- spec: the specification point or heading the card tests, copied from the material when it gives one (e.g. \"(c) (i) factors affecting membrane permeability\"), else \"\".\n" +
      "- steps: for answers worth several marks, the separate marking points (2–6 short items, in order); else [].\n" +
      (style ? "- The student asks: " + style + "\n" : "") +
      "Deck: " + deckName + "\n" + (existing.length ? "Existing cards (don't repeat):\n" + existing.join("\n") + "\n" : "") +
      "\nMATERIAL\n" + material +
      '\n\nReply with JSON only: {"cards":[{"front":"...","answer":"...","passage":"...","elaboration":"...","command":"Explain","spec":"...","steps":["..."],"tags":["..."]}]}';
  }
  // A Socratic Card's fields in its note type's order, by name.
  function socraticFields(/** @type {OSRCol} */ c, by) { return c.d.models.socratic.fields.map(function (n) { return by[n] || ""; }); }
  function addClaude(body) {
    var c = col(), srcs = O.sourcesFor(addState.did);
    body.innerHTML = '<div class="osr-card-panel"><div class="osr-row"><label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(addState.did) + "</select></label>" +
      '<label class="osr-field narrow"><span>Cards</span><input type="number" min="1" max="40" value="10" data-x="n"></label></div>' +
      '<label class="osr-field"><span>From</span><select data-x="from"><option value="text">The text below</option><option value="topic">Topic only · unverified</option>' + srcs.map(function (s) { return '<option value="' + esc(s.id) + '">Source: ' + esc(s.name) + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-field" data-x="textf"><span>Notes or a passage</span><textarea rows="7" data-x="text" placeholder="Paste supporting notes. Adding cards also saves this text in deck Sources."></textarea></label>' +
      '<label class="osr-field"><span>Anything to focus on (optional)</span><input type="text" data-x="style" placeholder="e.g. mechanisms, not dates"></label>' +
      '<div class="osr-actions"><span class="dim small">' + esc(modelLabel()) + ' · change the model in Settings</span><button type="button" class="osr-btn primary" data-x="go">Make cards</button></div></div><div data-x="out"></div>';
    var from = $('[data-x="from"]', body);
    var point = T.args && T.args.did === addState.did && T.args.point;
    var points = T.args && T.args.did === addState.did && Array.isArray(T.args.points) && T.args.points.length ? T.args.points : null;
    if (points && points.length === 1) { point = points[0]; points = null; }
    if (points) {
      $('[data-x="style"]',body).value = "Cover each of these specification points with at least one card, and set each card's spec to the point it covers: " + points.join("; ");
      if (srcs.length) { from.value = srcs[0].id; $('[data-x="textf"]',body).hidden = true; }
    } else if (point) {
      $('[data-x="style"]',body).value = "Cover this specification point: " + point;
      if (srcs.length) { from.value = srcs[0].id; $('[data-x="textf"]',body).hidden = true; }
    }
    from.onchange = function () { $('[data-x="textf"]', body).hidden = from.value !== "text" && from.value !== "topic"; };
    $('[data-x="did"]', body).onchange = function (e) { addState.did = +e.target.value; addClaude(body); };
    $('[data-x="go"]', body).onclick = function () {
      var btn = this, n = Math.max(1, Math.min(40, +$('[data-x="n"]', body).value || 10)), /** @type {any} */ material;
      var topic = from.value === "topic";
      if (topic || from.value === "text") material = $('[data-x="text"]', body).value.trim();
      else { var s = srcs.filter(function (x) { return x.id === from.value; })[0]; material = s ? s.text : ""; }
      if (!material) { T.toast(from.value === "text" ? "Paste something to make cards from." : "That source's text isn't loaded yet."); return; }
      var selectedSource = s, generatedDid = addState.did;
      material = material.slice(0,60000);
      var ids = c.subtreeIds(addState.did), /** @type {string[]} */ existing = [];
      c.d.cards.forEach(function (x) { if (ids[x.did] && existing.length < 80 && x.ord === 0) existing.push("- " + K.stripHtml(c.note[x.nid].f[0]).slice(0, 120)); });
      btn.disabled = true; btn.textContent = "Writing cards…";
      var out = $('[data-x="out"]', body); out.innerHTML = '<p class="dim osr-pad">Preparing cards from your material. This can take half a minute.</p>';
      O.ask(genPrompt(material.slice(0, 60000), n, c.deck[addState.did].name, existing, $('[data-x="style"]', body).value.trim(), topic), "complex").then(function (r) {
        btn.disabled = false; btn.textContent = "Make cards";
        var cards = (r.cards || []).filter(function (x) { return x && x.front && x.answer && (topic || O.studyLab.verified(material,x.passage)); });
        if (!cards.length) { out.innerHTML = '<p class="osr-pad">No matching source quotes. Provide notes with enough detail and retry.</p>'; return; }
        out.innerHTML = '<div class="osr-card-panel"><h3>' + plural(cards.length, "card") + ' to review</h3><p class="dim small">Untick any you don\'t want. Click a field to edit it.</p><ul class="osr-gen">' +
          cards.map(function (x, i) {
            var warnings = O.studyLab.lint(x.front,x.answer,existing.map(function (q) { return q.slice(2); }).concat(cards.filter(function (_,j) { return j !== i; }).map(function (y) { return y.front; })));
            var extra = (warnings.length ? '<b style="color:var(--rf-hard)">' + esc(warnings.join(" · ")) + '</b> ' : '') + (x.command ? '<span class="osr-chip">' + esc(x.command) + "</span> " : "") + (x.spec ? esc(x.spec) + " " : "") + (x.steps && x.steps.length ? "· " + plural(x.steps.length, "step") : "");
            return '<li><label class="osr-check"><input type="checkbox" ' + (warnings.length ? "" : "checked") + ' data-i="' + i + '"></label><div>' + (extra ? '<div class="dim small">' + extra + "</div>" : "") + '<details><summary>Supporting passage</summary>' + esc(topic ? "Topic only. Check this answer independently." : x.passage) + '</details><div class="osr-g-f" contenteditable="true">' + esc(x.front) + '</div><div class="osr-g-a" contenteditable="true">' + esc(x.answer) + '</div><div class="osr-g-e dim" contenteditable="true">' + esc(x.elaboration || "") + "</div></div></li>";
          }).join("") + '</ul><div class="osr-actions"><button type="button" class="osr-btn primary" data-x="keep">Add the ticked cards</button></div></div>';
        $('[data-x="keep"]', out).onclick = function () {
          var k = 0;
          $$(".osr-gen li", out).forEach(function (li, i) {
            if (!$("input", li).checked) return;
            if (!topic && !selectedSource) selectedSource = O.studyLab.source(c,generatedDid,material);
            var f = socraticFields(c, { Source:topic ? "Unverified topic" : esc(selectedSource.name), Front: $(".osr-g-f", li).innerHTML, Answer: $(".osr-g-a", li).innerHTML, Elaboration: $(".osr-g-e", li).innerHTML,
              Spec: esc(point || cards[i].spec || ""), Command: esc(cards[i].command || K.commandWord($(".osr-g-f", li).innerHTML)),
              Steps: (cards[i].steps || []).filter(Boolean).map(function (p) { return esc(String(p)); }).join("<br>") });
            var note = c.addNote("socratic", f, generatedDid, (cards[i].tags || []).map(function (t) { return String(t).replace(/\s+/g, "_"); }).concat(["claude"]));
            if (!topic) note.evidence = { id:selectedSource.id, name:selectedSource.name, passage:cards[i].passage.trim() };
            k++;
          });
          save(); T.toast(plural(k, "card") + " added to " + c.deck[addState.did].name + ".");
          out.innerHTML = "";
        };
      }, function (/** @type {Event} */ e) { btn.disabled = false; btn.textContent = "Make cards"; out.innerHTML = '<p class="osr-pad err">' + esc(O.askError(e)) + "</p>"; });
    };
  }
  function addSources(body) {
    var c = col(), srcs = O.sourcesFor(addState.did);
    body.innerHTML = '<div class="osr-card-panel"><p class="dim">Sources are your notes for a deck. The tutor uses them when it questions you, and the card maker can use them. Sources on a parent deck apply to its subdecks.</p>' +
      '<div class="osr-row"><label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(addState.did) + "</select></label></div>" +
      '<ul class="osr-srcs">' + (srcs.length ? srcs.map(function (s) { return '<li><div><b>' + esc(s.name) + '</b><span class="dim small">' + esc(c.deck[s.did] ? c.deck[s.did].name : "") + " · " + ((s.text || "").length / 1000).toFixed(1) + 'k characters</span></div><button type="button" class="osr-btn" data-del="' + esc(s.id) + '">Remove</button></li>'; }).join("") : '<li class="dim">No sources for this deck yet.</li>') + "</ul></div>" +
      '<div class="osr-card-panel"><h3>Add a source</h3><label class="osr-field"><span>Name</span><input type="text" data-x="name" placeholder="e.g. Lecture 4: membrane potentials"></label>' +
      '<label class="osr-field"><span>Text</span><textarea rows="8" data-x="text" placeholder="Paste notes here, or choose a text file."></textarea></label>' +
      '<div class="osr-actions"><label class="osr-btn"><input type="file" accept=".txt,.md,.csv,.html,.htm,.srt,.vtt,text/*,image/*,audio/*,video/*" data-x="file" hidden>Choose a file, photo or recording…</label><button type="button" class="osr-btn primary" data-x="add">Add source</button><span class="dim small" data-x="fstat"></span></div></div>';
    $('[data-x="did"]', body).onchange = function (e) { addState.did = +e.target.value; addSources(body); };
    $('[data-x="file"]', body).onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      var talk = O.studyLab && O.studyLab.isRecording && O.studyLab.isRecording(f), stat = $('[data-x="fstat"]', body);
      if (f.size > 3e6 && !talk) { T.toast("That file is too big; paste the part you need."); return; }
      // transcripts and page photos go through the same reader as Incremental reading
      var read = !/\.html?$/i.test(f.name) && O.studyLab && O.studyLab.importSourceFile ? O.studyLab.importSourceFile(f, stat) : O.readTextFile(f);
      read.then(function (/** @type {string} */ t) {
        if (/\.html?$/i.test(f.name)) t = K.stripHtml(t.replace(/<(br|p|div|li|h\d)[^>]*>/gi, "\n$&"));
        $('[data-x="text"]', body).value = t; if (!$('[data-x="name"]', body).value) $('[data-x="name"]', body).value = f.name.replace(/\.[^.]+$/, ""); stat.textContent = "";
      }, function (/** @type {Error} */ err) { stat.textContent = ""; T.toast(err.message, "error"); });
    };
    $('[data-x="add"]', body).onclick = function () {
      var name = $('[data-x="name"]', body).value.trim() || "Notes", text = $('[data-x="text"]', body).value.trim();
      if (!text) { T.toast("Add some text first."); return; }
      var s = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), did: addState.did, name: name.slice(0, 120), text: text.slice(0, 400000) };
      (c.d.sources = c.d.sources || []).push(s); c.dirty.sources = c.dirty.sources || {}; c.dirty.sources[s.id] = 1; c.touch(); save();
      T.toast("Source added."); addSources(body);
    };
    $$("[data-del]", body).forEach(function (b) {
      b.onclick = function () {
        c.d.sources = (c.d.sources || []).filter(function (s) { return s.id !== b.dataset.del; });
        c.dirty.sources = c.dirty.sources || {}; c.dirty.sources[b.dataset.del] = "delete"; c.touch(); save(); addSources(body);
      };
    });
  }

  // for the screen files after this one
  Object.assign(H, { addState: addState });
})(window);
