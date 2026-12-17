// Vite plugin for the shop manifest (src/data/shop.json), used by vite.config.ts.
//
// - `ART_FILES` (put in the page as `__ART_FILES__`): every file under art-source/ and public/art/, so the page's
//   startup check (src/data/items.ts) can tell whether an art source or an output file exists.
// - `shopCheck`: runs the same checks (src/data/shopSchema.ts) when the dev server or the build starts, so a bad
//   entry stops it with a message that names the item and the file.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkShop } from '../src/data/shopSchema.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Repository paths of every file under a folder. */
function listFiles(dir) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
}

// The layout files npm run art writes live in src/data/.
export const ART_FILES = [...new Set([...listFiles('art-source'), ...listFiles('public/art'), ...listFiles('src/data')])];

const SHOP_FILE = resolve(root, process.env.SHOP_MANIFEST ?? 'src/data/shop.json');

export function shopCheck() {
  return {
    name: 'shop-manifest-check',
    buildStart() {
      checkShop(JSON.parse(readFileSync(SHOP_FILE, 'utf8')), new Set(ART_FILES));
    },
  };
}
