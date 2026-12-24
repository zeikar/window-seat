import { hash } from '../../sim/random';
import { landUseIn } from '../../world/landuse';
import type { Singer } from '../stop/insects';
import { Filter, through } from '../stop/kit';
import { fieldOfFrogs } from './frogs';
import { DISTANT } from './tone';

/** Paddies in one direction: where their nearest edge is (m from the seat), and how much of them comes over, by their area and the way. */
export interface Paddies {
  readonly along: number;
  readonly out: number;
  readonly loud: number;
}

/**
 * The paddies within earshot of a stop, by the way they lie: behind the train, off to the window's side, and ahead.
 * Pure: the land the window shows (world/landuse.ts), and nothing where it has none.
 */
export function paddiesRound(seed: number, stop: number): Paddies[] {
  const { reach, aside } = DISTANT;
  const ways: { along: number; out: number; near: number; power: number }[] = [];
  for (const { kind, x0, x1, lateral0, lateral1 } of landUseIn(seed, Math.max(0, stop - reach), stop + reach).parcels) {
    if (kind !== 'paddy') continue;
    const along = Math.min(Math.max(stop, x0), x1) - stop;
    const near = Math.hypot(along, lateral0);
    if (near > reach) continue;
    const middle = Math.hypot((x0 + x1) / 2 - stop, (lateral0 + lateral1) / 2);
    const way = along < -aside ? 0 : along > aside ? 2 : 1;
    const to = (ways[way] ??= { along: 0, out: 0, near: Infinity, power: 0 });
    to.power += ((x1 - x0) * (lateral1 - lateral0)) / middle ** 2;
    if (near < to.near) Object.assign(to, { along, out: lateral0, near });
  }
  return Object.values(ways).map(({ along, out, power }) => ({ along, out, loud: Math.sqrt(power) }));
}

/** The frogs of the paddies round a stop by night: a faint chorus, no one of them to be told from the next. */
export function distantFrogs(seed: number, stop: number): Singer[] {
  return paddiesRound(seed, stop).map(({ along, out, loud }, i) => ({
    // The air takes the top off on the way.
    sound: through(fieldOfFrogs(hash(seed, Math.round(stop), i)), [new Filter('low', DISTANT.clear / Math.hypot(along, out))]),
    along,
    out,
    level: DISTANT.level * Math.min(loud, DISTANT.most),
  }));
}
