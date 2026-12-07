import Phaser from 'phaser';
import { COLORS, GAME_HEIGHT, GAME_WIDTH, PLAYER_RADIUS, PLAYER_SPEED, POLICE_MODE, WALK_FACTOR } from '../config';
import { Character } from '../entities/Character';
import { DEFAULT_LOOK, type PlayerLook } from '../entities/cosmetics';
import { Crowd } from '../entities/Crowd';
import type { Point } from '../levels/types';
import { POLICE_MAP } from '../police/map';
import { bakeAtlas, type BakeItem } from '../systems/bake';
import { slideAxis } from '../systems/geometry';
import { NavGrid } from '../systems/nav';
import { getPoliceBestWave, getPoliceCoins, recordPoliceWave } from '../systems/save';
import { drawObstacle, paintStreet } from '../systems/street';
import { VirtualJoystick } from '../systems/VirtualJoystick';
import { CoinLabel, FONT, FONT_BOLD, makeButton, type Button } from '../ui/widgets';

/** The player's look in Police mode: a street officer's uniform and cap. */
const OFFICER_LOOK: PlayerLook = { ...DEFAULT_LOOK, outfit: 'police-uniform', hat: 'police-cap', sign: 'none', hair: 'buzz' };

const BUTTON_Y = 860;
const BUTTON_W = 320;
const BUTTON_H = 78;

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
    // A touch on the Start wave button never starts the joystick.
    this.joystick = new VirtualJoystick(this, (p) => this.phase === 'ready' && Math.abs(p.x - GAME_WIDTH / 2) <= BUTTON_W / 2 + 6 && Math.abs(p.y - BUTTON_Y) <= BUTTON_H / 2 + 6);

    this.buildHud();
    const keyEvents = ['keydown-ENTER', 'keydown-SPACE', 'keydown-ESC', 'keydown-R'];
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => keyEvents.forEach((e) => kb.removeAllListeners(e)));
    kb.on('keydown-ENTER', () => this.phase === 'ready' && this.startWave());
    kb.on('keydown-SPACE', () => this.phase === 'ready' && this.startWave());
    kb.on('keydown-ESC', () => this.scene.start('menu'));
    this.showReady();
  }

  update(_time: number, delta: number): void {
    if (this.phase === 'over') return;
    // Cap the step so a background tab or a hitch does not teleport anyone.
    const dt = Math.min(delta, 50);
    this.movePlayer(dt);
    if (this.phase === 'running') this.spawn(dt);
    for (const c of this.protestors) c.update(dt);

    // A protestor at the end of the route has reached the exit: a breach.
    const arrived = this.protestors.filter((c) => c.done);
    if (arrived.length) {
      this.protestors = this.protestors.filter((c) => !c.done);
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
    const { width, height, obstacles } = POLICE_MAP;
    const p = this.player;
    const fromX = p.x;
    const fromY = p.y;
    // Each axis on its own, so the officer slides along walls.
    p.x = slideAxis(fromX, fromY, p.x + dx * step, p.y, 'x', PLAYER_RADIUS, obstacles, width, height);
    p.y = slideAxis(p.x, fromY, p.x, p.y + dy * step, 'y', PLAYER_RADIUS, obstacles, width, height);
    p.updateMotion(dx, dy, dt);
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
    const coins = new CoinLabel(this, 0, 62, getPoliceCoins(), 24).setScrollFactor(0).setDepth(90);
    coins.x = GAME_WIDTH - 16 - coins.labelWidth;

    this.startButton = makeButton(this, GAME_WIDTH / 2, BUTTON_Y, '', () => this.phase === 'ready' && this.startWave(), BUTTON_W, BUTTON_H);
    this.startButton.bg.setScrollFactor(0).setDepth(92);
    this.startButton.label.setScrollFactor(0).setDepth(93);
    this.startNote = this.add
      .text(GAME_WIDTH / 2, BUTTON_Y - 62, '', { fontFamily: FONT_BOLD, fontSize: '22px', color: '#ffd23f', stroke: '#000', strokeThickness: 4, align: 'center' })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(92);
    this.updateHud();
  }

  private updateHud(): void {
    this.waveText.setText(`Wave ${this.wave + 1}/${POLICE_MODE.waves.length}`);
    this.breachText.setText(`Breaches ${this.breaches}/${POLICE_MODE.BREACH_LIMIT}`);
    this.breachText.setColor(this.breaches >= POLICE_MODE.BREACH_LIMIT * 0.7 ? '#ff6a5c' : COLORS.text);
  }

  /** Shows the Start wave button for the next wave, with its size, and waits for a tap (or Enter or Space). */
  private showReady(): void {
    this.phase = 'ready';
    this.updateHud();
    this.startButton.setText(`Start wave ${this.wave + 1}`);
    this.startButton.bg.setVisible(true);
    this.startButton.label.setVisible(true);
    const best = getPoliceBestWave();
    this.startNote.setText(`${this.waveSize} protestors${best > 0 && this.wave === 0 ? `\nBest: wave ${best}` : ''}`).setVisible(true);
  }

  /** The defeat or victory screen, with Retry and Back to menu. */
  private endRun(won: boolean): void {
    this.phase = 'over';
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
