import Phaser from 'phaser';
import maleLayout from '../data/pip-art.json';
import femaleLayout from '../data/pip-f-art.json';
import { ART_RES } from '../systems/renderScale';
import { getGender } from '../systems/save';
import { BODIES, DEFAULTS, artFor, availableFor, type BodyId, type ItemCategory } from '../data/items';
import { FRONT_REACH, PIP_HAIRSTYLE, type PlayerLook } from './cosmetics';

/**
 * The painted front-view Pip (dialogue stage and locker): layers cut from art-source/pip/ (him) and art-source/pip-f/
 * (her) by `npm run art` (public/art/pip/ and public/art/pip-f/, see tools/process-art.mjs), stacked base, outfit,
 * hair, hat on one shared crop per body. The layers, folders and layout files of each body come from src/data/shop.json.
 * Used only when every part of the look has painted art (`paintedPipLayers`); any other look draws the whole character
 * in code. `?art=old` or a layer that fails to load also gives the drawn character.
 *
 * The female Pip is behind the URL flag `?pipgender=1` (the locker's He / She switch); a saved gender of female also
 * works without the flag.
 */
export type PipLayer = string;

/** The layers of a body (src/data/shop.json). */
export const pipLayers = (gender: BodyId): readonly string[] => BODIES[gender].layers;

/** The crop and anchor of a body's layers (src/data/pip-art.json and pip-f-art.json, written by npm run art), in front-view units. */
export const pipArt = (gender: BodyId): typeof maleLayout => (gender === 'female' ? femaleLayout : maleLayout);

/** The texture key of a layer. His keep the names they always had. */
export const pipKey = (layer: PipLayer, gender: BodyId = 'male'): string => (gender === 'female' ? `pip-f-art-${layer}` : `pip-art-${layer}`);
const pipUrl = (layer: PipLayer, gender: BodyId): string =>
  `${import.meta.env.BASE_URL}${BODIES[gender].out.replace(/^public\//, '')}/${layer}${ART_RES === 1 ? '' : `@${ART_RES}x`}.webp`;

/** True with `?pipgender=1` in the URL: the locker shows the He / She switch and loads her layers. */
export function wantsPipGender(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('pipgender') === '1';
  } catch {
    return false;
  }
}

/** False with `?art=old` in the URL: every character is drawn. */
export function wantsPaintedPip(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('art') !== 'old';
  } catch {
    return true;
  }
}

/**
 * Queues the layers that are not loaded yet (call from a scene's preload). Nothing with ?art=old. His layers always;
 * hers only with `?pipgender=1` or when the save's gender is female, so the default game downloads nothing new.
 */
export function loadPaintedPip(scene: Phaser.Scene, bothBodies = false): void {
  if (!wantsPaintedPip()) return;
  const genders: BodyId[] = bothBodies || wantsPipGender() || getGender() === 'female' ? ['male', 'female'] : ['male'];
  for (const gender of genders) {
    for (const layer of pipLayers(gender)) if (!scene.textures.exists(pipKey(layer, gender))) scene.load.image(pipKey(layer, gender), pipUrl(layer, gender));
  }
}

/** Every layer of the body loaded (a failed load leaves the key missing) and not switched off with ?art=old. */
export function paintedPipReady(textures: Phaser.Textures.TextureManager, gender: BodyId = 'male'): boolean {
  return wantsPaintedPip() && pipLayers(gender).every((layer) => textures.exists(pipKey(layer, gender)));
}

/**
 * The look as the front view shows it. The male Pip's look is shown as it is (a part with no painted art draws the
 * whole character in code). The female Pip has painted art only, so every slot whose item has no art for her shows the
 * slot's default instead (the item stays owned and equipped, and the top-down figure still wears it).
 */
export function frontLook(look: PlayerLook): PlayerLook {
  if (look.gender === 'male') return look;
  const out = { ...look };
  const slots: [ItemCategory, 'outfit' | 'hat' | 'sign' | 'hairColor'][] = [['hat', 'hat'], ['outfit', 'outfit'], ['sign', 'sign'], ['haircolor', 'hairColor']];
  for (const [category, key] of slots) if (!availableFor(out[key], look.gender)) out[key] = DEFAULTS[category].id;
  return out;
}

/**
 * The layers for a look, bottom first, or null when any part has no painted art: light skin, the body's hairstyle
 * (spiky for him, the bob for her), and an outfit, hat, sign and hair colour whose entry in src/data/shop.json has art
 * for the body (for him the vest, the jersey, tracksuit, poncho, cape, studded jacket or scarf, the beanie shown bare-headed, no hat (the
 * locker's hair preview), the hard hat, beret, crown or flower crown, no sign and brown hair; for her the vest and the five new
 * outfits, the bob, the beanie as bare-headed, the beret, crown and flower crown, and no sign). Under a hat with hidden hair the
 * hair is the cut that stays below its brim; under the crown and the flower crown it is the whole hair.
 */
export function paintedPipLayers(look: PlayerLook): PipLayer[] | null {
  const g = look.gender;
  const outfit = artFor(look.outfit, g);
  const hat = artFor(look.hat, g);
  const sign = artFor(look.sign, g);
  const hair = artFor(look.hairColor, g);
  if (look.body !== 'light' || look.hair !== PIP_HAIRSTYLE[g] || !outfit?.layer || !hat || !sign || !hair?.layer) return null;
  // A hat with hair "under" (crown, flower crown) is drawn over the whole hair; one with hidden hair keeps only the hair below its brim.
  const hairLayer = hat.layer && hat.hair !== 'under' ? hat.hairUnder : hair.layer;
  if (!hairLayer) return null;
  return ['base', outfit.layer, hairLayer, ...(hat.layer ? [hat.layer] : []), ...(sign.layer ? [sign.layer] : [])];
}

/** Whether this look is shown painted right now (eligible, art loaded, not ?art=old). */
export function showsPaintedPip(textures: Phaser.Textures.TextureManager, look: PlayerLook): boolean {
  return paintedPipLayers(look) !== null && paintedPipReady(textures, look.gender);
}

/**
 * How far a front-view character reaches left, right and up from its feet, in units (before the stage scale): the
 * painted Pip's measured reach (his or hers), or the widest part of a drawn look (FRONT_REACH).
 */
export function frontReach(textures: Phaser.Textures.TextureManager, rawLook: PlayerLook): { left: number; right: number; top: number } {
  const look = frontLook(rawLook);
  if (showsPaintedPip(textures, look)) return { ...pipArt(look.gender).reach };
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
