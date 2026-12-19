// Card HTML cleaning (core.js sanitize): bypasses must not survive, and
// ordinary Anki card HTML must come through unchanged.
// Run: NODE_PATH=/opt/node-tools/node_modules node tests/sanitize.test.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const js = (f) => path.join(here, '..', 'claude-app', 'js', f);

const BAD = [
  '<img/onerror=window.__pwn=1 src=x>',
  '<img src=x onerror="window.__pwn=1">',
  '<iframe srcdoc="<script>parent.__pwn=1</script>"></iframe>',
  '<object data="javascript:window.__pwn=1"></object>',
  '<embed src="javascript:window.__pwn=1">',
  '<a href="&#106;avascript:window.__pwn=1">x</a>',
  '<a href="java&#x09;script:window.__pwn=1">x</a>',
  '<a href=" JaVaScRiPt:window.__pwn=1">x</a>',
  '<a href="&#x6A;&#x61;&#x76;&#x61;&#x73;&#x63;&#x72;&#x69;&#x70;&#x74;&#x3A;window.__pwn=1">x</a>',
  '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  '<svg onload="window.__pwn=1"><script>window.__pwn=1</script></svg>',
  '<svg><foreignObject><img src=x onerror="window.__pwn=1"></foreignObject></svg>',
  '<math><mtext><table><mglyph><style><img src=x onerror="window.__pwn=1">',
  '<noscript><p title="</noscript><img src=x onerror=window.__pwn=1>"></noscript>',
  '<form action="javascript:window.__pwn=1"><input type=submit value=go><button formaction="javascript:window.__pwn=1">b</button></form>',
  '<input type=image src=x onerror="window.__pwn=1">',
  '<details open ontoggle="window.__pwn=1"><summary>s</summary></details>',
  '<video poster="javascript:window.__pwn=1"><source src="javascript:1" onerror="window.__pwn=1"></video>',
  '<audio src=x onerror="window.__pwn=1"></audio>',
  '<base href="javascript:/"><meta http-equiv="refresh" content="0;url=javascript:window.__pwn=1"><link rel=import href=x>',
  '<template><script>window.__pwn=1</script></template>',
  '<scr<script>ipt>window.__pwn=1</script>',
  '<div style="background:url(javascript:window.__pwn=1)">x</div>',
  '<div style="width:expression(window.__pwn=1)">x</div>',
  '<div style="background:url(&quot;jav&#x61;script:x&quot;)">x</div>',
  '<style>@import url(http://example.invalid/x.css); .a{color:red}</style>',
  '<style>\\40 import "http://example.invalid/x.css"; .b{background:url(\\6a avascript:x)}</style>',
  '<style>.c{-moz-binding:url(x.xml#x);behavior:url(x.htc)}</style>',
  '<!-- <img src=x onerror=window.__pwn=1> -->',
  '<a href="#" onclick="window.__pwn=1">x</a>',
];

// ordinary card HTML: must come back exactly as it went in
const GOOD = [
  '<div class="front"><b>Bold</b> <i>it</i> <u>u</u><br><img src="paris.jpg" alt="Paris"></div>',
  'Capital of France? [sound:fr_paris.mp3]',
  'Solve \\(x^2 = 4\\) and \\[\\int_0^1 x\\,dx\\]',
  '[anki:tts lang=fr_FR]Bonjour[/anki:tts]',
  '<span style="color: rgb(255, 0, 0);">red</span> <span style="background-image: url(&quot;bg.png&quot;);">bg</span>',
  '<table class="t"><tbody><tr><th>a</th><td colspan="2" rowspan="1">x</td></tr></tbody></table>',
  '<ruby><rb>漢</rb><rt>かん</rt></ruby><ruby>字<rp>(</rp><rt>じ</rt><rp>)</rp></ruby>',
  '<font color="#ff0000" face="Arial" size="4">x</font>',
  '<ul><li>a</li></ul><ol start="3"><li>b</li></ol>',
  '<h1>T</h1><hr id="answer"><pre><code>x &lt; y</code></pre><blockquote>q</blockquote>',
  '<style>.card { font-family: arial; background: url(bg.png); } @font-face { font-family: X; src: url("_x.woff2"); }</style>',
  '<a href="https://ankiweb.net/" title="web">link</a> <a href="mailto:a@b.c">m</a>',
  '<img src="data:image/png;base64,iVBORw0KGgo=">',
  '<div id="image-occlusion-container"><img src="io.png"><canvas id="image-occlusion-canvas"></canvas></div><div class="cloze" data-ordinal="1" data-shape="rect" data-left=".1" data-top=".2" data-width=".3" data-height=".1"></div>',
  '<details class="sc-steps" open=""><summary>2 steps</summary><section class="sc-steps-body" data-n="2"><ol><li>a</li><li>b</li></ol></section></details>',
  '<input type="text" id="typeans" class="osr-typeans" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Type the answer" placeholder="Type the answer">',
  '<code id="typeans"><span class="typeGood">ok</span></code>',
  '<div><button id="toggle" type="button">Toggle Masks</button></div>',
  '<span class="cloze" data-cloze="x" data-ordinal="1">[...]</span>',
  '<sub>2</sub><sup>3</sup><em>e</em><strong>s</strong><s>x</s><del>d</del><ins>i</ins><small>s</small><mark>m</mark>',
  'plain text with &amp; and no tags',
];

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.setContent('<!doctype html><html><body><div id="host"></div></body></html>');
await page.addScriptTag({ path: js('core.js') });
await page.addScriptTag({ path: js('cardx.js') });

let fails = 0;
const fail = (msg) => { fails++; console.log('FAIL', msg); };

const bad = await page.evaluate(async (list) => {
  const S = window.OSRCore.sanitize, out = [];
  for (const h of list) {
    const s = S(h), host = document.getElementById('host');
    host.innerHTML = s; // live: anything that could run now runs
    const probs = [];
    if (S(s) !== s) probs.push('not stable: ' + S(s));
    host.querySelectorAll('*').forEach((el) => {
      if (/^(script|iframe|object|embed|svg|math|form|base|meta|link|noscript|template)$/i.test(el.localName)) probs.push('tag ' + el.localName);
      for (const a of el.attributes) {
        if (/^on/i.test(a.name) || a.name === 'srcdoc' || a.name === 'formaction' || a.name === 'action') probs.push('attr ' + a.name);
        if (/^(href|src|poster)$/.test(a.name) && /^\s*(javascript|vbscript|data:text)/i.test(a.value.replace(/[\s\u0000-\u001f]+/g, ''))) probs.push('url ' + a.value);
        if (a.name === 'style' && /expression|javascript/i.test(a.value)) probs.push('style ' + a.value);
      }
      if (el.localName === 'style' && /@import|\\40|javascript|\\6a|binding|behavior\s*:/i.test(el.textContent)) probs.push('css ' + el.textContent);
      if (el.localName === 'input' && el.type !== 'text') probs.push('input ' + el.type);
    });
    out.push({ h, s, probs });
  }
  await new Promise((r) => setTimeout(r, 300)); // let onerror/onload fire, if any
  return { out, pwned: !!window.__pwn };
}, BAD);
for (const r of bad.out) if (r.probs.length) fail(`${r.h}\n   -> ${r.s}\n   ${r.probs.join('; ')}`);
if (bad.pwned) fail('a payload ran (window.__pwn set)');

const good = await page.evaluate((list) => list.map((h) => ({ h, s: window.OSRCore.sanitize(h) })), GOOD);
for (const r of good) if (r.s !== r.h) fail(`changed:\n   in:  ${r.h}\n   out: ${r.s}`);

// a whole card through the renderer, scripts off: names and tags are text,
// the {{hint:}} link still opens, and the markers are left for enhance()
const card = await page.evaluate(() => {
  const K = window.OSRCore;
  const m = { name: 'Basic <b>', fields: ['Front', 'Back'], tmpls: [{ name: 'Card 1' }], css: '' };
  const note = { f: ['Q <img src=x onerror="window.__pwn2=1"> \\(x^2\\) [sound:a.mp3]', 'A'], tags: ['<img src=x onerror=window.__pwn2=1>'] };
  const tmpl = '{{Front}}<div class="d">{{Deck}}|{{Subdeck}}|{{Tags}}|{{Type}}|{{Card}}</div>{{hint:Back}}<script>window.__pwn2=1</script>';
  const raw = K.render(m, tmpl, note, 0, { deck: 'A::<i onmouseover=x>B</i>', answer: false });
  const html = K.clean(raw);
  const host = document.getElementById('host'); host.innerHTML = html;
  window.OSRCardX.enhance(host, { side: 'q', focus: false });
  const d = host.querySelector('.d').textContent, hintDiv = host.querySelector('div.hint');
  host.querySelector('a.hint').click();
  return { html, d, hintShown: hintDiv.style.display, math: !!host.querySelector('math'), sound: host.textContent.includes('[sound:a.mp3]'), pwn: !!window.__pwn2, img: host.querySelector('img') && host.querySelector('img').outerHTML };
});
if (card.pwn) fail('card render ran a payload');
if (card.d !== 'A::<i onmouseover=x>B</i>|<i onmouseover=x>B</i>|<img src=x onerror=window.__pwn2=1>|Basic <b>|Card 1') fail('template values not shown as text: ' + card.d);
if (card.hintShown !== 'block') fail('hint link did not open: ' + card.hintShown);
if (!card.math) fail('MathJax markers were not turned into math');
if (!card.sound) fail('[sound:] marker lost');
if (card.img !== '<img src="x">') fail('field image: ' + card.img);

// v2.7 audit bypasses: a note type's CSS closing its <style>, \mathcal letters
// unescaped into MathML, and math made inside attributes/scripts
const audit = await page.evaluate(async () => {
  const K = window.OSRCore, X = window.OSRCardX, host = document.getElementById('host'), out = {};
  const col = new K.Col(K.emptyCol());
  const mid = Object.keys(col.d.models)[0], m = col.d.models[mid];
  m.css = '.card{}</style><img src=x onerror="window.__pwn3=1"><style>';
  const note = col.addNote(mid, ['Q', 'A'], col.d.decks[0].id, []);
  const card = col.cardsOf[note.id][0];
  const r = col.renderCard(card, {});
  host.innerHTML = r.q + r.a;
  out.cssImg = !!host.querySelector('img');
  host.innerHTML = '<div>x</div>';
  host.firstChild.innerHTML = 'see \\(\\mathcal{&lt;img src=x onerror=window.__pwn3=1&gt;}\\)';
  X.enhance(host.firstChild, { side: 'q', focus: false });
  out.mathImg = !!host.querySelector('img');
  out.attr = X.mathify('<span data-cloze="\\(x\\)">\\(y\\)</span><script>var s="\\(z\\)"</script>');
  await new Promise((res) => setTimeout(res, 300));
  out.pwn = !!window.__pwn3;
  return out;
});
if (audit.cssImg) fail('note type CSS closed its <style> and added markup');
if (audit.mathImg) fail('\\mathcal text became markup');
if (!/data-cloze="\\\(x\\\)"/.test(audit.attr) || !/var s="\\\(z\\\)"/.test(audit.attr) || !/<math/.test(audit.attr)) fail('mathify touched attributes/scripts or skipped text: ' + audit.attr);
if (audit.pwn) fail('an audit payload ran');

// Stage 2C fuzzer find: a formula that ended inside a <style> body or an
// attribute ate that tag, and the text after it became live markup
const mx = await page.evaluate(async () => {
  const K = window.OSRCore, X = window.OSRCardX, host = document.getElementById('host'), out = [];
  for (const src of ['\\(<style>\\)<img src=x onerror="window.__pwn4=1"></style>', '\\(<span title="\\)<img src=x onerror=window.__pwn4=1>">q</span>']) {
    host.innerHTML = K.sanitize(src);
    X.enhance(host, { side: 'q', focus: false });
    out.push(!!host.querySelector('img'));
  }
  await new Promise((res) => setTimeout(res, 300));
  return { img: out.some(Boolean), pwn: !!window.__pwn4 };
});
if (mx.img || mx.pwn) fail('math pass turned <style>/attribute text into markup');

if (errors.length) fail('page errors: ' + errors.join(' | '));
await browser.close();
console.log(fails ? `${fails} failed` : `ok: ${BAD.length} bypasses blocked, ${GOOD.length} cards unchanged, render checks passed`);
process.exit(fails ? 1 : 0);
