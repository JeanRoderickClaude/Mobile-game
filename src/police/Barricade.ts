import Phaser from 'phaser';
import { POLICE_MODE } from '../config';
import type { Rect } from '../levels/types';
import { Bar } from '../ui/bar';

const WOOD = 0xd98b3a;
const STRIPE = 0xf4f4f4;
const DARK = 0x3a2412;

/**
 * A barricade the player builds in Police mode (not chapter 6's moving bars).
 * A fixed rect that blocks the officer like a wall. Protestors do not plan
 * around it: PoliceScene stops any protestor whose next step would enter it,
 * and every protestor pushing it takes PUSH_DAMAGE_PER_SEC off its hit points.
 * Damage shows as cracks (redrawn only when the crack stage changes) and a
 * shrinking bar above it; at 0 it breaks apart and is removed.
 */
export class Barricade {
  readonly rect: Rect;
  /** Hit points when whole: BARRICADE_HP, or more with Reinforced barricades (setMaxHp). */
  maxHp: number;
  hp: number;
  /** Protestors pushing it this frame (set by PoliceScene). */
  pushers = 0;
  private g: Phaser.GameObjects.Graphics;
  private bar: Bar;
  private cracks = -1;
  private shake = 0;

  constructor(private scene: Phaser.Scene, rect: Rect, maxHp: number = POLICE_MODE.BARRICADE_HP) {
    this.rect = rect;
    this.maxHp = this.hp = maxHp;
    this.g = scene.add.graphics().setDepth(12);
    this.g.setPosition(rect.x, rect.y);
    this.bar = new Bar(scene, 27); // above the protestors (25), so a queue never hides it
    this.draw();
  }

  get broken(): boolean {
    return this.hp <= 0;
  }

  get damaged(): boolean {
    return this.hp < this.maxHp;
  }

  /** Gives back hit points (the player's Repair), up to maxHp; the cracks and bar update at once. */
  repair(amount: number): void {
    if (this.broken) return;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    this.draw();
  }

  /** A new maximum (Reinforced barricades): the damage taken stays the same share of the whole, so the bar and cracks do not change. */
  setMaxHp(maxHp: number): void {
    if (this.broken) return;
    this.hp = (this.hp / this.maxHp) * maxHp;
    this.maxHp = maxHp;
    this.draw();
  }

  /** Applies this frame's pushing; returns true when it broke. */
  update(dt: number): boolean {
    if (this.pushers > 0) {
      this.hp -= (POLICE_MODE.PUSH_DAMAGE_PER_SEC * this.pushers * dt) / 1000;
      this.shake += dt;
    }
    // A small jolt while it is being pushed, so the player sees which one is under pressure.
    const jolt = this.pushers > 0 ? Math.sin(this.shake / 35) * 1.5 : 0;
    this.g.setPosition(this.rect.x + jolt, this.rect.y);
    if (this.hp <= 0) {
      this.hp = 0;
      this.breakApart();
      return true;
    }
    this.draw();
    return false;
  }

  /** Redraws the planks only when the crack stage changes; the health bar is two images. */
  private draw(): void {
    const frac = this.hp / this.maxHp;
    const { width: w, height: h, x, y } = this.rect;
    this.bar.place(x + w / 2 - 30, y - 12, 60, 6, 2, frac, frac > 0.5 ? 0x5fd35f : frac > 0.25 ? 0xffd23f : 0xff5a4a);
    const stage = frac > 0.75 ? 0 : frac > 0.5 ? 1 : frac > 0.25 ? 2 : 3;
    if (stage === this.cracks) return;
    this.cracks = stage;
    const g = this.g.clear();
    g.fillStyle(DARK, 1).fillRect(-2, -2, w + 4, h + 4);
    g.fillStyle(WOOD, 1).fillRect(0, 0, w, h);
    // Diagonal warning stripes.
    g.fillStyle(STRIPE, 1);
    for (let sx = 6; sx < w - 6; sx += 22) g.fillTriangle(sx, h, sx + 10, h, sx + 16, 0).fillTriangle(sx, h, sx + 6, 0, sx + 16, 0);
    // Legs at both ends.
    g.fillStyle(DARK, 1).fillRect(4, h - 3, 8, 5).fillRect(w - 12, h - 3, 8, 5);
    // Cracks: more and longer zigzags at each stage.
    g.lineStyle(2, DARK, 1);
    const spots = [0.22, 0.7, 0.45, 0.9, 0.1, 0.58];
    for (let i = 0; i < stage * 2; i++) {
      const cx = spots[i] * w;
      g.beginPath();
      g.moveTo(cx, 0);
      g.lineTo(cx + 5, h * 0.35);
      g.lineTo(cx - 3, h * 0.65);
      g.lineTo(cx + 4 + stage, h);
      g.strokePath();
    }
  }

  /** Short break animation: planks fly apart and fade, then everything is destroyed. */
  private breakApart(): void {
    const { x, y, width: w, height: h } = this.rect;
    this.g.destroy();
    for (const o of this.bar.objects) o.destroy();
    for (let i = 0; i < 7; i++) {
      const px = x + ((i + 0.5) / 7) * w;
      const piece = this.scene.add.rectangle(px, y + h / 2, w / 7 - 2, h * 0.6, i % 2 ? STRIPE : WOOD).setStrokeStyle(1.5, DARK).setDepth(12);
      this.scene.tweens.add({
        targets: piece,
        x: px + Phaser.Math.FloatBetween(-30, 30),
        y: y + h / 2 + Phaser.Math.FloatBetween(-28, 28),
        angle: Phaser.Math.FloatBetween(-160, 160),
        alpha: 0,
        duration: 420,
        ease: 'Quad.easeOut',
        onComplete: () => piece.destroy(),
      });
    }
  }
}
