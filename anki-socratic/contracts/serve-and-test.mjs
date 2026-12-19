#!/usr/bin/env node
// Starts a bridge, waits until it prints its token or pairing code, runs the
// contract tests (run.mjs) against it, and stops it. A fake AnkiConnect
// answers on 127.0.0.1:8765 meanwhile, so the passthrough is tested too.
//   node contracts/serve-and-test.mjs --platform node --port 18765 -- node companion/dist/socratic-bridge.mjs
//   node contracts/serve-and-test.mjs --platform windows --port 18766 -- dotnet run --project ../win-app/ContractHost -- 18766
//   node contracts/serve-and-test.mjs --platform mac --port 18767 -- ./contract-host 18767
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const cut = argv.indexOf('--');
if (cut < 0) { console.error('usage: serve-and-test.mjs --platform P --port N -- command ...'); process.exit(2); }
const opts = {};
for (let i = 0; i < cut; i += 2) opts[argv[i].replace(/^--/, '')] = argv[i + 1];
const [cmd, ...cmdArgs] = argv.slice(cut + 1);
const port = +opts.port;

const anki = http.createServer((q, r) => {
  let b = ''; q.on('data', (c) => (b += c));
  q.on('end', () => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ result: 6, error: null })); });
});
const ankiUp = await new Promise((res) => { anki.once('error', () => res(false)); anki.listen(8765, '127.0.0.1', () => res(true)); });
if (!ankiUp) console.log('note: 127.0.0.1:8765 is taken; skipping the AnkiConnect passthrough check');

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'osr-contract-'));
const child = spawn(cmd, cmdArgs, {
  env: { ...process.env, OSR_PORT: String(port), OSR_STATE_DIR: state, OSR_HOST: '', ANKICONNECT_URL: 'http://127.0.0.1:8765' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
const found = await new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), +(opts.timeout || 240) * 1000);
  const see = (d) => {
    out += d;
    const token = /TOKEN=(\S+)/.exec(out), code = /CODE=(\S+)|Pairing code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(out);
    if (token || code) { clearTimeout(t); setTimeout(() => resolve({ token: token && token[1], code: code && (code[1] || code[2]) }), 300); }
  };
  child.stdout.on('data', see); child.stderr.on('data', (d) => (out += d));
  child.on('exit', (c) => { clearTimeout(t); resolve(null); });
});
let status = 1;
if (!found) console.error(`The ${opts.platform} bridge didn't start:\n${out.slice(-3000)}`);
else {
  const run = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.mjs');
  const args = [run, '--url', `http://127.0.0.1:${port}`, '--platform', opts.platform];
  if (found.token) args.push('--token', found.token);
  if (found.code) args.push('--pair-code', found.code);
  if (ankiUp) args.push('--ankiconnect');
  status = await new Promise((res) => spawn(process.execPath, args, { stdio: 'inherit' }).on('exit', res));
}
child.kill();
anki.close();
fs.rmSync(state, { recursive: true, force: true });
process.exit(status);
