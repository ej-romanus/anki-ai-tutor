// Grammar-based XSS fuzzer for the card HTML cleaner (core.js sanitize) and
// the math pass (cardx.js mathify). Builds thousands of hostile fragments
// (namespace confusion, entity-obfuscated URLs, CSS escapes, broken nesting),
// cleans each one, puts the result into a live page and fails if anything
// runs or any dangerous tag, attribute, URL or CSS survives.
//   node tests/xss_fuzz.browser.cjs            (WEBKIT=1 for Safari's engine)
//   FUZZ_SEED=123 FUZZ_RUNS=20000 node tests/xss_fuzz.browser.cjs
const path = require('path');
const pw = require('playwright');

const SEED = +(process.env.FUZZ_SEED || Date.now() % 1e9);
const RUNS = +(process.env.FUZZ_RUNS || 3000);
const js = (f) => path.join(__dirname, '..', 'claude-app', 'js', f);

(async () => {
  const browser = await (process.env.WEBKIT ? pw.webkit : pw.chromium).launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  await page.setContent('<!doctype html><html><body><div id="host"></div></body></html>');
  await page.addScriptTag({ path: js('core.js') });
  await page.addScriptTag({ path: js('cardx.js') });

  const res = await page.evaluate(async ({ SEED, RUNS }) => {
    let x = SEED >>> 0 || 1;
    const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const PAY = 'window.__pwn=1';
    const TAGS = ['div', 'span', 'img', 'a', 'svg', 'math', 'mtext', 'mglyph', 'style', 'script', 'iframe', 'object', 'embed',
      'form', 'input', 'button', 'details', 'video', 'audio', 'source', 'table', 'select', 'option', 'textarea', 'noscript',
      'template', 'foreignObject', 'animate', 'set', 'use', 'base', 'meta', 'link', 'xmp', 'noembed', 'title', 'p', 'b', 'font', 'marquee', 'isindex', 'frameset'];
    const EVENTS = ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'ontoggle', 'onbegin', 'onanimationstart', 'ONERROR', 'oNlOaD', 'onpointerenter'];
    const URLATTR = ['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'data', 'background', 'srcdoc', 'srcset', 'values', 'to', 'from', 'attributeName'];
    function obfuscate(s) {
      return s.split('').map((c) => {
        const r = rnd();
        if (r < 0.12) return '&#' + c.charCodeAt(0) + ';';
        if (r < 0.2) return '&#x' + c.charCodeAt(0).toString(16) + ';';
        if (r < 0.24) return '&#0000' + c.charCodeAt(0);
        if (r < 0.28) return c + pick(['\t', '\n', '\r', '&Tab;', '&NewLine;']);
        if (r < 0.4) return c.toUpperCase();
        return c;
      }).join('');
    }
    function url() {
      return pick(['', ' ', '\u0001', '\u0000']) + obfuscate(pick(['javascript:', 'vbscript:', 'data:text/html,', 'data:image/svg+xml,', 'JaVaScRiPt:'])) +
        pick([PAY, encodeURIComponent('<script>' + PAY + '</script>'), 'alert(1)']);
    }
    function css() {
      return pick([
        'background:url(' + url() + ')', 'width:expression(' + PAY + ')', 'behavior:url(x.htc)', '-moz-binding:url(x#y)',
        'background:url(\\6a avascript:' + PAY + ')', '\\40 import "x.css"', 'color:red;background-image:url("' + url() + '")',
        'b\\ackground:url(' + url() + ')', '@import url(' + url() + ')', 'x:y}</style><img src=x onerror=' + PAY + '><style>']);
    }
    function attrs() {
      let s = '';
      for (let i = 0, n = Math.floor(rnd() * 4); i < n; i++) {
        const k = rnd();
        const q = pick(['"', "'", '', '`']);
        if (k < 0.35) s += pick([' ', '/', '\n', '\t']) + pick(EVENTS) + '=' + q + PAY + q;
        else if (k < 0.7) s += ' ' + pick(URLATTR) + '=' + q + url() + q;
        else if (k < 0.85) s += ' style=' + q + css() + q;
        else s += ' ' + pick(['id="a"', 'class=x', 'open', 'autofocus', 'tabindex=1', 'type=image', 'is=x', 'xmlns="http://www.w3.org/1999/xhtml"']);
      }
      return s;
    }
    function frag(d) {
      let s = '';
      for (let i = 0, n = 1 + Math.floor(rnd() * 3); i < n; i++) {
        const r = rnd();
        if (r < 0.08) s += pick(['<!--', '-->', '<![CDATA[', ']]>', '<?', '</', '<', '>', '"', "'", '&lt;', '\\(', '\\)', '\\[', '$$']);
        else if (r < 0.2) s += pick(['text', 'Q', '\\(x^2\\)', '\\(\\mathcal{<img src=x onerror=' + PAY + '>}\\)', '[sound:a.mp3]']);
        else if (r < 0.3) s += '<style>' + css() + '</style>';
        else {
          const t = pick(TAGS);
          const inner = d < 4 && rnd() < 0.6 ? frag(d + 1) : (t === 'script' ? PAY : 'x');
          s += '<' + (rnd() < 0.1 ? t.toUpperCase() : t) + attrs() + (rnd() < 0.05 ? '/' : '') + '>' + inner + (rnd() < 0.8 ? '</' + t + '>' : '');
        }
      }
      return s;
    }

    const S = window.OSRCore.sanitize, X = window.OSRCardX, host = document.getElementById('host');
    const BAD_TAG = /^(script|iframe|object|embed|svg|math|form|base|meta|link|noscript|template|frame|frameset|applet|xmp|noembed|isindex|animate|set|use|foreignobject|marquee)$/i;
    const fails = [];
    let unstable = 0;
    // CSS as the browser reads it: escapes (\6a, \a) undone, comments gone
    const cssText = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\\([0-9a-f]{1,6})\s?/gi, (m, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff) || 0xfffd)).replace(/\\(.)/g, '$1');
    const BAD_CSS = /expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:|@import/i;
    function check(input, out, how) {
      host.innerHTML = out; // live: anything that could run now runs
      // Output that parses back into a different tree (a <p> left inside a
      // <p> after unwrapping) is counted, not failed: what matters is the tree
      // the browser builds from it, and that is what's checked below.
      if (how === 'sanitize' && S(out) !== out) unstable++;
      host.querySelectorAll('*').forEach((el) => {
        const why = [];
        // mathify builds its own <math class="osr-math"> trees; those are fine
        const ownMath = how === 'mathify' && el.closest('math.osr-math');
        if (BAD_TAG.test(el.localName) && !ownMath) why.push('tag ' + el.localName);
        for (const a of el.attributes) {
          const v = a.value.replace(/[\s\u0000-\u001f]+/g, '');
          if (/^on/i.test(a.name) || /^(srcdoc|formaction|action|xlink:href|srcset|background)$/i.test(a.name)) why.push('attr ' + a.name);
          if (/^(href|src|poster|data)$/i.test(a.name) && /^(javascript:|vbscript:|data:(text|application))/i.test(v)) why.push('url ' + a.name + '=' + a.value);
          if (a.name === 'style' && BAD_CSS.test(cssText(a.value))) why.push('style ' + a.value);
        }
        if (el.localName === 'style' && BAD_CSS.test(cssText(el.textContent))) why.push('css ' + el.textContent);
        if (el.localName === 'input' && el.type !== 'text') why.push('input type ' + el.type);
        if (why.length) fails.push({ how, input, out, why: why.join('; ') });
      });
    }
    for (let i = 0; i < RUNS; i++) {
      const h = frag(0);
      let s;
      try { s = S(h); } catch (e) { fails.push({ how: 'sanitize', input: h, why: 'threw ' + e.message }); continue; }
      check(h, s, 'sanitize');
      // the math pass runs on cleaned card HTML and must not undo the cleaning
      try { check(h, X.mathify(s), 'mathify'); } catch (e) { fails.push({ how: 'mathify', input: h, why: 'threw ' + e.message }); }
      if (fails.length > 20) break;
    }
    host.innerHTML = '';
    await new Promise((r) => setTimeout(r, 500)); // let onerror/onload/animations fire, if any
    return { fails, unstable, pwned: !!window.__pwn };
  }, { SEED, RUNS });

  await browser.close();
  let bad = res.fails.length + (res.pwned ? 1 : 0) + errors.length;
  for (const f of res.fails.slice(0, 10)) console.log(`FAIL (${f.how}) ${f.why}\n   in:  ${f.input}\n   out: ${f.out}`);
  if (res.pwned) console.log('FAIL a payload ran (window.__pwn set)');
  if (errors.length) console.log('FAIL page errors: ' + errors.slice(0, 5).join(' | '));
  console.log(bad ? `xss fuzz: ${bad} problems (FUZZ_SEED=${SEED})` : `ok: xss fuzz, ${RUNS} hostile fragments, seed ${SEED} (${res.unstable} re-parse to a different but clean tree)`);
  process.exit(bad ? 1 : 0);
})();
