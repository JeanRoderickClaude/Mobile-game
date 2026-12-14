import Phaser from 'phaser';
import { CHARACTER_SCALE, CROWD_RADIUS, CROWD_SPEED_FACTOR, PLAYER_RADIUS, PLAYER_SPEED } from '../config';
import type { CrowdData, Point } from '../levels/types';
import { Character } from './Character';
import { commuterLook, randomProtestorLook, type PlayerLook } from './cosmetics';

interface Member {
  character: Character;
  look: PlayerLook;
  ox: number; // formation offset: across the path (marching) or world x (standing)
  oy: number; // back along the path (marching) or world y (standing)
  phase: number; // per-member wobble phase
}

const FADE_MS = 400;

/** Marching formation: members stand this far apart along the path, and up to this far either side of it. */
const ROW_GAP = 40;
const SIDE_OFFSET = 17;
const JITTER_ACROSS = 4;
const JITTER_ALONG = 6;
const WOBBLE_MARCH = 5;

/**
 * How far any part of a marching group of `size` can reach from its centre: the front or back row plus jitter and
 * wobble, a member's side offset, and a body. A crowd whose centre is this far outside the screen shows nothing.
 */
export function crowdReach(size: number): number {
  const along = ((Math.ceil(size / 2) - 1) / 2) * ROW_GAP + JITTER_ALONG + WOBBLE_MARCH;
  const across = SIDE_OFFSET + JITTER_ACROSS + WOBBLE_MARCH;
  return Math.hypot(along, across) + PLAYER_RADIUS;
}

/** Length of a polyline. */
function polyLength(points: Point[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return len;
}

export interface CrowdOptions {
  /** Walk the path once: at its end the group fades out, `done` turns true and it never restarts (Police mode's protestors). */
  once?: boolean;
  /** Draw the faint disc of the hiding radius (default true). */
  ground?: boolean;
  /** The level's size. A group walking its `exit` is removed once every member is fully outside this rect. */
  bounds?: { width: number; height: number };
  /**
   * A light band just inside the disc's edge (ART.legibility, painted levels that list it): `width` units wide at
   * `alpha` white, so the disc reads on light painted ground (a plaza) as well as on the dark road. Visual only.
   */
  edge?: { alpha: number; width: number };
}

/** A group walking its exit stretch out of the level: drawn only, with its own centre and formation heading. */
interface Leaver {
  members: Member[];
  /** Distance walked along the exit stretch (may run past its end until every member is outside). */
  d: number;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  formX: number;
  formY: number;
}

/**
 * A group of protestors the player can hide among. Marching groups walk
 * their path, walk out along their exit (or fade) at the end and restart after intervalMs. Standing
 * groups shuffle in place. Members are visual only: they block nothing.
 */
export class Crowd {
  readonly data: CrowdData;
  readonly radius: number;
  /** Group centre. */
  x: number;
  y: number;
  /** False while a marching group is between runs (also while it walks its entry: it counts for nothing then). */
  active = true;
  /** True while a marching group walks its `entry` stretch in from off screen. Drawn only: not active, no speed, hides nobody, pushes nothing. */
  entering = false;
  /** True while the group stands still: pushing a heavy barricade open (set by Barricades) or, in Police mode, pushing or queuing at a built barricade (set by PoliceScene). It does not advance and counts as standing still. */
  halted = false;
  /** A `once` group that has reached the end of its path. */
  done = false;
  /** Police mode: held for an arrest (set by knockDown, cleared by getUp). The group does not move at all. */
  frozen = false;
  /** A `once` group that walked its exit (or walkAway) out of the map and was destroyed. */
  gone = false;

  private members: Member[] = [];
  /** Crowds with an entry or exit: a second set of the same members, so a group can walk in while the last one still fades out or walks out at the end. */
  private spare: Member[] = [];
  /** The entry stretch with path[0] as its last point, its length, and the time it takes at the group's pace. */
  private entryPath: Point[] = [];
  private entryLen = 0;
  private entryMs = 0;
  /** The exit stretch with the path's last point as its first point, and its length. */
  private exitPath: Point[] = [];
  private exitLen = 0;
  /** The last group, walking its exit out of the level (null when none is). */
  private leaver: Leaver | null = null;
  private ground: Phaser.GameObjects.Arc;
  private pathSpeed = 0;
  private leg = 0; // index of the path point being walked toward
  private waitLeft = 0;
  private time = 0;
  private dirX = 0; // current walking direction of a marching group
  private dirY = -1;
  private formX = 0; // formation heading, turns toward dir so corners are rounded
  private formY = -1;

  constructor(private scene: Phaser.Scene, data: CrowdData, private options: CrowdOptions = {}) {
    this.data = data;
    this.radius = data.radius ?? CROWD_RADIUS;
    const origin: Point = data.type === 'marching' ? data.path[0] : data;
    this.x = origin.x;
    this.y = origin.y;

    // Faint disc showing where the player counts as inside the group.
    this.ground = scene.add.circle(this.x, this.y, this.radius, 0xffffff, 0.07).setDepth(4).setVisible(options.ground !== false);
    if (options.edge && options.ground !== false) this.addEdge(scene, options.edge);

    // Marching: a loose two-wide column, offsets in path space (ox across, oy
    // back from the centre). Standing: a sunflower blob with even spacing.
    const spacing = 15 * CHARACTER_SCALE;
    const rows = Math.ceil(data.size / 2);
    for (let i = 0; i < data.size; i++) {
      let ox: number;
      let oy: number;
      if (data.type === 'marching') {
        const row = Math.floor(i / 2);
        const single = i === data.size - 1 && data.size % 2 === 1;
        ox = (single ? 0 : i % 2 === 0 ? -1 : 1) * SIDE_OFFSET + Phaser.Math.FloatBetween(-JITTER_ACROSS, JITTER_ACROSS);
        oy = (row - (rows - 1) / 2) * ROW_GAP + Phaser.Math.FloatBetween(-JITTER_ALONG, JITTER_ALONG);
      } else {
        const r = spacing * Math.sqrt(i + 0.5) + Phaser.Math.FloatBetween(-4, 4);
        const a = i * 2.39996 + Phaser.Math.FloatBetween(-0.2, 0.2);
        ox = Math.cos(a) * r;
        oy = Math.sin(a) * r;
      }
      const look = data.kind === 'commuter' ? commuterLook() : randomProtestorLook();
      const character = new Character(scene, this.x, this.y, look, { baked: true }).setDepth(25);
      // Standing members face roughly toward the middle of the gathering.
      if (data.type === 'standing') character.rotation = Math.atan2(-oy, -ox) + Math.PI / 2 + Phaser.Math.FloatBetween(-0.6, 0.6);
      this.members.push({ character, look, ox, oy, phase: Phaser.Math.FloatBetween(0, Math.PI * 2) });
    }

    if (data.type === 'marching') {
      this.pathSpeed = data.speed ?? PLAYER_SPEED * CROWD_SPEED_FACTOR;
      this.leg = 1;
      const first = data.path[1];
      this.dirX = first.x - this.x;
      this.dirY = first.y - this.y;
      const len = Math.hypot(this.dirX, this.dirY) || 1;
      this.dirX /= len;
      this.dirY /= len;
      this.formX = this.dirX;
      this.formY = this.dirY;
      if (data.entry?.length) {
        this.entryPath = [...data.entry, data.path[0]];
        this.entryLen = polyLength(this.entryPath);
        this.entryMs = (this.entryLen / this.pathSpeed) * 1000;
      }
      if (data.exit?.length) {
        this.exitPath = [data.path[data.path.length - 1], ...data.exit];
        this.exitLen = polyLength(this.exitPath);
      }
      if (this.entryLen > 0 || this.exitLen > 0) {
        // The same members again (same looks, offsets and phases; no extra random draws), hidden until needed.
        this.spare = this.members.map((m) => ({ ...m, character: new Character(scene, this.x, this.y, m.look, { baked: true }).setDepth(25).setAlpha(0) }));
      }
      if ((data.delayMs ?? 0) > 0) this.despawn(data.delayMs!, false);
    }
    for (const m of this.members) m.character.setPosition(...this.slot(m, 0));
  }

  /** Current speed of the group in units per second (0 for standing or waiting groups). */
  get speed(): number {
    return this.data.type === 'marching' && this.active && !this.halted ? this.pathSpeed : 0;
  }

  /** Unit vector of the walking direction (marching groups). */
  get headingX(): number {
    return this.dirX;
  }

  get headingY(): number {
    return this.dirY;
  }

  contains(px: number, py: number): boolean {
    return this.active && Math.hypot(px - this.x, py - this.y) <= this.radius;
  }

  /**
   * The disc's light edge: a ring covering the last `width` units inside the disc, baked once per size into a canvas
   * texture (a stroked arc in WebGL shows seams where its segments overlap). It copies the disc's place, alpha and
   * visibility after every update (the disc's fades are tweens), so no code that moves or fades the disc needs to
   * know about it.
   */
  private addEdge(scene: Phaser.Scene, edge: { alpha: number; width: number }): void {
    addDiscEdge(scene, this.ground, this.radius, edge);
  }

  update(deltaMs: number): void {
    if (this.frozen) return;
    if (this.done) {
      // A finished `once` group may still be walking out (its exit, or walkAway): drawn only.
      if (this.leaver) {
        this.time += deltaMs;
        this.updateLeaver(deltaMs);
      }
      return;
    }
    this.time += deltaMs;
    if (this.leaver) this.updateLeaver(deltaMs);
    if (this.data.type === 'marching') this.updateMarch(deltaMs);
    if (!this.active && !this.entering) return;
    this.ground.setPosition(this.x, this.y);

    const marching = this.data.type === 'marching';
    if (marching) {
      const k = Math.min(1, (deltaMs / 1000) * 3);
      this.formX += (this.dirX - this.formX) * k;
      this.formY += (this.dirY - this.formY) * k;
      const len = Math.hypot(this.formX, this.formY) || 1;
      this.formX /= len;
      this.formY /= len;
    }
    // Members chase their formation spot with a little slack, so the group
    // stretches and rounds corners instead of moving as one rigid block.
    const maxStep = ((marching && !this.halted ? this.pathSpeed * 1.4 : 30) * deltaMs) / 1000;
    for (const m of this.members) {
      const [tx, ty] = this.slot(m, this.time / 1000);
      this.chase(m, tx, ty, maxStep, deltaMs, marching);
    }
  }

  /** Move a member toward its formation spot by at most maxStep, and turn it the way the group walks. */
  private chase(m: Member, tx: number, ty: number, maxStep: number, deltaMs: number, marching: boolean, dirX = this.dirX, dirY = this.dirY): void {
    const c = m.character;
    const dx = tx - c.x;
    const dy = ty - c.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.01) {
      const step = Math.min(dist, maxStep);
      c.x += (dx / dist) * step;
      c.y += (dy / dist) * step;
    }
    // Marching members face their path direction; standing ones only shuffle.
    if (marching) c.updateMotion(dirX, dirY, deltaMs);
    else c.updateMotion(0, 0, deltaMs, false);
  }

  /**
   * Walk the last group along the exit at the group's pace, at full opacity. Past the exit's end it keeps going the
   * same way until every member is fully outside the level, then it is hidden and the set is free again.
   */
  private updateLeaver(deltaMs: number): void {
    const l = this.leaver!;
    l.d += (this.pathSpeed * deltaMs) / 1000;
    const pts = this.exitPath;
    let d = l.d;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (seg <= 0) continue;
      if (d <= seg || i === pts.length - 1) {
        l.dirX = (b.x - a.x) / seg;
        l.dirY = (b.y - a.y) / seg;
        l.x = a.x + l.dirX * d;
        l.y = a.y + l.dirY * d;
        break;
      }
      d -= seg;
    }
    const k = Math.min(1, (deltaMs / 1000) * 3);
    l.formX += (l.dirX - l.formX) * k;
    l.formY += (l.dirY - l.formY) * k;
    const len = Math.hypot(l.formX, l.formY) || 1;
    l.formX /= len;
    l.formY /= len;
    const maxStep = (this.pathSpeed * 1.4 * deltaMs) / 1000;
    for (const m of l.members) {
      const [tx, ty] = this.slot(m, this.time / 1000, l.x, l.y, l.formX, l.formY);
      this.chase(m, tx, ty, maxStep, deltaMs, true, l.dirX, l.dirY);
    }
    if (l.d < this.exitLen) return;
    const b = this.options.bounds;
    if (b) {
      for (const m of l.members) {
        const r = m.character.getBounds();
        if (r.right > 0 && r.x < b.width && r.bottom > 0 && r.y < b.height) return;
      }
    }
    this.leaver = null;
    if (this.options.once) {
      this.destroy();
      this.gone = true;
      return;
    }
    for (const m of l.members) m.character.setAlpha(0);
  }

  /** World position a member is heading for at time t (seconds), around a centre and formation heading (this group's by default). */
  private slot(m: Member, t: number, cx = this.x, cy = this.y, formX = this.formX, formY = this.formY): [number, number] {
    const wobble = this.data.type === 'marching' ? WOBBLE_MARCH : 4;
    const wx = Math.sin(t * 1.3 + m.phase) * wobble;
    const wy = Math.cos(t * 0.9 + m.phase * 1.7) * wobble;
    if (this.data.type !== 'marching') return [cx + m.ox + wx, cy + m.oy + wy];
    // Across = heading rotated 90 degrees; back = minus heading.
    const ax = -formY;
    const ay = formX;
    return [cx + ax * m.ox - formX * m.oy + wx, cy + ay * m.ox - formY * m.oy + wy];
  }

  private updateMarch(deltaMs: number): void {
    if (this.data.type !== 'marching') return;
    if (!this.active) {
      this.waitLeft -= deltaMs;
      // Walk the entry so the group reaches path[0] exactly when it would have appeared there.
      if (this.entryLen > 0 && this.waitLeft <= this.entryMs) {
        if (!this.entering) this.beginEntry();
        this.walkEntry();
      }
      if (this.waitLeft <= 0) this.spawn();
      return;
    }
    const path = this.data.path;
    let step = this.halted ? 0 : (this.pathSpeed * deltaMs) / 1000;
    while (step > 0) {
      const goal = path[this.leg];
      const dx = goal.x - this.x;
      const dy = goal.y - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0) {
        this.dirX = dx / dist;
        this.dirY = dy / dist;
      }
      if (dist > step) {
        this.x += this.dirX * step;
        this.y += this.dirY * step;
        return;
      }
      this.x = goal.x;
      this.y = goal.y;
      step -= dist;
      if (this.leg === path.length - 1) {
        if (this.options.once && this.exitLen > 0) {
          // Police mode's breach: done now (the scene counts it), but the member walks on out of the map.
          this.done = true;
          this.active = false;
          this.startLeaver();
        } else if (this.options.once) this.finish();
        else if (this.exitLen > 0) this.leave();
        else this.despawn(this.data.intervalMs, true);
        return;
      }
      this.leg++;
    }
  }

  /** Police mode: every member falls to the ground (a quarter turn and a short slide sideways) and the group freezes. */
  knockDown(): void {
    this.frozen = true;
    for (const m of this.members) {
      const c = m.character;
      this.scene.tweens.add({ targets: c, rotation: c.rotation + Math.PI / 2, x: c.x - this.dirY * 9, y: c.y + this.dirX * 9, duration: 280, ease: 'Quad.easeIn' });
    }
  }

  /** Police mode: an arrest was cancelled; the members stand up and walk on. */
  getUp(): void {
    this.frozen = false;
    this.scene.tweens.killTweensOf(this.members.map((m) => m.character));
  }

  /** End of a `once` group: fade out, then destroy every object. */
  private finish(): void {
    this.active = false;
    this.done = true;
    const targets = [this.ground, ...this.members.map((m) => m.character)];
    this.scene.tweens.add({ targets, alpha: 0, duration: FADE_MS, onComplete: () => this.destroy() });
  }

  /** Removes the group's objects from the scene. */
  destroy(): void {
    const targets = [this.ground, ...this.members.map((m) => m.character), ...this.spare.map((m) => m.character)];
    this.scene.tweens.killTweensOf(targets);
    for (const o of targets) o.destroy();
    this.members = [];
    this.spare = [];
  }

  /** Hide the group (fading if fade is true) and start it again after waitMs. */
  private despawn(waitMs: number, fade: boolean): void {
    this.active = false;
    this.waitLeft = waitMs;
    const targets = [this.ground, ...this.members.map((m) => m.character)];
    // One tween per object, so starting the next entry (which takes over the ground) never stops the members' fade.
    if (fade) for (const o of targets) this.scene.tweens.add({ targets: o, alpha: 0, duration: FADE_MS });
    else for (const o of targets) o.setAlpha(0);
  }

  /**
   * End of the path for a crowd with an exit: the hiding disc fades and the repeat timer starts exactly as in despawn,
   * but the members walk on along the exit at full opacity (updateLeaver) instead of fading.
   */
  private leave(): void {
    this.active = false;
    this.waitLeft = this.data.type === 'marching' ? this.data.intervalMs : 0;
    this.scene.tweens.add({ targets: this.ground, alpha: 0, duration: FADE_MS });
    this.startLeaver();
    // With no entry, the next group still appears at path[0]: give it the other set now, so the leaving one is not moved.
    if (this.entryLen <= 0) [this.members, this.spare] = [this.spare, this.members];
  }

  /** Hand the current members to the leaver, which walks them along exitPath from the centre. */
  private startLeaver(): void {
    this.leaver = { members: this.members, d: 0, x: this.x, y: this.y, dirX: this.dirX, dirY: this.dirY, formX: this.formX, formY: this.formY };
  }

  /**
   * Police mode: an arrested `once` group stands up and walks `points` (from where it is) at `speed`, drawn only,
   * then on until every member is outside `bounds`, and is destroyed (`gone`). It is `done` from now on.
   */
  walkAway(points: Point[], speed: number): void {
    this.scene.tweens.killTweensOf(this.members.map((m) => m.character));
    this.frozen = false;
    this.halted = false;
    this.done = true;
    this.active = false;
    this.pathSpeed = speed;
    this.exitPath = [{ x: this.x, y: this.y }, ...points];
    this.exitLen = polyLength(this.exitPath);
    const [nx, ny] = [this.exitPath[1].x - this.x, this.exitPath[1].y - this.y];
    const len = Math.hypot(nx, ny) || 1;
    this.dirX = nx / len;
    this.dirY = ny / len;
    this.formX = this.dirX;
    this.formY = this.dirY;
    this.startLeaver();
  }

  /** Where the first member is drawn (Police mode's cuffs follow it), or the centre when there is none. */
  get lead(): Point {
    const m = (this.leaver?.members ?? this.members)[0];
    return m ? { x: m.character.x, y: m.character.y } : { x: this.x, y: this.y };
  }

  /** Start walking the entry: take the other set of members (the last set may still be fading at the end), fully opaque and off screen. */
  private beginEntry(): void {
    this.entering = true;
    [this.members, this.spare] = [this.spare, this.members];
    this.walkEntry();
    const [ax, ay] = [this.entryPath[1].x - this.entryPath[0].x, this.entryPath[1].y - this.entryPath[0].y];
    const len = Math.hypot(ax, ay) || 1;
    this.formX = ax / len;
    this.formY = ay / len;
    for (const m of this.members) {
      this.scene.tweens.killTweensOf(m.character);
      m.character.setAlpha(1).setPosition(...this.slot(m, this.time / 1000));
    }
    this.scene.tweens.killTweensOf(this.ground);
    this.ground.setAlpha(0);
  }

  /** Put the centre on the entry where the time left says: waitLeft at the group's pace before path[0]. */
  private walkEntry(): void {
    let d = Math.max(0, this.entryLen - (Math.max(0, this.waitLeft) * this.pathSpeed) / 1000);
    const pts = this.entryPath;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (seg <= 0) continue;
      if (d <= seg || i === pts.length - 1) {
        const k = Math.min(1, d / seg);
        this.dirX = (b.x - a.x) / seg;
        this.dirY = (b.y - a.y) / seg;
        this.x = a.x + (b.x - a.x) * k;
        this.y = a.y + (b.y - a.y) * k;
        return;
      }
      d -= seg;
    }
  }

  private spawn(): void {
    if (this.data.type !== 'marching') return;
    const start = this.data.path[0];
    this.x = start.x;
    this.y = start.y;
    this.leg = 1;
    this.active = true;
    this.halted = false;
    const first = this.data.path[1];
    const len = Math.hypot(first.x - start.x, first.y - start.y) || 1;
    this.dirX = (first.x - start.x) / len;
    this.dirY = (first.y - start.y) / len;
    if (this.entering) {
      // Walked in: the members are already here and visible; the formation rounds the corner on its own. Only the hiding disc fades in.
      this.entering = false;
      this.ground.setPosition(this.x, this.y);
      this.scene.tweens.add({ targets: this.ground, alpha: { from: 0, to: 1 }, duration: FADE_MS });
      return;
    }
    this.formX = this.dirX;
    this.formY = this.dirY;
    for (const m of this.members) m.character.setPosition(...this.slot(m, this.time / 1000));
    this.ground.setPosition(this.x, this.y);
    const targets = [this.ground, ...this.members.map((m) => m.character)];
    this.scene.tweens.killTweensOf(targets);
    this.scene.tweens.add({ targets, alpha: { from: 0, to: 1 }, duration: FADE_MS });
  }
}

/**
 * A hiding disc's light edge (ART.legibility's `discEdge`): a ring covering the last `width` units inside a disc of
 * `radius`, baked once per size into a canvas texture (a stroked arc in WebGL shows seams where its segments overlap).
 * It copies the disc's place, alpha and visibility after every update (the disc's fades are tweens), so no code that
 * moves or fades the disc needs to know about it. Used by crowds and by the bystanders' gathered group.
 */
export function addDiscEdge(scene: Phaser.Scene, disc: Phaser.GameObjects.Arc, radius: number, edge: { alpha: number; width: number }): void {
  const R = radius, res = 2;
  const key = `crowd-edge:${R}:${edge.width}:${edge.alpha}`;
  if (!scene.textures.exists(key)) {
    const size = Math.ceil(2 * R * res);
    const tex = scene.textures.createCanvas(key, size, size)!;
    const ctx = tex.getContext();
    ctx.strokeStyle = `rgba(255,255,255,${edge.alpha})`;
    ctx.lineWidth = edge.width * res;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, (R - edge.width / 2) * res, 0, Math.PI * 2);
    ctx.stroke();
    tex.refresh();
  }
  const ring = scene.add.image(disc.x, disc.y, key).setDisplaySize(2 * R, 2 * R).setDepth(4);
  const sync = () => ring.setPosition(disc.x, disc.y).setAlpha(disc.alpha).setVisible(disc.visible);
  sync();
  scene.events.on(Phaser.Scenes.Events.POST_UPDATE, sync);
  const stop = () => scene.events.off(Phaser.Scenes.Events.POST_UPDATE, sync);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, stop);
  disc.once(Phaser.GameObjects.Events.DESTROY, () => {
    stop();
    ring.destroy();
  });
}
