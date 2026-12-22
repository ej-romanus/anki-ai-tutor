// Settings > Sync in the Mac and Windows apps: AnkiWeb sign-in first, AnkiConnect and the
// Anki file under Advanced, no AnkiMCP. A page opened in a browser keeps every method.
//   node tests/desktop_sync.browser.cjs "companion/dist/Socratic Review.html"
const { webkit, chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const ORIGIN = "http://127.0.0.1:18765";
const METHODS = '[data-x="syncMethod"]';

// Opens the page as one kind of app, with a stand-in for the bridge's /api/anki/* routes and AnkiConnect.
async function open(browser, kind, { settings = {}, bridge = {}, ankiConnect = false, width = 1280 } = {}) {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const seen = { calls: [], paths: [], errors: [] };
  const state = Object.assign({ available: true, loggedIn: false }, bridge);
  page.on("pageerror", (e) => seen.errors.push(e.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.port === "8765" || url.pathname === "/api/ankiconnect") {
      if (!ankiConnect) return route.abort();
      const { action } = JSON.parse(route.request().postData());
      return json({ error: null, result: action === "version" ? 6 : action === "deckNamesAndIds" ? { Default: 1 } : [] });
    }
    if (url.origin !== ORIGIN) return route.abort();
    seen.paths.push(url.pathname);
    if (url.pathname === "/") return route.fulfill({ path: target, contentType: "text/html" });
    if (url.pathname === "/api/anki/status") return json({ ok: true, available: state.available, loggedIn: state.loggedIn, user: state.loggedIn ? "me@example.invalid" : "" });
    if (url.pathname === "/api/anki/login") { state.loggedIn = true; return json({ ok: true, loggedIn: true }); }
    if (url.pathname === "/api/anki/call") {
      const { tool } = JSON.parse(route.request().postData());
      seen.calls.push(tool);
      if (tool === "pull_meta") return json({ decks: [], models: [], configs: [], noteIds: [], cardCount: 0 });
      if (tool === "pull_notes") return json({ notes: [] });
      if (tool === "pull_revlog") return json({ revlog: [] });
      return json({ status: "Synced with AnkiWeb", notes: 0, cards: 0 });
    }
    return json({ error: "Not found" }, 404);
  });
  await page.addInitScript((k) => {
    window.OSR_NO_AUTOSYNC = true;
    const handler = { postMessage: () => Promise.resolve({}) };
    if (k === "mac") window.webkit = { messageHandlers: { socrates: handler, providerSetup: handler } };
    if (k === "windows") window.osrWindowsSetup = handler;
  }, kind);
  await page.goto(ORIGIN + "/");
  await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs && OSR.sync);
  await page.evaluate(async (s) => {
    Object.assign(OSR.settings(), s);
    await OSR.sync.connect();
    OSR.go("settings", { onigiriPage: "sync" });
  }, settings);
  await page.locator(METHODS).waitFor({ state: "attached" });
  return { page, seen, context };
}
const values = (page) => page.locator(METHODS + " option").evaluateAll((o) => o.map((x) => x.value));
const panelText = (page) => page.locator(".osr-sync-methods").evaluate((n) => n.closest("section").textContent);

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    for (const kind of ["mac", "windows"]) {
      const { page, seen, context } = await open(browser, kind);
      assert.deepEqual(await values(page), ["auto", "ankiconnect", "colpkg"], kind + ": methods on offer");
      assert(!(await panelText(page)).includes("AnkiMCP"), kind + ": AnkiMCP is gone");
      assert(!/your server|Cloud VM/i.test(await panelText(page)), kind + ": no server wording");
      await page.locator('[data-x="baUser"]').waitFor();
      assert(await page.locator(METHODS).isHidden(), kind + ": other methods start folded away");
      assert(await page.locator('[data-x="ankiweb"]').isHidden(), kind + ": the AnkiConnect-only tick box is hidden");
      assert(await page.locator('[data-x="syncnow"]').isHidden(), kind + ": signing in comes before syncing");
      assert(!(await page.evaluate(() => (OSR.win.document || document).body.innerText)).includes("AnkiMCP"));
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, kind + "-signin.png") });

      // Not signed in, Anki closed: Sync says where to sign in, and doesn't open the file window
      const err = await page.evaluate(() => OSR.sync.run({}).then(() => "", (e) => e.message));
      assert.match(err, /Sign in to AnkiWeb/);
      assert.equal(await page.locator(".osr-modal input[type=file]").count(), 0);

      await page.locator('[data-x="baUser"]').fill("me@example.invalid");
      await page.locator('[data-x="baPass"]').fill("pw");
      await page.locator('[data-x="baIn"]').click();
      await page.getByText("Signed in as me@example.invalid").first().waitFor();
      await page.waitForFunction(() => OSR.sync.backend === "bridge-anki" && OSR.sync.state === "on" && !OSR.sync.busy);
      assert(!seen.paths.some((p) => p.startsWith("/api/mcp/")), kind + ": never asks for AnkiMCP");

      // "Sync now" reaches AnkiWeb even with the AnkiConnect tick box off
      await page.waitForFunction(() => !OSR.sync._running);
      seen.calls.length = 0;
      await page.evaluate(() => OSR.sync.run({ ankiweb: false }));
      assert(seen.calls.includes("sync_down") && seen.calls.includes("sync"), kind + ": " + seen.calls);

      // Advanced: picking AnkiConnect shows its panel and tick box, and is kept
      await page.evaluate(() => OSR.go("settings", { onigiriPage: "sync" }));
      await page.locator('[data-x="syncnow"]').waitFor();
      await page.waitForTimeout(500); // the page's fade-in
      await page.locator('[data-x="syncAdvanced"] > summary').click();
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, kind + "-advanced.png") });
      await page.locator(METHODS).selectOption("ankiconnect");
      await page.locator('[data-x="ankiConnectUrl"]').waitFor();
      assert(await page.locator('[data-x="ankiweb"]').isVisible());
      assert.equal(await page.evaluate(() => OSR.sync.mode()), "ankiconnect");
      assert.deepEqual(seen.errors, []);
      await context.close();
    }

    // Someone who had AnkiMCP chosen: AnkiWeb when signed in, else Anki on this computer; the cards stay
    for (const [opts, backend] of [[{ bridge: { loggedIn: true } }, "bridge-anki"], [{ ankiConnect: true }, "ankiconnect"]]) {
      const { page, context } = await open(browser, "mac", { settings: { syncMethod: "ankimcp" }, ...opts });
      assert.equal(await page.evaluate(() => OSR.sync.backend), backend);
      assert.equal(await page.evaluate(() => OSR.sync.state), "on");
      assert.equal(await page.locator(METHODS).inputValue(), "auto");
      assert(await page.evaluate(() => OSR.col.d.cards.length) > 0);
      await context.close();
    }

    // No Anki on this Mac: say what to install, not how to set up a server
    {
      const { page, context } = await open(browser, "mac", { bridge: { available: false }, width: 390 });
      await page.locator('[data-x="baStatus"]', { hasText: "Install Anki" }).waitFor();
      assert(!/setup-cloud-vm/.test(await panelText(page)));
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "mac-no-anki-narrow.png") });
      await context.close();
    }

    // The page in a browser (the Tailscale server) keeps every method
    {
      const { page, seen, context } = await open(browser, "browser", { settings: { syncMethod: "ankimcp" } });
      assert.deepEqual(await values(page), ["auto", "bridge-anki", "colpkg", "ankimcp", "ankiconnect"]);
      assert.equal(await page.evaluate(() => OSR.sync.mode()), "ankimcp");
      assert(await page.locator(METHODS).isVisible());
      assert(seen.paths.includes("/api/mcp/status"));
      await context.close();
    }
    console.log("Mac and Windows sync settings passed");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
