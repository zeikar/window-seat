import { Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { POSTER_FIRST_TEXELS } from '../../config';
import { PRESETS } from '../quality';
import { atlasSize, cellOf } from './atlas';
import { POSTER_PLACES } from './hang';
import { Posters, type PosterSurface } from './Posters';
import { posterUpload } from './upload';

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
        if (key === 'getImageData') return (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h });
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

/** A renderer that keeps what it is asked to send. */
function gpu() {
  const room: Texture[] = [];
  const cells: { width: number; height: number; x: number; y: number; to: Texture; levels: boolean }[] = [];
  const renderer = {
    initTexture: (texture: Texture) => {
      expect(texture.source.dataReady).toBe(false);
      room.push(texture);
    },
    copyTextureToTexture: (from: Texture, to: Texture, _: unknown, at: { x: number; y: number }) => {
      const { width, height } = from.image as { width: number; height: number };
      cells.push({ width, height, x: at.x, y: at.y, to, levels: to.mipmapsAutoUpdate });
    },
  };
  return { room, cells, upload: posterUpload(() => renderer as never) };
}

describe('Posters', () => {
  it('hang small and wordless from the start, and with their words once the faces have come: a sheet an idle moment, all shown at once', () => {
    const texture = new Texture();
    const { surfaces, surface, idle, moment } = shop();
    const onHung = vi.fn<(texture: Texture) => void>();
    const freed = vi.fn();
    const posters = new Posters(texture, 7, 'high', { surface, idle, onHung });
    texture.addEventListener('dispose', freed);
    expect(surfaces).toEqual([{ image: { width: atlasSize(POSTER_FIRST_TEXELS)[0], height: atlasSize(POSTER_FIRST_TEXELS)[1] }, sheets: POSTER_PLACES, letters: 0 }]);
    expect(texture.image).toBe(surfaces[0]!.image);
    expect(posters.printed).toBe(false);
    const { version } = texture;

    posters.fontsReady();
    expect(surfaces).toHaveLength(1);
    // The room for them first.
    moment();
    for (let n = 1; n < POSTER_PLACES; n++) {
      moment();
      expect(surfaces[1]!.sheets).toBe(n);
      expect(texture.version).toBe(version);
    }
    expect(posters.printed).toBe(false);
    moment();
    // A texture of its own, made like the first, which is freed.
    expect(onHung).toHaveBeenCalledTimes(1);
    const hung = onHung.mock.calls[0]![0];
    expect(hung.image).toBe(surfaces[1]!.image);
    expect(hung).toMatchObject({ name: texture.name, minFilter: texture.minFilter, anisotropy: texture.anisotropy, colorSpace: texture.colorSpace });
    expect(texture.image).toBe(surfaces[0]!.image);
    expect(freed).toHaveBeenCalledTimes(1);
    expect(posters.printed).toBe(true);
    expect(surfaces[1]!.letters).toBeGreaterThan(500);
    const [width, height] = atlasSize(PRESETS.high.posters.texels);
    expect(surfaces[1]!.image).toEqual({ width, height });
    expect(moment()).toBe(false);
  });

  it('hang wordless at their full size while the faces do not come, and with their words when they do', () => {
    let hung = new Texture();
    const { surfaces, surface, idle, moment } = shop();
    const posters = new Posters(hung, 7, 'low', { surface, idle, onHung: (texture) => (hung = texture) });
    posters.fontsLate();
    // Late and then failed is one printing.
    moment();
    posters.fontsLate();
    expect(all(moment)).toBe(POSTER_PLACES);
    posters.fontsLate();
    expect(moment()).toBe(false);
    expect(surfaces[1]!.letters).toBe(0);
    expect(surfaces[1]!.image.width).toBe(atlasSize(PRESETS.low.posters.texels)[0]);
    expect(hung.image).toBe(surfaces[1]!.image);
    expect(posters.printed).toBe(false);
    posters.fontsReady();
    all(moment);
    expect(posters.printed).toBe(true);
    expect(surfaces[2]!.letters).toBeGreaterThan(500);
  });

  it('are printed again at another preset’s size, and an unfinished printing is dropped', () => {
    let hung = new Texture();
    const { surfaces, surface, idle, moment } = shop();
    const { room, cells, upload } = gpu();
    const posters = new Posters(hung, 7, 'low', { surface, idle, upload, onHung: (texture) => (hung = texture) });
    // Before the faces: the size to come, no printing.
    posters.setQuality('medium');
    expect(moment()).toBe(false);
    posters.fontsReady();
    moment();
    moment();
    const dropped = vi.fn();
    room[0]!.addEventListener('dispose', dropped);
    posters.setQuality('ultra');
    expect(dropped).toHaveBeenCalledTimes(1);
    all(moment);
    expect(surfaces.map(({ sheets }) => sheets)).toEqual([POSTER_PLACES, 1, POSTER_PLACES]);
    expect(room).toEqual([cells[0]!.to, hung]);
    expect(hung.image).toBe(surfaces[2]!.image);
    expect(surfaces[2]!.image.width).toBe(atlasSize(PRESETS.ultra.posters.texels)[0]);
    expect(posters.printed).toBe(true);
    posters.setQuality('ultra');
    expect(moment()).toBe(false);
  });

  it('go up a sheet at a time, each to its place in rows that run up, the smaller levels with the last', () => {
    let hung = new Texture();
    const { surface, idle, moment } = shop();
    const { room, cells, upload } = gpu();
    const posters = new Posters(hung, 7, 'high', { surface, idle, upload, onHung: (texture) => (hung = texture) });
    posters.fontsReady();
    moment();
    for (let n = 1; n <= POSTER_PLACES; n++) {
      moment();
      expect(cells).toHaveLength(n);
    }
    expect(room).toEqual([hung]);
    const { texels } = PRESETS.high.posters;
    const [, height] = atlasSize(texels);
    cells.forEach((cell, place) => {
      const { x, y, width, height: tall } = cellOf(place, texels);
      expect(cell).toEqual({ width, height: tall, x, y: height - y - tall, to: hung, levels: place === POSTER_PLACES - 1 });
      // Whole texels, or a sheet would bleed into the next.
      expect([cell.x, cell.y, width, tall].every(Number.isInteger)).toBe(true);
    });
    // A new graphics context takes the whole from the canvas.
    expect(hung.source.dataReady).toBe(true);
    posters.restore();
    expect(moment()).toBe(false);
  });

  it('are begun again where the graphics context is lost while they are printed', () => {
    let hung = new Texture();
    const { surface, idle, moment } = shop();
    const { room, cells, upload } = gpu();
    const posters = new Posters(hung, 7, 'low', { surface, idle, upload, onHung: (texture) => (hung = texture) });
    posters.fontsReady();
    moment();
    moment();
    moment();
    posters.restore();
    all(moment);
    expect(posters.printed).toBe(true);
    expect(room).toHaveLength(2);
    expect(cells.filter(({ to }) => to === hung)).toHaveLength(POSTER_PLACES);
  });

  it.each(['low', 'medium', 'high', 'ultra'] as const)('have cells of whole texels at %s', (preset) => {
    const { texels } = PRESETS[preset].posters;
    for (let place = 0; place < POSTER_PLACES; place++) expect(Object.values(cellOf(place, texels)).every(Number.isInteger)).toBe(true);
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
