import { describe, expect, it } from 'vitest';
import {
  DESIGNATED_CITIES,
  FAMOUS_STATIONS,
  isRealPlace,
  PREFECTURAL_CAPITALS,
  PREFECTURES,
  REAL_PLACE_NAMES,
} from './realPlaces';
import {
  allStationNames,
  composeStationName,
  hepburn,
  LINKERS,
  nameParts,
  PREFIXES,
  STATION_NAME_CHARACTERS,
  stationName,
  SUFFIXES,
  UNVOICED_PAIRS,
} from './stationNames';

const SEEDS = [0, 1, 2024, 0xdeadbeef];
const IDS = 10_000;

/** The parts a name was built from: a prefix, an optional linker and a suffix. */
function decompose(kanji: string): { prefix: number; linker: number; suffix: number } | null {
  for (const [p, prefix] of PREFIXES.entries()) {
    if (!kanji.startsWith(prefix.kanji)) continue;
    const rest = kanji.slice(prefix.kanji.length);
    for (const [s, suffix] of SUFFIXES.entries()) {
      if (rest === suffix.kanji) return { prefix: p, linker: -1, suffix: s };
      for (const [l, linker] of LINKERS.entries()) {
        if (rest === linker.kanji + suffix.kanji) return { prefix: p, linker: l, suffix: s };
      }
    }
  }
  return null;
}

describe('stationName', () => {
  it('is deterministic per (seed, id)', () => {
    for (const seed of SEEDS) {
      for (const id of [0, 1, 2, 17, 999, -3, 2 ** 40]) {
        expect(stationName(seed, id)).toEqual(stationName(seed, id));
      }
    }
  });

  it('pins golden names for seed 1', () => {
    expect(stationName(1, 5)).toEqual({ kanji: '藤尾', kana: 'ふじお', romaji: 'Fujio' });
    // Voiced after the prefix: 田 た → だ.
    expect(stationName(1, 1)).toEqual({ kanji: '春田', kana: 'はるだ', romaji: 'Haruda' });
    // An unvoiced pair: 藤島 stays ふじしま.
    expect(stationName(1, 8)).toEqual({ kanji: '藤島', kana: 'ふじしま', romaji: 'Fujishima' });
  });

  it('gives any three stations in a row different names, so that a board shows three (#279)', () => {
    for (const seed of SEEDS) {
      const names = Array.from({ length: IDS }, (_, i) => stationName(seed, i - 100).kanji);
      names.forEach((name, i) => {
        if (i > 0) expect(name, `seed ${seed}, stations ${i - 101} and ${i - 100}`).not.toBe(names[i - 1]);
        if (i > 1) expect(name, `seed ${seed}, stations ${i - 102} and ${i - 100}`).not.toBe(names[i - 2]);
      });
    }
    // Where it was seen: 鷺ヶ尾 between two 赤島. Only the first of the two has another name for it.
    expect([2, 3, 4, 5, 6].map((id) => stationName(1954612792, id).kanji)).toEqual(['花岡', '西瀬', '鷺ヶ尾', '赤島', '白ノ平']);
  });

  it('varies along the line and between seeds', () => {
    const line = new Set(Array.from({ length: 200 }, (_, id) => stationName(7, id).kanji));
    expect(line.size).toBeGreaterThan(150);
    const firsts = new Set(SEEDS.map((seed) => stationName(seed, 0).kanji));
    expect(firsts.size).toBeGreaterThan(1);
  });

  it('builds kana and romaji from the kanji parts', () => {
    for (let id = 0; id < 2000; id++) {
      const name = stationName(42, id);
      const parts = decompose(name.kanji);
      expect(parts, name.kanji).not.toBeNull();
      if (!parts) continue;
      const prefix = PREFIXES[parts.prefix];
      const linker = LINKERS[parts.linker];
      const suffix = SUFFIXES[parts.suffix];
      if (!prefix || !suffix) throw new Error(name.kanji);
      // The place element voices directly after the prefix, unless the pair is an exception.
      const voice = !linker && suffix.voiced !== undefined && !UNVOICED_PAIRS.has(prefix.kanji + suffix.kanji);
      const reading = voice ? suffix.voiced : suffix.kana;
      expect(name.kana).toBe(prefix.kana + (linker?.kana ?? '') + reading);
      expect(name).toEqual(composeStationName(nameParts(prefix, linker, suffix)));
    }
  });

  it('uses every character of every name over 10,000 ids from STATION_NAME_CHARACTERS', () => {
    const allowed = new Set(STATION_NAME_CHARACTERS);
    for (const seed of SEEDS) {
      for (let id = 0; id < IDS; id++) {
        const { kanji, kana, romaji } = stationName(seed, id);
        for (const c of kanji + kana + romaji) expect(allowed.has(c), `${c} in ${kanji} ${romaji}`).toBe(true);
      }
    }
  });

  it('never puts ノ before 野', () => {
    expect(allStationNames().filter((n) => n.kanji.includes('ノ野'))).toEqual([]);
    for (let id = 0; id < IDS; id++) expect(stationName(3, id).kanji).not.toContain('ノ野');
  });

  it('rejects a seed or id out of range', () => {
    expect(() => stationName(-1, 0)).toThrow(RangeError);
    expect(() => stationName(1, 0.5)).toThrow(RangeError);
    expect(() => stationName(1, Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

describe('real places', () => {
  it('lists the 47 prefectures, the 20 designated cities and a few dozen famous stations', () => {
    expect(new Set(PREFECTURES).size).toBe(47);
    expect(new Set(PREFECTURAL_CAPITALS).size).toBe(47);
    expect(new Set(DESIGNATED_CITIES).size).toBe(20);
    expect(FAMOUS_STATIONS.length).toBeGreaterThanOrEqual(36);
    expect(isRealPlace('横浜')).toBe(true);
    expect(isRealPlace('新宿')).toBe(true);
    expect(isRealPlace('北海道')).toBe(true);
    // Real places the parts can spell with their real reading.
    for (const kanji of ['松江', '大森', '青山', '月島', '鶴橋', '霧島', '北浜', '東山', '鶴岡', '長谷', '鶴ヶ島', '稲沢', '大川', '高坂']) {
      expect(isRealPlace(kanji), kanji).toBe(true);
    }
  });

  it('holds real names the parts can spell, so the re-roll is exercised', () => {
    const spellable = [...REAL_PLACE_NAMES].filter((kanji) => decompose(kanji) !== null);
    expect(spellable).toEqual(expect.arrayContaining(['長崎', '石川', '上野', '中野', '松山', '長野', '広島']));
  });

  it('never names a station after one, over 10,000 ids', () => {
    for (const seed of SEEDS) {
      for (let id = 0; id < IDS; id++) {
        const { kanji } = stationName(seed, id);
        expect(isRealPlace(kanji), `seed ${seed}, station ${id}: ${kanji}`).toBe(false);
      }
    }
  });

  it('leaves them out of every name the generator can return', () => {
    const names = allStationNames();
    expect(names.length).toBeGreaterThan(1000);
    expect(names.filter((name) => isRealPlace(name.kanji))).toEqual([]);
  });
});

describe('STATION_NAME_CHARACTERS', () => {
  it('is exactly the characters of the names the generator can return, sorted and unique', () => {
    const chars = [...STATION_NAME_CHARACTERS];
    expect(new Set(chars).size).toBe(chars.length);
    const codes = chars.map((c) => c.codePointAt(0) ?? 0);
    expect(codes).toEqual([...codes].sort((a, b) => a - b));
    const used = new Set(allStationNames().flatMap((n) => [...n.kanji, ...n.kana, ...n.romaji]));
    expect(new Set(chars)).toEqual(used);
  });

  it('holds the kanji parts, their hiragana and the Hepburn letters', () => {
    for (const c of ['浜', '谷', '原', '川', '坂', '野', 'ノ', 'ヶ', 'は', 'ま', 'H', 'h', 'Ō', 'ū', "'"]) {
      expect(STATION_NAME_CHARACTERS).toContain(c);
    }
    // 大 only starts a name, so its long o is always capital.
    expect(STATION_NAME_CHARACTERS).not.toContain('ō');
    expect(STATION_NAME_CHARACTERS).not.toContain(' ');
  });
});

describe('hepburn', () => {
  it('writes modified Hepburn', () => {
    const cases: Array<[string, string]> = [
      ['はま', 'hama'],
      ['しもつき', 'shimotsuki'],
      ['ふじ', 'fuji'],
      ['ちかい', 'chikai'],
      ['おお', 'ō'],
      ['ゆう', 'yū'],
      ['こうら', 'kōra'],
      ['きょう', 'kyō'],
      ['しゃ', 'sha'],
      ['ちゅう', 'chū'],
      ['じょ', 'jo'],
      ['みっか', 'mikka'],
      ['まっちゃ', 'matcha'],
      ['しんや', "shin'ya"],
      ['たんい', "tan'i"],
      ['しんばし', 'shinbashi'],
      ['えい', 'ei'],
    ];
    for (const [kana, romaji] of cases) expect(hepburn(kana), kana).toBe(romaji);
    expect(() => hepburn('カ')).toThrow(RangeError);
  });

  it('voices the place element directly after a prefix (rendaku), not after a linker', () => {
    const name = (prefix: string, linker: string, suffix: string) => {
      const p = PREFIXES.find((x) => x.kanji === prefix);
      const l = LINKERS.find((x) => x.kanji === linker);
      const s = SUFFIXES.find((x) => x.kanji === suffix);
      if (!p || !s) throw new Error(prefix + suffix);
      return composeStationName(nameParts(p, l, s));
    };
    const cases: Array<[string, string, string, string, string]> = [
      ['中', '', '川', 'なかがわ', 'Nakagawa'],
      ['桜', '', '島', 'さくらじま', 'Sakurajima'],
      ['松', '', '田', 'まつだ', 'Matsuda'],
      ['石', '', '橋', 'いしばし', 'Ishibashi'],
      ['北', '', '沢', 'きたざわ', 'Kitazawa'],
      ['松', '', '崎', 'まつざき', 'Matsuzaki'],
      ['桜', '', '坂', 'さくらざか', 'Sakurazaka'],
      ['小', '', '平', 'こだいら', 'Kodaira'],
      ['新', 'ヶ', '島', 'しんがしま', 'Shingashima'],
      ['鶴', 'ノ', '川', 'つるのかわ', 'Tsurunokawa'],
      ['高', '', '橋', 'たかはし', 'Takahashi'],
      ['大', '', '川', 'おおかわ', 'Ōkawa'],
      ['西', '', '川', 'にしかわ', 'Nishikawa'],
      ['藤', '', '田', 'ふじた', 'Fujita'],
      ['北', '', '浜', 'きたはま', 'Kitahama'],
      ['深', '', '谷', 'ふかや', 'Fukaya'],
    ];
    for (const [prefix, linker, suffix, kana, romaji] of cases) {
      expect(name(prefix, linker, suffix), prefix + linker + suffix).toEqual({ kanji: prefix + linker + suffix, kana, romaji });
    }
  });

  it('joins parts without merging vowels across them, with n\' after ん', () => {
    const p = (kanji: string, kana: string) => ({ kanji, kana });
    expect(composeStationName([p('小', 'こ'), p('浦', 'うら')]).romaji).toBe('Koura');
    expect(composeStationName([p('大', 'おお'), p('原', 'はら')]).romaji).toBe('Ōhara');
    expect(composeStationName([p('新', 'しん'), p('浦', 'うら')]).romaji).toBe("Shin'ura");
    expect(composeStationName([p('新', 'しん'), p('谷', 'や')]).romaji).toBe("Shin'ya");
    expect(composeStationName([p('新', 'しん'), p('ヶ', 'が'), p('浜', 'はま')])).toEqual({
      kanji: '新ヶ浜',
      kana: 'しんがはま',
      romaji: 'Shingahama',
    });
  });
});
