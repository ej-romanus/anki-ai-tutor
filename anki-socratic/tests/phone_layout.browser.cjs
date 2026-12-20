// node tests/phone_layout.browser.cjs "companion/dist/Socratic Review.html"   (or companion/dist/web)
// At iPhone widths (390 and 360 px) and on desktop (1280 px) no screen squeezes a label into one word
// per line, lets a field run past the edge of its card, or puts a label
// behind its input. Checks every Settings page and the exam setup.
// Set WEBKIT=1 to run in WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

// Pass the single file or the hosted web folder. Beside the single file the
// web folder's files are served too (lazy add-on code, game art), as the
// Bridge, the VM and the Mac app do.
const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const single = fs.statSync(target).isFile();
const webDir = single ? path.join(path.dirname(target), "web") : target;
const types = { ".css": "text/css", ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const f = name === "/" ? (single ? target : path.join(webDir, "index.html")) : path.resolve(webDir, "." + name);
  if ((name !== "/" && !f.startsWith(webDir + path.sep)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", types[path.extname(f)] || "application/octet-stream");
  fs.createReadStream(f).pipe(res);
});
const blockedProbe = m => !!process.env.WEBKIT && /due to access control checks/.test(m);

// Runs in the page: lists layout problems on what is on screen now.
function problems() {
  const d = OSR.win.document, W = OSR.win.innerWidth, out = [];
  const name = el => (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/)[0] : el.tagName) +
    " «" + (el.textContent || el.placeholder || "").trim().replace(/\s+/g, " ").slice(0, 32) + "»";
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const scrolls = el => { for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 1) return true; } return false; };
  const root = d.querySelector(".osw-host") || d.querySelector("main.osr-tab") || d.body;
  for (const el of root.querySelectorAll("*")) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    // Past the right edge of the screen (sideways scrollers are fine).
    if (r.right > W + 1 && r.left < W && !scrolls(el)) out.push("runs off the screen: " + name(el));
    // Text of several words broken onto a line per word or two.
    const t = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim().split(/\s+/).length >= 2);
    if (t && r.width < 90) {
      const range = d.createRange(); range.selectNodeContents(t);
      const lines = new Set([...range.getClientRects()].map(x => Math.round(x.top))).size;
      if (lines >= 3) out.push("squashed to " + Math.round(r.width) + "px, " + lines + " lines: " + name(el));
    }
  }
  // A setting's label must not sit behind its own control.
  for (const row of root.querySelectorAll(".osw-row")) {
    if (!shown(row)) continue;
    const label = row.querySelector(".osw-row-label"), ctl = row.querySelector("input, select, button");
    if (!label || !ctl || !shown(ctl)) continue;
    const a = label.getBoundingClientRect(), b = ctl.getBoundingClientRect();
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) out.push("label behind its control: " + name(label));
  }
  return [...new Set(out)];
}

server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const found = [], errors = [];
  try {
    for (const width of [390, 360, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 700, isMobile: width < 700 && !process.env.WEBKIT, colorScheme: "dark" });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.on("pageerror", e => { if (!blockedProbe(e.message)) errors.push(e.message); if (process.env.DEBUG) console.log(e.stack); });
      const origin = "http://127.0.0.1:" + server.address().port + "/";
      await page.route(/^https?:/, r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
      await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
      await page.goto(origin);
      await page.waitForFunction(() => window.OSR && OSR.mounts);
      await page.evaluate(() => {
        const C = new OSR.K.Col();
        const ids = Array.from({ length: 4 }, (_, i) => C.deckId("Biology::Module " + i + " — Cell structure and transport across membranes", true));
        for (let i = 0; i < 40; ++i) C.addNote("basic", ["Question " + i, "Answer " + i], ids[i % ids.length]);
        C.d.settings = { autoSync: false };
        OSR.restore(C.d);
      });
      await page.waitForFunction(() => OSR.mounts >= 2);
      await page.evaluate(() => OSR.go("settings", {}));
      await page.waitForFunction(() => OSR.win.document.querySelector(".osw-picker"));
      const ids = await page.evaluate(() => [...OSR.win.document.querySelectorAll(".osw-picker option")].map(o => o.value).filter(Boolean));
      assert.ok(ids.length > 10, "Settings lists its pages");
      for (const id of ids) {
        await page.evaluate(id => { const s = OSR.win.document.querySelector(".osw-picker"); s.value = id; s.dispatchEvent(new Event("change", { bubbles: true })); }, id);
        await page.waitForFunction(id => { const a = OSR.win.document.querySelector("[data-osw-page].is-active"); return !a || a.dataset.oswPage === id; }, id);
        await page.waitForTimeout(120);
        for (const p of await page.evaluate(problems)) found.push(width + "px settings/" + id + ": " + p);
      }
      await page.evaluate(() => OSR.go("exam", {}));
      await page.waitForFunction(() => OSR.win.document.querySelector(".osr-exam .osr-dtick"));
      await page.waitForTimeout(150);
      for (const p of await page.evaluate(problems)) found.push(width + "px exam: " + p);
      await context.close();
    }
    assert.deepEqual(found, []);
    assert.deepEqual(errors, []);
    console.log("Passed layout at 390, 360 and 1280 px");
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.close(); }
});
