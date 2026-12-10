// After the inbox documents are written to the app's storage: checks that
// what was stored is exactly what the runner made.
//   node verify_inbox.js OUTDIR DBFILE
// DBFILE is db_list's as_file output of the app's collection, read after the
// writes. Prints {ok, missing, different}; exits 1 unless every part matches.
const fs = require('fs'), path = require('path'), vm = require('vm');
const [OUT, DB] = process.argv.slice(2);
const win = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'claude-app', 'js', 'inbox.js'), 'utf8'), { window: win, Math, JSON, Object, Array, String, Promise, Date });
const I = win.OSRInbox;
const stored = {};
for (const line of fs.readFileSync(DB, 'utf8').split('\n')) {
  const i = line.indexOf('{'); if (i < 0) continue;
  try { const o = JSON.parse(line.slice(i)); if (o && o.id) stored[o.id] = o.data; } catch (e) { /* not a document line */ }
}
const missing = [], different = [];
for (const f of fs.readdirSync(OUT).filter((x) => /^x-.*\.json$/.test(x))) {
  const { key, doc } = JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8'));
  if (!(key in stored)) missing.push(key);
  else if (I.canon(stored[key]) !== I.canon(doc) || I.hash(stored[key].d) !== stored[key].sum) different.push(key);
}
const ok = !missing.length && !different.length;
console.log(JSON.stringify({ ok, missing, different }));
process.exit(ok ? 0 : 1);
