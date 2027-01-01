import { Vector4 } from 'three';
import { CRATES, GREENHOUSE, HOUSE_AERIAL_M, HOUSE_DETAIL, HOUSE_PORCH, HOUSE_SHAPES, FIELD_THINGS, KEI_TRUCK } from '../config';
import { WINDOW_GLOW } from '../materials';
import { hash01 } from '../sim/random';
import type { FarmThing, Greenhouse } from '../world/farmland';
import type { FieldThing } from '../world/fieldThings';
import { doorX, type RoofFinish, type WallFinish } from '../world/houseLooks';
import type { House } from '../world/villages';
import type { YardThing } from '../world/yards';
import {
  FILM_M,
  houseBand,
  houseCell,
  housePaint,
  KAWARA_EAVE_M,
  KAWARA_SLOPE_M,
  RAFTERS_REPEAT_M,
  ROOF_BANDS,
  WALL_BANDS,
  WALL_REPEAT_M,
  WALL_STOREY_M,
  type HouseCell,
  type HousePaint,
  type UvRect,
} from './houseAtlas';
import { SNOW_MARK } from './snow';
import { EARLY, lampOnAt, lampU, tenderV, washingV } from './surface';
import { YARD_SHAPES } from './yardThings';

/*
 * A house's mesh (#68), written from its description (world/villages.ts, world/houseLooks.ts) into
 * a chunk's one geometry: each form's walls and roofs, then the windows, the entrance, and what
 * is fixed to it and stands about it. Every surface samples the kawara atlas (render/houseAtlas.ts).
 *
 * Its triangles go in four parts, drawn as one run from the front (render/villages.ts): the solid
 * body, which casts the shadows and carries Low's hull; the faces on it, windows and eave ends,
 * which every preset draws; the relief from Medium up; and the thin fittings, which take no ink.
 *
 * A house is built for one eye, the train's: what faces away from the line, a back wall's windows
 * or a far slope's gutter, is left out, but for the solid body, whose shadow and hull need it whole.
 * And how much is built follows its distance from the track (HOUSE_DETAIL).
 *
 * Coordinates are the house's own at scale 1: x along its front, y up, z out of the front.
 */

export const HOUSE_PARTS = ['solid', 'face', 'relief', 'fitting'] as const;
export const SOLID = 0;
export const FACE = 1;
const RELIEF = 2;
export const FITTING = 3;
type Part = typeof SOLID | typeof FACE | typeof RELIEF | typeof FITTING;

type P3 = readonly [number, number, number];
type P2 = readonly [number, number];

const NEAR = 0;
const MID = 1;
const FAR = 2;

/** An upright box a house's walls make: its corners (m). */
interface Body {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}
const body = (width: number, depth: number, x = 0, z = 0): Body => ({ x0: x - width / 2, x1: x + width / 2, z0: z - depth / 2, z1: z + depth / 2 });

/** A body's sides: its front (+z), its end at +x, its back and its end at −x. */
type Side = 0 | 1 | 2 | 3;
const SIDES = [0, 1, 2, 3] as const;
const SIDE_NORMALS: readonly P3[] = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]];
/** The point `out` m off a side, `a` m along it from its middle (along +x, or for the ends +z). */
function onSide(b: Body, side: Side, a: number, y: number, out = 0): P3 {
  const cx = (b.x0 + b.x1) / 2;
  const cz = (b.z0 + b.z1) / 2;
  if (side === 0) return [cx + a, y, b.z1 + out];
  if (side === 2) return [cx + a, y, b.z0 - out];
  return side === 1 ? [b.x1 + out, y, cz + a] : [b.x0 - out, y, cz + a];
}
const sideLength = (b: Body, side: Side): number => (side % 2 === 0 ? b.x1 - b.x0 : b.z1 - b.z0);

/**
 * How far off its wall what lies flat on it stands (m): the boards of its foot, and over them a window's or a door's pane, which
 * a far house has more apart, clear of each other in the depth buffer as far out as one is seen (render/depthSteps.ts, #244).
 */
const FOOT_OUT_M = 0.04;
const PANE_OUT_M = 0.075;
const FAR_OUT = 2;
/** An eave's thickness (m), and the texels' rows of its tile ends. */
const EAVE_M = 0.2;
/** What a face's corners say of the snow (snow.ts): nothing; a roof's slope; and the upright edge of one, its two upper corners first; and a cap, whose sides lie under it from top to foot. */
const UNMARKED = [1, 1, 1, 1] as const;
const ROOF = [SNOW_MARK.roof, SNOW_MARK.roof, SNOW_MARK.roof, SNOW_MARK.roof] as const;
const COVERED = [SNOW_MARK.top, SNOW_MARK.top, SNOW_MARK.top, SNOW_MARK.top] as const;
const EDGE = [SNOW_MARK.top, SNOW_MARK.top, SNOW_MARK.foot, SNOW_MARK.foot] as const;

/** The cells' sizes on a wall (m): width, height. */
const CELL_M: Readonly<Record<HouseCell, P2>> = {
  sash4: [2.5, 2.02], sash4Lit: [2.5, 2.02], door: [1.8, 2.04], fan: [0.86, 0.64], meter: [0.34, 0.5],
  sash2: [1.7, 1.2], sash2Curtain: [1.7, 1.2], sash2Lit: [1.7, 1.2], small: [1, 0.72], smallLit: [1, 0.72], amado: [2.5, 2.02], vent: [1.2, 0.6], film: [FILM_M, 4], filmWorn: [FILM_M, 4],
};
const CELL_UV = Object.fromEntries(Object.keys(CELL_M).map((k) => [k, houseCell(k as HouseCell)])) as Record<HouseCell, UvRect>;
const RAFTERS = houseBand('rafters');
const EAVES = houseBand('eaves');
const CAPS: Readonly<Record<RoofFinish, HousePaint>> = { ibushi: 'capIbushi', silver: 'capSilver', brown: 'capBrown', tinRed: 'capTinRed', tinBlue: 'capTinBlue' };

const SALT = 0xb201;

/** The windows that light up (#139), dark and lit: a lamp's kinds in the atlas from 1 (surface.ts, SurfaceOptions.lamps; 0 is none). */
const WINDOW_LAMPS = [['sash4', 'sash4Lit'], ['sash2', 'sash2Lit'], ['sash2Curtain', 'sash2Lit'], ['small', 'smallLit']] as const satisfies readonly (readonly [HouseCell, HouseCell])[];
/** Per kind: how far its lit picture lies from its dark one, the share of it all that shines, and how strongly. */
export const HOUSE_LAMPS: readonly Vector4[] = [
  new Vector4(),
  ...WINDOW_LAMPS.map(([dark, lit]) => new Vector4(CELL_UV[lit].u0 - CELL_UV[dark].u0, CELL_UV[lit].v0 - CELL_UV[dark].v0, 0, WINDOW_GLOW)),
  // Glass that never lights: no light at all, so that it always has the hour's sky in it.
  new Vector4(0, 0, 0, 0),
  // Greenhouse film, the day coming through it: without a lamp behind it, and with one, faint.
  new Vector4(0, 0, 0, -WINDOW_GLOW),
  new Vector4(0, 0, WINDOW_GLOW / 6, -WINDOW_GLOW),
];
const DARK_PANE = WINDOW_LAMPS.length + 1;
const FILM = DARK_PANE + 1;
/** The cells with a daylight sky painted in them. */
const PANES: ReadonlySet<HouseCell> = new Set(['sash4', 'sash2', 'sash2Curtain', 'small', 'door']);

/** The share of a house's windows that are lit by night: most have a few, some are dark. */
function litShare(seed: number): number {
  const r = hash01(seed, 600, SALT);
  return r < 0.1 ? 0 : 0.35 + 0.4 * r;
}
/** When window `k` of a house lights up as the evening goes on (0–1), or null if it never does. */
function windowMoment(seed: number, k: number): number | null {
  if (hash01(seed, 640 + k, SALT) >= litShare(seed)) return null;
  // Each house in its own time, and its rooms about then.
  return Math.min(0.12 + 0.62 * hash01(seed, 601, SALT) + 0.25 * hash01(seed, 700 + k, SALT), 0.99);
}
/** When a window lit by the golden hour comes on (HOUSE_LIT): before the evening's first. */
const earlyMoment = (seed: number, k: number): number => EARLY * (1 - hash01(seed, 720 + k, SALT));
/** When the first light falls out of a house's front, or null for a dark one. */
export function frontMoment(look: House['look']): number | null {
  const first = [0, 1].map((k) => windowMoment(look.detail, k)).filter((m) => m !== null);
  return first.length > 0 ? Math.min(...first) : null;
}

/** A window that lights up, as the train sees it: its middle (z = −lateral), its half width along the line and half height (m), and the `lampsOn` it comes on at. */
export interface LitWindow {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  readonly h: number;
  readonly on: number;
}
/** How far a window has to be turned to the line for its light to be seen in the water before it. */
const LIT_FACING = 0.4;

/** Writes houses into a fixed-size geometry, dropping whole faces past its room. */
export class HouseWriter {
  vertices = 0;
  /** Triangles written per part (HOUSE_PARTS). */
  readonly triangles = [0, 0, 0, 0];
  /** Told of every window that lights up and looks out at the line (render/waterLamps.ts); a house written for that is nothing but those. */
  lit: ((window: LitWindow) => void) | null = null;
  private readonly parts: readonly Uint16Array[];
  // The house being written.
  private x = 0;
  private z = 0;
  private cos = 1;
  private sin = 0;
  private scale = 1;
  private mirror = 1;
  private level = NEAR;
  private seed = 0;
  // Where the shape being written stands in the house: its middle, and whether its x runs along the house's z.
  private ox = 0;
  private oz = 0;
  private swap = false;

  constructor(
    readonly position: Float32Array,
    readonly normal: Float32Array,
    readonly uv: Float32Array,
    readonly index: Uint16Array,
  ) {
    this.parts = HOUSE_PARTS.map(() => new Uint16Array(index.length));
  }

  reset(): void {
    this.vertices = 0;
    this.triangles.fill(0);
  }

  /** Lay the parts' triangles out in order in the index, and return how many there are. */
  finish(): number {
    let at = 0;
    this.triangles.forEach((n, k) => {
      this.index.set(this.parts[k]!.subarray(0, n * 3), at * 3);
      at += n;
    });
    return at;
  }

  /** Write one house. */
  house(h: House): void {
    this.x = h.x;
    this.z = -h.lateral;
    this.cos = Math.cos(h.rotation);
    this.sin = Math.sin(h.rotation);
    this.scale = h.scale;
    this.mirror = h.look.flip ? -1 : 1;
    this.level = h.lateral < HOUSE_DETAIL.nearM ? NEAR : h.lateral < HOUSE_DETAIL.midM ? MID : FAR;
    this.seed = h.look.detail;
    this.at(0, 0);
    FORMS[h.look.form](this, h);
    this.at(0, 0);
    if (h.look.porch && this.level < FAR) porch(this, h);
    if (h.laundry && this.level < FAR) washing(this, h);
  }

  /** Write one greenhouse (world/farmland.ts): film over its hoops, along the line. */
  greenhouse(g: Greenhouse): void {
    this.x = g.x;
    this.z = -g.lateral;
    this.cos = 1;
    this.sin = 0;
    this.scale = 1;
    this.mirror = 1;
    this.level = g.lateral < HOUSE_DETAIL.midM ? MID : FAR;
    this.at(0, 0);
    tunnel(this, g);
  }

  /** Write what stands about on a farm's land. */
  thing(t: FarmThing): void {
    this.x = t.x;
    this.z = -t.lateral;
    this.cos = 1;
    this.sin = 0;
    this.scale = 1;
    this.mirror = t.flip ? -1 : 1;
    this.level = FAR;
    this.at(0, 0);
    (t.kind === 'truck' ? truck : crates)(this);
  }

  /** Write what stands about in a hamlet's yard (render/yardThings.ts), turned as it stands. */
  yardThing(t: YardThing): void {
    this.x = t.x;
    this.z = -t.lateral;
    this.cos = Math.cos(t.rotation);
    this.sin = Math.sin(t.rotation);
    this.scale = 1;
    this.mirror = 1;
    this.level = FAR;
    this.at(0, 0);
    YARD_SHAPES[t.kind](this, t);
  }

  /** Write what stands in the fields (world/fieldThings.ts). */
  fieldThing(t: FieldThing): void {
    this.x = t.x;
    this.z = -t.lateral;
    this.cos = t.turned ? 0 : 1;
    this.sin = t.turned ? 1 : 0;
    this.scale = 1;
    this.mirror = t.flip ? -1 : 1;
    this.level = FAR;
    this.at(0, 0);
    if (t.kind === 'truck') truck(this);
    else if (t.kind === 'gate') waterGate(this);
    else scarecrow(this, t.look);
  }

  /** The house's own draw number `k`, 0–1. */
  roll(k: number): number {
    return hash01(this.seed, k, SALT);
  }

  get near(): boolean {
    return this.level === NEAR;
  }
  get far(): boolean {
    return this.level === FAR;
  }

  /** How far off its wall a layer `m` off it stands at this house's distance. */
  private out(m: number): number {
    return this.far ? m * FAR_OUT : m;
  }

  /** Stand what is written next at (x, z) in the house, its x along the house's z if `swap`. */
  at(x: number, z: number, swap = false): void {
    this.ox = x;
    this.oz = z;
    this.swap = swap;
  }

  /** Whether the train can ever see a face with this normal (its part along the ground). */
  seen(n: P3): boolean {
    const nx = (this.swap ? n[2] : n[0]) * this.mirror;
    const nz = this.swap ? n[0] : n[2];
    return n[1] > 0.95 || -nx * this.sin + nz * this.cos > -0.2;
  }

  /** A flat face of 3 or 4 corners in order round it, turned to `facing`. A solid one is always written, any other only if it can be seen. `marks`: what each corner says of the snow (snow.ts, SNOW_MARK), 1 for nothing. */
  face(part: Part, points: readonly P3[], uv: readonly P2[], facing: P3, marks: readonly number[] = UNMARKED): void {
    if (part !== SOLID && !this.seen(facing)) return;
    const count = points.length;
    const tris = count - 2;
    const list = this.parts[part]!;
    const total = this.triangles[0]! + this.triangles[1]! + this.triangles[2]! + this.triangles[3]!;
    if ((this.vertices + count) * 3 > this.position.length || (total + tris) * 3 > list.length) return;
    const p = this.position;
    const first = this.vertices;
    for (let i = 0; i < count; i++) {
      const c = points[i]!;
      const lx = (this.swap ? c[2] : c[0]) + this.ox;
      const lz = (this.swap ? c[0] : c[2]) + this.oz;
      const hx = lx * this.mirror * this.scale;
      const hz = lz * this.scale;
      const v = (first + i) * 3;
      p[v] = this.x + hx * this.cos + hz * this.sin;
      p[v + 1] = c[1] * this.scale;
      p[v + 2] = this.z - hx * this.sin + hz * this.cos;
      this.uv[(first + i) * 2] = uv[i]![0];
      this.uv[(first + i) * 2 + 1] = uv[i]![1];
    }
    const a = first * 3;
    const ux = p[a + 3]! - p[a]!;
    const uy = p[a + 4]! - p[a + 1]!;
    const uz = p[a + 5]! - p[a + 2]!;
    const wx = p[a + 6]! - p[a]!;
    const wy = p[a + 7]! - p[a + 1]!;
    const wz = p[a + 8]! - p[a + 2]!;
    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    const fx = (this.swap ? facing[2] : facing[0]) * this.mirror;
    const fz = this.swap ? facing[0] : facing[2];
    const flip = nx * (fx * this.cos + fz * this.sin) + ny * facing[1] + nz * (-fx * this.sin + fz * this.cos) < 0;
    const len = (flip ? -1 : 1) * (Math.hypot(nx, ny, nz) || 1);
    nx /= len;
    ny /= len;
    nz /= len;
    for (let i = 0; i < count; i++) {
      const v = (first + i) * 3;
      const mark = marks[i]!;
      this.normal[v] = nx * mark;
      this.normal[v + 1] = ny * mark;
      this.normal[v + 2] = nz * mark;
    }
    for (let t = 0; t < tris; t++) {
      const i = this.triangles[part]!++ * 3;
      list[i] = first;
      list[i + 1] = first + t + (flip ? 2 : 1);
      list[i + 2] = first + t + (flip ? 1 : 2);
    }
    this.vertices += count;
  }

  /** A face of one flat colour. */
  plain(part: Part, points: readonly P3[], paint: HousePaint, facing: P3, marks: readonly number[] = UNMARKED): void {
    const uv = housePaint(paint);
    this.face(part, points, [uv, uv, uv, uv], facing, marks);
  }

  /** A leaf or a flower of a plant in a pot, which is taken in for the winter. */
  tender(part: Part, points: readonly P3[], paint: HousePaint, facing: P3): void {
    const [u, v] = housePaint(paint);
    const uv: P2 = [u, tenderV(v)];
    this.face(part, points, [uv, uv, uv, uv], facing);
  }

  /**
   * A sheet of washing hung on a pole, upper edge first, seen from both sides: taken in as it rains or grows dark (surface.ts,
   * washingV), this house's at its own moment, 0–1, and the `k`th of it a little after the one before.
   */
  sheet(part: Part, points: readonly [P3, P3, P3, P3], paint: HousePaint, moment: number, k: number): void {
    const [u, v] = housePaint(paint);
    const at = Math.min(0.78 * moment + 0.04 * k, 0.99);
    const uv = points.map((p): P2 => [u, washingV(v, at, (points[0][1] - p[1]) * this.scale)]);
    for (const s of [1, -1]) this.face(part, points, uv, [0, 0, s]);
  }

  /** An upright box of one colour, its front a cell of the atlas if given; without its underside unless `under`. */
  box(part: Part, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, paint: HousePaint, under = false): void {
    if (this.lit) return;
    const b: Body = { x0, x1, z0, z1 };
    for (const side of SIDES) {
      const half = sideLength(b, side) / 2;
      this.plain(part, [onSide(b, side, -half, y0), onSide(b, side, half, y0), onSide(b, side, half, y1), onSide(b, side, -half, y1)], paint, SIDE_NORMALS[side]!);
    }
    this.plain(part, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], paint, [0, 1, 0]);
    if (under) this.plain(part, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], paint, [0, -1, 0]);
  }

  /** A thin bar from `a` to `b`: its top and its two sides. */
  bar(part: Part, a: P3, b: P3, thick: number, paint: HousePaint): void {
    if (this.lit) return;
    const h = thick / 2;
    // Across it on the ground; an upright one is squared to the house.
    const run = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (run < 1e-3) {
      this.box(part, a[0] - h, a[0] + h, a[1], b[1], a[2] - h, a[2] + h, paint);
      return;
    }
    const sx = (-(b[2] - a[2]) / run) * h;
    const sz = ((b[0] - a[0]) / run) * h;
    const c = (p: P3, s: number, y: number): P3 => [p[0] + sx * s, p[1] + y * h, p[2] + sz * s];
    this.plain(part, [c(a, -1, 1), c(b, -1, 1), c(b, 1, 1), c(a, 1, 1)], paint, [0, 1, 0]);
    for (const s of [-1, 1]) this.plain(part, [c(a, s, -1), c(b, s, -1), c(b, s, 1), c(a, s, 1)], paint, [sx * s, 0, sz * s]);
  }

  /** A cell of the atlas on a body's side, `a` m along it from its middle, its foot at `y`. */
  cell(part: Part, b: Body, side: Side, cell: HouseCell, a: number, y: number, out = this.out(PANE_OUT_M), size: P2 = CELL_M[cell], lamp: number | null = null): void {
    const { v0, v1 } = CELL_UV[cell];
    let { u0, u1 } = CELL_UV[cell];
    if (PANES.has(cell)) {
      const kind = lamp === null ? DARK_PANE : WINDOW_LAMPS.findIndex(([dark]) => dark === cell) + 1;
      u0 = lampU(u0, kind, lamp ?? 0);
      u1 = lampU(u1, kind, lamp ?? 0);
    }
    const half = size[0] / 2;
    const top = y + size[1];
    if (this.lit && lamp !== null && PANES.has(cell)) {
      const [nx, , nz] = SIDE_NORMALS[side]!;
      const facing = -(this.swap ? nz : nx) * this.mirror * this.sin + (this.swap ? nx : nz) * this.cos;
      const [cx, cy, cz] = onSide(b, side, a, y + size[1] / 2, out);
      const hx = ((this.swap ? cz : cx) + this.ox) * this.mirror * this.scale;
      const hz = ((this.swap ? cx : cz) + this.oz) * this.scale;
      if (facing > LIT_FACING) this.lit({ x: this.x + hx * this.cos + hz * this.sin, y: cy * this.scale, z: this.z - hx * this.sin + hz * this.cos, w: half * this.scale * facing, h: (size[1] / 2) * this.scale, on: lampOnAt(u0)! });
    }
    this.face(part, [onSide(b, side, a - half, y, out), onSide(b, side, a + half, y, out), onSide(b, side, a + half, top, out), onSide(b, side, a - half, top, out)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], SIDE_NORMALS[side]!);
  }

  /** Part of a side in a wall finish, from `y0` to `y1` of the storey that starts at `base`, `tall` high. */
  wall(part: Part, b: Body, side: Side, finish: WallFinish, y0: number, y1: number, base: number, tall: number, out = 0, a0 = -sideLength(b, side) / 2, a1 = sideLength(b, side) / 2): void {
    if (this.lit) return;
    const { v0, v1 } = houseBand(WALL_BANDS[finish]);
    const v = (y: number): number => v0 + (v1 - v0) * Math.min(Math.max((y - base) / tall, 0), 1);
    // Each storey its own stretch of the band, so no patch or crack stands over itself.
    const shift = this.roll(80 + side + 4 * Math.round(base));
    const u = (a: number): number => shift + a / WALL_REPEAT_M;
    this.face(part, [onSide(b, side, a0, y0, out), onSide(b, side, a1, y0, out), onSide(b, side, a1, y1, out), onSide(b, side, a0, y1, out)], [[u(a0), v(y0)], [u(a1), v(y0)], [u(a1), v(y1)], [u(a0), v(y1)]], SIDE_NORMALS[side]!);
  }

  /** The four walls of one storey, their foot clad apart (`foot`) up to `FOOT_M`, over a concrete footing where they meet the ground. */
  storey(b: Body, y0: number, y1: number, finish: WallFinish, foot: WallFinish | null = null, footTop = FOOT_M): void {
    if (this.lit) return;
    const tall = Math.max(y1 - y0, WALL_STOREY_M);
    // The band's foot is grimed as a wall is by the ground: an upper floor starts over it.
    const over = y0 > 0 ? 0.35 * tall : 0;
    for (const side of SIDES) {
      this.wall(SOLID, b, side, finish, y0, y1, y0 - over, tall + over);
      // Cladding lies over the wall, and stands off it as boards do.
      if (foot) this.wall(FACE, b, side, foot, y0, y0 + footTop, y0, tall, this.out(FOOT_OUT_M));
      if (y0 === 0 && this.near) {
        const half = sideLength(b, side) / 2;
        this.plain(FACE, [onSide(b, side, -half, 0, 0.06), onSide(b, side, half, 0, 0.06), onSide(b, side, half, 0.32, 0.06), onSide(b, side, -half, 0.32, 0.06)], 'footing', SIDE_NORMALS[side]!);
      }
    }
  }

  /**
   * A roof slope over `points`, the eave's two ends first, its courses along the eave: its top, and
   * unless it is `bare`, the eave's edge of tile ends and its underside of rafters back to the wall,
   * `eaves` m in from the edge, or up to `wall` there, where that ends lower.
   */
  slope(points: readonly P3[], finish: RoofFinish, out: P3, eaves: number, bare = false, wall = Infinity): void {
    if (this.lit) return;
    const [o, q] = points as [P3, P3];
    const run = Math.hypot(q[0] - o[0], q[2] - o[2]);
    const ex = (q[0] - o[0]) / run;
    const ez = (q[2] - o[2]) / run;
    const { v0, v1 } = houseBand(ROOF_BANDS[finish]);
    const kawara = finish === 'ibushi' || finish === 'silver' || finish === 'brown';
    // How far up the slope a point is, from the eave: the eave is level, so its rise and its run in are enough.
    const up = (p: P3): number => Math.hypot(p[1] - o[1], (p[0] - o[0]) * out[0] + (p[2] - o[2]) * out[2]);
    const long = kawara ? KAWARA_SLOPE_M : Math.max(...points.map(up));
    this.face(
      SOLID,
      points,
      points.map((p) => [((p[0] - o[0]) * ex + (p[2] - o[2]) * ez) / (kawara ? KAWARA_EAVE_M : WALL_REPEAT_M), v0 + (v1 - v0) * Math.min(up(p) / long, 1)] as const),
      [out[0] * 0.5, 1, out[2] * 0.5],
      ROOF,
    );
    if (bare) return;
    const top = points[points.length - 1]!;
    const pitch = (top[1] - o[1]) / Math.max(Math.abs((top[0] - o[0]) * out[0] + (top[2] - o[2]) * out[2]), 1e-3);
    const down = (p: P3, y: number, back: number): P3 => [p[0] - out[0] * back, p[1] + y, p[2] - out[2] * back];
    const thick = kawara ? EAVE_M : EAVE_M * 0.6;
    if (finish === 'ibushi') {
      const u = run / KAWARA_EAVE_M;
      this.face(FACE, [o, q, down(q, -thick, 0), down(o, -thick, 0)], [[0, EAVES.v1], [u, EAVES.v1], [u, EAVES.v0], [0, EAVES.v0]], out, EDGE);
    } else this.plain(FACE, [o, q, down(q, -thick, 0), down(o, -thick, 0)], CAPS[finish], out, EDGE);
    // The underside shows only from near, or from the middle distance on the sides towards the line.
    if (this.far || (!this.near && !this.seen(out))) return;
    const r = run / RAFTERS_REPEAT_M;
    const rise = Math.min(eaves * pitch - thick, wall - o[1]);
    this.face(SOLID, [down(o, -thick, 0), down(q, -thick, 0), down(q, rise, eaves), down(o, rise, eaves)], [[0, RAFTERS.v0], [r, RAFTERS.v0], [r, RAFTERS.v1], [0, RAFTERS.v1]], [0, -1, 0]);
  }

  /** The cap along a ridge or a hip from `a` to `b`: its two sides and, on a level one, its ends. */
  cap(a: P3, b: P3, width: number, height: number, paint: HousePaint): void {
    if (this.lit) return;
    const run = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    const sx = (-(b[2] - a[2]) / run) * (width / 2);
    const sz = ((b[0] - a[0]) / run) * (width / 2);
    const c = (p: P3, s: number, y: number): P3 => [p[0] + sx * s, p[1] + y, p[2] + sz * s];
    const level = Math.abs(a[1] - b[1]) < 1e-6;
    const low = -0.12;
    // A far one is too thin for an outline or a shadow of its own.
    const part = this.far ? FACE : SOLID;
    for (const s of [-1, 1]) this.plain(part, [c(a, s, low), c(b, s, low), c(b, s * 0.45, height), c(a, s * 0.45, height)], paint, [sx * s, 0.4 * width, sz * s], COVERED);
    this.plain(part, [c(a, -0.45, height), c(b, -0.45, height), c(b, 0.45, height), c(a, 0.45, height)], paint, [0, 1, 0], ROOF);
    if (!level) return;
    const d: P3 = [(b[0] - a[0]) / run, 0, (b[2] - a[2]) / run];
    this.plain(FACE, [c(a, -1, low), c(a, 1, low), c(a, 0.45, height), c(a, -0.45, height)], paint, [-d[0], 0, -d[2]], COVERED);
    this.plain(FACE, [c(b, -1, low), c(b, 1, low), c(b, 0.45, height), c(b, -0.45, height)], paint, d, COVERED);
  }
}

/** A tunnel's section over half its width, foot to crown: out from its middle and up, as shares of GREENHOUSE. */
const SECTION: readonly P2[] = [[1, 0], [1, GREENHOUSE.sideM / GREENHOUSE.height], [0.74, 0.78], [0.36, 0.955], [0, 1]];

/** The dark inside a tunnel, just within its film: its half section, as {@link SECTION}. */
const INSIDE: readonly P2[] = [[0.86, 0], [0.86, 0.36], [0.45, 0.82], [0, 0.88]];

/**
 * A greenhouse. Its film is faces, so Low draws it no hull (a black line round pale film reads as a pipe); the
 * dark inside, which shows where the film is rolled up, casts its shadow.
 */
function tunnel(w: HouseWriter, g: Greenhouse): void {
  const { v0, v1, ...cell } = CELL_UV[g.worn ? 'filmWorn' : 'film'];
  // The day's light in it, which goes as the day does, and the lamp some have (surface.ts, lampU).
  const film = (at: number): number => lampU(at, g.lamp ? FILM + 1 : FILM, 0.3);
  const [u0, u1] = [film(cell.u0), film(cell.u1)];
  const hw = GREENHOUSE.width / 2;
  const count = Math.max(1, Math.round(g.length / FILM_M));
  const long = g.length / count;
  const section = SECTION.map(([z, y]) => [z * hw, y * GREENHOUSE.height] as const);
  const v = (y: number): number => v0 + ((v1 - v0) * y) / GREENHOUSE.height;
  const half = g.length / 2 - 0.3;
  const inside = INSIDE.map(([z, y]) => [z * hw, y * GREENHOUSE.height] as const);
  for (const s of [1, -1]) {
    for (let k = 0; k + 1 < inside.length; k++) {
      const [z0, y0] = inside[k]!;
      const [z1, y1] = inside[k + 1]!;
      w.plain(SOLID, [[-half, y0, s * z0], [half, y0, s * z0], [half, y1, s * z1], [-half, y1, s * z1]], 'leafDark', [0, z0 - z1 + 0.01, s * (y1 - y0)]);
    }
  }
  for (let i = 0; i < count; i++) {
    const a = -g.length / 2 + long * i;
    const b = a + long;
    for (const s of [1, -1]) {
      for (let k = 0; k + 1 < section.length; k++) {
        const [z0, y0] = section[k]!;
        const [z1, y1] = section[k + 1]!;
        const points: P3[] = [[a, y0, s * z0], [b, y0, s * z0], [b, y1, s * z1], [a, y1, s * z1]];
        const facing: P3 = [0, z0 - z1 + 0.01, s * (y1 - y0)];
        // The film rolled up off its side: a roll of it over the dark within.
        if (k === 0 && g.open && s > 0) {
          w.plain(FACE, [[a, y1 - 0.24, s * z0 + 0.09], [b, y1 - 0.24, s * z0 + 0.09], [b, y1, s * z0 + 0.09], [a, y1, s * z0 + 0.09]], 'washWhite', facing);
        } else w.face(FACE, points, [[u0, v(y0)], [u1, v(y0)], [u1, v(y1)], [u0, v(y1)]], facing);
      }
    }
  }
  // Its ends: a flat of film with a door in it.
  const rim = [...section, ...section.slice(0, -1).reverse().map(([z, y]) => [-z, y] as const)];
  const u = film((cell.u0 + cell.u1) / 2 + (cell.u1 - cell.u0) * 0.055);
  for (const s of [1, -1]) {
    w.face(FACE, rim.map(([z, y]) => [(s * g.length) / 2, y, z] as const), rim.map(([, y]) => [u, v(y)] as const), [s, 0, 0]);
    const x = (s * g.length) / 2 + s * 0.05;
    w.plain(FACE, [[x, 0, -0.85], [x, 0, 0.85], [x, 2.1, 0.85], [x, 2.1, -0.85]], 'frameAlu', [s, 0, 0]);
    // The door's own film, in its frame.
    const y = [0.14, 1.96] as const;
    const q = x + s * 0.04;
    w.face(FACE, [[q, y[0], -0.7], [q, y[0], 0.7], [q, y[1], 0.7], [q, y[1], -0.7]], [[u, v(y[0])], [u, v(y[0])], [u, v(y[1])], [u, v(y[1])]], [s, 0, 0]);
  }
}

/** A white kei truck: its cab, its windows and its low-sided bed, on dark wheels. Its front is towards +x. */
function truck(w: HouseWriter): void {
  const { length, width, height } = KEI_TRUCK;
  const [a, b, z] = [-length / 2, length / 2, width / 2];
  const cab = b - 1.15;
  w.box(SOLID, a + 0.05, b - 0.05, 0.3, 0.58, -z + 0.08, z - 0.08, 'steel');
  w.box(SOLID, cab, b, 0.42, height, -z, z, 'washWhite');
  w.box(SOLID, a, cab - 0.05, 0.58, 0.94, -z, z, 'washWhite');
  const [g0, g1] = [1.05, height - 0.16];
  w.plain(FACE, [[cab + 0.2, g0, z + 0.02], [b - 0.12, g0, z + 0.02], [b - 0.2, g1, z + 0.02], [cab + 0.2, g1, z + 0.02]], 'solar', [0, 0, 1]);
  w.plain(FACE, [[b + 0.02, g0, -z + 0.1], [b + 0.02, g0, z - 0.1], [b + 0.02, g1, z - 0.1], [b + 0.02, g1, -z + 0.1]], 'solar', [1, 0, 0]);
  for (const x of [a + 0.65, b - 0.55]) w.plain(FACE, [[x - 0.27, 0, z + 0.02], [x + 0.27, 0, z + 0.02], [x + 0.27, 0.52, z + 0.02], [x - 0.27, 0.52, z + 0.02]], 'solar', [0, 0, 1]);
}

/**
 * A scarecrow (#223): an old jacket on a cross of bamboo that has begun to lean, its sleeves hanging off the
 * arms, one lower than the other, a bag of straw for a head, on one side, under a wide straw hat.
 */
function scarecrow(w: HouseWriter, look: number): void {
  const { length, height } = FIELD_THINGS.scarecrow;
  const arm = length / 2;
  const [jacket, under] = CLOTHES[Math.min(Math.floor(look * CLOTHES.length), CLOTHES.length - 1)]!;
  const own = (look * CLOTHES.length) % 1;
  // How far it leans by the height of its arms, and how much higher its one arm is.
  const lean = 0.3 * (own - 0.5);
  const tilt = 0.34 * (((own * 7) % 1) - 0.5);
  const x = (at: number, y: number): number => at + lean * (y / 1.2);
  const armY = (at: number): number => 1.17 + tilt * at;
  for (const z of [1, -1]) {
    w.plain(SOLID, [[x(-0.035, 0), 0, z * 0.03], [x(0.035, 0), 0, z * 0.03], [x(0.035, 1.3), 1.3, z * 0.03], [x(-0.035, 1.3), 1.3, z * 0.03]], 'woodDark', [0, 0, z]);
    // What hangs out under the jacket, the jacket over it, and a sleeve to each side.
    w.plain(SOLID, [[x(-0.2, 0.42), 0.42, z * 0.1], [x(0.22, 0.36), 0.36, z * 0.1], [x(0.2, 0.7), 0.7, z * 0.1], [x(-0.2, 0.7), 0.7, z * 0.1]], under, [0, 0, z]);
    w.plain(SOLID, [[x(-0.31, 0.6), 0.6, z * 0.14], [x(0.29, 0.54), 0.54, z * 0.14], [x(0.19, 1.26), 1.26, z * 0.09], [x(-0.19, 1.26), 1.26, z * 0.09]], jacket, [0, 0.2, z]);
    for (const s of [1, -1]) {
      const [in0, out] = [s * 0.17, s * (arm - 0.08)];
      w.plain(SOLID, [[x(in0, 1.24), 1.25, z * 0.08], [x(out, 1.2), armY(out) + 0.04, z * 0.05], [x(out + s * 0.03, 1), armY(out) - 0.33, z * 0.07], [x(in0, 0.95), 0.95, z * 0.1]], jacket, [0, 0.1, z]);
    }
  }
  const [hx, hy] = [x(0.03, 1.4), 1.24];
  w.box(SOLID, hx - 0.11, hx + 0.11, hy, hy + 0.26, -0.1, 0.1, 'white');
  // The hat: a shallow cone, its brim well over the head and tipped with it.
  const [reach, rim] = [0.37, 1.45];
  const brim: P3[] = Array.from({ length: 8 }, (_, i) => [hx + reach * Math.cos((i * Math.PI) / 4), rim - 0.35 * lean * Math.cos((i * Math.PI) / 4), reach * Math.sin((i * Math.PI) / 4)]);
  const top: P3 = [hx + 0.5 * lean, height - 0.07, 0];
  brim.forEach((a, i) => {
    const b = brim[(i + 1) % 8]!;
    w.plain(SOLID, [a, b, top], i % 2 ? 'washYellow' : 'flowerYellow', [a[0] + b[0] - 2 * hx, 0.9, a[2] + b[2]]);
  });
}
/** A scarecrow's jacket and what is under it. */
const CLOTHES = [['tin', 'washWhite'], ['gutterBrown', 'washBlue'], ['washBlue', 'gutterBrown'], ['capTinRed', 'solar'], ['washWhite', 'tin']] as const satisfies readonly (readonly [HousePaint, HousePaint])[];

/**
 * A paddy's water gate in its levee (#223): two concrete cheeks, the board between them, and its screw and wheel
 * over it. All of it fittings, a dozen pixels across from the seat: lines would cover it, and the paddies have none (#56).
 */
function waterGate(w: HouseWriter): void {
  const { length, width, height } = FIELD_THINGS.gate;
  const [x, z] = [length / 2, width / 2];
  for (const s of [1, -1]) w.box(FITTING, s > 0 ? x - 0.16 : -x, s > 0 ? x : -x + 0.16, 0, 0.62, -z, z, 'mortar');
  w.box(FITTING, -x + 0.16, x - 0.16, 0.05, 0.5, -0.04, 0.04, 'capTinBlue');
  w.box(FITTING, -x, x, 0.62, 0.7, -0.06, 0.06, 'steel');
  w.box(FITTING, -0.03, 0.03, 0.5, height, -0.03, 0.03, 'steel');
  w.box(FITTING, -0.16, 0.16, height - 0.06, height, -0.05, 0.05, 'capTinRed');
}

/** Harvest crates in two stacks, one shorter. */
function crates(w: HouseWriter): void {
  const { length, width, height } = CRATES;
  const [x, z] = [length / 2, width / 2];
  w.box(SOLID, -x, -0.05, 0, height, -z, z, 'washYellow');
  w.box(SOLID, 0.05, x, 0, height * 0.6, -z, z, 'washBlue');
  // The gaps between those stacked.
  for (const y of [height / 3, (height * 2) / 3]) w.plain(FACE, [[-x, y - 0.04, z + 0.02], [-0.05, y - 0.04, z + 0.02], [-0.05, y + 0.04, z + 0.02], [-x, y + 0.04, z + 0.02]], 'woodDark', [0, 0, 1]);
}

/** How high the boards along a wall's foot reach (m). */
const FOOT_M = 1.1;

/** A roof's numbers: its rise per metre, and how far it reaches past the walls at its eaves and at its gables (m). */
interface Roof {
  readonly finish: RoofFinish;
  readonly wall: number;
  readonly pitch: number;
  readonly eaves: number;
  readonly verge: number;
  /** A ridge cap's width and height (m). */
  readonly cap: P2;
}

/** A gabled roof over a body, its ridge along the body's x (or its z, `across`); the gables in `finish`. */
function gableRoof(w: HouseWriter, b: Body, r: Roof, gable: WallFinish, across = false): void {
  w.at((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, across);
  const hw = (across ? b.z1 - b.z0 : b.x1 - b.x0) / 2;
  const hd = (across ? b.x1 - b.x0 : b.z1 - b.z0) / 2;
  const l = hw + r.verge;
  const d = hd + r.eaves;
  const eave = r.wall - r.eaves * r.pitch;
  const ridge = r.wall + hd * r.pitch;
  const { v0, v1 } = houseBand(WALL_BANDS[gable]);
  for (const s of [1, -1]) {
    w.slope([[-l, eave, s * d], [l, eave, s * d], [l, ridge, 0], [-l, ridge, 0]], r.finish, [0, 0, s], r.eaves);
    const uv = (z: number, y: number): P2 => [z / WALL_REPEAT_M, v0 + ((v1 - v0) * Math.min(0.3 + (y - r.wall) / WALL_STOREY_M, 1))];
    w.face(SOLID, [[s * hw, r.wall, hd], [s * hw, r.wall, -hd], [s * hw, ridge, 0]], [uv(hd, r.wall), uv(-hd, r.wall), uv(0, ridge)], [s, 0, 0]);
    // The bargeboards along the verge.
    if (w.far) continue;
    for (const t of [1, -1]) {
      w.plain(FACE, [[s * l, eave, t * d], [s * l, ridge, 0], [s * l, ridge - 0.24, 0], [s * l, eave - 0.24, t * d]], CAPS[r.finish], [s, 0, 0], EDGE);
      // The roof's underside past the gable, dark, where one looks up at it from the other side.
      w.plain(FACE, [[s * l, eave - 0.1, t * d], [s * l, ridge - 0.1, 0], [s * hw, ridge - 0.1, 0], [s * hw, eave - 0.1, t * d]], 'woodDark', [0, -1, -t * r.pitch]);
    }
    if (w.near) w.cell(RELIEF, { x0: -hw, x1: hw, z0: -hd, z1: hd }, s > 0 ? 1 : 3, 'vent', 0, r.wall + (ridge - r.wall) * 0.36, 0.05, [0.9, 0.45]);
  }
  w.cap([-l, ridge, 0], [l, ridge, 0], r.cap[0], r.cap[1], CAPS[r.finish]);
  w.at(0, 0);
}

/**
 * A hipped roof over a body, or with `gablet` above 0 a hip-and-gable one: the ends' slopes stop that
 * share of the way in to the ridge, under a small gable.
 */
function hipRoof(w: HouseWriter, b: Body, r: Roof, gablet = 0): void {
  w.at((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2);
  const hw = (b.x1 - b.x0) / 2;
  const hd = (b.z1 - b.z0) / 2;
  const l = hw + r.eaves;
  const d = hd + r.eaves;
  const eave = r.wall - r.eaves * r.pitch;
  const ridge = r.wall + hd * r.pitch;
  const paint = CAPS[r.finish];
  const t = 1 - gablet;
  // Where the hips end: at the ridge, or at the gables' feet.
  const gx = l - t * d;
  const gz = d * (1 - t);
  const gy = eave + t * d * r.pitch;
  const end = gablet > 0 ? gx + 0.35 : gx;
  for (const s of [1, -1]) {
    w.slope([[-l, eave, s * d], [l, eave, s * d], [gx, gy, s * gz], [-gx, gy, s * gz]], r.finish, [0, 0, s], r.eaves);
    w.slope(gablet > 0 ? [[s * l, eave, -d], [s * l, eave, d], [s * gx, gy, gz], [s * gx, gy, -gz]] : [[s * l, eave, -d], [s * l, eave, d], [s * gx, ridge, 0]], r.finish, [s, 0, 0], r.eaves);
    if (gablet > 0) {
      w.slope([[-end, gy, s * gz], [end, gy, s * gz], [end, ridge, 0], [-end, ridge, 0]], r.finish, [0, 0, s], 0, true);
      w.plain(SOLID, [[s * gx, gy, gz], [s * gx, gy, -gz], [s * gx, ridge, 0]], 'white', [s, 0, 0]);
      if (!w.far) for (const z of [1, -1]) w.plain(FACE, [[s * end, gy, z * gz], [s * end, ridge, 0], [s * end, ridge - 0.26, 0], [s * end, gy - 0.26, z * gz]], paint, [s, 0, 0], EDGE);
      if (w.near) w.cell(RELIEF, { x0: -gx, x1: gx, z0: -gz, z1: gz }, s > 0 ? 1 : 3, 'vent', 0, gy + 0.12, 0.05, [0.8, 0.45]);
    }
    if (!w.far) for (const z of [1, -1]) w.cap([s * gx, gy, z * gz], [s * l, eave + 0.02, z * d], r.cap[0] * 0.75, r.cap[1] * 0.6, paint);
  }
  w.cap([-end, ridge, 0], [end, ridge, 0], r.cap[0], r.cap[1], paint);
  w.at(0, 0);
}

/**
 * How high a wall of `outer` may stand under the skirt (skirtRoof) that runs from it in to `inner`: up to where the
 * flattest of its four slopes passes over it. The farther in the upper wall stands on a side, the flatter that side's
 * slope is and the lower over the wall, and at a corner the lower of two is the roof (#331).
 */
function skirtWall(outer: Body, inner: Body, top: number, eave: number, reach: number): number {
  const gaps = [outer.x1 - inner.x1, inner.x0 - outer.x0, outer.z1 - inner.z1, inner.z0 - outer.z0];
  return eave + ((top - eave) * reach) / (reach + Math.max(...gaps)) - 0.01;
}

/** A lean-to roof all round, from `inner`'s walls at `top` out past `outer`'s to its eaves at `eave`. */
function skirtRoof(w: HouseWriter, outer: Body, inner: Body, finish: RoofFinish, top: number, eave: number, reach: number): void {
  const wall = skirtWall(outer, inner, top, eave, reach);
  const o: Body = { x0: outer.x0 - reach, x1: outer.x1 + reach, z0: outer.z0 - reach, z1: outer.z1 + reach };
  const corners = (b: Body, y: number): P3[] => [[b.x0, y, b.z1], [b.x1, y, b.z1], [b.x1, y, b.z0], [b.x0, y, b.z0]];
  const low = corners(o, eave);
  const high = corners(inner, top);
  for (const side of SIDES) {
    const n = SIDE_NORMALS[side]!;
    const j = (side + 1) % 4;
    // A side where the two walls are one has no roof.
    const depth = Math.abs((high[side]![0] - low[side]![0]) * n[0] + (high[side]![2] - low[side]![2]) * n[2]);
    if (depth < 0.1) continue;
    w.slope([low[side]!, low[j]!, high[j]!, high[side]!], finish, n, Math.min(reach, depth * 0.9), false, wall);
    if (!w.far) w.cap(high[side]!, [low[side]![0], low[side]![1] + 0.02, low[side]![2]], 0.24, 0.14, CAPS[finish]);
  }
}

/** A small roof on a wall: from `a0` to `a1` along the side at height `y`, reaching out and dropping. */
function pent(w: HouseWriter, part: Part, b: Body, side: Side, a0: number, a1: number, y: number, reach: number, drop: number, finish: RoofFinish): void {
  const n = SIDE_NORMALS[side]!;
  const p = [onSide(b, side, a0, y - drop, reach), onSide(b, side, a1, y - drop, reach), onSide(b, side, a1, y, 0), onSide(b, side, a0, y, 0)];
  if (part === SOLID) {
    w.slope(p, finish, n, reach);
    if (w.near) for (const [a, k] of [[a0, 0], [a1, 1]] as const) w.plain(FACE, [p[k]!, p[3 - k]!, onSide(b, side, a, y - drop - 0.2, 0), onSide(b, side, a, y - drop - 0.2, reach)], CAPS[finish], onNormal(side, a === a0 ? -1 : 1));
    return;
  }
  w.plain(part, p, CAPS[finish], [n[0] * 0.5, 1, n[2] * 0.5], ROOF);
  w.plain(part, [p[0]!, p[1]!, onSide(b, side, a1, y - drop - 0.08, reach), onSide(b, side, a0, y - drop - 0.08, reach)], CAPS[finish], n, EDGE);
}
/** Along a side, as onSide's `a` runs. */
const onNormal = (side: Side, s: number): P3 => (side % 2 === 0 ? [s, 0, 0] : [0, 0, s]);

/** The windows of one side of a storey: which, where along it, and whether each has a shutter box or a hood. */
interface Openings {
  readonly h: House;
  readonly body: Body;
  /** The storey's floor. */
  readonly floor: number;
  /** Which storey it is, for the draws. */
  readonly storey: number;
  /** Where along the front its door is, if it has one. */
  readonly door?: number | null;
  /** Its front's windows reach the floor (a ground floor's, an upper one's onto a balcony). */
  readonly wide?: boolean;
  /** Sides left blank. */
  readonly blank?: readonly Side[];
}

/** One window: its pane, and by its house's age and distance a sill, a hood and a shutter box. */
function pane(w: HouseWriter, o: Openings, side: Side, kind: 'wide' | 'sash' | 'small', a: number, k: number): void {
  const { h, body: b, floor } = o;
  const lit = w.roll(200 + k) < h.look.lit * 0.13;
  const y = floor + (kind === 'wide' ? 0.42 : kind === 'sash' ? 0.95 : 1.35);
  const shut = !lit && w.roll(240 + k) < 0.12 && kind === 'wide';
  const cell: HouseCell = kind === 'wide' ? (shut ? 'amado' : 'sash4') : kind === 'sash' ? (w.roll(280 + k) < 0.5 ? 'sash2' : 'sash2Curtain') : 'small';
  const [width, height] = CELL_M[cell];
  w.cell(FACE, b, side, cell, a, y, undefined, CELL_M[cell], shut ? null : lit ? earlyMoment(h.look.detail, k) : windowMoment(h.look.detail, k));
  if (!w.near || !w.seen(SIDE_NORMALS[side]!)) return;
  // Its frame stands proud of the wall below it, and a strip of a hood above.
  const n = SIDE_NORMALS[side]!;
  const half = width / 2 + 0.06;
  w.plain(RELIEF, [onSide(b, side, a - half, y, 0.14), onSide(b, side, a + half, y, 0.14), onSide(b, side, a + half, y - 0.09, 0.14), onSide(b, side, a - half, y - 0.09, 0.14)], 'frameBronze', n);
  w.plain(RELIEF, [onSide(b, side, a - half, y, 0), onSide(b, side, a + half, y, 0), onSide(b, side, a + half, y, 0.14), onSide(b, side, a - half, y, 0.14)], 'frameAlu', [0, 1, 0]);
  if (kind !== 'wide' && w.roll(320 + k) < 0.6) pent(w, RELIEF, b, side, a - half - 0.1, a + half + 0.1, y + height + 0.24, 0.42, 0.14, h.look.roof);
  // A shutter box at one end, as wide as half the window.
  if (kind !== 'small' && w.roll(360 + k) < 0.55) {
    const s = w.roll(400 + k) < 0.5 ? -1 : 1;
    const inner = a + s * (width / 2 + 0.05);
    const wide = width * 0.3;
    if (Math.abs(inner + s * wide) < sideLength(b, side) / 2) shutterBox(w, b, side, inner + (s * wide) / 2, y, wide, height, s < 0 ? 0.22 : 0.25);
  }
}

/** `out` differs at a window's two ends, as the boxes of two windows side by side may meet. */
function shutterBox(w: HouseWriter, b: Body, side: Side, a: number, y: number, width: number, height: number, out: number): void {
  w.cell(RELIEF, b, side, 'amado', a, y - 0.03, out, [width, height + 0.06]);
  for (const s of [-1, 1]) {
    const e = a + (s * width) / 2;
    w.plain(RELIEF, [onSide(b, side, e, y - 0.03, 0), onSide(b, side, e, y - 0.03, out), onSide(b, side, e, y + height + 0.03, out), onSide(b, side, e, y + height + 0.03, 0)], 'wood', onNormal(side, s));
  }
  w.plain(RELIEF, [onSide(b, side, a - width / 2, y + height + 0.03, 0), onSide(b, side, a + width / 2, y + height + 0.03, 0), onSide(b, side, a + width / 2, y + height + 0.03, out), onSide(b, side, a - width / 2, y + height + 0.03, out)], 'wood', [0, 1, 0]);
}

/** The windows and the door of a storey's four sides. */
function openings(w: HouseWriter, o: Openings): void {
  for (const side of SIDES) {
    if (o.blank?.includes(side) || !w.seen(SIDE_NORMALS[side]!)) continue;
    const length = sideLength(o.body, side);
    const draw = (k: number): number => w.roll(o.storey * 40 + side * 10 + k);
    const id = o.storey * 16 + side * 4;
    if (side === 0 && o.wide) {
      const door = o.door ?? null;
      if (door !== null) w.cell(FACE, o.body, side, 'door', door - (o.body.x0 + o.body.x1) / 2, 0.3);
      // The front's runs either side of the door, filled with windows.
      const middle = (o.body.x0 + o.body.x1) / 2;
      const runs: P2[] = door === null ? [[-length / 2, length / 2]] : [[-length / 2, door - middle - 1.1], [door - middle + 1.1, length / 2]];
      let k = 0;
      for (const [a0, a1] of runs) {
        const room = a1 - a0 - 0.5;
        const count = Math.floor(room / 2.7);
        if (count > 0) for (let i = 0; i < count; i++, k++) pane(w, o, side, 'wide', a0 + ((a1 - a0) * (i + 0.5)) / count, id + Math.min(k, 3));
        else if (room > 1.7) pane(w, o, side, 'sash', (a0 + a1) / 2, id + Math.min(k++, 3));
      }
      continue;
    }
    if (side % 2 === 0 || length > 6.5) {
      // A back, an upper front or a long end: two or three windows, not quite evenly spaced.
      const count = Math.max(Math.round(length / (side % 2 === 0 ? 3.2 : 3.6)), 1);
      for (let i = 0; i < count; i++) {
        const small = side !== 0 && draw(i) < 0.35;
        pane(w, o, side, small ? 'small' : 'sash', length * ((i + 0.5) / count - 0.5) + (draw(i + 4) - 0.5) * 0.5, id + Math.min(i, 3));
      }
    } else if (o.storey > 0 || draw(0) < 0.85) {
      const a = (draw(1) - 0.5) * (length - 3);
      pane(w, o, side, draw(2) < 0.55 ? 'sash' : 'small', a, id);
      if (length > 5.5 && draw(3) < (o.storey > 0 ? 0.8 : 0.5)) pane(w, o, side, 'small', a > 0 ? a - 2.6 : a + 2.6, id + 1);
    }
  }
}

/** Dark posts and a rail against the plaster of an old house's walls, up to the eaves. */
function timbers(w: HouseWriter, b: Body, y0: number, y1: number): void {
  if (w.far) return;
  for (const side of SIDES) {
    const n = SIDE_NORMALS[side]!;
    if (!w.seen(n)) continue;
    const half = sideLength(b, side) / 2;
    const strip = (a0: number, a1: number, ya: number, yb: number): void => w.plain(FACE, [onSide(b, side, a0, ya, 0.03), onSide(b, side, a1, ya, 0.03), onSide(b, side, a1, yb, 0.03), onSide(b, side, a0, yb, 0.03)], 'woodDark', n);
    strip(-half, half, y1 - 0.42, y1 - 0.24);
    const count = Math.round((2 * half) / 2.7);
    for (let i = 0; i <= count; i++) {
      const a = -half + ((2 * half - 0.16) * i) / count;
      // They stand off the wall, where a roof is a little lower than over it.
      strip(a, a + 0.16, y0, y1 - 0.03);
    }
  }
}

/** What is fixed to a house or stands by its walls: gutters and their pipes, air conditioners, a meter, gas, pots and an aerial. */
interface Fixtures {
  readonly body: Body;
  /** The eaves' height at their edge, and their reach past the walls. */
  readonly eave: number;
  readonly reach: number;
  /** The sides with a gutter. */
  readonly gutters: readonly Side[];
  /** The ridge's end, for the aerial; and the ground body the rest stands by, if it is another. */
  readonly ridge: P3;
  readonly ground?: Body;
}

function fixtures(w: HouseWriter, h: House, f: Fixtures): void {
  if (w.far) return;
  const { look } = h;
  const pipe: HousePaint = w.roll(1) < 0.6 ? 'gutterBrown' : 'gutterGrey';
  for (const side of f.gutters) {
    const n = SIDE_NORMALS[side]!;
    if (!w.seen(n)) continue;
    const half = sideLength(f.body, side) / 2;
    const long = half + f.reach;
    const y = f.eave - 0.08;
    const o = f.reach + 0.12;
    const at = (a: number, dy: number, out: number): P3 => onSide(f.body, side, a, y + dy, out);
    w.plain(FITTING, [at(-long, 0, o), at(long, 0, o), at(long, -0.13, o), at(-long, -0.13, o)], pipe, n);
    w.plain(FITTING, [at(-long, 0, o), at(long, 0, o), at(long, 0, f.reach), at(-long, 0, f.reach)], 'woodDark', [0, 1, 0]);
    if (!w.near) continue;
    // A pipe down one corner: in under the eaves to the wall, and down it.
    const s = w.roll(2 + side) < 0.5 ? -1 : 1;
    const a = s * (half - 0.12);
    const knee = f.eave - 0.55;
    w.bar(FITTING, at(a, -0.08, o - 0.06), onSide(f.body, side, a, knee, 0.1), 0.09, pipe);
    const foot = onSide(f.body, side, a, f.ground ? knee - 2 : 0, 0.1);
    w.bar(FITTING, foot, onSide(f.body, side, a, knee, 0.1), 0.09, pipe);
  }
  const g = f.ground ?? f.body;
  // Machines stand along the ends and the back, where the kitchen and the bath are.
  const where = ([1, 3, 2, 0] as const).filter((side) => w.seen(SIDE_NORMALS[side]!));
  for (let k = 0; k < look.aircons; k++) {
    const side = where[(k + Math.floor(w.roll(10) * 3)) % where.length]!;
    const a = (w.roll(11 + k) < 0.5 ? -1 : 1) * (sideLength(g, side) / 2 - 0.8);
    onWall(w, g, side, a, 0.12, 0.86, 0.64, 0.34, 0.2, 'aircon', 'fan');
    if (!w.near) continue;
    // Its pipe up the wall, in a cover.
    const p = a + (a > 0 ? -0.55 : 0.55);
    w.plain(FITTING, [onSide(g, side, p, 0.3, 0.09), onSide(g, side, p + 0.09, 0.3, 0.09), onSide(g, side, p + 0.09, 2.3, 0.09), onSide(g, side, p, 2.3, 0.09)], 'aircon', SIDE_NORMALS[side]!);
  }
  if (!w.near) return;
  if (look.gas) {
    const side = where[Math.floor(w.roll(20) * Math.min(where.length, 2))]!;
    const a0 = (w.roll(21) < 0.5 ? -1 : 1) * (sideLength(g, side) / 2 - 1.9);
    onWall(w, g, side, Math.sign(a0) * (sideLength(g, side) / 2 - 0.35), 1.4, 0.34, 0.5, 0.16, 0.02, 'aircon', 'meter');
    for (const d of [0, 0.4]) cylinder(w, onSide(g, side, a0 + d, 0, 0.32), 0.17, 1.15);
  }
  // Pots along the front, either side of the door.
  const door = doorX(h.type, look.form, false);
  for (let k = 0; k < look.pots; k++) {
    const x = (door ?? 0) + (k % 2 === 0 ? -1 : 1) * (1.45 + 0.42 * Math.floor(k / 2) + 0.12 * w.roll(30 + k));
    if (Math.abs(x) < g.x1 - 0.2) pot(w, [x, 0, g.z1 + 0.34 + 0.12 * w.roll(36 + k)], w.roll(42 + k), k);
  }
  if (look.aerial) antenna(w, f.ridge);
}

/** A box on or against a wall, its face a cell. */
function onWall(w: HouseWriter, b: Body, side: Side, a: number, y: number, width: number, height: number, depth: number, gap: number, paint: HousePaint, face: HouseCell): void {
  const out = gap + depth;
  w.cell(FITTING, b, side, face, a, y, out, [width, height]);
  const h = width / 2;
  w.plain(FITTING, [onSide(b, side, a - h, y + height, gap), onSide(b, side, a + h, y + height, gap), onSide(b, side, a + h, y + height, out), onSide(b, side, a - h, y + height, out)], paint, [0, 1, 0]);
  for (const s of [-1, 1]) w.plain(FITTING, [onSide(b, side, a + s * h, y, gap), onSide(b, side, a + s * h, y, out), onSide(b, side, a + s * h, y + height, out), onSide(b, side, a + s * h, y + height, gap)], paint, onNormal(side, s));
}

/** A gas cylinder: six sides and its shoulder. */
function cylinder(w: HouseWriter, at: P3, r: number, height: number): void {
  const c = (k: number, y: number, q = r): P3 => [at[0] + Math.cos((k * Math.PI) / 3) * q, at[1] + y, at[2] + Math.sin((k * Math.PI) / 3) * q];
  for (let k = 0; k < 6; k++) {
    const n: P3 = [Math.cos(((k + 0.5) * Math.PI) / 3), 0, Math.sin(((k + 0.5) * Math.PI) / 3)];
    w.plain(FITTING, [c(k, 0), c(k + 1, 0), c(k + 1, height), c(k, height)], 'gas', n);
    w.plain(FITTING, [c(k, height), c(k + 1, height), [at[0], at[1] + height + 0.16, at[2]]], 'gas', [n[0], 1.2, n[2]]);
  }
}

/** A plant in a pot: a tapered pot, and long leaves standing out of it every way, dark ones behind the light; some in flower. */
function pot(w: HouseWriter, at: P3, r: number, k: number): void {
  const size = 0.13 + r * 0.07;
  const high = size * 1.7;
  const corner = (i: number, y: number, q: number): P3 => [at[0] + (i === 0 || i === 3 ? -q : q), y, at[2] + (i < 2 ? q : -q)];
  for (const side of SIDES) {
    const j = (side + 1) % 4;
    w.plain(FITTING, [corner(side, 0, size * 0.7), corner(j, 0, size * 0.7), corner(j, high, size), corner(side, high, size)], k % 3 === 2 ? 'footing' : 'pot', SIDE_NORMALS[side]!);
  }
  const long = size * (2.2 + 1.2 * r);
  // Seen from the front and from its two sides: each a fan of leaves, in the plane it is seen across.
  for (const side of [0, 1, 3] as const) {
    const [nx, , nz] = SIDE_NORMALS[side]!;
    const point = (u: number, y: number, out: number): P3 => [at[0] + nz * u + nx * out, y, at[2] - nx * u + nz * out];
    for (const [lean, share, near] of [[-0.75, 0.9, 0], [-0.25, 1, 0], [0.6, 0.95, 0], [-0.5, 0.8, 1], [0.1, 0.9, 1], [0.8, 0.8, 1]] as const) {
      const [s, c, l] = [Math.sin(lean), Math.cos(lean), long * share];
      const out = size * (0.2 + 0.5 * near);
      const half = l * 0.24;
      w.tender(FITTING, [point(0, high * 0.92, out), point(s * l * 0.55 + c * half, high + c * l * 0.55 - s * half, out), point(s * l, high + c * l, out), point(s * l * 0.55 - c * half, high + c * l * 0.55 + s * half, out)], near ? 'leaf' : 'leafDark', [nx, 0, nz]);
    }
    if (r <= 0.55) continue;
    const bloom = long * 0.13;
    for (const [u, y] of [[-0.5, 0.62], [0.12, 0.9], [0.56, 0.5]] as const) {
      const out = size * 0.8;
      w.tender(FITTING, [point(u * long - bloom, high + y * long, out), point(u * long, high + y * long - bloom, out), point(u * long + bloom, high + y * long, out), point(u * long, high + y * long + bloom, out)], k % 2 === 0 ? 'flowerPink' : 'flowerYellow', [nx, 0, nz]);
    }
  }
}

/** A television aerial: a mast on the ridge and three bars across its boom. */
function antenna(w: HouseWriter, at: P3): void {
  const top = at[1] + HOUSE_AERIAL_M;
  w.box(FITTING, at[0] - 0.025, at[0] + 0.025, at[1], top, at[2] - 0.025, at[2] + 0.025, 'steel');
  w.bar(FITTING, [at[0] - 0.7, top - 0.12, at[2]], [at[0] + 0.7, top - 0.12, at[2]], 0.045, 'steel');
  for (const d of [-0.6, -0.1, 0.45]) w.bar(FITTING, [at[0] + d, top - 0.12, at[2] - 0.38], [at[0] + d, top - 0.12, at[2] + 0.38], 0.04, 'steel');
}

/** A solar water heater on the slope that faces the line, if one does: its panel, and the tank along its top. */
function solarHeater(w: HouseWriter, h: House, r: Roof, b: Body): void {
  if (!h.look.solar || w.far) return;
  const s = w.seen([0, 0, 1]) && w.seen([0.3, 0, 1]) && w.seen([-0.3, 0, 1]) ? 1 : w.seen([0.3, 0, -1]) && w.seen([-0.3, 0, -1]) ? -1 : 0;
  if (s === 0) return;
  const hd = (b.z1 - b.z0) / 2;
  const cz = (b.z0 + b.z1) / 2;
  const x = (b.x0 + b.x1) / 2 + (w.roll(50) - 0.5) * 2.4;
  const at = (dx: number, z: number, up: number): P3 => [x + dx, r.wall + (hd - z) * r.pitch + up, cz + s * z];
  const z0 = hd * 0.86;
  const z1 = hd * 0.36;
  w.plain(RELIEF, [at(-1, z0, 0.2), at(1, z0, 0.2), at(1, z1, 0.26), at(-1, z1, 0.26)], 'solar', [0, 1, s * 0.5]);
  w.plain(RELIEF, [at(-1, z0, 0.2), at(1, z0, 0.2), at(1, z0, 0), at(-1, z0, 0)], 'steel', [0, 0, s]);
  for (const t of [-1, 1]) w.plain(RELIEF, [at(t, z0, 0), at(t, z1, 0), at(t, z1, 0.26), at(t, z0, 0.2)], 'steel', [t, 0, 0]);
  const top = at(0, z1, 0);
  w.box(RELIEF, x - 1.05, x + 1.05, top[1], top[1] + 0.52, Math.min(top[2], top[2] - s * 0.45), Math.max(top[2], top[2] - s * 0.45), 'steel');
}

/** The entrance's small roof on its two posts, its gable to the front or a single slope. */
function porch(w: HouseWriter, h: House): void {
  const x = doorX(h.type, h.look.form, false)!;
  const z = HOUSE_SHAPES[h.type].depth / 2;
  const { widthM, reachM } = HOUSE_PORCH;
  const half = widthM / 2;
  const out = z + reachM;
  const roof = h.look.roof === 'tinRed' || h.look.roof === 'tinBlue' ? 'ibushi' : h.look.roof;
  const paint = CAPS[roof];
  const b = body(widthM, reachM, x, z + reachM / 2);
  if (w.roll(60) < 0.65) {
    // Its ridge runs back into the house's wall, or into the slope over it.
    w.at(x, 0, true);
    for (const s of [1, -1]) w.slope([[z - 0.6, 2.42, s * half], [out, 2.42, s * half], [out, 3.12, 0], [z - 0.6, 3.12, 0]], roof, [0, 0, s], 0.3);
    w.plain(SOLID, [[out - 0.18, 2.4, half - 0.1], [out - 0.18, 2.4, -half + 0.1], [out - 0.18, 3.06, 0]], 'white', [1, 0, 0]);
    for (const s of [1, -1]) w.plain(FACE, [[out, 2.42, s * half], [out, 3.12, 0], [out, 2.92, 0], [out, 2.22, s * half]], paint, [1, 0, 0]);
    w.cap([z - 0.6, 3.12, 0], [out, 3.12, 0], 0.24, 0.16, paint);
    w.at(0, 0);
  } else pent(w, SOLID, body(widthM, 2 * z, x, 0), 0, -half, half, 3, reachM, 0.55, roof);
  for (const s of [-1, 1]) w.box(FACE, x + s * (half - 0.3) - 0.07, x + s * (half - 0.3) + 0.07, 0, 2.45, out - 0.4, out - 0.26, 'woodDark');
  // A step before the door.
  if (w.near) w.box(RELIEF, b.x0 + 0.4, b.x1 - 0.4, 0, 0.22, z, z + 0.8, 'stone');
}

/** Washing on two poles between their stands, which stay out when it is taken in. */
function washing(w: HouseWriter, h: House): void {
  const spot = h.laundry!;
  // The spot is laid out as the house stands, not mirrored with its plan.
  const m = h.look.flip ? -1 : 1;
  const along = spot.halfWidth > spot.halfDepth;
  w.at(spot.x * m, spot.z, !along);
  const long = Math.max(spot.halfWidth, spot.halfDepth) - 0.1;
  const high = 1.95;
  for (const s of [-1, 1]) w.box(FITTING, s * long - 0.03, s * long + 0.03, 0, high + 0.08, -0.03, 0.03, 'steel');
  w.bar(FITTING, [-long, high, 0.12], [long, high, 0.12], 0.04, 'steel');
  const cloths = ['washWhite', 'washBlue', 'washWhite', 'washPink', 'washYellow'] as const;
  const moment = w.roll(560);
  let x = -long + 0.2;
  for (let k = 0; x < long - 0.45 && k < 8; k++) {
    const r = w.roll(500 + k);
    const width = 0.4 + r * 0.75;
    const drop = 0.55 + w.roll(510 + k) * 0.55;
    const end = Math.min(x + width, long - 0.1);
    const swing = (w.roll(520 + k) - 0.5) * 0.24;
    const p: [P3, P3, P3, P3] = [[x, high, 0.12], [end, high, 0.12], [end - 0.03, high - drop, 0.12 + swing], [x + 0.03, high - drop, 0.12 + swing]];
    const cloth = cloths[Math.floor(w.roll(530 + k) * cloths.length)]!;
    w.sheet(FITTING, p, cloth, moment, k);
    x = end + 0.1 + 0.2 * w.roll(540 + k);
  }
  w.at(0, 0);
}

/** A raised wooden veranda along the front, under the eaves, past which the wide windows look out. */
function veranda(w: HouseWriter, b: Body, a0: number, a1: number): void {
  if (w.far || a1 - a0 < 2) return;
  const cx = (b.x0 + b.x1) / 2;
  const z = b.z1;
  // Its boards a little under the windows' sills.
  w.box(RELIEF, cx + a0, cx + a1, 0.3, 0.39, z, z + 0.8, 'wood');
  // The dark under it.
  w.plain(RELIEF, [[cx + a0, 0, z + 0.55], [cx + a1, 0, z + 0.55], [cx + a1, 0.3, z + 0.55], [cx + a0, 0.3, z + 0.55]], 'woodDark', [0, 0, 1]);
}

/** A patch of rusty sheet nailed over an old wall's foot. */
function rustPatch(w: HouseWriter, h: House, b: Body): void {
  if (w.far || w.roll(70) > 0.3 || h.look.walls === 'mortar' || h.look.walls === 'tin') return;
  const side: Side = w.seen(SIDE_NORMALS[1]!) && w.roll(71) < 0.5 ? 1 : w.seen(SIDE_NORMALS[2]!) ? 2 : 3;
  const a = (w.roll(72) - 0.5) * (sideLength(b, side) - 2.4);
  w.wall(FACE, b, side, 'tin', 0.1, 1.5 + w.roll(73) * 0.7, 0, 2.3, 0.1, a - 1.1, a + 1.1);
}

type FormWriter = (w: HouseWriter, h: House) => void;

const CAP: P2 = [0.44, 0.3];

/** The walls, windows and doors a one-storey farmhouse shares, whatever its roof. */
function farmhouse(w: HouseWriter, h: House, b: Body, wall: number): void {
  const { look } = h;
  const door = doorX(h.type, look.form, false);
  w.storey(b, 0, wall, look.walls, look.foot);
  if ((look.walls === 'plaster' || look.walls === 'ochre') && w.roll(74) < 0.7) timbers(w, b, 0.32, wall);
  openings(w, { h, body: b, floor: 0, storey: 0, door, wide: true });
  if (door !== null && w.roll(75) < 0.75) veranda(w, b, -(b.x1 - b.x0) / 2 + 0.3, door - (b.x0 + b.x1) / 2 - 1.2);
  rustPatch(w, h, b);
}

const hipped = (gablet: number, pitch: number): FormWriter => (w, h) => {
  const s = HOUSE_SHAPES.hipped;
  const b = body(s.width, s.depth);
  const r: Roof = { finish: h.look.roof, wall: s.wallHeight, pitch, eaves: s.overhang, verge: 0, cap: CAP };
  farmhouse(w, h, b, s.wallHeight);
  hipRoof(w, b, r, gablet);
  solarHeater(w, h, r, b);
  fixtures(w, h, { body: b, eave: r.wall - r.eaves * pitch, reach: r.eaves, gutters: SIDES, ridge: [1.2, r.wall + (s.depth / 2) * pitch, 0] });
};

const FORMS: Readonly<Record<House['look']['form'], FormWriter>> = {
  yosemune: hipped(0, 0.5),
  irimoya: hipped(0.45, 0.56),

  /** The thatch's steep hips under painted sheet, over a skirt of tiles. */
  minka(w, h) {
    const s = HOUSE_SHAPES.hipped;
    const b = body(s.width, s.depth);
    const top = body(8.4, 5.4);
    const wall = 2.75;
    farmhouse(w, h, b, wall);
    skirtRoof(w, b, top, w.roll(76) < 0.6 ? 'ibushi' : 'silver', 3.35, wall - 0.3, s.overhang);
    const r: Roof = { finish: h.look.roof, wall: 3.45, pitch: 1.18, eaves: 0.35, verge: 0, cap: [0.7, 0.42] };
    hipRoof(w, top, r, 0.24);
    fixtures(w, h, { body: b, eave: wall - 0.3, reach: s.overhang, gutters: SIDES, ridge: [1, 6.7, 0] });
  },

  /** Gabled, with a wing towards the road and the entrance in the corner between them. */
  wing(w, h) {
    const s = HOUSE_SHAPES.hipped;
    const { look } = h;
    const main = body(s.width - 1, 5.6, 0, -1.2);
    // Its end wall a little in from the main house's, which it runs into: in one plane they would tear (#244).
    const wing = body(4.8, 5.2, -(s.width - 1) / 2 + 2.4 + 0.18, 1.4);
    const wall = s.wallHeight;
    w.storey(main, 0, wall, look.walls, look.foot);
    w.storey(wing, 0, wall, look.upper, look.foot);
    const r: Roof = { finish: look.roof, wall, pitch: 0.5, eaves: 0.75, verge: 0.6, cap: CAP };
    gableRoof(w, main, r, look.walls);
    gableRoof(w, wing, { ...r, eaves: 0.5, verge: 0.7 }, look.upper, true);
    // The main house's front from the wing on: its door, and a window.
    w.cell(FACE, main, 0, 'door', 0.95, 0.3);
    const o: Openings = { h, body: main, floor: 0, storey: 0, blank: [0] };
    pane(w, o, 0, 'wide', 3.4, 0);
    openings(w, o);
    openings(w, { h, body: wing, floor: 0, storey: 1, wide: true, blank: [1, 2, 3] });
    pent(w, RELIEF, main, 0, -0.1, 2, 2.62, 0.95, 0.2, look.roof);
    rustPatch(w, h, main);
    solarHeater(w, h, r, main);
    fixtures(w, h, { body: main, eave: wall - r.eaves * r.pitch, reach: r.eaves, gutters: [2], ridge: [2.2, wall + 1.4, -1.2] });
  },

  /** Two full storeys under a gable, a pent roof between them front and back. */
  full(w, h) {
    const s = HOUSE_SHAPES.gabled;
    const b = body(s.width, s.depth);
    twoStoreys(w, h, b);
    for (const side of [0, 2] as const) pent(w, SOLID, b, side, -s.width / 2 - 0.3, s.width / 2 + 0.3, 3.2, 0.75, 0.34, h.look.roof);
    const r: Roof = { finish: h.look.roof, wall: s.wallHeight, pitch: s.pitch, eaves: s.overhang, verge: s.overhang, cap: CAP };
    gableRoof(w, b, r, h.look.upper);
    solarHeater(w, h, r, b);
    fixtures(w, h, { body: b, eave: r.wall - r.eaves * r.pitch, reach: r.eaves, gutters: [0, 2], ridge: [2.6, 7.4, 0] });
  },

  /** An upper floor smaller than the lower one and off to one side, the lower one's roof running round it. */
  stepped(w, h) {
    const s = HOUSE_SHAPES.gabled;
    const { look } = h;
    const b = body(s.width, s.depth);
    const up = body(5.4, 4.7, -0.9, -0.55);
    const eave = 2.6;
    const top = 3.55;
    const wall = skirtWall(b, up, top, eave, s.overhang);
    w.storey(b, 0, wall, look.walls, look.foot);
    if ((look.walls === 'plaster' || look.walls === 'ochre') && w.roll(74) < 0.6) timbers(w, b, 0.32, wall);
    openings(w, { h, body: b, floor: 0, storey: 0, door: doorX('gabled', look.form, false), wide: true });
    skirtRoof(w, b, up, look.roof, top, eave, s.overhang);
    w.storey(up, 3.4, 5.6, look.upper);
    openings(w, { h, body: up, floor: 2.95, storey: 1 });
    const r: Roof = { finish: look.roof, wall: 5.6, pitch: 0.5, eaves: 0.7, verge: 0.6, cap: CAP };
    if (w.roll(77) < 0.55) gableRoof(w, up, r, look.upper);
    else hipRoof(w, up, r, w.roll(78) < 0.6 ? 0.5 : 0);
    rustPatch(w, h, b);
    fixtures(w, h, { body: b, eave, reach: s.overhang, gutters: SIDES, ridge: [-0.4, 6.75, -0.55] });
  },

  /** A mortar box of the 1970s: a low hipped roof, and a balcony along the front of its upper floor. */
  modern(w, h) {
    const s = HOUSE_SHAPES.gabled;
    const b = body(s.width, s.depth);
    twoStoreys(w, h, b, true);
    const r: Roof = { finish: h.look.roof, wall: s.wallHeight, pitch: 0.4, eaves: s.overhang, verge: 0, cap: [0.34, 0.2] };
    hipRoof(w, b, r);
    const [x0, x1] = [-s.width / 2 + 0.4, 0.9];
    const z = s.depth / 2;
    // The balcony: its floor and its solid parapet, under a rail.
    w.box(SOLID, x0, x1, 2.75, 3.85, z, z + 0.8, 'mortar', true);
    w.plain(FACE, [[x0 + 0.08, 3.9, z], [x1 - 0.08, 3.9, z], [x1 - 0.08, 3.9, z + 0.72], [x0 + 0.08, 3.9, z + 0.72]], 'woodDark', [0, 1, 0]);
    w.bar(FITTING, [x0, 4.02, z + 0.75], [x1, 4.02, z + 0.75], 0.06, 'steel');
    // Bedding hung over it to air, on some.
    if (!w.far && w.roll(79) < 0.45) for (const k of [0, 1]) w.plain(RELIEF, [[x0 + 0.8 + k * 1.5, 3.9, z + 0.85], [x0 + 2 + k * 1.5, 3.9, z + 0.85], [x0 + 2 + k * 1.5, 3.05, z + 0.85], [x0 + 0.8 + k * 1.5, 3.05, z + 0.85]], k === 0 ? 'washWhite' : 'washPink', [0, 0, 1]);
    solarHeater(w, h, r, b);
    fixtures(w, h, { body: b, eave: r.wall - r.eaves * r.pitch, reach: r.eaves, gutters: SIDES, ridge: [0.6, 7.2, 0] });
  },

  /** Its gable to the road, over a pent roof along the front. */
  front(w, h) {
    const s = HOUSE_SHAPES.gabled;
    const b = body(s.width - 0.6, s.depth);
    twoStoreys(w, h, b);
    pent(w, SOLID, b, 0, -b.x1 - 0.25, b.x1 + 0.25, 3.25, 0.8, 0.36, h.look.roof);
    const r: Roof = { finish: h.look.roof, wall: s.wallHeight, pitch: 0.44, eaves: s.overhang, verge: 0.6, cap: CAP };
    gableRoof(w, b, r, h.look.upper, true);
    fixtures(w, h, { body: b, eave: r.wall - r.eaves * r.pitch, reach: r.eaves, gutters: [1, 3], ridge: [0, 7.65, 1.6] });
  },

  kura: storehouse,
  board: storehouse,

  /** A farm shed: a low roof over boards or sheet, open and dark at the front. */
  shed(w, h) {
    const s = HOUSE_SHAPES.storehouse;
    const { look } = h;
    const b = body(s.width, s.depth);
    w.storey(b, 0, 3.9, look.walls);
    gableRoof(w, b, { finish: look.roof, wall: 3.9, pitch: 0.45, eaves: s.overhang, verge: 0.35, cap: [0.3, 0.14] }, look.walls);
    const at = (a0: number, a1: number, y1: number, out: number, paint: HousePaint): void => w.plain(FACE, [onSide(b, 0, a0, 0, out), onSide(b, 0, a1, 0, out), onSide(b, 0, a1, y1, out), onSide(b, 0, a0, y1, out)], paint, [0, 0, 1]);
    at(-2.3, 1.1, 2.4, 0.07, 'woodDark');
    // Its door, slid back.
    w.wall(FACE, b, 0, look.walls === 'tin' ? 'boards' : 'tin', 0.05, 2.45, 0, 2.45, 0.14, 1, 2.6);
    if (w.near) w.box(RELIEF, -1.9, -0.9, 0, 0.7, s.depth / 2 + 0.1, s.depth / 2 + 0.6, 'wood');
    if (!w.far) for (const side of [1, 3] as const) w.cell(FACE, b, side, 'small', 0, 2.6);
  },
};

/** The walls, windows and door of a house whose two storeys stand one on the other; `balcony` with doors onto one. */
function twoStoreys(w: HouseWriter, h: House, b: Body, balcony = false): void {
  const { look } = h;
  const s = HOUSE_SHAPES.gabled;
  const mid = s.wallHeight / 2;
  w.storey(b, 0, mid, look.walls, look.foot);
  w.storey(b, mid, s.wallHeight, look.upper);
  if ((look.upper === 'plaster' || look.upper === 'ochre') && !balcony && w.roll(74) < 0.55) timbers(w, b, mid, s.wallHeight);
  openings(w, { h, body: b, floor: 0, storey: 0, door: doorX('gabled', look.form, false), wide: true });
  openings(w, { h, body: b, floor: mid, storey: 1, wide: balcony });
  rustPatch(w, h, b);
}

/** How high a boarded storehouse's boards go, and its white frieze begins (m). */
const STOREHOUSE_BOARDS_M = 3.7;

/** A kura: thick walls, a boarded foot or boards all the way up to a white frieze, a heavy door and one small shuttered window. */
function storehouse(w: HouseWriter, h: House): void {
  const s = HOUSE_SHAPES.storehouse;
  const { look } = h;
  const b = body(s.width, s.depth);
  const white = look.form === 'kura' ? look.walls : look.upper;
  w.storey(b, 0, s.wallHeight, white, look.foot ?? look.walls, look.form === 'kura' ? 1.75 : STOREHOUSE_BOARDS_M);
  gableRoof(w, b, { finish: look.roof, wall: s.wallHeight, pitch: s.pitch, eaves: s.overhang, verge: 0.4, cap: [0.6, 0.45] }, 'plaster');
  const n = SIDE_NORMALS[0]!;
  const panel = (side: Side, a: number, y0: number, y1: number, half: number, out: number, paint: HousePaint): void => w.plain(FACE, [onSide(b, side, a - half, y0, out), onSide(b, side, a + half, y0, out), onSide(b, side, a + half, y1, out), onSide(b, side, a - half, y1, out)], paint, SIDE_NORMALS[side]!);
  panel(0, 0, 0.3, 2.35, 0.85, 0.14, 'white');
  panel(0, 0, 0.3, 2.2, 0.68, 0.21, 'woodDark');
  if (w.seen(n)) pent(w, w.far ? FACE : SOLID, b, 0, -1.2, 1.2, 2.85, 0.68, 0.27, look.roof);
  // A small window high in each gable, its shutters thrown open.
  if (w.far) return;
  // On the boarded one up in the white frieze, a dark line round the shutters to tell them from it: half in the boards they were two notches in them (#349).
  const boarded = look.form === 'board';
  const y = boarded ? STOREHOUSE_BOARDS_M + 0.22 : 3.3;
  for (const side of [1, 3] as const) {
    if (boarded) panel(side, 0, y - 0.11, y + 0.97, 0.94, 0.05, 'woodDark');
    panel(side, 0, y, y + 0.9, 0.36, boarded ? 0.13 : 0.07, 'woodDark');
    for (const t of [-1, 1]) panel(side, t * 0.62, y - 0.05, y + (boarded ? 0.91 : 0.95), 0.24, 0.12, 'white');
  }
}
