// Run from the repository root with pngjs, Playwright and Chromium installed.
const {chromium} = require('playwright');
const fs = require('node:fs');
const {PNG} = require('pngjs');
const win = {};
require('node:vm').runInNewContext(fs.readFileSync(__dirname + '/../../claude-app/oni/icons.js', 'utf8'), {window: win});
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 30 30"><rect width="30" height="30" fill="#192561"/><g transform="translate(3 3)" fill="none" stroke="#95f5df" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + win.OSRIcon.body("brain") + '</g></svg>';
fs.writeFileSync(__dirname + '/brain.svg', svg + '\n');
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    async function png(size, mac = false) {
      const bytes = await page.evaluate(async ({svg, size, mac}) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d', {alpha: mac});
        const image = new Image();
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        await image.decode();
        if (mac) {
          ctx.roundRect(100,100,824,824,186);
          ctx.shadowBlur = 24; ctx.shadowColor = '#0004'; ctx.shadowOffsetY = 12;
          ctx.fill(); ctx.clip(); ctx.shadowColor = 'transparent';
          ctx.drawImage(image,100,100,824,824);
        } else ctx.drawImage(image,0,0,size,size);
        return canvas.toDataURL().split(',')[1];
      }, {svg, size, mac});
      return Buffer.from(bytes,'base64');
    }
    fs.writeFileSync('ios-app/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png',PNG.sync.write(PNG.sync.read(await png(1024)),{colorType:2}));
    fs.writeFileSync('mac-app/Brain.png',await png(1024,true));
    fs.writeFileSync('anki-socratic/addon/web/icon.png',await png(128));
    const sizes = [16,24,32,48,64,128,256];
    const dir = Buffer.alloc(6+16*sizes.length);
    dir.writeUInt16LE(1,2); dir.writeUInt16LE(sizes.length,4);
    const parts = [dir];
    let offset = dir.length;
    for (const [i,size] of sizes.entries()) {
      const data = await png(size), pos = 6+16*i;
      dir[pos] = dir[pos+1] = size % 256;
      dir.writeUInt16LE(1,pos+4); dir.writeUInt16LE(32,pos+6);
      dir.writeUInt32LE(data.length,pos+8); dir.writeUInt32LE(offset,pos+12);
      parts.push(data); offset += data.length;
    }
    fs.writeFileSync('win-app/Socrates.ico',Buffer.concat(parts));
    for (const file of ['anki-socratic/claude-app/index.html','anki-socratic/companion/build/build.mjs']) {
      const source = fs.readFileSync(file,'utf8').replace(/\n<link rel="icon" href="data:image\/png;base64,[^"]+">/g,'');
      fs.writeFileSync(file,source.replace('<head>', '<head>\n<link rel="icon" href="data:image/png;base64,'+(await png(48)).toString('base64')+'">'));
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
