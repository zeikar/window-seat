// Points of the canvas and the pixels read there, for the tests that compare a frame with an effect
// against the same frame without it (e2e/bloom.spec.ts, e2e/withoutEffects.spec.ts).

export type Pixel = [number, number, number, number];
export type Point = readonly [number, number];

/** A grid of `nx` × `ny` points over a box of the canvas (fractions from the top left). */
export function grid(x0: number, x1: number, y0: number, y1: number, nx: number, ny = nx): Point[] {
  const points: Point[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) points.push([x0 + ((x1 - x0) * i) / (nx - 1), y0 + ((y1 - y0) * j) / (ny - 1)]);
  return points;
}

export const sum = ([r, g, b]: Pixel): number => r + g + b;
