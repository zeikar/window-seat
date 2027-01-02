import type { Random } from '../../sim/random';
import { clamp, mix, type Stroke, type TreePlan } from './treePlan';

/*
 * What lies under a tree that sheds (#367, #389): petals off a cherry, leaves off a broadleaf in autumn, round it, as one sees them from the train. Its card is far wider for its
 * height than the picture (springPlants.ts, lieUnder), so what is as round as this in it lies flat on the ground.
 */

/** Have strokes lie within the outline their style's card is cut to (treePictures.ts, OUTLINES: three heights up the picture, and half-widths as shares of `half`). */
export function within(strokes: Stroke[], half: number, up: readonly [number, number, number], wide: readonly [number, number, number]): Stroke[] {
  return strokes.map((s) => {
    const [c, n] = [Math.abs(Math.cos(s.turn)), Math.abs(Math.sin(s.turn))];
    const high = n * s.hl + c * s.hw;
    const y = Math.min(s.y, up[2] - high);
    const at = (v: number): number => (v < up[1] ? mix(wide[0], wide[1], clamp(v / up[1])) : mix(wide[1], wide[2], clamp((v - up[1]) / (up[2] - up[1]))));
    const room = Math.max(half * Math.min(at(y - high), at(y + high)) - c * s.hl - n * s.hw, 0);
    return { ...s, x: clamp(s.x, -room, room), y };
  });
}

/** A bank of them, each in `tone`, or for none the tones of leaves. */
export function strewn(rng: Random, half: number, up: readonly [number, number, number], wide: readonly [number, number, number], tone?: number): TreePlan {
  const strokes: Stroke[] = [];
  const n = 44;
  for (let i = 0; i < n; i++) {
    const u = (((i * 19) % n) / (n - 1)) * 2 - 1;
    const y = 0.46 + 0.4 * Math.sqrt(1 - u * u) * rng.range(-1, 1);
    strokes.push({ x: u * half * 0.95, y, hl: rng.range(0.03, 0.05), hw: rng.range(0.045, 0.065), turn: rng.range(-0.3, 0.3), nx: rng.range(-0.3, 0.3), ny: 0.6, tone: tone ?? rng.range(0.45, 0.95), z: 1 - y });
  }
  return { clumps: [], limbs: [], strokes: within(strokes, half, up, wide), crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}
