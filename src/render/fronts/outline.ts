import type { Point } from './leaves';

/*
 * The outline a drawn plant is cut along: nothing in the station's mesh is see-through, so its mesh keeps to what the
 * painter draws (clumpMesh.ts), taken from the very shapes it is drawn of.
 */

/** Points across a plant (0–1 of its cell), how high it stands there and what is free under it (0–1 of its cell's height). */
export type Outline = readonly (readonly [x: number, top: number, foot: number])[];

/** How finely the shapes are looked at across. */
const COLUMNS = 270;
/** How much of its ink stands round a shape. */
const INK = 4;

/** Of points in a row, those needed to stay within `off` of all of them, both lines at once. */
function fewer(line: readonly (readonly [number, number, number])[], off: number): (readonly [number, number, number])[] {
  const kept = new Set([0, line.length - 1]);
  const look = (a: number, b: number): void => {
    const [from, to] = [line[a]!, line[b]!];
    let [worst, at] = [off, -1];
    for (let i = a + 1; i < b; i++) {
      const t = (i - a) / (b - a);
      for (const k of [1, 2] as const) {
        const by = Math.abs(line[i]![k] - (from[k] + (to[k] - from[k]) * t));
        if (by > worst) [worst, at] = [by, i];
      }
    }
    if (at < 0) return;
    kept.add(at);
    look(a, at);
    look(at, b);
  };
  look(0, line.length - 1);
  return [...kept].sort((a, b) => a - b).map((i) => line[i]!);
}

/**
 * The outline round shapes in a cell `wide` by `high`, within `off` (their units) of them: over all of them, and from
 * the soil up but where `soil` says that nothing stands on it, where it is under the lowest of them. `loop` for what goes on into its own copy.
 */
export function outlineOf(shapes: readonly (readonly Point[])[], wide: number, high: number, off: number, soil: (x: number) => boolean, loop = false): Outline {
  const tops = new Float64Array(COLUMNS + 1).fill(-1);
  const feet = new Float64Array(COLUMNS + 1).fill(Infinity);
  const step = wide / COLUMNS;
  for (const shape of shapes) {
    for (const shift of loop ? [-wide, 0, wide] : [0]) {
      shape.forEach(([ax, ay], i) => {
        const [bx, by] = shape[(i + 1) % shape.length]!;
        const [x0, x1] = [Math.min(ax, bx) + shift, Math.max(ax, bx) + shift];
        // Its ink stands out to the sides too: a column takes what lies within that of it.
        for (let k = Math.max(Math.ceil((x0 - INK) / step), 0); k <= Math.min(Math.floor((x1 + INK) / step), COLUMNS); k++) {
          const t = bx === ax ? 0 : Math.min(Math.max((k * step - shift - ax) / (bx - ax), 0), 1);
          const y = ay + (by - ay) * t;
          tops[k] = Math.max(tops[k]!, y + INK, bx === ax ? by + INK : 0);
          feet[k] = Math.min(feet[k]!, y - INK, bx === ax ? by - INK : Infinity);
        }
      });
    }
  }
  if (loop) tops[COLUMNS] = tops[0]!;
  const line: [number, number, number][] = [];
  for (let k = 0; k <= COLUMNS; k++) if (tops[k]! >= 0) line.push([k * step, Math.min(tops[k]!, high * 0.995), soil(k * step) ? 0 : Math.max(feet[k]!, 0)]);
  // Over the shapes and under them by half of what it may be off: a chord across a round head cuts none of it away.
  return fewer(line, off).map(([x, top, foot]) => [x / wide, Math.min((top + off * 0.5) / high, 0.995), Math.max(foot - off * 0.5, 0) / high]);
}
