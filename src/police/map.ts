import type { Obstacle, Point, Rect } from '../levels/types';

/**
 * Police mode's street (PoliceScene). Two screens tall. Protestors enter along
 * the top (entrance) and leave along the bottom (exit). The street is at least
 * 200 units wide everywhere, so a barricade can later be placed across it at
 * any height: 330 between the side buildings, 215 at the two jutting blocks.
 * The jutting blocks on opposite sides make the protestors' route bend.
 */
export interface PoliceMap {
  width: number;
  height: number;
  /** Where the player (the officer) starts. */
  start: Point;
  /** Protestors appear inside this box. */
  entrance: Rect;
  /** Protestors who reach this box are gone and count as a breach. */
  exit: Rect;
  obstacles: Obstacle[];
}

export const POLICE_MAP: PoliceMap = {
  width: 540,
  height: 1920,
  start: { x: 270, y: 1700 },
  entrance: { x: 105, y: 0, width: 330, height: 80 },
  exit: { x: 105, y: 1840, width: 330, height: 80 },
  obstacles: [
    // West side: a row of buildings with narrow alleys between them, and one block jutting into the street.
    { type: 'building', x: 0, y: 90, width: 105, height: 420, color: '#c96f53' },
    { type: 'building', x: 0, y: 560, width: 220, height: 240, color: '#8a6fb0' },
    { type: 'building', x: 0, y: 850, width: 105, height: 440, color: '#5f8f7a' },
    { type: 'building', x: 0, y: 1340, width: 105, height: 490, color: '#d9a441' },
    // East side, with its jutting block further down.
    { type: 'building', x: 435, y: 90, width: 105, height: 560, color: '#6f88b8' },
    { type: 'building', x: 435, y: 700, width: 105, height: 380, color: '#c75b6d' },
    { type: 'building', x: 320, y: 1130, width: 220, height: 240, color: '#7a8f4f' },
    { type: 'building', x: 435, y: 1420, width: 105, height: 410, color: '#b5774a' },
    // Parked cars along the kerbs, out of the protestors' way.
    { type: 'car', x: 110, y: 230, width: 34, height: 70 },
    { type: 'car', x: 396, y: 860, width: 34, height: 70 },
    { type: 'car', x: 110, y: 1500, width: 34, height: 70 },
  ],
};
