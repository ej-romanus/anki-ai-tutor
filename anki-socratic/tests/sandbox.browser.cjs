// Tutor sandbox (Exam practice > Tutor sandbox): chosen decks and sources reach
// the AI and unticked ones don't, long sources are searched, PDFs are read, a
// Browse selection carries over, and nothing there changes the schedule.
//   node tests/sandbox.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const assert = require("node:assert/strict");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    p.on("pageerror", e => { if (!/access control checks/.test(e.message)) errors.push(e.message); });
    p.setDefaultTimeout(8000);
    await p.route(/^https?:/, r => r.abort());
    await p.addInitScript(() => {
      window.OSR_NO_AUTOSYNC = true;
    });
    await p.goto(pathToFileURL(path.resolve(process.argv[2] || "companion/dist/Socratic Review.html")).href);
    await p.waitForFunction(() => window.OSR?.ready);
    await p.evaluate(() => {
      const c = new OSR.K.Col(); c.d.settings = { autoSync: false };
      for (let i = 0; i < 8; i++) c.addNote("basic", ["Question " + i, "Answer " + i], 1, ["tag" + i]);
      OSR.restore(c.d);
    });
    await p.waitForTimeout(700);
    const mock = () => p.evaluate(() => {
      window.calls = [];
      OSR.ask = async q => { calls.push(q); return calls.length % 2 ? { question: "What is a membrane made of?", topic: "Membranes", answer: "", rating: null } : { answer: "Close: lipids and proteins [1]", rating: 3, question: "" }; };
    });
    const openSandbox = async () => { await p.evaluate(() => OSR.go("exam")); await p.getByText("Tutor sandbox", { exact: true }).first().click(); await p.locator("[data-start]").waitFor(); };
    const paste = async (name, text) => {
      await p.locator('[data-atab="paste"]').click();
      await p.locator("[data-pname]").fill(name); await p.locator("[data-ptext]").fill(text);
      await p.locator("[data-addpaste]").click();
      await p.locator(".osr-sb-srcname", { hasText: name }).waitFor();
    };
    const last = () => p.evaluate(() => calls.at(-1));

    // sources: one left out, one far too long to send whole
    await mock(); await openSandbox();
    await paste("Private", "private unselected source");
    await paste("Cells", "A cell has a membrane. ".repeat(5000) + " Zephyrin is the rare marker.");
    await p.locator(".osr-sb-srcrow", { hasText: "Private" }).locator("input").uncheck();
    const pdf = process.env.WEBKIT ? null : await p.pdf();
    if (pdf) {
      await p.locator('[data-atab="file"]').click();
      await p.setInputFiles("[data-files]", { name: "lesson.pdf", mimeType: "application/pdf", buffer: pdf });
      await p.waitForFunction(() => OSR.col.d.sources.some(s => s.name === "lesson.pdf" && /sandbox/i.test(s.text)));
    }
    await p.locator("[data-focus]").fill("What is Zephyrin?");
    await p.locator("[data-start]").click();
    await p.locator(".osr-sb-question").waitFor();
    const first = await last();
    assert.ok(first.includes("rare marker"), "the matching passage of a long source is sent");
    assert.ok(!first.includes("private unselected"), "an unticked source is not sent");
    assert.ok(first.length < 60000, "the long source is not sent whole: " + first.length);

    // answer, and see the rating and reply
    await p.locator("[data-ans]").fill("Lipids"); await p.locator("[data-ans]").press("Enter");
    await p.locator(".space-answer").waitFor();
    assert.match(await p.locator(".space-answer").textContent(), /lipids and proteins/);
    assert.ok((await last()).includes("Lipids"));

    // a Browse selection opens the sandbox on just those cards
    await mock();
    await p.evaluate(() => OSR.go("browse"));
    await p.locator(".osr-cards tr[data-id] input").nth(1).check();
    await p.locator("[data-b=tutor]").click();
    await p.waitForTimeout(500);
    if (await p.locator("[data-start]").count()) await p.locator("[data-start]").click();
    await p.waitForFunction(() => calls.length);
    const pick = await last();
    assert.ok(pick.includes("Answer 1") && !pick.includes("Answer 3"), "only the selected card is sent");
    assert.equal(await p.evaluate(() => OSR.col.d.revlog.length), 0, "no reviews were recorded");
    assert.deepEqual(errors, []);
    console.log("tutor sandbox: sources, long text, PDF, answers and Browse selection work");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
