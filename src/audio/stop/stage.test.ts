import { describe, expect, it } from 'vitest';
import { nextStop } from '../../world/line';
import { openDoor, shutDoor } from './doors';
import { STOP_RATE } from './kit';
import { hasMelody, MELODY_MAX_S, melodyOf } from './melody';
import { makeStop, type Placer, type Stereo } from './stage';

const SEED = 7;

/** The stations a ride passes, one after another. */
function stations(seed: number, count: number): number[] {
  const ids: number[] = [];
  for (let at = 0; ids.length < count; ) {
    const { id, stop } = nextStop(seed, at);
    ids.push(id);
    at = stop;
  }
  return ids;
}

const pitches = (seed: number, station: number): string => melodyOf(seed, station).map((n) => n.pitch).join(' ');

describe("a station's melody", () => {
  it('is the same each time, and not its neighbours\'', () => {
    for (const seed of [1, 7, 42]) {
      const ids = stations(seed, 60).filter((id) => hasMelody(seed, id));
      for (const [i, id] of ids.entries()) {
        expect(melodyOf(seed, id)).toEqual(melodyOf(seed, id));
        for (const other of ids.slice(i + 1, i + 6)) expect(pitches(seed, id)).not.toBe(pitches(seed, other));
      }
    }
  });

  it('fits its time, stays in a loudspeaker\'s range and in its key', () => {
    for (let id = 0; id < 600; id++) {
      const notes = melodyOf(SEED, id);
      const last = notes.at(-1)!;
      expect(last.at).toBeGreaterThan(3.2);
      expect(last.at).toBeLessThan(MELODY_MAX_S - 1.1);
      for (const { pitch } of notes) {
        expect(pitch).toBeGreaterThanOrEqual(53);
        expect(pitch).toBeLessThanOrEqual(97);
      }
      expect(new Set(notes.map((n) => n.pitch % 12)).size).toBeLessThanOrEqual(7);
    }
  });

  it('is missing at some stations, not at most', () => {
    const with_ = stations(SEED, 200).filter((id) => hasMelody(SEED, id)).length;
    expect(with_).toBeGreaterThan(120);
    expect(with_).toBeLessThan(170);
  });
});

describe('a door', () => {
  /** The energy between two moments (s). */
  const energy = (x: Float32Array, from: number, to: number) => x.subarray(from * STOP_RATE, to * STOP_RATE).reduce((sum, v) => sum + v * v, 0);

  it('slides, and ends in a thud louder than its air', () => {
    for (const variation of [1, 2, 3, 99]) {
      const shut = shutDoor(variation);
      const [air, thud] = [energy(shut, 0.5, 1.5) / 1, energy(shut, 1.63, 1.73) / 0.1];
      expect(thud).toBeGreaterThan(air * 2);
      expect(energy(shut, 2.4, 2.6)).toBeLessThan(1e-6);
      expect(energy(openDoor(variation), 2.5, 2.7)).toBeLessThan(1e-6);
    }
  });

  it('is not the same twice, but the same for the same station', () => {
    expect(shutDoor(5)).toEqual(shutDoor(5));
    expect(shutDoor(5)).not.toEqual(shutDoor(6));
  });
});

describe('a stop in its place', () => {
  /** Notes what is put where, and hands it to both ears by the side it comes from. */
  const places: [number, number][] = [];
  const placer: Placer = (along, out) => {
    places.push([along, out]);
    return {
      add(x, left, right, i) {
        left[i]! += along > 0 ? x : x / 2;
        right[i]! += along > 0 ? x / 2 : x;
      },
    };
  };
  const station = stations(SEED, 20).find((id) => hasMelody(SEED, id))!;
  const request = { seed: SEED, station, doors: 'right', hour: 'afternoon', opening: false } as const;

  it('lies outside the window with the doors on the right, and behind the seat with them on the left', () => {
    places.length = 0;
    makeStop(request, placer);
    expect(places.length).toBeGreaterThan(10);
    expect(places.every(([, out]) => out > 0)).toBe(true);
    places.length = 0;
    makeStop({ ...request, doors: 'left', hour: 'evening' }, placer);
    expect(places.every(([, out]) => out < 0)).toBe(true);
  }, 20_000);

  it('has room to spare, is sound all through, and is the same each time', () => {
    const sounds = makeStop(request, placer);
    expect(Object.keys(sounds).sort()).toEqual(['chime', 'melody', 'open', 'outside', 'shut', 'whistle']);
    for (const stereo of Object.values(sounds) as Stereo[]) {
      for (const ear of stereo) {
        const peak = ear.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
        expect(peak).toBeGreaterThan(0.002);
        expect(peak).toBeLessThan(0.8);
        expect(ear.every(Number.isFinite)).toBe(true);
      }
    }
    expect(makeStop(request, placer).shut).toEqual(sounds.shut);
  }, 20_000);

  it('makes only what is heard where the ride opens', () => {
    expect(Object.keys(makeStop({ ...request, opening: true }, placer)).sort()).toEqual(['chime', 'outside', 'shut']);
  }, 20_000);
});
