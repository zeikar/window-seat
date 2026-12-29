import { SHEET_HEIGHT, SHEET_WIDTH, type PrintContext } from '../print';
import type { FigureName } from '../sheets';
import { BEACH } from './beach';
import { DAY_TICKET } from './dayTicket';
import { DRIVING_SCHOOL } from './drivingSchool';
import { FIREWORKS } from './fireworks';
import { FIGURE_HEIGHT, FIGURE_WIDTH, kit, type Drawing } from './kit';
import { PAPERBACKS } from './paperbacks';
import { RAMUNE } from './ramune';

/*
 * The six figures on the advertisements, in a chunk of their own: they are as large as a fifth of the ride's code, and its
 * first picture has no need of them (main.ts).
 */

export const FIGURES: Readonly<Record<FigureName, Drawing>> = {
  fireworks: FIREWORKS,
  dayTicket: DAY_TICKET,
  ramune: RAMUNE,
  drivingSchool: DRIVING_SCHOOL,
  paperbacks: PAPERBACKS,
  beach: BEACH,
};

/** Draw a sheet's figure and all that is round her, on a context in the sheet's units, a part a step. */
export function* drawFigure(context: PrintContext, name: FigureName): Generator<void, void> {
  const k = kit(context);
  context.save();
  context.scale(SHEET_WIDTH / FIGURE_WIDTH, SHEET_HEIGHT / FIGURE_HEIGHT);
  for (const part of Object.values(FIGURES[name])) {
    part(k, context);
    yield;
  }
  context.restore();
}
