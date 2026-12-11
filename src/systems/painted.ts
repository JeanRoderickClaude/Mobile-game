import Phaser from 'phaser';
import { ART } from '../config';
import type { LevelData, Obstacle, RoofPropData } from '../levels/types';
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
};

/**
 * The file with its ART.levels step applied (out = in * gain + lift per channel, alpha kept), made once per
 * launch as a canvas texture under `<key>:lv` and reused by every later bake. Returns the key to draw with.
 */
function leveled(scene: Phaser.Scene, key: keyof typeof ART_FILES): string {
  const out = `${key}:lv`;
  if (scene.textures.exists(out)) return out;
  const { lift, gain } = ART.levels[LEVELS_OF[key]];
  const src = scene.textures.get(key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
  const tex = scene.textures.createCanvas(out, src.width, src.height);
  if (!tex) return key;
  const ctx = tex.getContext();
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i] * gain + lift;
    d[i + 1] = d[i + 1] * gain + lift;
    d[i + 2] = d[i + 2] * gain + lift;
  }
  ctx.putImageData(img, 0, 0);
  tex.refresh();
  return out;
}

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

function repeat(tex: Phaser.Textures.DynamicTexture, key: string, x: number, y: number, w: number, h: number, config: RepeatConfig): void {
  tex.repeat(key, undefined, x, y, w, h, config as Phaser.Types.GameObjects.TileSprite.TileSpriteConfig);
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

export function loadPaintedArt(scene: Phaser.Scene): void {
  for (const [key, file] of Object.entries(ART_FILES)) if (!scene.textures.exists(key)) scene.load.image(key, BASE + file);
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
  paintStreetMarks(marks, level);
  const images: Phaser.GameObjects.Image[] = [];
  for (let top = 0, n = 0; top < height; top += CHUNK_H, n++) {
    const h = Math.min(CHUNK_H, height - top);
    const key = `paint:ground${n}`;
    if (scene.textures.exists(key)) scene.textures.remove(key);
    const tex = scene.textures.addDynamicTexture(key, width, h)!;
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
    images.push(scene.add.image(0, top, key).setOrigin(0).setDepth(0));
  }
  marks.destroy();
  return images;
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
      tex.stamp(key, undefined, p.x + dx, p.y + dy, { scale: size / 64, angle: p.angle ?? 0 });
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
    const bodyW = src.width - 2 * VEHICLE_PAD;
    const bodyH = src.height - 2 * VEHICLE_PAD;
    const across = vertical ? o.width : o.height;
    const along = vertical ? o.height : o.width;
    g.clear();
    g.fillStyle(0x000000, 0.25).fillRoundedRect(o.x + 4, o.y + 5, o.width, o.height, van ? 6 : 8);
    tex.draw(g, dx, dy).render();
    // Before the rotation the file's x runs across the vehicle and its y along it.
    tex.stamp(key, undefined, o.x + o.width / 2 + dx, o.y + o.height / 2 + dy, {
      scaleX: across / bodyW, scaleY: along / bodyH, angle, tint,
    });
  };
}
