import type { Season } from '../sim/season';
import type { Engine } from './Engine';
import { seasonHours, type DayHours } from './hours';
import type { LiveHour } from './LiveHour';
import type { PassingDay } from './PassingDay';
import { applySeason } from './seasonLook';
import type { Look } from './toon';
import type { World } from './World';

/** What a season reaches: everything else asks the look for it. */
export interface SeasonParts {
  readonly look: Look;
  readonly world: Pick<World, 'renew'>;
  readonly day: Pick<PassingDay, 'turn'>;
  readonly hour: Pick<LiveHour, 'settle'>;
  readonly engine: Pick<Engine, 'redraw'>;
  /** The day's hours as summer has them. */
  readonly hours: DayHours;
}

/**
 * The season in force while riding (#360): the one way in for another. {@link put} it and the whole picture is that season's, in
 * place: no texture, program, geometry or target is made, and no chunk generated again.
 *
 * It comes by three means. The look's own uniforms (seasonLook.ts); the hours, each with what the season has otherwise
 * (hours.ts, seasonHours), put in force through the live hour; and what wrote a season into its buffers as its chunk was built
 * writes it again (World.renew). Whoever only has to know it, a bird or the sound, reads `look.season`.
 */
export class LiveSeason {
  constructor(private readonly parts: SeasonParts) {}

  get now(): Season {
    return this.parts.look.season;
  }

  /** Put a season in force, all of it before this returns, drawn again where the loop is stopped. Never from the frame callback. */
  put(season: Season): void {
    const { look, world, day, hour, engine, hours } = this.parts;
    if (season === look.season) return;
    applySeason(look, season);
    world.renew();
    day.turn(seasonHours(hours, season));
    hour.settle();
    engine.redraw();
    // Between two hours that frame has given the sun its own place again, and the light is made for it: whole too, where no other frame comes.
    hour.settle();
  }
}
