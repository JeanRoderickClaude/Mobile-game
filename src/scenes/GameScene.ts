import Phaser from 'phaser';
import {
  ASSIST_ANGLE_DEG, ASSIST_BREAK_STRENGTH, ASSIST_FLOOR_FACTOR, ASSIST_PACE_MAX, ASSIST_PACE_MIN, ASSIST_SETTLE_DIST, CHARACTER_SCALE, COIN_PICKUP_RADIUS, DIFFICULTIES, type Difficulty, COLORS, GAME_WIDTH, HIDDEN_DETECTION_RATE, HIDE_SPEED_FLOOR, HIDE_SPEED_MARGIN,
  NOISE_WALK_FACTOR, OFFICER_RADIUS, POSTER_ZONE, PLAYER_RADIUS, PLAYER_SPEED, SUSPICION_DECAY, WALK_FACTOR, RING_INTERVAL_MS, RING_LIFE_MS, TRUMPET_SPEED_FACTOR, GAME_HEIGHT,
  CASE_DRAIN_FACTOR, CASE_REACH, CASE_SPEED_FACTOR, TEUN, CAMERAS, CUFF_TIME, MARCH, MARCH_BASE, MARCH_BONUS_NO_NAMES, MARCH_BONUS_VANTAGGED,
  MARCH_PUSH_REACH, END_THRESHOLDS, CATCH_RUN_MAX_MS, CATCH_GRAB_MS, ART,
} from '../config';
import { SecurityCamera } from '../entities/SecurityCamera';
import { Dossiers } from '../entities/Dossiers';
import { Barricades, type MarchPush } from '../entities/Barricades';
import { Bystanders } from '../entities/Bystanders';
import { Character } from '../entities/Character';
import { Coin } from '../entities/Coin';
import { drawCase, makeCaseImage } from '../entities/CaseItem';
import { Crowd } from '../entities/Crowd';
import { MarchCrowd, type Marcher } from '../entities/MarchCrowd';
import { inkify } from '../entities/ink';
import { PoliceOfficer } from '../entities/PoliceOfficer';
import { Teun } from '../entities/Teun';
import { LEVELS } from '../levels';
import { resolveLevel } from '../levels/resolve';
import type { Obstacle, Point, Rect, ResolvedLevel } from '../levels/types';
import type { Flags } from '../story/flags';
import { CHAPTERS, castLook, endingScene, isPlayable, pickScene, type Ending } from '../story/story';
import type { NextScene } from './DialogueScene';
import { finishBonus } from '../systems/economy';
import { slideAxis } from '../systems/geometry';
import { drawObstacle, paintStreet } from '../systems/street';
import { Noir } from '../systems/noir';
import { bakeAtlas, type BakeItem } from '../systems/bake';
import { bakeGround, drawGroundDebug, loadPaintedArt, paintedArtReady, posterTexture, fountainPainter, roofPainter, stallPainter, vehiclePainter, wantsGroundDebug, wantsPainted } from '../systems/painted';
import { Bar } from '../ui/bar';
import { HintCard, hintRing } from '../ui/hintCard';
import { Atmosphere } from '../systems/atmosphere';
import { fx } from '../systems/fx';
import { StandSpots } from '../entities/StandSpots';
import { NavGrid } from '../systems/nav';
import { addCoins, completeChapter, equippedLook, getCoins, getDifficulty, getFlags, getShowFps, hasSeenHint, markHintSeen, setFlags } from '../systems/save';
import { playCoin } from '../systems/sfx';
import { VirtualJoystick } from '../systems/VirtualJoystick';
import { CoinLabel } from '../ui/widgets';
import type { ResultData } from './ResultScene';
import { screenX, screenY } from '../systems/renderScale';

/** Id in the save's hintsSeen for the teaching moment about where officers go when they hear the trumpet. */
const NOISE_HINT = 'noise-target';
/** Id in the save's hintsSeen for the card shown the first time a security camera is on screen (chapter 7). */
const CAMERA_HINT = 'camera-calls';
/** Ids in the save's hintsSeen for chapter 8's march cards: when the march first starts, and the first time Pip is near standing bystanders. */
const MARCH_FOLLOW_HINT = 'march-follow';
const MARCH_TRUMPET_HINT = 'march-trumpet';
/** Id in the save's hintsSeen for the card shown the first time a chase starts in a story chapter (in practice chapter 4). */
const FIRST_CHASE_HINT = 'first-chase';
const FIRST_CHASE_TEXT = "[Now they chase me. Being seen isn't the end. Break their sight, then hide in a crowd or the dark. Sprinting drains the bar under me; empty, I slow down.]";
/** Id in the save's hintsSeen for chapter 1's controls card, shown on the first playable frame of level 1 (once per save). */
const CONTROLS_HINT = 'controls-move';
const CONTROLS_LEVEL = 'level-01';
const CONTROLS_TEXT_TOUCH = "[Thumb down anywhere, drag, and I'll follow. A light push walks, a full push runs.]";
const CONTROLS_TEXT_KEYS = '[Arrow keys or WASD move me. Hold Shift to walk slower.]';
/** City hall's facade in chapter 8: the painted city-hall backdrop, loaded by preload when the level has a "cityhall" building. */
const CITY_HALL_KEY = 'backdrop-city-hall';
const CITY_HALL_URL = `${import.meta.env.BASE_URL}backdrops/city-hall.webp`;
/** The part of the 1080 by 960 painting laid over the building: the facade from the cornice to the top steps. */
const CITY_HALL_CROP = { x: 300, y: 330, width: 780, height: 318 };

/** Chapter 8's ending, by the marchers at the finish (END_THRESHOLDS); chapters.json's "endings" names the scene each plays. */
export function endingFor(marchers: number): Ending {
  return marchers >= END_THRESHOLDS.bigNoise ? 'Big Noise' : marchers >= END_THRESHOLDS.standoff ? 'Standoff' : 'Silenced';
}

/**
 * What a checkpoint keeps (chapter 8): which one, the marchers and run coins Pip had when he crossed it, the run time
 * then, the coins already picked up and the bystanders who had already joined (indices into the level's lists), so a
 * restart there does not place them again.
 */
export interface CheckpointState {
  index: number;
  marchers: number;
  coins: number;
  elapsedMs: number;
  coinsTaken: number[];
  joined: number[];
}

export interface GameSceneData {
  levelIndex?: number;
  /** Overrides the saved difficulty (used by the balance tools). */
  difficulty?: Difficulty;
  /** Set when played as a story chapter: finishing completes it and plays its outro. */
  chapterIndex?: number;
  /** Overrides the saved story flags (for testing level variants). */
  flags?: Flags;
  /** Chapter 8: restart at this checkpoint (Try again after a catch past it). */
  checkpoint?: CheckpointState;
}

export class GameScene extends Phaser.Scene {
  private level!: ResolvedLevel;
  private levelIndex = 0;
  private chapterIndex: number | undefined;
  private player!: Character;
  private officers: PoliceOfficer[] = [];
  private crowds: Crowd[] = [];
  private coins: Coin[] = [];
  private runCoins = 0; // collected this run, paid out only at the finish
  private bonus = 0; // speed bonus paid at the finish
  private coinLabel!: CoinLabel;
  /** Everything that blocks Pip and sight: the level's obstacles plus any barricade that is in the way right now. */
  private blockers: Rect[] = [];
  /** Chapter 6's moving barricades, or null. */
  private barricades: Barricades | null = null;
  private joystick!: VirtualJoystick;
  private keys!: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd' | 'shift' | 'space' | 'x' | 'e' | 't', Phaser.Input.Keyboard.Key>;
  private bystanders!: Bystanders;
  /** Trumpet: playing this frame, the noise meter (0..1) and the sound rings in flight. */
  private playing = false;
  private noise = 0;
  private ringClock = 0;
  private rings: { x: number; y: number; age: number }[] = [];
  private ringGfx!: Phaser.GameObjects.Graphics;
  private noiseBar!: Bar;
  /** What the colour progress bar last showed, so it is only redrawn when that changes. */
  private colorBarKey = -1;
  private ringsDrawn = false;
  private trumpetPointer: number | null = null; // touch on the on-screen trumpet button
  private trumpetButton: Phaser.GameObjects.Container | null = null;
  /** Ruby's case (chapter 4): carried or lying where it was dropped, the ground and carried images, and what the action button does now. */
  private carrying = false;
  private caseX = 0;
  private caseY = 0;
  private caseGround: Phaser.GameObjects.Image | null = null;
  private caseCarried: Phaser.GameObjects.Image | null = null;
  private caseMode: 'pick' | 'drop' | null = null;
  private caseHint: Phaser.GameObjects.Text | null = null;
  private buttonTrumpet: Phaser.GameObjects.Graphics | null = null;
  private buttonCase: Phaser.GameObjects.Container | null = null;
  /** Set by the balance tools to play without a key or touch. */
  trumpetOverride = false;
  /** Chase levels: where the chasing officers last saw Pip, and for how long none has. */
  private chaseLastX = 0;
  private chaseLastY = 0;
  private chaseLostMs = 0;
  /** Pip's heading and speed when a chaser last saw him, and his heading over the last moving frame. */
  private chaseDirX = 0;
  private chaseDirY = 0;
  private chaseSpeed = 0;
  private moveDirX = 0;
  private moveDirY = 0;
  /** Night darkness over the screen, in levels with "night". */
  /** Poster and tag spots, the poster count in the HUD, and the closed finish. */
  private spots!: StandSpots;
  private posterText: Phaser.GameObjects.Text | null = null;
  private gate: Phaser.GameObjects.Container | null = null;
  private closedHint!: Phaser.GameObjects.Text;
  /** The gray look and its colour mask, in levels with "noir". */
  private noir: Noir | null = null;
  private atmosphere: Atmosphere | null = null;
  /** The frame rate readout (menu setting "Show FPS"), or null when it is off. */
  private fpsText: Phaser.GameObjects.Text | null = null;
  private fpsAt = 0;
  private colorBar: Phaser.GameObjects.Graphics | null = null;
  private difficulty: Difficulty = 'normal';
  private catchTimeMs = 500;
  private suspicion = 0; // ms of accumulated sight, caught at catchTimeMs
  private assisting = false; // crowd pace assist is holding the player back this frame
  private assistHint!: Phaser.GameObjects.Text;
  private elapsedMs = 0;
  private finished = false;
  /**
   * Instant-catch levels: the catch is decided (finished is already true, so the balance tools stop there), and the
   * officer who filled the meter runs up and grabs Pip before the Caught screen. ms counts from the full meter;
   * grabMs is -1 until he has reached Pip.
   */
  private catchRun: { officer: PoliceOfficer; victim: Character; ms: number; grabMs: number } | null = null;
  /** Player input is ignored (the catch run-up). */
  private locked = false;
  /** A chase has started in a story chapter: show the first-chase card (once per save). */
  private chaseHintDue = false;
  private timerText!: Phaser.GameObjects.Text;
  private meter!: Bar;
  private hiddenIcon!: Phaser.GameObjects.Container;
  private playerSpeed = 0; // actual units per second over the last frame
  private hidden = false;
  /** Chase levels: stamina 0..1, whether Pip is winded (capped to crowd pace until it recovers), and its bar. */
  private stamina = 1;
  private tired = false;
  private staminaBar!: Bar;
  /** Chapter 5: Teun, whether the crowd rules hide him this frame, and the follow / wait button. */
  private teun: Teun | null = null;
  private teunHidden = false;
  private teunButton: Phaser.GameObjects.Container | null = null;
  private teunButtonKey = '';
  /** Where the sound comes from this frame (Pip's trumpet or Teun's drum), and whether there is any. */
  private soundOn = false;
  /** One-time hints: the card on screen (the level is paused while it shows), the ring on the spot officers walk to, and a noise alert waiting to be taught. */
  private hintCard: HintCard | null = null;
  private hintRing: Phaser.GameObjects.Container | null = null;
  private noiseHint: { x: number; y: number; ms: number; officers: PoliceOfficer[] } | null = null;
  private soundSrc = { x: 0, y: 0 };
  /** Chapter 7: security cameras, the cyan bar over Pip for the fullest camera meter, and alarms raised this run (read by the balance tools). */
  private secCams: SecurityCamera[] = [];
  private camBar!: Bar;
  cameraAlarms = 0;
  /** Chapter 7: the dossiers and the "Files n/3" counter. */
  private dossiers: Dossiers | null = null;
  private filesText: Phaser.GameObjects.Text | null = null;
  /** Chapter 8: the march, its allies (Teun with his DRUM, Ruby's horn), officers busy with a marcher, and the HUD counter. */
  private flags: Flags = {};
  private march: MarchCrowd | null = null;
  private marchTeun: Teun | null = null;
  private marchRuby = false;
  private marchJobs = new Map<PoliceOfficer, { m: Marcher; ms: number; cuffing: boolean }>();
  private noticingPip: PoliceOfficer[] = [];
  private marchText: Phaser.GameObjects.Text | null = null;
  private marchShown = -1;
  private drumButton: Phaser.GameObjects.Container | null = null;
  private drumKey = '';
  private drumCooldown = 0;
  private pressJoined = 0;
  private wasPlaying = false;
  private marchersAtEnd = 0;
  /** Read by the balance tools: marchers cuffed and bystanders who joined this run. */
  marchCuffed = 0;
  marchJoined = 0;
  /** Checkpoints: the one this run restarted at (if any), the latest reached, the level's coins by index, joined bystanders' indices, and the toast. */
  private restore: CheckpointState | null = null;
  checkpoint: CheckpointState | null = null;
  private coinIndex: number[] = [];
  private joinedIdx: number[] = [];
  private toast: Phaser.GameObjects.Text | null = null;
  /** Chapter 8: how the march pushes heavy bars. */
  private marchPush: MarchPush | null = null;

  constructor() {
    super('game');
  }

  init(data: GameSceneData): void {
    this.levelIndex = data.levelIndex ?? 0;
    this.chapterIndex = data.chapterIndex;
    this.flags = data.flags ?? getFlags();
    this.level = resolveLevel(LEVELS[this.levelIndex], this.flags);
    this.difficulty = data.difficulty ?? getDifficulty();
    this.catchTimeMs = DIFFICULTIES[this.difficulty].catchTimeMs * this.level.catchTimeFactor;
    this.assisting = false;
    this.stamina = 1;
    this.tired = false;
    this.chaseLastX = this.chaseLastY = this.chaseDirX = this.chaseDirY = this.chaseSpeed = this.chaseLostMs = 0;
    this.moveDirX = this.moveDirY = 0;
    this.officers = [];
    this.crowds = [];
    this.coins = [];
    this.runCoins = 0;
    this.bonus = 0;
    this.playerSpeed = 0;
    this.hidden = false;
    this.blockers = [...this.level.obstacles];
    this.barricades = null;
    this.playing = false;
    this.noise = 0;
    this.ringClock = 0;
    this.rings = [];
    this.trumpetPointer = null;
    this.trumpetButton = null;
    this.carrying = false;
    this.caseGround = this.caseCarried = this.caseHint = this.buttonTrumpet = this.buttonCase = null;
    this.caseMode = null;
    this.teun = null;
    this.teunHidden = false;
    this.teunButton = null;
    this.teunButtonKey = '';
    this.soundOn = false;
    this.hintCard = null;
    this.hintRing = null;
    this.noiseHint = null;
    this.trumpetOverride = false;
    this.noir = null;
    this.atmosphere = null;
    this.fpsText = null;
    this.colorBar = null;
    this.posterText = null;
    this.gate = null;
    this.secCams = [];
    this.cameraAlarms = 0;
    this.dossiers = null;
    this.filesText = null;
    this.march = null;
    this.marchTeun = null;
    this.marchRuby = false;
    this.marchJobs = new Map();
    this.noticingPip = [];
    this.marchText = null;
    this.marchShown = -1;
    this.drumButton = null;
    this.drumKey = '';
    this.drumCooldown = 0;
    this.pressJoined = 0;
    this.wasPlaying = false;
    this.marchersAtEnd = 0;
    this.marchCuffed = 0;
    this.marchJoined = 0;
    const cfg = DIFFICULTIES[this.difficulty];
    this.chaseLostMs = 0;
    PoliceOfficer.nav = new NavGrid(this.level.width, this.level.height, this.level.obstacles);
    PoliceOfficer.rules = {
      chaseSpeed: PLAYER_SPEED * cfg.chaseSpeedFactor, searchMs: cfg.searchMs, closeRange: cfg.searchCloseRange, reactMs: cfg.chaseReactMs, joinMs: cfg.chaseJoinMs,
    };
    PoliceOfficer.sight = this.level.night
      ? { night: true, lights: this.level.night.lights, darkFactor: cfg.darkRangeFactor }
      : { night: false, lights: [], darkFactor: 1 };
    this.suspicion = 0;
    this.elapsedMs = 0;
    this.finished = false;
    this.catchRun = null;
    this.locked = false;
    this.chaseHintDue = false;
    // A restart at a checkpoint: the run's time and coins as they were when Pip crossed it.
    const cp = data.checkpoint && this.level.checkpoints?.[data.checkpoint.index] ? data.checkpoint : null;
    this.restore = cp;
    this.checkpoint = cp;
    this.coinIndex = [];
    this.joinedIdx = cp ? [...cp.joined] : [];
    this.toast = null;
    this.marchPush = null;
    if (cp) {
      this.elapsedMs = cp.elapsedMs;
      this.runCoins = cp.coins;
    }
  }

  /** Where Pip starts: the level's start, or the checkpoint this run restarts at. */
  private get startPoint(): Point {
    return this.restore ? this.level.checkpoints![this.restore.index] : this.level.start;
  }

  preload(): void {
    if (wantsPainted(this.level)) loadPaintedArt(this, this.level);
    if (this.level.obstacles.some((o) => o.style === 'cityhall') && !this.textures.exists(CITY_HALL_KEY)) this.load.image(CITY_HALL_KEY, CITY_HALL_URL);
  }

  create(): void {
    const { width, height } = this.level;
    // A restart from outside the result screen (dev console, tests) must not leave it open.
    this.scene.stop('result');
    this.cameras.main.setBackgroundColor(COLORS.background);
    this.cameras.main.setBounds(0, 0, width, height);

    // Painted art (ART.painted, unless ?art=old or a file failed to load): tiled ground and painted roofs.
    const painted = wantsPainted(this.level) && paintedArtReady(this, this.level);
    this.drawStreet(painted);
    // Buildings, cars and lamp posts: baked once into one small atlas, each shown as an image where it stands.
    const roofProps = this.level.roofProps ?? [];
    // A painted car or van gets 8 units of room round its rectangle in the atlas for the mirrors that overhang it.
    // With painted ground, water lies in the ground chunks (water ground rects, with the quay edge), not in the atlas.
    const groundWater = painted && fx('ground') && (this.level.ground ?? []).some((r) => r.kind === 'water');
    const items: BakeItem[] = [];
    this.level.obstacles.forEach((o, i) => {
      if (groundWater && o.style === 'water') return;
      if (painted && o.type === 'car' && fx('vehicles')) {
        items.push({ x: o.x - 8, y: o.y - 8, width: o.width + 16, height: o.height + 16, draw: (g) => drawObstacle(g, o, i), paint: vehiclePainter(o, i, width, this.level.id) });
        return;
      }
      const roof = painted && fx('roofs') && o.type === 'building';
      items.push({
        x: o.x, y: o.y, width: o.width + 5, height: o.height + 6, draw: (g) => drawObstacle(g, o, i),
        paint: roof && !o.style ? roofPainter(o, i, roofProps, this.level.id) : roof && o.style === 'stall' ? stallPainter(o, i, this.level.id) : roof && o.style === 'fountain' ? fountainPainter(o, this.level.id) : undefined,
      });
    });
    for (const l of this.level.night?.lights ?? []) items.push({ x: l.x - 6, y: l.y - 6, width: 12, height: 12, draw: (g) => this.paintLampPost(g, l) });
    const atlas = bakeAtlas(this, 'obstacles', 10, items);
    // `?fx=-atlas` (diagnostic): the atlas is not drawn at all; the obstacles still block as before.
    if (!fx('atlas')) for (const img of atlas) img.setVisible(false);
    for (const o of this.level.obstacles) if (o.style === 'cityhall') this.layFacade(o);
    this.spots = new StandSpots(this, this.level.posters?.spots ?? [], this.level.tags ?? [], painted && this.level.posters ? posterTexture(this, this.level.id) : undefined);
    if (this.level.posters || this.level.dossiers?.length) this.gate = this.buildGate();

    const rangeFactor = DIFFICULTIES[this.difficulty].visionRangeFactor;
    this.officers = this.level.officers.map((d) => new PoliceOfficer(this, { ...d, visionRange: d.visionRange * rangeFactor }));
    // Painted levels listed in ART.legibility: the hiding disc gets a light edge, the open bars' guide and the
    // security cameras' cones more alpha.
    const legible = painted && fx('legibility') ? ART.legibility[this.level.id] : undefined;
    PoliceOfficer.coneAlpha = legible?.coneAlpha ?? 1;
    this.secCams = (this.level.cameras ?? []).map((d) => new SecurityCamera(this, d, legible?.cameraConeAlpha));
    if (this.level.dossiers?.length) this.dossiers = new Dossiers(this, this.level.dossiers);

    this.crowds = (this.level.crowds ?? []).map((d) => new Crowd(this, d, { bounds: this.level, edge: legible?.discEdge }));

    // Coins already picked up before the checkpoint this run restarts at are not placed again.
    const taken = new Set(this.restore?.coinsTaken ?? []);
    (this.level.coins ?? []).forEach((d, i) => {
      if (taken.has(i)) return;
      this.coins.push(new Coin(this, d));
      this.coinIndex.push(i);
    });

    this.bystanders = new Bystanders(this, this.level.bystanders ?? [], this.blockers, this.level.bystanderReactMs, new Set(this.joinedIdx), legible?.gatherEdge);
    if (this.level.barricades?.length) this.barricades = new Barricades(this, this.level.barricades, this.difficulty, this.blockers, legible?.guideAlpha);
    this.ringGfx = this.add.graphics().setDepth(6);

    this.player = new Character(this, this.startPoint.x, this.startPoint.y, equippedLook(), { marker: true, animated: true }).setDepth(30);
    // At night Pip sits in his own hole of light in the darkness, about 80 percent as bright as in the day.
    if (this.level.night) this.player.setImageTint(0xcdcdcd);
    this.cameras.main.startFollow(this.player, true, 1, 0.15);
    if (this.level.teun) this.teun = new Teun(this, this.level.teun.x, this.level.teun.y, !!this.level.night, TEUN.restlessSec * (TEUN.restlessFactor[this.difficulty] ?? 1) * 1000);

    if (this.level.march) this.buildMarch();
    if (this.level.instrumentCase) this.buildCase();
    this.meter = new Bar(this, 40);
    this.staminaBar = new Bar(this, 40);
    this.camBar = new Bar(this, 40);
    this.hiddenIcon = this.buildHiddenIcon();

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({
      up: K.UP, down: K.DOWN, left: K.LEFT, right: K.RIGHT, w: K.W, a: K.A, s: K.S, d: K.D, shift: K.SHIFT, space: K.SPACE, x: K.X, e: K.E, t: K.T,
    }) as typeof this.keys;
    if (this.level.trumpet && this.sys.game.device.input.touch) this.buildTrumpetButton();
    if (this.teun) this.buildTomButton();
    if (this.marchTeun) this.buildDrumButton();
    this.joystick = new VirtualJoystick(this, (p) => this.onTeunButton(p) || this.onDrumButton(p) || this.onTrumpetButton(p));

    this.timerText = this.add
      .text(16, 14, '', { fontFamily: 'Arial, sans-serif', fontSize: '26px', color: COLORS.text, stroke: '#000', strokeThickness: 4 })
      .setScrollFactor(0)
      .setDepth(90);
    const chapter = this.chapterIndex !== undefined ? CHAPTERS[this.chapterIndex] : undefined;
    this.add
      .text(GAME_WIDTH - 16, 14, chapter ? `${this.chapterIndex! + 1}. ${chapter.title}` : this.level.name, { fontFamily: 'Arial, sans-serif', fontSize: '22px', color: COLORS.text, stroke: '#000', strokeThickness: 4 })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(90);
    this.add
      .text(GAME_WIDTH - 16, 44, DIFFICULTIES[this.difficulty].label, { fontFamily: 'Arial, sans-serif', fontSize: '18px', color: '#d0d2da', stroke: '#000', strokeThickness: 3 })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(90);
    this.coinLabel = new CoinLabel(this, 16, 64, this.runCoins).setScrollFactor(0).setDepth(90);
    if (this.level.trumpet || this.teun) this.buildNoiseMeter();
    if (this.level.posters) {
      this.posterText = this.add
        .text(16, 92, '', { fontFamily: 'Arial, sans-serif', fontSize: '20px', color: COLORS.text, stroke: '#000', strokeThickness: 4 })
        .setScrollFactor(0)
        .setDepth(90);
      this.updatePosterText();
    }
    if (this.dossiers) {
      this.filesText = this.add
        .text(16, 92, '', { fontFamily: 'Arial, sans-serif', fontSize: '20px', color: COLORS.text, stroke: '#000', strokeThickness: 4 })
        .setScrollFactor(0)
        .setDepth(90);
      this.updateFilesText();
    }
    if (this.march) this.buildMarchCounter();
    this.closedHint = this.add
      .text(GAME_WIDTH / 2, 890, '', { fontFamily: 'Arial, sans-serif', fontSize: '20px', color: '#ffd23f', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(90);
    if (getShowFps()) {
      this.fpsText = this.add
        .text(8, GAME_HEIGHT - 8, '', { fontFamily: 'Arial, sans-serif', fontSize: '16px', color: '#9fe3ff', stroke: '#000', strokeThickness: 3 })
        .setOrigin(0, 1)
        .setScrollFactor(0)
        .setDepth(95);
    }
    this.assistHint = this.add
      .text(GAME_WIDTH / 2, 925, '', { fontFamily: 'Arial, sans-serif', fontSize: '18px', color: '#7be08f', stroke: '#000', strokeThickness: 3 })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(90)
      .setAlpha(0.85);

    if (this.level.noir || this.level.night) {
      // Everything in the world goes into the filtered layer, except Pip, his
      // suspicion bar and hidden icon (always in colour) and the HUD (scroll factor 0).
      const keep = new Set<Phaser.GameObjects.GameObject>([this.player, ...this.meter.objects, ...this.staminaBar.objects, this.hiddenIcon, ...this.spots.overlay, ...(this.teun?.objects ?? []), ...this.camBar.objects, ...this.secCams.flatMap((c) => c.objects), ...(this.dossiers?.objects ?? []), ...(this.march?.objects ?? []), ...(this.marchTeun?.objects ?? []), ...(this.march ? this.officers.map((o) => o.liftSprite(29.47)) : [])]);
      const world = this.children.list.filter((o) => !keep.has(o) && (o as unknown as { scrollFactorX?: number }).scrollFactorX !== 0);
      const cfg = DIFFICULTIES[this.difficulty];
      const night = this.level.night ? { lamps: this.level.night.lights, darkness: cfg.darkness, pipRadius: cfg.pipLightRadius, width: this.level.width, height: this.level.height } : null;
      this.noir = new Noir(this, this.level.noir?.zones ?? [], night, !!this.level.noir);
      this.noir.adopt(world);
      this.noir.layer.setDepth(29);
      if (this.level.noir) this.atmosphere = new Atmosphere(this, this.level, this.noir, painted);
    }
    // The barricade lamps and countdown are lights: above the gray layer and the darkness.
    this.barricades?.buildOverlay();
    // ?ground=debug: the painted ground's rects and curbs over the level, outside the gray layer.
    if (wantsGroundDebug()) drawGroundDebug(this, this.level);
  }

  update(_time: number, delta: number): void {
    // A hint card pauses everything until it is closed.
    if (this.hintCard) return;
    // Cap the step so a background tab or a hitch does not teleport anyone.
    const dt = Math.min(delta, 50);
    // A decided instant catch plays its run-up and grab; anything else finished does nothing.
    if (this.finished) {
      if (this.catchRun) this.updateCatch(dt);
      return;
    }
    this.elapsedMs += dt;

    // Barricades move first; one that closes on Pip shoves him out along the street before he moves.
    this.barricades?.update(dt, this.crowds, this.marchPush);
    this.barricades?.shove(this.player, PLAYER_RADIUS, dt, this.level.obstacles, this.moveDirX, this.moveDirY);
    this.updateCase();
    this.updateTeun(dt);
    this.updateTrumpet(dt);
    this.movePlayer(dt);
    this.updateCheckpoints();
    this.updateMarch(dt);
    this.collectCoins();
    this.collectDossiers();
    for (const o of this.officers) o.update(dt);
    for (const c of this.crowds) c.update(dt);
    const cfg = DIFFICULTIES[this.difficulty];
    // In the march the trumpet does not gather bystanders around Pip: the ones in reach join the march instead (updateMarch).
    this.bystanders.update(dt, this.player.x, this.player.y, this.playing && !this.march, this.hearingRadius, cfg.lingerMs);
    this.updateSpots(dt);
    this.noir?.update(dt, this.cameras.main.worldView, this.player.x, this.player.y, this.soundOn, this.hearingRadius, this.rings, RING_LIFE_MS, this.officers, this.soundSrc);
    this.atmosphere?.update(dt);
    this.updateDetection(dt);
    // A catch decided this frame: the grab plays from the next frame on (updateCatch); nothing else runs now.
    if (this.catchRun) return;
    this.updateCameras(dt);
    this.updateMarchOfficers(dt);
    this.updateHints(dt);

    this.timerText.setText(formatTime(this.elapsedMs));
    if (this.fpsText && this.time.now - this.fpsAt > 400) {
      this.fpsAt = this.time.now;
      this.fpsText.setText(`${Math.round(this.game.loop.actualFps)} fps`);
    }

    const atFinish = this.inRect(this.player.x, this.player.y, this.level.finish);
    const open = this.finishOpen();
    // With Teun in the level the exit opens only when he has caught up with Pip.
    const teunHere = !this.teun || Math.hypot(this.teun.x - this.player.x, this.teun.y - this.player.y) <= TEUN.finishRange;
    const closedMsg = !this.postersUp() ? `Put up ${this.level.posters!.required} posters first` : `Find all ${this.dossiers?.total} files first`;
    this.closedHint.setText(atFinish && !open ? closedMsg : atFinish && !teunHere ? 'Wait for Tom' : '');
    if (atFinish && open && teunHere) {
      if (this.march) this.marchersAtEnd = this.march.countNear(this.player.x, this.player.y, this.march.length + MARCH.finishSlack);
      this.end('complete');
    }
  }

  private movePlayer(dt: number): void {
    let dx = 0;
    let dy = 0;
    let sprint: boolean;
    let keyboard = false;
    const k = this.keys;
    if (k.left.isDown || k.a.isDown) dx -= 1;
    if (k.right.isDown || k.d.isDown) dx += 1;
    if (k.up.isDown || k.w.isDown) dy -= 1;
    if (k.down.isDown || k.s.isDown) dy += 1;
    if (dx !== 0 || dy !== 0) {
      // Shift walks at crowd pace, since keys have no half-press like the joystick.
      const len = Math.hypot(dx, dy) / (k.shift.isDown ? WALK_FACTOR : 1);
      dx /= len;
      dy /= len;
      keyboard = true;
      // X breaks cover in every chapter; Space only ever plays the trumpet.
      sprint = k.x.isDown;
    } else {
      dx = this.joystick.vector.x;
      dy = this.joystick.vector.y;
      sprint = Math.hypot(dx, dy) >= ASSIST_BREAK_STRENGTH;
    }

    // Crowd pace assist: slow to the group's pace so the player stays hidden
    // without precise thumb control. Sprint or a full push breaks out.
    if (this.playing) {
      dx *= TRUMPET_SPEED_FACTOR;
      dy *= TRUMPET_SPEED_FACTOR;
    }
    // Carrying Ruby's case lowers Pip's top speed to a fraction (the crowd assist below still works on the real speed).
    const load = this.carrying ? CASE_SPEED_FACTOR : 1;
    dx *= load;
    dy *= load;
    const wanted = Math.hypot(dx, dy) * PLAYER_SPEED;
    const cap = sprint ? Infinity : this.assistCap(dx, dy);
    this.assisting = wanted > cap;
    if (this.assisting) {
      dx *= cap / wanted;
      dy *= cap / wanted;
    }
    if (this.level.chaseMode) {
      // Stamina: running faster than crowd pace drains it; empty, Pip is capped near crowd pace until it recovers.
      const sc = DIFFICULTIES[this.difficulty];
      let speed = Math.hypot(dx, dy) * PLAYER_SPEED;
      const tiredCap = PLAYER_SPEED * sc.staminaTiredFactor * load;
      if (this.tired && speed > tiredCap) {
        dx *= tiredCap / speed;
        dy *= tiredCap / speed;
        speed = tiredCap;
      }
      // Stamina is spent on the effort Pip makes, not on the slower speed the load leaves him.
      this.updateStamina(dt, speed / load);
    }
    this.assistHint.setText(this.assisting ? (keyboard ? 'Hold X to break cover' : 'Push to the edge to break cover') : '');

    const step = (PLAYER_SPEED * dt) / 1000;
    const fromX = this.player.x;
    const fromY = this.player.y;
    // Move each axis separately so the player slides along walls.
    this.player.x = this.resolveAxis(this.player.x + dx * step, this.player.y, 'x');
    this.player.y = this.resolveAxis(this.player.x, this.player.y + dy * step, 'y');
    // Measured after collision, so pushing into a wall counts as standing still.
    this.playerSpeed = dt > 0 ? (Math.hypot(this.player.x - fromX, this.player.y - fromY) * 1000) / dt : 0;
    const moved = Math.hypot(this.player.x - fromX, this.player.y - fromY);
    if (moved > 0.05) {
      this.moveDirX = (this.player.x - fromX) / moved;
      this.moveDirY = (this.player.y - fromY) / moved;
    }
    this.player.updateMotion(dx, dy, dt);
  }

  private collectCoins(): void {
    for (const c of this.coins) {
      if (c.collected || Math.hypot(c.x - this.player.x, c.y - this.player.y) > COIN_PICKUP_RADIUS) continue;
      c.collect();
      this.runCoins += c.value;
      this.coinLabel.setValue(this.runCoins);
      this.tweens.killTweensOf(this.coinLabel);
      this.coinLabel.setScale(1);
      this.tweens.add({ targets: this.coinLabel, scale: 1.25, duration: 90, yoyo: true });
      playCoin(this, c.valuable);
    }
  }

  /** Speed cap from the crowd pace assist for input (dx, dy), or Infinity when it does not apply. */
  private assistCap(dx: number, dy: number): number {
    const len = Math.hypot(dx, dy);
    if (len === 0) return Infinity;
    const minDot = Math.cos(Phaser.Math.DegToRad(ASSIST_ANGLE_DEG));
    let marching = 0;
    let standing = false;
    for (const c of this.crowds) {
      if (!c.contains(this.player.x, this.player.y)) continue;
      if (c.speed === 0) standing = true;
      else if ((dx * c.headingX + dy * c.headingY) / len >= minDot) {
        // Ahead of the centre: slower than the group; behind: a little faster. The player drifts back to the middle.
        const ahead = (this.player.x - c.x) * c.headingX + (this.player.y - c.y) * c.headingY;
        const factor = Phaser.Math.Clamp(1 - ahead / ASSIST_SETTLE_DIST, ASSIST_PACE_MIN, ASSIST_PACE_MAX);
        marching = Math.max(marching, c.speed * factor);
      }
    }
    if (marching > 0) return marching;
    // Gathered bystanders follow Pip in any direction, at their walking pace.
    if (this.bystanders.contains(this.player.x, this.player.y)) return this.bystanders.speed * 0.95;
    // The march follows Pip in any direction too: the same cap at its pace.
    if (this.march?.contains(this.player.x, this.player.y)) return this.march.speed * ASSIST_FLOOR_FACTOR;
    return standing ? HIDE_SPEED_FLOOR * ASSIST_FLOOR_FACTOR : Infinity;
  }

  /** Drains stamina above crowd pace, recovers it at or below (twice as fast hidden or in darkness), and draws the bar under Pip. */
  private updateStamina(dt: number, speed: number): void {
    const cfg = DIFFICULTIES[this.difficulty];
    const pace = PLAYER_SPEED * WALK_FACTOR;
    if (speed > pace * 1.02) {
      this.stamina -= ((speed - pace) / (PLAYER_SPEED - pace)) * (dt / 1000) / cfg.staminaDrainSec * (this.carrying ? CASE_DRAIN_FACTOR : 1);
    } else {
      const rest = this.hidden || (!!this.level.night && PoliceOfficer.rangeFactorAt(this.player.x, this.player.y) < 1);
      this.stamina += (dt / 1000) * (rest ? cfg.staminaRestFactor : 1) / cfg.staminaRecoverSec;
    }
    this.stamina = Phaser.Math.Clamp(this.stamina, 0, 1);
    if (this.stamina <= 0) this.tired = true;
    else if (this.tired && this.stamina >= cfg.staminaResume) this.tired = false;
  }

  private drawStamina(): void {
    if (!this.level.chaseMode) return;
    const color = this.tired ? 0xe05a4f : this.stamina < 0.3 ? 0xffd23f : 0x7be08f;
    this.staminaBar.place(this.player.x - 20, this.player.y + 30 * CHARACTER_SCALE, 40, 5, 2, this.stamina, color);
  }

  /** Returns the corrected coordinate on one axis after pushing out of blockers and world edges. */
  private resolveAxis(x: number, y: number, axis: 'x' | 'y'): number {
    const ghost = this.barricades?.ghost;
    return slideAxis(this.player.x, this.player.y, x, y, axis, PLAYER_RADIUS, this.blockers, this.level.width, this.level.height, ghost && ((b) => ghost.has(b)));
  }

  private updateDetection(dt: number): void {
    const { x, y } = this.player;
    // Hidden while inside a group and not outpacing it by more than the margin.
    this.hidden =
      this.crowds.some((c) => c.contains(x, y) && this.playerSpeed <= Math.max(c.speed * HIDE_SPEED_MARGIN, HIDE_SPEED_FLOOR)) ||
      this.bystanders.hides(x, y, this.playerSpeed) ||
      !!this.march?.hides(x, y, this.playerSpeed);
    // Who notices Pip this frame. Searching officers only notice a hidden player (crowd, or dark at night) at close range.
    const noticingPip = this.officers.filter((o) => o.notices(x, y, this.blockers, this.hidden));
    this.noticingPip = noticingPip;
    // Teun is seen by the same rules (cones, night range, crowds, close range for searchers).
    const teun = this.teun;
    const noticingTeun = teun ? this.officers.filter((o) => o.notices(teun.x, teun.y, this.blockers, this.teunHidden)) : [];
    const noticing = teun ? [...new Set([...noticingPip, ...noticingTeun])] : noticingPip;
    // In chase levels only officers that are not already chasing or searching fill the meter.
    const pipSeen = this.level.chaseMode ? noticingPip.some((o) => o.watching) : noticingPip.length > 0;
    const teunSeen = noticingTeun.some((o) => o.watching);
    const seen = pipSeen || teunSeen;
    const rate = Math.max(pipSeen ? (this.hidden ? HIDDEN_DETECTION_RATE : 1) : 0, teunSeen ? (this.teunHidden ? HIDDEN_DETECTION_RATE : 1) : 0);
    this.suspicion = seen
      ? this.suspicion + dt * rate
      : Math.max(0, this.suspicion - dt * SUSPICION_DECAY);
    const alert = Math.min(1, this.suspicion / this.catchTimeMs);

    for (const o of this.officers) {
      const seesPlayer = seen && noticing.includes(o);
      o.drawCone(this.blockers, o.chasing ? 1 : seesPlayer ? alert : 0);
    }

    // The bar sits over whoever is being watched: Pip, or Teun when only he is seen.
    const watched = teun && teunSeen && !pipSeen ? teun.body : this.player;
    if (alert > 0) this.meter.place(watched.x - 20, watched.y - 32 * CHARACTER_SCALE, 40, 6, 2, alert, COLORS.coneAlert);
    else this.meter.hide();

    this.drawStamina();
    this.hiddenIcon.setVisible(this.hidden).setPosition(x, y - 58 * CHARACTER_SCALE);

    if (this.level.chaseMode) this.updateChase(dt, noticing, noticingPip, noticingTeun);
    else if (this.suspicion >= this.catchTimeMs) this.startCatch(noticingPip);
  }

  /**
   * Instant-catch levels: the meter is full, so Pip is caught now (finished turns true at once, as before, and the
   * suspicion stays full: the balance tools count the catch here). Instead of ending at once, input locks, Pip
   * stops, and the nearest officer who saw him runs up with a "!" (updateCatch), grabs him, and then the Caught
   * screen shows. Other officers go on as usual; nothing can start a second catch, since detection stops.
   */
  private startCatch(noticing: PoliceOfficer[], victim: Character = this.player, reach = PLAYER_RADIUS + OFFICER_RADIUS): void {
    const { x, y } = victim;
    const officer = [...noticing].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
    this.finished = true;
    if (!officer) {
      this.end('caught');
      return;
    }
    this.locked = true;
    this.staminaBar.hide();
    this.camBar.hide();
    this.caseHint?.setText('');
    this.playing = false;
    this.player.setTrumpet(false);
    this.player.updateMotion(0, 0, 0);
    this.playerSpeed = 0;
    this.hiddenIcon.setVisible(false);
    this.assistHint.setText('');
    this.closedHint.setText('');
    officer.beginArrest(x, y, reach, CATCH_RUN_MAX_MS);
    this.catchRun = { officer, victim, ms: 0, grabMs: -1 };
  }

  /** The catch run-up: the world goes on, Pip stands; once the officer reaches him, the grab, then the Caught screen. */
  private updateCatch(dt: number): void {
    const run = this.catchRun!;
    run.ms += dt;
    this.barricades?.update(dt, this.crowds, this.marchPush);
    this.updateTrumpet(dt);
    for (const o of this.officers) o.update(dt);
    for (const c of this.crowds) c.update(dt);
    const cfg = DIFFICULTIES[this.difficulty];
    this.bystanders.update(dt, this.player.x, this.player.y, false, this.hearingRadius, cfg.lingerMs);
    this.noir?.update(dt, this.cameras.main.worldView, this.player.x, this.player.y, this.soundOn, this.hearingRadius, this.rings, RING_LIFE_MS, this.officers, this.soundSrc);
    this.atmosphere?.update(dt);
    // Cameras keep sweeping, but see nothing and call nobody.
    if (this.secCams.length) {
      const sweep = Phaser.Math.DegToRad(CAMERAS.sweepDegPerSec[this.difficulty] ?? CAMERAS.sweepDegPerSec.normal);
      for (const c of this.secCams) {
        c.update(dt, sweep);
        c.drawCone(this.blockers, this.cameras.main.worldView);
      }
    }
    for (const o of this.officers) o.drawCone(this.blockers, o === run.officer ? 1 : 0);
    if (run.grabMs < 0) {
      // Arrived, or (should never be needed) out of time: grab where he stands.
      if (run.officer.arrestArrived || run.ms >= CATCH_RUN_MAX_MS + 150) {
        run.grabMs = 0;
        this.grab(run.officer, run.victim);
      }
      return;
    }
    run.grabMs += dt;
    if (run.grabMs >= CATCH_GRAB_MS) {
      this.catchRun = null;
      this.end('caught');
    }
  }

  /**
   * The grab: Pip turns to the officer and falls (the march's and Police mode's fall: a quarter turn and a 9-unit
   * slide, on the container like every fall, since the motion driver poses the inner images every frame), and the
   * cuffs pop up on him.
   */
  private grab(officer: PoliceOfficer, p: Character): void {
    p.rotation = Math.atan2(officer.y - p.y, officer.x - p.x) + Math.PI / 2;
    const side = p.rotation + Math.PI / 2;
    this.tweens.add({ targets: p, rotation: p.rotation + Math.PI / 2, x: p.x + Math.cos(side) * 9, y: p.y + Math.sin(side) * 9, duration: 280, ease: 'Quad.easeOut' });
    const cuffs = this.add.image(0, 2, this.cuffsTexture()).setScale(0.3).setAlpha(0);
    p.add(cuffs);
    this.tweens.add({ targets: cuffs, alpha: 1, scale: 0.8, duration: 220, delay: 60, ease: 'Back.easeOut' });
    this.cameras.main.shake(140, 0.004);
  }

  /** The cuffs drawn once into a texture (the march's and Police mode's drawing). */
  private cuffsTexture(): string {
    const key = 'catch-cuffs';
    if (!this.textures.exists(key)) {
      const g = this.make.graphics({}, false);
      g.lineStyle(4, 0x1d1f2b, 1).strokeCircle(10, 10, 6).strokeCircle(22, 10, 6);
      g.lineStyle(2.5, 0xd8dde8, 1).strokeCircle(10, 10, 6).strokeCircle(22, 10, 6);
      g.generateTexture(key, 32, 20);
      g.destroy();
    }
    return key;
  }

  /**
   * Chase rule. A full meter sends the officers who see Pip after him; a chasing
   * officer alerts every officer within the difficulty's radius, who join. They all
   * run to where any chaser last saw Pip. When none sees him they keep running, at chase
   * speed, to where he would be had he held his heading and speed, for chasePursuitMs; then they all search. A searching officer who notices Pip chases again.
   * Only a chasing officer touching Pip catches him.
   */
  private updateChase(dt: number, noticing: PoliceOfficer[], noticingPip: PoliceOfficer[], noticingTeun: PoliceOfficer[]): void {
    const { x, y } = this.player;
    const cfg = DIFFICULTIES[this.difficulty];
    // Whoever an officer noticed is where he heads: Pip first, Teun when only he was seen.
    const pip = this.subjectPip();
    const teun = this.teun ? this.subjectTeun() : null;
    const target = (o: PoliceOfficer) => (noticingPip.includes(o) || !teun ? pip : teun);
    if (this.suspicion >= this.catchTimeMs) {
      const first = noticing.find((o) => o.watching);
      for (const o of noticing) if (o.watching) o.beginChase(target(o).x, target(o).y, cfg.chaseReactMs);
      if (this.chapterIndex !== undefined && !hasSeenHint(FIRST_CHASE_HINT)) this.chaseHintDue = true;
      this.markSeen(first ? target(first) : pip);
      this.suspicion = 0;
    }
    for (const o of noticing) if (o.searching) o.beginChase(target(o).x, target(o).y, cfg.chaseReactMs);

    let chasers = this.officers.filter((o) => o.chasing);
    if (!chasers.length) return;
    // Officers within reach of a chaser join, wherever they are in their routine.
    for (const o of this.officers) {
      if (o.chasing) continue;
      if (chasers.some((c) => Math.hypot(c.x - o.x, c.y - o.y) <= cfg.chaseAlertRadius)) o.beginChase(this.chaseLastX, this.chaseLastY, cfg.chaseJoinMs);
    }
    chasers = this.officers.filter((o) => o.chasing);

    if (chasers.some((o) => noticingPip.includes(o))) {
      this.markSeen(pip);
    } else if (teun && chasers.some((o) => noticingTeun.includes(o))) {
      this.markSeen(teun);
    } else {
      this.chaseLostMs += dt;
    }
    // Sight lost: run to where Pip would be by now on his last heading, not to where he was.
    const along = Math.min(this.chaseSpeed * (this.chaseLostMs / 1000), this.clearReach(this.chaseSpeed * (cfg.chasePursuitMs / 1000)));
    const tx = this.chaseLastX + this.chaseDirX * along, ty = this.chaseLastY + this.chaseDirY * along;
    for (const o of chasers) o.chaseTo(tx, ty);
    if (this.chaseLostMs >= cfg.chasePursuitMs) {
      this.startSearch(chasers);
      this.chaseLostMs = 0;
    }
    // An officer reaching either of them ends the run.
    // The catch is decided now (finished turns true in this frame, as before), and the grab plays with the nearest
    // chaser who touched Pip (or, when only Tom was reached, with the one who reached Tom, who falls instead).
    const t = this.teun;
    const onPip = chasers.filter((o) => Math.hypot(o.x - x, o.y - y) <= PLAYER_RADIUS + OFFICER_RADIUS);
    const onTom = t ? chasers.filter((o) => Math.hypot(o.x - t.x, o.y - t.y) <= TEUN.radius + OFFICER_RADIUS) : [];
    if (onPip.length) this.startCatch(onPip);
    else if (onTom.length) this.startCatch(onTom, t!.body, TEUN.radius + OFFICER_RADIUS);
  }

  /** How far (up to max units, in steps of 20) the line from the last seen spot along Pip's heading stays clear of walls. */
  private clearReach(max: number): number {
    const nav = PoliceOfficer.nav;
    if (!nav) return max;
    let len = 0;
    for (let d = 20; d <= max; d += 20) {
      const px = this.chaseLastX + this.chaseDirX * d, py = this.chaseLastY + this.chaseDirY * d;
      if (!nav.isFree(px, py) || !nav.clear(this.chaseLastX, this.chaseLastY, px, py)) break;
      len = d;
    }
    return len;
  }

  /** A chaser sees Pip (or Teun) now: remember where, which way he was heading and how fast. */
  private markSeen(s: { x: number; y: number; dirX: number; dirY: number; speed: number }): void {
    this.chaseLastX = s.x;
    this.chaseLastY = s.y;
    this.chaseDirX = s.dirX;
    this.chaseDirY = s.dirY;
    this.chaseSpeed = s.speed;
    this.chaseLostMs = 0;
  }

  private subjectPip() {
    return { x: this.player.x, y: this.player.y, dirX: this.moveDirX, dirY: this.moveDirY, speed: this.playerSpeed };
  }

  private subjectTeun() {
    const t = this.teun!;
    return { x: t.x, y: t.y, dirX: t.dirX, dirY: t.dirY, speed: t.speed };
  }

  /**
   * The chasers lost Pip. Points are laid along the line he was heading (his last seen speed times
   * searchAheadSec, up to searchAheadMax, stopping at the first wall) with a point to each side of
   * the line's middle and end, and around the last seen spot. The officers split them: each starts
   * at a different one and checks the rest in turn.
   */
  private startSearch(chasers: PoliceOfficer[]): void {
    const cfg = DIFFICULTIES[this.difficulty];
    const nav = PoliceOfficer.nav;
    const x0 = this.chaseLastX, y0 = this.chaseLastY;
    const free = (x: number, y: number) => !nav || nav.isFree(x, y);
    const reach = Math.min(cfg.searchAheadMax, this.chaseSpeed * cfg.searchAheadSec);
    const len = reach >= 40 ? this.clearReach(reach) : 0;
    const pts: Point[] = [];
    const at = (d: number, side: number): void => {
      const px = x0 + this.chaseDirX * d - this.chaseDirY * side, py = y0 + this.chaseDirY * d + this.chaseDirX * side;
      if (free(px, py) && (!nav || nav.clear(x0, y0, px, py) || nav.findPath(x0, y0, px, py).length > 0)) pts.push({ x: px, y: py });
    };
    if (len >= 40) {
      // Along the line, nearest first, then the sides of its middle and end.
      for (let k = 1; k <= 3; k++) at((len * k) / 3, 0);
      at(len / 2, cfg.searchSpread);
      at(len / 2, -cfg.searchSpread);
      at(len, cfg.searchSpread);
      at(len, -cfg.searchSpread);
    }
    pts.unshift({ x: x0, y: y0 });
    const n = chasers.length;
    chasers.forEach((o, i) => {
      const from = Math.floor((i * pts.length) / n);
      o.startSearch(x0, y0, pts.map((_, k) => pts[(from + k) % pts.length]));
    });
  }

  /** Small bubble with three heads, shown above the player while hidden in a crowd. */
  private buildHiddenIcon(): Phaser.GameObjects.Container {
    const g = this.add.graphics();
    g.fillStyle(0x1d1f2b, 0.85).fillRoundedRect(-17, -11, 34, 22, 8);
    g.lineStyle(2, 0x7be08f, 1).strokeRoundedRect(-17, -11, 34, 22, 8);
    g.fillStyle(0x7be08f, 1);
    g.fillCircle(-9, 1, 4).fillCircle(9, 1, 4);
    g.fillStyle(0xffffff, 1).fillCircle(0, -1, 5);
    return this.add.container(0, 0, [g]).setDepth(41).setVisible(false);
  }

  /** Hearing radius for the trumpet: larger at night, when sound carries further. */
  private get hearingRadius(): number {
    const cfg = DIFFICULTIES[this.difficulty];
    // Ma Ruby's horn in the march carries the trumpet further.
    return cfg.hearingRadius * (this.level.night ? cfg.nightHearingFactor : 1) * (this.marchRuby ? MARCH.rubyReachFactor : 1);
  }

  private get alertRadius(): number {
    const cfg = DIFFICULTIES[this.difficulty];
    return cfg.alertRadius * (this.level.night ? cfg.nightAlertFactor : 1);
  }

  /** The finish is closed until enough posters are up and every dossier is held. */
  private finishOpen(): boolean {
    return this.postersUp() && (!this.dossiers || this.dossiers.held >= this.dossiers.total);
  }

  private postersUp(): boolean {
    return !this.level.posters || this.spots.postersDone >= this.level.posters.required;
  }

  /** Dossiers: pick up the one Pip walks over, count it, and open the exit once all are held. */
  private collectDossiers(): void {
    const d = this.dossiers;
    if (!d) return;
    if (d.update(this.player.x, this.player.y)) {
      playCoin(this, true);
      this.updateFilesText();
      this.tweens.killTweensOf(this.filesText!);
      this.filesText!.setScale(1);
      this.tweens.add({ targets: this.filesText, scale: 1.3, duration: 120, yoyo: true });
      if (this.finishOpen()) {
        this.gate?.destroy();
        this.gate = null;
      }
    }
    d.drawGuides(this.cameras.main.worldView);
  }

  private updateFilesText(): void {
    const d = this.dossiers;
    if (!d || !this.filesText) return;
    this.filesText.setText(`Files ${d.held}/${d.total}`).setColor(d.held >= d.total ? '#7be08f' : COLORS.text);
  }

  /**
   * Security cameras: each sweeps, and its meter fills while it sees Pip (a hidden Pip, in a crowd at its pace or a
   * gathered group, is not picked out) and drains when it does not. A full meter raises an alarm; the camera never
   * catches him itself. The fullest meter shows as a cyan bar over Pip.
   */
  private updateCameras(dt: number): void {
    if (!this.secCams.length) return;
    const sweep = Phaser.Math.DegToRad(CAMERAS.sweepDegPerSec[this.difficulty] ?? CAMERAS.sweepDegPerSec.normal);
    const fill = dt / (CAMERAS.fillMs[this.difficulty] ?? CAMERAS.fillMs.normal);
    const view = this.cameras.main.worldView;
    const { x, y } = this.player;
    let top = 0;
    for (const c of this.secCams) {
      c.update(dt, sweep);
      const sees = !this.hidden && c.sees(x, y, this.blockers);
      c.meter = sees ? c.meter + fill : Math.max(0, c.meter - fill * CAMERAS.drainFactor);
      if (c.meter >= 1) this.cameraAlarm(c, x, y);
      top = Math.max(top, c.meter);
      c.drawCone(this.blockers, view);
    }
    if (top > 0) this.camBar.place(x - 20, y - 32 * CHARACTER_SCALE - 9, 40, 5, 2, top, 0x39d4ff);
    else this.camBar.hide();
  }

  /** A camera's meter is full: it blinks, and the nearest guards (by walking distance) go to look where Pip stood. */
  private cameraAlarm(cam: SecurityCamera, x: number, y: number): void {
    cam.alarm();
    this.cameraAlarms++;
    const free = this.officers.filter((o) => !o.chasing && !o.searching);
    const near = free.map((o) => ({ o, d: o.walkDistanceTo(x, y) })).filter((e) => e.d < Infinity).sort((a, b) => a.d - b.d);
    for (const { o } of near.slice(0, CAMERAS.alarmGuards)) o.investigate(x, y, CAMERAS.searchMs);
    this.cameras.main.flash(160, 255, 60, 60);
  }

  /** Posters and tags: progress at the spot Pip stands on, and what a finished one does. */
  private updateSpots(dt: number): void {
    const done = this.spots.update(dt, this.player.x, this.player.y, this.playerSpeed);
    this.spots.drawGuides(this.cameras.main.worldView, this.player.x, this.player.y, this.time.now);
    if (!done) return;
    if (done.kind === 'poster') {
      const posters = this.level.posters!;
      if (this.spots.postersDone > posters.required) this.addRunCoins(posters.bonusCoins);
      const half = POSTER_ZONE / 2;
      this.noir?.colorArea({ x: done.markX - half, y: done.markY - half, width: POSTER_ZONE, height: POSTER_ZONE }, done.markX, done.markY);
      this.updatePosterText();
      if (this.finishOpen()) this.gate?.destroy();
      if (this.finishOpen()) this.gate = null;
    } else if (done.tag) {
      this.addRunCoins(done.tag.coins);
    }
  }

  private addRunCoins(amount: number): void {
    if (amount <= 0) return;
    this.runCoins += amount;
    this.coinLabel.setValue(this.runCoins);
    this.tweens.killTweensOf(this.coinLabel);
    this.coinLabel.setScale(1);
    this.tweens.add({ targets: this.coinLabel, scale: 1.25, duration: 90, yoyo: true });
    playCoin(this, true);
  }

  private updatePosterText(): void {
    const p = this.level.posters;
    if (!p || !this.posterText) return;
    const n = this.spots.postersDone;
    this.posterText.setText(n < p.required ? `Posters ${n}/${p.required}` : `Posters ${n}/${this.spots.posterCount}`).setColor(n < p.required ? COLORS.text : '#7be08f');
  }

  /** Bars across the finish while it is closed. */
  private buildGate(): Phaser.GameObjects.Container {
    const f = this.level.finish;
    const g = this.add.graphics();
    g.fillStyle(0x1d1f2b, 0.75).fillRect(f.x, f.y, f.width, f.height);
    g.fillStyle(0x9aa0aa, 1);
    for (let x = f.x + 8; x < f.x + f.width; x += 22) g.fillRect(x, f.y, 6, f.height);
    g.fillRect(f.x, f.y + f.height - 10, f.width, 6);
    const label = this.add
      .text(f.x + f.width / 2, f.y + f.height / 2 - 6, 'CLOSED', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '22px', color: '#ffd23f', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0.5);
    return this.add.container(0, 0, [g, label]).setDepth(12);
  }

  /** Street lamp posts (the warm pools are painted into the street). */
  private paintLampPost(g: Phaser.GameObjects.Graphics, l: { x: number; y: number }): void {
    g.fillStyle(0x2b2d33, 1).fillCircle(l.x, l.y, 6);
    g.fillStyle(0xfff1b8, 1).fillCircle(l.x, l.y, 3.5);
  }

  /** Reads the trumpet input, fills or drains the noise meter, calls officers when it fills, draws the rings. */
  private updateTrumpet(dt: number): void {
    if (!this.level.trumpet && !this.teun) return;
    const cfg = DIFFICULTIES[this.difficulty];
    this.playing = !this.locked && !!this.level.trumpet && !this.carrying && (this.trumpetOverride || this.keys.space.isDown || this.trumpetPointer !== null);
    // Teun's drum is trumpet noise from where he stands, noiseStrength times as loud (chapter 5's Teun, or chapter 8's on the DRUM button).
    const drummer = this.teun ?? this.marchTeun;
    const drum = !this.locked && drummer !== null && drummer.drumming;
    const source = drum ? drummer!.body : this.player;
    this.soundOn = this.playing || drum;
    this.player.setTrumpet(this.playing);
    this.soundSrc.x = source.x;
    this.soundSrc.y = source.y;
    const rise = (this.playing ? cfg.noiseRisePerSec : 0) + (drum ? cfg.noiseRisePerSec * TEUN.noiseStrength : 0);
    this.noise = Phaser.Math.Clamp(this.noise + (dt / 1000) * (rise > 0 ? rise : -cfg.noiseFallPerSec), 0, 1);
    if (this.noise >= 1) {
      // Too loud: officers within hearing come to look where the sound is now, walking round buildings on the navigation grid.
      // One whose walk is more than NOISE_WALK_FACTOR times the hearing distance is too far round to bother.
      const { x, y } = this.soundSrc;
      const called: PoliceOfficer[] = [];
      for (const o of this.officers) {
        if (Math.hypot(o.x - x, o.y - y) <= this.alertRadius && o.walkDistanceTo(x, y) <= this.alertRadius * NOISE_WALK_FACTOR) {
          o.investigate(x, y);
          called.push(o);
        }
      }
      // The first time in a story chapter that an officer is sent to the noise, teach where he goes (see updateHints).
      if (called.length && this.chapterIndex !== undefined && !this.noiseHint && !hasSeenHint(NOISE_HINT)) this.noiseHint = { x, y, ms: 0, officers: called };
      this.noise = 0;
      this.cameras.main.flash(180, 255, 80, 80);
    }

    this.ringClock -= dt;
    if (this.soundOn && this.ringClock <= 0) {
      this.rings.push({ x: source.x, y: source.y, age: 0 });
      if (this.playing) this.player.trumpetPulse();
      this.ringClock = RING_INTERVAL_MS;
    }
    this.rings = this.rings.filter((r) => (r.age += dt) < RING_LIFE_MS);
    // The rings only change while some are in flight (and once more when the last one ends).
    if (this.rings.length || this.ringsDrawn) this.ringGfx.clear();
    this.ringsDrawn = this.rings.length > 0;
    for (const r of this.rings) {
      const t = r.age / RING_LIFE_MS;
      this.ringGfx.lineStyle(3, 0xffd23f, 0.75 * (1 - t)).strokeCircle(r.x, r.y, 20 + (this.hearingRadius - 20) * t);
    }
    this.drawNoiseMeter();
  }

  /** One-time Pip thoughts: where officers go when they hear the music, and any level hint Pip has walked up to. */
  private updateHints(dt: number): void {
    if (this.chapterIndex === undefined) return;
    // Chapter 1's first playable frame: how to move (once per save; the dialogue before the level never shows it).
    if (this.level.id === CONTROLS_LEVEL && !hasSeenHint(CONTROLS_HINT)) {
      markHintSeen(CONTROLS_HINT);
      this.showHint(this.sys.game.device.input.touch ? CONTROLS_TEXT_TOUCH : CONTROLS_TEXT_KEYS);
      return;
    }
    const nh = this.noiseHint;
    if (nh) {
      nh.ms += dt;
      const busy = nh.officers.filter((o) => o.investigating);
      if (!busy.length) {
        this.noiseHint = null; // the alert ended in a chase or was overtaken: teach it next time
      } else if (nh.officers.some((o) => o.going) && (Math.hypot(this.player.x - nh.x, this.player.y - nh.y) > 70 || nh.ms > 2500)) {
        this.noiseHint = null;
        markHintSeen(NOISE_HINT);
        // Still standing on the spot: the first thought would be wrong, so Pip says the other one.
        const onSpot = Math.hypot(this.player.x - nh.x, this.player.y - nh.y) <= 70;
        this.showHint(onSpot ? "[They're coming to where the music is. Better not be here when they arrive.]" : "[He's going where the music was. Not where I am.]", { x: nh.x, y: nh.y });
        return;
      }
    }
    // The first chase in a story chapter: how chasing, hiding and stamina work (once per save).
    if (this.chaseHintDue) {
      this.chaseHintDue = false;
      if (!hasSeenHint(FIRST_CHASE_HINT)) {
        markHintSeen(FIRST_CHASE_HINT);
        this.showHint(FIRST_CHASE_TEXT);
        return;
      }
    }
    const chasing = this.officers.some((o) => o.chasing || o.searching);
    // The march: how it follows, then (the first time Pip is near standing bystanders) how the trumpet recruits.
    if (this.march && !chasing) {
      if (!hasSeenHint(MARCH_FOLLOW_HINT)) {
        markHintSeen(MARCH_FOLLOW_HINT);
        this.showHint('[They follow me. If I stop, they catch up. If an officer spots them, he picks them off one at a time.]');
        return;
      }
      const near = this.bystanders.people.find((p) => Math.hypot(p.character.x - this.player.x, p.character.y - this.player.y) <= MARCH.bystanderHintRange);
      if (near && !hasSeenHint(MARCH_TRUMPET_HINT)) {
        markHintSeen(MARCH_TRUMPET_HINT);
        this.showHint("[Those people are listening. If I play the trumpet near them, they'll join the march.]", { x: near.character.x, y: near.character.y }, 'PLAY');
        return;
      }
    }
    // The first camera on screen: cameras call guards, they do not catch.
    if (this.secCams.length && !chasing && !hasSeenHint(CAMERA_HINT)) {
      const view = this.cameras.main.worldView;
      const cam = this.secCams.find((c) => view.contains(c.x, c.y));
      if (cam) {
        markHintSeen(CAMERA_HINT);
        this.showHint("[A camera. It can't chase me, but if it gets a good look it calls the nearest guards to where I stood.]", { x: cam.x, y: cam.y }, 'CAMERA');
        return;
      }
    }
    for (const h of this.level.hints ?? []) {
      if (chasing || hasSeenHint(h.id) || Math.hypot(this.player.x - h.x, this.player.y - h.y) > h.radius) continue;
      if (this.teun && Math.hypot(this.player.x - this.teun.x, this.player.y - this.teun.y) > 170) continue;
      markHintSeen(h.id);
      this.showHint(h.text);
      return;
    }
  }

  /** Pauses the level under a Pip thought; a ring pulses on the target spot (world position) until it is closed. */
  private showHint(text: string, target?: Point, label = 'HERE'): void {
    if (target) this.hintRing = hintRing(this, target.x, target.y, { label });
    this.hintCard = new HintCard(this, text, () => {
      this.hintCard = null;
      this.hintRing?.destroy();
      this.hintRing = null;
    });
  }

  private buildNoiseMeter(): void {
    this.add
      .text(GAME_WIDTH / 2, 14, 'NOISE', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '16px', color: COLORS.text, stroke: '#000', strokeThickness: 3 })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(90);
    this.noiseBar = new Bar(this, 90, true);
    // The frame around the meter never changes, so it is drawn once, above the fill.
    this.add.graphics().setScrollFactor(0).setDepth(90).lineStyle(2, 0xffffff, 0.8).strokeRect(GAME_WIDTH / 2 - 78, 35, 156, 18);
    if (this.level.noir?.zones.some((z) => z.musicMs !== undefined)) this.colorBar = this.add.graphics().setScrollFactor(0).setDepth(90);
    if (!this.sys.game.device.input.touch) {
      this.add
        .text(GAME_WIDTH / 2, 70, 'Hold Space to play', { fontFamily: 'Arial, sans-serif', fontSize: '15px', color: '#d0d2da', stroke: '#000', strokeThickness: 3 })
        .setOrigin(0.5, 0)
        .setScrollFactor(0)
        .setDepth(90);
    }
    this.drawNoiseMeter();
  }

  private drawNoiseMeter(): void {
    if (!this.noiseBar) return;
    const w = 150;
    const x = GAME_WIDTH / 2 - w / 2;
    const color = this.noise > 0.75 ? 0xff4a4a : this.noise > 0.5 ? 0xf2994a : 0xffd23f;
    this.noiseBar.place(x, 38, w, 12, 3, this.noise, color);

    // Under it, while Pip stands in a gray zone music can win: how close it is to turning colour.
    const progress = this.noir?.progressAt(this.player.x, this.player.y) ?? null;
    const key = progress === null ? -1 : Math.round(w * progress);
    if (this.colorBar && key !== this.colorBarKey) {
      this.colorBarKey = key;
      this.drawColorBar(this.colorBar.clear(), x, w, progress);
    }
  }

  private drawColorBar(c: Phaser.GameObjects.Graphics, x: number, w: number, progress: number | null): void {
    if (progress !== null) {
      c.fillStyle(0x000000, 0.6).fillRect(x - 3, 56, w + 6, 10);
      const stripes = [0xff3fa4, 0xf2994a, 0xffd23f, 0x7be08f, 0x5ca9e6];
      const filled = w * progress;
      for (let i = 0; i < stripes.length; i++) {
        const from = (w / stripes.length) * i;
        if (from < filled) c.fillStyle(stripes[i], 1).fillRect(x + from, 58, Math.min(w / stripes.length, filled - from), 6);
      }
    }
  }

  /** Round trumpet button, bottom right, opposite the joystick. Held to play. */
  private buildTrumpetButton(): void {
    const ring = this.add.graphics();
    ring.fillStyle(0x1d1f2b, 0.55).fillCircle(0, 0, 54);
    ring.lineStyle(3, 0xffd23f, 0.9).strokeCircle(0, 0, 54);
    // A small trumpet: mouthpiece, tube, valves and bell.
    const g = this.add.graphics();
    g.fillStyle(0xffd23f, 1);
    g.fillRect(-30, -4, 44, 8).fillRect(-36, -6, 6, 12);
    g.fillRect(-12, -14, 5, 10).fillRect(-3, -14, 5, 10).fillRect(6, -14, 5, 10);
    g.fillTriangle(12, -4, 12, 4, 32, 0).fillTriangle(14, 0, 34, -16, 34, 16);
    this.buttonTrumpet = g;
    const parts: Phaser.GameObjects.GameObject[] = [ring, g];
    if (this.level.instrumentCase) {
      // The same button picks up and drops the case: its icon and a word replace the trumpet while that is what a press does.
      const icon = this.add.graphics().setScale(1.5).setPosition(0, -10);
      drawCase(icon);
      const word = this.add.text(0, 24, '', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '15px', color: '#ffd23f', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5);
      this.buttonCase = this.add.container(0, 0, [icon, word]).setVisible(false);
      parts.push(this.buttonCase);
    }
    this.trumpetButton = this.add.container(GAME_WIDTH - 78, GAME_HEIGHT - 92, parts).setScrollFactor(0).setDepth(95);
    const release = (p: Phaser.Input.Pointer) => p.id === this.trumpetPointer && this.releaseTrumpet();
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerup', release);
      this.input.off('pointerupoutside', release);
    });
  }

  /** Called for every new touch: claims it for the trumpet if it lands on the button. */
  private onTrumpetButton(p: Phaser.Input.Pointer): boolean {
    const b = this.trumpetButton;
    if (!b || this.trumpetPointer !== null || Math.hypot(screenX(p) - b.x, screenY(p) - b.y) > 58) return false;
    if (this.caseMode) {
      this.toggleCase();
      return true;
    }
    this.trumpetPointer = p.id;
    b.setScale(0.92);
    return true;
  }

  private releaseTrumpet(): void {
    this.trumpetPointer = null;
    this.trumpetButton?.setScale(1);
  }

  /** Teun: keep him moving, apply the key, and decide whether the crowd rules hide him (same rule as Pip, on his own speed). */
  private updateTeun(dt: number): void {
    const t = this.teun;
    if (!t) return;
    if (Phaser.Input.Keyboard.JustDown(this.keys.t)) t.toggle();
    // During a chase and the search that follows, Teun always follows Pip, whatever the button says.
    t.forceFollow = this.officers.some((o) => o.chasing || o.searching);
    t.update(dt, this.player.x, this.player.y, PoliceOfficer.nav);
    this.teunHidden = this.crowds.some((c) => c.contains(t.x, t.y) && t.speed <= Math.max(c.speed * HIDE_SPEED_MARGIN, HIDE_SPEED_FLOOR));
    this.drawTomButton();
  }

  /** Round follow / wait button above the trumpet button on the right, out of the joystick's way. */
  private buildTomButton(): void {
    const ring = this.add.graphics();
    ring.fillStyle(0x1d1f2b, 0.6).fillCircle(0, 0, 48);
    ring.lineStyle(3, 0x62c6f0, 0.95).strokeCircle(0, 0, 48);
    // A little drum.
    const drum = inkify(this.add.graphics(), 1.5);
    drum.fillStyle(0xc0392b, 1).fillRoundedRect(-14, -12, 28, 17, 4);
    drum.fillStyle(0xf4f4f4, 1).fillEllipse(0, -12, 28, 10);
    drum.fillStyle(0xd9b36c, 1).fillRect(-14, -22, 10, 4).fillRect(4, -22, 10, 4);
    drum.setPosition(0, -6);
    const word = this.add.text(0, 24, 'WAIT', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '16px', color: '#62c6f0', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5);
    this.teunButton = this.add.container(GAME_WIDTH - 78, GAME_HEIGHT - 222, [ring, drum, word]).setScrollFactor(0).setDepth(95);
    this.teunButtonKey = 'follow';
    if (!this.sys.game.device.input.touch) {
      this.add
        .text(GAME_WIDTH / 2, 90, 'T: Tom waits / follows', { fontFamily: 'Arial, sans-serif', fontSize: '15px', color: '#d0d2da', stroke: '#000', strokeThickness: 3 })
        .setOrigin(0.5, 0)
        .setScrollFactor(0)
        .setDepth(90);
    }
  }

  private onTeunButton(p: Phaser.Input.Pointer): boolean {
    const b = this.teunButton;
    if (!b || Math.hypot(screenX(p) - b.x, screenY(p) - b.y) > 54) return false;
    if (this.locked) return true;
    this.teun!.toggle();
    this.tweens.add({ targets: b, scale: 0.9, duration: 70, yoyo: true });
    return true;
  }

  /** The button names what a press does now: WAIT while he follows, COME while he waits, CHASE (greyed) while the chase decides. */
  private drawTomButton(): void {
    const b = this.teunButton;
    const t = this.teun;
    if (!b || !t) return;
    const key = t.forceFollow ? 'forced' : t.mode;
    if (key === this.teunButtonKey) return;
    this.teunButtonKey = key;
    const word = b.list[2] as Phaser.GameObjects.Text;
    word.setText(key === 'forced' ? 'RUN' : key === 'follow' ? 'WAIT' : 'COME');
    word.setColor(key === 'wait' ? '#ffd23f' : '#62c6f0');
    b.setAlpha(key === 'forced' ? 0.5 : 1);
  }

  /**
   * Chapter 8: the march starts around and behind Pip: MARCH_BASE marchers, more with vanTagged and with gaveNames
   * false. With gaveNames true Teun walks with it (the DRUM button); with helpedRuby true Ma Ruby does, and her horn
   * carries the trumpet MARCH.rubyReachFactor times further.
   */
  private buildMarch(): void {
    const f = this.flags;
    // The flags set the starting count only at the level's start; a checkpoint restores the count Pip had there.
    const count = this.restore ? this.restore.marchers : MARCH_BASE + (f.vanTagged === true ? MARCH_BONUS_VANTAGGED : 0) + (f.gaveNames === false ? MARCH_BONUS_NO_NAMES : 0);
    this.marchRuby = f.helpedRuby === true;
    const { x, y } = this.startPoint;
    this.march = new MarchCrowd(this, x, y, count, { x: 0, y: 1 }, PoliceOfficer.nav!, this.blockers, this.level, this.marchRuby ? [castLook('ruby')] : []);
    if (f.gaveNames === true) this.marchTeun = new Teun(this, x + 34, y + 30, !!this.level.night);
    const march = this.march;
    // Heavy bars give to the march: the counting marchers within MARCH_PUSH_REACH of a bar push it, or Pip alone (one
    // pusher) when none is there, so he is never shut out; Pip or any marcher near an open bar keeps it open.
    this.marchPush = {
      pushers: (r) => {
        const d = (px: number, py: number) => Math.hypot(px - Phaser.Math.Clamp(px, r.x, r.x + r.width), py - Phaser.Math.Clamp(py, r.y, r.y + r.height));
        const n = march.members.filter((m) => !m.ally && m.state === 'march' && d(m.ch.x, m.ch.y) <= MARCH_PUSH_REACH).length;
        return n > 0 ? n : d(this.player.x, this.player.y) <= MARCH_PUSH_REACH ? 1 : 0;
      },
      near: (px, py, r) => Math.hypot(this.player.x - px, this.player.y - py) <= r || march.members.some((m) => m.state === 'march' && Math.hypot(m.ch.x - px, m.ch.y - py) <= r),
    };
  }

  /**
   * Checkpoints: the first time Pip crosses one's line, remember the marchers and run coins he has, the time, the
   * coins already picked up and the bystanders who joined; a short toast says so. One reached before (or the one this
   * run restarted at) never shows again.
   */
  private updateCheckpoints(): void {
    const list = this.level.checkpoints;
    if (!list) return;
    const next = (this.checkpoint?.index ?? -1) + 1;
    for (let i = list.length - 1; i >= next; i--) {
      if (this.player.y > list[i].lineY) continue;
      const taken = new Set(this.restore?.coinsTaken ?? []);
      this.coins.forEach((c, k) => c.collected && taken.add(this.coinIndex[k]));
      this.checkpoint = {
        index: i, marchers: this.march?.count ?? 0, coins: this.runCoins, elapsedMs: this.elapsedMs,
        coinsTaken: [...taken].sort((a, b) => a - b), joined: [...this.joinedIdx],
      };
      this.showToast('Checkpoint');
      return;
    }
  }

  /** A short line in the middle of the screen that floats up and fades. */
  private showToast(text: string): void {
    this.toast?.destroy();
    const t = this.add
      .text(GAME_WIDTH / 2, 300, text, { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '30px', color: '#7be08f', stroke: '#000', strokeThickness: 5 })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(96);
    this.toast = t;
    this.tweens.add({ targets: t, y: 270, alpha: 0, delay: 1100, duration: 600, onComplete: () => t.destroy() });
  }

  /** City hall's facade: the painted backdrop's facade laid over the drawn building, when the image has loaded. */
  private layFacade(o: Obstacle): void {
    if (!this.textures.exists(CITY_HALL_KEY)) return;
    const tex = this.textures.get(CITY_HALL_KEY);
    if (!tex.has('facade')) {
      const c = CITY_HALL_CROP;
      tex.add('facade', 0, c.x, c.y, c.width, c.height);
    }
    this.add.image(o.x, o.y, CITY_HALL_KEY, 'facade').setOrigin(0).setDisplaySize(o.width, o.height).setDepth(10.2);
  }

  /** The march follows Pip; Teun follows and drums on call; bystanders in reach of the trumpet join, up to a limit per press. */
  private updateMarch(dt: number): void {
    const march = this.march;
    if (!march) return;
    march.update(dt, this.player.x, this.player.y, this.playerSpeed);
    const t = this.marchTeun;
    if (t) {
      this.drumCooldown = Math.max(0, this.drumCooldown - dt);
      if (Phaser.Input.Keyboard.JustDown(this.keys.t)) this.callDrum();
      t.update(dt, this.player.x, this.player.y, PoliceOfficer.nav);
      this.drawDrumButton();
    }
    if (this.playing && !this.wasPlaying) this.pressJoined = 0;
    this.wasPlaying = this.playing;
    if (this.playing && this.pressJoined < MARCH.joinPerPress) {
      const { x, y } = this.player;
      const reach = this.hearingRadius;
      const people = this.bystanders.people;
      const near = people.filter((p) => Math.hypot(p.character.x - x, p.character.y - y) <= reach).sort((a, b) => Math.hypot(a.character.x - x, a.character.y - y) - Math.hypot(b.character.x - x, b.character.y - y));
      for (const p of near.slice(0, MARCH.joinPerPress - this.pressJoined)) {
        people.splice(people.indexOf(p), 1);
        march.join(p.character);
        this.joinedIdx.push(p.index);
        this.pressJoined++;
        this.marchJoined++;
      }
    }
    this.updateMarchText();
  }

  /**
   * Officers and the march. An officer on patrol (or walking back to it) who sees a marcher, and not Pip, walks to
   * the nearest marcher he sees and cuffs him over CUFF_TIME; the marcher then walks off the level and no longer
   * counts, and the officer walks back. Officers on a noise, chase or search take no marcher; a chase or a noise call
   * breaks off a cuffing, and the marcher gets up and rejoins.
   */
  private updateMarchOfficers(dt: number): void {
    const march = this.march;
    if (!march) return;
    const cuffMs = CUFF_TIME[this.difficulty] ?? CUFF_TIME.normal;
    for (const [o, job] of this.marchJobs) {
      const m = job.m;
      if (!o.onMarcher) {
        if (job.cuffing) march.getUp(m);
        m.claimed = false;
        this.marchJobs.delete(o);
        continue;
      }
      job.ms += dt;
      if (!job.cuffing) {
        if (m.state !== 'march' || job.ms > MARCH.officerGiveUpMs) {
          m.claimed = false;
          o.endMarcher();
          this.marchJobs.delete(o);
        } else if (Math.hypot(o.x - m.ch.x, o.y - m.ch.y) <= MARCH.cuffReach) {
          o.startCuff(m.ch.x, m.ch.y);
          march.knockDown(m);
          job.cuffing = true;
          job.ms = 0;
        } else {
          o.followMarcher(m.ch.x, m.ch.y);
        }
      } else if (job.ms >= cuffMs) {
        march.cuff(m);
        this.marchCuffed++;
        o.endMarcher();
        this.marchJobs.delete(o);
      }
    }
    for (const o of this.officers) {
      if (this.marchJobs.has(o) || !o.canTakeMarcher || this.noticingPip.includes(o)) continue;
      let best: Marcher | null = null;
      let bestD = Infinity;
      for (const m of march.targets()) {
        const d = Math.hypot(m.ch.x - o.x, m.ch.y - o.y);
        if (d < bestD && o.canSee(m.ch.x, m.ch.y, this.blockers)) {
          best = m;
          bestD = d;
        }
      }
      if (!best) continue;
      best.claimed = true;
      o.goToMarcher(best.ch.x, best.ch.y);
      this.marchJobs.set(o, { m: best, ms: 0, cuffing: false });
    }
    this.updateMarchText();
  }

  /** Read by the balance tools. */
  get marchInfo(): { count: number; cuffed: number; joined: number; atEnd: number; checkpoint: number } {
    return { count: this.march?.count ?? 0, cuffed: this.marchCuffed, joined: this.marchJoined, atEnd: this.marchersAtEnd, checkpoint: this.checkpoint?.index ?? -1 };
  }

  /** "Marchers n" with a three-heads icon, under the coin count. */
  private buildMarchCounter(): void {
    const g = this.add.graphics().setScrollFactor(0).setDepth(90);
    g.fillStyle(0x1d1f2b, 0.85).fillRoundedRect(16, 92, 34, 24, 8);
    g.lineStyle(2, 0xff8fc8, 1).strokeRoundedRect(16, 92, 34, 24, 8);
    g.fillStyle(0xff8fc8, 1).fillCircle(24, 105, 4).fillCircle(42, 105, 4);
    g.fillStyle(0xffffff, 1).fillCircle(33, 102, 5);
    this.marchText = this.add
      .text(58, 92, '', { fontFamily: 'Arial, sans-serif', fontSize: '20px', color: COLORS.text, stroke: '#000', strokeThickness: 4 })
      .setScrollFactor(0)
      .setDepth(90);
    this.updateMarchText();
  }

  private updateMarchText(): void {
    const n = this.march?.count ?? 0;
    if (!this.marchText || n === this.marchShown) return;
    const up = this.marchShown >= 0 && n > this.marchShown;
    this.marchShown = n;
    this.marchText.setText(`Marchers ${n}`).setColor(up ? '#7be08f' : COLORS.text);
    this.tweens.killTweensOf(this.marchText);
    this.marchText.setScale(1);
    this.tweens.add({ targets: this.marchText, scale: 1.2, duration: 110, yoyo: true, onComplete: () => this.marchText?.setColor(COLORS.text) });
  }

  /** Teun drums now, if the DRUM button has cooled down. */
  private callDrum(): void {
    if (this.locked || !this.marchTeun || this.drumCooldown > 0) return;
    this.marchTeun.drumOnCall(TEUN.drumSec * 1000);
    this.drumCooldown = MARCH.drumCooldownMs;
  }

  /** Round DRUM button where chapter 5's follow / wait button sits, above the trumpet button. */
  private buildDrumButton(): void {
    const ring = this.add.graphics();
    ring.fillStyle(0x1d1f2b, 0.6).fillCircle(0, 0, 48);
    ring.lineStyle(3, 0x62c6f0, 0.95).strokeCircle(0, 0, 48);
    const drum = inkify(this.add.graphics(), 1.5);
    drum.fillStyle(0xc0392b, 1).fillRoundedRect(-14, -12, 28, 17, 4);
    drum.fillStyle(0xf4f4f4, 1).fillEllipse(0, -12, 28, 10);
    drum.fillStyle(0xd9b36c, 1).fillRect(-14, -22, 10, 4).fillRect(4, -22, 10, 4);
    drum.setPosition(0, -6);
    const word = this.add.text(0, 24, 'DRUM', { fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '16px', color: '#62c6f0', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5);
    this.drumButton = this.add.container(GAME_WIDTH - 78, GAME_HEIGHT - 222, [ring, drum, word]).setScrollFactor(0).setDepth(95);
    if (!this.sys.game.device.input.touch) {
      this.add
        .text(GAME_WIDTH / 2, 90, 'T: Tom drums', { fontFamily: 'Arial, sans-serif', fontSize: '15px', color: '#d0d2da', stroke: '#000', strokeThickness: 3 })
        .setOrigin(0.5, 0)
        .setScrollFactor(0)
        .setDepth(90);
    }
  }

  private onDrumButton(p: Phaser.Input.Pointer): boolean {
    const b = this.drumButton;
    if (!b || Math.hypot(screenX(p) - b.x, screenY(p) - b.y) > 54) return false;
    this.callDrum();
    this.tweens.add({ targets: b, scale: 0.9, duration: 70, yoyo: true });
    return true;
  }

  /** DRUM when ready; while cooling down, greyed with the seconds left. */
  private drawDrumButton(): void {
    const b = this.drumButton;
    if (!b) return;
    const left = Math.ceil(this.drumCooldown / 1000);
    const key = left > 0 ? `${left}` : 'ready';
    if (key === this.drumKey) return;
    this.drumKey = key;
    (b.list[2] as Phaser.GameObjects.Text).setText(left > 0 ? `${left}s` : 'DRUM');
    b.setAlpha(left > 0 ? 0.5 : 1);
  }

  /** Ruby's case: the image on the ground, the one Pip carries, and the hint. */
  private buildCase(): void {
    const c = this.level.instrumentCase!;
    this.caseX = c.x;
    this.caseY = c.y;
    this.caseGround = makeCaseImage(this, c.x, c.y).setDepth(8);
    this.caseCarried = makeCaseImage(this, 19, 2).setRotation(Math.PI / 2).setVisible(false);
    if (this.level.night) this.caseCarried.setTint(0xcdcdcd);
    this.player.add(this.caseCarried);
    this.caseHint = this.add
      .text(GAME_WIDTH / 2, 890, '', { fontFamily: 'Arial, sans-serif', fontSize: '20px', color: '#ffd23f', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(90);
  }

  /** Picks the case up or puts it down, wherever Pip stands. Also used by the balance tools. */
  setCarrying(value: boolean): void {
    if (!this.caseGround || value === this.carrying) return;
    this.carrying = value;
    if (value) {
      this.caseGround.setVisible(false);
    } else {
      this.caseX = this.player.x;
      this.caseY = this.player.y;
      this.caseGround.setPosition(this.caseX, this.caseY).setVisible(true);
    }
    this.caseCarried!.setVisible(value);
  }

  private toggleCase(): void {
    if (this.locked) return;
    if (this.carrying) this.setCarrying(false);
    else if (Math.hypot(this.caseX - this.player.x, this.caseY - this.player.y) <= CASE_REACH) this.setCarrying(true);
  }

  /** Key and button handling for the case, and what the button shows. */
  private updateCase(): void {
    if (!this.caseGround) return;
    const J = Phaser.Input.Keyboard.JustDown;
    if (J(this.keys.e) || (this.carrying && J(this.keys.space))) this.toggleCase();
    const near = !this.carrying && Math.hypot(this.caseX - this.player.x, this.caseY - this.player.y) <= CASE_REACH;
    const mode = this.carrying ? 'drop' : near ? 'pick' : null;
    if (mode === this.caseMode) return;
    this.caseMode = mode;
    const touch = !!this.trumpetButton;
    this.caseHint!.setText(mode === 'pick' ? (touch ? 'Tap the button to pick up the case' : 'Press E to pick up the case') : mode === 'drop' ? (touch ? 'Tap the button to drop the case' : 'Press E or Space to drop the case') : '');
    if (this.buttonCase) {
      this.buttonCase.setVisible(mode !== null);
      (this.buttonCase.list[1] as Phaser.GameObjects.Text).setText(mode === 'pick' ? 'PICK UP' : 'DROP');
      this.buttonTrumpet!.setVisible(mode === null);
    }
  }

  private end(outcome: ResultData['outcome']): void {
    this.finished = true;
    this.scene.pause();
    // Coins only count once the route is complete; getting caught loses them all.
    this.bonus = outcome === 'complete' ? finishBonus(this.elapsedMs, this.level) : 0;
    if (outcome === 'complete') addCoins(this.runCoins + this.bonus);
    const chapter = this.chapterIndex !== undefined ? CHAPTERS[this.chapterIndex] : undefined;
    if (chapter && outcome === 'complete') {
      completeChapter(chapter.id);
      // Tag choices count only on finishing: each tag's flag is true when it was done this run, false when not.
      const tags = this.level.tags ?? [];
      if (tags.length) setFlags(Object.fromEntries(tags.map((t) => [t.flag, this.spots.tagged(t.flag)])));
      // Ruby's case counts only on finishing: true when Pip carries it across the line.
      if (this.level.instrumentCase) setFlags({ [this.level.instrumentCase.flag]: this.carrying });
    }
    const data: ResultData = {
      outcome,
      elapsedMs: this.elapsedMs,
      coins: this.runCoins,
      bonus: this.bonus,
      balance: getCoins(),
      levelIndex: this.levelIndex,
      hasNextLevel: this.levelIndex + 1 < LEVELS.length,
      chapterIndex: this.chapterIndex,
      hasNextChapter: this.chapterIndex !== undefined && isPlayable(this.chapterIndex + 1),
      marchers: this.march && outcome === 'complete' ? this.marchersAtEnd : undefined,
      ending: this.march && outcome === 'complete' ? endingFor(this.marchersAtEnd) : undefined,
      checkpoint: outcome === 'caught' ? this.checkpoint ?? undefined : undefined,
    };
    // Finishing a chapter plays its outro, then (chapter 8) the ending scene the march's count picks, then the result.
    const scenes = chapter && outcome === 'complete' ? [pickScene(chapter.outro), endingScene(chapter, data.ending as Ending | undefined)] : [];
    let next: NextScene = { key: 'result', data, launch: true };
    for (const d of scenes.reverse()) if (d) next = { key: 'dialogue', data: { dialogueId: d.id, overlay: true, then: next }, launch: true };
    this.scene.launch(next.key, next.data);
  }

  private drawStreet(painted: boolean): void {
    const { finish } = this.level;
    // The drawn street is flat colour over the whole screen: as live Graphics it fills faster than a full-screen
    // texture would. The painted ground is baked into chunks once.
    // `?fx=-ground` (diagnostic) draws the drawn street under the painted roofs and lights.
    if (painted && fx('ground')) bakeGround(this, this.level);
    else paintStreet(this.add.graphics().setDepth(0), this.level);
    const sq = 18;
    this.add
      .text(finish.x + finish.width / 2, finish.y + (finish.height - sq) / 2, this.level.finishLabel ?? 'FINISH', {
        fontFamily: 'Arial Black, Arial, sans-serif', fontSize: '30px', color: '#1d1f2b',
      })
      .setOrigin(0.5)
      .setDepth(1);
  }

  private inRect(x: number, y: number, r: Rect): boolean {
    return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
  }
}

export function formatTime(ms: number): string {
  const total = ms / 1000;
  const m = Math.floor(total / 60);
  const s = (total % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}
