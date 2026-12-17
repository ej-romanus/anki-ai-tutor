// Temporary: why does the job worker fail in WebKit?
const { chromium, webkit } = require("playwright"); const fs = require("fs"), http = require("http"), path = require("path");
const file = path.resolve(process.argv[2]);
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(r); });
server.listen(0, "127.0.0.1", async () => {
  const b = await (process.env.WEBKIT ? webkit : chromium).launch(); const p = await b.newPage();
  p.on("console", m => console.log("console:", m.type(), m.text().slice(0, 300)));
  await p.goto("http://127.0.0.1:" + server.address().port + "/"); await p.waitForFunction(() => window.OSR && OSR.mounts);
  const out = await p.evaluate(async () => {
    const K = OSRCore, res = {};
    const tryWorker = (code) => new Promise(resolve => {
      const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      const w = new Worker(url);
      const t = setTimeout(() => resolve("timeout"), 4000);
      w.onerror = e => { clearTimeout(t); resolve("error: " + [e.message, e.filename, e.lineno, e.colno].join(" | ")); };
      w.onmessage = e => { clearTimeout(t); resolve("ok " + e.data); };
    });
    res.trivial = await tryWorker("postMessage('hi')");
    const parts = { install: K.install, installTools: K.installTools, installSync: K.installSync };
    for (const [n, fn] of Object.entries(parts)) {
      if (!fn) { res[n] = "missing"; continue; }
      const code = "try{(" + fn.toString() + ")(self);postMessage('ran')}catch(e){postMessage('threw '+e+' '+(e.stack||'').slice(0,300))}";
      try { new Function(code); res[n + "_parse"] = "ok"; } catch (e) { res[n + "_parse"] = String(e); }
      res[n] = await tryWorker(code);
    }
    const all = [K.install, K.installTools, K.installSync].filter(Boolean).map(fn => "(" + fn.toString() + ")(self);").join("\n");
    try { new Function(all); res.all_parse = "ok"; } catch (e) { res.all_parse = String(e); }
    res.all = await tryWorker("try{" + all + "\npostMessage('ran')}catch(e){postMessage('threw '+e+' '+(e.stack||'').slice(0,400))}");
    res.all_plain = await tryWorker(all + "\npostMessage('ran')");
    res.trace = (window.OSRTrace || []).filter(t => /worker/.test(t[1]));
    return res;
  });
  console.log(JSON.stringify(out, null, 1)); await b.close(); server.close();
});
