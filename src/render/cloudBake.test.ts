import { describe, expect, it } from 'vitest';
import { BAKE_SEED } from '../config';
import type { Raster } from './bake';
import {
  ALTOCUMULUS_SIZE,
  CIRRUS_SIZE,
  cloudLayerPainted,
  cloudLayerPaints,
  cloudLayerTexture,
  cloudRaster,
  distanceInside,
  paintAltocumulus,
  paintCirrus,
  paintCloudLayer,
} from './cloudBake';

const channel = (r: Raster, x: number, y: number, c: number): number => r.data[(y * r.width + x) * 4 + c] ?? 0;

/** A disc of density 1 (radius in texels) on a field of 0. */
function disc(w: number, h: number, radius: number): Float32Array {
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2) < radius ? 1 : 0;
  return d;
}

describe('the clouds’ distance field', () => {
  it('measures each texel’s distance in from the outline, exactly', () => {
    const w = 64;
    const h = 48;
    const d = distanceInside(disc(w, h, 18), w, h);
    // Outside: 0. Just inside the outline: a texel or two. At the middle: the radius, to a texel.
    expect(d[0]).toBe(0);
    expect(d[(h / 2) * w + w / 2 - 17]).toBeLessThanOrEqual(2);
    expect(d[(h / 2) * w + w / 2]).toBeGreaterThan(16.5);
    expect(d[(h / 2) * w + w / 2]).toBeLessThan(18.5);
    // Euclidean, not chessboard: along a diagonal, as along an axis.
    const diagonal = d[(h / 2 - 9) * w + w / 2 - 9] ?? 0;
    expect(diagonal).toBeCloseTo(18 - Math.hypot(8.5, 8.5), 0);
  });
});

describe('the clouds’ lighting maps', () => {
  const w = 96;
  const h = 64;
  const r = cloudRaster(disc(w, h, 24), w, h, { domeRadius: 12 });

  it('keep the density in R', () => {
    expect(channel(r, w / 2, h / 2, 0)).toBe(255);
    expect(channel(r, 0, 0, 0)).toBe(0);
  });

  it('turn the normal outwards at the outline and towards the viewer inside (a dome)', () => {
    const cx = w / 2;
    const cy = h / 2;
    // G is x (right), B is y (up), both 0.5 + 0.5 n.
    expect(channel(r, cx + 22, cy, 1)).toBeGreaterThan(200);
    expect(channel(r, cx - 23, cy, 1)).toBeLessThan(55);
    expect(channel(r, cx, cy - 23, 2)).toBeGreaterThan(200);
    expect(channel(r, cx, cy + 22, 2)).toBeLessThan(55);
    expect(Math.abs(channel(r, cx, cy, 1) - 128)).toBeLessThan(4);
    expect(Math.abs(channel(r, cx, cy, 2) - 128)).toBeLessThan(4);
  });

  it('thicken from 0 at the outline to 1 a dome’s radius in', () => {
    expect(channel(r, 0, 0, 3)).toBe(0);
    expect(channel(r, w / 2 + 23, h / 2, 3)).toBeLessThan(110);
    expect(channel(r, w / 2, h / 2, 3)).toBe(255);
  });
});

describe('the altocumulus and cirrus', () => {
  for (const [name, paint, size] of [
    ['altocumulus', paintAltocumulus, ALTOCUMULUS_SIZE],
    ['cirrus', paintCirrus, CIRRUS_SIZE],
  ] as const) {
    it(`paints ${name} shapes deterministically, each seed its own, clear along the border`, () => {
      const a = paint(BAKE_SEED);
      expect(paint(BAKE_SEED).data).toEqual(a.data);
      expect(paint(BAKE_SEED + 1).data).not.toEqual(a.data);
      expect([a.width, a.height]).toEqual([size.width, size.height]);
      for (let x = 0; x < a.width; x++) {
        expect(channel(a, x, 0, 0)).toBeLessThan(64);
        expect(channel(a, x, a.height - 1, 0)).toBeLessThan(64);
      }
      for (let y = 0; y < a.height; y++) {
        expect(channel(a, 0, y, 0)).toBeLessThan(64);
        expect(channel(a, a.width - 1, y, 0)).toBeLessThan(64);
      }
      let inside = 0;
      for (let i = 0; i < a.width * a.height; i++) if ((a.data[i * 4] ?? 0) >= 128) inside++;
      expect(inside).toBeGreaterThan(a.width * a.height * 0.05);
    });
  }

  it('paints the cirrus soft: a wide spread of densities, not a cut-out', () => {
    const c = paintCirrus(BAKE_SEED);
    let partial = 0;
    for (let i = 0; i < c.width * c.height; i++) {
      const d = c.data[i * 4] ?? 0;
      if (d > 30 && d < 200) partial++;
    }
    expect(partial).toBeGreaterThan(c.width * c.height * 0.05);
  });
});

describe('a cloud layer’s texture', () => {
  it('holds its rasters, one array layer per shape', () => {
    const shapes = [paintAltocumulus(1), paintAltocumulus(2)];
    const t = cloudLayerTexture(shapes);
    const image = t.image as { width: number; height: number; depth: number; data: Uint8Array };
    expect([image.width, image.height, image.depth]).toEqual([ALTOCUMULUS_SIZE.width, ALTOCUMULUS_SIZE.height, 2]);
    expect(image.data.subarray(image.data.length / 2)).toEqual(shapes[1]!.data);
    expect(cloudLayerPainted(t)).toBe(true);
    expect(paintCloudLayer(t)).toBe(false);
  });

  it('is painted once, on first use, when given a painter', () => {
    const painted: number[] = [];
    const t = cloudLayerTexture({ ...CIRRUS_SIZE, shapes: 2 }, (i) => {
      painted.push(i);
      return paintCirrus(40 + i);
    });
    const image = t.image as { data: Uint8Array };
    expect(image.data.every((v) => v === 0)).toBe(true);
    expect(cloudLayerPainted(t)).toBe(false);
    const paints = cloudLayerPaints();
    expect(paintCloudLayer(t)).toBe(true);
    expect(paintCloudLayer(t)).toBe(false);
    expect(painted).toEqual([0, 1]);
    expect(cloudLayerPaints()).toBe(paints + 1);
    expect(image.data.subarray(0, image.data.length / 2)).toEqual(paintCirrus(40).data);
  });
});
