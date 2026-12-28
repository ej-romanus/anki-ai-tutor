// A trial, not kept: how accurate is Parakeet TDT, and how fast on one thread?
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const [dir, only] = process.argv.slice(2), req = createRequire(path.join(process.env.MODULES, "x.js"));
const ort = req("onnxruntime-node"), HUB = "https://huggingface.co/";
const get = async u => { const r = await fetch(u); if (!r.ok) throw Error(u + " " + r.status); return Buffer.from(await r.arrayBuffer()); };
const info = async repo => { const j = await (await fetch(HUB + "api/models/" + repo + "?blobs=true")).json(); console.log(repo, j.sha, j.cardData && j.cardData.license); for (const f of j.siblings || []) if ((f.size || 0) > 1e5 || /json|txt/.test(f.rfilename)) console.log("   ", f.rfilename, f.size); return j.sha; };
const words = s => s.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(Boolean);
function wrong(want, got) { let row = Array.from({ length: got.length + 1 }, (_, i) => i); want.forEach((w, i) => { const next = [i + 1]; got.forEach((g, j) => next.push(Math.min(row[j] + (w === g ? 0 : 1), row[j + 1] + 1, next[j] + 1))); row = next; }); return row[got.length]; }
function pcm(file) { const b = fs.readFileSync(file), at = b.indexOf("data", 36) + 8, n = (b.length - at) >> 1, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(at + i * 2) / 32768; return x; }
const open = async (b, threads) => ort.InferenceSession.create(b, { intraOpNumThreads: threads, interOpNumThreads: 1 });
const say = (n, s) => console.log("   ", n, JSON.stringify(s.inputMetadata || s.inputNames), "=>", JSON.stringify(s.outputMetadata || s.outputNames));

async function parakeet(repo, encoder, decoder) {
  const sha = await info(repo), at = HUB + repo + "/resolve/" + sha + "/";
  const vocab = []; for (const l of (await get(at + "vocab.txt")).toString().split("\n")) { const m = l.match(/^(.*) (\d+)$/); if (m) vocab[+m[2]] = m[1]; }
  const mel = await open(await get(at + "nemo128.onnx"), 1), enc = await open(await get(at + encoder), 1), dec = await open(await get(at + decoder), 1), blank = vocab.length - 1;
  console.log(vocab.length, vocab[blank]); say("mel", mel); say("enc", enc); say("dec", dec);
  const T = (type, data, dims) => new ort.Tensor(type, data, dims);
  return async x => {
    const f = await mel.run({ waveforms: T("float32", x, [1, x.length]), waveforms_lens: T("int64", BigInt64Array.of(BigInt(x.length)), [1]) });
    const e = await enc.run({ audio_signal: f.features, length: f.features_lens });
    const [, D, N] = e.outputs.dims, d = e.outputs.data, len = Number(e.encoded_lengths.data[0]);
    let a = T("float32", new Float32Array(1280), [2, 1, 640]), b = a, last = blank, t = 0, stuck = 0, text = "";
    while (t < len) {
      const frame = new Float32Array(D); for (let i = 0; i < D; i++) frame[i] = d[i * N + t];
      const r = await dec.run({ encoder_outputs: T("float32", frame, [1, D, 1]), targets: T("int32", Int32Array.of(last), [1, 1]), target_length: T("int32", Int32Array.of(1), [1]), input_states_1: a, input_states_2: b });
      const l = r.outputs.data; let k = 0, s = vocab.length;
      for (let i = 1; i < vocab.length; i++) if (l[i] > l[k]) k = i;
      for (let i = s + 1; i < l.length; i++) if (l[i] > l[s]) s = i;
      let go = s - vocab.length;
      if (k !== blank) { text += vocab[k]; last = k; a = r.output_states_1; b = r.output_states_2; }
      if (!go && (k === blank || ++stuck > 9)) go = 1;
      if (go) stuck = 0;
      t += go;
    }
    return text.replace(/\u2581/g, " ").trim();
  };
}

const RUNS = {
  ultra: () => parakeet("Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx", "w4a8/encoder-model.w4a8.onnx", "int8/decoder_joint-model.int8.onnx"),
  v3: () => parakeet("Olicorne/parakeet-tdt-0.6b-v3-optimized-onnx", "w4a8/encoder-model.w4a8.onnx", "int8/decoder_joint-model.int8.onnx")
};
for (const name of only ? [only] : Object.keys(RUNS)) try {
  const asr = await RUNS[name](), sets = {};
  for (const wav of fs.readdirSync(dir).filter(f => f.endsWith(".wav")).sort()) {
    const want = fs.readFileSync(path.join(dir, wav.replace(/wav$/, "txt")), "utf8").trim(), x = pcm(path.join(dir, wav)), t0 = performance.now(), got = await asr(x), ms = performance.now() - t0;
    const bad = wrong(words(want), words(got)), s = sets[wav.split("-")[0]] ||= { n: 0, bad: 0, of: 0, ms: 0, sec: 0 };
    s.n++; s.bad += bad; s.of += words(want).length; s.ms += ms; s.sec += x.length / 16000;
    console.log(wav + "  " + bad + "/" + words(want).length + " wrong  " + Math.round(ms) + " ms" + (bad ? "\n   want " + want + "\n   got  " + got : ""));
  }
  for (const [k, s] of Object.entries(sets)) console.log("RESULT try-" + name + " " + k + ": " + s.n + " recordings, " + (s.bad / s.of * 100).toFixed(1) + "% of words wrong, " + (s.sec * 1000 / s.ms).toFixed(1) + " times faster than real time on one thread");
} catch (e) { console.log("FAILED " + name, e); }
const m = "Masterx/moonshine-streaming-medium-ONNX", sha = await info(m);
console.log((await get(HUB + m + "/resolve/" + sha + "/streaming_config.json")).toString());
