/*
 * Where the drawn things lie in the lower part of the station's atlas (stationAtlas.ts): the vending machines'
 * fronts, the notice boards, the bin, a clock's dial, the plants and the cats. Each is drawn in its own units, mostly
 * millimetres, by a painter of its own (machines.ts, notices.ts, plants.ts, small.ts, cat.ts), and printed by Fronts.ts.
 */

/** Rows of the atlas given to them, under its painted bands; with those a whole number of 64s, so that its smaller levels halve evenly. */
export const FRONT_ROWS = 1792;

/** Each one's cell: x, y in the lower part, width and height (texels), and its width in its own units. */
export const FRONT_CELLS = {
  machineBlue: [0, 0, 256, 512, 900],
  machineRed: [256, 0, 256, 512, 900],
  machineGreen: [0, 512, 256, 512, 900],
  geranium: [256, 512, 256, 100, 1000],
  marigold: [256, 612, 256, 100, 1000],
  petunia: [256, 712, 256, 100, 1000],
  hedge: [256, 812, 256, 212, 1080],
  noticeTrains: [0, 1024, 372, 248, 1200],
  noticeSummer: [0, 1272, 372, 248, 1200],
  bin: [372, 1024, 140, 288, 420],
  clock: [372, 1312, 104, 104, 100],
  sunflower: [372, 1416, 104, 104, 100],
  hydrangeaBlue: [0, 1520, 150, 186, 780],
  hydrangeaViolet: [150, 1520, 150, 186, 780],
  border: [300, 1520, 212, 186, 1000],
  catGinger: [0, 1728, 128, 64, 420],
  catBlack: [128, 1728, 128, 64, 420],
  catWhite: [256, 1728, 128, 64, 420],
  catGrey: [384, 1728, 128, 64, 420],
} as const satisfies Record<string, readonly [number, number, number, number, number]>;
export type FrontName = keyof typeof FRONT_CELLS;
export const FRONT_NAMES = Object.keys(FRONT_CELLS) as FrontName[];

/** A thing's height in its own units: its cell's shape by its width. */
export const frontHeight = (name: FrontName): number => {
  const [, , w, h, wide] = FRONT_CELLS[name];
  return (wide * h) / w;
};
