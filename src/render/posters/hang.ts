import { createRandom, hash, type Random } from '../../sim/random';
import { hasFigure, SHEET_NAMES, SHEETS, type Sheet, type SheetName } from './sheets';

/*
 * Which advertisement hangs where in the carriage: the line's seed picks and orders them. Every place has a
 * sheet of its own, out to the ends of the widest window, so none is seen twice; and beside each other in the
 * row hang neither two of a kind (two of the railway's own notices, two things to eat) nor two of one tone.
 *
 * The sheets with a figure on them are spread over the row first: faces draw the eye, so no two hang side by
 * side, and what an ordinary window shows of the row has always one of them and never more than two. A sheet with a
 * figure beside the window has none over it: on a telephone held sideways the two would be the nearest neighbours.
 */

/** The places in the row over the window, left to right, a wide window's ends among them; then the two beside the window. */
export const ROW_PLACES = 18;
export const SIDE_PLACES = 2;
export const POSTER_PLACES = ROW_PLACES + SIDE_PLACES;

/** The row's places an ordinary window shows whole; one more at each end is cut by the window's sides. */
export const SEEN_PLACES = { from: 6, to: 11 } as const;

/** How many figures the row has, and how many places apart they hang, at the least and at the most. */
const FIGURES = 5;
const FIGURES_APART = [3, 5] as const;

/** The places of the row over the sheet at each side of the window. */
export const OVER_SIDES = [[4, 5], [12, 13]] as const;

/** How many sheets are tried in a row before the deck is shuffled again: most rows take a few dozen, and one that takes thousands is in a dead end it would search for a third of a second. */
const TRIES = 200;

const HANG_SALT = 0x4ad5;

/** May these two hang side by side? */
export function fitBeside(a: SheetName, b: SheetName): boolean {
  return SHEETS[a].kind !== SHEETS[b].kind && SHEETS[a].tone !== SHEETS[b].tone;
}

/** Where in the row the figures hang, none of them in a place `barred` to them. */
function figurePlaces(random: Random, barred: readonly number[]): ReadonlySet<number> {
  const [least, most] = FIGURES_APART;
  for (;;) {
    const places = [Math.floor(random.next() * least)];
    while (places.length < FIGURES) places.push(places.at(-1)! + least + Math.floor(random.next() * (most - least + 1)));
    const seen = places.filter((place) => place >= SEEN_PLACES.from && place <= SEEN_PLACES.to).length;
    const cut = places.filter((place) => place === SEEN_PLACES.from - 1 || place === SEEN_PLACES.to + 1).length;
    if (places.at(-1)! < ROW_PLACES && seen >= 1 && seen + cut <= 2 && !places.some((place) => barred.includes(place))) return new Set(places);
  }
}

/** The sheet of every place, for a line's seed. `work` counts the sheets tried (a test holds them down). */
export function hangPosters(seed: number, work = { tries: 0 }): SheetName[] {
  const random = createRandom(hash(seed, 0, HANG_SALT));
  const deck = [...SHEET_NAMES];
  for (;;) {
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(random.next() * (i + 1));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
    // Beside the window a sheet is seen whole, so the fullest hang there.
    const whole = deck.filter((name) => (SHEETS[name] as Sheet).whole);
    const right = whole.findIndex((name, i) => i > 0 && fitBeside(name, whole[0]!) && !(hasFigure(name) && hasFigure(whole[0]!)));
    const sides = [whole[0]!, whole[right]!];
    const places = figurePlaces(random, sides.flatMap((name, side) => (hasFigure(name) ? OVER_SIDES[side]! : [])));
    const row = fill([], deck.filter((name) => !sides.includes(name)), places, work, work.tries + TRIES);
    if (row) return [...row, ...sides];
  }
}

/** The row begun with `row`, filled up from `left` in its order, a figure in each of its places, going back where nothing left fits beside the last; null if there is none, or none before `most` tries. */
function fill(row: SheetName[], left: readonly SheetName[], figures: ReadonlySet<number>, work: { tries: number }, most: number): SheetName[] | null {
  if (row.length === ROW_PLACES) return row;
  if (++work.tries > most) return null;
  for (const name of left) {
    if (hasFigure(name) !== figures.has(row.length)) continue;
    if (row.length > 0 && !fitBeside(row.at(-1)!, name)) continue;
    const filled = fill([...row, name], left.filter((other) => other !== name), figures, work, most);
    if (filled) return filled;
  }
  return null;
}
