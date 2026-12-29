import { DRAWN } from '../../palette';
import { createRandom } from '../../sim/random';
import type { Print } from '../posters/print';
import { toward } from './draw';
import { hedge, HEDGE_SHAPES } from './hedge';
import { FRONT_CELLS, frontHeight, plantSize, type FrontName } from './layout';
import { drawFlower, drawLeaf, flowerShape, leafShape, type Flower, type Head, type Leaf, type LeafKind, type Petals, type Point } from './leaves';
import { outlineOf, type Outline } from './outline';

/*
 * The plants of a platform (millimetres), a clump of each kind: a mound of leaves that comes down to the soil at both
 * its ends, a deep flat tone inside, leaves in the light over it, and flowers in two tones over them. A clump's leaves
 * and flowers are laid out here once, for the painter to draw and for the outline its mesh is cut along
 * (outline.ts, clumpMesh.ts).
 */

export const CLUMPS = ['geranium', 'marigold', 'petunia', 'hedge', 'hydrangeaBlue', 'hydrangeaViolet', 'border'] as const satisfies readonly FrontName[];
export type ClumpName = (typeof CLUMPS)[number];
type MoundName = Exclude<ClumpName, 'hedge'>;

/** A row of leaves over a mound: how high in it their tips reach (1: its top), how many, and their tone. */
type Row = readonly [reach: number, count: number, tone: Leaf['tone']];

interface Mound {
  readonly tones: readonly [number, number, number, number];
  /** Where it stands: its two ends, and how high it is in the middle. */
  readonly from: number;
  readonly to: number;
  readonly high: number;
  readonly leaf: LeafKind;
  readonly long: number;
  readonly rows: readonly Row[];
  /** Its flowers: [along, over the soil, half as wide]. */
  readonly flowers: readonly Flower[];
  /** Buds on bent stalks, hanging over the leaves. */
  readonly buds?: readonly Point[];
  /** Stems that lean out past its ends, each from the mound out to a head or a leaf at its tip. */
  readonly sprigs?: readonly { readonly from: Point; readonly to: Point; readonly leaf?: number }[];
}

type At = readonly [x: number, y: number, r: number];
const set = (head: Head, petals: Petals, ...places: readonly At[]): Flower[] => places.map(([x, y, r]) => ({ head, petals, x, y, r }));

const { leaves: LEAVES } = DRAWN;
const BOX = { tones: LEAVES.planter, from: 86, to: 994 } as const;
export const MOUNDS: Readonly<Record<MoundName, Mound>> = {
  geranium: {
    ...BOX, high: 262, leaf: 'round', long: 96,
    rows: [[0.55, 11, 'deep'], [0.98, 11, 'deep'], [1.12, 12, 'mid'], [0.82, 8, 'mid'], [0.55, 8, 'mid'], [0.68, 5, 'lit']],
    flowers: set('umbel', 'geranium', [166, 176, 44], [262, 274, 56], [372, 222, 50], [470, 316, 62], [598, 250, 52], [700, 306, 58], [806, 218, 46], [898, 214, 50], [310, 136, 40], [548, 138, 44], [764, 122, 38], [40, 112, 34]),
    buds: [[240, 192], [648, 172], [858, 146]],
    sprigs: [{ from: [170, 60], to: [40, 112] }, { from: [940, 70], to: [1040, 128], leaf: 78 }],
  },
  marigold: {
    ...BOX, high: 252, leaf: 'narrow', long: 96,
    rows: [[0.6, 13, 'deep'], [1, 15, 'deep'], [1.14, 21, 'mid'], [0.86, 13, 'mid'], [0.55, 15, 'mid'], [0.98, 9, 'lit'], [0.66, 8, 'lit']],
    flowers: set('pompom', 'marigold', [158, 168, 40], [226, 262, 48], [330, 216, 44], [420, 290, 50], [528, 246, 48], [628, 292, 46], [716, 224, 50], [816, 272, 46], [904, 186, 44], [262, 142, 40], [462, 152, 42], [612, 134, 40], [806, 142, 42], [1036, 108, 34]),
    sprigs: [{ from: [910, 60], to: [1036, 108] }, { from: [150, 60], to: [46, 116], leaf: 74 }],
  },
  petunia: {
    ...BOX, high: 254, leaf: 'oval', long: 78,
    rows: [[0.6, 13, 'deep'], [1, 14, 'deep'], [1.12, 18, 'mid'], [0.86, 11, 'mid'], [0.5, 12, 'mid'], [0.94, 8, 'lit'], [0.62, 6, 'lit']],
    flowers: [
      ...set('trumpet', 'petunia', [164, 172, 44], [318, 292, 50], [408, 212, 46], [610, 300, 50], [700, 216, 46], [886, 218, 48], [262, 120, 42], [500, 126, 44], [812, 128, 42], [38, 84, 36]),
      ...set('trumpet', 'petuniaPale', [230, 248, 46], [506, 262, 50], [796, 284, 46], [610, 172, 42], [370, 104, 38], [950, 148, 40], [1042, 92, 36]),
    ],
    sprigs: [{ from: [150, 50], to: [38, 84] }, { from: [930, 50], to: [1042, 92] }],
  },
  hydrangeaBlue: {
    tones: LEAVES.hydrangea, from: 40, to: 740, high: 690, leaf: 'broad', long: 168,
    rows: [[0.4, 7, 'deep'], [0.72, 7, 'deep'], [0.95, 8, 'deep'], [1.02, 9, 'mid'], [0.78, 6, 'mid'], [0.52, 6, 'mid'], [0.32, 6, 'mid'], [0.62, 4, 'lit'], [0.4, 3, 'lit']],
    flowers: set('ball', 'hydrangeaBlue', [158, 352, 88], [252, 574, 112], [402, 730, 124], [548, 596, 112], [628, 362, 92], [330, 398, 100], [482, 420, 96]),
  },
  hydrangeaViolet: {
    tones: LEAVES.hydrangea, from: 40, to: 740, high: 660, leaf: 'broad', long: 168,
    rows: [[0.4, 7, 'deep'], [0.72, 7, 'deep'], [0.95, 8, 'deep'], [1.02, 9, 'mid'], [0.78, 6, 'mid'], [0.52, 6, 'mid'], [0.32, 6, 'mid'], [0.62, 4, 'lit'], [0.4, 3, 'lit']],
    flowers: set('ball', 'hydrangeaViolet', [156, 308, 84], [238, 508, 104], [374, 664, 116], [536, 742, 104], [612, 520, 104], [446, 484, 108], [634, 306, 80], [312, 330, 88]),
  },
  border: {
    tones: LEAVES.bed, from: 60, to: 940, high: 560, leaf: 'narrow', long: 168,
    rows: [[0.45, 13, 'deep'], [0.8, 13, 'deep'], [1, 14, 'deep'], [1.12, 17, 'mid'], [0.8, 13, 'mid'], [0.52, 13, 'mid'], [0.33, 13, 'mid'], [0.9, 9, 'lit'], [0.56, 7, 'lit'], [0.37, 5, 'lit']],
    flowers: [
      ...set('spike', 'salvia', [306, 512, 27], [650, 500, 26]),
      ...set('spike', 'salviaViolet', [420, 560, 28], [768, 496, 26]),
      ...set('rays', 'cosmos', [214, 456, 58], [536, 624, 62], [856, 400, 56], [404, 300, 54], [640, 330, 52]),
      ...set('rays', 'daisy', [148, 300, 50], [488, 440, 54], [736, 408, 52], [300, 190, 48], [884, 250, 46]),
      ...set('pompom', 'marigold', [214, 292, 50], [560, 206, 54], [752, 226, 50], [424, 140, 48], [150, 158, 44], [664, 108, 46], [866, 128, 44]),
    ],
  },
};

/** How high a mound stands at `x`: round, down to the soil at both ends. */
function heightAt({ from, to, high }: Mound, x: number): number {
  const t = (x - from) / (to - from);
  return t <= 0 || t >= 1 ? 0 : high * (1 - Math.abs(2 * t - 1) ** 2.3) ** 0.75;
}

/** The leaves of a mound, from the back to the front, fanned out from its foot. */
function leavesOf(name: MoundName): Leaf[] {
  const mound = MOUNDS[name];
  const { from, to, long, leaf: kind, rows } = mound;
  const rng = createRandom(FRONT_CELLS[name][0] * 31 + FRONT_CELLS[name][1] + 5);
  const leaves = rows.flatMap(([reach, count, tone], row) =>
    Array.from({ length: count }, (_, i): Leaf => {
      const t = (i + 0.5 + rng.range(-0.28, 0.28)) / count;
      const x = from + (0.05 + 0.9 * t) * (to - from);
      const turn = (2 * t - 1) * 1.15 + rng.range(-0.34, 0.34);
      const l = long * rng.range(0.84, 1.1);
      // Its tip at its row's height, and its stalk under it.
      const tip = Math.max(heightAt(mound, x) * reach * rng.range(0.93, 1.05), l * 0.72);
      const own: Leaf = { kind, x: x - Math.sin(turn) * l * 0.35, y: Math.max(tip - Math.cos(turn) * l, kind === 'round' ? -l * 0.2 : 0), turn, long: l, tone, ring: kind === 'round' && row >= rows.length - 2 };
      // All of it in the cell, where the cell's edge would cut it off.
      const xs = leafShape(own).map(([at]) => at);
      return { ...own, x: own.x + Math.max(8 - Math.min(...xs), 0) - Math.max(Math.max(...xs) - (plantSize(name)[0] - 8), 0) };
    }),
  );
  for (const { from: [ax, ay], to: [bx, by], leaf } of mound.sprigs ?? []) {
    if (!leaf) continue;
    const turn = Math.atan2(bx - ax, by - ay);
    leaves.push({ kind, x: bx - Math.sin(turn) * leaf * 0.7, y: by - Math.cos(turn) * leaf * 0.7, turn, long: leaf, tone: 'mid', ring: false });
  }
  return leaves;
}
const PLANTED = new Map((Object.keys(MOUNDS) as MoundName[]).map((name) => [name, leavesOf(name)]));

/** A stem from one point to another, bent up out of the leaves, as a line of points. */
const stem = ([ax, ay]: Point, [bx, by]: Point): Point[] => Array.from({ length: 5 }, (_, i): Point => {
  const t = i / 4;
  return [ax + (bx - ax) * t * t * 0.5 + (bx - ax) * t * 0.5, ay + (by - ay) * (1 - (1 - t) ** 1.7)];
});
const STEM = 5;

/** How near its outline a clump is cut (shares of its height): finely in a planter, which is looked at alone, more roughly in a bed's row, and farther off. */
const NEAR: Readonly<Record<ClumpName, number>> = { geranium: 0.012, marigold: 0.012, petunia: 0.012, hedge: 0.007, hydrangeaBlue: 0.04, hydrangeaViolet: 0.04, border: 0.06 };
const FAR: Readonly<Record<ClumpName, number>> = { ...NEAR, hedge: 0.02, hydrangeaBlue: 0.1, hydrangeaViolet: 0.1, border: 0.12 };

function cut(name: ClumpName, off: number): Outline {
  const [wide, high] = plantSize(name);
  if (name === 'hedge') return outlineOf(HEDGE_SHAPES, wide, high, off, () => true, true);
  const mound = MOUNDS[name];
  const steps = Array.from({ length: 41 }, (_, i) => mound.from + ((mound.to - mound.from) * i) / 40);
  const shapes = [
    [[mound.from, 0], ...steps.slice(1, -1).map((x): Point => [x, heightAt(mound, x)]), [mound.to, 0]] as Point[],
    ...PLANTED.get(name)!.map(leafShape),
    ...mound.flowers.map(flowerShape),
    ...(mound.sprigs ?? []).map(({ from, to }) => {
      const line = stem(from, to);
      return [...line.map(([x, y]): Point => [x, y + STEM]), ...line.reverse().map(([x, y]): Point => [x, y - STEM])];
    }),
  ];
  return outlineOf(shapes, wide, high, off, (x) => x > mound.from && x < mound.to);
}
const outlines = (off: Readonly<Record<ClumpName, number>>): Readonly<Record<ClumpName, Outline>> => Object.fromEntries(CLUMPS.map((name) => [name, cut(name, off[name] * plantSize(name)[1])])) as Record<ClumpName, Outline>;
/** The outlines, as they are looked at, and of fewer points for what is farther off. */
export const OUTLINES = outlines(NEAR);
export const FAR_OUTLINES = outlines(FAR);

/** How high an outline stands at `x` and what is free under it there (0–1 all of them). */
export function outlineAt(line: Outline, x: number): readonly [top: number, foot: number] {
  const at = Math.min(Math.max(x, line[0]![0]), line.at(-1)![0]);
  const i = Math.min(Math.max(line.findIndex(([to]) => to > at) - 1, 0), line.length - 2);
  const [[a, top, foot], [b, top1, foot1]] = [line[at >= line.at(-1)![0] ? line.length - 2 : i]!, line[at >= line.at(-1)![0] ? line.length - 1 : i + 1]!];
  const t = (at - a) / (b - a);
  return [top + (top1 - top) * t, foot + (foot1 - foot) * t];
}

/** A clump, all of its cell: past its outline lies the ink that bounds it. */
export function clump(p: Print, name: ClumpName): void {
  const [side, end] = [(FRONT_CELLS[name][4] - plantSize(name)[0]) / 2, (frontHeight(name) - plantSize(name)[1]) / 2];
  const [wide, high] = plantSize(name);
  if (name === 'hedge') return p.at(side, end, 0, 1, () => hedge(p));
  const mound = MOUNDS[name];
  const { tones, flowers, buds = [], sprigs = [], long } = mound;
  const [, mid, deep, ink] = tones;
  const texel = FRONT_CELLS[name][4] / FRONT_CELLS[name][2];
  p.box(-20, -20, FRONT_CELLS[name][4] + 40, frontHeight(name) + 40, ink);
  p.at(side, end, 0, 1, () => {
    const line = OUTLINES[name];
    const dark = toward(deep, ink, 0.55);
    // What shows between its leaves, up to the ink round it.
    const inside = (): Print => p.corners([...line.map(([x, top]): Point => [x * wide, high - top * high]), ...[...line].reverse().map(([x, , foot]): Point => [x * wide, foot === 0 ? high + 60 : high - foot * high])]);
    inside().fill(dark);
    inside().stroke(ink, texel * 2.4);
    const steps = Array.from({ length: 33 }, (_, i) => mound.from + ((mound.to - mound.from) * i) / 32);
    const body = (): Print => p.corners([...steps.map((x): Point => [x, high - heightAt(mound, x)]), [mound.to, high + 60], [mound.from, high + 60]]);
    body().fill(deep);
    const leaves = PLANTED.get(name)!;
    for (const leaf of leaves) if (leaf.tone === 'deep') drawLeaf(p, leaf, high, tones, 0);
    // Its foot in the shade of all that is over it.
    const lumps = Math.round((mound.to - mound.from) / (long * 1.3));
    p.inside(body, () => {
      for (let i = 0; i <= lumps; i++) p.oval(mound.from + ((mound.to - mound.from) * i) / lumps, high + long * 0.1, long * 0.85, long * (0.42 + 0.22 * ((i * 7) % 3))).fill(dark);
    });
    // Each head on its stalk, those over the leaves from behind them.
    for (const f of flowers) {
      if (f.head === 'trumpet') continue;
      const root: Point = [f.x + (wide / 2 - f.x) * 0.18, f.y * 0.35];
      p.curve(stem(root, [f.x, f.y]).map(([x, y]) => [x, high - y]), true).stroke(ink, texel * 3);
      p.curve(stem(root, [f.x, f.y]).map(([x, y]) => [x, high - y]), true).stroke(mid, texel * 1.5);
    }
    for (const { from, to } of sprigs) {
      p.curve(stem(from, to).map(([x, y]) => [x, high - y]), true).stroke(ink, STEM * 2 + texel);
      p.curve(stem(from, to).map(([x, y]) => [x, high - y]), true).stroke(mid, STEM * 1.4);
    }
    for (const leaf of leaves) if (leaf.tone !== 'deep') drawLeaf(p, leaf, high, tones, texel * 0.8);
    for (const [x, y] of buds) {
      const bend: Point[] = [[x - 26, high - y + 44], [x - 22, high - y - 14], [x - 8, high - y - 24], [x, high - y - 10]];
      p.curve(bend, true).stroke(ink, texel * 2.4);
      p.curve(bend, true).stroke(mid, texel * 1.1);
      const [lit, shade, dark] = DRAWN.petals[flowers[0]!.petals];
      p.oval(x, high - y, 11, 15).fill(lit);
      p.inside(() => p.oval(x, high - y, 11, 15), () => p.box(x + 1, high - y - 20, 20, 40, shade));
      p.oval(x, high - y, 11, 15).stroke(dark, texel * 0.8);
    }
    // The heads, the lowest in front.
    for (const f of [...flowers].sort((a, b) => b.y - a.y)) drawFlower(p, f, high);
  });
}
