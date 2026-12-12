import Phaser from 'phaser';
import { CHARACTER_SCALE, GAME_HEIGHT, GAME_WIDTH, RENDER_SCALE } from '../config';

/**
 * Higher internal resolution (RENDER_SCALE above 1, from `?res=1.5` or `?res=2`). Phaser 4 has no renderer
 * resolution setting: the canvas is GAME_WIDTH by GAME_HEIGHT pixels and CSS scales it to the screen. So the game is
 * made RENDER_SCALE times larger in pixels (main.ts) and every scene camera is changed to draw its 540 by 960 view
 * into that canvas:
 *
 * - zoom RENDER_SCALE with origin 0, so the view matrix is scale(S) * translate(-scroll). World objects land at
 *   S * (x - scroll) and objects with scroll factor 0 (the HUD) at S * x, which is where they were, S times larger.
 * - follow, bounds, centring, pan and worldView are computed on the logical 540 by 960 view, by the same formulas
 *   Phaser uses at zoom 1 with a centred origin, so scroll, worldView and the camera's glide match the default.
 * - layers and containers that render their filters on the camera's view copy the origin too, so the noir grade
 *   pass and the dialogue's dimming filters render at full resolution.
 * - Text renders at RENDER_SCALE (its font size in units is unchanged).
 *
 * Pointer x and y stay in canvas pixels (Phaser's hit tests go through the camera matrix and work unchanged); code
 * that reads them as screen units divides by RENDER_SCALE (`screenX`, `screenY`). At RENDER_SCALE 1 none of this is
 * installed and those helpers divide by 1.
 */

export const SCALED = RENDER_SCALE > 1;

/** A pointer's position in screen units (0..540, 0..960). */
export function screenX(p: { x: number }): number {
  return p.x / RENDER_SCALE;
}
export function screenY(p: { y: number }): number {
  return p.y / RENDER_SCALE;
}

/**
 * The pixel density painted files are loaded at: the `@2x` set whenever RENDER_SCALE is above 1 (at 1.5 the GPU
 * scales the 2x file down by 0.75), the 1x set otherwise.
 */
export const ART_RES = SCALED ? 2 : 1;

/**
 * Pixels per unit for code-baked textures that are already baked above 1x (characters at 2): enough for the
 * largest figures (CHARACTER_SCALE 1.25) at RENDER_SCALE, never below the default 2.
 */
export function bakeRes(base: number): number {
  return SCALED ? Math.max(base, Math.ceil(CHARACTER_SCALE * RENDER_SCALE)) : base;
}

/** Makes a DynamicTexture's own camera draw logical units at `res` pixels per unit (origin 0, zoom res). */
export function scaleTextureCamera(tex: Phaser.Textures.DynamicTexture, res: number): void {
  if (res === 1) return;
  tex.camera.setOrigin(0, 0).setZoom(res);
}

type Matrix = Phaser.GameObjects.Components.TransformMatrix;
type Cam = Omit<Phaser.Cameras.Scene2D.Camera, 'renderRoundPixels'> & {
  renderRoundPixels: boolean;
  matrix: Matrix;
  matrixExternal: Matrix;
  matrixCombined: Matrix;
  rotation: number;
  _follow: { x: number; y: number } | null;
  _bounds: Phaser.Geom.Rectangle;
  shakeEffect: Phaser.Cameras.Scene2D.Effects.Shake & { _offsetX: number; _offsetY: number };
  __logical?: boolean;
};

const S = RENDER_SCALE;
const W = GAME_WIDTH;
const H = GAME_HEIGHT;

function clampX(this: Cam, x: number): number {
  const b = this._bounds;
  return Math.min(Math.max(x, b.x), Math.max(b.x, b.x + b.width - W));
}
function clampY(this: Cam, y: number): number {
  const b = this._bounds;
  return Math.min(Math.max(y, b.y), Math.max(b.y, b.y + b.height - H));
}

function setView(cam: Cam): void {
  cam.midPoint.set(cam.scrollX + W / 2, cam.scrollY + H / 2);
  cam.worldView.setTo(cam.scrollX, cam.scrollY, W, H);
}

/** The camera's per-frame update in logical units (Phaser's Camera.preRender at zoom 1, then the scaled matrix). */
function preRender(this: Cam): void {
  this.renderList.length = 0;
  this.renderRoundPixels = this.roundPixels && Number.isInteger(S);
  let sx = this.scrollX;
  let sy = this.scrollY;
  const follow = this._follow;
  let emit = false;
  if (follow && !this.panEffect.isRunning) {
    const fx = follow.x - this.followOffset.x;
    const fy = follow.y - this.followOffset.y;
    sx = Phaser.Math.Linear(sx, fx - W / 2, this.lerp.x);
    sy = Phaser.Math.Linear(sy, fy - H / 2, this.lerp.y);
    emit = true;
  }
  if (this.useBounds) {
    sx = this.clampX(sx);
    sy = this.clampY(sy);
  }
  this.scrollX = sx;
  this.scrollY = sy;
  setView(this);
  this.matrix.applyITRS(0, 0, this.rotation, S, S);
  this.matrix.translate(-sx, -sy);
  this.matrixExternal.applyITRS(this.x, this.y, 0, 1, 1);
  // Shake measures its offset on the canvas size times the zoom (S * S times the default's); it is applied in units.
  const shake = this.shakeEffect;
  if (shake.isRunning) this.matrix.translate(shake._offsetX / (S * S), shake._offsetY / (S * S));
  this.matrixExternal.multiply(this.matrix, this.matrixCombined);
  if (emit) this.emit(Phaser.Cameras.Scene2D.Events.FOLLOW_UPDATE, this, follow);
}

function centerOnX(this: Cam, x: number): Cam {
  this.scrollX = x - W / 2;
  if (this.useBounds) this.scrollX = this.clampX(this.scrollX);
  setView(this);
  return this;
}
function centerOnY(this: Cam, y: number): Cam {
  this.scrollY = y - H / 2;
  if (this.useBounds) this.scrollY = this.clampY(this.scrollY);
  setView(this);
  return this;
}
function getScroll(this: Cam, x: number, y: number, out?: Phaser.Math.Vector2): Phaser.Math.Vector2 {
  const v = out ?? new Phaser.Math.Vector2();
  v.x = x - W / 2;
  v.y = y - H / 2;
  if (this.useBounds) {
    v.x = this.clampX(v.x);
    v.y = this.clampY(v.y);
  }
  return v;
}

/** Turns a scene camera into a logical 540 by 960 view drawn at RENDER_SCALE. */
function makeLogical(cam: Cam): void {
  if (cam.__logical) return;
  cam.__logical = true;
  cam.setOrigin(0, 0).setZoom(S);
  const c = cam as unknown as Record<string, unknown>;
  c.preRender = preRender;
  c.clampX = clampX;
  c.clampY = clampY;
  c.centerOnX = centerOnX;
  c.centerOnY = centerOnY;
  c.getScroll = getScroll;
  const startFollow = cam.startFollow;
  c.startFollow = function (this: Cam, target: Phaser.GameObjects.GameObject & { x: number; y: number }, ...rest: unknown[]) {
    (startFollow as unknown as (...a: unknown[]) => Cam).call(this, target, ...rest);
    // Phaser centres the view on the target with the canvas's half size; do it again with the view's.
    this.centerOn(target.x - this.followOffset.x, target.y - this.followOffset.y);
    return this;
  };
  setView(cam);
}

let installed = false;

/** Installs the scaled cameras and sharper text. Call once, before the game is created, only when SCALED. */
export function installRenderScale(): void {
  if (!SCALED || installed) return;
  installed = true;

  // Every scene's cameras (the main camera is made with `add` when the scene boots).
  const CM = Phaser.Cameras.Scene2D.CameraManager.prototype as unknown as { add: (...a: unknown[]) => Cam };
  const add = CM.add;
  CM.add = function (this: unknown, ...a: unknown[]) {
    const cam = add.apply(this, a);
    makeLogical(cam);
    return cam;
  };

  // Filters that render on the camera's view (a Layer, a Container) copy its scroll, size and zoom; with origin 0 too
  // they get the same matrix as the camera, at full resolution.
  const G = Phaser.GameObjects as unknown as Record<string, { prototype?: Record<string, unknown> }>;
  for (const name of Object.keys(G)) {
    const proto = G[name]?.prototype;
    if (!proto || typeof proto.focusFiltersOnCamera !== 'function' || (proto.focusFiltersOnCamera as { __scaled?: boolean }).__scaled) continue;
    const focus = proto.focusFiltersOnCamera as (this: { filterCamera: Phaser.Cameras.Scene2D.Camera }, cam: Phaser.Cameras.Scene2D.Camera) => unknown;
    const wrapped = function (this: { filterCamera: Phaser.Cameras.Scene2D.Camera }, cam: Phaser.Cameras.Scene2D.Camera) {
      const r = focus.call(this, cam);
      this.filterCamera.setOrigin(cam.originX, cam.originY);
      return r;
    };
    (wrapped as { __scaled?: boolean }).__scaled = true;
    proto.focusFiltersOnCamera = wrapped;
  }

  // Text: rendered at RENDER_SCALE unless a style sets its own resolution.
  const TS = Phaser.GameObjects.TextStyle.prototype as unknown as { setStyle: (...a: unknown[]) => unknown; resolution: number };
  const setStyle = TS.setStyle;
  TS.setStyle = function (this: { resolution: number }, ...a: unknown[]) {
    const r = setStyle.apply(this, a);
    if (!this.resolution) this.resolution = S;
    return r;
  };
}
