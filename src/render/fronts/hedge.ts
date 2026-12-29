import { DRAWN } from '../../palette';
import { createRandom } from '../../sim/random';
import type { Print } from '../posters/print';
import { toward } from './draw';
import { plantSize } from './layout';
import { drawLeaf, leafShape, type Leaf, type Point } from './leaves';

/*
 * A platform's hedge (millimetres), a piece that goes on into its own copy: one mass in three flat tones, as the hedges of
 * the hamlets behind it are painted. Its crown is in the light and hangs over the middle tone in lobes, no two alike; its foot is
 * deep, with an edge in lobes too; and a few single leaves catch the light between them.
 */

const [WIDE, HIGH] = plantSize('hedge');
const TURN = Math.PI * 2;

/** The top the shears left, over the foot: it rises and falls a little. */
const topAt = (x: number): number => HIGH * 0.925 + 17 * Math.sin((x / WIDE) * TURN + 0.6) + 11 * Math.sin((x / WIDE) * 2 * TURN + 2.1);

/** Lobes along a line: where the middle of each is, half its width (shares of the width), and the height its tip is at (a share of the height). */
type Lobe = readonly [at: number, half: number, tip: number];
const CROWN: readonly Lobe[] = [[0.1, 0.17, 0.62], [0.33, 0.075, 0.76], [0.46, 0.09, 0.7], [0.62, 0.13, 0.55], [0.8, 0.06, 0.79], [0.9, 0.055, 0.74]];
const FOOT: readonly Lobe[] = [[0.02, 0.07, 0.27], [0.19, 0.13, 0.37], [0.36, 0.08, 0.28], [0.47, 0.07, 0.24], [0.72, 0.19, 0.34], [0.93, 0.05, 0.25]];

/** The height of an edge at `x` that lies at `rest` and swells out to its lobes. */
function edge(lobes: readonly Lobe[], x: number, rest: number): number {
  let out = 0;
  for (const [at, half, tip] of lobes) {
    for (const shift of [-1, 0, 1]) {
      const t = (x / WIDE - at - shift) / half;
      const by = Math.abs(t) < 1 ? (tip - rest) * Math.sqrt(1 - t * t) : 0;
      if (Math.abs(by) > Math.abs(out)) out = by;
    }
  }
  return HIGH * (rest + out);
}
const crownFoot = (x: number): number => edge(CROWN, x, 0.84);
const footTop = (x: number): number => edge(FOOT, x, 0.2);

const leaf = (x: number, y: number, turn: number, long: number, tone: Leaf['tone']): Leaf => ({ kind: 'small', x, y, turn, long, tone });

/** Its leaves are laid out once: along its top, along the edges of its tones, and the few single ones. */
const rng = createRandom(8121);
const along = (step: number, place: (x: number, i: number) => Leaf): Leaf[] => Array.from({ length: Math.round(WIDE / step) }, (_, i) => place(((i + rng.range(0.15, 0.85)) * WIDE) / Math.round(WIDE / step), i));
const size = (): number => rng.range(36, 46);
const TOP = along(23, (x) => leaf(x, topAt(x) - rng.range(26, 40), rng.range(-0.75, 0.75), size(), 'lit'));
const HANGING = along(17, (x) => leaf(x, crownFoot(x) + 24, Math.PI + rng.range(-0.9, 0.9), size(), 'lit'));
const RISING = along(18, (x) => leaf(x, footTop(x) - 20, rng.range(-0.8, 0.8), size(), 'deep'));
const SINGLE = ([[0.02, 0.45], [0.16, 0.5], [0.19, 0.44], [0.36, 0.55], [0.4, 0.42], [0.52, 0.36], [0.6, 0.52], [0.635, 0.6], [0.78, 0.5], [0.8, 0.58], [0.95, 0.5], [0.68, 0.28]] as const).map(([x, y]) => leaf(x * WIDE, y * HIGH, rng.range(-1.1, 1.1), rng.range(38, 46), 'lit'));

/** What stands along its top, for its outline. */
export const HEDGE_SHAPES: readonly (readonly Point[])[] = [
  [[0, 0], ...Array.from({ length: 41 }, (_, i): Point => [(i / 40) * WIDE, topAt((i / 40) * WIDE)]), [WIDE, 0]],
  ...TOP.map(leafShape),
];

/** The hedge, over all of its cell: its own copies fill the margins at its sides. */
export function hedge(p: Print): void {
  const { hedge: tones } = DRAWN.leaves;
  const [light, mid, deep, ink] = tones;
  const past = 120;
  const xs = Array.from({ length: 97 }, (_, i) => -past + ((WIDE + 2 * past) * i) / 96);
  const wrap = (x: number): number => ((x % WIDE) + WIDE) % WIDE;
  const down = (line: (x: number) => number): Point[] => xs.map((x) => [x, HIGH - line(wrap(x))]);
  const all = (leaves: readonly Leaf[], draw: (l: Leaf, shift: number) => void): void => {
    for (const l of leaves) for (const shift of [-WIDE, 0, WIDE]) if (l.x + shift > -past && l.x + shift < WIDE + past) draw(l, shift);
  };
  const flat = (leaves: readonly Leaf[], colour: number): void => all(leaves, (l, shift) => void p.corners(leafShape(l).map(([x, y]) => [x + shift, HIGH - y])).fill(colour));
  // The middle tone, a little cooler than the leaves in it.
  const middle = toward(mid, deep, 0.62);
  const dark = toward(deep, ink, 0.5);
  p.box(-past, -past, WIDE + 2 * past, HIGH + 2 * past, ink);
  p.corners([...down(topAt), [WIDE + past, HIGH + past], [-past, HIGH + past]]).fill(middle);
  // Masses of leaves in one tone, each an uneven heap of them: nothing of it is an even row.
  const { random } = p;
  const mass = (x: number, y: number, rx: number, ry: number, n: number, colour: number): void =>
    flat(Array.from({ length: n }, () => {
      const [a, r] = [random.range(0, TURN), Math.sqrt(random.next())];
      return leaf(x * WIDE + Math.cos(a) * r * rx, y * HIGH + Math.sin(a) * r * ry - 18, random.range(-1.9, 1.9), random.range(36, 46), 'mid');
    }), colour);
  const deeper = toward(middle, dark, 0.5);
  for (const [x, y, rx, ry, n] of [[0.03, 0.42, 62, 26, 11], [0.25, 0.6, 46, 40, 11], [0.34, 0.49, 30, 16, 5], [0.41, 0.4, 40, 22, 7], [0.6, 0.46, 34, 40, 9], [0.7, 0.64, 44, 22, 8], [0.8, 0.45, 48, 20, 7], [0.97, 0.56, 30, 22, 5]] as const) mass(x, y, rx, ry, n, deeper);
  // The foot.
  p.corners([...down(footTop), [WIDE + past, HIGH + past], [-past, HIGH + past]]).fill(dark);
  flat(RISING, dark);
  for (const [x, y, rx, ry, n] of [[0.13, 0.1, 40, 14, 5], [0.36, 0.17, 30, 18, 4], [0.57, 0.08, 44, 14, 5], [0.64, 0.27, 30, 16, 4], [0.9, 0.15, 40, 18, 5]] as const) mass(x, y, rx, ry, n, toward(dark, middle, 0.3));
  // The crown, its lobes hanging over the middle.
  const crown = toward(light, mid, 0.5);
  p.corners([...down(topAt), ...down(crownFoot).reverse()]).fill(crown);
  flat(HANGING, crown);
  // Between its lobes, and under them, the shade comes up into it; on the shoulder of each, to the left, the light is full.
  for (const [x, y, rx, ry, n] of [[0.27, 0.86, 26, 30, 8], [0.395, 0.82, 18, 34, 6], [0.545, 0.86, 22, 36, 7], [0.75, 0.86, 24, 36, 8], [0.97, 0.85, 26, 30, 7], [0.14, 0.7, 56, 16, 8], [0.65, 0.65, 46, 20, 8]] as const) mass(x, y, rx, ry, n, toward(mid, deep, 0.12));
  for (const [x, y, rx, ry, n] of [[0.075, 0.84, 108, 40, 34], [0.33, 0.88, 40, 20, 11], [0.455, 0.86, 48, 30, 15], [0.6, 0.82, 78, 52, 30], [0.795, 0.89, 30, 18, 8], [0.895, 0.87, 34, 26, 10]] as const) mass(x, y, rx, ry, n, light);
  flat(TOP, light);
  all(SINGLE, (l, shift) => drawLeaf(p, l, HIGH, tones, 0, shift));
}
