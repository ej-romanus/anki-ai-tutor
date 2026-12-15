import fs from "fs";
import os from "os";
import path from "path";
import vm from "vm";
import assert from "assert";
import { fileURLToPath, pathToFileURL } from "url";
import { createRequire } from "module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(HERE, "../companion/build");
const require = createRequire(path.join(BUILD_DIR, "package.json"));
const esbuild = require("esbuild");
const fflate = require("fflate");
const sqlite3Init = (await import(pathToFileURL(path.join(BUILD_DIR, "node_modules/@sqlite.org/sqlite-wasm/dist/index.mjs")).href)).default;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-apkg-test-"));
const tmpBundle = path.join(tmpDir, "colpkg.test.mjs");

try {
  await esbuild.build({
    entryPoints: [path.join(BUILD_DIR, "src/colpkg.js")],
    outfile: tmpBundle,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2020"],
    external: ["fs", "path", "crypto", "url", "module"],
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "error",
  });

  globalThis.window = globalThis;
  vm.runInThisContext(fs.readFileSync(path.resolve(HERE, "../claude-app/js/core.js"), "utf8"));
  const { OSRColpkg } = await import(pathToFileURL(tmpBundle).href);
  const sqliteWasm = fs.readFileSync(path.join(BUILD_DIR, "node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm"));
  const zstdWasm = fs.readFileSync(path.join(BUILD_DIR, "node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm"));

  // Build a v11 .apkg with 1 deck, 2 notes, 1 image media, and 1 review.
  const sqlite3 = await sqlite3Init({
    wasmBinary: sqliteWasm,
    instantiateWasm: (imports, cb) => {
      WebAssembly.instantiate(sqliteWasm, imports).then((r) => cb(r.instance, r.module));
      return {};
    },
  });
  const db = new sqlite3.oo1.DB();
  db.exec(`
    CREATE TABLE col (id integer primary key, crt integer, mod integer, scm integer, ver integer, dty integer, usn integer, ls integer, conf text, models text, decks text, dconf text, tags text);
    CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld integer, csum integer, flags integer, data text);
    CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text);
    CREATE TABLE revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer);
  `);
  const crt = Math.floor(Date.now() / 1000) - 86400 * 100;
  const models = {
    "1001": {
      id: 1001, name: "Basic", type: 0, sortf: 0, css: "",
      flds: [{ name: "Front", ord: 0 }, { name: "Back", ord: 1 }],
      tmpls: [{ name: "Card 1", ord: 0, qfmt: "{{Front}}", afmt: "{{FrontSide}}<hr>{{Back}}" }],
    },
  };
  const decks = {
    "1": { id: 1, name: "Default", conf: 1, dyn: 0, desc: "", collapsed: false },
    "2001": { id: 2001, name: "Imported Deck", conf: 1, dyn: 0, desc: "From Anki", collapsed: false },
  };
  const dconf = {
    "1": {
      id: 1, name: "Default",
      new: { perDay: 20, delays: [1, 10] },
      rev: { perDay: 200, maxIvl: 36500 },
      lapse: { delays: [10], leechFails: 8, leechAction: 1 },
    },
  };
  db.exec({
    sql: "INSERT INTO col VALUES(1,?,?,?,11,0,0,0,?,?,?,?,?)",
    bind: [crt, Date.now(), Date.now(), "{}", JSON.stringify(models), JSON.stringify(decks), JSON.stringify(dconf), "{}"],
  });
  db.exec("INSERT INTO notes VALUES(5001,'guid-1',1001,1700000000,-1,' bio ','What is DNA? <img src=\"dna.png\">\x1fGenetic material','What is DNA?',0,0,'')");
  db.exec("INSERT INTO notes VALUES(5002,'guid-2',1001,1700000000,-1,' chem ','H2O\x1fWater','H2O',0,0,'')");
  db.exec("INSERT INTO cards VALUES(6001,5001,2001,0,1700000000,-1,2,2,105,12,2500,3,0,0,0,0,0,'{\"s\":99999,\"d\":15,\"lrt\":1700000000}')");
  db.exec("INSERT INTO cards VALUES(6002,5002,2001,0,1700000000,-1,0,0,1,0,0,0,0,0,0,0,0,'')");
  db.exec({ sql: "INSERT INTO revlog VALUES(?,6001,-1,3,12,4,2500,5000,1)", bind: [Date.now() - 86400000] });
  const rawDb = sqlite3.capi.sqlite3_js_db_export(db.pointer);
  db.close();

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const apkg = fflate.zipSync({
    "collection.anki2": rawDb,
    "media": new TextEncoder().encode(JSON.stringify({ "0": "dna.png" })),
    "0": png,
  });

  // 1. Additive import preserves existing local decks/notes, clamps out-of-range FSRS s/d, and caches media.
  const col = new globalThis.OSRCore.Col();
  const existingDid = col.deckId("My Local Deck", true);
  col.addNote("basic", ["Existing Q", "Existing A"], existingDid, []);
  const cached = {};
  const app = { col, K: globalThis.OSRCore };

  const res1 = await OSRColpkg.importPackage(app, apkg, {
    sqliteWasm, zstdWasm,
    includeSchedule: true,
    cacheMedia: async (name, dataUrl) => { cached[name] = dataUrl; },
  });
  assert.strictEqual(res1.notesAdded, 2);
  assert.strictEqual(res1.cardsAdded, 2);
  assert.strictEqual(res1.reviewsAdded, 1);
  assert.strictEqual(res1.mediaImported, 1);
  assert.ok(col.deckByName["my local deck"], "existing local deck preserved");
  assert.ok(col.deckByName["imported deck"], "imported deck added");
  assert.strictEqual(col.d.notes.length, 3);
  assert.ok(cached["dna.png"] && cached["dna.png"].startsWith("data:image/png;base64,"));
  const c6001 = col.d.cards.find((c) => c.ivl === 12);
  assert.ok(c6001 && c6001.s <= 36500 && c6001.d <= 10, "out-of-range FSRS values clamped");

  // 2. Re-importing deduplicates cleanly without clobbering.
  const res2 = await OSRColpkg.importPackage(app, apkg, { sqliteWasm, zstdWasm });
  assert.strictEqual(res2.notesAdded, 0);
  assert.strictEqual(res2.skipped, 2);
  assert.strictEqual(col.d.notes.length, 3);

  // 3. Import without scheduling resets cards to New and skips revlog.
  const colFresh = new globalThis.OSRCore.Col();
  const res3 = await OSRColpkg.importPackage({ col: colFresh, K: globalThis.OSRCore }, apkg, {
    sqliteWasm, zstdWasm,
    includeSchedule: false,
  });
  assert.strictEqual(res3.notesAdded, 2);
  assert.strictEqual(res3.reviewsAdded, 0);
  assert.ok(colFresh.d.cards.every((c) => c.type === 0 && c.queue === 0 && c.reps === 0));

  // 4. Every imported card renders cleanly via col.renderCard (no crashes in Reviewer / Browse).
  for (const c of col.d.cards) {
    const rendered = col.renderCard(c);
    assert.ok(rendered && typeof rendered.qText === "string" && typeof rendered.aText === "string");
  }

  // 5. Modern Anki v18 .apkg (streaming zstd without content size + protobuf tables + empty media + nested path + mismatched fields).
  const protoMod = await import(pathToFileURL(path.join(BUILD_DIR, "src/proto.js")).href);
  function zstdStreamRawFrame(bytes) {
    // Magic 0xFD2FB528 + FHD=0x00 (no FCS, not single-segment) + Window_Descriptor=0x50 + raw blocks (<=128 KiB each)
    const parts = [new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x50])];
    const maxBlock = 128 * 1024;
    let off = 0;
    do {
      const n = Math.min(maxBlock, bytes.length - off);
      const last = off + n >= bytes.length ? 1 : 0;
      const hdr = (n << 3) | last; // Block_Type = 0 (raw)
      parts.push(new Uint8Array([hdr & 255, (hdr >> 8) & 255, (hdr >> 16) & 255]));
      parts.push(bytes.subarray(off, off + n));
      off += n;
    } while (off < bytes.length);
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let p = 0;
    for (const part of parts) { out.set(part, p); p += part.length; }
    return out;
  }

  const db18 = new sqlite3.oo1.DB();
  const cmpFn = sqlite3.wasm.installFunction("i(pipip)", (_p, la, pa, lb, pb) => {
    const h = sqlite3.wasm.heap8u();
    const a = new TextDecoder().decode(h.subarray(pa, pa + la)).toLowerCase();
    const b = new TextDecoder().decode(h.subarray(pb, pb + lb)).toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  });
  sqlite3.capi.sqlite3_create_collation_v2(db18.pointer, "unicase", sqlite3.capi.SQLITE_UTF8, 0, cmpFn, 0);
  db18.exec(`
    CREATE TABLE col (id integer primary key, crt integer, mod integer, scm integer, ver integer, dty integer, usn integer, ls integer, conf text, models text, decks text, dconf text, tags text);
    CREATE TABLE config (key text primary key, usn integer, mtime_secs integer, val blob);
    CREATE TABLE decks (id integer primary key, name text COLLATE unicase, mtime_secs integer, usn integer, common blob, kind blob);
    CREATE TABLE deck_config (id integer primary key, name text COLLATE unicase, mtime_secs integer, usn integer, config blob);
    CREATE TABLE notetypes (id integer primary key, name text COLLATE unicase, mtime_secs integer, usn integer, config blob);
    CREATE TABLE fields (ntid integer, ord integer, name text COLLATE unicase, config blob, primary key (ntid, ord));
    CREATE TABLE templates (ntid integer, ord integer, name text COLLATE unicase, mtime_secs integer, usn integer, config blob, primary key (ntid, ord));
    CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld integer, csum integer, flags integer, data text);
    CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text);
    CREATE TABLE revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer);
  `);
  db18.exec({ sql: "INSERT INTO col VALUES(1,?,?,?,18,0,0,0,'','','','','')", bind: [crt, Date.now(), Date.now()] });
  db18.exec({ sql: "INSERT INTO deck_config VALUES(1,'Default',0,0,?)", bind: [protoMod.encodeDeckConfig({ newPerDay: 20, revPerDay: 200, learnSteps: [1, 10], relearnSteps: [10], retention: 0.9, maxIvl: 36500, leechFails: 8, leechAction: 1 })] });
  db18.exec({ sql: "INSERT INTO decks VALUES(1,'Default',0,0,?,?)", bind: [protoMod.encodeDeckCommon({}), protoMod.encodeDeckNormalKind({ config_id: 1 })] });
  db18.exec({ sql: "INSERT INTO decks VALUES(3001,'Med\x1fCardiology',0,0,?,?)", bind: [protoMod.encodeDeckCommon({}), protoMod.encodeDeckNormalKind({ config_id: 1, description: "Heart" })] });
  db18.exec({ sql: "INSERT INTO notetypes VALUES(4001,'AnKing Cloze',0,0,?)", bind: [protoMod.encodeNotetypeConfig({ kind: 1, sortf: 0, css: "" })] });
  db18.exec({ sql: "INSERT INTO fields VALUES(4001,0,'Text',?),(4001,1,'Extra',?)", bind: [protoMod.encodeFieldConfig({}), protoMod.encodeFieldConfig({})] });
  db18.exec({ sql: "INSERT INTO templates VALUES(4001,0,'Cloze',0,0,?)", bind: [protoMod.encodeTemplateConfig({ q: "{{cloze:Text}}", a: "{{cloze:Text}}<br>{{Extra}}" })] });
  // Only 1 field provided even though model defines 2 fields (real-world quirk)
  db18.exec("INSERT INTO notes VALUES(7001,'v18-guid-1',4001,1700000000,-1,' cardio ','{{c1::SA node}} is the pacemaker','SA node',0,0,'')");
  db18.exec("INSERT INTO cards VALUES(8001,7001,3001,0,1700000000,-1,0,0,1,0,0,0,0,0,0,0,0,'')");
  const rawDb18 = sqlite3.capi.sqlite3_js_db_export(db18.pointer);
  db18.close();
  sqlite3.wasm.uninstallFunction(cmpFn);

  const apkg18 = fflate.zipSync({
    "nested/collection.anki21b": [zstdStreamRawFrame(rawDb18), { level: 0 }],
    "nested/media": [new Uint8Array(0), { level: 0 }],
    "nested/meta": [new Uint8Array([0x08, 0x03]), { level: 0 }],
  });

  const col18 = new globalThis.OSRCore.Col();
  col18.d.sample = true;
  const res18 = await OSRColpkg.importPackage({ col: col18, K: globalThis.OSRCore }, apkg18, { sqliteWasm, zstdWasm });
  assert.strictEqual(res18.format, "v18");
  assert.strictEqual(res18.notesAdded, 1);
  assert.strictEqual(res18.cardsAdded, 1);
  assert.strictEqual(col18.d.sample, undefined, "sample flag cleared on import");
  assert.ok(col18.deckByName["med::cardiology"], "v18 subdeck created");
  assert.ok(col18.deckByName["med"], "parent deck auto-created");
  const rendered18 = col18.renderCard(col18.d.cards[0]);
  assert.ok(rendered18.qText.includes("[...]"), "cloze card renders properly: " + rendered18.qText);
  assert.ok(rendered18.aText.includes("SA node"), "cloze answer renders properly: " + rendered18.aText);

  console.log("HTML Anki .apkg import checks (v11 + v18 + media + dedupe + render) passed");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
