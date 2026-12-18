import { DEFAULT_DIFFICULTY, DIFFICULTIES, LEGACY_DIFFICULTY, type Difficulty } from '../config';
import { DEFAULT_ITEMS, DEFAULT_LOOK, PIP_HAIRSTYLE, isKnownItem, type PlayerLook } from '../entities/cosmetics';
import { RETIRED, itemById, type BodyId, type ItemCategory, type ShopItem } from '../data/items';
import { isFlagValue, type FlagValue, type Flags } from '../story/flags';

// Player progress: coin balance, bought items and the equipped look. Kept in
// memory and mirrored to localStorage. Storage can be blocked (private mode,
// sandboxed iframes, full quota); every access is wrapped so the game still
// runs, it just forgets progress on reload.

/** Bump the version when the stored shape changes incompatibly. */
export const SAVE_KEY = 'protest-route.save.v2';
/** Older keys, newest first. The first one found is migrated into SAVE_KEY and left in place. */
const OLD_KEYS = ['protest-route.save.v1'];

export interface SaveData {
  coins: number;
  /** Ids of bought shop items. Default items are always owned and not listed. */
  owned: string[];
  equipped: Record<ItemCategory, string>;
  /** New saves start on DEFAULT_DIFFICULTY; saves from before difficulties existed load as LEGACY_DIFFICULTY. */
  difficulty: Difficulty;
  /** Which painted Pip the player is: "male" or "female". A save without it, or with anything else, is "male". */
  gender: BodyId;
  /** Ids of finished chapters (see src/story/chapters.json). */
  completed: string[];
  /** Story flags set by dialogue choices. */
  flags: Flags;
  /** True once the prologue's poster choice was made. Every save that existed before the prologue loads with true, so it never sees it. */
  prologueSeen: boolean;
  /** Show the frame rate in a corner during levels (menu toggle). */
  showFps: boolean;
  /** Ids of one-time hints already shown (see GameScene). Saves from before hints existed have none. */
  hintsSeen: string[];
  /** Police mode's own progress, kept apart from the story's coins and items. Saves from before Police mode load with a fresh block. */
  police: PoliceSave;
  /** Messages the menu shows once (then clears): today only what the shop retirement did to this save. */
  notices: ShopNotice[];
}

/**
 * Written when a load removed retired items (see "retired" in src/data/shop.json): the items refunded with their
 * prices, and the items that were equipped and went back to their slot's default. Shown once by the menu, then cleared.
 * The refund itself is already in `coins` and the ids are already out of `owned`, so a second load cannot refund twice.
 */
export interface ShopNotice {
  kind: 'retired';
  refunded: { name: string; coins: number }[];
  reset: string[];
}

export interface PoliceSave {
  /** Police mode's coin balance (nothing pays into it yet). */
  coins: number;
  /** Highest wave number reached (started), 0 when never played. */
  bestWave: number;
}

/** Story flags that were renamed: old name to new name. Saves are migrated when they load. */
const RENAMED_FLAGS: Record<string, string> = { van_tagged: 'vanTagged' };

/** Flags added after saves existed: a loaded save without one gets this value and is written back. */
const ADDED_FLAGS: Flags = { gaveNames: false };

function fresh(): SaveData {
  return { coins: 0, owned: [], equipped: { ...DEFAULT_ITEMS }, difficulty: DEFAULT_DIFFICULTY, gender: 'male', completed: [], flags: {}, prologueSeen: false, showFps: false, hintsSeen: [], police: { coins: 0, bestWave: 0 }, notices: [] };
}

/** Set by sanitize when it removed retired items, so load writes the migrated save back. */
let retiredMigrated = false;

let state: SaveData = load();

function load(): SaveData {
  let raw: string | null = null;
  let migrated = false;
  try {
    raw = window.localStorage.getItem(SAVE_KEY);
    for (let i = 0; !raw && i < OLD_KEYS.length; i++) {
      raw = window.localStorage.getItem(OLD_KEYS[i]);
      migrated = raw !== null;
    }
  } catch {
    return fresh();
  }
  if (!raw) return fresh();
  let data: SaveData;
  let parsed: unknown;
  retiredMigrated = false;
  try {
    // v1 saves have no story fields and older v2 saves no Police mode block; sanitize fills them in as empty.
    parsed = JSON.parse(raw);
    data = sanitize(parsed);
  } catch {
    return fresh();
  }
  const noPolice = typeof parsed === 'object' && parsed !== null && !('police' in parsed);
  const rawFlags = typeof parsed === 'object' && parsed !== null ? (parsed as { flags?: unknown }).flags : undefined;
  const missingFlag = Object.keys(ADDED_FLAGS).some((name) => !(typeof rawFlags === 'object' && rawFlags !== null && name in rawFlags));
  const noGender = typeof parsed === 'object' && parsed !== null && !('gender' in parsed);
  const noPrologue = typeof parsed === 'object' && parsed !== null && !('prologueSeen' in parsed);
  // A renamed or added story flag, an older key, a save from before Police mode or before gender: write the migrated save back.
  if (migrated || noPolice || noGender || noPrologue || missingFlag || retiredMigrated || raw.includes('"van_tagged"')) {
    try {
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch {
      // Storage blocked: the migrated save lives for this session only.
    }
  }
  return data;
}

/** Keeps only well-formed values, so a hand-edited or old save cannot break the game. */
function sanitize(input: unknown): SaveData {
  const out = fresh();
  if (typeof input !== 'object' || input === null) return out;
  const data = input as Partial<SaveData>;
  if (typeof data.coins === 'number' && Number.isFinite(data.coins) && data.coins > 0) out.coins = Math.floor(data.coins);
  // Retired items (taken out of the shop) come first: every owned one is refunded at its price and recorded in a
  // notice. An id that is neither for sale nor retired (a hand-edited save) is dropped with no refund.
  const refunded: ShopNotice['refunded'] = [];
  const reset: string[] = [];
  if (Array.isArray(data.owned)) {
    const ids = [...new Set(data.owned.filter((id): id is string => typeof id === 'string'))];
    for (const id of ids) {
      if (!Object.hasOwn(RETIRED, id)) continue;
      out.coins += RETIRED[id].price;
      refunded.push({ name: RETIRED[id].name, coins: RETIRED[id].price });
    }
    out.owned = ids.filter((id) => itemById(id));
  }
  if (data.equipped && typeof data.equipped === 'object') {
    for (const category of Object.keys(out.equipped) as ItemCategory[]) {
      const id = data.equipped[category];
      if (typeof id === 'string' && Object.hasOwn(RETIRED, id)) reset.push(RETIRED[id].name);
      else if (typeof id === 'string' && isKnownItem(category, id) && ownsIn(out, category, id)) out.equipped[category] = id;
    }
  }
  // A notice that an earlier load wrote and the menu has not shown yet stays; this load's goes after it.
  if (Array.isArray(data.notices)) {
    for (const n of data.notices as unknown[]) {
      const k = n as Partial<ShopNotice> | null;
      if (k && k.kind === 'retired' && Array.isArray(k.refunded) && Array.isArray(k.reset)
        && k.refunded.every((r) => r && typeof r.name === 'string' && Number.isInteger(r.coins) && r.coins >= 0) && k.reset.every((r) => typeof r === 'string')) {
        out.notices.push({ kind: 'retired', refunded: k.refunded.map((r) => ({ name: r.name, coins: r.coins })), reset: [...k.reset] });
      }
    }
  }
  if (refunded.length || reset.length) {
    out.notices.push({ kind: 'retired', refunded, reset });
    retiredMigrated = true;
  }
  out.difficulty = typeof data.difficulty === 'string' && Object.hasOwn(DIFFICULTIES, data.difficulty) ? data.difficulty : LEGACY_DIFFICULTY;
  out.gender = data.gender === 'female' ? 'female' : 'male';
  if (Array.isArray(data.completed)) out.completed = [...new Set(data.completed.filter((id) => typeof id === 'string'))];
  if (data.flags && typeof data.flags === 'object' && !Array.isArray(data.flags)) {
    for (const [name, value] of Object.entries(data.flags)) if (isFlagValue(value)) out.flags[RENAMED_FLAGS[name] ?? name] = value;
    // A save that has both names keeps the new one's value.
    for (const [oldName, newName] of Object.entries(RENAMED_FLAGS)) {
      const value = (data.flags as Flags)[newName];
      if (oldName in data.flags && isFlagValue(value)) out.flags[newName] = value;
    }
  }
  // Flags added later (chapter 6's gaveNames): a save without one gets its starting value.
  for (const [name, value] of Object.entries(ADDED_FLAGS)) if (!(name in out.flags)) out.flags[name] = value;
  out.showFps = data.showFps === true;
  // Added with the prologue: a save without the field was made before it, so it counts as seen.
  out.prologueSeen = 'prologueSeen' in data ? data.prologueSeen === true : true;
  // Added after the first saves: a missing or malformed list means no hint has been shown.
  if (Array.isArray(data.hintsSeen)) out.hintsSeen = [...new Set(data.hintsSeen.filter((id) => typeof id === 'string'))];
  // Added with Police mode: a missing or malformed block means a fresh one (0 coins, no wave reached).
  if (data.police && typeof data.police === 'object') {
    const p = data.police as Partial<PoliceSave>;
    if (typeof p.coins === 'number' && Number.isFinite(p.coins) && p.coins > 0) out.police.coins = Math.floor(p.coins);
    if (typeof p.bestWave === 'number' && Number.isFinite(p.bestWave) && p.bestWave > 0) out.police.bestWave = Math.floor(p.bestWave);
  }
  return out;
}

function ownsIn(data: SaveData, category: ItemCategory, id: string): boolean {
  return id === DEFAULT_ITEMS[category] || data.owned.includes(id);
}

function persist(): void {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {
    // Storage blocked or full: progress lives for this session only.
  }
}

export function getCoins(): number {
  return state.coins;
}

/** The shop notices waiting for the menu. */
export function getNotices(): ShopNotice[] {
  return state.notices.map((n) => ({ ...n, refunded: n.refunded.map((r) => ({ ...r })), reset: [...n.reset] }));
}

/** Drops every notice (the menu calls it when it shows the card, so it shows once). */
export function clearNotices(): void {
  if (!state.notices.length) return;
  state.notices = [];
  persist();
}

export function addCoins(amount: number): void {
  state.coins += Math.max(0, Math.floor(amount));
  persist();
}

export function owns(category: ItemCategory, id: string): boolean {
  return ownsIn(state, category, id);
}

export function equippedId(category: ItemCategory): string {
  return state.equipped[category];
}

/** Spends the coins and adds the item. Returns false when it is owned or unaffordable. */
export function buy(item: ShopItem): boolean {
  if (owns(item.category, item.id) || state.coins < item.price) return false;
  state.coins -= item.price;
  state.owned.push(item.id);
  persist();
  return true;
}

export function equip(category: ItemCategory, id: string): boolean {
  if (!owns(category, id)) return false;
  state.equipped[category] = id;
  persist();
  return true;
}

export function getDifficulty(): Difficulty {
  return state.difficulty;
}

export function setDifficulty(difficulty: Difficulty): void {
  state.difficulty = difficulty;
  persist();
}

export function getGender(): BodyId {
  return state.gender;
}

export function setGender(gender: BodyId): void {
  state.gender = gender === 'female' ? 'female' : 'male';
  persist();
}

export function getPrologueSeen(): boolean {
  return state.prologueSeen;
}

export function setPrologueSeen(): void {
  state.prologueSeen = true;
  persist();
}

export function getShowFps(): boolean {
  return state.showFps;
}

export function setShowFps(on: boolean): void {
  state.showFps = on;
  persist();
}

export function hasSeenHint(id: string): boolean {
  return state.hintsSeen.includes(id);
}

export function markHintSeen(id: string): void {
  if (hasSeenHint(id)) return;
  state.hintsSeen.push(id);
  persist();
}

export function isChapterDone(id: string): boolean {
  return state.completed.includes(id);
}

export function completeChapter(id: string): void {
  if (isChapterDone(id)) return;
  state.completed.push(id);
  persist();
}

/** A copy of the story flags. */
export function getFlags(): Flags {
  return { ...state.flags };
}

export function setFlags(values: Record<string, FlagValue>): void {
  Object.assign(state.flags, values);
  persist();
}

/** The look the player wears in a run. */
export function equippedLook(): PlayerLook {
  return { ...DEFAULT_LOOK, gender: state.gender, hair: PIP_HAIRSTYLE[state.gender], hat: state.equipped.hat, outfit: state.equipped.outfit, sign: state.equipped.sign, hairColor: state.equipped.haircolor };
}

/** Police mode's coin balance (separate from the story's). */
export function getPoliceCoins(): number {
  return state.police.coins;
}

export function addPoliceCoins(amount: number): void {
  state.police.coins += Math.max(0, Math.floor(amount));
  persist();
}

export function getPoliceBestWave(): number {
  return state.police.bestWave;
}

/** Records that Police mode reached this wave; keeps the highest. */
export function recordPoliceWave(wave: number): void {
  if (wave <= state.police.bestWave) return;
  state.police.bestWave = wave;
  persist();
}
