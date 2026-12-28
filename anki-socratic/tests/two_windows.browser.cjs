// The app open in two tabs shares one browser copy. Neither may undo what the other saved,
// and a document the Claude account refused is sent again.
// node tests/two_windows.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const errors = [];
  const newContext = async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    await context.route("**/*", r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: file, contentType: "text/html" }) : r.abort());
    await context.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    return context;
  };
  const open = async context => {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.message));
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR?.mounts && OSR.col && OSRStore.S.mode !== "pending");
    return page;
  };
  const saved = page => page.waitForFunction(() => !OSRStore.pending());
  const look = page => page.evaluate(() => ({
    reviews: OSR.col.d.revlog.length,
    notes: OSR.col.d.notes.map(n => n.f[0]).filter(f => /^(one|two|side)/.test(f)).sort(),
  }));
  const add = (page, front) => page.evaluate(f => { OSR.col.addNote("basic", [f, "x"], OSR.col.deckId("Shared"), []); OSR.save(true); }, front);
  const grade = async (page, times) => {
    await page.evaluate(() => OSR.study(OSR.col.deckId("Shared")));
    for (let i = 0; i < times; i++) {
      await page.getByRole("button", { name: /^Show answer/ }).click();
      await page.keyboard.press("3");
    }
    await saved(page);
  };
  try {
    const context = await newContext();
    const first = await open(context);
    await first.evaluate(() => {
      const col = new OSR.K.Col();
      col.d.settings = { autoSync: false };
      const deck = col.deckId("Shared", true);
      for (let i = 0; i < 12; i++) col.addNote("basic", ["card " + i, "answer " + i], deck, []);
      OSR.restore(col.d);
    });
    await saved(first);
    const second = await open(context);
    assert.equal((await look(second)).reviews, 0);

    // Five cards graded in one tab, then work in the other
    await grade(first, 5);
    await second.evaluate(() => window.dispatchEvent(new Event("focus")));
    await second.waitForFunction(() => OSR.col.d.revlog.length === 5);
    await second.getByText("Updated with your changes from another window.").waitFor();
    assert.equal(await second.evaluate(() => document.body.inert), false);
    await grade(second, 1);
    await add(second, "two");
    await saved(second);

    // Back in the first, mid-review: it stays in the review with the new state
    await first.evaluate(() => window.dispatchEvent(new Event("focus")));
    await first.waitForFunction(() => OSR.col.d.revlog.length === 6 && OSR.col.d.notes.some(n => n.f[0] === "two") && OSR.page === "review" && OSR.review?.card);
    assert.deepEqual((await look(first)).notes, ["two"]);

    // A window left behind can't write at all, even when nothing told it to look
    await add(first, "one");
    await saved(first);
    await second.evaluate(() => { OSR.col.touch(); OSRStore.saveAll(OSR.col); });
    await second.waitForFunction(() => OSR.col.d.notes.some(n => n.f[0] === "one"));
    const fresh = await open(context);
    assert.deepEqual(await look(fresh), { reviews: 6, notes: ["one", "two"] });
    assert.equal(await fresh.evaluate(() => new Set(OSR.col.d.revlog.map(r => r.id)).size), 6);
    // Safari tells other windows about localStorage late: the database itself refuses
    await fresh.evaluate(() => {
      const get = Storage.prototype.getItem, was = localStorage.getItem("osr-saved-by");
      Storage.prototype.getItem = function (k) { return k === "osr-saved-by" ? was : get.call(this, k); };
      window.hear = () => { Storage.prototype.getItem = get; };
    });
    await add(first, "two late");
    await saved(first);
    await fresh.evaluate(() => { OSR.col.touch(); OSRStore.saveAll(OSR.col); });
    await fresh.waitForFunction(() => OSR.col.d.notes.some(n => n.f[0] === "two late"));
    await fresh.evaluate(() => hear());
    const last = await open(context);
    assert.deepEqual(await look(last), { reviews: 6, notes: ["one", "two", "two late"] });
    await last.close();
    // Alone, a window never re-reads its own saves
    await add(fresh, "side");
    await saved(fresh);
    assert.equal(await fresh.evaluate(async () => {
      const mine = OSR.col;
      window.dispatchEvent(new Event("focus"));
      await new Promise(r => setTimeout(r, 500));
      return OSR.col === mine && !mine.retired && !document.body.inert;
    }), true);
    // Not even when localStorage says someone else saved and the database says not
    await fresh.evaluate(() => { localStorage.setItem("osr-saved-by", "ghost.1"); window.mine = OSR.col; });
    await add(fresh, "side two");
    await fresh.waitForFunction(() => !OSRStore.pending() && !OSRStore.outdated() && !document.body.inert);
    assert.equal(await fresh.evaluate(() => OSR.col === mine), true);
    const alone = await open(context);
    assert.deepEqual((await look(alone)).notes, ["one", "side", "side two", "two", "two late"]);
    await context.close();

    // Closed while the database is still saving: an answer, and the new card it was for, come back
    const slow = await newContext(), closing = await open(slow);
    await closing.evaluate(() => {
      const col = new OSR.K.Col();
      col.d.settings = { autoSync: false };
      const deck = col.deckId("Shared", true);
      for (let i = 0; i < 4; i++) col.addNote("basic", ["card " + i, "answer " + i], deck, []);
      OSR.restore(col.d);
    });
    await saved(closing);
    // from here no save finishes, however long the page stays open
    const stall = page => page.evaluate(() => {
      const start = IDBDatabase.prototype.transaction;
      IDBTransaction.prototype.commit = () => {};
      IDBDatabase.prototype.transaction = function (names, mode) {
        const tx = start.apply(this, arguments);
        if (mode === "readwrite") (function hold() { tx.objectStore("docs").get("none").onsuccess = hold; })();
        return tx;
      };
    });
    const noted = page => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("osr-noted:")).length);
    assert.equal(await noted(closing), 0, "nothing is kept once the database has it");
    await stall(closing);
    const question = async page => {
      await page.evaluate(() => OSR.study(OSR.col.deckId("Shared")));
      await page.getByRole("button", { name: /^Show answer/ }).click();
    };
    await question(closing);
    await closing.evaluate(() => {
      OSRStore.save(OSR.col); // another save is waiting: the answer doesn't wait with it
      OSR.answer(3);
    });
    assert.equal(await noted(closing), 1);
    await closing.close();
    const back = await open(slow);
    assert.equal((await look(back)).reviews, 1);
    assert.equal(await back.evaluate(() => OSR.col.d.cards.filter(c => c.reps).length), 1, "the card's new schedule came back too");
    assert.equal(await noted(back), 0);
    // and it is in the database now, once
    await back.reload();
    await back.waitForFunction(() => window.OSR?.mounts && OSR.col);
    assert.equal((await look(back)).reviews, 1);

    // An answer that was undone stays undone
    await question(back);
    await back.evaluate(() => OSR.answer(3));
    await saved(back);
    await back.waitForFunction(() => !Object.keys(localStorage).some(k => k.startsWith("osr-noted:")));
    await stall(back);
    await back.evaluate(() => { OSR.undo(); OSR.showAnswer(); OSR.answer(3); OSR.undo(); });
    await back.close();
    const undone = await open(slow);
    assert.equal((await look(undone)).reviews, 1);
    assert.equal(await undone.evaluate(() => OSR.col.d.cards.filter(c => c.reps).length), 1);
    await undone.reload();
    await undone.waitForFunction(() => window.OSR?.mounts && OSR.col);
    assert.equal((await look(undone)).reviews, 1);

    // If another window has saved since, its work stands
    const other = await open(slow);
    await stall(undone);
    await question(undone);
    await undone.evaluate(() => OSR.answer(3));
    const kept = await undone.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("osr-noted:")));
    await undone.close();
    await add(other, "side");
    await other.waitForFunction(() => !OSRStore.pending() && !OSRStore.outdated() && !document.body.inert);
    await other.evaluate(([k, v]) => localStorage.setItem(k, v), kept);
    const after = await open(slow);
    assert.deepEqual(await look(after), { reviews: 1, notes: ["side"] });
    assert.equal(await noted(after), 0);
    await slow.close();

    // The Claude account refuses a save twice: it is sent again, and the warning goes
    const account = await newContext();
    await account.addInitScript(() => {
      window.docs = {}; window.refuse = 0; window.sent = 0;
      const doc = id => ({ set: async v => { sent++; if (refuse > 0) { refuse--; throw new Error("unavailable"); } docs[id] = v; }, delete: async () => { delete docs[id]; } });
      const collection = () => ({ doc, get: async () => ({ docs: Object.entries(docs).map(([id, v]) => ({ id, data: () => v })) }) });
      Object.defineProperty(window, "claudeUse", { get: () => async what => what === "db" ? { collection } : what === "user" ? { id: async () => "u" } : null, set() {} });
    });
    const page = await open(account);
    assert.equal(await page.evaluate(() => OSRStore.S.mode), "db");
    await page.evaluate(() => { OSR.col.addNote("basic", ["mine", "x"], 1, []); refuse = 2; OSR.settings().dailyGoal = 77; OSR.col.touch(); OSR.save(true); });
    await page.waitForFunction(() => OSRStore.S.error);
    assert.match(await page.evaluate(() => OSR.storageNote()), /Couldn't save/);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForFunction(() => docs.meta?.settings.dailyGoal === 77 && !OSRStore.S.error, null, { timeout: 25000 });
    assert.equal(await page.evaluate(() => OSR.storageNote()), "Saved to your account");
    assert.deepEqual(errors, []);
    console.log("ok: two windows keep each other's work, refused saves are sent again");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
