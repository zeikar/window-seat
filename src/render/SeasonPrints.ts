import { POSTER_LATE_S } from '../config';
import type { Season } from '../sim/season';
import type { Fronts } from './fronts/Fronts';
import type { Posters } from './posters/Posters';

type Printer = 'prepare' | 'turn' | 'next' | 'finish' | 'hurry' | 'seasonsReady' | 'seasonFontsReady' | 'printed';

export interface SeasonPrintsParts {
  readonly posters: Pick<Posters, Printer | 'late'>;
  readonly fronts: Pick<Fronts, Printer | 'fontsLate'>;
  /** Asks for what the other seasons print with until it is there, and has the printers told. Called once, and not before it is needed. */
  readonly load: () => void;
  /** Calls back after some seconds. */
  readonly after?: (seconds: number, call: () => void) => void;
}

/**
 * All that is printed with a season's words and pictures (#379): the carriage's advertisements and the platforms' notices. Each prints
 * in idle time and has the whole of a season hang at once; this tells both what comes, and has them take it up by turns, so that no
 * frame of a tunnel has more than one sheet of either.
 *
 * Another season's text, drawings and characters are asked for when the first of them is in sight; a page that stays in summer never does.
 */
export class SeasonPrints {
  private asked = false;
  private readonly after: (seconds: number, call: () => void) => void;

  constructor(private readonly parts: SeasonPrintsParts) {
    this.after = parts.after ?? ((seconds, call) => void setTimeout(call, seconds * 1000));
  }

  /** Whether the season in force hangs everywhere, whole. */
  get printed(): boolean {
    return this.parts.posters.printed && this.parts.fronts.printed;
  }

  /** Have a season to come printed ahead, or none. Cheap to ask every frame. */
  prepare(season: Season | null): void {
    if (season !== null) this.ask(season);
    this.parts.posters.prepare(season);
    this.parts.fronts.prepare(season);
  }

  /** Another season is in force: {@link next} takes it up bit by bit. What is not printed yet hangs when it is, or without what is long in coming. */
  turn(season: Season): void {
    const { posters, fronts } = this.parts;
    this.ask(season);
    posters.turn(season);
    fronts.turn(season);
    this.after(POSTER_LATE_S, () => this.late());
  }

  /** What the season in force needs has failed or is long in coming: until it does all hangs without it. */
  late(): void {
    this.parts.posters.late();
    this.parts.fronts.fontsLate();
  }

  /** A frame's part of a turn. Whether anything was left of it. */
  next(): boolean {
    return this.parts.posters.next() || this.parts.fronts.next();
  }

  /** All of a turn's now, as far as it is printed. */
  finish(): void {
    this.parts.posters.finish();
    this.parts.fronts.finish();
  }

  /** Whether all lies under a veil: then the printing takes the time it wants. */
  hurry(on: boolean): void {
    this.parts.posters.hurry(on);
    this.parts.fronts.hurry(on);
  }

  /** Have what a season prints with asked for, once. */
  ask(season: Season): void {
    if (this.asked || season === 'summer') return;
    this.asked = true;
    this.parts.load();
  }
}
