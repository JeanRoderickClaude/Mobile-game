import Phaser from 'phaser';
import { CHARACTER_SCALE, PLAYER_RADIUS, POLICE_MODE } from '../config';
import { Character } from '../entities/Character';
import { DEFAULT_LOOK, type PlayerLook } from '../entities/cosmetics';
import type { Crowd } from '../entities/Crowd';
import type { Rect } from '../levels/types';
import { slideAxis } from '../systems/geometry';
import type { Barricade } from './Barricade';

/** The look of every officer in Police mode, the player's included. */
export const OFFICER_LOOK: PlayerLook = { ...DEFAULT_LOOK, outfit: 'police-uniform', hat: 'police-cap', sign: 'none', hair: 'buzz' };

/**
 * A protestor an officer could not reach: where the protestor stood when he
 * was tried, the barricades in the way, and (only when no barricade was in the
 * way, so a wall or car blocked him) the time the fallback delay ends.
 */
export interface Unreachable {
  x: number;
  y: number;
  bars: Barricade[];
  until: number;
}

/** home: standing on his spot, facing the street; going: walking to a protestor; arresting: kneeling beside him; returning: walking home. */
export type OfficerState = 'home' | 'going' | 'arresting' | 'returning';

/**
 * An officer the player places in Police mode. His home is the 40 by 40
 * footprint where he was placed (kept free of other builds). At home he picks
 * the nearest free protestor within OFFICER_ARREST_RANGE, walks to him at
 * OFFICER_WALK_SPEED with the player's wall and barricade collision, kneels
 * and cuffs him for ARREST_DURATION (run by PoliceScene), then walks home and
 * faces the street. A faint ring shows his range around his home while he is
 * selected or the build outline is open.
 */
export class FixedOfficer {
  /** His home footprint. */
  readonly rect: Rect;
  readonly homeX: number;
  readonly homeY: number;
  x: number;
  y: number;
  state: OfficerState = 'home';
  /** The protestor he walks to or arrests. */
  target: Crowd | null = null;
  /** Ms he has been (nearly) unable to move while walking. */
  stuckMs = 0;
  /** Protestors he could not reach (blocked and out of arrestReach), with what must change before he tries them again. */
  readonly unreachable = new Map<Crowd, Unreachable>();
  private body: Character;
  private ring: Phaser.GameObjects.Arc;
  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene, rect: Rect, range: number = POLICE_MODE.OFFICER_ARREST_RANGE) {
    this.scene = scene;
    this.rect = rect;
    this.homeX = this.x = rect.x + rect.width / 2;
    this.homeY = this.y = rect.y + rect.height / 2;
    this.ring = scene.add.circle(this.homeX, this.homeY, range, 0x6fa8ff, 0.1).setStrokeStyle(2, 0x9cc4ff, 0.6).setDepth(5).setVisible(false);
    this.body = new Character(scene, this.x, this.y, OFFICER_LOOK, { baked: true }).setDepth(26);
  }

  /** The arrest ring's radius (OFFICER_ARREST_RANGE, more with Longer reach). */
  setRange(range: number): void {
    this.ring.setRadius(range);
  }

  setRingVisible(on: boolean): void {
    this.ring.setVisible(on);
  }

  /** Turns to face a point (the protestor he arrests). */
  face(px: number, py: number): void {
    this.body.rotation = Math.atan2(py - this.y, px - this.x) + Math.PI / 2;
  }

  /** Faces up the street, toward the entrance the protestors come from. */
  faceStreet(): void {
    this.body.rotation = 0;
  }

  get rotation(): number {
    return this.body.rotation;
  }

  /** Kneeling (a little smaller) while he cuffs someone. */
  kneel(on: boolean): void {
    this.scene.tweens.add({ targets: this.body, scale: CHARACTER_SCALE * (on ? 0.82 : 1), duration: 160 });
  }

  /**
   * One step toward (tx, ty) at OFFICER_WALK_SPEED, each axis on its own so he
   * slides along walls and barricades. Counts stuckMs while he moves less than
   * a quarter of the step. Returns the distance left to the point.
   */
  walk(tx: number, ty: number, dt: number, blockers: Rect[], width: number, height: number): number {
    const d = Math.hypot(tx - this.x, ty - this.y);
    if (d < 0.5) return d;
    const step = Math.min(d, (POLICE_MODE.OFFICER_WALK_SPEED * dt) / 1000);
    const dx = (tx - this.x) / d;
    const dy = (ty - this.y) / d;
    const nx = slideAxis(this.x, this.y, this.x + dx * step, this.y, 'x', PLAYER_RADIUS, blockers, width, height);
    const ny = slideAxis(nx, this.y, nx, this.y + dy * step, 'y', PLAYER_RADIUS, blockers, width, height);
    const moved = Math.hypot(nx - this.x, ny - this.y);
    this.stuckMs = moved < step * 0.25 ? this.stuckMs + dt : 0;
    this.x = nx;
    this.y = ny;
    this.body.setPosition(nx, ny);
    if (moved > 0.01) this.body.updateMotion(dx, dy, dt);
    return Math.hypot(tx - nx, ty - ny);
  }

  /** Puts him back on his spot (used when he cannot walk home), with a short fade. */
  jumpHome(): void {
    this.scene.tweens.add({
      targets: this.body,
      alpha: 0,
      duration: 150,
      yoyo: true,
      onYoyo: () => {
        this.x = this.homeX;
        this.y = this.homeY;
        this.body.setPosition(this.x, this.y);
      },
    });
    this.x = this.homeX;
    this.y = this.homeY;
  }

  hits(px: number, py: number, pad: number): boolean {
    return Math.abs(px - this.x) <= this.rect.width / 2 + pad && Math.abs(py - this.y) <= this.rect.height / 2 + pad;
  }
}
