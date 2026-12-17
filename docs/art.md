# Art style guide

Tacet is a bold comic with two kinds of light: cold noir in the places Sterling and Partners controls, and warm golden-hour light in the places the music has won back. Characters are drawn in code (Phaser Graphics and shapes), except the painted front-view Pip on the dialogue stage and in the locker and the whole painted cast on the dialogue stage (Ma Ruby, Old Harmon, Tom, Gil, Sgt. Hush, Officer Baffle, Ms. Tally, Mayor Vane and Victor Sterling); the levels' painted ground, roofs and props and the painted dialogue backdrops are images too. The values below are the ones in the code.

## Two zones, two palettes

Gray zones (controlled ground):
- The world is gray with extra contrast (`NOIR_CONTRAST` 0.45) and leans cold blue: red times 0.86, green 0.97, blue 1.14, blue shadows lifted by 9 (`noirMatrix` in `src/systems/noir.ts`).
- Cold light on the wet street: reflections 0x8cc4ff.
- Lamps: warm pools (0xffe8a0) in the world, a cold halo and vertical streaks over them.
- Lit windows 0xffd88a, about two in three along each building edge. Windows and neon stay in colour: they are the only colour a gray street has, apart from Pip.
- Neon signs: magenta 0xff3fa4, cyan 0x29e0ff, amber 0xffb03a, violet 0x9a6bff. A white core, a coloured tube, three halos (7, 12 and 20 percent) and a spill on the road. Soft, never harsh.
- Night adds rain: pale streaks 0xbcd6ff at 40 percent, slanted, always light.

Coloured zones (won back):
- Full colour with a golden wash: 0xff9f2e added at 21 percent at the top of the zone fading to 10 percent at the bottom, like a low sun ahead.
- Warm reflections 0xffc86a.
- Music colours a zone from where Pip stands, outward over 1.4 s; the reflections follow once it settles.

Barricade lamps (chapter 6) count as lights: green, flashing amber and red, drawn above the gray with the neon. The bars themselves are gray in a gray zone; their yellow and dark stripes show colour only in a coloured zone, and the warning flash is red and white stripes plus the lamps.

Keep the two apart. Never use gray in a won zone or warm light in a controlled one, except for lit windows and neon, which are light sources.

## Outlines and shading

- Every character shape has a dark violet outline (0x1b1424, warmer than black): 1.25 units top-down, 1.5 in front view (about 4 pixels on the dialogue stage).
- Flat colours with one shade tone: a darker crescent at the lower right, 70 percent of the colour and a little cooler. No gradients, no highlights.
- Small details (stripes, studs, text lines, eyes) have no outline, so they stay crisp.
- The recipes in `cosmetics.ts` stay plain fills; `inkify` in `ink.ts` adds the outline and shade.

## Proportions

- Big heads: the head, hair and hat are drawn 1.25 times larger top-down and 1.3 times in front view. The chin stays put; the head grows up and out.
- Front view: feet at y 0, torso y -44 to -18, head radius 9 (11.7 after scaling) centred at about y -55. Short legs, wide shoulders, round hands.
- Top-down: head radius 8 (10 after scaling), shoulders 30 wide, hands at 15 to each side.
- Silhouettes must read from above at about 35 pixels: hats and hair break the circle (spikes, a mohawk, a bun, a ponytail), signs reach out ahead.
- Hair goes between the head and the hat. A hat hides the hair under it, so a beanie leaves only spikes and locks showing.
- Hairstyles: buzz, spiky, mohawk, bob, long, curly, ponytail, bun. Hair colours are bright: pink, teal, lime, violet, orange, blue, red, blonde, ginger, plus black, brown and white.

## Cast names and ids

The game was renamed (Tacet, the city Sordin); the internal ids stayed, so look ids and file names still carry the old names. The full table is in `docs/story.md`.

| Name in the game | Cast id | Look ids that keep the old name |
|---|---|---|
| Gil | `gus` | `gus-apron` |
| Officer Baffle | `mute` | `squad-uniform`, `squad-cap` (the Civic Calm Unit's uniform) |
| Mayor Vane | `quill` | `quill-suit` |
| Old Harmon | `jonas` | |
| Tom | `teun` | |
| Ms. Tally | `ledger` | `ledger-suit` |
| Victor Sterling | `drone` | `drone-coat` |
| Felton Heights (backdrop) | stage `velvet` | `velvet-heights.webp` |

## The crowd is cheerful

Protestors are a party, not a mob: bright hair, mixed outfits (tees, stripes, hoodies, coats in pink, yellow, lime, purple, coral, sky and the classics), half of them bare-headed, no two next to each other alike. Faces smile: wide eyes with a glint, rosy cheeks, a big smile. Nobody frowns, shouts or clenches; the police are the stiff ones (dark, plain, one big cap).

The player stays findable: a magenta vest, a white ring, and the hair colour he chose.

## Painted Pip (dialogue and locker)

- A painted, front-view Pip replaces the drawn one on the dialogue stage and in the locker when every part of his look has painted art: light skin, spiky brown hair, no sign, the magenta vest (worn over a dark hoodie) or the jersey, and the beanie or the hard hat. Any other look is the drawn Pip, whole; the two are never mixed.
- The painted Pip wears no beanie: the default hat shows as his bare, spiky head, and the locker calls it "No hat".
- His style is painterly and realistically proportioned (a head about a sixth of his height), where the drawn cast is a flat big-headed comic. He stands as tall as the drawn Pip (76 units from the hair to the soles against 80), so he reads slimmer beside them.
- Under the hard hat his hair shows only below the brim (sideburns and the fringe in its shadow), never above or beside it.
- Sources live in `art-source/pip/` on one shared 1024 by 1024 grid; `npm run art` cuts them into stacked layers (base, outfit, hair, hat). A new painted item is an edit of `pip-base` on that same grid; it needs a layer in `tools/process-art.mjs` and an entry in `paintedPipLayers` (`src/entities/paintedPip.ts`).
- Painted characters who are not speaking dim to 62 percent brightness (drawn ones to 42), so his dark cargo trousers still read against the night pavement (ch5-intro, Tom speaking: Pip's trousers mean luma 10.3 against 8.6 for the pavement beside him) while the speaker stays obvious (Pip's vest 41.7 speaking against 23.7 dimmed, plus the speaker's step forward and growth).

### Next set (built, not worn yet)

- Five outfits (tracksuit, poncho, hero cape, studded jacket, checkered scarf) for both bodies and four hats (beanie, beret, crown, flower crown) for both are painted and cut (`npm run art`), but the game does not read them: they sit under `"next"` in `src/data/shop.json`. The locker rule is unchanged until all the art is made.
- Hair has two modes under a hat. Hidden (beanie, beret): only the hair below the brim stays, in its own layer, cut at the hat's lowest opaque row per column. Under (crown, flower crown): the whole hair is drawn and the hat sits on top. The hats were painted on the male master and serve both bodies (cranium 103 and 102 px); the beret and the beanie cover the top of the ears a little (the beanie 22 opaque pixels of her ear piece box), the flower crown touches them.
- Heights (soles to the top, 11.75 px per unit): crown 77.0 units, beret 75.9, beanie 75.7, flower crown 74.1 at its flowers, bald head 74.5, spiky hair 76.2. Widest: the cape, 14.8 units each side of the middle (the vest 13.1). These layers share their own, wider crop (the `next` block of `src/data/pip-art.json` and `pip-f-art.json`), not the crop of the layers in use; wiring them means cutting everything on one crop and respacing ch5-outro and ch1-intro (`tools/stage-layout.mjs --write`).
- Skin shows at the neck, the chin and the hands in every outfit layer: the scarf mostly at the neck, the poncho and the cape also on the hands and forearms (about 3000 pixels). A later skin-tone recolour has to reach those and the base's skin; the counts are in CLAUDE.md.

## Painted cast (dialogue)

- The whole dialogue cast is painted, in Pip's painterly style: Ma Ruby (also the Stranger in chapter 1's outro), Old Harmon, Tom, Gil, Sgt. Hush, Officer Baffle, Ms. Tally, Mayor Vane and Victor Sterling. Each is one complete picture with no layers (`art-source/cast/cast-ruby.png`, `cast-jonas.png`, `cast-teun.png`, `cast-gus.png`, `cast-hush.png`, `cast-mute.png`, `cast-ledger.png`, `cast-quill.png`, `cast-drone.png`).
- Hush and Baffle are one unit, the Civic Calm Unit: the same gray uniform, cap, trousers and boots on purpose. Baffle carries a baton on his belt; it lies inside his width.
- They share Pip's scale (11.75 source pixels per unit), so their heights against him are as painted: Ruby 76.8 units to the top of her bun, Harmon 74.9 to his hat, Tom 77.1 to his curls, Gil 76.0 to his beanie, Hush and Baffle 76.8 to their caps, Tally 74.5, Vane 74.8, Sterling 78.6, Pip 76.8.
- A figure can be scaled against Pip's scale: `CAST_HEIGHT_SCALE` in `tools/process-art.mjs` (default 1) grows its files and its units by the factor. Victor Sterling is meant to be tall and lean and is painted shorter (74.9 units), so he takes 1.05 and stands 78.6, above Tom (77.1) and the officers (76.8). The scaled files still read 2.5 and 1.24 source pixels per file pixel at 1x and @2x.
- Mayor Vane stands on stage only in chapter 8's Big Noise and Standoff endings; everywhere else she is a loudspeaker voice off stage.
- Tom carries his snare drum on his right hip (the viewer's left); it is part of his picture and of his width on the stage (16.1 units to his left, 12.3 to his right). The drawn Tom has no drum, so nothing is drawn twice.
- `?art=old`, or a picture that fails to load, gives that character's drawn look. Replacing a picture and running `npm run art` again is all a new version needs; then run `node tools/stage-layout.mjs` to check the spacing.

## Dialogue stage size

Characters on the stage are drawn at 1.5 times the old size (scale 4.05 instead of 2.7) in every scene. ch1-intro and ch5-outro took 1.39 while the officers and Gil were drawn; painted, they would fit 1.73 and 1.67. `tools/stage-layout.mjs` spreads each scene's cast evenly at its size. With `?art=old` the drawn cast is wider, so the same positions give 1.13 to 1.5. The locker's preview is 3.55 (was 3.05), as large as the tallest sign allows under the header.

## Painted backdrops (dialogue)

- Side-on and painterly, a wide street or room seen from eye level with the floor in the lower third, so characters (feet on y 452 of a 480-pixel strip) stand on it.
- Won-back places in warm golden hour light: the harbor and the street at dusk, the cellar's amber lamps.
- Sterling's city in neon noir: rain, wet pavement, glass towers, neon in magenta and cyan.
- 1080 by 960 WebP under 300 KB (see `public/backdrops/README.md`).
- In a gray scene the filter is applied at 60 percent (`PAINTED_GRAY_STRENGTH` in `src/config.ts`), so the neon and golden light survive; the drawn fallback backdrops get the full filter.
- The foot of every backdrop is darkened by a gradient (50 percent at the bottom, from y 200) so characters stay readable against bright floors.
- Chapters 1 to 3 use street, harbor, cellar and night-street. velvet-heights (Felton Heights, chapter 7, Sterling's towers) and city-hall (chapter 8, the march's end) wait for their stages.

## Checklist for new art

1. Outline and one shade tone, flat colours, no gradients.
2. Reads at 35 pixels from above and in front view on the stage. A painted front-view item shares the `pip-base` grid and covers everything of the master under it.
3. Bright and friendly if it is a protestor; plain and stiff if it is police.
4. Gray zone: cold. Coloured zone: golden. Lights keep their colour in both.
