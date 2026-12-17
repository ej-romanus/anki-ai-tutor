// Run with Playwright against a built companion page.
const { webkit, chromium } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 900, height: 700 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.route("**/*", route => route.request().url() === "https://socrates.test/"
      ? route.fulfill({path: process.argv[2], contentType:"text/html"}) : route.abort());
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs);
    await page.evaluate(() => {
      const c = OSR.col = new OSR.K.Col();
      c.d.settings = { tutorMode: "card" };
      const n = c.addNote("basic", ["Explain respiration", '<ol><li><b>Electron transport:</b> along carriers.</li><li><b>Pumping protons:</b> across the membrane.</li></ol><img src="bio.jpg">'], 1, []);
      OSR.mediaUrl = async () => null;
      window.prompts = [];
      OSR.ask = async p => { prompts.push(p); return { message: "This creates a gradient." }; };
      OSR.customSession(1, [c.cardsOf[n.id][0].id], true);
    });
    await page.waitForFunction(() => OSR.review?.card && OSR.win.document.querySelector("#qa"));

    const review =
      (await Promise.all(page.frames().map(async f => await f.locator("#qa").count() ? f : null))).find(Boolean);
    await review.evaluate(() => {
      const qa = document.querySelector("#qa");
      const range = document.createRange();
      range.selectNodeContents(qa);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      qa.click();
    });
    await review.locator(".osr-selection").waitFor({state:"visible"});
    assert.equal(await page.evaluate(() => OSR.review.state), "question");
    await page.keyboard.press("Escape");
    await page.evaluate(() => OSR.showAnswer());
    async function select() {
      await review.evaluate(() => {
        const labels = document.querySelectorAll("#qa li b");
        const r = document.createRange();
        r.setStart(labels[0].firstChild, 9);
        r.setEnd(labels[1].firstChild, 15);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      });
      await review.locator(".osr-selection").waitFor({state:"visible"});
    }
    await select();
    await page.keyboard.press("Escape");
    await review.locator(".osr-selection").waitFor({state:"hidden"});
    await select();
    await review.locator('[data-action="ask"]').click();
    const dialog = review.locator(".osr-modal");
    assert.match(await dialog.locator("blockquote").innerText(), /transport:.*carriers.*Pumping protons/s);
    await dialog.locator("textarea").fill("Why?");
    await dialog.locator("textarea").press("Enter");
    await dialog.getByText("This creates a gradient.").waitFor();
    await dialog.locator("textarea").fill("And then?");
    await dialog.getByText("Ask", {exact:true}).click();
    await dialog.locator(".osr-passage-chat p").nth(1).waitFor();
    assert.match(await page.evaluate(() => prompts[1]), /This creates a gradient/);
    await dialog.getByText("Close",{exact:true}).click();
    await select();
    await review.locator('[data-action="edit"]').click();
    await review.waitForFunction(() => document.activeElement.matches(".osr-fld") && getSelection().toString().includes("Pumping protons"));
    await page.keyboard.insertText("transfer");
    await dialog.getByText("Save",{exact:true}).click();
    const result = await page.evaluate(() => [OSR.review.state,OSR.col.note[OSR.review.card.nid].f,OSR.col.d.revlog.length]);
    assert.equal(result[0],"answer");
    assert.equal(result[1][0],"Explain respiration");
    assert.match(result[1][1],/transfer/);
    assert.match(result[1][1],/src="bio.jpg"/);
    assert.equal(result[2],0);
    assert.deepEqual(errors,[]);
    console.log("Selection, questions, follow-up and editing passed");
  } finally { await browser.close(); }
})();
