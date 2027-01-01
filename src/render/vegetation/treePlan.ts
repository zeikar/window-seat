import type { Random } from '../../sim/random';
import type { TreeStyle } from './treePictures';

/*
 * What the trees' pictures are laid out of (treePictures.ts, standPictures.ts), in the tree's own
 * heights: rounded masses of leaves, limbs, and single strokes.
 */

export interface Clump { x: number; y: number; z: number; rx: number; ry: number; deep: number; leaf: number; hang: number; tone: number; /** Left out of the whole tree's picture, which is seen from afar. */ fine?: boolean; /** The crown it turns the light with, if not the whole picture's, and the shares of its own turn and that crown's. */ of?: Crown; turn?: readonly [own: number, all: number] }
export interface Crown { x: number; y: number; rx: number; ry: number }
export interface Limb { x0: number; y0: number; w0: number; x1: number; y1: number; w1: number; bow: number; z: number; /** How far it is turned from the light: a trunk deep in a wood. */ dim?: number }
export interface Stroke { x: number; y: number; hl: number; hw: number; turn: number; nx: number; ny: number; tone: number; z: number; /** Goes on down into the ground: cut off at the picture's foot, where any other that reached past it is left out. */ rooted?: boolean }
/** A tree in tree heights: x across from the trunk, y up from the foot, z towards the eye in crown radii. */
export interface TreePlan { readonly clumps: Clump[]; readonly limbs: Limb[]; /** Single leaves, blades and petals. */ readonly strokes?: Stroke[]; readonly crown: { x: number; y: number; rx: number; ry: number } }

/**
 * A season's own picture in the boxes of one of summer's styles (#361): of a tree that is otherwise then, a cherry or a bare oak, or of what
 * stands in the place of a plant that is out (seasonPlants.ts). The atlas's boxes are the same in all seasons, so it is as wide for its height as the style is
 * (ASPECT), and painted within an outline, which Low cuts its card to: the style's own, or `outline`, another of OUTLINES. With another's
 * comes also what the cards' shader makes of it (treeCards.ts: the walls', the oak's, the brush's). treePictures.test.ts holds both, and that no season has more dabs than summer.
 */
export interface SeasonPicture {
  /** The style's trees it stands for, by number (default: all). Summer's stay in the others' boxes. */
  readonly variants?: readonly number[];
  readonly outline?: string;
  /** `summer` lays out summer's own, to be changed: its clumps, limbs and strokes are its caller's. */
  plan(rng: Random, variant: number, summer: () => TreePlan): TreePlan;
}
export type SeasonPictures = Readonly<Partial<Record<TreeStyle, SeasonPicture>>>;

export const clamp = (x: number, a = 0, b = 1): number => Math.min(Math.max(x, a), b);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** A blade from (x, y), `long` high, setting out at `lean` from the upright and bending on over as far again: a lower and an upper half. */
export function blade(out: Stroke[], x: number, y: number, long: number, lean: number, wide: number, tone: number, z: number, rng: Random): void {
  const up = Math.PI / 2;
  const a = up - lean * 0.6;
  const b = up - lean * 1.45;
  const mx = x + Math.cos(a) * long * 0.52;
  const my = y + Math.sin(a) * long * 0.52;
  const nx = clamp(Math.sin(lean) * 0.8 + rng.range(-0.12, 0.12), -0.9, 0.9);
  out.push({ x: (x + mx) / 2, y: (y + my) / 2, hl: long * 0.33, hw: wide, turn: a, nx, ny: 0, tone: tone - 0.1, z });
  out.push({ x: mx + Math.cos(b) * long * 0.2, y: my + Math.sin(b) * long * 0.2, hl: long * 0.3, hw: wide * 0.8, turn: b, nx, ny: 0.35, tone, z: z + 0.01 });
}
