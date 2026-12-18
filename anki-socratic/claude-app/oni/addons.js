/* Socrates In-App Add-on / Extension Installer & Ankimon Engine
   Allows installing Anki add-ons needed by Onigiri games:
     - 1908235722 (Ankimon — unlocks Onigimon companion + Pokemon PC + wild encounters)
     - 427107295  (Onigiri Kitchen — unlocks Onigiri Kitchen mini-game)
     - 516325516 / 1799253175 / 585575504 (Bento third-party game slots)
   Supports 3 install methods:
     1. One-click import from local Anki addons21/ via Neurogenesis Bridge (/api/addons/*)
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
    { pokedex_id: 25, name: "Pikachu", types: ["Electric"], localExact: "oni/assets/games/onigimon/pikachu_pixel.webp", hp: 35, attack: 55, defense: 40, speed: 90 },
    { pokedex_id: 1, name: "Bulbasaur", types: ["Grass", "Poison"], localExact: "oni/assets/games/onigimon/bulbasaur_pixel.webp", hp: 45, attack: 49, defense: 49, speed: 45 },
    { pokedex_id: 4, name: "Charmander", types: ["Fire"], hp: 39, attack: 52, defense: 43, speed: 65 },
    { pokedex_id: 7, name: "Squirtle", types: ["Water"], hp: 44, attack: 48, defense: 65, speed: 43 },
    { pokedex_id: 133, name: "Eevee", types: ["Normal"], hp: 55, attack: 55, defense: 50, speed: 55 },
    { pokedex_id: 155, name: "Cyndaquil", types: ["Fire"], hp: 39, attack: 52, defense: 43, speed: 65 },
    { pokedex_id: 258, name: "Mudkip", types: ["Water"], hp: 50, attack: 70, defense: 50, speed: 40 },
    { pokedex_id: 152, name: "Chikorita", types: ["Grass"], hp: 45, attack: 49, defense: 65, speed: 45 }
  ];

  var WILD_POOL = [
    { pokedex_id: 10, name: "Caterpie", types: ["Bug"], catchRate: 255 },
    { pokedex_id: 16, name: "Pidgey", types: ["Normal", "Flying"], catchRate: 255 },
    { pokedex_id: 19, name: "Rattata", types: ["Normal"], catchRate: 255 },
    { pokedex_id: 25, name: "Pikachu", types: ["Electric"], catchRate: 190 },
    { pokedex_id: 37, name: "Vulpix", types: ["Fire"], catchRate: 190 },
    { pokedex_id: 39, name: "Jigglypuff", types: ["Normal", "Fairy"], catchRate: 170 },
    { pokedex_id: 54, name: "Psyduck", types: ["Water"], catchRate: 190 },
    { pokedex_id: 58, name: "Growlithe", types: ["Fire"], catchRate: 190 },
    { pokedex_id: 60, name: "Poliwag", types: ["Water"], catchRate: 255 },
    { pokedex_id: 79, name: "Slowpoke", types: ["Water", "Psychic"], catchRate: 190 },
    { pokedex_id: 92, name: "Gastly", types: ["Ghost", "Poison"], catchRate: 190 },
    { pokedex_id: 129, name: "Magikarp", types: ["Water"], catchRate: 255 },
    { pokedex_id: 133, name: "Eevee", types: ["Normal"], catchRate: 45 },
    { pokedex_id: 147, name: "Dratini", types: ["Dragon"], catchRate: 45 },
    { pokedex_id: 175, name: "Togepi", types: ["Fairy"], catchRate: 190 },
    { pokedex_id: 280, name: "Ralts", types: ["Psychic", "Fairy"], catchRate: 235 },
    { pokedex_id: 447, name: "Riolu", types: ["Fighting"], catchRate: 75 }
  ];

  var EVOLUTIONS = {
    1: { toId: 2, name: "Ivysaur", types: ["Grass", "Poison"], level: 16 },
    2: { toId: 3, name: "Venusaur", types: ["Grass", "Poison"], level: 32 },
    4: { toId: 5, name: "Charmeleon", types: ["Fire"], level: 16 },
    5: { toId: 6, name: "Charizard", types: ["Fire", "Flying"], level: 36 },
    7: { toId: 8, name: "Wartortle", types: ["Water"], level: 16 },
    8: { toId: 9, name: "Blastoise", types: ["Water"], level: 36 },
    10: { toId: 11, name: "Metapod", types: ["Bug"], level: 7 },
    11: { toId: 12, name: "Butterfree", types: ["Bug", "Flying"], level: 10 },
    16: { toId: 17, name: "Pidgeotto", types: ["Normal", "Flying"], level: 18 },
    17: { toId: 18, name: "Pidgeot", types: ["Normal", "Flying"], level: 36 },
    19: { toId: 20, name: "Raticate", types: ["Normal"], level: 20 },
    25: { toId: 26, name: "Raichu", types: ["Electric"], stone: "thunder_stone" },
    37: { toId: 38, name: "Ninetales", types: ["Fire"], stone: "fire_stone" },
    54: { toId: 55, name: "Golduck", types: ["Water"], level: 33 },
    58: { toId: 59, name: "Arcanine", types: ["Fire"], stone: "fire_stone" },
    60: { toId: 61, name: "Poliwhirl", types: ["Water"], level: 25 },
    92: { toId: 93, name: "Haunter", types: ["Ghost", "Poison"], level: 25 },
    129: { toId: 130, name: "Gyarados", types: ["Water", "Flying"], level: 20 },
    133: { toId: 134, name: "Vaporeon", types: ["Water"], stone: "water_stone" },
    147: { toId: 148, name: "Dragonair", types: ["Dragon"], level: 30 },
    148: { toId: 149, name: "Dragonite", types: ["Dragon", "Flying"], level: 55 },
    152: { toId: 153, name: "Bayleef", types: ["Grass"], level: 16 },
    155: { toId: 156, name: "Quilava", types: ["Fire"], level: 14 },
    258: { toId: 259, name: "Marshtomp", types: ["Water", "Ground"], level: 16 },
    280: { toId: 281, name: "Kirlia", types: ["Psychic", "Fairy"], level: 20 },
    447: { toId: 448, name: "Lucario", types: ["Fighting", "Steel"], level: 22 }
  };

  var TYPE_EFFECT = {
    Fire:     { Grass: 2, Bug: 2, Ice: 2, Steel: 2, Water: 0.5, Fire: 0.5, Rock: 0.5, Dragon: 0.5 },
    Water:    { Fire: 2, Ground: 2, Rock: 2, Water: 0.5, Grass: 0.5, Dragon: 0.5 },
    Grass:    { Water: 2, Ground: 2, Rock: 2, Fire: 0.5, Grass: 0.5, Poison: 0.5, Flying: 0.5, Bug: 0.5, Dragon: 0.5, Steel: 0.5 },
    Electric: { Water: 2, Flying: 2, Grass: 0.5, Electric: 0.5, Dragon: 0.5, Ground: 0 },
    Fighting: { Normal: 2, Ice: 2, Rock: 2, Dark: 2, Steel: 2, Flying: 0.5, Poison: 0.5, Psychic: 0.5, Bug: 0.5, Fairy: 0.5, Ghost: 0 },
    Psychic:  { Fighting: 2, Poison: 2, Psychic: 0.5, Steel: 0.5, Dark: 0 },
    Ghost:    { Psychic: 2, Ghost: 2, Dark: 0.5, Normal: 0 },
    Dragon:   { Dragon: 2, Steel: 0.5, Fairy: 0 },
    Fairy:    { Fighting: 2, Dragon: 2, Dark: 2, Fire: 0.5, Poison: 0.5, Steel: 0.5 },
    Bug:      { Grass: 2, Psychic: 2, Dark: 2, Fire: 0.5, Fighting: 0.5, Flying: 0.5, Ghost: 0.5, Steel: 0.5, Fairy: 0.5 },
    Flying:   { Grass: 2, Fighting: 2, Bug: 2, Electric: 0.5, Rock: 0.5, Steel: 0.5 },
    Normal:   { Rock: 0.5, Steel: 0.5, Ghost: 0 }
  };

  var ANKIMON_SHOP = [
    { key: "pokeballs", label: "Poké Ball", desc: "1.0x catch rate", price: 120, kind: "ball" },
    { key: "greatballs", label: "Great Ball", desc: "1.5x catch rate", price: 320, kind: "ball" },
    { key: "ultraballs", label: "Ultra Ball", desc: "2.0x catch rate", price: 650, kind: "ball" },
    { key: "potion", label: "Potion", desc: "Restores 20 HP in battle", price: 150, kind: "heal" },
    { key: "super_potion", label: "Super Potion", desc: "Restores 50 HP in battle", price: 380, kind: "heal" },
    { key: "rare_candy", label: "Rare Candy", desc: "Raises Lv by +1 immediately", price: 900, kind: "candy" },
    { key: "thunder_stone", label: "Thunder Stone", desc: "Evolves Pikachu into Raichu", price: 1200, kind: "stone" },
    { key: "fire_stone", label: "Fire Stone", desc: "Evolves Vulpix or Growlithe", price: 1200, kind: "stone" },
    { key: "water_stone", label: "Water Stone", desc: "Evolves Eevee into Vaporeon", price: 1200, kind: "stone" },
    { key: "full_heal", label: "Full Heal", desc: "Cures Burn, Paralyze, Poison or Sleep", price: 220, kind: "heal" },
    { key: "ether", label: "Max Ether", desc: "Restores PP for all 4 moves", price: 300, kind: "heal" },
    { key: "leftovers", label: "Leftovers", desc: "Held Item: restores 8% HP each turn", price: 950, kind: "held" },
    { key: "choice_band", label: "Choice Band", desc: "Held Item: +30% move damage", price: 1100, kind: "held" },
    { key: "life_orb", label: "Life Orb", desc: "Held Item: +25% damage (slight recoil)", price: 1050, kind: "held" },
    { key: "focus_sash", label: "Focus Sash", desc: "Held Item: survive a KO blow at 1 HP", price: 900, kind: "held" },
    { key: "exp_share", label: "Exp. Share", desc: "Held Item: +35% XP earned in battle", price: 1000, kind: "held" }
  ];

  var NATURES = [
    { name: "Hardy", up: null, down: null },
    { name: "Adamant", up: "attack", down: "defense" },
    { name: "Jolly", up: "speed", down: "defense" },
    { name: "Bold", up: "defense", down: "attack" },
    { name: "Modest", up: "attack", down: "speed" },
    { name: "Timid", up: "speed", down: "attack" },
    { name: "Calm", up: "defense", down: "speed" },
    { name: "Brave", up: "attack", down: "speed" },
    { name: "Impish", up: "defense", down: "attack" },
    { name: "Careful", up: "defense", down: "attack" }
  ];

  var DEFAULT_MOVES_BY_TYPE = {
    Water: [["Water Gun", "Water", "S", 40, 100, 25, ""], ["Surf", "Water", "S", 90, 100, 15, ""], ["Aqua Tail", "Water", "P", 90, 90, 10, ""]],
    Fire: [["Ember", "Fire", "S", 40, 100, 25, "brn"], ["Flamethrower", "Fire", "S", 90, 100, 15, "brn"], ["Will-O-Wisp", "Fire", "T", 0, 85, 15, "brn"]],
    Grass: [["Vine Whip", "Grass", "P", 45, 100, 25, ""], ["Razor Leaf", "Grass", "P", 55, 95, 25, ""], ["Sleep Powder", "Grass", "T", 0, 75, 15, "slp"]],
    Electric: [["Thunder Shock", "Electric", "S", 40, 100, 30, "par"], ["Thunderbolt", "Electric", "S", 90, 100, 15, "par"], ["Thunder Wave", "Electric", "T", 0, 90, 20, "par"]],
    Poison: [["Poison Sting", "Poison", "P", 30, 100, 35, "psn"], ["Sludge Bomb", "Poison", "S", 90, 100, 10, "psn"], ["Toxic", "Poison", "T", 0, 90, 10, "psn"]],
    Psychic: [["Confusion", "Psychic", "S", 50, 100, 25, ""], ["Psychic", "Psychic", "S", 90, 100, 10, ""]],
    Ghost: [["Shadow Ball", "Ghost", "S", 80, 100, 15, ""], ["Hypnosis", "Ghost", "T", 0, 65, 20, "slp"]],
    Dragon: [["Dragon Claw", "Dragon", "P", 80, 100, 15, ""], ["Dragon Pulse", "Dragon", "S", 85, 100, 10, ""]],
    Rock: [["Rock Throw", "Rock", "P", 50, 90, 15, ""], ["Rock Slide", "Rock", "P", 75, 90, 10, ""]],
    Ground: [["Mud-Slap", "Ground", "S", 35, 100, 20, ""], ["Earthquake", "Ground", "P", 100, 100, 10, ""]],
    Ice: [["Ice Beam", "Ice", "S", 90, 100, 10, ""], ["Aurora Beam", "Ice", "S", 65, 100, 20, ""]],
    Fighting: [["Karate Chop", "Fighting", "P", 50, 100, 25, ""], ["Brick Break", "Fighting", "P", 75, 100, 15, ""]],
    Flying: [["Wing Attack", "Flying", "P", 60, 100, 35, ""], ["Air Slash", "Flying", "S", 75, 95, 15, ""]],
    Bug: [["Bug Bite", "Bug", "P", 60, 100, 20, ""], ["X-Scissor", "Bug", "P", 80, 100, 15, ""]],
    Steel: [["Metal Claw", "Steel", "P", 50, 95, 35, ""], ["Flash Cannon", "Steel", "S", 80, 100, 10, ""]],
    Dark: [["Bite", "Dark", "P", 60, 100, 25, ""], ["Dark Pulse", "Dark", "S", 80, 100, 15, ""]],
    Fairy: [["Disarming Voice", "Fairy", "S", 40, 100, 15, ""], ["Moonblast", "Fairy", "S", 95, 100, 15, ""]],
    Normal: [["Tackle", "Normal", "P", 40, 100, 35, ""], ["Quick Attack", "Normal", "P", 40, 100, 30, ""], ["Body Slam", "Normal", "P", 85, 100, 15, "par"]]
  };

  var GYM_LEADERS = [
    { id: "brock", name: "Brock", badge: "Boulder Badge", emoji: "🪨", reward: 150, team: [[74, "Geodude", ["Rock", "Ground"], 10], [95, "Onix", ["Rock", "Ground"], 12]] },
    { id: "misty", name: "Misty", badge: "Cascade Badge", emoji: "💧", reward: 200, team: [[120, "Staryu", ["Water"], 14], [121, "Starmie", ["Water", "Psychic"], 16]] },
    { id: "surge", name: "Lt. Surge", badge: "Thunder Badge", emoji: "⚡", reward: 260, team: [[25, "Pikachu", ["Electric"], 18], [26, "Raichu", ["Electric"], 21]] },
    { id: "erika", name: "Erika", badge: "Rainbow Badge", emoji: "🌿", reward: 320, team: [[44, "Gloom", ["Grass", "Poison"], 23], [45, "Vileplume", ["Grass", "Poison"], 26]] },
    { id: "koga", name: "Koga", badge: "Soul Badge", emoji: "☠️", reward: 380, team: [[93, "Haunter", ["Ghost", "Poison"], 28], [94, "Gengar", ["Ghost", "Poison"], 31]] },
    { id: "sabrina", name: "Sabrina", badge: "Marsh Badge", emoji: "🔮", reward: 450, team: [[64, "Kadabra", ["Psychic"], 33], [65, "Alakazam", ["Psychic"], 36]] },
    { id: "blaine", name: "Blaine", badge: "Volcano Badge", emoji: "🔥", reward: 520, team: [[58, "Growlithe", ["Fire"], 38], [59, "Arcanine", ["Fire"], 42]] },
    { id: "giovanni", name: "Giovanni", badge: "Earth Badge", emoji: "🏆", reward: 700, team: [[111, "Rhyhorn", ["Ground", "Rock"], 44], [149, "Dragonite", ["Dragon", "Flying"], 48]] }
  ];

  var ACHIEVEMENTS = [
    { id: "first_partner", name: "Journey Begins", desc: "Choose your starter partner", icon: "🎒" },
    { id: "first_catch", name: "First Catch", desc: "Catch a wild Pokémon in battle", icon: "🎾" },
    { id: "full_party", name: "Full Squad", desc: "Assemble a 6-Pokémon active party", icon: "👥" },
    { id: "first_evo", name: "Evolution!", desc: "Evolve a Pokémon by level or stone", icon: "✨" },
    { id: "dex_10", name: "Field Researcher", desc: "Register 10 species in your Pokédex", icon: "📖" },
    { id: "dex_50", name: "Regional Professor", desc: "Register 50 species in your Pokédex", icon: "🔬" },
    { id: "shiny_hunter", name: "Shiny Hunter", desc: "Obtain a Shiny Pokémon", icon: "🌟" },
    { id: "first_badge", name: "Gym Challenger", desc: "Win your first Gym Badge", icon: "🏅" },
    { id: "gym_champion", name: "League Champion", desc: "Collect all 8 Gym Badges", icon: "🏆" },
    { id: "rich_trainer", name: "Poké Mart VIP", desc: "Hold 1,000+ Pokécoins at once", icon: "🪙" }
  ];

  var fullDexCache = null;
  var fullMovesCache = null;

  function loadFullPokedex() {
    if (fullDexCache) return Promise.resolve(fullDexCache);
    if (!G.OSROnigiri || !G.OSROnigiri.loadJson) return Promise.resolve(POKEDEX_SPECIES);
    return G.OSROnigiri.loadJson("oni/assets/ankimon/pokedex_full.json").then(function (arr) {
      if (Array.isArray(arr) && arr.length) fullDexCache = arr;
      return fullDexCache || POKEDEX_SPECIES;
    }).catch(function () { return POKEDEX_SPECIES; });
  }

  function loadFullMoves() {
    if (fullMovesCache) return Promise.resolve(fullMovesCache);
    if (!G.OSROnigiri || !G.OSROnigiri.loadJson) return Promise.resolve([]);
    return G.OSROnigiri.loadJson("oni/assets/ankimon/moves_full.json").then(function (arr) {
      if (Array.isArray(arr) && arr.length) fullMovesCache = arr;
      return fullMovesCache || [];
    }).catch(function () { return []; });
  }

  function buildMovesForTypes(typesArr) {
    var t0 = (typesArr && typesArr[0]) || "Normal";
    var t1 = (typesArr && typesArr[1]) || "Normal";
    var pool = [];
    if (fullMovesCache && fullMovesCache.length) {
      var byT0 = fullMovesCache.filter(function (m) { return m[1] === t0; });
      var byT1 = fullMovesCache.filter(function (m) { return m[1] === t1 && t1 !== t0; });
      if (byT0.length) pool.push(byT0[0], byT0[Math.min(1, byT0.length - 1)]);
      if (byT1.length) pool.push(byT1[0]);
    }
    if (pool.length < 4) {
      (DEFAULT_MOVES_BY_TYPE[t0] || DEFAULT_MOVES_BY_TYPE.Normal).forEach(function (m) { pool.push(m); });
      if (t1 && t1 !== t0) (DEFAULT_MOVES_BY_TYPE[t1] || []).forEach(function (m) { pool.push(m); });
      DEFAULT_MOVES_BY_TYPE.Normal.forEach(function (m) { pool.push(m); });
    }
    var seen = {}, out = [];
    for (var i = 0; i < pool.length && out.length < 4; i++) {
      var mv = pool[i];
      if (!mv || seen[mv[0]]) continue;
      seen[mv[0]] = true;
      var maxPp = Math.max(5, Number(mv[5] || 15));
      out.push({ name: mv[0], type: mv[1], cat: mv[2], power: Number(mv[3] || 0), acc: Number(mv[4] || 100), pp: maxPp, maxPp: maxPp, status: mv[6] || "" });
    }
    return out;
  }

  function evaluateAchievements(rec) {
    if (!rec) return [];
    rec.achievements = Array.isArray(rec.achievements) ? rec.achievements : [];
    function unlock(id) {
      if (rec.achievements.indexOf(id) < 0) rec.achievements.push(id);
    }
    if ((rec.collection || []).length >= 1) unlock("first_partner");
    if ((rec.collection || []).length >= 2) unlock("first_catch");
    if ((rec.teamIds || []).length >= 6) unlock("full_party");
    if ((rec.pokedex && rec.pokedex.caught && rec.pokedex.caught.length) >= 10) unlock("dex_10");
    if ((rec.pokedex && rec.pokedex.caught && rec.pokedex.caught.length) >= 50) unlock("dex_50");
    if ((rec.collection || []).some(function (p) { return !!p.shiny; })) unlock("shiny_hunter");
    if ((rec.badges || []).length >= 1) unlock("first_badge");
    if ((rec.badges || []).length >= 8) unlock("gym_champion");
    if ((rec.pokecoins || 0) >= 1000) unlock("rich_trainer");
    return rec.achievements;
  }

  var POKEDEX_SPECIES = [
    [1, "Bulbasaur", ["Grass", "Poison"]], [2, "Ivysaur", ["Grass", "Poison"]], [3, "Venusaur", ["Grass", "Poison"]],
    [4, "Charmander", ["Fire"]], [5, "Charmeleon", ["Fire"]], [6, "Charizard", ["Fire", "Flying"]],
    [7, "Squirtle", ["Water"]], [8, "Wartortle", ["Water"]], [9, "Blastoise", ["Water"]],
    [10, "Caterpie", ["Bug"]], [11, "Metapod", ["Bug"]], [12, "Butterfree", ["Bug", "Flying"]],
    [16, "Pidgey", ["Normal", "Flying"]], [17, "Pidgeotto", ["Normal", "Flying"]], [18, "Pidgeot", ["Normal", "Flying"]],
    [19, "Rattata", ["Normal"]], [20, "Raticate", ["Normal"]],
    [25, "Pikachu", ["Electric"]], [26, "Raichu", ["Electric"]],
    [37, "Vulpix", ["Fire"]], [38, "Ninetales", ["Fire"]],
    [39, "Jigglypuff", ["Normal", "Fairy"]], [54, "Psyduck", ["Water"]], [55, "Golduck", ["Water"]],
    [58, "Growlithe", ["Fire"]], [59, "Arcanine", ["Fire"]], [60, "Poliwag", ["Water"]],
    [79, "Slowpoke", ["Water", "Psychic"]], [92, "Gastly", ["Ghost", "Poison"]], [93, "Haunter", ["Ghost", "Poison"]],
    [129, "Magikarp", ["Water"]], [130, "Gyarados", ["Water", "Flying"]],
    [133, "Eevee", ["Normal"]], [134, "Vaporeon", ["Water"]],
    [147, "Dratini", ["Dragon"]], [148, "Dragonair", ["Dragon"]], [149, "Dragonite", ["Dragon", "Flying"]],
    [152, "Chikorita", ["Grass"]], [155, "Cyndaquil", ["Fire"]], [175, "Togepi", ["Fairy"]],
    [258, "Mudkip", ["Water"]], [259, "Marshtomp", ["Water", "Ground"]],
    [280, "Ralts", ["Psychic", "Fairy"]], [281, "Kirlia", ["Psychic", "Fairy"]],
    [447, "Riolu", ["Fighting"]], [448, "Lucario", ["Fighting", "Steel"]]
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

  function idbGet(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction("a", "readonly");
          var req = tx.objectStore("a").get(key);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    }).catch(function () { return null; });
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

  var OFFLINE_POKEBALL_SVG =
    "data:image/svg+xml;utf8," + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#fff" stroke="#222" stroke-width="4"/><path d="M4 32a28 28 0 0 1 56 0z" fill="#ef4444"/><rect x="4" y="29" width="56" height="6" fill="#222"/><circle cx="32" cy="32" r="9" fill="#fff" stroke="#222" stroke-width="4"/><circle cx="32" cy="32" r="4" fill="#e5e7eb"/></svg>'
    );

  var EXACT_LOCAL_SPRITES = {
    25: "oni/assets/games/onigimon/pikachu_pixel.webp",
    1: "oni/assets/games/onigimon/bulbasaur_pixel.webp",
    6: "oni/assets/games/onigimon/charizard_pixel.webp",
    506: "oni/assets/games/onigimon/lillipup_pixel.webp",
    507: "oni/assets/games/onigimon/herdier_pixel.webp",
    508: "oni/assets/games/onigimon/stoutland_pixel.webp"
  };

  var spriteCacheMem = {};
  var spriteInFlight = {};

  function cacheSprite(id, shiny) {
    var pid = Number(id || 25);
    var k = "sprite_" + pid + (shiny ? "_s" : "");
    if (spriteCacheMem[k]) return Promise.resolve(spriteCacheMem[k]);
    if (spriteInFlight[k]) return spriteInFlight[k];
    var remoteUrl = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/" + (shiny ? "shiny/" : "") + pid + ".png";
    spriteInFlight[k] = idbGet(k).then(function (cached) {
      if (cached && typeof cached === "string" && cached.indexOf("data:image/") === 0) {
        spriteCacheMem[k] = cached;
        return cached;
      }
      if (typeof fetch !== "function" || (G.navigator && G.navigator.onLine === false)) return null;
      return fetch(remoteUrl).then(function (r) {
        if (!r.ok) return null;
        return r.blob();
      }).then(function (blob) {
        if (!blob || typeof FileReader === "undefined") return null;
        return new Promise(function (resolve) {
          var fr = new FileReader();
          fr.onload = function () {
            var du = String(fr.result || "");
            if (du.indexOf("data:image/") === 0) {
              spriteCacheMem[k] = du;
              idbSet(k, du);
              resolve(du);
            } else resolve(null);
          };
          fr.onerror = function () { resolve(null); };
          fr.readAsDataURL(blob);
        });
      }).catch(function () { return null; });
    }).finally(function () { delete spriteInFlight[k]; });
    return spriteInFlight[k];
  }

  function spriteForPokedexId(id, shiny) {
    var pid = Number(id || 25);
    var k = "sprite_" + pid + (shiny ? "_s" : "");
    if (spriteCacheMem[k]) return spriteCacheMem[k];
    if (G.navigator && G.navigator.onLine === false) {
      if (EXACT_LOCAL_SPRITES[pid] && G.OSROnigiri) return G.OSROnigiri.assetUrl(EXACT_LOCAL_SPRITES[pid]);
      return OFFLINE_POKEBALL_SVG;
    }
    return "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/" + (shiny ? "shiny/" : "") + pid + ".png";
  }

  function isMismatchedSpriteUrl(url, pid) {
    if (!url || typeof url !== "string") return true;
    // Fix legacy bug where Squirtle/Mudkip/etc. stored pokemon_pikachu.webp or charizard_pixel for wrong species
    if (url.indexOf("pokemon_pikachu.webp") >= 0 && Number(pid) !== 25) return true;
    if (url.indexOf("pikachu_pixel.webp") >= 0 && Number(pid) !== 25) return true;
    if (url.indexOf("bulbasaur_pixel.webp") >= 0 && Number(pid) !== 1) return true;
    if (url.indexOf("charizard_pixel.webp") >= 0 && Number(pid) !== 6) return true;
    if (url.indexOf("lillipup_pixel.webp") >= 0 && Number(pid) !== 506) return true;
    return false;
  }

  function normalizePokemon(raw) {
    var d = raw || {};
    var stats = d.stats || d.base_stats || {};
    var id = String(d.ankimon_id || d.individual_id || d.id || ("mon_" + Date.now()));
    var pid = Number(d.pokedex_id || d.pokedexId || d.id_num || (typeof d.id === "number" ? d.id : 0) || 25);
    var maxHp = Math.max(10, Number(d.max_hp || stats.hp || d.hp || 40));
    var typesArr = Array.isArray(d.type || d.types) ? (d.type || d.types) : [d.type || "Normal"];
    var rawSprite = isMismatchedSpriteUrl(d.sprite_url, pid) ? "" : d.sprite_url;
    var computedSprite = d.sprite_data_url || rawSprite || spriteForPokedexId(pid, !!d.shiny);
    var nat = d.nature || NATURES[pid % NATURES.length].name;
    var moves = Array.isArray(d.moves) && d.moves.length ? d.moves.map(function (mv) {
      if (typeof mv === "string") return { name: mv, type: typesArr[0] || "Normal", cat: "P", power: 55, acc: 100, pp: 20, maxPp: 20, status: "" };
      return Object.assign({ name: "Tackle", type: "Normal", cat: "P", power: 40, acc: 100, pp: 20, maxPp: 20, status: "" }, mv);
    }) : buildMovesForTypes(typesArr);
    var ivs = d.ivs || { hp: (pid * 7) % 32, atk: (pid * 11) % 32, def: (pid * 13) % 32, spa: (pid * 17) % 32, spd: (pid * 19) % 32, spe: (pid * 23) % 32 };
    var evs = d.evs || { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
    return {
      id: id,
      ankimon_id: id,
      pokedex_id: pid,
      pokedexId: pid,
      name: String(d.name || "Pokemon"),
      nickname: String(d.nickname || ""),
      level: Math.max(1, Number(d.level || 5)),
      xp: Math.max(0, Number(d.xp || 0)),
      hp: Math.max(0, Math.min(maxHp, Number(d.hp != null ? d.hp : maxHp))),
      max_hp: maxHp,
      attack: Number(stats.atk || d.attack || 50),
      defense: Number(stats.def || d.defense || 45),
      speed: Number(stats.spe || d.speed || 50),
      types: typesArr,
      type: typesArr[0] || "Normal",
      nature: String(nat),
      ability: String(d.ability || (typesArr[0] === "Water" ? "Torrent" : typesArr[0] === "Fire" ? "Blaze" : typesArr[0] === "Grass" ? "Overgrow" : typesArr[0] === "Electric" ? "Static" : "Adaptability")),
      held_item: String(d.held_item || ""),
      moves: moves,
      ivs: ivs,
      evs: evs,
      shiny: !!d.shiny,
      status: String(d.status || ""),
      is_main: !!d.is_main,
      is_favorite: !!d.is_favorite,
      sprite_url: computedSprite,
      animated_sprite_url: d.animated_data_url || (isMismatchedSpriteUrl(d.animated_sprite_url, pid) ? computedSprite : d.animated_sprite_url) || computedSprite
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
      is_favorite: !!isMain
    });
  }

  function ensureAnkimonFields(rec) {
    if (!rec) return null;
    rec.collection = Array.isArray(rec.collection) ? rec.collection : [];
    // Self-heal legacy mismatched sprites (e.g. Squirtle saved with pokemon_pikachu.webp)
    rec.collection.forEach(function (p) {
      var pid = Number(p.pokedex_id || p.pokedexId || 25);
      if (isMismatchedSpriteUrl(p.sprite_url, pid)) {
        p.sprite_url = spriteForPokedexId(pid, !!p.shiny);
        p.animated_sprite_url = p.sprite_url;
      }
    });
    rec.teamIds = Array.isArray(rec.teamIds) ? rec.teamIds.filter(function (tid) {
      return rec.collection.some(function (p) { return String(p.ankimon_id || p.individual_id) === String(tid); });
    }) : [];
    if (!rec.teamIds.length && rec.collection.length) {
      rec.teamIds = rec.collection.slice(0, 6).map(function (p) { return String(p.ankimon_id || p.individual_id); });
    }
    rec.pokecoins = Number.isFinite(Number(rec.pokecoins)) ? Number(rec.pokecoins) : 350;
    rec.bag = Object.assign({
      pokeballs: 8,
      greatballs: 2,
      ultraballs: 0,
      potion: 3,
      super_potion: 1,
      rare_candy: 0,
      thunder_stone: 0,
      fire_stone: 0,
      water_stone: 0
    }, rec.bag || {});
    if (G.OSROnigiri) {
      var ogInv = (G.OSROnigiri.getConfig().onigimon || {}).inventory;
      if (ogInv && ogInv.pokeballs != null && rec.bag.pokeballs == null) rec.bag.pokeballs = ogInv.pokeballs;
    }
    rec.pokedex = rec.pokedex || { seen: [], caught: [] };
    rec.pokedex.seen = Array.isArray(rec.pokedex.seen) ? rec.pokedex.seen : [];
    rec.pokedex.caught = Array.isArray(rec.pokedex.caught) ? rec.pokedex.caught : [];
    rec.collection.forEach(function (p) {
      var pid = Number(p.pokedex_id || 25);
      if (rec.pokedex.seen.indexOf(pid) < 0) rec.pokedex.seen.push(pid);
      if (rec.pokedex.caught.indexOf(pid) < 0) rec.pokedex.caught.push(pid);
    });
    rec.battleLog = Array.isArray(rec.battleLog) ? rec.battleLog.slice(0, 30) : [];
    rec.badges = Array.isArray(rec.badges) ? rec.badges : [];
    rec.achievements = Array.isArray(rec.achievements) ? rec.achievements : [];
    evaluateAchievements(rec);
    return rec;
  }

  function logBattle(rec, msg) {
    rec.battleLog = rec.battleLog || [];
    rec.battleLog.unshift({ msg: msg, at: Date.now() });
    if (rec.battleLog.length > 24) rec.battleLog.length = 24;
  }

  function typeMultiplier(atkTypes, defTypes) {
    var atk = (atkTypes && atkTypes[0]) || "Normal";
    var chart = TYPE_EFFECT[atk] || {};
    var mult = 1;
    (defTypes || ["Normal"]).forEach(function (dt) {
      if (chart[dt] != null) mult *= chart[dt];
    });
    return mult;
  }

  function spawnWildRecord(rec, mainMon) {
    var pick = WILD_POOL[Math.floor(Math.random() * WILD_POOL.length)];
    var baseLv = Math.max(2, Math.min(99, ((mainMon && mainMon.level) || 5) + Math.floor(Math.random() * 4) - 1));
    var maxHp = 22 + baseLv * 4;
    var wild = {
      pokedex_id: pick.pokedex_id,
      name: pick.name,
      types: pick.types.slice(),
      level: baseLv,
      hp: maxHp,
      max_hp: maxHp,
      attack: 34 + baseLv * 2,
      defense: 34 + baseLv * 2,
      catchRate: pick.catchRate || 190,
      shiny: Math.random() < 0.04,
      sprite_url: spriteForPokedexId(pick.pokedex_id, false)
    };
    if (wild.shiny) wild.sprite_url = spriteForPokedexId(pick.pokedex_id, true);
    rec.wild = wild;
    rec.pokedex = rec.pokedex || { seen: [], caught: [] };
    if (rec.pokedex.seen.indexOf(pick.pokedex_id) < 0) rec.pokedex.seen.push(pick.pokedex_id);
    logBattle(rec, "A wild " + wild.name + " (Lv " + wild.level + ") appeared!");
    return wild;
  }

  // ---- AnkimonBridge-compatible API consumed 1:1 by OSROnigiri.onigimon ----
  function syncMainStats(main, lvGain, healAll) {
    if (lvGain > 0) {
      main.max_hp = (main.max_hp || 35) + 4 * lvGain;
      main.hp = main.max_hp;
      main.attack = (main.attack || 45) + 2 * lvGain;
      main.defense = (main.defense || 40) + 2 * lvGain;
      main.speed = (main.speed || 50) + 2 * lvGain;
    } else if (healAll) {
      main.hp = main.max_hp || 40;
    }
  }

  function applyLevelUpAndAutoEvolve(rec, mon) {
    var leveledUp = 0;
    var evolvedTo = null;
    var need = Math.max(40, (mon.level || 5) * 25);
    while ((mon.xp || 0) >= need) {
      mon.xp -= need;
      mon.level = (mon.level || 5) + 1;
      leveledUp++;
      need = Math.max(40, mon.level * 25);
    }
    if (leveledUp > 0) syncMainStats(mon, leveledUp, false);
    var ev = EVOLUTIONS[Number(mon.pokedex_id)];
    if (ev && ev.level && (mon.level || 1) >= ev.level) {
      mon.pokedex_id = ev.toId;
      mon.pokedexId = ev.toId;
      mon.name = ev.name;
      mon.types = ev.types.slice();
      mon.type = ev.types[0];
      mon.max_hp = Math.round((mon.max_hp || 45) * 1.18);
      mon.hp = mon.max_hp;
      mon.attack = Math.round((mon.attack || 45) * 1.15);
      mon.defense = Math.round((mon.defense || 45) * 1.15);
      mon.speed = Math.round((mon.speed || 45) * 1.12);
      mon.sprite_url = spriteForPokedexId(ev.toId, !!mon.shiny);
      mon.animated_sprite_url = mon.sprite_url;
      if (rec && rec.pokedex) {
        if (rec.pokedex.seen.indexOf(ev.toId) < 0) rec.pokedex.seen.push(ev.toId);
        if (rec.pokedex.caught.indexOf(ev.toId) < 0) rec.pokedex.caught.push(ev.toId);
      }
      evolvedTo = ev.name;
      logBattle(rec, mon.name + " evolved into " + ev.name + "!");
    }
    return { leveledUp: leveledUp, evolvedTo: evolvedTo };
  }

  var ankimon = {
    ADDON_ID: "1908235722",
    STARTERS: STARTERS,
    EVOLUTIONS: EVOLUTIONS,
    POKEDEX_SPECIES: POKEDEX_SPECIES,
    SHOP_ITEMS: ANKIMON_SHOP,
    GYM_LEADERS: GYM_LEADERS,
    ACHIEVEMENTS: ACHIEVEMENTS,
    NATURES: NATURES,
    OFFLINE_POKEBALL_SVG: OFFLINE_POKEBALL_SVG,
    loadFullPokedex: loadFullPokedex,
    loadFullMoves: loadFullMoves,
    getFullPokedexSync: function () { return fullDexCache || POKEDEX_SPECIES; },
    cacheSprite: cacheSprite,
    spriteForPokedexId: spriteForPokedexId,
    typeMultiplier: typeMultiplier,
    detect: function () {
      return !!storeRoot().installed["1908235722"];
    },
    getRecord: function () {
      return ensureAnkimonFields(storeRoot().installed["1908235722"] || null);
    },
    status: function () {
      var rec = this.getRecord();
      if (!rec) return "missing";
      var col = rec.collection || [];
      if (col.length) return "ready";
      return "starter_needed";
    },
    getStatus: function () {
      var rec = this.getRecord();
      if (!rec) return { installed: false, status: "missing", collectionCount: 0 };
      var main = this.getMainPokemon();
      return {
        installed: true,
        status: this.status(),
        collectionCount: (rec.collection || []).length,
        pokecoins: rec.pokecoins || 0,
        bag: Object.assign({}, rec.bag || {}),
        wild: rec.wild || null,
        party: this.getTeam(),
        main: main,
        pokedex: rec.pokedex || { seen: [], caught: [] },
        badges: (rec.badges || []).slice(),
        achievements: (rec.achievements || []).slice(),
        gymBattle: rec.gymBattle || null,
        battleLog: (rec.battleLog || []).slice(0, 12),
        encounterProgress: rec.encounterProgress || 0
      };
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
        if (rec.teamIds.indexOf(String(individualId)) < 0 && rec.teamIds.length < 6) {
          rec.teamIds.unshift(String(individualId));
        }
        if (G.OSROnigiri && G.OSROnigiri.getConfig().onigimon) {
          G.OSROnigiri.getConfig().onigimon.active_companion_id = String(individualId);
        }
        saveState(true);
        return true;
      }
      return false;
    },
    addToParty: function (individualId) {
      var rec = this.getRecord();
      if (!rec) return { ok: false, error: "Ankimon not installed." };
      var id = String(individualId);
      if (rec.teamIds.indexOf(id) >= 0) return { ok: true, teamIds: rec.teamIds };
      if (rec.teamIds.length >= 6) return { ok: false, error: "Party is full (6/6). Remove a member first." };
      rec.teamIds.push(id);
      saveState(true);
      return { ok: true, teamIds: rec.teamIds };
    },
    removeFromParty: function (individualId) {
      var rec = this.getRecord();
      if (!rec) return { ok: false };
      var id = String(individualId);
      if (rec.teamIds.length <= 1) return { ok: false, error: "Need at least 1 Pokémon in party." };
      rec.teamIds = rec.teamIds.filter(function (x) { return x !== id; });
      var main = this.getMainPokemon();
      if (main && main.ankimon_id === id && rec.teamIds[0]) this.setMainPokemon(rec.teamIds[0]);
      else saveState(true);
      return { ok: true, teamIds: rec.teamIds };
    },
    cycleParty: function () {
      var team = this.getTeam();
      if (team.length <= 1) return this.getMainPokemon();
      var main = this.getMainPokemon();
      var idx = main ? team.findIndex(function (p) { return p.ankimon_id === main.ankimon_id; }) : 0;
      var next = team[(idx + 1) % team.length];
      if (next) this.setMainPokemon(next.ankimon_id);
      return next;
    },
    releasePokemon: function (individualId) {
      var rec = this.getRecord();
      if (!rec || (rec.collection || []).length <= 1) return { ok: false, error: "Cannot release your last Pokémon." };
      var id = String(individualId);
      rec.collection = rec.collection.filter(function (p) { return String(p.ankimon_id || p.individual_id) !== id; });
      rec.teamIds = rec.teamIds.filter(function (x) { return x !== id; });
      if (!rec.collection.some(function (p) { return p.is_main; }) && rec.collection[0]) {
        rec.collection[0].is_main = true;
      }
      saveState(true);
      return { ok: true };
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
        rec = storeRoot().installed["1908235722"] = ensureAnkimonFields({
          id: "1908235722",
          name: "Ankimon",
          version: "2.03-Socrates",
          source: "starter-pack",
          installedAt: Date.now(),
          collection: [],
          teamIds: [],
          encounterProgress: 0,
          wild: null
        });
      }
      var st = STARTERS.find(function (s) { return s.pokedex_id === Number(pokedexId); }) || STARTERS[0];
      var mon = starterToPokemon(st, true);
      rec.collection.forEach(function (x) { x.is_main = false; });
      rec.collection.unshift(mon);
      if (rec.teamIds.length < 6) rec.teamIds.unshift(mon.ankimon_id);
      if (rec.pokedex.seen.indexOf(mon.pokedex_id) < 0) rec.pokedex.seen.push(mon.pokedex_id);
      if (rec.pokedex.caught.indexOf(mon.pokedex_id) < 0) rec.pokedex.caught.push(mon.pokedex_id);
      logBattle(rec, st.name + " joined as your starter partner!");
      if (G.OSROnigiri) {
        var og = G.OSROnigiri.getConfig().onigimon;
        og.active_companion_id = mon.ankimon_id;
        og.enabled = true;
      }
      saveState(true);
      return mon;
    },
    spawnWild: function () {
      var rec = this.getRecord();
      if (!rec) return null;
      var main = this.getMainPokemon();
      var w = spawnWildRecord(rec, main);
      saveState(true);
      return w;
    },
    fleeWild: function () {
      var rec = this.getRecord();
      if (!rec || !rec.wild) return false;
      logBattle(rec, "Ran safely from wild " + rec.wild.name + ".");
      rec.wild = null;
      saveState(true);
      return true;
    },
    startGymBattle: function (gymId) {
      var rec = this.getRecord();
      if (!rec) return { ok: false, error: "Ankimon not installed." };
      var gym = GYM_LEADERS.find(function (g) { return g.id === gymId; }) || GYM_LEADERS[0];
      var first = gym.team[0];
      rec.gymBattle = { gymId: gym.id, name: gym.name, badge: gym.badge, reward: gym.reward, index: 0, total: gym.team.length };
      rec.wild = {
        pokedex_id: first[0],
        name: gym.name + "'s " + first[1],
        types: first[2],
        level: first[3],
        hp: 34 + first[3] * 3,
        max_hp: 34 + first[3] * 3,
        attack: 44 + first[3] * 2,
        defense: 42 + first[3] * 2,
        catchRate: 0,
        shiny: false,
        status: "",
        isTrainer: true,
        sprite_url: spriteForPokedexId(first[0], false)
      };
      logBattle(rec, "Gym Leader " + gym.name + " challenges you! Sent out " + first[1] + " (Lv " + first[3] + ")!");
      saveState(true);
      return { ok: true, gym: rec.gymBattle, wild: rec.wild };
    },
    equipHeldItem: function (individualId, itemKey) {
      var rec = this.getRecord();
      if (!rec) return { ok: false, error: "Ankimon not installed." };
      var mon = (rec.collection || []).find(function (p) { return String(p.ankimon_id || p.individual_id) === String(individualId); });
      if (!mon) return { ok: false, error: "Pokémon not found." };
      if (itemKey && (rec.bag[itemKey] || 0) <= 0) return { ok: false, error: "Buy this Held Item in the Poké Mart first." };
      if (mon.held_item) rec.bag[mon.held_item] = (rec.bag[mon.held_item] || 0) + 1;
      if (itemKey) rec.bag[itemKey] -= 1;
      mon.held_item = itemKey || "";
      logBattle(rec, itemKey ? (mon.name + " equipped " + itemKey.replace(/_/g, " ") + "!") : (mon.name + " unequipped its held item."));
      saveState(true);
      return { ok: true, pokemon: normalizePokemon(mon) };
    },
    attackWild: function (grade, moveIndex) {
      var rec = this.getRecord();
      if (!rec || !rec.wild) return { ok: false, error: "No wild Pokémon in battle." };
      var main = (rec.collection || []).find(function (p) { return p.is_main; }) || rec.collection[0];
      if (!main) return { ok: false, error: "No active Pokémon." };
      if (!Array.isArray(main.moves) || !main.moves.length) main.moves = buildMovesForTypes(main.types || ["Normal"]);
      if ((main.hp || 0) <= 0) main.hp = Math.max(1, Math.round((main.max_hp || 40) * 0.5));
      var w = rec.wild;
      var g = Number(grade || 3);
      var mIdx = Number.isInteger(moveIndex) && main.moves[moveIndex] ? moveIndex : 0;
      var mv = main.moves[mIdx] || main.moves[0];
      if (mv.pp > 0) mv.pp--;
      var moveType = mv.type || (main.types && main.types[0]) || "Normal";
      var mult = typeMultiplier([moveType], w.types);
      var stab = (main.types || []).indexOf(moveType) >= 0 ? 1.25 : 1.0;
      var natObj = NATURES.find(function (n) { return n.name === main.nature; });
      var natAtk = natObj && natObj.up === "attack" ? 1.1 : natObj && natObj.down === "attack" ? 0.9 : 1.0;
      var itemMult = main.held_item === "choice_band" ? 1.3 : main.held_item === "life_orb" ? 1.25 : 1.0;
      var brnPenalty = main.status === "BRN" && mv.cat === "P" ? 0.75 : 1.0;
      var powerFactor = g === 4 ? 1.35 : g === 3 ? 1.0 : g === 2 ? 0.72 : 0.25;
      var baseMovePwr = mv.power > 0 ? (mv.power / 50) : 0.35;
      var dmg = 0;
      if (main.status === "PAR" && Math.random() < 0.25) {
        logBattle(rec, main.name + " is paralyzed and couldn't move!");
      } else if (main.status === "SLP") {
        main.status = "";
        logBattle(rec, main.name + " woke up!");
      } else {
        if (mv.power > 0) {
          dmg = Math.max(3, Math.round((((main.attack || 50) * natAtk) / Math.max(25, w.defense || 40)) * (6 + (main.level || 5) * 0.8) * baseMovePwr * stab * mult * itemMult * brnPenalty * powerFactor));
          w.hp = Math.max(0, (w.hp || w.max_hp || 30) - dmg);
          var effNote = mult >= 2 ? " (Super effective!)" : mult > 0 && mult < 1 ? " (Not very effective...)" : mult === 0 ? " (No effect!)" : "";
          logBattle(rec, main.name + " used " + mv.name + " on " + w.name + " for " + dmg + " DMG!" + effNote);
          if (main.held_item === "life_orb") main.hp = Math.max(1, main.hp - Math.max(1, Math.round((main.max_hp || 40) * 0.08)));
        }
        if (mv.status && !w.status && (mv.power === 0 || Math.random() < 0.3)) {
          w.status = mv.status.toUpperCase();
          logBattle(rec, w.name + " was afflicted with " + w.status + "!");
        }
      }
      // End-of-turn status chip & Leftovers heal
      if (w.hp > 0 && (w.status === "BRN" || w.status === "PSN" || w.status === "TOX")) {
        var chip = Math.max(2, Math.round((w.max_hp || 30) * 0.1));
        w.hp = Math.max(0, w.hp - chip);
        logBattle(rec, w.name + " took " + chip + " " + w.status + " damage!");
      }
      if (main.held_item === "leftovers" && main.hp > 0 && main.hp < (main.max_hp || 45)) {
        main.hp = Math.min(main.max_hp || 45, main.hp + Math.max(2, Math.round((main.max_hp || 45) * 0.08)));
      }

      var won = false;
      var coinReward = 0;
      var xpGain = 0;
      var badgeWon = null;
      if (w.hp <= 0) {
        won = true;
        coinReward = 25 + (w.level || 5) * 6;
        xpGain = Math.round((18 + (w.level || 5) * 5) * (main.held_item === "exp_share" ? 1.35 : 1.0));
        rec.pokecoins = (rec.pokecoins || 0) + coinReward;
        main.xp = (main.xp || 0) + xpGain;
        main.evs = main.evs || { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
        main.evs.atk = Math.min(252, (main.evs.atk || 0) + 2);
        main.evs.spe = Math.min(252, (main.evs.spe || 0) + 1);
        logBattle(rec, w.name + " fainted! +" + xpGain + " XP, +" + coinReward + " Pokécoins.");
        if (rec.gymBattle) {
          var gym = GYM_LEADERS.find(function (gm) { return gm.id === rec.gymBattle.gymId; });
          rec.gymBattle.index++;
          if (gym && rec.gymBattle.index < gym.team.length) {
            var nxt = gym.team[rec.gymBattle.index];
            rec.wild = {
              pokedex_id: nxt[0], name: gym.name + "'s " + nxt[1], types: nxt[2], level: nxt[3],
              hp: 34 + nxt[3] * 3, max_hp: 34 + nxt[3] * 3, attack: 44 + nxt[3] * 2, defense: 42 + nxt[3] * 2,
              catchRate: 0, shiny: false, status: "", isTrainer: true, sprite_url: spriteForPokedexId(nxt[0], false)
            };
            logBattle(rec, gym.name + " sent out " + nxt[1] + " (Lv " + nxt[3] + ")!");
          } else {
            if (gym) {
              if (rec.badges.indexOf(gym.badge) < 0) rec.badges.push(gym.badge);
              rec.pokecoins += gym.reward;
              badgeWon = gym.badge;
              logBattle(rec, "Victory over Gym Leader " + gym.name + "! Earned " + gym.badge + " & +" + gym.reward + " Pokécoins!");
            }
            rec.gymBattle = null;
            rec.wild = null;
          }
        } else {
          rec.wild = null;
        }
        applyLevelUpAndAutoEvolve(rec, main);
      } else if (g === 1) {
        var rMult = typeMultiplier(w.types, main.types);
        var wDmg = Math.max(2, Math.round(((w.attack || 40) / Math.max(25, main.defense || 40)) * (4 + (w.level || 5) * 0.5) * Math.max(0.5, rMult)));
        var wasFull = main.hp >= (main.max_hp || 45);
        main.hp = Math.max(0, (main.hp || 1) - wDmg);
        if (main.hp <= 0 && wasFull && main.held_item === "focus_sash") {
          main.hp = 1;
          logBattle(rec, main.name + " hung on with its Focus Sash (1 HP)!");
        } else {
          logBattle(rec, w.name + " countered for " + wDmg + " DMG!" + (main.hp <= 0 ? " " + main.name + " fainted!" : ""));
          if (main.hp <= 0) main.status = "fainted";
        }
      }
      evaluateAchievements(rec);
      saveState(true);
      return { ok: true, damage: dmg, move: mv.name, won: won, badgeWon: badgeWon, coinReward: coinReward, xpGain: xpGain, wild: rec.wild, main: normalizePokemon(main) };
    },
    attemptCatch: function (ballKey) {
      var rec = this.getRecord();
      if (!rec) return { ok: false, error: "Ankimon is not installed." };
      if (!rec.wild) return { ok: false, error: "No wild Pokémon encountered right now." };
      var key = ballKey || "pokeballs";
      if ((rec.bag[key] || 0) <= 0) {
        return { ok: false, error: "Out of " + key.replace(/balls$/, " Balls") + "! Visit the Market." };
      }
      rec.bag[key] -= 1;
      if (key === "pokeballs" && G.OSROnigiri && G.OSROnigiri.getConfig().onigimon) {
        G.OSROnigiri.getConfig().onigimon.inventory.pokeballs = rec.bag.pokeballs;
      }
      var w = rec.wild;
      var ballMult = key === "ultraballs" ? 2.0 : key === "greatballs" ? 1.5 : 1.0;
      var maxHp = Math.max(1, w.max_hp || 40);
      var hpFactor = (3 * maxHp - 2 * Math.max(1, w.hp != null ? w.hp : maxHp)) / (3 * maxHp);
      var rate = Math.min(0.95, Math.max(0.22, ((w.catchRate || 190) / 255) * ballMult * (0.55 + 0.75 * hpFactor)));
      if (Math.random() > rate) {
        logBattle(rec, "Wild " + w.name + " broke free from the " + (key === "ultraballs" ? "Ultra Ball" : key === "greatballs" ? "Great Ball" : "Poké Ball") + "! Lower its HP to boost odds.");
        saveState(true);
        return { ok: false, escaped: true, odds: Math.round(rate * 100), wild: w };
      }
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
        shiny: !!w.shiny,
        is_main: !(rec.collection && rec.collection.length)
      });
      rec.collection.push(mon);
      if (rec.teamIds.length < 6) rec.teamIds.push(mon.ankimon_id);
      if (rec.pokedex.caught.indexOf(mon.pokedex_id) < 0) rec.pokedex.caught.push(mon.pokedex_id);
      rec.pokecoins = (rec.pokecoins || 0) + 40;
      logBattle(rec, "Gotcha! Caught wild " + mon.name + " (Lv " + mon.level + ")! +40 Pokécoins.");
      rec.wild = null;
      saveState(true);
      return { ok: true, pokemon: mon };
    },
    catchWild: function (ballKey) {
      return this.attemptCatch(ballKey);
    },
    evolvePokemon: function (individualId, stoneKey) {
      var rec = this.getRecord();
      if (!rec) return { ok: false, error: "Ankimon not installed." };
      var mon = (rec.collection || []).find(function (p) { return String(p.ankimon_id || p.individual_id) === String(individualId); });
      if (!mon) return { ok: false, error: "Pokémon not found." };
      var ev = EVOLUTIONS[Number(mon.pokedex_id)];
      if (!ev) return { ok: false, error: mon.name + " does not evolve further here." };
      if (ev.stone) {
        var useStone = stoneKey || ev.stone;
        if (useStone !== ev.stone) return { ok: false, error: "Requires " + ev.stone.replace(/_/g, " ") + "." };
        if ((rec.bag[ev.stone] || 0) <= 0) return { ok: false, error: "Need 1x " + ev.stone.replace(/_/g, " ") + " from the Mart." };
        rec.bag[ev.stone] -= 1;
      } else if ((mon.level || 1) < ev.level) {
        return { ok: false, error: mon.name + " evolves at Lv " + ev.level + " (currently Lv " + mon.level + ")." };
      }
      mon.pokedex_id = ev.toId;
      mon.pokedexId = ev.toId;
      mon.name = ev.name;
      mon.types = ev.types.slice();
      mon.type = ev.types[0];
      mon.max_hp = Math.round((mon.max_hp || 45) * 1.2);
      mon.hp = mon.max_hp;
      mon.attack = Math.round((mon.attack || 45) * 1.16);
      mon.defense = Math.round((mon.defense || 45) * 1.16);
      mon.speed = Math.round((mon.speed || 45) * 1.12);
      mon.sprite_url = spriteForPokedexId(ev.toId, !!mon.shiny);
      mon.animated_sprite_url = mon.sprite_url;
      if (rec.pokedex.seen.indexOf(ev.toId) < 0) rec.pokedex.seen.push(ev.toId);
      if (rec.pokedex.caught.indexOf(ev.toId) < 0) rec.pokedex.caught.push(ev.toId);
      if (rec.achievements.indexOf("first_evo") < 0) rec.achievements.push("first_evo");
      evaluateAchievements(rec);
      logBattle(rec, "Congratulations! Evolved into " + ev.name + "!");
      saveState(true);
      return { ok: true, pokemon: normalizePokemon(mon) };
    },
    buyItem: function (key, qty) {
      var rec = this.getRecord();
      if (!rec) return { ok: false, error: "Ankimon not installed." };
      var entry = ANKIMON_SHOP.find(function (x) { return x.key === key; });
      if (!entry) return { ok: false, error: "Unknown shop item." };
      var count = Math.max(1, Math.round(Number(qty) || 1));
      var cost = entry.price * count;
      if ((rec.pokecoins || 0) < cost) return { ok: false, error: "Need " + cost + " Pokécoins." };
      rec.pokecoins -= cost;
      rec.bag[key] = (rec.bag[key] || 0) + count;
      if (key === "pokeballs" && G.OSROnigiri && G.OSROnigiri.getConfig().onigimon) {
        G.OSROnigiri.getConfig().onigimon.inventory.pokeballs = rec.bag.pokeballs;
      }
      saveState(true);
      return { ok: true, pokecoins: rec.pokecoins, bag: Object.assign({}, rec.bag) };
    },
    useBattleItem: function (key, targetId) {
      var rec = this.getRecord();
      if (!rec) return { ok: false, error: "Ankimon not installed." };
      if ((rec.bag[key] || 0) <= 0) return { ok: false, error: "None left in Bag." };
      var mon = (rec.collection || []).find(function (p) { return String(p.ankimon_id || p.individual_id) === String(targetId || ""); }) ||
        (rec.collection || []).find(function (p) { return p.is_main; }) || rec.collection[0];
      if (!mon) return { ok: false, error: "No Pokémon selected." };
      if (key === "potion" || key === "super_potion") {
        var heal = key === "super_potion" ? 50 : 20;
        rec.bag[key] -= 1;
        mon.hp = Math.min(mon.max_hp || 45, (mon.hp || 0) + heal);
        mon.status = "";
        logBattle(rec, "Used " + (key === "super_potion" ? "Super Potion" : "Potion") + " on " + mon.name + " (+" + heal + " HP).");
        saveState(true);
        return { ok: true, pokemon: normalizePokemon(mon) };
      }
      if (key === "rare_candy") {
        rec.bag[key] -= 1;
        mon.level = (mon.level || 5) + 1;
        mon.xp = 0;
        syncMainStats(mon, 1, true);
        var evoRes = applyLevelUpAndAutoEvolve(rec, mon);
        logBattle(rec, "Gave Rare Candy to " + mon.name + "! Reached Lv " + mon.level + (evoRes.evolvedTo ? " and evolved into " + evoRes.evolvedTo + "!" : "!"));
        saveState(true);
        return { ok: true, pokemon: normalizePokemon(mon), evolvedTo: evoRes.evolvedTo };
      }
      if (key === "full_heal") {
        rec.bag[key] -= 1;
        mon.status = "";
        logBattle(rec, "Used Full Heal on " + mon.name + "! Status restored.");
        saveState(true);
        return { ok: true, pokemon: normalizePokemon(mon) };
      }
      if (key === "ether") {
        rec.bag[key] -= 1;
        (mon.moves || []).forEach(function (mv) { mv.pp = mv.maxPp || 15; });
        logBattle(rec, "Used Max Ether on " + mon.name + "! Restored all move PP.");
        saveState(true);
        return { ok: true, pokemon: normalizePokemon(mon) };
      }
      if (key === "leftovers" || key === "choice_band" || key === "life_orb" || key === "focus_sash" || key === "exp_share") {
        return this.equipHeldItem(mon.ankimon_id || mon.individual_id, key);
      }
      if (key === "thunder_stone" || key === "fire_stone" || key === "water_stone") {
        return this.evolvePokemon(mon.ankimon_id || mon.individual_id, key);
      }
      return { ok: false, error: "Item cannot be used here." };
    },
    exportSaveJson: function () {
      var rec = this.getRecord();
      if (!rec) return "";
      return JSON.stringify({
        ankimon_socrates_save: 1,
        exportedAt: new Date().toISOString(),
        collection: rec.collection,
        teamIds: rec.teamIds,
        pokecoins: rec.pokecoins,
        bag: rec.bag,
        pokedex: rec.pokedex
      }, null, 2);
    },
    importSaveJson: function (rawText) {
      var data = typeof rawText === "string" ? JSON.parse(rawText) : rawText;
      var col = Array.isArray(data && data.collection) ? data.collection : Array.isArray(data) ? data : null;
      if (!col || !col.length) return { ok: false, error: "Invalid Ankimon save JSON (missing collection array)." };
      var normCol = col.map(normalizePokemon);
      if (!normCol.some(function (p) { return p.is_main; })) normCol[0].is_main = true;
      storeRoot().installed["1908235722"] = ensureAnkimonFields({
        id: "1908235722",
        name: "Ankimon",
        version: "save-import",
        source: "save-json",
        installedAt: Date.now(),
        collection: normCol,
        teamIds: Array.isArray(data.teamIds) ? data.teamIds : [],
        pokecoins: data.pokecoins != null ? Number(data.pokecoins) : 350,
        bag: data.bag || {},
        pokedex: data.pokedex || { seen: [], caught: [] },
        encounterProgress: 0,
        wild: null
      });
      if (G.OSROnigiri) {
        var og = G.OSROnigiri.getConfig().onigimon;
        var main = normCol.find(function (p) { return p.is_main; }) || normCol[0];
        og.active_companion_id = main.ankimon_id;
        og.enabled = true;
      }
      saveState(true);
      return { ok: true, count: normCol.length };
    },
    onReview: function (grade) {
      var rec = this.getRecord();
      if (!rec || !(rec.collection && rec.collection.length)) return null;
      var main = (rec.collection || []).find(function (p) { return p.is_main; }) || rec.collection[0];
      if (!main) return null;
      var g = Number(grade || 3);
      var gainedXp = g === 1 ? 2 : g === 2 ? 9 : g === 3 ? 14 : 20;
      main.xp = (main.xp || 0) + gainedXp;
      if (g >= 3) rec.pokecoins = (rec.pokecoins || 0) + (g === 4 ? 10 : 6);
      var lvRes = applyLevelUpAndAutoEvolve(rec, main);

      var battleTurn = null;
      var spawnedWild = null;
      if (rec.wild) {
        battleTurn = this.attackWild(g);
      } else if (g >= 2) {
        rec.encounterProgress = (rec.encounterProgress || 0) + 1;
        if (rec.encounterProgress >= 12) {
          rec.encounterProgress = 0;
          spawnedWild = spawnWildRecord(rec, main);
          if (G.OSROnigiri && G.OSROnigiri.getConfig().onigimon.notifications_enabled !== false) {
            G.OSROnigiri.notify({
              id: "ankimon_wild",
              variant: "onigimon",
              name: "Wild " + spawnedWild.name + " appeared!",
              description: "Lv. " + spawnedWild.level + " · Battle or Catch from the HUD!",
              iconImage: spawnedWild.sprite_url
            });
          }
        }
      }
      saveState(false);
      return { leveledUp: lvRes.leveledUp > 0, evolvedTo: lvRes.evolvedTo, level: main.level, wild: spawnedWild, battleTurn: battleTurn };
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
        version: "1.4.2-Socrates",
        source: "builtin-port",
        installedAt: Date.now(),
        kitchenState: null
      };
      saveState(true);
      return Promise.resolve({ ok: true, id: addonId, name: meta.name });
    }
    if (addonId === "516325516" || addonId === "1799253175" || addonId === "585575504") {
      storeRoot().installed[addonId] = {
        id: addonId,
        name: meta.name,
        version: "1.0-Socrates",
        source: "builtin-port",
        installedAt: Date.now(),
        gameState: {}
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
