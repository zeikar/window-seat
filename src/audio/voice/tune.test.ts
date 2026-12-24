import { describe, expect, it } from 'vitest';
import { allStationNames, type StationName } from '../../world/stationNames';
import { arrivalLine, doorsLine, spokenName } from './announcements';
import { deliver } from './delivery';
import { parseKana } from './kana';
import { nameAccent } from './nameAccent';
import { GUARD } from './speakers';
import { drawTracks, FRAME_S } from './tracks';

const named = (kanji: string, kana: string): StationName => ({ kanji, kana, romaji: '' });

/** The planned pitch of each mora of `text` in the middle of its vowel, in semitones. */
function heights(text: string): number[] {
  const utterance = deliver(parseKana(text), GUARD.delivery, 3);
  const { pitch } = drawTracks(utterance, GUARD, 0);
  return utterance.beats.map((b) => 12 * Math.log2(pitch[Math.round((b.vowel + b.end) / 2 / FRAME_S)]!));
}

describe("a name's accent", () => {
  it.each([
    ['横浜', 'よこはま', 0], ['山田', 'やまだ', 0], ['桜島', 'さくらじま', 0], ['堀江', 'ほりえ', 0], ['福岡', 'ふくおか', 2],
    ['長崎', 'ながさき', 2], ['新橋', 'しんばし', 1], ['飯田橋', 'いいだばし', 3],
    ['千駄ヶ谷', 'せんだがや', 3], ['神楽坂', 'かぐらざか', 3], ['松平', 'まつだいら', 3], ['成田', 'なりた', 1],
  ] as [string, string, number][])('falls where Tokyo lets it: %s', (kanji, kana, accent) => {
    expect(nameAccent(named(kanji, kana))).toBe(accent);
  });

  it('is never on a kana that cannot carry it', () => {
    for (const name of allStationNames()) {
      const accent = nameAccent(name);
      expect(accent).toBeLessThan([...name.kana].length);
      expect(name.kana[accent - 1], name.kanji).not.toBe('ん');
      expect(parseKana(`${spokenName(name)}、`)[0]!.phrases[0]!.accent, name.kanji).toBe(accent);
    }
  });

  it('leaves the fall to です when the name has none', () => {
    expect(arrivalLine(named('松山', 'まつやま'), 'right')).toContain("まつやまで'す。");
    expect(arrivalLine(named('松橋', 'まつばし'), 'right')).toContain("まつ'ばしです。");
  });
});

describe('the melody', () => {
  it('climbs after the first mora and falls after the accent', () => {
    const [ma, mo, , ku] = heights("まも'なく、");
    expect(mo! - ma!).toBeGreaterThan(2);
    expect(mo! - ku!).toBeGreaterThan(4);
    const [ni, shi, no, da, i] = heights('にしのだな、');
    expect(shi! - ni!).toBeGreaterThan(2);
    expect(Math.abs(no! - shi!)).toBeLessThan(1.5);
    expect(Math.abs(da! - no!)).toBeLessThan(2);
    expect(da! - i!).toBeGreaterThan(1);
  });

  it('sinks through the doors line without climbing anew on ください', () => {
    const pitch = heights(doorsLine());
    const [doors, shut, mind, please] = [pitch.slice(0, 2), pitch.slice(2, 6), pitch.slice(7, 11), pitch.slice(11)].map((p) => Math.max(...p));
    expect(doors! - shut!).toBeGreaterThan(0.5);
    expect(shut! - mind!).toBeGreaterThan(0.5);
    expect(mind! - please!).toBeGreaterThan(0.5);
    const [ku, , sa, i] = pitch.slice(11);
    expect(sa! - ku!).toBeLessThan(0.5);
    expect(ku! - i!).toBeGreaterThan(1);
  });

  it('starts the second name lower than the first, and the next sentence high again', () => {
    const pitch = heights("にしの'だい、にしの'だいです。にしの'だい、");
    expect(pitch[1]! - pitch[6]!).toBeGreaterThan(0.4);
    expect(pitch[13]! - pitch[6]!).toBeGreaterThan(0.4);
  });
});
