import { GREAT_TREE, PLATFORM_HEIGHT_M } from '../config';
import type { LimbPoint, TreeLimb } from '../world/greatTree';
import type { StationProp } from '../world/stations';
import { frontCell, swatchCell, type AtlasCell } from './stationAtlas';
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
const ROUND = { trunk: 18, bough: 12, root: 6 } as const;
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

/** One limb: rings of corners about its points, each length of it a quad a side, and its tip drawn to a point. */
function limb(w: TrimWriter, { kind, points: way }: TreeLimb, stopX: number): void {
  // Twigs are thin, and need no more than a root.
  const thick = kind === 'bough' && way.length > 3;
  const points = thick ? bent(way) : way;
  const sides = thick || kind === 'trunk' ? ROUND[kind] : ROUND.root;
  const { u0, u1, v0, v1 } = frontCell('bark');
  const at = points.map((p) => place(p, stopX));
  // The way across is carried from ring to ring, so that the tube does not twist.
  let across: V3 = [1, 0, 0];
  const rings = at.map((c, i) => {
    const along = unit(add(at[Math.min(i + 1, at.length - 1)]!, at[Math.max(i - 1, 0)]!, -1));
    const out = unit(cross(across, along));
    across = unit(cross(along, out));
    return Array.from({ length: sides }, (_, s) => {
      const a = (s / sides) * 2 * Math.PI;
      const way = unit(add(add([0, 0, 0], across, Math.cos(a)), out, Math.sin(a)));
      // An old trunk is no pipe: it swells towards its roots and is hollow between them.
      const uneven = kind === 'trunk' ? 1 + 0.075 * Math.cos(3 * a + 0.9) + 0.02 * Math.cos(5 * a + 0.4 * i) : 1;
      return { way: unit(add(way, [0, 0, 1], TO_LINE)), out: way, corner: add(c, way, points[i]!.r * uneven) };
    });
  });
  // The bark is as wide as half the trunk, and turns back at either side of it; a bough shows a strip.
  const turns = kind === 'trunk' ? 1 : 0.5;
  const u = (s: number): number => {
    const t = Math.abs((((s / sides) * 2 * turns + 1) % 2) - 1);
    return u0 + (u1 - u0) * (0.02 + 0.96 * t);
  };
  const barkOf = (i: number): [number, number] => {
    const at = (r: number): number => v0 + (v1 - v0) * (0.5 * Math.abs(((r + 2) % 4) - 2));
    return [at(i), at(i + 1)];
  };
  for (let i = 0; i + 1 < rings.length; i++) {
    // A length of bark goes over two lengths of a bent limb.
    const [va, vb] = thick ? barkOf(i) : i % 2 === 0 ? [v0, v1] : [v1, v0];
    for (let s = 0; s < sides; s++) {
      const [a, b, c, d] = [rings[i]![s]!, rings[i]![(s + 1) % sides]!, rings[i + 1]![(s + 1) % sides]!, rings[i + 1]![s]!];
      w.quad([a.corner, b.corner, c.corner, d.corner], [[u(s), va], [u(s + 1), va], [u(s + 1), vb], [u(s), vb]], add(add(a.out, b.out, 1), c.out, 1), undefined, [a.way, b.way, c.way, d.way]);
    }
  }
}

const limbsOf = (p: StationProp): readonly TreeLimb[] => (p.kind === 'tree' || p.kind === 'boughs' ? p.limbs : []);

/** The trunk and its roots; and its boughs. */
export const greatTrunk = (w: TrimWriter, p: StationProp): void => limbsOf(p).forEach((l) => l.kind !== 'bough' && limb(w, l, p.stopX));
export const greatBoughs = (w: TrimWriter, p: StationProp): void => limbsOf(p).forEach((l) => l.kind === 'bough' && limb(w, l, p.stopX));

const BED_CORNERS = 12;
const flat = ({ u0: u, v0: v }: AtlasCell): readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]] => [[u, v], [u, v], [u, v], [u, v]];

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
    w.quad([at(s, 0.99, 0), at(s + 1, 0.99, 0), at(s + 1, 0.99, top + 0.07), at(s, 0.99, top + 0.07)], flat(stone), out);
    w.quad([at(s, 0.99, top + 0.07), at(s + 1, 0.99, top + 0.07), at(s + 1, 0.86, top + 0.07), at(s, 0.86, top + 0.07)], flat(stone), [0, 1, 0]);
    w.quad([at(s, 0.86, top + 0.02), at(s + 1, 0.86, top + 0.02), at(s + 1, 0.5, top + riseM * 0.6), at(s, 0.5, top + riseM * 0.6)], flat(s % 4 === 1 ? worn : earth), [0, 1, 0]);
    w.quad([at(s, 0.5, top + riseM * 0.6), at(s + 1, 0.5, top + riseM * 0.6), at(s + 1, 0, top + riseM), at(s, 0, top + riseM)], flat(earth), [0, 1, 0]);
  }
}
