// node tools/perf/measure.cjs [claude-app directory or standalone HTML] [CPU slowdown]
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const target = path.resolve(process.argv[2] || path.join(__dirname, "../../claude-app"));
const single = fs.statSync(target).isFile();
const rate = Number(process.argv[3] || 1);
const server = http.createServer((req, res) => {
  const name = new URL(req.url, "http://localhost").pathname;
  const file = single ? target : path.resolve(target, "." + (name === "/" ? "/index.html" : name));
  if ((single ? name !== "/" : !file.startsWith(target + path.sep)) || !fs.existsSync(file)) {
    res.writeHead(404).end(); return;
  }
  res.setHeader("Content-Type", { ".css": "text/css", ".html": "text/html", ".js": "text/javascript" }[path.extname(file)] || "application/octet-stream");
  fs.createReadStream(file).pipe(res);
});

async function measure(browser) {
  const page = await browser.newPage(process.env.TOUCH
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
    : { viewport: { width: 1180, height: 820 } });
  const origin = "http://127.0.0.1:" + server.address().port;
  const errors = [];
  const hosted = !single && fs.existsSync(path.join(target, "sw.js"));
  page.on("pageerror", e => { errors.push(e.message); console.error(e.stack); });
  await page.route("**/*", r => r.request().url().startsWith(origin + "/") ? r.continue() : r.abort());
  await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
  await page.goto(origin);
  await page.waitForFunction(() => window.OSR && OSR.mounts);
  await page.evaluate(() => {
    const C = new OSR.K.Col();
    const ids = Array.from({ length: 529 }, (_, i) => C.deckId("Default::Deck " + i, true));
    for (let i = 0; i < 20000; ++i) C.addNote("basic", ["Question " + i, "Answer " + i], i ? ids[i % ids.length] : 1);
    C.d.conf.curDeck = 1;
    C.d.settings = { autoSync: false };
    OSR.restore(C.d);
  });
  await page.waitForFunction(() => OSR.mounts >= 2);
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate });
  await page.waitForTimeout(1800);
  const results = await page.evaluate(async () => {
    const O = window.OSR, side = O.win.document.querySelector(".ba-side"), rows = () => O.win.document.querySelectorAll(".ad-list-row").length;
    const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now()))));
    const out = { rows: rows() };
    async function time(label, act, ready) {
      const start = performance.now();
      act();
      const sync = performance.now() - start;
      while (!ready()) {
        if (performance.now() - start > 8000) throw Error("Timeout on " + label);
        await new Promise(resolve => setTimeout(resolve, 1));
      }
      out[label] = { sync: Math.round(sync), painted: Math.round(await frames() - start) };
    }
    for (const [i, page] of ["browse", "home", "stats", "browse", "home", "settings", "home"].entries()) {
      const mounts = O.mounts;
      await time(i + "-" + page, () => O.go(page), () => O.mounts > mounts);
      if (page !== "home" && !O.win.document.querySelector("main.osr-tab .osr-tab-body").childElementCount) throw Error("Empty " + page);
    }
    out.sameSidebar = side === O.win.document.querySelector(".ba-side");
    O.study(1);
    return out;
  });
  await page.waitForFunction(() => OSR.review && OSR.review.card);
  await page.evaluate(() => OSR.showAnswer());
  await page.waitForTimeout(350);
  const grade = await page.evaluate(async () => {
    const start = performance.now(), id = OSR.review.card.id;
    OSR.answer(3);
    while (id === OSR.review.card.id) {
      if (performance.now() - start > 3000) throw Error("No next card");
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    return Math.round(performance.now() - start);
  });
  console.log(JSON.stringify({ rate, ...results, grade }));
  if (process.env.CHECK) {
    assert.ok(results.sameSidebar);
    assert.equal(results.rows, 530);
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForFunction(() => OSR.mounts);
    assert.deepEqual(await page.evaluate(() => [OSR.col.d.cards.length, OSR.col.d.revlog.length, OSR.col.revToday().n]), [20000, 1, 1]);
    await page.evaluate(() => {
      const d = OSR.win.document;
      d.querySelector("button.ad-list-chev").click();
      if (d.querySelectorAll(".ad-list-row").length !== 1) throw Error("Collapsed children still mounted");
      d.querySelector("button.ad-list-chev").click();
      if (d.querySelectorAll(".ad-list-row").length !== 530) throw Error("Could not expand deck");
      OSRStore.flush(OSR.col);
      OSR.study(1);
    });
    await page.waitForFunction(() => OSR.review && OSR.review.card);
    await page.evaluate(() => {
      const id = OSR.review.card.id;
      OSR.showAnswer(); OSR.answer(3);
      OSR.undo();
      if (OSR.review.card.id !== id) throw Error("Undo showed the wrong card");
      OSRStore.flush(OSR.col);
    });
    await page.reload();
    await page.waitForFunction(() => OSR.mounts);
    assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), 1);
    const ui = single || hosted ? page : page.frameLocator("#views iframe.on");
    const press = cmd => ui.locator('.ba-side-item[data-cmd="' + cmd + '"]').first()[process.env.TOUCH ? "tap" : "click"]();
    await press("browse");
    await ui.locator("#osr-search").waitFor({ state: "visible" });
    assert.ok(await ui.locator("center.ba-home").isHidden());
    await ui.locator("#osr-search").fill("Question");
    await press("stats");
    await ui.locator('[data-tab="stats"]').waitFor({ state: "visible" });
    await press("browse");
    assert.equal(await ui.locator("#osr-search").inputValue(), "Question");
    if (hosted) {
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      assert.equal(await page.evaluate(() => !!window.__OSR_WASM__), false);
      if (process.env.FIXTURE) {
        const fixture = fs.readFileSync(process.env.FIXTURE).toString("base64");
        await page.evaluate(async bytes => {
          const handle = await OSRColpkg.open(Uint8Array.from(atob(bytes), x => x.charCodeAt(0)));
          handle.db.close();
        }, fixture);
      }
      assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
      await page.context().setOffline(true);
      const response = await page.reload();
      assert.ok(response.fromServiceWorker());
      await page.waitForFunction(() => OSR.mounts);
      assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), 1);
    }
    console.log("Passed navigation, collapse, grade, reload and undo" + (hosted ? ", including offline startup" : ""));
  }
  assert.deepEqual(errors, []);
}
server.listen(0, "127.0.0.1", async () => {
  let browser;
  try { browser = await chromium.launch(); await measure(browser); }
  catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); server.close(); }
});
