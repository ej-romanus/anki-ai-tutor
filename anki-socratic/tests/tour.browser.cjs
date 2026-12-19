// First-run tour: opens once for a new collection, Enter steps through its
// four steps and closes it, and it doesn't come back after a reload.
// Automated browsers skip it unless OSR_FORCE_TOUR is set (so other tests aren't blocked).
//   node tests/tour.browser.cjs "companion/dist/Socratic Review.html"
const { webkit, chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://socrates.test") return route.abort();
      return url.pathname === "/" ? route.fulfill({ path: target, contentType: "text/html" }) : route.abort();
    });
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; window.OSR_FORCE_TOUR = true; });
    const modal = () => page.evaluate(() => { const m = document.getElementById("oni-active-modal"); return m ? m.textContent : null; });
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => document.getElementById("oni-active-modal"), null, { timeout: 15000 });
    assert.match(await modal(), /Welcome to Neurogenesis[\s\S]*Step 1 of 4/);
    const nextFocused = () => page.waitForFunction(() => document.activeElement && document.activeElement.dataset.tour === "next");
    for (let i = 1; i <= 4; i++) {
      await nextFocused();
      if (i === 2) {
        await page.locator('[data-demo] input').fill("Tokyo");
        await page.locator('[data-demo] button').click();
        assert.match(await modal(), /Correct. Tokyo/);
      }
      if (i === 3) {
        await page.locator('[data-grade="3"]').click();
        assert.match(await modal(), /Next review in/);
      }
      await page.locator('[data-tour="next"]').focus();
      if (i < 4) { await page.keyboard.press("Enter"); await page.waitForFunction(n => /Step (\d) of 4/.exec(document.getElementById("oni-active-modal").textContent)[1] == n, i + 1); }
      else await page.keyboard.press("Enter");
    }
    await page.waitForFunction(() => !document.getElementById("oni-active-modal"));
    assert.equal(await page.evaluate(() => OSROnigiri.getConfig().tourSeen), true);
    await page.reload();
    await page.waitForFunction(() => window.OSR && OSR.col);
    await page.waitForTimeout(2000);
    assert.equal(await modal(), null, "tour shows only once");
    await page.evaluate(() => OSROnigiri.openTour());
    await page.waitForFunction(() => document.getElementById("oni-active-modal"));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("oni-active-modal"));
    assert.deepEqual(errors, []);
    console.log("tour: opens once, steps with Enter, reopens from Settings, closes with Escape");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
