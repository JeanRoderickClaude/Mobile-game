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
  /** Every layer the body has, bottom first as the stage stacks them. */
  layers: string[];
}

/** What an item adds to a body. `layer: null` means the item is available and draws no layer of its own. */
export interface ArtEntry {
  layer: string | null;
  /** The source picture (art-source/<folder>/<source>.png) the layer is cut from. */
  source?: string;
  /** The picture the source is compared with when the layer is cut (hair). */
  from?: string;
  /** A hat's companion layer: the hair that stays visible below its brim. */
  hairUnder?: string;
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

/** The folder of a body's source pictures: the master's folder. */
export function sourceDir(body: BodyDef): string {
  return body.master.slice(0, body.master.lastIndexOf('/'));
}

/** Throws, naming the item and the file, when the manifest is not valid. Returns it typed otherwise. */
export function checkShop(input: unknown, files: FileList): ShopManifest {
  const manifest = input as ShopManifest;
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
    if (!Array.isArray(b.layers) || !b.layers.length) fail(what, '"layers" must list the body\'s layers');
    needFile(what, b.master, 'master file');
    needFile(what, b.layout, 'layout file');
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
      if (!art || !('layer' in art)) fail(aw, 'needs a "layer" (a name, or null for no layer)');
      if (art.layer === null) {
        if (art.source || art.hairUnder) fail(aw, '"layer": null takes no source or hair-under layer');
        continue;
      }
      if (typeof art.layer !== 'string' || !body.layers.includes(art.layer)) fail(aw, `layer ${JSON.stringify(art.layer)} is not a layer of body "${bodyId}" (${body.layers.join(', ')})`);
      if (typeof art.source !== 'string' || !art.source) fail(aw, 'needs a "source" picture');
      needFile(aw, `${sourceDir(body)}/${art.source}.png`, 'art source');
      if (art.from) needFile(aw, `${sourceDir(body)}/${art.from}.png`, 'art source');
      if (art.hairUnder !== undefined) {
        if (item.category !== 'hat') fail(aw, 'only a hat has a hair-under layer');
        if (typeof art.hairUnder !== 'string' || !body.layers.includes(art.hairUnder)) fail(aw, `hair-under layer ${JSON.stringify(art.hairUnder)} is not a layer of body "${bodyId}" (${body.layers.join(', ')})`);
      }
      for (const layer of [art.layer, art.hairUnder]) {
        if (!layer) continue;
        needFile(aw, `${body.out}/${layer}.webp`, 'output file');
        needFile(aw, `${body.out}/${layer}@2x.webp`, 'output file');
      }
    }
  });
  for (const category of CATEGORIES) {
    const found = defaults.get(category) ?? [];
    if (found.length === 0) fail(`slot "${category}"`, 'has no default item ("default": true)');
    if (found.length > 1) fail(`slot "${category}"`, `has ${found.length} default items (${found.join(', ')}), exactly one is allowed`);
  }
  return manifest;
}
