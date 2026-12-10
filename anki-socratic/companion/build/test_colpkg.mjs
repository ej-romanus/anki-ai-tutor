import fs from "fs";
import path from "path";
import vm from "vm";
import { execFileSync } from "child_process";
import esbuild from "esbuild";
import * as fflate from "fflate";
import * as fzstd from "fzstd";
import { fileURLToPath, pathToFileURL } from "url";

// Round-trips .colpkg files through OSRColpkg and checks the results with real Anki.
//   OSR_APP_DIR      built app (default build/out/app: run build.mjs first)
//   OSR_ANKI_PY      a Python that can `import anki` (default python3; pip install anki)
//   OSR_ANKI_PYTHONPATH  extra PYTHONPATH for that Python, e.g. Anki.app's app_packages
//   OSR_TEST_COLPKG  a real Anki .colpkg backup to round-trip; if unset, one is made with Anki
// Outputs go to build/out/test.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRATCH = path.join(HERE, "out", "test");
fs.mkdirSync(SCRATCH, { recursive: true });
const ANKI_PY = process.env.OSR_ANKI_PY || "python3";
const ankiEnv = () => {
  const env = { ...process.env };
  if (process.env.OSR_ANKI_PYTHONPATH) {
    env.PYTHONPATH = [process.env.OSR_ANKI_PYTHONPATH, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  }
  return env;
};
const runPy = (script) => execFileSync(ANKI_PY, ["-c", script], { env: ankiEnv(), encoding: "utf8" });

// colpkg.js can't be imported by Node directly (zstd-wasm's web module imports
// "./zstd" without an extension), so bundle it the way build.mjs does, as ESM.
const colpkgTestBundle = path.join(SCRATCH, "colpkg.test.mjs");
await esbuild.build({
  entryPoints: [path.join(HERE, "src/colpkg.js")],
  outfile: colpkgTestBundle,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2020"],
  external: ["fs", "path", "crypto", "url", "module"],
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "error",
});

// Load OSRCore, OSRApkg, OSRSync from the built app.bundle.js: everything up to
// the end of OSRSync's file, before the app's DOM boot code.
const bundlePath = path.join(process.env.OSR_APP_DIR || path.join(HERE, "out", "app"), "js/app.bundle.js");
if (!fs.existsSync(bundlePath)) throw new Error("No " + bundlePath + ": run build.mjs first, or set OSR_APP_DIR");
const bundleSrc = fs.readFileSync(bundlePath, "utf8");
const syncEndRe = /\.OSRSync=\w+\}\)?\(window\);?/g;
const syncEnds = [...bundleSrc.matchAll(syncEndRe)];
if (syncEnds.length !== 1) throw new Error("Couldn't find the end of OSRSync in app.bundle.js (" + syncEnds.length + " matches)");
let headSrc = bundleSrc.slice(0, syncEnds[0].index + syncEnds[0][0].length);
// build.mjs patches uid() to Anki-style millisecond IDs; patch it here too if this bundle wasn't.
const usUid = /function (\w+)\(\)\{var (\w+)=(\w+)\.now\(\)\*1e3\+Math\.floor\(Math\.random\(\)\*100\);return \2<=(\w+)&&\(\2=\4\+1\),\4=\2,\2\}/;
const msUid = /function (\w+)\(\)\{var (\w+)=(\w+)\.now\(\);return \2<=(\w+)&&\(\2=\4\+1\),\4=\2,\2\}/;
if (usUid.test(headSrc)) headSrc = headSrc.replace(usUid, "function $1(){var $2=$3.now();return $2<=$4&&($2=$4+1),$4=$2,$2}");
else if (!msUid.test(headSrc)) throw new Error("Couldn't find uid() in app.bundle.js");

globalThis.window = globalThis;
globalThis.OSR_NO_AUTOSYNC = true;
// Stub minimal DOM/localStorage for OSRStore/OSRPages init
globalThis.document = { documentElement: { dataset: {}, classList: { add() {}, remove() {} } }, addEventListener() {} };
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };

vm.runInThisContext(headSrc);
const { OSRColpkg } = await import(pathToFileURL(colpkgTestBundle).href);

const sqliteWasm = fs.readFileSync(path.join(HERE, "node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm"));
const zstdWasm = fs.readFileSync(path.join(HERE, "node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm"));

// Without OSR_TEST_COLPKG, make a v18 backup with Anki: 1200 notes in a few
// decks, with some reviews, so the round trip has real data to work on.
function makeFixtureColpkg() {
  const out = path.join(SCRATCH, "fixture.colpkg");
  runPy(`
import os, tempfile
from anki.collection import Collection
with tempfile.TemporaryDirectory() as td:
    col = Collection(os.path.join(td, "collection.anki2"))
    basic = col.models.by_name("Basic")
    for i in range(1200):
        n = col.new_note(basic)
        n["Front"] = f"Question {i}"
        n["Back"] = f"Answer {i}"
        did = col.decks.id(f"Fixture::Deck {i % 3}")
        col.add_note(n, did)
    col.decks.select(col.decks.id("Fixture"))
    for _ in range(20):
        card = col.sched.getCard()
        if not card:
            break
        card.start_timer()
        col.sched.answerCard(card, 3)
    # Anki hands out ids ahead of the clock when adding in bulk; the app's
    # uid() starts from Date.now(), so wait until the clock is past them.
    import time
    top = max(col.db.scalar("SELECT max(id) FROM notes"), col.db.scalar("SELECT max(id) FROM cards"))
    while time.time() * 1000 <= top + 50:
        time.sleep(0.05)
    time.sleep(1.1)  # and into a later second than any of them
    col.export_collection_package(${JSON.stringify(out)}, include_media=True, legacy=False)
`);
  return out;
}

// allowFixes: the file holds hand-made "Anki" edits (a card in a filtered
// deck that isn't one, reviews without Anki's card data), which Anki's check
// tidies; the checks that follow still run on what the app wrote.
function verifyWithRealAnki(colpkgPath, checksPy, directOpen = false, allowFixes = false) {
  const script = `
import os, tempfile, sqlite3, zipfile
from anki.collection import Collection, ImportAnkiPackageRequest, ImportAnkiPackageOptions

with tempfile.TemporaryDirectory() as td:
    dbpath = os.path.join(td, "collection.anki2")
    col = Collection(dbpath)
    col.import_anki_package(ImportAnkiPackageRequest(
        package_path=${JSON.stringify(colpkgPath)},
        options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
    ))
    msg, ok = col.fix_integrity()
    print("FIX_INTEGRITY (import):", ok, repr(msg))
    assert ok or ${allowFixes ? "True" : "False"}, f"Anki fix_integrity (import) failed: {msg}"
    ${checksPy}
    col.close()
`;
  console.log(runPy(script).trim());
  if (directOpen) {
    // Also test opening the raw decompressed SQLite DB directly in Anki (what .colpkg replace-collection does!)
    const z = fflate.unzipSync(new Uint8Array(fs.readFileSync(colpkgPath)));
    const raw = fzstd.decompress(z["collection.anki21b"]);
    const tmpDb = path.join(SCRATCH, "direct_open.anki2");
    fs.writeFileSync(tmpDb, raw);
    console.log(runPy(`
from anki.collection import Collection
col = Collection(${JSON.stringify(tmpDb)})
msg, ok = col.fix_integrity()
print("FIX_INTEGRITY (direct colpkg replace):", ok, repr(msg))
assert ok, f"Direct open fix_integrity failed: {msg}"
col.close()
`).trim());
    fs.unlinkSync(tmpDb);
  }
}

async function runTests() {
  console.log("=== TEST 1: Real v18 .colpkg open + review + new Socratic card + new preset + media ===");
  const srcColpkg = fs.readFileSync(process.env.OSR_TEST_COLPKG || makeFixtureColpkg());

  // Create fresh Socratic Review app col with example deck
  const col = new OSRCore.Col();
  col.d.settings = { syncDecks: [] };
  const fakeApp = {
    col,
    sync: null,
    changed() {},
    async mediaData(name) {
      if (name === "test-diagram.png") {
        // 1x1 transparent PNG
        return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
      }
      return null;
    },
  };
  fakeApp.sync = new OSRSync(fakeApp);

  // Initial sync: pull entire real Anki collection!
  const res1 = await OSRColpkg.syncFile(fakeApp, srcColpkg, {
    fileName: "backup.colpkg",
    sqliteWasm,
    zstdWasm,
  });
  console.log("Initial pull summary:", res1.summary);
  if (res1.summary.totalNotes < 1000) throw new Error("Expected >1000 notes pulled");

  // Now simulate user actions in Socratic Review:
  // 1) Study an existing card
  const firstCard = col.d.cards.find((c) => c.anki && c.queue >= 0);
  if (!firstCard) throw new Error("No studyable card");
  col.answer(firstCard, 3, 4200);

  // 2) Add a brand new Socratic Card (with an image!) in a brand new subdeck with a new preset!
  const newPreset = Object.assign(JSON.parse(JSON.stringify(OSRCore.DEFAULT_CONF)), {
    id: OSRCore.uid(),
    name: "Socratic Preset",
    newPerDay: 15,
    revPerDay: 150,
    retention: 0.92,
    dirtyLocal: 1,
  });
  col.d.dconf.push(newPreset);
  const newDid = col.deckId("Socratic Test::Biology", true);
  col.deck[newDid].conf = newPreset.id;
  col.deck[newDid].confDirty = 1;
  col.deck[newDid].desc = "Created in Socratic Review";
  col.deck[newDid].descDirty = 1;

  const newNote = col.addNote(
    "socratic",
    [
      "Why does ATP hydrolysis release free energy?",
      "Repulsion between negatively charged phosphate groups is relieved and products are resonance-stabilised.",
      'See diagram: <img src="test-diagram.png">',
    ],
    newDid,
    ["socratic", "bio"]
  );
  // Check that new note & card IDs are millisecond-scale (<= Date.now() + 100, < 1e14)!
  console.log("New note ID:", newNote.id, "New card ID:", col.cardsOf[newNote.id][0].id);
  if (newNote.id > 1e14) throw new Error("Note ID is still microsecond-scale!");

  // 3) Edit an existing note AND reorder fields on its note type in the same sync!
  const editNote = col.d.notes.find((n) => n.anki && col.d.models[n.mid] && col.d.models[n.mid].fields.length >= 2);
  const editModel = col.d.models[editNote.mid];
  // Swap field 0 and field 1 on the model!
  const origF0 = editNote.f[0], origF1 = editNote.f[1];
  editModel.fields = [editModel.fields[1], editModel.fields[0], ...editModel.fields.slice(2)];
  editModel.fieldOrds = [1, 0, ...editModel.fieldOrds.slice(2)];
  editModel.mdirty = 1;
  // Also edit the note's fields in the new order
  editNote.f = [origF1 + " [edited]", origF0, ...editNote.f.slice(2)];
  editNote.fdirty = 1;
  editNote.mod = OSRCore.nowS();

  // 4) Delete another existing note
  const delNote = col.d.notes.find((n) => n.anki && n.id !== editNote.id && n.id !== firstCard.nid);
  const delAnkiId = delNote.anki;
  col.deleteNote(delNote.id);

  // Sync back to .colpkg!
  const res2 = await OSRColpkg.syncFile(fakeApp, res1.bytes, {
    fileName: "backup.colpkg",
    sqliteWasm,
    zstdWasm,
  });
  console.log("Second sync summary:", res2.summary);
  if (res2.summary.notesNew !== 1) throw new Error("Expected notesNew === 1, got " + res2.summary.notesNew);
  if (res2.summary.notesEdit !== 1) throw new Error("Expected notesEdit === 1 (field reorder shouldn't block edit!), got " + res2.summary.notesEdit);
  if (res2.summary.reviews !== 1) throw new Error("Expected reviews === 1, got " + res2.summary.reviews);
  if (res2.summary.mediaAdded !== 1) throw new Error("Expected mediaAdded === 1, got " + res2.summary.mediaAdded);
  if (res2.summary.conflicts.length !== 0) throw new Error("Expected 0 conflicts, got " + JSON.stringify(res2.summary.conflicts));

  const outPath = path.join(SCRATCH, "test_out_v18.colpkg");
  fs.writeFileSync(outPath, res2.bytes);

  verifyWithRealAnki(outPath, `
    print("ANKI_NOTES:", col.note_count(), "ANKI_CARDS:", col.card_count())
    nids = col.find_notes("tag:socratic")
    print("FOUND_SOCRATIC_NOTES:", len(nids))
    assert len(nids) >= 1, "Socratic note missing!"
    # Verify deleted note is gone
    assert not col.db.scalar("SELECT id FROM notes WHERE id = ?", ${delAnkiId}), "Deleted note still present!"
    # Verify edited note kept its edit despite field reorder!
    edited = col.get_note(${editNote.anki})
    assert "[edited]" in edited.fields[0], f"Edit lost after field reorder: {edited.fields[0]!r}"
    # Verify revlog has our review
    rev_cnt = col.db.scalar("SELECT count(*) FROM revlog WHERE cid = ?", ${firstCard.anki})
    print("REVLOG_FOR_STUDIED_CARD:", rev_cnt)
    assert rev_cnt >= 1, "Review missing!"
    # Verify media file was imported
    assert col.media.have("test-diagram.png"), "Media test-diagram.png missing!"
    print("ALL V18 REAL-ANKI ASSERTIONS PASSED!")
  `, true);

  console.log("\n=== TEST 2: Legacy v11 .colpkg round-trip + real Anki checkdb ===");
  // Build a legacy v11 colpkg using OSRApkg!
  const legCol = new OSRCore.Col();
  const d1 = legCol.deckId("Legacy Deck", true);
  legCol.addNote("basic", ["Capital of France", "Paris"], d1);
  const built = await OSRApkg.build(legCol, { sched: true });
  const app2 = { col: new OSRCore.Col(), sync: null, changed() {}, mediaData: async () => null };
  app2.col.d.settings = { syncDecks: [] };
  app2.sync = new OSRSync(app2);
  const rLeg1 = await OSRColpkg.syncFile(app2, built.bytes, { fileName: "legacy.colpkg", sqliteWasm, zstdWasm });
  console.log("Legacy pull summary:", rLeg1.summary);
  const cLeg = app2.col.d.cards[0];
  app2.col.answer(cLeg, 3, 2500);
  app2.col.addNote("socratic", ["What is osmosis?", "Net movement of water across a partially permeable membrane."], cLeg.did);
  const rLeg2 = await OSRColpkg.syncFile(app2, rLeg1.bytes, { fileName: "legacy.colpkg", sqliteWasm, zstdWasm });
  console.log("Legacy push summary:", rLeg2.summary);
  const outLeg = path.join(SCRATCH, "test_out_v11.colpkg");
  fs.writeFileSync(outLeg, rLeg2.bytes);
  verifyWithRealAnki(outLeg, `
    print("V11_ANKI_NOTES:", col.note_count(), "V11_ANKI_CARDS:", col.card_count())
    assert col.note_count() == 2, f"Expected 2 notes, got {col.note_count()}"
    assert col.db.scalar("SELECT count(*) FROM revlog") == 1, "Expected 1 review"
    print("ALL V11 REAL-ANKI ASSERTIONS PASSED!")
  `);
  console.log("\nALL COLPKG TESTS PASSED");
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
