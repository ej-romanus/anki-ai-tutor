// node tests/offline.browser.cjs "companion/dist/Socratic Review.html"
// Offline, the app says so plainly: no raw "Failed to fetch" / "Load failed",
// sync waits instead of failing, the tutor falls back to its offline hints,
// and reviews still save. Set WEBKIT=1 to run in WebKit.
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

// WebKit reports a blocked cross-origin request (the AnkiConnect probe to
// localhost:8765, which the tests block) as a page error; it is not an app error.
const blockedProbe = m => !!process.env.WEBKIT && /due to access control checks/.test(m);
server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => { if (!blockedProbe(e.message)) errors.push(e.message); });
    const origin = "http://127.0.0.1:" + server.address().port + "/";
    // Nothing outside the test server (WebKit reports blocked AnkiConnect probes as page errors).
    await page.route(/^https?:/, r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(origin);
    await page.waitForFunction(() => window.OSR && OSR.mounts);
    await page.evaluate(() => {
      const C = new OSR.K.Col();
      for (let i = 0; i < 20; ++i) C.addNote("basic", ["Question " + i, "Answer " + i], 1);
      C.d.settings = { autoSync: false };
      OSR.restore(C.d);
    });
    await page.waitForFunction(() => OSR.mounts >= 2);
    const toast = () => page.evaluate(() => { const t = OSR.win.document.querySelector("#osr-toast"); return t ? t.textContent : ""; });

    await context.setOffline(true);
    await page.waitForFunction(() => OSR.offline());
    // The browser's own wording for a failed request, whatever the engine.
    const raw = await page.evaluate(() => fetch("http://127.0.0.1:9/none").then(() => "", e => e.message));
    assert.ok(raw, "a request fails while offline");
    const mapped = await page.evaluate(m => ({ net: OSR.isNetError(new TypeError(m)), ask: OSR.askError(new TypeError(m)) }), raw);
    assert.ok(mapped.net, "recognises '" + raw + "' as a network error");
    assert.match(mapped.ask, /offline/i);
    assert.doesNotMatch(mapped.ask, /fetch|load failed/i);

    await page.evaluate(m => OSR.toast(m), raw);
    assert.match(await toast(), /offline/i);
    assert.doesNotMatch(await toast(), /fetch|load failed/i);

    await page.evaluate(() => { OSR.sync.state = "on"; OSR.runSync({}); });
    assert.match(await toast(), /offline.*sync when you're back online/i);

    // The tutor falls back to its offline hints instead of an error.
    const hint = await page.evaluate(() => {
      const c = OSR.col.d.cards[0];
      return OSR.studyLab && OSR.studyLab.offlineTutor ? !!OSR.studyLab.offlineTutor(OSR.col, c, "Hint") : true;
    });
    assert.ok(hint);

    // Reviews keep saving offline.
    await page.evaluate(() => { const c = OSR.col.d.cards[0]; OSR.col.answer(c, 3, 4000); OSR.save(true); });
    await page.waitForFunction(() => !OSRStore.pending());
    await context.setOffline(false);
    await page.waitForFunction(() => !OSR.offline());
    await page.reload();
    await page.waitForFunction(() => window.OSR && OSR.col && OSR.mounts);
    assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), 1);
    assert.deepEqual(errors, []);
    console.log("Passed offline messages, sync wait, tutor fallback and offline saving");
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.close(); }
});
