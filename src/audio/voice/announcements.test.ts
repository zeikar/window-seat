import { describe, expect, it } from 'vitest';
import { createRandom } from '../../sim/random';
import { stationName } from '../../world/stationNames';
import { arrivalLine, doorsLine, guardAnnouncement, OPENING_LINE, spokenName, wording, type Announcement } from './announcements';
import { chime } from './chime';
import { deliver } from './delivery';
import { parseKana } from './kana';
import { LEVEL, loudspeaker, MUMBLE } from './loudspeaker';
import { gibberish, radioBurst } from './radio';
import { say } from './say';
import { Filter, loudness, samples, through, type Samples } from './sound';
import { GUARD } from './speakers';
import { VOICE_RATE } from './voice';

const DOORS: Announcement = { seed: 7, station: 0, line: 'doors', doors: 'right' };

const above = (sound: Samples, hz: number): number =>
  loudness(through(sound.slice(), [new Filter('high', hz), new Filter('high', hz), new Filter('high', hz)])) / loudness(sound);

const decibels = (x: number): number => 20 * Math.log10(x);

describe('an announcement', () => {
  it('names the station the board names', () => {
    for (let station = 0; station < 40; station++) {
      const name = stationName(7, station);
      const { text } = wording({ seed: 7, station, line: 'arrival', doors: 'right' });
      const heard = parseKana(text)[1]!.phrases[0]!.morae.length;
      expect(heard, name.kana).toBe([...name.kana].length);
      expect(text.split(spokenName(name))).toHaveLength(3);
    }
  });

  it('tells the side the doors open on, and lets です take the fall of either', () => {
    const name = stationName(7, 0);
    expect(arrivalLine(name, 'left')).toContain("/ひだりがわで'す。");
    expect(arrivalLine(name, 'right')).toContain("/みぎがわで'す。");
    const [left, right] = (['left', 'right'] as const).map((doors) => guardAnnouncement({ seed: 7, station: 0, line: 'arrival', doors }, 0.6));
    expect(left).not.toEqual(right);
  });

  it('half swallows one word, never the name nor the side', () => {
    for (let station = 0; station < 40; station++) {
      for (const line of ['arrival', 'doors'] as const) {
        const lost = parseKana(wording({ seed: 7, station, line, doors: 'right' }).text).flatMap((b) => b.phrases).filter((p) => p.swallowed);
        expect(lost).toHaveLength(1);
      }
      const { text } = wording({ seed: 7, station, line: 'arrival', doors: 'right' });
      expect(text).toMatch(/~(まも'なく|おで'ぐちわ)/);
    }
    expect(doorsLine(1).replace('~', '')).toBe(doorsLine());
  });

  it('keeps it short', () => {
    for (let station = 0; station < 12; station++) {
      expect(guardAnnouncement({ seed: 7, station, line: 'arrival', doors: 'right' }, 0.6).length).toBeLessThan(samples(9));
      expect(guardAnnouncement({ seed: 7, station, line: 'doors', doors: 'right' }, 0.6).length).toBeLessThan(samples(4));
      expect(guardAnnouncement({ seed: 7, station, line: 'opening', doors: 'right' }, 0.6).length).toBeLessThan(samples(2.5));
    }
    expect(OPENING_LINE).toBe("ど'あ/しまりま'す・。");
  });

  it('replays the same for a station and differs at the next', () => {
    expect(guardAnnouncement(DOORS, 0.5)).toEqual(guardAnnouncement(DOORS, 0.5));
    expect(guardAnnouncement({ ...DOORS, station: 1 }, 0.5)).not.toEqual(guardAnnouncement(DOORS, 0.5));
  });

  it('comes out as loud however muffled, and never clips', () => {
    for (const amount of [0, 0.5, 1]) {
      const sound = guardAnnouncement(DOORS, amount);
      expect(Math.abs(decibels(loudness(sound) / LEVEL))).toBeLessThan(2.5);
      expect(sound.every((x) => Math.abs(x) < 0.83)).toBe(true);
      // Silence at both ends, so nothing clicks but the microphone.
      expect(Math.abs(sound[0]!)).toBeLessThan(0.001);
      expect(Math.abs(sound.at(-1)!)).toBeLessThan(0.002);
    }
  });

  it('lets no word fall far behind the others, not even the swallowed one', () => {
    const muffle = 0.6;
    for (let station = 0; station < 12; station++) {
      const { text, variation } = wording({ seed: 7, station, line: 'arrival', doors: 'right' });
      const breaths = parseKana(text);
      const { beats } = deliver(breaths, GUARD.delivery, variation);
      const voice = say(text, GUARD, { variation, mumble: MUMBLE * muffle });
      const heard = through(loudspeaker(voice, { muffle, variation, rolling: true }), [new Filter('high', 700)]);
      // The microphone opens a little before he speaks: as long as the click and the line take.
      const before = createRandom(variation).range(0.2, 0.5);
      let k = 0;
      const words = breaths.flatMap((b) => b.phrases).map(({ morae }) => {
        const [from, to] = [beats[k]!.start, beats[(k += morae.length) - 1]!.end].map((t) => Math.round((before + t) * VOICE_RATE));
        const word = heard.subarray(from!, to!);
        return decibels(Math.sqrt(word.reduce((sum, x) => sum + x * x, 0) / word.length));
      });
      expect(Math.max(...words) - Math.min(...words), text).toBeLessThan(5);
    }
  });

  it('starts with a chime as loud as he is', () => {
    const { length } = chime();
    const before = guardAnnouncement({ seed: 7, station: 0, line: 'arrival', doors: 'right' }, 0.6).slice(0, length - samples(0.5));
    expect(Math.abs(decibels(loudness(before) / LEVEL))).toBeLessThan(3);
  });

  it('loses its highs as it is muffled', () => {
    const highs = [0, 0.5, 1].map((muffle) => above(guardAnnouncement(DOORS, muffle), 2400));
    expect(highs[1]).toBeLessThan(highs[0]! * 0.8);
    expect(highs[2]).toBeLessThan(highs[1]! * 0.8);
  });
});

describe('the radio', () => {
  it('is a few seconds, the same each time, and never clips', () => {
    for (let i = 0; i < 12; i++) {
      const burst = radioBurst(i);
      expect(burst.length).toBeGreaterThan(samples(2));
      expect(burst.length).toBeLessThan(samples(8.5));
      expect(burst.every((x) => Math.abs(x) < 0.83)).toBe(true);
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
