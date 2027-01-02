import { SEASON_TURN } from '../config';
import type { Season } from '../sim/season';
import type { Engine } from './Engine';
import { seasonHours, type DayHours } from './hours';
import type { LiveHour } from './LiveHour';
import type { PassingDay } from './PassingDay';
import { applySeason } from './seasonLook';
import type { SeasonPrints } from './SeasonPrints';
import type { Look } from './toon';
import type { TreePainter } from './vegetation/treePainter';
import type { World } from './World';

/** What a season reaches: everything else asks the look for it. */
export interface SeasonParts {
  readonly look: Look;
  readonly world: Pick<World, 'renew' | 'startRenewal' | 'renewNext'>;
  readonly trees: Pick<TreePainter, 'seenFrom'>;
  readonly day: Pick<PassingDay, 'turn' | 'turnUnseen' | 'turns' | 'arrive'>;
  readonly hour: Pick<LiveHour, 'settle' | 'arriving'>;
  /** The advertisements and the notices (#379). */
  readonly prints: Pick<SeasonPrints, 'turn' | 'next' | 'finish'>;
  readonly engine: Pick<Engine, 'redraw' | 'hidden'>;
  /** The day's hours as summer has them. */
  readonly hours: DayHours;
}

/**
 * The season in force while riding (#360): the one way in for another. {@link put} it and the whole picture is that season's, in
 * place: no texture, program, geometry or target is made, and no chunk generated again.
 *
 * It comes by three means. The look's own uniforms (seasonLook.ts); the hours, each with what the season has otherwise
 * (hours.ts, seasonHours), put in force through the live hour; and what wrote a season into its buffers as its chunk was built
 * writes it again (World.renew). Whoever only has to know it, a bird or the sound, reads `look.season`. What is printed of it hangs
 * at once where it was printed ahead (SeasonPrints.ts), and else when it is.
 *
 * As the year goes by (#370) it comes by {@link turn} instead, behind a tunnel's wall: the same, but spread over the frames in which
 * the window shows nothing of the land, so that none of them is slow and the light in the carriage, which does stay in sight, goes
 * over and never jumps. The uniforms change at once; then a slot is written with every {@link update}, then a picture painted and a sheet
 * sent, and what is not done shortly before the light is done at once.
 */
export class LiveSeason {
  /** Whether a turn is under way, and whether the land has still to be written in it. */
  private under = false;
  private writing = false;
  private exit = 0;

  constructor(private readonly parts: SeasonParts) {}

  get now(): Season {
    return this.parts.look.season;
  }

  /** Whether a {@link turn} is still under way. */
  get turning(): boolean {
    return this.under;
  }

  /** Put a season in force, all of it before this returns, drawn again where the loop is stopped. Never from the frame callback. */
  put(season: Season): void {
    const { look, world, day, hour, prints, engine, hours } = this.parts;
    if (season === look.season) return this.finish();
    this.end();
    this.under = false;
    applySeason(look, season);
    world.renew();
    day.turn(seasonHours(hours, season));
    hour.settle();
    prints.turn(season);
    prints.finish();
    engine.redraw();
    // Between two hours that frame has given the sun its own place again, and the light is made for it: whole too, where no other frame comes.
    hour.settle();
  }

  /** Have a season come over while a tunnel hides the window, which next shows the land at `exit` (m along the line): in a frame, {@link update} with each after it. */
  turn(season: Season, exit: number): void {
    const { look, world, trees, day, prints, hours } = this.parts;
    if (season === look.season) return;
    this.under = this.writing = true;
    applySeason(look, season);
    this.exit = exit;
    trees.seenFrom = Infinity;
    world.startRenewal();
    day.turnUnseen(seasonHours(hours, season));
    prints.turn(season);
  }

  /** A frame's part of a turn under way: before the day's hour and the world are updated, the window hidden for `ahead` (m) yet, the train `moved` (m) on since the last. Allocates nothing. */
  update(ahead: number, moved: number): void {
    if (!this.under) return;
    const { world, trees, day, hour, prints, engine } = this.parts;
    if (engine.hidden) return this.finish();
    // The next frame may be as far on as this one.
    const last = ahead <= 2 * moved;
    if (this.writing && (last || ahead <= SEASON_TURN.forcedM)) this.write();
    else if (this.writing && !world.renewNext()) {
      trees.seenFrom = this.exit;
      prints.next();
    }
    if (day.turns || hour.arriving) {
      if (!last) return;
      day.arrive();
      hour.settle();
    }
    this.under = this.writing;
  }

  /** Have all of a turn under way done now, as for a page that is seen again in the midst of it. */
  finish(): void {
    if (!this.under) return;
    this.write();
    this.parts.day.arrive();
    this.parts.hour.settle();
    this.under = false;
  }

  /** Write what the land has still to take of the season, and hang what is printed of it. The pictures in view come as the world is next updated, before the frame. */
  private write(): void {
    while (this.parts.world.renewNext());
    this.parts.prints.finish();
    this.end();
  }

  private end(): void {
    this.writing = false;
    this.parts.trees.seenFrom = null;
  }
}
