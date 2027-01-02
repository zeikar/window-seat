/*
 * Where the drawn things lie in the lower part of the station's atlas (stationAtlas.ts): the vending machines'
 * fronts, the notice boards, the bin, a clock's dial, the plants, the cats, an old tree's bark, and what goes with it (#300): old boards, turf and a climber's leaves and flowers. Each is drawn in its own units, mostly
 * millimetres, by a painter of its own (machines.ts, notices.ts, plants.ts, hedge.ts, sunflower.ts, small.ts, cat.ts, bark.ts, aged.ts, glory.ts), and printed by Fronts.ts.
 */

/** Rows of the atlas given to them, under its painted bands; with those a whole number of 64s, so that its smaller levels halve evenly. */
export const FRONT_ROWS = 2048;
/** From this row down lies what is matte: above it all has the gloss of paint and print (stationAtlas.ts), which on a round trunk would shine in a line. */
export const MATTE_FROM = 1792;

/**
 * How much of a plant's cell round it is its own ink and leaves run on (texels, at the sides and at its top and foot):
 * its mesh takes none of that, so no smaller level of the texture mixes its neighbours in. The hedge's sides hold more
 * of the hedge, which goes on into its own copy.
 */
const PLANT_MARGIN = { side: 4, end: 4, hedgeSide: 8 } as const;
/** A plant's cell in its own units, `wide` of them within its margins. */
const within = (wide: number, w: number, side: number): number => (wide * w) / (w - 2 * side);

/** Each one's cell: x, y in the lower part, width and height (texels), and its width in its own units. */
export const FRONT_CELLS = {
  machineBlue: [0, 0, 256, 512, 900],
  machineRed: [256, 0, 256, 512, 900],
  machineGreen: [0, 512, 256, 512, 900],
  geranium: [256, 512, 256, 100, within(1080, 256, PLANT_MARGIN.side)],
  marigold: [256, 612, 256, 100, within(1080, 256, PLANT_MARGIN.side)],
  petunia: [256, 712, 256, 100, within(1080, 256, PLANT_MARGIN.side)],
  hedge: [256, 812, 256, 212, within(1080, 256, PLANT_MARGIN.hedgeSide)],
  noticeTrains: [0, 1024, 372, 248, 1200],
  noticeSeason: [0, 1272, 372, 248, 1200],
  bin: [372, 1024, 140, 288, 420],
  clock: [372, 1312, 104, 104, 100],
  sunflower: [372, 1416, 104, 104, 100],
  sunflowerLeaf: [476, 1312, 36, 56, 144],
  sunflowerBud: [476, 1368, 36, 44, 144],
  hydrangeaBlue: [0, 1520, 150, 186, within(780, 150, PLANT_MARGIN.side)],
  hydrangeaViolet: [150, 1520, 150, 186, within(780, 150, PLANT_MARGIN.side)],
  border: [300, 1520, 212, 186, within(1000, 212, PLANT_MARGIN.side)],
  catGinger: [0, 1728, 128, 64, 420],
  catBlack: [128, 1728, 128, 64, 420],
  catWhite: [256, 1728, 128, 64, 420],
  catGrey: [384, 1728, 128, 64, 420],
  bark: [0, MATTE_FROM, 256, 256, 1000],
  oldWood: [256, MATTE_FROM, 256, 64, 2560],
  oldBlue: [256, MATTE_FROM + 64, 256, 32, 2560],
  turf: [256, MATTE_FROM + 96, 176, 124, 1760],
  gloryLeaf: [432, MATTE_FROM + 96, 40, 40, 100],
  gloryLeafDeep: [472, MATTE_FROM + 96, 40, 40, 100],
  gloryBlue: [432, MATTE_FROM + 136, 26, 26, 100],
  gloryViolet: [458, MATTE_FROM + 136, 26, 26, 100],
  gloryPink: [484, MATTE_FROM + 136, 26, 26, 100],
  gloryBlueShut: [432, MATTE_FROM + 162, 26, 26, 100],
  gloryVioletShut: [458, MATTE_FROM + 162, 26, 26, 100],
  gloryPinkShut: [484, MATTE_FROM + 162, 26, 26, 100],
} as const satisfies Record<string, readonly [number, number, number, number, number]>;
export type FrontName = keyof typeof FRONT_CELLS;
export const FRONT_NAMES = Object.keys(FRONT_CELLS) as FrontName[];

/** A thing's height in its own units: its cell's shape by its width. */
export const frontHeight = (name: FrontName): number => {
  const [, , w, h, wide] = FRONT_CELLS[name];
  return (wide * h) / w;
};

/** The margins of a plant's cell (texels). */
export const plantMargins = (name: FrontName): readonly [side: number, end: number] => [name === 'hedge' ? PLANT_MARGIN.hedgeSide : PLANT_MARGIN.side, PLANT_MARGIN.end];

/** What of a plant's cell its mesh takes, in its own units: its width and its height. */
export const plantSize = (name: FrontName): readonly [wide: number, high: number] => {
  const [, , w, h, wide] = FRONT_CELLS[name];
  const [side, end] = plantMargins(name);
  return [(wide * (w - 2 * side)) / w, (wide * (h - 2 * end)) / w];
};
