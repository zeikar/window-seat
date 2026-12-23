import { describe, expect, it } from 'vitest';
import { CLOUD_FIRST_TOWER_DEG, CLOUD_LANES, CRUISE_SPEED } from '../config';
import { CloudField } from './cloudField';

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
