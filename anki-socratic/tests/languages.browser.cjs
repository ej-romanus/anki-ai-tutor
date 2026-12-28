// Language switcher: every language table parses and keeps the English placeholders,
// and switching language changes the sidebar, Settings and the open screen, then
// switching back restores the English text exactly.
//   node tests/languages.browser.cjs "companion/dist/Socratic Review.html"
const { webkit, chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const i18nDir = path.join(__dirname, "..", "claude-app", "oni", "assets", "i18n");

// 1. The tables themselves
const codes = ["es-ES", "fr-FR", "de-DE", "pt-BR", "ja-JP", "zh-CN", "ko-KR"];
const holes = s => (s.match(/\{\w+\}/g) || []).sort().join(",");
let phrases = null;
for (const code of codes) {
  const ui = JSON.parse(fs.readFileSync(path.join(i18nDir, code + ".json"), "utf8")).__ui;
  assert.ok(ui && Object.keys(ui).length > 800, code + " has the interface phrases");
  if (!phrases) phrases = Object.keys(ui).sort().join("\n");
  assert.equal(Object.keys(ui).sort().join("\n"), phrases, code + " has the same phrases as the others");
  for (const [en, out] of Object.entries(ui)) {
    assert.ok(out && out.trim(), code + ": empty translation for " + en);
    assert.equal(holes(out), holes(en), code + ": placeholders differ for " + en);
  }
}

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://socrates.test") return route.abort();
      return url.pathname === "/" ? route.fulfill({ path: target, contentType: "text/html" }) : route.abort();
    });
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR && OSR.mounts && window.OSROnigiri, null, { timeout: 15000 });
    await page.waitForTimeout(800);

    const sidebar = () => page.evaluate(() => [...document.querySelectorAll(".ba-side-l-text")].map(n => n.textContent.trim()).filter(Boolean).join("|"));
    const screenText = () => page.evaluate(() => ((OSR.win && OSR.win.document) || document).body.innerText);
    const setLang = name => page.evaluate(async l => {
      const O = window.OSROnigiri; O.getConfig().language = l; O.save();
      await O.ensureTranslations(); O.applyTranslations(document);
    }, name);

    const english = await sidebar();
    assert.match(english, /Browse/);

    await setLang("Deutsch");
    await page.waitForFunction(() => /Durchsuchen/.test(document.body.innerText));
    assert.match(await sidebar(), /Durchsuchen/, "sidebar switches to German");

    // a screen opened after switching is translated too
    await page.evaluate(() => OSROnigiri.openSettingsPage("modes"));
    await page.waitForFunction(() => /Lernfokus/i.test(((OSR.win && OSR.win.document) || document).body.innerText), null, { timeout: 10000 });
    assert.match(await screenText(), /Ruhig/, "Modes page in German");

    await setLang("日本語");
    await page.evaluate(() => OSR.go("stats"));
    await page.waitForFunction(() => /統計|復習/.test(((OSR.win && OSR.win.document) || document).body.innerText), null, { timeout: 10000 });

    // the study screen: translated, and in a narrow window its rating buttons stay inside it
    await page.setViewportSize({ width: 375, height: 667 });
    for (const [name, words] of [["Deutsch", ["Nochmal", "Schwer", "Gut", "Einfach"]], ["Français", ["À revoir", "Difficile", "Correct", "Facile"]]]) {
      await setLang(name);
      await page.evaluate(() => { const d = OSR.col.deckId("Narrow", true); OSR.col.addNote("basic", ["Front side", "Back side"], d, []); OSR.study(d); });
      await page.waitForSelector(".osr-show", { state: "visible" });
      await page.keyboard.press("Space");
      await page.waitForFunction(w => (document.querySelector(".ba-rv-ease-1") || {}).dataset?.word === w, words[0]);
      const row = await page.evaluate(() => [...document.querySelectorAll(".ba-rv-ease-key")].map(b => { const r = b.getBoundingClientRect(); return { word: b.dataset.word, drawn: getComputedStyle(b, "::before").content, inside: r.left >= 0 && r.right <= innerWidth && b.scrollWidth <= b.clientWidth + 1 }; }));
      assert.deepEqual(row.map(b => b.word), words);
      assert.ok(row.every(b => b.inside && b.drawn === `"${b.word}"`), name + " rating buttons: " + JSON.stringify(row));
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    await setLang("English (Default)");
    await page.evaluate(() => OSR.go("home"));
    await page.waitForTimeout(800);
    assert.equal(await sidebar(), english, "English comes back exactly");
    assert.deepEqual(errors, []);
    console.log("languages: PASS");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
