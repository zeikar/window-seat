import { hash } from '../../sim/random';
import { frontCell, type AtlasCell } from '../stationAtlas';
import type { TrimWriter, V3 } from '../stationMesh';
import { CAT_OUTLINE, type CatName } from './cat';
import { OUTLINES, outlineAt, SUNFLOWER, type ClumpName } from './plants';

/* The drawn plants as meshes: cut along the outlines their painter keeps to (plants.ts), as nothing here is see-through. */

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
  /** How many pieces of its outline go in one: 1 where it is looked at. */
  readonly coarse?: number;
}

/** A clump of plants facing the track. */
export function clumpAt(w: TrimWriter, name: ClumpName, { x0, x1, from = x0, to = x1, foot, height, lateral, lean = 0, flip = false, coarse = 1 }: ClumpPlace): void {
  const { u0, u1, v0, v1 } = frontCell(name);
  const pieces = OUTLINES[name].length - 1;
  const cuts = [from];
  for (let i = coarse; i < pieces; i += coarse) {
    const x = x0 + ((x1 - x0) * i) / pieces;
    if (x > from + 1e-3 && x < to - 1e-3) cuts.push(x);
  }
  cuts.push(to);
  const across = (x: number): number => {
    const t = (x - x0) / (x1 - x0);
    return flip ? 1 - t : t;
  };
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i]!, cuts[i + 1]!];
    const [ta, tb] = [across(a), across(b)];
    const [ha, hb] = [outlineAt(name, ta), outlineAt(name, tb)];
    const [ua, ub] = [u0 + (u1 - u0) * ta, u0 + (u1 - u0) * tb];
    const at = (x: number, h: number): V3 => [x, foot + height * h, -(lateral + lean * h)];
    w.quad([at(a, 0), at(b, 0), at(b, hb), at(a, ha)], [[ua, v0], [ub, v0], [ub, v0 + (v1 - v0) * hb], [ua, v0 + (v1 - v0) * ha]], FRONT, LIGHT);
  }
}

/** A disc's picture on a mesh of `sides` pieces about (x, y), every other corner drawn in to `hollow` of `r`; it reads left to right on screen, where the world is a mirror image. */
function round(w: TrimWriter, { u0, u1, v0, v1 }: AtlasCell, x: number, y: number, z: number, r: number, sides: number, hollow: number, normal: V3): void {
  const corner = (k: number): { at: V3; uv: readonly [number, number] } => {
    const a = (k / sides) * Math.PI * 2;
    const out = k % 2 === 0 ? 1 : hollow;
    const [s, c] = [Math.sin(a) * out, Math.cos(a) * out];
    return { at: [x + s * r, y + c * r, z], uv: [(u0 + u1) / 2 - (s * (u1 - u0)) / 2, (v0 + v1) / 2 + (c * (v1 - v0)) / 2] };
  };
  const middle = { at: [x, y, z] as V3, uv: [(u0 + u1) / 2, (v0 + v1) / 2] as const };
  for (let k = 0; k < sides; k += 2) {
    const [a, b, c] = [corner(k - 1), corner(k), corner(k + 1)];
    w.quad([middle.at, a.at, b.at, c.at], [middle.uv, a.uv, b.uv, c.uv], FRONT, normal);
  }
}

/** A sunflower's head: a star of its petals where it is looked at, a rounder one of fewer pieces farther off. */
export const sunflowerAt = (w: TrimWriter, x: number, y: number, lateral: number, r: number, near: boolean): void =>
  round(w, frontCell('sunflower'), x, y, -lateral, r, near ? SUNFLOWER.petals * 2 : 8, near ? SUNFLOWER.hollow : 1, [0, 0.6, 0.8]);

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
