// Type checks the app with tsc and holds every file to its error budget in
// tools/typecheck/baseline.json, so no change can add a type error, and a
// file that reaches zero stays there. Strict-mode files (tsconfig.strict.json)
// must have none at all.
//   node tools/typecheck/run.mjs             check (CI)
//   node tools/typecheck/run.mjs --update    after fixing errors: lower the budgets
// Needs typescript (7.x) on NODE_PATH or in node_modules.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const basePath = path.join(root, 'tools', 'typecheck', 'baseline.json');
const require = createRequire(path.join(root, 'x.js'));
let tsc;
for (const base of [root, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)]) {
  try { const pkg = require.resolve('typescript/package.json', { paths: [base] }); tsc = path.join(path.dirname(pkg), 'bin', 'tsc'); break; } catch {}
}
if (!tsc) { console.error('typescript is not installed (npm i typescript@7.1.2, or put it on NODE_PATH)'); process.exit(2); }

function run(project) {
  try { execFileSync(process.execPath, [tsc, '-p', project, '--pretty', 'false'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); return []; }
  catch (e) {
    const errors = String(e.stdout || '').split('\n').filter((l) => /error TS\d+/.test(l));
    // A compiler crash or configuration failure must never look like a clean run.
    if (e.signal || !errors.length || errors.some(l => !/\(\d+,\d+\): error TS/.test(l))) throw e;
    return errors;
  }
}
const count = (lines) => lines.reduce((m, l) => { const f = l.replace(/\(\d+,\d+\).*$/, ''); m[f] = (m[f] || 0) + 1; return m; }, {});

const loose = run('tsconfig.json');
const strict = existsSync(path.join(root, 'tsconfig.strict.json')) ? run('tsconfig.strict.json') : [];
const now = count(loose);
const base = existsSync(basePath) ? JSON.parse(readFileSync(basePath, 'utf8')).files : {};
const total = (m) => Object.values(m).reduce((a, b) => a + b, 0);

if (process.argv.includes('--update')) {
  const next = {};
  for (const f of Object.keys(now).sort()) next[f] = Math.min(now[f], base[f] ?? Infinity);
  const grew = Object.keys(now).filter((f) => now[f] > (base[f] ?? 0));
  if (grew.length && Object.keys(base).length) { console.error('Not lowering: these files have more errors than their budget: ' + grew.join(', ')); process.exit(1); }
  writeFileSync(basePath, JSON.stringify({ note: 'tsc error budget per file; only ever goes down (tools/typecheck/run.mjs --update)', total: total(next), files: next }, null, 2) + '\n');
  console.log(`baseline: ${total(next)} errors in ${Object.keys(next).length} files`);
  process.exit(0);
}

let bad = 0;
for (const f of Object.keys(now).sort()) {
  if (now[f] > (base[f] || 0)) {
    bad++;
    console.log(`FAIL ${f}: ${now[f]} type errors, budget ${base[f] || 0}`);
    loose.filter((l) => l.startsWith(f + '(')).forEach((l) => console.log('   ' + l));
  }
}
for (const l of strict) { bad++; console.log('FAIL (strict) ' + l); }
const lower = Object.keys(base).filter((f) => (now[f] || 0) < base[f]);
console.log(bad ? `typecheck: ${bad} problems` :
  `ok: typecheck, ${total(now)} known errors left in ${Object.keys(now).length} files (budget ${total(base)}), strict files clean` +
  (lower.length ? `\n   fewer errors than budgeted in ${lower.join(', ')}: run with --update to lock that in` : ''));
process.exit(bad ? 1 : 0);
