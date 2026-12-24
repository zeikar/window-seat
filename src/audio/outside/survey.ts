import { featuresIn, type StationFeature } from '../../world/line';
import { crossingSignal } from '../../world/crossings';
import { strikesOf } from '../../world/loop';
import { shoreLateral } from '../../world/coast';
import { landUseAt, type ParcelKind } from '../../world/landuse';
import { hash01 } from '../../sim/random';
import { stationLook } from '../../world/stationLooks';
import { SHORE_EVERY_M, type Crossing, type Perches, type PlatformSpan, type Scenery, type Span } from './scenery';
import { CICADAS, CRICKETS, FROGS, type ChorusTone } from './tone';

// What the train passes that can be heard: read off the same world the window shows. Pure, but not for the audio thread.

/** All that may be heard while the seat is between two distances along the line. */
export function sceneryBetween(seed: number, from: number, to: number): Scenery {
  const features = featuresIn(seed, Math.max(0, from - HEARD_M), to + HEARD_M);
  const stations = features.filter((f) => f.kind === 'station');
  const scenery = {
    frogs: perches(seed, FROGS, WET, [], YARD_GRASS_M, from, to),
    trees: perches(seed, CICADAS, TREES, stations, YARD_TREES_M, from, to),
    crickets: perches(seed, CRICKETS, GRASS, stations, YARD_GRASS_M, from, to),
    crossings: [] as Crossing[], tunnels: [] as Span[], bridges: [] as Span[], platforms: [] as PlatformSpan[], facing: [] as PlatformSpan[], strikes: stations.flatMap(strikesOf),
    shoreFrom: from,
    shore: Float32Array.from({ length: Math.ceil((to - from) / SHORE_EVERY_M) + 1 }, (_, i) => shoreLateral(seed, Math.max(0, from + i * SHORE_EVERY_M)) ?? NaN),
  };
  for (const f of features) {
    if (f.kind === 'crossing') {
      const { centreX, postX } = crossingSignal(f.roadStart, f.roadEnd);
      scenery.crossings.push({ centre: centreX, post: postX });
    } else if (f.kind === 'station') {
      // The platform behind the rider is out of sight, and roofed as far as the ear is told.
      if (f.doors === 'left') scenery.facing.push({ start: f.start, end: f.end });
      else scenery.platforms.push({ start: f.start, end: f.end, open: !stationLook(seed, f.segment).roofed });
    }
    else scenery[SPANS[f.kind]].push({ start: f.start, end: f.end });
  }
  return scenery;
}

/** Nothing on the line is heard from farther than this (m). */
export const HEARD_M = 250;

const SPANS = { tunnel: 'tunnels', bridge: 'bridges' } as const;

const WET: readonly ParcelKind[] = ['paddy'];
const TREES: readonly ParcelKind[] = ['grove', 'forest', 'orchard', 'hamlet'];
const GRASS: readonly ParcelKind[] = ['verge', 'field', 'grove', 'orchard', 'hamlet', 'farm', 'bank'];
/** Singers are heard no farther along the line than this (m). */
const SUNG_M = 60;
const TRIES = 3;
/** How far out from the car a station's own insects sit (m): in its grass, and in the trees behind it. */
const YARD_GRASS_M = [8, 17] as const;
const YARD_TREES_M = [15, 30] as const;

function perches(seed: number, { every, share, out }: ChorusTone, kinds: readonly ParcelKind[], stations: readonly StationFeature[], yard: readonly [number, number], from: number, to: number): Perches {
  const first = Math.floor((from - SUNG_M) / every);
  const count = Math.ceil((to + SUNG_M) / every) - first;
  const spots = { first, along: new Float64Array(count).fill(NaN), out: new Float32Array(count) };
  for (let i = 0; i < count; i++) {
    const cell = first + i;
    const along = (cell + 0.8 * (hash01(seed, cell, SALT_ALONG + every) - 0.5)) * every;
    if (along < 0) continue;
    // The insects by a station are its own (../stop/insects.ts), in the yard behind its platform, whatever land that is: heard as
    // the train comes in, they are the same that are there when it stands.
    const station = stations.find(({ start, end }) => along > start && along < end);
    if (station) {
      const away = yard[0] + (yard[1] - yard[0]) * hash01(seed, cell, SALT_OUT + every);
      spots.along[i] = along;
      // Beyond the doors, where they are heard from at the stand.
      spots.out[i] = station.doors === 'left' ? -away : away;
      continue;
    }
    if (hash01(seed, cell, SALT_SHARE + every) >= share) continue;
    for (let t = 0; t < TRIES; t++) {
      const away = out[0] + (out[1] - out[0]) * hash01(seed, cell, SALT_OUT + every + 0x1000 * t) ** 1.5;
      const land = landUseAt(seed, along, away);
      if (land === null || !(kinds as readonly string[]).includes(land.kind)) continue;
      spots.along[i] = along;
      spots.out[i] = away;
      break;
    }
  }
  return spots;
}

const SALT_SHARE = 0x8101;
const SALT_ALONG = 0x8201;
const SALT_OUT = 0x8301;
