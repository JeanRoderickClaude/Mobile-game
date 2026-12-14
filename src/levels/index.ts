import { checkFlagMap } from '../story/flags';
import { ART, BARRICADES, CROWD_SPEED_FACTOR, PLAYER_SPEED } from '../config';
import { crowdReach } from '../entities/Crowd';
import { hasLineOfSight } from '../systems/geometry';
import { NAV_MARGIN } from '../systems/nav';
import { groundProblem } from './ground';
import { MODIFIER_FACTORS, type LevelData, type MarchingCrowdData, type Point, type Rect } from './types';

/** A roof prop's distance from a camera's lens beyond its half size: the bracket's 18 units into the wall, the housing round the lens and a margin. */
const CAMERA_MOUNT_CLEAR = 30;
/** A roof prop keeps this far from every neon box (the tube's halo reaches past its box). */
const NEON_CLEAR = 10;

// Every JSON file in this folder is a level. They are played in file-name
// order, so adding "level-02.json" adds a level without code changes.
const modules = import.meta.glob<LevelData>('./*.json', { eager: true, import: 'default' });
// Levels in ./dev/ are practice levels for trying a mechanic. They come after the real levels, so the real levels
// keep their indices. The build setting VITE_PRACTICE_LEVEL=off leaves them (and the menu's Practice button) out;
// the branch below is then removed from the bundle.
const devModules = import.meta.env.VITE_PRACTICE_LEVEL !== 'off' ? import.meta.glob<LevelData>('./dev/*.json', { eager: true, import: 'default' }) : {};

export const LEVELS: LevelData[] = [
  ...Object.keys(modules).sort().map((path) => validate(modules[path], path)),
  ...Object.keys(devModules).sort().map((path) => validate(devModules[path], path)),
];

/** Index of the practice level for the chase and search system, or -1 when the build setting VITE_PRACTICE_LEVEL=off is used. */
export const PRACTICE_LEVEL_INDEX = LEVELS.findIndex((l) => l.id === 'practice-chase');

/**
 * A marching crowd's entry must start far enough outside the level that no member shows, keep every leg (and the
 * last one into path[0]) clear of walls, cars and barricade gaps grown by the officers' navigation margin (the
 * navigation grid's own straight-line test), and take no longer than the wait between groups, so a group never has
 * to start walking in before the last one has reached the end.
 */
function checkEntry(level: LevelData, c: MarchingCrowdData, i: number, fail: (msg: string) => never): void {
  checkStretch(level, c, i, 'entry', c.entry!, fail);
}

/**
 * A marching crowd's exit, the mirror of the entry: it starts at the path's last point, must end far enough outside
 * the level that no member shows, keep every leg clear of walls, cars and barricade gaps grown by the navigation
 * margin, and take no longer than the wait between groups, so the set walking out is free long before it is needed.
 */
function checkExit(level: LevelData, c: MarchingCrowdData, i: number, fail: (msg: string) => never): void {
  checkStretch(level, c, i, 'exit', c.exit!, fail);
}

function checkStretch(level: LevelData, c: MarchingCrowdData, i: number, key: 'entry' | 'exit', stretch: Point[], fail: (msg: string) => never): void {
  if (!Array.isArray(stretch) || stretch.length < 1 || stretch.some((p) => typeof p?.x !== 'number' || typeof p?.y !== 'number')) fail(`crowd ${i} "${key}" must be a list of points`);
  const reach = crowdReach(c.size);
  const far = key === 'entry' ? stretch[0] : stretch[stretch.length - 1];
  const outside = Math.max(-far.x, far.x - level.width, -far.y, far.y - level.height);
  if (outside < reach) fail(`crowd ${i} "${key}" must ${key === 'entry' ? 'start' : 'end'} at least ${Math.ceil(reach)} outside the level (it is ${Math.round(outside)})`);
  const m = NAV_MARGIN;
  const grown = [...level.obstacles, ...(level.barricades ?? [])].map((o) => ({ x: o.x - m, y: o.y - m, width: o.width + 2 * m, height: o.height + 2 * m }));
  const pts = key === 'entry' ? [...stretch, c.path[0]] : [c.path[c.path.length - 1], ...stretch];
  let len = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    if (!hasLineOfSight(a.x, a.y, b.x, b.y, grown)) fail(`crowd ${i} "${key}" leg ${k} (${a.x},${a.y} to ${b.x},${b.y}) runs into a wall, car or barricade`);
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  const ms = (len / (c.speed ?? PLAYER_SPEED * CROWD_SPEED_FACTOR)) * 1000;
  if (ms > c.intervalMs) fail(`crowd ${i} "${key}" takes ${Math.round(ms)} ms, longer than its "intervalMs" (${c.intervalMs})`);
}

function validate(level: LevelData, path: string): LevelData {
  const fail = (msg: string): never => {
    throw new Error(`Level ${path}: ${msg}`);
  };
  if (!level.id || !level.name) fail('needs "id" and "name"');
  if (!(level.width > 0 && level.height > 0)) fail('needs positive "width" and "height"');
  if (!level.start || !level.finish) fail('needs "start" and "finish"');
  if (!Array.isArray(level.obstacles)) fail('"obstacles" must be an array');
  if (!Array.isArray(level.officers)) fail('"officers" must be an array');
  level.officers.forEach((o, i) => {
    if (!Array.isArray(o.patrol) || o.patrol.length < 1) fail(`officer ${i} needs at least one patrol point`);
    if (o.mode !== 'loop' && o.mode !== 'pingpong') fail(`officer ${i} "mode" must be "loop" or "pingpong"`);
  });
  level.crowds ??= [];
  if (!Array.isArray(level.crowds)) fail('"crowds" must be an array');
  level.crowds.forEach((c, i) => {
    if (!(c.size >= 1)) fail(`crowd ${i} needs a "size" of at least 1`);
    if (c.type === 'marching') {
      if (!Array.isArray(c.path) || c.path.length < 2) fail(`crowd ${i} needs at least two path points`);
      if (!(c.intervalMs >= 0)) fail(`crowd ${i} needs "intervalMs"`);
      if (c.entry !== undefined) checkEntry(level, c, i, fail);
      if (c.exit !== undefined) checkExit(level, c, i, fail);
    } else if (c.type === 'standing') {
      if (typeof c.x !== 'number' || typeof c.y !== 'number') fail(`crowd ${i} needs "x" and "y"`);
    } else {
      fail(`crowd ${i} "type" must be "marching" or "standing"`);
    }
  });
  level.coins ??= [];
  if (!Array.isArray(level.coins)) fail('"coins" must be an array');
  level.coins.forEach((c, i) => {
    if (typeof c.x !== 'number' || typeof c.y !== 'number') fail(`coin ${i} needs "x" and "y"`);
    if (c.value !== undefined && !(Number.isInteger(c.value) && c.value > 0)) fail(`coin ${i} "value" must be a positive whole number`);
  });
  if (level.parTimeSec !== undefined && !(level.parTimeSec > 0)) fail('"parTimeSec" must be positive');
  level.bystanders ??= [];
  if (!Array.isArray(level.bystanders)) fail('"bystanders" must be an array');
  level.bystanders.forEach((b, i) => {
    if (typeof b.x !== 'number' || typeof b.y !== 'number') fail(`bystander ${i} needs "x" and "y"`);
    if (b.wander !== undefined && !(b.wander >= 0)) fail(`bystander ${i} "wander" must be 0 or more`);
    if (b.kind !== undefined && b.kind !== 'local' && b.kind !== 'commuter') fail(`bystander ${i} "kind" must be "local" or "commuter"`);
  });
  if (level.bystanders.length > 0 && !level.trumpet) fail('"bystanders" only come when Pip plays; set "trumpet": true');
  level.obstacles.forEach((o, i) => {
    const ok = o.style === undefined || ((o.style === 'water' || o.style === 'cityhall' || o.style === 'stall' || o.style === 'fountain') && o.type === 'building') || (o.style === 'squad-van' && o.type === 'car');
    if (!ok) fail(`obstacle ${i} "style" must be "water", "cityhall", "stall" or "fountain" on a building, or "squad-van" on a car`);
  });
  const isPoint = (p: { x: unknown; y: unknown }) => typeof p.x === 'number' && typeof p.y === 'number';
  if (level.night !== undefined) {
    if (!level.night || !Array.isArray(level.night.lights)) fail('"night" needs a "lights" array (it may be empty)');
    level.night.lights.forEach((l, i) => (!isPoint(l) || !(l.radius > 0)) && fail(`light ${i} needs "x", "y" and a positive "radius"`));
  }
  if (level.posters !== undefined) {
    const p = level.posters;
    if (!p || !Array.isArray(p.spots)) fail('"posters" needs a "spots" array');
    p.spots.forEach((s, i) => (!isPoint(s) || (s.wall !== 'left' && s.wall !== 'right')) && fail(`poster spot ${i} needs "x", "y" and "wall" ("left" or "right")`));
    if (!(Number.isInteger(p.required) && p.required >= 1 && p.required <= p.spots.length)) fail('"posters" "required" must be a whole number from 1 to the number of spots');
    if (!(Number.isInteger(p.bonusCoins) && p.bonusCoins >= 0)) fail('"posters" "bonusCoins" must be a whole number, 0 or more');
  }
  level.tags ??= [];
  if (!Array.isArray(level.tags)) fail('"tags" must be an array');
  level.tags.forEach((t, i) => {
    if (!isPoint(t) || !t.label || !t.flag) fail(`tag ${i} needs "x", "y", "label" and "flag"`);
    if (!(Number.isInteger(t.coins) && t.coins >= 0) || !(t.ms > 0)) fail(`tag ${i} needs whole "coins" (0 or more) and positive "ms"`);
  });
  if (level.instrumentCase !== undefined) {
    const c = level.instrumentCase;
    if (!c || !isPoint(c) || !c.flag) fail('"instrumentCase" needs "x", "y" and "flag"');
    if (!level.trumpet) fail('"instrumentCase" uses the trumpet button; set "trumpet": true');
  }
  if (level.chaseMode !== undefined && typeof level.chaseMode !== 'boolean') fail('"chaseMode" must be true or false');
  if (level.hints !== undefined) {
    if (!Array.isArray(level.hints)) fail('"hints" must be an array');
    level.hints.forEach((h, i) => (!h.id || !isPoint(h) || !(h.radius > 0) || !h.text) && fail(`hint ${i} needs "id", "x", "y", a positive "radius" and "text"`));
  }
  if (level.teun !== undefined) {
    if (!level.teun || !isPoint(level.teun)) fail('"teun" needs "x" and "y"');
    if (!level.chaseMode) fail('"teun" needs "chaseMode": true (an officer who spots him starts a chase)');
    if (!level.trumpet) fail('"teun" needs "trumpet": true (his drum fills the noise meter)');
  }
  if (level.march !== undefined) {
    if (typeof level.march !== 'boolean') fail('"march" must be true or false');
    if (level.march && (!level.chaseMode || !level.trumpet)) fail('"march" needs "chaseMode": true and "trumpet": true');
  }
  if (level.barricades !== undefined) {
    if (!Array.isArray(level.barricades)) fail('"barricades" must be an array');
    level.barricades.forEach((b, i) => {
      if (![b.x, b.y, b.width, b.height].every((v) => typeof v === 'number') || !(b.width > 0 && b.height > 0)) fail(`barricade ${i} needs "x", "y" and positive "width" and "height"`);
      if (b.kind !== 'timed' && b.kind !== 'heavy') fail(`barricade ${i} "kind" must be "timed" or "heavy"`);
      if (!['left', 'right', 'top', 'bottom'].includes(b.from)) fail(`barricade ${i} "from" must be "left", "right", "top" or "bottom"`);
      if (b.rhythm !== undefined && (b.kind !== 'timed' || !(b.rhythm in BARRICADES.timed.rhythms))) fail(`barricade ${i} "rhythm" is for timed barricades and must be one of ${Object.keys(BARRICADES.timed.rhythms).join(', ')}`);
      if (b.phaseMs !== undefined && (b.kind !== 'timed' || typeof b.phaseMs !== 'number')) fail(`barricade ${i} "phaseMs" is a number, for timed barricades`);
      if (b.kind === 'heavy' && !level.march && !level.crowds?.some((c) => c.type === 'marching')) fail(`barricade ${i} is heavy but the level has no marching crowd or march to push it`);
    });
    level.barricades.forEach((e, i) => e.if !== undefined && checkFlagMap(e.if, fail, `barricade ${i} "if"`));
  }
  const inside = (x: number, y: number) => level.obstacles.some((o) => x > o.x && x < o.x + o.width && y > o.y && y < o.y + o.height);
  if (level.cameras !== undefined) {
    if (!Array.isArray(level.cameras)) fail('"cameras" must be an array');
    level.cameras.forEach((c, i) => {
      if (!isPoint(c) || typeof c.from !== 'number' || typeof c.to !== 'number') fail(`camera ${i} needs "x", "y", "from" and "to"`);
      if (!['left', 'right', 'top', 'bottom'].includes(c.wall)) fail(`camera ${i} "wall" must be "left", "right", "top" or "bottom"`);
      if (inside(c.x, c.y)) fail(`camera ${i} lens (${c.x},${c.y}) is inside a building or car; put it in the street a few units from its wall`);
      // The wall it hangs on must be there: within 24 units of the lens on that side.
      const [wx, wy] = { left: [-24, 0], right: [24, 0], top: [0, -24], bottom: [0, 24] }[c.wall];
      if (!inside(c.x + wx, c.y + wy) && !(c.x + wx <= 0 || c.x + wx >= level.width || c.y + wy <= 0)) fail(`camera ${i} has no wall within 24 units on its "${c.wall}" side`);
      for (const k of ['range', 'angle', 'pauseMs'] as const) if (c[k] !== undefined && !(typeof c[k] === 'number' && c[k]! > 0)) fail(`camera ${i} "${k}" must be a positive number`);
      if (c.phase !== undefined && !(c.phase >= 0 && c.phase <= 1)) fail(`camera ${i} "phase" must be from 0 to 1`);
      if (c.if !== undefined) checkFlagMap(c.if, fail, `camera ${i} "if"`);
    });
  }
  if (level.checkpoints !== undefined) {
    if (!Array.isArray(level.checkpoints)) fail('"checkpoints" must be an array');
    level.checkpoints.forEach((c, i) => {
      if (!isPoint(c) || typeof c.lineY !== 'number') fail(`checkpoint ${i} needs "x", "y" and "lineY"`);
      if (inside(c.x, c.y)) fail(`checkpoint ${i} (${c.x},${c.y}) is inside a building or car`);
      if (i > 0 && !(c.lineY < level.checkpoints![i - 1].lineY)) fail(`checkpoint ${i} "lineY" must be above (smaller than) checkpoint ${i - 1}'s`);
    });
  }
  if (level.dossiers !== undefined) {
    if (!Array.isArray(level.dossiers)) fail('"dossiers" must be an array');
    level.dossiers.forEach((d, i) => {
      if (!isPoint(d) || !d.label) fail(`dossier ${i} needs "x", "y" and "label"`);
      if (inside(d.x, d.y)) fail(`dossier ${i} (${d.x},${d.y}) is inside a building or car`);
    });
  }
  if (level.bystanderReactMs !== undefined && !(typeof level.bystanderReactMs === 'number' && level.bystanderReactMs >= 0)) fail('"bystanderReactMs" must be 0 or more');
  level.crowds.forEach((c, i) => c.kind !== undefined && c.kind !== 'protestor' && c.kind !== 'commuter' && fail(`crowd ${i} "kind" must be "protestor" or "commuter"`));
  if (level.roofProps !== undefined) {
    if (!Array.isArray(level.roofProps)) fail('"roofProps" must be an array');
    level.roofProps.forEach((r, i) => {
      if (r.kind !== 'ac-unit' && r.kind !== 'vent') fail(`roofProps ${i} "kind" must be "ac-unit" or "vent"`);
      if (typeof r.x !== 'number' || typeof r.y !== 'number') fail(`roofProps ${i} needs "x" and "y"`);
      const half = (r.size ?? 30) / 2 + 3;
      // On a roof: the whole prop (rotated any way) inside one building, so walls hide it from every cone and it
      // can never sit in the street.
      const roof = level.obstacles.find((o) => o.type === 'building' && !o.style && r.x - half >= o.x && r.x + half <= o.x + o.width && r.y - half >= o.y && r.y + half <= o.y + o.height);
      if (!roof) fail(`roofProps ${i} must lie fully on a building's roof`);
      // A thin wall's roof (short side under ART.thinWall.ventsOnlyUnder) has room for a vent inside its coping, not an AC unit.
      if (r.kind !== 'vent' && Math.min(roof!.width, roof!.height) < ART.thinWall.ventsOnlyUnder) fail(`roofProps ${i} is on a roof under ${ART.thinWall.ventsOnlyUnder} units wide: only vents fit there`);
      // Away from posters: no prop within 70 of a poster spot, whose mark is drawn on the wall next to it.
      for (const s of level.posters?.spots ?? []) if (Math.hypot(s.x - r.x, s.y - r.y) < 70 + half) fail(`roofProps ${i} is too close to a poster spot`);
      // Clear of the cameras: no prop under a camera's mount (its bracket runs from the lens about 18 units into the
      // wall) or at its cone's origin (the lens, where the housing sits), so a roof prop never covers either.
      for (const [j, c] of (level.cameras ?? []).entries()) {
        if (Math.hypot(c.x - r.x, c.y - r.y) < CAMERA_MOUNT_CLEAR + half) fail(`roofProps ${i} is under camera ${j}'s mount or at its cone's origin (keep ${CAMERA_MOUNT_CLEAR} units plus the prop's half size from ${c.x},${c.y})`);
      }
      // Clear of neon boxes on the wall edge, grown by NEON_CLEAR.
      for (const [j, n] of (level.neon ?? []).entries()) {
        if (r.x + half > n.x - NEON_CLEAR && r.x - half < n.x + n.width + NEON_CLEAR && r.y + half > n.y - NEON_CLEAR && r.y - half < n.y + n.height + NEON_CLEAR) fail(`roofProps ${i} is under neon ${j}`);
      }
    });
  }
  if (level.ground !== undefined) {
    const problem = groundProblem(level.ground, level.width, level.height);
    if (problem) fail(problem);
    // Water ground only over the harbor (a "water" building, which blocks), and every such building under water ground,
    // so the painted water always matches what blocks.
    const basins = level.obstacles.filter((o) => o.type === 'building' && o.style === 'water');
    const inside = (r: Rect, o: Rect) => r.x >= o.x && r.y >= o.y && r.x + r.width <= o.x + o.width && r.y + r.height <= o.y + o.height;
    level.ground.forEach((r, i) => r.kind === 'water' && !basins.some((o) => inside(r, o)) && fail(`ground ${i} is water but lies outside every "water" building`));
    basins.forEach((o) => {
      const covered = level.ground!.filter((r) => r.kind === 'water' && inside(r, o)).reduce((sum, r) => sum + r.width * r.height, 0);
      if (Math.abs(covered - o.width * o.height) > 0.5) fail(`the water building at ${o.x},${o.y} needs "water" ground rects over all of it`);
    });
  }
  if (level.neon !== undefined) {
    if (!Array.isArray(level.neon)) fail('"neon" must be an array');
    level.neon.forEach((n, i) => {
      if (![n.x, n.y, n.width, n.height].every((v) => typeof v === 'number') || !(n.width > 0 && n.height > 0)) fail(`neon ${i} needs "x", "y" and positive "width" and "height"`);
      if (!/^#[0-9a-f]{6}$/i.test(n.color)) fail(`neon ${i} "color" must look like "#ff3fa4"`);
    });
  }
  if (level.noir !== undefined) {
    if (!level.noir || !Array.isArray(level.noir.zones)) fail('"noir" needs a "zones" array (it may be empty)');
    level.noir.zones.forEach((z, i) => {
      if (![z.x, z.y, z.width, z.height].every((v) => typeof v === 'number') || !(z.width > 0 && z.height > 0)) fail(`noir zone ${i} needs "x", "y" and positive "width" and "height"`);
      if (z.start !== 'gray' && z.start !== 'color') fail(`noir zone ${i} "start" must be "gray" or "color"`);
      if (z.musicMs !== undefined && !(z.musicMs > 0 && z.start === 'gray')) fail(`noir zone ${i} "musicMs" must be positive, on a gray zone`);
      if (z.musicMs !== undefined && !level.trumpet) fail(`noir zone ${i} has "musicMs" but the level has no trumpet`);
    });
  }
  const lists = { obstacle: level.obstacles, officer: level.officers, crowd: level.crowds, coin: level.coins, bystander: level.bystanders };
  for (const [what, list] of Object.entries(lists)) {
    list.forEach((e, i) => e.if !== undefined && checkFlagMap(e.if, fail, `${what} ${i} "if"`));
  }
  level.modifiers ??= [];
  if (!Array.isArray(level.modifiers)) fail('"modifiers" must be an array');
  level.modifiers.forEach((m, i) => {
    if (m.if !== undefined) checkFlagMap(m.if, fail, `modifier ${i} "if"`);
    for (const key of MODIFIER_FACTORS) {
      if (m[key] !== undefined && !(typeof m[key] === 'number' && m[key] > 0)) fail(`modifier ${i} "${key}" must be a positive number`);
    }
    for (const key of Object.keys(m)) {
      if (key !== 'if' && !(MODIFIER_FACTORS as readonly string[]).includes(key)) fail(`modifier ${i} has unknown field "${key}"`);
    }
  });
  return level;
}
