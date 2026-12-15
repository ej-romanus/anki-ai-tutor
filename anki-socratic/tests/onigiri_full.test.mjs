// Comprehensive unit & integration tests for Onigiri 1:1 port, add-on installer,
// settings schema, Pomodoro, Hashi Notes, Prep Station, and Bridge addon endpoints.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const CLAUDE_APP = path.join(ROOT, "claude-app");
const BRIDGE = path.join(ROOT, "companion", "dist", "socratic-bridge.mjs");

function createWindowHarness() {
  const listeners = new Map();
  const dummyStore = {};
  const col = {
    d: {
      conf: { curDeck: 1, rollover: 4 },
      decks: [{ id: 1, name: "Default" }, { id: 2, name: "Biology" }],
      cards: [
        { id: 101, nid: 1, did: 2, type: 0, queue: 0, ivl: 0 },
        { id: 102, nid: 2, did: 2, type: 2, queue: 2, ivl: 30 },
        { id: 103, nid: 3, did: 2, type: 2, queue: 2, ivl: 5 }
      ],
      notes: [],
      revlog: [],
      settings: {}
    },
    deck: { 1: { id: 1, name: "Default" }, 2: { id: 2, name: "Biology" } },
    card: {},
    touch() {},
    subtreeIds(did) { return did ? { [did]: true } : null; },
    decksSorted() { return this.d.decks; }
  };
  const win = {
    document: {
      documentElement: { setAttribute() {}, dataset: {} },
      body: { querySelector: () => null },
      head: { appendChild() {} },
      querySelector: () => null,
      createElement: () => ({ style: {}, setAttribute() {} }),
      baseURI: "http://127.0.0.1/"
    },
    OSR: {
      col,
      settings() { return col.d.settings; },
      save() {},
      toast() {}
    },
    OSRStore: {
      saveAll() {},
      flush() {}
    },
    localStorage: {
      getItem: (k) => dummyStore[k] || null,
      setItem: (k, v) => { dummyStore[k] = String(v); }
    },
    indexedDB: null,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    dispatchEvent(ev) {
      const list = listeners.get(ev.type) || [];
      list.forEach((fn) => fn(ev));
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    AudioContext: null,
    webkitAudioContext: null,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    URL
  };
  win.window = win;
  win.globalThis = win;
  return win;
}

function loadScriptInto(win, relPath) {
  const code = fs.readFileSync(path.join(CLAUDE_APP, relPath), "utf8");
  vm.runInNewContext(code, win, { filename: relPath });
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// Build a clean uncompressed (method 0) ZIP buffer for testing archive imports
function makeZip(entries) {
  const parts = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const dataBuf = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, "utf8");
    const crc = crc32(dataBuf);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

test("Nook Level formulas: xpMap, level curves, Taiyaki coins, store, undo & Lv5 rename", () => {
  const win = createWindowHarness();
  loadScriptInto(win, "oni/onigiri_core.js");
  const Oni = win.OSROnigiri;
  Oni.getConfig().restaurant_level.enabled = true;

  // Grade 3 -> +5 XP; Apprentice 1.0x -> level 0->1 needs 50*(2*0+1) = 50 XP
  for (let i = 0; i < 9; i++) Oni.nook.onReview(3);
  let p = Oni.nook.getProgress();
  assert.equal(p.totalXp, 45);
  assert.equal(p.level, 0);

  // Level up at 50 XP -> Level 1 grants 1*5 = 5 Taiyaki Coins
  Oni.nook.onReview(3);
  p = Oni.nook.getProgress();
  assert.equal(p.totalXp, 50);
  assert.equal(p.level, 1);
  assert.equal(Oni.getConfig().restaurant_level.taiyaki_coins, 5);

  // Easy = +10 XP, Undo pops last review XP (and recalculates level)
  Oni.nook.onReview(4);
  assert.equal(Oni.nook.getProgress().totalXp, 60);
  Oni.nook.onUndo();
  assert.equal(Oni.nook.getProgress().totalXp, 50);

  // Rename requires Level 5+
  assert.equal(Oni.nook.setName("My Stand").ok, false);
  Oni.nook.addXp(2500);
  assert.ok(Oni.nook.getProgress().level >= 5);
  assert.equal(Oni.nook.setName("Kome Stand").ok, true);
  assert.equal(Oni.getConfig().restaurant_level.name, "Kome Stand");

  // Store buy + equip
  Oni.getConfig().restaurant_level.taiyaki_coins = 800;
  const buy = Oni.nook.buyItem("grocery_store", 700);
  assert.equal(buy.ok, true);
  assert.equal(Oni.getConfig().restaurant_level.taiyaki_coins, 100);
  assert.equal(Oni.nook.equipItem("grocery_store").ok, true);
  assert.equal(Oni.getConfig().restaurant_level.current_theme_id, "grocery_store");
});

test("Hexagon Land formulas: floor(sqrt(2*lands)), expand, paint, place & Keys of the Island", () => {
  const win = createWindowHarness();
  loadScriptInto(win, "oni/onigiri_core.js");
  const hx = win.OSROnigiri.hexagon;
  assert.equal(hx.levelFromLands(0), 0);
  assert.equal(hx.levelFromLands(7), 3);   // floor(sqrt(14)) = 3
  assert.equal(hx.levelFromLands(50), 10); // floor(sqrt(100)) = 10

  win.OSROnigiri.getConfig().hexagon_land.enabled = true;
  win.OSROnigiri.getConfig().hexagon_land.hex_coins = 200;
  assert.equal(hx.expandTile(2, 0, "sand", 18).ok, true);
  assert.equal(hx.getState().hex_coins, 182);
  assert.equal(hx.paintTerrain("2,0", "forest", 15).ok, true);
  assert.equal(hx.placeSpot("2,0", "center", "decor", "tree", 15).ok, true);

  assert.equal(hx.buyKeys().ok, false);
  win.OSROnigiri.getConfig().hexagon_land.hex_coins = 5000;
  assert.equal(hx.buyKeys().ok, true);
  assert.equal(hx.coinRate(), 1.5);
  assert.equal(hx.setIslandName("Socrates Isle").ok, true);
  assert.equal(hx.getState().island_name, "Socrates Isle");
});

test("Add-on gating & installation: Starter Pack, real .ankiaddon sqlite DB import & uninstall", async () => {
  const win = createWindowHarness();
  // Wire minimal colpkg helper via zip/unzip simulation and test Starter Pack + archive import
  loadScriptInto(win, "oni/onigiri_core.js");
  loadScriptInto(win, "oni/addons.js");

  const Addons = win.OSRAddons;
  assert.equal(Addons.isInstalled("1908235722"), false);
  assert.equal(Addons.isInstalled("427107295"), false);

  await Addons.installStarterPack("1908235722", 7);
  assert.equal(Addons.isInstalled("1908235722"), true);
  const main = Addons.ankimon.getMainPokemon();
  assert.equal(main.name, "Squirtle");
  assert.equal(main.pokedexId, 7);

  await Addons.installStarterPack("427107295");
  assert.equal(Addons.isInstalled("427107295"), true);

  await Addons.uninstall("1908235722");
  assert.equal(Addons.isInstalled("1908235722"), false);

  // Bundle src/colpkg.js via esbuild (matching test_colpkg.mjs) so zstd-wasm resolves in Node
  const esbuildMod = await import(pathToFileURL(path.join(ROOT, "companion", "build", "node_modules", "esbuild", "lib", "main.js")).href);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-ankimon-"));
  const colpkgBundle = path.join(tmpDir, "colpkg.bundle.mjs");
  await esbuildMod.default.build({
    entryPoints: [path.join(ROOT, "companion", "build", "src", "colpkg.js")],
    outfile: colpkgBundle,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2020"],
    external: ["fs", "path", "crypto", "url", "module"],
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "error"
  });
  const { OSRColpkg, readAnkimonDb } = await import(pathToFileURL(colpkgBundle).href);
  const sqliteWasm = fs.readFileSync(path.join(ROOT, "companion", "build", "node_modules", "@sqlite.org", "sqlite-wasm", "dist", "sqlite3.wasm"));
  const dbPath = path.join(tmpDir, "ankimon.db");
  const monJson = JSON.stringify({
    individual_id: "pika_1",
    id: 25,
    pokedex_id: 25,
    name: "Pikachu",
    nickname: "Pika",
    level: 12,
    xp: 140,
    type: ["Electric"],
    shiny: false,
    stats: { hp: 55, atk: 60, def: 45, spe: 95 }
  }).replace(/'/g, "''");
  execFileSync("/usr/bin/sqlite3", [
    dbPath,
    "CREATE TABLE captured_pokemon (individual_id TEXT PRIMARY KEY, is_main INTEGER, data TEXT);" +
    `INSERT INTO captured_pokemon VALUES ('pika_1', 1, '${monJson}');`
  ]);
  const dbBytes = fs.readFileSync(dbPath);
  const dbParsed = await readAnkimonDb(new Uint8Array(dbBytes), sqliteWasm);
  assert.equal(dbParsed.collection.length, 1);
  assert.equal(dbParsed.collection[0].name, "Pikachu");
  assert.equal(dbParsed.collection[0].level, 12);
  assert.equal(dbParsed.collection[0].is_main, true);

  win.OSRColpkg = { unzip: OSRColpkg.unzip, readAnkimonDb: (b) => readAnkimonDb(b, sqliteWasm) };
  const zipBuf = makeZip([
    { name: "meta.json", data: JSON.stringify({ name: "Ankimon", mod: 1908235722 }) },
    { name: "user_files/ankimon.db", data: dbBytes }
  ]);
  const rec = await Addons.installFromArchiveBytes(new Uint8Array(zipBuf), "1908235722.ankiaddon");
  assert.equal(rec.id, "1908235722");
  assert.equal(Addons.isInstalled("1908235722"), true);
  assert.equal(Addons.ankimon.getMainPokemon().name, "Pikachu");
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("Focus Dango, Mochi Messages, Communications, Pomodoro (7 tones), Hashi Notes & Prep Station", () => {
  const win = createWindowHarness();
  loadScriptInto(win, "oni/onigiri_core.js");
  const Oni = win.OSROnigiri;

  // Focus Dango: gentle requires 3 attempts, strict requires matching PIN
  win.OSR.review = { queue: [{ id: 101 }] };
  Oni.getConfig().focus_dango.enabled = true;
  Oni.focusDango.resetSession();
  assert.equal(Oni.focusDango.checkExit().allow, false);
  assert.equal(Oni.focusDango.checkExit().allow, false);
  assert.equal(Oni.focusDango.checkExit().allow, true);
  Oni.getConfig().focus_dango.self_sabotage = true;
  Oni.getConfig().focus_dango.pin = "246810";
  assert.equal(Oni.focusDango.checkExit().allow, false);
  assert.equal(Oni.focusDango.verifyPin("000000"), false);
  assert.equal(Oni.focusDango.verifyPin("246810"), true);

  // Mochi interval & 30-entry history
  Oni.getConfig().mochi_messages.enabled = true;
  Oni.getConfig().mochi_messages.interval = 3;
  Oni.mochi.onReview();
  Oni.mochi.onReview();
  assert.ok(Oni.mochi.onReview());
  assert.equal(Oni.getConfig().mochi_messages.history.length, 1);

  // Communications birthday & reward codes
  const today = new Date();
  Oni.getConfig().userBirthday = String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
  assert.equal(Oni.comms.isBirthdayToday(), true);
  assert.equal(Oni.comms.redeem("ONIGIRI-WELCOME").ok, true);
  assert.equal(Oni.comms.redeem("ONIGIRI-WELCOME").ok, false); // non-repeatable

  // Pomodoro: 7 tone pairs + tick/phase transitions
  assert.equal(Oni.pomodoro.TONE_PAIRS.length, 7);
  Oni.getConfig().pomodoro.work_minutes = 1;
  Oni.pomodoro.start("work");
  assert.equal(Oni.pomodoro.state().running, true);
  Oni.pomodoro.tick(60);
  assert.equal(Oni.pomodoro.state().phase, "short_break");
  Oni.pomodoro.pause();

  // Hashi Notes CRUD / pin / trash / restore
  const n1 = Oni.hashi.save({ title: "ATP Synthase", body: "Rotor in inner membrane", pinned: true });
  assert.equal(Oni.hashi.list({ query: "ATP" }).length, 1);
  Oni.hashi.trash(n1.id);
  assert.equal(Oni.hashi.list({ trash: false }).length, 0);
  assert.equal(Oni.hashi.list({ trash: true }).length, 1);
  Oni.hashi.restore(n1.id);
  assert.equal(Oni.hashi.list({ trash: false }).length, 1);

  // Prep Station FSRS projection
  const futureDate = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  const proj = Oni.prep.projectDeck(2, futureDate, 0.90);
  assert.equal(proj.total, 3);
  assert.equal(proj.mature, 1);
  assert.equal(proj.newCards, 1);
  assert.ok(proj.dailyPace >= 1);
});

test("Settings schema covers all 6 groups with valid toneOptions and excludes Classic/Qt items", () => {
  const win = createWindowHarness();
  loadScriptInto(win, "oni/onigiri_core.js");
  loadScriptInto(win, "oni/modules/settings_schema.js");

  const pages = win.OSROnigiriSettingsSchema.buildPages();
  const groupIds = new Set(pages.map((p) => p.group));
  for (const g of ["general", "menu", "study", "tools", "games", "socrates"]) {
    assert.ok(groupIds.has(g), "Missing settings group: " + g);
  }
  const pomo = pages.find((p) => p.id === "pomodoro");
  const audioSec = pomo.sections.find((s) => s.id === "pomo_audio");
  const startField = audioSec.fields.find((f) => f.id === "pomo_start_tone");
  assert.equal(startField.options.length, 7);
  assert.equal(startField.options[0][0], "soft_start");
  assert.equal(startField.options[0][1], "Soft Bell");

  const schemaText = JSON.stringify(pages);
  assert.ok(!/SynapsePro|Shima theme/i.test(schemaText));
});

test("Bridge /api/addons/local requires Bearer auth (401 unauth, 200 when paired)", async () => {
  const port = await new Promise((resolve) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port; s.close(() => resolve(p));
    });
  });
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-addon-bridge-"));
  let out = "";
  const proc = spawn(process.execPath, [BRIDGE], {
    env: { ...process.env, OSR_PORT: String(port), OSR_STATE_DIR: stateDir, OSR_HOST: "" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let code = "";
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("bridge startup timeout\n" + out)), 8000);
    const onData = (d) => {
      out += d.toString();
      const m = /Pairing code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(out);
      if (m) { code = m[1]; clearTimeout(t); resolve(); }
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
  });

  try {
    const unauth = await fetch(`http://127.0.0.1:${port}/api/addons/local`);
    assert.equal(unauth.status, 401);

    const pairRes = await fetch(`http://127.0.0.1:${port}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ code })
    });
    const pairJson = await pairRes.json();
    assert.ok(pairJson.token);

    const authRes = await fetch(`http://127.0.0.1:${port}/api/addons/local`, {
      headers: { Authorization: "Bearer " + pairJson.token }
    });
    assert.equal(authRes.status, 200);
    const body = await authRes.json();
    assert.equal(body.ok, true);
    assert.ok(Array.isArray(body.addons));
  } finally {
    proc.kill();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});
