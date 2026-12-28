/* Socratic Review — the Settings screen.
   Split out of tabs.js, which loads first and shares its helpers as T._ (H);
   pages.js loads this on the home and tab pages. */
(function (W) {
  "use strict";
  var T = W.OSRTabs, H = T && T._; if (!H || !H.O) return;
  var O = H.O, K = O.K, esc = K.esc, D = W.document, col = H.col;
  var $ = H.$, $$ = H.$$, el = H.el, plural = H.plural, save = H.save, modal = H.modal, ask = H.ask, download = H.download, TABS = H.TABS;

  // ------------------------------------------------------------ Settings
  // Voice answers (js/voice.js): the tutor reads aloud and listens.
  /** What listens or speaks when nothing is installed or chosen. @param {string} kind */
  function builtIn(kind) {
    var F = O.voice.fast;
    if (kind === "natural") return "The voices your device comes with. Nothing to install.";
    return F.apple() ? "Apple’s speech recognition, on this device. Quickest, with nothing to add. Medium gets more words right." : O.voice.hears() ? "Your browser’s own speech recognition. Nothing to install." : "This browser can’t listen by itself, so install one of these.";
  }
  /** The models for listening (js/speech.js) or for the voice (js/natural_voice.js). @param {string} kind */
  function modelRows(kind) {
    var M = O.voice[kind], now = M.chosen();
    /** @param {string} id @param {string} title @param {string} note @param {boolean} have @param {string} why @param {number} mb */
    function row(id, title, note, have, why, mb) {
      var size = mb >= 1000 ? (mb / 1000).toFixed(1) + " GB" : mb + " MB";
      return '<div class="osr-speech-row"><label class="osr-check"><input type="radio" name="osr-' + kind + '" value="' + id + '"' + (id === now ? " checked" : "") + (have ? "" : " disabled") + "><span><b>" + esc(title) + '</b><small class="dim">' + esc(why || note) + "</small></span></label>" +
        (id ? '<button type="button" class="osr-btn small" data-model="' + id + '"' + (why && !have ? " disabled" : "") + ">" + (have ? "Remove" : "<span>Install</span> " + size) + "</button>" : "") + "</div>";
    }
    return row("", "Built in", builtIn(kind), true, "", 0) + M.models().map(function (/** @type {any} */ m) { return row(m.id, m.title, m.note, m.have, m.why, m.mb); }).join("") + '<p class="dim small" role="status"></p>';
  }
  /** @param {string} kind @param {string} title */
  function modelList(kind, title) { return O.voice[kind].can() ? '<fieldset class="osr-speech" data-models="' + kind + '"><legend>' + title + "</legend>" + modelRows(kind) + "</fieldset>" : ""; }
  /** Installing, removing and choosing. A download goes on when the screen is left.
   * @param {any} box @param {() => void} changed */
  function wireModels(box, changed) {
    var kind = box.dataset.models, M = O.voice[kind], busy = false;
    /** @param {string} [note] */
    function paint(note) {
      if (!box.isConnected || busy) return;
      box.innerHTML = "<legend>" + box.firstElementChild.innerHTML + "</legend>" + modelRows(kind);
      if (note) $("[role=status]", box).textContent = note;
      changed();
    }
    box.onchange = function (/** @type {any} */ e) { M.choose(e.target.value); changed(); };
    box.onclick = function (/** @type {any} */ e) {
      var b = e.target.closest("[data-model]"); if (!b || busy) return;
      var m = M.models().filter(function (/** @type {any} */ x) { return x.id === b.dataset.model; })[0];
      if (m.have) { M.remove(m.id).then(function () { paint("Removed."); }); return; }
      O.voice.unlock();
      busy = true;
      $$("button", box).forEach(function (/** @type {any} */ x) { x.disabled = true; });
      b.textContent = "0%";
      /** @param {string} t */
      function end(t) { busy = false; if (box.isConnected) paint(t); else O.toast(t); }
      M.install(m.id, function (/** @type {string} */ t) { b.textContent = t; }).then(function () { end("Installed. It works without the internet from now on."); }, function (/** @type {any} */ err) { end(err.message); });
    };
    if (M.check) M.check().then(function () { paint(); });
  }
  function voiceSettings(s) {
    var V = O.voice; if (!V || !(V.canSpeak() || V.canListen())) return "";
    return '<section class="osr-card-panel"><h3>Voice</h3><p class="dim small">Answer the tutor out loud and hear its replies. ' +
      (V.canListen() ? "Press the microphone in the tutor to speak; it sends when you stop talking." : "This browser can’t listen by itself: use the keyboard’s microphone key (on a Mac, press the Globe or Fn key twice).") + " The speaker button in the tutor turns voice on and off.</p>" +
      '<label class="osr-check"><input type="checkbox" data-x="voiceMode"' + (s.voiceMode ? " checked" : "") + "> Voice on: the tutor reads its replies aloud</label>" +
      '<label class="osr-check"><input type="checkbox" data-x="voiceHandsFree"' + (s.voiceHandsFree !== false ? " checked" : "") + (V.canListen() ? "" : " disabled") + "> Listen again after the tutor has spoken (hands-free)</label>" +
      '<label class="osr-check"><input type="checkbox" data-x="voiceAutoSend"' + (s.voiceAutoSend !== false ? " checked" : "") + (V.canListen() ? "" : " disabled") + "> Send my answer when I stop talking</label>" +
      modelList("fast", "Listening") + modelList("natural", "Speaking") +
      '<div class="osr-row"><label class="osr-field"><span>Tutor’s voice</span><select data-x="tutorVoice"><option value="">Automatic</option></select></label>' +
      '<label class="osr-field narrow"><span>Language</span><input type="text" data-x="voiceLang" value="' + esc(s.voiceLang || "") + '" placeholder="' + esc(s.readLang || (navigator.language || "en-GB")) + '"></label>' +
      '<label class="osr-field narrow"><span>Speed</span><input type="number" min="0.5" max="2" step="0.1" data-x="tutorRate" value="' + (+s.tutorRate || 1) + '"></label></div>' +
      '<label class="osr-field"><span>Pause before sending: <output data-x="voicePauseOut">' + V.pause().toFixed(1) + ' s</output></span><input type="range" min="1" max="6" step="0.2" data-x="voicePause" value="' + V.pause() + '"' + (V.canListen() ? "" : " disabled") + ' aria-describedby="osr-vp-hint"><small class="dim" id="osr-vp-hint">How long you can stop to think before your spoken answer is sent.</small></label>' +
      '<div class="osr-actions left"><button type="button" class="osr-btn" data-x="voiceTest">Hear the voice</button></div></section>';
  }
  // How strictly the tutor grades (s.tutorRules, read by app.tutorPrompt, the
  // tutor guard and the depth-adjusted intervals).
  /** @type {Array<[string, boolean, string]>} */
  var TUTOR_RULES = [
    ["helpAsAgain", true, "Count a card as Again when I needed a hint or saw the answer first"],
    ["restate", true, "After any help, have me restate the answer in my own words before grading"],
    ["preCheck", false, "Check my understanding before confirming the full answer"],
    ["depthSchedule", true, "Shorten the next interval when the tutor finds only rote recall"]
  ];
  function tutorRulesHtml(s) {
    var r = s.tutorRules || {};
    return '<fieldset class="osr-tutor-rules"><legend>Grading rules</legend>' + TUTOR_RULES.map(function (x) {
      var on = x[1] ? r[x[0]] !== false : !!r[x[0]];
      return '<label class="osr-check"><input type="checkbox" data-tr="' + x[0] + '"' + (on ? " checked" : "") + "> " + esc(x[2]) + "</label>";
    }).join("") + "</fieldset>";
  }
  var listeningForVoices = false;
  function fillVoices(root, s) {
    var sel = $('[data-x="tutorVoice"]', root); if (!sel || !O.voice) return;
    var vs = O.voice.voices(), own = O.voice.natural.voices();
    /** @param {{id:string, name:string}} v */
    function option(v) { return '<option value="' + v.id + '"' + (v.id === s.tutorVoice ? " selected" : "") + ">" + esc(v.name) + "</option>"; }
    sel.innerHTML = '<option value="">Automatic</option>' + own.map(option).join("") + vs.map(function (v) { return '<option value="' + esc(v.voiceURI) + '"' + (v.voiceURI === s.tutorVoice ? " selected" : "") + ">" + esc(v.name + " (" + v.lang + ")") + "</option>"; }).join("");
  }
  function groupSettings(body) {
    var labels = ["General", "Appearance", "Studying", "AI", "Audio", "Collection", "Sync", "Data", "Advanced"];
    var sections = {};
    function owner(/** @type {string} */ key) { return $('[data-x="' + key + '"]', body).closest("section"); }
    function create(/** @type {string} */ name) {
      var node = el('<section class="osr-card-panel"><h3>' + name + '</h3></section>');
      body.appendChild(node); return node;
    }
    sections.Appearance = owner("theme"); sections.Studying = owner("dailyGoal");
    sections.Studying.dataset.settingsPanel = "Studying";
    sections.AI = owner("tutorMode"); sections.Sync = owner("sync"); sections.Data = owner("backup");
    sections.Audio = $('[data-x="voiceMode"]', body) ? owner("voiceMode") : create("Audio");
    sections.General = create("General"); sections.Collection = create("Collection");
    sections.Advanced = $(".osr-credits", body);
    /** @param {any=} selector */ function move(/** @type {string} */ name, /** @type {string} */ key, selector) {
      sections[name].appendChild($('[data-x="' + key + '"]', body).closest(selector || "label"));
    }
    move("General", "dailyGoal", ".osr-row"); move("General", "rollover");
    move("General", "profpage", ".osr-actions");
    move("Collection", "nts", ".osr-actions");
    move("Audio", "readAloud"); move("Audio", "readLang", ".osr-row");
    move("Advanced", "cardScripts");
    $("h3", sections.Advanced).textContent = "Advanced";
    var build = W.OSR_BUILD;
    if (build) sections.Advanced.appendChild(el('<p class="dim small">Build ' + esc(build) + '</p>'));
    var controls = el('<div class="osr-settings-nav"><input type="search" class="osr-search" aria-label="Search settings" placeholder="Search settings"><div role="group" aria-label="Settings categories">' +
      labels.map(function (name) { return '<button class="osr-btn" data-group="' + name + '">' + name + '</button>'; }).join("") +
      '</div><p class="dim" role="status" hidden>No settings found. Try a shorter search.</p></div>');
    body.prepend(controls);
    var search = $("input", controls), buttons = $$("button", controls);
    function filter() {
      var q = search.value.trim().toLowerCase(), active = O.settingsGroup || "General", found = false;
      buttons.forEach(function (button) {
        var name = button.dataset.group, box = sections[name];
        var match = q ? (name + " " + box.textContent).toLowerCase().includes(q) : active === name;
        box.hidden = !match; found = found || match;
        button.setAttribute("aria-pressed", String(!q && match));
      });
      $("p", controls).hidden = found;
    }
    buttons.forEach(function (button) {
      button.onclick = function () { search.value = ""; O.settingsGroup = button.dataset.group; filter(); };
    });
    search.oninput = filter; body._filterSettings = filter; filter();
  }
  TABS.settings = function (body, args) {
    args = args || {};
    var C = col(), s = O.settings(), sy = O.sync || {};
    var named = s.model && s.model.indexOf("claude-") === 0;
    var oni = s.onigiri;
    body.innerHTML =
      '<section class="osr-card-panel"><h3>AI tutor</h3><p class="dim small">Which model the tutor and the card maker use. Automatic picks a fast model for quick replies and a stronger one for making cards.</p>' +
      '<div class="osr-models" role="radiogroup" aria-label="Model">' + O.MODELS.map(function (m) {
        return '<label class="osr-model' + (s.model === m.id ? " on" : "") + '"><input type="radio" name="model" value="' + m.id + '"' + (s.model === m.id ? " checked" : "") + "><b>" + esc(m.label) + "</b>" + (m.sub ? '<span class="dim small">' + esc(m.sub) + "</span>" : "") + "</label>";
      }).join("") + "</div>" +
      '<label class="osr-field' + (named ? "" : " off") + '" data-x="effortf"><span>Thinking effort</span><select data-x="effort">' + ["low", "medium", "high"].map(function (e) { return '<option value="' + e + '"' + (s.effort === e ? " selected" : "") + ">" + e.charAt(0).toUpperCase() + e.slice(1) + "</option>"; }).join("") + "</select></label>" +
      '<p class="dim small" data-x="applied">' + (O.lastModel ? "Last answer came from " + esc(O.lastModel) + "." : "") + "</p>" +
      '<label class="osr-field"><span>What the tutor may use</span><select data-x="tutorMode"><option value="card"' + (s.tutorMode === "card" ? " selected" : "") + '>The card only</option><option value="sources"' + (s.tutorMode === "sources" ? " selected" : "") + '>The card and my sources</option><option value="open"' + (s.tutorMode === "open" ? " selected" : "") + ">The card, my sources and the tutor’s own knowledge + Wikimedia Commons images</option></select></label>" +
      '<label class="osr-check"><input type="checkbox" data-x="tutorAuto"' + (s.tutorAuto ? " checked" : "") + "> Open the tutor on every card<span class='osr-kbd-hint'> (otherwise press T)</span></label>" +
      '<label class="osr-check"><input type="checkbox" data-x="tutorOffline"' + (s.tutorOffline ? " checked" : "") + "> Offline tutor: check my answers against the card’s key terms and give step-by-step hints, without any AI (also used whenever no AI can be reached)</label>" +
      (O.studyLab.meaning ? '<label class="osr-check"><input type="checkbox" data-meaning' + (O.studyLab.meaning.on() ? " checked" : "") + "> Judge meaning too, so an answer in your own words counts</label>" +
        '<p class="dim small" role="status" data-meaning-status>A small checker for this device. It downloads about 110 MB once, then works offline. English cards only.</p>' : "") +
      (O.localModel ? '<fieldset><legend>Local AI on this computer</legend>' +
        '<p class="dim small">Use a running local server for AI requests on this device. No cloud fallback. Offline hints still take priority when selected.</p>' +
        '<label class="osr-field">Server<select data-local-server><option value="">Use standard providers</option><option value="ollama">Ollama · 11434</option><option value="studio">LM Studio · 1234</option>' +
        '<option value="webgpu">In this browser (WebGPU) · downloads once, then offline</option></select></label>' +
        '<label class="osr-field">Installed model ID<input data-local-model maxlength="160" list="osr-local-models"></label><datalist id="osr-local-models"></datalist>' +
        '<button type="button" class="osr-btn" data-find-local>Find models</button>' +
        '<label class="osr-field">Time limit<select data-local-time>' + [15,30,60,120].map(function (t) { return '<option value="' + t + '">' + t + ' seconds</option>'; }).join("") +
        '</select></label><button type="button" class="osr-btn" data-save-local>Save provider</button><p role="status" data-local-status></p></fieldset>' : "") +
      '<fieldset><legend>Time and cost</legend><label class="osr-field">AI calls a day<input type="number" min="0" max="10000" step="1" data-x="aiDailyCap" value="' + (+s.aiDailyCap || 0) + '"></label>' +
        '<p class="dim small">0 means no limit. Past the limit the tutor gives offline hints until tomorrow.</p><p class="dim small" role="status" data-ai-usage></p></fieldset>' +
      tutorRulesHtml(s) + "</section>" +
      voiceSettings(s) +

      '<section class="osr-card-panel"><h3>Studying</h3>' +
      '<div class="osr-row"><label class="osr-field narrow"><span>Daily goal (reviews)</span><input type="number" min="1" max="2000" step="5" data-x="dailyGoal" value="' + (+s.dailyGoal || 50) + '"></label></div>' +
      '<label class="osr-check"><input type="checkbox" data-x="passFail"' + (s.passFail ? " checked" : "") + "> Pass/fail: only Again and Good (Hard and Easy count as Good)</label>" +
      '<label class="osr-check"><input type="checkbox" data-x="buttonLabels"' + (s.buttonLabels !== false ? " checked" : "") + "> Show button labels: Show answer, and Again, Hard, Good and Easy over the intervals (phones always show them)</label>" +
      '<label class="osr-check"><input type="checkbox" data-x="cardScripts"' + (s.cardScripts === true ? " checked" : "") + "> Run the scripts inside cards (only for decks you trust; they can’t reach your collection)</label>" +
      '<label class="osr-check"><input type="checkbox" data-x="readAloud"' + (s.readAloud ? " checked" : "") + "> Read cards aloud when they have no audio of their own</label>" +
      '<div class="osr-row"><label class="osr-field"><span>Voice language</span><input type="text" data-x="readLang" value="' + esc(s.readLang || "") + '" placeholder="e.g. en-GB (empty: the device’s)"></label><label class="osr-field narrow"><span>Speed</span><input type="number" min="0.5" max="2" step="0.1" data-x="readRate" value="' + (s.readRate || 1) + '"></label></div>' +
      '<p class="dim small">Answer timer, auto advance, audio and display order are per preset, in each deck’s options. While studying, Shift+A turns auto advance on.</p>' +
      '<div class="osr-actions left"><button type="button" class="osr-btn" data-x="nts">Note types…</button><button type="button" class="osr-btn" data-x="dyn">Create filtered deck…</button><button type="button" class="osr-btn" data-x="checkdb">Check database</button></div></section>' +
      '<section class="osr-card-panel"><h3>Anki</h3><div class="osr-status" data-x="sync"></div>' +
      '<p data-bridge-control class="dim small">The app works on its own. When Anki is connected, Sync sends everything you did here to Anki (your reviews at the times you did them, new and edited cards, deck changes) and brings Anki’s changes back. If you also studied a card in Anki, Anki’s schedule wins for that card, and both sets of reviews are kept.</p>' +
      '<div data-bridge-control class="osr-actions left"><button type="button" class="osr-btn primary" data-x="syncnow">Sync now</button><button type="button" class="osr-btn" data-x="connect">Check the link</button></div>' +
      '<label class="osr-check"><input type="checkbox" data-x="autoSync"' + (s.autoSync !== false ? " checked" : "") + "> Sync automatically when the app opens</label>" +
      '<label data-bridge-control class="osr-check"><input type="checkbox" data-x="ankiweb"' + (s.ankiweb ? " checked" : "") + "> After syncing, have Anki sync to AnkiWeb too</label>" +
      '<div data-x="decks"></div></section>' +

      '<section class="osr-card-panel"><h3>Appearance</h3><div class="osr-row"><label class="osr-field"><span>Theme</span><select data-x="theme">' + [["system", "System"], ["light", "Light"], ["dark", "Dark"]].map(function (o) { var tm = O.themeMode ? O.themeMode() : (s.theme || "system"); return '<option value="' + o[0] + '"' + (tm === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></label></div>" +
      '<div class="osr-actions left"><button type="button" class="osr-btn primary" data-x="lookpage">Colours, wallpaper and fonts…</button><button type="button" class="osr-btn" data-x="profpage">Profile…</button></div>' +
      '<label class="osr-check"><input type="checkbox" data-x="useOnigiri"' + (s.useOnigiri !== false ? " checked" : "") + (oni ? "" : " disabled") + "> Use my Onigiri colours and layout from Anki" + (oni ? "" : " (comes with the first sync)") + "</label>" +
      '<label class="osr-field"><span>Card text</span><select data-x="cardStyle">' + [["", "Automatic (as your Anki shows it)"], ["native", "Each note type’s own style, as on AnkiMobile"], ["onigiri", "Editorial: serif, centred"]].map(function (o) { return '<option value="' + o[0] + '"' + ((s.cardStyle || "") === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></label>" +
      '<label class="osr-field"><span>New day starts at</span><select data-x="rollover">' + Array.apply(null, Array(24)).map(function (_, h) { return '<option value="' + h + '"' + ((C.d.conf.rollover == null ? 4 : C.d.conf.rollover) === h ? " selected" : "") + ">" + (h < 10 ? "0" : "") + h + ":00</option>"; }).join("") + "</select></label></section>" +

      '<section class="osr-card-panel"><h3>Your data</h3><p><span id="osr-store-note"></span>. ' + plural(C.d.notes.length, "note") + ", " + plural(C.d.cards.length, "card") + ", " + plural(C.d.revlog.length, "review") + ".</p>" +
      '<div class="osr-actions left"><button type="button" class="osr-btn" data-x="apkg">Export for Anki (.apkg)…</button><button type="button" class="osr-btn" data-x="backup">Download a backup</button><button type="button" class="osr-btn" data-x="diagnostics">Download diagnostics</button><button type="button" class="osr-btn" data-x="restore">Restore a backup…</button><button type="button" class="osr-btn danger" data-x="reset">Start over…</button></div>' +
      '<h4>Automatic backups</h4><p class="dim small" role="status" data-x="autoBackupNote"></p><div class="osr-actions left" data-x="backupFolder"></div><ul class="osr-task-list osr-backups" data-x="autoBackups"></ul></section>' +
      '<section class="osr-card-panel osr-credits"><h3>About</h3><p class="dim small">The deck list, sidebar, reviewer and congratulations screens are Onigiri’s “Things” theme by Noah Lloyd Robson (MIT licence), running here as it does in Anki. Type is Poppins (SIL Open Font Licence); icons are Lucide (ISC). Scheduling is FSRS-6, matching Anki’s.</p></section>';
    $$('input[name="model"]', body).forEach(function (r) {
      r.onchange = function () {
        s.model = r.value; C.touch(); save();
        $$(".osr-model", body).forEach(function (l) { l.classList.toggle("on", l.querySelector("input").checked); });
        $('[data-x="effortf"]', body).classList.toggle("off", r.value.indexOf("claude-") !== 0);
      };
    });
    function bind(/** @type {string} */ k, /** @type {(...args: any[]) => any} */ fn) { var e = $('[data-x="' + k + '"]', body); e.onchange = function () { fn(e.type === "checkbox" ? e.checked : e.value); C.touch(); save(); }; }
    bind("effort", function (v) { s.effort = v; });
    bind("passFail", function (v) { s.passFail = v; });
    bind("buttonLabels", function (v) { s.buttonLabels = v; });
    bind("cardScripts", function (v) { s.cardScripts = v; });
    bind("readAloud", function (v) { s.readAloud = v; });
    bind("readLang", function (/** @type {string} */ v) { s.readLang = v.trim(); });
    bind("readRate", function (v) { s.readRate = Math.max(0.5, Math.min(2, +v || 1)); });
    $('[data-x="nts"]', body).onclick = function () { O.go("notetypes", {}); };
    $('[data-x="lookpage"]', body).onclick = function () { O.go("appearance", {}); };
    $('[data-x="profpage"]', body).onclick = function () { O.go("profile", {}); };
    $('[data-x="dyn"]', body).onclick = function () { if (T.filteredDialog) T.filteredDialog(null); };
    $('[data-x="checkdb"]', body).onclick = function () { var rep = C.checkDatabase(); save(); modal("<h2>Check database</h2>" + (rep.length ? "<ul>" + rep.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ul>" : "<p>Nothing needed fixing.</p>") + '<div class="osr-actions"><button type="button" class="osr-btn primary" data-do="close">Close</button></div>'); };
    if (O.localModel) {
      var local = O.localModel() || {server:"", model:"", timeout:60};
      var server = $("[data-local-server]",body), model = $("[data-local-model]",body);
      var timeout = $("[data-local-time]",body), status = $("[data-local-status]",body);
      server.value = local.server; model.value = local.model; timeout.value = String(local.timeout);
      var hostAI = W.OSRAI;
      $("[data-find-local]",body).onclick = function () {
        if (!server.value) { status.textContent = "Pick a server first."; return; }
        if (!hostAI || !hostAI.listLocalModels) { status.textContent = "Model lookup isn't available on this page."; return; }
        status.textContent = "Looking…";
        hostAI.listLocalModels(server.value).then(function (ids) {
          $("#osr-local-models",body).innerHTML = ids.map(function (id) { return '<option value="' + esc(id) + '">'; }).join("");
          if (ids.length && !model.value.trim()) model.value = ids[0];
          status.textContent = ids.length ? plural(ids.length, "model") + " found: " + ids.slice(0, 4).join(", ") + (ids.length > 4 ? "…" : "") :
            server.value === "webgpu" ? "This browser has no WebGPU." : "The server is running but has no models installed.";
        }, function (e) { status.textContent = (e && e.message) || "Couldn't reach the server."; });
      };
      $("[data-save-local]",body).onclick = function () {
        if (server.value && !model.value.trim()) { status.textContent = "Enter the model ID shown by your local server."; return; }
        try {
          var storage = W.localStorage;
          if (server.value) s.tutorOffline = false;
          if (server.value) storage.setItem("osr.localModel", JSON.stringify({server:server.value,model:model.value.trim(),timeout:+timeout.value}));
          else storage.removeItem("osr.localModel");
          status.textContent = server.value ? "Local model selected on this device." : "Standard providers selected.";
        } catch (_) { status.textContent = "Could not save on this device."; }
      };
    }
    var usage = $("[data-ai-usage]", body), usageAI = W.OSRAI;
    if (usage) usage.textContent = usageAI && usageAI.usageLine ? usageAI.usageLine(s) : "";
    bind("aiDailyCap", function (v) { s.aiDailyCap = Math.max(0, Math.min(10000, Math.round(+v) || 0)); if (usage && usageAI && usageAI.usageLine) usage.textContent = usageAI.usageLine(s); });
    bind("tutorMode", function (v) { s.tutorMode = v; });
    bind("tutorAuto", function (v) { s.tutorAuto = v; });
    bind("tutorOffline", function (v) { s.tutorOffline = v; });
    var mean = $("[data-meaning]", body), meaning = O.studyLab.meaning;
    if (mean) mean.onchange = function () {
      var line = $("[data-meaning-status]", body);
      if (!mean.checked) { meaning.turn(false); line.textContent = "Off. Answers are checked by their key terms."; return; }
      mean.disabled = true;
      meaning.prepare(function (/** @type {string} */ t) { line.textContent = t; }).then(function () {
        if (!meaning.turn(true)) throw new Error("Could not save on this device.");
        line.textContent = "Ready. The offline tutor now judges meaning on this device.";
      }).catch(function (/** @type {Error} */ e) { mean.checked = false; line.textContent = e.message; }).then(function () { mean.disabled = false; });
    };
    $$("[data-tr]", body).forEach(function (cb) {
      cb.onchange = function () { var r = s.tutorRules || (s.tutorRules = {}); r[cb.dataset.tr] = cb.checked; C.touch(); save(); };
    });
    if ($('[data-x="voiceMode"]', body)) {
      bind("voiceMode", function (v) { s.voiceMode = v; if (O.voice) { if (v) O.voice.unlock(); else O.voice.hush(); } });
      bind("voiceHandsFree", function (v) { s.voiceHandsFree = v; });
      bind("voiceAutoSend", function (v) { s.voiceAutoSend = v; });
      bind("tutorVoice", function (v) { if (v) s.tutorVoice = v; else delete s.tutorVoice; });
      bind("tutorRate", function (v) { s.tutorRate = Math.max(0.5, Math.min(2, +v || 1)); });
      var vp = $('[data-x="voicePause"]', body);
      vp.oninput = function () { $('[data-x="voicePauseOut"]', body).textContent = (+vp.value).toFixed(1) + " s"; };
      bind("voicePause", function (v) { s.voicePause = Math.max(1, Math.min(6, +v || 2.8)); });
      bind("voiceLang", function (/** @type {string} */ v) { v = v.trim(); if (v) s.voiceLang = v; else delete s.voiceLang; voices(); models(); });
      $('[data-x="voiceTest"]', body).onclick = function () { O.voice.unlock(); O.voice.say("Here's how I'll sound. What does the mitochondrion do, and why does a muscle cell need so many?"); };
      fillVoices(body, s);
      function voices() { fillVoices(body, s); }
      function models() { $$("[data-models]", body).forEach(function (/** @type {any} */ box) { wireModels(box, voices); }); }
      models();
      var HW = W; if (HW.speechSynthesis && !listeningForVoices) { listeningForVoices = true; var onVoices = function () { fillVoices(D, O.settings()); };
        HW.speechSynthesis.addEventListener("voiceschanged", onVoices);
        if (W.osrDispose) W.osrDispose(function () { HW.speechSynthesis.removeEventListener("voiceschanged", onVoices); }); }
    }
    bind("dailyGoal", function (v) { s.dailyGoal = Math.max(1, Math.min(2000, Math.round(+v) || 50)); });
    bind("autoSync", function (v) { s.autoSync = v; });
    bind("ankiweb", function (v) { s.ankiweb = v; });
    bind("theme", function (v) { if (O.setThemeMode) O.setThemeMode(v); else s.theme = v; });
    bind("useOnigiri", function (v) { s.useOnigiri = v; O.go("settings", {}); });
    bind("cardStyle", function (v) { if (v) s.cardStyle = v; else delete s.cardStyle; });
    bind("rollover", function (v) { C.d.conf.rollover = +v; K.clock.rollover = +v; });
    $('[data-x="syncnow"]', body).onclick = function () { O.runSync({ ankiweb: s.ankiweb }); };
    $('[data-x="connect"]', body).onclick = function () { if (O.sync) O.sync.connect().then(function () { T.refreshSettings(); }); };
    $('[data-x="diagnostics"]', body).onclick = function () {
      // Allowlist metadata. Never serialize the collection, URLs, trace text or settings.
      var host = W, sync = O.sync || {};
      var info = {
        format: 1, exportedAt: new Date().toISOString(),
        build: /^[0-9a-f. -]{1,40}$/i.test(host.OSR_BUILD) ? host.OSR_BUILD : "local",
        counts: { decks: C.d.decks.length, notes: C.d.notes.length, cards: C.d.cards.length, reviews: C.d.revlog.length },
        storage: { indexedDB: !!host.indexedDB, worker: !!(O.jobs && O.jobs.active()) },
        sync: { busy: !!sync.busy, connected: !!sync.mcp, lastAt: Number(C.d.sync.lastAt) || null },
        events: (host.OSRTrace || []).slice(-50).map(function (entry) {
          return { ms: Number(entry[0]) || 0, kind: /rejected:/.test(entry[1]) ? "rejection" :
            /error:/.test(entry[1]) ? "error" : /could not load/.test(entry[1]) ? "resource" : "startup" };
        })
      };
      download("neurogenesis-diagnostics.json", JSON.stringify(info, null, 2));
    };
    $('[data-x="backup"]', body).onclick = function () {
      O.save(true);
      var data = { kind: "osr-backup", ver: 1, at: Date.now(), col: C.d };
      function local() { return JSON.stringify(data); }
      function deliver(/** @type {string} */ json) { download("socratic-review-" + new Date().toISOString().slice(0, 10) + ".json", json); }
      if (O.jobs && C.d.notes.length > 1500) O.jobs.task("json", data, local).then(deliver);
      else deliver(local());
    };
    $('[data-x="restore"]', body).onclick = function () { O.go("import", {}); };
    $('[data-x="apkg"]', body).onclick = function () { T.exportDeck(null); };
    showBackups(body); showBackupFolder(body);
    $('[data-x="reset"]', body).onclick = function () {
      ask("Start over?", "Type DELETE to remove every deck, card and review in this app. Anki keeps its own copy.", "", "Delete everything", function (/** @type {string} */ v) { if (v.trim() === "DELETE") W.OSRStore.backup("Before starting over").then(function () { O.restore(null); }); else T.toast("Nothing was deleted."); });
    };
    var Oni = W.OSROnigiri;
    if (Oni && typeof Oni.openSettingsUI === "function") {
      var grpMap = { AI: "ai_tutor", Audio: "ai_tutor", Studying: "studying_fsrs", Collection: "studying_fsrs", Sync: "sync", Appearance: "appearance", Data: "data_backup", Advanced: "app_updates", General: "profile" };
      var lastPage = Oni.getConfig().activeTab;
      // Settings itself opens on one of its own pages, not on Profile or Appearance.
      if (lastPage === "profile" || lastPage === "appearance") lastPage = null;
      var targetPage = args.onigiriPage || T._pendingOnigiriPage || grpMap[args.group || T._pendingSettingsGroup || O.settingsGroup || ""] || lastPage || "studying_fsrs";
      T._pendingOnigiriPage = null; T._pendingSettingsGroup = null;
      function ownerSec(/** @type {string} */ k) { var x = $('[data-x="' + k + '"]', body); return x ? x.closest("section") : null; }
      ownerSec("dailyGoal").dataset.settingsPanel = "Studying";
      var bundles = {
        ai_tutor: [ownerSec("tutorMode"), ownerSec("voiceMode")].filter(Boolean),
        studying_fsrs: [ownerSec("dailyGoal"), ownerSec("theme")].filter(Boolean),
        sync: [ownerSec("sync")].filter(Boolean),
        data_backup: [ownerSec("backup")].filter(Boolean),
        app_updates: [$(".osr-credits", body)].filter(Boolean)
      };
      var credits = $(".osr-credits", body);
      var build = W.OSR_BUILD;
      if (credits && build) credits.appendChild(el('<p class="dim small">Build ' + esc(build) + '</p>'));
      var P = W.Promise || Promise;
      P.resolve().then(function () {
        // Profile and Appearance carry their own controls in their own tabs.
        return Oni.openSettingsUI(body, { initialPage: targetPage, subtab: args.onigiriSubtab, legacyBundles: bundles,
          openPage: function (page) { if (page !== "profile" && page !== "appearance") return false; O.go(page, {}); } });
      });
    } else {
      groupSettings(body);
    }
    T.refreshSettings();
  };
  // A copy outside the browser: a folder the person picks, or the Mac app's own.
  function showBackupFolder(/** @type {HTMLElement} */ body) {
    var St = W.OSRStore, box = $('[data-x="backupFolder"]', body);
    /** @type {any} */ var host = W;
    /** @param {string} text @param {string} [label] @param {() => any} [run] */
    function draw(text, label, run) {
      box.innerHTML = "";
      if (label) { var b = el('<button type="button" class="osr-btn"></button>'); b.textContent = label; b.onclick = run; box.appendChild(b); }
      var p = el('<span class="dim small" role="status"></span>'); p.textContent = text; box.appendChild(p);
    }
    if (host.webkit && host.webkit.messageHandlers && host.webkit.messageHandlers.socrates) return draw("The Mac app also saves a copy every day in Documents, in the Socrates Study Data folder.");
    if (!host.showDirectoryPicker || !St.folder) return;
    function pick() {
      host.showDirectoryPicker({ id: "backups", mode: "readwrite" }).then(function (/** @type {any} */ dir) {
        return St.folder({ dir: dir, day: "", ok: true }).then(function () { return St.toFolder(col()); }).then(show);
      }).catch(function (/** @type {any} */ e) { if (e && e.name !== "AbortError") T.toast("That folder can't be used. Pick another one.", "error"); });
    }
    function show() {
      return St.folder().then(function (/** @type {any} */ f) {
        if (!f) draw("Keeps a copy if this browser's data is ever cleared.", "Also save to a folder…", pick);
        else if (f.ok) draw("Also saved every day you study in the folder " + f.dir.name + ".", "Stop saving there", function () { St.folder(null).then(show); });
        else draw("The browser stopped saving to the folder " + f.dir.name + ".", "Allow again", function () {
          f.dir.requestPermission({ mode: "readwrite" }).then(function (/** @type {string} */ p) { return p === "granted" ? St.folder({ dir: f.dir, day: "", ok: true }).then(function () { return St.toFolder(col()); }).then(show) : null; }).catch(pick);
        });
      }).catch(function () { box.innerHTML = ""; });
    }
    show();
  }
  // Settings > Data & Backup: the copies store.js keeps by itself.
  function showBackups(/** @type {HTMLElement} */ body) {
    var St = W.OSRStore, list = $('[data-x="autoBackups"]', body), note = $('[data-x="autoBackupNote"]', body);
    if (!St || !St.backups) return;
    Promise.all([St.backups().catch(function () { return null; }), W.navigator.storage && W.navigator.storage.persisted ? W.navigator.storage.persisted().catch(function () { return false; }) : false]).then(function (r) {
      var copies = r[0];
      if (!copies) { note.textContent = "This browser can't keep automatic backups. Download a backup now and then."; return; }
      note.textContent = "A copy is kept here every day you study, and before you replace or delete everything. " +
        (r[1] ? "The browser has agreed not to clear this data." : "The browser may still clear this site's data, so download a backup now and then.");
      list.innerHTML = copies.length ? "" : '<li class="dim small">The first copy is made shortly after you start studying.</li>';
      copies.forEach(function (/** @type {any} */ b) {
        var row = el('<li><span><span data-when></span><span class="dim small" data-why></span></span><button type="button" class="osr-btn small">Restore</button></li>');
        var when = new Date(b.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
        $("[data-when]", row).textContent = when;
        if (b.why) { $("[data-why]", row).textContent = b.why; $("[data-why]", row).before(" · "); }
        $("button", row).setAttribute("aria-label", "Restore " + when);
        $("button", row).onclick = function () {
          T.confirm("Restore this backup?", "Your collection goes back to " + when + ". What's here now is backed up first.", "Restore", function () {
            St.readBackup(b.at).then(function (/** @type {any} */ data) { return St.backup("Before restoring").then(function () { O.restore(data); }); })
              .catch(function (/** @type {any} */ e) { T.toast((e && e.message) || "This backup can't be read.", "error"); });
          });
        };
        list.appendChild(row);
      });
    });
  }
  T.refreshSettings = function () {
    var box = $('main.osr-tab [data-x="sync"]'); if (!box) return;
    var sy = O.sync, C = col(), s = O.settings();
    var st = !sy ? "Starting…" : sy.state === "on" ? "Linked to Anki" + (sy.meta && sy.meta.cardCount != null ? " · " + plural(sy.meta.cardCount, "card") + " there" : "") : sy.state === "unreachable" ? "Anki isn't reachable right now" : "Not linked";
    var last = C.d.sync.lastAt ? "Last synced " + new Date(C.d.sync.lastAt).toLocaleString() : "Never synced";
    var pend = sy && sy.pendingCount ? sy.pendingCount() : 0;
    box.innerHTML = '<span class="osr-dot ' + (sy && sy.state === "on" ? "ok" : "") + '"></span><b>' + esc(st) + '</b><span class="dim small">' + esc(last) + (pend ? " · " + plural(pend, "change") + " waiting" : "") + "</span>" + (sy && sy.note && sy.state !== "on" ? '<p class="dim small">' + esc(sy.note) + "</p>" : "");
    var conf = (C.d.sync.conflicts || []).length;
    if (conf) box.innerHTML += '<p class="small">' + plural(conf, "card") + " kept Anki’s schedule at the last sync because you had studied them in Anki too.</p>";
    var dbox = $('main.osr-tab [data-x="decks"]');
    if (dbox && sy && sy.meta && sy.meta.decks) {
      var chosen = s.syncDecks || [];
      var tops = sy.meta.decks.filter(function (d) { return d.name.indexOf("::") < 0; });
      dbox.innerHTML = '<h4>Decks to keep offline</h4><p class="dim small">Untick decks you don’t need here, to keep the app light. None ticked means all.</p><div class="osr-deckpick">' +
        tops.map(function (d) { return '<label class="osr-check"><input type="checkbox" value="' + esc(d.name) + '"' + (chosen.indexOf(d.name) >= 0 ? " checked" : "") + "> " + esc(d.name) + "</label>"; }).join("") + "</div>";
      $$("input", dbox).forEach(function (i) { i.onchange = function () { s.syncDecks = $$("input:checked", dbox).map(function (x) { return x.value; }); C.touch(); save(); }; });
    }
  };
})(window);
