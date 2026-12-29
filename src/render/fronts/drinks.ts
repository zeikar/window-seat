import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { inkOf, toward } from './draw';

/*
 * The drinks in a machine's window (millimetres), each with the outline of its kind and a light side and a shaded
 * one, and labels of no maker's: scallops, a hill, a leaf, a fruit, a name.
 */

export const DRINK_KINDS = ['can', 'slim', 'bottle', 'flask', 'glass', 'carton'] as const;
export type DrinkKind = (typeof DRINK_KINDS)[number];

/** Each kind's width and height as they stand in the window. */
export const DRINK_MM: Readonly<Record<DrinkKind, readonly [width: number, height: number]>> = {
  can: [74, 134],
  slim: [58, 150],
  bottle: [72, 214],
  flask: [74, 164],
  glass: [58, 158],
  carton: [76, 150],
};

/** The outline of a kind, its foot's middle at the origin. */
function outline(p: Print, kind: DrinkKind): void {
  const [w, h] = DRINK_MM[kind];
  const r = w / 2;
  const { c } = p;
  const both = (points: readonly (readonly [x: number, y: number])[]): void => void p.corners([...points.map(([x, y]) => [-x, -y] as const), ...[...points].reverse().map(([x, y]) => [x, -y] as const)]);
  if (kind === 'can' || kind === 'slim') both([[r * 0.84, 0], [r, 7], [r, h - 16], [r * 0.82, h - 3], [r * 0.8, h]]);
  else if (kind === 'carton') both([[r, 0], [r, h - 34], [r * 0.72, h - 12], [r * 0.72, h]]);
  else {
    // A body, a shoulder, a neck and a cap over it.
    const [shoulder, neck, throat] = kind === 'bottle' ? [h * 0.68, h * 0.86, 0.36] : kind === 'flask' ? [h * 0.62, h * 0.84, 0.44] : [h * 0.46, h * 0.78, 0.36];
    c.beginPath();
    c.moveTo(-r * 0.86, 0);
    c.lineTo(-r, -8);
    c.lineTo(-r, -shoulder);
    c.quadraticCurveTo(-r, -(shoulder + (neck - shoulder) * 0.62), -r * throat, -neck);
    c.lineTo(-r * throat, -h);
    c.lineTo(r * throat, -h);
    c.lineTo(r * throat, -neck);
    c.quadraticCurveTo(r, -(shoulder + (neck - shoulder) * 0.62), r, -shoulder);
    c.lineTo(r, -8);
    c.lineTo(r * 0.86, 0);
    c.closePath();
  }
}

/** What is on a label, in a box `w` by `h` about its middle. */
function picture(p: Print, which: number, w: number, h: number, on: number, colour: number): void {
  const { c } = p;
  if (which === 0) {
    // Small round scallops in three rows over its lower half, each row half a step on from the last.
    const [r, pitch] = [w * 0.17, w * 0.34];
    c.beginPath();
    for (let row = 0; row < 3; row++) {
      const y = h * (0.12 + 0.15 * row);
      for (let i = -2; i <= 2; i++) {
        const x = (i + (row % 2) / 2) * pitch;
        c.moveTo(x + r, y);
        c.arc(x, y, r, 0, Math.PI, true);
      }
    }
    p.stroke(on, 4);
  } else if (which === 1) {
    // A hill with snow on it.
    p.corners([[-w * 0.6, h * 0.42], [0, -h * 0.34], [w * 0.6, h * 0.42]]).fill(on);
    p.corners([[-w * 0.17, -h * 0.12], [0, -h * 0.34], [w * 0.17, -h * 0.12], [w * 0.04, -h * 0.02], [-w * 0.06, -h * 0.05]]).fill(toward(colour, DRAWN.white, 0.7));
  } else if (which === 2) {
    // Two leaves.
    for (const s of [-1, 1]) p.at(s * w * 0.14, s * h * 0.04, s * 0.7, 1, () => p.oval(0, 0, w * 0.17, h * 0.3).fill(on));
  } else if (which === 3) {
    // A round fruit.
    p.oval(0, 0, Math.min(w * 0.36, h * 0.36)).fill(on);
    p.oval(-w * 0.1, -h * 0.1, w * 0.09, h * 0.09).fill(DRAWN.white, 0.7);
  } else {
    // A name down it.
    p.box(-w * 0.14, -h * 0.4, w * 0.28, h * 0.8, on);
    for (const at of [-0.27, -0.05, 0.17]) p.box(-w * 0.08, h * at, w * 0.16, h * 0.1, colour);
  }
}

/** The red label among the palette's: white lines across it would be a maker's, however they run, so it has a fruit for scallops. */
export const RED_LABEL = 3;

/** A drink with its foot's middle at (x, y): `colours` of the palette's, and what is in it where that shows. */
export function drink(p: Print, x: number, y: number, kind: DrinkKind, colours: number, picked: number): void {
  const look = colours % DRAWN.drinks.length === RED_LABEL && picked % 5 === 0 ? 3 : picked;
  const [w, h] = DRINK_MM[kind];
  const [label, on, cap] = DRAWN.drinks[colours % DRAWN.drinks.length]!;
  const [metal, metalShade] = DRAWN.tin;
  const r = w / 2;
  const clear = kind === 'bottle' || kind === 'flask' || kind === 'glass';
  const liquid = DRAWN.liquids[(colours + look) % DRAWN.liquids.length]!;
  p.at(x, y, 0, 1, () => {
    // Its shadow on the back of the case.
    p.at(9, 2, 0, 1, () => {
      outline(p, kind);
      p.fill(DRAWN.window.back[1], 0.9);
    });
    p.inside(
      () => outline(p, kind),
      () => {
        p.box(-r, -h, w, h, clear ? liquid : label);
        if (clear) {
          const [y0, y1] = kind === 'bottle' ? [h * 0.2, h * 0.62] : kind === 'flask' ? [h * 0.12, h * 0.6] : [h * 0.1, h * 0.38];
          p.box(-r, -y1, w, y1 - y0, label);
          p.at(0, -(y0 + y1) / 2, 0, 1, () => picture(p, look % 5, w, y1 - y0, on, label));
          p.box(-r, -y1, w, 5, on);
          p.box(-r, -h, w, h * 0.13, cap);
        } else if (kind === 'carton') {
          p.box(-r, -h, w, 34, toward(label, DRAWN.white, 0.45));
          p.box(-r, -h, w, 13, on);
          p.at(0, -h * 0.4, 0, 1, () => picture(p, look % 5, w, h * 0.56, on, label));
        } else {
          p.at(0, -h * 0.46, 0, 1, () => picture(p, look % 5, w, h * 0.62, on, label));
          p.box(-r, -h, w, 10, metal);
          p.box(-r, -6, w, 6, metal);
          p.box(r * 0.34, -h, w, 10, metalShade);
        }
        // The shade down its right side with a hard edge, and the light down its left.
        p.box(r * 0.36, -h, w, h, DRAWN.cool, 0.36);
        p.box(-r * 0.7, -h * (clear ? 0.66 : 0.88), w * 0.12, h * (clear ? 0.58 : 0.76), DRAWN.white, 0.72);
      },
    );
    outline(p, kind);
    p.stroke(inkOf(clear ? toward(label, liquid, 0.4) : label), 4.6);
  });
}
