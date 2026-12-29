import type { ShaderMaterial, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, WAVE_FINE, WAVES } from '../../config';
import { CLOUD_IN_WATER, SURFACES, WATERS, type WaterKey } from '../../materials';
import { GOLDEN_HOUR } from '../../palette';
import { getBakedTextures } from '../bake';
import { FAR_CHUNK_LENGTH } from '../ChunkBuilder';
import { skyLightUniforms } from '../light/ibl';
import { createLook, setSurfaceQuality } from '../surface';
import { createWatersideMaterial } from '../watersideMaterial';
import { createGroundMaterial } from '../worldMaterials';
import { CLOUD_MIRROR_GLSL, CLOUD_WASH_DEFINE } from './cloudMirror';
import { advanceWaves, WATER_ENV_DEFINE, WATER_GLSL, waterParams } from './waterShading';

// The shared water (#62): one chunk in the ground and the waterside, its waves joining across
// chunks, its reflection following the preset, and its time the ride's alone.

const KEYS = Object.keys(WATERS) as WaterKey[];
const textures = getBakedTextures();

describe('water shading', () => {
  it('is one chunk in the ground and the waterside, over one wave texture and the look’s PMREM', () => {
    const look = createLook(GOLDEN_HOUR);
    const materials = [
      createGroundMaterial(look, textures.waves, textures.grass),
      createWatersideMaterial(look, textures, { water: 'river', surf: false }),
      createWatersideMaterial(look, textures, { water: 'sea', surf: true }),
    ];
    for (const m of materials) {
      expect(m.fragmentShader).toContain(WATER_GLSL);
      expect(m.uniforms.uWaves!.value).toBe(textures.waves);
      expect(m.uniforms.uEnvMap).toBe(skyLightUniforms(look).uEnvMap);
    }
    // The river and the sea are one program: only their uniforms tell them apart.
    expect(materials[2]!.fragmentShader).toBe(materials[1]!.fragmentShader);
    expect(materials[2]!.defines).toEqual(materials[1]!.defines);
    expect(materials[1]!.uniforms.uWaveDrift).not.toBe(materials[2]!.uniforms.uWaveDrift);
  });

  it('washes the clouds into the paddies alone, over the very chunk the rivers and the sea have (#297)', () => {
    const look = createLook(GOLDEN_HOUR);
    expect(createGroundMaterial(look, textures.waves, textures.grass).defines).toHaveProperty(CLOUD_WASH_DEFINE);
    for (const water of ['river', 'sea'] as const) expect(createWatersideMaterial(look, textures, { water, surf: water === 'sea' }).defines).not.toHaveProperty(CLOUD_WASH_DEFINE);
    // Its readings weigh one together, and each reaches lower in the cloud: what is drawn out is drawn out towards the eye.
    const weights = [0, 1, 2, 3].map((i) => 0.4 - 0.1 * i);
    expect(CLOUD_MIRROR_GLSL).toContain('0.4 - 0.1 * float(i)');
    expect(weights.reduce((a, b) => a + b)).toBeCloseTo(1);
    expect(CLOUD_IN_WATER.paddy.drawn).toBeGreaterThan(0);
  });

  it('reflects the PMREM from Medium up, where there is one, and the sky view’s table on Low', () => {
    const look = createLook(GOLDEN_HOUR);
    const ground = createGroundMaterial(look, textures.waves, textures.grass);
    const reflects = (m: ShaderMaterial): boolean => WATER_ENV_DEFINE in m.defines;
    expect(reflects(ground)).toBe(false);
    for (const preset of ['medium', 'high', 'low', 'ultra'] as const) {
      const { version } = ground;
      setSurfaceQuality(look, preset, true);
      expect(reflects(ground), preset).toBe(preset !== 'low');
      if (preset !== 'high') expect(ground.version, preset).toBeGreaterThan(version);
    }
    // One made later follows the preset in force, and without a PMREM none reflects it.
    const sea = createWatersideMaterial(look, textures, { water: 'sea', surf: true });
    expect(reflects(sea)).toBe(true);
    setSurfaceQuality(look, 'high', false);
    expect([ground, sea].map(reflects)).toEqual([false, false]);
  });

  it('lays whole wave tiles in a chunk of either band, so the waves join across chunk edges', () => {
    expect(Number.isInteger(WAVE_FINE.along)).toBe(true);
    for (const key of KEYS) {
      expect(CHUNK_LENGTH % WAVES[key].tileM, key).toBe(0);
      expect(FAR_CHUNK_LENGTH % WAVES[key].tileM, key).toBe(0);
    }
  });

  it('grows rougher with distance on every water, a paddy the stillest and the sea the least, over water’s reflectance', () => {
    expect(SURFACES.water.f0).toBe(0.02);
    for (const key of KEYS) {
      const { roughness, lean } = WATERS[key];
      expect(roughness[1], key).toBeGreaterThan(roughness[0]);
      expect(lean[1], key).toBeGreaterThan(lean[0]);
      expect(waterParams(key).finish.toArray()).toEqual([...roughness, ...lean]);
    }
    expect(WATERS.paddy.slope[0]).toBeLessThan(WATERS.river.slope[0]);
    expect(WATERS.river.slope[0]).toBeLessThan(WATERS.sea.slope[0]);
  });

  it('moves by the time it is given alone, wrapped, writing into the same uniform', () => {
    const look = createLook(GOLDEN_HOUR);
    const ground = createGroundMaterial(look, textures.waves, textures.grass);
    const drift = ground.uniforms.uWaveDrift!.value as Vector4;
    const at = (time: number): number[] => {
      advanceWaves(ground, 'paddy', time);
      expect(ground.uniforms.uWaveDrift!.value).toBe(drift);
      return drift.toArray();
    };
    const first = at(0.5);
    expect(at(0.5)).toEqual(first);
    expect(at(1)).not.toEqual(first);
    // Hours in, still inside one tile.
    for (const v of at(36_000.3)) expect(v >= 0 && v < 1).toBe(true);
  });
});
