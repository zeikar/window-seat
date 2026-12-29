import { GREAT_TREE, PLATFORM_HEIGHT_M } from '../config';
import { HOLLOW, type LimbPoint, type TreeLimb } from '../world/greatTree';
import type { StationProp } from '../world/stations';
import { flat } from './agedMesh';
import { pieceCell, swatchCell, type AtlasCell } from './stationAtlas';
import type { TrimWriter, V3 } from './stationMesh';

/*
 * The wood of the great tree by a platform (world/greatTree.ts), in the station's mesh: each limb a tube bent along its points, round
 * in its shading and a little uneven in its girth, under drawn bark (fronts/bark.ts); and the bed of earth its roots lie on, walled in
 * stone. All of it is whole, as it casts its shadow over the platform; its leaves are the trees' cards (render/forests.ts).
 */

const add = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const k = 1 / (Math.hypot(...a) || 1);
  return [a[0] * k, a[1] * k, a[2] * k];
};
const place = (p: LimbPoint, stopX: number): V3 => [stopX + p.x, p.y, -p.lateral];

/** The corners round a limb, by its kind: so many that the depth edges (post/edges.ts) take next to none of them for a crease; and round what is thin. */
const ROUND = { trunk: 18, bough: 12, root: 6, twig: 5 } as const;
/** A trunk no thicker than this over its roots has no more corners than a bough (its radius, m). */
const SLIM_M = 0.5;
const TO_TRACK: V3 = [0, 0, 1];
const HOLLOW_LIGHT: V3 = [0, 0.6, 0.8];
/** How far its shading turns to the line, of a whole turn's one: seen right along it, a side would shine with the sky. */
const TO_LINE = 0.6;

/** A limb's points with one more between each two, on a curve through them all: a bough bends, and has no knees. */
const bent = (points: readonly LimbPoint[]): LimbPoint[] =>
  points.flatMap((p, i) => {
    const q = points[i + 1];
    if (!q) return [p];
    const [before, after] = [points[i - 1] ?? p, points[i + 2] ?? q];
    const mid = (k: keyof LimbPoint): number => (9 * (p[k] + q[k]) - before[k] - after[k]) / 16;
    return [p, { x: mid('x'), lateral: mid('lateral'), y: mid('y'), r: (p.r + q.r) / 2 }];
  });

/** One limb: rings of corners about its points, each length of it a quad a side, its last point its tip. `hollow`: a trunk with an old hollow in it, on the side of it that the stop is (1: along the line). */
function limb(w: TrimWriter, { kind, points: way }: TreeLimb, stopX: number, hollow: 1 | -1 | 0 = 0): void {
  // Twigs are thin, and need no more than a root.
  const thick = kind === 'bough' && way.length > 3;
  const points = thick ? [...bent(way.slice(0, -1)), way.at(-1)!] : way;
  // A second trunk is thinner than one alone.
  const sides = thick ? ROUND.bough : kind === 'trunk' ? (way[1]!.r > SLIM_M ? ROUND.trunk : ROUND.bough) : kind === 'root' ? ROUND.root : ROUND.twig;
  const { u0, u1, v0, v1 } = pieceCell('bark');
  const at = points.map((p) => place(p, stopX));
  // The way across is carried from ring to ring, so that the tube does not twist.
  let across: V3 = [1, 0, 0];
  const rings = at.map((c, i) => {
    const along = unit(add(at[Math.min(i + 1, at.length - 1)]!, at[Math.max(i - 1, 0)]!, -1));
    const out = unit(cross(across, along));
    across = unit(cross(along, out));
    const ring: { way: V3; corner: V3 }[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * 2 * Math.PI;
      const [cos, sin] = [Math.cos(a), Math.sin(a)];
      const [x, y, z] = [across[0] * cos + out[0] * sin, across[1] * cos + out[1] * sin, across[2] * cos + out[2] * sin];
      // An old trunk is no pipe: it swells towards its roots and is hollow between them.
      const r = points[i]!.r * (kind === 'trunk' ? 1 + 0.075 * Math.cos(3 * a + 0.9) + 0.02 * Math.cos(5 * a + 0.4 * i) : 1);
      const k = 1 / Math.hypot(x, y, z + TO_LINE);
      ring.push({ way: [x * k, y * k, (z + TO_LINE) * k], corner: [c[0] + x * r, c[1] + y * r, c[2] + z * r] });
    }
    return ring;
  });
  // The bark is as wide as half the trunk, and turns back at either side of it; a bough shows a strip.
  const turns = kind === 'trunk' ? 1 : 0.5;
  const us = Array.from({ length: sides + 1 }, (_, s) => u0 + (u1 - u0) * Math.abs((((s / sides) * 2 * turns + 1) % 2) - 1));
  const barkAt = (r: number): number => v0 + (v1 - v0) * (0.5 * Math.abs(((r + 2) % 4) - 2));
  for (let i = 0; i + 1 < rings.length; i++) {
    // A length of bark goes over two lengths of a bent limb.
    const [va, vb] = thick ? [barkAt(i), barkAt(i + 1)] : i % 2 === 0 ? [v0, v1] : [v1, v0];
    const [low, high, c] = [rings[i]!, rings[i + 1]!, at[i]!];
    for (let s = 0; s < sides; s++) {
      const t = (s + 1) % sides;
      const [a, b] = [low[s]!, low[t]!];
      w.quad([a.corner, b.corner, high[t]!.corner, high[s]!.corner], [[us[s]!, va], [us[s + 1]!, va], [us[s + 1]!, vb], [us[s]!, vb]], [(a.corner[0] + b.corner[0]) / 2 - c[0], (a.corner[1] + b.corner[1]) / 2 - c[1], (a.corner[2] + b.corner[2]) / 2 - c[2]], undefined, [a.way, b.way, high[t]!.way, high[s]!.way]);
    }
  }
  if (hollow) hollowIn(w, rings, points, hollow);
}

/** An old hollow, where a bough once was: an oval lip that has grown round it, and the dark in it, laid on the trunk's own sides. */
function hollowIn(w: TrimWriter, rings: readonly (readonly { corner: V3 }[])[], points: readonly LimbPoint[], stop: 1 | -1): void {
  const y = PLATFORM_HEIGHT_M + HOLLOW.over;
  const sides = rings[0]!.length;
  /** The trunk's side at a height, `turn` round from the way to the track (rad), a hair out of it. */
  const on = (h: number, turn: number, proud: number): V3 => {
    const i = Math.min(Math.max(points.findIndex((p) => p.y > h) - 1, 0), rings.length - 2);
    const u = (h - points[i]!.y) / (points[i + 1]!.y - points[i]!.y);
    // Its corners go round from across the line; the track is where they come nearest it.
    const front = rings[i]!.reduce((best, c, s) => (c.corner[2] > rings[i]![best]!.corner[2] ? s : best), 0);
    const next = rings[i]![(front + 1) % sides]!.corner[0] > rings[i]![front]!.corner[0] ? 1 : -1;
    const s = front + (next * turn * sides) / (2 * Math.PI) + sides;
    const [s0, f] = [Math.floor(s), s - Math.floor(s)];
    const mix = (r: number): V3 => {
      const [a, b] = [rings[r]![s0 % sides]!.corner, rings[r]![(s0 + 1) % sides]!.corner];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    };
    const [a, b] = [mix(i), mix(i + 1)];
    return [a[0] + (b[0] - a[0]) * u + proud * Math.sin(turn), h, a[2] + (b[2] - a[2]) * u + proud * Math.cos(turn)];
  };
  const r = points[3]!.r;
  for (const [k, down, proud, cell] of [[1.3, 0, 0.012, 'timberGrey'], [1.16, 0.012, 0.02, 'timber'], [0.92, -0.012, 0.028, 'timberDark']] as const) {
    const c = Array.from({ length: 10 }, (_, i): V3 => {
      const a = (i / 10) * 2 * Math.PI;
      // Narrower to its top, as they close.
      const wide = HOLLOW.wide * (1 - 0.22 * Math.cos(a));
      return on(y - down + Math.cos(a) * HOLLOW.high * k, stop * HOLLOW.turn + (Math.sin(a) * wide * k) / r, proud);
    });
    // In two halves, as it goes round the trunk.
    const middle = [0, 1, 2, 3, 4, 5].map((i): V3 => (i % 5 === 0 ? c[i]! : on(c[i]![1], stop * HOLLOW.turn, proud)));
    for (let i = 0; i < 5; i++) for (const side of [c, c.map((_, s) => c[(10 - s) % 10]!)]) flat(w, [side[i]!, side[i + 1]!, middle[i + 1]!, middle[i]!], cell, TO_TRACK, HOLLOW_LIGHT);
  }
}

const limbsOf = (p: StationProp): readonly TreeLimb[] => (p.kind === 'tree' || p.kind === 'boughs' ? p.limbs : []);

/** The trunk and its roots; and its boughs. */
export const greatTrunk = (w: TrimWriter, p: StationProp): void => limbsOf(p).forEach((l, i) => l.kind !== 'bough' && limb(w, l, p.stopX, i === 0 && p.kind === 'tree' ? p.hollow : 0));
export const greatBoughs = (w: TrimWriter, p: StationProp): void => limbsOf(p).forEach((l) => l.kind === 'bough' && limb(w, l, p.stopX));

const BED_CORNERS = 12;
const flatOf = ({ u0: u, v0: v }: AtlasCell): readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]] => [[u, v], [u, v], [u, v], [u, v]];

/** The bed it stands in: a wall of stones, an oval as high as the platform, and in it the earth, rising to the trunk. */
export function greatTreeBed(w: TrimWriter, p: StationProp): void {
  const { halfM, deepM, riseM } = GREAT_TREE.bed;
  const [x, l] = [(p.x0 + p.x1) / 2, (p.lateral0 + p.lateral1) / 2];
  const at = (s: number, k: number, y: number): V3 => {
    const a = (s / BED_CORNERS) * 2 * Math.PI;
    return [x + Math.cos(a) * halfM * k, y, -(l + Math.sin(a) * deepM * k)];
  };
  const [earth, worn, stones] = [swatchCell('earthPatch'), swatchCell('earth'), [swatchCell('stone'), swatchCell('concreteLow')]] as const;
  const top = PLATFORM_HEIGHT_M;
  for (let s = 0; s < BED_CORNERS; s++) {
    const mid = (s + 0.5) / BED_CORNERS;
    const out: V3 = [Math.cos(mid * 2 * Math.PI), 0, -Math.sin(mid * 2 * Math.PI)];
    const stone = stones[(s * 5) % 3 === 0 ? 1 : 0]!;
    w.quad([at(s, 0.99, 0), at(s + 1, 0.99, 0), at(s + 1, 0.99, top + 0.07), at(s, 0.99, top + 0.07)], flatOf(stone), out);
    w.quad([at(s, 0.99, top + 0.07), at(s + 1, 0.99, top + 0.07), at(s + 1, 0.86, top + 0.07), at(s, 0.86, top + 0.07)], flatOf(stone), [0, 1, 0]);
    w.quad([at(s, 0.86, top + 0.02), at(s + 1, 0.86, top + 0.02), at(s + 1, 0.5, top + riseM * 0.6), at(s, 0.5, top + riseM * 0.6)], flatOf(s % 4 === 1 ? worn : earth), [0, 1, 0]);
    w.quad([at(s, 0.5, top + riseM * 0.6), at(s + 1, 0.5, top + riseM * 0.6), at(s + 1, 0, top + riseM), at(s, 0, top + riseM)], flatOf(earth), [0, 1, 0]);
  }
}
