/* Hashi Notes & Gallery Modal (1:1 Onigiri Study Tool port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function openHashi(mode, opts) {
    opts = opts || {};
    var O = G.OSROnigiri;
    if (!O) return;
    var view = mode === "gallery" ? "gallery" : "notes";
    var showTrash = false;
    var query = "";
    var activeId = null;

    var m = O.showModal({
      title: "Hashi Notes",
      subtitle: "Quick study notes & card-linked reminders across your decks",
      wide: true
    });
    if (!m) return;

    function render() {
      var doc = m.doc;
      var notes = O.hashi.list({ query: query, trash: showTrash });
      if (opts.note && view === "notes" && !activeId) {
        var created = O.hashi.save(opts.note);
        activeId = created.id;
        opts.note = null;
      }
      var cur = notes.find(function (n) { return n.id === activeId; }) || notes[0] || null;
      if (cur) activeId = cur.id;
      m.body.innerHTML = "";

      var top = doc.createElement("div");
      top.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;";
      top.innerHTML =
        '<button type="button" class="oni-m-tab' + (view === "notes" ? " on" : "") + '" id="oni-h-tab-notes">Editor</button>' +
        '<button type="button" class="oni-m-tab' + (view === "gallery" ? " on" : "") + '" id="oni-h-tab-gal">Gallery (' + O.hashi.list({}).length + ')</button>' +
        '<button type="button" class="oni-m-tab' + (showTrash ? " on" : "") + '" id="oni-h-tab-trash">Trash</button>' +
        '<input type="search" id="oni-h-search" value="' + query.replace(/"/g, "&quot;") + '" placeholder="Search Hashi notes…" style="flex:1;min-width:160px;height:32px;padding:0 10px;border-radius:999px;border:1px solid rgba(127,127,127,.22);background:transparent;">' +
        '<button type="button" class="oni-m-btn" id="oni-h-new">+ New Note</button>';
      m.body.appendChild(top);

      doc.getElementById("oni-h-tab-notes").onclick = function () { view = "notes"; render(); };
      doc.getElementById("oni-h-tab-gal").onclick = function () { view = "gallery"; render(); };
      doc.getElementById("oni-h-tab-trash").onclick = function () { showTrash = !showTrash; activeId = null; render(); };
      doc.getElementById("oni-h-search").oninput = function (e) { query = e.target.value; render(); };
      doc.getElementById("oni-h-new").onclick = function () {
        showTrash = false; view = "notes";
        var n = O.hashi.save({ title: "New Study Note", body: "", cardFront: opts.cardFront || "", deck: opts.deck || "" });
        activeId = n.id;
        render();
      };

      if (view === "gallery") {
        var grid = doc.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;";
        if (!notes.length) grid.innerHTML = "<div style='opacity:.65;padding:12px;'>No Hashi notes yet — click + New Note!</div>";
        notes.forEach(function (n) {
          var card = doc.createElement("div");
          card.className = "oni-m-card";
          card.style.cssText = "margin:0;cursor:pointer;";
          card.innerHTML =
            '<div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">' +
              '<b>' + (n.pinned ? "📌 " : "") + (n.title || "Untitled") + '</b>' +
            '</div>' +
            (n.deck ? '<div style="font-size:11px;opacity:.65;margin-top:2px;">' + n.deck + '</div>' : '') +
            '<p style="font-size:12px;opacity:.82;margin:6px 0 0;white-space:pre-wrap;max-height:80px;overflow:hidden;">' + (n.body || "Empty note") + '</p>';
          card.onclick = function () { activeId = n.id; view = "notes"; render(); };
          grid.appendChild(card);
        });
        m.body.appendChild(grid);
        return;
      }

      // Split Editor view
      var split = doc.createElement("div");
      split.style.cssText = "display:grid;grid-template-columns:220px 1fr;gap:12px;min-height:320px;";
      var listCol = doc.createElement("div");
      listCol.style.cssText = "display:flex;flex-direction:column;gap:6px;max-height:380px;overflow-y:auto;";
      if (!notes.length) listCol.innerHTML = "<div style='opacity:.6;font-size:12px;padding:8px;'>No notes here.</div>";
      notes.forEach(function (n) {
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-m-card";
        b.style.cssText = "margin:0;padding:10px 12px;text-align:left;cursor:pointer;border-color:" + (cur && cur.id === n.id ? "var(--rf-accent,#2386d8)" : "rgba(127,127,127,.14)");
        b.innerHTML = '<div style="font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (n.pinned ? "📌 " : "") + (n.title || "Untitled") + '</div>' +
          '<div style="font-size:11px;opacity:.65;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (n.body || "…") + '</div>';
        b.onclick = function () { activeId = n.id; render(); };
        listCol.appendChild(b);
      });
      split.appendChild(listCol);

      var edCol = doc.createElement("div");
      edCol.className = "oni-m-card";
      edCol.style.cssText = "margin:0;display:flex;flex-direction:column;gap:8px;";
      if (cur) {
        edCol.innerHTML =
          '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
            '<input type="text" id="oni-h-title" value="' + (cur.title || "").replace(/"/g, "&quot;") + '" placeholder="Note title" style="flex:1;min-width:160px;height:34px;padding:0 10px;border-radius:10px;border:1px solid rgba(127,127,127,.22);background:transparent;font-weight:600;">' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-h-pin">' + (cur.pinned ? "Unpin" : "Pin") + '</button>' +
            (cur.trashed
              ? '<button type="button" class="oni-m-btn is-ghost" id="oni-h-restore">Restore</button><button type="button" class="oni-m-btn is-ghost" id="oni-h-purge">Delete Forever</button>'
              : '<button type="button" class="oni-m-btn is-ghost" id="oni-h-trash">Move to Trash</button>') +
          '</div>' +
          (cur.deck ? '<div style="font-size:11.5px;opacity:.65;">Linked deck: ' + cur.deck + '</div>' : '') +
          '<textarea id="oni-h-body" placeholder="Write your study note…" style="flex:1;min-height:220px;padding:10px;border-radius:12px;border:1px solid rgba(127,127,127,.22);background:transparent;font:inherit;resize:vertical;"></textarea>';
        edCol.querySelector("#oni-h-body").value = cur.body || "";
        edCol.querySelector("#oni-h-title").onchange = function (e) { O.hashi.save({ id: cur.id, title: e.target.value }); render(); };
        edCol.querySelector("#oni-h-body").onchange = function (e) { O.hashi.save({ id: cur.id, body: e.target.value }); };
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

  G.OSROnigiriUI.openNotes = function (a) { openHashi("notes", a); };
  G.OSROnigiriUI.openGallery = function (a) { openHashi("gallery", a); };
})(window);
