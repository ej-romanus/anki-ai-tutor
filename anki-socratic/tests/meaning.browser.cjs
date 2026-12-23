// node tests/meaning.browser.cjs "companion/dist/Socratic Review.html"
// The offline tutor's meaning check (js/meaning.js): off until turned on, says so
// when there is no internet, refuses a changed download, and stays usable by words.
// REAL=1 downloads the pinned runner and the model and marks the test cards in the
// browser (.github/workflows/answer-check.yml). WEBKIT=1 runs in WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const cards = f => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", f + ".json"), "utf8"));
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(r); });

server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage(), real = !!process.env.REAL;
    page.setDefaultTimeout(real ? 240000 : 20000);
    let cdn = "abort";
    if (!real) await page.route(/^https:/, r => cdn === "changed" && /jsdelivr/.test(r.request().url())
      ? r.fulfill({ body: "alert(1)", headers: { "access-control-allow-origin": "*" } }) : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto("http://127.0.0.1:" + server.address().port + "/");
    await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.studyLab && OSR.studyLab.meaning);
    assert.equal(await page.evaluate(() => OSR.studyLab.meaning.on()), false, "nothing downloads until it is turned on");

    await page.evaluate(() => OSR.go("settings", {}));
    await page.locator("[data-osw-page=ai_tutor]").first().click();
    const box = page.locator("[data-meaning]"), line = () => page.locator("[data-meaning-status]").textContent();
    await box.waitFor({ state: "attached" });
    // the switch is drawn by its label
    const press = () => page.locator("label:has([data-meaning])").click();
    await press();
    if (!real) {
      await page.waitForFunction(() => /needs the internet/.test(document.querySelector("[data-meaning-status]").textContent));
      assert.equal(await box.isChecked(), false, "stays off when it couldn't download");
      cdn = "changed";
      await press();
      await page.waitForFunction(() => /didn't match/.test(document.querySelector("[data-meaning-status]").textContent));
      assert.equal(await page.evaluate(() => OSR.studyLab.meaning.on()), false);
      cdn = "abort";
      // on, but the model can't load: the words still mark the answer
      const said = await page.evaluate(async () => {
        const O = OSR, S = O.studyLab; S.meaning.turn(true);
        return S.meaning.judge("a", "b");
      });
      assert.equal(said, null);
      console.log("meaning: off by default, explains itself offline, refuses a changed download");
      return;
    }
    await page.waitForFunction(() => /^Ready|need|failed|couldn't/i.test(document.querySelector("[data-meaning-status]").textContent), null, { polling: 500 });
    assert.match(await line(), /^Ready/);
    // the tutor itself loads with Review
    await page.addScriptTag({ path: path.join(__dirname, "../claude-app/js/offline_tutor.js") });
    const score = list => page.evaluate(async list => {
      const O = OSR, S = O.studyLab, out = { good: 0, goodOf: 0, refused: 0, wrongOf: 0, misses: [], slipped: [], ms: 0 };
      const col = new O.K.Col(); col.d.settings = {};
      for (const [q, a, right, wrong] of list) {
        const n = col.addNote("basic", [q, a], 1, []), card = col.cardsOf[n.id][0];
        const ok = async t => { S.offlineReset(); const t0 = performance.now(), m = (await S.offlineReply(col, card, t, [{ who: "s", text: t }])).message; out.ms = Math.max(out.ms, performance.now() - t0); return /How deep/.test(m); };
        for (const t of right) { out.goodOf++; if (await ok(t)) out.good++; else out.misses.push(a + " | " + t); }
        for (const t of wrong) { out.wrongOf++; if (await ok(t)) out.slipped.push(a + " | " + t); else out.refused++; }
      }
      return out;
    }, list);
    for (const f of process.env.WEBKIT ? ["offline_answers_final"] : ["offline_answers_final", "offline_answers_unseen", "offline_answers"]) {
      const words = await page.evaluate(() => OSR.studyLab.meaning.turn(false)) && await score(cards(f));
      await page.evaluate(() => { OSR.studyLab.meaning.turn(true); return OSR.studyLab.meaning.prepare(); });
      const r = await score(cards(f));
      console.log(f + ": words alone " + words.good + "/" + words.goodOf + " good accepted, " + words.refused + "/" + words.wrongOf + " wrong refused; with the model " + r.good + "/" + r.goodOf + " and " + r.refused + "/" + r.wrongOf + "; slowest answer " + Math.round(r.ms) + " ms");
      console.log("  not accepted:\n    " + r.misses.join("\n    ") + "\n  wrongly accepted:\n    " + r.slipped.join("\n    "));
      assert.ok(r.good / r.goodOf >= 0.8 && r.refused / r.wrongOf >= 0.95, f + " got worse");
    }
  } finally { await browser.close(); server.close(); }
});
