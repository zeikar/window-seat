import { DAY_START_REST_S, DAY_STATIONS, HOUR_SWITCH_S } from '../config';
import type { DayClock } from '../sim/DayClock';
import { createSkies, mixSkiesInto, type DayHours, type Hour, type SkiesBuffer } from './hours';
import type { LiveHour } from './LiveHour';

export interface PassingDayOptions {
  readonly clock: DayClock;
  /** The hours of the clock's stations, in their order. The hour it rests in is taken to be in force. */
  readonly hours: readonly Hour[];
  readonly live: Pick<LiveHour, 'pass' | 'put' | 'copyTo'>;
  /** Whether the day passes; else the hour in force is held. */
  readonly auto: boolean;
  /** Whether an hour chosen now comes all at once: while no time passes, and under reduced motion. */
  readonly atOnce?: () => boolean;
}

/**
 * The passing day in the picture (#138): what the clock (sim/DayClock.ts) tells, put in force through the live
 * hour (LiveHour.ts), or an hour held. At rest it does nothing at all, so a resting hour is drawn as a
 * held one is. An hour the rider chooses comes over HOUR_SWITCH_S from whatever is in force, evenly.
 */
export class PassingDay {
  private readonly options: PassingDayOptions;
  /** The station whose hour is held or come to; null for an hour that is none of them. */
  private at: number | null;
  private passes: boolean;
  /** The way to a chosen hour (0–1), null when there is none, and the hour it set out from. */
  private way: number | null = null;
  private readonly start: SkiesBuffer;
  /** The stations' hours in the season in force. */
  private list: readonly Hour[];

  constructor(options: PassingDayOptions, at: number | null = options.clock.from) {
    this.options = options;
    this.passes = options.auto;
    this.at = at;
    this.list = options.hours;
    this.start = createSkies(options.hours[0]!);
  }

  /** The hours of the clock's stations as they are now. */
  get hours(): readonly Hour[] {
    return this.list;
  }

  /** Whether the day passes. */
  get auto(): boolean {
    return this.passes;
  }

  /** Whether a chosen hour is still on its way. */
  get switching(): boolean {
    return this.way !== null;
  }

  /** The station whose hour it is now, as nearly as one is, or that the rider chose; null for an hour that is none of them. */
  get hour(): number | null {
    const { clock } = this.options;
    if (!this.passes || this.way !== null) return this.at;
    return clock.share < 0.5 ? clock.from : clock.to;
  }

  /** Hold a station's hour from now on, coming to it from the one in force. */
  hold(at: number): void {
    const { clock } = this.options;
    const there = this.passes && this.way === null ? clock.resting && clock.from === at : this.at === at;
    this.passes = false;
    this.at = at;
    if (there) return;
    this.options.live.copyTo(this.start);
    this.way = 0;
    if (this.options.atOnce?.()) this.settle();
  }

  /** Let the day pass again, on from the hour in force: it rests there as a ride begins, then turns. */
  goOn(): void {
    if (this.passes) return;
    if (this.at === null) this.hold(this.options.clock.from);
    this.passes = true;
    this.options.clock.restIn(this.at!, DAY_START_REST_S);
  }

  /** Be at the hour chosen now, if one is still on its way: for a frame that stays on screen. */
  settle(): void {
    if (this.way === null) return;
    this.way = null;
    this.options.live.put(this.list[this.at!]!);
  }

  /**
   * Take the stations' hours in another season: what is in force is put there again, from them, a chosen hour still on its way
   * whole. An hour that is no station's stays as it is.
   */
  turn(hours: DayHours): void {
    const { clock, live } = this.options;
    this.list = DAY_STATIONS.map(({ hour }) => hours[hour]);
    if (this.way !== null) this.settle();
    else if (!this.passes) {
      if (this.at !== null) live.put(this.list[this.at]!);
    } else if (clock.resting) live.put(this.list[clock.from]!);
    else live.put(mixSkiesInto(this.list[clock.from]!, this.list[clock.to]!, clock.share, this.start));
  }

  /** Let the ride's `dt` pass, at a distance (m) and a speed (m/s): once a frame, before LiveHour.update. Allocates nothing. */
  update(dt: number, distance: number, speed: number): void {
    const { clock, live } = this.options;
    const hours = this.list;
    if (this.way !== null) {
      this.way += Math.max(dt, 0) / HOUR_SWITCH_S;
      const t = this.way;
      const share = t * t * (3 - 2 * t);
      if (t >= 1) this.settle();
      else live.pass(this.start, hours[this.at!]!, share, share, true);
      return;
    }
    if (!this.passes) return;
    const { from } = clock;
    clock.update(dt, distance, speed);
    if (!clock.resting) live.pass(hours[clock.from]!, hours[clock.to]!, clock.share, clock.sun);
    // Arrived: that hour itself, everything made for it.
    else if (clock.from !== from) live.put(hours[clock.from]!);
  }
}
