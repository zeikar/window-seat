import { describe, expect, it } from 'vitest';
import { CLOUD_FIRST_TOWER_DEG, CLOUD_FIRST_TOWER_TOP_DEG, CLOUD_LANES, CLOUD_SUN_CLEARANCE_DEG, CRUISE_SPEED, RAIN_LANES, SUN_DISC_RADIUS_DEG } from '../config';
import { CLOUD_PLACE_SIZE, CloudField, isSoft } from './cloudField';

type Cloud = ReturnType<CloudField['clouds']>[number];
/** What the window shows: about 37° either way. */
const inView = (c: Cloud): boolean => Math.abs(c.azimuth) < 37;
/** One hour at cruising speed (m). */
const HOUR_M = CRUISE_SPEED * 3600;

describe('the clouds’ places', () => {
  it('are the same for a seed and a distance, however the ride came there', () => {
    const ridden = new CloudField(7);
    for (let d = 0; d <= 40_000; d += 130) ridden.move(d, 0);
    ridden.move(40_000, 0);
    const joined = new CloudField(7);
    joined.move(40_000, 0);
    expect(ridden.clouds()).toEqual(joined.clouds());
    expect([...ridden.places]).toEqual([...joined.places]);
    expect(new CloudField(8).clouds()).not.toEqual(new CloudField(7).clouds());
  });

  it('go round the whole sky, whatever the distance', () => {
    for (const lane of CLOUD_LANES) expect(360 % lane.pitchDeg, lane.kind).toBe(0);
    const field = new CloudField(3);
    for (const d of [0, 777, 123_456, 5_000_000]) {
      field.move(d, 0);
      for (const c of field.clouds()) expect(Math.abs(c.azimuth), `${d} m`).toBeLessThan(180 + 40);
    }
  });

  it('open every ride with a tower in the window', () => {
    for (let seed = 0; seed < 50; seed++) {
      const towers = new CloudField(seed).clouds().filter((c) => c.kind === 'tower' && c.azimuth === CLOUD_FIRST_TOWER_DEG);
      expect(towers, `seed ${seed}`).toHaveLength(1);
      // Its painted top is a little under its tile's: as high as the window shows whole.
      expect(towers[0]!.top, `seed ${seed}`).toBeGreaterThan(CLOUD_FIRST_TOWER_TOP_DEG);
      expect(towers[0]!.top, `seed ${seed}`).toBeLessThan(CLOUD_FIRST_TOWER_TOP_DEG + 1.7);
    }
  });

  it('move on: over an hour every tower in the window has left it, and the hours do not repeat', () => {
    const field = new CloudField(7);
    const look = (d: number): string => {
      field.move(d, 0);
      return JSON.stringify(field.clouds().filter((c) => inView(c) && c.kind === 'tower').map((c) => [Math.round(c.span * 10), Math.round(c.top * 10)]));
    };
    const seen = new Set<string>();
    for (let h = 0; h < 12; h++) seen.add(look(h * HOUR_M));
    expect(seen.size).toBeGreaterThan(9);
    // The first tower: out of the window within the hour.
    field.move(HOUR_M, 0);
    const first = CLOUD_LANES.find((l) => l.kind === 'tower')!;
    expect((HOUR_M / 1000) * first.driftDegPerKm).toBeGreaterThan(2 * 37);
  });

  it('never stand two alike side by side', () => {
    for (let seed = 0; seed < 20; seed++) {
      const field = new CloudField(seed);
      field.move(seed * 31_000, 0);
      const { places, tiles } = field;
      const lanes = CLOUD_LANES.map((_, l) => [...Array(field.count).keys()].filter((i) => places[4 * i + 3] === l).sort((a, b) => places[4 * a]! - places[4 * b]!));
      lanes.forEach((of, l) => {
        for (let i = 1; i < of.length; i++) {
          const [a, b] = [of[i - 1]!, of[i]!].map((o) => `${tiles[4 * o]},${tiles[4 * o + 1]}`);
          expect(a, `seed ${seed}, lane ${l}, place ${i}`).not.toBe(b);
        }
      });
    }
  });

  it('never hide the sun, wherever it stands, on a three-hour ride: every tower and bank passes clear under it, sinking no faster than it drifts', () => {
    for (const [azimuth, elevation] of [[60, 12], [20, 9], [-10, 5], [30, 55]] as const) {
      const sun = { azimuth, elevation };
      for (const seed of [7, 4914]) {
        const field = new CloudField(seed);
        const step = 5;
        let nearest = Infinity;
        let fastest = 0;
        let before = new Map<string, number>();
        for (let t = 0; t <= 3 * 3600; t += step) {
          field.move(t * CRUISE_SPEED, t);
          const now = new Map<string, number>();
          const seen = new Map<string, number>();
          for (const c of field.clouds(sun)) {
            if (isSoft(c.kind)) continue;
            // The same cloud from step to step: by its size, which is its own.
            const id = `${c.kind} ${c.span.toFixed(6)} ${(c.top - c.bottom).toFixed(6)}`;
            seen.set(id, (seen.get(id) ?? 0) + 1);
            now.set(id, c.foot);
            const away = Math.abs(((c.azimuth - azimuth + 540) % 360) - 180);
            if (away < c.span / 2 + SUN_DISC_RADIUS_DEG) nearest = Math.min(nearest, elevation - c.top);
            const last = before.get(id);
            if (last !== undefined && seen.get(id) === 1) fastest = Math.max(fastest, Math.abs(c.foot - last) / step);
          }
          before = now;
        }
        expect(nearest, `sun at ${azimuth}°, ${elevation}°, seed ${seed}`).toBeGreaterThanOrEqual(CLOUD_SUN_CLEARANCE_DEG - 1e-6);
        // Never faster than the clouds slide by.
        const slides = Math.max(...CLOUD_LANES.filter((l) => !isSoft(l.kind)).map((l) => (l.driftDegPerKm * CRUISE_SPEED) / 1000 + l.windDegPerMin / 60));
        expect(fastest, `sun at ${azimuth}°, ${elevation}°, seed ${seed}`).toBeLessThan(slides);
      }
    }
  });

  it('have wisps in the window at nearly every time, large and not only along its top (#233)', () => {
    let seen = 0;
    let low = 0;
    let looks = 0;
    for (const seed of [1, 7, 11, 77]) {
      const field = new CloudField(seed);
      for (let minute = 0; minute < 240; minute += 3) {
        field.move(minute * 60 * CRUISE_SPEED, minute * 60);
        // Whole in the window, which shows some 13° above the horizon.
        const wisps = field.clouds().filter((c) => c.kind === 'wisp' && Math.abs(c.azimuth) + c.span / 2 < 37 && c.top < 13);
        looks++;
        if (wisps.some((c) => c.span > 13)) seen++;
        if (wisps.some((c) => c.foot < 7)) low++;
      }
    }
    expect(seen / looks).toBeGreaterThan(0.7);
    expect(low / looks).toBeGreaterThan(0.3);
  });

  it('go with the wind while the train stands: the wisps and streaks visibly in ten seconds, the towers and banks hardly', () => {
    const field = new CloudField(7);
    const before = field.slid.slice();
    field.move(0, 10);
    CLOUD_LANES.forEach((lane, l) => {
      const went = Math.abs(field.slid[l]! - before[l]!);
      if (isSoft(lane.kind)) expect(went, lane.kind).toBeGreaterThan(0.5);
      else expect(went, lane.kind).toBeLessThan(0.1);
    });
  });

  it('are gathered for a view: all that show in it, few that do not, in their order, and written only when one comes or goes', () => {
    const field = new CloudField(7);
    let writes = 0;
    const steps = 2000;
    for (let i = 0; i <= steps; i++) {
      const rewritten = field.move(i * 10, i / 2);
      if (field.look(0, 40, -16, 16, rewritten)) writes++;
      if (i % 100 !== 0) continue;
      const seen = field.clouds().filter((c) => Math.abs(c.azimuth) < 40 + c.span / 2 && c.bottom < 16);
      expect(field.inView).toBe(seen.length);
      const lanes = [...Array(field.inView).keys()].map((n) => field.view.places[n * CLOUD_PLACE_SIZE + 3]!);
      expect(lanes).toEqual([...lanes].sort((a, b) => a - b));
    }
    expect(field.inView).toBeLessThan(field.count / 2);
    expect(writes).toBeLessThan(steps / 20);
    // Looking down at the seats, none.
    field.look(0, 30, -40, -4, false);
    expect(field.inView).toBe(0);
  });

  it('close the sky over only when asked to: under a clear one the rain clouds are not there, and closed they leave no gap', () => {
    for (const lane of RAIN_LANES) expect(360 % lane.pitchDeg).toBe(0);
    for (const seed of [7, 11, 4914]) {
      const field = new CloudField(seed);
      const bare = new CloudField(seed, CLOUD_LANES);
      for (const d of [0, 9000, 70_000]) {
        field.closing = false;
        field.look(0, 40, -16, 16, field.move(d, 0));
        bare.look(0, 40, -16, 16, bare.move(d, 0));
        expect(field.clouds()).toEqual(bare.clouds());
        expect(field.inView).toBe(bare.inView);
        const n = bare.inView * CLOUD_PLACE_SIZE;
        for (const of of ['places', 'tiles', 'looks'] as const) expect(field.view[of].subarray(0, n)).toEqual(bare.view[of].subarray(0, n));
        field.closing = true;
        expect(field.look(0, 40, -16, 16, false)).toBe(true);
        const rain = field.clouds().slice(bare.clouds().length);
        for (let azimuth = -36; azimuth <= 36; azimuth += 2) {
          const over = rain.filter((c) => Math.abs(c.azimuth - azimuth) < c.span / 2 && c.top > 11);
          expect(over.length, `seed ${seed}, ${d} m, ${azimuth}°`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('are written over in place: a move makes no new arrays, and says when a place changed', () => {
    const field = new CloudField(1);
    const { places, tiles, looks, slid } = field;
    field.move(1, 0);
    expect(field.move(2, 0)).toBe(false);
    expect(field.move(100_000, 0)).toBe(true);
    expect([field.places, field.tiles, field.looks, field.slid]).toEqual([places, tiles, looks, slid]);
    expect(field.places).toBe(places);
  });
});
