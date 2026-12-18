import type { StageName } from './story';

/**
 * Painted backdrops for the dialogue stage: public/backdrops/<file>.webp, 1080 by 960 (twice the 540 by 480
 * stage strip). A stage without an image, or whose image fails to load, is drawn in code instead.
 * city-hall is chapter 8's stage `cityhall`; level 8 also lays part of it over city hall's facade (GameScene).
 */
export const BACKDROP_FILES: Record<StageName, string> = {
  street: 'street',
  night: 'night-street',
  harbor: 'harbor',
  cellar: 'cellar',
  velvet: 'velvet-heights',
  cityhall: 'city-hall',
  // The prologue's rooftop at dusk. rooftop-dusk.webp is a copy of night-street.webp until a real painting replaces it (same name, no code change).
  'rooftop-dusk': 'rooftop-dusk',
};

export const backdropKey = (stage: StageName): string => `backdrop-${stage}`;
export const backdropUrl = (stage: StageName): string => `${import.meta.env.BASE_URL}backdrops/${BACKDROP_FILES[stage]}.webp`;

/** Starts fetching every backdrop in the background at launch, so a dialogue scene finds them in the browser cache. */
export function warmBackdrops(): void {
  for (const stage of Object.keys(BACKDROP_FILES) as StageName[]) {
    const img = new Image();
    img.src = backdropUrl(stage);
  }
}
