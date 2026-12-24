import { hash } from '../../sim/random';
import { stationName, type StationName } from '../../world/stationNames';
import { chime } from './chime';
import { LEVEL, loudspeaker, MUMBLE } from './loudspeaker';
import { nameAccent } from './nameAccent';
import { say } from './say';
import { inCarriage, join, levelled, type Samples } from './sound';
import { GUARD, inMood } from './speakers';

/*
 * What the guard says at the microphone. Every line is a pure function of the ride's seed and the
 * station: the same words, in the same manner, each time the train comes by.
 */

/** The side the doors open on, seen the way the train goes. */
export type Side = 'left' | 'right';

/** Neither word has a fall of its own. */
const SIDES: Readonly<Record<Side, string>> = { left: 'ひだりがわ', right: 'みぎがわ' };

/** The name as it is said: its accent marked, and こうら kept from running into こーら. */
export function spokenName(name: StationName): string {
  const kana = [...name.kana];
  const accent = nameAccent(name);
  if (accent > 0) kana.splice(accent, 0, "'");
  const said = kana.join('');
  return said.endsWith('うら') ? `${said.slice(0, -2)}|うら` : said;
}

/** です takes the fall itself after a word that has none. */
function itIs(said: string): string {
  return said.includes("'") ? `${said}です` : `${said}で'す`;
}

/**
 * Before a station: its name, twice, and the side the doors open on. `swallowed` picks the word that is
 * half lost, never the name nor the side.
 */
export function arrivalLine(name: StationName, side: Side = 'right', swallowed = -1): string {
  const said = spokenName(name);
  return mark(["まも'なく", `、${said}、${itIs(said)}。`, "おで'ぐちわ", `/${itIs(SIDES[side])}。`], swallowed);
}

/** Before the doors shut. */
export function doorsLine(swallowed = -1): string {
  return mark(["ど'あ", "/しまりま'す。", "ごちゅ'うい", '/', "くださ'い", '。'], swallowed);
}

/** At the station the ride opens at, where there is hardly time for more. */
export const OPENING_LINE = "ど'あ/しまりま'す。";

/** On the way: the next station's name. */
export function nextLine(name: StationName): string {
  const said = spokenName(name);
  return `つぎ'わ、${said}、${itIs(said)}。`;
}

/** Marks one of the words at the even places as swallowed. */
function mark(parts: readonly string[], swallowed: number): string {
  return parts.map((part, i) => (i === swallowed * 2 ? `~${part}` : part)).join('');
}

export type Line = 'arrival' | 'doors' | 'next' | 'opening';

const LINES: readonly Line[] = ['arrival', 'doors', 'next', 'opening'];

export interface Announcement {
  readonly seed: number;
  /** The station the line is about. */
  readonly station: number;
  readonly line: Line;
  /** Where its doors open: on the right unless told otherwise. */
  readonly doors?: Side;
}

/** The words of an announcement, and the numbers that make its saying its own: the line's, and the station's mood. */
export function wording({ seed, station, line, doors }: Announcement): { readonly text: string; readonly variation: number; readonly mood: number } {
  const name = stationName(seed, station);
  const variation = hash(seed, station, 0x7a1e + LINES.indexOf(line));
  const text =
    line === 'arrival' ? arrivalLine(name, doors, variation % 2)
    : line === 'doors' ? doorsLine(variation % 3)
    : line === 'next' ? nextLine(name)
    : OPENING_LINE;
  return { text, variation, mood: hash(seed, station, 0x300d) };
}

/** How far the guard starts to speak into the chime's last note (s). */
const OVER_CHIME = 0.5;

/** The guard's announcement as the carriage hears it, the chime before an arrival. `muffle`, 0 to 1, is how little of it is understood. */
export function guardAnnouncement(what: Announcement, muffle: number): Samples {
  const { text, variation, mood } = wording(what);
  const rolling = what.line === 'arrival' || what.line === 'next';
  const spoken = loudspeaker(say(text, inMood(GUARD, mood), { variation, mumble: MUMBLE * muffle }), { muffle, variation, rolling });
  if (what.line !== 'arrival') return spoken;
  return join([inCarriage(levelled(chime(), 0.6 * LEVEL), 0.55), spoken], -OVER_CHIME);
}
