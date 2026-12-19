// The app's FSRS-6 maths against the official implementation (fsrs-rs).
// tests/fixtures/fsrs_golden.json comes from tools/fsrs_golden/generate.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../claude-app/js/core.js';

const K = globalThis.OSRCore;
const gold = JSON.parse(readFileSync(new URL('./fixtures/fsrs_golden.json', import.meta.url)));
// fsrs-rs computes in 32-bit floats; the app uses 64-bit
const close = (a, b, what) => assert(Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b)), `${what}: app ${a}, fsrs-rs ${b}`);

test('memory states after every review match fsrs-rs', () => {
  for (const [i, c] of gold.cases.entries()) {
    const f = K.fsrs(gold.params[c.params]);
    let mem = null;
    c.reviews.forEach(([g, t], j) => {
      mem = mem ? f.next(mem, g, t) : f.init(g);
      close(mem.s, c.states[j].s, `case ${i} review ${j} stability`);
      close(mem.d, c.states[j].d, `case ${i} review ${j} difficulty`);
    });
  }
});

test('next states and intervals for every grade match fsrs-rs', () => {
  for (const [i, c] of gold.cases.entries()) {
    const f = K.fsrs(gold.params[c.params]);
    const last = c.states.at(-1);
    for (const g of [1, 2, 3, 4]) {
      const want = c.next[g];
      const got = f.next({ s: last.s, d: last.d }, g, c.elapsed);
      close(got.s, want.s, `case ${i} grade ${g} stability`);
      close(got.d, want.d, `case ${i} grade ${g} difficulty`);
      // the app rounds and keeps intervals at a day or more
      const ivl = f.ivl(got.s, c.retention);
      assert.equal(ivl, Math.min(36500, Math.max(1, Math.round(want.ivl))), `case ${i} grade ${g} interval (fsrs-rs ${want.ivl})`);
    }
  }
});

test('retrievability is exactly the target retention at t = stability', () => {
  for (const w of Object.values(gold.params)) {
    const f = K.fsrs(w);
    for (const s of [0.5, 3, 40, 900]) close(f.R(s, s), 0.9, `R(${s}, ${s})`);
  }
});
