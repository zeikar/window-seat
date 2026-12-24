import { HUT, LOOP_TRACK_SPACING_M, PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M, STATION_ROOF_BACK_HEIGHT_M, STATION_ROOF_FRONT_LATERAL_M } from '../config';
import { segmentIndexAt } from './biomes';
import { segmentFeatures, type StationFeature } from './line';
import { hutLook, roofSpan } from './stations';

/*
 * What keeps the rain off (#190): a tunnel, a station's roof and a waiting hut's. No two lie near each other
 * (config.ts, FEATURE_SPACING_M), so there is at most one before the window. Pure; no Three.js.
 */

/** Where no rain falls: along the line (world distances, m), out from it (lateral, m) and under `top` (m over the ground datum). */
export interface Shelter {
  from: number;
  to: number;
  lateral0: number;
  lateral1: number;
  top: number;
}

/** How far along the line a shelter is still looked for (m): the middle distance of the window's view. */
const REACH_M = 60;
const ROOF = roofSpan();
/** Out and up to here a tunnel's hill keeps it off (m). */
const HILL_M = 1000;

export const createShelter = (): Shelter => ({ from: 0, to: 0, lateral0: 0, lateral1: 0, top: 0 });

/** The shelter before the window at a distance along a seed's line, written into `out`; one with no length where there is none. Allocates nothing on a warm layout cache. */
export function shelterAt(seed: number, distance: number, out: Shelter): Shelter {
  out.from = out.to = 0;
  let nearest = REACH_M;
  const k = segmentIndexAt(seed, distance);
  for (let s = Math.max(k - 1, 0); s <= k + 1; s++) {
    const features = segmentFeatures(seed, s);
    for (let i = 0; i < features.length; i++) {
      const f = features[i]!;
      const away = Math.max(f.start - distance, distance - f.end, 0);
      if (away > nearest || (f.kind !== 'tunnel' && f.kind !== 'station')) continue;
      nearest = away;
      if (f.kind === 'station') roofOf(seed, f, out);
      else {
        out.from = f.start;
        out.to = f.end;
        out.lateral0 = -HILL_M;
        out.lateral1 = HILL_M;
        out.top = HILL_M;
      }
    }
  }
  return out;
}

function roofOf(seed: number, f: StationFeature, out: Shelter): void {
  if (f.doors === 'right') {
    out.from = Math.max(f.stop + ROOF.from, f.start);
    out.to = Math.min(f.stop + ROOF.to, f.end);
    out.lateral0 = STATION_ROOF_FRONT_LATERAL_M;
    out.lateral1 = PLATFORM_BACK_LATERAL_M;
    out.top = STATION_ROOF_BACK_HEIGHT_M;
    return;
  }
  const middle = f.stop + hutLook(seed, f.segment).side * HUT.offsetM;
  out.from = middle - HUT.widthM / 2;
  out.to = middle + HUT.widthM / 2;
  out.lateral0 = LOOP_TRACK_SPACING_M + HUT.frontM;
  out.lateral1 = LOOP_TRACK_SPACING_M + HUT.backM;
  out.top = PLATFORM_HEIGHT_M + HUT.eavesM;
}
