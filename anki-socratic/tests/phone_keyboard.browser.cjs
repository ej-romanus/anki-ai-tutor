// The on-screen keyboard on a phone, both ways browsers handle it: the page covered, or the page
// made shorter. The tab bar must not sit on the keyboard, and comes back afterwards; Add doesn't
// open the keyboard by itself; the tutor's top row stays above the keyboard.
//   node tests/phone_keyboard.browser.cjs "<Socratic Review.html>"
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit, devices } = require("playwright");
const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const KEYBOARD = 330;

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  for (const shrink of [false, true]) {
    const context = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      window.OSR_NO_AUTOSYNC = true;
      const vv = new EventTarget();
      let short = null;
      Object.assign(vv, { scale: 1, offsetTop: 0, height: innerHeight, width: innerWidth });
      Object.defineProperty(window, "visualViewport", { get: () => vv, configurable: true });
      Object.defineProperty(window, "innerHeight", { get: () => short || document.documentElement.clientHeight, configurable: true });
      window.keyboard = (height, shrinks) => {
        short = null;
        const full = innerHeight;
        if (height && shrinks) short = full - height;
        vv.height = full - height;
        vv.dispatchEvent(new Event("resize"));
      };
    });
    await page.route(/^https?:/, r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: file, contentType: "text/html" }) : r.abort());
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR && window.OSR.mounts);
    const skip = page.getByRole("button", { name: "Skip", exact: true });
    await skip.waitFor({ timeout: 5000 }).then(() => skip.tap(), () => {});
    const bar = () => page.evaluate(() => getComputedStyle(document.querySelector(".ba-side-actions-grid")).visibility);

    await page.getByRole("button", { name: "Add", exact: true }).first().tap();
    const front = page.locator(".osr-fld").first();
    await front.waitFor();
    await page.waitForTimeout(300);
    assert(!(await page.evaluate(() => document.activeElement.matches(".osr-fld"))), "Add leaves the keyboard closed until a field is tapped");
    await front.tap();
    await page.evaluate(([h, s]) => window.keyboard(h, s), [KEYBOARD, shrink]);
    await page.waitForTimeout(100);
    assert.equal(await bar(), "hidden", "no tab bar on top of the keyboard");
    await page.evaluate(() => { document.activeElement.blur(); window.keyboard(0); });
    await page.waitForTimeout(600);
    assert.equal(await bar(), "visible", "the tab bar comes back");

    await page.getByRole("button", { name: "Decks", exact: true }).first().tap();
    await page.getByRole("button", { name: /^Start 20 min/ }).first().tap();
    await page.getByRole("button", { name: "Ask the tutor" }).first().tap();
    const without = page.getByRole("button", { name: "Start without AI" });
    await without.waitFor({ timeout: 5000 }).then(() => without.tap(), () => {});
    const answer = page.locator("#osr-tutor textarea").first();
    await answer.waitFor();
    await answer.tap();
    await page.evaluate(([h, s]) => window.keyboard(h, s), [KEYBOARD, shrink]);
    await page.waitForTimeout(100);
    const place = await page.evaluate(() => {
      const box = s => document.querySelector("#osr-tutor " + s).getBoundingClientRect();
      return { top: box(".osr-tt-top").top, bottom: box("textarea").bottom, room: visualViewport.height };
    });
    assert(place.top >= 0 && place.bottom <= place.room, "top row and answer box both above the keyboard " + JSON.stringify(place));
    assert.deepEqual(errors, []);
    await context.close();
    console.log("ok: keyboard that " + (shrink ? "shortens" : "covers") + " the page");
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
