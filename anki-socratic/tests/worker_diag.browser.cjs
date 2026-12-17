// Temporary: why does the job worker fail in WebKit?
const { chromium, webkit } = require("playwright"); const fs = require("fs"), http = require("http"), path = require("path");
const file = path.resolve(process.argv[2]);
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(r); });
server.listen(0, "127.0.0.1", async () => {
  const b = await (process.env.WEBKIT ? webkit : chromium).launch();
  const origin = "http://127.0.0.1:" + server.address().port + "/";
  async function fresh() {
    const p = await b.newPage();
    await p.route("**/*", r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
    await p.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await p.goto(origin); await p.waitForFunction(() => window.OSR && OSR.mounts); return p;
  }
  const trace = p => p.evaluate(() => (window.OSRTrace || []).filter(t => /worker/.test(t[1])));
  let p = await fresh();
  console.log("A json:", await p.evaluate(() => OSR.jobs.task("json", { a: 1 }, e => "fallback " + e).then(String)), JSON.stringify(await trace(p)));
  console.log("A summary small:", await p.evaluate(() => OSR.jobs.task("summary", OSR.col.summaryInput(), e => "fallback " + e).then(r => typeof r)), JSON.stringify(await trace(p)));
  await p.close();
  for (const n of [2000, 20000]) {
    p = await fresh();
    await p.evaluate(n => { const C = new OSR.K.Col(); const ids = Array.from({ length: 50 }, (_, i) => C.deckId("D::" + i, true)); for (let i = 0; i < n; ++i) C.addNote("basic", ["Q" + i, "A" + i], ids[i % 50]); C.d.settings = { autoSync: false }; OSR.restore(C.d); }, n);
    await p.waitForTimeout(1500);
    const info = await p.evaluate(async () => {
      const inp = OSR.col.summaryInput(), size = JSON.stringify(inp).length;
      const echo = await new Promise(res => { const u = URL.createObjectURL(new Blob(["onmessage=e=>postMessage(typeof e.data)"])); const w = new Worker(u); w.onerror = e => res("echo error " + e.message); w.onmessage = e => res("echo ok " + e.data); w.postMessage(inp); setTimeout(() => res("echo timeout"), 5000); });
      const sum = await OSR.jobs.task("summary", inp, e => "fallback " + e).then(r => typeof r === "string" ? r : "ok");
      let local; try { OSRCore.summary(inp); local = "ok"; } catch (e) { local = String(e); }
      return { size, echo, sum, local, keys: Object.keys(inp) };
    });
    console.log("B" + n, JSON.stringify(info), JSON.stringify(await trace(p)));
    await p.close();
  }
  await b.close(); server.close();
});
