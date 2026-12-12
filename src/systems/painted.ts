import Phaser from 'phaser';
import { ART, RENDER_SCALE } from '../config';
import { ART_RES, scaleTextureCamera } from './renderScale';
import type { LevelData, LightData, Obstacle, RoofPropData } from '../levels/types';
import { paintStreetMarks, type StreetLevel } from './street';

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
  'art-curb': 'edges/curb.webp',
  'art-ac-unit': 'props/ac-unit.webp',
  'art-vent': 'props/vent.webp',
  'art-car': 'props/car.webp',
  'art-van': 'props/van.webp',
  'art-poster': 'props/poster.webp',
} as const;

/** Which entry of ART.levels each file takes. */
const LEVELS_OF: Record<keyof typeof ART_FILES, keyof typeof ART.levels> = {
  'art-road': 'road',
  'art-sidewalk': 'sidewalk',
  'art-roof': 'roof',
  'art-curb': 'curb',
  'art-ac-unit': 'props',
  'art-vent': 'props',
  'art-car': 'car',
  'art-van': 'van',
  'art-poster': 'poster',
};

/**
 * The file with its ART.levels step applied (out = in * gain + lift per channel, alpha kept), made once per
 * launch as a canvas texture under `<key>:lv` and reused by every later bake. Returns the key to draw with.
 */
function leveled(scene: Phaser.Scene, key: keyof typeof ART_FILES): string {
  const out = `${key}:lv`;
  if (scene.textures.exists(out)) return out;
  const { lift, gain } = ART.levels[LEVELS_OF[key]];
  const warm = ART.warm[LEVELS_OF[key]] ?? 0;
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

/** Sidewalk strips are 125 wide on each side, as in paintStreet. */
const SIDEWALK = 125;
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

export function loadPaintedArt(scene: Phaser.Scene): void {
  for (const [key, file] of Object.entries(ART_FILES)) if (!scene.textures.exists(key)) scene.load.image(key, BASE + artFile(file));
}

/** The planted poster's texture (props/poster.webp with its ART.levels step), for StandSpots. */
export function posterTexture(scene: Phaser.Scene): string {
  return leveled(scene, 'art-poster');
}

/** Every file loaded (a failed load leaves the drawn look). */
export function paintedArtReady(scene: Phaser.Scene): boolean {
  return Object.keys(ART_FILES).every((k) => scene.textures.exists(k));
}

/**
 * Bakes the ground into chunks of 540 by 1024 (the last one shorter), each one DynamicTexture shown as an image at
 * depth 0. Tiles are anchored to world coordinates, so the pattern runs on across chunk edges without a break.
 */
export function bakeGround(scene: Phaser.Scene, level: StreetLevel): Phaser.GameObjects.Image[] {
  const { width, height } = level;
  const marks = scene.make.graphics({}, false);
  // The drawn flat pools are left out: the painted ground gets soft sodium gradients instead (same centre and radius).
  paintStreetMarks(marks, level, false);
  const light = lightTexture(scene);
  const pools = level.night?.lights ?? [];
  const images: Phaser.GameObjects.Image[] = [];
  for (let top = 0, n = 0; top < height; top += CHUNK_H, n++) {
    const h = Math.min(CHUNK_H, height - top);
    const key = `paint:ground${n}`;
    if (scene.textures.exists(key)) scene.textures.remove(key);
    // At RENDER_SCALE above 1 the chunk has that many pixels per unit; its camera zooms, so everything below is in units.
    const R = RENDER_SCALE;
    const tex = scene.textures.addDynamicTexture(key, Math.ceil(width * R), Math.ceil(h * R))!;
    scaleTextureCamera(tex, R);
    // Road between the sidewalks; tilePosition is the world position, so the tiling is the same in every chunk.
    repeat(tex, leveled(scene, 'art-road'), SIDEWALK, 0, width - 2 * SIDEWALK, h, { tilePositionX: SIDEWALK, tilePositionY: top });
    // Sidewalks, shifted half a tile against the road.
    const off = SIDEWALK_TILE / 2;
    repeat(tex, leveled(scene, 'art-sidewalk'), 0, 0, SIDEWALK, h, { tilePositionX: off, tilePositionY: top + off });
    repeat(tex, leveled(scene, 'art-sidewalk'), width - SIDEWALK, 0, SIDEWALK, h, { tilePositionX: width - SIDEWALK + off, tilePositionY: top + off });
    // Curbs on the sidewalk side of each edge, the gutter (the strip's bottom edge) toward the road. The strip runs
    // left to right in its file, so it is laid as a horizontal strip and turned a quarter: -90 degrees puts its
    // bottom edge on the east (the west curb), +90 on the west (the east curb). Rotation is about the strip's
    // top-left corner; tilePositionX runs along the street, anchored to the world y.
    repeat(tex, leveled(scene, 'art-curb'), SIDEWALK - CURB_H, h, h, CURB_H, { angle: -90, tilePositionX: -(top + h) });
    repeat(tex, leveled(scene, 'art-curb'), width - SIDEWALK + CURB_H, 0, h, CURB_H, { angle: 90, tilePositionX: top });
    // Lane marks, start pad, finish and lamp pools: the drawn street's marks, unchanged.
    tex.draw(marks, 0, -top);
    tex.render();
    for (const l of pools) {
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
 * building's rooftop props. `dx, dy` move world coordinates to the atlas.
 */
export function roofPainter(o: Obstacle, index: number, props: RoofPropData[]) {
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
    repeat(tex, leveled(g.scene, 'art-roof'), o.x + dx, o.y + dy, o.width, o.height, {
      tilePositionX: shiftX, tilePositionY: shiftY, tileRotation: (turn * Math.PI) / 2, tileScaleX: flip,
    });
    g.clear();
    g.lineStyle(4, 0x12141b, 1).strokeRect(o.x + 2, o.y + 2, o.width - 4, o.height - 4);
    g.lineStyle(1, 0x7d8799, 0.45).strokeRect(o.x + 4.5, o.y + 4.5, o.width - 9, o.height - 9);
    tex.draw(g, dx, dy).render();
    for (const p of mine) {
      const key = leveled(g.scene, p.kind === 'vent' ? 'art-vent' : 'art-ac-unit');
      const size = p.size ?? 30;
      // A short soft shadow under the prop (the files carry none), then the prop.
      g.clear();
      g.fillStyle(0x000000, 0.28).fillEllipse(p.x + 2, p.y + 3, size * 0.95, size * (p.kind === 'vent' ? 0.95 : 0.72));
      tex.draw(g, dx, dy).render();
      tex.stamp(key, undefined, p.x + dx, p.y + dy, { scale: size / (64 * ART_RES), angle: p.angle ?? 0 });
    }
  };
}

/** Transparent pixels round the body in props/car.webp and props/van.webp (PAD in tools/process-art.mjs). */
const VEHICLE_PAD = 6;
const VEHICLE_SEED = 0xca75;
/**
 * Muted body colours for parked cars. The car file is neutral gray, so each car multiplies it by one of these,
 * picked per car from a fixed seed: one file gives the street several cars.
 */
const CAR_TINTS = [0xb86a62, 0x6f88aa, 0x8aa38c, 0xcbb68a, 0xe8e4dc, 0x94809c, 0x7d8a96];

/**
 * Paints one car or the squad van into the obstacle atlas (bakeAtlas's `paint`) from the painted files: the drawn
 * look's drop shadow, then the sprite with its body (the file less VEHICLE_PAD all round) stretched onto the
 * collision rectangle, so the side mirrors overhang it by a few pixels (visual only). The source faces up; a
 * rectangle taller than wide is a car parked along the street, nose up on the east half and down on the west (the
 * way traffic runs on that side), and a wider one faces left, as the drawn cars and van do. Parked cars take a
 * tint from CAR_TINTS by seed; the van keeps its own colours (white body, blue light bar). Pip's tag on the van
 * is drawn by StandSpots on top of the atlas, as with the drawn van.
 */
export function vehiclePainter(o: Obstacle, index: number, levelWidth: number) {
  const van = o.style === 'squad-van';
  const rnd = seeded(VEHICLE_SEED + index * 7919);
  const tint = van ? 0xffffff : CAR_TINTS[Math.floor(rnd() * CAR_TINTS.length)];
  const vertical = o.height >= o.width;
  const angle = vertical ? (o.x + o.width / 2 >= levelWidth / 2 ? 0 : 180) : -90;
  return (tex: Phaser.Textures.DynamicTexture, dx: number, dy: number, g: Phaser.GameObjects.Graphics) => {
    const key = leveled(g.scene, van ? 'art-van' : 'art-car');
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
    outline(tex, dx, dy, g, o, van ? 6 : 8);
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
