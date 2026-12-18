import Phaser from 'phaser';
import { FONT_BOLD } from './widgets';
import type { BodyId } from '../data/items';

// The prologue's two LAST SONG FESTIVAL posters on the rooftop's double door (DialogueScene, a line with
// "genderChoice"). The door is part of the painted backdrop (public/backdrops/rooftop-dusk.webp, 1056 by 938); the
// posters are painted pictures (public/prologue/, made by npm run art from art-source/prologue/) hung on the two
// leaves, male on the left, female on the right. Both are shown from the first line and never move or fade; only
// their hit areas wait for the choice.

/** The backdrop's size in pixels, and the stage strip it is shown in (540 by 480). */
const BACKDROP = { w: 1056, h: 938 };
const STAGE = { w: 540, h: 480 };
/** The two door leaves measured on the backdrop, in its pixels: x and width of each leaf, and the leaves' top and height. */
const LEAF = { male: { x: 704, w: 133 }, female: { x: 840, w: 131 }, y: 364, h: 346 };
/** Poster height as a share of the leaf height, and the top of the paper below the leaf's top (a share too), which keeps it above the handles (y 532). */
const POSTER_SHARE = 0.4;
const POSTER_TOP_SHARE = 0.047;
/** The smallest tap area: 44 CSS pixels on a 390 wide phone is 61 stage units. Leaves are 69 apart, so 66 wide never overlaps. */
const TAP_W = 66;
const TAP_H = 100;
const INK = '#2a1d3a';

const sx = STAGE.w / BACKDROP.w;
const sy = STAGE.h / BACKDROP.h;
const DISPLAY_H = LEAF.h * sy * POSTER_SHARE;

export const posterKey = (gender: BodyId): string => `prologue-poster-${gender}`;
const posterUrl = (gender: BodyId): string => `${import.meta.env.BASE_URL}prologue/poster-${gender}.webp`;

/** Queues both poster pictures (DialogueScene.preload). A missing file just leaves that poster out. */
export function loadProloguePosters(scene: Phaser.Scene): void {
  for (const gender of ['male', 'female'] as BodyId[]) if (!scene.textures.exists(posterKey(gender))) scene.load.image(posterKey(gender), posterUrl(gender));
}

/** Where a poster hangs, in stage units: its centre x, its top y and its size. */
function posterRect(gender: BodyId, aspect: number): { cx: number; top: number; w: number; h: number } {
  const leaf = LEAF[gender];
  return { cx: (leaf.x + leaf.w / 2) * sx, top: (LEAF.y + LEAF.h * POSTER_TOP_SHARE) * sy, w: DISPLAY_H * aspect, h: DISPLAY_H };
}

/** Both posters (below the characters), and one hit area each. A tap on one calls onPick with its body. */
export function addProloguePosters(scene: Phaser.Scene, onPick: (gender: BodyId) => void): { mark: (gender: BodyId) => void } {
  const outlines = {} as Record<BodyId, Phaser.GameObjects.Graphics>;
  for (const gender of ['male', 'female'] as BodyId[]) {
    const key = posterKey(gender);
    const have = scene.textures.exists(key);
    const frame = have ? scene.textures.get(key).getSourceImage() : null;
    const r = posterRect(gender, frame ? frame.width / frame.height : 0.73);
    const x0 = r.cx - r.w / 2;
    if (have) {
      // A very small shadow, then the flat, straight paper.
      scene.add.rectangle(r.cx + 1, r.top + 1.5, r.w, r.h, 0x000000, 0.3).setDepth(5.9);
      scene.add.image(r.cx, r.top, key).setOrigin(0.5, 0).setDisplaySize(r.w, r.h).setDepth(6);
      // The title on the plain orange at the top of the paper, in dark ink.
      scene.add
        .text(r.cx, r.top + r.h * 0.15, 'LAST SONG\nFESTIVAL', { fontFamily: FONT_BOLD, fontSize: '8px', color: INK, align: 'center', lineSpacing: 0 })
        .setOrigin(0.5)
        .setDepth(6.1);
    }
    // The chosen poster's thin light outline, shown once a poster is picked (the other one then reads as tappable).
    outlines[gender] = scene.add.graphics().setDepth(6.5).setVisible(false).lineStyle(1.5, 0xfff3c4, 1).strokeRect(x0 - 2, r.top - 2, r.w + 4, r.h + 4);
    const zone = scene.add.zone(r.cx, r.top + r.h / 2, Math.max(TAP_W, r.w), Math.max(TAP_H, r.h)).setDepth(7).setInteractive({ useHandCursor: true });
    zone.on('pointerup', () => onPick(gender));
  }
  return {
    mark: (gender) => {
      outlines.male.setVisible(gender === 'male');
      outlines.female.setVisible(gender === 'female');
    },
  };
}
