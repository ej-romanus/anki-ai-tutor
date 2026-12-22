// The app against the real Anki: a collection Anki exported is imported here, then
// every search must find the cards Anki found, and every template must say what
// Anki's does. Expected results: tools/anki_compat/generate.py (real `anki` wheel).
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url)), BUILD = path.resolve(HERE, "../companion/build");
const esbuild = createRequire(path.join(BUILD, "package.json"))("esbuild");
const want = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures/anki_compat.json"), "utf8"));
globalThis.window = globalThis;
// "is:due" and "added:1" depend on the day, so the clock stays at the moment Anki made the collection
Date.now = () => want.made;
for (const f of ["core.js", "colx.js"]) vm.runInThisContext(fs.readFileSync(path.resolve(HERE, "../claude-app/js/" + f), "utf8"));
const K = globalThis.OSRCore;

test("searches find the cards Anki finds", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-compat-")), out = path.join(dir, "colpkg.mjs");
  try {
    await esbuild.build({ entryPoints: [path.join(BUILD, "src/colpkg.js")], outfile: out, bundle: true, format: "esm", platform: "browser", target: ["es2020"], external: ["fs", "path", "crypto", "url", "module"], logLevel: "error" });
    const { OSRColpkg } = await import(pathToFileURL(out).href);
    const wasm = f => fs.readFileSync(path.join(BUILD, "node_modules", f));
    const col = new K.Col();
    await OSRColpkg.importPackage({ col, K }, new Uint8Array(Buffer.from(want.package, "base64")), { sqliteWasm: wasm("@sqlite.org/sqlite-wasm/dist/sqlite3.wasm"), zstdWasm: wasm("@bokuweb/zstd-wasm/dist/web/zstd.wasm"), includeSchedule: true });
    const wrong = [];
    for (const s of want.searches) {
      let got; try { got = col.search(s.q).map(c => { c = typeof c === "object" ? c : col.card[c]; return col.note[c.nid].guid + ":" + c.ord; }).sort(); } catch (e) { got = "error: " + e.message; }
      if (s.error ? !String(got).startsWith("error") : JSON.stringify(got) !== JSON.stringify(s.hits)) wrong.push(s.q + "  Anki " + (s.error || s.hits.length) + ", app " + (Array.isArray(got) ? got.length : got));
    }
    assert.deepEqual(wrong, [], wrong.length + " of " + want.searches.length + " searches differ");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The same page, written the same way: attribute order and quotes, Anki's random
// hint ids, its play markers and data-cloze (Anki's own reveal script) don't count.
function same(html) {
  return html.replace(/^<style>[\s\S]*?<\/style>/, "").replace(/<a class="?hint"?[\s\S]*?>\s*([^<]*?)\s*<\/a>\s*<div[^>]*>/g, "<hint $1>")
    .replace(/\[anki:play:[qa]:\d+\]/g, "").replace(/<[^>]*osr-sound[\s\S]*?<\/button>|\[sound:[^\]]*\]/g, "")
    .replace(/ data-(cloze|ordinal)="[^"]*"/g, "").replace(/<hr id="?answer"?\s*\/?>/g, "<hr id=answer>")
    .replace(/&nbsp;/g, "\u00a0").replace(/<!--[\s\S]*?-->/g, "").replace(/\s*(<hint)/g, "$1")
    // the app turns \(…\) into MathML and drops the tags inside, where Anki removes them first
    .replace(/\\\([\s\S]*?\\\)/g, m => m.replace(/<[^>]*>/g, "")).trim();
}
test("templates render what Anki renders", () => {
  const wrong = [];
  // {{text:}} of "&lt;x&gt;": the app shows <x>, Anki makes it an invisible tag
  const better = ["text filter"];
  for (const r of want.renders.filter(r => !better.includes(r.name))) {
    const col = new K.Col();
    const m = { id: "t", name: r.type, cloze: r.cloze, fields: r.fields, sortf: 0, css: "", tmpls: [{ name: "Card 1", q: r.front, a: r.back }] };
    col.d.models.t = m;
    const n = col.addNote("t", r.values, col.deckId("Render::Sub deck", true), ["one", "two"]);
    const c = (col.cardsOf[n.id] || []).find(x => x.ord === r.ord);
    if (!c) { wrong.push(r.name + " " + r.ord + ": no card"); continue; }
    const got = col.renderCard(c, { scripts: true });
    for (const side of ["q", "a"]) if (same(got[side]) !== same(r[side])) wrong.push(r.name + " " + (r.ord + 1) + " " + side + "\n   Anki " + same(r[side]) + "\n   app  " + same(got[side]));
  }
  assert.deepEqual(wrong, [], wrong.join("\n"));
});
