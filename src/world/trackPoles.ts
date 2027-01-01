import { MIDDLE_BAND_MAX, TRACK_POLES } from '../config';
import { hash01 } from '../sim/random';
import { ridgeScale } from './coast';
import { farVillageAt } from './farVillages';
import type { FootprintSource } from './gauge';
import type { ChunkDescription } from './generate';
import { landUseIn, type LandRoad, type ParcelKind } from './landuse';
import { pylonsIn } from './pylons';
import { plainRidge } from './ridges';

/*
 * The wooden power poles beside some of the farm tracks (#302). Pure functions of (seed, world position), no Three.js.
 *
 * A line of them goes straight away from the railway beside a cross track that has fields on both sides, on the side it has no
 * ditch on, or past the one there, and grows small with distance. Its first pole is its end, with a stay to the ground; it stands beyond the
 * railway's own wires, so the two never cross. Its last wires end at a house where a village lies out there (world/farVillages.ts), and
 * else among the trees at the foot of the hills: none ends in the air.
 *
 * The poles that stand in the middle band belong to the chunk holding their track's middle; those beyond, and all the wires, are drawn with the
 * far band (render/pylonLayer.ts).
 */

/** A pole: how far out it stands, and how high (m). */
export interface TrackPole {
  readonly lateral: number;
  readonly height: number;
}
/** A line of them, all at one distance along the railway. */
export interface PoleLine {
  /** The farm track it goes beside. */
  readonly track: number;
  readonly x: number;
  /** In order out from the railway. */
  readonly poles: readonly TrackPole[];
  /** Where its last wires end: under a house's eaves, or among the trees (m; `x` as the line's). */
  readonly end: { readonly x: number; readonly lateral: number; readonly height: number };
}

const SALT = 0x30201;
const FIELDS: ReadonlySet<ParcelKind> = new Set<ParcelKind>(['paddy', 'field', 'bank', 'verge', 'farm']);

/** How far off a power line's tower they stand (m). */
export const PYLON_CLEAR_M = 14;

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

/** The poles beside a cross track, in its frame's distances; null for a track without any. */
function lineBeside(seed: number, road: LandRoad): PoleLine | null {
  const { share, firstM, spacingM, strayM, besideM, woodsM, hideM, heightM, armDownM } = TRACK_POLES;
  const draw = (id: number): number => hash01(seed, id, SALT);
  // Where neighbouring tracks call for one, the lowest draw has it.
  if (draw(road.id) >= Math.min(share, draw(road.id - 1), draw(road.id + 1))) return null;
  if (road.lateral0 > firstM - 2 || road.lateral1 < MIDDLE_BAND_MAX) return null;
  // How high the trees at the hills' foot stand there: at least so high, whatever hill is on them (world/generate.ts, ridgeHeight).
  if (plainRidge(seed, 0, road.x0) * ridgeScale(seed, road.x0, 0) < hideM) return null;
  const land = landUseIn(seed, road.x0 - 3, road.x1 + 3);
  if (land.parcels.some((p) => !FIELDS.has(p.kind))) return null;
  const x = Math.min(road.x0, ...land.ditches.filter((d) => d.track === road.id && d.axis === 'across' && d.x1 <= road.x0 + 0.01).map((d) => d.x0)) - besideM;
  // What its foot may not stand in: a track that meets this one from its side, and that one's ditch; a shed's or a stone's plot.
  const taken = [...land.roads, ...land.ditches, ...land.parcels.filter((p) => p.kind === 'verge')].filter((r) => r.id !== road.id && r.x0 < x + 0.3 && r.x1 > x - 0.3).sort((a, b) => a.lateral0 - b.lateral0);
  // The nearest place to `lateral` out of all of it: farther out, or, but for the first pole, nearer in.
  const beside = (lateral: number, inward: boolean): number => {
    let [out, back] = [lateral, lateral];
    for (const t of taken) if (out > t.lateral0 - 0.6 && out < t.lateral1 + 0.6) out = t.lateral1 + 0.7;
    for (const t of [...taken].reverse()) if (back > t.lateral0 - 0.6 && back < t.lateral1 + 0.6) back = t.lateral0 - 0.7;
    return inward && lateral - back < out - lateral ? back : out;
  };
  const village = farVillageAt(seed, x);
  const house = village?.houses.filter((h) => h.lateral < village.lateral + 8).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
  const end = house && Math.abs(house.x - x) < 24
    ? { x: house.x + Math.sign(x - house.x) * house.halfX * 0.6, lateral: house.lateral - house.halfLateral * 0.7, height: house.height * 0.6 }
    : null;
  const last = end ? end.lateral - 9 : village ? village.lateral + 60 : woodsM - 12;
  const poles: TrackPole[] = [];
  const n = Math.round((last - firstM) / spacingM);
  for (let i = 0; i <= n; i++) {
    const r = (k: number): number => hash01(seed, road.id, SALT + 1 + i * 2 + k);
    const lateral = beside(firstM + ((last - firstM) * i) / n + (i > 0 && i < n ? (r(0) * 2 - 1) * strayM : 0), i > 0);
    poles.push(Object.freeze({ lateral, height: between(heightM, r(1)) }));
  }
  // Nor through the foot of a power line's tower, and no line where a long plot leaves too little or too much between two of them.
  if (pylonsIn(seed, x - PYLON_CLEAR_M, x + PYLON_CLEAR_M).some(({ tower }) => Math.abs(tower.x - x) < PYLON_CLEAR_M && tower.lateral < (end?.lateral ?? woodsM) + PYLON_CLEAR_M)) return null;
  if (poles.some((p, i) => i > 0 && Math.abs((p.lateral - poles[i - 1]!.lateral) / spacingM - 1) > 0.6)) return null;
  return Object.freeze({ track: road.id, x, poles: Object.freeze(poles), end: Object.freeze(end ?? { x, lateral: woodsM, height: heightM[0] - armDownM }) });
}

/** The lines of poles whose track lies in [from, to) (world m), in world distances. */
export function poleLinesIn(seed: number, from: number, to: number): PoleLine[] {
  const out: PoleLine[] = [];
  for (const road of landUseIn(seed, from, to).roads) {
    if (road.kind !== 'track' || road.axis !== 'across' || road.x0 < from || road.x0 >= to) continue;
    const line = lineBeside(seed, road);
    if (line) out.push(line);
  }
  return out;
}

/** The mean of the poles' heights (m), which their shape is made at (render/groveShapes.ts). */
export const TRACK_POLE_M = (TRACK_POLES.heightM[0] + TRACK_POLES.heightM[1]) / 2;
/** How high a pole's wires hang from it: on its arm's insulators (m). */
export const wireHeight = (p: TrackPole): number => ((TRACK_POLE_M - TRACK_POLES.armDownM + TRACK_POLES.insulatorM) * p.height) / TRACK_POLE_M;

/** A pole in the middle band, in a chunk's frame. */
export interface FieldPole extends TrackPole {
  readonly x: number;
}

/** The poles of a chunk's own lines that stand in the middle band. */
export function generateTrackPoles(seed: number, start: number, end: number): FieldPole[] {
  return poleLinesIn(seed, start, end).flatMap(({ x, poles }) => poles.filter((p) => p.lateral < MIDDLE_BAND_MAX).map((p) => ({ ...p, x: x - start })));
}

/** The poles' footprints: the box round each, its cross arm's ends included. */
export const trackPoleFootprints: FootprintSource = (chunk: ChunkDescription, out) => {
  const { armM, radiusM } = TRACK_POLES;
  for (const p of chunk.middle.trackPoles) {
    out.push({ source: 'middle.trackPoles', kind: 'track-pole', x0: p.x - radiusM[0], x1: p.x + radiusM[0], lateral0: p.lateral - radiusM[0], lateral1: p.lateral + radiusM[0], bottom: 0, top: p.height });
    out.push({ source: 'middle.trackPoles', kind: 'track-pole-arm', x0: p.x - armM, x1: p.x + armM, lateral0: p.lateral - 0.1, lateral1: p.lateral + 0.1, bottom: p.height - 1.2, top: p.height });
  }
};
