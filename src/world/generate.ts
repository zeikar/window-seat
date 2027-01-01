import {
  BIOME_SAMPLE_STEP,
  CHUNK_LENGTH,
  EMBANKMENT_CREST_HALF_WIDTH,
  EMBANKMENT_SAMPLE_STEP,
  EMBANKMENT_SLOPE_MAX,
  EMBANKMENT_SLOPE_MIN,
  FEATURE_CLEARANCE_M,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  POLE_HEIGHT,
  POLE_LATERAL,
  POLE_RADIUS,
  POLE_SPACING,
  POLE_SPACING_JITTER,
  RICE,
  RIDGE_LAYERS,
  WIRE_ATTACH_HEIGHTS,
  WIRE_OFFSETS,
  WIRE_SAG_RATIO,
  WOODED_HILLS,
} from '../config';
import { assertSeed, hash01, valueNoise1D } from '../sim/random';
import { biomeWeights, type BiomeWeights } from './biomes';
import { generateBeachThings } from './beachThings';
import { generateCoastFeatures, type CoastPart } from './coastFeatures';
import { generateShore, landReachOver, ridgeScale, type ShoreSample } from './coast';
import { generateSeaFront, type LanePiece } from './seaFront';
import { crossingLayouts, type CrossingLayout } from './crossings';
import { CROSSING_HALF_EXTENT, featuresIn, toChunkFeature, type ChunkFeature, type LineFeature } from './line';
import { generateForest, type Tree, woodOf } from './forests';
import { isDark } from './woods';
import { loopLateralAt } from './loop';
import { generateHillWoods, type HillTree } from './hillWoods';
import { generateHamletEdges, type HamletEdge } from './hamletEdges';
import type { FarmThing, Greenhouse } from './farmland';
import { generateFieldPlants } from './crops';
import { generateFieldThings, type FieldThing } from './fieldThings';
import { cutByLand, generateLandUse, parcelRow, parcelShade, type LandBox, type LandDitch, type LandParcel, type LandRoad, type LandUse, type ParcelKind } from './landuse';
import { hillsAt, lineAt, spurAt } from './hills';
import { mountainShare, rangeBehind, withMountains } from './mountains';
import { plainRidge } from './ridges';
import { generatePoleFittings, type PoleFitting } from './poles';
import type { Prop } from './props';
import { cuttingsIn, generateCuttingPlants, type Cutting } from './cutting';
import { generateRiverside, type RiverPart } from './riverside';
import { generateBridgeParts, generateRivers, landSpans, type BridgePart, type RiverValley } from './river';
import { generateGroves, type GroveScene } from './fieldGrove';
import { generateTrackPoles, type FieldPole } from './trackPoles';
import { generateShrines, type ShrinePart } from './shrine';
import { stationProps, stationTrees, type StationProp } from './stations';
import { trackRise } from './rise';
import { trackCentreline } from './track';
import { generateFence, generateLinePosts, generateTroughs, generateVergePlants, vergeGround, weedsAt, type FencePost, type LinePost, type Trough } from './verge';
import { generateWayside } from './wayside';
import { generateVillage, type House, type VendingMachine } from './villages';
import { isDug, type YardGround } from './gardens';
import { generateYards, type YardThing } from './yards';
import { generateTunnelHills, generateTunnelNear, mountainRidgeScale, type TunnelHill, type TunnelLamp, type TunnelPortal, type TunnelWall } from './tunnel';

/*
 * Chunk descriptions: plain, JSON-able data produced from (seed, chunk index) alone, with no
 * Three.js. A builder turns them into meshes.
 *
 * Every along-line position `x` is chunk-local (metres from the chunk's `start`), so the large
 * float64 distance appears only in `start`; place a chunk at `chunkOffset(start, train
 * distance)` and its content at `x`. Lateral positions and heights are in world metres (see
 * config.ts).
 *
 * Continuous features (poles and their wire spans, fence runs, ground strips, ridge heights,
 * the embankment profile, biome weights) are functions of world distance, not of the chunk, so
 * adjacent chunks meet without gaps wherever they are cut.
 *
 * The line's features (world/line.ts) come first: no pole or fence post stands inside a
 * station, tunnel, bridge or crossing. A pole that would stand in a crossing moves just clear of
 * it (the wires run on over the road); one that would stand in a station, tunnel or bridge is
 * not built, and the wire run breaks there: it ends at the last pole before and starts again at
 * the first pole after, so no wire crosses those features. Fence posts inside any feature are
 * not built, and the rails stop at the last post before it.
 */

/** A wire attachment point on a pole. */
export interface WirePoint {
  x: number;
  lateral: number;
  height: number;
}

export interface Pole {
  /** Global pole index along the line. */
  index: number;
  x: number;
  lateral: number;
  height: number;
  /** One attachment per wire, top wire first, on the crossarms' insulators or the shaft. */
  attachments: WirePoint[];
}

/**
 * One wire from a pole in this chunk to the next pole along the line, which may lie in the
 * next chunk (then `to.x` exceeds the chunk length). `from` and `to` equal the attachments of
 * the two poles exactly, so the span joins the next chunk's first pole.
 */
export interface WireSpan {
  wire: number;
  from: WirePoint;
  to: WirePoint;
  /** Drop below the straight chord at mid-span (m). */
  sag: number;
}

/** A cross-section of the embankment the track runs on, sampled along the line. */
export interface EmbankmentSample {
  x: number;
  /**
   * The structure the track is on or in here, from the schedule (world/line.ts): `bridge`
   * where the sample lies in a bridge's extent (the ground may drop to the river below a level
   * rail), `tunnel` in a tunnel's, otherwise null. The embankment is still drawn everywhere;
   * the layer for each structure decides what to change under it.
   */
  structure: 'bridge' | 'tunnel' | null;
  /** Lateral position of the track centreline. */
  centre: number;
  /** Height of the flat top above the ground datum. */
  height: number;
  /** Half-width of the flat top, on the window side: wider where a passing loop lies on it (world/loop.ts). */
  crestHalfWidth: number;
  /** Half-width where that side's slope meets the ground. */
  toeHalfWidth: number;
  /** How much ballast lies on the verge beyond it, and how dry its grass is (0–1; world/verge.ts). */
  ballast: number;
  dry: number;
}

/**
 * What covers a ground strip: its parcel's kind (world/landuse.ts), but a hamlet's lot is its
 * bare `yard` and its `garden` (world/hamlets.ts), one strip each, and its shrine grove (world/shrine.ts)
 * `yard` where it is swept and `hamlet` grass round that; `verge` for a verge plot
 * by a road (world/props.ts) and for open grass the land use leaves out beside a line feature (a
 * station's yard, a crossing's, a bridge's or a tunnel's clearance), or `shore` for what it leaves out beyond the coast's land reach (the
 * ground under the sea wall, the sand and the sea: world/coast.ts, landReach).
 */
export type GroundCover = ParcelKind | 'yard' | 'garden' | 'verge' | 'shore';

/**
 * The middle band's ground in a chunk: one strip for each parcel of the land use
 * (world/landuse.ts) that lies in the chunk (two for a lot: its yard and its garden), clipped
 * to it, and `verge` and `shore` strips for the open ground the layout leaves out between them
 * (none lies under a road, farm track, ditch, parcel or river valley). The parcels lie between the roads, tracks and ditches and keep clear of the
 * river valleys, so nothing is cut out of them.
 */
export interface GroundStrip {
  /** The parcel's id (world/landuse.ts), or null for a verge strip. */
  parcel: number | null;
  /** The row of its block the strip lies in, nearest first (world/landuse.ts, parcelRow). */
  row: number;
  /**
   * The parcel's whole extent along the line (chunk-local, unclipped): its levees run round the
   * whole parcel, so a parcel cut by a chunk edge keeps them where it really ends. A yard's, a
   * garden's and a verge strip's are their own. Across the line the parcel is the strip.
   */
  parcelX0: number;
  parcelX1: number;
  cover: GroundCover;
  /** Per-parcel variation in [0, 1) for colour and texture offsets. */
  shade: number;
  /** The floor of a wood that closes like a wall (world/woods.ts): no sun comes in to it. */
  dark?: true;
  /** A garden nobody digs: mown grass (world/gardens.ts). */
  mown?: true;
  /** The floor of a bamboo grove: of the dark ones, but the light comes down to it through the leaves. */
  grove?: true;
  x0: number;
  x1: number;
  lateral0: number;
  lateral1: number;
}

/** A far ridge silhouette: heights at `x = i * step` for i = 0..length/step (both ends). */
export interface RidgeLayer {
  /** 0 is the nearest layer; higher layers sit further back in aerial-perspective steps. */
  layer: number;
  /** Lateral distance of the silhouette from the track. */
  depth: number;
  step: number;
  heights: number[];
  /**
   * The silhouette's slope (rise per metre along the line) at each height: its samples' central
   * difference, across the chunk's ends as well as inside it, so neighbouring chunks agree.
   */
  slopes: number[];
  /** How far the ridge is a mountain (0–1; world/mountains.ts, mountainShare) at each height. */
  raised: number[];
  /** On a wooded ridge, how high what stands before it is at each height (m; world/hills.ts, spurAt); empty on the others. */
  spurs: number[];
}

/** The biome weights at chunk-local `x`. */
export interface BiomeSample {
  x: number;
  weights: BiomeWeights;
}

export interface ChunkDescription {
  seed: number;
  index: number;
  /** World distance of the chunk's start (float64). */
  start: number;
  length: number;
  /**
   * Every line feature whose extent overlaps [start, start + length), in order, with its global
   * id and chunk-local, unclipped positions (world/line.ts, ChunkFeature). A feature running
   * across chunk edges appears in each chunk it overlaps.
   */
  features: ChunkFeature[];
  /** Biome weights every BIOME_SAMPLE_STEP from x = 0 to x = length (both ends). */
  biomes: BiomeSample[];
  near: {
    poles: Pole[];
    /** What hangs on the poles (world/poles.ts): insulators and step bolts, transformers, cable boxes. */
    poleFittings: PoleFitting[];
    wireSpans: WireSpan[];
    /** The verge's fence, posts, cable trough and plants (world/verge.ts). */
    fencePosts: FencePost[];
    linePosts: LinePost[];
    troughs: Trough[];
    vergePlants: Tree[];
    /** What grows wild between them (world/wayside.ts). */
    wayside: Tree[];
    embankment: EmbankmentSample[];
    /** Level crossings whose road overlaps the chunk (world/crossings.ts). */
    crossings: CrossingLayout[];
    /** Station platforms and what stands on them (world/stations.ts). */
    stations: StationProp[];
    /** The parts of every bridge in the chunk (world/river.ts): girders, walkways, railings, piers, abutments. */
    bridgeParts: BridgePart[];
    /** Tunnels (world/tunnel.ts): the lining's part in the chunk, the lamps and portals the chunk owns. */
    tunnelWalls: TunnelWall[];
    tunnelLamps: TunnelLamp[];
    tunnelPortals: TunnelPortal[];
  };
  middle: {
    /** The parcels' strips and the open verge between them, none inside a river valley (a bridge's extent). */
    groundStrips: GroundStrip[];
    /** The river valley under every bridge overlapping the chunk, chunk-local (world/river.ts). */
    rivers: RiverValley[];
    /** The coast's shoreline along the chunk where it has sea, else empty (world/coast.ts). */
    shore: ShoreSample[];
    /** The lane between the line and the sea, where the coast has one, in pieces (world/seaFront.ts). */
    seaLanes: LanePiece[];
    /** What the coast has of its own (world/coastFeatures.ts): its harbour's, breakwater's or islet's shapes, and its pines; with what lies and grows on the sand (world/beachThings.ts), and what grows along the sea front (world/seaFront.ts). */
    coastParts: CoastPart[];
    pines: Tree[];
    /** What the rivers have of their own (world/riverside.ts): boulders, a weir's ends, a road's bridge; their reeds, grasses and trees, and the ferns on the cuttings' slopes. */
    riverParts: RiverPart[];
    bankPlants: Tree[];
    /** The cuttings in the woods that reach into the chunk, whole (world/cutting.ts). */
    cuttings: Cutting[];
    /** Houses, vending machines and trees on the hamlet, forest, orchard, grove and verge parcels (world/villages.ts, world/forests.ts). */
    houses: House[];
    vendingMachines: VendingMachine[];
    trees: Tree[];
    /** The trees behind the barer stations, on the railway's own ground short of the lane (world/forecourt.ts). */
    stationTrees: Tree[];
    /** The farm sheds and marker stones by the roads, on verge plots and at a hamlet's street corners (world/props.ts). */
    props: Prop[];
    /** The greenhouses on the farms' land out in the fields (world/farmland.ts). */
    greenhouses: Greenhouse[];
    /** The trucks and crates standing there. */
    farmThings: FarmThing[];
    /** The scarecrows, water gates and trucks out in the fields and on their tracks (world/fieldThings.ts). */
    fieldThings: FieldThing[];
    /** The sunflowers in the dry fields that grow them (world/crops.ts). */
    fieldPlants: Tree[];
    /**
     * The block walls and hedges along the hamlets' lots overlapping the chunk
     * (world/hamletEdges.ts), each with its whole extent along the line, as `parcels`.
     */
    hamletEdges: HamletEdge[];
    /** What stands about in the hamlets' yards, and the leaves of the hedges, the kitchen gardens' crops and the yards' shrubs (world/yards.ts). */
    yardThings: YardThing[];
    yardPlants: Tree[];
    /** The beds of the gardens and by the houses, and the worn ways over the yards (world/gardens.ts). */
    yardGround: YardGround[];
    /** The gates and halls of the hamlets' shrine groves (world/shrine.ts). */
    shrines: ShrinePart[];
    /** The shrines' groves out in the fields: each one's walled rise and what stands there but its leaves, which are among `trees` (world/fieldGrove.ts). */
    groves: GroveScene[];
    /** The wooden power poles beside its farm tracks (world/trackPoles.ts). */
    trackPoles: FieldPole[];
    /** The hill over every tunnel whose flanks reach into the chunk (world/tunnel.ts). */
    tunnelHills: TunnelHill[];
    /** The trees on it that the train can see (world/hillWoods.ts). */
    hillTrees: HillTree[];
    /**
     * The land use (world/landuse.ts): every lane, farm track, irrigation ditch and parcel
     * overlapping the chunk, each with its id and its whole extent along the line (chunk-local
     * and unclipped: draw what lies in [0, length)). The middle band's ground draws the roads,
     * tracks and ditches (render/roads.ts), and the parcels from `groundStrips`.
     */
    roads: LandRoad[];
    ditches: LandDitch[];
    parcels: LandParcel[];
  };
  far: {
    ridges: RidgeLayer[];
  };
}

// Independent hash streams sharing a seed.
const SALT_POLE = 0x1001;
const SALT_EMBANKMENT = 0x3001;
/** A parcel's shade, by its id. */
/** Where a paddy strays in the turn of the rice's stages. */
const SALT_PADDY_STAGE = 0x4902;
/** A verge piece narrower or shorter than this (m) is a rounding sliver between items that meet, and is left out. */
const VERGE_MIN_M = 0.01;

/** Embankment slope noise wavelength (m). */
const EMBANKMENT_WAVELENGTH = 150;

/**
 * Largest chunk index magnitude `generateChunk` accepts. Within ±2^40 chunks (±2.2e14 m) every
 * derived position stays an exact float64 well under 2^53: chunk starts and lengths, pole and
 * fence-post indices and their nominal positions, so per-chunk loops step and terminate.
 */
export const MAX_CHUNK_INDEX = 2 ** 40;

export function chunkStart(index: number): number {
  return index * CHUNK_LENGTH;
}

/** Offset of utility pole `k` from its nominal position `k * POLE_SPACING` (m). */
export function poleJitter(seed: number, k: number): number {
  return (hash01(seed, k, SALT_POLE) * 2 - 1) * POLE_SPACING_JITTER;
}

/** World distance of utility pole `k`: regular spacing with hashed jitter. */
export function polePosition(seed: number, k: number): number {
  return k * POLE_SPACING + poleJitter(seed, k);
}

/** How far a pole's centre keeps from a feature's extent: the clearance plus its radius (m). */
const POLE_KEEP = FEATURE_CLEARANCE_M + POLE_RADIUS;
/** Furthest a pole moves to stand clear of a crossing (m): half the crossing plus its keep. */
export const POLE_NUDGE_MAX = CROSSING_HALF_EXTENT + POLE_KEEP;

/**
 * Where utility pole `k` stands (world m), or null where none is built: inside a station,
 * tunnel or bridge (with FEATURE_CLEARANCE_M). A pole whose position falls in a crossing moves
 * to the crossing's nearer edge, at most POLE_NUDGE_MAX, so the line of poles carries on over
 * the road. `features` must hold every feature near the pole (default: looked up).
 */
export function standingPolePosition(seed: number, k: number, features?: readonly LineFeature[]): number | null {
  const p = polePosition(seed, k);
  for (const f of features ?? featuresIn(seed, p - POLE_KEEP, p + POLE_KEEP)) {
    const lo = f.start - POLE_KEEP;
    const hi = f.end + POLE_KEEP;
    if (p <= lo || p >= hi) continue;
    if (f.kind !== 'crossing') return null;
    return p - lo <= hi - p ? lo : hi;
  }
  return p;
}

/**
 * Where a wire from a standing pole at `fromPos` (world m) to pole `to` ends: pole `to`'s
 * standing position, or null where the wire run breaks because pole `to` is not built or a
 * station, tunnel or bridge lies between them. Crossings never break a run. `features` must
 * hold every feature from `fromPos` to past pole `to` (default: looked up).
 */
export function wireRunEnd(seed: number, fromPos: number, to: number, features?: readonly LineFeature[]): number | null {
  const list = features ?? featuresIn(seed, fromPos, polePosition(seed, to) + POLE_NUDGE_MAX + POLE_KEEP);
  const q = standingPolePosition(seed, to, list);
  if (q === null) return null;
  for (const f of list) if (f.kind !== 'crossing' && f.end > fromPos && f.start < q) return null;
  return q;
}

/** Where wire `w` (config.ts, WIRE_ATTACH_HEIGHTS) is attached to a pole at `x`, which stands `up` taller for the line's rise there (world/rise.ts). */
export function wirePoint(x: number, w: number, up = 0): WirePoint {
  return { x, lateral: POLE_LATERAL + (WIRE_OFFSETS[w] ?? 0), height: (WIRE_ATTACH_HEIGHTS[w] ?? POLE_HEIGHT) + up };
}

function generatePoles(seed: number, start: number, end: number): Pick<ChunkDescription['near'], 'poles' | 'poleFittings' | 'wireSpans'> {
  const poles: Pole[] = [];
  const wireSpans: WireSpan[] = [];
  const reach = POLE_SPACING_JITTER + POLE_NUDGE_MAX;
  // Every feature a pole of this chunk, or the pole after the last of them, could meet.
  const features = featuresIn(seed, start - reach - POLE_KEEP, end + POLE_SPACING + 2 * reach + POLE_KEEP);
  const first = Math.floor((start - reach) / POLE_SPACING);
  const last = Math.ceil((end + reach) / POLE_SPACING);
  for (let k = first; k <= last; k++) {
    const p = standingPolePosition(seed, k, features);
    if (p === null || p < start || p >= end) continue;
    const x = p - start;
    const up = trackRise(seed, p);
    const attachments = WIRE_ATTACH_HEIGHTS.map((_, w) => wirePoint(x, w, up));
    poles.push({ index: k, x, lateral: POLE_LATERAL, height: POLE_HEIGHT + up, attachments });
    const to = wireRunEnd(seed, p, k + 1, features);
    if (to === null) continue;
    const nextX = to - start;
    const nextUp = trackRise(seed, to);
    for (let w = 0; w < WIRE_ATTACH_HEIGHTS.length; w++) {
      wireSpans.push({
        wire: w,
        from: wirePoint(x, w, up),
        to: wirePoint(nextX, w, nextUp),
        sag: (nextX - x) * WIRE_SAG_RATIO,
      });
    }
  }
  return { poles, poleFittings: generatePoleFittings(seed, poles), wireSpans };
}

function generateEmbankment(
  seed: number,
  start: number,
  length: number,
  features: readonly LineFeature[] = featuresIn(seed, start, start + length),
): EmbankmentSample[] {
  const samples: EmbankmentSample[] = [];
  const count = Math.round(length / EMBANKMENT_SAMPLE_STEP);
  for (let i = 0; i <= count; i++) {
    const x = i * EMBANKMENT_SAMPLE_STEP;
    const world = start + x;
    let structure: EmbankmentSample['structure'] = null;
    for (const f of features) {
      if ((f.kind === 'bridge' || f.kind === 'tunnel') && f.start <= world && world < f.end) structure = f.kind;
    }
    const track = trackCentreline(world);
    const height = track.height + trackRise(seed, world);
    const n = valueNoise1D(seed, SALT_EMBANKMENT, world / EMBANKMENT_WAVELENGTH);
    const slope = EMBANKMENT_SLOPE_MIN + (EMBANKMENT_SLOPE_MAX - EMBANKMENT_SLOPE_MIN) * n;
    // A passing loop's track lies on the same bank, which widens under it.
    const crest = EMBANKMENT_CREST_HALF_WIDTH + (loopLateralAt(seed, world) ?? 0);
    samples.push({
      x,
      structure,
      centre: track.lateral,
      height,
      crestHalfWidth: crest,
      toeHalfWidth: crest + slope * height,
      ...vergeGround(seed, world),
    });
  }
  return samples;
}

function generateBiomes(seed: number, start: number, length: number): BiomeSample[] {
  const samples: BiomeSample[] = [];
  const count = Math.round(length / BIOME_SAMPLE_STEP);
  for (let i = 0; i <= count; i++) {
    const x = i * BIOME_SAMPLE_STEP;
    samples.push({ x, weights: biomeWeights(seed, start + x) });
  }
  return samples;
}

/**
 * A paddy's shade: its hash like any parcel's, but for how far its rice has come (riceRows.ts reads it
 * from the shade's RICE.stages-fold fraction). Those stages take turns along the line, each row
 * of parcels a third of the way on from the one before it, strayed by the hash, so they never bunch up.
 */
export function paddyShade(seed: number, p: LandParcel, start: number): number {
  const turn = (start + (p.x0 + p.x1) / 2) / RICE.stageM + parcelRow(p) / 3 + 0.25 * hash01(seed, p.id, SALT_PADDY_STAGE);
  return (Math.floor(parcelShade(seed, p.id) * RICE.stages) + (turn - Math.floor(turn))) / RICE.stages;
}

/** How far through its stages a paddy of this shade is, 0–1 (render/vegetation/riceRows.ts, riceGrowth): open water before RICE.openShare. */
const riceStage = (shade: number): number => (shade * RICE.stages) % 1;

function generateGround(seed: number, start: number, end: number, land: LandUse, features: readonly LineFeature[]): GroundStrip[] {
  const length = end - start;
  const strips: GroundStrip[] = [];
  // One strip per parcel in the chunk: the parcels lie between the roads, tracks and ditches,
  // and clear of the river valleys (world/landuse.ts).
  const strip = (p: LandParcel, box: LandBox, cover: GroundCover, mown = false): void => {
    const x0 = Math.max(box.x0, 0);
    const x1 = Math.min(box.x1, length);
    if (x1 <= x0) return;
    const wood = woodOf(seed, p, start);
    const { lateral0, lateral1 } = box;
    strips.push({ parcel: p.id, row: parcelRow(p), parcelX0: box.x0, parcelX1: box.x1, cover, shade: cover === 'paddy' ? paddyShade(seed, p, start) : parcelShade(seed, p.id), ...(wood === 'bamboo' ? { dark: true, grove: true } : isDark(wood) ? { dark: true } : mown ? { mown } : {}), x0, x1, lateral0, lateral1 });
  };
  for (const p of land.parcels) {
    if (p.shrine) {
      // A shrine grove: its swept path and forecourt, and the rough grass round them.
      for (const box of p.shrine.swept) strip(p, box, 'yard');
      for (const box of cutByLand(p.shrine.swept, p.x0, p.x1, p.lateral0, p.lateral1)) strip(p, box, p.kind);
      continue;
    }
    if (p.farm) {
      // A farm's land: its swept yard, and rough grass round it.
      strip(p, p.farm.yard, 'yard');
      for (const box of cutByLand([p.farm.yard], p.x0, p.x1, p.lateral0, p.lateral1)) strip(p, box, p.kind);
      continue;
    }
    if (p.sacred) {
      // A shrine's grove in the fields: rough grass before it with the path through, and the wood's floor under its trees.
      const { apron, path } = p.sacred;
      for (const box of path) strip(p, box, 'yard');
      for (const box of cutByLand(path, apron.x0, apron.x1, apron.lateral0, apron.lateral1)) strip(p, box, 'farm');
      strip(p, { ...p, lateral0: apron.lateral1 }, p.kind);
      continue;
    }
    if (!p.lot) {
      strip(p, p, p.kind);
      continue;
    }
    if (p.lot.yard) strip(p, p.lot.yard, 'yard');
    strip(p, p.lot.garden, 'garden', !isDug(seed, p, p.lot));
  }
  // The open ground the layout leaves out beside the line's features (world/landuse.ts,
  // exclusions): everything of the band the parcels, roads, tracks and ditches leave, but the
  // river valleys, which drop below the ground (world/river.ts). A piece is verge out to the
  // coast's land reach along it, and shore beyond.
  const valleys = features.filter((f) => f.kind === 'bridge');
  const cuts: LandBox[] = [...land.roads, ...land.ditches, ...land.parcels];
  const open = (piece: LandBox, cover: 'verge' | 'shore'): void => {
    strips.push({ parcel: null, row: parcelRow(piece), parcelX0: piece.x0, parcelX1: piece.x1, cover, shade: 0.5, ...piece });
  };
  for (const [a, b] of landSpans(valleys, start, end)) {
    for (const piece of cutByLand(cuts, a - start, b - start, MIDDLE_BAND_MIN, MIDDLE_BAND_MAX)) {
      if (piece.x1 - piece.x0 < VERGE_MIN_M || piece.lateral1 - piece.lateral0 < VERGE_MIN_M) continue;
      const reach = landReachOver(seed, start + piece.x0, start + piece.x1);
      if (reach - piece.lateral0 < VERGE_MIN_M) open(piece, 'shore');
      else if (piece.lateral1 - reach < VERGE_MIN_M) open(piece, 'verge');
      else {
        open({ ...piece, lateral1: reach }, 'verge');
        open({ ...piece, lateral0: reach }, 'shore');
      }
    }
  }
  return strips;
}

/**
 * Height of far ridge layer `layer` at a world distance (m). The two nearer are wooded hills and the line of trees between them
 * (world/hills.ts), before a range no higher than `plain`, the ridge by noise alone. The farther two are that (world/ridges.ts), raised in the mountain biome
 * round tunnels (world/tunnel.ts, mountainRidgeScale), passing over into a range of mountains along the stretches that have
 * one (world/mountains.ts), and all of it scaled by `ridgeScale` (world/coast.ts), so ridges and mountains come down to the
 * coast in headlands. Away from the ranges it lies between minHeight · ridgeScale and
 * maxHeight · ridgeScale · (1 + MOUNTAIN_RIDGE_RAISE[layer]).
 */
export function ridgeHeight(seed: number, layer: number, distance: number): number {
  const plain = plainRidge(seed, layer, distance) * mountainRidgeScale(seed, layer, distance);
  if (WOODED_HILLS.layers[layer]) {
    const line = Math.min(plain, lineAt(seed, layer, distance));
    const hills = hillsAt(seed, layer, distance);
    const h = Math.cbrt(line ** 3 + hills ** 3);
    // Before a range no higher than the ridge was when its place was chosen: under both, and round where they cross.
    const under = Math.max(line, h / (1 + (h / plain) ** 8) ** 0.125);
    return (h + (under - h) * rangeBehind(seed, distance)) * ridgeScale(seed, distance, layer);
  }
  return withMountains(seed, layer, distance, plain) * ridgeScale(seed, distance, layer);
}

function generateRidges(seed: number, start: number, length: number): RidgeLayer[] {
  return RIDGE_LAYERS.map((spec, layer) => {
    const count = Math.round(length / spec.step);
    const at = (i: number): number => ridgeHeight(seed, layer, start + i * spec.step);
    const heights: number[] = [];
    for (let i = 0; i <= count; i++) heights.push(at(i));
    const slopes = heights.map((_, i) => ((heights[i + 1] ?? at(count + 1)) - (heights[i - 1] ?? at(-1))) / (2 * spec.step));
    const raised = heights.map((_, i) => mountainShare(seed, layer, start + i * spec.step));
    const spurs = WOODED_HILLS.layers[layer] ? heights.map((h, i) => spurAt(seed, layer, start + i * spec.step, h)) : [];
    return { layer, depth: spec.depth, step: spec.step, heights, slopes, raised, spurs };
  });
}

function assertChunkIndex(index: number): number {
  if (!Number.isInteger(index) || Math.abs(index) > MAX_CHUNK_INDEX) {
    throw new RangeError(`chunk index must be an integer in [-${MAX_CHUNK_INDEX}, ${MAX_CHUNK_INDEX}]: ${index}`);
  }
  return index;
}

/** Only the far ridges of a chunk, with its start: what a far build needs, for far less work. */
export interface ChunkRidges {
  start: number;
  ridges: RidgeLayer[];
}

/**
 * The far ridges of chunk `index` for `seed`: deep-equal to `generateChunk(seed, index)`'s
 * `far.ridges`, without generating the rest of the chunk. Same argument checks.
 */
export function generateChunkRidges(seed: number, index: number): ChunkRidges {
  const s = assertSeed(seed);
  const start = chunkStart(assertChunkIndex(index));
  return { start, ridges: generateRidges(s, start, chunkStart(index + 1) - start) };
}

/**
 * The description of chunk `index` of the line for `seed`. Pure: the same inputs give a
 * deep-equal result whatever else has been generated before. `seed` must be a uint32 integer
 * and `index` an integer within ±MAX_CHUNK_INDEX; anything else throws a RangeError.
 */
export function generateChunk(seed: number, index: number): ChunkDescription {
  const s = assertSeed(seed);
  assertChunkIndex(index);
  const start = chunkStart(index);
  const end = chunkStart(index + 1);
  const length = end - start;
  const village = generateVillage(s, start, end);
  const land = generateLandUse(s, start, end);
  const lineFeatures = featuresIn(s, start, end);
  const riverside = generateRiverside(s, start, end);
  const hamletEdges = generateHamletEdges(s, start, end);
  const coast = generateCoastFeatures(s, start, length);
  const sand = generateBeachThings(s, start, length);
  const front = generateSeaFront(s, start, length);
  const features = lineFeatures.map((f) => toChunkFeature(f, start));
  const poles = generatePoles(s, start, end);
  const linePosts = generateLinePosts(s, start, end);
  return {
    seed: s,
    index,
    start,
    length,
    features,
    biomes: generateBiomes(s, start, length),
    near: {
      ...poles,
      fencePosts: generateFence(s, start, end),
      linePosts,
      troughs: generateTroughs(s, start, end),
      vergePlants: [...generateVergePlants(s, start, end), ...weedsAt(s, start, poles.poles.map(({ x, lateral, index: k }) => ({ x, lateral, key: k * 4 + 2 })))],
      wayside: generateWayside(s, start, end, linePosts),
      embankment: generateEmbankment(s, start, length, lineFeatures),
      crossings: crossingLayouts(s, features, length),
      stations: stationProps(s, features, start, length),
      bridgeParts: generateBridgeParts(s, start, end, lineFeatures),
      ...generateTunnelNear(s, start, length),
    },
    middle: {
      groundStrips: generateGround(s, start, end, land, lineFeatures),
      rivers: generateRivers(s, start, end),
      shore: generateShore(s, start, length),
      seaLanes: front.lanes,
      coastParts: [...coast.coastParts, ...sand.parts],
      pines: [...coast.pines, ...sand.plants, ...front.plants],
      riverParts: riverside.riverParts,
      bankPlants: [...riverside.riverPlants, ...generateCuttingPlants(s, start, end)],
      cuttings: cuttingsIn(s, start, end).map((c) => ({ ...c, x0: c.x0 - start, x1: c.x1 - start })),
      houses: village.houses,
      vendingMachines: village.vendingMachines,
      trees: [...generateForest(s, start, end), ...village.trees],
      stationTrees: stationTrees(s, features, start, length),
      props: village.props,
      greenhouses: village.greenhouses,
      farmThings: village.farmThings,
      fieldThings: generateFieldThings(s, land, length, (p) => riceStage(paddyShade(s, p, start)) >= RICE.openShare),
      fieldPlants: generateFieldPlants(s, land, length, (p) => parcelShade(s, p.id)),
      hamletEdges,
      ...generateYards(s, start, end, hamletEdges),
      shrines: generateShrines(s, start, end),
      groves: generateGroves(s, start, end),
      trackPoles: generateTrackPoles(s, start, end),
      tunnelHills: generateTunnelHills(s, start, length),
      hillTrees: generateHillWoods(s, start, length),
      roads: land.roads,
      ditches: land.ditches,
      parcels: land.parcels,
    },
    far: { ridges: generateRidges(s, start, length) },
  };
}
