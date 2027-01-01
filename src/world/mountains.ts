import { MOUNTAINS, RIDGE_LAYERS, WOODED_HILLS } from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import { biomeWeights, emptyWeights, segmentIndexAt, segmentStretches } from './biomes';
import { freezeAll, memoBySegment } from './memo';
import { plainRidge } from './ridges';

/*
 * The mountains (#272): along some stretches of the line, kilometres long, the two farthest ridges
 * rise into a range: a cone with a shoulder, a long broken crest or twin peaks, in the farthest, with
 * one leading peak and saddles between; the one before it stands as foothills across its flanks, so
 * the two lie over each other and the peak looks out over them. Between the ranges the ridges are
 * as they were. Pure in the seed and the place; no Three.js.
 */

/** A peak of a range: where along the line (world m), how high (m), and how far its flank falls to either side (m; up the line and on). */
export interface Peak {
  readonly at: number;
  readonly heightM: number;
  readonly flankM: readonly [before: number, after: number];
}

/** One range: where it lies along the line (world m), and its peaks in each of the ridges that rise, by layer; the first is that layer's leading one. */
export interface MountainRange {
  readonly from: number;
  readonly to: number;
  readonly peaks: Readonly<Record<number, readonly Peak[]>>;
}

const { cellM, share, places, viewM, openFrom, halfM, easeM, layers, kinds, tipM, saddleM, floor } = MOUNTAINS;
/** What a ridge has of a range, by its layer. */
const RISING = RIDGE_LAYERS.map((_, i) => layers.find(({ layer }) => layer === i));
const SALT_RANGE = 0x27201;
const SALT_PEAK = 0x27202;
const SALT_CREST = 0x27203;
const SALT_PLACE = 0x27204;
/** The farther of the two wooded ridges, which never rise. */
const WOODED = 1;

const between = ([a, b]: readonly [number, number], t: number): number => a + (b - a) * t;

/** Whether a coast lies within `reach` of a place on the line. */
function byTheSea(seed: number, at: number, reach: number): boolean {
  for (let k = segmentIndexAt(seed, at - reach); k <= segmentIndexAt(seed, at + reach); k++) {
    if (segmentStretches(seed, k).some((s) => s.biome === 'coast' && s.end > at - reach && s.start < at + reach)) return true;
  }
  return false;
}

const weights = emptyWeights();

/** How open the land before a place is (0–1), over what the window shows as the train goes by it. */
function openness(seed: number, at: number): number {
  let sum = 0;
  for (let i = -2; i <= 2; i++) {
    biomeWeights(seed, at + (i * viewM) / 2, weights);
    sum += (3 - Math.abs(i)) * (weights.paddies + weights.river + 0.4 * weights.village);
  }
  return sum / 9;
}

/** How low the wooded ridge before the farther two may lie there (0–1; world/ridges.ts, over which its hills never stand before a range): the lower, the more of a mountain looks over it. */
function clearing(seed: number, at: number): number {
  let sum = 0;
  for (let i = -2; i <= 2; i++) sum += plainRidge(seed, WOODED, at + i * 90);
  return 1 - sum / 5 / RIDGE_LAYERS[WOODED]!.maxHeight;
}

/** The range of one cell of the line, if it has one: wholly inside the cell, so a place asks its own alone. */
export const rangeIn = memoBySegment(6, (seed, cell): MountainRange | null => {
  if (hash01(seed, cell, SALT_RANGE) >= share) return null;
  const half = between(halfM, hash01(seed, cell, SALT_RANGE + 1));
  // Its middle clear of the sea, where the ridges go down to the water, and where the land before it is the
  // most open and the woods behind that the lowest, so that it is seen.
  let c = Number.NaN;
  let best = 0;
  for (let i = 0; i < places; i++) {
    const at = cell * cellM + half + ((cellM - 2 * half) * (i + hash01(seed, cell * 64 + i, SALT_PLACE))) / places;
    const open = openness(seed, at);
    const good = open * (0.2 + clearing(seed, at));
    if (open >= openFrom && good > best && !byTheSea(seed, at, half / 2)) [best, c] = [good, at];
  }
  if (best === 0) return null;
  const kind = kinds[Math.floor(hash01(seed, cell, SALT_RANGE + 2) * kinds.length)]!;
  const lead = between(kind.leadM, hash01(seed, cell, SALT_RANGE + 4));
  const peaks = Object.fromEntries(
    layers.map(({ layer }) => {
      // Each ridge leans to a side of its own, so the foothills stand now on the shoulder's side, now on the other.
      const side = hash01(seed, cell, SALT_RANGE + 0x10 + layer) < 0.5 ? -1 : 1;
      const own = kind.peaks[layer].map(({ offM, high, flankM }, i): Peak => {
        const r = (n: number): number => hash01(seed, cell * 64 + i * 8 + n, SALT_PEAK + layer * 0x100);
        return { at: c + side * between(offM, r(0)), heightM: lead * between(high, r(1)), flankM: [between(flankM, r(2)), between(flankM, r(3))] };
      });
      return [layer, freezeAll(own)];
    }),
  );
  return Object.freeze({ from: c - half, to: c + half, peaks: Object.freeze(peaks) });
});

/** How high a peak's hill stands at a place: a rounded tip, flanks that run out long and ever flatter. */
function hill({ at, heightM, flankM }: Peak, distance: number): number {
  const off = distance - at;
  const away = Math.sqrt(off * off + tipM * tipM) - tipM;
  // Either side its own length, the one passing into the other over the tip.
  const over = 0.5 + 0.5 * Math.tanh(off / tipM);
  return heightM * Math.exp(-away / (flankM[0] + (flankM[1] - flankM[0]) * over));
}

/** The spurs a crest runs over (0–1, `t` in their length): sharp heads and round hollows, with half as large ones on them, twice. */
const SPURS = [0.5, 0.3, 0.2] as const;
function spurs(seed: number, layer: number, t: number): number {
  let sum = 0;
  for (let o = 0; o < SPURS.length; o++) sum += SPURS[o]! * (1 - Math.abs(2 * valueNoise1D(seed, SALT_CREST + layer * 0x100 + o, t * (1 << o)) - 1));
  return sum;
}

/** How far (0–1) a place has passed over from the plain into a range. */
function risen(range: MountainRange, distance: number): number {
  const t = Math.min(Math.max(Math.min(distance - range.from, range.to - distance) / easeM, 0), 1);
  return t * t * t * (t * (6 * t - 15) + 10);
}

/** How far (0–1) ridge `layer` is a mountain at a world distance: 0 on the plain and on the wooded ridges, 1 in a range but for its two ends. */
export function mountainShare(seed: number, layer: number, distance: number): number {
  if (!RISING[layer]) return 0;
  const range = rangeIn(seed, Math.floor(distance / cellM));
  return range ? risen(range, distance) : 0;
}

/** How far (0–1) a range shows behind the woods that stand at a world distance: from the train one looks past them to far beyond its ends. */
export function rangeBehind(seed: number, distance: number): number {
  const { beforeM, easeM: over } = WOODED_HILLS.range;
  let behind = 0;
  for (let cell = Math.floor((distance - beforeM - over) / cellM); cell * cellM <= distance + beforeM + over; cell++) {
    const range = rangeIn(seed, cell);
    if (!range) continue;
    const t = Math.min(Math.max((Math.min(distance - range.from, range.to - distance) + beforeM + over) / over, 0), 1);
    behind = Math.max(behind, t * t * (3 - 2 * t));
  }
  return behind;
}

/**
 * The height (m) of ridge `layer` at a world distance: `plain`, what it has without mountains, passing over into
 * the range's along the stretch that has one. Continuous in distance; allocates nothing on a warm cache.
 */
export function withMountains(seed: number, layer: number, distance: number, plain: number): number {
  const spec = RISING[layer];
  if (!spec) return plain;
  const range = rangeIn(seed, Math.floor(distance / cellM));
  if (!range || distance <= range.from || distance >= range.to) return plain;
  // The hills grown together: the tallest, a little higher where two meet, so a saddle is round. The plain's own ridge is
  // one of them, lower than it was, so between the peaks it goes on and no gap falls to nothing.
  const hills = range.peaks[layer]!;
  let sum = Math.exp(Math.min(plain * floor[0], hills[0]!.heightM * floor[1]) / saddleM);
  for (const p of hills) sum += Math.exp(hill(p, distance) / saddleM);
  const ground = saddleM * Math.log(sum);
  // Its crest runs over spurs, but the leading peak keeps its height.
  const off = (distance - hills[0]!.at) / spec.spurM;
  const rough = (spec.rough * off * off) / (0.2 + off * off);
  return plain + (ground * (1 - rough * (1 - spurs(seed, layer, distance / spec.spurM))) - plain) * risen(range, distance);
}
