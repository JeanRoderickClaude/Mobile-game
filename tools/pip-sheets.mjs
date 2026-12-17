// Contact sheets for the painted Pip's next set (outfits and hats the game does not read yet).
//
//   PIP_DEBUG_DIR=/tmp/pip-debug npm run art
//   node tools/pip-sheets.mjs /tmp/pip-debug /tmp/tacet-pip-sheets
//
// npm run art writes every layer of the next set at full size (1024 by 1024 PNGs, <folder>-<layer>.png) when PIP_DEBUG_DIR is
// set; this tool stacks them and writes one sheet per body and kind to the output folder:
//   outfits-male.png, outfits-female.png: a row per outfit: the source picture | the stack with the hair (next-base + outfit +
//     next-hair) | the bare stack (next-base + outfit) | its difference map against the source: |stack - source| (premultiplied,
//     largest channel), times 8.
//   hats-male.png, hats-female.png: a row per hat: the hat over the hair as the game would draw it (hair "hidden": the hair
//     under the hat's brim; hair "under": the whole hair below the hat) | the hat over the bare master | the hat's source
//     (the male master's) | the difference map of the bare stack against the source (times 8).
// Backgrounds are mid-gray. Read-only: nothing under public/ or src/ is touched.
import sharp from 'sharp';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [debugDir, outDir] = [resolve(process.argv[2] ?? '/tmp/pip-debug'), resolve(process.argv[3] ?? '/tmp/tacet-pip-sheets')];
mkdirSync(outDir, { recursive: true });
const manifest = JSON.parse(readFileSync(join(ROOT, 'src/data/shop.json'), 'utf8'));

const X0 = 310, X1 = 714, Y0 = 55, Y1 = 985, SCALE = 0.5, GAP = 8;
const W = X1 - X0, H = Y1 - Y0;

async function load(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== 1024 || info.height !== 1024) throw new Error(`${file} is ${info.width}x${info.height}`);
  return new Float32Array(data);
}
const src = (rel) => load(join(ROOT, 'art-source', rel + '.png'));
const layer = (tag, name) => {
  const f = join(debugDir, `${tag}-${name}.png`);
  if (!existsSync(f)) throw new Error(`${f} is missing: run PIP_DEBUG_DIR=${debugDir} npm run art first`);
  return load(f);
};
/** Straight-alpha source-over of the layers, bottom first, onto a gray background; returns RGB floats. */
function flatten(layers, bg = 128) {
  const out = new Float32Array(1024 * 1024 * 3).fill(bg);
  for (const l of layers) for (let p = 0; p < 1024 * 1024; p++) {
    const a = l[p * 4 + 3] / 255;
    if (!a) continue;
    for (let k = 0; k < 3; k++) out[p * 3 + k] = l[p * 4 + k] * a + out[p * 3 + k] * (1 - a);
  }
  return out;
}
/** |a - b| of two premultiplied images, largest channel, times 8, as an RGB map (white = a difference of 32 levels or more). */
function diffMap(a, b, gain = 8) {
  const out = new Float32Array(1024 * 1024 * 3);
  const pm = (im, p, k) => (k === 3 ? im[p * 4 + 3] : (im[p * 4 + k] * im[p * 4 + 3]) / 255);
  for (let p = 0; p < 1024 * 1024; p++) {
    let m = 0;
    for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(pm(a, p, k) - pm(b, p, k)));
    const v = Math.min(255, m * gain);
    out[p * 3] = v; out[p * 3 + 1] = v * 0.35; out[p * 3 + 2] = v * 0.2;
  }
  return out;
}
/** Premultiplied source-over of RGBA layers into one RGBA image (straight alpha result). */
function stackRGBA(layers) {
  const out = new Float32Array(1024 * 1024 * 4);
  const acc = new Float32Array(1024 * 1024 * 4); // premultiplied
  for (const l of layers) for (let p = 0; p < 1024 * 1024; p++) {
    const a = l[p * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) acc[p * 4 + k] = (l[p * 4 + k] * a) + acc[p * 4 + k] * (1 - a);
    acc[p * 4 + 3] = l[p * 4 + 3] + acc[p * 4 + 3] * (1 - a);
  }
  for (let p = 0; p < 1024 * 1024; p++) {
    const a = acc[p * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) out[p * 4 + k] = a > 0 ? acc[p * 4 + k] / a : 0;
    out[p * 4 + 3] = acc[p * 4 + 3];
  }
  return out;
}
const rgbToTile = (rgb) => {
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let k = 0; k < 3; k++) buf[(y * W + x) * 3 + k] = Math.max(0, Math.min(255, Math.round(rgb[((y + Y0) * 1024 + x + X0) * 3 + k])));
  return sharp(buf, { raw: { width: W, height: H, channels: 3 } }).resize(Math.round(W * SCALE), Math.round(H * SCALE), { kernel: 'lanczos3' }).raw().toBuffer();
};

async function sheet(name, rows) {
  const tw = Math.round(W * SCALE), th = Math.round(H * SCALE);
  const cols = Math.max(...rows.map((r) => r.length));
  const width = cols * tw + (cols + 1) * GAP, height = rows.length * th + (rows.length + 1) * GAP;
  const canvas = Buffer.alloc(width * height * 3, 40);
  rows.forEach((row, r) => row.forEach((tile, c) => {
    for (let y = 0; y < th; y++) tile.copy(canvas, ((GAP + r * (th + GAP) + y) * width + GAP + c * (tw + GAP)) * 3, y * tw * 3, (y + 1) * tw * 3);
  }));
  await sharp(canvas, { raw: { width, height, channels: 3 } }).png().toFile(join(outDir, name));
  console.log(join(outDir, name), `${width}x${height}`);
}

const outfitsOf = (body) => manifest.items.filter((i) => i.category === 'outfit' && i.next?.[body]);
const hatsOf = (body) => manifest.items.filter((i) => i.category === 'hat' && i.next?.[body]);

for (const body of ['male', 'female']) {
  const tag = body === 'male' ? 'pip' : 'pip-f';
  const hair = await layer(tag, 'next-hair');
  const base = await layer(tag, 'next-base');
  const rows = [];
  for (const item of outfitsOf(body)) {
    const e = item.next[body];
    const o = await layer(tag, e.layer);
    const source = await src(`${body === 'male' ? 'pip' : 'pip-f'}/${e.source}`);
    const bare = stackRGBA([base, o]);
    rows.push([await rgbToTile(flatten([source])), await rgbToTile(flatten([base, o, hair])), await rgbToTile(flatten([bare])), await rgbToTile(diffMap(bare, source))]);
  }
  await sheet(`outfits-${body}.png`, rows);

  const master = await src(body === 'male' ? 'pip/pip-base' : 'pip-f/pip-f-base');
  const hrows = [];
  for (const item of hatsOf(body)) {
    const e = item.next[body];
    const hat = await layer(tag, e.layer);
    const hairLayers = e.hair === 'hidden' ? [await layer(tag, e.hairUnder)] : [hair];
    const source = await src(e.source.includes('/') ? e.source : `pip/${e.source}`);
    const bare = stackRGBA([master, hat]);
    hrows.push([await rgbToTile(flatten([master, ...hairLayers, hat])), await rgbToTile(flatten([bare])), await rgbToTile(flatten([source])), await rgbToTile(diffMap(bare, source))]);
  }
  await sheet(`hats-${body}.png`, hrows);
}
