import { FRONT_CELLS } from './fronts/layout';
import { OLD_BOARDS, OLD_LENGTH, OLD_SLATS } from './fronts/aged';
import { dialAt } from './fronts/clumpMesh';
import { frontCell, flatCell, swatchCell, type AtlasCell, type Swatch } from './stationAtlas';
import type { TrimWriter, V3 } from './stationMesh';
import type { Random } from '../sim/random';

/*
 * What age brings to a station (#300; world/stationLooks.ts, `age`), as quads over its atlas in its mesh: flat shapes laid a hair over
 * what they are on, cracks, damp, moss, rust and worn paint; the grass and the weeds in its joints, blade by blade, since nothing here
 * is see-through; walls of grey boards and slats of old blue paint; and a clock. Where they go is wearMesh.ts's.
 */

const UP: V3 = [0, 1, 0];
const FRONT: V3 = [0, 0, 1];

/** A place on a surface, from two measures along it (m), and the way it faces. */
export interface Ground {
  readonly at: (s: number, t: number) => V3;
  readonly facing: V3;
}
/** How far what is laid on a surface stands over it (m). */
const LAID_M = 0.004;
/** The deck, by its place along the line and its lateral; and a wall that faces the track, by its place along the line and its height, `out` proud of the lateral `l`. */
export const deckOf = (y: number, over = LAID_M): Ground => ({ at: (x, l) => [x, y + over, -l], facing: UP });
export const wallOf = (l: number, out = LAID_M): Ground => ({ at: (x, y) => [x, y, -l + out], facing: FRONT });

const paint = (cell: AtlasCell | Swatch): readonly [number, number] => {
  const { u0, v0 } = flatCell(typeof cell === 'string' ? swatchCell(cell) : cell);
  return [u0, v0];
};
/** Four corners of one paint. */
export function flat(w: TrimWriter, corners: readonly [V3, V3, V3, V3], cell: AtlasCell | Swatch, facing: V3, normal?: V3): void {
  const uv = paint(cell);
  w.quad(corners, [uv, uv, uv, uv], facing, normal);
}

/** A patch with an uneven edge about (s, t), `rs` by `rt` half across, of eight corners. */
export function blot(w: TrimWriter, on: Ground, s: number, t: number, rs: number, rt: number, cell: AtlasCell | Swatch, rng: Random): void {
  const turn = rng.range(0, 0.7);
  const c = Array.from({ length: 8 }, (_, i): V3 => {
    const a = turn + ((i + rng.range(-0.2, 0.2)) / 8) * 2 * Math.PI;
    const r = rng.range(0.78, 1);
    return on.at(s + Math.cos(a) * rs * r, t + Math.sin(a) * rt * r);
  });
  for (const [i, j, k, l] of [[0, 1, 2, 7], [7, 2, 3, 6], [6, 3, 4, 5]] as const) flat(w, [c[i]!, c[j]!, c[k]!, c[l]!], cell, on.facing, on.facing);
}

/** A crack from (s, t), wandering `long` on its way `turn`, thin at its ends. */
export function crack(w: TrimWriter, on: Ground, s: number, t: number, turn: number, long: number, wide: number, cell: AtlasCell | Swatch, rng: Random): void {
  const n = 4;
  let [x, y, way] = [s, t, turn];
  let before: readonly [V3, V3] | null = null;
  for (let i = 0; i <= n; i++) {
    const half = (wide / 2) * [0.3, 1, 0.8, 0.9, 0.2][i]!;
    const now = [on.at(x - Math.sin(way) * half, y + Math.cos(way) * half), on.at(x + Math.sin(way) * half, y - Math.cos(way) * half)] as const;
    if (before) flat(w, [before[0], before[1], now[1], now[0]], cell, on.facing, on.facing);
    before = now;
    way = turn + rng.range(-0.75, 0.75);
    x += (Math.cos(way) * long) / n;
    y += (Math.sin(way) * long) / n;
  }
}

/** A stain with no clear shape: two or three of those, one into the other, along its longer way. */
export function stain(w: TrimWriter, on: Ground, s: number, t: number, rs: number, rt: number, cell: AtlasCell | Swatch, rng: Random): void {
  const n = rng.next() < 0.5 ? 2 : 3;
  for (let i = 0; i < n; i++) {
    const k = i === 0 ? 0.72 : rng.range(0.34, 0.52);
    const [ds, dt] = i === 0 ? [0, 0] : [(i === 1 ? 1 : -1) * rs * rng.range(0.42, 1 - k), rt * rng.range(-0.4, 0.4)];
    blot(w, on, s + ds, t + dt, rs * k, rt * k, cell, rng);
  }
}

/** A band from `s0` to `s1` whose one edge is straight, at `t0`, and the other uneven, about `t1`: damp under a wall's foot, rust round a post's. `thin`: it runs out to nothing at both ends, as moss does. */
export function raggedBand(w: TrimWriter, on: Ground, s0: number, s1: number, t0: number, t1: number, pieces: number, cell: AtlasCell | Swatch, rng: Random, thin = false): void {
  let last = thin ? t0 : t0 + (t1 - t0) * rng.range(0.5, 1);
  for (let i = 0; i < pieces; i++) {
    const [a, b] = [s0 + ((s1 - s0) * i) / pieces, s0 + ((s1 - s0) * (i + 1)) / pieces];
    const next = thin && i === pieces - 1 ? t0 : t0 + (t1 - t0) * rng.range(0.35, 1.15);
    flat(w, [on.at(a, t0), on.at(b, t0), on.at(b, next), on.at(a, last)], cell, on.facing, on.facing);
    last = next;
  }
}

/** Grass and weeds are lit as the tufts they are, from above and before. */
const LEAF_LIGHT: V3 = [0, 0.8, 0.6];

/** In winter it lies under the snow (#368): its rolls are dealt as ever, so that all about it stays as it is. */
const covered = (): void => {};

/** A tuft of grass out of (x, lateral), `high` (m): its blades out of one foot, bent out to both sides, the tall ones behind and in the light; in half the pieces where nobody looks. */
export function tuft(w: TrimWriter, x: number, y: number, lateral: number, high: number, near: boolean, rng: Random): void {
  const lay = w.planted === 'bare' ? covered : flat;
  const n = near ? 7 : 4;
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) * 2 - 1 + rng.range(-0.12, 0.12);
    // From the middle out by turns, so that short ones lie over tall ones.
    const h = high * (1 - 0.5 * Math.abs(t)) * rng.range(0.72, 1);
    const [foot, bend, tip] = [x + t * high * 0.14, x + t * high * 0.34, x + t * high * rng.range(0.62, 0.95)];
    const half = high * (near ? 0.034 : 0.055) + 0.004;
    const z = -lateral + 0.012 * (i % 3);
    const cell = (['bladeDark', 'blade', 'bladeTip', 'blade'] as const)[(i * 3 + (rng.next() < 0.3 ? 1 : 0)) % 4]!;
    if (!near) {
      lay(w, [[foot - half, y, z], [foot + half, y, z], [tip, y + h, z], [tip, y + h, z]], cell, FRONT, LEAF_LIGHT);
      continue;
    }
    lay(w, [[foot - half, y, z], [foot + half, y, z], [bend + half * 0.85, y + h * 0.62, z], [bend - half * 0.85, y + h * 0.62, z]], cell, FRONT, LEAF_LIGHT);
    lay(w, [[bend - half * 0.85, y + h * 0.62, z], [bend + half * 0.85, y + h * 0.62, z], [tip, y + h * 0.95, z], [tip, y + h * 0.95, z]], cell, FRONT, LEAF_LIGHT);
  }
}

/** A weed of broad leaves close to the ground, with a dandelion or two over it where it has one. */
export function herb(w: TrimWriter, x: number, y: number, lateral: number, wide: number, flower: boolean, rng: Random): void {
  const lay = w.planted === 'bare' ? covered : flat;
  const z = -lateral;
  for (const [i, turn] of [-1.25, 1.2, -0.7, 0.72, 0.05].entries()) {
    const long = wide * 0.5 * rng.range(0.8, 1.05);
    const [s, c] = [Math.sin(turn), Math.cos(turn) * 0.75];
    const at = (along: number, out: number): V3 => [x + s * long * along + c * long * out, y + 0.004 + Math.max(c * long * along - s * long * out * 0.6, 0), z + 0.01 * i];
    lay(w, [at(0, 0), at(0.55, 0.22), at(1, 0), at(0.55, -0.22)], (['bladeDark', 'bladeDark', 'blade', 'blade', 'bladeTip'] as const)[i]!, FRONT, LEAF_LIGHT);
  }
  if (!flower) return;
  for (const [dx, h] of [[-0.12, 0.62], [0.16, 0.8]] as const) {
    const [fx, fy, r] = [x + dx * wide, y + h * wide * 0.75, 0.022];
    lay(w, [[x - 0.004, y, z], [x + 0.004, y, z], [fx + 0.004, fy, z], [fx - 0.004, fy, z]], 'blade', FRONT, LEAF_LIGHT);
    const c = Array.from({ length: 6 }, (_, k): V3 => [fx + Math.cos((k * Math.PI) / 3) * r, fy + Math.sin((k * Math.PI) / 3) * r * 0.75, z + 0.05]);
    lay(w, [c[0]!, c[1]!, c[2]!, c[3]!], 'dandelion', FRONT, LEAF_LIGHT);
    lay(w, [c[3]!, c[4]!, c[5]!, c[0]!], 'dandelion', FRONT, LEAF_LIGHT);
  }
}

/** How wide an old wall's upright boards are, and how many lie side by side in their picture (m). */
const BOARD_M = 0.165;

/**
 * A wall of upright grey boards on a surface, from `s0` to `s1` along it and `y0` to `y1` up, counted from its zero, so that they run on over and
 * under a window; their grain from the platform's height `foot` up.
 */
export function oldBoards(w: TrimWriter, { at, facing }: Ground, s0: number, s1: number, y0: number, y1: number, foot: number): void {
  const { u0, u1, v0, v1 } = frontCell('oldWood');
  const all = BOARD_M * OLD_BOARDS;
  const long = OLD_LENGTH / 1000;
  const u = (y: number): number => u0 + (u1 - u0) * Math.min(Math.max((y - foot + 0.02) / long, 0), 1);
  for (let k = Math.floor(s0 / all + 1e-6); k * all < s1 - 1e-4; k++) {
    const [a, b] = [Math.max(k * all, s0), Math.min((k + 1) * all, s1)];
    if (b - a < 1e-4) continue;
    // Every other four of them the other way up.
    const v = (s: number): number => v0 + (v1 - v0) * (k % 2 ? 1 - (s / all - k) : s / all - k);
    w.quad([at(a, y0), at(b, y0), at(b, y1), at(a, y1)], [[u(y0), v(a)], [u(y0), v(b)], [u(y1), v(b)], [u(y1), v(a)]], facing);
  }
}

/** One slat of `length` (m) of a bench's old paint, or of bare old wood, as a cell for a box: the `k`th of a bench, each its own stretch. */
export function oldSlat(paintOf: 'blue' | 'none', length: number, k: number): AtlasCell {
  const { u0, u1, v0, v1 } = frontCell(paintOf === 'blue' ? 'oldBlue' : 'oldWood');
  const n = paintOf === 'blue' ? OLD_SLATS : OLD_BOARDS;
  const share = Math.min((length * 1000) / OLD_LENGTH, 1);
  const from = (1 - share) * ((k * 0.37) % 1);
  const row = k % n;
  const texel = (v1 - v0) / FRONT_CELLS[paintOf === 'blue' ? 'oldBlue' : 'oldWood'][3];
  return { u0: u0 + (u1 - u0) * from, u1: u0 + (u1 - u0) * (from + share), v0: v0 + ((v1 - v0) * row) / n + texel, v1: v0 + ((v1 - v0) * (row + 1)) / n - texel };
}

/** A round clock on a wall at lateral `l`, `r` half across, at ten past four. */
export function clockAt(w: TrimWriter, cx: number, cy: number, l: number, r = 0.17): void {
  dialAt(w, cx, cy, l, r);
  for (const [angle, long, wide] of [[-125, 0.075, 0.014], [-60, 0.115, 0.01]] as const) {
    // The world is drawn in a mirror: round the other way here.
    const [sx, sy] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)];
    const z = -(l - 0.01);
    flat(w, [[cx - sy * wide, cy + sx * wide, z], [cx + sy * wide, cy - sx * wide, z], [cx + sx * long + sy * wide, cy + sy * long - sx * wide, z], [cx + sx * long - sy * wide, cy + sy * long + sx * wide, z]], 'timberDark', FRONT);
  }
}

