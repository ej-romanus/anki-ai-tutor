import fs from "fs";
import path from "path";
import esbuild from "esbuild";
import * as fflate from "fflate";

import os from "os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "url";

// Paths: set OSR_SRC_ZIP to the zip that tools/build_app.mjs makes from claude-app/.
const BUILD_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_ZIP = process.env.OSR_SRC_ZIP || path.join(os.homedir(), "Downloads", "Socratic Review.zip");
const APP_DIR = process.env.OSR_APP_DIR || path.join(BUILD_DIR, "out", "app");
const DIST_DIR = process.env.OSR_DIST_DIR || path.join(BUILD_DIR, "..", "dist");

fs.mkdirSync(DIST_DIR, { recursive: true });
let revision = "local";
try {
  revision = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: BUILD_DIR, encoding: "utf8" }).trim();
  if (execFileSync("git", ["status", "--porcelain", "--", "../../claude-app", "../../tools/build_app.mjs", "src", "build.mjs"], { cwd: BUILD_DIR }).length) revision += "-dirty";
} catch {}
// OSR_VERSION comes from tools/build_release.sh (CI: VERSION file + run number). Settings shows it as "Build …".
const appVersion = (process.env.OSR_VERSION || "").trim() ||
  (fs.existsSync(path.join(BUILD_DIR, "../../../VERSION")) ? fs.readFileSync(path.join(BUILD_DIR, "../../../VERSION"), "utf8").trim() + "-dev" : "dev");
const stamp = appVersion + " · " + new Date().toISOString().slice(0, 16) + "Z " + revision;

// 1. Re-extract pristine Socratic Review.zip into APP_DIR so build is 100% idempotent
fs.rmSync(APP_DIR, { recursive: true, force: true });
fs.mkdirSync(APP_DIR, { recursive: true });
const rawZip = new Uint8Array(fs.readFileSync(SRC_ZIP));
const entries = fflate.unzipSync(rawZip);
for (const [name, data] of Object.entries(entries)) {
  if (name.endsWith("/")) continue; // directory entry
  const full = path.join(APP_DIR, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
}

// 2. Anki-style millisecond IDs: core.js reads window.OSR_MS_IDS when it
// loads, so set it on the line after window.OSRBundles (which stays first:
// step 4c reads it there). No edits inside the minified code.
const appBundlePath = path.join(APP_DIR, "js/app.bundle.js");
let appBundle = fs.readFileSync(appBundlePath, "utf8");
{
  const nl = appBundle.indexOf("\n");
  if (!appBundle.startsWith("window.OSRBundles=") || nl < 0) throw new Error("js/app.bundle.js does not start with window.OSRBundles");
  if (!appBundle.includes("OSR_MS_IDS")) throw new Error("js/app.bundle.js has no OSR_MS_IDS switch (js/core.js)");
  appBundle = appBundle.slice(0, nl + 1) + "window.OSR_MS_IDS=true;\n" + appBundle.slice(nl + 1);
}
fs.writeFileSync(appBundlePath, appBundle);
console.log("Switched OSRCore.uid() to Anki-style ms IDs (window.OSR_MS_IDS).");

// 3. Build js/colpkg.bundle.js with esbuild. sqlite3.wasm and zstd.wasm go
// into js/colpkg.wasm.js as base64, which colpkg.js fetches the first time
// .colpkg import or export runs, so the 1.5 MB stays out of start-up.
const sqliteWasmB64 = fs.readFileSync(
  path.join(BUILD_DIR, "node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm")
).toString("base64");
const zstdWasmB64 = fs.readFileSync(
  path.join(BUILD_DIR, "node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm")
).toString("base64");

const options = {
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  write: false,
  // Prevent @sqlite.org/sqlite-wasm from trying to import node:fs/path in browser bundle
  external: ["fs", "path", "crypto", "url", "module"],
  define: {
    "process.env.NODE_ENV": '"production"',
    "import.meta.url": '"https://osr.local/js/colpkg.bundle.js"',
  },
};
const srcDir = path.join(BUILD_DIR, "src");
const entry = path.join(srcDir, "entry_colpkg.js");
const [colpkgBuild, webBuild, fileBuild] = await Promise.all([
  esbuild.build({ ...options, entryPoints: [entry] }),
  esbuild.build({ ...options, stdin: { resolveDir: srcDir,
    contents: fs.readFileSync(entry, "utf8").replace('import "./colpkg.js";', 'import "./defer_colpkg.js";') } }),
  esbuild.build({ ...options, entryPoints: [path.join(srcDir, "colpkg.js")] })
]);

const addonDir = path.resolve(BUILD_DIR, "..", "..", "addon");
const bridgeFiles = {
  "socratic-bridge.mjs": fs.readFileSync(path.join(DIST_DIR, "socratic-bridge.mjs"), "utf8"),
  "anki-headless.py": fs.readFileSync(path.join(DIST_DIR, "anki-headless.py"), "utf8"),
  ...(fs.existsSync(path.join(DIST_DIR, "ankimcp-proxy.mjs"))
    ? { "ankimcp-proxy.mjs": fs.readFileSync(path.join(DIST_DIR, "ankimcp-proxy.mjs"), "utf8") } : {}),
  "anki_addon/__init__.py": "# Headless Anki sync helpers for Neurogenesis Bridge\n",
  "anki_addon/sync.py": fs.readFileSync(path.join(addonDir, "sync.py"), "utf8"),
  "anki_addon/cards.py": fs.readFileSync(path.join(addonDir, "cards.py"), "utf8"),
  "Start Socratic Review.command": fs.readFileSync(path.join(DIST_DIR, "Start Socratic Review.command"), "utf8"),
  "Start Socratic Review.bat": fs.readFileSync(path.join(DIST_DIR, "Start Socratic Review.bat"), "utf8"),
  "deploy-to-cloud-vm.sh": fs.readFileSync(path.join(DIST_DIR, "deploy-to-cloud-vm.sh"), "utf8"),
  "setup-cloud-vm.sh": fs.readFileSync(path.join(DIST_DIR, "setup-cloud-vm.sh"), "utf8"),
  "CLOUD_VM_SETUP.md": fs.readFileSync(path.join(DIST_DIR, "CLOUD_VM_SETUP.md"), "utf8"),
  "README.txt": [
    "Neurogenesis Bridge — Zero-API Companion for Neurogenesis (Mac, Windows, Linux Cloud VM & iOS)",
    "=============================================================================================",
    "",
    "Option A — Run on your Mac or Windows computer:",
    "  1. Install Node.js (https://nodejs.org) if you don't have it yet.",
    "  2. Sign into whichever AI CLI you want to use (no API keys needed):",
    "     - Claude:  claude  (Claude Code subscription) or agy (Antigravity)",
    "     - Gemini:  gemini  (Google account login)     or agy (Antigravity)",
    "     - ChatGPT: codex   (ChatGPT desktop app / Codex CLI subscription)",
    "  3. Start the bridge:",
    "     - macOS:   Double-click 'Start Socratic Review.command' (or run: node socratic-bridge.mjs)",
    "     - Windows: Double-click 'Start Socratic Review.bat'     (or run: node socratic-bridge.mjs)",
    "  4. Open Neurogenesis at http://127.0.0.1:18765/ and enter the pairing code the bridge printed",
    "     (it works once, for 10 minutes; restart the bridge for a new one). Opening Socratic Review.html",
    "     straight from Finder/Explorer (file://) can't talk to the bridge.",
    "  5. iPhone / iPad on the same Wi-Fi: start the bridge with --lan (node socratic-bridge.mjs --lan),",
    "     open the LAN URL it prints (e.g. http://192.168.x.x:18765/), pair with a fresh code,",
    "     then tap Share -> Add to Home Screen.",
    "  Forget every paired device: node socratic-bridge.mjs --unpair-all",
    "",
    "Option B — Always-On Free Cloud VM (iPhone anywhere with your computer turned OFF):",
    "  See CLOUD_VM_SETUP.md and run setup-cloud-vm.sh on an Oracle Cloud Always Free or GCP e2-micro Ubuntu VM.",
    "  Uses private Tailscale HTTPS (no open firewall ports) so iPhone Safari Add to Home Screen works anywhere!",
    "",
  ].join("\n"),
};

const bridgeHeader = `window.__OSR_BRIDGE_FILES__=${JSON.stringify(bridgeFiles)};\n`;
const wasmJs = `window.__OSR_WASM__={sqlite:${JSON.stringify(sqliteWasmB64)},zstd:${JSON.stringify(zstdWasmB64)}};\n`;
const colpkgCoreJs = colpkgBuild.outputFiles[0].text;
const colpkgBundleJs = bridgeHeader + colpkgCoreJs;
// For single-file HTML, keep 1.5 MB base64 WASM in inert <script type="text/plain"> tags so JS startup doesn't parse them!
// The single file starts with the deferring stub and unpacks the SQLite
// client from an inert block (osr-colpkg-engine) the first time it is used.
const colpkgInlineJs = bridgeHeader + webBuild.outputFiles[0].text;
fs.writeFileSync(path.join(APP_DIR, "js/colpkg.bundle.js"), colpkgBundleJs);
fs.writeFileSync(path.join(APP_DIR, "js/colpkg.wasm.js"), wasmJs);
console.log("Built js/colpkg.bundle.js (" + (colpkgBundleJs.length / 1024).toFixed(0) + " KB) and js/colpkg.wasm.js, loaded on first use (" + (wasmJs.length / 1024).toFixed(0) + " KB)");

// 4. Minify ui_sync.js (all 4 pages) + tutor_continuous.js (ONLY b/review.js — saves ~63 KB & skips parsing on non-review pages!)
const uiSyncMin = (
  await esbuild.build({
    entryPoints: [path.join(BUILD_DIR, "src/ui_sync.js")],
    bundle: false,
    minify: true,
    target: ["es2020"],
    write: false,
  })
).outputFiles[0].text;

const tutorContMin = (
  await esbuild.build({
    entryPoints: [path.join(BUILD_DIR, "src/tutor_continuous.js")],
    bundle: false,
    minify: true,
    target: ["es2020"],
    write: false,
  })
).outputFiles[0].text;

// Each runs after the page's own scripts, as their own files: b/ui_sync.js
// on every page (fetched once, then cached), b/tutor.js on the review page.
// window.OSRBundles (first line of js/app.bundle.js) lists each page's files.
{
  const bundlesRe = /^window\.OSRBundles=(\{.*?\});\n/;
  const m = bundlesRe.exec(appBundle);
  if (!m) throw new Error("js/app.bundle.js does not start with window.OSRBundles");
  const bundles = JSON.parse(m[1]);
  fs.writeFileSync(path.join(APP_DIR, "b/ui_sync.js"), uiSyncMin);
  fs.writeFileSync(path.join(APP_DIR, "b/tutor.js"), tutorContMin);
  for (const page of Object.keys(bundles)) {
    bundles[page] = [].concat(bundles[page], "b/ui_sync.js", page === "review" ? ["b/tutor.js"] : []);
  }
  appBundle = appBundle.replace(m[0], "window.OSRBundles=" + JSON.stringify(bundles) + ";\n");
  fs.writeFileSync(appBundlePath, appBundle);
}
console.log("Wired ui_sync.js into all 4 pages and tutor_continuous.js into the review page only.");

// 4d. Append modern design, theme-aware tokens, GPU animations, and mobile polish CSS to css/osr.css
const continuousTutorCss = `
/* Theme-aware semantic grade/state tokens & frosted elevation (crisp WCAG AA contrast in both Light and Dark modes) */
:root{
  --rf-g1:#b83b2e;--rf-g2:#9a6715;--rf-g3:#237a4b;--rf-g4:#1d6ca8;
  --rf-glass:var(--rf-panel, #ffffff);
  --rf-shadow-md:0 10px 28px rgba(0,0,0,.12),0 2px 6px rgba(0,0,0,.06);
  --rf-shadow-lg:0 16px 44px rgba(0,0,0,.16),0 3px 10px rgba(0,0,0,.07);
}
:root[data-rf-theme=dark],.nightMode,.night_mode{
  --rf-g1:#f29b90;--rf-g2:#e8c184;--rf-g3:#8be0a9;--rf-g4:#8ec8f5;
  --rf-glass:var(--rf-panel, #1e1e1e);
  --rf-shadow-md:0 12px 30px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.06);
  --rf-shadow-lg:0 20px 52px rgba(0,0,0,.54),inset 0 1px 0 rgba(255,255,255,.07);
}
@media (prefers-color-scheme:dark){
  :root:not([data-rf-theme=light]){
    --rf-g1:#f29b90;--rf-g2:#e8c184;--rf-g3:#8be0a9;--rf-g4:#8ec8f5;
    --rf-glass:var(--rf-panel, #1e1e1e);
    --rf-shadow-md:0 12px 30px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.06);
    --rf-shadow-lg:0 20px 52px rgba(0,0,0,.54),inset 0 1px 0 rgba(255,255,255,.07);
  }
}

/* Frosted surfaces, custom thin scrollbars & tactile polish across app */
.osr-menu,.osr-more{background:var(--rf-glass);-webkit-backdrop-filter:var(--rf-widgets-filter,none);backdrop-filter:var(--rf-widgets-filter,none)}
/* The action buttons float as a tab bar over the page only on phones (osr.css, max-width 700px); wider, they sit on the sidebar and keep its colour */
@media (max-width:700px){.ba-side-actions-grid{background:linear-gradient(var(--rf-glass) 0 0),var(--rf-paper);-webkit-backdrop-filter:var(--rf-widgets-filter,none);backdrop-filter:var(--rf-widgets-filter,none)}}
.osr-tt-log,.osr-fb-body,.osr-dialog,.osr-tablewrap,.osr-editor{scrollbar-width:thin;scrollbar-color:var(--rf-line-2, rgba(127,127,127,.32)) transparent}
.osr-tutor:not([hidden]){animation:osr-tutor-in .22s cubic-bezier(.2,.8,.2,1)}
.osr-tutor .osr-msg{animation:osr-msg-in .22s cubic-bezier(.2,.8,.2,1)}
.osr-tutor .osr-msg.s{border-radius:18px 18px 5px 18px !important;background:color-mix(in srgb,var(--rf-accent, #0077c8) 9%, var(--rf-panel)) !important;border:1px solid color-mix(in srgb,var(--rf-accent, #0077c8) 18%, var(--rf-line, rgba(127,127,127,.16)))}
.osr-tt-field{box-shadow:0 2px 10px rgba(0,0,0,.06);transition:border-color .16s,box-shadow .16s}
.osr-tt-field:focus-within{box-shadow:0 0 0 3px color-mix(in srgb,var(--rf-accent, #0077c8) 18%, transparent),0 4px 16px rgba(0,0,0,.09)}
.osr-dots i{animation:osr-dot-bounce 1.15s infinite ease-in-out !important}
.osr-dots i:nth-child(2){animation-delay:.16s !important}
.osr-dots i:nth-child(3){animation-delay:.32s !important}

/* Continuous Socratic Tutor thread + centred Tutor + % progress bar left of Cards + Current/Next Cards & Feedback drawers */
.osr-tt-top{display:grid !important;grid-template-columns:1fr auto 1fr;align-items:center;gap:10px;padding:calc(10px + env(safe-area-inset-top, 0px)) 14px 10px}
.osr-tt-top-left{display:flex;align-items:center;gap:8px;justify-self:start;min-width:0}
.osr-tt-top .osr-tt-title{justify-self:center;text-align:center}
.osr-tt-top-right{display:flex;align-items:center;justify-content:flex-end;justify-self:end;gap:8px;min-width:0}
.osr-tt-prog,.osr-tt-fb-btn,.osr-tt-q-btn,.osr-rb-btn,.osr-fb-nav,.osr-fb-close,.osr-q-item-btn,.osr-q-more{touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.osr-tt-prog{box-sizing:border-box;display:inline-flex;align-items:center;gap:7px;padding:4px 10px;border-radius:999px;border:1px solid var(--rf-line-2, rgba(127,127,127,.28));background:var(--rf-panel, rgba(127,127,127,.12));color:var(--rf-ink);cursor:pointer;transition:transform .12s cubic-bezier(.2,.8,.2,1),border-color .15s,background .15s}
@media (hover: hover) and (pointer: fine) {
.osr-tt-prog:hover {border-color:var(--rf-accent, #0077c8);background:color-mix(in srgb,var(--rf-accent, #0077c8) 12%, transparent)}
}
.osr-tt-prog:active,.osr-tt-fb-btn:active,.osr-tt-q-btn:active,.osr-rb-btn:active,.osr-fb-nav:active,.osr-fb-close:active{transform:scale(.96)}
.osr-tt-prog:focus-visible,.osr-tt-fb-btn:focus-visible,.osr-tt-q-btn:focus-visible,.osr-rb-btn:focus-visible,.osr-fb-nav:focus-visible,.osr-fb-close:focus-visible,.osr-q-item-btn:focus-visible{outline:2px solid var(--rf-accent, #0077c8);outline-offset:2px}
.osr-tt-prog-track{width:68px;height:6px;border-radius:999px;background:color-mix(in srgb,currentColor 14%, transparent);overflow:hidden;flex:none;contain:layout style}
.osr-tt-prog-fill{height:100%;width:0%;border-radius:999px;background:linear-gradient(90deg,#5fa8e0,#66c289);transition:none}
.osr-tt-prog-fill.started{min-width:5px}
.osr-tt-prog-fill.almost{background:linear-gradient(90deg,#66c289,#34c759)}
.osr-tt-prog-txt{font:600 11.5px/1 var(--rf-sans);color:var(--rf-ink-dim);font-variant-numeric:tabular-nums;white-space:nowrap}
.osr-tt-fb-btn,.osr-tt-q-btn{position:relative;display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;border:1px solid var(--rf-line-2, rgba(127,127,127,.3));background:var(--rf-panel, rgba(127,127,127,.12));color:var(--rf-ink);font:600 12px/1.2 var(--rf-sans);cursor:pointer;white-space:nowrap;transition:transform .12s cubic-bezier(.2,.8,.2,1),background .15s,border-color .15s}
.osr-tt-fb-btn[hidden],.osr-tt-q-btn[hidden]{display:none !important}
.osr-tt-fb-btn.on, .osr-tt-q-btn.on {border-color:var(--rf-accent, #0077c8);background:color-mix(in srgb,var(--rf-accent, #0077c8) 14%, transparent)}
@media (hover: hover) and (pointer: fine) {
.osr-tt-fb-btn:hover, .osr-tt-q-btn:hover {border-color:var(--rf-accent, #0077c8);background:color-mix(in srgb,var(--rf-accent, #0077c8) 14%, transparent)}
}
.osr-tt-fb-btn.pulse::after{content:"";position:absolute;inset:-2px;border-radius:999px;border:2px solid var(--rf-accent, #5fa8e0);pointer-events:none;animation:osr-fb-pulse .95s cubic-bezier(.2,.8,.2,1) forwards}
.osr-q-btn-sub{font-weight:500;opacity:.68}
.osr-fb-dot,.osr-q-dot{display:inline-block;width:7px;height:7px;border-radius:999px;flex:none}
.g1 .osr-fb-dot{background:#e07466}
.g2 .osr-fb-dot{background:#d4a35d}
.g3 .osr-fb-dot{background:#66c289}
.g4 .osr-fb-dot{background:#5fa8e0}
.st-new .osr-q-dot{background:#5fa8e0}
.st-learn .osr-q-dot{background:#d4a35d}
.st-relearn .osr-q-dot{background:#e07466}
.st-rev .osr-q-dot{background:#66c289}

.osr-tt-cont-stage,.osr-tt-cont-chat{display:flex;flex-direction:column;min-height:0;flex:1;height:100%}
.osr-tt-cont-log{flex:1;min-height:0;overflow-y:auto;scroll-behavior:smooth;padding-bottom:14px}

.osr-tt-ratebar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 14px 4px;border-top:1px solid var(--rf-line, rgba(127,127,127,.16));flex-wrap:wrap;animation:osr-msg-in .2s cubic-bezier(.2,.8,.2,1)}
.osr-tt-ratebar[hidden]{display:none !important}
.osr-rb-label{font:600 11px/1 var(--rf-sans);color:var(--rf-ink-faint)}
.osr-rb-btns{display:flex;gap:6px;flex:1;justify-content:flex-end;flex-wrap:wrap}
.osr-rb-btn{display:inline-flex;align-items:baseline;justify-content:center;gap:5px;padding:6px 12px;border-radius:9px;border:1px solid var(--rf-line-2, rgba(127,127,127,.28));background:color-mix(in srgb,currentColor 4%, transparent);color:var(--rf-ink);font:600 12.5px/1.1 var(--rf-sans);cursor:pointer;transition:transform .12s cubic-bezier(.2,.8,.2,1),border-color .15s,background .15s}
.osr-rb-btn span{font-weight:400;font-size:11px;opacity:.75}
@media (hover: hover) and (pointer: fine) {
.osr-rb-btn:hover {background:color-mix(in srgb,currentColor 9%, transparent)}
}
.osr-rb-btn.g1.sug{border-color:#e07466;background:color-mix(in srgb,#e07466 15%, transparent);color:var(--rf-g1)}
.osr-rb-btn.g2.sug{border-color:#d4a35d;background:color-mix(in srgb,#d4a35d 15%, transparent);color:var(--rf-g2)}
.osr-rb-btn.g3.sug{border-color:#66c289;background:color-mix(in srgb,#66c289 15%, transparent);color:var(--rf-g3)}
.osr-rb-btn.g4.sug{border-color:#5fa8e0;background:color-mix(in srgb,#5fa8e0 15%, transparent);color:var(--rf-g4)}

/* Shared top-right drawer row: Current/Next Cards sits cleanly to the LEFT of Feedback */
.osr-tt-drawers{position:fixed;top:calc(56px + env(safe-area-inset-top, 0px));right:16px;z-index:970;display:flex;flex-direction:row;align-items:flex-start;justify-content:flex-end;gap:12px;max-width:calc(100vw - 32px);pointer-events:none}
.osr-tt-drawers > *{pointer-events:auto}

/* Corner notification pill */
.osr-fb-corner{display:flex;align-items:center;width:min(320px, calc(100vw - 32px));border-radius:12px;border:1px solid var(--rf-line-2, rgba(127,127,127,.3));background:var(--rf-glass);-webkit-backdrop-filter:var(--rf-widgets-filter,none);backdrop-filter:var(--rf-widgets-filter,none);color:var(--rf-ink);box-shadow:var(--rf-shadow-md);overflow:hidden;animation:osr-fb-in .22s cubic-bezier(.2,.9,.3,1)}
.osr-fb-corner[hidden]{display:none}
.osr-fb-corner.g1{border-left:4px solid #e07466}
.osr-fb-corner.g2{border-left:4px solid #d4a35d}
.osr-fb-corner.g3{border-left:4px solid #66c289}
.osr-fb-corner.g4{border-left:4px solid #5fa8e0}
.osr-fb-corner-main{display:flex;align-items:center;gap:9px;padding:10px 12px;border:0;background:none;color:inherit;text-align:left;cursor:pointer;flex:1;min-width:0;transition:background .14s}
@media (hover: hover) and (pointer: fine) {
.osr-fb-corner-main:hover {background:color-mix(in srgb,currentColor 5%, transparent)}
}
.osr-fb-corner-txt{display:flex;flex-direction:column;gap:2px;min-width:0}
.osr-fb-corner-txt b{font:600 13px/1.2 var(--rf-sans)}
.osr-fb-corner-txt small{font:400 11.5px/1.25 var(--rf-sans);color:var(--rf-ink-dim)}
.osr-fb-corner-x{border:0;background:none;color:var(--rf-ink-dim);font:400 18px/1 var(--rf-sans);padding:8px 11px;cursor:pointer}
@media (hover: hover) and (pointer: fine) {
.osr-fb-corner-x:hover {color:var(--rf-ink)}
}

/* Matched floating drawers: Feedback (right) + Current/Next Cards (left) */
.osr-fb-drawer,.osr-q-drawer{width:min(368px, calc(100vw - 32px));max-height:min(74dvh, 580px);display:flex;flex-direction:column;border-radius:14px;border:1px solid var(--rf-line-2, rgba(127,127,127,.3));background:var(--rf-glass);-webkit-backdrop-filter:var(--rf-widgets-filter,none);backdrop-filter:var(--rf-widgets-filter,none);color:var(--rf-ink);box-shadow:var(--rf-shadow-lg);overflow:hidden;animation:osr-fb-in .2s cubic-bezier(.2,.9,.3,1)}
.osr-fb-drawer[hidden],.osr-q-drawer[hidden]{display:none}
.osr-fb-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--rf-line, rgba(127,127,127,.2))}
.osr-fb-head-l,.osr-fb-head-r{display:flex;align-items:center;gap:6px;min-width:0}
.osr-fb-pill,.osr-q-pill{padding:3px 9px;border-radius:999px;font:700 11.5px/1.2 var(--rf-sans);white-space:nowrap}
.osr-fb-pill.g1,.osr-q-pill.st-relearn{background:color-mix(in srgb,#e07466 16%, transparent);color:var(--rf-g1)}
.osr-fb-pill.g2,.osr-q-pill.st-learn{background:color-mix(in srgb,#d4a35d 16%, transparent);color:var(--rf-g2)}
.osr-fb-pill.g3,.osr-q-pill.st-rev{background:color-mix(in srgb,#66c289 16%, transparent);color:var(--rf-g3)}
.osr-fb-pill.g4,.osr-q-pill.st-new{background:color-mix(in srgb,#5fa8e0 16%, transparent);color:var(--rf-g4)}
.osr-fb-cardnum{font:600 12px/1 var(--rf-sans);color:var(--rf-ink-dim);white-space:nowrap}
.osr-fb-pager{font:500 11.5px/1 var(--rf-sans);color:var(--rf-ink-dim);font-variant-numeric:tabular-nums}
.osr-fb-nav,.osr-fb-close{border:0;background:color-mix(in srgb,currentColor 7%, transparent);color:var(--rf-ink);width:26px;height:26px;border-radius:7px;cursor:pointer;font:600 14px/1 var(--rf-sans);display:grid;place-items:center;transition:transform .12s,background .14s}
@media (hover: hover) and (pointer: fine) {
.osr-fb-nav:hover:not(:disabled), .osr-fb-close:hover {background:color-mix(in srgb,currentColor 13%, transparent)}
}
.osr-fb-nav:disabled{opacity:.35;cursor:default}
.osr-fb-body{position:relative;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px;font:400 13px/1.45 var(--rf-sans)}
.osr-fb-desc{margin:0;color:var(--rf-ink-dim);font-style:italic;font-size:12.5px}
.osr-fb-depth{margin:0;color:var(--rf-ink-dim);font-size:12.5px}.osr-fb-depth b{color:var(--rf-ink);font-weight:600}.osr-fb-depth.d1 b{color:var(--rf-hard)}
.osr-fb-sec{padding:8px 10px;border-radius:9px;background:color-mix(in srgb,currentColor 4%, transparent);border-left:3px solid var(--rf-line-2)}
.osr-fb-sec.right,.osr-fb-sec.st-rev{border-left-color:#66c289}
.osr-fb-sec.partial,.osr-fb-sec.st-learn{border-left-color:#d4a35d}
.osr-fb-sec.wrong,.osr-fb-sec.st-relearn{border-left-color:#e07466}
.osr-fb-sec.improve,.osr-fb-sec.st-new{border-left-color:#5fa8e0}
.osr-fb-sec h4{margin:0 0 4px;font:700 11px/1.2 var(--rf-sans);color:var(--rf-ink-dim)}
.osr-fb-sec ul{margin:0;padding-left:16px}
.osr-fb-sec li{margin:2px 0}
.osr-fb-sec p{margin:0}
.osr-fb-card{border-top:1px solid var(--rf-line, rgba(127,127,127,.2));padding-top:8px;font-size:12px}
.osr-fb-card summary{cursor:pointer;color:var(--rf-ink-dim);font-weight:600}
.osr-fb-card-in{margin-top:6px}
.osr-fb-card-in h5{margin:6px 0 2px;font:600 11px/1 var(--rf-sans);color:var(--rf-ink-faint)}
.osr-fb-card-in p{margin:0 0 4px;color:var(--rf-ink)}

/* Current & Upcoming Cards drawer specifics */
.osr-q-counts{display:inline-flex;align-items:center;gap:6px;font:700 11.5px/1 var(--rf-sans);font-variant-numeric:tabular-nums;margin-right:2px}
.osr-q-counts i{font-style:normal}
.osr-q-counts .c-new{color:var(--rf-g4)}
.osr-q-counts .c-lrn{color:var(--rf-g2)}
.osr-q-counts .c-rev{color:var(--rf-g3)}
.osr-q-sec-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
.osr-q-sec-top h4{margin:0}
.osr-q-deck-badge{font:500 11px/1.2 var(--rf-sans);color:var(--rf-ink-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:190px}
.osr-q-cur-text{font:500 13px/1.45 var(--rf-sans);color:var(--rf-ink);margin:0 0 6px !important}
.osr-q-peek{margin-top:6px;padding-top:6px;border-top:1px solid var(--rf-line, rgba(127,127,127,.16));font-size:12px}
.osr-q-peek summary{cursor:pointer;color:var(--rf-ink-dim);font-weight:600;user-select:none}
.osr-q-peek p{margin:5px 0 0 !important;color:var(--rf-ink);line-height:1.45}
.osr-q-next{border-left-color:var(--rf-line-2, rgba(127,127,127,.35))}
.osr-q-list{display:flex;flex-direction:column;gap:5px;margin-top:4px}
.osr-q-item{border-radius:8px;background:color-mix(in srgb,currentColor 3%, transparent);border:1px solid var(--rf-line, rgba(127,127,127,.14));overflow:hidden;transition:border-color .15s,background .15s}
.osr-q-item.exp{border-color:var(--rf-line-2, rgba(127,127,127,.32));background:color-mix(in srgb,currentColor 5%, transparent)}
.osr-q-item-btn{width:100%;display:flex;align-items:flex-start;gap:8px;padding:7px 8px;border:0;background:none;color:inherit;text-align:left;cursor:pointer;font:400 12.5px/1.35 var(--rf-sans);transition:background .14s}
@media (hover: hover) and (pointer: fine) {
.osr-q-item-btn:hover {background:color-mix(in srgb,currentColor 4%, transparent)}
}
.osr-q-pos{flex:none;width:20px;font:700 11px/1.45 var(--rf-sans);color:var(--rf-ink-faint);font-variant-numeric:tabular-nums;text-align:right}
.osr-q-item-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.osr-q-item-q{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--rf-ink)}
.osr-q-item.exp .osr-q-item-q{display:none}
.osr-q-item-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.osr-q-tag{font:700 10px/1.2 var(--rf-sans);padding:1.5px 6px;border-radius:999px;}
.osr-q-tag.st-new{background:color-mix(in srgb,#5fa8e0 16%, transparent);color:var(--rf-g4)}
.osr-q-tag.st-learn{background:color-mix(in srgb,#d4a35d 16%, transparent);color:var(--rf-g2)}
.osr-q-tag.st-relearn{background:color-mix(in srgb,#e07466 16%, transparent);color:var(--rf-g1)}
.osr-q-tag.st-rev{background:color-mix(in srgb,#66c289 16%, transparent);color:var(--rf-g3)}
.osr-q-deck{font:500 10.5px/1.2 var(--rf-sans);color:var(--rf-ink-faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:150px}
.osr-q-chev{flex:none;color:var(--rf-ink-faint);font-size:13px;line-height:1.2}
.osr-q-item-exp{padding:0 10px 8px 36px;font-size:12.5px}
.osr-q-exp-q{margin:0 0 4px !important;color:var(--rf-ink);line-height:1.4}
.osr-q-more{margin-top:4px;padding:7px 10px;border-radius:8px;border:1px dashed var(--rf-line-2, rgba(127,127,127,.3));background:none;color:var(--rf-ink-dim);font:600 11.5px/1.2 var(--rf-sans);cursor:pointer;text-align:center;transition:color .14s,border-color .14s}
@media (hover: hover) and (pointer: fine) {
.osr-q-more:hover {color:var(--rf-ink);border-color:var(--rf-ink-dim)}
}

@media (max-width:1040px){
  .osr-tt-model{display:none}
}
@media (max-width:740px){
  .osr-tt-top{display:flex !important;justify-content:space-between;gap:6px;padding:calc(8px + env(safe-area-inset-top, 0px)) 10px 8px}
  .osr-tt-prog{padding:5px 9px;gap:5px;min-height:32px}
  .osr-tt-prog-track{width:42px}
  .osr-tt-fb-btn,.osr-tt-q-btn{padding:5px 10px;min-height:32px}
  .osr-q-btn-sub{display:none}
}
@media (max-width:640px){
  .osr-tt-drawers{left:10px;right:10px;max-width:none}
  .osr-fb-drawer,.osr-q-drawer,.osr-fb-corner{width:100%;max-height:70dvh}
}
@media (max-width:520px){
  .osr-tt-top .osr-tt-title,.osr-tt-prog-track{display:none}
  .osr-tt-back{padding:5px 10px 5px 8px;min-height:34px;font-size:13px}
  .osr-tt-prog,.osr-tt-fb-btn,.osr-tt-q-btn{min-height:34px;font-size:12px}
  .osr-tt-ratebar{padding:8px 10px 4px;gap:6px}
  .osr-rb-btns{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));width:100%;gap:6px}
  .osr-rb-btn{flex-direction:column;align-items:center;gap:2px;min-height:44px;padding:6px 4px}
}
@media (max-width:480px){
  /* with Feedback in it, the row would cover the way back */
  .osr-tt-top-right:has(.osr-tt-fb-btn:not([hidden])){gap:4px}
  .osr-tt-top-right:has(.osr-tt-fb-btn:not([hidden])) .osr-tt-prog{display:none}
  .osr-tutor:has(.osr-talk:not([hidden])) .osr-tt-voice{display:none}
}
@media (max-width:400px){.osr-tt-top .osr-tt-fb-btn,.osr-tt-top .osr-tt-q-btn{padding:5px 7px;gap:4px}}
@media (max-width:374px){.osr-tt-top .osr-tt-q-btn>[class*=dot]{display:none}}
@keyframes osr-tutor-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes osr-msg-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes osr-fb-in{from{opacity:0;transform:translateY(-8px) scale(.97)}to{opacity:1;transform:none}}
@keyframes osr-fb-pulse{from{transform:scale(1);opacity:.72}to{transform:scale(1.18);opacity:0}}
@keyframes osr-dot-bounce{0%,80%,100%{opacity:.35;transform:translateY(0) scale(.92)}40%{opacity:1;transform:translateY(-3px) scale(1.08)}}
@media (prefers-reduced-motion:reduce){
  .osr-tutor:not([hidden]),.osr-tutor .osr-msg,.osr-tt-ratebar,.osr-fb-corner,.osr-fb-drawer,.osr-q-drawer,.osr-tt-fb-btn.pulse::after,.osr-dots i{animation:none !important}
  .osr-tt-prog-fill,.osr-tt-prog,.osr-tt-fb-btn,.osr-tt-q-btn,.osr-rb-btn,.osr-fb-nav,.osr-fb-close{transition:none !important}
  .osr-tt-cont-log{scroll-behavior:auto !important}
}
`;
const osrCssPath = path.join(APP_DIR, "css/osr.css");
fs.writeFileSync(osrCssPath, fs.readFileSync(osrCssPath, "utf8") + continuousTutorCss);
console.log("Added continuous tutor + corner feedback CSS to css/osr.css.");

// 4b. Fix donut segment caps & spacing in oni/sidebar.css so tiny segments are clean separated arcs (never overlapping circles)
const donutFixCss = `
/* Socratic Review: clean separated donut arc segments + tactile focus & touch polish */
.ba-side-donut-segment{stroke-linecap:butt !important}
.ba-side-donut-row{gap:11px !important;padding:0 2px !important}
.ba-side-donut-ring{flex:0 0 74px !important;width:74px !important;height:74px !important}
.ba-side-donut-item{gap:6px !important}
.ba-side-donut-l{overflow:visible !important;text-overflow:clip !important}
.ba-side{scrollbar-width:thin;scrollbar-color:var(--rf-line-2, rgba(127,127,127,.3)) transparent}
.ba-side-item:focus-visible{outline:2px solid var(--rf-accent, #0077c8) !important;outline-offset:-2px}
@media (hover:none),(pointer:coarse){.ba-side-task-del{opacity:.72 !important}}
@media (prefers-reduced-motion:reduce){.ba-side-donut-segment,.ba-side-progress-col i{transition:none !important}}
`;
const sidebarCssPath = path.join(APP_DIR, "oni/sidebar.css");
fs.writeFileSync(sidebarCssPath, fs.readFileSync(sidebarCssPath, "utf8") + donutFixCss);
console.log("Updated donut arc CSS in oni/sidebar.css.");

// 4c. Match reviewer card background & text colour to the user's Appearance customisation setting (--rf-paper / --rf-ink)
const reviewerColorCss = `
/* Socratic Review: match card background & text to Appearance customisation colour */
html, body, body.card,
html[data-rf-cardstyle=native],
html[data-rf-cardstyle=native] body,
html[data-rf-cardstyle=native] body.card,
html[data-rf-cardstyle=native] #qa {
  background: var(--rf-paper) !important;
  background-color: var(--rf-paper) !important;
  color: var(--rf-ink) !important;
}
html[data-rf-cardstyle=native] #qa .card,
html[data-rf-cardstyle=native] .card:not(body) {
  background-color: transparent !important;
  color: var(--rf-ink) !important;
}
/* Keep flex/grid gaps (e.g. .meta-bar badge pills) identical between Question and Answer when fields are wrapped for inline edit */
#qa span[data-ba-field]:not([contenteditable="true"]) {
  display: contents;
}
/* Tactile press & keyboard focus polish on Reviewer ease keys */
.ba-rv-ease-key{touch-action:manipulation;transition:transform .12s cubic-bezier(.2,.8,.2,1),background .15s,border-color .15s}
.ba-rv-ease-key:active{transform:scale(.95)}
.ba-rv-ease-key:focus-visible{outline:2px solid var(--rf-accent, #0077c8) !important;outline-offset:2px}
`;
const reviewerCssPath = path.join(APP_DIR, "oni/reviewer.css");
fs.writeFileSync(reviewerCssPath, fs.readFileSync(reviewerCssPath, "utf8") + reviewerColorCss);
console.log("Updated reviewer card background CSS in oni/reviewer.css.");

// 5. Update index.html to load js/colpkg.bundle.js and update build tag
const indexPath = path.join(APP_DIR, "index.html");
let indexHtml = fs.readFileSync(indexPath, "utf8");
function htmlPatchOnce(src, from, to, what) {
  const n = typeof from === "string" ? src.split(from).length - 1 : (src.match(new RegExp(from.source, "g")) || []).length;
  if (n !== 1) throw new Error("Could not locate " + what + " in index.html (" + n + " matches)");
  return src.replace(from, to);
}
indexHtml = htmlPatchOnce(
  indexHtml,
  /window\.OSR_BUILD\s*=\s*"[^"]+"/,
  'window.OSR_BUILD = "' + stamp + '"',
  "window.OSR_BUILD"
);
indexHtml = htmlPatchOnce(
  indexHtml,
  /<script src="js\/app\.bundle\.js"><\/script>\s*<script>OSR\.boot\(\);<\/script>/,
  '<script src="js/app.bundle.js"></script>\n<script src="js/colpkg.bundle.js"></script>\n<script>if(window.OSRInstallSyncAdapters)OSRInstallSyncAdapters();if(window.OSRAI)OSRAI.install();OSR.boot();</script>',
  "the app.bundle.js + OSR.boot() script tags"
);
fs.writeFileSync(indexPath, indexHtml);
console.log("Updated index.html.");

// 6. Repackage updated Socratic Review.zip
function walkDir(dir, base = dir) {
  const out = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join("/");
    if (entry.isDirectory()) Object.assign(out, walkDir(full, base));
    else out[rel] = new Uint8Array(fs.readFileSync(full));
  }
  return out;
}
const allFiles = walkDir(APP_DIR);
// The optional games pack (oni/onigiri_core.js has the same list as PACK_RE):
// left out of every build, downloaded by the app when Settings > Games turns
// it on (from raw.githubusercontent.com at this commit), or imported from
// Socrates-Games-Pack.osrpack on the release page.
const PACK_RE = /^oni\/(?:assets\/(?:games\/(?!dango\.webp$|mochi_messenger\.webp$|nook_folder\/restaurants\/(?:focus_dango|motivated_mochi)\.jpg$)|kitchen\/|ankimon\/|pokesprite\/|emojis\/|peace_logos\/|games_catalog\.json$)|modules\/(?:onigimon|onigiri_kitchen|bento_mini|nook_level|hexagon_land|taiyaki_store|birthday)\.js$|addons\.js$|games_core\.js$|onigimon_hud\.(?:js|css)$)/;
{
  const coreSrc = fs.readFileSync(path.join(BUILD_DIR, "../../claude-app/oni/onigiri_core.js"), "utf8");
  if (!coreSrc.includes("var PACK_RE = " + PACK_RE.source.replace(/^/, "/") + "/;")) throw new Error("build.mjs PACK_RE differs from oni/onigiri_core.js PACK_RE");
}
const packFiles = {};
for (const rel of Object.keys(allFiles)) if (PACK_RE.test(rel)) { packFiles[rel] = allFiles[rel]; delete allFiles[rel]; }
if (!packFiles["oni/games_core.js"]) throw new Error("Games pack is missing oni/games_core.js");
const packList = Object.keys(packFiles).sort();
const packBytes = packList.reduce((n, k) => n + packFiles[k].length, 0);
const packHash = (() => { const h = createHash("sha256"); for (const k of packList) h.update(k).update(packFiles[k]); return h.digest("hex").slice(0, 16); })();
let packCommit = null;
try {
  if (!revision.endsWith("-dirty") && revision !== "local") packCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: BUILD_DIR, encoding: "utf8" }).trim();
} catch {}
const packManifest = { hash: packHash, repo: process.env.OSR_PACK_REPO || "ej-romanus/anki-ai-tutor", commit: packCommit, root: "anki-socratic/claude-app/", bytes: packBytes,
  files: packList.map(k => [k, packFiles[k].length]) };
{
  const files = {};
  for (const k of packList) files[k] = Buffer.from(packFiles[k]).toString("base64");
  const packOut = fflate.gzipSync(Buffer.from(JSON.stringify({ format: "socrates-games-pack", hash: packHash, commit: packCommit, files })), { level: 9 });
  fs.writeFileSync(path.join(DIST_DIR, "Socrates-Games-Pack.osrpack"), packOut);
  console.log("Games pack:", packList.length, "files,", (packBytes / 1048576).toFixed(2), "MB ->", "Socrates-Games-Pack.osrpack", (packOut.length / 1048576).toFixed(2), "MB; commit", packCommit || "(none: dirty or local build)");
}
const zipOut = fflate.zipSync(allFiles, { level: 6 });
const outZipPath = path.join(DIST_DIR, "Socratic Review.zip");
fs.writeFileSync(outZipPath, zipOut);
console.log("Wrote updated zip:", outZipPath, "(" + (zipOut.length / 1024).toFixed(0) + " KB)");

// 7. Build single self-contained HTML file (Method 2: double-click to run locally with AnkiConnect + .colpkg!)
const assetCss = {};
const assetJs = {};
const svgDataUrls = {};

// Encode only sidebar/deck SVG icons as eager boot data URLs (keep oni/assets/**/*.svg lazy in oniLazyBlocks!)
for (const [rel, u8] of Object.entries(allFiles)) {
  if (rel.endsWith(".svg") && rel.startsWith("oni/deck-icons/")) {
    const b64 = Buffer.from(u8).toString("base64");
    svgDataUrls[rel] = "data:image/svg+xml;base64," + b64;
  }
}

// Encode fonts and inline them into css/osr.css
const fontDataUrls = {};
for (const [rel, u8] of Object.entries(allFiles)) {
  if (rel.endsWith(".woff2")) {
    fontDataUrls[rel] = "data:font/woff2;base64," + Buffer.from(u8).toString("base64");
  }
}

for (const [rel, u8] of Object.entries(allFiles)) {
  if (rel.endsWith(".css") && !rel.startsWith("oni/assets/") && !rel.startsWith("oni/modules/")) {
    let css = Buffer.from(u8).toString("utf8");
    // Rewrite ../oni/fonts/poppins/*.woff2 -> data URL
    css = css.replace(/url\(['"]?\.\.\/(oni\/fonts\/[^'")]+)['"]?\)/g, (m, target) => {
      return fontDataUrls[target] ? `url("${fontDataUrls[target]}")` : m;
    });
    assetCss[rel] = css;
  }
}

// Inline b/*.js. The icon URL builders (oni/sidebar.js, oni/decklist.js)
// look in window.__OSR_SVGS__ themselves, which the single file fills in below.
for (const rel of Object.keys(allFiles).filter((f) => /^b\/.*\.js$/.test(f))) {
  assetJs[rel] = fs.readFileSync(path.join(APP_DIR, rel), "utf8");
}
{
  const all = Object.values(assetJs).join("\n");
  if (!all.includes("oni/deck-icons/")) {
    throw new Error("b/*.js lost the __OSR_SVGS__ deck icon lookup (oni/decklist.js): the single file would show broken icons");
  }
}

// view.js loads the embedded scripts and styles directly in standalone mode.
const singleAppBundle = appBundle;

// Safe inline script escape: escape </script to <\/script
const safeScript = (js) => js.replace(/<\/script/gi, "<\\/script");

// Lazy Onigiri modules & assets for standalone single-file HTML:
// Keep game artwork, Pokédex JSON, Kitchen assets, icon packs, and translations out of the
// single-file HTML (hosted dist/web, Socrates.app, and Socratic Bridge serve them on demand).
const SINGLE_FILE_ONI_KEEP = new Set([
  ...Object.keys(allFiles).filter(k => k.startsWith("oni/assets/i18n/")),
  "oni/assets/themes.json",
  "oni/modules/settings_schema.js",
  "oni/modules/settings_ui.js",
  "oni/modules/settings_ui.css",
  "oni/modules/hashi.js",
  "oni/modules/focus_dango_modal.js",
  "oni/modules/tour.js",
]);
const oniLazyBlocks = [];
for (const rel of Object.keys(allFiles).sort()) {
  if (!SINGLE_FILE_ONI_KEEP.has(rel)) continue;
  const u8 = allFiles[rel];
  const ext = path.extname(rel).toLowerCase();
  let val = "";
  let enc = "utf8";
  if (ext === ".svg") {
    val = svgDataUrls[rel] || ("data:image/svg+xml;base64," + Buffer.from(u8).toString("base64"));
    enc = "dataurl";
  } else if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".woff2", ".wav"].includes(ext)) {
    const mime = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".woff2": "font/woff2", ".wav": "audio/wav" }[ext];
    val = `data:${mime};base64,` + Buffer.from(u8).toString("base64");
    enc = "dataurl";
  } else if (ext === ".json" || (ext === ".js" && rel.startsWith("oni/modules/"))) {
    // Read only through loadText (translations, themes, settings code): keep
    // them gzip-packed so opening the file decodes ~300 KB less text.
    val = Buffer.from(fflate.gzipSync(u8, { level: 9 })).toString("base64");
    enc = "gz";
  } else {
    val = Buffer.from(u8).toString("utf8");
  }
  const attrRel = rel.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  oniLazyBlocks.push(`<script type="text/plain" data-oni-file="${attrRel}" data-oni-enc="${enc}">${safeScript(val)}</script>`);
}

// Keep the portable file self contained. Its inert data blocks live
// outside the body that view.js replaces on navigation.
// Keep both file readers offline without parsing their payloads at startup.
const packEngine = bytes => Buffer.from(fflate.gzipSync(bytes, {level: 9})).toString("base64");
const pdfLicense = fs.readFileSync(path.join(BUILD_DIR,"node_modules/pdfjs-dist/LICENSE"),"utf8");
const pdfParts = '<script type="text/plain" id="pdfjs-license">PDF.js 5.4.624 · Mozilla Foundation\n' + safeScript(pdfLicense) + '</script>\n' + ["pdf", "pdf.worker"].map(name => {
  const bytes = fs.readFileSync(path.join(BUILD_DIR, "node_modules/pdfjs-dist/build", name + ".min.mjs"));
  return '<script type="text/plain" id="osr-' + name + '">' + packEngine(bytes) + '</script>';
}).join("\n");
const engines = `<script type="text/plain" id="osr-colpkg-engine">${packEngine(Buffer.from(fileBuild.outputFiles[0].text))}</script>
<script type="text/plain" data-packed="gzip" id="osr-wasm-sqlite">${packEngine(Buffer.from(sqliteWasmB64,"base64"))}</script>
<script type="text/plain" data-packed="gzip" id="osr-wasm-zstd">${packEngine(Buffer.from(zstdWasmB64,"base64"))}</script>
${oniLazyBlocks.join("\n")}
`;
// Icons, stylesheets and page scripts: inline here, their own cached files in the hosted build.
const dataScripts = [
  `window.__OSR_SVGS__ = ${JSON.stringify(svgDataUrls)};`,
  `window.__OSR_CSS__ = ${JSON.stringify(assetCss)};`,
  `window.__OSR_JS__ = ${JSON.stringify(assetJs)};`,
];
const singleHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<link rel="icon" href="data:image/png;base64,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">
<meta charset="utf-8">
<!-- Markup that reaches the page from a deck can't run code through an inline
     handler, even if the sanitizer (core.js) ever missed one. -->
<meta http-equiv="Content-Security-Policy" content="script-src-attr 'none'; object-src 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<!-- An opaque status bar: with black-translucent the app runs under it, and
     iOS 26 blurs and swallows taps on whatever sits in that top edge (the
     review screen's back, tutor and edit buttons). -->
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="theme-color" content="#171717" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#eeeeee" media="(prefers-color-scheme: light)">
<meta name="apple-mobile-web-app-title" content="Neurogenesis">
<title>Neurogenesis</title>
<meta name="description" content="Neurogenesis — standalone offline flashcards with FSRS scheduling, Anki .colpkg two-way sync, AnkiConnect (localhost:8765) sync, and Onigiri UI.">
<style id="osr-host-css">
  html, body { margin: 0; height: 100%; background: #eeeeee; color: #212121; font-family: "Poppins", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  @media (prefers-color-scheme: dark) { html:not([data-theme="light"]), html:not([data-theme="light"]) body { background: #171717; color: #e0e0e0; } }
  html[data-theme="dark"], html[data-theme="dark"] body { background: #171717; color: #e0e0e0; }
  #boot { position: fixed; inset: 0; display: grid; place-items: center; text-align: center; }
  #boot[hidden] { display: none; }
  #boot.out { opacity: 0; transition: opacity .25s; pointer-events: none; }
  #boot .ring { width: 28px; height: 28px; margin: 0 auto 14px; border-radius: 50%; border: 3px solid rgba(127,127,127,.25); border-top-color: #0077c8; animation: spin .8s linear infinite; }
  #bootmsg { font-size: 14px; opacity: .7; }
  #bootdiag { max-width: min(92vw, 640px); max-height: 50vh; overflow: auto; margin: 18px auto 0; padding: 10px 12px; text-align: left; white-space: pre-wrap; word-break: break-word; font: 11px/1.45 ui-monospace, Menlo, monospace; opacity: .8; border: 1px solid rgba(127,127,127,.3); border-radius: 8px; }
  #bootdiag[hidden] { display: none; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { #boot .ring { animation: none; } }
</style>
${pdfParts}\n${engines}</head>
<body>
<div id="boot" role="status"><div><div class="ring"></div><div id="bootmsg">Opening your decks\u2026</div><pre id="bootdiag" hidden></pre></div></div>
<script id="osr-ankimcp-bridge">
${safeScript(fs.readFileSync(path.join(BUILD_DIR, "src/ankimcp_bridge_shim.js"), "utf8"))}
</script>
<script>
window.OSR_VERSION = "${appVersion}";
window.OSR_BUILD = "${stamp}";
window.OSR_GAMES_PACK = ${safeScript(JSON.stringify(packManifest))};
window.OSRTrace = [];
window.osrTrace = function (m) { if (OSRTrace.length < 300) OSRTrace.push([Math.round(performance.now()), String(m).slice(0, 400)]); };
addEventListener("error", function (e) { var t = e.target; osrTrace(t && t !== window && (t.src || t.href) ? "could not load " + (t.src || t.href) : "error: " + e.message); }, true);
addEventListener("unhandledrejection", function (e) { var r = e.reason; osrTrace("rejected: " + (r && (r.message || r.code) || r)); });
${dataScripts.map(safeScript).join("\n")}
</script>
<script>
${safeScript(singleAppBundle)}
</script>
<script>
${safeScript(colpkgInlineJs)}
</script>
<script>
if (window.OSRInstallSyncAdapters) OSRInstallSyncAdapters();
if (window.OSRAI) OSRAI.install();
OSR.boot();
</script>
</body>
</html>
`;

const outHtmlPath = path.join(DIST_DIR, "Socratic Review.html");
fs.writeFileSync(outHtmlPath, singleHtml);
const singleHtmlBytes = Buffer.byteLength(singleHtml, "utf8");
const appBundleBytes = Buffer.byteLength(appBundle, "utf8");
console.log("Wrote single self-contained HTML:", outHtmlPath, "(" + (singleHtmlBytes / 1024).toFixed(0) + " KB; app.bundle.js " + (appBundleBytes / 1024).toFixed(0) + " KB)");
const maxHtmlBytes = Number(process.env.OSR_MAX_HTML_BYTES || (4 * 1024 * 1024));
// 418 KB: 400 KB plus the shared icon set (oni/icons.js, ~16 KB minified),
// which Settings, the tour and the review header draw from in this window,
// plus ~2 KB for the study queue that answering patches in place (grading
// went from ~330 ms to ~13 ms at iPad speed with 100,000 cards).
const maxBundleBytes = Number(process.env.OSR_MAX_BUNDLE_BYTES || (418 * 1024));
if (singleHtmlBytes > maxHtmlBytes) {
  throw new Error(`Build size guard failed: Socratic Review.html is ${(singleHtmlBytes / (1024 * 1024)).toFixed(2)} MB (limit ${(maxHtmlBytes / (1024 * 1024)).toFixed(2)} MB)`);
}
if (appBundleBytes > maxBundleBytes) {
  throw new Error(`Build size guard failed: js/app.bundle.js is ${(appBundleBytes / 1024).toFixed(0)} KB (limit ${(maxBundleBytes / 1024).toFixed(0)} KB)`);
}

// Static hosting variant (Mac, iPad/iPhone and Windows apps, Socratic Bridge).
// The page itself stays small and is revalidated on every open; everything big
// lives in web/assets/ under content-hashed names, so a server can cache those
// files forever (Cache-Control: immutable) and a new build only re-downloads
// the files that changed. Only .colpkg import/export fetches the engines.
const web = path.join(DIST_DIR, "web");
fs.mkdirSync(path.join(web, "js"), { recursive: true });
fs.rmSync(path.join(web, "assets"), { recursive: true, force: true });
fs.mkdirSync(path.join(web, "assets"), { recursive: true });
const hostedAssets = [];
const emitAsset = (name, ext, content) => {
  const rel = `assets/${name}.${createHash("sha256").update(content).digest("hex").slice(0, 10)}.${ext}`;
  fs.writeFileSync(path.join(web, rel), content);
  hostedAssets.push(rel);
  return rel;
};
const swapOnce = (text, from, to) => {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error("Hosted build: expected one copy of " + JSON.stringify(from.slice(0, 60)) + ", found " + (parts.length - 1));
  return parts.join(to);
};
const scriptTag = rel => `<script src="${rel}"></script>`;
const pdfAssets = {};
for (const name of ["pdf", "pdf.worker"]) pdfAssets[name] = emitAsset(name, "js", fs.readFileSync(path.join(BUILD_DIR, "node_modules/pdfjs-dist/build", name + ".min.mjs")));
fs.writeFileSync(path.join(web, "assets/pdfjs-LICENSE.txt"), "PDF.js 5.4.624 · Mozilla Foundation\n" + pdfLicense);
let hosted = swapOnce(singleHtml, `${pdfParts}\n${engines}`, `<script>
window.OSR_ASSETS = ${JSON.stringify(pdfAssets)};
if (window.isSecureContext && "serviceWorker" in navigator && !window.webkit?.messageHandlers?.socrates) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js")
    .catch(e => console.warn("Offline cache unavailable", e)));
}
</script>`);
const dataNames = ["icons", "styles", "pages"];
hosted = swapOnce(hosted, "\n" + dataScripts.map(safeScript).join("\n") + "\n</script>",
  "\n</script>\n" + dataScripts.map((js, i) => scriptTag(emitAsset(dataNames[i], "js", js))).join("\n"));
hosted = swapOnce(hosted, `<script>\n${safeScript(singleAppBundle)}\n</script>`, scriptTag(emitAsset("app", "js", singleAppBundle)));
hosted = swapOnce(hosted, `<script>\n${safeScript(colpkgInlineJs)}\n</script>`, scriptTag(emitAsset("colpkg", "js", colpkgInlineJs)));
const hostedBytes = Buffer.byteLength(hosted, "utf8");
const maxHostedBytes = Number(process.env.OSR_MAX_HOSTED_HTML_BYTES || (64 * 1024));
if (hostedBytes > maxHostedBytes) throw new Error(`Build size guard failed: web/index.html is ${(hostedBytes / 1024).toFixed(0)} KB (limit ${(maxHostedBytes / 1024).toFixed(0)} KB); move what grew into web/assets/`);
const fileEngine = wasmJs + fileBuild.outputFiles[0].text;
const hash = createHash("sha256").update(hosted).update(fileEngine);
for (const key of Object.keys(allFiles).filter(k => k.startsWith("oni/")).sort())
  hash.update(key).update(createHash("sha256").update(allFiles[key]).digest());
const version = hash.digest("hex").slice(0, 16);
const worker = fs.readFileSync(path.join(BUILD_DIR, "src/sw.js"), "utf8")
  .replace("__VERSION__", version)
  .replace('"__ASSETS__"', JSON.stringify(hostedAssets));
fs.writeFileSync(path.join(web, "index.html"), hosted);
fs.writeFileSync(path.join(web, "js/colpkg.wasm.js"), fileEngine);
fs.writeFileSync(path.join(web, "sw.js"), worker);
// Copy lazy Onigiri assets, modules, and deferred scripts into dist/web/oni/ so hosted/Bridge/Socrates.app load them on demand
fs.rmSync(path.join(web, "oni"), { recursive: true, force: true });
for (const sub of ["assets", "modules"]) {
  const srcSub = path.join(APP_DIR, "oni", sub);
  const dstSub = path.join(web, "oni", sub);
  fs.rmSync(dstSub, { recursive: true, force: true });
  if (fs.existsSync(srcSub)) fs.cpSync(srcSub, dstSub, { recursive: true, filter: (f) => !PACK_RE.test(path.relative(APP_DIR, f).split(path.sep).join("/")) });
}
console.log("Static web app:", web, "(" + (hostedBytes / 1024).toFixed(0) + " KB page + " + hostedAssets.length + " cached files in web/assets: " +
  (hostedAssets.reduce((n, rel) => n + fs.statSync(path.join(web, rel)).size, 0) / 1024).toFixed(0) + " KB)");
