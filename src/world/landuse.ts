import {
  BIOME_TRANSITION_M,
  CLEARING,
  COAST_LAND_STEP_M,
  CROSSING_RAMP_RUN_M,
  CROSSING_ROAD_LIFT_M,
  FIELD_GROVE,
  EMBANKMENT_CREST_HALF_WIDTH,
  HAMLET_LOT_MIN_DEPTH_M,
  HOUSE_LOT_M,
  LANDUSE_BLOCK_JITTER,
  LANDUSE_BLOCK_M,
  LANDUSE_CORRIDOR_MIN_M,
  LANDUSE_DITCH_DEPTH_M,
  LANDUSE_DITCH_RIM_M,
  LANDUSE_DITCH_WIDTH_M,
  LANDUSE_FARM_PARCEL_DEPTH_M,
  LANDUSE_FRONT_SETBACK_M,
  LANDUSE_FRONT_TURN_DEG,
  LANDUSE_ORCHARD_SHARE,
  LANDUSE_PARALLEL_TRACK_SHARE,
  LANDUSE_PARCEL_MIN_DEPTH_M,
  LANDUSE_PARCEL_MIN_LENGTH_M,
  LANDUSE_ROW_EDGE_JITTER_M,
  LANDUSE_ROW_EDGES,
  LANDUSE_SNAP_M,
  LANDUSE_TRACK_INNER_M,
  LANDUSE_TRACK_TOP_M,
  LANDUSE_TRACK_WIDTH_M,
  LANDUSE_VERGE,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  PADDY_SHARE,
  STATION_YARD_LATERAL_M,
  TUNNEL_HILL_OUTER,
  VILLAGE_FEATURE_CLEARANCE_M,
  type HamletCharacter,
} from '../config';
import { hash01 } from '../sim/random';
import { BIOMES, biomeWeights, emptyWeights, segmentIndexAt, segmentStart, segmentStretches, type Biome, type BiomeWeights } from './biomes';
import { landReach } from './coast';
import { FARM_LOT_IDS, farmLots, fieldBanks, type FarmLot } from './farmland';
import { cutGrove, wantsGrove, type FieldGrove } from './fieldGrove';
import type { FootprintSource } from './gauge';
import { hamletCharacter } from './hamletCharacter';
import { furnishLot, layoutZone, lotCorner, wantsSpines, type HamletLot, type HamletZone } from './hamlets';
import { featuresIn, segmentFeatures, type CrossingFeature, type LineFeature } from './line';
import { freezeAll, memoBySegment } from './memo';
import { layoutShrine, shrineLot, type ShrinePrecinct } from './shrine';
import { TUNNEL_HILL_REACH, tunnelHillReach } from './tunnel';

/*
 * Land use: how the middle band is laid out before anything stands on it (PLAN §9, "The
 * place"): roads, farm tracks, irrigation ditches and the parcels between them. Pure functions
 * of (seed, world position), no Three.js; every item is a plain, JSON-able rectangle along the
 * line (`x`) and across it (`lateral`), from MIDDLE_BAND_MIN out to MIDDLE_BAND_MAX.
 *
 * The layout is made per line segment (world/biomes.ts) from hash(seed, segment), memoised, and
 * frozen. A segment's land runs from its boundary cross track to the next segment's: the
 * segment's start, or a crossing's road when one has its centre within LANDUSE_SNAP_M of it.
 *
 * - Lanes. Every crossing's road runs on as a lane from the foot of its ramp off the embankment
 *   out to MIDDLE_BAND_MAX, and is a block boundary. A hamlet has lanes of its own (below).
 * - Cross tracks. Between the lanes and the segment's boundaries, farm tracks perpendicular to
 *   the line cut the land into blocks about LANDUSE_BLOCK_M long, their spacing hashed. Each
 *   comes in from the railway's land, LANDUSE_TRACK_INNER_M out (beyond the poles, over the near
 *   band's grass, and through a station's yard), and runs out to MIDDLE_BAND_MAX or to where the
 *   land ends (a tunnel's hill, the shore). A parallel track runs from cross track to cross track
 *   or to where the land ends. So no track ends in a field (world/landuse.test.ts). A cross
 *   track between two blocks that are a hamlet all the way out is paved as one of its lanes.
 * - Rows and parallel tracks. Across the line, each block has three rows, meeting near the
 *   ground rows' edges (LANDUSE_ROW_EDGES, hashed per block). Along a row edge, a farm track
 *   parallel to the line runs the block's length from cross track to cross track where the block
 *   calls for one (LANDUSE_PARALLEL_TRACK_SHARE, and a row beside it is farmland), or where a
 *   hamlet's lanes are to meet one there.
 * - Ditches. An irrigation ditch runs beside every farm track: a cross track feeds the block
 *   after it (+x), and the block before it too where that block's other boundary is a lane; a
 *   parallel track feeds the farmland row beside it. Where a parallel track meets a cross
 *   track, it runs over the cross track's ditch (a culvert), so tracks join. Beside a hamlet's
 *   rows a cross track's ditch is piped (absent), so its lots come up to the track.
 * - Parcels. Each row of a block is one parcel, or, for farmland, a few about
 *   LANDUSE_FARM_PARCEL_DEPTH_M deep. Its kind comes from a biome drawn by the weights at its
 *   centre. Paddies or a river valley give a paddy block (PADDY_SHARE) or a dry field, and the
 *   coast a dry field. A village gives a hamlet's land, below. Forest or mountain give forest, or an
 *   orchard or a grove where open land's weight is above 0 there (the woods' edge), and here and
 *   there in the depth of the woods a clearing of paddies and fields, farm and all (CLEARING). A paddy
 *   block must border a road or track and a ditch; one that doesn't (cut off by an exclusion,
 *   or between two lanes) is a dry field instead.
 *
 * - Hamlets. A block's neighbouring hamlet rows are laid out together with lanes and lots
 *   (world/hamlets.ts): each lot is a hamlet parcel with one side on a road, and records what
 *   later work needs (LandParcel.lot: the road and the side it fronts, its entrance, yard and
 *   garden). A lot is kept only whole, clear of the exclusions, and where the village weight is
 *   above 0; what is left of the hamlet's land is hamlet parcels without a lot. One lot of each
 *   village stretch, where one is big enough, is its shrine grove instead (world/shrine.ts,
 *   LandParcel.shrine).
 *
 * - A shrine's grove (world/fieldGrove.ts). One block of a segment's farmland, among those with room, gives the end of its middle
 *   row to one great clump of old trees on a walled rise.
 *
 * - Verge plots. Now and then the end of a paddy block or dry field at its block's corner, where it
 *   lies along the road after it (+x: no ditch between), is left in rough grass as a parcel of its
 *   own (LANDUSE_VERGE): the place of a farm shed, a marker stone or a tree by the road
 *   (world/props.ts), so none of them stands on a field.
 *
 * Exclusions: nothing of the layout but the crossings' lanes lies where village content keeps out today
 * (world/villages.ts, clearOfFeatures, with VILLAGE_FEATURE_CLEARANCE_M): a bridge's river valley
 * and a tunnel's hill (its flanks reaching further the further out an item reaches), a station's
 * yard within STATION_YARD_LATERAL_M (roads pass it), and beyond the coast's landReachOver. Each item is cut
 * against them on its own box, and pieces left shorter than a parcel's or a track's minimum are
 * dropped, so the land an exclusion takes is rounded out by at most an item's size.
 *
 * Within the layout, no two items overlap, and outside the exclusions they cover the band.
 * Each item's `x0`/`x1` is its whole extent; a chunk holds every item that overlaps it, in
 * chunk-local metres and unclipped (draw what lies in [0, length)), so neighbouring chunks
 * agree at their edges.
 */

export const PARCEL_KINDS = ['paddy', 'field', 'orchard', 'grove', 'hamlet', 'forest', 'verge', 'farm', 'bank'] as const;
/** What covers a parcel: a paddy block, a dry field, an orchard, a grove, a hamlet's land, forest, a grassy plot by a road, a farmstead's or greenhouses' land out in the fields, or a grassy bank along a field's edge. */
export type ParcelKind = (typeof PARCEL_KINDS)[number];
export const ROAD_KINDS = ['lane', 'track'] as const;
/** A paved lane (a crossing's road running on, or a hamlet's: world/hamlets.ts) or an earth farm track. */
export type RoadKind = (typeof ROAD_KINDS)[number];
/** Which way a road or ditch runs: across the line (out from it) or along it. */
export type LandAxis = 'across' | 'along';

/** An axis-aligned rectangle of land: along the line from `x0` to `x1`, across it from `lateral0` to `lateral1` (m). */
export interface LandBox {
  x0: number;
  x1: number;
  lateral0: number;
  lateral1: number;
}

interface LandRect extends LandBox {
  /** Unique along the line for a seed, and stable: `segment · LAND_ID_STRIDE + n`. */
  id: number;
}

export interface LandRoad extends LandRect {
  kind: RoadKind;
  axis: LandAxis;
  /** The crossing's feature id (world/line.ts) for a crossing's lane, else null (a farm track, or a hamlet's lane). */
  crossing: number | null;
}

export interface LandDitch extends LandRect {
  kind: 'ditch';
  axis: LandAxis;
  /** The id of the farm track it runs beside. */
  track: number;
}

export interface LandParcel extends LandRect {
  kind: ParcelKind;
  /** A hamlet's lot, which this parcel is the whole of: the road it fronts, its entrance, yard and garden (world/hamlets.ts). */
  lot?: HamletLot;
  /** A hamlet's shrine grove, which this parcel is the whole of, in place of a lot (world/shrine.ts). */
  shrine?: ShrinePrecinct;
  /** What a verge plot lies by (every `verge` parcel has it). */
  plot?: VergePlot;
  /** What a farm's land holds (every `farm` parcel has it: world/farmland.ts). */
  farm?: FarmLot;
  /** A shrine's grove out in the fields, which this `grove` parcel is the whole of (world/fieldGrove.ts). */
  sacred?: FieldGrove;
}

/** The roads a verge plot lies by: the one along its +x side, and the farm track meeting that one at the plot's near or far end, if any does. */
export interface VergePlot {
  road: number;
  junction: '-lateral' | '+lateral' | null;
}

export type LandItem = LandRoad | LandDitch | LandParcel;

/** A stretch of land use: its roads (lanes and farm tracks), ditches and parcels. */
export interface LandUse {
  roads: LandRoad[];
  ditches: LandDitch[];
  parcels: LandParcel[];
}

/** Item ids per segment: more than a segment can hold (checked as it is laid out). */
export const LAND_ID_STRIDE = 8192;

/** A parcel's own variation in [0, 1), for colour and texture offsets. */
export const parcelShade = (seed: number, id: number): number => hash01(seed, id, SALT_PARCEL_SHADE);

/** The character of the hamlet a lot lies in, by its id. */
export const lotCharacter = (seed: number, lot: number): HamletCharacter => hamletCharacter(seed, Math.floor(lot / LAND_ID_STRIDE));

/**
 * Pool sizes: the most roads, ditches and parcels one chunk holds. The shares produce far fewer
 * (at most 17 roads, 18 ditches and 77 parcels over 300 seeds × 300 chunks, the most in a hamlet's core, whose every lot is a parcel), so the pools are
 * sized from those with headroom; world/landuse.test.ts checks a sample stays within 80% of
 * them. A chunk beyond a pool would drop its extra items when drawn, not fail.
 */
export const MAX_LAND_ROADS_PER_CHUNK = 24;
export const MAX_LAND_DITCHES_PER_CHUNK = 28;
export const MAX_LAND_PARCELS_PER_CHUNK = 112;

/** Where a crossing's lane starts across the line: the foot of its ramp off the embankment (m). */
export const LANE_INNER = EMBANKMENT_CREST_HALF_WIDTH + CROSSING_RAMP_RUN_M;

const SALT_PARCEL_SHADE = 0x4901;
const SALT_BLOCK = 0xd001;
const SALT_ROW_EDGE = 0xd101;
const SALT_PARALLEL = 0xd201;
const SALT_PARALLEL_SIDE = 0xd301;
const SALT_ROW_BIOME = 0xd401;
const SALT_SPLIT = 0xd501;
const SALT_FARM = 0xd601;
const SALT_WOODS = 0xd701;
const SALT_VERGE = 0xd801;
const SALT_CLEARING = 0xd901;
const SALT_SITE = 0xda01;

const TRACK = LANDUSE_TRACK_WIDTH_M;
const DITCH = LANDUSE_DITCH_WIDTH_M;
/** A parallel track and its ditch, across the line (m). */
const CORRIDOR = TRACK + DITCH;
/** Shared edges are compared within this (m). */
const EPS = 1e-6;
/** Rows across a block. */
const ROWS = LANDUSE_ROW_EDGES.length + 1;
/** How far beyond a segment's land the features that can cut it lie (m): a tunnel hill's reach and the clearance. */
const FEATURE_MARGIN = TUNNEL_HILL_REACH + VILLAGE_FEATURE_CLEARANCE_M + 1;
/** How far a segment's items reach beyond its nominal boundaries (m): the snap and a lane's half-width. */
const SEGMENT_REACH = LANDUSE_SNAP_M + 10;

/** One block boundary across the line: a crossing's lane or a cross track, with its surface along the line. */
interface Boundary {
  centre: number;
  crossing: CrossingFeature | null;
  x0: number;
  x1: number;
}

function crossingCentre(f: CrossingFeature): number {
  return (f.roadStart + f.roadEnd) / 2;
}

function boundaryAt(centre: number, crossing: CrossingFeature | null): Boundary {
  if (crossing) return { centre, crossing, x0: crossing.roadStart, x1: crossing.roadEnd };
  return { centre, crossing: null, x0: centre - TRACK / 2, x1: centre + TRACK / 2 };
}

/**
 * The boundary where segment `k`'s land starts: a cross track at the segment's start, or the
 * lane of a crossing (of segment k − 1 or k) whose centre lies within LANDUSE_SNAP_M of it.
 */
function landBoundary(seed: number, k: number): Boundary {
  const at = segmentStart(seed, k);
  let best: CrossingFeature | null = null;
  let gap = LANDUSE_SNAP_M;
  for (const s of [k - 1, k]) {
    for (const f of segmentFeatures(seed, s)) {
      if (f.kind !== 'crossing') continue;
      const d = Math.abs(crossingCentre(f) - at);
      if (d < gap) {
        best = f;
        gap = d;
      }
    }
  }
  return boundaryAt(best ? crossingCentre(best) : at, best);
}

/** A coast stretch near a segment's land, with the land reach in its core. */
interface CoastStretch {
  start: number;
  end: number;
  core: number;
}

/** The coast stretches whose sea can come into segment `k`'s land: its own, and one opening the next segment. */
function coastStretches(seed: number, k: number): CoastStretch[] {
  const near = [...segmentStretches(seed, k), segmentStretches(seed, k + 1)[0]];
  const out: CoastStretch[] = [];
  for (const s of near) if (s?.biome === 'coast') out.push({ start: s.start, end: s.end, core: landReach(seed, (s.start + s.end) / 2) });
  return out;
}

/** Half a biome transition (m): a stretch's weight blends with its neighbour's within this of their boundary. */
const HALF_TRANSITION = BIOME_TRANSITION_M / 2;

/**
 * What cuts a segment's land: the line's features but crossings (as clearOfFeatures in
 * world/villages.ts treats them), and the coast's landReach.
 */
class Exclusions {
  private readonly features: readonly LineFeature[];
  private readonly firstStep: number;
  /** landReach on the COAST_LAND_STEP_M grid through the coast's transitions, as computed. */
  private readonly reach: Float64Array | null;

  constructor(
    private readonly seed: number,
    features: readonly LineFeature[],
    from: number,
    to: number,
    private readonly coast: readonly CoastStretch[],
  ) {
    this.features = features.filter((f) => f.kind !== 'crossing');
    this.firstStep = Math.floor(from / COAST_LAND_STEP_M);
    this.reach = coast.length > 0 ? new Float64Array(Math.ceil(to / COAST_LAND_STEP_M) - this.firstStep + 1).fill(Number.NaN) : null;
  }

  /**
   * landReach at `x` (world/coast.ts): Infinity where no coast weight reaches, the core's reach
   * where the coast's weight is 1, and computed only through its transitions (cached on grid
   * point `m` when given). The weights are exactly 0 and 1 there (world/biomes.ts), so this is
   * landReach exactly.
   */
  private reachAt(x: number, m?: number): number {
    for (const s of this.coast) {
      if (x <= s.start - HALF_TRANSITION || x >= s.end + HALF_TRANSITION) continue;
      if (x >= s.start + HALF_TRANSITION && x <= s.end - HALF_TRANSITION) return s.core;
      const i = m === undefined ? -1 : m - this.firstStep;
      if (!this.reach || i < 0 || i >= this.reach.length) return landReach(this.seed, x);
      let r = this.reach[i] as number;
      if (Number.isNaN(r)) {
        r = landReach(this.seed, x);
        this.reach[i] = r;
      }
      return r;
    }
    return Infinity;
  }

  /** landReach over [x0, x1] where it is the same all along: no coast weight there, or a coast core; else null. */
  private steadyReach(x0: number, x1: number): number | null {
    let r = Infinity;
    for (const s of this.coast) {
      if (x1 <= s.start - HALF_TRANSITION || x0 >= s.end + HALF_TRANSITION) continue;
      if (x0 >= s.start + HALF_TRANSITION && x1 <= s.end - HALF_TRANSITION) r = s.core;
      else return null;
    }
    return r;
  }

  /** landReachOver(x0, x1) (world/coast.ts). */
  reachOver(x0: number, x1: number): number {
    const steady = this.steadyReach(x0, x1);
    if (steady !== null) return steady;
    let r = Math.min(this.reachAt(x0), this.reachAt(x1));
    for (let m = Math.ceil(x0 / COAST_LAND_STEP_M); m * COAST_LAND_STEP_M < x1; m++) r = Math.min(r, this.reachAt(m * COAST_LAND_STEP_M, m));
    return r;
  }

  /**
   * The open intervals along the line a box across [lateral0, lateral1] must keep out of, as
   * clearOfFeatures has them; a station's yard only where `yards` is set.
   */
  private blocked(lateral0: number, lateral1: number, yards = true): [number, number][] {
    const out: [number, number][] = [];
    for (const f of this.features) {
      if (f.kind === 'station' && (!yards || lateral0 >= STATION_YARD_LATERAL_M)) continue;
      const reach = f.kind === 'tunnel' && lateral0 < TUNNEL_HILL_OUTER ? tunnelHillReach(Math.min(lateral1, TUNNEL_HILL_OUTER)) : 0;
      out.push([f.start - reach - VILLAGE_FEATURE_CLEARANCE_M, f.end + reach + VILLAGE_FEATURE_CLEARANCE_M]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }

  /** Whether a box is clear of every feature's exclusion (the coast aside; a station's yard only where `yards` is set). */
  clear(x0: number, x1: number, lateral0: number, lateral1: number, yards = true): boolean {
    for (const [a, b] of this.blocked(lateral0, lateral1, yards)) if (x1 > a && x0 < b) return false;
    return true;
  }

  /**
   * The pieces of [x0, x1] where a box across [lateral0, lateral1] is clear of every exclusion,
   * the coast's included (landReachOver over the piece at least `lateral1`; a station's yard
   * only where `yards` is set), each at least `minLength` long.
   */
  pieces(x0: number, x1: number, lateral0: number, lateral1: number, minLength: number, yards = true): [number, number][] {
    const free: [number, number][] = [];
    let from = x0;
    for (const [a, b] of this.blocked(lateral0, lateral1, yards)) {
      if (b <= from) continue;
      if (a >= x1) break;
      if (a > from) free.push([from, a]);
      from = Math.max(from, b);
    }
    if (from < x1) free.push([from, x1]);
    const out: [number, number][] = [];
    for (const [a, b] of free) {
      if (this.reach) this.landward(a, b, lateral1, minLength, out);
      else if (b - a >= minLength) out.push([a, b]);
    }
    return out;
  }

  /**
   * The pieces of [x0, x1] whose landReachOver is at least `limit`: runs of grid points (and
   * ends) where landReach is, ending at the last such point before one where it is not.
   */
  private landward(x0: number, x1: number, limit: number, minLength: number, out: [number, number][]): void {
    const close = (a: number, b: number): void => {
      if (b - a >= minLength) out.push([a, b]);
    };
    const steady = this.steadyReach(x0, x1);
    if (steady !== null) {
      if (steady >= limit) close(x0, x1);
      return;
    }
    let run: number | null = this.reachAt(x0) >= limit ? x0 : null;
    let last = x0;
    for (let m = Math.ceil(x0 / COAST_LAND_STEP_M); m * COAST_LAND_STEP_M < x1; m++) {
      const g = m * COAST_LAND_STEP_M;
      if (this.reachAt(g, m) >= limit) {
        if (run === null) run = g;
        last = g;
      } else if (run !== null) {
        close(run, last);
        run = null;
      }
    }
    if (run !== null) close(run, this.reachAt(x1) >= limit ? x1 : last);
  }
}

/**
 * The lateral span a cross track and its ditches (the box `x0`–`x1` along the line) keep across
 * the line: from LANDUSE_TRACK_INNER_M, beyond the line's poles (through a station's yard, open
 * ground behind its platform), out to MIDDLE_BAND_MAX or as far as the exclusions let it; null
 * where its near part is not clear, or it would reach less than LANDUSE_CORRIDOR_MIN_M into the
 * band. So it never starts in a field: it comes in from the railway's land. Its ditches keep to
 * the band, from MIDDLE_BAND_MIN (drawn open from NEAR_GROUND_OUTER: render/roads.ts).
 */
function crossSpan(ex: Exclusions, x0: number, x1: number): [number, number] | null {
  const lo = LANDUSE_TRACK_INNER_M;
  const least = MIDDLE_BAND_MIN + LANDUSE_CORRIDOR_MIN_M;
  if (!ex.clear(x0, x1, lo, least, false)) return null;
  let hi = Math.min(MIDDLE_BAND_MAX, ex.reachOver(x0, x1));
  if (hi < least) return null;
  if (!ex.clear(x0, x1, lo, hi, false)) {
    // A tunnel's flank reaches further the further out: find how far out the track stays clear.
    let good = least;
    let bad = hi;
    for (let i = 0; i < 40; i++) {
      const mid = (good + bad) / 2;
      if (ex.clear(x0, x1, lo, mid, false)) good = mid;
      else bad = mid;
    }
    hi = good;
  }
  return [lo, hi];
}

/** The block boundaries of segment `k`'s land, from its own boundary to the next segment's, in order. */
function boundariesOf(seed: number, k: number, first: Boundary, last: Boundary, features: readonly LineFeature[]): Boundary[] {
  const anchors: Boundary[] = [first];
  for (const f of features) {
    if (f.kind !== 'crossing') continue;
    const c = crossingCentre(f);
    if (c > first.centre && c < last.centre) anchors.push(boundaryAt(c, f));
  }
  anchors.push(last);
  const out: Boundary[] = [];
  let serial = 0;
  for (let i = 0; i + 1 < anchors.length; i++) {
    const a = anchors[i] as Boundary;
    const b = anchors[i + 1] as Boundary;
    out.push(a);
    const gap = b.centre - a.centre;
    const n = Math.max(1, Math.round(gap / LANDUSE_BLOCK_M));
    for (let j = 1; j < n; j++) {
      const jitter = (hash01(seed, k * LAND_ID_STRIDE + serial++, SALT_BLOCK) * 2 - 1) * LANDUSE_BLOCK_JITTER;
      out.push(boundaryAt(a.centre + (gap * (j + jitter)) / n, null));
    }
  }
  out.push(last);
  return out;
}

/** What a row of a block is given to, from the biome drawn there. */
type RowUse = 'farm' | 'dry' | 'hamlet' | 'woods';

const weights = emptyWeights();

/** A biome drawn by `weights` with `r` in [0, 1). */
function drawBiome(w: BiomeWeights, r: number): Biome {
  let biome: Biome = 'paddies';
  for (const b of BIOMES) {
    if (w[b] <= 0) continue;
    biome = b;
    r -= w[b];
    if (r < 0) break;
  }
  return biome;
}

/** Whether the village biome weighs above 0 at world distance `x`: lots are laid only where it does. */
function villagePresent(seed: number, x: number): boolean {
  return biomeWeights(seed, x, weights).village > 0;
}

function rowUse(biome: Biome): RowUse {
  switch (biome) {
    case 'paddies':
    case 'river':
      return 'farm';
    case 'coast':
      return 'dry';
    case 'village':
      return 'hamlet';
    case 'forest':
    case 'mountain':
      return 'woods';
  }
}

/** Whether two rectangles share an edge, along a positive length. */
function borders(a: LandBox, b: LandBox): boolean {
  const alongX = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const alongL = Math.min(a.lateral1, b.lateral1) - Math.max(a.lateral0, b.lateral0);
  const touchX = Math.abs(a.x1 - b.x0) <= EPS || Math.abs(b.x1 - a.x0) <= EPS;
  const touchL = Math.abs(a.lateral1 - b.lateral0) <= EPS || Math.abs(b.lateral1 - a.lateral0) <= EPS;
  return (touchX && alongL > EPS) || (touchL && alongX > EPS);
}

/** Cuts [lo, hi] by the open intervals in `cuts`, keeping every piece of positive length. */
function cutSpan(lo: number, hi: number, cuts: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let from = lo;
  for (const [a, b] of [...cuts].sort((p, q) => p[0] - q[0])) {
    if (b <= from) continue;
    if (a >= hi) break;
    if (a > from) out.push([from, a]);
    from = Math.max(from, b);
  }
  if (from < hi) out.push([from, hi]);
  return out;
}

/** Whether boundary i (a cross track) has a ditch on its −x side: the block before it has a lane on its other side. */
function ditchBefore(bounds: readonly Boundary[], i: number): boolean {
  return !bounds[i]?.crossing && i > 0 && !!bounds[i - 1]?.crossing;
}

/** Block i's land along the line, between its boundaries' roads (`xa`–`xb`) and between their ditches too (`pa`–`pb`). */
function blockLand(bounds: readonly Boundary[], i: number): { xa: number; xb: number; pa: number; pb: number } {
  const left = bounds[i] as Boundary;
  const right = bounds[i + 1] as Boundary;
  const xa = left.x1;
  const xb = right.x0;
  return { xa, xb, pa: left.crossing ? xa : xa + DITCH, pb: ditchBefore(bounds, i + 1) ? xb - DITCH : xb };
}

/** A segment's layout, world distances, frozen. */
interface SegmentLayout {
  readonly roads: readonly LandRoad[];
  readonly ditches: readonly LandDitch[];
  readonly parcels: readonly LandParcel[];
}

function computeSegment(seed: number, k: number): SegmentLayout {
  const first = landBoundary(seed, k);
  const last = landBoundary(seed, k + 1);
  const features = featuresIn(seed, first.x0 - FEATURE_MARGIN, last.x1 + FEATURE_MARGIN);
  const ex = new Exclusions(seed, features, first.x0 - SEGMENT_REACH, last.x1 + SEGMENT_REACH, coastStretches(seed, k));
  const bounds = boundariesOf(seed, k, first, last, features);
  const n = bounds.length - 1;
  const roads: LandRoad[] = [];
  const ditches: LandDitch[] = [];
  const parcels: LandParcel[] = [];
  const verges: Omit<LandParcel, 'id'>[] = [];
  const farms: Omit<LandParcel, 'id'>[] = [];
  const banks: Omit<LandParcel, 'id'>[] = [];
  /** The blocks a shrine's grove may take the end of: the middle row's parcels, the road after them and the banks laid there. */
  const sites: { block: number; row: LandParcel[]; after: LandRoad; banks: LandBox[] }[] = [];
  // Boundary i's cross track or lane has id k · stride + i; the last is the next segment's first.
  const boundaryId = (i: number): number => (i === n ? (k + 1) * LAND_ID_STRIDE : k * LAND_ID_STRIDE + i);
  let next = k * LAND_ID_STRIDE + n;
  const id = (): number => {
    if (next >= (k + 1) * LAND_ID_STRIDE) throw new RangeError(`land segment ${k} holds more than ${LAND_ID_STRIDE} items`);
    return next++;
  };

  // The rows' uses, block by block, from a biome drawn per row by the weights at the block's middle.
  const blockUses: RowUse[][] = [];
  /** Open land's weight per block: where it meets forest or mountain, the woods' edge has orchards and groves. */
  const openWeight: number[] = [];
  for (let i = 0; i < n; i++) {
    const { pa, pb } = blockLand(bounds, i);
    biomeWeights(seed, (pa + pb) / 2, weights);
    const uses: RowUse[] = [];
    for (let row = 0; row < ROWS; row++) uses.push(rowUse(drawBiome(weights, hash01(seed, k * LAND_ID_STRIDE + i, SALT_ROW_BIOME + row))));
    const open = weights.paddies + weights.village + weights.river + weights.coast;
    // Here and there a forest opens on a clearing with its paddies, as often as not before more woods.
    if (open === 0 && i % 2 === 1 && hash01(seed, k * LAND_ID_STRIDE + i, SALT_CLEARING) < CLEARING.share) {
      uses.fill('farm', 0, hash01(seed, k * LAND_ID_STRIDE + i, SALT_CLEARING + 1) < CLEARING.wooded ? ROWS - 1 : ROWS);
    }
    blockUses.push(uses);
    openWeight.push(open);
  }
  /** Whether block i is a hamlet from its nearest row to its furthest. */
  const allHamlet = (i: number): boolean => blockUses[i]?.every((u) => u === 'hamlet') ?? false;

  // Each boundary's road, and the lateral span its track and ditches keep (null for a lane).
  const spans: ([number, number] | null)[] = [];
  const crossRoads: (LandRoad | null)[] = [];
  bounds.forEach((b, i) => {
    if (b.crossing) {
      spans.push(null);
      crossRoads.push({ id: boundaryId(i), kind: 'lane', axis: 'across', crossing: b.crossing.id, x0: b.x0, x1: b.x1, lateral0: LANE_INNER, lateral1: MIDDLE_BAND_MAX });
      return;
    }
    // Clipped as one with room for a ditch either side, so the track and its ditches agree.
    const span = crossSpan(ex, b.x0 - DITCH, b.x1 + DITCH);
    spans.push(span);
    // Between two blocks that are hamlet all the way out, the cross track is one of its lanes.
    const kind: RoadKind = i > 0 && i < n && allHamlet(i - 1) && allHamlet(i) ? 'lane' : 'track';
    crossRoads.push(span ? { id: boundaryId(i), kind, axis: 'across', crossing: null, x0: b.x0, x1: b.x1, lateral0: span[0], lateral1: span[1] } : null);
  });
  for (let i = 0; i < n; i++) {
    const road = crossRoads[i];
    if (road) roads.push(road);
  }
  for (let i = 0; i < n; i++) {
    const left = bounds[i] as Boundary;
    const block = k * LAND_ID_STRIDE + i;
    const { xa, xb, pa, pb } = blockLand(bounds, i);
    const near: (LandRoad | LandDitch)[] = [];
    for (const r of [crossRoads[i], crossRoads[i + 1]]) if (r) near.push(r);

    const uses = blockUses[i] as RowUse[];
    const open = openWeight[i] as number;
    const farmland = (row: number): boolean => uses[row] === 'farm' || uses[row] === 'dry';

    // The hamlet's rows, in runs of neighbouring ones, and whether each run is laid out with
    // spines: where its edges have a road for them to meet, or can have one.
    const zones: { first: number; last: number; spines: boolean }[] = [];
    for (let row = 0; row < ROWS; row++) {
      if (uses[row] !== 'hamlet') continue;
      const run = zones.at(-1);
      if (run?.last === row - 1) run.last = row;
      else zones.push({ first: row, last: row, spines: false });
    }
    for (const z of zones) {
      z.spines =
        xb - xa >= 2 * HAMLET_LOT_MIN_DEPTH_M &&
        (z.first === 0 || farmland(z.first - 1)) &&
        (z.last === ROWS - 1 || farmland(z.last + 1)) &&
        wantsSpines(seed, block, z.first);
    }

    // Parallel tracks along the row edges, where the block calls for one or a hamlet's spines
    // are to meet one.
    const rowEdges: number[] = [MIDDLE_BAND_MIN];
    const rowStarts: number[] = [MIDDLE_BAND_MIN];
    const along: { edge: number; lateral0: number; lateral1: number; pieces: [number, number][]; tracks: LandRoad[] }[] = [];
    LANDUSE_ROW_EDGES.forEach((nominal, e) => {
      const edge = nominal + hash01(seed, block, SALT_ROW_EDGE + e) * LANDUSE_ROW_EDGE_JITTER_M;
      rowEdges.push(edge);
      const met = zones.some((z) => z.spines && (z.first === e + 1 || z.last === e));
      const wanted = met || (hash01(seed, block, SALT_PARALLEL + e) < LANDUSE_PARALLEL_TRACK_SHARE && (farmland(e) || farmland(e + 1)));
      if (!wanted) {
        rowStarts.push(edge);
        return;
      }
      rowStarts.push(edge + CORRIDOR);
      // The ditch on the farmland's side; by hash where both sides are.
      const inner = farmland(e) && (!farmland(e + 1) || hash01(seed, block, SALT_PARALLEL_SIDE + e) < 0.5);
      const pieces = ex.pieces(xa, xb, edge, edge + CORRIDOR, LANDUSE_CORRIDOR_MIN_M);
      const tracks: LandRoad[] = [];
      along.push({ edge: e, lateral0: edge, lateral1: edge + CORRIDOR, pieces, tracks });
      for (const [x0, x1] of pieces) {
        const track: LandRoad = {
          id: id(),
          kind: 'track',
          axis: 'along',
          crossing: null,
          x0,
          x1,
          lateral0: inner ? edge + DITCH : edge,
          lateral1: inner ? edge + CORRIDOR : edge + TRACK,
        };
        const ditch: LandDitch = {
          id: id(),
          kind: 'ditch',
          axis: 'along',
          track: track.id,
          x0,
          x1,
          lateral0: inner ? edge : edge + TRACK,
          lateral1: inner ? edge + DITCH : edge + CORRIDOR,
        };
        roads.push(track);
        tracks.push(track);
        ditches.push(ditch);
        near.push(track, ditch);
      }
    });
    rowEdges.push(MIDDLE_BAND_MAX);

    // The cross tracks' ditches on this block's side, under the parallel tracks that run over
    // them, and piped under a hamlet's rows, whose lots come up to the track.
    const crossDitch = (b: number, x0: number, x1: number): void => {
      const span = spans[b];
      if (!span || x1 - x0 <= EPS) return;
      const over: [number, number][] = [];
      for (const a of along) if (a.pieces.some(([p0, p1]) => p0 < x1 && p1 > x0)) over.push([a.lateral0, a.lateral1]);
      for (const z of zones) over.push([rowStarts[z.first] as number, rowEdges[z.last + 1] as number]);
      for (const [l0, l1] of cutSpan(Math.max(span[0], MIDDLE_BAND_MIN), span[1], over)) {
        const ditch: LandDitch = { id: id(), kind: 'ditch', axis: 'across', track: boundaryId(b), x0, x1, lateral0: l0, lateral1: l1 };
        ditches.push(ditch);
        near.push(ditch);
      }
    };
    if (!left.crossing) crossDitch(i, xa, pa);
    if (ditchBefore(bounds, i + 1)) crossDitch(i + 1, pb, xb);

    // The hamlet's lanes and lots.
    for (const z of zones) {
      const tracksAt = (e: number): LandRoad[] => along.find((a) => a.edge === e)?.tracks ?? [];
      const zone: HamletZone = {
        block,
        x0: xa,
        x1: xb,
        rows: Array.from({ length: z.last - z.first + 1 }, (_, r) => ({ row: z.first + r, lateral0: rowStarts[z.first + r] as number, lateral1: rowEdges[z.first + r + 1] as number })),
        before: crossRoads[i] ?? null,
        after: crossRoads[i + 1] ?? null,
        near: tracksAt(z.first - 1),
        far: tracksAt(z.last),
      };
      const { lanes, land } = layoutZone(seed, zone, z.spines, ex, (axis, box) => ({ id: id(), kind: 'lane', axis, crossing: null, ...box }));
      roads.push(...lanes);
      for (const { row, front, ...box } of land) {
        const lot =
          front !== null &&
          ex.clear(box.x0, box.x1, box.lateral0, box.lateral1) &&
          ex.reachOver(box.x0, box.x1) >= box.lateral1 &&
          villagePresent(seed, box.x0) &&
          villagePresent(seed, box.x1);
        if (lot) {
          const own = id();
          parcels.push({ id: own, kind: 'hamlet', ...box, lot: furnishLot(seed, own, box, front.side, front.road.id, row, hamletCharacter(seed, k).built) });
          continue;
        }
        // Land an exclusion cuts, or no road runs along: the hamlet's, with no lot on it.
        for (const [x0, x1] of ex.pieces(box.x0, box.x1, box.lateral0, box.lateral1, HOUSE_LOT_M)) parcels.push({ id: id(), kind: 'hamlet', ...box, x0, x1 });
      }
    }

    // The other rows' parcels: a row each, farmland cut across the line into a few.
    const mine: LandParcel[] = [];
    for (let row = 0; row < ROWS; row++) {
      const use = uses[row] as RowUse;
      if (use === 'hamlet') continue;
      const l0 = rowStarts[row] as number;
      const l1 = rowEdges[row + 1] as number;
      const depth = l1 - l0;
      let count = 1;
      if (use === 'farm' || use === 'dry') {
        const most = Math.max(1, Math.floor(depth / LANDUSE_PARCEL_MIN_DEPTH_M));
        const wanted = Math.round(depth / LANDUSE_FARM_PARCEL_DEPTH_M + hash01(seed, block, SALT_SPLIT + row) - 0.5);
        count = Math.min(most, Math.max(1, wanted));
      }
      for (let part = 0; part < count; part++) {
        const lateral0 = l0 + (depth * part) / count;
        const lateral1 = part === count - 1 ? l1 : l0 + (depth * (part + 1)) / count;
        let kind: ParcelKind;
        const r = hash01(seed, block, SALT_FARM + row * 8 + part);
        if (use === 'farm') kind = r < PADDY_SHARE ? 'paddy' : 'field';
        else if (use === 'dry') kind = 'field';
        else if (open > 0) kind = hash01(seed, block, SALT_WOODS + row) < LANDUSE_ORCHARD_SHARE ? 'orchard' : 'grove';
        else kind = 'forest';
        for (const [x0, x1] of ex.pieces(pa, pb, lateral0, lateral1, LANDUSE_PARCEL_MIN_LENGTH_M)) {
          mine.push({ id: id(), kind, x0, x1, lateral0, lateral1 });
        }
      }
    }
    // A paddy block needs a road or track and a ditch on its edges; else it is a dry field.
    for (const p of mine) {
      if (p.kind !== 'paddy') continue;
      const road = near.some((r) => r.kind !== 'ditch' && borders(p, r));
      const ditch = near.some((r) => r.kind === 'ditch' && borders(p, r));
      if (!road || !ditch) p.kind = 'field';
    }
    // A verge plot at a corner of the block, off the end of a paddy block or field along the road
    // after it: its nearest and its furthest in each row of farmland.
    const after = crossRoads[i + 1];
    for (const p of mine) {
      if (!after || (p.kind !== 'paddy' && p.kind !== 'field')) continue;
      if (Math.abs(p.x1 - after.x0) > EPS || after.lateral0 > p.lateral0 + EPS || after.lateral1 < p.lateral1 - EPS) continue;
      const row = parcelRow(p);
      const nearest = Math.abs(p.lateral0 - (rowStarts[row] as number)) <= EPS;
      const furthest = Math.abs(p.lateral1 - (rowEdges[row + 1] as number)) <= EPS;
      if (!nearest && !furthest) continue;
      const { widthM, shareByRow } = LANDUSE_VERGE;
      if (p.x1 - p.x0 < LANDUSE_PARCEL_MIN_LENGTH_M + widthM) continue;
      if (hash01(seed, block, SALT_VERGE + row * 2 + (nearest ? 0 : 1)) >= (shareByRow[row] ?? 0)) continue;
      const meets = (lateral: number, side: 'lateral0' | 'lateral1'): boolean =>
        near.some((r) => r.kind === 'track' && r.axis === 'along' && Math.abs(r[side] - lateral) <= EPS && Math.abs(r.x1 - after.x0) <= EPS);
      const junction = meets(p.lateral0, 'lateral1') ? '-lateral' : meets(p.lateral1, 'lateral0') ? '+lateral' : null;
      verges.push({ kind: 'verge', x0: p.x1 - widthM, x1: p.x1, lateral0: p.lateral0, lateral1: p.lateral1, plot: { road: after.id, junction } });
      p.x1 -= widthM;
    }
    // A farmstead or greenhouses out in the fields (world/farmland.ts), off what is left.
    if (after && uses.every((u) => u === 'farm' || u === 'dry')) {
      const own = farmLots(seed, block, i, mine, after);
      farms.push(...own);
      const laid = fieldBanks(seed, block, mine, own);
      banks.push(...laid);
      if (own.length === 0 && after.kind === 'track') sites.push({ block, row: mine.filter((p) => parcelRow(p) === 1), after, banks: laid.filter((b) => parcelRow(b) === 1) });
    }
    parcels.push(...mine);
  }
  // The shrine grove of the segment's village takes one of its lots (not one of the village before
  // the segment, whose edge reaches a little into it).
  const village = segmentStretches(seed, k).find((s) => s.biome === 'village');
  const chosen = village ? shrineLot(seed, k, parcels, village.start - HALF_TRANSITION) : null;
  if (chosen?.lot) {
    chosen.shrine = layoutShrine(chosen, chosen.lot);
    delete chosen.lot;
  }
  // The verge plots' ids come after every other item's, which so stay as they were without them.
  for (const v of verges) parcels.push({ id: id(), ...v });
  // Then the farms', each with one for every house on it.
  for (const f of farms) {
    parcels.push({ id: id(), ...f });
    for (let i = 1; i < FARM_LOT_IDS; i++) id();
  }
  // A shrine's grove takes the end of one of the blocks left to the fields, well clear of the line's features.
  const grove = wantsGrove(seed, k) ? groveSite(seed, sites, features, first.centre, last.centre) : null;
  for (const b of banks) parcels.push({ id: id(), ...b });
  if (grove) parcels.push({ id: id(), ...grove });
  // The street corners, once every road round the lots is laid.
  const after = crossRoads[n];
  const streets = after ? [...roads, after] : roads;
  const lots = parcels.filter((p) => p.lot);
  for (const p of lots) if (p.lot) p.lot.corner = lotCorner(seed, p, streets, lots, [boundaryId(0), boundaryId(n)]);
  for (const { plot } of parcels) if (plot) Object.freeze(plot);
  for (const { farm } of parcels) if (farm) for (const part of [farm.yard, farm]) Object.freeze(part);
  for (const { sacred } of parcels) if (sacred) for (const part of [sacred.apron, ...sacred.path, sacred.path, sacred.rise, sacred]) Object.freeze(part);
  for (const { shrine } of parcels) if (shrine) for (const part of [shrine.gate, shrine.hall, ...shrine.swept, shrine.swept, shrine]) Object.freeze(part);
  for (const { lot } of parcels) if (lot) for (const part of [lot.entrance, lot.yard, lot.garden, lot.corner, lot]) Object.freeze(part);
  return Object.freeze({ roads: freezeAll(roads), ditches: freezeAll(ditches), parcels: freezeAll(parcels) });
}

/** The grove's land on the site that its hash calls for first, of those with room and clear of the segment's ends and the line's features; null for none. */
function groveSite(seed: number, sites: readonly { block: number; row: LandParcel[]; after: LandRoad; banks: LandBox[] }[], features: readonly LineFeature[], from: number, to: number): Omit<LandParcel, 'id'> | null {
  const { clearM, endM, lengthM } = FIELD_GROVE;
  const draw = (block: number): number => hash01(seed, block, SALT_SITE);
  const free = sites.filter(({ after }) => after.x0 > from + endM && after.x1 < to - endM && features.every((f) => f.kind === 'crossing' || f.start > after.x1 + clearM || f.end < after.x0 - lengthM[1] - clearM));
  for (const { block, row, after, banks } of free.sort((a, b) => draw(a.block) - draw(b.block))) {
    const grove = cutGrove(seed, block, row, after, banks);
    if (grove) return grove;
  }
  return null;
}

const segmentLayout = memoBySegment(8, computeSegment);

/** The land segments whose items can overlap [from, to] (world m). */
function segmentsOver(seed: number, from: number, to: number): { first: number; last: number } {
  return { first: segmentIndexAt(seed, from - SEGMENT_REACH), last: segmentIndexAt(seed, to + SEGMENT_REACH) };
}

/**
 * Every road, ditch and parcel overlapping [from, to) along the line (world m), in world
 * distances: the layout's own frozen items, whole. Pure: the same whatever was asked before.
 */
export function landUseIn(seed: number, from: number, to: number): LandUse {
  const out: LandUse = { roads: [], ditches: [], parcels: [] };
  const { first, last } = segmentsOver(seed, from, to);
  const over = (i: LandBox): boolean => i.x1 > from && i.x0 < to;
  for (let k = first; k <= last; k++) {
    const layout = segmentLayout(seed, k);
    for (const r of layout.roads) if (over(r)) out.roads.push(r);
    for (const d of layout.ditches) if (over(d)) out.ditches.push(d);
    for (const p of layout.parcels) if (over(p)) out.parcels.push(p);
  }
  return out;
}

/**
 * The land use of the chunk from `start` to `end` (world m): every item overlapping it,
 * chunk-local to `start` and unclipped (each with its whole extent; draw what lies in
 * [0, end − start)), so an item cut by a chunk edge appears whole, with its id, in both chunks.
 */
export function generateLandUse(seed: number, start: number, end: number): LandUse {
  const world = landUseIn(seed, start, end);
  const local = <T extends LandBox>(i: T): T => ({ ...i, x0: i.x0 - start, x1: i.x1 - start });
  const parcel = (p: LandParcel): LandParcel => {
    if (p.shrine) {
      const { gate, hall, swept } = p.shrine;
      return { ...local(p), shrine: { ...p.shrine, gate: { ...gate, x: gate.x - start }, hall: { ...hall, x: hall.x - start }, swept: swept.map(local) } };
    }
    if (p.farm) return { ...local(p), farm: { ...p.farm, yard: local(p.farm.yard) } };
    if (p.sacred) {
      const { apron, path, rise, axis, hall } = p.sacred;
      return { ...local(p), sacred: { ...p.sacred, apron: local(apron), path: path.map(local), rise: local(rise), axis: axis - start, hall: hall - start } };
    }
    if (!p.lot) return local(p);
    const { entrance, yard, garden } = p.lot;
    return { ...local(p), lot: { ...p.lot, entrance: { ...entrance, x: entrance.x - start }, yard: yard && local(yard), garden: local(garden) } };
  };
  return { roads: world.roads.map(local), ditches: world.ditches.map(local), parcels: world.parcels.map(parcel) };
}

const contains = (i: LandBox, x: number, lateral: number): boolean => x >= i.x0 && x < i.x1 && lateral >= i.lateral0 && lateral < i.lateral1;

/**
 * What the land is used for at a world distance `x` and a lateral distance: the road, ditch or
 * parcel there (world distances, frozen), or null where the layout has none (outside the middle
 * band, or in an exclusion).
 */
export function landUseAt(seed: number, x: number, lateral: number): LandItem | null {
  const { first, last } = segmentsOver(seed, x, x);
  for (let k = first; k <= last; k++) {
    const layout = segmentLayout(seed, k);
    for (const r of layout.roads) if (contains(r, x, lateral)) return r;
    for (const d of layout.ditches) if (contains(d, x, lateral)) return d;
    for (const p of layout.parcels) if (contains(p, x, lateral)) return p;
  }
  return null;
}

/** Whether a box overlaps any of `items` by a positive area (one frame for both). Boxes that only touch do not. */
export function overlapsAny(items: readonly LandBox[], x0: number, x1: number, lateral0: number, lateral1: number): boolean {
  for (const i of items) {
    if (Math.min(i.x1, x1) - Math.max(i.x0, x0) > EPS && Math.min(i.lateral1, lateral1) - Math.max(i.lateral0, lateral0) > EPS) return true;
  }
  return false;
}

/**
 * The rectangle from `x0` to `x1` along the line and `lateral0` to `lateral1` across it, less
 * every box of `cuts` (one frame for all): rectangles that tile what is left, none overlapping a
 * cut. It is cut into columns at the cuts' edges along the line, each column across the line by
 * the cuts that span it, and a piece runs on through the next columns while its lateral edges
 * stay the same, so a cut through the middle leaves as few pieces as it can. Pure: the same
 * rectangle and cuts give the same pieces, whatever frame they are in, in order along the line.
 */
export function cutByLand(cuts: readonly LandBox[], x0: number, x1: number, lateral0: number, lateral1: number): LandBox[] {
  const hits = cuts.filter((c) => Math.min(c.x1, x1) - Math.max(c.x0, x0) > EPS && Math.min(c.lateral1, lateral1) - Math.max(c.lateral0, lateral0) > EPS);
  if (hits.length === 0) return [{ x0, x1, lateral0, lateral1 }];
  const xs = [x0, x1];
  for (const c of hits) for (const x of [c.x0, c.x1]) if (x > x0 && x < x1) xs.push(x);
  xs.sort((a, b) => a - b);
  const out: LandBox[] = [];
  /** The pieces still running on into the next column, by their lateral edges. */
  let open: LandBox[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i] as number;
    const b = xs[i + 1] as number;
    if (b - a <= 0) continue;
    const over: [number, number][] = [];
    for (const c of hits) if (c.x0 < b && c.x1 > a) over.push([c.lateral0, c.lateral1]);
    const next: LandBox[] = [];
    for (const [l0, l1] of cutSpan(lateral0, lateral1, over)) {
      const k = open.findIndex((p) => p.lateral0 === l0 && p.lateral1 === l1);
      if (k >= 0) {
        const p = open.splice(k, 1)[0] as LandBox;
        p.x1 = b;
        next.push(p);
      } else {
        next.push({ x0: a, x1: b, lateral0: l0, lateral1: l1 });
      }
    }
    out.push(...open);
    open = next;
  }
  out.push(...open);
  return out.sort((p, q) => p.x0 - q.x0 || p.lateral0 - q.lateral0);
}

/**
 * The row of its block a box lies in, across the line, nearest first (0–2): the row holding its
 * near edge. A block's rows meet at LANDUSE_ROW_EDGES plus up to LANDUSE_ROW_EDGE_JITTER_M, and a
 * row's parcels all start at or beyond its near edge and before its far one, so each parcel
 * reads its own row.
 */
export function parcelRow(box: LandBox): number {
  let row = 0;
  for (const edge of LANDUSE_ROW_EDGES) if (box.lateral0 >= edge) row++;
  return row;
}

/** Parcel kinds that are open field cover: nothing may stand on them (PLAN §2, "A place, not props"). */
export const OPEN_FIELD_KINDS: readonly ParcelKind[] = ['paddy', 'field'];

/**
 * Whether a box (in the same frame as `items`) stands on open field cover: it overlaps a paddy
 * block or a dry field by a positive area. Boxes that only touch one's edge do not.
 */
export function standsOnOpenField(items: readonly LandItem[], box: LandBox): boolean {
  const open = items.filter((i) => (OPEN_FIELD_KINDS as readonly string[]).includes(i.kind));
  return overlapsAny(open, box.x0, box.x1, box.lateral0, box.lateral1);
}

/**
 * A house's front edge: the middle of its front wall (along the line and across it, m), half
 * the wall's length (m), and the house's `rotation` as world/villages.ts's House has it (at 0
 * its front faces the line; the front faces (sin r, −cos r) in (x, lateral)).
 */
export interface FrontEdge {
  x: number;
  lateral: number;
  halfWidth: number;
  rotation: number;
}

/**
 * The road a house's front edge fronts, or null: a road (of `kinds`) in front of it, whose
 * near edge is parallel to the front within `maxTurnDeg` and lies between 0 and `setback` m
 * from both ends of the front edge, with the front's middle facing the road's edge.
 * `items` and the edge are in one frame.
 */
export function frontsRoad(
  items: readonly LandItem[],
  front: FrontEdge,
  setback = LANDUSE_FRONT_SETBACK_M,
  maxTurnDeg = LANDUSE_FRONT_TURN_DEG,
  kinds: readonly RoadKind[] = ROAD_KINDS,
): LandRoad | null {
  const fx = Math.sin(front.rotation);
  const fl = -Math.cos(front.rotation);
  // The axis the front faces, and how far it is turned off it.
  const alongX = Math.abs(fx) >= Math.abs(fl);
  const turn = Math.acos(Math.min(1, alongX ? Math.abs(fx) : Math.abs(fl)));
  if (turn > (maxTurnDeg * Math.PI) / 180 + 1e-12) return null;
  const sign = alongX ? Math.sign(fx) : Math.sign(fl);
  // The front edge's ends: along the wall, perpendicular to the facing.
  const tx = -fl * front.halfWidth;
  const tl = fx * front.halfWidth;
  const ends = [
    { x: front.x + tx, lateral: front.lateral + tl },
    { x: front.x - tx, lateral: front.lateral - tl },
  ];
  let best: LandRoad | null = null;
  let bestGap = Infinity;
  for (const r of items) {
    if (r.kind !== 'lane' && r.kind !== 'track') continue;
    if (!kinds.includes(r.kind)) continue;
    // Distances from each end of the front to the road's facing edge, in the facing direction.
    const gaps = ends.map((p) =>
      alongX ? (sign > 0 ? r.x0 - p.x : p.x - r.x1) : sign > 0 ? r.lateral0 - p.lateral : p.lateral - r.lateral1,
    );
    if (gaps.some((g) => g < -EPS || g > setback + EPS)) continue;
    // The front's middle faces the road's edge.
    if (alongX ? front.lateral < r.lateral0 || front.lateral > r.lateral1 : front.x < r.x0 || front.x > r.x1) continue;
    const gap = Math.max(...gaps);
    if (gap < bestGap) {
      best = r;
      bestGap = gap;
    }
  }
  return best;
}

/** A chunk item's box clipped to the chunk, for footprints. */
function clipped(i: LandBox, length: number): { x0: number; x1: number } {
  return { x0: Math.max(i.x0, 0), x1: Math.min(i.x1, length) };
}

/** The roads' footprints: lanes and farm tracks, flat on the ground. */
export const landRoadFootprints: FootprintSource = (chunk, out) => {
  for (const r of chunk.middle.roads) {
    out.push({
      source: 'middle.roads',
      kind: `land-${r.kind}`,
      ...clipped(r, chunk.length),
      lateral0: r.lateral0,
      lateral1: r.lateral1,
      bottom: 0,
      top: r.kind === 'lane' ? CROSSING_ROAD_LIFT_M : LANDUSE_TRACK_TOP_M,
    });
  }
};

/** The ditches' footprints: a channel below the ground, its rim just above it. */
export const landDitchFootprints: FootprintSource = (chunk, out) => {
  for (const d of chunk.middle.ditches) {
    out.push({
      source: 'middle.ditches',
      kind: 'land-ditch',
      ...clipped(d, chunk.length),
      lateral0: d.lateral0,
      lateral1: d.lateral1,
      bottom: -LANDUSE_DITCH_DEPTH_M,
      top: LANDUSE_DITCH_RIM_M,
    });
  }
};

/** The parcels' footprints: flat on the ground. */
export const landParcelFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.middle.parcels) {
    out.push({
      source: 'middle.parcels',
      kind: `parcel-${p.kind}`,
      ...clipped(p, chunk.length),
      lateral0: p.lateral0,
      lateral1: p.lateral1,
      bottom: 0,
      top: 0,
    });
  }
};
