import { hash } from '../../sim/random';
import { stationName, type StationName } from '../../world/stationNames';
import { TRAVEL_SCREEN_X } from '../../config';
import { chime } from './chime';
import { LEVEL, loudspeaker, MUMBLE } from './loudspeaker';
import { nameAccent } from './nameAccent';
import { say } from './say';
import { inCarriage, join, levelled, type Samples } from './sound';
import { GUARD, TAPE_VOICE } from './speakers';
import { tape } from './tape';

/*
 * What is said, and by whom: the guard at the microphone, or the tape a one-man train plays.
 * Every line is a pure function of the ride's seed and the station.
 */

/** The seat looks out over the platforms. Travelling towards frame left, that is the train's right-hand side. */
export const DOORS_SIDE = TRAVEL_SCREEN_X < 0 ? 'みぎがわ' : 'ひだりがわ';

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

/** Before a station: its name, twice, and the side the doors open on. */
export function arrivalLine(name: StationName): string {
  const said = spokenName(name);
  return `まも'なく、${said}、${itIs(said)}。おで'ぐちわ、${itIs(DOORS_SIDE)}。`;
}

/** As the doors shut. */
export const DOORS_LINE = "ど'あが、しまりま'す。ごちゅ'うい/くださ'い。";

/** On the way: the next station's name. */
export function nextLine(name: StationName): string {
  const said = spokenName(name);
  return `つぎ'わ、${said}、${itIs(said)}。`;
}

export type Line = 'arrival' | 'doors' | 'next';

const LINES: readonly Line[] = ['arrival', 'doors', 'next'];

export interface Announcement {
  readonly seed: number;
  /** The station the line is about. */
  readonly station: number;
  readonly line: Line;
}

/** The words of an announcement, and the number that makes its saying its own. */
export function wording({ seed, station, line }: Announcement): { readonly text: string; readonly variation: number } {
  const name = stationName(seed, station);
  const text = line === 'arrival' ? arrivalLine(name) : line === 'next' ? nextLine(name) : DOORS_LINE;
  return { text, variation: hash(seed, station, 0x7a1e + LINES.indexOf(line)) };
}

/** The guard's announcement as the carriage hears it, the chime before an arrival. `muffle`, 0 to 1, is how little of it is understood. */
export function guardAnnouncement(what: Announcement, muffle: number): Samples {
  const { text, variation } = wording(what);
  const spoken = loudspeaker(say(text, GUARD, { variation, mumble: MUMBLE * muffle }), { muffle, variation });
  if (what.line !== 'arrival') return spoken;
  return join([inCarriage(levelled(chime(), 0.7 * LEVEL), 0.55), spoken], 0);
}

/** The same off the announcement tape: a woman's voice, the chime on the tape with it. */
export function tapeAnnouncement(what: Announcement, wear: number): Samples {
  const { text, variation } = wording(what);
  const spoken = levelled(say(text, TAPE_VOICE, { variation }), 0.25);
  const recording = what.line === 'arrival' ? join([levelled(chime(), 0.2), spoken], 0.1) : spoken;
  return tape(recording, { wear, variation });
}
