import { VERGE_PLANT_WIDE, YARD_CROPS } from '../../config';
import type { Random } from '../../sim/random';
import { clamp, type Clump, type Limb, mix, type SeasonPicture, type SeasonPictures, type Stroke, type TreePlan } from './treePlan';
import { depths, leaf } from './waysidePictures';

/** Spring's own pictures (#367): the cherries in blossom, the rape and the milk vetch. By the style whose boxes each takes (treePlan.ts, SeasonPicture); all others are summer's. */

/** Tones under this are flowers (treePictures.ts, BLOOM). */
const BLOOM = 0.05;

/** Have strokes lie within the outline their style's card is cut to (treePictures.ts, OUTLINES: three heights up the picture, and half-widths as shares of `half`). */
function within(strokes: Stroke[], half: number, up: readonly [number, number, number], wide: readonly [number, number, number]): Stroke[] {
  return strokes.map((s) => {
    const [c, n] = [Math.abs(Math.cos(s.turn)), Math.abs(Math.sin(s.turn))];
    const high = n * s.hl + c * s.hw;
    const y = Math.min(s.y, up[2] - high);
    const at = (v: number): number => (v < up[1] ? mix(wide[0], wide[1], clamp(v / up[1])) : mix(wide[1], wide[2], clamp((v - up[1]) / (up[2] - up[1]))));
    const room = Math.max(half * Math.min(at(y - high), at(y + high)) - c * s.hl - n * s.hw, 0);
    return { ...s, x: clamp(s.x, -room, room), y };
  });
}

/** A cherry's clouds of blossom: across from the trunk and up (shares of its half-width and its height), and how large (of its half-width). */
type Cloud = readonly [u: number, y: number, r: number];
const CLOUDS: Readonly<Record<'round' | 'wide' | 'fruit', readonly Cloud[]>> = {
  round: [[0.02, 0.87, 0.26], [-0.44, 0.79, 0.25], [0.46, 0.77, 0.27], [-0.78, 0.6, 0.22], [0.8, 0.57, 0.21], [0.12, 0.66, 0.22], [-0.36, 0.56, 0.2], [0.44, 0.49, 0.19], [-0.7, 0.4, 0.15], [0.74, 0.37, 0.14]],
  wide: [[0.1, 0.86, 0.24], [-0.34, 0.81, 0.24], [0.5, 0.77, 0.24], [-0.74, 0.65, 0.2], [0.82, 0.6, 0.18], [0.1, 0.64, 0.2], [-0.32, 0.56, 0.18], [0.46, 0.51, 0.18], [-0.72, 0.43, 0.14], [0.72, 0.39, 0.14]],
  // An orchard's, kept low and open.
  fruit: [[0.04, 0.82, 0.22], [-0.46, 0.78, 0.24], [0.46, 0.8, 0.22], [-0.8, 0.62, 0.19], [0.8, 0.64, 0.19], [0.08, 0.6, 0.2], [-0.4, 0.55, 0.19], [0.44, 0.54, 0.18], [-0.68, 0.43, 0.13], [0.7, 0.42, 0.13]],
};
/** From how high up its box a tree may be as wide as that (treePictures.ts, OUTLINES). */
const WIDEST = { round: 0.32, wide: 0.5, fruit: 0.36 } as const;
/** Its boughs: the clouds each ends in, the first from the fork and the others out of that one on its way. (The seventh hides the first bough: it has none of its own.) */
const BOUGHS = [[1, 0], [2, 5, 7], [3, 8], [4, 9]] as const;

/**
 * A cherry in full flower: a short dark trunk that forks low into boughs spreading like an open hand, and along and over them its blossom in clouds,
 * each with its own light on its head and its own shade under it. Between them one sees in, to the boughs and to blossom in the shade behind.
 */
function cherry(style: keyof typeof CLOUDS, half: number): SeasonPicture {
  return {
    ...(style === 'fruit' ? {} : { variants: [1] }),
    plan(rng: Random): TreePlan {
      const flip = rng.next() < 0.5 ? -1 : 1;
      const clumps: Clump[] = [];
      const limbs: Limb[] = [];
      const crown = { x: 0, y: 0.6, rx: half, ry: 0.42 };
      const put = (x: number, y: number, r: number, z: number, deep: number, tone: number, of: Clump['of']): void => {
        const ry = r * rng.range(0.62, 0.78);
        const room = half * Math.min(1, 0.04 + Math.max(y - 1.1 * ry, 0) / WIDEST[style]) - r * 1.3;
        clumps.push({ x: clamp(x, -room, room), y: Math.min(y, 0.975 - ry * 1.3), z, rx: r, ry, deep, leaf: 0.0125, hang: 0, tone, of, turn: [0.5, 0.75] });
      };
      const w = 0.032;
      const wood = -0.31;
      const fork = { x: flip * 0.014, y: 0.17 };
      limbs.push({ x0: 0, y0: 0.012, w0: w * 1.4, x1: fork.x, y1: fork.y, w1: w * 1.05, bow: -flip * 0.01, z: wood });
      const at = CLOUDS[style].map(([u, y, r]) => ({ x: flip * u * half + rng.range(-0.012, 0.012), y: y + rng.range(-0.01, 0.01), r: r * half }));
      at.forEach(({ x, y, r }, i) => {
        // Each turns the light round itself, a little round the whole crown.
        const of = { x: mix(x, 0, 0.12), y: y - 0.25 * r, rx: r * 1.5, ry: r * 1.15 };
        const z = 0.1 + 0.05 * i;
        put(x, y, r * 0.66, z, 0, 0.03, of);
        // Smaller ones round its rim: those over it in the light, those under it in its shade, and a few out on their own twigs.
        const n = 6;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + rng.range(-0.3, 0.3);
          const up = Math.sin(a);
          const out = k % 3 === 0 ? 1.12 : 0.82;
          put(x + Math.cos(a) * r * out, y + up * r * 0.66 * out, r * (k % 3 === 0 ? rng.range(0.2, 0.28) : rng.range(0.32, 0.46)), z + (up > 0 ? -0.01 : 0.02) + 0.001 * k, up < -0.2 ? 0.5 : 0, up > 0.3 ? 0.09 : up < -0.2 ? -0.06 : 0, of);
        }
        // Behind, in the crown's own shade.
        if (i < 7) put(x * 0.66 + rng.range(-0.02, 0.02), mix(y, 0.56, 0.32), r * 0.7, -0.6 + 0.01 * i, 0.8, -0.04, crown);
      });
      for (const [main, ...side] of BOUGHS) {
        const to = at[main]!;
        const bow = -Math.sign(to.x) * 0.16 * Math.abs(to.x);
        limbs.push({ x0: fork.x, y0: fork.y - 0.015, w0: w * 0.72, x1: to.x, y1: to.y, w1: w * 0.16, bow, z: wood });
        side.forEach((k, n) => {
          const t = 0.34 + 0.2 * n;
          const end = at[k]!;
          limbs.push({ x0: mix(fork.x, to.x, t), y0: mix(fork.y, to.y, t) - 0.01, w0: w * 0.4, x1: end.x, y1: end.y, w1: w * 0.12, bow: 0.1 * (end.x - to.x), z: wood });
        });
      }
      return { clumps, limbs, strokes: [], crown };
    },
  };
}

/** Petals off a cherry, hanging in the air before it and strewn on the ground at its foot. */
function petals(half: number): SeasonPicture {
  return {
    plan(rng: Random): TreePlan {
      const strokes: Stroke[] = [];
      const petal = (x: number, y: number, hl: number, hw: number, turn: number, z: number): void => void strokes.push({ x, y, hl, hw, turn, nx: rng.range(-0.3, 0.3), ny: 0.6, tone: BLOOM, z });
      for (let i = 0; i < 26; i++) {
        const u = ((i * 11) % 26) / 25 * 2 - 1;
        petal(u * (half - 0.05) + rng.range(-0.02, 0.02), mix(0.14, 0.94, ((i * 7 + 3) % 26) / 25) + rng.range(-0.02, 0.02), 0.019, 0.012, rng.range(0, Math.PI), 0.01 * i);
      }
      for (let i = 0; i < 24; i++) {
        const u = rng.range(-1, 1) * rng.range(0.3, 1);
        petal(u * (half - 0.08), 0.022 + 0.05 * rng.next() * (1 - u * u), rng.range(0.03, 0.06), 0.011, rng.range(-0.1, 0.1), 0.5 + 0.01 * i);
      }
      return { clumps: [], limbs: [], strokes: within(strokes, half, [0, 0.45, 0.925], [0.99, 0.96, 0.5]), crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
    },
  };
}

/** A stand of rape: stems close together over their own green, each with its head of yellow florets, the open ones round and under the buds. `high`: how much of its box it fills. */
function rape(half: number, high: number, n: number, size: number, up: readonly [number, number, number], wide: readonly [number, number, number]): SeasonPicture {
  return {
    plan(rng: Random): TreePlan {
      const strokes: Stroke[] = [];
      const tall = (u: number): number => high * (1 - 0.3 * u * u);
      depths(strokes, half, tall, 0.62, rng);
      for (let i = 0; i < n; i++) {
        const near = ((i * 5) % n) / (n - 1);
        const u = clamp(((i + 0.5) / n) * 2 - 1 + rng.range(-0.08, 0.08), -0.9, 0.9);
        const x = u * (half - size * 1.5);
        const y = tall(u) * mix(0.98, 0.66, near) * rng.range(0.88, 1.03) - size * 0.9;
        const z = -0.3 + near;
        const root = x * 0.85;
        strokes.push({ x: (x + root) / 2, y: y / 2, hl: y * 0.52, hw: 0.011, turn: Math.atan2(y, x - root), nx: 0.2, ny: 0, tone: 0.5, z: z - 0.02, rooted: true });
        for (const [side, at] of [[-1, 0.42], [1, 0.58]] as const) if (rng.next() < 0.8) leaf(strokes, x * 0.95, y * at, size * 1.5, size * 0.42, side > 0 ? 0.7 : Math.PI - 0.7, 0.52 + 0.1 * near, z - 0.01);
        // Its head: a broken ring of florets low, fewer over them, and the buds.
        for (const [dx, dy, s] of [[-0.85, -0.3, 0.5], [0.85, -0.2, 0.5], [0, -0.45, 0.54], [-0.42, 0.34, 0.48], [0.44, 0.4, 0.46], [0.02, 0.9, 0.4]] as const) {
          const r = size * s * rng.range(0.85, 1.15);
          strokes.push({ x: x + dx * size + rng.range(-0.1, 0.1) * size, y: y + dy * size, hl: r, hw: r * 0.8, turn: rng.range(-0.5, 0.5), nx: 0.5 * dx, ny: 0.35 + 0.6 * dy, tone: BLOOM, z: z + 0.002 * dy });
        }
      }
      return { clumps: [], limbs: [], strokes: within(strokes, half, up, wide), crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
    },
  };
}

/** Milk vetch: a low carpet of small round leaves, and over it on short stems its flowers, whorls of violet paler at their feet. */
function vetch(half: number, high: number, n: number, size: number, up: readonly [number, number, number], wide: readonly [number, number, number]): SeasonPicture {
  return {
    plan(rng: Random): TreePlan {
      const strokes: Stroke[] = [];
      const tall = (u: number): number => high * (1 - 0.35 * u * u);
      depths(strokes, half, tall, 0.6, rng);
      for (let i = 0; i < 28; i++) {
        const u = rng.range(-0.88, 0.88);
        const long = size * 1.5;
        const side = i % 2 ? 1 : -1;
        leaf(strokes, clamp(u * half, -half + long + 0.02, half - long - 0.02), tall(u) * rng.range(0.1, 0.62), long, long * 0.42, side > 0 ? rng.range(0.1, 1) : Math.PI - rng.range(0.1, 1), 0.5 + rng.range(-0.08, 0.12), 0.003 * i);
      }
      for (let i = 0; i < n; i++) {
        const u = clamp(((i + 0.5) / n) * 1.8 - 0.9 + rng.range(-0.05, 0.05), -0.88, 0.88);
        const x = u * (half - size);
        const y = tall(u) * (i % 2 ? rng.range(0.74, 0.96) : rng.range(0.45, 0.72)) - size * 0.4;
        const z = 0.5 + (i % 2 ? 0 : 0.1) + 0.001 * i;
        strokes.push({ x, y: y / 2, hl: y / 2, hw: 0.009, turn: Math.PI / 2, nx: 0.1, ny: 0, tone: 0.5, z: z - 0.01, rooted: true });
        for (let k = 0; k < 5; k++) {
          const a = Math.PI * (k / 4);
          strokes.push({ x: x + Math.cos(a) * size * 0.5, y: y + Math.sin(a) * size * 0.34, hl: size * 0.5, hw: size * 0.3, turn: a, nx: 0.6 * Math.cos(a), ny: 0.1 + 0.5 * Math.sin(a), tone: BLOOM, z: z + 0.0001 * k });
        }
      }
      return { clumps: [], limbs: [], strokes: within(strokes, half, up, wide), crown: { x: 0, y: 0.3, rx: half, ry: 0.5 } };
    },
  };
}

/** Spring snow (a spiraea) where the hydrangeas stand, which are bare leaves yet: long sprays arching over from one root, white all along. */
const spiraea: SeasonPicture = {
  plan(rng: Random): TreePlan {
    const half = VERGE_PLANT_WIDE.hydrangea / 2;
    const strokes: Stroke[] = [];
    depths(strokes, half, (u) => 0.75 * (1 - 0.3 * u * u), 0.7, rng);
    const n = 26;
    for (let i = 0; i < n; i++) {
      const near = ((i * 7) % n) / (n - 1);
      const u = (i / (n - 1)) * 2 - 1;
      const lean = 0.75 * u + rng.range(-0.12, 0.12);
      const long = mix(0.86, 0.5, near) * (1 - 0.1 * Math.abs(u));
      const x0 = u * half * 0.2;
      for (let k = 2; k <= 11; k++) {
        const t = k / 11;
        const a = lean + Math.sign(u || 1) * 0.75 * t * t;
        const x = x0 + Math.sin(a) * long * t;
        const y = 0.04 + Math.cos(a * 0.92) * long * t * (1 - 0.1 * t);
        if (Math.abs(x) > half - 0.05 || y < 0.05) continue;
        strokes.push({ x: x + rng.range(-0.01, 0.01), y: Math.min(y, 0.86), hl: 0.045, hw: 0.026 * (1.15 - 0.4 * t), turn: Math.PI / 2 - a + rng.range(-0.3, 0.3), nx: 0.5 * u, ny: 0.15 + 0.5 * t, tone: k % 4 === 1 ? 0.6 : BLOOM, z: near + 0.001 * k });
      }
    }
    return { clumps: [], limbs: [], strokes: within(strokes, half, [0, 0.5, 0.9], [0.86, 0.87, 0.45]), crown: { x: 0, y: 0.4, rx: half, ry: 0.5 } };
  },
};

export const SPRING_PICTURES: SeasonPictures = {
  round: cherry('round', 0.5),
  wide: cherry('wide', 0.575),
  fruit: cherry('fruit', 0.55),
  susuki: rape(VERGE_PLANT_WIDE.susuki / 2, 0.66, 31, 0.04, [0, 0.25, 0.95], [0.8, 1, 0.94]),
  goldenrod: rape(VERGE_PLANT_WIDE.goldenrod / 2, 0.66, 26, 0.0385, [0, 0.64, 0.96], [0.97, 0.95, 0.51]),
  foxtails: rape(VERGE_PLANT_WIDE.foxtails / 2, 0.8, 23, 0.052, [0, 0.72, 0.895], [0.95, 0.89, 0.08]),
  daylilies: rape(VERGE_PLANT_WIDE.daylilies / 2, 0.92, 24, 0.067, [0, 0.28, 0.98], [0.68, 0.98, 0.82]),
  kudzu: vetch(VERGE_PLANT_WIDE.kudzu / 2, 0.5, 27, 0.073, [0, 0.5, 0.9], [0.97, 0.96, 0.5]),
  dayflowers: vetch(VERGE_PLANT_WIDE.dayflowers / 2, 0.8, 19, 0.1, [0, 0.76, 0.88], [0.99, 0.89, 0.12]),
  hydrangea: spiraea,
  himawari: rape(YARD_CROPS.himawari.wide / 2, 0.6, 20, 0.041, [0, 0.6, 0.97], [0.92, 0.93, 0.8]),
  aubergine: vetch(YARD_CROPS.aubergine.wide / 2, 0.48, 28, 0.072, [0, 0.5, 0.865], [1, 1, 0.96]),
  ajisai: petals(YARD_CROPS.ajisai.wide / 2),
  imo: rape(YARD_CROPS.imo.wide / 2, 0.9, 41, 0.083, [0, 0.5, 0.955], [0.95, 0.96, 0.9]),
};
