import {
  CROSSING_ROAD_LIFT_M,
  FIELD_TILE_M,
  LANDUSE_DITCH_RIM_M,
  LANDUSE_DITCH_WALL_M,
  LANDUSE_DITCH_WATER_M,
  LANDUSE_TRACK_TOP_M,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  NEAR_GROUND_OUTER,
} from '../config';
import type { ChunkDescription } from '../world/generate';
import { LANE_TOP_M, type LaneEdge, type LanePiece } from '../world/seaFront';
import { MAX_LAND_DITCHES_PER_CHUNK, MAX_LAND_ROADS_PER_CHUNK, type LandDitch, type LandRoad } from '../world/landuse';

/*
 * The land use's lanes, farm tracks and irrigation ditches (world/landuse.ts), drawn into the
 * middle band's ground (render/ChunkBuilder.ts, MiddleSlot): their quads follow the slot's
 * paddies and fields in the same dynamic mesh and the same ground material
 * (render/worldMaterials.ts), refilled per chunk, so they add no draw call and no program on
 * any preset. The ground strips are cut where they run (world/generate.ts), so nothing lies under
 * them and nothing fights their depth.
 *
 * - A lane (a crossing's road running on from the foot of its ramp, where the crossing layer's
 *   road ends: render/crossings.ts; and a hamlet's lanes: world/hamlets.ts) is the crossing
 *   road's asphalt, CROSSING_ROAD_LIFT_M up.
 * - A farm track is packed earth and gravel, LANDUSE_TRACK_TOP_M up, with its sides down to the
 *   ground; the shader draws its wheel ruts, the grass along its crown and its edges worn into
 *   the verge. A cross track comes in over the near band's grass from beyond the line's poles.
 * - A ditch is a concrete U-channel: rims LANDUSE_DITCH_RIM_M up and LANDUSE_DITCH_WALL_M thick,
 *   inner walls down to its water LANDUSE_DITCH_WATER_M below the ground (the paddies' water
 *   look), and an end wall where it stops. A cross track's ditch opens where the near band's
 *   grass ends (NEAR_GROUND_OUTER): nearer, it runs in a culvert under the grass, so nothing of
 *   it is drawn there.
 *
 * Every item is drawn where it lies in [0, length) (its whole extent is in the chunk, unclipped):
 * its tops are clipped to the chunk, and a face across the line at `x` (an end, a wall) is drawn
 * by the chunk that holds `x` (world/line.ts, ownsPoint), so neighbouring chunks meet at their
 * edge with no gap and no face twice. Faces turned away from the line (+lateral) are left out:
 * the camera is always nearer the line than any of them.
 */

/**
 * The ground material's `aKind` of each surface it draws (render/worldMaterials.ts): a paddy's
 * water, a dry field, a lane, a farm track, a ditch's concrete and its water, plain grass (the
 * verge, an orchard's floor), a paddy's raised levee (render/parcels.ts), a hamlet lot's bare
 * yard and its garden (world/hamlets.ts), and a forest's or a grove's floor (render/forests.ts).
 */
export const GROUND_KIND = { paddy: 0, field: 1, lane: 2, track: 3, concrete: 4, water: 5, grass: 6, levee: 7, yard: 8, garden: 9, forest: 10 } as const;
export type GroundKind = (typeof GROUND_KIND)[keyof typeof GROUND_KIND];

/** How far below the ground the sides of a road or ditch reach, under the strips round it (m). */
export const LAND_SKIRT_M = 0.06;

/** A lane's mouth reaches this far either side of the edge it opens (m), this far above the lane. */
const MOUTH_REACH_M = 0.25;
const MOUTH_LIFT_M = 0.012;

/** The most quads one road, and one ditch, is drawn with. */
export const QUADS_PER_ROAD = 6;
export const QUADS_PER_DITCH = 10;
/** The most quads a chunk's land use is drawn with. */
export const MAX_LAND_QUADS = MAX_LAND_ROADS_PER_CHUNK * QUADS_PER_ROAD + MAX_LAND_DITCHES_PER_CHUNK * QUADS_PER_DITCH;

/** The middle band's ground's vertex arrays, four vertices a quad (MiddleSlot's geometry). */
export interface GroundArrays {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly uv: Float32Array;
  /** Within the surface (m): a strip's levee frame; a road's across its width, then along it. */
  readonly local: Float32Array;
  /** The surface's size (m), in `local`'s frame. */
  readonly size: Float32Array;
  readonly kind: Float32Array;
  readonly shade: Float32Array;
}

/** A face's outward normal: up, or along ±x or ±lateral. */
type Facing = 'up' | '+x' | '-x' | '-lateral';

/**
 * Writes quads into a ground's arrays from quad `first` on, at most to `capacity` quads (more
 * are dropped). Allocates nothing per quad.
 */
export class GroundWriter {
  count: number;
  /** The quad the writer stops before: quads from it on are dropped. */
  capacity: number;
  constructor(
    private readonly a: GroundArrays,
    first: number,
    capacity: number,
  ) {
    this.count = first;
    this.capacity = capacity;
  }

  /**
   * One quad. A top (`up`) spans x0–x1 along the line and l0–l1 across it at height `y0` (= `y1`); a face
   * across the line (`±x`) stands at `x0`, from l0 to l1, from `y0` up to `y1`; a face along
   * the line (`-lateral`, turned towards it) stands at lateral `l0`, from x0 to x1, `y0` to `y1`.
   * `local` and `size` are the surface's own frame (see GroundArrays): its corners take `localU
   * + du · s` and `localV + dv · t`, where s and t run 0 → 1 along the quad's first and second
   * axes (along the line, then across it or up), or the other way round where `swap` is set.
   * A top may slope (render/parcels.ts): out from the line, `y0` at l0 to `y1` at l1, and along it,
   * where it rises by `rise0` at l0 and `rise1` at l1 from x0 to x1. Its normal stays up.
   */
  quad(
    facing: Facing,
    x0: number,
    x1: number,
    l0: number,
    l1: number,
    y0: number,
    y1: number,
    kind: GroundKind,
    shade: number,
    localU: number,
    localV: number,
    du: number,
    dv: number,
    sizeU: number,
    sizeV: number,
    swap = false,
    rise0 = 0,
    rise1 = 0,
  ): void {
    if (this.count >= this.capacity) return;
    const { position, normal, uv, local, size, kind: kinds, shade: shades } = this.a;
    const q = this.count++;
    // Corners (along the quad's first axis, second axis): (0,0) (1,0) (1,1) (0,1), turned so
    // that they run counter-clockwise seen from outside (from the normal's side).
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let c = 0; c < 4; c++) {
      const s = c === 1 || c === 2 ? 1 : 0;
      const t = c >= 2 ? 1 : 0;
      let x: number;
      let y: number;
      let l: number;
      let u: number;
      let w: number;
      // Which corner of the quad this vertex takes, so the winding faces out.
      const flip = facing === '-x';
      const ss = flip ? t : s;
      const tt = flip ? s : t;
      if (facing === 'up') {
        x = x0 + (x1 - x0) * ss;
        l = l0 + (l1 - l0) * tt;
        y = y0 + (y1 - y0) * tt + (rise0 + (rise1 - rise0) * tt) * ss;
        u = x / FIELD_TILE_M;
        w = l / FIELD_TILE_M;
        ny = 1;
      } else if (facing === '-lateral') {
        x = x0 + (x1 - x0) * ss;
        l = l0;
        y = y0 + (y1 - y0) * tt;
        u = x / FIELD_TILE_M;
        w = y / FIELD_TILE_M;
        nz = 1;
      } else {
        x = x0;
        l = l0 + (l1 - l0) * ss;
        y = y0 + (y1 - y0) * tt;
        u = l / FIELD_TILE_M;
        w = y / FIELD_TILE_M;
        nx = facing === '+x' ? 1 : -1;
      }
      const v = q * 4 + c;
      position[v * 3] = x;
      position[v * 3 + 1] = y;
      position[v * 3 + 2] = -l;
      normal[v * 3] = nx;
      normal[v * 3 + 1] = ny;
      normal[v * 3 + 2] = nz;
      uv[v * 2] = u;
      uv[v * 2 + 1] = w;
      local[v * 2] = localU + du * (swap ? tt : ss);
      local[v * 2 + 1] = localV + dv * (swap ? ss : tt);
      size[v * 2] = sizeU;
      size[v * 2 + 1] = sizeV;
      kinds[v] = kind;
      shades[v] = shade;
    }
  }

  /** A level top at height `y` over any four corners `[x, lateral]` in order round it, with their places in the surface's own frame. */
  top(corners: readonly (readonly [number, number])[], y: number, kind: GroundKind, shade: number, local: readonly (readonly [number, number])[], size: readonly [number, number]): void {
    if (this.count >= this.capacity) return;
    const a = this.a;
    const q = this.count++;
    // Counter-clockwise seen from above, whichever way they were given.
    let area = 0;
    corners.forEach(([x, l], i) => {
      const [nx, nl] = corners[(i + 1) % 4]!;
      area += x * nl - nx * l;
    });
    for (let c = 0; c < 4; c++) {
      const i = area > 0 ? c : (4 - c) % 4;
      const v = q * 4 + c;
      const [x, l] = corners[i]!;
      a.position.set([x, y, -l], v * 3);
      a.normal.set([0, 1, 0], v * 3);
      a.uv.set([x / FIELD_TILE_M, l / FIELD_TILE_M], v * 2);
      a.local.set(local[i]!, v * 2);
      a.size.set(size, v * 2);
      a.kind[v] = kind;
      a.shade[v] = shade;
    }
  }
}

/** A top between two cross-sections of a lane that may turn: `m0` and `m1` how far along it they lie. */
function writeRibbon(w: GroundWriter, from: LaneEdge, to: LaneEdge, y: number, kind: GroundKind, shade: number, width: number): void {
  w.top([[from.x1, from.lateral1], [to.x1, to.lateral1], [to.x0, to.lateral0], [from.x0, from.lateral0]], y, kind, shade, [[0, from.at], [0, to.at], [width, to.at], [width, from.at]], [width, 1e4]);
}

/** A lane by the sea (world/seaFront.ts), and the white line along its far edge where it is paved. */
function writeSeaLane(w: GroundWriter, { from, to }: LanePiece): void {
  const width = Math.hypot(from.x1 - from.x0, from.lateral1 - from.lateral0);
  writeRibbon(w, from, to, LANE_TOP_M, from.track || to.track ? GROUND_KIND.track : GROUND_KIND.lane, ROAD_ALONG_SHADE, width);
  if (from.track || to.track) return;
  const strip = (e: LaneEdge): LaneEdge => {
    const at = (t: number): [number, number] => [e.x0 + (e.x1 - e.x0) * t, e.lateral0 + (e.lateral1 - e.lateral0) * t];
    const [[x0, lateral0], [x1, lateral1]] = [at(0.05), at(0.09)];
    return { x0, lateral0, x1, lateral1, at: e.at, track: false };
  };
  writeRibbon(w, strip(from), strip(to), LANE_TOP_M + 0.012, GROUND_KIND.concrete, 1.6, 0.2);
}

/** A road's surface height above the ground (m). */
export function roadTop(road: LandRoad): number {
  return road.kind === 'lane' ? CROSSING_ROAD_LIFT_M : LANDUSE_TRACK_TOP_M;
}

/** Whether a face across the line at chunk-local `x` is the chunk's to draw (world/line.ts, ownsPoint). */
const owns = (length: number, x: number): boolean => x >= 0 && x < length;

/** A road's `aShade`: which way it runs, so the shader knows which way its ruts' sides lean. */
export const ROAD_ACROSS_SHADE = 0;
export const ROAD_ALONG_SHADE = 1;
/** And one that comes in across the line adds to its shade how dry the railway's verge is there (0-1), by this much of it: its near end is worn into that. */
export const ROAD_DRY_SHADE = 0.4;

/**
 * A road: its top (its width across `local.x`, so the shader finds its edges, ruts and crown),
 * its side turned towards the line and its ends. A crossing's lane's side at the ramp's foot is under the
 * crossing's ramp, and a road's far side faces away from the line: neither is drawn.
 */
function writeRoad(w: GroundWriter, r: LandRoad, length: number, dry = 0): void {
  const x0 = Math.max(r.x0, 0);
  const x1 = Math.min(r.x1, length);
  if (x1 <= x0) return;
  const top = roadTop(r);
  const kind = r.kind === 'lane' ? GROUND_KIND.lane : GROUND_KIND.track;
  const dx = r.x1 - r.x0;
  const dl = r.lateral1 - r.lateral0;
  const shade = r.axis === 'across' ? ROAD_ACROSS_SHADE + (r.kind === 'track' ? ROAD_DRY_SHADE * dry : 0) : ROAD_ALONG_SHADE;
  if (r.axis === 'across') {
    // Across its width along the line, along it across the line.
    w.quad('up', x0, x1, r.lateral0, r.lateral1, top, top, kind, shade, x0 - r.x0, 0, x1 - x0, dl, dx, dl);
    if (r.crossing === null) w.quad('-lateral', x0, x1, r.lateral0, r.lateral0, -LAND_SKIRT_M, top, kind, shade, 0, 0, 0, 0, dx, dl);
  } else {
    // Along the line: `local.x` runs across its width (lateral), `local.y` along it.
    w.quad('up', x0, x1, r.lateral0, r.lateral1, top, top, kind, shade, 0, x0 - r.x0, dl, x1 - x0, dl, dx, true);
    w.quad('-lateral', x0, x1, r.lateral0, r.lateral0, -LAND_SKIRT_M, top, kind, shade, 0, 0, 0, 0, dl, dx);
  }
  // A hamlet's lane opens into the roads it meets: asphalt over their edge line at its mouths.
  if (r.kind === 'lane' && r.crossing === null) {
    const mouth = (a0: number, a1: number, l0: number, l1: number): void => {
      const c0 = Math.max(a0, 0);
      const c1 = Math.min(a1, length);
      if (c1 > c0) w.quad('up', c0, c1, l0, l1, top + MOUTH_LIFT_M, top + MOUTH_LIFT_M, kind, shade, 1, 1, 0, 0, 100, 100);
    };
    if (r.axis === 'along') {
      mouth(r.x0 - MOUTH_REACH_M, r.x0 + MOUTH_REACH_M, r.lateral0, r.lateral1);
      mouth(r.x1 - MOUTH_REACH_M, r.x1 + MOUTH_REACH_M, r.lateral0, r.lateral1);
    } else {
      if (r.lateral0 >= MIDDLE_BAND_MIN) mouth(r.x0, r.x1, r.lateral0 - MOUTH_REACH_M, r.lateral0 + MOUTH_REACH_M);
      if (r.lateral1 < MIDDLE_BAND_MAX) mouth(r.x0, r.x1, r.lateral1 - MOUTH_REACH_M, r.lateral1 + MOUTH_REACH_M);
    }
  }
  if (owns(length, r.x0)) w.quad('-x', r.x0, r.x0, r.lateral0, r.lateral1, -LAND_SKIRT_M, top, kind, shade, 0, 0, 0, 0, 0, 0);
  if (owns(length, r.x1)) w.quad('+x', r.x1, r.x1, r.lateral0, r.lateral1, -LAND_SKIRT_M, top, kind, shade, 0, 0, 0, 0, 0, 0);
}

export const DITCH_RIM_SHADE = 1;
export const DITCH_WALL_SHADE = 0;

/**
 * A ditch: a concrete U-channel with its water. Along the line: its near rim's outer face, both
 * rims, the water, the far inner wall and the end walls. Across the line, from where it comes
 * out of its culvert under the near band's grass: the grassy bank over the culvert's mouth (its
 * top and its face), both rims with their outer faces and inner walls, the water and its far
 * end's inner wall.
 */
function writeDitch(w: GroundWriter, d: LandDitch, length: number, dry = 0): void {
  const x0 = Math.max(d.x0, 0);
  const x1 = Math.min(d.x1, length);
  if (x1 <= x0) return;
  const t = LANDUSE_DITCH_WALL_M;
  const rim = LANDUSE_DITCH_RIM_M;
  const water = -LANDUSE_DITCH_WATER_M;
  const skirt = -LAND_SKIRT_M;
  const concrete = GROUND_KIND.concrete;
  const top = (a0: number, a1: number, b0: number, b1: number, y: number, kind: GroundKind, shade: number): void => {
    const c0 = Math.max(a0, x0);
    const c1 = Math.min(a1, x1);
    if (c1 > c0 && b1 > b0) w.quad('up', c0, c1, b0, b1, y, y, kind, shade, 0, 0, 0, 0, 0, 0);
  };
  const wallX = (x: number, facing: '+x' | '-x', b0: number, b1: number, y0: number, shade: number): void => {
    if (owns(length, x) && b1 > b0) w.quad(facing, x, x, b0, b1, y0, rim, concrete, shade, 0, 0, 0, 0, 0, 0);
  };
  const wallL = (l: number, y0: number, shade: number, kind: GroundKind = concrete): void => {
    w.quad('-lateral', x0, x1, l, l, y0, rim, kind, shade, 0, 0, 0, 0, 0, 0);
  };
  if (d.axis === 'along') {
    wallL(d.lateral0, skirt, DITCH_WALL_SHADE);
    top(d.x0, d.x1, d.lateral0, d.lateral0 + t, rim, concrete, DITCH_RIM_SHADE);
    top(d.x0, d.x1, d.lateral0 + t, d.lateral1 - t, water, GROUND_KIND.water, 0.5);
    wallL(d.lateral1 - t, water, DITCH_WALL_SHADE);
    top(d.x0, d.x1, d.lateral1 - t, d.lateral1, rim, concrete, DITCH_RIM_SHADE);
    // Its ends: the outer face, and the inner wall the channel stops at.
    wallX(d.x0, '-x', d.lateral0, d.lateral1, skirt, DITCH_WALL_SHADE);
    wallX(d.x0, '+x', d.lateral0 + t, d.lateral1 - t, water, DITCH_WALL_SHADE);
    wallX(d.x1, '+x', d.lateral0, d.lateral1, skirt, DITCH_WALL_SHADE);
    wallX(d.x1, '-x', d.lateral0 + t, d.lateral1 - t, water, DITCH_WALL_SHADE);
    return;
  }
  // Across the line: out of its culvert under the near band's grass, through a grassy bank (the
  // verge's own, as a farm track beside it has it at its very edge), then open.
  const open = Math.max(NEAR_GROUND_OUTER, d.lateral0);
  if (open + 2 * t >= d.lateral1) return;
  const inner = open + t;
  top(d.x0, d.x1, open, inner, rim, GROUND_KIND.track, ROAD_ACROSS_SHADE + ROAD_DRY_SHADE * dry);
  wallL(open, skirt, ROAD_ACROSS_SHADE + ROAD_DRY_SHADE * dry, GROUND_KIND.track);
  top(d.x0, d.x0 + t, inner, d.lateral1, rim, concrete, DITCH_RIM_SHADE);
  top(d.x1 - t, d.x1, inner, d.lateral1, rim, concrete, DITCH_RIM_SHADE);
  top(d.x0 + t, d.x1 - t, inner, d.lateral1, water, GROUND_KIND.water, 0.5);
  wallX(d.x0, '-x', open, d.lateral1, skirt, DITCH_WALL_SHADE);
  wallX(d.x0 + t, '+x', inner, d.lateral1, water, DITCH_WALL_SHADE);
  wallX(d.x1 - t, '-x', inner, d.lateral1, water, DITCH_WALL_SHADE);
  wallX(d.x1, '+x', open, d.lateral1, skirt, DITCH_WALL_SHADE);
  // The far end's inner wall, turned to the line, between the inner walls.
  const e0 = Math.max(d.x0 + t, x0);
  const e1 = Math.min(d.x1 - t, x1);
  if (e1 > e0) w.quad('-lateral', e0, e1, d.lateral1, d.lateral1, water, rim, concrete, DITCH_WALL_SHADE, 0, 0, 0, 0, 0, 0);
}

/**
 * Write a chunk's lanes, farm tracks and ditches into a ground's arrays from the writer's
 * current quad on (world/landuse.ts; chunk.middle.roads and .ditches).
 */
export function writeLandUse(w: GroundWriter, chunk: ChunkDescription): void {
  // How dry the railway's verge is where a track or a ditch comes in over it.
  const samples = chunk.near.embankment;
  const dryAt = (x: number): number => samples[Math.min(Math.max(Math.round((x / chunk.length) * (samples.length - 1)), 0), samples.length - 1)]?.dry ?? 0;
  for (const r of chunk.middle.roads) writeRoad(w, r, chunk.length, r.axis === 'across' ? dryAt((r.x0 + r.x1) / 2) : 0);
  for (const d of chunk.middle.ditches) writeDitch(w, d, chunk.length, d.axis === 'across' ? dryAt((d.x0 + d.x1) / 2) : 0);
  for (const piece of chunk.middle.seaLanes) writeSeaLane(w, piece);
}
