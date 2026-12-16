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
// Scale: PIP_PX_PER_UNIT source pixels make one unit of the front view (feet at y 0), so the figure from the hair's
// top to the soles is about 76 units, as tall as the drawn Pip with his beanie. The 1x files hold PIP_FILE_PX_PER_UNIT
// pixels per unit and the @2x files twice that; neither scales the source up. src/data/pip-art.json gets the crop and
// origin the game needs (the anchor is the middle of the master's soles).

const PIP_SOURCES = ['pip-base', 'pip-vest', 'pip-vest-bald', 'pip-jersey', 'pip-hardhat'];
const PIP_SPLIT = 205;
const PIP_SPLIT_GAP = 10;
const PIP_DIFF = 24;
const PIP_HOLE_DIFF = 12;
const PIP_SPECK = 64;
const PIP_ZONE_GROW = 8;
const PIP_HOLE_GROW = 2;
const PIP_HEAD_GROW = 2;
const PIP_BRIM_TUCK = 2;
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

async function pip() {
  const S = {};
  for (const n of PIP_SOURCES) S[n] = await loadPremultiplied(`pip/${n}.png`);
  const base = S['pip-base'];
  const { w, h } = base;
  for (const n of PIP_SOURCES) if (S[n].w !== w || S[n].h !== h) throw new Error(`pip/${n}.png is ${S[n].w}x${S[n].h}, not ${w}x${h} like pip-base`);
  const differs = (a, b, t) => (x, y, p) => pxDiff(S[a], S[b], p) > t;
  const head = (test) => (x, y, p) => y < PIP_SPLIT && test(x, y, p);
  const torso = (test) => (x, y, p) => y >= PIP_SPLIT && test(x, y, p);

  // The split must lie in rows that no layer changes.
  const pairs = [['pip-vest-bald', 'pip-base'], ['pip-jersey', 'pip-base'], ['pip-vest', 'pip-vest-bald'], ['pip-hardhat', 'pip-base']];
  for (const [a, b] of pairs) {
    const near = dropSpecks(maskWhere(w, h, (x, y, p) => Math.abs(y - PIP_SPLIT) <= PIP_SPLIT_GAP && pxDiff(S[a], S[b], p) > PIP_DIFF), w, h, 8);
    if (near.some((v) => v)) throw new Error(`pip: ${a} differs from ${b} within ${PIP_SPLIT_GAP} rows of the split at y ${PIP_SPLIT}; move PIP_SPLIT`);
  }

  // Outfit region and the base's cut-out.
  const vestD = differs('pip-vest-bald', 'pip-base', PIP_DIFF), jerseyD = differs('pip-jersey', 'pip-base', PIP_DIFF);
  const outfitDiff = dropSpecks(maskWhere(w, h, torso((x, y, p) => vestD(x, y, p) || jerseyD(x, y, p))), w, h, PIP_SPECK);
  const zone = grow(fillHoles(outfitDiff, w, h), w, h, PIP_ZONE_GROW);
  const vestH = differs('pip-vest-bald', 'pip-base', PIP_HOLE_DIFF), jerseyH = differs('pip-jersey', 'pip-base', PIP_HOLE_DIFF);
  const thinner = (n, p) => S[n].px[p * 4 + 3] < base.px[p * 4 + 3] - 2;
  const hole = grow(maskWhere(w, h, (x, y, p) => zone[p] && (vestH(x, y, p) || jerseyH(x, y, p) || thinner('pip-vest-bald', p) || thinner('pip-jersey', p))), w, h, PIP_HOLE_GROW);
  for (let p = 0; p < w * h; p++) hole[p] &= zone[p];
  // The base keeps the region's edge band where it is opaque under both outfits; check that the band never shows
  // the master where an outfit is see-through.
  const baseMask = maskWhere(w, h, (x, y, p) => !hole[p]);

  // Hair, hat and the hair under the hat.
  const hairMask = grow(fillHoles(dropSpecks(maskWhere(w, h, head(differs('pip-vest', 'pip-vest-bald', PIP_DIFF))), w, h, PIP_SPECK), w, h), w, h, PIP_HEAD_GROW);
  const hatMask = grow(fillHoles(dropSpecks(maskWhere(w, h, head(differs('pip-hardhat', 'pip-base', PIP_DIFF))), w, h, PIP_SPECK), w, h), w, h, PIP_HEAD_GROW);
  const brim = new Int32Array(w).fill(-1);
  for (let y = 0; y < PIP_SPLIT; y++) for (let x = 0; x < w; x++) if (hatMask[y * w + x] && S['pip-hardhat'].px[(y * w + x) * 4 + 3] >= 250) brim[x] = Math.max(brim[x], y);
  const hairHatMask = maskWhere(w, h, (x, y, p) => hairMask[p] && brim[x] >= 0 && y > brim[x] - PIP_BRIM_TUCK);

  const L = {
    base: layerOf(base, baseMask),
    vest: layerOf(S['pip-vest-bald'], zone),
    jersey: layerOf(S['pip-jersey'], zone),
    hair: layerOf(S['pip-vest'], hairMask),
    'hair-hat': layerOf(S['pip-vest'], hairHatMask),
    hardhat: layerOf(S['pip-hardhat'], hatMask),
  };

  // Hair under the hat never shows above the hat: every kept hair pixel lies under an opaque hat pixel or below the brim.
  let hairAbove = 0;
  for (let p = 0; p < w * h; p++) if (hairHatMask[p] && (p / w | 0) <= brim[p % w] && S['pip-hardhat'].px[p * 4 + 3] < 250) hairAbove++;
  if (hairAbove) throw new Error(`pip: ${hairAbove} hair pixels under the hard hat are not covered by the brim`);
  // No master pixel shows through an outfit: wherever the base layer is left inside the outfit region, both outfit
  // layers are at least as opaque as the base there and match it.
  let peek = 0;
  for (let p = 0; p < w * h; p++) {
    if (!zone[p] || !baseMask[p] || base.px[p * 4 + 3] === 0) continue;
    for (const o of [L.vest, L.jersey]) if (o.px[p * 4 + 3] < base.px[p * 4 + 3] - 2 || pxDiff(o, base, p) > PIP_HOLE_DIFF) peek++;
  }
  if (peek) throw new Error(`pip: ${peek} master pixels inside the outfit region would show through an outfit`);

  // Stacks against the sources, at full size.
  report.push('pip stacks against the sources (source pixels):');
  report.push(`  base + vest + hair      vs pip-vest       ${stackReport(stack([L.base, L.vest, L.hair]), S['pip-vest'])}`);
  report.push(`  base + vest             vs pip-vest-bald  ${stackReport(stack([L.base, L.vest]), S['pip-vest-bald'])}`);
  report.push(`  base + jersey + hair    vs pip-jersey     ${stackReport(stack([L.base, L.jersey, L.hair]), S['pip-jersey'])}`);
  report.push(`  master + hardhat        vs pip-hardhat    ${stackReport(stack([base, L.hardhat]), S['pip-hardhat'])}`);

  // One crop for every layer: the union of every source's visible pixels (alpha above PIP_VISIBLE), padded.
  let x0 = w, x1 = 0, y0 = h, y1 = 0, soleY = 0, bx0 = w, bx1 = 0, hairTop = h;
  for (const n of PIP_SOURCES) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = S[n].px[(y * w + x) * 4 + 3];
    if (a > PIP_VISIBLE) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (a > 128 && n === 'pip-base') { soleY = Math.max(soleY, y + 1); bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x + 1); }
    if (a > 128) hairTop = Math.min(hairTop, y); // the top of any look: the hair's tips or the hard hat
  }
  x0 = Math.max(0, x0 - PIP_PAD); y0 = Math.max(0, y0 - PIP_PAD); x1 = Math.min(w - 1, x1 + PIP_PAD); y1 = Math.min(h - 1, y1 + PIP_PAD);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const anchorX = (bx0 + bx1) / 2;
  for (const res of [1, 2]) {
    const ow = Math.round((cw * PIP_FILE_PX_PER_UNIT * res) / PIP_PX_PER_UNIT), oh = Math.round((ch * PIP_FILE_PX_PER_UNIT * res) / PIP_PX_PER_UNIT);
    for (const [name, layer] of Object.entries(L)) {
      const rel = at(`pip/${name}.webp`, res);
      const ratio = noUpscale(rel, cw, ch, ow, oh);
      const out = unpremultiply(resize(crop(layer, x0, y0, cw, ch), ow, oh));
      const bytes = await save(out, rel, { lossless: true, effort: 6, exact: false });
      report.push(`${rel.padEnd(25)} ${ow}x${oh}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  crop ${cw}x${ch} at ${x0},${y0}; ${ratio}`);
    }
  }
  // Every opaque pixel of any look, in units from the anchor: what the dialogue stage needs to keep figures apart.
  let rx0 = w, rx1 = 0;
  for (const n of PIP_SOURCES) for (let p = 0; p < w * h; p++) if (S[n].px[p * 4 + 3] > 128) { rx0 = Math.min(rx0, p % w); rx1 = Math.max(rx1, (p % w) + 1); }
  const r2 = (v) => Math.round(v * 100) / 100;
  const layout = {
    note: 'Written by npm run art (tools/process-art.mjs) for the painted front-view Pip. Do not edit by hand.',
    pxPerUnit: PIP_PX_PER_UNIT,
    width: r2(cw / PIP_PX_PER_UNIT),
    height: r2(ch / PIP_PX_PER_UNIT),
    originX: r2((anchorX - x0) / cw * 10000) / 10000,
    originY: r2((soleY - y0) / ch * 10000) / 10000,
    reach: { left: r2((anchorX - rx0) / PIP_PX_PER_UNIT), right: r2((rx1 - anchorX) / PIP_PX_PER_UNIT), top: r2((soleY - hairTop) / PIP_PX_PER_UNIT) },
  };
  writeFileSync(join(ROOT, 'src', 'data', 'pip-art.json'), JSON.stringify(layout, null, 2) + '\n');
  report.push(`src/data/pip-art.json     ${layout.width} x ${layout.height} units, origin ${layout.originX}, ${layout.originY}, reach left ${layout.reach.left} right ${layout.reach.right} top ${layout.reach.top}`);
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

console.log(report.join('\n'));
