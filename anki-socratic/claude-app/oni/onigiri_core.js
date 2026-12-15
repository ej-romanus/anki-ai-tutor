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
    if (G.__OSR_SVGS__ && G.__OSR_SVGS__[rel]) return G.__OSR_SVGS__[rel];
    var tag = findLazyTag(rel);
    if (tag) {
      var enc = tag.getAttribute("data-oni-enc");
      var raw = tag.textContent || "";
      if (enc === "dataurl") return raw;
      var mime = /\.svg$/i.test(rel) ? "image/svg+xml" : /\.json$/i.test(rel) ? "application/json" : "text/plain";
      return "data:" + mime + ";charset=utf-8," + encodeURIComponent(raw);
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

  // ---- Deep defaults mirroring 1011095603/core/config.py (excluding other themes / Qt-only) ----
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function defaultState() {
    return {
      userName: "USER",
      userBirthday: "",
      profile_bio: "",
      statsTitle: "Welcome to Onigiri!",
      studyNowText: "Study Now",
      hideWelcomeMessage: false,
      hideDeckCounts: false,
      hideNativeHeaderAndBottomBar: true,
      flowMode: false,
      maxHide: false,
      sidebarCollapsed: false,
      sidebarPosition: "left",
      showCongratsProfileBar: true,
      showOverviewProfileBar: true,
      showNextLearningCardNoticeOnCongrats: true,
      showNextLearningCardNoticeOnOverview: true,
      congratsMessage: "Congratulations! You have finished this deck for now.",
      language: "English (Default)",
      profile_level_game: "nook",
      g_nook_profile_bar: true,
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
        sidebar_hero_stat: "due",
        sidebar_donut: true,
        sidebar_tasks: true,
        sidebar_progress: true,
        show_review_chart: true,
        show_today: true,
        show_streak: true,
        show_heatmap: true,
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
        reviewer_font_size: "medium"
      },
      reviewer_dock: {
        enabled: true,
        mode: "dock",
        show_flags: true,
        show_more: true,
        show_tutor: true,
        show_edit: true,
        show_pomodoro: true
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
        show_reviewer_chip: true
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

  function touchAndSave(immediate) {
    var col = G.OSR && G.OSR.col;
    if (col) {
      col.touch();
      if (G.OSRStore) {
        if (immediate && G.OSRStore.flush) G.OSRStore.flush(col);
        else G.OSRStore.saveAll(col);
      }
    }
    try { G.dispatchEvent(new CustomEvent("osr-onigiri-save")); } catch (e) {}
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
    if (G.OnigiriNotifications && typeof G.OnigiriNotifications.show === "function") {
      G.OnigiriNotifications.show(payload);
    } else if (G.OSR && G.OSR.toast && payload && (payload.description || payload.name)) {
      G.OSR.toast((payload.name ? payload.name + ": " : "") + (payload.description || ""));
    }
  }

  // ---- Language & Localization ----
  var LANG_CODES = {
    "English (Default)": "en",
    "Português (Brasil)": "pt-BR",
    "Español (España)": "es-ES",
    "简体中文": "zh-CN",
    "日本語": "ja-JP",
    "Français": "fr-FR",
    "한국어": "ko-KR",
    "Deutsch": "de-DE"
  };

  function ensureTranslations() {
    if (translationsData) return Promise.resolve(translationsData);
    return loadJson("oni/assets/translations.json").then(function (d) {
      translationsData = d;
      return d;
    }).catch(function () {
      translationsData = { languages: [], translations: { en: {} } };
      return translationsData;
    });
  }

  function tr(key, fallback) {
    var s = ensureStore();
    var code = LANG_CODES[s.language] || "en";
    if (translationsData && translationsData.translations) {
      var tbl = translationsData.translations[code] || {};
      if (tbl[key]) return tbl[key];
      var en = translationsData.translations.en || {};
      if (en[key]) return en[key];
    }
    if (G.__osrBaseOnigiriText) {
      var b = G.__osrBaseOnigiriText(key);
      if (b && b !== key) return b;
    }
    return fallback != null ? fallback : key;
  }

  // Expose synchronous tr helper; also keep existing onigiriText working seamlessly
  if (typeof G.onigiriText === "function" && !G.__osrBaseOnigiriText) {
    G.__osrBaseOnigiriText = G.onigiriText;
  }
  G.onigiriText = function (key, fallback) { return tr(key, fallback); };

  // ============================================================
  // 1. NOOK LEVEL & TAIYAKI STORE (1:1 gamification/nook_level.py)
  // ============================================================
  var NOOK_XP_MAP = { 1: 1, 2: 3, 3: 5, 4: 10 };
  var nookXpHistory = [];

  function nookMultiplier(diff) {
    var norm = String(diff || "").trim().toLowerCase();
    if (norm === "legend" || norm === "chef" || norm === "executive chef") return 4;
    if (norm === "experient" || norm === "cook" || norm === "sous chef") return 2;
    return 1;
  }

  function nookXpForNext(level, multiplier) {
    return 50 * (2 * level + 1) * (multiplier || 1);
  }

  function nookCollapseXp(totalXp, multiplier) {
    var total = Math.max(0, Math.floor(Number(totalXp) || 0));
    var mult = multiplier || 1;
    var level = 0;
    var acc = 0;
    while (level < 9999) {
      var next = nookXpForNext(level, mult);
      if (total < acc + next) {
        return { level: level, xpIntoLevel: total - acc, xpToNextLevel: next, fraction: next > 0 ? (total - acc) / next : 0 };
      }
      acc += next;
      level++;
    }
    return { level: level, xpIntoLevel: 0, xpToNextLevel: 50, fraction: 0 };
  }

  function ensureDailySpecial(rl) {
    var today = todayIso();
    var ds = rl.daily_special || (rl.daily_special = {});
    if (ds.date !== today) {
      var targets = { easy: 25, medium: 50, hard: 100, legend: 200 };
      var diff = ds.difficulty || "medium";
      ds.date = today;
      ds.target = ds.custom_target || targets[diff] || 50;
      ds.progress = 0;
      ds.completed = false;
      ds.notified50 = false;
      ds.notified75 = false;
    }
    return ds;
  }

  var nook = {
    xpMap: NOOK_XP_MAP,
    multiplier: function () { return nookMultiplier(ensureStore().restaurant_level.difficulty); },
    xpForNext: nookXpForNext,
    collapseXp: nookCollapseXp,
    getProgress: function () {
      var s = ensureStore();
      var rl = s.restaurant_level;
      var mult = nookMultiplier(rl.difficulty);
      var c = nookCollapseXp(rl.total_xp, mult);
      rl.level = c.level;
      var ds = ensureDailySpecial(rl);
      return {
        enabled: !!rl.enabled,
        name: rl.name || "Nook Level",
        difficulty: rl.difficulty || "Apprendice",
        multiplier: mult,
        level: c.level,
        total_xp: rl.total_xp || 0,
        totalXp: rl.total_xp || 0,
        xp_into_level: c.xpIntoLevel,
        currentLevelXp: c.xpIntoLevel,
        xp_to_next_level: c.xpToNextLevel,
        neededXp: c.xpToNextLevel,
        progress_fraction: c.fraction,
        pct: Math.round((c.fraction || 0) * 100),
        taiyaki_coins: rl.taiyaki_coins || 0,
        owned_items: (rl.owned_items || ["default"]).slice(),
        current_theme_id: rl.current_theme_id || "default",
        daily_special: clone(ds),
        notifications_enabled: rl.notifications_enabled !== false,
        can_rename: c.level >= 5
      };
    },
    addXp: function (amount, opts) {
      opts = opts || {};
      var s = ensureStore();
      var rl = s.restaurant_level;
      if (!rl.enabled && !opts.force) return [];
      amount = Math.trunc(Number(amount) || 0);
      if (!amount) return [];
      var mult = nookMultiplier(rl.difficulty);
      var prevTotal = Math.max(0, Number(rl.total_xp) || 0);
      var prevLevel = nookCollapseXp(prevTotal, mult).level;
      var newTotal = Math.max(0, prevTotal + amount);
      rl.total_xp = newTotal;
      var res = nookCollapseXp(newTotal, mult);
      rl.level = res.level;
      var notifs = [];
      if (res.level > prevLevel) {
        var coinsGained = 0;
        for (var l = prevLevel + 1; l <= res.level; l++) coinsGained += l * 5;
        rl.taiyaki_coins = (rl.taiyaki_coins || 0) + coinsGained;
        notifs.push({
          id: "restaurant_level_up",
          name: tr("level_unlocked_msg", "Level " + res.level + " reached!").replace("{level}", res.level),
          description: (rl.name || "Nook Level") + " · +" + coinsGained + " Taiyaki Coins",
          iconImage: assetUrl("oni/assets/games/Tayaki_coin.webp"),
          duration: 5200
        });
      } else if (amount < 0 && res.level < prevLevel) {
        var coinsLost = 0;
        for (var ul = prevLevel; ul > res.level; ul--) coinsLost += ul * 5;
        rl.taiyaki_coins = Math.max(0, (rl.taiyaki_coins || 0) - coinsLost);
      }
      var ds = ensureDailySpecial(rl);
      var rc = Number(opts.reviewCount || 0);
      if (rc) {
        ds.progress = Math.max(0, (ds.progress || 0) + rc);
        var pct = ds.target > 0 ? ds.progress / ds.target : 0;
        if (!ds.completed && ds.progress >= ds.target) {
          ds.completed = true;
          var bonusCoins = 15 * mult;
          rl.taiyaki_coins = (rl.taiyaki_coins || 0) + bonusCoins;
          notifs.push({
            id: "daily_special_complete",
            name: tr("daily_special_complete_msg", "Daily Special complete!"),
            description: ds.target + "/" + ds.target + " cards · +" + bonusCoins + " Taiyaki Coins",
            iconImage: assetUrl("oni/assets/games/Tayaki_coin.webp")
          });
        } else if (!ds.notified75 && pct >= 0.75) {
          ds.notified75 = true;
          notifs.push({ id: "daily_special_75", name: "Daily Special 75%", description: ds.progress + "/" + ds.target + " cards" });
        } else if (!ds.notified50 && pct >= 0.5) {
          ds.notified50 = true;
          notifs.push({ id: "daily_special_50", name: "Daily Special 50%", description: ds.progress + "/" + ds.target + " cards" });
        }
      }
      if (rl.notifications_enabled !== false && !opts.silent) {
        notifs.forEach(notify);
      }
      touchAndSave();
      return notifs;
    },
    onReview: function (grade) {
      var xp = NOOK_XP_MAP[grade] || 5;
      nookXpHistory.push(xp);
      if (nookXpHistory.length > 50) nookXpHistory.shift();
      return this.addXp(xp, { reviewCount: 1 });
    },
    onUndo: function () {
      if (!nookXpHistory.length) return [];
      var xp = nookXpHistory.pop();
      return this.addXp(-xp, { reviewCount: -1, silent: true });
    },
    setName: function (name) {
      var p = this.getProgress();
      if (p.level < 5) return { ok: false, error: "Reach Level 5 to rename your Nook." };
      var clean = String(name || "").trim().slice(0, 40) || "Nook Level";
      ensureStore().restaurant_level.name = clean;
      touchAndSave(true);
      return { ok: true, name: clean };
    },
    setDailyTarget: function (target, diff) {
      var rl = ensureStore().restaurant_level;
      var ds = ensureDailySpecial(rl);
      if (diff) ds.difficulty = diff;
      var t = Math.max(5, Math.min(2000, Math.round(Number(target) || 50)));
      ds.custom_target = t;
      ds.target = t;
      touchAndSave(true);
      return ds;
    },
    buyItem: function (itemId, basePrice) {
      var s = ensureStore();
      var rl = s.restaurant_level;
      var owned = rl.owned_items || (rl.owned_items = ["default"]);
      if (owned.indexOf(itemId) >= 0) return { ok: false, error: "Item already owned." };
      if (itemId === "focus_dango" || itemId === "motivated_mochi") {
        return { ok: false, error: "Unlocked from its matching setting." };
      }
      var prereqs = {
        restaurant_evo_ii: "restaurant_evo_i",
        restaurant_evo_iii: "restaurant_evo_ii",
        restaurant_evo_iv: "restaurant_evo_iii",
        restaurant_evo_legendary: "restaurant_evo_iv",
        restaurant_evo_garden: "restaurant_evo_legendary",
        restaurant_evo_heaven: "restaurant_evo_garden",
        restaurant_evo_paradise: "restaurant_evo_heaven"
      };
      if (prereqs[itemId] && owned.indexOf(prereqs[itemId]) < 0) {
        return { ok: false, error: "Buy the previous Sushi Evolution first." };
      }
      var mult = nookMultiplier(rl.difficulty);
      var price = Math.max(0, Math.round(Number(basePrice || 0) * mult));
      if ((rl.taiyaki_coins || 0) < price) return { ok: false, error: "Not enough Taiyaki Coins." };
      rl.taiyaki_coins -= price;
      owned.push(itemId);
      rl.current_theme_id = itemId;
      touchAndSave(true);
      return { ok: true, coins: rl.taiyaki_coins, owned_items: owned.slice(), current_theme_id: rl.current_theme_id };
    },
    equipItem: function (itemId) {
      var s = ensureStore();
      var rl = s.restaurant_level;
      var owned = rl.owned_items || ["default"];
      var unlockedSpecial = (itemId === "focus_dango" && s.focus_dango.enabled) || (itemId === "motivated_mochi" && s.mochi_messages.enabled);
      if (itemId !== "default" && !unlockedSpecial && owned.indexOf(itemId) < 0) {
        return { ok: false, error: "You don't own this theme yet." };
      }
      rl.current_theme_id = itemId;
      touchAndSave(true);
      return { ok: true, current_theme_id: itemId };
    },
    resetProgress: function () {
      var rl = ensureStore().restaurant_level;
      rl.level = 0; rl.total_xp = 0;
      touchAndSave(true);
    },
    resetCoins: function () {
      ensureStore().restaurant_level.taiyaki_coins = 0;
      touchAndSave(true);
    },
    resetPurchases: function () {
      var rl = ensureStore().restaurant_level;
      rl.owned_items = ["default"];
      rl.current_theme_id = "default";
      touchAndSave(true);
    }
  };

  // ============================================================
  // 2. HEXAGON LAND (1:1 gamification/hexagon_land.py)
  // ============================================================
  var KEYS_COST = 5000;
  var HEX_LEVEL_TITLES = [
    [0, "hexland_level_title_0", "Drifting Sandbank"],
    [2, "hexland_level_title_1", "Tiny Tidepool"],
    [4, "hexland_level_title_2", "Quiet Cove"],
    [6, "hexland_level_title_3", "Sprouting Cay"],
    [8, "hexland_level_title_4", "Lantern Harbor"],
    [10, "hexland_level_title_5", "Windmill Shoals"],
    [13, "hexland_level_title_6", "Coral Terrace"],
    [16, "hexland_level_title_7", "Starlight Archipelago"],
    [20, "hexland_level_title_8", "Sovereign Haven"],
    [25, "hexland_level_title_9", "Eternal Hexagon Isle"]
  ];

  function hexLevelFromLands(lands) {
    return Math.floor(Math.sqrt(Math.max(0, 2 * Math.floor(Number(lands) || 0))));
  }
  function hexLandsForLevel(level) {
    var l = Math.max(0, Math.floor(Number(level) || 0));
    return Math.floor((l * l + 1) / 2);
  }
  function hexLevelTitle(level) {
    var out = HEX_LEVEL_TITLES[0];
    for (var i = 0; i < HEX_LEVEL_TITLES.length; i++) {
      if (level >= HEX_LEVEL_TITLES[i][0]) out = HEX_LEVEL_TITLES[i];
    }
    return tr(out[1], out[2]);
  }
  function hexCoinRate(st) {
    var tiles = st.tiles || {};
    var count = Object.keys(tiles).length;
    var habitats = 0;
    Object.keys(tiles).forEach(function (k) {
      var sp = tiles[k] && tiles[k].spots;
      if (!sp) return;
      Object.keys(sp).forEach(function (sk) {
        if (sp[sk] && sp[sk].category === "inhabitant") habitats++;
      });
    });
    return 1 + Math.min(4, Math.floor(count / 12)) + Math.min(3, Math.floor(habitats / 4)) + (st.keys_of_the_island ? 0.5 : 0);
  }

  var hexagon = {
    KEYS_COST: KEYS_COST,
    levelFromLands: hexLevelFromLands,
    landsForLevel: hexLandsForLevel,
    levelTitle: hexLevelTitle,
    coinRate: function () { return hexCoinRate(ensureStore().hexagon_land); },
    getState: function () {
      var st = ensureStore().hexagon_land;
      var lands = Object.keys(st.tiles || {}).length;
      var lvl = hexLevelFromLands(lands);
      return Object.assign({}, clone(st), {
        lands: lands,
        level: lvl,
        level_title: hexLevelTitle(lvl),
        next_level_lands: hexLandsForLevel(lvl + 1),
        coin_rate: hexCoinRate(st),
        keys_cost: KEYS_COST
      });
    },
    onReview: function (grade) {
      var st = ensureStore().hexagon_land;
      if (!st.enabled) return null;
      var today = todayIso();
      if (st.last_study_day !== today) {
        st.today_reviews = 0;
        st.streak = st.last_study_day ? (st.streak || 0) + 1 : 1;
        st.last_study_day = today;
      }
      st.today_reviews = (st.today_reviews || 0) + 1;
      var total = hexCoinRate(st) + (Number(grade) >= 4 ? 1 : 0) + (Number(st.hex_coin_fraction) || 0);
      var gain = Math.max(1, Math.floor(total));
      st.hex_coin_fraction = Math.max(0, total - gain);
      st.hex_coins = (st.hex_coins || 0) + gain;
      touchAndSave();
      return { coinsGained: gain, hexCoins: st.hex_coins };
    },
    expandTile: function (q, r, terrainKey, costCoins) {
      var st = ensureStore().hexagon_land;
      var key = q + "," + r;
      if (st.tiles[key]) return { ok: false, error: "Tile already exists." };
      var n = Object.keys(st.tiles).length;
      var price = Number(costCoins != null ? costCoins : Math.min(180, 15 + Math.floor(n * 3)));
      if ((st.hex_coins || 0) < price) return { ok: false, error: "Not enough Hex Coins (" + price + " needed)." };
      st.hex_coins -= price;
      st.tiles[key] = { terrain: terrainKey || "grass", spots: {} };
      st.last_message = "Expanded island at (" + key + ").";
      touchAndSave(true);
      return { ok: true, state: this.getState() };
    },
    paintTerrain: function (coordKey, terrainKey, costCoins) {
      var st = ensureStore().hexagon_land;
      var t = st.tiles[coordKey];
      if (!t) return { ok: false, error: "Select an existing tile first." };
      var token = "terrain:" + terrainKey;
      var isOwned = (st.owned_items || []).indexOf(token) >= 0;
      var price = isOwned ? 0 : Number(costCoins || 15);
      if ((st.hex_coins || 0) < price) return { ok: false, error: "Not enough Hex Coins." };
      st.hex_coins -= price;
      if (!isOwned) st.owned_items.push(token);
      t.terrain = terrainKey;
      touchAndSave(true);
      return { ok: true, state: this.getState() };
    },
    placeSpot: function (coordKey, spotKey, category, itemKey, costCoins) {
      var st = ensureStore().hexagon_land;
      var t = st.tiles[coordKey];
      if (!t) return { ok: false, error: "Select an existing tile first." };
      var token = category + ":" + itemKey;
      var isOwned = (st.owned_items || []).indexOf(token) >= 0;
      var price = isOwned ? 0 : Number(costCoins || 20);
      if ((st.hex_coins || 0) < price) return { ok: false, error: "Not enough Hex Coins (" + price + " needed)." };
      st.hex_coins -= price;
      if (!isOwned) st.owned_items.push(token);
      t.spots = t.spots || {};
      if (!itemKey || category === "erase") {
        delete t.spots[spotKey || "center"];
      } else {
        t.spots[spotKey || "center"] = { category: category, item: itemKey };
      }
      touchAndSave(true);
      return { ok: true, state: this.getState() };
    },
    buyKeys: function () {
      var st = ensureStore().hexagon_land;
      if (st.keys_of_the_island) return { ok: true, message: tr("hexland_keys_owned_message", "You already own the Keys of the Island.") };
      if ((st.hex_coins || 0) < KEYS_COST) {
        return { ok: false, error: "You need " + KEYS_COST + " Hex Coins to claim the Keys of the Island." };
      }
      st.hex_coins -= KEYS_COST;
      st.keys_of_the_island = true;
      st.last_message = tr("hexland_keys_bought_message", "Keys of the Island claimed! You can now rename your island.");
      touchAndSave(true);
      return { ok: true, message: st.last_message, state: this.getState() };
    },
    setIslandName: function (name) {
      var st = ensureStore().hexagon_land;
      if (!st.keys_of_the_island) return { ok: false, error: "Buy the Keys of the Island (5,000 Hex Coins) to rename." };
      var clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 40) || "Hexagon Land";
      st.island_name = clean;
      touchAndSave(true);
      return { ok: true, island_name: clean };
    }
  };

  // ============================================================
  // 3. ONIGIMON (1:1 gamification/onigimon.py + AnkimonBridge)
  // ============================================================
  var ONIGIMON_DIFF = {
    bulbassaur: { reward_multiplier: 0.75, missed_day_decay: 10, wrong_answer_penalty: 2, reward_setback: 1, comet_interval: 5, star_piece_chance: 0.18, bonus_amount_chance: 0.35, market_coin_chance: 0.70, market_gift_bonus_chance: 0.40 },
    pikachu:    { reward_multiplier: 1.00, missed_day_decay: 15, wrong_answer_penalty: 4, reward_setback: 1, comet_interval: 7, star_piece_chance: 0.12, bonus_amount_chance: 0.25, market_coin_chance: 0.55, market_gift_bonus_chance: 0.25 },
    charizard:  { reward_multiplier: 1.75, missed_day_decay: 22, wrong_answer_penalty: 7, reward_setback: 2, comet_interval: 10, star_piece_chance: 0.06, bonus_amount_chance: 0.12, market_coin_chance: 0.35, market_gift_bonus_chance: 0.12 }
  };

  function clamp100(v) { return Math.max(0, Math.min(100, Math.round(Number(v) || 0))); }

  function ensureCompanionRecord(st, baseMon) {
    if (!baseMon) return null;
    var id = String(baseMon.ankimon_id || baseMon.individual_id || baseMon.id);
    st.companions = st.companions || {};
    if (!st.companions[id]) {
      st.companions[id] = {
        ankimon_id: id,
        pokedex_id: Number(baseMon.pokedex_id || 25),
        name: baseMon.name || "Pikachu",
        nickname: baseMon.nickname || "",
        level: Number(baseMon.level || 5),
        xp: Number(baseMon.xp || 0),
        hp: Number(baseMon.hp || baseMon.max_hp || 45),
        max_hp: Number(baseMon.max_hp || 45),
        attack: Number(baseMon.attack || 55),
        defense: Number(baseMon.defense || 40),
        speed: Number(baseMon.speed || 90),
        types: baseMon.types || ["Electric"],
        shiny: !!baseMon.shiny,
        is_favorite: !!baseMon.is_favorite,
        sprite_url: baseMon.sprite_url || "",
        animated_sprite_url: baseMon.animated_sprite_url || baseMon.sprite_url || "",
        hunger: 85,
        energy: 85,
        happiness: 85,
        cleanliness: 85,
        bond_level: 1,
        bond_xp: 0
      };
    } else {
      var rec = st.companions[id];
      rec.name = baseMon.name || rec.name;
      rec.level = Number(baseMon.level || rec.level);
      if (baseMon.sprite_url) rec.sprite_url = baseMon.sprite_url;
      if (baseMon.types && baseMon.types.length) rec.types = baseMon.types;
    }
    return st.companions[id];
  }

  function addBondXp(comp, delta) {
    comp.bond_xp = Math.max(0, (comp.bond_xp || 0) + delta);
    var need = function (lvl) { return 30 + lvl * 20; };
    while (comp.bond_xp >= need(comp.bond_level || 1)) {
      comp.bond_xp -= need(comp.bond_level || 1);
      comp.bond_level = (comp.bond_level || 1) + 1;
    }
  }

  var onigimon = {
    DIFFICULTIES: ONIGIMON_DIFF,
    bridgeStatus: function () {
      return (G.OSRAddons && G.OSRAddons.ankimon) ? G.OSRAddons.ankimon.status() : "missing";
    },
    activeCompanion: function () {
      var st = ensureStore().onigimon;
      var bridge = G.OSRAddons && G.OSRAddons.ankimon;
      if (!bridge || bridge.status() !== "ready") return null;
      var list = bridge.getCollection();
      if (!list.length) return null;
      var want = String(st.active_companion_id || "");
      var found = list.find(function (p) { return String(p.ankimon_id) === want; }) || bridge.getMainPokemon() || list[0];
      if (found) st.active_companion_id = String(found.ankimon_id);
      return ensureCompanionRecord(st, found);
    },
    setActiveCompanion: function (id) {
      var bridge = G.OSRAddons && G.OSRAddons.ankimon;
      if (!bridge || bridge.status() !== "ready") return { ok: false, error: "Ankimon is not installed." };
      var st = ensureStore().onigimon;
      st.active_companion_id = String(id);
      if (bridge.setMainPokemon) bridge.setMainPokemon(id);
      var comp = this.activeCompanion();
      touchAndSave(true);
      return { ok: true, companion: comp };
    },
    renameActiveCompanion: function (nick) {
      var comp = this.activeCompanion();
      if (!comp) return { ok: false, error: "No active companion." };
      comp.nickname = String(nick || "").trim().slice(0, 32);
      touchAndSave(true);
      return { ok: true, nickname: comp.nickname };
    },
    widgetPayload: function () {
      var s = ensureStore();
      var st = s.onigimon;
      var bStatus = this.bridgeStatus();
      var comp = bStatus === "ready" ? this.activeCompanion() : null;
      var diff = ONIGIMON_DIFF[st.difficulty] || ONIGIMON_DIFF.pikachu;
      return {
        enabled: !!st.enabled,
        bridgeStatus: bStatus,
        status: !st.enabled ? "disabled" : bStatus,
        difficulty: st.difficulty || "pikachu",
        tone: st.tone || "herdier",
        show_reviewer_hud: st.show_reviewer_hud !== false,
        scenario: st.scenario || "oni/assets/games/onigimon/scenarios/nature/default.jpg",
        companion: comp,
        inventory: clone(st.inventory || {}),
        star_pieces: st.star_pieces || 0,
        comet_shards: st.comet_shards || 0,
        taiyaki_coins: s.restaurant_level.taiyaki_coins || 0,
        today_review_count: st.today_review_count || 0,
        current_streak: st.current_streak || 0,
        reward_progress: st.reviews_since_reward || 0,
        reward_interval: Math.max(4, Math.round(8 * diff.reward_multiplier)),
        last_message: st.last_message || "",
        daily_gift_claimed: st.last_daily_gift_day === todayIso(),
        market: this.getMarket()
      };
    },
    getMarket: function () {
      var st = ensureStore().onigimon;
      var today = todayIso();
      if (st.market_day === today && Array.isArray(st.market_items) && st.market_items.length) {
        return { day: today, items: st.market_items, giftClaimed: st.last_market_gift_day === today };
      }
      st.market_day = today;
      st.market_items = [
        { key: "berry_cheri", label: "Cheri Berry", price: 12, currency: "taiyaki", purchased: false },
        { key: "berry_sitrus", label: "Sitrus Berry", price: 20, currency: "taiyaki", purchased: false },
        { key: "poke_candies", label: "Poké-candies", price: 25, currency: "taiyaki", purchased: false },
        { key: "exp_candy", label: "EXP Candy M", price: 1, currency: "star_pieces", purchased: false },
        { key: "mints", label: "Attack Mint", price: 2, currency: "star_pieces", purchased: false },
        { key: "pokeballs", label: "Pokéball", price: 15, currency: "taiyaki", purchased: false }
      ];
      return { day: today, items: st.market_items, giftClaimed: st.last_market_gift_day === today };
    },
    buyMarketItem: function (key) {
      var s = ensureStore();
      var st = s.onigimon;
      var m = this.getMarket();
      var entry = m.items.find(function (x) { return x.key === key; });
      if (!entry) return { ok: false, error: "Item not in today's market." };
      if (entry.purchased) return { ok: false, error: "Already bought today." };
      if (entry.currency === "star_pieces") {
        if ((st.star_pieces || 0) < entry.price) return { ok: false, error: "Not enough Star Pieces." };
        st.star_pieces -= entry.price;
      } else {
        if ((s.restaurant_level.taiyaki_coins || 0) < entry.price) return { ok: false, error: "Not enough Taiyaki Coins." };
        s.restaurant_level.taiyaki_coins -= entry.price;
      }
      entry.purchased = true;
      st.inventory[key] = (st.inventory[key] || 0) + 1;
      st.last_message = "Bought " + entry.label + "!";
      touchAndSave(true);
      return { ok: true, payload: this.widgetPayload() };
    },
    claimDailyGift: function () {
      var st = ensureStore().onigimon;
      var comp = this.activeCompanion();
      if (!comp) return { ok: false, error: "No companion ready." };
      var today = todayIso();
      if (st.last_daily_gift_day === today) return { ok: false, error: "Today's gift is already claimed." };
      st.last_daily_gift_day = today;
      var pool = ["berry_cheri", "berry_oran", "berry_sitrus", "poke_candies", "pokeballs"];
      var pick = pool[Math.floor(Math.random() * pool.length)];
      st.inventory[pick] = (st.inventory[pick] || 0) + 2;
      addBondXp(comp, 10);
      st.last_message = (comp.nickname || comp.name) + " brought you 2x " + pick.replace(/_/g, " ") + "!";
      touchAndSave(true);
      return { ok: true, item: pick, amount: 2, message: st.last_message };
    },
    useItem: function (key) {
      var st = ensureStore().onigimon;
      var comp = this.activeCompanion();
      if (!comp) return { ok: false, error: "Install Ankimon and pick a companion first." };
      var name = comp.nickname || comp.name;
      if (key === "play_action") {
        var today = todayIso();
        if (st.play_uses_day !== today) { st.play_uses_day = today; st.play_uses_today = 0; }
        if (st.play_uses_today >= 3) return { ok: false, error: name + " already played 3 times today! Study more or use an item." };
        st.play_uses_today++;
        comp.happiness = clamp100(comp.happiness + 18);
        comp.energy = clamp100(comp.energy - 8);
        addBondXp(comp, 8);
        st.last_message = "Played with " + name + "! Happiness +18.";
      } else if (key === "train_action") {
        if (comp.energy < 15) return { ok: false, error: name + " is too tired to train." };
        comp.energy = clamp100(comp.energy - 14);
        comp.cleanliness = clamp100(comp.cleanliness - 6);
        comp.xp = (comp.xp || 0) + 25;
        addBondXp(comp, 10);
        st.last_message = name + " trained hard! +25 XP.";
      } else if (key === "groom_action") {
        comp.cleanliness = clamp100(comp.cleanliness + 24);
        comp.happiness = clamp100(comp.happiness + 6);
        addBondXp(comp, 6);
        st.last_message = "Groomed " + name + "! Cleanliness +24.";
      } else if (key === "rest_action") {
        comp.energy = clamp100(comp.energy + 28);
        comp.hp = Math.min(comp.max_hp || 45, (comp.hp || 0) + 15);
        st.last_message = name + " took a cozy nap! Energy +28.";
      } else if (key === "daily_gift_action") {
        return this.claimDailyGift();
      } else {
        if ((st.inventory[key] || 0) <= 0) return { ok: false, error: "You don't have any left!" };
        st.inventory[key] -= 1;
        if (key.indexOf("berry_") === 0 || key === "curry_ingredients") {
          comp.hunger = clamp100(comp.hunger + 16);
          comp.happiness = clamp100(comp.happiness + 6);
          comp.hp = Math.min(comp.max_hp || 45, (comp.hp || 0) + 8);
          addBondXp(comp, 6);
          st.last_message = "Fed " + name + " (" + key.replace(/_/g, " ") + ")!";
        } else if (key === "exp_candy" || key === "poke_candies") {
          comp.xp = (comp.xp || 0) + 40;
          if (comp.xp >= comp.level * 100) { comp.xp -= comp.level * 100; comp.level += 1; }
          comp.happiness = clamp100(comp.happiness + 10);
          addBondXp(comp, 12);
          st.last_message = name + " loved the candy! Level " + comp.level + ".";
        } else {
          comp.attack = (comp.attack || 40) + 2;
          comp.happiness = clamp100(comp.happiness + 5);
          addBondXp(comp, 6);
          st.last_message = "Used " + key.replace(/_/g, " ") + " on " + name + "!";
        }
      }
      touchAndSave(true);
      return { ok: true, message: st.last_message, payload: this.widgetPayload() };
    },
    onReview: function (grade) {
      var st = ensureStore().onigimon;
      if (!st.enabled || this.bridgeStatus() !== "ready") return null;
      var comp = this.activeCompanion();
      if (!comp) return null;
      var diff = ONIGIMON_DIFF[st.difficulty] || ONIGIMON_DIFF.pikachu;
      var today = todayIso();
      if (Number(grade) === 1) {
        comp.happiness = clamp100(comp.happiness - diff.wrong_answer_penalty);
        st.reviews_since_reward = Math.max(0, (st.reviews_since_reward || 0) - diff.reward_setback);
        touchAndSave();
        return { wrong: true };
      }
      if (st.last_study_day !== today) {
        st.today_review_count = 0;
        st.current_streak = st.last_study_day ? (st.current_streak || 0) + 1 : 1;
        st.last_study_day = today;
      }
      st.today_review_count = (st.today_review_count || 0) + 1;
      comp.energy = clamp100(comp.energy + 1);
      comp.happiness = clamp100(comp.happiness + 2);
      addBondXp(comp, Number(grade) >= 4 ? 4 : 2);
      var interval = Math.max(4, Math.round(8 * diff.reward_multiplier));
      st.reviews_since_reward = (st.reviews_since_reward || 0) + 1;
      var earnedComet = st.today_review_count % diff.comet_interval === 0;
      if (earnedComet) st.comet_shards = (st.comet_shards || 0) + 1;
      var reward = null;
      if (st.reviews_since_reward >= interval) {
        st.reviews_since_reward = 0;
        var items = ["berry_cheri", "berry_oran", "berry_pecha", "berry_sitrus", "poke_candies", "pokeballs"];
        var itemKey = items[Math.floor(Math.random() * items.length)];
        st.inventory[itemKey] = (st.inventory[itemKey] || 0) + 1;
        var star = Math.random() < diff.star_piece_chance;
        if (star) st.star_pieces = (st.star_pieces || 0) + 1;
        st.last_message = (comp.nickname || comp.name) + " found " + itemKey.replace(/_/g, " ") + (star ? " + 1 Star Piece!" : "!");
        reward = { itemKey: itemKey, starPiece: star };
        if (st.notifications_enabled !== false) {
          notify({ id: "onigimon_reward", variant: "onigimon", name: "Onigimon Reward", description: st.last_message, iconImage: comp.sprite_url || assetUrl("oni/assets/games/pokemon_pikachu.webp") });
        }
      }
      // Forward to Ankimon wild encounter / catch loop if present
      var encounter = null;
      if (G.OSRAddons && G.OSRAddons.ankimon && typeof G.OSRAddons.ankimon.onReview === "function") {
        encounter = G.OSRAddons.ankimon.onReview(grade);
      }
      touchAndSave();
      return { reward: reward, encounter: encounter, cometShard: earnedComet };
    }
  };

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
      var hasDue = !!(G.OSR && G.OSR.review && G.OSR.review.queue && G.OSR.review.queue.length > 0);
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
      title: "Welcome to Onigiri inside Socrates",
      category: "Release",
      date: "2026-12-15",
      body: "All Onigiri features — Nook Level, Hexagon Land, Onigimon, Focus Dango, Mochi Messages, Pomodoro, Hashi Notes, Prep Station, and Onigiri Settings — now run natively in the Socrates HTML app."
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
  // 9. IMMERSION MODES & REVIEW ORCHESTRATION
  // ============================================================
  function applyChrome(win) {
    var w = win || G;
    var s = ensureStore();
    try {
      var doc = w.document;
      if (!doc || !doc.documentElement) return;
      var root = doc.documentElement;
      var mode = s.maxHide ? "zen" : s.flowMode ? "flow" : s.hideNativeHeaderAndBottomBar ? "focus" : "off";
      root.setAttribute("data-oni-mode", mode);
      root.setAttribute("data-oni-sidebar-pos", s.sidebarPosition === "right" ? "right" : "left");
      if (doc.body) {
        var isRight = s.sidebarPosition === "right";
        var side = doc.querySelector(".ba-side");
        if (side) side.classList.toggle("is-right", isRight);
      }
      w.onigiriNotificationMode = s.onigiri_reviewer_notification_mode || "classic";
      w.onigiriNotificationDuration = Number(s.onigiri_notification_duration_ms || 5200);
      w.onigiriSilentNotifications = !!s.onigiri_reviewer_silent_notifications;
      w.onigiriNotificationPositionCssText = (w.OnigiriNotifications && w.OnigiriNotifications.positionCssFor)
        ? w.OnigiriNotifications.positionCssFor(s.onigiri_reviewer_notification_position || "top-center")
        : "";
    } catch (e) {}
  }

  function onReview(card, grade, ms) {
    var s = ensureStore();
    if (s.restaurant_level && s.restaurant_level.enabled) nook.onReview(grade);
    if (s.hexagon_land && s.hexagon_land.enabled) hexagon.onReview(grade);
    if (s.onigimon && s.onigimon.enabled) onigimon.onReview(grade);
    if (s.mochi_messages && s.mochi_messages.enabled) mochi.onReview();
    if (G.OSRAddons && typeof G.OSRAddons.onReview === "function") G.OSRAddons.onReview(card, grade, ms);
    try { G.dispatchEvent(new CustomEvent("osr-onigiri-review", { detail: { grade: grade } })); } catch (e) {}
  }

  function onUndo() {
    var s = ensureStore();
    if (s.restaurant_level && s.restaurant_level.enabled) nook.onUndo();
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
        ".oni-m-back{position:fixed;inset:0;z-index:99999;background:rgba(12,14,18,.52);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:18px;font-family:var(--rf-font,'Poppins',system-ui,sans-serif);}" +
        ".oni-m-box{width:min(860px,96vw);max-height:90vh;display:flex;flex-direction:column;border-radius:22px;background:var(--rf-panel,var(--rf-bg,#fff));color:var(--rf-fg,#1d1d1f);border:1px solid var(--rf-border,rgba(0,0,0,.1));box-shadow:0 24px 60px rgba(0,0,0,.28);overflow:hidden;}" +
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
    var prev = doc.getElementById("oni-active-modal");
    if (prev) prev.remove();
    var back = doc.createElement("div");
    back.id = "oni-active-modal";
    back.className = "oni-m-back";
    back.setAttribute("role", "dialog");
    back.setAttribute("aria-modal", "true");
    var box = doc.createElement("div");
    box.className = "oni-m-box" + (opts.wide ? " is-wide" : "");
    var head = doc.createElement("div");
    head.className = "oni-m-head";
    var ht = doc.createElement("div");
    ht.className = "oni-m-head-t";
    var h2 = doc.createElement("h2");
    h2.textContent = opts.title || "Onigiri";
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
    function close() {
      doc.removeEventListener("keydown", onKey);
      if (back.parentNode) back.remove();
      opts.onClose && opts.onClose();
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    closeBtn.onclick = close;
    back.addEventListener("mousedown", function (e) { if (e.target === back) close(); });
    doc.addEventListener("keydown", onKey);
    doc.body.appendChild(back);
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
  function openModalModule(modRel, openerName, args) {
    return loadModule(modRel).then(function () {
      if (G.OSROnigiriUI && typeof G.OSROnigiriUI[openerName] === "function") {
        return G.OSROnigiriUI[openerName](args || {});
      }
      throw new Error("Missing UI opener: " + openerName);
    });
  }

  function openSettingsUI(container, opts) {
    if (!container) return Promise.resolve(null);
    var doc = container.ownerDocument;
    var seq = (container._oswSeq = (container._oswSeq || 0) + 1);
    return Promise.all([
      ensureCss(doc, "osw-settings-css", "oni/modules/settings_ui.css"),
      loadModule("oni/modules/settings_schema.js"),
      loadModule("oni/modules/settings_ui.js")
    ]).then(function () {
      if (container._oswSeq !== seq || !container.isConnected) return null;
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
    ensureTranslations: ensureTranslations,
    tr: tr,
    getConfig: ensureStore,
    save: touchAndSave,
    notify: notify,
    applyChrome: applyChrome,
    onReview: onReview,
    onUndo: onUndo,
    nook: nook,
    hexagon: hexagon,
    onigimon: onigimon,
    focusDango: focusDango,
    mochi: mochi,
    comms: comms,
    pomodoro: pomodoro,
    hashi: hashi,
    prep: prep,
    openSettingsUI: openSettingsUI,
    openSettingsPage: openSettingsPage,
    showModal: showModal,
    openNook: function () { return openModalModule("oni/modules/nook_level.js", "openNook"); },
    openStore: function () { return openModalModule("oni/modules/taiyaki_store.js", "openStore"); },
    openCommunications: function () { return openModalModule("oni/modules/communications.js", "openCommunications"); },
    openHexagon: function () { return openModalModule("oni/modules/hexagon_land.js", "openHexagon"); },
    openOnigimon: function () { return openModalModule("oni/modules/onigimon.js", "openOnigimon"); },
    openHashiNotes: function (a) { return openModalModule("oni/modules/hashi.js", "openNotes", a); },
    openHashiGallery: function () { return openModalModule("oni/modules/hashi.js", "openGallery"); },
    openPrepStation: function () { return openModalModule("oni/modules/prep_station.js", "openPrep"); },
    openKitchen: function () { return openModalModule("oni/modules/onigiri_kitchen.js", "openKitchen"); }
  };

  // Preload translations silently when idle so localization strings work everywhere
  if (typeof setTimeout === "function") {
    setTimeout(function () { ensureTranslations(); }, 150);
  }
})(typeof window !== "undefined" ? window : globalThis);
