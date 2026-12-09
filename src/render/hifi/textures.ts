import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  ClampToEdgeWrapping,
  RGBAFormat,
  UnsignedByteType,
  type Texture,
} from 'three';
import { KAWARA_BANDS, type BakedTextures, type KawaraBand } from '../bake';

// SPIKE: procedural normal and roughness maps, baked once on the CPU. Height comes either from
// the luminance of an existing baked colour texture (so the relief lines up with what is
// painted: roof tile courses, wood grain, fabric seams) or from tileable value noise.

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Tileable value noise at integer period `p` (cells across the tile). */
function valueNoise(u: number, v: number, p: number, seed: number): number {
  const x = u * p;
  const y = v * p;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const w = (i: number) => ((i % p) + p) % p;
  const a = hash(w(x0), w(y0), seed);
  const b = hash(w(x0 + 1), w(y0), seed);
  const c = hash(w(x0), w(y0 + 1), seed);
  const d = hash(w(x0 + 1), w(y0 + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Tileable fbm, 0–1. */
export function fbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(u, v, p, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function luminanceHeight(texture: DataTexture): { h: Float32Array; w: number; hgt: number } {
  const image = texture.image as { data: Uint8Array; width: number; height: number };
  const { data, width, height } = image;
  const h = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    h[i] = (0.2126 * (data[i * 4] ?? 0) + 0.7152 * (data[i * 4 + 1] ?? 0) + 0.0722 * (data[i * 4 + 2] ?? 0)) / 255;
  }
  return { h, w: width, hgt: height };
}

/**
 * Tangent-space normal map (rows top first, like the bake, so it shares the colour map's
 * layout and flipY) from a height field; `strength` per row lets atlas bands differ.
 */
function normalMapFromHeight(
  h: Float32Array,
  w: number,
  hgt: number,
  strength: (row: number) => number,
  wrap: boolean,
): DataTexture {
  const out = new Uint8Array(w * hgt * 4);
  const at = (x: number, y: number): number => {
    if (wrap) {
      x = ((x % w) + w) % w;
      y = ((y % hgt) + hgt) % hgt;
    } else {
      x = Math.min(Math.max(x, 0), w - 1);
      y = Math.min(Math.max(y, 0), hgt - 1);
    }
    return h[y * w + x] ?? 0;
  };
  for (let y = 0; y < hgt; y++) {
    const s = strength(y);
    for (let x = 0; x < w; x++) {
      // Sobel.
      const dx =
        at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy =
        at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      // Rows run down the image (towards -v): +v gradient is -dy.
      let nx = -dx * s;
      let ny = dy * s;
      let nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
      const i = (y * w + x) * 4;
      out[i] = Math.round((nx * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return dataTexture(out, w, hgt, wrap);
}

function dataTexture(data: Uint8Array, w: number, h: number, wrap: boolean): DataTexture {
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.flipY = true;
  t.wrapS = t.wrapT = wrap ? RepeatWrapping : ClampToEdgeWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = NoColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Roughness (G) and metalness (B) per atlas row, with a little luminance variation. */
const BAND_ROUGHNESS: Record<KawaraBand, number> = {
  roof: 0.42,
  ridge: 0.45,
  soffit: 0.85,
  wallLower: 0.8,
  wallUpper: 0.82,
  plaster: 0.92,
  footing: 0.95,
  bark: 0.92,
  cedar: 0.9,
  broadleaf: 0.86,
  gravel: 0.95,
  vendingDeep: 0.28,
  vendingPale: 0.28,
};
const BAND_RELIEF: Record<KawaraBand, number> = {
  roof: 3.2,
  ridge: 2.5,
  soffit: 1.2,
  wallLower: 1.6,
  wallUpper: 1.2,
  plaster: 1.0,
  footing: 2.0,
  bark: 3.0,
  cedar: 2.4,
  broadleaf: 2.8,
  gravel: 3.0,
  vendingDeep: 0.4,
  vendingPale: 0.4,
};

function bandOfRow(row: number): KawaraBand {
  for (const [band, [r0, r1]] of Object.entries(KAWARA_BANDS) as [KawaraBand, readonly [number, number]][]) {
    if (row >= r0 && row < r1) return band;
  }
  return 'plaster';
}

export interface HifiMaps {
  readonly normal: Texture;
  readonly roughness: Texture;
}

function roughnessMap(
  h: Float32Array,
  w: number,
  hgt: number,
  rough: (row: number, x: number, lum: number) => number,
  wrap: boolean,
): DataTexture {
  const out = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = rough(y, x, h[i] ?? 0);
      out[i * 4] = 255;
      out[i * 4 + 1] = Math.round(Math.min(Math.max(r, 0.02), 1) * 255);
      out[i * 4 + 2] = 0;
      out[i * 4 + 3] = 255;
    }
  }
  return dataTexture(out, w, hgt, wrap);
}

let cache: Record<string, HifiMaps> | null = null;

/** Normal and roughness maps for each surface kind, baked once. */
export function getHifiMaps(textures: BakedTextures): Record<string, HifiMaps> {
  if (cache) return cache;
  const maps: Record<string, HifiMaps> = {};

  // The village atlas: relief from the painted tiles, roughness by band (glazed kawara glossy).
  {
    const { h, w, hgt } = luminanceHeight(textures.kawara);
    maps.atlas = {
      normal: normalMapFromHeight(h, w, hgt, (row) => BAND_RELIEF[bandOfRow(row)], false),
      roughness: roughnessMap(h, w, hgt, (row, _x, lum) => BAND_ROUGHNESS[bandOfRow(row)] + (0.5 - lum) * 0.25, false),
    };
  }
  // Painted tiles.
  for (const [name, tex, relief, base] of [
    ['grass', textures.grass, 2.2, 0.9],
    ['wood', textures.woodGrain, 2.6, 0.7],
    ['moquette', textures.moquette, 3.0, 0.95],
  ] as const) {
    const { h, w, hgt } = luminanceHeight(tex);
    maps[name] = {
      normal: normalMapFromHeight(h, w, hgt, () => relief, true),
      roughness: roughnessMap(h, w, hgt, (_r, _x, lum) => base + (0.5 - lum) * 0.2, true),
    };
  }
  // Pure noise surfaces: concrete, painted plaster panels, brushed metal.
  const noiseSurface = (
    _seed: number,
    size: number,
    relief: number,
    height: (u: number, v: number) => number,
    rough: (u: number, v: number, n: number) => number,
  ): HifiMaps => {
    const h = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size);
    return {
      normal: normalMapFromHeight(h, size, size, () => relief, true),
      roughness: roughnessMap(h, size, size, (y, x, n) => rough(x / size, y / size, n), true),
    };
  };
  maps.concrete = noiseSurface(
    11,
    256,
    3.0,
    (u, v) => fbm(u, v, 8, 5, 11) * 0.7 + (hash(Math.floor(u * 256), Math.floor(v * 256), 3) > 0.985 ? -0.4 : 0),
    (u, v) => 0.78 + fbm(u, v, 4, 3, 5) * 0.2,
  );
  maps.plaster = noiseSurface(
    21,
    256,
    0.6,
    (u, v) => fbm(u, v, 16, 4, 21),
    (u, v) => 0.55 + fbm(u, v, 4, 3, 9) * 0.25,
  );
  maps.brushed = noiseSurface(
    31,
    256,
    0.5,
    // Streaks along u.
    (u, v) => fbm(0, v, 64, 3, 31) * 0.8 + fbm(u, v, 16, 2, 7) * 0.2,
    (u, v) => 0.22 + fbm(u, v, 8, 3, 13) * 0.12,
  );
  cache = maps;
  return maps;
}
