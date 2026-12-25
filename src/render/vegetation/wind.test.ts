import { describe, expect, it } from 'vitest';
import { BAKE_SEED, CHUNK_LENGTH, WIND } from '../../config';
import { getBakedTextures } from '../bake';
import { bakeGust, GUST_LAYER, MAP_LAYERS, MAP_TILE_SIZE } from '../bakeMaps';
import { flutterPhase, gustOffset, updateWaves, waveOffset, Wind, WIND_WAVES_GLSL, windDirection } from './wind';

// The wind over the grass (#64): its phases follow the ride time alone (so frozen frames are
// identical), and its gust noise is baked with the surface maps.

describe('the wind', () => {
  it('blows one unit direction, its gusts drifting downwind at their speed', () => {
    const d = windDirection();
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1, 12);
    const [x0, y0] = gustOffset(10);
    const [x1, y1] = gustOffset(10.5);
    // Half a second on: half a second's drift (in tiles), against the direction (the pattern
    // read at a point comes from upwind of it).
    const step = (WIND.gustSpeedMps * 0.5) / WIND.gustTileM;
    const wrap = (v: number): number => v - Math.round(v);
    expect(wrap(x1 - x0)).toBeCloseTo(-d.x * step, 9);
    expect(wrap(y1 - y0)).toBeCloseTo(-d.y * step, 9);
  });

  it('keeps its phases in range however long the ride, and holds them while time holds', () => {
    for (const t of [0, 1, 1e3, 1e6, 3.6e7]) {
      const [x, y] = gustOffset(t);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(1);
      const p = flutterPhase(t);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThan(Math.PI * 2);
    }
    const wind = new Wind(getBakedTextures().maps.layers);
    wind.update(42);
    const offset = wind.uniforms.uGustOffset.value;
    const at = [offset.x, offset.y, wind.uniforms.uFlutterPhase.value];
    wind.update(42);
    expect([offset.x, offset.y, wind.uniforms.uFlutterPhase.value]).toEqual(at);
    expect(wind.uniforms.uGustOffset.value).toBe(offset);
    expect(wind.uniforms.uGustLayer.value).toBe(GUST_LAYER);
  });
});

describe('the waves over the crops', () => {
  it('drift downwind with the gusts, one offset to a look, and run on over a chunk’s edge', () => {
    const look = {};
    const { value } = waveOffset(look);
    updateWaves(look, 3.6e7);
    const at = value.clone();
    updateWaves(look, 3.6e7 + 2);
    expect(waveOffset(look).value).toBe(value);
    const d = windDirection();
    const wrap = (v: number): number => v - Math.round(v);
    expect(wrap(value.x - at.x) * CHUNK_LENGTH).toBeCloseTo(-d.x * 2 * WIND.gustSpeedMps, 4);
    expect(wrap(value.y - at.y) * CHUNK_LENGTH).toBeCloseTo(-d.y * 2 * WIND.gustSpeedMps, 4);
    for (const v of [value.x, value.y]) expect(v >= 0 && v < 1).toBe(true);
    // Every sine makes whole turns in a chunk's length, so the pattern repeats with the chunks and with the offset.
    const turns = [...WIND_WAVES_GLSL.matchAll(/dot\(q, vec2\(([-\d.]+), ([-\d.]+)\)\)/g)].flatMap((m) => [Number(m[1]), Number(m[2])]);
    expect(turns.length).toBeGreaterThanOrEqual(12);
    for (const t of turns) expect(Number.isInteger(t)).toBe(true);
  });
});

describe('the gust noise', () => {
  it('is baked deterministically, a full-range tile, as a layer of the maps texture', () => {
    const a = bakeGust(BAKE_SEED + 308);
    expect(bakeGust(BAKE_SEED + 308).data).toEqual(a.data);
    expect(bakeGust(BAKE_SEED + 309).data).not.toEqual(a.data);
    expect([a.width, a.height]).toEqual([MAP_TILE_SIZE, MAP_TILE_SIZE]);
    for (const channel of [0, 1]) {
      let lo = 255;
      let hi = 0;
      for (let i = channel; i < a.data.length; i += 4) {
        lo = Math.min(lo, a.data[i]!);
        hi = Math.max(hi, a.data[i]!);
      }
      expect([lo, hi]).toEqual([0, 255]);
    }
    // It tiles: the left and right columns, and top and bottom rows, are as close as neighbours.
    const at = (x: number, y: number): number => a.data[(y * a.width + x) * 4]!;
    let seam = 0;
    let inside = 0;
    for (let y = 0; y < a.height; y++) {
      seam += Math.abs(at(0, y) - at(a.width - 1, y));
      inside += Math.abs(at(1, y) - at(0, y));
    }
    expect(seam).toBeLessThan(inside * 2 + a.height);
    expect(GUST_LAYER).toBe(2 * MAP_LAYERS.length);
    // It is the last.
    expect(getBakedTextures().maps.layers.image.depth).toBe(GUST_LAYER + 1);
  });
});
