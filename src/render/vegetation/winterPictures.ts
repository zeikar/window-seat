import { WOOD_CARDS } from '../../config';
import type { Random } from '../../sim/random';
import { inside, scrub, upright } from './insidePaint';
import { clamp, type Clump, mix, type SeasonPicture, type SeasonPictures, type Stroke, type TreePlan } from './treePlan';

/*
 * Winter's own pictures (#369): the broadleaved trees bare, with the snow on their boughs. By the style whose boxes each takes
 * (treePlan.ts, SeasonPicture); all others are summer's.
 *
 * A bare crown fills the same outline as its leaves do in summer. Its boughs leave the trunk one above another and run out and up to
 * that outline, each to a share of it of its own, and where one forks its share is parted between the two. So no bough crosses another of
 * its own side to a scribble, and all of them end evenly round the crown. A bough is as thick as all it bears (the pipes of a tree), and
 * on its upper side lies the snow.
 */

const UP = Math.PI / 2;
/** The one of the hills' three pictures of treetops that is kept for evergreens. */
export const EVERGREEN_TOPS = 2;
/** Tones under this are wood (treePictures.ts, WOOD_TONE): the bark's own paint. */
const BARK = 0.05;

interface Growth {
  /** Where the crown begins, how much higher the trunk runs on up into it, and how thick (half) a twig's end is. */
  readonly fork: number;
  readonly leader: number;
  readonly tip: number;
  /** How many boughs leave the trunk, and how far apart along the crown's outline their ends are. */
  readonly boughs: number;
  readonly apart: number;
  /** How much thicker a bough is than what it bears: the root of the sum of its branches' powers. */
  readonly power: number;
  /** How far round from its top the crown has boughs (rad). */
  readonly round: number;
  /** Where its foot is, across from the picture's middle. */
  readonly at?: number;
}
type Mass = Pick<Clump, 'x' | 'y' | 'rx' | 'ry'>;

/** One piece of a bough: from, to, how thick (half) at either end, and whether it is a twig's last. */
interface Piece { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly w0: number; readonly w1: number; readonly end: boolean }

/** Grow a tree from the ground into the masses of a summer crown, its ends `reach` as far out as they are. */
function grow(masses: readonly Mass[], { fork, leader, tip, boughs, apart, power, round, at: foot = 0 }: Growth, reach: number, rng: Random): Piece[] {
  const pieces: Piece[] = [];
  const lean = rng.range(-0.02, 0.02);
  const top = fork + leader;
  const trunk = (y: number): number => foot + lean * (y / top) ** 2;
  // How far out the crown is from the trunk's head, by the share `s` of the way round it from its top, either way.
  const middle = fork + 0.6 * leader;
  const out = (s: number): number => {
    const [dx, dy] = [Math.sin(s * round), Math.cos(s * round)];
    for (let d = 1; d > 0.05; d -= 0.02) if (masses.some((c) => ((foot + d * dx - c.x) / c.rx) ** 2 + ((middle + d * dy - c.y) / c.ry) ** 2 < 1)) return d;
    return 0.05;
  };
  const rim = Array.from({ length: 33 }, (_, i) => out(i / 16 - 1));
  const rimAt = (s: number): number => {
    const i = clamp((s + 1) * 16, 0, 31.999);
    const near = (k: number): number => rim[clamp(k, 0, 32)]!;
    const even = (k: number): number => 0.25 * near(k - 1) + 0.5 * near(k) + 0.25 * near(k + 1);
    return mix(even(Math.floor(i)), even(Math.floor(i) + 1), i % 1);
  };
  /** Where a bough to the share `s` leaves the trunk: the more to the side the lower. */
  const leaves = (s: number): number => fork + leader * (1 - Math.min(Math.abs(s), 1)) ** 1.1;
  /** A place on the way to `s`, `t` of it along: out first and then up. */
  const way = (s: number, t: number): [number, number] => {
    const far = rimAt(s) * reach;
    const y0 = leaves(s);
    const ex = foot + far * Math.sin(s * round);
    const ey = middle + far * Math.cos(s * round);
    const x0 = trunk(y0);
    const cx = mix(x0, ex, 0.52);
    const cy = mix(y0, ey, 0.36);
    return [(1 - t) ** 2 * x0 + 2 * t * (1 - t) * cx + t * t * ex, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * cy + t * t * ey];
  };
  /** A bough from `t` on, with the share from `a` to `b` of the outline before it: it comes as thick as what it bears. */
  const bough = (s0: number, t0: number, a: number, b: number, depth: number): number => {
    const s1 = mix(a, b, rng.range(0.42, 0.58));
    const wide = (b - a) * round * rimAt(s1) * reach;
    const last = wide < apart || depth > 6;
    const t1 = last ? rng.range(0.86, 1) : t0 + (1 - t0) * (depth === 0 ? rng.range(0.3, 0.46) : rng.range(0.32, 0.46));
    let w1 = tip;
    if (!last) {
      // One of the two goes on the way it came, and bears more.
      const cut = mix(a, b, rng.next() < 0.5 ? rng.range(0.34, 0.46) : rng.range(0.54, 0.66));
      w1 = (bough(s1, t1, a, cut, depth + 1) ** power + bough(s1, t1, cut, b, depth + 1) ** power) ** (1 / power);
    }
    // Drawn with a little bend of its own, for no wood is a ruler's.
    const [ax, ay] = way(s0, t0);
    const [bx, by] = way(s1, t1);
    const n = Math.max(Math.round(Math.hypot(bx - ax, by - ay) / 0.03), 1);
    const bend = rng.range(-0.1, 0.1) * Math.hypot(bx - ax, by - ay);
    const w0 = depth === 0 ? w1 * 1.25 : w1 * 1.06;
    const point = (k: number): [number, number] => {
      const u = k / n;
      const [x, y] = way(mix(s0, s1, u * (1.6 - 0.6 * u)), mix(t0, t1, u));
      const bow = bend * 4 * u * (1 - u);
      return [x - ((by - ay) / 0.3) * bow, y + ((bx - ax) / 0.3) * bow];
    };
    for (let k = 0; k < n; k++) {
      const [x0, y0] = point(k);
      const [x1, y1] = point(k + 1);
      pieces.push({ x0, y0, x1, y1, w0: mix(w0, w1, k / n), w1: mix(w0, w1, (k + 1) / n), end: last && k === n - 1 });
    }
    return w0;
  };
  // Its boughs leave the trunk by turns to the left and the right, and what is above each is the thinner for it.
  const edges = Array.from({ length: boughs + 1 }, (_, i) => (i === 0 ? -1 : i === boughs ? 1 : (i / boughs) * 2 - 1 + rng.range(-0.22, 0.22) / boughs));
  const borne: { y: number; w: number }[] = [];
  for (let i = 0; i < boughs; i++) {
    const s = (edges[i]! + edges[i + 1]!) / 2;
    borne.push({ y: leaves(s), w: bough(s, 0, edges[i]!, edges[i + 1]!, 0) });
  }
  const thick = (y: number): number => borne.reduce((sum, o) => sum + (o.y > y - 1e-6 ? o.w ** power : 0), 0) ** (1 / power);
  const head = Math.max(...borne.map((o) => o.y));
  const steps = Math.round(head / 0.045);
  for (let i = 0; i < steps; i++) {
    const [y0, y1] = [(head * i) / steps, (head * (i + 1)) / steps];
    pieces.push({ x0: trunk(y0), y0, x1: trunk(y1), y1, w0: thick(y0), w1: thick(y1), end: false });
  }
  return pieces;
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
  // Deep in a wood the trunks go into the mist: pure white on their boughs would hang there by itself.
  const snow = wood.within ? { ny: 0.3, tone: 0.74 } : { ny: 0.8, tone: 0.9 };
  const kept = (v: number, l: number): number => clamp(v, -half + l + 0.008, half - l - 0.008);
  /** Every piece of a growth but its trunk's: its middle, how long, which way, how thick. */
  const along = (pieces: readonly Piece[], from: number, put: (x: number, y: number, long: number, turn: number, w: number, i: number, end: boolean) => void): void => pieces.forEach((p, i) => {
    if (p.y1 >= from) put((p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, Math.hypot(p.x1 - p.x0, p.y1 - p.y0), Math.atan2(p.y1 - p.y0, p.x1 - p.x0), (p.w0 + p.w1) / 2, i, p.end);
  });
  const twigs = (x: number, y: number, turn: number, i: number, end: boolean, tone: number, z: number): void => {
    for (const way of end ? [-0.36, 0.4] : [i % 2 ? 0.6 : -0.6]) {
      const b = turn + way + rng.range(-0.12, 0.12);
      const l = rng.range(0.018, 0.03);
      dab(kept(x + Math.cos(b) * l, l), Math.min(y + Math.sin(b) * l, 0.975 - l), l, wood.tip, b, 0.1, 0, tone, z);
    }
  };
  // The boughs of its far side, a paler haze; and those that come towards the eye, which end before the crown's outline does.
  along(grow(masses, { ...wood, fork: wood.fork + 0.04, apart: wood.apart * wood.far }, 0.94, rng), wood.fork + 0.08, (x, y, long, turn, w, i, end) => {
    dab(x, y, long, Math.min(w * 0.85, 0.0055), turn, 0, 0.1, 0.5, -0.7);
    if (end) twigs(x, y, turn, i, end, 0.56, -0.72);
  });
  const near = grow(masses, { ...wood, fork: wood.fork + 0.05, boughs: Math.max(wood.boughs - 3, 2), apart: wood.apart * 1.5, round: wood.round * 0.8 }, 0.6, rng);
  for (const [k, pieces] of [grow(masses, wood, 1, rng), near].entries()) along(pieces, k === 0 ? 0 : wood.fork + 0.06, (x, y, long, turn, w, i, end) => {
    const z = 0.3 + 0.12 * k - 2 * w;
    if (y < wood.fork) {
      // The trunk, broader where it goes into the ground.
      const wide = w * (1 + 0.2 * clamp(1 - y / 0.06) ** 2);
      for (const side of [-0.5, 0.5]) dab(x + side * wide, y, long * 1.7, wide * 0.55, turn, bark.nx, bark.ny, bark.tone, z);
      dab(x, y, long * 1.7, wide * 0.6, turn, bark.nx, bark.ny, bark.tone, z);
      dab(x + wide * 0.55, y, long * 1.3, wide * 0.3, turn, lit.nx, lit.ny, lit.tone, z + 0.001);
      // It goes on down into the ground: cut off there, and not run out to points.
      if (y < 0.03) {
        strokes.push({ x, y: 0.02, hl: 0.11, hw: wide, turn: UP, ...bark, z, rooted: true });
        strokes.push({ x: x + wide * 0.55, y: 0.03, hl: 0.1, hw: wide * 0.34, turn: UP, ...lit, z: z + 0.001, rooted: true });
      }
      return;
    }
    const thin = w < wood.bark;
    dab(x, y, Math.max(long, w * 1.2), w, turn, ...(thin ? [0.1, 0, 0.56] as const : [bark.nx, bark.ny, bark.tone] as const), z);
    if (!thin) dab(x + w * 0.5 * Math.sin(turn), y, long * 1.1, w * 0.36, turn, lit.nx, lit.ny, lit.tone, z + 0.001);
    const flat = Math.abs(Math.cos(turn));
    if (flat > 0.2 && w > wood.tip * wood.laden) {
      const side = Math.cos(turn) < 0 ? -1 : 1;
      const off = (w * 0.5 + 0.001) * side;
      dab(x - Math.sin(turn) * off, y + Math.cos(turn) * off, long * 0.95, Math.max(w * 0.72, wood.snow) * mix(0.7, 1.1, flat), turn, 0.1, snow.ny, snow.tone, z + 0.002);
    }
    // Its twigs: at every end a fork, and all along the thin boughs one to either side by turns.
    if (w < wood.tip * 1.9) twigs(x, y, turn, i, end, 0.66, -0.5);
  });
  return { clumps: [], limbs: [], strokes, crown };
}

const WOOD: Wood = { fork: 0.25, leader: 0.27, tip: 0.0033, boughs: 7, apart: 0.052, power: 2.05, round: 1.62, bark: 0.0052, snow: 0.0038, laden: 1.3, far: 2.3 };
/** A bare tree in the crown of summer's. Its card is cut to an outline of its own on Low: summer's runs to a point at the foot, where no trunk was to be seen, and this one's stands dark on the snow. */
const tree = (of: Partial<Wood> = {}, outline?: string): SeasonPicture => ({
  ...(outline ? { outline } : {}),
  plan(rng, _variant, summer) {
    const own = summer();
    return bare(own.clumps.filter((c) => c.z > -0.3), own.crown.rx, own.crown, { ...WOOD, ...of }, rng);
  },
});

/**
 * Snow heaped on a shrub: one mound of many small heaps, each over the next lower one's head, white above and blue underneath, so that it is round and not a flat cloth; the lower the
 * sparser, with the stems to be seen between, and about its foot, `drift` of its width, the ground's. `tall` is its height across (shares of `half`).
 */
function heaps(strokes: Stroke[], half: number, tall: (u: number) => number, n: number, r: number, drift: number, rng: Random): void {
  const heap = (x: number, y: number, wide: number, lean: number, flat: number, z: number, rooted = false): void => {
    // Its shade, hung a little lower; its two shoulders; its head.
    for (const [dx, dy, turn, k, thick, ny, tone] of [[0.04, -0.24, 0, 1, 0.5, 0.8, 0.3], [-0.42, -0.06, 0.4, 0.55, 0.42, 0.85, 0.92], [0.42, -0.08, -0.4, 0.55, 0.42, 0.85, 0.92], [0, 0.06, 0, 0.8, 0.5, 0.85, 1]] as const) {
      strokes.push({ x: x + dx * wide, y: y + dy * wide * flat, hl: wide * k, hw: wide * thick * flat, turn: turn * flat + lean, nx: 0.1, ny, tone, z, ...(rooted ? { rooted } : {}) });
    }
  };
  for (let row = 0; row < 3; row++) {
    const many = Math.round(n * [1.2, 1.1, 0.8][row]!);
    for (let i = 0; i < many; i++) {
      // Low down there are gaps.
      if (row === 2 && rng.next() < 0.35) continue;
      const u = (((i + (row % 2 ? 0.5 : 0) + 0.25) / many) * 2 - 1) * 0.9 + rng.range(-0.05, 0.05);
      const wide = r * rng.range(0.8, 1.4);
      const x = clamp(u * half, -half + wide * 1.1, half - wide * 1.1);
      const y = Math.max(tall(x / half) * [0.96, 0.7, 0.42][row]! * rng.range(0.93, 1.05) - wide * 0.4, wide * 0.5);
      heap(x, y, wide, rng.range(-0.14, 0.14) - 0.3 * u, [1.05, 1, 0.8][row]! * rng.range(0.85, 1.1), 0.1 + 0.12 * row + 0.002 * ((i * 7) % many));
    }
  }
  // And about its foot the snow of the ground lies up against it.
  const drifts = Math.round(half * 9);
  for (let i = 0; i < drifts; i++) {
    const wide = half * 0.26 * drift * rng.range(0.8, 1.2);
    heap(clamp((((i + 0.5) / drifts) * 2 - 1) * half * 0.86 * drift, -half + wide * 1.1, half - wide * 1.1), 0.035 + rng.range(0, 0.03), wide, 0, 0.42, 0.6 + 0.002 * (i % 3), true);
  }
}

/** A shrub: stems fanned from the ground, bare, and the snow they hold up. */
function shrub(half: number, high: number, peak: number, stems: number, thick: number, pillows: number, r: number, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  const tall = (u: number): number => high * (1 - 0.55 * clamp(Math.abs(u - peak) / (1 + Math.abs(peak))) ** 1.6) * (1 - 0.5 * clamp((Math.abs(u) - 0.7) / 0.3) ** 2);
  for (let i = 0; i < stems; i++) {
    const near = ((i * 5) % stems) / stems;
    const u = (((i + 0.5) / stems) * 2 - 1) * 0.92 + rng.range(-0.04, 0.04);
    // Every fourth comes out through the snow.
    const out = i % 4 === 1;
    const top = tall(u) * (out ? rng.range(1.02, 1.16) : rng.range(0.7, 0.9));
    const root = u * 0.6 * half;
    const x = clamp(u * half * 1.04, -half + 0.03, half - 0.03);
    // In two strokes, bent outwards, the upper one the thinner and the paler, and a fork at its end.
    const mx = mix(root, x, 0.38);
    const my = top * 0.52;
    const end = Math.min(top, 0.84);
    const z = -0.4 + 0.3 * near;
    strokes.push({ x: (root + mx) / 2, y: my / 2, hl: Math.hypot(mx - root, my) * 0.56, hw: thick, turn: Math.atan2(my, mx - root), nx: 0.1, ny: 0, tone: 0.3 + 0.16 * near, z, rooted: true });
    for (const side of [-1, 1]) {
      const fx = clamp(x + side * 0.022, -half + 0.012, half - 0.012);
      const fy = end - (side > 0 ? 0.03 : 0);
      strokes.push({ x: (mx + fx) / 2, y: (my + fy) / 2, hl: Math.hypot(fx - mx, fy - my) * 0.56, hw: thick * 0.5, turn: Math.atan2(fy - my, fx - mx), nx: 0.1, ny: 0, tone: 0.5 + 0.16 * near, z: out ? 0.26 : z });
    }
  }
  heaps(strokes, half * 0.96, (u) => tall(u) * 0.94, pillows, r, 0.62, rng);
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
    }
    // The boughs they hang from, out from the trunk's head and over, under snow.
    for (const u of [-0.86, -0.56, -0.28, 0.06, 0.34, 0.6, 0.88]) {
      const [x1, y1] = [u * half * 0.9, 0.84 - 0.36 * Math.abs(u) ** 1.8];
      const [cx, cy] = [0.5 * x1, 0.98 - 0.1 * Math.abs(u)];
      const at = (t: number): [number, number] => [2 * t * (1 - t) * cx + t * t * x1, (1 - t) ** 2 * 0.5 + 2 * t * (1 - t) * cy + t * t * y1];
      for (let k = 0; k < 9; k++) {
        const [ax, ay] = at(k / 9);
        const [bx, by] = at((k + 1) / 9);
        const turn = Math.atan2(by - ay, bx - ax);
        const long = Math.hypot(bx - ax, by - ay);
        const w = mix(0.009, 0.003, k / 8);
        const side = Math.cos(turn) < 0 ? -1 : 1;
        strokes.push({ x: (ax + bx) / 2, y: (ay + by) / 2, hl: long * 0.9, hw: w, turn, nx: 0, ny: -0.2, tone: BARK, z: 0.05 });
        if (Math.abs(Math.cos(turn)) > 0.25) strokes.push({ x: (ax + bx) / 2 - Math.sin(turn) * w * 0.6 * side, y: (ay + by) / 2 + Math.cos(turn) * w * 0.6 * side, hl: long * 0.85, hw: Math.max(w * 0.7, 0.004), turn, nx: 0.1, ny: 0.8, tone: 0.9, z: 0.06 });
      }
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
      const tree = bare([of], half, of, { ...WOOD, at: x, fork: top - 0.5, tip: 0.0024, apart: 0.1, far: 2, within: true }, rng);
      strokes.push(...tree.strokes!.map((s) => ({ ...s, z: -0.25 + 0.1 * i + 0.02 * s.z })));
    });
    heaps(strokes, half * 0.97, (u) => 0.06 + 0.02 * Math.sin(17 * u + variant), 13, 0.045, 1, rng);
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
  round: tree({}, 'bare'), tall: tree({}, 'bare'), wide: tree({ fork: 0.23 }, 'bare'), fruit: tree({ fork: 0.2, leader: 0.16, tip: 0.0042, boughs: 6, apart: 0.08, snow: 0.0048, laden: 1.2, far: 1.7 }, 'bare'),
  oak: tree({ fork: 0.3, apart: 0.042 }),
  sapling: tree({ fork: 0.14, leader: 0.4, tip: 0.0026, apart: 0.06, bark: 0.007 }),
  willow,
  mixedWall,
  bush: { plan: (rng) => shrub(0.5, 0.82, 0.05, 23, 0.015, 7, 0.1, rng) },
  under: { plan: (rng, variant) => shrub(0.825, 0.78, [-0.34, 0.22, 0.46][variant % 3]!, 38, 0.014, 11, 0.105, rng) },
  canopy,
};
