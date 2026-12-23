import type { Palette } from '../palette';
import type { DayClock } from '../sim/DayClock';
import type { LiveHour } from './LiveHour';

/**
 * The passing day in the picture (#138): what the clock (sim/DayClock.ts) tells, put in force through the live
 * hour (LiveHour.ts). At rest it does nothing at all, so a resting hour is drawn as a held one is.
 */
export class PassingDay {
  private readonly clock: DayClock;
  private readonly hours: readonly Palette[];
  private readonly live: Pick<LiveHour, 'pass' | 'put'>;

  /** `hours` are the palettes of the clock's stations, in their order. The hour it rests in is taken to be in force. */
  constructor(clock: DayClock, hours: readonly Palette[], live: Pick<LiveHour, 'pass' | 'put'>) {
    this.clock = clock;
    this.hours = hours;
    this.live = live;
  }

  /** Let the ride's `dt` pass, at a distance (m) and a speed (m/s): once a frame, before LiveHour.update. Allocates nothing. */
  update(dt: number, distance: number, speed: number): void {
    const { clock, hours, live } = this;
    const { from } = clock;
    clock.update(dt, distance, speed);
    if (!clock.resting) live.pass(hours[clock.from]!, hours[clock.to]!, clock.share, clock.sun);
    // Arrived: that hour itself, everything made for it.
    else if (clock.from !== from) live.put(hours[clock.from]!);
  }
}
