import { createRandom, type Random } from '../../sim/random';

/*
 * The painted trees' pictures (#136), as lists of dabs: no Three.js, no texels.
 *
 * - A tree is two pictures, for two cards: its wood with the dark masses behind it (`stem`), and
 *   the leaves before them (`fore`), whose card bulges towards the line, so that the crown turns
 *   as the train passes and stays one crown.
 * - A picture is stamped, back to front, from a small library of clumps painted leaf by leaf, each
 *   dark in its depths and light on its head: some 60 stamps a picture in place of 3 000 leaves.
 * - A dab carries which way its leaves' mass turns (nx, ny) and how light it is painted (tone),
 *   never a colour: the palette and the sun of the hour make those, from the same picture.
 */

/** Numbers a dab: x, y (up), half length, half width (all texels), turn (rad), nx, ny (−1…1), tone (0…1; wood under WOOD_TONE); and for a stamped clump its cell in the library (else −1), the share of its own turn, and how its crown turns across it and up it. */
export const DAB_FLOATS = 12;
/** The atlas's mip levels that are painted and read: past the last a picture is a few texels high, and no tree stands that far. */
export const ATLAS_LEVELS = 6;
export const WOOD_TONE = 0.13;

export type TreeStyle = 'round' | 'tall' | 'wide' | 'fruit' | 'sugi' | 'hinoki' | 'bamboo' | 'pine' | 'bush' | 'under' | 'canopy';
/** Which of a tree's masses a picture holds: all of them, those behind and the wood, or the leaves before them. */
export type TreePart = 'all' | 'stem' | 'fore';

export interface TreePicture {
  readonly style: TreeStyle;
  readonly part: TreePart;
  /** The tree of its style it shows. */
  readonly variant: number;
  /** Width over height. */
  readonly aspect: number;
  /** Its place in the atlas (texels). */
  x: number;
  y: number;
  readonly w: number;
  readonly h: number;
}

export const ASPECT: Record<TreeStyle, number> = { round: 1, tall: 0.8, wide: 1.15, fruit: 1.1, sugi: 0.4, hinoki: 0.5, bamboo: 0.56, pine: 0.89, bush: 1, under: 1.65, canopy: 2 };

/**
 * The outline a style's trees are painted within, whichever of them and whichever part: three rows
 * up the picture, as heights and half-widths (shares of the picture's). A card cut to it has the
 * same picture and a sixth to a third less empty area. treePictures.test.ts holds the dabs inside.
 * A shore pine stands large, bare below and leaning: each has its own, its rows' middles off the trunk (`mid`).
 */
export const OUTLINES: Readonly<Record<string, TreeOutline>> = {
  round: { up: [0, 0.32, 0.98], half: [0.03, 1.03, 1] },
  tall: { up: [0, 0.38, 1], half: [0.06, 1.05, 0.86] },
  wide: { up: [0, 0.5, 1], half: [0.04, 1.05, 0.9] },
  fruit: { up: [0, 0.36, 0.98], half: [0.03, 1.03, 1] },
  sugi: { up: [0, 0.32, 1], half: [0.77, 1, 0.23] },
  hinoki: { up: [0, 0.48, 1], half: [0.87, 1.05, 0.35] },
  bamboo: { up: [0, 0.28, 1], half: [0.25, 1, 1.01] },
  pine0: { up: [0, 0.61, 0.984], half: [0.115, 0.97, 0.507], mid: [0.01, -0.025, 0.438] },
  pine1: { up: [0, 0.31, 0.992], half: [0.134, 0.05, 1.025], mid: [0.01, -0.025, -0.035] },
  pine2: { up: [0, 0.66, 0.926], half: [0.117, 0.825, 0.307], mid: [0.007, 0.14, 0.552] },
  pine3: { up: [0, 0.63, 0.991], half: [0.113, 1.05, 0.702], mid: [0.012, 0.0, 0.128] },
  bush: { up: [0, 0.54, 0.88], half: [1.02, 0.98, 0.35] },
  under: { up: [0, 0.68, 0.86], half: [0.98, 0.98, 0.81] },
};

interface TreeOutline { readonly up: readonly [number, number, number]; readonly half: readonly [number, number, number]; readonly mid?: readonly [number, number, number] }
/** The outline in OUTLINES a picture is painted within. */
export const outlineOf = (p: { readonly style: TreeStyle; readonly variant: number }): string => (p.style === 'pine' ? `pine${p.variant}` : p.style);

interface Clump { x: number; y: number; z: number; rx: number; ry: number; deep: number; leaf: number; hang: number; tone: number; /** Left out of the whole tree's picture, which is seen from afar. */ fine?: boolean; /** The crown it turns the light with, if not the whole picture's, and the shares of its own turn and that crown's. */ of?: Crown; turn?: readonly [own: number, all: number] }
interface Crown { x: number; y: number; rx: number; ry: number }
interface Limb { x0: number; y0: number; w0: number; x1: number; y1: number; w1: number; bow: number; z: number }
/** A tree in tree heights: x across from the trunk, y up from the foot, z towards the eye in crown radii. */
interface TreePlan { readonly clumps: Clump[]; readonly limbs: Limb[]; readonly crown: { x: number; y: number; rx: number; ry: number } }

const clamp = (x: number, a = 0, b = 1): number => Math.min(Math.max(x, a), b);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

const BROAD: Record<string, readonly (readonly [number, number, number])[]> = {
  round: [[0, 0.8, 0.2], [-0.24, 0.66, 0.19], [0.25, 0.62, 0.2], [-0.36, 0.46, 0.14], [0.37, 0.42, 0.13], [0.03, 0.55, 0.22], [-0.14, 0.4, 0.17], [0.17, 0.36, 0.15]],
  tall: [[0.02, 0.86, 0.13], [-0.12, 0.73, 0.15], [0.13, 0.67, 0.16], [-0.2, 0.55, 0.15], [0.23, 0.48, 0.14], [0, 0.54, 0.18], [-0.13, 0.37, 0.15], [0.1, 0.33, 0.14], [-0.27, 0.4, 0.09]],
  wide: [[0.06, 0.84, 0.2], [-0.27, 0.74, 0.18], [0.34, 0.7, 0.17], [-0.45, 0.58, 0.12], [0.47, 0.54, 0.11], [0.02, 0.63, 0.22], [-0.23, 0.52, 0.15], [0.24, 0.49, 0.15]],
  fruit: [[0, 0.78, 0.22], [-0.27, 0.64, 0.2], [0.28, 0.62, 0.2], [-0.38, 0.45, 0.14], [0.4, 0.42, 0.14], [0, 0.5, 0.24]],
};

function broadleaf(style: TreeStyle, rng: Random): TreePlan {
  const half = ASPECT[style] / 2;
  const flip = rng.next() < 0.5 ? -1 : 1;
  const crown = { x: 0, y: 0.6, rx: half * 0.95, ry: 0.4 };
  const clumps: Clump[] = [];
  const flat = style === 'wide' ? 0.62 : style === 'tall' ? 0.74 : 0.7;
  const put = (x: number, y: number, r: number, z: number, deep: number, fine = false): void => {
    const ry = r * flat * rng.range(0.92, 1.1);
    clumps.push({ x: clamp(x, -half + r * 1.2, half - r * 1.2), y: Math.min(y, 0.985 - ry * 1.2), z, rx: r, ry, deep, leaf: 0.0135, hang: 0, tone: rng.range(-0.03, 0.03), fine });
  };
  BROAD[style]!.forEach(([x, y, r], i) => {
    const px = flip * x + rng.range(-0.025, 0.025);
    const py = y + rng.range(-0.025, 0.025);
    const u = px / crown.rx;
    const v = (py - crown.y) / crown.ry;
    // On the crown's near side: the middle nearest, its lower masses before its upper ones.
    const z = 0.75 * Math.sqrt(Math.max(1 - u * u - v * v, 0)) - 0.35 * v;
    put(px, py, r * rng.range(0.9, 1.06), z, clamp(0.45 - 0.5 * z));
    for (let k = 0; k < 3; k++) {
      const a = rng.next() * Math.PI * 2;
      put(px + Math.cos(a) * r * 0.8, py + Math.sin(a) * r * 0.5, r * rng.range(0.34, 0.55), z + rng.range(0.02, 0.24), clamp(0.4 - 0.5 * z), k === 2);
    }
    // Behind: a dark mass in the gap between this one and the crown's middle, its edge past the outline here and there.
    put(px * 0.86 + rng.range(-0.05, 0.05), mix(py, crown.y, 0.18) + rng.range(-0.03, 0.05), r * rng.range(0.7, 0.92), -0.55 + rng.range(-0.15, 0.1), 0.95, i % 2 === 1);
  });
  // Its skirts: low clumps before and behind the fork, so the boughs show only here and there.
  for (const [u, dy, z] of [[-0.42, 0.03, 0.75], [0.12, 0, 0.9], [0.5, 0.04, 0.6], [-0.1, 0.05, -0.5], [0.34, 0.06, -0.5], [-0.62, 0.08, -0.45]] as const) {
    put(flip * u * half * 0.8 + rng.range(-0.03, 0.03), crown.y - 0.27 + dy + rng.range(-0.015, 0.015), rng.range(0.09, 0.125), z, z < 0 ? 0.95 : 0.35);
  }
  const limbs: Limb[] = [];
  const w = rng.range(0.021, 0.027);
  const lean = rng.range(-0.035, 0.035);
  const wood = -0.31;
  // The trunk runs on up into the crown, thinning; its boughs leave it at different heights and sweep up.
  const top = 0.72;
  limbs.push({ x0: 0, y0: 0.012, w0: w * 1.3, x1: lean * 0.5, y1: 0.3, w1: w * 0.9, bow: lean * 0.35, z: wood });
  limbs.push({ x0: lean * 0.5, y0: 0.29, w0: w * 0.9, x1: lean * 1.6, y1: top, w1: w * 0.25, bow: -lean * 0.6, z: wood });
  let side = flip;
  for (const [from, to, out] of [[0.24, 0.5, 0.62], [0.31, 0.6, 0.66], [0.37, 0.66, 0.42], [0.44, 0.74, 0.4]] as const) {
    const t = (from - 0.3) / (top - 0.3);
    const x0 = from < 0.3 ? lean * 0.45 : lean * (0.5 + 1.1 * t);
    limbs.push({ x0, y0: from, w0: w * 0.55, x1: side * out * half * rng.range(0.85, 1.1), y1: to + rng.range(-0.03, 0.03), w1: w * 0.14, bow: side * rng.range(0.02, 0.045), z: wood });
    side = -side;
  }
  return { clumps, limbs, crown };
}

/** A sugi or a hinoki: drooping boughs in tiers that overlap, close to the ground, each tier turning the light round the trunk as one, drawing in evenly to a slim tip (a sugi) or a rounder one. */
function conifer(full: boolean, rng: Random): TreePlan {
  const half = ASPECT[full ? 'hinoki' : 'sugi'] / 2;
  const tiers = full ? 13 : 16;
  const clumps: Clump[] = [];
  let sway = rng.next() < 0.5 ? 1 : -1;
  const widthAt = (f: number): number => half * 0.86 * (full ? (1 - f ** 1.9) ** 0.8 : (1 - f) ** 0.72) * mix(0.52, 1, Math.min(f * 5, 1));
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1);
    const y = mix(0.1, 0.945, f ** 0.94);
    const wide = Math.max(widthAt(f) * rng.range(0.82, 1.1), 0.02);
    // Its lowest boughs hang in the shade of all those above.
    const shade = 0.75 * clamp(1 - f / 0.26);
    sway = -sway;
    const put = (x: number, rx: number, z: number, deep: number): void => {
      const r = Math.max(rx, 0.02);
      clumps.push({ x: clamp(x, -half + r * 1.3, half - r * 1.3), y: y - Math.abs(x) * 0.22 + rng.range(-0.008, 0.008), z, rx: r, ry: mix(0.062, 0.05, f), deep: Math.min(deep + shade, 1.1), leaf: 0.0085, hang: 0.9, tone: rng.range(-0.05, 0.05) + (sway > 0 ? 0.03 : -0.03), of: { x: 0, y: 0.5, rx: wide * 1.1, ry: 0.6 }, turn: [0.34, 0.74] });
    };
    const lean = sway * rng.range(0.1, 0.3) * wide;
    if (f < 0.85) for (const u of [-0.5, 0.5]) put(u * wide * 1.15 + lean, wide * 0.5, -0.6, 0.95);
    const z = 0.5 * (1 - f);
    if (wide > 0.09) for (const u of [-0.58, 0.58]) put(u * wide + lean, wide * rng.range(0.4, 0.52), z, 0.42);
    put(lean * 0.6, wide > 0.09 ? wide * rng.range(0.5, 0.62) : wide * 0.95, z + 0.35 * (1 - f), wide > 0.09 ? 0.12 : 0.25);
  }
  // Its foot is uneven: single boughs hang lower than the last tier, some almost to the ground, dark.
  for (const u of [-0.8, -0.42, -0.12, 0.2, 0.5, 0.78]) {
    const r = half * rng.range(0.13, 0.27);
    clumps.push({ x: clamp(u * half * 0.75, -half + r * 1.3, half - r * 1.3), y: rng.range(0.035, 0.105), z: rng.range(-0.2, 0.3), rx: r, ry: rng.range(0.024, 0.05), deep: 1.05, leaf: 0.0085, hang: 0.9, tone: 0, of: { x: 0, y: 0.5, rx: half, ry: 0.6 }, turn: [0.34, 0.74] });
  }
  // The leader at the very tip.
  clumps.push({ x: 0, y: 0.957, z: 0, rx: 0.02, ry: 0.032, deep: 0.1, leaf: 0.0075, hang: 0.9, tone: 0 });
  return { clumps, limbs: [{ x0: 0, y0: 0.012, w0: 0.016, x1: 0, y1: 0.8, w1: 0.005, bow: 0, z: -0.31 }], crown: { x: 0, y: 0.5, rx: half * 0.9, ry: 0.6 } };
}

function bamboo(rng: Random): TreePlan {
  const half = ASPECT.bamboo / 2;
  const clumps: Clump[] = [];
  const limbs: Limb[] = [];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * 2 - 1 + rng.range(-0.07, 0.07);
    const x = u * half * 0.7;
    const y = rng.range(0.78, 0.95) - 0.16 * u * u;
    const back = i % 2 === 1;
    limbs.push({ x0: x * 0.35, y0: 0.008, w0: 0.006, x1: x, y1: y - 0.05, w1: 0.003, bow: -x * 0.12, z: back ? -0.5 : 0.1 });
    for (const pass of [0, 1, 2]) {
      if (pass < 2 && rng.next() < 0.25) continue;
      const rx = half * rng.range(0.24, 0.36);
      clumps.push({
        x: clamp(x * (0.8 + 0.1 * pass), -half + rx * 1.2, half - rx * 1.2), y: Math.min(y - (2 - pass) * 0.2 + rng.range(-0.03, 0.03), 0.9),
        z: (back ? -0.5 : 0.35) + 0.12 * pass, rx, ry: 0.075, deep: (back ? 0.85 : 0.55) - 0.2 * pass, leaf: 0.0095, hang: 0.7, tone: rng.range(-0.05, 0.05),
      });
    }
  }
  return { clumps, limbs, crown: { x: 0, y: 0.6, rx: half * 0.9, ry: 0.42 } };
}

/**
 * The shore pines, leaning towards +x, each unlike the others: the points its trunk bends at (across and up
 * from its foot), a second leader from its first bend, and its crown's pads (across, up, half as wide).
 */
const SHORE_PINES: readonly { readonly trunk: readonly [knee: P2, fork: P2, top: P2]; readonly second?: P2; readonly pads: readonly (readonly [number, number, number])[] }[] = [
  // Bent well over, its crown broad.
  { trunk: [[0.05, 0.3], [0.09, 0.56], [0.15, 0.84]], pads: [[0.16, 0.9, 0.17], [-0.03, 0.83, 0.13], [0.31, 0.8, 0.11], [0.1, 0.73, 0.16], [-0.17, 0.68, 0.12], [0.31, 0.64, 0.11], [-0.3, 0.55, 0.09]] },
  // Nearly upright and bare to high up, a few pads close about its top.
  { trunk: [[-0.012, 0.34], [0.014, 0.64], [0.03, 0.87]], pads: [[0.04, 0.92, 0.13], [-0.1, 0.84, 0.11], [0.17, 0.82, 0.12], [0.02, 0.76, 0.13], [-0.2, 0.71, 0.09]] },
  // Lying far over, its crown all to leeward, one low bough reaching back.
  { trunk: [[0.12, 0.26], [0.2, 0.5], [0.25, 0.74]], pads: [[0.24, 0.83, 0.15], [0.08, 0.78, 0.11], [0.35, 0.69, 0.08], [0.18, 0.65, 0.13], [-0.13, 0.51, 0.12]] },
  // Forked low into two leaders, each with a crown of its own.
  { trunk: [[0.03, 0.24], [0.13, 0.52], [0.21, 0.86]], second: [-0.15, 0.72], pads: [[0.22, 0.91, 0.13], [0.09, 0.82, 0.1], [0.34, 0.79, 0.09], [0.21, 0.72, 0.13], [-0.15, 0.78, 0.14], [-0.29, 0.69, 0.11], [-0.09, 0.67, 0.1], [0.32, 0.57, 0.1]] },
];
type P2 = readonly [number, number];
export const PINES = SHORE_PINES.length;

/** A pine by the sea: a bare trunk the wind has bent, forking high up into boughs that each carry a flat pad of needles, with the sky between them. */
function pine(variant: number, rng: Random): TreePlan {
  const half = ASPECT.pine / 2;
  const clumps: Clump[] = [];
  const limbs: Limb[] = [];
  const wood = -0.31;
  const w = 0.02;
  const { trunk: [knee, fork, top], second, pads } = SHORE_PINES[variant % PINES]!;
  limbs.push({ x0: 0, y0: 0.012, w0: w * 1.35, x1: knee[0], y1: knee[1], w1: w, bow: -0.3 * knee[0], z: wood });
  limbs.push({ x0: knee[0], y0: knee[1] - 0.01, w0: w, x1: fork[0], y1: fork[1], w1: w * 0.72, bow: 0.02, z: wood });
  limbs.push({ x0: fork[0], y0: fork[1] - 0.01, w0: w * 0.7, x1: top[0], y1: top[1], w1: w * 0.25, bow: -0.012, z: wood });
  if (second) limbs.push({ x0: knee[0], y0: knee[1] - 0.01, w0: w * 0.85, x1: second[0], y1: second[1], w1: w * 0.3, bow: 0.03, z: wood });
  // Its roots, spread on the ground.
  for (const [u, up] of [[-0.05, 0.07], [0.055, 0.08], [0.02, 0.05]] as const) limbs.push({ x0: u, y0: 0.011, w0: 0.007, x1: 0, y1: up, w1: w * 0.95, bow: 0, z: wood });
  // Where a leader is at a height, from its first bend up.
  const leader = (y: number, x: number): number => {
    const [ax, ay] = y < fork[1] || (second && x < 0) ? knee : fork;
    const [bx, by] = second && x < 0 ? second : y < fork[1] ? fork : top;
    return mix(ax, bx, clamp((y - ay) / (by - ay), 0, 1));
  };
  pads.forEach(([px, py, r], i) => {
    const x = px + rng.range(-0.015, 0.015);
    const y = py + rng.range(-0.012, 0.012);
    const of = { x, y: y - 0.02, rx: r * 1.35, ry: r * 0.75 };
    const z = 0.1 + 0.04 * ((i * 3) % 5);
    const put = (dx: number, dy: number, k: number, deep: number, at: number): void => {
      const rx = r * k;
      clumps.push({ x: clamp(x + dx * r, -half + rx * 1.35, half - rx * 1.35), y: Math.min(y + dy * r, 0.985 - rx * 0.62), z: at, rx, ry: rx * 0.46, deep, leaf: 0.0095, hang: 0, tone: rng.range(-0.03, 0.03), of, turn: [0.5, 0.75] });
    };
    // Its underside dark behind the bough, its body, and small tufts breaking its upper edge.
    put(0.05, -0.2, 0.92, 0.9, -0.5);
    put(0, 0, 0.95, 0.2, z);
    put(rng.range(-0.75, -0.55), 0.06, 0.5, 0.15, z + 0.01);
    put(rng.range(0.5, 0.72), 0.02, 0.52, 0.2, z + 0.02);
    put(rng.range(-0.2, 0.2), 0.24, 0.55, 0, z + 0.03);
    // The bough to it, from lower on the trunk.
    const from = clamp(y - 0.2, knee[1] + 0.06, top[1] - 0.12);
    const x0 = leader(from, x);
    if (i > 0) limbs.push({ x0: x0 + (x < x0 ? -0.018 : 0.018), y0: from + 0.012, w0: w * 0.42, x1: x, y1: y - 0.015, w1: w * 0.12, bow: (x < x0 ? -1 : 1) * 0.02, z: wood });
  });
  return { clumps, limbs, crown: { x: 0.08, y: 0.72, rx: half * 0.95, ry: 0.34 } };
}

/** Undergrowth: a low mound of a few rounded masses, broadest near the ground. */
function bush(rng: Random): TreePlan {
  const half = ASPECT.bush / 2;
  const clumps: Clump[] = [];
  for (const [u, v, k, deep, z] of [[-0.4, 0.42, 1, 0.95, -0.4], [0.42, 0.46, 1, 0.95, -0.4], [0.05, 0.66, 1, 0.6, -0.3], [-0.52, 0.28, 0.85, 0.4, 0.1], [0.55, 0.3, 0.85, 0.4, 0.1], [-0.16, 0.5, 1, 0.15, 0.4], [0.24, 0.36, 1.05, 0.05, 0.5], [-0.28, 0.2, 0.8, 0.2, 0.6], [0.5, 0.17, 0.62, 0.1, 0.65], [-0.66, 0.15, 0.55, 0.2, 0.6]] as const) {
    const rx = half * 0.46 * k * rng.range(0.92, 1.08);
    clumps.push({ x: clamp((u + rng.range(-0.05, 0.05)) * half, -half + rx * 1.2, half - rx * 1.2), y: v + rng.range(-0.02, 0.02), z, rx, ry: rx * 0.74, deep, leaf: 0.034, hang: 0, tone: rng.range(-0.03, 0.03) });
  }
  return { clumps, limbs: [], crown: { x: 0, y: 0.35, rx: half * 0.95, ry: 0.62 } };
}

/** The woods' undergrowth: a few low masses of different sizes run together, highest off its middle, thin at its ends, dark where it meets the ground. */
function undergrowth(variant: number, rng: Random): TreePlan {
  const half = ASPECT.under / 2;
  const peak = [-0.34, 0.22, 0.46][variant % 3]!;
  const clumps: Clump[] = [];
  const put = (u: number, v: number, r: number, deep: number, z: number): void => {
    clumps.push({ x: clamp(u * half, -half + r * 1.25, half - r * 1.25), y: v, z, rx: r, ry: r * rng.range(0.62, 0.8), deep, leaf: 0.038, hang: 0, tone: rng.range(-0.05, 0.04) });
  };
  for (let i = 0; i < 9; i++) {
    const u = -0.86 + (i / 8) * 1.72 + rng.range(-0.06, 0.06);
    const tall = Math.max(1 - Math.abs(u - peak) * (0.75 + 0.2 * (variant % 2)), 0.16) * rng.range(0.8, 1.05);
    const r = 0.13 + 0.15 * tall;
    put(u, tall * 0.7, r, 0.55, -0.4 + 0.01 * i);
    if (tall > 0.45) put(u + rng.range(-0.1, 0.1), tall * rng.range(0.36, 0.5), r * 0.9, 0.12, 0.2 + 0.01 * i);
    // Its foot, in its own shade.
    put(u + rng.range(-0.05, 0.05), 0.11, 0.12, 0.95, 0.4 + 0.01 * i);
  }
  return { clumps, limbs: [], crown: { x: peak * half * 0.4, y: 0.3, rx: half, ry: 0.62 } };
}

/** A stretch of a wood's crowns seen from afar, for the ridges: a few crowns shoulder to shoulder, their feet hidden by the next row's. */
function canopy(rng: Random): TreePlan {
  const half = ASPECT.canopy / 2;
  const clumps: Clump[] = [];
  const crowns: { x: number; top: number; r: number; pointed: boolean }[] = [];
  for (const [n, top, off] of [[3, 0.84, 0], [3, 0.56, 0.5], [3, 0.34, -0.2]] as const) {
    for (let i = 0; i < n; i++) {
      const pointed = rng.next() < 0.16;
      crowns.push({ x: (((i + 0.5 + off * 0.5 + rng.range(-0.3, 0.3)) / n) * 2 - 1) * half * 0.84, top: top + rng.range(-0.1, 0.1), r: pointed ? rng.range(0.13, 0.17) : rng.range(0.24, 0.38), pointed });
    }
  }
  crowns.sort((p, q) => q.top - p.top);
  crowns.forEach((c, i) => {
    const high = c.pointed ? 1.8 : 0.86;
    const mid = Math.min(c.top, 0.97 - 0.2 * c.r * high) - c.r * high;
    const own = rng.range(-0.1, 0.05);
    const of = { x: c.x, y: mid, rx: c.r * 1.1, ry: c.r * high };
    const z = i * 0.05;
    const put = (u: number, v: number, k: number, deep: number): void => {
      const rx = c.r * k;
      clumps.push({ x: clamp(c.x + u * c.r, -half + rx * 1.2, half - rx * 1.2), y: mid + v * c.r * high, z: z + clumps.length * 0.0001, rx, ry: rx * (c.pointed ? high : 0.86), deep, leaf: 0.03, hang: 0, tone: own, of, turn: [0.26, 0.6] });
    };
    put(0, 0, 1, 0);
    // The lowest crowns are hidden by the next row's: no more than their mass.
    if (!c.pointed && i < 6) for (const [u, v, k] of [[-0.55, 0.12, 0.5], [0.52, -0.05, 0.52], [0.05, 0.5, 0.45]] as const) put(u + rng.range(-0.1, 0.1), v, k * rng.range(0.8, 1.15), 0);
  });
  return { clumps, limbs: [], crown: { x: 0, y: 0.45, rx: half * 0.95, ry: 0.6 } };
}

/** Sprig edges, a dark body, then leaves from the clump's foot to its head. */
function dabClump(c: Clump, rng: Random, dab: (x: number, y: number, hl: number, hw: number, turn: number, nx: number, ny: number, tone: number) => void): void {
  const { leaf, hang } = c;
  const n = Math.round(((c.rx * c.ry) / (leaf * leaf)) * 2.1);
  for (let i = 0; i < n * 0.35; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next()) * 0.86;
    dab(c.x + Math.cos(a) * r * c.rx, c.y + Math.sin(a) * r * c.ry, leaf * 2.1, leaf * 1.1, rng.next() * 3.14, 0.4 * Math.cos(a) * r, -0.2 + 0.4 * Math.sin(a) * r, 0.26 + 0.06 * rng.next());
  }
  const heads: { x: number; y: number; nx: number; ny: number; h: number; e: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next());
    const out = 1 + 0.16 * Math.sin(a * 5 + c.x * 40) + (rng.next() < 0.07 ? 0.14 * rng.next() : 0);
    const nx = Math.cos(a) * r;
    const ny = Math.sin(a) * r;
    heads.push({ x: c.x + nx * c.rx * out, y: c.y + ny * c.ry * out, nx, ny, h: ny - 0.35 * r * r, e: r });
  }
  heads.sort((p, q) => p.h - q.h);
  for (const d of heads) {
    const nx = clamp(0.95 * d.nx + rng.range(-0.1, 0.1), -0.99, 0.99);
    const ny = clamp(0.95 * d.ny + rng.range(-0.1, 0.1), -0.99, 0.99);
    const tone = 0.53 + 0.22 * d.ny + rng.range(-0.08, 0.08);
    const size = leaf * rng.range(0.75, 1.25) * (d.e > 0.85 ? 0.8 : 1.1);
    const turn = hang > 0 ? -Math.PI / 2 + d.nx * 0.7 + rng.range(-0.25, 0.25) : Math.atan2(d.ny * 0.6 - 0.25, d.nx) + rng.range(-0.75, 0.75);
    dab(d.x, d.y, size * (1.35 + hang), size * (0.62 - 0.18 * hang), turn, nx, ny, clamp(tone, 0.2, 1));
  }
  for (let i = 0; i < 5; i++) {
    const a = rng.next() * Math.PI * 1.3 - 0.4;
    const r = 1.12 + rng.next() * 0.2;
    dab(c.x + Math.cos(a) * c.rx * r, c.y + Math.sin(a) * c.ry * r, leaf * 0.9, leaf * 0.42, rng.next() * 3.14, 0.8 * Math.cos(a), 0.8 * Math.sin(a), 0.6);
  }
}

/** A clump painted once, for the pictures to stamp: its shape, its leaves' share of its half-width, and its cell in the library. */
interface Stamp { readonly leaf: number; readonly hang: number; readonly aspect: number }
const STAMPS: readonly Stamp[] = [
  ...[0, 1, 2, 3].map(() => ({ leaf: 0.085, hang: 0, aspect: 0.72 })),
  ...[0, 1, 2, 3].map(() => ({ leaf: 0.17, hang: 0, aspect: 0.72 })),
  ...[0, 1, 2, 3].map(() => ({ leaf: 0.11, hang: 0.8, aspect: 0.62 })),
];
export const LIBRARY = { columns: 4, rows: 3, w: 256, h: 192 } as const;
/** How much of its cell a clump's half-width takes: the rest is its sprigs' and loose leaves'. */
const STAMP_REACH = 0.72;

/** The library's dabs, in its own texels. The normals are the clump's alone. */
export function dabLibrary(out: number[]): void {
  STAMPS.forEach((s, i) => {
    const cx = ((i % LIBRARY.columns) + 0.5) * LIBRARY.w;
    const cy = (Math.floor(i / LIBRARY.columns) + 0.5) * LIBRARY.h;
    const k = (LIBRARY.w / 2) * STAMP_REACH;
    const clump: Clump = { x: 0, y: 0, z: 0, rx: 1, ry: s.aspect, deep: 0, leaf: s.leaf, hang: s.hang, tone: 0 };
    dabClump(clump, createRandom(400 + i), (x, y, hl, hw, turn, nx, ny, tone) => {
      const reach = Math.max(hl, hw) * k + 1;
      if (Math.abs(x) * k + reach > LIBRARY.w / 2 || Math.abs(y) * k + reach > LIBRARY.h / 2) return;
      out.push(cx + x * k, cy + y * k, hl * k, hw * k, turn, nx, ny, tone, -1, 0, 0, 0);
    });
  });
}

/** What stands farther back than this (crown radii) is behind, with the wood. */
const BEHIND = -0.3;

/** Append a picture's dabs and stamps, in the atlas's texels, back to front. */
export function dabPicture(p: TreePicture, out: number[]): void {
  const rng = createRandom(9000 + p.variant * 131 + p.style.length * 17 + p.style.charCodeAt(0));
  const { style } = p;
  const plan = style === 'sugi' || style === 'hinoki' ? conifer(style === 'hinoki', rng) : style === 'bamboo' ? bamboo(rng) : style === 'pine' ? pine(p.variant, rng) : style === 'bush' ? bush(rng) : style === 'under' ? undergrowth(p.variant, rng) : style === 'canopy' ? canopy(rng) : broadleaf(style, rng);
  const cx = p.x + p.w / 2;
  const s = p.h;
  const dab = (x: number, y: number, hl: number, hw: number, turn: number, nx: number, ny: number, tone: number): void => {
    // Nothing spills over into the next picture.
    const reach = Math.max(hl, hw) * s + 1;
    if (Math.abs(x) * s + reach > p.w / 2 || y * s < reach || y * s + reach > p.h) return;
    out.push(cx + x * s, p.y + y * s, hl * s, hw * s, turn, nx, ny, tone, -1, 0, 0, 0);
  };
  const stamp = (c: Clump, rng: Random): void => {
    const crown = c.of ?? plan.crown;
    const family = c.hang > 0 ? 8 : c.leaf / c.rx > 0.125 ? 4 : 0;
    const cell = family + rng.int(0, 4);
    const hw = (c.rx / STAMP_REACH) * (rng.next() < 0.5 ? -1 : 1);
    const hh = (c.ry / STAMPS[cell]!.aspect / STAMP_REACH) * (LIBRARY.h / LIBRARY.w);
    const [own, all] = c.turn ?? [0.65, 0.42];
    // Inside its picture, loose leaves and all: nothing spills over into the next.
    const x = clamp(c.x, Math.abs(hw) - p.w / s / 2, p.w / s / 2 - Math.abs(hw));
    const y = clamp(c.y, hh * 0.9, 1 - hh * 0.86);
    out.push(cx + x * s, p.y + y * s, hw * s, hh * s, c.hang > 0 ? 0 : rng.range(-0.25, 0.25),
      all * clamp((c.x - crown.x) / crown.rx, -1, 1), all * clamp((c.y - crown.y) / crown.ry, -1, 1), c.tone + 0.1 * clamp((c.y - crown.y) / crown.ry, -1, 1) - c.deep * 0.22,
      cell, own, (all * Math.abs(hw)) / crown.rx, (all * hh) / crown.ry);
  };
  const holds = (z: number, wood: boolean): boolean => p.part === 'all' || (wood || z < BEHIND) === (p.part === 'stem');
  const limb = (l: Limb): void => {
    const n = 14;
    const len = Math.hypot(l.x1 - l.x0, l.y1 - l.y0) / n;
    const turn = Math.atan2(l.y1 - l.y0, l.x1 - l.x0);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = mix(l.x0, l.x1, t) + l.bow * Math.sin(t * Math.PI);
      const y = mix(l.y0, l.y1, t);
      const w = mix(l.w0, l.w1, t);
      dab(x, y, Math.max(len * 1.4, w), w, turn, 0, 0, 0.04 + 0.02 * (i % 3));
      dab(x + w * 0.45, y, len * 1.6, w * 0.35, turn, 0.9, 0, 0.09);
    }
  };
  // The clumps behind, the wood, the rest: each clump from its own stream, so a tree's parts are the same tree's.
  const items = [
    ...plan.clumps.map((c, i) => ({ z: c.fine && p.part === 'all' ? NaN : c.z, wood: false, draw: () => stamp(c, createRandom(p.variant * 7919 + i * 31 + 5)) })),
    ...plan.limbs.map((l) => ({ z: l.z, wood: true, draw: () => limb(l) })),
  ].filter((it) => !Number.isNaN(it.z)).sort((a, b) => a.z - b.z);
  for (const it of items) if (holds(it.z, it.wood)) it.draw();
}

/** A size in whole cells of the coarsest level's grid, so that no two pictures share a texel at any level. */
export const onGrid = (size: number): number => Math.ceil(size / 2 ** (ATLAS_LEVELS - 1)) * 2 ** (ATLAS_LEVELS - 1);

/** Lay pictures out on shelves in an atlas `width` texels wide; returns the height it takes. */
export function layOut(pictures: readonly TreePicture[], width: number): number {
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const p of [...pictures].sort((a, b) => b.h - a.h)) {
    if (x + p.w > width) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    p.x = x;
    p.y = y;
    x += onGrid(p.w);
    shelf = Math.max(shelf, onGrid(p.h));
  }
  return y + shelf;
}

export function picture(style: TreeStyle, part: TreePart, variant: number, h: number): TreePicture {
  // Widths in whole blocks of 16, so the first mip levels never mix two pictures.
  return { style, part, variant, aspect: ASPECT[style], x: 0, y: 0, w: Math.ceil((h * ASPECT[style]) / 16) * 16, h };
}
