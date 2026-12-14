import Phaser from 'phaser';
import { ART, COLORS, RENDER_SCALE, type ArtSurface } from '../config';
import { ART_RES, scaleTextureCamera } from './renderScale';
import type { GroundRect, LevelData, LightData, Obstacle, RoofPropData } from '../levels/types';
import { curbEdges, groundRects } from '../levels/ground';
import { paintStreetMarks, type StreetLevel } from './street';
import { fx } from './fx';

// Painted ground (levels listed in ART.painted): the tiles made by tools/process-art.mjs, laid on the level's
// existing geometry and baked once at create. Road tile on the road, sidewalk tile on the two sidewalk strips
// (its tiling shifted half a tile so its blotches do not line up with the road's), a curb strip along each
// sidewalk-to-road edge, and the roof tile on every building (in the obstacle atlas, see roofPainter). Everything
// sits in the noir layer like the drawn street, so the gray and colour zones treat it the same way.

const BASE = `${import.meta.env.BASE_URL}art/`;
export const ART_FILES = {
  'art-road': 'tiles/road.webp',
  'art-sidewalk': 'tiles/sidewalk.webp',
  'art-roof': 'tiles/roof-tar.webp',
  'art-roof-day': 'tiles/roof-day.webp',
  'art-plaza': 'tiles/plaza.webp',
  'art-curb': 'edges/curb.webp',
  'art-coping': 'edges/coping.webp',
  'art-ac-unit': 'props/ac-unit.webp',
  'art-vent': 'props/vent.webp',
  'art-car': 'props/car.webp',
  'art-van': 'props/van.webp',
  'art-poster': 'props/poster.webp',
  'art-water': 'tiles/water.webp',
  'art-stall': 'props/stall.webp',
} as const;

/** Which entry of ART.levels each file takes. */
const LEVELS_OF: Record<keyof typeof ART_FILES, ArtSurface> = {
  'art-road': 'road',
  'art-sidewalk': 'sidewalk',
  'art-roof': 'roof',
  'art-roof-day': 'roof',
  'art-plaza': 'plaza',
  'art-curb': 'curb',
  'art-coping': 'coping',
  'art-ac-unit': 'props',
  'art-vent': 'props',
  'art-car': 'car',
  'art-van': 'van',
  'art-poster': 'poster',
  'art-water': 'water',
  'art-stall': 'stall',
};

/** The level whose ART.levels and ART.warm a painted level uses: its own entry, else level 3's. */
function profileOf(levelId: string): string {
  return levelId in ART.levels ? levelId : 'level-03';
}

/**
 * The file with the level's ART.levels step applied (out = in * gain + lift per channel, alpha kept), made once per
 * launch and level as a canvas texture under `<key>:lv:<level>` and reused by every later bake. Returns the key to
 * draw with.
 */
function leveled(scene: Phaser.Scene, key: keyof typeof ART_FILES, levelId: string): string {
  const profile = profileOf(levelId);
  // `?fx=-levels` (diagnostic): the raw file, without the lift and warm passes.
  if (!fx('levels')) return key;
  const out = `${key}:lv:${profile}`;
  if (scene.textures.exists(out)) return out;
  const { lift, gain } = ART.levels[profile][LEVELS_OF[key]];
  const warm = (ART.warm[profile] ?? ART.warm['level-03'])[LEVELS_OF[key]] ?? 0;
  const src = scene.textures.get(key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
  const tex = scene.textures.createCanvas(out, src.width, src.height);
  if (!tex) return key;
  const ctx = tex.getContext();
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  const clamp = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  for (let i = 0; i < d.length; i += 4) {
    const r = clamp(d[i] * gain + lift);
    const g = clamp(d[i + 1] * gain + lift);
    const b = clamp(d[i + 2] * gain + lift);
    if (warm === 0) {
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      continue;
    }
    // The warm grade (ART.warm): red up, green and blue down, keeping the channel sum (what the gray reads) exactly
    // and the luma nearly so; blue takes the rounding so the sum stays the same.
    const r2 = clamp(r + warm);
    const g2 = clamp(g - WARM_G * warm);
    d[i] = r2;
    d[i + 1] = g2;
    d[i + 2] = clamp(r + g + b - r2 - g2);
  }
  ctx.putImageData(img, 0, 0);
  tex.refresh();
  return out;
}

/**
 * The warm direction's green share: (1, -WARM_G, -(1 - WARM_G)) keeps the channel sum and the Rec. 709 luma
 * (0.2126, 0.7152, 0.0722) of a pixel: 0.1404 = 0.643 * WARM_G.
 */
const WARM_G = 0.1404 / 0.643;

/** DynamicTexture.repeat reads these from its config although Phaser's TileSpriteConfig type does not list them. */
interface RepeatConfig {
  angle?: number;
  tint?: number;
  scale?: number;
  tilePositionX?: number;
  tilePositionY?: number;
  tileRotation?: number;
  tileScaleX?: number;
  tileScaleY?: number;
}

/**
 * Repeats a painted file over a box, in world units. The @2x files have ART_RES pixels per unit, so the tile is drawn
 * at 1 / ART_RES and its tile position (in file pixels) is ART_RES times the world offset: the same pattern as at 1x.
 */
function repeat(tex: Phaser.Textures.DynamicTexture, key: string, x: number, y: number, w: number, h: number, config: RepeatConfig): void {
  const k = ART_RES;
  const c: RepeatConfig = k === 1 ? config : {
    ...config,
    tilePositionX: (config.tilePositionX ?? 0) * k,
    tilePositionY: (config.tilePositionY ?? 0) * k,
    tileScaleX: (config.tileScaleX ?? 1) / k,
    tileScaleY: (config.tileScaleY ?? 1) / k,
  };
  tex.repeat(key, undefined, x, y, w, h, c as Phaser.Types.GameObjects.TileSprite.TileSpriteConfig);
}

const CHUNK_H = 1024;
const SIDEWALK_TILE = 256;
const CURB_H = 16;

/** Whether this level is drawn with the painted art: listed in ART.painted and not switched off with ?art=old. */
export function wantsPainted(level: LevelData): boolean {
  if (!ART.painted.includes(level.id)) return false;
  try {
    return new URLSearchParams(window.location.search).get('art') !== 'old';
  } catch {
    return true;
  }
}

/** A file's name at the loaded pixel density: `road.webp`, or `road@2x.webp` at RENDER_SCALE above 1 (ART_RES 2). */
function artFile(file: string): string {
  return ART_RES === 1 ? file : file.replace(/\.webp$/, `@${ART_RES}x.webp`);
}

/** `?ground=debug` in the URL: GameScene draws the level's ground rects and curbs over the level (drawGroundDebug). */
export function wantsGroundDebug(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('ground') === 'debug';
  } catch {
    return false;
  }
}

/** The debug overlay's colours per ground kind. */
export const GROUND_DEBUG_COLORS = { street: 0xff6a3d, sidewalk: 0x3d9bff, plaza: 0x4fdc6a, water: 0x9a6bff } as const;

/**
 * The ground debug overlay (`?ground=debug`, any level, painted or drawn): every ground rect filled see-through and
 * outlined in its kind's colour (street orange, sidewalk blue, plaza green, water violet), each curb strip as a white bar on the
 * side it is laid, and a legend at the top of the screen. Drawn above the gray layer, so the colours stay true.
 * Debugging only: nothing reads it.
 */
export function drawGroundDebug(scene: Phaser.Scene, level: { width: number; height: number; ground?: GroundRect[] }): void {
  const g = scene.add.graphics().setDepth(38);
  const rects = groundRects(level);
  for (const r of rects) {
    const c = GROUND_DEBUG_COLORS[r.kind];
    g.fillStyle(c, 0.38).fillRect(r.x, r.y, r.width, r.height);
    g.lineStyle(2, c, 1).strokeRect(r.x + 1, r.y + 1, r.width - 2, r.height - 2);
  }
  g.fillStyle(0xffffff, 0.9);
  for (const e of curbEdges(rects)) {
    if (e.sidewalk === 'west') g.fillRect(e.at - CURB_H, e.from, CURB_H, e.to - e.from);
    else if (e.sidewalk === 'east') g.fillRect(e.at, e.from, CURB_H, e.to - e.from);
    else if (e.sidewalk === 'north') g.fillRect(e.from, e.at - CURB_H, e.to - e.from, CURB_H);
    else g.fillRect(e.from, e.at, e.to - e.from, CURB_H);
  }
  const legend = scene.add.graphics().setScrollFactor(0).setDepth(96);
  legend.fillStyle(0x000000, 0.7).fillRoundedRect(8, 104, 444, 34, 6);
  const items: [string, number][] = [['street', GROUND_DEBUG_COLORS.street], ['sidewalk', GROUND_DEBUG_COLORS.sidewalk], ['plaza', GROUND_DEBUG_COLORS.plaza], ['water', GROUND_DEBUG_COLORS.water], ['curb', 0xffffff]];
  items.forEach(([name, c], i) => {
    legend.fillStyle(c, 1).fillRect(18 + i * 88, 113, 16, 16);
    scene.add.text(40 + i * 88, 121, name, { fontFamily: 'Arial, sans-serif', fontSize: '16px', color: '#ffffff' }).setOrigin(0, 0.5).setScrollFactor(0).setDepth(97);
  });
}

/** What paintedFiles reads from a level: its size, ground, obstacles, roof props and posters. */
type ArtLevelData = { id: string; width: number; height: number; ground?: GroundRect[]; obstacles: Obstacle[]; roofProps?: RoofPropData[]; posters?: unknown };

/**
 * The painted files a level draws, and no others: the tile of each ground kind it has (road on street rects, the
 * sidewalk and plaza tiles), the curb when a sidewalk or plaza meets a street, its roof tile (night tar or the day
 * roof) when it has a plain building, the coping when it has a thin wall, the roof props it places, the car file
 * for parked cars, the van file for the squad van, the water tile for water ground and fountains (with the coping
 * for their rim), the stall canopy for stalls,
 * and the poster when it has poster spots.
 */
export function paintedFiles(level: ArtLevelData): (keyof typeof ART_FILES)[] {
  const keys = new Set<keyof typeof ART_FILES>();
  const rects = groundRects(level);
  if (rects.some((r) => r.kind === 'street')) keys.add('art-road');
  if (rects.some((r) => r.kind === 'sidewalk')) keys.add('art-sidewalk');
  if (rects.some((r) => r.kind === 'plaza')) keys.add('art-plaza');
  if (rects.some((r) => r.kind === 'water')) keys.add('art-water');
  if (curbEdges(rects).length) keys.add('art-curb');
  const roofs = level.obstacles.filter((o) => o.type === 'building' && !o.style);
  if (roofs.length) keys.add(ART.roofTile[level.id] === 'day' ? 'art-roof-day' : 'art-roof');
  if (roofs.some((o) => isThinWall(o, level.id))) keys.add('art-coping');
  for (const p of level.roofProps ?? []) keys.add(p.kind === 'vent' ? 'art-vent' : 'art-ac-unit');
  if (level.obstacles.some((o) => o.type === 'car' && o.style !== 'squad-van')) keys.add('art-car');
  if (level.obstacles.some((o) => o.type === 'car' && o.style === 'squad-van')) keys.add('art-van');
  if (level.obstacles.some((o) => o.type === 'building' && o.style === 'stall')) keys.add('art-stall');
  if (level.obstacles.some((o) => o.type === 'building' && o.style === 'fountain')) {
    keys.add('art-water');
    keys.add('art-coping');
  }
  if (level.posters) keys.add('art-poster');
  return [...keys];
}

/** Queues the level's painted files (paintedFiles) at the loaded density, skipping any already in the cache. */
export function loadPaintedArt(scene: Phaser.Scene, level: ArtLevelData): void {
  for (const key of paintedFiles(level)) if (!scene.textures.exists(key)) scene.load.image(key, BASE + artFile(ART_FILES[key]));
}

/** The planted poster's texture (props/poster.webp with its ART.levels step), for StandSpots. */
export function posterTexture(scene: Phaser.Scene, levelId: string): string {
  return leveled(scene, 'art-poster', levelId);
}

/** Every file the level draws loaded (a failed load leaves the drawn look). */
export function paintedArtReady(scene: Phaser.Scene, level: ArtLevelData): boolean {
  return paintedFiles(level).every((k) => scene.textures.exists(k));
}

/**
 * Bakes the ground into chunks of 540 by 1024 (the last one shorter), each one DynamicTexture shown as an image at
 * depth 0. The surfaces come from the level's ground rects (`groundRects`: its "ground" list, or today's two sidewalk
 * bands and the street between): the road tile on each street rect, the sidewalk tile on each sidewalk and plaza rect
 * (plaza has no tile of its own yet), and a curb along every edge a sidewalk shares with a street. Tiles are anchored
 * to world coordinates, so the pattern runs on across chunk and rect edges without a break.
 */
export function bakeGround(scene: Phaser.Scene, level: StreetLevel & { id: string; ground?: GroundRect[] }): Phaser.GameObjects.Image[] {
  const { width, height } = level;
  const marks = scene.make.graphics({}, false);
  // The drawn flat pools are left out: the painted ground gets soft sodium gradients instead (same centre and radius).
  // With explicit ground rects the lane line runs only on the street rects (not across a plaza).
  paintStreetMarks(marks, level, false, level.ground ? groundRects(level).filter((r) => r.kind === 'street') : undefined);
  const light = lightTexture(scene);
  const pools = level.night?.lights ?? [];
  const rects = groundRects(level);
  // Streets first, then sidewalks and plazas, then curbs: the order level 3's bake always had.
  const streets = rects.filter((r) => r.kind === 'street');
  const walks = rects.filter((r) => r.kind === 'sidewalk');
  const plazas = rects.filter((r) => r.kind === 'plaza');
  const waters = rects.filter((r) => r.kind === 'water');
  const curbs = curbEdges(rects);
  const quays = quayEdges(rects);
  // Only the files the level uses are loaded (paintedFiles), so each is levelled only when its surface is there.
  const road = streets.length ? leveled(scene, 'art-road', level.id) : '';
  const walk = walks.length ? leveled(scene, 'art-sidewalk', level.id) : '';
  const curb = curbs.length ? leveled(scene, 'art-curb', level.id) : '';
  const plaza = plazas.length ? leveled(scene, 'art-plaza', level.id) : '';
  const water = waters.length ? leveled(scene, 'art-water', level.id) : '';
  const images: Phaser.GameObjects.Image[] = [];
  for (let top = 0, n = 0; top < height; top += CHUNK_H, n++) {
    const h = Math.min(CHUNK_H, height - top);
    const bottom = top + h;
    const key = `paint:ground${n}`;
    if (scene.textures.exists(key)) scene.textures.remove(key);
    // At RENDER_SCALE above 1 the chunk has that many pixels per unit; its camera zooms, so everything below is in units.
    const R = RENDER_SCALE;
    const tex = scene.textures.addDynamicTexture(key, Math.ceil(width * R), Math.ceil(h * R))!;
    scaleTextureCamera(tex, R);
    // Each rect clipped to the chunk; tilePosition is the world position, so the tiling is the same in every chunk.
    const clip = (r: GroundRect): [number, number] | null => {
      const y0 = Math.max(r.y, top), y1 = Math.min(r.y + r.height, bottom);
      return y1 > y0 ? [y0, y1] : null;
    };
    for (const r of streets) {
      const c = clip(r);
      if (c) repeat(tex, road, r.x, c[0] - top, r.width, c[1] - c[0], { tilePositionX: r.x, tilePositionY: c[0] });
    }
    // Sidewalks, shifted half a tile against the road.
    const off = SIDEWALK_TILE / 2;
    for (const r of walks) {
      const c = clip(r);
      if (c) repeat(tex, walk, r.x, c[0] - top, r.width, c[1] - c[0], { tilePositionX: r.x + off, tilePositionY: c[0] + off });
    }
    // Plazas: the plaza tile (128-unit slabs), anchored to the world, so its joints run on from one square to the next.
    for (const r of plazas) {
      const c = clip(r);
      if (c) repeat(tex, plaza, r.x, c[0] - top, r.width, c[1] - c[0], { tilePositionX: r.x, tilePositionY: c[0] });
    }
    // Harbor water (the "water" building's rect, which still blocks), anchored to the world like the other tiles.
    for (const r of waters) {
      const c = clip(r);
      if (c) repeat(tex, water, r.x, c[0] - top, r.width, c[1] - c[0], { tilePositionX: r.x, tilePositionY: c[0] });
    }
    // The quay edge, in code, inside the water along every side that meets land (ART.quay): a thin dark joint against
    // the land, a light stone cap, and a dark line on its water side, where the drawn look has its brown quay line.
    if (quays.length) {
      const q = ART.quay;
      const qg = scene.make.graphics({}, false);
      for (const e of quays) {
        const along = (a: number, b: number, depth0: number, depth1: number, color: number, alpha: number) => {
          // depth0..depth1: distance from the edge into the water.
          const d0 = Math.min(depth0, depth1), d1 = Math.max(depth0, depth1);
          qg.fillStyle(color, alpha);
          if (e.land === 'east') qg.fillRect(e.at - d1, a, d1 - d0, b - a);
          else if (e.land === 'west') qg.fillRect(e.at + d0, a, d1 - d0, b - a);
          else if (e.land === 'south') qg.fillRect(a, e.at - d1, b - a, d1 - d0);
          else qg.fillRect(a, e.at + d0, b - a, d1 - d0);
        };
        along(e.from, e.to, 0, q.joint, q.jointColor, q.jointAlpha);
        along(e.from, e.to, q.joint, q.joint + q.cap, q.capColor, 1);
        along(e.from, e.to, q.joint + q.cap, q.joint + q.cap + q.shadow, q.shadowColor, q.shadowAlpha);
      }
      tex.draw(qg, 0, -top);
      tex.render();
      qg.destroy();
    }
    // Curbs on the sidewalk side of each edge, the gutter (the strip's bottom edge) toward the road. The strip runs
    // left to right in its file and is turned about its top-left corner: -90 degrees runs it up with the gutter on
    // the east (a sidewalk west of the street), +90 down with the gutter on the west, 0 along x with the gutter
    // below (a sidewalk north of the street), 180 back along x with the gutter above. tilePositionX runs along the
    // edge, anchored to the world, so joints line up across chunks.
    for (const e of curbs) {
      if (e.sidewalk === 'west' || e.sidewalk === 'east') {
        const y0 = Math.max(e.from, top), y1 = Math.min(e.to, bottom);
        if (y1 <= y0) continue;
        if (e.sidewalk === 'west') repeat(tex, curb, e.at - CURB_H, y1 - top, y1 - y0, CURB_H, { angle: -90, tilePositionX: -y1 });
        else repeat(tex, curb, e.at + CURB_H, y0 - top, y1 - y0, CURB_H, { angle: 90, tilePositionX: y0 });
      } else {
        const y = e.sidewalk === 'north' ? e.at - CURB_H : e.at;
        if (y + CURB_H <= top || y >= bottom) continue;
        if (e.sidewalk === 'north') repeat(tex, curb, e.from, y - top, e.to - e.from, CURB_H, { tilePositionX: e.from });
        else repeat(tex, curb, e.to, y + CURB_H - top, e.to - e.from, CURB_H, { angle: 180, tilePositionX: -e.to });
      }
    }
    // Lane marks, start pad, finish and lamp pools: the drawn street's marks, unchanged.
    tex.draw(marks, 0, -top);
    tex.render();
    for (const l of fx('pools') ? pools : []) {
      if (l.y + l.radius < top || l.y - l.radius > top + h) continue;
      tex.stamp(light, 'pool', l.x, l.y - top, { scale: (2 * l.radius) / (RADIAL * LIGHT_RES), tint: ART.light.sodium, alpha: ART.light.poolAlpha });
    }
    tex.render();
    const img = scene.add.image(0, top, key).setOrigin(0).setDepth(0);
    if (R !== 1) img.setDisplaySize(width, h);
    images.push(img);
  }
  marks.destroy();
  return images;
}

/** A side of a water rect that meets land: the edge (`at`), its extent along it, and which side the land is on. */
interface QuayEdge {
  land: 'west' | 'east' | 'north' | 'south';
  at: number;
  from: number;
  to: number;
}

/** Every stretch where a water rect touches a rect of another kind: the quay. */
function quayEdges(rects: GroundRect[]): QuayEdge[] {
  const out: QuayEdge[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  for (const w of rects) {
    if (w.kind !== 'water') continue;
    for (const r of rects) {
      if (r.kind === 'water') continue;
      const y0 = Math.max(w.y, r.y), y1 = Math.min(w.y + w.height, r.y + r.height);
      const x0 = Math.max(w.x, r.x), x1 = Math.min(w.x + w.width, r.x + r.width);
      if (y1 > y0) {
        if (near(w.x + w.width, r.x)) out.push({ land: 'east', at: r.x, from: y0, to: y1 });
        if (near(w.x, r.x + r.width)) out.push({ land: 'west', at: w.x, from: y0, to: y1 });
      }
      if (x1 > x0) {
        if (near(w.y + w.height, r.y)) out.push({ land: 'south', at: r.y, from: x0, to: x1 });
        if (near(w.y, r.y + r.height)) out.push({ land: 'north', at: w.y, from: x0, to: x1 });
      }
    }
  }
  return out;
}

/** Size of the radial frame in the light texture; its gradient reaches zero at the frame's inscribed circle. */
export const RADIAL = 64;
const STREAK_W = 128;
const STREAK_H = 16;
/** Pixels per frame unit of the light texture: 2 at RENDER_SCALE above 1 (every frame twice as large), else 1. */
const LIGHT_RES = RENDER_SCALE > 1 ? 2 : 1;

/**
 * The one texture every painted light is drawn from, made in code once per launch (white, the gradient in alpha):
 * `radial`, a round spot falling as (1 - t^2)^2 to zero at its edge; `pool`, flatter, as 1 - t^4 (the lamp pools on
 * the ground, so the pool's outer part keeps about the light the drawn flat pool gave it); `streak`, bright at its left end and fading to
 * nothing at its right (as (1 - x)^1.6), soft across (a Gaussian); `drop`, a rain streak, bright at its foot and
 * fading toward its tail. One texture, so all of them batch together.
 */
export function lightTexture(scene: Phaser.Scene): string {
  const key = 'paint:light';
  if (scene.textures.exists(key)) return key;
  // Frame sizes in pixels; the gradients are functions of the position inside the frame, so a larger texture only
  // samples them more finely. Callers size the frames with setDisplaySize, except the ground's pools (RADIAL * LIGHT_RES).
  const k = LIGHT_RES;
  const RD = RADIAL * k, SW = STREAK_W * k, SH = STREAK_H * k, DW = 4 * k, DH = 32 * k;
  const W = 2 * RD + SW + DW, H = RD;
  const tex = scene.textures.createCanvas(key, W, H)!;
  const ctx = tex.getContext();
  const img = ctx.createImageData(W, H);
  const put = (x: number, y: number, a: number) => {
    const i = (y * W + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    img.data[i + 3] = Math.round(255 * Math.min(1, Math.max(0, a)));
  };
  for (let y = 0; y < RD; y++) for (let x = 0; x < RD; x++) {
    const t2 = ((x + 0.5 - RD / 2) ** 2 + (y + 0.5 - RD / 2) ** 2) / (RD / 2) ** 2;
    put(x, y, t2 < 1 ? (1 - t2) ** 2 : 0);
    put(RD + x, y, t2 < 1 ? 1 - t2 * t2 : 0);
  }
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const across = Math.exp(-(((y + 0.5 - SH / 2) / (SH / 4.5)) ** 2));
    put(2 * RD + x, y, across * (1 - (x + 0.5) / SW) ** 1.6);
  }
  // The rain drop: 4 columns, the outer two at 0.35 (at 2x the outer two of each side's pair).
  for (let y = 0; y < DH; y++) for (let x = 0; x < DW; x++) {
    const edge = Math.floor(x / k) === 0 || Math.floor(x / k) === 3;
    put(2 * RD + SW + x, y, (edge ? 0.35 : 1) * ((y + 0.5) / DH) ** 1.3);
  }
  ctx.putImageData(img, 0, 0);
  tex.refresh();
  tex.add('radial', 0, 0, 0, RD, RD);
  tex.add('pool', 0, RD, 0, RD, RD);
  tex.add('streak', 0, 2 * RD, 0, SW, SH);
  tex.add('drop', 0, 2 * RD + SW, 0, DW, DH);
  tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
  return key;
}

/** A small seeded random source (mulberry32), so every launch lays the roofs the same way. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ROOF_SEED = 0x7ace7;

/**
 * Paints one building into the obstacle atlas (bakeAtlas's `paint`): a drop shadow, the roof tile turned by a
 * quarter turn and flipped or not and shifted by an amount picked per building from a fixed seed (so the tile's
 * repair patch never lines up from roof to roof), a dark parapet line with a lighter coping inside it, then the
 * building's rooftop props. The tile is the level's `ART.roofTile`: the night tar (default) or the light day roof.
 * `dx, dy` move world coordinates to the atlas.
 */
export function roofPainter(o: Obstacle, index: number, props: RoofPropData[], levelId: string) {
  const tint = roofTint(o, index, ART.roofTint[levelId] ?? 0);
  const rnd = seeded(ROOF_SEED + index * 7919);
  const turn = Math.floor(rnd() * 4);
  const flip = rnd() < 0.5 ? -1 : 1;
  const shiftX = Math.floor(rnd() * 512);
  const shiftY = Math.floor(rnd() * 512);
  const mine = props.filter((p) => p.x >= o.x && p.x <= o.x + o.width && p.y >= o.y && p.y <= o.y + o.height);
  return (tex: Phaser.Textures.DynamicTexture, dx: number, dy: number, g: Phaser.GameObjects.Graphics) => {
    g.clear();
    g.fillStyle(0x000000, 0.25).fillRoundedRect(o.x + 4, o.y + 5, o.width, o.height, 2);
    // A drawn Graphics is read when the texture renders, so each use of the scratch Graphics renders at once.
    tex.draw(g, dx, dy).render();
    repeat(tex, leveled(g.scene, ART.roofTile[levelId] === 'day' ? 'art-roof-day' : 'art-roof', levelId), o.x + dx, o.y + dy, o.width, o.height, {
      tilePositionX: shiftX, tilePositionY: shiftY, tileRotation: (turn * Math.PI) / 2, tileScaleX: flip, tint,
    } as RepeatConfig);
    if (isThinWall(o, levelId)) {
      copingEdge(tex, leveled(g.scene, 'art-coping', levelId), o.x + dx, o.y + dy, o.width, o.height);
    } else {
      g.clear();
      g.lineStyle(4, 0x12141b, 1).strokeRect(o.x + 2, o.y + 2, o.width - 4, o.height - 4);
      g.lineStyle(1, 0x7d8799, 0.45).strokeRect(o.x + 4.5, o.y + 4.5, o.width - 9, o.height - 9);
      tex.draw(g, dx, dy).render();
    }
    for (const p of mine) {
      const key = leveled(g.scene, p.kind === 'vent' ? 'art-vent' : 'art-ac-unit', levelId);
      const size = p.size ?? 30;
      // A short soft shadow under the prop (the files carry none), then the prop.
      g.clear();
      g.fillStyle(0x000000, 0.28).fillEllipse(p.x + 2, p.y + 3, size * 0.95, size * (p.kind === 'vent' ? 0.95 : 0.72));
      tex.draw(g, dx, dy).render();
      tex.stamp(key, undefined, p.x + dx, p.y + dy, { scale: size / (64 * ART_RES), angle: p.angle ?? 0 });
    }
  };
}

/** A thin wall that gets the coping (ART.thinWall.coping): in a level that lists it, a short side at most that many units. */
export function isThinWall(o: { width: number; height: number }, levelId: string): boolean {
  const max = ART.thinWall.coping[levelId];
  return max !== undefined && Math.min(o.width, o.height) <= max;
}

/** The coping band's depth in units (edges/coping.webp is 16 by 4, two slabs joint to joint). */
const COPING_H = 4;

/**
 * The parapet of a thin wall: the coping band round all four edges, laid like the curbs (the strip runs along x in
 * its file; turned a quarter about its top-left corner for the two sides). The top and bottom bands run the full
 * width, the sides between them, so the corners are not covered twice.
 */
function copingEdge(tex: Phaser.Textures.DynamicTexture, key: string, x: number, y: number, w: number, h: number): void {
  const c = COPING_H;
  repeat(tex, key, x, y, w, c, { tilePositionX: 0 });
  repeat(tex, key, x, y + h - c, w, c, { tilePositionX: 0 });
  repeat(tex, key, x + c, y + c, h - 2 * c, c, { angle: 90, tilePositionX: 0 });
  repeat(tex, key, x + w, y + c, h - 2 * c, c, { angle: 90, tilePositionX: 0 });
}

/**
 * A roof's multiply tint: the building's colour (its "color", else the drawn palette's pick by index, exactly as
 * drawObstacle chooses it) mixed with white by `strength` (ART.roofTint). Strength 0 gives white: no tint. Like
 * the car tints the pick is fixed per obstacle, so every launch lays the same roofs; the colour is the building's own,
 * so it needs no random draw.
 */
function roofTint(o: Obstacle, index: number, strength: number): number {
  if (strength <= 0) return 0xffffff;
  const c = o.color ? Phaser.Display.Color.HexStringToColor(o.color).color : COLORS.building[index % COLORS.building.length];
  const mix = (v: number) => Math.round(255 + (v - 255) * strength);
  return (mix((c >> 16) & 255) << 16) | (mix((c >> 8) & 255) << 8) | mix(c & 255);
}

/** Transparent pixels round the body in props/car.webp and props/van.webp (PAD in tools/process-art.mjs). */
const VEHICLE_PAD = 6;
const VEHICLE_SEED = 0xca75;

/** The level's car palette (ART.carTints, level 3's when the level is not listed). */
function carTint(o: Obstacle, index: number, levelId: string): number {
  const p = ART.carTints[levelId] ?? ART.carTints['level-03'];
  if (p.pick === 'index') return o.color ? Phaser.Display.Color.HexStringToColor(o.color).color : p.colors[index % p.colors.length];
  const rnd = seeded(VEHICLE_SEED + index * 7919);
  return p.colors[Math.floor(rnd() * p.colors.length)];
}

/**
 * Paints one car or the squad van into the obstacle atlas (bakeAtlas's `paint`) from the painted files: the drawn
 * look's drop shadow, then the sprite with its body (the file less VEHICLE_PAD all round) stretched onto the
 * collision rectangle, so the side mirrors overhang it by a few pixels (visual only). The source faces up; a
 * rectangle taller than wide is a car parked along the street, nose up on the east half and down on the west (the
 * way traffic runs on that side), and a wider one faces left, as the drawn cars and van do. Parked cars take a
 * tint from the level's palette (ART.carTints: by seed, or by index like the drawn cars); the van keeps its own colours (white body, blue light bar). Pip's tag on the van
 * is drawn by StandSpots on top of the atlas, as with the drawn van.
 */
export function vehiclePainter(o: Obstacle, index: number, levelWidth: number, levelId: string) {
  const van = o.style === 'squad-van';
  const tint = van ? 0xffffff : carTint(o, index, levelId);
  const vertical = o.height >= o.width;
  const angle = vertical ? (o.x + o.width / 2 >= levelWidth / 2 ? 0 : 180) : -90;
  return (tex: Phaser.Textures.DynamicTexture, dx: number, dy: number, g: Phaser.GameObjects.Graphics) => {
    const key = leveled(g.scene, van ? 'art-van' : 'art-car', levelId);
    const src = g.scene.textures.get(key).getSourceImage();
    const bodyW = src.width - 2 * VEHICLE_PAD * ART_RES;
    const bodyH = src.height - 2 * VEHICLE_PAD * ART_RES;
    const across = vertical ? o.width : o.height;
    const along = vertical ? o.height : o.width;
    g.clear();
    g.fillStyle(0x000000, 0.25).fillRoundedRect(o.x + 4, o.y + 5, o.width, o.height, van ? 6 : 8);
    tex.draw(g, dx, dy).render();
    // Before the rotation the file's x runs across the vehicle and its y along it.
    tex.stamp(key, undefined, o.x + o.width / 2 + dx, o.y + o.height / 2 + dy, {
      scaleX: across / bodyW, scaleY: along / bodyH, angle, tint,
    });
    if (fx('outline')) outline(tex, dx, dy, g, o, van ? 6 : 8);
  };
}

/**
 * Legibility for a painted vehicle (ART.vehicle), part one: a thin dark outline on the body's edge, baked into the
 * atlas with the sprite. Part two, the rim light, is a light and is drawn by the atmosphere (`rimLines`).
 */
function outline(tex: Phaser.Textures.DynamicTexture, dx: number, dy: number, g: Phaser.GameObjects.Graphics, o: Obstacle, radius: number): void {
  const v = ART.vehicle;
  g.clear();
  g.lineStyle(v.outlineWidth, v.outlineColor, v.outlineAlpha).strokeRoundedRect(o.x, o.y, o.width, o.height, radius);
  tex.draw(g, dx, dy).render();
}

/** Transparent pixels round the canopy in props/stall.webp (2 at 1x, 4 at @2x; PAD in tools/process-art.mjs). */
const STALL_PAD = 2;

/**
 * Paints one market stall or crate (a building with style "stall") into the obstacle atlas from props/stall.webp:
 * the drawn look's drop shadow, then the canopy multiplied by the stall's colour (mixed with white by
 * `ART.stall.tint`), its long side along the rectangle's long side and stretched onto the whole rectangle, and a thin
 * dark outline on the rectangle's edge. The canopy is plain cloth with one ridge and a hem, so stretching it reads as
 * a longer or squarer tent, not as a distorted picture (level 2's rectangles stretch it from 0.8 to 1.33 times its
 * own aspect). The collision rectangle is the one in the data, unchanged.
 */
export function stallPainter(o: Obstacle, index: number, levelId: string) {
  const s = ART.stall;
  const c = o.color ? Phaser.Display.Color.HexStringToColor(o.color).color : COLORS.building[index % COLORS.building.length];
  const tint = mixWhite(c, s.tint);
  const vertical = o.height > o.width;
  return (tex: Phaser.Textures.DynamicTexture, dx: number, dy: number, g: Phaser.GameObjects.Graphics) => {
    const key = leveled(g.scene, 'art-stall', levelId);
    const src = g.scene.textures.get(key).getSourceImage();
    const fw = src.width - 2 * STALL_PAD * ART_RES, fh = src.height - 2 * STALL_PAD * ART_RES;
    g.clear();
    g.fillStyle(0x000000, 0.25).fillRoundedRect(o.x + 4, o.y + 5, o.width, o.height, 2);
    tex.draw(g, dx, dy).render();
    // The file's long side is x; a taller rectangle turns it a quarter.
    tex.stamp(key, undefined, o.x + o.width / 2 + dx, o.y + o.height / 2 + dy, {
      scaleX: Math.max(o.width, o.height) / fw, scaleY: Math.min(o.width, o.height) / fh, angle: vertical ? 90 : 0, tint,
    });
    g.clear();
    g.lineStyle(s.outlineWidth, s.outlineColor, s.outlineAlpha).strokeRoundedRect(o.x, o.y, o.width, o.height, 2);
    tex.draw(g, dx, dy).render();
  };
}

/**
 * Paints a square fountain (a building with style "fountain", level 2's square) into the obstacle atlas: the drawn
 * look's drop shadow, the water tile inside a stone rim (the coping band round all four edges, as on a thin wall),
 * a thin dark line where the water meets the rim, a faint ripple ring and a small round centre stone drawn in code
 * (ART.fountain). It fills the obstacle's rectangle exactly; the rectangle still blocks like any building.
 */
export function fountainPainter(o: Obstacle, levelId: string) {
  const f = ART.fountain;
  return (tex: Phaser.Textures.DynamicTexture, dx: number, dy: number, g: Phaser.GameObjects.Graphics) => {
    const c = COPING_H;
    const cx = o.x + o.width / 2, cy = o.y + o.height / 2;
    g.clear();
    g.fillStyle(0x000000, 0.25).fillRoundedRect(o.x + 4, o.y + 5, o.width, o.height, 2);
    tex.draw(g, dx, dy).render();
    // Water anchored to the world like the harbor's, so the two show the same ripples at the same scale.
    repeat(tex, leveled(g.scene, 'art-water', levelId), o.x + c + dx, o.y + c + dy, o.width - 2 * c, o.height - 2 * c, { tilePositionX: o.x + c, tilePositionY: o.y + c });
    copingEdge(tex, leveled(g.scene, 'art-coping', levelId), o.x + dx, o.y + dy, o.width, o.height);
    g.clear();
    g.lineStyle(f.innerWidth, f.innerColor, f.innerAlpha).strokeRect(o.x + c + f.innerWidth / 2, o.y + c + f.innerWidth / 2, o.width - 2 * c - f.innerWidth, o.height - 2 * c - f.innerWidth);
    g.lineStyle(f.rippleWidth, 0xffffff, f.rippleAlpha).strokeCircle(cx, cy, f.rippleRadius);
    g.fillStyle(0x000000, 0.3).fillCircle(cx + 1.5, cy + 2, f.stoneRadius);
    g.fillStyle(f.stoneColor, 1).fillCircle(cx, cy, f.stoneRadius);
    g.fillStyle(0xffffff, 0.35).fillCircle(cx - f.stoneRadius * 0.3, cy - f.stoneRadius * 0.3, f.stoneRadius * 0.45);
    g.lineStyle(f.stoneOutline, f.innerColor, 0.9).strokeCircle(cx, cy, f.stoneRadius);
    tex.draw(g, dx, dy).render();
  };
}

/** A colour mixed with white: share 1 is the colour, 0 is white. */
function mixWhite(c: number, share: number): number {
  const mix = (v: number) => Math.round(255 + (v - 255) * share);
  return (mix((c >> 16) & 255) << 16) | (mix((c >> 8) & 255) << 8) | mix(c & 255);
}

/** One rim light line: its ends and its alpha. */
export type RimLine = [number, number, number, number, number];

/**
 * The rim light of a painted vehicle: a faint light line just inside the body's edge on each side that faces the
 * nearest lamp, as bright as the side faces it (the dot of its outward normal with the direction to the lamp) and
 * fading with the lamp's distance to nothing at `rimReach`. Drawn above the darkness, like every light.
 */
export function rimLines(o: Obstacle, lamps: LightData[]): RimLine[] {
  const v = ART.vehicle;
  const cx = o.x + o.width / 2, cy = o.y + o.height / 2;
  let near: LightData | null = null;
  let best = Infinity;
  for (const l of lamps) {
    const d = Math.hypot(l.x - cx, l.y - cy);
    if (d < best) { best = d; near = l; }
  }
  if (!near || best >= v.rimReach) return [];
  const ux = (near.x - cx) / (best || 1), uy = (near.y - cy) / (best || 1);
  const fade = 1 - best / v.rimReach;
  const k = v.outlineWidth / 2 + v.rimWidth / 2; // just inside the outline
  const r = o.style === 'squad-van' ? 6 : 8; // keep off the rounded corners
  const sides: [number, number, number, number, number, number][] = [
    [0, -1, o.x + r, o.y + k, o.x + o.width - r, o.y + k],
    [0, 1, o.x + r, o.y + o.height - k, o.x + o.width - r, o.y + o.height - k],
    [-1, 0, o.x + k, o.y + r, o.x + k, o.y + o.height - r],
    [1, 0, o.x + o.width - k, o.y + r, o.x + o.width - k, o.y + o.height - r],
  ];
  const out: RimLine[] = [];
  for (const [nx, ny, x1, y1, x2, y2] of sides) {
    const facing = nx * ux + ny * uy;
    if (facing > 0) out.push([x1, y1, x2, y2, v.rimAlpha * facing * fade]);
  }
  return out;
}
