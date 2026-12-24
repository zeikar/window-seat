import type { DayLine } from '../sim/DayClock';
import { nextFeature, nextStop } from './line';
import { tunnelHiddenAhead } from './tunnel';

/** Segments to look for a tunnel in: a passage goes no further, and stations are 2–4 km apart. */
const TUNNEL_SEGMENTS = 3;

/** What the passing day (sim/DayClock.ts) asks of a seed's line. Pure; allocates nothing on a warm cache. */
export function dayLine(seed: number): DayLine {
  return {
    hiddenAhead: (distance) => tunnelHiddenAhead(seed, distance),
    tunnelAhead: (distance) => {
      const tunnel = nextFeature(seed, 'tunnel', distance, TUNNEL_SEGMENTS);
      return tunnel ? tunnel.start - distance : Infinity;
    },
    stopAhead: (distance) => nextStop(seed, distance).stop - distance,
  };
}
