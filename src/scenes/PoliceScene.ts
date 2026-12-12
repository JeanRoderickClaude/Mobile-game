import Phaser from 'phaser';
import { CHARACTER_SCALE, COLORS, GAME_HEIGHT, GAME_WIDTH, PLAYER_RADIUS, PLAYER_SPEED, POLICE_MODE, WALK_FACTOR } from '../config';
import { Character } from '../entities/Character';
import { Crowd } from '../entities/Crowd';
import type { Point, Rect } from '../levels/types';
import { Barricade } from '../police/Barricade';
import { FixedOfficer, OFFICER_LOOK, type Unreachable } from '../police/FixedOfficer';
import { Bar } from '../ui/bar';
import { POLICE_MAP } from '../police/map';
import { bakeAtlas, type BakeItem } from '../systems/bake';
import { hasLineOfSight, overlaps, slideAxis } from '../systems/geometry';
import { NavGrid } from '../systems/nav';
import { getPoliceBestWave, hasSeenHint, markHintSeen, recordPoliceWave } from '../systems/save';
import { HintCard, hintRing } from '../ui/hintCard';
import { drawObstacle, paintStreet } from '../systems/street';
import { VirtualJoystick } from '../systems/VirtualJoystick';
import { CoinLabel, FONT, FONT_BOLD, makeButton, type Button } from '../ui/widgets';
import { screenX, screenY } from '../systems/renderScale';

// The Start wave button sits above the exit zone (screen y 880 and down at the start position), clear of the EXIT label.
const BUTTON_Y = 812;
const BUTTON_W = 280;
const BUTTON_H = 66;
const NOTE_Y = 866;
// Round buttons on the right, opposite the floating joystick, in a column from the bottom:
// Build (Cancel while the tray is open, Confirm while the outline shows), then the tray's
// Barricade (or the outline's Cancel) and Officer above it.
const ROUND_X = GAME_WIDTH - 78;
const BUILD_Y = GAME_HEIGHT - 92;
const CANCEL_Y = BUILD_Y - 124;
const TRAY2_Y = CANCEL_Y - 124;
const ROUND_R = 50;

type BuildKind = 'barricade' | 'officer';
/** What the action button above Build does right now: start an arrest of the nearest protestor, cancel the player's arrest in progress, repair the nearest damaged barricade, or nothing (hidden). */
type Action = 'none' | 'arrest' | 'cancel' | 'repair';
// The action button: above Build, where the tray and the outline put their second button, so it hides while those are open.
const ACTION_Y = CANCEL_Y;
/** idle: the Build button; tray: choose Barricade or Officer; place: the outline with Confirm and Cancel. */
type BuildMode = 'idle' | 'tray' | 'place';

/** Per protestor, this frame: the barricade he pushes, or the stopped protestor he queues behind. */
interface Hold {
  bar: Barricade | null;
  behind: Crowd | null;
}

/** An arrest in progress: who makes it (a placed officer, or null for the player), its progress (0 to 1), the progress bar and the cuffs over the protestor. */
interface ArrestJob {
  by: FixedOfficer | null;
  /** Progress, 0 to 1; it advances by dt over the current arrest duration, so Faster cuffs speeds up arrests already running. */
  f: number;
  bar: Bar;
  cuffs: Phaser.GameObjects.Image;
}

const ARREST_RED = 0xff4a3a;
const ARREST_GREEN = 0x5fd35f;

type UpgradeId = 'barricade' | 'reach' | 'cuffs';

/** The station's upgrades, in the order the shop shows them. */
const UPGRADES: { id: UpgradeId; name: string; effect: string; cost: number; icon: (g: Phaser.GameObjects.Graphics) => void }[] = [
  {
    id: 'barricade',
    name: 'Reinforced barricades',
    effect: `Every barricade gets ${Math.round((POLICE_MODE.UPGRADE_BARRICADE_HP_FACTOR - 1) * 100)}% more hit points.`,
    cost: POLICE_MODE.UPGRADE_BARRICADE_COST,
    icon: (g) => {
      drawBarricadeIcon(g);
      // A steel band across the plank.
      g.fillStyle(0x9aa3b5, 1).fillRect(-26, -10, 52, 4);
    },
  },
  {
    id: 'cuffs',
    name: 'Faster cuffs',
    effect: `Every arrest takes ${POLICE_MODE.UPGRADE_ARREST_DURATION / 1000} s, not ${POLICE_MODE.ARREST_DURATION / 1000} s.`,
    cost: POLICE_MODE.UPGRADE_CUFFS_COST,
    icon: (g) => {
      g.lineStyle(5, 0xd8dde8, 1).strokeCircle(-11, -4, 10).strokeCircle(11, -4, 10);
      g.lineStyle(4, 0xd8dde8, 1).lineBetween(-2, -4, 2, -4);
      // Speed lines.
      g.lineStyle(3, 0xffd23f, 1).lineBetween(-34, 14, -18, 14).lineBetween(-30, 22, -14, 22);
    },
  },
  {
    id: 'reach',
    name: 'Longer reach',
    effect: `Placed officers search and cuff ${POLICE_MODE.UPGRADE_REACH_BONUS} further.`,
    cost: POLICE_MODE.UPGRADE_REACH_COST,
    icon: (g) => {
      g.lineStyle(3, 0x9cc4ff, 0.9).strokeCircle(0, -6, 30);
      drawCapIcon(g);
    },
  },
];

/** One row of the shop screen. */
/** A tutorial card waiting to show: its save id, its text, and what its ring points at (a world spot, or a screen spot for a button). */
interface PendingCard {
  id: string;
  text: string;
  ring?: { x: number; y: number; radius: number; screen?: boolean };
}

/** Seconds for a card's text: 5000 reads "5", 3500 reads "3.5". */
/** A world ring above this screen y would sit under the card, so the camera moves to it. */
const CARD_CLEAR_Y = 400;

const secs = (ms: number) => `${Math.round(ms / 100) / 10}`;

interface ShopRow {
  id: UpgradeId;
  cost: number;
  row: Phaser.GameObjects.Container;
  bg: Phaser.GameObjects.Rectangle;
  price: Phaser.GameObjects.Text;
}

interface ShopUi {
  objects: Phaser.GameObjects.GameObject[];
  rows: ShopRow[];
  coins: Phaser.GameObjects.Text;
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
  private keys!: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd' | 'shift' | 'e' | 'f', Phaser.Input.Keyboard.Key>;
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
  private action: Action = 'none';
  /** Arrests in progress, by protestor. An arrested protestor stays in `protestors` (frozen) until his arrest is done, so the wave waits for it. */
  private arrests = new Map<Crowd, ArrestJob>();
  /** The protestor the player is arresting, if any; the player stands still meanwhile. */
  private playerJob: Crowd | null = null;
  /** Protestors out of play who are still walking off the map: breaches walking out at the bottom, and arrested ones (with their cuffs) walking back up and out at the top. Drawn only. */
  private leaving: { c: Crowd; cuffs: Phaser.GameObjects.Image | null }[] = [];
  /** Centre of the build outline while it is open; the input moves it, within BUILD_RANGE of the officer. */
  private outlineCenter = { x: 0, y: 0 };
  /** The touch holding the action button, if any (a held Repair). */
  private actionPointer: number | null = null;
  private actionButton!: Phaser.GameObjects.Container;
  private actionRing!: Phaser.GameObjects.Graphics;
  private actionCuffs!: Phaser.GameObjects.Graphics;
  private actionHammer!: Phaser.GameObjects.Graphics;
  private actionCross!: Phaser.GameObjects.Graphics;
  private actionLabel!: Phaser.GameObjects.Text;
  private actionKey = '';
  /** The hammer shown over the barricade being repaired. */
  private hammer!: Phaser.GameObjects.Graphics;
  private barricades: Barricade[] = [];
  private officers: FixedOfficer[] = [];
  /** The placed officer whose arrest ring shows (tap him to select, tap elsewhere to let go). */
  private selected: FixedOfficer | null = null;
  private holds = new Map<Crowd, Hold>();
  /** Arrests and breaches in the current wave, for the wave reward. */
  private waveArrests = 0;
  private waveBreaches = 0;
  /** Unit vector of the direction the officer last walked; the build outline sits ahead of him along it. */
  private facing = { x: 0, y: -1 };
  private mode: BuildMode = 'idle';
  private kind: BuildKind = 'barricade';
  private outline!: Phaser.GameObjects.Graphics;
  private outlineRing!: Phaser.GameObjects.Arc;
  private ghost!: Character;
  private outlineRect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private outlineValid = false;
  private outlineKey = '';
  private buildButton!: Phaser.GameObjects.Container;
  private trayCancelButton!: Phaser.GameObjects.Container;
  private trayBarricadeButton!: Phaser.GameObjects.Container;
  private trayOfficerButton!: Phaser.GameObjects.Container;
  private confirmButton!: Phaser.GameObjects.Container;
  private cancelButton!: Phaser.GameObjects.Container;
  /** Upgrades bought at the police station this run (reset by init, never saved). */
  private upgrades = new Set<UpgradeId>();
  /** The station's walls and door, redrawn only when the door lights up or goes dark. */
  private stationArt!: Phaser.GameObjects.Graphics;
  private stationLabel!: Phaser.GameObjects.Text;
  private doorLit = false;
  /** False after the shop closes until the officer has stepped out of the doorway, so it does not open again at once. */
  private doorArmed = true;
  private shopOpen = false;
  private shop!: ShopUi;
  /** Tutorial cards: the one on screen (the game stands still while it shows), its ring, the ones waiting, and the layer that takes every touch until the closing finger is lifted. */
  private card: HintCard | null = null;
  private cardRing: Phaser.GameObjects.Container | null = null;
  private cardQueue: PendingCard[] = [];
  private cardBlocker!: Phaser.GameObjects.Rectangle;

  constructor() {
    super('police');
  }

  init(): void {
    this.protestors = [];
    this.leaving = [];
    this.phase = 'ready';
    this.wave = 0;
    this.spawned = 0;
    this.spawnClock = 0;
    this.breaches = 0;
    this.coins = POLICE_MODE.START_COINS;
    this.barricades = [];
    this.officers = [];
    this.selected = null;
    this.holds = new Map();
    this.waveArrests = 0;
    this.waveBreaches = 0;
    this.action = 'none';
    this.arrests = new Map();
    this.playerJob = null;
    this.actionPointer = null;
    this.actionKey = '';
    this.facing = { x: 0, y: -1 };
    this.mode = 'idle';
    this.kind = 'barricade';
    this.outlineKey = '';
    this.upgrades = new Set();
    this.doorLit = false;
    this.doorArmed = true;
    this.shopOpen = false;
    this.card = null;
    this.cardRing = null;
    this.cardQueue = [];
  }

  /** Every barricade's whole hit points: BARRICADE_HP, times UPGRADE_BARRICADE_HP_FACTOR with Reinforced barricades. */
  private get barricadeMaxHp(): number {
    return POLICE_MODE.BARRICADE_HP * (this.upgrades.has('barricade') ? POLICE_MODE.UPGRADE_BARRICADE_HP_FACTOR : 1);
  }

  /** How long an arrest takes, for the player and every officer. */
  private get arrestDuration(): number {
    return this.upgrades.has('cuffs') ? POLICE_MODE.UPGRADE_ARREST_DURATION : POLICE_MODE.ARREST_DURATION;
  }

  /** A placed officer's search range (OFFICER_ARREST_RANGE, plus UPGRADE_REACH_BONUS with Longer reach). */
  private get officerRange(): number {
    return POLICE_MODE.OFFICER_ARREST_RANGE + (this.upgrades.has('reach') ? POLICE_MODE.UPGRADE_REACH_BONUS : 0);
  }

  /** A placed officer's arrest-from-where-he-stands distance (arrestReach, plus UPGRADE_REACH_BONUS with Longer reach). */
  private get officerReach(): number {
    return POLICE_MODE.arrestReach + (this.upgrades.has('reach') ? POLICE_MODE.UPGRADE_REACH_BONUS : 0);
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
    this.buildStation();

    this.player = new Character(this, map.start.x, map.start.y, OFFICER_LOOK, { marker: true, animated: true }).setDepth(30);
    this.cameras.main.startFollow(this.player, true, 1, 0.15);

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({ up: K.UP, down: K.DOWN, left: K.LEFT, right: K.RIGHT, w: K.W, a: K.A, s: K.S, d: K.D, shift: K.SHIFT, e: K.E, f: K.F }) as typeof this.keys;
    // A touch on a round button, the Start wave button or a placed officer never starts the joystick; buttons and officers act on the touch.
    this.joystick = new VirtualJoystick(
      this,
      (p) => this.cardBlocker.visible || this.shopOpen || this.onRoundButton(p) || (this.phase === 'ready' && Math.abs(screenX(p) - GAME_WIDTH / 2) <= BUTTON_W / 2 + 6 && Math.abs(screenY(p) - BUTTON_Y) <= BUTTON_H / 2 + 6) || this.onOfficerTap(p),
    );

    this.buildHud();
    this.buildBuildUi();
    this.buildActionUi();
    this.buildShop();
    // Above the shop and every button, under the card: while a card shows (and until the finger that closed it lifts) no tap reaches the game.
    this.cardBlocker = this.add.rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0.001).setScrollFactor(0).setDepth(119).setInteractive().setVisible(false);
    const keyEvents = ['keydown-ENTER', 'keydown-SPACE', 'keydown-ESC', 'keydown-R', 'keydown-B', 'keydown-ONE', 'keydown-TWO', 'keydown-THREE', 'keydown-E', 'keydown-F'];
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => keyEvents.forEach((e) => kb.removeAllListeners(e)));
    // B opens the tray (and closes whatever is open); 1 or 2 picks Barricade or Officer in the tray;
    // while the outline shows Enter or Space confirms; Escape closes the tray or the outline.
    const enter = () => {
      if (this.card || this.shopOpen) return;
      if (this.mode === 'place') this.confirmBuild();
      else if (this.mode === 'idle' && this.phase === 'ready') this.startWave();
    };
    kb.on('keydown-ENTER', enter);
    kb.on('keydown-SPACE', enter);
    kb.on('keydown-B', () => this.phase !== 'over' && !this.card && !this.shopOpen && this.setMode(this.mode === 'idle' ? 'tray' : 'idle'));
    // In the shop, 1 to 3 buy the upgrades in the order shown.
    kb.on('keydown-ONE', () => !this.card && (this.shopOpen ? this.buyUpgrade(UPGRADES[0].id) : this.mode === 'tray' && this.choose('barricade')));
    kb.on('keydown-TWO', () => !this.card && (this.shopOpen ? this.buyUpgrade(UPGRADES[1].id) : this.mode === 'tray' && this.choose('officer')));
    kb.on('keydown-THREE', () => !this.card && this.shopOpen && this.buyUpgrade(UPGRADES[2].id));
    // E or F does the action: a press starts (or cancels) an arrest, holding repairs.
    kb.on('keydown-E', (ev: KeyboardEvent) => !ev.repeat && this.pressAction());
    kb.on('keydown-F', (ev: KeyboardEvent) => !ev.repeat && this.pressAction());
    kb.on('keydown-ESC', () => this.card ? undefined : (this.shopOpen ? this.closeShop() : this.mode !== 'idle' ? this.setMode('idle') : this.scene.start('menu')));
    // The first time Police mode opens: what the mode is about. The Build card follows it from showReady.
    this.queueCard(
      'police-intro',
      `Hold the street: protestors walk from the top to the EXIT. If ${POLICE_MODE.BREACH_LIMIT} get through, you lose. Stop them with barricades and officers.`,
    );
    this.showReady();
  }

  update(_time: number, delta: number): void {
    // After the run, the protestors still walking off the map finish their walk behind the end screen.
    if (this.phase === 'over') {
      this.updateLeaving(Math.min(delta, 50));
      return;
    }
    // A tutorial card holds everything until it is closed.
    this.pumpCards();
    if (this.card) return;
    // The shop holds the game: it only opens between waves, so nothing else is moving.
    if (this.shopOpen) return;
    // Cap the step so a background tab or a hitch does not teleport anyone.
    const dt = Math.min(delta, 50);
    this.movePlayer(dt);
    this.updateStation();
    if (this.phase === 'running') this.spawn(dt);
    this.holdProtestors(dt);
    for (const c of this.protestors) c.update(dt);
    this.updateLeaving(dt);
    this.damageBarricades(dt);
    this.updateOfficers(dt);
    this.updateArrestJobs(dt);
    this.updateAction(dt);

    // A protestor at the end of the route has reached the exit: a breach.
    const arrived = this.protestors.filter((c) => c.done);
    if (arrived.length) {
      this.protestors = this.protestors.filter((c) => !c.done);
      for (const c of arrived) {
        // He walks on straight down and out of the map before he is removed.
        this.leaving.push({ c, cuffs: null });
        this.holds.delete(c);
        for (const o of this.officers) o.unreachable.delete(c);
      }
      this.breaches += arrived.length;
      this.waveBreaches += arrived.length;
      this.updateHud();
      this.tweens.add({ targets: this.breachText, scale: 1.25, duration: 90, yoyo: true });
      if (this.breaches >= POLICE_MODE.BREACH_LIMIT) {
        this.endRun(false);
        return;
      }
    }
    // Every protestor of the wave has entered and been arrested or left the street (arrests in progress count as still there): the wave is over.
    if (this.phase === 'running' && this.spawned >= this.waveSize && this.protestors.length === 0) {
      if (this.waveArrests > 0 || this.waveBreaches === 0) this.earn(POLICE_MODE.WAVE_REWARD);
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
    if (this.card || this.cardBlocker.visible || this.shopOpen) return;
    this.phase = 'running';
    this.spawned = 0;
    this.spawnClock = 0;
    this.waveArrests = 0;
    this.waveBreaches = 0;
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

  /**
   * One protestor: a marching group of one that walks its own lane from the
   * entrance to the exit once. The lane is a share of the street's width, drawn
   * at spawn (0 hugs the west wall, 1 the east wall); at every checkpoint down
   * the street (laneStep apart) it sits at that share of the span between the
   * walls there, minus laneMargin on each side, so lanes follow the jutting
   * blocks. The route is planned on the navigation grid from each checkpoint to
   * the next, so cars and corners are walked round. Barricades play no part.
   */
  private makeProtestor(): Crowd {
    const { entrance, exit } = POLICE_MAP;
    const share = Math.random();
    const top = entrance.y + entrance.height / 2;
    const bottom = exit.y + exit.height / 2;
    const ys: number[] = [top];
    for (let y = top + POLICE_MODE.laneStep; y < bottom - POLICE_MODE.laneStep / 2; y += POLICE_MODE.laneStep) ys.push(y);
    ys.push(bottom);
    const checkpoints = ys.map((y) => ({ x: this.laneX(y, share), y }));
    const path: Point[] = [checkpoints[0]];
    for (const goal of checkpoints.slice(1)) {
      const from = path[path.length - 1];
      const leg = this.nav.findPath(from.x, from.y, goal.x, goal.y);
      path.push(...(leg.length ? leg : [goal]));
    }
    // He walks in from offMapMargin above the top edge (delayMs is the walk's time, so he is out of play until he reaches path[0])
    // and, at the exit, out to offMapMargin below the bottom edge.
    const margin = POLICE_MODE.offMapMargin;
    const first = path[0];
    const last = path[path.length - 1];
    const entry = [{ x: first.x, y: -margin }];
    const exitWalk = [{ x: last.x, y: POLICE_MAP.height + margin }];
    const delayMs = ((first.y + margin) / POLICE_MODE.protestorSpeed) * 1000;
    return new Crowd(
      this,
      { type: 'marching', size: 1, path, entry, exit: exitWalk, delayMs, speed: POLICE_MODE.protestorSpeed, intervalMs: 0, radius: 20 },
      { once: true, ground: false, bounds: POLICE_MAP },
    );
  }

  /** Walks the protestors who are out of play off the map, cuffs following the arrested ones, and drops each once he is gone. */
  private updateLeaving(dt: number): void {
    for (const l of this.leaving) {
      l.c.update(dt);
      if (l.cuffs && !l.c.gone) {
        const p = l.c.lead;
        l.cuffs.setPosition(p.x, p.y);
      }
    }
    const gone = this.leaving.filter((l) => l.c.gone);
    if (!gone.length) return;
    for (const l of gone) l.cuffs?.destroy();
    this.leaving = this.leaving.filter((l) => !l.c.gone);
  }

  /** The x of a lane (share 0..1) at height y: the span between the buildings either side (the entrance's sides where there are none), minus laneMargin. */
  private laneX(y: number, share: number): number {
    const { entrance, width, obstacles } = POLICE_MAP;
    let left = entrance.x;
    let right = entrance.x + entrance.width;
    for (const o of obstacles) {
      if (o.type !== 'building' || y < o.y || y > o.y + o.height) continue;
      if (o.x + o.width / 2 < width / 2) left = Math.max(left, o.x + o.width);
      else right = Math.min(right, o.x);
    }
    const m = POLICE_MODE.laneMargin;
    return left + m + share * Math.max(0, right - left - 2 * m);
  }

  /** Keyboard (arrows or WASD, Shift to walk) or the joystick: a direction of length 0..1. Keyboard wins. */
  private readInput(): { dx: number; dy: number } {
    let dx = 0;
    let dy = 0;
    const k = this.keys;
    if (k.left.isDown || k.a.isDown) dx -= 1;
    if (k.right.isDown || k.d.isDown) dx += 1;
    if (k.up.isDown || k.w.isDown) dy -= 1;
    if (k.down.isDown || k.s.isDown) dy += 1;
    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy) / (k.shift.isDown ? WALK_FACTOR : 1);
      return { dx: dx / len, dy: dy / len };
    }
    return { dx: this.joystick.vector.x, dy: this.joystick.vector.y };
  }

  /**
   * The input walks the officer, with the same collision as Pip (walls, cars
   * and barricades). While the build outline is open, or while he makes an
   * arrest, he stands still; with the outline open the input moves the outline.
   */
  private movePlayer(dt: number): void {
    const p = this.player;
    let { dx, dy } = this.readInput();
    if (this.mode === 'place') {
      this.moveOutline(dx, dy, dt);
      dx = dy = 0;
    } else if (this.playerJob) dx = dy = 0;
    const step = (PLAYER_SPEED * dt) / 1000;
    const { width, height } = POLICE_MAP;
    const len = Math.hypot(dx, dy);
    if (len > 0.05) this.facing = { x: dx / len, y: dy / len };
    if (len > 0) {
      const obstacles = this.solidsForWalking();
      const fromX = p.x;
      const fromY = p.y;
      // Each axis on its own, so the officer slides along walls.
      p.x = slideAxis(fromX, fromY, p.x + dx * step, p.y, 'x', PLAYER_RADIUS, obstacles, width, height);
      p.y = slideAxis(p.x, fromY, p.x, p.y + dy * step, 'y', PLAYER_RADIUS, obstacles, width, height);
    }
    p.updateMotion(dx, dy, dt);
  }

  /** What blocks a walking officer (the player or a placed one): walls, cars and standing barricades. */
  private solidsForWalking(): Rect[] {
    return [...POLICE_MAP.obstacles, ...this.barricades.map((b) => b.rect)];
  }

  /** Moves the open outline's centre at walking pace, kept within BUILD_RANGE of the officer and inside the map, then places and tests it. */
  private moveOutline(dx: number, dy: number, dt: number): void {
    const c = this.outlineCenter;
    const step = (PLAYER_SPEED * dt) / 1000;
    c.x += dx * step;
    c.y += dy * step;
    const ox = c.x - this.player.x;
    const oy = c.y - this.player.y;
    const d = Math.hypot(ox, oy);
    const max = POLICE_MODE.BUILD_RANGE;
    if (d > max) {
      c.x = this.player.x + (ox / d) * max;
      c.y = this.player.y + (oy / d) * max;
    }
    c.x = Phaser.Math.Clamp(c.x, 0, POLICE_MAP.width);
    c.y = Phaser.Math.Clamp(c.y, 0, POLICE_MAP.height);
    this.updateOutline();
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
    // A protestor under arrest lies on the ground: he neither walks nor stops anyone, so the others walk past him.
    const walking = this.protestors.filter((c) => c.active && !c.done && !this.arrests.has(c));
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
      if (hold.bar) {
        const r = hold.bar.rect;
        this.queueCard('police-barricade', 'Barricades hold protestors back, but they push them down. An officer behind a barricade can cuff protestors over it.', {
          x: r.x + r.width / 2,
          y: r.y + r.height / 2,
          radius: r.width / 2 + 10,
        });
      }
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

  /** Footprints of everything built, for build validity: barricades and placed officers' home spots. */
  private builds(): Rect[] {
    return [...this.barricades.map((b) => b.rect), ...this.officers.map((o) => o.rect)];
  }

  /** A protestor who can be targeted: on the street, not under arrest and not being walked to by another officer. */
  private isFree(c: Crowd, by: FixedOfficer | null): boolean {
    if (!c.active || c.done || this.arrests.has(c)) return false;
    return !this.officers.some((o) => o !== by && o.state === 'going' && o.target === c);
  }

  /**
   * The placed officers. At home, one picks the nearest free protestor within
   * OFFICER_ARREST_RANGE that he has not found unreachable. Within arrestReach
   * he starts the arrest at once from his spot; otherwise he walks to him and
   * starts it arrestStop from him. Blocked on the way by a wall or barricade,
   * he starts it from where he stands if the protestor is within arrestReach
   * (across the barricade: no clear line is needed); if not, he marks the
   * protestor unreachable and walks home. Once the arrest is done
   * (updateArrestJobs) he walks home and faces the street; he takes no new
   * arrest until he is there.
   */
  private updateOfficers(dt: number): void {
    const { width, height } = POLICE_MAP;
    const solids = this.solidsForWalking();
    const now = this.time.now;
    for (const o of this.officers) {
      for (const [c, u] of o.unreachable) if (!c.active || this.canRetry(c, u, now)) o.unreachable.delete(c);
      if (o.state === 'home') {
        let best: Crowd | null = null;
        let bestD = this.officerRange;
        for (const c of this.protestors) {
          if (!this.isFree(c, o) || o.unreachable.has(c)) continue;
          const d = Math.hypot(c.x - o.x, c.y - o.y);
          if (d <= bestD) {
            bestD = d;
            best = c;
          }
        }
        if (best && bestD <= this.officerReach) this.startArrest(best, o);
        else if (best) {
          o.target = best;
          o.state = 'going';
          o.stuckMs = 0;
        }
      } else if (o.state === 'going') {
        const c = o.target;
        // The target was arrested by someone else, left the street or is gone: back home.
        if (!c || !c.active || c.done || this.arrests.has(c)) {
          this.sendHome(o);
          continue;
        }
        const d = Math.hypot(c.x - o.x, c.y - o.y);
        if (d <= POLICE_MODE.arrestStop) {
          this.startArrest(c, o);
          continue;
        }
        // Walk to the point arrestStop short of him.
        const tx = c.x + ((o.x - c.x) / d) * POLICE_MODE.arrestStop;
        const ty = c.y + ((o.y - c.y) / d) * POLICE_MODE.arrestStop;
        const left = o.walk(tx, ty, dt, solids, width, height);
        if (left < 1) this.startArrest(c, o);
        else if (o.stuckMs >= 200) {
          // Blocked by a wall or a barricade: arrest from here if he is within reach, else leave him until something changes.
          if (Math.hypot(c.x - o.x, c.y - o.y) <= this.officerReach) this.startArrest(c, o);
          else {
            const bars = this.barricades.filter(
              (b) => !b.broken && (overlaps(o.x, o.y, PLAYER_RADIUS + 3, b.rect) || !hasLineOfSight(o.x, o.y, c.x, c.y, [b.rect])),
            );
            o.unreachable.set(c, { x: c.x, y: c.y, bars, until: bars.length ? Infinity : now + POLICE_MODE.giveUpMs });
            this.sendHome(o);
          }
        }
      } else if (o.state === 'returning') {
        const left = o.walk(o.homeX, o.homeY, dt, solids, width, height);
        if (left < 1 || o.stuckMs >= 1000) {
          // Home (or unable to walk there, which a barricade built behind him can cause: he steps back onto his spot).
          if (left >= 1) o.jumpHome();
          o.x = o.homeX;
          o.y = o.homeY;
          o.state = 'home';
          o.faceStreet();
        }
      }
    }
  }

  /** An unreachable protestor may be tried again: a barricade that blocked the way is gone, he moved retryMove from where he was tried, or (no barricade involved) the fallback delay ran out. */
  private canRetry(c: Crowd, u: Unreachable, now: number): boolean {
    if (u.bars.some((b) => b.broken || !this.barricades.includes(b))) return true;
    if (Math.hypot(c.x - u.x, c.y - u.y) > POLICE_MODE.retryMove) return true;
    return u.until <= now;
  }

  private sendHome(o: FixedOfficer): void {
    o.target = null;
    o.state = 'returning';
    o.stuckMs = 0;
  }

  /**
   * Starts an arrest by a placed officer or (by null) the player: the protestor
   * stops pushing and walking and falls to the ground, the arrester kneels
   * beside him and cuffs him, and a bar over him fills from red to green over
   * ARREST_DURATION. An officer still walking to the same protestor turns back.
   */
  private startArrest(c: Crowd, by: FixedOfficer | null): void {
    for (const o of this.officers) if (o !== by && o.state === 'going' && o.target === c) this.sendHome(o);
    this.holds.delete(c);
    c.halted = false;
    c.knockDown();
    const cuffs = this.add.image(c.x, c.y, this.cuffsTexture()).setDepth(27).setAlpha(0).setScale(0.4);
    this.tweens.add({ targets: cuffs, alpha: 1, scale: 1, delay: 300, duration: 500, ease: 'Back.easeOut' });
    const job: ArrestJob = { by, f: 0, bar: new Bar(this, 28), cuffs };
    this.arrests.set(c, job);
    if (by) {
      by.state = 'arresting';
      by.target = c;
      by.face(c.x, c.y);
      by.kneel(true);
      this.queueCard(
        'police-arrest',
        `An arrest takes ${secs(this.arrestDuration)} seconds and an officer cuffs one protestor at a time. He walks back to his spot afterwards. Every arrest pays coins.`,
        { x: by.x, y: by.y, radius: 36 },
      );
    } else {
      this.playerJob = c;
      this.player.rotation = Math.atan2(c.y - this.player.y, c.x - this.player.x) + Math.PI / 2;
      this.tweens.add({ targets: this.player, scale: CHARACTER_SCALE * 0.82, duration: 160 });
      this.setMode('idle');
    }
    this.actionKey = '';
  }

  /** The cuffs drawn once into a texture: an arrested protestor keeps them while he walks away, so they must not be a live Graphics. */
  private cuffsTexture(): string {
    const key = 'police-cuffs';
    if (!this.textures.exists(key)) {
      const g = this.make.graphics({}, false);
      g.lineStyle(4, 0x1d1f2b, 1).strokeCircle(10, 10, 6).strokeCircle(22, 10, 6);
      g.lineStyle(2.5, 0xd8dde8, 1).strokeCircle(10, 10, 6).strokeCircle(22, 10, 6);
      g.generateTexture(key, 32, 20);
      g.destroy();
    }
    return key;
  }

  /** Fills every arrest's bar and finishes the arrests that are full (ARREST_DURATION, or UPGRADE_ARREST_DURATION with Faster cuffs). */
  private updateArrestJobs(dt: number): void {
    for (const [c, job] of this.arrests) {
      job.f = Math.min(1, job.f + dt / this.arrestDuration);
      const f = job.f;
      const color = Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.ValueToColor(ARREST_RED),
        Phaser.Display.Color.ValueToColor(ARREST_GREEN),
        100,
        f * 100,
      );
      job.bar.place(c.x - 24, c.y - 36, 48, 7, 2, f, Phaser.Display.Color.GetColor(color.r, color.g, color.b));
      job.cuffs.setPosition(c.x, c.y);
      if (f >= 1) this.finishArrest(c, job);
    }
  }

  /**
   * A finished arrest: handcuff flash, ARREST_REWARD paid; the officer walks home, the player can move again. The
   * protestor leaves play (no breach) but stands up, cuffed, and walks the navigation grid back up the street at
   * ARRESTED_WALK_SPEED, out over the top edge (through any barricade, untouched), and is removed there.
   */
  private finishArrest(c: Crowd, job: ArrestJob): void {
    this.endJob(c, job, true);
    this.handcuffFlash(c.x, c.y);
    this.protestors = this.protestors.filter((p) => p !== c);
    const { entrance } = POLICE_MAP;
    const ex = entrance.x + entrance.width / 2;
    const ey = entrance.y + entrance.height / 2;
    const route = this.nav.findPath(c.x, c.y, ex, ey);
    c.walkAway([...(route.length ? route : [{ x: ex, y: ey }]), { x: ex, y: -POLICE_MODE.offMapMargin }], POLICE_MODE.ARRESTED_WALK_SPEED);
    this.leaving.push({ c, cuffs: job.cuffs });
    this.waveArrests++;
    this.earn(POLICE_MODE.ARREST_REWARD, c.x, c.y);
  }

  /** The player cancels his arrest: the protestor gets up and walks on, no reward. */
  private cancelPlayerArrest(): void {
    const c = this.playerJob;
    const job = c && this.arrests.get(c);
    if (!c || !job) return;
    this.endJob(c, job);
    c.getUp();
  }

  /** Clears an arrest's bar, cuffs (unless keepCuffs: they go with the protestor) and arrester state. */
  private endJob(c: Crowd, job: ArrestJob, keepCuffs = false): void {
    this.arrests.delete(c);
    for (const o of job.bar.objects) o.destroy();
    this.tweens.killTweensOf(job.cuffs);
    if (keepCuffs) job.cuffs.setAlpha(1).setScale(1);
    else job.cuffs.destroy();
    for (const o of this.officers) o.unreachable.delete(c);
    if (job.by) {
      job.by.kneel(false);
      this.sendHome(job.by);
    } else {
      this.playerJob = null;
      this.tweens.add({ targets: this.player, scale: CHARACTER_SCALE, duration: 160 });
      this.setMode(this.mode);
    }
    this.actionKey = '';
  }

  /** The nearest free protestor whose centre is within range of (x, y), or null. */
  private nearestProtestor(x: number, y: number, range: number): Crowd | null {
    let best: Crowd | null = null;
    let bestD = range;
    for (const c of this.protestors) {
      if (!c.active || c.done || this.arrests.has(c)) continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d <= bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  /** The damaged barricade whose nearest edge is closest to the player, within PLAYER_REPAIR_RANGE, or null. */
  private repairTarget(): Barricade | null {
    let best: Barricade | null = null;
    let bestD = POLICE_MODE.PLAYER_REPAIR_RANGE;
    const { x, y } = this.player;
    for (const b of this.barricades) {
      if (!b.damaged || b.broken) continue;
      const r = b.rect;
      const d = Math.hypot(x - Phaser.Math.Clamp(x, r.x, r.x + r.width), y - Phaser.Math.Clamp(y, r.y, r.y + r.height));
      if (d <= bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /**
   * Picks what the action button does this frame (Cancel while the player's
   * arrest runs, else Arrest when a free protestor is within
   * PLAYER_ARREST_RANGE, else Repair when a damaged barricade is within
   * PLAYER_REPAIR_RANGE, else hidden), repairs while it is held, and redraws
   * the button only when its look changes.
   */
  private updateAction(dt: number): void {
    const { x, y } = this.player;
    const busy = !!this.playerJob;
    const inReach = !busy && !!this.nearestProtestor(x, y, POLICE_MODE.PLAYER_ARREST_RANGE);
    const target = busy || inReach ? null : this.repairTarget();
    this.action = busy ? 'cancel' : inReach ? 'arrest' : target ? 'repair' : 'none';
    const held = this.actionPointer !== null || this.keys.e.isDown || this.keys.f.isDown;
    const repairing = this.action === 'repair' && held && !!target;
    if (repairing && target) {
      target.repair((POLICE_MODE.PLAYER_REPAIR_PER_SEC * dt) / 1000);
      const r = target.rect;
      this.hammer.setPosition(r.x + r.width / 2, r.y - 30).setRotation(Math.sin(this.time.now / 70) * 0.6 - 0.3).setVisible(true);
    } else this.hammer.setVisible(false);

    const show = this.action !== 'none' && this.mode === 'idle' && this.phase !== 'over';
    const key = `${show},${this.action},${repairing}`;
    if (key === this.actionKey) return;
    this.actionKey = key;
    this.actionButton.setVisible(show);
    if (!show) return;
    // The first time the button shows Arrest, and the first time it shows Repair: a card on each.
    const ring = { x: ROUND_X, y: ACTION_Y, radius: ROUND_R + 8, screen: true };
    if (this.action === 'arrest') {
      this.queueCard('police-action-arrest', `Tap Arrest to cuff the nearest protestor yourself. It takes ${secs(this.arrestDuration)} seconds and you cannot move. Tap again to cancel.`, ring);
    } else if (this.action === 'repair') {
      this.queueCard('police-action-repair', 'Hold Repair next to a damaged barricade to fix it. It is free.', ring);
    }
    const rim = this.action === 'arrest' ? 0x6fa8ff : this.action === 'cancel' ? 0xff6a5c : 0xffd23f;
    this.actionRing.clear().fillStyle(0x1d1f2b, repairing ? 0.8 : 0.55).fillCircle(0, 0, ROUND_R).lineStyle(3, rim, 0.9).strokeCircle(0, 0, ROUND_R);
    this.actionCuffs.setVisible(this.action === 'arrest');
    this.actionCross.setVisible(this.action === 'cancel');
    this.actionHammer.setVisible(this.action === 'repair');
    this.actionLabel.setText(this.action === 'arrest' ? 'ARREST' : this.action === 'cancel' ? 'CANCEL' : 'REPAIR');
  }

  /** A press of the action button (touch, E or F): Arrest starts an arrest of the nearest free protestor in range, Cancel stops the player's arrest; Repair works while held. */
  private pressAction(): void {
    if (this.phase === 'over' || this.card || this.shopOpen || this.mode !== 'idle') return;
    if (this.action === 'cancel') {
      this.cancelPlayerArrest();
      return;
    }
    if (this.action !== 'arrest') return;
    const c = this.nearestProtestor(this.player.x, this.player.y, POLICE_MODE.PLAYER_ARREST_RANGE);
    if (c) this.startArrest(c, null);
  }

  /** The action button (above Build) and the hammer that shows over a barricade under repair. */
  private buildActionUi(): void {
    this.actionRing = this.add.graphics();
    // Two linked handcuffs.
    this.actionCuffs = this.add.graphics();
    this.actionCuffs.lineStyle(5, 0xd8dde8, 1).strokeCircle(-11, -8, 10).strokeCircle(11, -8, 10);
    this.actionCuffs.lineStyle(4, 0xd8dde8, 1).lineBetween(-2, -8, 2, -8);
    this.actionHammer = this.add.graphics();
    drawHammer(this.actionHammer);
    this.actionCross = this.add.graphics();
    this.actionCross.lineStyle(7, 0xff6a5c, 1).lineBetween(-14, -20, 14, 6).lineBetween(14, -20, -14, 6);
    this.actionLabel = this.add.text(0, 26, '', { fontFamily: FONT_BOLD, fontSize: '13px', color: '#ffffff', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5);
    this.actionButton = this.add
      .container(ROUND_X, ACTION_Y, [this.actionRing, this.actionCuffs, this.actionHammer, this.actionCross, this.actionLabel])
      .setScrollFactor(0)
      .setDepth(95)
      .setVisible(false);
    this.hammer = this.add.graphics().setDepth(42).setVisible(false);
    drawHammer(this.hammer);
    // Lifting the finger that holds the button ends a repair.
    const release = (p: Phaser.Input.Pointer) => {
      if (p.id === this.actionPointer) this.actionPointer = null;
    };
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerup', release);
      this.input.off('pointerupoutside', release);
    });
  }

  /** A short flash of handcuffs (two linked cuffs) where a protestor was arrested. */
  private handcuffFlash(x: number, y: number): void {
    const g = this.add.graphics().setPosition(x, y).setDepth(40);
    g.fillStyle(0xffffff, 0.55).fillCircle(0, 0, 22);
    g.lineStyle(4, 0x1d1f2b, 1).strokeCircle(-9, 0, 8).strokeCircle(9, 0, 8);
    g.lineStyle(2.5, 0xd8dde8, 1).strokeCircle(-9, 0, 8).strokeCircle(9, 0, 8);
    g.lineStyle(3, 0xd8dde8, 1).lineBetween(-2, 0, 2, 0);
    g.setScale(0.6);
    this.tweens.add({ targets: g, scale: 1.3, alpha: 0, duration: 550, ease: 'Quad.easeOut', onComplete: () => g.destroy() });
  }

  /** Adds coins to the run with a "+n" popup by the HUD coin count (and at a world spot, for an arrest). */
  private earn(amount: number, wx?: number, wy?: number): void {
    this.coins += amount;
    this.updateHud();
    const style = { fontFamily: FONT_BOLD, fontSize: '24px', color: '#ffd23f', stroke: '#000', strokeThickness: 4 };
    const hud = this.add.text(this.coinLabel.x - 8, 62, `+${amount}`, style).setOrigin(1, 0.5).setScrollFactor(0).setDepth(91);
    this.tweens.add({ targets: hud, y: 92, alpha: 0, duration: 1100, ease: 'Quad.easeOut', onComplete: () => hud.destroy() });
    if (wx !== undefined && wy !== undefined) {
      const spot = this.add.text(wx, wy - 26, `+${amount}`, { ...style, fontSize: '20px' }).setOrigin(0.5).setDepth(41);
      this.tweens.add({ targets: spot, y: wy - 56, alpha: 0, duration: 800, onComplete: () => spot.destroy() });
    }
  }

  /** The Build button, the tray (Cancel, Barricade, Officer) and the Confirm and Cancel buttons of the outline. */
  private buildBuildUi(): void {
    this.outline = this.add.graphics().setDepth(14).setVisible(false);
    this.outlineRing = this.add.circle(0, 0, this.officerRange, 0x6fa8ff, 0.1).setStrokeStyle(2, 0x9cc4ff, 0.6).setDepth(5).setVisible(false);
    this.ghost = new Character(this, 0, 0, OFFICER_LOOK, { baked: true }).setDepth(26).setAlpha(0.55).setVisible(false);
    const round = (y: number, rim: number, icon: (g: Phaser.GameObjects.Graphics) => void, word: string) => {
      const g = this.add.graphics();
      g.fillStyle(0x1d1f2b, 0.55).fillCircle(0, 0, ROUND_R);
      g.lineStyle(3, rim, 0.9).strokeCircle(0, 0, ROUND_R);
      icon(g);
      const text = this.add.text(0, 26, word, { fontFamily: FONT_BOLD, fontSize: '13px', color: '#ffffff', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5);
      return this.add.container(ROUND_X, y, [g, text]).setScrollFactor(0).setDepth(95);
    };
    const barricadeIcon = drawBarricadeIcon;
    const officerIcon = drawCapIcon;
    const cross = (g: Phaser.GameObjects.Graphics) => {
      g.lineStyle(7, 0xff6a5c, 1);
      g.lineBetween(-14, -20, 14, 6).lineBetween(14, -20, -14, 6);
    };
    this.buildButton = round(BUILD_Y, 0xffd23f, barricadeIcon, 'BUILD');
    this.trayCancelButton = round(BUILD_Y, 0xff6a5c, cross, 'CANCEL').setVisible(false);
    this.trayBarricadeButton = round(CANCEL_Y, 0xffd23f, barricadeIcon, `BARRICADE ${POLICE_MODE.BARRICADE_COST}`).setVisible(false);
    this.trayOfficerButton = round(TRAY2_Y, 0x6fa8ff, officerIcon, `OFFICER ${POLICE_MODE.OFFICER_COST}`).setVisible(false);
    this.confirmButton = round(BUILD_Y, 0x5fd35f, (g) => {
      g.lineStyle(7, 0x5fd35f, 1).beginPath().moveTo(-18, -6).lineTo(-5, 7).lineTo(19, -17).strokePath();
    }, 'CONFIRM').setVisible(false);
    this.cancelButton = round(CANCEL_Y, 0xff6a5c, cross, 'CANCEL').setVisible(false);
  }

  /** Called for every new touch: a touch on a visible round button presses it and is not given to the joystick. */
  private onRoundButton(p: Phaser.Input.Pointer): boolean {
    if (this.phase === 'over') return false;
    if (this.actionButton.visible && Math.hypot(screenX(p) - this.actionButton.x, screenY(p) - this.actionButton.y) <= ROUND_R + 8) {
      this.actionPointer = p.id;
      this.tweens.add({ targets: this.actionButton, scale: 0.9, duration: 70, yoyo: true });
      this.pressAction();
      return true;
    }
    const actions: [Phaser.GameObjects.Container, () => void][] = [
      [this.confirmButton, () => this.confirmBuild()],
      [this.cancelButton, () => this.setMode('idle')],
      [this.trayCancelButton, () => this.setMode('idle')],
      [this.trayBarricadeButton, () => this.choose('barricade')],
      [this.trayOfficerButton, () => this.choose('officer')],
      [this.buildButton, () => this.setMode('tray')],
    ];
    for (const [b, action] of actions) {
      if (!b.visible || Math.hypot(screenX(p) - b.x, screenY(p) - b.y) > ROUND_R + 8) continue;
      this.tweens.add({ targets: b, scale: 0.9, duration: 70, yoyo: true });
      action();
      return true;
    }
    return false;
  }

  /** A touch on a placed officer selects him (or lets him go) and is not given to the joystick; any other touch lets him go. */
  private onOfficerTap(p: Phaser.Input.Pointer): boolean {
    if (this.phase === 'over') return false;
    const w = this.cameras.main.getWorldPoint(p.x, p.y);
    const hit = this.officers.find((o) => o.hits(w.x, w.y, 8)) ?? null;
    this.selected = hit && hit !== this.selected ? hit : null;
    this.updateRings();
    return !!hit;
  }

  /** Placed officers show their arrest ring while selected, and all of them while the tray or the outline is open. */
  private updateRings(): void {
    for (const o of this.officers) o.setRingVisible(this.mode !== 'idle' || o === this.selected);
  }

  private choose(kind: BuildKind): void {
    this.kind = kind;
    this.setMode('place');
  }

  /** Switches the round buttons and the outline between idle, tray and place. Leaving the tray or the outline costs nothing. */
  private setMode(mode: BuildMode): void {
    // No building while the player kneels over an arrest: the Build button hides until it ends.
    this.mode = this.phase === 'over' || this.playerJob ? 'idle' : mode;
    const m = this.mode;
    this.buildButton.setVisible(m === 'idle' && this.phase !== 'over' && !this.playerJob);
    this.trayCancelButton.setVisible(m === 'tray');
    this.trayBarricadeButton.setVisible(m === 'tray');
    this.trayOfficerButton.setVisible(m === 'tray');
    this.confirmButton.setVisible(m === 'place');
    this.cancelButton.setVisible(m === 'place');
    this.outline.setVisible(m === 'place');
    this.outlineRing.setVisible(m === 'place' && this.kind === 'officer');
    this.ghost.setVisible(m === 'place' && this.kind === 'officer');
    this.outlineKey = '';
    this.updateRings();
    if (m === 'place') {
      // The outline opens buildGap ahead of the officer's body in the direction he last walked.
      const { w, h } = this.outlineSize();
      const f = this.facing;
      const reach = PLAYER_RADIUS + POLICE_MODE.buildGap + (w / 2) * Math.abs(f.x) + (h / 2) * Math.abs(f.y);
      this.outlineCenter = { x: this.player.x + f.x * reach, y: this.player.y + f.y * reach };
      this.updateOutline();
    }
  }

  private outlineSize(): { w: number; h: number } {
    const officer = this.kind === 'officer';
    return { w: officer ? POLICE_MODE.officerSize : POLICE_MODE.barricadeWidth, h: officer ? POLICE_MODE.officerSize : POLICE_MODE.barricadeDepth };
  }

  /**
   * Places the outline at outlineCenter (a barricade always across the street,
   * 110 by 24; an officer 40 by 40), snaps it flush to a wall or build edge
   * within buildSnap, tests it and redraws it when it changed. An officer's
   * outline carries his arrest ring.
   */
  private updateOutline(): void {
    const officer = this.kind === 'officer';
    const { w, h } = this.outlineSize();
    const { buildSnap } = POLICE_MODE;
    const r: Rect = { x: this.outlineCenter.x - w / 2, y: this.outlineCenter.y - h / 2, width: w, height: h };
    const solids: Rect[] = [...POLICE_MAP.obstacles, ...this.builds()];
    // A barricade lines up with a neighbouring barricade's height; then anything butts against the nearest wall or build side.
    if (!officer) {
      for (const b of this.barricades) {
        const sideBySide = Math.abs(r.x - (b.rect.x + b.rect.width)) < buildSnap || Math.abs(r.x + w - b.rect.x) < buildSnap;
        if (sideBySide && Math.abs(r.y - b.rect.y) < buildSnap) r.y = b.rect.y;
      }
    }
    for (const s of solids) {
      if (r.y + h <= s.y || r.y >= s.y + s.height) continue;
      const right = s.x + s.width;
      if (Math.abs(r.x - right) < buildSnap) r.x = right;
      else if (Math.abs(r.x + w - s.x) < buildSnap) r.x = s.x - w;
    }
    this.outlineRect = r;
    this.outlineValid = this.canBuild(r, solids, officer ? POLICE_MODE.OFFICER_COST : POLICE_MODE.BARRICADE_COST);
    const cx = r.x + w / 2;
    const cy = r.y + h / 2;
    this.ghost.setPosition(cx, cy);
    this.outlineRing.setPosition(cx, cy);
    const key = `${this.kind},${Math.round(r.x)},${Math.round(r.y)},${this.outlineValid}`;
    if (key === this.outlineKey) return;
    this.outlineKey = key;
    const color = this.outlineValid ? 0x5fd35f : 0xff5a4a;
    this.outline.clear().fillStyle(color, 0.3).fillRect(r.x, r.y, w, h).lineStyle(3, color, 0.9).strokeRect(r.x, r.y, w, h);
  }

  /** A valid spot: inside the street (between the entrance and exit bands), on no wall, car or build, not on the player or a placed officer, and affordable. */
  private canBuild(r: Rect, solids: Rect[], cost: number): boolean {
    const { width, entrance, exit } = POLICE_MAP;
    const inStreet = r.x >= 0 && r.x + r.width <= width && r.y >= entrance.y + entrance.height && r.y + r.height <= exit.y;
    const onSomeone = [this.player, ...this.officers].some((o) => overlaps(o.x, o.y, PLAYER_RADIUS, r));
    return inStreet && !onSomeone && this.coins >= cost && !solids.some((s) => rectsOverlap(r, s));
  }

  /** Confirm: spends the cost and places the barricade or officer, if the outline is green. */
  private confirmBuild(): void {
    if (this.mode !== 'place') return;
    this.updateOutline();
    if (!this.outlineValid) {
      this.tweens.add({ targets: this.outline, alpha: 0.3, duration: 80, yoyo: true, repeat: 1 });
      return;
    }
    const rect = { ...this.outlineRect };
    if (this.kind === 'officer') {
      this.coins -= POLICE_MODE.OFFICER_COST;
      this.officers.push(new FixedOfficer(this, rect, this.officerRange));
    } else {
      this.coins -= POLICE_MODE.BARRICADE_COST;
      this.barricades.push(new Barricade(this, rect, this.barricadeMaxHp));
    }
    this.setMode('idle');
    this.updateHud();
  }

  /**
   * The police station: a small navy building drawn over the bottom of the west
   * building (it is part of that obstacle, so it blocks like a wall), with a
   * door on the street side. The door is dark until the break before
   * each wave in STATION_OPENS_BEFORE_WAVES; then it lights up and a "Police station" label
   * shows beside it.
   */
  private buildStation(): void {
    this.stationArt = this.add.graphics().setDepth(11);
    const d = POLICE_MODE.stationDoor;
    const st = POLICE_MODE.station;
    this.stationLabel = this.add
      .text(st.x + st.width + 8, d.y - 14, 'Police station', { fontFamily: FONT_BOLD, fontSize: '18px', color: '#ffe680', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0, 1)
      .setDepth(41)
      .setVisible(false);
    this.drawStation();
  }

  private drawStation(): void {
    const { x, y, width: w, height: h } = POLICE_MODE.station;
    const d = POLICE_MODE.stationDoor;
    const lit = this.doorLit;
    const g = this.stationArt.clear();
    g.fillStyle(0x1d1f2b, 1).fillRect(x, y - 3, w + 3, h + 3);
    g.fillStyle(0x2c3f73, 1).fillRect(x, y, w, h);
    // Roof edge, two dark windows and a sign band with a star.
    g.fillStyle(0x1f2d55, 1).fillRect(x, y, w, 14);
    g.fillStyle(0x0e1530, 1).fillRect(x + 20, y + 40, 28, 22).fillRect(x + 20, y + 150, 28, 22);
    g.fillStyle(0xf4f4f4, 1).fillRect(x + 62, y + 30, 30, 160);
    g.fillStyle(0x1f2d55, 1).fillCircle(x + 77, y + 110, 9);
    g.fillStyle(0xffd23f, 1).fillCircle(x + 77, y + 110, 5);
    // The door on the street side: a frame, then dark or lit.
    g.fillStyle(0x10182f, 1).fillRect(x + w - 14, d.y - 4, 14, d.height + 8);
    g.fillStyle(lit ? 0xffe680 : 0x3a3f52, 1).fillRect(x + w - 10, d.y, 10, d.height);
    if (lit) {
      g.fillStyle(0xffe680, 0.28).fillCircle(x + w + 4, d.y + d.height / 2, 46);
      g.fillStyle(0x6fa8ff, 1).fillCircle(x + w - 5, d.y - 12, 5);
    }
    this.stationLabel.setVisible(lit);
  }

  /** Lights the door in the breaks before the waves in STATION_OPENS_BEFORE_WAVES (dark otherwise) and opens the shop when the officer walks into it. */
  private updateStation(): void {
    const lit = this.phase === 'ready' && POLICE_MODE.STATION_OPENS_BEFORE_WAVES.includes(this.wave + 1);
    if (lit !== this.doorLit) {
      this.doorLit = lit;
      this.drawStation();
      if (lit) {
        this.tweens.add({ targets: this.stationLabel, scale: 1.15, duration: 260, yoyo: true, repeat: 2 });
        const st = POLICE_MODE.station;
        const d = POLICE_MODE.stationDoor;
        this.queueCard('police-door', 'The police station is open. Walk into the door to buy upgrades before the next wave.', { x: st.x + st.width, y: d.y + d.height / 2, radius: 44 });
      }
    }
    if (!lit) return;
    const atDoor = this.inDoorway();
    if (atDoor && this.doorArmed && this.mode === 'idle') this.openShop();
    else if (!atDoor) this.doorArmed = true;
  }

  /** The officer's body is against the station's street wall, inside the door's height. */
  private inDoorway(): boolean {
    const st = POLICE_MODE.station;
    const d = POLICE_MODE.stationDoor;
    const p = this.player;
    return p.x - PLAYER_RADIUS <= st.x + st.width + POLICE_MODE.stationDoorReach && p.y >= d.y && p.y <= d.y + d.height;
  }

  /** The shop screen: a panel over the game with the three upgrades and a Close button. */
  private buildShop(): void {
    const cx = GAME_WIDTH / 2;
    const fixed = <T extends Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.ScrollFactor & Phaser.GameObjects.Components.Depth>(o: T, depth: number) =>
      o.setScrollFactor(0).setDepth(depth);
    const objects: Phaser.GameObjects.GameObject[] = [];
    // The dim layer takes every touch, so nothing under the shop (the Start wave button included) can be pressed.
    const dim = fixed(this.add.rectangle(cx, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0.55).setInteractive(), 100);
    const panel = fixed(this.add.rectangle(cx, 425, 480, 610, 0x1d2a4a, 0.97).setStrokeStyle(4, 0x9cc4ff, 0.8), 101);
    const title = fixed(this.add.text(cx, 160, 'Police station', { fontFamily: FONT_BOLD, fontSize: '34px', color: '#ffffff' }).setOrigin(0.5), 102);
    const coins = fixed(this.add.text(cx, 202, '', { fontFamily: FONT_BOLD, fontSize: '22px', color: '#ffd23f' }).setOrigin(0.5), 102);
    objects.push(dim, panel, title, coins);
    const rows: ShopRow[] = UPGRADES.map((u, i) => {
      const y = 290 + i * 125;
      // The row's touch area must be screen-fixed itself: a child's hit test uses its own scroll factor, not the container's.
      const bg = this.add.rectangle(0, 0, 440, 110, 0x2c3f73, 1).setStrokeStyle(2, 0x9cc4ff, 0.5).setScrollFactor(0);
      const icon = this.add.graphics().setPosition(-170, 0);
      u.icon(icon);
      const name = this.add.text(-120, -30, u.name, { fontFamily: FONT_BOLD, fontSize: '22px', color: '#ffffff' });
      const effect = this.add.text(-120, 2, u.effect, { fontFamily: FONT, fontSize: '17px', color: '#d8dde8', wordWrap: { width: 230 } });
      const price = this.add.text(205, 0, '', { fontFamily: FONT_BOLD, fontSize: '22px', color: '#ffd23f' }).setOrigin(1, 0.5);
      const row = this.add.container(cx, y, [bg, icon, name, effect, price]).setScrollFactor(0).setDepth(102);
      bg.setInteractive({ useHandCursor: true }).on('pointerup', () => this.buyUpgrade(u.id));
      objects.push(row);
      return { id: u.id, cost: u.cost, row, bg, price };
    });
    const close = makeButton(this, cx, 680, 'Close', () => this.closeShop(), 200, 60);
    fixed(close.bg, 102);
    fixed(close.label, 103);
    objects.push(close.bg, close.label);
    this.shop = { objects, rows, coins };
    for (const o of objects) (o as unknown as Phaser.GameObjects.Components.Visible).setVisible(false);
  }

  private openShop(): void {
    this.shopOpen = true;
    this.doorArmed = false;
    this.setMode('idle');
    this.joystick.vector.set(0, 0);
    this.startButton.setEnabled(false);
    for (const o of this.shop.objects) (o as unknown as Phaser.GameObjects.Components.Visible).setVisible(true);
    this.refreshShop();
    this.queueCard('police-shop', 'Each upgrade can be bought once and lasts the whole run. Close the shop and tap Start wave when you are ready.');
  }

  /** Close: the shop goes, the officer stands in the street outside the door, and Start wave works again. */
  private closeShop(): void {
    if (!this.shopOpen) return;
    this.shopOpen = false;
    for (const o of this.shop.objects) (o as unknown as Phaser.GameObjects.Components.Visible).setVisible(false);
    const st = POLICE_MODE.station;
    const d = POLICE_MODE.stationDoor;
    this.player.setPosition(st.x + st.width + PLAYER_RADIUS + 40, d.y + d.height / 2);
    this.facing = { x: 1, y: 0 };
    this.startButton.setEnabled(true);
    this.actionKey = '';
  }

  /** Each row: Bought (green), its price, or greyed out when the run's coins are too few. */
  private refreshShop(): void {
    this.shop.coins.setText(`Coins: ${this.coins}`);
    for (const r of this.shop.rows) {
      const bought = this.upgrades.has(r.id);
      const afford = this.coins >= r.cost;
      r.price.setText(bought ? 'Bought' : `${r.cost}`).setColor(bought ? '#5fd35f' : '#ffd23f');
      r.row.setAlpha(bought || afford ? 1 : 0.4);
      r.bg.setFillStyle(bought ? 0x24452f : 0x2c3f73, 1);
    }
  }

  /** Buys one upgrade if it is not bought yet and the run's coins cover it, and applies it at once. */
  private buyUpgrade(id: UpgradeId): boolean {
    const row = this.shop.rows.find((r) => r.id === id);
    if (!this.shopOpen || !row) return false;
    if (this.upgrades.has(id) || this.coins < row.cost) {
      this.tweens.add({ targets: row.row, x: row.row.x + 6, duration: 50, yoyo: true, repeat: 1 });
      return false;
    }
    this.coins -= row.cost;
    this.upgrades.add(id);
    if (id === 'barricade') for (const b of this.barricades) b.setMaxHp(this.barricadeMaxHp);
    if (id === 'reach') {
      for (const o of this.officers) o.setRange(this.officerRange);
      this.outlineRing.setRadius(this.officerRange);
    }
    // Faster cuffs needs nothing here: running arrests advance over arrestDuration from the next frame.
    this.updateHud();
    this.refreshShop();
    return true;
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
    this.queueCard('police-build', 'Tap Build and pick Barricade or Officer. Move the outline with the joystick, then tap Confirm. You stand still while you build.', {
      x: ROUND_X,
      y: BUILD_Y,
      radius: ROUND_R + 8,
      screen: true,
    });
  }

  /** Puts a tutorial card in line, unless it has been seen on this save or is already waiting. */
  private queueCard(id: string, text: string, ring?: PendingCard['ring']): void {
    if (hasSeenHint(id) || this.cardQueue.some((c) => c.id === id)) return;
    this.cardQueue.push({ id, text, ring });
  }

  /**
   * Shows the next waiting card when none is up: one at a time, in the order they came. While the shop is
   * open only the shop's own card may show; the others wait until it closes. A card is marked seen when it shows.
   */
  private pumpCards(): void {
    if (this.card || this.cardBlocker.visible) return;
    const i = this.cardQueue.findIndex((c) => !this.shopOpen || c.id === 'police-shop');
    if (i < 0) return;
    const [next] = this.cardQueue.splice(i, 1);
    markHintSeen(next.id);
    this.joystick.vector.set(0, 0);
    this.actionPointer = null;
    if (next.ring) this.cardRing = hintRing(this, next.ring.x, next.ring.y, { radius: next.ring.radius, screen: next.ring.screen });
    // A world ring off screen, or under the card: the camera glides to it while the card shows, and back after.
    const cam = this.cameras.main;
    const sy = next.ring && !next.ring.screen ? next.ring.y - cam.scrollY : 0;
    const panned = !!next.ring && !next.ring.screen && (sy < CARD_CLEAR_Y || sy > GAME_HEIGHT - 60);
    if (panned) {
      cam.stopFollow();
      cam.pan(GAME_WIDTH / 2, next.ring!.y - 100, 450, 'Sine.easeInOut');
    }
    this.cardBlocker.setVisible(true);
    this.card = new HintCard(this, next.text, () => {
      this.card = null;
      this.cardRing?.destroy();
      this.cardRing = null;
      if (panned) cam.pan(GAME_WIDTH / 2, this.player.y, 300, 'Sine.easeInOut', true, (_c: Phaser.Cameras.Scene2D.Camera, t: number) => t === 1 && cam.startFollow(this.player, true, 1, 0.15));
      // A tap closed it: keep taking touches until that finger lifts, so its release cannot press a button underneath.
      if (!this.input.manager.pointers.some((p) => p.isDown)) {
        this.cardBlocker.setVisible(false);
        return;
      }
      const lift = () => {
        this.input.off('pointerup', lift);
        this.input.off('pointerupoutside', lift);
        this.cardBlocker.setVisible(false);
      };
      this.input.on('pointerup', lift);
      this.input.on('pointerupoutside', lift);
    });
  }

  /** The defeat or victory screen, with Retry and Back to menu. */
  private endRun(won: boolean): void {
    this.phase = 'over';
    this.selected = null;
    this.setMode('idle');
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

/** A small hammer (handle and head), drawn about (0, 0): on the action button and over a barricade under repair. */
function drawHammer(g: Phaser.GameObjects.Graphics): void {
  g.fillStyle(0x3a2412, 1).fillRect(-16, -6, 32, 8);
  g.fillStyle(0xb5774a, 1).fillRect(-14, -4, 28, 4);
  g.fillStyle(0x1d1f2b, 1).fillRect(8, -22, 14, 32);
  g.fillStyle(0xc9ced8, 1).fillRect(10, -20, 10, 28);
}

/** A small barricade (a striped plank on two legs), drawn about (0, 0): on the Build buttons and the shop. */
function drawBarricadeIcon(g: Phaser.GameObjects.Graphics): void {
  g.fillStyle(0x3a2412, 1).fillRect(-26, -16, 52, 16).fillRect(-20, 0, 6, 12).fillRect(14, 0, 6, 12);
  g.fillStyle(0xd98b3a, 1).fillRect(-24, -14, 48, 12);
  g.fillStyle(0xf4f4f4, 1);
  for (const sx of [-20, -6, 8]) g.fillTriangle(sx, -2, sx + 6, -2, sx + 10, -14).fillTriangle(sx, -2, sx + 4, -14, sx + 10, -14);
}

/** A police cap from the front (crown, band, peak and badge), drawn about (0, 0): on the Officer button and the shop. */
function drawCapIcon(g: Phaser.GameObjects.Graphics): void {
  g.fillStyle(0x1f2d55, 1).fillRoundedRect(-20, -24, 40, 18, 6);
  g.fillStyle(0x10182f, 1).fillRect(-22, -8, 44, 6);
  g.fillStyle(0x10182f, 1).fillEllipse(0, 2, 40, 8);
  g.fillStyle(0xffd23f, 1).fillCircle(0, -15, 4);
}
