/* Socrates In-App Add-on / Extension Installer & Ankimon Engine
   Allows installing Anki add-ons needed by Onigiri games:
     - 1908235722 (Ankimon — unlocks Onigimon companion + Pokemon PC + wild encounters)
     - 427107295  (Onigiri Kitchen — unlocks Onigiri Kitchen mini-game)
     - 516325516 / 1799253175 / 585575504 (Bento third-party game slots)
   Supports 3 install methods:
     1. One-click import from local Anki addons21/ via Socratic Bridge (/api/addons/*)
     2. Uploading a .ankiaddon / .zip package directly in the browser (fflate + sqlite3)
     3. One-click install of the compatible built-in extension pack (works offline)
*/
(function (G) {
  "use strict";

  var host = G.OSRHostWin || (G.parent && G.parent !== G && G.parent.OSRAddons ? G.parent : G);
  if (host !== G && host.OSRAddons) {
    G.OSRAddons = host.OSRAddons;
    return;
  }

  var CATALOG = {
    "1908235722": {
      id: "1908235722",
      name: "Ankimon",
      author: "Unlucky-Life",
      desc: "Pokemon companion, Pokemon PC, wild study encounters & catching — unlocks Onigimon in Onigiri.",
      unlocks: "Onigimon",
      hasStarterPack: true,
      icon: "oni/assets/games/pokemon_pikachu.webp"
    },
    "427107295": {
      id: "427107295",
      name: "Onigiri Kitchen",
      author: "PeaceMonk",
      desc: "Cozy pixel-art restaurant & focus sprint mini-game: studying spawns deck guests & golden specials.",
      unlocks: "Onigiri Kitchen (Bento Games)",
      hasStarterPack: true,
      icon: "oni/assets/games/nook.webp"
    },
    "516325516": {
      id: "516325516",
      name: "Focumon",
      author: "Community",
      desc: "Bento mini-game slot (install via .ankiaddon or local Anki import).",
      unlocks: "Bento Games",
      hasStarterPack: false,
      icon: "oni/assets/peace_logos/Focumon.png"
    },
    "1799253175": {
      id: "1799253175",
      name: "Lofi Town",
      author: "Community",
      desc: "Bento mini-game slot (install via .ankiaddon or local Anki import).",
      unlocks: "Bento Games",
      hasStarterPack: false,
      icon: "oni/assets/peace_logos/lofi_town.png"
    },
    "585575504": {
      id: "585575504",
      name: "Senchado",
      author: "Community",
      desc: "Bento mini-game slot (install via .ankiaddon or local Anki import).",
      unlocks: "Bento Games",
      hasStarterPack: false,
      icon: "oni/assets/peace_logos/Senchado.png"
    }
  };

  var STARTERS = [
    { pokedex_id: 25, name: "Pikachu", types: ["Electric"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/25.png", localSprite: "oni/assets/games/onigimon/pikachu_pixel.webp", hp: 35, attack: 55, defense: 40, speed: 90 },
    { pokedex_id: 1, name: "Bulbasaur", types: ["Grass", "Poison"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1.png", localSprite: "oni/assets/games/onigimon/bulbasaur_pixel.webp", hp: 45, attack: 49, defense: 49, speed: 45 },
    { pokedex_id: 4, name: "Charmander", types: ["Fire"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/4.png", localSprite: "oni/assets/games/onigimon/charizard_pixel.webp", hp: 39, attack: 52, defense: 43, speed: 65 },
    { pokedex_id: 7, name: "Squirtle", types: ["Water"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/7.png", localSprite: "oni/assets/games/pokemon_pikachu.webp", hp: 44, attack: 48, defense: 65, speed: 43 },
    { pokedex_id: 133, name: "Eevee", types: ["Normal"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/133.png", localSprite: "oni/assets/games/onigimon/lillipup_pixel.webp", hp: 55, attack: 55, defense: 50, speed: 55 },
    { pokedex_id: 155, name: "Cyndaquil", types: ["Fire"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/155.png", localSprite: "oni/assets/games/onigimon/charizard_pixel.webp", hp: 39, attack: 52, defense: 43, speed: 65 },
    { pokedex_id: 258, name: "Mudkip", types: ["Water"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/258.png", localSprite: "oni/assets/games/pokemon_pikachu.webp", hp: 50, attack: 70, defense: 50, speed: 40 },
    { pokedex_id: 152, name: "Chikorita", types: ["Grass"], sprite: "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/152.png", localSprite: "oni/assets/games/onigimon/bulbasaur_pixel.webp", hp: 45, attack: 49, defense: 65, speed: 45 }
  ];

  var WILD_POOL = [
    { pokedex_id: 10, name: "Caterpie", types: ["Bug"] },
    { pokedex_id: 16, name: "Pidgey", types: ["Normal", "Flying"] },
    { pokedex_id: 19, name: "Rattata", types: ["Normal"] },
    { pokedex_id: 37, name: "Vulpix", types: ["Fire"] },
    { pokedex_id: 39, name: "Jigglypuff", types: ["Normal", "Fairy"] },
    { pokedex_id: 54, name: "Psyduck", types: ["Water"] },
    { pokedex_id: 58, name: "Growlithe", types: ["Fire"] },
    { pokedex_id: 79, name: "Slowpoke", types: ["Water", "Psychic"] },
    { pokedex_id: 92, name: "Gastly", types: ["Ghost", "Poison"] },
    { pokedex_id: 129, name: "Magikarp", types: ["Water"] },
    { pokedex_id: 133, name: "Eevee", types: ["Normal"] },
    { pokedex_id: 147, name: "Dratini", types: ["Dragon"] },
    { pokedex_id: 175, name: "Togepi", types: ["Fairy"] },
    { pokedex_id: 280, name: "Ralts", types: ["Psychic", "Fairy"] },
    { pokedex_id: 447, name: "Riolu", types: ["Fighting"] }
  ];

  // ---- IndexedDB persistence for larger binary sprites/addon payloads ----
  var dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      try {
        var req = G.indexedDB.open("osr-addons", 1);
        req.onupgradeneeded = function () {
          if (!req.result.objectStoreNames.contains("a")) req.result.createObjectStore("a");
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { dbPromise = null; reject(req.error); };
      } catch (e) {
        dbPromise = null;
        reject(e);
      }
    });
    return dbPromise;
  }

  function idbSet(key, val) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction("a", "readwrite");
          tx.objectStore("a").put(val, key);
          tx.oncomplete = tx.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    }).catch(function () {});
  }

  function idbDel(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction("a", "readwrite");
          tx.objectStore("a").delete(key);
          tx.oncomplete = tx.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    }).catch(function () {});
  }

  // ---- Synchronous collection-backed addon registry ----
  function storeRoot() {
    if (!G.OSROnigiri) return { installed: {} };
    var c = G.OSROnigiri.getConfig();
    c.addons = c.addons || { installed: {} };
    c.addons.installed = c.addons.installed || {};
    return c.addons;
  }

  function saveState(immediate) {
    if (G.OSROnigiri) G.OSROnigiri.save(immediate !== false);
    try { G.dispatchEvent(new CustomEvent("osr-addons-changed")); } catch (e) {}
  }

  function spriteForPokedexId(id, localFallback) {
    if (localFallback && G.OSROnigiri) return G.OSROnigiri.assetUrl(localFallback);
    var map = {
      25: "oni/assets/games/onigimon/pikachu_pixel.webp",
      1: "oni/assets/games/onigimon/bulbasaur_pixel.webp",
      4: "oni/assets/games/onigimon/charizard_pixel.webp",
      6: "oni/assets/games/onigimon/charizard_pixel.webp",
      506: "oni/assets/games/onigimon/lillipup_pixel.webp",
      507: "oni/assets/games/onigimon/herdier_pixel.webp",
      508: "oni/assets/games/onigimon/stoutland_pixel.webp"
    };
    if (map[id] && G.OSROnigiri) return G.OSROnigiri.assetUrl(map[id]);
    if (G.navigator && G.navigator.onLine === false) {
      return G.OSROnigiri ? G.OSROnigiri.assetUrl("oni/assets/games/pokemon_pikachu.webp") : "";
    }
    return "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/" + (id || 25) + ".png";
  }

  function normalizePokemon(raw) {
    var d = raw || {};
    var stats = d.stats || d.base_stats || {};
    var id = String(d.ankimon_id || d.individual_id || d.id || ("mon_" + Date.now()));
    var pid = Number(d.pokedex_id || d.id_num || (typeof d.id === "number" ? d.id : 0) || 25);
    var maxHp = Math.max(10, Number(d.max_hp || stats.hp || d.hp || 40));
    var typesArr = Array.isArray(d.type || d.types) ? (d.type || d.types) : [d.type || "Normal"];
    return {
      id: id,
      ankimon_id: id,
      pokedex_id: pid,
      pokedexId: pid,
      name: String(d.name || "Pokemon"),
      nickname: String(d.nickname || ""),
      level: Math.max(1, Number(d.level || 5)),
      xp: Math.max(0, Number(d.xp || 0)),
      hp: Math.max(1, Number(d.hp || maxHp)),
      max_hp: maxHp,
      attack: Number(stats.atk || d.attack || 50),
      defense: Number(stats.def || d.defense || 45),
      speed: Number(stats.spe || d.speed || 50),
      types: typesArr,
      type: typesArr[0] || "Normal",
      shiny: !!d.shiny,
      is_main: !!d.is_main,
      is_favorite: !!d.is_favorite,
      sprite_url: d.sprite_data_url || d.sprite_url || spriteForPokedexId(pid, d.localSprite),
      animated_sprite_url: d.animated_data_url || d.animated_sprite_url || d.sprite_data_url || spriteForPokedexId(pid, d.localSprite)
    };
  }

  function starterToPokemon(st, isMain) {
    return normalizePokemon({
      individual_id: "starter_" + st.pokedex_id + "_" + Date.now().toString(36),
      id: st.pokedex_id,
      pokedex_id: st.pokedex_id,
      name: st.name,
      level: 5,
      hp: st.hp,
      max_hp: st.hp,
      attack: st.attack,
      defense: st.defense,
      speed: st.speed,
      type: st.types,
      is_main: !!isMain,
      is_favorite: !!isMain,
      localSprite: st.localSprite
    });
  }

  // ---- AnkimonBridge-compatible API consumed 1:1 by OSROnigiri.onigimon ----
  var ankimon = {
    ADDON_ID: "1908235722",
    STARTERS: STARTERS,
    detect: function () {
      return !!storeRoot().installed["1908235722"];
    },
    getRecord: function () {
      return storeRoot().installed["1908235722"] || null;
    },
    status: function () {
      var rec = this.getRecord();
      if (!rec) return "missing";
      var col = rec.collection || [];
      if (col.length) return "ready";
      return "starter_needed";
    },
    getCollection: function () {
      var rec = this.getRecord();
      if (!rec || !Array.isArray(rec.collection)) return [];
      return rec.collection.map(normalizePokemon);
    },
    getTeam: function () {
      var col = this.getCollection();
      var rec = this.getRecord();
      if (!rec) return [];
      var ids = Array.isArray(rec.teamIds) ? rec.teamIds : [];
      if (ids.length) {
        var out = ids.map(function (id) { return col.find(function (p) { return p.ankimon_id === String(id); }); }).filter(Boolean);
        if (out.length) return out;
      }
      return col.slice(0, 6);
    },
    getMainPokemon: function () {
      var col = this.getCollection();
      if (!col.length) return null;
      return col.find(function (p) { return p.is_main; }) || col[0];
    },
    setMainPokemon: function (individualId) {
      var rec = this.getRecord();
      if (!rec) return false;
      var found = null;
      (rec.collection || []).forEach(function (p) {
        var id = String(p.ankimon_id || p.individual_id || "");
        p.is_main = id === String(individualId);
        if (p.is_main) found = p;
      });
      if (found) {
        saveState(true);
        return true;
      }
      return false;
    },
    toggleFavorite: function (individualId) {
      var rec = this.getRecord();
      if (!rec) return false;
      var p = (rec.collection || []).find(function (x) { return String(x.ankimon_id || x.individual_id) === String(individualId); });
      if (!p) return false;
      p.is_favorite = !p.is_favorite;
      saveState(true);
      return p.is_favorite;
    },
    pickStarter: function (pokedexId) {
      var rec = this.getRecord();
      if (!rec) {
        rec = storeRoot().installed["1908235722"] = {
          id: "1908235722",
          name: "Ankimon",
          version: "2.03-Socrates",
          source: "starter-pack",
          installedAt: Date.now(),
          collection: [],
          teamIds: [],
          encounterProgress: 0,
          wild: null
        };
      }
      var st = STARTERS.find(function (s) { return s.pokedex_id === Number(pokedexId); }) || STARTERS[0];
      var mon = starterToPokemon(st, true);
      rec.collection = rec.collection || [];
      rec.collection.forEach(function (x) { x.is_main = false; });
      rec.collection.unshift(mon);
      rec.teamIds = rec.teamIds || [];
      if (rec.teamIds.length < 6) rec.teamIds.unshift(mon.ankimon_id);
      if (G.OSROnigiri) {
        var og = G.OSROnigiri.getConfig().onigimon;
        og.active_companion_id = mon.ankimon_id;
        og.enabled = true;
      }
      saveState(true);
      return mon;
    },
    catchWild: function () {
      var rec = this.getRecord();
      if (!rec || !rec.wild) return { ok: false, error: "No wild Pokemon encountered right now." };
      if (G.OSROnigiri) {
        var og = G.OSROnigiri.getConfig().onigimon;
        if ((og.inventory.pokeballs || 0) <= 0) return { ok: false, error: "Out of Pokeballs! Study more cards or visit the Market." };
        og.inventory.pokeballs -= 1;
      }
      var w = rec.wild;
      var shiny = Math.random() < 0.04;
      var mon = normalizePokemon({
        individual_id: "wild_" + w.pokedex_id + "_" + Date.now().toString(36),
        pokedex_id: w.pokedex_id,
        name: w.name,
        level: w.level,
        hp: 25 + w.level * 3,
        max_hp: 25 + w.level * 3,
        attack: 40 + w.level * 2,
        defense: 38 + w.level * 2,
        speed: 45 + w.level * 2,
        type: w.types,
        shiny: shiny,
        is_main: !(rec.collection && rec.collection.length)
      });
      rec.collection.push(mon);
      rec.wild = null;
      saveState(true);
      return { ok: true, pokemon: mon };
    },
    onReview: function (grade) {
      var rec = this.getRecord();
      if (!rec || !(rec.collection && rec.collection.length)) return null;
      var main = (rec.collection || []).find(function (p) { return p.is_main; }) || rec.collection[0];
      if (!main) return null;
      var gainedXp = Number(grade) === 1 ? 2 : Number(grade) === 2 ? 8 : Number(grade) === 3 ? 12 : 18;
      main.xp = (main.xp || 0) + gainedXp;
      var leveledUp = false;
      var need = Math.max(40, (main.level || 5) * 25);
      while (main.xp >= need) {
        main.xp -= need;
        main.level = (main.level || 5) + 1;
        main.max_hp = (main.max_hp || 35) + 3;
        main.hp = main.max_hp;
        main.attack = (main.attack || 45) + 2;
        main.defense = (main.defense || 40) + 2;
        main.speed = (main.speed || 50) + 2;
        leveledUp = true;
        need = Math.max(40, main.level * 25);
      }
      var spawnedWild = null;
      if (Number(grade) >= 2) {
        rec.encounterProgress = (rec.encounterProgress || 0) + 1;
        if (rec.encounterProgress >= 12) {
          rec.encounterProgress = 0;
          var pick = WILD_POOL[Math.floor(Math.random() * WILD_POOL.length)];
          rec.wild = {
            pokedex_id: pick.pokedex_id,
            name: pick.name,
            types: pick.types,
            level: Math.max(2, Math.min(99, (main.level || 5) + Math.floor(Math.random() * 3) - 1)),
            sprite_url: spriteForPokedexId(pick.pokedex_id)
          };
          spawnedWild = rec.wild;
          if (G.OSROnigiri && G.OSROnigiri.getConfig().onigimon.notifications_enabled !== false) {
            G.OSROnigiri.notify({
              id: "ankimon_wild",
              variant: "onigimon",
              name: "Wild " + pick.name + " appeared!",
              description: "Lv. " + rec.wild.level + " · Open Ankimon PC to catch it!",
              iconImage: rec.wild.sprite_url
            });
          }
        }
      }
      saveState(false);
      return { leveledUp: leveledUp, level: main.level, wild: spawnedWild };
    }
  };

  // ---- Bridge detection & import helpers ----
  function bridgeBase() {
    var col = G.OSR && G.OSR.col;
    var s = (col && col.d && col.d.settings) || {};
    if (s.aiBridgeUrl) return String(s.aiBridgeUrl).replace(/\/+$/, "");
    if (G.OSRAI && G.OSRAI.defaultBridgeUrl) return String(G.OSRAI.defaultBridgeUrl()).replace(/\/+$/, "");
    if (G.location && /^https?:$/i.test(G.location.protocol)) return G.location.origin;
    return "http://127.0.0.1:18765";
  }

  function bridgeToken(base) {
    try {
      var o = new URL(base).origin;
      return G.localStorage.getItem("osr.bridgeToken:" + o) || "";
    } catch (e) { return ""; }
  }

  function bridgeJson(path, method, body) {
    var base = bridgeBase();
    var tok = bridgeToken(base);
    if (!tok) return Promise.reject(new Error("Bridge is not paired or not running."));
    var hdr = { "X-OSR-Token": tok };
    if (method === "POST") hdr["Content-Type"] = "application/json";
    return fetch(base + path, {
      method: method || "GET",
      headers: hdr,
      body: method === "POST" ? JSON.stringify(body || {}) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        if (!r.ok) throw new Error((d && d.error) || ("Bridge HTTP " + r.status));
        return d;
      });
    });
  }

  // ---- Installer actions ----
  function installStarterPack(addonId, starterPokedexId) {
    addonId = String(addonId || "");
    var meta = CATALOG[addonId];
    if (!meta) return Promise.reject(new Error("Unknown add-on: " + addonId));
    if (addonId === "1908235722") {
      var mon = ankimon.pickStarter(starterPokedexId || 25);
      return Promise.resolve({ ok: true, id: addonId, name: meta.name, pokemonCount: 1, active: mon });
    }
    if (addonId === "427107295") {
      storeRoot().installed["427107295"] = {
        id: "427107295",
        name: "Onigiri Kitchen",
        version: "1.0-Socrates",
        source: "builtin-port",
        installedAt: Date.now(),
        kitchenState: null
      };
      saveState(true);
      return Promise.resolve({ ok: true, id: addonId, name: meta.name });
    }
    return Promise.reject(new Error("Upload an .ankiaddon or .zip file for " + meta.name + "."));
  }

  function importFromBridge(addonId) {
    return bridgeJson("/api/addons/import", "POST", { id: String(addonId) }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || "Import failed");
      if (addonId === "1908235722") {
        var col = Array.isArray(res.collection) ? res.collection.map(normalizePokemon) : [];
        storeRoot().installed["1908235722"] = {
          id: "1908235722",
          name: res.name || "Ankimon",
          version: res.version || "imported",
          source: "anki-local",
          installedAt: Date.now(),
          collection: col,
          teamIds: Array.isArray(res.teamIds) ? res.teamIds : [],
          encounterProgress: 0,
          wild: null
        };
        if (G.OSROnigiri && col.length) {
          var og = G.OSROnigiri.getConfig().onigimon;
          var main = col.find(function (x) { return x.is_main; }) || col[0];
          og.active_companion_id = main.ankimon_id;
          og.enabled = true;
        }
        saveState(true);
        return { ok: true, id: addonId, name: "Ankimon", pokemonCount: col.length };
      }
      if (addonId === "427107295") {
        storeRoot().installed["427107295"] = {
          id: "427107295",
          name: res.name || "Onigiri Kitchen",
          version: res.version || "imported",
          source: "anki-local",
          installedAt: Date.now(),
          kitchenState: res.kitchenState || null
        };
        saveState(true);
        return { ok: true, id: addonId, name: "Onigiri Kitchen" };
      }
      storeRoot().installed[addonId] = {
        id: addonId,
        name: res.name || (CATALOG[addonId] && CATALOG[addonId].name) || addonId,
        version: res.version || "imported",
        source: "anki-local",
        installedAt: Date.now()
      };
      saveState(true);
      return { ok: true, id: addonId };
    });
  }

  function installFromArchiveBytes(u8, fileName) {
    var unzipFn = (G.OSRColpkg && G.OSRColpkg.unzip) || (G.OSRApkg && G.OSRApkg.unzip) || (G.fflate && G.fflate.unzipSync);
    if (!unzipFn) {
      return Promise.reject(new Error("ZIP extractor unavailable."));
    }
    var entries = unzipFn(u8);
    var manifestEntry = null;
    Object.keys(entries).forEach(function (k) {
      if (/(^|\/)manifest\.json$/i.test(k)) manifestEntry = entries[k];
    });
    var manifest = {};
    if (manifestEntry) {
      try { manifest = JSON.parse(new TextDecoder().decode(manifestEntry)); } catch (e) {}
    }
    var id = String(manifest.ankiweb_id || manifest.package || "");
    if (!id) {
      if (/ankimon/i.test(fileName || "") || Object.keys(entries).some(function (k) { return /ankimon\.db$/i.test(k); })) id = "1908235722";
      else if (/kitchen/i.test(fileName || "") || Object.keys(entries).some(function (k) { return /kitchen\.html$/i.test(k); })) id = "427107295";
      else id = String(fileName || "custom").replace(/\.(ankiaddon|zip)$/i, "");
    }
    var finishInstall = function (extra) {
      storeRoot().installed[id] = Object.assign({
        id: id,
        name: manifest.name || (CATALOG[id] && CATALOG[id].name) || fileName || id,
        version: manifest.version || "archive",
        source: "ankiaddon-upload",
        installedAt: Date.now()
      }, extra || {});
      return idbSet("archive:" + id, { files: Object.keys(entries), installedAt: Date.now() }).then(function () {
        saveState(true);
        return storeRoot().installed[id];
      });
    };

    // If an Ankimon archive contains user_files/ankimon.db, parse captured_pokemon with OSRColpkg sqlite if available
    var dbKey = Object.keys(entries).find(function (k) { return /(^|\/)ankimon\.db$/i.test(k); });
    if (id === "1908235722") {
      if (dbKey && G.OSRColpkg && typeof G.OSRColpkg.readAnkimonDb === "function") {
        return G.OSRColpkg.readAnkimonDb(entries[dbKey]).then(function (parsed) {
          return finishInstall({
            collection: (parsed.collection || []).map(normalizePokemon),
            teamIds: parsed.teamIds || [],
            encounterProgress: 0
          });
        });
      }
      return finishInstall({
        collection: ankimon.getCollection().length ? ankimon.getCollection() : [starterToPokemon(STARTERS[0], true)],
        teamIds: [],
        encounterProgress: 0
      });
    }
    var kitchenKey = Object.keys(entries).find(function (k) { return /(^|\/)kitchen_.*\.json$/i.test(k); });
    if (id === "427107295" && kitchenKey) {
      var ks = null;
      try { ks = JSON.parse(new TextDecoder().decode(entries[kitchenKey])); } catch (e) {}
      return finishInstall({ kitchenState: ks });
    }
    return finishInstall({});
  }

  function uninstall(addonId) {
    addonId = String(addonId || "");
    delete storeRoot().installed[addonId];
    return idbDel("archive:" + addonId).then(function () {
      saveState(true);
      return true;
    });
  }

  G.OSRAddons = {
    CATALOG: CATALOG,
    STARTERS: STARTERS,
    isInstalled: function (id) { return !!storeRoot().installed[String(id)]; },
    getInstalled: function (id) { return storeRoot().installed[String(id)] || null; },
    listAll: function () {
      var inst = storeRoot().installed;
      return Object.keys(CATALOG).map(function (id) {
        return Object.assign({}, CATALOG[id], { installed: !!inst[id], record: inst[id] || null });
      });
    },
    probeLocalAnki: function () {
      return bridgeJson("/api/addons/local", "GET").catch(function () { return { ok: false, addons: [] }; });
    },
    importFromBridge: importFromBridge,
    installStarterPack: installStarterPack,
    installFromArchiveBytes: installFromArchiveBytes,
    uninstall: uninstall,
    ankimon: ankimon,
    onReview: function (card, grade, ms) {
      // Onigimon delegates directly to ankimon.onReview; handle Kitchen review counter too if installed
      if (storeRoot().installed["427107295"] && G.OSROnigiriKitchen && typeof G.OSROnigiriKitchen.onReview === "function") {
        G.OSROnigiriKitchen.onReview(card, grade, ms);
      }
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
