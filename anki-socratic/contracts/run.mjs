#!/usr/bin/env node
// Black-box contract test for a running local bridge (bridge.v1.json).
//   node run.mjs --url http://127.0.0.1:18765 --platform node|mac|windows --token T [--pair-code ABCD-EFGH] [--ankiconnect]
// --token: a device token the bridge accepts. --pair-code: a fresh code, to test
// pairing (bridges listed in x-osr-pairing). --ankiconnect: a fake AnkiConnect
// answers on 127.0.0.1:8765 (or the bridge's ANKICONNECT_URL), so the
// passthrough is checked too. Exits non-zero on any contract break.
import { spec, check, responseSchema } from './schema.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => {
  if (x.startsWith('--')) a.push([x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return a;
}, []));
const base = String(args.url || '').replace(/\/$/, '');
const platform = args.platform;
if (!base || !platform || !spec['x-osr-platforms'][platform]) {
  console.error('usage: node run.mjs --url URL --platform ' + Object.keys(spec['x-osr-platforms']).join('|') + ' --token T [--pair-code C] [--ankiconnect]');
  process.exit(2);
}
const u = new URL(base);
const own = `${u.protocol}//${u.host}`;
let token = args.token === true ? '' : String(args.token || '');
const pairs = spec['x-osr-pairing'].includes(platform);
const results = [];

async function call(method, path, { body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (body !== undefined && !('Content-Type' in h)) h['Content-Type'] = 'application/json';
  const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: r.status, headers: r.headers, json, text };
}
const auth = () => ({ 'X-OSR-Token': token });

async function expect(name, fn) {
  try { const problems = (await fn()) || []; results.push({ name, problems }); }
  catch (e) { results.push({ name, problems: ['threw: ' + (e && e.message)] }); }
}
// status must match, and the body must fit the contract's schema for it
function conforms(r, path, method, status, extra = []) {
  const p = [];
  if (r.status !== status) p.push(`status ${r.status}, wanted ${status}: ${r.text.slice(0, 200)}`);
  if (path.startsWith('/api/') && r.json === undefined) p.push('body is not JSON: ' + r.text.slice(0, 120));
  const schema = r.status >= 400 ? spec.components.schemas.Error : responseSchema(path, method, r.status);
  if (r.json !== undefined && schema) p.push(...check(r.json, schema));
  return p.concat(extra);
}
const supports = (path, method = 'get') => {
  const op = spec.paths[path] && spec.paths[path][method];
  return !!op && (op['x-osr-platforms'] || []).includes(platform);
};

// ---------------------------------------------------------------- envelope
await expect('host: unknown Host gets 421', async () => {
  // fetch() won't set Host; use node:http for this one
  const http = await import('node:http');
  const r = await new Promise((res, rej) => {
    const q = http.request({ host: u.hostname, port: u.port, path: '/api/ai/health', headers: { Host: 'evil.example', ...auth() } }, (s) => {
      let b = ''; s.on('data', (c) => (b += c)); s.on('end', () => { let json; try { json = JSON.parse(b); } catch {} res({ status: s.statusCode, json, text: b }); });
    });
    q.on('error', rej); q.end();
  });
  // 421 {error} from the bridge, or a refusal from the HTTP stack itself before any
  // bridge code runs (HttpListener only answers the host names it was bound to)
  if (r.status === 421) return conforms(r, '/api/ai/health', 'GET', 421);
  return r.status >= 400 && r.status < 500 && !/"providers"/.test(r.text) ? [] : [`status ${r.status}: ${r.text.slice(0, 160)}`];
});
await expect('origin: another site gets 403', async () => conforms(await call('GET', '/api/ai/health', { headers: { Origin: 'https://evil.example', ...auth() } }), '/api/ai/health', 'GET', 403));
await expect('cors: own origin preflight', async () => {
  const r = await call('OPTIONS', '/api/ai/health', { headers: { Origin: own, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-osr-token,content-type' } });
  const p = [];
  if (r.status !== 204 && r.status !== 200) p.push('status ' + r.status);
  if (r.headers.get('access-control-allow-origin') !== own) p.push('Access-Control-Allow-Origin: ' + r.headers.get('access-control-allow-origin'));
  if (!/x-osr-token/i.test(r.headers.get('access-control-allow-headers') || '')) p.push('X-OSR-Token not in Access-Control-Allow-Headers');
  return p;
});
await expect('json-only: text/plain POST gets 415', async () => conforms(await call('POST', '/api/ai/ask', { body: '{"prompt":"x"}', raw: true, headers: { 'Content-Type': 'text/plain', ...auth() } }), '/api/ai/ask', 'POST', 415));
await expect('auth: no token gets 401', async () => {
  const r = await call('GET', '/api/ai/health');
  return conforms(r, '/api/ai/health', 'GET', 401, pairs && r.json && r.json.pairing !== 'required' ? ['missing pairing: "required"'] : []);
});
await expect('auth: wrong token gets 401', async () => conforms(await call('GET', '/api/ai/health', { headers: { 'X-OSR-Token': 'x'.repeat(48) } }), '/api/ai/health', 'GET', 401));

// ---------------------------------------------------------------- pairing
if (pairs && args['pair-code']) {
  await expect('pair: wrong code refused', async () => {
    const r = await call('POST', '/api/pair', { body: { code: 'ZZZZ-ZZZZ', label: 'contract' }, headers: { Origin: own } });
    return r.status >= 400 && r.status < 500 ? conforms(r, '/api/pair', 'POST', r.status) : [`status ${r.status}`];
  });
  await expect('pair: code gives a working token', async () => {
    const r = await call('POST', '/api/pair', { body: { code: String(args['pair-code']), label: 'contract' }, headers: { Origin: own } });
    const p = conforms(r, '/api/pair', 'POST', 200);
    if (!p.length) { token = r.json.token; const h = await call('GET', '/api/ai/health', { headers: auth() }); if (h.status !== 200) p.push('new token refused: ' + h.status); }
    return p;
  });
  await expect('pair/new: mints a code', async () => conforms(await call('POST', '/api/pair/new', { body: {}, headers: auth() }), '/api/pair/new', 'POST', 200));
}
if (!token) { console.error('No token: pass --token, or --pair-code on a pairing bridge.'); process.exit(2); }

// ---------------------------------------------------------------- routes
await expect('unknown: /api/nope gets JSON 404', async () => conforms(await call('GET', '/api/nope', { headers: auth() }), '/api/nope', 'GET', 404));
await expect('health: shape and contract version', async () => conforms(await call('GET', '/api/ai/health', { headers: auth() }), '/api/ai/health', 'GET', 200));
await expect('anki/status: shape', async () => conforms(await call('GET', '/api/anki/status', { headers: auth() }), '/api/anki/status', 'GET', 200));
await expect('anki/call: tool not on the allow-list gets 403', async () => conforms(await call('POST', '/api/anki/call', { body: { tool: 'exec_sql', input: {} }, headers: auth() }), '/api/anki/call', 'POST', 403));
await expect('anki/call: bad JSON gets 400', async () => conforms(await call('POST', '/api/anki/call', { body: '{bad', raw: true, headers: auth() }), '/api/anki/call', 'POST', 400));
await expect('ankiconnect: multi is refused', async () => {
  const r = await call('POST', '/api/ankiconnect', { body: { action: 'multi', version: 6, params: { actions: [] } }, headers: auth() });
  return conforms(r, '/api/ankiconnect', 'POST', 403);
});
await expect('ankiconnect: unknown action is refused', async () => conforms(await call('POST', '/api/ankiconnect', { body: { action: 'retrieveMediaFile', version: 6, params: { filename: 'x.png' } }, headers: auth() }), '/api/ankiconnect', 'POST', 403));
await expect('ankiconnect: storeMediaFile from a path or URL is refused', async () => {
  const r = await call('POST', '/api/ankiconnect', { body: { action: 'storeMediaFile', version: 6, params: { filename: 'x.png', path: '/etc/passwd' } }, headers: auth() });
  return r.status >= 400 && r.status < 500 ? conforms(r, '/api/ankiconnect', 'POST', r.status) : [`status ${r.status}: ${r.text.slice(0, 160)}`];
});
if (args.ankiconnect) {
  await expect('ankiconnect: allowed action passes through', async () => conforms(await call('POST', '/api/ankiconnect', { body: { action: 'version', version: 6 }, headers: auth() }), '/api/ankiconnect', 'POST', 200));
}
for (const bad of ['../etc/passwd', '..', 'a/b.png', 'a\\b.png', '']) {
  await expect(`media: ${JSON.stringify(bad)} gets 400`, async () => conforms(await call('GET', '/api/media?name=' + encodeURIComponent(bad), { headers: auth() }), '/api/media', 'GET', 400));
}
await expect('media: missing file gets 404', async () => conforms(await call('GET', '/api/media?name=contract-missing-file.png', { headers: auth() }), '/api/media', 'GET', 404));
await expect('addons/local: shape', async () => conforms(await call('GET', '/api/addons/local', { headers: auth() }), '/api/addons/local', 'GET', 200));
await expect('addons/import: unsupported id gets 403', async () => conforms(await call('POST', '/api/addons/import', { body: { id: '1' }, headers: auth() }), '/api/addons/import', 'POST', 403));
await expect('ai/ask: bad JSON gets 400', async () => conforms(await call('POST', '/api/ai/ask', { body: '{bad', raw: true, headers: auth() }), '/api/ai/ask', 'POST', 400));
if (supports('/api/ai/models')) await expect('ai/models: shape', async () => conforms(await call('GET', '/api/ai/models', { headers: auth() }), '/api/ai/models', 'GET', 200));
if (supports('/api/app/update')) await expect('app/update: shape', async () => conforms(await call('GET', '/api/app/update', { headers: auth() }), '/api/app/update', 'GET', 200));

// ---------------------------------------------------------------- report
let bad = 0;
for (const r of results) {
  if (r.problems.length) { bad++; console.log(`FAIL ${r.name}\n   ${r.problems.join('\n   ')}`); }
  else console.log(`ok   ${r.name}`);
}
console.log(bad ? `bridge contract v${spec.info.version} (${platform}): ${bad} of ${results.length} checks failed` : `ok: bridge contract v${spec.info.version} (${platform}), ${results.length} checks`);
process.exit(bad ? 1 : 0);
