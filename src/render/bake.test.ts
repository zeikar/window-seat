import {
  ClampToEdgeWrapping,
  LinearMipmapLinearFilter,
  NoColorSpace,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';
import { describe, expect, it } from 'vitest';
import { BAKE_SEED } from '../config';
import { ALBEDO, GOLDEN_HOUR } from '../palette';
import {
  bakeCount,
  getBakedTextures,
  MOQUETTE_TILES_PER_SEAT,
  paintGrass,
  paintImages,
  paintMoquette,
  paintSand,
  paintWoodGrain,
  type Raster,
} from './bake';
import { bakeWaves } from './bakeMaps';
import { Sky } from './Sky';
import { createLook, createSurfaceMaterial } from './surface';

const texel = (r: Raster, x: number, y: number, c = 0): number => r.data[(y * r.width + x) * 4 + c] ?? 0;

/** Mean absolute RGB difference between two columns (or rows, with `rows`). */
function lineDifference(r: Raster, a: number, b: number, rows = false): number {
  let sum = 0;
  const n = rows ? r.width : r.height;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      sum += rows ? Math.abs(texel(r, i, a, c) - texel(r, i, b, c)) : Math.abs(texel(r, a, i, c) - texel(r, b, i, c));
    }
  }
  return sum / (n * 3);
}

describe('painting', () => {
  it('is deterministic for a seed, and differs between seeds', () => {
    const a = paintImages(7);
    const b = paintImages(7);
    const c = paintImages(8);
    expect(b.grass.data).toEqual(a.grass.data);
    expect(b.clouds.data).toEqual(a.clouds.data);
    expect(c.grass.data).not.toEqual(a.grass.data);
    expect(c.clouds.data).not.toEqual(a.clouds.data);
  });

  for (const [name, paint] of [
    ['grass', paintGrass],
    ['the waves', bakeWaves],
    ['wood grain', paintWoodGrain],
    ['moquette', paintMoquette],
    ['sand', paintSand],
  ] as const) {
    it(`tiles ${name} without a seam`, () => {
      const r = paint(BAKE_SEED);
      const last = r.width - 1;
      // Across the wrap, neighbouring texels differ no more than neighbours inside the tile do.
      let inside = 0;
      for (let x = 0; x < last; x++) inside += lineDifference(r, x, x + 1);
      expect(lineDifference(r, last, 0)).toBeLessThan((inside / last) * 2.5);
      let insideRows = 0;
      for (let y = 0; y < r.height - 1; y++) insideRows += lineDifference(r, y, y + 1, true);
      expect(lineDifference(r, r.height - 1, 0, true)).toBeLessThan((insideRows / (r.height - 1)) * 2.5);
    });
  }

  it('paints grass in its own greens, with variation', () => {
    const r = paintGrass(BAKE_SEED);
    const colours = new Set<string>();
    let red = 0;
    let green = 0;
    for (let i = 0; i < r.data.length; i += 4) {
      colours.add(`${r.data[i]},${r.data[i + 1]},${r.data[i + 2]}`);
      red += r.data[i] ?? 0;
      green += r.data[i + 1] ?? 0;
    }
    expect(colours.size).toBeGreaterThan(8);
    expect(green).toBeGreaterThan(red);
  });

  it('paints sand and gravel in the sand colours, with pebbles light and dark', () => {
    const r = paintSand(BAKE_SEED);
    const colours = new Set<string>();
    let red = 0;
    let blue = 0;
    for (let i = 0; i < r.data.length; i += 4) {
      colours.add(`${r.data[i]},${r.data[i + 1]},${r.data[i + 2]}`);
      red += r.data[i] ?? 0;
      blue += r.data[i + 2] ?? 0;
    }
    expect(colours.size).toBeGreaterThan(8);
    // Warm, as the sand colours are.
    expect(red).toBeGreaterThan(blue);
  });
});

describe('seat moquette', () => {
  it('weaves one small figure over and over, so that no tile or seam shows in it', () => {
    const r = paintMoquette(BAKE_SEED);
    const figure = 32;
    const luma = (x: number, y: number) => texel(r, x, y, 0) * 0.3 + texel(r, x, y, 1) * 0.59 + texel(r, x, y, 2) * 0.11;
    // Averaged over its repeats, the figure stands out; one repeat differs from the next by its tufts alone.
    const mean = new Float64Array(figure * figure);
    const repeats = (r.width / figure) * (r.height / figure);
    for (let y = 0; y < r.height; y++) {
      for (let x = 0; x < r.width; x++) mean[(y % figure) * figure + (x % figure)]! += luma(x, y) / repeats;
    }
    expect(Math.max(...mean)).toBeGreaterThan(Math.min(...mean) * 1.4);
    let off = 0;
    for (let y = 0; y < r.height; y++) {
      for (let x = 0; x < r.width; x++) off = Math.max(off, Math.abs(luma(x, y) / mean[(y % figure) * figure + (x % figure)]! - 1));
    }
    expect(off).toBeLessThan(0.15);
    // Whole tiles to a seat: every seat is cut from the cloth alike.
    expect(Number.isInteger(MOQUETTE_TILES_PER_SEAT)).toBe(true);
  });

  it('is a blue pile', () => {
    for (const c of ALBEDO.moquette) {
      const [r, g, b] = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
      expect(b).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(r);
    }
  });
});

describe('baked textures', () => {
  it('are baked once at startup and reused by every material, never re-baked per frame', () => {
    expect(bakeCount()).toBe(0);
    const textures = getBakedTextures();
    expect(bakeCount()).toBe(1);
    expect(getBakedTextures()).toBe(textures);
    expect(bakeCount()).toBe(1);

    // Materials share the same texture objects.
    const look = createLook(GOLDEN_HOUR);
    const field = createSurfaceMaterial(look, 'grass', { map: getBakedTextures().grass });
    const bank = createSurfaceMaterial(look, 'grass', { map: getBakedTextures().grass });
    expect(field.uniforms.uMap!.value).toBe(textures.grass);
    expect(bank.uniforms.uMap!.value).toBe(textures.grass);

    // Two skies use the one atlas of clouds.
    const skyA = new Sky(look, getBakedTextures());
    const skyB = new Sky(look, getBakedTextures());
    for (const sky of [skyA, skyB]) expect(sky.clouds.material.uniforms.uClouds!.value).toBe(textures.clouds);

    // Running frames paints nothing more.
    const camera = new PerspectiveCamera();
    for (let i = 0; i < 600; i++) skyA.update(1 / 60, camera, i);
    expect(bakeCount()).toBe(1);
  });

  it('are colour textures for surfaces and data textures for clouds and dither', () => {
    const textures = getBakedTextures();
    for (const t of [textures.grass, textures.woodGrain, textures.moquette, textures.sand]) {
      expect(t.colorSpace).toBe(SRGBColorSpace);
      expect(t.wrapS).toBe(RepeatWrapping);
      expect(t.wrapT).toBe(RepeatWrapping);
    }
    // The wave tiles: slopes, not colours, tiling and mipmapped.
    expect(textures.waves.colorSpace).toBe(NoColorSpace);
    expect(textures.waves.wrapS).toBe(RepeatWrapping);
    expect(textures.waves.wrapT).toBe(RepeatWrapping);
    expect(textures.waves.minFilter).toBe(LinearMipmapLinearFilter);
    // The clouds' atlas: light, not colours.
    expect(textures.clouds.colorSpace).toBe(NoColorSpace);
    expect(textures.clouds.wrapS).toBe(ClampToEdgeWrapping);
    expect(textures.dither.colorSpace).toBe(NoColorSpace);
    expect(textures.dither.wrapS).toBe(RepeatWrapping);
    // The advertisements: colours, clamped, small print with smaller levels against shimmer; blank until they are printed.
    expect(textures.posters.colorSpace).toBe(SRGBColorSpace);
    expect(textures.posters.wrapS).toBe(ClampToEdgeWrapping);
    expect(textures.posters.generateMipmaps).toBe(true);
    expect(textures.posters.minFilter).toBe(LinearMipmapLinearFilter);
    expect(textures.posters.anisotropy).toBeGreaterThan(1);
    expect(textures.grass.minFilter).toBe(LinearMipmapLinearFilter);
  });
});
