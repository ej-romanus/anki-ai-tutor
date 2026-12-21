// Automatic backups (js/store.js): the daily copy, the copy made before the
// collection is replaced, restoring one after a reload, and thinning old ones.
//   node tests/backups.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");
const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");

(async () => {
  // A normal profile, as people have. In a private window Chromium 153 on Linux closes itself
  // when a stored folder is read back (seen on GitHub's machines, with no app code involved).
  const view = { viewport: { width: 1280, height: 900 } };
  const browser = process.env.WEBKIT ? await webkit.launch() : await chromium.launchPersistentContext("", view);
  try {
    const page = await (process.env.WEBKIT ? await browser.newContext(view) : browser).newPage();
    const errors = [];
    page.on("pageerror", e => { if (!/access control checks/.test(e.message)) errors.push(e.message); });
    await page.route(/^https?:/, r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: target, contentType: "text/html" }) : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    const open = async () => { await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.col && !document.querySelector("#boot:not([hidden]):not(.out)")); };
    const saved = () => page.waitForFunction(() => !OSRStore.pending());
    await page.goto("https://socrates.test/"); await open();

    // a collection with one review saved as a small overlay record
    await page.evaluate(() => {
      const c = new OSR.K.Col(); c.d.settings = { autoSync: false };
      for (let i = 0; i < 40; i++) c.addNote("basic", ["Question " + i, "Answer " + i], 1, []);
      OSR.restore(c.d);
    });
    await page.waitForTimeout(500); await saved();
    await page.evaluate(() => { OSR.study(1); }); await page.waitForTimeout(500);
    await page.evaluate(() => { OSR.showAnswer(); OSR.answer(3); });
    assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), 1);
    await saved();
    assert.equal(await page.evaluate(() => OSRStore.backup("")), true, "the first copy of the day: " + await page.evaluate(() => OSRTrace.slice(-3).join("; ")));
    assert.equal(await page.evaluate(() => OSRStore.backup("")), false, "one daily copy only");

    // delete everything from Settings, reload, and get it all back
    await page.evaluate(() => OSROnigiri.openSettingsPage("data_backup"));
    await page.locator('[data-x="autoBackups"] li button').first().waitFor();
    await page.locator('[data-x="reset"]').click();
    await page.locator(".osr-modal input").fill("DELETE");
    await page.getByRole("button", { name: "Delete everything" }).click();
    await page.waitForFunction(() => OSR.col.d.notes.length === 0);
    await saved();
    await page.reload(); await open();
    assert.equal(await page.evaluate(() => OSR.col.d.notes.length), 0);
    await page.evaluate(() => OSROnigiri.openSettingsPage("data_backup"));
    const rows = page.locator('[data-x="autoBackups"] li');
    await rows.first().locator("button").waitFor();
    assert.match(await rows.first().textContent(), /Before starting over/);
    await rows.first().locator("button").click();
    await page.locator(".osr-modal").getByRole("button", { name: "Restore", exact: true }).click();
    await page.waitForFunction(() => OSR.col.d.notes.length === 40);
    assert.equal(await page.evaluate(() => OSR.col.d.revlog.length), 1, "the review came back too");
    await saved();
    await page.reload(); await open();
    assert.deepEqual(await page.evaluate(() => [OSR.col.d.notes.length, OSR.col.d.revlog.length]), [40, 1]);

    // a folder on the computer gets the day's file too, and only its own old files go
    if (!process.env.WEBKIT) {
      await page.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Backups", { create: true });
        for (let i = 10; i < 26; i++) { const w = await (await dir.getFileHandle("neurogenesis-2026-01-" + i + ".json", { create: true })).createWritable(); await w.write("{}"); await w.close(); }
        const w = await (await dir.getFileHandle("essay.txt", { create: true })).createWritable(); await w.write("mine"); await w.close();
        window.showDirectoryPicker = async () => dir;
        OSROnigiri.openSettingsPage("data_backup");
      });
      await page.getByRole("button", { name: "Also save to a folder…" }).click();
      await page.getByRole("button", { name: "Stop saving there" }).waitFor();
      const got = await page.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Backups"), names = [];
        for await (const n of dir.keys()) names.push(n);
        names.sort();
        const last = names.filter(n => /^neuro/.test(n)).pop(), data = JSON.parse(await (await (await dir.getFileHandle(last)).getFile()).text());
        return { names, kind: data.kind, notes: data.col.notes.length, again: await OSRStore.toFolder(OSR.col) };
      });
      assert.equal(got.names.length, 15, got.names.join()); assert.ok(got.names.includes("essay.txt"), "other files are left alone");
      assert.deepEqual([got.kind, got.notes, got.again], ["osr-backup", 40, false]);
      await page.getByRole("button", { name: "Stop saving there" }).click();
      await page.getByRole("button", { name: "Also save to a folder…" }).waitFor();
    }

    // old copies are thinned: a week of daily ones, then one a week, nothing past five weeks
    const kept = await page.evaluate(() => { const now = Date.now(); return OSRStore.keepBackups(Array.from({ length: 60 }, (_, i) => ({ at: now - i * 864e5, why: "" })), now).map(b => Math.round((now - b.at) / 864e5)); });
    assert.deepEqual(kept.slice(0, 7), [0, 1, 2, 3, 4, 5, 6]);
    assert.ok(kept.length >= 10 && kept.length <= 12 && Math.max(...kept) <= 35, kept.join());
    assert.deepEqual(errors, []);
    console.log("backups: daily copy, delete and restore, reload and thinning all work");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
