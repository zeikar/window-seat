import { DAY_STATIONS, SEASON_TURN } from '../config';
import type { DayLine } from './DayClock';

/** A day's length of riding (s), as the day passes: the hours' rests, and the ways between them. */
export const DAY_LENGTH_S = DAY_STATIONS.reduce((sum, { rest, passage }) => sum + rest + passage, 0);

/**
 * The year going by (#370): when a season gives way to the next. It knows no season and no picture, only the moment, and reads no
 * clock: it is fed the ride's dt, and stands still with it. Allocates nothing.
 *
 * A turn falls *due* as a night leaves for the day, whether in a tunnel or, where none came, in the open. While the rider holds the
 * hour no night ends, so there it falls due after a day's length of riding since the last one. It is *cashed* only behind a
 * tunnel's wall, as soon as the window shows nothing else for SEASON_TURN.leastS yet: mostly in the very tunnel the night ends in,
 * else in the next. So no turn is ever seen, and a dawn in the open changes nothing by itself. One that is due stays so until it
 * is cashed; a second day that breaks meanwhile makes the season longer, not the next one short. And no tunnel has two.
 */
export class SeasonClock {
  private isDue = false;
  /** How long the train has ridden since the last turn (s), or since the year began to pass. */
  private ridden = 0;
  /** The nights that had left for the day at the last update. */
  private nights = 0;
  /** Whether the tunnel the train is in has had its turn. */
  private cashed = false;

  constructor(
    private readonly line: Pick<DayLine, 'hiddenAhead'>,
    private passing: boolean,
  ) {}

  /** Whether the year goes by; else the rider holds a season. */
  get passes(): boolean {
    return this.passing;
  }

  /** Whether a turn waits for its tunnel. */
  get due(): boolean {
    return this.isDue;
  }

  /** Whether the next season is near: due, or a day's length of riding nearly over. What takes time can be made ready. */
  get near(): boolean {
    return this.passing && (this.isDue || this.ridden >= DAY_LENGTH_S - SEASON_TURN.nearS);
  }

  /** Have the year go by from now on, with a whole day ahead of it, or stand. */
  pass(on: boolean): void {
    if (on === this.passing) return;
    this.passing = on;
    this.isDue = false;
    this.ridden = 0;
  }

  /**
   * Let `dt` seconds pass, the train at `distance` (m) and `speed` (m/s); `nights` have left for the day so far (DayClock.nights),
   * or the rider holds the hour (`held`). Returns whether the season turns now.
   */
  update(dt: number, distance: number, speed: number, nights: number, held: boolean): boolean {
    const left = nights !== this.nights;
    this.nights = nights;
    if (!this.passing || !(dt > 0)) return false;
    const ahead = this.line.hiddenAhead(distance);
    if (ahead <= 0) this.cashed = false;
    this.ridden += dt;
    if (!this.cashed && (held ? this.ridden >= DAY_LENGTH_S : left)) this.isDue = true;
    if (!this.isDue || ahead < SEASON_TURN.leastS * Math.max(speed, 1)) return false;
    this.isDue = false;
    this.ridden = 0;
    this.cashed = true;
    return true;
  }
}
