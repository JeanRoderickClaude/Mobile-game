import Phaser from 'phaser';
import { DOSSIER_PICKUP_RADIUS, GAME_HEIGHT, GAME_WIDTH } from '../config';
import type { DossierData } from '../levels/types';
import { inkify } from './ink';

/** Above the noir layer (29), so the folders keep their colour on gray ground, and under Pip (30). */
const DEPTH = 29.6;
/** Edge icons: inset from the screen sides, the top (HUD) and the bottom (buttons). */
const EDGE = { side: 30, top: 130, bottom: 160 };

interface Item {
  data: DossierData;
  image: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Arc;
  icon: Phaser.GameObjects.Container;
  held: boolean;
}

/**
 * Chapter 7's dossiers: folders lying in the street, picked up by walking over them, in any order. Each pulses
 * gently above the gray look; off-screen ones get a folder icon with an arrow at the screen edge. A pickup lifts
 * the folder, flashes a ring and shows its label.
 */
export class Dossiers {
  private items: Item[] = [];
  readonly objects: Phaser.GameObjects.GameObject[] = [];

  constructor(private scene: Phaser.Scene, data: DossierData[]) {
    const key = folderTexture(scene);
    for (const d of data) {
      const glow = scene.add.circle(d.x, d.y, 26, 0xffe27a, 0.22).setDepth(DEPTH);
      const image = scene.add.image(d.x, d.y, key).setScale(0.5).setDepth(DEPTH + 0.05);
      scene.tweens.add({ targets: glow, scale: 1.35, alpha: 0.06, duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      scene.tweens.add({ targets: image, y: d.y - 3, duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      const arrow = scene.add.triangle(0, 0, 0, -7, 0, 7, 10, 0, 0xffe27a).setOrigin(0, 0.5);
      const bg = scene.add.circle(0, 0, 17, 0x1d1f2b, 0.8).setStrokeStyle(2, 0xffe27a, 0.9);
      const mini = scene.add.image(0, 0, key).setScale(0.3);
      const icon = scene.add.container(0, 0, [bg, mini, arrow]).setScrollFactor(0).setDepth(89).setVisible(false);
      this.items.push({ data: d, image, glow, icon, held: false });
      this.objects.push(glow, image);
    }
  }

  get total(): number {
    return this.items.length;
  }

  get held(): number {
    return this.items.filter((i) => i.held).length;
  }

  /** Labels of the files held, for tests. */
  get heldLabels(): string[] {
    return this.items.filter((i) => i.held).map((i) => i.data.label);
  }

  /** Picks up any folder Pip stands on; returns the one picked up this frame, or null. */
  update(px: number, py: number): DossierData | null {
    for (const it of this.items) {
      if (it.held || Math.hypot(it.data.x - px, it.data.y - py) > DOSSIER_PICKUP_RADIUS) continue;
      it.held = true;
      this.pickupEffect(it);
      return it.data;
    }
    return null;
  }

  /** Points an edge icon at every folder that is not held and not on screen. */
  drawGuides(view: Phaser.Geom.Rectangle): void {
    const cx = view.centerX;
    const cy = view.centerY;
    for (const it of this.items) {
      const { x, y } = it.data;
      const onScreen = x > view.x && x < view.right && y > view.y && y < view.bottom;
      it.icon.setVisible(!it.held && !onScreen);
      if (it.held || onScreen) continue;
      // From the screen centre toward the folder, clamped to an inset rectangle.
      const dx = x - cx;
      const dy = y - cy;
      const hw = GAME_WIDTH / 2 - EDGE.side;
      const top = GAME_HEIGHT / 2 - EDGE.top;
      const bottom = GAME_HEIGHT / 2 - EDGE.bottom;
      const k = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy < 0 ? top / -dy : dy > 0 ? bottom / dy : Infinity);
      const sx = GAME_WIDTH / 2 + dx * k;
      const sy = GAME_HEIGHT / 2 + dy * k;
      it.icon.setPosition(sx, sy);
      const arrow = it.icon.list[2] as Phaser.GameObjects.Triangle;
      const a = Math.atan2(dy, dx);
      arrow.setPosition(Math.cos(a) * 19, Math.sin(a) * 19).setRotation(a);
    }
  }

  private pickupEffect(it: Item): void {
    const s = this.scene;
    const { x, y, label } = it.data;
    s.tweens.killTweensOf([it.image, it.glow]);
    it.glow.destroy();
    s.tweens.add({ targets: it.image, y: y - 46, scale: 0.85, alpha: 0, duration: 520, ease: 'Cubic.easeOut', onComplete: () => it.image.destroy() });
    const ring = s.add.circle(x, y, 18).setStrokeStyle(4, 0xffe27a, 1).setDepth(DEPTH + 0.1);
    s.tweens.add({ targets: ring, scale: 3.2, alpha: 0, duration: 480, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
    const text = s.add
      .text(x, y - 40, label, { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '18px', color: '#ffe27a', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0.5)
      .setDepth(43);
    s.tweens.add({ targets: text, y: y - 90, alpha: 0, delay: 500, duration: 900, onComplete: () => text.destroy() });
    it.icon.destroy();
  }
}

/** A manila folder with papers and a red stamp, drawn once at four times the size it is shown in the street. */
function folderTexture(scene: Phaser.Scene): string {
  const key = 'dossier-folder';
  if (scene.textures.exists(key)) return key;
  const g = inkify(scene.make.graphics({}, false), 1.5);
  g.fillStyle(0xf4f1e6, 1).fillRect(-18, -20, 34, 30); // papers sticking out
  g.fillStyle(0xd9a94a, 1).fillRoundedRect(-24, -8, 14, 8, 2); // tab
  g.fillStyle(0xe8bd5c, 1).fillRoundedRect(-24, -14, 48, 34, 3); // folder
  g.fillStyle(0xc0392b, 1).fillRect(-14, -2, 28, 9); // CONFIDENTIAL stamp
  g.fillStyle(0xffffff, 1).fillRect(-10, 1, 20, 2.5);
  g.setScale(2);
  const dt = scene.textures.addDynamicTexture(key, 128, 112)!;
  dt.draw(g, 64, 52).render();
  g.destroy();
  return key;
}
