// Scores small on-device models at marking free-text answers: does the student's answer mean
// what the card says? Prints every raw score as JSON lines, so thresholds can be chosen later.
//   npm i @huggingface/transformers@4.3.2; node tools/answer_check/score.mjs model[:dtype] file.json...
import fs from "node:fs";
import { AutoTokenizer, AutoModelForSequenceClassification } from "@huggingface/transformers";
const [spec, ...files] = process.argv.slice(2), [model, dtype = "q8"] = spec.split(":");
const t0 = Date.now(), tok = await AutoTokenizer.from_pretrained(model), net = await AutoModelForSequenceClassification.from_pretrained(model, { dtype });
const labels = Object.values(net.config.id2label).map(x => String(x).toLowerCase());
console.error(model, dtype, labels.join(), "loaded in", Date.now() - t0, "ms");
const soft = a => { const m = Math.max(...a), e = a.map(x => Math.exp(x - m)), s = e.reduce((p, x) => p + x, 0); return e.map(x => +(x / s).toFixed(3)); };
const judge = async (a, b) => { const r = await net(tok(a, { text_pair: b, truncation: true })); return Object.fromEntries(soft([...r.logits.data]).map((x, i) => [labels[i][0], x])); };
let ms = 0, n = 0;
for (const f of files) for (const [q, a, good, bad] of JSON.parse(fs.readFileSync(f, "utf8"))) for (const [ok, list] of [[1, good], [0, bad]]) for (const said of list) {
  const t = Date.now(), card = q + " " + a, answer = q + " " + said;
  const cs = await judge(card, answer), sc = await judge(answer, card); ms += Date.now() - t; n++;
  console.log("@@" + JSON.stringify({ m: model.split("/")[1], f: f.split("/").pop(), a, said, ok, cs, sc }));
}
console.error((ms / n).toFixed(0) + " ms an answer");
