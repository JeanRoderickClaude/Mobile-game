import Phaser from 'phaser';
import { ART, GAME_HEIGHT, GAME_WIDTH } from '../config';
import type { ResolvedLevel } from '../levels/types';
import type { Noir } from './noir';
import { lightTexture, rimLines } from './painted';
import { fx } from './fx';

/**
 * The light that survives the gray: lit windows, neon signs and the wet-street reflections under lamps and
 * windows, plus rain at night. Levels with "noir" only. It is drawn above the filtered world layer, so
 * gray ground still shows these lights in colour: windows and neon keep their own colours, and the
 * reflections lean cold blue on gray ground and warm gold on coloured ground. It follows the zone system:
 * the reflections are redrawn when a zone changes colour.
 */
const COLD = 0x8cc4ff;
const WARM = 0xffc86a;
const WINDOW = 0xffd88a;
const GOLD = 0xff9f2e; // the golden grade of coloured ground
const RAIN = 0xbcd6ff;
const RAIN_DROPS = 70;
const RAIN_TILT = Math.atan(0.16); // the streak leans with the wind: 0.16 across for every 1 down
const RAIN_STRETCH = Math.sqrt(1 + 0.16 * 0.16);

/** A painted-mode light image whose tint follows the ground under it (cold on gray, warm on coloured). */
interface Toned {
  img: Phaser.GameObjects.Image;
  x: number;
  y: number;
}

interface Drop {
  x: number;
  y: number;
  speed: number;
  len: number;
}

export class Atmosphere {
  // Both are drawn only when a zone changes colour, never per frame. Baking them into full-screen
  // textures cost more fill than the few hundred small shapes cost to draw.
  private glow: Phaser.GameObjects.Graphics; // additive: halos and reflections
  private cores: Phaser.GameObjects.Graphics; // the lit windows and the neon tubes themselves
  /** A fixed pool of streaks sharing one white texture, moved each frame. */
  private rain: Phaser.GameObjects.Image[] = [];
  private drops: Drop[] = [];
  private revision = -1;
  /** Noir.settled when last drawn: a zone that finished its colour fill since then needs the wash and warm tints. */
  private settled = -1;
  /** How many coloured zones the last redraw washed (read by checks). */
  washed = 0;
  /** Painted levels: the soft lights as images of one gradient texture, made once; only their tints change. */
  private toned: Toned[] = [];
  private lightKey = '';
  /**
   * The day profile (a painted level without night): only the golden wash over coloured zones. No neon, no wet
   * streaks or reflections, no window panes or glows, no lamp halos or rim lights. The colour zones themselves are
   * the grade's, untouched.
   */
  private day = false;

  constructor(scene: Phaser.Scene, private level: ResolvedLevel, private noir: Noir, private painted = false) {
    // At night these are light sources, so they sit above the darkness (depth 35); by day just above the gray layer.
    const base = level.night ? 35.2 : 29.4;
    this.glow = scene.add.graphics().setDepth(base).setBlendMode(Phaser.BlendModes.ADD);
    this.cores = scene.add.graphics().setDepth(base + 0.05);
    this.day = painted && !level.night;
    if (painted && !this.day) {
      this.lightKey = lightTexture(scene);
      this.buildPaintedLights(scene, base);
    }
    if (level.night && fx('rain')) {
      for (let i = 0; i < RAIN_DROPS; i++) {
        this.drops.push(this.newDrop(true));
        const drop = painted
          ? scene.add.image(0, 0, this.lightKey, 'drop').setAlpha(ART.light.rainAlpha)
          : scene.add.image(0, 0, '__WHITE').setAlpha(0.4);
        this.rain.push(drop.setOrigin(0.5, 1).setRotation(RAIN_TILT).setTint(RAIN).setScrollFactor(0).setDepth(base + 0.1));
      }
    }
    this.redraw();
  }

  /** One additive light image from the gradient texture. */
  private light(scene: Phaser.Scene, depth: number, frame: 'radial' | 'streak', x: number, y: number, w: number, h: number, color: number, alpha: number, angle = 0): Phaser.GameObjects.Image {
    const img = scene.add.image(x, y, this.lightKey, frame).setBlendMode(Phaser.BlendModes.ADD).setDepth(depth).setTint(color).setAlpha(alpha).setAngle(angle);
    if (frame === 'streak') img.setOrigin(0, 0.5);
    img.setDisplaySize(w, h);
    if (fx('cull')) cullToView(img, frame === 'streak' ? streakBox(x, y, w, h, angle) : [x - w / 2, y - h / 2, x + w / 2, y + h / 2]);
    return img;
  }

  /**
   * The painted look's lights (ART.light): the same lamps, windows and neon as the drawn look, at the same places,
   * as soft gradients instead of flat shapes. Window cores and neon tubes stay in `cores`.
   */
  private buildPaintedLights(scene: Phaser.Scene, depth: number): void {
    const L = ART.light;
    const mid = this.level.width / 2;
    const tone = (img: Phaser.GameObjects.Image, x: number, y: number) => this.toned.push({ img, x, y });
    for (const o of this.level.obstacles) {
      if (o.type !== 'building' || o.style === 'water') continue;
      const left = o.x + o.width / 2 < mid;
      const edge = left ? o.x + o.width : o.x;
      const dir = left ? 1 : -1;
      for (let y = o.y + 18; y < o.y + o.height - 14; y += 24) {
        if (this.hash(Math.round(o.x) + Math.round(y), Math.round(o.y)) < 0.34) continue;
        const wx = edge - (left ? 11 : -3);
        if (fx('windows')) this.light(scene, depth, 'radial', wx + 4, y + 2.5, 26, 20, L.sodium, L.windowGlowAlpha);
        const len = (24 + this.hash(Math.round(y), Math.round(o.x)) * 26) * 1.5;
        if (fx('streaks')) tone(this.light(scene, depth, 'streak', edge, y + 2.5, len, L.windowReflectWidth, 0xffffff, L.windowReflectAlpha, left ? 0 : 180), edge + dir * 14, y);
      }
    }
    for (const n of this.level.neon ?? []) {
      const c = Phaser.Display.Color.HexStringToColor(n.color).color;
      const left = n.x + n.width / 2 < mid;
      const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
      if (fx('neon')) {
        this.light(scene, depth, 'radial', cx, cy, n.width + 70, n.height + 46, c, L.neonHaloAlpha);
        this.light(scene, depth, 'radial', cx, cy, n.width + 26, n.height + 18, c, L.neonInnerAlpha);
      }
      // The spill on the wet road and a reflection running out from the wall, on the street side of the sign.
      const out = left ? n.x + n.width : n.x;
      if (fx('neon')) this.light(scene, depth, 'radial', out + (left ? 40 : -40), cy, 110, n.height * 1.2, c, L.neonSpillAlpha);
      if (fx('streaks')) this.light(scene, depth, 'streak', out, cy, L.neonReflectLength, n.height * 0.55, c, L.neonReflectAlpha, left ? 0 : 180);
    }
    for (const l of this.level.night?.lights ?? []) {
      if (fx('halo')) tone(this.light(scene, depth, 'radial', l.x, l.y, 2 * l.radius * L.haloSize, 2 * l.radius * L.haloSize, 0xffffff, L.haloAlpha), l.x, l.y);
      if (fx('core')) this.light(scene, depth, 'radial', l.x, l.y, L.coreSize, L.coreSize, L.sodium, L.coreAlpha);
      if (fx('streaks')) for (let k = -2; k <= 2; k++) {
        const len = l.radius * (L.streakLength - Math.abs(k) * 0.12);
        tone(this.light(scene, depth, 'streak', l.x + k * 6, l.y + 4, len, L.streakWidth, 0xffffff, L.streakAlpha * (1 - Math.abs(k) * 0.2), 90), l.x, l.y);
      }
    }
  }

  update(deltaMs: number): void {
    // A zone that turned colour (revision) or finished its fill (settled) this frame: redraw now, so the wash and
    // the warm reflections appear in the same frame the grade shows the zone fully coloured.
    if (this.noir.revision !== this.revision || this.noir.settled !== this.settled) {
      this.revision = this.noir.revision;
      this.settled = this.noir.settled;
      this.redraw();
    }
    if (this.rain.length) this.updateRain(deltaMs);
  }

  private tone(x: number, y: number): number {
    return this.noir.coloredAt(x, y) ? WARM : COLD;
  }

  /** A cheap stable 0..1 number from a few integers, so the same windows are lit on every launch. */
  private hash(a: number, b: number): number {
    let h = (a * 374761393 + b * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  private redraw(): void {
    if (this.day) {
      this.cores.clear();
      this.drawWash(this.glow.clear());
      return;
    }
    if (this.painted) {
      for (const t of this.toned) t.img.setTint(this.tone(t.x, t.y));
      this.drawPaintedCores(this.glow.clear(), this.cores.clear());
      return;
    }
    this.drawLights(this.glow.clear(), this.cores.clear());
  }

  /** Painted levels: the golden wash, the window panes and the neon tubes; everything soft is an image. */
  private drawPaintedCores(glow: Phaser.GameObjects.Graphics, cores: Phaser.GameObjects.Graphics): void {
    this.drawWash(glow);
    const mid = this.level.width / 2;
    for (const o of this.level.obstacles) {
      if (o.type !== 'building' || o.style === 'water') continue;
      const left = o.x + o.width / 2 < mid;
      const edge = left ? o.x + o.width : o.x;
      for (let y = o.y + 18; y < o.y + o.height - 14; y += 24) {
        if (this.hash(Math.round(o.x) + Math.round(y), Math.round(o.y)) < 0.34) continue;
        cores.fillStyle(ART.light.sodium, 1).fillRect(edge - (left ? 11 : -3), y, 8, 5);
      }
    }
    // Rim light on parked cars and the van, on the side facing the nearest lamp.
    const lamps = this.level.night?.lights ?? [];
    for (const o of fx('rims') ? this.level.obstacles : []) {
      if (o.type !== 'car') continue;
      for (const [x1, y1, x2, y2, a] of rimLines(o, lamps)) glow.lineStyle(ART.vehicle.rimWidth, ART.vehicle.rimColor, a).lineBetween(x1, y1, x2, y2);
    }
    for (const n of this.level.neon ?? []) {
      const c = Phaser.Display.Color.HexStringToColor(n.color).color;
      cores.fillStyle(0xffffff, 1).fillRoundedRect(n.x + n.width * 0.2, n.y + 1, n.width * 0.6, n.height - 2, 2);
      cores.lineStyle(Math.max(2, n.width * 0.34), c, 1).strokeRoundedRect(n.x + 1, n.y + 1, n.width - 2, n.height - 2, 3);
    }
  }

  /** The golden grade: a warm additive wash over every fully coloured zone, strongest at the top of each. */
  private drawWash(glow: Phaser.GameObjects.Graphics): void {
    // `?fx=-wash` (diagnostic): no wash in either look.
    const zones = fx('wash') ? this.noir.coloredZones() : [];
    this.washed = zones.length;
    for (const z of zones) {
      const bands = 10;
      for (let i = 0; i < bands; i++) {
        const y0 = Math.round(z.y + (z.height * i) / bands);
        const y1 = Math.round(z.y + (z.height * (i + 1)) / bands);
        glow.fillStyle(GOLD, 0.21 - 0.11 * (i / (bands - 1))).fillRect(z.x, y0, z.width, y1 - y0);
      }
    }
  }

  private drawLights(glow: Phaser.GameObjects.Graphics, cores: Phaser.GameObjects.Graphics): void {
    const mid = this.level.width / 2;

    // The golden grade (the light comes from the low sun, ahead of Pip as he walks north).
    this.drawWash(glow);

    // Lit windows along the street edge of every building, and their reflections on the wet road.
    for (const o of this.level.obstacles) {
      if (o.type !== 'building' || o.style === 'water') continue;
      const left = o.x + o.width / 2 < mid;
      const edge = left ? o.x + o.width : o.x;
      const dir = left ? 1 : -1;
      for (let y = o.y + 18; y < o.y + o.height - 14; y += 24) {
        if (this.hash(Math.round(o.x) + Math.round(y), Math.round(o.y)) < 0.34) continue;
        const wx = edge - (left ? 11 : -3);
        cores.fillStyle(WINDOW, 1).fillRect(wx, y, 8, 5);
        glow.fillStyle(WINDOW, 0.16).fillRect(wx - 3, y - 3, 14, 11);
        // The reflection: a thin streak running out across the street from the lit window.
        const len = 24 + this.hash(Math.round(y), Math.round(o.x)) * 26;
        const tone = this.tone(edge + dir * 14, y);
        glow.fillStyle(tone, 0.16).fillRect(left ? edge : edge - len, y + 0.5, len, 3.5);
        glow.fillStyle(tone, 0.08).fillRect(left ? edge : edge - len * 1.4, y - 1.5, len * 1.4, 7.5);
      }
    }

    // Neon signs: a bright tube, a soft halo and a coloured spill on the street.
    for (const n of this.level.neon ?? []) {
      const c = Phaser.Display.Color.HexStringToColor(n.color).color;
      const left = n.x + n.width / 2 < mid;
      glow.fillStyle(c, 0.07).fillRoundedRect(n.x - 22, n.y - 14, n.width + 44, n.height + 28, 18);
      glow.fillStyle(c, 0.12).fillRoundedRect(n.x - 12, n.y - 8, n.width + 24, n.height + 16, 12);
      glow.fillStyle(c, 0.2).fillRoundedRect(n.x - 5, n.y - 4, n.width + 10, n.height + 8, 7);
      // Spill on the wet road, on the street side of the sign.
      const sx = left ? n.x + n.width : n.x - 70;
      glow.fillStyle(c, 0.08).fillEllipse(sx + 35, n.y + n.height / 2, 90, n.height * 0.9);
      glow.fillStyle(c, 0.07).fillRect(sx + (left ? 0 : 0), n.y + 2, 70, 3);
      cores.fillStyle(0xffffff, 1).fillRoundedRect(n.x + n.width * 0.2, n.y + 1, n.width * 0.6, n.height - 2, 2);
      cores.lineStyle(Math.max(2, n.width * 0.34), c, 1).strokeRoundedRect(n.x + 1, n.y + 1, n.width - 2, n.height - 2, 3);
    }

    // Lamps: cold or warm halo and long vertical streaks on the wet street under each.
    for (const l of this.level.night?.lights ?? []) {
      const tone = this.tone(l.x, l.y);
      glow.fillStyle(tone, 0.05).fillCircle(l.x, l.y, l.radius * 0.95);
      glow.fillStyle(tone, 0.07).fillCircle(l.x, l.y, l.radius * 0.55);
      glow.fillStyle(0xffffff, 0.12).fillCircle(l.x, l.y, 9);
      for (let k = -2; k <= 2; k++) {
        const h = l.radius * (0.7 - Math.abs(k) * 0.12);
        glow.fillStyle(tone, 0.14 - Math.abs(k) * 0.025).fillRect(l.x + k * 6 - 1.2, l.y + 4, 2.4, h);
      }
    }
  }

  private newDrop(anywhere: boolean): Drop {
    return {
      x: Math.random() * (GAME_WIDTH + 80) - 20,
      y: anywhere ? Math.random() * GAME_HEIGHT : -20 - Math.random() * 60,
      speed: 560 + Math.random() * 280,
      len: 10 + Math.random() * 12,
    };
  }

  private updateRain(deltaMs: number): void {
    const dt = deltaMs / 1000;
    this.drops.forEach((d, i) => {
      d.y += d.speed * dt;
      d.x -= d.speed * 0.16 * dt;
      if (d.y > GAME_HEIGHT + 20 || d.x < -40) Object.assign(d, this.newDrop(false));
      // The streak runs from (x, y) up and to the right by len; the image's foot is that point.
      this.rain[i].setPosition(d.x, d.y).setDisplaySize(this.painted ? ART.light.rainWidth : 1.3, d.len * RAIN_STRETCH);
    });
  }
}

/** A streak image's world box: from its foot (x, y) `len` along `angle` degrees, `h` wide across. */
function streakBox(x: number, y: number, len: number, h: number, angle: number): [number, number, number, number] {
  const a = (angle * Math.PI) / 180;
  const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
  return [Math.min(x, ex) - h / 2, Math.min(y, ey) - h / 2, Math.max(x, ex) + h / 2, Math.max(y, ey) + h / 2];
}

/** Room round the view for culling: more than the camera shake moves it, so nothing at the edge is ever cut. */
const CULL_MARGIN = 24;

/**
 * Painted lights are hundreds of fixed images, most of them off screen; Phaser submits every visible image to the
 * batch each frame whether or not it is in view. This skips one whose world box lies outside the camera's view (the
 * view of this frame: willRender runs after the camera's preRender). Off-screen pixels only, so nothing on screen changes.
 */
function cullToView(img: Phaser.GameObjects.Image, box: [number, number, number, number]): void {
  const base = img.willRender.bind(img);
  const [x0, y0, x1, y1] = box;
  img.willRender = (camera: Phaser.Cameras.Scene2D.Camera) => {
    if (!base(camera)) return false;
    const v = camera.worldView;
    return x1 > v.x - CULL_MARGIN && x0 < v.right + CULL_MARGIN && y1 > v.y - CULL_MARGIN && y0 < v.bottom + CULL_MARGIN;
  };
}
