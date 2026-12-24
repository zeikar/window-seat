import { hepburn } from '../../world/stationNames';

/*
 * What the crew say, as written in announcements.ts: hiragana as it is spoken (the particle は as
 * わ), with a few marks for the tune.
 *
 *   、  a phrase ends, drawn out, and a breath is taken
 *   。  a sentence ends
 *   /   the next word starts, without a breath
 *   '   the pitch falls after the kana before it; a word without one stays high
 *   ~   the word is half swallowed (at its start)
 *   _   the word stays low, in the wake of the one before it (at its start)
 *   ・  the sentence's last syllable is cut short, not drawn out (before its 。)
 *   |   the vowels either side stay apart (こ|うら, not こーら)
 */

export type Vowel = 'a' | 'i' | 'u' | 'e' | 'o';
export type Consonant =
  | 'k' | 's' | 'sh' | 't' | 'ch' | 'ts' | 'n' | 'h' | 'f' | 'm' | 'y' | 'r' | 'w'
  | 'g' | 'z' | 'j' | 'd' | 'b' | 'p';

/** One beat of Japanese. */
export interface Mora {
  /** A consonant and a vowel, or either without the other; the moraic nasal ん; the small っ. */
  readonly kind: 'plain' | 'nasal' | 'stop';
  readonly consonant: Consonant | null;
  /** The consonant is said with the tongue raised, as in きゃ. */
  readonly palatal: boolean;
  /** Null for ん and っ. */
  readonly vowel: Vowel | null;
  /** The vowel only lengthens the one before it. */
  readonly long: boolean;
  /** The vowel is whispered: i or u between voiceless consonants, or at a sentence's end. */
  readonly devoiced: boolean;
}

/** A word or two said with one rise and at most one fall. */
export interface AccentPhrase {
  readonly morae: readonly Mora[];
  /** The mora after which the pitch falls, from 1, or 0 for none. */
  readonly accent: number;
  /** Said as if it hardly mattered. */
  readonly swallowed: boolean;
  /** Said without a rise of its own. */
  readonly low: boolean;
}

/** What is said in one breath. */
export interface Breath {
  readonly phrases: readonly AccentPhrase[];
  readonly end: 'phrase' | 'sentence';
  /** Its last syllable is cut short. */
  readonly short: boolean;
}

const VOICELESS: ReadonlySet<string> = new Set(['k', 's', 'sh', 't', 'ch', 'ts', 'h', 'f', 'p']);
const SMALL = /[ゃゅょ]/;

/** The breaths of a line of kana. Throws on anything but hiragana, ー and the marks above. */
export function parseKana(text: string): Breath[] {
  const breaths: Breath[] = [];
  for (const [, words = '', stop = ''] of text.matchAll(/([^、。]*)([、。]|$)/g)) {
    if (words === '') continue;
    const end = stop === '、' ? 'phrase' : 'sentence';
    const short = words.endsWith('・');
    breaths.push({ phrases: devoice((short ? words.slice(0, -1) : words).split('/').map(parsePhrase), end), end, short });
  }
  return breaths;
}

function parsePhrase(text: string): AccentPhrase {
  const morae: Mora[] = [];
  let accent = 0;
  let apart = false;
  const [marks] = /^[~_]*/.exec(text)!;
  const chars = [...text.slice(marks.length)];
  for (let i = 0; i < chars.length; i++) {
    let kana = chars[i]!;
    if (kana === "'") {
      accent = morae.length;
      continue;
    }
    if (kana === '|') {
      apart = true;
      continue;
    }
    if (SMALL.test(chars[i + 1] ?? '')) kana += chars[++i]!;
    morae.push(parseMora(kana, apart ? null : (morae.at(-1)?.vowel ?? null)));
    apart = false;
  }
  if (morae.length === 0) throw new RangeError(`an empty phrase: ${text}`);
  return { morae, accent, swallowed: marks.includes('~'), low: marks.includes('_') };
}

function parseMora(kana: string, before: Vowel | null): Mora {
  const base = { consonant: null, palatal: false, vowel: null, long: false, devoiced: false } as const;
  if (kana === 'っ') return { ...base, kind: 'stop' };
  if (kana === 'ん') return { ...base, kind: 'nasal' };
  if (kana === 'ー') {
    if (before === null) throw new RangeError('ー follows no vowel');
    return { ...base, kind: 'plain', vowel: before, long: true };
  }
  const romaji = hepburn(kana);
  const vowel = romaji.at(-1) as Vowel;
  const onset = romaji.slice(0, -1);
  if (onset === '') {
    // おう and えい are long vowels, as おお and ええ are.
    const drawn = (vowel === 'u' && before === 'o') || (vowel === 'i' && before === 'e') ? before : vowel;
    return { ...base, kind: 'plain', vowel: drawn, long: drawn === before };
  }
  const palatal = onset.length > 1 && onset.endsWith('y');
  return { ...base, kind: 'plain', consonant: (palatal ? onset.slice(0, -1) : onset) as Consonant, palatal, vowel };
}

/** Whispers i and u where Japanese does, never two in a row. */
function devoice(phrases: readonly AccentPhrase[], end: Breath['end']): AccentPhrase[] {
  const morae = phrases.flatMap((p) => p.morae);
  const whispered = new Set<Mora>();
  morae.forEach((mora, i) => {
    if ((mora.vowel !== 'i' && mora.vowel !== 'u') || !VOICELESS.has(mora.consonant ?? '')) return;
    if (whispered.has(morae[i - 1]!)) return;
    const next = morae[i + 1];
    const voiceless = next === undefined ? end === 'sentence' : next.kind === 'stop' || VOICELESS.has(next.consonant ?? '');
    if (voiceless) whispered.add(mora);
  });
  return phrases.map((p) => ({ ...p, morae: p.morae.map((m) => (whispered.has(m) ? { ...m, devoiced: true } : m)) }));
}
