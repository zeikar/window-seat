import { SUFFIXES, type StationName } from '../../world/stationNames';

/*
 * Where the pitch falls in a station's name, in Tokyo speech. A name is a compound, and its last
 * element decides: some, like 田 and 山, leave the whole name high to its end; most let the pitch
 * fall just before them (まつ'ばし); a few hold to an accent of their own. The length of what comes
 * before, and a ノ or ヶ, can change it.
 */

/**
 * `flat`: no fall. `before`: after the last kana ahead of the element. `early`: one kana sooner.
 * `inside`: after the element's first kana.
 */
type Fall = 'flat' | 'before' | 'early' | 'inside';

/** The fall after one kana, after two, after more, after ノ and after ヶ. */
type Falls = readonly [one: Fall, two: Fall, more: Fall, no: Fall, ga: Fall];

const before: Falls = ['before', 'before', 'before', 'before', 'before'];
const flat: Falls = ['flat', 'flat', 'flat', 'flat', 'flat'];
const inside: Falls = ['inside', 'inside', 'inside', 'inside', 'inside'];

/** By the element as it is said, voiced or not. */
const FALLS: Readonly<Record<string, Falls>> = {
  はま: ['before', 'flat', 'before', 'before', 'before'],
  や: ['before', 'early', 'before', 'before', 'early'],
  はら: before,
  かわ: before,
  がわ: ['before', 'flat', 'before', 'before', 'before'],
  さか: before,
  ざか: before,
  の: ['flat', 'early', 'flat', 'flat', 'flat'],
  た: ['flat', 'early', 'flat', 'flat', 'flat'],
  だ: flat,
  さわ: ['flat', 'flat', 'before', 'before', 'before'],
  ざわ: ['flat', 'flat', 'before', 'before', 'before'],
  さき: before,
  ざき: before,
  うら: before,
  だい: before,
  おか: before,
  やま: ['before', 'flat', 'flat', 'flat', 'flat'],
  はし: before,
  ばし: before,
  しま: ['before', 'flat', 'before', 'before', 'before'],
  じま: flat,
  さと: ['before', 'before', 'before', 'flat', 'before'],
  もり: before,
  せ: ['before', 'early', 'flat', 'early', 'flat'],
  え: ['before', 'flat', 'before', 'before', 'early'],
  ひら: before,
  だいら: inside,
  お: ['flat', 'flat', 'early', 'early', 'early'],
};

/**
 * The kana after which the pitch falls in `name`, counted from 1; 0 for a name that stays high.
 * Throws on a name that ends in none of the generator's place elements.
 */
export function nameAccent({ kanji, kana }: StationName): number {
  const element = SUFFIXES.find((s) => s.kanji === kanji.at(-1));
  const said = [element?.voiced, element?.kana].find((k) => k !== undefined && kana.endsWith(k));
  const falls = FALLS[said ?? ''];
  if (said === undefined || falls === undefined) throw new RangeError(`no place element ends ${kanji} (${kana})`);
  const head = [...kana.slice(0, -said.length)];
  const linker = kanji.at(-2);
  const fall = falls[linker === 'ノ' ? 3 : linker === 'ヶ' ? 4 : Math.min(head.length, 3) - 1]!;
  if (fall === 'flat') return 0;
  if (fall === 'inside') return head.length + 1;
  const at = fall === 'early' ? Math.max(1, head.length - 1) : head.length;
  // ん and the second half of a long vowel can't carry the fall: it moves to the kana before.
  const weak = head[at - 1] === 'ん' || (at > 1 && 'おう'.includes(head[at - 1]!) && 'おゆ'.includes(head[at - 2]!));
  return weak ? at - 1 : at;
}
