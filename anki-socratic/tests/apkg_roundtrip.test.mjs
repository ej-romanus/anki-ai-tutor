// Stage 3C: what this app exports (.apkg, legacy .apkg, .colpkg) opens in Anki's format and
// comes back in with the same notes, the exact subdeck, and Anki's cards.left encoding.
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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-apkg-rt-"));
const tmpBundle = path.join(tmpDir, "colpkg.test.mjs");

try {
  await esbuild.build({
    entryPoints: [path.join(BUILD_DIR, "src/colpkg.js")], outfile: tmpBundle, bundle: true, format: "esm", platform: "browser",
    target: ["es2020"], external: ["fs", "path", "crypto", "url", "module"], define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
  });
  globalThis.window = globalThis;
  for (const f of ["core.js", "colx.js", "apkg.js"]) vm.runInThisContext(fs.readFileSync(path.resolve(HERE, "../claude-app/js/" + f), "utf8"));
  const K = globalThis.OSRCore, A = globalThis.OSRApkg;
  const { OSRColpkg } = await import(pathToFileURL(tmpBundle).href);
  const sqliteWasm = fs.readFileSync(path.join(BUILD_DIR, "node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm"));
  const zstdWasm = fs.readFileSync(path.join(BUILD_DIR, "node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm"));
  const sqlite3 = await sqlite3Init({
    wasmBinary: sqliteWasm,
    instantiateWasm: (imports, cb) => { WebAssembly.instantiate(sqliteWasm, imports).then((r) => cb(r.instance, r.module)); return {}; },
  });

  // A collection: Biology with a subdeck, a sibling deck that must not leak, one card in learning.
  const col = new K.Col();
  const bio = col.deckId("Biology", true), cells = col.deckId("Biology::Cells", true), bioX = col.deckId("Biology Extra", true);
  col.addNote("basic", ["Q bio", "A bio"], bio, ["t1"]);
  const nc = col.addNote("basic", ["Q cells", "A cells"], cells, []);
  col.addNote("basic", ["Q sibling", "A sibling"], bioX, []);
  const lc = col.cardsOf[nc.id][0];
  Object.assign(lc, { type: 1, queue: 1, due: Math.floor(Date.now() / 1000) + 600, left: 0, reps: 1 });
  col.d.revlog.push({ id: Date.now() - 1000, cid: lc.id, ease: 3, type: 0, ivl: 0, lastIvl: 0, factor: 0, time: 5000 });

  function readPkg(bytes) {
    const files = fflate.unzipSync(bytes);
    const name = Object.keys(files).find((n) => /^collection\.anki2/.test(n));
    const p = sqlite3.wasm.allocFromTypedArray(files[name]);
    const db = new sqlite3.oo1.DB();
    const rc = sqlite3.capi.sqlite3_deserialize(db.pointer, "main", p, files[name].length, files[name].length, sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE);
    assert.strictEqual(rc, 0);
    const q = (sql) => db.exec({ sql, rowMode: "object", returnValue: "resultRows" });
    return { files, name, q, db };
  }

  // 1. .apkg of Biology and its subdeck: no sibling, Anki's left encoding
  const r1 = await A.build(col, { did: bio, sched: true }, null);
  const p1 = readPkg(r1.bytes);
  assert.strictEqual(p1.name, "collection.anki21");
  assert.ok(p1.files.media, "media map present");
  const notes1 = p1.q("select flds from notes").map((r) => r.flds.split("\x1f")[0]).sort();
  assert.deepStrictEqual(notes1, ["Q bio", "Q cells"], "subdeck in, sibling deck out");
  const learning = p1.q("select type, queue, left from cards where type = 1")[0];
  assert.ok(learning, "learning card kept");
  assert.strictEqual(learning.left % 1000, Math.floor(learning.left / 1000), "left = today*1000 + total");
  assert.ok(learning.left % 1000 >= 1);
  const deckNames = Object.values(JSON.parse(p1.q("select decks from col")[0].decks)).map((d) => d.name).sort();
  assert.ok(deckNames.includes("Biology::Cells") && !deckNames.includes("Biology Extra"));
  p1.db.close();

  // 2. legacy flag writes collection.anki2
  const r2 = await A.build(col, { did: bio, sched: false, legacy: true }, null);
  const p2 = readPkg(r2.bytes);
  assert.strictEqual(p2.name, "collection.anki2");
  p2.db.close();

  // 3. .colpkg: every deck, with history
  const r3 = await A.build(col, { did: null, sched: true, colpkg: true }, null);
  const p3 = readPkg(r3.bytes);
  assert.strictEqual(p3.q("select count(*) n from notes")[0].n, 3);
  assert.strictEqual(p3.q("select count(*) n from revlog")[0].n, 1);
  p3.db.close();

  // 4. what we export imports back: same notes, decks and schedule
  const fresh = new K.Col();
  const res = await OSRColpkg.importPackage({ col: fresh, K }, r1.bytes, { sqliteWasm, zstdWasm, includeSchedule: true });
  assert.strictEqual(res.notesAdded, 2);
  assert.ok(fresh.deckByName["biology::cells"] && !fresh.deckByName["biology extra"]);
  const back = fresh.d.cards.find((c) => fresh.note[c.nid].f[0] === "Q cells");
  assert.strictEqual(back.type, 1, "still in learning after the round trip");
  assert.strictEqual(back.left, 0, "on the same learning step");
  const again = await OSRColpkg.importPackage({ col: fresh, K }, r1.bytes, { sqliteWasm, zstdWasm, includeSchedule: true });
  assert.strictEqual(again.notesAdded, 0, "a second import adds nothing");

  console.log("apkg / colpkg round trip passed");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
