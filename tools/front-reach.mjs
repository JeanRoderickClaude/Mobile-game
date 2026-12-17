// Measures how far every drawn front-view character part reaches (left, right and up from the feet, in units) and
// checks FRONT_REACH in src/entities/cosmetics.ts, which the dialogue stage uses to keep characters apart. The shop
// items' entries come from their "reach" in src/data/shop.json; the cast and hairstyle entries are in cosmetics.ts.
// node tools/front-reach.mjs [--gender male|female]   (exits with an error when a part reaches further than the table says)
//
// Each outfit, hat, sign and hairstyle is drawn on the default look (bare-headed for hairstyles) at scale 4 over a
// flat green screen; every pixel that is not the green counts. Parts that reach no further than the plain body
// need no entry.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, logLevel: 'error', server: { port: 5198, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = 0;
try {
  const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
  await page.goto(server.resolvedUrls.local[0] + '?art=old');
  await page.waitForFunction(() => window.game?.scene?.getScene('menu')?.sys?.isActive());
  const gender = process.argv.includes('--gender') ? process.argv[process.argv.indexOf('--gender') + 1] : 'male';
  if (!['male', 'female'].includes(gender)) throw new Error('--gender takes male or female');
  const rows = await page.evaluate(async (gender) => {
    const { Character } = await import('/Mobile-game/src/entities/Character.ts');
    const cos = await import('/Mobile-game/src/entities/cosmetics.ts');
    const scene = window.game.scene.getScene('menu');
    const S = 4, X = 270, Y = 760;
    const base = cos.defaultLook(gender);
    const looks = [['body', base]];
    for (const id of Object.keys(cos.OUTFITS)) looks.push([id, { ...base, outfit: id }]);
    for (const id of Object.keys(cos.HATS)) looks.push([id, { ...base, hat: id }]);
    for (const id of Object.keys(cos.SIGNS)) looks.push([id, { ...base, sign: id }]);
    for (const id of Object.keys(cos.HAIRSTYLES)) looks.push([id, { ...base, hat: 'none', hair: id }]);
    scene.add.rectangle(270, 480, 540, 960, 0x00ff00).setDepth(1000);
    const out = [];
    for (const [id, look] of looks) {
      const ch = new Character(scene, X, Y, look, { view: 'front' }).setScale(S).setDepth(1001);
      await new Promise((r) => setTimeout(r, 30));
      const img = await new Promise((r) => window.game.renderer.snapshot(r));
      const c = document.createElement('canvas');
      c.width = 540;
      c.height = 960;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, 540, 960).data;
      let x0 = 540, x1 = 0, y0 = 960;
      for (let y = 0; y < 960; y++) for (let x = 0; x < 540; x++) {
        const i = (y * 540 + x) * 4;
        if (d[i] + (255 - d[i + 1]) + d[i + 2] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); }
      }
      out.push([id, (X - x0) / S, (x1 - X) / S, (Y - y0) / S]);
      ch.destroy();
    }
    const table = cos.FRONT_REACH;
    return out.map(([id, l, r, t]) => ({ id, measured: [l, r, t], listed: id === 'body' ? table.body : table.parts[id] ?? table.body }));
  }, gender);
  console.log(`front-reach: ${gender} Pip's drawn look`);
  for (const { id, measured, listed } of rows) {
    const over = measured.some((v, k) => v > listed[k] + 0.3);
    const wider = measured.some((v, k) => v > rows[0].measured[k] + 0.3);
    if (over) failed++;
    if (over || wider || process.argv.includes('--all')) {
      console.log(`${over ? 'TOO SMALL' : 'ok       '} ${id.padEnd(18)} measured ${measured.map((v) => v.toFixed(1)).join(' / ')}   listed ${listed.join(' / ')}`);
    }
  }
  console.log(failed ? `${failed} parts reach further than FRONT_REACH lists (shop items: "reach" in src/data/shop.json; others: cosmetics.ts)` : 'FRONT_REACH covers every part');
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
