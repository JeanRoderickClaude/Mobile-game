/**
 * `?fx=<list>`: a diagnostic switch that turns off named groups of the painted look at run time, so the cost of each
 * can be measured on a real phone by loading links (for example `?fx=-halo,-streaks`). Each name in the comma list
 * turns its group off; a leading minus is optional. Without the parameter every group is on and nothing changes.
 * Unknown names are reported once in the console and ignored. Visual only: no position, collision or timing reads it.
 */
export const FX_GROUPS = {
  ground: 'painted ground chunks (the drawn street instead, with its flat lamp pools)',
  pools: 'the painted lamp pools baked into the ground chunks',
  roofs: 'painted roofs and roof props (the drawn buildings instead, still in the atlas)',
  atlas: 'the whole obstacle atlas hidden (buildings, cars, lamp posts; collision unchanged)',
  vehicles: 'painted cars and van (the drawn cars instead, so no outline and no rim light)',
  outline: 'the dark outline baked round painted cars',
  rims: 'the rim lights on painted cars',
  halo: 'lamp halos above the layer',
  core: 'lamp cores above the layer',
  streaks: 'wet streaks: under lamps, window reflections and neon reflections',
  windows: 'window glows (the panes stay)',
  neon: 'neon halos and spill (the tubes stay)',
  rain: 'rain',
  wash: 'the golden wash over coloured zones',
  levels: 'the lift and warm passes on the painted files (raw files instead; they run once at load, never per frame)',
  legibility: 'the legibility extras (disc edge rings, the open bars guide alpha, the camera cone alpha)',
  cull: 'the off-screen culling of the painted lights (every light submitted every frame, as before)',
  grade: 'the noir grade pass itself (no gray, no night darkness); a reference, not part of the painted look',
} as const;

export type FxGroup = keyof typeof FX_GROUPS;

let off: Set<string> | null = null;

function parse(): Set<string> {
  const set = new Set<string>();
  try {
    const raw = new URLSearchParams(window.location.search).get('fx');
    if (!raw) return set;
    const bad: string[] = [];
    for (const part of raw.split(',')) {
      const name = part.trim().replace(/^-/, '');
      if (!name) continue;
      if (name in FX_GROUPS) set.add(name);
      else bad.push(name);
    }
    if (bad.length) console.warn(`?fx: unknown group ${bad.join(', ')}. Groups: ${Object.keys(FX_GROUPS).join(', ')}`);
    if (set.size) console.info(`?fx: off ${[...set].join(', ')}`);
  } catch {
    // No window or URL: everything stays on.
  }
  return set;
}

/** Whether the group is on (the default); false when `?fx=` names it. */
export function fx(group: FxGroup): boolean {
  if (!off) off = parse();
  return !off.has(group);
}
