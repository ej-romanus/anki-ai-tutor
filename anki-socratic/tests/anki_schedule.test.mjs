// Every grade from many card states and deck options, against real Anki.
// tests/fixtures/anki_schedule.json comes from tools/anki_compat/schedule.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../claude-app/js/core.js';

const K = globalThis.OSRCore, C = K.C || K.clock;
const gold = JSON.parse(readFileSync(new URL('./fixtures/anki_schedule.json', import.meta.url)));
const IDS = 400;

test('all four grades give the same step, day range and memory as Anki', () => {
  const wrong = [];
  for (const [name, [type, step, s, d, ivl, gap], want] of gold.cases) {
    const o = gold.confs[name], col = new K.Col(), n = col.addNote('basic', ['q', 'a'], 1, []), c = col.cardsOf[n.id][0];
    const cf = col.cconf(c);
    if (o.learn) cf.learnSteps = o.learn;
    if (o.relearn) cf.relearnSteps = o.relearn;
    if (o.retention) cf.retention = o.retention;
    if (o.max) cf.maxIvl = o.max;
    if (o.w) cf.w = o.w;
    const now = Math.floor(Date.now() / 1000), t = K.today();
    Object.assign(c, { type, queue: type === 3 ? 1 : type, ivl, left: step, reps: type ? 3 : 0, s: s || 0, d: d || 0,
      due: type === 2 ? t + ivl - gap : now, lastReview: type ? now - gap * 86400 - 1 : 0 });
    const got = {}, base = c.id;
    for (let i = 0; i < IDS; i++) {
      c.id = base + i * 7;
      const st = col.nextStates(c);
      for (const g of [1, 2, 3, 4]) {
        const x = st[g], v = x.queue === 2 ? x.ivl : x.secs;
        const kind = x.queue === 2 ? 'review' : x.type === 3 ? 'relearning' : 'learning';
        const e = got[g] || (got[g] = [kind, v, v, x.left, x.s, x.d]);
        e[1] = Math.min(e[1], v); e[2] = Math.max(e[2], v);
      }
    }
    want.forEach((w, i) => {
      const g = got[i + 1], steps = type === 3 || type === 2 ? cf.relearnSteps : cf.learnSteps;
      const left = w[0] === 'review' ? g[3] : Math.max(0, steps.length - w[3]);
      // the ends of a wide range may not come up in either sample
      const slack = Math.floor((w[2] - w[1]) * 0.06);
      const same = g[0] === w[0] && Math.abs(g[1] - w[1]) <= slack && Math.abs(g[2] - w[2]) <= slack && g[3] === left &&
        Math.abs(g[4] - w[4]) <= 2e-3 * Math.max(1, w[4]) && Math.abs(g[5] - w[5]) <= 2e-3;
      if (!same) wrong.push(`${name} [${[type, step, s, d, ivl, gap]}] grade ${i + 1}: app ${g.map(x => +x ? +(+x).toFixed(3) : x)} Anki ${w}`);
    });
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${gold.cases.length * 4} differ:\n` + wrong.join('\n'));
});
