import { WOOD_CARDS } from '../../config';
import type { Random } from '../../sim/random';
import type { WoodCard } from '../../world/forests';
import { palm } from './palmPicture';
import { clamp, type Clump, type Crown, type Limb, mix, type Stroke, type TreePlan } from './treePlan';

/*
 * The pictures a wood is closed with (#197): the tall trees of its edge, bare a long way up, the wall
 * of trunks and leaves behind them that the eye goes into and not through, and the ferns at their feet. And the leaves of a great tree by a platform (#300), clump by clump.
 *
 * A wall is one card for some fifteen metres of wood, and is seen into. A plantation's (#289) far edge stands
 * open to the light, in broad patches, and the trunks before it are the fainter and the closer the farther in
 * they stand. Nearer than it, on cards of their own (`boles`), so that they pass before it, stand the
 * trees between it and the edge. In a grove (#297) the light is everywhere, for it comes down through the leaves
 * too: its culms are green on it, the farthest little darker than it is, for they go by fast, and a hard
 * edge every metre would flicker.
 */

export const STAND_ASPECT = Object.fromEntries(Object.entries(WOOD_CARDS).map(([card, { wide }]) => [card, wide])) as Record<WoodCard, number>;

export const STAND_OUTLINES: Readonly<Record<WoodCard, { readonly up: readonly [number, number, number]; readonly half: readonly [number, number, number] }>> = {
  stand: { up: [0, 0.55, 1], half: [0.13, 0.97, 0.74] },
  cane: { up: [0, 0.5, 0.96], half: [0.56, 0.97, 0.93] },
  boles: { up: [0, 0.45, 1], half: [0.86, 0.95, 0.78] },
  sugiWall: { up: [0, 0.65, 1], half: [1, 1, 0.38] },
  caneWall: { up: [0, 0.72, 1], half: [1, 1, 0.33] },
  ferns: { up: [0, 0.2, 0.91], half: [0.82, 0.97, 0.48] },
  willow: { up: [0, 0.62, 1], half: [0.93, 0.97, 0.28] },
  bough: { up: [0, 0.5, 1], half: [0.62, 1, 0.56] },
  boughShade: { up: [0, 0.5, 1], half: [0.62, 1, 0.56] },
  palm: { up: [0, 0.62, 1], half: [0.46, 1, 0.67] },
};

/** Bark's long fibres along an upright trunk: darker and lighter runs, by how the light takes them. */
function fibres(out: Stroke[], x: number, w: number, y0: number, y1: number, n: number, dim: number, z: number, rng: Random): void {
  for (let i = 0; i < n; i++) {
    const u = rng.range(-0.8, 0.8);
    const long = rng.range(0.02, 0.05);
    out.push({ x: x + u * w, y: mix(y0 + long, y1 - long, rng.next()), hl: long, hw: w * rng.range(0.1, 0.22), turn: Math.PI / 2, nx: clamp(0.5 * u + rng.range(-0.35, 0.35), -0.9, 0.9), ny: -dim, tone: rng.range(0.02, 0.1), z });
  }
}

/** One of a plantation's sugi: a straight trunk in the shade, the light only in streaks along its bark (all of it lit, it would flash by against the dark), bare for half its height but for a few dead stubs, under a narrow crown of hanging boughs. */
function stand(rng: Random): TreePlan {
  const half = STAND_ASPECT.stand / 2;
  const w = rng.range(0.0105, 0.0125);
  const base = rng.range(0.57, 0.68);
  const limbs: Limb[] = [
    { x0: 0, y0: 0.004, w0: w * 1.5, x1: 0, y1: 0.07, w1: w, bow: 0, z: 0, dim: 0.3 },
    { x0: 0, y0: 0.05, w0: w, x1: 0, y1: 0.88, w1: w * 0.35, bow: 0, z: 0, dim: 0.3 },
  ];
  const strokes: Stroke[] = [];
  fibres(strokes, 0, w, 0.02, base + 0.06, 40, 0.04, 0.001, rng);
  for (let i = 0; i < 7; i++) {
    const y = rng.range(base - 0.16, base + 0.06);
    const side = i % 2 ? 1 : -1;
    const long = rng.range(0.012, 0.03);
    strokes.push({ x: side * (w + long * 0.8), y: y - 0.004, hl: long, hw: 0.0022, turn: side * -0.25, nx: 0, ny: -0.2, tone: 0.04, z: -0.01 });
  }
  const clumps: Clump[] = [];
  const tiers = 11;
  let sway = rng.next() < 0.5 ? 1 : -1;
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1);
    const y = mix(base, 0.945, f);
    const wide = half * 0.84 * (1 - f) ** 0.62 * mix(0.62, 1, Math.min(f * 4, 1)) * rng.range(0.85, 1.08) + 0.012;
    sway = -sway;
    const of: Crown = { x: 0, y: 0.72, rx: wide * 1.1, ry: 0.4 };
    const put = (x: number, rx: number, z: number, deep: number): void => {
      const r = Math.max(rx, 0.018);
      clumps.push({ x: clamp(x, -half + r * 1.3, half - r * 1.3), y: y - Math.abs(x) * 0.3 + rng.range(-0.008, 0.008), z, rx: r, ry: mix(0.045, 0.036, f), deep, leaf: 0.0075, hang: 0.9, tone: rng.range(-0.05, 0.05), of, turn: [0.34, 0.74] });
    };
    const lean = sway * rng.range(0.1, 0.35) * wide;
    // Its lowest boughs are dark: they hang under all the rest.
    const shade = 0.6 * clamp(1 - f / 0.2);
    if (f < 0.9) for (const u of [-0.55, 0.55]) put(u * wide + lean, wide * 0.5, -0.6, 0.95 + 0.2 * shade);
    // Gaps in the first tiers show the trunk going on up.
    if (f > 0.16 || rng.next() < 0.5) put(lean * 1.6, wide * rng.range(0.45, 0.62), 0.2, 0.25 + shade);
    if (f > 0.2) for (const u of [-0.55, 0.55]) put(u * wide - lean * 0.5, wide * rng.range(0.38, 0.5), 0.1 + 0.02 * i, 0.3 + shade);
  }
  clumps.push({ x: 0, y: 0.957, z: 0.3, rx: 0.016, ry: 0.028, deep: 0.1, leaf: 0.0075, hang: 0.9, tone: 0 });
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.72, rx: half, ry: 0.4 } };
}

/**
 * A wood's inside is painted in one step from its trunks' shade to the light between them (palette.ts,
 * `woodLight` and `caneLight`): `deep` 0 stands at the eye's side, 1 is the open light at the wood's far edge. `lit` makes it brighter
 * or darker than its height has it (0.5: as it is). A dab under WOOD_TONE in a wall's picture is read so (treeCards.ts).
 */
const inside = (deep: number, lit = 0.5): Pick<Stroke, 'nx' | 'ny' | 'tone'> => ({ nx: deep * 2 - 1, ny: lit * 2 - 1, tone: 0.04 });

/** An upright run of paint from `y0` to `y1`, `w0` wide at its foot and `w1` at its head, in dabs short enough to stay inside a picture `half` wide either way. */
function upright(out: Stroke[], x: number, y0: number, y1: number, w0: number, w1: number, half: number, paint: Pick<Stroke, 'nx' | 'ny' | 'tone'>, z: number, rooted = false): void {
  const long = Math.min((y1 - y0) / 3, 0.13, half - Math.abs(x) - 0.012);
  if (long < 0.01) return;
  // Short ones, by a picture's side, lie closer: their ends would notch the edge that shows before the next card, and it would glitter going by.
  const n = Math.ceil((y1 - y0 - 2 * long) / (long * (long < 0.07 ? 0.3 : 0.7)));
  for (let i = 0; i <= n; i++) out.push({ x, y: mix(y0 + long, y1 - long, i / n), hl: long, hw: mix(w0, w1, i / n), turn: Math.PI / 2, ...paint, z });
  if (rooted) out.push({ x, y: y0 + long * 0.4, hl: long, hw: w0, turn: Math.PI / 2, ...paint, z, rooted });
}

/** Undergrowth inside a wood: a low mound of leaves against the light, `r` half as wide and `high`. */
function scrub(out: Stroke[], x: number, y: number, r: number, high: number, deep: number, z: number, half: number, rng: Random): void {
  const n = 26;
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1;
    const top = high * (1 - u * u) ** 0.6 * rng.range(0.75, 1.1) + 0.006;
    out.push({ x: clamp(x + u * r, -half + 0.05, half - 0.05), y: y + top * 0.45, hl: top * 0.62, hw: Math.max(r * 0.16, 0.008), turn: Math.PI / 2 - u * 0.4, ...inside(deep), z, rooted: true });
    out.push({ x: clamp(x + u * r, -half + 0.05, half - 0.05), y: y + top, hl: rng.range(0.009, 0.016), hw: rng.range(0.006, 0.01), turn: rng.range(-0.8, 0.8), ...inside(deep), z });
  }
}

/** A crown of hanging boughs from `base` to `top`, narrow, darkest underneath, where single boughs hang lower than the rest. */
function youngCrown(clumps: Clump[], strokes: Stroke[], x: number, base: number, top: number, wide: number, half: number, z: number, deep: number, rng: Random): void {
  const tiers = 10;
  for (let j = 0; j < tiers; j++) {
    const f = j / (tiers - 1);
    const r = Math.max(wide * (1 - f) ** 0.7 * mix(0.5, 1, Math.min(f * 4, 1)), 0.016);
    const px = x + (j % 2 ? 1 : -1) * r * rng.range(0.15, 0.45);
    clumps.push({ x: clamp(px, -half + r * 1.35, half - r * 1.35), y: mix(base, top - 0.02, f), z: z + 0.004 * j, rx: r, ry: mix(0.042, 0.032, f), deep: deep + 0.95 * clamp(1 - f / 0.45), leaf: 0.0075, hang: 0.9, tone: rng.range(-0.05, 0.04), of: { x, y: 0.74, rx: wide * 1.2, ry: 0.24 }, turn: [0.34, 0.74] });
  }
  for (let i = 0; i < 16; i++) {
    const u = rng.range(-1, 1);
    const long = rng.range(0.018, 0.045);
    strokes.push({ x: clamp(x + u * wide * 0.85, -half + 0.05, half - 0.05), y: base + 0.05 * Math.abs(u) + rng.range(-0.045, 0.02), hl: long, hw: rng.range(0.005, 0.009), turn: Math.PI / 2 + u * rng.range(0.15, 0.6), nx: 0, ny: -0.8, tone: 0.2 + rng.range(0, 0.05), z: z - 0.004 });
  }
}

/** Two or three of the younger trees farther in, with the wood's light between them: bare below, their crowns begun at heights of their own. */
function boles(variant: number, rng: Random): TreePlan {
  const half = STAND_ASPECT.boles / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const trees = [[[-0.5, 0.96, 0.56], [0.04, 0.74, 0.36], [0.56, 0.9, 0.5]], [[-0.42, 0.8, 0.4], [0.4, 0.97, 0.62]], [[-0.51, 0.72, 0.08], [0.04, 0.96, 0.6], [0.56, 0.86, 0.46]]] as const;
  trees[variant % 3]!.forEach(([u, top, base], i) => {
    const x = (u + rng.range(-0.06, 0.06)) * half;
    const w = rng.range(0.0085, 0.0125);
    const deep = 0.08 * ((i + variant) % 3);
    if (base > 0.2) {
      upright(strokes, x, 0.05, base + 0.14, w * 1.1, w * 0.8, half, inside(deep, 0.4), -0.5 + 0.01 * i);
      // Down to its foot, spread and round, it goes into the shade.
      for (let k = 0; k < 7; k++) strokes.push({ x, y: 0.034 + 0.03 * k, hl: 0.032, hw: w * mix(1.75, 1.15, Math.min(k / 3, 1)), turn: Math.PI / 2, ...inside(deep * (k / 7), 0.4 * (k / 7)), z: -0.45 - 0.001 * k, rooted: true });
    } else {
      // One with boughs to the ground stands in their own dark: their tips hang round it, lowest in its middle.
      for (let k = 0; k < 15; k++) {
        const across = k / 7 - 1;
        const stray = ((k * 7) % 15) / 15;
        const long = 0.035 + 0.015 * stray;
        strokes.push({ x: x + across * 0.065, y: 0.014 + 0.035 * across * across + 0.016 * (1 - stray) + long, hl: long, hw: 0.011, turn: Math.PI / 2 + across * 0.3, nx: 0, ny: -0.8, tone: 0.2, z: -0.45 });
      }
    }
    youngCrown(clumps, strokes, x, base + rng.range(-0.02, 0.02), top, half * rng.range(0.3, 0.38), half, 0.1 * i, 0, rng);
  });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.7, rx: half, ry: 0.4 } };
}

/** A plantation from within, as far as one sees: the light at its far edge, trunks before it, each rank nearer and darker, their feet lower on the floor, and over them the boughs, hanging to no one height. */
function sugiWall(rng: Random): TreePlan {
  const half = STAND_ASPECT.sugiWall / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const across = (n: number, i: number, stray: number): number => (((i + 0.5 + rng.range(-stray, stray)) / n) * 2 - 1) * half * 0.96;
  // The light, more of it here and less there, but alike at the picture's sides, where the next one overlaps it; it goes out up under the boughs.
  const phase = rng.range(0, 6.28);
  const columns = 40;
  for (let i = 0; i < columns; i++) {
    const u = (i + 0.5) / columns * 2 - 1;
    const top = mix(0.6, 0.34, clamp((Math.abs(u) - 0.86) / 0.14)) + rng.range(-0.03, 0.03);
    const more = clamp(0.75 * Math.sin(u * 6.5 + phase) + 0.6 * Math.sin(u * 15 + 2.3 * phase), -0.6, 1) * clamp((0.75 - Math.abs(u)) * 5);
    upright(strokes, u * (half - 0.035), 0.05, top, 0.03, 0.03, half, inside(0.62 + 0.33 * more, 0.5 + 0.25 * more), -1 + 0.0002 * ((i * 7) % columns));
  }
  // The floor going back, the light lying across it here and there, and what grows at its far edge.
  for (let i = 0; i < 66; i++) strokes.push({ x: across(66, i, 0.5), y: [0.02, 0.045, 0.07][i % 3]!, hl: 0.07, hw: 0.024, turn: 0, ...inside([0.1, 0.2, 0.34][i % 3]!), z: -0.95, rooted: true });
  for (let i = 0; i < 9; i++) strokes.push({ x: across(9, i, 0.4), y: rng.range(0.055, 0.09), hl: rng.range(0.03, 0.055), hw: 0.004, turn: 0, ...inside(0.85, 0.6), z: -0.94 });
  for (let i = 0; i < 12; i++) scrub(strokes, across(12, i, 0.4), 0.085, rng.range(0.03, 0.08), i % 4 === 1 ? rng.range(0.09, 0.15) : rng.range(0.015, 0.06), 0.46, -0.9, half, rng);
  const ranks = [{ n: 11, w: 0.0038, deep: 0.52, foot: 0.1, z: -0.8 }, { n: 8, w: 0.006, deep: 0.34, foot: 0.07, z: -0.7 }, { n: 4, w: 0.0085, deep: 0.18, foot: 0.03, z: -0.6 }] as const;
  for (const { n, w, deep, foot, z } of ranks) {
    for (let i = 0; i < n; i++) {
      const thick = w * rng.range(0.75, 1.25);
      upright(strokes, across(n, i, 0.45), foot + rng.range(-0.012, 0.012), 0.66, thick * 1.1, thick * 0.75, half, inside(deep + rng.range(-0.05, 0.05)), z);
    }
  }
  // Nearer undergrowth, dark, where the painted floor meets the one it stands on.
  for (let i = 0; i < 15; i++) {
    const rx = i % 3 === 0 ? rng.range(0.07, 0.1) : rng.range(0.025, 0.05);
    clumps.push({ x: clamp(across(15, i, 0.45), -half + rx * 1.4, half - rx * 1.4), y: rng.range(0, 0.012) + rx * 0.45, z: -0.4 + 0.001 * i, rx, ry: rx * rng.range(0.55, 0.8), deep: rng.range(0.55, 0.95), leaf: 0.013, hang: 0, tone: 0, of: { x: 0, y: 0.4, rx: 1, ry: 0.5 }, turn: [0.5, 0.6] });
  }
  // The crowns: a dark hem of hanging boughs, and tops of all heights, the tallest off its middle.
  const tops = [-0.82, -0.47, -0.14, 0.22, 0.52, 0.84];
  tops.forEach((u, i) => {
    const x = (u + rng.range(-0.06, 0.06)) * half;
    const top = mix(0.965, 0.62, Math.max(Math.abs(u) - 0.35, 0) / 0.5) - rng.range(0, 0.07);
    youngCrown(clumps, strokes, x, 0.45 + rng.range(-0.08, 0.06), top, half * rng.range(0.26, 0.34), half, 0.05 * i, 0.15, rng);
  });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.7, rx: half, ry: 0.4 } };
}

/** A culm of bamboo: green in a wood's light, ringed at its joints, coming thick out of the ground. */
function culm(out: Stroke[], x: number, lean: number, top: number, w: number, tone: number, dim: number, z: number, rng: Random): void {
  const n = 11;
  let px = x;
  let py = 0;
  out.push({ x, y: 0, hl: 0.06, hw: w * 1.35, turn: Math.PI / 2, nx: 0, ny: -dim, tone, z, rooted: true });
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const nx = x + lean * t ** 2.2;
    const ny = top * t;
    const thin = w * mix(1.05, 0.45, t);
    out.push({ x: (px + nx) / 2, y: (py + ny) / 2, hl: Math.hypot(nx - px, ny - py) * 0.8, hw: thin * 1.15, turn: Math.atan2(ny - py, nx - px), nx: 0, ny: -dim, tone, z, rooted: i === 1 });
    out.push({ x: (px + nx) / 2 + thin * 0.35, y: (py + ny) / 2, hl: Math.hypot(nx - px, ny - py) * 0.62, hw: thin * 0.45, turn: Math.atan2(ny - py, nx - px), nx: 0.5, ny: -dim * 0.8, tone: tone + 0.1, z: z + 0.0001, rooted: i === 1 });
    if (i < n) out.push({ x: nx, y: ny + rng.range(-0.006, 0.006), hl: thin * 1.5, hw: Math.max(thin * 0.45, 0.0016), turn: 0, nx: 0, ny: -0.5, tone: 0.24, z: z + 0.0002 });
    px = nx;
    py = ny;
  }
}

/** What comes up round a culm's foot: a few short blades out of their own dark. */
function sprouts(out: Stroke[], x: number, z: number, rng: Random): void {
  for (let i = 0; i < 3; i++) out.push({ x: x + rng.range(-0.008, 0.008), y: 0, hl: rng.range(0.012, 0.018), hw: 0.006, turn: rng.range(-0.3, 0.3), nx: 0, ny: -0.8, tone: 0.21, z, rooted: true });
  const n = rng.int(5, 9);
  for (let i = 0; i < n; i++) {
    const u = rng.range(-1, 1);
    const long = rng.range(0.008, 0.015) * (1.2 - 0.5 * Math.abs(u));
    out.push({ x: x + u * 0.014, y: long * 0.75, hl: long, hw: 0.0024, turn: Math.PI / 2 - u * 1.1, nx: 0.5 * u, ny: rng.range(-0.35, 0.1), tone: rng.range(0.28, 0.44), z: z + 0.0003 * (i + 1), rooted: true });
  }
}

/** How much darker a culm’s lowest plume is than its highest: it hangs under all the rest. */
const PLUME_UNDER = 0.6;
/** The plumes at a culm's head: small hanging sprays, each light on top and dark below, so that it hangs before the next. */
function plumes(clumps: Clump[], x: number, y0: number, y1: number, n: number, reach: number, half: number, deep: number, z: number, rng: Random): void {
  for (let k = 0; k < n; k++) {
    const t = n > 1 ? k / (n - 1) : 1;
    const rx = reach * rng.range(0.6, 1) * mix(0.85, 1, 1 - Math.abs(t - 0.5));
    clumps.push({
      x: clamp(x + rng.range(-0.6, 0.6) * reach, -half + rx * 1.25, half - rx * 1.25), y: Math.min(mix(y0, y1, t) + rng.range(-0.015, 0.015), 0.93), z: z + 0.002 * k, rx, ry: rng.range(0.036, 0.052),
      deep: deep + PLUME_UNDER * (1 - t) * (1 - t), leaf: 0.0095, hang: 0.7, tone: rng.range(-0.1, 0.1), of: { x, y: 0.72, rx: reach * 1.6, ry: 0.32 }, turn: [0.62, 0.5],
    });
  }
}

/** A few culms of a bamboo grove's edge: green and bare to above one's head, the plumes meeting far up. */
function cane(variant: number, rng: Random): TreePlan {
  const half = STAND_ASPECT.cane / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const feet: { x: number; z: number }[] = [];
  const n = [6, 5][variant % 2]!;
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1 + rng.range(-0.12, 0.12);
    const x = u * half * 0.56;
    const lean = (rng.next() < 0.5 ? -1 : 1) * rng.range(0.01, 0.07);
    const top = rng.range(0.8, 0.95);
    const back = i % 2 === 1;
    culm(strokes, x, lean, top, rng.range(0.0036, 0.0048), back ? 0.46 : 0.6, back ? 0.4 : 0.12, back ? -0.5 : 0.1, rng);
    feet.push({ x, z: back ? -0.49 : 0.11 });
    plumes(clumps, x + lean, rng.range(0.41, 0.6), top - 0.01, 8, half * 0.32, half, back ? 0.4 : 0.1, back ? -0.45 : 0.2, rng);
  }
  for (const { x, z } of feet) sprouts(strokes, x, z, rng);
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.7, rx: half, ry: 0.4 } };
}

/** A culm farther in, against the light: leaning a little, ringed at its joints. */
function innerCulm(out: Stroke[], x: number, lean: number, foot: number, top: number, w: number, deep: number, half: number, z: number, rng: Random): void {
  const joints = 7;
  const turn = Math.atan2(top - foot, lean);
  for (let i = 0; i < joints; i++) {
    const at = (i + 0.5) / joints;
    const px = x + lean * at;
    const long = Math.min(((top - foot) / joints) * 0.85, half - Math.abs(px) - 0.012);
    const wide = w * mix(1.1, 0.7, at);
    out.push({ x: px, y: mix(foot, top, at), hl: long, hw: wide, turn, ...inside(deep), z });
    // The side towards the light is paler, all the way up: the light lies along a culm as on a pipe.
    if (w > 0.003) out.push({ x: px + wide * 0.45, y: mix(foot, top, at), hl: long * 0.8, hw: wide * 0.4, turn, ...inside(deep + 0.24, 0.56), z: z + 0.0001 });
    if (i > 0 && w > 0.0026) out.push({ x: x + (lean * i) / joints, y: mix(foot, top, i / joints) + rng.range(-0.004, 0.004), hl: wide * 1.5, hw: Math.max(wide * 0.4, 0.0014), turn: 0, ...inside(deep - 0.16), z: z + 0.0002 });
  }
}

/** Sprays of leaves hanging into the light from the crowns, `y` their middle: soft ones, `deep` in. */
function sprays(out: Stroke[], x: number, y: number, r: number, deep: number, z: number, half: number, rng: Random): void {
  const n = 18;
  for (let i = 0; i < n; i++) {
    const u = rng.range(-1, 1);
    const v = rng.range(-1, 1) * Math.sqrt(1 - u * u);
    const side = u < 0 ? -1 : 1;
    out.push({ x: clamp(x + u * r, -half + 0.05, half - 0.05), y: y + v * r * 0.6, hl: rng.range(0.016, 0.03), hw: rng.range(0.006, 0.01), turn: side * rng.range(-1.35, -0.75), ...inside(deep + rng.range(-0.06, 0.06)), z: z + 0.0001 * i });
  }
}

/** A grove from within: the light stands all through it, yellow-green, and before it culm behind culm, slender and pale far in, thicker and greener nearer, under leaves it comes down through. */
function caneWall(rng: Random): TreePlan {
  const half = STAND_ASPECT.caneWall / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const across = (n: number, i: number, stray: number): number => (((i + 0.5 + rng.range(-stray, stray)) / n) * 2 - 1) * half * 0.95;
  // More of the light here and less there, but alike at the picture's sides, where the next one overlaps it.
  const phase = rng.range(0, 6.28);
  const columns = 40;
  for (let i = 0; i < columns; i++) {
    const u = ((i + 0.5) / columns) * 2 - 1;
    const more = (0.6 * Math.sin(u * 5.5 + phase) + 0.4 * Math.sin(u * 13 + 2.3 * phase)) * clamp((0.8 - Math.abs(u)) * 5);
    upright(strokes, u * (half - 0.035), 0.04, mix(0.64, 0.42, clamp((Math.abs(u) - 0.86) / 0.14)), 0.03, 0.03, half, inside(mix(0.84 + 0.16 * more, 0.42, clamp((Math.abs(u) - 0.76) / 0.18)), 0.5 + 0.1 * more), -1 + 0.0002 * ((i * 7) % columns));
  }
  // Leaves far in, all but light themselves, and the low growth at the grove's far edge.
  for (let i = 0; i < 26; i++) sprays(strokes, across(26, i, 0.5), rng.range(0.3, 0.56), rng.range(0.04, 0.08), rng.range(0.56, 0.74), -0.96 + 0.002 * (i % 9), half, rng);
  for (let i = 0; i < 60; i++) strokes.push({ x: across(60, i, 0.5), y: [0.02, 0.045, 0.07][i % 3]!, hl: 0.07, hw: 0.024, turn: 0, ...inside([0.4, 0.5, 0.6][i % 3]!), z: -0.93, rooted: true });
  for (let i = 0; i < 9; i++) strokes.push({ x: across(9, i, 0.4), y: rng.range(0.03, 0.08), hl: rng.range(0.03, 0.055), hw: 0.005, turn: 0, ...inside(0.9, 0.55), z: -0.92 });
  for (let i = 0; i < 12; i++) scrub(strokes, across(12, i, 0.4), 0.07, rng.range(0.03, 0.08), i % 4 === 1 ? rng.range(0.06, 0.11) : rng.range(0.015, 0.05), 0.64, -0.9, half, rng);
  const ranks = [{ n: 30, w: 0.0021, deep: 0.62, foot: 0.085, z: -0.85 }, { n: 19, w: 0.0031, deep: 0.46, foot: 0.055, z: -0.75 }, { n: 10, w: 0.0045, deep: 0.28, foot: 0.02, z: -0.65 }] as const;
  ranks.forEach(({ n, w, deep, foot, z }, rank) => {
    for (let i = 0; i < n; i++) innerCulm(strokes, across(n, i, 0.45), rng.range(-0.02, 0.02) * (1 + rank * 0.5), foot + rng.range(-0.012, 0.012), rng.range(0.6, 0.68), w * rng.range(0.8, 1.2), deep + rng.range(-0.05, 0.05), half, z, rng);
    // Each rank's own leaves hang before it, lower here and there.
    for (let i = 0; i < 13; i++) sprays(strokes, across(13, i, 0.5), rng.range(0.44, 0.6), rng.range(0.05, 0.09), deep + 0.02, z + 0.02, half, rng);
  });
  // Nearer undergrowth, where the painted floor meets the one it stands on.
  for (let i = 0; i < 16; i++) scrub(strokes, across(16, i, 0.45), 0, rng.range(0.03, 0.07), i % 4 === 0 ? rng.range(0.05, 0.08) : rng.range(0.015, 0.04), 0.3, -0.5, half, rng);
  for (let i = 0; i < 11; i++) {
    const u = -0.86 + (i / 10) * 1.72 + rng.range(-0.05, 0.05);
    const top = mix(0.92, 0.6, Math.max(Math.abs(u) - 0.35, 0) / 0.55) - rng.range(0, 0.08);
    plumes(clumps, u * half, 0.54 + rng.range(-0.06, 0.05), top, 6, half * rng.range(0.15, 0.21), half, 0.1, 0.02 * ((i * 4) % 11), rng);
  }
  // Towards the picture's sides the light goes out behind leaves hanging all the way down: ended at its brightest, it would end along a ruled line.
  for (const side of [-1, 1]) for (let i = 0; i < 14; i++) sprays(strokes, side * half * rng.range(0.8, 0.95), 0.05 + (0.55 * (i + 0.5)) / 14, rng.range(0.03, 0.055), rng.range(0.3, 0.46), -0.6 + 0.002 * i, half, rng);
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.7, rx: half, ry: 0.4 } };
}

/** Ferns: a rosette of long arching fronds with its own dark between them, each a lance of leaflets drawing in to its tip, light along the top of it and dark under. One stands up, the other lies wide. */
function rosette(variant: number, rng: Random): TreePlan {
  const half = STAND_ASPECT.ferns / 2;
  const x0 = rng.range(-0.03, 0.03) * half;
  const reach = half - Math.abs(x0) - 0.02;
  const strokes = fernFoot(x0, rng);
  const sides = [0.12, -0.22, 0.42, -0.52, 0.7, -0.78, 0.95, -0.98, 0.3, -0.36];
  sides.forEach((at0, k) => {
    const side = at0 + rng.range(-0.05, 0.05);
    const back = k < 3;
    const across = side * reach;
    // The last two point this way, and are seen short.
    const high = (k > 7 ? 0.5 : back ? 0.95 : 1.02 - 0.66 * Math.abs(side)) * (variant ? 0.72 : 1) * rng.range(0.88, 1);
    // Up steeply out of the middle, and over.
    const at = (t: number): readonly [number, number] => [x0 + across * (0.25 * t + 0.75 * t * t), 0.03 + high * (1 - (1 - t) ** 1.7) * (1 - 0.36 * Math.abs(side) * t * t)];
    const leaf = (t: number): number => 0.105 * Math.sin(Math.PI * Math.min(t ** 0.85, 0.96)) ** 0.9;
    frond(strokes, at, leaf, 3, side, (back ? 0.3 : k % 2 ? 0.4 : 0.6) + rng.range(-0.04, 0.05), (back ? -0.4 : 0) + 0.03 * k);
  });
  return fernPlan(strokes);
}

/** The dark at a fern's foot. */
function fernFoot(x: number, rng: Random): Stroke[] {
  return Array.from({ length: 7 }, () => ({ x: x + rng.range(-0.22, 0.22), y: 0.11, hl: 0.16, hw: 0.075, turn: rng.range(-0.4, 0.4), nx: 0, ny: -0.8, tone: 0.2, z: -0.8 }));
}

/** One frond's leaflets, in pairs along `at` (0 to 1), each `leaf` long there. */
function frond(strokes: Stroke[], at: (t: number) => readonly [number, number], leaf: (t: number) => number, first: number, side: number, tone: number, z: number): void {
  const steps = 15;
  for (let i = first; i < steps; i++) {
    const t = i / steps;
    const [x, y] = at(t);
    const [ax, ay] = at(t + 0.03);
    const long = leaf(t);
    for (const s of [-1, 1]) {
      const a = Math.atan2(ay - y, ax - x) + s * 1.2;
      const above = Math.sin(a) > 0;
      strokes.push({ x: x + Math.cos(a) * long * 0.5, y: Math.max(y + Math.sin(a) * long * 0.5, 0.04), hl: long * 0.62, hw: 0.027, turn: a, nx: 0.6 * side, ny: above ? 0.4 : -0.7, tone: Math.max(tone + (above ? 0.1 : -0.2), 0.2), z: z + 0.0005 * i + (above ? 0.0002 : 0) });
    }
  }
}

const fernPlan = (strokes: Stroke[]): TreePlan => ({ clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.4, rx: STAND_ASPECT.ferns / 2, ry: 0.6 } });

/** A willow on a river's bank: a short leaning trunk, boughs that rise and arch over, and from them the leaves in long hanging curtains, light where they turn over the top and dark within. */
function willow(rng: Random): TreePlan {
  const half = STAND_ASPECT.willow / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const wood = -0.2;
  const limbs: Limb[] = [
    { x0: -0.05, y0: 0.008, w0: 0.042, x1: 0.0, y1: 0.34, w1: 0.028, bow: 0.03, z: wood },
    { x0: 0, y0: 0.32, w0: 0.026, x1: -0.2, y1: 0.7, w1: 0.009, bow: 0.05, z: wood },
    { x0: 0, y0: 0.32, w0: 0.024, x1: 0.22, y1: 0.68, w1: 0.009, bow: -0.05, z: wood },
    { x0: 0, y0: 0.33, w0: 0.02, x1: 0.02, y1: 0.8, w1: 0.008, bow: 0.02, z: wood },
  ];
  const n = 27;
  for (let i = 0; i < n; i++) {
    const back = i % 3 === 1;
    const u = clamp((i / (n - 1)) * 2 - 1 + rng.range(-0.05, 0.05), -0.95, 0.95);
    const x = u * half * 0.88;
    // Its boughs arch over at a few heights, so its top is in steps and its hem uneven.
    const top = 0.94 - 0.34 * Math.abs(u) ** 1.8 - rng.range(0, 0.13) - (back ? 0 : 0.04);
    const hem = back ? rng.range(0.24, 0.36) : Math.min(rng.range(0.08, 0.5), top - 0.28);
    const w = rng.range(0.028, 0.046);
    const z = (back ? -0.55 : 0.1) + 0.012 * ((i * 11) % n);
    const of: Crown = { x: x * 0.92, y: top - 0.1, rx: w * 2.6, ry: 0.26 };
    const steps = 8;
    for (let j = 0; j < steps; j++) {
      const t = j / (steps - 1);
      const r = w * (j === 0 ? 1.5 : 1.1 - 0.55 * t);
      clumps.push({ x: clamp(x + u * 0.03 * Math.sin(t * 1.5) + rng.range(-0.008, 0.008), -half + r * 1.4, half - r * 1.4), y: mix(top - 0.03, hem + 0.05, t), z, rx: r, ry: ((top - hem) / steps) * 1.05, deep: (back ? 0.95 : 0.08) + 0.5 * t, leaf: 0.0075, hang: 1, tone: rng.range(-0.06, 0.06), of, turn: [0.45, 0.65] });
    }
    // Single withies before it and hanging lower than the rest.
    for (let k = 0; k < (back ? 3 : 9); k++) {
      const long = rng.range(0.05, 0.13);
      const y = k % 2 ? hem + rng.range(-0.05, 0.03) : mix(hem, top, rng.range(0.15, 0.75));
      strokes.push({ x: clamp(x + rng.range(-1.2, 1.2) * w, -half + 0.02, half - 0.02), y: Math.max(y, long + 0.02), hl: long, hw: 0.0038, turn: Math.PI / 2 + rng.range(-0.06, 0.06), nx: 0.4 * u + rng.range(-0.2, 0.2), ny: k % 2 ? -0.2 : 0.25, tone: rng.range(0.3, 0.62), z: z + 0.005 });
    }
  }
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.6, rx: half, ry: 0.42 } };
}

/** The masses of a clump on a great tree's bough (across and up, in shares of its half and of its height, and how wide): no two of one size side by side, and gaps in its lower edge. */
const BOUGH_MASSES: readonly (readonly (readonly [u: number, y: number, r: number])[])[] = [
  [[-0.3, 0.66, 0.29], [0.24, 0.72, 0.25], [0.6, 0.5, 0.22], [-0.68, 0.46, 0.2], [0.08, 0.44, 0.24], [-0.34, 0.26, 0.15]],
  [[0.3, 0.68, 0.3], [-0.24, 0.62, 0.24], [-0.62, 0.52, 0.23], [0.7, 0.42, 0.18], [0.04, 0.38, 0.22], [0.42, 0.24, 0.14]],
  [[-0.02, 0.74, 0.25], [-0.46, 0.58, 0.28], [0.44, 0.56, 0.29], [0.76, 0.42, 0.16], [-0.12, 0.38, 0.19], [-0.6, 0.3, 0.15]],
  [[-0.5, 0.64, 0.25], [0.1, 0.62, 0.32], [0.58, 0.6, 0.21], [-0.74, 0.42, 0.17], [0.36, 0.34, 0.2], [-0.24, 0.32, 0.17]],
];
/**
 * A clump of leaves on a great tree's bough, from a few metres off: rounded masses, each lit on its crown and dark beneath, with smaller ones
 * breaking its edge and single leaves past it. In the shade, one dark mass with an edge alike: what is seen between the clumps before it.
 */
function boughLeaves(variant: number, shade: boolean, rng: Random): TreePlan {
  const half = STAND_ASPECT.bough / 2;
  const { up, half: halves } = STAND_OUTLINES.bough;
  /** Half as wide as the outline Low cuts it to is at a height, less a little. */
  const within = (y: number): number => {
    const row = y < up[1] ? 0 : 1;
    return (mix(halves[row]!, halves[row + 1]!, clamp((y - up[row]!) / (up[row + 1]! - up[row]!))) * half) - 0.015;
  };
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const put = (x: number, y: number, r: number, z: number, deep: number, of: Crown | undefined): void => {
    const ry = r * rng.range(0.62, 0.74);
    const at = clamp(y, ry * 1.3, 0.99 - ry * 1.72);
    const room = Math.min(within(at - ry), within(at + ry), within(at)) - r * 1.25;
    clumps.push({ x: clamp(x, -Math.max(room, 0), Math.max(room, 0)), y: at, z, rx: r, ry, deep, leaf: 0.038, hang: 0.25, tone: rng.range(-0.04, 0.04), of, turn: [0.6, 0.6] });
  };
  const flip = rng.next() < 0.5 ? -1 : 1;
  BOUGH_MASSES[variant % BOUGH_MASSES.length]!.forEach(([u, y, r], i) => {
    const x = flip * u * half + rng.range(-0.03, 0.03);
    // Each mass turns the light round itself first, so that its crown is bright and its foot dark.
    const of: Crown = { x, y: y - 0.05, rx: r * 1.3, ry: r * 0.95 };
    const z = 0.1 * i;
    if (shade) put(x, y, r * 1.12, z - 0.5, 1 + 0.1 * (i % 2), of);
    else {
      put(x * 0.92, y - 0.42 * r, r * 0.95, -0.6, 1, of);
      put(x, y, r, z, 0.3, of);
    }
    for (let k = 0; k < (shade ? 2 : 4); k++) {
      // On a ring about it, more of them over it than under.
      const a = ((k + rng.range(0.1, 0.9)) / (shade ? 2 : 4)) * Math.PI * 1.3 - 0.15 * Math.PI;
      put(x + Math.cos(a) * r * 0.82, y + Math.sin(a) * r * 0.55, r * rng.range(0.3, 0.46), z + 0.05, shade ? 0.85 : 0.12, of);
    }
    for (let k = 0; k < 9; k++) {
      const a = rng.range(0, Math.PI * 2);
      const long = rng.range(0.022, 0.034);
      const py = clamp(y + Math.sin(a) * r * 0.84, long * 1.5, 1 - long * 1.5);
      const room = within(py) - long * 1.3;
      const low = Math.sin(a) < 0;
      strokes.push({ x: clamp(x + Math.cos(a) * r * 1.16, -room, room), y: py, hl: long, hw: long * 0.52, turn: a + rng.range(-0.8, 0.8), nx: 0.5 * Math.cos(a), ny: low ? -0.5 : 0.5, tone: shade ? rng.range(0.2, 0.32) : low ? rng.range(0.25, 0.42) : rng.range(0.4, 0.66), z: z + 0.04 });
    }
  });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.6 } };
}

export const STAND_PLANS: Record<WoodCard, (rng: Random, variant: number) => TreePlan> = {
  stand, boles: (rng, v) => boles(v, rng), cane: (rng, v) => cane(v, rng), sugiWall, caneWall, ferns: (rng, v) => rosette(v, rng), willow,
  bough: (rng, v) => boughLeaves(v, false, rng), boughShade: (rng, v) => boughLeaves(v, true, rng), palm: (rng, v) => palm(v, rng),
};
