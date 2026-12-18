# Dialogue backdrops

Painted backdrops for the dialogue stage. Each file is WebP, 1080 by 960 (twice the 540 by 480 stage strip), about 180 to 265 KB.

In use:

- street.webp: stage `street`, chapter 1 (an old street at dusk)
- harbor.webp: stage `harbor`, chapter 2 (a quay with boats)
- cellar.webp: stage `cellar`, chapters 2 and 3 (the underground venue)
- night-street.webp: stage `night`, chapter 3 (a rainy night street with a tram)
- velvet-heights.webp: stage `velvet`, chapter 7 (Sterling and Partners' glass towers)
- rooftop-dusk.webp: stage `rooftop-dusk`, the prologue's roof above the fish market at dusk (painted, 1056 by 938, art-source/prologue/, committed unchanged and copied here). Its aspect ratio is 1.1258 against the stage strip's 1.125, so it fills the 540 by 480 strip with no crop and a stretch of 0.07 percent (under half a pixel), which is why it is not resampled to 1080 by 960. The brick housing with the double door sits on the right: door leaves at x 704 to 837 and 840 to 971, y 364 to 710 in the image (x 360 to 428 and 430 to 497 in stage units, y 186 to 363), the floor in front of it from y 366 down. The two painted posters (`public/prologue/`) are hung on the leaves in code (`src/ui/posters.ts`, `LEAF`), so a new painting needs those numbers measured again.
- city-hall.webp: stage `cityhall`, chapter 8's outro and endings (the square in front of city hall). Level 8 also lays part of it (x 300 to 1080, y 330 to 648) over city hall's facade at the top of the level (`CITY_HALL_CROP` in `src/scenes/GameScene.ts`), so changing the painting moves what shows there.

Vite serves `public/` as is, so `cellar.webp` is reachable at `/Mobile-game/backdrops/cellar.webp`. The mapping from stage to file is `BACKDROP_FILES` in `src/story/backdrops.ts`. A stage whose file is missing or fails to load falls back to the backdrop drawn in code (`drawStage` in `src/scenes/DialogueScene.ts`). To replace one, convert to WebP at 1080 by 960, keep it under 300 KB, and keep the same file name.
