import { MEETING, OPENING_DWELL_S, OTHER_TRAIN_M, STATION_DWELL_S } from '../config';
import { hash01 } from '../sim/random';
import { segmentIndexAt } from './biomes';
import { segmentFeatures, type StationFeature } from './line';

/*
 * The other train at a passing loop (#177): which of the stations with a loop have one, and where it is. It runs
 * the other way, so in our window it comes in at the left and goes out at the right. On a single line two trains
 * pass only where there is a second track, so each kind of meeting is one that a railway has:
 *
 * - `through`: it runs through without a stop while we stand;
 * - `stops`: it comes in and stands beside us, and we leave first, on to the line it has cleared;
 * - `waits`: it stands there as we come in, and leaves while we stand, on to the line we have cleared.
 *
 * All of it is a pure function of the seed, the station and how long we have stood there, so it pauses, steps and
 * freezes with the ride. The station every ride but a link's opens at has none, its doors about to close, nor has the
 * next, segment 0's: rides opened there before #279, and their lines stay as they were. Where the ride goes by without
 * a stop none is met but the one that waits, for no other has a place to be. Pure; no Three.js.
 */

export type MeetingKind = 'through' | 'stops' | 'waits';

export interface Meeting {
  readonly kind: MeetingKind;
  /** Its moment (s after we stop): when its front passes our window's middle, when it comes to rest, or when it pulls away. */
  readonly at: number;
  /** How fast it runs through (m/s), 0 for one that stops. */
  readonly speed: number;
}

/** Such that seed 7's first station with a loop beyond distance 0, the `facing` reference view's, has none. */
const SALT_KIND = 0x7816;
const SALT_AT = 0x7901;
const SALT_SPEED = 0x7a01;
const KINDS: readonly MeetingKind[] = ['through', 'stops', 'waits'];

const between = ([from, to]: readonly [number, number], t: number): number => from + (to - from) * t;

/**
 * The train met at a station, or null for none. Under `reduced` motion none runs through: there it comes in and
 * stops. Pure: the station's own stream of chance decides, and nothing else on the line depends on it.
 */
export function meetingAt(seed: number, station: StationFeature, reduced = false): Meeting | null {
  const k = station.segment;
  if (!station.loop || k <= 0) return null;
  let roll = hash01(seed, k, SALT_KIND);
  for (const met of KINDS) {
    roll -= MEETING.shares[met];
    if (roll >= 0) continue;
    const kind = reduced && met === 'through' ? 'stops' : met;
    const at = between(MEETING[kind].at, hash01(seed, k, SALT_AT));
    return { kind, at, speed: kind === 'through' ? between(MEETING.through.speed, hash01(seed, k, SALT_SPEED)) : 0 };
  }
  return null;
}

/** How long the ride stands at the station it opens at (s): briefly, but where a train is met as long as at any other stop. */
export function openingDwell(seed: number, station: StationFeature): number {
  return meetingAt(seed, station) ? STATION_DWELL_S : OPENING_DWELL_S;
}

/**
 * Where its front is, ahead of the station's stop point (m along the line, so it falls as the train runs), when we
 * have stood `stood` seconds. The rest of it, OTHER_TRAIN_M, is behind its front: farther along the line.
 */
export function meetingFront({ kind, at, speed }: Meeting, stood: number): number {
  if (kind === 'through') return speed * (at - stood);
  // Coming in it has yet to brake, going away it has pulled, for this long.
  const t = Math.max(kind === 'stops' ? at - stood : stood - at, 0);
  const run = 0.5 * MEETING.rate * t * t;
  return kind === 'stops' ? MEETING.rest.stops + run : MEETING.rest.waits - run;
}

/** What {@link MeetingWatch} reads of the ride (sim/Ride.ts). */
export interface StandingRide {
  readonly distance: number;
  readonly stoodAt: number | null;
  readonly stood: number;
}

/** Follows the ride from station to station, and says where the train met there is. Allocates nothing but at a new station. */
export class MeetingWatch {
  /** Where its front is on the line (m); null while there is none near enough to be drawn. */
  front: number | null = null;
  /** The meeting at the last station near; null once we have gone by without the stop it is timed for. */
  meeting: Meeting | null = null;
  /** Where the last station near has its stop point (m along the line). */
  stop = 0;
  /** How long we have stood there (s), 0 where we have not yet: what its front goes by ({@link meetingFront}). */
  stood = 0;
  /** Where a test holds its front, in place of the timetable's. */
  held: number | null = null;
  private station: StationFeature | null = null;
  private reduced = false;

  constructor(private readonly seed: number) {}

  /**
   * `reduced`: whether the rider asks for reduced motion now. A change waits while a train is near. With none near it
   * holds at once, but for a train that would then be standing or running here already: it does not come at all.
   */
  update(ride: StandingRide, reduced: boolean): void {
    const { distance } = ride;
    if (this.held !== null) {
      this.front = this.held;
      return;
    }
    const features = segmentFeatures(this.seed, segmentIndexAt(this.seed, distance));
    for (let i = 0; i < features.length; i++) {
      const f = features[i]!;
      if (f.kind !== 'station') continue;
      const here = ride.stoodAt !== null && ride.stoodAt >= f.start && ride.stoodAt <= f.end;
      const stood = here ? ride.stood : 0;
      const arrived = f !== this.station;
      if (arrived || (this.front === null && reduced !== this.reduced)) {
        this.station = f;
        this.reduced = reduced;
        this.meeting = meetingAt(this.seed, f, reduced);
        if (!arrived && this.near(f, stood, distance) !== null) this.meeting = null;
      }
      // Gone by without a stop: a train that moves only while we stand would be held where it is before that, on its way.
      if (!here && distance > f.stop && this.meeting?.kind !== 'waits') this.meeting = null;
      this.stop = f.stop;
      this.stood = stood;
      this.front = this.near(f, stood, distance);
      return;
    }
  }

  /** Where the meeting's train has its front on the line, `stood` seconds into our stop; null for none within reach of `distance`. */
  private near(station: StationFeature, stood: number, distance: number): number | null {
    if (!this.meeting) return null;
    const front = station.stop + meetingFront(this.meeting, stood);
    return front - distance < MEETING.reach && front + OTHER_TRAIN_M - distance > -MEETING.reach ? front : null;
  }
}
