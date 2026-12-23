import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Color, Mesh, Object3D, PerspectiveCamera, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR, SUMMER_DAY, type Palette } from '../palette';
import { stripComments } from '../testing/source';
import { Atmosphere } from './atmosphere/luts';
import { getBakedTextures } from './bake';
import { Carriage } from './Carriage';
import { Sky } from './Sky';
import { applyPalette, createLook } from './toon';
import { World } from './World';
import { setGrassQuality } from './vegetation/grass';
import { HOUR_FIELDS, hourParam, mixColour, mixHours } from './hours';

const SRC = fileURLToPath(new URL('..', import.meta.url));

describe('the hour between two', () => {
  it('is the one at 0 and the other at 1, the whole entry', () => {
    expect(mixHours(GOLDEN_HOUR, SUMMER_DAY, 0)).toEqual(GOLDEN_HOUR);
    expect(mixHours(GOLDEN_HOUR, SUMMER_DAY, 1)).toEqual(SUMMER_DAY);
  });

  it('mixes a colour channel by channel, a number straight, a list one by one', () => {
    const half = mixHours(GOLDEN_HOUR, SUMMER_DAY, 0.5);
    expect(half.cloudSun).toBe(0.5);
    expect(half.sunElevationDeg).toBe((GOLDEN_HOUR.sunElevationDeg + SUMMER_DAY.sunElevationDeg) / 2);
    expect(half.ridge).toEqual(GOLDEN_HOUR.ridge.map((c, i) => mixColour(c, SUMMER_DAY.ridge[i]!, 0.5)));
    expect(half.ramp[1].level).toBeCloseTo((GOLDEN_HOUR.ramp[1].level + SUMMER_DAY.ramp[1].level) / 2, 12);
    const channel = (c: number, shift: number): number => (c >> shift) & 255;
    for (const shift of [0, 8, 16]) {
      expect(channel(half.cloudTop, shift)).toBe(Math.round((channel(GOLDEN_HOUR.cloudTop, shift) + channel(SUMMER_DAY.cloudTop, shift)) / 2));
    }
  });

  it('knows each field for what it is: a colour is a whole number of 24 bits, and what is mixed as a number is none', () => {
    for (const hour of [GOLDEN_HOUR, SUMMER_DAY]) {
      expect(Object.keys(hour).sort()).toEqual(Object.keys(HOUR_FIELDS).sort());
      for (const [key, kind] of Object.entries(HOUR_FIELDS)) {
        if (kind === 'ramp') continue;
        const value = hour[key as keyof Palette] as number | readonly number[];
        for (const v of typeof value === 'number' ? [value] : value) {
          // The faintest colour in use is far over the largest number (degrees).
          if (kind === 'colour') expect(Number.isInteger(v) && v > 0xffff && v <= 0xffffff, `${key} ${v}`).toBe(true);
          else expect(Math.abs(v), key).toBeLessThanOrEqual(360);
        }
      }
    }
  });

  it('is asked for by `?time=`, by name, and only a test build by a share', () => {
    expect(hourParam('?time=day')).toBe(1);
    expect(hourParam('?time=golden')).toBe(0);
    expect(hourParam('?time=0.5', true)).toBe(0.5);
    for (const search of ['', '?time=', '?time=2', '?time=-1', '?time=noon', '?time=toString']) expect(hourParam(search, true), search).toBe(0);
    expect(hourParam('?time=0.5')).toBe(0);
  });
});

describe('an hour put in force', () => {
  /** Everything a ride draws, set out at `hour`; {@link put} puts another in force on it. */
  const ride = (hour: Palette) => {
    const look = createLook(hour);
    const atmosphere = new Atmosphere(look);
    setGrassQuality(look, 'high');
    const textures = getBakedTextures();
    const sky = new Sky(look, textures, { seed: 7 });
    const carriage = new Carriage(look, textures, new PerspectiveCamera());
    const world = new World(look, textures, { seed: 7 });
    const put = (next: Palette): void => {
      applyPalette(look, next);
      atmosphere.setPalette(next);
      carriage.cabin.update(1);
    };
    /** Every number its materials draw with, by what draws it. */
    const drawn = (): Map<string, number[]> => {
      const out = new Map<string, number[]>();
      const numbers = (value: unknown): number[] => {
        if (typeof value === 'number') return [value];
        if (value instanceof Color || value instanceof Vector2 || value instanceof Vector3 || value instanceof Vector4) return value.toArray();
        return Array.isArray(value) ? value.flatMap(numbers) : [];
      };
      const object = new Object3D().add(sky.object, carriage.object, world.object);
      object.traverse((mesh) => {
        if (!(mesh instanceof Mesh)) return;
        for (const material of [mesh.material].flat() as ShaderMaterial[]) {
          for (const [name, uniform] of Object.entries(material.uniforms ?? {})) out.set(`${mesh.name} ${material.name} ${name}`, numbers(uniform.value));
        }
      });
      return out;
    };
    return { put, drawn, dispose: () => world.dispose() };
  };

  it('draws as the one a ride sets out with: no material keeps a colour or a light of the hour it was made in', () => {
    const golden = ride(GOLDEN_HOUR);
    const summer = ride(SUMMER_DAY);
    const before = golden.drawn();
    golden.put(SUMMER_DAY);
    const after = golden.drawn();
    const expected = summer.drawn();
    expect([...after.keys()]).toEqual([...expected.keys()]);
    expect(after.size).toBeGreaterThan(500);
    let changed = 0;
    for (const [name, value] of after) {
      expect(value, name).toEqual(expected.get(name));
      if (value.some((v, i) => v !== before.get(name)![i])) changed++;
    }
    expect(changed).toBeGreaterThan(100);
    // And back.
    golden.put(GOLDEN_HOUR);
    for (const [name, value] of golden.drawn()) expect(value, name).toEqual(before.get(name));
    golden.dispose();
    summer.dispose();
  });

  it('has no field that changes nothing: each is read where the picture is made', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !/(?:^palette|hours)\.ts$/.test(f));
    const source = files.map((f) => stripComments(readFileSync(join(SRC, f), 'utf8'))).join('\n');
    const unread = Object.keys(HOUR_FIELDS).filter((key) => !new RegExp(`\\b${key}\\b`).test(source));
    expect(unread).toEqual([]);
  });
});
