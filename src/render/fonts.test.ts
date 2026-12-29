import { describe, expect, it } from 'vitest';
import { FONT_RETRY } from '../config';
import {
  type FontFaceLike,
  keepLoadingFont,
  loadPosterFonts,
  loadStationFont,
  POSTER_FONTS,
  STATION_FONT_FAMILY,
  STATION_FONT_URL,
  STATION_FONT_WEIGHT,
} from './fonts';

describe('loadStationFont', () => {
  it('adds a FontFace for the bundled subset and resolves when it has loaded', async () => {
    const made: Array<{ family: string; source: string; descriptors?: FontFaceDescriptors }> = [];
    const added: FontFaceLike[] = [];
    class FakeFace implements FontFaceLike {
      constructor(family: string, source: string, descriptors?: FontFaceDescriptors) {
        made.push({ family, source, descriptors });
      }
      load(): Promise<FontFaceLike> {
        return Promise.resolve(this);
      }
    }
    const face = await loadStationFont({ add: (f) => added.push(f), delete: () => undefined }, FakeFace, '/window-seat/assets/s-abc.woff2');
    expect(added).toEqual([face]);
    expect(made).toEqual([
      {
        family: STATION_FONT_FAMILY,
        source: 'url("/window-seat/assets/s-abc.woff2") format("woff2")',
        descriptors: { weight: STATION_FONT_WEIGHT, style: 'normal', display: 'block' },
      },
    ]);
  });

  it('rejects when the face fails to load, and takes it out again', async () => {
    class BrokenFace implements FontFaceLike {
      load(): Promise<FontFaceLike> {
        return Promise.reject(new Error('network'));
      }
    }
    const kept = new Set<FontFaceLike>();
    await expect(loadStationFont(kept, BrokenFace)).rejects.toThrow('network');
    expect(kept.size).toBe(0);
  });

  it('rejects, rather than throws, when FontFace or document.fonts is missing', async () => {
    class ThrowingFace implements FontFaceLike {
      constructor() {
        throw new TypeError('FontFace is not supported');
      }
      load(): Promise<FontFaceLike> {
        return Promise.resolve(this);
      }
    }
    const loading = loadStationFont(new Set(), ThrowingFace);
    expect(loading).toBeInstanceOf(Promise);
    await expect(loading).rejects.toThrow('FontFace is not supported');
    const noFonts = undefined as unknown as Set<FontFaceLike>;
    await expect(loadStationFont(noFonts, class implements FontFaceLike {
      load(): Promise<FontFaceLike> {
        return Promise.resolve(this);
      }
    })).rejects.toThrow(TypeError);
  });

  it('is asked for again until it comes, after some seconds and then more seldom, and complains once', async () => {
    const waits: number[] = [];
    const complaints: unknown[] = [];
    let asked = 0;
    const load = () => (++asked <= 9 ? Promise.reject(new Error(`network ${asked}`)) : Promise.resolve());
    const wait = (seconds: number) => Promise.resolve(waits.push(seconds));
    await keepLoadingFont(load, (error) => complaints.push(error), wait);
    expect(asked).toBe(10);
    expect(waits).toHaveLength(9);
    expect(waits[0]).toBe(FONT_RETRY.firstS);
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBe(Math.min(waits[i - 1]! * 2, FONT_RETRY.mostS));
    expect(waits.at(-1)).toBe(FONT_RETRY.mostS);
    expect(complaints).toEqual([new Error('network 1')]);
  });

  it('is asked for once where it comes at once', async () => {
    let asked = 0;
    const never = () => {
      throw new Error('no wait, no complaint');
    };
    await keepLoadingFont(() => Promise.resolve(asked++), never, never);
    expect(asked).toBe(1);
  });

  it('points at the WOFF2 subset by default', () => {
    expect(STATION_FONT_URL).toMatch(/station-names.*\.woff2$/);
  });
});

describe('loadPosterFonts', () => {
  it('loads the three faces at once, and asks again for those alone that did not come', async () => {
    const asked: string[] = [];
    let broken = true;
    class Face implements FontFaceLike {
      constructor(
        private readonly family: string,
        _source: string,
        readonly descriptors?: FontFaceDescriptors,
      ) {}
      load(): Promise<FontFaceLike> {
        asked.push(`${this.family} ${this.descriptors?.weight}`);
        return broken && this.family.includes('Mincho') ? Promise.reject(new Error('network')) : Promise.resolve(this);
      }
    }
    const kept = new Set<FontFaceLike>();
    const load = loadPosterFonts(kept, Face);
    await expect(load()).rejects.toThrow('network');
    expect(asked).toEqual(['Window Seat Gothic 100 900', 'Window Seat Mincho 200 900', 'Window Seat Round 700']);
    expect(kept.size).toBe(2);
    broken = false;
    await load();
    expect(asked.slice(3)).toEqual(['Window Seat Mincho 200 900']);
    expect(kept.size).toBe(3);
    for (const { url } of Object.values(POSTER_FONTS)) expect(url).toMatch(/poster-.*\.woff2$/);
  });

  it('rejects, rather than throws, when FontFace is missing', async () => {
    // Node has none.
    await expect(loadPosterFonts(new Set())()).rejects.toThrow(ReferenceError);
  });
});
