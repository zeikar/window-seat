import { featuresIn } from '../../world/line';
import { crossingSignal } from '../../world/crossings';
import { shoreLateral } from '../../world/coast';
import { landUseAt, type ParcelKind } from '../../world/landuse';
import { hash01 } from '../../sim/random';
import { smoothstep } from '../dsp';
import { CICADAS, CRICKETS, FROGS, type ChorusTone } from './tone';

// What stands round the train that can be heard: read off the same world the window shows. Pure.

export interface Span {
  readonly start: number;
  readonly end: number;
}

export interface Crossing {
  /** The road's middle, which the lamps answer to, and the signal post with its bell. */
  readonly centre: number;
  readonly post: number;
}

/**
 * Where a kind of singer sits: one place at most in each stretch of `every` metres (ChorusTone), from the
 * stretch numbered `first` on: its distance along the line, and out from the window (m). NaN where nobody is.
 */
export interface Perches {
  readonly first: number;
  readonly along: Float64Array;
  readonly out: Float32Array;
}

/** What can be heard round a place on the line, in distances along it (m). */
export interface Scenery {
  /** The frogs in the paddies, whoever sits in the trees and gardens, and the crickets in the grass. */
  readonly frogs: Perches;
  readonly trees: Perches;
  readonly crickets: Perches;
  readonly crossings: readonly Crossing[];
  readonly tunnels: readonly Span[];
  readonly bridges: readonly Span[];
  readonly platforms: readonly Span[];
  /** How far out the sea breaks (m), each SHORE_EVERY_M from `shoreFrom` on; NaN where there is none. */
  readonly shoreFrom: number;
  readonly shore: Float32Array;
}

const NOBODY: Perches = { first: 0, along: new Float64Array(0), out: new Float32Array(0) };
export const NOWHERE: Scenery = { frogs: NOBODY, trees: NOBODY, crickets: NOBODY, crossings: [], tunnels: [], bridges: [], platforms: [], shoreFrom: 0, shore: new Float32Array(0) };

/** All that may be heard while the seat is between two distances along the line. */
export function sceneryBetween(seed: number, from: number, to: number): Scenery {
  const scenery = {
    frogs: perches(seed, FROGS, WET, from, to),
    trees: perches(seed, CICADAS, TREES, from, to),
    crickets: perches(seed, CRICKETS, GRASS, from, to),
    crossings: [] as Crossing[], tunnels: [] as Span[], bridges: [] as Span[], platforms: [] as Span[],
    shoreFrom: from,
    shore: Float32Array.from({ length: Math.ceil((to - from) / SHORE_EVERY_M) + 1 }, (_, i) => shoreLateral(seed, Math.max(0, from + i * SHORE_EVERY_M)) ?? NaN),
  };
  for (const f of featuresIn(seed, Math.max(0, from - HEARD_M), to + HEARD_M)) {
    if (f.kind === 'crossing') {
      const { centreX, postX } = crossingSignal(f.roadStart, f.roadEnd);
      scenery.crossings.push({ centre: centreX, post: postX });
    } else scenery[SPANS[f.kind]].push({ start: f.start, end: f.end });
  }
  return scenery;
}

/** How far out the sea breaks beside a place on the line (m), or NaN. */
export function shoreAt({ shoreFrom, shore }: Scenery, distance: number): number {
  const at = (distance - shoreFrom) / SHORE_EVERY_M;
  const before = Math.floor(at);
  const near = shore[before] ?? NaN;
  return near + ((shore[before + 1] ?? NaN) - near) * (at - before);
}

const SHORE_EVERY_M = 5;

/** Nothing on the line is heard from farther than this (m). */
export const HEARD_M = 250;

const SPANS = { tunnel: 'tunnels', bridge: 'bridges', station: 'platforms' } as const;

const WET: readonly ParcelKind[] = ['paddy'];
const TREES: readonly ParcelKind[] = ['grove', 'forest', 'orchard', 'hamlet'];
const GRASS: readonly ParcelKind[] = ['verge', 'field', 'grove', 'orchard', 'hamlet', 'farm', 'bank'];
/** Singers are heard no farther along the line than this (m). */
const SUNG_M = 60;
const TRIES = 3;

function perches(seed: number, { every, share, out }: ChorusTone, kinds: readonly ParcelKind[], from: number, to: number): Perches {
  const first = Math.floor((from - SUNG_M) / every);
  const count = Math.ceil((to + SUNG_M) / every) - first;
  const spots = { first, along: new Float64Array(count).fill(NaN), out: new Float32Array(count) };
  for (let i = 0; i < count; i++) {
    const cell = first + i;
    if (hash01(seed, cell, SALT_SHARE + every) >= share) continue;
    const along = (cell + 0.8 * (hash01(seed, cell, SALT_ALONG + every) - 0.5)) * every;
    if (along < 0) continue;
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

/** How much of what an ear at `at` faces lies in a span (0–1), if it hears `reach` either way. */
export function cover(span: Span, at: number, reach: number): number {
  return smoothstep(span.start - reach, span.start + reach, at) - smoothstep(span.end - reach, span.end + reach, at);
}

/** {@link cover} of the most covering of several spans. */
export function coverAll(spans: readonly Span[], at: number, reach: number): number {
  let most = 0;
  for (const span of spans) most = Math.max(most, cover(span, at, reach));
  return most;
}
