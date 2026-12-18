// Spreads every dialogue scene's cast across the stage (node tools/stage-layout.mjs [--write]).
//
// For each scene in src/story/dialogue/ it finds who can stand on stage together under every combination of the
// story flags (stagePairs in src/story/stageFit.ts, the rule DialogueScene's fitScale uses), with each character's
// reach as the game measures it: a painted picture's (src/data/pip-art.json, src/data/cast-art.json; Tom's drum
// counts), else the drawn look's (FRONT_REACH, whose shop-item entries come from src/data/shop.json). Pip is measured
// in the default look. Each Pip body's reach is read from its layout file named in src/data/shop.json ("bodies":
// src/data/pip-art.json for him, src/data/pip-f-art.json for her). `--pip max` (the default) spreads the cast with
// the larger of the two reaches in each direction, so one set of x positions fits both Pips; `--pip male` and
// `--pip female` use that one body's reach. Whatever positions are written, the tool also reports each Pip against the
// positions as they stand in the scene files (the "male" and "female" columns: the size the game picks for him and
// for her, the narrowest gap between two characters who stand together and the narrowest margin to a screen side, in
// pixels at that size).
//
// Then it picks the scene's size: the largest of STAGE_SIZES (stageFit.ts, times the old 2.7) at which the cast fits with the stage's
// rules (no two characters who can stand together closer than NEIGHBOUR_GAP even with the speaker's step forward, none
// past a screen side, no head at the Skip button), and spreads the cast at that size so that every gap between two
// characters who stand together, and between a character and the screen's side, is as wide as it can be: in a scene
// where everyone stands together the gaps come out equal. The left to right order stays as written, and a character
// who walks on or off stays on the side of the screen he walks from. "fits" is the largest size the scene would take.
//
// It prints the size per scene, painted and with ?art=old (the drawn cast at the same positions, as fitScale gives
// it), and with --write puts the new x positions into the scene files. Run it after changing a cast picture, a
// scene's cast or its enter and exit lines.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const write = process.argv.includes('--write');
const pipArg = process.argv.includes('--pip') ? process.argv[process.argv.indexOf('--pip') + 1] : 'max';
if (!['max', 'male', 'female'].includes(pipArg)) throw new Error('--pip takes max, male or female');
const FLAGS = ['vanTagged', 'helpedRuby', 'gaveNames'];

const server = await createServer({ root, logLevel: 'error', server: { port: 5198, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let data;
try {
  const page = await browser.newPage();
  await page.goto(url);
  data = await page.evaluate(async ([FLAGS, pipArg]) => {
    const base = '/Mobile-game/src/';
    const story = await import(base + 'story/story.ts');
    const fit = await import(base + 'story/stageFit.ts');
    const cos = await import(base + 'entities/cosmetics.ts');
    const cast = await import(base + 'entities/paintedCast.ts');
    // Each body's reach, from the layout file the manifest names for it.
    const shop = (await import(base + 'data/shop.json')).default;
    const bodyReach = {};
    for (const [id, body] of Object.entries(shop.bodies)) bodyReach[id] = (await import(base + body.layout.replace(/^src\//, ''))).default.reach;
    const widest = (a, b) => ({ left: Math.max(a.left, b.left), right: Math.max(a.right, b.right), top: Math.max(a.top, b.top) });
    const pipReach = pipArg === 'max' ? widest(bodyReach.male, bodyReach.female) : bodyReach[pipArg];
    const drawn = (look) => {
      let [left, right, top] = cos.FRONT_REACH.body;
      for (const part of [look.outfit, look.hat, look.sign, look.hair]) {
        const r = cos.FRONT_REACH.parts[part];
        if (!r) continue;
        left = Math.max(left, r[0]);
        right = Math.max(right, r[1]);
        top = Math.max(top, r[2]);
      }
      return { left, right, top };
    };
    const combos = [];
    for (let m = 0; m < 1 << FLAGS.length; m++) combos.push(Object.fromEntries(FLAGS.map((f, i) => [f, !!(m & (1 << i))])));
    const scenes = {};
    for (const [id, d] of Object.entries(story.DIALOGUES)) {
      const pairs = new Set(), seen = new Set();
      for (const flags of combos) {
        const r = fit.stagePairs(d, flags);
        r.pairs.forEach((p) => pairs.add(p));
        r.seen.forEach((s) => seen.add(s));
      }
      const reach = {}, old = {};
      for (const p of d.cast) {
        const look = p.id === story.PLAYER_CAST_ID ? cos.DEFAULT_LOOK : story.castLook(p.id);
        const art = cast.castArtOf(p.id);
        reach[p.id] = p.id === story.PLAYER_CAST_ID ? pipReach : art ? cast.castFigure(art).reach : drawn(look);
        old[p.id] = drawn(look);
      }
      const walkers = [...new Set(d.lines.flatMap((l) => [...(l.enter ?? []), ...(l.exit ?? [])]))];
      scenes[id] = { choice: d.lines.some((l) => l.genderChoice), cast: d.cast.map((p) => ({ id: p.id, x: p.x })), pairs: [...pairs], seen: [...seen], walkers, reach, old, pipOf: Object.fromEntries(Object.entries(bodyReach).map(([g, r]) => [g, { ...reach, [story.PLAYER_CAST_ID]: r }])) };
    }
    return {
      scenes,
      rules: { base: fit.BASE_SCALE, gap: fit.NEIGHBOUR_GAP, edge: fit.EDGE_GAP, step: fit.STEP_SCALE, floor: fit.FLOOR_Y, forward: fit.STEP_FORWARD, skip: fit.SKIP_BOX, skipClear: fit.SKIP_CLEAR, sizes: fit.STAGE_SIZES },
    };
  }, [FLAGS, pipArg]);
} finally {
  await browser.close();
  await server.close();
}

const W = 540;
const R = data.rules;

/** The pixels two neighbours a (left) and b need between their feet at scale s, either of them speaking. */
const need = (ra, rb, s) => Math.max(ra.right * R.step + rb.left, ra.right + rb.left * R.step) * s;

/**
 * Lowest positions (left to right) with at least `extra` more than the rules ask for between every two characters
 * who stand together and between each and the screen's sides, or null when they do not fit. The cast's order is
 * kept for everyone (characters who never stand together may share a spot), and `bounds` keeps a character who walks
 * on or off on the side of the screen he walks from.
 */
function pack(pairs, reach, bounds, s, extra, order) {
  const x = {};
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    let v = Math.max(bounds[id].lo, reach[id].left * R.step * s + R.edge + extra);
    for (let j = 0; j < i; j++) v = Math.max(v, x[order[j]] + (pairs.has(`${order[j]}|${id}`) ? need(reach[order[j]], reach[id], s) + R.gap + extra : 0));
    if (v > Math.min(bounds[id].hi, W - R.edge - extra - reach[id].right * R.step * s) + 1e-9) return null;
    x[id] = v;
  }
  return x;
}

/** The same from the right: the highest positions. */
function packRight(pairs, reach, bounds, s, extra, order) {
  const m = Object.fromEntries(Object.entries(reach).map(([k, v]) => [k, { left: v.right, right: v.left, top: v.top }]));
  const mb = Object.fromEntries(Object.entries(bounds).map(([k, v]) => [k, { lo: W - v.hi, hi: W - v.lo }]));
  const mp = new Set([...pairs].map((p) => p.split('|').reverse().join('|')));
  const x = pack(mp, m, mb, s, extra, [...order].reverse());
  return x && Object.fromEntries(Object.entries(x).map(([k, v]) => [k, W - v]));
}

/** Whether a head reaches the Skip button at scale s at position x. */
function underSkip(r, x, s) {
  const wide = Math.max(r.left, r.right) * R.step * s;
  return x + wide > R.skip.left && x - wide < R.skip.right && R.floor + R.forward - r.top * R.step * s < R.skip.bottom + R.skipClear;
}

/** fitScale's answer for given positions and reaches (all flags at once). */
function fitted(sc, reach, x) {
  let s = R.base * 1.5;
  for (const p of sc.pairs) {
    const [a, b] = p.split('|');
    const [l, r] = x[a] <= x[b] ? [a, b] : [b, a];
    s = Math.min(s, (x[r] - x[l] - R.gap) / Math.max(reach[l].right * R.step + reach[r].left, reach[l].right + reach[r].left * R.step));
  }
  for (const id of sc.seen) {
    s = Math.min(s, (x[id] - R.edge) / (reach[id].left * R.step), (W - R.edge - x[id]) / (reach[id].right * R.step));
    const wide = Math.max(reach[id].left, reach[id].right) * R.step * R.base * 1.5;
    if (x[id] + wide > R.skip.left && x[id] - wide < R.skip.right) s = Math.min(s, (R.floor + R.forward - R.skip.bottom - R.skipClear) / (reach[id].top * R.step));
  }
  const k = Math.max(s, R.base) / R.base;
  return R.sizes.find((size) => size <= k + 1e-9) ?? k;
}

/**
 * The tightest spacing at the given positions and scale: the smallest gap between two characters who can stand together
 * beyond what the rules ask for (the neighbour gap, either speaking), and the smallest margin between a character
 * and a screen side (speaker's growth counted). Negative means touching or off screen.
 */
function clearance(sc, reach, x, s) {
  let gap = Infinity, edge = Infinity;
  for (const p of sc.pairs) {
    const [a, b] = p.split('|');
    const [l, r] = x[a] <= x[b] ? [a, b] : [b, a];
    gap = Math.min(gap, x[r] - x[l] - need(reach[l], reach[r], s));
  }
  for (const id of sc.seen) edge = Math.min(edge, x[id] - reach[id].left * R.step * s, W - x[id] - reach[id].right * R.step * s);
  return { gap, edge };
}

const prepared = Object.entries(data.scenes).sort().map(([id, sc]) => {
  // The order as written; characters at the same x (they never stand together) keep their file order.
  const order = sc.cast.map((c, i) => ({ ...c, i })).sort((a, b) => a.x - b.x || a.i - b.i).map((c) => c.id);
  const bounds = Object.fromEntries(sc.cast.map((c) => [c.id, !sc.walkers.includes(c.id) ? { lo: -W, hi: 2 * W } : c.x < W / 2 ? { lo: -W, hi: W / 2 - 1 } : { lo: W / 2, hi: 2 * W }]));
  const pairs = new Set(sc.pairs);
  // The largest size at which the cast fits at all, by halving.
  let lo = R.base * 0.5, hi = R.base * 1.5;
  if (pack(pairs, sc.reach, bounds, hi, 0, order)) lo = hi;
  else for (let n = 0; n < 50; n++) { const mid = (lo + hi) / 2; if (pack(pairs, sc.reach, bounds, mid, 0, order)) lo = mid; else hi = mid; }
  return { id, sc, order, bounds, pairs, max: lo / R.base };
});

const rows = [];
for (const { id, sc, order, bounds, pairs, max } of prepared) {
  const size = R.sizes.find((k) => k <= max + 1e-9);
  if (size === undefined) throw new Error(`${id}: the cast fits only at ${max.toFixed(3)} times the old size, below every size in STAGE_SIZES`);
  const s = R.base * size;
  // Widest equal margin, by halving.
  let lo = 0, hi = W;
  for (let n = 0; n < 50; n++) {
    const mid = (lo + hi) / 2;
    // both packings must fit: with a reach that differs left and right (her bob side) the right-hand packing can fail by a rounding hair at the optimum
    if (pack(pairs, sc.reach, bounds, s, mid, order) && packRight(pairs, sc.reach, bounds, s, mid, order)) lo = mid; else hi = mid;
  }
  const left = pack(pairs, sc.reach, bounds, s, lo, order), right = packRight(pairs, sc.reach, bounds, s, lo, order);
  // Halfway between the lowest and highest positions: a tight row stays as it is, a character with room is centred.
  // Rounded toward the middle of the room each has, so rounding never takes a pixel from a gap.
  const x = Object.fromEntries(order.map((c) => [c, Math.round((left[c] + right[c]) / 2)]));
  for (const c of sc.seen) if (underSkip(sc.reach[c], x[c], s)) throw new Error(`${id}: ${c}'s head reaches the Skip button`);
  const game = fitted(sc, sc.reach, x), old = fitted(sc, sc.old, x);
  // Each Pip against the positions now in the scene files: the size the game picks and the room it leaves.
  const files = Object.fromEntries(sc.cast.map((c) => [c.id, c.x]));
  const perPip = Object.fromEntries(Object.entries(sc.pipOf).map(([g, reach]) => {
    const k = fitted(sc, reach, files);
    return [g, { size: k, ...clearance(sc, reach, files, R.base * k) }];
  }));
  rows.push({ id, size, max, game, old, x, perPip, before: files });
  // The prologue's x is set by its door and posters (a line with genderChoice), not by the spacing rules.
  if (write && !sc.choice) {
    const file = join(root, 'src/story/dialogue', `${id}.json`);
    let text = readFileSync(file, 'utf8');
    for (const c of sc.cast) {
      const re = new RegExp(`("id":\\s*"${c.id}",\\s*"x":\\s*)-?\\d+(\\.\\d+)?`);
      if (!re.test(text)) throw new Error(`${file}: cannot find the cast entry of ${c.id}`);
      text = text.replace(re, `$1${x[c.id]}`);
    }
    writeFileSync(file, text);
  }
}

console.log(`Pip's reach in the spacing: ${pipArg}`);
console.log('scene                  fits  size  game  ?art=old  male (size gap edge)  female (size gap edge)  positions (before -> after)');
const px = (v) => (Number.isFinite(v) ? v.toFixed(1) : '-');
for (const r of rows) {
  const pos = Object.keys(r.x).map((c) => `${c} ${r.before[c]}->${r.x[c]}`).join(', ');
  const pip = ['male', 'female'].map((g) => `${r.perPip[g].size.toFixed(2)} ${px(r.perPip[g].gap).padStart(5)} ${px(r.perPip[g].edge).padStart(5)}`).join('   ');
  console.log(`${r.id.padEnd(22)} ${r.max.toFixed(2)}  ${r.size.toFixed(2)}  ${r.game.toFixed(2)}  ${r.old.toFixed(2)}      ${pip}   ${pos}`);
}
const worst = (g, k) => Math.min(...rows.map((r) => r.perPip[g][k]));
console.log(`\nAt the positions in the scene files: male smallest gap ${px(worst('male', 'gap'))} px, smallest edge margin ${px(worst('male', 'edge'))} px; female smallest gap ${px(worst('female', 'gap'))} px, smallest edge margin ${px(worst('female', 'edge'))} px (below 0: touching or off screen)`);
const sizes = [...new Set(rows.map((r) => r.size))].sort().reverse();
console.log(`\nSizes used: ${sizes.map((k) => `${k.toFixed(2)} (${rows.filter((r) => r.size === k).length} scenes)`).join(', ')}${write ? '' : '\nDry run: pass --write to update the scene files.'}`);
