// Property-based fuzz tests for the cloze parser and the search grammar.
// Seeded, so a failure names a seed that reproduces it:
//   FUZZ_SEED=1234 node --test tests/fuzz.test.mjs
// FUZZ_RUNS raises the number of cases (CI uses the default).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SEED = +(process.env.FUZZ_SEED || Date.now() % 1e9);
const RUNS = +(process.env.FUZZ_RUNS || 600);
console.log(`# fuzz seed ${SEED} (FUZZ_SEED=${SEED} to repeat), ${RUNS} runs`);

function prng(seed) {
  let x = seed >>> 0 || 1;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), pick: (a) => a[Math.floor(next() * a.length)], chance: (p) => next() < p };
}

const ctx = vm.createContext({ window: {} });
for (const f of ['core', 'colx'])
  vm.runInContext(readFileSync(new URL(`../claude-app/js/${f}.js`, import.meta.url), 'utf8'), ctx);
const K = ctx.window.OSRCore;
const strip = (h) => h.replace(/<[^>]*>/g, '');
const unent = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// ------------------------------------------------------------- cloze
// A well-formed cloze text, with what its answer side should read as and
// which cloze numbers it holds.
function clozeText(r, depth = 0) {
  let src = '', plain = '';
  const ords = new Set();
  const words = ['cell', 'ATP', 'x² + 1', 'a:b', 'mitochondria', '<b>bold</b>', 'é', ' ', '{', 'k}'];
  for (let i = 0, n = 1 + r.int(5); i < n; i++) {
    if (depth < 3 && r.chance(0.4)) {
      const nums = [1 + r.int(5)];
      if (r.chance(0.2)) nums.push(1 + r.int(5));
      const inner = clozeText(r, depth + 1);
      const hint = r.chance(0.3) ? '::hint' + r.int(9) : '';
      src += `{{c${nums.join(',')}::${inner.src}${hint}}}`;
      plain += inner.plain;
      nums.forEach((n) => ords.add(n)); inner.ords.forEach((n) => ords.add(n));
    } else {
      // text that never forms cloze syntax on its own
      let w = r.pick(words);
      if (src.endsWith('{') && w.startsWith('{')) w = 'z';
      if (src.endsWith('}') && w.startsWith('}')) w = 'z';
      src += w; plain += w;
    }
  }
  if (src.endsWith('}') || src.endsWith('{') || src.endsWith(':')) { src += '.'; plain += '.'; }
  return { src, plain, ords };
}

test('cloze: well-formed text renders every number, keeps its words, leaves no markup', () => {
  const r = prng(SEED);
  for (let i = 0; i < RUNS; i++) {
    const { src, plain, ords } = clozeText(r);
    assert.deepEqual(new Set(K.clozeOrds(src)), ords, `ords of ${src}`);
    for (const n of ords) {
      const q = K.cloze(src, n - 1, false), a = K.cloze(src, n - 1, true);
      assert(!/\{\{c\d/.test(q) && !/\{\{c\d/.test(a), `markup left in ${src} (c${n})`);
      assert(q.includes('class="cloze"'), `c${n} not hidden on the front of ${src}`);
      assert.equal(strip(a), strip(plain), `answer text of ${src} (c${n})`);
    }
  }
});

test('cloze: arbitrary text never throws and keeps unclosed clozes as text', () => {
  const r = prng(SEED + 1);
  const bits = ['{{c1::', '{{c2,3::', '{{c', '}}', '}', '{', '::', ':', 'a', ' ', '<i>', '</i>', '{{c0::', '{{c99::'];
  for (let i = 0; i < RUNS * 2; i++) {
    let s = '';
    for (let j = 0, n = r.int(25); j < n; j++) s += r.pick(bits);
    const ords = K.clozeOrds(s);
    for (const n of ords.length ? ords : [1]) {
      K.cloze(s, n - 1, false); K.cloze(s, n - 1, true); K.clozeOnly(s, n - 1);
    }
    // with no closing braces at all, nothing is a cloze and the text survives
    if (!s.includes('}}')) assert.equal(K.cloze(s, 0, true), s.replace(/\}\}/g, ''), s);
  }
});

test('cloze: long hostile input stays fast (no regex blow-up)', () => {
  const evil = ['{{c1::'.repeat(4000), '}}'.repeat(8000), '{{c1::a::'.repeat(3000) + '}}', ':'.repeat(20000), '{{c' + '1,'.repeat(5000) + '1::x}}'];
  for (const s of evil) {
    const t = performance.now();
    K.cloze(s, 0, false); K.clozeOrds(s);
    assert(performance.now() - t < 500, `slow on ${s.slice(0, 20)}… (${s.length} chars)`);
  }
});

// ------------------------------------------------------------- search
function collection(r) {
  const col = new K.Col();
  const decks = ['Bio', 'Bio::Cells', 'Bio::Genes', 'Chem', 'Chem::Organic', 'Hist'].map((n) => col.deckId(n, true));
  const tags = ['exam', 'hard', 'unit1', 'unit2', 'leech', 'marked'];
  const words = ['cell', 'atom', 'enzyme', 'DNA', 'war', 'acid', 'base', 'ion'];
  for (let i = 0; i < 60; i++) {
    const tg = tags.filter(() => r.chance(0.25));
    const n = col.addNote('basic', [`${r.pick(words)} ${r.pick(words)}`, r.pick(words)], r.pick(decks), tg);
    for (const c of col.cardsOf[n.id]) {
      if (r.chance(0.3)) c.flags = 1 + r.int(4);
      if (r.chance(0.1)) c.queue = -1;
      if (r.chance(0.3)) { c.type = 2; c.queue = c.queue === -1 ? -1 : 2; c.ivl = 1 + r.int(60); c.due = K.today() + r.int(10) - 5; }
    }
  }
  if (col.reindex) col.reindex();
  return col;
}
const ATOMS = ['deck:Bio', 'deck:Bio::*', 'deck:Chem*', 'tag:exam', 'tag:unit*', 'is:new', 'is:review', 'is:due', 'is:suspended',
  'flag:1', 'flag:0', 'cell', 'DNA', '"enzyme atom"', 'front:cell*', 'prop:ivl>=10', 'tag:none', 'a*d', 'is:marked'];
function query(r, d = 0) {
  const k = d > 2 ? 0 : r.int(5);
  if (k <= 1) return r.pick(ATOMS);
  if (k === 2) return '-' + query(r, d + 1);
  const a = query(r, d + 1), b = query(r, d + 1);
  return k === 3 ? `(${a} ${b})` : `(${a} or ${b})`;
}
const ids = (col, q) => new Set(col.search(q).map((c) => c.id));

test('search: and, or and - behave like set intersection, union and complement', () => {
  const r = prng(SEED + 2);
  const col = collection(r);
  const all = ids(col, '');
  for (let i = 0; i < RUNS / 2; i++) {
    const a = query(r), b = query(r);
    const A = ids(col, a), B = ids(col, b);
    assert.deepEqual(ids(col, `(${a}) (${b})`), new Set([...A].filter((x) => B.has(x))), `${a} AND ${b}`);
    assert.deepEqual(ids(col, `(${a}) or (${b})`), new Set([...A, ...B]), `${a} OR ${b}`);
    assert.deepEqual(ids(col, `-(${a})`), new Set([...all].filter((x) => !A.has(x))), `NOT ${a}`);
  }
});

test('search: malformed queries fail with a readable message, never a crash', () => {
  const r = prng(SEED + 3);
  const col = collection(r);
  const bits = ['(', ')', '"', '-', 'or', 'and', 'deck:', 'is:', 'flag:9', 'prop:', 'prop:ivl>', 're:(', '\\', '*', '_', 'x', ' ', 'tag:'];
  for (let i = 0; i < RUNS; i++) {
    let q = '';
    for (let j = 0, n = 1 + r.int(8); j < n; j++) q += r.pick(bits) + (r.chance(0.5) ? ' ' : '');
    try { col.search(q); } catch (e) {
      assert(e && typeof e.message === 'string' && e.name === 'Error', `${e && e.name} thrown for ${JSON.stringify(q)}: ${e && e.message}`);
      assert(!/undefined|null|is not a function|Cannot read/.test(e.message), `internal error for ${JSON.stringify(q)}: ${e.message}`);
    }
  }
});
