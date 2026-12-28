// Speak mode: the tutor asks out loud, listens, takes the answer when the student
// stops, rates the card and goes on to the next, with nothing to press. The AI, the
// voice and the microphone's words are stand-ins.
// node tests/speak_mode.browser.cjs "companion/dist/Socratic Review.html"
// SHOTS=dir also saves pictures of each state.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => { if (!/access control checks/.test(e.message)) errors.push(e.message); });
    await page.route("**/*", r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: file, contentType: "text/html" }) : r.abort());
    await page.addInitScript(() => {
      window.OSR_NO_AUTOSYNC = true;
      // a voice that says what the test lets it finish
      window.spoken = [];
      window.SpeechSynthesisUtterance = function (t) { this.text = t; };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
        getVoices: () => [], cancel() {}, addEventListener() {}, removeEventListener() {},
        speak(u) { if (u.text.trim()) { spoken.push(u.text); setTimeout(() => u.onend(), window.slowVoice || 20); } } } });
      // a microphone that hears what the test says
      window.webkitSpeechRecognition = window.SpeechRecognition = function () {
        this.start = () => { window.ear = this; window.opened = (window.opened || 0) + 1; setTimeout(() => this.onstart && this.onstart(), 0); };
        this.stop = () => { if (window.ear !== this) return; window.ear = null; setTimeout(() => this.onend && this.onend(), 0); };
      };
      window.hear = (text, done) => { const r = [{ transcript: text }]; r.isFinal = !!done; ear.onresult({ resultIndex: 0, results: [r] }); };
    });
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR?.mounts && OSR.win?.OSRTabs && window.OSRAI && OSR.voice);
    await page.evaluate(() => {
      const col = new OSR.K.Col();
      col.d.settings = { autoSync: false, tutorAuto: false, tutorAutoRate: false };
      const deck = col.deckId("Biology", true);
      for (let i = 0; i < 3; i++) col.addNote("basic", ["Why is cell " + i + " small?", "Surface area to volume ratio"], deck, []);
      OSR.restore(col.d);

      OSRAI.isAISetup = () => true;
      window.asked = [];
      OSR.study(OSR.col.deckId("Biology"));
    });
    await page.waitForFunction(() => OSR.studyLab?.askTutor && OSR.review?.card);
    await page.evaluate(() => {
      OSR.studyLab.askTutor = (app, card, turns) => new Promise((ok, no) => { asked.push({ turns: turns.map(t => t.text), voice: turns.map(t => !!t.voice), prompt: app.tutorPrompt(card, turns), ok, no }); });
    });
    const answer = reply => page.evaluate(r => asked.at(-1).ok(r), reply);
    const asks = n => page.waitForFunction(k => asked.length === k, n);
    const mode = m => page.waitForFunction(m => document.querySelector(".osr-talk").dataset.mode === m, m);
    const shot = async n => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, n + ".png") }); };
    const orb = page.locator(".osr-talk-orb"), line = () => page.locator(".osr-talk-words").textContent();

    await page.keyboard.press("t");
    await asks(1); await answer({ message: "Why are cells small?" });
    await shot("before");
    // Turned on: it says the question that is already there, then listens
    await page.locator(".osr-talk-go").click();
    await mode("listening");
    assert.deepEqual(await page.evaluate(() => spoken), ["Why are cells small?"]);
    assert.equal(await page.locator("#osr-tutor textarea").isVisible(), false);
    await page.evaluate(() => hear("because of the surface area"));
    assert.equal(await line(), "because of the surface area");
    await shot("listening");
    // The student stops talking: it is sent, as spoken words, and the tutor thinks
    await page.evaluate(() => { hear("because of the surface area", true); ear.stop(); });
    await asks(2); await mode("thinking");
    await shot("thinking");
    const sent = await page.evaluate(() => ({ turns: asked[1].turns, voice: asked[1].voice, aloud: /read aloud/.test(asked[1].prompt) }));
    assert.deepEqual(sent, { turns: ["Why are cells small?", "because of the surface area"], voice: [false, true], aloud: true });
    // Its next question is said, and it listens again by itself
    await page.evaluate(() => { window.slowVoice = 400; });
    await answer({ message: "Go on. Which ratio?" });
    await mode("speaking"); await shot("speaking"); await mode("listening");
    await page.evaluate(() => { window.slowVoice = 20; hear("surface area to volume", true); ear.stop(); });
    await asks(3);
    // Judged: rated with nothing pressed, and the next card's question follows
    const before = await page.evaluate(() => OSR.col.d.revlog.length);
    await answer({ message: "Right.", done: true, grade: 3, depth: 2 });
    await asks(4);
    assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), before + 1);
    assert.equal(await page.evaluate(() => OSR.col.d.revlog.at(-1).ease), 3);
    await answer({ message: "Next. Why divide?" });
    await mode("listening");
    assert.deepEqual(await page.evaluate(() => spoken.slice(-2)), ["Next.", "Why divide?"]);

    // "Say that again" and "stop" are for the app, not the tutor
    await page.evaluate(() => { hear("Can you say that again?", true); ear.stop(); });
    await page.waitForFunction(() => spoken.filter(x => x === "Why divide?").length === 2);
    await mode("listening");
    await page.evaluate(() => { hear("Stop.", true); ear.stop(); });
    await mode("held"); await shot("paused");
    assert.equal(await page.evaluate(() => asked.length), 4);
    assert.equal(await page.evaluate(() => window.ear), null, "the microphone is off");
    await orb.click(); await mode("listening");

    // Saying nothing is thinking time, not an answer
    await page.waitForTimeout(1050);
    const opened = await page.evaluate(() => { const n = opened; ear.stop(); return n; });
    await page.waitForFunction(n => window.opened === n + 1, opened);
    assert.equal(await page.evaluate(() => asked.length), 4);
    // Tapping sends at once; tapping while it speaks cuts it short
    await page.evaluate(() => hear("because diffusion is slow", true));
    await orb.click(); await asks(5);
    await page.evaluate(() => { window.slowVoice = 3000; });
    await answer({ message: "How slow is it over a millimetre?" });
    await mode("speaking"); await orb.click(); await mode("listening");
    await page.evaluate(() => { window.slowVoice = 20; });
    // "I don't know" asks for a hint
    await page.locator(".osr-talk [data-k=hint]").click(); await asks(6);
    assert.match(await page.evaluate(() => asked[5].turns.at(-1)), /I don't know/);
    // A failure waits for a tap, then asks again
    await page.evaluate(() => asked.at(-1).no(new Error("boom")));
    await mode("held"); assert.match(await line(), /couldn’t answer/);
    await orb.click(); await asks(7); await answer({ message: "Think of a cube." });
    await mode("listening");
    // Out of sight: off
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await mode("held"); assert.equal(await page.evaluate(() => window.ear), null);
    // Back to typing, and closing the tutor, end it
    await page.locator(".osr-talk [data-k=end]").click();
    assert.equal(await page.locator("#osr-tutor textarea").isVisible(), true);
    assert.equal(await page.evaluate(() => OSR.voice.talking), false);
    await page.locator(".osr-talk-go").click(); await mode("listening");
    await page.locator("#osr-tutor .osr-tt-back").click();
    assert.deepEqual(await page.evaluate(() => [OSR.voice.talking, window.ear]), [false, null]);
    // The header's buttons stay apart on every phone, with Feedback among them
    await page.keyboard.press("t");
    for (const width of [430, 390, 375, 360]) {
      await page.setViewportSize({ width, height: 800 });
      if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/head-" + width + ".png", clip: { x: 0, y: 0, width, height: 160 } });
      const gap = await page.evaluate(() => {
        const box = e => e.getBoundingClientRect(), back = box(document.querySelector("#osr-tutor .osr-tt-back"));
        return Math.min(...[...document.querySelectorAll("#osr-tutor .osr-tt-top-right > *")].map(box).filter(b => b.width && b.top < back.bottom && b.bottom > back.top).map(b => b.left - back.right));
      });
      if (process.env.SHOTS) console.log(width, gap);
      assert.ok(gap >= 0, "the way back is covered at " + width + ": " + gap);
    }
    // Without speak mode the rating is still the student's
    assert.equal(await page.evaluate(() => !!OSR.settings().tutorAutoRate), false);
    assert.deepEqual(errors, []);
    console.log("ok: speak mode asks, listens, sends, rates and goes on, and stops when told to");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
