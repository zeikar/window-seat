import { PLATFORM_LENGTH_MAX_M } from '../../config';
import type { Season } from '../../sim/season';
import type { DoorSide } from '../../world/line';
import type { Hour } from './insects';
import { hasMelody } from './melody';
import type { Stop } from './scene';
import type { StopRequest, StopSounds } from './stage';
import type { StoppingRide, StopSound } from './StopSound';

/** The parts of a station (world/line.ts) its sounds go by. */
export interface HeardStation {
  readonly id: number;
  readonly stop: number;
  readonly doors: DoorSide;
}

export interface HeardRide extends StoppingRide {
  readonly distance: number;
}

/** Makes a stop's sounds off the page's thread, and hands them back; a maker that fails hands back nothing. */
export interface StopMaker {
  make(request: StopRequest, done: (sounds: StopSounds) => void): void;
  close(): void;
}

export interface StopsOptions {
  readonly seed: number;
  /** The first station whose stop lies strictly beyond a distance (m). */
  readonly stationAfter: (distance: number) => HeardStation;
  /** The station the ride opens at, its doors open; null where it opens on the way. */
  readonly opensAt: number | null;
  /** How long the train stands at a station, and at the one it opens at (s). */
  readonly dwell: number;
  readonly openingDwell: number;
  /** What sings outside now. */
  readonly hour: () => Hour;
  /** And in which season; summer unless given. */
  readonly season?: () => Season;
  readonly maker: StopMaker;
  readonly sound: Pick<StopSound, 'station' | 'melody' | 'frame' | 'hold' | 'close'>;
  /** Whether a train runs through while we stand where we are: no station plays its melody over one. */
  readonly runsThrough?: () => boolean;
}

/** Has the sounds of the station ahead made in good time, one station at a time, and heard while the train stands there. */
export class Stops {
  private station: HeardStation | null = null;
  private at = NaN;
  /** The hour and the season its sounds were asked for in. */
  private hour: Hour | null = null;
  private season: Season | undefined;
  /** Tells one station's order from the next. */
  private nth = 0;
  /** The train stands, and whether there is a melody here is settled: nothing that changes meanwhile starts or cuts one. */
  private settled = false;
  /** The station's sounds have come, in whichever hour and season. */
  private made = false;
  /** The train has not left the station the ride opened at. */
  private opening: boolean;

  constructor(private readonly options: StopsOptions) {
    this.opening = options.opensAt !== null;
  }

  /** A frame of the ride. */
  frame(ride: HeardRide): void {
    const { distance, state } = ride;
    if (state !== 'STOPPED') this.settled = false;
    else if (!this.settled) {
      this.settled = true;
      this.options.sound.melody = !this.options.runsThrough?.();
    }
    this.options.sound.frame(ride);
    if (state !== 'STOPPED') this.opening = false;
    // A train may stand, and brake, a little past the middle of the platform.
    const past = state === 'STOPPED' || state === 'BRAKING' ? distance - PLATFORM_LENGTH_MAX_M : distance;
    const { station } = this;
    // Left, run through, or the ride was put elsewhere.
    if (station === null || station.stop <= past || distance < this.at) {
      this.options.sound.station(null, null);
      this.settled = this.made = false;
      this.order(this.options.stationAfter(past));
    } else if (this.made && (this.options.hour() !== this.hour || this.options.season?.() !== this.season)) {
      // Another hour, or another season, has come: what sings there is made anew, and until it is, the old one's are heard. Those still in the
      // making are waited for: a rider who changes the hour just then would hear no doors for twice as long.
      this.order(station);
    }
    this.at = distance;
  }

  /** Nobody hears the ride now: the tab is hidden, or the sound is off. */
  hold(): void {
    this.options.sound.hold();
  }

  close(): void {
    this.nth++;
    this.options.maker.close();
    this.options.sound.close();
  }

  private order(station: HeardStation): void {
    const { seed, opensAt, sound, maker } = this.options;
    const nth = ++this.nth;
    this.station = station;
    this.hour = this.options.hour();
    this.season = this.options.season?.();
    const opening = this.opening && station.id === opensAt;
    const stop: Stop = { dwell: opening ? this.options.openingDwell : this.options.dwell, opening, melody: hasMelody(seed, station.id) };
    maker.make({ seed, station: station.id, stop: station.stop, doors: station.doors, hour: this.hour, ...(this.season ? { season: this.season } : {}), opening }, (sounds) => {
      if (nth !== this.nth) return;
      this.made = true;
      sound.station(stop, sounds);
    });
  }
}
