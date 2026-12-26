import { TRACK_RISE } from '../config';
import { BIOMES, biomeWeights, emptyWeights, segmentIndexAt, segmentStart } from './biomes';
import { cuttingsIn } from './cutting';
import { featuresIn } from './line';
import { memoBySegment } from './memo';

/*
 * The line's rise and fall (#256): its bank climbs out over the paddies and by the sea, where the land then lies
 * open below the window, and comes down to TRACK_BED_HEIGHT for whatever is built to that height: the
 * stations with their loops, the crossings, the bridges, the tunnels and the cuttings. So all of those go by
 * one height still, and only the bank, the poles beside it and the eye go by this. Pure.
 */

/** A place the line lies low for (world m), with the level ground either side of it. */
interface Low {
  readonly from: number;
  readonly to: number;
}

const { keepM, rampM, biomeM } = TRACK_RISE;
/** Farther than this from a place that keeps it low, the line is as high as the land there lets it (m). */
const REACH_M = rampM + Math.max(...Object.values(keepM));

const lowsOf = memoBySegment(4, (seed, k): readonly Low[] => {
  const from = segmentStart(seed, k) - REACH_M;
  const to = segmentStart(seed, k + 1) + REACH_M;
  const lows: Low[] = featuresIn(seed, from, to).map((f) => {
    const keep = keepM[f.kind];
    const loop = f.kind === 'station' ? f.loop : null;
    return { from: Math.min(f.start, loop?.start ?? f.start) - keep, to: Math.max(f.end, loop?.end ?? f.end) + keep };
  });
  for (const c of cuttingsIn(seed, from, to)) lows.push({ from: c.x0 - keepM.cutting, to: c.x1 + keepM.cutting });
  return Object.freeze(lows);
});

const weights = emptyWeights();

/** How far above TRACK_BED_HEIGHT the track lies at a world distance (m). Allocates nothing on a warm cache. */
export function trackRise(seed: number, distance: number): number {
  const lows = lowsOf(seed, segmentIndexAt(seed, distance));
  let free = 1;
  for (let i = 0; i < lows.length && free > 0; i++) {
    const low = lows[i]!;
    const t = Math.min(Math.max(low.from - distance, distance - low.to, 0) / rampM, 1);
    // Multiplied, not the least of them: between two places the line goes over a rounded top.
    free *= t * t * t * (t * (6 * t - 15) + 10);
  }
  if (free === 0) return 0;
  biomeWeights(seed, distance, weights);
  let height = 0;
  for (let i = 0; i < BIOMES.length; i++) height += weights[BIOMES[i]!] * biomeM[BIOMES[i]!];
  return free * height;
}
