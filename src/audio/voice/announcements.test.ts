import { describe, expect, it } from 'vitest';
import { createRandom } from '../../sim/random';
import { stationName } from '../../world/stationNames';
import { guardAnnouncement, spokenName, tapeAnnouncement, wording, type Announcement } from './announcements';
import { chime } from './chime';
import { parseKana } from './kana';
import { LEVEL } from './loudspeaker';
import { gibberish, radioBurst } from './radio';
import { Filter, loudness, samples, through, type Samples } from './sound';

const DOORS: Announcement = { seed: 7, station: 0, line: 'doors' };

const above = (sound: Samples, hz: number): number =>
  loudness(through(sound.slice(), [new Filter('high', hz), new Filter('high', hz), new Filter('high', hz)])) / loudness(sound);

const decibels = (x: number): number => 20 * Math.log10(x);

describe('an announcement', () => {
  it('names the station the board names', () => {
    for (let station = 0; station < 40; station++) {
      const name = stationName(7, station);
      for (const line of ['arrival', 'next'] as const) {
        const said = parseKana(wording({ seed: 7, station, line }).text);
        const heard = said[1]!.phrases[0]!.morae.length;
        expect(heard, name.kana).toBe([...name.kana].length);
        expect(wording({ seed: 7, station, line }).text.split(spokenName(name))).toHaveLength(3);
      }
    }
  });

  it('replays the same for a station and differs at the next', () => {
    expect(guardAnnouncement(DOORS, 0.5)).toEqual(guardAnnouncement(DOORS, 0.5));
    expect(guardAnnouncement({ ...DOORS, station: 1 }, 0.5)).not.toEqual(guardAnnouncement(DOORS, 0.5));
  });

  it('comes out as loud however muffled or worn, and never clips', () => {
    for (const amount of [0, 0.5, 1]) {
      for (const sound of [guardAnnouncement(DOORS, amount), tapeAnnouncement(DOORS, amount)]) {
        expect(Math.abs(decibels(loudness(sound) / LEVEL))).toBeLessThan(2.5);
        expect(sound.every((x) => Math.abs(x) < 0.95)).toBe(true);
        // Silence at both ends, so nothing clicks but the microphone.
        expect(Math.abs(sound[0]!)).toBeLessThan(0.001);
        expect(Math.abs(sound.at(-1)!)).toBeLessThan(0.002);
      }
    }
  });

  it('loses its highs as it is muffled, and the tape keeps more than the microphone', () => {
    const highs = [0, 0.5, 1].map((muffle) => above(guardAnnouncement(DOORS, muffle), 2400));
    expect(highs[1]).toBeLessThan(highs[0]! * 0.8);
    expect(highs[2]).toBeLessThan(highs[1]! * 0.8);
    expect(above(tapeAnnouncement(DOORS, 0), 3500)).toBeGreaterThan(above(guardAnnouncement(DOORS, 0), 3500));
  });
});

describe('the radio', () => {
  it('is a few seconds, the same each time, and never clips', () => {
    for (let i = 0; i < 12; i++) {
      const burst = radioBurst(i);
      expect(burst.length).toBeGreaterThan(samples(2));
      expect(burst.length).toBeLessThan(samples(8.5));
      expect(burst.every((x) => Math.abs(x) < 0.95)).toBe(true);
    }
    expect(radioBurst(3)).toEqual(radioBurst(3));
  });

  it('mumbles what the voice can say', () => {
    for (let i = 0; i < 200; i++) expect(() => parseKana(gibberish(createRandom(i)))).not.toThrow();
  });
});

describe('the chime', () => {
  it('starts and ends in silence and stays within full scale', () => {
    const sound = chime();
    expect(sound[0]).toBe(0);
    expect(Math.abs(sound.at(-1)!)).toBeLessThan(0.001);
    expect(sound.every((x) => Math.abs(x) < 0.9)).toBe(true);
  });
});
