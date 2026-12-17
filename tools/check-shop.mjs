// Checks the shop manifest (src/data/shop.json) and the painted Pip's output against it. Run by `npm run build`, and the
// same checks run inside `npm run art` (tools/process-art.mjs) once it has written the layers.
//
// - The manifest (src/data/shopSchema.ts, also run when the dev server or the build starts): duplicate ids, prices, shapes,
//   colours, defaults, art entries, regions (numbers, or a measurement with an expected value), layer names unique per
//   body, source and master files on disk, and every layer's two files and the layout files.
// - src/data/pip-layers.json, the list npm run art writes: every layer of every body is listed with its two files, every
//   listed file is on disk, nothing is listed that no item has.
//
// A problem names the item and the file. The art build's own checks (equal source sizes, no master pixel behind an outfit,
// no hair above a hat brim, the region and guard checks) run in npm run art, which reads the same manifest.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPipLayers, checkShop } from '../src/data/shopSchema.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = resolve(ROOT, process.env.SHOP_MANIFEST ?? join('src', 'data', 'shop.json'));

/** Repository paths of every file under a folder. */
function listFiles(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
}

let manifest;
try {
  const files = new Set([...listFiles('art-source'), ...listFiles('public/art'), ...listFiles('src/data')]);
  manifest = checkShop(JSON.parse(readFileSync(MANIFEST, 'utf8')), files);
} catch (e) {
  console.error(`shop manifest: ${e.message}`);
  process.exit(1);
}

const listPath = join(ROOT, 'src', 'data', 'pip-layers.json');
const list = existsSync(listPath) ? JSON.parse(readFileSync(listPath, 'utf8')) : null;
const problems = checkPipLayers(manifest, list, (f) => existsSync(join(ROOT, f)));
if (problems.length) {
  console.error('shop.json and the painted Pip\'s output (src/data/pip-layers.json) disagree:\n' + problems.map((p) => '  ' + p).join('\n'));
  process.exit(1);
}
const count = Object.values(list.bodies).reduce((n, b) => n + b.layers.length * 2, 0);
console.log(`shop.json is valid; ${count} painted Pip files are listed in pip-layers.json and on disk`);
