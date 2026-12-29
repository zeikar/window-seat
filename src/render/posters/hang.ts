import { createRandom, hash } from '../../sim/random';
import { SHEET_NAMES, SHEETS, type Sheet, type SheetName } from './sheets';

/*
 * Which advertisement hangs where in the carriage: the line's seed picks and orders them. Every place has a
 * sheet of its own, out to the ends of the widest window, so none is seen twice; and beside each other in the
 * row hang neither two of a kind (two of the railway's own notices, two things to eat) nor two of one tone.
 */

/** The places in the row over the window, left to right, a wide window's ends among them; then the two beside the window. */
export const ROW_PLACES = 18;
export const SIDE_PLACES = 2;
export const POSTER_PLACES = ROW_PLACES + SIDE_PLACES;

const HANG_SALT = 0x4ad5;

/** May these two hang side by side? */
export function fitBeside(a: SheetName, b: SheetName): boolean {
  return SHEETS[a].kind !== SHEETS[b].kind && SHEETS[a].tone !== SHEETS[b].tone;
}

/** The sheet of every place, for a line's seed. */
export function hangPosters(seed: number): SheetName[] {
  const random = createRandom(hash(seed, 0, HANG_SALT));
  const deck = [...SHEET_NAMES];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random.next() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  // Beside the window a sheet is seen whole, so the fullest hang there.
  const whole = deck.filter((name) => (SHEETS[name] as Sheet).whole);
  const right = whole.findIndex((name, i) => i > 0 && fitBeside(name, whole[0]!));
  const sides = [whole[0]!, whole[right]!];
  const row = fill([], deck.filter((name) => !sides.includes(name)));
  if (!row) throw new Error('the posters cannot be hung');
  return [...row, ...sides];
}

/** The row begun with `row`, filled up from `left` in its order, going back where nothing left fits beside the last. */
function fill(row: SheetName[], left: readonly SheetName[]): SheetName[] | null {
  if (row.length === ROW_PLACES) return row;
  for (const name of left) {
    if (row.length > 0 && !fitBeside(row.at(-1)!, name)) continue;
    const filled = fill([...row, name], left.filter((other) => other !== name));
    if (filled) return filled;
  }
  return null;
}
