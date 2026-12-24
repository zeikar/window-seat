import { describe, expect, it } from 'vitest';
import { TRAVEL_SCREEN_X } from '../config';
import { createPlace, Moving, Placed, placeAt, sideOf } from './place';
import { EARS } from './tone';

const RATE = 48_000;
/** Along the line, from far ahead to far behind. */
const PASSING = Array.from({ length: 81 }, (_, i) => 80 - i * 2);

/** A tone (Hz) at a place, as each ear gets it, settled: strengths against the tone's own. */
function toneAt(hz: number, along: number, out: number): { left: number; right: number; mono: number } {
  const placed = new Placed(placeAt(along, out, createPlace()), RATE);
  const n = RATE / 10;
  const [left, right] = [new Float32Array(2 * n), new Float32Array(2 * n)];
  for (let i = 0; i < 2 * n; i++) placed.add(Math.sin((2 * Math.PI * hz * i) / RATE), left, right, i);
  const rms = (at: (i: number) => number): number => {
    let sum = 0;
    for (let i = n; i < 2 * n; i++) sum += at(i) ** 2;
    return Math.sqrt((2 * sum) / n);
  };
  return { left: rms((i) => left[i]!), right: rms((i) => right[i]!), mono: rms((i) => (left[i]! + right[i]!) / 2) };
}

describe('placeAt', () => {
  it('goes across the frame as the world does: in from the side the train is bound for, out at the other', () => {
    const places = PASSING.map((along) => ({ side: sideOf(along, 15), ...placeAt(along, 15, createPlace()) }));
    for (let i = 1; i < places.length; i++) expect((places[i]!.side - places[i - 1]!.side) * TRAVEL_SCREEN_X).toBeLessThan(0);
    const [first, middle, last] = [places[0]!, places[40]!, places[80]!];
    expect(Math.sign(first.right - first.left)).toBe(TRAVEL_SCREEN_X);
    expect(middle.left).toBeCloseTo(middle.right, 9);
    expect(Math.sign(last.right - last.left)).toBe(-TRAVEL_SCREEN_X);
  });

  it('keeps the power whole and some of every sound in both ears', () => {
    for (const along of PASSING) {
      const { left, right } = placeAt(along, 3, createPlace());
      expect(left ** 2 + right ** 2).toBeCloseTo(1, 9);
      expect(Math.min(left, right)).toBeGreaterThan(0.15);
    }
  });

  it('comes later and duller to the farther ear only', () => {
    for (const along of PASSING.filter((x) => x !== 0)) {
      const p = placeAt(along, 3, createPlace());
      expect(Math.min(p.lateLeft, p.lateRight)).toBe(0);
      expect(Math.max(p.lateLeft, p.lateRight)).toBeLessThanOrEqual(EARS.apart);
      if (p.left > p.right) expect(p.clearRight).toBeLessThan(p.clearLeft);
      if (p.left < p.right) expect(p.clearLeft).toBeLessThan(p.clearRight);
    }
  });

  it('is loudest passing the window, and fades with the distance', () => {
    const levels = PASSING.map((along) => placeAt(along, 15, createPlace()).level);
    expect(levels.indexOf(Math.max(...levels))).toBe(40);
    expect(placeAt(80, 0, createPlace()).level).toBeCloseTo(EARS.nearM / 80, 9);
    expect(placeAt(0, 0, createPlace())).toMatchObject({ level: 1, lateLeft: 0, lateRight: 0 });
  });
});

describe('Placed', () => {
  it('leaves low notes in the middle', () => {
    const { left, right } = toneAt(50, 30, 3);
    expect(Math.abs(20 * Math.log10(left / right))).toBeLessThan(1.5);
  });

  it('loses little to one speaker, at any pitch and place', () => {
    for (const along of [-20, -4, 0, 4, 20]) {
      for (const hz of [60, 120, 250, 400, 640, 900, 1300, 2000, 3500]) {
        const { left, right, mono } = toneAt(hz, along, EARS.floorM);
        expect(20 * Math.log10(mono / Math.sqrt((left ** 2 + right ** 2) / 2)), `${hz} Hz ${along} m along`).toBeGreaterThan(-3);
      }
    }
  });
});

describe('Moving', () => {
  const BLOCK = 128;

  it('is Placed once it has come to rest, at the level it is told', () => {
    const place = placeAt(9, 4, createPlace());
    const [moving, placed] = [new Moving(RATE, BLOCK), new Placed(place, RATE)];
    const at = Array.from({ length: 4 }, () => new Float32Array(60 * BLOCK));
    const [a, b, c, d] = at as [Float32Array, Float32Array, Float32Array, Float32Array];
    for (let i = 0; i < a.length; i++) {
      if (i % BLOCK === 0) moving.to(place, 0.5);
      const x = Math.sin(i * 0.05) + Math.sin(i * 0.4);
      moving.add(x, a, b, i);
      placed.add(x, c, d, i);
    }
    // Placed's wait is of whole samples: within half of one.
    for (let i = 50 * BLOCK; i < a.length; i++) {
      expect(Math.abs(2 * a[i]! - c[i]!)).toBeLessThan(0.03);
      expect(Math.abs(2 * b[i]! - d[i]!)).toBeLessThan(0.03);
    }
  });

  it('goes from place to place without a step', () => {
    const moving = new Moving(RATE, BLOCK);
    const [left, right] = [new Float32Array(200 * BLOCK), new Float32Array(200 * BLOCK)];
    for (let i = 0; i < left.length; i++) {
      if (i % BLOCK === 0) moving.to(placeAt(40 - (80 * i) / left.length, 4, createPlace()), 1);
      moving.add(Math.sin(i * 0.02), left, right, i);
    }
    for (const ear of [left, right]) for (let i = 1; i < ear.length; i++) expect(Math.abs(ear[i]! - ear[i - 1]!)).toBeLessThan(0.03);
  });
});
