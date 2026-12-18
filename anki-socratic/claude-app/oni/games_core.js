/* Socrates games pack: Nook Level, Hexagon Land, Onigimon and Onigiri Kitchen
   state and review rewards (1:1 port of Onigiri's gamification/*.py).
   Part of the optional games pack: oni/onigiri_core.js loads this file only
   once the pack is downloaded and turned on, then hands each review to it. */
(function (G) {
  "use strict";
  var O = G.OSROnigiri;
  if (!O || O.nook) return;
  var ensureStore = O.getConfig, touchAndSave = O.save, notify = O.notify, tr = O.tr, assetUrl = O.assetUrl;
  var defaultState = O.DEFAULT_CONFIG;
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function todayIso() {
    var now = new Date();
    return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
  }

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

  var DAILY_SPECIAL_POOL = [
    { id: "shio_musubi", name: "Shio Musubi", jp: "塩むすび", rarity: "common", tipBonus: 1, desc: "Classic sea-salt rice ball pressed warm by hand." },
    { id: "shake_onigiri", name: "Salmon Onigiri", jp: "鮭おにぎり", rarity: "common", tipBonus: 1, desc: "Flaked grilled Hokkaido salmon tucked in crisp nori." },
    { id: "ume_onigiri", name: "Ume Plum Onigiri", jp: "梅おにぎり", rarity: "common", tipBonus: 1, desc: "Tart pickled plum to wake up your study session." },
    { id: "tuna_mayo", name: "Tuna Mayo Onigiri", jp: "ツナマヨ", rarity: "common", tipBonus: 1, desc: "Comforting convenience-store favorite." },
    { id: "mentai_butter", name: "Seared Mentaiko Butter", jp: "炙り明太バター", rarity: "rare", tipBonus: 3, desc: "Rich spiced cod roe seared with cultured butter." },
    { id: "yaki_onigiri", name: "Soy Yaki-Onigiri", jp: "焼きおにぎり", rarity: "rare", tipBonus: 3, desc: "Binchotan-toasted rice triangle glazed in dashi soy." },
    { id: "ikura_musubi", name: "Glittering Ikura Crown", jp: "いくら御結び", rarity: "epic", tipBonus: 5, desc: "Jewel-bright salmon roe over seasoned koshihikari rice." },
    { id: "matcha_ochazuke", name: "Matcha Gold-Leaf Ochazuke", jp: "金箔抹茶茶漬け", rarity: "legendary", tipBonus: 8, desc: "Imperial emerald Uji tea poured over toasted rice & sea bream." }
  ];

  function rollDailySpecialDish(rl) {
    var ds = ensureDailySpecial(rl);
    if (ds.claimed && ds.dish) return ds.dish;
    rl.specials_book = Array.isArray(rl.specials_book) ? rl.specials_book : [];
    var r = Math.random();
    var rarity = r < 0.06 ? "legendary" : r < 0.22 ? "epic" : r < 0.55 ? "rare" : "common";
    var pool = DAILY_SPECIAL_POOL.filter(function (d) { return d.rarity === rarity; });
    var pick = pool[Math.floor(Math.random() * pool.length)] || DAILY_SPECIAL_POOL[0];
    ds.claimed = true;
    ds.dish = Object.assign({ earnedOn: todayIso() }, pick);
    var existing = rl.specials_book.find(function (x) { return x.id === pick.id; });
    if (existing) existing.count = (existing.count || 1) + 1;
    else rl.specials_book.push(Object.assign({ count: 1, earnedOn: todayIso() }, pick));
    return ds.dish;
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
          var awardedDish = rollDailySpecialDish(rl);
          notifs.push({
            id: "daily_special_complete",
            name: tr("daily_special_complete_msg", "Daily Special complete!"),
            description: (awardedDish ? (awardedDish.jp + " " + awardedDish.name + " (" + awardedDish.rarity + ") · ") : "") + "+" + bonusCoins + " Taiyaki Coins",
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
    getSpecialsBook: function () {
      var rl = ensureStore().restaurant_level;
      return Array.isArray(rl.specials_book) ? rl.specials_book.slice() : [];
    },
    claimDailySpecial: function () {
      var rl = ensureStore().restaurant_level;
      var ds = ensureDailySpecial(rl);
      if (!ds.completed) return { ok: false, error: "Complete today's review goal (" + (ds.progress || 0) + "/" + (ds.target || 50) + ") to cook today's Daily Special!" };
      if (ds.claimed) return { ok: false, error: "Today's Daily Special was already added to your Specials Book." };
      var dish = rollDailySpecialDish(rl);
      touchAndSave(true);
      return { ok: true, dish: dish, book: rl.specials_book.slice() };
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
      if (p.level < 5) return { ok: false, needLevel: 5, error: "Reach Level 5 to rename your Nook." };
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

  var HEX_SPOTS = ["top_left", "top_right", "middle_left", "center", "middle_right", "bottom_left", "bottom_right", "top", "bottom"];
  var hexUndoStack = [];

  function pushHexUndo(st) {
    hexUndoStack.push({ tiles: clone(st.tiles || {}), hex_coins: st.hex_coins || 0, owned_items: clone(st.owned_items || []) });
    if (hexUndoStack.length > 25) hexUndoStack.shift();
  }

  var hexagon = {
    KEYS_COST: KEYS_COST,
    SPOT_KEYS: HEX_SPOTS,
    levelFromLands: hexLevelFromLands,
    landsForLevel: hexLandsForLevel,
    levelTitle: hexLevelTitle,
    coinRate: function () { return hexCoinRate(ensureStore().hexagon_land); },
    canUndo: function () { return hexUndoStack.length > 0; },
    undo: function () {
      if (!hexUndoStack.length) return { ok: false, error: "Nothing to undo." };
      var st = ensureStore().hexagon_land;
      var prev = hexUndoStack.pop();
      st.tiles = prev.tiles;
      st.hex_coins = prev.hex_coins;
      st.owned_items = prev.owned_items;
      touchAndSave(true);
      return { ok: true, state: this.getState() };
    },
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
        keys_cost: KEYS_COST,
        can_undo: hexUndoStack.length > 0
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
      pushHexUndo(st);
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
      var price = isOwned ? 0 : Number(costCoins != null ? costCoins : 15);
      if ((st.hex_coins || 0) < price) return { ok: false, error: "Not enough Hex Coins." };
      pushHexUndo(st);
      st.hex_coins -= price;
      if (!isOwned) st.owned_items.push(token);
      t.terrain = terrainKey;
      touchAndSave(true);
      return { ok: true, state: this.getState() };
    },
    placeSpot: function (coordKey, spotKey, category, itemKey, costCoins, partsMeta) {
      var st = ensureStore().hexagon_land;
      var t = st.tiles[coordKey];
      if (!t) return { ok: false, error: "Select an existing tile first." };
      var sk = HEX_SPOTS.indexOf(spotKey) >= 0 ? spotKey : "center";
      t.spots = t.spots || {};
      if (!itemKey || category === "erase") {
        if (!t.spots[sk]) return { ok: false, error: "Spot is already empty." };
        pushHexUndo(st);
        delete t.spots[sk];
        touchAndSave(true);
        return { ok: true, state: this.getState() };
      }
      var token = category + ":" + itemKey;
      var isOwned = (st.owned_items || []).indexOf(token) >= 0;
      var price = isOwned ? 0 : Number(costCoins != null ? costCoins : 20);
      if ((st.hex_coins || 0) < price) return { ok: false, error: "Not enough Hex Coins (" + price + " needed)." };
      pushHexUndo(st);
      st.hex_coins -= price;
      if (!isOwned) st.owned_items.push(token);
      t.spots[sk] = Object.assign({ category: category, item: itemKey }, partsMeta || {});
      touchAndSave(true);
      return { ok: true, state: this.getState() };
    },
    placeItem: function (q, r, slot, itemId, category, costCoins, partsMeta) {
      var coordKey = String(q).indexOf(",") >= 0 ? String(q) : (q + "," + r);
      if (category === "terrain") return this.paintTerrain(coordKey, itemId, costCoins);
      return this.placeSpot(coordKey, slot || "center", category || "decor", itemId, costCoins, partsMeta);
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
      if (rec) {
        rec.name = baseMon.name || rec.name;
        rec.pokedex_id = Number(baseMon.pokedex_id || rec.pokedex_id);
        rec.level = Number(baseMon.level || rec.level);
        rec.xp = Number(baseMon.xp != null ? baseMon.xp : rec.xp || 0);
        rec.hp = Number(baseMon.hp != null ? baseMon.hp : rec.hp || 45);
        rec.max_hp = Number(baseMon.max_hp || rec.max_hp || 45);
        rec.attack = Number(baseMon.attack || rec.attack || 50);
        rec.defense = Number(baseMon.defense || rec.defense || 45);
        rec.speed = Number(baseMon.speed || rec.speed || 50);
        rec.status = String(baseMon.status || "");
        rec.shiny = !!baseMon.shiny;
        if (baseMon.sprite_url) rec.sprite_url = baseMon.sprite_url;
        if (baseMon.animated_sprite_url) rec.animated_sprite_url = baseMon.animated_sprite_url;
        if (baseMon.types && baseMon.types.length) rec.types = baseMon.types;
      }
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
      var bridge = G.OSRAddons && G.OSRAddons.ankimon;
      var comp = bStatus === "ready" ? this.activeCompanion() : null;
      var ankStatus = (bridge && bridge.getStatus) ? bridge.getStatus() : {};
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
        wild: ankStatus.wild || null,
        party: ankStatus.party || [],
        pokecoins: ankStatus.pokecoins || 0,
        bag: ankStatus.bag || {},
        battleLog: ankStatus.battleLog || [],
        pokedex: ankStatus.pokedex || { seen: [], caught: [] },
        encounterProgress: ankStatus.encounterProgress || 0,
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
        hudPos: st.hudPos || null,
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
        var wildTurn = null;
        if (G.OSRAddons && G.OSRAddons.ankimon && G.OSRAddons.ankimon.getStatus && G.OSRAddons.ankimon.getStatus().wild) {
          wildTurn = G.OSRAddons.ankimon.onReview(1);
        }
        touchAndSave();
        return { wrong: true, encounter: wildTurn };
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
  // 8b. ONIGIRI KITCHEN REVIEW TRACKER (427107295)
  // ============================================================
  var kitchen = {
    defaultState: function () {
      var today = todayIso();
      return {
        version: 2,
        mon: 35,
        owned: [],
        owned_on: {},
        hidden: [],
        guests: [],
        serving: [],
        pending: {},
        takeout: { count: 0, mon: 0 },
        served_total: 0,
        served_by_deck: {},
        onigiri_made: 0,
        fish_fed: 0,
        first_seen: today,
        tutorial_done: false,
        puffle_colors: [],
        puffle_color: "",
        bird_colors: [],
        bird_color: "",
        pet_names: {},
        today: { date: today, reviews: 0, focus_done: 0, leech_guests: 0, by_deck: {} },
        pet: {
          species: null,
          name: "Tama",
          tummy: 65,
          love: 65,
          energy: 65,
          updated: Math.floor(Date.now() / 1000),
          last_seen: Math.floor(Date.now() / 1000),
          study_days: 0,
          last_study_day: "",
          total_reviews: 0,
          night_reviews: 0,
          leeches: 0,
          fish: 3,
          gifts: {},
          last_gift: 0,
          last_brush: 0,
          times_petted: 0,
          pet_points: 0,
          collar: "red",
          hat: "",
          bed: ""
        },
        pets_extra: {},
        conf: {
          reviews_per_guest: 10,
          focus_minutes: 25,
          short_break_minutes: 5,
          long_break_minutes: 15,
          sessions_before_long: 4,
          endless_focus: false,
          sound: true,
          celebrate: true,
          theme_mode: "anki"
        },
        log: {
          since: today,
          focus: [],
          breaks: [],
          idle: 0,
          resets: 0,
          mon_earned: 0,
          mon_spent: 0,
          mon_by: {},
          guests_by_kind: {},
          days: {}
        }
      };
    },
    getData: function () {
      var s = ensureStore();
      s.addons = s.addons || { installed: {} };
      s.addons.installed = s.addons.installed || {};
      var rec = s.addons.installed["427107295"];
      var d = this.defaultState();
      if (!rec) return d;
      if (!rec.kitchenData || typeof rec.kitchenData !== "object") {
        // Preserve any legacy starter-pack fields if present
        rec.kitchenData = d;
        if (rec.kitchenState && typeof rec.kitchenState === "object") {
          Object.assign(rec.kitchenData, rec.kitchenState);
        }
      }
      var kd = rec.kitchenData;
      kd.today = kd.today || d.today;
      kd.pet = kd.pet || d.pet;
      kd.conf = Object.assign({}, d.conf, kd.conf || {});
      kd.log = Object.assign({}, d.log, kd.log || {});
      kd.owned = Array.isArray(kd.owned) ? kd.owned : [];
      kd.hidden = Array.isArray(kd.hidden) ? kd.hidden : [];
      kd.guests = Array.isArray(kd.guests) ? kd.guests : [];
      kd.serving = Array.isArray(kd.serving) ? kd.serving : [];
      kd.pending = kd.pending || {};
      var today = todayIso();
      if (kd.today.date !== today) {
        kd.guests = [];
        kd.serving = [];
        kd.pending = {};
        kd.today = { date: today, reviews: 0, focus_done: 0, leech_guests: 0, by_deck: {} };
      }
      return kd;
    },
    onReview: function (card, grade) {
      if (!G.OSRAddons || !G.OSRAddons.isInstalled("427107295")) return null;
      var kd = this.getData();
      var today = todayIso();
      var col = G.OSR && G.OSR.col;
      var did = (card && (card.odid || card.did)) || 1;
      var deckName = (col && col.deck && col.deck[did] && col.deck[did].name) || "Deck";
      var key = String(did);
      kd.today.reviews = (kd.today.reviews || 0) + 1;
      kd.today.by_deck = kd.today.by_deck || {};
      kd.today.by_deck[key] = (kd.today.by_deck[key] || 0) + 1;
      kd.pending[key] = (kd.pending[key] || 0) + 1;

      var perGuest = Math.max(1, Math.round(Number((kd.conf && kd.conf.reviews_per_guest) || 10)));
      var newGuest = false;
      if (kd.pending[key] >= perGuest) {
        kd.pending[key] -= perGuest;
        kd.guests.push({ deck: deckName, kind: "regular", reviews: perGuest, ts: Math.floor(Date.now() / 1000) });
        newGuest = true;
      }
      // Check leech recovery (lapses >= 4 & answered >= 2, max 3/day)
      if (Number(grade) >= 2 && card && (card.lapses || 0) >= 4 && (kd.today.leech_guests || 0) < 3) {
        kd.today.leech_guests = (kd.today.leech_guests || 0) + 1;
        kd.guests.push({ deck: deckName, kind: "leech", reviews: 1, ts: Math.floor(Date.now() / 1000) });
        if (kd.pet) kd.pet.leeches = (kd.pet.leeches || 0) + 1;
        newGuest = true;
      }
      if (kd.pet) {
        kd.pet.tummy = Math.min(100, (kd.pet.tummy || 60) + 0.6);
        kd.pet.total_reviews = (kd.pet.total_reviews || 0) + 1;
        var hr = new Date().getHours();
        if (hr >= 22 || hr < 4) kd.pet.night_reviews = (kd.pet.night_reviews || 0) + 1;
        if (kd.pet.last_study_day !== today) {
          kd.pet.last_study_day = today;
          kd.pet.study_days = (kd.pet.study_days || 0) + 1;
        }
      }
      touchAndSave(false);
      if (newGuest) {
        try { G.dispatchEvent(new CustomEvent("osr-kitchen-guests", { detail: { count: kd.guests.length } })); } catch (e) {}
      }
      return { newGuest: newGuest, guestsWaiting: kd.guests.length };
    }
  };


  O.nook = nook;
  O.hexagon = hexagon;
  O.onigimon = onigimon;
  O.kitchen = kitchen;
  O._games = {
    onReview: function (card, grade) {
      var s = ensureStore();
      if (s.restaurant_level && s.restaurant_level.enabled) nook.onReview(grade);
      if (s.hexagon_land && s.hexagon_land.enabled) hexagon.onReview(grade);
      if (s.onigimon && s.onigimon.enabled) onigimon.onReview(grade);
      if (G.OSRAddons && G.OSRAddons.isInstalled && G.OSRAddons.isInstalled("427107295")) kitchen.onReview(card, grade);
    },
    onUndo: function () {
      var s = ensureStore();
      if (s.restaurant_level && s.restaurant_level.enabled) nook.onUndo();
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
