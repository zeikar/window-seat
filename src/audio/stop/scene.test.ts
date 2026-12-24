import { describe, expect, it } from 'vitest';
import { OPENING_DWELL_S, STATION_DWELL_S } from '../../config';
import { shutDoor, type DoorKind } from './doors';
import { STOP_RATE } from './kit';
import { MELODY_MAX_S } from './melody';
import { DOOR_CHIME } from './platform';
import { doorsAt, GUARD_LEAD_S, GUARD_SAYS_S, LEAST_STOP_S, OPENING_GUARD_LEAD_S, sceneOf, type Part } from './scene';

const CHIME_S = DOOR_CHIME.at(-1)![0] + 0.3;
const lastSound = (sound: Float32Array): number => {
  let n = sound.length;
  while (n > 0 && Math.abs(sound[n - 1]!) <= 1e-4) n--;
  return n / STOP_RATE;
};

describe('a stop, moment by moment', () => {
  const whole = sceneOf({ dwell: STATION_DWELL_S, opening: false, melody: true });
  const at = (part: Part): number => whole.entries.find((e) => e.part === part)!.at;

  it('goes doors, melody, guard, whistle, chime, doors, and nothing talks over another', () => {
    expect(whole.entries.map((e) => e.part)).toEqual(['open', 'melody', 'whistle', 'chime', 'shut']);
    const guard = STATION_DWELL_S - GUARD_LEAD_S;
    expect(at('melody')).toBeGreaterThan(whole.opens![1]);
    expect(at('melody') + MELODY_MAX_S).toBeLessThan(guard - GUARD_SAYS_S + 0.25);
    expect(guard).toBeLessThanOrEqual(at('whistle'));
    expect(at('whistle') + 0.65).toBeLessThan(at('chime'));
    expect(at('chime') + CHIME_S).toBeLessThan(at('shut'));
  });

  it.each<DoorKind>(['light', 'heavy'])('is over before the train starts, with %s doors', (kind) => {
    const doors = lastSound(shutDoor(3, kind));
    expect(at('shut') + doors).toBeLessThan(STATION_DWELL_S - 0.2);
    const opening = sceneOf({ dwell: OPENING_DWELL_S, opening: true, melody: true });
    expect(opening.entries.at(-1)!.at + doors).toBeLessThan(OPENING_DWELL_S);
    // The leaves have met a beat before.
    expect(OPENING_DWELL_S - opening.shuts![1]).toBeGreaterThan(0.8);
    expect(STATION_DWELL_S - whole.shuts![1]).toBeGreaterThan(1.2);
  });

  it('opens and shuts the doors once, and has them shut when the train comes and goes', () => {
    expect(doorsAt(whole, 0)).toBe(0);
    expect(doorsAt(whole, 5)).toBe(1);
    expect(doorsAt(whole, STATION_DWELL_S)).toBe(0);
    for (let t = 0.1; t < 18; t += 0.1) expect(doorsAt(whole, t)).toBeGreaterThanOrEqual(0);
  });

  it('finds the doors open where the ride opens, and shuts them after some four seconds, with no melody', () => {
    const scene = sceneOf({ dwell: OPENING_DWELL_S, opening: true, melody: true });
    expect(scene.entries.map((e) => e.part)).toEqual(['chime', 'shut']);
    expect(doorsAt(scene, 0)).toBe(1);
    expect(scene.shuts![0]).toBeGreaterThan(3.4);
    expect(scene.shuts![0]).toBeLessThan(4.2);
    expect(doorsAt(scene, OPENING_DWELL_S)).toBe(0);
    expect(OPENING_DWELL_S - OPENING_GUARD_LEAD_S).toBeLessThan(scene.entries[0]!.at);
  });

  it('keeps the doors shut at a stop too short for them, and leaves out what does not fit', () => {
    for (const opening of [true, false]) {
      const scene = sceneOf({ dwell: 1, opening, melody: true });
      expect(scene.entries).toEqual([]);
      expect(doorsAt(scene, 0.5)).toBe(0);
    }
    for (let dwell = LEAST_STOP_S; dwell < 30; dwell += 0.25) {
      const { entries, opens, shuts } = sceneOf({ dwell, opening: false, melody: true });
      const starts = entries.map((e) => e.at);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      expect(opens![1]).toBeLessThan(shuts![0]);
      expect(shuts![1]).toBeLessThan(dwell);
    }
  });

  it('has only the whistle at a station without a melody', () => {
    const { entries } = sceneOf({ dwell: STATION_DWELL_S, opening: false, melody: false });
    expect(entries.map((e) => e.part)).toEqual(['open', 'whistle', 'chime', 'shut']);
  });
});
