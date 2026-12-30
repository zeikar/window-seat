import type { BufferGeometry } from 'three';
import { FIELD_GROVE, SHRINE_GATE, TRACK_POLES } from '../config';
import { TRUNK, type GrovePartKind, type GroveScene } from '../world/fieldGrove';
import { TRACK_POLE_M } from '../world/trackPoles';
import { BLOCK_COURSES, BLOCK_M, BLOCKS_REPEAT_M, kawaraBandV, type KawaraBand } from './bake';
import type { EdgeWriter } from './hamletEdges';
import { housePaint } from './houseAtlas';
import { NO_INK_U } from './surface';
import { bar, block, ShapeBuilder } from './villages';

/*
 * What stands in a shrine's grove out in the fields (#302; world/fieldGrove.ts) and beside the farm tracks (world/trackPoles.ts), as
 * shapes on the kawara atlas that are copied into a slot's boundary mesh (render/hamletEdges.ts): this project's own
 * simple ones, with no writing.
 */

type V3 = readonly [number, number, number];

/** A tapering round of `sides` faces from `a` to `b`, `ra` and `rb` thick, in a band wrapped once round it, or in one flat paint. */
function limb(b: ShapeBuilder, a: V3, to: V3, ra: number, rb: number, sides: number, look: KawaraBand | readonly [number, number]): void {
  const flatly = typeof look !== 'string';
  const [v0, v1] = flatly ? [look[1], look[1]] : kawaraBandV(look);
  const d: V3 = [to[0] - a[0], to[1] - a[1], to[2] - a[2]];
  const len = Math.hypot(...d);
  const flat = Math.hypot(d[0], d[2]);
  // Two ways square to it: one level, one up.
  const e: V3 = flat > 1e-4 ? [d[2] / flat, 0, -d[0] / flat] : [1, 0, 0];
  const f: V3 = [(d[1] * e[2] - d[2] * e[1]) / len, (d[2] * e[0] - d[0] * e[2]) / len, (d[0] * e[1] - d[1] * e[0]) / len];
  const at = (p: V3, r: number, k: number): V3 => {
    const t = (2 * Math.PI * k) / sides;
    const [c, s] = [Math.cos(t) * r, Math.sin(t) * r];
    return [p[0] + e[0] * c + f[0] * s, p[1] + e[1] * c + f[1] * s, p[2] + e[2] * c + f[2] * s];
  };
  for (let k = 0; k < sides; k++) {
    const m = (2 * Math.PI * (k + 0.5)) / sides;
    const out: V3 = [0, 1, 2].map((i) => e[i]! * Math.cos(m) + f[i]! * Math.sin(m)) as unknown as V3;
    const [u0, u1] = flatly ? [look[0], look[0]] : [k / sides, (k + 1) / sides];
    b.face([at(a, ra, k), at(a, ra, k + 1), at(to, rb, k + 1), at(to, rb, k)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], out);
  }
}

/** The gate, as a hamlet's shrine has it, all of weathered stone. */
function stoneGate(): BufferGeometry {
  const { span, width, depth, height } = SHRINE_GATE;
  const b = new ShapeBuilder();
  const top = height - 0.42;
  for (const s of [-1, 1]) {
    block(b, (s * span) / 2, 0, 0.48, 0.48, 0, 0.24, 'footing');
    // Its pillars lean in a little.
    limb(b, [(s * span) / 2, 0.2, 0], [(s * span) / 2 - s * 0.08, top, 0], 0.17, 0.14, 8, 'footing');
  }
  block(b, 0, 0, span + 0.9, 0.17, height - 1.12, height - 0.9, 'footing');
  block(b, 0, 0, 0.22, 0.15, height - 0.9, top, 'footing');
  const [flat, tip] = [span / 2, width / 2];
  const rise = 0.13;
  for (const [x0, x1, r0, r1] of [[-flat, flat, 0, 0], [flat, tip, 0, rise], [-tip, -flat, rise, 0]] as const) bar(b, x0, x1, [top + r0, top + 0.4 + r0], [top + r1, top + 0.4 + r1], depth * 0.8, 'footing');
  return b.geometry();
}

/** A stone lantern: a stepped foot, a post, a box for the light, open to the front, and a broad cap with a knob. */
function lantern(): BufferGeometry {
  const { height, width, lightM } = FIELD_GROVE.lantern;
  const b = new ShapeBuilder();
  const cap = lightM + 0.21;
  block(b, 0, 0, width, width, 0, 0.16, 'footing');
  block(b, 0, 0, width * 0.68, width * 0.68, 0.16, 0.3, 'footing');
  block(b, 0, 0, 0.26, 0.26, 0.3, lightM - 0.36, 'footing');
  block(b, 0, 0, width * 0.7, width * 0.7, lightM - 0.36, lightM - 0.22, 'footing');
  block(b, 0, 0, 0.4, 0.4, lightM - 0.22, cap, 'footing');
  b.swatch([[-0.12, lightM - 0.14, 0.205], [0.12, lightM - 0.14, 0.205], [0.12, lightM + 0.13, 0.205], [-0.12, lightM + 0.13, 0.205]], 'soffit', [0, 0, 1]);
  // Its cap falls to four sides.
  const [w, n] = [width / 2, 0.13];
  for (const [sx, sz] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as const) {
    const corner = (r: number, side: number, y: number): V3 => (sz !== 0 ? [side * r * sz, y, sz * r] : [sx * r, y, -side * r * sx]);
    b.swatch([corner(w, -1, cap), corner(w, 1, cap), corner(n, 1, cap + 0.24), corner(n, -1, cap + 0.24)], 'footing', [sx, 1.4, sz]);
  }
  b.swatch([[-w, cap, -w], [w, cap, -w], [w, cap, w], [-w, cap, w]], 'soffit', [0, -1, 0]);
  block(b, 0, 0, 0.16, 0.16, cap + 0.22, height, 'footing');
  return b.geometry();
}

/** Steps up a wall 1 m high, in front of it (+z), between two low curbs: `writePart` makes them as high, and as deep, as the rise is. */
function steps(): BufferGeometry {
  const { width, runM } = FIELD_GROVE.steps;
  const b = new ShapeBuilder();
  const n = 5;
  for (let i = 0; i < n; i++) {
    const [y, z] = [(i + 1) / n, (n - i) * runM];
    b.swatch([[-width / 2, y - 1 / n, z], [width / 2, y - 1 / n, z], [width / 2, y, z], [-width / 2, y, z]], 'soffit', [0, 0, 1]);
    b.swatch([[-width / 2, y, z], [width / 2, y, z], [width / 2, y, z - runM], [-width / 2, y, z - runM]], 'footing', [0, 1, 0]);
  }
  for (const s of [-1, 1]) {
    const x = s * (width / 2 + 0.12);
    const long = n * runM + 0.1;
    b.swatch([[x - 0.14, 0.2, long], [x + 0.14, 0.2, long], [x + 0.14, 1.12, 0], [x - 0.14, 1.12, 0]], 'footing', [0, 1, 0.4]);
    b.swatch([[x - 0.14, 0, long], [x + 0.14, 0, long], [x + 0.14, 0.2, long], [x - 0.14, 0.2, long]], 'footing', [0, 0, 1]);
    for (const o of [-0.14, 0.14]) b.swatch([[x + o, 0, long], [x + o, 0.2, long], [x + o, 1.12, 0], [x + o, 0, 0]], 'footing', [Math.sign(o), 0, 0]);
  }
  return b.geometry();
}

/**
 * An old tree's wood: a thick trunk out of its roots, parting into boughs that are lost in the leaves. It goes into their shade in
 * two steps, so that where the leaves before it cut it off it is as dark as they are, and never looks like a stump.
 */
function trunk(): BufferGeometry {
  const { height, radius } = TRUNK;
  const b = new ShapeBuilder();
  const [wood, shade, deep] = [housePaint('oldWood'), housePaint('oldWoodShade'), housePaint('oldWoodDeep')];
  const at = (x: number, y: number, z: number): V3 => [x, y * height, z];
  const fork = at(0.25, 0.4, 0.05);
  limb(b, at(0, -0.03, 0), at(0.03, 0.05, 0), radius * 1.7, radius * 1.12, 9, wood);
  const up = (t: number): V3 => [0.03 + (fork[0] - 0.03) * t, (0.05 + 0.35 * t) * height, 0.05 * t];
  const thick = (t: number): number => radius * (1.12 - 0.32 * t);
  for (const [t0, t1, paint] of [[0, 0.42, wood], [0.42, 0.68, shade], [0.68, 1, deep]] as const) limb(b, up(t0), up(t1), thick(t0), thick(t1), 9, paint);
  // Above the fork it draws in, so the boughs grow out of it and no cut end shows.
  limb(b, fork, at(0.3, 0.6, 0.02), radius * 0.8, radius * 0.3, 9, deep);
  for (const [x, y, z, r] of [[-1.7, 0.86, 0.4, 0.44], [2.1, 0.8, 0.5, 0.42], [0.5, 1, -0.5, 0.5], [-0.6, 0.72, 1.7, 0.32]] as const) {
    const bend = at(fork[0] + x * 0.42, 0.4 + (y - 0.4) * 0.52, fork[2] + z * 0.4);
    limb(b, [fork[0], fork[1] - 0.25, fork[2]], bend, radius * r * 1.5, radius * r, 6, deep);
    limb(b, bend, at(x, y, z), radius * r, radius * 0.1, 5, deep);
  }
  for (const [x, z] of [[1.1, 0.7], [-1.2, 0.5], [0.3, 1.3], [-0.7, -1]] as const) limb(b, [x * 0.35, 0.42, z * 0.35], [x, -0.12, z], radius * 0.5, 0.06, 5, wood);
  return b.geometry();
}

/** The gate and the hall are the hamlets' shrines' own (render/hamletEdges.ts); the rest are made here. */
export type GroveShapeKind = Exclude<GrovePartKind, 'torii' | 'hall'> | 'trackPole';
const MAKE: Readonly<Record<GroveShapeKind, () => BufferGeometry>> = { toriiStone: stoneGate, lantern, steps, trunk, trackPole };
export const GROVE_SHAPE_KINDS = Object.keys(MAKE) as GroveShapeKind[];
export const groveShape = (kind: GroveShapeKind): BufferGeometry => MAKE[kind]();

/** A wooden pole with its cross arm, a brace either side, and an insulator under each wire. No line round it, as round no pole: a few pixels across, it would swallow the rest. */
function trackPole(): BufferGeometry {
  const { armM, armDownM, wiresM, insulatorM, radiusM } = TRACK_POLES;
  const b = new ShapeBuilder();
  const h = TRACK_POLE_M;
  const [wood, dark] = [housePaint('pole'), housePaint('poleDark')];
  limb(b, [0, -0.1, 0], [0, h, 0], radiusM[0], radiusM[1], 7, wood);
  b.swatch([[-0.07, h, -0.07], [0.07, h, -0.07], [0.07, h, 0.07], [-0.07, h, 0.07]], 'soffit', [0, 1, 0]);
  const arm = h - armDownM;
  for (const [y0, y1, z0, z1, n] of [[arm - 0.11, arm, 0.18, 0.18, [0, 0, 1]], [arm - 0.11, arm, 0.08, 0.08, [0, 0, -1]], [arm, arm, 0.18, 0.08, [0, 1, 0]], [arm - 0.11, arm - 0.11, 0.18, 0.08, [0, -1, 0]]] as const) {
    b.face([[-armM, y0, z0], [armM, y0, z0], [armM, y1, z1], [-armM, y1, z1]], [wood, wood, wood, wood], n);
  }
  for (const s of [-1, 1]) limb(b, [s * 0.5, arm - 0.08, 0.13], [0, arm - 0.62, 0.1], 0.024, 0.024, 4, dark);
  for (const x of wiresM) {
    limb(b, [x, arm, 0.13], [x, arm + insulatorM * 0.45, 0.13], 0.075, 0.075, 6, 'plaster');
    limb(b, [x, arm + insulatorM * 0.45, 0.13], [x, arm + insulatorM + 0.03, 0.13], 0.055, 0.035, 6, 'plaster');
  }
  const g = b.geometry();
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + NO_INK_U);
  return g;
}

const [BLOCKS_V0, BLOCKS_V1] = kawaraBandV('blocks');
const COURSE_M = 0.42;

/** The rise's walls of squared stone and its floor, dark under the trees, in the chunk's frame. */
export function writeRise(w: EdgeWriter, { rise, riseM }: GroveScene): void {
  const face = (corners: readonly V3[], n: V3, uv: readonly (readonly [number, number])[]): void => {
    if (!w.fits(4, 2)) return;
    const [a, b, c, d] = corners.map((p, i) => w.vertex(p[0], p[1], p[2], n[0], n[1], n[2], uv[i]![0], uv[i]![1])) as [number, number, number, number];
    w.quad(a, b, c, d);
  };
  const { x0, x1, lateral0: l0, lateral1: l1 } = rise;
  const courses = Math.max(1, Math.round(riseM / COURSE_M));
  // It leans back a little as it goes up.
  const lean = 0.1 * riseM;
  const wall = (p: readonly [number, number], q: readonly [number, number], n: V3): void => {
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (let c = 0; c < courses; c += BLOCK_COURSES) {
      const k = Math.min(BLOCK_COURSES, courses - c);
      const [y0, y1] = [(c / courses) * riseM, ((c + k) / courses) * riseM];
      const back = (y: number): number => (lean * y) / riseM;
      const at = ([x, z]: readonly [number, number], y: number): V3 => [x - n[0] * back(y), y, z - n[2] * back(y)];
      const shift = (c / BLOCK_COURSES) % 2 === 1 ? BLOCK_M / BLOCKS_REPEAT_M / 2 : 0;
      // Stones twice a block's size.
      const u = long / (2 * BLOCKS_REPEAT_M);
      const top = BLOCKS_V0 + ((BLOCKS_V1 - BLOCKS_V0) * k) / BLOCK_COURSES;
      face([at(p, y0), at(q, y0), at(q, y1), at(p, y1)], n, [[shift, BLOCKS_V0], [shift + u, BLOCKS_V0], [shift + u, top], [shift, top]]);
    }
  };
  wall([x0, -l0], [x1, -l0], [0, 0, 1]);
  wall([x1, -l0], [x1, -l1], [1, 0, 0]);
  wall([x0, -l1], [x0, -l0], [-1, 0, 0]);
  const [v0, v1] = kawaraBandV('broadleaf');
  const floor = [0.4, v0 + (v1 - v0) * 0.45] as const;
  face([[x0 + lean, riseM, -l0 - lean], [x1 - lean, riseM, -l0 - lean], [x1 - lean, riseM, -l1], [x0 + lean, riseM, -l1]], [0, 1, 0], [floor, floor, floor, floor]);
}
