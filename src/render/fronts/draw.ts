import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';

/*
 * What every drawn thing of a platform shares (palette.ts, DRAWN): a shape laid down flat, its shade side with a hard
 * edge, one clear light, and a line of ink round it that is a deep version of its own colour.
 */

/** A colour `t` of the way to another. */
export function toward(a: number, b: number, t: number): number {
  let out = 0;
  for (const shift of [16, 8, 0]) {
    const [x, y] = [(a >> shift) & 255, (b >> shift) & 255];
    out |= Math.round(x + (y - x) * t) << shift;
  }
  return out;
}

/** The ink that bounds a colour. */
export const inkOf = (colour: number): number => toward(colour, DRAWN.ink, 0.68);
/** A colour in shade: cooler, and as clear. */
export const shadeOf = (colour: number): number => toward(colour, DRAWN.cool, 0.36);

/** A rounded box, lit from the upper left: its foot and its right in shade, `shade` wide, a line of light along its top, ink round it. */
export function panel(p: Print, x: number, y: number, w: number, h: number, r: number, [lit, shade, ink]: readonly [number, number, number], { side = 0, foot = 0, light = 0, line = 6 } = {}): void {
  p.rounded(x, y, w, h, r).fill(lit);
  p.inside(
    () => p.rounded(x, y, w, h, r),
    () => {
      if (side > 0) p.box(x + w - side, y, side, h, shade);
      if (foot > 0) p.box(x, y + h - foot, w, foot, shade);
      if (light > 0) p.box(x, y, w, light, DRAWN.white, 0.55);
    },
  );
  if (line > 0) p.rounded(x, y, w, h, r).stroke(ink, line);
}

/** Lines of print too small to read: words of a few lengths, in rows. */
export function smallPrint(p: Print, x: number, y: number, w: number, rows: number, pitch: number, colour: number, thick = pitch * 0.34, opacity = 0.75): void {
  const { random } = p;
  for (let row = 0; row < rows; row++) {
    const end = w * (row === rows - 1 ? 0.35 + 0.4 * random.next() : 0.86 + 0.14 * random.next());
    for (let at = 0; at < end; ) {
      const word = Math.min(w * (0.1 + 0.2 * random.next()), end - at);
      p.box(x + at, y + row * pitch, word, thick, colour, opacity);
      at += word + pitch * 0.45;
    }
  }
}
