import { PLATFORM_LENGTH_MAX_M, STATION_BRAKE_DECEL } from '../../config';
import { hash01 } from '../../sim/random';
import type { RideState } from '../../sim/Ride';
import type { DoorSide } from '../../world/line';
import { GUARD_LEAD_S, OPENING_GUARD_LEAD_S } from '../stop/scene';

/*
 * When the crew are heard (pure). A cue is given in the one frame in which its moment passes, and
 * only if the frames before it were seen too: a ride that has jumped, or a sound that comes back, is
 * told nothing it has missed. Only the arrival waits: for the crew's radio to end, should it be speaking at
 * that moment (#277).
 */

/** What is heard of the crew: the guard before a station, before the doors shut, and at the station the ride opens at; their radio. */
export type Cue = 'arrival' | 'doors' | 'opening' | 'radio';

/** The parts of the ride (sim/Ride.ts) the crew go by. */
export interface CrewedRide {
  readonly distance: number;
  readonly speed: number;
  readonly state: RideState;
  readonly dwellRemaining: number;
}

/** The parts of a station (world/line.ts) they go by. */
export interface CrewedStation {
  readonly id: number;
  /** Its number along the line, which its name goes by (world/stationNames.ts). */
  readonly segment: number;
  readonly stop: number;
  readonly doors: DoorSide;
}

/** The arrival starts this long before the brakes do (s), and is over at least so long before the train stands. */
export const ARRIVAL_LEAD_S = 9;
const ARRIVAL_SPARE_S = 1;
/** Before one station in so many there is something on the radio, this long before the arrival (s): between these. */
const RADIO_SHARE = 1 / 3;
const RADIO_LEAD_S = [14, 34] as const;
/** A ride that moves this much further in a frame than its speed takes it (m), or stands this much longer (s), was not listened to meanwhile, or was put elsewhere. */
const JUMP_M = 6;
const JUMP_S = 0.5;

/** Whether the crew's radio is heard on the way to a station. */
export function hasRadio(seed: number, station: number): boolean {
  return hash01(seed, station, 0x7ad) < RADIO_SHARE;
}

export class Timetable {
  /** The station the next lines are about: the one the train stands at, or the one ahead. Null until the first frame. */
  station: CrewedStation | null = null;
  /** The ride stands at the station it opened at. */
  opening = false;
  /** The last frame did not follow on the one before. */
  jumped = false;
  private at = NaN;
  private speed = 0;
  private stood = false;
  private dwell = 0;
  /** What was left until each cue in the last frame (s); NaN when that is not known. */
  private readonly left: Record<Cue, number> = { arrival: NaN, doors: NaN, opening: NaN, radio: NaN };
  /** What is left of the cue last given (s). */
  private speaking = 0;

  /** `stationAfter` is the first station whose stop lies strictly beyond a distance (m), `opensAt` the one the ride opens at, if it does at any. */
  constructor(
    private readonly seed: number,
    private readonly stationAfter: (distance: number) => CrewedStation,
    private readonly opensAt: number | null,
  ) {}

  /**
   * A frame that moved the ride on by `dt` (s), and the cue whose moment it passed, if any. `lengths` is how
   * long each is (s), 0 for one that isn't there: it is passed over, not said late. Allocates nothing.
   */
  frame(ride: CrewedRide, dt: number, lengths: Readonly<Record<Cue, number>>): Cue | null {
    const moved = ride.distance - this.at;
    const stands = ride.state === 'STOPPED';
    this.jumped =
      moved < 0 || moved > Math.max(this.speed, ride.speed) * dt + JUMP_M || (stands && this.stood && this.dwell - ride.dwellRemaining > dt + JUMP_S);
    if (this.jumped) this.reset();
    this.find(ride, stands);
    this.at = ride.distance;
    this.speed = ride.speed;
    this.stood = stands;
    this.dwell = ride.dwellRemaining;
    this.speaking = Math.max(0, this.speaking - dt);

    if (stands) {
      const cue = this.opening ? 'opening' : 'doors';
      const length = lengths[cue];
      return this.pass(cue, length > 0 ? ride.dwellRemaining - (this.opening ? OPENING_GUARD_LEAD_S : GUARD_LEAD_S) - length : NaN, length);
    }
    const { id, stop } = this.station!;
    const toBrakes = (stop - ride.distance - ride.speed ** 2 / (2 * STATION_BRAKE_DECEL)) / Math.max(ride.speed, 0.1);
    if (hasRadio(this.seed, id)) {
      const [from, to] = RADIO_LEAD_S;
      const lead = ARRIVAL_LEAD_S + from + (to - from) * hash01(this.seed, id, 0x7ae);
      if (this.pass('radio', toBrakes - lead, lengths.radio)) return 'radio';
    }
    // Only a rider who sets another speed at that very moment brings it so near that there is no time left for it.
    const toStand = Math.max(0, toBrakes) + ride.speed / STATION_BRAKE_DECEL;
    const fits = toStand >= lengths.arrival + ARRIVAL_SPARE_S;
    return this.pass('arrival', toBrakes - ARRIVAL_LEAD_S, fits ? lengths.arrival : 0);
  }

  /** Forgets what it has seen: the ride was put elsewhere, or nobody was listening. */
  reset(): void {
    this.station = null;
    this.at = NaN;
    this.stood = false;
    this.speaking = 0;
    this.forget();
  }

  private forget(): void {
    this.left.arrival = this.left.doors = this.left.opening = this.left.radio = NaN;
  }

  private find(ride: CrewedRide, stands: boolean): void {
    const { station } = this;
    if (station === null) {
      // A train may stand a little past the middle of the platform.
      this.station = this.stationAfter(stands ? ride.distance - PLATFORM_LENGTH_MAX_M : ride.distance);
      this.opening = stands && this.station.id === this.opensAt;
      return;
    }
    // Left, or run through.
    if (stands || !(this.stood || (ride.state !== 'BRAKING' && station.stop <= ride.distance))) return;
    this.opening = false;
    this.station = this.stationAfter(ride.distance);
    this.forget();
  }

  /** Gives `cue` if its moment is now: once, if it is there to be heard, and if nothing else is being said. */
  private pass(cue: Cue, left: number, length: number): Cue | null {
    const before = this.left[cue];
    const due = before > 0 && left <= 0 && length > 0;
    // A rider who speeds up brings the arrival into the radio. It is wanted more than any other line, so its moment
    // has not passed until the radio is over, or there is no time left for it (`length` is 0).
    if (due && this.speaking > 0 && cue === 'arrival') return null;
    // Once its moment has passed it stays passed, though the train slows down again.
    this.left[cue] = before <= 0 ? before : left;
    if (!due || this.speaking > 0) return null;
    this.speaking = length;
    return cue;
  }
}
