import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { toward } from './draw';
import type { Point } from './leaves';

/*
 * A morning glory's leaf and its flowers, open and shut (each 100 across). The mesh cuts a leaf along its heart and a flower round
 * (climberMesh.ts), so past both lies the ink that bounds them.
 */

export const GLORIES = ['gloryBlue', 'gloryViolet', 'gloryPink'] as const;
export type GloryName = (typeof GLORIES)[number];
const PETALS = { gloryBlue: DRAWN.glory.blue, gloryViolet: DRAWN.glory.violet, gloryPink: DRAWN.glory.pink } as const;

/** One half of a leaf's heart, from the notch where its stalk meets it round to its tip: out from its rib and down along it (shares of the cell, whose tip is at its foot). */
export const HEART: readonly Point[] = [[0, 0.14], [0.13, 0.04], [0.3, 0.05], [0.43, 0.18], [0.45, 0.36], [0.36, 0.58], [0.2, 0.8], [0, 0.97]];

export function gloryLeaf(p: Print, deep: boolean): void {
  const [lit, mid, shade, ink] = DRAWN.glory.leaf;
  const [light, dark] = deep ? [toward(shade, mid, 0.35), shade] : [lit, mid];
  const side = (s: number, k = 1): Point[] => HEART.map(([x, y]) => [50 + s * x * 100 * k, 50 + (y - 0.5) * 100 * k]);
  p.box(-5, -5, 110, 110, ink);
  p.curve([...side(-1, 0.96), ...side(1, 0.96).reverse()]).fill(light);
  p.curve([...side(1, 0.96), [50, 60]]).fill(dark);
  // Its rib, and two veins to either side.
  p.curve([[50, 14], [51, 55], [50, 92]], true).stroke(deep ? ink : toward(shade, ink, 0.2), 3, 0.8);
  for (const s of [-1, 1]) {
    p.curve([[50, 20], [50 + s * 18, 24], [50 + s * 34, 33]], true).stroke(toward(dark, ink, 0.35), 2.4, 0.7);
    p.curve([[50, 38], [50 + s * 14, 46], [50 + s * 25, 58]], true).stroke(toward(dark, ink, 0.35), 2.2, 0.6);
  }
}

/** Open: a round trumpet, a pale star to its rim and light down its throat. */
export function glory(p: Print, name: GloryName): void {
  const [lit, shade, ink] = PETALS[name];
  p.box(-5, -5, 110, 110, ink);
  const rim: Point[] = Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * Math.PI * 2;
    const r = 45 + 2.5 * Math.cos(a * 5);
    return [50 + Math.sin(a) * r, 50 - Math.cos(a) * r];
  });
  p.curve(rim).fill(lit);
  p.inside(() => p.curve(rim), () => p.corners([[60, 110], [105, 25], [110, 110]]).fill(shade));
  p.corners(Array.from({ length: 10 }, (_, i): Point => {
    const [a, r] = [(i / 10) * Math.PI * 2, i % 2 === 0 ? 43 : 15];
    return [50 + Math.sin(a) * r, 50 - Math.cos(a) * r];
  })).fill(DRAWN.glory.star, 0.8);
  p.oval(50, 50, 15).fill(DRAWN.glory.throat);
}

/** Shut: furled to a twist before a leaf of its own. */
export function gloryShut(p: Print, name: GloryName): void {
  const [lit, shade, ink] = PETALS[name];
  const [, mid, dark, line] = DRAWN.glory.leaf;
  p.box(-5, -5, 110, 110, line);
  p.oval(50, 50, 47).fill(mid);
  p.inside(() => p.oval(50, 50, 47), () => p.corners([[50, -5], [110, -5], [110, 110], [50, 110]]).fill(dark));
  p.curve([[50, 8], [62, 30], [60, 58], [54, 84], [46, 84], [40, 58], [38, 30]]).fill(lit);
  p.curve([[50, 8], [62, 30], [60, 58], [54, 84], [50, 60]]).fill(shade);
  p.curve([[50, 8], [62, 30], [60, 58], [54, 84], [46, 84], [40, 58], [38, 30], [50, 8]], true).stroke(ink, 4);
}
