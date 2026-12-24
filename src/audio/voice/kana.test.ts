import { describe, expect, it } from 'vitest';
import { allStationNames } from '../../world/stationNames';
import { spokenName } from './announcements';
import { parseKana, type Mora } from './kana';

const spell = (m: Mora): string =>
  m.kind === 'nasal' ? 'N' : m.kind === 'stop' ? 'Q' : `${m.consonant ?? ''}${m.palatal ? 'y' : ''}${m.vowel}${m.long ? ':' : ''}${m.devoiced ? '*' : ''}`;
const spelled = (text: string): string =>
  parseKana(text).map((b) => b.phrases.map((p) => p.morae.map(spell).join(' ')).join(' / ')).join(' | ');

describe('kana', () => {
  it('become morae, with ん, っ, small kana and long vowels', () => {
    expect(spelled('まもなく、')).toBe('ma mo na ku');
    expect(spelled('きょう。')).toBe('kyo o:');
    expect(spelled('きっぱ/しんごう。')).toBe('ki* Q pa / shi N go o:');
    expect(spelled('おおの、ていしゃ。')).toBe('o o: no | te e: sha');
    expect(spelled('こ|うら、こーら。')).toBe('ko u ra | ko o: ra');
  });

  it('whisper i and u between voiceless consonants and at the end of a sentence, never twice running', () => {
    expect(spelled("きたはま、きたはまで'す。")).toBe('ki* ta ha ma | ki* ta ha ma de su*');
    expect(spelled('まもなく、')).not.toContain('*');
    expect(spelled('みぎ。')).not.toContain('*');
    expect(spelled('つきした。')).toBe('tsu* ki shi* ta');
  });

  it('carry the fall of the pitch', () => {
    const [breath] = parseKana("ど'あが/しまりま'す。");
    expect(breath!.phrases.map((p) => p.accent)).toEqual([1, 4]);
    expect(breath!.end).toBe('sentence');
    expect(parseKana('つぎ、')[0]).toMatchObject({ end: 'phrase', phrases: [{ accent: 0 }] });
  });

  it('carry a word that stays low, a swallowed one too, and an end cut short', () => {
    const [breath, next] = parseKana("~_ど'あ/しまりま'す・。つぎ。");
    expect(breath!.phrases.map((p) => [p.low, p.swallowed, p.accent])).toEqual([[true, true, 1], [false, false, 4]]);
    expect([breath!.short, next!.short]).toEqual([true, false]);
    expect(breath!.phrases[1]!.morae).toEqual(parseKana("しまりま'す。")[0]!.phrases[0]!.morae);
  });

  it('refuse anything else', () => {
    expect(() => parseKana('西の台')).toThrow(RangeError);
    expect(() => parseKana('ドア')).toThrow(RangeError);
    expect(() => parseKana('あ//い')).toThrow(RangeError);
  });

  it('read every station name there can be, one mora a kana', () => {
    for (const name of allStationNames()) {
      const [breath] = parseKana(spokenName(name));
      expect(breath!.phrases[0]!.morae.length, name.kana).toBe([...name.kana].length);
    }
  });
});
