// Turns the painted source images in art-source/ into the game's art files in public/art/
// (npm run art). Deterministic: the same sources give byte-identical outputs. The sources are only read.
//
//   tiles/road.webp      512 x 512  seamless both ways
//   tiles/sidewalk.webp  256 x 256  seamless both ways
//   tiles/roof-tar.webp  512 x 512  seamless both ways
//   tiles/roof-day.webp  512 x 512  seamless both ways (the light day roof; slab rows every 128 source pixels)
//   tiles/plaza.webp     512 x 512  seamless both ways (a 4 x 4 slab grid, shifted by exactly half)
//   tiles/water.webp     512 x 512  seamless both ways
//   edges/curb.webp      w x 16     one curb stone, joint to joint, repeats left to right (road side at the bottom)
//   edges/coping.webp    w x 4      two coping slabs, joint to joint, repeats left to right, 4 high for the 4-unit parapet
//   props/ac-unit.webp   64 x 64    magenta removed, trimmed
//   props/vent.webp      64 x 64    magenta removed, trimmed
//   props/car.webp       w x h      magenta removed, the body (mirrors left out) at least as large as the largest
//   props/van.webp       w x h      car / squad-van rectangle in any level, aspect kept, PAD pixels round the body
//   props/stall.webp     w x h      magenta removed, trimmed, its long side at least the longest and its short side at
//                                   least the shortest of the stall and kiosk rectangles in levels 2 and 8
//   props/poster.webp    32 x 44    green removed (its own key, not the magenta one), trimmed, twice the planted
//                                   poster's 16 x 22, so the game only ever draws it at half size or less
//
// Every file is also written at twice its size with an @2x suffix (tiles/road@2x.webp and so on), loaded at
// RENDER_SCALE above 1 (?res=1.5 or ?res=2). A source is never scaled up: each output checks that it has at least one
// source pixel per output pixel each way and stops with an error otherwise. The 1x files are unchanged.
//
// It prints a seam report: the mean luminance step across the tile's wrap edges against the mean step between
// neighbouring pixels inside, measured on a 2x2 tiling of the output. A seamless tile has a ratio near 1.

import sharp from 'sharp';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BODY_IDS, checkPipLayers, checkShop, layerFiles, pipPlan } from '../src/data/shopSchema.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'art-source');
const OUT = join(ROOT, 'public', 'art');

sharp.cache(false);
sharp.concurrency(1);

/** Decodes an image to a float RGB buffer. */
async function load(file) {
  const { data, info } = await sharp(join(SRC, file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, c: 3, px: Float32Array.from(data) };
}

function img(w, h, c) {
  return { w, h, c, px: new Float32Array(w * h * c) };
}

const lum = (im, x, y) => {
  const i = (y * im.w + x) * im.c;
  return 0.2126 * im.px[i] + 0.7152 * im.px[i + 1] + 0.0722 * im.px[i + 2];
};

/** Box-filter resize (area average), exact and deterministic. */
function resize(im, w, h) {
  const out = img(w, h, im.c);
  const sx = im.w / w, sy = im.h / h;
  for (let y = 0; y < h; y++) {
    const y0 = y * sy, y1 = y0 + sy;
    for (let x = 0; x < w; x++) {
      const x0 = x * sx, x1 = x0 + sx;
      const acc = new Float64Array(im.c);
      let wsum = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          const wx = Math.min(x1, xx + 1) - Math.max(x0, xx);
          const wgt = wx * wy, i = (yy * im.w + xx) * im.c;
          for (let k = 0; k < im.c; k++) acc[k] += im.px[i + k] * wgt;
          wsum += wgt;
        }
      }
      const o = (y * w + x) * im.c;
      for (let k = 0; k < im.c; k++) out.px[o + k] = acc[k] / wsum;
    }
  }
  return out;
}

function crop(im, x0, y0, w, h) {
  const out = img(w, h, im.c);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < im.c; k++) out.px[(y * w + x) * im.c + k] = im.px[((y + y0) * im.w + x + x0) * im.c + k];
  return out;
}

/**
 * Offset-and-blend: the image shifted by about half its size in both directions has its old edges inside and
 * seamless wrap edges. Mixing the original and the shifted copy with a weight that is 1 near the original's edges
 * and 0 in its middle hides the original's seam: at the wrap edges the shifted copy shows (which wraps), in the
 * middle the original shows (which has no seam there). The weight ramps over `band` pixels from each edge.
 * `band` is an eighth of the size for every tile but the water (a quarter, see its call).
 * `shift` is half the size plus 8 for the road and roof, so the new wrap edge falls inside one of the JPEG
 * source's 16-pixel blocks and not on a block boundary, where the step between pixels is a little larger. For the
 * sidewalk it is exactly half, a multiple of the 128-pixel slab, so slab joints stay on joints across the wrap.
 */
function seamless(im, band, shift) {
  const { w, h, c } = im;
  const out = img(w, h, c);
  const ramp = (d) => {
    const t = Math.min(1, Math.max(0, d / band));
    return 1 - t * t * (3 - 2 * t); // 1 at the edge, 0 from `band` inwards, smooth
  };
  for (let y = 0; y < h; y++) {
    const wy = ramp(Math.min(y, h - 1 - y));
    for (let x = 0; x < w; x++) {
      const wx = ramp(Math.min(x, w - 1 - x));
      const a = Math.max(wx, wy); // weight of the shifted copy
      const i = (y * w + x) * c;
      const j = (((y + shift) % h) * w + ((x + shift) % w)) * c;
      for (let k = 0; k < c; k++) out.px[i + k] = im.px[i + k] * (1 - a) + im.px[j + k] * a;
    }
  }
  return out;
}

/**
 * Seam check on a 2x2 tiling: the mean step across the wrap lines against the mean step across the other lines
 * on WebP's 16-pixel block grid (the wrap lines always lie on that grid, and lossy WebP makes every grid line a
 * little harder than the pixels between), and against all other neighbours.
 */
function seamReport(im) {
  const W = im.w * 2, H = im.h * 2;
  const at = (x, y) => lum(im, x % im.w, y % im.h);
  let edge = 0, ne = 0, grid = 0, ng = 0, inner = 0, ni = 0;
  const add = (d, i, n) => {
    if (i % n === 0) { edge += d; ne++; } else if (i % 16 === 0) { grid += d; ng++; } else { inner += d; ni++; }
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W - 1; x++) add(Math.abs(at(x, y) - at(x + 1, y)), x + 1, im.w);
  for (let x = 0; x < W; x++) for (let y = 0; y < H - 1; y++) add(Math.abs(at(x, y) - at(x, y + 1)), y + 1, im.h);
  return { edge: edge / ne, grid: grid / ng, inner: inner / ni };
}

function stats(im) {
  let m = 0, s = 0;
  const n = im.w * im.h;
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const l = lum(im, x, y) / 2.55; m += l; s += l * l; }
  m /= n;
  return { mean: m, sd: Math.sqrt(Math.max(0, s / n - m * m)) };
}

async function save(im, rel, opts) {
  const file = join(OUT, rel);
  mkdirSync(dirname(file), { recursive: true });
  const raw = Buffer.alloc(im.w * im.h * im.c);
  for (let i = 0; i < raw.length; i++) raw[i] = Math.max(0, Math.min(255, Math.round(im.px[i])));
  const buf = await sharp(raw, { raw: { width: im.w, height: im.h, channels: im.c } }).webp(opts).toBuffer();
  writeFileSync(file, buf);
  return buf.length;
}

const report = [];

/** `tiles/road.webp` at res 2 is `tiles/road@2x.webp`. */
const at = (rel, res) => (res === 1 ? rel : rel.replace(/\.webp$/, `@${res}x.webp`));

/** Never scale a source up: the part of the source that becomes the output needs at least one pixel per output pixel. */
function noUpscale(rel, srcW, srcH, outW, outH) {
  if (srcW < outW || srcH < outH) throw new Error(`${rel}: ${srcW}x${srcH} source pixels for ${outW}x${outH} output pixels would scale up`);
  return `source ${(srcW / outW).toFixed(2)}x${(srcH / outH).toFixed(2)} per output pixel`;
}

// --- Tiles -----------------------------------------------------------------------------------------------
async function tile(src, rel1, size1, shift, res = 1, bandShare = 1 / 8) {
  const rel = at(rel1, res), size = size1 * res;
  const im = await load(src);
  const ratio = noUpscale(rel, im.w, im.h, size, size);
  const before = seamReport(im);
  const fixed = seamless(im, im.w * bandShare, shift);
  const out = resize(fixed, size, size);
  const bytes = await save(out, rel, { quality: 90, effort: 6, smartSubsample: true });
  const decoded = await sharp(join(OUT, rel)).raw().toBuffer({ resolveWithObject: true });
  const saved = { w: size, h: size, c: decoded.info.channels, px: Float32Array.from(decoded.data) };
  const after = seamReport(saved);
  const st = stats(saved);
  report.push(`${rel.padEnd(25)} ${size}x${size}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  luminance ${st.mean.toFixed(1)} sd ${st.sd.toFixed(1)}  seam source ${(before.edge / before.inner).toFixed(2)}, 2x2 of the output: wrap ${after.edge.toFixed(2)}, other grid lines ${after.grid.toFixed(2)}, inner ${after.inner.toFixed(2)}; ${ratio}`);
}

for (const res of [1, 2]) {
  await tile('road.jpg', 'tiles/road.webp', 512, 520, res);
  await tile('sidewalk.jpg', 'tiles/sidewalk.webp', 256, 512, res);
  await tile('roof.jpg', 'tiles/roof-tar.webp', 512, 520, res);
  // The day roof's slab rows lie every 128 source pixels and the plaza's joints every 256, so both shift by exactly
  // half: rows and joints of the shifted copy land on the original's, and stay on them across the wrap.
  await tile('roof-day.jpg', 'tiles/roof-day.webp', 512, 512, res);
  await tile('plaza.jpg', 'tiles/plaza.webp', 512, 512, res);
  // The water has no lines to hide a blend band in, and its source darkens from top to bottom: a ramp over a quarter of
  // the size (not an eighth) keeps the crossfade from showing as a flatter stripe along the wrap.
  await tile('water.jpg', 'tiles/water.webp', 512, 520, res, 1 / 4);
}

// --- Curb ------------------------------------------------------------------------------------------------
{
  const im = await load('curb.jpg');
  const rowMean = (y) => { let s = 0; for (let x = 0; x < im.w; x++) s += lum(im, x, y); return s / im.w; };
  const rows = Array.from({ length: im.h }, (_, y) => rowMean(y));
  // The stone band: the longest run of rows clearly lighter than the asphalt's median row.
  const sorted = [...rows].sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  const light = median + 0.5 * (sorted[sorted.length - 1] - median);
  let best = [0, 0];
  for (let y = 0, s = -1; y <= im.h; y++) {
    const on = y < im.h && rows[y] > light;
    if (on && s < 0) s = y;
    if (!on && s >= 0) { if (y - s > best[1] - best[0]) best = [s, y]; s = -1; }
  }
  // Top: walk up from the band to the first row back at the asphalt's level (the stone's outer edge).
  let top = best[0];
  while (top > 0 && rows[top - 1] > (median + rows[best[0]]) / 2) top--;
  // Bottom: the darkest row within 60 rows under the band is the gutter line; keep it and one row more.
  let gutter = best[1];
  for (let y = best[1]; y < Math.min(im.h, best[1] + 60); y++) if (rows[y] < rows[gutter]) gutter = y;
  const bottom = gutter + 2;
  // Joints: the darkest columns inside the band near the two expected joints.
  const colMean = (x) => { let s = 0; for (let y = best[0]; y < best[1]; y++) s += lum(im, x, y); return s / (best[1] - best[0]); };
  const darkest = (from, to) => { let b = from; for (let x = from; x <= to; x++) if (colMean(x) < colMean(b)) b = x; return b; };
  const left = darkest(145, 225);
  const right = darkest(806, 886);
  // One period: from the left joint up to (not including) the right one, so tiling puts one joint per stone.
  const strip = crop(im, left, top, right - left, bottom - top);
  const h = 16;
  const w = Math.round(((right - left) * h) / (bottom - top));
  const out = resize(strip, w, h);
  const bytes = await save(out, 'edges/curb.webp', { quality: 92, effort: 6 });
  report.push(`edges/curb.webp           ${w}x${h}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  band rows ${best[0]}..${best[1] - 1}, stone ${top}..${bottom - 1} (gutter ${gutter}), joints x ${left} and ${right}; ${noUpscale('edges/curb.webp', right - left, bottom - top, w, h)}`);
  // @2x: exactly twice the 1x file each way, so one stone is the same length in units at either density.
  const ratio2 = noUpscale('edges/curb@2x.webp', right - left, bottom - top, w * 2, h * 2);
  const bytes2 = await save(resize(strip, w * 2, h * 2), 'edges/curb@2x.webp', { quality: 92, effort: 6 });
  report.push(`edges/curb@2x.webp        ${w * 2}x${h * 2}  ${(bytes2 / 1024).toFixed(1).padStart(6)} KB  ${ratio2}`);
}

// --- Coping (the parapet's top, for roof edges) -----------------------------------------------------------
/**
 * The source is a band of slabs on white. The band: the longest run of rows whose mean is clearly darker than the
 * white (below halfway between the darkest row and the white median). Joints: the darkest column inside the band
 * within 40 pixels of each expected joint (a quarter of the width apart). The crop runs from the first joint up to
 * (not including) the last, so tiling puts one joint at every slab end; it is scaled to 4 high, the parapet's width
 * in units (roofPainter's 4-unit line), and @2x to exactly twice that each way.
 */
{
  const im = await load('coping.jpg');
  const rows = Array.from({ length: im.h }, (_, y) => { let s = 0; for (let x = 0; x < im.w; x++) s += lum(im, x, y); return s / im.w; });
  const sorted = [...rows].sort((a, b) => a - b);
  const white = sorted[sorted.length >> 1];
  const dark = white - 0.5 * (white - sorted[0]);
  let band = [0, 0];
  for (let y = 0, s = -1; y <= im.h; y++) {
    const on = y < im.h && rows[y] < dark;
    if (on && s < 0) s = y;
    if (!on && s >= 0) { if (y - s > band[1] - band[0]) band = [s, y]; s = -1; }
  }
  const colMean = (x) => { let s = 0; for (let y = band[0]; y < band[1]; y++) s += lum(im, x, y); return s / (band[1] - band[0]); };
  const joint = (near) => { let b = near - 40; for (let x = near - 40; x <= near + 40; x++) if (colMean(x) < colMean(b)) b = x; return b; };
  const joints = [1, 2, 3].map((k) => joint(Math.round((k * im.w) / 4)));
  const left = joints[0], right = joints[2];
  const strip = crop(im, left, band[0], right - left, band[1] - band[0]);
  const h = 4;
  const w = Math.round(((right - left) * h) / (band[1] - band[0]));
  for (const res of [1, 2]) {
    const rel = at('edges/coping.webp', res);
    const ratio = noUpscale(rel, strip.w, strip.h, w * res, h * res);
    const bytes = await save(resize(strip, w * res, h * res), rel, { quality: 92, effort: 6 });
    const decoded = await sharp(join(OUT, rel)).raw().toBuffer({ resolveWithObject: true });
    const saved = { w: w * res, h: h * res, c: decoded.info.channels, px: Float32Array.from(decoded.data) };
    // Seam along x only: the step across the wrap column of a tiling against the step between other columns.
    let edge = 0, inner = 0;
    for (let y = 0; y < saved.h; y++) {
      edge += Math.abs(lum(saved, saved.w - 1, y) - lum(saved, 0, y));
      for (let x = 0; x < saved.w - 1; x++) inner += Math.abs(lum(saved, x, y) - lum(saved, x + 1, y));
    }
    const st = stats(saved);
    report.push(`${rel.padEnd(25)} ${saved.w}x${saved.h}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  luminance ${st.mean.toFixed(1)} sd ${st.sd.toFixed(1)}  band rows ${band[0]}..${band[1] - 1}, joints x ${joints.join(', ')}, crop ${left}..${right - 1} (two slabs); x wrap step ${(edge / saved.h).toFixed(2)}, other columns ${(inner / (saved.h * (saved.w - 1))).toFixed(2)}; ${ratio}`);
  }
}

// --- Props on magenta --------------------------------------------------------------------------------------
/**
 * Keys out the magenta: returns the premultiplied RGBA image and the subject's box (alpha above 0.04).
 * "Magentaness" m = min(r, b) - g, 255 for #FF00FF, about 0 for a gray or blue-gray subject. Alpha falls from 1 to
 * 0 as m rises from lo to hi, which gives a soft antialiased edge. Despill: the magenta excess left in a fringe pixel
 * comes off red and blue, down to green plus the subject's own blue lean, so no pink rim remains. Colours are
 * premultiplied so a later resize does not bleed the colour of clear pixels into the edge.
 */
function keyMagenta(im) {
  const n = im.w * im.h;
  const rgba = img(im.w, im.h, 4);
  const lo = 70, hi = 190;
  let minX = im.w, minY = im.h, maxX = -1, maxY = -1;
  for (let p = 0; p < n; p++) {
    const r = im.px[p * 3], g = im.px[p * 3 + 1], b = im.px[p * 3 + 2];
    const m = Math.min(r, b) - g;
    let a = 1 - (m - lo) / (hi - lo);
    a = Math.max(0, Math.min(1, a));
    let rr = r, bb = b;
    if (m > 0) { rr = Math.min(r, g + 6); bb = Math.min(b, g + 22); }
    rgba.px[p * 4] = rr * a; rgba.px[p * 4 + 1] = g * a; rgba.px[p * 4 + 2] = bb * a; rgba.px[p * 4 + 3] = a * 255;
    if (a > 0.04) {
      const x = p % im.w, y = (p / im.w) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return { rgba, minX, minY, maxX, maxY };
}

/** Undoes the premultiplication after a resize. */
function unpremultiply(out) {
  for (let p = 0; p < out.w * out.h; p++) {
    const a = out.px[p * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) out.px[p * 4 + k] = a > 0 ? out.px[p * 4 + k] / a : 0;
  }
  return out;
}

/** Square props (rooftop units): trimmed, padded 4 percent to a square, scaled down to size by size. */
async function prop(src, rel1, size1, res = 1) {
  const rel = at(rel1, res), size = size1 * res;
  const im = await load(src);
  const { rgba, minX, minY, maxX, maxY } = keyMagenta(im);
  const side = Math.max(maxX - minX + 1, maxY - minY + 1);
  const pad = Math.round(side * 0.04);
  const sq = side + pad * 2;
  const box = img(sq, sq, 4);
  const ox = Math.floor((sq - (maxX - minX + 1)) / 2), oy = Math.floor((sq - (maxY - minY + 1)) / 2);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const s = (y * im.w + x) * 4, d = ((y - minY + oy) * sq + (x - minX + ox)) * 4;
      for (let k = 0; k < 4; k++) box.px[d + k] = rgba.px[s + k];
    }
  }
  const ratio = noUpscale(rel, sq, sq, size, size);
  const out = unpremultiply(resize(box, size, size));
  const bytes = await save(out, rel, { lossless: true, effort: 6, exact: false });
  report.push(`${rel.padEnd(25)} ${size}x${size}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  subject ${maxX - minX + 1}x${maxY - minY + 1} at ${minX},${minY} in the source; ${ratio}`);
}

/** The largest car rectangle of each kind in any level: [short side, long side], each the largest found. */
function largestVehicles() {
  const dirs = [join(ROOT, 'src', 'levels'), join(ROOT, 'src', 'levels', 'dev')];
  const max = { car: [0, 0], van: [0, 0] };
  for (const dir of dirs) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      for (const o of JSON.parse(readFileSync(join(dir, f), 'utf8')).obstacles ?? []) {
        if (o.type !== 'car') continue;
        const m = max[o.style === 'squad-van' ? 'van' : 'car'];
        m[0] = Math.max(m[0], Math.min(o.width, o.height));
        m[1] = Math.max(m[1], Math.max(o.width, o.height));
      }
    }
  }
  return max;
}

/** Pixels of transparent room round the body in the vehicle files, for the mirrors (and the van's step) to overhang. */
const PAD1 = 6;

/**
 * Vehicles (top-down, nose up in the source): the body box is the columns and rows that are at least a quarter as
 * full of subject as the fullest one, so the side mirrors (a few rows each) fall outside it. The body is scaled so
 * that both its sides are at least the largest rectangle's (short, long), so the game only ever scales it down, with
 * the same scale both ways (aspect kept, to within the rounding of a pixel). The file is the body plus PAD pixels on
 * every side: the game maps the body (the file less PAD all round) onto a collision rectangle.
 */
async function vehicle(src, rel1, short1, long1, res = 1) {
  // @2x: the body at least twice the largest rectangle, PAD twice as wide (the game reads PAD times ART_RES).
  const rel = at(rel1, res), short = short1 * res, long = long1 * res, PAD = PAD1 * res;
  const im = await load(src);
  const { rgba } = keyMagenta(im);
  const cols = new Float64Array(im.w), rows = new Float64Array(im.h);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const a = rgba.px[(y * im.w + x) * 4 + 3] / 255; cols[x] += a; rows[y] += a; }
  const span = (arr) => {
    const t = 0.25 * Math.max(...arr);
    let a = 0, b = arr.length - 1;
    while (arr[a] < t) a++;
    while (arr[b] < t) b--;
    return [a, b + 1];
  };
  const [x0, x1] = span(cols), [y0, y1] = span(rows);
  const bw = x1 - x0, bh = y1 - y0;
  const scale = Math.max(short / bw, long / bh);
  const ow = Math.ceil(bw * scale), oh = Math.ceil(bh * scale);
  // The source box that maps onto the file: the body plus PAD output pixels each side, in source pixels (whole).
  const m = Math.round(PAD / scale);
  const box = img(bw + 2 * m, bh + 2 * m, 4);
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      const sx = x + x0 - m, sy = y + y0 - m;
      if (sx < 0 || sy < 0 || sx >= im.w || sy >= im.h) continue;
      for (let k = 0; k < 4; k++) box.px[(y * box.w + x) * 4 + k] = rgba.px[(sy * im.w + sx) * 4 + k];
    }
  }
  const ratio = noUpscale(rel, box.w, box.h, ow + 2 * PAD, oh + 2 * PAD);
  const out = unpremultiply(resize(box, ow + 2 * PAD, oh + 2 * PAD));
  const bytes = await save(out, rel, { lossless: true, effort: 6, exact: false });
  report.push(`${rel.padEnd(25)} ${out.w}x${out.h}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  body ${bw}x${bh} at ${x0},${y0} in the source, ${ow}x${oh} in the file (largest rectangle ${short}x${long}), pad ${PAD}; ${ratio}`);
}

/**
 * The stalls and kiosks: level 2's six buildings with style "stall" (four fish stalls and two crates on the pier) and
 * level 8's two kiosks, named here by position. The tool reads their sizes from the level files, so the file always covers the
 * largest; it stops if one is no longer there.
 */
const STALLS = [
  ['level-02', 170, 1720], ['level-02', 330, 1640], ['level-02', 140, 1460], ['level-02', 320, 1420],
  ['level-02', 120, 2660], ['level-02', 380, 2690],
  ['level-08', 110, 1020], ['level-08', 380, 1020],
];

/** [short side, long side] of the stall and kiosk rectangles, each the largest found. */
function largestStall() {
  const max = [0, 0];
  for (const [id, x, y] of STALLS) {
    const level = JSON.parse(readFileSync(join(ROOT, 'src', 'levels', `${id}.json`), 'utf8'));
    const o = level.obstacles.find((b) => b.type === 'building' && b.x === x && b.y === y);
    if (!o) throw new Error(`props/stall.webp: no stall or kiosk at ${x},${y} in ${id}.json; update STALLS in tools/process-art.mjs`);
    max[0] = Math.max(max[0], Math.min(o.width, o.height));
    max[1] = Math.max(max[1], Math.max(o.width, o.height));
  }
  return max;
}

/**
 * The market stall canopy (wider than deep in the source): magenta keyed and despilled as the props are, trimmed to
 * the canopy (alpha above 0.04), then scaled with one scale so its long side is at least `long` and its short side at
 * least `short` (the largest stall and kiosk rectangle), plus 2 transparent pixels all round (4 at @2x).
 */
async function stall(src, rel1, short1, long1, res = 1) {
  const rel = at(rel1, res), short = short1 * res, long = long1 * res, PAD = 2 * res;
  const im = await load(src);
  const { rgba, minX, minY, maxX, maxY } = keyMagenta(im);
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const scale = Math.max(short / Math.min(bw, bh), long / Math.max(bw, bh));
  const ow = Math.ceil(bw * scale), oh = Math.ceil(bh * scale);
  const m = Math.round(PAD / scale);
  const box = img(bw + 2 * m, bh + 2 * m, 4);
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      const sx = x + minX - m, sy = y + minY - m;
      if (sx < 0 || sy < 0 || sx >= im.w || sy >= im.h) continue;
      for (let k = 0; k < 4; k++) box.px[(y * box.w + x) * 4 + k] = rgba.px[(sy * im.w + sx) * 4 + k];
    }
  }
  const ratio = noUpscale(rel, box.w, box.h, ow + 2 * PAD, oh + 2 * PAD);
  const out = unpremultiply(resize(box, ow + 2 * PAD, oh + 2 * PAD));
  const bytes = await save(out, rel, { lossless: true, effort: 6, exact: false });
  // Luminance of the opaque part (alpha above 0.5) and the largest magenta excess left in any pixel with alpha.
  let m2 = 0, n = 0, pink = -255;
  for (let p = 0; p < out.w * out.h; p++) {
    const r = out.px[p * 4], g = out.px[p * 4 + 1], b = out.px[p * 4 + 2], a = out.px[p * 4 + 3];
    if (a > 127) { m2 += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 2.55; n++; }
    if (a > 0) pink = Math.max(pink, Math.min(r, b) - g);
  }
  report.push(`${rel.padEnd(25)} ${out.w}x${out.h}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  luminance ${(m2 / n).toFixed(1)} (opaque part)  canopy ${bw}x${bh} at ${minX},${minY} in the source, ${ow}x${oh} in the file (largest stall rectangle ${short}x${long}), pad ${PAD}, largest magenta excess left ${pink.toFixed(1)}; ${ratio}`);
}

// --- Poster on green --------------------------------------------------------------------------------------
/**
 * Keys out the #00FF00: the same soft ramp as keyMagenta, on the green excess e = g - max(r, b), 255 for #00FF00,
 * about -165 for the poster's pink, -50 to 0 for its yellow, white and dark outline (at most 14 anywhere inside the
 * sheet, measured 3 pixels in from its edge). Alpha is 1 at e <= lo and 0 at e >= hi. hi is low enough to take out
 * the thin darker green band along the bottom and right edges (a drop shadow in the source, e from about 90 up,
 * g 130 to 250). The magenta key cannot be used here: the pink has min(r, b) - g near 80, so it would turn half
 * clear. Despill: in a pixel with a green excess left, green comes down to the larger of red and blue, so the
 * soft edge carries no green rim. Premultiplied, like keyMagenta.
 */
function keyGreen(im, lo, hi) {
  const n = im.w * im.h;
  const rgba = img(im.w, im.h, 4);
  let minX = im.w, minY = im.h, maxX = -1, maxY = -1, pink = 0, pinkLost = 0;
  for (let p = 0; p < n; p++) {
    const r = im.px[p * 3], g = im.px[p * 3 + 1], b = im.px[p * 3 + 2];
    const e = g - Math.max(r, b);
    const a = Math.max(0, Math.min(1, 1 - (e - lo) / (hi - lo)));
    const gg = e > 0 ? Math.max(r, b) : g;
    rgba.px[p * 4] = r * a; rgba.px[p * 4 + 1] = gg * a; rgba.px[p * 4 + 2] = b * a; rgba.px[p * 4 + 3] = a * 255;
    if (r - g > 100 && b - g > 40) { pink++; if (a < 1) pinkLost++; }
    if (a > 0.04) {
      const x = p % im.w, y = (p / im.w) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return { rgba, minX, minY, maxX, maxY, pink, pinkLost };
}

/** The planted poster: keyed, trimmed to the sheet and scaled down onto w by h (the planted size times 2). */
async function poster(src, rel1, w1, h1, res = 1) {
  const rel = at(rel1, res), w = w1 * res, h = h1 * res;
  const im = await load(src);
  const lo = 20, hi = 100;
  const { rgba, minX, minY, maxX, maxY, pink, pinkLost } = keyGreen(im, lo, hi);
  const ratio = noUpscale(rel, maxX - minX + 1, maxY - minY + 1, w, h);
  const out = unpremultiply(resize(crop(rgba, minX, minY, maxX - minX + 1, maxY - minY + 1), w, h));
  // Green left in the file: the largest green excess in any pixel with some alpha.
  let green = -255;
  for (let p = 0; p < w * h; p++) if (out.px[p * 4 + 3] > 0) green = Math.max(green, out.px[p * 4 + 1] - Math.max(out.px[p * 4], out.px[p * 4 + 2]));
  const bytes = await save(out, rel, { lossless: true, effort: 6, exact: false });
  report.push(`${rel.padEnd(25)} ${w}x${h}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  sheet ${maxX - minX + 1}x${maxY - minY + 1} at ${minX},${minY} in the source, key ${lo}..${hi}, pink pixels not fully opaque ${pinkLost} of ${pink}, largest green excess left ${green.toFixed(1)}; ${ratio}`);
}

const sizes = largestVehicles();
const stallSize = largestStall();
for (const res of [1, 2]) {
  await prop('ac-unit.jpg', 'props/ac-unit.webp', 64, res);
  await prop('vent.jpg', 'props/vent.webp', 64, res);
  await vehicle('car.jpg', 'props/car.webp', sizes.car[0], sizes.car[1], res);
  await vehicle('van.jpg', 'props/van.webp', sizes.van[0], sizes.van[1], res);
  await poster('poster.jpg', 'props/poster.webp', 32, 44, res);
  await stall('stall.jpg', 'props/stall.webp', stallSize[0], stallSize[1], res);
}

// --- Painted front-view Pip (dialogue and locker) ------------------------------------------------------------
//
// art-source/pip/ holds five 1024 x 1024 transparent PNGs on one pixel grid: pip-base (the master: bald, grey
// T-shirt), pip-vest (the default look with hair), pip-vest-bald (the same without hair), pip-jersey and pip-hardhat.
// They are cut into layers that stack in this order: base, outfit, hair, hat. Every layer keeps the full crop, so they
// share one origin. A pixel belongs to a layer where its source differs from the master (premultiplied, any channel
// or alpha by more than DIFF, 0 to 255). Rows above PIP_SPLIT are the head (hair, hat), rows below it the torso
// (outfits); the tool stops when a difference lies within PIP_SPLIT_GAP rows of the split, so the cut never runs
// through a changed part.
//
//   pip/base.webp      the master less the torso region the outfits replace (head, neck, hands, trousers, boots)
//   pip/vest.webp      the vest and hoodie from pip-vest-bald, inside the outfit region (hood and collar included)
//   pip/jersey.webp    the jersey from pip-jersey, inside the same region
//   pip/hair.webp      the spiky brown hair (pip-vest where it differs from pip-vest-bald)
//   pip/hair-hat.webp  the same hair, cut to what lies under the hard hat's brim, for under the hard hat
//   pip/hardhat.webp   the hard hat (pip-hardhat where it differs from the master)
//
// The outfit region is where either outfit differs from the master, small specks dropped, holes filled and grown by
// PIP_ZONE_GROW pixels. Each outfit layer is its source's whole region, transparent pixels included, so whatever the
// master shows there (T-shirt, bare arm) can only show through the outfit layer if the outfit's own source shows it.
// The base layer is cut out a little less than the region (where either outfit differs, grown PIP_HOLE_GROW), so
// along the region's edge both layers hold the same opaque pixels and the scaled-down files leave no see-through seam.
// The hair under the hard hat keeps only the hair below the brim's lowest opaque pixel in each column (less
// PIP_BRIM_TUCK rows, which stay hidden under the brim) and none outside the hat's columns, so no hair sticks out
// above or beside the hat.
//
// The same cut serves the female Pip (art-source/pip-f/: pip-f-base the master, pip-f-vest, pip-f-bob), written to
// public/art/pip-f/ (base, vest, hair) and src/data/pip-f-art.json. Her vest and bob sources were painted on an older
// master, so below the waist the vest source shows other trousers and boots. Each of her layers therefore has a region
// in its item's art.region in src/data/shop.json: the vest layer ends at the hoodie hem's lowest row (measured), the hair layer at the
// lowest hair pixel plus a margin (measured), and the hair is cut only where the bob differs from the master and is
// hair-coloured or outside the master's silhouette, plus a thin edge halo, with guard boxes for eyes, mouth and ear
// piece. The male Pip has no regions and is cut as before. PIP_DEBUG_DIR=<dir> also writes her full-size layers as PNGs.
//
// Scale: PIP_PX_PER_UNIT source pixels make one unit of the front view (feet at y 0), so the figure from the hair's
// top to the soles is about 76 units, as tall as the drawn Pip with his beanie. The 1x files hold PIP_FILE_PX_PER_UNIT
// pixels per unit and the @2x files twice that; neither scales the source up. src/data/pip-art.json gets the crop and
// origin the game needs (the anchor is the middle of the master's soles).

const PIP_SPLIT = 205;
const PIP_SPLIT_GAP = 10;
const PIP_DIFF = 24;
const PIP_HOLE_DIFF = 12;
const PIP_SPECK = 64;
const PIP_ZONE_GROW = 8;
const PIP_HOLE_GROW = 2;
const PIP_HEAD_GROW = 2;
const PIP_BRIM_TUCK = 2;
const PIP_HAIRKEEP_ALPHA = 128; // alpha (0 to 255) from which a hat pixel counts as the hat's visible edge for hairKeep (the mask is grown 2 px past it)
const PIP_HAIRKEEP_FREE = 16; // source pixels the hairKeep limit widens by over its taper rows (wider than any strip beside a hat)
const PIP_PAD = 8;
const PIP_VISIBLE = 16; // alpha above this counts for the crop (the sources hold a few specks at alpha 1 and 2 far from the figure)
const PIP_PX_PER_UNIT = 11.75;
const PIP_FILE_PX_PER_UNIT = 4.5;

/** Decodes an image with its alpha to a float RGBA buffer, colours premultiplied. */
async function loadPremultiplied(file) {
  const { data, info } = await sharp(join(SRC, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const im = img(info.width, info.height, 4);
  for (let p = 0; p < info.width * info.height; p++) {
    const a = data[p * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) im.px[p * 4 + k] = data[p * 4 + k] * a;
    im.px[p * 4 + 3] = data[p * 4 + 3];
  }
  return im;
}

/** Largest premultiplied channel or alpha difference of pixel p between two images. */
function pxDiff(a, b, p) {
  let m = 0;
  for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(a.px[p * 4 + k] - b.px[p * 4 + k]));
  return m;
}

function maskWhere(w, h, test) {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (test(x, y, y * w + x)) m[y * w + x] = 1;
  return m;
}

/** Square max filter of radius r (separable), so a mask grows r pixels each way. */
function grow(m, w, h, r) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let dx = -r; dx <= r && !v; dx++) { const xx = x + dx; if (xx >= 0 && xx < w && m[y * w + xx]) v = 1; }
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let dy = -r; dy <= r && !v; dy++) { const yy = y + dy; if (yy >= 0 && yy < h && tmp[yy * w + x]) v = 1; }
    out[y * w + x] = v;
  }
  return out;
}

/** Four-connected components of the mask; components smaller than min pixels are dropped. */
function dropSpecks(m, w, h, min) {
  const out = new Uint8Array(m), seen = new Uint8Array(w * h), stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    const comp = [];
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop();
      comp.push(p);
      const x = p % w, y = (p / w) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && m[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (comp.length < min) for (const p of comp) out[p] = 0;
  }
  return out;
}

/** Fills every hole: background not four-connected to the image border becomes part of the mask. */
function fillHoles(m, w, h) {
  const out = new Uint8Array(m), outside = new Uint8Array(w * h), stack = [];
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) if (!m[y * w + x]) stack.push(y * w + x);
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) if (!m[y * w + x]) stack.push(y * w + x);
  for (const p of stack) outside[p] = 1;
  while (stack.length) {
    const p = stack.pop();
    const x = p % w, y = (p / w) | 0;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
      if (q >= 0 && !m[q] && !outside[q]) { outside[q] = 1; stack.push(q); }
    }
  }
  for (let p = 0; p < w * h; p++) if (!outside[p]) out[p] = 1;
  return out;
}

/** A layer: the source's premultiplied pixels where the mask is set, clear elsewhere. */
function layerOf(src, mask) {
  const out = img(src.w, src.h, 4);
  for (let p = 0; p < src.w * src.h; p++) if (mask[p]) for (let k = 0; k < 4; k++) out.px[p * 4 + k] = src.px[p * 4 + k];
  return out;
}

/** Premultiplied source-over of the layers, bottom first. */
function stack(layers) {
  const out = img(layers[0].w, layers[0].h, 4);
  for (const l of layers) {
    for (let p = 0; p < out.w * out.h; p++) {
      const a = l.px[p * 4 + 3] / 255;
      for (let k = 0; k < 4; k++) out.px[p * 4 + k] = l.px[p * 4 + k] + out.px[p * 4 + k] * (1 - a);
    }
  }
  return out;
}

/** Share of the figure's pixels (alpha above 0 in either image) where the two differ by more than each threshold. */
function stackReport(a, b) {
  let figure = 0;
  const over = { 2: 0, 8: 0, 24: 0 };
  for (let p = 0; p < a.w * a.h; p++) {
    if (a.px[p * 4 + 3] <= 0 && b.px[p * 4 + 3] <= 0) continue;
    figure++;
    const d = pxDiff(a, b, p);
    for (const t of Object.keys(over)) if (d > Number(t)) over[t]++;
  }
  return `${figure} figure pixels, differing by more than 2 / 8 / 24: ${Object.values(over).map((n) => ((n / figure) * 100).toFixed(3) + '%').join(' / ')}`;
}

const PIP_F_HAIR_LUMA = 160; // the female bob counts as hair inside the master's silhouette below this luma (0 to 255; hair 20 to 140, skin 170 and up)
const PIP_F_HALO_REACH = 3; // pixels round the strict hair mask in which the bob's soft edge (outline, shadow on the skin) also joins the hair layer
const PIP_F_HALO_DIFF = 4; // a halo pixel must differ from the master by more than this (0 to 255): pixels the bob left as they were stay out
const PIP_SIZE_WARN = 3; // pixels the female master may differ from the male one in height, foot line or head width before the tool warns
const PIP_F_MAX_SHARE = 0.5; // percent of figure pixels, at threshold PIP_STACK_DIFF, a female stack may differ from its source inside its region
const PIP_STACK_DIFF = 8;

// What each body of the painted front-view Pip is cut from and into comes from src/data/shop.json: the bodies (master,
// output folder, layout file, cut) and the items' art blocks (layer, source, hair comparison, hair-under layer, region).
// `cfgFor` turns the plan of one body (pipPlan in src/data/shopSchema.ts) into what cutPip needs. Both bodies go
// through cutPip, so a change to the cut applies to both. A body cut by "sources" (the male Pip) has no regions and is
// cropped from its sources; a body cut by "regions" (the female Pip) takes each outfit and the hair only inside its
// region and is cropped from its layers.
function cfgFor(plan, manifest) {
  const regional = plan.cut === 'regions';
  const next = plan.set === 'next';
  // The next set (art the game does not read yet, see shopSchema.ts): its outfits' regions are measurements the build asserts
  // (`outfitRegions`), not boxes that clip a layer, because every outfit layer covers the union of all outfits' zones (one shared base).
  // An outfit's region is either only a measured y1 (an assertion on its source: outfitRegions) or, on a body cut by "regions",
  // boxes that clip the layer (the female vest): regions.
  const measureOnly = (r) => r && Object.keys(r).every((k) => k === 'y1') && r.y1 && typeof r.y1 === 'object' && r.y1.measure === 'diffBottom';
  const regions = regional ? Object.fromEntries([...plan.outfits.filter((o) => !measureOnly(o.region)), plan.hair].filter((e) => e.region).map((e) => [e.layer, e.region])) : null;
  const outfitRegions = Object.fromEntries(plan.outfits.filter((o) => measureOnly(o.region)).map((o) => [o.layer, o.region]));
  // The bob is cut where it differs from the master and is hair-coloured (or lies outside the master's silhouette),
  // so the face, brows, eyes, mouth and ear piece, which the bob source repaints from the master, never enter the layer.
  const hair = regional
    ? { ...plan.hair, headRowsOnly: false, fill: false, grow: 0, hairLumaMax: PIP_F_HAIR_LUMA, halo: { reach: PIP_F_HALO_REACH, diff: PIP_F_HALO_DIFF } }
    : { ...plan.hair, headRowsOnly: true, fill: true, grow: PIP_HEAD_GROW };
  const stacks = [];
  if (next) {
    // checked in cutPip's next-set block
  } else if (regional) {
    // inside the layer regions: [label, layers, source, which region box]
    for (const o of plan.outfits) stacks.push([`base + ${o.layer}   (${o.layer} ${regions[o.layer] ? 'region' : 'whole figure'})`, ['base', o.layer], o.source, o.layer]);
    stacks.push([`master + ${hair.layer} (${hair.layer} region)`, ['master', hair.layer], hair.source, hair.layer]);
  } else {
    for (const o of plan.outfits) {
      if (o.bald) stacks.push([`base + ${o.layer}`, ['base', o.layer], o.source, o.source]);
      else if (o.source === hair.from) stacks.push([`base + ${o.layer} + ${hair.layer}`, ['base', o.layer, hair.layer], hair.source, hair.source], [`base + ${o.layer}`, ['base', o.layer], o.source, o.source]);
      else stacks.push([`base + ${o.layer} + ${hair.layer}`, ['base', o.layer, hair.layer], o.source, o.source]);
    }
    for (const h of plan.hats) stacks.push([`master + ${h.layer}`, ['master', h.layer], h.source, h.source]);
  }
  const body = manifest.bodies[plan.body];
  return {
    window: body.window,
    id: plan.tag + (next ? ' next' : ''), body: plan.body, dir: plan.dir, out: plan.out, master: plan.master, plan, next, baseName: plan.baseName, outfitRegions,
    outfits: plan.outfits, hair, hats: plan.hats,
    // the head/torso split must lie in rows no layer changes
    splitPairs: [...plan.outfits.map((o) => [o.source, plan.master]), ...(hair.headRowsOnly ? [[hair.source, hair.from]] : []), ...plan.hats.map((h) => [h.source, h.from ?? plan.master])],
    stacks, regions,
    extentFrom: regional ? 'layers' : 'sources',
    layoutFile: body.layout,
    note: `Written by npm run art (tools/process-art.mjs) for the painted front-view ${plan.body === 'female' ? 'female ' : ''}Pip. Do not edit by hand.`,
  };
}

/** Share of the figure's pixels (alpha above 0 in either image) inside the mask where the two differ by more than t. */
function stackShare(a, b, mask, t) {
  let figure = 0, over = 0;
  for (let p = 0; p < a.w * a.h; p++) {
    if (mask && !mask[p]) continue;
    if (a.px[p * 4 + 3] <= 0 && b.px[p * 4 + 3] <= 0) continue;
    figure++;
    if (pxDiff(a, b, p) > t) over++;
  }
  return { figure, over, percent: figure ? (over / figure) * 100 : 0 };
}

/** Every file under a folder of the repository, as repository paths. */
function listFiles(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
}

/** What cutPip wrote, per body: the content of src/data/pip-layers.json. */
const pipWritten = {};

async function pip() {
  // The manifest and the sources it names are checked first; the layers and layout files are what this run writes.
  const manifest = checkShop(JSON.parse(readFileSync(resolve(ROOT, process.env.SHOP_MANIFEST ?? 'src/data/shop.json'), 'utf8')), new Set(listFiles('art-source')), { outputs: false });
  // Per body: the layers the game draws (the main set) and the retired items' layers (the next set, not read by the game) are
  // cut one after the other, then written together on one crop (writePip).
  for (const id of BODY_IDS) {
    const main = await cutPip(cfgFor(pipPlan(manifest, id, (m) => { throw new Error(`shop.json, body "${id}": ${m}`); }), manifest), manifest);
    const nextPlan = pipPlan(manifest, id, (m) => { throw new Error(`shop.json, body "${id}", next: ${m}`); }, 'next');
    const next = nextPlan.layers.length ? await cutPip(cfgFor(nextPlan, manifest), manifest) : null;
    await writePip(main, next, manifest);
  }

  // The list of every file written, then the checks against the manifest and the disk. A layer no item has any more is
  // removed from the body's output folder: the folder holds exactly what the list says.
  const list = {
    note: 'Written by npm run art (tools/process-art.mjs): every file it made for the painted front-view Pip, per body and layer, with the item each layer belongs to. Do not edit by hand. Checked against src/data/shop.json by npm run art and npm run build (tools/check-shop.mjs).',
    bodies: pipWritten,
  };
  for (const id of BODY_IDS) {
    const body = manifest.bodies[id];
    const keep = new Set(pipWritten[id].layers.flatMap((l) => l.files));
    for (const f of listFiles(body.out)) if (f.endsWith('.webp') && !keep.has(f)) { unlinkSync(join(ROOT, f)); report.push(`removed ${f}: no item in shop.json has this layer any more`); }
  }
  writeFileSync(join(ROOT, 'src', 'data', 'pip-layers.json'), JSON.stringify(list, null, 2) + '\n');
  const problems = checkPipLayers(manifest, list, (f) => existsSync(join(ROOT, f)));
  if (problems.length) throw new Error(`The painted Pip's output does not match src/data/shop.json:\n  ${problems.join('\n  ')}`);
  report.push(`src/data/pip-layers.json: ${BODY_IDS.map((id) => `${id} ${pipWritten[id].layers.length} layers, ${pipWritten[id].layers.length * 2} files`).join('; ')}; every file listed and on disk`);
}

async function cutPip(cfg, manifest) {
  const names = [cfg.master, ...cfg.outfits.map((o) => o.source), cfg.hair.source, cfg.hair.from, ...cfg.hats.map((h) => h.source), ...cfg.hats.map((h) => h.from)].filter(Boolean);
  const sources = [...new Set(names)];
  const S = {};
  for (const n of sources) S[n] = await loadPremultiplied(`${n.includes('/') ? n : `${cfg.dir}/${n}`}.png`);
  const master = S[cfg.master];
  const base = master;
  const { w, h } = base;
  const usedBy = (n) => [...cfg.outfits, cfg.hair, ...cfg.hats].filter((e) => e.source === n || e.from === n).map((e) => `"${e.item}"`).join(', ') || 'the master';
  for (const n of sources) if (S[n].w !== w || S[n].h !== h) throw new Error(`${n.includes('/') ? n : `${cfg.dir}/${n}`}.png (item ${usedBy(n)}) is ${S[n].w}x${S[n].h}, not ${w}x${h} like ${cfg.master}`);
  const tag = cfg.id;
  const differs = (a, b, t) => (x, y, p) => pxDiff(S[a], S[b], p) > t;
  const head = (test) => (x, y, p) => y < PIP_SPLIT && test(x, y, p);
  const torso = (test) => (x, y, p) => y >= PIP_SPLIT && test(x, y, p);

  // The split must lie in rows that no layer changes.
  for (const [a, b] of cfg.splitPairs) {
    const near = dropSpecks(maskWhere(w, h, (x, y, p) => Math.abs(y - PIP_SPLIT) <= PIP_SPLIT_GAP && pxDiff(S[a], S[b], p) > PIP_DIFF), w, h, 8);
    if (near.some((v) => v)) throw new Error(`${tag}: ${a} differs from ${b} within ${PIP_SPLIT_GAP} rows of the split at y ${PIP_SPLIT}; move PIP_SPLIT`);
  }

  // Straight (not premultiplied) colour of a source pixel, for the hair-colour test.
  const straight = (n, p, k) => { const a = S[n].px[p * 4 + 3]; return a > 0 ? (S[n].px[p * 4 + k] * 255) / a : 0; };
  const hairLike = (p) => {
    const r = straight(cfg.hair.source, p, 0), g = straight(cfg.hair.source, p, 1), b = straight(cfg.hair.source, p, 2);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < cfg.hair.hairLumaMax && !(g > r + 15 && b > r + 15); // not teal either
  };

  // Regions (female only): each layer's box, measured where the data says so.
  const regs = {};
  const regionOf = (layer) => regs[layer];
  const regionOwner = (layer) => cfg.plan.itemOf.get(layer);
  if (cfg.regions) {
    // the hair candidates: differs from the master and is hair-coloured, or lies outside the master's silhouette
    const hairCand = maskWhere(w, h, (x, y, p) => pxDiff(S[cfg.hair.source], S[cfg.hair.from], p) > PIP_DIFF && (base.px[p * 4 + 3] < 250 || hairLike(p)));
    for (const [layer, spec] of Object.entries(cfg.regions)) {
      const box = {};
      for (const k of ['x0', 'x1', 'y0', 'y1']) {
        const b = spec[k];
        if (b === undefined) continue;
        if (typeof b === 'number') { box[k] = b; continue; }
        if (b.measure === 'hemBottom') {
          // the hem's outline is the darkest row in the hem's columns: the lowest pixel of hoodie hem and cuffs
          let best = -1, bestL = 1e9;
          for (let y = b.rows[0]; y <= b.rows[1]; y++) {
            let sum = 0, n = 0;
            for (let x = b.columns[0]; x < b.columns[1]; x++) { const p = y * w + x; if (S[b.source].px[p * 4 + 3] > 128) { sum += 0.2126 * straight(b.source, p, 0) + 0.7152 * straight(b.source, p, 1) + 0.0722 * straight(b.source, p, 2); n++; } }
            if (n && sum / n < bestL) { bestL = sum / n; best = y; }
          }
          if (Math.abs(best - b.expect) > 1) throw new Error(`${tag}: item "${regionOwner(layer)}": ${layer} region.${k}: measured hem bottom ${best}, expected ${b.expect}`);
          box[k] = best + (b.margin || 0);
          report.push(`${tag}: ${layer} region y1 = ${box[k]} (the hem's darkest outline row ${best}, expected ${b.expect})`);
        } else if (b.measure === 'lowestHair') {
          const low = dropSpecks(hairCand, w, h, 8);
          let lowest = -1;
          for (let y = b.rows[0]; y <= b.rows[1]; y++) for (let x = 0; x < w; x++) if (low[y * w + x]) lowest = y;
          if (Math.abs(lowest - b.expect) > 1) throw new Error(`${tag}: item "${regionOwner(layer)}": ${layer} region.${k}: measured lowest hair pixel ${lowest}, expected ${b.expect}`);
          box[k] = lowest + b.margin;
          report.push(`${tag}: ${layer} region y1 = ${box[k]} (lowest hair pixel ${lowest} plus ${b.margin}, expected ${b.expect})`);
        } else throw new Error(`${tag}: region ${layer}.${k}: unknown measure`);
      }
      regs[layer] = box;
    }
  }
  const inBox = (box, x, y) => !box || ((box.x0 === undefined || x >= box.x0) && (box.x1 === undefined || x <= box.x1) && (box.y0 === undefined || y >= box.y0) && (box.y1 === undefined || y <= box.y1));
  const inRegion = (layer) => (x, y) => inBox(regionOf(layer), x, y);
  const clip = (mask, layer) => { const box = regionOf(layer); if (box) for (let p = 0; p < w * h; p++) if (mask[p] && !inBox(box, p % w, (p / w) | 0)) mask[p] = 0; return mask; };

  // Outfit region and the base's cut-out. Each outfit takes its own region, if it has one.
  const outfitD = cfg.outfits.map((o) => differs(o.source, cfg.master, PIP_DIFF));
  const outfitH = cfg.outfits.map((o) => differs(o.source, cfg.master, PIP_HOLE_DIFF));
  const thinner = (n, p) => S[n].px[p * 4 + 3] < base.px[p * 4 + 3] - 2;
  // One outfit region for every outfit (as the male Pip always had): the union of the outfits' differences, each only
  // inside its own region (a variant with no regions has none), grown, then cut to the union of the regions.
  const outfitDiff = dropSpecks(maskWhere(w, h, torso((x, y, p) => cfg.outfits.some((o, i) => inRegion(o.layer)(x, y) && outfitD[i](x, y, p)))), w, h, PIP_SPECK);
  const zone = grow(fillHoles(outfitDiff, w, h), w, h, PIP_ZONE_GROW);
  if (cfg.regions) for (let p = 0; p < w * h; p++) if (zone[p] && !cfg.outfits.some((o) => inRegion(o.layer)(p % w, (p / w) | 0))) zone[p] = 0;
  const hole = grow(maskWhere(w, h, (x, y, p) => zone[p] && cfg.outfits.some((o, i) => inRegion(o.layer)(x, y) && (outfitH[i](x, y, p) || thinner(o.source, p)))), w, h, PIP_HOLE_GROW);
  for (let p = 0; p < w * h; p++) hole[p] &= zone[p];
  // The base keeps the region's edge band where it is opaque under both outfits; check that the band never shows
  // the master where an outfit is see-through.
  const baseMask = maskWhere(w, h, (x, y, p) => !hole[p]);

  // Hair, hat and the hair under the hat.
  const hs = cfg.hair;
  const hairTest = (x, y, p) => pxDiff(S[hs.source], S[hs.from], p) > PIP_DIFF && (!cfg.regions || base.px[p * 4 + 3] < 250 || hairLike(p));
  let hairMask = dropSpecks(maskWhere(w, h, hs.headRowsOnly ? head(hairTest) : (x, y, p) => inRegion(hs.layer)(x, y) && hairTest(x, y, p)), w, h, PIP_SPECK);
  if (hs.fill) hairMask = fillHoles(hairMask, w, h);
  if (hs.grow) hairMask = grow(hairMask, w, h, hs.grow);
  const strictKept = maskCount(hairMask);
  if (hs.halo) {
    // The edge of the hair: pixels near the strict mask that the source repainted a little (soft outline, shadow on
    // the skin) but not enough to pass PIP_DIFF. A pixel the source left as the master has it (a brow next to the
    // fringe) differs by at most halo.diff and stays out, as do teal pixels and the eye and mouth guard boxes.
    const near = grow(hairMask, w, h, hs.halo.reach);
    const boxes = Object.values((cfg.regions[hs.layer] || {}).guards || {}).filter(Array.isArray);
    for (let p = 0; p < w * h; p++) {
      if (!near[p] || hairMask[p] || pxDiff(S[hs.source], S[hs.from], p) <= hs.halo.diff) continue;
      const x = p % w, y = (p / w) | 0;
      const r = straight(hs.source, p, 0), g = straight(hs.source, p, 1), b = straight(hs.source, p, 2);
      if ((g > r + 15 && b > r + 15) || boxes.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) continue;
      hairMask[p] = 1;
    }
  }
  clip(hairMask, hs.layer);
  // Per hat: its mask, the brim's lowest opaque row in each column, and the hair that stays visible below the brim.
  const hatCuts = cfg.hats.map((hat) => {
    const mask = grow(fillHoles(dropSpecks(maskWhere(w, h, head(differs(hat.source, hat.from ?? cfg.master, PIP_DIFF))), w, h, PIP_SPECK), w, h), w, h, PIP_HEAD_GROW);
    // A hat made on another body's master (the female Pip wears the hats drawn on the male master): the hat's whole region
    // (filled holes and grown edge), minus the pixels the hat leaves as that master has them, so the other body's face
    // (brow, forehead, ear) is never replaced by the male one.
    if (hat.from) for (let p = 0; p < w * h; p++) if (mask[p] && pxDiff(S[hat.source], S[hat.from], p) <= PIP_HOLE_DIFF) mask[p] = 0;
    const brim = new Int32Array(w).fill(-1);
    for (let y = 0; y < PIP_SPLIT; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] && S[hat.source].px[(y * w + x) * 4 + 3] >= 250) brim[x] = Math.max(brim[x], y);
    const hairUnder = hat.hair === 'under' ? null : maskWhere(w, h, (x, y, p) => hairMask[p] && brim[x] >= 0 && y > brim[x] - PIP_BRIM_TUCK);
    if (hat.hairKeep && hairUnder) {
      // Narrow the kept hair beside the hat. The per-column brim keeps hair below the hat's upper corner in every column the
      // hat's widest rows reach, and the hat's tail (its lower edge slopes in, then runs on as a short strip) leaves that hair
      // showing beside it, a lopsided strip that runs into the sideburn. In every row where the hat has visible pixels (alpha
      // PIP_HAIRKEEP_ALPHA and up, not the grown mask) a kept pixel more than hairKeep.outside px outside the hat's left or right
      // edge is dropped. In a row of the hat's tail (narrower than half its widest row) the edge is that of the last wide row,
      // so the hair in the middle (the fringe) stays. Over the last hairKeep.taper rows the limit widens evenly by
      // PIP_HAIRKEEP_FREE px, so the hair below the hat (the sideburn, the bob) starts without a step; rows below keep all hair.
      const ext = [];
      let widest = 0;
      for (let y = 0; y < PIP_SPLIT; y++) {
        let l = -1, r = -1;
        for (let x = 0; x < w; x++) if (mask[y * w + x] && S[hat.source].px[(y * w + x) * 4 + 3] >= PIP_HAIRKEEP_ALPHA) { if (l < 0) l = x; r = x; }
        ext.push([l, r]);
        if (l >= 0) widest = Math.max(widest, r - l + 1);
      }
      const rows = [];
      for (let y = 0; y < PIP_SPLIT; y++) if (ext[y][0] >= 0) rows.push(y);
      const last = rows[rows.length - 1];
      let ref = ext[rows[0]];
      let dropped = 0;
      for (const y of rows) {
        if (ext[y][1] - ext[y][0] + 1 >= widest / 2) ref = ext[y];
        const fade = Math.max(0, y - (last - hat.hairKeep.taper)) / hat.hairKeep.taper;
        const tol = hat.hairKeep.outside + Math.round(fade * PIP_HAIRKEEP_FREE);
        for (let x = 0; x < w; x++) if (hairUnder[y * w + x] && (x < ref[0] - tol || x > ref[1] + tol)) { hairUnder[y * w + x] = 0; dropped++; }
      }
      hat.hairKeepReport = `rows ${rows[0]}..${last} (${rows.length} rows with hat pixels), ${dropped} kept hair pixels dropped beside the hat`;
    }
    return { hat, mask, brim, hairUnder };
  });

  const L = { base: layerOf(base, baseMask) };
  // Every outfit layer is its source's whole region (the union zone of all outfits, transparent pixels included), so the
  // one shared base, cut out of that zone, never shows behind any of them. An outfit with a clip box (the female vest, whose
  // source shows an older master's trousers below the hem) takes its source inside the box and, where the base was cut
  // out below it, the master's own pixels.
  for (const o of cfg.outfits) {
    L[o.layer] = layerOf(S[o.source], cfg.regions ? maskWhere(w, h, (x, y, p) => zone[p] && inRegion(o.layer)(x, y)) : zone);
    if (regs[o.layer]) {
      const fill = layerOf(base, maskWhere(w, h, (x, y, p) => hole[p] && !inRegion(o.layer)(x, y)));
      for (let i = 0; i < w * h * 4; i++) L[o.layer].px[i] += fill.px[i];
    }
  }
  L[hs.layer] = layerOf(S[hs.source], hairMask);
  for (const c of hatCuts) {
    if (c.hairUnder) L[c.hat.hairUnder] = layerOf(S[hs.source], c.hairUnder);
    L[c.hat.layer] = layerOf(S[c.hat.source], c.mask);
  }

  const hatChecks = [];
  for (const c of hatCuts.filter((c) => c.hairUnder)) {
    // Hair under a hat never shows above the hat: every kept hair pixel lies under an opaque hat pixel (alpha 250 and up)
    // or below the brim. For the art the game draws a miss stops the build. For the next set (hats over the male hair and
    // over the female bob, not yet worn in the game) a miss is reported with its numbers and the build goes on.
    const hits = [];
    let minAlpha = 255;
    for (let p = 0; p < w * h; p++) {
      if (!(c.hairUnder[p] && (p / w | 0) <= c.brim[p % w])) continue;
      const a = S[c.hat.source].px[p * 4 + 3];
      if (a >= 250) continue;
      hits.push(`${p % w},${(p / w) | 0} (hat alpha ${Math.round(a)}, hair alpha ${Math.round(S[hs.source].px[p * 4 + 3])})`);
      minAlpha = Math.min(minAlpha, a);
    }
    if (hits.length && !cfg.next) throw new Error(`${tag}: item "${c.hat.item}": ${hits.length} hair pixels under the hat (layer ${c.hat.hairUnder}) are not covered by the brim`);
    hatChecks.push(`  ${c.hat.layer.padEnd(12)} hair above the brim: ${hits.length ? `FAIL, ${hits.length} kept hair pixels under a hat pixel with alpha under 250, lowest alpha ${Math.round(minAlpha)} (${(((255 - minAlpha) / 255) * 100).toFixed(0)}% of the hair shows): ${hits.slice(0, 6).join('; ')}` : '0 pixels, ok'}`);
  }
  for (const line of hatChecks) report.push(`${tag}:${line}`);
  // No master pixel shows through an outfit: wherever the base layer is left inside the outfit region, every outfit
  // layer is at least as opaque as the base there and matches it.
  let peek = 0;
  for (let p = 0; p < w * h; p++) {
    if (!zone[p] || !baseMask[p] || base.px[p * 4 + 3] === 0) continue;
    // inside the outfit's own region: outside a clip box (the vest's hem) the layer is the master by design
    for (const o of cfg.outfits) if (inRegion(o.layer)(p % w, (p / w) | 0) && (L[o.layer].px[p * 4 + 3] < base.px[p * 4 + 3] - 2 || pxDiff(L[o.layer], base, p) > PIP_HOLE_DIFF)) peek++;
  }
  if (peek) throw new Error(`${tag}: ${peek} master pixels inside the outfit region would show through an outfit (outfits ${cfg.outfits.map((o) => `"${o.item}"`).join(', ')})`);

  if (cfg.regions) {
    // Nothing outside a layer's region: no pixel of any layer lies outside its box, and below the vest's box the
    // stack equals the master exactly.
    for (const [layer, box] of Object.entries(regs)) {
      let out = 0;
      // an outfit's clip box: outside it the layer holds only the master's own pixels (where the shared base was cut out)
      const masterFill = layer !== hs.layer;
      for (let p = 0; p < w * h; p++) if (L[layer].px[p * 4 + 3] > 0 && !inBox(box, p % w, (p / w) | 0) && !(masterFill && pxDiff(L[layer], base, p) === 0)) out++;
      if (out) throw new Error(`${tag}: ${out} pixels of the ${layer} layer lie outside its region`);
    }
    if (!cfg.next) {
    // Below an outfit's own lowest row the figure is the master exactly: base + outfit + hair for the vest (its box's y1), for
    // the others the measured lowest differing row plus the zone's growth.
    for (const o of cfg.outfits) {
      const y1 = regs[o.layer] ? regs[o.layer].y1 : null;
      if (y1 === null || y1 === undefined) continue;
      const full = stack([L.base, L[o.layer], L[hs.layer]]);
      let below = 0, belowN = 0;
      for (let p = 0; p < w * h; p++) if (((p / w) | 0) > y1) { belowN++; if (pxDiff(full, base, p) !== 0) below++; }
      if (below) throw new Error(`${tag}: ${below} pixels below y ${y1} differ from ${cfg.master} (base + ${o.layer} + ${hs.layer})`);
      report.push(`${tag}: below y ${y1} base + ${o.layer} equals ${cfg.master} exactly (${belowN} pixels checked, 0 differ)`);
    }
    }
    // Hair guards: the eyes, mouth and ear piece stay out of the hair layer.
    const hspec = cfg.regions[hs.layer] || {};
    const guardNotes = [];
    for (const [name, spec] of Object.entries(hspec.guards || {})) {
      // a guard is a box (no hair pixel at all) or { box, forbid: 'teal' } (hair may fall in front of the part, but no
      // pixel of the part's own colour may enter the layer)
      const [gx0, gy0, gx1, gy1] = Array.isArray(spec) ? spec : spec.box;
      let n = 0, all = 0;
      const where = [];
      for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) {
        const p = y * w + x;
        if (L[hs.layer].px[p * 4 + 3] <= 0) continue;
        all++;
        const r = straight(hs.source, p, 0), g = straight(hs.source, p, 1), b = straight(hs.source, p, 2);
        if (Array.isArray(spec) || (spec.forbid === 'teal' && g > r + 15 && b > r + 15)) { n++; if (where.length < 8) where.push(`${x},${y}`); }
      }
      if (n) throw new Error(`${tag}: ${n} forbidden hair pixels inside the ${name} guard box, at ${where.join(' ')}`);
      if (!Array.isArray(spec)) guardNotes.push(`${name}: ${all} brown strand pixels fall in front of it, 0 teal`);
    }
    report.push(`${tag}: hair layer has 0 forbidden pixels in the guard boxes ${Object.keys(hspec.guards || {}).join(', ')}${guardNotes.length ? ` (${guardNotes.join('; ')})` : ''}`);
    if (hspec.eyebrowBox) {
      const [bx0, by0, bx1, by1] = hspec.eyebrowBox;
      let inBrow = 0, boxN = 0, inBrowDiff = 0;
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) { boxN++; const p = y * w + x; if (L[hs.layer].px[p * 4 + 3] > 0) inBrow++; if (pxDiff(S[hs.source], S[hs.from], p) > PIP_DIFF) inBrowDiff++; }
      report.push(`${tag}: eyebrow box ${hspec.eyebrowBox.join(',')}: ${inBrowDiff} of ${boxN} pixels differ (${((inBrowDiff / boxN) * 100).toFixed(1)}%), ${inBrow} are in the hair layer (the fringe's hair; the brows themselves are the master's)`);
    }
    let unchanged = 0;
    for (let p = 0; p < w * h; p++) if (L[hs.layer].px[p * 4 + 3] > 0 && pxDiff(S[hs.source], S[hs.from], p) <= (hs.halo ? hs.halo.diff : PIP_DIFF)) unchanged++;
    if (unchanged) throw new Error(`${tag}: ${unchanged} hair layer pixels are as the master has them`);
    report.push(`${tag}: hair layer has 0 pixels that ${hs.source} leaves as the master has them (so no brow, eye or mouth pixel the source did not repaint)`);
    const hairCandAll = maskWhere(w, h, (x, y, p) => inRegion(hs.layer)(x, y) && pxDiff(S[hs.source], S[hs.from], p) > PIP_DIFF);
    let dropped = 0;
    for (let p = 0; p < w * h; p++) if (hairCandAll[p] && !hairMask[p]) dropped++;
    report.push(`${tag}: hair rule: inside the hair region ${maskCount(hairCandAll)} pixels differ from the master by more than ${PIP_DIFF}; the strict mask keeps those that are hair-coloured (luma under ${hs.hairLumaMax}, not teal) or lie outside the master's silhouette (${strictKept}), the edge halo adds ${maskCount(hairMask) - strictKept} (within ${hs.halo.reach} px, differing by more than ${hs.halo.diff}, outside the eye and mouth boxes, not teal); ${maskCount(hairCandAll) - strictKept} of the strong differences stay the master's (skin-coloured specks inside the face)`);
    // Stacks against the sources, inside the regions, at full size.
    // The bob source repaints the eyes' lower lids, the temple and the ear piece by 8 to 24 levels against the master;
    // those pixels must stay the master's (the guard boxes), so they differ from the source by design. Each stack is
    // reported over the whole region and outside the guard boxes; the limit applies outside them.
    const guardBoxes = Object.values((cfg.regions[hs.layer] || {}).guards || {}).map((g) => (Array.isArray(g) ? g : g.box));
    const inGuard = (x, y) => guardBoxes.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
    for (const [label, parts, src, regionLayer] of (cfg.next ? [] : cfg.stacks)) {
      const mask = maskWhere(w, h, (x, y) => inRegion(regionLayer)(x, y));
      const open = maskWhere(w, h, (x, y, p) => mask[p] && !(regionLayer === hs.layer && inGuard(x, y)));
      const st = stackShare(stack(parts.map((k) => (k === 'master' ? base : L[k]))), S[src], mask, PIP_STACK_DIFF);
      const so = stackShare(stack(parts.map((k) => (k === 'master' ? base : L[k]))), S[src], open, PIP_STACK_DIFF);
      report.push(`  ${label.padEnd(28)} vs ${src.padEnd(11)} whole region ${st.figure} figure pixels, ${st.over} differ by more than ${PIP_STACK_DIFF} (${st.percent.toFixed(3)}%); outside the guard boxes ${so.figure}, ${so.over} (${so.percent.toFixed(3)}%)`);
      if (so.percent > PIP_F_MAX_SHARE) throw new Error(`${tag}: ${label} differs from ${src} in ${so.percent.toFixed(3)}% of figure pixels outside the guard boxes, over ${PIP_F_MAX_SHARE}%`);
    }
  } else if (!cfg.next) {
    // Stacks against the sources, at full size.
    report.push(`${tag} stacks against the sources (source pixels):`);
    for (const [label, parts, src, srcLabel] of cfg.stacks) {
      const layers = parts.map((k) => (k === 'master' ? base : L[k]));
      report.push(`  ${label.padEnd(23)} vs ${srcLabel.padEnd(14)} ${stackReport(stack(layers), S[src])}`);
    }
  }


  // Per-outfit and per-hat checks and the report numbers: for the next set (art the game does not read yet) and for the game's own
  // set (an outfit whose source is an edit of the bald master, `bald`, the hats and the skin report).
  {
    const guardBoxes = cfg.regions ? Object.values((cfg.regions[hs.layer] || {}).guards || {}).map((g) => (Array.isArray(g) ? g : g.box)) : [];
    const inGuard = (x, y) => guardBoxes.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
    const openMask = maskWhere(w, h, (x, y) => !inGuard(x, y));
    const rowsOf = (layer) => { let a = -1, b = -1, n = 0, n128 = 0; for (let p = 0; p < w * h; p++) { const al = layer.px[p * 4 + 3]; if (al > 0) n++; if (al > 128) n128++; if (al > PIP_VISIBLE) { const y = (p / w) | 0; if (a < 0 || y < a) a = y; if (y > b) b = y; } } return { a, b, n, n128 }; };
    report.push(`${tag}: ${cfg.outfits.length} outfits, ${cfg.hats.length} hats (guard boxes: ${guardBoxes.length ? guardBoxes.length : 'none'})`);
    // Outfits: each one's own region, measured from its source.
    for (const o of cfg.outfits.filter((o) => cfg.next || o.bald)) {
      const raw = differs(o.source, cfg.master, PIP_DIFF);
      const headRaw = maskWhere(w, h, head(raw));
      const headBig = dropSpecks(headRaw, w, h, PIP_SPECK);
      if (maskCount(headBig)) throw new Error(`${tag}: item "${o.item}": ${maskCount(headBig)} outfit pixels (in parts of at least ${PIP_SPECK}) above the head and torso split at y ${PIP_SPLIT}`);
      const own = dropSpecks(maskWhere(w, h, torso(raw)), w, h, PIP_SPECK);
      let first = -1, last = -1;
      for (let p = 0; p < w * h; p++) if (own[p]) { const y = (p / w) | 0; if (first < 0 || y < first) first = y; if (y > last) last = y; }
      const spec = cfg.outfitRegions[o.layer];
      const y1spec = spec && spec.y1;
      if (y1spec && typeof y1spec === 'object') {
        if (Math.abs(last - y1spec.expect) > 1) throw new Error(`${tag}: item "${o.item}": ${o.layer} region.y1: measured lowest differing row ${last}, expected ${y1spec.expect}`);
      }
      const y1 = last + (y1spec && typeof y1spec === 'object' ? y1spec.margin ?? PIP_ZONE_GROW : PIP_ZONE_GROW);
      const rawBelow = maskWhere(w, h, (x, y, p) => y > y1 && raw(x, y, p));
      const bigBelow = dropSpecks(rawBelow, w, h, PIP_SPECK);
      if (maskCount(bigBelow)) throw new Error(`${tag}: item "${o.item}": ${maskCount(bigBelow)} pixels below its region (y ${y1}) differ from ${cfg.master}`);
      report.push(`  outfit ${o.layer.padEnd(10)} differs from ${cfg.master} on rows ${first}..${last} (specks under ${PIP_SPECK} px dropped; region y1 ${y1} = ${last} + ${y1 - last}); above y ${PIP_SPLIT}: ${maskCount(headBig)} px in parts of ${PIP_SPECK}+, ${maskCount(headRaw)} px in all (specks); below y ${y1}: ${maskCount(bigBelow)} px in parts of ${PIP_SPECK}+, ${maskCount(rawBelow)} px in all (specks)`);
    }
    // Stacks against the sources: base + outfit against the outfit's source (the whole figure), hat over the master against the hat's source.
    const stackGate = (label, parts, src, region, gate) => {
      const img = stack(parts);
      const whole = stackShare(img, S[src], region, PIP_STACK_DIFF);
      const open = stackShare(img, S[src], region ? maskWhere(w, h, (x, y, p) => region[p] && openMask[p]) : openMask, PIP_STACK_DIFF);
      report.push(`  ${label.padEnd(30)} vs ${src.padEnd(15)} ${region ? 'in its region' : 'whole figure'}: ${whole.figure} figure pixels, ${whole.over} differ by more than ${PIP_STACK_DIFF} (${whole.percent.toFixed(3)}%); outside the guard boxes ${open.figure}, ${open.over} (${open.percent.toFixed(3)}%)${gate && open.percent > PIP_F_MAX_SHARE ? (gate === 'report' ? '  FAIL (reported, not fatal: a hat made on the male master sits over the female face)' : '  FAIL') : ''}`);
      if (gate === true && open.percent > PIP_F_MAX_SHARE) throw new Error(`${tag}: ${label} differs from ${src} in ${open.percent.toFixed(3)}% of figure pixels outside the guard boxes, over ${PIP_F_MAX_SHARE}%`);
    };
    // The female stacks are gated (PIP_F_MAX_SHARE outside the guard boxes). The male sources carry more of the edits' faint noise
    // (base + vest against pip-vest-bald is 1.40% over 8), as before they are reported, not gated.
    const gated = cfg.body === 'female';
    if (cfg.next) for (const o of cfg.outfits) { stackGate(`${cfg.baseName} + ${o.layer}`, [L.base, L[o.layer]], o.source, null, gated); report.push(`    over 2 / 8 / 24: ${stackReport(stack([L.base, L[o.layer]]), S[o.source])}`); }
    for (const c of hatCuts) {
      const hatRegion = c.mask;
      const fromOther = !!c.hat.from; // a hat made on another body's master: only its own region is comparable
      stackGate(`master + ${c.hat.layer}`, [base, L[c.hat.layer]], c.hat.source, fromOther ? hatRegion : null, gated && fromOther ? 'report' : false);
      if (!fromOther) stackGate(`master + ${c.hat.layer} (hat region)`, [base, L[c.hat.layer]], c.hat.source, hatRegion, false);
      // the hair under this hat
      const hatTop = (() => { for (let p = 0; p < w * h; p++) if (L[c.hat.layer].px[p * 4 + 3] > 20) return (p / w) | 0; return -1; })();
      const hairTotal = maskCount(maskWhere(w, h, (x, y, p) => L[hs.layer].px[p * 4 + 3] > 0));
      let covered = 0, visibleInHat = 0, above = 0;
      for (let p = 0; p < w * h; p++) {
        if (L[hs.layer].px[p * 4 + 3] <= 0) continue;
        if (((p / w) | 0) < hatTop) above++;
        else if (L[c.hat.layer].px[p * 4 + 3] >= 250) covered++;
        else if (c.mask[p]) visibleInHat++;
      }
      if (c.hat.hair === 'hidden') {
        const kept = maskCount(maskWhere(w, h, (x, y, p) => L[c.hat.hairUnder].px[p * 4 + 3] > 0));
        report.push(`  ${c.hat.layer.padEnd(12)} hair hidden: layer ${c.hat.hairUnder} keeps ${kept} of ${hairTotal} hair pixels below the brim (the rest is under the hat); 0 kept pixels above the brim uncovered${c.hat.hairKeepReport ? `; hairKeep: ${c.hat.hairKeepReport}` : ''}`);
      } else {
        report.push(`  ${c.hat.layer.padEnd(12)} hair under: all ${hairTotal} hair pixels stay below the hat layer; ${covered} lie under opaque hat pixels, ${visibleInHat} show through a gap inside the hat's outline, ${above} lie above the hat's top (y ${hatTop}) and ${hairTotal - covered - visibleInHat - above} outside its outline`);
      }
      // ears: hat pixels over the guard boxes (the female ear piece, eyes) and over the master's ear rows
      for (const [name, g] of Object.entries((cfg.regions && cfg.regions[hs.layer] && cfg.regions[hs.layer].guards) || {})) {
        const [gx0, gy0, gx1, gy1] = Array.isArray(g) ? g : g.box;
        let n = 0;
        for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) if (L[c.hat.layer].px[(y * w + x) * 4 + 3] > 128) n++;
        if (n) report.push(`  ${c.hat.layer.padEnd(12)} covers ${n} opaque px of the ${name} box ${gx0},${gy0}..${gx1},${gy1}`);
      }
    }
    // Skin-coloured pixels the outfit layers carry (a later skin-tone recolour must reach them): chromaticity close to the master's skin.
    const skin = (layer, p) => {
      const a = layer.px[p * 4 + 3];
      if (a <= 128) return false;
      const r = (layer.px[p * 4] * 255) / a, g = (layer.px[p * 4 + 1] * 255) / a, b = (layer.px[p * 4 + 2] * 255) / a;
      const sum = r + g + b;
      return sum > 0 && r > g && g > b && 0.2126 * r + 0.7152 * g + 0.0722 * b >= 110 && Math.abs(r / sum - 0.415) < 0.03 && Math.abs(g / sum - 0.325) < 0.025;
    };
    for (const o of cfg.outfits) {
      // the layer carries the source over the union of every outfit's zone; "own" is the zone of this outfit's own differences
      const own = grow(fillHoles(dropSpecks(maskWhere(w, h, torso(differs(o.source, cfg.master, PIP_DIFF))), w, h, PIP_SPECK), w, h), w, h, PIP_ZONE_GROW);
      let neck = 0, hands = 0, ownNeck = 0, ownHands = 0;
      for (let p = 0; p < w * h; p++) if (skin(L[o.layer], p)) { const top = ((p / w) | 0) < 290; if (top) neck++; else hands++; if (own[p]) { if (top) ownNeck++; else ownHands++; } }
      report.push(`  skin-coloured pixels in ${o.layer.padEnd(10)}: ${neck + hands} in the layer (rows under 290, neck and chin: ${neck}; rows 290 and down, hands and arms: ${hands}); inside this outfit's own zone ${ownNeck + ownHands} (neck and chin ${ownNeck}, hands and arms ${ownHands})`);
    }
    if (process.env.PIP_DEBUG_DIR) {
      mkdirSync(process.env.PIP_DEBUG_DIR, { recursive: true });
      for (const [name, layer] of Object.entries(L)) {
        const full = unpremultiply({ w, h, c: 4, px: Float32Array.from(layer.px) });
        const raw = Buffer.alloc(w * h * 4);
        for (let i = 0; i < raw.length; i++) raw[i] = Math.max(0, Math.min(255, Math.round(full.px[i])));
        await sharp(raw, { raw: { width: w, height: h, channels: 4 } }).png().toFile(join(process.env.PIP_DEBUG_DIR, `${cfg.plan.tag}-${cfg.next ? (name === 'base' ? 'next-base' : name === hs.layer ? 'next-hair' : name) : name}.png`));
      }
    }
    // the per-layer numbers
    for (const [name, layer] of Object.entries(L)) {
      const r = rowsOf(layer);
      const top20 = (() => { for (let p = 0; p < w * h; p++) if (layer.px[p * 4 + 3] > 20) return (p / w) | 0; return -1; })();
      cfg.layerStats = cfg.layerStats ?? {};
      cfg.layerStats[name === 'base' ? cfg.baseName : name] = { ...r, top20 };
    }
  }

  // Size against the male Pip (the female master only): height, head width, foot line. Warn, never rescale.
  if (cfg.body !== 'male' && !cfg.next) {
    const maleMaster = manifest.bodies.male.master.replace(/^art-source\//, '');
    const male = await loadPremultiplied(maleMaster);
    const m = figureMeasure(male), f = figureMeasure(master);
    const row = (label, a, b) => {
      const d = Math.abs(a - b);
      report.push(`  ${label.padEnd(28)} male ${String(a).padStart(4)}  female ${String(b).padStart(4)}  diff ${d}${d > PIP_SIZE_WARN ? `  WARNING: more than ${PIP_SIZE_WARN} px` : ''}`);
      if (d > PIP_SIZE_WARN) console.warn(`WARNING ${tag}: ${label} differs by ${d} px from the male master (male ${a}, female ${b}); not rescaled`);
    };
    report.push(`${tag} master against the male ${maleMaster.replace(/^.*\//, '').replace(/\.png$/, '')} (alpha above 128; head rows from the top of the head):`);
    row('height (top to soles)', m.height, f.height);
    row('foot line (last row + 1)', m.soleY, f.soleY);
    row('top of head', m.top, f.top);
    row('cranium width (row +61)', m.cranium, f.cranium);
    row('head width incl. ears (max)', m.headMax, f.headMax);
    row('figure width (x0 to x1)', m.width, f.width);
    report.push(`  bbox male x ${m.x0}..${m.x1} y ${m.top}..${m.soleY - 1}, female x ${f.x0}..${f.x1} y ${f.top}..${f.soleY - 1}; at alpha above 16 female y ${f.top16}..${f.sole16 - 1}`);
  }

  if (cfg.baseName !== 'base') { L[cfg.baseName] = L.base; delete L.base; }
  // The visible extent of the layers' pixels (alpha above PIP_VISIBLE), padded: the union of every source's (variants that
  // cut layers: every layer's). The crop itself is chosen in writePip, once the main set and the next set are both cut.
  const extent = cfg.extentFrom === 'layers' || cfg.next ? Object.values(L) : sources.map((n) => S[n]);
  let x0 = w, x1 = 0, y0 = h, y1 = 0, soleY = 0, bx0 = w, bx1 = 0, hairTop = h;
  for (const im of extent) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = im.px[(y * w + x) * 4 + 3];
    if (a > PIP_VISIBLE) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (a > 128) hairTop = Math.min(hairTop, y); // the top of any look: the hair's tips or the hard hat
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = base.px[(y * w + x) * 4 + 3];
    if (a > 128) { soleY = Math.max(soleY, y + 1); bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x + 1); }
  }
  x0 = Math.max(0, x0 - PIP_PAD); y0 = Math.max(0, y0 - PIP_PAD); x1 = Math.min(w - 1, x1 + PIP_PAD); y1 = Math.min(h - 1, y1 + PIP_PAD);
  // Every opaque pixel of any look, in source pixels: what the dialogue stage needs to keep figures apart.
  let rx0 = w, rx1 = 0;
  for (const im of extent) for (let p = 0; p < w * h; p++) if (im.px[p * 4 + 3] > 128) { rx0 = Math.min(rx0, p % w); rx1 = Math.max(rx1, (p % w) + 1); }
  // `bounds` is the body's pinned window (shop.json, "window": the grid the layer files are resampled on, which adding an
  // item must not move); `extent` is where the layers actually reach.
  const [wx0, wy0, wx1, wy1] = cfg.window;
  return { cfg, L, w, h, tag, base, bounds: { x0: wx0, y0: wy0, x1: wx1, y1: wy1 }, extent: { x0, y0, x1, y1 }, soleY, anchorX: (bx0 + bx1) / 2, hairTop, rx0, rx1 };
}

/**
 * One crop per body for every layer, the game's and the retired items'. The crop keeps the resampling grid the files
 * always had: the main set's own window (cw by ch source pixels, resized to ow by oh file pixels, so rx = cw / ow source
 * pixels per file pixel) is extended by whole file pixels on each side, so every source pixel the old window covered lands
 * in the same file pixel with the same weights, and the layers the game draws come out identical, pixel for pixel, inside
 * the old window. The new file pixels at the edge are cut from the same layers (transparent where the figure has nothing).
 * The window is wide enough for every layer of the next set too. At 1x and at @2x the extensions are whole file pixels of
 * each file, chosen so the two files agree on the figure's width and anchor in units to a few hundredths of a unit
 * (they cannot agree exactly: 124 and 249 file pixels are not a ratio of whole numbers); the layout holds the 1x numbers.
 */
function resizeWindow(im, x0, y0, rx, ry, l, t, OW, OH) {
  const out = img(OW, OH, im.c);
  for (let k = 0; k < OH; k++) {
    const ys = y0 + (k - t) * ry, ye = ys + ry;
    if (Math.floor(ys) < 0 || Math.ceil(ye) > im.h) throw new Error(`the crop reaches past the picture (rows ${ys.toFixed(2)}..${ye.toFixed(2)})`);
    for (let j = 0; j < OW; j++) {
      const xs = x0 + (j - l) * rx, xe = xs + rx;
      if (Math.floor(xs) < 0 || Math.ceil(xe) > im.w) throw new Error(`the crop reaches past the picture (columns ${xs.toFixed(2)}..${xe.toFixed(2)})`);
      const acc = new Float64Array(im.c);
      let wsum = 0;
      for (let yy = Math.floor(ys); yy < Math.ceil(ye); yy++) {
        const wy = Math.min(ye, yy + 1) - Math.max(ys, yy);
        for (let xx = Math.floor(xs); xx < Math.ceil(xe); xx++) {
          const wx = Math.min(xe, xx + 1) - Math.max(xs, xx);
          const wgt = wx * wy, i = (yy * im.w + xx) * im.c;
          for (let c = 0; c < im.c; c++) acc[c] += im.px[i + c] * wgt;
          wsum += wgt;
        }
      }
      const o = (k * OW + j) * im.c;
      for (let c = 0; c < im.c; c++) out.px[o + c] = acc[c] / wsum;
    }
  }
  return out;
}

/** Pads (whole file pixels) for one axis at 1x and @2x: at least the need, as equal as possible in units (size / o file pixels). */
function pickPads(need1, need2, o1, o2, size) {
  const u1 = size / o1, u2 = size / o2;
  let best = null;
  for (let a1 = need1[0]; a1 <= need1[0] + 3; a1++) for (let b1 = need1[1]; b1 <= need1[1] + 3; b1++)
    for (let a2 = need2[0]; a2 <= need2[0] + 6; a2++) for (let b2 = need2[1]; b2 <= need2[1] + 6; b2++) {
      const cost = Math.abs((o1 + a1 + b1) * u1 - (o2 + a2 + b2) * u2) + Math.abs(a1 * u1 - a2 * u2) + 0.001 * (a1 + b1);
      if (!best || cost < best.cost - 1e-12) best = { cost, p1: [a1, b1], p2: [a2, b2], dW: (o1 + a1 + b1) * u1 - (o2 + a2 + b2) * u2, dL: a1 * u1 - a2 * u2 };
    }
  return best;
}

async function writePip(main, next, manifest) {
  const { cfg, w } = main;
  const parts = next ? [main, next] : [main];
  if (next && (next.soleY !== main.soleY || next.anchorX !== main.anchorX)) throw new Error(`${main.tag}: the next set's anchor differs from the main set's`);
  const r2 = (v) => Math.round(v * 100) / 100;
  const { x0, y0, x1, y1 } = main.bounds;
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  // the main set's own crop and layout numbers, exactly as they were before the crop grew
  const old = {
    width: r2(cw / PIP_PX_PER_UNIT), height: r2(ch / PIP_PX_PER_UNIT),
    originX: r2(((main.anchorX - x0) / cw) * 10000) / 10000, originY: r2(((main.soleY - y0) / ch) * 10000) / 10000,
  };
  const ux0 = Math.min(...parts.map((p) => p.extent.x0)), ux1 = Math.max(...parts.map((p) => p.extent.x1));
  const uy0 = Math.min(...parts.map((p) => p.extent.y0)), uy1 = Math.max(...parts.map((p) => p.extent.y1));
  if (ux0 > x0 || ux1 < x1 || uy0 > y0 || uy1 < y1) report.push(`${main.tag}: note: the layers reach less far than the pinned window (${x0}..${x1} by ${y0}..${y1}) in places; the window keeps the grid`);
  const G = {};
  for (const res of [1, 2]) {
    const ow = Math.round((cw * PIP_FILE_PX_PER_UNIT * res) / PIP_PX_PER_UNIT), oh = Math.round((ch * PIP_FILE_PX_PER_UNIT * res) / PIP_PX_PER_UNIT);
    const rx = cw / ow, ry = ch / oh;
    G[res] = { ow, oh, rx, ry, needX: [Math.ceil((x0 - ux0) / rx), Math.ceil((ux1 - x1) / rx)], needY: [Math.ceil((y0 - uy0) / ry), Math.ceil((uy1 - y1) / ry)] };
    G[res].needX = G[res].needX.map((n) => Math.max(0, n));
    G[res].needY = G[res].needY.map((n) => Math.max(0, n));
  }
  const px = pickPads(G[1].needX, G[2].needX, G[1].ow, G[2].ow, old.width);
  const py = pickPads(G[1].needY, G[2].needY, G[1].oh, G[2].oh, old.height);
  G[1].padX = px.p1; G[2].padX = px.p2; G[1].padY = py.p1; G[2].padY = py.p2;
  report.push(`${main.tag}: crop kept on the old resampling grid (${cw} by ${ch} source pixels at ${x0},${y0} for ${G[1].ow} by ${G[1].oh} and ${G[2].ow} by ${G[2].oh} file pixels); window ${ux0}..${ux1} by ${uy0}..${uy1} needs ${G[1].needX} / ${G[1].needY} file pixels more at 1x and ${G[2].needX} / ${G[2].needY} at @2x; pads used (left, right / top, bottom) 1x ${G[1].padX} / ${G[1].padY}, @2x ${G[2].padX} / ${G[2].padY}; 1x and @2x differ by ${px.dW.toFixed(4)} units in width (anchor ${px.dL.toFixed(4)}) and ${py.dW.toFixed(4)} in height (anchor ${py.dL.toFixed(4)})`);

  const outPath = manifest.bodies[cfg.body].out;
  const written = [];
  for (const part of parts) {
    const pc = part.cfg;
    for (const layer of pc.plan.layers) if (!part.L[layer]) throw new Error(`${part.tag}: layer "${layer}" was not cut`);
    for (const res of [1, 2]) {
      const g = G[res], OW = g.ow + g.padX[0] + g.padX[1], OH = g.oh + g.padY[0] + g.padY[1];
      for (const name of pc.plan.layers) {
        const rel = at(`${pc.out}/${name}.webp`, res);
        const ratio = noUpscale(rel, Math.floor(g.rx * OW), Math.floor(g.ry * OH), OW, OH);
        const out = unpremultiply(resizeWindow(part.L[name], x0, y0, g.rx, g.ry, g.padX[0], g.padY[0], OW, OH));
        const bytes = await save(out, rel, { lossless: true, effort: 6, exact: false });
        report.push(`${rel.padEnd(25)} ${OW}x${OH}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  window ${cw}x${ch} at ${x0},${y0} plus ${g.padX} / ${g.padY} file pixels; ${ratio}`);
        if (pc.next && res === 1) {
          const st = pc.layerStats[name];
          report.push(`  ${name.padEnd(12)} figure pixels ${st.n} with alpha above 0, ${st.n128} above 128; first row ${st.a}, last row ${st.b} (alpha above ${PIP_VISIBLE}); topmost row at alpha above 20: ${st.top20}`);
        }
      }
    }
    written.push(...pc.plan.layers.map((layer) => ({ layer, item: pc.plan.itemOf.get(layer), ...(pc.next ? { set: 'next' } : {}), files: layerFiles(outPath, layer) })));
  }
  pipWritten[cfg.body] = { out: outPath, layout: cfg.layoutFile, layers: written };

  if (next) {
    // The next set has no base or hair of its own: it is drawn over the main set's. The hair is cut by the same rule from the
    // same pictures, so the two must be the same pixels; the base differs by the outfits' regions, and the report says where.
    const hairName = cfg.hair.layer;
    let hairDiff = 0;
    for (let p = 0; p < w * main.h; p++) if (pxDiff(main.L[hairName], next.L[hairName], p) !== 0) hairDiff++;
    if (hairDiff) throw new Error(`${main.tag}: the next set's hair differs from the main hair in ${hairDiff} pixels`);
    // The main base is cut out for every outfit the game wears; the next set (the default hat's layers) is drawn over it and the hair.
    report.push(`${main.tag}: next set against the main hair: identical (${hairName}, 0 of ${w * main.h} pixels differ)`);
  }

  // Layout. The 1x numbers; the crop's width, height and anchor in units follow from the old numbers and the pads, so the old pixels
  // keep their size and place (the rounding the old numbers carried is kept on purpose).
  const ux = old.width / G[1].ow, uy = old.height / G[1].oh;
  const width = (G[1].ow + G[1].padX[0] + G[1].padX[1]) * ux, height = (G[1].oh + G[1].padY[0] + G[1].padY[1]) * uy;
  const fix = (v, d) => Number(v.toFixed(d));
  const rxMin = Math.min(...parts.map((p) => p.rx0)), rxMax = Math.max(...parts.map((p) => p.rx1)), hairTop = Math.min(...parts.map((p) => p.hairTop));
  const layout = {
    note: cfg.note,
    pxPerUnit: PIP_PX_PER_UNIT,
    width: fix(width, 6),
    height: fix(height, 6),
    originX: fix((G[1].padX[0] * ux + old.originX * old.width) / width, 8),
    originY: fix((G[1].padY[0] * uy + old.originY * old.height) / height, 8),
    reach: { left: r2((main.anchorX - rxMin) / PIP_PX_PER_UNIT), right: r2((rxMax - main.anchorX) / PIP_PX_PER_UNIT), top: r2((main.soleY - hairTop) / PIP_PX_PER_UNIT) },
  };
  writeFileSync(join(ROOT, cfg.layoutFile), JSON.stringify(layout, null, 2) + '\n');
  report.push(`src/data/${cfg.layoutFile.replace(/^src\/data\//, '').padEnd(14)} ${layout.width} x ${layout.height} units (before ${old.width} x ${old.height}), origin ${layout.originX}, ${layout.originY} (before ${old.originX}, ${old.originY}), reach left ${layout.reach.left} right ${layout.reach.right} top ${layout.reach.top}`);
}

const maskCount = (m) => { let n = 0; for (const v of m) if (v) n++; return n; };

/** Height, foot line, head and figure widths of a master (alpha above 128). */
function figureMeasure(im) {
  const { w, h } = im;
  const a = (x, y) => im.px[(y * w + x) * 4 + 3];
  let top = h, soleY = 0, x0 = w, x1 = 0, top16 = h, sole16 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (a(x, y) > 128) { top = Math.min(top, y); soleY = Math.max(soleY, y + 1); x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    if (a(x, y) > PIP_VISIBLE) { top16 = Math.min(top16, y); sole16 = Math.max(sole16, y + 1); }
  }
  const rowWidth = (y) => { let l = w, r = -1; for (let x = 0; x < w; x++) if (a(x, y) > 128) { l = Math.min(l, x); r = Math.max(r, x); } return r - l + 1; };
  let headMax = 0;
  for (let y = top; y < top + 120; y++) headMax = Math.max(headMax, rowWidth(y)); // the head rows: down to the jaw, above the shoulders
  return { top, soleY, height: soleY - top, x0, x1, width: x1 - x0 + 1, cranium: rowWidth(top + 61), headMax, top16, sole16 };
}

await pip();

// --- Painted front-view cast (dialogue) -------------------------------------------------------------------------
//
// art-source/cast/ holds one 1024 x 1024 transparent PNG per painted cast member, each one complete figure with no
// layers: cast-ruby (Ma Ruby, also drawn for the Stranger), cast-jonas (Old Harmon), cast-teun (Tom, with his
// snare drum), cast-gus (Gil), cast-hush (Sgt. Hush), cast-mute (Officer Baffle, with his baton), cast-ledger
// (Ms. Tally), cast-quill (Mayor Vane) and cast-drone (Victor Sterling). Each becomes cast/<name>.webp and
// cast/<name>@2x.webp, cropped to its visible pixels (alpha above
// PIP_VISIBLE) plus PIP_PAD, at Pip's scale: PIP_PX_PER_UNIT source pixels make one unit and the files hold
// PIP_FILE_PX_PER_UNIT (and twice that) pixels per unit, so every painted figure keeps its height against Pip.
// The anchor is the middle of the feet: the opaque pixels (alpha above 128) in the lowest CAST_FEET_ROWS rows above
// the soles, so a drum or a coat on one side does not pull it sideways. src/data/cast-art.json gets each figure's size,
// origin and reach (left, right and up from the anchor, every opaque pixel: Tom's drum counts in his width).
// Replacing one source and running npm run art again is all a new picture needs.
//
// CAST_HEIGHT_SCALE (default 1) scales one figure against Pip's scale: its files and its units grow by that factor
// (Victor Sterling, meant to be tall and lean, 1.05). The no-upscale check still applies to the scaled output.

const CAST_SOURCES = ['ruby', 'jonas', 'teun', 'gus', 'hush', 'mute', 'ledger', 'quill', 'drone'];
const CAST_HEIGHT_SCALE = { drone: 1.05 };
const CAST_FEET_ROWS = 40;

async function cast() {
  const layout = { note: 'Written by npm run art (tools/process-art.mjs) for the painted front-view cast. Do not edit by hand.', pxPerUnit: PIP_PX_PER_UNIT, figures: {} };
  const r2 = (v) => Math.round(v * 100) / 100;
  for (const name of CAST_SOURCES) {
    const scale = CAST_HEIGHT_SCALE[name] ?? 1;
    const ppu = PIP_PX_PER_UNIT / scale; // source pixels per unit for this figure
    const src = await loadPremultiplied(`cast/cast-${name}.png`);
    const { w, h } = src;
    const alpha = (p) => src.px[p * 4 + 3];
    let x0 = w, x1 = 0, y0 = h, y1 = 0, soleY = 0, rx0 = w, rx1 = 0, top = h;
    for (let p = 0; p < w * h; p++) {
      const x = p % w, y = (p / w) | 0;
      if (alpha(p) > PIP_VISIBLE) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      if (alpha(p) > 128) { soleY = Math.max(soleY, y + 1); rx0 = Math.min(rx0, x); rx1 = Math.max(rx1, x + 1); top = Math.min(top, y); }
    }
    let fx0 = w, fx1 = 0;
    for (let y = soleY - CAST_FEET_ROWS; y < soleY; y++) for (let x = 0; x < w; x++) if (alpha(y * w + x) > 128) { fx0 = Math.min(fx0, x); fx1 = Math.max(fx1, x + 1); }
    const anchorX = (fx0 + fx1) / 2;
    x0 = Math.max(0, x0 - PIP_PAD); y0 = Math.max(0, y0 - PIP_PAD); x1 = Math.min(w - 1, x1 + PIP_PAD); y1 = Math.min(h - 1, y1 + PIP_PAD);
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const cropped = crop(src, x0, y0, cw, ch);
    for (const res of [1, 2]) {
      const ow = Math.round((cw * PIP_FILE_PX_PER_UNIT * res) / ppu), oh = Math.round((ch * PIP_FILE_PX_PER_UNIT * res) / ppu);
      const rel = at(`cast/${name}.webp`, res);
      const ratio = noUpscale(rel, cw, ch, ow, oh);
      const bytes = await save(unpremultiply(resize(cropped, ow, oh)), rel, { lossless: true, effort: 6, exact: false });
      report.push(`${rel.padEnd(25)} ${ow}x${oh}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  crop ${cw}x${ch} at ${x0},${y0}; ${ratio}`);
    }
    layout.figures[name] = {
      width: r2(cw / ppu),
      height: r2(ch / ppu),
      originX: r2(((anchorX - x0) / cw) * 10000) / 10000,
      originY: r2(((soleY - y0) / ch) * 10000) / 10000,
      reach: { left: r2((anchorX - rx0) / ppu), right: r2((rx1 - anchorX) / ppu), top: r2((soleY - top) / ppu) },
      ...(scale === 1 ? {} : { heightScale: scale }),
    };
    const f = layout.figures[name];
    report.push(`  ${name}: ${f.width} x ${f.height} units${scale === 1 ? '' : ` (height scale ${scale})`}, figure ${soleY - top} px high, feet at x ${anchorX} (source), reach left ${f.reach.left} right ${f.reach.right} top ${f.reach.top}`);
  }
  writeFileSync(join(ROOT, 'src', 'data', 'cast-art.json'), JSON.stringify(layout, null, 2) + '\n');
  report.push('src/data/cast-art.json written');
}

await cast();

/**
 * The prologue's two posters (art-source/prologue/poster-male.webp and poster-female.webp, painted, committed as
 * delivered) for public/prologue/. Both are scaled to the same height, 142 pixels: twice their display height in the
 * game (about 71 units, 40 percent of the door's leaf; see src/ui/posters.ts), so a phone at 2 pixels per unit shows
 * them 1 to 1. Every source has far more pixels (834 and 890 high), so nothing is scaled up. The backdrop
 * (rooftop-dusk.webp) is copied unchanged by hand into public/backdrops/.
 */
async function prologue() {
  const H = 142;
  for (const gender of ['male', 'female']) {
    const file = join(SRC, 'prologue', `poster-${gender}.webp`);
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const src = { w: info.width, h: info.height, c: 3, px: Float32Array.from(data) };
    const w = Math.round((src.w * H) / src.h);
    const rel = `../prologue/poster-${gender}.webp`;
    noUpscale(rel, src.w, src.h, w, H);
    const bytes = await save(resize(src, w, H), rel, { quality: 90, effort: 6 });
    report.push(`prologue/poster-${gender}.webp  ${w}x${H}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  from ${src.w}x${src.h}`);
  }
}

await prologue();

console.log(report.join('\n'));
