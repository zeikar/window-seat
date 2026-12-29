import { assertSeed, hash } from '../sim/random';
import { isRealPlace } from './realPlaces';

/*
 * Fictional station names (PLAN §6 "Stations"). A name is a prefix part, an optional linker
 * (ノ or ヶ, as in many real names) and a place element such as 浜, 谷, 原, 川, 坂 or 野. Each part
 * carries its hiragana reading, so the board's reading and romaji follow the kanji. Romaji is
 * modified Hepburn: macrons for long o and u (おお, おう, うう), and an apostrophe after ん before a
 * vowel or y.
 *
 * A name is a pure function of (seed, station id). Names that match a prominent real place
 * (`realPlaces.ts`) are re-rolled deterministically, and no station shares its name with the two before
 * it or the two after: a board shows the names either side of it as well. `STATION_NAME_CHARACTERS` is exactly the set of characters the generator can produce;
 * the Japanese font subset is built from it (scripts/subset-font.ts).
 */

/** A kanji (or kana) part of a name with its hiragana reading. */
export interface NamePart {
  readonly kanji: string;
  readonly kana: string;
  /**
   * A place element's voiced (rendaku) reading, used when it directly follows a prefix:
   * 川 かわ → 中川 なかがわ. After ノ or ヶ it keeps `kana` (鶴ヶ島 つるがしま).
   */
  readonly voiced?: string;
}

/** A station name as the board shows it: kanji, the hiragana reading and Hepburn romaji. */
export interface StationName {
  readonly kanji: string;
  readonly kana: string;
  readonly romaji: string;
}

const part = (kanji: string, kana: string, voiced?: string): NamePart =>
  voiced === undefined ? { kanji, kana } : { kanji, kana, voiced };

/** First parts: directions, sizes, trees, flowers, birds, weather and the seasons. */
export const PREFIXES: readonly NamePart[] = [
  part('北', 'きた'), part('南', 'みなみ'), part('東', 'ひがし'), part('西', 'にし'),
  part('上', 'かみ'), part('下', 'しも'), part('中', 'なか'), part('大', 'おお'),
  part('小', 'こ'), part('高', 'たか'), part('長', 'なが'), part('広', 'ひろ'),
  part('深', 'ふか'), part('早', 'はや'), part('古', 'ふる'), part('新', 'しん'),
  part('本', 'もと'), part('天', 'てん'), part('白', 'しら'), part('青', 'あお'),
  part('赤', 'あか'), part('黒', 'くろ'), part('石', 'いし'), part('岩', 'いわ'),
  part('松', 'まつ'), part('竹', 'たけ'), part('杉', 'すぎ'), part('柳', 'やなぎ'),
  part('桜', 'さくら'), part('梅', 'うめ'), part('桃', 'もも'), part('栗', 'くり'),
  part('柿', 'かき'), part('藤', 'ふじ'), part('萩', 'はぎ'), part('花', 'はな'),
  part('稲', 'いな'), part('麦', 'むぎ'), part('若', 'わか'), part('宮', 'みや'),
  part('鶴', 'つる'), part('亀', 'かめ'), part('鷺', 'さぎ'), part('燕', 'つばめ'),
  part('鹿', 'しか'), part('蛍', 'ほたる'), part('霧', 'きり'), part('雲', 'くも'),
  part('星', 'ほし'), part('月', 'つき'), part('朝', 'あさ'), part('夕', 'ゆう'),
  part('春', 'はる'), part('秋', 'あき'),
];

/** Optional middle parts, read の and が. */
export const LINKERS: readonly NamePart[] = [part('ノ', 'の'), part('ヶ', 'が')];

/**
 * Place elements: the last part of every name. Those that usually voice after a prefix carry
 * their voiced reading (川 がわ, 島 じま, 田 だ, 沢 ざわ, 崎 ざき, 橋 ばし, 坂 ざか, 平 だいら). 谷
 * reads や in either place (深谷, 市ヶ谷), and 原 is left unvoiced, as it more often is.
 */
export const SUFFIXES: readonly NamePart[] = [
  part('浜', 'はま'), part('谷', 'や'), part('原', 'はら'), part('川', 'かわ', 'がわ'),
  part('坂', 'さか', 'ざか'), part('野', 'の'), part('田', 'た', 'だ'), part('沢', 'さわ', 'ざわ'),
  part('崎', 'さき', 'ざき'), part('浦', 'うら'), part('台', 'だい'), part('岡', 'おか'),
  part('山', 'やま'), part('橋', 'はし', 'ばし'), part('島', 'しま', 'じま'), part('里', 'さと'),
  part('森', 'もり'), part('瀬', 'せ'), part('江', 'え'), part('平', 'ひら', 'だいら'),
  part('尾', 'お'),
];

/**
 * Prefix and place-element pairs that keep the unvoiced reading although the element usually
 * voices, as the common real names with these spellings do (高橋 たかはし, 大川 おおかわ).
 */
export const UNVOICED_PAIRS: ReadonlySet<string> = new Set([
  '高橋', '大川', '大沢', '長沢', '黒沢', '岩崎', '高坂', '大平', '広田', '岩田', '早田',
  '西川', '東川', '南川', '新川', '松川', '星川', '下川', '藤田', '古田', '栗田', '鶴田',
  '藤島', '黒島', '大橋', '古橋', '早坂', '長坂', '黒坂', '宮坂', '柳沢', '鶴崎',
]);

/**
 * The parts of a name, with the place element's reading resolved: voiced when it directly
 * follows the prefix (unless the pair is in UNVOICED_PAIRS), plain after a linker.
 */
export function nameParts(prefix: NamePart, linker: NamePart | undefined, suffix: NamePart): NamePart[] {
  if (linker !== undefined) return [prefix, linker, part(suffix.kanji, suffix.kana)];
  const voice = suffix.voiced !== undefined && !UNVOICED_PAIRS.has(prefix.kanji + suffix.kanji);
  return [prefix, part(suffix.kanji, voice ? (suffix.voiced ?? suffix.kana) : suffix.kana)];
}

/** Out of every eight names, one takes ノ and one takes ヶ; the rest have no linker. */
const LINKER_SLOTS = 8;
/** Hash salt of the name stream; attempt k uses salt + k. */
const NAME_SALT = 0x5717;
/** Hashed attempts before the deterministic scan over every combination. */
const HASHED_ATTEMPTS = 32;

// Hiragana to modified Hepburn. Small ゃ ゅ ょ combine with the i-row before them.
const MONOGRAPHS: Readonly<Record<string, string>> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', を: 'o', ん: 'n',
};
const SMALL_Y: Readonly<Record<string, string>> = { ゃ: 'a', ゅ: 'u', ょ: 'o' };
const MACRON: Readonly<Record<string, string>> = { o: 'ō', u: 'ū' };

/**
 * Modified Hepburn romaji (lower case) for one part's hiragana reading: digraphs (きょ kyo,
 * しゃ sha, ちゅ chu, じょ jo), っ doubling the next consonant (っち tch), ん before a vowel or y as
 * n', and long o and u written with a macron (おお, おう → ō; うう → ū). Throws on any character
 * outside hiragana.
 */
export function hepburn(kana: string): string {
  const chars = [...kana];
  const syllables: string[] = [];
  let double = false;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? '';
    if (c === 'っ') {
      double = true;
      continue;
    }
    let syllable = MONOGRAPHS[c];
    if (syllable === undefined) throw new RangeError(`not a hiragana reading: ${kana}`);
    const small = SMALL_Y[chars[i + 1] ?? ''];
    if (small !== undefined && syllable.endsWith('i') && syllable.length > 1) {
      // き + ょ → kyo; し, ち, じ drop the y: sho, cho, jo.
      const stem = syllable.slice(0, -1);
      syllable = (/(?:sh|ch|j)$/.test(stem) ? stem : stem + 'y') + small;
      i++;
    }
    if (double) {
      syllable = (syllable.startsWith('ch') ? 't' : syllable[0]) + syllable;
      double = false;
    }
    syllables.push(syllable);
  }
  let out = '';
  for (let i = 0; i < syllables.length; i++) {
    const s = syllables[i] ?? '';
    const last = out.at(-1) ?? '';
    if ((s === 'u' && (last === 'o' || last === 'u')) || (s === 'o' && last === 'o')) {
      out = out.slice(0, -1) + (MACRON[last] ?? last);
    } else if (last === 'n' && syllables[i - 1] === 'n' && /^[aiueoy]/.test(s)) {
      out += "'" + s;
    } else {
      out += s;
    }
  }
  return out;
}

/**
 * The board name for parts joined in order. Kanji and kana are the parts' concatenation;
 * romaji is each part's Hepburn joined (an apostrophe after a final ん before a vowel or y, so
 * 新浦 is Shin'ura), with the first letter capitalised. Long vowels are only merged within a
 * part, never across a join (小浦 is Koura, not Kōra).
 */
export function composeStationName(parts: readonly NamePart[]): StationName {
  let romaji = '';
  parts.forEach((p, i) => {
    const r = hepburn(p.kana);
    if (i > 0 && parts[i - 1]?.kana.endsWith('ん') && /^[aiueoāīūēōy]/.test(r)) romaji += "'";
    romaji += r;
  });
  return {
    kanji: parts.map((p) => p.kanji).join(''),
    kana: parts.map((p) => p.kana).join(''),
    romaji: romaji.charAt(0).toUpperCase() + romaji.slice(1),
  };
}

/** Number of (prefix, linker slot, suffix) combinations a candidate index addresses. */
const COMBINATIONS = PREFIXES.length * LINKER_SLOTS * SUFFIXES.length;

/** The parts of combination `index` in [0, COMBINATIONS). */
function partsOf(index: number): NamePart[] {
  const prefix = PREFIXES[index % PREFIXES.length];
  const rest = Math.floor(index / PREFIXES.length);
  const suffix = SUFFIXES[rest % SUFFIXES.length];
  const slot = Math.floor(rest / SUFFIXES.length);
  if (prefix === undefined || suffix === undefined) throw new RangeError(`no combination ${index}`);
  const linker = LINKERS[slot];
  // No ノ before 野: のの reads badly, so that slot gives the plain name.
  return nameParts(prefix, linker?.kanji === 'ノ' && suffix.kanji === '野' ? undefined : linker, suffix);
}

/**
 * The first name in (seed, id)'s candidate stream that is not a real place and not in
 * `avoid`. The stream is hashed attempts, then a scan over every combination, so it always
 * ends (the parts can spell far more names than the denylist and `avoid` hold).
 */
function firstName(seed: number, id: number, avoid: readonly string[]): StationName {
  const accept = (index: number): StationName | null => {
    const name = composeStationName(partsOf(index));
    return isRealPlace(name.kanji) || avoid.includes(name.kanji) ? null : name;
  };
  let index = 0;
  for (let attempt = 0; attempt < HASHED_ATTEMPTS; attempt++) {
    index = hash(seed, id, NAME_SALT + attempt) % COMBINATIONS;
    const name = accept(index);
    if (name) return name;
  }
  for (let step = 1; step <= COMBINATIONS; step++) {
    const name = accept((index + step) % COMBINATIONS);
    if (name) return name;
  }
  throw new Error('no station name is left after the denylist');
}

/** The stations (offsets of their ids) whose names a station leaves alone, by its id modulo 4. */
const LEAVES = [[], [-1, 1], [-2, 2], [-2, -1, 1, 2]] as const;

/**
 * The name of station `stationId` (any safe integer) on the line of `seed`. Deterministic.
 * Any three stations in a row have different names, without a chain of lookups along the line: of every
 * four, one takes the first acceptable name of its own stream, and the others also skip the names of the stations
 * up to two away that choose before them: first the other even id, then the odd ids, one after the other. (The
 * even ids first, for they always did: a name has changed only where it stood two stations on as well, #279.)
 */
export function stationName(seed: number, stationId: number): StationName {
  assertSeed(seed);
  if (!Number.isSafeInteger(stationId)) throw new RangeError(`station id must be a safe integer: ${stationId}`);
  const turn = ((stationId % 4) + 4) % 4;
  return firstName(seed, stationId, LEAVES[turn]!.map((away) => stationName(seed, stationId + away).kanji));
}

/** Every name the generator can return: each combination of parts that is not a real place. */
export function allStationNames(): StationName[] {
  const names = new Map<string, StationName>();
  for (let index = 0; index < COMBINATIONS; index++) {
    const slot = Math.floor(index / (PREFIXES.length * SUFFIXES.length));
    // Slots past the linkers repeat the plain name; count each name once.
    if (slot > LINKERS.length) continue;
    const name = composeStationName(partsOf(index));
    if (!isRealPlace(name.kanji)) names.set(name.kanji, name);
  }
  return [...names.values()];
}

/**
 * Exactly the characters the generator can produce, in kanji, kana and romaji, sorted by code
 * point. Station boards draw Japanese text only through the font subset built from this set.
 */
export const STATION_NAME_CHARACTERS: string = [
  ...new Set(allStationNames().flatMap((name) => [...name.kanji, ...name.kana, ...name.romaji])),
]
  .sort((a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0))
  .join('');
