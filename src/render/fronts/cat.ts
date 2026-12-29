import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { FRONT_CELLS, type FrontName } from './layout';

/*
 * A cat asleep on a bench (millimetres, 420 wide): a loaf of a back, its chin on its paws and its tail round them. Its
 * shapes are laid out here once, heights over the seat, for the painter to draw and the mesh to be cut along
 * (clumpMesh.ts), as the plants' are.
 */

type Point = readonly [number, number];

export const CAT_WIDTH = 420;
const HEIGHT = 210;

const BACK: readonly Point[] = [[22, 4], [12, 52], [28, 106], [72, 146], [132, 162], [198, 156], [252, 134], [292, 98], [304, 4]];
const HEAD = { x: 316, y: 80, rx: 65, ry: 54 } as const;
const EARS: readonly (readonly [Point, Point, Point])[] = [[[260, 98], [266, 168], [312, 130]], [[322, 130], [368, 166], [374, 96]]];
const PAWS = [[292, 17, 40, 14], [350, 15, 36, 13]] as const;
const TAIL: readonly Point[] = [[34, 52], [58, 26], [118, 17], [186, 17], [238, 24]];
const TAIL_THICK = 30;

const round = ([x, y, rx, ry]: readonly [number, number, number, number]): Point[] => Array.from({ length: 24 }, (_, i): Point => [x + rx * Math.cos((i / 12) * Math.PI), y + ry * Math.sin((i / 12) * Math.PI)]);
const SHAPES: readonly (readonly Point[])[] = [BACK, round([HEAD.x, HEAD.y, HEAD.rx, HEAD.ry]), ...EARS, ...PAWS.map(round)];

/** How high any of it stands at `x`. */
function topAt(x: number): number {
  let top = 0;
  for (const shape of SHAPES) {
    shape.forEach(([ax, ay], i) => {
      const [bx, by] = shape[(i + 1) % shape.length]!;
      if (ax !== bx && x >= Math.min(ax, bx) && x <= Math.max(ax, bx)) top = Math.max(top, ay + ((by - ay) * (x - ax)) / (bx - ax));
    });
  }
  return top;
}

/** The line of ink round it (mm). */
const INK = 5;
/** Where its outline turns: the tips of its ears, and evenly between. */
const TURNS = [6, 14, 28, 48, 72, 100, 132, 166, 198, 228, 252, 259, 267, 280, 296, 312, 324, 340, 356, 368, 376, 384, 391].sort((a, b) => a - b);
/** The outline it is cut along: points across it (0–1) and how high it stands there (0–1 of its cell). */
export const CAT_OUTLINE: readonly (readonly [x: number, y: number])[] = TURNS.map((x) => [x / CAT_WIDTH, (Math.max(topAt(x - 3), topAt(x), topAt(x + 3)) + INK) / HEIGHT]);

export const CATS = ['catGinger', 'catBlack', 'catWhite', 'catGrey'] as const satisfies readonly FrontName[];
export type CatName = (typeof CATS)[number];

export function cat(p: Print, name: CatName): void {
  const { coat: [lit, shade], ink, pale, mark } = DRAWN.cats[name];
  const [, , , , wide] = FRONT_CELLS[name];
  const { c } = p;
  const up = (points: readonly Point[]): Point[] => points.map(([x, y]) => [x, HEIGHT - y]);
  p.box(-10, -10, wide + 20, HEIGHT + 20, ink);

  // The back: in light along its top, in shade under a soft fold, and its marks over it.
  const back = (): Print => p.curve(up([...BACK, [160, -20]]));
  back().fill(lit);
  p.inside(back, () => {
    if (mark !== null) {
      for (const [x, turn, long] of [[58, -0.55, 40], [98, -0.3, 50], [142, -0.08, 54], [186, 0.12, 50], [228, 0.34, 42]] as const) {
        p.at(x, HEIGHT - topAt(x), turn, 1, () => p.corners([[-9, -12], [9, -12], [2, long], [-1, long]]).fill(mark));
      }
    }
    p.curve(up([[-20, 74], [40, 62], [96, 74], [150, 58], [214, 66], [262, 96], [320, 100], [320, -30], [-20, -30]])).fill(shade);
    // Its haunch, drawn up under it.
    p.curve(up([[112, 26], [128, 62], [104, 98], [66, 104], [40, 92]]), true).stroke(ink, 4.5, 0.75);
  });

  // Its breast in the shade of its head, down to the paws.
  p.corners(up([[262, 2], [262, 90], [381, 84], [387, 2]])).fill(shade);

  // The tail round its front, and a pale tip.
  p.curve(up(TAIL), true).stroke(ink, TAIL_THICK + 9);
  p.curve(up(TAIL), true).stroke(lit, TAIL_THICK);
  if (mark !== null) for (const [x, y] of [[64, 25], [108, 18], [152, 16]] as const) p.box(x, HEIGHT - y - TAIL_THICK / 2, 13, TAIL_THICK, mark);
  p.oval(232, HEIGHT - 23, 22, TAIL_THICK / 2, -0.1).fill(pale);
  p.curve(up(TAIL.map(([x, y]): Point => [x + 4, y - 11])), true).stroke(shade, 7, 0.8);

  // The head: its ears, its brow with their marks, and its cheeks.
  for (const [i, ear] of EARS.entries()) {
    p.corners(up(ear)).fill(lit);
    p.corners(up(ear)).stroke(ink, 5);
    const [mx, my] = [(ear[0][0] + ear[1][0] + ear[2][0]) / 3, (ear[0][1] + ear[1][1] + ear[2][1]) / 3];
    p.corners(up(ear.map(([x, y]): Point => [mx + (x - mx) * 0.55, my + (y - my) * 0.55 - 4]))).fill(DRAWN.cats.pink, i === 0 ? 1 : 0.8);
  }
  const { x, y, rx, ry } = HEAD;
  const [hx, hy] = [x, HEIGHT - y];
  const head = (): Print => p.oval(hx, hy, rx, ry);
  head().fill(lit);
  p.inside(head, () => {
    p.curve([[hx + 40, hy - 70], [hx + 46, hy - 10], [hx + 26, hy + 34], [hx - 50, hy + 40], [hx - 60, hy + 80], [hx + 90, hy + 80], [hx + 90, hy - 70]]).fill(shade);
    if (mark !== null) for (const at of [-20, 0, 20]) p.corners([[hx + at - 5, hy - 62], [hx + at + 5, hy - 62], [hx + at * 0.7, hy - 24]]).fill(mark);
    p.oval(hx + 2, hy + 27, 32, 23).fill(pale);
  });
  head().stroke(ink, 5);
  // Its eyes shut, its nose, and whiskers.
  for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(hx + s * 14, hy - 1);
    c.quadraticCurveTo(hx + s * 28, hy + 13, hx + s * 43, hy - 3);
    p.stroke(DRAWN.cats.line[name === 'catBlack' ? 1 : 0], 6);
    for (const dy of [0, 9]) p.corners([[hx + s * 36, hy + 20 + dy], [hx + s * 62, hy + 16 + dy * 1.6]], true).stroke(DRAWN.white, 2.5, 0.7);
  }
  p.corners([[hx - 7, hy + 14], [hx + 9, hy + 14], [hx + 1, hy + 22]]).fill(DRAWN.cats.pink);
  p.curve([[hx - 13, hy + 27], [hx - 6, hy + 32], [hx + 1, hy + 24], [hx + 8, hy + 32], [hx + 15, hy + 27]], true).stroke(ink, 3.5);

  // The paws it lies on.
  for (const [px, py, w, h] of PAWS) {
    p.oval(px, HEIGHT - py, w, h).fill(pale);
    p.oval(px, HEIGHT - py, w, h).stroke(ink, 5);
    for (const at of [0.35, 0.62]) p.corners([[px + w * at, HEIGHT - py + 2], [px + w * at, HEIGHT - py + 10]], true).stroke(ink, 3, 0.7);
  }
}
