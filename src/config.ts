// Fixed design resolution. The canvas scales to fit the screen (Scale.FIT),
// so all game coordinates use these units regardless of device size.
export const GAME_WIDTH = 540;
export const GAME_HEIGHT = 960;

/** The render scales the canvas may use (see RENDER_SCALE). */
export const RENDER_SCALES = [1, 1.5, 2] as const;

/**
 * Internal render resolution, as a multiple of the 540 by 960 design size: 1 (default), 1.5 or 2, set with the URL
 * parameter `?res=1.5` or `?res=2`. Visual only (`src/systems/renderScale.ts`): the canvas has RENDER_SCALE times
 * as many pixels each way and every scene camera draws its 540 by 960 view into it, so world units, collision,
 * navigation, speeds, the camera view, input positions and every balance number stay the same. At 1 nothing is
 * patched and the game runs exactly as before. Any other value of `res` is ignored.
 */
export const RENDER_SCALE: number = (() => {
  try {
    const v = Number(new URLSearchParams(window.location.search).get('res'));
    return (RENDER_SCALES as readonly number[]).includes(v) ? v : 1;
  } catch {
    return 1;
  }
})();

// Characters (player and officers) are drawn at this multiple of their base
// art size. Collision and the suspicion meter offset scale with it.
export const CHARACTER_SCALE = 1.25;

// Top-down figure motion (src/systems/motion.ts): visual only, never positions, hit boxes or timing.
// Every top-down figure (crowds, marchers, bystanders, Pip, Tom, officers) steps on one clock: its stride
// phase advances with the distance it really walks, so slow walkers step slowly and runners fast.
export const MOTION = {
  /** Off: figures are drawn exactly as before (no bob, sway, lean, squash, breath or trumpet pose). */
  enabled: true,
  /** Stride length in units = strideBase + strideGain times speed; one stride is two steps (two bobs). */
  strideBase: 30,
  strideGain: 0.25,
  /** Bob: a scale pulse on every step, bobMin at bobSlowSpeed and below, bobMax at bobFastSpeed and above. */
  bobMin: 0.02,
  bobMax: 0.04,
  bobSlowSpeed: 30,
  bobFastSpeed: 170,
  /** Sway left and right in step with the bob, in degrees. */
  swayDeg: 3,
  /** Lean into turns: degrees of lean per degree per second of turning, at most leanMaxDeg. */
  leanFactor: 0.035,
  leanMaxDeg: 8,
  leanSmoothMs: 120,
  /** A short squash (wider, shorter along the facing) on starting and on stopping. */
  squashMs: 120,
  squashAmount: 0.06,
  /** Standing: a slow breath, the scale rising this share and back over breathMs. */
  breathAmount: 0.015,
  breathMs: 3000,
  /** Measured speed (units/s) above which a figure starts walking and below which it stops. */
  startSpeed: 8,
  stopSpeed: 4,
  /** Smoothing of the measured velocity and of the walk / stand blend. */
  velSmoothMs: 100,
  moveBlendMs: 150,
  /** A move larger than this in one frame is a teleport (spawn, restart) and is not walking. */
  teleport: 60,
  /** Pip's and Tom's hands swing this far (units) along the facing, once per stride. */
  handSwing: 4,
  /** Pip's trumpet: a pulse of this share on each held note (each sound ring), over pulseMs. */
  trumpetPulse: 0.18,
  trumpetPulseMs: 160,
};

export const PLAYER_SPEED = 170; // units per second
export const PLAYER_RADIUS = 13 * CHARACTER_SCALE; // collision half-size of the player box

// Difficulty settings. Everything that differs between difficulties lives
// here, one object each, so they can be tuned side by side.
export interface DifficultyConfig {
  label: string;
  /** How long the player must stay in sight before being caught. */
  catchTimeMs: number;
  /** Multiplies every officer's visionRange (cone length). */
  visionRangeFactor: number;
  /** Trumpet: bystanders within this distance of Pip come and gather while he plays. */
  hearingRadius: number;
  /** Trumpet: noise meter gained per second of playing (1 = full). */
  noiseRisePerSec: number;
  /** Trumpet: noise meter lost per second of silence. */
  noiseFallPerSec: number;
  /** Trumpet: how long gathered bystanders stay with Pip after the music stops. */
  lingerMs: number;
  /** Trumpet: when the noise meter fills, officers within this distance come to look. */
  alertRadius: number;
  /** Night: an officer spots a player outside every lit pool only within this fraction of the cone's range. */
  darkRangeFactor: number;
  /** Night: how dark the screen is outside the light (0 clear .. 1 black). */
  darkness: number;
  /** Night: radius of the light the player sees around Pip. */
  pipLightRadius: number;
  /** Night: sound carries further, so the hearing and alert radii are multiplied by these. */
  nightHearingFactor: number;
  nightAlertFactor: number;
  /** Chase (levels with chaseMode): an officer chases at this fraction of Pip's top speed. */
  chaseSpeedFactor: number;
  /** Chase: a chasing officer alerts every officer within this distance, who join the chase. */
  chaseAlertRadius: number;
  /** Chase: the officer whose meter filled stands startled for this long (ms) before running. */
  chaseReactMs: number;
  /** Chase: an officer who joins a chase stands for this long (ms) before running; longer, so Pip gets a head start. */
  chaseJoinMs: number;
  /** Stamina (chaseMode levels): seconds of full-speed running from full to empty. Drain is proportional to the speed above crowd pace. */
  staminaDrainSec: number;
  /** Stamina: seconds from empty to full while walking at crowd pace or slower. */
  staminaRecoverSec: number;
  /** Stamina: recovery is this many times faster while hidden in a crowd or in darkness. */
  staminaRestFactor: number;
  /** Stamina: once empty, Pip's top speed is this fraction of his full speed (crowd pace is 0.6) until stamina is back to staminaResume. */
  staminaTiredFactor: number;
  staminaResume: number;
  /** Chase: after sight is lost the chasers keep running at chase speed toward Pip's projected position for this long (ms), then search. */
  chasePursuitMs: number;
  /** Search: the searchers project Pip's last seen heading this many seconds ahead (at his last seen speed, up to searchAheadMax units) and spread along that line. */
  searchAheadSec: number;
  searchAheadMax: number;
  /** Search: sideways spread (units) of the points beside the projected line and around the last seen spot. */
  searchSpread: number;
  /** Search: how long searching officers check their points before going back to patrol. */
  searchMs: number;
  /** Search: a searching officer only notices a hidden player (in a crowd at its pace, or in the dark at night) within this distance. */
  searchCloseRange: number;
}

// The "easy" key is kept so existing saves still load; players see it as Relaxed.
export const DIFFICULTIES = {
  easy: {
    label: 'Relaxed', catchTimeMs: 1500, visionRangeFactor: 0.8,
    hearingRadius: 230, noiseRisePerSec: 1 / 7, noiseFallPerSec: 1 / 4, lingerMs: 5500, alertRadius: 380,
    darkRangeFactor: 0.45, darkness: 0.62, pipLightRadius: 150, nightHearingFactor: 1.3, nightAlertFactor: 1.2,
    chaseSpeedFactor: 1.06, chaseAlertRadius: 240, chaseReactMs: 900, chaseJoinMs: 1600, chasePursuitMs: 2500, staminaDrainSec: 7.5, staminaRecoverSec: 8, staminaRestFactor: 2, staminaTiredFactor: 0.6, staminaResume: 0.25, searchAheadSec: 5, searchAheadMax: 800, searchSpread: 90, searchMs: 14000, searchCloseRange: 40,
  },
  normal: {
    label: 'Normal', catchTimeMs: 500, visionRangeFactor: 1,
    hearingRadius: 190, noiseRisePerSec: 1 / 4.5, noiseFallPerSec: 1 / 7, lingerMs: 4000, alertRadius: 520,
    darkRangeFactor: 0.5, darkness: 0.78, pipLightRadius: 120, nightHearingFactor: 1.3, nightAlertFactor: 1.3,
    chaseSpeedFactor: 1.08, chaseAlertRadius: 300, chaseReactMs: 600, chaseJoinMs: 1200, chasePursuitMs: 3000, staminaDrainSec: 6, staminaRecoverSec: 8, staminaRestFactor: 2, staminaTiredFactor: 0.6, staminaResume: 0.25, searchAheadSec: 6, searchAheadMax: 900, searchSpread: 100, searchMs: 12000, searchCloseRange: 55,
  },
} satisfies Record<string, DifficultyConfig>;

export type Difficulty = keyof typeof DIFFICULTIES;
/** New saves start here. */
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';
/** Saves made before difficulties existed were played on Relaxed, so they keep it. */
export const LEGACY_DIFFICULTY: Difficulty = 'easy';
// When out of sight, the suspicion meter drains at this multiple of the fill rate.
export const SUSPICION_DECAY = 2;

// Holding Shift on a keyboard walks at this fraction of top speed (crowd pace).
export const WALK_FACTOR = 0.6;

// Crowds of fellow protestors.
export const CROWD_SPEED_FACTOR = 0.6; // marching pace as a fraction of PLAYER_SPEED
export const CROWD_RADIUS = 75; // default "inside the group" distance from its centre
// Hidden in a crowd: detection fills at this fraction of the normal rate.
export const HIDDEN_DETECTION_RATE = 0.25;
// Hidden only while moving no faster than the group's speed times this margin...
export const HIDE_SPEED_MARGIN = 1.1;
// ...or no faster than this, so standing groups (speed 0) allow a slow shuffle.
export const HIDE_SPEED_FLOOR = 25;
// Crowd pace assist: inside a marching group with input within this angle of
// the group's heading, speed is capped near the group's pace. The cap settles
// the player toward the group centre: pace x (1 - distance ahead of centre /
// ASSIST_SETTLE_DIST), kept between ASSIST_PACE_MIN and ASSIST_PACE_MAX (under
// HIDE_SPEED_MARGIN, so catching up still counts as hidden). In a standing
// group the cap is HIDE_SPEED_FLOOR times ASSIST_FLOOR_FACTOR. A joystick
// pushed to ASSIST_BREAK_STRENGTH or more, or the sprint key (Space), skips
// the cap.
export const ASSIST_ANGLE_DEG = 60;
export const ASSIST_SETTLE_DIST = 150;
export const ASSIST_PACE_MIN = 0.85;
export const ASSIST_PACE_MAX = 1.08;
export const ASSIST_FLOOR_FACTOR = 0.95;
export const ASSIST_BREAK_STRENGTH = 0.95;

// Ruby's instrument case (chapter 4): Pip's top speed while carrying it, how much faster it drains stamina, how close he must be to pick it up.
export const CASE_SPEED_FACTOR = 0.55;
export const CASE_DRAIN_FACTOR = 2.5;
export const CASE_REACH = 44;

// Teun, the loud drummer Pip escorts in chapter 5. Everything that tunes him lives here.
export const TEUN = {
  /** Walking speed along the navigation grid: Pip's walking pace (crowd pace), so a sprinting Pip outpaces him. */
  speed: PLAYER_SPEED * WALK_FACTOR,
  /** He keeps this far from Pip while following, and starts walking again when Pip is this much further. */
  followDist: 46,
  followSlack: 14,
  /** Waiting this long fills the drum icon; then he drums. Following Pip resets it. */
  restlessSec: 8,
  /** Relaxed lets him wait longer (its trumpet fills the noise meter more slowly, and a lure takes longer). */
  restlessFactor: { normal: 1, easy: 1.5 } as Record<string, number>,
  /** How long he drums, once the icon is full. */
  drumSec: 3.5,
  /** While he drums the noise meter rises this many times as fast as while Pip plays the trumpet. */
  noiseStrength: 2.4,
  /** Half-size for being caught: an officer's centre this close to him ends the run (Pip's is PLAYER_RADIUS). */
  radius: 16,
  /** The exit opens when Teun is this close to Pip. */
  finishRange: 120,
};

// The march (chapter 8): a following crowd Pip leads. Every number of the march, its allies and the officers' cuffing lives here.
export const MARCH_SPEED = 110; // the marchers' top speed: under Pip's 170, so he can outrun them and must wait
export const MARCH_BASE = 20; // marchers at the start with no flags set
export const MARCH_BONUS_VANTAGGED = 8; // more when the van was tagged in chapter 3
export const MARCH_BONUS_NO_NAMES = 10; // more when Pip kept quiet in chapter 6 (gaveNames false)
/** How long an officer takes to cuff a marcher, per difficulty, in ms. */
export const CUFF_TIME: Record<string, number> = { normal: 2000, easy: 3000 };
export const MARCH = {
  /** Formation behind Pip: rows of this many, the first row this far back along his trail, rows and columns this far apart. */
  columns: 4,
  firstRowBack: 42,
  rowGap: 26,
  colGap: 26,
  /** Random offsets per marcher, so the march looks loose. */
  jitterBack: 7,
  jitterSide: 5,
  /** Pip's trail: a point every trailStep units, kept this long past the last row. */
  trailStep: 10,
  trailSpare: 120,
  /** A marcher eases in over the last easeDist units to his spot, and re-plans a blocked route at most this often. */
  easeDist: 30,
  repathMs: 450,
  /** Collision half-size against walls and closed bars. */
  bodyHalf: 8,
  /**
   * Blob: while Pip walks at or below the march's pace (MARCH_SPEED) or stands, the marchers close up around him on
   * a sunflower of spots this far apart, leaving a hole of blobHole round Pip. His speed is smoothed over
   * blobSmoothMs, so one fast frame does not break the blob. A spot in a wall, or with a wall between it and Pip,
   * falls back to the marcher's row spot behind him.
   */
  blobGap: 24,
  blobHole: 30,
  blobSmoothMs: 300,
  /** Trumpet: at most this many standing bystanders join per press. */
  joinPerPress: 4,
  /** Ma Ruby's horn: the trumpet's reach (hearing radius) times this. */
  rubyReachFactor: 1.5,
  /** Teun's DRUM: cooldown between calls, and how long he drums (TEUN.drumSec, at TEUN.noiseStrength). */
  drumCooldownMs: 20000,
  /** Officers: walking speed to a marcher, the distance at which the cuffing starts, and when they give up the walk. */
  officerSpeed: 140,
  cuffReach: 26,
  officerGiveUpMs: 6000,
  /** A cuffed marcher stands up after the cuffs go on and walks off at this speed (Police mode's arrested walkers walk 70). */
  cuffedWalkSpeed: 70,
  /** At the finish, marchers within the formation's length plus this of Pip count. */
  finishSlack: 80,
  /** The march-trumpet card shows the first time Pip is this close to a standing bystander. */
  bystanderHintRange: 150,
};

/**
 * Chapter 8's heavy barricades: the march is the crowd that pushes them. A bar opens after MARCH_PUSH_TIME (ms) when
 * at least MARCH_PUSH_MIN counting marchers stand within MARCH_PUSH_REACH of it (from the bar's nearest edge). With
 * fewer, the push takes longer in proportion (MARCH_PUSH_TIME times MARCH_PUSH_MIN over the number there), up to
 * MARCH_PUSH_MAX_TIME. Pip alone counts as one pusher when no marcher is in reach, so he is never shut out.
 */
export const MARCH_PUSH_TIME = 1300;
export const MARCH_PUSH_MIN = 12;
export const MARCH_PUSH_MAX_TIME = 4000;
export const MARCH_PUSH_REACH = 90;
/**
 * Chapter 8's ending: marchers counted at the finish (within the formation's length plus MARCH.finishSlack of Pip).
 * At or above bigNoise: Big Noise; at or above standoff: Standoff; below: Silenced. Set from tools/march.mjs (the
 * all-flags-false bot on Normal: standoff its 25th percentile, bigNoise its 75th).
 */
export const END_THRESHOLDS = { standoff: 44, bigNoise: 49 };

// Moving barricades (chapter 6). Every barricade timing, warning and push value lives in this block.
export const BARRICADES = {
  /** Depth of a barricade bar along the street, in units. */
  thickness: 24,
  /** Timed barricades: the cycle is open, warning, closing, closed, opening. Warning and slide times are shared; open and closed times come from the level's rhythm. */
  timed: {
    /** Flashing stripes, a flashing amber lamp and a 2, 1 countdown show this long before the bar starts to close. */
    warnMs: 1500,
    /** Time a bar takes to slide shut, and to slide open again. */
    slideMs: 600,
    /** Open and closed times by rhythm name (a timed barricade in the level data picks one with "rhythm"). */
    rhythms: {
      slow: { openMs: 4200, closedMs: 2000 },
      normal: { openMs: 3200, closedMs: 2400 },
      quick: { openMs: 2400, closedMs: 2400 },
    } as Record<string, { openMs: number; closedMs: number }>,
  },
  /** Relaxed lengthens every open window: the timed open time, and how long a heavy barricade stays open after its crowd. */
  openFactor: { normal: 1, easy: 1.5 } as Record<string, number>,
  /** Heavy barricades: closed until a marching crowd reaches them, then pushed aside by it. */
  heavy: {
    /** A marching crowd whose centre comes this close (heading toward it) stops and pushes. */
    reach: 110,
    /** Time the crowd takes to push the barricade open (the crowd stands still meanwhile), and to slide it shut again. */
    pushMs: 1300,
    closeMs: 900,
    /** It stays open while a crowd's centre is within this distance, and this long after the last one leaves that distance. */
    holdRadius: 200,
    holdAfterMs: 1400,
    /** Flashing warning before it closes again. */
    warnMs: 1500,
  },
  /** A closing bar never crushes Pip: anyone inside it is shoved out along the street at this speed, to the side nearer his centre. */
  pushOutSpeed: 260,
  /** The warning flashes this many times a second. */
  flashHz: 4,
};

// Security cameras (chapter 7). Every camera timing, sight and alarm value lives in this block.
export const CAMERAS = {
  /** Default cone length and width (degrees) when a camera's level entry leaves them out. */
  range: 230,
  angle: 44,
  /** Sweep speed between the two end angles, in degrees per second, by difficulty (Relaxed sweeps slower). */
  sweepDegPerSec: { normal: 30, easy: 21 } as Record<string, number>,
  /** Pause at each end of the sweep, in ms (a level entry can override it with "pauseMs"). */
  pauseMs: 900,
  /** Continuous sight that fills a camera's meter, in ms, by difficulty (Relaxed fills slower). */
  fillMs: { normal: 1000, easy: 1700 } as Record<string, number>,
  /** Out of sight the meter drains at this multiple of the fill rate. */
  drainFactor: 1,
  /** A full meter blinks the camera (red lamp and cone) this long; it neither sweeps nor fills meanwhile. */
  blinkMs: 2500,
  /** How many guards an alarm sends: the nearest by walking distance on the navigation grid. */
  alarmGuards: 2,
  /** The guards walk to the spot (at the noise walk speed), look around there this long, then walk back. */
  searchMs: 5000,
  /** Rays per cone: fewer than an officer's VISION_RAYS, since several cameras sweep at once. */
  rays: 28,
};

// Dossiers (chapter 7): files Pip picks up by walking over them.
export const DOSSIER_PICKUP_RADIUS = 30;

// Police mode (PoliceScene): waves of protestors walk the street from the entrance to the exit. Every wave value lives in this block.
export const POLICE_MODE = {
  /** Protestors per wave, in order; the number of entries is the number of waves. */
  waves: [8, 12, 16, 20, 26],
  /** One protestor enters this often while a wave is spawning. */
  spawnIntervalMs: 800,
  /** Protestors who reach the exit; at this many the run is lost. */
  BREACH_LIMIT: 10,
  /** Protestors' walking speed (crowd pace, as in the story's marching groups). */
  protestorSpeed: PLAYER_SPEED * CROWD_SPEED_FACTOR,
  /** Police coins the player starts every run with. Temporary, until arrests pay out. */
  START_COINS: 260,
  /** Coins one barricade costs. */
  BARRICADE_COST: 30,
  /** A placed barricade's hit points. */
  BARRICADE_HP: 90,
  /** Hit points a barricade loses per second for every protestor pushing it (in contact or queued behind one who is). */
  PUSH_DAMAGE_PER_SEC: 6,
  /** Barricade size: across the street and deep. */
  barricadeWidth: 110,
  barricadeDepth: 24,
  /** Gap between the officer's body and the near edge of the build outline when it opens, in the direction he last walked. */
  buildGap: 40,
  /** While the outline is open the officer stands still and the input moves the outline, at most this far (centre to centre) from him. */
  BUILD_RANGE: 150,
  /** The outline snaps flush to a wall or barricade edge within this distance, so barricades can be lined up by hand. */
  buildSnap: 12,
  /** A protestor's body for the barricade test: a square of this half-size. */
  protestorHalf: 12,
  /** Waiting protestors stop this far (centre to centre) from one who is standing still ahead of them. */
  queueSpacing: 30,
  /** Each protestor walks his own lane: a fixed share of the street's width between the walls, kept this far from them. */
  laneMargin: 30,
  /** Lane checkpoints are laid this far apart down the street; the route is planned on the navigation grid from one to the next. */
  laneStep: 120,
  /** Coins one fixed officer costs. */
  OFFICER_COST: 50,
  /** A fixed officer's footprint (square side). */
  officerSize: 40,
  /** A placed officer, at home, goes after the nearest free protestor whose centre is within this distance of his. */
  OFFICER_ARREST_RANGE: 100,
  /** A placed officer's walking speed, to a protestor and back home. */
  OFFICER_WALK_SPEED: 140,
  /** He stops this far (centre to centre) from the protestor he walks to. */
  arrestStop: 28,
  /** An officer starts an arrest from where he stands, without walking, when the protestor is within this distance (centre to centre) and he is at home or blocked by a wall or barricade; no clear line is needed, so he can cuff someone across a barricade. */
  arrestReach: 70,
  /** A protestor an officer could not reach is tried again once the blocking barricade is gone or he has moved this far from where he was tried. */
  retryMove: 40,
  /** Fallback: blocked by a wall or car (no barricade in the way), the officer leaves that protestor alone for this long, in ms, unless he moves retryMove first. */
  giveUpMs: 4000,
  /** An arrest takes this long, in ms: the protestor lies on the ground while the officer (or the player) cuffs him. */
  ARREST_DURATION: 5000,
  /** Coins per arrest. */
  ARREST_REWARD: 10,
  /** Units per second at which an arrested protestor, cuffed, walks back up the street and out over the top edge. */
  ARRESTED_WALK_SPEED: 70,
  /** How far outside the map a protestor starts his walk in (above the top edge) and ends his walk out (below the bottom edge). */
  offMapMargin: 60,
  /** Coins for a wave that ends with at least one arrest or no breach. */
  WAVE_REWARD: 25,
  /** The player's own officer: the action button shows Arrest while a free protestor's centre is within this distance of his. */
  PLAYER_ARREST_RANGE: 75,
  /** With no protestor in range, the button shows Repair while a damaged barricade's nearest edge is within this distance of the player's centre. */
  PLAYER_REPAIR_RANGE: 60,
  /** Hit points a held Repair gives back per second (free, up to BARRICADE_HP). */
  PLAYER_REPAIR_PER_SEC: 15,
  /** The police station shop opens (its door lights up) in the break before each of these waves (1-based), once the wave before it has ended. */
  STATION_OPENS_BEFORE_WAVES: [3, 5],
  /** The station: a small building drawn over the bottom of the west building, next to the officer's start (270,1700). */
  station: { x: 0, y: 1600, width: 105, height: 230 },
  /** Its door, on the street side (x 105): the top and the height of the opening. */
  stationDoor: { y: 1672, height: 56 },
  /** The officer walks into the door when his body comes this close to the station wall, inside the door's height. */
  stationDoorReach: 6,
  /** Upgrades: one-time, bought with the run's coins, lost when the run ends. */
  UPGRADE_BARRICADE_COST: 100,
  /** Reinforced barricades: every barricade's hit points (BARRICADE_HP) times this; placed ones keep their damage as a share. */
  UPGRADE_BARRICADE_HP_FACTOR: 1.5,
  UPGRADE_CUFFS_COST: 150,
  /** Faster cuffs: an arrest (the player's and every officer's) takes this long, in ms, instead of ARREST_DURATION. */
  UPGRADE_ARREST_DURATION: 3500,
  UPGRADE_REACH_COST: 100,
  /** Longer reach: placed officers' OFFICER_ARREST_RANGE and arrestReach each grow by this (the player's own range does not). */
  UPGRADE_REACH_BONUS: 20,
};

// Trumpet and bystanders (the per-difficulty values live in DIFFICULTIES).
export const TRUMPET_SPEED_FACTOR = 0.5; // Pip walks at this fraction of top speed while playing
export const BYSTANDER_WANDER_SPEED = 18; // idle stroll around the home spot
export const BYSTANDER_FOLLOW_SPEED = 100; // walking to Pip and keeping up with him
export const BYSTANDER_RETURN_SPEED = 45; // drifting home after the linger time
export const GATHER_RING = 44; // gathered bystanders stand about this far from Pip
export const GATHER_DISTANCE = 70; // a drawn bystander counts as gathered within this distance of Pip
export const GATHER_MIN = 3; // gathered bystanders needed before they hide Pip
export const RING_INTERVAL_MS = 380; // a new sound ring leaves Pip this often while playing
export const RING_LIFE_MS = 900; // and grows to the hearing radius over this time
export const ALERT_SPEED_FACTOR = 1.6; // officers walk to the noise at this multiple of their patrol speed
export const ALERT_LOOK_MS = 3500; // and look around there this long before going back

// Commuters: gray-suited office workers, a slower kind of bystander.
export const COMMUTER_HEAR_MS = 1500; // music they must hear before they come over
export const COMMUTER_FOLLOW_SPEED = 60; // and how fast they walk to Pip and keep up

// Noir look for controlled ground (levels with "noir"). Gray areas get a
// grayscale copy with extra contrast; colour spreads from Pip while he plays.
export const NOIR_CONTRAST = 0.45; // added contrast in gray areas (0 = plain grayscale)
/** How much of the gray filter a painted dialogue backdrop gets in a gray scene (0 none, 1 full), so its neon and golden light survive. Drawn backdrops always get the full filter. */
export const PAINTED_GRAY_STRENGTH = 0.6;

/**
 * Painted ground art (`src/systems/painted.ts`, files made by `npm run art` from art-source/ into public/art/):
 * `painted` lists the level ids that use it. The URL parameter `?art=old` switches every level back to the drawn
 * look, for comparing. Visual only: collision, navigation and every gameplay position are the same either way.
 */
/** One painted surface's levels step: out = in * gain + lift per colour channel (0..255, clamped). */
export interface ArtLevel {
  lift: number;
  gain: number;
}
export type ArtSurface = 'road' | 'sidewalk' | 'plaza' | 'curb' | 'coping' | 'roof' | 'props' | 'car' | 'van' | 'poster' | 'water' | 'stall';

/**
 * Level 3's levels (Night Street): the painted values are darker than the drawn street's flat colours, and the noir
 * grade's contrast and the night darkness press them down further; these lifts bring the in-game gray of level 3 to
 * the drawn look's (road, sidewalk and roofs within about 1 point of grayscale), and with it the coloured zones.
 */
const NIGHT_ART_LEVELS: Record<ArtSurface, ArtLevel> = {
  road: { lift: 24, gain: 1 },
  sidewalk: { lift: 76, gain: 1 },
  /** Plaza and coping are not used at night; listed so every level has a value. */
  plaza: { lift: 0, gain: 1 },
  curb: { lift: 50, gain: 1 },
  coping: { lift: 0, gain: 1 },
  roof: { lift: 60, gain: 1 },
  /** The rooftop props (AC units, vents), baked onto the roofs. */
  props: { lift: 60, gain: 1 },
  /** Parked cars (the gray file, before each car's tint) and the squad van. */
  car: { lift: 86, gain: 1 },
  van: { lift: 45, gain: 1.1 },
  /** The planted poster, drawn as delivered: its pink already sits by the drawn poster's 0xff3fa4. */
  poster: { lift: 0, gain: 1 },
  /** Harbor water and the market stall canopy are not used at night; listed so every level has a value. */
  water: { lift: 0, gain: 1 },
  stall: { lift: 0, gain: 1 },
};
const NIGHT_ART_WARM: Partial<Record<ArtSurface, number>> = { road: 6, sidewalk: 8, curb: 8, roof: 28, props: 28 };

export const ART = {
  painted: ['level-01', 'level-02', 'level-03', 'level-04', 'level-05', 'level-06', 'level-07'] as readonly string[],
  /**
   * Levels for the painted art, per level id, applied once to each loaded file before it is laid: out = in * gain +
   * lift, per colour channel in 0..255, clamped. Each level's values bring its in-game gray to the drawn look's
   * (road, sidewalk and roofs within about 1 point of grayscale). Only the painted files are touched: not the grade,
   * characters, backdrops, darkness or lamps. A level not listed takes level 3's.
   */
  levels: {
    'level-03': NIGHT_ART_LEVELS,
    /**
     * Level 1 (Main Street, by day, no darkness): matched to its drawn look in the gray street (road, sidewalk and
     * roofs within about 1 point of grayscale; see Painted day look in CLAUDE.md). Its roofs use the light day tile
     * (`roofTile`), lifted 75 and then multiplied by 0.9 of the building's colour (`roofTint`): 8.9 percent of its
     * pixels clip in a channel. Cars take bright tints (`carTints`) and a gain of 1.7, so they carry the drawn cars'
     * colour in coloured zones at the same mean gray as before in the gray street.
     */
    'level-01': {
      ...NIGHT_ART_LEVELS,
      road: { lift: 27, gain: 1 },
      sidewalk: { lift: 83, gain: 1 },
      curb: { lift: 57, gain: 1 },
      roof: { lift: 75, gain: 1 },
      props: { lift: 70, gain: 1 },
      car: { lift: 36, gain: 1.7 },
    },
    /**
     * Level 6 (Roadblocks, by day): road, sidewalk, curb, roof and cars as level 1 (the same drawn flat colours
     * under the same grade); the plaza tile sits between the drawn sidewalk and the drawn look of an open square
     * (sidewalk bands and road), and the coping round the thin divider walls reads lighter than the plaza around
     * them (see Painted day look, level 6, in CLAUDE.md).
     */
    'level-06': {
      ...NIGHT_ART_LEVELS,
      road: { lift: 27, gain: 1 },
      sidewalk: { lift: 83, gain: 1 },
      plaza: { lift: 34, gain: 1 },
      curb: { lift: 57, gain: 1 },
      coping: { lift: 60, gain: 1 },
      roof: { lift: 75, gain: 1 },
      props: { lift: 70, gain: 1 },
      car: { lift: 36, gain: 1.7 },
    },
    /**
     * Level 7 (Felton Heights, by day): road, sidewalk, curb and cars as levels 1 and 6; the plaza as level 6. Roofs
     * use the day tile multiplied by 0.95 of each tower's own gray (`roofTint`) at lift 82, so the four tower grays stay apart.
     */
    'level-07': {
      ...NIGHT_ART_LEVELS,
      road: { lift: 27, gain: 1 },
      sidewalk: { lift: 83, gain: 1 },
      plaza: { lift: 34, gain: 1 },
      curb: { lift: 57, gain: 1 },
      coping: { lift: 60, gain: 1 },
      roof: { lift: 82, gain: 1 },
      props: { lift: 70, gain: 1 },
      car: { lift: 36, gain: 1.7 },
    },
    /**
     * Level 2 (Harbor Pier, by day): road, sidewalk, curb, plaza and cars as levels 1 and 6. The water tile (very dark
     * navy) takes a gain instead of a lift, so it keeps its blue in colour, to the drawn water's gray; the stall canopy
     * (near white) is lifted to just under white before each stall's colour multiplies it (`ART.stall`). Roofs as
     * level 7 (the day roof at 0.95 of each building's colour).
     */
    'level-02': {
      ...NIGHT_ART_LEVELS,
      road: { lift: 27, gain: 1 },
      sidewalk: { lift: 83, gain: 1 },
      plaza: { lift: 34, gain: 1 },
      curb: { lift: 57, gain: 1 },
      roof: { lift: 82, gain: 1 },
      props: { lift: 70, gain: 1 },
      car: { lift: 36, gain: 1.7 },
      water: { lift: 12, gain: 2.2 },
      stall: { lift: 36, gain: 1 },
      /** The fountain's rim (the coping band), as level 6's thin walls. */
      coping: { lift: 60, gain: 1 },
    },
    /**
     * Level 4 (Harbor Back Streets, night): curb, roof, props and cars as level 3. The road (the middle street and the
     * cross streets) and the sidewalk (the paved side alleys, lanes and nooks) are lifted more than level 3's, so the
     * navy officers read at least as well as on the drawn look's light side bands. The plaza tile (the two open squares)
     * and the harbor water, until now only used by day, get night values: the plaza between the night road and
     * sidewalk, the water a little below the dark road, as a harbor reads at night (see Painted night look, level 4,
     * in CLAUDE.md).
     */
    'level-04': {
      ...NIGHT_ART_LEVELS,
      road: { lift: 44, gain: 1 },
      sidewalk: { lift: 96, gain: 1 },
      plaza: { lift: 46, gain: 1 },
      water: { lift: 10, gain: 1.6 },
    },
    /**
     * Level 5 (Tanner's Row, night): the drawn look's layout kept (a dark road through the gate lanes and the last
     * stretch, light sidewalks beside it), so the road, sidewalk, curb, roof and props are level 3's. The three open
     * squares (the start yard with plaza B, and the mid plaza) are the plaza tile at level 4's night value (see
     * Painted night look, level 5, in CLAUDE.md).
     */
    'level-05': {
      ...NIGHT_ART_LEVELS,
      plaza: { lift: 0, gain: 0.9 },
    },
  } as Record<string, Record<ArtSurface, ArtLevel>>,
  /**
   * Warm grade for colour zones, per level id and painted surface: each pixel of the file moves by `shift` (0..255
   * units of red) along a fixed warm direction, red up and green and blue down (1, -0.218, -0.782), which keeps both
   * the sum of the three channels and the Rec. 709 luma of the pixel. The noir grade reads only that sum on gray
   * ground, so the gray street is unchanged; where colour shows (music, a poster, the golden start zone) the painted
   * ground is warmer and more saturated, so it comes alive at least as much as the drawn flat colours did. Applied
   * after `levels`. Cars and the van are not shifted. A level not listed takes level 3's.
   */
  warm: {
    'level-03': NIGHT_ART_WARM,
    /** Level 1: the day roof by 2, which evens out its slight blue lean (channel means 166, 167, 168) before the tint. */
    'level-01': { ...NIGHT_ART_WARM, roof: 2, props: 14 },
    /** Level 6: as level 1, and the plaza and coping by 8 like the sidewalk. */
    'level-06': { ...NIGHT_ART_WARM, plaza: 8, coping: 8, roof: 2, props: 14 },
    /** Level 7: as level 6. */
    'level-07': { ...NIGHT_ART_WARM, plaza: 8, coping: 8, roof: 2, props: 14 },
    /** Level 2: as level 6; the water moves the other way (cooler: red down, green and blue up), toward the drawn blue. */
    'level-02': { ...NIGHT_ART_WARM, plaza: 8, coping: 8, roof: 2, props: 14, water: -25 },
    /** Level 4: level 3's, the plaza by 8 like the sidewalk and the water cooler, as level 2's. */
    'level-04': { ...NIGHT_ART_WARM, plaza: 8, water: -25 },
    /** Level 5: level 3's, the plaza by 8 like the sidewalk. */
    'level-05': { ...NIGHT_ART_WARM, plaza: 8 },
  } as Record<string, Partial<Record<ArtSurface, number>>>,
  /**
   * Roof tint per level id, 0 to 1: each painted roof is multiplied (like a parked car's tint) by its building's
   * colour (the data's "color", else the drawn palette's pick, as drawObstacle does), mixed with white by this
   * share, so the roofs keep the level's colour variety instead of one slate. 0 or not listed: no tint (level 3).
   */
  roofTint: {
    'level-01': 0.9,
    'level-06': 0.9,
    'level-07': 0.95,
    'level-02': 0.95,
  } as Record<string, number>,
  /**
   * The roof tile per level id: 'tar' (tiles/roof-tar.webp, the dark night membrane, the default) or 'day'
   * (tiles/roof-day.webp, a light neutral roof that takes the building colour by `roofTint` without a large lift).
   */
  /**
   * Thin walls. `coping` per level id: a building whose short side is at most that many units (level 6's divider
   * walls, 150 by 60 and 40 by 60) gets edges/coping as its parapet, a 4-unit stone band, instead of the dark
   * membrane edge, which would take up too much of so narrow a roof. Levels not listed keep the membrane edge on
   * every roof (level 1's 60-wide middle building included). In every level, a roof whose short side is under
   * `ventsOnlyUnder` takes only vents as roof props (an AC unit does not fit inside the coping); the startup check
   * enforces it.
   */
  thinWall: {
    coping: { 'level-06': 60, 'level-07': 60 } as Record<string, number>,
    ventsOnlyUnder: 50,
  },
  /**
   * Legibility on light painted ground, per level id (levels not listed are unchanged). Level 6's crowds walk and
   * halt on the plazas, which read lighter than the drawn road under them, so the faint hiding disc and the open
   * bars' yellow guide lose contrast there: `discEdge` adds a light band just inside each crowd's disc, `guideAlpha`
   * raises the guide's alpha (0.45 in the drawn look). Level 7's plazas do the same to the thin cyan camera cones:
   * `cameraConeAlpha` multiplies their fill and scan arcs (fill capped at 0.3). Level 2's bystanders gather on the
   * plaza in the pier and the square: `gatherEdge` gives the gathered group's disc the same light band. Level 4 at
   * night: its alleys, squares and the top are lighter than the drawn road they replace, so the officers' pale
   * flashlight beams and the hiding discs lift the ground less: `coneAlpha` multiplies the officers' cone fill and
   * `discEdge` adds level 6's light band to the crowds' discs. Measured in CLAUDE.md (Painted day look, levels 2, 6 and 7; Painted night look, level 4).
   */
  legibility: {
    'level-06': { discEdge: { alpha: 0.07, width: 12 }, guideAlpha: 0.85 },
    'level-07': { discEdge: { alpha: 0.07, width: 12 }, cameraConeAlpha: 1.8 },
    'level-02': { gatherEdge: { alpha: 0.07, width: 12 } },
    'level-04': { discEdge: { alpha: 0.07, width: 12 }, coneAlpha: 1.6 },
  } as Record<string, { discEdge?: { alpha: number; width: number }; gatherEdge?: { alpha: number; width: number }; guideAlpha?: number; cameraConeAlpha?: number; coneAlpha?: number }>,
  roofTile: {
    'level-01': 'day',
    'level-06': 'day',
    'level-07': 'day',
    'level-02': 'day',
  } as Record<string, 'tar' | 'day'>,
  /**
   * Market stalls and crates (buildings with style "stall", level 2): each is drawn with props/stall.webp stretched
   * onto its rectangle (the canopy's long side along the rectangle's long side), multiplied by its own colour mixed
   * with white by `tint` (1: the full colour), with a dark outline on the rectangle's edge as the vehicles have.
   */
  /**
   * The square fountain (a building with style "fountain", level 2): the water tile inside a rim of the coping band,
   * a thin dark line round the water's edge, a faint ripple ring and a small round centre stone, all in its rectangle.
   */
  fountain: {
    innerWidth: 1.5, innerColor: 0x0a1018, innerAlpha: 0.6,
    rippleRadius: 15, rippleWidth: 1.25, rippleAlpha: 0.22,
    stoneRadius: 7, stoneColor: 0xb3a78e, stoneOutline: 1.25,
  },
  stall: { tint: 0.92, outlineWidth: 1.25, outlineColor: 0x07080d, outlineAlpha: 0.8 },
  /**
   * The quay edge of painted harbor water (ground rects of kind "water"): drawn in code inside the water, along every
   * side that meets land, where the drawn look has its brown quay line: a light stone cap `cap` units wide, a dark line
   * `shadow` units wide on its water side and a thin dark joint `joint` units wide on its land side, so the edge reads
   * against the dark water and the light pier alike.
   */
  quay: { cap: 4, capColor: 0xcdbd98, shadow: 2, shadowColor: 0x0a1018, shadowAlpha: 0.85, joint: 1, jointColor: 0x2a2218, jointAlpha: 0.7 },
  /**
   * Parked car colours per level id. The car file is neutral gray and each car multiplies it by one colour of its
   * level's list: `pick` 'seed' takes one per car from a fixed seed (mulberry32 from 0xca75 plus the obstacle index
   * times 7919), 'index' takes the car's own "color", else the list by obstacle index, exactly as the drawn look
   * (drawObstacle) picks it. A level not listed takes level 3's.
   */
  carTints: {
    /** Level 3 (night): seven muted colours by seed. */
    'level-03': { pick: 'seed', colors: [0xb86a62, 0x6f88aa, 0x8aa38c, 0xcbb68a, 0xe8e4dc, 0x94809c, 0x7d8a96] },
    /**
     * Level 1 (day): the drawn cars' COLORS.car, each scaled so its brightest channel is 255 (same hue), because the
     * multiply with the gray file only darkens; picked by index, so each painted car has its drawn car's colour.
     */
    'level-01': { pick: 'index', colors: [0xff5d5a, 0x5aa1ff, 0xffffff, 0x78ff95, 0xffd450] },
    /** Level 6 (day): the same as level 1, by index, so each car has its drawn car's colour. */
    'level-06': { pick: 'index', colors: [0xff5d5a, 0x5aa1ff, 0xffffff, 0x78ff95, 0xffd450] },
    /** Level 7 (day): the same as level 1, by index. */
    'level-07': { pick: 'index', colors: [0xff5d5a, 0x5aa1ff, 0xffffff, 0x78ff95, 0xffd450] },
    /** Level 2 (day): the same as level 1, by index. */
    'level-02': { pick: 'index', colors: [0xff5d5a, 0x5aa1ff, 0xffffff, 0x78ff95, 0xffd450] },
  } as Record<string, { pick: 'seed' | 'index'; colors: number[] }>,
  /**
   * The code-drawn light over the painted ground (painted levels only; the drawn look keeps its own). Every light
   * is a soft gradient from one small texture made in code (`paint:light`), at the positions and radii the level
   * data gives: the lamp pools on the ground (inside the noir layer, so they gray with it), and above the layer the
   * lamp halo, core and wet streaks, window glows and their reflections, the neon halos, spill and reflection, and
   * the rain. Alphas are peaks: a gradient's mean is about a third of its peak. The darkness holes are not touched.
   */
  light: {
    /** Sodium light: the lamp pools, lamp cores and lit windows. */
    sodium: 0xffcf86,
    /**
     * Ground pool under each lamp, radius as in the data; fades as 1 - t^4 to nothing at the edge. Its mean over the
     * pool, 0.2 * 2/3, matches the drawn look's two flat circles (0.19 inside 0.6 of the radius, 0.1 outside).
     */
    poolAlpha: 0.2,
    /** Lamp halo above the layer (cold on gray ground, warm on coloured), as a share of the pool radius. */
    haloAlpha: 0.15,
    haloSize: 0.95,
    coreAlpha: 0.55,
    coreSize: 34,
    /** Five wet streaks under each lamp, the middle one longest: length a share of the radius, fading down. */
    streakAlpha: 0.34,
    streakLength: 0.72,
    streakWidth: 6,
    /** Window glow (a soft spot round the lit window) and its reflection out across the wet road. */
    windowGlowAlpha: 0.34,
    windowReflectAlpha: 0.5,
    windowReflectWidth: 9,
    /** Neon: two soft halos round the tube, a spill on the road and a reflection streak. */
    neonHaloAlpha: 0.32,
    neonInnerAlpha: 0.42,
    neonSpillAlpha: 0.2,
    neonReflectAlpha: 0.3,
    neonReflectLength: 96,
    /** Rain: streaks that fade toward their tail. */
    rainAlpha: 0.34,
    rainWidth: 1.2,
  },
  /**
   * Vehicles in painted levels: a thin dark outline round the body and a faint rim light on the side facing the
   * nearest lamp (its alpha falls with the lamp's distance, to nothing at `rimReach`). The outline is baked into the
   * atlas with the sprite; the rim is a light, drawn additively above the darkness by the atmosphere.
   */
  vehicle: {
    outlineWidth: 1.5,
    outlineColor: 0x07080d,
    outlineAlpha: 0.95,
    rimWidth: 1.5,
    rimColor: 0xfff1d0,
    rimAlpha: 0.5,
    rimReach: 800,
  },
};
export const NOIR_AURA_FACTOR = 0.75; // the colour glow around Pip reaches this fraction of the hearing radius
export const NOIR_AURA_GROW_MS = 500; // glow grows to full size this fast when playing starts
export const NOIR_AURA_FADE_MS = 1200; // and shrinks away this fast when it stops
export const NOIR_SPREAD_MS = 1400; // a won zone fills with colour from Pip's spot over this time

// Chase and search (levels with chaseMode; the per-difficulty values are in DIFFICULTIES).
export const SEARCH_POINTS = 3; // points checked around the last seen spot
export const SEARCH_RADIUS: [number, number] = [50, 110]; // how far from the last seen spot they are
export const SEARCH_SPEED_FACTOR = 1.0; // searchers jog between their points at this fraction of the chase speed
export const SEARCH_PAUSE_MS = 900; // a look around at each point
export const NOISE_WALK_FACTOR = 1.6; // a noise only calls officers whose walk to it is at most this times the alert radius
export const CHASE_REPATH_MS = 250; // a chasing officer re-plans its route this often
// Instant catch (levels without chaseMode): the catch is decided when the seen meter fills; then the officer who
// filled it runs to Pip (at chase speed, faster if needed to arrive within CATCH_RUN_MAX_MS) and grabs him
// (CATCH_GRAB_MS) before the Caught screen. Full meter to Caught screen: at most about 1.5 s.
export const CATCH_RUN_MAX_MS = 1200;
export const CATCH_GRAB_MS = 300;
export const OFFICER_RADIUS = 12; // an officer touches Pip when centres are within PLAYER_RADIUS + this

// Stand-still tasks: posters (chapter 3) and tagging.
export const STAND_RADIUS = 30; // Pip's centre within this distance of a spot counts as at it
export const STAND_STILL_SPEED = 12; // and moving no faster than this counts as standing still
export const POSTER_MS = 2500; // standing still this long plants a poster
export const POSTER_ZONE = 180; // a planted poster colours a square this size around it

// Coins and the finish bonus.
export const COIN_VALUE = 5; // value of a coin whose level entry has no "value"
export const COIN_PICKUP_RADIUS = PLAYER_RADIUS + 10; // player centre to coin centre
// Finishing pays FINISH_BONUS_MAX at or under the level's par time, falling in a
// straight line to FINISH_BONUS_MIN at FINISH_SLOW_FACTOR times par and slower.
export const FINISH_BONUS_MAX = 40;
export const FINISH_BONUS_MIN = 10;
export const FINISH_SLOW_FACTOR = 3;
// Default par: walking the level's height at full speed, times this factor.
export const PAR_TIME_FACTOR = 1.2;

export const OFFICER_TURN_SPEED = 4; // radians per second
export const VISION_RAYS = 48; // rays used to draw each vision cone

export const COLORS = {
  background: 0x1d1f2b,
  road: 0x4a4d57,
  sidewalk: 0x8d8f99,
  laneMark: 0xe8e2c8,
  start: 0x3fae5a,
  finish: 0xf2c94c,
  building: [0xc96f53, 0xd9a05b, 0x7f9c96, 0xa77fb0, 0x6f8fc9],
  car: [0xe0524f, 0x4f8de0, 0xf0f0f0, 0x55b56a, 0xf2c94c],
  officer: 0x24407a,
  officerCap: 0x152649,
  cone: 0xfff3a0,
  coneAlert: 0xff4a4a,
  text: '#ffffff',
  coin: 0xf2c94c,
  coinRim: 0xb8901f,
  coinValuable: 0x5ce1e6,
  coinValuableRim: 0x1b8a9a,
};
