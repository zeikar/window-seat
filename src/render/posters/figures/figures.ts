import type { PrintContext } from '../print';
import type { PictureName } from '../sheets';
import { BEACH } from './beach';
import { DAY_TICKET } from './dayTicket';
import { DRIVING_SCHOOL } from './drivingSchool';
import { FIREWORKS } from './fireworks';
import { FLATS } from './flats';
import { drawParts, type Drawing } from './kit';
import { MANNERS } from './manners';
import { ONSEN } from './onsen';
import { PAPERBACKS } from './paperbacks';
import { RAMUNE } from './ramune';

/*
 * The drawings on the advertisements, six with a figure and three without, in a chunk of their own: they are as large as a
 * fifth of the ride's code, and its first picture has no need of them (main.ts).
 */

export const FIGURES: Readonly<Record<PictureName, Drawing>> = {
  fireworks: FIREWORKS,
  dayTicket: DAY_TICKET,
  ramune: RAMUNE,
  drivingSchool: DRIVING_SCHOOL,
  paperbacks: PAPERBACKS,
  beach: BEACH,
  mannersCicada: MANNERS,
  onsenInn: ONSEN,
  flats: FLATS,
};

/** Draw a sheet's figure and all that is round her, on a context in the sheet's units, a part a step. */
export const drawFigure = (context: PrintContext, name: PictureName): Generator<void, void> => drawParts(context, FIGURES[name]);

/** What the other seasons' drawings (../seasons/figures.ts) are made of, besides those above. */
export { YUKATA, yukata } from './fireworks';
