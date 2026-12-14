import type { Condition } from '../story/flags';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Any level entry with "if" is only placed when the story flags match (see src/story/flags.ts). */
interface Conditional {
  if?: Condition;
}

export interface Obstacle extends Rect, Conditional {
  type: 'building' | 'car';
  /** Optional hex colour such as "#c96f53". A palette colour is picked when left out. */
  color?: string;
  /**
   * Optional drawing style. Buildings: "water" draws a harbor basin; it still blocks like a building, so keep it at the
   * level edge. "cityhall" draws city hall's facade (the painted city-hall backdrop over a drawn fallback). Cars:
   * "squad-van" draws a Quiet Squad van. "stall" (buildings) marks a market stall or crate: drawn as a plain building
   * in the drawn look, and with the painted stall canopy (stallPainter) in a painted level. "fountain" (buildings)
   * marks a square fountain: drawn as a plain building in the drawn look, and as a stone basin with water
   * (fountainPainter) in a painted level. Both block like any building.
   */
  style?: 'water' | 'squad-van' | 'cityhall' | 'stall' | 'fountain';
}

/**
 * A moving barricade across a gap between walls (chapter 6). x, y, width and height are the gap's box;
 * the bar is BARRICADES.thickness deep, centred in the box across the street, and slides in from the wall
 * named by "from". It hides under that wall when open, so the wall must be at least as long as the gap.
 */
export interface BarricadeData extends Rect, Conditional {
  /** "timed" slides open and shut on a rhythm; "heavy" stays shut until a marching crowd pushes it open. */
  kind: 'timed' | 'heavy';
  /** The wall the bar slides in from: left or right across a gap in a vertical street, top or bottom across a gap in a horizontal one. */
  from: 'left' | 'right' | 'top' | 'bottom';
  /** Timed only: a name from BARRICADES.timed.rhythms. Default "normal". */
  rhythm?: string;
  /** Timed only: shifts the cycle by this many ms, so neighbouring barricades are out of step. Default 0. */
  phaseMs?: number;
}

export interface CheckpointData extends Point {
  /** Reached when Pip's centre is above this line (smaller y). */
  lineY: number;
}

export interface OfficerData extends Conditional {
  /** Waypoints in world units. The officer starts at the first one. */
  patrol: Point[];
  /** "loop" returns from the last point to the first; "pingpong" walks back along the route. */
  mode: 'loop' | 'pingpong';
  speed: number;
  /** Wait at each waypoint, in milliseconds. */
  pauseMs: number;
  visionRange: number;
  /** Full cone width in degrees. */
  visionAngle: number;
}

interface CrowdBase extends Conditional {
  /** Number of protestors in the group. */
  size: number;
  /** "protestor" (default) or "commuter": Drone and Partners office workers in gray suits. Only the look differs. */
  kind?: 'protestor' | 'commuter';
  /** The player counts as inside the group within this distance of its centre. Default CROWD_RADIUS. */
  radius?: number;
}

/** A group that walks a path, vanishes at its end and starts again after intervalMs. */
export interface MarchingCrowdData extends CrowdBase {
  type: 'marching';
  path: Point[];
  /** Units per second. Default is CROWD_SPEED_FACTOR of the player's top speed. */
  speed?: number;
  /** Wait between a group vanishing at the end and the next one starting. */
  intervalMs: number;
  /** Wait before the first group starts. Default 0. */
  delayMs?: number;
  /**
   * Points walked before path[0], starting outside the level (so off screen) and ending next to path[0]. Each group
   * starts walking them early by the time they take, so it still reaches path[0] at the moment it used to appear
   * there. On the entry the group is drawn only: it hides nobody, has no pace and pushes no barricade.
   */
  entry?: Point[];
  /**
   * Points walked after the path's last point, starting next to it and ending outside the level (so off screen). At
   * the end of the path the hiding disc fades and the repeat timer starts as before, but the members walk on along
   * the exit at full opacity and are removed once every one is outside the level. On the exit the group is drawn
   * only: it hides nobody, has no pace and pushes no barricade.
   */
  exit?: Point[];
}

/** A group gathered at a fixed spot, shuffling in place. */
export interface StandingCrowdData extends CrowdBase {
  type: 'standing';
  x: number;
  y: number;
}

export type CrowdData = MarchingCrowdData | StandingCrowdData;

/** An idle local who wanders near a spot and comes to listen when Pip plays the trumpet. */
export interface BystanderData extends Point, Conditional {
  /** How far from the spot they stroll while idle. Default 25. */
  wander?: number;
  /** "local" (default) or "commuter": a gray-suited office worker who needs COMMUTER_HEAR_MS of music before coming over and walks at COMMUTER_FOLLOW_SPEED. */
  kind?: 'local' | 'commuter';
}

/**
 * A security camera on a wall (chapter 7). (x, y) is the lens, the cone's origin, in open street a few units from
 * the wall named by "wall" (the body is drawn against it). The cone sweeps back and forth between the angles "from"
 * and "to" (degrees, 0 east, 90 south, clockwise from "from" to "to"), pausing at each end. Walls block it as they
 * block an officer's cone. A full meter raises an alarm: the nearest guards walk to where Pip was seen.
 */
export interface CameraData extends Point, Conditional {
  wall: 'left' | 'right' | 'top' | 'bottom';
  from: number;
  to: number;
  /** Cone length. Default CAMERAS.range. */
  range?: number;
  /** Full cone width in degrees. Default CAMERAS.angle. */
  angle?: number;
  /** Pause at each end of the sweep, in ms. Default CAMERAS.pauseMs. */
  pauseMs?: number;
  /** Where in its sweep the camera starts, 0 (at "from") to 1 (at "to"). Default 0. */
  phase?: number;
}

/** A dossier (chapter 7) lying in the street: walking over it picks it up. */
export interface DossierData extends Point {
  /** Shown in the pickup popup, e.g. "Noise complaints". */
  label: string;
}

/** A neon tube on a wall, drawn above the gray so it keeps its colour. x, y, width and height are the tube's box. */
export interface NeonData {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

/**
 * A rooftop prop (painted art only): pure decoration on a building's roof, baked into that building's image. It
 * has no collision and no gameplay effect. `kind` is the art file in public/art/props/; `x, y` is its centre and
 * `size` (default 30) its drawn width; `angle` is in degrees (default 0).
 */
export interface RoofPropData extends Point {
  kind: 'ac-unit' | 'vent';
  size?: number;
  angle?: number;
}

/**
 * A rectangle of ground for the painted art (see bakeGround in painted.ts): what surface lies there. "street" is the
 * road tile, "sidewalk" the sidewalk tile, "plaza" an open square in the plaza tile, "water" the harbor water tile
 * (only over a building with style "water", which still blocks; its quay edge is drawn along every side that meets
 * land). A sidewalk or plaza gets a curb
 * along every edge it shares with a street rect (on its own side, gutter toward the street), and none elsewhere.
 * The rects must lie inside the level, must not overlap and must cover it whole. Gameplay never reads them.
 */
export interface GroundRect extends Rect {
  kind: 'street' | 'sidewalk' | 'plaza' | 'water';
}

/** A street lamp's pool of light, at night. */
export interface LightData extends Point {
  radius: number;
}

/** A wall spot where a poster can be planted. */
export interface PosterSpot extends Point {
  /** Which way the wall faces, for drawing the mark: "left" walls are on the left side of the street. */
  wall: 'left' | 'right';
}

/** A spot where standing still for ms does something once per run: pays coins and sets a story flag when the chapter is finished. */
export interface TagSpot extends Point {
  /** Shown above the spot while it is in reach, e.g. "Tag the van". */
  label: string;
  /** Story flag set to true on finishing when it was done this run, false when it was not. */
  flag: string;
  /** Coins added to the run when done. */
  coins: number;
  /** Standing still needed. */
  ms: number;
}

/** A rectangle of the level for the noir look. Ground outside every zone is gray. */
export interface NoirZone extends Rect {
  /** "gray" or "color" at the start of a run. */
  start: 'gray' | 'color';
  /** For gray zones: ms of trumpet music played inside it that turn it coloured for the rest of the run. Left out: it stays gray. */
  musicMs?: number;
}

/** A coin lying on the street. Collected by walking over it. */
export interface CoinData extends Point, Conditional {
  /** Coins added to the run when picked up. Default COIN_VALUE (5). Higher values draw as valuable coins. */
  value?: number;
}

/**
 * Tuning applied when the story flags match. Every matching modifier applies;
 * factors multiply. Left-out factors are 1.
 */
export interface LevelModifier extends Conditional {
  /** Multiplies every crowd's size (rounded, at least 1). */
  crowdSizeFactor?: number;
  /** Multiplies every officer's visionRange. */
  visionRangeFactor?: number;
  /** Multiplies every officer's walking speed. */
  officerSpeedFactor?: number;
  /** Multiplies the difficulty's catch time. Below 1 means more alert police. */
  catchTimeFactor?: number;
}

export const MODIFIER_FACTORS = ['crowdSizeFactor', 'visionRangeFactor', 'officerSpeedFactor', 'catchTimeFactor'] as const;

export interface LevelData {
  id: string;
  name: string;
  width: number;
  height: number;
  start: Point;
  finish: Rect;
  obstacles: Obstacle[];
  officers: OfficerData[];
  /** Optional. Fellow protestors the player can hide among. */
  crowds?: CrowdData[];
  /** Optional. Coins to pick up during a run. */
  coins?: CoinData[];
  /** Optional. Pip can play the trumpet (Space or the on-screen button). Default false. */
  trumpet?: boolean;
  /** Optional. Locals who gather around Pip while he plays. */
  bystanders?: BystanderData[];
  /** Optional. Text drawn in the finish zone. Default "FINISH". */
  finishLabel?: string;
  /** Optional. Draws controlled ground gray and high-contrast; see src/systems/noir.ts. Without it the level is all colour. */
  noir?: { zones: NoirZone[] };
  /** Optional. Night: dark outside lit pools, so officers only spot an unlit player at the difficulty's darkRangeFactor of their range. */
  night?: { lights: LightData[] };
  /** Optional (noir levels): neon tubes on the walls. */
  neon?: NeonData[];
  /** Optional (painted art only): rooftop props, each inside a building and away from poster spots. */
  roofProps?: RoofPropData[];
  /**
   * Optional (painted art only): the ground's surfaces as rects. Left out: today's bands (a 125-wide sidewalk on
   * each side, the street between), which is what level 3 uses.
   */
  ground?: GroundRect[];
  /** Optional. Chase rule: when the seen meter fills, the officer chases Pip instead of catching him on the spot; only a chasing officer touching Pip catches him. Default false. */
  chaseMode?: boolean;
  /** Optional. Poster spots; the finish stays closed until `required` are planted, and each one past that pays `bonusCoins`. */
  posters?: { spots: PosterSpot[]; required: number; bonusCoins: number };
  /** Optional. Stand-still spots such as tagging a van. */
  tags?: TagSpot[];
  /** Optional. Finish time in seconds that earns the full speed bonus. Default: height / PLAYER_SPEED x PAR_TIME_FACTOR. */
  parTimeSec?: number;
  /** Optional. Ruby's instrument case lies at (x, y). Pip can pick it up and drop it with the action button; finishing sets `flag` to true when he carries it, false when not. Needs `trumpet: true` (the button is the trumpet's). */
  instrumentCase?: { x: number; y: number; flag: string };
  /** Optional. One-time Pip thoughts shown the first time Pip (and Teun, when the level has him) comes within `radius` of (x, y). Shown once per save under `id`; only in story chapters. */
  hints?: { id: string; x: number; y: number; radius: number; text: string }[];
  /** Optional (chapter 5). Teun, the drummer Pip escorts, starts at (x, y). The exit opens only when he is with Pip. Needs `chaseMode` and `trumpet`. */
  teun?: Point;
  /** Chapter 8: Pip leads a following march (see MarchCrowd). Needs trumpet and chaseMode. */
  march?: boolean;
  /** Optional (chapter 6). Moving barricades; see BarricadeData. */
  barricades?: BarricadeData[];
  /**
   * Optional (chapter 8). Checkpoints, in the order Pip reaches them: one is reached when Pip's centre crosses above
   * lineY. Caught after it, Try again puts him at (x, y) with the marchers and coins he had when he crossed it.
   */
  checkpoints?: CheckpointData[];
  /** Optional (chapter 7). Security cameras; see CameraData. */
  cameras?: CameraData[];
  /** Optional (chapter 7). Files to collect; the finish stays closed until Pip holds every one. */
  dossiers?: DossierData[];
  /** Optional. Music every bystander in the level must hear before coming over, in ms, replacing the kind's default (locals 0, commuters COMMUTER_HEAR_MS). */
  bystanderReactMs?: number;
  /** Optional. Story-flag dependent tuning, applied by resolveLevel. */
  modifiers?: LevelModifier[];
}

/** A level with its story flags applied: conditional entries removed, modifiers folded in. */
export interface ResolvedLevel extends LevelData {
  /** Product of the matching modifiers' catchTimeFactor. */
  catchTimeFactor: number;
}
