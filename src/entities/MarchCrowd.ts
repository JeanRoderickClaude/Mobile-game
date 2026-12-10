import Phaser from 'phaser';
import { CHARACTER_SCALE, CROWD_RADIUS, GATHER_MIN, HIDE_SPEED_FLOOR, HIDE_SPEED_MARGIN, MARCH, MARCH_SPEED } from '../config';
import type { Point, Rect } from '../levels/types';
import { overlaps } from '../systems/geometry';
import type { NavGrid } from '../systems/nav';
import { Character } from './Character';
import { randomProtestorLook, type PlayerLook } from './cosmetics';

/** Depth of the march: above the gray layer (29), under Pip (30), so marchers stay in colour. */
const DEPTH = 29.45;
/** A drawn marcher reaches this far from his centre (baked texture -32..32 at CHARACTER_SCALE), so he is out of view past it. */
const REACH = 32 * CHARACTER_SCALE + 4;

export interface Marcher {
  ch: Character;
  /** march: following Pip. down: lying while an officer cuffs him. leaving: cuffed, walking off the level. */
  state: 'march' | 'down' | 'leaving';
  /** Ma Ruby: walks with the march, is never cuffed and does not count. */
  ally: boolean;
  /** An officer is walking to him or cuffing him. */
  claimed: boolean;
  jitterBack: number;
  jitterSide: number;
  path: Point[];
  repathLeft: number;
  /** Leaving: the route to the level's edge, then the way out past it. */
  exit: Point[];
  outX: number;
  outY: number;
  /** Leaving: ms left standing up before he walks. */
  standLeft: number;
}

/**
 * The march of chapter 8: a crowd that follows Pip. Pip leaves a trail of points as he walks; every marcher has a
 * spot in rows of MARCH.columns behind him along that trail (a loose formation, with a small random offset each) and
 * walks to it at up to MARCH_SPEED, straight when the line is clear and on the navigation grid when it is not, sliding
 * along walls and closed bars (the grid counts closed bars, so a marcher behind one waits). Pip at full speed (170)
 * outruns them. While Pip walks at or below MARCH_SPEED (smoothed) or stands, the spots are a blob round him instead
 * (MARCH.blob*), and the march hides him by the crowds' rule. Marchers block nothing.
 *
 * Officers are handled by GameScene: knockDown lays a marcher down while he is cuffed, getUp lets him rejoin, cuff
 * puts the cuffs on him and sends him off along the grid to the nearest edge of the level and on until he is fully
 * outside it, then removes him: no fade, the same approach as Police mode's arrested protestors.
 */
export class MarchCrowd {
  readonly members: Marcher[] = [];
  /** Pip's trail, newest first. */
  private trail: Point[] = [];
  private cuffsKey = 'march-cuffs';
  private exits: { p: Point; outX: number; outY: number }[] = [];
  /** Pip's smoothed speed, and whether the march stands round him (blob) or trails in rows. */
  private pipSpeed = 0;
  blob = true;
  /** Cover: the counting marchers within CROWD_RADIUS of Pip, their centre, and the faint hiding disc. */
  private near = 0;
  x = 0;
  y = 0;
  private ground: Phaser.GameObjects.Arc;
  /** Seeded, so the formation's loose offsets (and the balance tools) repeat exactly. */
  private seed = 7;
  private rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) | 0;
    return ((this.seed >>> 0) % 100000) / 100000;
  }

  constructor(
    private readonly scene: Phaser.Scene,
    startX: number,
    startY: number,
    count: number,
    /** The direction behind Pip at the start: the initial trail and formation lie this way. */
    back: Point,
    private readonly nav: NavGrid,
    private readonly blockers: Rect[],
    private readonly bounds: { width: number; height: number },
    allies: PlayerLook[] = [],
  ) {
    this.ground = scene.add.circle(startX, startY, CROWD_RADIUS, 0xffffff, 0.07).setDepth(4).setVisible(false);
    // The trail at the start runs straight back from Pip, long enough for every row.
    const need = this.lengthFor(count + allies.length) + MARCH.trailSpare;
    for (let d = 0; d <= need; d += MARCH.trailStep) this.trail.push({ x: startX + back.x * d, y: startY + back.y * d });
    for (const look of allies) this.addMember(new Character(scene, startX, startY, look, { baked: true }), true);
    for (let i = 0; i < count; i++) this.addMember(new Character(scene, startX, startY, randomProtestorLook(), { baked: true }), false);
    // Everyone starts on his spot.
    const spots = this.spots(startX, startY);
    this.marching().forEach((m, i) => m.ch.setPosition(spots[i].x, spots[i].y).setRotation(Math.atan2(-back.y, -back.x) + Math.PI / 2));
    this.buildExits();
  }

  /** True while enough marchers stand round Pip to hide him (the gathered group's rule: at least GATHER_MIN). */
  get active(): boolean {
    return this.near >= GATHER_MIN;
  }

  /** The march's pace: Pip is hidden in it at up to HIDE_SPEED_MARGIN times this. */
  get speed(): number {
    return this.active ? MARCH_SPEED : 0;
  }

  contains(px: number, py: number): boolean {
    return this.active && Math.hypot(px - this.x, py - this.y) <= CROWD_RADIUS;
  }

  /** The crowds' test: inside the group and not outpacing it by more than the margin. */
  hides(px: number, py: number, playerSpeed: number): boolean {
    return this.contains(px, py) && playerSpeed <= Math.max(this.speed * HIDE_SPEED_MARGIN, HIDE_SPEED_FLOOR);
  }

  /** Marchers who count: following, or lying while being cuffed. Ruby does not count. */
  get count(): number {
    return this.members.filter((m) => !m.ally && m.state !== 'leaving').length;
  }

  /** Game objects to keep out of the gray layer. */
  get objects(): Phaser.GameObjects.GameObject[] {
    return this.members.map((m) => m.ch);
  }

  /** Following marchers (Ruby included), in formation order. */
  marching(): Marcher[] {
    return this.members.filter((m) => m.state === 'march');
  }

  /** Marchers an officer may go for: following, not Ruby, not already claimed. */
  targets(): Marcher[] {
    return this.members.filter((m) => m.state === 'march' && !m.ally && !m.claimed);
  }

  /** How far back the formation reaches from Pip now. */
  get length(): number {
    return this.lengthFor(this.marching().length);
  }

  /** Marchers that count and stand within range of (x, y). */
  countNear(x: number, y: number, range: number): number {
    return this.members.filter((m) => !m.ally && m.state === 'march' && Math.hypot(m.ch.x - x, m.ch.y - y) <= range).length;
  }

  /** A bystander joins: he keeps his look and walks from where he stood to a spot at the back. */
  join(ch: Character): void {
    ch.setDepth(DEPTH);
    ch.addToDisplayList(); // out of the gray layer: the march is in colour
    this.addMember(ch, false);
  }

  private addMember(ch: Character, ally: boolean): void {
    ch.setDepth(DEPTH);
    this.members.push({
      ch, state: 'march', ally, claimed: false,
      jitterBack: (this.rand() - 0.5) * 2 * MARCH.jitterBack,
      jitterSide: (this.rand() - 0.5) * 2 * MARCH.jitterSide,
      path: [], repathLeft: this.rand() * MARCH.repathMs, exit: [], outX: 0, outY: 0, standLeft: 0,
    });
  }

  /** Trail length the formation needs for n marchers. */
  private lengthFor(n: number): number {
    return MARCH.firstRowBack + Math.ceil(n / MARCH.columns) * MARCH.rowGap + MARCH.jitterBack;
  }

  update(dtMs: number, pipX: number, pipY: number, pipSpeed: number): void {
    const dt = dtMs / 1000;
    this.pipSpeed += (pipSpeed - this.pipSpeed) * Math.min(1, dtMs / MARCH.blobSmoothMs);
    this.blob = this.pipSpeed <= MARCH_SPEED;
    // A new trail point each time Pip has walked trailStep from the last one; old points past the last row go.
    const head = this.trail[0];
    if (!head || Math.hypot(pipX - head.x, pipY - head.y) >= MARCH.trailStep) this.trail.unshift({ x: pipX, y: pipY });
    const marching = this.marching();
    const keep = this.lengthFor(marching.length) + MARCH.trailSpare;
    let len = Math.hypot(this.trail[0].x - pipX, this.trail[0].y - pipY);
    for (let i = 1; i < this.trail.length; i++) {
      len += Math.hypot(this.trail[i].x - this.trail[i - 1].x, this.trail[i].y - this.trail[i - 1].y);
      if (len > keep) {
        this.trail.length = i + 1;
        break;
      }
    }
    const spots = this.spots(pipX, pipY);
    marching.forEach((m, i) => this.walk(m, spots[i], dtMs, dt));
    for (const m of this.members) if (m.state === 'leaving') this.leave(m, dt, dtMs);
    // Cover: counting marchers (not Ruby, not down or leaving) within CROWD_RADIUS of Pip.
    let sx = 0;
    let sy = 0;
    this.near = 0;
    for (const m of marching) {
      if (m.ally || Math.hypot(m.ch.x - pipX, m.ch.y - pipY) > CROWD_RADIUS) continue;
      sx += m.ch.x;
      sy += m.ch.y;
      this.near++;
    }
    if (this.near > 0) {
      this.x = sx / this.near;
      this.y = sy / this.near;
    }
    this.ground.setVisible(this.active).setPosition(this.x, this.y);
    // Walkers fully outside the level are removed.
    for (let i = this.members.length - 1; i >= 0; i--) {
      const m = this.members[i];
      if (m.state === 'leaving' && !m.exit.length && this.outside(m.ch.x, m.ch.y)) {
        m.ch.destroy();
        this.members.splice(i, 1);
      }
    }
  }

  /** Each following marcher's spot: rows of MARCH.columns back along Pip's trail, the columns across it. */
  private spots(pipX: number, pipY: number): Point[] {
    const marching = this.marching();
    const pts: Point[] = [{ x: pipX, y: pipY }, ...this.trail];
    // Cumulative distance along the trail from Pip.
    const cum: number[] = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const out: Point[] = [];
    let k = 1;
    marching.forEach((m, i) => {
      const row = Math.floor(i / MARCH.columns);
      const col = i % MARCH.columns;
      const d = MARCH.firstRowBack + row * MARCH.rowGap + m.jitterBack;
      while (k < pts.length - 1 && cum[k] < d) k++;
      const a = pts[k - 1];
      const b = pts[k];
      const seg = Math.max(0.001, cum[k] - cum[k - 1]);
      // Past the end of the trail, carry on in the direction of its last leg.
      const t = (d - cum[k - 1]) / seg;
      let fx = a.x - b.x;
      let fy = a.y - b.y;
      const fl = Math.hypot(fx, fy) || 1;
      fx /= fl;
      fy /= fl;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      const side = (col - (MARCH.columns - 1) / 2) * MARCH.colGap + m.jitterSide;
      // Across the trail; pulled in toward it where a wall is in the way.
      let spot = { x: px, y: py };
      for (const s of [1, 0.5]) {
        const sx = px - fy * side * s;
        const sy = py + fx * side * s;
        if (this.nav.isFree(sx, sy)) {
          spot = { x: sx, y: sy };
          break;
        }
      }
      out.push(spot);
    });
    if (!this.blob) return out;
    // Blob: a sunflower of spots round Pip, fixed in the world's orientation so turning does not reshuffle it. The
    // first marchers (the front rows) take the inner spots.
    const area = (MARCH.blobGap * MARCH.blobGap) / Math.PI;
    return out.map((row, i) => {
      const r = Math.sqrt(MARCH.blobHole * MARCH.blobHole + i * area);
      const a = i * 2.39996;
      const bx = pipX + Math.cos(a) * r;
      const by = pipY + Math.sin(a) * r;
      return this.nav.isFree(bx, by) && this.nav.clear(pipX, pipY, bx, by) ? { x: bx, y: by } : row;
    });
  }

  /** Walks a marcher toward his spot: straight when clear, else along the grid; never faster than MARCH_SPEED. */
  private walk(m: Marcher, spot: Point, dtMs: number, dt: number): void {
    const c = m.ch;
    const d = Math.hypot(spot.x - c.x, spot.y - c.y);
    if (d < 1.5) {
      c.updateMotion(0, 0, dtMs);
      return;
    }
    let tx = spot.x;
    let ty = spot.y;
    m.repathLeft -= dtMs;
    if (!this.nav.clear(c.x, c.y, spot.x, spot.y)) {
      if (m.repathLeft <= 0 || !m.path.length) {
        m.path = this.nav.findPath(c.x, c.y, spot.x, spot.y);
        m.repathLeft = MARCH.repathMs;
      }
      while (m.path.length && Math.hypot(m.path[0].x - c.x, m.path[0].y - c.y) < 3) m.path.shift();
      if (m.path.length) {
        tx = m.path[0].x;
        ty = m.path[0].y;
      }
    } else {
      m.path = [];
    }
    const speed = MARCH_SPEED * Math.min(1, d / MARCH.easeDist + 0.25);
    const td = Math.hypot(tx - c.x, ty - c.y);
    if (td < 0.01) return;
    const step = Math.min(td, speed * dt);
    const fromX = c.x;
    const fromY = c.y;
    // Walls and closed bars stop him; one he already stands in (a bar that shut on him) does not.
    const inside = this.blockers.filter((b) => overlaps(c.x, c.y, MARCH.bodyHalf, b));
    const free = (x: number, y: number) => !this.blockers.some((b) => !inside.includes(b) && overlaps(x, y, MARCH.bodyHalf, b));
    const nx = c.x + ((tx - c.x) / td) * step;
    if (free(nx, c.y)) c.x = nx;
    const ny = c.y + ((ty - c.y) / td) * step;
    if (free(c.x, ny)) c.y = ny;
    const mx = c.x - fromX;
    const my = c.y - fromY;
    c.updateMotion(Math.abs(mx) + Math.abs(my) > 0.01 ? mx : 0, Math.abs(mx) + Math.abs(my) > 0.01 ? my : 0, dtMs);
  }

  /** An officer reached him: he falls (a quarter turn and a small slide sideways) and lies still. */
  knockDown(m: Marcher): void {
    m.state = 'down';
    m.path = [];
    const c = m.ch;
    const side = c.rotation + Math.PI / 2;
    this.scene.tweens.add({ targets: c, rotation: c.rotation + Math.PI / 2, x: c.x + Math.cos(side) * 9, y: c.y + Math.sin(side) * 9, duration: 280, ease: 'Quad.easeOut' });
  }

  /** The cuffing was broken off (the officer was called away): he gets up and rejoins the march. */
  getUp(m: Marcher): void {
    if (m.state !== 'down') return;
    m.state = 'march';
    m.claimed = false;
    this.scene.tweens.killTweensOf(m.ch);
    this.scene.tweens.add({ targets: m.ch, rotation: m.ch.rotation - Math.PI / 2, duration: 200 });
  }

  /** Cuffed: the cuffs go on, he stands up and walks off along the grid to the nearest edge of the level, and out. */
  cuff(m: Marcher): void {
    m.state = 'leaving';
    m.standLeft = 550;
    const c = m.ch;
    const cuffs = this.scene.add.image(0, -4, this.cuffsTexture()).setScale(0.5);
    c.add(cuffs);
    this.scene.tweens.killTweensOf(c);
    this.scene.tweens.add({ targets: c, rotation: c.rotation - Math.PI / 2, duration: 300, delay: 250 });
    this.routeOut(m);
  }

  private leave(m: Marcher, dt: number, dtMs: number): void {
    const c = m.ch;
    if (m.standLeft > 0) {
      m.standLeft -= dtMs; // standing up first
      return;
    }
    let step = MARCH.cuffedWalkSpeed * dt;
    const fromX = c.x;
    const fromY = c.y;
    while (step > 0 && m.exit.length) {
      const t = m.exit[0];
      const d = Math.hypot(t.x - c.x, t.y - c.y);
      if (d <= step) {
        c.setPosition(t.x, t.y);
        m.exit.shift();
        step -= d;
      } else {
        c.setPosition(c.x + ((t.x - c.x) / d) * step, c.y + ((t.y - c.y) / d) * step);
        step = 0;
      }
    }
    // Past the route's end: straight on out of the level, the same way, until he is fully outside.
    if (step > 0) c.setPosition(c.x + m.outX * step, c.y + m.outY * step);
    c.updateMotion(c.x - fromX, c.y - fromY, dtMs);
  }

  /** Every free point along the level's edges, every 40 units, with the way out there. */
  private buildExits(): void {
    const { width, height } = this.bounds;
    const inset = 12;
    for (let x = 20; x < width; x += 40) {
      this.exits.push({ p: { x, y: inset }, outX: 0, outY: -1 });
      this.exits.push({ p: { x, y: height - inset }, outX: 0, outY: 1 });
    }
    for (let y = 20; y < height; y += 40) {
      this.exits.push({ p: { x: inset, y }, outX: -1, outY: 0 });
      this.exits.push({ p: { x: width - inset, y }, outX: 1, outY: 0 });
    }
    this.exits = this.exits.filter((e) => this.nav.isFree(e.p.x, e.p.y));
  }

  /** The nearest edge by walking distance (of the six nearest in a straight line), and the grid route there. */
  private routeOut(m: Marcher): void {
    const { x, y } = m.ch;
    const near = [...this.exits].sort((a, b) => Math.hypot(a.p.x - x, a.p.y - y) - Math.hypot(b.p.x - x, b.p.y - y)).slice(0, 6);
    let best: { e: (typeof near)[number]; path: Point[]; len: number } | null = null;
    for (const e of near) {
      const path = this.nav.findPath(x, y, e.p.x, e.p.y);
      if (!path.length) continue;
      let len = 0;
      let px = x;
      let py = y;
      for (const p of path) {
        len += Math.hypot(p.x - px, p.y - py);
        px = p.x;
        py = p.y;
      }
      if (!best || len < best.len) best = { e, path, len };
    }
    // No route (shut in by bars): he walks straight to the nearest edge, drawn only.
    const e = best?.e ?? near[0];
    m.exit = best?.path ?? (e ? [e.p] : []);
    m.outX = e?.outX ?? 0;
    m.outY = e?.outY ?? 1;
  }

  private outside(x: number, y: number): boolean {
    return x < -REACH || y < -REACH || x > this.bounds.width + REACH || y > this.bounds.height + REACH;
  }

  /** The cuffs drawn once into a texture, like Police mode's: walkers keep them, so they must not be a live Graphics. */
  private cuffsTexture(): string {
    if (!this.scene.textures.exists(this.cuffsKey)) {
      const g = this.scene.make.graphics({}, false);
      g.lineStyle(4, 0x1d1f2b, 1).strokeCircle(10, 10, 6).strokeCircle(22, 10, 6);
      g.lineStyle(2.5, 0xd8dde8, 1).strokeCircle(10, 10, 6).strokeCircle(22, 10, 6);
      g.generateTexture(this.cuffsKey, 32, 20);
      g.destroy();
    }
    return this.cuffsKey;
  }
}
