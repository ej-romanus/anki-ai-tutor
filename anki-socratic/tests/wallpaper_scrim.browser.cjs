// Wallpaper scrim (blueprint 1C): Appearance samples the picture's tone and
// pages.js lays the paper colour over it just thickly enough for 4.5:1 text.
// A harsh black/white checkerboard needs a heavy scrim in both themes; a pale
// flat picture needs next to none in light mode but a heavy one in dark.
const {chromium, webkit} = require('playwright');
const {pathToFileURL} = require('node:url');
const assert = require('node:assert/strict');
(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.route(/^https?:/, r => r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(pathToFileURL(process.argv[2]).href);
    await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs);
    async function scrimFor(paint) {
      await page.evaluate(paint => {
        const cv = document.createElement('canvas'); cv.width = 400; cv.height = 250;
        const cx = cv.getContext('2d');
        if (paint === 'checker') for (let x = 0; x < 400; x += 25) for (let y = 0; y < 250; y += 25) { cx.fillStyle = (x / 25 + y / 25) % 2 ? '#ffffff' : '#000000'; cx.fillRect(x, y, 25, 25); }
        else { cx.fillStyle = paint; cx.fillRect(0, 0, 400, 250); }
        OSR.setImage('wallpaper', cv.toDataURL('image/jpeg', 0.9));
        OSR.go('appearance', {});
      }, paint);
      await page.waitForFunction(() => { try { return JSON.parse(OSR.image('wallpaper-tone')).n === OSR.image('wallpaper').length; } catch (e) { return false; } });
      await page.evaluate(() => OSR.go('home', {}));
      await page.waitForFunction(() => OSR.page === 'home' && OSR.win.document.documentElement.dataset.rfBackground === 'image');
      return page.evaluate(() => {
        const cs = getComputedStyle(OSR.win.document.documentElement);
        return {light: parseFloat(cs.getPropertyValue('--rf-scrim-light')), dark: parseFloat(cs.getPropertyValue('--rf-scrim-dark')), bg: getComputedStyle(OSR.win.document.documentElement).backgroundImage};
      });
    }
    const harsh = await scrimFor('checker');
    assert.ok(harsh.light >= 80 && harsh.dark >= 80, 'checkerboard gets a heavy scrim: ' + JSON.stringify(harsh));
    assert.match(harsh.bg, /linear-gradient.*url\(/, 'scrim layer sits over the picture');
    const pale = await scrimFor('#ececec');
    assert.ok(pale.light <= 8, 'pale picture needs little scrim in light mode: ' + JSON.stringify(pale));
    assert.ok(pale.dark >= 60, 'pale picture needs a heavy scrim in dark mode: ' + JSON.stringify(pale));
    assert.deepEqual(errors, []);
    console.log('Wallpaper scrim passed', JSON.stringify({harsh: [harsh.light, harsh.dark], pale: [pale.light, pale.dark]}));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
