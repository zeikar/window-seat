import { PYLON, TUNNEL_HILL_OUTER } from '../config';
import { hash01 } from '../sim/random';
import { landReachOver, openSea } from './coast';
import { featuresIn } from './line';
import { memoBySegment } from './memo';
import { biomePresent } from './villages';

/*
 * Power lines on lattice towers, far out (#127). Pure functions of (seed, world position).
 *
 * A run comes from behind the hills, passes the railway beyond the fields and goes off behind the
 * hills again, turning back at its nearest within a few towers, so it crosses the view at a slant, its
 * towers' arms are seen, and it never comes over the track. Both its ends lie behind a ridge (RIDGE_LAYERS), so no wire is seen to
 * end. At most one run lies in each PYLON.periodM of the line, whole inside it; none where the coast's
 * land ends along it, or where its nearest towers would stand by a tunnel's hill or in a river's valley.
 */

export interface Pylon {
  /** World distance along the line, and out from it (m). */
  x: number;
  lateral: number;
  height: number;
  /** The way its cross arms point, a unit vector over (x, lateral): square to the wires. */
  armX: number;
  armLateral: number;
}

const SALT_RUN = 0x12901;
const TRIES = 6;
const NONE: readonly Pylon[] = Object.freeze([]);

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

/** The towers of period `m`'s run, in order along the line; empty for none. */
const run = memoBySegment(6, (seed, m): readonly Pylon[] => {
  const r = (k: number): number => hash01(seed, m, SALT_RUN + k);
  if (r(0) >= PYLON.share) return NONE;
  const near = between(PYLON.nearM, r(1));
  const slopes = [between(PYLON.slope, r(2)), between(PYLON.slope, r(3))] as const;
  const reach = slopes.map((s) => Math.sqrt((PYLON.farM - near + PYLON.bendM) ** 2 - PYLON.bendM ** 2) / s) as [number, number];
  const height = between(PYLON.heightM, r(4));
  const room = PYLON.periodM - reach[0] - reach[1];
  if (room <= 0) return NONE;
  for (let t = 0; t < TRIES; t++) {
    const centre = m * PYLON.periodM + reach[0] + room * r(8 + t);
    // Where it comes nearest is between the hamlets, not behind one.
    if ([-350, 0, 350].some((d) => biomePresent(seed, 'village', centre + d))) continue;
    const x0 = centre - reach[0];
    const x1 = centre + reach[1];
    if (landReachOver(seed, x0, x1) < Infinity) continue;
    const lateral = (x: number): number => near - PYLON.bendM + Math.hypot(PYLON.bendM, (x - centre) * slopes[x < centre ? 0 : 1]);
    // How near it comes over a stretch: nearest of all where that holds its middle.
    const nearest = (a: number, b: number): number => (a <= centre && b >= centre ? near : Math.min(lateral(a), lateral(b)));
    // Clear of a tunnel's hill, and of the river, which runs out across the far plain.
    if (featuresIn(seed, x0, x1).some((f) => f.kind === 'bridge' && nearest(f.start, f.end) < 700)) continue;
    if (featuresIn(seed, x0, x1).some((f) => f.kind === 'tunnel' && nearest(f.start, f.end) < TUNNEL_HILL_OUTER + 160)) continue;
    // Towers evenly along the curve.
    const points: [number, number][] = [];
    const step = 10;
    let gone: number = PYLON.spacingM;
    let last: [number, number] | null = null;
    for (let x = x0; x <= x1; x += step) {
      const p: [number, number] = [x, lateral(x)];
      if (last) gone += Math.hypot(p[0] - last[0], p[1] - last[1]);
      last = p;
      if (gone < PYLON.spacingM) continue;
      gone = 0;
      points.push(p);
    }
    // The last of them as far out as the first, or it stood before the farther hills, and the wires were seen to end where the woods are low (#353).
    if (gone < PYLON.spacingM / 2) points.pop();
    points.push([x1, lateral(x1)]);
    // Nor any of them in the sea beyond a coast's capes.
    if (points.some(([x, l]) => l > (openSea(seed, x) ?? Infinity) - 40)) continue;
    const n = points.length;
    return Object.freeze(
      points.map(([x, l], i) => {
        const a = points[Math.max(i - 1, 0)] as [number, number];
        const b = points[Math.min(i + 1, n - 1)] as [number, number];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        return Object.freeze({ x, lateral: l, height: height * (0.95 + 0.1 * hash01(seed, m * 64 + i, SALT_RUN + 32)), armX: -(b[1] - a[1]) / len, armLateral: (b[0] - a[0]) / len });
      }),
    );
  }
  return NONE;
});

/** Every tower standing in [from, to) (world m) with the one its wires go on to, null for a run's last. */
export function pylonsIn(seed: number, from: number, to: number): { tower: Pylon; next: Pylon | null }[] {
  const out: { tower: Pylon; next: Pylon | null }[] = [];
  for (let m = Math.floor(from / PYLON.periodM); m * PYLON.periodM < to; m++) {
    const towers = run(seed, m);
    towers.forEach((tower, i) => {
      if (tower.x >= from && tower.x < to) out.push({ tower, next: towers[i + 1] ?? null });
    });
  }
  return out;
}
