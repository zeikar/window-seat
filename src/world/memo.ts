/*
 * A small cache for pure per-segment layouts, so repeated queries near the train (every chunk
 * build, or a per-frame "is the train in a tunnel?") reuse the last few layouts instead of
 * hashing them again. A hit allocates nothing. The layouts are deep-frozen, so the cache is
 * invisible to callers: a query gives the same value whether it hit or not.
 */

/** Memoise `compute(seed, k)` over its last `size` distinct (seed, k) pairs. */
export function memoBySegment<T>(size: number, compute: (seed: number, k: number) => T): (seed: number, k: number) => T {
  const seeds = new Float64Array(size).fill(Number.NaN);
  const indices = new Float64Array(size).fill(Number.NaN);
  const values: T[] = [];
  let next = 0;
  return (seed, k) => {
    for (let i = 0; i < size; i++) {
      if (seeds[i] === seed && indices[i] === k) return values[i] as T;
    }
    const value = compute(seed, k);
    seeds[next] = seed;
    indices[next] = k;
    values[next] = value;
    next = (next + 1) % size;
    return value;
  };
}

/** Freeze an array and every element in it. */
export function freezeAll<T extends object>(items: T[]): readonly T[] {
  for (const item of items) Object.freeze(item);
  return Object.freeze(items);
}
