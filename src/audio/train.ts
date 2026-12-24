import { BOGIE_AXLE_SPACING, BOGIE_CENTRE_SPACING, SEAT_AHEAD_OF_CENTRE, TRAIN_LENGTH_M } from '../config';
import { AXLE_OFFSETS } from '../sim/sway';
import { PATH } from './tone';

// The train as it is heard from the seat: every axle, how far off it is, and by which way its sound
// comes. It is the world's two-car train (TRAIN_LENGTH_M). The seat is ahead of its car's middle, so
// the coupling near it is the one ahead: the other car leads, and ours follows.
//
// On 25 m rails the geometry makes the rhythm by itself. The leading car's rear bogie and our front
// one stand either side of the coupling, 6.2 m apart, and cross a joint one after the other: four
// knocks, two and two. Then a rest until the next joint, in which only the far bogies pass, faintly.

export const CARS = 2;
export const CAR_LENGTH_M = TRAIN_LENGTH_M / CARS;

/** The middle of the leading car, and the coupling, ahead of the seat (m). */
const LEADING_CENTRE = CAR_LENGTH_M - SEAT_AHEAD_OF_CENTRE;
export const COUPLING_AHEAD = CAR_LENGTH_M / 2 - SEAT_AHEAD_OF_CENTRE;

export interface HeardAxle {
  /** Ahead of the seat (m). */
  readonly offset: number;
  /** Of the listener's own car, whose axles the carriage bumps to as well. */
  readonly own: boolean;
  /** The second of its bogie to cross a joint. */
  readonly second: boolean;
  /** What its sound loses on the way, against the nearest bogie's (dB, 0 or more). */
  readonly loss: number;
}

/** What the way through floors and frames takes (dB): steep near by, gentler further off. */
function throughFrame(metres: number): number {
  const { near, nearM, far } = PATH;
  return near * Math.min(metres, nearM) + far * Math.max(0, metres - nearM);
}

/** The loss from a bogie of this car (through its floor), or the other (up at the coupling, then along the gangway). */
function lossFrom(centre: number, own: boolean): number {
  return own ? throughFrame(Math.abs(centre)) : throughFrame(Math.abs(centre - COUPLING_AHEAD)) + PATH.gangway * COUPLING_AHEAD;
}

const NEAREST = lossFrom(BOGIE_CENTRE_SPACING / 2 - SEAT_AHEAD_OF_CENTRE, true);

/** The middles of the train's bogies ahead of the seat (m), front to rear. */
export const BOGIES: readonly number[] = [LEADING_CENTRE, -SEAT_AHEAD_OF_CENTRE].flatMap((car) =>
  [1, -1].map((bogie) => car + (bogie * BOGIE_CENTRE_SPACING) / 2),
);

/** Every axle, from the train's front to its rear. The last four are the carriage's own. */
export const AXLES: readonly HeardAxle[] = BOGIES.flatMap((centre, i) => {
  const own = i >= BOGIES.length - 2;
  const loss = lossFrom(centre, own) - NEAREST;
  return [1, -1].map((axle) => ({ offset: centre + (axle * BOGIE_AXLE_SPACING) / 2, own, second: axle < 0, loss }));
});

/** Where the carriage's own axles begin in AXLES: they are sway.ts's, in its order. */
export const OWN_FROM = AXLES.length - AXLE_OFFSETS.length;
