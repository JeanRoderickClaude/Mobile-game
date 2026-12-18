import Phaser from 'phaser';
import { FONT_BOLD } from './widgets';
import { pipKey, paintedPipLayers, paintedPipReady } from '../entities/paintedPip';
import { equippedLook } from '../systems/save';
import { PIP_HAIRSTYLE } from '../entities/cosmetics';
import type { BodyId } from '../data/items';

// The prologue's two LAST SONG FESTIVAL posters on the rooftop's stairwell door (DialogueScene, a line with
// "genderChoice"). Each shows a trumpeter in profile, cheeks puffed, drawn in code as a flat silhouette. The skin, hair
// and shirt colours are read from the painted Pip layers of that body, so the poster matches the figure that walks in
// when it is picked. Both posters are drawn from the first line and never move or fade; only their hit areas wait
// for the choice.

const INK = 0x2a1d3a;
const DOOR = { x: 214, y: 96, w: 292, h: 356 };
const POSTER = { w: 112, h: 168, y: 150 };
const FALLBACK: Record<BodyId, { skin: number; hair: number; shirt: number }> = {
  male: { skin: 0xf0c6a0, hair: 0x6a4527, shirt: 0xc2185b },
  female: { skin: 0xf0c6a0, hair: 0x6a4527, shirt: 0xc2185b },
};

/** Where a poster hangs: the centre x of the left (male) and right (female) one. */
const POSTER_X: Record<BodyId, number> = { male: DOOR.x + 18 + POSTER.w / 2, female: DOOR.x + DOOR.w - 18 - POSTER.w / 2 };

/** Mean colour of the opaque pixels in a box (fractions of the texture) of a loaded layer, or null. */
function layerColor(scene: Phaser.Scene, key: string, box: [number, number, number, number], vivid = false): number | null {
  if (!scene.textures.exists(key)) return null;
  const img = scene.textures.get(key).getSourceImage() as CanvasImageSource & { width: number; height: number };
  const w = img.width;
  const h = img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const [x0, y0, x1, y1] = [Math.floor(box[0] * w), Math.floor(box[1] * h), Math.ceil(box[2] * w), Math.ceil(box[3] * h)];
  const data = ctx.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    // vivid: only the saturated, lit pixels (the vest's hi-vis stripes, not the dark hoodie under it).
    if (vivid) {
      const hi = Math.max(data[i], data[i + 1], data[i + 2]);
      const lo = Math.min(data[i], data[i + 1], data[i + 2]);
      if (hi < 110 || (hi - lo) / hi < 0.3) continue;
    }
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    n++;
  }
  return n ? (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n) : null;
}

/** The three colours of a body's figure: skin (base layer's face), hair and shirt, from the painted layers it wears now. */
function figureColors(scene: Phaser.Scene, gender: BodyId): { skin: number; hair: number; shirt: number } {
  const out = { ...FALLBACK[gender] };
  const look = { ...equippedLook(), gender, hair: PIP_HAIRSTYLE[gender] };
  const layers = paintedPipLayers(look);
  if (!layers || !paintedPipReady(scene.textures, gender)) return out;
  const [base, outfit, hair] = layers;
  // The face box includes the shaded cheek, so the mean reads darker than the lit skin: lift it a quarter.
  const face = layerColor(scene, pipKey(base, gender), [0.42, 0.105, 0.58, 0.125]);
  if (face !== null) {
    const up = (shift: number) => Math.min(255, Math.round(((face >> shift) & 255) * 1.25)) << shift;
    out.skin = up(16) | up(8) | up(0);
  }
  out.shirt = layerColor(scene, pipKey(outfit, gender), [0, 0.2, 1, 0.7], true) ?? out.shirt;
  out.hair = layerColor(scene, pipKey(hair, gender), [0, 0, 1, 1]) ?? out.hair;
  return out;
}

function drawPoster(scene: Phaser.Scene, gender: BodyId): Phaser.GameObjects.GameObject[] {
  const c = figureColors(scene, gender);
  const cx = POSTER_X[gender];
  const px = cx - POSTER.w / 2;
  const py = POSTER.y;
  const g = scene.add.graphics().setDepth(6);
  // Paper with a dusk-coloured panel under the header.
  g.fillStyle(0x000000, 0.35).fillRect(px + 3, py + 4, POSTER.w, POSTER.h);
  g.fillStyle(0xefe6cf, 1).fillRect(px, py, POSTER.w, POSTER.h);
  g.fillStyle(0xe29a55, 1).fillRect(px + 6, py + 34, POSTER.w - 12, POSTER.h - 40);
  g.lineStyle(2, INK, 1).strokeRect(px, py, POSTER.w, POSTER.h);
  const label = scene.add
    .text(cx, py + 18, 'LAST SONG\nFESTIVAL', { fontFamily: FONT_BOLD, fontSize: '11px', color: '#7a1f2b', align: 'center', lineSpacing: 1 })
    .setOrigin(0.5)
    .setDepth(6);

  // The trumpeter in profile, facing right.
  const hx = cx - 10;
  const hy = py + 96;
  const r = 22;
  const fill = (color: number) => g.fillStyle(color, 1).lineStyle(2, INK, 1);
  // Shirt and neck.
  fill(c.shirt).fillRoundedRect(cx - 38, py + 128, 66, 36, { tl: 16, tr: 16, bl: 0, br: 0 });
  g.strokeRoundedRect(cx - 38, py + 128, 66, 36, { tl: 16, tr: 16, bl: 0, br: 0 });
  fill(c.skin).fillRect(hx - 8, hy + 12, 15, 24);
  g.strokeRect(hx - 8, hy + 12, 15, 24);
  // A bob hangs behind the head.
  if (gender === 'female') {
    fill(c.hair).fillEllipse(hx - 9, hy + 6, 46, 58);
    g.strokeEllipse(hx - 9, hy + 6, 46, 58);
  }
  // Head, nose, the puffed cheek, the eye.
  fill(c.skin).fillCircle(hx, hy, r);
  g.strokeCircle(hx, hy, r);
  fill(c.skin).fillTriangle(hx + r - 2, hy - 4, hx + r + 9, hy + 5, hx + r - 3, hy + 8);
  g.strokeTriangle(hx + r - 2, hy - 4, hx + r + 9, hy + 5, hx + r - 3, hy + 8);
  fill(c.skin).fillCircle(hx + 17, hy + 13, 11);
  g.strokeCircle(hx + 17, hy + 13, 11);
  g.fillStyle(INK, 1).fillCircle(hx + 9, hy - 6, 2.2);
  // The trumpet: mouthpiece, tube and bell.
  fill(0xe6b933).fillRect(hx + 26, hy + 11, 24, 5);
  g.strokeRect(hx + 26, hy + 11, 24, 5);
  fill(0xe6b933).fillTriangle(hx + 48, hy + 7, hx + 48, hy + 20, hx + 60, hy + 25);
  g.strokeTriangle(hx + 48, hy + 7, hx + 48, hy + 20, hx + 60, hy + 25);
  // Hair over the head: spikes for him, a fringe for her.
  fill(c.hair);
  g.slice(hx, hy, r + 1.5, Phaser.Math.DegToRad(188), Phaser.Math.DegToRad(352), false).fillPath();
  g.slice(hx, hy, r + 1.5, Phaser.Math.DegToRad(188), Phaser.Math.DegToRad(352), false).strokePath();
  if (gender === 'male') {
    for (const dx of [-16, -8, 0, 8, 16]) {
      const tip = hy - r - 12 + Math.abs(dx) * 0.35;
      fill(c.hair).fillTriangle(hx + dx - 6, hy - r + 3, hx + dx + 6, hy - r + 3, hx + dx, tip);
      g.strokeTriangle(hx + dx - 6, hy - r + 3, hx + dx + 6, hy - r + 3, hx + dx, tip);
    }
  } else {
    fill(c.hair).fillEllipse(hx - 2, hy - r + 4, 36, 14);
    g.strokeEllipse(hx - 2, hy - r + 4, 36, 14);
  }
  return [g, label];
}

/** The stairwell door and both posters (below the characters), and one hit area each. A tap on one calls onPick with its body. */
export function addProloguePosters(scene: Phaser.Scene, onPick: (gender: BodyId) => void): { mark: (gender: BodyId) => void } {
  const door = scene.add.graphics().setDepth(5);
  door.fillStyle(0x000000, 0.4).fillRect(DOOR.x - 8, DOOR.y - 8, DOOR.w + 16, DOOR.h + 8);
  door.fillStyle(0x3b4156, 1).fillRect(DOOR.x - 8, DOOR.y - 8, DOOR.w + 16, DOOR.h + 8);
  door.fillStyle(0x23273a, 1).fillRect(DOOR.x, DOOR.y, DOOR.w, DOOR.h);
  door.lineStyle(2, 0x3b4156, 1).strokeRect(DOOR.x + 10, DOOR.y + 10, DOOR.w - 20, DOOR.h - 20);
  door.fillStyle(0xb9a56a, 1).fillCircle(DOOR.x + DOOR.w / 2, DOOR.y + 250, 7);
  const outlines = {} as Record<BodyId, Phaser.GameObjects.Graphics>;
  for (const gender of ['male', 'female'] as BodyId[]) {
    drawPoster(scene, gender);
    // The chosen poster's thin light outline, shown once a poster is picked (the other one then reads as tappable).
    outlines[gender] = scene.add
      .graphics()
      .setDepth(6.5)
      .setVisible(false)
      .lineStyle(2, 0xfff3c4, 1)
      .strokeRect(POSTER_X[gender] - POSTER.w / 2 - 4, POSTER.y - 4, POSTER.w + 8, POSTER.h + 8);
    const zone = scene.add.zone(POSTER_X[gender], POSTER.y + POSTER.h / 2, POSTER.w, POSTER.h).setDepth(7).setInteractive({ useHandCursor: true });
    zone.on('pointerup', () => onPick(gender));
  }
  return {
    mark: (gender) => {
      outlines.male.setVisible(gender === 'male');
      outlines.female.setVisible(gender === 'female');
    },
  };
}
