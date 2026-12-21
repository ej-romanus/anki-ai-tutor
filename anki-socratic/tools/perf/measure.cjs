// node tools/perf/measure.cjs [claude-app directory or standalone HTML] [CPU slowdown]
// WEBKIT=1 runs in WebKit (Safari's engine). WebKit can't slow the CPU, so
// the rate only applies in Chromium.
const { chromium, webkit } = require("playwright");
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
  res.setHeader("Content-Type", { ".css": "text/css", ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" }[path.extname(file)] || "application/octet-stream");
  fs.createReadStream(file).pipe(res);
});

// WebKit reports a blocked cross-origin request (the AnkiConnect probe to
// localhost:8765, which the tests block) as a page error; it is not an app error.
const blockedProbe = m => !!process.env.WEBKIT && /due to access control checks/.test(m);
async function throttle(page) {
  if (process.env.WEBKIT) return;
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate });
}

async function measure(browser) {
  const page = await browser.newPage(process.env.TOUCH
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
    : { viewport: { width: 1180, height: 820 } });
  const origin = "http://127.0.0.1:" + server.address().port;
  const errors = [];
  const hosted = !single && fs.existsSync(path.join(target, "sw.js"));
  page.on("pageerror", e => { if (blockedProbe(e.message)) return; errors.push(e.message); console.error(e.stack); });
  // Block the network. Match only http(s): WebKit also routes the job worker's blob: script.
  await page.route(/^https?:/, r => r.request().url().startsWith(origin + "/") ? r.continue() : r.abort());
  await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
  await page.goto(origin);
  await page.waitForFunction(() => window.OSR && OSR.mounts);
  const cardCount = Number(process.env.CARDS || 20000);
  const deckCount = Number(process.env.DECKS || 530);
  assert(Number.isSafeInteger(deckCount) && deckCount >= 2);
  await page.evaluate(({cardCount,deckCount}) => {
    const C = new OSR.K.Col();
    const ids = Array.from({ length: deckCount - 1 }, (_, i) => C.deckId("Default::Deck " + i, true));
    for (let i = 0; i < cardCount; ++i) C.addNote("basic", ["Question " + i, "Answer " + i], i ? ids[i % ids.length] : 1);
    C.d.conf.curDeck = 1;
    C.d.settings = { autoSync: false };
    OSR.restore(C.d);
  }, {cardCount,deckCount});
  await page.waitForFunction(() => OSR.mounts >= 2);
  if (process.env.STARTUP) return startup(page, errors, cardCount, deckCount);
  await throttle(page);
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
  console.log(JSON.stringify({ rate, cardCount, deckCount, ...results, grade }));
  if (process.env.ROADMAP) {
    assert.ok(grade < 16, "Grade to next card: " + grade + " ms");
    for (const [name,timing] of Object.entries(results)) {
      if (timing.painted != null) assert.ok(timing.painted <= 100, name + " took " + timing.painted + " ms");
    }
  }
  if (process.env.CHECK) {
    assert.ok(results.sameSidebar);
    // Answering patches the study queue instead of rebuilding it from every card.
    assert.ok(grade < 120, "Grading took " + grade + " ms");
    assert.ok(results.rows > 1 && results.rows < 90, "Home should only mount the visible window");
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForFunction(() => OSR.mounts);
    assert.deepEqual(await page.evaluate(() => [OSR.col.d.cards.length, OSR.col.d.revlog.length, OSR.col.revToday().n]), [cardCount, 1, 1]);
    await page.evaluate(deckCount => {
      const d = OSR.win.document;
      d.querySelector("button.ad-list-chev").click();
      if (d.querySelectorAll(".ad-list-row").length !== 1) throw Error("Collapsed children still mounted");
      d.querySelector("button.ad-list-chev").click();
      const list = d.querySelector("[data-visible-count]");
      if (Number(list.dataset.visibleCount) !== deckCount || list.querySelectorAll(".ad-list-row").length >= 90) throw Error("Could not expand deck");
      OSRStore.flush(OSR.col);
      OSR.study(1);
    }, deckCount);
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
    const ui = page;
    const press = cmd => ui.locator('.ba-side-item[data-cmd="' + cmd + '"]').first()[process.env.TOUCH ? "tap" : "click"]();
    await press("browse");
    await ui.locator("#osr-search").waitFor({ state: "visible" });
    assert.ok(await ui.locator("center.ba-home").isHidden());
    await ui.locator("#osr-search").fill("Question");
    await press("stats");
    await ui.locator('[data-tab="stats"]').waitFor({ state: "visible" });
    await press("browse");
    assert.equal(await ui.locator("#osr-search").inputValue(), "Question");
    if (single || hosted) {
      // Verify the actual result, not just a quick return from dispatch.
      await page.waitForFunction(() => document.querySelector(".osr-cards tbody tr[data-id]"));
      await page.evaluate(async (webkitRun) => {
        const C = OSR.col, D = document, root = D.querySelector(".osr-tablewrap");
        const done = async () => {
          const start = performance.now();
          while (root.getAttribute("aria-busy")) {
            if (performance.now() - start > 15000) throw Error("Browse job timed out");
            await new Promise(r => setTimeout(r, 20));
          }
        };
        await done();
        const query = D.querySelector("#osr-search");
        function search(text) {
          query.value = text;
          query.dispatchEvent(new Event("input"));
          query.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
        }
        search("");
        await done();
        root.querySelector("th[data-k=question] button").click();
        await done();
        // Playwright's WebKit can't start blob: workers while requests are
        // intercepted (page.route), so there Browse sorts on the page.
        if (!OSR.jobs.active() && !webkitRun) throw Error("Worker unavailable");
        const rows = root.querySelectorAll("tr[data-id]");
        if (rows.length >= 90 || rows.length < 3) throw Error("Incorrect viewport size");
        if (rows[2].dataset.id != C.d.cards[10].id) throw Error("Question sort failed");
        let renders = 0;
        const original = C.renderCard;
        C.renderCard = function (...args) { renders++; return original.apply(this, args); };
        rows[0].click();
        if (renders > 2 || !rows[0].isConnected) throw Error("Selection rebuilt results");
        const originalNote = C.note[C.card[rows[0].dataset.id].nid];
        const other = C.note[C.card[rows[1].dataset.id].nid];
        const before = other.f[0];
        const field = D.querySelector(".osr-editor .osr-fld"), tags = D.querySelector(".osr-editor [data-x=tags]");
        field.innerHTML = "<b>Edited first</b>"; field.dispatchEvent(new Event("input", { bubbles: true }));
        tags.value = "blue"; tags.dispatchEvent(new Event("input", { bubbles: true }));
        rows[1].click();
        if (other.f[0] !== before || originalNote.tags[0] !== "blue" || !originalNote.f[0].includes("Edited first"))
          throw Error("Wrong note edited");
        C.renderCard = original;
        search("no-match-here");
        await done();
        if (root.querySelector("tr[data-id]") || D.querySelector(".osr-editor .osr-fld")) throw Error("Stale filtered selection");
        search("");
        await done();
        root.scrollTop = root.scrollHeight;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (!root.querySelector('tr[aria-rowindex="' + (C.d.cards.length + 1) + '"]')) throw Error("Final row unreachable");
        async function openPanel(name, selector) {
          OSR.go(name);
          const start = performance.now();
          while (!D.querySelector(selector)) {
            if (performance.now() - start > 5000) throw Error("Missing " + name);
            await new Promise(r => setTimeout(r, 10));
          }
        }
        await openPanel("settings", "[data-group=Data]");
        D.querySelector("[data-group=Data]").click();
        if (!D.querySelector("[data-x=backup]").getClientRects().length) throw Error("Missing backup");
        await openPanel("appearance", "[data-theme=dark]");
        const mode = () => OSR.themeMode ? OSR.themeMode() : OSR.settings().theme;
        D.querySelector("[data-theme=dark]").click();
        if (mode() !== "dark") throw Error("Display mode missing");
        D.querySelector("[data-action=undo]").click();
        if (mode() === "dark") throw Error("Undo theme");
        D.querySelector("[data-action=redo]").click();
        if (mode() !== "dark") throw Error("Redo theme");
        OSR.go("add");
      }, !!process.env.WEBKIT);
      await page.waitForSelector(".osr-add .osr-fld");
      await page.evaluate(() => {
        const field = document.querySelector(".osr-add .osr-fld");
        field.innerHTML = "<b>Keep this draft</b>";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.reload();
      await page.waitForFunction(() => window.OSR?.ready && OSR.page === "add");
      assert.equal(await page.locator(".osr-add .osr-fld b").first().textContent(), "Keep this draft");
      assert.equal(await page.evaluate(() => OSR.col.search("tag:blue").length), 1);
      console.log("Passed worker sort, editor isolation, filtering, scroll, settings, theme history and draft reload");
    }
    if (process.env.FIXTURE && (hosted || single)) {
      // The SQLite client is deferred in both HTML builds: check it loads.
      assert.equal(await page.evaluate(() => !!window.__OSR_WASM__), false);
      {
        const fixture = fs.readFileSync(process.env.FIXTURE).toString("base64");
        await page.evaluate(async bytes => {
          const handle = await OSRColpkg.open(Uint8Array.from(atob(bytes), x => x.charCodeAt(0)));
          const exported = await OSRColpkg.save(handle);
          handle.db.close();
          const copy = await OSRColpkg.open(exported);
          copy.db.close();
        }, fixture);
        console.log("Passed .colpkg open and save with the deferred engine");
      }
    }
    // Playwright's WebKit fails reloading an offline context through a
    // service worker ("internal error"), so offline startup is checked in Chromium.
    const offlineStart = hosted && !process.env.WEBKIT;
    if (offlineStart) {
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
      await page.context().setOffline(true);
      const response = await page.reload();
      assert.ok(response.fromServiceWorker());
      await page.waitForFunction(() => OSR.mounts);
      assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), 1);
    }
    console.log("Passed navigation, collapse, grade, reload and undo" + (offlineStart ? ", including offline startup" : ""));
  }
  assert.deepEqual(errors, []);
}
// STARTUP=1: open the page with the 530-deck collection saved, CPU slowed
// from the first byte, and time until Home shows its deck rows (median of 5).
async function startup(page, errors, cardCount, deckCount) {
  await page.waitForTimeout(1500);
  await throttle(page);
  const runs = [];
  for (let i = 0; i < 5; ++i) {
    await page.reload({ waitUntil: "commit" });
    const ms = await page.waitForFunction(() => {
      const d = window.OSR && OSR.win && OSR.win.document;
      return d && d.querySelector(".ad-list-row") && performance.now();
    }, null, { polling: "raf", timeout: 30000 });
    runs.push(Math.round(await ms.jsonValue()));
  }
  const bytes = single ? fs.statSync(target).size : null;
  runs.sort((a, b) => a - b);
  console.log(JSON.stringify({ cardCount, deckCount, startupHomeMs: runs[2], runs, rate: process.env.WEBKIT ? "webkit" : rate, singleFileKB: bytes && Math.round(bytes / 1024) }));
  if (process.env.ROADMAP) assert.ok(runs[2] < 100, "Median startup: " + runs[2] + " ms");
  assert.deepEqual(errors, []);
}
server.listen(0, "127.0.0.1", async () => {
  let browser;
  try { browser = await (process.env.WEBKIT ? webkit : chromium).launch(); await measure(browser); }
  catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); server.close(); }
});
