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
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
 * The stalls and kiosks: level 2's seven buildings with style "stall" (four fish stalls, two crates on the pier and
 * the 60 by 60 in the square) and level 8's two kiosks, named here by position. The tool reads their sizes from the level files, so the file always covers the
 * largest; it stops if one is no longer there.
 */
const STALLS = [
  ['level-02', 170, 1720], ['level-02', 330, 1640], ['level-02', 140, 1460], ['level-02', 320, 1420],
  ['level-02', 120, 2660], ['level-02', 380, 2690], ['level-02', 240, 820],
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

console.log(report.join('\n'));
