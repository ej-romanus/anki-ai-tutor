/* Socratic Review — the rest of Anki's desktop tools, in the same views as
   tabs.js: the note type manager (fields, card templates, styling), Change
   Note Type, the image occlusion editor, filtered decks, moving decks, and
   the full deck options page with the FSRS optimizer and helper tools. */
(function (W) {
  "use strict";
  var O = W.OSR, T = W.OSRTabs; if (!O || !T || !T._) return;
  var K = O.K, esc = K.esc, D = W.document, H = T._;
  var $ = H.$, $$ = H.$$, el = H.el, plural = H.plural, modal = H.modal, closeModal = H.closeModal, ask = H.ask, menu = H.menu, save = H.save, TABS = H.TABS;
  var col = function () { return /** @type {OSRCol} */ (O.col); };
  H.TITLES.notetypes = "Note types";
  function err(e) { T.toast(e && e.message ? e.message : String(e), "error"); }
  /** @param {any=} attrs */ function sel(/** @type {string} */ name, opts, cur, attrs) {
    return '<select data-k="' + name + '"' + (attrs || "") + ">" + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>";
  }

  // ============================================================ image occlusion editor
  // Draw boxes or ellipses over a picture; each shape (or group) becomes a
  // card. Writes Anki's own format: {{c1::image-occlusion:rect:left=…}}.
  var SHAPE_RE = /\{\{c(\d+)::image-occlusion:([a-z]+)((?::[a-z]+=[^:}]*)*)\}\}/g;
  function parseOccl(/** @type {string} */ text) {
    var out = [], m; SHAPE_RE.lastIndex = 0;
    while ((m = SHAPE_RE.exec(text || ""))) {
      var p = /** @type {Record<string, any>} */ ({}); m[3].split(":").filter(Boolean).forEach(function (kv) { var i = kv.indexOf("="); p[kv.slice(0, i)] = kv.slice(i + 1); });
      if (m[2] === "rect" || m[2] === "ellipse") {
        // Anki gives an ellipse its radii (rx, ry) from the top-left corner
        var ell = m[2] === "ellipse" && p.rx != null;
        out.push({ ord: +m[1], type: m[2], left: +p.left || 0, top: +p.top || 0, width: ell ? 2 * (+p.rx || 0) : +p.width || 0, height: ell ? 2 * (+p.ry || 0) : +p.height || 0, oi: p.oi, label: p.label || "" });
      }
      else out.push({ ord: +m[1], type: m[2], raw: m[0] });
    }
    return out;
  }
  function f4(x) { var s = (Math.round(Math.max(0, Math.min(1, x)) * 10000) / 10000).toString(); return s.replace(/^0(?=\.)/, ""); }
  T.ioEditor = function (box, init) {
    var st = { image: init.image || null, url: null, shapes: parseOccl(init.occl), tool: "rect", sel: {}, mode: "1" };
    var first = st.shapes.filter(function (s) { return s.oi != null; })[0]; if (first) st.mode = first.oi === "1" ? "1" : "0";
    box.innerHTML = '<div class="osr-ioed"><div class="osr-ioed-bar">' +
      '<label class="osr-btn"><input type="file" accept="image/*" data-x="pick" hidden>' + (st.image ? "Change image…" : "Choose image…") + "</label>" +
      '<div class="osr-seg small" role="radiogroup" aria-label="Shape"><button type="button" data-tool="rect" class="on" title="Rectangle (R)">&#9645; Box</button><button type="button" data-tool="ellipse" title="Ellipse (E)">&#9711; Ellipse</button><button type="button" data-tool="select" title="Select and move (V)">&#8598; Select</button></div>' +
      '<button type="button" class="osr-btn" data-x="group" title="Hide the selected shapes together on one card (G)">Group</button><button type="button" class="osr-btn" data-x="ungroup" title="One card per selected shape (Shift+G)">Ungroup</button><button type="button" class="osr-btn" data-x="del" title="Delete the selected shapes (Delete)">Delete</button>' +
      '<label class="osr-field inline"><span>Mode</span>' + sel("mode", [["1", "Hide all, guess one"], ["0", "Hide one, guess one"]], st.mode) + "</label>" +
      '<label class="osr-field inline osr-ioed-label"><span>Label</span><input type="text" data-x="label" placeholder="What the box hides" autocomplete="off" disabled title="The name under the selected box: shown on the answer side, and what the tutor asks for"></label></div>' +
      '<div class="osr-ioed-stage" data-x="stage" tabindex="0" aria-label="Image: drag to draw a box over each label"><p class="dim osr-pad">Choose, paste or drop an image, then drag over each label to hide it.</p></div>' +
      '<p class="dim small" data-x="info"></p></div>';
    var stage = $('[data-x="stage"]', box);
    function load(/** @type {string} */ name) {
      st.image = name;
      O.mediaUrl(name).then(function (u) { st.url = u; draw(); });
    }
    function draw() {
      if (!st.url) { if (st.image) stage.innerHTML = '<p class="dim osr-pad">' + esc(st.image) + " isn’t in this browser yet. Sync with Anki once to bring the media over.</p>"; return; }
      // keep the image while shapes move: rebuilding it decoded the whole picture on every pointer move
      var wrap = $(".osr-ioed-wrap", stage);
      if (!wrap || wrap.dataset.url !== st.url) {
        stage.innerHTML = '<div class="osr-ioed-wrap"><img src="' + esc(st.url) + '" alt="" draggable="false"></div>';
        wrap = $(".osr-ioed-wrap", stage); wrap.dataset.url = st.url;
      } else $$(".osr-ioed-shape", wrap).forEach(function (x) { x.remove(); });
      st.shapes.forEach(function (s, i) {
        if (s.raw) return;
        var d = el('<div class="osr-ioed-shape ' + s.type + (st.sel[i] ? " sel" : "") + '" data-i="' + i + '"><b>' + s.ord + '</b>' + (s.label ? '<span class="osr-ioed-lab">' + esc(s.label) + "</span>" : "") + '<i class="osr-ioed-h" data-h="1"></i></div>');
        d.style.left = s.left * 100 + "%"; d.style.top = s.top * 100 + "%"; d.style.width = s.width * 100 + "%"; d.style.height = s.height * 100 + "%";
        wrap.appendChild(d);
      });
      var n = st.shapes.filter(function (s) { return !s.raw; }).length, ords = /** @type {Record<string, any>} */ ({}), kept = st.shapes.length - n;
      st.shapes.forEach(function (s) { ords[s.ord] = 1; });
      $('[data-x="info"]', box).textContent = n ? plural(Object.keys(ords).length, "card") + " from " + plural(n, "shape") + (kept ? " (and " + kept + " shapes drawn in Anki, kept as they are)" : "") + ". Click a shape to select it; drag to move; drag its corner to resize. Give each box a label so the answer side and the tutor can name it." : "";
      // the label box follows the selection
      var li = $('[data-x="label"]', box), ix = selIdx().filter(function (j) { return !st.shapes[j].raw; });
      li.disabled = !ix.length;
      if (D.activeElement !== li) {
        var labs = ix.map(function (j) { return st.shapes[j].label || ""; }), same = labs.every(function (x) { return x === labs[0]; });
        li.value = ix.length && same ? labs[0] : ""; li.placeholder = ix.length && !same ? "Several labels" : "What the box hides";
      }
    }
    // Anki keeps a property it doesn't know in the field and ignores it; a
    // colon or brace would end the property early, so they're left out.
    function cleanLabel(v) { return String(v || "").replace(/[:{}\\<>\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80); }
    var labIn = $('[data-x="label"]', box);
    labIn.addEventListener("input", function () {
      var v = cleanLabel(labIn.value);
      selIdx().forEach(function (j) { if (!st.shapes[j].raw) st.shapes[j].label = v; });
      $$(".osr-ioed-shape", stage).forEach(function (d) {
        var s = st.shapes[+d.dataset.i]; if (!s || !st.sel[+d.dataset.i]) return;
        var sp = d.querySelector(".osr-ioed-lab"); if (!sp && v) { sp = el('<span class="osr-ioed-lab"></span>'); d.insertBefore(sp, d.querySelector(".osr-ioed-h")); }
        if (sp) { if (v) sp.textContent = v; else sp.remove(); }
      });
    });
    labIn.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); stage.focus(); draw(); } e.stopPropagation(); });
    labIn.addEventListener("blur", function () { draw(); });
    function nextOrd() { var m = 0; st.shapes.forEach(function (s) { m = Math.max(m, s.ord); }); return m + 1; }
    function renumber() {
      var map = /** @type {Record<string, any>} */ ({}), k = 0;
      st.shapes.slice().sort(function (a, b) { return a.ord - b.ord; }).forEach(function (s) { if (!(s.ord in map)) map[s.ord] = ++k; });
      st.shapes.forEach(function (s) { s.ord = map[s.ord]; });
    }
    function selIdx() { return Object.keys(st.sel).map(Number).filter(function (i) { return st.shapes[i]; }); }
    $$("[data-tool]", box).forEach(function (b) { b.onclick = function () { st.tool = b.dataset.tool; $$("[data-tool]", box).forEach(function (x) { x.classList.toggle("on", x === b); }); }; });
    $('[data-k="mode"]', box).onchange = function (e) { st.mode = e.target.value; };
    $('[data-x="group"]', box).onclick = function () { var ix = selIdx(); if (ix.length < 2) { T.toast("Select two or more shapes first (Shift+click)."); return; } var o = Math.min.apply(null, ix.map(function (i) { return st.shapes[i].ord; })); ix.forEach(function (i) { st.shapes[i].ord = o; }); renumber(); draw(); };
    $('[data-x="ungroup"]', box).onclick = function () { selIdx().forEach(function (i, k) { if (k) st.shapes[i].ord = nextOrd(); }); renumber(); draw(); };
    $('[data-x="del"]', box).onclick = function () { var ix = selIdx(); st.shapes = st.shapes.filter(function (_, i) { return ix.indexOf(i) < 0; }); st.sel = {}; renumber(); draw(); };
    function pickFile(f) { if (!f || !/^image\//.test(f.type)) return; O.storeImage(f).then(function (r) { st.image = r.name; st.url = r.url; st.shapes = []; st.sel = /** @type {Record<string, any>} */ ({}); draw(); $('[data-x="pick"]', box).parentNode.lastChild.textContent = "Change image…"; }, err); }
    $('[data-x="pick"]', box).onchange = function (e) { pickFile(e.target.files[0]); e.target.value = ""; };
    stage.addEventListener("paste", function (e) { var f = (e.clipboardData.files || [])[0]; if (f) { e.preventDefault(); pickFile(f); } });
    stage.addEventListener("dragover", function (/** @type {Event} */ e) { e.preventDefault(); });
    stage.addEventListener("drop", function (e) { var f = e.dataTransfer.files[0]; if (f) { e.preventDefault(); pickFile(f); } });
    stage.addEventListener("keydown", function (e) {
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); $('[data-x="del"]', box).click(); }
      else if (e.key.toLowerCase() === "g") { e.preventDefault(); $('[data-x="' + (e.shiftKey ? "ungroup" : "group") + '"]', box).click(); }
      else if ({ r: "rect", e: "ellipse", v: "select" }[e.key.toLowerCase()]) { $('[data-tool="' + { r: "rect", e: "ellipse", v: "select" }[e.key.toLowerCase()] + '"]', box).click(); }
    });
    // Drawing, moving and resizing with one pointer handler (mouse, pen, touch).
    stage.addEventListener("pointerdown", function (e) {
      var wrap = $(".osr-ioed-wrap", stage); if (!wrap || e.button > 0) return;
      var r = wrap.getBoundingClientRect(), x0 = (e.clientX - r.left) / r.width, y0 = (e.clientY - r.top) / r.height;
      var sh = e.target.closest(".osr-ioed-shape"), /** @type {any} */ drag = null;
      if (sh) {
        var i = +sh.dataset.i, s = st.shapes[i];
        if (e.shiftKey || e.metaKey || e.ctrlKey) { if (st.sel[i]) delete st.sel[i]; else st.sel[i] = 1; } else if (!st.sel[i]) { st.sel = /** @type {Record<string, any>} */ ({}); st.sel[i] = 1; }
        drag = { kind: e.target.dataset.h ? "size" : "move", list: selIdx().map(function (j) { var q = st.shapes[j]; return { s: q, l: q.left, t: q.top, w: q.width, h: q.height }; }), one: { s: s, l: s.left, t: s.top, w: s.width, h: s.height } };
      } else if (st.tool !== "select") {
        var ns = { ord: nextOrd(), type: st.tool, left: x0, top: y0, width: 0, height: 0 };
        st.shapes.push(ns); st.sel = /** @type {Record<string, any>} */ ({}); st.sel[st.shapes.length - 1] = 1;
        drag = { kind: "new", one: { s: ns } };
      } else { st.sel = {}; draw(); return; }
      e.preventDefault(); stage.setPointerCapture(e.pointerId); draw();
      function mv(ev) {
        var x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)), dx = x - x0, dy = y - y0;
        if (drag.kind === "new") { var s = drag.one.s; s.left = Math.min(x0, x); s.top = Math.min(y0, y); s.width = Math.abs(dx); s.height = Math.abs(dy); }
        else if (drag.kind === "size") { var o = drag.one; o.s.width = Math.max(0.01, Math.min(1 - o.l, o.w + dx)); o.s.height = Math.max(0.01, Math.min(1 - o.t, o.h + dy)); }
        else drag.list.forEach(function (o) { o.s.left = Math.max(0, Math.min(1 - o.w, o.l + dx)); o.s.top = Math.max(0, Math.min(1 - o.h, o.t + dy)); });
        draw();
      }
      function up() {
        stage.removeEventListener("pointermove", mv); stage.removeEventListener("pointerup", up); stage.removeEventListener("pointercancel", up);
        if (drag.kind === "new" && (drag.one.s.width < 0.008 || drag.one.s.height < 0.008)) { st.shapes.pop(); st.sel = {}; }
        draw(); stage.focus();
      }
      stage.addEventListener("pointermove", mv); stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
    });
    if (st.image) load(st.image);
    return {
      value: function () {
        var oi = st.mode;
        var parts = st.shapes.slice().sort(function (a, b) { return a.ord - b.ord; }).map(function (s) {
          if (s.raw) return s.raw;
          return "{{c" + s.ord + "::image-occlusion:" + s.type + ":left=" + f4(s.left) + ":top=" + f4(s.top) + (s.type === "ellipse" ? ":rx=" + f4(s.width / 2) + ":ry=" + f4(s.height / 2) : ":width=" + f4(s.width) + ":height=" + f4(s.height)) + ":oi=" + oi + (s.label ? ":label=" + cleanLabel(s.label) : "") + "}}";
        });
        return { image: st.image, occl: parts.join("<br>") };
      },
      reset: function (keepImage) { st.shapes = []; st.sel = {}; if (!keepImage) { st.image = st.url = null; } draw(); }
    };
  };

  // ============================================================ change note type
  T.changeNotetype = function (/** @type {number[]} */ nids, /** @type {(...args: any[]) => any} */ done) {
    var C = col(), mids = /** @type {Record<string, any>} */ ({}); nids.forEach(function (n) { mids[C.note[n].mid] = 1; });
    var from = Object.keys(mids);
    if (from.length !== 1) { T.toast("Choose notes of one note type to change them."); return; }
    var om = C.d.models[from[0]], to = from[0];
    var d = modal('<h2>Change note type</h2><p class="dim small">' + plural(nids.length, "note") + " of type " + esc(om.name) + '.</p><label class="osr-field"><span>New type</span>' + sel("to", C.models().map(function (x) { return [x.key, x.m.name]; }), to) + '</label><div data-x="maps"></div><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Change</button></div>', { wide: true });
    function maps() {
      var nm = C.d.models[to], oldF = /** @type {(string|number)[][]} */ ([["-1", "(nothing)"]]).concat(om.fields.map(function (f, i) { return [i, f]; }));
      var h = '<h3>Fields</h3><table class="osr-table compact"><thead><tr><th>New field</th><th>Gets the content of</th></tr></thead><tbody>' + nm.fields.map(function (f, i) {
        var def = om.fields.indexOf(f); if (def < 0) def = i < om.fields.length ? i : -1;
        return "<tr><td>" + esc(f) + "</td><td>" + sel("f" + i, oldF, def) + "</td></tr>";
      }).join("") + "</tbody></table>";
      if (!nm.cloze && !om.cloze) {
        var oldT = /** @type {(string|number)[][]} */ ([["-1", "(nothing)"]]).concat(om.tmpls.map(function (t, i) { return [i, t.name]; }));
        h += '<h3>Cards</h3><table class="osr-table compact"><thead><tr><th>New card</th><th>Takes over the history of</th></tr></thead><tbody>' + nm.tmpls.map(function (t, i) { return "<tr><td>" + esc(t.name) + "</td><td>" + sel("t" + i, oldT, i < om.tmpls.length ? i : -1) + "</td></tr>"; }).join("") + "</tbody></table><p class=\"dim small\">Cards whose template takes nothing over are deleted with their history.</p>";
      } else h += '<p class="dim small">' + (nm.cloze ? "Cards come from the cloze numbers in the new fields; cards keep their history where the number matches their position." : "Cloze cards keep their history for the first templates.") + "</p>";
      $('[data-x="maps"]', d).innerHTML = h;
    }
    $('[data-k="to"]', d).onchange = function (e) { to = e.target.value; maps(); };
    maps();
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var nm = C.d.models[to];
      var fm = nm.fields.map(function (_, i) { return +$('[data-k="f' + i + '"]', d).value; });
      var tm = nm.cloze || om.cloze ? [] : nm.tmpls.map(function (_, i) { return +$('[data-k="t' + i + '"]', d).value; });
      var used = /** @type {Record<string, any>} */ ({}), dupe = tm.some(function (x) { if (x < 0) return false; if (used[x]) return true; used[x] = 1; return false; });
      if (dupe) { T.toast("Each old card can go to one new card only."); return; }
      try { var r = C.changeNotetype(nids, to, fm, tm); save(); closeModal(); T.toast("Changed." + (r.removed ? " " + plural(r.removed, "card") + " removed." : "")); if (done) done(); } catch (e) { err(e); }
    };
  };

  // ============================================================ note type manager
  TABS.notetypes = function (/** @type {HTMLElement} */ body, args, tools) {
    var C = col();
    if (args.key && args.view === "cards" && C.d.models[args.key]) return cardsEditor(body, args.key, args.idx || 0, tools);
    tools.innerHTML = '<button type="button" class="osr-btn primary" data-x="add">Add note type</button>';
    body.innerHTML = '<div class="osr-card-panel"><table class="osr-table osr-nts"><thead><tr><th>Note type</th><th>Notes</th><th></th></tr></thead><tbody>' +
      C.models().map(function (x) {
        return '<tr><td><b>' + esc(x.m.name) + '</b><div class="dim small">' + esc(x.m.fields.join(" · ")) + (x.m.cloze ? " · cloze" : " · " + plural(x.m.tmpls.length, "card type")) + (x.m.anki ? " · from Anki" : "") + "</div></td><td>" + C.noteCount(x.key).toLocaleString() + '</td><td class="osr-nt-acts"><button type="button" class="osr-btn" data-f="' + esc(x.key) + '">Fields…</button><button type="button" class="osr-btn" data-c="' + esc(x.key) + '">Cards…</button><button type="button" class="osr-btn icon" data-m="' + esc(x.key) + '" aria-label="More">' + W.OSRIcon("ellipsis") + '</button></td></tr>';
      }).join("") + '</tbody></table></div><p class="dim small osr-pad">Changes reach Anki at the next sync. Renaming, reordering and adding fields keeps your notes’ content there too.</p>';
    function again() { TABS.notetypes(body, {}, tools); }
    $('[data-x="add"]', tools).onclick = function () {
      var stock = [["basic", "Add: Basic"], ["reversed", "Add: Basic (and reversed card)"], ["optional", "Add: Basic (optional reversed card)"], ["typein", "Add: Basic (type in the answer)"], ["cloze", "Add: Cloze"], ["io", "Add: Image Occlusion"]]
        .filter(function (s) { return K.NOTETYPES[s[0]]; }).concat(C.models().map(function (x) { return [x.key, "Clone: " + x.m.name]; }));
      var d = modal('<h2>Add note type</h2><label class="osr-field"><span>Start from</span>' + sel("from", stock, "basic") + '</label><label class="osr-field"><span>Name</span><input type="text" data-k="name" autofocus></label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Add</button></div>');
      var nameI = $('[data-k="name"]', d), fromS = $('[data-k="from"]', d);
      function suggest() { var src = C.d.models[fromS.value] || K.NOTETYPES[fromS.value]; nameI.value = C.uniqueModelName((src ? src.name : "Note type") + (C.d.models[fromS.value] ? " copy" : "")); }
      fromS.onchange = suggest; suggest();
      $('[data-x="no"]', d).onclick = closeModal;
      $('[data-x="go"]', d).onclick = function () { var from = fromS.value, src = K.NOTETYPES[from] && !C.d.models[from] ? K.NOTETYPES[from] : null; var k = C.addModel(from, nameI.value.trim()); if (src && C.d.models[k]) { var m = C.d.models[k]; delete m.builtin; } save(); closeModal(); again(); };
    };
    $$("[data-f]", body).forEach(function (b) { b.onclick = function () { fieldsDialog(b.dataset.f, again); }; });
    $$("[data-c]", body).forEach(function (b) { b.onclick = function () { O.go("notetypes", { key: b.dataset.c, view: "cards" }); }; });
    $$("[data-m]", body).forEach(function (b) {
      b.onclick = function () {
        var k = b.dataset.m, m = C.d.models[k];
        menu(b, [
          { label: "Rename…", fn: function () { ask("Rename note type", "Name", m.name, "Rename", function (/** @type {string} */ v) { if (v.trim()) { C.renameModel(k, C.d.models[k].name === v.trim() ? v.trim() : C.uniqueModelName(v.trim())); save(); again(); } }); } },
          { label: "Clone", fn: function () { C.addModel(k, m.name + " copy"); save(); again(); } },
          { label: "Browse its notes", fn: function () { O.go("browse", { q: '"note:' + m.name.replace(/"/g, '\\"') + '"' }); } }, "-",
          { label: "Delete…", danger: true, fn: function () {
            var n = C.noteCount(k);
            if (C.models().length < 2) { T.toast("You need at least one note type."); return; }
            T.confirm("Delete “" + m.name + "”?", n ? "Its " + plural(n, "note") + " and their cards are deleted too" + (m.anki ? ", in Anki as well when you next sync." : ".") : "No notes use it.", "Delete", function () { C.deleteModel(k); save(); again(); }, true);
          } }
        ]);
      };
    });
  };
  function fieldsDialog(key, after) {
    var C = col(), m = C.d.models[key];
    var d = modal('<h2>Fields of “' + esc(m.name) + '”</h2><ul class="osr-flist" data-x="list"></ul><div class="osr-actions left"><button type="button" class="osr-btn" data-x="add">Add field</button></div><p class="dim small">The sort field is what Browse shows and sorts by in its first column.</p><div class="osr-actions"><button type="button" class="osr-btn primary" data-x="done">Done</button></div>', { wide: true });
    function draw() {
      $('[data-x="list"]', d).innerHTML = m.fields.map(function (f, i) {
        return '<li><span class="osr-fnum">' + (i + 1) + '</span><b>' + esc(f) + '</b><label class="osr-check small"><input type="radio" name="sortf" value="' + i + '"' + ((m.sortf || 0) === i ? " checked" : "") + '> sort</label><span class="osr-fbtns"><button type="button" class="osr-btn icon" data-up="' + i + '" aria-label="Move up"' + (i ? "" : " disabled") + '>&uarr;</button><button type="button" class="osr-btn icon" data-down="' + i + '" aria-label="Move down"' + (i < m.fields.length - 1 ? "" : " disabled") + '>&darr;</button><button type="button" class="osr-btn" data-ren="' + i + '">Rename</button><button type="button" class="osr-btn danger" data-del="' + i + '"' + (m.fields.length < 2 ? " disabled" : "") + ">Delete</button></span></li>";
      }).join("");
      $$('[name="sortf"]', d).forEach(function (r) { r.onchange = function () { C.setSortField(key, +r.value); save(); }; });
      $$("[data-up]", d).forEach(function (b) { b.onclick = function () { C.moveField(key, +b.dataset.up, +b.dataset.up - 1); save(); draw(); }; });
      $$("[data-down]", d).forEach(function (b) { b.onclick = function () { C.moveField(key, +b.dataset.down, +b.dataset.down + 1); save(); draw(); }; });
      $$("[data-ren]", d).forEach(function (b) { b.onclick = function () { var i = +b.dataset.ren; var v = W.prompt ? null : null; inline(b, m.fields[i], function (nv) { try { C.renameField(key, i, nv); save(); } catch (e) { err(e); } draw(); }); void v; }; });
      $$("[data-del]", d).forEach(function (b) { b.onclick = function () {
        var i = +b.dataset.del, n = C.noteCount(key);
        if (b.dataset.sure) { try { C.removeField(key, i); save(); } catch (e) { err(e); } draw(); return; }
        b.dataset.sure = 1; b.textContent = n ? "Delete from " + plural(n, "note") + "?" : "Sure?";
      }; });
    }
    function inline(anchor, /** @type {string} */ value, /** @type {(...args: any[]) => any} */ fn) {
      var li = anchor.closest("li"), b = $("b", li), inp = el('<input type="text" class="osr-inline" aria-label="Field name">'); inp.value = value;
      b.replaceWith(inp); inp.focus(); inp.select();
      var doneI = false;
      function fin(/** @type {boolean} */ ok) { if (doneI) return; doneI = true; if (ok && inp.value.trim() && inp.value.trim() !== value) fn(inp.value.trim()); else draw(); }
      inp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); fin(true); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fin(false); } };
      inp.onblur = function () { fin(true); };
    }
    $('[data-x="add"]', d).onclick = function () {
      var base = "Field", i = m.fields.length + 1; while (m.fields.indexOf(base + " " + i) >= 0) i++;
      try { C.addField(key, base + " " + i); save(); draw(); var last = $$("[data-ren]", d).pop(); if (last) last.click(); } catch (e) { err(e); }
    };
    $('[data-x="done"]', d).onclick = function () { closeModal(); if (after) after(); };
    draw();
  }
  // The card template editor: front, back and styling, with a live preview.
  function cardsEditor(/** @type {HTMLElement} */ body, key, idx, tools) {
    var C = col(), m = C.d.models[key];
    idx = Math.min(idx, m.tmpls.length - 1);
    $("main.osr-tab h1").textContent = "Cards: " + m.name;
    var sample = C.d.notes.filter(function (n) { return n.mid === key; })[0];
    var fake = { id: 0, mid: key, f: m.fields.map(function (f) { return "(" + f + ")"; }), tags: [] };
    tools.innerHTML = '<button type="button" class="osr-btn" data-x="back">&larr; Note types</button>';
    body.innerHTML = '<div class="osr-card-panel"><div class="osr-row"><label class="osr-field"><span>Card type</span>' + sel("idx", m.tmpls.map(function (t, i) { return [i, (i + 1) + ": " + t.name]; }), idx) + '</label><button type="button" class="osr-btn" data-x="opts">Options…</button></div>' +
      (m.cloze ? '<p class="dim small">A cloze note type has one template; each {{c1::…}} number makes a card.</p>' : "") +
      '<div class="osr-seg small" role="group"><button type="button" data-side="q" class="on">Front template</button><button type="button" data-side="a">Back template</button><button type="button" data-side="css">Styling</button></div>' +
      '<textarea class="osr-code" data-x="code" spellcheck="false" rows="12" aria-label="Template"></textarea>' +
      '<div class="osr-actions left"><span class="dim small">Insert field:</span>' + m.fields.map(function (f) { return '<button type="button" class="osr-chip" data-ins="' + esc(f) + '">' + esc(f) + "</button>"; }).join("") + '<button type="button" class="osr-chip" data-ins="FrontSide">FrontSide</button></div></div>' +
      '<div class="osr-card-panel"><div class="osr-row"><h3>Preview</h3><div class="osr-seg small"><button type="button" data-pv="q" class="on">Front</button><button type="button" data-pv="a">Back</button></div>' + (sample ? '<label class="osr-check small"><input type="checkbox" data-x="real" checked> Use a real note</label>' : "") + '</div><div class="osr-prev card" data-x="pv"></div><p class="err small" data-x="warn"></p></div>';
    var side = "q", pvSide = "q", code = $('[data-x="code"]', body), /** @type {number} */ t;
    function load() { code.value = side === "css" ? m.css || "" : m.tmpls[idx][side] || ""; }
    function preview() {
      var note = sample && (!$('[data-x="real"]', body) || $('[data-x="real"]', body).checked) ? sample : fake;
      var ord = m.cloze ? Math.max(0, (C.ords(note)[0] || 0)) : idx;
      var card = { id: 0, nid: note.id, ord: ord, did: 1, type: 0, queue: 0, due: 0 };
      var h; try { h = C.renderNoteCard ? C.renderNoteCard(note, card) : C.renderCard(card, { note: note }); } catch (e) { h = { q: '<p class="err">' + esc(e.message) + "</p>", a: "" }; }
      var pv = $('[data-x="pv"]', body); pv.innerHTML = pvSide === "q" ? h.q : h.a; O.media(pv, { side: pvSide, focus: false });
      var q = m.tmpls[idx].q || "", warn = "";
      if (!/\{\{[^}]+\}\}/.test(q)) warn = "The front has no field in it, so it makes no cards.";
      else if (!m.cloze && !C.ords(note).length && note === sample) warn = "This note’s front comes out empty with this template, so it would have no card.";
      $('[data-x="warn"]', body).textContent = warn;
    }
    load(); preview();
    $('[data-k="idx"]', body).onchange = function (e) { O.go("notetypes", { key: key, view: "cards", idx: +e.target.value }); };
    $$("[data-side]", body).forEach(function (b) { b.onclick = function () { side = b.dataset.side; $$("[data-side]", body).forEach(function (x) { x.classList.toggle("on", x === b); }); load(); if (side !== "css") { pvSide = side; $$("[data-pv]", body).forEach(function (x) { x.classList.toggle("on", x.dataset.pv === pvSide); }); preview(); } }; });
    $$("[data-pv]", body).forEach(function (b) { b.onclick = function () { pvSide = b.dataset.pv; $$("[data-pv]", body).forEach(function (x) { x.classList.toggle("on", x === b); }); preview(); }; });
    var real = $('[data-x="real"]', body); if (real) real.onchange = preview;
    code.addEventListener("input", function () { clearTimeout(t); t = setTimeout(function () { C.setTemplate(key, idx, side, code.value); save(); preview(); }, 250); });
    code.addEventListener("keydown", function (e) { if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); D.execCommand("insertText", false, "  "); } });
    $$("[data-ins]", body).forEach(function (b) { b.onclick = function () { if (side === "css") return; code.focus(); D.execCommand("insertText", false, "{{" + b.dataset.ins + "}}"); }; });
    $('[data-x="back"]', tools).onclick = function () { var n = C.regenerate(key); if (n) { save(); T.toast(plural(n, "new card") + " made from the new template."); } O.go("notetypes", {}); };
    $('[data-x="opts"]', body).onclick = function () {
      /** @type {Array<string | {label: string, fn: Function, danger?: boolean}>} */
      var it = [
        { label: "Rename card type…", fn: function () { ask("Rename card type", "Name", m.tmpls[idx].name, "Rename", function (/** @type {string} */ v) { if (v.trim()) { C.setTemplate(key, idx, "name", v.trim()); save(); O.go("notetypes", { key: key, view: "cards", idx: idx }); } }); } }
      ];
      if (!m.cloze) it = it.concat([
        { label: "Add card type", fn: function () { try { C.addTemplate(key); var n = C.regenerate(key); save(); T.toast("Added." + (n ? " " + plural(n, "card") + " made." : "")); O.go("notetypes", { key: key, view: "cards", idx: m.tmpls.length - 1 }); } catch (e) { err(e); } } },
        { label: "Move earlier", fn: function () { C.moveTemplate(key, idx, idx - 1); save(); O.go("notetypes", { key: key, view: "cards", idx: Math.max(0, idx - 1) }); } },
        { label: "Move later", fn: function () { C.moveTemplate(key, idx, idx + 1); save(); O.go("notetypes", { key: key, view: "cards", idx: Math.min(m.tmpls.length - 1, idx + 1) }); } },
        "-",
        { label: "Remove card type…", danger: true, fn: function () {
          if (m.tmpls.length < 2) { T.toast("A note type needs at least one card type."); return; }
          var n = C.d.cards.filter(function (c) { var nt = C.note[c.nid]; return nt && nt.mid === key && c.ord === idx; }).length;
          T.confirm("Remove “" + m.tmpls[idx].name + "”?", n ? plural(n, "card") + " made from it are deleted with their history." : "No cards use it.", "Remove", function () { try { C.removeTemplate(key, idx); save(); O.go("notetypes", { key: key, view: "cards", idx: 0 }); } catch (e) { err(e); } }, true);
        } }
      ]);
      menu(this, it);
    };
  }

  // ============================================================ filtered decks
  var ORDER_LABELS = { oldestSeen: "Oldest seen first", random: "Random", ivlAsc: "Increasing intervals", ivlDesc: "Decreasing intervals", lapses: "Most lapses", added: "Order added", due: "Order due", addedDesc: "Latest added first", rAsc: "Retrievability ascending" };
  T.filteredDialog = function (/** @type {OSRDid} */ did, /** @type {string} */ query) {
    var C = col(), dk = did ? C.deck[did] : null, cur = C.deck[C.d.conf.curDeck];
    var terms = dk ? dk.terms : [{ search: query != null ? query : cur && !cur.dyn ? 'deck:"' + cur.name.replace(/"/g, '\\"') + '" is:due' : "is:due", limit: 100, order: "random" }];
    var t2 = terms[1];
    var orders = (K.DYN_ORDERS || Object.keys(ORDER_LABELS)).map(function (k) { return [k, ORDER_LABELS[k] || k]; });
    var name = dk ? dk.name : (function () { var i = 1; while (C.deckByName[("Filtered Deck " + i).toLowerCase()]) i++; return "Filtered Deck " + i; })();
    var d = modal("<h2>" + (dk ? "Filtered deck" : "Create filtered deck") + '</h2><label class="osr-field"><span>Name</span><input type="text" data-k="name" value="' + esc(name) + '"></label>' +
      '<h3>Filter</h3><label class="osr-field"><span>Search</span><input type="text" data-k="s1" value="' + esc(terms[0].search) + '"></label><div class="osr-row"><label class="osr-field narrow"><span>Limit</span><input type="number" min="1" max="99999" data-k="l1" value="' + (terms[0].limit || 100) + '"></label><label class="osr-field"><span>Cards selected by</span>' + sel("o1", orders, terms[0].order) + "</label></div>" +
      '<label class="osr-check"><input type="checkbox" data-k="two"' + (t2 ? " checked" : "") + '> Second filter</label><div data-x="f2"' + (t2 ? "" : " hidden") + '><label class="osr-field"><span>Search</span><input type="text" data-k="s2" value="' + esc(t2 ? t2.search : "is:new") + '"></label><div class="osr-row"><label class="osr-field narrow"><span>Limit</span><input type="number" min="1" data-k="l2" value="' + (t2 ? t2.limit : 20) + '"></label><label class="osr-field"><span>Cards selected by</span>' + sel("o2", orders, t2 ? t2.order : "due") + "</label></div></div>" +
      '<h3>Options</h3><label class="osr-check"><input type="checkbox" data-k="resched"' + (!dk || dk.resched !== false ? " checked" : "") + '> Reschedule cards based on my answers in this deck</label><p class="dim small">Off makes it a preview: answers don’t change the schedule, and cards go home when you’re done.</p>' +
      '<div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">' + (dk ? "Rebuild" : "Build") + "</button></div>");
    $('[data-k="two"]', d).onchange = function (e) { $('[data-x="f2"]', d).hidden = !e.target.checked; };
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var t = [{ search: $('[data-k="s1"]', d).value.trim(), limit: +$('[data-k="l1"]', d).value || 100, order: $('[data-k="o1"]', d).value }];
      if ($('[data-k="two"]', d).checked) t.push({ search: $('[data-k="s2"]', d).value.trim(), limit: +$('[data-k="l2"]', d).value || 20, order: $('[data-k="o2"]', d).value });
      try { t.forEach(function (x) { C.search(x.search); }); } catch (e) { err(e); return; }
      var resched = $('[data-k="resched"]', d).checked, nm = $('[data-k="name"]', d).value.trim() || name, id, n;
      try {
        if (dk) { if (nm !== dk.name) C.renameDeck(dk.id, nm); dk.terms = t; dk.resched = resched; dk.dirty = 1; n = C.rebuildDyn(dk.id); id = dk.id; }
        else { var r = C.createDyn(nm, { terms: t, resched: resched }); id = r.did; n = r.n; }
      } catch (e) { err(e); return; }
      save(); closeModal();
      if (!n) { T.toast("No cards matched. The deck is there; change its search from its menu."); O.go("home", {}); return; }
      C.d.conf.curDeck = id; save(); O.study(id);
    };
  };
  T.moveDeck = function (/** @type {OSRDid} */ did) {
    var C = col(), dk = C.deck[did]; if (!dk) return;
    var opts = /** @type {(string|number)[][]} */ ([["0", "(top level)"]]).concat(C.decksSorted().filter(function (x) { return x.id !== did && x.name.toLowerCase().indexOf(dk.name.toLowerCase() + "::") !== 0 && !x.dyn; }).map(function (x) { return [x.id, x.name]; }));
    var d = modal('<h2>Move “' + esc(dk.name.split("::").pop()) + '”</h2><label class="osr-field"><span>Put it inside</span>' + sel("to", opts, "0") + '</label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Move</button></div>');
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () { try { C.reparent(did, +$('[data-k="to"]', d).value || null); save(); closeModal(); O.go("home", {}); } catch (e) { err(e); } };
  };

  // ============================================================ deck options
  var GATHER = [["deck", "Deck"], ["deckRandom", "Deck, then random notes"], ["posAsc", "Ascending position"], ["posDesc", "Descending position"], ["randomNotes", "Random notes"], ["randomCards", "Random cards"]];
  var NSORT = [["template", "Card type, then order gathered"], ["gather", "Order gathered"], ["templateRandom", "Card type, then random"], ["noteRandomTemplate", "Random note, then card type"], ["random", "Random"]];
  var MIX = [["mix", "Mix with reviews"], ["after", "Show after reviews"], ["before", "Show before reviews"]];
  var RSORT = [["day", "Due date, then random"], ["dayDeck", "Due date, then deck"], ["deckDay", "Deck, then due date"], ["ivlAsc", "Ascending intervals"], ["ivlDesc", "Descending intervals"], ["easeAsc", "Ascending ease"], ["easeDesc", "Descending ease"], ["rAsc", "Ascending retrievability"], ["rDesc", "Descending retrievability"], ["overdue", "Relative overdueness"], ["random", "Random"], ["added", "Order added"], ["addedDesc", "Reverse order added"]];
  var QACT = [["answer", "Show answer"], ["reminder", "Show reminder"]];
  var AACT = [["bury", "Bury card"], ["again", "Answer Again"], ["good", "Answer Good"], ["hard", "Answer Hard"], ["reminder", "Show reminder"]];
  var DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  TABS.options = function (/** @type {HTMLElement} */ body, args) {
    var C = col(), did = args.did || C.d.conf.curDeck, dk = C.deck[did]; if (!dk) { body.innerHTML = ""; return; }
    if (dk.dyn) { T.filteredDialog(did); O.go("home", {}); return; }
    var cf = C.confFor(did), users = C.d.decks.filter(function (x) { return x.conf === cf.id; }).length;
    $("main.osr-tab h1").textContent = "Options: " + dk.name.split("::").pop();
    var steps = function (/** @type {number[]} */ a) { return (a || []).map(function (m) { return m >= 1440 && m % 1440 === 0 ? m / 1440 + "d" : m >= 60 && m % 60 === 0 ? m / 60 + "h" : m < 1 ? Math.round(m * 60) + "s" : m + "m"; }).join(" "); };
    /** @param {any=} step */ function num(/** @type {string} */ k, /** @type {string} */ l, v, /** @type {number} */ mn, /** @type {number} */ mx, step) { return '<label class="osr-field"><span>' + l + '</span><input type="number" min="' + mn + '" max="' + mx + '"' + (step ? ' step="' + step + '"' : "") + ' value="' + v + '" data-k="' + k + '"></label>'; }
    function txt(/** @type {string} */ k, /** @type {string} */ l, /** @type {string} */ v) { return '<label class="osr-field"><span>' + l + '</span><input type="text" value="' + esc(v) + '" data-k="' + k + '"></label>'; }
    function chk(/** @type {string} */ k, /** @type {string} */ l, v) { return '<label class="osr-check"><input type="checkbox" data-k="' + k + '"' + (v ? " checked" : "") + "> " + l + "</label>"; }
    function pick(/** @type {string} */ k, /** @type {string} */ l, /** @type {string[][]} */ list, v) { return '<label class="osr-field"><span>' + l + "</span>" + sel(k, list, v) + "</label>"; }
    var R = Math.round(cf.retention * 100);
    body.innerHTML = '<form class="osr-opts">' +
      '<section class="osr-card-panel"><div class="osr-row"><label class="osr-field"><span>Preset</span><select data-x="preset">' + C.d.dconf.map(function (p) { return '<option value="' + p.id + '"' + (p.id === cf.id ? " selected" : "") + ">" + esc(p.name) + " (" + C.d.decks.filter(function (x) { return x.conf === p.id; }).length + ")</option>"; }).join("") + '</select></label><button type="button" class="osr-btn" data-x="pmenu">Preset…</button></div>' +
      '<p class="dim small">' + (users > 1 ? "This preset is shared by " + users + " decks; changes apply to all of them." : "Only this deck uses this preset.") + "</p></section>" +
      '<section class="osr-card-panel"><h3>Daily limits</h3><div class="osr-row">' + num("newPerDay", "New cards/day", cf.newPerDay, 0, 9999) + num("revPerDay", "Maximum reviews/day", cf.revPerDay, 0, 99999) + "</div>" +
      chk("newIgnoreRevLimit", "New cards ignore review limit", cf.newIgnoreRevLimit) + chk("limitsFromTop", "Limits start from top (subdecks can’t go over the deck you clicked)", cf.limitsFromTop) + "</section>" +
      '<section class="osr-card-panel"><h3>New cards</h3><div class="osr-row">' + txt("learnSteps", "Learning steps", steps(cf.learnSteps)) + "</div>" +
      '<p class="dim small">Steps like “1m 10m” or “10m 1d”. Empty means none. With FSRS, cards graduate on the interval FSRS gives.</p></section>' +
      '<section class="osr-card-panel"><h3>Lapses</h3><div class="osr-row">' + txt("relearnSteps", "Relearning steps", steps(cf.relearnSteps)) + num("leechFails", "Leech threshold", cf.leechFails, 1, 99) + pick("leechAction", "Leech action", [["tag", "Tag only"], ["suspend", "Suspend card"]], cf.leechAction) + "</div></section>" +
      '<section class="osr-card-panel"><h3>Display order</h3><div class="osr-row">' + pick("newGather", "New card gather order", GATHER, cf.newGather) + pick("newSort", "New card sort order", NSORT, cf.newSort) + "</div>" +
      '<div class="osr-row">' + pick("newMix", "New/review order", MIX, cf.newMix) + pick("interdayMix", "Interday learning/review order", MIX, cf.interdayMix) + "</div>" +
      '<div class="osr-row">' + pick("reviewSort", "Review sort order", RSORT, cf.reviewSort) + "</div></section>" +
      '<section class="osr-card-panel"><h3>FSRS</h3><label class="osr-field"><span>Desired retention: <b data-x="rv">' + R + '%</b></span><input type="range" min="70" max="99" step="1" value="' + R + '" data-k="retention"></label>' +
      '<p class="dim small">How likely you want to be to remember a card when it comes up. Higher means more reviews: 90% is a good default; above 95% costs a lot more time.</p>' +
      '<div class="osr-row">' + num("maxIvl", "Maximum interval (days)", cf.maxIvl, 1, 36500) + "</div>" +
      '<label class="osr-field"><span>FSRS parameters</span><textarea rows="3" data-k="w" placeholder="' + K.W6.join(", ") + '">' + (cf.w ? cf.w.join(", ") : "") + "</textarea></label>" +
      '<div class="osr-actions left"><button type="button" class="osr-btn" data-x="opt">Optimize</button><button type="button" class="osr-btn" data-x="eval">Evaluate</button><button type="button" class="osr-btn" data-x="resched">Reschedule cards…</button></div><p class="small" data-x="fsrs" role="status"></p>' +
      '<p class="dim small">Optimize fits the parameters to the reviews of every deck using this preset (Anki needs about 400). Empty uses FSRS-6 defaults.</p></section>' +
      '<section class="osr-card-panel"><h3>Burying</h3>' + chk("buryNew", "Bury new siblings until the next day", cf.buryNew) + chk("buryRev", "Bury review siblings until the next day", cf.buryRev) + chk("buryInterday", "Bury interday learning siblings until the next day", cf.buryInterday) + "</section>" +
      '<section class="osr-card-panel"><h3>Audio</h3>' + chk("autoplay", "Play audio automatically", cf.autoplay !== false) + chk("replayQ", "Replaying the answer also plays the question’s audio", cf.replayQ !== false) + "</section>" +
      '<section class="osr-card-panel"><h3>Timers</h3><div class="osr-row">' + num("maxAnswerSecs", "Maximum answer seconds", cf.maxAnswerSecs || 60, 30, 7200) + "</div>" + chk("showTimer", "Show answer timer", cf.showTimer) + "</section>" +
      '<section class="osr-card-panel"><h3>Auto advance</h3><p class="dim small">Turn it on while studying with A (or from the More menu). 0 seconds means off for that side.</p><div class="osr-row">' + num("secsQ", "Seconds to show question for", cf.secsQ || 0, 0, 600, 0.5) + num("secsA", "Seconds to show answer for", cf.secsA || 0, 0, 600, 0.5) + "</div>" +
      '<div class="osr-row">' + pick("questionAction", "Question action", QACT, cf.questionAction) + pick("answerAction", "Answer action", AACT, cf.answerAction) + "</div>" + chk("waitAudio", "Wait for audio to finish", cf.waitAudio !== false) + "</section>" +
      '<section class="osr-card-panel"><h3>Easy days</h3><p class="dim small">Fewer reviews on the days you choose. FSRS moves them to nearby days within each card’s allowed range.</p><table class="osr-table compact osr-easy"><tbody>' + DAYS.map(function (n, i) { var v = (cf.easyDays || [])[i]; v = v == null ? 1 : v; return "<tr><td>" + n + "</td><td>" + sel("easy" + i, [["1", "Normal"], ["0.5", "Reduced"], ["0", "Minimum"]], v >= 0.75 ? "1" : v >= 0.25 ? "0.5" : "0", ' aria-label="' + esc(n) + ' reviews"') + "</td></tr>"; }).join("") + "</tbody></table></section>" +
      '<section class="osr-card-panel"><h3>Advanced</h3>' + chk("loadBalance", "Load balancing (spread reviews evenly across days)", cf.loadBalance !== false) + "</section>" +
      '<section class="osr-card-panel"><h3>This deck</h3><label class="osr-field"><span>Description</span><textarea rows="3" data-x="desc" placeholder="Shown when you open the deck">' + esc(dk.desc || "") + "</textarea></label>" +
      '<h4>Helper tools</h4><p class="dim small">From the FSRS Helper add-on. They act on this deck and its subdecks now; nothing waits for Save.</p><div class="osr-actions left"><button type="button" class="osr-btn" data-x="postpone">Postpone…</button><button type="button" class="osr-btn" data-x="advance">Advance…</button><button type="button" class="osr-btn" data-x="disperse">Disperse siblings</button></div></section>' +
      '<div class="osr-actions sticky"><button type="button" class="osr-btn" data-x="cancel">Cancel</button><button type="submit" class="osr-btn primary">Save</button></div></form>';
    var form = $("form", body);
    $('[data-k="retention"]', form).oninput = function (e) { $('[data-x="rv"]', form).textContent = e.target.value + "%"; };
    $('[data-x="preset"]', form).onchange = function (e) { dk.conf = isNaN(+e.target.value) ? e.target.value : +e.target.value; dk.confDirty = 1; dk.dirty = 1; C.touch(); save(); TABS.options(body, args); };
    $('[data-x="cancel"]', form).onclick = function () { O.go("home", {}); };
    function again() { TABS.options(body, args); }
    $('[data-x="pmenu"]', form).onclick = function () {
      menu(this, [
        { label: "Add preset", fn: function () { ask("New preset", "Name", "", "Add", function (/** @type {string} */ v) { var p = JSON.parse(JSON.stringify(K.DEFAULT_CONF)); p.id = Date.now(); p.name = v.trim() || "Preset"; p.dirtyLocal = 1; C.d.dconf.push(p); dk.conf = p.id; dk.confDirty = 1; C.touch(); save(); again(); }); } },
        { label: "Clone preset", fn: function () { ask("Clone preset", "Name", cf.name + " copy", "Clone", function (/** @type {string} */ v) { var p = JSON.parse(JSON.stringify(cf)); p.id = Date.now(); p.name = v.trim() || cf.name + " copy"; p.dirtyLocal = 1; delete p.anki; C.d.dconf.push(p); dk.conf = p.id; dk.confDirty = 1; C.touch(); save(); again(); }); } },
        { label: "Rename preset", fn: function () { ask("Rename preset", "Name", cf.name, "Rename", function (/** @type {string} */ v) { if (v.trim()) { cf.name = v.trim(); cf.dirtyLocal = 1; C.touch(); save(); again(); } }); } },
        { label: "Apply to all subdecks", fn: function () { var ids = C.subtreeIds(did); C.d.decks.forEach(function (x) { if (ids[x.id] && !x.dyn && x.conf !== cf.id) { x.conf = cf.id; x.confDirty = 1; } }); C.touch(); save(); T.toast("Applied to subdecks."); } },
        "-",
        { label: "Delete preset", danger: true, fn: function () {
          if (C.d.dconf.length < 2) { T.toast("You need at least one preset."); return; }
          T.confirm("Delete preset “" + cf.name + "”?", "Decks using it switch to " + C.d.dconf.filter(function (p) { return p !== cf; })[0].name + ".", "Delete", function () {
            C.d.dconf = C.d.dconf.filter(function (p) { return p !== cf; }); var fb = C.d.dconf[0].id; C.d.decks.forEach(function (x) { if (x.conf === cf.id) { x.conf = fb; x.confDirty = 1; } }); C.touch(); save(); again();
          }, true);
        } }
      ]);
    };
    // FSRS: optimize, evaluate, reschedule
    var fsrsOut = $('[data-x="fsrs"]', form), busy = /** @type {boolean | "stop"} */ (false);
    function dids() { var o = /** @type {Record<string, any>} */ ({}); C.d.decks.forEach(function (x) { if (!x.dyn && x.conf === cf.id) o[x.id] = 1; }); return o; }
    function curW() { var v = $('[data-k="w"]', form).value.trim(); if (!v) return null; var w = v.split(/[\s,]+/).map(Number); return w.length >= 17 && !w.some(isNaN) ? w : null; }
    $('[data-x="eval"]', form).onclick = function () {
      var set = C.trainingSet(dids()); if (!set.seqs.length) { fsrsOut.textContent = "No review history in these decks yet."; return; }
      var r = K.fsrsEvaluate(curW(), set.seqs); fsrsOut.textContent = "Log loss " + r.loss.toFixed(4) + ", RMSE (bins) " + (r.rmse * 100).toFixed(2) + "% over " + plural(r.n, "review") + ".";
    };
    $('[data-x="opt"]', form).onclick = function () {
      if (busy) { busy = "stop"; return; }
      var set = C.trainingSet(dids()), btn = this;
      if (set.items < 50) { fsrsOut.textContent = "Only " + plural(set.items, "review") + " to learn from; the defaults fit better until there are a few hundred."; return; }
      busy = true; btn.textContent = "Stop";
      K.fsrsOptimize(set.seqs, curW(), function (p) { fsrsOut.textContent = "Optimizing… " + Math.round(p * 100) + "%"; }, function () { return String(busy) === "stop"; }).then(function (r) {
        busy = false; btn.textContent = "Optimize";
        var better = r.after.loss < r.before.loss - 1e-5;
        fsrsOut.textContent = better ? "Log loss " + r.before.loss.toFixed(4) + " → " + r.after.loss.toFixed(4) + " (RMSE " + (r.before.rmse * 100).toFixed(2) + "% → " + (r.after.rmse * 100).toFixed(2) + "%) from " + plural(r.items, "review") + ". Save to keep them." : "The current parameters already fit your reviews best.";
        if (better) $('[data-k="w"]', form).value = r.w.map(function (/** @type {number} */ x) { return Math.round(x * 10000) / 10000; }).join(", ");
      }, function (e) { busy = false; btn.textContent = "Optimize"; fsrsOut.textContent = e && e.message === "cancelled" ? "Stopped." : "Couldn’t optimize: " + (e && e.message || e); });
    };
    $('[data-x="resched"]', form).onclick = function () {
      T.confirm("Reschedule cards?", "Recomputes every card’s memory state from its history with the parameters above, then gives review cards the interval for your desired retention. Save first if you changed anything.", "Reschedule", function () { var n = C.recomputeMemory(cf.id, true); save(); T.toast(plural(n, "card") + " rescheduled."); });
    };
    // Helper tools
    function helper(/** @type {string} */ title, /** @type {string} */ label, /** @type {number} */ def, /** @type {(...args: any[]) => any} */ fn) { ask(title, label, def, "Go", function (v) { var n = Math.max(1, parseInt(v, 10) || 0); var k = fn(n); save(); T.toast(plural(k, "card") + " moved."); }, "number"); }
    var due = C.counts(did).review;
    $('[data-x="postpone"]', form).onclick = function () { helper("Postpone reviews", "How many due reviews to push back (" + due + " due today)", Math.max(1, Math.round(due / 2)), function (n) { return C.postpone(did, n); }); };
    $('[data-x="advance"]', form).onclick = function () { helper("Advance reviews", "How many upcoming reviews to bring forward to today", 20, function (n) { return C.advance(did, n); }); };
    $('[data-x="disperse"]', form).onclick = function () { var n = C.disperseSiblings(did); save(); T.toast(n ? plural(n, "sibling") + " moved apart." : "No siblings shared a day."); };
    form.onsubmit = function (/** @type {Event} */ e) {
      e.preventDefault();
      function parseSteps(v) {
        /** @type {number[]} */ var out = [], bad = false;
        String(v).trim().split(/[\s,]+/).filter(Boolean).forEach(function (s) { var m = /^(\d+(?:\.\d+)?)(s|m|h|d)?$/.exec(s); if (!m) { bad = true; return; } out.push(Math.max(1 / 60, +m[1] * ({ s: 1 / 60, m: 1, h: 60, d: 1440 }[m[2] || "m"]))); });
        return bad ? null : out;
      }
      function v(/** @type {string} */ k) { return $('[data-k="' + k + '"]', form); }
      var ls = parseSteps(v("learnSteps").value), rs = parseSteps(v("relearnSteps").value);
      if (!ls || !rs) { T.toast("Steps should look like “1m 10m 1d”."); return; }
      var w = v("w").value.trim(), wv = null;
      if (w) { wv = w.split(/[\s,]+/).map(Number); if ([17, 19, 21].indexOf(wv.length) < 0 || wv.some(isNaN)) { T.toast("FSRS parameters should be 17, 19 or 21 numbers."); return; } }
      cf.newPerDay = Math.max(0, +v("newPerDay").value || 0);
      cf.revPerDay = Math.max(0, +v("revPerDay").value || 0);
      cf.learnSteps = ls; cf.relearnSteps = rs;
      cf.retention = Math.max(0.7, Math.min(0.99, +v("retention").value / 100));
      cf.maxIvl = Math.max(1, Math.min(36500, +v("maxIvl").value || 36500));
      cf.leechFails = Math.max(1, +v("leechFails").value || 8);
      cf.maxAnswerSecs = Math.max(30, Math.min(7200, +v("maxAnswerSecs").value || 60));
      cf.secsQ = Math.max(0, +v("secsQ").value || 0); cf.secsA = Math.max(0, +v("secsA").value || 0);
      ["leechAction", "newGather", "newSort", "newMix", "interdayMix", "reviewSort", "questionAction", "answerAction"].forEach(function (k) { cf[k] = v(k).value; });
      ["newIgnoreRevLimit", "limitsFromTop", "buryNew", "buryRev", "buryInterday", "autoplay", "replayQ", "showTimer", "waitAudio", "loadBalance"].forEach(function (k) { cf[k] = v(k).checked; });
      cf.easyDays = DAYS.map(function (_, i) { return +v("easy" + i).value; });
      cf.w = wv; cf.dirtyLocal = 1;
      var desc = $('[data-x="desc"]', form).value;
      if (desc !== (dk.desc || "")) { dk.desc = desc; dk.descDirty = 1; dk.dirty = 1; }
      C._dbd = null; C.touch(); save(); T.toast("Options saved."); O.go("home", {});
    };
  };

  // ============================================================ shortcuts and command palette extras
  D.addEventListener("keydown", function (e) {
    if (H.typing(e) || $(".osr-modal") || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((T.page === "home" || T.page === "congrats") && e.key.toLowerCase() === "f") { e.preventDefault(); T.filteredDialog(null); }
  });
})(window);
