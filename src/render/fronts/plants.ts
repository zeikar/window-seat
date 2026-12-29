import { DRAWN } from '../../palette';
import { createRandom, type Random } from '../../sim/random';
import type { Print } from '../posters/print';
import { toward } from './draw';
import { FRONT_CELLS, frontHeight, type FrontName } from './layout';

/*
 * The plants of a platform (millimetres), a clump of each kind: leaves in tufts from a deep ground up to the light, and
 * flowers of real petals in two tones over them. A clump's outline, its leaves and the heads that stand over them, is
 * worked out here once, for the painter to draw in and the mesh to be cut along (stationMakes.ts): nothing of it is
 * see-through, so what a leaf's edge leaves over would be a hard box.
 */

type Tone4 = readonly [number, number, number, number];
type Leaf = 'round' | 'narrow' | 'oval' | 'small' | 'broad';
type Head = 'umbel' | 'pompom' | 'trumpet' | 'ball' | 'rays' | 'spike';

interface Flower {
  readonly x: number;
  /** Its middle's height over the soil. */
  readonly y: number;
  readonly r: number;
  readonly head: Head;
  readonly tone: keyof typeof DRAWN.petals;
}

interface Clump {
  readonly leaves: Tone4;
  readonly leaf: Leaf;
  /** A leaf's length. */
  readonly long: number;
  /** How high the leaves reach, as a share of the cell; and how far it falls towards the ends. */
  readonly foliage: number;
  readonly fall: number;
  readonly flowers: readonly Flower[];
}

export const CLUMPS = ['geranium', 'marigold', 'petunia', 'hedge', 'hydrangeaBlue', 'hydrangeaViolet', 'border'] as const satisfies readonly FrontName[];
export type ClumpName = (typeof CLUMPS)[number];

/** Heads in a loose row or two: `count` of them, evenly but for a little chance. */
function heads(seed: number, count: number, wide: number, [low, high]: readonly [number, number], r: number, head: Head, tones: readonly (keyof typeof DRAWN.petals)[]): Flower[] {
  const rng = createRandom(seed);
  // Those at the ends stand lower, as the leaves do.
  const reach = (x: number): number => 1 - 0.42 * Math.abs((2 * x) / wide - 1) ** 6;
  return Array.from({ length: count }, (_, i) => {
    const x = ((i + 0.5 + rng.range(-0.28, 0.28)) / count) * wide;
    const size = r * rng.range(0.86, 1.1);
    // High and low by turns, so that they don't stand in a line.
    const y = low + (high - low) * (i % 2 === 0 ? rng.range(0.55, 1) : rng.range(0, 0.5));
    return { x: Math.min(Math.max(x, size + 6), wide - size - 6), y: y * reach(x), r: size, head, tone: tones[rng.int(0, tones.length)]! };
  });
}

const LEAVES = DRAWN.leaves;
const PLANTS: Readonly<Record<ClumpName, Clump>> = {
  geranium: { leaves: LEAVES.planter, leaf: 'round', long: 62, foliage: 0.66, fall: 0.6, flowers: heads(11, 9, 1000, [246, 322], 56, 'umbel', ['geranium']).concat(heads(13, 6, 1000, [120, 200], 52, 'umbel', ['geranium'])) },
  marigold: { leaves: LEAVES.planter, leaf: 'narrow', long: 58, foliage: 0.62, fall: 0.6, flowers: heads(23, 13, 1000, [230, 318], 46, 'pompom', ['marigold']).concat(heads(25, 9, 1000, [120, 190], 42, 'pompom', ['marigold'])) },
  petunia: { leaves: LEAVES.planter, leaf: 'oval', long: 54, foliage: 0.64, fall: 0.6, flowers: heads(35, 14, 1000, [220, 306], 47, 'trumpet', ['petunia', 'petunia', 'petuniaPale']).concat(heads(37, 12, 1000, [80, 180], 45, 'trumpet', ['petunia', 'petunia', 'petuniaPale'])) },
  hedge: { leaves: LEAVES.hedge, leaf: 'small', long: 56, foliage: 0.94, fall: 0, flowers: [] },
  hydrangeaBlue: { leaves: LEAVES.hydrangea, leaf: 'broad', long: 128, foliage: 0.72, fall: 0.4, flowers: heads(47, 5, 780, [470, 800], 122, 'ball', ['hydrangeaBlue']).concat(heads(49, 3, 780, [330, 420], 104, 'ball', ['hydrangeaBlue'])) },
  hydrangeaViolet: { leaves: LEAVES.hydrangea, leaf: 'broad', long: 128, foliage: 0.7, fall: 0.4, flowers: heads(53, 5, 780, [450, 810], 118, 'ball', ['hydrangeaViolet']).concat(heads(57, 3, 780, [320, 430], 106, 'ball', ['hydrangeaViolet'])) },
  border: {
    leaves: LEAVES.bed,
    leaf: 'narrow',
    long: 118,
    foliage: 0.6,
    fall: 0.25,
    flowers: heads(63, 5, 1000, [560, 800], 62, 'rays', ['cosmos', 'daisy']).concat(heads(61, 5, 1000, [430, 640], 58, 'spike', ['salvia']), heads(67, 7, 1000, [250, 470], 52, 'pompom', ['marigold']), heads(71, 6, 1000, [110, 300], 52, 'rays', ['daisy', 'cosmos'])),
  },
};

/** How many pieces a clump's outline is cut in. */
const PIECES: Readonly<Record<ClumpName, number>> = { geranium: 30, marigold: 30, petunia: 30, hedge: 18, hydrangeaBlue: 20, hydrangeaViolet: 20, border: 24 };

/** The outline a clump is cut along: points across it (0–1) and how high it stands there (0–1 of its cell). */
export type Outline = readonly (readonly [x: number, y: number])[];

function outlineOf(name: ClumpName): Outline {
  const { foliage, fall, long, flowers } = PLANTS[name];
  const [wide, high] = [FRONT_CELLS[name][4], frontHeight(name)];
  const rng = createRandom(FRONT_CELLS[name][0] * 31 + FRONT_CELLS[name][1]);
  const n = PIECES[name];
  const points: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * wide;
    const end = Math.abs((2 * i) / n - 1) ** 6;
    // Tips and hollows of the leaves by turns.
    let y = high * foliage * (1 - fall * end) + long * (i % 2 === 0 ? rng.range(-0.34, -0.05) : rng.range(0.05, 0.3));
    for (const f of flowers) {
      const across = f.head === 'spike' ? f.r * 0.5 : f.r;
      const dx = (x - f.x) / (across + wide / n / 2);
      if (Math.abs(dx) < 1) y = Math.max(y, f.y + (f.head === 'spike' ? f.r * 2.1 * (1 - Math.abs(dx) * 0.6) : f.r * Math.sqrt(1 - dx * dx)) + 6);
    }
    points.push([x / wide, Math.min(y / high, 0.99)]);
  }
  // The hedge runs on into its own copy.
  if (name === 'hedge') points[n]![1] = points[0]![1];
  return points;
}
export const OUTLINES = Object.fromEntries(CLUMPS.map((name) => [name, outlineOf(name)])) as Readonly<Record<ClumpName, Outline>>;

/** How high a clump's outline stands at `x` (0–1 both). */
export function outlineAt(name: ClumpName, x: number): number {
  const line = OUTLINES[name];
  const at = Math.min(Math.max(x, 0), 1) * (line.length - 1);
  const i = Math.min(Math.floor(at), line.length - 2);
  return line[i]![1] + (line[i + 1]![1] - line[i]![1]) * (at - i);
}

/** One leaf at the origin, its stalk's end there and its tip up. */
function leafShape(p: Print, kind: Leaf, l: number): void {
  const { c } = p;
  if (kind === 'round') {
    // A geranium's: round and scalloped, notched where the stalk meets it.
    c.beginPath();
    const n = 7;
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI * 1.36 + (i / n) * Math.PI * 1.72;
      const [x, y] = [Math.cos(a) * l * 0.46, -l * 0.46 + Math.sin(a) * l * 0.46];
      if (i === 0) c.moveTo(0, -l * 0.3);
      const m = a - (Math.PI * 1.72) / n / 2;
      c.quadraticCurveTo(Math.cos(m) * l * 0.6, -l * 0.46 + Math.sin(m) * l * 0.6, x, y);
    }
    c.closePath();
    return;
  }
  const wide = { narrow: 0.15, oval: 0.27, small: 0.27, broad: 0.33 }[kind] * l;
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-wide * 1.3, -l * 0.24, -wide * 1.1, -l * 0.7, 0, -l);
  c.bezierCurveTo(wide * 1.1, -l * 0.7, wide * 1.3, -l * 0.24, 0, 0);
  c.closePath();
}

function leaf(p: Print, kind: Leaf, x: number, y: number, turn: number, l: number, lit: number, shade: number, ink: number, line: number): void {
  p.at(x, y, turn, 1, () => {
    leafShape(p, kind, l);
    p.fill(lit);
    // One half of it turns from the light, along its rib.
    p.inside(() => leafShape(p, kind, l), () => p.box(turn > 0 ? 0 : -l, -l * 1.2, l, l * 1.4, shade));
    if (line > 0) {
      leafShape(p, kind, l);
      p.stroke(ink, line, 0.85);
    }
  });
}

/** A round of petals about the origin: `n` of them, `r` out and as wide as `wide` of it. */
function petals(p: Print, n: number, r: number, wide: number, turn: number): void {
  const { c } = p;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = turn + (i / n) * Math.PI * 2;
    const [x, y] = [Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56];
    c.moveTo(x + Math.cos(a) * r * 0.44, y + Math.sin(a) * r * 0.44);
    c.ellipse(x, y, r * 0.44, r * wide, a, 0, Math.PI * 2);
  }
}

/** Two tones over a flower's outline: the shade first, all of it, and the light shifted up and to the left. */
function flower(p: Print, { x, y, r, head, tone }: Flower, foot: number, rng: Random): void {
  const [lit, shade, ink, heart] = DRAWN.petals[tone];
  const { c } = p;
  p.at(x, foot - y, 0, 1, () => {
    if (head === 'umbel' || head === 'ball') {
      // A ball of small flowers.
      const florets = head === 'ball' ? 4 : 5;
      const size = r * (head === 'ball' ? 0.3 : 0.4);
      const places: (readonly [number, number])[] = [[0, 0]];
      for (const [ring, count] of head === 'ball' ? ([[0.4, 6], [0.78, 11]] as const) : ([[0.6, 7]] as const)) for (let i = 0; i < count; i++) places.push([Math.cos((i / count) * 6.283 + ring) * r * ring, Math.sin((i / count) * 6.283 + ring) * r * ring * 0.94]);
      c.beginPath();
      for (const [fx, fy] of places) {
        c.moveTo(fx + size * 1.12, fy);
        c.arc(fx, fy, size * 1.12, 0, 6.283);
      }
      p.fill(ink);
      c.beginPath();
      for (const [fx, fy] of places) {
        c.moveTo(fx + size, fy);
        c.arc(fx, fy, size, 0, 6.283);
      }
      p.fill(shade);
      for (const [fx, fy] of places) {
        const light = fx * 0.55 + fy < r * 0.26;
        p.at(fx, fy, rng.range(0, 1.5), 1, () => {
          petals(p, florets, size * 0.98, head === 'ball' ? 0.4 : 0.34, 0);
          p.fill(light ? lit : toward(shade, lit, 0.22));
          p.oval(0, 0, size * 0.17).fill(light ? heart : ink, light ? 1 : 0.5);
        });
      }
    } else if (head === 'pompom') {
      petals(p, 9, r * 1.1, 0.3, 0.2);
      p.fill(ink);
      petals(p, 9, r, 0.28, 0.2);
      p.fill(shade);
      p.at(-r * 0.08, -r * 0.1, 0, 1, () => {
        petals(p, 9, r * 0.86, 0.26, 0.5);
        p.fill(lit);
        petals(p, 7, r * 0.52, 0.3, 0.1);
        p.fill(shade);
        petals(p, 6, r * 0.42, 0.3, 0.4);
        p.fill(heart);
      });
    } else if (head === 'trumpet') {
      petals(p, 5, r * 1.1, 0.5, 0.3);
      p.fill(ink);
      petals(p, 5, r, 0.47, 0.3);
      p.fill(lit);
      p.inside(() => petals(p, 5, r, 0.47, 0.3), () => p.corners([[r * 0.1, r], [r * 1.1, -r * 0.5], [r * 1.2, r * 1.2]]).fill(shade));
      // The star down its throat.
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const [a, d] = [0.3 + (i / 10) * 6.283, i % 2 === 0 ? r * 0.74 : r * 0.2];
        if (i === 0) c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
        else c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      }
      c.closePath();
      p.fill(heart, 0.85);
      p.oval(0, 0, r * 0.15).fill(ink);
    } else if (head === 'rays') {
      petals(p, 8, r * 1.1, 0.24, 0.1);
      p.fill(ink);
      petals(p, 8, r, 0.2, 0.1);
      p.fill(lit);
      p.inside(() => petals(p, 8, r, 0.2, 0.1), () => p.corners([[0, r * 1.2], [r * 1.2, -r * 0.2], [r * 1.2, r * 1.2]]).fill(shade));
      p.oval(0, 0, r * 0.27).fill(heart);
      p.oval(0, 0, r * 0.27).stroke(ink, 4);
    } else {
      // A spike of small bells, fewer to its tip.
      for (const pass of [0, 1] as const) {
        for (let j = 0; j < 6; j++) {
          const [by, w] = [-r * (j * 0.42 - 0.2), r * (0.46 - 0.055 * j)];
          for (const s of [-1, 1]) {
            p.oval(s * w * 0.6, by, w * 0.66 + (pass ? 0 : 6), r * 0.24 + (pass ? 0 : 6), s * 0.5);
            p.fill(pass ? (s < 0 ? lit : shade) : ink);
          }
        }
      }
    }
  });
}

/** A clump, all of its cell: past its outline lies the ink that bounds it. */
export function clump(p: Print, name: ClumpName): void {
  const { leaves: [light, mid, deep, ink], leaf: kind, long, flowers } = PLANTS[name];
  const [wide, high] = [FRONT_CELLS[name][4], frontHeight(name)];
  const { random } = p;
  p.box(-20, -20, wide + 40, high + 40, ink);
  const top = (x: number): number => outlineAt(name, x / wide) * high;
  // Three depths of leaves, each sparser and lighter: over the deep ground, tufts that catch the light at their tops.
  const tufts = Math.round(wide / (long * 1.7));
  // A hedge is one mass: lit along its top and on a few tufts under it, and let go into shade at its foot.
  const mass = name === 'hedge';
  const lumps = Array.from({ length: tufts * 2 }, (_, i) => mass ? { x: ((i + 0.5 + random.range(-0.2, 0.2)) / (tufts * 2)) * wide, y: i % 3 === 0 ? random.range(0.62, 0.78) : random.range(0.95, 1.02) } : ({ x: ((i + 0.5 + random.range(-0.3, 0.3)) / (tufts * 2)) * wide, y: i % 2 === 0 ? random.range(0.52, 0.72) : random.range(0.84, 1) }));
  const sizeOf = (): number => long * random.range(0.8, 1.15);
  const area = (wide * high) / (long * long);
  const line = Math.max((wide / FRONT_CELLS[name][2]) * 0.9, 3);
  const put = (x: number, y: number, turn: number, l: number, a: number, b: number, w: number): void => {
    // Kept in the outline by its tip, and run on over the ends of what repeats.
    const reach = y + l * Math.cos(turn) * (kind === 'round' ? 0.9 : 1);
    const at = Math.min(y, y - (reach - (top(Math.min(Math.max(x + l * Math.sin(turn), 0), wide)) - 5)));
    for (const over of name === 'hedge' ? [-wide, 0, wide] : [0]) if (x + over > -long && x + over < wide + long) leaf(p, kind, x + over, high - at, turn, l, a, b, ink, w);
  };
  for (let i = 0; i < area * 2.4; i++) {
    const x = random.range(0, wide);
    put(x, random.range(-0.1, 1) * top(x), random.range(-1.3, 1.3), sizeOf(), deep, toward(deep, ink, 0.4), 0);
  }
  for (let i = 0; i < area * 1.7; i++) {
    const x = random.range(0, wide);
    const y = mass ? 1 - random.next() ** 1.6 : random.range(0, 1);
    put(x, y * top(x), random.range(-1.1, 1.1), sizeOf(), y < 0.45 && mass ? toward(mid, deep, 0.55) : mid, deep, line * 0.7);
  }
  // The hedge's shade in one tone, its edge in lobes: all of its foot, and under each of its tufts.
  if (mass) {
    const { c } = p;
    c.beginPath();
    c.rect(-20, high * 0.6, wide + 40, high);
    for (const [y, r, n] of [[0.6, 62, 9], [0.36, 40, 7]] as const) {
      for (let i = 0; i < n; i++) {
        const x = ((i + 0.5) / n) * wide;
        const [rx, ry] = [r * random.range(0.8, 1.25), r * random.range(0.5, 0.95)];
        for (const over of [-wide, 0, wide]) {
          c.moveTo(x + over + rx, high * y);
          c.ellipse(x + over, high * y, rx, ry, 0, 0, Math.PI * 2);
        }
      }
    }
    p.fill(toward(deep, ink, 0.55), 0.6);
  }
  // The stalks of what stands over the leaves.
  for (const f of flowers) if (f.head !== 'ball' && f.head !== 'trumpet') p.corners([[f.x, high - f.y], [f.x + (0.5 - f.x / wide) * 40, high - f.y * 0.3]], true).stroke(mid, line * 1.9);
  // A leaf up to every tip of the outline but the heads'.
  OUTLINES[name].forEach(([x, y], i) => {
    if (i % 2 === 0 || flowers.some((f) => Math.abs(f.x - x * wide) < f.r && f.y + f.r * 2.2 > y * high)) return;
    for (const s of [-1, 1, 0]) {
      const turn = s * 0.55;
      const l = long * (s === 0 ? 1 : 0.85);
      const [bx, by] = [x * wide - l * Math.sin(turn) * 0.4, y * high - l - 4 + (s === 0 ? 0 : l * 0.1)];
      for (const over of name === 'hedge' ? [-wide, 0, wide] : [0]) leaf(p, kind, bx + over, high - by, turn, l, s === 0 ? light : mid, s === 0 ? mid : deep, ink, line);
    }
  });
  // The light comes from the upper left: on the crown of every tuft, fanned out.
  lumps.sort((a, b) => b.y - a.y);
  for (const lump of lumps) {
    for (let i = 0; i < 9; i++) {
      const spread = ((i * 4) % 9) / 8 - 0.5;
      const turn = spread * 2.3 - 0.12;
      const y = lump.y * top(lump.x) - long * random.range(0.8, 1.25);
      put(lump.x + spread * long * 1.5, y - Math.abs(spread) * long * 0.5, turn, sizeOf() * 0.96, i < 6 ? light : mid, i < 6 ? mid : deep, mass ? 0 : line);
    }
  }
  if (kind === 'broad') for (let i = 0; i < 9; i++) put(random.range(0.05, 0.95) * wide, random.range(0.12, 0.5) * high, random.range(-1.2, 1.2), long, light, mid, line);
  // The heads, the lowest in front.
  for (const f of [...flowers].sort((a, b) => b.y - a.y)) flower(p, f, high, random);
}

/** The petals of a sunflower, which its mesh is cut to as well, and how far out the hollows between them lie. */
export const SUNFLOWER = { petals: 14, hollow: 0.74 } as const;

/** A sunflower's head, 100 across: two rounds of petals and a heart of seeds. */
export function sunflower(p: Print): void {
  const [lit, shade, ink] = DRAWN.petals.sunflower;
  const { petals: n } = SUNFLOWER;
  const { c } = p;
  p.box(-10, -10, 120, 120, ink);
  const ray = (a: number, r: number, wide: number): void => {
    c.beginPath();
    c.moveTo(0, 0);
    const [x, y, sx, sy] = [Math.cos(a), Math.sin(a), -Math.sin(a) * wide, Math.cos(a) * wide];
    c.quadraticCurveTo(x * r * 0.62 + sx, y * r * 0.62 + sy, x * r, y * r);
    c.quadraticCurveTo(x * r * 0.62 - sx, y * r * 0.62 - sy, 0, 0);
    c.closePath();
  };
  p.at(50, 50, 0, 1, () => {
    const step = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      ray((i + 0.5) * step, 43, 11);
      p.fill(shade);
    }
    for (let i = 0; i < n; i++) {
      const a = i * step - Math.PI / 2;
      ray(a, 49, 12.5);
      // Those turned down and away from the light are in shade.
      p.fill(Math.sin(a) + Math.cos(a) * 0.6 > 0.55 ? toward(shade, lit, 0.35) : lit);
      ray(a, 49, 12.5);
      p.stroke(ink, 1.2);
      p.corners([[Math.cos(a) * 22, Math.sin(a) * 22], [Math.cos(a) * 36, Math.sin(a) * 36]], true).stroke(shade, 1.4);
    }
    const [rim, deep, seed] = DRAWN.heart;
    p.oval(0, 0, 20.5).fill(rim);
    p.oval(0, 0, 20.5).stroke(ink, 1.6);
    p.oval(1.4, 1.6, 14.5).fill(deep);
    for (let i = 0; i < 46; i++) {
      const [a, r] = [i * 2.39996, 2.8 * Math.sqrt(i)];
      p.oval(Math.cos(a) * r, Math.sin(a) * r, 0.85).fill(seed, r < 13 ? 0.75 : 1);
    }
  });
}
