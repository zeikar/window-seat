import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  type ShaderMaterial,
} from 'three';
import { describe, expect, it } from 'vitest';
import { BAKE_CLOUD_SHAPES, BAKE_SEED, POSTER_SEED } from '../config';
import { ALBEDO, GOLDEN_HOUR, POSTER } from '../palette';
import {
  bakeCount,
  getBakedTextures,
  MOQUETTE_SEAM_U,
  paintCloud,
  paintGrass,
  paintImages,
  paintMoquette,
  paintPaddyWater,
  paintPosters,
  paintSand,
  paintWoodGrain,
  POSTER_ATLAS_COLUMNS,
  POSTER_CELL_HEIGHT,
  POSTER_CELL_WIDTH,
  POSTER_COUNT,
  POSTER_TEMPLATES,
  posterTemplate,
  posterUv,
  type Raster,
} from './bake';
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

describe('seat moquette', () => {
  it('stitches the seam between two seats down the middle of each tile', () => {
    const r = paintMoquette(BAKE_SEED);
    const luma = (x: number) => {
      let sum = 0;
      for (let y = 0; y < r.height; y++) sum += texel(r, x, y, 0) * 0.3 + texel(r, x, y, 1) * 0.59 + texel(r, x, y, 2) * 0.11;
      return sum / r.height;
    };
    const seam = Math.round(r.width * MOQUETTE_SEAM_U);
    let pile = 0;
    for (let x = 0; x < r.width / 4; x++) pile += luma(x) / (r.width / 4);
    expect(luma(seam)).toBeLessThan(pile * 0.85);
    expect(luma(seam - 1)).toBeLessThan(pile * 0.85);
  });

  it('is a blue pile', () => {
    for (const c of ALBEDO.moquette) {
      const [r, g, b] = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
      expect(b).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(r);
    }
  });
});

describe('ad posters', () => {
  it('choose a layout template by a hash of (seed, index): deterministic, varied, seed-dependent', () => {
    const templates = (seed: number) => Array.from({ length: POSTER_COUNT }, (_, i) => posterTemplate(seed, i));
    expect(templates(POSTER_SEED)).toEqual(templates(POSTER_SEED));
    for (const t of templates(POSTER_SEED)) expect(POSTER_TEMPLATES).toContain(t);
    // A row of them uses several templates.
    expect(new Set(templates(POSTER_SEED)).size).toBeGreaterThanOrEqual(3);
    // Across seeds every template turns up, and another seed gives another set.
    const all = new Set<string>();
    for (let seed = 0; seed < 20; seed++) for (const t of templates(seed)) all.add(t);
    expect(all).toEqual(new Set(POSTER_TEMPLATES));
    expect(templates(POSTER_SEED + 1)).not.toEqual(templates(POSTER_SEED));
  });

  it('paint the same atlas for a seed, and another for another seed', () => {
    const a = paintPosters(POSTER_SEED);
    expect(paintPosters(POSTER_SEED).data).toEqual(a.data);
    expect(paintPosters(POSTER_SEED + 1).data).not.toEqual(a.data);
    expect(a.width).toBe(POSTER_CELL_WIDTH * POSTER_ATLAS_COLUMNS);
    expect(a.height).toBe(POSTER_CELL_HEIGHT * (POSTER_COUNT / POSTER_ATLAS_COLUMNS));
  });

  it('paint every poster in the poster palette: a paper, bold shapes and text bars', () => {
    const r = paintPosters(POSTER_SEED);
    const palette = [...POSTER.paper, ...POSTER.accent, ...POSTER.ink, POSTER.light].map((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255]);
    for (let i = 0; i < POSTER_COUNT; i++) {
      const ox = (i % POSTER_ATLAS_COLUMNS) * POSTER_CELL_WIDTH;
      const oy = Math.floor(i / POSTER_ATLAS_COLUMNS) * POSTER_CELL_HEIGHT;
      const counts = new Map<number, number>();
      let onPalette = 0;
      let total = 0;
      for (let y = oy; y < oy + POSTER_CELL_HEIGHT; y++) {
        for (let x = ox; x < ox + POSTER_CELL_WIDTH; x++) {
          const t = [texel(r, x, y, 0), texel(r, x, y, 1), texel(r, x, y, 2)];
          total++;
          const k = palette.findIndex((p) => Math.abs(p[0]! - t[0]!) + Math.abs(p[1]! - t[1]!) + Math.abs(p[2]! - t[2]!) <= 3);
          if (k >= 0) {
            onPalette++;
            counts.set(k, (counts.get(k) ?? 0) + 1);
          }
        }
      }
      // Flat palette colours everywhere but the antialiased edges between shapes.
      expect(onPalette / total, `poster ${i}`).toBeGreaterThan(0.9);
      // At least three colours each covering a visible share: not a blank card.
      const used = [...counts.values()].filter((n) => n > total * 0.02);
      expect(used.length, `poster ${i}`).toBeGreaterThanOrEqual(3);
      // Dark "text" bars somewhere on it (the headline ink or a bold accent).
      const ink = palette.findIndex((p) => p[0] === ((POSTER.ink[0] >> 16) & 255) && p[1] === ((POSTER.ink[0] >> 8) & 255));
      expect((counts.get(ink) ?? 0) + (counts.get(ink + 1) ?? 0), `poster ${i} bars`).toBeGreaterThan(0);
    }
  });

  it('map each poster to its own cell, inset half a texel', () => {
    const seen = new Set<string>();
    for (let i = 0; i < POSTER_COUNT; i++) {
      const [u0, v0, u1, v1] = posterUv(i);
      expect(u0).toBeGreaterThan(0);
      expect(v0).toBeGreaterThan(0);
      expect(u1).toBeLessThan(1);
      expect(v1).toBeLessThan(1);
      expect(u1 - u0).toBeCloseTo(1 / POSTER_ATLAS_COLUMNS, 2);
      seen.add(`${u0},${v0}`);
    }
    expect(seen.size).toBe(POSTER_COUNT);
    expect(posterUv(POSTER_COUNT)).toEqual(posterUv(0));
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
    for (const t of [textures.grass, textures.paddyWater, textures.woodGrain, textures.moquette, textures.sand]) {
      expect(t.colorSpace).toBe(SRGBColorSpace);
      expect(t.wrapS).toBe(RepeatWrapping);
      expect(t.wrapT).toBe(RepeatWrapping);
    }
    expect(textures.clouds).toHaveLength(BAKE_CLOUD_SHAPES);
    for (const t of textures.clouds) expect(t.colorSpace).toBe(NoColorSpace);
    expect(textures.dither.colorSpace).toBe(NoColorSpace);
    expect(textures.dither.wrapS).toBe(RepeatWrapping);
    // The poster atlas: colours, clamped (it does not tile), with no mipmaps, whose smaller
    // levels would bleed a neighbouring cell into each poster's edge.
    expect(textures.posters.colorSpace).toBe(SRGBColorSpace);
    expect(textures.posters.wrapS).toBe(ClampToEdgeWrapping);
    expect(textures.posters.generateMipmaps).toBe(false);
    expect(textures.posters.minFilter).toBe(LinearFilter);
    expect(textures.grass.minFilter).toBe(LinearMipmapLinearFilter);
  });
});
