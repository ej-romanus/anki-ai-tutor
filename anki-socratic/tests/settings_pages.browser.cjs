// node tests/settings_pages.browser.cjs "companion/dist/Socratic Review.html"
// Every Onigiri settings page shows its Socrates controls, whether Settings
// was opened from the sidebar, from Profile or from Appearance: no page may
// show an empty Socrates section. Set WEBKIT=1 to run in WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const server = http.createServer((req, res) => {
  if (new URL(req.url, "http://x").pathname !== "/") { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", "text/html");
  fs.createReadStream(file).pipe(res);
});

// WebKit reports a blocked cross-origin request (the AnkiConnect probe to
// localhost:8765, which the tests block) as a page error; it is not an app error.
const blockedProbe = m => !!process.env.WEBKIT && /due to access control checks/.test(m);
server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    page.on("pageerror", e => { if (!blockedProbe(e.message)) errors.push(e.message); });
    page.setDefaultTimeout(6000);
    const origin = "http://127.0.0.1:" + server.address().port + "/";
    await page.route(/^https?:/, r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(origin);
    await page.waitForFunction(() => window.OSR && OSR.mounts);
    const D = () => page.evaluate(() => OSR.page);
    // Wait for a page id to be selected and report its Socrates slots.
    const state = () => page.evaluate(() => {
      const d = OSR.win.document, active = d.querySelector(".osw-nav [data-osw-page].is-active, [data-osw-page].is-active");
      const slots = [...d.querySelectorAll(".osw-socrates-slot")].filter(s => s.getClientRects().length);
      return { tab: OSR.page, page: active && active.dataset.oswPage, slots: slots.length, empty: slots.filter(s => !s.textContent.trim()).length };
    });
    async function open(where) { await page.evaluate(w => OSR.go(w, {}), where); await page.waitForFunction(w => OSR.page === w && OSR.win.document.querySelector(".osw-nav [data-osw-page].is-active, [data-osw-page].is-active"), where); }
    async function click(id) {
      await page.evaluate(id => OSR.win.document.querySelector('[data-osw-page="' + id + '"]').click(), id);
      await page.waitForFunction(id => { const a = OSR.win.document.querySelector('[data-osw-page].is-active'); return a && a.dataset.oswPage === id && OSR.win.document.querySelector(".osw-socrates-slot"); }, id);
      await page.waitForTimeout(50);
      return state();
    }
    const pages = { ai_tutor: "settings", studying_fsrs: "settings", sync: "settings", data_backup: "settings", app_updates: "settings", profile: "profile", appearance: "appearance" };
    for (const start of ["settings", "profile", "appearance"]) {
      for (const [id, tab] of Object.entries(pages)) {
        await open(start);
        const s = await click(id);
        assert.equal(s.tab, tab, `from ${start}, ${id} opens in ${tab}`);
        assert.equal(s.empty, 0, `from ${start}, ${id} has no empty Socrates section`);
        assert.ok(s.slots > 0, `from ${start}, ${id} shows its Socrates controls`);
      }
    }
    // Translations and themes are gzip-packed in the single file: they still load.
    const packed = await page.evaluate(async () => {
      const O = window.OSROnigiri, fr = await O.loadJson("oni/assets/i18n/fr-FR.json"), th = await O.loadJson("oni/assets/themes.json");
      return { fr: Object.keys(fr).length, themes: Object.keys(th).length };
    });
    assert.ok(packed.fr > 100 && packed.themes > 5, JSON.stringify(packed));
    // Settings itself opens on one of its own pages.
    await open("profile");
    await open("settings");
    assert.equal((await state()).tab, "settings");
    assert.deepEqual(errors, []);
    console.log("Passed settings pages from Settings, Profile and Appearance");
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.close(); }
});
