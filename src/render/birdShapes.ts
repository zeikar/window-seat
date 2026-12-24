import { Color } from 'three';
import { BIRD_COLOURS } from '../palette';
import type { Species } from '../world/birds';

/*
 * The birds' shapes (#198): each a few dozen faces in its own colours, forward along +x, up +y, its
 * right wing out along +z, a standing one's feet at the origin, life size (m). What tells one from
 * another at the size of a thumbnail is its outline: an egret's neck and dagger bill, a kite's long
 * fingered wings and notched tail, a crow's broad ones, a swallow's sickles and streamers.
 *
 * A wing's points say how far out along it they lie (`span`, from its root; the left ones negative), and
 * render/birds.ts folds the wing there as it beats. Both faces of a wing are drawn, each with its own colour.
 */

export interface BirdShape {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly color: Float32Array;
  /** How far out along its wing each point lies (m), positive on the right, 0 on the body. */
  readonly span: Float32Array;
  readonly index: Uint16Array;
  /** How much the light comes through it from behind (0–1): white feathers in a low sun. */
  readonly thin: number;
  /** Where the wing leaves the body, and where it bends (m from the middle, and from the root). */
  readonly root: number;
  readonly elbow: number;
  /** How its wings are held gliding, up to the elbow and past it (rad). */
  readonly glide: readonly [inner: number, outer: number];
}

type P3 = readonly [number, number, number];

class ShapeWriter {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  private readonly span: number[] = [];
  private readonly index: number[] = [];

  /** `light`: how much its roundness is lit as if from above, 0 as it is. */
  constructor(private readonly light = 0) {}

  private vertex(p: P3, n: P3, hex: number, span = 0): number {
    const c = new Color(hex);
    this.position.push(...p);
    this.normal.push(...n);
    this.color.push(c.r, c.g, c.b);
    return this.span.push(span) - 1;
  }

  /**
   * A limb or a body in the upright plane: rings of `sides` about the points [x, y, half height, half
   * width], `z` beside the middle, closed to a point where a half height is 0. `paint` colours it by how far round to its back (1) or belly (−1), and by the ring.
   */
  tube(points: readonly (readonly [number, number, number, number])[], sides: number, paint: (up: number, ring: number) => number, z = 0): void {
    const first = this.position.length / 3;
    points.forEach(([x, y, h, w], k) => {
      const [a, b] = [points[Math.max(k - 1, 0)]!, points[Math.min(k + 1, points.length - 1)]!];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      // Square to its way, in the plane: its back.
      const [ux, uy] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
      for (let i = 0; i < sides; i++) {
        const t = ((i + 0.5) / sides) * Math.PI * 2;
        const [c, s] = [Math.cos(t), Math.sin(t)];
        const n = Math.hypot(c / Math.max(h, 0.01), s / Math.max(w, 0.01));
        const [nu, ns] = [c / Math.max(h, 0.01) / n, s / Math.max(w, 0.01) / n];
        // Its light falls from above more than its shape has it: white stays white, and shades below.
        const soft = 1 / Math.hypot(ux * nu, uy * nu + this.light, ns);
        this.vertex([x + ux * c * h, y + uy * c * h, z + s * w], [ux * nu * soft, (uy * nu + this.light) * soft, ns * soft], paint(c, k));
      }
    });
    for (let k = 0; k + 1 < points.length; k++) {
      for (let i = 0; i < sides; i++) {
        const [p, q] = [first + k * sides + i, first + k * sides + ((i + 1) % sides)];
        this.index.push(p, q + sides, p + sides, p, q, q + sides);
      }
    }
  }

  /** A flat piece seen from both sides: a fan over `points` ([x, y, z]), its upper and its under colour. For a wing, `root` is where z leaves the body. */
  sheet(points: readonly P3[], over: number, under: number, root: number | null = null): void {
    const [a, b, c] = points as [P3, P3, P3];
    const [ux, uz, vx, vz] = [b[0] - a[0], b[2] - a[2], c[0] - a[0], c[2] - a[2]];
    // Seen from above, which way round it was given.
    const up = uz * vx - ux * vz > 0;
    for (const s of [1, -1]) {
      const first = this.position.length / 3;
      const n = s * 0.97;
      for (const p of points) this.vertex(p, [0, n, 0.243 * Math.sign(p[2] || 1)], s > 0 ? over : under, root === null ? 0 : Math.sign(p[2]) * Math.max(Math.abs(p[2]) - root, 0));
      for (let i = 1; i + 1 < points.length; i++) this.index.push(first, first + (up === s > 0 ? i : i + 1), first + (up === s > 0 ? i + 1 : i));
    }
  }

  /** What `draw` writes, turned by `angle` about an upright axis at `x`. */
  turned(angle: number, x: number, draw: () => void): void {
    const first = this.position.length;
    draw();
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    for (const [of, at] of [[this.position, x], [this.normal, 0]] as const) {
      for (let i = first; i < of.length; i += 3) {
        const [px, pz] = [of[i]! - at, of[i + 2]!];
        of[i] = at + px * c - pz * s;
        of[i + 2] = px * s + pz * c;
      }
    }
  }

  /** A sheet and its image on the other side. */
  pair(points: readonly P3[], over: number, under: number, root: number | null = null): void {
    this.sheet(points, over, under, root);
    this.sheet(points.map(([x, y, z]): P3 => [x, y, -z]), over, under, root);
  }

  shape(root = 0, elbow = 1, glide: BirdShape['glide'] = [0, 0], thin = 0): BirdShape {
    return {
      position: new Float32Array(this.position), normal: new Float32Array(this.normal), color: new Float32Array(this.color), span: new Float32Array(this.span), index: new Uint16Array(this.index), thin, root, elbow, glide,
    };
  }
}

/** An egret standing: its neck up in an S, drawn in between its shoulders, or stretched low before it as it stalks. */
function egret(pose: number): BirdShape {
  const w = new ShapeWriter(0.8);
  const { body, bill, legs } = BIRD_COLOURS.egret;
  const white = (): number => body;
  // Long dark legs, one a little before the other.
  for (const [x, z] of [[0.03, 0.05], [-0.05, -0.05]] as const) w.tube([[x - 0.01, 0, 0.011, 0.011], [x + 0.02, 0.2, 0.012, 0.012], [x, 0.44, 0.017, 0.017]], 4, () => legs, z);
  w.tube([[-0.36, 0.38, 0, 0], [-0.26, 0.44, 0.055, 0.045], [-0.1, 0.51, 0.1, 0.085], [0.06, 0.55, 0.095, 0.08], [0.17, 0.6, 0.05, 0.045]], 7, white);
  const neck: readonly (readonly [number, number, number, number])[] =
    pose === 0
      ? [[0.13, 0.58, 0.05, 0.04], [0.24, 0.66, 0.034, 0.03], [0.24, 0.75, 0.026, 0.024], [0.17, 0.84, 0.025, 0.023], [0.16, 0.93, 0.025, 0.023], [0.2, 0.99, 0.03, 0.026], [0.27, 1.0, 0.026, 0.022]]
      : pose === 1
        ? [[0.1, 0.58, 0.06, 0.05], [0.19, 0.64, 0.05, 0.042], [0.14, 0.71, 0.04, 0.035], [0.19, 0.75, 0.034, 0.028], [0.26, 0.75, 0.026, 0.022]]
        : [[0.13, 0.57, 0.05, 0.04], [0.25, 0.63, 0.033, 0.029], [0.33, 0.72, 0.026, 0.023], [0.42, 0.74, 0.025, 0.022], [0.49, 0.69, 0.029, 0.025], [0.55, 0.65, 0.026, 0.022]];
  w.tube(neck, 6, white);
  const [hx, hy] = neck.at(-1)!;
  const down = pose === 2 ? -0.62 : -0.1;
  w.tube([[hx - 0.01, hy, 0.02, 0.016], [hx + 0.08, hy + 0.08 * down, 0.012, 0.01], [hx + 0.17, hy + 0.17 * down, 0, 0]], 4, () => bill);
  return w.shape(0, 1, [0, 0], 1);
}

/** How a crow holds itself on a wire: how upright (rad), how far its head stands out of its shoulders (m), and which way it looks (rad, 0 straight ahead). */
const CROW_POSES = [
  { tilt: 1.2, neck: 0.034, look: 0 },
  { tilt: 1.08, neck: 0.03, look: 0.9 },
  // Hunched: in the rain.
  { tilt: 1.12, neck: 0.006, look: 0.25 },
] as const;
export const HUNCHED = 2;

/** A crow on a wire: upright, its short bill level, its tail down behind the wire. */
function perchedCrow(pose: number): BirdShape {
  const w = new ShapeWriter();
  const { body, wing, bill } = BIRD_COLOURS.crow;
  const { tilt, neck, look } = CROW_POSES[pose]!;
  const hunched = pose === HUNCHED;
  const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
  // Along its body from the middle, which stands over its feet, and out from its back.
  const at = (u: number, h: number, ry: number, rz: number): readonly [number, number, number, number] => [0.02 + u * c - h * s, 0.13 + u * s + h * c, ry, rz];
  const stout = hunched ? 1.12 : 1;
  w.tube([at(-0.15, 0, 0.035, 0.04), at(-0.07, 0, 0.066 * stout, 0.066), at(0.04, 0, 0.078 * stout, 0.076), at(0.12, 0, 0.058 * stout, 0.056), at(0.165, 0.004, 0, 0)], 7, (up) => (up > 0.3 ? wing : body));
  const [nx, ny] = at(0.12, 0, 0, 0);
  const y = ny + neck;
  w.turned(look, nx + 0.01, () => {
    w.tube([[nx - 0.045, y - 0.045, 0, 0], [nx - 0.03, y - 0.024, 0.04, 0.042], [nx, y + 0.006, 0.05, 0.047], [nx + 0.036, y + 0.012, 0.037, 0.034], [nx + 0.056, y + 0.012, 0, 0]], 7, () => body);
    w.tube([[nx + 0.04, y + 0.008, 0.02, 0.015], [nx + 0.075, y + 0.006, 0.015, 0.01], [nx + 0.1, y, 0, 0]], 4, () => bill);
  });
  // The folded wings' tips over the tail.
  w.tube([at(-0.12, 0.012, 0.028, 0.045), at(-0.24, 0.008, 0.016, 0.034), at(-0.31, 0.004, 0.006, 0.03)], 4, () => wing);
  for (const z of [-0.03, 0.03]) w.sheet([[0, 0, z - 0.008], [0.015, 0.08, z - 0.008], [0.03, 0.08, z + 0.008], [0.015, 0, z + 0.008]], bill, bill);
  return w.shape();
}

/** A crow flying: broad wings with spread tips, a plain round tail. */
function flyingCrow(): BirdShape {
  const w = new ShapeWriter();
  const { body, wing, bill } = BIRD_COLOURS.crow;
  w.tube([[-0.2, 0, 0.03, 0.035], [-0.08, 0, 0.065, 0.065], [0.08, 0.005, 0.068, 0.065], [0.17, 0.02, 0.045, 0.042], [0.23, 0.02, 0.022, 0.02], [0.3, 0.01, 0, 0]], 6, (_, ring) => (ring > 3 ? bill : body));
  w.sheet([[-0.16, 0, -0.035], [-0.36, 0, -0.075], [-0.385, 0, 0], [-0.36, 0, 0.075], [-0.16, 0, 0.035]], wing, body);
  const root = 0.045;
  w.pair([[0.12, 0.015, root], [0.16, 0.015, 0.22], [-0.09, 0.015, 0.24], [-0.09, 0.015, root]], wing, body, root);
  w.pair([[0.16, 0.015, 0.22], [0.12, 0.015, 0.36], [-0.07, 0.015, 0.38], [-0.09, 0.015, 0.24]], wing, body, root);
  for (const [x0, x1, tx, tz] of [[0.12, 0.06, 0.03, 0.55], [0.07, 0.01, -0.04, 0.54], [0.02, -0.07, -0.11, 0.49]] as const) w.pair([[x0, 0.015, 0.36], [tx + 0.02, 0.015, tz], [tx - 0.02, 0.015, tz - 0.01], [x1, 0.015, 0.37]], wing, body, root);
  return w.shape(root, 0.18, [0.16, -0.02]);
}

/** A black kite: long wings bent at the wrist, their tips fingered, a pale patch under each, and a long tail notched at its end. */
function kite(): BirdShape {
  const w = new ShapeWriter();
  const { body, dark, patch, tail, bill } = BIRD_COLOURS.kite;
  w.tube([[-0.24, 0, 0.03, 0.035], [-0.08, 0, 0.07, 0.075], [0.1, 0.005, 0.072, 0.072], [0.2, 0.015, 0.05, 0.048], [0.26, 0.01, 0.022, 0.02], [0.3, -0.01, 0, 0]], 6, (_, ring) => (ring > 3 ? bill : body));
  // Its tail: spread a little, the outer feathers the longest.
  w.pair([[-0.18, 0, 0], [-0.44, 0, 0], [-0.52, 0, 0.13], [-0.2, 0, 0.035]], tail, body);
  const root = 0.05;
  w.pair([[0.14, 0.02, root], [0.2, 0.02, 0.38], [-0.05, 0.02, 0.4], [-0.1, 0.02, root]], body, body, root);
  w.pair([[0.2, 0.02, 0.38], [0.13, 0.02, 0.58], [-0.05, 0.02, 0.57], [-0.05, 0.02, 0.4]], body, patch, root);
  // The trailing edge, darker.
  w.pair([[-0.1, 0.02, root], [-0.05, 0.02, 0.4], [-0.05, 0.02, 0.57], [-0.11, 0.02, 0.54], [-0.13, 0.02, 0.38], [-0.16, 0.02, root]], dark, dark, root);
  for (const [x0, x1, tx, tz] of [[0.13, 0.08, 0.02, 0.86], [0.09, 0.04, -0.05, 0.87], [0.05, 0, -0.11, 0.83], [0.01, -0.05, -0.15, 0.75]] as const) w.pair([[x0, 0.02, 0.575], [tx + 0.022, 0.02, tz], [tx - 0.022, 0.02, tz - 0.012], [x1, 0.02, 0.572]], dark, dark, root);
  return w.shape(root, 0.34, [0.13, -0.09]);
}

/** A swallow: a small dart of a body, wings like sickles, two long streamers for a tail. */
function swallow(): BirdShape {
  const w = new ShapeWriter();
  const { back, belly, throat, wing } = BIRD_COLOURS.swallow;
  w.tube([[-0.08, 0, 0.01, 0.012], [-0.03, 0, 0.02, 0.022], [0.03, 0, 0.022, 0.022], [0.06, 0.004, 0.016, 0.016], [0.085, 0.002, 0, 0]], 6, (up, ring) => (up > -0.1 ? back : ring > 2 ? throat : belly));
  w.pair([[-0.06, 0, 0], [-0.09, 0, 0.006], [-0.185, 0, 0.042], [-0.1, 0, 0.022], [-0.065, 0, 0.01]], back, belly);
  const root = 0.012;
  w.pair([[0.045, 0.006, root], [0.06, 0.006, 0.06], [0.012, 0.006, 0.07], [-0.02, 0.006, root]], back, belly, root);
  w.pair([[0.06, 0.006, 0.06], [0.03, 0.006, 0.115], [-0.075, 0.006, 0.17], [0.012, 0.006, 0.07]], wing, wing, root);
  return w.shape(root, 0.055, [0.2, -0.12]);
}

export type BirdShapes = Readonly<Record<Species, readonly BirdShape[]>> & { readonly flying: BirdShape };

/** Every shape, by species and pose; a crow in flight apart. */
export function birdShapes(): BirdShapes {
  return { egret: [egret(0), egret(1), egret(2)], crow: [perchedCrow(0), perchedCrow(1), perchedCrow(HUNCHED)], kite: [kite()], swallow: [swallow()], flying: flyingCrow() };
}
