// node tests/store_chunks.browser.cjs "companion/dist/Socratic Review.html"
// Checks the browser copy of the collection: documents are stored as JSON
// text, chunks stay packed, and an older copy (objects, one note per chunk,
// as earlier versions left big collections) is rewritten once without
// losing or duplicating anything. Set WEBKIT=1 to run in WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const server = http.createServer((req, res) => {
  if (new URL(req.url, "http://x").pathname !== "/") { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", "text/html");
  fs.createReadStream(file).pipe(res);
});

const readDocs = () => new Promise((resolve, reject) => {
  const q = indexedDB.open("osr-collection", 1);
  q.onerror = () => reject(q.error);
  q.onsuccess = () => {
    const tx = q.result.transaction("docs"), st = tx.objectStore("docs"), k = st.getAllKeys(), v = st.getAll();
    tx.oncomplete = () => { const out = {}; k.result.forEach((key, i) => { out[key] = v.result[i]; }); q.result.close(); resolve(out); };
  };
});

// WebKit reports a blocked cross-origin request (the AnkiConnect probe to
// localhost:8765, which the tests block) as a page error; it is not an app error.
const blockedProbe = m => !!process.env.WEBKIT && /due to access control checks/.test(m);
server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => { if (!blockedProbe(e.message)) errors.push(e.message); });
    const origin = "http://127.0.0.1:" + server.address().port + "/";
    await page.route(/^https?:/, r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(origin);
    await page.waitForFunction(() => window.OSR && OSR.mounts);
    await page.evaluate(() => {
      const C = new OSR.K.Col();
      const ids = Array.from({ length: 40 }, (_, i) => C.deckId("Deck " + i, true));
      for (let i = 0; i < 6000; ++i) C.addNote("basic", ["Question " + i + " " + "x".repeat(200), "Answer " + i], ids[i % ids.length]);
      C.d.settings = { autoSync: false };
      OSR.restore(C.d);
    });
    await page.waitForFunction(() => !OSRStore.pending());

    // New saves: JSON text, a handful of chunks under the cap.
    let docs = await page.evaluate(readDocs);
    let chunks = Object.keys(docs).filter(k => k.startsWith("n-"));
    assert.ok(Object.values(docs).every(v => typeof v === "string"), "documents are stored as text");
    const packed = docs => Math.ceil(Object.keys(docs).filter(k => k.startsWith("n-")).reduce((n, k) => n + docs[k].length, 0) / 450000) + 1;
    assert.ok(chunks.length > 1 && chunks.length <= packed(docs), "packed chunks, got " + chunks.length);
    assert.ok(chunks.every(k => docs[k].length < 450000 * 1.05), "chunks stay near the cap");

    // An edit that overfills a chunk moves notes to the newest chunk, not one chunk per note.
    await page.evaluate(() => {
      const C = OSR.col;
      C.d.notes.slice(0, 400).forEach(n => { n.f[1] = "Long answer " + "y".repeat(900); C.touch(n); });
      OSRStore.flush(C);
    });
    await page.waitForFunction(() => !OSRStore.pending());
    docs = await page.evaluate(readDocs);
    chunks = Object.keys(docs).filter(k => k.startsWith("n-"));
    assert.ok(chunks.length <= packed(docs) + 1, "overflow reuses the newest chunk, got " + chunks.length);

    // Make the copy look like an older version's: objects, one note per chunk.
    await page.evaluate(() => new Promise((resolve, reject) => {
      const q = indexedDB.open("osr-collection", 1);
      q.onsuccess = () => {
        const tx = q.result.transaction("docs", "readwrite"), st = tx.objectStore("docs"), v = st.getAll(), k = st.getAllKeys();
        tx.oncomplete = () => {
          const meta = JSON.parse(v.result[k.result.indexOf("meta")]);
          const notes = [], cards = [];
          k.result.forEach((key, i) => { if (key.startsWith("n-")) { const c = JSON.parse(v.result[i]); notes.push(...c.notes); cards.push(...c.cards); } });
          const byNote = {}; cards.forEach(c => (byNote[c.nid] = byNote[c.nid] || []).push(c));
          meta.conf.fillChunk = notes.length;
          const w = q.result.transaction("docs", "readwrite"), s = w.objectStore("docs");
          s.clear();
          s.put(meta, "meta");
          notes.forEach((n, i) => { n.k = i; s.put({ notes: [n], cards: byNote[n.id] || [] }, "n-" + i); });
          w.oncomplete = () => { q.result.close(); resolve(); };
          w.onerror = () => reject(w.error);
        };
      };
    }));
    await page.reload();
    await page.waitForFunction(() => window.OSR && OSR.col && OSR.col.d.notes.length === 6000);
    await page.waitForFunction(() => !OSRStore.S.oldMirror && !OSRStore.pending(), null, { timeout: 15000 });
    docs = await page.evaluate(readDocs);
    chunks = Object.keys(docs).filter(k => k.startsWith("n-"));
    assert.ok(Object.values(docs).every(v => typeof v === "string"), "older copy rewritten as text");
    assert.ok(chunks.length <= packed(docs), "older copy repacked, got " + chunks.length);

    await page.reload();
    await page.waitForFunction(() => window.OSR && OSR.col && OSR.mounts);
    const counts = await page.evaluate(() => {
      const d = OSR.col.d;
      return { notes: d.notes.length, cards: d.cards.length, unique: new Set(d.notes.map(n => n.id)).size, long: d.notes.filter(n => /^Long answer/.test(n.f[1])).length };
    });
    assert.deepEqual(counts, { notes: 6000, cards: 6000, unique: 6000, long: 400 });
    assert.deepEqual(errors, []);
    console.log("Passed browser copy format, chunk packing and upgrade of an older copy");
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.close(); }
});
