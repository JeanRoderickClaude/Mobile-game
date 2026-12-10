// Renders a clean top-down layout guide per level from its JSON, to hand to an image tool as a reference
// for painted art (see docs/art-brief.md). Draws walls (buildings), cars, water, city hall, walkable ground
// split into streets and open squares, a curb band along every building edge that faces open ground, lamps
// with their pool radius, neon tubes, security cameras with their sweep, barricade gaps, checkpoints, colour
// zones, the start and the finish, with a coordinate grid in level units (20 fine, 100 labelled).
//
// Usage:
//   node tools/export-layout-guide.mjs src/levels/level-02.json [more levels...] [--out docs/layout-guides] [--paths]
//
// Output per level, in --out (default docs/layout-guides/):
//   level-NN.png               the whole level at 1 px per unit, with a legend on the right
//   level-NN_yAAAA-BBBB.png    one screen (540 by 960 units) at 2 px per unit, top to bottom; the last one ends at the level's foot
// --paths adds officer patrol lines and crowd paths (faint), for checking where cones and crowds go.
//
// Entries with "if" (story-dependent) are drawn dashed and labelled with their condition.
// Nothing here reads or changes the game; it only reads level JSON.

import { mkdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createRequire } from 'node:module';

const root = resolve(import.meta.dirname, '..');
const { chromium } = createRequire(resolve(root, 'package.json'))('playwright');

const argv = process.argv.slice(2);
const files = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--out');
const outDir = resolve(root, argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'docs/layout-guides');
const showPaths = argv.includes('--paths');
if (!files.length) {
  console.log('Pass level files, for example: node tools/export-layout-guide.mjs src/levels/level-02.json');
  process.exit(1);
}

const SCREEN_H = 960;
const MARGIN_L = 46; // room for y labels
const MARGIN_T = 26; // room for x labels
const LEGEND_W = 230;

const C = {
  ground: '#dcd8cf', // street (walkable, narrow)
  square: '#e9e4d6', // open square (walkable, wide both ways)
  curb: '#bdb6a6', // sidewalk / curb band along building edges
  building: '#3b4150',
  buildingEdge: '#1c2029',
  car: '#5d7fa8',
  van: '#e8edf3',
  water: '#4f86b0',
  cityhall: '#c9b68e',
  gridFine: 'rgba(0,0,0,0.07)',
  gridMain: 'rgba(0,0,0,0.22)',
  lamp: '#f2b705',
  camera: '#d0249a',
  finish: '#2e9e4f',
  start: '#2e9e4f',
  warmZone: '#ff8a1e',
  grayZone: '#3f73c9',
  bar: '#d43b3b',
  checkpoint: '#7a3fc9',
  path: 'rgba(30,30,30,0.35)',
  label: '#111',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cond = (e) => (e.if ? ' if ' + Object.entries(e.if).map(([k, v]) => `${k}=${v}`).join(',') : '');
const dash = (e) => (e.if ? ' stroke-dasharray="6 4"' : '');

/** Walkable cells (10-unit grid) classified as street or open square by the free run across and along. */
function groundCells(level) {
  const S = 10;
  const cols = Math.ceil(level.width / S);
  const rows = Math.ceil(level.height / S);
  const solid = new Uint8Array(cols * rows);
  for (const o of level.obstacles) {
    for (let r = Math.max(0, Math.floor(o.y / S)); r < Math.min(rows, Math.ceil((o.y + o.height) / S)); r++) {
      for (let c = Math.max(0, Math.floor(o.x / S)); c < Math.min(cols, Math.ceil((o.x + o.width) / S)); c++) solid[r * cols + c] = 1;
    }
  }
  const across = new Uint16Array(cols * rows);
  const along = new Uint16Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      if (solid[r * cols + c]) { c++; continue; }
      let e = c;
      while (e < cols && !solid[r * cols + e]) e++;
      for (let k = c; k < e; k++) across[r * cols + k] = (e - c) * S;
      c = e;
    }
  }
  for (let c = 0; c < cols; c++) {
    let r = 0;
    while (r < rows) {
      if (solid[r * cols + c]) { r++; continue; }
      let e = r;
      while (e < rows && !solid[e * cols + c]) e++;
      for (let k = r; k < e; k++) along[k * cols + c] = (e - r) * S;
      r = e;
    }
  }
  // A square: at least 300 wide, or over 200 wide and open for 300 along, so the strips beside a kiosk stay square
  // (streets in these levels are 70 to 160 wide; level 8's harbor street, 280 wide, counts as a square).
  const rects = [];
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      const i = r * cols + c;
      if (solid[i] || !(across[i] >= 300 || (across[i] > 200 && along[i] >= 300))) { c++; continue; }
      let e = c;
      while (e < cols && !solid[r * cols + e] && (across[r * cols + e] >= 300 || (across[r * cols + e] > 200 && along[r * cols + e] >= 300))) e++;
      rects.push({ x: c * S, y: r * S, w: (e - c) * S, h: S });
      c = e;
    }
  }
  return rects;
}

/** Building edges that face open ground, as curb bands 24 units deep on the ground side. */
function curbs(level) {
  const D = 24;
  const solids = level.obstacles.filter((o) => o.type === 'building');
  const inside = (x, y) => x < 0 || x > level.width || y < 0 || y > level.height || level.obstacles.some((o) => x > o.x && x < o.x + o.width && y > o.y && y < o.y + o.height);
  const out = [];
  for (const o of solids) {
    if (o.style === 'water') continue;
    // Walk each edge in 10-unit steps and keep the stretches whose outside point is open ground.
    const sides = [
      { n: Math.ceil(o.width / 10), p: (k) => [o.x + k * 10 + 5, o.y - 2], r: (a, b) => ({ x: o.x + a * 10, y: o.y - D, w: (b - a) * 10, h: D }) },
      { n: Math.ceil(o.width / 10), p: (k) => [o.x + k * 10 + 5, o.y + o.height + 2], r: (a, b) => ({ x: o.x + a * 10, y: o.y + o.height, w: (b - a) * 10, h: D }) },
      { n: Math.ceil(o.height / 10), p: (k) => [o.x - 2, o.y + k * 10 + 5], r: (a, b) => ({ x: o.x - D, y: o.y + a * 10, w: D, h: (b - a) * 10 }) },
      { n: Math.ceil(o.height / 10), p: (k) => [o.x + o.width + 2, o.y + k * 10 + 5], r: (a, b) => ({ x: o.x + o.width, y: o.y + a * 10, w: D, h: (b - a) * 10 }) },
    ];
    for (const s of sides) {
      let a = -1;
      for (let k = 0; k <= s.n; k++) {
        const open = k < s.n && !inside(...s.p(k));
        if (open && a < 0) a = k;
        if (!open && a >= 0) { out.push(s.r(a, Math.min(k, s.n))); a = -1; }
      }
    }
  }
  return out;
}

function svgFor(level, view, scale, legend) {
  const { x: vx, y: vy, w: vw, h: vh } = view;
  const W = MARGIN_L + vw + (legend ? LEGEND_W : 0);
  const H = MARGIN_T + vh;
  const p = [];
  const fs = 11; // label size in level units
  p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W * scale}" height="${H * scale}" viewBox="0 0 ${W} ${H}" font-family="Arial, sans-serif">`);
  p.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  p.push(`<defs>
    <pattern id="roof" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="12" height="12" fill="${C.building}"/><line x1="0" y1="0" x2="0" y2="12" stroke="#4b5263" stroke-width="3"/></pattern>
    <pattern id="fin" width="18" height="18" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="${C.finish}" opacity="0.55"/><rect x="9" y="9" width="9" height="9" fill="${C.finish}" opacity="0.55"/></pattern>
    <pattern id="bar" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="10" fill="${C.bar}"/></pattern>
    <clipPath id="lv"><rect x="${vx}" y="${vy}" width="${vw}" height="${vh}"/></clipPath>
  </defs>`);
  // Axis labels.
  for (let x = Math.ceil(vx / 100) * 100; x <= vx + vw; x += 100) p.push(`<text x="${MARGIN_L + x - vx}" y="${MARGIN_T - 8}" font-size="${fs}" text-anchor="middle" fill="${C.label}">${x}</text>`);
  for (let y = Math.ceil(vy / 100) * 100; y <= vy + vh; y += 100) p.push(`<text x="${MARGIN_L - 5}" y="${MARGIN_T + y - vy + 4}" font-size="${fs}" text-anchor="end" fill="${C.label}">${y}</text>`);
  // The level, in its own coordinates.
  p.push(`<g transform="translate(${MARGIN_L - vx} ${MARGIN_T - vy})" clip-path="url(#lv)">`);
  p.push(`<rect x="0" y="0" width="${level.width}" height="${level.height}" fill="${C.ground}"/>`);
  for (const r of groundCells(level)) p.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h + 0.5}" fill="${C.square}"/>`);
  for (const r of curbs(level)) p.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${C.curb}"/>`);
  // Grid.
  for (let x = 0; x <= level.width; x += 20) p.push(`<line x1="${x}" y1="0" x2="${x}" y2="${level.height}" stroke="${x % 100 ? C.gridFine : C.gridMain}" stroke-width="${x % 100 ? 0.6 : 1}"/>`);
  for (let y = 0; y <= level.height; y += 20) p.push(`<line x1="0" y1="${y}" x2="${level.width}" y2="${y}" stroke="${y % 100 ? C.gridFine : C.gridMain}" stroke-width="${y % 100 ? 0.6 : 1}"/>`);
  // Finish and start.
  const f = level.finish;
  p.push(`<rect x="${f.x}" y="${f.y}" width="${f.width}" height="${f.height}" fill="url(#fin)" stroke="${C.finish}" stroke-width="3"/>`);
  p.push(`<text x="${f.x + f.width / 2}" y="${f.y + f.height / 2 + 5}" font-size="14" font-weight="bold" text-anchor="middle" fill="#0c3d1c">${esc(level.finishLabel ?? 'FINISH')}</text>`);
  // Obstacles.
  level.obstacles.forEach((o, i) => {
    const d = dash(o);
    if (o.style === 'water') {
      p.push(`<rect x="${o.x}" y="${o.y}" width="${o.width}" height="${o.height}" fill="${C.water}"${d}/>`);
      p.push(`<text x="${o.x + o.width / 2}" y="${o.y + 40}" font-size="${fs}" text-anchor="middle" fill="#fff">WATER</text>`);
    } else if (o.style === 'cityhall') {
      p.push(`<rect x="${o.x}" y="${o.y}" width="${o.width}" height="${o.height}" fill="${C.cityhall}" stroke="${C.buildingEdge}" stroke-width="2"${d}/>`);
      p.push(`<text x="${o.x + o.width / 2}" y="${o.y + o.height / 2}" font-size="16" font-weight="bold" text-anchor="middle" fill="#3a2f1c">CITY HALL (painted facade)</text>`);
    } else if (o.type === 'building') {
      p.push(`<rect x="${o.x}" y="${o.y}" width="${o.width}" height="${o.height}" fill="url(#roof)" stroke="${C.buildingEdge}" stroke-width="2"${d}/>`);
      if (o.width >= 34 && o.height >= 30) {
        const vertical = o.height > o.width * 1.6;
        const tx = o.x + o.width / 2, ty = o.y + o.height / 2;
        p.push(`<text x="${tx}" y="${ty}" font-size="${fs}" font-weight="bold" text-anchor="middle" fill="#fff"${vertical ? ` transform="rotate(-90 ${tx} ${ty})"` : ''}>B${i} ${o.width}x${o.height}${esc(cond(o))}</text>`);
      }
    } else {
      const van = o.style === 'squad-van';
      p.push(`<rect x="${o.x}" y="${o.y}" width="${o.width}" height="${o.height}" rx="7" fill="${van ? C.van : C.car}" stroke="${C.buildingEdge}" stroke-width="1.5"${d}/>`);
      p.push(`<text x="${o.x + o.width / 2}" y="${o.y + o.height / 2 + 4}" font-size="9" text-anchor="middle" fill="${van ? '#223' : '#fff'}">${van ? 'VAN' : 'CAR'}</text>`);
    }
  });
  // Colour zones (the noir look): warm (coloured) and gray zones won by music. Gray ground elsewhere is not outlined.
  for (const z of level.noir?.zones ?? []) {
    const warm = z.start === 'color';
    if (!warm && z.musicMs === undefined) continue;
    const col = warm ? C.warmZone : C.grayZone;
    p.push(`<rect x="${z.x + 2}" y="${z.y + 2}" width="${z.width - 4}" height="${z.height - 4}" fill="${col}" fill-opacity="${warm ? 0.1 : 0.04}" stroke="${col}" stroke-width="2.5" stroke-dasharray="10 6"/>`);
    const lx = z.x + z.width / 2, ly = z.y + z.height - 14;
    p.push(`<rect x="${lx - 120}" y="${ly - 13}" width="240" height="18" rx="9" fill="#fff" fill-opacity="0.9" stroke="${col}"/>`);
    p.push(`<text x="${lx}" y="${ly}" font-size="${fs}" font-weight="bold" text-anchor="middle" fill="${col}">${warm ? 'WARM ZONE (starts coloured)' : `GRAY ZONE, won by ${z.musicMs / 1000} s of music`}</text>`);
  }
  // Barricade gaps.
  for (const b of level.barricades ?? []) {
    p.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="url(#bar)" stroke="${C.bar}" stroke-width="2"${dash(b)}/>`);
    p.push(`<text x="${b.x + b.width / 2}" y="${b.y - 4}" font-size="${fs}" font-weight="bold" text-anchor="middle" fill="${C.bar}">${b.kind === 'heavy' ? 'HEAVY BAR' : 'TIMED BAR'} from ${b.from}${esc(cond(b))}</text>`);
  }
  // Checkpoints.
  for (const [i, c] of (level.checkpoints ?? []).entries()) {
    p.push(`<line x1="0" y1="${c.lineY}" x2="${level.width}" y2="${c.lineY}" stroke="${C.checkpoint}" stroke-width="2.5" stroke-dasharray="14 6"/>`);
    p.push(`<text x="6" y="${c.lineY - 5}" font-size="${fs}" font-weight="bold" fill="${C.checkpoint}">CHECKPOINT ${i + 1} (y ${c.lineY})</text>`);
  }
  // Optional paths.
  if (showPaths) {
    for (const o of level.officers) p.push(`<polyline points="${o.patrol.map((q) => `${q.x},${q.y}`).join(' ')}${o.mode === 'loop' ? ` ${o.patrol[0].x},${o.patrol[0].y}` : ''}" fill="none" stroke="#1b3a8a" stroke-width="2" stroke-dasharray="3 4" opacity="0.6"/>`);
    for (const c of level.crowds ?? []) if (c.type === 'marching') p.push(`<polyline points="${c.path.map((q) => `${q.x},${q.y}`).join(' ')}" fill="none" stroke="${C.path}" stroke-width="5" stroke-dasharray="2 8" stroke-linecap="round"/>`);
  }
  // Lamps: post, pool radius and its three light rings (0.68, 0.85, 1 of the radius, as the grade draws them).
  for (const l of level.night?.lights ?? []) {
    for (const k of [1, 0.85, 0.68]) p.push(`<circle cx="${l.x}" cy="${l.y}" r="${l.radius * k}" fill="${C.lamp}" fill-opacity="0.07" stroke="${C.lamp}" stroke-width="1.2"/>`);
    p.push(`<circle cx="${l.x}" cy="${l.y}" r="6" fill="#2b2d33"/><circle cx="${l.x}" cy="${l.y}" r="3.5" fill="#fff1b8"/>`);
    p.push(`<text x="${l.x + 8}" y="${l.y - 8}" font-size="9" fill="#7a5a00">L ${l.x},${l.y} r${l.radius}</text>`);
  }
  // Neon tubes.
  for (const n of level.neon ?? []) p.push(`<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" fill="${n.color}" stroke="#000" stroke-width="0.8"/>`);
  // Cameras: lens, sweep wedge and range.
  for (const cam of level.cameras ?? []) {
    const range = cam.range ?? 230;
    const half = (cam.angle ?? 44) / 2;
    const a0 = ((cam.from - half) * Math.PI) / 180;
    const a1 = ((cam.to + half) * Math.PI) / 180;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const x0 = cam.x + Math.cos(a0) * range, y0 = cam.y + Math.sin(a0) * range;
    const x1 = cam.x + Math.cos(a1) * range, y1 = cam.y + Math.sin(a1) * range;
    p.push(`<path d="M ${cam.x} ${cam.y} L ${x0} ${y0} A ${range} ${range} 0 ${large} 1 ${x1} ${y1} Z" fill="${C.camera}" fill-opacity="0.07" stroke="${C.camera}" stroke-width="1.2" stroke-dasharray="5 4"${dash(cam)}/>`);
    p.push(`<rect x="${cam.x - 6}" y="${cam.y - 6}" width="12" height="12" fill="${C.camera}"/>`);
    p.push(`<text x="${cam.x + 8}" y="${cam.y + 16}" font-size="9" fill="${C.camera}">CAM ${cam.x},${cam.y}</text>`);
  }
  // Start.
  p.push(`<circle cx="${level.start.x}" cy="${level.start.y}" r="16" fill="none" stroke="${C.start}" stroke-width="3"/>`);
  p.push(`<text x="${level.start.x}" y="${level.start.y + 32}" font-size="12" font-weight="bold" text-anchor="middle" fill="${C.start}">START</text>`);
  p.push('</g>');
  // Frame.
  p.push(`<rect x="${MARGIN_L}" y="${MARGIN_T}" width="${vw}" height="${vh}" fill="none" stroke="#000" stroke-width="1.5"/>`);
  if (legend) p.push(legendSvg(level, MARGIN_L + vw + 14, MARGIN_T + 6));
  p.push('</svg>');
  return p.join('\n');
}

function legendSvg(level, x, y) {
  const rows = [
    ['rect', C.ground, 'street (walkable)'],
    ['rect', C.square, 'open square (walkable, wide)'],
    ['rect', C.curb, 'curb / sidewalk band, 24 deep'],
    ['roof', '', 'building: wall + rooftop (blocks)'],
    ['rect', C.car, 'car (blocks)'],
    ['rect', C.water, 'harbor water (blocks)'],
    ['bar', '', 'moving barricade gap'],
    ['line', C.checkpoint, 'checkpoint line'],
    ['ring', C.lamp, 'lamp, pool and light rings'],
    ['rect', C.camera, 'security camera, sweep'],
    ['dash', C.warmZone, 'warm (coloured) zone'],
    ['dash', C.grayZone, 'gray zone won by music'],
    ['fin', '', 'finish'],
  ];
  const p = [`<g transform="translate(${x} ${y})" font-size="11">`];
  p.push(`<text x="0" y="0" font-size="15" font-weight="bold">${esc(level.name)}</text>`);
  p.push(`<text x="0" y="16" font-size="11">${esc(level.id)}, ${level.width} x ${level.height} units</text>`);
  p.push(`<text x="0" y="30" font-size="11">grid 20, labels every 100</text>`);
  rows.forEach(([kind, col, text], i) => {
    const ry = 50 + i * 22;
    if (kind === 'rect') p.push(`<rect x="0" y="${ry - 11}" width="22" height="14" fill="${col}" stroke="#555" stroke-width="0.6"/>`);
    if (kind === 'roof') p.push(`<rect x="0" y="${ry - 11}" width="22" height="14" fill="url(#roof)" stroke="${C.buildingEdge}"/>`);
    if (kind === 'bar') p.push(`<rect x="0" y="${ry - 11}" width="22" height="14" fill="url(#bar)" stroke="${C.bar}"/>`);
    if (kind === 'fin') p.push(`<rect x="0" y="${ry - 11}" width="22" height="14" fill="url(#fin)" stroke="${C.finish}"/>`);
    if (kind === 'line') p.push(`<line x1="0" y1="${ry - 4}" x2="22" y2="${ry - 4}" stroke="${col}" stroke-width="2.5" stroke-dasharray="6 3"/>`);
    if (kind === 'ring') p.push(`<circle cx="11" cy="${ry - 4}" r="7" fill="none" stroke="${col}" stroke-width="1.5"/><circle cx="11" cy="${ry - 4}" r="3" fill="#2b2d33"/>`);
    if (kind === 'dash') p.push(`<rect x="0" y="${ry - 11}" width="22" height="14" fill="none" stroke="${col}" stroke-width="2" stroke-dasharray="5 3"/>`);
    p.push(`<text x="30" y="${ry}">${esc(text)}</text>`);
  });
  const lamps = level.night?.lights?.length ?? 0;
  const notes = [
    `${level.obstacles.length} obstacles, ${lamps} lamps${lamps ? '' : ' (day level)'},`,
    `${level.neon?.length ?? 0} neon tubes, ${level.cameras?.length ?? 0} cameras,`,
    `${level.barricades?.length ?? 0} barricade gaps.`,
    'Dashed outlines: placed only with a story flag.',
  ];
  notes.forEach((t, i) => p.push(`<text x="0" y="${50 + rows.length * 22 + 14 + i * 15}" font-size="10" fill="#333">${esc(t)}</text>`));
  p.push('</g>');
  return p.join('\n');
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const render = async (svg, w, h, file) => {
    await page.setViewportSize({ width: Math.ceil(w), height: Math.ceil(h) });
    await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
    await page.screenshot({ path: file, clip: { x: 0, y: 0, width: Math.ceil(w), height: Math.ceil(h) } });
  };
  for (const f of files) {
    const level = JSON.parse(readFileSync(resolve(root, f), 'utf8'));
    const name = basename(f, '.json');
    const whole = { x: 0, y: 0, w: level.width, h: level.height };
    await render(svgFor(level, whole, 1, true), MARGIN_L + level.width + LEGEND_W, MARGIN_T + level.height, resolve(outDir, `${name}.png`));
    const written = [`${name}.png`];
    const tops = [];
    for (let y = 0; y < level.height; y += SCREEN_H) tops.push(Math.min(y, level.height - SCREEN_H));
    for (const top of tops) {
      const file = `${name}_y${String(top).padStart(4, '0')}-${String(top + SCREEN_H).padStart(4, '0')}.png`;
      await render(svgFor(level, { x: 0, y: top, w: level.width, h: SCREEN_H }, 2, false), (MARGIN_L + level.width) * 2, (MARGIN_T + SCREEN_H) * 2, resolve(outDir, file));
      written.push(file);
    }
    console.log(`${f}: ${written.join(', ')}`);
  }
} finally {
  await browser.close();
}
