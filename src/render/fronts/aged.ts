import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { toward } from './draw';
import { frontHeight } from './layout';
import type { Point } from './leaves';

/*
 * What has stood a long time by a country platform (millimetres): walls of boards the weather has turned grey, old paint on the slats of a
 * bench, and the turf of a green slope. Flat tones with hard edges, few and long, as the bark is drawn (bark.ts); none has an
 * end of its own, and a mesh takes any length of the boards.
 */

/** Boards in the old wood's cell, and slats in the old paint's, one over the other, their grain along the cell; and how long both cells are (mm). */
export const OLD_BOARDS = 4;
export const OLD_SLATS = 2;
export const OLD_LENGTH = 2560;

/** A long flat streak along the grain, pointed at both ends. */
function streak(p: Print, x: number, y: number, long: number, thick: number, colour: number, opacity = 1): void {
  const bow = p.random.range(-0.5, 0.5) * thick;
  p.curve([[x, y], [x + long * 0.3, y - thick / 2 + bow], [x + long * 0.7, y - thick / 2 + bow], [x + long, y], [x + long * 0.65, y + thick / 2 + bow], [x + long * 0.35, y + thick / 2 + bow]] as Point[]).fill(colour, opacity);
}

export function oldWood(p: Print): void {
  const [light, mid, shade, ink] = DRAWN.oldWood;
  const { random } = p;
  const high = frontHeight('oldWood') / OLD_BOARDS;
  for (let k = 0; k < OLD_BOARDS; k++) {
    const y = k * high;
    // Each its own tone.
    const own = toward(mid, k % 2 ? light : shade, [0.1, 0.3, 0.35, 0.12][k]!);
    p.box(-20, y, OLD_LENGTH + 40, high, own);
    for (let i = 0; i < 7; i++) streak(p, random.range(-300, OLD_LENGTH - 200), y + high * random.range(0.14, 0.86), random.range(400, 1300), random.range(10, 24), i % 3 === 0 ? toward(own, light, 0.7) : toward(own, shade, 0.7));
    // A knot or two, with the grain round it.
    for (let i = 0; i < 1 + (k % 2); i++) {
      const [x, ky] = [random.range(150, OLD_LENGTH - 150), y + high * random.range(0.35, 0.65)];
      p.oval(x, ky, 34, 15).fill(toward(own, shade, 0.8));
      p.oval(x, ky, 13, 7).fill(ink, 0.7);
    }
    // The light on its edge, and the dark between it and the next.
    p.box(-20, y + 8, OLD_LENGTH + 40, 7, light, 0.7);
    p.box(-20, y - 7, OLD_LENGTH + 40, 14, ink);
    for (const x of [90, OLD_LENGTH - 110]) p.oval(x, y + high * 0.5, 9).fill(ink, 0.6);
  }
  p.box(-20, high * OLD_BOARDS - 7, OLD_LENGTH + 40, 14, ink);
}

export function oldBlue(p: Print): void {
  const [light, shade, wood, ink] = DRAWN.oldBlue;
  const { random } = p;
  const high = frontHeight('oldBlue') / OLD_SLATS;
  for (let k = 0; k < OLD_SLATS; k++) {
    const y = k * high;
    p.box(-20, y, OLD_LENGTH + 40, high, toward(light, shade, 0.12 + 0.2 * k));
    for (let i = 0; i < 4; i++) streak(p, random.range(-200, OLD_LENGTH - 300), y + high * random.range(0.2, 0.8), random.range(500, 1100), random.range(14, 26), toward(light, shade, 0.6));
    // Worn through where people sit and lean, in the middle of it and at its ends.
    for (const [x, long, thick] of [[260, 330, 30], [1040, 420, 40], [1420, 230, 26], [2050, 300, 34]] as const) {
      streak(p, x + random.range(-90, 90), y + high * random.range(0.3, 0.75), long, thick, toward(wood, shade, 0.3));
      streak(p, x + random.range(-60, 100), y + high * random.range(0.35, 0.7), long * 0.7, thick * 0.6, wood);
    }
    p.box(-20, y + 8, OLD_LENGTH + 40, 8, DRAWN.white, 0.45);
    p.box(-20, y + high - 22, OLD_LENGTH + 40, 14, toward(shade, ink, 0.3));
    p.box(-20, y - 7, OLD_LENGTH + 40, 14, ink);
  }
  p.box(-20, high * OLD_SLATS - 7, OLD_LENGTH + 40, 14, ink);
}

/** Turf: tufts over one another up a slope, each row's tips in the light and its roots in the shade of the next. */
export function turf(p: Print): void {
  const [light, mid, shade, deep] = DRAWN.turf;
  const { random } = p;
  const [wide, high] = [1760, frontHeight('turf')];
  p.box(-20, -20, wide + 40, high + 40, mid);
  const rows = 7;
  for (let row = 0; row <= rows; row++) {
    const y = (row / rows) * high;
    for (let i = 0; i < 15; i++) {
      const x = ((i + random.range(0, 1)) / 15) * wide;
      const [w, h] = [random.range(60, 130), random.range(70, 150)];
      const colour = [shade, mid, light, mid, deep][Math.floor(random.next() * (row % 2 ? 4 : 5))]!;
      // A tuft: three or four blades out of one foot.
      const n = 3 + Math.floor(random.next() * 2);
      for (let b = 0; b < n; b++) {
        const t = (b / (n - 1)) * 2 - 1;
        const tip: Point = [x + t * w * random.range(0.6, 1), y - h * (1 - 0.35 * Math.abs(t)) * random.range(0.8, 1.1)];
        const foot = x + t * w * 0.22;
        p.curve([[foot - 13, y], [(foot + tip[0]) / 2 - 11, (y + tip[1]) / 2 - 8], tip, [(foot + tip[0]) / 2 + 11, (y + tip[1]) / 2 + 4], [foot + 13, y]]).fill(b % 2 ? colour : toward(colour, mid, 0.35), 0.9);
      }
    }
  }
}
