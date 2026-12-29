import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { toward } from './draw';
import { FRONT_CELLS, frontHeight } from './layout';
import type { Point } from './leaves';

/* A sunflower (clumpMesh.ts sets it together): its head and a bud that opens, 100 and 144 across, and one of its leaves in millimetres. */

/** The petals of its head, which its mesh is cut to as well, and how far out the hollows between them lie. */
export const SUNFLOWER = { petals: 14, hollow: 0.74 } as const;

/** A head: two rounds of petals and a heart of seeds. */
export function sunflower(p: Print): void {
  const [lit, shade, ink] = DRAWN.petals.sunflower;
  const { petals: n } = SUNFLOWER;
  const { c } = p;
  p.box(-10, -10, 120, 120, ink);
  const ray = (a: number, r: number, wide: number): void => {
    c.beginPath();
    c.moveTo(0, 0);
    const [x, y, sx, sy] = [Math.cos(a), Math.sin(a), -Math.sin(a) * wide, Math.cos(a) * wide];
    c.quadraticCurveTo(x * r * 0.62 + sx, y * r * 0.62 + sy, x * r, y * r);
    c.quadraticCurveTo(x * r * 0.62 - sx, y * r * 0.62 - sy, 0, 0);
    c.closePath();
  };
  p.at(50, 50, 0, 1, () => {
    const step = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      ray((i + 0.5) * step, 43, 11);
      p.fill(shade);
    }
    for (let i = 0; i < n; i++) {
      const a = i * step - Math.PI / 2;
      ray(a, 49, 12.5);
      // Those turned down and away from the light are in shade.
      p.fill(Math.sin(a) + Math.cos(a) * 0.6 > 0.55 ? toward(shade, lit, 0.35) : lit);
      ray(a, 49, 12.5);
      p.stroke(ink, 1.2);
      p.corners([[Math.cos(a) * 22, Math.sin(a) * 22], [Math.cos(a) * 36, Math.sin(a) * 36]], true).stroke(shade, 1.4);
    }
    const [rim, deep, seed] = DRAWN.heart;
    p.oval(0, 0, 20.5).fill(rim);
    p.oval(0, 0, 20.5).stroke(ink, 1.6);
    p.oval(1.4, 1.6, 14.5).fill(deep);
    for (let i = 0; i < 46; i++) {
      const [a, r] = [i * 2.39996, 2.8 * Math.sqrt(i)];
      p.oval(Math.cos(a) * r, Math.sin(a) * r, 0.85).fill(seed, r < 13 ? 0.75 : 1);
    }
  });
}

const LEAF_WIDE = FRONT_CELLS.sunflowerLeaf[4];
const LEAF_HIGH = frontHeight('sunflowerLeaf');
/** Half of the leaf from its stalk to its tip (mm): a heart, its edge in teeth. */
const LEAF_SIDE: readonly Point[] = [[0, 24], [20, 9], [44, 8], [58, 26], [62, 46], [66, 50], [63, 76], [65, 82], [56, 108], [57, 114], [44, 140], [43, 147], [27, 172], [24, 180], [0, 212]];

/** How far out the leaf reaches at `t` of its length (a share of half its cell's width), a little over its line. */
export function leafReach(t: number): number {
  const y = t * LEAF_HIGH;
  let out = 0;
  LEAF_SIDE.forEach(([bx, by], i) => {
    const [ax, ay] = LEAF_SIDE[Math.max(i - 1, 0)]!;
    if (ay !== by && y >= Math.min(ay, by) && y <= Math.max(ay, by)) out = Math.max(out, ax + ((bx - ax) * (y - ay)) / (by - ay));
  });
  return Math.min((out + 5) / (LEAF_WIDE / 2), 1);
}

/** A leaf, its stalk's end up: lit on one side of its rib, in shade on the other, with its veins and a line round it. */
export function sunflowerLeaf(p: Print): void {
  const [light, mid, deep, ink] = DRAWN.leaves.hydrangea;
  p.box(-10, -10, LEAF_WIDE + 20, LEAF_HIGH + 20, ink);
  p.at(LEAF_WIDE / 2, 0, 0, 1, () => {
    const half = (s: number): Point[] => LEAF_SIDE.map(([x, y]) => [x * s, y]);
    p.corners([...half(1), ...half(-1).reverse()]).fill(light);
    p.corners(half(1)).fill(mid);
    for (const [y, x, up] of [[60, 50, 34], [104, 42, 72], [146, 28, 118]] as const) {
      p.corners([[0, y - 16], [x, up + 34]], true).stroke(deep, 5);
      p.corners([[0, y - 16], [-x, up + 34]], true).stroke(mid, 5);
    }
    p.corners([[0, 14], [0, 206]], true).stroke(toward(light, DRAWN.white, 0.35), 5);
    p.corners([...half(1), ...half(-1).reverse()]).stroke(ink, 4);
  });
}

/** A bud half open: green leaves folded up round the first yellow of its petals. */
export function sunflowerBud(p: Print): void {
  const [lit, shade, ink] = DRAWN.petals.sunflower;
  const [light, mid, deep, dark] = DRAWN.leaves.hydrangea;
  const high = frontHeight('sunflowerBud');
  p.box(-10, -10, LEAF_WIDE + 20, high + 20, dark);
  p.at(LEAF_WIDE / 2, high * 0.56, 0, 1, () => {
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI / 2 + (i - 4) * 0.27;
      p.corners([[-16, 14], [Math.cos(a) * 80 - 9, Math.sin(a) * 80 + 8], [Math.cos(a) * 92, Math.sin(a) * 92], [Math.cos(a) * 80 + 9, Math.sin(a) * 80 + 8], [16, 14]]).fill(i % 2 === 0 ? lit : shade);
      p.corners([[0, 0], [Math.cos(a) * 92, Math.sin(a) * 92]], true).stroke(ink, 2.5, 0.6);
    }
    p.oval(0, 12, 54, 50).fill(mid);
    p.inside(() => p.oval(0, 12, 54, 50), () => p.oval(-16, 0, 52, 46).fill(light));
    p.oval(0, 12, 54, 50).stroke(dark, 4);
    for (let i = 0; i < 6; i++) {
      const x = -50 + i * 20;
      p.corners([[x - 13, 26], [x * 1.12, -44 + Math.abs(x) * 0.2], [x + 13, 26]]).fill(x < 6 ? light : mid);
      p.corners([[x - 13, 26], [x * 1.12, -44 + Math.abs(x) * 0.2], [x + 13, 26]], true).stroke(deep, 4);
    }
  });
}
