// Static parity of every bridge with contracts/bridge.v1.json: each server
// serves exactly the routes the contract gives its platform, reports the
// contract's major version in /api/ai/health, and the iOS message handler and
// the add-on host link take exactly the names the contract lists. The live
// HTTP behaviour is checked by contracts/run.mjs (CI job "Bridge contract").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spec, load } from '../contracts/schema.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const SOURCES = {
  node: 'companion/dist/socratic-bridge.mjs',
  mac: '../mac-app/Bridge.swift',
  windows: '../win-app/BridgeServer.cs',
};
// prefixes used for routing, not routes (and the AnkiMCP proxy's own routes)
const NOT_ROUTES = new Set(['/api/', '/api/anki/', '/api/mcp/', '/api/mcp/oauth/callback']);
const major = +spec.info.version.split('.')[0];

for (const [platform, file] of Object.entries(SOURCES)) {
  test(`${platform}: serves exactly its contract routes`, () => {
    const src = read(file);
    const served = new Set([...src.matchAll(/"(\/api\/[A-Za-z0-9/_-]*)"/g)].map((m) => m[1]).filter((r) => !NOT_ROUTES.has(r)));
    const wanted = Object.entries(spec.paths).filter(([, ops]) => Object.values(ops).some((o) => (o['x-osr-platforms'] || []).includes(platform)))
      .map(([p]) => p).filter((p) => !spec.paths[p].get?.['x-osr-optional']);
    for (const r of served) assert(r in spec.paths, `${file} serves ${r}, which bridge.v1.json doesn't describe`);
    for (const r of wanted) assert(served.has(r), `bridge.v1.json says ${platform} serves ${r}, but ${file} doesn't`);
  });
  test(`${platform}: reports contract ${major} in /api/ai/health`, () => {
    const src = read(file);
    const m = /BRIDGE_CONTRACT = (\d+)|BridgeContract = (\d+)|bridgeContract = (\d+)/.exec(src);
    assert(m, `${file} has no contract version`);
    assert.equal(+(m[1] || m[2] || m[3]), major);
    assert(/contract: BRIDGE_CONTRACT|contract = BridgeContract|"contract":Self\.bridgeContract/.test(src), `${file} doesn't put the version in /api/ai/health`);
  });
}

test('iOS: the native handler takes exactly the contract\'s messages', () => {
  const body = read('../ios-app/Sources/NativeBridge.swift').split('switch op {')[1].split('default:')[0];
  const ops = [...body.matchAll(/case "([A-Za-z]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(ops, Object.keys(spec['x-osr-native'].messages).sort());
  assert.deepEqual(ops, load('anki-call.v1.schema.json').$defs.iosNativeOperation.enum.slice().sort());
  const actions = read('../ios-app/Sources/NativeBridge.swift').split('func ankimcp(')[1].split('default:')[0];
  assert.deepEqual([...actions.matchAll(/case "([a-z]+)"/g)].map((m) => m[1]).sort(), spec['x-osr-native'].messages.ankimcp.request.properties.action.enum.slice().sort());
});

test('add-on: the host link takes exactly the contract\'s tools', () => {
  const body = read('addon/bridge.py').split('def handle(')[1];
  const names = new Set([...body.matchAll(/name == "([a-z_]+)"/g)].map((m) => m[1]));
  for (const tuple of body.matchAll(/name in \(([^)]*)\)/g)) for (const m of tuple[1].matchAll(/"([a-z_]+)"/g)) names.add(m[1]);
  assert.deepEqual([...names].sort(), Object.keys(spec['x-osr-addon'].tools).sort());
});

test('headless tools in the HTTP contract are the anki-call schema\'s', () => {
  const call = load('anki-call.v1.schema.json');
  assert.equal(spec.components.schemas.AnkiCall.$ref, 'anki-call.v1.schema.json');
  assert(call.properties.tool.enum.includes('status'));
});
