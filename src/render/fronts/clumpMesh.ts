import { hash } from '../../sim/random';
import { frontCell, plantCell, type AtlasCell } from '../stationAtlas';
import type { TrimWriter, V3 } from '../stationMesh';
import { CAT_OUTLINE, type CatName } from './cat';
import { FRONT_CELLS, frontHeight } from './layout';
import type { Outline } from './outline';
import { FAR_OUTLINES, OUTLINES, outlineAt, type ClumpName } from './plants';
import { leafReach, SUNFLOWER } from './sunflower';

/* The drawn plants as meshes: cut along the outlines their painter keeps to (outline.ts), as nothing here is see-through. */

/** What a planter is planted with, a kind a planter; and what a notice board shows. */
export const PLANTER_KINDS = ['geranium', 'marigold', 'petunia'] as const satisfies readonly ClumpName[];
const SALT_KIND = 0x9e1f;
/** Which of `kinds` stands at a place along the line (m). */
export const kindAt = <T>(kinds: readonly T[], at: number): T => kinds[hash(Math.round(at * 10) >>> 0, SALT_KIND) % kinds.length]!;

/** Plants are lit as the tufts they are, from above and before. */
const LIGHT: V3 = [0, 0.8, 0.6];
const FRONT: V3 = [0, 0, 1];

export interface ClumpPlace {
  /** Its two ends along the line, and what of it to draw where something cuts it off. */
  readonly x0: number;
  readonly x1: number;
  readonly from?: number;
  readonly to?: number;
  readonly foot: number;
  /** Its cell's height: its tallest stands a little under it. */
  readonly height: number;
  readonly lateral: number;
  /** How far its top leans away from the track (m). */
  readonly lean?: number;
  /** Turned round, so that two of a kind don't stand alike. */
  readonly flip?: boolean;
  /** How much of that height it has at `x`, as a share: where a run of them must not look like one after another. */
  readonly swell?: (x: number) => number;
  /** Cut roughly, where nobody looks at it. */
  readonly far?: boolean;
}

type Uv = readonly [number, number];
type Corner = { readonly at: V3; readonly uv: Uv };

/** Where a point of a clump's picture (0–1 across it and up it) stands, and where it is in the atlas. */
function placer(name: ClumpName, { x0, x1, foot, height, lateral, lean = 0, flip = false, swell }: ClumpPlace): (t: number, h: number) => Corner {
  const { u0, u1, v0, v1 } = plantCell(name);
  const across = (t: number): number => x0 + (x1 - x0) * (flip ? 1 - t : t);
  return (t, h) => ({ at: [across(t), foot + height * h * (swell ? swell(across(t)) : 1), -(lateral + lean * h)], uv: [u0 + (u1 - u0) * t, v0 + (v1 - v0) * h] });
}
const face = (w: TrimWriter, corners: readonly [Corner, Corner, Corner, Corner]): void => {
  const [a, b, c, d] = corners;
  w.quad([a.at, b.at, c.at, d.at], [a.uv, b.uv, c.uv, d.uv], FRONT, LIGHT);
};

/** A clump of plants facing the track. */
export function clumpAt(w: TrimWriter, name: ClumpName, place: ClumpPlace): void {
  const { x0, x1, from = x0, to = x1, flip = false, far = false } = place;
  const line: Outline = (far ? FAR_OUTLINES : OUTLINES)[name];
  const put = placer(name, place);
  const across = (x: number): number => {
    const t = Math.min(Math.max((x - x0) / (x1 - x0), 0), 1);
    return flip ? 1 - t : t;
  };
  const [ta, tb] = [across(from), across(to)].sort((a, b) => a - b) as [number, number];
  const cuts = [ta, ...line.map(([t]) => t).filter((t) => t > ta + 1e-3 && t < tb - 1e-3), tb].filter((t) => t >= line[0]![0] - 1e-9 && t <= line.at(-1)![0] + 1e-9);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i]!, cuts[i + 1]!];
    const [[topA, footA], [topB, footB]] = [outlineAt(line, a), outlineAt(line, b)];
    face(w, [put(a, footA), put(b, footB), put(b, topB), put(a, topA)]);
  }
}

/** The leaves in which a clump that is cut off at `x` ends there, standing up to `reach` (m) past it to the side `out`, so that it has no ruled edge. */
export function clumpEnd(w: TrimWriter, name: ClumpName, place: ClumpPlace, x: number, out: 1 | -1, reach: number): void {
  const { x0, x1, flip = false } = place;
  const put = placer(name, place);
  const t = (x - x0) / (x1 - x0);
  const on = flip ? 1 - t : t;
  const step = ((flip ? -out : out) * reach) / (x1 - x0);
  const [top] = outlineAt(OUTLINES[name], Math.min(Math.max(on, 0), 1));
  const n = 9;
  for (let i = 0; i < n; i++) {
    const [h0, h1] = [(top * i) / n, (top * (i + 1)) / n];
    // Longer and shorter by turns, each to a blunt tip.
    const by = step * [1, 0.45, 0.8, 0.3, 0.95][i % 5]!;
    const tip = h0 + (h1 - h0) * (i % 2 === 0 ? 0.35 : 0.6);
    face(w, [put(on, h0), put(on + by, tip - (h1 - h0) * 0.2), put(on + by, tip + (h1 - h0) * 0.2), put(on, h1)]);
  }
}

/**
 * A disc's picture on a mesh of `sides` pieces about (x, y), every other corner drawn in to `hollow` of `r`; it reads left to right on screen, where the world is a mirror image.
 * Turned aside by `turn` (rad), it is narrower, and its middle stands out of its rim.
 */
function round(w: TrimWriter, { u0, u1, v0, v1 }: AtlasCell, x: number, y: number, z: number, r: number, sides: number, hollow: number, normal: V3, turn = 0): void {
  const corner = (k: number): { at: V3; uv: readonly [number, number] } => {
    const a = (k / sides) * Math.PI * 2;
    const out = k % 2 === 0 ? 1 : hollow;
    const [s, c] = [Math.sin(a) * out, Math.cos(a) * out];
    return { at: [x + s * r * Math.cos(turn), y + c * r, z - s * r * Math.sin(turn)], uv: [(u0 + u1) / 2 - (s * (u1 - u0)) / 2, (v0 + v1) / 2 + (c * (v1 - v0)) / 2] };
  };
  const middle = { at: [x + Math.sin(turn) * r * 0.22, y, z + r * 0.06 * Math.sign(Math.abs(turn))] as V3, uv: [(u0 + u1) / 2, (v0 + v1) / 2] as const };
  for (let k = 0; k < sides; k += 2) {
    const [a, b, c] = [corner(k - 1), corner(k), corner(k + 1)];
    w.quad([middle.at, a.at, b.at, c.at], [middle.uv, a.uv, b.uv, c.uv], FRONT, normal);
  }
}

/** A sunflower's head: a star of its petals where it is looked at, a rounder one of fewer pieces farther off; turned aside a little, or not. */
export const sunflowerAt = (w: TrimWriter, x: number, y: number, lateral: number, r: number, near: boolean, turn = 0): void =>
  round(w, frontCell('sunflower'), x, y, -lateral, r, near ? SUNFLOWER.petals * 2 : 8, near ? SUNFLOWER.hollow : 1, [0, 0.6, 0.8], turn);

/** The bud's outline, round its middle (shares of half its cell). */
const BUD: readonly Uv[] = [[-0.34, -0.72], [0.34, -0.72], [0.8, -0.38], [0.86, 0.3], [0.5, 0.94], [-0.5, 0.94], [-0.86, 0.3], [-0.8, -0.38]];
/** A sunflower's bud, half open, `r` half as wide. */
export function budAt(w: TrimWriter, x: number, y: number, lateral: number, r: number): void {
  const { u0, u1, v0, v1 } = frontCell('sunflowerBud');
  const [, , cw, ch] = FRONT_CELLS.sunflowerBud;
  const put = ([a, b]: Uv): Corner => ({ at: [x + a * r, y + (b * r * ch) / cw, -lateral], uv: [(u0 + u1) / 2 - (a * (u1 - u0)) / 2, (v0 + v1) / 2 + (b * (v1 - v0)) / 2] });
  const at = BUD.map(put);
  for (const [a, b, c, d] of [[0, 1, 2, 7], [7, 2, 3, 6], [6, 3, 4, 5]] as const) face(w, [at[a]!, at[b]!, at[c]!, at[d]!]);
}

/** A sunflower's leaf, `long` (m), out of its stem at (x, y) to the side `out`: up a little and then hanging, its upper half in the light; in one piece where nobody looks. */
export function sunflowerLeafAt(w: TrimWriter, x: number, y: number, lateral: number, out: 1 | -1, long: number, near: boolean): void {
  const { u0, u1, v0, v1 } = frontCell('sunflowerLeaf');
  const pieces = near ? 4 : 1;
  const half = (long * FRONT_CELLS.sunflowerLeaf[4]) / frontHeight('sunflowerLeaf') / 2;
  let [cx, cy] = [x, y];
  let before: readonly [Corner, Corner] | null = null;
  for (let i = 0; i <= pieces; i++) {
    const t = i / pieces;
    // From rising a little to hanging by some 50 degrees.
    const rise = 0.4 - 1.3 * t;
    if (i > 0) {
      cx += (out * Math.cos(rise + 0.65 / pieces) * long) / pieces;
      cy += (Math.sin(rise + 0.65 / pieces) * long) / pieces;
    }
    const wide = near ? leafReach(Math.min(Math.max(t, 0.06), 0.94)) : 0.9 - 0.5 * t;
    // It lies open to the sky and to the track, its lower edge towards us.
    const edge = (s: 1 | -1): Corner => ({
      at: [cx - out * Math.sin(rise) * half * wide * 0.8 * s, cy + Math.cos(rise) * half * wide * 0.8 * s, -lateral - half * wide * 0.5 * s],
      uv: [(u0 + u1) / 2 - (s * wide * (u1 - u0)) / 2, v1 - (v1 - v0) * t],
    });
    const now = [edge(1), edge(-1)] as const;
    if (before) face(w, [before[1], now[1], now[0], before[0]]);
    before = now;
  }
}

/** A clock's dial, without its hands. */
export const dialAt = (w: TrimWriter, x: number, y: number, lateral: number, r: number): void => round(w, frontCell('clock'), x, y, -lateral, r, 24, 1, FRONT);

/** How far a cat's ends lie behind its middle (m): it is round, as far as is seen. */
const CAT_ROUND_M = 0.07;
/** A cat asleep, from `x0` to `x1`, its head at the first of them if `flip`. */
export function catAt(w: TrimWriter, name: CatName, x0: number, x1: number, foot: number, height: number, lateral: number, flip: boolean): void {
  const { u0, u1, v0, v1 } = frontCell(name);
  const at = ([t, h]: readonly [number, number]): { at: (up: number) => V3; uv: (up: number) => readonly [number, number] } => {
    const x = x0 + (x1 - x0) * (flip ? 1 - t : t);
    const z = -(lateral + CAT_ROUND_M * Math.abs(2 * t - 1) ** 3);
    return { at: (up) => [x, foot + height * h * up, z], uv: (up) => [u0 + (u1 - u0) * t, v0 + (v1 - v0) * h * up] };
  };
  for (let i = 0; i + 1 < CAT_OUTLINE.length; i++) {
    const [a, b] = [at(CAT_OUTLINE[i]!), at(CAT_OUTLINE[i + 1]!)];
    w.quad([a.at(0), b.at(0), b.at(1), a.at(1)], [a.uv(0), b.uv(0), b.uv(1), a.uv(1)], FRONT, LIGHT);
  }
}
