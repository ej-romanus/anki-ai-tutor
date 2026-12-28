/* Socratic Review — the Import screen: .apkg/.colpkg, text/CSV and this app's
   backups.
   Split out of tabs.js, which loads first and shares its helpers as T._ (H);
   pages.js loads this on the home and tab pages. */
(function (W) {
  "use strict";
  var T = W.OSRTabs, H = T && T._; if (!H || !H.O) return;
  var O = H.O, K = O.K, esc = K.esc, col = H.col;
  var $ = H.$, $$ = H.$$, plural = H.plural, fmtDate = H.fmtDate, deckOptions = H.deckOptions, save = H.save, TABS = H.TABS;

  // ------------------------------------------------------------ Import
  function cacheImportedMedia(/** @type {string} */ name, dataUrl) {
    var host = W;
    if (!host || !host.indexedDB) return Promise.resolve();
    return new Promise(function (resolve) {
      try {
        var req = host.indexedDB.open("osr-media", 1);
        req.onupgradeneeded = function () {
          if (!req.result.objectStoreNames.contains("m")) req.result.createObjectStore("m");
        };
        req.onsuccess = function () {
          try {
            var tx = req.result.transaction("m", "readwrite");
            tx.objectStore("m").put(dataUrl, name);
            tx.oncomplete = tx.onerror = function () { resolve(undefined); };
          } catch (e) { resolve(undefined); }
        };
        req.onerror = function () { resolve(undefined); };
      } catch (e) { resolve(undefined); }
    });
  }
  function importAnkiFile(/** @type {File} */ file, /** @type {HTMLElement} */ body, /** @type {boolean} */ includeSchedule) {
    var host = W;
    var pkg = (host && host.OSRColpkg) || W.OSRColpkg;
    var out = $('[data-x="map"]', body);
    if (!pkg || !pkg.importPackage) {
      T.toast("The Anki package importer isn't loaded in this build.", "error");
      return;
    }
    out.innerHTML = '<div class="osr-card-panel"><h3>Importing ' + esc(file.name) + '</h3><p class="dim" data-x="impst">Reading file…</p></div>';
    var stEl = $('[data-x="impst"]', out);
    file.arrayBuffer().then(function (ab) {
      return pkg.importPackage(O, new Uint8Array(ab), {
        includeSchedule: includeSchedule,
        progress: function (/** @type {string} */ msg) { if (stEl) stEl.textContent = msg; },
        cacheMedia: cacheImportedMedia,
      });
    }).then(function (res) {
      if (host && host.OSRStore && host.OSRStore.saveAll) host.OSRStore.saveAll(O.col);
      save();
      var parts = [plural(res.notesAdded, "note") + " (" + plural(res.cardsAdded, "card") + ") imported"];
      if (res.skipped) parts.push(plural(res.skipped, "duplicate") + " skipped");
      if (res.mediaImported) parts.push(plural(res.mediaImported, "media file"));
      T.toast(parts.join(" · ") + ".");
      O.go("home", {});
    }).catch(function (/** @type {Error} */ err) {
      var msg = (err && err.message) || String(err || "Import failed.");
      if (stEl) stEl.innerHTML = '<span style="color:var(--rf-danger,#c0392b);">Couldn’t import ' + esc(file.name) + ': ' + esc(msg) + '</span>';
      T.toast(msg, "error");
    });
  }
  TABS.import = function (/** @type {HTMLElement} */ body) {
    var C = col();
    body.innerHTML = '<div class="osr-card-panel"><h3>From a file</h3><p class="dim">Import Anki decks or collections (<b>.apkg</b>, <b>.colpkg</b>), plain text / CSV / TSV (including Anki’s “Notes in plain text” export), or a backup / deck JSON from this app.</p>' +
      '<label class="osr-check" style="margin-bottom:10px;"><input type="checkbox" data-x="keepSched" checked> Keep scheduling and review history when importing .apkg / .colpkg</label>' +
      '<div data-x="dropzone" style="border:2px dashed rgba(127,127,127,.4);border-radius:12px;padding:20px 16px;text-align:center;margin:10px 0;cursor:pointer;">' +
        '<div style="font-weight:600;margin-bottom:4px;">Drop an Anki .apkg / .colpkg file here, or click to choose</div>' +
        '<div class="dim small">Supports modern Anki 2.1.50+ (.anki21b) and legacy .apkg / .colpkg, plus .txt / .csv / .tsv / .json</div>' +
        '<input type="file" accept=".apkg,.colpkg,.zip,.txt,.csv,.tsv,.json" data-x="file" hidden>' +
      '</div>' +
      '<div class="osr-actions left"><button type="button" class="osr-btn primary" data-x="pick">Choose a file…</button></div></div>' +
      '<div class="osr-card-panel"><h3>Or paste</h3><textarea rows="6" data-x="paste" placeholder="Question&#9;Answer, one note per line (tabs, semicolons or commas between fields)"></textarea><div class="osr-actions"><button type="button" class="osr-btn" data-x="parse">Continue</button></div></div><div data-x="map"></div>';
    var fileInput = $('[data-x="file"]', body);
    var dropzone = $('[data-x="dropzone"]', body);
    var pickBtn = $('[data-x="pick"]', body);
    function handlePickedFile(f) {
      if (!f) return;
      var keepSched = !!($('[data-x="keepSched"]', body) && $('[data-x="keepSched"]', body).checked);
      if (f.size > 500e6) { T.toast("That file is over 500 MB."); return; }
      var isPkgExt = /\.(apkg|colpkg)$/i.test(f.name);
      if (isPkgExt) {
        importAnkiFile(f, body, keepSched);
        return;
      }
      f.slice(0, 4).arrayBuffer().then(function (head) {
        var b = new Uint8Array(head);
        if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05)) {
          importAnkiFile(f, body, keepSched);
          return;
        }
        if (f.size > 40e6) { T.toast("That text file is too big."); return; }
        return f.text().then(function (/** @type {string} */ txt) { if (/\.json$/i.test(f.name)) importJson(txt, body); else mapping(txt, body); });
      });
    }
    pickBtn.onclick = function () { fileInput.click(); };
    dropzone.onclick = function () { fileInput.click(); };
    dropzone.ondragover = function (/** @type {Event} */ ev) { ev.preventDefault(); dropzone.style.borderColor = "var(--rf-accent, #0077c8)"; };
    dropzone.ondragleave = function () { dropzone.style.borderColor = "rgba(127,127,127,.4)"; };
    dropzone.ondrop = function (ev) {
      ev.preventDefault();
      dropzone.style.borderColor = "rgba(127,127,127,.4)";
      var f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (f) handlePickedFile(f);
    };
    fileInput.onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (f) handlePickedFile(f);
    };
    $('[data-x="parse"]', body).onclick = function () { var v = $('[data-x="paste"]', body).value; if (v.trim()) mapping(v, body); };
    void C;
  };
  function parseDelimited(/** @type {string} */ text) {
    var lines = text.replace(/\r\n?/g, "\n").split("\n"), meta = /** @type {Record<string, any>} */ ({}), /** @type {string[]} */ body = [];
    lines.forEach(function (l) { var m = /^#([a-z ]+):(.*)$/i.exec(l); if (m && !body.length) meta[m[1].trim().toLowerCase()] = m[2].trim(); else body.push(l); });
    var src = body.join("\n"), sep = { tab: "\t", semicolon: ";", comma: ",", pipe: "|", colon: ":", space: " " }[(meta.separator || "").toLowerCase()] || meta.separator;
    if (!sep) { var first = body.filter(function (x) { return x.trim(); }).slice(0, 5).join("\n"); sep = /\t/.test(first) ? "\t" : /;/.test(first) ? ";" : ","; }
    var rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
      if (ch === '"' && cell === "") { q = true; continue; }
      if (ch === sep) { row.push(cell); cell = ""; continue; }
      if (ch === "\n") { row.push(cell); if (row.some(function (x) { return x.trim(); })) rows.push(row); row = []; cell = ""; continue; }
      cell += ch;
    }
    row.push(cell); if (row.some(function (x) { return x.trim(); })) rows.push(row);
    return { rows: rows, meta: meta, html: (meta.html || "").toLowerCase() === "true" };
  }
  function mapping(/** @type {string} */ text, /** @type {HTMLElement} */ body) {
    var C = col(), p = parseDelimited(text), rows = p.rows; if (!rows.length) { T.toast("Nothing to import."); return; }
    var ncol = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    var tagCol = p.meta["tags column"] ? +p.meta["tags column"] - 1 : -1;
    var deckCol = p.meta["deck column"] ? +p.meta["deck column"] - 1 : -1;
    var ntCol = p.meta["notetype column"] ? +p.meta["notetype column"] - 1 : -1;
    var guidCol = p.meta["guid column"] ? +p.meta["guid column"] - 1 : -1;
    var findModelByName = function (/** @type {string} */ name) {
      if (!name) return null;
      var low = String(name).trim().toLowerCase();
      var keys = Object.keys(C.d.models);
      for (var i = 0; i < keys.length; i++) if ((C.d.models[keys[i]].name || "").toLowerCase() === low) return keys[i];
      if (low.indexOf("cloze") === 0 && C.d.models.cloze) return "cloze";
      if (low.indexOf("basic") === 0 && C.d.models.basic) return "basic";
      return null;
    };
    var specialCols = [tagCol, deckCol, ntCol, guidCol].filter(function (x) { return x >= 0; });
    var fieldColCount = ncol - specialCols.length;
    var mid = findModelByName(p.meta.notetype) || (ntCol >= 0 && findModelByName(rows[0][ntCol])) || (rows[0].some(function (c) { return /\{\{c\d+::/.test(c || ""); }) && C.d.models.cloze ? "cloze" : (fieldColCount >= 3 && C.d.models.socratic ? "socratic" : "basic"));
    var defaultDid = (p.meta.deck && C.deckByName[p.meta.deck.toLowerCase()]) ? C.deckByName[p.meta.deck.toLowerCase()].id : C.d.conf.curDeck;
    var out = $('[data-x="map"]', body);
    function draw() {
      var m = C.d.models[mid];
      var nextField = 0;
      var defaultTarget = Array.apply(null, Array(ncol)).map(function (_, i) {
        if (i === tagCol) return "tags";
        if (i === deckCol) return "deck";
        if (i === ntCol) return "notetype";
        if (i === guidCol) return "-1";
        return nextField < m.fields.length ? String(nextField++) : "-1";
      });
      out.innerHTML = '<div class="osr-card-panel"><h3>' + plural(rows.length, "note") + ' found</h3><div class="osr-row"><label class="osr-field"><span>Type</span><select data-x="mid">' + Object.keys(C.d.models).map(function (k) { return '<option value="' + k + '"' + (k === mid ? " selected" : "") + ">" + esc(C.d.models[k].name) + "</option>"; }).join("") + '</select></label><label class="osr-field"><span>Deck</span><select data-x="did">' + deckOptions(defaultDid) + "</select></label></div>" +
        '<table class="osr-table compact"><thead><tr><th>Column</th><th>First value</th><th>Goes to</th></tr></thead><tbody>' +
        Array.apply(null, Array(ncol)).map(function (_, i) {
          var tgt = defaultTarget[i];
          var opts = ['<option value="-1"' + (tgt === "-1" ? " selected" : "") + '>Nothing</option>']
            .concat(m.fields.map(function (f, j) { return '<option value="' + j + '"' + (tgt === String(j) ? " selected" : "") + ">" + esc(f) + "</option>"; }))
            .concat([
              '<option value="tags"' + (tgt === "tags" ? " selected" : "") + ">Tags</option>",
              '<option value="deck"' + (tgt === "deck" ? " selected" : "") + ">Deck</option>",
              '<option value="notetype"' + (tgt === "notetype" ? " selected" : "") + ">Note type</option>",
            ]);
          return "<tr><td>" + (i + 1) + '</td><td class="q">' + esc(K.stripHtml(rows[0][i] || "").slice(0, 80)) + '</td><td><select data-col="' + i + '">' + opts.join("") + "</select></td></tr>";
        }).join("") + '</tbody></table><label class="osr-check"><input type="checkbox" data-x="html"' + (p.html ? " checked" : "") + '> Fields contain HTML</label><label class="osr-field">Matching first field in this deck<select data-x="dupe"><option value="skip">Skip existing notes</option><option value="merge">Update matching notes with non-empty fields and add tags</option><option value="add">Add duplicates</option></select></label>' +
        '<div class="osr-actions"><button type="button" class="osr-btn primary" data-x="go">Import</button></div></div>';
      $('[data-x="mid"]', out).onchange = function (e) { mid = e.target.value; draw(); };
      $('[data-x="go"]', out).onclick = function () {
        var baseDid = +$('[data-x="did"]', out).value, html = $('[data-x="html"]', out).checked, dupe = $('[data-x="dupe"]', out).value;
        var map = $$("[data-col]", out).map(function (s) { return s.value; }), updated = 0, added = 0, skipped = 0;
        // Index each note only once per home deck, including filtered and sibling cards.
        var existing = new Map();
        function remember(/** @type {OSRDid} */ did, /** @type {OSRNote} */ note) {
          var key = did + ":" + K.stripHtml(note.f[0]).trim().toLowerCase();
          if (!existing.has(key)) existing.set(key, note);
          else if (existing.get(key) !== note) existing.set(key, null);
        }
        if (dupe !== "add") C.d.cards.forEach(function (/** @type {OSRCard} */ c) {
          if (C.note[c.nid]) remember(c.odid || c.did, C.note[c.nid]);
        });
        rows.forEach(function (r) {
          var rowDid = baseDid, rowMid = mid, /** @type {any[]} */ tags = [];
          map.forEach(function (to, i) {
            var raw = r[i] == null ? "" : r[i];
            if (to === "deck" && raw.trim()) rowDid = C.deckId(raw.trim(), true);
            else if (to === "notetype" && raw.trim()) { var found = findModelByName(raw.trim()); if (found) rowMid = found; }
            else if (to === "tags") tags = K.stripHtml(raw).split(/\s+/).filter(Boolean);
          });
          var rm = C.d.models[rowMid] || m;
          var f = rm.fields.map(function () { return ""; });
          if (rowMid === mid) {
            map.forEach(function (to, i) {
              if (to === "tags" || to === "deck" || to === "notetype" || to === "-1") return;
              var v = r[i] == null ? "" : r[i];
              if (!html) v = esc(v).replace(/\n/g, "<br>");
              if (+to >= 0 && +to < f.length) f[+to] = v;
            });
          } else {
            var fi = 0;
            map.forEach(function (to, i) {
              if (to === "tags" || to === "deck" || to === "notetype" || to === "-1") return;
              if (fi >= f.length) return;
              var v = r[i] == null ? "" : r[i];
              if (!html) v = esc(v).replace(/\n/g, "<br>");
              f[fi++] = v;
            });
          }
          var key = K.stripHtml(f[0]).trim().toLowerCase();
          if (!key) { skipped++; return; }
          var index = rowDid + ":" + key;
          if (dupe !== "add" && existing.has(index)) {
            var note = existing.get(index);
            // Never guess between duplicate notes or cross note types.
            if (!note || dupe !== "merge" || note.mid !== rowMid) { skipped++; return; }
            var fields = note.f.map(function (v,i) { return i && f[i] && f[i].trim() ? f[i] : v; });
            var tagSet = new Set(note.tags.map(function (/** @type {string} */ t) { return t.toLowerCase(); }));
            var merged = note.tags.slice();
            tags.forEach(function (t) {
              if (!tagSet.has(t.toLowerCase())) { merged.push(t); tagSet.add(t.toLowerCase()); }
            });
            C.updateNote(note, fields, merged); note.fdirty = 1;
            updated++;
            return;
          }
          var n = C.addNote(rowMid, f, rowDid, tags);
          if (!C.cardsOf[n.id].length) { C.deleteNote(n.id, true); skipped++; return; }
          if (dupe !== "add") remember(rowDid, n);
          added++;
        });
        save(); T.toast(plural(added, "note") + " imported" + (updated ? ", " + updated + " updated" : "") + (skipped ? ", " + skipped + " skipped" : "") + "."); O.go("home", {});
      };
    }
    draw();
  }
  function importJson(/** @type {string} */ txt, /** @type {HTMLElement} */ body) {
    if (txt.length > 200000 && O.jobs) {
      O.jobs.task("parse", txt, function () { return JSON.parse(txt); }).then(importData, function () { T.toast("Invalid backup."); });
      return;
    }
    var data; try { data = JSON.parse(txt); } catch (e) { T.toast("That file isn't a backup from this app."); return; }
    importData(data);
  }
  function importData(data) {
    if (data && data.kind === "osr-backup" && data.col) {
      T.confirm("Replace your collection with this backup?", "From " + fmtDate(data.at || Date.now()) + ": " + plural((data.col.notes || []).length, "note") + ". What's here now is replaced.", "Restore", function () { W.OSRStore.backup("Before restoring").then(function () { O.restore(data.col); }); }, true);
      return;
    }
    if (data && data.kind === "osr-deck") {
      var C = col(), dmap = /** @type {Record<string, any>} */ ({}), nmap = /** @type {Record<string, any>} */ ({}), cmap = /** @type {Record<string, any>} */ ({}), added = 0;
      (data.decks || []).forEach(function (/** @type {OSRDeck} */ dk) { dmap[dk.id] = C.deckId(dk.name, true); });
      for (var k in data.models || {}) if (!C.d.models[k]) C.d.models[k] = data.models[k];
      var exist = /** @type {Record<string, any>} */ ({}); C.d.notes.forEach(function (n) { if (n.guid) exist[n.guid] = 1; });
      (data.notes || []).forEach(function (n) {
        if (n.guid && exist[n.guid]) return;
        var first = (data.cards || []).filter(function (/** @type {OSRCard} */ c) { return c.nid === n.id; })[0];
        var nn = C.addNote(C.d.models[n.mid] ? n.mid : "basic", n.f, first ? dmap[first.did] || C.d.conf.curDeck : C.d.conf.curDeck, n.tags);
        if (n.guid) nn.guid = n.guid; nmap[n.id] = nn; added++;
      });
      (data.cards || []).forEach(function (/** @type {OSRCard} */ c) {
        var nn = nmap[c.nid]; if (!nn) return;
        var mine = (C.cardsOf[nn.id] || []).filter(function (x) { return x.ord === c.ord; })[0]; if (!mine) return;
        ["type", "queue", "due", "ivl", "left", "reps", "lapses", "flags", "s", "d", "lastReview"].forEach(function (f) { if (c[f] != null) mine[f] = c[f]; });
        if (dmap[c.did]) mine.did = dmap[c.did]; mine.dirty = 1; cmap[c.id] = mine.id;
      });
      (data.revlog || []).forEach(function (r) { if (cmap[r.cid] && !C._ridUsed(r.id)) { var x = JSON.parse(JSON.stringify(r)); x.cid = cmap[r.cid]; x.local = 1; C.d.revlog.push(x); } });
      C.d.revlog.sort(function (a, b) { return a.id - b.id; });
      C.reindex(); C.dirty.revlog = true; C.dirty.allMonths = true; C.touch(); save();
      T.toast(plural(added, "note") + " imported."); O.go("home", {});
      return;
    }
    T.toast("That file isn't a backup from this app.");
  }
})(window);
