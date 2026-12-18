// node tests/hosted_web.browser.cjs companion/dist/web
// The hosted build (Mac, iPad, Windows apps, Socratic Bridge): the page is a
// small index.html that loads its scripts from content-hashed files in assets/,
// served here as the bridge serves them (cached for good). Checks that it opens,
// that a reload takes those files from the cache, that the offline copy opens
// without a network (Chromium; Playwright-WebKit can't reload offline under a
// service worker), and that PDF import still finds PDF.js. Set WEBKIT=1 for WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const web = path.resolve(process.argv[2] || "companion/dist/web");
const served = [];
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const f = name === "/" ? path.join(web, "index.html") : path.resolve(web, "." + name);
  if (!f.startsWith(web + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
  served.push(name);
  const type = { ".html": "text/html", ".js": "application/javascript", ".json": "application/json", ".svg": "image/svg+xml" }[path.extname(f)] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type, "Cache-Control": name.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
  fs.createReadStream(f).pipe(res);
});

// A one-page PDF with a line of text (PDF.js rebuilds the missing xref table).
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 47>>stream
BT /F1 18 Tf 20 100 Td (Mitochondria make ATP) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

const blockedProbe = m => !!process.env.WEBKIT && /due to access control checks/.test(m);
server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const html = fs.readFileSync(path.join(web, "index.html"), "utf8");
    const scripts = [...html.matchAll(/<script src="(assets\/[^"]+)"/g)].map(m => m[1]);
    assert.ok(html.length < 64 * 1024, "index.html is small: " + html.length);
    assert.ok(scripts.length >= 5, "index.html loads its scripts from assets/");

    const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", e => { if (!blockedProbe(e.message)) errors.push(e.message); });
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    const origin = "http://127.0.0.1:" + server.address().port + "/";
    await page.goto(origin);
    await page.waitForFunction(() => window.OSR && OSR.mounts);
    await page.evaluate(() => {
      const C = new OSR.K.Col();
      for (let i = 0; i < 10; ++i) C.addNote("basic", ["Question " + i, "Answer " + i], 1);
      C.d.settings = { autoSync: false };
      OSR.restore(C.d);
    });
    await page.waitForFunction(() => OSR.mounts >= 2 && document.querySelector(".ba-home, #views *"));
    for (const rel of scripts) assert.ok(served.includes("/" + rel), rel + " was fetched");

    // PDF import reads PDF.js from its hashed file instead of an inline block.
    await page.addScriptTag({ url: "js/colpkg.wasm.js" });
    const text = await page.evaluate(src => window.OSRPdfText(new File([src], "cell.pdf", { type: "application/pdf" })), PDF);
    assert.match(text, /Mitochondria make ATP/);

    // The offline copy: the service worker has every hashed file once it is ready.
    if (!process.env.WEBKIT) {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await page.waitForFunction(() => window.OSR && OSR.mounts && navigator.serviceWorker.controller);
      const before = served.length;
      await page.reload();
      await page.waitForFunction(() => window.OSR && OSR.mounts);
      const again = served.slice(before).filter(n => n.startsWith("/assets/"));
      assert.deepEqual(again, [], "a reload takes the hashed files from the cache");
      await context.setOffline(true);
      await page.reload();
      await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.col);
      assert.equal(await page.evaluate(() => OSR.col.d.notes ? Object.keys(OSR.col.d.notes).length || OSR.col.d.notes.length : -1) > 0, true, "the collection opens offline");
      await context.setOffline(false);
    }
    assert.deepEqual(errors, []);
    console.log("Passed hosted page: " + (html.length / 1024).toFixed(0) + " KB page, " + scripts.length + " hashed files, PDF import" + (process.env.WEBKIT ? "" : ", cache and offline"));
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.close(); }
});
