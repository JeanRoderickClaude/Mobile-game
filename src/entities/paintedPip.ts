import Phaser from 'phaser';
import layout from '../data/pip-art.json';
import { ART_RES } from '../systems/renderScale';
import { BODIES, artFor } from '../data/items';
import { FRONT_REACH, type PlayerLook } from './cosmetics';

/**
 * The painted front-view Pip (dialogue stage and locker): layers cut from art-source/pip/ by `npm run art`
 * (public/art/pip/, see tools/process-art.mjs), stacked base, outfit, hair, hat on one shared crop. Used only when
 * every part of the look has painted art (`paintedPipLayers`); any other look draws the whole character in code.
 * `?art=old` or a layer that fails to load also gives the drawn character.
 */
export const PIP_LAYERS: readonly string[] = BODIES.male.layers; // from src/data/shop.json
export type PipLayer = string;

export const pipKey = (layer: PipLayer): string => `pip-art-${layer}`;
const pipUrl = (layer: PipLayer): string => `${import.meta.env.BASE_URL}art/pip/${layer}${ART_RES === 1 ? '' : `@${ART_RES}x`}.webp`;

/** The crop and anchor of the layers (src/data/pip-art.json, written by npm run art), in front-view units. */
export const PIP_ART = layout;

/** False with `?art=old` in the URL: every character is drawn. */
export function wantsPaintedPip(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('art') !== 'old';
  } catch {
    return true;
  }
}

/** Queues the layers that are not loaded yet (call from a scene's preload). Nothing with ?art=old. */
export function loadPaintedPip(scene: Phaser.Scene): void {
  if (!wantsPaintedPip()) return;
  for (const layer of PIP_LAYERS) if (!scene.textures.exists(pipKey(layer))) scene.load.image(pipKey(layer), pipUrl(layer));
}

/** Every layer loaded (a failed load leaves the key missing) and not switched off with ?art=old. */
export function paintedPipReady(textures: Phaser.Textures.TextureManager): boolean {
  return wantsPaintedPip() && PIP_LAYERS.every((layer) => textures.exists(pipKey(layer)));
}

/**
 * The layers for a look, bottom first, or null when any part has no painted art: light skin, spiky hair, and an
 * outfit, hat, sign and hair colour whose entry in src/data/shop.json has art for the male body (today the magenta vest
 * or the jersey, the beanie shown bare-headed, no hat (the locker's hair preview) or the hard hat, no sign and brown
 * hair). Under a hat with a hair-under layer the hair is the cut that stays below its brim.
 */
export function paintedPipLayers(look: PlayerLook): PipLayer[] | null {
  const outfit = artFor(look.outfit, 'male');
  const hat = artFor(look.hat, 'male');
  const sign = artFor(look.sign, 'male');
  const hair = artFor(look.hairColor, 'male');
  if (look.body !== 'light' || look.hair !== 'spiky' || !outfit?.layer || !hat || !sign || !hair?.layer) return null;
  const hairLayer = hat.layer ? hat.hairUnder : hair.layer;
  if (!hairLayer) return null;
  return ['base', outfit.layer, hairLayer, ...(hat.layer ? [hat.layer] : []), ...(sign.layer ? [sign.layer] : [])];
}

/** Whether this look is shown painted right now (eligible, art loaded, not ?art=old). */
export function showsPaintedPip(textures: Phaser.Textures.TextureManager, look: PlayerLook): boolean {
  return paintedPipLayers(look) !== null && paintedPipReady(textures);
}

/**
 * How far a front-view character reaches left, right and up from its feet, in units (before the stage scale): the
 * painted Pip's measured reach, or the widest part of a drawn look (FRONT_REACH).
 */
export function frontReach(textures: Phaser.Textures.TextureManager, look: PlayerLook): { left: number; right: number; top: number } {
  if (showsPaintedPip(textures, look)) return { ...PIP_ART.reach };
  let [left, right, top] = FRONT_REACH.body;
  for (const part of [look.outfit, look.hat, look.sign, look.hair]) {
    const r = FRONT_REACH.parts[part];
    if (!r) continue;
    left = Math.max(left, r[0]);
    right = Math.max(right, r[1]);
    top = Math.max(top, r[2]);
  }
  return { left, right, top };
}
