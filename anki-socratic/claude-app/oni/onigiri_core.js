/* Onigiri Core Runtime for Socrates HTML App
   1:1 port of Onigiri (by Peace) v2.0.3-Bento config, Nook Level, Hexagon Land,
   Onigimon, Focus Dango, Mochi Messages, Communications, Pomodoro (7 tone pairs),
   Hashi Notes, Prep Station FSRS math, Immersion Modes, and 8-language localization. */
(function (G) {
  "use strict";

  var host = G.OSRHostWin || (G.parent && G.parent !== G && G.parent.OSROnigiri ? G.parent : G);
  if (host !== G && host.OSROnigiri) {
    G.OSROnigiri = host.OSROnigiri;
    G.onigiriText = host.onigiriText;
    return;
  }

  // ---- Asset, lazy-module, and translation loaders ----
  var textCache = Object.create(null);
  var jsonCache = Object.create(null);
  var modPromises = Object.create(null);
  var translationsData = null;

  function findLazyTag(rel) {
    try {
      var doc = G.document;
      if (!doc) return null;
      return doc.querySelector('script[type="text/plain"][data-oni-file="' + rel + '"]');
    } catch (e) {
      return null;
    }
  }

  function assetUrl(rel) {
    if (!rel) return "";
    rel = String(rel).replace(/^\/+/, "");
    if (/^(data:|blob:|https?:)/i.test(rel)) return rel;
    if (packUrls && packUrls[rel]) return packUrls[rel];
    if (G.__OSR_SVGS__ && G.__OSR_SVGS__[rel]) return G.__OSR_SVGS__[rel];
    var tag = findLazyTag(rel);
    if (tag && tag.getAttribute("data-oni-enc") !== "gz") {
      var enc = tag.getAttribute("data-oni-enc");
      var raw = tag.textContent || "";
      if (enc === "dataurl") return raw;
      var mime = /\.svg$/i.test(rel) ? "image/svg+xml" : /\.json$/i.test(rel) ? "application/json" : "text/plain";
      return "data:" + mime + ";charset=utf-8," + encodeURIComponent(raw);
    }
    if (G.location && G.location.protocol === "file:") {
      var col = G.OSR && G.OSR.col;
      var bu = col && col.d && col.d.settings && col.d.settings.bridgeUrl;
      if (bu && /^https?:\/\//i.test(bu)) return bu.replace(/\/+$/, "") + "/" + rel;
    }
    try {
      return new URL(rel, G.document.baseURI).href;
    } catch (e) {
      return rel;
    }
  }

  function loadText(rel) {
    rel = String(rel || "").replace(/^\/+/, "");
    if (textCache[rel] != null) return Promise.resolve(textCache[rel]);
    var tag = findLazyTag(rel);
    if (tag && tag.getAttribute("data-oni-enc") === "gz") {
      // gzip-packed in the single file: unpack once, off the parser's path.
      var bin = G.atob((tag.textContent || "").trim()), bytes = new Uint8Array(bin.length);
      for (var bi = 0; bi < bin.length; bi++) bytes[bi] = bin.charCodeAt(bi);
      return new G.Response(new G.Blob([bytes]).stream().pipeThrough(new G.DecompressionStream("gzip"))).text().then(function (txt) {
        textCache[rel] = txt;
        return txt;
      });
    }
    if (tag) {
      var val = tag.textContent || "";
      textCache[rel] = val;
      return Promise.resolve(val);
    }
    if (typeof fetch !== "function") return Promise.reject(new Error("fetch unavailable for " + rel));
    return fetch(assetUrl(rel)).then(function (r) {
      if (!r.ok) throw new Error("Failed to load " + rel + " (" + r.status + ")");
      return r.text();
    }).then(function (txt) {
      textCache[rel] = txt;
      return txt;
    });
  }

  function loadJson(rel) {
    rel = String(rel || "").replace(/^\/+/, "");
    if (jsonCache[rel] != null) return Promise.resolve(jsonCache[rel]);
    return loadText(rel).then(function (txt) {
      var parsed = JSON.parse(txt);
      jsonCache[rel] = parsed;
      return parsed;
    });
  }

  function loadModule(rel) {
    rel = String(rel || "").replace(/^\/+/, "");
    if (modPromises[rel]) return modPromises[rel];
    modPromises[rel] = loadText(rel).then(function (code) {
      var s = G.document.createElement("script");
      s.textContent = code + "\n//# sourceURL=" + rel;
      G.document.head.appendChild(s);
      return true;
    }).catch(function (err) {
      delete modPromises[rel];
      throw err;
    });
    return modPromises[rel];
  }

  // ---- Optional games pack ----
  // The games (Nook, Hexagon Land, Onigimon, Kitchen, Bento, Taiyaki store,
  // birthday) and their artwork are not part of the app. Turning them on in
  // Settings > Games downloads them once into this device's storage
  // (IndexedDB); nothing of them loads while they are off.
  var PACK_RE = /^oni\/(?:assets\/(?:games\/(?!dango\.webp$|mochi_messenger\.webp$|nook_folder\/restaurants\/(?:focus_dango|motivated_mochi)\.jpg$)|kitchen\/|ankimon\/|pokesprite\/|emojis\/|peace_logos\/|games_catalog\.json$)|modules\/(?:onigimon|onigiri_kitchen|bento_mini|nook_level|hexagon_land|taiyaki_store|birthday)\.js$|addons\.js$|games_core\.js$|onigimon_hud\.(?:js|css)$)/;
  var PACK_FLAG = "osr-games-pack", PACK_META = "__meta__";
  var packUrls = null, packLoading = null, packMeta = null;
  function isPackFile(rel) { return PACK_RE.test(String(rel || "").replace(/^\/+/, "")); }
  // The build lists the pack's files: { hash, repo, commit, root, bytes, files: [[path, size]] }.
  // Without it (the unbuilt source) the files sit beside the page.
  function packManifest() { var m = G.OSR_GAMES_PACK; return m && m.files && m.files.length ? m : null; }
  function packFlag(v) {
    try {
      if (v === undefined) return G.localStorage.getItem(PACK_FLAG) || "";
      if (v) G.localStorage.setItem(PACK_FLAG, v); else G.localStorage.removeItem(PACK_FLAG);
    } catch (e) {}
    return v || "";
  }
  function packMime(rel) {
    var ext = (/\.([a-z0-9]+)$/i.exec(rel) || [])[1] || "";
    return { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
      json: "application/json", js: "text/javascript", css: "text/css", wav: "audio/wav", mp3: "audio/mpeg" }[ext.toLowerCase()] || "application/octet-stream";
  }
  function packDb() {
    return new Promise(function (res, rej) {
      if (!G.indexedDB) return rej(new Error("This browser can't store the games pack."));
      var r = G.indexedDB.open("osr-games-pack", 1);
      r.onupgradeneeded = function () { r.result.createObjectStore("files"); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error || new Error("Could not open the games pack storage.")); };
    });
  }
  function packReadAll(db) {
    return new Promise(function (res, rej) {
      var out = {}, tx = db.transaction("files", "readonly"), req = tx.objectStore("files").openCursor();
      req.onsuccess = function () { var c = req.result; if (!c) return; out[c.key] = c.value; c.continue(); };
      tx.oncomplete = function () { db.close(); res(out); };
      tx.onerror = tx.onabort = function () { db.close(); rej(tx.error); };
    });
  }
  function packWriteAll(db, files, meta) {
    return new Promise(function (res, rej) {
      var tx = db.transaction("files", "readwrite"), st = tx.objectStore("files");
      st.clear();
      Object.keys(files).forEach(function (rel) { st.put(files[rel], rel); });
      if (meta) st.put(meta, PACK_META);
      tx.oncomplete = function () { db.close(); res(); };
      tx.onerror = tx.onabort = function () { db.close(); rej(tx.error || new Error("Not enough storage for the games pack.")); };
    });
  }
  function packChanged() {
    try { G.dispatchEvent(new CustomEvent("osr-games-pack")); } catch (e) {}
    try { G.dispatchEvent(new CustomEvent("osr-onigiri-save")); } catch (e) {}
    if (G.OSR && typeof G.OSR.refreshChrome === "function") { try { G.OSR.refreshChrome(true); } catch (e) {} }
  }
  function packLoad() {
    if (packLoading) return packLoading;
    var man = packManifest();
    var stored = man ? packDb().then(packReadAll).then(function (all) {
      var meta = all[PACK_META];
      delete all[PACK_META];
      if (!meta) { packFlag(""); throw new Error("The games pack isn't downloaded on this device yet."); }
      packMeta = meta;
      var urls = {};
      Object.keys(all).forEach(function (rel) {
        var v = all[rel], blob = v instanceof Blob ? v : new Blob([v.b], { type: v.t || packMime(rel) });
        urls[rel] = G.URL.createObjectURL(blob);
      });
      packUrls = urls;
    }) : Promise.resolve();
    packLoading = stored.then(function () { return loadModule("oni/games_core.js"); }).then(function () {
      packChanged();
      return true;
    }).catch(function (err) { packLoading = null; throw err; });
    return packLoading;
  }
  function packFetchAll(man, onProgress) {
    var files = man.files, total = man.bytes || 1, got = 0;
    var bases = [];
    if (G.location && /^https?:$/.test(G.location.protocol)) { try { bases.push(new URL(".", G.document.baseURI).href); } catch (e) {} }
    if (man.commit && man.repo) bases.push("https://raw.githubusercontent.com/" + man.repo + "/" + man.commit + "/" + (man.root || ""));
    function get(base, rel) {
      return fetch(base + rel, { cache: "no-store" }).then(function (r) {
        if (!r.ok) throw new Error("Could not download " + rel + " (" + r.status + ")");
        return r.arrayBuffer();
      }).then(function (buf) { return new Blob([buf], { type: packMime(rel) }); });
    }
    // The first source whose games_core.js really is the pack's (a server
    // may answer any path with its own page) serves all of the files.
    var probe = "oni/games_core.js";
    function pick(i) {
      if (i >= bases.length) return Promise.reject(new Error("Couldn't reach the games pack. Check you're online, or import the pack file from the release page."));
      return get(bases[i], probe).then(function (b) {
        return b.text().then(function (t) {
          if (t.indexOf("_games") < 0 || t.indexOf("<html") >= 0) throw new Error("not the pack");
          return { base: bases[i], first: b };
        });
      }).catch(function () { return pick(i + 1); });
    }
    return pick(0).then(function (src) {
      var out = {}, next = 0, rest = files.filter(function (f) { return f[0] !== probe; });
      out[probe] = src.first;
      got += src.first.size;
      if (onProgress) onProgress(got / total);
      function worker() {
        if (next >= rest.length) return Promise.resolve();
        var f = rest[next++];
        return get(src.base, f[0]).catch(function () { return get(src.base, f[0]); }).then(function (b) {
          out[f[0]] = b;
          got += f[1] || b.size;
          if (onProgress) onProgress(Math.min(1, got / total));
          return worker();
        });
      }
      var pool = [];
      for (var k = 0; k < 6; k++) pool.push(worker());
      return Promise.all(pool).then(function () { return out; });
    });
  }
  // Stored as bytes, not Blobs: WebKit can't keep Blobs in IndexedDB in
  // some contexts (private windows, some web views).
  function packStore(files, hash) {
    var rels = Object.keys(files), plain = {};
    return Promise.all(rels.map(function (rel) {
      return (files[rel].arrayBuffer ? files[rel].arrayBuffer() : new G.Response(files[rel]).arrayBuffer()).then(function (b) { plain[rel] = { t: files[rel].type || packMime(rel), b: b }; });
    })).then(packDb).then(function (db) { return packWriteAll(db, plain, { hash: hash || "", at: Date.now() }); }).then(function () {
      var first = !packUrls && !packLoading;
      packFlag("on");
      // A pack already running keeps going; the new copy is used next launch.
      return first ? packLoad() : true;
    });
  }
  function offerPack() {
    var man = packManifest();
    var m = showModal({ title: "Games are an optional download", subtitle: man ? "About " + Math.max(1, Math.round(man.bytes / 1048576)) + " MB" : "" });
    if (!m) return;
    var doc = m.doc, p = doc.createElement("p");
    p.style.cssText = "margin:0 0 14px;line-height:1.55;font-size:14px;";
    p.textContent = "Nook Level, Hexagon Land, Onigimon, Onigiri Kitchen and the other games are kept out of Neurogenesis so it opens quickly. Turn them on in Settings > Games to download them to this device.";
    var b = doc.createElement("button");
    b.type = "button"; b.className = "oni-m-btn"; b.textContent = "Open Games settings";
    b.onclick = function () { m.close(); openSettingsPage("gamification"); };
    m.body.appendChild(p); m.body.appendChild(b);
  }
  function osrWarn(m) { try { if (G.osrTrace) G.osrTrace(m); else console.warn(m); } catch (e) {} }
  var pack = {
    isPackFile: isPackFile,
    on: function () { return packFlag() === "on"; },
    installed: function () { var f = packFlag(); return f === "on" || f === "off"; },
    loaded: function () { return !!(G.OSROnigiri && G.OSROnigiri._games); },
    // The downloaded copy is older than this version of the app.
    stale: function () { var man = packManifest(); return !!(man && packMeta && packMeta.hash !== man.hash); },
    size: function () { var man = packManifest(); return man ? man.bytes : 0; },
    ready: function () { return pack.on() ? packLoad() : Promise.reject(new Error("The games pack is off.")); },
    download: function (onProgress) {
      var man = packManifest();
      if (!man) { packFlag("on"); return packLoad(); }
      return packFetchAll(man, onProgress).then(function (files) { return packStore(files, man.hash); });
    },
    // A .osrpack file (from the release page): gzip of
    // { format: "socrates-games-pack", hash, files: { path: base64 } }.
    importFile: function (file) {
      if (!G.DecompressionStream) return Promise.reject(new Error("This browser can't open pack files."));
      return new G.Response(file.stream().pipeThrough(new G.DecompressionStream("gzip"))).text().then(function (txt) {
        var data = JSON.parse(txt);
        if (!data || data.format !== "socrates-games-pack" || !data.files) throw new Error("That isn't a Neurogenesis games pack file.");
        var files = {};
        Object.keys(data.files).forEach(function (rel) {
          if (!isPackFile(rel)) return;
          var bin = G.atob(data.files[rel]), u8 = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          files[rel] = new Blob([u8], { type: packMime(rel) });
        });
        if (!files["oni/games_core.js"]) throw new Error("That pack file is incomplete.");
        return packStore(files, data.hash);
      });
    },
    enable: function (onProgress) {
      if (pack.installed() && (packUrls || !packManifest() || packFlag() === "off")) {
        packFlag("on");
        return packLoad().catch(function () { return pack.download(onProgress); });
      }
      return pack.download(onProgress);
    },
    disable: function () { packFlag(pack.installed() ? "off" : ""); packChanged(); },
    remove: function () {
      packFlag("");
      var urls = packUrls; packUrls = null; packMeta = null;
      if (urls) Object.keys(urls).forEach(function (k) { try { G.URL.revokeObjectURL(urls[k]); } catch (e) {} });
      return packDb().then(function (db) { return packWriteAll(db, {}, null); }).catch(function () {}).then(packChanged);
    },
    // Load pack styles and scripts into a screen (frame or inline page).
    injectScreen: function (W, rels) {
      if (!pack.on()) return Promise.resolve(false);
      return packLoad().then(function () {
        return Promise.all(rels.map(function (rel) { return loadText(rel); }));
      }).then(function (texts) {
        var D = W.document;
        if (!D || !D.body) return false;
        rels.forEach(function (rel, i) {
          var id = "osr-pack-" + rel.replace(/[^a-z0-9]+/gi, "-");
          if (D.getElementById(id)) return;
          var el;
          if (/\.css$/.test(rel)) { el = D.createElement("style"); el.textContent = texts[i]; (D.head || D.body).appendChild(el); }
          else { el = D.createElement("script"); el.dataset.osrPage = "1"; el.textContent = texts[i] + "\n//# sourceURL=" + rel; D.body.appendChild(el); }
          el.id = id;
        });
        return true;
      });
    },
    offer: offerPack
  };

  // ---- Deep defaults mirroring 1011095603/core/config.py (excluding other themes / Qt-only) ----
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function defaultState() {
    return {
      userName: "USER",
      userBirthday: "",
      profile_bio: "",
      studyMusicUrl: "",
      statsTitle: "Welcome to Onigiri!",
      studyNowText: "Study Now",
      hideWelcomeMessage: false,
      hideDeckCounts: false,
      hideNativeHeaderAndBottomBar: true,
      flowMode: false,
      maxHide: false,
      fullHideMode: false,
      hideMacTitleBar: false,
      sidebarCollapsed: false,
      sidebarPosition: "left",
      showCongratsProfileBar: true,
      showOverviewProfileBar: true,
      showNextLearningCardNoticeOnCongrats: true,
      showNextLearningCardNoticeOnOverview: true,
      congratsMessage: "Congratulations! You have finished this deck for now.",
      language: "English (Default)",
      onigiriThemeMode: "system",
      activeThemeName: "",
      colors: { light: {}, dark: {} },
      userThemes: [],
      profileStyle: "ring",
      profileDynamicMode: true,
      profilePictureMode: "image",
      profilePictureContentType: "image",
      profilePictureLetter: "U",
      profilePictureIcon: "person.svg",
      profilePictureFileName: "",
      profilePictureDataLight: "",
      profilePictureDataDark: "",
      profilePictureColorLight: "#cbd5e1",
      profilePictureColorDark: "#475569",
      profileRingColorLight: "#0077c8",
      profileRingColorDark: "#38bdf8",
      profileNameFont: "sync",
      profileNameSize: 15,
      profileNameColorLight: "",
      profileNameColorDark: "",
      profileLevelFont: "sync",
      profileLevelSize: 11,
      profileLevelColorLight: "",
      profileLevelColorDark: "",
      profileLevelBarMode: "accent",
      profileLevelBarCustomColor: "#0077c8",
      profileBgMode: "color",
      profileBgColorLight: "",
      profileBgColorDark: "",
      profileBgImage: "",
      profileBgBlur: 0,
      profileBgOpacity: 100,
      profilePageBgMode: "color",
      profilePageBgLight1: "",
      profilePageBgLight2: "",
      profilePageBgDark1: "",
      profilePageBgDark2: "",
      profileSidebarCoverImage: "",
      onigiriProfilePanel: {
        show_active_cards: true,
        show_today_stats: true,
        show_weekly_chart: true,
        show_nook_level: true,
        show_hexagon_land: true,
        show_onigimon_hp: true
      },
      gallery: {
        profile: [],
        profile_bg: [],
        main_bg: [],
        sidebar_bg: [],
        reviewer_bg: []
      },
      profile_level_game: "nook",
      g_nook_profile_bar: false,
      g_nook_profile_page: true,
      onigiri_reviewer_notification_mode: "classic",
      onigiri_reviewer_notification_position: "top-center",
      onigiri_notification_duration_ms: 5200,
      onigiri_reviewer_silent_notifications: false,
      onigiri_reviewer_flag_icons: {},
      things_theme: {
        density: "comfortable",
        sidebar_nav: true,
        sidebar_hero: true,
        sidebar_hero_stat: "all",
        sidebar_donut: true,
        sidebar_tasks: true,
        sidebar_progress: true,
        show_review_chart: true,
        show_today: true,
        show_streak: true,
        show_heatmap: true,
        heatmap_particles: true,
        heatmap_color: "",
        weekly_reviews_color: "",
        progress_color: "",
        background_light: "",
        background_dark: "",
        sidebar_background_light: "",
        sidebar_background_dark: "",
        background_image: "",
        active_cards_colors: {
          new: "#55a8ee",
          learning: "#ffd33d",
          relearning: "#eb3f70",
          young: "#6fc66f",
          mature: "#78b8b4"
        },
        surface_effects: {
          sidebar: { opacity: 100, blur: 0 },
          deck: { opacity: 100, blur: 0 },
          widgets: { opacity: 100, blur: 0 }
        },
        advanced_stats: false,
        deck_tree_startup: "remember",
        deck_drag_move: true,
        skip_overview: false,
        cmdk: true,
        click_to_reveal: true,
        press_feedback: true,
        reviewer_card_styling: false,
        show_progress: true,
        reviewer_card_width: "medium",
        reviewer_font_size: "medium",
        reviewer_progress_bar_colors: { enabled: false, fg: "#2386d8", bg: "" },
        reviewer_bottom_bar_colors: { enabled: false, bg: "", fg: "" }
      },
      reviewer_dock: {
        enabled: false,
        mode: "off",
        show_flags: false,
        show_more: false,
        show_tutor: false,
        show_edit: false,
        show_pomodoro: false
      },
      restaurant_level: {
        enabled: false,
        difficulty: "Apprendice",
        notifications_enabled: true,
        name: "Nook Level",
        level: 0,
        total_xp: 0,
        taiyaki_coins: 0,
        owned_items: ["default"],
        current_theme_id: "default",
        chip_bg_color: "",
        chip_fg_color: "",
        chip_progress_color: "",
        dynamic_chip_colors: false,
        daily_special: {
          date: "",
          target: 50,
          progress: 0,
          completed: false,
          notified50: false,
          notified75: false,
          difficulty: "medium"
        }
      },
      onigimon: {
        enabled: false,
        difficulty: "pikachu",
        tone: "herdier",
        notifications_enabled: true,
        show_reviewer_hud: true,
        sprite_motion: "static",
        scenario: "oni/assets/games/onigimon/scenarios/nature/default.jpg",
        active_companion_id: "",
        nickname: "",
        companions: {},
        inventory: {
          berry_cheri: 3,
          berry_oran: 3,
          berry_sitrus: 2,
          poke_candies: 2,
          pokeballs: 5
        },
        star_pieces: 0,
        comet_shards: 0,
        reviews_since_reward: 0,
        today_review_count: 0,
        current_streak: 0,
        last_study_day: "",
        last_decay_day: "",
        last_daily_gift_day: "",
        last_market_gift_day: "",
        market_day: "",
        market_items: [],
        last_message: "",
        last_action: "",
        play_uses_today: 0,
        play_uses_day: ""
      },
      hexagon_land: {
        enabled: false,
        notifications_enabled: true,
        island_name: "Hexagon Land",
        hex_coins: 45,
        pending_hex_coins: 0,
        hex_coin_fraction: 0,
        keys_of_the_island: false,
        today_reviews: 0,
        last_study_day: "",
        streak: 0,
        tiles: {
          "0,0": { terrain: "grass", spots: { center: { category: "building", item: "house" }, bottom: { category: "inhabitant", item: "onigiri_san" } } },
          "1,0": { terrain: "grass", spots: { center: { category: "decor", item: "tree" } } },
          "0,1": { terrain: "flower", spots: {} },
          "-1,1": { terrain: "water", spots: {} },
          "-1,0": { terrain: "grass", spots: { center: { category: "decor", item: "bush" } } },
          "0,-1": { terrain: "forest", spots: {} },
          "1,-1": { terrain: "sand", spots: {} }
        },
        owned_items: ["terrain:grass", "terrain:sand", "terrain:forest", "terrain:water", "terrain:flower", "decor:tree", "decor:bush", "building:house", "inhabitant:onigiri_san"],
        last_message: ""
      },
      focus_dango: {
        enabled: false,
        self_sabotage: false,
        pin: "",
        messages: [
          "Almost there — stay locked in for just a few more cards.",
          "Your future self is cheering for this focus streak.",
          "Finish this session before stepping away!",
          "Deep focus compounds faster than cramming."
        ]
      },
      mochi_messages: {
        enabled: false,
        interval: 15,
        counter: 0,
        messages: [
          "Deep breath — steady progress beats rushing.",
          "Every recall trace you rebuild today saves minutes next week.",
          "Stay curious about the 'why', not just the answer.",
          "One card at a time. You are doing great.",
          "Small daily consistency builds unstoppable memory.",
          "Notice what almost tripped you up — that is where learning happens.",
          "Keep going — your future exam self thanks you!"
        ],
        history: []
      },
      pomodoro: {
        work_minutes: 25,
        short_break_minutes: 5,
        long_break_minutes: 15,
        long_break_interval: 4,
        auto_start_breaks: false,
        auto_start_work: false,
        sound_enabled: true,
        start_sound: "soft_start",
        end_sound: "soft_bell",
        volume: 0.7,
        show_reviewer_chip: false
      },
      hashi_notes: {
        items: [],
        sort: "updated",
        view: "grid"
      },
      prep_station: {
        plans: []
      },
      communications: {
        read_ids: [],
        redeemed_codes: [],
        last_birthday_year: 0
      },
      addons: {
        installed: {}
      },
      lastStudyDay: "",
      activeTab: "profile"
    };
  }

  function mergeDeep(target, src) {
    if (!src || typeof src !== "object" || Array.isArray(src)) return target;
    Object.keys(src).forEach(function (k) {
      var sv = src[k];
      var tv = target[k];
      if (sv && typeof sv === "object" && !Array.isArray(sv) && tv && typeof tv === "object" && !Array.isArray(tv)) {
        mergeDeep(tv, sv);
      } else if (sv !== undefined) {
        target[k] = sv;
      }
    });
    return target;
  }

  function ensureStore() {
    var col = G.OSR && G.OSR.col;
    var d = col && col.d;
    if (!d) return defaultState();
    d.settings = d.settings || {};
    if (!d.settings.onigiriExt) {
      d.settings.onigiriExt = defaultState();
    } else if (!d.settings.onigiriExt._hydrated) {
      var def = defaultState();
      mergeDeep(def, d.settings.onigiriExt);
      d.settings.onigiriExt = def;
    }
    d.settings.onigiriExt._hydrated = true;
    return d.settings.onigiriExt;
  }

  // Inside onReview every game's save collapses into one save and one chrome refresh.
  var batch = null;
  function touchAndSave(immediate) {
    if (batch) { batch.pending = true; batch.immediate = batch.immediate || !!immediate; return; }
    var col = G.OSR && G.OSR.col;
    if (col) {
      if (col.touchView) col.touchView(); else col.touch();
      if (G.OSRStore) {
        if (immediate && G.OSRStore.flush) G.OSRStore.flush(col);
        else if (G.OSRStore.save) G.OSRStore.save(col, true);
        else G.OSRStore.saveAll(col);
      }
    }
    try { G.dispatchEvent(new CustomEvent("osr-onigiri-save")); } catch (e) {}
    if (G.OSR && typeof G.OSR.refreshChrome === "function") {
      try { G.OSR.refreshChrome(true); } catch (e) {}
    }
  }

  function todayIso() {
    var now = new Date();
    var y = now.getFullYear();
    var m = String(now.getMonth() + 1).padStart(2, "0");
    var d = String(now.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function notify(payload) {
    var s = ensureStore();
    if (s.onigiri_reviewer_silent_notifications) return;
    // callers use either {name, description} or {title, body}: the card reads the first
    payload = Object.assign({}, payload || {});
    if (!payload.name && payload.title) payload.name = payload.title;
    if (!payload.description && payload.body) payload.description = payload.body;
    if (!payload.icon && payload.emoji) payload.icon = payload.emoji;
    // the notification code and its CSS live in the screen showing, not always in this page
    var N = (G.OSR && G.OSR.win && G.OSR.win.OnigiriNotifications) || G.OnigiriNotifications;
    if (N && typeof N.show === "function") {
      N.show(payload);
    } else if (G.OSR && G.OSR.toast && payload && (payload.description || payload.name)) {
      G.OSR.toast((payload.name ? payload.name + ": " : "") + (payload.description || ""));
    }
  }

  // ---- Language & Localization ----
  var LANG_CODES = {
    "English (Default)": "en",
    "Português": "pt-BR", "Español": "es-ES",
    "Português (Brasil)": "pt-BR",
    "Español (España)": "es-ES",
    "简体中文": "zh-CN",
    "日本語": "ja-JP",
    "Français": "fr-FR",
    "한국어": "ko-KR",
    "Deutsch": "de-DE"
  };

  var loadedLangs = Object.create(null);

  function ensureTranslations(forceLang) {
    var s = ensureStore();
    var code = LANG_CODES[forceLang || s.language] || "en";
    if (code === "en") {
      return Promise.resolve(translationsData || { languages: [], translations: { en: {} } });
    }
    if (!translationsData) {
      var shared = G.OSRHostWin && G.OSRHostWin.__osrTranslationsData;
      if (shared) translationsData = shared;
      else translationsData = { languages: Object.keys(LANG_CODES), translations: { en: {} } };
    }
    if (G.OSRHostWin) G.OSRHostWin.__osrTranslationsData = translationsData;
    if (loadedLangs[code] || (translationsData.translations && translationsData.translations[code])) {
      loadedLangs[code] = true;
      return Promise.resolve(translationsData);
    }
    return loadJson("oni/assets/i18n/" + code + ".json").then(function (tbl) {
      translationsData.translations[code] = tbl || {};
      loadedLangs[code] = true;
      return translationsData;
    }).catch(function () {
      return loadJson("oni/assets/translations.json").then(function (d) {
        translationsData = d;
        if (G.OSRHostWin) G.OSRHostWin.__osrTranslationsData = translationsData;
        loadedLangs[code] = true;
        return d;
      }).catch(function () {
        return translationsData;
      });
    });
  }

  function tr(key, fallback) {
    var s = ensureStore();
    var code = LANG_CODES[s.language] || "en";
    var raw = String(key || "");
    var norm = raw.trim().toLowerCase().replace(/\s+/g, "_");
    if (translationsData && translationsData.translations) {
      var tbl = translationsData.translations[code] || {};
      if (tbl[raw]) return tbl[raw];
      if (norm && tbl[norm]) return tbl[norm];
      var en = translationsData.translations.en || {};
      if (en[raw]) return en[raw];
      if (norm && en[norm]) return en[norm];
    }
    if (G.__osrBaseOnigiriText) {
      var b = G.__osrBaseOnigiriText(raw);
      if (b && b !== raw) return b;
    }
    return fallback != null ? fallback : raw;
  }

  // Expose synchronous tr helper; also keep existing onigiriText working seamlessly
  if (typeof G.onigiriText === "function" && !G.__osrBaseOnigiriText) {
    G.__osrBaseOnigiriText = G.onigiriText;
  }
  G.onigiriText = function (key, fallback) { return tr(key, fallback); };


  // ============================================================
  // 4. FOCUS DANGO & MOCHI MESSAGES
  // ============================================================
  var focusExitAttempts = 0;
  var focusDango = {
    resetSession: function () { focusExitAttempts = 0; },
    pickMessage: function () {
      var msgs = ensureStore().focus_dango.messages || [];
      return msgs.length ? msgs[Math.floor(Math.random() * msgs.length)] : "Stay focused — finish your review session!";
    },
    checkExit: function () {
      var fd = ensureStore().focus_dango;
      if (!fd.enabled) return { allow: true };
      // cards still to study in the session's deck (there is no review.queue)
      var R = G.OSR && G.OSR.review, hasDue = false;
      if (R && R.card) {
        try { var ct = G.OSR.col.counts(R.did) || {}; hasDue = (ct.new || 0) + (ct.learn || 0) + (ct.review || 0) > 0 || !!R.custom; } catch (e) { hasDue = true; }
      }
      if (!hasDue) return { allow: true };
      focusExitAttempts++;
      if (!fd.self_sabotage && focusExitAttempts >= 3) {
        focusExitAttempts = 0;
        return { allow: true };
      }
      return {
        allow: false,
        strict: !!fd.self_sabotage,
        hasPin: !!(fd.pin && /^\d{6}$/.test(fd.pin)),
        attemptsLeft: fd.self_sabotage ? 0 : Math.max(0, 3 - focusExitAttempts),
        message: this.pickMessage()
      };
    },
    verifyPin: function (pin) {
      var fd = ensureStore().focus_dango;
      if (!fd.pin || String(pin || "").trim() === String(fd.pin)) {
        focusExitAttempts = 0;
        return true;
      }
      return false;
    }
  };

  var mochi = {
    triggerMessage: function (silentToast) {
      var mm = ensureStore().mochi_messages;
      var pool = mm.messages && mm.messages.length ? mm.messages : ["Keep going!"];
      var msg = pool[Math.floor(Math.random() * pool.length)];
      mm.history = [{ text: msg, at: Date.now() }].concat(mm.history || []).slice(0, 30);
      if (!silentToast) {
        notify({ id: "mochi_message", variant: "mochi", name: tr("mochi_messages_title", "Mochi"), description: msg, iconImage: assetUrl("oni/assets/games/mochi_messenger.webp") });
      }
      touchAndSave();
      return msg;
    },
    onReview: function () {
      var mm = ensureStore().mochi_messages;
      if (!mm.enabled) return null;
      var interval = Math.max(1, Math.round(Number(mm.interval) || 15));
      mm.counter = (mm.counter || 0) + 1;
      if (mm.counter >= interval) {
        mm.counter = 0;
        return this.triggerMessage(false);
      }
      return null;
    }
  };

  // ============================================================
  // 5. COMMUNICATIONS & BIRTHDAY + REWARDS
  // ============================================================
  var BUILTIN_ANNOUNCEMENTS = [
    {
      id: "onigiri-socrates-welcome",
      title: "Welcome to Onigiri inside Neurogenesis",
      category: "Release",
      date: "2026-12-15",
      body: "All Onigiri features — Nook Level, Hexagon Land, Onigimon, Focus Dango, Mochi Messages, Pomodoro, Hashi Notes, Prep Station, and Onigiri Settings — now run natively in the Neurogenesis HTML app."
    },
    {
      id: "ankimon-bridge-hint",
      title: "Unlock Onigimon & Onigiri Kitchen via Add-ons",
      category: "Extensions",
      date: "2026-12-15",
      body: "Open Settings > Add-ons & Extensions to import your real Ankimon collection from Anki, upload an .ankiaddon zip, or install the compatible Starter Pack directly."
    }
  ];
  var REWARD_CODES = {
    "ONIGIRI-WELCOME": { taiyaki_coins: 150, hex_coins: 120, label: "Welcome Bento Gift" },
    "TAIYAKI-100": { taiyaki_coins: 100, hex_coins: 50, label: "Warm Taiyaki Bundle" },
    "HEXAGON-ISLE": { taiyaki_coins: 50, hex_coins: 200, label: "Explorer Compass Gift" }
  };

  var comms = {
    list: function () {
      var readSet = new Set(ensureStore().communications.read_ids || []);
      return BUILTIN_ANNOUNCEMENTS.map(function (a) {
        return Object.assign({}, a, { read: readSet.has(a.id) });
      });
    },
    unreadCount: function () {
      return this.list().filter(function (a) { return !a.read; }).length;
    },
    markRead: function (id) {
      var c = ensureStore().communications;
      if (c.read_ids.indexOf(id) < 0) c.read_ids.push(id);
      touchAndSave(true);
    },
    redeem: function (code) {
      var clean = String(code || "").trim().toUpperCase();
      if (!clean) return { ok: false, error: "Enter a reward code." };
      var reward = REWARD_CODES[clean];
      if (!reward) return { ok: false, error: "Unrecognized reward code. Try ONIGIRI-WELCOME." };
      var s = ensureStore();
      if ((s.communications.redeemed_codes || []).indexOf(clean) >= 0) {
        return { ok: false, error: "This code has already been redeemed." };
      }
      s.communications.redeemed_codes.push(clean);
      s.restaurant_level.taiyaki_coins = (s.restaurant_level.taiyaki_coins || 0) + (reward.taiyaki_coins || 0);
      s.hexagon_land.hex_coins = (s.hexagon_land.hex_coins || 0) + (reward.hex_coins || 0);
      touchAndSave(true);
      return { ok: true, reward: reward };
    },
    isBirthdayToday: function () {
      var bday = String(ensureStore().userBirthday || "").trim();
      var m = /^(?:\d{4}-)?(\d{2}-\d{2})$/.exec(bday);
      if (!m) return false;
      var today = todayIso();
      return m[1] === today.slice(5);
    }
  };

  // ============================================================
  // 6. POMODORO + 7 WEB AUDIO TONE PAIRS
  // ============================================================
  var TONE_PAIRS = [
    ["soft_bell", "Soft Bell", "soft_start", "soft_bell"],
    ["classic_chime", "Classic Chime", "classic_chime_start", "classic_chime"],
    ["bamboo", "Bamboo", "bamboo_start", "bamboo_end"],
    ["glass", "Glass", "glass_start", "glass_end"],
    ["digital", "Digital", "digital_start", "digital_end"],
    ["warm_keys", "Warm Keys", "warm_keys_start", "warm_keys_end"],
    ["singing_bowl", "Singing Bowl", "singing_bowl_start", "singing_bowl_end"]
  ];

  var TONE_RECIPES = {
    soft_start:         [{ f: 528, t: 0, d: 0.25, w: "sine" }, { f: 660, t: 0.14, d: 0.35, w: "sine" }],
    soft_bell:          [{ f: 660, t: 0, d: 0.30, w: "sine" }, { f: 528, t: 0.16, d: 0.45, w: "sine" }],
    classic_chime_start:[{ f: 440, t: 0, d: 0.22, w: "triangle" }, { f: 554, t: 0.12, d: 0.28, w: "triangle" }, { f: 659, t: 0.24, d: 0.36, w: "triangle" }],
    classic_chime:      [{ f: 659, t: 0, d: 0.22, w: "triangle" }, { f: 554, t: 0.14, d: 0.26, w: "triangle" }, { f: 440, t: 0.28, d: 0.44, w: "triangle" }],
    bamboo_start:       [{ f: 392, t: 0, d: 0.10, w: "triangle" }, { f: 523, t: 0.11, d: 0.14, w: "triangle" }],
    bamboo_end:         [{ f: 523, t: 0, d: 0.10, w: "triangle" }, { f: 392, t: 0.12, d: 0.18, w: "triangle" }],
    glass_start:        [{ f: 880, t: 0, d: 0.30, w: "sine" }, { f: 1175, t: 0.10, d: 0.40, w: "sine" }],
    glass_end:          [{ f: 1046, t: 0, d: 0.30, w: "sine" }, { f: 784, t: 0.16, d: 0.45, w: "sine" }],
    digital_start:      [{ f: 740, t: 0, d: 0.08, w: "square" }, { f: 988, t: 0.11, d: 0.10, w: "square" }],
    digital_end:        [{ f: 988, t: 0, d: 0.08, w: "square" }, { f: 988, t: 0.13, d: 0.08, w: "square" }, { f: 740, t: 0.26, d: 0.16, w: "square" }],
    warm_keys_start:    [{ f: 294, t: 0, d: 0.24, w: "sine" }, { f: 440, t: 0.12, d: 0.30, w: "sine" }],
    warm_keys_end:      [{ f: 440, t: 0, d: 0.24, w: "sine" }, { f: 330, t: 0.14, d: 0.38, w: "sine" }],
    singing_bowl_start: [{ f: 256, t: 0, d: 0.90, w: "sine" }, { f: 512, t: 0.02, d: 0.70, w: "sine" }],
    singing_bowl_end:   [{ f: 256, t: 0, d: 1.10, w: "sine" }, { f: 384, t: 0.04, d: 0.90, w: "sine" }]
  };

  function playTone(key, volume) {
    var cfg = ensureStore().pomodoro;
    if (volume == null) volume = cfg.volume != null ? Number(cfg.volume) : 0.7;
    if (!cfg.sound_enabled && volume == null) return false;
    var notes = TONE_RECIPES[key] || TONE_RECIPES.soft_bell;
    try {
      var Ctx = G.AudioContext || G.webkitAudioContext;
      if (!Ctx) return false;
      var ctx = new Ctx();
      var base = ctx.currentTime + 0.02;
      notes.forEach(function (n) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = n.w || "sine";
        osc.frequency.setValueAtTime(n.f, base + n.t);
        gain.gain.setValueAtTime(0.0001, base + n.t);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.01, Math.min(0.45, volume * 0.35)), base + n.t + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, base + n.t + n.d);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(base + n.t);
        osc.stop(base + n.t + n.d + 0.03);
      });
      setTimeout(function () { try { ctx.close(); } catch (e) {} }, 1800);
      return true;
    } catch (e) {
      return false;
    }
  }

  var pomoRuntime = {
    phase: "idle", // idle | work | short_break | long_break
    running: false,
    remainingSec: 25 * 60,
    completedCycles: 0,
    timerId: null
  };
  var pomoListeners = [];

  function emitPomo() {
    var st = pomodoro.state();
    pomoListeners.forEach(function (fn) { try { fn(st); } catch (e) {} });
  }

  function pomoDurationFor(phase) {
    var cfg = ensureStore().pomodoro;
    if (phase === "short_break") return Math.max(1, Number(cfg.short_break_minutes) || 5) * 60;
    if (phase === "long_break") return Math.max(1, Number(cfg.long_break_minutes) || 15) * 60;
    return Math.max(1, Number(cfg.work_minutes) || 25) * 60;
  }

  function advancePomoPhase(notifyUser) {
    var cfg = ensureStore().pomodoro;
    if (pomoRuntime.phase === "work") {
      pomoRuntime.completedCycles++;
      var isLong = pomoRuntime.completedCycles % Math.max(1, Number(cfg.long_break_interval) || 4) === 0;
      pomoRuntime.phase = isLong ? "long_break" : "short_break";
      pomoRuntime.remainingSec = pomoDurationFor(pomoRuntime.phase);
      pomoRuntime.running = !!cfg.auto_start_breaks;
      if (cfg.sound_enabled !== false) playTone(cfg.end_sound || "soft_bell", cfg.volume);
      if (notifyUser) notify({ id: "pomodoro_break", name: isLong ? "Long Break" : "Short Break", description: "Work interval finished — time to rest!" });
    } else {
      pomoRuntime.phase = "work";
      pomoRuntime.remainingSec = pomoDurationFor("work");
      pomoRuntime.running = !!cfg.auto_start_work;
      if (cfg.sound_enabled !== false) playTone(cfg.start_sound || "soft_start", cfg.volume);
      if (notifyUser) notify({ id: "pomodoro_work", name: "Focus Session", description: "Ready for your next focus sprint!" });
    }
    if (!pomoRuntime.running && pomoRuntime.timerId) {
      clearInterval(pomoRuntime.timerId);
      pomoRuntime.timerId = null;
    }
    emitPomo();
  }

  var pomodoro = {
    TONE_PAIRS: TONE_PAIRS,
    playTone: playTone,
    onChange: function (fn) { pomoListeners.push(fn); return function () { pomoListeners = pomoListeners.filter(function (x) { return x !== fn; }); }; },
    state: function () {
      var cfg = ensureStore().pomodoro;
      var rem = pomoRuntime.phase === "idle" ? pomoDurationFor("work") : pomoRuntime.remainingSec;
      var mins = Math.floor(rem / 60), secs = rem % 60;
      return {
        phase: pomoRuntime.phase,
        running: pomoRuntime.running,
        remainingSec: rem,
        formatted: String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0"),
        completedCycles: pomoRuntime.completedCycles,
        config: clone(cfg)
      };
    },
    start: function (phase) {
      var cfg = ensureStore().pomodoro;
      if (phase && phase !== pomoRuntime.phase) {
        pomoRuntime.phase = phase;
        pomoRuntime.remainingSec = pomoDurationFor(phase);
      } else if (pomoRuntime.phase === "idle") {
        pomoRuntime.phase = "work";
        pomoRuntime.remainingSec = pomoDurationFor("work");
      }
      if (!pomoRuntime.running) {
        pomoRuntime.running = true;
        if (cfg.sound_enabled !== false) playTone(cfg.start_sound || "soft_start", cfg.volume);
        if (!pomoRuntime.timerId) {
          pomoRuntime.timerId = setInterval(function () { pomodoro.tick(1); }, 1000);
        }
      }
      emitPomo();
    },
    pause: function () {
      pomoRuntime.running = false;
      if (pomoRuntime.timerId) { clearInterval(pomoRuntime.timerId); pomoRuntime.timerId = null; }
      emitPomo();
    },
    reset: function () {
      this.pause();
      pomoRuntime.phase = "idle";
      pomoRuntime.remainingSec = pomoDurationFor("work");
      emitPomo();
    },
    skip: function () {
      advancePomoPhase(false);
    },
    tick: function (sec) {
      if (!pomoRuntime.running) return;
      pomoRuntime.remainingSec = Math.max(0, pomoRuntime.remainingSec - (sec || 1));
      if (pomoRuntime.remainingSec <= 0) {
        advancePomoPhase(true);
      } else {
        emitPomo();
      }
    }
  };

  // ============================================================
  // 7. HASHI NOTES (1:1 study_tools/hashi_notes.py)
  // ============================================================
  var hashi = {
    list: function (opts) {
      opts = opts || {};
      var hn = ensureStore().hashi_notes;
      var q = String(opts.query || "").trim().toLowerCase();
      var wantTrash = !!opts.trash;
      var items = (hn.items || []).filter(function (n) {
        if (!!n.trashed !== wantTrash) return false;
        if (q) {
          var hay = ((n.title || "") + " " + (n.body || "") + " " + (n.deck || "") + " " + (n.cardFront || "")).toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });
      items.sort(function (a, b) {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
      return items;
    },
    save: function (note) {
      var hn = ensureStore().hashi_notes;
      var now = Date.now();
      var id = note.id || ("hn_" + now + "_" + Math.floor(Math.random() * 1000));
      var existing = hn.items.find(function (x) { return x.id === id; });
      if (existing) {
        Object.assign(existing, note, { id: id, updatedAt: now });
      } else {
        existing = Object.assign({ id: id, title: "", body: "", color: "#fff8dc", pinned: false, trashed: false, deck: "", cardId: null, cardFront: "", createdAt: now, updatedAt: now }, note, { id: id, updatedAt: now });
        hn.items.unshift(existing);
      }
      touchAndSave(true);
      return existing;
    },
    trash: function (id) {
      var n = ensureStore().hashi_notes.items.find(function (x) { return x.id === id; });
      if (n) { n.trashed = true; n.updatedAt = Date.now(); touchAndSave(true); }
    },
    restore: function (id) {
      var n = ensureStore().hashi_notes.items.find(function (x) { return x.id === id; });
      if (n) { n.trashed = false; n.updatedAt = Date.now(); touchAndSave(true); }
    },
    remove: function (id) {
      var hn = ensureStore().hashi_notes;
      hn.items = hn.items.filter(function (x) { return x.id !== id; });
      touchAndSave(true);
    }
  };

  // ============================================================
  // 8. PREP STATION FSRS MATH (1:1 study_tools/prep_station_math.py)
  // ============================================================
  var DEFAULT_FSRS_DECAY = 0.1542;
  var DEFAULT_FSRS_W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, DEFAULT_FSRS_DECAY];

  function projectDeck(did, targetDateStr, desiredRetention) {
    var col = G.OSR && G.OSR.col;
    var rTarget = Math.max(0.70, Math.min(0.99, Number(desiredRetention || 0.90)));
    var targetMs = Date.parse(targetDateStr + "T23:59:59");
    var daysLeft = Number.isFinite(targetMs) ? Math.max(1, Math.ceil((targetMs - Date.now()) / 86400000)) : 30;
    if (!col) return { daysLeft: daysLeft, total: 0, mature: 0, newCards: 0, dueReviews: 0, reviewsNeeded: 0, dailyPace: 0 };
    var sub = did ? col.subtreeIds(Number(did)) : null;
    var cards = col.d.cards.filter(function (c) { return !sub || sub[c.did] || (c.odid && sub[c.odid]); });
    var total = cards.length, mature = 0, newCards = 0, young = 0;
    var reviewsNeeded = 0;
    var factor = 1 / rTarget;
    cards.forEach(function (c) {
      if (c.queue === -1) return;
      if (c.type === 0) {
        newCards++;
        // Approximate FSRS Good-path steps to reach >= 21d maturity: ~3.2 successful reviews scaled by 1/R
        reviewsNeeded += 3.2 * factor;
      } else if ((c.ivl || 0) >= 21) {
        mature++;
        var estMaint = Math.max(0, Math.floor(daysLeft / Math.max(21, c.ivl || 21)));
        reviewsNeeded += estMaint * factor;
      } else {
        young++;
        var ivl = Math.max(1, Number(c.ivl || 1));
        var steps = ivl >= 21 ? 0 : Math.max(1, Math.ceil(Math.log(21 / ivl) / Math.log(2.2)));
        reviewsNeeded += steps * factor;
      }
    });
    var dailyPace = Math.ceil(reviewsNeeded / daysLeft);
    return {
      daysLeft: daysLeft,
      total: total,
      mature: mature,
      young: young,
      newCards: newCards,
      reviewsNeeded: Math.round(reviewsNeeded),
      dailyPace: dailyPace,
      newPerDay: Math.ceil(newCards / Math.max(1, Math.floor(daysLeft * 0.75)))
    };
  }

  var prep = {
    projectDeck: projectDeck,
    listPlans: function () {
      return ensureStore().prep_station.plans || [];
    },
    savePlan: function (plan) {
      var ps = ensureStore().prep_station;
      var id = plan.id || ("prep_" + Date.now());
      var idx = ps.plans.findIndex(function (x) { return x.id === id; });
      var rec = Object.assign({ id: id, title: "Study Plan", did: 1, targetDate: "", retention: 0.90, coverImage: "" }, plan, { id: id, updatedAt: Date.now() });
      if (idx >= 0) ps.plans[idx] = rec; else ps.plans.unshift(rec);
      // Mirror examDate into Socrates collection examDates if deck linked
      var col = G.OSR && G.OSR.col;
      if (col && rec.did && rec.targetDate) {
        col.d.settings = col.d.settings || {};
        col.d.settings.examDates = col.d.settings.examDates || {};
        col.d.settings.examDates[rec.did] = rec.targetDate;
      }
      touchAndSave(true);
      return rec;
    },
    deletePlan: function (id) {
      var ps = ensureStore().prep_station;
      ps.plans = ps.plans.filter(function (x) { return x.id !== id; });
      touchAndSave(true);
    }
  };

  // ============================================================
  // 8c. OFFICIAL & CUSTOM .ONIGIRI THEMES + IMAGE GALLERY
  // ============================================================
  var officialThemesPromise = null;
  var themes = {
    listOfficial: function () {
      if (!officialThemesPromise) {
        officialThemesPromise = loadJson("oni/assets/themes.json").catch(function () { return []; });
      }
      return officialThemesPromise;
    },
    listUser: function () {
      var s = ensureStore();
      s.userThemes = Array.isArray(s.userThemes) ? s.userThemes : [];
      return s.userThemes;
    },
    applyTheme: function (themeObj, name) {
      if (!themeObj || (!themeObj.light && !themeObj.dark)) return { ok: false, error: "Invalid theme palette." };
      var s = ensureStore();
      s.colors = {
        light: clone(themeObj.light || {}),
        dark: clone(themeObj.dark || {})
      };
      s.activeThemeName = String(name || themeObj.name || "Custom Theme");
      // A new palette replaces the custom background and chart colours too,
      // otherwise an old custom background hides the theme (the theme's own
      // customization below can set them again).
      if (s.things_theme) {
        ["heatmap_color", "weekly_reviews_color", "progress_color", "background_light", "background_dark",
         "sidebar_background_light", "sidebar_background_dark"].forEach(function (k) { s.things_theme[k] = ""; });
      }
      var custom = themeObj.customization && themeObj.customization.addon_config;
      if (custom && typeof custom === "object") {
        if (custom.things_theme && typeof custom.things_theme === "object") mergeDeep(s.things_theme, custom.things_theme);
        ["profileStyle", "profileDynamicMode", "profilePictureMode", "profileRingColorLight", "profileRingColorDark"].forEach(function (k) {
          if (custom[k] != null) s[k] = custom[k];
        });
      }
      if (s.colors.light && s.colors.light["--heatmap-color"]) s.things_theme.heatmap_color = s.colors.light["--heatmap-color"];
      // Clear stale palette-level overrides in s.look so the chosen official/imported palette takes effect
      // while preserving typography, density, wallpaper, radius and glass customisations.
      try {
        var osrS = G.OSR && G.OSR.settings && G.OSR.settings();
        if (osrS && osrS.look) {
          delete osrS.look.preset;
          ["light", "dark"].forEach(function (m) {
            if (osrS.look[m]) {
              ["accent", "bg", "inset", "sidebar", "border", "fg", "subtle"].forEach(function (k) { delete osrS.look[m][k]; });
            }
          });
        }
      } catch (e) {}
      touchAndSave(true);
      try { if (G.OSR && typeof G.OSR.applyLook === "function") G.OSR.applyLook(); } catch (e) {}
      try { G.dispatchEvent(new CustomEvent("osr-theme-applied", { detail: { name: s.activeThemeName } })); } catch (e) {}
      return { ok: true, name: s.activeThemeName };
    },
    resetTheme: function () {
      var s = ensureStore();
      s.colors = { light: {}, dark: {} };
      s.activeThemeName = "";
      if (s.things_theme) {
        s.things_theme.heatmap_color = "";
        s.things_theme.weekly_reviews_color = "";
        s.things_theme.progress_color = "";
        s.things_theme.background_light = "";
        s.things_theme.background_dark = "";
        s.things_theme.sidebar_background_light = "";
        s.things_theme.sidebar_background_dark = "";
      }
      try {
        var osrS = G.OSR && G.OSR.settings && G.OSR.settings();
        if (osrS && osrS.look) {
          delete osrS.look.preset;
          ["light", "dark"].forEach(function (m) {
            if (osrS.look[m]) {
              ["accent", "bg", "inset", "sidebar", "border", "fg", "subtle"].forEach(function (k) { delete osrS.look[m][k]; });
            }
          });
        }
      } catch (e) {}
      touchAndSave(true);
      try { if (G.OSR && typeof G.OSR.applyLook === "function") G.OSR.applyLook(); } catch (e) {}
      try { G.dispatchEvent(new CustomEvent("osr-theme-applied", { detail: { name: "" } })); } catch (e) {}
      return { ok: true };
    },
    exportThemePayload: function (name) {
      var s = ensureStore();
      var colLook = (G.OSR && G.OSR.col && G.OSR.col.d && G.OSR.col.d.settings && G.OSR.col.d.settings.look) || {};
      var l = Object.assign({
        "--bg": "#eeeeee", "--canvas-inset": "#ffffff", "--fg": "#212121", "--fg-subtle": "#5f5f5f", "--border": "#e0e0e0", "--accent-color": "#0077c8"
      }, (s.colors && s.colors.light) || {}, colLook.light || {});
      var d = Object.assign({
        "--bg": "#171717", "--canvas-inset": "#2c2c2c", "--fg": "#e0e0e0", "--fg-subtle": "#9e9e9e", "--border": "#424242", "--accent-color": "#0077c8"
      }, (s.colors && s.colors.dark) || {}, colLook.dark || {});
      return {
        name: String(name || s.activeThemeName || "My Onigiri Theme"),
        exportedAt: new Date().toISOString(),
        light: l,
        dark: d,
        customization: {
          addon_config: {
            things_theme: clone(s.things_theme || {}),
            profileStyle: s.profileStyle || "ring",
            profileDynamicMode: !!s.profileDynamicMode,
            profilePictureMode: s.profilePictureMode || "image",
            profileRingColorLight: s.profileRingColorLight || "#0077c8",
            profileRingColorDark: s.profileRingColorDark || "#38bdf8"
          }
        }
      };
    },
    exportOnigiriFile: function (name) {
      var pay = this.exportThemePayload(name);
      var jsonStr = JSON.stringify(pay, null, 2);
      var slug = pay.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "onigiri_theme";
      var blob = null;
      if (G.fflate && typeof G.fflate.zipSync === "function" && typeof G.fflate.strToU8 === "function") {
        var zipU8 = G.fflate.zipSync({ "theme.json": G.fflate.strToU8(jsonStr) });
        blob = new Blob([zipU8], { type: "application/zip" });
      } else {
        blob = new Blob([jsonStr], { type: "application/json" });
      }
      try {
        var url = URL.createObjectURL(blob);
        var a = G.document.createElement("a");
        a.href = url;
        a.download = slug + ".onigiri";
        a.click();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      } catch (e) {}
      return pay;
    },
    importOnigiriBytes: function (u8, fileName) {
      var data = null;
      var arr = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8 || []);
      // Support real ZIP `.onigiri` archives AND UTF-8 JSON `.onigiri`/`.json`
      if (arr.length >= 2 && arr[0] === 0x50 && arr[1] === 0x4b) {
        var unzipFn = (G.OSRColpkg && G.OSRColpkg.unzip) || (G.OSRApkg && G.OSRApkg.unzip) || (G.fflate && G.fflate.unzipSync);
        if (!unzipFn) return { ok: false, error: "ZIP extractor unavailable in this context." };
        var entries = unzipFn(arr);
        var tjKey = Object.keys(entries).find(function (k) { return /(^|\/)theme\.json$/i.test(k); }) || Object.keys(entries).find(function (k) { return /\.json$/i.test(k); });
        if (!tjKey) return { ok: false, error: "Archive is missing theme.json." };
        data = JSON.parse(new TextDecoder().decode(entries[tjKey]));
      } else {
        data = JSON.parse(new TextDecoder().decode(arr));
      }
      if (!data || (!data.light && !data.dark)) {
        return { ok: false, error: "Invalid .onigiri theme (missing light/dark palettes)." };
      }
      var nm = String(data.name || (fileName || "Custom Theme").replace(/\.(onigiri|json)$/i, "").replace(/_/g, " ").trim() || "Custom Theme");
      data.name = nm;
      var s = ensureStore();
      s.userThemes = Array.isArray(s.userThemes) ? s.userThemes.filter(function (x) { return x && x.name !== nm; }) : [];
      s.userThemes.unshift(data);
      this.applyTheme(data, nm);
      return { ok: true, theme: data };
    },
    deleteUserTheme: function (name) {
      var s = ensureStore();
      s.userThemes = (s.userThemes || []).filter(function (x) { return x && x.name !== name; });
      if (s.activeThemeName === name) this.resetTheme();
      else touchAndSave(true);
      return true;
    }
  };

  var gallery = {
    FOLDERS: [
      ["profile", "Profile Pictures"],
      ["profile_bg", "Profile Backgrounds"],
      ["main_bg", "Main Wallpapers"],
      ["sidebar_bg", "Sidebar Backgrounds"],
      ["reviewer_bg", "Reviewer Backgrounds"]
    ],
    list: function (folder) {
      var s = ensureStore();
      s.gallery = s.gallery || {};
      return Array.isArray(s.gallery[folder]) ? s.gallery[folder] : [];
    },
    add: function (folder, name, dataUrl) {
      var s = ensureStore();
      s.gallery = s.gallery || {};
      var arr = s.gallery[folder] = Array.isArray(s.gallery[folder]) ? s.gallery[folder] : [];
      var item = { id: "img_" + Date.now() + "_" + Math.floor(Math.random() * 1000), name: String(name || "Image").slice(0, 48), dataUrl: String(dataUrl || ""), addedAt: Date.now() };
      arr.unshift(item);
      if (arr.length > 16) arr.length = 16;
      touchAndSave(true);
      return item;
    },
    remove: function (folder, id) {
      var s = ensureStore();
      if (!s.gallery || !Array.isArray(s.gallery[folder])) return false;
      s.gallery[folder] = s.gallery[folder].filter(function (x) { return x.id !== id; });
      touchAndSave(true);
      return true;
    }
  };

  // ============================================================
  // 9. IMMERSION MODES & REVIEW ORCHESTRATION
  // ============================================================
  function applyTranslations(doc) {
    var d = doc || activeDoc();
    if (!d) return;
    ensureTranslations().then(function () {
      try {
        d.querySelectorAll(".ba-side-item[data-cmd] .ba-side-l-text").forEach(function (node) {
          var cmd=node.closest("[data-cmd]").dataset.cmd;
          if (!["decks","browse","stats","settings","add","sync"].includes(cmd)) return;
          if (!node.dataset.english) node.dataset.english=node.textContent;
          node.textContent=tr(cmd,node.dataset.english);
        });
        d.querySelectorAll("[data-oni-tr]").forEach(function (el) {
          var key = el.getAttribute("data-oni-tr");
          var fb = el.getAttribute("data-oni-tr-fallback") || el.textContent;
          if (key) el.textContent = tr(key, fb);
        });
      } catch (e) {}
    });
  }

  function applyChrome(win) {
    var w = win || G;
    var s = ensureStore();
    var tt = s.things_theme || {};
    try {
      var doc = w.document;
      if (!doc || !doc.documentElement) return;
      var root = doc.documentElement;
      var mode = s.maxHide ? "zen" : s.flowMode ? "flow" : s.hideNativeHeaderAndBottomBar ? "focus" : "off";
      root.setAttribute("data-oni-mode", mode);
      root.setAttribute("data-oni-sidebar-pos", s.sidebarPosition === "right" ? "right" : "left");
      root.setAttribute("data-oni-hide-counts", s.hideDeckCounts ? "1" : "0");
      root.setAttribute("data-oni-hide-welcome", s.hideWelcomeMessage ? "1" : "0");
      root.setAttribute("data-oni-hide-progress", tt.show_progress === false ? "1" : "0");
      root.setAttribute("data-oni-hide-today", tt.show_today === false ? "1" : "0");
      root.setAttribute("data-oni-hide-streak", tt.show_streak === false ? "1" : "0");
      root.setAttribute("data-oni-seamless", s.hideMacTitleBar ? "1" : "0");
      root.setAttribute("data-oni-full", s.fullHideMode ? "1" : "0");
      var se = tt.surface_effects || {};
      var sbOp = se.sidebar && se.sidebar.opacity != null ? Number(se.sidebar.opacity) : 100;
      var sbBl = se.sidebar && se.sidebar.blur != null ? Number(se.sidebar.blur) : 0;
      var dkBl = se.deck && se.deck.blur != null ? Number(se.deck.blur) : 0;
      if (sbOp < 100 || sbBl > 0 || dkBl > 0) {
        root.setAttribute("data-oni-kome-surface", "1");
        root.style.setProperty("--rf-side-op", String(Math.max(0.2, sbOp / 100)));
        root.style.setProperty("--rf-side-blur", sbBl + "px");
        root.style.setProperty("--rf-deck-blur", dkBl + "px");
      } else {
        root.removeAttribute("data-oni-kome-surface");
      }
      var wk = (G.webkit && G.webkit.messageHandlers && G.webkit.messageHandlers.socrates) ? G.webkit
        : (G.parent && G.parent.webkit && G.parent.webkit.messageHandlers && G.parent.webkit.messageHandlers.socrates) ? G.parent.webkit : null;
      if (wk) {
        try { wk.messageHandlers.socrates.postMessage({ op: "seamless", enabled: !!s.hideMacTitleBar }); } catch (e) {}
      }
      try { if (G.OSR && typeof G.OSR.applyLook === "function") G.OSR.applyLook(); } catch (e) {}
      if (doc.body) {
        var isRight = s.sidebarPosition === "right";
        var side = doc.querySelector(".ba-side");
        if (side) {
          side.classList.toggle("is-right", isRight);
          // "Collapse sidebar" drives the app's own icon rail; it follows the
          // switch only when the switch changes, so the rail's own button still works.
          var wantRail = !!s.sidebarCollapsed;
          if (w.__oniRailSetting !== wantRail) {
            if (w.__oniRailSetting !== undefined && G.OSR && G.OSR.settings) {
              try { G.OSR.settings().rail = wantRail; doc.body.classList.toggle("osr-rail-on", wantRail); if (G.OSR.save) G.OSR.save(); } catch (e) {}
            }
            w.__oniRailSetting = wantRail;
          }
        }
      }
      w.onigiriNotificationMode = s.onigiri_reviewer_notification_mode || "classic";
      w.onigiriNotificationDuration = Number(s.onigiri_notification_duration_ms || 5200);
      w.onigiriSilentNotifications = !!s.onigiri_reviewer_silent_notifications;
      w.onigiriNotificationPositionCssText = (w.OnigiriNotifications && w.OnigiriNotifications.positionCssFor)
        ? w.OnigiriNotifications.positionCssFor(s.onigiri_reviewer_notification_position || "top-center")
        : "";
      applyTranslations(doc);
      // Birthday toast check once per calendar year
      var yr = String(new Date().getFullYear());
      if (pack.on() && comms.isBirthdayToday() && s._bdayNotifiedYear !== yr) {
        s._bdayNotifiedYear = yr;
        touchAndSave();
        setTimeout(function () { openModalModule("oni/modules/birthday.js", "openBirthday"); }, 600);
      }
    } catch (e) {}
  }

  function onReview(card, grade, ms) {
    var outer = !batch;
    if (outer) batch = { pending: false, immediate: false };
    try { reviewGames(card, grade, ms); }
    finally {
      if (outer) { var b = batch; batch = null; if (b.pending) touchAndSave(b.immediate); }
    }
  }
  function reviewGames(card, grade, ms) {
    var s = ensureStore();
    // The games themselves live in the optional games pack (oni/games_core.js).
    var games = G.OSROnigiri && G.OSROnigiri._games;
    if (games && pack.on()) {
      games.onReview(card, grade);
      if (G.OSRAddons && typeof G.OSRAddons.onReview === "function") G.OSRAddons.onReview(card, grade, ms);
    }
    if (s.mochi_messages && s.mochi_messages.enabled) mochi.onReview();
    try { G.dispatchEvent(new CustomEvent("osr-onigiri-review", { detail: { grade: grade } })); } catch (e) {}
  }

  function onUndo() {
    var games = G.OSROnigiri && G.OSROnigiri._games;
    if (games && pack.on()) games.onUndo();
    try { G.dispatchEvent(new CustomEvent("osr-onigiri-undo")); } catch (e) {}
  }

  function activeDoc() {
    if (G.OSR && G.OSR.win && G.OSR.win.document && G.OSR.win.document.body) {
      return G.OSR.win.document;
    }
    return G.document;
  }

  function showModal(opts) {
    opts = opts || {};
    var doc = opts.doc || activeDoc();
    if (!doc || !doc.body) return null;
    if (!doc.getElementById("oni-modal-css")) {
      var st = doc.createElement("style");
      st.id = "oni-modal-css";
      st.textContent =
        ".oni-m-back{position:fixed;inset:0;z-index:99999;background:rgba(12,14,18,.52);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:18px;font-family:var(--rf-sans,'Poppins',system-ui,sans-serif);}" +
        ".oni-m-box{width:min(860px,96vw);max-height:90vh;display:flex;flex-direction:column;border-radius:22px;background:var(--rf-panel,var(--rf-bg,#fff));color:var(--rf-ink,#1d1d1f);border:1px solid var(--rf-border,rgba(0,0,0,.1));box-shadow:0 24px 60px rgba(0,0,0,.28);overflow:hidden;}" +
        ".oni-m-box.is-wide{width:min(1020px,97vw);}" +
        ":root[data-rf-theme='dark'] .oni-m-box{background:#1e1e23;color:#f2f2f7;border-color:rgba(255,255,255,.12);}" +
        ".oni-m-head{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid rgba(127,127,127,.14);}" +
        ".oni-m-head-t{flex:1;min-width:0;}" +
        ".oni-m-head h2{margin:0;font-size:18px;font-weight:600;}" +
        ".oni-m-head p{margin:2px 0 0;font-size:12px;opacity:.68;}" +
        ".oni-m-x{width:32px;height:32px;border-radius:10px;border:1px solid rgba(127,127,127,.2);background:rgba(127,127,127,.08);color:inherit;cursor:pointer;font-size:18px;line-height:1;}" +
        ".oni-m-body{flex:1;min-height:0;overflow-y:auto;padding:18px 20px;}" +
        ".oni-m-card{padding:14px 16px;border-radius:16px;background:rgba(127,127,127,.07);border:1px solid rgba(127,127,127,.12);margin-bottom:12px;}" +
        ".oni-m-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 14px;border-radius:11px;border:1px solid transparent;background:var(--rf-accent,#2386d8);color:#fff;font:500 12.5px/1 inherit;cursor:pointer;}" +
        ".oni-m-btn.is-ghost{background:rgba(127,127,127,.12);color:inherit;border-color:rgba(127,127,127,.2);}" +
        ".oni-m-btn:disabled{opacity:.45;cursor:not-allowed;}" +
        ".oni-m-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;}" +
        ".oni-m-tab{height:30px;padding:0 12px;border-radius:999px;border:1px solid rgba(127,127,127,.18);background:transparent;color:inherit;font:500 12px/1 inherit;cursor:pointer;}" +
        ".oni-m-tab.on{background:var(--rf-accent,#2386d8);border-color:transparent;color:#fff;}";
      doc.head.appendChild(st);
    }
    // Replacing an open window closes it properly, so its onClose stops its timers and audio.
    var prev = doc.getElementById("oni-active-modal");
    if (prev) { if (prev.__oniClose) prev.__oniClose(true); else prev.remove(); }
    var opener = doc.activeElement;
    var back = doc.createElement("div");
    back.id = "oni-active-modal";
    back.className = "oni-m-back";
    back.setAttribute("role", "dialog");
    back.setAttribute("aria-modal", "true");
    back.setAttribute("aria-labelledby", "oni-active-modal-title");
    var box = doc.createElement("div");
    box.className = "oni-m-box" + (opts.wide ? " is-wide" : "");
    var head = doc.createElement("div");
    head.className = "oni-m-head";
    var ht = doc.createElement("div");
    ht.className = "oni-m-head-t";
    var h2 = doc.createElement("h2");
    h2.id = "oni-active-modal-title";
    h2.textContent = opts.title || "Neurogenesis";
    ht.appendChild(h2);
    if (opts.subtitle) {
      var sub = doc.createElement("p");
      sub.textContent = opts.subtitle;
      ht.appendChild(sub);
    }
    var closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "oni-m-x";
    closeBtn.textContent = "×";
    closeBtn.setAttribute("aria-label", "Close");
    head.appendChild(ht);
    head.appendChild(closeBtn);
    var body = doc.createElement("div");
    body.className = "oni-m-body";
    box.appendChild(head);
    box.appendChild(body);
    back.appendChild(box);
    var closed = false;
    function close(replaced) {
      if (closed) return; closed = true;
      doc.removeEventListener("keydown", onKey, true);
      if (back.parentNode) back.remove();
      try { opts.onClose && opts.onClose(); } catch (e) {}
      // Focus goes back where it was, unless another window is taking over.
      if (replaced !== true && opener && opener.focus && doc.contains(opener)) { try { opener.focus(); } catch (e) {} }
    }
    back.__oniClose = close;
    function focusables() {
      return Array.prototype.filter.call(box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'), function (el) {
        return !el.disabled && el.offsetParent !== null;
      });
    }
    function onKey(e) {
      if (!back.parentNode) return;
      if (e.key === "Escape") { e.stopPropagation(); close(); return; }
      if (e.key !== "Tab") return;
      // Keep Tab inside the window.
      var f = focusables(); if (!f.length) { e.preventDefault(); return; }
      var first = f[0], last = f[f.length - 1], at = doc.activeElement;
      if (e.shiftKey && (at === first || !box.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !box.contains(at))) { e.preventDefault(); first.focus(); }
    }
    closeBtn.onclick = function () { close(); };
    back.addEventListener("mousedown", function (e) { if (e.target === back) close(); });
    doc.addEventListener("keydown", onKey, true);
    doc.body.appendChild(back);
    setTimeout(function () { if (!back.parentNode) return; var f = focusables(); (f[1] || f[0] || closeBtn).focus(); }, 0);
    return { back: back, box: box, body: body, doc: doc, close: close, setSubtitle: function (s) { if (sub) sub.textContent = s; } };
  }

  function ensureCss(doc, id, rel) {
    if (!doc || !doc.head) return Promise.resolve();
    if (doc.getElementById(id)) return Promise.resolve();
    return loadText(rel).then(function (cssText) {
      if (doc.getElementById(id)) return;
      var st = doc.createElement("style");
      st.id = id;
      st.textContent = cssText;
      doc.head.appendChild(st);
    });
  }

  // Open lazy Onigiri modal windows (Nook, Store, Hexagon, Onigimon, Hashi, Prep, Comms, Kitchen)
  function hasActiveGame(cfg) {
    var s = cfg || ensureStore();
    if (!s) return false;
    if (pack.on()) {
      if (s.restaurant_level && s.restaurant_level.enabled) return true;
      if (s.hexagon_land && s.hexagon_land.enabled) return true;
      if (s.onigimon && s.onigimon.enabled) return true;
    }
    if (s.focus_dango && s.focus_dango.enabled) return true;
    if (s.mochi_messages && s.mochi_messages.enabled) return true;
    if (s.pomodoro && (s.pomodoro.show_reviewer_chip || (pomodoro && pomodoro.state().running))) return true;
    var Addons = G.OSRAddons || (G.OSRHostWin && G.OSRHostWin.OSRAddons);
    if (pack.on() && Addons && typeof Addons.isInstalled === "function") {
      if (Addons.isInstalled("1908235722") || Addons.isInstalled("427107295")) return true;
    }
    return false;
  }

  function openModalModule(modRel, openerName, args) {
    // Game windows come from the games pack: offer it where it is off.
    if (isPackFile(modRel)) {
      if (!pack.on()) { offerPack(); return Promise.resolve(null); }
      return pack.ready().then(function () { return openModule(modRel, openerName, args); });
    }
    return openModule(modRel, openerName, args);
  }
  function openModule(modRel, openerName, args) {
    return loadModule(modRel).then(function () {
      if (G.OSROnigiriUI && typeof G.OSROnigiriUI[openerName] === "function") {
        return G.OSROnigiriUI[openerName](args || {});
      }
      throw new Error("Missing UI opener: " + openerName);
    });
  }

  function ensureAddons() {
    if (G.OSRAddons && !G.OSRAddons._stub) return Promise.resolve(G.OSRAddons);
    if (!pack.on()) return Promise.resolve(G.OSRAddons);
    return pack.ready().then(function () { return loadModule("oni/addons.js"); }).then(function () {
      return G.OSRAddons;
    }).catch(function () {
      return G.OSRAddons;
    });
  }

  // Lightweight synchronous stub until oni/addons.js is lazy-loaded on first use
  if (!G.OSRAddons) {
    G.OSRAddons = {
      _stub: true,
      isInstalled: function (id) {
        var s = ensureStore();
        return !!(s && s.addons && s.addons.installed && s.addons.installed[String(id)]);
      },
      getInstalled: function (id) {
        var s = ensureStore();
        return (s && s.addons && s.addons.installed && s.addons.installed[String(id)]) || null;
      },
      listInstalled: function () {
        var s = ensureStore();
        return (s && s.addons && s.addons.installed) ? Object.values(s.addons.installed) : [];
      },
      ensureLoaded: ensureAddons
    };
  }

  function openSettingsUI(container, opts) {
    if (!container) return Promise.resolve(null);
    var doc = container.ownerDocument;
    var seq = (container._oswSeq = (container._oswSeq || 0) + 1);
    return Promise.all([
      ensureCss(doc, "osw-settings-css", "oni/modules/settings_ui.css"),
      ensureAddons(),
      loadModule("oni/modules/settings_schema.js"),
      loadModule("oni/modules/settings_ui.js")
    ]).then(function () {
      if (container._oswSeq !== seq) return null;
      if (G.OSROnigiriSettings && typeof G.OSROnigiriSettings.mount === "function") {
        return G.OSROnigiriSettings.mount(container, opts || {});
      }
      return null;
    });
  }

  function openSettingsPage(pageId, subtab) {
    var s = ensureStore();
    s.activeTab = pageId || "profile";
    if (G.OSR && typeof G.OSR.go === "function") {
      G.OSR.go("settings", { onigiriPage: pageId, onigiriSubtab: subtab });
    }
  }

  G.OSROnigiri = {
    version: "2.0.3-Bento",
    DEFAULT_CONFIG: defaultState,
    assetUrl: assetUrl,
    loadText: loadText,
    loadJson: loadJson,
    loadModule: loadModule,
    ensureCss: ensureCss,
    languageCode: function (name) { return LANG_CODES[name]; },
    ensureTranslations: ensureTranslations,
    applyTranslations: applyTranslations,
    tr: tr,
    getConfig: ensureStore,
    hasActiveGame: hasActiveGame,
    pack: pack,
    save: touchAndSave,
    notify: notify,
    applyChrome: applyChrome,
    onReview: onReview,
    onUndo: onUndo,
    // nook, hexagon, onigimon and kitchen arrive with the games pack (oni/games_core.js).
    nook: null,
    hexagon: null,
    onigimon: null,
    kitchen: null,
    focusDango: focusDango,
    mochi: mochi,
    comms: comms,
    pomodoro: pomodoro,
    hashi: hashi,
    prep: prep,
    themes: themes,
    gallery: gallery,
    openSettingsUI: openSettingsUI,
    openSettingsPage: openSettingsPage,
    showModal: showModal,
    openNook: function () { return openModalModule("oni/modules/nook_level.js", "openNook"); },
    openStore: function () { return openModalModule("oni/modules/taiyaki_store.js", "openStore"); },
    openCommunications: function () { return openModalModule("oni/modules/communications.js", "openCommunications"); },
    openHexagon: function () { return openModalModule("oni/modules/hexagon_land.js", "openHexagon"); },
    openOnigimon: function () { return ensureAddons().then(function () { return openModalModule("oni/modules/onigimon.js", "openOnigimon"); }); },
    openHashiNotes: function (a) { return openModalModule("oni/modules/hashi.js", "openNotes", a); },
    openHashiGallery: function () { return openModalModule("oni/modules/hashi.js", "openGallery"); },
    toggleHashiDrawer: function () { return openModalModule("oni/modules/hashi.js", "toggleDrawer"); },
    openPrepStation: function () { return openModalModule("oni/modules/prep_station.js", "openPrep"); },
    openKitchen: function () { return ensureAddons().then(function () { return openModalModule("oni/modules/onigiri_kitchen.js", "openKitchen"); }); },
    openFocusDangoGuard: function (onAllowExit) {
      return loadModule("oni/modules/focus_dango_modal.js").then(function () {
        if (G.OSROnigiriUI && typeof G.OSROnigiriUI.openFocusDangoGuard === "function") {
          return G.OSROnigiriUI.openFocusDangoGuard(onAllowExit);
        }
      });
    },
    openBentoGame: function (id) { return openModalModule("oni/modules/bento_mini.js", "openBentoGame", { id: id }); },
    openBirthday: function () { return openModalModule("oni/modules/birthday.js", "openBirthday"); },
    openGuide: function () { return openModalModule("oni/modules/guide.js", "openGuide"); },
    openProfileDrawer: function () { return openModalModule("oni/modules/profile_drawer.js", "openProfileDrawer"); },
    exportSyncSnapshot: function () {
      var s = ensureStore();
      if (s.ankiweb_sync_enabled === false) return { enabled: false, categories: {}, data: {} };
      var cats = {
        theme: s.ankiweb_sync_theme !== false,
        profile: s.ankiweb_sync_profile !== false,
        games: s.ankiweb_sync_games !== false,
        study_tools: s.ankiweb_sync_study_tools !== false,
        assets: s.ankiweb_sync_assets !== false,
        layout: s.ankiweb_sync_layout !== false
      };
      var data = {};
      if (cats.theme) { data.colors = clone(s.colors); data.activeThemeName = s.activeThemeName; data.things_theme = clone(s.things_theme); }
      if (cats.profile) {
        ["userName", "userBirthday", "profile_bio", "studyMusicUrl", "profileStyle", "profileDynamicMode", "profilePictureMode", "profileNameFont", "profileNameSize", "profileLevelSize", "profileLevelBarMode", "profileLevelBarCustomColor", "onigiriProfilePanel"].forEach(function (k) {
          if (s[k] !== undefined) data[k] = clone(s[k]);
        });
      }
      if (cats.games) { data.restaurant_level = clone(s.restaurant_level); data.hexagon_land = clone(s.hexagon_land); data.onigimon = clone(s.onigimon); }
      if (cats.study_tools) { data.pomodoro = clone(s.pomodoro); data.focus_dango = clone(s.focus_dango); data.mochi_messages = clone(s.mochi_messages); data.hashi_notes = clone(s.hashi_notes); data.prep_station = clone(s.prep_station); }
      if (cats.assets) { data.gallery = clone(s.gallery); data.profilePictureDataLight = s.profilePictureDataLight; data.profilePictureDataDark = s.profilePictureDataDark; data.profileBgImage = s.profileBgImage; }
      if (cats.layout) { ["sidebarPosition", "sidebarCollapsed", "hideNativeHeaderAndBottomBar", "flowMode", "maxHide", "fullHideMode", "hideMacTitleBar", "language", "showOverviewProfileBar", "showCongratsProfileBar"].forEach(function (k) { if (s[k] !== undefined) data[k] = clone(s[k]); }); }
      return { enabled: true, preset: s.ankiweb_sync_preset || "all", categories: cats, exportedAt: new Date().toISOString(), data: data };
    },
    mergeSyncSnapshot: function (snap) {
      if (!snap || !snap.data || typeof snap.data !== "object") return { ok: false, error: "Empty sync snapshot." };
      var s = ensureStore();
      if (s.ankiweb_sync_enabled === false) return { ok: false, error: "Onigiri sync is disabled." };
      mergeDeep(s, snap.data);
      touchAndSave(true);
      applyChrome(G);
      // and the screen showing, which may be a frame of its own
      if (G.OSR && G.OSR.win && G.OSR.win !== G) applyChrome(G.OSR.win);
      return { ok: true, appliedKeys: Object.keys(snap.data) };
    }
  };

  // Only load non-English translations when a non-English language is active
  if (typeof setTimeout === "function") {
    // A games pack this device turned on loads once the first screen is up.
    if (pack.on()) setTimeout(function () { packLoad().catch(function (e) { osrWarn("Games pack: " + (e && e.message || e)); }); }, 600);
    setTimeout(function () {
      var s = ensureStore();
      if (s && s.language && s.language !== "English (Default)") ensureTranslations(s.language);
    }, 150);
  }
})(typeof window !== "undefined" ? window : globalThis);
