import type { BufferGeometry } from 'three';
import { SHRINE_GATE } from '../config';
import { hash01 } from '../sim/random';
import { COAST_PART_SIZE, HARBOUR_LIGHT_M, LIGHTHOUSE_LIGHT_M, type CoastPartKind } from '../world/coastFeatures';
import { BLOCK_COPING_U, type KawaraBand, kawaraBandV } from './bake';
import { houseBand, houseCell, type HouseCell, housePaint, type HousePaint, WALL_REPEAT_M, WALL_STOREY_M } from './houseAtlas';
import { beam, roofSlab, ShapeBuilder, type V3 } from './villages';

/*
 * The shapes of the coasts' own features (world/coastFeatures.ts): quays and moles, a net shed and
 * a rack of drying nets, boats, tetrapods, a small light, rocks. All flat colours of the
 * village atlas (render/houseAtlas.ts), made once per world and copied into the hamlet boundaries'
 * mesh (render/hamletEdges.ts), so a coast's features cost one draw where they stand and no material.
 *
 * They are seen from 50 m and more, so what counts is each one's outline, its lit top against its
 * shaded side, and the dark line where it meets the water.
 */

export type Paint = HousePaint | 'concrete' | 'vermilion';

/** Where in the atlas a paint lies. */
export function paintUv(paint: Paint): readonly [number, number] {
  if (paint === 'concrete') {
    const [v0, v1] = kawaraBandV('blocks');
    return [BLOCK_COPING_U, (v0 + v1) / 2];
  }
  if (paint === 'vermilion') {
    const [v0, v1] = kawaraBandV('vermilion');
    return [0.4, (v0 + v1) / 2];
  }
  return housePaint(paint);
}

/** A flat face of one colour. */
export function face(b: ShapeBuilder, points: readonly V3[], paint: Paint, facing: V3): void {
  const uv = paintUv(paint);
  b.face(points, points.map(() => uv), facing);
}

/** A box over [x0, x1] × [z0, z1] from y0 to y1, its sides leaning in by `batter` at the top, without its underside. */
export function box(b: ShapeBuilder, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, side: Paint, top: Paint = side, batter = 0): void {
  const p = (x: number, y: number, z: number): V3 => [x, y, z];
  const k = batter;
  face(b, [p(x0, y0, z1), p(x1, y0, z1), p(x1 - k, y1, z1 - k), p(x0 + k, y1, z1 - k)], side, [0, 0, 1]);
  face(b, [p(x0, y0, z0), p(x1, y0, z0), p(x1 - k, y1, z0 + k), p(x0 + k, y1, z0 + k)], side, [0, 0, -1]);
  face(b, [p(x0, y0, z0), p(x0, y0, z1), p(x0 + k, y1, z1 - k), p(x0 + k, y1, z0 + k)], side, [-1, 0, 0]);
  face(b, [p(x1, y0, z0), p(x1, y0, z1), p(x1 - k, y1, z1 - k), p(x1 - k, y1, z0 + k)], side, [1, 0, 0]);
  face(b, [p(x0 + k, y1, z0 + k), p(x1 - k, y1, z0 + k), p(x1 - k, y1, z1 - k), p(x0 + k, y1, z1 - k)], top, [0, 1, 0]);
}

/** A run of concrete 10 m long: its foot dark with weed, its body, and a paler coping with a joint at either end. */
function block(kind: 'quay' | 'mole' | 'breakwater' | 'wharf'): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz, height] = COAST_PART_SIZE[kind];
  const foot = kind === 'quay' ? 0.3 : 0.45;
  const lip = 0.24;
  box(b, -hx, hx, -hz + 0.12, hz - 0.12, -0.5, foot, 'capIbushi');
  box(b, -hx, hx, -hz + 0.12, hz - 0.12, foot, height - lip, 'stone');
  box(b, -hx + 0.04, hx - 0.04, -hz, hz, height - lip, height, 'concrete');
  if (kind === 'quay') {
    // Its face to the land: the joint, its foot stained unevenly with the damp of the sand, and the rain's runs from under the coping; and steps up at one end.
    box(b, -hx - 0.05, -hx + 0.05, hz - 0.2, hz - 0.08, 0, height - lip, 'footing');
    const wave = (i: number): number => 0.34 + 0.16 * hash01(i % 6, 1, 0x19831);
    for (let i = 0; i < 6; i++) {
      const [x0, x1] = [-hx + (2 * hx * i) / 6, -hx + (2 * hx * (i + 1)) / 6];
      face(b, [[x0, 0.25, hz - 0.1], [x1, 0.25, hz - 0.1], [x1, wave(i + 1), hz - 0.1], [x0, wave(i), hz - 0.1]], 'footing', [0, 0, 1]);
    }
    for (const [x, w, long] of [[-3.4, 0.16, 0.42], [-1.1, 0.1, 0.3], [0.5, 0.2, 0.5], [2.1, 0.09, 0.36]] as const) face(b, [[x - w, height - lip, hz - 0.09], [x + w, height - lip, hz - 0.09], [x + 0.4 * w, height - lip - long, hz - 0.09], [x - 0.5 * w, height - lip - 0.8 * long, hz - 0.09]], 'gutterGrey', [0, 0, 1]);
    for (const [k, y] of [0.36, 0.72].entries()) box(b, 3.1, 4.7, hz - 0.1, hz + 0.75 - 0.4 * k, y - 0.4, y, 'stone', 'concrete');
  }
  if (kind === 'mole' || kind === 'wharf') {
    // Bollards, and tyres hung along the side the boats lie at.
    for (const x of [-2.6, 2.6]) box(b, x - 0.16, x + 0.16, hz - 0.75, hz - 0.4, height, height + 0.42, 'footing', 'footing', 0.03);
    for (const x of [-3.6, -1.2, 1.2, 3.6]) box(b, x - 0.32, x + 0.32, hz - 0.1, hz + 0.1, height - 0.95, height - 0.3, 'solar');
  }
  // The tops of the bollards and tyres on a quay's far side, by the boats, and its kerb.
  if (kind === 'quay') {
    box(b, -hx + 0.2, hx - 0.2, -hz + 0.1, -hz + 0.4, height, height + 0.18, 'washWhite', 'concrete');
    for (const x of [-2.6, 2.6]) box(b, x - 0.16, x + 0.16, -hz + 0.6, -hz + 0.95, height, height + 0.45, 'footing', 'footing', 0.03);
  }
  if (kind === 'breakwater') box(b, -hx, hx, -hz + 0.1, -hz + 0.8, height, height + 0.75, 'concrete');
  return b.geometry();
}

/** A net shed: weathered sheet walls under a shallow gable of red sheet, its front half open on the dark, fish boxes by the door. */
function shed(): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz, height] = [4.3, 2.5, 4.1];
  const eave = 2.75;
  box(b, -hx, hx, -hz, hz, 0, 0.25, 'footing');
  // The walls, and the open bay in the front.
  const bay = [-3.7, 0.3] as const;
  face(b, [[-hx, 0.25, -hz], [hx, 0.25, -hz], [hx, eave, -hz], [-hx, eave, -hz]], 'tin', [0, 0, -1]);
  face(b, [[-hx, 0.25, hz], [bay[0], 0.25, hz], [bay[0], eave, hz], [-hx, eave, hz]], 'tin', [0, 0, 1]);
  face(b, [[bay[1], 0.25, hz], [hx, 0.25, hz], [hx, eave, hz], [bay[1], eave, hz]], 'tin', [0, 0, 1]);
  face(b, [[bay[0], 2.35, hz], [bay[1], 2.35, hz], [bay[1], eave, hz], [bay[0], eave, hz]], 'tin', [0, 0, 1]);
  face(b, [[bay[0], 0.25, hz - 0.5], [bay[1], 0.25, hz - 0.5], [bay[1], 2.35, hz - 0.5], [bay[0], 2.35, hz - 0.5]], 'woodDark', [0, 0, 1]);
  for (const [x, s] of [[bay[0], 1], [bay[1], -1]] as const) face(b, [[x, 0.25, hz - 0.5], [x, 0.25, hz], [x, 2.35, hz], [x, 2.35, hz - 0.5]], 'woodDark', [s, 0, 0]);
  // What hangs and stands in it.
  box(b, -3.3, -2.1, hz - 0.45, hz - 0.1, 0.25, 1.15, 'washBlue');
  box(b, -1.9, -1, hz - 0.45, hz - 0.1, 0.25, 0.85, 'flowerYellow');
  for (const s of [-1, 1]) {
    face(b, [[s * hx, 0.25, -hz], [s * hx, 0.25, hz], [s * hx, eave, hz], [s * hx, eave, -hz]], 'tin', [s, 0, 0]);
    face(b, [[s * hx, eave, -hz], [s * hx, eave, hz], [s * hx, height - 0.1, 0]], 'tin', [s, 0, 0]);
  }
  // A window beside the bay.
  face(b, [[1.5, 1.2, hz + 0.02], [3.2, 1.2, hz + 0.02], [3.2, 2.1, hz + 0.02], [1.5, 2.1, hz + 0.02]], 'solar', [0, 0, 1]);
  for (const s of [-1, 1]) {
    const [ex, ez] = [hx + 0.35, hz + 0.45];
    const low = eave - 0.16;
    face(b, [[-ex, low, s * ez], [ex, low, s * ez], [ex, height, 0], [-ex, height, 0]], 'capTinRed', [0, 1, 0]);
    face(b, [[-ex, low - 0.1, s * ez], [ex, low - 0.1, s * ez], [ex, height - 0.1, 0], [-ex, height - 0.1, 0]], 'woodDark', [0, -1, 0]);
    face(b, [[-ex, low - 0.1, s * ez], [ex, low - 0.1, s * ez], [ex, low, s * ez], [-ex, low, s * ez]], 'woodDark', [0, 0, s]);
    for (const e of [-1, 1]) face(b, [[e * ex, low - 0.1, s * ez], [e * ex, low, s * ez], [e * ex, height, 0], [e * ex, height - 0.1, 0]], 'woodDark', [e, 0, 0]);
  }
  // Boxes and a float or two beside it.
  box(b, 3, 3.9, hz + 0.2, hz + 0.8, 0, 0.42, 'washWhite');
  box(b, 3.1, 3.95, hz + 0.25, hz + 0.75, 0.42, 0.8, 'washBlue');
  return b.geometry();
}

/** Nets hung to dry over a rope between three posts: two of them, blue and green, sagging from the rope and gathered in folds. */
function rack(): BufferGeometry {
  const b = new ShapeBuilder();
  const posts = [-4, 0.1, 4] as const;
  for (const x of posts) box(b, x - 0.06, x + 0.06, -0.06, 0.06, 0, 2.3, 'woodDark');
  const n = 7;
  for (const [k, paint] of [[0, 'washBlue'], [1, 'tin']] as const) {
    const [x0, x1] = [posts[k]! + 0.12, posts[k + 1]! - 0.12];
    // Along it: where it is, how high its rope and its hem hang, and how far the fold stands out.
    const at = (i: number): { x: number; rope: number; hem: number; out: number } => {
      const t = i / n;
      const sag = 4 * t * (1 - t);
      return { x: x0 + (x1 - x0) * t, rope: 2.22 - 0.42 * sag, hem: (k === 0 ? 1.15 - 0.85 * sag : 0.5 + 0.5 * sag) + 0.16 * (i % 2), out: i % 2 ? 0.3 : 0.1 };
    };
    for (let i = 0; i < n; i++) {
      const [p, q] = [at(i), at(i + 1)];
      for (const s of [-1, 1]) face(b, [[p.x, p.hem, s * p.out], [q.x, q.hem, s * q.out], [q.x, q.rope, s * 0.05], [p.x, p.rope, s * 0.05]], paint, [0, 0, s]);
    }
  }
  return b.geometry();
}

/** A hull lofted through its stations, bow at +x: [x, half width at the rail, at the chine, the rail's height, the chine's]. */
function hull(b: ShapeBuilder, stations: readonly (readonly [number, number, number, number, number])[], boot: Paint, side: Paint, stripe: Paint, deckDrop: number, deck: Paint): void {
  for (let i = 0; i + 1 < stations.length; i++) {
    const [xa, wa, ca, ra, ka] = stations[i]!;
    const [xb, wb, cb, rb, kb] = stations[i + 1]!;
    for (const s of [-1, 1]) {
      const out: V3 = [0.15, 0, s];
      const band = 0.72;
      const [ma, mb] = [ca + (wa - ca) * band, cb + (wb - cb) * band];
      const [ya, yb] = [ka + (ra - ka) * band, kb + (rb - kb) * band];
      face(b, [[xa, -0.3, s * ca * 0.86], [xb, -0.3, s * cb * 0.86], [xb, kb, s * cb], [xa, ka, s * ca]], boot, out);
      face(b, [[xa, ka, s * ca], [xb, kb, s * cb], [xb, yb, s * mb], [xa, ya, s * ma]], side, out);
      face(b, [[xa, ya, s * ma], [xb, yb, s * mb], [xb, rb, s * wb], [xa, ra, s * wa]], stripe, out);
      // The bulwark's inside, seen over the near rail.
      face(b, [[xa, ra, s * wa], [xb, rb, s * wb], [xb, rb - deckDrop, s * wb * 0.93], [xa, ra - deckDrop, s * wa * 0.93]], side, [0, 0.2, -s]);
    }
    face(b, [[xa, ra - deckDrop, -wa * 0.93], [xb, rb - deckDrop, -wb * 0.93], [xb, rb - deckDrop, wb * 0.93], [xa, ra - deckDrop, wa * 0.93]], deck, [0, 1, 0]);
  }
  const [x, w, c, r, k] = stations[0]!;
  face(b, [[x, -0.3, -c * 0.86], [x, -0.3, c * 0.86], [x, k, c], [x, k, -c]], boot, [-1, 0, 0]);
  face(b, [[x, k, -c], [x, k, c], [x, r, w], [x, r, -w]], side, [-1, 0, 0]);
}

/** A small inshore fishing boat: a long low white hull whose bow sweeps up, a blue band under its rail, the wheelhouse aft, a mast with its lamps. */
function boat(blue: boolean): BufferGeometry {
  const b = new ShapeBuilder();
  const [boot, side, stripe]: readonly Paint[] = blue ? ['capIbushi', 'washBlue', 'washWhite'] : ['capTinRed', 'washWhite', 'washBlue'];
  hull(b, [[-4.9, 1.25, 1.05, 1.05, 0.22], [-2.6, 1.5, 1.25, 0.98, 0.22], [0.4, 1.5, 1.2, 1.12, 0.24], [2.8, 1.15, 0.78, 1.5, 0.3], [4.3, 0.55, 0.26, 2, 0.42], [5.2, 0.04, 0.03, 2.42, 0.62]], boot!, side!, stripe!, 0.42, 'gutterGrey');
  // The wheelhouse: white, a dark band of windows round it, a roof that reaches out.
  box(b, -3.1, -0.9, -0.92, 0.92, 0.55, 1.75, 'washWhite');
  box(b, -3.08, -0.92, -0.9, 0.9, 1.75, 2.35, 'solar', 'solar', 0.04);
  for (const x of [-3.1, -2.02, -0.98]) for (const s of [-1, 1]) box(b, x, x + 0.1, s * 0.88 - 0.05, s * 0.88 + 0.05, 1.75, 2.35, 'washWhite');
  box(b, -3.35, -0.6, -1.05, 1.05, 2.35, 2.5, 'washWhite');
  // The mast and its boom, and a rail of lamps forward.
  box(b, -2.35, -2.23, -0.06, 0.06, 2.5, 5.3, 'steel');
  box(b, -2.75, -1.85, -0.04, 0.04, 4.3, 4.38, 'steel');
  box(b, 1.5, 1.6, -0.05, 0.05, 0.7, 3.1, 'steel');
  box(b, -0.7, 1.6, -0.035, 0.035, 2.98, 3.05, 'steel');
  for (const x of [-0.3, 0.3, 0.9]) box(b, x - 0.1, x + 0.1, -0.1, 0.1, 2.68, 2.96, 'washWhite');
  // Gear on the deck: a net's heap, orange floats.
  box(b, 0.3, 1.9, -0.75, 0.6, 0.65, 1.2, 'tin', 'tin', 0.24);
  box(b, 2.2, 2.7, -0.3, 0.25, 0.95, 1.4, 'pot', 'pot', 0.1);
  return b.geometry();
}

/** An open skiff drawn up on the sand. */
function skiff(): BufferGeometry {
  const b = new ShapeBuilder();
  hull(b, [[-2.5, 0.72, 0.58, 0.72, 0.16], [-0.6, 0.86, 0.66, 0.66, 0.14], [1.3, 0.62, 0.38, 0.8, 0.18], [2.7, 0.04, 0.03, 1.1, 0.4]], 'washBlue', 'washWhite', 'washBlue', 0.34, 'wood');
  for (const x of [-1.5, 0.2]) box(b, x - 0.14, x + 0.14, -0.7, 0.7, 0.42, 0.52, 'wood');
  return b.geometry();
}

/** A tetrapod: four blunt legs from one middle, tipped over in one of three ways, on the ground at y = 0. */
function tetrapod(way: number): BufferGeometry {
  const b = new ShapeBuilder();
  const third = Math.sqrt(8) / 3;
  const legs: V3[] = [[0, 1, 0], ...[0, 1, 2].map((i): V3 => [third * Math.cos((i * 2 * Math.PI) / 3), -1 / 3, third * Math.sin((i * 2 * Math.PI) / 3)])];
  const tilt = [0, 0.75, 1.25][way]!;
  const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
  const turn = ([x, y, z]: V3): V3 => [x * c - y * s, x * s + y * c, z];
  const [long, fat, thin] = [1.18, 0.5, 0.33];
  const sides = 5;
  // How low its legs reach, so that it stands on them.
  const middle = -Math.min(...legs.map((l) => turn(l)[1])) * long + 0.2;
  for (const l of legs) {
    const d = turn(l);
    const flat: V3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const cross = (p: V3, q: V3): V3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const e0 = cross(d, flat);
    const len = Math.hypot(...e0);
    const e: V3 = [e0[0] / len, e0[1] / len, e0[2] / len];
    const g = cross(d, e);
    const ring = (k: number, r: number): V3[] =>
      Array.from({ length: sides }, (_, i) => {
        const a = (i / sides) * 2 * Math.PI;
        return [0, 1, 2].map((j) => d[j]! * k + (e[j]! * Math.cos(a) + g[j]! * Math.sin(a)) * r + (j === 1 ? middle : 0)) as unknown as V3;
      });
    const [foot, end] = [ring(0.12, fat), ring(long, thin)];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const out = [0, 1, 2].map((k) => foot[i]![k]! + foot[j]![k]! - 2 * (d[k]! * 0.12 + (k === 1 ? middle : 0))) as unknown as V3;
      face(b, [foot[i]!, foot[j]!, end[j]!, end[i]!], out[1] < -0.35 ? 'stone' : 'concrete', out);
    }
    face(b, [end[0]!, end[1]!, end[2]!, end[3]!], 'concrete', d);
    face(b, [end[0]!, end[3]!, end[4]!], 'concrete', d);
  }
  return b.geometry();
}

/** A harbour light: a small round tower, red or white, on a concrete foot, with a rail and its lantern on top. */
function light(red: boolean): BufferGeometry {
  const b = new ShapeBuilder();
  const body: Paint = red ? 'vermilion' : 'washWhite';
  const sides = 8;
  const drum = (r0: number, r1: number, y0: number, y1: number, paint: Paint, top = false): void => {
    const at = (r: number, y: number, i: number): V3 => [r * Math.cos((i / sides) * 2 * Math.PI), y, r * Math.sin((i / sides) * 2 * Math.PI)];
    for (let i = 0; i < sides; i++) {
      const m = at(1, 0, i + 0.5);
      face(b, [at(r0, y0, i), at(r0, y0, i + 1), at(r1, y1, i + 1), at(r1, y1, i)], paint, m);
      if (top) face(b, [at(r1, y1, i), at(r1, y1, i + 1), [0, y1, 0]], paint, [0, 1, 0]);
    }
  };
  drum(0.8, 0.8, 0, 0.5, 'concrete', true);
  drum(0.5, 0.36, 0.5, 4.2, body);
  drum(0.62, 0.62, 4.2, 4.34, body, true);
  for (let i = 0; i < 4; i++) {
    const a = ((i + 0.5) / 4) * 2 * Math.PI;
    const [x, z] = [0.56 * Math.cos(a), 0.56 * Math.sin(a)];
    box(b, x - 0.03, x + 0.03, z - 0.03, z + 0.03, 4.34, 4.95, body);
  }
  drum(0.24, 0.24, 4.34, 4.7, 'washWhite');
  drum(0.2, 0.2, HARBOUR_LIGHT_M - 0.25, HARBOUR_LIGHT_M + 0.2, 'solar');
  drum(0.34, 0.05, HARBOUR_LIGHT_M + 0.2, 5.6, body, true);
  return b.geometry();
}

/**
 * A rock out of the sea: rings drawn in from its foot to its top, buttresses and clefts running up the
 * whole of it, higher at one end. Dark and wet at the waterline, its faces bare; a big one's top is green, the
 * green hanging lower down some of its clefts.
 */
function rock(kind: 'crag' | 'rock'): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz, height] = COAST_PART_SIZE[kind];
  const big = kind === 'crag';
  const sides = big ? 28 : 8;
  const rings: readonly (readonly [number, number])[] = big
    ? [[0.97, 0], [0.98, 0.12], [0.84, 0.34], [0.88, 0.5], [0.7, 0.72], [0.62, 0.86], [0.26, 0.99]]
    : [[0.92, 0], [0.86, 0.36], [0.62, 0.78], [0.3, 0.97]];
  const r = (i: number, k: number): number => hash01(big ? 41 : 43, (i % sides) + k * 64, 0x19831);
  const point = (k: number, i: number): V3 => {
    const a = (i / sides) * 2 * Math.PI;
    const [out, up] = rings[k]!;
    const cleft = r(i, 9) < 0.3 ? 0.7 : 0.84 + 0.16 * r(i, 10);
    const reach = out * (k < rings.length - 2 ? cleft : 0.9) * (0.91 + 0.15 * r(i, k + 1));
    // It falls away towards its lower end.
    const tall = big ? 1 - 0.3 * Math.max(Math.cos(a), 0) * out : 1;
    return [hx * reach * Math.cos(a), k === 0 ? -0.4 : up * height * tall * (0.86 + 0.18 * r(i, k + 20)), hz * reach * Math.sin(a)];
  };
  const wet = big ? 1 : 0.62;
  // How low the green hangs over each side of it.
  const green = (i: number): number => (big ? height * (0.5 + 0.3 * r(i, 40)) : Infinity);
  const colour = (y: number, i: number): Paint => {
    if (y < wet) return 'capIbushi';
    if (y > green(i)) return y > height * 0.8 || r(i, 50) < 0.4 ? 'leaf' : 'leafDark';
    // Clefts in shade, and the faces between them bare or weathered.
    if (Math.min(r(i, 9), r(i + 1, 9)) < 0.3) return r(i, 9) < 0.3 ? 'capSilver' : 'footing';
    return r(i, 31 + Math.floor(y / 2.4)) < 0.35 ? 'mortar' : 'stone';
  };
  for (let k = 0; k + 1 < rings.length; k++) {
    for (let i = 0; i < sides; i++) {
      const [p, q, s, t] = [point(k, i), point(k, i + 1), point(k + 1, i + 1), point(k + 1, i)];
      const m = ((i + 0.5) / sides) * 2 * Math.PI;
      const facing: V3 = [Math.cos(m), 0.4, Math.sin(m)];
      const paint = colour((p[1] + q[1] + s[1] + t[1]) / 4, i);
      // The four corners do not lie in a plane: two faces, split one way and the other.
      for (const f of (i + k) % 2 ? [[p, q, s], [p, s, t]] : [[p, q, t], [q, s, t]]) face(b, f, paint, facing);
    }
  }
  const last = rings.length - 1;
  for (let i = 0; i < sides; i++) face(b, [point(last, i), point(last, i + 1), [0, height, 0]], big ? 'leaf' : 'stone', [0, 1, 0]);
  return b.geometry();
}

/** The gate on its ledge in the sea: two pillars leaning in a little on dark feet, a tie beam, and a top beam whose ends rise under a dark cap. */
function gate(): BufferGeometry {
  const { span, width, height } = SHRINE_GATE;
  const b = new ShapeBuilder();
  const half = span / 2;
  const post = 0.17;
  for (const s of [-1, 1]) {
    box(b, s * half - 0.27, s * half + 0.27, -0.27, 0.27, -0.4, 0.4, 'footing');
    const lean = 0.12;
    const at = (x: number, y: number, z: number): V3 => [s * half + x * post - (s * lean * y) / height, y, z * post];
    const top = height - 0.45;
    for (const [nx, nz] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as const) {
      const e = [nz, -nx] as const;
      face(b, [at(nx + e[0], 0.4, nz + e[1]), at(nx - e[0], 0.4, nz - e[1]), at(nx - e[0], top, nz - e[1]), at(nx + e[0], top, nz + e[1])], 'vermilion', [nx, 0, nz]);
    }
  }
  box(b, -half - 0.4, half + 0.4, -0.09, 0.09, height - 1.2, height - 0.94, 'vermilion');
  box(b, -0.12, 0.12, -0.08, 0.08, height - 0.94, height - 0.45, 'vermilion');
  // The top beam in three lengths, its outer ones rising, under its cap.
  const tip = width / 2;
  for (const [x0, x1, r0, r1] of [[-tip, -half, 0.2, 0], [-half, half, 0, 0], [half, tip, 0, 0.2]] as const) {
    for (const [lo, hi, z, paint] of [[-0.45, -0.17, 0.17, 'vermilion'], [-0.17, 0, 0.27, 'capIbushi']] as const) {
      const p = (x: number, y: number, r: number, k: number): V3 => [x, height + y + r - 0.2, k * z];
      for (const k of [-1, 1]) face(b, [p(x0, lo, r0, k), p(x1, lo, r1, k), p(x1, hi, r1, k), p(x0, hi, r0, k)], paint, [0, 0, k]);
      face(b, [p(x0, hi, r0, 1), p(x1, hi, r1, 1), p(x1, hi, r1, -1), p(x0, hi, r0, -1)], paint, [0, 1, 0]);
      face(b, [p(x0, lo, r0, 1), p(x1, lo, r1, 1), p(x1, lo, r1, -1), p(x0, lo, r0, -1)], paint, [0, -1, 0]);
      for (const [x, r, n] of [[x0, r0, -1], [x1, r1, 1]] as const) face(b, [p(x, lo, r, -1), p(x, lo, r, 1), p(x, hi, r, 1), p(x, hi, r, -1)], paint, [n, 0, 0]);
    }
  }
  return b.geometry();
}

/** A limb from `a` to `c`, square across, as thick as `ra` and `rc` at its ends: light on top, dark beneath. */
function limb(b: ShapeBuilder, a: V3, c: V3, ra: number, rc: number, top: Paint, under: Paint): void {
  const d: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const flat = Math.hypot(d[0], d[2]) || 1;
  const upright = flat < 0.2 * Math.abs(d[1]);
  // Across it on the level, and the way up from it.
  const e: V3 = upright ? [1, 0, 0] : [-d[2] / flat, 0, d[0] / flat];
  const long = Math.hypot(...d);
  const u: V3 = [(e[1] * d[2] - e[2] * d[1]) / -long, (e[2] * d[0] - e[0] * d[2]) / -long, (e[0] * d[1] - e[1] * d[0]) / -long];
  const at = (p: V3, r: number, i: number): V3 => {
    const [s, t] = [[1, 0], [0, 1], [-1, 0], [0, -1]][((i % 4) + 4) % 4] as [number, number];
    return [p[0] + r * (s * e[0] + t * u[0]), p[1] + r * (s * e[1] + t * u[1]), p[2] + r * (s * e[2] + t * u[2])];
  };
  for (let i = 0; i < 4; i++) {
    const m = [[1, 1], [-1, 1], [-1, -1], [1, -1]][i] as [number, number];
    const facing: V3 = [m[0] * e[0] + m[1] * u[0], m[0] * e[1] + m[1] * u[1], m[0] * e[2] + m[1] * u[2]];
    face(b, [at(a, ra, i), at(c, rc, i), at(c, rc, i + 1), at(a, ra, i + 1)], facing[1] > 0 ? top : under, facing);
  }
  for (const [p, r, s] of [[a, ra, -1], [c, rc, 1]] as const) face(b, [at(p, r, 0), at(p, r, 1), at(p, r, 2), at(p, r, 3)], top, [s * d[0], s * d[1], s * d[2]]);
}

/** A trunk the sea has left, bleached: its roots in the air at one end, a broken limb or two along it. */
function driftwood(): BufferGeometry {
  const b = new ShapeBuilder();
  limb(b, [-2.4, 0.34, 0], [0.4, 0.26, 0.15], 0.38, 0.3, 'white', 'mortar');
  limb(b, [0.4, 0.26, 0.15], [3.2, 0.42, -0.25], 0.3, 0.14, 'white', 'mortar');
  for (const [x, y, z] of [[-3.1, 1.3, 0.3], [-3.2, 0.7, 0.9], [-3.2, 0.8, -0.8], [-2.9, 0.1, 0.7]] as const) limb(b, [-2.3, 0.36, 0], [x, y, z], 0.18, 0.05, 'white', 'mortar');
  limb(b, [0.7, 0.35, 0.1], [1.5, 1.45, 0.35], 0.13, 0.05, 'white', 'mortar');
  limb(b, [1.7, 0.35, 0], [2.4, 0.9, -0.75], 0.1, 0.04, 'white', 'mortar');
  return b.geometry();
}

/** An old pile, weathered, dark where the sea wets it. */
function pile(): BufferGeometry {
  const b = new ShapeBuilder();
  box(b, -0.17, 0.17, -0.17, 0.17, -0.8, 0.55, 'woodDark');
  box(b, -0.17, 0.17, -0.17, 0.17, 0.55, 1.6, 'wood', 'stone', 0.03);
  return b.geometry();
}

/** Nets' floats, orange and white, heaped on a coil of rope beside a stack of fish boxes. */
function floats(): BufferGeometry {
  const b = new ShapeBuilder();
  box(b, -0.2, 1.4, -0.7, 0.7, 0, 0.3, 'tin', 'tin', 0.2);
  for (const [x, y, z, r, paint] of [[0.1, 0.4, 0.2, 0.3, 'vermilion'], [0.7, 0.42, -0.15, 0.32, 'vermilion'], [0.5, 0.78, 0.05, 0.26, 'washWhite'], [1.1, 0.36, 0.25, 0.26, 'vermilion']] as const) {
    box(b, x - r, x + r, z - r, z + r, y, y + r, paint, paint, 0.42 * r);
    box(b, x - 0.58 * r, x + 0.58 * r, z - 0.58 * r, z + 0.58 * r, y - 0.4 * r, y, paint, paint, -0.42 * r);
  }
  box(b, -1.4, -0.6, -0.35, 0.35, 0, 0.32, 'washBlue', 'solar');
  box(b, -1.35, -0.62, -0.32, 0.38, 0.32, 0.64, 'flowerYellow', 'solar');
  return b.geometry();
}

/** A stretch of wall in one of the houses' finishes, from (x0, z0) to (x1, z1), a storey of its band at a time. */
function clad(b: ShapeBuilder, [x0, z0]: readonly [number, number], [x1, z1]: readonly [number, number], y0: number, y1: number, band: KawaraBand, facing: V3): void {
  const { v0, v1 } = houseBand(band);
  const long = Math.hypot(x1 - x0, z1 - z0) / WALL_REPEAT_M;
  for (let y = y0; y < y1 - 0.01; y += WALL_STOREY_M) {
    const to = Math.min(y + WALL_STOREY_M, y1);
    const v = v0 + ((v1 - v0) * (to - y)) / WALL_STOREY_M;
    b.face([[x0, y, z0], [x1, y, z1], [x1, to, z1], [x0, to, z0]], [[0, v0], [long, v0], [long, v], [0, v]], facing);
  }
}

/** A window or a glazed door of the atlas in a front, its foot's middle at (x, y). */
function pane(b: ShapeBuilder, x: number, y: number, z: number, w: number, h: number, cell: HouseCell, frame: Paint = 'frameBronze'): void {
  const { u0, u1, v0, v1 } = houseCell(cell);
  box(b, x - w / 2 - 0.1, x + w / 2 + 0.1, z - 0.02, z + 0.05, y - 0.1, y + h + 0.1, frame);
  b.face([[x - w / 2, y, z + 0.07], [x + w / 2, y, z + 0.07], [x + w / 2, y + h, z + 0.07], [x - w / 2, y + h, z + 0.07]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [0, 0, 1]);
}

/** A gable of tiles over [-hx, hx] × [-hz, hz] at the eaves, its ridge along x: two slabs with their undersides, the ridge's cap, and the gables under it. */
function tiled(b: ShapeBuilder, [x0, x1]: readonly [number, number], hz: number, eave: number, ridge: number, over: number, band: KawaraBand): void {
  const low = eave - ((ridge - eave) * over) / hz;
  for (const s of [1, -1]) roofSlab(b, [[x0 - over, low, s * (hz + over)], [x1 + over, low, s * (hz + over)], [x1 + over, ridge, 0], [x0 - over, ridge, 0]], [0, 1, 3]);
  beam(b, [x0 - over, ridge, 0], [x1 + over, ridge, 0], 0.42, 0.3);
  for (const [x, n] of [[x0, -1], [x1, 1]] as const) b.swatch([[x, eave - 0.1, hz], [x, eave - 0.1, -hz], [x, ridge - 0.12, 0]], band, [n, 0, 0]);
}

/**
 * The small houses of a bay's harbour, their fronts to the water and the line: a storey and a half of plaster over boards, one
 * low and long with a lean-to of sheet, and a tall narrow one with its nets' loft open. Kawara over all, for the sun to lie on.
 */
function harbourHouse(kind: 'house-a' | 'house-b' | 'house-c'): BufferGeometry {
  const b = new ShapeBuilder();
  const shell = (x0: number, x1: number, hz: number, y1: number, lower: KawaraBand, upper: KawaraBand, split: number): void => {
    for (const [y, to, band] of [[0, split, lower], [split, y1, upper]] as const) {
      if (to - y < 0.05) continue;
      clad(b, [x0, hz], [x1, hz], y, to, band, [0, 0, 1]);
      clad(b, [x1, -hz], [x0, -hz], y, to, band, [0, 0, -1]);
      clad(b, [x0, -hz], [x0, hz], y, to, band, [-1, 0, 0]);
      clad(b, [x1, hz], [x1, -hz], y, to, band, [1, 0, 0]);
    }
  };
  if (kind === 'house-a') {
    shell(-4.1, 4.1, 3.2, 5.1, 'wallBoards', 'wallPlaster', 2.7);
    tiled(b, [-4.1, 4.1], 3.2, 5.1, 7.1, 0.65, 'plaster');
    // The lower roof over its front, on two posts.
    const [y, z] = [2.95, 3.2];
    roofSlab(b, [[-4.5, y - 0.75, z + 1.5], [4.5, y - 0.75, z + 1.5], [4.5, y, z], [-4.5, y, z]], [0, 1, 3]);
    for (const x of [-4.1, 4.1]) box(b, x - 0.08, x + 0.08, z + 1.2, z + 1.36, 0, y - 0.7, 'woodDark');
    pane(b, -2, 0.3, z, 2.5, 1.85, 'sash4');
    pane(b, 1.7, 0.1, z, 1.8, 2, 'sash2', 'frameWood');
    for (const x of [-2.3, 1.9]) pane(b, x, 3.65, z, 1.9, 1.1, 'sash2');
  } else if (kind === 'house-b') {
    shell(-3.9, 3.9, 3, 2.9, 'wallMortar', 'wallMortar', 2.9);
    tiled(b, [-3.9, 3.9], 3, 2.9, 4.9, 0.6, 'plaster');
    pane(b, -1.9, 0.75, 3, 2.3, 1.3, 'sash2');
    pane(b, 1.6, 0.1, 3, 1.7, 2, 'sash2', 'frameAlu');
    // Its washing, out in the sun.
    for (const x of [-3.7, -0.5]) box(b, x - 0.05, x + 0.05, 4.1, 4.2, 0, 2.05, 'steel');
    box(b, -3.7, -0.5, 4.12, 4.18, 1.98, 2.04, 'steel');
    for (const [x, w, h, paint] of [[-3.3, 0.7, 0.9, 'washWhite'], [-2.4, 0.6, 0.7, 'washBlue'], [-1.6, 0.7, 1, 'washWhite'], [-0.9, 0.4, 0.6, 'washPink']] as const) box(b, x - w / 2, x + w / 2, 4.12, 4.18, 1.98 - h, 1.98, paint);
  } else {
    shell(-3.2, 3.2, 3, 4.9, 'wallTin', 'wallOchre', 2.4);
    tiled(b, [-3.2, 3.2], 3, 4.9, 6.7, 0.55, 'plaster');
    pane(b, -1.4, 0.1, 3, 2.2, 2, 'sash4', 'frameAlu');
    pane(b, 1.5, 3.2, 3, 1.7, 1.1, 'sash2');
    // A boat-shed's lean-to at its side, dark within.
    const [x0, x1] = [3.2, 4.6];
    face(b, [[x0, 0, 2.2], [x1, 0, 2.2], [x1, 1.9, 2.2], [x0, 2.5, 2.2]], 'woodDark', [0, 0, 1]);
    face(b, [[x1, 0, 2.2], [x1, 0, -2.4], [x1, 1.9, -2.4], [x1, 1.9, 2.2]], 'tin', [1, 0, 0]);
    face(b, [[x0, 2.6, 2.6], [x1 + 0.2, 1.85, 2.6], [x1 + 0.2, 1.85, -2.6], [x0, 2.6, -2.6]], 'capTinRed', [0.4, 1, 0]);
  }
  return b.geometry();
}

/** The fishermen's shed: long and white, its sheet roof bleached, two wide doors open on the dark, crates and floats at them. */
function harbourShed(): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz, eave, ridge] = [5.6, 3.4, 3.5, 5.2];
  for (const s of [-1, 1]) {
    face(b, [[s * hx, 0, -hz], [s * hx, 0, hz], [s * hx, eave, hz], [s * hx, eave, -hz]], 'washWhite', [s, 0, 0]);
    face(b, [[s * hx, eave, -hz], [s * hx, eave, hz], [s * hx, ridge - 0.08, 0]], 'washWhite', [s, 0, 0]);
    const [ex, ez, low] = [hx + 0.4, hz + 0.5, eave - 0.22];
    face(b, [[-ex, low, s * ez], [ex, low, s * ez], [ex, ridge, 0], [-ex, ridge, 0]], 'capTinBlue', [0, 1, 0]);
    face(b, [[-ex, low - 0.12, s * ez], [ex, low - 0.12, s * ez], [ex, low, s * ez], [-ex, low, s * ez]], 'white', [0, 0, s]);
    for (const e of [-1, 1]) face(b, [[e * ex, low - 0.12, s * ez], [e * ex, low, s * ez], [e * ex, ridge, 0], [e * ex, ridge - 0.12, 0]], 'white', [e, 0, 0]);
    // The seams of the sheet, a rib to every two metres.
    for (let x = -ex + 1; x < ex; x += 2) face(b, [[x, low + 0.03, s * ez], [x + 0.14, low + 0.03, s * ez], [x + 0.14, ridge + 0.03, 0], [x, ridge + 0.03, 0]], 'tin', [0, 1, 0]);
  }
  face(b, [[-hx, 0, -hz], [hx, 0, -hz], [hx, eave, -hz], [-hx, eave, -hz]], 'washWhite', [0, 0, -1]);
  // The front: piers between the doors, a band over them, the dark behind.
  for (const [x0, x1] of [[-hx, -4.7], [-0.9, 0.9], [4.7, hx]] as const) face(b, [[x0, 0, hz], [x1, 0, hz], [x1, eave, hz], [x0, eave, hz]], 'washWhite', [0, 0, 1]);
  for (const [x0, x1] of [[-4.7, -0.9], [0.9, 4.7]] as const) {
    face(b, [[x0, 2.6, hz], [x1, 2.6, hz], [x1, eave, hz], [x0, eave, hz]], 'washWhite', [0, 0, 1]);
    face(b, [[x0, 0, hz - 0.6], [x1, 0, hz - 0.6], [x1, 2.6, hz - 0.6], [x0, 2.6, hz - 0.6]], 'solar', [0, 0, 1]);
    face(b, [[x0, 2.6, hz], [x1, 2.6, hz], [x1, 2.6, hz - 0.6], [x0, 2.6, hz - 0.6]], 'footing', [0, -1, 0]);
  }
  box(b, -hx - 0.02, hx + 0.02, hz - 0.02, hz + 0.04, 2.68, 3.02, 'washBlue');
  box(b, -4.3, -3.1, hz + 0.2, hz + 0.9, 0, 0.7, 'washBlue', 'solar');
  box(b, -4.2, -3.2, hz + 0.25, hz + 0.85, 0.7, 1.1, 'flowerYellow', 'solar');
  box(b, 3.4, 4.5, hz + 0.2, hz + 1, 0, 0.55, 'washWhite', 'solar');
  box(b, 1.4, 2.6, hz + 0.5, hz + 1.2, 0, 0.35, 'tin', 'tin', 0.15);
  return b.geometry();
}

/** One storey after another of a round thing, tapering: rings of flat faces, each with its paint and, if asked, a lid. */
function drums(b: ShapeBuilder, sides: number): (r0: number, r1: number, y0: number, y1: number, paint: Paint, top?: boolean) => void {
  return (r0, r1, y0, y1, paint, top = false) => {
    const at = (r: number, y: number, i: number): V3 => [r * Math.cos((i / sides) * 2 * Math.PI), y, r * Math.sin((i / sides) * 2 * Math.PI)];
    for (let i = 0; i < sides; i++) {
      const out = at(1, 0, i + 0.5);
      face(b, [at(r0, y0, i), at(r0, y0, i + 1), at(r1, y1, i + 1), at(r1, y1, i)], paint, [out[0], r0 > r1 + 0.5 ? 1 : 0, out[2]]);
      if (top) face(b, [at(r1, y1, i), at(r1, y1, i + 1), [0, y1, 0]], paint, [0, 1, 0]);
    }
  };
}

/** The white lighthouse at the head of a bay's mole: a broad foot, a tall tapering tower with its door and two windows, a gallery with a rail, the lantern under its cap. */
function lighthouse(): BufferGeometry {
  const b = new ShapeBuilder();
  const drum = drums(b, 10);
  const lamp = LIGHTHOUSE_LIGHT_M;
  drum(1.65, 1.6, 0, 0.7, 'concrete', true);
  drum(1.3, 1.22, 0.7, 1.3, 'washWhite', true);
  drum(1.1, 0.72, 1.3, 8.2, 'washWhite');
  // The gallery, carried out under its floor.
  drum(0.72, 1.12, 8.2, 8.62, 'washWhite');
  drum(1.12, 1.12, 8.62, 8.8, 'white', true);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * 2 * Math.PI;
    const [x, z] = [1.04 * Math.cos(a), 1.04 * Math.sin(a)];
    box(b, x - 0.035, x + 0.035, z - 0.035, z + 0.035, 8.8, 9.45, 'washWhite');
  }
  drum(1.07, 1.07, 9.4, 9.5, 'washWhite');
  drum(0.62, 0.62, 8.8, 9.25, 'washWhite');
  drum(0.56, 0.56, 9.25, lamp + 0.5, 'solar');
  for (let i = 0; i < 5; i++) {
    const a = ((i + 0.5) / 5) * 2 * Math.PI;
    const [x, z] = [0.58 * Math.cos(a), 0.58 * Math.sin(a)];
    box(b, x - 0.04, x + 0.04, z - 0.04, z + 0.04, 9.25, lamp + 0.5, 'washWhite');
  }
  drum(0.78, 0.7, lamp + 0.5, lamp + 0.62, 'washWhite');
  drum(0.7, 0.12, lamp + 0.62, lamp + 1.15, 'washWhite', true);
  box(b, -0.05, 0.05, -0.05, 0.05, lamp + 1.15, 11.4, 'steel');
  box(b, -0.38, 0.38, 1, 1.2, 1.3, 2.9, 'solar');
  for (const [y, z] of [[4.4, 0.93], [6.4, 0.82]] as const) box(b, -0.2, 0.2, z - 0.1, z + 0.06, y, y + 0.6, 'solar');
  return b.geometry();
}

/** A bigger boat: her white hull high in the bow, a house aft with a dark band of glass, two masts with their stays and booms, and the lamps between them. */
function trawler(): BufferGeometry {
  const b = new ShapeBuilder();
  hull(b, [[-7, 1.7, 1.45, 1.7, 0.3], [-4, 2, 1.7, 1.5, 0.3], [0, 2.05, 1.65, 1.6, 0.32], [3.6, 1.6, 1.1, 2.2, 0.4], [6, 0.75, 0.36, 3, 0.55], [7.5, 0.05, 0.04, 3.6, 0.9]], 'capTinRed', 'washWhite', 'washBlue', 0.6, 'gutterGrey');
  box(b, -5.4, -1.6, -1.25, 1.25, 0.9, 2.75, 'washWhite');
  box(b, -4.9, -2.2, -1.1, 1.1, 2.75, 3.3, 'washWhite');
  box(b, -4.8, -2.15, -1.12, 1.12, 3.3, 4, 'solar', 'solar', 0.04);
  box(b, -5.1, -1.8, -1.3, 1.3, 4, 4.2, 'washWhite');
  for (const x of [-4.8, -3.4, -2.3]) for (const s of [-1, 1]) box(b, x - 0.02, x + 0.12, s * 1.1 - 0.06, s * 1.1 + 0.06, 3.3, 4, 'washWhite');
  for (const s of [-1, 1]) for (const x of [-4.6, -3.2]) box(b, x, x + 0.6, s * 1.25 - 0.04, s * 1.25 + 0.04, 1.8, 2.3, 'solar');
  const rope = (a: V3, c: V3): void => limb(b, a, c, 0.028, 0.028, 'capIbushi', 'capIbushi');
  for (const [x, y] of [[-3.6, 9.2], [2.9, 8.6]] as const) {
    box(b, x - 0.11, x + 0.11, -0.11, 0.11, 1, y, 'white', 'white', 0.04);
    box(b, x - 0.6, x + 0.6, -0.05, 0.05, y - 1.3, y - 1.18, 'white');
  }
  // Booms, stays, and the string of lamps she fishes by.
  limb(b, [2.9, 3.4, 0], [-1, 5.2, 0], 0.08, 0.06, 'white', 'mortar');
  limb(b, [-3.6, 5.2, 0], [-6.9, 6.4, 0], 0.08, 0.06, 'white', 'mortar');
  rope([2.9, 8.4, 0], [7.4, 3.6, 0]);
  rope([2.9, 8.4, 0], [-3.6, 9, 0]);
  rope([-3.6, 9, 0], [-6.9, 1.8, 0]);
  rope([2.9, 8.2, 0], [-1, 5.2, 0]);
  for (let x = -1.2; x < 2.4; x += 0.72) box(b, x - 0.12, x + 0.12, -0.12, 0.12, 4.7, 5.05, 'washWhite');
  box(b, -1.5, 2.8, -0.03, 0.03, 5.05, 5.11, 'steel');
  // Nets and floats on her deck.
  box(b, 0, 2.2, -1.2, 1, 1.1, 1.9, 'tin', 'tin', 0.35);
  box(b, 0.4, 1.2, 0.5, 1.2, 1.2, 1.8, 'pot', 'pot', 0.16);
  return b.geometry();
}

/** Ten metres of what a sea wall's face shows, hung from its top: the coping's lip, the joint to the next length, and where the rain and the salt have run down it. */
function wallFace(way: number, breaks: -1 | 0 | 1 = 0): BufferGeometry {
  const b = new ShapeBuilder();
  const r = (k: number): number => hash01(way, k, 0x19841);
  const high = 1.55;
  box(b, -4.97, 4.97, -0.3, 0.09, -0.2, 0.05, 'concrete');
  if (breaks !== 0) {
    // In runs down the wall from its coping, each narrower and shorter than the last, towards the end that is bare.
    for (let k = 0; k < 14; k++) {
      const t = k / 14;
      const [x, w] = [breaks * (-4.97 + 9.6 * t), 0.72 * (1 - 0.8 * t)];
      const long = (high - 0.2) * Math.min(1.5 - 1.25 * t - 0.35 * r(k + 40), 1);
      const xs = [x, x + breaks * w].sort((p, q) => p - q) as [number, number];
      face(b, [[xs[0], -0.19, 0.01], [xs[1], -0.19, 0.01], [xs[1] - 0.1 * w, -0.19 - long, 0.01], [xs[0] + 0.1 * w, -0.19 - 0.9 * long, 0.01]], 'gutterGrey', [0, 0, 1]);
    }
    return b.geometry();
  }
  face(b, [[-5.03, -high, 0.03], [-4.97, -high, 0.03], [-4.97, 0.05, 0.095], [-5.03, 0.05, 0.095]], 'footing', [0, 0, 1]);
  // Its foot is damp, unevenly.
  face(b, [[-4.97, -high, 0.01], [4.97, -high, 0.01], [4.97, -0.19, 0.01], [-4.97, -0.19, 0.01]], 'gutterGrey', [0, 0, 1]);
  const n = 9;
  for (let i = 0; i < n; i++) {
    const [x0, x1] = [-4.97 + (9.94 * i) / n, -4.97 + (9.94 * (i + 1)) / n];
    const h = (k: number): number => 0.16 + 0.3 * r(20 + (k % n));
    face(b, [[x0, -high, 0.018], [x1, -high, 0.018], [x1, -high + h(i + 1), 0.018], [x0, -high + h(i), 0.018]], 'footing', [0, 0, 1]);
  }
  // Streaks from under the coping, wide where they start and torn off lower down.
  for (let k = 0; k < 9; k++) {
    const x = -4.6 + 9.2 * ((k + 0.8 * r(k)) / 9);
    const [w, long] = [0.05 + 0.16 * r(k + 9) ** 2, 0.35 + 0.8 * r(k + 18)];
    face(b, [[x - w, -0.2, 0.026], [x + w, -0.2, 0.026], [x + 0.5 * w, -0.2 - long, 0.026], [x - 0.6 * w, -0.2 - 0.85 * long, 0.026]], k % 4 === 0 ? 'mortar' : 'stone', [0, 0, 1]);
  }
  for (const x of [-2.4, 2.6]) box(b, x - 0.09, x + 0.09, -0.02, 0.02, -1.12, -0.96, 'footing');
  return b.geometry();
}

/** A part's shape: its foot's middle at the origin, its front along +z, a boat's bow along +x. */
export function coastPartGeometry(kind: CoastPartKind): BufferGeometry {
  switch (kind) {
    case 'quay':
    case 'mole':
    case 'breakwater':
    case 'wharf':
      return block(kind);
    case 'net-shed':
      return shed();
    case 'net-rack':
      return rack();
    case 'boat':
    case 'boat-blue':
      return boat(kind === 'boat-blue');
    case 'skiff':
      return skiff();
    case 'tetrapod-a':
      return tetrapod(0);
    case 'tetrapod-b':
      return tetrapod(1);
    case 'tetrapod-c':
      return tetrapod(2);
    case 'light-red':
      return light(true);
    case 'light-white':
      return light(false);
    case 'crag':
    case 'rock':
      return rock(kind);
    case 'sea-gate':
      return gate();
    case 'driftwood':
      return driftwood();
    case 'pile':
      return pile();
    case 'floats':
      return floats();
    case 'house-a':
    case 'house-b':
    case 'house-c':
      return harbourHouse(kind);
    case 'harbour-shed':
      return harbourShed();
    case 'lighthouse':
      return lighthouse();
    case 'trawler':
      return trawler();
    case 'sea-wall-a':
      return wallFace(0);
    case 'sea-wall-b':
      return wallFace(1);
    case 'sea-wall-c':
      return wallFace(2);
    case 'sea-wall-from':
      return wallFace(3, -1);
    case 'sea-wall-to':
      return wallFace(4, 1);
  }
}
