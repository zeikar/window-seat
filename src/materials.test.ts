import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ATLAS_MAP_TILES,
  MAP_TILES,
  ORM_OCCLUSION_SCALE,
  ORM_VARIATION,
  paletteColor,
  PROJECTED_MAP_TILES,
  SURFACE_KEYS,
  SURFACE_MAPS,
  SURFACES,
  surfaceAlbedo,
  surfaceDefineCombinations,
  surfaceDefines,
  surfaceNormalStrength,
  surfaceOrmRange,
  type SurfaceParams,
} from './materials';
import { ALBEDO, CARRIAGE, GOLDEN_HOUR, NEUTRAL_ALBEDO } from './palette';
import { stripComments } from './testing/source';

// The material table (PLAN §6, "Material parameters live only in src/materials.ts"), and its
// guard: material numbers live here alone, as colours live in palette.ts alone.

const SRC = dirname(fileURLToPath(import.meta.url));

/**
 * A roughness or metalness given a number: a property, an assignment or a uniform's value,
 * however the name is reached (`.uRoughness`, `['uRoughness']`, either with a non-null `!`).
 */
const NUMERIC_PARAMETER =
  /\b(?:u?(?:roughness|metalness)(?:Factor)?)\b(?:['"`]\]?)?!?\s*(?:[:=]|\.value\s*=)\s*(?:\{\s*value\s*:\s*)?[-+]?(?:\d|\.\d)/i;

/** The lines of a source that give a roughness or metalness a number. */
function numericParameters(source: string): string[] {
  return stripComments(source)
    .split('\n')
    .flatMap((line, i) => (NUMERIC_PARAMETER.test(line) ? [`${i + 1}: ${line.trim()}`] : []));
}

function guardedFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return guardedFiles(path);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) return [];
    return path === join(SRC, 'materials.ts') ? [] : [path];
  });
}

describe('the surface table', () => {
  it('names every row’s albedo by a key that resolves to a colour in palette.ts', () => {
    expect(SURFACE_KEYS.length).toBeGreaterThanOrEqual(13);
    for (const key of SURFACE_KEYS) {
      const albedo = SURFACES[key].albedo;
      expect(albedo, key).toMatch(/^(?:NEUTRAL_ALBEDO|[A-Z_]+\.[A-Za-z]+(?:\.\d+)?)$/);
      const color = paletteColor(albedo);
      expect(color, `${key}: ${albedo}`).toBeTypeOf('number');
      expect(surfaceAlbedo(key)).toBe(color);
    }
  });

  it('resolves palette keys exactly, and nothing else', () => {
    expect(paletteColor('NEUTRAL_ALBEDO')).toBe(NEUTRAL_ALBEDO);
    expect(paletteColor('ALBEDO.concrete.1')).toBe(ALBEDO.concrete[1]);
    expect(paletteColor('CARRIAGE.stainless')).toBe(CARRIAGE.stainless);
    for (const bad of ['ALBEDO.concrete', 'ALBEDO.concrete.9', 'ALBEDO.nothing.0', 'CARRIAGE.wall.0', 'GOLDEN_HOUR.sun', 'NOPE.x', 'ALBEDO', '']) {
      expect(paletteColor(bad), bad).toBeUndefined();
    }
  });

  it('holds the surfaces the look needs, each with physically sensible values', () => {
    for (const key of ['concrete', 'wood', 'kawara', 'plaster', 'asphalt', 'stainless', 'paintedMetal', 'moquette', 'plastic', 'glass', 'grass', 'foliage', 'water']) {
      expect(SURFACE_KEYS, key).toContain(key);
    }
    for (const key of SURFACE_KEYS) {
      const row: SurfaceParams = SURFACES[key];
      expect(row.roughness, key).toBeGreaterThanOrEqual(0);
      expect(row.roughness, key).toBeLessThanOrEqual(1);
      expect(row.metalness, key).toBeGreaterThanOrEqual(0);
      expect(row.metalness, key).toBeLessThanOrEqual(1);
      // Dielectrics reflect 2–8% head on; under 2% reads as micro-shadowing (vegetation, cloth).
      expect(row.f0, key).toBeGreaterThanOrEqual(0.005);
      expect(row.f0, key).toBeLessThanOrEqual(0.08);
      expect(row.normalStrength, key).toBeGreaterThanOrEqual(0);
      expect(row.normalStrength, key).toBeLessThanOrEqual(1);
      expect(row.rim, key).toBeGreaterThanOrEqual(0);
      expect(row.rim, key).toBeLessThanOrEqual(1);
      // Soft, but never so soft that a band melts into the next (the mid band is 0.35 wide).
      expect(row.rampSoftness, key).toBeGreaterThanOrEqual(0);
      expect(row.rampSoftness, key).toBeLessThanOrEqual(0.06);
    }
  });

  it('dims the grazing sheen of grass, foliage and cloth only', () => {
    const shadowed = SURFACE_KEYS.filter((key) => SURFACES[key].f0 < 0.02);
    expect(shadowed.sort()).toEqual(['foliage', 'grass', 'moquette']);
  });

  it('paints vertex-tinted metal as painted metal, on a neutral albedo', () => {
    expect(SURFACES.vertexPaintedMetal.albedo).toBe('NEUTRAL_ALBEDO');
    expect({ ...SURFACES.vertexPaintedMetal, albedo: SURFACES.paintedMetal.albedo }).toEqual(SURFACES.paintedMetal);
  });

  it('gives terrain, foliage, water and glass no outlines (PLAN §6)', () => {
    for (const key of ['grass', 'foliage', 'water', 'glass', 'asphalt', 'roadPaint'] as const) {
      expect(SURFACES[key].outline, key).toBe(false);
    }
    for (const key of ['concrete', 'wood', 'kawara', 'paintedMetal', 'stainless'] as const) {
      expect(SURFACES[key].outline, key).toBe(true);
    }
  });

  it('adds a shader variant only for a stepped highlight and for baked maps (projected or not, one variant), counted in its define combinations', () => {
    for (const key of SURFACE_KEYS) {
      const tile = SURFACE_MAPS[key];
      const expected = [...(SURFACES[key].steppedHighlight ? ['SURFACE_STEPPED_HIGHLIGHT'] : []), ...(tile ? ['SURFACE_NORMAL_MAP'] : [])];
      expect(Object.keys(surfaceDefines(key)), key).toEqual(expected);
    }
    // A projected tile's projection is its material's uniform, not a variant.
    expect(PROJECTED_MAP_TILES.length).toBeGreaterThan(0);
    // The default (no row defines), the stepped highlight and the maps; a preset that draws
    // every row flat, the first two only.
    expect(surfaceDefineCombinations()).toBe(3);
    expect(surfaceDefineCombinations(false)).toBe(2);
    for (const key of SURFACE_KEYS) expect(Object.keys(surfaceDefines(key, false)), key).not.toContain('SURFACE_NORMAL_MAP');
  });
});

describe('baked normal and ORM maps (#51)', () => {
  it('map the surfaces with painted or noise relief to a tile, and the rest flat', () => {
    for (const [key, tile] of Object.entries(SURFACE_MAPS)) {
      expect(SURFACE_KEYS, key).toContain(key);
      expect(MAP_TILES, key).toContain(tile);
    }
    // Every tile is some surface's; the roofs, the seats and the concrete among them.
    expect(new Set(Object.values(SURFACE_MAPS))).toEqual(new Set(MAP_TILES));
    for (const key of ['kawara', 'moquette', 'wood', 'concrete', 'grass'] as const) expect(SURFACE_MAPS[key], key).toBeDefined();
    // A surface with no relief to show has no maps.
    for (const key of SURFACE_KEYS) if (SURFACES[key].normalStrength === 0) expect(SURFACE_MAPS[key], key).toBeUndefined();
    expect(ATLAS_MAP_TILES).toEqual(['kawara', 'station']);
  });

  it('keep the ORM channels inside 0–1, about the row: roughness either side of it, metalness its own', () => {
    expect(ORM_VARIATION.occlusion).toBeGreaterThan(0);
    expect(ORM_VARIATION.occlusion).toBeLessThan(1);
    expect(ORM_VARIATION.sun).toBeGreaterThanOrEqual(0);
    expect(ORM_VARIATION.sun).toBeLessThanOrEqual(1);
    for (const key of SURFACE_KEYS) {
      const row = SURFACES[key];
      const range = surfaceOrmRange(key);
      // A mean of 1, crevices down to `occlusion` of the ridges: between that and its inverse,
      // which the stored byte (over ORM_OCCLUSION_SCALE) holds.
      expect(range.occlusion, key).toEqual([ORM_VARIATION.occlusion, 1 / ORM_VARIATION.occlusion]);
      expect(range.occlusion[1] / ORM_OCCLUSION_SCALE, key).toBeLessThanOrEqual(1);
      expect(range.roughness[0], key).toBeGreaterThanOrEqual(0);
      expect(range.roughness[1], key).toBeLessThanOrEqual(1);
      expect(range.roughness[0], key).toBeLessThanOrEqual(row.roughness);
      expect(range.roughness[1], key).toBeGreaterThanOrEqual(row.roughness);
      expect(range.roughness[1] - range.roughness[0], key).toBeLessThanOrEqual(2 * ORM_VARIATION.roughness + 1e-12);
      expect(range.metalness, key).toEqual([row.metalness, row.metalness]);
    }
  });

  it('bend an atlas at full strength (its bands carry their own), any other map at its row’s', () => {
    for (const key of SURFACE_KEYS) {
      const tile = SURFACE_MAPS[key];
      expect(surfaceNormalStrength(key), key).toBe(tile && ATLAS_MAP_TILES.includes(tile) ? 1 : SURFACES[key].normalStrength);
    }
  });
});

describe('the ground under the golden-hour sun', () => {
  // PLAN §6, "The sun": flat ground at N·L = sin(12°), about 0.21, sits in the mid band about
  // 0.06 above its edge, so a normal map could tip its pixels back and forth across it. The
  // ground's band edges (its softness either side) and its normals' tilt (at most
  // atan(normalStrength)) together keep every pixel clear of both edges: the paddies and fields
  // shade as one flat mid band, with no band noise.
  const edges = GOLDEN_HOUR.ramp.slice(1).map((stop) => stop.from);
  const elevation = (GOLDEN_HOUR.sunElevationDeg * Math.PI) / 180;

  for (const key of ['grass', 'asphalt', 'roadPaint', 'sand'] as const) {
    it(`keeps ${key}'s softness and normal tilt inside the mid band`, () => {
      const row = SURFACES[key];
      const tilt = Math.atan(row.normalStrength);
      // Tilted towards or away from the sun, in its vertical plane, N·L moves the most.
      const low = Math.sin(elevation - tilt) - row.rampSoftness;
      const high = Math.sin(elevation + tilt) + row.rampSoftness;
      expect(low, key).toBeGreaterThan(edges[0]! + 0.01);
      expect(high, key).toBeLessThan(edges[1]!);
      // Low enough to stay so: a tilt of at most 2°, and band edges narrower than the gap.
      expect(tilt).toBeLessThan((2 * Math.PI) / 180);
      expect(row.rampSoftness).toBeLessThan(Math.sin(elevation) - edges[0]! - tilt);
    });
  }

  it('lights flat ground in the mid band, at about 0.2', () => {
    expect(Math.sin(elevation)).toBeCloseTo(0.208, 3);
  });
});

describe('the material guard', () => {
  it('finds a roughness or metalness given a number, however it is given', () => {
    const hits = [
      'const m = new MeshStandardMaterial({ roughness: 0.5 });',
      'material.metalness = 1;',
      'uRoughness: { value: 0.8 },',
      'uniforms.uMetalness.value = .5;',
      'roughnessFactor = 0.3;',
      'createSurfaceMaterial(look, "concrete", { roughness: 0.2 } as never);',
      'm.uniforms.uMetalness!.value = 1;',
      "m.uniforms['uRoughness'].value = 0.5;",
      'm.uniforms["uMetalness"]!.value = .25;',
      "uniforms: { 'uRoughness': { value: 0.4 } },",
    ];
    for (const line of hits) expect(numericParameters(line), line).toHaveLength(1);
    const misses = [
      'uRoughness: { value: row.roughness },',
      'const roughness = options.roughness ?? row.roughness;',
      "createSurfaceMaterial(look, 'concrete', { color: ALBEDO.concrete[0] });",
      '// roughness: 0.5 in a comment',
      'float a = max(uRoughness * uRoughness, 0.002);',
      "m.uniforms['uRoughness'].value = row.roughness;",
      'if (m.uniforms.uMetalness!.value === 0) return;',
    ];
    for (const line of misses) expect(numericParameters(line), line).toEqual([]);
  });

  it('finds no numeric roughness or metalness in src/ outside materials.ts', () => {
    const files = guardedFiles(SRC);
    expect(files).toContain(join(SRC, 'render', 'surface.ts'));
    const problems = files.flatMap((file) =>
      numericParameters(readFileSync(file, 'utf8')).map((hit) => `${relative(SRC, file)}:${hit}`),
    );
    expect(problems).toEqual([]);
  });

  it('gives material factories a surface key, never a number', () => {
    const render = guardedFiles(join(SRC, 'render')).concat(join(SRC, 'debug.ts'));
    let calls = 0;
    for (const file of render) {
      const code = stripComments(readFileSync(file, 'utf8'));
      for (const match of code.matchAll(/createSurfaceMaterial\(\s*[\w.]+\s*,\s*([^,)\s]+)/g)) {
        if (file.endsWith('surface.ts')) continue;
        calls++;
        const key = match[1]!.replace(/^['"]|['"]$/g, '');
        expect(SURFACE_KEYS, `${relative(SRC, file)}: ${match[0]}`).toContain(key);
      }
    }
    // Carriage, chunks, crossings, forests, villages, stations, tunnels, bridges, the coast, debug.
    expect(calls).toBeGreaterThanOrEqual(30);
  });
});
