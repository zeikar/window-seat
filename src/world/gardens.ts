import { GARDEN_BEDS, KITCHEN_GARDEN, YARD_GROUND } from '../config';
import { hash01 } from '../sim/random';
import type { YardCrop } from './forests';
import type { HamletLot } from './hamlets';
import { lotCharacter, overlapsAny, type LandBox, type LandParcel } from './landuse';

/*
 * The ground of a hamlet's gardens and yards (#350), as people who live there keep it. Pure functions of (seed, lot),
 * no Three.js; drawn in the middle band's ground (render/parcels.ts).
 *
 * - A garden is a few beds of dug earth, no two alike, in bands out from the line with trodden paths between them: each band is cut
 *   into beds of its own lengths, and through a wide garden one path runs from front to back. A bed has one crop, low ones
 *   before the tall, so that each is seen over the one before it; here and there one is dug and not yet sown, or left to the grass.
 * - Some gardens are nobody's any more, or never were dug: mown grass. They are most in a fading hamlet, and far out, where no bed is told from another.
 * - Over a yard leads a worn way from the gate to the door, with stepping stones in some.
 */

/** What a hamlet's ground has on it: a bed of dug earth, or the way worn over a yard. */
export type YardGround = GardenBed | YardWay;
export interface GardenBed extends LandBox {
  kind: 'bed';
  /** What grows in it, or null for bare earth. */
  crop: YardCrop | null;
  /** Its greens (0–1), dark to light. */
  tone: number;
  /** Nothing of it stands: its greens are the ground's alone. */
  painted?: true;
}
export interface YardWay {
  kind: 'way';
  /** From the gate to the door, its middle line, and how wide it is worn (m). */
  x0: number;
  lateral0: number;
  x1: number;
  lateral1: number;
  wide: number;
  /** Stepping stones lie in it. */
  stones: boolean;
  /** The yard's own shade (GroundStrip.shade), that they are of one earth. */
  shade: number;
}
/** A row of one crop, from `x0` to `x1`; or, `deep` (m), ranks of it from there back. */
export interface BedRow {
  crop: YardCrop;
  lateral: number;
  deep?: number;
  x0: number;
  x1: number;
}

const SALT_DUG = 0x35001;
const SALT_BAND = 0x35041;
const SALT_BED = 0x35101;

/** The low crops, and the tall, and how often each is grown. */
export const LOW = ['greens', 'imo', 'negi', 'aubergine', 'greens', 'taro', 'imo', 'greens'] as const satisfies readonly YardCrop[];
export const TALL = ['corn', 'cucumber', 'tomato', 'cucumber', 'tomato'] as const satisfies readonly YardCrop[];
/** How light each crop's leaves are, which the ground of its bed has too, far off where no plant stands on it. */
const TONES: Readonly<Partial<Record<YardCrop, number>>> = { greens: 0.95, imo: 0.25, negi: 0.55, aubergine: 0.15, taro: 0.5, corn: 0.7, cucumber: 0.55, tomato: 0.35, himawari: 0.6 };

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

/** The shortest bed there is (m), in the narrow strip of garden beside some yards: the least of GARDEN_BEDS' lengths has no room there, and the strip would lie bare. */
const SHORTEST_M = 1.9;
/** And the shallowest (m), in front of a yard that leaves little behind it. */
const SHALLOWEST_M = 1.1;
/** How much farther in from its front edge a garden's first bed may begin (m). */
const FRONT_M = 0.4;

/** Whether a lot's garden is dug, or grass. */
export function isDug(seed: number, p: LandParcel, lot: HamletLot): boolean {
  const g = lot.garden;
  // Where there is no room for a bed it is grass too.
  if (g.lateral0 >= KITCHEN_GARDEN.dugM || g.x1 - g.x0 < SHORTEST_M + KITCHEN_GARDEN.edgeM + KITCHEN_GARDEN.openM || g.lateral1 - g.lateral0 < SHALLOWEST_M + KITCHEN_GARDEN.edgeM + KITCHEN_GARDEN.openM + FRONT_M) return false;
  // Most are, whoever lives there: in a fading hamlet fewer.
  return hash01(seed, p.id, SALT_DUG) < KITCHEN_GARDEN.share[lot.built ? 0 : 1]! * (0.4 + 0.6 * Math.min(lotCharacter(seed, p.id).rows, 1));
}

/** The beds of a lot's garden, in its parcel's frame, none of them under what is `taken`; nearest the line first. */
export function gardenBeds(seed: number, p: LandParcel, lot: HamletLot, taken: readonly LandBox[]): GardenBed[] {
  if (!isDug(seed, p, lot)) return [];
  const { edgeM, openM, sunflowers } = KITCHEN_GARDEN;
  const { depthM, lengthM, pathM, gapM, throughM, bare, left, broad } = GARDEN_BEDS;
  const band = (k: number): number => hash01(seed, p.id, SALT_BAND + k);
  const g = lot.garden;
  // In from the lot's walls and hedges; less from its own yard, where there is none.
  const inset = (at: number, edge: number): number => (Math.abs(at - edge) < 1e-6 ? edgeM : openM);
  const x0 = g.x0 + inset(g.x0, p.x0);
  const x1 = g.x1 - inset(g.x1, p.x1);
  const l1 = g.lateral1 - inset(g.lateral1, p.lateral1);
  const from = g.lateral0 + inset(g.lateral0, p.lateral0) + FRONT_M * band(0);
  if (x1 - x0 < SHORTEST_M) return [];
  // Farther out they lie broader: a bed there is a few pixels deep, and each is two triangles.
  const broader = (l: number): number => (l < KITCHEN_GARDEN.lowM ? 1 : l < KITCHEN_GARDEN.farM ? broad[0] : broad[1]);
  const bands: [number, number][] = [];
  for (let l = from, k = 1; l1 - l >= SHALLOWEST_M; k++) {
    const by = broader(l);
    const depth = by * between(depthM, band(4 * k));
    // The last takes what is left, unless that is too little for one.
    const end = l1 - l - depth < by * (depthM[0] + pathM[0]) ? Math.min(l1, l + by * (depthM[1] + 0.3)) : l + depth;
    bands.push([l, end]);
    l = end + by * between(pathM, band(4 * k + 1));
  }
  // The path through it from front to back, as far out as one is seen.
  const wide = x1 - x0;
  const mid = x0 + wide * (0.34 + 0.32 * band(1));
  const spans: readonly (readonly [number, number])[] = wide > throughM ? [[x0, mid - pathM[0] / 2], [mid + pathM[0] / 2, x1]] : [[x0, x1]];
  // At the back the tall ones, in a garden of more than one band.
  const tall = bands.length < 2 ? (band(2) < 0.35 ? 0 : 1) : bands.length - (bands.length > 3 ? 1 + Math.floor(band(2) * 1.6) : Math.floor(band(2) * 1.7));
  const out: GardenBed[] = [];
  let n = 0;
  let last: YardCrop | null = null;
  const pickOf = (of: readonly YardCrop[], r: number): YardCrop => {
    const at = Math.floor(r * of.length);
    // Never two beds of one crop side by side.
    for (let i = 0; i < of.length; i++) if (of[(at + i) % of.length] !== last) return of[(at + i) % of.length]!;
    return of[at]!;
  };
  bands.forEach(([a, b], k) => {
    for (const [s0, s1] of a < KITCHEN_GARDEN.lowM ? spans : [[x0, x1] as const]) {
      const long = s1 - s0;
      const want = broader(a) * between(lengthM, band(4 * k + 2));
      const count = Math.max(1, Math.min(Math.round(long / want), Math.floor((long + gapM[0]) / (lengthM[0] + gapM[0]))));
      const gap = between(gapM, band(4 * k + 3));
      // Cut unevenly: each has its own share of the length.
      const share = Array.from({ length: count }, (_, i) => 0.7 + 0.6 * hash01(seed, p.id, SALT_BED + (n + i) * 8));
      const sum = share.reduce((t, s) => t + s, 0);
      let at = s0;
      for (let i = 0; i < count; i++) {
        const r = (j: number): number => hash01(seed, p.id, SALT_BED + n * 8 + j);
        const width = ((long - gap * (count - 1)) * share[i]!) / sum;
        // None quite as deep as the next.
        const box: LandBox = { x0: at, x1: at + width, lateral0: a + 0.16 * r(1), lateral1: b - 0.28 * r(2) };
        at += width + gap;
        n++;
        if ((out.length > 0 && r(3) < left) || overlapsAny(taken, box.x0 - 0.2, box.x1 + 0.2, box.lateral0 - 0.2, box.lateral1 + 0.2)) continue;
        const back = k >= tall;
        const crop: YardCrop | null = r(4) < bare ? null : back ? (k === bands.length - 1 && r(6) < sunflowers ? 'himawari' : pickOf(TALL, r(5))) : pickOf(LOW, r(5));
        last = crop;
        out.push({ kind: 'bed', ...box, crop, tone: crop ? TONES[crop] ?? 0.5 : 0.5 });
      }
    }
  });
  return out;
}

const isLow = (c: YardCrop): c is (typeof LOW)[number] => (LOW as readonly YardCrop[]).includes(c);
/** Whether a bed's plants stand on it one by one, or only green its ground: the low ones far out, and where there is no room under a tree. */
export const standsIn = (b: GardenBed): boolean => b.crop !== null && !b.painted && b.lateral1 < (isLow(b.crop) ? KITCHEN_GARDEN.lowM : KITCHEN_GARDEN.farM);

/** What a bed is planted in, or null where nothing stands: a low crop in ranks over all of it, a tall one in a row towards its back. */
export function bedRow(b: GardenBed): BedRow | null {
  if (!b.crop || !standsIn(b)) return null;
  const deep = b.lateral1 - b.lateral0;
  const along = { crop: b.crop, x0: b.x0 + 0.12, x1: b.x1 - 0.12 };
  const [front, back] = GARDEN_BEDS.earthM;
  if (isLow(b.crop)) {
    const room = deep - front - back;
    const lies = room * GARDEN_BEDS.lies[b.crop];
    return { ...along, lateral: b.lateral0 + front + 0.45 * (room - lies), deep: lies };
  }
  const at = Math.max(Math.min(GARDEN_BEDS.rowAt * deep, deep - KITCHEN_GARDEN.halfM - 0.02), deep / 2);
  return { ...along, lateral: b.lateral0 + at };
}

/** The flowers by a house's wall, one of them to a bed. */
export const FLOWERS = ['ajisai', 'ajisai', 'hana'] as const satisfies readonly YardCrop[];
export const isFlower = (c: YardCrop): boolean => (FLOWERS as readonly YardCrop[]).includes(c);

/** The way worn from a lot's gate to its house's door, or null where the door is at it. */
export function yardWay(lot: HamletLot, door: { x: number; lateral: number }, r: number, shade: number): YardWay | null {
  const { x, lateral } = lot.entrance;
  if (Math.hypot(door.x - x, door.lateral - lateral) < 0.5) return null;
  return { kind: 'way', x0: x, lateral0: lateral, x1: door.x, lateral1: door.lateral, wide: YARD_GROUND.wayM, stones: r < YARD_GROUND.stones, shade };
}
