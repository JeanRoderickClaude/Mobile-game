// Turns the painted source images in art-source/ into the game's art files in public/art/
// (npm run art). Deterministic: the same sources give byte-identical outputs. The sources are only read.
//
//   tiles/road.webp      512 x 512  seamless both ways
//   tiles/sidewalk.webp  256 x 256  seamless both ways
//   tiles/roof-tar.webp  512 x 512  seamless both ways
//   edges/curb.webp      w x 16     one curb stone, joint to joint, repeats left to right (road side at the bottom)
//   props/ac-unit.webp   64 x 64    magenta removed, trimmed
//   props/vent.webp      64 x 64    magenta removed, trimmed
//
// It prints a seam report: the mean luminance step across the tile's wrap edges against the mean step between
// neighbouring pixels inside, measured on a 2x2 tiling of the output. A seamless tile has a ratio near 1.

import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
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

// --- Tiles -----------------------------------------------------------------------------------------------
async function tile(src, rel, size, shift) {
  const im = await load(src);
  const before = seamReport(im);
  const fixed = seamless(im, im.w / 8, shift);
  const out = resize(fixed, size, size);
  const bytes = await save(out, rel, { quality: 90, effort: 6, smartSubsample: true });
  const decoded = await sharp(join(OUT, rel)).raw().toBuffer({ resolveWithObject: true });
  const saved = { w: size, h: size, c: decoded.info.channels, px: Float32Array.from(decoded.data) };
  const after = seamReport(saved);
  const st = stats(saved);
  report.push(`${rel.padEnd(22)} ${size}x${size}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  luminance ${st.mean.toFixed(1)} sd ${st.sd.toFixed(1)}  seam source ${(before.edge / before.inner).toFixed(2)}, 2x2 of the output: wrap ${after.edge.toFixed(2)}, other grid lines ${after.grid.toFixed(2)}, inner ${after.inner.toFixed(2)}`);
}

await tile('road.jpg', 'tiles/road.webp', 512, 520);
await tile('sidewalk.jpg', 'tiles/sidewalk.webp', 256, 512);
await tile('roof.jpg', 'tiles/roof-tar.webp', 512, 520);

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
  report.push(`edges/curb.webp        ${w}x${h}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  band rows ${best[0]}..${best[1] - 1}, stone ${top}..${bottom - 1} (gutter ${gutter}), joints x ${left} and ${right}`);
}

// --- Props on magenta --------------------------------------------------------------------------------------
async function prop(src, rel, size) {
  const im = await load(src);
  const n = im.w * im.h;
  const rgba = img(im.w, im.h, 4);
  // Key: how far a pixel is from pure magenta. "Magentaness" m = min(r, b) - g, 255 for #FF00FF, about 0 for a
  // gray or blue-gray subject. Alpha falls from 1 to 0 as m rises from lo to hi, which gives a soft antialiased edge.
  const lo = 70, hi = 190;
  let minX = im.w, minY = im.h, maxX = -1, maxY = -1;
  for (let p = 0; p < n; p++) {
    const r = im.px[p * 3], g = im.px[p * 3 + 1], b = im.px[p * 3 + 2];
    const m = Math.min(r, b) - g;
    let a = 1 - (m - lo) / (hi - lo);
    a = Math.max(0, Math.min(1, a));
    // Despill: the magenta excess left in a fringe pixel comes off red and blue, down to green plus the subject's
    // own blue lean, so no pink rim remains.
    let rr = r, bb = b;
    if (m > 0) { rr = Math.min(r, g + 6); bb = Math.min(b, g + 22); }
    rgba.px[p * 4] = rr; rgba.px[p * 4 + 1] = g; rgba.px[p * 4 + 2] = bb; rgba.px[p * 4 + 3] = a * 255;
    if (a > 0.04) {
      const x = p % im.w, y = (p / im.w) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  // Trim to the subject, pad to a square with a small margin, then scale down. Colours are premultiplied for the
  // resize so transparent pixels do not bleed their colour into the edge.
  const side = Math.max(maxX - minX + 1, maxY - minY + 1);
  const pad = Math.round(side * 0.04);
  const sq = side + pad * 2;
  const box = img(sq, sq, 4);
  const ox = Math.floor((sq - (maxX - minX + 1)) / 2), oy = Math.floor((sq - (maxY - minY + 1)) / 2);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const s = (y * im.w + x) * 4, d = ((y - minY + oy) * sq + (x - minX + ox)) * 4;
      const a = rgba.px[s + 3] / 255;
      box.px[d] = rgba.px[s] * a; box.px[d + 1] = rgba.px[s + 1] * a; box.px[d + 2] = rgba.px[s + 2] * a; box.px[d + 3] = rgba.px[s + 3];
    }
  }
  const out = resize(box, size, size);
  for (let p = 0; p < size * size; p++) {
    const a = out.px[p * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) out.px[p * 4 + k] = a > 0 ? out.px[p * 4 + k] / a : 0;
  }
  const bytes = await save(out, rel, { lossless: true, effort: 6, exact: false });
  report.push(`${rel.padEnd(22)} ${size}x${size}  ${(bytes / 1024).toFixed(1).padStart(6)} KB  subject ${maxX - minX + 1}x${maxY - minY + 1} at ${minX},${minY} in the source`);
}

await prop('ac-unit.jpg', 'props/ac-unit.webp', 64);
await prop('vent.jpg', 'props/vent.webp', 64);

console.log(report.join('\n'));
