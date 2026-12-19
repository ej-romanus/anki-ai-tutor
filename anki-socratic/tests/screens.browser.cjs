// Every screen opens without a script error and loads only its own code
// (tabs.js is split per screen: js/pages.js), the reviewer's keys and menus
// still work, and the single file's build-time switches hold: Anki-style
// millisecond ids (window.OSR_MS_IDS) and inlined sidebar/deck icons.
//   node tests/screens.browser.cjs "companion/dist/Socratic Review.html"
//   node tests/screens.browser.cjs companion/dist/web
const { webkit, chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const hosted = fs.statSync(target).isDirectory();

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://socrates.test") return route.abort();
      if (!hosted) return url.pathname === "/" ? route.fulfill({ path: target, contentType: "text/html" }) : route.abort();
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
      const file = path.join(target, rel);
      if (!file.startsWith(target) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ path: file });
    });
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs?._);

    if (!hosted) {
      assert.equal(await page.evaluate(() => OSR.K.clock.msIds), true, "single file uses Anki's millisecond ids");
      const id = await page.evaluate(() => OSR.col.addNote("basic", ["ms id", "back"], OSR.col.d.decks[0].id, []).id);
      assert.ok(id > 1e12 && id < 1e14, "note id " + id + " is in milliseconds");
      // sidebar icons are inline Lucide SVGs at one stroke; deck icons are inlined data: URLs
      const icons = await page.evaluate(() => [...OSR.win.document.querySelectorAll(".ba-side svg.ba-side-icon")].map(i => i.classList.contains("osr-i") && getComputedStyle(i).strokeWidth));
      assert.ok(icons.length >= 6, "sidebar has icons");
      for (const w of icons) assert.equal(w, "1.75px", "sidebar icon is from the one icon set");
      const decks = await page.evaluate(() => [...OSR.win.document.querySelectorAll(".ad-list-deck-icon")].map(i => i.getAttribute("style") || ""));
      for (const s of decks) assert.match(s, /data:image\/svg\+xml/, "deck icon is inlined: " + s.slice(0, 80));
    }

    // Which screen files a page ran, read from what they register.
    const loaded = () => page.evaluate(() => {
      const T = OSR.win.OSRTabs, H = T._, tabs = H.TABS;
      return { browse: !!tabs.browse, stats: !!tabs.stats, settings: !!tabs.settings, add: !!tabs.add, import: !!tabs.import,
        editor: !!H.wireEditor, review: !!H.reviewKey, charts: !!H.charts };
    });
    async function go(name, args) {
      await page.evaluate(([n, a]) => OSR.go(n, a || {}), [name, args]);
      await page.waitForFunction(n => OSR.win?.OSRTabs?._ && (n === "home" ? OSR.win.document.querySelector("center.ba-home") : OSR.win.document.querySelector('main.osr-tab[data-tab="' + n + '"] .osr-tab-body > *')), name);
    }
    for (const name of ["home", "add", "browse", "stats", "import", "settings", "home"]) {
      await go(name);
      const l = await loaded();
      assert.deepEqual(l, { browse: true, stats: true, settings: true, add: true, import: true, editor: true, review: false, charts: true }, name + " loads every tab screen, not the reviewer");
    }
    // a card from Browse opens in the side editor
    await page.evaluate(() => { const c = OSR.col.d.cards[0]; OSR.go("browse", { q: "", edit: c.id }); });
    await page.waitForFunction(() => OSR.win.document.querySelector('main[data-tab="browse"] .osr-fld'));

    // Review: the editor and reviewer, nothing from Browse, Stats or Settings.
    await page.evaluate(() => { OSR.settings().tutorMode = "card"; OSR.ask = async () => ({ message: "Why does it hold?" }); });
    await page.evaluate(() => { const C = OSR.col; OSR.customSession(C.d.decks[0].id, C.d.cards.slice(0, 3).map(c => c.id), true); });
    await page.waitForFunction(() => OSR.review?.card && OSR.win.document.querySelector("#qa") && OSR.win.OSRTabs?._?.reviewKey);
    assert.deepEqual(await loaded(), { browse: false, stats: false, settings: false, add: false, import: false, editor: true, review: true, charts: false }, "review loads only the editor and reviewer");
    const doc = () => page.evaluate(() => ({ modal: !!OSR.win.document.querySelector(".osr-modal:not(.osr-modal-out)"), menu: !!OSR.win.document.querySelector(".osr-menu:not(.closing), .osr-more:not(.closing)"),
      tutor: !!OSR.win.OSRTabs.tutorOpen(), state: OSR.review.state }));
    await page.keyboard.press("i");
    await page.waitForFunction(() => OSR.win.document.querySelector(".osr-modal .osr-info"));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !OSR.win.document.querySelector(".osr-modal:not(.osr-modal-out)"));
    await page.keyboard.press("m");
    await page.waitForFunction(() => OSR.win.document.querySelector(".osr-more:not(.closing), .osr-menu:not(.closing)"));
    await page.keyboard.press("Escape");
    assert.equal((await doc()).menu, false, "Esc closes the More menu");
    await page.evaluate(() => OSR.win.OSRTabs.hideMenu());
    await page.waitForFunction(() => OSR.win.document.querySelector(".osr-menu.osr-hide-menu"));
    await page.keyboard.press("Escape");
    await page.keyboard.press(" ");
    await page.waitForFunction(() => OSR.review.state === "answer");
    await page.keyboard.press("t");
    await page.waitForFunction(() => OSR.win.OSRTabs.tutorOpen());
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !OSR.win.OSRTabs.tutorOpen());
    const before = await page.evaluate(() => OSR.col.d.revlog.length);
    await page.keyboard.press("3");
    await page.waitForFunction(n => OSR.col.d.revlog.length === n + 1, before);

    // Congrats: only what every screen shares.
    await page.evaluate(() => OSR.go("congrats", { did: OSR.col.d.decks[0].id }));
    await page.waitForFunction(() => OSR.win?.document.querySelector(".congrats") && OSR.win.OSRTabs?._);
    assert.deepEqual(await loaded(), { browse: false, stats: false, settings: false, add: false, import: false, editor: false, review: false, charts: false }, "congrats loads only tabs.js");
    await page.evaluate(() => OSR.win.OSRTabs.customStudy(OSR.col.d.decks[0].id));
    await page.waitForFunction(() => OSR.win.document.querySelector(".osr-modal .osr-choices"));
    await page.keyboard.press("Escape");
    await page.evaluate(() => OSR.win.OSRTabs.exportDeck(OSR.col.d.decks[0].id));
    await page.waitForFunction(() => OSR.win.document.querySelector('.osr-modal input[name="ex"]'));
    await page.keyboard.press("Escape");

    await go("home");
    assert.deepEqual(errors, [], "no script errors");
    console.log("Passed every screen, per-screen loading, reviewer keys" + (hosted ? "" : ", ms ids and inlined icons") + " (" + (hosted ? "hosted" : "single file") + ")");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
