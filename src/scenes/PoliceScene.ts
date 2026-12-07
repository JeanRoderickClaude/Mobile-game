import Phaser from 'phaser';
import { COLORS, GAME_HEIGHT, GAME_WIDTH, PLAYER_RADIUS, PLAYER_SPEED, POLICE_MODE, WALK_FACTOR } from '../config';
import { Character } from '../entities/Character';
import { DEFAULT_LOOK, type PlayerLook } from '../entities/cosmetics';
import { Crowd } from '../entities/Crowd';
import type { Point, Rect } from '../levels/types';
import { Barricade } from '../police/Barricade';
import { POLICE_MAP } from '../police/map';
import { bakeAtlas, type BakeItem } from '../systems/bake';
import { overlaps, slideAxis } from '../systems/geometry';
import { NavGrid } from '../systems/nav';
import { getPoliceBestWave, recordPoliceWave } from '../systems/save';
import { drawObstacle, paintStreet } from '../systems/street';
import { VirtualJoystick } from '../systems/VirtualJoystick';
import { CoinLabel, FONT, FONT_BOLD, makeButton, type Button } from '../ui/widgets';

/** The player's look in Police mode: a street officer's uniform and cap. */
const OFFICER_LOOK: PlayerLook = { ...DEFAULT_LOOK, outfit: 'police-uniform', hat: 'police-cap', sign: 'none', hair: 'buzz' };

// The Start wave button sits above the exit zone (screen y 880 and down at the start position), clear of the EXIT label.
const BUTTON_Y = 812;
const BUTTON_W = 280;
const BUTTON_H = 66;
const NOTE_Y = 866;
// Round buttons on the right, opposite the floating joystick: Build (or Confirm while the outline shows) and Cancel above it.
const ROUND_X = GAME_WIDTH - 78;
const BUILD_Y = GAME_HEIGHT - 92;
const CANCEL_Y = BUILD_Y - 124;
const ROUND_R = 50;

/** Per protestor, this frame: the barricade he pushes, or the stopped protestor he queues behind. */
interface Hold {
  bar: Barricade | null;
  behind: Crowd | null;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

type Phase = 'ready' | 'running' | 'over';

/**
 * Police mode: a separate game mode, reached from the menu. The player is a
 * police officer on one street; waves of protestors (POLICE_MODE in config.ts)
 * walk the navigation grid from the entrance at the top to the exit at the
 * bottom. Each one who reaches the exit is a breach; BREACH_LIMIT breaches lose
 * the run, getting through every wave below it wins. It shares no state with
 * the story: no chapters, flags or shop items, and its own save block.
 */
export class PoliceScene extends Phaser.Scene {
  private player!: Character;
  private joystick!: VirtualJoystick;
  private keys!: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd' | 'shift', Phaser.Input.Keyboard.Key>;
  private nav!: NavGrid;
  private protestors: Crowd[] = [];
  private phase: Phase = 'ready';
  /** Index of the current (or next) wave in POLICE_MODE.waves. */
  private wave = 0;
  private spawned = 0;
  private spawnClock = 0;
  private breaches = 0;
  private waveText!: Phaser.GameObjects.Text;
  private breachText!: Phaser.GameObjects.Text;
  private startButton!: Button;
  private startNote!: Phaser.GameObjects.Text;
  private coins = 0;
  private coinLabel!: CoinLabel;
  private barricades: Barricade[] = [];
  private holds = new Map<Crowd, Hold>();
  /** Unit vector of the direction the officer last walked; the build outline sits ahead of him along it. */
  private facing = { x: 0, y: -1 };
  private building = false;
  private outline!: Phaser.GameObjects.Graphics;
  private outlineRect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private outlineValid = false;
  private outlineKey = '';
  private buildButton!: Phaser.GameObjects.Container;
  private confirmButton!: Phaser.GameObjects.Container;
  private cancelButton!: Phaser.GameObjects.Container;

  constructor() {
    super('police');
  }

  init(): void {
    this.protestors = [];
    this.phase = 'ready';
    this.wave = 0;
    this.spawned = 0;
    this.spawnClock = 0;
    this.breaches = 0;
    this.coins = POLICE_MODE.START_COINS;
    this.barricades = [];
    this.holds = new Map();
    this.facing = { x: 0, y: -1 };
    this.building = false;
    this.outlineKey = '';
  }

  create(): void {
    const map = POLICE_MAP;
    this.cameras.main.setBackgroundColor(COLORS.background);
    this.cameras.main.setBounds(0, 0, map.width, map.height);

    // The same street art as the story levels: road, sidewalks, a start pad and a checkered zone at the exit.
    paintStreet(this.add.graphics().setDepth(0), { width: map.width, height: map.height, start: map.start, finish: map.exit });
    this.drawEntrance();
    const label = { fontFamily: FONT_BOLD, fontSize: '30px', color: '#1d1f2b' };
    this.add.text(map.exit.x + map.exit.width / 2, map.exit.y + (map.exit.height - 18) / 2, 'EXIT', label).setOrigin(0.5).setDepth(1);
    const items: BakeItem[] = map.obstacles.map((o, i) => ({ x: o.x, y: o.y, width: o.width + 5, height: o.height + 6, draw: (g) => drawObstacle(g, o, i) }));
    bakeAtlas(this, 'police-obstacles', 10, items);
    this.nav = new NavGrid(map.width, map.height, map.obstacles);

    this.player = new Character(this, map.start.x, map.start.y, OFFICER_LOOK, { marker: true, animated: true }).setDepth(30);
    this.cameras.main.startFollow(this.player, true, 1, 0.15);

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({ up: K.UP, down: K.DOWN, left: K.LEFT, right: K.RIGHT, w: K.W, a: K.A, s: K.S, d: K.D, shift: K.SHIFT }) as typeof this.keys;
    // A touch on the Start wave button or a round button never starts the joystick; a round button acts on the touch.
    this.joystick = new VirtualJoystick(this, (p) => this.onRoundButton(p) || (this.phase === 'ready' && Math.abs(p.x - GAME_WIDTH / 2) <= BUTTON_W / 2 + 6 && Math.abs(p.y - BUTTON_Y) <= BUTTON_H / 2 + 6));

    this.buildHud();
    this.buildBuildUi();
    const keyEvents = ['keydown-ENTER', 'keydown-SPACE', 'keydown-ESC', 'keydown-R', 'keydown-B'];
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => keyEvents.forEach((e) => kb.removeAllListeners(e)));
    // While the outline shows, Enter or Space confirms and Escape cancels; B opens and closes the outline.
    const enter = () => {
      if (this.building) this.confirmBuild();
      else if (this.phase === 'ready') this.startWave();
    };
    kb.on('keydown-ENTER', enter);
    kb.on('keydown-SPACE', enter);
    kb.on('keydown-B', () => this.phase !== 'over' && this.setBuilding(!this.building));
    kb.on('keydown-ESC', () => (this.building ? this.setBuilding(false) : this.scene.start('menu')));
    this.showReady();
  }

  update(_time: number, delta: number): void {
    if (this.phase === 'over') return;
    // Cap the step so a background tab or a hitch does not teleport anyone.
    const dt = Math.min(delta, 50);
    this.movePlayer(dt);
    if (this.building) this.updateOutline();
    if (this.phase === 'running') this.spawn(dt);
    this.holdProtestors(dt);
    for (const c of this.protestors) c.update(dt);
    this.damageBarricades(dt);

    // A protestor at the end of the route has reached the exit: a breach.
    const arrived = this.protestors.filter((c) => c.done);
    if (arrived.length) {
      this.protestors = this.protestors.filter((c) => !c.done);
      for (const c of arrived) this.holds.delete(c);
      this.breaches += arrived.length;
      this.updateHud();
      this.tweens.add({ targets: this.breachText, scale: 1.25, duration: 90, yoyo: true });
      if (this.breaches >= POLICE_MODE.BREACH_LIMIT) {
        this.endRun(false);
        return;
      }
    }
    // Every protestor of the wave has entered and left the street: the wave is over.
    if (this.phase === 'running' && this.spawned >= this.waveSize && this.protestors.length === 0) {
      if (this.wave === POLICE_MODE.waves.length - 1) this.endRun(true);
      else {
        this.wave++;
        this.showReady();
      }
    }
  }

  private get waveSize(): number {
    return POLICE_MODE.waves[this.wave];
  }

  private startWave(): void {
    this.phase = 'running';
    this.spawned = 0;
    this.spawnClock = 0;
    recordPoliceWave(this.wave + 1);
    this.startButton.bg.setVisible(false);
    this.startButton.label.setVisible(false);
    this.startNote.setVisible(false);
    this.updateHud();
  }

  /** Lets in one protestor every spawnIntervalMs, the first at once. */
  private spawn(dt: number): void {
    this.spawnClock -= dt;
    while (this.spawned < this.waveSize && this.spawnClock <= 0) {
      this.protestors.push(this.makeProtestor());
      this.spawned++;
      this.spawnClock += POLICE_MODE.spawnIntervalMs;
    }
  }

  /** One protestor: a marching group of one that walks the navigation grid's route from the entrance to the exit once. */
  private makeProtestor(): Crowd {
    const { entrance, exit } = POLICE_MAP;
    const from: Point = {
      x: entrance.x + entrance.width / 2 + Phaser.Math.FloatBetween(-POLICE_MODE.entranceSpread, POLICE_MODE.entranceSpread),
      y: entrance.y + entrance.height / 2,
    };
    const to: Point = {
      x: exit.x + exit.width / 2 + Phaser.Math.FloatBetween(-POLICE_MODE.exitSpread, POLICE_MODE.exitSpread),
      y: exit.y + exit.height / 2,
    };
    const route = this.nav.findPath(from.x, from.y, to.x, to.y);
    const path = route.length ? [from, ...route] : [from, to];
    return new Crowd(this, { type: 'marching', size: 1, path, speed: POLICE_MODE.protestorSpeed, intervalMs: 0, radius: 20 }, { once: true, ground: false });
  }

  /** Keyboard (arrows or WASD, Shift to walk) or the joystick, with the same collision as Pip. */
  private movePlayer(dt: number): void {
    let dx = 0;
    let dy = 0;
    const k = this.keys;
    if (k.left.isDown || k.a.isDown) dx -= 1;
    if (k.right.isDown || k.d.isDown) dx += 1;
    if (k.up.isDown || k.w.isDown) dy -= 1;
    if (k.down.isDown || k.s.isDown) dy += 1;
    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy) / (k.shift.isDown ? WALK_FACTOR : 1);
      dx /= len;
      dy /= len;
    } else {
      dx = this.joystick.vector.x;
      dy = this.joystick.vector.y;
    }
    const step = (PLAYER_SPEED * dt) / 1000;
    const { width, height } = POLICE_MAP;
    const obstacles: Rect[] = [...POLICE_MAP.obstacles, ...this.barricades.map((b) => b.rect)];
    const len = Math.hypot(dx, dy);
    if (len > 0.05) this.facing = { x: dx / len, y: dy / len };
    const p = this.player;
    const fromX = p.x;
    const fromY = p.y;
    // Each axis on its own, so the officer slides along walls.
    p.x = slideAxis(fromX, fromY, p.x + dx * step, p.y, 'x', PLAYER_RADIUS, obstacles, width, height);
    p.y = slideAxis(p.x, fromY, p.x, p.y + dy * step, 'y', PLAYER_RADIUS, obstacles, width, height);
    p.updateMotion(dx, dy, dt);
  }

  /**
   * Decides, before the protestors move, which of them stand still this frame.
   * They walk their planned route as if no barricade were there (the navigation
   * grid never sees barricades). One whose next step would enter a barricade
   * stops and pushes it; one whose next step comes within queueSpacing of a
   * stopped protestor ahead of him stops behind him and pushes the same
   * barricade, so a queue forms and every protestor in it adds damage.
   */
  private holdProtestors(dt: number): void {
    const half = POLICE_MODE.protestorHalf;
    const spacing = POLICE_MODE.queueSpacing;
    const step = (POLICE_MODE.protestorSpeed * dt) / 1000;
    const walking = this.protestors.filter((c) => c.active && !c.done);
    const stopped = walking.filter((c) => c.halted);
    const next = new Map<Crowd, Hold>();
    for (const c of walking) {
      const nx = c.x + c.headingX * step;
      const ny = c.y + c.headingY * step;
      let hold: Hold = { bar: null, behind: null };
      const bar = this.barricades.find((b) => !b.broken && overlaps(nx, ny, half, b.rect));
      if (bar) hold = { bar, behind: null };
      else {
        for (const q of stopped) {
          if (q === c) continue;
          const ox = q.x - c.x;
          const oy = q.y - c.y;
          const d = Math.hypot(ox, oy);
          // Only someone ahead of him (within about 60 degrees of his heading), who is not himself waiting on him.
          if (Math.hypot(q.x - nx, q.y - ny) >= spacing || ox * c.headingX + oy * c.headingY < d * 0.5 || this.waitsOn(q, c)) continue;
          hold = { bar: null, behind: q };
          break;
        }
      }
      c.halted = !!(hold.bar || hold.behind);
      next.set(c, hold);
    }
    this.holds = next;
  }

  /** True when protestor a is (through the queue) waiting on protestor b. */
  private waitsOn(a: Crowd, b: Crowd): boolean {
    let cur: Crowd | null = a;
    for (let i = 0; cur && i < 64; i++) {
      if (cur === b) return true;
      cur = this.holds.get(cur)?.behind ?? null;
    }
    return false;
  }

  /** The barricade a stopped protestor ends up pushing: his own, or the one the front of his queue pushes. */
  private pushTarget(c: Crowd): Barricade | null {
    let cur: Crowd | null = c;
    for (let i = 0; cur && i < 64; i++) {
      const h = this.holds.get(cur);
      if (!h) return null;
      if (h.bar) return h.bar;
      cur = h.behind;
    }
    return null;
  }

  /** Counts each barricade's pushers, applies their damage and removes broken barricades. */
  private damageBarricades(dt: number): void {
    for (const b of this.barricades) b.pushers = 0;
    for (const c of this.holds.keys()) {
      const b = this.pushTarget(c);
      if (b) b.pushers++;
    }
    const before = this.barricades.length;
    this.barricades = this.barricades.filter((b) => !b.update(dt));
    if (this.barricades.length !== before) this.outlineKey = '';
  }

  /** The Build button (a barricade icon), and the Confirm and Cancel buttons that replace it while the outline shows. */
  private buildBuildUi(): void {
    this.outline = this.add.graphics().setDepth(14).setVisible(false);
    const round = (y: number, rim: number, icon: (g: Phaser.GameObjects.Graphics) => void, word: string) => {
      const g = this.add.graphics();
      g.fillStyle(0x1d1f2b, 0.55).fillCircle(0, 0, ROUND_R);
      g.lineStyle(3, rim, 0.9).strokeCircle(0, 0, ROUND_R);
      icon(g);
      const text = this.add.text(0, 26, word, { fontFamily: FONT_BOLD, fontSize: '14px', color: '#ffffff', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5);
      return this.add.container(ROUND_X, y, [g, text]).setScrollFactor(0).setDepth(95);
    };
    this.buildButton = round(BUILD_Y, 0xffd23f, (g) => {
      // A small barricade: a striped plank on two legs.
      g.fillStyle(0x3a2412, 1).fillRect(-26, -16, 52, 16).fillRect(-20, 0, 6, 12).fillRect(14, 0, 6, 12);
      g.fillStyle(0xd98b3a, 1).fillRect(-24, -14, 48, 12);
      g.fillStyle(0xf4f4f4, 1);
      for (const sx of [-20, -6, 8]) g.fillTriangle(sx, -2, sx + 6, -2, sx + 10, -14).fillTriangle(sx, -2, sx + 4, -14, sx + 10, -14);
    }, `BUILD ${POLICE_MODE.BARRICADE_COST}`);
    this.confirmButton = round(BUILD_Y, 0x5fd35f, (g) => {
      g.lineStyle(7, 0x5fd35f, 1).beginPath().moveTo(-18, -6).lineTo(-5, 7).lineTo(19, -17).strokePath();
    }, 'CONFIRM').setVisible(false);
    this.cancelButton = round(CANCEL_Y, 0xff6a5c, (g) => {
      g.lineStyle(7, 0xff6a5c, 1);
      g.lineBetween(-14, -20, 14, 6).lineBetween(14, -20, -14, 6);
    }, 'CANCEL').setVisible(false);
  }

  /** Called for every new touch: a touch on a visible round button presses it and is not given to the joystick. */
  private onRoundButton(p: Phaser.Input.Pointer): boolean {
    if (this.phase === 'over') return false;
    const hit = (b: Phaser.GameObjects.Container) => b.visible && Math.hypot(p.x - b.x, p.y - b.y) <= ROUND_R + 8;
    const press = (b: Phaser.GameObjects.Container, action: () => void) => {
      this.tweens.add({ targets: b, scale: 0.9, duration: 70, yoyo: true });
      action();
      return true;
    };
    if (hit(this.confirmButton)) return press(this.confirmButton, () => this.confirmBuild());
    if (hit(this.cancelButton)) return press(this.cancelButton, () => this.setBuilding(false));
    if (hit(this.buildButton)) return press(this.buildButton, () => this.setBuilding(true));
    return false;
  }

  /** Shows or hides the build outline, swapping the Build button for Confirm and Cancel. Cancelling costs nothing. */
  private setBuilding(on: boolean): void {
    this.building = on;
    this.buildButton.setVisible(!on && this.phase !== 'over');
    this.confirmButton.setVisible(on);
    this.cancelButton.setVisible(on);
    this.outline.setVisible(on);
    this.outlineKey = '';
    if (on) this.updateOutline();
  }

  /**
   * Places the outline buildGap ahead of the officer's body in the direction he
   * last walked (always across the street, 110 by 24), snaps it flush to a wall
   * or barricade edge within buildSnap, tests it and redraws it when it changed.
   */
  private updateOutline(): void {
    const { barricadeWidth: w, barricadeDepth: h, buildGap, buildSnap } = POLICE_MODE;
    const f = this.facing;
    const reach = PLAYER_RADIUS + buildGap + (w / 2) * Math.abs(f.x) + (h / 2) * Math.abs(f.y);
    const r: Rect = { x: this.player.x + f.x * reach - w / 2, y: this.player.y + f.y * reach - h / 2, width: w, height: h };
    const solids: Rect[] = [...POLICE_MAP.obstacles, ...this.barricades.map((b) => b.rect)];
    // Line up with a neighbouring barricade's height, then butt against the nearest wall or barricade side.
    for (const b of this.barricades) {
      const sideBySide = Math.abs(r.x - (b.rect.x + b.rect.width)) < buildSnap || Math.abs(r.x + w - b.rect.x) < buildSnap;
      if (sideBySide && Math.abs(r.y - b.rect.y) < buildSnap) r.y = b.rect.y;
    }
    for (const s of solids) {
      if (r.y + h <= s.y || r.y >= s.y + s.height) continue;
      const right = s.x + s.width;
      if (Math.abs(r.x - right) < buildSnap) r.x = right;
      else if (Math.abs(r.x + w - s.x) < buildSnap) r.x = s.x - w;
    }
    this.outlineRect = r;
    this.outlineValid = this.canBuild(r, solids);
    const key = `${Math.round(r.x)},${Math.round(r.y)},${this.outlineValid}`;
    if (key === this.outlineKey) return;
    this.outlineKey = key;
    const color = this.outlineValid ? 0x5fd35f : 0xff5a4a;
    this.outline.clear().fillStyle(color, 0.3).fillRect(r.x, r.y, w, h).lineStyle(3, color, 0.9).strokeRect(r.x, r.y, w, h);
  }

  /** A valid spot: inside the street (between the entrance and the exit bands), on no wall, car or barricade, and affordable. */
  private canBuild(r: Rect, solids: Rect[]): boolean {
    const { width, entrance, exit } = POLICE_MAP;
    const inStreet = r.x >= 0 && r.x + r.width <= width && r.y >= entrance.y + entrance.height && r.y + r.height <= exit.y;
    return inStreet && this.coins >= POLICE_MODE.BARRICADE_COST && !solids.some((s) => rectsOverlap(r, s));
  }

  /** Confirm: spends BARRICADE_COST and places the barricade, if the outline is green. */
  private confirmBuild(): void {
    if (!this.building) return;
    this.updateOutline();
    if (!this.outlineValid) {
      this.tweens.add({ targets: this.outline, alpha: 0.3, duration: 80, yoyo: true, repeat: 1 });
      return;
    }
    this.coins -= POLICE_MODE.BARRICADE_COST;
    this.barricades.push(new Barricade(this, { ...this.outlineRect }));
    this.setBuilding(false);
    this.updateHud();
  }

  /** A pink band with a label along the top, where the protestors come in. */
  private drawEntrance(): void {
    const e = POLICE_MAP.entrance;
    const g = this.add.graphics().setDepth(1);
    g.fillStyle(0xff3fa4, 0.3).fillRect(e.x, e.y, e.width, e.height);
    g.fillStyle(0xff3fa4, 0.8).fillRect(e.x, e.y + e.height - 6, e.width, 6);
    this.add.text(e.x + e.width / 2, e.y + e.height / 2 - 4, 'PROTESTORS', { fontFamily: FONT_BOLD, fontSize: '24px', color: '#1d1f2b' }).setOrigin(0.5).setDepth(1);
  }

  private buildHud(): void {
    const style = { fontFamily: FONT_BOLD, fontSize: '26px', color: COLORS.text, stroke: '#000', strokeThickness: 4 };
    this.waveText = this.add.text(16, 14, '', style).setScrollFactor(0).setDepth(90);
    this.breachText = this.add.text(16, 50, '', style).setScrollFactor(0).setDepth(90);
    this.add
      .text(GAME_WIDTH - 16, 14, 'Police mode', { fontFamily: FONT, fontSize: '22px', color: COLORS.text, stroke: '#000', strokeThickness: 4 })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(90);
    // The run's coins (START_COINS at the start), which pay for barricades.
    this.coinLabel = new CoinLabel(this, 0, 62, this.coins, 24).setScrollFactor(0).setDepth(90);

    this.startButton = makeButton(this, GAME_WIDTH / 2, BUTTON_Y, '', () => this.phase === 'ready' && this.startWave(), BUTTON_W, BUTTON_H);
    this.startButton.bg.setScrollFactor(0).setDepth(92);
    this.startButton.label.setScrollFactor(0).setDepth(93);
    this.startNote = this.add
      .text(GAME_WIDTH / 2, NOTE_Y, '', { fontFamily: FONT_BOLD, fontSize: '20px', color: '#ffd23f', stroke: '#000', strokeThickness: 4, align: 'center' })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(92);
    this.updateHud();
  }

  private updateHud(): void {
    this.waveText.setText(`Wave ${this.wave + 1}/${POLICE_MODE.waves.length}`);
    this.breachText.setText(`Breaches ${this.breaches}/${POLICE_MODE.BREACH_LIMIT}`);
    this.breachText.setColor(this.breaches >= POLICE_MODE.BREACH_LIMIT * 0.7 ? '#ff6a5c' : COLORS.text);
    this.coinLabel.setValue(this.coins);
    this.coinLabel.x = GAME_WIDTH - 16 - this.coinLabel.labelWidth;
  }

  /** Shows the Start wave button for the next wave, with its size, and waits for a tap (or Enter or Space). */
  private showReady(): void {
    this.phase = 'ready';
    this.updateHud();
    this.startButton.setText(`Start wave ${this.wave + 1}`);
    this.startButton.bg.setVisible(true);
    this.startButton.label.setVisible(true);
    const best = getPoliceBestWave();
    this.startNote.setText(`${this.waveSize} protestors${best > 0 && this.wave === 0 ? ` · Best: wave ${best}` : ''}`).setVisible(true);
  }

  /** The defeat or victory screen, with Retry and Back to menu. */
  private endRun(won: boolean): void {
    this.setBuilding(false);
    this.phase = 'over';
    this.buildButton.setVisible(false);
    this.joystick.vector.set(0, 0);
    const cx = GAME_WIDTH / 2;
    const cy = GAME_HEIGHT / 2;
    const fixed = (o: Phaser.GameObjects.Components.ScrollFactor & Phaser.GameObjects.Components.Depth, depth: number) => o.setScrollFactor(0).setDepth(depth);
    fixed(this.add.rectangle(cx, cy, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0.6), 110);
    fixed(this.add.rectangle(cx, cy, 440, 380, won ? 0x1f6b3a : 0x7a1f1f, 0.95).setStrokeStyle(4, 0xffffff, 0.8), 111);
    const title = won ? 'Street held' : 'Street lost';
    fixed(this.add.text(cx, cy - 130, title, { fontFamily: FONT_BOLD, fontSize: '44px', color: '#ffffff' }).setOrigin(0.5), 112);
    const detail = won
      ? `All ${POLICE_MODE.waves.length} waves done\nBreaches ${this.breaches}/${POLICE_MODE.BREACH_LIMIT}`
      : `${POLICE_MODE.BREACH_LIMIT} protestors got through\nin wave ${this.wave + 1}`;
    fixed(this.add.text(cx, cy - 55, detail, { fontFamily: FONT, fontSize: '24px', color: '#ffffff', align: 'center' }).setOrigin(0.5), 112);
    const retry = makeButton(this, cx, cy + 45, won ? 'Play again' : 'Retry', () => this.scene.restart());
    const back = makeButton(this, cx, cy + 120, 'Back to menu', () => this.scene.start('menu'));
    for (const b of [retry, back]) {
      fixed(b.bg, 113);
      fixed(b.label, 114);
    }
    this.startButton.bg.setVisible(false);
    this.startButton.label.setVisible(false);
    this.startNote.setVisible(false);
    const kb = this.input.keyboard!;
    kb.removeAllListeners('keydown-ENTER');
    kb.removeAllListeners('keydown-SPACE');
    kb.once('keydown-ENTER', () => this.scene.restart());
    kb.once('keydown-R', () => this.scene.restart());
  }
}
