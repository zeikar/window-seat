import { describe, expect, it } from 'vitest';
import { freezeDistance, randomSeed, referenceView, resolveSeed, type SeedHistory } from './seed';
import { isSeed, seedFromString } from './sim/random';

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
