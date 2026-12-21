import fs from "fs";
import path from "path";
import vm from "vm";
import esbuild from "esbuild";
import { fileURLToPath, pathToFileURL } from "url";

// AnkiConnect sync against a mock AnkiConnect: only what Anki took is marked
// as sent; reviews, schedules, flags, deck moves, suspensions and deletions go
// through AnkiConnect's actions; the rest stays waiting.
//   OSR_APP_DIR  built app (default build/out/app: run build.mjs first)
//   run: NODE_PATH=node_modules node test_sync_adapters.mjs
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRATCH = path.join(HERE, "out", "test");
fs.mkdirSync(SCRATCH, { recursive: true });

const bundlePath = path.join(process.env.OSR_APP_DIR || path.join(HERE, "out", "app"), "js/app.bundle.js");
if (!fs.existsSync(bundlePath)) throw new Error("No " + bundlePath + ": run build.mjs first, or set OSR_APP_DIR");
const bundleSrc = fs.readFileSync(bundlePath, "utf8");
const syncEnds = [...bundleSrc.matchAll(/\.OSRSync=[\w$]+\}\)?\(window\);?/g)];
if (syncEnds.length !== 1) throw new Error("Couldn't find the end of OSRSync in app.bundle.js");
globalThis.window = globalThis;
globalThis.OSR_NO_AUTOSYNC = true;
globalThis.document = { documentElement: { dataset: {}, classList: { add() {}, remove() {} } }, addEventListener() {} };
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
vm.runInThisContext(bundleSrc.slice(0, syncEnds[0].index + syncEnds[0][0].length));
delete globalThis.OSRStore; // no saving in this test

const adaptersBundle = path.join(SCRATCH, "sync_adapters.test.mjs");
await esbuild.build({
  entryPoints: [path.join(HERE, "src/sync_adapters.js")],
  outfile: adaptersBundle, bundle: true, format: "esm", platform: "browser", target: ["es2020"], logLevel: "error",
});
const { OSRAnkiConnect, OSRAnkiMCP, unsentNote, fitFields, quotaError, ankiOfflineError, ankiConnectToday, ankiConnectDue } = await import(pathToFileURL(adaptersBundle).href);

// ---- a small AnkiConnect ----
function mockAnki() {
  const A = { decks: { Default: 1 }, notes: {}, cards: {}, revlog: {}, calls: [], fail: {}, nextId: 1600000000000 };
  const card = (id) => A.cards[id];
  const handlers = {
    version: () => 6,
    deckNamesAndIds: () => ({ ...A.decks }),
    createDeck: ({ deck }) => (A.decks[deck] = A.decks[deck] || ++A.nextId),
    setDeckConfigId: () => true,
    modelNames: () => ["Basic"],
    createModel: () => ({}),
    storeMediaFile: ({ filename }) => filename,
    addNote: ({ note }) => {
      const nid = ++A.nextId, cid = ++A.nextId;
      A.notes[nid] = { noteId: nid, mod: 1, fields: note.fields };
      A.cards[cid] = { cardId: cid, note: nid, ord: 0, deckName: note.deckName, type: 0, queue: 0, due: 1, interval: 0, reps: 0, lapses: 0, flags: 0, mod: 1 };
      return nid;
    },
    findCards: ({ query }) => Object.values(A.cards).filter((c) => "nid:" + c.note === query).map((c) => c.cardId),
    cardsInfo: ({ cards }) => cards.map((id) => (card(id) ? { ...card(id) } : {})),
    notesInfo: ({ notes }) => notes.map((id) => A.notes[id] || {}),
    updateNoteFields: () => null,
    updateNoteTags: () => null,
    getReviewsOfCards: ({ cards }) => Object.fromEntries(cards.map((id) => [String(id), (A.revlog[id] || []).map((r) => ({ id: r[0] }))])),
    insertReviews: ({ reviews }) => {
      for (const r of reviews) if (Object.values(A.revlog).some((l) => l.some((x) => x[0] === r[0]))) throw new Error("review id " + r[0] + " exists");
      for (const r of reviews) (A.revlog[r[1]] = A.revlog[r[1]] || []).push(r);
      return null;
    },
    forgetCards: ({ cards }) => { cards.forEach((id) => Object.assign(card(id), { type: 0, queue: 0, interval: 0 })); return null; },
    setDueDate: ({ cards, days }) => { cards.forEach((id) => Object.assign(card(id), { type: 2, queue: 2, due: 1000 + Number(days) })); return true; },
    setSpecificValueOfCard: ({ card: id, keys, newValues, warning_check }) => {
      if (keys.some((k) => ["ivl", "reps", "lapses"].includes(k)) && !warning_check) return false;
      keys.forEach((k, i) => { card(id)[k === "ivl" ? "interval" : k] = newValues[i]; });
      return [true];
    },
    changeDeck: ({ cards, deck }) => { handlers.createDeck({ deck }); cards.forEach((id) => { card(id).deckName = deck; }); return null; },
    suspend: ({ cards }) => { cards.forEach((id) => { card(id).queue = -1; }); return true; },
    unsuspend: ({ cards }) => { cards.forEach((id) => { card(id).queue = card(id).type; }); return true; },
    deleteNotes: ({ notes }) => { notes.forEach((n) => { delete A.notes[n]; }); return null; },
    deleteDecks: ({ decks, cardsToo }) => { if (!cardsToo) throw new Error("cardsToo"); decks.forEach((d) => { delete A.decks[d]; }); return null; },
    sync: () => null,
  };
  globalThis.fetch = async (url, init) => {
    const { action, params } = JSON.parse(init.body);
    A.calls.push({ action, params });
    let result = null, error = null;
    try {
      if (A.fail[action]) throw new Error(A.fail[action]);
      if (!handlers[action]) throw new Error("unsupported action");
      result = handlers[action](params || {});
    } catch (e) { error = e.message; }
    return { ok: true, status: 200, json: async () => ({ result, error }) };
  };
  return A;
}

let passed = 0;
const check = (ok, msg) => { if (!ok) throw new Error(msg); passed++; console.log("ok -", msg); };

// A collection as if pulled from Anki: two decks, eight notes with one card each.
function setup(A) {
  const col = new OSRCore.Col();
  col.d.settings = { syncDecks: [] };
  const app = { col, changed() {}, mediaData: async () => null };
  app.sync = new OSRSync(app);
  const dA = col.deckId("Deck A", true), dB = col.deckId("Deck B", true), dC = col.deckId("Deck C", true);
  [dA, dB, dC].forEach((id) => {
    const dk = col.deck[id]; dk.anki = ++A.nextId; A.decks[dk.name] = dk.anki; delete dk.dirty;
  });
  const cards = [];
  for (let i = 0; i < 8; i++) {
    const n = col.addNote("basic", ["Q" + i, "A" + i], dA);
    n.anki = ++A.nextId; delete n.dirty; delete n.fdirty;
    const c = col.cardsOf[n.id][0];
    c.anki = ++A.nextId; delete c.dirty;
    A.notes[n.anki] = { noteId: n.anki, mod: 1 };
    A.cards[c.anki] = { cardId: c.anki, note: n.anki, ord: 0, deckName: "Deck A", type: 0, queue: 0, due: i, interval: 0, reps: 0, lapses: 0, flags: 0, mod: 1 };
    cards.push(c);
  }
  col.d.sync.last = 0; col.d.sync.deletedNotes = []; col.d.sync.deletedDecks = [];
  col.reindex();
  return { col, app, cards, dA, dB, dC };
}
const localRevs = (col, c) => col.d.revlog.filter((r) => r.cid === c.id && r.local).length;

async function main() {
  console.log("=== AnkiConnect: what can be sent is sent; the rest stays waiting ===");
  {
    const A = mockAnki();
    const { col, app, cards, dB, dC } = setup(A);
    const [rev, learn, flag, move, sus, del] = cards;
    col.answer(rev, 4, 3000);  // new -> review (Easy)
    col.answer(learn, 3, 3000); // new -> learning: its steps can't be sent
    flag.flags = 3; flag.dirty = 1;
    move.did = dB; move.dirty = 1;
    sus.queue = -1; sus.dirty = 1;
    const delAnki = col.note[del.nid].anki;
    col.deleteNote(del.nid);
    const renamed = col.deck[dC]; renamed.name = "Deck C renamed"; renamed.dirty = 1;
    col.reindex();
    const newNote = col.addNote("basic", ["New Q", "New A"], col.deckByName["deck a"].id);
    const before = app.sync.countPending();

    const sum = await OSRAnkiConnect.pushAndSync(app, { url: "http://localhost:8765", ankiweb: false });
    const callsOf = (a) => A.calls.filter((c) => c.action === a);

    check(sum.reviews === 2, "both cards' reviews go in with insertReviews (" + sum.reviews + ")");
    check(localRevs(col, rev) === 0 && localRevs(col, learn) === 0, "sent reviews are no longer waiting");
    const ar = A.cards[rev.anki];
    check(ar.type === 2 && ar.interval === rev.ivl && ar.reps === rev.reps, "a review card's schedule goes with setDueDate + setSpecificValueOfCard (ivl " + ar.interval + ")");
    check(!rev.dirty, "the review card is clean");
    check(learn.dirty && learn.manual, "a learning card stays waiting, with its whole state for next time");
    check(A.cards[flag.anki].flags === 3 && !flag.dirty, "flags go with setSpecificValueOfCard");
    check(A.cards[move.anki].deckName === "Deck B" && !move.dirty, "a deck move goes with changeDeck");
    check(A.cards[sus.anki].queue === -1 && !sus.dirty, "a suspension goes with suspend");
    check(callsOf("deleteNotes").length === 1 && !A.notes[delAnki] && col.d.sync.deletedNotes.length === 0, "a deleted note is deleted in Anki and no longer waiting");
    check(newNote.anki && col.cardsOf[newNote.id][0].anki, "a new note is added with its card mapped");
    check(renamed.dirty && A.decks["Deck C"] && !A.decks["Deck C renamed"], "a deck rename can't go through AnkiConnect: it stays waiting, no new deck is made");
    check(sum.unsent === 2, "unsent: the learning card and the rename (" + sum.unsent + ")");
    check(app.sync.countPending() === 2, "two changes still pending (was " + before + ")");
    check(/2 changes couldn.t be sent via AnkiConnect/.test(unsentNote(sum.unsent, "AnkiConnect")), "the report says what wasn't sent");

    // the next sync sends nothing twice
    const n0 = A.calls.length;
    const sum2 = await OSRAnkiConnect.pushAndSync(app, { url: "http://localhost:8765", ankiweb: false });
    const again = A.calls.slice(n0).map((c) => c.action);
    check(sum2.reviews === 0 && !again.includes("insertReviews") && !again.includes("addNote") && !again.includes("deleteNotes"), "a second sync sends nothing twice");
    check(sum2.unsent === 2, "and the two unsendable changes are still waiting");
  }

  console.log("\n=== AnkiConnect without insertReviews: reviews stay waiting ===");
  {
    const A = mockAnki();
    A.fail.insertReviews = "unsupported action";
    const { col, app, cards } = setup(A);
    const [rev, flag] = cards;
    col.answer(rev, 4, 3000);
    flag.flags = 1; flag.dirty = 1;
    const sum = await OSRAnkiConnect.pushAndSync(app, { url: "http://localhost:8765", ankiweb: false });
    check(localRevs(col, rev) === 1 && rev.dirty, "the reviewed card and its review stay waiting");
    check(A.cards[rev.anki].type === 0, "its schedule isn't sent without its review");
    check(!flag.dirty && A.cards[flag.anki].flags === 1, "other cards still go");
    check(sum.unsent === 1, "one change unsent (" + sum.unsent + ")");
  }

  console.log("\n=== AnkiConnect: Anki reviewed the card after the last pull (a conflict, as the add-on) ===");
  {
    const A = mockAnki();
    const { col, app, cards } = setup(A);
    const [c] = cards;
    col.d.sync.last = Math.floor(Date.now() / 1000) - 3600;
    col.answer(c, 4, 3000);
    const later = Date.now() + 5000;
    A.revlog[c.anki] = [[later, c.anki, -1, 3, 30, 0, 2500, 4000, 1]];
    Object.assign(A.cards[c.anki], { type: 2, queue: 2, interval: 30, mod: Math.floor(later / 1000) });
    const sum = await OSRAnkiConnect.pushAndSync(app, { url: "http://localhost:8765", ankiweb: false });
    check(sum.conflicts.some((x) => x.card === c.anki), "a conflict is reported");
    check(A.cards[c.anki].interval === 30 && A.revlog[c.anki].length === 2, "Anki's schedule is kept; both reviews are in Anki");
    check(!c.dirty && localRevs(col, c) === 0, "the card is settled here");
  }

  console.log("\n=== The app's own sync: applyPush clears only what a batch carried ===");
  {
    const A = mockAnki();
    const { col, app, cards } = setup(A);
    const [c1, c2] = cards;
    col.answer(c1, 4, 3000);
    col.answer(c2, 4, 3000);
    col.d.sync.deletedNotes = [111, 222];
    const ch = app.sync.changes();
    const one = ch.cards.filter((x) => x.id === c1.id);
    // a review made while the batch was on its way
    col.answer(c1, 3, 2000);
    app.sync.applyPush({ notesNew: [], notesEdit: [], cards: one, notesDelete: [111] }, { notes: {}, decks: {} });
    check(localRevs(col, c1) === 1, "a review made after the batch was built stays waiting");
    check(localRevs(col, c2) === 1 && c2.dirty, "a card not in the batch stays waiting");
    check(col.d.sync.deletedNotes.length === 1 && col.d.sync.deletedNotes[0] === 222, "only the deletions sent are cleared");
  }

  console.log("=== AnkiMCP: only the fields Anki's note type has are sent ===");
  {
    const col = new OSRCore.Col();
    col.d.settings = { syncDecks: [] };
    const app = { col, changed() {}, mediaData: async () => null };
    app.sync = new OSRSync(app);
    const did = col.deckId("Bio", true);
    const ANKI_FIELDS = ["Front", "Answer", "Elaboration", "Visual", "Mnemonic", "Hook", "Source"];
    const added = [];
    let nextNid = 9000;
    const mcp = {
      async callTool(server, tool, args) {
        if (tool === "model_field_names") return { content: [{ type: "text", text: JSON.stringify({ model_name: args.model_name, field_names: ANKI_FIELDS }) }] };
        if (tool === "add_note") {
          if (!args.deck_name || !args.model_name || "deck" in args) return { isError: true, content: [{ type: "text", text: "validation error: deck_name Field required" }] };
          const bad = Object.keys(args.fields).filter((k) => !ANKI_FIELDS.includes(k));
          if (bad.length) return { isError: true, content: [{ type: "text", text: "Unknown fields for this model: " + bad.join(", ") }] };
          added.push(args.fields);
          return { content: [{ type: "text", text: JSON.stringify({ note_id: ++nextNid }) }] };
        }
        return { content: [{ type: "text", text: "{}" }] };
      },
    };
    const plain = col.addNote("socratic", ["Why?", "Because", "", "", "", "", "", "", "", ""], did);
    const steps = col.addNote("socratic", ["How?", "Like so", "", "", "", "", "", "", "", "1. a<br>2. b"], did);
    const sum = await OSRAnkiMCP.pushAndSync(app, mcp, "AnkiMCP", {});
    check(added.length === 1 && Object.keys(added[0]).join() === ANKI_FIELDS.join(), "a note with Spec/Command/Steps empty goes with Anki's 7 fields only");
    check(plain.anki === 9001, "and gets its Anki id");
    check(!steps.anki, "a note with text in a field Anki lacks is not sent (nothing lost)");
    check(/no Steps field/.test(sum.fieldsNote || ""), "the report names the missing field (" + sum.fieldsNote + ")");
    check(sum.unsent >= 1, "it counts as unsent");
    check(added.length === 1, "add_note went with deck_name/model_name");
    // update_note_fields: AnkiMCP 0.42 wants "id"; an older one "note_id"
    const seen = [];
    const mk = (want) => ({ async callTool(sv, tool, args) {
      seen.push(Object.keys(args).join());
      if (!(want in args)) return { isError: true, content: [{ type: "text", text: "1 validation error: " + want + " Field required" }] };
      return { content: [{ type: "text", text: "{}" }] };
    } });
    await OSRAnkiMCP.callFirst(mk("id"), "AnkiMCP", "update_note_fields", [{ id: 1, fields: {} }, { note_id: 1, fields: {} }]);
    check(seen.join("|") === "id,fields", "AnkiMCP 0.42: update_note_fields goes with id first time");
    seen.length = 0;
    await OSRAnkiMCP.callFirst(mk("note_id"), "AnkiMCP", "update_note_fields", [{ id: 1, fields: {} }, { note_id: 1, fields: {} }]);
    check(seen.join("|") === "id,fields|note_id,fields", "an older AnkiMCP gets note_id after its argument error");
    let threw = false;
    try { await OSRAnkiMCP.callFirst({ async callTool() { return { isError: true, content: [{ type: "text", text: "Unknown fields for this model: X" }] }; } }, "s", "add_note", [{ a: 1 }, { b: 1 }]); } catch { threw = true; }
    check(threw, "a real Anki error isn't retried with other argument names");
    // duplicates and the example deck
    {
      const col2 = new OSRCore.Col();
      col2.d.settings = { syncDecks: [] };
      const app2 = { col: col2, changed() {}, mediaData: async () => null };
      app2.sync = new OSRSync(app2);
      const d2 = col2.deckId("Bio", true);
      const ex = col2.deckId("Cell biology (example)", true); col2.deck[ex].example = true;
      const exNote = col2.addNote("basic", ["Example Q", "A"], ex); exNote.example = 1;
      const dup = col2.addNote("basic", ["Already there", "A"], d2);
      const dup2 = col2.addNote("basic", ["Twice there", "A"], d2);
      const fresh = col2.addNote("basic", ["Fresh", "A"], d2);
      const sent = [], queries = [];
      const mcp2 = { async callTool(sv, tool, args) {
        const txt = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
        if (tool === "model_field_names") return txt({ field_names: ["Front", "Back"] });
        if (tool === "add_note") {
          sent.push(args.fields.Front);
          if (/there/.test(args.fields.Front)) return { isError: true, content: [{ type: "text", text: "Failed to create note - it may be a duplicate" }] };
          return txt({ note_id: 5000 + sent.length });
        }
        if (tool === "find_notes") { queries.push(args.query); return txt({ note_ids: /Already/.test(args.query) ? [777] : [1, 2] }); }
        return txt({});
      } };
      const s2 = await OSRAnkiMCP.pushAndSync(app2, mcp2, "AnkiMCP", {});
      check(!sent.includes("Example Q") && !exNote.anki, "the example deck's notes are never sent to Anki");
      check(dup.anki === 777, "a duplicate Anki already has is linked to it, not added twice");
      check(queries[0] === '"deck:Bio" "Front:*Already there*"', "the search names the deck and first field (" + queries[0] + ")");
      check(!dup2.anki && fresh.anki, "an unmatched duplicate is left out and the sync carries on");
      check(/1 note is already in Anki/.test(s2.fieldsNote || ""), "the report says so (" + s2.fieldsNote + ")");
    }
    // Diagram cards: a new picture goes to Anki's media folder once, before its note
    {
      const colM = new OSRCore.Col(); colM.d.settings = { syncDecks: [] };
      const appM = { col: colM, changed() {}, mediaData: async (n) => (n === "paste-abc.jpg" ? "QUJD" : null) };
      appM.sync = new OSRSync(appM);
      const dM = colM.deckId("Bio", true);
      colM.d.sync.mediaPending = ["paste-abc.jpg"];
      colM.addNote("io", ["{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1:oi=1:label=Nucleus}}", '<img src="paste-abc.jpg">', "Animal cell", "", ""], dM);
      const order = [];
      const mcpM = { async callTool(sv, tool, args) {
        order.push(tool + (tool === "store_media_file" ? ":" + args.filename + ":" + args.data : ""));
        const txt = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
        if (tool === "model_field_names") return txt({ field_names: ["Occlusion", "Image", "Header", "Back Extra", "Comments"] });
        if (tool === "add_note") return txt({ note_id: 4242 });
        return txt({});
      } };
      const sM = await OSRAnkiMCP.pushAndSync(appM, mcpM, "AnkiMCP", { ankiweb: false, pull: false });
      const stores = order.filter((t) => t.startsWith("store_media_file"));
      check(stores.length === 1 && stores[0] === "store_media_file:paste-abc.jpg:QUJD", "the picture is stored once with its data (" + stores.join() + ")");
      check(order.indexOf(stores[0]) < order.indexOf("add_note"), "before the note that shows it");
      check(!(colM.d.sync.mediaPending || []).length, "and is no longer waiting");
      check(order.includes("add_note"), "and the diagram note itself is added");
      order.length = 0;
      await OSRAnkiMCP.pushAndSync(appM, mcpM, "AnkiMCP", { ankiweb: false, pull: false });
      check(!order.some((t) => t.startsWith("store_media_file")), "a second sync sends no picture again");
      // an AnkiMCP without store_media_file: the picture waits, the note still goes
      const colN = new OSRCore.Col(); colN.d.settings = { syncDecks: [] };
      const appN = { col: colN, changed() {}, mediaData: async () => "QUJD" }; appN.sync = new OSRSync(appN);
      colN.d.sync.mediaPending = ["paste-x.jpg"];
      const mcpN = { async callTool(sv, tool) {
        if (tool === "store_media_file") return { isError: true, content: [{ type: "text", text: "Unknown tool: store_media_file" }] };
        return { content: [{ type: "text", text: "{}" }] };
      } };
      colN.addNote("basic", ['<img src="paste-x.jpg">', "A"], colN.deckId("Bio", true));
      let storeCalls = 0;
      const mcpN2 = { async callTool(sv, tool, a) { if (tool === "store_media_file") storeCalls++; return mcpN.callTool(sv, tool, a); } };
      const sN = await OSRAnkiMCP.pushAndSync(appN, mcpN2, "AnkiMCP", { ankiweb: false, pull: false });
      check(colN.d.sync.mediaPending.length === 1 && sN.unsent >= 1, "without the tool the picture keeps waiting and counts as unsent");
      await OSRAnkiMCP.pushAndSync(appN, mcpN2, "AnkiMCP", { ankiweb: false, pull: false });
      check(storeCalls === 1, "and the tool isn't asked for again (" + storeCalls + " calls)");
      // a backlog: only pictures a note shows, and at most 15 a sync
      const colB = new OSRCore.Col(); colB.d.settings = { syncDecks: [] };
      const appB = { col: colB, changed() {}, mediaData: async () => "QUJD" }; appB.sync = new OSRSync(appB);
      const dB = colB.deckId("Bio", true);
      colB.d.sync.mediaPending = [];
      for (let i = 0; i < 40; i++) { colB.d.sync.mediaPending.push("p" + i + ".jpg"); if (i < 20) colB.addNote("basic", ['<img src="p' + i + '.jpg">', "A"], dB); }
      let nB = 0;
      const mcpB = { async callTool(sv, tool) { if (tool === "store_media_file") nB++; return { content: [{ type: "text", text: tool === "add_note" ? JSON.stringify({ note_id: 7000 + Math.floor(Math.random() * 1e6) }) : "{}" }] }; } };
      await OSRAnkiMCP.pushAndSync(appB, mcpB, "AnkiMCP", { ankiweb: false, pull: false });
      check(nB === 15, "a backlog goes 15 pictures a sync (" + nB + ")");
      await OSRAnkiMCP.pushAndSync(appB, mcpB, "AnkiMCP", { ankiweb: false, pull: false });
      check(nB === 20, "then the rest that notes show; pictures no note shows are never sent (" + nB + ")");
    }
    // AnkiWeb: a sync tool that never answers doesn't hang the app
    {
      const col3 = new OSRCore.Col(); col3.d.settings = {};
      const app3 = { col: col3, changed() {}, mediaData: async () => null }; app3.sync = new OSRSync(app3);
      const hang = { async callTool(sv, tool) { if (tool === "sync") return new Promise(() => {}); return { content: [{ type: "text", text: "{}" }] }; } };
      const t0 = Date.now();
      const s3 = await OSRAnkiMCP.pushAndSync(app3, hang, "AnkiMCP", { ankiweb: true, ankiwebTimeoutMs: 300 });
      check(Date.now() - t0 < 2000 && /still syncing with AnkiWeb/.test(s3.ankiweb), "a hung AnkiWeb sync times out with a message (" + s3.ankiweb + ")");
      let asked = false;
      const spy = { async callTool(sv, tool) { if (tool === "sync") asked = true; return { content: [{ type: "text", text: "{}" }] }; } };
      await OSRAnkiMCP.pushAndSync(app3, spy, "AnkiMCP", { ankiweb: false });
      check(!asked, "with AnkiWeb off, AnkiMCP's sync tool isn't called");
    }
    // Pull: Anki's decks, notes and cards come into the app
    {
      const col4 = new OSRCore.Col(); col4.d.settings = {};
      const app4 = { col: col4, changed() {}, mediaData: async () => null }; app4.sync = new OSRSync(app4);
      const txt = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
      const notes = {
        101: { noteId: 101, modelName: "Basic", tags: ["t"], fields: { Front: { value: "Q1", order: 0 }, Back: { value: "A1", order: 1 } }, cards: [1001], mod: 5 },
        102: { noteId: 102, modelName: "Basic", tags: [], fields: { Front: { value: "Q2", order: 0 }, Back: { value: "A2", order: 1 } }, cards: [1002], mod: 5 },
        103: { noteId: 103, modelName: "Cloze", tags: [], fields: { Text: { value: "{{c1::a}} {{c3::b}}", order: 0 }, Extra: { value: "", order: 1 } }, cards: [1003, 1004], mod: 5 },
      };
      const calls4 = [];
      const mcp4 = { async callTool(sv, tool, a) {
        calls4.push(tool);
        if (tool === "list_decks") return txt({ decks: [{ deck_id: 11, name: "Med", is_filtered: false }, { deck_id: 12, name: "Med::Pharm", is_filtered: false }, { deck_id: 13, name: "Filt", is_filtered: true }] });
        if (tool === "find_notes") return txt({ noteIds: a.query === '"deck:Med"' ? [101, 102, 103] : [], hasMore: false });
        if (tool === "notes_info") return txt({ notes: a.notes.map((id) => notes[id]) });
        if (tool === "model_field_names") return txt({ field_names: a.model_name === "Cloze" ? ["Text", "Extra"] : ["Front", "Back"] });
        if (tool === "model_templates") return txt({ templates: a.model_name === "Cloze" ? { Cloze: { Front: "{{cloze:Text}}", Back: "{{cloze:Text}}" } } : { "Card 1": { Front: "{{Front}}", Back: "{{Back}}" } } });
        if (tool === "model_styling") return txt({ css: ".card{}" });
        if (tool === "cards_stats") return txt({ cards: a.deck === "Med"
          ? [{ cid: 1001, type: 2, queue: 2, ivl: 10, dueToday: true }, { cid: 1002, type: 2, queue: 2, ivl: 20, dueToday: false }, { cid: 1003, type: 0, queue: 0, ivl: 0 }, { cid: 1004, type: 0, queue: 0, ivl: 0 }]
          : [{ cid: 1002, type: 2, queue: 2, ivl: 20, dueToday: false }], hasMore: false });
        return txt({});
      } };
      const s4 = await OSRAnkiMCP.pushAndSync(app4, mcp4, "AnkiMCP", { ankiweb: false });
      const t = OSRCore.today();
      const c1 = col4.card[1001], c2 = col4.card[1002];
      check(s4.pulledNotes === 3 && col4.note[101] && col4.note[101].f[0] === "Q1", "Anki's notes come in (" + s4.pulledNotes + ")");
      check(c1 && c1.due === t && c1.queue === 2, "a card Anki has due today is due today here");
      check(c2 && c2.due > t && c2.did === col4.deckByName["med::pharm"].id, "a card in a subdeck lands in that subdeck, not due today");
      check(col4.card[1003].ord === 0 && col4.card[1004].ord === 2, "cloze cards follow their cloze numbers (c1, c3)");
      check(!col4.deckByName["filt"], "filtered decks aren't brought in");
      check(col4.d.models["amcp_Cloze"] && col4.d.models["amcp_Cloze"].cloze, "note types come with their templates");
      check(col4.d.sync.last > 0, "a pull moves 'last'");
      check(calls4.filter((x) => x === "model_templates").length === 2, "each note type's templates are read once (" + calls4.filter((x) => x === "model_templates").length + ")");
      const s5 = await OSRAnkiMCP.pushAndSync(app4, mcp4, "AnkiMCP", { ankiweb: false });
      check(s5.pulledNotes === 0 && col4.d.notes.length === 3 && col4.d.cards.length === 4, "a second pull adds nothing twice");
    }
    // Real AnkiMCP 0.42 shapes: find_notes pages with hasMore/offset; list_decks counts let empty decks be skipped
    {
      const col6 = new OSRCore.Col(); col6.d.settings = {};
      const app6 = { col: col6, changed() {}, mediaData: async () => null }; app6.sync = new OSRSync(app6);
      const txt = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
      const all = Array.from({ length: 1203 }, (_, i) => 5000 + i);
      const statAsked = [];
      const mcp6 = { async callTool(sv, tool, a) {
        if (tool === "list_decks") return txt({ decks: [
          { deck_id: 1, name: "A", is_filtered: false, stats: { total_in_deck: 1203 } },
          { deck_id: 2, name: "A::B", is_filtered: false, stats: { total_in_deck: 1203 } },
          { deck_id: 3, name: "A::Empty", is_filtered: false, stats: { total_in_deck: 0 } },
          { deck_id: 4, name: "Z", is_filtered: false, stats: { total_in_deck: 0 } }], total: 4 });
        if (tool === "find_notes") {
          const ids = a.query === '"deck:A"' ? all.slice(a.offset, a.offset + a.limit) : [];
          return txt({ noteIds: ids, total: a.query === '"deck:A"' ? all.length : 0, hasMore: a.query === '"deck:A"' && a.offset + a.limit < all.length, offset: a.offset });
        }
        if (tool === "notes_info") return txt({ notes: a.notes.map((id) => ({ noteId: id, modelName: "Basic", tags: [], fields: { Front: { value: "Q" + id, order: 0 }, Back: { value: "A", order: 1 } }, cards: [id * 10], mod: 1 })), count: a.notes.length });
        if (tool === "model_field_names") return txt({ field_names: ["Front", "Back"], fields: [{ name: "Front" }, { name: "Back" }] });
        if (tool === "cards_stats") { statAsked.push(a.deck); return txt({ cards: all.slice(a.offset, a.offset + a.limit).map((id) => ({ cid: id * 10, nid: id, type: 0, queue: 0, ivl: 0 })), total: all.length, hasMore: a.offset + a.limit < all.length }); }
        return txt({});
      } };
      const s6 = await OSRAnkiMCP.pushAndSync(app6, mcp6, "AnkiMCP", { ankiweb: false });
      check(s6.pulledNotes === 1203 && col6.d.cards.length === 1203, "find_notes is paged through (1203 notes over 3 pages)");
      check(statAsked.join() === "A::B,A::B", "cards_stats is asked only for decks with cards of their own (" + statAsked.join() + ")");
      check(col6.card[50000].did === col6.deckByName["a::b"].id, "cards land in their subdeck");
    }
    // Quota, budget, resuming and later pulls
    {
      const txt = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
      const mk = () => { const col = new OSRCore.Col(); col.d.settings = {}; const app = { col, changed() {}, mediaData: async () => null }; app.sync = new OSRSync(app); return { col, app }; };
      check(quotaError(new Error("Free-tier monthly quota for authenticated MCP calls is exhausted")).code === "quota", "AnkiMCP's quota message is recognised");
      const q = mk();
      q.col.addNote("basic", ["Q", "A"], q.col.deckId("D", true));
      let err = null;
      try { await OSRAnkiMCP.pushAndSync(q.app, { async callTool() { return { isError: true, content: [{ type: "text", text: "Free-tier monthly quota for authenticated MCP calls is exhausted" }] }; } }, "AnkiMCP", { ankiweb: false }); } catch (e) { err = e; }
      check(err && err.code === "quota" && /quota of calls is used up/.test(err.message), "a quota error stops the sync with a plain message");
      check(q.app.sync.changes().notesNew.length === 1, "and the note is still waiting to be sent (" + q.app.sync.changes().notesNew.length + ")");

      // a 3-deck collection pulled with a budget that fits about one deck per sync
      const m = mk();
      const calls = [];
      const decks = ["A", "B", "C"];
      const mcp = { async callTool(sv, tool, a) {
        calls.push(tool + (a && a.query ? ":" + a.query : ""));
        if (tool === "list_decks") return txt({ decks: decks.map((n, i) => ({ deck_id: i + 1, name: n, is_filtered: false, stats: { total_in_deck: 1 } })) });
        if (tool === "find_notes") {
          if (/edited:/.test(a.query)) return txt({ noteIds: [3], hasMore: false });
          const i = decks.findIndex((n) => a.query === '"deck:' + n + '"');
          return txt({ noteIds: i >= 0 ? [i + 1] : [], hasMore: false });
        }
        if (tool === "notes_info") return txt({ notes: a.notes.map((id) => ({ noteId: id, modelName: "Basic", tags: [], fields: { Front: { value: "Q" + id, order: 0 }, Back: { value: id === 3 ? "edited" : "A", order: 1 } }, cards: [id * 10], mod: 1 })) });
        if (tool === "model_field_names") return txt({ field_names: ["Front", "Back"] });
        if (tool === "cards_stats") return txt({ cards: [{ cid: decks.indexOf(a.deck) * 10 + 10, type: 0, queue: 0, ivl: 0 }], hasMore: false });
        if (tool === "present_card") return txt({ card: { card_id: a.card_id, deck_name: "C", interval: 7, reviews: 3, lapses: 0 } });
        return txt({});
      } };
      const r1 = await OSRAnkiMCP.pushAndSync(m.app, mcp, "AnkiMCP", { ankiweb: false, budget: 10 });
      check(r1.calls <= 10 && /Sync again to carry on/.test(r1.pullNote || ""), "a pull that needs more calls stops at the budget and says so (" + r1.calls + " calls)");
      const got1 = m.col.d.notes.length;
      check(got1 >= 1 && got1 < 3, "what came in is kept (" + got1 + " of 3)");
      await OSRAnkiMCP.pushAndSync(m.app, mcp, "AnkiMCP", { ankiweb: false, budget: 10 });
      await OSRAnkiMCP.pushAndSync(m.app, mcp, "AnkiMCP", { ankiweb: false, budget: 10 });
      check(m.col.d.notes.length === 3 && m.col.d.sync.mcpFullAt > 0, "later syncs carry on until all 3 decks are in");
      calls.length = 0;
      const r4 = await OSRAnkiMCP.pushAndSync(m.app, mcp, "AnkiMCP", { ankiweb: false });
      check(calls[0].indexOf("find_notes:") === 0 && /edited:\d+ OR rated:\d+/.test(calls[0]) && !calls.some((c) => c.indexOf("list_decks") === 0), "after that, a sync asks only for what changed (" + calls.join(", ") + ")");
      check(m.col.note[3].f[1] === "edited" && m.col.card[30].ivl === 7 && m.col.card[30].type === 2, "changed notes and their cards' schedules come in (" + r4.calls + " calls)");
    }
    // Anki not linked to AnkiMCP (the add-on's tunnel is down)
    {
      const offline = "AnkiMCP: Your Anki addon/CLI is not connected. Start it, then refresh the tools list in your MCP client.";
      check(ankiOfflineError(new Error(offline)).code === "anki-offline", "AnkiMCP's \"addon not connected\" reply is recognised");
      check(!ankiOfflineError(new Error("Deck not found")), "other errors aren't taken for it");
      let n = 0;
      const thrower = { async callTool() { n++; throw new Error(offline); } };
      let err = null;
      try { await OSRAnkiMCP.detect(thrower, null); } catch (e) { err = e; }
      check(err && err.code === "anki-offline" && n === 1, "finding AnkiMCP stops at the first \"not connected\" instead of trying every server name (" + n + " calls)");
      n = 0;
      const replier = { async callTool() { n++; return { error: offline, needsLogin: false }; } };
      err = null;
      try { await OSRAnkiMCP.detect(replier, null); } catch (e) { err = e; }
      check(err && err.code === "anki-offline" && /Tools \u203a AnkiMCP Server Settings/.test(err.message) && n === 1, "the same when the bridge answers with an error body, and the message says how to reconnect");
      n = 0; err = null;
      try { await OSRAnkiMCP.detect({ async callTool() { n++; throw new Error("AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again."); } }, null); } catch (e) { err = e; }
      check(err && err.code === "signin" && /Connect AnkiMCP/.test(err.message) && n === 1, "an expired bridge sign-in stops at once and says to reconnect");
      const col = new OSRCore.Col(); col.d.settings = {};
      const app = { col, changed() {}, mediaData: async () => null }; app.sync = new OSRSync(app);
      col.addNote("basic", ["Q", "A"], col.deckId("D", true));
      n = 0; err = null;
      try { await OSRAnkiMCP.pushAndSync(app, thrower, "AnkiMCP", { ankiweb: false }); } catch (e) { err = e; }
      check(err && err.code === "anki-offline" && n === 1 && app.sync.changes().notesNew.length === 1, "a sync stops on it after one call and keeps the note waiting (" + n + " calls)");
    }
    const f = fitFields({ A: "x", B: "<br>&nbsp;" }, ["A"]);
    check(Object.keys(f.fields).join() === "A" && f.missing.length === 0, "a field Anki lacks that holds only markup counts as empty");
  }

  {
    // AnkiConnect due dates: Anki's day numbers become the app's, found from a card due a known
    // number of days away; with no such card, a known card keeps its date unless Anki changed it.
    const ankiDays = { 501: 1200, 502: 1203 }; // Anki's today is 1200
    const invoke = async (action, p) => {
      if (action === "findCards") return p.query === "prop:due=3" ? [502] : [];
      if (action === "cardsInfo") return p.cards.map((id) => ({ cardId: id, due: ankiDays[id] }));
      return null;
    };
    const ankiToday = await ankiConnectToday(invoke);
    check(ankiToday === 1200, "Anki's today is found from a card due in 3 days (" + ankiToday + ")");
    const today = 20500;
    check(ankiConnectDue({ type: 2, queue: 2, due: 1210, interval: 30 }, today, ankiToday, null) === today + 10, "a review card due in 10 days in Anki is due in 10 days here, not after its whole interval");
    check(ankiConnectDue({ type: 2, queue: 2, due: 1195, interval: 30 }, today, ankiToday, null) === today - 5, "an overdue card stays overdue");
    check(ankiConnectDue({ type: 1, queue: 1, due: 1766000000, interval: 0 }, today, ankiToday, null) === 1766000000, "intraday learning keeps its time in seconds");
    check(ankiConnectDue({ type: 0, queue: 0, due: 42, interval: 0 }, today, ankiToday, null) === 42, "a new card keeps its position");
    check(ankiConnectDue({ type: 2, queue: 2, due: -99995, odue: 1204, interval: 30 }, today, ankiToday, null) === today + 4, "a card in a filtered deck uses its original due date");
    check(ankiConnectDue({ type: 2, queue: 2, due: -99995, interval: 30 }, today, ankiToday, { type: 2, ivl: 30, due: today + 6 }) === today + 6, "a filtered card with no original date keeps the date it has");
    check(await ankiConnectToday(async () => []) === null, "no card due near today: Anki's today stays unknown");
    check(ankiConnectDue({ type: 2, due: 1210, interval: 30 }, today, null, { type: 2, ivl: 30, due: today + 4 }) === today + 4, "unknown Anki today: an unchanged card keeps its date");
    check(ankiConnectDue({ type: 2, due: 1210, interval: 30 }, today, null, { type: 2, ivl: 12, due: today + 4 }) === today + 15, "unknown Anki today: a rescheduled card gets the half-interval estimate");
  }

  console.log("\n" + passed + " checks passed");
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
