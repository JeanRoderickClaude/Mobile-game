// The shop manifest's types and its checks. items.ts runs `checkShop` at startup (with the list of files the page
// was built with), vite.config.ts runs it when the dev server or the build starts, so a bad manifest stops both with a
// message that names the item and the file.

export type ItemCategory = 'hat' | 'outfit' | 'sign' | 'haircolor';
export type BodyId = 'male' | 'female';

export const CATEGORIES: ItemCategory[] = ['hat', 'outfit', 'sign', 'haircolor'];
export const BODY_IDS: BodyId[] = ['male', 'female'];

/** Top-down shapes cosmetics.ts knows how to draw, per category. */
export const SHAPES: Record<ItemCategory, string[]> = {
  hat: ['bandana', 'beret', 'hardhat', 'crown', 'flowers'],
  outfit: ['tracksuit', 'jersey', 'poncho', 'cape', 'studded', 'scarf'],
  sign: ['placard', 'lollipop', 'flag', 'banner', 'star'],
  haircolor: ['color'],
};

/** Front-view shapes cosmetics.ts knows how to draw, per category. */
export const FRONT_SHAPES: Record<ItemCategory, string[]> = {
  hat: ['bandana', 'beret', 'hardhat', 'crown', 'flowers'],
  outfit: ['tracksuit', 'jersey', 'poncho', 'cape', 'studded', 'scarf'],
  sign: ['placard', 'lollipop', 'flag', 'banner', 'star'],
  haircolor: ['color'],
};

/** A painted Pip body: where its art comes from and goes to (paths from the repository root). */
export interface BodyDef {
  /** The bald master picture, in art-source/<folder>/. The folder is also where every item's `source` lives. */
  master: string;
  /** The folder npm run art writes the layers to (`<layer>.webp` and `<layer>@2x.webp`). */
  out: string;
  /** The layout file npm run art writes (crop, anchor, reach). */
  layout: string;
  /** False while no scene uses the body. */
  inUse: boolean;
  /**
   * How npm run art cuts the body: "sources" (the sources are on the master's pixel grid and the hair is the rows above
   * the head/torso split) or "regions" (older sources: every outfit and the hair may carry a `region` box, and the
   * figure's crop comes from the layers, not from the sources).
   */
  cut: BodyCut;
  /**
   * Every layer the body has, bottom first as the stage stacks them. Not written in shop.json: checkShop derives it from
   * the items' art (base, outfits, hair, then each hat's hair-under layer and hat), the layers npm run art builds.
   */
  layers: string[];
}

export type BodyCut = 'sources' | 'regions';
export const BODY_CUTS: BodyCut[] = ['sources', 'regions'];

/** A box [x0, y0, x1, y1] in source pixels, inclusive. */
export type Box = [number, number, number, number];

/** A region bound the art tool measures on the sources; it stops when the measurement is more than 1 pixel from `expect`. */
export type Measure =
  | { measure: 'hemBottom'; source: string; columns: [number, number]; rows: [number, number]; expect: number; margin?: number }
  | { measure: 'lowestHair'; rows: [number, number]; margin: number; expect: number };

export type Bound = number | Measure;

/**
 * Where a layer may take pixels from its source (source pixels, inclusive; a bound may be left out): a number, or a
 * measurement with an expected value. `guards` (hair only) are boxes the layer must leave empty, or { box, forbid:
 * "teal" } where hair may fall in front of a part but no pixel of the part's own colour may enter the layer.
 */
export interface Region {
  x0?: Bound;
  x1?: Bound;
  y0?: Bound;
  y1?: Bound;
  guards?: Record<string, Box | { box: Box; forbid: 'teal' }>;
  /** Hair only: a box the build reports on (the brows stay the master's). */
  eyebrowBox?: Box;
}

/** What an item adds to a body. `layer: null` means the item is available and draws no layer of its own. */
export interface ArtEntry {
  /** The layer's name: the file is <body.out>/<layer>.webp. Left out in shop.json it is the item's id; null is no layer. checkShop fills it in. */
  layer: string | null;
  /** The source picture (art-source/<folder>/<source>.png) the layer is cut from. */
  source?: string;
  /** The picture the source is compared with when the layer is cut (hair). */
  from?: string;
  /** A hat's companion layer: the hair that stays visible below its brim. */
  hairUnder?: string;
  /** Bodies cut by "regions" only: where the layer may take pixels from its source. */
  region?: Region;
}

/** Any entry of the manifest. Defaults carry no drawing recipe: the built-in tables in cosmetics.ts draw them. */
export interface ManifestItem {
  id: string;
  name: string;
  /** The slot the item goes in (the locker's tabs). */
  category: ItemCategory;
  /** Cost in coins; 0 for a default. */
  price: number;
  default?: boolean;
  /** The name where the painted Pip shows the item differently (the default hat reads "No hat": he shows bare-headed). */
  paintedName?: string;
  /** Other hat ids that look the same as this default (the bare head the hair preview uses). */
  aliases?: string[];
  shape?: string;
  front?: string;
  color?: string;
  accent?: string;
  /** How far the front view reaches left, right and up from the feet, in units (see FRONT_REACH in cosmetics.ts). */
  reach?: [number, number, number];
  /** Painted art per body. A body with no entry cannot use the item. */
  art?: Partial<Record<BodyId, ArtEntry>>;
}

/** A shop item for sale: a manifest entry with a price and a drawing recipe. */
export interface ShopItem extends ManifestItem {
  shape: string;
  front: string;
  color: string;
  accent: string;
}

export interface ShopManifest {
  bodies: Record<BodyId, BodyDef>;
  items: ManifestItem[];
}

/** Repository paths of the files in art-source/ and public/art/ that exist (null skips the file checks). */
export type FileList = ReadonlySet<string> | null;

const FILE = 'src/data/shop.json';
const LAYER_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The folder of a body's source pictures: the master's folder. */
export function sourceDir(body: BodyDef): string {
  return body.master.slice(0, body.master.lastIndexOf('/'));
}

export interface CheckOptions {
  /**
   * False while npm run art is about to write the layers and layout files: they need not exist yet. Their sources do.
   * Default true: every layer's two files and the layout file must exist.
   */
  outputs?: boolean;
}

/**
 * Throws, naming the item and the file, when the manifest is not valid. Returns a normalised copy otherwise: an art
 * entry with a source and no "layer" gets the item's id as its layer, and every body gets its derived `layers`.
 */
export function checkShop(input: unknown, files: FileList, options: CheckOptions = {}): ShopManifest {
  const outputs = options.outputs !== false;
  const manifest = structuredClone(input) as ShopManifest;
  const fail = (what: string, msg: string): never => {
    throw new Error(`${FILE}, ${what}: ${msg}`);
  };
  const needFile = (what: string, path: string, why: string): void => {
    if (files && !files.has(path)) fail(what, `${why} "${path}" does not exist`);
  };

  const bodies = manifest?.bodies;
  if (!bodies || typeof bodies !== 'object') fail('bodies', 'missing');
  for (const id of BODY_IDS) {
    const b = bodies[id];
    const what = `body "${id}"`;
    if (!b) fail(what, 'missing');
    for (const key of ['master', 'out', 'layout'] as const) if (typeof b[key] !== 'string' || !b[key]) fail(what, `"${key}" must be a path`);
    if (typeof b.inUse !== 'boolean') fail(what, '"inUse" must be true or false');
    if (!BODY_CUTS.includes(b.cut)) fail(what, `"cut" must be one of ${BODY_CUTS.join(', ')}, got ${JSON.stringify(b.cut)}`);
    if ('layers' in b) fail(what, '"layers" is no longer written here: the layers come from the items\' art (an item with art and no "layer" gets its id)');
    if (!b.master.startsWith('art-source/') || !b.master.endsWith('.png')) fail(what, `"master" must be art-source/<folder>/<name>.png, got "${b.master}"`);
    if (!b.out.startsWith('public/art/')) fail(what, `"out" must be a folder in public/art/, got "${b.out}"`);
    needFile(what, b.master, 'master file');
    if (outputs) needFile(what, b.layout, 'layout file');
  }

  if (!Array.isArray(manifest.items)) fail('items', 'must be a list');
  const ids = new Set<string>();
  const defaults = new Map<ItemCategory, string[]>();
  manifest.items.forEach((item, i) => {
    const what = `item ${i} ("${item?.id ?? '?'}")`;
    if (!item || typeof item.id !== 'string' || !item.id || typeof item.name !== 'string' || !item.name) fail(what, 'needs "id" and "name"');
    const w = `item "${item.id}"`;
    if (ids.has(item.id)) fail(w, 'duplicate id');
    ids.add(item.id);
    if (!CATEGORIES.includes(item.category)) fail(w, `unknown slot "${String(item.category)}" (category), expected one of ${CATEGORIES.join(', ')}`);
    if (item.default) {
      if (item.price !== 0) fail(w, 'a default item has price 0');
      defaults.set(item.category, [...(defaults.get(item.category) ?? []), item.id]);
    } else {
      if (!(Number.isInteger(item.price) && item.price > 0)) fail(w, `"price" must be a positive whole number, got ${JSON.stringify(item.price)}`);
      if (item.aliases) fail(w, '"aliases" only belong on a default item');
      if (item.paintedName) fail(w, '"paintedName" only belongs on a default item');
      if (!SHAPES[item.category].includes(item.shape as string)) fail(w, `unknown top-down shape ${JSON.stringify(item.shape)}, expected one of ${SHAPES[item.category].join(', ')}`);
      if (!FRONT_SHAPES[item.category].includes(item.front as string)) fail(w, `unknown front-view shape ${JSON.stringify(item.front)}, expected one of ${FRONT_SHAPES[item.category].join(', ')}`);
      for (const key of ['color', 'accent'] as const) if (!/^#[0-9a-f]{6}$/i.test(item[key] as string)) fail(w, `"${key}" must look like "#c0392b", got ${JSON.stringify(item[key])}`);
    }
    if (item.reach && !(Array.isArray(item.reach) && item.reach.length === 3 && item.reach.every((v) => typeof v === 'number' && v > 0))) fail(w, '"reach" must be [left, right, up] in units');
    for (const [bodyId, art] of Object.entries(item.art ?? {})) {
      const aw = `${w}, art for ${bodyId}`;
      if (!BODY_IDS.includes(bodyId as BodyId)) fail(w, `art for unknown body "${bodyId}"`);
      const body = bodies[bodyId as BodyId];
      if (!art || typeof art !== 'object') fail(aw, 'must be an object');
      if (art.layer === null) {
        if (art.source || art.hairUnder || art.region) fail(aw, '"layer": null takes no source, hair-under layer or region');
        continue;
      }
      if (typeof art.source !== 'string' || !art.source) fail(aw, 'needs a "source" picture (or "layer": null for an item that draws no layer)');
      if (art.layer === undefined) art.layer = item.id; // the default: the layer is named after the item
      if (typeof art.layer !== 'string' || !LAYER_NAME.test(art.layer)) fail(aw, `layer ${JSON.stringify(art.layer)} must be a file name like "jersey" (lower case letters, digits and hyphens)`);
      if (art.layer === 'base' || art.layer === 'master') fail(aw, `layer "${art.layer}" is reserved`);
      if (item.category === 'sign') fail(aw, 'a sign cannot have a layer of its own (npm run art has no cut for signs); use "layer": null');
      needFile(aw, `${sourceDir(body)}/${art.source}.png`, 'art source');
      if (item.category === 'haircolor') {
        if (typeof art.from !== 'string' || !art.from) fail(aw, 'the hair needs "from": the picture its source is compared with (the bald one)');
      } else if (art.from) fail(aw, '"from" only belongs on the hair');
      if (art.from) needFile(aw, `${sourceDir(body)}/${art.from}.png`, 'art source');
      if (item.category === 'hat') {
        if (typeof art.hairUnder !== 'string' || !LAYER_NAME.test(art.hairUnder)) fail(aw, 'a hat needs "hairUnder": the name of the layer that keeps the hair visible below its brim');
        if (art.hairUnder === art.layer || art.hairUnder === 'base' || art.hairUnder === 'master') fail(aw, `hair-under layer "${art.hairUnder}" must be a name of its own`);
      } else if (art.hairUnder !== undefined) fail(aw, 'only a hat has a hair-under layer');
      if (art.region !== undefined) {
        if (body.cut !== 'regions') fail(aw, `a region only belongs on a body cut by "regions" (body "${bodyId}" is cut by "${body.cut}")`);
        if (item.category !== 'outfit' && item.category !== 'haircolor') fail(aw, 'only an outfit or the hair can have a region');
        checkRegion(art.region, aw, item.category === 'haircolor', (m) => { throw new Error(`${FILE}: ${m}`); }, (src) => needFile(aw, `${sourceDir(body)}/${src}.png`, 'art source'));
      }
    }
  });
  // The layers each body has, from the items; every name used once per body.
  for (const id of BODY_IDS) {
    const plan = pipPlan(manifest, id, (m) => fail(`body "${id}"`, m));
    bodies[id].layers = plan.layers;
    if (outputs) {
      for (const layer of plan.layers) for (const f of [`${bodies[id].out}/${layer}.webp`, `${bodies[id].out}/${layer}@2x.webp`]) {
        const owner = plan.itemOf.get(layer);
        if (files && !files.has(f)) fail(owner ? `item "${owner}", art for ${id}` : `body "${id}"`, `output file "${f}" does not exist (run npm run art)`);
      }
    }
  }
  for (const category of CATEGORIES) {
    const found = defaults.get(category) ?? [];
    if (found.length === 0) fail(`slot "${category}"`, 'has no default item ("default": true)');
    if (found.length > 1) fail(`slot "${category}"`, `has ${found.length} default items (${found.join(', ')}), exactly one is allowed`);
  }
  return manifest;
}

// --- The painted Pip's layers (read by npm run art, tools/check-shop.mjs and checkShop above) --------------------------

const isPair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n));
const isBox = (v: unknown): v is Box => Array.isArray(v) && v.length === 4 && v.every((n) => Number.isInteger(n)) && v[0] <= v[2] && v[1] <= v[3];

/**
 * A region holds at least one bound, and every bound is a whole number of source pixels or a measurement with the value
 * it is expected to give (so a new source that moves the measured row stops the build instead of changing the cut).
 */
function checkRegion(region: Region, where: string, isHair: boolean, fail: (msg: string) => never, needSource: (name: string) => void): void {
  const at = `${where}, region`;
  if (!region || typeof region !== 'object' || Array.isArray(region)) fail(`${at} must be an object`);
  const known = ['x0', 'x1', 'y0', 'y1', 'guards', 'eyebrowBox'];
  for (const key of Object.keys(region)) if (!known.includes(key)) fail(`${at} has an unknown entry "${key}" (known: ${known.join(', ')})`);
  let bounds = 0;
  for (const key of ['x0', 'x1', 'y0', 'y1'] as const) {
    const b = region[key] as unknown;
    if (b === undefined) continue;
    bounds++;
    if (typeof b === 'number') {
      if (!Number.isInteger(b)) fail(`${at}.${key} must be a whole number of source pixels, got ${b}`);
      continue;
    }
    const m = b as Partial<Measure> & Record<string, unknown>;
    if (!m || typeof m !== 'object' || (m.measure !== 'hemBottom' && m.measure !== 'lowestHair')) fail(`${at}.${key} is neither a number nor a measurement ("measure": "hemBottom" or "lowestHair")`);
    if (typeof m.expect !== 'number') fail(`${at}.${key} is a measurement (${String(m.measure)}) with no "expect": the row it must measure`);
    if (!isPair(m.rows)) fail(`${at}.${key} needs "rows": [first, last]`);
    if (m.margin !== undefined && !Number.isInteger(m.margin)) fail(`${at}.${key}: "margin" must be a whole number`);
    if (m.measure === 'hemBottom') {
      if (!isPair(m.columns)) fail(`${at}.${key} needs "columns": [first, last]`);
      if (typeof m.source !== 'string' || !m.source) fail(`${at}.${key} needs the "source" picture it measures`);
      needSource(m.source as string);
    } else if (m.margin === undefined) fail(`${at}.${key} needs a "margin"`);
  }
  if (!bounds) fail(`${at} has no bound: give x0, x1, y0 or y1 a number or a measurement with an "expect"`);
  if (region.guards !== undefined) {
    if (!isHair) fail(`${at}: guards only belong on the hair`);
    for (const [name, g] of Object.entries(region.guards)) {
      const ok = Array.isArray(g) ? isBox(g) : !!g && typeof g === 'object' && isBox(g.box) && g.forbid === 'teal';
      if (!ok) fail(`${at}.guards.${name} must be a box [x0, y0, x1, y1] or { "box": [...], "forbid": "teal" }`);
    }
  }
  if (region.eyebrowBox !== undefined) {
    if (!isHair) fail(`${at}: eyebrowBox only belongs on the hair`);
    if (!isBox(region.eyebrowBox)) fail(`${at}.eyebrowBox must be a box [x0, y0, x1, y1]`);
  }
}

/** What npm run art builds for a body, read from its items' art (a normalised manifest: every layer named). */
export interface PipPlan {
  body: BodyId;
  /** The folder name of the body's output (public/art/<tag>), used to label the build report. */
  tag: string;
  master: string;
  /** The body's source folder, relative to art-source/ and its output folder relative to public/art/. */
  dir: string;
  out: string;
  cut: BodyCut;
  outfits: { item: string; layer: string; source: string; region?: Region }[];
  hair: { item: string; layer: string; source: string; from: string; region?: Region };
  hats: { item: string; layer: string; source: string; hairUnder: string }[];
  /** Every layer, bottom first: base, outfits, hair, then each hat's hair-under layer and the hat. */
  layers: string[];
  /** The item each layer belongs to (null for the base). */
  itemOf: Map<string, string | null>;
}

/** The plan for one body. `fail` is called with a message and must throw. */
export function pipPlan(manifest: ShopManifest, bodyId: BodyId, fail: (msg: string) => never): PipPlan {
  const body = manifest.bodies[bodyId];
  const withLayer = (category: ItemCategory) =>
    manifest.items.filter((i) => i.category === category && typeof i.art?.[bodyId]?.layer === 'string').map((i) => ({ item: i.id, ...(i.art as Record<BodyId, ArtEntry>)[bodyId] }));
  const outfits = withLayer('outfit').map((a) => ({ item: a.item, layer: a.layer as string, source: a.source as string, ...(a.region ? { region: a.region } : {}) }));
  const hairs = withLayer('haircolor');
  if (hairs.length !== 1) fail(`needs exactly one hair colour item with a layer (the picture the hair is cut from), found ${hairs.length}${hairs.length ? `: ${hairs.map((h) => `"${h.item}"`).join(', ')}` : ''}`);
  const h = hairs[0];
  const hats = withLayer('hat').map((a) => ({ item: a.item, layer: a.layer as string, source: a.source as string, hairUnder: a.hairUnder as string }));
  const layers = ['base'];
  const itemOf = new Map<string, string | null>([['base', null]]);
  const add = (layer: string, item: string): void => {
    if (itemOf.has(layer)) fail(`layer "${layer}" is used twice (items ${itemOf.get(layer) ? `"${itemOf.get(layer)}" and ` : ''}"${item}"): layer names must be unique per body`);
    itemOf.set(layer, item);
    layers.push(layer);
  };
  for (const o of outfits) add(o.layer, o.item);
  add(h.layer as string, h.item);
  for (const hat of hats) { add(hat.hairUnder, hat.item); add(hat.layer, hat.item); }
  return {
    body: bodyId,
    tag: body.out.slice(body.out.lastIndexOf('/') + 1),
    master: body.master.slice(body.master.lastIndexOf('/') + 1).replace(/\.png$/, ''),
    dir: sourceDir(body).replace(/^art-source\//, ''),
    out: body.out.replace(/^public\/art\//, ''),
    cut: body.cut,
    outfits,
    hair: { item: h.item, layer: h.layer as string, source: h.source as string, from: h.from as string, ...(h.region ? { region: h.region } : {}) },
    hats,
    layers,
    itemOf,
  };
}

/** src/data/pip-layers.json, written by npm run art: every file it made for each body. */
export interface PipLayersFile {
  note: string;
  bodies: Record<string, { out: string; layout: string; layers: { layer: string; item: string | null; files: string[] }[] }>;
}

/** The two files of a layer: 1x and @2x. */
export const layerFiles = (out: string, layer: string): string[] => [`${out}/${layer}.webp`, `${out}/${layer}@2x.webp`];

/**
 * Checks the list npm run art wrote against the manifest and the disk: every layer of every body is listed with its two
 * files and nothing else is, every listed file (and each layout file) exists, layer names are unique per body. Returns the
 * problems, each naming the item.
 */
export function checkPipLayers(manifest: ShopManifest, list: PipLayersFile | null, exists: (path: string) => boolean): string[] {
  const problems: string[] = [];
  if (!list || typeof list !== 'object' || !list.bodies) return ['src/data/pip-layers.json is missing or has no "bodies" (run npm run art)'];
  for (const id of BODY_IDS) {
    let plan: PipPlan;
    try {
      plan = pipPlan(manifest, id, (m) => { throw new Error(m); });
    } catch (e) {
      problems.push(`body "${id}": ${(e as Error).message}`);
      continue;
    }
    const body = manifest.bodies[id];
    const listed = list.bodies[id];
    if (!listed) { problems.push(`body "${id}": not in src/data/pip-layers.json (run npm run art)`); continue; }
    const seen = new Set<string>();
    for (const entry of listed.layers) {
      if (seen.has(entry.layer)) problems.push(`body "${id}": layer "${entry.layer}" is listed twice in src/data/pip-layers.json`);
      seen.add(entry.layer);
      if (!plan.itemOf.has(entry.layer)) problems.push(`body "${id}": src/data/pip-layers.json lists layer "${entry.layer}" that no item has any more (run npm run art)`);
    }
    for (const layer of plan.layers) {
      const owner = plan.itemOf.get(layer);
      const who = owner ? `item "${owner}", art for ${id}` : `body "${id}"`;
      const entry = listed.layers.find((l) => l.layer === layer);
      if (!entry) { problems.push(`${who}: layer "${layer}" is not in src/data/pip-layers.json (run npm run art)`); continue; }
      for (const f of layerFiles(body.out, layer)) {
        if (!entry.files.includes(f)) problems.push(`${who}: output file "${f}" is not in src/data/pip-layers.json (run npm run art)`);
        if (!exists(f)) problems.push(`${who}: output file "${f}" does not exist (run npm run art)`);
      }
    }
    if (!exists(body.layout)) problems.push(`body "${id}": layout file "${body.layout}" does not exist (run npm run art)`);
    if (listed.layout !== body.layout) problems.push(`body "${id}": src/data/pip-layers.json names layout "${listed.layout}", shop.json "${body.layout}" (run npm run art)`);
  }
  return problems;
}
