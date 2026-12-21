// Temporary: finds which step ends Chromium on the CI machine.
const { chromium } = require("playwright");
const steps = {
  store: `await put(dir)`,
  read: `await put(dir); await get()`,
  readName: `await put(dir); (await get()).name`,
  permission: `await dir.queryPermission({ mode: "readwrite" })`,
  permissionRead: `await put(dir); await (await get()).queryPermission({ mode: "readwrite" })`,
  writeRead: `await put(dir); const d = await get(); const u = await (await d.getFileHandle("b", { create: true })).createWritable(); await u.write("{}"); await u.close()`,
  removeOne: `await dir.removeEntry("a")`,
  removeRead: `await put(dir); await (await get()).removeEntry("a")`,
};
(async () => {
  for (const kind of ["shell", "chrome", "profile"]) for (const [step, body] of Object.entries(steps)) {
    const name = kind + " " + step; let end = "", b, cx;
    if (kind === "profile") { cx = await chromium.launchPersistentContext("", { channel: "chromium" }); b = cx; }
    else { b = await chromium.launch(kind === "chrome" ? { channel: "chromium" } : {}); cx = await b.newContext(); }
    b.on(kind === "profile" ? "close" : "disconnected", () => { end = "BROWSER ENDED"; });
    try {
      const p = await cx.newPage();
      await p.route(/^https?:/, r => r.fulfill({ body: "<p>x", contentType: "text/html" })); await p.goto("https://socrates.test/");
      await p.evaluate(`(async () => {
        const open = () => new Promise((ok, no) => { const r = indexedDB.open("x", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        const put = async v => { const db = await open(), t = db.transaction("s", "readwrite"); t.objectStore("s").put({ v }, 1); await new Promise((ok, no) => { t.oncomplete = ok; t.onabort = () => no(t.error); }); db.close(); };
        const get = async () => { const db = await open(), r = db.transaction("s").objectStore("s").get(1); await new Promise((ok, no) => { r.onsuccess = ok; r.onerror = () => no(r.error); }); db.close(); return r.result.v; };
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("D", { create: true });
        const w = await (await dir.getFileHandle("a", { create: true })).createWritable(); await w.write("{}"); await w.close();
        ${body};
      })()`);
      await p.waitForTimeout(700);
      console.log(name, end || "ok");
    } catch (e) { console.log(name, end, e.message.split("\n")[0]); }
    await b.close().catch(() => {});
  }
})();
