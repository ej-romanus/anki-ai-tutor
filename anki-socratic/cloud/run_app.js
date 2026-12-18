// Runs the Socratic Review app headless on a snapshot of its collection,
// syncs it with Anki through the add-on's bridge, and writes the changes as
// inbox documents for the app to apply when it next opens.
//
//   node run_app.js --app DIR --snapshot FILE --bridge URL --out DIR [--push-only] [--user ID] [--inbox-limit CHARS]
//
// When the changes come to more than --inbox-limit characters (a first sync
// of a big collection), it writes a backup of the synced collection for the
// app's Restore instead of inbox documents.
//
// FILE is the output of db_list with as_file: one JSON object per line
// (id, data, version, ...). Prints a JSON summary on the last line.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');

const args = {}; for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i]; if (a.startsWith('--')) { const k = a.slice(2); const v = process.argv[i + 1]; if (!v || v.startsWith('--')) args[k] = true; else { args[k] = v; i++; } } }
for (const k of ['app', 'snapshot', 'bridge', 'out']) if (!args[k]) { console.error('missing --' + k); process.exit(2); }

function readSnapshot(file) {
  const map = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const i = line.indexOf('{'); if (i < 0) continue;
    let o; try { o = JSON.parse(line.slice(i)); } catch (e) { continue; }
    if (o && o.id && o.data) map[o.id] = o.data;
  }
  return map;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.txt': 'text/plain', '.json': 'application/json' };
function serve(root) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^([/\\])+/, '');
      const f = path.join(root, p || 'index.html');
      if (!f.startsWith(path.resolve(root)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

(async () => {
  const snap = readSnapshot(args.snapshot);
  // Inbox documents are x-<id>-<part> with an inbox field; x-wallpaper / x-avatar
  // (store.js extras) share the prefix but are not inbox and never go away.
  const inboxLeft = Object.keys(snap).filter((k) => k.startsWith('x-') && snap[k] && snap[k].inbox);
  if (inboxLeft.length) {
    // The app hasn't opened since the last run: its changes aren't in the account yet.
    console.log(JSON.stringify({ ok: false, reason: 'inbox_pending', docs: inboxLeft }));
    process.exit(3);
  }
  const srv = await serve(path.resolve(args.app));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(({ snap, user, bridge, token }) => {
    if (window.top !== window) return;
    window.OSR_NO_AUTOSYNC = true;
    const docs = Object.assign({}, snap);
    const db = { collection: () => ({
      get: async () => ({ metadata: {}, docs: Object.keys(docs).map((id) => ({ id, data: () => JSON.parse(JSON.stringify(docs[id])) })) }),
      doc: (id) => ({ set: async (v) => { docs[id] = v; }, delete: async () => { delete docs[id]; } }),
    }) };
    window.claude = { use: async (n) => {
      if (n === 'db') return db;
      if (n === 'user') return { id: async () => user };
      if (n === 'mcp') return { callTool: (s, tool, input) => fetch(bridge, { method: 'POST', headers: { 'X-OSR-Token': token }, body: JSON.stringify({ tool, input }) }).then((r) => r.json()).then((x) => ({ payload: x })) };
      return null;
    } };
  }, { snap, user: args.user || 'runner', bridge: args.bridge, token: process.env.OSR_CLOUD_BRIDGE_TOKEN || '' });
  const p = await ctx.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base + '/index.html');
  await p.waitForFunction(() => window.OSR && OSR.col && OSR.sync && OSRStore.S.mode !== 'pending', null, { timeout: 60000 });
  const result = await p.evaluate(async ({ pushOnly }) => {
    const Store = OSRStore, I = OSRInbox;
    const before = JSON.parse(JSON.stringify(OSR.col.d));
    const ok = await OSR.sync.connect();
    if (!ok) return { ok: false, reason: 'bridge', note: OSR.sync.note };
    let report;
    if (pushOnly) {
      // the example deck never goes to Anki
      OSR.col.d.notes.filter((n) => n.example).forEach((n) => OSR.col.deleteNote(n.id, true));
      report = { push: await OSR.sync.push() };
    } else report = await OSR.sync.run({});
    OSR.col.reindex();
    const delta = I.compute(before, OSR.col.d, Store.packRev);
    const n = I.count(delta);
    if (!n) return { ok: true, report, changes: 0, parts: [] };
    const id = Date.now().toString(36);
    const parts = await I.pack(delta, id);
    // check the parts round-trip before anything leaves this machine
    const map = {}; parts.forEach((x) => { map[x.key] = x.doc; });
    const back = await I.read(map);
    if (!back.length || I.canon(back[0].delta) !== I.canon(delta)) return { ok: false, reason: 'pack' };
    const count = (k) => delta[k].set.length + delta[k].gone.length;
    return { ok: true, report, changes: n, notes: count('notes'), cards: count('cards'), reviews: count('revlog'), meta: Object.keys(delta.meta), id, parts };
  }, { pushOnly: !!args['push-only'] });
  const limit = +(args['inbox-limit'] || 150000);
  if (result.parts && result.parts.reduce((s, x) => s + JSON.stringify(x.doc).length, 0) > limit) {
    // too big to pass through storage writes: hand over a backup to restore instead
    const col = await p.evaluate(() => OSR.col.d);
    fs.mkdirSync(args.out, { recursive: true });
    const f = path.join(args.out, 'socratic-review-from-ankiweb-' + new Date().toISOString().slice(0, 10) + '.json');
    fs.writeFileSync(f, JSON.stringify({ kind: 'osr-backup', ver: 1, at: Date.now(), col }));
    result.backup = f; result.backupNotes = col.notes.length; delete result.parts;
  }
  if (errs.length) result.pageErrors = errs;
  if (result.parts) {
    fs.mkdirSync(args.out, { recursive: true });
    result.files = result.parts.map((x) => { const f = path.join(args.out, x.key + '.json'); fs.writeFileSync(f, JSON.stringify({ key: x.key, doc: x.doc })); return f; });
    result.bytes = result.parts.reduce((s, x) => s + JSON.stringify(x.doc).length, 0);
    delete result.parts;
  }
  await b.close(); srv.close();
  console.log(JSON.stringify(result));
  process.exit(result.ok ? 0 : 1);
})().catch((e) => { console.log(JSON.stringify({ ok: false, reason: 'error', message: String(e && e.message || e) })); process.exit(1); });
