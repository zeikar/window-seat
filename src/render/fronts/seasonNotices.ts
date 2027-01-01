import { DRAWN, POSTER_SEASONS } from '../../palette';
import type { Season } from '../../sim/season';
import type { Print } from '../posters/print';
import { inkOf } from './draw';
import type { MachineSeason } from './machines';
import { festival, flowers, fruit, market, school, type Draw, type Notices } from './notices';

/*
 * What the notice boards (notices.ts) say in the other three seasons: the village's festival, what flowers now, the school's sheet and
 * the morning market, in the summer's own layouts, so that nothing else on a board moves when they change; and the blue machine's picture.
 */

const k = POSTER_SEASONS.notices;
const n = DRAWN.notice;
const TAU = Math.PI * 2;

/** The harvest moon, and maples at the sheet's sides. */
const moon: Draw = (p, w, h) => {
  p.oval(w * 0.3, h * 0.2, w * 0.2).fill(k.moon[0]);
  for (const [x, y, r] of [[0.24, 0.17, 0.04], [0.34, 0.24, 0.055], [0.35, 0.15, 0.028]] as const) p.oval(w * x, h * y, w * r).fill(k.moon[1]);
  for (const [x, y, r, turn, i] of [[0.82, 0.12, 0.12, 0.4, 0], [0.7, 0.28, 0.085, -0.5, 1], [0.9, 0.36, 0.095, 1.2, 2], [0.16, 0.42, 0.085, 2.2, 1], [0.34, 0.47, 0.06, -0.9, 0]] as const) leaf(p, w * x, h * y, w * r, turn, k.leaves[i]);
};

/** A maple's leaf in one colour. */
function leaf(p: Print, x: number, y: number, r: number, turn: number, colour: number): void {
  p.at(x, y, turn, 1, () => {
    const points: [number, number][] = [[0, r * 0.3]];
    [0.5, 0.8, 1, 0.8, 0.5].forEach((long, i, all) => {
      const a = -1.9 + (i * 3.8) / (all.length - 1);
      points.push([Math.sin(a) * r * long, -Math.cos(a) * r * long]);
      if (i < all.length - 1) points.push([Math.sin(a + 0.475) * r * 0.34, -Math.cos(a + 0.475) * r * 0.34]);
    });
    p.corners(points).fill(colour);
    p.corners([[0, 0], [0, r * 0.85]], true).stroke(colour, 5);
  });
}

/** Great crystals, and snow between them. */
const snowing: Draw = (p, w, h) => {
  const { c } = p;
  for (const [x, y, r] of [[0.26, 0.2, 0.18], [0.79, 0.13, 0.12], [0.76, 0.38, 0.14]] as const) {
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const at = (d: number, off: number): readonly [number, number] => [w * x + (Math.sin(a) * d + Math.cos(a) * off) * w * r, h * y + (Math.cos(a) * d - Math.sin(a) * off) * w * r];
      c.moveTo(w * x, h * y);
      c.lineTo(...at(1, 0));
      for (const side of [-0.26, 0.26]) {
        c.moveTo(...at(0.55, 0));
        c.lineTo(...at(0.82, side));
      }
    }
    p.stroke(k.snow[0], 7);
  }
  for (const [x, y] of [[0.1, 0.07], [0.5, 0.04], [0.92, 0.25], [0.14, 0.38], [0.34, 0.4], [0.64, 0.24], [0.9, 0.5], [0.08, 0.52], [0.62, 0.5]] as const) p.oval(w * x, h * y, 7).fill(k.snow[0]);
};

/** Snow on the hall's roof. */
const snowRoof: Draw = (p, w, h) => {
  const { c } = p;
  c.beginPath();
  c.moveTo(w * 0.01, h * 0.724);
  c.quadraticCurveTo(w * 0.29, h * 0.655, w * 0.41, h * 0.49);
  c.lineTo(w * 0.59, h * 0.49);
  c.quadraticCurveTo(w * 0.71, h * 0.655, w * 0.99, h * 0.724);
  c.quadraticCurveTo(w * 0.68, h * 0.69, w * 0.57, h * 0.535);
  c.lineTo(w * 0.43, h * 0.535);
  c.quadraticCurveTo(w * 0.32, h * 0.69, w * 0.01, h * 0.724);
  c.closePath();
  p.fill(k.snow[0]);
};

/** Boughs in blossom over the street. */
const boughs: Draw = (p, w, h) => {
  p.curve([[-10, h * 0.1], [w * 0.2, h * 0.14], [w * 0.36, h * 0.3]], true).stroke(k.bark, 13);
  p.curve([[w + 10, h * 0.16], [w * 0.8, h * 0.2], [w * 0.68, h * 0.38]], true).stroke(k.bark, 13);
  for (const [x, y, r, i] of [[0.05, 0.05, 0.13, 1], [0.24, 0.07, 0.12, 0], [0.12, 0.17, 0.12, 0], [0.28, 0.22, 0.1, 1], [0.35, 0.32, 0.06, 0], [0.94, 0.08, 0.14, 0], [0.78, 0.12, 0.11, 1], [0.92, 0.23, 0.12, 1], [0.75, 0.27, 0.09, 0], [0.68, 0.39, 0.055, 1]] as const) blossoms(p, w * x, h * y, w * r, k.blossom[i], k.blossom[2]);
  for (const [x, y] of [[0.2, 0.4], [0.1, 0.5], [0.86, 0.42], [0.62, 0.48], [0.9, 0.53], [0.34, 0.45]] as const) p.oval(w * x, h * y, 9, 6, 0.6).fill(k.blossom[0]);
};

/** A cloud of blossom, and the single flowers that show in it. */
function blossoms(p: Print, x: number, y: number, r: number, pale: number, heart: number): void {
  for (let i = 0; i < 7; i++) p.oval(x + Math.cos((i / 7) * TAU) * r * 0.62, y + Math.sin((i / 7) * TAU) * r * 0.56, r * 0.5).fill(pale);
  p.oval(x, y, r * 0.7).fill(pale);
  for (const [a, b] of [[-0.35, -0.2], [0.3, -0.35], [0.05, 0.35]] as const) p.oval(x + r * a, y + r * b, r * 0.13).fill(heart);
}

/** Rows of flowers on a field, `one` drawing each; nearer, larger. */
const rows = (ground: number, hill: number, one: (p: Print, x: number, y: number, r: number, i: number) => void): Draw => (p, w, h) => {
  p.ridge([[-10, h * 0.5], [w * 0.4, h * 0.43], [w + 10, h * 0.5]], h * 0.64, hill);
  p.box(0, h * 0.5, w, h * 0.5, ground);
  for (let j = 0; j < 5; j++) {
    const r = w * (0.03 + 0.022 * j);
    for (let i = -1; i < w / (r * 2.2) + 1; i++) one(p, (i + (j % 2) * 0.5) * r * 2.3, h * (0.52 + 0.034 * j + 0.012 * j * j), r, i + j * 2);
  }
};

const cosmos = rows(k.stalk, k.stubble, (p, x, y, r, i) => {
  const colour = k.cosmos[((i % 3) + 3) % 3]!;
  for (let a = 0; a < 8; a++) p.at(x, y, (a / 8) * TAU, 1, () => p.oval(0, -r * 0.58, r * 0.25, r * 0.46).fill(colour));
  p.oval(x, y, r * 0.24).fill(n.yellow);
});

const camellias = rows(k.leafDeep, k.snow[1], (p, x, y, r, i) => {
  for (const s of [-1, 1]) p.oval(x + s * r * 0.9, y + r * 0.35, r * 0.7, r * 0.36, s * 0.5).fill(k.leaf);
  p.oval(x, y, r * 0.82, r * 0.76).fill(k.camellia[0]);
  for (let a = 0; a < 5; a++) p.at(x, y, (a / 5) * TAU, 1, () => p.corners([[0, -r * 0.2], [0, -r * 0.74]], true).stroke(k.camellia[1], r * 0.07));
  p.oval(x, y, r * 0.24).fill(n.yellow);
  if (((i % 2) + 2) % 2 === 0) p.oval(x, y - r * 0.68, r * 0.7, r * 0.22).fill(k.snow[0]);
});

const rape = rows(k.stalk, k.meadow, (p, x, y, r) => {
  p.box(x - r * 0.08, y, r * 0.16, r * 2, k.leafDeep);
  for (const [a, b, s] of [[-0.5, 0.15, 0.4], [0.5, 0.12, 0.42], [0, 0.35, 0.42], [-0.28, -0.35, 0.38], [0.3, -0.38, 0.36], [0, -0.7, 0.3]] as const) p.oval(x + r * a, y + r * b, r * s).fill(k.rape[b < 0 ? 0 : 1]);
});

/** A sports day: flags on their strings, and balls flying to a basket on its pole. */
const sportsDay: Draw = (p, w, h) => {
  p.curve([[w * 0.06, h * 0.29], [w * 0.5, h * 0.37], [w * 0.94, h * 0.29]], true).stroke(n.ink, 3);
  for (let i = 0; i < 7; i++) {
    const t = (i + 0.5) / 7;
    const [x, y] = [w * (0.08 + 0.84 * t), h * (0.292 + 0.07 * Math.sin(t * Math.PI))];
    p.corners([[x - w * 0.045, y], [x + w * 0.045, y], [x, y + h * 0.065]]).fill([n.red, n.yellow, n.papers[0], n.blue][i % 4]!);
  }
  p.box(w * 0.345, h * 0.5, w * 0.03, h * 0.23, n.ink);
  p.corners([[w * 0.24, h * 0.46], [w * 0.48, h * 0.46], [w * 0.43, h * 0.57], [w * 0.29, h * 0.57]]).fill(k.basket);
  p.corners([[w * 0.24, h * 0.46], [w * 0.48, h * 0.46], [w * 0.43, h * 0.57], [w * 0.29, h * 0.57]]).stroke(inkOf(k.basket), 4);
  for (const [x, y, red] of [[0.31, 0.445, 1], [0.4, 0.44, 0], [0.2, 0.52, 1], [0.54, 0.44, 1], [0.58, 0.54, 0], [0.16, 0.62, 0], [0.68, 0.64, 1], [0.5, 0.67, 1], [0.26, 0.69, 0]] as const) {
    p.oval(w * x, h * y, w * 0.042).fill(red ? n.red : n.papers[0]);
    p.oval(w * x, h * y, w * 0.042).stroke(n.ink, 3);
  }
};

/** A snowman somebody made. */
const snowman: Draw = (p, w, h) => {
  const [x, y, r] = [w * 0.36, h * 0.62, w * 0.14];
  for (const [at, size] of [[0, 1], [-1.45, 0.72]] as const) {
    p.oval(x, y + r * at, r * size).fill(k.snow[0]);
    p.oval(x, y + r * at, r * size).stroke(k.snow[2], 4.5);
  }
  p.corners([[x - r * 0.52, y - r * 1.92], [x + r * 0.5, y - r * 2.06], [x + r * 0.36, y - r * 2.72], [x - r * 0.5, y - r * 2.6]]).fill(n.blue);
  for (const s of [-1, 1]) p.oval(x + s * r * 0.24, y - r * 1.5, r * 0.08).fill(n.ink);
  p.corners([[x - r * 0.04, y - r * 1.34], [x + r * 0.42, y - r * 1.24], [x - r * 0.02, y - r * 1.18]]).fill(k.carrot);
  p.box(x - r * 0.64, y - r * 0.94, r * 1.28, r * 0.24, n.red);
  p.box(x + r * 0.2, y - r * 0.9, r * 0.26, r * 0.7, n.red);
  p.corners([[x - r * 0.9, y - r * 0.1], [x - r * 1.5, y - r * 0.7]], true).stroke(k.bark, 6);
  p.corners([[x + r * 0.9, y - r * 0.1], [x + r * 1.5, y - r * 0.6]], true).stroke(k.bark, 6);
  for (const [a, b] of [[0.14, 0.34], [0.56, 0.32], [0.62, 0.46], [0.88, 0.54], [0.16, 0.5], [0.72, 0.62]] as const) p.oval(w * a, h * b, 5.5).fill(k.snow[0]);
};

/** A school satchel under the blossom. */
const satchel: Draw = (p, w, h) => {
  const [x, y, r] = [w * 0.36, h * 0.56, w * 0.17];
  blossoms(p, w * 0.14, h * 0.3, w * 0.12, k.blossom[0], k.blossom[2]);
  blossoms(p, w * 0.33, h * 0.29, w * 0.09, k.blossom[1], k.blossom[2]);
  p.rounded(x - r * 0.9, y - r * 0.86, r * 1.8, r * 1.8, r * 0.3).fill(k.satchel[1]);
  p.rounded(x - r * 0.9, y - r * 0.86, r * 1.8, r * 1.8, r * 0.3).stroke(inkOf(k.satchel[0]), 5);
  p.rounded(x - r, y - r * 0.96, r * 2, r * 1.36, r * 0.42).fill(k.satchel[0]);
  p.rounded(x - r, y - r * 0.96, r * 2, r * 1.36, r * 0.42).stroke(inkOf(k.satchel[0]), 5);
  p.box(x - r * 0.62, y - r * 0.9, r * 0.16, r * 1.2, k.satchel[1]);
  p.box(x + r * 0.46, y - r * 0.9, r * 0.16, r * 1.2, k.satchel[1]);
  p.box(x - r * 0.14, y + r * 0.24, r * 0.28, r * 0.34, n.yellow);
  for (const [a, b] of [[0.62, 0.44], [0.74, 0.56], [0.6, 0.66], [0.14, 0.66], [0.84, 0.66], [0.52, 0.32]] as const) p.oval(w * a, h * b, 8, 5.5, 0.7).fill(k.blossom[1]);
};

const grapes = (p: Print, x: number, y: number, r: number): void => {
  p.corners([[x, y - r * 0.8], [x + r * 0.1, y - r * 1.35]], true).stroke(k.bark, 7);
  for (const [a, b] of [[-0.66, -0.5], [0, -0.56], [0.66, -0.5], [-0.36, -0.02], [0.36, -0.02], [0, 0.5], [0, 0.98]] as const) {
    p.oval(x + r * a, y + r * b, r * 0.37).fill(k.grape);
    p.oval(x + r * a, y + r * b, r * 0.37).stroke(inkOf(k.grape), 3);
    p.oval(x + r * (a - 0.12), y + r * (b - 0.14), r * 0.09).fill(DRAWN.white);
  }
  p.corners([[x - r * 0.1, y - r * 0.8], [x - r * 0.8, y - r * 1.06], [x - r * 0.3, y - r * 1.4], [x + r * 0.06, y - r * 1.2]]).fill(n.green);
};

const strawberry = (p: Print, x: number, y: number, r: number): void => {
  const body = (): void => {
    const { c } = p;
    c.beginPath();
    c.moveTo(x, y + r * 1.1);
    c.bezierCurveTo(x - r * 1.1, y + r * 0.4, x - r * 1.3, y - r * 0.7, x - r * 0.4, y - r * 0.8);
    c.quadraticCurveTo(x, y - r * 0.9, x + r * 0.4, y - r * 0.8);
    c.bezierCurveTo(x + r * 1.3, y - r * 0.7, x + r * 1.1, y + r * 0.4, x, y + r * 1.1);
    c.closePath();
  };
  body();
  p.fill(n.red);
  for (const [a, b] of [[-0.5, -0.3], [0, -0.35], [0.5, -0.3], [-0.28, 0.08], [0.26, 0.08], [0, 0.46]] as const) p.oval(x + r * a, y + r * b, r * 0.07, r * 0.1).fill(n.yellow);
  for (const a of [-2.7, -2.1, -1.57, -1.04, -0.44]) p.at(x, y - r * 0.78, a, 1, () => p.oval(r * 0.3, 0, r * 0.36, r * 0.13).fill(n.green));
};

/** What stands behind the bottle on the blue machine's front: a far hill and a near one, and what grows, lies or falls there. */
const hills = (far: number, near: number, foot: number, over: (p: Print, x: number, y: number, w: number, h: number) => void): MachineSeason['picture'] => (p, [x, y, w, h]) => {
  p.ridge([[x - 10, y + h * 0.66], [x + w * 0.3, y + h * 0.44], [x + w * 0.56, y + h * 0.62], [x + w * 0.82, y + h * 0.48], [x + w + 10, y + h * 0.6]], y + h, far);
  p.ridge([[x - 10, y + h * 0.74], [x + w * 0.4, y + h * 0.66], [x + w * 0.74, y + h * 0.76], [x + w + 10, y + h * 0.68]], y + h, near);
  p.box(x, y + h * 0.87, w, h * 0.2, foot);
  over(p, x, y, w, h);
};
const redHills = hills(k.leaves[0], k.leaves[1], k.stubble, (p, x, y, w, h) => {
  for (const [a, b, r, turn, i] of [[0.86, 0.16, 0.06, 0.5, 0], [0.74, 0.36, 0.045, -0.6, 1], [0.92, 0.42, 0.05, 1.4, 0], [0.58, 0.84, 0.045, 2, 0], [0.8, 0.9, 0.05, 0.2, 2]] as const) leaf(p, x + w * a, y + h * b, w * r, turn, k.leaves[i]);
});
const whiteHills = hills(k.snow[1], k.snow[0], k.snow[0], (p, x, y, w, h) => {
  for (const [a, b] of [[0.46, 0.6], [0.58, 0.68], [0.72, 0.62], [0.9, 0.56]] as const) p.corners([[x + w * a, y + h * (b - 0.02)], [x + w * (a + 0.045), y + h * (b + 0.14)], [x + w * (a - 0.045), y + h * (b + 0.14)]]).fill(k.leafDeep);
  for (const [a, b] of [[0.08, 0.14], [0.36, 0.42], [0.62, 0.1], [0.78, 0.24], [0.92, 0.12], [0.5, 0.5], [0.86, 0.44], [0.66, 0.9], [0.44, 0.82], [0.94, 0.8]] as const) p.oval(x + w * a, y + h * b, 7).fill(k.snow[0]);
});
const blossomHills = hills(k.meadow, k.stalk, k.rape[0], (p, x, y, w, h) => {
  p.box(x + w * 0.76, y + h * 0.56, w * 0.03, h * 0.3, k.bark);
  for (const [a, b, r, i] of [[0.66, 0.5, 0.085, 1], [0.88, 0.5, 0.085, 1], [0.77, 0.4, 0.11, 0]] as const) blossoms(p, x + w * a, y + h * b, w * r, k.blossom[i], k.blossom[2]);
  for (const [a, b] of [[0.42, 0.6], [0.52, 0.74], [0.6, 0.66], [0.92, 0.78], [0.46, 0.44]] as const) p.oval(x + w * a, y + h * b, 8, 5.5, 0.6).fill(k.blossom[0]);
});

export const SEASON_NOTICES: Readonly<Record<Exclude<Season, 'summer'>, Notices>> = {
  autumn: {
    machine: { word: '秋', picture: redHills, warm: true },
    festival: festival({ name: '秋まつり', day: '10月10日(土)', sky: moon, lantern: k.warm, foot: k.foot.autumn }),
    flowers: flowers('コスモス', '9月19日〜', k.cosmosDeep, cosmos),
    school: school('運動会', sportsDay, k.stubble, k.sand),
    market: market('ぶどう', grapes),
  },
  winter: {
    machine: { word: '冬', picture: whiteHills, warm: true },
    festival: festival({ name: '雪まつり', day: '2月13日(土)', sky: snowing, roof: snowRoof, lantern: k.warm, foot: k.foot.winter }),
    flowers: flowers('つばき', '1月16日〜', k.camellia[1], camellias),
    school: school('冬休み', snowman, k.snow[1], k.snow[0]),
    market: market('みかん', fruit(k.mandarin)),
  },
  spring: {
    machine: { word: '春', picture: blossomHills, warm: true },
    festival: festival({ name: '春まつり', day: '4月10日(土)', sky: boughs, lantern: k.pink, foot: k.foot.spring }),
    flowers: flowers('菜の花', '3月20日〜', k.leafDeep, rape),
    school: school('新学期', satchel, k.meadow, k.stalk),
    market: market('いちご', strawberry),
  },
};
