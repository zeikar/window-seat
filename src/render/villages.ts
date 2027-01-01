import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Points,
  type ShaderMaterial,
  Sphere,
  Vector3,
} from 'three';
import {
  FIELD_TILE_M,
  VILLAGE_VENDING_DEPTH_M,
  VILLAGE_VENDING_HEIGHT_M,
  VILLAGE_VENDING_WIDTH_M,
} from '../config';
import { WINDOW_GLOW } from '../materials';
import { VILLAGE } from '../palette';
import type { FarmThing, Greenhouse } from '../world/farmland';
import type { FieldThing } from '../world/fieldThings';
import type { ChunkDescription, GroundCover } from '../world/generate';
import { MAX_VILLAGE_VENDING, VILLAGE_VENDING_KINDS, type House, type VendingKind, type VendingMachine } from '../world/villages';
import type { YardThing } from '../world/yards';
import { kawaraBandV, type KawaraBand } from './bake';
import { MAX_GROUND_STRIPS, type FeatureLayer, type LayerKind } from './ChunkBuilder';
import { KAWARA_EAVE_M, KAWARA_SLOPE_M } from './houseAtlas';
import { HOUSE_LAMPS, HouseWriter } from './houseMesh';
import { machineBody, machineFront } from './fronts/machineMesh';
import type { MachineMake } from './fronts/machines';
import type { GroundKind } from './roads';
import { flatCell, paintCell } from './stationAtlas';
import { SNOW_MARK } from './snow';
import { PLINTH_M, STATION_LAMP_KIND, STATION_LAMPS } from './stationMesh';
import { createOutlineMaterial, createSingle, createSurfaceMaterial, lampOnAt, lampU, surfaceNormalMaps } from './surface';

/*
 * The village layer (middle band): rural houses under dark kawara roofs, the vending machines
 * in front of some of them and by the crossing roads, and the village ground they stand on
 * (the `village` cover, which the band's own ground leaves to this layer).
 *
 * No two houses are alike, so a chunk's are written house by house into one mesh of its slot
 * (render/houseMesh.ts), and after them what stands about in the yards (render/yardThings.ts), of a fixed size and refilled in place. Every surface of it is on the
 * kawara atlas (render/bake.ts, render/houseAtlas.ts), so it is one draw, with one more for the
 * thin fittings, which take no ink, and one per shadow cascade. The vending machines of a chunk,
 * whatever their schemes, are written into another mesh of its slot in the same way: one draw too.
 *
 * On Low an inverted hull outlines the houses and the machines; from Medium up the depth edges ink
 * them (post/edges.ts). Low draws the houses without their relief and fittings.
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
   * the winding is reversed if its normal points the other way. `mark`: what its normals' length says of the snow (snow.ts, SNOW_MARK).
   */
  face(points: readonly V3[], uv: readonly (readonly [number, number])[], facing: V3, mark = 1): void {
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
      this.normals.push(n[0] * mark, n[1] * mark, n[2] * mark);
      const t = uv[i] ?? [0, 0];
      this.uvs.push(t[0], t[1]);
    });
    const tris = points.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
    if (flip) for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2] as number, tris[i + 1] as number];
    for (const t of tris) this.index.push(base + t);
  }

  /** A flat swatch face: every corner samples the middle of an atlas band. */
  swatch(points: readonly V3[], band: KawaraBand, facing: V3, mark = 1): void {
    const [v0, v1] = kawaraBandV(band);
    const v = (v0 + v1) / 2;
    this.face(points, points.map((_, i) => [0.25 + 0.1 * i, v] as const), facing, mark);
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
    b.swatch([p, q, lower(q, ROOF_THICKNESS), lower(p, ROOF_THICKNESS)], 'ridge', [mid[0] - centroid[0], 0, mid[2] - centroid[2]], SNOW_MARK.edge);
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

/** The four walls of a box `width` × `depth` from height `y0` to `y1`, in a swatch. */
export function walls(b: ShapeBuilder, width: number, depth: number, y0: number, y1: number, band: KawaraBand): void {
  const hx = width / 2;
  const hz = depth / 2;
  const sides: [V3, V3, V3][] = [
    [[-hx, 0, hz], [hx, 0, hz], [0, 0, 1]],
    [[hx, 0, hz], [hx, 0, -hz], [1, 0, 0]],
    [[hx, 0, -hz], [-hx, 0, -hz], [0, 0, -1]],
    [[-hx, 0, -hz], [-hx, 0, hz], [-1, 0, 0]],
  ];
  for (const [p, q, n] of sides) b.swatch([[p[0], y0, p[2]], [q[0], y0, q[2]], [q[0], y1, q[2]], [p[0], y1, p[2]]], band, n);
}

/** The gable triangles at both ends (±x) of a gabled roof, in a swatch. */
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

/** The machines come on one after another over this share of the evening's lamps' coming on. */
const VENDING_SPREAD = 0.35;
/** How far on in the evening the machine at (x, z) in its chunk lights up (surface.ts, lampU). */
function vendingStep(x: number, z: number): number {
  const m = 0.618 * x + 0.371 * z;
  return VENDING_SPREAD * (m - Math.floor(m));
}
/** The hour's `lampsOn` at which it does. */
export const vendingMoment = (x: number, z: number): number => lampOnAt(lampU(0.5, STATION_LAMP_KIND.drinks, vendingStep(x, z)))!;

/** Which of the platforms' makes a village's kinds are: drawn in the station's atlas (fronts/machines.ts). */
export const VENDING_MAKES: Readonly<Record<VendingKind, MachineMake>> = { pale: 'green', deep: 'blue', red: 'red' };

/** A vending machine's geometry: base centred at the origin, its drawn front at +z, and the rest in its body's colour. */
export function vendingGeometry(kind: VendingKind): BufferGeometry {
  const make = VENDING_MAKES[kind];
  const b = new ShapeBuilder();
  const hx = VILLAGE_VENDING_WIDTH_M / 2;
  const hz = VILLAGE_VENDING_DEPTH_M / 2;
  const h = VILLAGE_VENDING_HEIGHT_M;
  // All of the front a lamp's (surface.ts, lampU): what shines of it once lit is in the atlas's alpha.
  for (const { corners, uvs, facing } of machineFront(make, VILLAGE_VENDING_WIDTH_M, h - PLINTH_M)) {
    b.face(corners.map(([x, y, z]) => [x, y + PLINTH_M, z + hz] as const), uvs.map(([u, v]) => [lampU(u, STATION_LAMP_KIND.drinks, 0), v] as const), facing);
  }
  // Its plinth, dark, so that its own light on the road doesn't blaze on its foot.
  const dark = flatCell(paintCell('frame'));
  b.face([[-hx, 0, hz], [hx, 0, hz], [hx, PLINTH_M, hz], [-hx, PLINTH_M, hz]], [0, 1, 2, 3].map(() => [dark.u0, dark.v0] as const), [0, 0, 1]);
  const { u0, v0 } = machineBody(make);
  const plain = [0, 1, 2, 3].map(() => [u0, v0] as const);
  for (const [p, q, n] of [
    [[hx, hz], [hx, -hz], [1, 0, 0]],
    [[hx, -hz], [-hx, -hz], [0, 0, -1]],
    [[-hx, -hz], [-hx, hz], [-1, 0, 0]],
  ] as const) {
    b.face([[p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], h, q[1]], [p[0], h, p[1]]], plain, n);
  }
  b.face([[-hx, h, hz], [hx, h, hz], [hx, h, -hz], [-hx, h, -hz]], plain, [0, 1, 0]);
  return b.geometry();
}

/** The machines of a slot's chunk in one geometry, refilled in place: each kind's own shape, turned and stood where it stands, its lamps coming on at their own moment. */
export class VendingWriter {
  readonly geometry = new BufferGeometry();
  private readonly shapes: Readonly<Record<VendingKind, BufferGeometry>>;
  private written = 0;

  constructor(shapes: Readonly<Record<VendingKind, BufferGeometry>>) {
    this.shapes = shapes;
    const all = Object.values(shapes);
    const corners = MAX_VILLAGE_VENDING * Math.max(...all.map((g) => g.getAttribute('position').count));
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) this.geometry.setAttribute(name, new BufferAttribute(new Float32Array(corners * size), size).setUsage(DynamicDrawUsage));
    this.geometry.setIndex(new BufferAttribute(new Uint16Array(MAX_VILLAGE_VENDING * Math.max(...all.map((g) => g.index!.count))), 1).setUsage(DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0);
    this.geometry.boundingSphere = new Sphere();
  }

  /** Write a chunk's machines; returns how many there are. */
  fill(machines: readonly VendingMachine[]): number {
    const [position, normal, uv] = (['position', 'normal', 'uv'] as const).map((name) => this.geometry.getAttribute(name) as BufferAttribute) as [BufferAttribute, BufferAttribute, BufferAttribute];
    const index = this.geometry.index!;
    const count = Math.min(machines.length, MAX_VILLAGE_VENDING);
    let [vertex, corner] = [0, 0];
    for (let k = 0; k < count; k++) {
      const { kind, x, lateral, rotation } = machines[k]!;
      const shape = this.shapes[kind];
      const [p, n, t, own] = [shape.getAttribute('position'), shape.getAttribute('normal'), shape.getAttribute('uv'), shape.index!];
      const [sin, cos] = [Math.sin(rotation), Math.cos(rotation)];
      const lit = lampU(0, STATION_LAMP_KIND.drinks, vendingStep(x, -lateral)) - lampU(0, STATION_LAMP_KIND.drinks, 0);
      for (let i = 0; i < own.count; i++) index.setX(corner++, vertex + own.getX(i));
      for (let i = 0; i < p.count; i++, vertex++) {
        position.setXYZ(vertex, x + p.getX(i) * cos + p.getZ(i) * sin, p.getY(i), -lateral - p.getX(i) * sin + p.getZ(i) * cos);
        normal.setXYZ(vertex, n.getX(i) * cos + n.getZ(i) * sin, n.getY(i), -n.getX(i) * sin + n.getZ(i) * cos);
        uv.setXY(vertex, t.getX(i) + (t.getX(i) < 0 ? lit : 0), t.getY(i));
      }
    }
    // Nothing of the last chunk is left past what this one wrote.
    if (this.written > vertex) for (const a of [position, normal, uv]) a.array.fill(0, vertex * a.itemSize, this.written * a.itemSize);
    this.written = vertex;
    this.geometry.setDrawRange(0, corner);
    if (count > 0) flagFilled(this.geometry, vertex, corner);
    return count;
  }
}

/** The shade a wood's floor has under bamboo (render/worldMaterials.ts reads it): under cedars that close it is 1, elsewhere that of a bright wood. */
export const GROVE_FLOOR = 0.75;
export const BRIGHT_FLOOR = 0.5;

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
    const shade = (g.getAttribute('aShade') as BufferAttribute).array as Float32Array;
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
        shade[v] = s.grove ? GROVE_FLOOR : s.dark ? 1 : BRIGHT_FLOOR;
      }
      q++;
    }
    pos.fill(0, q * 12);
    for (const name of ['position', 'normal', 'uv', 'aShade']) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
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

/**
 * The most vertices and triangles one chunk's houses are written in. render/houseMesh.test.ts checks
 * a sample of chunks stays within 80% of them; past them whole faces would be left out.
 */
export const MAX_HOUSE_VERTICES = 30_000;
export const MAX_HOUSE_TRIANGLES = 15_000;

/** A slot's empty house geometry, and the writer that fills it. */
export function createHouseGeometry(): { geometry: BufferGeometry; writer: HouseWriter } {
  const geometry = new BufferGeometry();
  const attribute = (name: string, size: number): Float32Array => {
    const a = new BufferAttribute(new Float32Array(MAX_HOUSE_VERTICES * size), size);
    a.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a.array as Float32Array;
  };
  const index = new BufferAttribute(new Uint16Array(MAX_HOUSE_TRIANGLES * 3), 1);
  index.setUsage(DynamicDrawUsage);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  geometry.boundingSphere = new Sphere();
  return { geometry, writer: new HouseWriter(attribute('position', 3), attribute('normal', 3), attribute('uv', 2), index.array as Uint16Array) };
}

/** Flag what a refilled geometry holds, its first `vertices` and `corners`, for upload, and bound it by them. */
export function flagFilled(geometry: BufferGeometry, vertices: number, corners: number): void {
  for (const a of [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getAttribute('uv'), geometry.index] as BufferAttribute[]) {
    a.clearUpdateRanges();
    a.addUpdateRange(0, a === geometry.index ? corners : vertices * a.itemSize);
    a.needsUpdate = true;
  }
  const p = geometry.getAttribute('position').array;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices * 3; i++) {
    const k = i % 3;
    if (p[i]! < lo[k]!) lo[k] = p[i]!;
    if (p[i]! > hi[k]!) hi[k] = p[i]!;
  }
  const { center } = geometry.boundingSphere!;
  center.set((lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2);
  geometry.boundingSphere!.radius = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2;
}

/** Write houses into a slot's geometry, bound it by them, and flag what they use of it for upload; returns the triangles. */
export function fillHouses(geometry: BufferGeometry, writer: HouseWriter, houses: readonly House[], greenhouses: readonly Greenhouse[] = [], things: readonly FarmThing[] = [], inFields: readonly FieldThing[] = [], yard: readonly YardThing[] = []): number {
  const filled = writer.vertices;
  writer.reset();
  for (const h of houses) writer.house(h);
  for (const g of greenhouses) writer.greenhouse(g);
  for (const t of things) writer.thing(t);
  for (const t of inFields) writer.fieldThing(t);
  for (const t of yard) writer.yardThing(t);
  // Nothing of the last chunk is left past what this one wrote.
  if (filled > writer.vertices) writer.position.fill(0, writer.vertices * 3, filled * 3);
  const triangles = writer.finish();
  if (triangles === 0) return 0;
  flagFilled(geometry, writer.vertices, triangles * 3);
  return triangles;
}

/** The village layer kind: houses, vending machines and the village ground, in the middle band. */
export const villageLayer: LayerKind<ChunkDescription> = {
  name: 'villages',
  setup({ look, textures }) {
    const machines = Object.fromEntries(VILLAGE_VENDING_KINDS.map((kind) => [kind, vendingGeometry(kind)])) as Record<VendingKind, BufferGeometry>;
    const material = createSurfaceMaterial(look, 'kawara', { map: textures.kawara, ink: 'solid', glow: WINDOW_GLOW, lamps: { kinds: HOUSE_LAMPS } });
    // A gutter or a washing pole is a pixel or two wide: inked, it would be a black line and no more.
    const fittingMaterial = createSurfaceMaterial(look, 'kawara', { map: textures.kawara });
    // The machines are drawn in the station's atlas, with its material.
    const vendingMaterial = createSurfaceMaterial(look, 'stationTrim', { map: textures.station, ink: 'solid', lamps: { kinds: STATION_LAMPS } });
    const outlineMaterial = createOutlineMaterial(look, VILLAGE.kawara[2], { large: true });
    return {
      create(): FeatureLayer<ChunkDescription> {
        const object = new Group();
        object.name = 'villages';
        const { geometry, writer } = createHouseGeometry();
        const own = <M extends Mesh>(name: string, mesh: M): M => {
          mesh.name = name;
          mesh.visible = false;
          object.add(mesh);
          return mesh;
        };
        // One instance each, so they draw, and cast their shadow, with the instanced layers' programs.
        const houses = own('houses-body', new InstancedMesh(geometry, material, 1));
        const hull = own('houses-body-outline', createSingle(geometry, outlineMaterial));
        const fittings = own('houses-fittings', new InstancedMesh(geometry, fittingMaterial, 1));
        // Each pass draws its own run of the one index, set as it comes to it.
        const [solid, face, relief, fitting] = [0, 1, 2, 3] as const;
        const upTo = (part: number): number => {
          let n = 0;
          for (let k = 0; k <= part; k++) n += writer.triangles[k]!;
          return n * 3;
        };
        houses.onBeforeRender = () => geometry.setDrawRange(0, upTo(surfaceNormalMaps(look) ? relief : face));
        houses.onBeforeShadow = () => geometry.setDrawRange(0, upTo(solid));
        hull.onBeforeRender = () => geometry.setDrawRange(0, upTo(solid));
        fittings.onBeforeRender = () => geometry.setDrawRange(upTo(relief), surfaceNormalMaps(look) ? writer.triangles[fitting]! * 3 : 0);
        // The machines the same way. Their mesh stays drawn (with no instance) wherever the slot holds a chunk,
        // as the houses' does, so its shader and atlas are ready from the first frame, not made when the ride first reaches a village.
        const row = new VendingWriter(machines);
        const vending = own('vending', new InstancedMesh(row.geometry, vendingMaterial, 1));
        const vendingHull = own('vending-outline', createSingle(row.geometry, outlineMaterial));
        // Never drawn (it has no material), but in every frame's scene, so the renderer has each slot's
        // buffers from the first frame on, and makes none when a slot first holds a house.
        for (const g of [geometry, row.geometry]) {
          const keeper = new Points(g, []);
          keeper.frustumCulled = false;
          object.add(keeper);
        }
        return {
          object,
          build(chunk) {
            const triangles = fillHouses(geometry, writer, chunk.middle.houses, chunk.middle.greenhouses, chunk.middle.farmThings, chunk.middle.fieldThings, chunk.middle.yardThings);
            houses.visible = true;
            houses.count = triangles > 0 ? 1 : 0;
            houses.frustumCulled = hull.visible = triangles > 0;
            fittings.visible = writer.triangles[fitting]! > 0;
            if (triangles > 0) for (const mesh of [houses, fittings]) mesh.computeBoundingSphere();
            const standing = row.fill(chunk.middle.vendingMachines) > 0;
            vending.visible = true;
            vending.count = standing ? 1 : 0;
            vending.frustumCulled = vendingHull.visible = standing;
            if (standing) vending.computeBoundingSphere();
          },
          dispose() {
            geometry.dispose();
            row.geometry.dispose();
            for (const mesh of [houses, fittings, vending]) mesh.dispose();
          },
        };
      },
      dispose() {
        for (const g of Object.values(machines)) g.dispose();
        material.dispose();
        vendingMaterial.dispose();
        fittingMaterial.dispose();
        outlineMaterial.dispose();
      },
    };
  },
};
