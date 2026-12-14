import Phaser from 'phaser';
import { CAMERAS } from '../config';
import type { CameraData, Rect } from '../levels/types';
import { angleDiff, castRay, hasLineOfSight } from '../systems/geometry';
import { inkify } from './ink';

/** Cone colours: cyan by default (officers' cones are pale yellow), toward red as the meter fills. */
const CONE_COLOR = 0x39d4ff;
const CONE_ALERT = 0xff3b3b;
const LAMP = { idle: 0x45e07a, filling: 0xffb02e, alarm: 0xff3030 };
/** Depth of the cone, body and lamp: above the noir layer (29) so the cyan survives the gray look, under Pip (30). */
export const CAMERA_DEPTH = 29.5;

/**
 * A security camera on a wall (chapter 7). Its cone sweeps between two angles at a fixed speed, pausing at
 * each end, and is blocked by walls by the same rule as an officer's. It never catches anyone: GameScene fills
 * its meter while it sees Pip (not while he is hidden in a crowd) and, when the meter is full, calls alarm(),
 * which blinks the camera, and sends the nearest guards to the spot.
 */
export class SecurityCamera {
  readonly data: CameraData;
  readonly x: number;
  readonly y: number;
  readonly range: number;
  facing: number;
  /** 0..1: continuous sight fills it; GameScene owns the rates. */
  meter = 0;
  /** Alarms this camera raised in the run (read by the balance tools). */
  alarms = 0;
  private readonly from: number;
  private readonly span: number; // clockwise, radians, from "from" to "to"
  private readonly halfAngle: number;
  private readonly pauseMs: number;
  private u: number; // position along the sweep, 0..1
  private dir = 1;
  private pauseLeft = 0;
  private blinkLeft = 0;
  private cone: Phaser.GameObjects.Graphics;
  private coneKey = '';
  private body: Phaser.GameObjects.Image;
  private lamp: Phaser.GameObjects.Arc;
  private lampKey = '';
  readonly objects: Phaser.GameObjects.GameObject[];

  /**
   * `coneAlpha` multiplies the cone's fill and scan arc alpha (ART.legibility, painted levels that list it): on a light
   * painted plaza the thin cyan fill reads weaker than on the drawn dark road. 1 (the default) is the drawn look.
   */
  constructor(scene: Phaser.Scene, data: CameraData, private coneAlpha = 1) {
    this.data = data;
    this.x = data.x;
    this.y = data.y;
    this.range = data.range ?? CAMERAS.range;
    this.halfAngle = Phaser.Math.DegToRad(data.angle ?? CAMERAS.angle) / 2;
    this.pauseMs = data.pauseMs ?? CAMERAS.pauseMs;
    this.from = Phaser.Math.DegToRad(data.from);
    let span = Phaser.Math.DegToRad(data.to - data.from) % (Math.PI * 2);
    if (span < 0) span += Math.PI * 2;
    this.span = span;
    this.u = Phaser.Math.Clamp(data.phase ?? 0, 0, 1);
    this.facing = this.from + this.span * this.u;

    this.cone = scene.add.graphics().setDepth(CAMERA_DEPTH);
    const mount = scene.add.image(this.x, this.y, mountTexture(scene)).setDepth(CAMERA_DEPTH + 0.1);
    mount.rotation = { left: Math.PI, right: 0, top: -Math.PI / 2, bottom: Math.PI / 2 }[data.wall];
    // The lens (local 11, 0 in the texture, which is drawn with its body origin 16 units in) sits on (x, y).
    this.body = scene.add.image(this.x, this.y, bodyTexture(scene)).setOrigin(27 / 40, 0.5).setDepth(CAMERA_DEPTH + 0.2);
    this.lamp = scene.add.circle(this.x, this.y, 3, LAMP.idle).setDepth(CAMERA_DEPTH + 0.3);
    this.objects = [this.cone, mount, this.body, this.lamp];
    this.sync(0);
  }

  /** Blinking after an alarm: the camera stands still and its meter cannot fill. */
  get blinking(): boolean {
    return this.blinkLeft > 0;
  }

  /** Sweeps the cone (sweepRad radians per second), or counts down the blink. */
  update(deltaMs: number, sweepRad: number): void {
    if (this.blinkLeft > 0) {
      this.blinkLeft -= deltaMs;
    } else if (this.span > 0) {
      if (this.pauseLeft > 0) {
        this.pauseLeft -= deltaMs;
      } else {
        this.u += (this.dir * sweepRad * deltaMs) / 1000 / this.span;
        if (this.u >= 1 || this.u <= 0) {
          this.u = Phaser.Math.Clamp(this.u, 0, 1);
          this.dir = -this.dir;
          this.pauseLeft = this.pauseMs;
        }
      }
      this.facing = this.from + this.span * this.u;
    }
    this.sync(deltaMs);
  }

  /** True when (px, py) is inside the cone and no wall is in the way (the officers' rule, without the night range). */
  sees(px: number, py: number, blockers: Rect[]): boolean {
    if (this.blinkLeft > 0) return false;
    const dx = px - this.x;
    const dy = py - this.y;
    if (dx * dx + dy * dy > this.range * this.range) return false;
    if (Math.abs(angleDiff(Math.atan2(dy, dx), this.facing)) > this.halfAngle) return false;
    return hasLineOfSight(this.x, this.y, px, py, blockers);
  }

  /** The meter filled: blink for CAMERAS.blinkMs. */
  alarm(): void {
    this.alarms++;
    this.meter = 0;
    this.blinkLeft = CAMERAS.blinkMs;
    this.pauseLeft = 0;
  }

  /** True when the cone's reach overlaps the rectangle (the camera's view of the world). */
  near(view: Phaser.Geom.Rectangle): boolean {
    return this.x + this.range > view.x && this.x - this.range < view.right && this.y + this.range > view.y && this.y - this.range < view.bottom;
  }

  /** Draws the cone, clipped by walls; skipped while it is off screen and redrawn only when it changed. */
  drawCone(blockers: Rect[], view: Phaser.Geom.Rectangle): void {
    if (!this.near(view)) {
      if (this.coneKey !== 'off') {
        this.coneKey = 'off';
        this.cone.clear();
      }
      return;
    }
    const flash = this.blinkLeft > 0 ? Math.floor(this.blinkLeft / 160) % 2 : -1;
    const key = `${this.facing.toFixed(4)}|${this.meter.toFixed(2)}|${flash}`;
    if (key === this.coneKey) return;
    this.coneKey = key;
    const g = this.cone.clear();
    const alert = flash >= 0 ? 1 : this.meter;
    const c = Phaser.Display.Color.Interpolate.ColorWithColor(Phaser.Display.Color.ValueToColor(CONE_COLOR), Phaser.Display.Color.ValueToColor(CONE_ALERT), 100, Math.round(alert * 100));
    const color = Phaser.Display.Color.GetColor(c.r, c.g, c.b);
    const rays = CAMERAS.rays;
    const start = this.facing - this.halfAngle;
    const step = (this.halfAngle * 2) / rays;
    const pts: number[] = [];
    for (let i = 0; i <= rays; i++) {
      const a = start + step * i;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const d = castRay(this.x, this.y, dx, dy, this.range, blockers);
      pts.push(this.x + dx * d, this.y + dy * d);
    }
    // A thin fill with a crisp outline and scan lines across it: officers' cones are a soft yellow fill with no edge.
    // coneAlpha (painted level 7) strengthens the sweep; the cap keeps the alarm flash at the drawn look's 0.30.
    const fillAlpha = Math.min(0.3, (flash === 0 ? 0.08 : 0.14 + alert * 0.16) * this.coneAlpha);
    g.fillStyle(color, fillAlpha);
    g.beginPath();
    g.moveTo(this.x, this.y);
    for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
    g.fillPath();
    g.lineStyle(2, color, flash === 0 ? 0.35 : 0.85);
    g.strokePath();
    // Two scan arcs at a third and two thirds of the reach, cut where the walls cut the cone.
    g.lineStyle(1.5, color, Math.min(1, 0.45 * this.coneAlpha));
    for (const f of [0.38, 0.7]) {
      g.beginPath();
      let pen = false;
      for (let i = 0; i <= rays; i++) {
        const px = pts[i * 2] - this.x;
        const py = pts[i * 2 + 1] - this.y;
        const d = Math.hypot(px, py);
        const r = this.range * f;
        if (d + 0.5 < r) {
          pen = false;
          continue;
        }
        const a = start + step * i;
        const x = this.x + Math.cos(a) * r;
        const y = this.y + Math.sin(a) * r;
        if (pen) g.lineTo(x, y);
        else g.moveTo(x, y);
        pen = true;
      }
      g.strokePath();
    }
  }

  private sync(_deltaMs: number): void {
    this.body.rotation = this.facing;
    // The lamp sits on top of the housing, behind the lens.
    const lx = this.x - Math.cos(this.facing) * 12;
    const ly = this.y - Math.sin(this.facing) * 12;
    const state = this.blinkLeft > 0 ? (Math.floor(this.blinkLeft / 160) % 2 ? 'alarm' : 'off') : this.meter > 0 ? 'filling' : 'idle';
    this.lamp.setPosition(lx, ly);
    if (state !== this.lampKey) {
      this.lampKey = state;
      if (state === 'off') this.lamp.setFillStyle(0x3a1010, 1);
      else this.lamp.setFillStyle(LAMP[state as keyof typeof LAMP], 1);
      this.lamp.setRadius(state === 'alarm' ? 4.5 : 3);
    }
  }
}

/** The camera's housing, drawn once: a box pointing east (rotated to the facing), with the lens at its front. */
function bodyTexture(scene: Phaser.Scene): string {
  const key = 'camera-body';
  if (scene.textures.exists(key)) return key;
  const res = 2;
  const g = inkify(scene.make.graphics({}, false), 1.25);
  g.fillStyle(0xe6e8ec, 1).fillRoundedRect(-10, -7, 22, 14, 3);
  g.fillStyle(0x4b5160, 1).fillRect(-10, -7, 5, 14);
  g.fillStyle(0x1b1e26, 1).fillCircle(11, 0, 5);
  g.fillStyle(0x6fd8ff, 1).fillCircle(11, 0, 2.2);
  g.setScale(res);
  const dt = scene.textures.addDynamicTexture(key, 40 * res, 24 * res)!;
  dt.draw(g, 16 * res, 12 * res).render();
  g.destroy();
  return key;
}

/** The bracket from the lens back to the wall, drawn once pointing east (toward a wall on the right). */
function mountTexture(scene: Phaser.Scene): string {
  const key = 'camera-mount';
  if (scene.textures.exists(key)) return key;
  const res = 2;
  const g = inkify(scene.make.graphics({}, false), 1.25);
  g.fillStyle(0x5b6170, 1).fillRect(0, -2.5, 14, 5);
  g.fillStyle(0x3a3f4b, 1).fillRect(12, -8, 6, 16);
  g.setScale(res);
  const dt = scene.textures.addDynamicTexture(key, 40 * res, 24 * res)!;
  dt.draw(g, 20 * res, 12 * res).render();
  g.destroy();
  return key;
}
