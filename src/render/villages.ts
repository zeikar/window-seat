import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  type ShaderMaterial,
  Vector3,
} from 'three';
import {
  FIELD_TILE_M,
  HOUSE_SHAPES,
  TRAVEL_SCREEN_X,
  VILLAGE_VENDING_DEPTH_M,
  VILLAGE_VENDING_HEIGHT_M,
  VILLAGE_VENDING_WIDTH_M,
} from '../config';
import { VILLAGE } from '../palette';
import type { ChunkDescription, GroundCover } from '../world/generate';
import {
  HOUSE_TYPES,
  MAX_HOUSES_PER_TYPE,
  MAX_VILLAGE_VENDING_PER_KIND,
  VILLAGE_VENDING_KINDS,
  type HouseType,
  type VendingKind,
} from '../world/villages';
import {
  KAWARA_EAVE_M,
  KAWARA_SLOPE_M,
  kawaraBandV,
  WALL_REPEAT_M,
  type KawaraBand,
} from './bake';
import { MAX_GROUND_STRIPS, type FeatureLayer, type LayerKind } from './ChunkBuilder';
import type { GroundKind } from './roads';
import { createOutline, createOutlineMaterial, createSurfaceMaterial } from './surface';

/*
 * The village layer (middle band): rural houses under dark kawara roofs, the vending machines
 * in front of some of them and by the crossing roads, and the village ground they stand on
 * (the `village` cover, which the band's own ground leaves to this layer).
 *
 * Every house type and vending scheme is one shared geometry, made once per world, mapped onto
 * the kawara atlas (render/bake.ts): roof slopes onto the tile courses, walls onto the plaster
 * storeys with their windows, ridges and eaves onto flat swatches. So every mesh of the layer
 * shares one toon material and one texture. Each slot holds one InstancedMesh per house type
 * (with an inverted-hull outline sharing its instances, drawn on Low: from Medium up the depth
 * edges ink the houses, post/edges.ts) and per vending scheme, sized for the
 * most a chunk can hold, and a ground mesh of fixed size, all refilled in place per chunk.
 */

export type V3 = readonly [number, number, number];

/** Collects flat faces into one indexed geometry. */
export class ShapeBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly index: number[] = [];

  /**
   * A flat polygon (3 or 4 corners in order round it) with a uv per corner. It faces `facing`:
   * the winding is reversed if its normal points the other way.
   */
  face(points: readonly V3[], uv: readonly (readonly [number, number])[], facing: V3): void {
    const [a, b, c] = points as [V3, V3, V3];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: V3 = [
      (e1[1] ?? 0) * (e2[2] ?? 0) - (e1[2] ?? 0) * (e2[1] ?? 0),
      (e1[2] ?? 0) * (e2[0] ?? 0) - (e1[0] ?? 0) * (e2[2] ?? 0),
      (e1[0] ?? 0) * (e2[1] ?? 0) - (e1[1] ?? 0) * (e2[0] ?? 0),
    ];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / len, n[1] / len, n[2] / len];
    const flip = n[0] * facing[0] + n[1] * facing[1] + n[2] * facing[2] < 0;
    if (flip) n = [-n[0], -n[1], -n[2]];
    const base = this.positions.length / 3;
    points.forEach((p, i) => {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(n[0], n[1], n[2]);
      const t = uv[i] ?? [0, 0];
      this.uvs.push(t[0], t[1]);
    });
    const tris = points.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
    if (flip) for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2] as number, tris[i + 1] as number];
    for (const t of tris) this.index.push(base + t);
  }

  /** A flat swatch face: every corner samples the middle of an atlas band. */
  swatch(points: readonly V3[], band: KawaraBand, facing: V3): void {
    const [v0, v1] = kawaraBandV(band);
    const v = (v0 + v1) / 2;
    this.face(points, points.map((_, i) => [0.25 + 0.1 * i, v] as const), facing);
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uvs), 2));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lower = (p: V3, d: number): V3 => [p[0], p[1] - d, p[2]];

/** Thickness of a roof slab at its edges (m). */
const ROOF_THICKNESS = 0.14;

/**
 * A roof slab: the kawara top over the polygon `points` (eave edge first: points[0]→points[1]),
 * the eaves' underside below it, and a fascia along each of its `outer` edges (by first corner).
 * Tile courses run parallel to the eave, counted up the slope from it.
 */
export function roofSlab(b: ShapeBuilder, points: readonly V3[], outer: readonly number[]): void {
  const o = points[0] as V3;
  const e = unit(sub(points[1] as V3, o));
  const centroid: V3 = [0, 1, 2].map((k) => points.reduce((s, p) => s + (p[k] ?? 0), 0) / points.length) as unknown as V3;
  // Up the slope: in the plane, perpendicular to the eave, towards the centroid.
  const toC = sub(centroid, o);
  const s = unit(sub(toC, [e[0] * dot(toC, e), e[1] * dot(toC, e), e[2] * dot(toC, e)]));
  const [v0, v1] = kawaraBandV('roof');
  const uv = points.map((p) => {
    const d = sub(p, o);
    return [dot(d, e) / KAWARA_EAVE_M, Math.min(v0 + (dot(d, s) / KAWARA_SLOPE_M) * (v1 - v0), v1)] as const;
  });
  b.face(points, uv, [0, 1, 0]);
  b.swatch(points.map((p) => lower(p, ROOF_THICKNESS)), 'soffit', [0, -1, 0]);
  for (const i of outer) {
    const p = points[i] as V3;
    const q = points[(i + 1) % points.length] as V3;
    const mid: V3 = [(p[0] + q[0]) / 2, 0, (p[2] + q[2]) / 2];
    b.swatch([p, q, lower(q, ROOF_THICKNESS), lower(p, ROOF_THICKNESS)], 'ridge', [mid[0] - centroid[0], 0, mid[2] - centroid[2]]);
  }
}

/** A beam of square-ish section from `a` to `b` (a ridge or hip cap, by default), width `w` and height `h`, in a flat swatch. */
export function beam(builder: ShapeBuilder, a: V3, b: V3, w: number, h: number, band: KawaraBand = 'ridge'): void {
  const d = unit(sub(b, a));
  // Across the beam, horizontal; and up, perpendicular to both.
  const side = unit([d[2], 0, -d[0]]);
  const up = unit([side[1] * d[2] - side[2] * d[1], side[2] * d[0] - side[0] * d[2], side[0] * d[1] - side[1] * d[0]]);
  const upward: V3 = up[1] < 0 ? [-up[0], -up[1], -up[2]] : up;
  const at = (p: V3, s: number, u: number): V3 => [
    p[0] + side[0] * s * (w / 2) + upward[0] * u * h,
    p[1] + side[1] * s * (w / 2) + upward[1] * u * h,
    p[2] + side[2] * s * (w / 2) + upward[2] * u * h,
  ];
  const lo = -0.3;
  const hi = 0.7;
  builder.swatch([at(a, -1, hi), at(b, -1, hi), at(b, 1, hi), at(a, 1, hi)], band, upward);
  builder.swatch([at(a, 1, lo), at(b, 1, lo), at(b, 1, hi), at(a, 1, hi)], band, side);
  builder.swatch([at(a, -1, lo), at(b, -1, lo), at(b, -1, hi), at(a, -1, hi)], band, [-side[0], -side[1], -side[2]]);
  // The end caps.
  builder.swatch([at(a, -1, lo), at(a, 1, lo), at(a, 1, hi), at(a, -1, hi)], band, [-d[0], -d[1], -d[2]]);
  builder.swatch([at(b, -1, lo), at(b, 1, lo), at(b, 1, hi), at(b, -1, hi)], band, d);
}

/** A bar along x from `x0` to `x1`, `depth` thick, its bottom and top at either end given: six faces of a flat swatch. */
export function bar(b: ShapeBuilder, x0: number, x1: number, y0: readonly [number, number], y1: readonly [number, number], depth: number, band: KawaraBand, z = 0): void {
  const c = (x: number, y: number, s: number): V3 => [x, y, z + (s * depth) / 2];
  for (const s of [-1, 1]) b.swatch([c(x0, y0[0], s), c(x1, y1[0], s), c(x1, y1[1], s), c(x0, y0[1], s)], band, [0, 0, s]);
  b.swatch([c(x0, y0[1], -1), c(x1, y1[1], -1), c(x1, y1[1], 1), c(x0, y0[1], 1)], band, [0, 1, 0]);
  b.swatch([c(x0, y0[0], -1), c(x1, y1[0], -1), c(x1, y1[0], 1), c(x0, y0[0], 1)], band, [0, -1, 0]);
  b.swatch([c(x0, y0[0], -1), c(x0, y0[1], -1), c(x0, y0[1], 1), c(x0, y0[0], 1)], band, [-1, 0, 0]);
  b.swatch([c(x1, y1[0], -1), c(x1, y1[1], -1), c(x1, y1[1], 1), c(x1, y1[0], 1)], band, [1, 0, 0]);
}

/** A plain upright box: a bar with level edges. */
export const block = (b: ShapeBuilder, x: number, z: number, width: number, depth: number, y0: number, y1: number, band: KawaraBand): void =>
  bar(b, x - width / 2, x + width / 2, [y0, y1], [y0, y1], depth, band, z);

/**
 * The four walls of a box `width` × `depth` from height `y0` to `y1`, mapped onto a wall band
 * (a storey, windows centred on each face) or a swatch.
 */
export function walls(b: ShapeBuilder, width: number, depth: number, y0: number, y1: number, band: KawaraBand): void {
  const hx = width / 2;
  const hz = depth / 2;
  const [v0, v1] = kawaraBandV(band);
  const sides: [V3, V3, V3][] = [
    [[-hx, 0, hz], [hx, 0, hz], [0, 0, 1]],
    [[hx, 0, hz], [hx, 0, -hz], [1, 0, 0]],
    [[hx, 0, -hz], [-hx, 0, -hz], [0, 0, -1]],
    [[-hx, 0, -hz], [-hx, 0, hz], [-1, 0, 0]],
  ];
  const storey = band === 'wallLower' || band === 'wallUpper';
  for (const [p, q, n] of sides) {
    const corners: V3[] = [
      [p[0], y0, p[2]],
      [q[0], y0, q[2]],
      [q[0], y1, q[2]],
      [p[0], y1, p[2]],
    ];
    if (!storey) {
      b.swatch(corners, band, n);
      continue;
    }
    const length = Math.hypot(q[0] - p[0], q[2] - p[2]) / WALL_REPEAT_M;
    const u0 = 0.5 - length / 2;
    b.face(
      corners,
      [
        [u0, v0],
        [u0 + length, v0],
        [u0 + length, v1],
        [u0, v1],
      ],
      n,
    );
  }
}

/** The plastered gable triangles at both ends (±x) of a gabled roof. */
export function gables(b: ShapeBuilder, width: number, depth: number, wallHeight: number, ridge: number, band: KawaraBand = 'plaster'): void {
  for (const sx of [-1, 1]) {
    const x = (sx * width) / 2;
    b.swatch(
      [
        [x, wallHeight, depth / 2],
        [x, wallHeight, -depth / 2],
        [x, ridge, 0],
      ],
      band,
      [sx, 0, 0],
    );
  }
}

/** A pent roof (hisashi) along both long walls at the first floor of a two-storey house. */
function pentRoofs(b: ShapeBuilder, width: number, depth: number, at: number): void {
  const reach = 0.85;
  const drop = reach * 0.45;
  const hx = width / 2 + 0.15;
  for (const sz of [1, -1]) {
    const wall = (sz * depth) / 2;
    const edge = sz * (depth / 2 + reach);
    roofSlab(
      b,
      [
        [-hx, at - drop, edge],
        [hx, at - drop, edge],
        [hx, at, wall],
        [-hx, at, wall],
      ],
      [0, 1, 3],
    );
  }
}

/** One house type's geometry at scale 1: base centred at the origin, its front (+z) a long wall. */
export function houseGeometry(type: HouseType): BufferGeometry {
  const s = HOUSE_SHAPES[type];
  const b = new ShapeBuilder();
  const hx = s.width / 2 + s.overhang;
  const hz = s.depth / 2 + s.overhang;
  const eave = s.wallHeight - s.overhang * s.pitch;
  const ridge = s.wallHeight + (s.depth / 2) * s.pitch;
  if (type === 'storehouse') {
    // A kura: a dark footing and lower wall, white plaster above.
    const skirt = 1.3;
    walls(b, s.width, s.depth, 0, skirt, 'footing');
    walls(b, s.width, s.depth, skirt, s.wallHeight, 'plaster');
  } else {
    for (let storey = 0; storey < s.storeys; storey++) {
      const y0 = (s.wallHeight * storey) / s.storeys;
      const y1 = (s.wallHeight * (storey + 1)) / s.storeys;
      walls(b, s.width, s.depth, y0, y1, storey === 0 ? 'wallLower' : 'wallUpper');
    }
  }
  if (type === 'hipped') {
    // A hipped roof: two long slopes up to a short ridge, and a triangular hip at each end.
    const run = hz;
    const r0 = -hx + run;
    const r1 = hx - run;
    for (const sz of [1, -1]) {
      roofSlab(
        b,
        [
          [-hx * sz, eave, hz * sz],
          [hx * sz, eave, hz * sz],
          [r1 * sz, ridge, 0],
          [r0 * sz, ridge, 0],
        ],
        [0],
      );
      roofSlab(
        b,
        [
          [hx * sz, eave, hz * sz],
          [hx * sz, eave, -hz * sz],
          [r1 * sz, ridge, 0],
        ],
        [0],
      );
      // Hip caps down each corner.
      beam(b, [r1 * sz, ridge, 0], [hx * sz, eave, hz], 0.32, 0.22);
      beam(b, [r1 * sz, ridge, 0], [hx * sz, eave, -hz], 0.32, 0.22);
    }
    beam(b, [r0 - 0.15, ridge, 0], [r1 + 0.15, ridge, 0], 0.42, 0.32);
  } else {
    // A gabled roof: two slopes over the long walls, overhanging the gables too.
    gables(b, s.width, s.depth, s.wallHeight, ridge);
    for (const sz of [1, -1]) {
      roofSlab(
        b,
        [
          [-hx, eave, hz * sz],
          [hx, eave, hz * sz],
          [hx, ridge, 0],
          [-hx, ridge, 0],
        ],
        [0, 1, 3],
      );
    }
    const cap = type === 'storehouse' ? 0.55 : 0.4;
    beam(b, [-hx - 0.1, ridge, 0], [hx + 0.1, ridge, 0], cap, cap * 0.75);
    if (s.storeys > 1) pentRoofs(b, s.width, s.depth, s.wallHeight / s.storeys + 0.35);
  }
  return b.geometry();
}

/** A vending machine's geometry: base centred at the origin, its front (+z) painted from its scheme's band. */
export function vendingGeometry(kind: VendingKind): BufferGeometry {
  const band: KawaraBand = kind === 'deep' ? 'vendingDeep' : 'vendingPale';
  const [v0, v1] = kawaraBandV(band);
  const b = new ShapeBuilder();
  const hx = VILLAGE_VENDING_WIDTH_M / 2;
  const hz = VILLAGE_VENDING_DEPTH_M / 2;
  const h = VILLAGE_VENDING_HEIGHT_M;
  // The front, the whole painted band: `u` runs along −x when the world is a mirror image
  // (TRAVEL_SCREEN_X), so the front reads the right way round.
  const [u0, u1] = TRAVEL_SCREEN_X < 0 ? [1, 0] : [0, 1];
  b.face(
    [
      [-hx, 0, hz],
      [hx, 0, hz],
      [hx, h, hz],
      [-hx, h, hz],
    ],
    [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ],
    [0, 0, 1],
  );
  // Sides and back: the body colour at the band's edge, with its trim stripe running round.
  const edge = 0.03;
  for (const [p, q, n] of [
    [[hx, 0, hz], [hx, 0, -hz], [1, 0, 0]],
    [[hx, 0, -hz], [-hx, 0, -hz], [0, 0, -1]],
    [[-hx, 0, -hz], [-hx, 0, hz], [-1, 0, 0]],
  ] as [V3, V3, V3][]) {
    b.face(
      [
        [p[0], 0, p[2]],
        [q[0], 0, q[2]],
        [q[0], h, q[2]],
        [p[0], h, p[2]],
      ],
      [
        [edge, v0],
        [edge, v0],
        [edge, v1],
        [edge, v1],
      ],
      n,
    );
  }
  const top = v1 - (v1 - v0) * 0.04;
  b.face(
    [
      [-hx, h, hz],
      [hx, h, hz],
      [hx, h, -hz],
      [-hx, h, -hz],
    ],
    [
      [edge, top],
      [edge, top],
      [edge, top],
      [edge, top],
    ],
    [0, 1, 0],
  );
  return b.geometry();
}

/**
 * A ground mesh for the strips of some covers: a fixed-size pool of flat quads (normal up,
 * uv in FIELD_TILE_M tiles), refilled per chunk, all of one `kind` of the ground's material
 * (render/worldMaterials.ts). The forest layer's floor.
 */
export class CoverGround {
  readonly mesh: Mesh;
  private readonly covers: readonly GroundCover[];
  constructor(material: ShaderMaterial, kind: GroundKind, ...covers: GroundCover[]) {
    this.covers = covers;
    const g = new BufferGeometry();
    for (const [name, size] of [
      ['position', 3],
      ['normal', 3],
      ['uv', 2],
    ] as const) {
      const attribute = new BufferAttribute(new Float32Array(MAX_GROUND_STRIPS * 4 * size), size);
      attribute.setUsage(DynamicDrawUsage);
      g.setAttribute(name, attribute);
    }
    const corners = MAX_GROUND_STRIPS * 4;
    g.setAttribute('aLocal', new BufferAttribute(new Float32Array(corners * 2), 2));
    g.setAttribute('aSize', new BufferAttribute(new Float32Array(corners * 2), 2));
    g.setAttribute('aKind', new BufferAttribute(new Float32Array(corners).fill(kind), 1));
    g.setAttribute('aShade', new BufferAttribute(new Float32Array(corners).fill(0.5), 1));
    const index: number[] = [];
    for (let q = 0; q < MAX_GROUND_STRIPS; q++) index.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3);
    g.setIndex(index);
    this.mesh = new Mesh(g, material);
    this.mesh.name = `${covers[0]}-ground`;
  }

  build(chunk: ChunkDescription): void {
    const g = this.mesh.geometry;
    const pos = (g.getAttribute('position') as BufferAttribute).array as Float32Array;
    const nor = (g.getAttribute('normal') as BufferAttribute).array as Float32Array;
    const uv = (g.getAttribute('uv') as BufferAttribute).array as Float32Array;
    const strips = chunk.middle.groundStrips;
    let q = 0;
    for (let i = 0; i < strips.length && q < MAX_GROUND_STRIPS; i++) {
      const s = strips[i];
      if (!s || !this.covers.includes(s.cover)) continue;
      for (let c = 0; c < 4; c++) {
        // Corners counter-clockwise seen from above, from (x0, lateral0).
        const x = c === 1 || c === 2 ? s.x1 : s.x0;
        const l = c >= 2 ? s.lateral1 : s.lateral0;
        const v = q * 4 + c;
        pos[v * 3] = x;
        pos[v * 3 + 1] = 0;
        pos[v * 3 + 2] = -l;
        nor[v * 3] = 0;
        nor[v * 3 + 1] = 1;
        nor[v * 3 + 2] = 0;
        uv[v * 2] = x / FIELD_TILE_M;
        uv[v * 2 + 1] = l / FIELD_TILE_M;
      }
      q++;
    }
    pos.fill(0, q * 12);
    for (const name of ['position', 'normal', 'uv']) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
    g.setDrawRange(0, q * 6);
    g.computeBoundingSphere();
    this.mesh.visible = q > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}

/**
 * Show an instanced mesh's first `count` instances (and its outline's, which shares the
 * instance matrices), after they were rewritten. Only those instances are uploaded, and nothing
 * when there are none: the pool beyond `count` is never drawn.
 */
export function refreshInstances(mesh: InstancedMesh, count: number, outline?: InstancedMesh, keepVisible = false): void {
  mesh.count = count;
  mesh.visible = count > 0 || keepVisible;
  if (count > 0) {
    const matrices = mesh.instanceMatrix;
    matrices.clearUpdateRanges();
    matrices.addUpdateRange(0, count * 16);
    matrices.needsUpdate = true;
    mesh.computeBoundingSphere();
  }
  if (outline) {
    outline.count = count;
    outline.visible = count > 0;
    if (count > 0) outline.computeBoundingSphere();
  }
}

const matrix = new Matrix4();
const scaling = new Vector3();

/** Write instance `i` of `mesh`: turned by `rotation`, scaled by `scale`, at (x, 0, −lateral). */
export function placeInstance(mesh: InstancedMesh, i: number, x: number, lateral: number, rotation: number, scale: number): void {
  matrix.makeRotationY(rotation).scale(scaling.set(scale, scale, scale)).setPosition(x, 0, -lateral);
  mesh.setMatrixAt(i, matrix);
}

/** An instanced mesh's outline (sharing its instances), named after it. */
function outlined(mesh: InstancedMesh, material: ShaderMaterial): InstancedMesh {
  const outline = createOutline(mesh, material) as InstancedMesh;
  outline.name = `${mesh.name}-outline`;
  return outline;
}

/** The village layer kind: houses, vending machines and the village ground, in the middle band. */
export const villageLayer: LayerKind<ChunkDescription> = {
  name: 'villages',
  setup({ look, textures }) {
    const houseGeometries = HOUSE_TYPES.map(houseGeometry);
    const vendingGeometries = VILLAGE_VENDING_KINDS.map(vendingGeometry);
    const material = createSurfaceMaterial(look, 'kawara', { map: textures.kawara, ink: 'solid' });
    const outlineMaterial = createOutlineMaterial(look, VILLAGE.kawara[2], { large: true });
    return {
      create(): FeatureLayer<ChunkDescription> {
        const object = new Group();
        object.name = 'villages';
        const houses = houseGeometries.map((g, t) => {
          const mesh = new InstancedMesh(g, material, MAX_HOUSES_PER_TYPE);
          mesh.name = `houses-${HOUSE_TYPES[t]}`;
          return mesh;
        });
        const outlines = houses.map((mesh) => outlined(mesh, outlineMaterial));
        const vending = vendingGeometries.map((g, k) => {
          const mesh = new InstancedMesh(g, material, MAX_VILLAGE_VENDING_PER_KIND);
          mesh.name = `vending-${VILLAGE_VENDING_KINDS[k]}`;
          return mesh;
        });
        const vendingOutlines = vending.map((mesh) => outlined(mesh, outlineMaterial));
        // The first house mesh stays drawn (with no instances) wherever the slot holds a chunk,
        // so the shared material's shader and the atlas are ready from the first frame, not
        // made when the ride first reaches a village.
        const primer = houses[0] as InstancedMesh;
        primer.frustumCulled = false;
        object.add(...houses, ...outlines, ...vending, ...vendingOutlines);
        const counts = new Array<number>(Math.max(HOUSE_TYPES.length, VILLAGE_VENDING_KINDS.length)).fill(0);
        return {
          object,
          build(chunk) {
            counts.fill(0);
            for (const h of chunk.middle.houses) {
              const t = HOUSE_TYPES.indexOf(h.type);
              const mesh = houses[t];
              const n = counts[t] ?? 0;
              if (!mesh || n >= MAX_HOUSES_PER_TYPE) continue;
              placeInstance(mesh, n, h.x, h.lateral, h.rotation, h.scale);
              counts[t] = n + 1;
            }
            houses.forEach((mesh, t) => refreshInstances(mesh, counts[t] ?? 0, outlines[t], mesh === primer));
            counts.fill(0);
            for (const m of chunk.middle.vendingMachines) {
              const k = VILLAGE_VENDING_KINDS.indexOf(m.kind);
              const mesh = vending[k];
              const n = counts[k] ?? 0;
              if (!mesh || n >= MAX_VILLAGE_VENDING_PER_KIND) continue;
              placeInstance(mesh, n, m.x, m.lateral, m.rotation, 1);
              counts[k] = n + 1;
            }
            vending.forEach((mesh, k) => refreshInstances(mesh, counts[k] ?? 0, vendingOutlines[k]));
          },
          dispose() {
            for (const mesh of [...houses, ...vending]) mesh.dispose();
          },
        };
      },
      dispose() {
        for (const g of [...houseGeometries, ...vendingGeometries]) g.dispose();
        material.dispose();
        outlineMaterial.dispose();
      },
    };
  },
};
