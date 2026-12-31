import { WOOD_CARDS } from '../../config';
import type { Random } from '../../sim/random';
import { blade, clamp, mix, type Stroke, type TreePlan } from './treePlan';

/*
 * The palm in a station's yard (#331; world/forecourt.ts), whole on one card of the painted trees: a
 * trunk rough with the stubs of its old fronds, a round crown of feathered ones, light along the top of
 * each and dark within, and under it the last of those that have died and hang down brown.
 *
 * A frond is laid out in the round, by the way it points and how steeply it leaves the crown, and drawn
 * as it is seen from the line: those that point this way come out short, as they should.
 */

const HALF = WOOD_CARDS.palm.wide / 2;

/** The palms, each unlike the others: how far the head stands off the foot and how high, how far the trunk bends on the way, how thick it is, how long its fronds are, how far they droop, and how many hang dead. */
const PALMS: readonly { readonly head: readonly [number, number]; readonly bend: number; readonly thick: number; readonly frond: number; readonly droop: number; readonly dead: number }[] = [
  // Upright, its crown round and full.
  { head: [0.012, 0.71], bend: -0.01, thick: 0.03, frond: 0.4, droop: 1.75, dead: 4 },
  // Leaning a little, taller in the trunk, its fronds hanging far down.
  { head: [0.052, 0.765], bend: 0.03, thick: 0.024, frond: 0.35, droop: 2.25, dead: 7 },
  // Low and stout, its fronds long and held up, all but clean of dead ones.
  { head: [-0.02, 0.64], bend: 0.012, thick: 0.038, frond: 0.42, droop: 1.45, dead: 1 },
];
export const PALM_LOOKS = PALMS.length;

/** One frond from (x, y): pointing `about` round the trunk (0: along the line, a quarter turn: this way), setting out `rise` over the level, `long` long and bending down by `droop` on the way (rad). Dead, it is all of one brown. */
function feather(out: Stroke[], x: number, y: number, about: number, rise: number, long: number, droop: number, tone: number, z: number, rng: Random, dead = false): void {
  const steps = dead ? 9 : 17;
  const along = Math.cos(about);
  const near = Math.sin(about);
  let px = x;
  let py = y;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    // Stiff at its foot, it bends more the farther out.
    const e = rise - droop * t ** 1.5;
    const dx = Math.cos(e) * along;
    const dy = Math.sin(e);
    const step = long / steps;
    px += dx * step;
    py += dy * step;
    const bone = Math.max(Math.hypot(dx, dy), 0.35);
    out.push({ x: px, y: py, hl: step * bone * 1.1, hw: mix(0.0062, 0.0026, t), turn: Math.atan2(dy, dx), nx: 0.3 * along, ny: 0.35, tone: dead ? 0.07 : clamp(tone + 0.12, 0.24, 0.85), z: z + 0.0004 * i + 0.0003 });
    if (t < 0.12) continue;
    const leaf = (dead ? 0.045 : 0.088) * Math.sin(Math.PI * clamp(0.14 + 0.78 * t)) ** 0.8 * rng.range(0.85, 1.12);
    // Its leaflets stand off either side of it, forward, and hang the more the farther out: the row on the far side shows over it, the near one under.
    for (const side of [1, -1]) {
      const off = side * near >= 0 ? 1 : -1;
      const hang = 0.25 + off * mix(0.12, 0.62, Math.abs(along)) + 0.75 * t + rng.range(-0.12, 0.12);
      const lx = side * -near * Math.cos(hang) * 0.8 + dx * 0.62;
      const ly = -Math.sin(hang) * 0.85 + dy * 0.5;
      const size = leaf * clamp(Math.hypot(lx, ly), 0.45, 1);
      const a = Math.atan2(ly, lx);
      const over = off < 0;
      out.push({
        x: px + Math.cos(a) * size * 0.62, y: py + Math.sin(a) * size * 0.62, hl: size * 0.7, hw: dead ? 0.0055 : 0.0074, turn: a,
        nx: clamp(0.55 * along + 0.25 * lx, -0.9, 0.9), ny: dead ? -0.1 : over ? 0.5 : -0.25,
        tone: dead ? rng.range(0.03, 0.09) : clamp(tone + (over ? 0.09 : -0.09) + rng.range(-0.04, 0.04), 0.21, 0.85), z: z + 0.0004 * i + (over ? 0 : 0.0002),
      });
    }
  }
}

export function palm(variant: number, rng: Random): TreePlan {
  const { head: [hx, hy], bend, thick, frond, droop, dead } = PALMS[variant % PALM_LOOKS]!;
  const strokes: Stroke[] = [];
  const at = (t: number): number => hx * t ** 1.4 + bend * Math.sin(t * Math.PI);
  // The trunk, swelling at its foot and under the crown, dark on the side away from the sun by its own turn.
  const wide = (t: number): number => thick * (1 + 0.45 * clamp(1 - t / 0.1) ** 2 + 0.3 * clamp((t - 0.72) / 0.28));
  const rings = 34;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const w = wide(t);
    strokes.push({ x: at(t), y: mix(0, hy, t), hl: (hy / rings) * 1.9, hw: w, turn: Math.PI / 2, nx: 0, ny: -0.1, tone: 0.04, z: -0.2, rooted: true });
    for (const side of [-1, 1]) strokes.push({ x: at(t) + side * w * 0.62, y: mix(0, hy, t), hl: (hy / rings) * 1.6, hw: w * 0.4, turn: Math.PI / 2, nx: 0.6 * side, ny: -0.15, tone: 0.04, z: -0.195, rooted: true });
    // The stubs of its old fronds, ring over ring, set between those below: each lit on its lip and dark under it, those at its edges standing out.
    const count = 4;
    for (let k = 0; k < count; k++) {
      const u = ((k + (i % 2 ? 0.75 : 0.25)) / count) * 2 - 1;
      const y = mix(0, hy, t) + rng.range(-0.003, 0.003);
      const x = at(t) + u * w * 0.98;
      const lean = Math.PI / 2 - u * 0.75;
      strokes.push({ x, y: Math.max(y, 0.012), hl: 0.0125, hw: w * rng.range(0.18, 0.3), turn: lean, nx: 0.8 * u, ny: rng.range(-0.75, -0.4), tone: 0.03, z: -0.19 + 0.0002 * i, rooted: y < 0.02 });
      // Worn off here and there, and no two alike, or it would be a pineapple's.
      if (rng.next() < 0.2) continue;
      strokes.push({ x: x + 0.003 * u, y: Math.max(y + rng.range(0.004, 0.009), 0.014), hl: rng.range(0.006, 0.0115), hw: w * rng.range(0.12, 0.27), turn: lean + rng.range(-0.3, 0.3), nx: 0.75 * u + rng.range(-0.2, 0.2), ny: rng.range(-0.1, 0.5), tone: rng.range(0.03, 0.1), z: -0.19 + 0.0002 * i + 0.0001, rooted: y < 0.02 });
    }
  }
  // Those that have died, hanging about the trunk's neck.
  for (let i = 0; i < dead; i++) {
    const u = dead > 1 ? (i / (dead - 1)) * 2 - 1 : 0.7;
    feather(strokes, hx + u * thick * 1.1, hy - 0.004, u > 0 ? rng.range(0.1, 0.5) : Math.PI - rng.range(0.1, 0.5), rng.range(-1.05, -0.8), frond * rng.range(0.72, 0.95), 0.6, 0, -0.1 + 0.02 * (i % 3), rng, true);
  }
  // Its heart, dark where the fronds come out of it.
  for (let i = 0; i < 9; i++) strokes.push({ x: hx + rng.range(-0.035, 0.035), y: hy + rng.range(-0.012, 0.05), hl: 0.045, hw: 0.03, turn: rng.next() * Math.PI, nx: 0, ny: -0.6, tone: 0.23, z: -0.06 });
  // The fronds in three whorls: the oldest hang lowest, the youngest stand up in the middle. The far ones first, in the crown's own shade.
  for (const [n, rise, long, from] of [[9, -0.05, 0.94, 0.2], [9, 0.55, 1, 0.55], [6, 1.12, 0.82, 0.1]] as const) {
    for (let i = 0; i < n; i++) {
      const about = ((i + from + rng.range(-0.22, 0.22)) / n) * Math.PI * 2;
      const near = Math.sin(about);
      const back = near < -0.15;
      const up = rise + rng.range(-0.12, 0.12);
      const size = Math.min(frond * long * rng.range(0.9, 1.06), Math.abs(Math.cos(about)) > 0.5 ? (HALF - 0.045 - Math.abs(hx)) * 1.12 : 1);
      feather(strokes, hx + Math.cos(about) * 0.02, hy + 0.012 + 0.02 * rise, about, up, size, droop * rng.range(0.88, 1.1) * mix(0.85, 1, Math.abs(Math.cos(about))),
        (back ? 0.3 : 0.5) + 0.1 * rise + rng.range(-0.04, 0.05), (back ? -0.05 : 0.1) + 0.05 * near + 0.03 * rise + 0.0007 * i, rng);
    }
  }
  // Its youngest, still half furled, straight up out of the middle.
  for (const u of [-0.55, 0.1, 0.62]) feather(strokes, hx + 0.02 * u, hy + 0.03, Math.PI / 2 - (u > 0 ? 1 : -1) * 1.2, 1.5 - 0.35 * Math.abs(u), frond * rng.range(0.52, 0.66), 0.35, 0.6, 0.04 + 0.01 * u, rng);
  // Grass about its foot, where nobody mows.
  for (let i = 0; i < 26; i++) {
    const u = (i / 25) * 2 - 1;
    blade(strokes, u * 0.08, 0.004, rng.range(0.035, 0.08) * (1.15 - 0.5 * u * u), u * 0.6 + rng.range(-0.3, 0.3), 0.0065, rng.range(0.34, 0.6), 0.5 + 0.001 * i, rng);
  }
  return { clumps: [], limbs: [], strokes, crown: { x: hx, y: hy, rx: HALF, ry: 0.32 } };
}
