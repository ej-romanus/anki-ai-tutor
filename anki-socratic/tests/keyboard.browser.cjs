// Studying without a mouse or without seeing the screen: a deck studied from the
// keyboard alone, every card announced to screen readers, focus always visible,
// and no text cut off at 320 px wide or at 200 % zoom (WCAG 1.4.4, 1.4.10, 2.4.7, 4.1.3).
//   node tests/keyboard.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const assert = require("node:assert/strict");
const url = pathToFileURL(path.resolve(process.argv[2] || "companion/dist/Socratic Review.html")).href;

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const open = async (width, height) => {
    const p = await browser.newPage({ viewport: { width, height } });
    await p.route(/^https?:/, r => r.abort());
    await p.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await p.goto(url); await p.waitForFunction(() => window.OSR?.ready); await p.waitForTimeout(1000);
    return p;
  };
  try {
    // 640 x 400 is what a 1280 x 800 window has left at 200 % zoom
    for (const [w, h] of [[320, 700], [640, 400]]) {
      const p = await open(w, h);
      for (const screen of ["home", "browse", "stats", "add", "settings", "exam", "import", "notetypes", "appearance", "review"]) {
        await p.evaluate(s => { if (s === "review") OSR.study(Object.keys(OSR.col.deck).find(k => OSR.col.queue(k).list.length)); else OSR.go(s, {}); }, screen);
        await p.waitForTimeout(450);
        const cut = await p.evaluate(() => {
          const W = innerWidth, bad = [];
          for (const e of document.querySelectorAll("body *")) {
            const r = e.getBoundingClientRect();
            if (!r.width || !r.height || ![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || r.right <= W + 2 && r.left >= -2 || getComputedStyle(e).visibility === "hidden") continue;
            let a = e.parentElement; while (a && !/auto|scroll/.test(getComputedStyle(a).overflowX)) a = a.parentElement;
            if (!a) bad.push(e.className + ": " + e.textContent.trim().slice(0, 30));
          }
          if (document.documentElement.scrollWidth > W + 1) bad.push("the page scrolls sideways");
          return bad;
        });
        assert.deepEqual(cut, [], screen + " at " + w + " px");
      }
      await p.close();
    }

    const p = await open(1280, 800);
    if (!process.env.WEBKIT) { // WebKit's Tab skips buttons unless the system setting is on
      const hidden = [];
      for (let i = 0; i < 40; i++) {
        await p.keyboard.press("Tab");
        const d = await p.evaluate(() => { const e = document.activeElement, c = getComputedStyle(e); return e === document.body ? null : { name: (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 40), ring: c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0 || c.boxShadow !== "none" }; });
        if (d && !d.ring) hidden.push(d.name);
      }
      assert.deepEqual(hidden, [], "keyboard focus is visible on every stop");
    }
    await p.evaluate(() => {
      const c = new OSR.K.Col(); c.d.settings = { autoSync: false };
      for (let i = 1; i <= 3; i++) c.addNote("basic", ["Question " + i, "Answer " + i], 1, []);
      OSR.restore(c.d);
    });
    await p.waitForTimeout(600);
    await p.evaluate(() => { document.activeElement.blur(); OSR.study(1); });
    const said = () => p.locator("#osr-say").textContent();
    for (let i = 1; i <= 3; i++) {
      await p.waitForFunction(n => document.querySelector("#osr-say")?.textContent === "Question " + n, i);
      await p.keyboard.press("Space");
      await p.waitForFunction(() => OSR.review.state === "answer");
      assert.equal(await said(), "Answer " + i);
      await p.keyboard.press("4");
      await p.waitForFunction(n => OSR.col.d.revlog.length === n, i);
    }
    console.log("keyboard: three cards studied and announced, focus visible, nothing cut off at 320 px or 200 %");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
