// node tests/games_pack.browser.cjs "companion/dist/Socratic Review.html"
// The games are an optional pack: off and absent by default, downloaded into
// IndexedDB when Settings > Games turns them on, still there after a reload
// with no network, and importable from the .osrpack file. Set WEBKIT=1 to run
// in WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const zlib = require("node:zlib");

const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const packPath = path.join(path.dirname(file), "Socrates-Games-Pack.osrpack");
const pack = JSON.parse(zlib.gunzipSync(fs.readFileSync(packPath)).toString("utf8"));
assert.equal(pack.format, "socrates-games-pack");
let servePack = true, packHits = 0;
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname).slice(1);
  if (!p) { res.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(res); return; }
  if (servePack && pack.files[p]) { packHits++; res.writeHead(200).end(Buffer.from(pack.files[p], "base64")); return; }
  res.writeHead(404).end();
});

const blockedProbe = m => !!process.env.WEBKIT && /due to access control checks/.test(m);
server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    page.on("pageerror", e => { if (!blockedProbe(e.message)) errors.push(e.message); });
    page.setDefaultTimeout(15000);
    const origin = "http://127.0.0.1:" + server.address().port + "/";
    await page.route(/^https?:/, r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(origin);
    await page.waitForFunction(() => window.OSR && OSR.mounts && window.OSROnigiri);

    // 1. Off by default: no game code, no game buttons, no game files fetched.
    await page.waitForTimeout(900);
    let st = await page.evaluate(() => ({
      on: OSROnigiri.pack.on(), nook: !!OSROnigiri.nook,
      pills: OSR.win.document.querySelectorAll('[data-oni-go="nook"],[data-oni-go="hex"],[data-oni-go="mon"],[data-oni-go="kit"]').length,
      inline: document.querySelectorAll('script[data-oni-file^="oni/assets/games/nook"], script[data-oni-file="oni/modules/birthday.js"]').length,
      manifest: !!(window.OSR_GAMES_PACK && OSR_GAMES_PACK.files.length)
    }));
    assert.deepEqual(st, { on: false, nook: false, pills: 0, inline: 0, manifest: true }, "games are off and absent by default");
    assert.equal(packHits, 0, "nothing of the pack downloads while it is off");
    // A game opened while off offers the pack instead.
    await page.evaluate(() => OSROnigiri.openNook());
    await page.waitForFunction(() => /optional download/i.test((OSR.win.document.getElementById("oni-active-modal") || document.getElementById("oni-active-modal") || {}).textContent || ""));
    await page.evaluate(() => { const m = OSR.win.document.getElementById("oni-active-modal") || document.getElementById("oni-active-modal"); m.remove(); });

    // 2. Settings > Games: game pages hidden, the pack card downloads it.
    await page.evaluate(() => OSROnigiri.openSettingsPage("gamification"));
    await page.waitForFunction(() => OSR.win.document.querySelector(".osw-games-pack button"));
    const nav = await page.evaluate(() => [...OSR.win.document.querySelectorAll("[data-osw-page]")].map(b => b.dataset.oswPage));
    for (const id of ["nook_level", "onigimon", "hexagon_land", "bento_games", "addons"]) assert.ok(!nav.includes(id), id + " page is hidden while the pack is off");
    assert.ok(nav.includes("focus_dango") && nav.includes("pomodoro"), "kept tools stay in Settings");
    await page.evaluate(() => [...OSR.win.document.querySelectorAll(".osw-games-pack button")].find(b => /Download/.test(b.textContent)).click());
    // Done, or the card shows why not (its buttons come back).
    const got = await (await page.waitForFunction(() => (OSROnigiri.pack.on() && OSROnigiri.nook && OSROnigiri._games) ? "ok" :
      (() => { const c = OSR.win.document.querySelector(".osw-games-pack"); return c && c.querySelector("button:not(:disabled)") && !/Downloading/.test(c.textContent) && !/^Off\. Nook/.test(c.querySelector(".osw-row-desc").textContent) ? c.querySelector(".osw-row-desc").textContent : ""; })())).jsonValue();
    assert.equal(got, "ok", "download and turn on");
    assert.equal(packHits, pack.files ? Object.keys(pack.files).length : 0, "every pack file downloaded once");
    await page.waitForFunction(() => OSR.page === "settings" && OSR.win.document.querySelector('[data-osw-page="nook_level"]'));

    // The games work: a review earns Nook XP; Nook opens with its art.
    const xp = await page.evaluate(() => {
      const c = OSROnigiri.getConfig(); c.restaurant_level.enabled = true;
      const before = OSROnigiri.nook.getProgress().total_xp;
      OSROnigiri.onReview({ id: 1 }, 3, 4000);
      return [before, OSROnigiri.nook.getProgress().total_xp];
    });
    assert.ok(xp[1] > xp[0], "a Good review earns Nook XP: " + xp);
    await page.evaluate(() => OSROnigiri.openNook());
    await page.waitForFunction(() => { const d = OSR.win.document.getElementById("oni-active-modal") || document.getElementById("oni-active-modal"); return d && !/optional download/i.test(d.textContent) && d.textContent.length > 40; });
    await page.evaluate(() => (OSR.win.document.getElementById("oni-active-modal") || document.getElementById("oni-active-modal")).remove());
    await page.evaluate(() => OSR.go("decks", {}));
    await page.waitForFunction(() => OSR.win.document.querySelector('[data-oni-go="nook"]'));

    // 3. Reload with the network gone: the pack comes from this device.
    servePack = false;
    await page.reload();
    await page.waitForFunction(() => window.OSROnigiri && OSROnigiri.nook && OSROnigiri._games);
    const art = await page.evaluate(async () => {
      const u = OSROnigiri.assetUrl("oni/assets/games/nook.webp");
      const r = await fetch(u); const b = await r.blob();
      return { blob: u.startsWith("blob:"), type: b.type, size: b.size };
    });
    assert.ok(art.blob && art.size > 1000 && art.type === "image/webp", "game art is served from the stored pack: " + JSON.stringify(art));

    // 4. Turn off, remove, then import the pack file.
    await page.evaluate(() => OSROnigiri.pack.disable());
    assert.equal(await page.evaluate(() => OSROnigiri.pack.on()), false);
    await page.evaluate(() => OSROnigiri.pack.remove());
    assert.equal(await page.evaluate(() => OSROnigiri.pack.installed()), false);
    await page.reload();
    await page.waitForFunction(() => window.OSR && OSR.mounts && window.OSROnigiri);
    assert.equal(await page.evaluate(() => !!OSROnigiri.nook), false, "removed pack doesn't load");
    await page.evaluate(() => OSROnigiri.openSettingsPage("gamification"));
    await page.waitForFunction(() => OSR.win.document.querySelector('.osw-games-pack input[type="file"]'));
    const input = await page.evaluateHandle(() => OSR.win.document.querySelector('.osw-games-pack input[type="file"]'));
    await input.asElement().setInputFiles(packPath);
    await page.waitForFunction(() => OSROnigiri.pack.on() && OSROnigiri.nook);

    assert.deepEqual(errors, [], "no page errors");
    console.log("games pack: off by default, download, offline reload, turn off, remove and import all work");
  } finally {
    await browser.close();
    server.close();
  }
});
