import { BLOCK, HUT, LOOP_TRACK_SPACING_M, PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M, SHELTER, STATION_HOUSE, STATION_ROOF_BACK_HEIGHT_M, STATION_ROOF_FRONT_LATERAL_M, WAGON } from '../config';
import { segmentIndexAt } from './biomes';
import { segmentFeatures, type StationFeature } from './line';
import { stationLook, type StationMake } from './stationLooks';
import { hutLook, roofSpan } from './stations';

/*
 * What keeps the rain off (#190): a tunnel, and what a station has over its platform (world/stationLooks.ts):
 * a roof, a waiting hut or a shelter, a house's eaves, or nothing. No two lie near each other
 * (config.ts, FEATURE_SPACING_M), so there is at most one before the window. Pure; no Three.js.
 */

/** Where no rain falls: along the line (world distances, m), out from it (lateral, m) and under `top` (m over the ground datum). */
export interface Shelter {
  from: number;
  to: number;
  lateral0: number;
  lateral1: number;
  top: number;
  /** How far out from its place beside the line the platform it is over stands (m): across a passing loop, or none near. */
  deck: number;
}

/** How far along the line a shelter is still looked for (m): the middle distance of the window's view. */
const REACH_M = 60;
/** Out and up to here a tunnel's hill keeps it off (m). */
const HILL_M = 1000;

export const createShelter = (): Shelter => ({ from: 0, to: 0, lateral0: 0, lateral1: 0, top: 0, deck: HILL_M });

/** The shelter before the window at a distance along a seed's line, written into `out`; one with no length where there is none, as at a station open to the sky. Allocates nothing on a warm layout cache. */
export function shelterAt(seed: number, distance: number, out: Shelter): Shelter {
  out.from = out.to = 0;
  out.deck = HILL_M;
  let nearest = REACH_M;
  const k = segmentIndexAt(seed, distance);
  for (let s = Math.max(k - 1, 0); s <= k + 1; s++) {
    const features = segmentFeatures(seed, s);
    for (let i = 0; i < features.length; i++) {
      const f = features[i]!;
      const away = Math.max(f.start - distance, distance - f.end, 0);
      if (away > nearest || (f.kind !== 'tunnel' && f.kind !== 'station')) continue;
      nearest = away;
      if (f.kind === 'station') {
        roofOf(seed, f, out);
        out.deck = f.doors === 'left' ? LOOP_TRACK_SPACING_M : 0;
      } else {
        out.deck = HILL_M;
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

/** What a make other than `roof` and `hut` has over a part of its platform: along from the stop (m, as config.ts measures it), out from the line, and its eaves over the platform. */
const COVER: Readonly<Partial<Record<StationMake, { readonly from: number; readonly to: number; readonly frontM: number; readonly backM: number; readonly topM: number }>>> = {
  shelter: { from: SHELTER.offsetM - SHELTER.widthM / 2, to: SHELTER.offsetM + SHELTER.widthM / 2, frontM: SHELTER.frontM, backM: SHELTER.backM, topM: HUT.eavesM },
  house: { from: STATION_HOUSE.from, to: STATION_HOUSE.to, frontM: STATION_HOUSE.eavesAtM, backM: STATION_HOUSE.backM, topM: STATION_HOUSE.eavesM },
  wagon: { from: WAGON.offsetM - WAGON.lengthM / 2, to: WAGON.offsetM + WAGON.lengthM / 2, frontM: WAGON.frontM, backM: WAGON.backM, topM: WAGON.topM },
  block: { from: BLOCK.offsetM - BLOCK.widthM / 2, to: BLOCK.offsetM + BLOCK.widthM / 2, frontM: LOOP_TRACK_SPACING_M + BLOCK.frontM, backM: LOOP_TRACK_SPACING_M + BLOCK.backM, topM: BLOCK.topM },
};

/** The last station asked for, whose look takes some dealing (stationLooks.ts): the same one, frame after frame. */
const last = { seed: NaN, segment: NaN, roof: createShelter() };

/** The cover of a station's platform before the window, by its look; none over one that is open to the sky. */
function roofOf(seed: number, f: StationFeature, out: Shelter): void {
  if (last.seed !== seed || last.segment !== f.segment) {
    layRoof(seed, f, last.roof);
    last.seed = seed;
    last.segment = f.segment;
  }
  const { from, to, lateral0, lateral1, top } = last.roof;
  out.from = from;
  out.to = to;
  out.lateral0 = lateral0;
  out.lateral1 = lateral1;
  out.top = top;
}

function layRoof(seed: number, f: StationFeature, out: Shelter): void {
  const { make, roofed, side } = stationLook(seed, f.segment);
  if (roofed) {
    const { from, to } = roofSpan(side);
    out.from = Math.max(f.stop + from, f.start);
    out.to = Math.min(f.stop + to, f.end);
    out.lateral0 = STATION_ROOF_FRONT_LATERAL_M;
    out.lateral1 = PLATFORM_BACK_LATERAL_M;
    out.top = STATION_ROOF_BACK_HEIGHT_M;
    return;
  }
  if (make === 'hut') {
    const middle = f.stop + hutLook(seed, f.segment).side * HUT.offsetM;
    out.from = middle - HUT.widthM / 2;
    out.to = middle + HUT.widthM / 2;
    out.lateral0 = LOOP_TRACK_SPACING_M + HUT.frontM;
    out.lateral1 = LOOP_TRACK_SPACING_M + HUT.backM;
    out.top = PLATFORM_HEIGHT_M + HUT.eavesM;
    return;
  }
  const cover = COVER[make];
  if (!cover) {
    out.from = out.to = 0;
    return;
  }
  out.from = f.stop + (side > 0 ? cover.from : -cover.to);
  out.to = f.stop + (side > 0 ? cover.to : -cover.from);
  out.lateral0 = cover.frontM;
  out.lateral1 = cover.backM;
  out.top = PLATFORM_HEIGHT_M + cover.topM;
}
