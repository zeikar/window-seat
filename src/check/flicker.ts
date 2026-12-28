// What flickers, in numbers: frames drawn with the train moved on by the same hair each time. What only slides changes by nearly as
// much from each to the next; what blinks goes there and back. No Three.js and no DOM.

/** A pixel that goes there and back by this many of 255 levels blinks to the eye. */
export const BLINK_LEVELS = 8;

export interface Flicker {
  /** The mean of how far the pixels go there and back, in levels of 255. */
  readonly mean: number;
  /** The share of pixels (0–1) that ever do by {@link BLINK_LEVELS}. */
  readonly blinking: number;
  /** Each pixel's farthest there and back, in levels. */
  readonly most: Float32Array;
}

/** The brightness (0–255) of each pixel of RGBA bytes. */
export function lumas(rgba: ArrayLike<number>): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = 0.2126 * rgba[4 * i]! + 0.7152 * rgba[4 * i + 1]! + 0.0722 * rgba[4 * i + 2]!;
  return out;
}

/** Of three frames or more, all of a size, in the order drawn. */
export function flicker(frames: readonly Float32Array[]): Flicker {
  const most = new Float32Array(frames[0]?.length ?? 0);
  let sum = 0;
  for (let k = 1; k < frames.length - 1; k++) {
    const [a, b, c] = [frames[k - 1]!, frames[k]!, frames[k + 1]!];
    for (let i = 0; i < most.length; i++) {
      const back = Math.abs(a[i]! - 2 * b[i]! + c[i]!) / 2;
      sum += back;
      if (back > most[i]!) most[i] = back;
    }
  }
  const pixels = Math.max(1, most.length);
  return { mean: sum / pixels / Math.max(1, frames.length - 2), blinking: most.reduce((n, m) => n + (m >= BLINK_LEVELS ? 1 : 0), 0) / pixels, most };
}

/** The share of pixels (0–1) that differ at all between two frames of the very same view: none should. */
export function unlike(a: Float32Array, b: Float32Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n / Math.max(1, a.length);
}
