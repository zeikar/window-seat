import { Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Points, Sphere, Vector3 } from 'three';
import { HAMLET_HEDGE_STEP, HAMLET_WALL, SHRINE_GATE, SHRINE_HALL } from '../config';
import { hash01 } from '../sim/random';
import { COAST_PART_KINDS, type CoastPartKind } from '../world/coastFeatures';
import { RIVER_PART_KINDS, type RiverPartKind } from '../world/riverside';
import type { ChunkDescription } from '../world/generate';
import type { HamletEdge } from '../world/hamletEdges';
import { ownsPoint } from '../world/line';
import { PROP_KINDS, type PropKind } from '../world/props';
import { SHRINE_PART_KINDS, type ShrinePartKind } from '../world/shrine';
import { BLOCK_COPING_U, BLOCK_COURSES, BLOCK_M, BLOCKS_REPEAT_M, kawaraBandV } from './bake';
import type { FeatureLayer, LayerKind } from './ChunkBuilder';
import { coastPartGeometry } from './coastShapes';
import { riverPartGeometry } from './riverShapes';
import { createSurfaceMaterial } from './surface';
import { propGeometry } from './props';
import { bar, beam, block, gables, roofSlab, ShapeBuilder, walls } from './villages';

/*
 * The hamlet's boundaries (middle band): the block walls and hedges along its lots
 * (world/hamletEdges.ts), its shrine's gate and hall (world/shrine.ts), and the props by its
 * corners and the fields' roads: farm sheds and marker stones (world/props.ts, render/props.ts).
 *
 * All of a chunk's are one mesh, on the kawara atlas (render/bake.ts), in the foliage's surface:
 * a slot has one dynamic geometry of fixed size, refilled in place per chunk, so they cost one
 * draw a slot, and one per shadow cascade, and no program of their own. As runs of any length
 * with a clipped, uneven face they are no use as instances of one shape. They carry no hull
 * outline: a hedge is foliage, and the depth-edge pass (Medium and up) inks the walls' copings.
 *
 * - A wall is courses of blocks (the atlas's `blocks` band, stacked) under a wider coping, with a
 *   square gatepost where it ends at its lot's entrance.
 * - A hedge is a clipped profile, a little battered and rounded at its shoulders, swept along its
 *   run in steps (HAMLET_HEDGE_STEP), each step's width, height and normals varied by the lot's
 *   hash, so its face breaks into leafy masses through the ramp and its top is not ruled. Its
 *   steps are counted from its run's own start, so the two chunks a run crosses agree.
 * - The shrine's gate and hall and the props are shapes made once per world, copied in where they
 *   stand.
 *
 * A run along the line is drawn where it lies in [0, length); one across it by the chunk that
 * holds its middle, as are the shrine's parts and the props (world/line.ts, ownsPoint).
 */

/**
 * Pool sizes: the most vertices and triangles one slot draws. The most a chunk needs over 300
 * seeds × 300 chunks is 10 926 and 6 934 (render/hamletEdges.test.ts checks a sample stays
 * within 80% of them). A chunk beyond them would leave out its last runs, not fail.
 */
export const MAX_EDGE_VERTICES = 14_000;
export const MAX_EDGE_TRIANGLES = 9_000;

/** Fills a fixed-size indexed geometry with quads and triangles, dropping whole ones past its room. */
export class EdgeWriter {
  vertices = 0;
  triangles = 0;
  constructor(
    readonly position: Float32Array,
    readonly normal: Float32Array,
    readonly uv: Float32Array,
    readonly index: Uint16Array | Uint32Array,
  ) {}

  /** Whether there is room for `vertices` more and `triangles` more. */
  fits(vertices: number, triangles: number): boolean {
    return (this.vertices + vertices) * 3 <= this.position.length && (this.triangles + triangles) * 3 <= this.index.length;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    const i = this.vertices++;
    this.position[i * 3] = x;
    this.position[i * 3 + 1] = y;
    this.position[i * 3 + 2] = z;
    this.normal[i * 3] = nx;
    this.normal[i * 3 + 1] = ny;
    this.normal[i * 3 + 2] = nz;
    this.uv[i * 2] = u;
    this.uv[i * 2 + 1] = v;
    return i;
  }

  /** A triangle of written vertices, wound to face the way its first vertex's normal does. */
  triangle(a: number, b: number, c: number): void {
    const p = this.position;
    const at = (i: number, k: number): number => p[i * 3 + k] as number;
    const ux = at(b, 0) - at(a, 0);
    const uy = at(b, 1) - at(a, 1);
    const uz = at(b, 2) - at(a, 2);
    const vx = at(c, 0) - at(a, 0);
    const vy = at(c, 1) - at(a, 1);
    const vz = at(c, 2) - at(a, 2);
    const n = this.normal;
    const out = (uy * vz - uz * vy) * (n[a * 3] as number) + (uz * vx - ux * vz) * (n[a * 3 + 1] as number) + (ux * vy - uy * vx) * (n[a * 3 + 2] as number);
    this.add(a, out < 0 ? c : b, out < 0 ? b : c);
  }

  add(a: number, b: number, c: number): void {
    const t = this.triangles++ * 3;
    this.index[t] = a;
    this.index[t + 1] = b;
    this.index[t + 2] = c;
  }

  /** Two triangles over four written vertices, in order round them. */
  quad(a: number, b: number, c: number, d: number): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }
}

/**
 * A run's own frame: `s` along it from its start, `o` across it from its box's lower edge, `y` up;
 * the same for a normal's parts. `[s0, s1]` is what the chunk draws of it.
 */
class RunFrame {
  private along = true;
  private x0 = 0;
  private l0 = 0;
  s0 = 0;
  s1 = 0;
  length = 0;
  /** Across the run: its strip's width. */
  width = 0;
  constructor(private readonly w: EdgeWriter) {}

  /** Take a run, as the chunk draws it; false where the chunk draws none of it. */
  set(e: HamletEdge, chunk: ChunkDescription): boolean {
    this.along = e.axis === 'along';
    this.x0 = e.x0;
    this.l0 = e.lateral0;
    this.length = this.along ? e.x1 - e.x0 : e.lateral1 - e.lateral0;
    this.width = this.along ? e.lateral1 - e.lateral0 : e.x1 - e.x0;
    this.s0 = this.along ? Math.max(0, -e.x0) : 0;
    this.s1 = this.along ? Math.min(this.length, chunk.length - e.x0) : this.length;
    return this.along ? this.s1 > this.s0 : ownsPoint(chunk, (e.x0 + e.x1) / 2);
  }

  put(s: number, o: number, y: number, ns: number, no: number, ny: number, u: number, v: number): number {
    return this.along
      ? this.w.vertex(this.x0 + s, y, -(this.l0 + o), ns, ny, -no, u, v)
      : this.w.vertex(this.x0 + o, y, -(this.l0 + s), no, ny, -ns, u, v);
  }

  /** A box face at one end of [s0, s1] (`end` −1 or 1), or along one side (`side` −1 or 1), or its top. */
  end(s: number, end: number, o0: number, o1: number, y0: number, y1: number, u0: number, u1: number, v0: number, v1: number): void {
    const w = this.w;
    if (!w.fits(4, 2)) return;
    w.quad(this.put(s, o0, y0, end, 0, 0, u0, v0), this.put(s, o1, y0, end, 0, 0, u1, v0), this.put(s, o1, y1, end, 0, 0, u1, v1), this.put(s, o0, y1, end, 0, 0, u0, v1));
  }

  side(a: number, b: number, o: number, side: number, y0: number, y1: number, u0: number, u1: number, v0: number, v1: number): void {
    const w = this.w;
    if (!w.fits(4, 2)) return;
    w.quad(this.put(a, o, y0, 0, side, 0, u0, v0), this.put(b, o, y0, 0, side, 0, u1, v0), this.put(b, o, y1, 0, side, 0, u1, v1), this.put(a, o, y1, 0, side, 0, u0, v1));
  }

  top(a: number, b: number, o0: number, o1: number, y: number, up: number, u: number, v: number): void {
    const w = this.w;
    if (!w.fits(4, 2)) return;
    w.quad(this.put(a, o0, y, 0, 0, up, u, v), this.put(b, o0, y, 0, 0, up, u, v), this.put(b, o1, y, 0, 0, up, u, v), this.put(a, o1, y, 0, 0, up, u, v));
  }
}

const SALT_LOOK = 0xea01;

const [BLOCKS_V0, BLOCKS_V1] = kawaraBandV('blocks');
/** The coping's plain concrete: one texel in the middle of a pale block. */
const COPING_V = (BLOCKS_V0 + BLOCKS_V1) / 2;

/** The courses of a wall's face from the ground up to `top`, a band of them at a time: their bottom, top and v range. */
function stacks(courses: number): { y0: number; y1: number; v0: number; v1: number; shift: number }[] {
  const out: { y0: number; y1: number; v0: number; v1: number; shift: number }[] = [];
  for (let c = 0, k = 0; c < courses; c += BLOCK_COURSES, k++) {
    const n = Math.min(BLOCK_COURSES, courses - c);
    // The band's lowest courses, whose bond runs on from the band below shifted half a block.
    out.push({ y0: c * HAMLET_WALL.courseM, y1: (c + n) * HAMLET_WALL.courseM, v0: BLOCKS_V0, v1: BLOCKS_V0 + ((BLOCKS_V1 - BLOCKS_V0) * n) / BLOCK_COURSES, shift: k % 2 === 1 ? BLOCK_M / BLOCKS_REPEAT_M / 2 : 0 });
  }
  return out;
}
const STACKS = new Map(HAMLET_WALL.courses.map((n) => [n as number, stacks(n)]));

/** A box standing in a run, without its underside: a coping, a gatepost's shaft or its cap. */
function plainBox(f: RunFrame, a: number, b: number, o0: number, o1: number, y0: number, y1: number): void {
  f.side(a, b, o0, -1, y0, y1, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  f.side(a, b, o1, 1, y0, y1, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  f.end(a, -1, o0, o1, y0, y1, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  f.end(b, 1, o0, o1, y0, y1, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  f.top(a, b, o0, o1, y1, 1, BLOCK_COPING_U, COPING_V);
}

function writeWall(f: RunFrame, e: HamletEdge): void {
  const { bodyM, copingM, copingHeightM, courseM, postRiseM } = HAMLET_WALL;
  const mid = f.width / 2;
  const courses = Math.round((e.height - copingHeightM) / courseM);
  const body = courses * courseM;
  const o0 = mid - bodyM / 2;
  const o1 = mid + bodyM / 2;
  const { s0, s1 } = f;
  // Its ends the chunk draws, but for one inside a gatepost.
  const starts = s0 === 0 && !e.posts[0];
  const ends = s1 === f.length && !e.posts[1];
  for (const { y0, y1, v0, v1, shift } of STACKS.get(courses) ?? []) {
    const u0 = s0 / BLOCKS_REPEAT_M + shift;
    const u1 = s1 / BLOCKS_REPEAT_M + shift;
    f.side(s0, s1, o0, -1, y0, y1, u0, u1, v0, v1);
    f.side(s0, s1, o1, 1, y0, y1, u0, u1, v0, v1);
    const across = bodyM / BLOCKS_REPEAT_M;
    if (starts) f.end(0, -1, o0, o1, y0, y1, shift, shift + across, v0, v1);
    if (ends) f.end(f.length, 1, o0, o1, y0, y1, shift, shift + across, v0, v1);
  }
  const c0 = mid - copingM / 2;
  const c1 = mid + copingM / 2;
  f.side(s0, s1, c0, -1, body, e.height, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  f.side(s0, s1, c1, 1, body, e.height, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  if (starts) f.end(0, -1, c0, c1, body, e.height, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  if (ends) f.end(f.length, 1, c0, c1, body, e.height, BLOCK_COPING_U, BLOCK_COPING_U, COPING_V, COPING_V);
  f.top(s0, s1, c0, c1, e.height, 1, BLOCK_COPING_U, COPING_V);
  // A gatepost at the entrance, as wide as the run's strip.
  const post = e.height + postRiseM;
  if (e.posts[0] && s0 === 0) plainBox(f, 0, f.width, 0, f.width, 0, post);
  if (e.posts[1] && s1 === f.length) plainBox(f, f.length - f.width, f.length, 0, f.width, 0, post);
}

/**
 * A hedge's profile across its strip, from the foot of one side over the top to the foot of the
 * other: how far across (share of the width), how high (share of the height), its normal's part
 * across, and how far up the foliage band it takes its colour (dark at the foot, light on top).
 */
const HEDGE_PROFILE: readonly (readonly [number, number, number, number])[] = [
  [0.05, 0, -1, 0],
  [0, 0.52, -0.96, 0.42],
  [0.14, 0.96, -0.55, 0.88],
  [0.86, 0.96, 0.55, 0.88],
  [1, 0.52, 0.96, 0.42],
  [0.95, 0, 1, 0],
];
/** The same further out (HAMLET_HEDGE_STEP): a face up to each shoulder, and the top. */
const PLAIN_PROFILE: typeof HEDGE_PROFILE = [
  [0.03, 0, -1, 0],
  [0.08, 0.95, -0.8, 0.85],
  [0.92, 0.95, 0.8, 0.85],
  [0.97, 0, 1, 0],
];
/** The most points a section has. */
const PROFILE = HEDGE_PROFILE.length;
/** The wall length the foliage band's width spans on a hedge (m). */
const HEDGE_REPEAT_M = 3.4;

/** A hedge's step along its run at a lateral distance (m; HAMLET_HEDGE_STEP). */
export function hedgeStep(lateral: number): number {
  return Math.min(Math.max(lateral * HAMLET_HEDGE_STEP.perLateral, HAMLET_HEDGE_STEP.minM), HAMLET_HEDGE_STEP.maxM);
}

function writeHedge(w: EdgeWriter, f: RunFrame, e: HamletEdge, seed: number): void {
  const lateral = (e.lateral0 + e.lateral1) / 2;
  const profile = lateral < HAMLET_HEDGE_STEP.plainFromM ? HEDGE_PROFILE : PLAIN_PROFILE;
  const points = profile.length;
  const steps = Math.max(1, Math.round(f.length / hedgeStep(lateral)));
  const step = f.length / steps;
  const salt = SALT_LOOK + e.run * 0x10000;
  const own = hash01(seed, e.lot, salt);
  // A lot's hedges are all of one plant: a dark evergreen or a brighter broadleaf.
  const [v0, v1] = kawaraBandV(hash01(seed, e.lot, SALT_LOOK) < 0.4 ? 'cedar' : 'broadleaf');
  const r = (joint: number, k: number): number => hash01(seed, e.lot, salt + 1 + joint * (PROFILE + 2) + k) * 2 - 1;
  const first = Math.floor(f.s0 / step + 1e-9);
  const last = Math.ceil(f.s1 / step - 1e-9);
  let before = -1;
  for (let j = first; j <= last; j++) {
    if (!w.fits(points, 2 * (points - 1))) return;
    // The chunk's edge cuts a step: its section there lies between the step's two.
    const s = Math.min(Math.max(j * step, f.s0), f.s1);
    const t = s / step;
    const j0 = Math.floor(t + 1e-9);
    const part = Math.max(t - j0, 0);
    const vary = (k: number): number => (part > 0 ? r(j0, k) * (1 - part) + r(j0 + 1, k) * part : r(j0, k));
    // Its two ends are rounded in.
    const end = s <= 0 ? -1 : s >= f.length ? 1 : 0;
    const full = (end === 0 ? 1 : 0.86) * (1 + 0.07 * vary(PROFILE));
    const tall = e.height * (end === 0 ? 1 : 0.95) * (1 + 0.045 * vary(PROFILE + 1));
    const here = w.vertices;
    for (let k = 0; k < points; k++) {
      const [o, y, no, light] = profile[k] as (typeof HEDGE_PROFILE)[number];
      // Its leaves turn the light a little every way, so its masses break up through the ramp.
      const lean = vary(k);
      let ns = lean * 0.5 + end * 1.1;
      let nx = no;
      let ny = Math.sqrt(Math.max(1 - no * no, 0)) + 0.12 + 0.22 * lean;
      const len = Math.hypot(ns, nx, ny) || 1;
      ns /= len;
      nx /= len;
      ny /= len;
      f.put(s, f.width * (0.5 + (o - 0.5) * Math.min(full, 1)), y * tall, ns, nx, ny, own + s / HEDGE_REPEAT_M, v0 + (v1 - v0) * light);
    }
    if (before >= 0) for (let k = 0; k + 1 < points; k++) w.quad(before + k, here + k, here + k + 1, before + k + 1);
    // An end's face: a fan over its section.
    if (end !== 0) {
      if (!w.fits(points, points - 2)) return;
      const cap = w.vertices;
      for (let k = 0; k < points; k++) {
        const [o, y, , light] = profile[k] as (typeof HEDGE_PROFILE)[number];
        f.put(s, f.width * (0.5 + (o - 0.5) * Math.min(full, 1)), y * tall, end * 0.98, 0, 0.199, own + o * (f.width / HEDGE_REPEAT_M), v0 + (v1 - v0) * light);
      }
      for (let k = 1; k + 1 < points; k++) w.triangle(cap, cap + k, cap + k + 1);
    }
    before = here;
  }
}

/** The gate: two vermilion pillars on dark feet, a tie beam, and a top beam under a dark cap rising to its ends. */
function gateGeometry(): BufferGeometry {
  const { span, width, depth, height } = SHRINE_GATE;
  const b = new ShapeBuilder();
  const thick = 0.26;
  const cap = height - 0.16;
  const rise = 0.17;
  for (const s of [-1, 1]) {
    block(b, (s * span) / 2, 0, thick + 0.1, thick + 0.1, 0, 0.3, 'footing');
    block(b, (s * span) / 2, 0, thick, thick, 0.3, cap - rise - 0.24, 'vermilion');
  }
  block(b, 0, 0, span + 0.85, 0.16, height - 1.12, height - 0.92, 'vermilion');
  block(b, 0, 0, 0.2, 0.14, height - 0.92, cap - rise - 0.24, 'vermilion');
  const flat = span / 2;
  const tip = width / 2;
  const low = cap - rise;
  for (const [x0, x1, r0, r1, out] of [[-flat, flat, 0, 0, 0], [flat, tip, 0, rise, 1], [-tip, -flat, rise, 0, -1]] as const) {
    // The vermilion beam, a little shorter, under the cap.
    bar(b, x0 + (out < 0 ? 0.12 : 0), x1 - (out > 0 ? 0.12 : 0), [low - 0.24 + r0, low + r0], [low - 0.24 + r1, low + r1], 0.3, 'vermilion');
    bar(b, x0, x1, [low + r0, low + 0.15 + r0], [low + r1, low + 0.15 + r1], depth, 'ridge');
  }
  return b.geometry();
}

/**
 * The hall: a small wooden hall on a stone base, its front (+z) a pair of dark lattice doors with
 * pale paper between them, a step and an offertory box, under a steep tiled gable whose
 * eaves reach over the step.
 */
function hallGeometry(): BufferGeometry {
  const { width, depth, overhang, height } = SHRINE_HALL;
  const b = new ShapeBuilder();
  const floor = 0.55;
  const wall = 2.5;
  const hx = width / 2;
  const hz = depth / 2;
  block(b, 0, 0, width + 0.5, depth + 0.5, 0, 0.3, 'blocks');
  walls(b, width, depth, 0.3, floor, 'soffit');
  walls(b, width, depth, floor, wall, 'bark');
  // The veranda's edge and its step.
  block(b, 0, hz + 0.3, width + 0.3, 0.6, floor - 0.12, floor, 'soffit');
  block(b, 0, hz + 0.85, 1.5, 0.5, 0, 0.27, 'blocks');
  // Corner posts and the lintel, darker than the boards.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) block(b, sx * hx, sz * hz, 0.18, 0.18, 0.3, wall, 'soffit');
  bar(b, -hx, hx, [wall - 0.35, wall - 0.1], [wall - 0.35, wall - 0.1], 0.1, 'soffit', hz + 0.02);
  // The doors: pale paper behind dark bars.
  b.swatch([[-1, floor + 0.1, hz + 0.02], [1, floor + 0.1, hz + 0.02], [1, 2.05, hz + 0.02], [-1, 2.05, hz + 0.02]], 'plaster', [0, 0, 1]);
  for (const x of [-1, -0.5, 0, 0.5, 1]) block(b, x, hz + 0.04, 0.09, 0.05, floor, 2.1, 'soffit');
  for (const y of [floor, 1.3, 2.05]) bar(b, -1.05, 1.05, [y, y + 0.1], [y, y + 0.1], 0.05, 'soffit', hz + 0.04);
  block(b, 0, hz + 0.42, 0.95, 0.35, floor, floor + 0.42, 'bark');
  // The roof: a steep gable along the front, reaching out over the step on two posts.
  const ridge = height - 0.3;
  const eave = hz + overhang;
  const ex = hx + overhang;
  const pitch = (ridge - wall) / hz;
  const drop = wall - overhang * pitch * 0.45;
  gables(b, width, depth, wall, ridge, 'bark');
  for (const sz of [1, -1]) {
    roofSlab(b, [[-ex, wall, hz * sz], [ex, wall, hz * sz], [ex, ridge, 0], [-ex, ridge, 0]], [1, 3]);
    // The eaves flatten out past the walls.
    roofSlab(b, [[-ex, drop, eave * sz], [ex, drop, eave * sz], [ex, wall, hz * sz], [-ex, wall, hz * sz]], [0, 1, 3]);
  }
  beam(b, [-ex - 0.1, ridge, 0], [ex + 0.1, ridge, 0], 0.36, 0.3);
  // Short crosswise logs along the ridge.
  for (const x of [-1.5, -0.5, 0.5, 1.5]) block(b, x, 0, 0.16, 0.62, ridge + 0.18, ridge + 0.3, 'soffit');
  return b.geometry();
}

/** What is copied into a slot's mesh: the shrine's parts, the props, and the coasts' and the rivers' features. */
export type PlacedKind = ShrinePartKind | PropKind | CoastPartKind | RiverPartKind;
export type PlacedShapes = Readonly<Record<PlacedKind, BufferGeometry>>;

/** Every shape copied into the slots' meshes, each with its base's middle at the origin and its front along +z. */
export function placedShapes(): PlacedShapes {
  return Object.fromEntries([...SHRINE_PART_KINDS.map((k) => [k, shrineGeometry(k)]), ...PROP_KINDS.map((k) => [k, propGeometry(k)]), ...COAST_PART_KINDS.map((k) => [k, coastPartGeometry(k)]), ...RIVER_PART_KINDS.map((k) => [k, riverPartGeometry(k)])]) as Record<PlacedKind, BufferGeometry>;
}

/** One of the shrine's shapes. */
export function shrineGeometry(kind: ShrinePartKind): BufferGeometry {
  return kind === 'gate' ? gateGeometry() : hallGeometry();
}

/** Copy a shape in, turned and sized as the part is and stood where it stands. */
function writePart(w: EdgeWriter, shape: BufferGeometry, part: { readonly x: number; readonly lateral: number; readonly rotation: number }, y = 0, scale = 1): void {
  const position = shape.getAttribute('position') as BufferAttribute;
  const normal = shape.getAttribute('normal') as BufferAttribute;
  const uv = shape.getAttribute('uv') as BufferAttribute;
  const index = shape.index as BufferAttribute;
  if (!w.fits(position.count, index.count / 3)) return;
  const cos = Math.cos(part.rotation);
  const sin = Math.sin(part.rotation);
  const first = w.vertices;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) * scale;
    const z = position.getZ(i) * scale;
    const nx = normal.getX(i);
    const nz = normal.getZ(i);
    w.vertex(part.x + x * cos + z * sin, y + position.getY(i) * scale, -part.lateral - x * sin + z * cos, nx * cos + nz * sin, normal.getY(i), -nx * sin + nz * cos, uv.getX(i), uv.getY(i));
  }
  for (let t = 0; t < index.count; t += 3) w.add(first + index.getX(t), first + index.getX(t + 1), first + index.getX(t + 2));
}

/** Write a chunk's shrine parts, props, coast and river features, walls and hedges, from the writer's start. */
export function writeHamletEdges(w: EdgeWriter, chunk: ChunkDescription, shapes: PlacedShapes): void {
  w.vertices = 0;
  w.triangles = 0;
  for (const s of chunk.middle.shrines) writePart(w, shapes[s.kind], s);
  for (const p of chunk.middle.props) writePart(w, shapes[p.kind], p);
  for (const p of [...chunk.middle.coastParts, ...chunk.middle.riverParts]) writePart(w, shapes[p.kind], p, p.y, p.scale);
  const frame = new RunFrame(w);
  for (const e of chunk.middle.hamletEdges) {
    if (!frame.set(e, chunk)) continue;
    if (e.kind === 'wall') writeWall(frame, e);
    else writeHedge(w, frame, e, chunk.seed);
  }
}

/** A slot's empty geometry, of the pools' size, and the writer that fills it. */
export function createEdgeGeometry(): { geometry: BufferGeometry; writer: EdgeWriter } {
  const geometry = new BufferGeometry();
  const attribute = (name: string, size: number): Float32Array => {
    const a = new BufferAttribute(new Float32Array(MAX_EDGE_VERTICES * size), size);
    a.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a.array as Float32Array;
  };
  const index = new BufferAttribute(new Uint16Array(MAX_EDGE_TRIANGLES * 3), 1);
  index.setUsage(DynamicDrawUsage);
  geometry.setIndex(index);
  return { geometry, writer: new EdgeWriter(attribute('position', 3), attribute('normal', 3), attribute('uv', 2), index.array as Uint16Array) };
}

const box = new Box3();
const point = new Vector3();

/** Bound a geometry by what the writer wrote, not by its whole pool. */
function boundWritten(geometry: BufferGeometry, w: EdgeWriter): void {
  box.makeEmpty();
  for (let i = 0; i < w.vertices; i++) box.expandByPoint(point.fromArray(w.position, i * 3));
  box.getBoundingSphere((geometry.boundingSphere ??= new Sphere()));
}

/** The hamlet's boundaries' layer kind: walls, hedges, the shrine's gate and hall, and the props, one mesh a slot, in the middle band. */
export const hamletEdgeLayer: LayerKind<ChunkDescription> = {
  name: 'hamlet-edges',
  setup({ look, textures }) {
    const shapes = placedShapes();
    const material = createSurfaceMaterial(look, 'foliage', { map: textures.kawara, ink: 'solid' });
    return {
      create(): FeatureLayer<ChunkDescription> {
        const object = new Group();
        object.name = 'hamlet-edges';
        const { geometry, writer } = createEdgeGeometry();
        // One instance, so it draws, and casts its shadow, with the houses' programs.
        const mesh = new InstancedMesh(geometry, material, 1);
        mesh.name = 'hamlet-boundaries';
        mesh.visible = false;
        // Never drawn, but in every frame's scene, so its buffers are there from the first (render/villages.ts):
        // a farmstead's hedge may stand out in the fields, first drawn long after the ride began.
        const keeper = new Points(geometry, []);
        keeper.frustumCulled = false;
        object.add(mesh, keeper);
        /** How many vertices the last chunk wrote. */
        let filled = 0;
        return {
          object,
          build(chunk) {
            writeHamletEdges(writer, chunk, shapes);
            mesh.visible = writer.triangles > 0;
            geometry.setDrawRange(0, writer.triangles * 3);
            // Nothing of the last chunk is left past what this one wrote.
            if (filled > writer.vertices) writer.position.fill(0, writer.vertices * 3, filled * 3);
            filled = writer.vertices;
            if (writer.triangles === 0) return;
            // Only what the chunk uses is uploaded, and only that is inside its bounds.
            for (const a of [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getAttribute('uv'), geometry.index] as BufferAttribute[]) {
              a.clearUpdateRanges();
              a.addUpdateRange(0, a === geometry.index ? writer.triangles * 3 : writer.vertices * a.itemSize);
              a.needsUpdate = true;
            }
            boundWritten(geometry, writer);
            mesh.computeBoundingSphere();
          },
          dispose() {
            geometry.dispose();
            mesh.dispose();
          },
        };
      },
      dispose() {
        for (const shape of Object.values(shapes)) shape.dispose();
        material.dispose();
      },
    };
  },
};
