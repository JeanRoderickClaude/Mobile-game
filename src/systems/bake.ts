import Phaser from 'phaser';
import { RENDER_SCALE } from '../config';
import { scaleTextureCamera } from './renderScale';

/** One static thing to bake: the world rectangle it covers and a function that draws it in world coordinates. */
export interface BakeItem {
  x: number;
  y: number;
  width: number;
  height: number;
  draw: (g: Phaser.GameObjects.Graphics) => void;
  /**
   * Optional, replaces `draw`: paints the item straight into the atlas, for items that use textures (the painted
   * roofs). `dx, dy` move world coordinates to the item's slot; `g` is a scratch Graphics to draw with.
   */
  paint?: (tex: Phaser.Textures.DynamicTexture, dx: number, dy: number, g: Phaser.GameObjects.Graphics) => void;
}

const ATLAS_WIDTH = 2048;
/** Most pixels a page may have each way: the project's 2048 rule. Only enforced at RENDER_SCALE above 1, so the default bake is the same as before. */
const ATLAS_MAX = 2048;
const MARGIN = 3; // room for outline antialiasing around each item

/**
 * Bakes many small statics (buildings, cars, lamp posts) into one atlas
 * texture and shows each as an Image at its place in the world. Only the
 * area the items cover is ever drawn, so there is no full-screen overlay to
 * fill, and the renderer batches all of them in one draw call.
 *
 * At RENDER_SCALE above 1 the atlas is baked at that many pixels per unit (its camera zooms, so `draw` and `paint`
 * work in world units as before) and split into pages of at most 2048 by 2048; an item too large for a page at that
 * scale (level 2's water, level 4's long blocks) goes on a page of its own at 1 pixel per unit, as in the default.
 */
export function bakeAtlas(scene: Phaser.Scene, name: string, depth: number, items: BakeItem[]): Phaser.GameObjects.Image[] {
  const R = RENDER_SCALE;
  // Shelf packing, tallest first, in pixels.
  const boxes = items.map((it, i) => {
    const w = Math.ceil(it.width) + MARGIN * 2, h = Math.ceil(it.height) + MARGIN * 2;
    const res = R === 1 || (Math.ceil(w * R) <= ATLAS_MAX && Math.ceil(h * R) <= ATLAS_MAX) ? R : 1;
    return { it, i, res, w: Math.ceil(w * res), h: Math.ceil(h * res), px: 0, py: 0 };
  });
  boxes.sort((a, b) => b.h - a.h);
  boxes.forEach((b, n) => (b.i = n)); // frame names follow the packing order, as before
  const pages: { res: number; height: number; boxes: typeof boxes }[] = [];
  let x = 0, y = 0, rowH = 0;
  let page: (typeof pages)[number] | null = null;
  for (const b of boxes) {
    if (b.res !== R) {
      // Too large for a scaled page: alone on a page at 1x.
      pages.push({ res: 1, height: b.h, boxes: [b] });
      continue;
    }
    if (!page) { page = { res: R, height: 0, boxes: [] }; pages.push(page); }
    if (x + b.w > ATLAS_WIDTH) { x = 0; y += rowH; rowH = 0; }
    if (R !== 1 && y + b.h > ATLAS_MAX) {
      page.height = y;
      page = { res: R, height: 0, boxes: [] };
      pages.push(page);
      x = 0; y = 0; rowH = 0;
    }
    b.px = x; b.py = y; x += b.w; rowH = Math.max(rowH, b.h);
    page.boxes.push(b);
    page.height = y + rowH;
  }
  const g = scene.make.graphics({}, false);
  const images: Phaser.GameObjects.Image[] = [];
  pages.forEach((pg, n) => {
    const key = n === 0 ? `bake:${name}` : `bake:${name}:${n}`;
    if (scene.textures.exists(key)) scene.textures.remove(key);
    const width = pg.boxes.length === 1 && pg.res !== R ? pg.boxes[0].w : ATLAS_WIDTH;
    const tex = scene.textures.addDynamicTexture(key, width, Math.max(1, pg.height))!;
    scaleTextureCamera(tex, pg.res);
    for (const b of pg.boxes) {
      // The item's world top-left (minus the margin) lands on its slot in the atlas.
      const dx = b.px / pg.res + MARGIN - b.it.x, dy = b.py / pg.res + MARGIN - b.it.y;
      if (b.it.paint) b.it.paint(tex, dx, dy, g);
      else {
        g.clear();
        b.it.draw(g);
        tex.draw(g, dx, dy);
      }
      tex.render();
      const frame = `i${b.i}`;
      tex.add(frame, 0, b.px, b.py, b.w, b.h);
      const img = scene.add.image(b.it.x - MARGIN, b.it.y - MARGIN, key, frame).setOrigin(0).setDepth(depth);
      if (pg.res !== 1) img.setScale(1 / pg.res);
      images.push(img);
    }
  });
  g.destroy();
  return images;
}
