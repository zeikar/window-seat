import { describe, expect, it } from 'vitest';
import { RAIN_SPELL, RAIN_WET, WEATHER_SWITCH } from '../config';
import { overcastAt, rainAt, spellIn, WeatherClock } from './Weather';

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

describe('the weather along the line', () => {
  it('is the same for the same seed, and differs between seeds', () => {
    expect(spellIn(7, 3)).toEqual(spellIn(7, 3));
    expect(new Set(SEEDS.map((seed) => JSON.stringify(spellIn(seed, 1)))).size).toBeGreaterThan(20);
  });

  it('keeps each spell, its closing sky and all, within its cell, and the start of the ride clear', () => {
    let wet = 0;
    for (const seed of SEEDS)
      for (let cell = 0; cell < 20; cell++) {
        const spell = spellIn(seed, cell);
        if (!spell) continue;
        wet++;
        expect(spell.to - spell.from).toBeGreaterThanOrEqual(RAIN_SPELL.lengthM[0]);
        expect(spell.from - RAIN_SPELL.closeM).toBeGreaterThanOrEqual(cell * RAIN_SPELL.cellM);
        expect(spell.to + RAIN_SPELL.closeM).toBeLessThanOrEqual((cell + 1) * RAIN_SPELL.cellM);
        expect(spell.from).toBeGreaterThanOrEqual(RAIN_SPELL.clearM);
      }
    expect(wet / (SEEDS.length * 20)).toBeCloseTo(RAIN_SPELL.share, 1);
  });

  it('comes and goes without a step, and rains only under a sky mostly closed', () => {
    for (const seed of SEEDS.slice(0, 12))
      for (let d = 0, sky = 0, rain = 0; d < 5 * RAIN_SPELL.cellM; d += 20) {
        const nextSky = overcastAt(seed, d);
        const nextRain = rainAt(seed, d);
        expect(Math.abs(nextSky - sky)).toBeLessThan(0.02);
        expect(Math.abs(nextRain - rain)).toBeLessThan(0.06);
        if (nextRain > 0) expect(nextSky).toBeGreaterThan(0.99);
        sky = nextSky;
        rain = nextRain;
      }
  });
});

describe('WeatherClock', () => {
  const rideM = (clock: WeatherClock, from: number, to: number, dt = 0.1, speed = 16): void => {
    for (let d = from; d < to; d += speed * dt) clock.update(dt, d);
  };

  it('is all zeros under a clear sky, held or not', () => {
    const held = new WeatherClock({ seed: 7, choice: 'clear' });
    rideM(held, 0, 40_000, 1);
    expect([held.overcast, held.rain, held.wet]).toEqual([0, 0, 0]);
    const own = new WeatherClock({ seed: 7, choice: 'auto' });
    rideM(own, 0, RAIN_SPELL.clearM - RAIN_SPELL.closeM);
    expect([own.overcast, own.rain, own.wet]).toEqual([0, 0, 0]);
  });

  it('wets the ground under a spell and dries it slowly after', () => {
    const seed = SEEDS.find((s) => spellIn(s, 0))!;
    const { from, to } = spellIn(seed, 0)!;
    const clock = new WeatherClock({ seed, choice: 'auto' });
    rideM(clock, 0, from + 2500);
    expect(clock.wet).toBeGreaterThan(0.8);
    rideM(clock, from + 2500, to + 16);
    expect(clock.rain).toBe(0);
    expect(clock.wet).toBeGreaterThan(0.5);
    for (let t = 0; t < RAIN_WET.dryS; t++) clock.update(1, to + 100);
    expect(clock.wet).toBe(0);
  });

  it('starts in the weather of the place, or in the one held', () => {
    const rain = new WeatherClock({ seed: 7, choice: 'rain' });
    expect(rain.overcast).toBe(1);
    expect(rain.rain).toBeGreaterThan(0.5);
    expect(rain.wet).toBe(1);
    const seed = SEEDS.find((s) => spellIn(s, 0))!;
    const { from } = spellIn(seed, 0)!;
    expect(new WeatherClock({ seed, choice: 'auto', distance: from + 2000 }).rain).toBe(rainAt(seed, from + 2000));
  });

  it('passes to a chosen weather without a step, the sky first, and back', () => {
    const clock = new WeatherClock({ seed: 7, choice: 'clear' });
    for (const choice of ['rain', 'clear'] as const) {
      clock.choice = choice;
      for (let t = 0; t < WEATHER_SWITCH.skyS + WEATHER_SWITCH.rainS + 1; t += 0.05) {
        const { overcast, rain } = clock;
        clock.update(0.05, 100);
        expect(Math.abs(clock.overcast - overcast)).toBeLessThan(0.011);
        expect(Math.abs(clock.rain - rain)).toBeLessThan(0.02);
        if (clock.rain > 0) expect(clock.overcast).toBeGreaterThan(0.5);
      }
      expect(clock.overcast).toBe(choice === 'rain' ? 1 : 0);
      expect(clock.rain > 0).toBe(choice === 'rain');
    }
  });

  it('stands still while no time passes, but settles when asked', () => {
    const clock = new WeatherClock({ seed: 7, choice: 'clear' });
    clock.choice = 'rain';
    clock.update(0, 100);
    expect(clock.overcast).toBe(0);
    clock.settle();
    expect(clock.overcast).toBe(1);
  });
});
