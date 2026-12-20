// Screenshot diff (blueprint 1C): photographs the same screens from two builds
// (a pull request's base and its head) and reports which ones changed, with a
// picture of each change. It reports and never fails: the a11y gate
// (tests/a11y.browser.cjs) is what fails CI on clipping, overlap and contrast.
//   node tests/visual_diff.browser.cjs base.html head.html out-dir
// Writes out-dir/<view>/<screen>-{base,head,diff}.png for each changed screen
// and out-dir/summary.md (also appended to $GITHUB_STEP_SUMMARY when set).
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const [baseHtml, headHtml, outDir = "visual-diff"] = process.argv.slice(2).map((p, i) => i < 2 ? path.resolve(p) : p);
const VIEWS = (process.env.VIEWS || "1280-light,1280-dark,834-light,390-light").split(",").map(v => { const [w, t] = v.split("-"); return [+w, t]; });
const CELL = "Object.keys(OSR.col.deck).find(k => /Cell/.test(OSR.col.deck[k].name)) || 1";
const SCREENS = [
  ["home", "OSR.go('home', {})"],
  ["review-front", "OSR.study(" + CELL + ")"],
  ["review-back", "OSR.study(" + CELL + ")", "OSR.win.pycmd('ans')"],
  ["add", "OSR.go('add', {})"], ["browse", "OSR.go('browse', {})"], ["stats", "OSR.go('stats', {})"],
  ["exam", "OSR.go('exam', {})"], ["reading", "OSR.go('reading', {})"], ["options", "OSR.go('options', {did: " + CELL + "})"],
  ["settings", "OSR.go('settings', {})"], ["appearance", "OSR.go('appearance', {})"],
];
// A pixel counts as changed when a channel moves by more than this (anti-aliasing noise stays under it).
const TOLERANCE = 32;

async function shoot(browser, html, width, theme) {
  const ctx = await browser.newContext({ viewport: { width, height: width > 900 ? 800 : width > 500 ? 1194 : 844 }, colorScheme: theme, reducedMotion: "reduce", hasTouch: width < 900 });
  const page = await ctx.newPage();
  await page.route("**/*", r => { const u = new URL(r.request().url()); return u.origin === "https://socrates.test" && u.pathname === "/" ? r.fulfill({ path: html, contentType: "text/html" }) : r.abort(); });
  // the same "random" for both builds, so shuffles and tips match (both run the same day)
  await page.addInitScript(() => {
    window.OSR_NO_AUTOSYNC = true;
    let seed = 7; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  });
  await page.goto("https://socrates.test/");
  await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.col, null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  const shots = {};
  for (const [screen, go, then] of SCREENS) {
    try {
      await page.evaluate(go); await page.waitForTimeout(900);
      if (then) { await page.evaluate(then); await page.waitForTimeout(500); }
      await page.mouse.move(0, 0);
      shots[screen] = await page.screenshot({ animations: "disabled", caret: "hide" });
    } catch (e) { shots[screen] = null; }
  }
  await ctx.close();
  return shots;
}

(async () => {
  const browser = await chromium.launch();
  const cmp = await (await browser.newContext()).newPage();
  const rows = [];
  let total = 0, changed = 0;
  try {
    for (const [width, theme] of VIEWS) {
      const view = width + "-" + theme;
      const base = await shoot(browser, baseHtml, width, theme), head = await shoot(browser, headHtml, width, theme);
      for (const [screen] of SCREENS) {
        total++;
        if (!base[screen] || !head[screen]) { rows.push([view, screen, base[screen] ? "head could not open" : "base could not open", ""]); continue; }
        if (base[screen].equals(head[screen])) continue;
        const res = await cmp.evaluate(async ([a, b, tol]) => {
          const load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
          const [ia, ib] = await Promise.all([load(a), load(b)]);
          const w = Math.max(ia.width, ib.width), h = Math.max(ia.height, ib.height);
          const data = img => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h); };
          const da = data(ia), db = data(ib), out = new ImageData(w, h);
          let n = 0;
          for (let i = 0; i < da.data.length; i += 4) {
            const d = Math.max(Math.abs(da.data[i] - db.data[i]), Math.abs(da.data[i + 1] - db.data[i + 1]), Math.abs(da.data[i + 2] - db.data[i + 2]));
            const g = (db.data[i] + db.data[i + 1] + db.data[i + 2]) / 3;
            if (d > tol) { n++; out.data.set([230, 30, 60, 255], i); } else out.data.set([g, g, g, 60], i);
          }
          const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").putImageData(out, 0, 0);
          return { n, pct: n / (w * h) * 100, png: n ? c.toDataURL("image/png") : "" };
        }, ["data:image/png;base64," + base[screen].toString("base64"), "data:image/png;base64," + head[screen].toString("base64"), TOLERANCE]);
        if (!res.n) continue;
        changed++;
        const dir = path.join(outDir, view); fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, screen + "-base.png"), base[screen]);
        fs.writeFileSync(path.join(dir, screen + "-head.png"), head[screen]);
        fs.writeFileSync(path.join(dir, screen + "-diff.png"), Buffer.from(res.png.split(",")[1], "base64"));
        rows.push([view, screen, res.pct.toFixed(2) + "% of pixels", view + "/" + screen + "-diff.png"]);
      }
    }
  } finally { await browser.close(); }
  const md = ["### Screenshot diff against the base branch", "",
    changed ? changed + " of " + total + " screen views look different. Download the **visual-diff** artifact to see base, head and diff pictures (changes in red)." : "No visual change in " + total + " screen views.", ""];
  if (rows.length) md.push("| View | Screen | Change | Picture |", "| --- | --- | --- | --- |", ...rows.map(r => "| " + r.join(" | ") + " |"), "");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "summary.md"), md.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join("\n") + "\n");
  console.log(md.join("\n"));
})().catch(e => { console.error(e); process.exit(1); });
