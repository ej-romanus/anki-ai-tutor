// Every button, link and field must really receive a tap. Opens each screen at
// phone and tablet sizes and fails when:
//   - a control still sits under something else (the bottom tab bar, a sticky
//     bar, an overlay) after the page is scrolled to bring it into view
//   - a bar pinned to the screen (Save / Cancel in deck options) is covered
//     where it is first drawn
//   - a control is smaller than 24 x 24 px (WCAG 2.2 AA, target size)
// It also saves deck options by tapping, with no scrolling, on each size.
//   node tests/tap_targets.browser.cjs "companion/dist/Socratic Review.html"
const { chromium, webkit } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");

const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const VIEWS = (process.env.VIEWS || "390x844,360x640,834x1194").split(",").map(v => v.split("x").map(Number));
const CELL = "Object.keys(OSR.col.deck).find(k => /Cell/.test(OSR.col.deck[k].name)) || 1";
const SCREENS = [
  ["home", "OSR.go('home', {})"], ["review-front", "OSR.study(" + CELL + ")"],
  ["review-back", "OSR.study(" + CELL + ")", "OSR.win.pycmd('ans')"],
  ["review-tutor", "OSR.col.d.settings.tutorOffline = true, OSR.study(" + CELL + ")", "OSR.win.OSRTabs.toggleTutor(true)"],
  ["add", "OSR.go('add', {})"], ["browse", "OSR.go('browse', {})"], ["stats", "OSR.go('stats', {})"],
  ["notebook", "OSR.go('stats', {view: 'notebook'})"], ["import", "OSR.go('import', {})"], ["notetypes", "OSR.go('notetypes', {})"],
  ["exam", "OSR.go('exam', {})"], ["reading", "OSR.go('reading', {})"], ["options", "OSR.go('options', {did: " + CELL + "})"],
  ["settings", "OSR.go('settings', {})"], ["profile", "OSR.go('profile', {})"], ["appearance", "OSR.go('appearance', {})"],
  ...["modes", "ai_tutor", "sync", "data_backup", "gamification", "reviewer"].map(s => ["settings-" + s, "OSROnigiri.openSettingsPage('" + s + "')"]),
];

// Runs in the page.
const CHECK = async () => {
  const W = OSR.win || window, d = W.document, out = [];
  const name = e => e.tagName.toLowerCase() + " «" + (e.getAttribute("aria-label") || e.textContent || e.placeholder || e.name || "").trim().replace(/\s+/g, " ").slice(0, 40) + "»";
  const shown = e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && (!e.checkVisibility || e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })); };
  const modal = [...d.querySelectorAll(".osr-modal, .osr-tutor.open, .osr-tutor:not([hidden])")].filter(shown).pop();
  const all = [...(modal || d).querySelectorAll("button, a[href], input, select, textarea, [role=button], summary")]
    .filter(e => shown(e) && !e.disabled && !e.closest("[inert], [aria-hidden=true]") && W.getComputedStyle(e).pointerEvents !== "none");
  // a label around (or for) a small box takes the tap for it
  const box = e => { const l = e.matches("input") && (e.matches("[type=checkbox], [type=radio], [type=file], [type=color]") || e.closest("label")?.children.length <= 2) && e.labels && e.labels[0]; return l && shown(l) ? l : e; };
  const hit = e => {
    const b = box(e), r = b.getBoundingClientRect();
    const x = Math.max(1, Math.min(W.innerWidth - 1, r.left + r.width / 2)), y = r.top + r.height / 2;
    if (y < 0 || y > W.innerHeight || r.right < 0 || r.left > W.innerWidth) return "off";
    const t = d.elementFromPoint(x, y);
    return !t || t === b || b.contains(t) || t.contains(e) && (t === e.labels?.[0] || t.closest("label")) ? "" : name(t.closest("button, a, [class]") || t);
  };
  const pinned = e => { for (let p = e; p && p !== d.body; p = p.parentElement) if (/sticky|fixed/.test(W.getComputedStyle(p).position)) return true; return false; };
  for (const e of all) if (pinned(e)) { const by = hit(e); if (by && by !== "off") out.push("covered before scrolling: " + name(e) + " by " + by); }
  for (const e of all) {
    box(e).scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const by = hit(e);
    if (by) out.push((by === "off" ? "cannot be scrolled into view: " + name(e) : "covered: " + name(e) + " by " + by));
    // the box itself, or an invisible hit area drawn around it
    const b = box(e), r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const reach = (dx, dy) => { const t = d.elementFromPoint(cx + dx, cy + dy); return t === b || b.contains(t); };
    if ((r.width < 23.5 && !(reach(-11, 0) && reach(11, 0)) || r.height < 23.5 && !(reach(0, -11) && reach(0, 11))) && !(e.tagName === "A" && e.closest("p, small, li"))) out.push("too small: " + name(e) + " " + Math.round(r.width) + "x" + Math.round(r.height));
  }
  return [...new Set(out)];
};

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const failures = []; let checked = 0;
  try {
    await Promise.all(VIEWS.map(async ([width, height]) => {
      const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      page.on("pageerror", e => { if (!/access control checks/.test(e.message)) failures.push(width + ": script error " + e.message.slice(0, 160)); });
      await page.route(/^https?:/, r => new URL(r.request().url()).href === "https://socrates.test/" ? r.fulfill({ path: target, contentType: "text/html" }) : r.abort());
      await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
      await page.goto("https://socrates.test/");
      await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.col);
      await page.waitForTimeout(1200);
      for (const [screen, go, then] of SCREENS) {
        await page.evaluate(go + ", 0"); await page.waitForTimeout(700);
        if (then) { await page.evaluate(then + ", 0"); await page.waitForTimeout(600); }
        for (const p of await page.evaluate(CHECK)) failures.push(screen + " @ " + width + ": " + p);
        checked++;
      }
      // deck options: change a limit, tap Save where it is drawn, and it must stick
      const did = await page.evaluate(CELL);
      const open = async () => { await page.evaluate(d => { OSR.go("home", {}); OSR.go("options", { did: d }); }, did); await page.waitForTimeout(700); };
      await open();
      await page.getByLabel(/New cards\/day/i).first().fill("37");
      const b = await page.getByRole("button", { name: "Save", exact: true }).first().boundingBox();
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(600);
      await open();
      const v = await page.getByLabel(/New cards\/day/i).first().inputValue();
      if (v !== "37") failures.push("options @ " + width + ": tapping Save lost the change (" + v + ")");
      await ctx.close();
    }));
  } finally { await browser.close(); }
  if (failures.length) { console.error(failures.join("\n")); console.error(failures.length + " problems"); process.exit(1); }
  console.log("tap targets: every control on " + checked + " screen views can be tapped, and deck options save on each size");
})().catch(e => { console.error(e); process.exit(1); });
