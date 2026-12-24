import type { Strike } from '../../world/loop';
import { smoothstep } from '../dsp';

// What stands round the train that can be heard, as the audio thread is told of it (survey.ts finds it out). Pure.

export interface Span {
  readonly start: number;
  readonly end: number;
}

/** A platform, and whether it is open to the sky: then there is no roof for the rain to drum on and run off (rain.ts). */
export interface PlatformSpan extends Span {
  readonly open?: boolean;
}

export interface Crossing {
  /** The road's middle, which the lamps answer to, and the signal post with its bell. */
  readonly centre: number;
  readonly post: number;
}

/**
 * Where a kind of singer sits: one place at most in each stretch of `every` metres (ChorusTone), from the
 * stretch numbered `first` on: its distance along the line, and out from the window (m), behind the rider where negative. NaN where nobody is.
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
  /** The platforms under the window, and those it looks at across a passing loop, our own being behind the rider. */
  readonly platforms: readonly PlatformSpan[];
  readonly facing: readonly PlatformSpan[];
  /** What our own wheels strike in the turnouts of a passing loop: the train's own sound (../joints.ts), found where the rest is. */
  readonly strikes: readonly Strike[];
  /** How far out the sea breaks (m), each SHORE_EVERY_M from `shoreFrom` on; NaN where there is none. */
  readonly shoreFrom: number;
  readonly shore: Float32Array;
}

const NOBODY: Perches = { first: 0, along: new Float64Array(0), out: new Float32Array(0) };
export const NOWHERE: Scenery = { frogs: NOBODY, trees: NOBODY, crickets: NOBODY, crossings: [], tunnels: [], bridges: [], platforms: [], facing: [], strikes: [], shoreFrom: 0, shore: new Float32Array(0) };

/** How far out the sea breaks beside a place on the line (m), or NaN. */
export function shoreAt({ shoreFrom, shore }: Scenery, distance: number): number {
  const at = (distance - shoreFrom) / SHORE_EVERY_M;
  const before = Math.floor(at);
  const near = shore[before] ?? NaN;
  return near + ((shore[before + 1] ?? NaN) - near) * (at - before);
}

/** The shore is told of this often (m). */
export const SHORE_EVERY_M = 5;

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
