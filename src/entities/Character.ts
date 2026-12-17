import Phaser from 'phaser';
import { CHARACTER_SCALE, MOTION } from '../config';
import { addFigure, type Figure, type Pose } from '../systems/motion';
import { BODIES, DEFAULT_LOOK, FRONT, HAIR_COLORS, HAIRSTYLES, HATS, OUTFITS, SIGNS, type PlayerLook } from './cosmetics';
import { INK, inkify } from './ink';
import { bakeRes } from '../systems/renderScale';
import { frontLook, paintedPipLayers, paintedPipReady, pipArt, pipKey } from './paintedPip';
import { DEFAULTS, availableFor, type ItemCategory } from '../data/items';
import { castArtOf, castFigure, paintedCastKey } from './paintedCast';

/**
 * A protestor: the player or a crowd member. Drawn from stacked layers so each
 * can be swapped on its own:
 *   body  - hands and skin tone (also used for the head)
 *   outfit - shirt, hoodie, coat
 *   sign  - a carried sign or flag, held out ahead of the player
 *   head  - drawn from the body's skin tone, above the outfit
 *   hair  - between the head and the hat, so a hat hides the hair under it
 *   hat   - topmost layer
 * Every layer is inked (see ink.ts): thick dark outlines and one shade tone. The head and everything on it
 * (hair, hat) is drawn HEAD_SCALE times larger than the art is authored, for a big-headed comic look.
 * The player also gets a marker ring underneath so they stand out in a crowd.
 * Crowd members are "baked": the layers are rendered once into a texture shared
 * by every character with the same look, and shown as one image. That keeps
 * 30+ protestors cheap to draw, at the cost of the hand swing animation.
 * Movement lives in GameScene (player) and Crowd (others); this class only
 * handles looks and facing. Baked and animated top-down characters are also figures of the shared motion
 * driver (systems/motion.ts): it poses the inner images (bob, sway, lean, squash, breath, the hands' swing on the
 * step clock), never the container, whose rotation and scale belong to facing, falls and kneeling.
 *
 * The front view (dialogue stage, locker preview) has the same layers drawn
 * full body facing the viewer, with the feet at (0, 0). Its layer order puts
 * the sign at the back so the hand holds the stick in front of it.
 */
export interface CharacterOptions {
  /** Draw the player's marker ring underneath. */
  marker?: boolean;
  /** Render as one cached image instead of live layers. Top-down only. */
  baked?: boolean;
  /**
   * Baked, but the two hands stay separate images so they can swing while walking (the player).
   * The marker ring is its own cached image too. Rebuilt only when the look changes.
   */
  animated?: boolean;
  /** "top" (default) for the game, "front" for full body facing the viewer. */
  view?: 'top' | 'front';
  /**
   * Front view only: this is Pip, so a look whose every part has painted art shows the painted Pip
   * (entities/paintedPip.ts) instead of the drawn layers, whole, never mixed.
   */
  pip?: boolean;
  /**
   * Front view only: the cast id of a speaker with a painted picture (Ma Ruby, the Stranger, Old Harmon, Tom,
   * entities/paintedCast.ts). When the picture is loaded it is shown whole instead of the drawn layers.
   */
  cast?: string;
}

const OUTLINE_TOP = 1.25; // outline thickness in authored units, top-down
const OUTLINE_FRONT = 1.5; // front view is drawn about 2.7 times larger on the stage
const HEAD_SCALE_TOP = 1.25; // the head, hair and hat grow about the middle of the head
const HEAD_SCALE_FRONT = 1.3; // ...about the neck, so the chin stays put and the head grows up and out
const NECK_Y = -46;

const BAKE_RES = bakeRes(2); // baked textures are drawn at this multiple for sharpness (more at RENDER_SCALE above 1)
const BAKE_SIZE = 64 * BAKE_RES; // covers local space -32..32, enough for a sign
const TRUMPET_SHIFT = 14; // the trumpet's texture covers local -46..18, so the bell (y -42) fits

export class Character extends Phaser.GameObjects.Container implements Figure {
  private bodyLayer: Phaser.GameObjects.Graphics;
  private outfitLayer: Phaser.GameObjects.Graphics;
  private signLayer: Phaser.GameObjects.Graphics;
  private headLayer: Phaser.GameObjects.Graphics;
  private hairBackLayer: Phaser.GameObjects.Graphics;
  private hairLayer: Phaser.GameObjects.Graphics;
  private hatLayer: Phaser.GameObjects.Graphics;
  private look: PlayerLook;
  private front: boolean;
  private walkTime = 0;
  private image: Phaser.GameObjects.Image | null = null;
  private hands: Phaser.GameObjects.Image[] = [];
  private animated: boolean;
  /** Takes the character off the motion driver; null when it is not a figure (front view, live layers). */
  private motionOff: (() => void) | null = null;
  private trumpet: Phaser.GameObjects.Image | null = null;
  private trumpetOn = false;
  private pulseAt = -Infinity;
  private tint: number | null = null;
  /** The painted Pip's four layer images (base, outfit, hair, hat), front view with `pip` only. */
  private pipImages: Phaser.GameObjects.Image[] = [];
  private painted = false;
  /** A painted cast picture is shown (front view with `cast`); the look never changes it. */
  private castPainted = false;
  /** Front view with `pip`: this is the player's Pip, so a female look shows the slot's default for any item her art lacks (frontLook). */
  private isPip = false;

  constructor(scene: Phaser.Scene, x: number, y: number, look: PlayerLook = DEFAULT_LOOK, options: CharacterOptions = {}) {
    super(scene, x, y);
    this.isPip = !!options.pip && options.view === 'front';
    this.look = this.isPip ? { ...frontLook(look) } : { ...look };
    this.front = options.view === 'front';
    this.animated = !!options.animated && !this.front;
    if (options.marker && !this.front && this.animated) {
      this.add(new Phaser.GameObjects.Image(scene, 0, 0, ringTexture(scene)).setScale(1 / BAKE_RES));
    } else if (options.marker && !this.front) {
      const ring = scene.add.graphics();
      ring.fillStyle(0xff3fa4, 0.3).fillCircle(0, 2, 21);
      ring.lineStyle(2.5, 0xffffff, 0.9).strokeCircle(0, 2, 21);
      this.add(ring);
    }
    const width = this.front ? OUTLINE_FRONT : OUTLINE_TOP;
    const layer = () => inkify(scene.make.graphics({}, false), width);
    this.bodyLayer = layer();
    this.outfitLayer = layer();
    this.signLayer = layer();
    this.headLayer = layer();
    this.hairBackLayer = layer();
    this.hairLayer = layer();
    this.hatLayer = layer();
    // The head, its hair and the hat share one transform.
    const s = this.front ? HEAD_SCALE_FRONT : HEAD_SCALE_TOP;
    const pivotY = this.front ? NECK_Y : 0;
    for (const g of [this.headLayer, this.hairBackLayer, this.hairLayer, this.hatLayer]) g.setScale(s).setPosition(0, pivotY * (1 - s));
    if (this.animated) {
      this.hands = [0, 1].map(() => new Phaser.GameObjects.Image(scene, 0, 0, '__DEFAULT').setScale(1 / BAKE_RES));
      this.add(this.hands);
    }
    this.redrawBody();
    this.redrawOutfit();
    this.redrawSign();
    this.redrawHair();
    this.redrawHat();
    if (this.front) {
      this.add([this.signLayer, this.bodyLayer, this.outfitLayer, this.hairBackLayer, this.headLayer, this.hairLayer, this.hatLayer]);
      if (options.pip && paintedPipReady(scene.textures, this.look.gender)) {
        const art = pipArt(this.look.gender);
        this.pipImages = [0, 1, 2, 3].map(() =>
          new Phaser.GameObjects.Image(scene, 0, 0, pipKey('base', this.look.gender))
            .setOrigin(art.originX, art.originY)
            .setDisplaySize(art.width, art.height),
        );
        this.add(this.pipImages);
        this.updatePainted();
      }
      const castKey = options.cast ? paintedCastKey(scene.textures, options.cast) : null;
      if (castKey) {
        const fig = castFigure(castArtOf(options.cast!)!);
        this.add(new Phaser.GameObjects.Image(scene, 0, 0, castKey).setOrigin(fig.originX, fig.originY).setDisplaySize(fig.width, fig.height));
        this.castPainted = true;
        this.updatePainted();
      }
    } else if (options.baked || this.animated) {
      // Created after the layers are drawn, so the first bake sees every layer.
      this.image = new Phaser.GameObjects.Image(scene, 0, 0, '__DEFAULT').setScale(1 / BAKE_RES);
      this.add(this.image);
      this.bake();
    } else {
      this.add([this.bodyLayer, this.outfitLayer, this.signLayer, this.headLayer, this.hairLayer, this.hatLayer]);
    }
    this.setScale(CHARACTER_SCALE);
    scene.add.existing(this);
    if (this.image) {
      this.motionOff = addFigure(scene, this);
      this.once(Phaser.GameObjects.Events.DESTROY, () => this.motionOff?.());
    }
  }

  motionX(): number {
    return this.x;
  }

  motionY(): number {
    return this.y;
  }

  motionActive(): boolean {
    return this.active && this.visible && this.alpha > 0;
  }

  /** Poses the inner images (never the container): see systems/motion.ts. */
  applyPose(p: Pose): void {
    const image = this.image;
    if (!image) return;
    const b = 1 / BAKE_RES;
    image.setScale(b * p.sx, b * p.sy).setRotation(p.rot);
    if (!this.animated) return;
    const cos = Math.cos(p.rot);
    const sin = Math.sin(p.rot);
    const place = (o: Phaser.GameObjects.Image, bx: number, by: number, k = 1) => {
      const x = bx * p.sx;
      const y = by * p.sy;
      o.setPosition(x * cos - y * sin, x * sin + y * cos).setScale(b * p.sx * k, b * p.sy * k).setRotation(p.rot);
    };
    if (this.trumpetOn && this.trumpet) {
      // Hands forward on the horn: the left one under the lead pipe, the right one on the valves.
      place(this.hands[0], -6.5, -17);
      place(this.hands[1], 8.5, -21);
      const t = (this.scene.time.now - this.pulseAt) / MOTION.trumpetPulseMs;
      const pulse = t >= 0 && t < 1 ? Math.sin(Math.PI * t) * MOTION.trumpetPulse : 0;
      place(this.trumpet, 0, 0, 1 + pulse);
    } else {
      place(this.hands[0], -15, 2 - p.swing);
      place(this.hands[1], 15, 2 + p.swing);
    }
  }

  /**
   * Pip's trumpet pose: a small inked trumpet in his hands, pointing the way he faces, hands drawn forward.
   * Only with MOTION on; off it is never shown, so the game looks as before.
   */
  setTrumpet(on: boolean): this {
    on = on && MOTION.enabled && this.animated;
    if (on === this.trumpetOn) return this;
    this.trumpetOn = on;
    if (on && !this.trumpet) {
      this.trumpet = new Phaser.GameObjects.Image(this.scene, 0, 0, trumpetTexture(this.scene))
        .setOrigin(0.5, 0.5 + (TRUMPET_SHIFT * BAKE_RES) / BAKE_SIZE)
        .setScale(1 / BAKE_RES);
      if (this.tint !== null) this.trumpet.setTint(this.tint);
      this.add(this.trumpet);
    }
    this.trumpet?.setVisible(on);
    if (on) {
      if (this.trumpet) this.bringToTop(this.trumpet);
      for (const h of this.hands) this.bringToTop(h);
    } else if (this.image) {
      for (const h of this.hands) this.moveBelow(h, this.image);
      this.drawHands(0);
    }
    return this;
  }

  /** A small pulse of the trumpet on a held note. */
  trumpetPulse(): void {
    if (this.trumpetOn) this.pulseAt = this.scene.time.now;
  }

  getLook(): PlayerLook {
    return { ...this.look };
  }

  setBodyStyle(id: PlayerLook['body']): this {
    this.look.body = id;
    this.redrawBody();
    return this;
  }

  /** The id a slot shows: the front-view female Pip shows the slot's default for an item her art lacks. */
  private shown(category: ItemCategory, id: string): string {
    return this.isPip && this.look.gender === 'female' && !availableFor(id, 'female') ? DEFAULTS[category].id : id;
  }

  setOutfit(id: PlayerLook['outfit']): this {
    this.look.outfit = this.shown('outfit', id);
    this.redrawOutfit();
    return this;
  }

  setHat(id: PlayerLook['hat']): this {
    this.look.hat = this.shown('hat', id);
    this.redrawHat();
    return this;
  }

  setSign(id: PlayerLook['sign']): this {
    this.look.sign = this.shown('sign', id);
    this.redrawSign();
    return this;
  }

  setHair(id: PlayerLook['hair']): this {
    this.look.hair = id;
    this.redrawHair();
    return this;
  }

  setHairColor(id: PlayerLook['hairColor']): this {
    this.look.hairColor = this.shown('haircolor', id);
    this.redrawHair();
    return this;
  }

  /** Swap every layer to match a look. */
  setLook(look: PlayerLook): this {
    return this.setBodyStyle(look.body).setOutfit(look.outfit).setSign(look.sign).setHat(look.hat).setHair(look.hair).setHairColor(look.hairColor);
  }

  /** Turn to face a movement direction (unless turn is false) and swing the hands while walking. */
  updateMotion(dx: number, dy: number, deltaMs: number, turn = true): void {
    const moving = dx !== 0 || dy !== 0;
    if (moving) {
      if (turn) this.rotation = Math.atan2(dy, dx) + Math.PI / 2;
      this.walkTime += deltaMs;
    } else {
      this.walkTime = 0;
    }
    if ((this.image && !this.animated) || this.front) return;
    // With motion on the driver swings the hands on the step clock (see applyPose).
    if (MOTION.enabled && this.motionOff) return;
    const swing = moving ? Math.sin(this.walkTime / 90) * 4 : 0;
    this.drawHands(swing);
  }

  private redrawBody(): void {
    this.drawHands(0);
    const skin = BODIES[this.look.body].skin;
    const h = this.headLayer.clear();
    if (this.front) {
      const { headY: y, headR: r } = FRONT;
      h.fillStyle(skin, 1).fillRect(-3.5, y + r - 3, 7, 7); // neck
      h.fillStyle(skin, 1).fillCircle(0, y, r);
      // A cheerful face: wide eyes with a glint, rosy cheeks and a big smile.
      h.fillStyle(0x1d1f2b, 1).fillEllipse(-3.4, y + 0.2, 2.8, 3.6).fillEllipse(3.4, y + 0.2, 2.8, 3.6);
      h.fillStyle(0xffffff, 1).fillCircle(-3.9, y - 0.6, 0.8).fillCircle(2.9, y - 0.6, 0.8);
      h.fillStyle(0xff6f8f, 0.55).fillCircle(-6.2, y + 3.4, 1.9).fillCircle(6.2, y + 3.4, 1.9);
      h.lineStyle(1.3, INK, 1).beginPath().arc(0, y + 2.6, 3.4, 0.25, Math.PI - 0.25, false).strokePath();
    } else {
      h.fillStyle(skin, 1);
      h.fillCircle(0, 0, 8);
    }
    this.bake();
  }

  private drawHands(swing: number): void {
    const skin = BODIES[this.look.body].skin;
    if (this.animated) {
      const key = handTexture(this.scene, skin);
      this.hands[0].setTexture(key).setPosition(-15, 2 - swing);
      this.hands[1].setTexture(key).setPosition(15, 2 + swing);
      return;
    }
    const g = this.bodyLayer;
    if (this.front) {
      // Trousers, shoes and hands. The outfit draws the sleeves over the top.
      g.clear();
      g.fillStyle(0x2b2d42, 1).fillRect(-9, -21, 8, 19).fillRect(1, -21, 8, 19);
      g.fillStyle(0x1a1a1a, 1).fillEllipse(-5, -1.5, 11, 5).fillEllipse(5, -1.5, 11, 5);
      g.fillStyle(skin, 1).fillCircle(-FRONT.handX, FRONT.handY, 3.6).fillCircle(FRONT.handX, FRONT.handY, 3.6);
      return;
    }
    g.clear();
    g.fillStyle(skin, 1);
    g.fillCircle(-15, 2 - swing, 5);
    g.fillCircle(15, 2 + swing, 5);
  }

  private redrawOutfit(): void {
    this.outfitLayer.clear();
    const style = OUTFITS[this.look.outfit];
    (this.front ? style.front : style.draw)(this.outfitLayer);
    this.bake();
  }

  private redrawSign(): void {
    this.signLayer.clear();
    const style = SIGNS[this.look.sign];
    (this.front ? style.front : style.draw)(this.signLayer);
    this.bake();
  }

  private redrawHair(): void {
    const style = HAIRSTYLES[this.look.hair];
    const color = HAIR_COLORS[this.look.hairColor];
    this.hairLayer.clear();
    this.hairBackLayer.clear();
    if (this.front) {
      style.back(this.hairBackLayer, color);
      style.front(this.hairLayer, color);
    } else {
      style.draw(this.hairLayer, color);
    }
    this.bake();
  }

  private redrawHat(): void {
    this.hatLayer.clear();
    const style = HATS[this.look.hat];
    (this.front ? style.front : style.draw)(this.hatLayer);
    this.bake();
  }

  /** Tints every image of an animated character (the night darkens Pip like the world). */
  setImageTint(color: number): this {
    this.tint = color;
    for (const o of this.list) if (o instanceof Phaser.GameObjects.Image) o.setTint(color);
    return this;
  }

  /** True while the painted Pip or a painted cast picture is shown instead of the drawn layers. */
  isPainted(): boolean {
    return this.painted;
  }

  /** Front view with `pip`: shows the painted layers when the whole look has painted art, else the drawn layers. */
  private updatePainted(): void {
    if (this.castPainted) {
      this.painted = true;
      for (const g of [this.signLayer, this.bodyLayer, this.outfitLayer, this.hairBackLayer, this.headLayer, this.hairLayer, this.hatLayer]) g.setVisible(false);
      return;
    }
    if (!this.pipImages.length) return;
    const layers = paintedPipLayers(this.look);
    const art = pipArt(this.look.gender);
    this.painted = layers !== null;
    this.pipImages.forEach((img, i) => {
      const layer = layers?.[i];
      img.setVisible(!!layer);
      if (layer) img.setTexture(pipKey(layer, this.look.gender)).setDisplaySize(art.width, art.height);
    });
    for (const g of [this.signLayer, this.bodyLayer, this.outfitLayer, this.hairBackLayer, this.headLayer, this.hairLayer, this.hatLayer]) g.setVisible(!this.painted);
  }

  /** For baked characters: point the image at the texture for the current look, rendering it once if new. */
  private bake(): void {
    this.updatePainted();
    if (!this.image) return;
    const { body, outfit, sign, hat, hair, hairColor } = this.look;
    const key = `character${this.animated ? '-animated' : ''}:${String(body)}:${String(outfit)}:${String(sign)}:${String(hat)}:${String(hair)}:${String(hairColor)}`;
    const textures = this.scene.textures;
    if (!textures.exists(key)) {
      const dt = textures.addDynamicTexture(key, BAKE_SIZE, BAKE_SIZE)!;
      // An animated character's hands are separate images, so its body layer stays out of the bake.
      const layers = this.animated
        ? [this.outfitLayer, this.signLayer, this.headLayer, this.hairLayer, this.hatLayer]
        : [this.bodyLayer, this.outfitLayer, this.signLayer, this.headLayer, this.hairLayer, this.hatLayer];
      const base = new Map(layers.map((g) => [g, g.scaleX] as const));
      for (const g of layers) g.setScale(base.get(g)! * BAKE_RES);
      dt.draw(layers, BAKE_SIZE / 2, BAKE_SIZE / 2).render();
      for (const g of layers) g.setScale(base.get(g)!);
    }
    this.image.setTexture(key);
  }
}

/** The player's marker ring (pink disc, white outline) as a cached texture. */
function ringTexture(scene: Phaser.Scene): string {
  const key = 'player-ring';
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({}, false);
  g.fillStyle(0xff3fa4, 0.3).fillCircle(0, 2, 21);
  g.lineStyle(2.5, 0xffffff, 0.9).strokeCircle(0, 2, 21);
  g.setScale(BAKE_RES);
  const dt = scene.textures.addDynamicTexture(key, BAKE_SIZE, BAKE_SIZE)!;
  dt.draw(g, BAKE_SIZE / 2, BAKE_SIZE / 2).render();
  g.destroy();
  return key;
}

/** One inked hand (a skin-coloured circle) as a cached texture per skin tone. */
function handTexture(scene: Phaser.Scene, skin: number): string {
  const key = `hand:${skin}`;
  if (scene.textures.exists(key)) return key;
  const g = inkify(scene.make.graphics({}, false), OUTLINE_TOP);
  g.fillStyle(skin, 1).fillCircle(0, 0, 5);
  g.setScale(BAKE_RES);
  const dt = scene.textures.addDynamicTexture(key, BAKE_SIZE / 2, BAKE_SIZE / 2)!;
  dt.draw(g, BAKE_SIZE / 4, BAKE_SIZE / 4).render();
  g.destroy();
  return key;
}

/** Pip's trumpet, top-down and pointing up (forward) from his mouth, inked like the characters, as a cached texture. */
function trumpetTexture(scene: Phaser.Scene): string {
  const key = 'trumpet-held';
  if (scene.textures.exists(key)) return key;
  const g = inkify(scene.make.graphics({}, false), OUTLINE_TOP);
  const brass = 0xf2b632;
  g.fillStyle(brass, 1).fillRect(-1.7, -34, 3.4, 23); // lead pipe from the mouthpiece forward
  g.fillStyle(0xd99a1e, 1).fillRect(1.7, -25, 4.8, 9); // valve casing on the right
  g.fillStyle(0xfff1b8, 1).fillCircle(4.1, -23, 1.1).fillCircle(4.1, -20.5, 1.1).fillCircle(4.1, -18, 1.1); // valve caps
  g.fillStyle(brass, 1).fillTriangle(-1.7, -33, 1.7, -33, 7, -42); // the bell flares out
  g.fillStyle(brass, 1).fillTriangle(-1.7, -33, -7, -42, 7, -42);
  g.fillStyle(0xffe08a, 1).fillEllipse(0, -42, 14, 3.6); // the bell's rim
  g.fillStyle(0x8a5a12, 1).fillCircle(0, -11, 1.7); // mouthpiece
  g.setScale(BAKE_RES);
  const dt = scene.textures.addDynamicTexture(key, BAKE_SIZE, BAKE_SIZE)!;
  dt.draw(g, BAKE_SIZE / 2, BAKE_SIZE / 2 + TRUMPET_SHIFT * BAKE_RES).render();
  g.destroy();
  return key;
}
