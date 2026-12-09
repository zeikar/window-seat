import { NoColorSpace, PerspectiveCamera, RepeatWrapping, SRGBColorSpace, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { BAKE_CLOUD_SHAPES, BAKE_SEED } from '../config';
import { GOLDEN_HOUR } from '../palette';
import {
  bakeCount,
  getBakedTextures,
  paintCloud,
  paintGrass,
  paintImages,
  paintMoquette,
  paintPaddyWater,
  paintWoodGrain,
  type Raster,
} from './bake';
import { Sky } from './Sky';
import { createLook, createToonMaterial } from './toon';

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
    expect(b.clouds[0]?.data).toEqual(a.clouds[0]?.data);
    expect(c.grass.data).not.toEqual(a.grass.data);
    expect(c.clouds[0]?.data).not.toEqual(a.clouds[0]?.data);
  });

  it('paints the configured number of cloud shapes, each different', () => {
    const { clouds } = paintImages(BAKE_SEED);
    expect(clouds).toHaveLength(BAKE_CLOUD_SHAPES);
    expect(clouds[1]?.data).not.toEqual(clouds[0]?.data);
  });

  for (const [name, paint] of [
    ['grass', paintGrass],
    ['paddy water', paintPaddyWater],
    ['wood grain', paintWoodGrain],
    ['moquette', paintMoquette],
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

  it('paints a cumulus: clear edges, a flat base, lit above and shaded below', () => {
    const r = paintCloud(BAKE_SEED);
    // Transparent along the border, so the clamped edge never shows.
    for (let x = 0; x < r.width; x++) {
      expect(texel(r, x, 0)).toBeLessThan(128);
      expect(texel(r, x, r.height - 1)).toBeLessThan(128);
    }
    for (let y = 0; y < r.height; y++) {
      expect(texel(r, 0, y)).toBeLessThan(128);
      expect(texel(r, r.width - 1, y)).toBeLessThan(128);
    }
    // Nothing below the flat base.
    const base = Math.ceil(r.height * 0.8);
    for (let y = base; y < r.height; y++) for (let x = 0; x < r.width; x++) expect(texel(r, x, y)).toBeLessThan(128);
    // A substantial body, brighter in its upper half than its lower half.
    let inside = 0;
    const light = { upper: 0, upperN: 0, lower: 0, lowerN: 0 };
    for (let y = 0; y < r.height; y++) {
      for (let x = 0; x < r.width; x++) {
        if (texel(r, x, y) < 128) continue;
        inside++;
        const l = (texel(r, x, y, 1) + texel(r, x, y, 2)) / 2;
        if (y < base / 2) {
          light.upper += l;
          light.upperN++;
        } else {
          light.lower += l;
          light.lowerN++;
        }
      }
    }
    expect(inside).toBeGreaterThan(r.width * r.height * 0.15);
    expect(light.upper / light.upperN).toBeGreaterThan((light.lower / light.lowerN) * 1.3);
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
    const field = createToonMaterial(look, { map: getBakedTextures().grass });
    const bank = createToonMaterial(look, { map: getBakedTextures().grass });
    expect(field.uniforms.uMap!.value).toBe(textures.grass);
    expect(bank.uniforms.uMap!.value).toBe(textures.grass);

    // Two skies use the same cloud textures.
    const skyA = new Sky(look, getBakedTextures());
    const skyB = new Sky(look, getBakedTextures());
    const maps = (sky: Sky): Set<unknown> =>
      new Set(sky.clouds.map((c) => (c.material as ShaderMaterial).uniforms.uMap!.value));
    for (const map of maps(skyA)) expect(textures.clouds).toContain(map);
    const shared = maps(skyA);
    expect([...maps(skyB)].every((map) => shared.has(map))).toBe(true);

    // Running frames paints nothing more.
    const camera = new PerspectiveCamera();
    for (let i = 0; i < 600; i++) skyA.update(1 / 60, camera);
    expect(bakeCount()).toBe(1);
  });

  it('are colour textures for surfaces and data textures for clouds and dither', () => {
    const textures = getBakedTextures();
    for (const t of [textures.grass, textures.paddyWater, textures.woodGrain, textures.moquette]) {
      expect(t.colorSpace).toBe(SRGBColorSpace);
      expect(t.wrapS).toBe(RepeatWrapping);
      expect(t.wrapT).toBe(RepeatWrapping);
    }
    expect(textures.clouds).toHaveLength(BAKE_CLOUD_SHAPES);
    for (const t of textures.clouds) expect(t.colorSpace).toBe(NoColorSpace);
    expect(textures.dither.colorSpace).toBe(NoColorSpace);
    expect(textures.dither.wrapS).toBe(RepeatWrapping);
  });
});
