import Phaser from 'phaser';
import { COLORS } from '../config';
import type { LightData, Obstacle, Point, Rect } from '../levels/types';

// The street art shared by the story levels (GameScene) and Police mode: the
// road, sidewalks, start pad and finish zone, and the drawing of one obstacle.

/** What paintStreet needs of a level. */
export interface StreetLevel {
  width: number;
  height: number;
  start: Point;
  finish: Rect;
  night?: { lights: LightData[] };
}

export function paintStreet(g: Phaser.GameObjects.Graphics, level: StreetLevel): void {
  const { width, height } = level;
  // The sidewalks are only the two side strips: the road covers the middle, so nothing is filled twice.
  g.fillStyle(COLORS.sidewalk, 1).fillRect(0, 0, 125, height).fillRect(width - 125, 0, 125, height);
  g.fillStyle(COLORS.road, 1).fillRect(125, 0, width - 250, height);
  paintStreetMarks(g, level);
}

/** What lies on top of the ground: the dashed centre line, the start pad, the finish zone and the lamp pools. The painted ground draws these too. */
export function paintStreetMarks(g: Phaser.GameObjects.Graphics, level: StreetLevel, pools = true, lanes?: Rect[]): void {
  const { width, height, start, finish } = level;
  // Dashed centre line; with `lanes` (the painted ground's street rects) only where it lies on one of them.
  g.fillStyle(COLORS.laneMark, 0.8);
  for (let y = 20; y < height; y += 60) {
    if (!lanes) {
      g.fillRect(width / 2 - 3, y, 6, 30);
      continue;
    }
    for (const r of lanes) {
      if (width / 2 - 3 < r.x || width / 2 + 3 > r.x + r.width) continue;
      const y0 = Math.max(y, r.y), y1 = Math.min(y + 30, r.y + r.height);
      if (y1 > y0) g.fillRect(width / 2 - 3, y0, 6, y1 - y0);
    }
  }

  // Start pad and finish zone with a checkered line.
  g.fillStyle(COLORS.start, 0.5).fillCircle(start.x, start.y, 34);
  g.fillStyle(COLORS.finish, 0.35).fillRect(finish.x, finish.y, finish.width, finish.height);
  const sq = 18;
  for (let x = finish.x; x < finish.x + finish.width; x += sq) {
    const odd = Math.floor((x - finish.x) / sq) % 2;
    g.fillStyle(odd ? 0x000000 : 0xffffff, 1).fillRect(x, finish.y + finish.height - sq, sq, sq / 2);
    g.fillStyle(odd ? 0xffffff : 0x000000, 1).fillRect(x, finish.y + finish.height - sq / 2, sq, sq / 2);
  }
  if (level.night && pools) {
    for (const l of level.night.lights) {
      g.fillStyle(0xffe8a0, 0.1).fillCircle(l.x, l.y, l.radius);
      g.fillStyle(0xffe8a0, 0.1).fillCircle(l.x, l.y, l.radius * 0.6);
    }
  }
}

export function drawObstacle(g: Phaser.GameObjects.Graphics, o: Obstacle, index: number): void {
  const palette = o.type === 'building' ? COLORS.building : COLORS.car;
  const color = o.color ? Phaser.Display.Color.HexStringToColor(o.color).color : palette[index % palette.length];
  // Drop shadow.
  g.fillStyle(0x000000, 0.25).fillRoundedRect(o.x + 4, o.y + 5, o.width, o.height, o.type === 'car' ? 8 : 2);
  if (o.style === 'water') {
    g.clear(); // no shadow: water lies below the quay
    g.fillStyle(o.color ? color : 0x2f6f9a, 1).fillRect(o.x, o.y, o.width, o.height);
    g.fillStyle(0xffffff, 0.18);
    for (let y = o.y + 20; y < o.y + o.height; y += 46) {
      for (let x = o.x + 8 + ((y / 46) % 2) * 18; x < o.x + o.width - 20; x += 38) g.fillRoundedRect(x, y, 16, 3, 1.5);
    }
    g.fillStyle(0x6b4f35, 1).fillRect(o.x + o.width - 5, o.y, 5, o.height); // quay edge
  } else if (o.style === 'cityhall') {
    drawCityHall(g, o);
  } else if (o.type === 'building') {
    g.fillStyle(color, 1).fillRect(o.x, o.y, o.width, o.height);
    // Roof inset and a couple of rooftop boxes.
    g.lineStyle(3, 0x000000, 0.2).strokeRect(o.x + 6, o.y + 6, o.width - 12, o.height - 12);
    g.fillStyle(0xffffff, 0.18);
    g.fillRect(o.x + o.width * 0.25, o.y + o.height * 0.3, Math.min(24, o.width * 0.3), Math.min(18, o.height * 0.2));
    g.fillRect(o.x + o.width * 0.55, o.y + o.height * 0.65, Math.min(18, o.width * 0.25), Math.min(14, o.height * 0.15));
  } else if (o.style === 'squad-van') {
    // White van with a blue stripe, a roof light bar and a decibel meter dish.
    g.fillStyle(0xeef1f5, 1).fillRoundedRect(o.x, o.y, o.width, o.height, 6);
    const vertical = o.height >= o.width;
    g.fillStyle(0x2f5fb3, 1);
    if (vertical) g.fillRect(o.x + o.width / 2 - 4, o.y + 4, 8, o.height - 8);
    else g.fillRect(o.x + 4, o.y + o.height / 2 - 4, o.width - 8, 8);
    g.fillStyle(0x223344, 0.9);
    if (vertical) g.fillRoundedRect(o.x + 5, o.y + 6, o.width - 10, 12, 3);
    else g.fillRoundedRect(o.x + 6, o.y + 5, 12, o.height - 10, 3);
    g.fillStyle(0x4a7bd0, 1).fillRect(o.x + o.width / 2 - 9, o.y + o.height / 2 - 3, 18, 6);
    g.fillStyle(0x9aa0aa, 1).fillCircle(o.x + o.width * 0.72, o.y + o.height * 0.7, 6);
  } else {
    g.fillStyle(color, 1).fillRoundedRect(o.x, o.y, o.width, o.height, 8);
    // Windows: front and back windscreens along the long side.
    const vertical = o.height >= o.width;
    g.fillStyle(0x223344, 0.85);
    if (vertical) {
      g.fillRoundedRect(o.x + 5, o.y + o.height * 0.22, o.width - 10, o.height * 0.18, 3);
      g.fillRoundedRect(o.x + 5, o.y + o.height * 0.62, o.width - 10, o.height * 0.14, 3);
    } else {
      g.fillRoundedRect(o.x + o.width * 0.22, o.y + 5, o.width * 0.18, o.height - 10, 3);
      g.fillRoundedRect(o.x + o.width * 0.62, o.y + 5, o.width * 0.14, o.height - 10, 3);
    }
  }
}

/**
 * City hall (chapter 8): a pale stone facade with columns, a pediment and steps at its foot. GameScene lays the
 * painted city-hall backdrop over this when the image loads; this drawing is the fallback.
 */
function drawCityHall(g: Phaser.GameObjects.Graphics, o: Obstacle): void {
  const { x, y, width: w, height: h } = o;
  g.fillStyle(0xd8c9a8, 1).fillRect(x, y, w, h);
  g.fillStyle(0x6f6a7c, 1).fillRect(x, y, w, h * 0.18); // roof
  const cx = x + w / 2;
  g.fillStyle(0xc2b18c, 1).fillTriangle(cx - w * 0.22, y + h * 0.36, cx + w * 0.22, y + h * 0.36, cx, y + h * 0.18);
  g.fillStyle(0xeee3c8, 1);
  for (let k = 0; k < 8; k++) g.fillRect(cx - w * 0.2 + (k * w * 0.4) / 7 - 5, y + h * 0.38, 10, h * 0.42);
  g.fillStyle(0x8a7d62, 1).fillRect(cx - 18, y + h * 0.56, 36, h * 0.24); // door
  g.fillStyle(0xbfb091, 1);
  for (let k = 0; k < 3; k++) g.fillRect(x + w * 0.2 - k * 8, y + h * 0.8 + k * (h * 0.066), w * 0.6 + k * 16, h * 0.066 - 2); // steps
  g.fillStyle(0xb32f3a, 1).fillRect(x + w * 0.12, y + h * 0.3, 10, h * 0.3).fillRect(x + w * 0.86, y + h * 0.3, 10, h * 0.3); // banners
}
