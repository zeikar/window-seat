import { describe, expect, it } from 'vitest';
import {
  type FontFaceLike,
  loadStationFont,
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
    const face = await loadStationFont({ add: (f) => added.push(f) }, FakeFace, '/window-seat/assets/s-abc.woff2');
    expect(added).toEqual([face]);
    expect(made).toEqual([
      {
        family: STATION_FONT_FAMILY,
        source: 'url("/window-seat/assets/s-abc.woff2") format("woff2")',
        descriptors: { weight: STATION_FONT_WEIGHT, style: 'normal', display: 'block' },
      },
    ]);
  });

  it('rejects when the face fails to load', async () => {
    class BrokenFace implements FontFaceLike {
      load(): Promise<FontFaceLike> {
        return Promise.reject(new Error('network'));
      }
    }
    await expect(loadStationFont({ add: () => undefined }, BrokenFace)).rejects.toThrow('network');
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
    const loading = loadStationFont({ add: () => undefined }, ThrowingFace);
    expect(loading).toBeInstanceOf(Promise);
    await expect(loading).rejects.toThrow('FontFace is not supported');
    const noFonts = undefined as unknown as { add: () => undefined };
    await expect(loadStationFont(noFonts, class implements FontFaceLike {
      load(): Promise<FontFaceLike> {
        return Promise.resolve(this);
      }
    })).rejects.toThrow(TypeError);
  });

  it('points at the WOFF2 subset by default', () => {
    expect(STATION_FONT_URL).toMatch(/station-names.*\.woff2$/);
  });
});
