import Phaser from 'phaser';
import layout from '../data/cast-art.json';
import { ART_RES } from '../systems/renderScale';
import { wantsPaintedPip } from './paintedPip';

/**
 * The painted front-view cast on the dialogue stage: one complete figure per picture, made from art-source/cast/ by
 * `npm run art` (public/art/cast/, src/data/cast-art.json), at the painted Pip's scale. `?art=old` or a picture that
 * fails to load gives that speaker's drawn character.
 */
export type CastArt = keyof typeof layout.figures;

/** Which picture each speaker uses. The Stranger is Ma Ruby before she gives her name. */
const CAST_ART: Record<string, CastArt> = { ruby: 'ruby', stranger: 'ruby', jonas: 'jonas', teun: 'teun', gus: 'gus', hush: 'hush', mute: 'mute', ledger: 'ledger', quill: 'quill', drone: 'drone' };

const castKey = (art: CastArt): string => `cast-art-${art}`;
const castUrl = (art: CastArt): string => `${import.meta.env.BASE_URL}art/cast/${art}${ART_RES === 1 ? '' : `@${ART_RES}x`}.webp`;

/** The picture's crop, origin and reach in front-view units. */
export const castFigure = (art: CastArt) => layout.figures[art];

/** The picture a speaker uses, or undefined when the speaker is drawn. */
export function castArtOf(speaker: string): CastArt | undefined {
  return CAST_ART[speaker];
}

/** Queues the pictures of the given speakers that are not loaded yet (call from preload). Nothing with ?art=old. */
export function loadPaintedCast(scene: Phaser.Scene, speakers: string[]): void {
  if (!wantsPaintedPip()) return;
  for (const id of speakers) {
    const art = castArtOf(id);
    if (art && !scene.textures.exists(castKey(art))) scene.load.image(castKey(art), castUrl(art));
  }
}

/** The texture key of the speaker's picture when it is shown painted right now, else null (drawn). */
export function paintedCastKey(textures: Phaser.Textures.TextureManager, speaker: string): string | null {
  const art = castArtOf(speaker);
  if (!art || !wantsPaintedPip()) return null;
  return textures.exists(castKey(art)) ? castKey(art) : null;
}
