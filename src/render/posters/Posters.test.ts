import { Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { POSTER_FIRST_TEXELS } from '../../config';
import { PRESETS } from '../quality';
import { atlasSize } from './atlas';
import { POSTER_PLACES } from './hang';
import { Posters, type PosterSurface } from './Posters';

/** Surfaces that count the sheets printed on them (each clips to its cell) and the characters set, and idle moments the test gives. */
function shop() {
  const surfaces: { image: { width: number; height: number }; sheets: number; letters: number }[] = [];
  const surface = (width: number, height: number): PosterSurface => {
    const made = { image: { width, height }, sheets: 0, letters: 0 };
    surfaces.push(made);
    let depth = 0;
    const gradient = { addColorStop: () => undefined };
    const context = new Proxy({} as Record<string, unknown>, {
      get: (own, key) => {
        if (key === 'save') return () => depth++;
        if (key === 'restore') return () => depth--;
        if (key === 'clip') return () => (made.sheets += depth === 1 ? 1 : 0);
        if (key === 'fillText') return () => made.letters++;
        if (key === 'measureText') return () => ({ width: 100, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 100 });
        if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
        return own[key as string] ?? (() => undefined);
      },
    });
    return { image: made.image as unknown as TexImageSource, context: context as unknown as PosterSurface['context'] };
  };
  const waiting: ((left: () => number) => void)[] = [];
  const idle = (work: (left: () => number) => void): void => void waiting.push(work);
  /** One idle moment, with no time to spare. */
  const moment = (): boolean => {
    const work = waiting.shift();
    work?.(() => 0);
    return work !== undefined;
  };
  return { surfaces, surface, idle, moment };
}

const all = (moment: () => boolean): number => {
  let moments = 0;
  while (moment()) moments++;
  return moments;
};

describe('Posters', () => {
  it('hang small and wordless from the start, and with their words once the faces have come: a sheet an idle moment, all shown at once', () => {
    const texture = new Texture();
    const { surfaces, surface, idle, moment } = shop();
    const onHung = vi.fn();
    const freed = vi.fn();
    const posters = new Posters(texture, 7, 'high', { surface, idle, onHung });
    texture.addEventListener('dispose', freed);
    expect(surfaces).toEqual([{ image: { width: atlasSize(POSTER_FIRST_TEXELS)[0], height: atlasSize(POSTER_FIRST_TEXELS)[1] }, sheets: POSTER_PLACES, letters: 0 }]);
    expect(texture.image).toBe(surfaces[0]!.image);
    expect(posters.printed).toBe(false);
    const { version } = texture;

    posters.fontsReady();
    expect(surfaces).toHaveLength(1);
    for (let n = 1; n < POSTER_PLACES; n++) {
      moment();
      expect(surfaces[1]!.sheets).toBe(n);
      expect(texture.version).toBe(version);
    }
    expect(posters.printed).toBe(false);
    moment();
    expect(texture.image).toBe(surfaces[1]!.image);
    expect(texture.version).toBe(version + 1);
    // Its storage has another size now.
    expect(freed).toHaveBeenCalledTimes(1);
    expect(onHung).toHaveBeenCalledTimes(1);
    expect(posters.printed).toBe(true);
    expect(surfaces[1]!.letters).toBeGreaterThan(500);
    const [width, height] = atlasSize(PRESETS.high.posters.texels);
    expect(surfaces[1]!.image).toEqual({ width, height });
    expect(moment()).toBe(false);
  });

  it('hang wordless at their full size while the faces do not come, and with their words when they do', () => {
    const texture = new Texture();
    const { surfaces, surface, idle, moment } = shop();
    const posters = new Posters(texture, 7, 'low', { surface, idle });
    posters.fontsFailed();
    expect(all(moment)).toBe(POSTER_PLACES);
    expect(surfaces[1]!.letters).toBe(0);
    expect(surfaces[1]!.image.width).toBe(atlasSize(PRESETS.low.posters.texels)[0]);
    expect(texture.image).toBe(surfaces[1]!.image);
    expect(posters.printed).toBe(false);
    posters.fontsReady();
    all(moment);
    expect(posters.printed).toBe(true);
    expect(surfaces[2]!.letters).toBeGreaterThan(500);
  });

  it('are printed again at another preset’s size, and an unfinished printing is dropped', () => {
    const texture = new Texture();
    const { surfaces, surface, idle, moment } = shop();
    const posters = new Posters(texture, 7, 'low', { surface, idle });
    // Before the faces: the size to come, no printing.
    posters.setQuality('medium');
    expect(moment()).toBe(false);
    posters.fontsReady();
    moment();
    posters.setQuality('ultra');
    all(moment);
    expect(surfaces.map(({ sheets }) => sheets)).toEqual([POSTER_PLACES, 1, POSTER_PLACES]);
    expect(texture.image).toBe(surfaces[2]!.image);
    expect(surfaces[2]!.image.width).toBe(atlasSize(PRESETS.ultra.posters.texels)[0]);
    expect(posters.printed).toBe(true);
    posters.setQuality('ultra');
    expect(moment()).toBe(false);
  });

  it('hang the same for a line each time, and leave the texture blank where there is no canvas', () => {
    const none = new Texture();
    const posters = new Posters(none, 7, 'low', { surface: () => null });
    posters.fontsReady();
    expect(none.version).toBe(0);
    expect(posters.printed).toBe(false);
    expect(posters.sheets).toEqual(new Posters(new Texture(), 7, 'high').sheets);
  });

  it('take no more texels than a preset needs', () => {
    const { low, medium, high, ultra } = PRESETS;
    const sizes = [low, medium, high, ultra].map((preset) => preset.posters.texels);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    // What WebGL2 has at the least everywhere is 2048; Low and Medium keep to it, and no preset passes what every GPU of the others has.
    for (const texels of [low, medium].map((preset) => preset.posters.texels)) expect(Math.max(...atlasSize(texels))).toBeLessThanOrEqual(2048);
    expect(Math.max(...atlasSize(ultra.posters.texels))).toBeLessThanOrEqual(4096);
  });
});
