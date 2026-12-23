import { ClampToEdgeWrapping, DataArrayTexture, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping } from 'three';
import { describe, expect, it } from 'vitest';
import { BAKE_SEED } from '../config';
import { MAP_TILES, ORM_OCCLUSION_SCALE, SURFACE_MAPS, SURFACES, surfaceOrmRange, type SurfaceKey } from '../materials';
import { GOLDEN_HOUR } from '../palette';
import {
  bakeCount,
  bakeTimes,
  getBakedTextures,
  KAWARA_ATLAS_HEIGHT,
  KAWARA_ATLAS_WIDTH,
  KAWARA_BANDS,
  mapBakeCount,
  paintImages,
  type Raster,
} from './bake';
import {
  bakeMaps,
  bakeRelief,
  bakeWaves,
  RELIEF_LAYER,
  WAVE_LAYER,
  createMapTextures,
  GUST_LAYER,
  fillMapTextures,
  kawaraRowSurface,
  layerSurface,
  MAP_LAYERS,
  MAP_TILE_SIZE,
  surfaceMaps,
  WAVE_TILE_SIZE,
  type TileMaps,
} from './bakeMaps';
import { STATION_BANDS, stationRowSurface } from './stationAtlas';
import { createLook, createSurfaceMaterial, setSurfaceQuality } from './surface';
import { LEAF_LAYERS } from './vegetation/leafBake';

// The baked normal and ORM maps (#51): deterministic, unit normals with slopes the table's
// strengths assume, seamless where their tiles repeat, and ORM channels inside the table's
// ranges. One bake serves every test.

const images = paintImages(BAKE_SEED);
const maps = bakeMaps(images, BAKE_SEED);

/** Map rows per painted atlas row: the kawara atlas is painted at its maps' size. */
const ATLAS_UPSCALE = 1;

/** Every tile's maps by name: the array's square layers and the kawara atlas. */
const ALL: readonly (readonly [string, TileMaps])[] = [...MAP_LAYERS.map((tile) => [tile, maps.layers[tile]] as const), ['kawara', maps.kawara]];

/** The decoded normal at a texel: each byte back to −1…1. */
function normalAt(r: Raster, x: number, y: number): [number, number, number] {
  const i = (y * r.width + x) * 4;
  return [(r.data[i]! / 255) * 2 - 1, (r.data[i + 1]! / 255) * 2 - 1, (r.data[i + 2]! / 255) * 2 - 1];
}

/** Painted rows per map row of the station's trim atlas, which is painted finer than its maps. */
const STATION_DOWNSCALE = images.station.height / MAP_TILE_SIZE;

/** The bands of the station's trim atlas that repeat along the line: the rest are cells (paint, fronts). */
const STATION_RUNNING_ROWS = STATION_BANDS.wood[1] / STATION_DOWNSCALE;

/** The surface a texel's ORM is: a square tile's one surface, or the atlas band's. */
function surfaceAt(name: string, y: number): SurfaceKey {
  if (name === 'station') return stationRowSurface(y * STATION_DOWNSCALE);
  return name === 'kawara' ? kawaraRowSurface(Math.floor(y / ATLAS_UPSCALE)) : layerSurface(name as (typeof MAP_LAYERS)[number]);
}

/** The row ranges a map's occlusion is a mean of 1 over: the tile, or each atlas band. */
function regionsOf(name: string, r: Raster): (readonly [number, number])[] {
  if (name === 'station') return Object.values(STATION_BANDS).map(([r0, r1]) => [r0 / STATION_DOWNSCALE, r1 / STATION_DOWNSCALE] as const);
  return name === 'kawara' ? Object.values(KAWARA_BANDS).map(([r0, r1]) => [r0 * ATLAS_UPSCALE, r1 * ATLAS_UPSCALE] as const) : [[0, r.height]];
}

/** A texel's occlusion, decoded as the shader does. */
const occlusionAt = (r: Raster, i: number): number => (r.data[i * 4]! / 255) * ORM_OCCLUSION_SCALE;

/** Mean absolute difference (all four bytes) between two columns (down to row `height`), or two rows with `rows`. */
function lineDifference(r: Raster, a: number, b: number, rows = false, height = r.height): number {
  let sum = 0;
  const n = rows ? r.width : height;
  for (let i = 0; i < n; i++) {
    const ia = rows ? (a * r.width + i) * 4 : (i * r.width + a) * 4;
    const ib = rows ? (b * r.width + i) * 4 : (i * r.width + b) * 4;
    for (let c = 0; c < 4; c++) sum += Math.abs(r.data[ia + c]! - r.data[ib + c]!);
  }
  return sum / (n * 4);
}

describe('baked maps', () => {
  it('bake every tile of the table, at twice the painted resolution, and the kawara atlas at its own', () => {
    expect([...MAP_LAYERS, 'kawara'].sort()).toEqual([...MAP_TILES].sort());
    for (const tile of MAP_LAYERS) {
      for (const r of [maps.layers[tile].normal, maps.layers[tile].orm]) {
        expect([r.width, r.height], tile).toEqual([MAP_TILE_SIZE, MAP_TILE_SIZE]);
      }
    }
    expect(MAP_TILE_SIZE).toBe(images.grass.width * 2);
    expect([maps.kawara.normal.width, maps.kawara.normal.height]).toEqual([KAWARA_ATLAS_WIDTH * ATLAS_UPSCALE, KAWARA_ATLAS_HEIGHT * ATLAS_UPSCALE]);
  });

  it('are deterministic: the same seed bakes the same bytes, another seed others', () => {
    const again = bakeMaps(paintImages(BAKE_SEED), BAKE_SEED);
    expect(again.leaves.map((r) => r.data)).toEqual(maps.leaves.map((r) => r.data));
    for (const tile of MAP_LAYERS) {
      expect(again.layers[tile].normal.data, tile).toEqual(maps.layers[tile].normal.data);
      expect(again.layers[tile].orm.data, tile).toEqual(maps.layers[tile].orm.data);
    }
    expect(again.kawara.normal.data).toEqual(maps.kawara.normal.data);
    expect(again.kawara.orm.data).toEqual(maps.kawara.orm.data);
    const other = bakeMaps(images, BAKE_SEED + 1);
    expect(other.layers.concrete.normal.data).not.toEqual(maps.layers.concrete.normal.data);
    expect(other.kawara.normal.data).not.toEqual(maps.kawara.normal.data);
  });

  it('hold unit normals (within 1/127) facing out, sloped at most 1, or an atlas band at its surface’s strength', () => {
    for (const [name, m] of ALL) {
      const r = m.normal;
      let tilted = 0;
      for (let y = 0; y < r.height; y++) {
        const limit = name === 'kawara' || name === 'station' ? SURFACES[surfaceAt(name, y)].normalStrength : 1;
        for (let x = 0; x < r.width; x++) {
          const [nx, ny, nz] = normalAt(r, x, y);
          const length = Math.hypot(nx, ny, nz);
          if (Math.abs(length - 1) > 1 / 127) expect.fail(`${name} (${x}, ${y}): length ${length}`);
          if (nz <= 0) expect.fail(`${name} (${x}, ${y}): faces in, z ${nz}`);
          // The slope, its byte rounding allowed for.
          const slope = Math.hypot(nx, ny) / nz;
          if (slope > limit + 0.02) expect.fail(`${name} (${x}, ${y}): slope ${slope} over ${limit}`);
          if (slope > 0.05) tilted++;
        }
      }
      // Not flat: a relief is there to see.
      expect(tilted / (r.width * r.height), name).toBeGreaterThan(0.2);
    }
  });

  it('wrap seamlessly: across a tile’s edge both maps change as between neighbouring texels inside it', () => {
    for (const [name, m] of ALL) {
      for (const r of [m.normal, m.orm]) {
        // An atlas repeats across only; its bands are clamped down.
        const axes = name === 'kawara' || name === 'station' ? [false] : [false, true];
        const height = name === 'station' ? STATION_RUNNING_ROWS : r.height;
        for (const rows of axes) {
          const n = rows ? r.height : r.width;
          const inside: number[] = [];
          for (let i = 0; i + 1 < n; i++) inside.push(lineDifference(r, i, i + 1, rows, height));
          const mean = inside.reduce((a, b) => a + b, 0) / inside.length;
          const sd = Math.sqrt(inside.reduce((a, b) => a + (b - mean) ** 2, 0) / inside.length);
          const edge = lineDifference(r, n - 1, 0, rows, height);
          // A seam would stand out of the neighbours' spread; the edge is one of them. The trim
          // atlas's edge is a joint between two slabs, as its middle is.
          const limit = name === 'station' ? 1.25 * inside[n / 2 - 1]! : mean + 3 * sd;
          expect(edge, `${name} ${rows ? 'top and bottom' : 'left and right'}`).toBeLessThanOrEqual(limit);
          expect(edge, name).toBeGreaterThan(0);
        }
      }
    }
  });

  it('keep every ORM texel inside its surface’s ranges from the table', () => {
    const tolerance = 0.5 / 255 + 1e-9;
    for (const [name, m] of ALL) {
      const r = m.orm;
      let occluded = 0;
      for (let y = 0; y < r.height; y++) {
        const range = surfaceOrmRange(surfaceAt(name, y));
        for (let x = 0; x < r.width; x++) {
          const i = (y * r.width + x) * 4;
          const [o, g, b] = [occlusionAt(r, y * r.width + x), r.data[i + 1]! / 255, r.data[i + 2]! / 255];
          for (const [channel, value, [lo, hi], within] of [
            ['occlusion', o, range.occlusion, tolerance * ORM_OCCLUSION_SCALE],
            ['roughness', g, range.roughness, tolerance],
            ['metalness', b, range.metalness, tolerance],
          ] as const) {
            if (value < lo - within || value > hi + within) expect.fail(`${name} (${x}, ${y}) ${channel} ${value} outside [${lo}, ${hi}]`);
          }
          if (o < 0.95) occluded++;
        }
      }
      expect(occluded, `${name}: some crevices`).toBeGreaterThan(0);
    }
  });

  it('move light about with their occlusion, darkening none: a mean of 1 over every tile and atlas band', () => {
    for (const [name, m] of ALL) {
      const r = m.orm;
      for (const [r0, r1] of regionsOf(name, r)) {
        let sum = 0;
        for (let i = r0 * r.width; i < r1 * r.width; i++) sum += occlusionAt(r, i);
        // Byte rounding aside (half a step, scaled), exactly 1.
        expect(sum / ((r1 - r0) * r.width), `${name} rows ${r0}–${r1}`).toBeCloseTo(1, 2);
      }
    }
  });

  it('give the atlas’s bands their own surfaces’ roughness: glossier roof tiles than plastered walls', () => {
    // Over painted rows y0–y1.
    const mean = (y0: number, y1: number): number => {
      const { width, data } = maps.kawara.orm;
      let sum = 0;
      for (let y = y0 * ATLAS_UPSCALE; y < y1 * ATLAS_UPSCALE; y++) for (let x = 0; x < width; x++) sum += data[(y * width + x) * 4 + 1]!;
      return sum / ((y1 - y0) * ATLAS_UPSCALE * width * 255);
    };
    expect(kawaraRowSurface(0)).toBe('kawara');
    expect(kawaraRowSurface(440)).toBe('plaster');
    expect(mean(...KAWARA_BANDS.roof)).toBeCloseTo(SURFACES.kawara.roughness, 1);
    expect(mean(...KAWARA_BANDS.wallPlaster)).toBeCloseTo(SURFACES.plaster.roughness, 1);
    // And the windows' panes the least rough of all.
    expect(mean(...KAWARA_BANDS.glazing)).toBeCloseTo(SURFACES.windowPane.roughness, 1);
  });
});

describe('map textures', () => {
  it('pack each tile’s normal and ORM maps as two layers of one array texture, then the gusts and the leaves, data, mipmapped once', () => {
    const textures = createMapTextures(images);
    expect(textures.layers).toBeInstanceOf(DataArrayTexture);
    expect(textures.layers.image.depth).toBe(MAP_LAYERS.length * 2 + 1 + LEAF_LAYERS.length);
    expect(GUST_LAYER).toBe(MAP_LAYERS.length * 2);
    expect(textures.kawara.image.depth).toBe(2);
    for (const t of [textures.layers, textures.kawara]) {
      expect(t.colorSpace).toBe(NoColorSpace);
      expect(t.generateMipmaps).toBe(true);
      expect(t.minFilter).toBe(LinearMipmapLinearFilter);
      expect(t.wrapS).toBe(RepeatWrapping);
      // Empty, and never uploaded, until the maps are baked into it.
      expect(t.image.data).toBeNull();
      expect(t.version).toBe(0);
    }
    fillMapTextures(textures, maps);
    for (const t of [textures.layers, textures.kawara]) {
      // Uploaded (and its mipmaps generated) once: one needsUpdate, never again.
      expect(t.version).toBe(1);
      expect(t.image.data).toBeInstanceOf(Uint8Array);
    }
    expect(textures.layers.wrapT).toBe(RepeatWrapping);
    expect(textures.kawara.wrapT).toBe(ClampToEdgeWrapping);
    // Rows bottom first, so v = 1 is a raster's top row: the grass ORM layer's last row is its first.
    const { width, height } = maps.layers.grass.orm;
    const layer = 1;
    const row = width * 4;
    const data = textures.layers.image.data as Uint8Array;
    const top = data.subarray(layer * row * height + (height - 1) * row, (layer + 1) * row * height);
    expect(top).toEqual(maps.layers.grass.orm.data.subarray(0, row));
  });

  it('give each mapped surface its layer, and concrete and asphalt a size to project by', () => {
    const textures = createMapTextures(images);
    for (const key of Object.keys(SURFACES) as SurfaceKey[]) {
      const m = surfaceMaps(textures, key);
      const tile = SURFACE_MAPS[key];
      if (!tile) {
        expect(m, key).toBeNull();
        continue;
      }
      expect(m!.texture, key).toBe(tile === 'kawara' ? textures.kawara : textures.layers);
      expect(m!.layer, key).toBe(tile === 'kawara' ? 0 : 2 * MAP_LAYERS.indexOf(tile));
      expect(m!.projectM > 0, key).toBe(tile === 'concrete' || tile === 'asphalt');
    }
    // Each square tile is one surface's: its ORM is that row's.
    for (const tile of MAP_LAYERS) expect(SURFACE_MAPS[layerSurface(tile)]).toBe(tile);
  });

  it('are baked once, when a preset first draws them (never on Low), and shared by every material', () => {
    const textures = getBakedTextures();
    expect(getBakedTextures().maps).toBe(textures.maps);
    const look = createLook(GOLDEN_HOUR);
    setSurfaceQuality(look, 'low');
    const wood = createSurfaceMaterial(look, 'wood');
    // Low draws every row flat: the startup paints, and bakes no maps.
    expect(bakeCount()).toBe(1);
    expect(mapBakeCount()).toBe(0);
    expect(bakeTimes().mapsMs).toBe(0);
    expect(textures.maps.layers.image.data).toBeNull();
    setSurfaceQuality(look, 'high');
    expect(mapBakeCount()).toBe(1);
    expect(bakeTimes().mapsMs).toBeGreaterThan(0);
    expect(textures.maps.layers.image.data).toBeInstanceOf(Uint8Array);
    expect(textures.maps.kawara.image.data).toBeInstanceOf(Uint8Array);
    const grass = createSurfaceMaterial(look, 'grass');
    const roof = createSurfaceMaterial(look, 'kawara', { map: textures.kawara });
    setSurfaceQuality(look, 'low');
    setSurfaceQuality(look, 'ultra');
    expect(mapBakeCount()).toBe(1);
    expect(bakeCount()).toBe(1);
    expect(wood.uniforms.uSurfaceMaps!.value).toBe(textures.maps.layers);
    expect(grass.uniforms.uSurfaceMaps!.value).toBe(textures.maps.layers);
    expect(roof.uniforms.uSurfaceMaps!.value).toBe(textures.maps.kawara);
    expect(wood.uniforms.uMapLayer!.value).not.toBe(grass.uniforms.uMapLayer!.value);
    // The station's trim atlas is as strict about its own.
    expect(createSurfaceMaterial(look, 'stationTrim', { map: textures.station }).uniforms.uSurfaceMaps!.value).toBe(textures.maps.layers);
    expect(createSurfaceMaterial(look, 'stationTrim', { map: textures.kawara }).uniforms.uSurfaceMaps).toBeUndefined();
    // An atlas's maps follow its UVs: drawn over the atlas only, flat with another map or none.
    for (const surface of ['kawara', 'plaster', 'foliage'] as const) {
      expect(createSurfaceMaterial(look, surface, { map: textures.kawara }).uniforms.uSurfaceMaps, surface).toBeDefined();
      expect(createSurfaceMaterial(look, surface).uniforms.uSurfaceMaps, surface).toBeUndefined();
      expect(createSurfaceMaterial(look, surface, { map: textures.grass }).uniforms.uSurfaceMaps, surface).toBeUndefined();
    }
  });
});

describe('the wave tiles (#62)', () => {
  const waves = bakeWaves(BAKE_SEED);
  /** A tile's slope (channel 0 or 1 of the swell, 2 or 3 of the ripples), wrapping. */
  const slope = (x: number, y: number, c: number): number => {
    const n = WAVE_TILE_SIZE;
    return (waves.data[(((y + n) % n) * n + ((x + n) % n)) * 4 + c]! / 255) * 2 - 1;
  };

  it('are deterministic: the same seed bakes the same bytes, another seed others', () => {
    expect([waves.width, waves.height]).toEqual([WAVE_TILE_SIZE, WAVE_TILE_SIZE]);
    expect(bakeWaves(BAKE_SEED).data).toEqual(waves.data);
    expect(bakeWaves(BAKE_SEED + 1).data).not.toEqual(waves.data);
    // The startup painting's own.
    expect(images.waves.data).toEqual(bakeWaves(BAKE_SEED + 2).data);
  });

  it('wrap seamlessly: across a tile’s edge the slopes change as between neighbouring texels inside it', () => {
    for (const rows of [false, true]) {
      const inside: number[] = [];
      for (let i = 0; i + 1 < WAVE_TILE_SIZE; i++) inside.push(lineDifference(waves, i, i + 1, rows));
      expect(lineDifference(waves, WAVE_TILE_SIZE - 1, 0, rows)).toBeLessThanOrEqual(Math.max(...inside));
    }
  });

  it('are the slopes of one surface: level on the whole, using the full range, and curl-free, across the seam too', () => {
    for (const c of [0, 1, 2, 3]) {
      let sum = 0;
      for (let i = 0; i < WAVE_TILE_SIZE ** 2; i++) sum += (waves.data[i * 4 + c]! / 255) * 2 - 1;
      // Mipmapped away, far water is level: its smallest mip leans less than a byte's step.
      expect(Math.abs(sum / WAVE_TILE_SIZE ** 2), `channel ${c}`).toBeLessThan(1 / 255);
    }
    for (const tile of [0, 2]) {
      let steepest = 0;
      let curl = 0;
      let bend = 0;
      for (let y = 0; y < WAVE_TILE_SIZE; y++) {
        for (let x = 0; x < WAVE_TILE_SIZE; x++) {
          steepest = Math.max(steepest, Math.abs(slope(x, y, tile)), Math.abs(slope(x, y, tile + 1)));
          const acrossY = slope(x, y + 1, tile) - slope(x, y - 1, tile);
          const acrossX = slope(x + 1, y, tile + 1) - slope(x - 1, y, tile + 1);
          curl += Math.abs(acrossY - acrossX);
          bend += Math.abs(acrossY) + Math.abs(acrossX);
        }
      }
      expect(steepest, `tile ${tile}`).toBeGreaterThan(0.99);
      expect(curl / bend, `tile ${tile}`).toBeLessThan(0.1);
    }
  });
});

describe('the land’s relief (#70)', () => {
  const relief = bakeRelief(BAKE_SEED);

  it('is deterministic: the same seed bakes the same bytes, another seed others', () => {
    expect([relief.width, relief.height]).toEqual([WAVE_TILE_SIZE, WAVE_TILE_SIZE]);
    expect(bakeRelief(BAKE_SEED).data).toEqual(relief.data);
    expect(bakeRelief(BAKE_SEED + 1).data).not.toEqual(relief.data);
    expect(images.relief.data).toEqual(bakeRelief(BAKE_SEED + 7).data);
  });

  it('wraps seamlessly: across a tile’s edge the slopes change as between neighbouring texels inside it', () => {
    for (const rows of [false, true]) {
      const inside: number[] = [];
      for (let i = 0; i + 1 < WAVE_TILE_SIZE; i++) inside.push(lineDifference(relief, i, i + 1, rows));
      expect(lineDifference(relief, WAVE_TILE_SIZE - 1, 0, rows)).toBeLessThanOrEqual(Math.max(...inside));
    }
  });

  it('is level on the whole, so a far hillside or field flattens to its own colour', () => {
    for (const c of [0, 1, 2, 3]) {
      let sum = 0;
      for (let i = 0; i < WAVE_TILE_SIZE ** 2; i++) sum += (relief.data[i * 4 + c]! / 255) * 2 - 1;
      expect(Math.abs(sum / WAVE_TILE_SIZE ** 2), `channel ${c}`).toBeLessThan(2 / 255);
    }
  });

  it('shares one texture with the waves, each its own layer, its first row at v = 1', () => {
    const { data, width, height, depth } = getBakedTextures().waves.image as { data: Uint8Array; width: number; height: number; depth: number };
    expect([width, height, depth]).toEqual([WAVE_TILE_SIZE, WAVE_TILE_SIZE, 2]);
    const row = width * 4;
    for (const [layer, raster] of [
      [WAVE_LAYER, images.waves],
      [RELIEF_LAYER, images.relief],
    ] as const) {
      const top = layer * row * height + (height - 1) * row;
      expect(data.subarray(top, top + row)).toEqual(raster.data.subarray(0, row));
    }
  });
});
