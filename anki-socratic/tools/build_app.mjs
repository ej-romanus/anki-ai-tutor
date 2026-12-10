// Builds the published copy of claude-app/: the same app, smaller and in
// fewer files, so it opens faster on a phone.
//
//   npm i esbuild            (once, in the folder you run this from)
//   node anki-socratic/tools/build_app.mjs anki-socratic/claude-app OUT_DIR
//
// - index.html loads one minified script (js/app.bundle.js) in place of nine;
// - each kind of page (home, tab, review, congrats) gets one minified script
//   (b/PAGE.js) in place of up to ten, named in window.OSRBundles;
// - stylesheets and view.js are minified where they are;
// - scripts that now live only in a bundle are left out.
// The sources in claude-app/ load exactly as before when served as they are.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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

const bundled = new Set(), map = {};
fs.mkdirSync(path.join(OUT, 'b'), { recursive: true });
for (const page of Object.keys(assets)) {
  const files = ['oni/localization.js'].concat(assets[page].js);
  files.forEach((f) => bundled.add(f));
  fs.writeFileSync(path.join(OUT, 'b', page + '.js'), await min(join(files), 'js'));
  map[page] = 'b/' + page + '.js';
}

// index.html: one script for the app
let html = read('index.html');
// the start-up record names the build it ran (index.html)
html = html.replace('window.OSR_BUILD = "source"', 'window.OSR_BUILD = "' + new Date().toISOString().slice(0, 16) + '"');
const appFiles = [...html.matchAll(/<script src="([^"]+)"><\/script>\n?/g)].map((m) => m[1]);
appFiles.forEach((f) => bundled.add(f));
fs.writeFileSync(path.join(OUT, 'js', 'app.bundle.js'), 'window.OSRBundles=' + JSON.stringify(map) + ';\n' + await min(join(appFiles), 'js'));
let first = true;
html = html.replace(/<script src="([^"]+)"><\/script>\n?/g, () => { if (!first) return ''; first = false; return '<script src="js/app.bundle.js"></script>\n'; });
fs.writeFileSync(path.join(OUT, 'index.html'), html);

// minify what stays as its own file
fs.writeFileSync(path.join(OUT, 'js', 'view.js'), await min(read('js/view.js'), 'js'));
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk(SRC).map((f) => path.relative(SRC, f))) {
  if (f.endsWith('.css')) fs.writeFileSync(path.join(OUT, f), await min(read(f), 'css'));
}
// drop the scripts that only a bundle uses (view.js stays: view.html loads it)
for (const f of bundled) if (f !== 'js/view.js') fs.rmSync(path.join(OUT, f), { force: true });

const size = (d) => walk(d).filter((f) => /\.(js|css|html)$/.test(f)).reduce((s, f) => s + fs.statSync(f).size, 0);
console.log(JSON.stringify({ bundles: map, appScripts: appFiles.length, sourceBytes: size(SRC), builtBytes: size(OUT) }));
