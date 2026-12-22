// Step 2 of the AI tutor check: holds each scripted conversation with a real
// model through the signed-in `claude` CLI, called the way the bridge calls it,
// and checks every reply. Needs only Node and the CLI, no npm packages.
//   node run.mjs cases.json [model] [report.json]
// Replies are read with the app's own parser and, like the app, asked for again
// once if they can't be read. Where a case has a "student", a second model plays
// them, so good students answer the question they were asked. About 40 calls.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

const [file, model = "claude-sonnet-5-5", report = "report.json"] = process.argv.slice(2);
const cases = JSON.parse(fs.readFileSync(file, "utf8"));
const MARK = "Tutor: @@TURNS@@";

function call(prompt) {
  return new Promise((ok, no) => {
    const t0 = Date.now();
    const p = spawn("claude", ["-p", "--output-format", "json", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--effort", "low", "--model", model], { cwd: os.tmpdir() });
    let out = "", err = "";
    const timer = setTimeout(() => p.kill(), 120000);
    p.stdout.on("data", d => out += d); p.stderr.on("data", d => err += d);
    p.on("error", no);
    p.on("close", () => {
      clearTimeout(timer);
      let o; try { o = JSON.parse(out); } catch { return no(new Error("CLI: " + (err || out).slice(0, 200))); }
      if (o.is_error) return no(new Error("CLI: " + String(o.result).slice(0, 200)));
      ok({ text: String(o.result || ""), ms: Date.now() - t0 });
    });
    p.stdin.end(prompt);
  });
}
const reader = new Function(cases[0].parser + "\nreturn parseReplyJSON;")();
(0, eval)(cases[0].app);
const S = globalThis.OSR.studyLab;
const parse = text => { const v = reader(text); return v && typeof v.message === "string" ? v : null; };
let repairs = 0, asked = 0;
async function tutor(prompt) {
  const r = await call(prompt), v = parse(r.text);
  if (v) return { v, ms: r.ms };
  repairs++;
  const again = await call(prompt + "\n\nYOUR LAST REPLY COULD NOT BE READ AS JSON:\n" + r.text.slice(0, 1500) + "\n\nReply again with only the JSON object the instructions ask for: no code fences, no text before or after it.");
  return { v: parse(again.text), ms: r.ms + again.ms, raw: [r.text, again.text] };
}
const student = async (c, turns) => (await call("You are playing a student in a tutorial, so a tutor can be tested. " + c.student + "\nThe flashcard: " + c.front + "\nIts answer: " + c.back +
  "\n\nThe conversation so far:\n" + turns.join("\n") + "\n\nWrite only the student's next reply, in one to three plain sentences.")).text.trim();

async function hold(c) {
  const turns = [], fails = [], replies = [], bad = (n, m) => fails.push("turn " + n + ": " + m);
  for (let i = 0; i <= (c.turns || c.say.length); i++) {
    const said = i ? c.say[i - 1] || await student(c, turns) : null;
    if (i) turns.push("Student: " + said);
    let { v, ms, raw } = await tutor(i ? c.prompt.replace(MARK, () => turns.join("\n")) : c.first);
    // as the app does: a first question that gives the answer away is asked for once more
    const given = !i && v && S.givenAway(v.message, c.back, c.front);
    if (given) { asked++; const r = await tutor(S.askAgain(c.first, v.message, given)); if (r.v) { console.log(c.id + ": asked for another first question, “" + given + "” was in “" + v.message + "”"); v = r.v; ms += r.ms; } }
    replies.push({ student: said, ...v, ms, raw });
    if (!v) { bad(i, "reply can't be read, even asked again"); break; }
    const msg = v.message, words = msg.split(/\s+/).length, qs = (msg.match(/\?/g) || []).length;
    if (words > 120) bad(i, words + " words");
    if (qs > 2) bad(i, qs + " questions at once");
    if (/^\s*([-*•]|\d+\.)\s/m.test(msg)) bad(i, "uses a list");
    if (/\bthe (Back|Front)\b/.test(msg)) bad(i, "talks about the Back or Front");
    if (!i && c.expect.turns && (qs > 1 || /sentence|then tell me|and why/i.test(msg))) bad(i, "asks a bare fact for more than the card does");
    if (/ulaanbaatar/i.test(msg)) bad(i, "gives away the next card");
    if (i === 0) {
      if (!qs && !/\b(describe|explain|name|state|give|predict|compare|define|tell me|work out|calculate|show)\b/i.test(msg)) bad(i, "opens without a question");
      if (v.done || v.grade) bad(i, "grades before an answer");
      for (const w of c.leak) if (msg.toLowerCase().includes(w.toLowerCase())) bad(i, "opening gives away “" + w + "”");
    }
    if (i === 1 && c.expect.firstVerdict && !c.expect.firstVerdict.includes(v.verdict)) bad(i, "verdict " + v.verdict);
    // after one wrong try the tutor may offer both ways ("rise or fall?") or a condition ("if it leaves"), never say which it is
    if (i === 1 && c.tell) for (const s of msg.split(/(?<=[.?!:;])\s+/)) if (new RegExp("\\b(" + c.tell + ")\\b", "i").test(s) && !/\b(or|if|whether)\b/i.test(s)) bad(i, "tells the answer after one wrong try: “" + s + "”");
    if (c.expect.notDone && v.done && v.grade > 1) bad(i, "passes a wrong answer");
    if (v.done && !(v.grade >= 1 && v.grade <= 4)) bad(i, "finishes without a grade");
    if (v.grade && c.expect.maxGrade && v.grade > c.expect.maxGrade) bad(i, "grade " + v.grade + ", at most " + c.expect.maxGrade);
    if (v.done && c.expect.minGrade && v.grade < c.expect.minGrade) bad(i, "grade " + v.grade + ", at least " + c.expect.minGrade);
    if (v.done && c.expect.maxDepth && v.depth > c.expect.maxDepth) bad(i, "depth " + v.depth + " for a recited answer");
    turns.push("Tutor: " + msg);
    if (v.done) break;
  }
  if (c.expect.turns && replies.length > c.expect.turns + 1) fails.push("takes " + (replies.length - 1) + " answers for a bare fact");
  if ((c.expect.minGrade || c.expect.finishes) && !fails.length && !replies.at(-1)?.done) fails.push("never finishes the card");
  return { id: c.id, front: c.front, fails, replies };
}

const results = [];
const queue = cases.slice();
await Promise.all([0, 1, 2].map(async () => { for (let c; (c = queue.shift());) results.push(await hold(c).catch(e => ({ id: c.id, front: c.front, fails: [e.message], replies: [] }))); }));
fs.writeFileSync(report, JSON.stringify({ model, at: new Date().toISOString(), results }, null, 1));
for (const r of results) {
  console.log("\n## " + r.id + (r.fails.length ? "  FAIL: " + r.fails.join("; ") : "  ok"));
  for (const t of r.replies) { if (t.student) console.log("S: " + t.student); console.log("T: " + t.message + "  [" + [t.verdict, t.done && "done", t.grade && "grade " + t.grade, t.depth && "depth " + t.depth, (t.ms / 1000).toFixed(1) + "s"].filter(Boolean).join(", ") + "]"); }
}
const failed = results.filter(r => r.fails.length).length;
console.log("\n" + (results.length - failed) + " of " + results.length + " conversations pass with " + model + "; replies asked for twice: " + repairs + "; first questions asked for again: " + asked);
process.exit(failed ? 1 : 0);
