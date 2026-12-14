import { GAME_WIDTH } from '../config';
import { matches, type Flags } from './flags';
import type { Dialogue } from './story';
import { getFlags } from '../systems/save';

// The dialogue stage's sizes and spacing rules (DialogueScene), shared with tools/stage-layout.mjs, which spreads
// every scene's cast with them.

export const FLOOR_Y = 452;
export const BASE_SCALE = 2.7; // the stage scale before the painted Pip
export const STAGE_SCALE = BASE_SCALE * 1.5; // characters are drawn 1.5 times that, where the scene leaves room (fitScale)
export const NEIGHBOUR_GAP = 6; // at least this many pixels between two characters on stage together
export const EDGE_GAP = 2; // ...and between a character and the screen's side
export const SKIP_CLEAR = 6; // ...and between a head (or a raised sign) and the Skip button
export const STEP_FORWARD = 16; // the speaker moves this far down (toward the viewer)...
export const STEP_SCALE = 1.07; // ...and grows by this much
/**
 * The sizes a scene may take, times the old 2.7, largest first: fitScale rounds down to one of them, so scenes share
 * few sizes. tools/stage-layout.mjs spreads each scene's cast for the largest that fits; the second is the largest
 * at which the tightest scenes (four on stage, one of them Tom with his drum) fit.
 */
export const STAGE_SIZES = [1.5, 1.39];

export type Reach = { left: number; right: number; top: number };

/**
 * Who can stand on stage together: every pair (left id first, by x) and every id that is ever on, from the scene's
 * lines with the given flags at the start, following every choice (each choice's flags apply to the lines after it).
 */
export function stagePairs(dialogue: Dialogue, flags: Flags): { pairs: Set<string>; seen: Set<string> } {
  const x = new Map(dialogue.cast.map((p) => [p.id, p.x]));
  const seen = new Set<string>();
  const pairs = new Set<string>();
  const record = (on: Set<string>) => {
    for (const id of on) seen.add(id);
    const ids = [...on];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.add(x.get(ids[i])! <= x.get(ids[j])! ? `${ids[i]}|${ids[j]}` : `${ids[j]}|${ids[i]}`);
  };
  const walk = (from: number, flags: Flags, on: Set<string>): void => {
    record(on);
    for (let i = from; i < dialogue.lines.length; i++) {
      const line = dialogue.lines[i];
      if (!matches(line.if, flags)) continue;
      for (const id of line.exit ?? []) on.delete(id);
      for (const id of line.enter ?? []) on.add(id);
      record(on);
      if (line.choices) {
        for (const c of line.choices) walk(i + 1, { ...flags, ...c.set }, new Set(on));
        return;
      }
    }
  };
  walk(0, flags, new Set(dialogue.cast.filter((p) => !p.offstage).map((p) => p.id)));
  return { pairs, seen };
}

/** The Skip button's box (makeButton at GAME_WIDTH - 80, 45, 120 by 50). */
export const SKIP_BOX = { left: GAME_WIDTH - 140, right: GAME_WIDTH - 20, bottom: 70 };

/**
 * The largest scale up to STAGE_SCALE (and at least BASE_SCALE) at which no two characters that can stand on stage together overlap (with the
 * speaker's step forward, STEP_SCALE, on either of them), nobody leaves the screen at the sides, and no head or sign
 * reaches the Skip button. Who can stand together comes from the scene's lines with the flags as they are when it
 * opens, following every choice (each choice's flags apply to the lines after it), so it is the same set the scene
 * can show.
 */
export function fitScale(dialogue: Dialogue, reach: Map<string, Reach>): number {
  const x = new Map(dialogue.cast.map((p) => [p.id, p.x]));
  const { pairs, seen } = stagePairs(dialogue, getFlags());
  let scale = STAGE_SCALE;
  for (const key of pairs) {
    const [a, b] = key.split('|');
    const ra = reach.get(a)!.right, lb = reach.get(b)!.left;
    const room = x.get(b)! - x.get(a)! - NEIGHBOUR_GAP;
    scale = Math.min(scale, room / Math.max(ra * STEP_SCALE + lb, ra + lb * STEP_SCALE));
  }
  for (const id of seen) {
    const r = reach.get(id)!, cx = x.get(id)!;
    scale = Math.min(scale, (cx - EDGE_GAP) / (r.left * STEP_SCALE), (GAME_WIDTH - EDGE_GAP - cx) / (r.right * STEP_SCALE));
    // A head under the Skip button: keep it below the button at the largest width it can reach.
    const wide = Math.max(r.left, r.right) * STEP_SCALE * STAGE_SCALE;
    if (cx + wide > SKIP_BOX.left && cx - wide < SKIP_BOX.right) scale = Math.min(scale, (FLOOR_Y + STEP_FORWARD - SKIP_BOX.bottom - SKIP_CLEAR) / (r.top * STEP_SCALE));
  }
  // Down to the largest of STAGE_SIZES that fits; below them (a drawn look with a wide sign, ?art=old), the scale
  // that fits, but never below the size before the painted Pip.
  const k = scale / BASE_SCALE;
  const size = STAGE_SIZES.find((s) => s <= k + 1e-9);
  return size !== undefined ? size * BASE_SCALE : Math.max(scale, BASE_SCALE);
}

