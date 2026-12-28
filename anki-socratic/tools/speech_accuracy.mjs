// How many words the bigger speech models get wrong, for when there is no
// graphics processor to run them live as tests/speech.browser.cjs does. The same
// models, versions and settings as js/speech.js, on the processor, so its times
// say nothing about the app's.
//   MODULES=<folder with @huggingface/transformers in its node_modules>
//   node tools/speech_accuracy.mjs medium|large|xl <folder of .wav and .txt, 16 kHz>
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [size, dir] = process.argv.slice(2);
const lib = createRequire(path.join(process.env.MODULES || process.cwd(), "x.js")).resolve("@huggingface/transformers");
const { pipeline } = await import(pathToFileURL(lib).href);
const source = fs.readFileSync(new URL("../claude-app/js/speech.js", import.meta.url), "utf8");
const model = new Function("return " + source.match(/var MODELS = (\[[\s\S]*?\n {2}\]);/)[1])().find(m => m.id === size);
console.log(model.repo, model.revision);

const words = s => s.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(Boolean);
function wrong(want, got) {
  let row = Array.from({ length: got.length + 1 }, (_, i) => i);
  want.forEach((w, i) => { const next = [i + 1]; got.forEach((g, j) => next.push(Math.min(row[j] + (w === g ? 0 : 1), row[j + 1] + 1, next[j] + 1))); row = next; });
  return row[got.length];
}
function pcm(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(24) !== 16000 || b.readUInt16LE(22) !== 1 || b.readUInt16LE(34) !== 16) throw Error(file + " isn't 16 kHz, one channel, 16 bits");
  const at = b.indexOf("data", 36) + 8, n = (b.length - at) >> 1, x = new Float32Array(Math.max(n, 16000));
  for (let i = 0; i < n; i++) x[i] = b.readInt16LE(at + i * 2) / 32768;
  return x;
}

const asr = await pipeline("automatic-speech-recognition", model.repo, { revision: model.revision, device: "cpu", dtype: model.dtype[0] });
const sets = {};
for (const name of fs.readdirSync(dir).filter(f => f.endsWith(".wav")).sort()) {
  const want = fs.readFileSync(path.join(dir, name.replace(/wav$/, "txt")), "utf8").trim(), x = pcm(path.join(dir, name));
  const got = (await asr(x, model.any ? { language: "en", task: "transcribe" } : { max_new_tokens: Math.ceil(x.length / 16000 * 7) + 4 })).text.trim();
  const bad = wrong(words(want), words(got)), set = sets[name.split("-")[0]] ||= { n: 0, bad: 0, of: 0 };
  set.n++; set.bad += bad; set.of += words(want).length;
  console.log(name + "  " + bad + "/" + words(want).length + " wrong" + (bad ? "\n   want " + want + "\n   got  " + got : ""));
}
for (const [name, s] of Object.entries(sets)) {
  console.log("RESULT " + size + " " + name + ": " + s.n + " recordings, " + (s.bad / s.of * 100).toFixed(1) + "% of words wrong (accuracy only)");
  if (s.bad / s.of > 0.15) process.exitCode = 1;
}
