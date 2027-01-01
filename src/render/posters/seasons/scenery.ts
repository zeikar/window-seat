import { POSTER_SEASONS } from '../../../palette';
import { cssInks, dice, type Drawing, type Kit } from '../figures/kit';
import type { PrintContext } from '../print';

/*
 * The pieces the seasons' large drawings (figures.ts) are put together from, beside the parts of the summer ones: skies, snow, petals,
 * boughs, and what a figure wears or holds. In the drawings' units and with their kit (figures/kit.ts).
 */

export type Part = Drawing[string];
export const S = cssInks(POSTER_SEASONS.scene);
export const css = (colour: number): string => `#${colour.toString(16).padStart(6, '0')}`;
const TAU = Math.PI * 2;
const n1 = (v: number): string => v.toFixed(1);

/** A round outline as the kit reads one. */
export const blob = (x: number, y: number, rx: number, ry = rx, turn = 0): string =>
  Array.from({ length: 10 }, (_, i) => {
    const [a, b] = [Math.cos((i / 10) * TAU) * rx, Math.sin((i / 10) * TAU) * ry];
    return `${n1(x + a * Math.cos(turn) - b * Math.sin(turn))},${n1(y + a * Math.sin(turn) + b * Math.cos(turn))}`;
  }).join(' ');
/** Several of them, "x,y,r x,y,r ...", `flat` high for their width. */
export const blobs = (s: string, flat = 1): string => s.trim().split(/\s+/).map((at) => {
  const [x = 0, y = 0, r = 0] = at.split(',').map(Number);
  return blob(x, y, r, r * flat);
}).join(';');

/** Draw `thing` about its own origin at a place. */
export function place(g: PrintContext, x: number, y: number, turn: number, scale: number, thing: () => void): void {
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  g.scale(scale, scale);
  thing();
  g.restore();
}

/** A sky from top to `foot`, in even steps of its colours. */
export const sky = (colours: readonly number[], foot: number): Part => (k, g) => {
  g.fillStyle = k.linear(0, 0, 0, foot, ...colours.map(css));
  g.fillRect(0, 0, 1536, foot + 2);
};
export const stars: Part = (k) => {
  const rnd = dice(11);
  k.dots(Array.from({ length: 60 }, () => `${n1(rnd() * 1536)},${n1(rnd() * 420)},${n1(0.8 + rnd() * 1.6)}`).join(' '), S.lanternLit + 'b0');
};

/** A full moon in its own light: its seas soft and close together, as the hare one sees in them. */
export const moon = (x: number, y: number, r: number): Part => (k) => {
  k.glow(x, y, r * 3.1, S.moonLight + '66');
  k.dots(`${x},${y},${r}`, S.moon);
  k.within(blob(x, y, r), () => {
    for (const [dx, dy, size] of [[0.12, -0.5, 0.34], [0.42, -0.26, 0.36], [0.6, 0.12, 0.3], [0.1, -0.12, 0.3], [-0.24, 0.1, 0.42], [-0.5, 0.34, 0.36], [-0.16, 0.48, 0.34], [-0.42, -0.34, 0.24]] as const) k.glow(x + dx * r, y + dy * r, size * r, S.moonShade + 'f0');
    k.glow(x + r * 0.62, y + r * 0.66, r * 1.1, S.moonShade + '90');
  });
};

/** Small soft clouds in rows, as a high autumn sky has them: from (x, y), rows that draw together downwards and lean to the left. */
export const shoals = (x: number, y: number, wide: number, rows: number, colour: number): Part => (k) => {
  const rnd = dice(Math.round(x + y));
  for (let r = 0; r < rows; r++) {
    const size = 62 - r * (34 / rows);
    for (let at = x + rnd() * size; at < x + wide; at += size * (1.15 + rnd() * 0.7)) {
      const fade = Math.sin((Math.PI * (at - x)) / wide);
      if (rnd() < 0.25 + fade) k.glow(at - r * 34, y + r * size * 0.52 + (rnd() - 0.5) * 12, size * (0.7 + rnd() * 0.5), css(colour) + (rnd() < 0.5 ? 'b0' : '78'), 0.3, -0.14);
    }
  }
};
/** Thin bands of cloud "x,y,r ...", flat and soft. */
export const bands = (s: string, colour: string): Part => (k) => {
  for (const at of s.trim().split(/\s+/)) {
    const [x = 0, y = 0, r = 0] = at.split(',').map(Number);
    k.glow(x, y, r, colour + 'e0', 0.07, -0.03);
    k.glow(x - r * 0.3, y + r * 0.05, r * 0.6, colour + 'b0', 0.08, -0.03);
    k.glow(x + r * 0.35, y - r * 0.05, r * 0.5, colour + 'b0', 0.07, -0.03);
  }
};

/** Snow in the air: far flakes small and faint, near ones large. */
export const snowfall = (count: number, seed: number, foot = 1024): Part => (k) => {
  const rnd = dice(seed);
  const flakes = (n: number, from: number, to: number): string => Array.from({ length: n }, () => `${n1(rnd() * 1536)},${n1(rnd() * foot)},${n1(from + rnd() * (to - from))}`).join(' ');
  k.dots(flakes(count, 1.6, 3.4), S.snow + 'a0');
  k.dots(flakes(Math.round(count * 0.4), 3.4, 5.6), S.snow + 'd8');
  k.dots(flakes(Math.round(count * 0.1), 6, 8.5), S.snow + 'f0');
};

const PETAL = '0,9! -7,0 -5,-8 -1,-11! 0,-8! 2,-11! 6,-7 7,1';
/** Petals in the air, over a box. */
export const petals = (count: number, seed: number, x = 0, y = 0, w = 1536, h = 1024): Part => (k, g) => {
  const rnd = dice(seed);
  for (let i = 0; i < count; i++) place(g, x + rnd() * w, y + rnd() * h, rnd() * TAU, 0.7 + rnd() * 0.9, () => k.wash(PETAL, i % 3 ? S.petal : S.petalLit, S.petalShade, 1));
};

/** A maple's leaf about its foot, a hand across. */
const MAPLE = '0,12! -9,10 -20,16! -14,4 -31,0! -17,-7 -25,-22! -9,-14 0,-37! 9,-14 25,-22! 17,-7 31,0! 14,4 20,16! 9,10';
export function mapleLeaf(k: Kit, g: PrintContext, x: number, y: number, turn: number, scale: number, tone = 0): void {
  const [body, lit] = [[S.red, S.redLit], [S.redLit, S.gold], [S.redDark, S.red]][tone % 3]!;
  place(g, x, y, turn, scale, () => {
    k.wash(MAPLE, body!, S.redDark, 1.2);
    k.within(MAPLE, () => k.wash('0,14! 0,-40! -34,-40! -34,20!', lit! + 'a0'));
    k.ink('0,12 0,-10 0,-34;0,8 -12,-6 -23,-20;0,8 12,-6 23,-20;0,10 -14,2 -28,0;0,10 14,2 28,0;0,10 2,20 4,32', S.redDark, 1.8);
  });
}

/** A blossom of five petals, face on; `deep` its heart. */
export function blossom(k: Kit, g: PrintContext, x: number, y: number, scale: number, petal: string = S.petal, deep: string = S.petalShade, line: string = S.petalDeep, turn = 0): void {
  place(g, x, y, turn, scale, () => {
    for (let i = 0; i < 5; i++) place(g, 0, 0, (i / 5) * TAU, 1, () => k.wash('0,0! -10,-8 -10,-20 -4,-25! 0,-21! 4,-25! 10,-20 10,-8', petal, line, 1.1));
    k.glow(0, 0, 13, deep);
    k.ink('0,0 0,-6 1,-12;0,0 6,-3 11,-4;0,0 4,5 7,10;0,0 -4,5 -7,10;0,0 -6,-3 -11,-4', line, 1.4);
    k.dots('1,-12,1.7 11,-4,1.7 7,10,1.7 -7,10,1.7 -11,-4,1.7', S.gold);
  });
}

/** A chrysanthemum: two rings of narrow petals round its eye. */
export function mum(k: Kit, g: PrintContext, x: number, y: number, r: number, petal: string, lit: string, line: string): void {
  place(g, x, y, 0, r / 40, () => {
    for (const [n, long, tone] of [[18, 40, petal], [14, 28, lit]] as const) {
      for (let i = 0; i < n; i++) place(g, 0, 0, ((i + (long === 28 ? 0.5 : 0)) / n) * TAU, 1, () => k.wash(`0,0! -5,${-long * 0.55} -4.5,${-long * 0.9} 0,${-long} 4.5,${-long * 0.9} 5,${-long * 0.55}`, tone, line, 1));
    }
    k.dots('0,0,8', S.gold);
    k.dots('-2,-2,3.4', S.lanternLit);
  });
}

/** Blossom in masses: heads "x,y,r" in three tones, and single flowers and gaps about their rims. */
export function bloom(k: Kit, heads: string, [shade, body, lit]: readonly [string, string, string], seed: number, size = 15): void {
  k.cloud(blobs(heads, 0.82), [shade, body], size, seed, 11);
  const rnd = dice(seed + 5);
  const [light, dark, loose]: [string[], string[], string[]] = [[], [], []];
  for (const head of heads.trim().split(/\s+/)) {
    const [x = 0, y = 0, r = 0] = head.split(',').map(Number);
    for (let i = 0; i < r / 2.2; i++) {
      const [turn, d] = [rnd() * TAU, Math.sqrt(rnd())];
      const [px, py] = [x + Math.cos(turn) * d * r, y + Math.sin(turn) * d * r * 0.8];
      const up = Math.sin(turn) * d * 0.8 + Math.cos(turn) * d * 0.5;
      (up < 0.1 ? light : dark).push(`${n1(px)},${n1(py)},${n1(3 + rnd() * 6)}`);
      if (i % 3 === 0) loose.push(`${n1(x + Math.cos(turn) * r * 1.12)},${n1(y + Math.sin(turn) * r * 0.95)},${n1(2 + rnd() * 4)}`);
    }
  }
  k.dots(dark.join(' '), shade + 'c0');
  k.dots(light.join(' '), lit);
  k.dots(loose.join(' '), body);
}

/** Snow lain on something: a soft cap along a line of heights "x,y ...", thin at its ends, its edge below hanging unevenly, `deep` at the most. */
export function cap(k: Kit, line: string, deep: number, shade: string = S.snowShade): void {
  const at = line.trim().split(/\s+/).map((knot) => knot.split(',').map(Number) as [number, number]);
  const top = at.flatMap(([x, y], i): [number, number][] => {
    const next = at[i + 1];
    return next ? [[x, y], [x + (next[0] - x) * 0.34, y + (next[1] - y) * 0.34], [x + (next[0] - x) * 0.7, y + (next[1] - y) * 0.7]] : [[x, y]];
  });
  const n = top.length - 1;
  const under = top.slice(1, -1).map(([x, y], i): [number, number] => [x, y + deep * Math.min(1, Math.min(i + 1, n - i - 1) * 0.5) * [1, 0.56, 0.86, 1.16, 0.62][i % 5]!]).reverse();
  const join = (dots: readonly (readonly [number, number])[], by = 0): string => dots.map(([x, y]) => `${n1(x)},${n1(y + by)}`).join(' ');
  const [first, last] = [at[0]!, at.at(-1)!];
  const shape = `${first.join(',')}! ${join(at.slice(1, -1))} ${last.join(',')}! ${join(under)}`;
  k.wash(shape, S.snow, S.snowDeep, 1.4);
  k.within(shape, () => k.ink(`${last.join(',')} ${join(under)} ${first.join(',')}`, shade, deep * 0.7));
}

/** A knitted band, closed outline and the line its ribs follow across. */
export function knitted(k: Kit, shape: string, tones: readonly [body: string, shade: string, line: string], ribs: string, shaded: string): void {
  k.wash(shape, tones[0], tones[2], 2);
  k.within(shape, () => {
    k.wash(shaded, tones[1]);
    k.ink(ribs, tones[1], 3);
  });
}

/** A paper lantern lit from within, hung at its top. */
export function lantern(k: Kit, x: number, y: number, r: number, paper: string, lit: string): void {
  k.glow(x, y + r * 1.2, r * 2.6, S.moonLight + '60');
  k.wash(blob(x, y + r * 1.25, r * 0.86, r * 1.15), k.linear(x - r, 0, x + r, 0, paper, lit, lit, paper), S.lanternLine, 1.6);
  for (let i = 1; i < 5; i++) k.ink(`${x - r * 0.8},${y + r * (0.3 + i * 0.38)} ${x},${y + r * (0.38 + i * 0.38)} ${x + r * 0.8},${y + r * (0.3 + i * 0.38)}`, S.lanternLine + '70', 1.3);
  k.wash(`${x - r * 0.42},${y}! ${x + r * 0.42},${y}! ${x + r * 0.42},${y + r * 0.2}! ${x - r * 0.42},${y + r * 0.2}!;${x - r * 0.42},${y + r * 2.3}! ${x + r * 0.42},${y + r * 2.3}! ${x + r * 0.42},${y + r * 2.5}! ${x - r * 0.42},${y + r * 2.5}!`, S.black);
}
