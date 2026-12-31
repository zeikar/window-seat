import { createRandom, type Random } from '../sim/random';
import { fbm } from './noise';

// The clouds' pictures (#134), painted once at startup into one atlas: towering heaps of billows,
// low banks, torn wisps and high streaks. A picture holds no colour and no hour, only masses of
// light, so one set serves every hour and the palette's light can move over it (render/Sky.ts):
//
// - R: the light a point takes under a high sun, G: under a low one at the side. Both are ramps
//   (CLOUD_LIGHT_RANGE), not yet cut into light and shade: the shader mixes the two by the
//   palette's sun and cuts the mix, so between two hours the light's edge travels over one cloud
//   instead of one picture fading into another;
// - B: the depth of the shade, 0 the deepest, 1 the palest (turned to the sky, high up);
// - A: how far inside the outline a point lies, as a ramp a few texels wide with the outline at a
//   half, so it cuts crisply at any size. In the wisps and streaks it is their opacity.
//
// The lights are painted ones, both higher and nearer the eye than any sun: lit from where the sun
// stands, a cloud breaks up into patches. The sun is always towards the right, as the palette's is.
//
// Rows run bottom first. Pure arithmetic on typed arrays, seeded: the same seed paints the same bytes.

/** Texels a degree of sky, at a cloud's own size. */
export const CLOUD_TEXELS_PER_DEG = 12;
/** What the light ramps' 0 and 1 stand for. */
export const CLOUD_LIGHT_RANGE = { from: -0.35, to: 1.15 } as const;
/** Texels inside and outside the outline over which a heap's coverage ramps. */
export const CLOUD_EDGE_TEXELS = 2.5;

type Vec3 = readonly [number, number, number];

interface PaintedLight {
  /** Towards it: right, up, towards the eye. */
  readonly towards: Vec3;
  /** How far it gathers into one mass on its side (0–1). */
  readonly gather: number;
}

const unit = (x: number, y: number, z: number): Vec3 => {
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
};

const HIGH_SUN: PaintedLight = { towards: unit(0.6, 0.64, 0.48), gather: 0.1 };
const LOW_SUN: PaintedLight = { towards: unit(0.74, 0.48, 0.47), gather: 0.32 };

/** A heap of billows: its size (deg) and the towers it is built of. */
interface Heap {
  readonly kind: 'tower' | 'bank';
  readonly width: number;
  readonly height: number;
  /** Place across (−1…1), height (0…1) and half-width (0…1) of each. */
  readonly towers: readonly Vec3[];
  /** The first billows' size, a share of the height. */
  readonly lump: number;
  /** Levels of smaller billows on them. */
  readonly levels: number;
  /** An anvil's head, spread out over its towers: its place across, its half-width, and how high its underside is in its middle (0…1). */
  readonly head?: Vec3;
}

/** A torn wisp or a high streak: its size as painted (deg). */
interface Shred {
  readonly kind: 'wisp' | 'streak';
  readonly width: number;
  readonly height: number;
}

export type CloudKind = Heap['kind'] | Shred['kind'];

const HEAPS: readonly Heap[] = [
  { kind: 'tower', width: 43, height: 12.8, lump: 0.2, levels: 3, towers: [[0.1, 1, 0.28], [0.38, 0.86, 0.22], [-0.2, 0.93, 0.26], [0.6, 0.64, 0.21], [-0.52, 0.82, 0.24], [-0.79, 0.52, 0.19], [0.82, 0.34, 0.16]] },
  { kind: 'tower', width: 36, height: 12.4, lump: 0.2, levels: 3, towers: [[-0.04, 1, 0.3], [-0.36, 0.88, 0.22], [0.28, 0.9, 0.24], [0.52, 0.72, 0.22], [-0.62, 0.64, 0.22], [-0.83, 0.38, 0.16], [0.72, 0.5, 0.2], [0.85, 0.3, 0.14]] },
  // Two apart: a lesser one and a tall, over one foot that stands higher than the hills.
  { kind: 'tower', width: 39, height: 11.4, lump: 0.2, levels: 3, towers: [[0.6, 1, 0.24], [0.4, 0.78, 0.2], [0.82, 0.6, 0.16], [0, 0.55, 0.6], [-0.6, 0.9, 0.22], [-0.78, 0.6, 0.18], [-0.44, 0.62, 0.16]] },
  // An anvil: one column that spreads out flat where it can rise no further.
  { kind: 'tower', width: 34, height: 12.6, lump: 0.19, levels: 3, towers: [[-0.05, 0.98, 0.26], [0.16, 0.86, 0.18], [-0.4, 0.7, 0.24], [-0.52, 0.7, 0.16], [0.42, 0.7, 0.24], [0.56, 0.7, 0.18], [0.84, 0.28, 0.15], [-0.76, 0.38, 0.18]], head: [0.02, 0.54, 0.5] },
  // A long wall, its top nearly level.
  { kind: 'tower', width: 40, height: 10.6, lump: 0.22, levels: 3, towers: [[-0.84, 0.56, 0.15], [-0.62, 0.84, 0.2], [-0.36, 0.96, 0.22], [-0.06, 0.9, 0.24], [0.22, 1, 0.2], [0.5, 0.88, 0.22], [0.7, 0.9, 0.16], [0.86, 0.5, 0.13]] },
  { kind: 'bank', width: 36, height: 4.6, lump: 0.34, levels: 2, towers: [[-0.6, 0.7, 0.4], [-0.1, 1, 0.36], [0.34, 0.74, 0.3], [0.7, 0.5, 0.3]] },
  { kind: 'bank', width: 30, height: 5, lump: 0.32, levels: 2, towers: [[-0.5, 0.6, 0.45], [0.2, 1, 0.4], [0.66, 0.66, 0.32]] },
  { kind: 'bank', width: 38, height: 3.6, lump: 0.36, levels: 2, towers: [[-0.7, 0.9, 0.3], [-0.25, 0.6, 0.35], [0.2, 1, 0.3], [0.66, 0.76, 0.34]] },
];

const SHREDS: readonly Shred[] = [
  { kind: 'wisp', width: 15, height: 3.6 },
  { kind: 'wisp', width: 11, height: 2.8 },
  { kind: 'wisp', width: 18, height: 3.2 },
  { kind: 'wisp', width: 8, height: 2.4 },
  { kind: 'streak', width: 21, height: 8 },
  { kind: 'streak', width: 21, height: 8 },
];
/** How much wider than painted a streak lies: its fibres run along it, and need no more texels that way. */
export const STREAK_STRETCH = 2;

/** Clear sky round a heap within its tile (deg), below its foot and above its top. */
const MARGIN = { side: 2, below: 0.9, above: 1.1 } as const;

/** Rows cleared at every tile's bottom: below where a heap's foot has faded out. */
const CLEAR_ROWS = 3;

/** One cloud in the atlas. */
export interface CloudTile {
  readonly kind: CloudKind;
  /** Its texels: left, bottom, width, height. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** How far its foot is above the tile's bottom (deg; a shred's middle). */
  readonly foot: number;
  /** How far its top is above its foot (deg). */
  readonly rise: number;
}

/** The atlas's size. */
export const CLOUD_ATLAS_WIDTH = 1024;
export const CLOUD_ATLAS_HEIGHT = 612;
/** The order the tiles are laid out in: found by trying, as the one that leaves the least room between them. */
const LAID = [12, 13, 2, 1, 4, 5, 10, 9, 3, 8, 0, 6, 7, 11];

/** Lay the tiles out, each as low down as it finds room, and there as far to the left. */
function layOut(): readonly CloudTile[] {
  const px = CLOUD_TEXELS_PER_DEG;
  const texels = (deg: number): number => Math.ceil((deg * px) / 4) * 4;
  const wanted = [
    ...HEAPS.map((h) => ({ kind: h.kind, width: texels(h.width + 2 * MARGIN.side), height: texels(h.height + MARGIN.below + MARGIN.above), foot: MARGIN.below, rise: h.height })),
    ...SHREDS.map((s) => ({ kind: s.kind, width: texels(s.width), height: texels(s.height), foot: s.height / 2, rise: s.height / 2 })),
  ];
  // How high the atlas is filled so far, at every fourth texel across.
  const filled = new Array<number>(CLOUD_ATLAS_WIDTH / 4).fill(0);
  const tiles: CloudTile[] = [];
  for (const i of LAID) {
    const t = wanted[i]!;
    const across = t.width / 4;
    let x = 0;
    let y = Infinity;
    for (let c = 0; c + across <= filled.length; c++) {
      // It lies lowest just past a higher one, if anywhere.
      if (c > 0 && filled[c] === filled[c - 1]) continue;
      let over = 0;
      for (let k = c; k < c + across; k++) over = Math.max(over, filled[k]!);
      if (over < y) [x, y] = [c, over];
    }
    filled.fill(y + t.height, x, x + across);
    tiles[i] = { ...t, x: x * 4, y };
  }
  return tiles;
}

/** Every cloud in the atlas: the towers, the banks, and from {@link FIRST_SHRED} on the wisps and the streaks. */
export const CLOUD_TILES: readonly CloudTile[] = layOut();
export const FIRST_SHRED = HEAPS.length;
export const FIRST_STREAK = CLOUD_TILES.findIndex((t) => t.kind === 'streak');

/** A cloud is drawn as a strip this many quads wide, trimmed to its shape ({@link trimClouds}). */
export const CLOUD_COLUMNS = 8;

/**
 * How little of each tile holds its cloud: at each edge between its {@link CLOUD_COLUMNS}, the
 * lowest and the highest of its height (0…1) a strip must reach so that none is cut off. Clear
 * sky costs as much to shade as cloud, and a heap's tile has much of it over its shoulders.
 */
export function trimClouds({ width, data }: CloudAtlas): Float32Array<ArrayBuffer> {
  const edges = CLOUD_COLUMNS + 1;
  const trims = new Float32Array(CLOUD_TILES.length * edges * 2);
  for (const [i, t] of CLOUD_TILES.entries()) {
    for (let e = 0; e < edges; e++) {
      // What the quads on both sides of the edge hold, and a texel more for the filtering.
      const from = Math.max(Math.floor(((e - 1) / CLOUD_COLUMNS) * t.width) - 1, 0);
      const to = Math.min(Math.ceil(((e + 1) / CLOUD_COLUMNS) * t.width) + 1, t.width);
      let low = t.height;
      let high = 0;
      for (let y = 0; y < t.height; y++) {
        for (let x = from; x < to; x++) {
          if (data[((t.y + y) * width + t.x + x) * 4 + 3]! < 2) continue;
          if (y < low) low = y;
          high = y + 1;
          break;
        }
      }
      if (high === 0) low = 0;
      trims[(i * edges + e) * 2] = Math.max(low - 1, 0) / t.height;
      trims[(i * edges + e) * 2 + 1] = Math.min(high + 1, t.height) / t.height;
    }
  }
  return trims;
}

/** How far a cloud's outline is held inside its strip (texels): what the filter reads beside a texel. */
const SNUG_TEXELS = 1.5;

/**
 * {@link trimClouds}' strips drawn in as far as they go with straight lines from edge to edge, for Low, which feels
 * every clear pixel: each edge down to where the lines to its neighbours still pass over all the cloud between them,
 * half the way at a time, so that none keeps its neighbour out. An eighth less of a tower's strip.
 */
export function snugClouds({ width, data }: CloudAtlas, trims: Float32Array): Float32Array<ArrayBuffer> {
  const edges = CLOUD_COLUMNS + 1;
  const snug = new Float32Array(trims);
  for (const [i, t] of CLOUD_TILES.entries()) {
    // Per column of texels, how high its cloud reaches (0: none), and how far down from the top (each a share of the tile's height).
    const reach = [new Float32Array(t.width), new Float32Array(t.width)] as const;
    for (let x = 0; x < t.width; x++) {
      for (let y = 0; y < t.height; y++) {
        if (data[((t.y + y) * width + t.x + x) * 4 + 3]! < 2) continue;
        reach[0][x] = Math.min(y + 1 + SNUG_TEXELS, t.height) / t.height;
        reach[1][x] ||= Math.min(t.height - y + SNUG_TEXELS, t.height) / t.height;
      }
    }
    for (const [side, held] of reach.entries()) {
      const at = (e: number): number => (i * edges + e) * 2 + 1 - side;
      const line = Float32Array.from({ length: edges }, (_, e) => (side ? 1 - snug[at(e)]! : snug[at(e)]!));
      for (let round = 0; round < 16; round++) {
        for (let e = 0; e < edges; e++) {
          let least = 0;
          const from = Math.max(Math.floor(((e - 1) / CLOUD_COLUMNS) * t.width) - 2, 0);
          const to = Math.min(Math.ceil(((e + 1) / CLOUD_COLUMNS) * t.width) + 2, t.width);
          for (let x = from; x < to; x++) {
            if (held[x] === 0) continue;
            for (const beside of [x - SNUG_TEXELS, x + 1 + SNUG_TEXELS]) {
              const off = clamp01(beside / t.width) * CLOUD_COLUMNS - e;
              const share = 1 - Math.abs(off);
              // Another quad's, or its neighbour's own to hold.
              if (share <= 1e-3) continue;
              least = Math.max(least, (held[x]! - (1 - share) * line[off < 0 ? e - 1 : e + 1 < edges ? e + 1 : e]!) / share);
            }
          }
          if (least < line[e]!) line[e] = (line[e]! + least) / 2;
        }
      }
      for (let e = 0; e < edges; e++) snug[at(e)] = side ? 1 - line[e]! : line[e]!;
    }
  }
  return snug;
}

export interface CloudAtlas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array<ArrayBuffer>;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The grain every outline and light's edge is ragged by: one tiling square, each cloud reading it from its own place. */
const GRAIN = 256;
/** The masses' turn to the light and their shadows are found on every fourth texel. */
const COARSE = 4;
/** Deeper than any billow. */
const NOTHING = -1e6;

/** The largest tile's buffers, shared by every heap. */
class Heights {
  readonly z: Float32Array;
  readonly edge: Float32Array;
  readonly fine: Float32Array;
  readonly mid: Float32Array;
  readonly spare: Float32Array;
  readonly sum: Float64Array;
  constructor(texels: number, width: number) {
    this.z = new Float32Array(texels);
    this.edge = new Float32Array(texels);
    this.fine = new Float32Array(texels);
    this.mid = new Float32Array(texels);
    this.spare = new Float32Array(texels);
    this.sum = new Float64Array(width);
  }
}

/** Draw a row of one billow, a ball of radius `r0` at `bx` and height `bz` towards the eye, its outline ragged. */
function billowRow(z: Float32Array, edge: Float32Array, grain: Float32Array, o: number, from: number, to: number, go: number, gx: number, bx: number, dy2: number, bz: number, r0: number, ragged: number): void {
  for (let x = from; x <= to; x++) {
    const i = o + x;
    const r = r0 + grain[go + ((x + gx) & (GRAIN - 1))]! * ragged;
    const dx = x - bx;
    const d2 = dx * dx + dy2;
    if (d2 < r * r && bz + r > z[i]!) {
      const front = bz + Math.sqrt(r * r - d2);
      if (front > z[i]!) z[i] = front;
    }
    if (edge[i]! < CLOUD_EDGE_TEXELS) {
      const inside = r - Math.sqrt(d2);
      if (inside > edge[i]!) edge[i] = inside;
    }
  }
}

/** The towers' outline over a place across the heap (−1…1): 0 at the foot, 1 its height. */
function towersAt(heap: Heap, u: number): number {
  let top = 0;
  for (const [at, high, half] of heap.towers) {
    const d = (u - at) / half;
    if (Math.abs(d) < 1) top = Math.max(top, high * Math.sqrt(1 - d ** 4));
  }
  return top;
}

/** The billows of an anvil's head, and how deep it is at its tips, a share of the height: small ones there, so that it frays. */
const HEAD_BILLOWS = 150;
const HEAD_TIP = 0.025;
/** How far its tips hang below its middle, a share of the height. */
const HEAD_DROOP = 0.12;

/** One of a heap's big billows: its middle, its radius (texels) and its levels of smaller ones. */
interface Billow {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly r: number;
  readonly levels: number;
}

/** Builds a heap: big billows from its foot up to its towers' outline, each with smaller ones on its head, shoulders and front. */
class HeapBuilder {
  constructor(
    private readonly heights: Heights,
    private readonly w: number,
    private readonly h: number,
    private readonly grain: Float32Array,
    private readonly gx: number,
    private readonly gy: number,
    private readonly rng: Random,
  ) {}

  build(heap: Heap, foot: number): void {
    const { rng } = this;
    const px = CLOUD_TEXELS_PER_DEG;
    const w = heap.width * px;
    const h = heap.height * px;
    const lump = heap.lump * h;
    // Its core, far back: whatever the billows leave open in front, no sky shows through it.
    const core = 0.7 * lump;
    for (let u = -1; u <= 1; u += (2 * core) / w) {
      const top = towersAt(heap, u) * h - 1.4 * core;
      for (let y = 0; y < top; y += core) this.billow(this.w / 2 + (u * w) / 2, foot + y, -2 * lump, core, 0);
    }
    const big: Billow[] = heap.head ? this.spread(heap.head, w, h, foot, lump) : [];
    const n = Math.round(((w * h) / (lump * lump)) * 2.2);
    for (let i = 0; i < n; i++) {
      const u = rng.next() * 2 - 1;
      const top = towersAt(heap, u);
      if (top < 0.06) continue;
      const r = lump * mix(0.55, 1.05, rng.next()) * mix(0.5, 1, Math.min(top * 1.3, 1));
      const y = Math.max(top * h - r, 0) * Math.sqrt(rng.next());
      const z = (rng.next() - 0.55) * lump * 1.1 - Math.abs(u) * lump * 0.6 + (1 - y / h) * lump * 0.7;
      big.push({ x: this.w / 2 + (u * w) / 2, y: foot + y, z, r, levels: heap.levels });
    }
    // The foremost first: what they hide is then never built.
    big.sort((a, b) => b.z + b.r - a.z - a.r);
    for (const { x, y, z, r, levels } of big) this.billow(x, y, z, r, levels);
  }

  /** An anvil's head: nearly level above, its underside sloping up from the neck to its tips, each billow as deep as it is there. */
  private spread([at, half, low]: Vec3, w: number, h: number, foot: number, lump: number): Billow[] {
    const { rng } = this;
    const out: Billow[] = [];
    for (let i = 0; i < HEAD_BILLOWS; i++) {
      const d = ((i + rng.next()) / HEAD_BILLOWS) * 2 - 1;
      const thick = mix(1 - low, HEAD_TIP, Math.abs(d) ** 1.2) * h;
      const r = Math.min(thick / 2, lump) * mix(0.75, 1, rng.next());
      const y = mix(h - thick + r, h - r, rng.next() ** 0.6) - HEAD_DROOP * d * d * h;
      out.push({ x: this.w / 2 + ((at + d * half) * w) / 2, y: foot + y, z: (rng.next() - 0.4 - Math.abs(d) * 0.3) * lump, r, levels: 2 });
    }
    return out;
  }

  private billow(x: number, y: number, z: number, r: number, level: number): void {
    const { heights, w, h, rng } = this;
    // Behind what is there already, and not at the outline: neither it nor what grows on it shows.
    const at = Math.min(Math.max(Math.round(y), 0), h - 1) * w + Math.min(Math.max(Math.round(x), 0), w - 1);
    if (heights.z[at]! > z + 0.8 * r && heights.edge[at]! >= CLOUD_EDGE_TEXELS) return;
    const ragged = 0.18 * r + 0.24 * Math.min(r, 0.4 * CLOUD_TEXELS_PER_DEG);
    const reach = r + 0.4 * ragged + CLOUD_EDGE_TEXELS;
    const y1 = Math.min(Math.floor(y + reach), h - 1);
    for (let row = Math.max(Math.ceil(y - reach), 0); row <= y1; row++) {
      // Only as wide as it is at this height.
      const half = Math.sqrt(reach * reach - (row - y) ** 2);
      const from = Math.max(Math.ceil(x - half), 0);
      const to = Math.min(Math.floor(x + half), w - 1);
      billowRow(heights.z, heights.edge, this.grain, row * w, from, to, ((row + this.gy) & (GRAIN - 1)) * GRAIN, this.gx, x, (row - y) ** 2, z, r, ragged);
    }
    if (level <= 0 || r < 2) return;
    const n = level >= 3 ? 11 : level === 2 ? 10 : 6;
    for (let i = 0; i < n; i++) {
      const a = rng.next() * Math.PI * 2;
      const front = rng.next() * 1.1 - 0.12;
      const s = Math.sqrt(Math.max(1 - front * front, 0));
      let up = Math.sin(a) * s;
      if (up < -0.25 && rng.next() < 0.7) up = -up;
      const out = r * mix(0.7, 0.92, rng.next());
      this.billow(x + Math.cos(a) * s * out, y + up * out, z + front * out, r * mix(0.3, 0.62, rng.next() ** 1.2), level - 1);
    }
  }
}

function blurRow(a: Float32Array, b: Float32Array, o: number, w: number, radius: number, k: number): void {
  let s = a[o]! * (radius + 1);
  for (let x = 1; x <= radius; x++) s += a[o + (x < w ? x : w - 1)]!;
  for (let x = 0; x < w; x++) {
    b[o + x] = s * k;
    const next = x + radius + 1;
    const last = x - radius;
    s += a[o + (next < w ? next : w - 1)]! - a[o + (last > 0 ? last : 0)]!;
  }
}

function slideRow(sum: Float64Array, b: Float32Array, add: number, drop: number, a: Float32Array, o: number, w: number, k: number): void {
  for (let x = 0; x < w; x++) {
    a[o + x] = sum[x]! * k;
    sum[x] = sum[x]! + b[add + x]! - b[drop + x]!;
  }
}

function addRow(sum: Float64Array, b: Float32Array, o: number, w: number, k: number): void {
  for (let x = 0; x < w; x++) sum[x] = sum[x]! + b[o + x]! * k;
}

/** Box blur `a` in place, `passes` times; `b` and `sum` are scratch. */
function blur(a: Float32Array, b: Float32Array, sum: Float64Array, w: number, h: number, radius: number, passes: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const k = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) blurRow(a, b, y * w, w, r, k);
    sum.fill(0);
    addRow(sum, b, 0, w, r + 1);
    for (let y = 1; y <= r; y++) addRow(sum, b, Math.min(y, h - 1) * w, w, 1);
    for (let y = 0; y < h; y++) slideRow(sum, b, Math.min(y + r + 1, h - 1) * w, Math.max(y - r, 0) * w, a, y * w, w, k);
  }
  return a;
}

/** Every fourth texel of a picture, each the mean of a few round it. */
function coarseOf(a: Float32Array, w: number, h: number, cw: number, ch: number): Float32Array {
  const out = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const y0 = Math.min(y * COARSE, h - 1) * w;
    const y1 = Math.min(y * COARSE + 2, h - 1) * w;
    for (let x = 0; x < cw; x++) {
      const x0 = Math.min(x * COARSE, w - 1);
      const x1 = Math.min(x * COARSE + 2, w - 1);
      out[y * cw + x] = (a[y0 + x0]! + a[y0 + x1]! + a[y1 + x0]! + a[y1 + x1]!) / 4;
    }
  }
  return out;
}

/** Steps along the light in search of what stands in it. */
const SHADOW_STEPS = 14;

/** A row of a heap's own shadow, 0–1.4: how far what stands between it and the light rises over the ray to it. */
function ownShadowRow(out: Float32Array, z: Float32Array, y: number, cw: number, ch: number, size: number, dx: Float64Array, dy: Float64Array, rise: Float64Array): void {
  for (let x = 0; x < cw; x++) {
    const from = z[y * cw + x]! + 0.03 * size;
    let over = 0;
    for (let s = 0; s < SHADOW_STEPS; s++) {
      const xx = (x + dx[s]! + 0.5) | 0;
      const yy = (y + dy[s]! + 0.5) | 0;
      if (xx >= cw || yy >= ch) break;
      const d = z[yy * cw + xx]! - from - rise[s]!;
      if (d > over) over = d;
    }
    out[y * cw + x] = Math.min(over / (0.09 * size), 1.4);
  }
}

/** A row of the masses' light: their turn to it, less the heap's own shadow and the shade that climbs from its foot. */
function massRow(out: Float32Array, mass: Float32Array, broad: Float32Array, own: Float32Array, y: number, cw: number, ch: number, light: PaintedLight, fall: number): void {
  const [lx, ly, lz] = light.towards;
  const g = light.gather;
  const below = y > 0 ? cw : 0;
  const above = y < ch - 1 ? cw : 0;
  const ky = cw / ((below + above) * COARSE);
  for (let x = 0; x < cw; x++) {
    const i = y * cw + x;
    const l = x > 0 ? 1 : 0;
    const r = x < cw - 1 ? 1 : 0;
    const kx = 1 / ((l + r) * COARSE);
    const ax = (mass[i + r]! - mass[i - l]!) * kx * 1.2;
    const ay = (mass[i + above]! - mass[i - below]!) * ky * 1.2;
    const bx = (broad[i + r]! - broad[i - l]!) * kx * 1.1;
    const by = (broad[i + above]! - broad[i - below]!) * ky * 1.1;
    out[i] =
      ((0.34 + 0.3 * g) * (lz - ax * lx - ay * ly)) / Math.sqrt(ax * ax + ay * ay + 1) +
      ((0.4 + 0.16 * g) * (lz - bx * lx - by * ly)) / Math.sqrt(bx * bx + by * by + 1) +
      g * 0.32 * ((x / cw) * 2 - 1) -
      (0.6 - 0.36 * g) * Math.min(own[i]!, 1) -
      fall;
  }
}

/** A row of the finished tile: the masses lead, the billows break their border, the smallest nick it. */
function heapRow(
  data: Uint8Array, d0: number, y: number, w: number, h: number, cw: number, heights: Heights, broad: Float32Array, high: Float32Array, low: Float32Array,
  grain: Float32Array, go: number, gx: number, up: number, size: number,
): void {
  const { z, edge, fine, mid } = heights;
  const px = CLOUD_TEXELS_PER_DEG;
  const o = y * w;
  const below = y > 1 ? 2 * w : 0;
  const above = y < h - 2 ? 2 * w : 0;
  const ky = w / (below + above);
  const [hx, hy, hz] = HIGH_SUN.towards;
  const [lx, ly, lz] = LOW_SUN.towards;
  const highBillow = 0.5 - 0.1 * HIGH_SUN.gather;
  const lowBillow = 0.5 - 0.1 * LOW_SUN.gather;
  const { from, to } = CLOUD_LIGHT_RANGE;
  const scale = 1 / (to - from);
  const j = (y / COARSE) | 0;
  const v = y / COARSE - j;
  for (let x = 0; x < w; x++) {
    const i = o + x;
    if (edge[i]! <= -CLOUD_EDGE_TEXELS) continue;
    const l = x > 1 ? 2 : 0;
    const r = x < w - 2 ? 2 : 0;
    const kx = 1 / (l + r);
    const fx = (fine[i + r]! - fine[i - l]!) * kx * 0.8;
    const fy = (fine[i + above]! - fine[i - below]!) * ky * 0.8;
    const fn = 1 / Math.sqrt(fx * fx + fy * fy + 1);
    const mx = (mid[i + r]! - mid[i - l]!) * kx * 0.9;
    const my = (mid[i + above]! - mid[i - below]!) * ky * 0.9;
    const mn = 1 / Math.sqrt(mx * mx + my * my + 1);
    // The coarse pictures between their texels.
    const c = (x / COARSE) | 0;
    const u = x / COARSE - c;
    const k = j * cw + c;
    const k00 = (1 - u) * (1 - v);
    const k10 = u * (1 - v);
    const k01 = (1 - u) * v;
    const k11 = u * v;
    const broadAt = broad[k]! * k00 + broad[k + 1]! * k10 + broad[k + cw]! * k01 + broad[k + cw + 1]! * k11;
    const highAt = high[k]! * k00 + high[k + 1]! * k10 + high[k + cw]! * k01 + high[k + cw + 1]! * k11;
    const lowAt = low[k]! * k00 + low[k + 1]! * k10 + low[k + cw]! * k01 + low[k + cw + 1]! * k11;
    const g = grain[go + ((x + gx) & (GRAIN - 1))]!;
    // The creases between billows lie under the surface round about.
    const crease = clamp01(((mid[i]! - z[i]!) / (0.1 * px)) * 0.35 + ((broadAt - mid[i]!) / (0.035 * size)) * 0.5);
    const same = g * 0.14 - 0.34 * crease;
    const sunHigh = highAt + highBillow * (hz - mx * hx - my * hy) * mn + 0.12 * (hz - fx * hx - fy * hy) * fn + same;
    const sunLow = lowAt + lowBillow * (lz - mx * lx - my * ly) * mn + 0.12 * (lz - fx * lx - fy * ly) * fn + same;
    const tone = 0.42 - 0.27 * my * mn - 0.15 * fy * fn + 0.3 * (up - 0.4) + g * 0.2 - 0.3 * crease;
    const d = d0 + x * 4;
    data[d] = clamp01((sunHigh - from) * scale) * 255 + 0.5;
    data[d + 1] = clamp01((sunLow - from) * scale) * 255 + 0.5;
    data[d + 2] = clamp01(tone) * 255 + 0.5;
    data[d + 3] = clamp01(0.5 + edge[i]! / (2 * CLOUD_EDGE_TEXELS)) * 255 + 0.5;
  }
}

/** How far down a heap its foot's shade reaches. */
const FOOT_SHADE = 0.44;

function paintHeap(atlas: Uint8Array, tile: CloudTile, heap: Heap, heights: Heights, grain: Float32Array, rng: Random): void {
  const { width: w, height: h } = tile;
  const texels = w * h;
  const px = CLOUD_TEXELS_PER_DEG;
  const foot = tile.foot * px;
  const size = heap.height * px;
  const { z, edge, fine, mid, spare, sum } = heights;
  const gx = rng.int(0, GRAIN - 1);
  const gy = rng.int(0, GRAIN - 1);
  z.fill(NOTHING, 0, texels);
  edge.fill(-CLOUD_EDGE_TEXELS, 0, texels);
  new HeapBuilder(heights, w, h, grain, gx, gy, rng).build(heap, foot);
  // The open sky lies a little behind the deepest billow, so the outline falls away.
  let back = 1e9;
  for (let i = 0; i < texels; i++) if (z[i]! > NOTHING && z[i]! < back) back = z[i]!;
  back -= 0.2 * px;
  for (let i = 0; i < texels; i++) if (z[i] === NOTHING) z[i] = back;

  // The surface at four sizes: its grain, its billows, its lumps and the whole.
  fine.set(z.subarray(0, texels));
  mid.set(fine.subarray(0, texels));
  blur(fine, spare, sum, w, h, 0.05 * px, 1);
  blur(mid, spare, sum, w, h, Math.min(0.022 * size, 0.35 * px), 2);
  const cw = Math.ceil(w / COARSE) + 1;
  const ch = Math.ceil(h / COARSE) + 1;
  const midC = coarseOf(mid, w, h, cw, ch);
  const broad = coarseOf(z, w, h, cw, ch);
  const mass = broad.slice();
  blur(broad, spare, sum, cw, ch, (0.075 * size) / COARSE, 2);
  blur(mass, spare, sum, cw, ch, (0.16 * size) / COARSE, 2);

  const own = new Float32Array(cw * ch);
  const dx = new Float64Array(SHADOW_STEPS);
  const dy = new Float64Array(SHADOW_STEPS);
  const rise = new Float64Array(SHADOW_STEPS);
  const lit = (light: PaintedLight): Float32Array => {
    const [lx, ly, lz] = light.towards;
    const flat = Math.hypot(lx, ly);
    for (let s = 0; s < SHADOW_STEPS; s++) {
      const d = ((s + 1) / SHADOW_STEPS) ** 1.5 * 0.55 * size;
      dx[s] = ((lx / flat) * d) / COARSE;
      dy[s] = ((ly / flat) * d) / COARSE;
      rise[s] = (lz / flat) * d;
    }
    for (let y = 0; y < ch; y++) ownShadowRow(own, midC, y, cw, ch, size, dx, dy, rise);
    blur(own, spare, sum, cw, ch, 1, 1);
    const out = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) massRow(out, mass, broad, own, y, cw, ch, light, FOOT_SHADE * (1 - clamp01((y * COARSE - foot) / size)) ** 1.5);
    return out;
  };
  const high = lit(HIGH_SUN);
  const low = lit(LOW_SUN);
  for (let y = 0; y < h; y++) {
    heapRow(atlas, ((tile.y + y) * CLOUD_ATLAS_WIDTH + tile.x) * 4, y, w, h, cw, heights, broad, high, low, grain, ((y + gy) & (GRAIN - 1)) * GRAIN, gx, clamp01((y - foot) / size), size);
  }
}

/** A row of a torn wisp: flat below, heaped a little above, trailing off downwind. */
function wispRow(data: Uint8Array, d0: number, y: number, w: number, h: number, tear: Float32Array, o: number, sx: number, grain: Float32Array, go: number): void {
  const hw = w / 2;
  const hh = h / 3.2;
  for (let x = 0; x < w; x++) {
    const t = tear[o + ((x + sx) & (GRAIN - 1))]!;
    const g = grain[go + ((x + sx) & (GRAIN - 1))]!;
    const u = (x + 0.5 - hw) / hw;
    const v = (y + 0.5 - h / 2 - 0.05 * (x - hw) - g * hh * 1.6) / hh;
    const vv = v > 0 ? v : v * 2.2;
    const body = 1 - Math.sqrt(u * u * (u < 0 ? 0.85 : 1) + vv * vv);
    if (body <= 0) continue;
    const alpha = smooth(0, 0.16, 0.62 * t + 0.38 * (g + 0.5) - 0.54 + 0.3 * body) * smooth(0, 0.3, body) * mix(1, 0.35, smooth(0.1, -0.8, u)) * 0.9;
    const light = clamp01(0.55 + 0.4 * smooth(-0.5, 0.5, v + (t - 0.5) * 2));
    const d = d0 + x * 4;
    data[d] = light * 255 + 0.5;
    data[d + 1] = (light - 0.08) * 255 + 0.5;
    data[d + 2] = 191;
    data[d + 3] = alpha * 255 + 0.5;
  }
}

/** A row of high streaks: long fibres, in patches that fade out before the tile's edge. */
function streakRow(data: Uint8Array, d0: number, y: number, w: number, h: number, fibres: Float32Array, tear: Float32Array, sx: number): void {
  const v = ((y + 0.5) / h) * 2 - 1;
  for (let x = 0; x < w; x++) {
    const u = ((x + 0.5) / w) * 2 - 1;
    const body = (1 - u * u) * (1 - v * v);
    const along = x + (sx >> 1);
    const column = along & (GRAIN - 1);
    // Between two rows of fibres, or a streak would go down in steps.
    const at = y + 0.1 * STREAK_STRETCH * (x - w / 2) + 10 * tear[column]! + 4 * GRAIN;
    const row = Math.floor(at);
    const fibre = mix(fibres[(row & (GRAIN - 1)) * GRAIN + column]!, fibres[((row + 1) & (GRAIN - 1)) * GRAIN + column]!, at - row);
    const patch = tear[(((y + sx) >> 2) & (GRAIN - 1)) * GRAIN + ((along >> 1) & (GRAIN - 1))]!;
    const alpha = 0.55 * smooth(0.45, 0.85, fibre) * smooth(0.36, 0.6, patch) * smooth(0, 0.5, body);
    const d = d0 + x * 4;
    data[d] = 230;
    data[d + 1] = 215;
    data[d + 2] = 204;
    data[d + 3] = alpha * 255 + 0.5;
  }
}

/** Paint every cloud. */
export function paintCloudAtlas(seed: number): CloudAtlas {
  const data = new Uint8Array(CLOUD_ATLAS_WIDTH * CLOUD_ATLAS_HEIGHT * 4);
  const rng = createRandom(seed);
  const cells = Math.round(GRAIN / (1.3 * CLOUD_TEXELS_PER_DEG));
  const grain = fbm(GRAIN, GRAIN, cells, cells, 4, rng);
  for (let i = 0; i < grain.length; i++) grain[i] = grain[i]! - 0.5;
  const tear = fbm(GRAIN, GRAIN, 6, 14, 4, rng);
  const fibres = fbm(GRAIN, GRAIN, 3, 64, 2, rng);
  const largest = CLOUD_TILES.reduce((a, t) => Math.max(a, t.width * t.height), 0);
  const heights = new Heights(largest, CLOUD_ATLAS_WIDTH);
  CLOUD_TILES.forEach((tile, i) => {
    const own = createRandom(seed + 11 * (i + 1));
    const heap = HEAPS[i];
    if (heap) {
      paintHeap(data, tile, heap, heights, grain, own);
      return;
    }
    const sx = own.int(0, GRAIN - 1);
    const sy = own.int(0, GRAIN - 1);
    for (let y = 0; y < tile.height; y++) {
      const d0 = ((tile.y + y) * CLOUD_ATLAS_WIDTH + tile.x) * 4;
      const row = ((y + sy) & (GRAIN - 1)) * GRAIN;
      if (tile.kind === 'wisp') wispRow(data, d0, y, tile.width, tile.height, tear, row, sx, grain, row);
      else streakRow(data, d0, y, tile.width, tile.height, fibres, tear, sx);
    }
  });
  // A heap is solid to its tile's bottom, where the sky's shader has long faded it out: clear the
  // last rows, or they would bleed as a hairline into the tile below.
  for (const tile of CLOUD_TILES) {
    for (let y = 0; y < CLEAR_ROWS; y++) {
      const d0 = ((tile.y + y) * CLOUD_ATLAS_WIDTH + tile.x) * 4;
      for (let x = 0; x < tile.width; x++) data[d0 + 4 * x + 3] = 0;
    }
  }
  return { width: CLOUD_ATLAS_WIDTH, height: CLOUD_ATLAS_HEIGHT, data };
}
