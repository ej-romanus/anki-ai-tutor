/* Hashi Notes, Colors, Tags, Checklists & Slide-Out Reviewer Drawer (1:1 Onigiri Study Tool) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  var COLORS = [
    { id: "cream", hex: "#fff8dc", ink: "#2b2512", label: "Butter" },
    { id: "sakura", hex: "#fde2e4", ink: "#3f171b", label: "Sakura" },
    { id: "matcha", hex: "#e2f5e6", ink: "#12311b", label: "Matcha" },
    { id: "sora", hex: "#e0f2fe", ink: "#0f2c42", label: "Sora" },
    { id: "lav", hex: "#f3e8ff", ink: "#2d1645", label: "Wisteria" },
    { id: "slate", hex: "#272932", ink: "#eef0f6", label: "Midnight" }
  ];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function colorObj(val) {
    return COLORS.find(function (c) { return c.hex === val || c.id === val; }) || COLORS[0];
  }

  function openHashi(mode, opts) {
    opts = opts || {};
    var O = G.OSROnigiri;
    if (!O) return;
    var view = mode === "gallery" ? "gallery" : "notes";
    var showTrash = false;
    var query = "";
    var tagFilter = "";
    var activeId = null;

    var m = O.showModal({
      title: "Hashi Notes",
      subtitle: "Color-coded sticky notes, tags, checklists & card scratchpad",
      wide: true
    });
    if (!m) return;

    function allTags() {
      var set = {};
      (O.hashi.list({}) || []).forEach(function (n) {
        (n.tags || []).forEach(function (t) { set[t] = true; });
      });
      return Object.keys(set).sort();
    }

    function render() {
      var doc = m.doc;
      var notes = O.hashi.list({ query: query, trash: showTrash }).filter(function (n) {
        return !tagFilter || ((n.tags || []).indexOf(tagFilter) >= 0);
      });
      if (opts.note && view === "notes" && !activeId) {
        var created = O.hashi.save(opts.note);
        activeId = created.id;
        opts.note = null;
      }
      var cur = notes.find(function (n) { return n.id === activeId; }) || notes[0] || null;
      if (cur) activeId = cur.id;
      m.body.innerHTML = "";

      var top = doc.createElement("div");
      top.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;";
      top.innerHTML =
        '<button type="button" class="oni-m-tab' + (view === "notes" ? " on" : "") + '" id="oni-h-tab-notes">Editor</button>' +
        '<button type="button" class="oni-m-tab' + (view === "gallery" ? " on" : "") + '" id="oni-h-tab-gal">Gallery (' + O.hashi.list({}).length + ')</button>' +
        '<button type="button" class="oni-m-tab' + (showTrash ? " on" : "") + '" id="oni-h-tab-trash">Trash</button>' +
        '<input type="search" id="oni-h-search" value="' + esc(query) + '" placeholder="Search notes or #tags…" style="flex:1;min-width:160px;height:32px;padding:0 10px;border-radius:999px;border:1px solid rgba(127,127,127,.22);background:transparent;">' +
        '<button type="button" class="oni-m-btn" id="oni-h-new">+ New Note</button>';
      m.body.appendChild(top);

      var tagsList = allTags();
      if (tagsList.length) {
        var tBar = doc.createElement("div");
        tBar.className = "oni-m-tabs";
        tBar.style.marginBottom = "10px";
        [["", "All Tags"]].concat(tagsList.map(function (t) { return [t, "#" + t]; })).forEach(function (pair) {
          var tb = doc.createElement("button"); tb.type = "button";
          tb.className = "oni-m-tab" + (tagFilter === pair[0] ? " on" : "");
          tb.textContent = pair[1];
          tb.onclick = function () { tagFilter = pair[0]; render(); };
          tBar.appendChild(tb);
        });
        m.body.appendChild(tBar);
      }

      doc.getElementById("oni-h-tab-notes").onclick = function () { view = "notes"; render(); };
      doc.getElementById("oni-h-tab-gal").onclick = function () { view = "gallery"; render(); };
      doc.getElementById("oni-h-tab-trash").onclick = function () { showTrash = !showTrash; activeId = null; render(); };
      doc.getElementById("oni-h-search").oninput = function (e) {
        // render() rebuilds the box: keep typing in it
        query = e.target.value; var pos = e.target.selectionStart; render();
        var box = doc.getElementById("oni-h-search"); if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch (er) {} }
      };
      doc.getElementById("oni-h-new").onclick = function () {
        showTrash = false; view = "notes";
        var n = O.hashi.save({ title: "New Study Note", body: "", color: COLORS[0].hex, tags: [], cardFront: opts.cardFront || "", deck: opts.deck || "" });
        activeId = n.id;
        render();
      };

      if (view === "gallery") {
        var grid = doc.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(215px,1fr));gap:10px;";
        if (!notes.length) grid.innerHTML = "<div style='opacity:.65;padding:12px;'>No Hashi notes match.</div>";
        notes.forEach(function (n) {
          var co = colorObj(n.color);
          var card = doc.createElement("div");
          card.className = "oni-m-card";
          card.style.cssText = "margin:0;cursor:pointer;background:" + co.hex + ";color:" + co.ink + ";";
          card.innerHTML =
            '<div style="display:flex;justify-content:space-between;gap:6px;align-items:center;"><b>' + (n.pinned ? G.OSRIcon("pin") + " " : "") + esc(n.title || "Untitled") + '</b></div>' +
            (n.tags && n.tags.length ? '<div style="font-size:10.5px;opacity:.75;margin-top:3px;">' + n.tags.map(function (t) { return "#" + esc(t); }).join(" ") + '</div>' : '') +
            '<p style="font-size:12px;opacity:.88;margin:6px 0 0;white-space:pre-wrap;max-height:84px;overflow:hidden;">' + esc(n.body || "Empty note") + '</p>';
          card.onclick = function () { activeId = n.id; view = "notes"; render(); };
          grid.appendChild(card);
        });
        m.body.appendChild(grid);
        return;
      }

      var split = doc.createElement("div");
      split.style.cssText = "display:grid;grid-template-columns:220px 1fr;gap:12px;min-height:340px;";
      var listCol = doc.createElement("div");
      listCol.style.cssText = "display:flex;flex-direction:column;gap:6px;max-height:400px;overflow-y:auto;";
      if (!notes.length) listCol.innerHTML = "<div style='opacity:.6;font-size:12px;padding:8px;'>No notes here.</div>";
      notes.forEach(function (n) {
        var co = colorObj(n.color);
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-m-card";
        b.style.cssText = "margin:0;padding:10px 12px;text-align:left;cursor:pointer;border-left:5px solid " + co.hex + ";border-color:" + (cur && cur.id === n.id ? "var(--rf-accent,#2386d8)" : "rgba(127,127,127,.14)");
        b.innerHTML = '<div style="font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (n.pinned ? G.OSRIcon("pin") + " " : "") + esc(n.title || "Untitled") + '</div>' +
          '<div style="font-size:11px;opacity:.65;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(n.body || "…") + '</div>';
        b.onclick = function () { activeId = n.id; render(); };
        listCol.appendChild(b);
      });
      split.appendChild(listCol);

      var edCol = doc.createElement("div");
      edCol.className = "oni-m-card";
      if (cur) {
        var co = colorObj(cur.color);
        edCol.style.cssText = "margin:0;display:flex;flex-direction:column;gap:8px;background:" + co.hex + ";color:" + co.ink + ";";
        edCol.innerHTML =
          '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
            '<input type="text" id="oni-h-title" value="' + esc(cur.title || "") + '" placeholder="Note title" style="flex:1;min-width:150px;height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.26);background:rgba(255,255,255,.35);color:inherit;font-weight:600;">' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-h-pin">' + (cur.pinned ? "Unpin" : "Pin") + '</button>' +
            (cur.trashed
              ? '<button type="button" class="oni-m-btn is-ghost" id="oni-h-restore">Restore</button><button type="button" class="oni-m-btn is-ghost" id="oni-h-purge">Delete</button>'
              : '<button type="button" class="oni-m-btn is-ghost" id="oni-h-trash">Trash</button>') +
          '</div>' +
          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">' +
            COLORS.map(function (c) {
              return '<button type="button" data-h-col="' + c.hex + '" title="' + c.label + '" style="width:20px;height:20px;border-radius:50%;border:2px solid ' + (co.hex === c.hex ? "#111" : "rgba(0,0,0,.2)") + ';background:' + c.hex + ';cursor:pointer;"></button>';
            }).join("") +
            '<span style="width:1px;height:16px;background:rgba(127,127,127,.3);margin:0 4px;"></span>' +
            '<button type="button" class="oni-m-btn is-ghost" style="height:26px;padding:0 8px;font-size:11.5px;" data-h-fmt="bold"><b>B</b></button>' +
            '<button type="button" class="oni-m-btn is-ghost" style="height:26px;padding:0 8px;font-size:11.5px;" data-h-fmt="italic"><i>I</i></button>' +
            '<button type="button" class="oni-m-btn is-ghost" style="height:26px;padding:0 8px;font-size:11.5px;" data-h-fmt="check">' + G.OSRIcon("square-check") + ' Checklist</button>' +
            '<input type="text" id="oni-h-tags" value="' + esc((cur.tags || []).join(", ")) + '" placeholder="Tags (comma-separated)" style="flex:1;min-width:130px;height:28px;padding:0 8px;border-radius:8px;border:1px solid rgba(127,127,127,.26);background:rgba(255,255,255,.35);color:inherit;font-size:11.5px;">' +
          '</div>' +
          '<textarea id="oni-h-body" placeholder="Write your study note… Use - [ ] for interactive checklists" style="flex:1;min-height:200px;padding:10px;border-radius:12px;border:1px solid rgba(127,127,127,.26);background:rgba(255,255,255,.28);color:inherit;font:inherit;resize:vertical;"></textarea>';

        var ta = edCol.querySelector("#oni-h-body");
        ta.value = cur.body || "";
        edCol.querySelector("#oni-h-title").onchange = function (e) { O.hashi.save({ id: cur.id, title: e.target.value }); render(); };
        ta.onchange = function (e) { O.hashi.save({ id: cur.id, body: e.target.value }); };
        edCol.querySelector("#oni-h-tags").onchange = function (e) {
          var tgs = e.target.value.split(",").map(function (x) { return x.trim().replace(/^#/, ""); }).filter(Boolean);
          O.hashi.save({ id: cur.id, tags: tgs });
          render();
        };
        edCol.querySelectorAll("[data-h-col]").forEach(function (cb) {
          cb.onclick = function () { O.hashi.save({ id: cur.id, color: cb.dataset.hCol }); render(); };
        });
        edCol.querySelectorAll("[data-h-fmt]").forEach(function (fb) {
          fb.onclick = function () {
            var kind = fb.dataset.hFmt;
            var s = ta.selectionStart || 0, ePos = ta.selectionEnd || 0;
            var val = ta.value;
            var sel = val.slice(s, ePos) || (kind === "check" ? "Study item" : "text");
            var rep = kind === "bold" ? ("**" + sel + "**") : kind === "italic" ? ("*" + sel + "*") : ("\n- [ ] " + sel);
            ta.value = val.slice(0, s) + rep + val.slice(ePos);
            O.hashi.save({ id: cur.id, body: ta.value });
          };
        });
        edCol.querySelector("#oni-h-pin").onclick = function () { O.hashi.save({ id: cur.id, pinned: !cur.pinned }); render(); };
        var trBtn = edCol.querySelector("#oni-h-trash");
        if (trBtn) trBtn.onclick = function () { O.hashi.trash(cur.id); activeId = null; render(); };
        var rsBtn = edCol.querySelector("#oni-h-restore");
        if (rsBtn) rsBtn.onclick = function () { O.hashi.restore(cur.id); render(); };
        var pgBtn = edCol.querySelector("#oni-h-purge");
        if (pgBtn) pgBtn.onclick = function () { O.hashi.remove(cur.id); activeId = null; render(); };
      } else {
        edCol.innerHTML = "<p style='opacity:.7;'>Select a note or click <b>+ New Note</b> to start writing.</p>";
      }
      split.appendChild(edCol);
      m.body.appendChild(split);
    }
    render();
  }

  function toggleDrawer() {
    var O = G.OSROnigiri;
    if (!O) return;
    var doc = (G.OSR && G.OSR.win && G.OSR.win.document) || G.document;
    var existing = doc.getElementById("oni-hashi-drawer");
    if (existing) { existing.remove(); return; }
    var d = doc.createElement("aside");
    d.id = "oni-hashi-drawer";
    d.style.cssText = "position:fixed;top:56px;right:14px;bottom:84px;width:min(340px,90vw);z-index:90000;border-radius:18px;background:var(--rf-surface,var(--rf-bg,#fff));color:var(--rf-ink,#1d1d1f);border:1px solid var(--rf-line,rgba(0,0,0,.14));box-shadow:0 18px 46px rgba(0,0,0,.24);display:flex;flex-direction:column;padding:14px;gap:10px;font-family:var(--rf-sans,'Poppins',sans-serif);";
    var card = G.OSR && G.OSR.review && G.OSR.review.card;
    var deckName = (card && G.OSR.col && G.OSR.col.deck[card.did] && G.OSR.col.deck[card.did].name) || "";
    var cur = (O.hashi.list({}) || [])[0] || O.hashi.save({ title: "Quick Scratchpad", body: "", deck: deckName, color: COLORS[0].hex });
    d.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;"><b>' + G.OSRIcon("notebook-pen") + ' Hashi Drawer</b><div style="display:flex;gap:6px;"><button type="button" class="oni-m-btn is-ghost" id="oni-hd-full" style="height:26px;padding:0 8px;font-size:11px;">All Notes</button><button type="button" class="oni-m-btn is-ghost" id="oni-hd-x" style="height:26px;padding:0 8px;">×</button></div></div>' +
      '<input type="text" id="oni-hd-t" value="' + esc(cur.title || "") + '" style="height:32px;padding:0 10px;border-radius:9px;border:1px solid rgba(127,127,127,.22);background:transparent;color:inherit;font-weight:600;">' +
      '<textarea id="oni-hd-b" placeholder="Jot quick notes during review…" style="flex:1;padding:10px;border-radius:10px;border:1px solid rgba(127,127,127,.22);background:transparent;color:inherit;font:inherit;resize:none;"></textarea>';
    doc.body.appendChild(d);
    var ta = d.querySelector("#oni-hd-b");
    ta.value = cur.body || "";
    d.querySelector("#oni-hd-t").onchange = function (e) { O.hashi.save({ id: cur.id, title: e.target.value }); };
    ta.oninput = function (e) { O.hashi.save({ id: cur.id, body: e.target.value }); };
    d.querySelector("#oni-hd-x").onclick = function () { d.remove(); };
    d.querySelector("#oni-hd-full").onclick = function () { d.remove(); openHashi("notes"); };
  }

  G.OSROnigiriUI.openNotes = function (a) { openHashi("notes", a); };
  G.OSROnigiriUI.openGallery = function (a) { openHashi("gallery", a); };
  G.OSROnigiriUI.toggleDrawer = toggleDrawer;
})(window);
