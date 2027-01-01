import { WOOD_CARDS } from '../../config';
import type { Random } from '../../sim/random';
import { inside, scrub, upright } from './insidePaint';
import { clamp, type Clump, mix, type SeasonPicture, type SeasonPictures, type Stroke, type TreePlan } from './treePlan';

/*
 * Winter's own pictures (#369): the broadleaved trees bare, with the snow on their boughs. By the style whose boxes each takes
 * (treePlan.ts, SeasonPicture); all others are summer's.
 *
 * A bare crown fills the same outline as its leaves do in summer, and its boughs are grown into it: points are strewn through the
 * leaves' masses, and from the trunk's head the wood grows step by step towards those nearest to it, forking where they part, until it
 * has been to all of them. So the boughs share out the crown as a tree's do, never cross to a scribble and end evenly all round it. A bough
 * is as thick as all it bears (the pipes of a tree), and on its upper side lies the snow.
 */

const UP = Math.PI / 2;
/** The one of the hills' three pictures of treetops that is kept for evergreens. */
export const EVERGREEN_TOPS = 2;
/** Tones under this are wood (treePictures.ts, WOOD_TONE): the bark's own paint. */
const BARK = 0.05;

interface Growth {
  /** Where the trunk ends and the crown begins, and how thick (half) a twig's end is. */
  readonly fork: number;
  readonly tip: number;
  /** How far apart the points lie that it grows to, and how long a step is. */
  readonly apart: number;
  readonly step: number;
  /** How much thicker a bough is than what it bears: the root of the sum of its branches' powers. */
  readonly power: number;
  /** Where its foot is, across from the picture's middle. */
  readonly at?: number;
}
type Mass = Pick<Clump, 'x' | 'y' | 'rx' | 'ry'>;

interface Node { x: number; y: number; from: number; w: number; kids: number }

/** Grow a tree from the ground into the masses of a summer crown. */
function grow(masses: readonly Mass[], half: number, { fork, tip, apart, step, power, at: foot = 0 }: Growth, rng: Random): Node[] {
  const goals: [number, number][] = [];
  for (let y = fork + 0.03; y < 0.97; y += apart) {
    for (let x = -half; x < half; x += apart) {
      const px = x + rng.range(0.05, 0.95) * apart;
      const py = y + rng.range(0.05, 0.95) * apart;
      if (masses.some((c) => ((px - c.x) / c.rx) ** 2 + ((py - c.y) / c.ry) ** 2 < 0.92)) goals.push([px, py]);
    }
  }
  const lean = rng.range(-0.02, 0.02);
  const nodes: Node[] = [];
  for (let i = 0, n = Math.round(fork / step); i <= n; i++) nodes.push({ x: foot + lean * (i / n) ** 2, y: (fork * i) / n, from: i - 1, w: 0, kids: 0 });
  const near = new Int32Array(goals.length);
  const at = new Float64Array(goals.length).fill(Infinity);
  let seen = 0;
  for (let turn = 0; turn < 60 && goals.length > 0; turn++) {
    for (; seen < nodes.length; seen++) {
      // Only its head forks, not the trunk below it.
      if (nodes[seen]!.y < fork - 0.03) continue;
      goals.forEach(([x, y], g) => {
        const d = (x - nodes[seen]!.x) ** 2 + (y - nodes[seen]!.y) ** 2;
        if (d < at[g]!) [at[g], near[g]] = [d, seen];
      });
    }
    const pull = new Map<number, [number, number]>();
    goals.forEach(([x, y], g) => {
      if (at[g]! < (1.3 * step) ** 2) return;
      const o = nodes[near[g]!]!;
      const d = Math.sqrt(at[g]!);
      const p = pull.get(near[g]!) ?? [0, 0];
      pull.set(near[g]!, [p[0] + (x - o.x) / d, p[1] + (y - o.y) / d]);
    });
    if (pull.size === 0) break;
    for (const [i, [px, py]] of pull) {
      const o = nodes[i]!;
      const back = nodes[Math.max(o.from, 0)]!;
      // It goes on the way it went, a little upwards.
      const len = Math.hypot(px, py) || 1;
      const was = Math.hypot(o.x - back.x, o.y - back.y) || 1;
      const dx = px / len + (0.55 * (o.x - back.x)) / was + rng.range(-0.18, 0.18);
      const dy = py / len + (0.55 * (o.y - back.y)) / was + 0.12 + rng.range(-0.18, 0.18);
      const long = Math.hypot(dx, dy) || 1;
      if (o.kids > 2) continue;
      o.kids++;
      nodes.push({ x: o.x + (dx / long) * step, y: o.y + (dy / long) * step, from: i, w: 0, kids: 0 });
    }
  }
  const sum = nodes.map(() => 0);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const o = nodes[i]!;
    o.w = Math.max(sum[i]! ** (1 / power), tip);
    if (o.from >= 0) sum[o.from]! += o.w ** power;
  }
  return nodes;
}

/** How a bare tree's picture differs from another's. */
interface Wood extends Growth {
  /** How thick (half) a bough is from which on it is painted as bark: the thinner ones are paler, and go over into the twigs' haze. */
  readonly bark: number;
  /** How thick its snow lies at the least, and from how many times a twig's thickness on a bough carries any: on the finest it would be a flicker of white and dark as they go by. */
  readonly snow: number;
  readonly laden: number;
  /** How much farther apart the boughs of its far side are. */
  readonly far: number;
  /** In a wall's picture, where bark is told by how deep in the wood it stands (insidePaint.ts). */
  readonly within?: boolean;
}

/** What a bare tree is painted of: its boughs with the light along one side and the snow on top, and behind them the boughs of its far side and the twigs, paler and paler. */
function bare(masses: readonly Mass[], half: number, crown: TreePlan['crown'], wood: Wood, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  const dab = (x: number, y: number, hl: number, hw: number, turn: number, nx: number, ny: number, tone: number, z: number): void => void strokes.push({ x, y, hl, hw, turn, nx, ny, tone, z });
  const bark = wood.within ? inside(0, 0.3) : { nx: 0, ny: -0.2, tone: BARK };
  const lit = wood.within ? inside(0.35, 0.7) : { nx: 0.9, ny: 0, tone: 0.09 };
  const kept = (v: number, l: number, side: number): number => clamp(v, -side + l + 0.008, side - l - 0.008);
  /** Every step of a growth but its trunk's: from, to, which way, how thick. */
  const along = (nodes: readonly Node[], from: number, put: (x: number, y: number, long: number, turn: number, w: number, i: number, ends: boolean) => void): void => nodes.forEach((o, i) => {
    if (i === 0 || o.y < from) return;
    const a = nodes[o.from]!;
    put((a.x + o.x) / 2, (a.y + o.y) / 2, Math.hypot(o.x - a.x, o.y - a.y), Math.atan2(o.y - a.y, o.x - a.x), mix(a.w, o.w, 0.5), i, o.kids === 0);
  });
  const far = grow(masses, half * 0.95, { ...wood, fork: wood.fork + 0.04, apart: wood.apart * wood.far, step: wood.step * 1.35 }, rng);
  along(far, wood.fork + 0.08, (x, y, long, turn, w) => dab(x, y, long, Math.min(w * 0.85, 0.0055), turn, 0, 0.1, 0.5, -0.7));
  along(grow(masses, half, wood, rng), 0, (x, y, long, turn, w, i, ends) => {
    const z = 0.3 - 2 * w;
    if (y < wood.fork) {
      // The trunk, broader where it goes into the ground.
      const wide = w * (1 + 0.55 * clamp(1 - y / 0.06) ** 2);
      for (const k of [-0.5, 0.5]) dab(x + k * wide, y, long * 1.7, wide * 0.55, turn, bark.nx, bark.ny, bark.tone, z);
      dab(x, y, long * 1.7, wide * 0.6, turn, bark.nx, bark.ny, bark.tone, z);
      dab(x + wide * 0.55, y, long * 1.3, wide * 0.3, turn, lit.nx, lit.ny, lit.tone, z + 0.001);
      return;
    }
    const thin = w < wood.bark;
    dab(x, y, Math.max(long, w * 1.2), w, turn, ...(thin ? [0.1, 0, 0.56] as const : [bark.nx, bark.ny, bark.tone] as const), z);
    if (!thin) dab(x + w * 0.5 * Math.sin(turn), y, long * 1.1, w * 0.36, turn, lit.nx, lit.ny, lit.tone, z + 0.001);
    const flat = Math.abs(Math.cos(turn));
    if (flat > 0.25 && w > wood.tip * wood.laden) {
      const side = Math.cos(turn) < 0 ? -1 : 1;
      const off = (w * 0.5 + 0.001) * side;
      dab(x - Math.sin(turn) * off, y + Math.cos(turn) * off, long * 0.95, Math.max(w * 0.62, wood.snow) * mix(0.62, 1.1, flat), turn, 0.1, 0.8, 0.9, z + 0.002);
    }
    // Its twigs: at every end a fork, and all along the thin boughs one to either side by turns.
    if (w > wood.tip * 2.4) return;
    for (const way of ends ? [-0.4, 0.45] : [i % 2 ? 0.8 : -0.8]) {
      const b = turn + way + rng.range(-0.2, 0.2);
      const l = rng.range(0.015, 0.028);
      dab(kept(x + Math.cos(b) * l, l, half), Math.min(y + Math.sin(b) * l, 0.975 - l), l, wood.tip, b, 0.1, 0.0, 0.66, -0.5);
    }
  });
  return { clumps: [], limbs: [], strokes, crown };
}

const WOOD: Wood = { fork: 0.25, tip: 0.0029, apart: 0.046, step: 0.024, power: 2.1, bark: 0.0052, snow: 0.0021, laden: 1.45, far: 1.35 };
/** A bare tree in the outline of summer's. */
const tree = (of: Partial<Wood> = {}): SeasonPicture => ({
  plan(rng, _variant, summer) {
    const own = summer();
    return bare(own.clumps.filter((c) => c.z > -0.3), own.crown.rx, own.crown, { ...WOOD, ...of }, rng);
  },
});

/**
 * Snow heaped on a shrub: flat pillows of uneven width lying one over another, white on their heads and blue underneath, hung over a little at either end, with the stems
 * to be seen between. `tall` is its height across (shares of `half`).
 */
function heaps(strokes: Stroke[], half: number, tall: (u: number) => number, n: number, r: number, rng: Random): void {
  for (let i = 0; i < n; i++) {
    const u = ((((i * 7) % n) + 0.5) / n * 2 - 1) * 0.88 + rng.range(-0.05, 0.05);
    // From its head down to half way, the lower ones nearer.
    const down = (i % 3) / 2;
    const wide = r * mix(0.6, 1.55, rng.next() ** 1.5);
    const flat = mix(0.58, 0.36, (wide / r - 0.6) / 0.95);
    const x = clamp(u * half, -half + wide * 1.25, half - wide * 1.25);
    const y = Math.max(tall(u) * mix(0.95, 0.42, down) * rng.range(0.9, 1.05) - wide * 0.3, wide * 0.5);
    const z = 0.1 + 0.3 * down + 0.01 * i;
    const lean = rng.range(-0.16, 0.16);
    for (const [dx, dy, turn, k, thick, ny, tone] of [[0.02, -0.2, 0, 1.04, 1, 0.8, 0.3], [-0.5, -0.06, 0.45, 0.6, 1, 0.85, 0.92], [0.5, -0.06, -0.45, 0.6, 1, 0.85, 0.92], [0, 0.05, 0, 0.9, 0.95, 0.85, 1]] as const) {
      strokes.push({ x: x + dx * wide, y: y + dy * wide, hl: wide * k, hw: wide * flat * thick, turn: turn + lean, nx: 0.1, ny, tone, z });
    }
  }
}

/** A shrub: stems fanned from the ground, bare, and the snow they hold up. */
function shrub(half: number, high: number, peak: number, stems: number, thick: number, pillows: number, r: number, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  const tall = (u: number): number => high * (1 - 0.55 * clamp(Math.abs(u - peak) / (1 + Math.abs(peak))) ** 1.6) * (1 - 0.5 * clamp((Math.abs(u) - 0.7) / 0.3) ** 2);
  for (let i = 0; i < stems; i++) {
    const near = ((i * 5) % stems) / stems;
    const u = (((i + 0.5) / stems) * 2 - 1) * 0.9 + rng.range(-0.05, 0.05);
    const top = tall(u) * rng.range(0.86, 1.12);
    const root = u * 0.55 * half;
    const x = clamp(u * half * 1.04, -half + 0.03, half - 0.03);
    // In two strokes, bent outwards, the upper one the thinner and the paler; every third comes up through the snow.
    const mx = mix(root, x, 0.38);
    for (const [x0, y0, x1, y1, w, tone] of [[root, 0, mx, top * 0.52, 1, 0.3], [mx, top * 0.5, x, Math.min(top, 0.84), 0.72, 0.5]] as const) {
      strokes.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, hl: Math.hypot(x1 - x0, y1 - y0) * 0.56, hw: thick * w, turn: Math.atan2(y1 - y0, x1 - x0), nx: 0.1, ny: 0, tone: tone + 0.16 * near, z: i % 3 === 0 ? 0.62 : -0.4 + 0.3 * near, ...(y0 === 0 ? { rooted: true } : {}) });
    }
  }
  heaps(strokes, half * 0.94, (u) => tall(u) * 0.9, pillows, r, rng);
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.35, rx: half, ry: 0.6 } };
}

/** A willow: its boughs arched over, and from them the bare withies hanging, straw and violet, a little snow along the arches. */
const willow: SeasonPicture = {
  plan(rng, _variant, summer) {
    const own = summer();
    const half = WOOD_CARDS.willow.wide / 2;
    const strokes: Stroke[] = [];
    const n = 84;
    for (let i = 0; i < n; i++) {
      const back = i % 3 === 0;
      const u = (((i * 31) % n) + 0.5) / n * 2 - 1;
      const top = 0.93 - 0.32 * Math.abs(u) ** 1.8 - rng.range(0, 0.14);
      const hem = Math.min(rng.range(0.1, 0.44), top - 0.24);
      const x = u * half * 0.86;
      const parts = 4;
      for (let k = 0; k < parts; k++) {
        const y = mix(top, hem, (k + 0.5) / parts);
        strokes.push({ x: x + 0.012 * u * k, y, hl: ((top - hem) / parts) * 0.62, hw: 0.0032 - 0.0003 * k, turn: UP - 0.05 * u, nx: 0.2, ny: 0.1, tone: (back ? 0.4 : 0.58) + rng.range(-0.06, 0.1), z: back ? -0.5 : 0.1 });
      }
      // Where it turns over the bough.
      if (i % 2 === 0) strokes.push({ x: x * 0.97, y: top + 0.004, hl: 0.02, hw: 0.004, turn: -0.9 * u, nx: 0.1, ny: 0.8, tone: 0.9, z: 0.2 });
    }
    return { ...own, clumps: [], strokes };
  },
};

/**
 * The mixed wood from within: mist between the trunks, rank behind rank, over the white floor; over it the twigs of all that stand farther in, a soft haze against the sky,
 * and before them a few trees of its own, bare, with bushes in snow along its foot.
 */
const mixedWall: SeasonPicture = {
  plan(rng, variant) {
    const half = WOOD_CARDS.mixedWall.wide / 2;
    const strokes: Stroke[] = [];
    // How high the haze stands: a few crowns beside one another, lower at the picture's sides.
    const crowns = variant % 2 ? [[-0.66, 0.78, 0.25], [-0.2, 0.95, 0.27], [0.28, 0.87, 0.25], [0.68, 0.74, 0.22]] as const : [[-0.68, 0.74, 0.22], [-0.3, 0.88, 0.25], [0.17, 0.95, 0.27], [0.64, 0.79, 0.25]] as const;
    const high = (u: number): number => Math.max(...crowns.map(([at, top, wide]) => top - 0.3 * clamp(Math.abs(u - at) / (wide * 1.5)) ** 2));
    const columns = 34;
    for (let i = 0; i < columns; i++) {
      const u = ((i + 0.5) / columns) * 2 - 1;
      // The mist, lightest low down in the openings.
      upright(strokes, u * half * 0.95, 0.03, 0.56 + rng.range(-0.03, 0.03), 0.036, 0.036, half, inside(0.56 + 0.16 * Math.sin(5 * u + variant) * Math.sin(13 * u), 0.55), -1 + 0.0002 * ((i * 7) % columns));
    }
    // The twigs of the trees farther in, from the mist up, paler and paler.
    for (let i = 0; i < 130; i++) {
      const u = clamp((((i * 37) % 130) + 0.5) / 130 * 2 - 1, -0.95, 0.95);
      const top = high(u) * rng.range(0.84, 0.99);
      const low = mix(0.44, top, rng.range(0, 0.45));
      const lean = rng.range(-0.3, 0.3);
      const long = (top - low) / 2;
      strokes.push({ x: clamp(u * half * 0.97, -half + long * 0.34 + 0.012, half - long * 0.34 - 0.012), y: low + long, hl: long, hw: rng.range(0.006, 0.012), turn: UP - lean, nx: 0.2 * lean, ny: 0.05, tone: mix(0.34, 0.56, (i % 7) / 6), z: -0.92 + 0.002 * (i % 7) });
    }
    for (const [n, w, deep, foot, z] of [[15, 0.0036, 0.4, 0.1, -0.85], [9, 0.006, 0.24, 0.07, -0.75], [5, 0.0095, 0.08, 0.03, -0.65]] as const) {
      // The floor's white before each rank, and what grows there.
      for (let i = 0; i < 9; i++) strokes.push({ x: (((i + rng.range(0.2, 0.8)) / 9) * 2 - 1) * half * 0.8, y: foot - 0.015, hl: 0.14, hw: 0.02, turn: rng.range(-0.05, 0.05), nx: 0, ny: 0.8, tone: 0.44 + 0.1 * ((i + n) % 3), z: z - 0.01 });
      for (let i = 0; i < 5; i++) scrub(strokes, (((i + rng.range(0.1, 0.9)) / 5) * 2 - 1) * half * 0.8, foot - 0.01, rng.range(0.03, 0.07), rng.range(0.02, 0.05), deep + 0.1, z - 0.005, half, rng);
      for (let i = 0; i < n; i++) {
        const x = (((i + rng.range(0.1, 0.9)) / n) * 2 - 1) * half * 0.9;
        const top = Math.min(high(x / half) - 0.12, 0.8) * rng.range(0.85, 1);
        upright(strokes, x, foot, top, w * rng.range(0.9, 1.3), w * 0.4, half, inside(deep + rng.range(-0.04, 0.04), 0.35), z);
        // Two boughs, up and out.
        for (const side of [-1, 1]) {
          const from = mix(foot, top, rng.range(0.5, 0.72));
          const long = rng.range(0.05, 0.1);
          strokes.push({ x: clamp(x + side * long * 0.55, -half + long, half - long), y: from + long * 0.8, hl: long, hw: w * 0.5, turn: UP - side * 0.6, ...inside(deep + 0.06, 0.4), z });
        }
      }
    }
    crowns.forEach(([u, top, wide], i) => {
      const x = clamp(u * half + rng.range(-0.03, 0.03), -half + 0.2, half - 0.2);
      const of = { x, y: top - 0.2, rx: Math.min(wide * half * 1.5, half - Math.abs(x)), ry: 0.2 };
      const tree = bare([of], half, of, { ...WOOD, at: x, fork: top - 0.5, tip: 0.0024, apart: 0.05, step: 0.028, far: 1.5, within: true }, rng);
      strokes.push(...tree.strokes!.map((s) => ({ ...s, z: -0.25 + 0.1 * i + 0.02 * s.z })));
    });
    heaps(strokes, half * 0.97, () => 0.06, 17, 0.05, rng);
    return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.66, rx: half, ry: 0.4 } };
  },
};

/**
 * A hill's wood from afar: bare crowns shoulder to shoulder, each a soft dome of twigs, paler to its rim over the dark of its boughs, and low between them the white
 * of the ground. The third is a stand of cedars, for where the hill's leaves are an evergreen's (seasonPlants.ts, EVERGREEN_TOPS).
 */
const canopy: SeasonPicture = {
  plan(rng, variant) {
    const half = 1;
    const strokes: Stroke[] = [];
    const clumps: Clump[] = [];
    if (variant === EVERGREEN_TOPS) {
      const n = 11;
      for (let i = 0; i < n; i++) {
        const row = i % 3;
        const r = rng.range(0.12, 0.155);
        const x = ((((i * 4) % n) + 0.5) / n * 2 - 1) * 0.84 + rng.range(-0.04, 0.04);
        const top = [0.96, 0.74, 0.52][row]! - rng.range(0, 0.1);
        const own = rng.range(-0.08, 0.05);
        for (const [dy, k] of [[0.08, 0.34], [0.2, 0.62], [0.36, 0.9], [0.52, 1]] as const) {
          const rx = r * k;
          clumps.push({ x: clamp(x, -half + rx * 1.4, half - rx * 1.4), y: Math.max(top - dy, 0.08), z: 0.1 * row + 0.01 * i + 0.001 * k, rx, ry: 0.1, deep: 0.1 + 0.3 * dy, leaf: 0.03, hang: 0.9, tone: own, of: { x, y: top - 0.3, rx: r * 1.1, ry: 0.4 }, turn: [0.4, 0.6] });
        }
      }
      return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.45, rx: half * 0.95, ry: 0.6 } };
    }
    for (const [row, [n, top, off]] of ([[4, 0.94, 0], [3, 0.68, 0.5], [4, 0.44, -0.2]] as const).entries()) {
      for (let i = 0; i < n; i++) {
        const r = rng.range(0.27, 0.37);
        const x = clamp((((i + 0.5 + off * 0.5 + rng.range(-0.2, 0.2)) / n) * 2 - 1) * 0.92, -half + r * 1.05, half - r * 1.05);
        // The card's own head is a mound, so that a row of them makes no wall.
        const head = top + rng.range(-0.08, 0.03) - (row === 0 ? 0.26 * x * x : 0);
        const foot = head - r * 1.1;
        const z = 0.1 * row + 0.01 * i;
        const own = rng.range(-0.07, 0.07);
        // The ground's white at its foot, before the row behind.
        for (const side of [-0.5, 0.45]) strokes.push({ x: x + side * r, y: foot + rng.range(0, 0.03), hl: r * 0.62, hw: 0.03, turn: rng.range(-0.1, 0.1), nx: 0, ny: 0.8, tone: 0.9, z: z - 0.004 });
        // Its boughs from one foot, dark, with a little snow along them, and round them its twigs, each from nearer its middle to its rim: so thin that the floor shows through.
        const rays = 23;
        for (let k = 0; k < rays; k++) {
          const u = ((k + rng.range(0.2, 0.8)) / rays) * 2 - 1;
          const tx = x + u * r * 0.96;
          const ty = foot + (0.34 + 0.72 * Math.sqrt(1 - u * u)) * r * rng.range(0.94, 1.14);
          const bx = x + u * r * 0.3;
          const turn = Math.atan2(ty - foot, tx - bx);
          const long = Math.hypot(ty - foot, tx - bx);
          const nx = 0.4 * u;
          if (k % 3 === 1) {
            strokes.push({ x: mix(bx, tx, 0.36), y: mix(foot, ty, 0.36), hl: long * 0.4, hw: 0.011, turn, nx, ny: -0.1, tone: 0.24 + own, z: z + 0.002 });
            const at = rng.range(0.35, 0.7);
            strokes.push({ x: mix(bx, tx, at) + 0.008, y: mix(foot, ty, at) + 0.006, hl: long * 0.14, hw: 0.007, turn, nx: 0, ny: 0.75, tone: 0.8, z: z + 0.003 });
          }
          for (const [from, to, w, tone, lean] of [[0.25, 0.8, 0.012, 0.42, 0], [0.5, 1, 0.01, 0.56, 0.3], [0.48, 0.96, 0.01, 0.6, -0.32]] as const) {
            const m = (from + to) / 2;
            const l = (long * (to - from)) / 2;
            strokes.push({ x: clamp(mix(bx, tx, m) + Math.sin(lean) * l * 0.7, -half + 0.02, half - 0.02), y: Math.min(mix(foot, ty, m), 0.985 - l), hl: l, hw: w, turn: turn - lean, nx, ny: 0.05, tone: tone + own + rng.range(-0.06, 0.06), z: z + (from > 0.3 ? 0 : 0.001) });
          }
        }
      }
    }
    return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.45, rx: half * 0.95, ry: 0.6 } };
  },
};

export const WINTER_PICTURES: SeasonPictures = {
  round: tree(), tall: tree(), wide: tree({ fork: 0.23 }), fruit: tree({ fork: 0.2, tip: 0.0034, apart: 0.064, step: 0.03, snow: 0.0034, laden: 1.1, far: 1.6 }),
  oak: tree({ fork: 0.3, apart: 0.036 }),
  sapling: tree({ fork: 0.14, tip: 0.0026, apart: 0.046, step: 0.026, bark: 0.007 }),
  willow,
  mixedWall,
  bush: { plan: (rng) => shrub(0.5, 0.82, 0.05, 21, 0.018, 8, 0.15, rng) },
  under: { plan: (rng, variant) => shrub(0.825, 0.78, [-0.34, 0.22, 0.46][variant % 3]!, 32, 0.017, 11, 0.17, rng) },
  canopy,
};
