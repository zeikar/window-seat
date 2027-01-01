import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Color, Mesh, Object3D, PerspectiveCamera, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SEASON_COLOURS, SUMMER_DAY, type Palette } from '../palette';
import { DAY_STEP, WEATHER_STEP } from '../config';
import { stripComments } from '../testing/source';
import { Atmosphere } from './atmosphere/luts';
import { getBakedTextures } from './bake';
import { Carriage } from './Carriage';
import { Sky } from './Sky';
import { applyPalette, createLook } from './toon';
import { World } from './World';
import { setGrassQuality } from './vegetation/grass';
import { CLEAR_SKY, clearOf, closeOverInto, copyHour, createHour, createSkies, HOUR_FIELDS, hourShare, mixColour, mixHours, mixHoursInto, mixSkiesInto, rainyOf, seasonHours, type DayHours } from './hours';

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** An sRGB colour in Oklab (Ottosson 2020), which is even to the eye: its lightness and its two colour axes. */
function oklab(color: number): [lightness: number, a: number, b: number] {
  const { r, g, b } = new Color(color);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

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

  it('is written over another entry as it would be made, sharing no list with its ends', () => {
    const out = createHour(SUMMER_DAY);
    for (const t of [0.3, 1, 0]) expect(mixHoursInto(GOLDEN_HOUR, SUMMER_DAY, t, out)).toEqual(mixHours(GOLDEN_HOUR, SUMMER_DAY, t));
    expect(copyHour(SUMMER_DAY, out)).toEqual(SUMMER_DAY);
    expect(out.skyAway).not.toBe(SUMMER_DAY.skyAway);
    expect(out.ramp[1]).not.toBe(SUMMER_DAY.ramp[1]);
  });

  it('puts the sun out before the moon comes, and the other way round: while the light changes its place it lights nothing', () => {
    const shade = (hour: Palette): boolean =>
      hour.sun === hour.shadowTint && hour.sunGlow === 0 && hour.skyGlow === 0 && hour.discOut === 0 && hour.rimIntensity === 0 && hour.specularIntensity === 0 &&
      hour.skyAway.every((c, i) => c === hour.skySunward[i]) && hour.hazeAway === hour.hazeSunward && hour.waterAway === hour.waterSunward;
    let before = mixHours(DUSK, NIGHT, 0);
    let moved = 0;
    for (let i = 1; i <= 200; i++) {
      const hour = mixHours(DUSK, NIGHT, i / 200);
      if (hour.sunAzimuthDeg !== before.sunAzimuthDeg || hour.sunElevationDeg !== before.sunElevationDeg) {
        expect(shade(hour) && shade(before), `at ${i / 200}`).toBe(true);
        moved++;
      }
      // Backwards, at dawn, it is the same way.
      const back = mixHours(NIGHT, DUSK, 1 - i / 200);
      for (const key of ['sunAzimuthDeg', 'sunElevationDeg', 'discOut', 'moon'] as const) expect(back[key], key).toBeCloseTo(hour[key], 9);
      expect(back.skySunward).toEqual(hour.skySunward);
      before = hour;
    }
    expect(moved).toBeGreaterThan(5);
    expect(mixHours(DUSK, NIGHT, 0)).toEqual(DUSK);
    expect(mixHours(DUSK, NIGHT, 1)).toEqual(NIGHT);
    // The sun of one hour goes to its place in another in the open, as ever.
    expect(mixHours(GOLDEN_HOUR, DUSK, 0.5).discOut).toBe(1);
  });

  /** The colours of the air, and what mirrors it: gold in the one hour and blue in the other, they pass through a pale haze. */
  const AIR = /^(?:sky|haze|water|ridge)Sunward|^skyAway|^cloud|^cabin(?:Sky|Pile)$/;

  it('fades no colour on the way but the air’s, and tints none: a thing keeps its chroma, and nothing turns green or purple', () => {
    for (const [key, kind] of Object.entries(HOUR_FIELDS)) {
      if (kind !== 'colour') continue;
      const list = (hour: Palette): number[] => [hour[key as keyof Palette] as number | number[]].flat();
      list(GOLDEN_HOUR).forEach((from, i) => {
        const to = list(SUMMER_DAY)[i]!;
        const [l0, a0, b0] = oklab(from);
        const [l1, a1, b1] = oklab(to);
        const greyer = Math.min(Math.hypot(a0, b0), Math.hypot(a1, b1));
        const long = Math.hypot(a1 - a0, b1 - b0);
        for (let t = 0; t <= 1; t += 1 / 64) {
          const [l, a, b] = oklab(mixColour(from, to, t));
          const name = `${key} ${i} at ${t}`;
          // An eye tells two colours side by side apart at about 0.02.
          if (!AIR.test(key)) expect(Math.hypot(a, b), name).toBeGreaterThan(greyer - 0.01);
          // Off the straight line between the ends lies a hue of neither.
          if (long > 0) expect(Math.abs((a - a0) * (b1 - b0) - (b - b0) * (a1 - a0)) / long, name).toBeLessThan(0.03);
          // And none turns dirty: it is as light as its ends.
          expect(l, name).toBeGreaterThan(Math.min(l0, l1) - 0.01);
        }
      });
    }
  });

  it('turns no thing dirty on the way into the rain: it is as light as its ends, and of no hue but theirs', () => {
    for (const [clear, rainy] of [[SUMMER_DAY, RAINY_DAY], [GOLDEN_HOUR, RAINY_GOLDEN], [DUSK, RAINY_DUSK], [NIGHT, RAINY_NIGHT]] as const)
      for (const [key, kind] of Object.entries(HOUR_FIELDS)) {
        if (kind !== 'colour') continue;
        const list = (hour: Palette): number[] => [hour[key as keyof Palette] as number | number[]].flat();
        list(clear).forEach((from, i) => {
          const to = list(rainy)[i]!;
          const [l0, a0, b0] = oklab(from);
          const [l1, a1, b1] = oklab(to);
          const long = Math.hypot(a1 - a0, b1 - b0);
          for (let t = 0; t <= 1; t += 1 / 16) {
            const [l, a, b] = oklab(mixColour(from, to, t));
            if (long > 0) expect(Math.abs((a - a0) * (b1 - b0) - (b - b0) * (a1 - a0)) / long, `${key} ${i} at ${t}`).toBeLessThan(0.03);
            expect(l, `${key} ${i} at ${t}`).toBeGreaterThan(Math.min(l0, l1) - 0.01);
          }
        });
      }
  });

  it('comes as two, under a clear sky and a closed one, each mixed by itself; one alone is the same under both', () => {
    const day = { clear: SUMMER_DAY, rainy: RAINY_DAY };
    const golden = { clear: GOLDEN_HOUR, rainy: RAINY_GOLDEN };
    const out = createSkies(day);
    expect(out).toEqual(day);
    expect(out.rainy.skyAway).not.toBe(RAINY_DAY.skyAway);
    expect(mixSkiesInto(day, golden, 0.3, out)).toEqual({ clear: mixHours(SUMMER_DAY, GOLDEN_HOUR, 0.3), rainy: mixHours(RAINY_DAY, RAINY_GOLDEN, 0.3) });
    expect([clearOf(day), rainyOf(day), clearOf(DUSK), rainyOf(DUSK)]).toEqual([SUMMER_DAY, RAINY_DAY, DUSK, DUSK]);
  });

  const SKIES = { day: [SUMMER_DAY, RAINY_DAY], golden: [GOLDEN_HOUR, RAINY_GOLDEN], dusk: [DUSK, RAINY_DUSK], night: [NIGHT, RAINY_NIGHT] } as const;

  it('closes over evenly but for the lamps, which wait until about half the sky is gone, and come on whole with the rest (#347)', () => {
    for (const [name, [clear, rainy]] of Object.entries(SKIES)) {
      const at = (cover: number): Palette => closeOverInto({ clear, rainy }, cover, createHour(NIGHT));
      for (const cover of [0, 0.07, 0.3, 0.4, 0.55, 0.8, 1]) {
        const { lampsOn, lampPool, ...rest } = at(cover);
        expect({ ...rest, lampsOn: 0, lampPool: 0 }, `${name} at ${cover}`).toEqual({ ...mixHours(clear, rainy, cover), lampsOn: 0, lampPool: 0 });
        if (cover <= 0.4) expect([lampsOn, lampPool], `${name} at ${cover}`).toEqual([clear.lampsOn, clear.lampPool]);
      }
      expect(at(0)).toEqual(clear);
      expect(at(1)).toEqual(rainy);
    }
  });

  it('keeps the clouds of the clear sky its own as it closes over: no heap of the closed one’s comes up in a season without them (#363)', () => {
    const clear = { ...SUMMER_DAY, cloudHeaps: 0, cloudWisps: 0.5, cloudStreaks: 0.9, cloudLift: -1, cloudSoft: 0.3, cloudSlant: 0.2 };
    for (const cover of [0, 0.2, 0.5, 0.9, 1]) {
      const at = closeOverInto({ clear, rainy: RAINY_DAY }, cover, createHour(NIGHT));
      for (const key of CLEAR_SKY) expect(at[key], `${key} at ${cover}`).toBe(clear[key]);
    }
  });

  it('lets no lamp jump as the sky closes over, nor as the hour passes under any sky (#347)', () => {
    // A lamp that casts light comes on over 0.02 of lampsOn (render/lampGlow.ts): a step is a small part of that.
    const mostAStep = 0.02 / 15;
    const samples = 200;
    const worst = (step: number, at: (t: number) => Palette): number => {
      let most = 0;
      let { lampsOn, lampPool } = at(0);
      for (let i = 1; i <= samples; i++) {
        const now = at(i / samples);
        most = Math.max(most, Math.abs(now.lampsOn - lampsOn), Math.abs(now.lampPool - lampPool));
        ({ lampsOn, lampPool } = now);
      }
      return most * samples * step;
    };
    const out = createHour(NIGHT);
    const hours = Object.values(SKIES).map(([clear, rainy]) => ({ clear, rainy }));
    for (const [i, from] of hours.entries()) {
      expect(worst(WEATHER_STEP, (cover) => closeOverInto(from, cover, out))).toBeLessThan(mostAStep);
      const skies = createSkies(from);
      const to = hours[(i + 1) % hours.length]!;
      for (const cover of [0, 0.6, 1]) expect(worst(DAY_STEP.share, (share) => closeOverInto(mixSkiesInto(from, to, share, skies), cover, out))).toBeLessThan(mostAStep);
    }
  });

  it('knows each field for what it is: a colour is a whole number of 24 bits, and what is mixed as a number is none', () => {
    for (const hour of [GOLDEN_HOUR, SUMMER_DAY, DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) {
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

  it('takes a share between the hours from the URL, `?time=` before `?sky=`, and nothing else', () => {
    expect(hourShare('?time=0.5')).toBe(0.5);
    expect(hourShare('?time=0')).toBe(0);
    expect(hourShare('?sky=1')).toBe(1);
    expect(hourShare('?sky=1&time=0.25')).toBe(0.25);
    for (const search of ['', '?time=', '?time=2', '?time=-1', '?time=noon', '?sky=1&time=golden', '?time=auto']) expect(hourShare(search), search).toBeNull();
  });
});

describe('the hours in a season', () => {
  const HOURS: DayHours = {
    day: { clear: SUMMER_DAY, rainy: RAINY_DAY },
    golden: { clear: GOLDEN_HOUR, rainy: RAINY_GOLDEN },
    dusk: { clear: DUSK, rainy: RAINY_DUSK },
    night: { clear: NIGHT, rainy: RAINY_NIGHT },
  };

  it('are the very same objects in summer, and in a season that has nothing otherwise', () => {
    expect(seasonHours(HOURS, 'summer')).toBe(HOURS);
    expect(seasonHours(HOURS, 'winter', { ...SEASON_COLOURS, winter: {} })).toBe(HOURS);
  });

  it('have what the season’s table says, and the rest as in summer', () => {
    const autumn = seasonHours(HOURS, 'autumn', { ...SEASON_COLOURS, autumn: { hours: { day: { clear: { stars: 0.5 } }, dusk: { rainy: { stars: 0.25 } } } } });
    expect(autumn.day).toEqual({ clear: { ...SUMMER_DAY, stars: 0.5 }, rainy: RAINY_DAY });
    expect(autumn.dusk).toEqual({ clear: DUSK, rainy: { ...RAINY_DUSK, stars: 0.25 } });
    expect(autumn.golden).toBe(HOURS.golden);
    expect(autumn.night).toBe(HOURS.night);
    expect(SUMMER_DAY.stars).not.toBe(0.5);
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
