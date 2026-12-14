import type { GroundRect } from './types';

// The ground's surfaces for the painted art: explicit rects in the level data ("ground"), or today's bands for a level
// without them. Curbs come from the rects, never from the obstacles: a curb lies only where a sidewalk rect shares an
// edge with a street rect. Gameplay never reads any of this.

/** Sidewalk band width of a level without "ground" (as in paintStreet). */
export const SIDEWALK_BAND = 125;

/** The level's ground rects: its "ground" list, or a sidewalk band on each side and the street between. */
export function groundRects(level: { width: number; height: number; ground?: GroundRect[] }): GroundRect[] {
  if (level.ground) return level.ground;
  const { width: w, height: h } = level;
  return [
    { kind: 'sidewalk', x: 0, y: 0, width: SIDEWALK_BAND, height: h },
    { kind: 'street', x: SIDEWALK_BAND, y: 0, width: w - 2 * SIDEWALK_BAND, height: h },
    { kind: 'sidewalk', x: w - SIDEWALK_BAND, y: 0, width: SIDEWALK_BAND, height: h },
  ];
}

/**
 * A stretch of curb: the edge it lies on (`at`, an x for a vertical edge, a y for a horizontal one), its extent along
 * the edge (`from` to `to`), and the side the sidewalk is on, the curb being laid on the sidewalk's side with its
 * gutter toward the street.
 */
export interface CurbEdge {
  /** Which side of the edge the sidewalk lies on. */
  sidewalk: 'west' | 'east' | 'north' | 'south';
  at: number;
  from: number;
  to: number;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;

/**
 * Every curb: each edge a sidewalk or plaza rect shares with a street rect, on the sidewalk's or plaza's side, its
 * gutter toward the street. So a curb runs only where a real street lies next to it: along a street's sides, and
 * across the mouth where a street opens into a plaza. Inside a plaza, between a plaza and a sidewalk, and along
 * two plazas there is none.
 */
export function curbEdges(rects: GroundRect[]): CurbEdge[] {
  const out: CurbEdge[] = [];
  for (const s of rects) {
    if (s.kind === 'street') continue;
    for (const r of rects) {
      if (r.kind !== 'street') continue;
      const y0 = Math.max(s.y, r.y), y1 = Math.min(s.y + s.height, r.y + r.height);
      const x0 = Math.max(s.x, r.x), x1 = Math.min(s.x + s.width, r.x + r.width);
      if (y1 > y0) {
        if (near(s.x + s.width, r.x)) out.push({ sidewalk: 'west', at: r.x, from: y0, to: y1 });
        if (near(s.x, r.x + r.width)) out.push({ sidewalk: 'east', at: s.x, from: y0, to: y1 });
      }
      if (x1 > x0) {
        if (near(s.y + s.height, r.y)) out.push({ sidewalk: 'north', at: r.y, from: x0, to: x1 });
        if (near(s.y, r.y + r.height)) out.push({ sidewalk: 'south', at: s.y, from: x0, to: x1 });
      }
    }
  }
  return out;
}

/**
 * Startup check of a level's "ground": returns the first problem as text, or null. Each rect needs a known kind and
 * finite numbers with a positive size; it must lie inside the level; no two may overlap; together they must cover
 * the level whole (no overlap and the areas summing to the level's area means no hole).
 */
export function groundProblem(ground: unknown, width: number, height: number): string | null {
  if (!Array.isArray(ground) || ground.length === 0) return '"ground" must be a non-empty array of rects';
  const rects = ground as GroundRect[];
  for (const [i, r] of rects.entries()) {
    if (!r || !['street', 'sidewalk', 'plaza', 'water'].includes(r.kind)) return `ground ${i} "kind" must be "street", "sidewalk", "plaza" or "water"`;
    if (![r.x, r.y, r.width, r.height].every((v) => typeof v === 'number' && Number.isFinite(v)) || !(r.width > 0 && r.height > 0)) return `ground ${i} needs "x", "y" and positive "width" and "height"`;
    if (r.x < 0 || r.y < 0 || r.x + r.width > width || r.y + r.height > height) return `ground ${i} reaches outside the level (0,0 to ${width},${height})`;
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ox > 0 && oy > 0) return `ground ${i} and ground ${j} overlap`;
    }
  }
  const area = rects.reduce((sum, r) => sum + r.width * r.height, 0);
  if (Math.abs(area - width * height) > 0.5) return `ground rects leave ${Math.round(width * height - area)} square units of the level uncovered`;
  return null;
}
