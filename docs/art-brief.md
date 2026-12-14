# Art brief: painted top-down night streets

This brief is for generating the environment art with an AI image tool. The game keeps drawing its collision geometry in code exactly as now (buildings, cars, water and moving barricades are rectangles in the level data). The painted files only replace how those rectangles and the ground between them look. Characters, officers, cones, coins and the HUD stay drawn in code and are not part of this brief.

Status: the first two batches are in use in chapter 3 (Night Street) only: road, sidewalk, roof tile, curb, AC unit, vent, and one car and the squad van (see "Delivered so far" below). The lighting step is done there too: every code-drawn light over the painted ground is a gradient, colour zones get a warm grade on the painted ground, and cars and the van have an outline and a rim light (see "Painted lighting" in `CLAUDE.md`). Since 2026-12-13 the same files also give chapter 1 (Main Street) a day look: the ground is laid from explicit ground rects in the level data, the lights are reduced to the golden wash, and each roof is tinted by its building's colour (see "Day levels" below and "Painted day look" in `CLAUDE.md`). A third batch (2026-12-13) added a day roof, plaza, water, a coping strip and a market stall; chapter 1 uses the day roof, chapters 6 (Roadblocks) and 7 (Felton Heights) the day roof, the plaza and the coping, chapter 2 (Harbor Pier) the water and the stall, and chapter 4 (Harbor Back Streets) is the second night level: level 3's files with the plaza and the water at night values (see "Day roof and car colours", "Painted day look, level 6", "Painted day look, level 2" and "Painted night look, level 4" in `CLAUDE.md`). The rest of the list is still a plan. The plan, the measurements and the reasons are in the "Painted art plan" and "Painted art pipeline" sections of `CLAUDE.md`.

## Delivered so far (prompt to file)

Generated images arrive as sources in `art-source/` at the repository root (kept in git, outside `public/`, so they never reach the build). `npm run art` (`tools/process-art.mjs`) turns them into the files the game loads, in `public/art/`. It only reads the sources, and two runs give byte-identical files.

| Brief prompt | Source in `art-source/` | File in `public/art/` | What the pipeline does |
|---|---|---|---|
| 1, road | `road.jpg`, 1024 x 1024 | `tiles/road.webp`, 512 x 512 | offset-and-blend to make it seamless, area resize, lossy WebP q90 |
| 2, sidewalk | `sidewalk.jpg`, 1024 x 1024 | `tiles/sidewalk.webp`, 256 x 256 | the same; the shift is exactly half the size, a multiple of the slab, so joints stay on joints |
| 4, roof-tar | `roof.jpg`, 1024 x 1024 | `tiles/roof-tar.webp`, 512 x 512 | the same as the road |
| 7, curb | `curb.jpg`, 1024 x 1024 (asphalt round a stone band) | `edges/curb.webp`, 105 x 16 | finds the stone band's rows and the dark gutter under it, crops between the two joints (x 185 to 846) so it repeats joint to joint, scales to 16 high with the width that keeps the aspect (not 256) |
| 10, ac-unit | `ac-unit.jpg`, 1024 x 1024 on #FF00FF | `props/ac-unit.webp`, 64 x 64 | removes the magenta with a soft edge, takes the magenta out of the fringe, trims, pads to a square, lossless WebP with alpha |
| 11, vent | `vent.jpg`, 1024 x 1024 on #FF00FF | `props/vent.webp`, 64 x 64 | the same (64, not the 32 listed; the game draws it at 18 units) |
| 17 to 19, car (one file instead of three) | `car.jpg`, 1024 x 1024 on #FF00FF, neutral gray on purpose | `props/car.webp`, 72 x 133 | the same magenta key and despill; the body box is the rows and columns at least a quarter as full as the fullest (body 420 x 847 at 302,89 in the source, the side mirrors outside it); scaled so the body is at least the largest car rectangle in any level (60 x 110) on both sides, aspect kept: body 60 x 121, plus 6 transparent pixels all round for the mirrors; the game tints each car from a muted palette |
| 20, squad-van | `van.jpg`, 1024 x 1024 on #FF00FF (no stripe, no dish; blue and violet light bar, roof hatch, antenna) | `props/van.webp`, 56 x 119 | the same as the car; body 352 x 856 at 336,96 (the rear step included), scaled to the largest van rectangle (44 x 100): body 44 x 107, plus 6 pixels round |
| not in the list, planted poster | `poster.jpg`, 1024 x 1024 on #00FF00 (pink sheet, yellow trumpet, two white bars, torn corners) | `props/poster.webp`, 32 x 44 | its own green key, not the magenta one (the pink would turn half clear): alpha from the green excess g - max(r, b), opaque at 20 and below, clear at 100 and above, which also takes out the thin darker green drop-shadow band along the bottom and right edges; green despilled down to the larger of red and blue; trimmed to the sheet (388 x 516 at 318,254) and scaled onto 32 x 44, twice the planted poster's 16 x 22 (the sheet's aspect 0.752 against 0.727, so 3 percent narrower); no pink pixel loses alpha (0 of 151206), the largest green excess left in the file is 2.6 |
| not in the list, day roof | `roof-day.jpg`, 1024 x 1024 (light gray slab membrane, slab rows every 128 pixels, a few lighter patches) | `tiles/roof-day.webp`, 512 x 512 | offset-and-blend shifted by exactly half (slab rows stay on rows), area resize, lossy WebP q90; luminance 65.7; used in level 1, multiplied by the building's colour |
| 3, plaza | `plaza.jpg`, 1024 x 1024 (a 4 x 4 grid of square slabs, not the small setts the prompt asked for) | `tiles/plaza.webp`, 512 x 512 | the same, shifted by exactly half, a multiple of the 256-pixel slab, so joints meet across the wrap; luminance 35.3 (target 22 to 30); used in level 6's five open squares, lifted 34 so its gray sits between the drawn sidewalk and the drawn look of the same square (see Day levels); at night in level 4's two squares, lifted 46 |
| 6, water | `water.jpg`, 1024 x 1024 | `tiles/water.webp`, 512 x 512 | the same with half plus 8 and a blend over a quarter of the size (an eighth left a flat stripe along the wrap); luminance 16.7; used in level 2's harbor (water ground rects in the baked ground, gain 2.2, lift 12, shifted cooler) and at night in level 4's (gain 1.6, lift 10, shifted cooler) |
| 8 (as coping), parapet top | `coping.jpg`, 1024 x 1024 (a band of four slabs on white, rows 447 to 576, joints at 255, 511, 767) | `edges/coping.webp`, 16 x 4 | finds the band and the joints, crops two slabs joint to joint, scales to 4 high for the 4-unit parapet line; used in level 6 as the parapet of its thin divider walls (short side 60 or less) instead of the dark membrane edge |
| not in the list, market stall | `stall.jpg`, 1024 x 1024 on #FF00FF (a pale canopy from above) | `props/stall.webp`, 84 x 58 | the props' magenta key and despill, trimmed to the canopy, scaled so it covers the largest stall and kiosk rectangle in levels 2 and 8 on both sides (80 long from level 2's 80 by 40 fish stalls, 50 short from level 8's 50 by 50 kiosks), plus 2 pixels round; used in level 2 for its six stalls and crates (the 60 by 60 in the square is the fountain, drawn with the water tile and the coping), stretched onto each rectangle and multiplied by its colour |

The seams: each source tile showed a step across its wrap edge about 1.4 to 1.9 times the step between neighbouring pixels. The pipeline mixes the tile with a copy shifted by half its size (plus 8 pixels for road and roof, so the new wrap edge falls inside a JPEG block), the copy showing near the edges and the original in the middle. It prints a check on a 2x2 tiling of the saved file: the step across the wrap lines against the step across WebP's other 16-pixel block lines: road 4.28 against 4.03, roof 5.89 against 5.74, sidewalk 4.41 against 3.70 (its wrap line lies on a slab joint). Mean luminance: road 20.2, sidewalk 23.4, roof 37.1, inside the targets of style rule 6. Third batch, same check: roof-day 9.68 against 8.13 (its horizontal wrap lies on a slab row), plaza 5.35 against 4.95, water 1.17 against 0.68 (a step of about one level in a very flat tile).

To add a file: put the source in `art-source/`, add a step to `tools/process-art.mjs`, run `npm run art`, and commit both the source and the output.

## How the art is used

The level is a top-down map 540 units wide and 2400 to 5120 units tall. The game renders at 540 by 960 pixels and scales that canvas up to the phone screen, so one level unit is one pixel of the game's own image. Art painted at 1 pixel per unit is therefore as sharp as anything else on screen. Bigger files cost memory and download and show no extra detail.

The game builds each level from small pieces at load time: tileable surfaces fill the ground and the rooftops, edge strips run along every building and curb, props are placed on rooftops along each building's footprint, and lights (lamp rings, reflections, neon glow, rain, cone falloff) are drawn in code on top, at the positions the level data gives. That is why no file below may contain baked lamp pools, light rings, reflections of specific lamps, or lane markings: those must line up with the game's data, so code draws them.

One set of textures serves every zone. The game turns controlled ground cold and gray with a colour grade in code, and lets colour (with a warm orange wash) through in the zones that music has won. Do not paint a gray and a coloured version of anything.

## Style rules (every asset)

1. Strict top-down orthographic view, camera pointing straight down. No perspective, no visible building sides, no horizon, no tilt.
2. Night city, cool blue noir palette: deep blue-gray asphalt, slate and charcoal rooftops, steel-blue metal. The only warm colours allowed in a file are small sodium-yellow edge lights and rust or brick accents under 10 percent of the area. The single warm orange zone is made in code.
3. Ambient light only, soft and even, as on an overcast night. No cast shadows longer than about 4 pixels, no light source inside a tile, no glow pools. Code adds every light.
4. Painted, slightly graphic look that matches cartoon characters with thick dark outlines: clean shapes, gentle texture, no photo noise, no text, no logos, no people, no vehicles unless the asset is a vehicle.
5. Walkable surfaces are quiet: low contrast, small-scale grain, no strong shapes that read as obstacles, no lines that read as walls. Obstacles (rooftops, cars) are visibly different in value from the ground and carry a dark outline or parapet edge.
6. Value targets in the colour version, measured as average luminance from 0 (black) to 100 (white): road 14 to 22, sidewalk and plaza 22 to 30, rooftops 30 to 42 with a dark parapet line of 8 or less, water 10 to 18. Ground texture variation (standard deviation of luminance) at most 6. Rooftops may vary up to 12.
7. Wet look: asphalt and pavers have a faint sheen and a few dark damp patches, but no reflections of specific lights (code draws those).
8. Tileable files must repeat seamlessly in both directions (or along the stated axis) with no visible seam or repeating landmark. Avoid a single eye-catching detail that would show up as a pattern every 512 pixels.
9. Transparent files have clean alpha edges, no halo, no drop shadow baked in (code adds a short soft shadow).
10. Scale: 1 pixel is one level unit. A character is about 32 pixels across, a car about 70 by 36, a street 70 to 160 wide. Paint details at that scale: an air conditioner about 24 by 18, a vent about 12 across.

## Assets

Sizes are in pixels. Tileable means the file repeats; "x only" means it repeats left to right and is stretched or cut in the other direction. All tile sizes are powers of two, so the renderer can repeat them.

### Surfaces

1. `tiles/road.webp`. 512 x 512. Tileable both ways. Opaque. Wet dark asphalt seen from straight above: fine grain, a few hairline cracks, faint tar patches, damp darker blotches. No lane lines, no manholes, no lights.
   Prompt: "Seamless tileable texture, straight top-down view of wet dark blue-gray asphalt at night, fine grain, subtle hairline cracks, faint tar patches, soft damp sheen, even ambient light, no markings, no light sources, painted game texture, low contrast."

2. `tiles/sidewalk.webp`. 256 x 256. Tileable both ways. Opaque. Square concrete slabs about 32 px, thin dark joints, slight wear, wet sheen.
   Prompt: "Seamless tileable texture, top-down view of wet concrete sidewalk slabs, 8 by 8 grid of square slabs with thin dark joints, cool blue-gray, slight wear, soft even night light, low contrast, painted game texture, no objects."

3. `tiles/plaza.webp`. 512 x 512. Tileable both ways. Opaque. Small stone pavers (about 16 px) in a staggered bond for open squares, a shade lighter than the road.
   Prompt: "Seamless tileable texture, top-down view of a city square paved with small gray granite setts in a staggered pattern, wet at night, cool blue tone, low contrast, even ambient light, painted game texture."

4. `tiles/roof-tar.webp`. 512 x 512. Tileable both ways. Opaque. Flat tar-and-gravel roof membrane with seams and patches.
   Prompt: "Seamless tileable texture, straight top-down view of a flat city rooftop, dark tar and gravel membrane with seam lines and repair patches, slate blue-gray, night, even soft light, painted game texture, no objects."

5. `tiles/roof-metal.webp`. 512 x 512. Tileable both ways. Opaque. Standing-seam metal or concrete roof deck, for variety between neighbouring buildings.
   Prompt: "Seamless tileable texture, top-down view of a flat concrete roof deck with faint panel joints and stains, cool steel blue-gray, night, soft even light, painted game texture, no objects."

6. `tiles/water.webp`. 512 x 512. Tileable both ways. Opaque. Dark harbor water with small calm ripples (levels 2, 4 and 8).
   Prompt: "Seamless tileable texture, top-down view of calm dark harbor water at night, small ripples, deep navy blue, subtle highlights, painted game texture, no boats, no reflections of lights."

### Edges

7. `edges/curb.webp`. 256 x 16. Tileable x only. Opaque. A granite curb seen from above: a light stone band with a dark gutter line on one long side (the bottom edge of the file is the road side).
   Prompt: "Seamless horizontal strip, top-down view of a granite street curb, light gray stone band with a thin dark gutter along the bottom edge, wet, night, painted game texture, 256 by 16."

8. `edges/parapet.webp`. 256 x 16. Tileable x only. Transparent outside the wall. The low wall round a roof edge seen from above: a dark coping line with a slightly lighter top (the bottom edge of the file faces the street).
   Prompt: "Seamless horizontal strip, top-down view of a rooftop parapet edge, dark charcoal coping stone with a slim lighter top line, transparent background, painted game texture."

9. `props/edge-light.webp`. 32 x 32. Not tileable. Transparent. A small round yellow wall light seen from above, a bright core in a dark metal ring (code adds the glow and repeats it along building edges).
   Prompt: "Top-down view of a tiny round outdoor wall light, warm sodium-yellow lens in a dark metal ring, centered, transparent background, game sprite, no glow."

### Rooftop props (placed on roofs by data)

10. `props/ac-unit.webp`. 64 x 64. Transparent. A rooftop air conditioner box with a round fan grille, about 24 x 18 in the middle of the file.
    Prompt: "Top-down view of a small rooftop air conditioning unit, gray metal box with a round fan grille, seen straight from above, transparent background, painted game sprite, cool night light."

11. `props/vent.webp`. 32 x 32. Transparent. A round turbine vent, about 12 across.
    Prompt: "Top-down view of a small round rooftop turbine vent, metal, seen straight from above, transparent background, painted game sprite."

12. `props/pipes.webp`. 256 x 32. Transparent. A short run of two parallel pipes with brackets, about 8 wide, ends capped.
    Prompt: "Top-down view of two parallel rooftop pipes with small brackets, straight horizontal run, gray-blue metal, transparent background, painted game sprite."

13. `props/water-tower.webp`. 128 x 128. Transparent. A round wooden water tank with a conical roof, seen from straight above, about 60 across.
    Prompt: "Straight top-down view of a rooftop wooden water tower, circular tank with a conical metal roof and hatch, dark wood and steel, transparent background, painted game sprite, no shadow."

14. `props/skylight.webp`. 64 x 64. Transparent. A glass skylight, about 30 x 20, dark glass with a frame.
    Prompt: "Top-down view of a small rooftop skylight, dark glass panes in a metal frame, transparent background, painted game sprite."

15. `props/roof-hatch.webp`. 32 x 32. Transparent. A square access hatch, about 16 across.
    Prompt: "Top-down view of a small square rooftop access hatch, metal lid with hinges, transparent background, painted game sprite."

16. `props/roof-clutter.webp`. 128 x 64. Transparent. A cluster of small boxes, a satellite dish and cable, to break up large roofs.
    Prompt: "Top-down view of a small cluster of rooftop clutter, junction boxes, a satellite dish and cables, transparent background, painted game sprite, cool night tones."

### Street objects (on the collision rectangles the data already has)

Delivered: 17 to 19 as one neutral gray car (`props/car.webp`, tinted per car in the game) and 20 as `props/van.webp`, without the blue stripe and the dish (see "Delivered so far").

17. `props/car-a.webp`. 64 x 128. Transparent. A compact car from above, nose up, filling about 36 x 70 of the file, dark muted blue paint, glass in dark blue.
    Prompt: "Straight top-down view of a parked compact car, nose pointing up, muted dark blue paint, dark windows, wet roof sheen, transparent background, painted game sprite, no shadow."

18. `props/car-b.webp`. 64 x 128. Transparent. Same, muted maroon.
    Prompt: as 17, "muted maroon paint".

19. `props/car-c.webp`. 64 x 128. Transparent. Same, pale gray station wagon.
    Prompt: as 17, "pale gray station wagon".

20. `props/squad-van.webp`. 64 x 128. Transparent. The Civic Calm Unit van from above, nose up: white body, a blue stripe along the roof, a roof light bar and a small round sensor dish.
    Prompt: "Straight top-down view of a white police-style van, nose up, blue stripe along the roof, roof light bar, small round dish on the roof, no text, transparent background, painted game sprite."

21. `props/lamp-head.webp`. 32 x 32. Transparent. A street lamp head seen from above, a dark round housing with a pale lens (code places one at each lamp in the data and draws its light rings).
    Prompt: "Top-down view of a street lamp head, round dark metal housing with a pale yellow lens, centered, transparent background, game sprite, no glow."

### Ground decals (break up tile repetition, placed by code on walkable ground)

22. `decals/manhole.webp`. 64 x 64. Transparent. A round cast-iron manhole cover, about 26 across.
    Prompt: "Top-down view of a round cast-iron manhole cover, wet, dark, transparent background, painted game sprite."

23. `decals/puddle.webp`. 128 x 64. Transparent, soft edge. A shallow dark puddle, flat, no reflections of lights.
    Prompt: "Top-down view of a shallow irregular rain puddle on asphalt, dark, flat, soft edges, transparent background, no reflections, painted game decal."

24. `decals/drain.webp`. 32 x 32. Transparent. A small rectangular gutter drain grate.
    Prompt: "Top-down view of a small rectangular street drain grate, dark metal bars, transparent background, painted game sprite."

25. `decals/cracks.webp`. 128 x 128. Transparent. A few fine asphalt cracks and a tar seam, very low contrast.
    Prompt: "Top-down view of a few thin asphalt cracks and a tar seam, very subtle, transparent background, painted game decal."

### Not generated (made in code)

Light rings under lamps, cone falloff, neon glow, wet reflections, rain, lane markings, the finish line and the warm zone wash. Their exact positions and radii are gameplay (a lamp ring shows where an officer sees Pip at full range), so they must come from the level data, and code draws them as gradients. City hall's facade already exists (`public/backdrops/city-hall.webp`).

## Day levels (findings from chapter 1)

Five of the eight levels (1, 2, 6, 7 and 8) play by day. Chapter 1 now uses the night files above by day, with no new art; this is what that showed.

- Where the ground goes: each level lists its surfaces as rects (`ground`: `street`, `sidewalk`, `plaza`), so curbs run only along real street edges and a plaza can replace sidewalk and curb inside an open square. `tiles/plaza.webp` (asset 3) has a slot now: until it exists a plaza rect shows the sidewalk tile with no curb.
- Road and sidewalk work by day as they are. Their blue cast does not show: in the coloured start zone they read near neutral and a little warmer than the drawn flat colours (Lab chroma 9.4 and 8.0 against 6.7 and 6.4).
- The roof tile did not (fixed by `tiles/roof-day.webp`, see below). It is a dark night tar (channel means 83, 96, 110 of 255); the day roofs are the bright building palette (gray about 50 to 64 in the gray street). To reach them the game lifts the tile by 143 of 255, at which about 29 percent of its pixels clip in one channel and its texture spread drops from 7.3 to 6.2, and multiplies it by 0.9 of the building's colour, which keeps about 87 percent of the drawn roofs' chroma in colour zones. A day roof tile would fix both: same size and rules as asset 4, but light and neutral, so the building colour can be multiplied in at full strength with no lift. Proposed prompt (not generated): "Seamless tileable texture, straight top-down view of a flat city rooftop, light gray roofing membrane with fine gravel, faint seam lines and a few repair patches, neutral color with no blue or warm cast, soft even daylight, no shadows, low contrast, painted game texture, no objects." Value target: mean luminance 70 to 80, standard deviation at most 8, channel means within 4 of each other.
- Cars: the car file is neutral gray on purpose and the game tints it from a muted palette, which suits the night. By day the drawn cars are bright (red, blue, white, green, yellow) and the painted ones kept a quarter or less of their chroma in colour zones. Fixed in code with no new art: `ART.carTints` gives level 1 the drawn colours (scaled to a brightest channel of 255) by obstacle index, and a gain of 1.7 on the car file; in colour the cars now carry 49.9 of Lab chroma against the drawn cars' 46.3.
- The day roof (delivered 2026-12-13, `roof-day.jpg`): light neutral slabs, channel means 166, 167, 168. Level 1 lifts it by 75 (not 143) with the 0.9 tint: 8.9 percent of its pixels clip in a channel (35 percent for the tar at 143), spread 9.2 to 8.0, and the roofs inside the parapet match the drawn gray within 0.4 on the mean. Tint 1.0 still needs the tile near white on average, so it stays 0.9.
- Lights by day are code only: the golden wash over coloured zones. No lamp pools, neon, windows, reflections or rain.
- Plazas (level 6, 2026-12-13): the five open squares (finish, yard with the divider wall, plaza 2, plaza 1, start yard: 1240 of the level's 2880 units of height) are `plaza` rects in the plaza tile, anchored to the world so its 128-unit slab joints run on from square to square. The corridors between them are `street`, and the building footprints along the corridors `sidewalk` (never seen). A curb runs only where a street continues next to the edge: across each corridor's mouth on the plaza side, gutter toward the street. The delivered plaza is large slabs, not the small setts asked for; at 128 units a slab it reads as a modern square and keeps the walkable ground quiet (rule 5). Its luminance (35.3) is above the 22 to 30 target, which does not matter by day: the game sets its gray with a lift of 34, so it reads 47.2 in the gray street, between the drawn sidewalk (58.0) and the drawn look over the same square (35.7, sidewalk bands and road).
- Thin walls: a 40 or 60 unit wide wall has no room for the 4-unit dark membrane edge and a roof inside it, so level 6's divider walls take the coping band all round, and a roof under 50 units wide takes only vents (the startup check). The walls' edges read stronger than the drawn walls' (top edge step 23.5 against 7.2).
- Light painted ground costs the faint white hiding disc and the yellow bar guide some contrast (on a plaza, disc 3.7 against 6.2 drawn on the road there). Level 6 adds a light ring inside the disc's edge and a stronger guide (`ART.legibility`); no new art needed.
- Level 7 (Felton Heights, 2026-12-14) uses the same files as level 6 with no new art: plazas over the exit and top plaza, the mid plaza and the lobby with the start yard, streets in the two avenues, the day roof on its 14 towers and the coping on its one thin wall (60 wide). Its towers come in four grays, so the roof tint is 0.95 (not 0.9) with a lift of 82: the four grays stay apart and each roof sits within 1.5 of its drawn gray (45.2 to 67.3 drawn, 46.4 to 66.8 painted). The price is clipping: 23.7 percent of the day roof's pixels clip in a channel at lift 82 (8.1 percent at 75) and its spread drops from 9.2 to 6.8. A day roof file about 10 levels lighter (mean about 176) would remove the lift. The light plaza also costs the thin cyan camera cone contrast; level 7 strengthens the cone in code (`cameraConeAlpha`).
- What a level downloads: only the files it draws (`paintedFiles` in `src/systems/painted.ts`): the tile of each ground kind it has, the curb where a sidewalk or plaza meets a street, its roof tile, the coping where it has a thin wall, the roof props it places, the car and van files where it has them, and the poster where it has poster spots. Level 2 also loads `tiles/water.webp`, `props/stall.webp` and, for the fountain's rim, `edges/coping.webp`. At 1x: level 1 seven files (136.8 KB), level 3 nine (133.7 KB), levels 6 and 7 nine (185.4 KB), against all twelve (250.9 KB) before; at 2x 522.0, 464.1 and 668.4 KB against 871.1 KB.

## Layout guides

`docs/layout-guides/` holds a top-down guide per level, rendered from the level JSON by `node tools/export-layout-guide.mjs src/levels/level-NN.json` (levels 2, 6 and 8 so far). Each level has one full image at 1 px per unit with a legend, and one image per screen (540 by 960 units) at 2 px per unit. They show walls and rooftops (hatched), cars, water, curb bands, streets and open squares, lamps with their rings, cameras with their sweep, barricade gaps, checkpoints, colour zones, the start and the finish, on a 20-unit grid.

The tiled plan above does not need the guides to paint anything: tiles and props are placed by code. Use them to judge scale (a street is 70 to 160 units wide, a roof is often only 40 units wide) and to pick which props fit where. If a whole painted backdrop per level is ever tried instead (not recommended, see `CLAUDE.md`), feed the screen-sized guide images one at a time and ask the tool to keep every wall edge exactly where the guide has it.

## Delivery

1. Folder: `public/art/`, with the subfolders `tiles/`, `edges/`, `props/` and `decals/` as named above.
2. Format: WebP. Opaque tiles lossy at quality 88 to 92. Files with transparency lossless WebP (or lossy with alpha at quality 90 if a file goes over 150 KB). PNG is accepted too; it is converted to WebP before use.
3. Size: exactly the pixel size listed. Do not upscale small props to make them sharper: the game shows them at 1 pixel per unit.
4. Names: exactly as listed, lower case, hyphens, no spaces. A second variant of the same asset gets `-2`, `-3` (for example `props/ac-unit-2.webp`).
5. Budget: each tile under 200 KB, each prop under 40 KB, the whole folder under 2 MB.
6. Keep the prompt you used next to each delivered file in a plain list (file name and prompt), so a later batch can match it.

## Consistency checklist (check every file before delivery)

1. Straight top-down, no perspective, no visible walls on the side.
2. Cool blue palette, warm colours only in small lights and minor accents.
3. No light source, glow, pool or specific reflection painted in.
4. No text, logos, people or animals.
5. Tile repeats without a seam when placed 2 by 2 (test it), and no landmark repeats visibly in a 3 by 3 block.
6. Value inside the targets of style rule 6: ground darker than roofs, ground quiet (no shapes that look like walls).
7. Scale matches style rule 10 (a car prop about 36 by 70 inside its file, an air conditioner about 24 by 18).
8. Transparent files: clean alpha edge, no baked shadow, subject centred.
9. Same brush and texture style across files: put any two side by side and they look like one game.
10. Converted to grayscale, the file still reads: obstacles and ground stay apart in value (the game grays most of each level).
