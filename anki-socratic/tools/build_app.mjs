// Builds the published copy of claude-app/: the same app, smaller and in
// fewer files, so it opens faster on a phone.
//
//   npm i esbuild            (once, in the folder you run this from)
//   node anki-socratic/tools/build_app.mjs anki-socratic/claude-app OUT_DIR
//
// - index.html loads one minified script (js/app.bundle.js) from the host module graph;
// - each kind of page (home, tab, review, congrats) gets a few minified
//   scripts in place of up to ten: its own (b/PAGE.js) and the ones it
//   shares with other pages (b/shared-HASH.js), named in window.OSRBundles;
// - stylesheets are minified where they are;
// - scripts that now live only in a bundle are left out.
// The sources in claude-app/ load exactly as before when served as they are.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const [SRC, OUT] = process.argv.slice(2);
if (!SRC || !OUT) { console.error('usage: build_app.mjs SRC OUT'); process.exit(2); }
const esbuild = createRequire(path.join(process.cwd(), 'x.js'))('esbuild');
const TARGET = ['safari14', 'chrome90', 'firefox90'];

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(SRC, OUT, { recursive: true, filter: (f) => !/(^|\/)dev\.html$/.test(f) });
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
const min = async (code, loader) => (await esbuild.transform(code, { loader, minify: true, target: TARGET, legalComments: 'none' })).code;
// Scripts run one after another as separate files: keep each one's own
// statements apart when they share a file.
const join = (files) => files.map((f) => '// ' + f + '\n' + read(f) + '\n;').join('\n');

// the page lists, as the app itself defines them
const win = {};
vm.runInNewContext(read('js/core.js') + '\n' + read('js/pages.js'), { window: win, Math, JSON, Date, Object, Array, String, Number, RegExp, console });
const assets = win.OSRPages.assets;

// Most of each page's scripts are the same on every page (localization,
// cmdk, tabs, tabsx, look). Scripts in a row that the same pages use go into
// one file, named by its content, that each of those pages loads: fetched
// and cached once for all screens. window.OSRBundles names each page's files
// in the order the scripts ran before.
const bundled = new Set(), map = {}, chunks = new Map();
fs.mkdirSync(path.join(OUT, 'b'), { recursive: true });
const lists = {};
for (const page of Object.keys(assets)) lists[page] = ['oni/localization.js'].concat(assets[page].js);
const usedBy = (f) => Object.keys(lists).filter((p) => lists[p].includes(f)).join(',');
for (const page of Object.keys(lists)) {
  const runs = [];
  for (const f of lists[page]) {
    bundled.add(f);
    const last = runs[runs.length - 1];
    if (last && last.users === usedBy(f)) last.files.push(f); else runs.push({ users: usedBy(f), files: [f] });
  }
  let own = 0;
  map[page] = [];
  for (const run of runs) {
    const code = await min(join(run.files), 'js');
    const name = run.users.includes(',')
      ? 'b/shared-' + crypto.createHash('sha256').update(code).digest('hex').slice(0, 8) + '.js'
      : 'b/' + page + (own++ ? '-' + own : '') + '.js';
    chunks.set(name, code);
    map[page].push(name);
  }
}
for (const [name, code] of chunks) fs.writeFileSync(path.join(OUT, name), code);

// index.html: one script for the app
let html = read('index.html');
// the start-up record names the build it ran (index.html)
html = html.replace('window.OSR_BUILD = "source"', 'window.OSR_BUILD = "' + new Date().toISOString().slice(0, 16) + '"');
const host = await esbuild.build({
  absWorkingDir: path.resolve(SRC), stdin: { contents: 'import "./js/host.mjs";', resolveDir: path.resolve(SRC) }, bundle: true,
  target: TARGET, format: 'esm', write: false, metafile: true, minify: true, legalComments: 'none'
});
const appFiles = Object.keys(host.metafile.inputs).filter(f => f !== "<stdin>");
appFiles.forEach(f => bundled.add(f));
fs.writeFileSync(path.join(OUT, 'js', 'app.bundle.js'), 'window.OSRBundles=' + JSON.stringify(map) + ';\n' + host.outputFiles[0].text);
html = html.replace(/<script type="module">.*?<\/script>/, '<script src="js/app.bundle.js"></script>\n<script>OSR.boot();</script>\n'.trim());
fs.writeFileSync(path.join(OUT, 'index.html'), html);

// minify what stays as its own file
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk(SRC).map((f) => path.relative(SRC, f))) {
  if (f.endsWith('.css')) fs.writeFileSync(path.join(OUT, f), await min(read(f), 'css'));
  else if (f.startsWith('oni/modules/') && f.endsWith('.js') && !f.endsWith('.min.js')) {
    fs.writeFileSync(path.join(OUT, f), await min(read(f), 'js'));
  }
}
// drop the scripts that only a bundle uses
for (const f of bundled) fs.rmSync(path.join(OUT, f), { force: true });

const size = (d) => walk(d).filter((f) => /\.(js|css|html)$/.test(f)).reduce((s, f) => s + fs.statSync(f).size, 0);
console.log(JSON.stringify({ bundles: map, appScripts: appFiles.length, sourceBytes: size(SRC), builtBytes: size(OUT) }));
