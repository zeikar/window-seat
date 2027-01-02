import { POSTER, POSTER_SEASONS } from '../../../palette';
import { drawn, ink, ring, shape, type Dot, type Nib } from '../pen';
import type { Print } from '../print';
import { jellyBar } from '../sheets';
import { acorn, blossom, crystal, ginkgo, heap, mandarins, maple, petal, rays, riceBag, strawberries } from './things';

/*
 * What stands in the place of a summer sheet's own small picture in the other seasons (table.ts), drawn for that place: each is given
 * the sheet with its origin where the summer thing had it (sheets.ts).
 */

const t = POSTER_SEASONS.things;
const W = POSTER.print.white;
const TAU = Math.PI * 2;

/** The same thing again at other places: x, y, turn and scale of each. */
function strewn(p: Print, thing: (p: Print) => void, places: readonly (readonly [x: number, y: number, turn: number, scale: number])[]): void {
  for (const [x, y, turn, scale] of places) p.at(x, y, turn, scale, () => thing(p));
}

/** Steam off something hot: lines that swell and waver up from `y`. */
function steam(p: Print, colour: number, lines: readonly (readonly [x: number, y: number, tall: number, wide: number])[], opacity = 0.8): void {
  ink(p, colour, lines.map(([x, y, tall, wide]): Nib[] => [[x, y, 0.5], [x - wide, y - tall * 0.25, 5], [x + wide * 0.5, y - tall * 0.52, 8], [x - wide * 0.5, y - tall * 0.78, 5], [x + wide * 0.4, y - tall, 0.5]]), opacity);
}

// ---- The weekly's ----

/** A baked sweet potato broken in two. */
export function bakedPotato(p: Print): void {
  const v = POSTER_SEASONS.farm;
  p.at(0, 4, -0.5, 0.9, () => {
    for (const side of [-1, 1]) p.at(side * 3, side * 9, side > 0 ? Math.PI : 0, 1, () => {
      drawn(p, [[-13, 2, 1], [-15, -14], [-8, -30], [0, -37, 1], [8, -30], [15, -14], [13, 2, 1], [4, -3], [-4, 1]], v.yam, v.yamLine, 1.5, () => p.box(side > 0 ? -16 : 3, -40, 13, 46, v.yamDark, 0.7));
      drawn(p, [[-13, 2, 1], [-5, -5], [4, -7], [13, 2, 1], [5, 6], [-5, 6]], t.gold, v.yamLine, 1.2, () => ink(p, t.cream, [[[-8, 1, 0.5], [0, -2, 2.6], [8, 1, 0.5]]]));
    });
  });
  steam(p, POSTER.print.box, [[-14, -18, 20, 2], [14, -14, 20, 2]], 0.9);
}

/** New Year's soup in its lacquered bowl, with its rice cake. */
export function newYearSoup(p: Print): void {
  const v = POSTER_SEASONS.farm;
  drawn(p, [[-30, -4, 1], [-27, 14], [-12, 25], [12, 25], [27, 14], [30, -4, 1]], t.red, t.redLine, 1.6, () => shape(p, [[10, -10, 1], [14, 10], [0, 30, 1], [34, 30, 1], [34, -10, 1]]).fill(t.redLine, 0.5));
  drawn(p, [[-12, 24, 1], [12, 24, 1], [10, 30, 1], [-10, 30, 1]], t.redDeep, t.redLine, 1.3);
  drawn(p, ring(0, -4, 30, 9), t.goldDeep, t.redLine, 1.5, () => {
    drawn(p, ring(-7, -6, 12, 5.6), t.snow, t.nutLine, 1);
    p.oval(13, -6, 6, 3).fill(t.orange);
    ink(p, v.stalk, [[[6, -1, 1], [14, 0, 3], [22, -2, 1]]]);
  });
  steam(p, POSTER.print.box, [[-8, -14, 20, 3], [8, -14, 20, 3]], 0.9);
}

/** A rice cake in a salted cherry leaf, `s` times as large as in the weekly: its points are moved, as the pen's own steps would show if it were scaled. */
export function leafCake(p: Print, s = 1): void {
  const k = POSTER_SEASONS.sweets;
  const g = POSTER.wagashi;
  const dots = (...all: Dot[]): Dot[] => all.map(([x, y, corner]) => [x * s, y * s, corner ?? 0]);
  const line = (...all: Nib[]): Nib[] => all.map(([x, y, w]) => [x * s, y * s, w * s]);
  drawn(p, dots([-25, 8], [-20, -8], [-4, -15], [14, -11], [25, 2], [20, 15], [0, 20], [-18, 17]), k.rice, k.riceLine, 1.1 + 0.5 * s, () => {
    shape(p, dots([12, -18, 1], [14, 2], [-6, 14], [-30, 14, 1], [-30, 26, 1], [30, 26, 1], [30, -18, 1])).fill(k.riceShade, 0.7);
    // The grains of its rice.
    if (s > 1) for (const [x, y] of [[-20, 2], [-17, -5], [-12, -9], [-22, 9], [-14, 3], [-16, 12], [19, -3], [21, 5], [17, 9]] as const) p.oval(x * s, y * s, 2.6, 1.7, x).fill(W, 0.4);
  });
  drawn(p, dots([-18, 20, 1], [-13, 0], [-3, -17, 1], [12, -13], [20, 2], [13, 20, 1], [0, 23]), g.leaf, g.leafLine, 1 + 0.5 * s, () => {
    shape(p, dots([3, -20, 1], [2, 26, 1], [26, 26, 1], [26, -20, 1])).fill(g.leafShade);
    ink(p, g.leafPale, [line([-2, -15, 0.4], [1, 4, 1.8], [-1, 22, 0.4]), line([1, 2, 1], [10, -5, 0.3]), line([1, 8, 1], [-9, 4, 0.3])]);
  });
}

export const weeklyAcorn = (p: Print): void => p.at(0, 0, 0.3, 1.15, () => acorn(p));
export const weeklyBlossom = (p: Print): void => p.at(0, 1, 0.1, 1.02, () => blossom(p));

/** A corner of a board of sugoroku with its die. */
export function diceGame(p: Print): void {
  const b = POSTER_SEASONS.bank;
  for (const [i, tone] of [t.gold, t.petalDeep, b.book, t.orange].entries()) drawn(p, [[-42 + i * 15, 2, 1], [-27 + i * 15, 2, 1], [-24 + i * 15, 20, 1], [-41 + i * 15, 20, 1]], tone, t.nutLine, 1.2);
  p.at(24, -4, 0.2, 1, () => {
    drawn(p, [[-13, -7, 1], [3, -12, 1], [15, -5, 1], [14, 11, 1], [-1, 18, 1], [-13, 10, 1]], W, t.nutLine, 1.5, () => p.corners([[-1, 0], [16, -6], [16, 14], [-1, 20]]).fill(t.snowShade));
    ink(p, t.nutLine, [[[-13, -7, 1], [-1, 0, 1.4], [15, -5, 1]], [[-1, 0, 1.4], [-1, 18, 1]]]);
    p.oval(1, -6, 3.4, 2).fill(t.red);
    for (const [x, y] of [[4, 3], [10, 8], [4, 12], [10, 0]] as const) p.oval(x, y, 1.4, 1.8).fill(t.nutLine);
  });
}

// ---- The cram school's steps ----

/** The tops of its steps, from the lowest: x and y. */
const TREADS = [[176, 254], [244, 227], [312, 201], [374, 175], [440, 150], [504, 123]] as const;

export function leavesOnSteps(p: Print): void {
  strewn(p, (on) => maple(on), [[196, 240, 1.9, 0.66], [270, 212, -0.6, 0.76], [392, 158, 0.4, 0.66], [150, 120, 0.7, 0.8], [318, 60, -0.9, 0.66], [56, 150, 2.4, 0.6]]);
  strewn(p, ginkgo, [[330, 186, 2.4, 0.66], [250, 128, 2.6, 0.62], [214, 40, 0.4, 0.66]]);
  p.at(232, 212, 0.5, 0.66, () => acorn(p));
}
export function snowOnSteps(p: Print): void {
  for (const [x, y] of TREADS) heap(p, x - 26, x + 38, y + 1, 14, POSTER_SEASONS.things.snowLine);
  for (const [x, y, s, turn] of [[60, 60, 0.7, 0.2], [170, 40, 0.5, 0.5], [290, 90, 0.62, 0.1], [226, 160, 0.42, 0.3], [366, 60, 0.4, 0.2], [40, 190, 0.5, 0]] as const) p.at(x, y, turn, s, () => crystal(p, W, 3.4));
}
export function petalsOnSteps(p: Print): void {
  strewn(p, blossom, [[252, 212, 0.3, 0.62], [386, 160, 0.9, 0.56], [176, 108, 0.1, 0.78], [318, 56, 0.6, 0.6]]);
  strewn(p, petal, [[200, 246, 1.2, 1], [316, 192, 2, 1], [330, 196, 0.4, 0.9], [452, 141, 1.5, 1], [262, 120, 0.8, 1.1], [56, 160, 2.2, 1.1], [90, 50, 0.3, 1], [224, 40, 1.8, 0.9]]);
}

// ---- The bank's gifts ----

/** Three coloured pencils and a maple's leaf. */
export function colourPencils(p: Print): void {
  const k = POSTER.creditBank;
  const b = POSTER_SEASONS.bank;
  for (const [y, tone, dark, x] of [[-5, t.red, t.redDeep, 4], [3, t.gold, t.goldDeep, 10], [11, b.book, b.bookDark, 2]] as const) {
    p.at(x, y, -0.03, 0.86, () => {
      drawn(p, [[52, -4, 1], [52, 4, 1], [68, 0, 1]], k.wood, k.goldLine, 1.1, () => p.corners([[61, -4], [61, 4], [70, 0]]).fill(tone));
      drawn(p, [[-52, -4, 1], [52, -4, 1], [52, 4, 1], [-52, 4, 1]], tone, k.goldLine, 1.3, () => p.box(-52, 1, 104, 4, dark));
    });
  }
  p.at(44, -19, -0.5, 0.56, () => maple(p));
}

/** New Year's money in its small paper bags. */
export function giftBags(p: Print): void {
  const b = POSTER_SEASONS.bank;
  for (const [x, turn, tone] of [[30, 0.18, b.book], [-12, -0.1, t.red]] as const) p.at(x, -14, turn, 1, () => {
    drawn(p, [[-17, -25, 1], [17, -25, 1], [17, 25, 1], [-17, 25, 1]], b.bag, k2, 1.5, () => {
      p.box(8, -30, 12, 60, b.bagShade, 0.6);
      p.box(-20, -26, 40, 11, tone);
    });
    p.at(0, 5, 0, 0.5, () => (tone === t.red ? blossom(p, t.redDeep, t.red, t.redLine) : crystal(p, b.bookDark, 3)));
  });
}
const k2 = POSTER.creditBank.line;

/** A notebook for the new school year, and petals. */
export function notebook(p: Print): void {
  const b = POSTER_SEASONS.bank;
  p.at(8, -8, -0.07, 1, () => {
    drawn(p, [[-40, 14, 1], [46, 14, 1], [46, 20, 1], [-40, 20, 1]], b.bag, b.bookLine, 1.2);
    drawn(p, [[-34, -18, 1], [52, -18, 1], [46, 14, 1], [-42, 14, 1]], b.book, b.bookLine, 1.5, () => {
      p.corners([[-34, -18], [-26, -18], [-34, 14], [-42, 14]]).fill(b.bookDark);
      p.corners([[-6, -11], [34, -11], [32, 0], [-8, 0]]).fill(b.bag);
      ink(p, b.bookLine, [[[0, -5, 1], [26, -5, 1]]]);
    });
  });
  strewn(p, petal, [[-52, 4, 1, 1], [-44, -12, 2.1, 0.9], [66, 8, 0.4, 1]]);
  p.at(-22, -24, 0.3, 0.5, () => blossom(p));
}

// ---- The museum's ----

const shade = (p: Print, x: number, y: number, r: number): void => {
  const k = POSTER.museum;
  p.oval(x, y, r).fill(p.round(x, y, r, [k.veil, 0, 1], [k.veil, 0.7, 0.7], [k.veil, 1, 0]));
};

/** A dark tea bowl, mended with gold, and the moon it waits for. */
export function moonBowl(p: Print): void {
  const k = POSTER_SEASONS.museum;
  p.oval(128, 92, 62).fill(p.round(128, 92, 62, [k.moon, 0.7, 0.55], [k.moon, 1, 0]));
  p.oval(128, 92, 44).fill(k.moon);
  p.oval(118, 82, 9, 6, -0.4).fill(k.gold, 0.25);
  p.oval(142, 102, 13, 8, 0.3).fill(k.gold, 0.2);
  p.oval(134, 362, 76, 9).fill(POSTER.museum.tagEdge, 0.7);
  drawn(p, [[104, 346, 1], [162, 346, 1], [156, 364, 1], [110, 364, 1]], k.bowlDark, k.ink, 1.8);
  drawn(p, [[66, 268, 1], [70, 310], [94, 342], [133, 351], [172, 342], [196, 310], [200, 268, 1], [133, 276]], p.across(66, 200, [k.bowlLight, 0], [k.bowl, 0.3], [k.bowl, 0.62], [k.bowlDark, 1]), k.ink, 2.2, () => {
    // The glaze ran, and stopped above the foot.
    shape(p, [[60, 318, 1], [88, 330], [104, 324], [126, 338], [150, 330], [178, 334], [206, 316, 1], [206, 370, 1], [60, 370, 1]]).fill(k.bowlDark, 0.75);
    ink(p, k.gold, [[[150, 262, 3.4], [146, 288, 2.2], [156, 304, 3], [148, 326, 2], [152, 352, 2.6]], [[155, 303, 2.4], [176, 314, 1.6], [188, 336, 2]], [[146, 288, 2], [122, 298, 1.4], [112, 318, 0.6]]]);
    ink(p, W, [[[80, 282, 0.6], [84, 304, 5], [94, 322, 0.6]]], 0.4);
  });
  drawn(p, ring(133, 268, 67, 13), k.bowlDark, k.ink, 2, () => {
    shape(p, [[66, 274, 1], [133, 271], [200, 274, 1], [200, 284, 1], [66, 284, 1]]).fill(k.bowl);
    p.oval(120, 274, 20, 4.4).fill(k.moon, 0.85);
  });
}

/** Snow under a lens: one great crystal, and two not yet grown. */
export function snowCrystal(p: Print): void {
  const k = POSTER_SEASONS.museum;
  shade(p, 130, 222, 96);
  p.at(128, 218, 0.12, 2.9, () => {
    crystal(p, k.flake, 2.2);
    for (const r of [7, 12.4]) {
      p.corners(Array.from({ length: 6 }, (_, i) => [Math.sin(((i + 0.5) / 6) * TAU) * r, -Math.cos(((i + 0.5) / 6) * TAU) * r] as const)).stroke(k.navy, 1, 0.6);
    }
    rays(p, 6, 0, 24, k.navy, 0.7);
    rays(p, 12, 3, 8, k.navy, 0.5);
  });
  p.at(70, 92, 0.3, 0.9, () => crystal(p, k.flake, 2, false));
  p.at(178, 354, 0.1, 1.1, () => crystal(p, k.flake, 1.8, false));
}

/** The emperor and the empress, folded of paper. */
export function paperDolls(p: Print): void {
  const k = POSTER_SEASONS.museum;
  p.oval(130, 366, 92, 9).fill(POSTER.museum.tagEdge, 0.7);
  for (const [x, outer, dark, inner] of [[84, k.navy, k.navyDark, k.gold], [172, k.red, k.redDark, k.moon]] as const) p.at(x, 362, 0, 1, () => {
    const she = outer === k.red;
    drawn(p, [[0, -98, 1], [34, -30], [46, 0, 1], [-46, 0, 1], [-34, -30]], outer, k.ink, 2, () => {
      p.corners([[4, -110], [16, 4], [60, 4], [60, -110]]).fill(dark, 0.75);
      for (const [dx, dy] of [[-26, -14], [-14, -40], [24, -12], [14, -44]] as const) p.at(dx, dy, 0, 0.26, () => (she ? blossom(p, k.paper, k.moon, k.moon) : p.corners([[0, -22], [13, 0], [0, 22], [-13, 0]]).fill(k.gold)));
      p.corners([[0, -96], [17, -58], [0, -18], [-17, -58]]).fill(k.paper);
      p.corners([[0, -84], [11, -57], [0, -28], [-11, -57]]).fill(inner);
      ink(p, k.ink, [[[-17, -60, 0.8], [0, -18, 1.6], [17, -60, 0.8]], [[0, -18, 1.4], [2, 0, 0.8]]]);
    });
    drawn(p, [[-13, -104], [0, -118], [13, -104], [10, -90], [0, -84], [-10, -90]], k.paper, k.ink, 1.8);
    if (she) {
      drawn(p, [[-15, -98, 1], [-16, -114], [0, -125], [16, -114], [15, -98, 1], [9, -110], [-9, -110]], k.ink, k.ink, 1);
      ink(p, k.gold, [[[-10, -124, 1], [0, -130, 2.4], [10, -124, 1]], [[0, -130, 2], [0, -137, 1]]]);
    } else {
      drawn(p, [[-13, -104, 1], [-12, -117], [0, -122], [12, -117], [13, -104, 1], [0, -111]], k.ink, k.ink, 1);
      drawn(p, [[-4, -119, 1], [-3, -146], [3, -147], [5, -119, 1]], k.ink, k.ink, 1);
    }
  });
}

// ---- A tea for the cold ----

/** What the tea is poured into, and its inks (palette.ts, POSTER_SEASONS.tea). */
type Cup = (typeof POSTER_SEASONS.tea)['autumn' | 'winter' | 'spring'];

/** A tall cup without a handle, as large as the glass of the summer, and its steam up out of the sheet. */
export const hotCup = (k: { readonly [Ink in keyof Cup]: number }, on: (p: Print) => void) => (p: Print): void => {
  p.oval(134, 374, 104, 11).fill(POSTER.barleyTea.glassEdge, 0.55);
  steam(p, POSTER_SEASONS.tea.steam, [[88, 168, 190, 16], [134, 176, 230, -18], [182, 168, 180, 14]], 0.9);
  drawn(p, [[46, 196, 1], [50, 262], [62, 330], [76, 366], [90, 374], [134, 377], [178, 374], [192, 366], [206, 330], [218, 262], [222, 196, 1], [134, 214]], p.across(46, 222, [k.bowl, 0], [k.bowl, 0.58], [k.bowlDark, 1]), k.line, 2.8, () => {
    on(p);
    shape(p, [[174, 190, 1], [180, 260], [168, 330], [150, 384, 1], [230, 384, 1], [230, 190, 1]]).fill(k.bowlDark, 0.7);
    ink(p, W, [[[66, 224, 1], [70, 268, 8], [80, 318, 1]], [[88, 340, 0.6], [93, 352, 4], [100, 360, 0.6]]], 0.75);
  });
  drawn(p, ring(134, 196, 88, 22), k.bowl, k.line, 2.6, () => {
    p.oval(134, 205, 78, 17).fill(p.across(56, 212, [k.teaLit, 0], [k.tea, 0.45], [k.tea, 1]));
    p.oval(106, 200, 22, 4.4, -0.05).fill(W, 0.6);
    p.oval(140, 208, 9, 2).fill(W, 0.45);
  });
};

/** Glaze poured over the rim, run down unevenly. */
export const poured = (glaze: number) => (p: Print): void => {
  shape(p, [[40, 180, 1], [44, 270], [62, 262], [80, 292], [102, 276], [124, 306], [146, 282], [166, 296], [188, 268], [206, 284], [230, 258, 1], [230, 180, 1]]).fill(glaze);
  ink(p, W, [[[52, 262, 0.5], [64, 254, 2], [80, 284, 2.6], [100, 268, 0.5]]], 0.35);
};
/** A band of brushed rings and crystals, blue on white. */
export const banded = (glaze: number) => (p: Print): void => {
  for (const [y, w] of [[238, 5], [248, 2], [334, 2], [343, 5]] as const) p.curve([[40, y - 6], [134, y + 12], [230, y - 6]], true).stroke(glaze, w, 0.9);
  for (const [x, y] of [[84, 286], [134, 296], [184, 286]] as const) p.at(x, y, 0.1, 0.86, () => crystal(p, glaze, 2.6));
};
/** Young leaves in a few strokes. */
export const sprig = (glaze: number) => (p: Print): void => {
  ink(p, glaze, [[[76, 346, 1], [112, 304, 4], [158, 252, 1.4]]]);
  for (const [x, y, turn, s] of [[96, 318, -0.9, 1], [118, 306, 1.5, 1.05], [122, 282, -0.7, 1.1], [146, 272, 1.6, 0.95], [158, 250, 0.5, 1]] as const) {
    p.at(x, y, turn, s, () => {
      shape(p, [[0, 0, 1], [-11, -16], [0, -38, 1], [11, -16]]).fill(glaze);
      ink(p, W, [[[0, -4, 0.6], [0, -30, 0.3]]], 0.5);
    });
  }
};

// ---- Sweets on the long plate ----

/** Bean jelly with whole chestnuts in it, on a red leaf. */
export function chestnutJelly(p: Print): void {
  const k = POSTER_SEASONS.sweets;
  const nut = (x: number, y: number, r: number, low: number): void => {
    drawn(p, ring(x, y, r, r * low), k.chestnut, POSTER.wagashi.line, 1.2, () => p.oval(x + r * 0.4, y + r * 0.4, r * 0.9, r * low * 0.8).fill(k.chestnutDark, 0.7));
  };
  const inks = { ...POSTER.wagashi, leaf: k.leafRed, leafShade: k.leafRedShade, leafPale: k.leafRedPale, leafLine: k.leafRedLine };
  jellyBar(p, inks, (face) => {
    if (face === 'bar') for (const [x, y, r] of [[238, 286, 11], [271, 292, 13], [306, 283, 11], [338, 293, 11]] as const) nut(x, y, r, 0.9);
    else for (const [x, y, r] of [[-8, 3, 8], [12, -4, 9], [4, -19, 7]] as const) nut(x, y, r, 0.72);
  });
}

/** Two hares of white bean paste, a leaf for their ears' green. */
export function snowHares(p: Print): void {
  const k = POSTER_SEASONS.sweets;
  const g = POSTER.wagashi;
  for (const [x, y, s] of [[392, 306, 0.84], [270, 314, 1.1]] as const) p.at(x, y, 0, s, () => {
    p.oval(4, 14, 62, 9).fill(g.plateLine, 0.5);
    drawn(p, [[-58, 8], [-54, -18], [-34, -42], [-4, -52], [30, -46], [53, -24], [60, 4], [48, 15], [0, 19], [-46, 16]], k.bun, k.bunLine, 1.8, () => {
      shape(p, [[22, -58, 1], [34, -24], [12, 2], [-30, 9], [-66, 8, 1], [-66, 26, 1], [70, 26, 1], [70, -58, 1]]).fill(k.bunShade, 0.8);
      p.oval(-28, -28, 12, 6, -0.7).fill(W, 0.95);
    });
    for (const [ex, ey, turn] of [[-16, -42, -0.95], [-2, -46, -0.5]] as const) p.at(ex, ey, turn, 1, () => drawn(p, [[0, 6, 1], [-8, -10], [2, -37, 1], [9, -10]], g.leaf, g.leafLine, 1.4, () => {
      p.corners([[1, 8], [2, -38], [12, -38], [12, 8]]).fill(g.leafShade);
      ink(p, g.leafPale, [[[0, 2, 1.6], [2, -30, 0.4]]]);
    }));
    p.oval(-42, -8, 4).fill(k.eye);
    p.oval(-43.4, -9.4, 1.3).fill(W);
  });
}

/** Two rice cakes in salted cherry leaves. */
export function cherryCakes(p: Print): void {
  for (const [x, y, s, turn] of [[394, 304, 1.72, 0.1], [272, 308, 2.1, -0.06]] as const) p.at(x, y, turn, 1, () => leafCake(p, s));
  strewn(p, blossom, [[330, 326, 0.4, 0.5]]);
  strewn(p, petal, [[196, 320, 1.1, 0.9], [462, 322, 2, 0.9]]);
}

// ---- The newspaper's picture of the day, black on grey ----

const news = POSTER.newspaper;
/** A photograph, and nothing of it past its edge. */
const photo = (tone: number, picture: (p: Print) => void) => (p: Print): void => {
  p.box(-46, -84, 150, 108, tone);
  p.inside(() => p.corners([[-46, -84], [104, -84], [104, 24], [-46, 24]]), () => picture(p));
};
const roofs = (p: Print, tone: number): void => p.corners([[-46, 24], [-46, 8], [-28, -4], [-8, 8], [-8, 12], [14, 12], [32, 2], [52, 12], [52, 6], [76, -6], [104, 8], [104, 24]]).fill(tone);

export const newsMoon = photo(news.night, (p) => {
  p.oval(44, -40, 27).fill(news.white);
  p.oval(36, -46, 6, 4, 0.4).fill(news.grey, 0.5);
  p.oval(52, -32, 8, 5, -0.3).fill(news.grey, 0.45);
  for (const [x, y, w] of [[10, -34, 54], [60, -52, 40], [-30, -60, 40]] as const) p.oval(x, y, w / 2, 2.6).fill(news.grey, 0.75);
  roofs(p, news.ink);
  // Pampas grass before it.
  for (const [x, lean] of [[-34, 0.1], [-24, 0.24], [-14, 0.36]] as const) ink(p, news.pale, [[[x, 24, 1.6], [x + lean * 20, -12, 1.4], [x + lean * 60, -38, 1]], [[x + lean * 42, -24, 1], [x + lean * 74, -44, 6], [x + lean * 122, -47, 0.8]]]);
});
export const newsSnow = photo(news.grey, (p) => {
  p.ridge([[-46, -18], [-10, -40], [24, -28], [60, -50], [104, -26]], 24, news.pale);
  roofs(p, news.white);
  p.corners([[-46, 24], [-46, 16], [104, 16], [104, 24]]).fill(news.ink);
  // A snowman before the houses.
  p.oval(28, 2, 21, 20).fill(news.white);
  p.oval(28, 2, 21, 20).stroke(news.night, 1.4);
  p.oval(28, -27, 14, 13.4).fill(news.white);
  p.oval(28, -27, 14, 13.4).stroke(news.night, 1.4);
  p.corners([[16, -36], [41, -35], [37, -52], [22, -53]]).fill(news.ink);
  for (const [x, y, r] of [[23, -29, 1.9], [33, -29, 1.9], [28, -3, 2], [28, 7, 2]] as const) p.oval(x, y, r).fill(news.ink);
  p.c.beginPath();
  for (let i = 0; i < 46; i++) {
    const [x, y] = [-42 + ((i * 47) % 143), -80 + ((i * 29) % 98)];
    p.c.moveTo(x + 1.7, y);
    p.c.arc(x, y, 1.7, 0, TAU);
  }
  p.fill(news.white);
});
export const newsBloom = photo(news.pale, (p) => {
  p.ridge([[-46, -6], [0, -18], [50, -8], [104, -20]], 24, news.grey);
  ink(p, news.ink, [[[22, 26, 15], [26, -6, 9], [20, -36, 6], [8, -56, 2]], [[25, -10, 7], [46, -34, 4], [62, -50, 1.4]], [[22, -24, 5], [-4, -38, 3], [-20, -42, 1]]]);
  for (const [x, y, r] of [[-20, -48, 19], [8, -62, 22], [40, -60, 21], [66, -46, 19], [-4, -36, 14], [48, -36, 15], [22, -44, 14]] as const) {
    p.oval(x, y, r, r * 0.82).fill(news.white);
    p.oval(x + r * 0.2, y + r * 0.3, r * 0.6, r * 0.36).fill(news.pale);
  }
  p.c.beginPath();
  for (let i = 0; i < 26; i++) {
    const [x, y] = [-40 + ((i * 53) % 138), -26 + ((i * 31) % 48)];
    p.c.moveTo(x + 1.5, y);
    p.c.arc(x, y, 1.5, 0, TAU);
  }
  p.fill(news.white);
});

// ---- For the house, in the coil's place ----

/** An earthen pot for rice over its flame, as large as the coil was. */
export const ricePot = (p: Print): void => p.at(34, 30, 0, 0.93, () => pot(p));
function pot(p: Print): void {
  const k = POSTER_SEASONS.house;
  const [x, y] = [452, 306];
  p.oval(x, y + 96, 150, 16).fill(POSTER.mosquitoCoil.tray, 0.8);
  p.oval(x, y + 86, 120, 30).fill(p.round(x, y + 86, 110, [k.flame, 0, 0.8], [k.flame, 1, 0]));
  steam(p, POSTER.mosquitoCoil.smoke, [[x - 62, y - 62, 112, 14], [x - 6, y - 70, 128, -16], [x + 52, y - 62, 104, 12]], 0.55);
  // The body, glazed above and bare below, and its two ears.
  for (const side of [-1, 1]) drawn(p, [[x + side * 122, y - 6, 1], [x + side * 150, y - 10], [x + side * 158, y + 4], [x + side * 146, y + 18], [x + side * 118, y + 22, 1]], k.clay, k.clayLine, 2.6);
  drawn(p, [[x - 132, y - 18, 1], [x - 130, y + 22], [x - 104, y + 66], [x - 58, y + 88], [x, y + 92], [x + 58, y + 88], [x + 104, y + 66], [x + 130, y + 22], [x + 132, y - 18, 1]], k.clay, k.clayLine, 3, () => {
    shape(p, [[x - 140, y - 30, 1], [x - 140, y + 28], [x - 86, y + 36], [x, y + 42], [x + 86, y + 36], [x + 140, y + 28], [x + 140, y - 30, 1]]).fill(k.glaze);
    ink(p, k.clayDark, [[[x - 126, y + 12, 1.5], [x, y + 26, 3], [x + 126, y + 12, 1.5]]], 0.7);
    for (const dx of [-72, 0, 72]) p.at(x + dx, y + 10, 0, 0.7, () => blossom(p, k.clay, k.clayDark, k.clayDark));
    shape(p, [[x + 72, y - 30, 1], [x + 84, y + 30], [x + 20, y + 98, 1], [x + 150, y + 98, 1], [x + 150, y - 30, 1]]).fill(k.clayDark, 0.42);
    ink(p, W, [[[x - 116, y - 8, 1], [x - 112, y + 22, 8], [x - 94, y + 50, 1]]], 0.6);
  });
  // Rice, heaped a little over the rim, its grains on end; the lid lies behind.
  drawn(p, ring(x, y - 20, 134, 34), k.glaze, k.clayLine, 2.8, () => {
    shape(p, ring(x, y - 16, 121, 28)).fill(k.clayDark);
    drawn(p, [[x - 118, y - 12], [x - 92, y - 34], [x - 40, y - 47], [x + 16, y - 49], [x + 74, y - 40], [x + 116, y - 12], [x + 70, y + 6], [x, y + 11], [x - 70, y + 6]], k.rice, k.riceShade, 2, () => {
      shape(p, [[x + 46, y - 60, 1], [x + 60, y - 24], [x - 20, y - 4], [x - 130, y - 4, 1], [x - 130, y + 20, 1], [x + 130, y + 20, 1], [x + 130, y - 60, 1]]).fill(k.riceShade, 0.6);
      const grains: Nib[][] = [];
      for (let i = 0; i < 70; i++) {
        const [gx, gy] = [x - 100 + ((i * 61) % 200), y - 44 + ((i * 23) % 48)];
        const turn = (i * 2.4) % 3.1;
        const [dx, dy] = [Math.cos(turn) * 5, Math.sin(turn) * 3.2];
        grains.push([[gx - dx, gy - dy, 1], [gx, gy, 4], [gx + dx, gy + dy, 1]]);
      }
      ink(p, k.riceShade, grains.map((g) => g.map(([a, b, w]): Nib => [a + 1, b + 1.6, w])), 0.9);
      ink(p, k.rice, grains);
    });
  });
}

/** A hot-water bottle in its knitted cover. */
export const waterBottle = (p: Print): void => p.at(36, 26, 0, 0.94, () => bottle(p));
function bottle(p: Print): void {
  const k = POSTER_SEASONS.house;
  p.oval(462, 388, 146, 14).fill(POSTER.mosquitoCoil.tray, 0.85);
  const BODY: Dot[] = [[462, 172], [500, 176], [540, 192], [572, 222], [590, 268], [588, 322], [566, 366], [516, 388], [462, 392], [408, 388], [358, 366], [336, 322], [334, 268], [352, 222], [384, 192], [424, 176]];
  drawn(p, BODY, k.knit, k.tinLine, 3, () => {
    // A pale band of crystals, and its stitches above and below, row on row.
    shape(p, [[330, 246, 1], [462, 236], [594, 246, 1], [594, 322, 1], [462, 332], [330, 322, 1]]).fill(k.rice);
    for (const x of [372, 432, 492, 552]) p.at(x, 285 - Math.abs(x - 462) * 0.05, 0.05, 1.2, () => crystal(p, k.knit, 4));
    const stitches: Nib[][] = [];
    for (const y of [176, 192, 208, 224, 334, 350, 366, 382]) for (let i = 0; i < 17; i++) {
      const x = 332 + i * 15.6;
      stitches.push([[x, y, 0.6], [x + 4, y + 7, 3], [x + 7.8, y + 12.5, 0.6]], [[x + 15.6, y, 0.6], [x + 11.6, y + 7, 3], [x + 7.8, y + 12.5, 0.6]]);
    }
    ink(p, k.knitDark, stitches, 0.34);
    shape(p, [[520, 160, 1], [546, 240], [532, 330], [470, 400, 1], [610, 400, 1], [610, 160, 1]]).fill(k.knitDark, 0.42);
    ink(p, k.knitLight, [[[352, 250, 1], [368, 216, 12], [404, 192, 1]]], 0.7);
  });
  // Drawn close with a cord under the neck, and the brass cap.
  drawn(p, [[430, 180, 1], [424, 152], [436, 146, 1], [462, 150], [488, 146, 1], [500, 152], [494, 180, 1], [462, 188]], k.knit, k.tinLine, 2.6, () => {
    ink(p, k.knitDark, [[[442, 148, 1], [444, 184, 3]], [[462, 150, 1], [462, 186, 3]], [[482, 148, 1], [480, 184, 3]]], 0.7);
  });
  drawn(p, [[440, 152, 1], [438, 124], [444, 118], [462, 115], [480, 118], [486, 124], [484, 152, 1], [462, 156]], k.tin, k.tinLine, 2.4, () => {
    p.box(468, 110, 24, 50, k.tinDark, 0.75);
    ink(p, k.tinLight, [[[447, 124, 1], [447, 138, 5], [447, 150, 1]]]);
  });
  ink(p, k.rice, [[[426, 178, 4], [462, 186, 6], [498, 178, 4]], [[462, 184, 4], [448, 204, 5], [440, 222, 3]], [[464, 184, 4], [480, 202, 5], [484, 224, 3]]]);
  for (const [x, y] of [[439, 228], [485, 230]] as const) {
    drawn(p, ring(x, y, 10), k.rice, k.riceShade, 1.6);
    p.at(x, y, 0.2, 1, () => rays(p, 9, 3, 9, k.riceShade, 1.2));
  }
}

/** Wool folded for the summer, a bag of scent tied on it. */
export const foldedWool = (p: Print): void => p.at(32, 24, 0, 0.95, () => wool(p));
function wool(p: Print): void {
  const k = POSTER_SEASONS.house;
  p.oval(466, 392, 142, 12).fill(POSTER.mosquitoCoil.tray, 0.85);
  for (const [y, tone, dark, light, w] of [[352, k.wool, k.woolDark, k.riceShade, 132], [304, k.knit, k.knitDark, k.knitLight, 126], [256, k.glaze, k.riceShade, k.rice, 120]] as const) {
    drawn(p, [[462 - w, y - 16], [462 - w + 14, y - 30], [462, y - 34], [462 + w - 14, y - 30], [462 + w, y - 16], [462 + w, y + 18], [462 + w - 16, y + 30], [462, y + 33], [462 - w + 14, y + 30], [462 - w, y + 16]], tone, k.woolLine, 2.6, () => {
      shape(p, [[300, y + 6, 1], [460, y + 12], [640, y + 2, 1], [640, y + 40, 1], [300, y + 40, 1]]).fill(dark, 0.55);
      ink(p, k.woolLine, [[[462 - w, y + 2, 1.4], [440, y + 6, 2.4], [462 + w - 18, y, 1]]], 0.75);
      ink(p, light, [[[462 - w + 12, y - 20, 1], [430, y - 26, 6], [520, y - 24, 1]]], 0.7);
      const ribs: Nib[][] = [];
      for (let i = 0; i < 20; i++) ribs.push([[462 - w + 12 + i * 13, y + 10, 0.6], [462 - w + 14 + i * 13, y + 18, 2], [462 - w + 12 + i * 13, y + 28, 0.6]]);
      ink(p, dark, ribs, 0.7);
    });
  }
  // The bag, standing on them: cloth gathered by a cord, a blossom dyed on it.
  p.oval(474, 226, 62, 7).fill(k.riceShade, 0.8);
  drawn(p, [[440, 150, 1], [424, 176], [414, 206], [424, 226], [472, 231], [522, 226], [532, 206], [520, 176], [506, 150, 1], [473, 156]], k.cloth, k.clothLine, 2.6, () => {
    p.at(464, 194, 0.15, 1.15, () => blossom(p, k.rice, k.knitLight, k.clothDark));
    shape(p, [[500, 140, 1], [508, 190], [490, 236, 1], [544, 236, 1], [544, 140, 1]]).fill(k.clothDark, 0.65);
    ink(p, k.clothDark, [[[452, 154, 3], [446, 168, 1]], [[472, 156, 3], [473, 168, 1]], [[492, 154, 3], [498, 170, 1]]]);
    ink(p, k.clothLight, [[[430, 196, 1], [434, 178, 5], [444, 162, 1]]], 0.8);
  });
  drawn(p, [[444, 146, 1], [430, 120, 1], [452, 128], [466, 116, 1], [480, 127], [512, 114, 1], [502, 146, 1], [473, 151]], k.clothLight, k.clothLine, 2.4, () => p.corners([[478, 110], [476, 156], [520, 156], [520, 110]]).fill(k.cloth));
  ink(p, k.knitDark, [[[438, 149, 6], [473, 155, 8], [508, 149, 6]], [[474, 154, 4], [450, 166, 6], [452, 176, 3]], [[474, 154, 4], [500, 168, 6], [496, 178, 3]], [[474, 154, 3.6], [470, 190, 2.6]]]);
  ink(p, k.knit, [[[438, 148, 4], [473, 154, 6], [508, 148, 4]], [[474, 153, 2.4], [450, 165, 3.6], [452, 175, 1.4]], [[474, 153, 2.4], [500, 167, 3.6], [496, 177, 1.4]]]);
  strewn(p, petal, [[372, 214, 1.2, 1.3], [562, 220, 2.3, 1.2], [548, 130, 0.4, 1.3], [392, 130, 2, 1.2]]);
}

// ---- The rally's ----

/** The new rice as the farm shop sells it. */
export const shopRice = (p: Print): void => p.at(-4, 2, 0, 0.86, () => riceBag(p));
export const prizeRice = (p: Print): void => p.at(-14, 8, 0.1, 1.68, () => riceBag(p));
/** A box of fruit, heaped. */
const fruitBox = (fruit: (p: Print) => void, places: readonly (readonly [number, number, number, number])[]) => (p: Print): void => {
  const k = POSTER_SEASONS.rally;
  drawn(p, [[-76, -8, 1], [60, -8, 1], [60, 14, 1], [-76, 14, 1]], k.boxDark, k.line, 1.8);
  strewn(p, fruit, places);
  drawn(p, [[-78, 10, 1], [62, 10, 1], [60, 70, 1], [-76, 70, 1]], k.box, k.line, 2.2, () => {
    p.box(-80, 38, 150, 4, k.line, 0.55);
    p.box(22, 0, 50, 80, k.boxDark, 0.5);
    ink(p, k.boxDark, [[[-70, 22, 0.5], [-30, 25, 2], [10, 21, 0.5]], [[-60, 54, 0.5], [-10, 51, 2], [40, 55, 0.5]]]);
  });
};
export const prizeMandarins = fruitBox(mandarins, [[22, -18, 0.3, 0.95], [-42, -16, -0.2, 0.95], [-10, -24, 0, 1.05]]);
export const prizeStrawberries = fruitBox(strawberries, [[30, -14, 0.2, 0.95], [-46, -13, -0.2, 0.95], [-8, -20, 0, 1.05]]);

/** The signs on the stamps: pieces of one colour on the card's. */
type Sign = (p: Print, colour: number, card: number) => void;
export const mapleSign: Sign = (p, colour, card) => p.at(0, 1, 0, 1.12, () => maple(p, colour, colour, card));
export const crystalSign: Sign = (p, colour) => p.at(0, 0, 0, 1, () => crystal(p, colour, 3.6));
export const blossomSign: Sign = (p, colour, card) => p.at(0, 1, 0, 1.06, () => blossom(p, colour, colour, card));
export const chestnutSign: Sign = (p, colour, card) => {
  shape(p, [[0, -23, 1], [10, -12], [21, 4], [18, 16, 1], [0, 20], [-18, 16, 1], [-21, 4], [-10, -12]]).fill(colour);
  ink(p, card, [[[-17, 9, 1], [0, 12, 3], [17, 9, 1]], [[-9, -4, 1], [-11, 2, 3]]]);
};
export const snowmanSign: Sign = (p, colour, card) => {
  p.oval(0, 11, 16, 13).fill(colour);
  p.oval(0, -9, 11).fill(colour);
  p.corners([[-9, -16], [9, -16], [6, -26], [-6, -26]]).fill(colour);
  ink(p, card, [[[-11, -16, 2], [11, -16, 2]], [[-11, 0, 2], [0, 2, 3], [11, 0, 2]]]);
  for (const [x, y] of [[-4, -9], [4, -9], [0, 8], [0, 15]] as const) p.oval(x, y, 1.9).fill(card);
};
export const mandarinSign: Sign = (p, colour, card) => {
  p.oval(0, 5, 20, 17).fill(colour);
  shape(p, [[1, -12, 1], [4, -23], [18, -25, 1], [14, -13]]).fill(colour);
  p.at(0, -8, 0, 1, () => rays(p, 5, 1, 6, card, 2.4));
  ink(p, card, [[[-13, 3, 1], [-11, 11, 3], [-5, 16, 1]]]);
};
export const butterflySign: Sign = (p, colour, card) => {
  for (const side of [-1, 1]) {
    shape(p, [[side * 2, -2, 1], [side * 10, -20], [side * 23, -20], [side * 23, -6], [side * 12, 2, 1], [side * 20, 9], [side * 14, 20], [side * 4, 14]]).fill(colour);
    p.oval(side * 15, -11, 3.6).fill(card);
    ink(p, colour, [[[side, -10, 2], [side * 5, -24, 1.4]]]);
  }
  ink(p, colour, [[[0, -12, 3], [0, 4, 5], [0, 18, 2]]]);
};
export const tulipSign: Sign = (p, colour, card) => {
  shape(p, [[-12, -22, 1], [-5, -13], [0, -24, 1], [5, -13], [12, -22, 1], [13, -5], [0, 4], [-13, -5]]).fill(colour);
  ink(p, colour, [[[0, 2, 4], [0, 23, 4]], [[0, 22, 1], [-13, 12, 6], [-17, -1, 1]], [[0, 22, 1], [13, 12, 6], [17, -1, 1]]]);
  ink(p, card, [[[-5, -12, 1.4], [-4, -3, 1]], [[5, -12, 1.4], [4, -3, 1]]]);
};

