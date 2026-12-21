// The page's policy: markup that slips past the sanitizer can't run code, every
// button that used to rely on an inline handler still works, and trusted
// scripted cards keep their own handlers inside their isolated frame.
//   node tests/card_code.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const assert = require("node:assert/strict");

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    p.setDefaultTimeout(8000);
    await p.route(/^https?:/, r => r.abort());
    const blocked = [];
    await p.exposeFunction("sawBlocked", d => { blocked.push(d); });
    await p.addInitScript(() => {
      window.OSR_NO_AUTOSYNC = true;
      document.addEventListener("securitypolicyviolation", e => window.sawBlocked(e.effectiveDirective + " " + (e.sample || "")));
    });
    await p.goto(pathToFileURL(path.resolve(process.argv[2] || "companion/dist/Socratic Review.html")).href);
    await p.waitForFunction(() => window.OSR?.ready);
    const deck = (scripts, front) => p.evaluate(([on, f]) => {
      const c = new OSR.K.Col(); c.d.settings = { autoSync: false, cardScripts: on, tutorOffline: true };
      c.addNote("basic", [f, "Back one"], 1, []); c.addNote("basic", ["Second", "Back two"], 1, []);
      OSR.restore(c.d);
    }, [scripts, front]).then(() => p.waitForTimeout(700));
    const page = name => p.waitForFunction(n => document.documentElement.dataset.page === n, name);

    // the app's own buttons, clicked for real
    await deck(false, "First");
    await p.evaluate(() => OSR.study(1)); await page("review");
    await p.locator(".osr-show").click();
    await p.locator(".ba-rv-ease-3").click();
    await p.waitForFunction(() => OSR.col.d.revlog.length === 1);
    await p.getByRole("button", { name: "Ask the tutor" }).click();
    await p.waitForFunction(() => OSRTabs.tutorOpen());
    await p.evaluate(() => OSRTabs.toggleTutor(false));
    await p.getByRole("button", { name: "More options" }).click();
    await p.keyboard.press("Escape");
    await p.getByRole("button", { name: "Back to decks" }).click();
    await p.waitForFunction(() => document.documentElement.dataset.page !== "review");
    await p.evaluate(() => OSR.go("settings"));
    await p.waitForTimeout(500);
    await p.evaluate(() => { OSRTabs._.modal('<h2>Test</h2><button type="button" data-do="close">Close</button>'); });
    await p.locator("[data-do=close]").click();
    await p.waitForFunction(() => !document.querySelector("[data-do=close]"));
    assert.deepEqual(blocked, [], "the app itself never needs an inline handler");

    // a handler that got past the sanitizer does nothing
    await p.evaluate(() => { const d = document.createElement("div"); d.innerHTML = '<img src="data:," onerror="window.pwned=1"><b id="slip" onclick="window.pwned=1">x</b>'; document.body.append(d); d.querySelector("b").click(); });
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.pwned), undefined, "an inline handler ran in the app's page");
    assert.ok(blocked.length, "the policy reported it");

    // scripted cards, once trusted: static and later-added handlers both work
    await deck(true, '<button id="a" onclick="this.textContent=\'static ran\'">a</button><div id="b"></div><script>document.getElementById("b").innerHTML = "<button id=c onclick=\\"this.textContent=\'added ran\'\\">c</button>";</script>');
    await p.evaluate(() => { OSR.study(1); }); await page("review");
    const f = p.frameLocator('iframe[title="Interactive card"]');
    await f.locator("#a").click(); assert.equal(await f.locator("#a").textContent(), "static ran");
    await f.locator("#c").click(); assert.equal(await f.locator("#c").textContent(), "added ran");
    console.log("card code: inline handlers are refused, the app's buttons and trusted cards work");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
