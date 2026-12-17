// Checks that src/data/shop.json agrees with the art build in tools/process-art.mjs, which still builds the painted
// Pip from its own PIP_VARIANTS table: the same layers, source files, master, output folder and layout file per body.
// Run by `npm run build`.
//
// TEMPORARY: this check goes away when the art build reads the manifest instead of PIP_VARIANTS. Until then the two
// lists are kept in step by hand, and this stops the build when they drift apart.
//
// The structure of the manifest (duplicate ids, prices, shapes, colours, defaults, files on disk) is checked by
// src/data/shopSchema.ts at startup and when Vite starts; this file only compares with process-art.mjs.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = process.env.SHOP_MANIFEST ?? join(ROOT, 'src', 'data', 'shop.json');
const ART_TOOL = process.env.ART_TOOL ?? join(ROOT, 'tools', 'process-art.mjs');

/** The PIP_VARIANTS array literal of process-art.mjs, evaluated without running the tool. */
function readVariants() {
  const text = readFileSync(ART_TOOL, 'utf8');
  const start = text.indexOf('const PIP_VARIANTS = [');
  if (start < 0) throw new Error(`${ART_TOOL}: PIP_VARIANTS not found (the art build changed: update tools/check-shop.mjs, or delete it if the art build now reads the manifest)`);
  const open = text.indexOf('[', start);
  const end = text.indexOf('\n];', open);
  const literal = text.slice(open, end + 2);
  // Names the literal takes from the rest of the tool (thresholds, regions) are not part of the comparison.
  const sandbox = new Proxy({}, { has: () => true, get: (_t, key) => (key === Symbol.unscopables ? undefined : {}) });
  return vm.runInNewContext(`(${literal})`, sandbox);
}

const BODY_OF = { pip: 'male', 'pip-f': 'female' };
const problems = [];
const bad = (msg) => problems.push(msg);

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const variants = readVariants();

for (const v of variants) {
  const bodyId = BODY_OF[v.id];
  if (!bodyId) { bad(`process-art.mjs: variant "${v.id}" has no body in shop.json (known: ${Object.keys(BODY_OF).join(', ')})`); continue; }
  const body = manifest.bodies?.[bodyId];
  const where = `body "${bodyId}" (variant "${v.id}")`;
  if (!body) { bad(`${where}: missing from shop.json`); continue; }
  const expect = (what, fromTool, fromManifest, items = []) => {
    const a = JSON.stringify(fromTool), b = JSON.stringify(fromManifest);
    if (a !== b) bad(`${where}: ${what} differs. process-art.mjs: ${a}, shop.json: ${b}${items.length ? ` (items ${items.map((i) => `"${i.id}"`).join(', ')})` : ''}`);
  };
  expect('master file', `art-source/${v.dir}/${v.master}.png`, body.master);
  expect('output folder', `public/art/${v.out}`, body.out);
  expect('layout file', `src/data/${v.layoutFile}`, body.layout);

  // What the manifest's items add to this body, per kind.
  const withArt = (category) => manifest.items.filter((i) => i.category === category && i.art?.[bodyId]?.layer).map((i) => ({ id: i.id, ...i.art[bodyId] }));
  const key = (a) => `${a.layer}<-${a.source}`;
  expect('outfit layers and sources', v.outfits.map((o) => `${o.layer}<-${o.source}`).sort(), withArt('outfit').map(key).sort(), withArt('outfit'));
  const hairArt = withArt('haircolor');
  expect('hair layer, source and comparison picture', [`${v.hair.layer}<-${v.hair.source} from ${v.hair.from}`], hairArt.map((a) => `${key(a)} from ${a.from}`), hairArt);
  const hatArt = withArt('hat');
  expect('hat layer, source and hair-under layer', v.hat ? [`${v.hat.layer}<-${v.hat.source} under ${v.hat.hairUnder}`] : [], hatArt.map((a) => `${key(a)} under ${a.hairUnder}`), hatArt);
  // Every layer the art build writes is a layer of the body, and the other way round.
  const layers = ['base', ...v.outfits.map((o) => o.layer), v.hair.layer, ...(v.hat ? [v.hat.hairUnder, v.hat.layer] : [])];
  expect('layers', [...new Set(layers)].sort(), [...body.layers].sort());
}
for (const [bodyId] of Object.entries(manifest.bodies ?? {})) {
  if (!variants.some((v) => BODY_OF[v.id] === bodyId)) bad(`body "${bodyId}": shop.json has it but process-art.mjs has no variant for it`);
}

if (problems.length) {
  console.error('shop.json and tools/process-art.mjs (PIP_VARIANTS) disagree:\n' + problems.map((p) => '  ' + p).join('\n'));
  process.exit(1);
}
console.log('shop.json agrees with PIP_VARIANTS in process-art.mjs');
