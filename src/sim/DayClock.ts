import { DAY_CROSSING, DAY_TUNNEL } from '../config';

/** How the day leaves an hour: over its passage, in the open; or in a tunnel, the next one long enough. */
export type DayExit = 'open' | 'tunnel';

/** An hour the day rests in, and the way on to the next. */
export interface DayStation {
  /** The hour's name: whose palette it is belongs to the renderer. */
  readonly hour: string;
  /** How long the day rests here (s). With the exit `tunnel` it stays on until one comes. */
  readonly rest: number;
  readonly exit: DayExit;
  /** How long the way to the next hour takes (s); in a tunnel at most, for it is whole before the light. */
  readonly passage: number;
  /** Whether the sun passes along the train on the open way to the next hour, and so crosses quickly. Else it goes evenly, with the colours. */
  readonly crosses?: boolean;
  /**
   * With the exit `tunnel`: how long past the rest one is waited for (s). Then the day goes back the way it came,
   * in the open, through the hours before this one to the first, `passage` seconds from each to the one before.
   */
  readonly latest?: { readonly after: number; readonly passage: number };
}

/** What the day asks of the line, in distances along it (m). Pure, and asked every frame: nothing may allocate. */
export interface DayLine {
  /** How much further the window's view stays hidden by a tunnel: 0 when it is not. */
  hiddenAhead(distance: number): number;
  /** How far on the next tunnel begins that is still ahead; Infinity when none is near. */
  tunnelAhead(distance: number): number;
  /** How far on the next stop is. */
  stopAhead(distance: number): number;
}

export interface DayStart {
  /** The hour it starts resting in (an index of the stations), and how much of the rest is left (s). */
  readonly at?: number;
  readonly restLeft?: number;
  /** The line the sun crosses over (m). Defaults to DAY_CROSSING.lengthM. */
  readonly crossingM?: number;
}

/** Where the sun is on its way: near the hour it leaves, crossing, near the one it goes to. */
type SunPhase = 'near' | 'crossing' | 'far';

/**
 * The passing day (#138): which two hours it lies between, how far on it is between them, and how
 * far the sun is on its own way. It is fed the ride's dt, so it stands still with it, reads no
 * clock and allocates nothing.
 *
 * The day is a round of hours it rests in, any number of them: the summer afternoon, the golden
 * hour, dusk and night. It rests in each, then goes on to the next:
 *
 * - In the open, over the passage, while the train rides: at a stop the light stands with it, for there
 *   the eye would find a shadow that creeps. {@link share}, by which everything mixes but the sun's bearing,
 *   goes evenly with soft ends, and the sun's bearing, {@link sun}, with it. Where the station `crosses`, the bearing
 *   keeps its own time: between those two hours the sun passes along the train, lighting neither the seats nor the platform's side, so it
 *   stays near one end, then crosses to near the other as if the line took a bend: over
 *   {@link crossingM} of line, by distance. It crosses in a tunnel if one comes in time, unseen; else
 *   where no stop is near.
 * - In a tunnel, all of it at once while the window shows only the wall: whole before the light
 *   comes back, however short the tunnel. The way for two hours which nothing beautiful lies between.
 * - Where no tunnel comes in time (`latest`), back through the hours before, in the open and without a rest: a dawn
 *   is the evening run backwards.
 */
export class DayClock {
  /** The line the sun crosses over (m): longer under reduced motion. */
  crossingM: number;
  private readonly stations: readonly DayStation[];
  private readonly line: DayLine;
  private at: number;
  private restLeft: number;
  /** The way through the passage (0–1, in time), and whether it is under way. */
  private way = 0;
  private passing = false;
  /** Whether it goes back through the hours, to the first. */
  private back = false;
  private backPassage = 0;
  private phase: SunPhase = 'near';
  private ended = 0;
  /** The sun's way through its crossing (0–1), and through what is left after it. */
  private crossed = 0;
  private tail = 0;

  constructor(stations: readonly DayStation[], line: DayLine, start: DayStart = {}) {
    if (stations.length === 0) throw new RangeError('a day needs an hour');
    this.stations = stations;
    this.line = line;
    this.at = start.at ?? 0;
    this.crossingM = start.crossingM ?? DAY_CROSSING.lengthM;
    this.restLeft = start.restLeft ?? this.station.rest;
  }

  /** The hour it rests in or comes from, and the one it goes to (indices of the stations). */
  get from(): number {
    return this.at;
  }

  get to(): number {
    return this.back ? this.at - 1 : (this.at + 1) % this.stations.length;
  }

  /** How far on it is from the one to the other (0–1). */
  get share(): number {
    return soft(this.way);
  }

  /** How far the sun's bearing is on its way from the one to the other (0–1). */
  get sun(): number {
    const { from, to } = DAY_CROSSING;
    if (!this.crosses) return this.share;
    if (this.phase === 'near') return from * soft(Math.min(this.way / DAY_CROSSING.earliest, 1));
    if (this.phase === 'crossing') return from + (to - from) * soft(this.crossed);
    return to + (1 - to) * soft(this.tail);
  }

  /** Whether it rests in {@link from}: nothing changes. */
  get resting(): boolean {
    return !this.passing;
  }

  /** Whether it is on its way in a tunnel, all of it unseen. */
  get unseen(): boolean {
    return this.passing && !this.back && this.station.exit === 'tunnel';
  }

  /** How many nights have left for the day since the start, in a tunnel or back in the open. */
  get nights(): number {
    return this.ended;
  }

  /** Whether the sun is on its quick way across. */
  get crossing(): boolean {
    return this.phase === 'crossing';
  }

  /** Rest in an hour (an index of the stations) from now, for as long as it asks or `restLeft` (s). */
  restIn(at: number, restLeft?: number): void {
    this.at = at;
    this.restLeft = restLeft ?? this.station.rest;
    this.way = this.crossed = this.tail = 0;
    this.phase = 'near';
    this.passing = this.back = false;
  }

  /**
   * Let `dt` seconds pass, the train at `distance` (m) and `speed` (m/s). A dt of 0 (paused, frozen)
   * changes nothing.
   */
  update(dt: number, distance: number, speed: number): void {
    if (!(dt > 0) || this.stations.length < 2) return;
    if (!this.passing) {
      this.restLeft -= dt;
      if (this.restLeft > 0) return;
      const { exit, latest } = this.station;
      if (exit === 'tunnel' && this.timeHidden(distance, speed) < DAY_TUNNEL.leastS) {
        if (!latest || this.at === 0 || -this.restLeft < latest.after) return;
        this.back = true;
        this.backPassage = latest.passage;
      }
      this.passing = true;
      if (exit === 'tunnel') this.ended++;
    }
    if (this.unseen) this.way = hurry(this.way, dt, this.passage, this.timeHidden(distance, speed));
    else {
      const step = dt * Math.min(speed / DAY_CROSSING.fullAtMps, 1);
      this.way = Math.min(this.way + step / this.passage, 1);
      if (this.crosses) this.moveSun(step, distance, speed);
    }
    if (this.way < 1 || (this.crosses && this.tail < 1)) return;
    if (this.back && this.at > 1) {
      // On through this hour to the one before it.
      this.at--;
      this.way = this.crossed = this.tail = 0;
      this.phase = 'near';
    } else this.restIn(this.to);
  }

  private get station(): DayStation {
    return this.stations[this.at]!;
  }

  /** How long the way under way, or next, takes (s). On the way back all of it is by the last hour's word. */
  private get passage(): number {
    return this.back ? this.backPassage : this.station.passage;
  }

  /** Whether the sun crosses on it: the way between two hours is the same way back. */
  private get crosses(): boolean {
    const { exit, crosses } = this.back ? this.stations[this.at - 1]! : this.station;
    return exit === 'open' && crosses === true;
  }

  /** `dt`: the passage's time (s), which the crossing goes without, but for a tunnel's. */
  private moveSun(dt: number, distance: number, speed: number): void {
    if (this.phase === 'near') {
      if (!this.mayCross(distance, speed)) return;
      this.phase = 'crossing';
    }
    if (this.phase === 'crossing') {
      const hidden = this.timeHidden(distance, speed);
      this.crossed = Math.min(this.crossed + (speed * dt) / this.crossingM, 1);
      if (hidden > 0) this.crossed = hurry(this.crossed, dt, DAY_TUNNEL.crossingS, hidden);
      if (this.crossed === 1) this.phase = 'far';
      return;
    }
    this.tail = Math.min(this.tail + dt / (this.passage * DAY_CROSSING.earliest), 1);
  }

  /** Whether the sun sets out across now: in a tunnel, or waiting for none, with room before the stop. */
  private mayCross(distance: number, speed: number): boolean {
    const { earliest, latest, clearOfStopM } = DAY_CROSSING;
    if (this.way < earliest || speed <= 0) return false;
    if (this.timeHidden(distance, speed) >= DAY_TUNNEL.leastS) return true;
    if (this.line.tunnelAhead(distance) < speed * (latest - this.way) * this.passage) return false;
    return this.line.stopAhead(distance) > this.crossingM + clearOfStopM;
  }

  /** How long the view stays hidden at this speed (s), less what the renderer needs to be whole. */
  timeHidden(distance: number, speed: number): number {
    const ahead = this.line.hiddenAhead(distance);
    return ahead > 0 ? Math.max(ahead / Math.max(speed, 1) - DAY_TUNNEL.marginS, 0) : 0;
  }
}

/** `way` a step on, taking `seconds` for the whole of it, or less: done within the time `left`. */
export function hurry(way: number, dt: number, seconds: number, left: number): number {
  return left <= dt ? 1 : Math.min(way + dt * Math.max(1 / seconds, (1 - way) / left), 1);
}

/** 0–1 with soft ends. */
function soft(t: number): number {
  return t * t * (3 - 2 * t);
}
