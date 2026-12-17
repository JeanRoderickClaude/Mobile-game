import manifest from './shop.json';
import {
  BODY_IDS, CATEGORIES, FRONT_SHAPES, SHAPES, checkShop,
  type ArtEntry, type BodyDef, type BodyId, type ItemCategory, type ManifestItem, type RetiredItem, type ShopItem,
} from './shopSchema';

// The shop manifest (shop.json): the painted bodies and every item, the defaults included. cosmetics.ts turns an
// item's "shape" (top-down, in the game) and "front" (front-view) recipes and colours into drawings; a haircolor item is
// only a colour. The default of each category (beanie, magenta vest, no sign, brown hair) is a real entry with
// "default": true and price 0: always owned, drawn by the built-in tables in cosmetics.ts, not for sale. `ITEMS` is the
// items for sale only. Checked at startup (and when the dev server or the build starts, see vite.config.ts).

export { BODY_IDS, CATEGORIES, FRONT_SHAPES, SHAPES };
export type { ArtEntry, BodyDef, BodyId, ItemCategory, ManifestItem, RetiredItem, ShopItem };

/** Repository paths of the files in art-source/ and public/art/, put in by vite.config.ts. */
declare const __ART_FILES__: string[];

const checked = checkShop(manifest, new Set(__ART_FILES__));

export const BODIES: Record<BodyId, BodyDef> = checked.bodies;

/** Every manifest entry, defaults first. */
export const ALL_ITEMS: ManifestItem[] = checked.items;

/** The default item of each category, always owned. */
export const DEFAULTS = Object.fromEntries(CATEGORIES.map((c) => [c, ALL_ITEMS.find((i) => i.default && i.category === c)!])) as Record<ItemCategory, ManifestItem>;

/** Items taken out of the shop, by old id (name, slot, price): a save that still owns one is refunded its price on load. */
export const RETIRED: Record<string, RetiredItem> = checked.retired;

/** The items for sale. */
export const ITEMS: ShopItem[] = ALL_ITEMS.filter((i): i is ShopItem => !i.default);

/**
 * Whether an item can be worn by a body. A body with painted art only (the female Pip) wears an item only when the
 * manifest has art for it for that body. The male Pip keeps his drawn fallback (a look with a part that has no art
 * draws the whole character in code), so every item stays available for him.
 */
export function availableFor(id: string, body: BodyId): boolean {
  return body === 'male' || artFor(id, body) !== undefined;
}

export function itemById(id: string): ShopItem | undefined {
  return ITEMS.find((item) => item.id === id);
}

/**
 * What the item adds to a painted body, or undefined when it has no art for that body (so it is unavailable there).
 * A default's aliases (the bare head the hair preview uses) share its art.
 */
export function artFor(id: string, body: BodyId): ArtEntry | undefined {
  const item = ALL_ITEMS.find((i) => i.id === id || i.aliases?.includes(id));
  return item?.art?.[body];
}
