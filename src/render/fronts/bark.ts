import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { toward } from './draw';
import { frontHeight } from './layout';
import type { Point } from './leaves';

/*
 * An old tree's bark (millimetres of its girth), as the backgrounds of hand-painted films have it: a few flat tones in long runs up
 * the trunk, light and shade laid beside one another with hard edges, fissures that waver up it and part and meet, and moss here
 * and there. The trunk's sides show it mirrored, and each length of it upside down after the last (render/greatTreeMesh.ts), so
 * nothing in it has a right way up and its edges need not meet others.
 */

const WIDE = 1000;
const HIGH = frontHeight('bark');

export function bark(p: Print): void {
  const [light, mid, shade, ink, moss] = DRAWN.bark;
  const { random } = p;
  p.box(-20, -20, WIDE + 40, HIGH + 40, mid);
  /** A long run of one tone from `y`, wavering, thin at both ends. */
  const run = (x: number, y: number, long: number, w: number, colour: number, opacity = 1): void => {
    const [phase, sway] = [random.range(0, 6.28), random.range(8, 20)];
    const middle = (t: number): number => x + sway * Math.sin(phase + t * 5);
    const side = (u: number): Point[] => [0, 0.15, 0.32, 0.5, 0.68, 0.85, 1].map((t): Point => [middle(t) + u * w * Math.sin(Math.PI * Math.min(Math.max(t, 0.04), 0.96)) ** 0.7 * random.range(0.75, 1.2), y + t * long]);
    p.curve([...side(-0.5), ...side(0.5).reverse()]).fill(colour, opacity);
  };
  // Broad masses first, then narrower: the trunk's hollows, and what stands out of them to the light.
  for (let i = 0; i < 9; i++) run((i + random.range(0.2, 0.8)) * (WIDE / 9), random.range(-300, 400), random.range(600, 1000), random.range(50, 90), shade);
  for (let i = 0; i < 26; i++) run(random.range(0, WIDE), random.range(-250, HIGH - 100), random.range(260, 640), random.range(22, 48), i % 2 ? toward(mid, light, 0.55) : toward(mid, shade, 0.55));
  for (let i = 0; i < 16; i++) run((i + random.range(0, 1)) * (WIDE / 16), random.range(-200, HIGH - 150), random.range(240, 520), random.range(16, 34), light);
  for (let i = 0; i < 4; i++) {
    const [x, y] = [random.range(0, WIDE), random.range(0, HIGH)];
    for (let k = 0; k < 4; k++) run(x + random.range(-50, 50), y + random.range(-60, 60), random.range(90, 200), random.range(28, 54), k % 2 ? moss : toward(moss, shade, 0.4), 0.85);
  }
  // The fissures: a few that go far, and short ones that leave them aslant.
  for (let i = 0; i < 13; i++) {
    const x = (i + random.range(0.1, 0.9)) * (WIDE / 13);
    const y = random.range(-250, HIGH - 200);
    run(x, y, random.range(420, 900), random.range(9, 17), ink, 0.85);
    const at = y + random.range(100, 350);
    const way = random.next() < 0.5 ? -1 : 1;
    p.curve([[x, at], [x + way * 16, at + 40], [x + way * 24, at + 110]], true).stroke(ink, 7, 0.7);
  }
}
