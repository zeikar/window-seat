import { POSTER, POSTER_SEASONS } from '../../../palette';
import { drawn, ink, ring, shape, type Dot, type Nib } from '../pen';
import type { Print } from '../print';

/*
 * Small things of the other three seasons, drawn with the sheets' pen about their own middle: leaves, blossoms and crystals some
 * 40 units across, and what the farm shop sells, as tall as its summer vegetables are (sheets.ts), some 60.
 */

const t = POSTER_SEASONS.things;
const v = { ...POSTER.farmShop, ...POSTER_SEASONS.farm };
const TAU = Math.PI * 2;

/** A maple's leaf: seven points about its foot, which lies at the bottom. */
export function maple(p: Print, lit: number = t.red, shade: number = t.redDeep, line: number = t.redLine): void {
  const points = [14, 22, 27, 30, 27, 22, 14];
  const dots: Dot[] = [[0, 9, 1]];
  points.forEach((long, i) => {
    const turn = -2.35 + (i * 4.7) / (points.length - 1);
    const at = (r: number, by: number): readonly [number, number] => [Math.sin(turn + by) * r, 5 - Math.cos(turn + by) * r];
    dots.push([...at(long * 0.55, -0.2)], [...at(long, 0), 1], [...at(long * 0.55, 0.2)]);
    if (i < points.length - 1) dots.push([...at(8, 0.39), 1]);
  });
  drawn(p, dots, lit, line, 1.3, () => p.corners([[0, 9], [0, -34], [34, -34], [34, 34], [0, 34]]).fill(shade, 0.55));
  ink(p, line, [[[0, 7, 1.4], [0, -21, 0.3]], [[0, 6, 1.2], [-15, -9, 0.3]], [[0, 6, 1.2], [15, -9, 0.3]], [[0, 7, 1.8], [3, 23, 1.4]]], 0.8);
}

/** A ginkgo's leaf, a fan on its stalk. */
export function ginkgo(p: Print): void {
  drawn(p, [[0, 14, 1], [-10, 2], [-24, -10, 1], [-14, -19], [-2, -19], [0, -11, 1], [3, -19], [15, -18], [24, -9, 1], [10, 3]], t.gold, t.goldLine, 1.3, () => {
    p.corners([[0, 16], [2, -24], [30, -24], [30, 12]]).fill(t.goldDeep, 0.5);
    ink(p, t.goldLine, [-0.9, -0.5, 0.5, 0.9].map((a): Nib[] => [[0, 12, 0.9], [Math.sin(a) * 24, 10 - Math.cos(a) * 24, 0.2]]), 0.5);
  });
  ink(p, t.goldLine, [[[0, 13, 1.8], [4, 28, 1.4]]]);
}

export function acorn(p: Print): void {
  drawn(p, [[-9, -3, 1], [-10, 8], [-5, 17], [0, 21, 1], [5, 17], [10, 8], [9, -3, 1]], t.nut, t.nutLine, 1.4, () => {
    shape(p, [[3, -6, 1], [5, 8], [-1, 24, 1], [14, 24, 1], [14, -6, 1]]).fill(t.nutDeep, 0.7);
    ink(p, t.cream, [[[-5, 1, 0.4], [-6, 8, 2.6], [-3, 14, 0.4]]], 0.8);
  });
  drawn(p, [[-12, -2, 1], [-11, -10], [0, -15], [11, -10], [12, -2, 1], [0, 0]], t.husk, t.nutLine, 1.4, () => {
    for (let i = -2; i <= 2; i++) p.corners([[i * 5 - 5, -16], [i * 5 + 3, 2]], true).stroke(t.nutLine, 0.9, 0.5);
    for (let i = -2; i <= 2; i++) p.corners([[i * 5 + 5, -16], [i * 5 - 3, 2]], true).stroke(t.nutLine, 0.9, 0.5);
  });
  ink(p, t.nutLine, [[[0, -14, 2.6], [2, -21, 2]]]);
}

/** A cherry's blossom, face on, `open` wide. */
export function blossom(p: Print, pale: number = t.petal, deep: number = t.petalDeep, line: number = t.petalLine): void {
  for (let i = 0; i < 5; i++) {
    p.at(0, 0, (i / 5) * TAU, 1, () => {
      drawn(p, [[0, 0, 1], [-9, -9], [-8, -19], [-3, -23, 1], [0, -19.6, 1], [3, -23, 1], [8, -19], [9, -9]], pale, line, 0.9, () => p.oval(0, -1, 10, 11).fill(p.round(0, 0, 13, [deep, 0, 0.95], [deep, 1, 0])));
    });
  }
  for (let i = 0; i < 9; i++) {
    const [x, y] = [Math.sin((i / 9) * TAU + 0.3) * 7.4, Math.cos((i / 9) * TAU + 0.3) * 7.4];
    ink(p, line, [[[0, 0, 0.7], [x, y, 0.5]]], 0.8);
    p.oval(x, y, 1.3).fill(t.pollen);
  }
}

/** One petal come down. */
export function petal(p: Print): void {
  drawn(p, [[0, 9, 1], [-7, 1], [-5, -7], [-2, -10, 1], [0, -7.4, 1], [2, -10, 1], [5, -7], [7, 1]], t.petal, t.petalLine, 0.8, () => shape(p, [[1, -12, 1], [2, 0], [0, 12, 1], [10, 10, 1], [10, -12, 1]]).fill(t.petalDeep, 0.5));
}

/** A crystal of snow in strokes `thick`, its six arms each alike; `rich`: with the small branches of one seen near. */
export function crystal(p: Print, colour: number, thick: number, rich = true): void {
  const { c } = p;
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    const turn = (i / 6) * TAU;
    const at = (r: number, off: number): readonly [number, number] => [Math.sin(turn) * r + Math.cos(turn) * off, -Math.cos(turn) * r + Math.sin(turn) * off];
    c.moveTo(0, 0);
    c.lineTo(...at(24, 0));
    for (const [r, l] of rich ? ([[9, 5], [15, 7], [20, 4]] as const) : ([[14, 7]] as const)) for (const side of [-1, 1]) {
      c.moveTo(...at(r, 0));
      c.lineTo(...at(r + l * 0.7, side * l));
    }
  }
  p.stroke(colour, thick);
}

/** Snow lying on something: a soft heap from x0 to x1, its foot on `y`, `deep` in the middle. */
export function heap(p: Print, x0: number, x1: number, y: number, deep: number, line: number = t.snowLine): void {
  const w = x1 - x0;
  const top: Dot[] = [[x0, y, 1], [x0 + w * 0.02, y - deep * 0.62], [x0 + w * 0.2, y - deep * 0.95], [x0 + w * 0.48, y - deep * 0.84], [x0 + w * 0.74, y - deep], [x0 + w * 0.97, y - deep * 0.66], [x1, y, 1], [x0 + w * 0.7, y + deep * 0.12], [x0 + w * 0.35, y - deep * 0.06]];
  drawn(p, top, t.snow, line, 1.2, () => shape(p, [[x0 - 4, y - deep * 0.18, 1], [x0 + w * 0.4, y - deep * 0.3], [x1 + 4, y - deep * 0.34, 1], [x1 + 4, y + deep, 1], [x0 - 4, y + deep, 1]]).fill(t.snowShade, 0.8));
}

// ---- The farm shop's ----

export function sweetPotatoes(p: Print): void {
  for (const [x, y, turn, s] of [[10, -9, 0.9, 0.94], [-6, 8, 0.66, 1.06]] as const) {
    p.at(x, y, turn, s, () => {
      drawn(p, [[-2, -34, 1], [7, -22], [13, 0], [9, 19], [2, 33, 1], [-7, 21], [-13, 2], [-9, -20]], v.yam, v.yamLine, 1.6, () => {
        shape(p, [[3, -38, 1], [6, -4], [-2, 24], [-6, 38, 1], [22, 38, 1], [22, -38, 1]]).fill(v.yamDark, 0.7);
        ink(p, v.box, [[[-5, -18, 0.4], [-8.4, -2, 3.2], [-6, 12, 0.4]]], 0.75);
        ink(p, v.yamLine, [[[-7, -12, 0.3], [-3, -11, 1.1], [1, -12, 0.3]], [[2, 4, 0.3], [6, 5, 1.1], [9, 4, 0.3]], [[-8, 15, 0.3], [-4, 16, 1.1], [-1, 15, 0.3]]], 0.7);
      });
    });
  }
}

export function pumpkin(p: Print): void {
  drawn(p, [[-36, 0], [-32, -17], [-16, -22], [0, -19], [16, -22], [32, -17], [36, 0], [31, 18], [14, 24], [0, 22], [-14, 24], [-31, 18]], v.gourd, v.line, 2, () => {
    shape(p, [[16, -30, 1], [20, 0], [2, 16], [-30, 20, 1], [-30, 34, 1], [44, 34, 1], [44, -30, 1]]).fill(v.gourdDark, 0.75);
    ink(p, v.line, [-25, -13, 0, 13, 25].map((x): Nib[] => [[x * 0.35, -20, 1], [x * 1.05, 0, 2], [x * 0.5, 23, 1]]), 0.75);
    for (const [x, y] of [[-27, -6], [-18, 8], [-7, -4], [-8, 13], [7, 5]] as const) p.oval(x, y, 2.6, 1.7).fill(v.leaf, 0.9);
    ink(p, v.box, [[[-28, -10, 0.4], [-22, -15, 3], [-14, -16, 0.4]]], 0.7);
  });
  drawn(p, [[-5, -18, 1], [-4, -29], [-8, -34, 1], [5, -35, 1], [4, -27], [6, -18, 1]], v.husk, v.huskLine, 1.4);
}

/** A bag of the year's new rice, its name on it. */
export function riceBag(p: Print): void {
  drawn(p, [[-27, -19, 1], [-31, 4], [-29, 32, 1], [0, 35], [29, 32, 1], [31, 4], [27, -19, 1]], v.sack, v.sackLine, 1.8, () => {
    shape(p, [[14, -24, 1], [19, 8], [12, 40, 1], [38, 40, 1], [38, -24, 1]]).fill(v.sackDark, 0.6);
    p.box(-22, -8, 38, 34, v.box);
    p.box(-22, -8, 38, 34, v.red, 0.08);
  });
  p.column('新米', -3, -6, { face: 'mincho', size: 15, weight: 900, ink: v.red, track: 0.02 });
  drawn(p, [[-27, -19, 1], [-22, -32, 1], [-10, -29], [0, -33, 1], [11, -29], [23, -32, 1], [27, -19, 1], [0, -16]], v.sack, v.sackLine, 1.6, () => p.box(6, -40, 30, 30, v.sackDark, 0.5));
  ink(p, v.red, [[[-27, -18.6, 3], [0, -15.4, 3.6], [27, -18.6, 3]]]);
}

export function persimmons(p: Print): void {
  for (const [x, y, r] of [[15, -7, 19], [-14, 7, 22]] as const) {
    drawn(p, [[x - r, y], [x - r * 0.84, y - r * 0.7], [x, y - r * 0.82], [x + r * 0.84, y - r * 0.7], [x + r, y], [x + r * 0.74, y + r * 0.76], [x, y + r * 0.9], [x - r * 0.74, y + r * 0.76]], v.kaki, v.kakiLine, 1.7, () => {
      shape(p, [[x + r * 0.5, y - r, 1], [x + r * 0.56, y], [x, y + r * 0.55], [x - r, y + r * 0.6, 1], [x - r, y + r, 1], [x + r, y + r, 1], [x + r, y - r, 1]]).fill(v.kakiDark, 0.85);
      p.oval(x - r * 0.5, y - r * 0.18, r * 0.16, r * 0.24, 0.3).fill(v.box, 0.85);
    });
    for (let i = 0; i < 4; i++) p.at(x, y - r * 0.62, (i / 4) * TAU + 0.5, r / 20, () => drawn(p, [[0, 0, 1], [5, -4], [3, -12, 1], [-5, -8]], v.green, v.line, 1));
    p.oval(x, y - r * 0.64, r * 0.1).fill(v.huskLine);
  }
}

export function chestnuts(p: Print): void {
  for (const [x, y, turn, s] of [[15, -11, 0.3, 0.9], [-15, -3, -0.25, 1], [7, 15, 0.08, 1.02]] as const) {
    p.at(x, y, turn, s, () => {
      drawn(p, [[0, -21, 1], [9, -12], [19, 2], [17, 13, 1], [0, 18], [-17, 13, 1], [-19, 2], [-9, -12]], v.nut, v.nutLine, 1.7, () => {
        shape(p, [[2, -24, 1], [7, -2], [4, 22, 1], [26, 22, 1], [26, -24, 1]]).fill(v.nutDark, 0.8);
        shape(p, [[-22, 9, 1], [0, 12], [22, 9, 1], [22, 24, 1], [-22, 24, 1]]).fill(v.husk);
        ink(p, v.box, [[[-5, -11, 0.4], [-11, -1, 3], [-11, 6, 0.4]]], 0.8);
      });
    });
  }
}

/** A bunch of grapes, `k` its own inks. */
export function grapes(p: Print): void {
  ink(p, v.huskLine, [[[0, -20, 2.4], [2, -36, 3]], [[-7, -37, 2], [2, -36, 2.6], [12, -38, 1.4]]]);
  const rows = [[-20, [-20, -8, 5, 17]], [-9, [-22, -11, 1, 13, 23]], [2, [-16, -4, 9, 19]], [13, [-10, 2, 13]], [23, [-4, 7]], [32, [2]]] as const;
  for (const [y, xs] of rows) for (const x of xs) {
    drawn(p, ring(x, y, 7.6), v.plum, v.plumLine, 1.1, () => {
      shape(p, [[x + 3, y - 9, 1], [x + 3.4, y], [x - 6, y + 6, 1], [x + 9, y + 9, 1], [x + 9, y - 9, 1]]).fill(v.plumDark, 0.8);
      p.oval(x - 2.8, y - 3, 1.9, 1.4, -0.7).fill(v.box, 0.85);
    });
  }
  p.at(14, -27, 0.5, 0.62, () => drawn(p, [[-4, 8, 1], [-18, 2, 1], [-12, -8, 1], [-16, -20, 1], [0, -16, 1], [14, -22, 1], [14, -8, 1], [22, 2, 1], [6, 6]], v.leaf, v.line, 2, () => p.corners([[0, 10], [2, -24], [30, -24], [30, 12]]).fill(v.green)));
}

export function mushrooms(p: Print): void {
  for (const [x, y, s] of [[13, -12, 0.84], [-10, 6, 1.06]] as const) {
    p.at(x, y, x > 0 ? 0.16 : -0.08, s, () => {
      drawn(p, [[-7, 6, 1], [-6, 18], [-8, 27, 1], [0, 30], [8, 27, 1], [6, 18], [7, 6, 1]], v.sack, v.nutLine, 1.5, () => p.box(1, 4, 12, 30, v.husk, 0.8));
      drawn(p, [[-28, 6, 1], [-25, -9], [-11, -20], [8, -20], [24, -9], [28, 6, 1], [13, 12], [-13, 12]], v.mush, v.nutLine, 1.8, () => {
        shape(p, [[9, -26, 1], [13, -4], [-4, 6], [-34, 6, 1], [-34, 20, 1], [36, 20, 1], [36, -26, 1]]).fill(v.nutDark, 0.5);
        for (const turn of [0.3, 1.5]) p.at(-4, -7, turn, 1, () => ink(p, v.box, [[[-11, 0, 0.6], [0, 0, 4.4], [11, 0, 0.6]]], 0.95));
      });
    });
  }
}

export function leeks(p: Print): void {
  for (let i = 0; i < 3; i++) {
    p.at(-13 + i * 12, (1 - i) * 3, 0.36 + i * 0.05, 1, () => {
      drawn(p, [[-5, -6, 1], [-9, -30], [-15, -41, 1], [-5, -34], [0, -46, 1], [4, -32], [13, -40, 1], [8, -24], [5, -6, 1]], v.green, v.line, 1.5, () => p.corners([[1, -4], [2, -48], [20, -48], [20, -4]]).fill(v.deep, 0.8));
      drawn(p, [[-5, -8, 1], [5, -8, 1], [5, 32], [0, 35], [-5, 32]], v.white, v.line, 1.5, () => {
        p.box(-6, -10, 12, 12, p.down(-10, 2, [v.leaf, 0], [v.leaf, 1, 0]));
        p.box(1.6, -10, 6, 50, v.whiteShade, 0.9);
      });
      ink(p, v.huskLine, [[[-3, 34, 1], [-5, 41, 0.4]], [[0, 35, 1], [0, 43, 0.4]], [[3, 34, 1], [5, 41, 0.4]]]);
    });
  }
}

/** Leaves on their ribs, out of (0, 0) upwards: of a turnip, a radish, or of spinach by itself. */
function greens(p: Print, leaves: readonly (readonly [turn: number, long: number, wide: number])[]): void {
  for (const [turn, long, wide] of leaves) p.at(0, 0, turn, 1, () => {
    drawn(p, [[-1.6, 2, 1], [-2, -long * 0.3], [-wide, -long * 0.55], [-wide * 0.8, -long * 0.88], [0, -long, 1], [wide * 0.8, -long * 0.88], [wide, -long * 0.55], [2, -long * 0.3], [1.6, 2, 1]], v.leaf, v.line, 1.5, () => p.corners([[0, 4], [0, -long - 4], [wide + 6, -long - 4], [wide + 6, 4]]).fill(v.green));
    ink(p, v.rind, [[[0, 2, 2.2], [0, -long * 0.86, 0.5]]], 0.9);
  });
}

export function turnips(p: Print): void {
  for (const [x, y, s] of [[14, -3, 0.84], [-13, 8, 1]] as const) {
    p.at(x, y, x > 0 ? 0.22 : -0.16, s, () => {
      p.at(0, -14, 0, 0.9, () => greens(p, [[-0.5, 30, 8], [0.5, 30, 8], [0, 34, 9]]));
      drawn(p, [[-20, 0], [-14, -14], [0, -17], [14, -14], [20, 0], [14, 14], [3, 20], [0, 30, 1], [-3, 20], [-14, 14]], v.white, v.line, 1.7, () => {
        shape(p, [[8, -20, 1], [10, 0], [-2, 14], [-22, 14, 1], [-22, 32, 1], [26, 32, 1], [26, -20, 1]]).fill(v.whiteShade, 0.9);
      });
    });
  }
}

export function apples(p: Print): void {
  for (const [x, y, r] of [[16, -6, 20], [-14, 6, 23]] as const) {
    drawn(p, [[x, y - r * 0.72], [x + r * 0.5, y - r * 0.9], [x + r, y - r * 0.3], [x + r * 0.82, y + r * 0.5], [x + r * 0.36, y + r * 0.92], [x, y + r * 0.8], [x - r * 0.36, y + r * 0.92], [x - r * 0.82, y + r * 0.5], [x - r, y - r * 0.3], [x - r * 0.5, y - r * 0.9]], v.tomato, v.tomatoLine, 1.7, () => {
      shape(p, [[x + r * 0.5, y - r, 1], [x + r * 0.58, y], [x, y + r * 0.56], [x - r, y + r * 0.56, 1], [x - r, y + r, 1], [x + r, y + r, 1], [x + r, y - r, 1]]).fill(v.tomatoDark, 0.85);
      p.oval(x, y - r * 0.74, r * 0.34, r * 0.16).fill(v.maize, 0.8);
      p.oval(x - r * 0.54, y - r * 0.2, r * 0.17, r * 0.27, 0.3).fill(v.box, 0.85);
    });
    ink(p, v.huskLine, [[[x, y - r * 0.72, 2.4], [x + r * 0.16, y - r * 1.22, 1.8]]]);
  }
}

export function spinach(p: Print): void {
  p.at(0, 22, 0.16, 1, () => {
    greens(p, [[-0.62, 46, 10], [0.62, 46, 10], [-0.3, 54, 11], [0.34, 54, 11], [0, 58, 12]]);
    drawn(p, [[-7, -4, 1], [-5, 6], [0, 14, 1], [5, 6], [7, -4, 1]], v.rootRed, v.yamLine, 1.4);
    ink(p, v.sackLine, [[[-10, -11, 4], [10, -11, 4]]]);
    ink(p, v.maize, [[[-10, -11, 2.4], [10, -11, 2.4]]]);
  });
}

export function radish(p: Print): void {
  p.at(4, -4, 0.5, 1, () => {
    p.at(0, -19, 0, 0.84, () => greens(p, [[-0.7, 26, 7], [0.7, 26, 7], [-0.3, 31, 8], [0.3, 31, 8]]));
    drawn(p, [[-11, -19, 1], [0, -23], [11, -19, 1], [13, 4], [8, 28], [1, 44, 1], [-9, 28], [-13, 4]], v.white, v.line, 1.8, () => {
      p.box(-16, -26, 32, 18, p.down(-24, -6, [v.rind, 0, 1], [v.rind, 1, 0]));
      shape(p, [[5, -26, 1], [7, 4], [0, 30], [-4, 48, 1], [20, 48, 1], [20, -26, 1]]).fill(v.whiteShade, 0.9);
      ink(p, v.line, [[[-11, -2, 0.3], [-6, -1, 1.1], [-2, -2, 0.3]], [[2, 12, 0.3], [6, 13, 1.1], [9, 12, 0.3]], [[-8, 20, 0.3], [-4, 21, 1.1], [0, 20, 0.3]]], 0.45);
    });
  });
}

/** Chinese cabbage, upright: pale ribs in leaves that close over each other. */
export function chineseCabbage(p: Print): void {
  drawn(p, [[-15, 30, 1], [-26, 8], [-25, -18], [-12, -36], [4, -38], [19, -32], [27, -10], [24, 12], [14, 30, 1], [0, 33]], v.leaf, v.line, 2, () => {
    shape(p, [[-12, 34, 1], [-16, 6], [-9, -18], [0, -24], [9, -18], [16, 6], [12, 34, 1]]).fill(v.white);
    shape(p, [[16, -42, 1], [18, -6], [8, 36, 1], [36, 36, 1], [36, -42, 1]]).fill(v.green, 0.55);
    for (const side of [-1, 1]) {
      ink(p, v.line, [[[side * 3, 32, 1], [side * 8, 4, 1.6], [side * 3, -22, 0.6]], [[side * 11, 30, 0.8], [side * 18, 4, 1.4], [side * 14, -20, 0.5]]], 0.55);
      ink(p, v.rind, [[[side * 15, 6, 1.6], [side * 22, -8, 0.5]], [[side * 13, -8, 1.6], [side * 19, -22, 0.5]], [[side * 6, -24, 1.5], [side * 10, -33, 0.5]]], 0.9);
    }
    shape(p, [[4, -26, 1], [7, 4], [4, 36, 1], [13, 36, 1], [16, 6], [9, -18]]).fill(v.whiteShade, 0.8);
  });
}

export function mandarins(p: Print): void {
  for (const [x, y, r] of [[18, -7, 19], [-18, -2, 22], [8, 16, 21]] as const) {
    drawn(p, ring(x, y, r, r * 0.82), v.orange, v.kakiLine, 1.7, () => {
      shape(p, [[x + r * 0.5, y - r, 1], [x + r * 0.56, y - r * 0.1], [x + r * 0.1, y + r * 0.44], [x - r * 0.7, y + r * 0.56], [x - r, y + r, 1], [x + r, y + r, 1], [x + r, y - r, 1]]).fill(v.kakiDark, 0.75);
      p.oval(x - r * 0.46, y - r * 0.3, r * 0.24, r * 0.13, -0.6).fill(v.box, 0.9);
      for (const [a, b] of [[0.1, -0.2], [-0.2, 0.1], [0.3, 0.2], [-0.5, 0.2]] as const) p.oval(x + r * a, y + r * b, 0.9).fill(v.kakiLine, 0.5);
    });
    p.oval(x + 1, y - r * 0.62, 2.6, 1.6).fill(v.green);
  }
  p.at(-16, -18, -0.5, 0.8, () => drawn(p, [[0, 3, 1], [7, -8], [1, -21, 1], [-6, -9]], v.leaf, v.line, 1.4, () => p.corners([[0, 4], [1, -24], [12, -24], [12, 4]]).fill(v.green)));
}

export function bambooShoot(p: Print): void {
  p.at(0, 2, 0.16, 1, () => {
    drawn(p, [[-17, 29, 1], [-18, 8], [-9, -18], [0, -40, 1], [9, -18], [18, 8], [17, 29, 1], [0, 33]], v.husk, v.nutLine, 1.9, () => {
      for (const [y, w] of [[34, 22], [18, 20], [2, 16], [-14, 11]] as const) for (const side of [-1, 1]) {
        shape(p, [[side * -w * 0.5, y, 1], [side * w * 0.1, y - 12], [side * w * 0.35, y - 27, 1], [side * w * 0.9, y - 12], [side * w, y, 1]]).fill(side > 0 ? v.nutDark : v.bark, side > 0 ? 0.75 : 0.9);
        ink(p, v.nutLine, [[[side * -w * 0.5, y, 0.4], [side * w * 0.1, y - 12, 1.2], [side * w * 0.35, y - 27, 0.5]]], 0.8);
        ink(p, v.leaf, [[[side * w * 0.35, y - 25, 1.6], [side * w * 0.5, y - 32, 0.4]]]);
      }
      p.box(-22, 25, 44, 12, v.sack);
      for (const [x, y] of [[-12, 28], [-5, 30], [3, 29], [10, 30]] as const) p.oval(x, y, 1.6).fill(v.yam, 0.8);
    });
  });
}

export function rape(p: Print): void {
  p.at(0, 20, 0.14, 1, () => {
    for (const turn of [-0.5, -0.2, 0.12, 0.42]) p.at(0, 0, turn, 1, () => {
      ink(p, v.line, [[[0, 14, 3.4], [0, -36, 2.6]]]);
      ink(p, v.leaf, [[[0, 14, 2], [0, -36, 1.4]]]);
      p.at(0, -12, turn > 0 ? 0.6 : -0.6, 0.5, () => greens(p, [[0, 30, 9]]));
      for (const [x, y, r] of [[-6, -38, 5], [6, -38, 5], [0, -46, 5.4], [-3, -33, 4], [4, -32, 4], [0, -39, 5]] as const) {
        p.oval(x, y, r + 0.5).fill(v.maizeLine);
        p.oval(x, y, r - 0.5).fill(v.maize);
        p.oval(x - 1.2, y - 1.4, r * 0.5).fill(v.yellow);
      }
    });
    ink(p, v.line, [[[-9, 0, 5], [9, 0, 5]]]);
    ink(p, v.red, [[[-9, 0, 3.2], [9, 0, 3.2]]]);
  });
}

export function broadBeans(p: Print): void {
  for (const [x, turn] of [[12, 0.5], [-13, 0.34]] as const) p.at(x, 0, turn, 1, () => {
    drawn(p, [[-3, -32, 1], [6, -25], [10, 0], [6, 24], [-1, 33, 1], [-9, 22], [-10, 0], [-7, -24]], v.green, v.line, 1.7, () => {
      shape(p, [[2, -36, 1], [5, 0], [-3, 36, 1], [16, 36, 1], [16, -36, 1]]).fill(v.deep, 0.75);
      if (x > 0) for (const y of [-16, -1, 14]) ink(p, v.leaf, [[[-5, y - 4, 0.4], [-6.4, y + 1, 3.4], [-4.4, y + 6, 0.4]]]);
      else {
        // Opened, its beans in their down.
        shape(p, [[-2, -25, 1], [5, -14], [6, 4], [1, 24, 1], [-6, 12], [-7, -8]]).fill(v.white);
        for (const [by, s] of [[-13, 0.9], [1, 1], [14, 0.84]] as const) drawn(p, ring(-0.6, by, 5.6 * s, 6.8 * s), v.rind, v.line, 1.1, () => p.oval(1.6, by + 2, 4 * s, 5 * s).fill(v.leaf, 0.7));
      }
    });
    ink(p, v.line, [[[-3, -31, 3], [-5, -39, 2.2]]]);
  });
}

export function onions(p: Print): void {
  for (const [x, y, s] of [[17, -7, 0.84], [-17, -3, 0.92], [3, 11, 1]] as const) p.at(x, y, x * 0.008, s, () => {
    drawn(p, [[-2, -33, 1], [-4, -18], [-20, -8], [-22, 6], [-11, 18], [0, 20], [11, 18], [22, 6], [20, -8], [4, -18], [3, -33, 1]], v.onion, v.sackLine, 1.7, () => {
      shape(p, [[5, -36, 1], [11, 0], [-2, 14], [-24, 14, 1], [-24, 24, 1], [28, 24, 1], [28, -36, 1]]).fill(v.sackDark, 0.6);
      ink(p, v.sackLine, [-0.8, -0.3, 0.3, 0.8].map((a): Nib[] => [[a * 3, -20, 0.6], [a * 20, 1, 1.1], [a * 6, 19, 0.4]]), 0.5);
      ink(p, v.box, [[[-12, -8, 0.4], [-16, 1, 3], [-13, 9, 0.4]]], 0.9);
    });
  });
}

const STAR = Array.from({ length: 12 }, (_, i): Dot => {
  const [turn, r] = [(i / 12) * TAU, i % 2 ? 3.6 : 12];
  return [Math.sin(turn) * r, -Math.cos(turn) * r, 1];
});
export function strawberries(p: Print): void {
  for (const [x, y, turn, s] of [[17, -8, 0.3, 0.9], [-15, -5, -0.25, 1], [5, 15, 0.06, 0.96]] as const) p.at(x, y, turn, s, () => {
    drawn(p, [[-14, -12], [0, -16], [14, -12], [16, 0], [8, 14], [0, 21], [-8, 14], [-16, 0]], v.berry, v.tomatoLine, 1.7, () => {
      shape(p, [[6, -20, 1], [8, 0], [-1, 14], [-12, 16, 1], [-12, 26, 1], [22, 26, 1], [22, -20, 1]]).fill(v.tomatoDark, 0.75);
      for (const [a, b] of [[-9, -4], [-1, -6], [7, -4], [-5, 3], [4, 4], [0, 12], [10, 3], [-11, 4], [-4, 10]] as const) p.oval(a, b, 1, 1.5).fill(v.maize);
      p.oval(-8, -7, 3.4, 2, -0.6).fill(v.box, 0.75);
    });
    // Its leaves, a star in one outline: one each would be half a box's time.
    p.at(0, -13, 0.5, 1, () => drawn(p, STAR, v.leaf, v.line, 1));
  });
}

export function cabbage(p: Print): void {
  drawn(p, [[-34, 4], [-30, -16], [-14, -29], [6, -31], [25, -21], [34, -2], [29, 17], [12, 28], [-12, 28], [-28, 20]], v.leaf, v.line, 2, () => {
    shape(p, [[18, -36, 1], [18, -4], [0, 16], [-36, 20, 1], [-36, 36, 1], [40, 36, 1], [40, -36, 1]]).fill(v.green, 0.5);
    shape(p, [[-20, 24, 1], [-24, 0], [-10, -18], [10, -20], [24, -6], [18, 24, 1]]).fill(v.rind, 0.65);
    ink(p, v.line, [[[-22, 24, 0.8], [-25, 0, 1.8], [-9, -19, 1.6], [12, -20, 0.6]], [[20, 24, 0.8], [25, -2, 1.8], [10, -22, 0.6]]], 0.7);
    ink(p, v.white, [[[0, 28, 5], [-1, 6, 3], [2, -18, 0.6]], [[-1, 12, 2.4], [-13, -2, 0.5]], [[-1, 6, 2.2], [12, -8, 0.5]], [[0, 20, 2.4], [14, 8, 0.5]]], 0.95);
  });
}

export function asparagus(p: Print): void {
  p.at(0, 2, 0.34, 1, () => {
    for (const [x, y] of [[-15, 3], [15, 2], [-5, -2], [6, -4]] as const) {
      drawn(p, [[x - 5, y + 32, 1], [x - 5, y - 16], [x, y - 36, 1], [x + 5, y - 16], [x + 5, y + 32, 1]], v.leaf, v.line, 1.6, () => {
        p.corners([[x + 1, y + 36], [x + 1, y - 40], [x + 9, y - 40], [x + 9, y + 36]]).fill(v.green, 0.8);
        for (const [dy, side] of [[-22, 1], [-15, -1], [-4, 1], [8, -1]] as const) p.corners([[x - 2 * side, y + dy + 5], [x + side, y + dy - 4], [x + 4 * side, y + dy + 5]]).fill(v.deep, 0.9);
      });
    }
    ink(p, v.plumLine, [[[-21, 15, 8], [21, 13, 8]]]);
    ink(p, v.plum, [[[-20, 15, 6], [20, 13, 6]]]);
  });
}

/** Any of these as a contour round nothing, for a stamp: a ring of `n` strokes. */
export const rays = (p: Print, n: number, from: number, to: number, colour: number, width: number): void => {
  p.c.beginPath();
  for (let i = 0; i < n; i++) {
    const turn = (i / n) * TAU;
    p.c.moveTo(Math.sin(turn) * from, -Math.cos(turn) * from);
    p.c.lineTo(Math.sin(turn) * to, -Math.cos(turn) * to);
  }
  p.stroke(colour, width);
};
