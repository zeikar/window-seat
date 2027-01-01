import { DAY_START_REST_S, DAY_STATIONS, HOUR_SWITCH_S, SEASON_TURN } from '../config';
import { hurry, type DayClock } from '../sim/DayClock';
import { changesLight, clearOf, createSkies, mixSkiesInto, type DayHours, type Hour, type SkiesBuffer } from './hours';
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
 *
 * Behind a tunnel's wall the season turns (#370; {@link turnUnseen}), and the carriage stays in view: its light goes to
 * the new season's hour the same way, and is there before the land is. The clock stands for that while, and a night that was leaving
 * for the day comes to the new season's day in the one passage.
 */
export class PassingDay {
  private readonly options: PassingDayOptions;
  /** The station whose hour is held or come to; null for an hour that is none of them. */
  private at: number | null;
  private passes: boolean;
  /** The way to a chosen hour, or to another season's (0–1), null when there is none; the hour it set out from, and the one it goes to. */
  private way: number | null = null;
  private readonly start: SkiesBuffer;
  private goal: Hour;
  /** Whether it is a season's, and whether it has to be over before a tunnel is. */
  private turning = false;
  private unseen = false;
  /** What lies between two stations, where a season comes over it. */
  private readonly between: SkiesBuffer;
  /** The stations' hours in the season in force. */
  private list: readonly Hour[];

  constructor(options: PassingDayOptions, at: number | null = options.clock.from) {
    this.options = options;
    this.passes = options.auto;
    this.at = at;
    this.list = options.hours;
    this.start = createSkies(options.hours[0]!);
    this.between = createSkies(options.hours[0]!);
    this.goal = options.hours[0]!;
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
    return this.way !== null && !this.turning;
  }

  /** Whether the light is still on its way to another season's, or to an hour chosen on it: it is there before the tunnel ends. */
  get turns(): boolean {
    return this.way !== null && this.unseen;
  }

  /** The station whose hour it is now, as nearly as one is, or that the rider chose; null for an hour that is none of them. */
  get hour(): number | null {
    const { clock } = this.options;
    if (!this.passes || this.switching) return this.at;
    return clock.share < 0.5 ? clock.from : clock.to;
  }

  /** Hold a station's hour from now on, coming to it from the one in force. */
  hold(at: number): void {
    const { clock } = this.options;
    const there = this.passes && !this.switching ? clock.resting && clock.from === at : this.at === at;
    this.passes = false;
    this.at = at;
    if (there) return;
    this.setOut(this.list[at]!);
    this.turning = false;
    if (this.options.atOnce?.()) this.settle();
  }

  /** Set out from what is in force. */
  private setOut(goal: Hour): void {
    this.options.live.copyTo(this.start);
    this.goal = goal;
    this.way = 0;
  }

  /** Let the day pass again, on from the hour in force: it rests there as a ride begins, then turns. */
  goOn(): void {
    if (this.passes) return;
    if (this.at === null) this.hold(this.options.clock.from);
    this.passes = true;
    this.options.clock.restIn(this.at!, DAY_START_REST_S);
  }

  /** Be at the hour chosen now, if one is still on its way: for a frame that stays on screen. In a tunnel's dark a season's way may stand. */
  settle(): void {
    if (this.switching) this.arrive();
  }

  /** Be there now, whatever is on its way. */
  arrive(): void {
    if (this.way === null) return;
    this.way = null;
    this.turning = this.unseen = false;
    this.options.live.put(this.goal);
  }

  /** The hour the clock is at, or the rider holds, from the list in force; null for one that is no station's. */
  private get now(): Hour | null {
    const { clock } = this.options;
    if (!this.passes) return this.at === null ? null : this.list[this.at]!;
    const from = this.list[clock.from]!;
    if (clock.resting) return from;
    const to = this.list[clock.to]!;
    const hour = mixSkiesInto(from, to, clock.share, this.between);
    const [a, b] = [clearOf(from), clearOf(to)];
    // The sun goes its own way.
    if (!changesLight(a, b)) hour.clear.sunAzimuthDeg = hour.rainy.sunAzimuthDeg = a.sunAzimuthDeg + (b.sunAzimuthDeg - a.sunAzimuthDeg) * clock.sun;
    return hour;
  }

  /**
   * Take the stations' hours in another season: what is in force is put there again, from them, a chosen hour still on its way
   * whole. An hour that is no station's stays as it is.
   */
  turn(hours: DayHours): void {
    this.list = DAY_STATIONS.map(({ hour }) => hours[hour]);
    this.way = null;
    this.turning = this.unseen = false;
    const { now } = this;
    if (now) this.options.live.put(now);
  }

  /**
   * Take them while a tunnel hides the window: the light goes there from what is in force, over SEASON_TURN.lightS or what is
   * left of the dark. A night on its way to the day is over with it.
   */
  turnUnseen(hours: DayHours): void {
    const { clock } = this.options;
    this.list = DAY_STATIONS.map(({ hour }) => hours[hour]);
    if (this.passes && clock.unseen) clock.restIn(clock.to);
    const { now } = this;
    if (!now) return;
    this.setOut(now);
    this.turning = this.unseen = true;
    this.options.live.pass(this.start, now, 0, 0);
  }

  /** Let the ride's `dt` pass, at a distance (m) and a speed (m/s): once a frame, before LiveHour.update. Allocates nothing. */
  update(dt: number, distance: number, speed: number): void {
    const { clock, live } = this.options;
    const hours = this.list;
    if (this.way !== null) {
      const seconds = this.turning ? SEASON_TURN.lightS : HOUR_SWITCH_S;
      if (dt > 0) this.way = this.unseen ? hurry(this.way, dt, seconds, clock.timeHidden(distance, speed)) : this.way + dt / seconds;
      const t = this.way;
      const share = t * t * (3 - 2 * t);
      if (t >= 1) this.arrive();
      else live.pass(this.start, this.goal, share, share, !this.turning);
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
