import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { toward } from './draw';

/*
 * The leaves and the flowers of the drawn plants (millimetres), each a shape of a few points that the painter fills and
 * a clump's outline is taken from (plants.ts). The light comes from the upper left: a leaf has one half in it and one
 * in shade along its rib, a flower a crescent of shade at its lower right.
 */

export type Point = readonly [x: number, y: number];
export type LeafKind = 'round' | 'narrow' | 'oval' | 'small' | 'broad';
export type Head = 'umbel' | 'pompom' | 'trumpet' | 'ball' | 'rays' | 'spike';
export type Petals = keyof typeof DRAWN.petals;

const TURN = Math.PI * 2;

/** One side of a leaf, from its stalk to its tip, for one 1 long with its stalk at the origin and its tip up: how far out, and how far along. */
const SIDES: Readonly<Record<LeafKind, readonly Point[]>> = {
  // A geranium's: round, in scallops, notched where the stalk meets it.
  round: [[0, 0.24], ...Array.from({ length: 13 }, (_, i): Point => {
    const a = -1.25 + (i / 12) * (1.25 + Math.PI / 2);
    const r = 0.5 * (0.93 + 0.1 * Math.abs(Math.sin(a * 2.55 + 0.35)));
    return i === 12 ? [0, 0.97] : [Math.cos(a) * r, 0.5 + Math.sin(a) * r];
  })],
  narrow: [[0, 0], [0.09, 0.22], [0.13, 0.46], [0.1, 0.72], [0, 1]],
  oval: [[0, 0], [0.17, 0.14], [0.26, 0.36], [0.24, 0.62], [0.12, 0.86], [0, 1]],
  small: [[0, 0], [0.2, 0.16], [0.3, 0.42], [0.25, 0.68], [0.12, 0.88], [0, 1]],
  // A hydrangea's: broad, saw-toothed, drawn out to its point.
  broad: [[0, 0], [0.16, 0.08], [0.24, 0.16], [0.3, 0.18], [0.32, 0.32], [0.38, 0.35], [0.36, 0.5], [0.39, 0.55], [0.31, 0.68], [0.3, 0.75], [0.16, 0.85], [0, 1]],
};

export interface Leaf {
  readonly kind: LeafKind;
  /** Its stalk's end: along the clump, and over the soil. */
  readonly x: number;
  readonly y: number;
  /** Which way it points from straight up, clockwise (rad), and its length. */
  readonly turn: number;
  readonly long: number;
  /** In the light, half in it, or in the deep of the clump, where it has no line round it. */
  readonly tone: 'lit' | 'mid' | 'deep';
  /** With the darker ring some leaves have. */
  readonly ring?: boolean;
}

/** A leaf's place for a point of its own: heights are up. */
function placed({ x, y, turn, long }: Leaf, [out, along]: Point): Point {
  const [s, c] = [Math.sin(turn), Math.cos(turn)];
  return [x + (out * c + along * s) * long, y + (along * c - out * s) * long];
}

export function leafShape(leaf: Leaf): Point[] {
  const side = SIDES[leaf.kind];
  return [...side, ...side.slice(1, -1).reverse().map(([out, along]): Point => [-out, along])].map((q) => placed(leaf, q));
}

/** Draw a leaf over the soil at `foot`, moved along by `shift`. */
export function drawLeaf(p: Print, leaf: Leaf, foot: number, [light, mid, deep, ink]: readonly [number, number, number, number], line: number, shift = 0): void {
  const down = (q: Point): Point => [q[0] + shift, foot - q[1]];
  const [lit, shade] = leaf.tone === 'lit' ? [light, mid] : leaf.tone === 'mid' ? [mid, deep] : [toward(deep, mid, 0.42), toward(deep, mid, 0.42)];
  p.corners(leafShape(leaf).map(down)).fill(lit);
  if (leaf.tone === 'deep') return;
  // The half that turns away from the light: which one, by how the leaf lies.
  const away = Math.cos(leaf.turn) * 0.6 + Math.sin(leaf.turn) * 0.8 > 0 ? 1 : -1;
  const half = SIDES[leaf.kind].map(([out, along]): Point => [out * away, along]);
  p.corners(half.map((q) => down(placed(leaf, q)))).fill(shade);
  if (leaf.ring) {
    const ring = Array.from({ length: 9 }, (_, i): Point => {
      const a = -0.5 + (i / 8) * (Math.PI + 1);
      return [Math.cos(a) * 0.27, 0.46 + Math.sin(a) * 0.27];
    });
    p.curve(ring.map((q) => down(placed(leaf, q))), true).stroke(deep, leaf.long * 0.08, 0.5);
  }
  if (line > 0) p.corners(leafShape(leaf).map(down)).stroke(ink, line, 0.9);
}

export interface Flower {
  readonly head: Head;
  readonly petals: Petals;
  readonly x: number;
  /** Its middle's height over the soil; a spike's foot's. */
  readonly y: number;
  readonly r: number;
}

/** How much flatter than wide a head is. */
const FLAT: Readonly<Record<Head, number>> = { umbel: 0.78, pompom: 0.86, trumpet: 0.96, ball: 0.84, rays: 0.8, spike: 1 };
/** How tall a spike is for its half width. */
const SPIKE = 5.8;

export function flowerShape({ head, x, y, r }: Flower): Point[] {
  if (head === 'spike') return ([[-0.95, -0.45], [-1.15, 0.6], [-0.85, 2.6], [-0.4, 4.9], [0, SPIKE], [0.4, 4.9], [0.85, 2.6], [1.15, 0.6], [0.95, -0.45]] as const).map(([a, b]) => [x + a * r, y + b * r]);
  return Array.from({ length: 24 }, (_, i): Point => [x + r * Math.cos((i / 24) * TURN), y + r * FLAT[head] * Math.sin((i / 24) * TURN)]);
}

/** A round of petals about the origin: `n` of them, `r` out and as wide as `wide` of it. */
function round(p: Print, n: number, r: number, wide: number, turn: number): void {
  const { c } = p;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = turn + (i / n) * TURN;
    const [x, y] = [Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56];
    c.moveTo(x + Math.cos(a) * r * 0.44, y + Math.sin(a) * r * 0.44);
    c.ellipse(x, y, r * 0.44, r * wide, a, 0, TURN);
  }
}

/** Where the florets of a domed head stand: rings of them, [how far out, how many], and one in the middle. */
function dome(rings: readonly (readonly [number, number])[], r: number, flat: number): Point[] {
  return rings.flatMap(([out, n], k) => Array.from({ length: n }, (_, i): Point => [Math.cos((i / n) * TURN + k * 0.5 + 0.2) * r * out, Math.sin((i / n) * TURN + k * 0.5 + 0.2) * r * out * flat]));
}

/** A head of many florets: a dome with their edge, pale where the light falls and a crescent of shade at its lower right. */
function cluster(p: Print, r: number, flat: number, petals: number, size: number, rings: readonly (readonly [number, number])[], [lit, shade, ink, pale]: readonly [number, number, number, number]): void {
  const { c } = p;
  const places = dome(rings, r, flat);
  const discs = (by: number): void => {
    c.beginPath();
    for (const [x, y] of places) {
      c.moveTo(x + by, y);
      c.arc(x, y, by, 0, TURN);
    }
    // No hole is left between them.
    c.moveTo(r * 0.6, 0);
    c.ellipse(0, 0, r * 0.6, r * 0.6 * flat, 0, 0, TURN);
  };
  discs(size + Math.max(r * 0.07, 4.5));
  p.fill(ink);
  discs(size);
  p.fill(shade);
  // All but the crescent.
  p.inside(
    () => discs(size),
    () => p.oval(-r * 0.24, -r * 0.28, r * 1.02, r * 0.94 * flat).fill(toward(lit, shade, 0.3)),
  );
  places.forEach(([x, y], i) => {
    const light = x * 0.7 + y;
    const colour = light < -r * 0.36 ? pale : light < r * 0.38 ? lit : toward(shade, lit, 0.2);
    p.at(x, y, (i * 0.9) % 1.5, 1, () => {
      round(p, petals, size * 0.96, petals === 4 ? 0.4 : 0.35, 0);
      p.fill(colour);
      p.oval(0, 0, size * 0.15).fill(toward(colour, ink, 0.4));
    });
  });
}

export function drawFlower(p: Print, { head, petals, x, y, r }: Flower, foot: number): void {
  const [lit, shade, ink, heart] = DRAWN.petals[petals];
  const { c } = p;
  const flat = FLAT[head];
  p.at(x, foot - y, 0, 1, () => {
    // A head seen a little from the side is flatter than it is wide, its petals with it.
    if (head === 'umbel') return cluster(p, r, flat, 5, r * 0.36, [[0.66, 8], [0.22, 3]], [lit, shade, ink, heart]);
    if (head === 'ball') return cluster(p, r, flat, 4, r * 0.27, [[0.75, 12], [0.4, 6], [0, 1]], [lit, shade, ink, toward(lit, heart, 0.45)]);
    if (head !== 'spike') c.scale(1, flat);
    if (head === 'pompom') {
      round(p, 9, r * 1.1, 0.3, 0.2);
      p.fill(ink);
      round(p, 9, r, 0.28, 0.2);
      p.fill(shade);
      p.at(-r * 0.08, -r * 0.1, 0, 1, () => {
        round(p, 9, r * 0.86, 0.26, 0.5);
        p.fill(lit);
        round(p, 7, r * 0.52, 0.3, 0.1);
        p.fill(shade);
        round(p, 6, r * 0.42, 0.3, 0.4);
        p.fill(heart);
      });
    } else if (head === 'trumpet') {
      round(p, 5, r * 1.1, 0.5, 0.3);
      p.fill(ink);
      round(p, 5, r, 0.47, 0.3);
      p.fill(lit);
      p.inside(() => round(p, 5, r, 0.47, 0.3), () => p.corners([[r * 0.1, r], [r * 1.1, -r * 0.5], [r * 1.2, r * 1.2]]).fill(shade));
      // The star down its throat.
      p.corners(Array.from({ length: 10 }, (_, i): Point => {
        const [a, d] = [0.3 + (i / 10) * TURN, i % 2 === 0 ? r * 0.74 : r * 0.2];
        return [Math.cos(a) * d, Math.sin(a) * d];
      })).fill(heart, 0.85);
      p.oval(0, 0, r * 0.15).fill(ink);
    } else if (head === 'rays') {
      const n = petals === 'daisy' ? 11 : 8;
      const wide = petals === 'daisy' ? 0.15 : 0.23;
      round(p, n, r * 1.1, wide + 0.05, 0.1);
      p.fill(ink);
      round(p, n, r, wide, 0.1);
      p.fill(lit);
      p.inside(() => round(p, n, r, wide, 0.1), () => p.corners([[0, r * 1.2], [r * 1.2, -r * 0.1], [r * 1.2, r * 1.2]]).fill(shade));
      p.oval(0, 0, r * 0.29, r * 0.25).fill(heart);
      p.oval(0, 0, r * 0.29, r * 0.25).stroke(ink, 4);
    } else {
      // A sage's spike: bells by turns left and right up a stem, each a tongue out and down, smaller to the tip, the dark between them.
      p.corners([[-r * 0.2, r * 0.45], [-r * 0.12, -SPIKE * r * 0.9], [r * 0.12, -SPIKE * r * 0.9], [r * 0.2, r * 0.45]]).fill(ink);
      for (const pass of [0, 1] as const) {
        const pad = pass ? 0 : 5;
        for (let j = 0; j < 7; j++) {
          const t = j / 7;
          const side = j % 2 === 0 ? -1 : 1;
          for (const [s, up, k] of [[side, 0, 1], [-side, 0.36, 0.86]] as const) {
            const long = r * (0.62 - 0.36 * t) * k;
            p.oval(s * long * 0.86, -r * (up + 5 * t), long + pad, long * 0.56 + pad, s * 0.62);
            p.fill(pass ? (s < 0 ? lit : shade) : ink);
          }
        }
        p.oval(0, -SPIKE * r * 0.93, r * 0.17 + pad, r * 0.36 + pad).fill(pass ? lit : ink);
      }
    }
  });
}
