// The app left open past the start of a new day: cards hidden until tomorrow are back and
// Home counts from zero, without closing the app or pressing anything.
// node tests/overnight.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" }), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: file, contentType: "text/html" }) : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.clock.install({ time: new Date("2026-12-28T20:00:00") });
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR?.mounts && OSR.col);
    await page.clock.runFor(2000);
    await page.evaluate(() => {
      const col = new OSR.K.Col();
      col.d.settings = { autoSync: false, dailyGoal: 50 };
      const deck = col.deckId("Biology", true);
      for (let i = 0; i < 8; i++) col.addNote("basic", ["q" + i, "a"], deck, []);
      OSR.restore(col.d);
      OSR.col.bury(OSR.col.d.cards.slice(0, 3).map(c => c.id));
      OSR.col.answer(OSR.col.d.cards[4], 4, 1000);
      OSR.save(true); OSR.go("home");
    });
    await page.clock.runFor(2000);
    const look = () => page.evaluate(() => ({
      waiting: OSR.col.counts(OSR.col.deckId("Biology")).new,
      hidden: OSR.col.d.cards.filter(c => c.queue < -1).length,
      goal: document.body.innerText.match(/\d+\/50/)?.[0],
    }));
    assert.deepEqual(await look(), { waiting: 4, hidden: 3, goal: "1/50" });
    await page.clock.runFor(120000);
    assert.equal((await look()).hidden, 3, "still the same evening");
    await page.clock.fastForward("12:00:00");
    await page.clock.runFor(60000);
    assert.deepEqual(await look(), { waiting: 7, hidden: 0, goal: "0/50" });
    assert.deepEqual(errors, []);
    console.log("ok: a new day starts by itself in an app left open");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
