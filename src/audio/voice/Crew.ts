import type { Booth } from './Booth';
import type { CarriageSpeakers } from './CarriageSpeakers';
import { hasRadio, Timetable, type CrewedRide, type CrewedStation, type Cue } from './timetable';

export interface CrewOptions {
  readonly seed: number;
  /** The first station whose stop lies strictly beyond a distance (m). */
  readonly stationAfter: (distance: number) => CrewedStation;
  /** The station the ride opens at, if it does at any. */
  readonly opensAt: number | null;
  readonly booth: Pick<Booth, 'lengths' | 'order' | 'sound' | 'clear' | 'close'>;
  readonly speakers: Pick<CarriageSpeakers, 'play' | 'hush' | 'close'>;
}

const AT_THE_OPENING: readonly Cue[] = ['opening'];
const AT_A_STATION: readonly Cue[] = ['doors'];
/** The arrival first: it is wanted first, and takes longest. */
const ON_THE_WAY: readonly Cue[] = ['arrival', 'doors'];
const WITH_RADIO: readonly Cue[] = ['radio', ...ON_THE_WAY];

/**
 * The crew at work: once the train has left a station the next one's lines are ordered, and each is played
 * when the timetable says. Heard over the carriage's loudspeakers, never seen: a sound of the carriage.
 */
export class Crew {
  private readonly timetable: Timetable;
  /** The station whose lines are ordered. */
  private ordered: CrewedStation | null = null;
  private isOn = true;

  constructor(private readonly options: CrewOptions) {
    this.timetable = new Timetable(options.seed, options.stationAfter, options.opensAt);
  }

  /** Whether the rider wants to hear them, apart from the train's own sound. */
  get on(): boolean {
    return this.isOn;
  }

  set on(on: boolean) {
    this.isOn = on;
    if (!on) this.hush();
  }

  /** A frame that moved the ride on by `dt` (s). */
  frame(ride: CrewedRide, dt: number): void {
    if (!this.isOn) return;
    const { timetable } = this;
    const { booth, speakers, seed } = this.options;
    const cue = timetable.frame(ride, dt, booth.lengths);
    const station = timetable.station!;
    if (timetable.jumped) this.stop();
    if (station !== this.ordered) {
      this.ordered = station;
      const stands = ride.state === 'STOPPED';
      const onTheWay = hasRadio(seed, station.id) ? WITH_RADIO : ON_THE_WAY;
      booth.order(station, timetable.opening ? AT_THE_OPENING : stands ? AT_A_STATION : onTheWay);
      return;
    }
    const sound = cue && booth.sound(cue);
    if (sound) speakers.play(sound);
  }

  /** Nobody hears the ride now (the tab is hidden, the sound is off): what is being said is cut off, and not taken up again. */
  hush(): void {
    this.timetable.reset();
    this.stop();
  }

  close(): void {
    this.hush();
    this.options.booth.close();
    this.options.speakers.close();
  }

  private stop(): void {
    this.options.speakers.hush();
    this.options.booth.clear();
    this.ordered = null;
  }
}
