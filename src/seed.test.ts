import { describe, expect, it } from 'vitest';
import { FIRST_COAST_MAX_M, SEED_DRAWS_MAX } from './config';
import { drawSeed, freezeDistance, randomSeed, referenceView, resolveSeed, type SeedHistory } from './seed';
import { hash01, isSeed, seedFromString } from './sim/random';
import { coastWeight } from './world/coast';
import { openingStation } from './world/line';

function fakeHistory(): SeedHistory & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    state: { kept: true },
    replaceState(data, _unused, url) {
      expect(data).toEqual({ kept: true });
      urls.push(String(url));
    },
  };
}

describe('seed in the URL', () => {
  it('uses ?seed= when present, and leaves the URL alone', () => {
    const history = fakeHistory();
    expect(resolveSeed({ href: 'https://zeikar.dev/window-seat/?seed=12345' }, history)).toBe(12345);
    expect(resolveSeed({ href: 'https://zeikar.dev/window-seat/?seed=hello' }, history)).toBe(seedFromString('hello'));
    expect(history.urls).toEqual([]);
  });

  it('picks a seed without one and writes it into the URL, keeping the other parameters', () => {
    const history = fakeHistory();
    const seed = resolveSeed({ href: 'https://zeikar.dev/window-seat/?freeze=300#top' }, history, () => 987654321);
    expect(seed).toBe(987654321);
    expect(history.urls).toEqual(['https://zeikar.dev/window-seat/?freeze=300&seed=987654321#top']);
    // The written URL replays the same line.
    expect(resolveSeed({ href: history.urls[0] ?? '' }, fakeHistory())).toBe(seed);
  });

  it('treats an empty ?seed= as missing', () => {
    const history = fakeHistory();
    const seed = resolveSeed({ href: 'https://x.test/?seed=' }, history, () => 7);
    expect(seed).toBe(7);
    expect(history.urls).toEqual(['https://x.test/?seed=7']);
  });

  it('draws valid seeds from the platform random source', () => {
    for (let i = 0; i < 50; i++) expect(isSeed(randomSeed())).toBe(true);
    expect(randomSeed(() => 2 ** 32 + 5)).toBe(5);
  });
});

describe('a new ride comes to the sea (#344)', () => {
  const page = 'https://zeikar.dev/window-seat/';
  /** The first coast of a seed's ride, looked for along the line itself: within `reach` of where it begins (m), or Infinity. */
  const coastAhead = (seed: number, reach: number): number => {
    const { stop } = openingStation(seed);
    for (let m = 0; m <= reach; m += 25) if (coastWeight(seed, stop + m) > 0.5) return m;
    return Infinity;
  };
  /** A source of random uint32s, repeatable, and what it has given. */
  const source = (n: number) => {
    const given: number[] = [];
    return { given, random: () => (given.push(Math.floor(hash01(n, given.length, 0x344) * 2 ** 32)), given.at(-1)!) };
  };

  it('within the limit, over 1000 random sequences, by the first seed drawn that does', () => {
    let drawn = 0;
    for (let n = 0; n < 1000; n++) {
      const { given, random } = source(n);
      const seed = resolveSeed({ href: page }, fakeHistory(), random);
      expect(seed).toBe(given.at(-1));
      expect(coastAhead(seed, FIRST_COAST_MAX_M + 25), `sequence ${n}`).toBeLessThanOrEqual(FIRST_COAST_MAX_M + 25);
      if (n < 50) for (const passed of given.slice(0, -1)) expect(coastAhead(passed, FIRST_COAST_MAX_M - 25)).toBe(Infinity);
      drawn += given.length;
    }
    // So it is a short look: about two a ride.
    expect(drawn / 1000).toBeLessThan(2.5);
  });

  it('as soon as the best one drawn does, where none is within the limit', () => {
    const { random } = source(0);
    const far = Array.from({ length: 200 }, random).filter((seed) => coastAhead(seed, FIRST_COAST_MAX_M + 1000) === Infinity).slice(0, SEED_DRAWS_MAX);
    expect(far).toHaveLength(SEED_DRAWS_MAX);
    const coasts = far.map((seed) => coastAhead(seed, 200_000));
    let calls = 0;
    const seed = drawSeed(() => far[calls++]!);
    expect(calls).toBe(SEED_DRAWS_MAX);
    expect(seed).toBe(far[coasts.indexOf(Math.min(...coasts))]);
  });

  it('but never in place of a seed in the address', () => {
    // Their sea is 22 km away or more.
    for (const given of [1401181143, 500282233, 3881010859]) {
      const history = fakeHistory();
      const random = () => expect.unreachable();
      expect(coastAhead(given, 20_000)).toBe(Infinity);
      expect(resolveSeed({ href: `${page}?seed=${given}` }, history, random)).toBe(given);
      expect(history.urls).toEqual([]);
    }
  });
});

describe('?freeze=', () => {
  it('reads a finite distance, or null', () => {
    expect(freezeDistance('?freeze=300')).toBe(300);
    expect(freezeDistance('?seed=1&freeze=1e9')).toBe(1e9);
    expect(freezeDistance('?freeze=-12.5')).toBe(-12.5);
    expect(freezeDistance('')).toBeNull();
    expect(freezeDistance('?freeze=')).toBeNull();
    expect(freezeDistance('?freeze=abc')).toBeNull();
    expect(freezeDistance('?freeze=Infinity')).toBeNull();
  });
});

describe('?view=', () => {
  it('reads the reference camera view from ?view=, the window view by default', () => {
    expect(referenceView('?seed=7&freeze=500&view=interior')).toBe('interior');
    expect(referenceView('?view=window')).toBe('window');
    expect(referenceView('?view=ceiling')).toBe('window');
    expect(referenceView('')).toBe('window');
  });
});
