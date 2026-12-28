/* Socratic Review — the Browse screen: search, table, sidebar, bulk actions and
   the side editor.
   Split out of tabs.js, which loads first and shares its helpers as T._ (H);
   pages.js loads this on the home and tab pages. */
(function (W) {
  "use strict";
  var T = W.OSRTabs, H = T && T._; if (!H || !H.O) return;
  var O = H.O, K = O.K, esc = K.esc, D = W.document, col = H.col;
  var $ = H.$, $$ = H.$$, el = H.el, plural = H.plural, fmtDate = H.fmtDate, dueText = H.dueText, ivlText = H.ivlText, deckOptions = H.deckOptions,
    save = H.save, modal = H.modal, closeModal = H.closeModal, ask = H.ask, menu = H.menu, TABS = H.TABS, cardInfo = H.cardInfo,
    setDueDialog = H.setDueDialog, keyLabel = H.keyLabel, editorToolbar = H.editorToolbar, wireEditor = H.wireEditor, fieldsHtml = H.fieldsHtml,
    readFields = H.readFields, tagBox = H.tagBox, dupeWatch = H.dupeWatch;

  // ------------------------------------------------------------ Browse
  /** @type {{ q: string, sel: Record<string, any>, sort: string, dir: number, active: number|null, last: number|null, side: boolean, [more: string]: any }} */
  var br = { q: "", sel: {}, sort: "due", dir: 1, active: null, last: null, side: O.settings().browseSide !== false && W.innerWidth > 1100 };
  /** @type {Array<[number,string,string]>} */
  var BASE_FLAGS = [[1, "Red", "#d64545"], [2, "Orange", "#e8913a"], [3, "Green", "#4caf50"], [4, "Blue", "#3b7fc4"], [5, "Pink", "#e46fb5"], [6, "Turquoise", "#2bb3b0"], [7, "Purple", "#8a5cd1"]];
  // The reviewer's custom flag names and colours (Onigiri's flag settings) apply here too.
  var FLAGS = BASE_FLAGS;
  function customFlags() {
    var cfg = /** @type {Record<string, any>} */ ({}); try { cfg = (W.OSROnigiri && W.OSROnigiri.getConfig && (W.OSROnigiri.getConfig().onigiri_reviewer_flag_icons || {})) || {}; } catch (e) {}
    FLAGS = BASE_FLAGS.map(function (f) {
      var c = cfg[f[0]] || {}, color = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test(String(c.color || "").trim()) ? String(c.color).trim() : f[2];
      D.documentElement.style.setProperty("--rf-flag" + f[0], color);
      return [f[0], (c.label && String(c.label).trim()) || f[1], color];
    });
  }
  // Columns, as in Anki's browser. [key, label, cards, notes]
  var BCOLS = {
    sfld: ["Sort field", 1, 1], question: ["Question", 1, 0], answer: ["Answer", 1, 0], deck: ["Deck", 1, 1], due: ["Due", 1, 0],
    ivl: ["Interval", 1, 0], dif: ["Difficulty", 1, 0], stab: ["Stability", 1, 0], ret: ["Retrievability", 1, 0], reps: ["Reviews", 1, 1],
    lapses: ["Lapses", 1, 1], created: ["Created", 1, 1], edited: ["Edited", 1, 1], ntype: ["Note type", 1, 1], tmpl: ["Card", 1, 0],
    cards: ["Cards", 0, 1], tags: ["Tags", 1, 1], pos: ["Position", 1, 0]
  };
  function bcols() {
    var s = O.settings(), notes = s.browseNotes, key = notes ? "browseColsN" : "browseCols";
    var list = (s[key] || (notes ? ["sfld", "ntype", "cards", "tags", "created"] : ["question", "deck", "due", "ivl", "dif", "reps", "lapses"])).filter(function (k) { return BCOLS[k] && BCOLS[k][notes ? 2 : 1]; });
    return list.length ? list : ["sfld"];
  }
  TABS.browse = function (body, args, tools) {
    customFlags();
    if (args.q != null) br.q = args.q;
    if (args.edit) { br.active = args.edit; br.sel = /** @type {Record<string, any>} */ ({}); br.sel[args.edit] = 1; }
    var s = O.settings();
    tools.innerHTML = '<input type="search" id="osr-search" class="osr-search" placeholder="Search cards or notes" aria-label="Search" value="' + esc(br.q) + '">' +
      '<div class="osr-seg small" role="group" aria-label="Show"><button type="button" data-mode="cards" class="' + (s.browseNotes ? "" : "on") + '">Cards</button><button type="button" data-mode="notes" class="' + (s.browseNotes ? "on" : "") + '">Notes</button></div>' +
      '<button type="button" class="osr-btn icon" data-x="tools" title="Browser tools" aria-label="Browser tools">' + W.OSRIcon("ellipsis") + '</button>';
    body.innerHTML = '<div class="osr-browse' + (br.side ? " with-side" : "") + '"><nav class="osr-bside" data-x="side" aria-label="Filters"></nav><div class="osr-bulk" data-x="bulk"></div><div class="osr-tablewrap" data-x="tw"></div><aside class="osr-editor" data-x="ed"></aside></div>';
    var q = $("#osr-search", tools);
    q.oninput = function () { clearTimeout(body._timer); body._timer = setTimeout(function () { br.q = q.value; run(body); }, 180); };
    q.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); br.q = q.value; run(body); } };
    $$("[data-mode]", tools).forEach(function (b) { b.onclick = function () { s.browseNotes = b.dataset.mode === "notes"; save(); $$("[data-mode]", tools).forEach(function (x) { x.classList.toggle("on", x === b); }); run(body); }; });
    $('[data-x="tools"]', tools).onclick = function () { browserTools(this, body); };
    sidebar(body);
    run(body);
    if (q.isConnected && !args.edit && !W.matchMedia("(pointer:coarse)").matches) setTimeout(function () { if (q.isConnected) q.focus(); }, 30);
  };
  /** @param {any=} add */ function setQuery(body, v, add) {
    var q = $("#osr-search");
    br.q = add && br.q.trim() ? br.q.trim() + " " + v : v;
    if (q) q.value = br.q; run(body);
  }
  function quoteTerm(/** @type {string} */ k, /** @type {string} */ v) { v = String(v).replace(/[\\*_]/g, "\\$&"); return /[\s"()]/.test(v) ? '"' + k + ":" + v.replace(/"/g, '\\"') + '"' : k + ":" + v; }
  // The sidebar: saved searches, today, card state, flags, decks, note types and tags.
  function sidebar(body) {
    var side = $('[data-x="side"]', body), C = col(), s = O.settings();
    /** @param {any=} extra */ function item(label, q, extra) { return '<button type="button" class="osr-bside-i" data-q="' + esc(q) + '"' + (extra || "") + ">" + label + "</button>"; }
    var tags = C.allTags(), tree = /** @type {Record<string, any>} */ ({});
    tags.forEach(function (t) { var parts = t.tag.split("::"), path = ""; parts.forEach(function (p, i) { path = path ? path + "::" + p : p; if (!tree[path]) tree[path] = { name: p, depth: i, n: 0 }; }); tree[t.tag].n = t.n; });
    var saved = s.savedSearches || [];
    side.innerHTML =
      (saved.length ? "<h4>Saved searches</h4>" + saved.map(function (x, i) { return '<div class="osr-bside-row">' + item(esc(x.name), x.q) + '<button type="button" class="osr-bside-x" data-unsave="' + i + '" aria-label="Forget this search">' + W.OSRIcon("x") + '</button></div>'; }).join("") : "") +
      "<h4>Today</h4>" + item("Due today", "prop:due=0") + item("Added today", "added:1") + item("Edited today", "edited:1") + item("Studied today", "rated:1") + item("Again today", "rated:1:1") + item("Overdue", "prop:due<0") +
      "<h4>Card state</h4>" + item("New", "is:new") + item("Learning", "is:learn") + item("Review", "is:review") + item("Hidden", "is:suspended OR is:buried") + item("Suspended", "is:suspended") + item("Buried", "is:buried") + item("Marked", "tag:marked") + item("Leeches", "tag:leech") +
      "<h4>Flags</h4>" + FLAGS.map(function (f) { return item('<i class="osr-flagdot" style="background:' + f[2] + '"></i>' + f[1], "flag:" + f[0]); }).join("") + item("No flag", "flag:0") +
      "<h4>Decks</h4>" + item("Whole collection", "") + C.decksSorted().map(function (d) { var dp = d.name.split("::").length - 1; return item((d.dyn ? W.OSRIcon("funnel") + " " : "") + esc(d.name.split("::").pop()), quoteTerm("deck", d.name), ' style="padding-left:' + (10 + dp * 12) + 'px"'); }).join("") +
      "<h4>Note types</h4>" + C.models().map(function (x) { return item(esc(x.m.name), quoteTerm("note", x.m.name)); }).join("") +
      '<h4>Tags <button type="button" class="osr-link small" data-x="untagged">untagged</button></h4>' + (Object.keys(tree).length ? Object.keys(tree).sort(function (a, b) { return a.localeCompare(b); }).map(function (p) {
        var t = tree[p]; return '<div class="osr-bside-row">' + item(esc(t.name) + (t.n ? ' <span class="dim small">' + t.n + "</span>" : ""), quoteTerm("tag", p), ' style="padding-left:' + (10 + t.depth * 12) + 'px"') + '<button type="button" class="osr-bside-x" data-tag="' + esc(p) + '" aria-label="Tag actions">' + W.OSRIcon("ellipsis") + '</button></div>';
      }).join("") : '<p class="dim small">No tags yet.</p>');
    $$("[data-q]", side).forEach(function (b) { b.onclick = function (e) { setQuery(body, b.dataset.q, e.ctrlKey || e.metaKey || e.shiftKey); }; });
    $('[data-x="untagged"]', side).onclick = function () { setQuery(body, "tag:none"); };
    $$("[data-unsave]", side).forEach(function (b) { b.onclick = function () { saved.splice(+b.dataset.unsave, 1); s.savedSearches = saved; save(); sidebar(body); }; });
    $$("[data-tag]", side).forEach(function (b) {
      b.onclick = function () {
        var t = b.dataset.tag;
        menu(b, [
          { label: "Search", fn: function () { setQuery(body, quoteTerm("tag", t)); } },
          { label: "Rename…", fn: function () { ask("Rename tag", "New name (its child tags move with it)", t, "Rename", function (/** @type {string} */ v) { v = v.trim().replace(/\s+/g, "_"); if (!v || v === t) return; var n = C.renameTag(t, v); save(); sidebar(body); run(body); T.toast(plural(n, "note") + " updated."); }); } },
          { label: "Delete", danger: true, fn: function () { T.confirm("Remove the tag “" + t + "”?", "It comes off every note that has it, with its child tags. The notes stay.", "Remove tag", function () { var n = C.removeTag(t); save(); sidebar(body); run(body); T.toast("Removed from " + plural(n, "note") + "."); }, true); } }
        ]);
      };
    });
  }
  function noteOf(/** @type {OSRCard} */ c) { return col().note[c.nid]; }
  function sortFieldText(n) { var m = col().d.models[n.mid] || { sortf: 0 }; return K.stripHtml(n.f[m.sortf || 0] || "").replace(/\s+/g, " ").trim(); }
  /** @param {any=} cs */ function cellText(k, c, /** @type {OSRNote} */ n, /** @type {OSRCol} */ C, cs) {
    var m = C.d.models[n.mid] || /** @type {any} */ ({ name: "?", tmpls: [] });
    switch (k) {
      case "sfld": return sortFieldText(n);
      case "question": case "answer": return C.listText(c)[k];
      case "deck": var dk = C.deck[c.did] || /** @type {any} */ ({}); return (dk.name || "").split("::").pop() + (c.odid ? " (" + ((C.deck[c.odid] || {}).name || "").split("::").pop() + ")" : "");
      case "due": return dueText(c);
      case "ivl": return ivlText(c);
      case "dif": return c.d ? Math.round((c.d - 1) / 9 * 100) + "%" : "—";
      case "stab": return c.s ? K.fmtIvl(c.s * 86400) : "—";
      case "ret": var R = C.retrievability(c); return R == null ? "—" : Math.round(R * 100) + "%";
      case "reps": return String(cs ? cs.reduce(function (a, x) { return a + (x.reps || 0); }, 0) : c.reps || 0);
      case "lapses": return String(cs ? cs.reduce(function (a, x) { return a + (x.lapses || 0); }, 0) : c.lapses || 0);
      case "created": return fmtDate(K.idMs(n.id));
      case "edited": return n.mod ? fmtDate(n.mod * 1000) : "—";
      case "ntype": return m.name;
      case "tmpl": return m.cloze ? "Cloze " + (c.ord + 1) : (m.tmpls[c.ord] || {}).name || "Card " + (c.ord + 1);
      case "cards": return String((C.cardsOf[n.id] || []).length);
      case "tags": return n.tags.join(" ");
      case "pos": return c.type === 0 ? "#" + c.due : "—";
    }
    return "";
  }
  function grip(node, /** @type {string} */ label, value, min, max, /** @type {number} */ direction, change) {
    var bar = D.createElement("span");
    bar.className = "osr-grip"; bar.tabIndex = 0;
    bar.setAttribute("role", "separator"); bar.setAttribute("aria-label", label);
    bar.setAttribute("aria-orientation", "vertical");
    bar.setAttribute("aria-valuemin", min); bar.setAttribute("aria-valuemax", max);
    function apply(v) {
      value = Math.round(Math.max(min, Math.min(max, v)));
      bar.setAttribute("aria-valuenow", value); change(value);
    }
    apply(value);
    bar.onkeydown = function (e) {
      if (!/^Arrow(Left|Right)$/.test(e.key)) return;
      e.preventDefault(); apply(value + (e.key === "ArrowLeft" ? -10 : 10) * direction); save();
    };
    bar.onpointerdown = function (e) {
      e.preventDefault(); e.stopPropagation(); bar.setPointerCapture(e.pointerId);
      var x = e.clientX, initial = value;
      bar.onpointermove = function (ev) { apply(initial + (ev.clientX - x) * direction); };
      bar.onlostpointercapture = function () { bar.onpointermove = null; save(); };
    };
    node.appendChild(bar); return bar;
  }
  function run(body) {
    clearTimeout(body._timer);
    if (T.flushEditor) T.flushEditor();
    var C = col(), s = O.settings(), notesMode = !!s.browseNotes, cols = bcols();
    if (!BCOLS[br.sort] || cols.indexOf(br.sort) < 0 && br.sort !== "due") br.sort = cols[0];
    var k = br.sort, dir = br.dir, tw = $('[data-x="tw"]', body), grid = tw.parentNode;
    if (!grid.dataset.ready) {
      grid.dataset.ready = "1";
      grip(grid, "Filters width", s.filterWidth || 185, 145, 300, 1, function (v) {
        grid.style.setProperty("--filters", v + "px"); s.filterWidth = v;
      }).classList.add("left");
      grip(grid, "Editor width", s.editorWidth || 345, 280, 600, -1, function (v) {
        grid.style.setProperty("--editor", v + "px"); s.editorWidth = v;
      }).classList.add("right");
    }
    var request = br.request = {}, args = [br.q, notesMode, k, dir];
    var oldTop = tw.dataset.query === br.q && tw.dataset.sort === k + dir ? tw.scrollTop : 0;
    tw.dataset.query = br.q; tw.dataset.sort = k + dir;
    function enable() {
      tw.removeAttribute("aria-busy"); tw.inert = false;
      $('[data-x="bulk"]', body).inert = false;
    }
    function fail(err) {
      if (br.request !== request) return;
      enable(); tw.onscroll = null;
      br.res = []; br.active = br.last = null; br.sel = /** @type {Record<string, any>} */ ({});
      tw.innerHTML = '<p class="osr-pad err">' + esc(err.message || "Invalid query") + ' <button type="button" class="osr-link">Search help</button></p>';
      $("button", tw).onclick = searchHelp; bulk(body); editor(body);
    }
    function ready(ids) {
      if (br.request !== request || C !== col()) return;
      enable();
      var res = br.res = ids.map(function (id) { return C.card[id]; }).filter(Boolean);
      var matched = new Set(ids);
      Object.keys(br.sel).forEach(function (id) { if (!matched.has(+id)) delete br.sel[id]; });
      if (!matched.has(br.active)) br.active = null;
      if (!matched.has(br.last)) br.last = null;
      drawResults(res);
    }
    if (O.jobs && C.d.cards.length > 1800) {
      tw.setAttribute("aria-busy", "true");
      tw.inert = true;
      $('[data-x="bulk"]', body).inert = true;
      O.jobs.rows(C, args).then(ready, fail);
    } else {
      try { ready(C.browseRows.apply(C, /** @type {any} */ (args))); } catch (e) { fail(e); }
    }
    function drawResults(res) {
    function isMobileBrowse() {
      return W.matchMedia ? W.matchMedia("(max-width: 700px)").matches : W.innerWidth <= 700;
    }
    var mobile = isMobileBrowse(), /** @type {any} */ tbody, /** @type {any} */ all, last = "", /** @type {any} */ frame;
    function rowHeight() { return mobile ? 76 : 40; }
    function spacer(/** @type {number} */ h) {
      // one cell: spanning columns a narrow window hides would leave a strip empty on the right
      return h ? '<tr aria-hidden="true" class="osr-gap"><td style="height:' + h + 'px"></td></tr>' : "";
    }
    function setupTable() {
      var headCols = mobile ? [cols[0]] : cols;
      tw.innerHTML = '<table class="osr-table osr-cards' + (mobile ? " osr-cards-mobile" : "") + '" aria-rowcount="' + (res.length + 1) + '"><thead><tr><th class="ck"><input type="checkbox" data-x="all" aria-label="Select all"></th>' +
        headCols.map(function (cc) { return '<th' + (mobile ? "" : ' draggable="true"') + ' data-k="' + cc + '" class="' + (k === cc ? "sorted " + (dir > 0 ? "asc" : "desc") : "") + '" aria-sort="' + (k === cc ? (dir > 0 ? "ascending" : "descending") : "none") + '"><button type="button" style="font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:inherit">' + BCOLS[cc][0] + "</button></th>"; }).join("") +
        (mobile ? "" : '<th class="colpick"><button type="button" class="osr-link" data-x="cols" title="Choose columns" aria-label="Choose columns">' + W.OSRIcon("sliders-horizontal") + '</button></th>') +
        '</tr></thead><tbody></tbody></table>' + (!res.length ? '<p class="osr-pad dim">Nothing matches. <button type="button" class="osr-link" data-x="help">Search help</button></p>' : "");
      var widths = s.columnWidths || {}, /** @type {any} */ dragged;
      $$("th[data-k]", tw).forEach(function (th, i) {
        var key = th.dataset.k;
        $("button", th).onclick = function () {
          if (br.sort === key) br.dir *= -1; else { br.sort = key; br.dir = 1; }
          body._focusColumn = key; run(body);
        };
        if (!mobile) {
          th.ondragstart = function (e) { dragged = i; e.dataTransfer.setData("text/plain", key); };
          th.ondragover = function (/** @type {Event} */ e) { if (dragged != null) e.preventDefault(); };
          th.ondrop = function (/** @type {Event} */ e) {
            if (dragged == null) return;
            e.preventDefault(); cols.splice(i, 0, cols.splice(dragged, 1)[0]);
            s[notesMode ? "browseColsN" : "browseCols"] = cols; save(); run(body);
          };
          th.ondragend = function () { dragged = null; };
          grip(th, BCOLS[key][0] + " width", widths[key] || (i === 0 ? 240 : key === "deck" ? 130 : 80), 60, 600, 1, function (v) {
            th.style.width = v + "px"; widths[key] = v;
          });
        }
      });
      s.columnWidths = widths;
      var focused = body._focusColumn && $('th[data-k="' + body._focusColumn + '"] button', tw);
      if (focused) focused.focus({ preventScroll: true });
      body._focusColumn = null;
      tbody = $("tbody", tw); all = $('[data-x="all"]', tw); last = "";
      var help = $('[data-x="help"]', tw); if (help) help.onclick = searchHelp;
      var colBtn = $('[data-x="cols"]', tw); if (colBtn) colBtn.onclick = function () { columnPicker(this, body); };
      all.onchange = function () { br.sel = /** @type {Record<string, any>} */ ({}); if (all.checked) res.forEach(function (c) { br.sel[c.id] = 1; }); selection(false); };
      tbody.onclick = function (e) {
        var tr = e.target.closest("tr[data-id]"); if (!tr) return;
        var id = +tr.dataset.id;
        if (e.target.type === "checkbox" || e.metaKey || e.ctrlKey) {
          if (br.sel[id]) delete br.sel[id]; else br.sel[id] = 1;
          br.last = id; selection(false); return;
        }
        if (e.shiftKey && br.last) {
          var a = res.indexOf(C.card[br.last]), b = res.indexOf(C.card[id]);
          res.slice(Math.min(a,b), Math.max(a,b) + 1).forEach(function (c) { br.sel[c.id] = 1; });
        } else { br.sel = /** @type {Record<string, any>} */ ({}); br.sel[id] = 1; }
        br.last = br.active = id; selection(true);
      };
      tbody.onkeydown = function (e) { if (e.key === "Enter" && e.target.dataset.id) e.target.click(); };
      tbody.ondblclick = function (e) { var tr = e.target.closest("tr[data-id]"); if (tr) preview(+tr.dataset.id); };
      var count = Object.keys(br.sel).length;
      all.checked = count > 0 && count === res.length; all.indeterminate = count > 0 && !all.checked;
    }
    function render() {
      frame = null;
      var nowMobile = isMobileBrowse();
      if (nowMobile !== mobile) {
        var oldH = rowHeight();
        var topIndex = Math.max(0, Math.floor(tw.scrollTop / oldH));
        mobile = nowMobile;
        setupTable();
        tw.scrollTop = topIndex * rowHeight();
      }
      var h = rowHeight();
      var start = Math.max(0, Math.floor(tw.scrollTop / h) - 8);
      var end = Math.min(res.length, start + Math.ceil((tw.clientHeight || W.innerHeight) / h) + 18);
      var key = (mobile ? "m:" : "d:") + start + "-" + end;
      if (last === key) return;
      last = key;
      tbody.innerHTML = spacer(start * h) + res.slice(start, end).map(function (/** @type {OSRCard} */ c, i) {
        var n = C.note[c.nid], cs = notesMode ? C.cardsOf[c.nid] : null;
        var cls = (br.sel[c.id] ? "sel " : "") + (c.queue === -1 ? "susp " : "") + (c.queue < -1 ? "buried " : "") + (c.flags ? "flag" + c.flags + " " : "") + (n.tags.indexOf("marked") >= 0 ? "marked " : "") + (br.active === c.id ? "active" : "");
        if (mobile) {
          var qText = cellText(cols[0], c, n, C, cs).slice(0, 220);
          var meta = [cellText("deck", c, n, C), dueText(c), c.queue < 0 ? "Hidden" : "", c.flags ? (FLAGS[c.flags - 1] || [0, "Flag " + c.flags])[1] + " flag" : ""].filter(Boolean).join(" · ");
          return '<tr tabindex="0" aria-rowindex="' + (start + i + 2) + '" data-id="' + c.id + '" class="' + cls + '"><td class="ck"><input type="checkbox" ' + (br.sel[c.id] ? "checked" : "") + ' aria-label="Select"></td>' +
            '<td class="q"><div class="osr-q-text">' + esc(qText) + '</div><small class="osr-q-meta">' + esc(meta) + "</small></td></tr>";
        }
        return '<tr tabindex="0" aria-rowindex="' + (start + i + 2) + '" data-id="' + c.id + '" class="' + cls + '"><td class="ck"><input type="checkbox" ' + (br.sel[c.id] ? "checked" : "") + ' aria-label="Select"></td>' +
          cols.map(function (cc, /** @type {number} */ idx) { return "<td" + (idx === 0 ? ' class="q"' : "") + ">" + esc(cellText(cc, c, n, C, cs).slice(0, 160)) + "</td>"; }).join("") + "<td></td></tr>";
      }).join("") + spacer((res.length - end) * h);
    }
    tw.onscroll = function () { if (!frame) frame = W.requestAnimationFrame(render); };
    if (tw._size) tw._size.disconnect();
    if (!tw._cleanup && W.osrDispose) {
      tw._cleanup = true;
      W.osrDispose(function () { if (tw._size) tw._size.disconnect(); });
    }
    if (W.ResizeObserver) { tw._size = new W.ResizeObserver(tw.onscroll); tw._size.observe(tw); }
    function selection(/** @type {boolean} */ open) {
      if (!tbody || !all) return;
      $$("tr[data-id]", tbody).forEach(function (tr) {
        var id = +tr.dataset.id;
        tr.classList.toggle("sel", !!br.sel[id]); tr.classList.toggle("active", id === br.active);
        var inp = $("input", tr); if (inp) inp.checked = !!br.sel[id];
      });
      var count = Object.keys(br.sel).length;
      all.checked = count > 0 && count === res.length; all.indeterminate = count > 0 && !all.checked;
      bulk(body); if (open) editor(body);
    }
    setupTable();
    render(); selection(true);
    tw.scrollTop = tw._restore || oldTop; tw._restore = 0; render();
    }
  }
  function columnPicker(anchor, /** @type {HTMLElement} */ body) {
    var s = O.settings(), notes = !!s.browseNotes, key = notes ? "browseColsN" : "browseCols", cur = bcols();
    menu(anchor, Object.keys(BCOLS).filter(function (k) { return BCOLS[k][notes ? 2 : 1]; }).map(function (k) {
      return { label: (cur.indexOf(k) >= 0 ? "✓ " : " ") + BCOLS[k][0], fn: function () {
        var list = bcols().slice(), i = list.indexOf(k);
        if (i >= 0) { if (list.length > 1) list.splice(i, 1); } else list.push(k);
        s[key] = list; save(); run(body);
      } };
    }));
  }
  function searchHelp() {
    var rows = [["dog cat", "notes with both words"], ["dog or cat", "either word"], ["-cat", "without cat"], ['"a dog"', "the exact phrase"], ["d_g, d*g", "one character / any characters"],
      ["front:dog", "the Front field is exactly dog (front:*dog* contains it)"], ["deck:Biology", "in a deck and its subdecks (deck:filtered for filtered decks)"], ["tag:anatomy", "tagged anatomy or anatomy::…  (tag:none for untagged)"],
      ["note:Basic, card:2", "by note type, by card template or number"], ["is:due is:new is:learn is:review", "card state"], ["is:suspended is:buried is:marked is:leech", "set aside"],
      ["flag:1 … flag:7", "red, orange, green, blue, pink, turquoise, purple"], ["added:7 edited:7 rated:7 rated:7:1", "in the last 7 days; rated:7:1 = answered Again"], ["introduced:30", "first studied in the last 30 days"],
      ["prop:ivl>=10 prop:due=1", "interval, due (days from today), reps, lapses, ease"], ["prop:s>30 prop:d>0.8 prop:r<0.8", "FSRS stability (days), difficulty (0–1), recall chance"], ["re:\\d{3}", "regular expression in any field"],
      ["nc:uber", "ignores accents"], ["w:dog", "whole word"], ["nid:123 cid:456", "by id"], ["dupe:basic,text", "notes of a type with this first field"]];
    modal('<h2>Search</h2><p class="dim small">The same syntax as Anki’s browser. Click an example to use it.</p><table class="osr-table compact osr-help">' + rows.map(function (r) { return '<tr><td><code><button type="button" class="osr-link" data-ex="' + esc(r[0].split(/,\s|\s…|\s(?=is:|prop:|rated:|edited:|cid:)/)[0]) + '">' + esc(r[0]) + "</button></code></td><td>" + esc(r[1]) + "</td></tr>"; }).join("") + '</table><div class="osr-actions"><button type="button" class="osr-btn primary" data-x="ok">Close</button></div>', { wide: true });
    $$("[data-ex]").forEach(function (b) { b.onclick = function () { closeModal(); var q = $("#osr-search"); if (q) { q.value = b.dataset.ex; q.dispatchEvent(new Event("input")); q.focus(); } }; });
    $('[data-x="ok"]').onclick = closeModal;
  }
  function selected() { return Object.keys(br.sel).map(Number).filter(function (id) { return col().card[id]; }); }
  function selNotes(ids) { var o = /** @type {Record<string, any>} */ ({}); ids.forEach(function (i) { o[col().card[i].nid] = 1; }); return Object.keys(o).map(Number); }
  function selCards(/** @type {number[]} */ ids) {
    // in notes mode a selected row stands for all of the note's cards
    if (!O.settings().browseNotes) return ids;
    /** @type {any[]} */ var out = []; selNotes(ids).forEach(function (n) { (col().cardsOf[n] || []).forEach(function (c) { out.push(c.id); }); }); return out;
  }
  // All selected hidden: unhide them all. Otherwise hide (suspend) them.
  function toggleHidden(C, ids, /** @type {(...args: any[]) => any} */ done) {
    if (ids.every(function (i) { return C.isHidden(C.card[i]); })) { var n = C.unhide(ids); done(n === 1 ? "Card unhidden." : n + " cards unhidden."); }
    else { C.suspend(ids, true); done(ids.length === 1 ? "Card hidden until you unhide it." : ids.length + " cards hidden until you unhide them."); }
  }
  function bulk(/** @type {HTMLElement} */ body) {
    var rowIds = selected(), b = $('[data-x="bulk"]', body), C = col();
    var ids = selCards(rowIds);
    b.innerHTML = '<button type="button" class="osr-btn icon osr-bside-tog" data-b="side" title="Filters" aria-label="Show filters">' + W.OSRIcon("funnel") + '</button><span class="dim">' + (br.res ? plural(br.res.length, O.settings().browseNotes ? "note" : "card") + (rowIds.length ? " · " + rowIds.length + " selected" : "") : "") + "</span>" +
      (rowIds.length ? '<button type="button" class="osr-btn" data-b="deck">Change deck</button><button type="button" class="osr-btn" data-b="susp" title="' + (ids.every(function (i) { return C.isHidden(C.card[i]); }) ? "Put back into review (unsuspend and unbury) (" + esc(keyLabel("Ctrl+J")) + ")" : "Suspend: hidden from review until you unhide (" + esc(keyLabel("Ctrl+J")) + ")") + '">' + (ids.every(function (i) { return C.isHidden(C.card[i]); }) ? "Unhide" : "Hide") + '</button><button type="button" class="osr-btn" data-b="more">More…</button>' : "");
    $('[data-b="side"]', b).onclick = function () { br.side = O.settings().browseSide = !br.side; save(); $(".osr-browse", body).classList.toggle("with-side", br.side); };
    if (!rowIds.length) return;
    var tutor = el('<button class="osr-btn" data-b="tutor">Ask tutor</button>');
    b.insertBefore(tutor, b.querySelector("[data-b=deck]"));
    tutor.onclick = function () { O.go("exam", { tutorCards: ids.slice() }); };
    function done(/** @type {string} */ msg) { save(); T.toast(msg); run(body); }
    $('[data-b="susp"]', b).onclick = function () { toggleHidden(C, ids, done); };
    $('[data-b="deck"]', b).onclick = function () {
      var d = modal('<h2>Change deck</h2><label class="osr-field"><span>Move ' + plural(ids.length, "card") + ' to</span><select data-x="did">' + deckOptions(C.d.conf.curDeck) + '</select></label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Move</button></div>');
      $('[data-x="no"]', d).onclick = closeModal;
      $('[data-x="go"]', d).onclick = function () { var to = +$('[data-x="did"]', d).value; if ((C.deck[to] || {}).dyn) { T.toast("Cards can’t be moved into a filtered deck by hand."); return; } C.setDeck(ids, to); closeModal(); done("Moved."); };
    };
    $('[data-b="more"]', b).onclick = function () {
      var nids = selNotes(rowIds), allMarked = nids.every(function (n) { return C.note[n].tags.indexOf("marked") >= 0; });
      menu(this, [...FLAGS.map(function (f) { return { label: "Flag " + f[1].toLowerCase(), key: "Ctrl+" + f[0], fn: function () { C.flag(ids, f[0]); done("Flagged."); } }; }),
        { label: "Remove flag", fn: function () { C.flag(ids, 0); done("Flag removed."); } },
        { label: allMarked ? "Unmark" : "Mark", key: "Ctrl+K", fn: function () { nids.forEach(function (n) { var nt = C.note[n]; C.setTags(nt, allMarked ? nt.tags.filter(function (t) { return t !== "marked"; }) : nt.tags.concat(["marked"])); }); done(allMarked ? "Unmarked." : "Marked."); } }, "-",
        { label: "Add tags…", key: "Ctrl+Shift+A", fn: function () { ask("Add tags", "Tags (space-separated)", "", "Add", function (/** @type {string} */ v) { var tg = v.split(/\s+/).filter(Boolean); nids.forEach(function (n) { var nt = C.note[n]; C.setTags(nt, nt.tags.concat(tg)); }); done("Tags added."); }); } },
        { label: "Remove tags…", fn: function () { ask("Remove tags", "Tags (space-separated)", "", "Remove", function (/** @type {string} */ v) { var tg = v.split(/\s+/).filter(Boolean).map(function (/** @type {string} */ t) { return t.toLowerCase(); }); nids.forEach(function (n) { var nt = C.note[n]; C.setTags(nt, nt.tags.filter(function (/** @type {string} */ t) { return tg.indexOf(t.toLowerCase()) < 0; })); }); done("Tags removed."); }); } },
        { label: "Find and replace…", key: "Ctrl+Alt+F", fn: function () { findReplace(nids, body); } },
        { label: "Change note type…", key: "Ctrl+Shift+M", fn: function () { if (T.changeNotetype) T.changeNotetype(nids, function () { br.sel = {}; done("Note type changed."); }); } }, "-",
        { label: "Hide until tomorrow (bury)", fn: function () { C.bury(ids); done("Hidden until tomorrow."); } },
        { label: "Set due date…", key: "Ctrl+Shift+D", fn: function () { setDueDialog(ids, function () { run(body); T.toast("Due date set."); }); } },
        { label: "Reposition new cards…", key: "Ctrl+Shift+S", fn: function () { reposition(ids, body); } },
        { label: "Forget (reset to new)…", key: "Ctrl+Alt+N", fn: function () { T.confirm("Reset " + plural(ids.length, "card") + " to new?", "Their review history stays, but they start again as new cards.", "Reset", function () { C.forget(ids); done("Reset to new."); }); } },
        { label: "Preview", key: "Ctrl+Shift+P", fn: function () { preview(br.active || rowIds[0]); } },
        { label: "Card info", key: "Ctrl+Shift+I", fn: function () { cardInfo(br.active || rowIds[0]); } }, "-",
        { label: "Delete " + plural(nids.length, "note"), key: "Ctrl+Del", danger: true, fn: function () { T.confirm("Delete " + plural(nids.length, "note") + "?", "All their cards go too, and from Anki when you next sync.", "Delete", function () { C.deleteNotes(nids); br.sel = {}; br.active = null; done("Deleted."); }, true); } }
      ]);
    };
  }
  function browserTools(anchor, /** @type {HTMLElement} */ body) {
    var C = col(), s = O.settings();
    menu(anchor, [
      { label: "Save this search…", fn: function () { if (!br.q.trim()) { T.toast("Type a search first."); return; } ask("Save search", "Name", br.q.slice(0, 40), "Save", function (/** @type {string} */ v) { (s.savedSearches = s.savedSearches || []).push({ name: v.trim() || br.q, q: br.q }); save(); sidebar(body); }); } },
      { label: "Create filtered deck from search…", fn: function () { if (T.filteredDialog) T.filteredDialog(null, br.q); } },
      { label: "Search help", fn: searchHelp }, "-",
      { label: "Find duplicates…", fn: function () { findDupes(body); } },
      { label: "Note types…", key: "Ctrl+Shift+N", fn: function () { O.go("notetypes", {}); } },
      { label: "Empty cards…", fn: emptyCards },
      { label: "Check database", fn: function () { var rep = C.checkDatabase(); save(); modal("<h2>Check database</h2>" + (rep.length ? "<ul>" + rep.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ul>" : "<p>Nothing needed fixing.</p>") + '<div class="osr-actions"><button type="button" class="osr-btn primary" data-do="close">Close</button></div>'); run(body); } },
      { label: "Clear unused tags", fn: function () { T.toast("Tags live on notes here, so unused tags vanish by themselves."); } }
    ]);
  }
  function emptyCards() {
    var C = col(), ids = C.emptyCards();
    if (!ids.length) { modal('<h2>Empty cards</h2><p>No empty cards.</p><div class="osr-actions"><button type="button" class="osr-btn primary" data-do="close">Close</button></div>'); return; }
    var byType = /** @type {Record<string, any>} */ ({}); ids.forEach(function (id) { var c = C.card[id], m = C.d.models[C.note[c.nid].mid]; byType[m.name] = (byType[m.name] || 0) + 1; });
    var d = modal("<h2>Empty cards</h2><p>" + plural(ids.length, "card") + " have nothing on the front any more (or their cloze number is gone):</p><ul>" + Object.keys(byType).map(function (k) { return "<li>" + esc(k) + ": " + byType[k] + "</li>"; }).join("") + '</ul><label class="osr-check"><input type="checkbox" data-x="keep" checked> Keep notes that would lose all their cards</label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary danger" data-x="go">Delete them</button></div>');
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var keep = $('[data-x="keep"]', d).checked, gone = /** @type {Record<string, any>} */ ({}); ids.forEach(function (i) { gone[i] = 1; });
      var list = ids.filter(function (id) { var c = C.card[id]; return !keep || (C.cardsOf[c.nid] || []).some(function (x) { return !gone[x.id]; }); });
      C.deleteCards(list); save(); closeModal(); T.toast(plural(list.length, "card") + " deleted.");
      if (T.page === "browse") O.go("browse", {});
    };
  }
  function findReplace(/** @type {number[]} */ nids, /** @type {HTMLElement} */ body) {
    var C = col(), fields = /** @type {Record<string, any>} */ ({}); nids.forEach(function (n) { (C.d.models[C.note[n].mid] || { fields: [] }).fields.forEach(function (f) { fields[f] = 1; }); });
    var d = modal('<h2>Find and replace</h2><label class="osr-field"><span>Find</span><input type="text" data-x="f" autofocus></label><label class="osr-field"><span>Replace with</span><input type="text" data-x="r"></label>' +
      '<label class="osr-field"><span>In</span><select data-x="in"><option value="*">All fields</option><option value="tags">Tags</option>' + Object.keys(fields).map(function (f) { return '<option value="' + esc(f) + '">' + esc(f) + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-check"><input type="checkbox" data-x="sel" checked> Selected notes only (' + nids.length + ')</label><label class="osr-check"><input type="checkbox" data-x="re"> Treat input as a regular expression</label><label class="osr-check"><input type="checkbox" data-x="case"> Match case</label>' +
      '<div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Replace</button></div>');
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var f = $('[data-x="f"]', d).value; if (!f) return;
      var pool = $('[data-x="sel"]', d).checked ? nids : C.d.notes.map(function (n) { return n.id; });
      try { var n = C.findReplace(pool, f, $('[data-x="r"]', d).value, { field: $('[data-x="in"]', d).value, regex: $('[data-x="re"]', d).checked, matchCase: $('[data-x="case"]', d).checked }); save(); closeModal(); T.toast(plural(n, "note") + " updated."); run(body); }
      catch (e) { T.toast(e.message, "error"); }
    };
  }
  function reposition(ids, /** @type {HTMLElement} */ body) {
    var C = col(), nw = ids.filter(function (i) { return C.card[i].type === 0; });
    if (!nw.length) { T.toast("Only new cards can be repositioned."); return; }
    var d = modal('<h2>Reposition new cards</h2><p class="dim small">' + plural(nw.length, "new card") + ". Positions now run from 0 to " + Math.max(0, (C.d.conf.nextPos || 1) - 1) + '.</p><div class="osr-row"><label class="osr-field"><span>Start position</span><input type="number" min="0" value="0" data-x="s"></label><label class="osr-field"><span>Step</span><input type="number" min="1" value="1" data-x="st"></label></div>' +
      '<label class="osr-check"><input type="checkbox" data-x="rand"> Randomise order</label><label class="osr-check"><input type="checkbox" data-x="shift"> Shift position of existing cards</label><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Reposition</button></div>');
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () { var n = C.reposition(nw, +$('[data-x="s"]', d).value, +$('[data-x="st"]', d).value, $('[data-x="rand"]', d).checked, $('[data-x="shift"]', d).checked); save(); closeModal(); T.toast(plural(n, "card") + " repositioned."); run(body); };
  }
  function findDupes(/** @type {HTMLElement} */ body) {
    var C = col(), ms = C.models();
    var d = modal('<h2>Find duplicates</h2><div class="osr-row"><label class="osr-field"><span>Note type</span><select data-x="m">' + ms.map(function (x) { return '<option value="' + esc(x.key) + '">' + esc(x.m.name) + "</option>"; }).join("") + '</select></label><label class="osr-field"><span>Field</span><select data-x="f"></select></label></div><label class="osr-check"><input type="checkbox" data-x="cur"> Only in the current search</label><div data-x="out"></div><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Close</button><button type="button" class="osr-btn primary" data-x="go">Search</button></div>', { wide: true });
    function fl() { var m = C.d.models[$('[data-x="m"]', d).value]; $('[data-x="f"]', d).innerHTML = m.fields.map(function (f, i) { return '<option value="' + i + '">' + esc(f) + "</option>"; }).join(""); }
    $('[data-x="m"]', d).onchange = fl; fl();
    $('[data-x="no"]', d).onclick = closeModal;
    $('[data-x="go"]', d).onclick = function () {
      var mid = $('[data-x="m"]', d).value, pool = $('[data-x="cur"]', d).checked && br.res ? selNotes(br.res.map(function (c) { return c.id; })) : null;
      var groups = C.findDupes(mid, +$('[data-x="f"]', d).value, pool), out = $('[data-x="out"]', d);
      out.innerHTML = groups.length ? '<p class="small">' + plural(groups.length, "set") + ' of duplicates. <button type="button" class="osr-link" data-x="tagall">Tag them all “duplicate”</button></p><ul class="osr-dupes">' + groups.slice(0, 200).map(function (g, i) { return '<li><button type="button" class="osr-link" data-g="' + i + '">' + esc(g.text.slice(0, 80)) + "</button> <span class=\"dim small\">" + g.nids.length + " notes</span></li>"; }).join("") + "</ul>" : "<p>No duplicates.</p>";
      $$("[data-g]", out).forEach(function (b) { b.onclick = function () { closeModal(); setQuery(body, "nid:" + groups[+b.dataset.g].nids.join(",")); }; });
      var ta = $('[data-x="tagall"]', out); if (ta) ta.onclick = function () { groups.forEach(function (g) { g.nids.forEach(function (n) { var nt = C.note[n]; C.setTags(nt, nt.tags.concat(["duplicate"])); }); }); save(); closeModal(); setQuery(body, "tag:duplicate"); };
    };
  }
  // Card preview: question, then answer; arrows step through the results.
  function preview(/** @type {number} */ cid) {
    var C = col(), list = (br.res || []).map(function (c) { return c.id; }), i = Math.max(0, list.indexOf(cid)), side = "q";
    if (!C.card[cid]) return;
    var d = modal('<div class="osr-prev-head"><b data-x="t"></b><span class="dim small" data-x="pos"></span></div><div class="osr-prev card" data-x="pv"></div><div class="osr-actions"><button type="button" class="osr-btn" data-x="prev" aria-label="Previous card">&larr;</button><button type="button" class="osr-btn" data-x="flip">Show answer</button><button type="button" class="osr-btn" data-x="next" aria-label="Next card">&rarr;</button><button type="button" class="osr-btn primary" data-x="close">Close</button></div>', { wide: true });
    function draw() {
      var c = C.card[list[i] || cid], h = C.renderCard(c), pv = $('[data-x="pv"]', d);
      pv.innerHTML = side === "q" ? h.q : h.a;
      O.media(pv, { side: side, focus: false });
      $('[data-x="t"]', d).textContent = cellText("tmpl", c, C.note[c.nid], C) + " · " + C.d.models[C.note[c.nid].mid].name;
      $('[data-x="pos"]', d).textContent = list.length ? (i + 1) + " of " + list.length : "";
      $('[data-x="flip"]', d).textContent = side === "q" ? "Show answer" : "Show question";
    }
    $('[data-x="flip"]', d).onclick = function () { side = side === "q" ? "a" : "q"; draw(); };
    $('[data-x="prev"]', d).onclick = function () { if (i > 0) { i--; side = "q"; draw(); } };
    $('[data-x="next"]', d).onclick = function () { if (i < list.length - 1) { i++; side = "q"; draw(); } };
    $('[data-x="close"]', d).onclick = closeModal;
    d.addEventListener("keydown", function (e) { if (e.key === "ArrowLeft") $('[data-x="prev"]', d).click(); else if (e.key === "ArrowRight") $('[data-x="next"]', d).click(); else if (e.key === " " || e.key === "Enter") { e.preventDefault(); $('[data-x="flip"]', d).click(); } });
    draw(); $('[data-x="flip"]', d).focus();
  }
  T.preview = preview;
  function editor(/** @type {HTMLElement} */ body) {
    if (T.flushEditor) T.flushEditor();
    var ed = $('[data-x="ed"]', body), C = col(), c = br.active ? C.card[br.active] : undefined;
    ed.parentNode.classList.toggle("editing", !!c);
    if (!c) { ed.innerHTML = '<p class="dim osr-pad"><span class="osr-touch-only">Tap a card to edit it.</span><span class="osr-kbd-hint">Choose a card to edit it. Double-click to preview.</span></p>'; return; }
    var shown = c, n = C.note[c.nid], m = C.d.models[n.mid];
    ed.innerHTML = '<div class="osr-ed-head"><b>' + esc(m.name) + '</b><span class="dim small">' + esc((C.deck[c.did] || {}).name) + '</span><button type="button" class="osr-link" data-x="pvw">Preview</button><button type="button" class="osr-link" data-x="info">Card info</button><button type="button" class="osr-link" data-x="done" aria-label="Close editor">Done</button></div>' +
      (m.io && T.ioEditor ? '<div class="osr-actions left"><button type="button" class="osr-btn" data-x="io">Edit occlusions…</button></div>' : "") +
      editorToolbar() + '<div data-x="fields">' + fieldsHtml(m, n.f) + "</div>" +
      '<label class="osr-field"><span>Tags</span><input type="text" data-x="tags" value="' + esc(n.tags.join(" ")) + '" autocomplete="off"></label><span class="osr-dupe" data-x="dupe" role="status"></span>' +
      '<div class="osr-preview" data-x="pv"></div>' +
      (T.args && T.args.back === "review" && O.review ? '<div class="osr-actions"><button type="button" class="osr-btn primary" data-x="back">Back to studying</button></div>' : "");
    $('[data-x="done"]', ed).onclick = function () {
      var row = $("tr.active", body); br.active = null; editor(body);
      if (row) { row.classList.remove("active"); row.focus({ preventScroll: true }); }
    };
    wireEditor(ed); tagBox($('[data-x="tags"]', ed)); dupeWatch(ed, function () { return n.mid; }, n.id);
    function pv() { var h = C.renderCard(shown), box = $('[data-x="pv"]', ed); box.innerHTML = '<div class="card">' + h.a + "</div>"; O.media(box, { side: "a", focus: false }); }
    pv();
    // Snapshot at input time, while the editor still belongs to this note.
    // Flushing also happens before a different selection, sync or navigation.
    function store() {
      var fields = readFields(ed), tags = $('[data-x="tags"]', ed).value.split(/\s+/).filter(Boolean);
      clearTimeout(ed.saveTimer);
      T.flushEditor = function () {
        clearTimeout(ed.saveTimer);
        T.flushEditor = null;
        if (col() !== C || C.note[n.id] !== n) return;
        if (fields.join("\u001f") === n.f.join("\u001f") && tags.join(" ") === n.tags.join(" ")) return;
        O.editNote(n, fields, tags);
        if (br.active === shown.id && ed.isConnected) pv();
        var td = $('tr[data-id="' + shown.id + '"] td.q', body);
        if (td && td.firstChild && td.firstChild.nodeType === 3) td.firstChild.nodeValue = cellText(bcols()[0], c, n, C).slice(0, 160);
      };
      ed.saveTimer = setTimeout(T.flushEditor, 300);
    }
    ed.addEventListener("input", store, { signal: ed._edAbort.signal });
    $('[data-x="info"]', ed).onclick = function () { cardInfo(shown.id); };
    $('[data-x="pvw"]', ed).onclick = function () { preview(shown.id); };
    var iob = $('[data-x="io"]', ed);
    if (iob) iob.onclick = function () {
      var img = /src=["']?([^"' >]+)/.exec(n.f[1] || "");
      var d = modal('<h2>Edit occlusions</h2><div data-x="io"></div><div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="ok">Save</button></div>', { wide: true });
      var io = T.ioEditor($('[data-x="io"]', d), { image: img ? decodeURIComponent(img[1]) : null, occl: n.f[0] });
      $('[data-x="no"]', d).onclick = closeModal;
      $('[data-x="ok"]', d).onclick = function () {
        var r = io.value(); if (!r.image || !r.occl) { T.toast("Draw at least one box."); return; }
        var f = n.f.slice(); f[0] = r.occl; f[1] = '<img src="' + esc(r.image) + '">';
        C.updateNote(n, f, n.tags); n.fdirty = 1; save(); closeModal(); run(body);
      };
    };
    var bk = $('[data-x="back"]', ed); if (bk) bk.onclick = function () { O.go("review", { name: C.deck[O.review.did].name, counts: C.counts(O.review.did) }); };
  }
  if (H.addKeys) H.addKeys("Browse (selected cards)", [["/", "Search"], ["Ctrl+1", "Flag (Ctrl+1 to Ctrl+7)"], ["Ctrl+K", "Mark or unmark"],
    ["Ctrl+Shift+A", "Add tags"], ["Ctrl+J", "Hide or unhide"], ["Ctrl+Shift+D", "Set due date"], ["Ctrl+Shift+S", "Reposition"],
    ["Ctrl+Alt+N", "Reset to new"], ["Ctrl+Alt+F", "Find and replace"], ["Ctrl+Shift+M", "Change note type"],
    ["Ctrl+Shift+P", "Preview"], ["Ctrl+Shift+I", "Card info"], ["Ctrl+Delete", "Delete notes"]], ["browse"]);
  D.addEventListener("keydown", function (e) {
    if (T.page !== "browse" || $(".osr-modal")) return;
    var mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), body = $("main.osr-tab .osr-tab-body"); if (!mod || !body) return;
    if ($(".osr-tablewrap[aria-busy]", body)) return;
    var ids = selCards(selected()); if (!ids.length) return;
    var C = col();
    if (/^[1-7]$/.test(e.key)) { e.preventDefault(); var all = ids.every(function (i) { return C.card[i].flags === +e.key; }); C.flag(ids, all ? 0 : +e.key); save(); run(body); return; }
    if (e.shiftKey && k === "p") { e.preventDefault(); preview(br.active || ids[0]); return; }
    if (e.shiftKey && k === "i") { e.preventDefault(); cardInfo(br.active || ids[0]); return; }
    if (k === "j" && !H.typing(e)) { e.preventDefault(); toggleHidden(C, ids, function (/** @type {string} */ msg) { save(); T.toast(msg); run(body); }); return; }
    if (e.altKey && k === "f") { e.preventDefault(); findReplace(selNotes(selected()), body); return; }
    if (e.shiftKey && k === "m" && T.changeNotetype) { e.preventDefault(); T.changeNotetype(selNotes(selected()), function () { br.sel = {}; save(); run(body); }); return; }
    if (e.shiftKey && k === "d") { e.preventDefault(); setDueDialog(ids, function () { run(body); }); return; }
    if (e.shiftKey && k === "s") { e.preventDefault(); reposition(ids, body); return; }
    // the bulk actions the More… menu advertises
    var nids = selNotes(selected());
    function done(/** @type {string} */ msg) { save(); run(body); T.toast(msg); }
    if (k === "k" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      var allMarked = nids.every(function (n) { return C.note[n].tags.indexOf("marked") >= 0; });
      nids.forEach(function (n) { var nt = C.note[n]; C.setTags(nt, allMarked ? nt.tags.filter(function (t) { return t !== "marked"; }) : nt.tags.concat(["marked"])); });
      done(allMarked ? "Unmarked." : "Marked."); return;
    }
    if (e.shiftKey && !e.altKey && k === "a") {
      e.preventDefault();
      ask("Add tags", "Tags (space-separated)", "", "Add", function (/** @type {string} */ v) { var tg = v.split(/\s+/).filter(Boolean); nids.forEach(function (n) { var nt = C.note[n]; C.setTags(nt, nt.tags.concat(tg)); }); done("Tags added."); });
      return;
    }
    if (e.altKey && !e.shiftKey && (k === "n" || e.code === "KeyN")) {
      e.preventDefault();
      T.confirm("Reset " + plural(ids.length, "card") + " to new?", "Their review history stays, but they start again as new cards.", "Reset", function () { C.forget(ids); done("Reset to new."); });
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && !H.typing(e)) {
      e.preventDefault();
      T.confirm("Delete " + plural(nids.length, "note") + "?", "All their cards go too, and from Anki when you next sync.", "Delete", function () { C.deleteNotes(nids); br.sel = {}; br.active = null; done("Deleted."); }, true);
      return;
    }
  });

  // Leaving Browse with a search still waiting to run: run it now (T.leavePanel).
  H.flushBrowse = function () {
    var body = $('main[data-tab="browse"] .osr-tab-body');
    if (body && body._timer) {
      clearTimeout(body._timer); body._timer = null;
      var q = $("#osr-search");
      if (q && q.value !== br.q) { br.q = q.value; run(body); }
    }
  };
  // for the screen files after this one
  Object.assign(H, { br: br, run: run });
})(window);
