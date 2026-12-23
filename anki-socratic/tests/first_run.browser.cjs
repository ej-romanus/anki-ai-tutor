// Someone new opens the tutor with no AI set up: on the web page, in the iPad app and in
// the Mac or Windows window. Cancel is asked once, every window can start without AI, and
// nothing says "connected" or "enabled" unless it is.
// node tests/first_run.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");

(async () => {
  const server = http.createServer((q, r) => {
    if (q.url.startsWith("/api/")) { r.statusCode = 404; return r.end("{}"); }
    r.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(r);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const errors = [];
  async function open(url, init, size) {
    const page = await (await browser.newContext({ viewport: size || { width: 1280, height: 800 } })).newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => { if (!/fetch|load failed|access control/i.test(e.message)) errors.push(e.message); });
    await page.route(u => /^https?:$/.test(u.protocol) && u.port !== String(server.address().port), r => r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    if (init) await page.addInitScript(init);
    await page.goto(url);
    await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs && window.OSRAI);
    await page.getByRole("button", { name: "Start 20 min" }).click();
    await page.getByText("Show answer").first().waitFor();
    await page.keyboard.press("t");
    return page;
  }
  const reply = async (page, text) => {
    const said = page.locator(".osr-tt-cont-log .osr-msg.t:not(.busy)"), before = await said.count();
    const box = page.locator("textarea:visible").last();
    await box.fill(text); await box.press("Enter");
    await page.waitForFunction(n => document.querySelectorAll(".osr-tt-cont-log .osr-msg.t:not(.busy)").length > n, before);
    return said.last().textContent();
  };
  const settings = page => page.evaluate(() => { const s = OSR.settings(); return { offline: !!s.tutorOffline, setup: !!s.aiSetupDone, on: s.aiEnabledProviders || [] }; });
  const url = pathToFileURL(file).href;
  try {
    // The iPad app
    const native = () => {
      window.keys = {}; window.answer = null;
      window.webkit = { messageHandlers: { socratesNative: { async postMessage(m) {
        if (m.op === "keys") { if (m.action === "set") keys[m.provider] = true; if (m.action === "clear") delete keys[m.provider]; return { providers: { ...keys } }; }
        if (m.op === "http") return m.url.endsWith("/models") && window.goodKey ? { status: 200, body: '{"data":[]}' }
          : window.goodKey ? new Promise(() => {}) : { status: 401, body: '{"error":{"message":"Incorrect API key provided"}}' };
        return {};
      } } } };
    };
    let page = await open(url, native, { width: 390, height: 844 });
    await page.locator(".osr-modal [data-ios-dismiss]").click();
    await page.getByText("Offline tutor (no AI connected)").waitFor();
    await reply(page, "potassium"); await reply(page, "sodium");
    assert.equal(await page.locator(".osr-modal [data-ios-dismiss]").count(), 0, "Cancel is not asked again after every answer");
    await page.locator('[data-x="close"].osr-tt-back').click();
    await page.keyboard.press("t");
    await page.context().close();

    page = await open(url, native, { width: 390, height: 844 });
    await page.locator('.osr-modal [data-x="noAI"]').click();
    await page.getByText("Offline tutor (no AI connected)").waitFor();
    assert.equal((await settings(page)).offline, true);
    // a way back to an AI, from inside the tutor
    await page.locator(".osr-tt-connect").click();
    await page.locator(".osr-modal [data-ios-api]").click();
    const box = page.locator(".osr-modal [data-key-p=chatgpt]");
    await box.waitFor();
    assert(await page.locator(".osr-modal [data-key-p=claude]").isHidden(), "only the ticked provider asks for a key");
    const save = page.locator('.osr-modal [data-x="save"]');
    await save.click();
    await page.getByText("Paste an API key for ChatGPT").waitFor();
    assert.equal((await settings(page)).setup, false, "no key: not enabled");
    await box.fill("sk-wrong"); await save.click();
    await page.getByText("accept that key").waitFor();
    assert.deepEqual([(await settings(page)).setup, await page.evaluate(() => keys)], [false, {}], "a refused key is not kept");
    await page.evaluate(() => { window.goodKey = true; });
    await box.fill("sk-right"); await save.click();
    await page.waitForFunction(() => OSR.settings().aiSetupDone);
    assert.deepEqual(await settings(page), { offline: false, setup: true, on: ["chatgpt"] }, "connecting an AI ends the tutor without AI");
    // an answer that never comes says so, and can be stopped
    await page.getByText("Still thinking").waitFor({ timeout: 20000 });
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByText("Stopped.").waitFor();
    console.log("iPad: cancel once, start without AI, keys checked, slow answers explained");
    await page.context().close();

    // The web page, opened as a file
    page = await open(url);
    await page.locator('.osr-modal [data-way="more"]').click();
    await page.getByText("Not running yet.").waitFor();
    await page.locator(".osr-modal [data-pcheck=claude]").check();
    await page.locator('.osr-modal [data-x="save"]').click();
    await page.getByText("Nothing is connected yet.").waitFor();
    assert.equal((await settings(page)).setup, false);
    await page.locator('.osr-modal [data-x="noAI"]').click();
    await page.getByText("Offline tutor (no AI connected)").waitFor();
    assert.match(await reply(page, "The membrane lets potassium through much more easily than sodium"), /How deep/, "the first card takes an answer in plain words");
    await page.context().close();

    // "Judge meaning too" reaches the tutor
    page = await open(url);
    await page.locator('.osr-modal [data-way="none"]').click();
    await page.getByText("Offline tutor (no AI connected)").waitFor();
    await page.evaluate(() => { const M = OSR.studyLab.meaning; M.on = () => true; M.judge = async () => ({ same: 0.99, sameLow: 0.99, clash: 0 }); });
    assert.match(await reply(page, "Those ions leak out freely while it is quiet"), /means the same as the card/);
    console.log("Web page: honest about the connection, plain answers accepted, meaning check used");
    await page.context().close();

    // The Mac or Windows window
    page = await open("http://127.0.0.1:" + server.address().port + "/", () => { window.osrWindowsSetup = { postMessage: async m => m.action === "models" ? [] : true }; });
    await page.getByText("Claude needs a paid plan").waitFor();
    await page.locator('.osr-modal [data-x="noAI"]').click();
    await page.getByText("Offline tutor (no AI connected)").waitFor();
    await page.locator(".osr-tt-connect").click();
    await page.locator(".osr-modal [data-prov=claude]").last().click();
    await page.waitForFunction(() => OSR.settings().aiSetupDone);
    assert.deepEqual(await settings(page), { offline: false, setup: true, on: ["claude"] });
    console.log("Mac and Windows: start without AI, then connect one from the tutor");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
