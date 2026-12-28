// UI wiring for:
//   1. Whole-collection .colpkg two-way sync modal dialog (OSRTabs.colpkgSyncDialog)
//   2. Settings -> Anki sync method picker (File .colpkg, AnkiMCP connector, AnkiConnect localhost:8765, Auto)
//   3. Cross-environment binary download helper (claudeUse("downloads") + standard browser Blob fallback)

(function (win) {
  "use strict";
  var host = win;
  var app = host && host.OSR;
  var tabs = win.OSRTabs;
  if (!app || !tabs || !tabs._) return;

  var K = app.K;
  var esc = K.esc;
  var doc = win.document;
  var _ = tabs._;
  var $ = _.$;
  var plural = _.plural;
  var modal = _.modal;
  var closeModal = _.closeModal;
  var save = _.save;
  // The Socrates iPad app with the page built in: no bridge; your own API keys and
  // AnkiMCP sign-in live in the app (native_app.js).
  var nat = host.OSRNative && host.OSRNative.active ? host.OSRNative : null;

  // Native app: save the typed API keys, fetch each provider's model list, tick them.
  function saveNativeKeys(box, st, selected) {
    var inputs = [].slice.call(box.querySelectorAll("[data-key-p]"));
    var jobs = inputs.filter(function (inp) { return inp.value.trim(); }).map(function (inp) {
      var pid = inp.getAttribute("data-key-p");
      return nat.saveKey(pid, inp.value.trim()).then(function () {
        // asking for the model list also shows whether the key works
        return nat.fetchModels(pid).then(function (list) {
          st.aiDirectModels = st.aiDirectModels || {};
          st.aiDirectModels[pid] = list.slice(0, 40);
        }, function (e) {
          if (!e || !e.badKey) return; // offline, say: keep the key
          return nat.clearKey(pid).then(function () {
            throw new Error(nat.KEY_LINKS[pid].label + " didn\u2019t accept that key, so it wasn\u2019t saved. Copy the whole key and paste it again.");
          });
        });
      }).then(function () {
        inp.value = "";
        if (selected) selected[pid] = true;
        if (st.aiIOSRoutes) delete st.aiIOSRoutes[pid];
      });
    });
    return Promise.all(jobs).then(function () { return jobs.length; });
  }

  // Native app: one row per provider with its key status, a key box and where to get one.
  function nativeKeyRows(health) {
    var ai = host.OSRAI;
    return ai.PROVIDERS.map(function (p) {
      var link = nat.KEY_LINKS[p.id];
      var has = !!(health && health.providers && health.providers[p.id]);
      return '<div data-key-row="' + esc(p.id) + '" style="display:flex;flex-direction:column;gap:4px;padding:8px 0;border-top:1px solid rgba(127,127,127,.15);">' +
        '<div style="display:flex;align-items:center;gap:8px;font-size:13.5px;"><b>' + esc(p.label) + '</b>' +
          (has
            ? '<span style="color:var(--rf-g3, #237a4b);font-size:11.5px;font-weight:600;">\u25CF Key saved</span>' +
              '<button type="button" class="osr-btn" data-key-clear="' + esc(p.id) + '" style="margin-left:auto;padding:2px 10px;font-size:12px;">Remove</button>'
            : '<span class="dim" style="font-size:11.5px;">No key</span>') +
        '</div>' +
        '<label class="osr-field" style="margin:0;"><input type="password" data-key-p="' + esc(p.id) + '" aria-label="' + esc(p.label) + ' API key" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (has ? "Paste a new key to replace it" : "Paste your " + esc(p.label) + " API key") + '"></label>' +
        '<span class="dim small">Get one at <a href="' + esc(link.url) + '" target="_blank" rel="noopener" style="color:var(--rf-accent, #0077c8);">' + esc(link.site) + '</a>' + (link.note ? " (" + esc(link.note) + ")" : "") + '</span>' +
      '</div>';
    }).join("");
  }
  function wireKeyClears(box, after) {
    [].slice.call(box.querySelectorAll("[data-key-clear]")).forEach(function (b) {
      b.onclick = function () {
        nat.clearKey(b.getAttribute("data-key-clear")).then(after, function (e) { tabs.toast((e && e.message) || "Couldn't remove the key.", "error"); });
      };
    });
  }

  // Binary download helper: uses claudeUse("downloads") inside Claude, falls back to Blob <a download> in local browsers
  function downloadBinary(filename, bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var claudeUse = host && host.claudeUse;
    var tryBrowserDownload = function () {
      try {
        var blob = new Blob([u8], { type: "application/octet-stream" });
        var url = URL.createObjectURL(blob);
        var a = doc.createElement("a");
        a.href = url;
        a.download = filename;
        a.style.display = "none";
        doc.body.appendChild(a);
        a.click();
        setTimeout(function () {
          a.remove();
          URL.revokeObjectURL(url);
        }, 1500);
        tabs.toast("Downloaded " + filename + ".");
        return true;
      } catch (err) {
        tabs.toast("Couldn't download " + filename + ": " + ((err && err.message) || err), "error");
        return false;
      }
    };

    if (claudeUse && host.claude) {
      return claudeUse("downloads")
        .then(function (dl) {
          if (!dl) return tryBrowserDownload();
          return dl.save({ filename: filename, data: u8 }).then(
            function () { tabs.toast("Saved " + filename + "."); return true; },
            function () { return tryBrowserDownload(); }
          );
        })
        .catch(tryBrowserDownload);
    }
    return Promise.resolve(tryBrowserDownload());
  }

  // Helper to cache media pulled from a .colpkg into Socratic Review's IndexedDB ("osr-media")
  var _mediaDbPromise = null;
  function getMediaDb() {
    if (_mediaDbPromise) return _mediaDbPromise;
    _mediaDbPromise = new Promise(function (resolve, reject) {
      try {
        var req = host.indexedDB.open("osr-media", 1);
        req.onupgradeneeded = function () {
          if (!req.result.objectStoreNames.contains("m")) req.result.createObjectStore("m");
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { _mediaDbPromise = null; reject(req.error); };
      } catch (e) {
        _mediaDbPromise = null;
        reject(e);
      }
    });
    return _mediaDbPromise;
  }

  function cacheMediaDataUrl(name, dataUrl) {
    return getMediaDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction("m", "readwrite");
          tx.objectStore("m").put(dataUrl, name);
          tx.oncomplete = tx.onerror = function () { resolve(); };
        } catch {
          resolve();
        }
      });
    }).catch(function () {});
  }

  function bindModalDismiss(box, onDismiss) {
    var backdrop = box && box.parentNode;
    var onDown = function (ev) {
      if (ev.target === backdrop) onDismiss();
    };
    var onKey = function (ev) {
      if (ev.key === "Escape") onDismiss();
    };
    if (backdrop) backdrop.addEventListener("mousedown", onDown, true);
    doc.addEventListener("keydown", onKey, true);
    return function cleanup() {
      if (backdrop) backdrop.removeEventListener("mousedown", onDown, true);
      doc.removeEventListener("keydown", onKey, true);
    };
  }

  // ---- Two-way .colpkg Sync Dialog ----
  tabs.colpkgSyncDialog = function (preloadedFile) {
    var col = app.col;
    var pending = app.sync && app.sync.pendingCount ? app.sync.pendingCount() : 0;
    var isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || "");

    var html =
      '<h2>Sync with an Anki file (.colpkg)</h2>' +
      '<p class="dim small">Export your whole collection from Anki (<b>File &rarr; Export &rarr; Anki Collection Package (.colpkg)</b>, or pick an Anki backup). Neurogenesis merges in your reviews, new cards, edits, presets and images, pulls Anki\u2019s changes, and gives you an updated <b>.colpkg</b> to import back into Anki.</p>' +
      (pending
        ? '<p class="small"><b>' + esc(plural(pending, "local change")) + '</b> waiting to merge into Anki.</p>'
        : '<p class="dim small">No local changes waiting; opening a <b>.colpkg</b> will pull your latest Anki collection here.</p>') +
      '<div data-x="dropzone" style="border:2px dashed rgba(127,127,127,.4);border-radius:12px;padding:22px 16px;text-align:center;margin:12px 0;cursor:pointer;">' +
        '<div style="font-weight:600;margin-bottom:6px;">Choose or drop an Anki .colpkg file</div>' +
        '<div class="dim small">Supports modern Anki 2.1.50+ (.anki21b) and older .colpkg backups</div>' +
        '<input type="file" data-x="file" accept=".colpkg,.apkg" style="display:none">' +
      '</div>' +
      '<div data-x="status" class="small" style="min-height:22px;margin:8px 0;"></div>' +
      '<div data-x="summary" hidden style="border:1px solid rgba(127,127,127,.25);border-radius:10px;padding:12px 14px;margin:10px 0;"></div>' +
      '<div class="osr-actions">' +
        '<button type="button" class="osr-btn" data-x="close">Close</button>' +
        '<button type="button" class="osr-btn primary" data-x="pick">Choose .colpkg\u2026</button>' +
        '<button type="button" class="osr-btn primary" data-x="download" hidden>Download updated .colpkg</button>' +
      '</div>';

    var box = modal(html, { wide: true });
    var dropzone = $('[data-x="dropzone"]', box);
    var fileInput = $('[data-x="file"]', box);
    var statusEl = $('[data-x="status"]', box);
    var summaryEl = $('[data-x="summary"]', box);
    var pickBtn = $('[data-x="pick"]', box);
    var dlBtn = $('[data-x="download"]', box);
    var closeBtn = $('[data-x="close"]', box);

    var lastResult = null;
    var inFlight = false;
    closeBtn.onclick = function () { lastResult = null; closeModal(); };
    pickBtn.onclick = function () { if (!inFlight) fileInput.click(); };
    dropzone.onclick = function () { if (!inFlight) fileInput.click(); };

    dropzone.ondragover = function (ev) {
      ev.preventDefault();
      if (!inFlight) dropzone.style.borderColor = "var(--rf-accent, #0077c8)";
    };
    dropzone.ondragleave = function () {
      dropzone.style.borderColor = "var(--rf-line-2, rgba(127,127,127,.4))";
    };
    dropzone.ondrop = function (ev) {
      ev.preventDefault();
      dropzone.style.borderColor = "var(--rf-line-2, rgba(127,127,127,.4))";
      if (inFlight) return;
      var f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (f) handleFile(f);
    };
    fileInput.onchange = function () {
      if (inFlight) return;
      var f = fileInput.files && fileInput.files[0];
      if (f) handleFile(f);
      fileInput.value = "";
    };

    // The app's changes count as sent, and Anki's side is merged in, only
    // once the updated file has been saved (res.commit).
    function commitResult(res) {
      var failed = null;
      try { res.commit(); } catch (err) { failed = err; }
      res.committed = true;
      if (host.OSRStore) host.OSRStore.saveAll(app.col);
      save();
      renderSummary(res);
      statusEl.textContent = failed
        ? "Your changes are in the file, but reading Anki\u2019s side back failed: " + ((failed && failed.message) || failed)
        : res.needsSave ? "Saved. Import it in Anki to finish." : "Merged cleanly.";
      if (app.page === "home" || app.page === "browse") app.changed();
      else if (tabs.refreshSettings) tabs.refreshSettings();
    }

    dlBtn.onclick = function () {
      var res = lastResult;
      if (!res) return;
      Promise.resolve(downloadBinary(res.filename, res.bytes)).then(function (ok) {
        if (ok && !res.committed && res === lastResult) commitResult(res);
      });
    };

    // Asked when the chosen file is older than the last one made here (D4)
    function confirmOlder(info) {
      return new Promise(function (resolve) {
        var when = info.lastAt ? new Date(info.lastAt).toLocaleString() : "";
        statusEl.innerHTML =
          '<div role="alert"><b>This file is older than the last one Neurogenesis made</b>' +
          (info.lastName ? ' (<b>' + esc(info.lastName) + '</b>' + (when ? ", " + esc(when) : "") + ')' : "") +
          '. Syncing it would bring back an older state of Anki. Import the newer file in Anki and export again, or continue anyway.</div>' +
          '<div class="osr-actions left" style="margin-top:8px;">' +
            '<button type="button" class="osr-btn" data-x="olderNo">Cancel</button>' +
            '<button type="button" class="osr-btn primary danger" data-x="olderYes">Use this file anyway</button>' +
          '</div>';
        $('[data-x="olderNo"]', statusEl).onclick = function () { resolve(false); };
        $('[data-x="olderYes"]', statusEl).onclick = function () { statusEl.textContent = "Merging\u2026"; resolve(true); };
      });
    }

    function renderSummary(res) {
      var s = res.summary;
      var lines = [];
      lines.push("<li><b>New notes sent to file:</b> " + s.notesNew.toLocaleString() + "</li>");
      if (s.notesKnown) lines.push("<li><b>Notes already in the file:</b> " + s.notesKnown.toLocaleString() + " (not added twice)</li>");
      lines.push("<li><b>Edited notes sent:</b> " + s.notesEdit.toLocaleString() + "</li>");
      lines.push("<li><b>Reviews merged:</b> " + s.reviews.toLocaleString() + "</li>");
      if (s.cardsUpdated) lines.push("<li><b>Cards updated:</b> " + s.cardsUpdated.toLocaleString() + "</li>");
      if (s.mediaAdded) lines.push("<li><b>Images/media added:</b> " + s.mediaAdded.toLocaleString() + "</li>");
      if (s.deleted) lines.push("<li><b>Deletions synced:</b> " + s.deleted.toLocaleString() + "</li>");
      if (res.committed) lines.push("<li><b>Pulled from Anki:</b> " + s.pulledNotes.toLocaleString() + " new " + (s.pulledNotes === 1 ? "note" : "notes") + ", " + s.pulledReviews.toLocaleString() + " " + (s.pulledReviews === 1 ? "review" : "reviews") + "</li>");
      else lines.push("<li><b>Anki\u2019s changes:</b> merged in here once you download the file</li>");
      if (s.conflicts && s.conflicts.length) {
        lines.push("<li><b>Conflicts:</b> " + s.conflicts.length + " (kept Anki\u2019s schedule; both review logs preserved)</li>");
      }
      lines.push("<li><b>Collection total:</b> " + s.totalNotes.toLocaleString() + " notes, " + s.totalCards.toLocaleString() + " cards (" + esc(s.format) + ")</li>");

      summaryEl.innerHTML =
        '<div style="font-weight:600;margin-bottom:6px;">' + (res.committed ? "Sync complete &mdash; ready for Anki" : "File ready &mdash; download it to finish") + '</div>' +
        '<ul style="margin:6px 0 8px 18px;padding:0;line-height:1.55;">' + lines.join("") + '</ul>' +
        '<p class="dim small" style="margin:0;">Import <b>' + esc(res.filename) + '</b> in Anki (<b>File &rarr; Import</b>, then sync to AnkiWeb).' +
        (isIOS ? ' On iPhone, if Safari saves it as <b>.zip</b>, rename it to <b>.colpkg</b> in Files and open in AnkiMobile.' : '') +
        '</p>';
      summaryEl.hidden = false;
      dlBtn.hidden = false;
      pickBtn.textContent = "Choose another .colpkg\u2026";
    }

    function handleFile(file) {
      if (inFlight) return;
      if (!host.OSRColpkg) {
        statusEl.textContent = "The .colpkg sync engine isn't loaded.";
        return;
      }
      inFlight = true;
      statusEl.textContent = "Reading " + file.name + "\u2026";
      summaryEl.hidden = true;
      lastResult = null; // a file built before but never saved: nothing of it was applied
      dlBtn.hidden = true;
      pickBtn.disabled = true;

      file.arrayBuffer().then(function (ab) {
        // A single-deck .apkg should be imported additively, never synced as a whole collection (which would delete other decks).
        if (/\.apkg$/i.test(file.name) && host.OSRColpkg.importPackage) {
          return host.OSRColpkg.importPackage(app, new Uint8Array(ab), {
            includeSchedule: true,
            cacheMedia: cacheMediaDataUrl,
            progress: function (msg) { statusEl.textContent = msg; },
          }).then(function (imp) {
            return { __apkgImport: true, imp: imp };
          });
        }
        return host.OSRColpkg.syncFile(app, new Uint8Array(ab), {
          fileName: file.name,
          cacheMedia: cacheMediaDataUrl,
          confirmOlder: confirmOlder,
          progress: function (msg) { statusEl.textContent = msg; },
        });
      }).then(function (res) {
        inFlight = false;
        pickBtn.disabled = false;
        if (res && res.__apkgImport) {
          var imp = res.imp;
          if (host.OSRStore) host.OSRStore.saveAll(app.col);
          save();
          summaryEl.innerHTML =
            '<div style="font-weight:600;margin-bottom:6px;">Imported Anki deck (' + esc(file.name) + ')</div>' +
            '<ul style="margin:6px 0 8px 18px;padding:0;line-height:1.55;">' +
              '<li><b>Notes imported:</b> ' + imp.notesAdded.toLocaleString() + ' (' + imp.cardsAdded.toLocaleString() + ' cards)</li>' +
              (imp.skipped ? '<li><b>Duplicates skipped:</b> ' + imp.skipped.toLocaleString() + '</li>' : '') +
              (imp.reviewsAdded ? '<li><b>Reviews imported:</b> ' + imp.reviewsAdded.toLocaleString() + '</li>' : '') +
              (imp.mediaImported ? '<li><b>Media files cached:</b> ' + imp.mediaImported.toLocaleString() + '</li>' : '') +
            '</ul>' +
            '<p class="dim small" style="margin:0;">Your existing decks were kept untouched. To sync two-way with Anki, export a whole-collection <b>.colpkg</b>.</p>';
          summaryEl.hidden = false;
          statusEl.textContent = "Imported cleanly.";
          if (app.page === "home" || app.page === "browse") app.changed();
          return;
        }
        lastResult = res;
        if (!res.needsSave) {
          // nothing of the app's to send: take Anki's side in now
          commitResult(res);
          return;
        }
        renderSummary(res);
        statusEl.textContent = "Download the updated .colpkg below. Your changes count as sent once it\u2019s saved; until then they stay waiting here.";
      }).catch(function (err) {
        inFlight = false;
        pickBtn.disabled = false;
        statusEl.textContent = err && err.code === "cancelled" ? "Cancelled. Nothing was changed."
          : "Couldn't sync that file: " + ((err && err.message) || err);
      });
    }

    if (preloadedFile) handleFile(preloadedFile);
  };

  // Mac and Windows apps: show only what the current way of syncing needs.
  function updateDesktopPanel() {
    var sel = $('main.osr-tab [data-x="syncMethod"]'), sync = app.sync;
    if (!sel || !sync || !host.OSRDesktopApp || !host.OSRDesktopApp()) return;
    var section = sel.closest("section.osr-card-panel");
    // "Have Anki sync to AnkiWeb too" only means something when Anki on this computer does the syncing.
    var tick = $('[data-x="ankiweb"]', section);
    if (tick) tick.closest("label").hidden = sel.value !== "ankiconnect" && sync.backend !== "ankiconnect";
    // Until AnkiWeb is signed in, the sign-in panel right below says what to do and has the button.
    var waiting = sel.value === "auto" && sync.backend === "bridge-anki" && sync.state !== "on";
    var note = $('[data-x="sync"] p.dim', section), now = $('[data-x="syncnow"]', section);
    if (note) note.hidden = waiting;
    if (now) now.closest(".osr-actions").hidden = waiting;
  }

  // ---- Enhance Settings -> Anki panel with File (.colpkg), AnkiMCP (Method 1), and AnkiConnect (Method 2) ----
  function enhanceSettingsAnkiPanel() {
    var syncBox = $('main.osr-tab [data-x="sync"]');
    if (!syncBox) return;
    var section = syncBox.closest("section.osr-card-panel");
    if (!section || section.dataset.osrSyncEnhanced) return;
    section.dataset.osrSyncEnhanced = "1";

    var col = app.col;
    var st = app.settings();
    var method = app.sync?.mode?.() || st.syncMethod || (nat?.ankiWeb ? "ios-ankiweb" : "auto");
    // The Mac and Windows apps: AnkiWeb first, the other two ways folded under Advanced, no AnkiMCP.
    var desktop = host.OSRDesktopApp ? host.OSRDesktopApp() : "";
    var acUrl = st.ankiConnectUrl || "http://localhost:8765";
    var mcpName = st.ankiMcpServer || "AnkiMCP";
    var baUrl = st.bridgeAnkiUrl || (host.OSRBridgeAnki ? host.OSRBridgeAnki.defaultUrl(app) : "");

    var wrap = doc.createElement("div");
    wrap.className = "osr-sync-methods";
    wrap.style.marginTop = "12px";
    wrap.style.paddingTop = "12px";
    wrap.style.borderTop = "1px solid rgba(127,127,127,.2)";

    function option(value, label, on) {
      return '<option value="' + value + '"' + (on ? " selected" : "") + ">" + label + "</option>";
    }
    wrap.innerHTML = (desktop
      ? '<div data-x="baPanel" style="margin:0 0 12px;">' +
          '<div data-x="baStatus" class="small">Checking AnkiWeb\u2026</div>' +
          '<div class="osr-actions left" data-x="baActions" hidden style="margin-top:8px;">' +
            '<button type="button" class="osr-btn" data-x="baMedia">Sync pictures and sound</button>' +
          '</div>' +
        '</div>' +
        '<details data-x="syncAdvanced"' + (method === "ankiconnect" || method === "colpkg" || st.bridgeAnkiUrl ? " open" : "") + '>' +
        '<summary style="cursor:pointer;min-height:32px;font-weight:600;">Advanced</summary>' +
        '<p class="dim small" style="margin:6px 0 10px;">Ways to sync without an AnkiWeb account. Until you sign in to AnkiWeb, Sync uses Anki on this computer if it\u2019s open with AnkiConnect.</p>'
      : "") +
      (desktop
      ? '<div class="osr-row" style="margin-bottom:10px;"><label class="osr-field"><span>Sync method</span><select data-x="syncMethod">' +
          option("auto", "AnkiWeb (recommended)", method !== "ankiconnect" && method !== "colpkg") +
          option("ankiconnect", "Anki on this computer (AnkiConnect)", method === "ankiconnect") +
          option("colpkg", "Anki collection file (.colpkg)", method === "colpkg") +
        '</select></label></div>'
      : '<div class="osr-row" style="margin-bottom:10px;">' +
        '<label class="osr-field"><span>Sync method</span>' +
          '<select data-x="syncMethod">' +
            (nat?.ankiWeb ? '<option value="ios-ankiweb"' + (method === "ios-ankiweb" ? " selected" : "") + '>AnkiWeb · directly on this device</option>' : "") +
            '<option value="auto"' + (method === "auto" ? " selected" : "") + '>Automatic (AnkiWeb via your server, then AnkiMCP / AnkiConnect)</option>' +
            '<option value="bridge-anki"' + (method === "bridge-anki" ? " selected" : "") + '>Cloud VM / Bridge AnkiWeb (headless Anki \u2014 no quota, Mac off)</option>' +
            '<option value="colpkg"' + (method === "colpkg" ? " selected" : "") + '>Anki collection file (.colpkg) \u2014 no server</option>' +
            '<option value="ankimcp"' + (method === "ankimcp" ? " selected" : "") + '>Method 1: AnkiMCP connector (Claude)</option>' +
            '<option value="ankiconnect"' + (method === "ankiconnect" ? " selected" : "") + '>Method 2: AnkiConnect (localhost:8765)</option>' +
          '</select>' +
        '</label>' +
      '</div>') +

      '<div class="osr-actions left" style="margin-bottom:10px;">' +
        '<button type="button" class="osr-btn" data-x="colpkgSync">Sync with Anki file (.colpkg)\u2026</button>' +
      '</div>' +

      (nat?.ankiWeb ? '<section data-direct-sync ' + (method === "ios-ankiweb" ? "" : "hidden") + '>' +
        '<h3>AnkiWeb</h3><p class="small">Sync cards, notes and reviews without a computer. Attachments download as you study. Back up before your first sync.</p>' +
        '<p data-direct-status role="status">Checking sign-in…</p><div class="osr-actions left">' +
        '<button type="button" data-direct-account class="osr-btn" disabled>Sign in to AnkiWeb</button>' +
        '<button type="button" data-direct-now class="osr-btn primary" disabled>Sync now</button></div></section>' : "") +
      (desktop ? "" : '<div data-x="baPanel" ' + (method === "bridge-anki" || (!host.claude && method === "auto" && app.sync && app.sync.backend === "bridge-anki") ? "" : "hidden") + ' style="padding:10px 12px;border:1px solid rgba(127,127,127,.25);border-radius:10px;margin:8px 0;">' +
        '<div data-x="baStatus" class="small" style="margin-bottom:8px;">Checking Bridge AnkiWeb\u2026</div>' +
        '<label class="osr-field"><span>Bridge URL (optional \u2014 defaults to this bridge / Tailscale VM)</span>' +
          '<input type="text" data-x="bridgeAnkiUrl" value="' + esc(st.bridgeAnkiUrl || "") + '" placeholder="' + esc(baUrl || "https://your-vm.tailnet.ts.net") + '">' +
        '</label>' +
        '<div class="osr-actions left" style="margin-top:8px;flex-wrap:wrap;gap:6px;">' +
          '<button type="button" class="osr-btn" data-x="baCheck">Check status</button>' +
          '<button type="button" class="osr-btn primary" data-x="baSync">Sync with AnkiWeb now</button>' +
          '<button type="button" class="osr-btn" data-x="baMedia">Sync media</button>' +
        '</div>' +
        '<p class="dim small" style="margin:8px 0 0;">Runs Anki\u2019s official headless Python sync engine on your Cloud VM (zero quotas, Mac can be off, lossless FSRS schedules &amp; history). Sign in above, or on the VM with <code>~/socratic-bridge/anki-venv/bin/python ~/socratic-bridge/anki-headless.py login</code>.</p>' +
      '</div>') +

      (desktop ? "" : '<div data-x="mcpPanel" ' + (method === "ankimcp" ? "" : "hidden") + ' style="padding:10px 12px;border:1px solid rgba(127,127,127,.25);border-radius:10px;margin:8px 0;">' +
        '<label class="osr-field"><span>Claude MCP connector name</span>' +
          '<input type="text" data-x="ankiMcpServer" value="' + esc(mcpName) + '" placeholder="AnkiMCP">' +
        '</label>' +
        (nat
          ? '<div data-x="mcpNative" class="small" style="margin:6px 0 0;">Checking AnkiMCP sign-in\u2026</div>' +
            '<p class="dim small" style="margin:6px 0 0;">This iPad signs in to <b>ankimcp.ai</b> itself and calls the AnkiMCP tunnel directly, with no server. Keep Anki open on your computer with the <b>AnkiMCP</b> add-on connected when you sync. Every call counts against your AnkiMCP plan.</p>'
          : '<p class="dim small" style="margin:6px 0 0;">Uses the <b>AnkiMCP</b> add-on (code <b>124672614</b>) tunnel <code>https://tunnel.ankimcp.ai/mcp</code> added under Claude Plugins &rarr; Add custom connector. Sync sends new/edited notes via AnkiMCP and triggers AnkiWeb sync; reviews and other changes wait for the Anki add-on, AnkiConnect or a .colpkg sync.</p>') +
      '</div>') +

      '<div data-x="acPanel" ' + (method === "ankiconnect" || (!desktop && !host.claude && method === "auto") ? "" : "hidden") + ' style="padding:10px 12px;border:1px solid rgba(127,127,127,.25);border-radius:10px;margin:8px 0;">' +
        '<label class="osr-field"><span>AnkiConnect URL</span>' +
          '<input type="text" data-x="ankiConnectUrl" value="' + esc(acUrl) + '" placeholder="http://localhost:8765">' +
        '</label>' +
        '<div class="osr-actions left" style="margin-top:8px;">' +
          '<button type="button" class="osr-btn" data-x="acTest">Test AnkiConnect</button>' +
          '<button type="button" class="osr-btn" data-x="acPreview">Preview sync</button>' +
          '<button type="button" class="osr-btn" data-x="acPull">Pull decks from AnkiConnect</button>' +
        '</div>' +
        '<p class="dim small" style="margin:6px 0 0;">Requires Anki Desktop running with <b>AnkiConnect</b> (code <b>2055492159</b>) and <code>"file://"</code> or <code>"*"</code> in <code>webCorsOriginList</code>. Clicking Sync sends notes, media, reviews, review schedules, flags, deck moves, suspensions and deletions, then triggers AnkiWeb sync. Learning steps, deck renames, presets and note type edits wait for the Anki add-on or a .colpkg sync.</p>' +
      '</div>' + (desktop
        ? '<label class="osr-field"><span>AnkiWeb through another server (optional)</span>' +
            '<input type="text" data-x="bridgeAnkiUrl" value="' + esc(st.bridgeAnkiUrl || "") + '" placeholder="https://your-vm.tailnet.ts.net"></label></details>'
        : "");

    var decksDiv = $('[data-x="decks"]', section);
    if (decksDiv) section.insertBefore(wrap, decksDiv);
    else section.appendChild(wrap);
    // Signing in is the first thing to do on this page, so it goes above everything else.
    if (desktop) syncBox.after($('[data-x="baPanel"]', wrap));

    var sel = $('[data-x="syncMethod"]', wrap);
    var direct = $("[data-direct-sync]",wrap);
    function updateDirectPanel() {
      if (!direct) return;
      var active = sel.value === "ios-ankiweb";
      direct.hidden = !active;
      section.querySelectorAll("[data-bridge-control]").forEach(el=>{ el.hidden = active; });
      if (decksDiv) decksDiv.hidden = active;
      if (active) {
        sel.closest(".osr-row").after(direct);
      }
    }
    if (direct) {
      updateDirectPanel();
      direct.querySelectorAll("button").forEach(el=>{ el.style.minHeight="44px"; });
      sel.style.minHeight = "44px";
      var account = $("[data-direct-account]",direct), now = $("[data-direct-now]",direct);
      var directStatus = $("[data-direct-status]",direct);
      async function refreshDirect(action) {
        account.disabled = now.disabled = true;
        try {
          var result = await nat.ankiWeb({action:action});
          if (result.cancelled) result = await nat.ankiWeb({action:"status"});
          if (action !== "status" && app.sync) {
            await app.sync.connect();
            tabs.refreshSettings?.();
          }
          account.dataset.action = result.loggedIn ? "logout" : "login";
          account.textContent = result.loggedIn ? "Sign out" : "Sign in to AnkiWeb";
          directStatus.textContent = result.loggedIn ? "Signed in as " + result.user : "Sign in with your AnkiWeb account.";
          now.disabled = !result.loggedIn;
        } catch (err) {
          directStatus.textContent = err.message || "AnkiWeb unavailable.";
          account.dataset.action = "login";
        } finally { account.disabled = false; }
      }
      account.onclick = () => { if (!app.sync?.busy) refreshDirect(account.dataset.action); };
      now.onclick = async () => {
        if (!app.sync || app.sync.busy) return;
        now.disabled = account.disabled = sel.disabled = true;
        try {
          var report = await app.sync.run({progress:msg=>{ directStatus.textContent = msg; }});
          directStatus.textContent = report?.ankiweb || "Up to date.";
          tabs.toast(directStatus.textContent);
          app.go("settings",{onigiriPage:"sync"});
        } catch (err) {
          directStatus.textContent = err.message || "Sync did not finish. Try again.";
        } finally { now.disabled = account.disabled = sel.disabled = false; }
      };
      refreshDirect("status");
    }
    var baPanel = $('[data-x="baPanel"]', section);
    var baStatus = $('[data-x="baStatus"]', section);
    var baInput = $('[data-x="bridgeAnkiUrl"]', wrap);
    var mcpPanel = $('[data-x="mcpPanel"]', wrap);
    var acPanel = $('[data-x="acPanel"]', wrap);
    var mcpInput = $('[data-x="ankiMcpServer"]', wrap);
    var acInput = $('[data-x="ankiConnectUrl"]', wrap);


    function refreshBridgeAnkiStatus() {
      if (!baStatus || !host.OSRBridgeAnki) return;
      var target = (baInput && baInput.value.trim()) || host.OSRBridgeAnki.defaultUrl(app);
      baStatus.textContent = desktop ? "Checking AnkiWeb\u2026" : "Checking Bridge AnkiWeb\u2026";
      var baActions = $('[data-x="baActions"]', section);
      if (baActions) baActions.hidden = true;
      host.OSRBridgeAnki.status(target).then(
        function (d) {
          if (!baStatus.isConnected) return;
          if (d && d.loggedIn) {
            var lastTxt = d.lastSyncAt ? " \xB7 last synced " + new Date(d.lastSyncAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
            baStatus.innerHTML =
              '<span style="color:var(--rf-g3,#237a4b);font-weight:600;">\u25CF Signed in as ' + esc(d.user || "AnkiWeb") + "</span>" +
              (d.cards ? ' <span class="dim">(' + Number(d.notes || 0).toLocaleString() + " notes, " + Number(d.cards || 0).toLocaleString() + " cards" + esc(lastTxt) + ")</span>" : "");
            if (sel.value === "auto" && baPanel) baPanel.hidden = false;
            if (baActions) baActions.hidden = false;
            baStatus.insertAdjacentHTML("beforeend", ' <button type="button" class="osr-btn" data-x="baOut" style="margin-left:6px;padding:2px 10px;font-size:12px;">Sign out</button>');
            $('[data-x="baOut"]', baStatus).onclick = function () {
              tabs.confirm("Sign out of AnkiWeb?", desktop
                ? "This computer stops syncing with AnkiWeb until you sign in again. Your cards stay here."
                : "Your server stops syncing with AnkiWeb until you sign in again. Sync then falls back to AnkiMCP or AnkiConnect.", "Sign out", function () {
                host.OSRBridgeAnki.logout(target).then(function () {
                  refreshBridgeAnkiStatus();
                  if (app.sync) { app.sync.state = "off"; app.sync.connect().then(function () { tabs.refreshSettings && tabs.refreshSettings(); }); }
                }, function (e) { tabs.toast((e && e.message) || "Sign-out failed.", "error"); });
              });
            };
          } else if (d && d.available) {
            // Sign in here: the password goes to AnkiWeb once, the server keeps only AnkiWeb's sync key.
            if (baPanel && (sel.value === "auto" || sel.value === "bridge-anki")) baPanel.hidden = false;
            baStatus.innerHTML =
              '<form data-x="baForm" autocomplete="on" style="display:flex;flex-direction:column;gap:6px;">' +
                '<span style="font-weight:600;">' + (desktop ? "Sign in to AnkiWeb" : "Sign in to AnkiWeb on your server") + '</span>' +
                '<label class="osr-field" style="margin:0;"><span>AnkiWeb email</span><input type="email" name="username" data-x="baUser" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>' +
                '<label class="osr-field" style="margin:0;"><span>AnkiWeb password</span><input type="password" name="password" data-x="baPass" autocomplete="current-password" required></label>' +
                '<div class="osr-actions left"><button type="submit" class="osr-btn primary" data-x="baIn">Sign in</button></div>' +
                '<span class="dim">' + (desktop
                  ? "Use the same account as Anki on your other devices. Sync Anki there first, so AnkiWeb has your latest cards. Your password goes to AnkiWeb once; this computer keeps only the sync key AnkiWeb sends back, as Anki does."
                  : 'Your server keeps its own copy of your collection and syncs it with AnkiWeb, so syncing here uses Anki\u2019s real due dates with no AnkiMCP limit. Your password goes to AnkiWeb once; your server keeps only the sync key AnkiWeb sends back, as Anki does.') + '</span>' +
              '</form>';
            var form = $('[data-x="baForm"]', baStatus);
            form.onsubmit = function (ev) {
              ev.preventDefault();
              var u = $('[data-x="baUser"]', form), pw = $('[data-x="baPass"]', form), b = $('[data-x="baIn"]', form);
              b.disabled = true;
              tabs.toast("Signing in to AnkiWeb\u2026", "progress");
              host.OSRBridgeAnki.login(target, u.value.trim(), pw.value).then(function () {
                pw.value = "";
                // AnkiWeb first: Automatic tries it before AnkiMCP and AnkiConnect
                if (sel.value !== "bridge-anki" && sel.value !== "auto") { sel.value = "auto"; }
                st.syncMethod = sel.value;
                col.touch();
                save();
                refreshBridgeAnkiStatus();
                tabs.toast("Signed in. Fetching your collection from AnkiWeb\u2026", "progress");
                // connect first (it picks the server now), then the first sync downloads from AnkiWeb
                if (app.sync) app.sync.connect().then(function () { app.runSync({ ankiweb: true }); });
                else app.runSync({ ankiweb: true });
              }, function (e) {
                pw.value = "";
                b.disabled = false;
                tabs.toast((e && e.message) || "AnkiWeb sign-in didn\u2019t work.", "error");
              });
            };
          } else if (desktop && !(baInput && baInput.value.trim())) {
            baStatus.innerHTML = '<p class="dim" style="margin:0 0 8px;">' + esc(host.OSRDesktopAnkiWebNote(d)) + '</p><button type="button" class="osr-btn" data-x="baAgain">Check again</button>';
            $('[data-x="baAgain"]', baStatus).onclick = refreshBridgeAnkiStatus;
          } else {
            baStatus.innerHTML = '<span class="dim">Headless Anki isn\u2019t set up on this bridge yet (run <code>setup-cloud-vm.sh</code> on your Cloud VM).</span>';
          }
        },
        function (err) {
          if (!baStatus.isConnected) return;
          baStatus.innerHTML = '<span class="dim">' + esc((err && err.message) || "Couldn't reach Bridge AnkiWeb.") + "</span>" +
            (desktop ? ' <button type="button" class="osr-btn" data-x="baAgain">Check again</button>' : "");
          if (desktop) $('[data-x="baAgain"]', baStatus).onclick = refreshBridgeAnkiStatus;
        }
      );
    }

    sel.onchange = function () {
      st.syncMethod = sel.value;
      col.touch();
      save();
      updateDirectPanel();
      updateDesktopPanel();
      if (baPanel && !desktop) baPanel.hidden = sel.value !== "bridge-anki";
      if (mcpPanel) mcpPanel.hidden = sel.value !== "ankimcp";
      acPanel.hidden = !(sel.value === "ankiconnect" || (!desktop && !host.claude && sel.value === "auto"));
      if (sel.value === "bridge-anki") refreshBridgeAnkiStatus();
      if (app.sync) {
        app.sync.connect().then(function () { tabs.refreshSettings && tabs.refreshSettings(); });
      }
    };

    if (baInput) {
      baInput.onchange = function () {
        st.bridgeAnkiUrl = baInput.value.trim();
        col.touch();
        save();
        refreshBridgeAnkiStatus();
      };
    }
    var baCheckBtn = $('[data-x="baCheck"]', wrap);
    if (baCheckBtn) baCheckBtn.onclick = function () {
      refreshBridgeAnkiStatus();
      if (app.sync) app.sync.connect().then(function () { tabs.refreshSettings && tabs.refreshSettings(); });
    };
    var baSyncBtn = $('[data-x="baSync"]', wrap);
    if (baSyncBtn) baSyncBtn.onclick = function () {
      st.syncMethod = "bridge-anki";
      sel.value = "bridge-anki";
      col.touch();
      save();
      app.runSync({ ankiweb: true });
    };
    var baMediaBtn = $('[data-x="baMedia"]', section);
    if (baMediaBtn) baMediaBtn.onclick = function () {
      if (!host.OSRBridgeAnki) return;
      var target = (baInput && baInput.value.trim()) || host.OSRBridgeAnki.defaultUrl(app);
      baMediaBtn.disabled = true;
      tabs.toast("Syncing media with AnkiWeb on bridge\u2026", "progress");
      host.OSRBridgeAnki.call(target, "sync_media", {}).then(
        function (res) {
          baMediaBtn.disabled = false;
          tabs.toast((res && res.status) || "Media synced with AnkiWeb.");
        },
        function (err) {
          baMediaBtn.disabled = false;
          tabs.toast((err && err.message) || "Media sync failed.", "error");
        }
      );
    };
    if (!nat && (desktop || method === "bridge-anki" || method === "auto")) refreshBridgeAnkiStatus();

    var mcpNative = $('[data-x="mcpNative"]', wrap);
    function renderMcpNative() {
      if (!mcpNative || !nat) return;
      nat.ankiMcpStatus().then(function (stt) {
        mcpNative.innerHTML = stt.connected
          ? '<span style="color:var(--rf-g3, #237a4b);font-weight:600;">\u25CF Signed in to AnkiMCP on this iPad</span> <button type="button" class="osr-btn" data-x="mcpOut" style="margin-left:6px;">Sign out</button>'
          : '<span class="dim">Not signed in to AnkiMCP on this iPad.</span> <button type="button" class="osr-btn primary" data-x="mcpIn" style="margin-left:6px;">Connect AnkiMCP</button>';
        var bin = $('[data-x="mcpIn"]', mcpNative), bout = $('[data-x="mcpOut"]', mcpNative);
        if (bin) bin.onclick = function () {
          bin.disabled = true;
          nat.connectAnkiMcp().then(function (ok) {
            if (ok) {
              tabs.toast("AnkiMCP connected.");
              if (app.sync) app.sync.connect().then(function () { tabs.refreshSettings && tabs.refreshSettings(); });
            }
            renderMcpNative();
          }, function (e) { tabs.toast((e && e.message) || "AnkiMCP sign-in didn't finish.", "error"); renderMcpNative(); });
        };
        if (bout) bout.onclick = function () { nat.disconnectAnkiMcp().then(renderMcpNative); };
      });
    }
    renderMcpNative();

    if (mcpInput) mcpInput.onchange = function () {
      st.ankiMcpServer = mcpInput.value.trim() || "AnkiMCP";
      col.touch();
      save();
    };
    acInput.onchange = function () {
      st.ankiConnectUrl = acInput.value.trim() || "http://localhost:8765";
      col.touch();
      save();
    };

    $('[data-x="colpkgSync"]', wrap).onclick = function () {
      tabs.colpkgSyncDialog();
    };

    $('[data-x="acTest"]', wrap).onclick = function () {
      if (!host.OSRAnkiConnect) return;
      tabs.toast("Checking AnkiConnect\u2026", "progress");
      host.OSRAnkiConnect.check(acInput.value.trim() || "http://localhost:8765").then(
        function (info) {
          tabs.toast("AnkiConnect v" + info.version + " connected (" + info.deckCount + " decks).");
          st.syncMethod = "ankiconnect";
          sel.value = "ankiconnect";
          col.touch();
          save();
          if (app.sync) app.sync.connect().then(function () { tabs.refreshSettings && tabs.refreshSettings(); });
        },
        function (err) {
          tabs.toast((err && err.message) || "Couldn't reach AnkiConnect.", "error");
        }
      );
    };

    function runAnkiConnectSync() {
      if (!host.OSRAnkiConnect) return;
      // Never alongside another sync: two pushes of the same changes at once send them twice.
      var sy = app.sync;
      if (sy && (sy.busy || sy._running)) { tabs.toast("A sync is already running. Try again when it finishes.", "error"); return; }
      if (sy) { sy.busy = true; app.changed && app.changed(); }
      var done = function () { if (sy) { sy.busy = false; app.changed && app.changed(); } };
      tabs.toast("Syncing with AnkiConnect\u2026", "progress");
      host.OSRAnkiConnect.pushAndSync(app, {
        url: acInput.value.trim() || "http://localhost:8765",
        pull: true,
        ankiweb: !!st.ankiweb,
        progress: function (m) { tabs.toast(m, "progress"); },
      }).then(
        function (sum) {
          done();
          tabs.toast(
            "AnkiConnect synced: " +
              sum.notesNew + " new, " +
              sum.notesEdit + " edited, " +
              sum.pulledNotes + " pulled" +
              (sum.reviews ? ", " + sum.reviews + " reviews sent" : "") +
              (sum.unsent && host.OSRSyncUnsentNote ? " \xB7 " + host.OSRSyncUnsentNote(sum.unsent, "AnkiConnect") : "") +
              (sum.fieldsNote ? " \xB7 " + sum.fieldsNote : "") +
              (sum.ankiweb ? " \xB7 " + sum.ankiweb : "") + "."
          );
          app.go("home");
        },
        function (err) {
          done();
          tabs.toast((err && err.message) || "AnkiConnect sync failed.", "error");
        }
      );
    }

    var acPrevBtn = $('[data-x="acPreview"]', wrap);
    if (acPrevBtn) acPrevBtn.onclick = function () {
      if (!host.OSRAnkiConnect || !host.OSRAnkiConnect.previewSync) return;
      tabs.toast("Checking AnkiConnect changes\u2026", "progress");
      host.OSRAnkiConnect.previewSync(app, acInput.value.trim() || "http://localhost:8765").then(
        function (p) {
          var conflictsHtml = p.conflicts && p.conflicts.length
            ? '<div style="margin:8px 0;padding:8px 10px;border-radius:8px;background:rgba(214,153,70,.16);"><b>' + p.conflicts.length + ' potential conflict' + (p.conflicts.length === 1 ? "" : "s") + ':</b><ul style="margin:4px 0 0;padding-left:18px;font-size:12px;">' +
                p.conflicts.slice(0, 12).map(function (c) { return "<li>" + esc(c.label) + " — " + esc(c.reason) + "</li>"; }).join("") + "</ul></div>"
            : '<p class="dim small">No conflicts detected.</p>';
          var d = tabs._.modal(
            '<h2>AnkiConnect sync preview</h2>' +
            '<ul style="font-size:13px;line-height:1.6;padding-left:18px;">' +
              '<li><b>Receive from Anki:</b> ' + p.incomingNewCards.toLocaleString() + ' new cards (' + p.remoteTotalCards.toLocaleString() + ' total in Anki)</li>' +
              '<li><b>Send to Anki:</b> ' + p.outgoingNewNotes + ' new notes, ' + p.outgoingEditedNotes + ' edited notes, ' + p.outgoingReviews + ' reviews, ' + p.outgoingDeletes + ' deletions</li>' +
            '</ul>' + conflictsHtml +
            '<div class="osr-actions"><button type="button" class="osr-btn" data-x="no">Cancel</button><button type="button" class="osr-btn primary" data-x="go">Apply sync</button></div>'
          );
          $('[data-x="no"]', d).onclick = tabs._.closeModal;
          $('[data-x="go"]', d).onclick = function () { tabs._.closeModal(); runAnkiConnectSync(); };
        },
        function (err) { tabs.toast((err && err.message) || "Couldn't preview AnkiConnect sync.", "error"); }
      );
    };

    $('[data-x="acPull"]', wrap).onclick = runAnkiConnectSync;
  }

  // ---- Fix sidebar donut ring: cleanly separated arc segments (no overlapping circles!) ----
  var DONUT_KEYS = ["new", "learning", "relearning", "young", "mature"];

  function layoutDonutArcs(counts) {
    var ring = $(".ba-side [data-donut-ring]");
    if (!ring || !counts) return;
    var active = [];
    var total = 0;
    DONUT_KEYS.forEach(function (k) {
      var v = Number(counts[k] || 0);
      total += v;
      if (v > 0) active.push({ key: k, val: v });
    });

    // Clear inactive segments
    DONUT_KEYS.forEach(function (k) {
      var seg = ring.querySelector('[data-donut-segment="' + k + '"]');
      if (seg && !(Number(counts[k] || 0) > 0)) {
        seg.style.strokeDasharray = "0 100";
        seg.style.strokeDashoffset = "0";
        seg.style.opacity = "0";
      }
    });
    if (!active.length || !total) return;

    // Single active category -> full clean ring with no gap
    if (active.length === 1) {
      var only = ring.querySelector('[data-donut-segment="' + active[0].key + '"]');
      if (only) {
        only.style.strokeDasharray = "100 0";
        only.style.strokeDashoffset = "0";
        only.style.opacity = "1";
      }
      return;
    }

    // Multiple active categories: continuous flush ring (no gaps, flat butt caps so tiny segments are true arc bars, not circles)
    var minArc = 0.8;
    var arcs = active.map(function (a) { return (a.val / total) * 100; });

    // Ensure tiny non-zero slices stay faintly visible without distorting larger slices
    var deficit = 0;
    var surplus = 0;
    for (var i = 0; i < arcs.length; i++) {
      if (arcs[i] < minArc) {
        deficit += minArc - arcs[i];
        arcs[i] = minArc;
      } else {
        surplus += arcs[i] - minArc;
      }
    }
    if (deficit > 0 && surplus > 0) {
      var scale = Math.max(0, (surplus - deficit) / surplus);
      for (var j = 0; j < arcs.length; j++) {
        if (arcs[j] > minArc) {
          arcs[j] = minArc + (arcs[j] - minArc) * scale;
        }
      }
    }

    var cursor = 0;
    for (var idx = 0; idx < active.length; idx++) {
      var segEl = ring.querySelector('[data-donut-segment="' + active[idx].key + '"]');
      var len = arcs[idx];
      if (segEl) {
        segEl.style.strokeDasharray = len.toFixed(3) + " " + (100 - len).toFixed(3);
        segEl.style.strokeDashoffset = (-cursor).toFixed(3);
        segEl.style.opacity = "1";
      }
      cursor += len;
    }
  }

  var _donutHookInstalled = false;
  function installDonutFixHook() {
    _donutHookInstalled = true;
    if (win.__baSetDonut && !win.__baSetDonut.__osrArcFix) {
      var origSetDonut = win.__baSetDonut;
      var wrapped = function (counts) {
        try { origSetDonut(counts); } catch {}
        layoutDonutArcs(counts);
      };
      wrapped.__osrArcFix = true;
      win.__baSetDonut = wrapped;
    }
    if ($(".ba-side [data-donut-ring]") && app && app.col && app.col.stateCounts) {
      layoutDonutArcs(app.col.stateCounts());
    }
  }

  // ---- Phone / Offline Zero-API Handoff Modal (Copy prompt -> Claude / ChatGPT / Gemini -> Paste reply) ----
  tabs.aiHandoffDialog = function (promptText, note, geminiOnly) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var cleanupDismiss = null;
      var finish = function (ok, val) {
        if (settled) return;
        settled = true;
        if (cleanupDismiss) cleanupDismiss();
        closeModal();
        if (ok) resolve(val);
        else reject(val);
      };

      var html =
        '<h2>Ask Claude, ChatGPT or Gemini (No API)</h2>' +
        '<p class="dim small">' +
          esc(note || "Works on your phone or anywhere without an API key or server: copy the prompt, paste it into your preferred AI app, then paste the reply back here.") +
        '</p>' +
        '<div class="osr-actions left" style="margin:8px 0 10px;flex-wrap:wrap;gap:6px;">' +
          '<button type="button" class="osr-btn primary" data-x="copy">1. Copy prompt</button>' +
          '<a class="osr-btn" href="https://claude.ai/new" target="_blank" rel="noopener" style="text-decoration:none;">Open Claude</a>' +
          '<a class="osr-btn" href="https://chatgpt.com/" target="_blank" rel="noopener" style="text-decoration:none;">Open ChatGPT</a>' +
          '<a class="osr-btn" href="https://gemini.google.com/app" target="_blank" rel="noopener" style="text-decoration:none;">Open Gemini</a>' +
        '</div>' +
        '<details style="margin:6px 0 10px;">' +
          '<summary class="dim small" style="cursor:pointer;">Preview prompt (' + promptText.length.toLocaleString() + ' chars)</summary>' +
          '<textarea class="osr-copy" readonly rows="5" data-x="prompt" style="margin-top:6px;"></textarea>' +
        '</details>' +
        '<label class="osr-field"><span>2. Paste the AI\u2019s reply here</span>' +
          '<textarea class="osr-copy" rows="6" data-x="reply" placeholder=\'Paste the reply (JSON or plain text) from Claude, ChatGPT, or Gemini…\'></textarea>' +
        '</label>' +
        '<div class="osr-actions" style="margin-top:10px;">' +
          '<button type="button" class="osr-btn" data-x="cancel">Cancel</button>' +
          '<button type="button" class="osr-btn primary" data-x="submit">Use reply</button>' +
        '</div>';

      var box = modal(html, { wide: true });
      cleanupDismiss = bindModalDismiss(box, function () { finish(false, { message: "Cancelled." }); });
      $('[data-x="prompt"]', box).value = promptText;
      var replyEl = $('[data-x="reply"]', box);
      var copyBtn = $('[data-x="copy"]', box);

      if (geminiOnly && nat) {
        $("h2",box).textContent = "Ask Gemini";
        copyBtn.textContent = "1. Copy & open Gemini";
        box.querySelectorAll("a").forEach(function (link) { link.remove(); });
      }
      copyBtn.onclick = function () {
        if (geminiOnly && nat) {
          nat.openGemini(promptText).catch(function (e) { tabs.toast(e.message, "error"); });
          return;
        }
        var doneCopy = function (ok) {
          copyBtn.textContent = ok ? "Copied! Now open your AI app" : "Select & copy from Preview";
          tabs.toast(ok ? "Prompt copied to clipboard." : "Open Preview prompt above to copy.", ok ? "" : "error");
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(promptText).then(function () { doneCopy(true); }, function () { doneCopy(false); });
        } else {
          try {
            var ta = doc.createElement("textarea");
            ta.value = promptText;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            doc.body.appendChild(ta);
            ta.select();
            var ok = doc.execCommand("copy");
            ta.remove();
            doneCopy(ok);
          } catch {
            doneCopy(false);
          }
        }
      };

      $('[data-x="cancel"]', box).onclick = function () {
        finish(false, { message: "Cancelled." });
      };
      $('[data-x="submit"]', box).onclick = function () {
        var val = replyEl.value.trim();
        if (!val) {
          tabs.toast("Paste the AI reply first.", "error");
          replyEl.focus();
          return;
        }
        finish(true, val);
      };
    });
  };

  // ---- Download Socratic Bridge bundle (.zip containing socratic-bridge.mjs + Mac .command + Windows .bat + README) ----
  function downloadSocraticBridge() {
    var files = host.__OSR_BRIDGE_FILES__;
    if (!files || !files["socratic-bridge.mjs"]) {
      tabs.toast("Bridge files aren't embedded in this build.", "error");
      return;
    }
    var TE = new TextEncoder();
    if (host.OSRApkg && host.OSRApkg.zip) {
      var entries = Object.keys(files).map(function (name) {
        return { name: "Socratic-Bridge/" + name, data: TE.encode(files[name]) };
      });
      var zipBytes = host.OSRApkg.zip(entries);
      downloadBinary("Socratic-Bridge.zip", zipBytes);
    } else {
      downloadBinary("socratic-bridge.mjs", TE.encode(files["socratic-bridge.mjs"]));
    }
  }

  // ---- Interactive AI Setup Modal (triggered from Tutor on a flashcard, or when clicking a greyed-out provider / Edit setup) ----
  function connectButtons(ai) {
    return '<div class="osr-ai-prov-row" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
      ai.PROVIDERS.map(function (p) {
        return '<button type="button" class="osr-btn" style="flex:1 1 88px" data-prov="' + p.id + '">' + esc(p.label) + '</button>';
      }).join("") + '</div><p class="dim small" role="status" data-connect-status>Pick an account you already have. The first time, this adds that company\u2019s own free helper and opens your browser to sign in. Claude needs a paid plan.</p>';
  }

  function wireConnections(box, ai, st, col, done) {
    var buttons = Array.from(box.querySelectorAll("[data-prov]"));
    var status = $("[data-connect-status]", box);
    var initial = status.textContent;
    buttons.forEach(function (btn) {
      btn.onclick = async function () {
        var id = btn.getAttribute("data-prov");
        var name = ai.PROVIDERS.find(function (p) { return p.id === id; }).label;
        buttons.forEach(function (b) { b.disabled = true; });
        status.textContent = "Connecting to " + name + "… Complete any sign-in in your browser.";
        try {
          var connected = await ai.desktopSetup(st).postMessage({ action:"connect", provider:id });
          if (!connected || !box.isConnected || !ai.desktopSetup(st)) { status.textContent = initial; return; }
          var enabled = ai.getEnabledProviders(st);
          if (!enabled.includes(id)) enabled.push(id);
          if (id !== st.aiProvider || !st.aiModelId) st.aiModelId = ai.getProviderModels(id, st)[0].id;
          st.aiEnabledProviders = enabled;
          st.aiSetupDone = true;
          st.aiPhoneHandoffOnly = false;
          st.tutorOffline = false;
          st.aiProvider = id;
          col.touch();
          save();
          done(id);
        } catch (err) {
          status.textContent = err.message || "Couldn’t connect. Click the provider to retry.";
        } finally {
          buttons.forEach(function (b) { b.disabled = false; });
        }
      };
    });
  }

  function planLink(label) {
    return '<a href="' + esc(nat.PLAN_USAGE_URL) + '" target="_blank" rel="noopener" style="color:var(--rf-accent, #0077c8);">' + label + '</a>';
  }

  // Shown once, after the first sign-in (OpenAI's guidelines for plan usage).
  function planWelcome() {
    var box = modal('<h2>You\u2019re using your ChatGPT plan</h2>' +
      '<p>Tutor questions now count towards your ChatGPT plan\u2019s usage. You can set a limit for Neurogenesis or disconnect it in ChatGPT. ' + planLink("Manage usage") + '</p>' +
      '<div class="osr-actions"><button type="button" class="osr-btn primary" data-plan-ok>Got it</button></div>');
    var unbind = bindModalDismiss(box, done);
    function done() { if (unbind) unbind(); unbind = null; closeModal(); }
    $("[data-plan-ok]", box).onclick = done;
  }

  function withoutAI(st, col) {
    st.tutorOffline = true;
    col.touch();
    save();
  }

  // iOS Shortcuts are user-created. Check the round trip before enabling a provider.
  function chooseIOSProvider(ai, st, col, opts) {
    return new Promise(function (resolve) {
      var provider = opts.precheck || st.aiProvider || "chatgpt";
      var box = modal('<h2>Connect AI on this device</h2>' +
        // first, as the rest is longer than a phone's screen
        (opts.fromTutor ? '<div class="osr-noai"><p>The tutor asks the question, checks your answer for the key points and gives hints.</p>' +
          '<button type="button" class="osr-btn" data-x="noAI">Start without AI</button></div>' : '') +
        '<div class="osr-actions left" style="display:flex;flex-wrap:wrap;gap:6px">' +
        ai.PROVIDERS.map(function (p) {
          return '<button class="osr-btn" type="button" data-ios-provider="' + p.id + '">' + esc(p.label) + '</button>';
        }).join("") + '</div>' +
        '<div data-ios-plan hidden><p style="margin-top:12px"><b>Use your ChatGPT plan</b> \xB7 No API key or shortcut needed</p>' +
        '<p>Sign in with the ChatGPT account you already have. You need ChatGPT Plus or Pro: a free account won\u2019t work here. Tutor questions, with the card text they need, count towards your plan.</p>' +
        '<div class="osr-actions left" style="flex-wrap:wrap;gap:6px"><button type="button" class="osr-btn primary" data-ios-plan-go>Continue with ChatGPT</button></div>' +
        '<p class="dim small" role="status" data-ios-plan-feedback></p></div>' +
        '<details data-ios-shortcut style="margin:12px 0"><summary style="cursor:pointer;min-height:44px;display:list-item;line-height:44px">Use an Apple Shortcut</summary>' +
        '<div data-ios-guide></div>' +
        '<div class="osr-actions left" style="flex-wrap:wrap;gap:6px">' +
        '<button type="button" class="osr-btn primary" data-ios-install>Install shortcut</button>' +
        '<button type="button" class="osr-btn" data-ios-library>Open Shortcuts</button>' +
        '<button type="button" class="osr-btn" data-ios-test>Test &amp; connect</button></div>' +
        '<p role="status" class="dim small" data-ios-feedback></p></details>' +
        '<div class="osr-actions" style="flex-wrap:wrap;gap:6px"><button type="button" class="osr-btn" data-ios-dismiss>Cancel</button>' +
        '<button type="button" class="osr-btn" data-ios-api>Use API keys</button></div>');
      if (opts.fromTutor) $('[data-x="noAI"]', box).onclick = function () { withoutAI(st, col); finish(true); };
      var abort = new AbortController(), closed = false;
      var feedback = $("[data-ios-feedback]", box);
      var unbind = bindModalDismiss(box, function () { finish(false); });
      function finish(ok) {
        if (closed) return;
        closed = true;
        abort.abort();
        if (unbind) unbind();
        closeModal();
        resolve(ok);
      }
      function enable(route) {
        if (closed) return;
        st.aiIOSRoutes = Object.assign({}, st.aiIOSRoutes, { [provider]:route });
        st.aiEnabledProviders = Array.from(new Set(ai.getEnabledProviders(st).concat(provider)));
        st.aiSetupDone = true;
        st.aiPhoneHandoffOnly = false;
        st.tutorOffline = false;
        st.aiProvider = provider;
        st.aiModelId = ai.getProviderModels(provider, st)[0].id;
        col.touch();
        save();
        finish(true);
      }
      function guide(id) {
        provider = id;
        feedback.textContent = "";
        $("[data-ios-plan-feedback]", box).textContent = "";
        box.querySelectorAll("[data-ios-provider]").forEach(function (btn) {
          var active = btn.dataset.iosProvider === id;
          btn.classList.toggle("primary", active);
          btn.setAttribute("aria-pressed", String(active));
          btn.onclick = function () { guide(btn.dataset.iosProvider); };
        });
        var plan = id === "chatgpt" && !!nat.planConnect;
        $("[data-ios-plan]", box).hidden = !plan;
        $("[data-ios-shortcut]", box).open = !plan; // signing in is the short way
        $("[data-ios-install]", box).classList.toggle("primary", !plan);
        var name = nat.KEY_LINKS[id].label;
        $("[data-ios-install]",box).textContent = "Install " + name + " shortcut";
        $("[data-ios-guide]", box).innerHTML =
          '<p><b>Neurogenesis ' + esc(name) + '</b> · No API key needed</p>' +
          (id === "gemini"
            ? '<p>The shortcut copies your prompt and opens Gemini. Paste it, copy the answer, switch back to Shortcuts and paste the answer there.</p>'
            : '<p>Install and sign in to the ' + esc(name) + ' app first. The shortcut sends your question and relevant card text to that app and returns its answer.</p>') +
          '<p>Tap Install, choose Shortcuts and confirm <b>Add Shortcut</b>. Keep the original name, then return here and tap <b>Test &amp; connect</b>.</p>' +
          '<p class="dim small">Don’t see Shortcuts? <button type="button" class="osr-btn" data-ios-save>Save to Files</button> and tap the saved file in Files.</p>' +
          (id === "gemini" ? '<button type="button" class="osr-btn" data-ios-manual>Use Gemini without Shortcuts</button>' : '');
        function install(save) {
          feedback.textContent = "";
          nat.installShortcut(id, save).catch(function (e) { feedback.textContent = e.message; });
        }
        $("[data-ios-install]", box).onclick = function () { install(false); };
        $("[data-ios-save]", box).onclick = function () { install(true); };
        var manual = $("[data-ios-manual]", box);
        if (manual) manual.onclick = function () { enable("paste"); };
      }
      guide(ai.PROVIDERS.some(function (p) { return p.id === provider; }) ? provider : "chatgpt");
      $("[data-ios-dismiss]", box).onclick = function () { finish(false); };
      $("[data-ios-plan-go]", box).onclick = async function () {
        var planNote = $("[data-ios-plan-feedback]", box);
        var buttons = box.querySelectorAll("button:not([data-ios-dismiss])");
        buttons.forEach(function (b) { b.disabled = true; });
        planNote.textContent = "Waiting for ChatGPT sign-in\u2026";
        try {
          var signedIn = await nat.planConnect();
          if (signedIn.cancelled) throw new Error("Sign-in closed. Nothing has changed.");
          planNote.textContent = "Checking your plan\u2026";
          var list;
          try {
            list = await nat.planModels();
            if (!list.length) throw new Error("ChatGPT didn\u2019t list any models for this plan.");
          } catch (e) {
            await nat.planDisconnect().catch(function () {}); // don't keep a sign-in that can't be used
            throw e;
          }
          if (closed) return;
          st.aiPlanModels = list.slice(0, 40);
          var first = !st.aiPlanWelcomed;
          st.aiPlanWelcomed = true;
          enable("plan");
          if (first) planWelcome();
        } catch (e) {
          planNote.textContent = e.message || "Couldn\u2019t sign in to ChatGPT. Try again.";
          buttons.forEach(function (b) { b.disabled = false; });
        }
      };
      $("[data-ios-api]", box).onclick = function () {
        if (closed) return;
        closed = true;
        abort.abort();
        if (unbind) unbind();
        closeModal();
        tabs.aiSetupDialog({keysOnly:true, precheck:provider, fromTutor:opts.fromTutor}).then(resolve);
      };
      $("[data-ios-library]", box).onclick = function () {
        nat.openShortcuts().catch(function (e) { feedback.textContent = e.message; });
      };
      $("[data-ios-test]", box).onclick = async function () {
        var buttons = box.querySelectorAll("button:not([data-ios-dismiss])");
        buttons.forEach(function (b) { b.disabled = true; });
        feedback.textContent = "Waiting for a text reply from Shortcuts…";
        try {
          var reply = await nat.runShortcut(provider, "Reply with only the word READY.", abort.signal);
          if (!/^ready[.!]?$/i.test(reply.text.trim())) throw new Error("Expected READY. Check that the shortcut returns only the model’s answer.");
          enable("shortcut");
        } catch (e) {
          feedback.textContent = e.message || "The shortcut didn’t return text.";
          buttons.forEach(function (b) { b.disabled = false; });
        }
      };
    });
  }

  // The first time the tutor needs an AI in a browser and no helper app answers:
  // each way in, in plain words, one press each.
  function chooseWay(ai, st, col) {
    // a phone or tablet runs out of memory with a model this size
    var gpu = !!(host.navigator && host.navigator.gpu) && !(host.matchMedia && host.matchMedia("(pointer: coarse)").matches);
    var agent = (host.navigator && host.navigator.userAgent) || "", touch = (host.navigator && host.navigator.maxTouchPoints) > 1;
    var download = /Windows NT/.test(agent) ? ["Windows", "Socrates-Windows.zip", "Unzip it all and open Socrates.exe. If Windows shows a blue warning, choose More info, then Run anyway."]
      : /Macintosh/.test(agent) && !touch ? ["Mac", "Socrates-Mac.zip", "Unzip it, move Socrates to Applications and open it. The first time, macOS blocks it: go to System Settings \u203A Privacy & Security and choose Open Anyway."] : [];
    var ways = [
      ["app", "Use my Claude, Gemini or ChatGPT account", download[1] ? "Download the free " + download[0] + " app. It signs you in, with no key to copy." : "Get the free Mac or Windows app on a computer. It signs you in, with no key to copy."],
      gpu && ["browser", "Run a small AI in this browser", "No account. It downloads about 1 GB once, then works offline. Less sharp than the big ones."],
      ["paste", "Copy and paste", "Works on any phone or computer: paste the tutor's question into any AI chat and bring the reply back."],
      ["none", "Start without AI", "The tutor asks the question, checks your answer for the key points and gives hints."]
    ].filter(Boolean);
    return new Promise(function (resolve) {
      var cleanup = null;
      function finish(val) { if (cleanup) cleanup(); cleanup = null; closeModal(); resolve(val); }
      var box = modal('<h2>Choose how the tutor thinks</h2><p class="dim small">You can change this later in Settings.</p><div class="osr-ways">' +
        ways.map(function (w) { return '<button type="button" class="osr-way" data-way="' + w[0] + '"><b>' + esc(w[1]) + '</b><span>' + esc(w[2]) + '</span></button>'; }).join("") +
        '</div><p class="small" role="status" data-way-note></p><div class="osr-actions"><button type="button" class="osr-link" data-way="more">I already have the app or the bridge</button><button type="button" class="osr-btn" data-way="cancel">Cancel</button></div>');
      cleanup = bindModalDismiss(box, function () { finish(false); });
      [].slice.call(box.querySelectorAll("[data-way]")).forEach(function (b) {
        b.onclick = function () {
          var way = b.getAttribute("data-way");
          if (way === "cancel") return finish(false);
          if (way === "app") {
            host.open("https://github.com/ej-romanus/anki-ai-tutor/releases/latest" + (download[1] ? "/download/" + download[1] : ""), "_blank", "noopener");
            $("[data-way-note]", box).textContent = (download[2] || "On your computer, download Socrates-Mac.zip or Socrates-Windows.zip.") + " Cards you added here stay in this browser: move them with Settings \u203A Data & Backup.";
            return;
          }
          if (way === "more") { if (cleanup) cleanup(); cleanup = null; closeModal(); tabs.aiSetupDialog({ fromTutor: true, manage: true }).then(resolve); return; }
          if (way === "browser") {
            try { host.localStorage.setItem("osr.localModel", JSON.stringify({ server: "webgpu", model: ai.browserModel, timeout: 120 })); }
            catch (e) { tabs.toast("This browser can't save that choice.", "error"); return; }
          } else if (way === "paste") { st.tutorOffline = false; st.aiSetupDone = true; st.aiPhoneHandoffOnly = true; st.aiEnabledProviders = []; }
          else st.tutorOffline = true;
          col.touch(); save(); finish(true);
        };
      });
    });
  }

  tabs.aiSetupDialog = function (opts) {
    opts = opts || {};
    var ai = host.OSRAI;
    var col = app.col;
    var st = app.settings();

    if (nat && !opts.keysOnly) return chooseIOSProvider(ai, st, col, opts);
    if (opts.fromTutor && !nat && !opts.manage && !ai.desktopSetup(st)) {
      return ai.checkBridgeHealth(st.aiBridgeUrl || ai.defaultBridgeUrl()).then(function (h) {
        if (h.offlineFile) return chooseWay(ai, st, col); // opened as a file: nothing was asked
        // a helper app is running: offer what it found, ready to accept
        var found = ai.PROVIDERS.filter(function (p) { return h.providers && h.providers[p.id]; })[0];
        return tabs.aiSetupDialog({ fromTutor: true, manage: true, precheck: found && found.id });
      }, function (e) {
        return e && e.code === "pairing_required" ? tabs.aiSetupDialog({ fromTutor: true, manage: true }) : chooseWay(ai, st, col);
      });
    }
    return new Promise(function (resolve) {
      var settled = false;
      var cleanupDismiss = null;
      var finish = function (val) {
        if (settled) return;
        settled = true;
        if (cleanupDismiss) cleanupDismiss();
        closeModal();
        resolve(val);
      };

      if (ai.desktopSetup(st) && !opts.manage) {
        var chooser = modal('<h2>Connect AI</h2>' + connectButtons(ai) +
          '<div class="osr-actions">' + (opts.fromTutor ? '<button type="button" class="osr-btn" data-x="noAI">Start without AI</button>' : '') +
          '<button type="button" class="osr-btn" data-cancel>Cancel</button></div>');
        cleanupDismiss = bindModalDismiss(chooser, function () { finish(false); });
        if (opts.fromTutor) $('[data-x="noAI"]', chooser).onclick = function () { withoutAI(st, col); finish(true); };
        $("[data-cancel]", chooser).onclick = function () { finish(false); };
        wireConnections(chooser, ai, st, col, function (id) {
          ai.refreshCatalog(id, st).catch(function () {});
          finish(true);
        });
        return;
      }
      var currentEnabled = ai.getEnabledProviders(st);
      var selected = {};
      currentEnabled.forEach(function (p) { selected[p] = true; });
      if (opts.precheck) selected[opts.precheck] = true;
      var bridgeHealth = null;

      var html =
        '<h2>' + (opts.fromTutor ? 'Set up Socratic Tutor AI' : 'Set up AI Providers') + '</h2>' +
        '<p class="dim small" style="margin:0 0 12px;">' +
          (opts.fromTutor
            ? 'Choose which AI provider(s) you want to use for tutoring. No AI yet? Start without it: the tutor asks the question, checks your answer and gives hints. You can add an AI later in Settings.'
            : 'Choose only the AI providers you want to use. Any provider you leave unchecked will be greyed out in Settings.') +
        '</p>' +
        '<div data-x="provList" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;"></div>' +
        (nat
          ? '<div style="border:1px solid rgba(127,127,127,.25);border-radius:10px;padding:10px 12px;margin-bottom:10px;">' +
              '<div style="font-weight:600;font-size:13px;margin-bottom:4px;">Your API keys</div>' +
              '<p class="dim small" style="margin:0 0 4px;">This app calls the AI directly with your own key, kept in this device\u2019s Keychain. Each provider bills its API by use.</p>' +
              '<div data-x="bridgeStat" class="small"></div>' +
            '</div>'
          : '') +
        (nat ? '' : '<div style="border:1px solid rgba(127,127,127,.25);border-radius:10px;padding:10px 12px;margin-bottom:10px;">' +
          '<div style="font-weight:600;font-size:13px;margin-bottom:4px;">Helper for your computer (Mac &amp; Windows, no API key)</div>' +
          '<p class="dim small" style="margin:0 0 8px;">Neurogenesis Bridge lets this page use the Claude, Gemini or ChatGPT account signed in on your computer. The Mac and Windows apps have it built in.</p>' +
          '<div data-x="bridgeStat" class="small" style="margin-bottom:8px;">Looking for the helper\u2026</div>' +
          '<div class="osr-actions left" style="gap:6px;flex-wrap:wrap;">' +
            '<button type="button" class="osr-btn" data-x="dlBridge">Download Neurogenesis Bridge (.zip)</button>' +
            '<button type="button" class="osr-btn" data-x="recheck">Check connection</button>' +
          '</div>' +
        '</div>') +
        '<div class="dim small" style="margin-bottom:10px;">' +
          '<a href="#" data-x="phoneOnly" style="color:inherit;">No computer? Use Copy &amp; Paste instead</a>' +
        '</div>' +
        '<div class="osr-actions" style="flex-wrap:wrap;gap:6px;">' +
          '<button type="button" class="osr-btn" data-x="cancel">Cancel</button>' +
          (opts.fromTutor ? '<button type="button" class="osr-btn" data-x="noAI">Start without AI</button>' : '') +
          '<button type="button" class="osr-btn primary" data-x="save">' + (opts.fromTutor ? 'Enable &amp; start tutor' : 'Save AI setup') + '</button>' +
        '</div>';

      var box = modal(html, { wide: true });
      cleanupDismiss = bindModalDismiss(box, function () { finish(false); });
      var listEl = $('[data-x="provList"]', box);
      var statEl = $('[data-x="bridgeStat"]', box);

      // a key box only for the providers that are ticked
      function showKeyRows() {
        [].slice.call(box.querySelectorAll("[data-key-row]")).forEach(function (row) { row.style.display = selected[row.getAttribute("data-key-row")] ? "flex" : "none"; });
      }

      function renderProviders() {
        listEl.innerHTML = ai.PROVIDERS.map(function (p) {
          var detected = bridgeHealth && bridgeHealth.providers && bridgeHealth.providers[p.id];
          var badge = bridgeHealth
            ? (detected
                ? '<span style="color:var(--rf-g3, #237a4b);font-size:11.5px;font-weight:600;margin-left:6px;">\u25CF ' + (nat ? "Key saved" : "Ready") + '</span>'
                : '<span class="dim" style="font-size:11.5px;margin-left:6px;">' + (nat ? "Needs an API key" : "Not found on your computer") + '</span>')
            : "";
          return '<label style="display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border:1px solid rgba(127,127,127,.25);border-radius:10px;cursor:pointer;font-size:14px;line-height:20px;">' +
            '<input type="checkbox" data-pcheck="' + esc(p.id) + '"' + (selected[p.id] ? " checked" : "") + ' style="flex:none;width:16px;height:16px;margin:2px 0 0;accent-color:var(--rf-accent);">' +
            '<span style="flex:1;min-width:0;"><b style="font-size:14.5px;font-weight:600;">' + esc(p.label) + '</b>' + badge + (nat ? '' : '<div class="dim small">' + esc(p.cliHint) + '</div>') + '</span>' +
          '</label>';
        }).join("");

        [].slice.call(listEl.querySelectorAll("[data-pcheck]")).forEach(function (cb) {
          cb.onchange = function () {
            selected[cb.getAttribute("data-pcheck")] = cb.checked;
            showKeyRows();
          };
        });
        showKeyRows();
      }

      function checkBridge(again) {
        if (nat) {
          ai.checkBridgeHealth().then(function (h) {
            bridgeHealth = h;
            statEl.innerHTML = nativeKeyRows(h);
            wireKeyClears(statEl, checkBridge);
            renderProviders();
          });
          return;
        }
        statEl.textContent = "Looking for the helper\u2026";
        // a page opened as a file is only answered when it asks outright
        ai.checkBridgeHealth(st.aiBridgeUrl || ai.defaultBridgeUrl(), { refresh: again === true || host.location.protocol === "file:" }).then(
          function (h) {
            bridgeHealth = h;
            var ready = ai.PROVIDERS.filter(function (p) { return h.providers && h.providers[p.id]; }).map(function (p) { return p.label; });
            statEl.innerHTML = '<span style="color:var(--rf-g3, #237a4b);font-weight:600;">\u25CF Connected</span> \xB7 ' +
              esc(ready.length ? ready.join(", ") + " ready" : "the helper is running, but no AI is signed in on that computer yet") +
              (h.lanUrl ? '<div class="dim small">iPhone Wi-Fi URL: <code>' + esc(h.lanUrl) + '</code></div>' : '');
            renderProviders();
          },
          function (err) {
            bridgeHealth = null;
            if (err && err.code === "pairing_required") {
              statEl.innerHTML = '<span style="opacity:.8;">Bridge found, not paired.</span> Enter the pairing code shown in the bridge\u2019s window. ' +
                '<button type="button" class="osr-btn" data-x="pairNow">Pair this device</button>';
              var pairBtn = $('[data-x="pairNow"]', statEl);
              if (pairBtn) {
                pairBtn.onclick = function () {
                  var code = window.prompt("Pairing code from the bridge's window (like ABCD-EFGH):");
                  if (!code) return;
                  ai.pairBridge(st.aiBridgeUrl || ai.defaultBridgeUrl(), code).then(checkBridge, function (e) {
                    statEl.textContent = (e && e.message) || "Pairing failed.";
                  });
                };
              }
              renderProviders();
              return;
            }
            statEl.innerHTML = '<span style="opacity:.8;">Not running yet.</span> Download <b>Socratic-Bridge.zip</b>, unzip it, and double-click <b>Start Socratic Review.command</b> (Mac) or <b>Start Socratic Review.bat</b> (Windows).';
            renderProviders();
          }
        );
      }

      renderProviders();
      checkBridge();

      if (!nat) {
        $('[data-x="dlBridge"]', box).onclick = downloadSocraticBridge;
        $('[data-x="recheck"]', box).onclick = function () { checkBridge(true); };
      }
      $('[data-x="cancel"]', box).onclick = function () { finish(false); };

      var noAI = $('[data-x="noAI"]', box);
      if (noAI) {
        noAI.onclick = function () {
          withoutAI(st, col);
          finish(true);
        };
      }

      $('[data-x="phoneOnly"]', box).onclick = function (ev) {
        ev.preventDefault();
        st.tutorOffline = false;
        st.aiSetupDone = true;
        st.aiPhoneHandoffOnly = true;
        st.aiEnabledProviders = [];
        col.touch();
        save();
        tabs.toast("Copy & Paste phone mode enabled.");
        finish(true);
      };

      $('[data-x="save"]', box).onclick = async function () {
        var btn = this;
        var chosen = function () { return ai.PROVIDERS.map(function (p) { return p.id; }).filter(function (id) { return !!selected[id]; }); };
        var names = function (ids) { return ids.map(function (id) { return ai.PROVIDERS.find(function (p) { return p.id === id; }).label; }).join(", "); };
        if (nat) {
          btn.disabled = true;
          try {
            await saveNativeKeys(box, st, selected);
            bridgeHealth = await ai.checkBridgeHealth();
          } catch (e) {
            tabs.toast((e && e.message) || "Couldn't save the key.", "error");
            return;
          } finally { btn.disabled = false; }
        }
        chosen = chosen();
        if (!chosen.length) {
          tabs.toast("Tick at least one AI provider (Claude, Gemini, or ChatGPT).", "error");
          return;
        }
        // Don't say an AI is on when nothing could answer. Settings can still save one for a
        // computer that is off now, since the address is changed there.
        var missing = chosen.filter(function (id) { return !(nat && st.aiIOSRoutes?.[id]) && !bridgeHealth?.providers?.[id]; });
        if (missing.length && nat) {
          tabs.toast("Paste an API key for " + names(missing) + ", or untick it.", "error");
          return;
        }
        if (missing.length && opts.fromTutor) {
          tabs.toast(bridgeHealth ? names(missing) + " isn\u2019t signed in on your computer yet. Sign in there and press Check connection, or start without AI."
            : "Nothing is connected yet. Open the helper on your computer and press Check connection, or start without AI.", "error");
          return;
        }
        st.tutorOffline = false;
        st.aiSetupDone = true;
        st.aiPhoneHandoffOnly = false;
        if (nat && opts.keysOnly && st.aiIOSRoutes && bridgeHealth?.providers?.[opts.precheck] && selected[opts.precheck]) {
          delete st.aiIOSRoutes[opts.precheck];
          st.aiProvider = opts.precheck;
          st.aiModelId = ai.getProviderModels(st.aiProvider, st)[0].id;
        }
        st.aiEnabledProviders = chosen;
        if (chosen.indexOf(st.aiProvider) < 0) {
          st.aiProvider = chosen[0];
          st.aiModelId = ai.getProviderModels(st.aiProvider, st)[0].id;
        }
        col.touch();
        save();
        tabs.toast("AI enabled: " + chosen.map(function (id) {
          var pm = ai.PROVIDERS.find(function (x) { return x.id === id; });
          return pm ? pm.label : id;
        }).join(", ") + ".");
        finish(true);
      };
    });
  };

  // ---- Clean Settings -> AI panel: first-time setup prompt, greyed-out unconfigured providers, Bridge download ----
  function enhanceSettingsAIPanel() {
    var ai = host.OSRAI;
    if (!ai) return;
    var modelsBox = $('main.osr-tab .osr-models');
    if (!modelsBox) return;
    var section = modelsBox.closest("section.osr-card-panel");
    if (!section || section.dataset.osrAiEnhanced) return;
    section.dataset.osrAiEnhanced = "1";

    var col = app.col;
    var st = app.settings();

    var h3 = $("h3", section);
    if (h3) h3.textContent = "AI Model";

    modelsBox.style.display = "none";
    var oldIntro = modelsBox.previousElementSibling;
    if (oldIntro && oldIntro.tagName === "P") oldIntro.style.display = "none";
    var oldEffort = $('[data-x="effortf"]', section);
    if (oldEffort) oldEffort.style.display = "none";

    var wrap = doc.createElement("div");
    wrap.className = "osr-ai-clean";
    wrap.style.margin = "8px 0 12px";

    // Add "Auto-rate cards in Tutor" toggle right below "Open the tutor on every card"
    var tutorAutoInput = $('[data-x="tutorAuto"]', section);
    var tutorAutoLabel = tutorAutoInput && tutorAutoInput.closest("label.osr-check");
    if (tutorAutoLabel && !$('[data-x="tutorAutoRate"]', section)) {
      var autoRateLbl = doc.createElement("label");
      autoRateLbl.className = "osr-check";
      autoRateLbl.innerHTML =
        '<input type="checkbox" data-x="tutorAutoRate"' + (st.tutorAutoRate ? " checked" : "") + '> ' +
        'Auto-rate cards in Tutor (AI picks Again / Hard / Good / Easy and moves straight to the next question)';
      tutorAutoLabel.insertAdjacentElement("afterend", autoRateLbl);
      var autoRateCb = $('[data-x="tutorAutoRate"]', autoRateLbl);
      if (autoRateCb) {
        autoRateCb.onchange = function () {
          st.tutorAutoRate = !!autoRateCb.checked;
          col.touch();
          save();
        };
      }
    }

    var bridgeHealthCache = null;
    var bridgeNeedsPairing = false;
    var draftSel = {};

    var generation = 0;
    function connected(id) {
      var providers = Object.assign({}, bridgeHealthCache && bridgeHealthCache.providers);
      providers[id] = true;
      bridgeHealthCache = {providers:providers};
      renderUI();
      probeHealth();
    }

    async function refreshModels(id) {
      if (!ai.desktopSetup(st) || id === "claude") return;
      var note = $("[data-catalog]", wrap);
      if (!note) return;
      note.textContent = "Checking available models…";
      try {
        await ai.refreshCatalog(id, st);
        if (note.isConnected && st.aiProvider === id && !wrap.querySelector("[data-prov]:disabled")) {
          var current = ai.getProviderModels(id, st);
          if (!current.some(function (m) { return m.id === st.aiModelId; })) {
            st.aiModelId = current[0].id;
            col.touch();
            save();
          }
          renderUI();
        }
      } catch (_) {
        note.textContent = "Couldn’t refresh models. Showing saved choices.";
      }
    }

    function updateHealthBadgesInPlace() {
      if (!wrap.isConnected) return;
      var enabled = ai.getEnabledProviders(st);
      var statusEl = $('[data-x="aiStatus"]', wrap);
      if (statusEl && !(nat && st.aiIOSRoutes?.[st.aiProvider])) {
        if (bridgeHealthCache) {
          var readyNames = enabled.filter(function (id) { return bridgeHealthCache.providers && bridgeHealthCache.providers[id]; }).map(function (id) {
            var pm = ai.PROVIDERS.find(function (x) { return x.id === id; });
            return pm ? pm.label : id;
          });
          statusEl.textContent = nat
            ? (readyNames.length ? "Using your own API key on this device \xB7 " + readyNames.join(", ") + " ready" : "No API key saved for the providers you picked. Tap Edit AI setup to add one.")
            : "Connected to your computer, no API key needed" + (readyNames.length ? " \xB7 " + readyNames.join(", ") + " ready" : "");
        } else if (!st.aiPhoneHandoffOnly) {
          statusEl.textContent = bridgeNeedsPairing
            ? "Neurogenesis Bridge found but this device isn't paired. Press Test and enter the pairing code shown in the bridge's window."
            : "Neurogenesis Bridge not detected on " + (st.aiBridgeUrl || ai.defaultBridgeUrl()) + ".";
        }
      }
      var setupNote = $('[data-x="setupBridgeNote"]', wrap);
      if (setupNote) {
        setupNote.textContent = nat
          ? "Uses your own API key for each provider, kept in this device\u2019s Keychain. Tap Enable, then paste your keys."
          : bridgeHealthCache
          ? "Connected to your computer. No API key needed."
          : "No API key needed: download the helper above on your Mac or Windows computer, then open Start Socratic Review.";
      }
      [].slice.call(wrap.querySelectorAll("[data-ready-dot]")).forEach(function (dot) {
        var pid = dot.getAttribute("data-ready-dot");
        dot.style.display = ((nat && st.aiIOSRoutes?.[pid]) || bridgeHealthCache?.providers?.[pid]) ? "inline-block" : "none";
      });
    }

    function renderUI() {
      var local = app.localModel && app.localModel();
      if (local) {
        wrap.innerHTML = '<p class="dim">Using ' + esc(local.model) + ' locally. Change the server below to switch providers.</p>';
        return;
      }
      var isSetup = ai.isAISetup(st);
      var enabled = ai.getEnabledProviders(st);
      var sel = ai.getSelection(st);
      var models = ai.getProviderModels(sel.provider, st);
      var provMeta = ai.PROVIDERS.find(function (p) { return p.id === sel.provider; }) || ai.PROVIDERS[0];

      // First-time setup card shown when AI hasn't been configured yet!
      var desktop = ai.desktopSetup(st);
      if (nat && (!isSetup || !enabled.length)) {
        wrap.innerHTML = connectButtons(ai);
        $("[data-connect-status]", wrap).textContent = "ChatGPT: sign in with your Plus or Pro account. Claude: use an Apple Shortcut or an API key. Gemini: the same, or copy and paste.";
        wrap.querySelectorAll("[data-prov]").forEach(function (btn) {
          btn.onclick = function () { tabs.aiSetupDialog({precheck:btn.dataset.prov}).then(function (ok) { if (ok) { renderUI(); probeHealth(); } }); };
        });
        return;
      }
      if (desktop && (!isSetup || !enabled.length)) {
        wrap.innerHTML = connectButtons(ai);
        wireConnections(wrap, ai, st, col, connected);
        return;
      }
      if (!isSetup) {
        wrap.innerHTML =
          '<div style="border:1px solid color-mix(in srgb,var(--rf-accent, #0077c8) 42%, transparent);background:color-mix(in srgb,var(--rf-accent, #0077c8) 7%, transparent);border-radius:12px;padding:14px 16px;margin-bottom:12px;">' +
            '<div style="font-weight:700;font-size:15px;margin-bottom:4px;">Set up AI tutoring &amp; card making</div>' +
            '<p class="dim small" style="margin:0 0 10px;">Choose which AI providers you want to enable (Claude, Gemini, and/or ChatGPT). Any provider you don\u2019t set up stays greyed out.</p>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">' +
              ai.PROVIDERS.map(function (p) {
                var detected = bridgeHealthCache && bridgeHealthCache.providers && bridgeHealthCache.providers[p.id];
                return '<label style="display:inline-flex;align-items:center;gap:6px;padding:7px 11px;border:1px solid var(--rf-line-2, rgba(127,127,127,.3));border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;">' +
                  '<input type="checkbox" data-setup-p="' + esc(p.id) + '"' + (draftSel[p.id] ? " checked" : "") + '>' +
                  esc(p.label) +
                  '<span data-ready-dot="' + esc(p.id) + '" style="display:' + (detected ? "inline-block" : "none") + ';color:var(--rf-g3, #237a4b);font-size:10px;">\u25CF</span>' +
                '</label>';
              }).join("") +
            '</div>' +
            '<div class="osr-actions left" style="gap:8px;flex-wrap:wrap;margin-bottom:8px;">' +
              '<button type="button" class="osr-btn primary" data-x="finishSetup">Enable selected AI</button>' +
              (nat ? '' : '<button type="button" class="osr-btn" data-x="dlBridge">Download Neurogenesis Bridge (.zip)</button>') +
            '</div>' +
            '<div data-x="setupBridgeNote" class="dim small">' +
              (bridgeHealthCache
                ? 'Connected to your computer. No API key needed.'
                : 'No API key needed: download the helper above on your Mac or Windows computer, then open Start Socratic Review.') +
            '</div>' +
          '</div>' +
          '<div class="osr-ai-prov-row" style="display:flex;gap:6px;flex-wrap:wrap;pointer-events:none;" aria-disabled="true">' +
            ai.PROVIDERS.map(function (p) {
              return '<button type="button" class="osr-btn" style="flex:1 1 140px;white-space:normal;line-height:1.3;padding-block:6px;" disabled>' + esc(p.label) + ' <span class="dim small">(Not set up)</span></button>';
            }).join("") +
          '</div>';

        [].slice.call(wrap.querySelectorAll("[data-setup-p]")).forEach(function (cb) {
          cb.onchange = function () { draftSel[cb.getAttribute("data-setup-p")] = cb.checked; };
        });
        if (!nat) $('[data-x="dlBridge"]', wrap).onclick = downloadSocraticBridge;
        $('[data-x="finishSetup"]', wrap).onclick = function () {
          if (nat) {
            tabs.aiSetupDialog({ precheck: ai.PROVIDERS.map(function (p) { return p.id; }).filter(function (id) { return !!draftSel[id]; })[0] }).then(function (ok) { if (ok) { renderUI(); probeHealth(); } });
            return;
          }
          var chosen = ai.PROVIDERS.map(function (p) { return p.id; }).filter(function (id) { return !!draftSel[id]; });
          if (!chosen.length) {
            tabs.toast("Tick at least one AI provider (Claude, Gemini, or ChatGPT) first.", "error");
            return;
          }
          st.aiSetupDone = true;
          st.aiPhoneHandoffOnly = false;
          st.tutorOffline = false;
          st.aiEnabledProviders = chosen;
          st.aiProvider = chosen[0];
          st.aiModelId = ai.getProviderModels(st.aiProvider, st)[0].id;
          col.touch();
          save();
          tabs.toast("AI set up for " + chosen.map(function (id) {
            var pm = ai.PROVIDERS.find(function (x) { return x.id === id; });
            return pm ? pm.label : id;
          }).join(", ") + ".");
          renderUI();
        };
        return;
      }

      // Configured state: enabled providers are active, unconfigured ones are visibly greyed out!
      var tabHtml =
        '<div class="osr-ai-prov-row" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;" role="tablist" aria-label="AI Provider">' +
        ai.PROVIDERS.map(function (p) {
          var isEnabled = ai.isInClaudeHost() ? (p.id === "claude" || enabled.indexOf(p.id) >= 0) : enabled.indexOf(p.id) >= 0;
          var on = isEnabled && p.id === sel.provider;
          var detected = isEnabled && ((nat && st.aiIOSRoutes?.[p.id]) || bridgeHealthCache?.providers?.[p.id]);
          var readyDot = '<span data-ready-dot="' + esc(p.id) + '" style="display:' + (detected ? "inline-block" : "none") + ';width:6px;height:6px;border-radius:99px;background:var(--rf-g3, #237a4b);margin-right:6px;vertical-align:middle;"></span>';
          if (!isEnabled && !desktop) {
            return '<button type="button" role="tab" aria-selected="false" aria-disabled="true" data-prov-disabled="' + esc(p.id) + '" class="osr-btn" style="flex:1 1 88px;opacity:.38;filter:grayscale(1);" title="' + esc(p.label) + ' is not set up \u2014 click to set it up">' + esc(p.label) + '</button>';
          }
          return '<button type="button" role="tab" aria-selected="' + (on ? "true" : "false") + '" data-prov="' + esc(p.id) + '" class="osr-btn' + (on ? " primary" : "") + '" style="flex:1 1 88px;">' + readyDot + esc(p.label) + '</button>';
        }).join("") +
        '</div>';

      var cardsHtml = st.aiPhoneHandoffOnly && !enabled.length
        ? '<p class="dim small" style="margin:0 0 10px;">Using <b>Copy &amp; Paste phone mode</b> (no bridge needed). Click <b>Edit AI setup</b> below to enable Claude, Gemini, or ChatGPT via Neurogenesis Bridge.</p>'
        : '<div class="osr-models" role="radiogroup" aria-label="' + esc(provMeta.label) + ' models">' +
          models.map(function (m) {
            var on = m.id === sel.model.id;
            return '<label class="osr-model' + (on ? " on" : "") + '">' +
              '<input type="radio" name="osrAiModel" value="' + esc(m.id) + '"' + (on ? " checked" : "") + '>' +
              '<b>' + esc(m.label) + '</b>' +
              (m.sub ? '<span class="dim small">' + esc(m.sub) + '</span>' : '') +
              '</label>';
          }).join("") +
          '</div>';

      var iosRoute = nat && st.aiIOSRoutes && st.aiIOSRoutes[sel.provider];
      var effortHtml = iosRoute && iosRoute !== "plan" ? '<button type="button" class="osr-btn" data-x="aiTest">Test</button>' : st.aiPhoneHandoffOnly && !enabled.length
        ? ''
        : '<div class="osr-row" style="margin:10px 0 8px;align-items:flex-end;gap:10px;">' +
            '<label class="osr-field" style="flex:1;margin-bottom:0;"><span>' + esc(provMeta.effortLabel) + '</span>' +
              '<select data-x="aiEffort">' +
                sel.efforts.map(function (ef) {
                  return '<option value="' + esc(ef) + '"' + (sel.effort === ef ? " selected" : "") + '>' + esc(ai.EFFORT_LABELS[ef] || ef) + '</option>';
                }).join("") +
              '</select>' +
            '</label>' +
            '<button type="button" class="osr-btn" data-x="aiTest">Test</button>' +
          '</div>';

      var statusText = "";
      if (bridgeHealthCache) {
        var readyNames = enabled.filter(function (id) { return bridgeHealthCache.providers && bridgeHealthCache.providers[id]; }).map(function (id) {
          var pm = ai.PROVIDERS.find(function (x) { return x.id === id; });
          return pm ? pm.label : id;
        });
        statusText = nat
          ? (readyNames.length ? 'Using your own API key on this device \xB7 ' + readyNames.join(", ") + ' ready' : 'No API key saved for the providers you picked. Tap Edit AI setup to add one.')
          : 'Connected to your computer, no API key needed' + (readyNames.length ? ' \xB7 ' + readyNames.join(", ") + " ready" : "");
      } else if (!st.aiPhoneHandoffOnly) {
        statusText = 'Neurogenesis Bridge not detected on ' + (st.aiBridgeUrl || ai.defaultBridgeUrl()) + '.';
      }

      var footerHtml =
        '<div data-x="aiStatus" class="dim small" style="margin:4px 0 8px;">' + esc(statusText) + '</div>' +
        '<div class="osr-actions left" style="gap:6px;flex-wrap:wrap;margin:6px 0 8px;">' +
          '<button type="button" class="osr-btn" data-x="editSetup">' + (nat ? 'Change AI connection…' : 'Edit AI setup\u2026') + '</button>' +
          (nat ? '' : '<button type="button" class="osr-btn" data-x="dlBridge">Download Neurogenesis Bridge (.zip)</button>') +
        '</div>' +
        '<details style="margin-top:4px;">' +
          '<summary class="dim small" style="cursor:pointer;">' + (nat ? 'Custom models' : 'Phone / remote address &amp; custom models') + '</summary>' +
          '<div style="padding:10px 12px;margin-top:8px;border:1px solid rgba(127,127,127,.22);border-radius:10px;display:flex;flex-direction:column;gap:8px;">' +
            (nat ? '' : '<label class="osr-field"><span>Companion address (Mac / Windows / Tailscale)</span>' +
              '<input type="text" data-x="aiBridgeUrl" value="' + esc(st.aiBridgeUrl || ai.defaultBridgeUrl()) + '" placeholder="http://127.0.0.1:18765">' +
            '</label>') +
            (bridgeHealthCache && (bridgeHealthCache.lanUrl || bridgeHealthCache.tailscaleUrl)
              ? '<div class="dim small">' +
                  (bridgeHealthCache.lanUrl ? 'iPhone (same Wi-Fi): <code>' + esc(bridgeHealthCache.lanUrl) + '</code>' : '') +
                  (bridgeHealthCache.tailscaleUrl ? '<br>iPhone (anywhere via Tailscale): <code>' + esc(bridgeHealthCache.tailscaleUrl) + '</code>' : '') +
                '</div>'
              : '') +
            '<div style="border-top:1px solid rgba(127,127,127,.18);padding-top:8px;margin-top:2px;display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end;">' +
              '<label class="osr-field" style="flex:1;min-width:140px;"><span>Add custom ' + esc(provMeta.label) + ' model ID</span>' +
                '<input type="text" data-x="customModelId" placeholder="e.g. ' + (sel.provider === "chatgpt" ? "gpt-5.4-mini" : sel.provider === "gemini" ? "gemini-2.5-pro" : "claude-sonnet-5-5") + '">' +
              '</label>' +
              '<button type="button" class="osr-btn" data-x="addCustomModel" style="margin-bottom:2px;">Add</button>' +
            '</div>' +
            ((st.customModels || []).filter(function (cm) { return cm.provider === sel.provider; }).length
              ? '<div class="dim small">' +
                  (st.customModels || []).filter(function (cm) { return cm.provider === sel.provider; }).map(function (cm) {
                    return '<span style="display:inline-flex;align-items:center;gap:4px;margin-right:8px;">' + esc(cm.label) + ' <button type="button" data-del-cm="' + esc(cm.id) + '" aria-label="Remove ' + esc(cm.label) + '" style="border:0;background:none;color:inherit;cursor:pointer;display:inline-flex;">' + (win.OSRIcon ? win.OSRIcon("x") : "&times;") + '</button></span>';
                  }).join("") +
                '</div>'
              : '') +
          '</div>' +
        '</details>';

      var linkNote = desktop ? '<div data-connect-status role="status" class="dim small" style="margin-bottom:8px">Choose a provider to connect. A green dot means you’re signed in.</div>' : '';
      wrap.innerHTML = tabHtml + linkNote + cardsHtml + effortHtml + footerHtml;
      if (desktop) {
        var download = $('[data-x="dlBridge"]', wrap);
        if (download) download.remove();
        if (sel.provider !== "claude") {
          var refresh = doc.createElement("button");
          refresh.type = "button";
          refresh.className = "osr-btn";
          refresh.textContent = "Refresh models";
          refresh.onclick = function () { refreshModels(sel.provider); };
          var row = $('[data-x="editSetup"]', wrap).parentNode;
          row.appendChild(refresh);
          row.insertAdjacentHTML("afterend", '<div role="status" data-catalog class="dim small"></div>');
        }
      }

      // Wire active provider tabs
      [].slice.call(wrap.querySelectorAll("[data-prov]")).forEach(function (btn) {
        btn.onclick = function () {
          st.aiProvider = btn.getAttribute("data-prov");
          var list = ai.getProviderModels(st.aiProvider, st);
          st.aiModelId = list[0].id;
          col.touch();
          save();
          renderUI();
        };
      });

      if (nat) {
        var status = $('[data-x="aiStatus"]', wrap);
        status.textContent = iosRoute ? (iosRoute === "shortcut" ? "Connected via Apple Shortcuts" : iosRoute === "plan" ? "Using ChatGPT plan" : "Gemini · copy and paste") : "Direct API";
        if (iosRoute === "plan") {
          status.insertAdjacentHTML("beforeend", ' \xB7 ' + planLink("Manage usage"));
          var out = doc.createElement("button");
          out.type = "button";
          out.className = "osr-btn";
          out.textContent = "Sign out of ChatGPT";
          out.setAttribute("data-plan-out", "");
          out.onclick = async function () {
            out.disabled = true;
            try {
              var gone = await nat.planDisconnect();
              delete st.aiIOSRoutes.chatgpt;
              delete st.aiPlanModels;
              st.aiEnabledProviders = ai.getEnabledProviders(st).filter(function (id) { return id !== "chatgpt"; });
              if (st.aiEnabledProviders.length) st.aiProvider = st.aiEnabledProviders[0];
              else st.aiSetupDone = false;
              st.aiModelId = ai.getProviderModels(st.aiProvider, st)[0].id;
              col.touch();
              save();
              tabs.toast(gone.revoked ? "Signed out of ChatGPT." : "Signed out on this device. OpenAI couldn\u2019t be told, so also disconnect Neurogenesis in ChatGPT\u2019s settings.");
              renderUI();
              probeHealth();
            } catch (e) {
              out.disabled = false;
              tabs.toast((e && e.message) || "Couldn\u2019t sign out.", "error");
            }
          };
          $('[data-x="editSetup"]', wrap).parentNode.appendChild(out);
        }
      }
      if (desktop) wireConnections(wrap, ai, st, col, connected);

      // Clicking a greyed-out provider prompts to add/set it up
      [].slice.call(wrap.querySelectorAll("[data-prov-disabled]")).forEach(function (btn) {
        btn.onclick = function () {
          var pid = btn.getAttribute("data-prov-disabled");
          tabs.aiSetupDialog({ precheck: pid }).then(function (ok) {
            if (ok) { renderUI(); probeHealth(); }
          });
        };
      });

      // Wire Edit AI setup & Download Bridge
      var editBtn = $('[data-x="editSetup"]', wrap);
      if (editBtn) {
        editBtn.onclick = function () {
          tabs.aiSetupDialog({manage:true}).then(function (ok) {
            if (ok) { renderUI(); probeHealth(); }
          });
        };
      }
      var dlBtn = $('[data-x="dlBridge"]', wrap);
      if (dlBtn) dlBtn.onclick = downloadSocraticBridge;

      // Wire model radios
      [].slice.call(wrap.querySelectorAll('input[name="osrAiModel"]')).forEach(function (inp) {
        inp.onchange = function () {
          st.aiProvider = sel.provider;
          st.aiModelId = inp.value;
          col.touch();
          save();
          renderUI();
        };
      });

      // Wire effort selector
      var effSel = $('[data-x="aiEffort"]', wrap);
      if (effSel) {
        effSel.onchange = function () {
          st.effort = effSel.value;
          col.touch();
          save();
        };
      }

      // Wire bridge URL
      var urlInp = $('[data-x="aiBridgeUrl"]', wrap);
      if (urlInp) {
        urlInp.onchange = function () {
          st.aiBridgeUrl = urlInp.value.trim() || ai.defaultBridgeUrl();
          bridgeHealthCache = null;
          renderUI();
          col.touch();
          save();
          probeHealth();
        };
      }

      // Wire Test button
      var testBtn = $('[data-x="aiTest"]', wrap);
      var statusEl = $('[data-x="aiStatus"]', wrap);
      if (testBtn) {
        testBtn.onclick = function () {
          var cur = ai.getSelection(st);
          testBtn.disabled = true;
          statusEl.textContent = "Testing " + cur.model.label + (iosRoute ? "…" : " (" + (ai.EFFORT_LABELS[cur.effort] || cur.effort) + " effort)…");
          app.ask('Reply with JSON only: {"message": "Ready (' + cur.model.label + ', ' + cur.effort + ')", "done": false, "grade": null, "missed": null, "summary": null}', "quick").then(
            function (res) {
              if (!wrap.isConnected) return;
              testBtn.disabled = false;
              statusEl.textContent = (app.lastModel || cur.model.label) + ": " + String((res && res.message) || "OK");
              tabs.toast(cur.model.label + " is ready!");
            },
            function (err) {
              if (!wrap.isConnected) return;
              testBtn.disabled = false;
              statusEl.textContent = "Failed: " + ((err && err.message) || err);
              tabs.toast((err && err.message) || "Test failed.", "error");
            }
          );
        };
      }

      // Wire Add custom model
      var addBtn = $('[data-x="addCustomModel"]', wrap);
      if (addBtn) {
        addBtn.onclick = function () {
          var mid = $('[data-x="customModelId"]', wrap).value.trim();
          if (!mid) return;
          st.customModels = (st.customModels || []).filter(function (x) { return !(x.provider === sel.provider && x.id === mid); });
          st.customModels.push({ id: mid, provider: sel.provider, label: mid, sub: "Custom", efforts: ["low", "medium", "high"] });
          st.aiProvider = sel.provider;
          st.aiModelId = mid;
          col.touch();
          save();
          renderUI();
        };
      }

      // Wire Delete custom model
      [].slice.call(wrap.querySelectorAll("[data-del-cm]")).forEach(function (btn) {
        btn.onclick = function () {
          var delId = btn.getAttribute("data-del-cm");
          st.customModels = (st.customModels || []).filter(function (x) { return !(x.provider === sel.provider && x.id === delId); });
          if (st.aiModelId === delId) st.aiModelId = ai.getProviderModels(sel.provider, st)[0].id;
          col.touch();
          save();
          renderUI();
        };
      });
    }

    function probeHealth() {
      var ticket = ++generation;
      var desktop = ai.desktopSetup(st);
      ai.checkBridgeHealth(st.aiBridgeUrl || ai.defaultBridgeUrl(), {refresh:!!desktop}).then(
        function (h) {
          if (ticket !== generation) return;
          if (desktop) {
            var accounts = h.accounts || {};
            h.providers = { gemini: !!accounts.antigravity?.signedIn,
              claude: !!accounts.claude?.signedIn, chatgpt: !!accounts.chatgpt?.signedIn };
            if (h.providers[st.aiProvider]) refreshModels(st.aiProvider);
          }
          bridgeHealthCache = h;
          bridgeNeedsPairing = false;
          updateHealthBadgesInPlace();
        },
        function (err) { if (ticket !== generation) return; bridgeHealthCache = null; bridgeNeedsPairing = !!(err && err.code === "pairing_required"); updateHealthBadgesInPlace(); }
      );
    }

    renderUI();
    modelsBox.parentNode.insertBefore(wrap, modelsBox.nextSibling);
    probeHealth();
  }

  // ---- Enhance Settings with Mac App Auto-Updates (when running inside Socrates.app with built-in bridge) ----
  function enhanceSettingsUpdatePanel() {
    var main = $("main.osr-tab");
    if (!main || main.querySelector("[data-osr-updates]")) return;
    var ai = host.OSRAI;
    var st = app.settings ? app.settings() : {};
    var bridgeBase = (ai && (st.aiBridgeUrl || ai.defaultBridgeUrl())) || location.origin;
    var tok = "";
    try { tok = localStorage.getItem("osr.bridgeToken:" + new URL(bridgeBase, location.href).origin) || ""; } catch (e) {}
    if (!tok) return;

    function api(path, method, body) {
      var headers = { "X-OSR-Token": tok };
      if (method === "POST") headers["Content-Type"] = "application/json";
      return fetch(bridgeBase.replace(/\/+$/, "") + path, {
        method: method || "GET",
        headers: headers,
        body: method === "POST" ? JSON.stringify(body || {}) : undefined,
      }).then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); });
    }

    api("/api/app/update", "GET").then(function (res) {
      if (res.status !== 200 || !res.data || !res.data.ok || !main.isConnected || main.querySelector("[data-osr-updates]")) return;
      var sec = doc.createElement("section");
      sec.className = "osr-card-panel";
      sec.setAttribute("data-osr-updates", "1");

      function draw(d) {
        var ver = "v" + (d.currentVersion || "2.0") + (d.currentCommit ? " (" + d.currentCommit + ")" : "");
        var lastStr = d.lastChecked ? "Last checked " + new Date(d.lastChecked).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + "." : "Not checked yet.";
        var statusLine = d.installing
          ? "<b>" + esc(d.progress || "Installing update…") + "</b>"
          : d.available && d.latest
            ? '<b style="color:var(--rf-g3,#237a4b);">Update available: ' + esc(d.latest.title || d.latest.tag) + "</b>" +
              (d.latest.assetSize ? ' <span class="dim small">(' + (d.latest.assetSize / 1048576).toFixed(1) + " MB)</span>" : "")
            : d.error
              ? '<span style="color:var(--rf-danger,#c0392b);">' + esc(d.error) + "</span>"
              : '<span class="dim">Up to date (' + esc(ver) + "). " + esc(lastStr) + "</span>";
        sec.innerHTML =
          '<h3>App updates</h3>' +
          '<p class="small" data-x="ustatus">' + statusLine + "</p>" +
          '<label class="osr-check"><input type="checkbox" data-x="uauto"' + (d.autoCheck !== false ? " checked" : "") + "> Automatically check for updates on launch</label>" +
          '<div class="osr-actions left">' +
            '<button type="button" class="osr-btn' + (d.available ? "" : " primary") + '" data-x="ucheck"' + (d.checking || d.installing ? " disabled" : "") + '>' + (d.checking ? "Checking…" : "Check for updates") + "</button>" +
            (d.available
              ? '<button type="button" class="osr-btn primary" data-x="uinstall"' + (d.installing ? " disabled" : "") + '>' + (d.installing ? "Installing…" : "Install & relaunch") + "</button>"
              : "") +
          "</div>";

        var autoCb = $('[data-x="uauto"]', sec);
        if (autoCb) autoCb.onchange = function () {
          api("/api/app/update/autocheck", "POST", { enabled: !!autoCb.checked }).then(function (r) { if (r.data) draw(r.data); });
        };
        var checkBtn = $('[data-x="ucheck"]', sec);
        if (checkBtn) checkBtn.onclick = function () {
          checkBtn.disabled = true; checkBtn.textContent = "Checking…";
          api("/api/app/update/check", "POST", {}).then(function (r) {
            draw(r.data || d);
            if (r.data && r.data.available) tabs.toast("Update available: " + (r.data.latest && r.data.latest.title || "Neurogenesis"));
            else if (r.data && !r.data.error) tabs.toast("Neurogenesis is up to date.");
          }, function (err) {
            d.error = (err && err.message) || "Check failed.";
            draw(d);
          });
        };
        var instBtn = $('[data-x="uinstall"]', sec);
        if (instBtn) instBtn.onclick = function () {
          instBtn.disabled = true; instBtn.textContent = "Installing…";
          var stEl = $('[data-x="ustatus"]', sec);
          if (stEl) stEl.textContent = "Downloading and verifying update…";
          api("/api/app/update/install", "POST", {}).then(function (result) {
            if (result.status !== 200 || result.data?.error) throw Error(result.data?.error || "Update failed.");
            if (d.platform === "win32" && stEl) stEl.textContent = result.data.message;
          }).catch(function (err) {
            tabs.toast((err && err.message) || "Update failed.", "error");
            draw(d);
          });
        };
      }

      draw(res.data);
      var credits = main.querySelector(".osr-credits");
      if (credits && credits.parentNode) credits.parentNode.insertBefore(sec, credits);
      else main.appendChild(sec);
    }).catch(function () {});
  }

  // Wrap OSRTabs.mount and OSRTabs.refreshSettings so the enhanced Settings panels always mount cleanly
  var origMount = tabs.mount;
  tabs.mount = function (page, args) {
    var r = origMount.apply(this, arguments);
    installDonutFixHook();
    if (page === "settings") {
      enhanceSettingsAIPanel();
      enhanceSettingsAnkiPanel();
      enhanceSettingsUpdatePanel();
    }
    return r;
  };
  var origRefresh = tabs.refreshSettings;
  if (origRefresh) {
    tabs.refreshSettings = function () {
      var r = origRefresh.apply(this, arguments);
      enhanceSettingsAnkiPanel();
      updateDesktopPanel();
      return r;
    };
  }
  setTimeout(function () { if (!_donutHookInstalled) installDonutFixHook(); }, 0);

  // Also enhance OSR.runSync toast wording so new/edited notes pushed via AnkiConnect/AnkiMCP show up clearly!
  if (!app.__syncToastEnhanced) {
    app.__syncToastEnhanced = true;
    var origRunSync = app.runSync;
    var localPlural = function (n, w) { return n.toLocaleString() + " " + w + (n === 1 ? "" : "s"); };
    app.runSync = function (opts) {
      opts = opts || {};
      var sync = app.sync;
      if (!sync) return;
      if (sync.mode?.() === "ios-ankiweb") return origRunSync.call(app,opts);
      if (sync.mode && sync.mode() === "colpkg" && !opts.quiet) {
        var curTabs = app.win && app.win.OSRTabs;
        if (curTabs && curTabs.colpkgSyncDialog) curTabs.colpkgSyncDialog();
        return;
      }
      if (sync.backend === "bridge-anki" || sync.backend === "ankiconnect" || sync.backend === "ankimcp" || (sync.mode && (sync.mode() === "bridge-anki" || sync.mode() === "ankiconnect" || sync.mode() === "ankimcp"))) {
        var w = app.win;
        var isBridgeAnki = sync.backend === "bridge-anki" || (sync.mode && sync.mode() === "bridge-anki");
        w && w.__baSetSync && w.__baSetSync("active");
        sync.run({
          full: !!opts.full,
          // Bridge AnkiWeb always syncs with AnkiWeb unless explicitly disabled; AnkiConnect/AnkiMCP follow Settings
          ankiweb: opts.ankiweb != null ? !!opts.ankiweb : (isBridgeAnki ? true : !!(app.settings && app.settings().ankiweb)),
          allowFullUpload: !!opts.allowFullUpload,
          allowFullDownload: !!opts.allowFullDownload,
          skipDown: !!opts.skipDown,
          syncMedia: !!opts.syncMedia,
          quiet: !!opts.quiet,
          progress: function (msg) { if (!opts.quiet) app.toast(msg, "progress"); },
        }).then(
          function (res) {
            if (!res) return;
            var p = res.push || {};
            var parts = [];
            if (p.notesNew) parts.push(localPlural(p.notesNew, "new note") + " sent");
            if (p.notesEdit) parts.push(localPlural(p.notesEdit, "edited note") + " sent");
            if (p.reviews) parts.push(localPlural(p.reviews, "review") + " sent");
            if (!p.notesNew && !p.notesEdit && !p.reviews && p.pushed) parts.push(localPlural(p.pushed, "change") + " sent");
            if (p.pulledNotes) parts.push(localPlural(p.pulledNotes, "note") + " brought in from Anki");
            if (res.droppedExample) parts.push("the example deck was removed now that your Anki decks are here");
            if (p.unsentNote) parts.push(p.unsentNote);
            if (p.pullNote) parts.push(p.pullNote);
            if (p.calls) parts.push(localPlural(p.calls, "AnkiMCP call"));
            if (res.ankiweb) parts.push(res.ankiweb);
            if (!opts.quiet || parts.length) app.toast(parts.length ? parts.join(" \xB7 ") : "Up to date with Anki.");
            app.win && app.win.__baSetSyncResult && app.win.__baSetSyncResult(parts.length ? "ok" : "noop");
            if (app.page === "home" || app.page === "settings" || app.page === "browse") app.go(app.page, app.args);
          },
          function (err) {
            if (!opts.quiet && err && err.code === "full_sync_required" && app.win && app.win.OSRTabs && app.win.OSRTabs._) {
              var dir = err.fullSyncRequired === "download" ? "download" : "upload";
              var t = app.win.OSRTabs;
              var box = t._.modal(
                '<h2>AnkiWeb requires a full ' + esc(dir) + '</h2>' +
                '<p class="small">' + esc(err.message) + '</p>' +
                '<div class="osr-actions">' +
                  '<button type="button" class="osr-btn" data-x="no">Cancel</button>' +
                  '<button type="button" class="osr-btn primary" data-x="yes">Confirm full ' + esc(dir) + '</button>' +
                '</div>'
              );
              t._.$('[data-x="no"]', box).onclick = t._.closeModal;
              t._.$('[data-x="yes"]', box).onclick = function () {
                t._.closeModal();
                // A full upload skips the step down from AnkiWeb first: that step asks for the
                // same full sync again, and the copy on the bridge (with the reviews it holds)
                // is what goes up.
                app.runSync(dir === "download" ? { allowFullDownload: true, ankiweb: true } : { allowFullUpload: true, skipDown: true, ankiweb: true });
              };
            } else if (!opts.quiet) {
              app.toast((err && err.message) || "Sync didn't finish.", "error");
            }
            app.win && app.win.__baSetSyncResult && app.win.__baSetSyncResult("error");
          }
        );
        return;
      }
      return origRunSync.call(this, opts);
    };
  }
})(window);
