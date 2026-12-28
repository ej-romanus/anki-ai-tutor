// The tutor when things don't go in order: closed while it is answering, and a question
// asked after it has judged the answer with automatic rating on.
// node tests/tutor_flow.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: file, contentType: "text/html" }) : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR?.mounts && OSR.win?.OSRTabs && window.OSRAI);
    await page.evaluate(() => {
      const col = new OSR.K.Col();
      col.d.settings = { autoSync: false, tutorAuto: false, tutorAutoRate: false };
      const deck = col.deckId("Biology", true);
      for (let i = 0; i < 6; i++) col.addNote("basic", ["Why is cell " + i + " small?", "Surface area to volume ratio"], deck, []);
      OSR.restore(col.d);
      OSRAI.isAISetup = () => true;
      window.asked = [];
      window.study = () => OSR.study(OSR.col.deckId("Biology"));
      study();
    });
    // The tutor's own module, with the AI replaced by answers the test gives.
    await page.waitForFunction(() => OSR.studyLab?.askTutor && OSR.review?.card);
    await page.evaluate(() => {
      OSR.studyLab.askTutor = (app, card, turns, opts) => new Promise((ok, no) => {
        asked.push({ turns: turns.map(t => t.text), ok });
        opts?.signal?.addEventListener("abort", () => no(new DOMException("stopped", "AbortError")));
      });
    });
    const answer = reply => page.evaluate(r => asked.at(-1).ok(r), reply);
    const asks = n => page.waitForFunction(k => asked.length === k, n);
    const said = page.locator(".osr-tt-cont-log .osr-msg.t:not(.busy)");
    const say = async text => { await page.locator("#osr-tutor textarea").fill(text); await page.keyboard.press("Enter"); };
    const good = { message: "Right.", done: true, grade: 3, depth: 2 };

    // Closed while the tutor is answering, then opened again: it answers what was said
    await page.keyboard.press("t");
    await asks(1); await answer({ message: "Why are cells small?" });
    await said.getByText("Why are cells small?").waitFor();
    await say("More surface for their volume");
    await asks(2);
    await page.locator("#osr-tutor .osr-tt-back").click();
    await page.keyboard.press("t");
    await asks(3);
    assert.equal(await page.evaluate(() => asked[2].turns.at(-1)), "More surface for their volume");
    assert.equal(await page.locator(".osr-tt-cont-log .osr-msg.s").count(), 1, "the answer isn't repeated");
    await answer(good);
    await page.locator(".osr-rb-btn.g3").waitFor();
    assert.equal(await said.count(), 2);

    // Automatic rating moves on by itself
    await page.evaluate(() => { OSR.settings().tutorAutoRate = true; });
    await page.locator(".osr-rb-btn.g3").click();
    await asks(4); await answer({ message: "Next one: why?" });
    await say("Ratio"); await asks(5); await answer(good);
    await asks(6); // the next card's first question
    assert.equal(await page.locator('[data-x="ratebar"]').isVisible(), false);

    // ... unless something is asked first: then the grade is there to press
    await answer({ message: "And this one?" });
    await say("Ratio"); await asks(7);
    await page.evaluate(r => {
      asked.at(-1).ok(r);
      return new Promise(ok => setTimeout(() => {
        const box = document.querySelector("#osr-tutor textarea");
        box.value = "But why does volume grow faster?";
        box.form.requestSubmit(); ok();
      }, 60));
    }, good);
    await asks(8); await answer({ message: "Because it goes up with the cube." });
    await page.locator(".osr-rb-btn.g3").waitFor();
    const before = await page.evaluate(() => OSR.col.d.revlog.length);
    await page.locator(".osr-rb-btn.g3").click();
    await asks(9);
    assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), before + 1);
    assert.deepEqual(errors, []);
    console.log("ok: the tutor answers after being closed, and a follow-up never strands a card");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
