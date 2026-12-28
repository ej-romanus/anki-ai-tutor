/* Socratic Review — the note field editor: toolbar, images, cloze, HTML view,
   tags and the duplicate check. Add, Browse, the reviewer's inline edit and
   Settings use it.
   Split out of tabs.js, which loads first and shares its helpers as T._ (H);
   pages.js loads this on the home, tab and review pages. */
(function (W) {
  "use strict";
  var T = W.OSRTabs, H = T && T._; if (!H || !H.O) return;
  var O = H.O, K = O.K, esc = K.esc, D = W.document, col = H.col;
  var $ = H.$, $$ = H.$$, el = H.el, save = H.save;

  var FMT = [["bold", "<b>B</b>", "Bold (Ctrl+B)"], ["italic", "<i>I</i>", "Italic (Ctrl+I)"], ["underline", "<u>U</u>", "Underline (Ctrl+U)"],
    ["superscript", "x<sup>2</sup>", "Superscript (Ctrl+Shift+=)"], ["subscript", "x<sub>2</sub>", "Subscript (Ctrl+=)"],
    ["color", '<span class="osr-fmt-col">A</span>', "Text colour (F7; F8 picks a colour)"], ["hilite", '<span class="osr-fmt-hl">ab</span>', "Highlight"],
    ["insertUnorderedList", "&bull;&mdash;", "Bulleted list"], ["insertOrderedList", "1.&mdash;", "Numbered list"], ["removeFormat", "T<sub>x</sub>", "Clear formatting (Ctrl+R)"], "|",
    ["cloze", "[&hellip;]", "Cloze, next number (Ctrl+Shift+C)"], ["cloze-same", "[&hellip;]<sup>=</sup>", "Cloze, same number (Ctrl+Shift+Alt+C)"],
    ["math", "<i>&fnof;</i>", "Inline maths \\( \\) (Ctrl+M)"], ["mathblock", "<i>&Sigma;</i>", "Display maths \\[ \\] (Ctrl+Shift+M)"],
    ["image", W.OSRIcon("image"), "Add an image (you can paste or drop one too)"], ["html", "&lt;/&gt;", "Edit the HTML (Ctrl+Shift+X)"]];
  function editorToolbar() {
    return '<div class="osr-fmt" role="toolbar" aria-label="Formatting">' + FMT.map(function (b) {
      return b === "|" ? '<span class="osr-fmt-sep"></span>' : '<button type="button" data-c="' + b[0] + '" title="' + H.keyLabel(b[2]) + '" aria-label="' + H.keyLabel(b[2]) + '">' + b[1] + "</button>";
    }).join("") + '<input type="color" data-x="colpick" value="' + esc(O.settings().fmtColor || "#d33c3c") + '" aria-label="Text colour" hidden><input type="file" accept="image/*" data-x="imgpick" hidden></div>';
  }
  // Images are stored by name (as Anki does); the editor shows them from
  // this browser's media store and writes the bare names back.
  function showImages(/** @type {HTMLElement} */ root) {
    $$("img", root).forEach(function (img) {
      var src = img.getAttribute("src") || ""; if (/^(data:|blob:)/.test(src) || img.dataset.name) return;
      var name = decodeURIComponent(src.split("/").pop()); img.dataset.name = name;
      O.mediaUrl(name).then(function (u) { if (u) img.src = u; else img.classList.add("osr-img-missing"); });
    });
  }
  function insertImage(/** @type {File} */ file, f) {
    if (!file || !/^image\//.test(file.type)) return;
    if (file.size > 20e6) { T.toast("That image is too big."); return; }
    O.storeImage(file).then(function (r) {
      if (f) f.focus();
      D.execCommand("insertHTML", false, '<img src="' + esc(r.name) + '" data-name="' + esc(r.name) + '">');
      var im = $$('img[data-name="' + r.name + '"]', f || D).pop(); if (im) im.src = r.url;
    }, function (e) { T.toast(e.message || "That image couldn't be added.", "error"); });
  }
  // Listeners on a container that is redrawn in place are dropped and added
  // again, so they never pile up.
  function freshSignal(root) { if (root._edAbort) root._edAbort.abort(); root._edAbort = new AbortController(); return root._edAbort.signal; }
  function wireEditor(/** @type {HTMLElement} */ root) {
    /** @type {any} */ var last = null, sig = freshSignal(root), on = function (/** @type {string} */ t, /** @type {(...args: any[]) => any} */ fn) { root.addEventListener(t, fn, { signal: sig }); };
    on("focusin", function (e) { if (e.target.classList && e.target.classList.contains("osr-fld")) last = e.target; });
    showImages(root);
    var colpick = $('[data-x="colpick"]', root), imgpick = $('[data-x="imgpick"]', root);
    function wrap(/** @type {string} */ a, /** @type {string} */ b) {
      if (!last) return; last.focus();
      var txt = W.getSelection().toString();
      D.execCommand("insertText", false, a + txt + b);
    }
    function doCmd(c) {
      if (c === "cloze" || c === "cloze-same") return cloze(last, c === "cloze-same");
      if (c === "math") return wrap("\\(", "\\)");
      if (c === "mathblock") return wrap("\\[", "\\]");
      if (c === "image") { if (imgpick) imgpick.click(); return; }
      if (c === "html") return toggleHtml(last);
      if (last) last.focus();
      if (c === "color") return D.execCommand("foreColor", false, (colpick && colpick.value) || "#d33c3c");
      if (c === "hilite") return D.execCommand("hiliteColor", false, "#fff3a3");
      D.execCommand(c);
    }
    $$(".osr-fmt [data-c]", root).forEach(function (b) {
      b.onmousedown = function (/** @type {Event} */ e) { e.preventDefault(); };
      b.onclick = function () { doCmd(b.dataset.c); };
    });
    if (colpick) colpick.onchange = function () { O.settings().fmtColor = colpick.value; save(); doCmd("color"); };
    if (imgpick) imgpick.onchange = function () { insertImage(imgpick.files[0], last); imgpick.value = ""; };
    on("keydown", function (e) {
      var k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (!e.target.closest || !e.target.closest(".osr-fld")) return;
      last = e.target.closest(".osr-fld");
      if (mod && e.shiftKey && (k === "c" || e.code === "KeyC")) { e.preventDefault(); cloze(last, e.altKey); return; }
      if (mod && e.shiftKey && k === "x") { e.preventDefault(); toggleHtml(last); return; }
      if (mod && k === "m") { e.preventDefault(); doCmd(e.shiftKey ? "mathblock" : "math"); return; }
      if (mod && (k === "=" || k === "+")) { e.preventDefault(); D.execCommand(e.shiftKey ? "superscript" : "subscript"); return; }
      if (mod && k === "r") { e.preventDefault(); D.execCommand("removeFormat"); return; }
      if (e.key === "F7") { e.preventDefault(); doCmd("color"); return; }
      if (e.key === "F8") { e.preventDefault(); if (colpick) colpick.click(); }
    });
    on("paste", function (e) {
      if (!e.target.closest || !e.target.closest(".osr-fld")) return;
      var files = Array.prototype.slice.call(e.clipboardData.files || []).filter(function (f) { return /^image\//.test(f.type); });
      e.preventDefault();
      if (files.length) { insertImage(files[0], e.target.closest(".osr-fld")); return; }
      var html = e.clipboardData.getData("text/html"), txt = e.clipboardData.getData("text/plain");
      if (html && !e.shiftKey) D.execCommand("insertHTML", false, sanitize(html)); else D.execCommand("insertText", false, txt);
    });
    on("dragover", function (e) { if (e.target.closest && e.target.closest(".osr-fld")) e.preventDefault(); });
    on("drop", function (e) {
      var f = e.target.closest && e.target.closest(".osr-fld"); if (!f) return;
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file && /^image\//.test(file.type)) { e.preventDefault(); insertImage(file, f); }
    });
  }
  // The HTML editor: a plain text box under the field, kept in step.
  function toggleHtml(f) {
    if (!f) return;
    var box = f.nextElementSibling && f.nextElementSibling.classList.contains("osr-htmled") ? f.nextElementSibling : null;
    if (box) { box.remove(); f.focus(); return; }
    box = el('<textarea class="osr-htmled" spellcheck="false" aria-label="HTML"></textarea>');
    box.value = fieldHtml(f);
    f.insertAdjacentElement("afterend", box);
    box.oninput = function () { f.innerHTML = sanitize(box.value, true); showImages(f); f.dispatchEvent(new Event("input", { bubbles: true })); };
    box.focus();
  }
  /** @param {any=} keepStyle */ function sanitize(html, keepStyle) {
    // an inert <template>: nothing pasted loads or fires (onerror) while it's cleaned
    var tp = D.createElement("template"); tp.innerHTML = String(html == null ? "" : html); var t = tp.content;
    $$("script,meta,link,iframe,object,embed,base,form" + (keepStyle ? "" : ",style"), t).forEach(function (x) { x.remove(); });
    $$("*", t).forEach(function (x) { Array.prototype.slice.call(x.attributes).forEach(function (a) {
      var ok = keepStyle ? !/^on/i.test(a.name) && !/^\s*javascript:/i.test(a.value) : /^(href|src|alt|colspan|rowspan)$/.test(a.name) || (a.name === "style" && /^(color|background-color|font-weight|font-style|text-decoration)[^;]*;?\s*$/i.test(a.value));
      if (!ok) x.removeAttribute(a.name);
    }); });
    return tp.innerHTML;
  }
  function cloze(f, same) {
    if (!f || !f.classList || !f.classList.contains("osr-fld")) return;
    var all = $$(".osr-fld", f.closest("[data-x=fields]") || f.parentNode.parentNode).map(function (x) { return x.innerHTML; }).join(" "), n = 0;
    all.replace(/\{\{c(\d+)::/g, function (m, k) { n = Math.max(n, +k); });
    var sel = W.getSelection(), txt = sel.rangeCount ? sel.toString() : "";
    f.focus();
    var num = same ? Math.max(1, n) : n + 1;
    D.execCommand("insertText", false, "{{c" + num + "::" + txt + "}}");
    if (!txt) { var s2 = W.getSelection(); if (s2.rangeCount) { s2.modify && s2.modify("move", "backward", "character"); s2.modify && s2.modify("move", "backward", "character"); } }
  }
  function fieldsHtml(m, values, pins) {
    return m.fields.map(function (/** @type {string} */ name, i) {
      return '<div class="osr-fieldrow"><div class="osr-fieldname"><span id="fl' + i + '">' + esc(name) + "</span>" + (pins ? '<button type="button" class="osr-pin' + (pins[i] ? " on" : "") + '" data-pin="' + i + '" title="Keep this field’s text for the next note" aria-pressed="' + !!pins[i] + '">' + W.OSRIcon("pin") + '</button>' : "") + '</div><div class="osr-fld" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="fl' + i + '" data-i="' + i + '">' + K.sanitize(values && values[i] || "") + "</div></div>";
    }).join("");
  }
  function fieldHtml(f) {
    var c = f.cloneNode(true);
    $$("img[data-name]", c).forEach(function (img) { img.setAttribute("src", img.dataset.name); img.removeAttribute("data-name"); img.removeAttribute("class"); });
    var h = c.innerHTML.trim();
    return h === "<br>" ? "" : h;
  }
  function readFields(/** @type {HTMLElement} */ root) { return $$(".osr-fld", root).map(fieldHtml); }
  // Tag box with suggestions from the collection's tags.
  function tagBox(input) {
    var wrap = input.parentNode; wrap.classList.add("osr-tagbox");
    /** @type {any} */ var box = null, idx = -1, /** @type {any} */ all = null;
    function cur() { var v = input.value, p = input.selectionStart || v.length, st = v.lastIndexOf(" ", p - 1) + 1; return { st: st, en: p, w: v.slice(st, p) }; }
    function close() { if (box) box.parentNode.removeChild(box); box = null; idx = -1; }
    function pick(t) { var c = cur(), v = input.value; input.value = v.slice(0, c.st) + t + " " + v.slice(c.en).replace(/^\S*\s?/, ""); input.dispatchEvent(new Event("input", { bubbles: true })); close(); input.focus(); }
    input.addEventListener("input", function (e) {
      if (!e.isTrusted) return;
      var w = cur().w.toLowerCase(); if (!w) { close(); return; }
      all = all || col().allTags();
      var have = input.value.toLowerCase().split(/\s+/);
      var list = all.filter(function (t) { var l = t.tag.toLowerCase(); return l.indexOf(w) >= 0 && have.indexOf(l) < 0; }).sort(function (a, b) { return Number(b.tag.toLowerCase().startsWith(w)) - Number(a.tag.toLowerCase().startsWith(w)) || b.n - a.n; }).slice(0, 8);
      if (!list.length) { close(); return; }
      if (!box) { box = el('<div class="osr-tagsugg" role="listbox"></div>'); wrap.appendChild(box); }
      box.innerHTML = list.map(function (t) { return '<button type="button" role="option" data-t="' + esc(t.tag) + '"><span>' + esc(t.tag) + '</span><span class="dim small">' + t.n + "</span></button>"; }).join("");
      idx = -1;
      $$("button", box).forEach(function (b) { b.onmousedown = function (/** @type {Event} */ ev) { ev.preventDefault(); pick(b.dataset.t); }; });
    });
    input.addEventListener("keydown", function (e) {
      if (!box) return;
      var bs = $$("button", box);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length; bs.forEach(function (b, i) { b.classList.toggle("on", i === idx); }); }
      else if ((e.key === "Enter" || e.key === "Tab") && idx >= 0) { e.preventDefault(); e.stopPropagation(); pick(bs[idx].dataset.t); }
      else if (e.key === "Escape") { e.stopPropagation(); close(); }
    });
    input.addEventListener("blur", function () { setTimeout(close, 120); });
    input.addEventListener("focus", function () { all = null; });
  }
  function dupeWatch(root, getMid, exceptNid) {
    var hint = $('[data-x="dupe"]', root), /** @type {number} */ t;
    if (!hint) return;
    function check() {
      var f = $(".osr-fld", root); if (!f) return;
      var v = fieldHtml(f), mid = getMid();
      if (v && col().isDupe(mid, v, exceptNid)) {
        hint.innerHTML = 'Already in your collection. <button type="button" class="osr-link">Show</button>';
        $("button", hint).onclick = function () { O.go("browse", { q: "dupe:" + mid + "," + K.stripHtml(v).replace(/([\\"*_:,])/g, "\\$1") }); };
      } else hint.textContent = "";
    }
    root.addEventListener("input", function (e) {
      var f = e.target.closest && e.target.closest(".osr-fld");
      if (f && f.dataset.i === "0") { clearTimeout(t); t = setTimeout(check, 250); }
    }, root._edAbort ? { signal: root._edAbort.signal } : undefined);
    check();
  }

  // for the screen files after this one
  Object.assign(H, { editorToolbar: editorToolbar, wireEditor: wireEditor, fieldsHtml: fieldsHtml, fieldHtml: fieldHtml, readFields: readFields, sanitize: sanitize, tagBox: tagBox, dupeWatch: dupeWatch });
})(window);
