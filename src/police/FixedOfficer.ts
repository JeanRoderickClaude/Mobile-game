import Phaser from 'phaser';
import { POLICE_MODE } from '../config';
import { Character } from '../entities/Character';
import { DEFAULT_LOOK, type PlayerLook } from '../entities/cosmetics';
import type { Rect } from '../levels/types';

/** The look of every officer in Police mode, the player's included. */
export const OFFICER_LOOK: PlayerLook = { ...DEFAULT_LOOK, outfit: 'police-uniform', hat: 'police-cap', sign: 'none', hair: 'buzz' };

/**
 * An officer the player places in Police mode. He stands fixed on a 40 by 40
 * footprint (which blocks the player like a barricade) and arrests the nearest
 * protestor within OFFICER_ARREST_RANGE, one at a time, with a cooldown.
 * A faint ring shows his range while he is selected or the build outline is open.
 */
export class FixedOfficer {
  readonly rect: Rect;
  readonly x: number;
  readonly y: number;
  /** Ms until he can arrest again. */
  cooldown = 0;
  private body: Character;
  private ring: Phaser.GameObjects.Arc;

  constructor(scene: Phaser.Scene, rect: Rect) {
    this.rect = rect;
    this.x = rect.x + rect.width / 2;
    this.y = rect.y + rect.height / 2;
    this.ring = scene.add.circle(this.x, this.y, POLICE_MODE.OFFICER_ARREST_RANGE, 0x6fa8ff, 0.1).setStrokeStyle(2, 0x9cc4ff, 0.6).setDepth(5).setVisible(false);
    this.body = new Character(scene, this.x, this.y, OFFICER_LOOK, { baked: true }).setDepth(26);
  }

  setRingVisible(on: boolean): void {
    this.ring.setVisible(on);
  }

  /** Turns to face a point (the protestor he arrests). */
  face(px: number, py: number): void {
    this.body.rotation = Math.atan2(py - this.y, px - this.x) + Math.PI / 2;
  }

  hits(px: number, py: number, pad: number): boolean {
    return Math.abs(px - this.x) <= this.rect.width / 2 + pad && Math.abs(py - this.y) <= this.rect.height / 2 + pad;
  }
}
