/**
 * Seeded hashing and a small PRNG. Everything here is a pure function of its inputs, so the
 * same seed reproduces the same line wherever the ride joins it.
 */

const TWO_POW_32 = 4294967296;

/** Largest valid seed: seeds are uint32 integers in [0, MAX_SEED]. */
export const MAX_SEED = 0xffffffff;

/** Whether `value` is a valid seed: an integer in [0, MAX_SEED]. */
export function isSeed(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MAX_SEED;
}

/** Returns `seed` unchanged, or throws a RangeError when it is not a uint32 integer. */
export function assertSeed(seed: number): number {
  if (!isSeed(seed)) throw new RangeError(`seed must be an integer in [0, ${MAX_SEED}]: ${seed}`);
  return seed;
}

/** Another valid seed of `seed`, for something that shall not go like the rest. A bare `seed ^ salt` is negative for half of all seeds. */
export function otherSeed(seed: number, salt: number): number {
  return (seed ^ salt) >>> 0;
}

const CANONICAL_UINT32 = /^(?:0|[1-9][0-9]{0,9})$/;
const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** Murmur3's 32-bit finaliser: a full-avalanche mix of a uint32. */
function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function combine(h: number, value: number): number {
  return fmix32((h ^ fmix32((value + 0x9e3779b9) | 0)) + 0x632be59b);
}

/**
 * Seed for a string, e.g. a `?seed=` URL value. Deterministic, total and always a valid seed:
 *
 * - a canonical decimal uint32 (`"0"` or digits without a leading zero, at most MAX_SEED, no
 *   sign, whitespace or exponent) is that number, so `"12345"` → 12345;
 * - any other string (`"007"`, `" 12"`, `"-1"`, `"4294967296"`, `"hello"`, `""`) is hashed:
 *   32-bit FNV-1a over its UTF-8 bytes, then the murmur3 finaliser for avalanche.
 */
export function seedFromString(s: string): number {
  if (CANONICAL_UINT32.test(s)) {
    const n = Number(s);
    if (n <= MAX_SEED) return n;
  }
  let h = FNV_OFFSET_BASIS;
  for (const byte of new TextEncoder().encode(s)) {
    h ^= byte;
    h = Math.imul(h, FNV_PRIME);
  }
  return fmix32(h);
}

/**
 * Hash of `(seed, index, salt)` as a uint32. `seed` must be a valid seed (RangeError
 * otherwise). `index` may be any integer within ±2^53, so
 * feature indices far down the line (or negative) still hash well; `salt` separates
 * independent streams that share a seed and index.
 */
export function hash(seed: number, index: number, salt = 0): number {
  assertSeed(seed);
  const lo = index >>> 0;
  const hi = Math.floor(index / TWO_POW_32) >>> 0;
  let h = fmix32(seed ^ 0x5bd1e995);
  h = combine(h, salt >>> 0);
  h = combine(h, lo);
  h = combine(h, hi);
  return h;
}

/** `hash` mapped to [0, 1). */
export function hash01(seed: number, index: number, salt = 0): number {
  return hash(seed, index, salt) / TWO_POW_32;
}

/** A small seeded PRNG (mulberry32). */
export interface Random {
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, maxExclusive). */
  int(min: number, maxExclusive: number): number;
}

/** A PRNG seeded with `seed`, which must be a valid seed (RangeError otherwise). */
export function createRandom(seed: number): Random {
  let state = assertSeed(seed);
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / TWO_POW_32;
  };
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, maxExclusive) => min + Math.floor((maxExclusive - min) * next()),
  };
}

/**
 * Smooth 1D value noise in [0, 1] at coordinate `t` (lattice spacing 1). Continuous in `t`,
 * so features sampled from it join without gaps wherever they are cut.
 */
export function valueNoise1D(seed: number, salt: number, t: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const a = hash01(seed, i, salt);
  const b = hash01(seed, i + 1, salt);
  const s = f * f * (3 - 2 * f);
  return a + (b - a) * s;
}

/** Fractal sum of `octaves` layers of value noise, normalised to [0, 1]. */
export function fractalNoise1D(seed: number, salt: number, t: number, octaves = 3): number {
  let sum = 0;
  let norm = 0;
  let amplitude = 1;
  let frequency = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amplitude * valueNoise1D(seed, salt + o * 7919, t * frequency);
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / norm;
}
