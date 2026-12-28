// Uses the packaged Windows app the way a person does: opens Socrates.exe, studies, adds a card,
// closes the window, opens it again and finds the card. Playwright talks to the app's own page
// through WebView2's debugging port.
//   node tests/real_apps/windows.cjs <folder with Socrates.exe> <folder for pictures>
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const [dir, out] = process.argv.slice(2).map(p => path.resolve(p));
const PORT = 9333;
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });

/** What the desktop shows, for when the app's page can't be reached. */
async function look() {
  const ps = script => { try { return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }); } catch (e) { return String(e.message).slice(0, 400); } };
  console.log("bridge:", await fetch("http://127.0.0.1:18765/").then(r => r.status, e => e.message));
  console.log("debugging port:", await fetch(`http://127.0.0.1:${PORT}/json`).then(r => r.text(), e => e.message));
  console.log(ps("Get-Process | Where-Object MainWindowTitle | Format-Table Id,ProcessName,MainWindowTitle | Out-String -Width 200"));
  console.log(ps("Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Select-Object -First 1 -ExpandProperty CommandLine"));
  ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(out, "desktop.png")}')`);
}

// GitHub's Windows machines run everything as administrator, where WebView2 ignores settings
// from outside the app, so the app is started as an ordinary user, as people start it.
const pid = () => { try { return +execFileSync("powershell", ["-NoProfile", "-Command", "(Get-Process Socrates -ErrorAction SilentlyContinue | Select-Object -First 1).Id"], { encoding: "utf8" }); } catch { return 0; } };
async function open() {
  execFileSync("reg", ["add", "HKCU\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments", "/v", "Socrates.exe", "/t", "REG_SZ", "/d", `--remote-debugging-port=${PORT}`, "/f"]);
  spawn("runas", ["/trustlevel:0x20000", path.join(dir, "Socrates.exe")], { stdio: "inherit",
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` } });
  const t0 = Date.now();
  for (;;) {
    if (Date.now() - t0 > 60000) { await look(); throw new Error("The app's page never opened"); }
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
    const page = browser && browser.contexts()[0].pages().find(p => p.url().startsWith("http://127.0.0.1:18765"));
    if (page) {
      page.setDefaultTimeout(20000);
      await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs, null, { timeout: 60000 });
      return { browser, page, ms: Date.now() - t0 };
    }
    if (browser) await browser.close();
    await sleep(500);
  }
}

// Closes the window as its X button does, so the app saves and stops its bridge itself.
async function close({ browser }) {
  await browser.close();
  execFileSync("taskkill", ["/PID", String(pid())]);
  for (let i = 0; pid(); i++) { assert(i < 30, "The app didn't close"); await sleep(500); }
}

(async () => {
  let run = await open(), { page } = run;
  console.log("opened in", run.ms, "ms");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const shot = name => page.screenshot({ path: path.join(out, name + ".png") });
  const button = name => page.getByRole("button", { name }).first();
  await shot("0-tour");
  await button("Skip").click(); // the one-minute tour, on the first start only
  await shot("1-home");
  await button("Start 20 min").click();
  await button("Show answer").click();
  await shot("2-answer");
  await button(/^Good/).click();
  await button("Show answer").waitFor();
  await button("Back to decks").click();

  await button(/^Add$/).click();
  await page.getByRole("textbox", { name: /^Front/ }).click();
  await page.keyboard.type("Windows capital of France");
  await page.getByRole("textbox", { name: /^Back/ }).click();
  await page.keyboard.type("Paris");
  await shot("3-add");
  await page.keyboard.press("Control+Enter");
  await page.waitForFunction(() => OSR.col.d.notes.some(n => n.f[0].includes("Windows capital")));
  // the app's own bridge answers, and its sync engine starts
  const health = await page.evaluate(() => fetch("/api/ai/health").then(r => r.json()));
  assert(health && typeof health === "object" && !health.error, "the bridge answers");
  const reviews = await page.evaluate(() => OSR.col.d.revlog.length);
  await sleep(1500);
  await close(run);

  run = await open();
  page = run.page;
  const kept = await page.evaluate(() => ({ note: OSR.col.d.notes.some(n => n.f[0].includes("Windows capital")), reviews: OSR.col.d.revlog.length }));
  assert.deepEqual(kept, { note: true, reviews }, "the card and the review are still there after reopening");
  await button("Browse").click();
  await page.getByText("Windows capital of France").first().waitFor();
  await shot("4-reopened");
  await close(run);
  assert.deepEqual(errors, []);
  console.log("ok: opened, studied, added, closed, reopened in", run.ms, "ms with everything kept");
})().catch(e => { console.error(e); process.exit(1); });
