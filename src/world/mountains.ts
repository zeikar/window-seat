import { MOUNTAINS, RIDGE_LAYERS } from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import { biomeWeights, emptyWeights, segmentIndexAt, segmentStretches } from './biomes';
import { freezeAll, memoBySegment } from './memo';
import { plainRidge } from './ridges';

/*
 * The mountains (#272): along some stretches of the line, kilometres long, the two farthest ridges
 * rise into a range. The farthest has one leading peak with lower ones about it and saddles
 * between; the one before it stands as foothills, tall to one side of the peak and low before it, so
 * the two lie over each other and the peak looks out between them. Between the ranges the ridges
 * are as they were. Pure in the seed and the place; no Three.js.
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

const { cellM, share, places, viewM, halfM, easeM, layers, tipM, saddleM } = MOUNTAINS;
/** What a ridge has of a range, by its layer. */
const RISING = RIDGE_LAYERS.map((_, i) => layers.find(({ layer }) => layer === i));
const SALT_RANGE = 0x27201;
const SALT_PEAK = 0x27202;
const SALT_CREST = 0x27203;
const SALT_PLACE = 0x27204;
/** The farther of the two ridges that keep their woods and never rise. */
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

/** How low the wooded ridge before the farther two lies there (0–1): the lower, the more of a mountain looks over it. */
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
    const open = openness(seed, at) * (0.2 + clearing(seed, at));
    if (open > best && !byTheSea(seed, at, half / 2)) [best, c] = [open, at];
  }
  if (best === 0) return null;
  // Which side the foothills are tall on, and the range's lesser peaks nearer.
  const side = hash01(seed, cell, SALT_RANGE + 3) < 0.5 ? -1 : 1;
  const peaks = Object.fromEntries(
    layers.map(({ layer, peaks: specs }) => [
      layer,
      freezeAll(
        specs.map(({ offM, heightM, flankM }, i): Peak => {
          const r = (n: number): number => hash01(seed, cell * 64 + i * 8 + n, SALT_PEAK + layer * 0x100);
          return { at: c + side * between(offM, r(0)), heightM: between(heightM, r(1)), flankM: [between(flankM, r(2)), between(flankM, r(3))] };
        }),
      ),
    ]),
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

/**
 * The height (m) of ridge `layer` at a world distance: `plain`, what it has without mountains, passing over into
 * the range's along the stretch that has one. Continuous in distance; allocates nothing on a warm cache.
 */
export function withMountains(seed: number, layer: number, distance: number, plain: number): number {
  const spec = RISING[layer];
  if (!spec) return plain;
  const range = rangeIn(seed, Math.floor(distance / cellM));
  if (!range || distance <= range.from || distance >= range.to) return plain;
  const t = Math.min(Math.min(distance - range.from, range.to - distance) / easeM, 1);
  const rise = t * t * t * (t * (6 * t - 15) + 10);
  // The hills grown together: the tallest, a little higher where two meet, so a saddle is round.
  let sum = 0;
  for (const p of range.peaks[layer]!) sum += Math.exp(hill(p, distance) / saddleM);
  const ground = saddleM * Math.log(sum);
  // Its crest runs over spurs, but the leading peak keeps its height.
  const off = (distance - range.peaks[layer]![0]!.at) / spec.spurM;
  const rough = (spec.rough * off * off) / (0.2 + off * off);
  return plain + (ground * (1 - rough * (1 - spurs(seed, layer, distance / spec.spurM))) - plain) * rise;
}
