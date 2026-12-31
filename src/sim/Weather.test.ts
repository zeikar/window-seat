import { describe, expect, it } from 'vitest';
import { RAIN_BREAK, RAIN_SPELL, RAIN_WET, WEATHER_SWITCH } from '../config';
import { heldBreakIn, heldOpeningAt, openingAt, overcastAt, rainAt, spellIn, WeatherClock } from './Weather';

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

  it('breaks open towards the end of every spell, thin rain still falling, and passes into the clearing sky', () => {
    for (const seed of SEEDS)
      for (let cell = 0; cell < 4; cell++) {
        const spell = spellIn(seed, cell);
        if (!spell) {
          expect(openingAt(seed, (cell + 0.5) * RAIN_SPELL.cellM)).toBe(0);
          continue;
        }
        // Heavy rain first: the shortest spell has 1.7 km before its cloud begins to open.
        expect(spell.to - RAIN_BREAK.beforeM - spell.from).toBeGreaterThanOrEqual(1700);
        for (let d = spell.from - RAIN_SPELL.closeM; d <= spell.to - RAIN_BREAK.beforeM; d += 100) expect(openingAt(seed, d)).toBe(0);
        const whole = spell.to - RAIN_BREAK.beforeM + RAIN_BREAK.easeM;
        for (let d = whole; d < spell.to - 200; d += 100) {
          expect(openingAt(seed, d)).toBe(1);
          expect(rainAt(seed, d)).toBeGreaterThan(0);
          expect(rainAt(seed, d)).toBeLessThanOrEqual(RAIN_BREAK.rain);
        }
        let last = 1;
        for (let d = spell.to; d <= spell.to + RAIN_SPELL.closeM; d += 20) {
          const now = openingAt(seed, d);
          expect(now).toBeLessThanOrEqual(last);
          expect(last - now).toBeLessThan(0.06);
          if (now > 0) expect(overcastAt(seed, d)).toBeGreaterThan(0.5);
          last = now;
        }
        expect(last).toBe(0);
      }
  });

  it('opens now and then under a rain that is held, the same at the same place, with heavy rain between', () => {
    let open = 0;
    let whole = 0;
    let n = 0;
    for (const seed of SEEDS) {
      expect(heldBreakIn(seed, 2)).toEqual(heldBreakIn(seed, 2));
      let last = heldOpeningAt(seed, 0);
      expect(last).toBe(0);
      for (let d = 20; d < 5 * RAIN_BREAK.held.cellM; d += 20, n++) {
        const now = heldOpeningAt(seed, d);
        expect(Math.abs(now - last)).toBeLessThan(0.04);
        if (now > 0) open++;
        if (now === 1) whole++;
        last = now;
      }
    }
    expect(open / n).toBeGreaterThan(0.2);
    expect(open / n).toBeLessThan(0.4);
    expect(whole / n).toBeGreaterThan(0.1);
  });
});

describe('WeatherClock', () => {
  const rideM = (clock: WeatherClock, from: number, to: number, dt = 0.1, speed = 16): void => {
    for (let d = from; d < to; d += speed * dt) clock.update(dt, d);
  };

  it('is all zeros under a clear sky, held or not', () => {
    const held = new WeatherClock({ seed: 7, choice: 'clear' });
    rideM(held, 0, 40_000, 1);
    expect([held.overcast, held.rain, held.wet, held.opening]).toEqual([0, 0, 0, 0]);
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

  it('has the break where it is, thins the rain in it, and comes to it from a clear sky without a step', () => {
    const seed = SEEDS.find((s) => heldBreakIn(s, 0))!;
    const { from, to } = heldBreakIn(seed, 0)!;
    const at = (from + to) / 2;
    const held = new WeatherClock({ seed, choice: 'rain', distance: at });
    expect(held.opening).toBe(1);
    expect(held.rain).toBeLessThan(0.5);
    expect(new WeatherClock({ seed, choice: 'rain', distance: from - RAIN_BREAK.easeM - 1 }).rain).toBeGreaterThan(0.8);
    const clock = new WeatherClock({ seed, choice: 'clear', distance: at });
    expect(clock.opening).toBe(0);
    for (const choice of ['rain', 'clear'] as const) {
      clock.choice = choice;
      for (let t = 0; t < WEATHER_SWITCH.skyS + WEATHER_SWITCH.rainS + 1; t += 0.05) {
        const { opening } = clock;
        clock.update(0.05, at);
        expect(Math.abs(clock.opening - opening)).toBeLessThan(0.02);
        if (clock.opening > 0) expect(clock.overcast).toBeGreaterThan(0.5);
      }
      expect(clock.opening).toBe(choice === 'rain' ? 1 : 0);
    }
  });

  it('tells one break from another, and changes from one to another only while the cloud is whole', () => {
    // A place that lies in a spell's break and in a held one, of other shapes.
    let found: { seed: number; at: number } | null = null;
    for (const seed of SEEDS) for (let at = 0; at < 64_000 && !found; at += 100) if (openingAt(seed, at) === 1 && heldOpeningAt(seed, at) === 1) found = { seed, at };
    const { seed, at } = found!;
    const clock = new WeatherClock({ seed, choice: 'auto', distance: at });
    const [own, held] = [clock.tear, new WeatherClock({ seed, choice: 'rain', distance: at }).tear];
    expect(own).not.toBe(held);
    clock.choice = 'rain';
    let t = 0;
    for (; clock.switching; t += 0.05) {
      const { tear, opening } = clock;
      clock.update(0.05, at);
      if (clock.tear !== tear) expect(opening).toBe(0);
      expect(Math.abs(clock.opening - opening)).toBeLessThan(0.02);
    }
    expect([clock.opening, clock.tear]).toEqual([1, held]);
    expect(t).toBeLessThan(WEATHER_SWITCH.skyS + 0.2);
    // Along the line too, from cell to cell; and every one is its own.
    const ride = new WeatherClock({ seed, choice: 'rain' });
    const tears = new Set<number>();
    for (let d = 0; d < 80_000; d += 20) {
      const { tear } = ride;
      ride.update(1, d);
      if (ride.tear !== tear) expect(ride.opening).toBeLessThan(0.01);
      tears.add(ride.tear);
    }
    expect(tears.size).toBe(10);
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
