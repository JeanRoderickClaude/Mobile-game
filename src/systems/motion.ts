import Phaser from 'phaser';
import { MOTION } from '../config';

/**
 * Shared top-down figure motion: bob, sway, lean, squash and breath for every walking figure, on one clock.
 *
 * Visual only. A figure is read (its position) and posed (its inner images), never moved: the driver measures
 * how far the figure's position changed since the last frame and derives its speed, heading and turn rate from
 * that, so no game code has to report anything and no position, hit box or timing changes. The pose is applied
 * by the figure to its inner image or child layers, never to its container, because falls, getting up, facing
 * and kneeling tween the container's rotation and scale.
 *
 * Each figure gets a phase from its registration index (a golden-ratio sequence), never from Phaser.Math random:
 * crowd offsets draw from that sequence and the balance tools depend on it repeating exactly.
 *
 * The driver runs once per frame per scene, on the scene's POST_UPDATE (after the scene's own update and its
 * tweens), so every figure has moved by then.
 */

/** What a figure is told to show this frame. Identity is sx 1, sy 1, rot 0, swing 0, move 0. */
export interface Pose {
  /** Scale across the facing (x) and along it (y), in the figure's local space. */
  sx: number;
  sy: number;
  /** Extra rotation in radians (sway and lean), about the figure's centre. */
  rot: number;
  /** Hand swing along the facing, in units (Pip and Tom). */
  swing: number;
  /** 0 standing, 1 walking, blended. */
  move: number;
}

export interface Figure {
  /** The figure's position in the world (read only). */
  motionX(): number;
  motionY(): number;
  /** False skips the figure (hidden, faded out, destroyed); it is re-measured from scratch when it returns. */
  motionActive(): boolean;
  applyPose(pose: Pose): void;
}

interface State {
  figure: Figure;
  init: boolean;
  lastX: number;
  lastY: number;
  vx: number;
  vy: number;
  heading: number;
  hasHeading: boolean;
  lean: number;
  move: number;
  moving: boolean;
  squashMs: number;
  stride: number;
  breathPhase: number;
}

export const IDENTITY: Readonly<Pose> = { sx: 1, sy: 1, rot: 0, swing: 0, move: 0 };

const GOLDEN = 0.6180339887498949;
let registered = 0;

class Driver {
  private states = new Map<Figure, State>();
  private clock = 0;
  private wasEnabled = true;
  private pose: Pose = { ...IDENTITY };

  constructor(scene: Phaser.Scene) {
    scene.events.on(Phaser.Scenes.Events.POST_UPDATE, this.tick, this);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      scene.events.off(Phaser.Scenes.Events.POST_UPDATE, this.tick, this);
      this.states.clear();
      drivers.delete(scene);
    });
  }

  add(figure: Figure): void {
    const phase = (registered++ * GOLDEN) % 1;
    this.states.set(figure, {
      figure, init: false, lastX: 0, lastY: 0, vx: 0, vy: 0, heading: 0, hasHeading: false, lean: 0, move: 0,
      moving: false, squashMs: MOTION.squashMs, stride: phase * Math.PI * 2, breathPhase: phase * Math.PI * 2,
    });
  }

  remove(figure: Figure): void {
    this.states.delete(figure);
  }

  private tick(_time: number, delta: number): void {
    if (!MOTION.enabled) {
      // Switched off at run time: put every figure back to its plain look once.
      if (this.wasEnabled) for (const s of this.states.values()) if (s.figure.motionActive()) s.figure.applyPose(IDENTITY);
      this.wasEnabled = false;
      for (const s of this.states.values()) s.init = false;
      return;
    }
    this.wasEnabled = true;
    const dtMs = Math.min(delta, 50);
    if (dtMs <= 0) return;
    const dt = dtMs / 1000;
    this.clock += dtMs;
    const M = MOTION;
    const kVel = 1 - Math.exp(-dtMs / M.velSmoothMs);
    const kLean = 1 - Math.exp(-dtMs / M.leanSmoothMs);
    const blend = dtMs / M.moveBlendMs;
    const swayRad = Phaser.Math.DegToRad(M.swayDeg);
    const leanMax = Phaser.Math.DegToRad(M.leanMaxDeg);
    const breathW = (Math.PI * 2) / M.breathMs;
    const p = this.pose;
    for (const s of this.states.values()) {
      const f = s.figure;
      if (!f.motionActive()) {
        s.init = false;
        continue;
      }
      const x = f.motionX();
      const y = f.motionY();
      if (!s.init) {
        s.init = true;
        s.lastX = x;
        s.lastY = y;
        s.vx = s.vy = 0;
        s.hasHeading = false;
      }
      let dx = x - s.lastX;
      let dy = y - s.lastY;
      s.lastX = x;
      s.lastY = y;
      if (Math.hypot(dx, dy) > M.teleport) dx = dy = 0;
      s.vx += (dx / dt - s.vx) * kVel;
      s.vy += (dy / dt - s.vy) * kVel;
      const speed = Math.hypot(s.vx, s.vy);
      if (!s.moving && speed > M.startSpeed) {
        s.moving = true;
        s.squashMs = 0;
      } else if (s.moving && speed < M.stopSpeed) {
        s.moving = false;
        s.squashMs = 0;
      }
      s.squashMs += dtMs;
      s.move = Phaser.Math.Clamp(s.move + (s.moving ? blend : -blend), 0, 1);
      // Turn rate from the heading of the smoothed velocity.
      let turn = 0;
      if (speed > M.startSpeed) {
        const h = Math.atan2(s.vy, s.vx);
        if (s.hasHeading) turn = Phaser.Math.Angle.Wrap(h - s.heading) / dt;
        s.heading = h;
        s.hasHeading = true;
      } else {
        s.hasHeading = false;
      }
      const leanTarget = Phaser.Math.Clamp(turn * M.leanFactor, -leanMax, leanMax) * s.move;
      s.lean += (leanTarget - s.lean) * kLean;
      if (s.moving) s.stride += (Math.PI * 2 * speed * dt) / (M.strideBase + M.strideGain * speed);
      s.stride %= Math.PI * 4;
      const t = Phaser.Math.Clamp((speed - M.bobSlowSpeed) / (M.bobFastSpeed - M.bobSlowSpeed), 0, 1);
      const bobAmp = M.bobMin + (M.bobMax - M.bobMin) * t;
      // Two steps (two bobs) per stride; the sway swings to one side on one step and the other on the next.
      const step = 0.5 - 0.5 * Math.cos(2 * s.stride);
      const bob = 1 + bobAmp * step * s.move;
      const breath = 1 + M.breathAmount * (0.5 - 0.5 * Math.cos(this.clock * breathW + s.breathPhase)) * (1 - s.move);
      const squash = s.squashMs < M.squashMs ? Math.sin((Math.PI * s.squashMs) / M.squashMs) * M.squashAmount : 0;
      const side = Math.sin(s.stride);
      p.sx = bob * breath * (1 + squash);
      p.sy = bob * breath * (1 - squash);
      p.rot = side * swayRad * s.move + s.lean;
      p.swing = side * M.handSwing * s.move;
      p.move = s.move;
      f.applyPose(p);
    }
  }
}

const drivers = new Map<Phaser.Scene, Driver>();

/** Adds a figure to its scene's motion driver (made on first use). Returns a function that takes it off again. */
export function addFigure(scene: Phaser.Scene, figure: Figure): () => void {
  let d = drivers.get(scene);
  if (!d) {
    d = new Driver(scene);
    drivers.set(scene, d);
  }
  d.add(figure);
  const driver = d;
  return () => driver.remove(figure);
}
