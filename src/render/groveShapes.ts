import type { BufferGeometry } from 'three';
import { FIELD_GROVE, SHRINE_GATE, TRACK_POLES } from '../config';
import { hash01 } from '../sim/random';
import { RISE_ROUND_M, TRUNK, type GrovePartKind, type GroveScene } from '../world/fieldGrove';
import type { LandBox } from '../world/landuse';
import { TRACK_POLE_M } from '../world/trackPoles';
import { kawaraBandV, type KawaraBand } from './bake';
import type { EdgeWriter } from './hamletEdges';
import { housePaint, type HousePaint } from './houseAtlas';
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

/** A shape's faces of one band in a flat paint instead. */
function repaint(g: BufferGeometry, paints: Partial<Record<KawaraBand, HousePaint>>): BufferGeometry {
  const uv = g.getAttribute('uv');
  for (const [band, paint] of Object.entries(paints) as [KawaraBand, HousePaint][]) {
    const [v0, v1] = kawaraBandV(band);
    const [u, v] = housePaint(paint);
    for (let i = 0; i < uv.count; i++) if (uv.getY(i) > v0 - 1e-6 && uv.getY(i) < v1 + 1e-6) uv.setXY(i, u, v);
  }
  return g;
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
  return repaint(b.geometry(), { footing: 'fieldStonePale' });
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
  return repaint(b.geometry(), { soffit: 'fieldStoneDark', footing: 'fieldStone' });
}

/**
 * An old tree's wood, all of one bark: a thick trunk out of its roots, parting low into a few boughs that end within the crown.
 * The leaves before it (world/fieldGrove.ts) hide where they end, and its shade is theirs.
 */
function trunk(): BufferGeometry {
  const { height, radius } = TRUNK;
  const b = new ShapeBuilder();
  const wood = housePaint('oldWood');
  const at = (x: number, y: number, z: number): V3 => [x, y * height, z];
  const fork = at(0.25, 0.46, 0.05);
  limb(b, at(0, -0.03, 0), at(0.03, 0.05, 0), radius * 1.7, radius * 1.12, 10, wood);
  // It leans a little one way and then the other.
  const bend = at(-0.12, 0.26, 0.02);
  limb(b, at(0.03, 0.04, 0), bend, radius * 1.14, radius * 0.92, 10, wood);
  // Each length begins within the last, so no gap shows where it bends.
  limb(b, at(-0.115, 0.235, 0.02), fork, radius * 0.94, radius * 0.84, 10, wood);
  // Above the fork it draws in, so the boughs grow out of it and no cut end shows.
  limb(b, at(0.235, 0.44, 0.05), at(0.3, 0.62, 0.02), radius * 0.85, radius * 0.3, 10, wood);
  for (const [x, y, z, r] of [[-1.2, 0.72, -0.4, 0.46], [1.5, 0.7, -0.5, 0.44], [0.5, 0.76, -0.9, 0.5]] as const) {
    const knee = at(fork[0] + x * 0.45, 0.46 + (y - 0.46) * 0.5, fork[2] + z * 0.4);
    limb(b, [fork[0], fork[1] - 0.25, fork[2]], knee, radius * r * 1.5, radius * r, 7, wood);
    limb(b, knee, at(x, y, z), radius * r, radius * 0.16, 6, wood);
  }
  for (const [x, z] of [[1.25, 0.8], [-1.35, 0.55], [0.3, 1.45], [-0.7, -1]] as const) limb(b, [x * 0.35, 0.42, z * 0.35], [x, -0.12, z], radius * 0.5, 0.06, 6, wood);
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

const STONES = { rowM: 0.58, frontM: 1.08, sideM: 1.4, bushM: 1.7 } as const;
const SALT_STONE = 0x30401;
/** The litter takes the light as leaves do that lie every way, a little towards the eye: level, it would shine like water against a low moon. */
const LITTER: V3 = [0, 0.85, 0.5];

/** The rise's outline from its back round its front to its back again, its two front corners cut away in a round: places in the chunk's frame ([x, lateral]). */
export function riseOutline({ x0, x1, lateral0: l0, lateral1: l1 }: LandBox): readonly (readonly [number, number])[] {
  const r = RISE_ROUND_M;
  const k = r * (1 - Math.SQRT1_2);
  return [[x0, l1], [x0, l0 + r], [x0 + k, l0 + k], [x0 + r, l0], [x1 - r, l0], [x1 - k, l0 + k], [x1, l0 + r], [x1, l1]];
}

/**
 * The rise in the chunk's frame: a wall of field stones, no two alike and some of them mossy, its top line as broken as they are; on it the
 * litter under the trees, dark, with the sun on it in patches, and moss along the wall; and at its back the dark of what grows there, so that no
 * field shows under the leaves.
 */
export function writeRise(w: EdgeWriter, { rise, riseM, key }: GroveScene): void {
  let n = 0;
  const roll = (): number => hash01(key, n++, SALT_STONE);
  /** A flat face of any corners, a fan round the first. */
  const face = (corners: readonly V3[], normal: V3, paint: HousePaint): void => {
    if (!w.fits(corners.length, corners.length - 2)) return;
    const [u, v] = housePaint(paint);
    const k = 1 / Math.hypot(...normal);
    const at = corners.map((p) => w.vertex(p[0], p[1], p[2], normal[0] * k, normal[1] * k, normal[2] * k, u, v));
    for (let i = 1; i + 1 < at.length; i++) w.triangle(at[0]!, at[i]!, at[i + 1]!);
  };
  const outline = riseOutline(rise);
  // It leans back a little as it goes up.
  const lean = 0.14 * riseM;
  const rows = Math.max(2, Math.round(riseM / STONES.rowM));
  const [mx, ml] = [(rise.x0 + rise.x1) / 2, (rise.lateral0 + rise.lateral1) / 2];
  for (let s = 0; s + 1 < outline.length; s++) {
    const [p, q] = [outline[s]!, outline[s + 1]!];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const [tx, tl] = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
    // Square to it, away from the rise.
    let [ox, ol] = [tl, -tx];
    if (ox * ((p[0] + q[0]) / 2 - mx) + ol * ((p[1] + q[1]) / 2 - ml) < 0) [ox, ol] = [-ox, -ol];
    const at = (along: number, y: number, proud: number): V3 => {
      const back = proud - (lean * y) / riseM;
      return [p[0] + tx * along + ox * back, y, -(p[1] + tl * along + ol * back)];
    };
    const out: V3 = [ox, 0, -ol];
    face([at(0, -0.05, 0), at(long, -0.05, 0), at(long, riseM - 0.06, 0), at(0, riseM - 0.06, 0)], out, 'fieldEarth');
    const pitch = Math.abs(ox) < 0.9 ? STONES.frontM : STONES.sideM;
    const high = riseM / rows;
    for (let row = 0; row < rows; row++) {
      const top = row === rows - 1;
      // Laid one after another, broad ones and narrow ones, the lower row the larger.
      for (let from = -0.3 * roll(); from < long - 0.25;) {
        const wide = Math.min(pitch * (1.1 - 0.12 * row) * (0.55 + 0.95 * roll() ** 1.3), long + 0.2 - from);
        const [a, b] = [wide / 2 - 0.02, (high / 2) * (0.84 + 0.34 * roll())];
        const [along, y] = [from + wide / 2, (row + 0.5) * high + (top ? 0.16 * roll() : (roll() - 0.5) * 0.12)];
        from += wide;
        const proud = 0.04 + 0.1 * roll();
        // Rounded at its corners, each its own way.
        const corner = (cx: number, cy: number): V3 => at(along + cx * a, Math.max(y + cy * b, -0.04), proud);
        const cut = (): number => 0.12 + 0.4 * roll();
        const [c0, c1, c2, c3, c4] = [cut(), cut(), cut(), cut(), cut()];
        // One turned up takes the light, one turned aside is in shade; moss lies on those along the top and at the foot.
        const moss = roll() < (top ? 0.34 : row === 0 ? 0.24 : 0.12);
        const tone = roll();
        const [aside, up] = [(roll() - 0.5) * 0.7, 0.05 + 0.5 * roll()];
        face(
          [corner(-1, 0.5 - c4), corner(-1 + 0.6 * c0, -1), corner(1 - 0.5 * c1, -1 + 0.3 * c4), corner(1, 0.6 - c2), corner(0.9 - 0.9 * c2, 0.96), corner(-1 + 1.1 * c3, 1 - 0.3 * c1)],
          [out[0] + tx * aside, up, out[2] - tl * aside],
          moss ? (tone < 0.6 ? 'fieldMoss' : 'fieldMossLit') : tone < 0.4 ? 'fieldStoneDark' : tone < 0.88 ? 'fieldStone' : 'fieldStonePale',
        );
      }
    }
  }
  // The top: moss over the wall's edge, and in from there litter, its edge ragged.
  const inset = (k: number, y: number): V3[] => outline.map(([x, l], i) => {
    const far = i === 0 || i === outline.length - 1;
    const m = lean + k * (0.75 + 0.5 * hash01(key, i, SALT_STONE + 1));
    return [x + Math.sign(mx - x) * m, y, -(far ? l : l + (l < ml ? m : 0))];
  });
  face(inset(0, riseM - 0.04), LITTER, 'fieldMoss');
  face(inset(1.5, riseM), LITTER, 'groveLitter');
  const [width, depth] = [rise.x1 - rise.x0, rise.lateral1 - rise.lateral0];
  for (let i = 0; i < 26; i++) {
    const [x, l] = [rise.x0 + width * (0.1 + 0.8 * roll()), rise.lateral0 + 2.6 + (depth - 7) * roll() ** 1.4];
    const [a, b] = [0.5 + 1.3 * roll(), 0.35 + 0.6 * roll()];
    const turn = roll();
    face(Array.from({ length: 6 }, (_, k): V3 => {
      const t = ((k + turn) / 6) * 2 * Math.PI;
      const far = 0.65 + 0.5 * hash01(key, i * 8 + k, SALT_STONE + 2);
      return [x + Math.cos(t) * a * far, riseM + 0.025, -(l + Math.sin(t) * b * far)];
    }), LITTER, 'groveLitterLit');
  }
  // Its back: bushes run together, as dark as the leaves' own depth.
  const back = -(rise.lateral1 - 1.4);
  const humps = Math.round((width - 1.6) / STONES.bushM);
  for (let i = 0; i < humps; i++) {
    const [a, b] = [rise.x0 + 0.8 + ((width - 1.6) * i) / humps, rise.x0 + 0.8 + ((width - 1.6) * (i + 1)) / humps];
    // Lower towards both ends, where nothing stands over them.
    const top = riseM + (2.3 + 1.3 * roll()) * Math.min(0.3 + (2.6 * Math.min(i + 0.5, humps - i - 0.5)) / humps, 1);
    const z = back + 0.5 * roll();
    face([[a - 0.5, riseM - 0.05, z], [b + 0.5, riseM - 0.05, z], [b + 0.35, top - 0.5, z], [(a + b) / 2 + 0.3, top, z], [(a + b) / 2 - 0.4, top - 0.06, z], [a - 0.35, top - 0.6, z]], [0, 0.2, 1], 'groveDark');
  }
}
