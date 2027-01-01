// With the ending, as scripts/first-paint.ts, which the build's own config loads, reads this too.
import { SKY_STOPS_DEG } from '../config.ts';
import type { Palette } from '../palette';

// The first paint's sky: index.html's at build time, and while riding the veil's (firstPaint.ts).

/**
 * How far down the page each of the sky's colours lies (%), by its height in the sky ({@link SKY_STOPS_DEG}):
 * mostly the deep sky, on which the words are read, and the pale horizon at the foot of it.
 */
export const SKY_AT: Readonly<Record<(typeof SKY_STOPS_DEG)[number], number>> = { 0: 100, 3.5: 95, 7: 87, 10.5: 76, 15: 50, 40: 0 };

export const hex = (colour: number): string => `#${colour.toString(16).padStart(6, '0')}`;

/** An hour's sky as a background for the page. */
export function skyGradient({ skyAway }: Pick<Palette, 'skyAway'>): string {
  const stops = SKY_STOPS_DEG.map((deg, i) => `${hex(skyAway[i]!)} ${SKY_AT[deg]}%`);
  return `linear-gradient(${stops.reverse().join(', ')})`;
}
