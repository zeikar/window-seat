import { CLOUD_FIRST_TOWER, CLOUD_FIRST_TOWER_ALONE, CLOUD_LANES, CLOUD_SUN_CLEARANCE_DEG, CLOUD_SUN_EASE_DEG, RAIN_LANES, RAIN_STRETCH, STREAK_COMES_OVER, STREAK_FAN, STREAK_LANES, TRAVEL_SCREEN_X, type CloudLane, type RainLane, type StreakLane } from '../config';
import { hash01 } from '../sim/random';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_TEXELS_PER_DEG, CLOUD_TILES, FIRST_STREAK, STREAK_STRETCH, type CloudTile } from './cloudPaint';

// Where the clouds stand (#134). Each lane of the sky (config.ts, CLOUD_LANES) is an endless line
// of places in degrees of azimuth; what stands at a place is a function of the line's seed and the
// place's number, so a long ride never sees the same sky twice and the same ride always sees the
// same one. The lanes slide past with the distance ridden, as far things do, and with a little
// wind. Of each lane only the places round the sky are kept, in a fixed pool: a place that slides
// round behind the train is written over with the next, which allocates nothing.
//
// Before them all stand the lanes of rain cloud (RAIN_LANES, #189), which are there only while the sky closes over
// ({@link CloudField.closing}).

/** Numbers an instance has: its place (deg), foot (deg), scale and lane; its tile's rectangle (texels); its haze, opacity, softness and foot in the tile (deg). */
export const CLOUD_PLACE_SIZE = 4;

/** The gap's lane: none of the sky's. */
export const GAP_LANE = -1;

/** The atlas's tiles of a kind. */
const tilesOf = (kind: CloudLane['kind']): readonly CloudTile[] => CLOUD_TILES.filter((t) => t.kind === kind);

const modulo = (a: number, n: number): number => ((a % n) + n) % n;

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** An angle (deg) within −180…180. */
export const turned = (deg: number): number => modulo(deg + 180, 360) - 180;

/** The sun's elevations (deg) between which it takes its hold on the clouds, as it rises. */
export const CLOUD_SUN_UP_DEG = [-4, -1] as const;

/**
 * How far (deg) a tower or a bank sinks for the sun's sake: its top at elevation `top`, its middle
 * `away` from the sun's azimuth, `half` its width to either side, the sun at elevation `sun`.
 * Whole wherever it would come over or under the sun, eased off to its sides, and none for a sun
 * that has set. The clouds' vertex shader does the same (render/Sky.ts).
 */
export function sunkFor(sun: number, away: number, half: number, top: number): number {
  const over = Math.max(top + CLOUD_SUN_CLEARANCE_DEG - sun, 0);
  const near = 1 - smoothstep(half + CLOUD_SUN_CLEARANCE_DEG, half + CLOUD_SUN_CLEARANCE_DEG + CLOUD_SUN_EASE_DEG, away);
  return over * near * smoothstep(CLOUD_SUN_UP_DEG[0], CLOUD_SUN_UP_DEG[1], sun);
}

/** Whether a kind is thin and soft: it fades near the sun, and has no foot. */
export const isSoft = (kind: CloudLane['kind']): boolean => kind === 'wisp' || kind === 'streak';

/** How steeply the streak at a place of its lane (deg) rises to the right where they all slant by `slant`: each a little otherwise. The clouds' vertex shader does the same. */
export const slantOf = (place: number, slant: number): number => slant * (1 + STREAK_FAN * Math.sin(7 * place));

type SkyLane = CloudLane | RainLane | StreakLane;
/** The sky's lanes: those of a clear sky, then those that close it over, and a season's high streaks last, so that where there are none nothing of them is drawn (render/Sky.ts). */
export const SKY_LANES: readonly SkyLane[] = [...CLOUD_LANES, ...RAIN_LANES, ...STREAK_LANES];
const isRain = (lane: SkyLane): lane is RainLane => 'tone' in lane;
const isSeasons = (lane: SkyLane): lane is StreakLane => 'comes' in lane && !isRain(lane);
/** A tower or a bank of a clear sky, which a season may be without. */
const isHeap = (lane: SkyLane): boolean => !isRain(lane) && !isSoft(lane.kind);

const SALT = 0x5c10;
/** Salts of one place's draws. */
const DRAW = { there: 0, jitter: 1, tile: 2, scale: 3, foot: 4, huge: 5, tone: 6, comes: 7 } as const;

/** What stands at place `k` of a lane. */
export interface CloudPlace {
  /** Along the lane (deg), before it slides. */
  readonly at: number;
  readonly tile: CloudTile;
  readonly foot: number;
  /** Size over the painted one; 0 where the place is empty. */
  readonly scale: number;
}

/** One lane's places in the pool, and how far it has slid. */
class Lane {
  readonly count: number;
  readonly tiles: readonly CloudTile[];
  /** The first place held. */
  first = NaN;
  /** Degrees slid so far. */
  slid = 0;
  /** How much wider than painted its clouds are. */
  readonly stretch: number;

  constructor(
    readonly spec: SkyLane,
    readonly index: number,
    readonly from: number,
    private readonly seed: number,
  ) {
    this.count = Math.round(360 / spec.pitchDeg);
    this.tiles = tilesOf(spec.kind);
    this.stretch = isRain(spec) ? RAIN_STRETCH : spec.kind === 'streak' ? STREAK_STRETCH : 1;
  }

  private draw(k: number, what: number): number {
    return hash01(this.seed, k, SALT + (this.spec.salt ?? this.index) * 16 + what);
  }

  private between(range: readonly [number, number], k: number, what: number): number {
    return range[0] + (range[1] - range[0]) * this.draw(k, what);
  }

  /**
   * The tile at a place: never the one next to it on either side. Every other place draws freely,
   * and those between them draw from what their two neighbours left; with two tiles they alternate.
   */
  tileAt(k: number): CloudTile {
    const n = this.tiles.length;
    if (n < 3) return this.tiles[modulo(k, n)]!;
    if (modulo(k, 2) === 0) return this.tiles[this.free(k)]!;
    return this.tiles[this.pick(k, this.free(k - 1), this.free(k + 1), this.opener(k))]!;
  }

  /** The tile of an even place. */
  private free(k: number): number {
    return this.pick(k, this.opener(k), -1, -1);
  }

  /** The tile of the ride's first tower, for the places that may not have it as well; -1 for the rest. */
  private opener(k: number): number {
    return this.spec.kind === 'tower' && k !== 0 && Math.abs(k) <= CLOUD_FIRST_TOWER_ALONE ? this.pick(0, -1, -1, -1) : -1;
  }

  /** The draw of a place from all the tiles but three. */
  private pick(k: number, a: number, b: number, c: number): number {
    const n = this.tiles.length;
    let left = 0;
    for (let i = 0; i < n; i++) if (i !== a && i !== b && i !== c) left++;
    left = Math.floor(this.draw(k, DRAW.tile) * left);
    for (let i = 0; ; i++) if (i !== a && i !== b && i !== c && left-- === 0) return i;
  }

  /** A ride's first tower always stands in the window (CLOUD_FIRST_TOWER). */
  private opens(k: number): boolean {
    return this.spec.kind === 'tower' && k === 0;
  }

  at(k: number): number {
    if (this.opens(k)) {
      const { topDeg, rightDeg, sideDeg, lost } = CLOUD_FIRST_TOWER;
      const { rise, width } = this.tileAt(k);
      const scale = this.scaleAt(k);
      const span = (width / CLOUD_TEXELS_PER_DEG) * scale;
      const from = Math.max(rightDeg[0], sideDeg + (1 - lost) * span);
      const to = rightDeg[1] - (topDeg[1] - this.footAt(k) - rise * scale);
      // Oftener towards either end than between them, so that two rides differ in it.
      const along = (1 - Math.cos(Math.PI * this.draw(k, DRAW.jitter))) / 2;
      return from + (to - from) * along - span / 2;
    }
    return k * this.spec.pitchDeg + (this.draw(k, DRAW.jitter) * 2 - 1) * this.spec.jitterDeg;
  }

  scaleAt(k: number): number {
    if (this.opens(k)) {
      const { topDeg, spanDeg } = CLOUD_FIRST_TOWER;
      const { rise, width } = this.tileAt(k);
      const foot = this.footAt(k);
      const highest = Math.min(topDeg[1], foot + (rise * spanDeg * CLOUD_TEXELS_PER_DEG) / width);
      return (topDeg[0] + (highest - topDeg[0]) * this.draw(k, DRAW.scale) - foot) / rise;
    }
    const { share, huge, scale } = this.spec;
    if (this.draw(k, DRAW.there) >= share) return 0;
    return this.between(huge && this.draw(k, DRAW.huge) < huge.share ? huge.scale : scale, k, DRAW.scale);
  }

  footAt(k: number): number {
    return this.between(this.spec.footDeg, k, DRAW.foot);
  }

  /** What the shader is told of its look: its haze and its opacity; of a rain cloud, when it comes and its tone; of a season's streak, when it comes and its opacity. */
  lookAt(k: number, which: 0 | 1): number {
    const { spec } = this;
    if (isSeasons(spec)) return which === 0 ? this.between(spec.comes, k, DRAW.comes) : spec.opacity;
    if (!isRain(spec)) return which === 0 ? spec.haze : spec.opacity;
    return which === 0 ? this.between(spec.comes, k, DRAW.comes) : this.between(spec.tone, k, DRAW.tone);
  }
}

export class CloudField {
  /** Instances in the pool, in the order they are drawn: the farthest lane first. */
  readonly count: number;
  /** How many of them are not a season's high streaks: the first. */
  readonly common: number;
  /** Per instance: its place along the lane (deg), its foot (deg), its scale (0 for none), its lane. */
  readonly places: Float32Array;
  /** Per instance: its tile's left, bottom, width and height (fractions of the atlas). */
  readonly tiles: Float32Array;
  /** Per instance: haze and opacity (of a rain cloud, when it comes and its tone), its tile, its foot in the tile (deg). */
  readonly looks: Float32Array;
  /** Degrees each lane has slid, towards frame right; an array the shader reads. */
  readonly slid: Float32Array;
  /** The clouds in the view alone, in the same order: the first {@link inView} of each array (see {@link look}). */
  readonly view: { readonly places: Float32Array; readonly tiles: Float32Array; readonly looks: Float32Array };
  inView = 0;
  /** Whether the sky closes over, or is: without it the lanes of rain cloud are not there. */
  closing = false;
  /** Whether the heaps of a clear sky are there, and a season's high streaks (Palette.cloudHeaps, cloudStreaks). */
  heaps = true;
  streaks = false;
  /** How much higher than in their lanes the thin clouds lie (deg), how steeply the streaks slant (the rise over the run), and how soft a season's are. */
  lift = 0;
  slant = 0;
  soft = 0;
  /** How many of a season's there are, and how far the wisps are there, and the small torn ones (Palette.cloudStreaks, cloudWisps, cloudTorn): for the water, which mirrors them (render/water/cloudMirror.ts). */
  many = 0;
  wisps = 1;
  torn = 1;
  /** Whether that sky is breaking open (#304): the gap (render/Sky.ts) is then drawn after all of them, in the lane {@link GAP_LANE}. */
  opening = false;
  /** Which instances the view's arrays hold. */
  private readonly shown: Uint8Array;
  private readonly lanes: readonly Lane[];

  constructor(seed: number, lanes: readonly SkyLane[] = SKY_LANES) {
    let from = 0;
    this.lanes = lanes.map((spec, i) => {
      const lane = new Lane(spec, i, from, seed);
      from += lane.count;
      return lane;
    });
    this.count = from;
    this.common = this.lanes.find((lane) => isSeasons(lane.spec))?.from ?? from;
    this.places = new Float32Array(from * CLOUD_PLACE_SIZE);
    this.tiles = new Float32Array(from * CLOUD_PLACE_SIZE);
    this.looks = new Float32Array(from * CLOUD_PLACE_SIZE);
    this.slid = new Float32Array(lanes.length);
    const room = (from + 1) * CLOUD_PLACE_SIZE;
    this.view = { places: new Float32Array(room), tiles: new Float32Array(room), looks: new Float32Array(room) };
    this.shown = new Uint8Array(from + 1);
    this.move(0, 0);
  }

  /**
   * Slide the lanes to where `distance` (m) ridden and `time` (s) passed put them. Returns whether
   * any place was written over. Allocates nothing.
   */
  move(distance: number, time: number): boolean {
    let changed = false;
    for (let l = 0; l < this.lanes.length; l++) {
      const lane = this.lanes[l]!;
      const { spec, count } = lane;
      // The way the landscape slides past, against the travel (TRAVEL_SCREEN_X).
      const slid = -TRAVEL_SCREEN_X * ((distance / 1000) * spec.driftDegPerKm + (time / 60) * spec.windDegPerMin);
      lane.slid = slid;
      this.slid[l] = slid;
      const first = Math.ceil((-180 - slid) / spec.pitchDeg);
      if (first === lane.first) continue;
      const kept = Number.isNaN(lane.first) ? NaN : lane.first;
      for (let k = first; k < first + count; k++) {
        if (k >= kept && k < kept + count) continue;
        this.write(lane, k);
        // The lanes of rain cloud are in no view while they are not there.
        if (this.there(l)) changed = true;
      }
      lane.first = first;
    }
    return changed;
  }

  private write(lane: Lane, k: number): void {
    const o = (lane.from + modulo(k, lane.count)) * CLOUD_PLACE_SIZE;
    const tile = lane.tileAt(k);
    const { places, tiles, looks } = this;
    places[o] = lane.at(k);
    places[o + 1] = lane.footAt(k);
    places[o + 2] = lane.scaleAt(k);
    places[o + 3] = lane.index;
    tiles[o] = tile.x / CLOUD_ATLAS_WIDTH;
    tiles[o + 1] = tile.y / CLOUD_ATLAS_HEIGHT;
    tiles[o + 2] = tile.width / CLOUD_ATLAS_WIDTH;
    tiles[o + 3] = tile.height / CLOUD_ATLAS_HEIGHT;
    looks[o] = lane.lookAt(k, 0);
    looks[o + 1] = lane.lookAt(k, 1);
    looks[o + 2] = CLOUD_TILES.indexOf(tile);
    looks[o + 3] = tile.foot;
  }

  private there(lane: number): boolean {
    const { spec } = this.lanes[lane]!;
    return isRain(spec) ? this.closing : isSeasons(spec) ? this.streaks : this.heaps || !isHeap(spec);
  }

  private liftOf(spec: SkyLane): number {
    return isSoft(spec.kind) && !isRain(spec) ? this.lift : 0;
  }

  /** How much of the thin cloud in place `i` of the pool is there under a clear sky (0–1), as the clouds' vertex shader has it; 0 for a heap or a rain cloud. */
  thinThere(i: number): number {
    const { looks, places } = this;
    const o = i * CLOUD_PLACE_SIZE;
    const { spec } = this.lanes[places[o + 3]!]!;
    if (!isSoft(spec.kind) || isRain(spec) || places[o + 2] === 0) return 0;
    if (isSeasons(spec)) return looks[o + 1]! * smoothstep(looks[o]!, looks[o]! + STREAK_COMES_OVER, this.many);
    return looks[o + 1]! * (spec.torn ? this.torn : spec.kind === 'wisp' ? this.wisps : 1);
  }

  /**
   * Gather the clouds a camera sees into {@link view}: those any part of which may stand within
   * `half` degrees of the azimuth `heading` and between the elevations `low` and `high`. `rewritten` says the
   * last {@link move} wrote places over. Returns whether the view's arrays changed, which is
   * seldom. Allocates nothing.
   */
  look(heading: number, half: number, low: number, high: number, rewritten: boolean): boolean {
    const { places, tiles, looks, slid, view, shown } = this;
    let changed = rewritten;
    for (let i = 0; i < this.count; i++) {
      const o = i * CLOUD_PLACE_SIZE;
      const scale = this.there(places[o + 3]!) ? places[o + 2]! : 0;
      const wide = (tiles[o + 2]! * CLOUD_ATLAS_WIDTH * scale * this.lanes[places[o + 3]!]!.stretch) / CLOUD_TEXELS_PER_DEG;
      const tall = (tiles[o + 3]! * CLOUD_ATLAS_HEIGHT * scale) / CLOUD_TEXELS_PER_DEG;
      // One that slants reaches higher at one end and lower at the other.
      const leans = looks[o + 2]! >= FIRST_STREAK ? (Math.abs(this.slant) * (1 + STREAK_FAN) * wide) / 2 : 0;
      const bottom = places[o + 1]! - looks[o + 3]! * scale - leans + this.liftOf(this.lanes[places[o + 3]!]!.spec);
      const seen = scale > 0 && bottom < high && bottom + tall + 2 * leans > low && Math.abs(turned(places[o]! + slid[places[o + 3]!]! - heading)) < half + wide / 2 ? 1 : 0;
      if (seen !== shown[i]) changed = true;
      shown[i] = seen;
    }
    const gap = this.opening ? 1 : 0;
    if (gap !== shown[this.count]) changed = true;
    shown[this.count] = gap;
    if (!changed) return false;
    let n = 0;
    for (let k = 0; k < this.count; k++) {
      // A season's high streaks are behind all the others, though they stand after them.
      const i = (k + this.common) % this.count;
      if (!shown[i]) continue;
      const o = i * CLOUD_PLACE_SIZE;
      const to = n++ * CLOUD_PLACE_SIZE;
      for (let c = 0; c < CLOUD_PLACE_SIZE; c++) {
        view.places[to + c] = places[o + c]!;
        view.tiles[to + c] = tiles[o + c]!;
        view.looks[to + c] = looks[o + c]!;
      }
    }
    if (gap) view.places[n++ * CLOUD_PLACE_SIZE + 3] = GAP_LANE;
    this.inView = n;
    return true;
  }

  /**
   * Every cloud there is now: its lane's kind, its middle (deg of azimuth, −180…180), its span, and
   * its foot, bottom and top (deg), with the sun at an azimuth and elevation (deg). Allocates: for
   * tests and the debug handle.
   */
  clouds(sun?: { readonly azimuth: number; readonly elevation: number }): { kind: CloudLane['kind']; azimuth: number; span: number; foot: number; bottom: number; top: number }[] {
    const out = [];
    for (const lane of this.lanes) {
      if (!this.there(lane.index)) continue;
      for (let k = lane.first; k < lane.first + lane.count; k++) {
        const scale = lane.scaleAt(k);
        if (scale === 0) continue;
        const tile = lane.tileAt(k);
        const azimuth = turned(lane.at(k) + lane.slid);
        const span = (tile.width / CLOUD_TEXELS_PER_DEG) * scale * lane.stretch;
        const standing = lane.footAt(k) + this.liftOf(lane.spec);
        const height = (tile.height / CLOUD_TEXELS_PER_DEG) * scale;
        const top = standing - tile.foot * scale + height;
        const sunk = sun && !isSoft(lane.spec.kind) && !isRain(lane.spec) ? sunkFor(sun.elevation, Math.abs(turned(azimuth - sun.azimuth)), span / 2, top) : 0;
        out.push({ kind: lane.spec.kind, azimuth, span, foot: standing - sunk, bottom: top - height - sunk, top: top - sunk });
      }
    }
    return out;
  }
}
