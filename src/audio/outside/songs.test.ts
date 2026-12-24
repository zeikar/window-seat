import { describe, expect, it } from 'vitest';
import { frogs } from './frogs';
import { STOP_RATE as LOOP_RATE } from '../stop/kit';
import { surf } from './sea';

const SONGS = { frogs: frogs(7), surf: surf(7) };
const loudness = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);

describe('the songs made ahead', () => {
  it('go round without a seam, never too loud, and no two alike', () => {
    for (const songs of Object.values(SONGS)) {
      for (const { sound } of songs) {
        const steps = sound.map((x, i) => Math.abs(x - sound[(i + sound.length - 1) % sound.length]!));
        expect(steps[0]!).toBeLessThanOrEqual(Math.max(...steps.subarray(1, 2 * LOOP_RATE)));
        expect(sound.reduce((most, x) => Math.max(most, Math.abs(x)), 0)).toBeLessThan(1.5);
        expect(loudness(sound)).toBeGreaterThan(0.03);
      }
      expect(new Set(songs.map(({ sound }) => sound[LOOP_RATE])).size).toBe(songs.length);
    }
  });

  it('are the same for the same seed', () => {
    expect(frogs(7)[0]!.sound).toEqual(SONGS.frogs[0]!.sound);
    expect(frogs(8)[0]!.sound).not.toEqual(SONGS.frogs[0]!.sound);
  });

  it('a wave falls over at once and runs out slowly', () => {
    for (const { sound } of SONGS.surf) {
      const by = Array.from({ length: Math.floor((sound.length / LOOP_RATE) * 4) }, (_, i) => loudness(sound.subarray((i * LOOP_RATE) / 4, ((i + 1) * LOOP_RATE) / 4)));
      const top = by.indexOf(Math.max(...by));
      const half = by[top]! / 2;
      const [rises, falls] = [1, -1].map((way) => {
        let n = 0;
        while (n < by.length && by[(top - way * n + by.length) % by.length]! > half) n++;
        return n;
      });
      expect(falls!).toBeGreaterThan(rises!);
    }
  });
});
