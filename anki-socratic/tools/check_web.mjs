#!/usr/bin/env node
// node anki-socratic/tools/check_web.mjs WEB_DIR
// Checks a hosted build (companion/dist/web, or the web/ folder inside an app):
// the page is small, every file it loads from assets/ is there with a name that
// matches a hash of its bytes (so servers may cache it forever), and sw.js
// pre-caches exactly those files for offline use.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const web = path.resolve(process.argv[2] || "anki-socratic/companion/dist/web");
const fail = (msg) => { console.error("check_web: " + msg); process.exit(1); };
const read = (rel) => { const f = path.join(web, rel); if (!fs.existsSync(f)) fail("missing " + rel); return fs.readFileSync(f); };

const page = read("index.html").toString("utf8");
const maxPage = 64 * 1024;
if (page.length > maxPage) fail(`index.html is ${(page.length / 1024).toFixed(0)} KB (limit ${maxPage / 1024} KB): something big is inlined again`);
const scripts = [...page.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
const assetMap = /window\.OSR_ASSETS = (\{[^\n]*\});/.exec(page);
if (!assetMap) fail("index.html has no window.OSR_ASSETS");
const listed = [...scripts, ...Object.values(JSON.parse(assetMap[1]))];
if (scripts.length < 5) fail("index.html loads only " + scripts.length + " scripts from assets/");
for (const rel of listed) {
  const m = /^assets\/[\w.-]+\.([0-9a-f]{10})\.js$/.exec(rel);
  if (!m) fail("not a hashed assets/ name: " + rel);
  const sum = createHash("sha256").update(read(rel)).digest("hex").slice(0, 10);
  if (sum !== m[1]) fail(`${rel} does not match its bytes (hash ${sum})`);
}
const sw = read("sw.js").toString("utf8");
const pre = /const assets = (\[[^\]]*\])/.exec(sw);
if (!pre) fail("sw.js has no asset list");
const precached = JSON.parse(pre[1]).sort();
if (JSON.stringify(precached) !== JSON.stringify([...new Set(listed)].sort())) fail("sw.js pre-caches " + precached + " but the page loads " + listed);
if (/__VERSION__|"__ASSETS__"/.test(sw)) fail("sw.js still has build placeholders");
read("js/colpkg.wasm.js");
const extra = fs.readdirSync(path.join(web, "assets")).filter((f) => f.endsWith(".js") && !listed.includes("assets/" + f));
if (extra.length) fail("assets/ holds files the page never loads: " + extra);
console.log(`check_web: ${path.relative(process.cwd(), web) || "."} OK (page ${(page.length / 1024).toFixed(0)} KB, ${listed.length} hashed files)`);
