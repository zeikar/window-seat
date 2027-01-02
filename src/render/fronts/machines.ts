import { DRAWN } from '../../palette';
import type { Print, Words } from '../posters/print';
import { inkOf, panel, shadeOf, smallPrint, toward } from './draw';
import { drink, DRINK_MM, type DrinkKind } from './drinks';

/*
 * The fronts of the vending machines (millimetres, 900 by 1800): no maker's, three makes of them. A lit head, a window
 * of drinks over their tags and buttons, the plate of the coins, notes and cards, a picture, and the flap they fall behind.
 */

export const MACHINE_WIDTH = 900;
export const MACHINE_HEIGHT = 1800;
export type MachineMake = keyof typeof DRAWN.machines;

/** A box: x, y, width, height. */
export type Box = readonly [number, number, number, number];

interface MachineLook {
  /** The window: what is behind the glass, set back into the front (stationMesh.ts), and its rows. */
  readonly window: Box;
  readonly rows: readonly (readonly DrinkKind[])[];
  readonly head: Box;
  readonly name: Words;
  readonly payment: Box;
  readonly poster: Box;
  readonly picture: 'sea' | 'lemon' | 'hill';
  readonly flap: Box;
}

/** What the blue machine has of its season: the word and the picture on its front, drawn in the box given, and whether its lowest row is sold warm. */
export interface MachineSeason {
  readonly word: string;
  readonly picture: (p: Print, box: Box) => void;
  readonly warm: boolean;
}

const B = 'bottle';
const C = 'can';
const S = 'slim';
const F = 'flask';
const G = 'glass';
const T = 'carton';

export const MACHINES: Readonly<Record<MachineMake, MachineLook>> = {
  blue: {
    head: [0, 0, 900, 150],
    name: 'つめた〜い',
    window: [48, 178, 804, 822],
    rows: [[B, B, B, F, F, B, B, B], [S, S, C, C, C, S, S, S, S], [C, C, G, G, T, T, F, F]],
    payment: [560, 1066, 292, 372],
    poster: [48, 1066, 476, 372],
    picture: 'sea',
    flap: [104, 1510, 560, 172],
  },
  red: {
    head: [0, 0, 900, 190],
    name: 'のみもの',
    window: [44, 214, 596, 1016],
    rows: [[B, B, B, B, B, B], [F, F, S, S, S, G], [C, C, C, S, S, C], [T, T, G, G, C, C]],
    payment: [672, 214, 190, 780],
    poster: [672, 1030, 190, 200],
    picture: 'lemon',
    flap: [90, 1392, 720, 210],
  },
  green: {
    head: [0, 1034, 900, 96],
    name: 'つめた〜い',
    window: [40, 52, 820, 952],
    rows: [[B, B, F, F, B, B, B], [T, T, G, G, F, F, F], [C, C, C, S, S, S, C, C]],
    payment: [40, 1170, 340, 300],
    poster: [416, 1170, 444, 300],
    picture: 'hill',
    flap: [300, 1512, 540, 160],
  },
};

/** A shelf's front edge with the tags and buttons on it, and the room over a drink. */
const RAIL = 68;
const HEADROOM = 32;
/** The case's own side walls, either end of a row (mm): with the glass standing as far back as it does (stationMesh.ts), what the frame hides from beside it. */
export const CASE_SIDE = 32;
/** How far in from the cell's edges the body's own line runs. */
const RIM = 5;

/** The machine's front, all of it. */
export function machine(p: Print, make: MachineMake, season: MachineSeason = SUMMER_MACHINE): void {
  const look = MACHINES[make];
  const { body, trim } = DRAWN.machines[make];
  const [lit, shade, ink] = body;
  p.box(-20, -20, MACHINE_WIDTH + 40, MACHINE_HEIGHT + 40, lit);
  // The far side of the front turns from the light, and its foot stands in the platform's shade.
  p.box(872, 0, 60, MACHINE_HEIGHT + 20, shade);
  p.box(-20, 1716, 940, 120, shade);
  p.box(12, 0, 7, 1700, DRAWN.white, make === 'green' ? 0.9 : 0.45);
  head(p, make, look);
  window(p, look, make === 'blue' && season.warm);
  payment(p, look.payment, make);
  poster(p, look, season);
  flap(p, look.flap, make);
  // Its foot: the vent's louvres, and the lock of its door.
  for (let i = 0; i < 5; i++) p.box(make === 'green' ? 70 : 560, 1732 + i * 11, 250, 5, ink, 0.75);
  p.oval(make === 'green' ? 120 : 780, 1660, 17).fill(DRAWN.payment.steel[0]);
  p.oval(make === 'green' ? 120 : 780, 1660, 17).stroke(ink, 5);
  p.box((make === 'green' ? 120 : 780) - 2, 1650, 5, 20, ink);
  // The door's seam, and the front's own edge: thicker where it is in shade.
  p.box(0, 1702, 900, 5, ink, 0.8);
  p.box(0, 1707, 900, 5, trim, 0.4);
  p.box(-20, -20, 20 + RIM, 1860, ink);
  p.box(-20, -20, 940, 20 + RIM, ink, 0.85);
  p.box(900 - RIM * 1.6, -20, 40, 1860, ink);
  p.box(-20, 1800 - RIM * 1.6, 940, 40, ink);
}

/** The lit sign over the window: what it sells, and at its right end a pattern of the machine's own: scallops, bars, or leaves. */
function head(p: Print, make: MachineMake, { head: [x, y, w, h], name }: MachineLook): void {
  const { head: [ground, on], body } = DRAWN.machines[make];
  p.box(x, y, w, h, ground);
  p.inside(
    () => p.corners([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]),
    () => {
      p.box(x, y, w, h * 0.09, DRAWN.white, 0.5);
      p.box(x, y + h * 0.9, w, h * 0.1, DRAWN.cool, 0.3);
      if (make === 'red') {
        p.box(x, y + h * 0.78, w, h * 0.3, on);
        for (const i of [0, 1, 2]) p.box(x + w - 190 + i * 52, y + h * 0.16, 26, h * 0.48, on);
      } else if (make === 'blue') {
        // Rows of round scales, each filled half-way in, whole at both sides.
        for (let row = 0; row < 3; row++) {
          for (let i = 0; i < 6 - (row % 2); i++) {
            const [cx, cy, r] = [x + w - 350 + (i + (row % 2) / 2) * 56, y + h * (0.46 + 0.26 * row), 26];
            for (const [by, colour] of [[r, ground], [r - 3, on], [r - 11, ground], [r - 18, on]] as const) p.oval(cx, cy, by).fill(colour);
          }
        }
      } else {
        // A sprig lying along it: leaves in pairs.
        p.box(x + w - 330, y + h * 0.5 - 2, 280, 5, on);
        for (let i = 0; i < 5; i++) for (const s of [-1, 1]) p.at(x + w - 300 + i * 52, y + h * 0.5 + s * 17, s * 0.75, 1, () => p.oval(0, 0, 22, 9).fill(on));
      }
    },
  );
  p.line(name, x + 44, y + h * 0.7, { face: 'gothic', size: h * 0.56, weight: 800, ink: on, tight: 0.6, fit: w * 0.46 });
  p.box(x, y + h - 3, w, 7, body[2]);
  if (y > 0) p.box(x, y - 3, w, 7, body[2]);
}

/** The window: rows of drinks on shelves, each row's shadow at its back from the shelf over it, tags and buttons under them, and the glass's light across it all. */
function window(p: Print, { window: [x, y, w, h], rows }: MachineLook, warm: boolean): void {
  const { back, shelf, frame } = DRAWN.window;
  const { random } = p;
  p.box(x - 16, y - 16, w + 32, h + 32, frame[0]);
  p.box(x - 16, y - 16, w + 32, 8, frame[1]);
  p.box(x, y, w, h, back[0]);
  p.inside(
    () => p.corners([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]),
    () => {
      // Each row as tall as its tallest, all of them drawn to the size that fills the window.
      const tall = rows.map((kinds) => Math.max(...kinds.map((kind) => DRINK_MM[kind][1])));
      const size = (h - rows.length * (RAIL + HEADROOM)) / tall.reduce((sum, t) => sum + t, 0);
      let top = y;
      rows.forEach((kinds, i) => {
        const row = tall[i]! * size + RAIL + HEADROOM;
        const board = top + row - RAIL;
        // The case's own shade: under the shelf over it, and on its side walls.
        p.box(x, top, w, 30, back[1]);
        for (const [sx, edge] of [[x, x + CASE_SIDE - 6], [x + w - CASE_SIDE + 4, x + w - CASE_SIDE + 4]] as const) {
          p.box(sx, top, CASE_SIDE - 4, row, back[1]);
          p.box(edge, top, 3, row, frame[0], 0.5);
        }
        p.box(x, board - 20, w, 20, back[1], 0.55);
        const pitch = (w - 2 * CASE_SIDE) / kinds.length;
        let colours = Math.floor(random.next() * 11);
        let look = 0;
        kinds.forEach((kind, k) => {
          // The same drink stands twice side by side as often as not.
          if (k === 0 || kind !== kinds[k - 1] || random.next() < 0.55) {
            colours += 1 + Math.floor(random.next() * 3);
            look = Math.floor(random.next() * 5);
          }
          p.at(x + CASE_SIDE + pitch * (k + 0.5), board - 5, 0, Math.min(size, 1.08), () => drink(p, 0, 0, kind, colours, look));
        });
        // The shelf's front edge, and on it the strip of what is cold, the prices and the buttons.
        p.box(x, board, w, RAIL, shelf[0]);
        p.box(x, board + RAIL - 8, w, 8, shelf[1]);
        const said = i % 2 === 0;
        const hot = warm && i === rows.length - 1;
        const strip = hot ? DRAWN.tag.warm : DRAWN.tag.cold;
        if (said) p.box(x + CASE_SIDE, board + 6, w - 2 * CASE_SIDE, 19, strip);
        p.box(x, board - 3, w, 5, frame[0]);
        const { tag } = DRAWN;
        kinds.forEach((_, k) => {
          const middle = x + CASE_SIDE + pitch * (k + 0.5);
          const wide = Math.min(pitch * 0.84, 92);
          if (!said) p.box(middle - wide / 2, board + 7, wide, 17, strip);
          const price = kinds[k] === 'bottle' ? '160' : kinds[k] === 'flask' || kinds[k] === 'glass' ? '130' : '120';
          p.box(middle - wide / 2, board + 24, wide * 0.56, 34, tag.card);
          p.line(price, middle - wide * 0.22, board + 51, { face: 'gothic', size: 27, weight: 800, ink: tag.ink, align: 'centre', fit: wide * 0.52 });
          const out = random.next() < 0.05;
          const bx = middle + wide * 0.08;
          p.rounded(bx, board + 27, wide * 0.42, 28, 9).fill(out ? tag.soldOut : tag.button[0]);
          p.box(bx + 5, board + 45, wide * 0.42 - 10, 8, tag.button[1], out ? 0 : 1);
          p.rounded(bx, board + 27, wide * 0.42, 28, 9).stroke(inkOf(tag.button[1]), 4);
        });
        if (said) for (const share of [0.2, 0.75]) p.line(hot ? 'あたたか〜い' : 'つめた〜い', x + w * share, board + 22, { face: 'gothic', size: 19, weight: 800, ink: tag.coldInk, tight: 0.5, align: 'centre' });
        top += row;
      });
      // The glass: two bands of light down across it, hard-edged and thin enough to see through.
      const band = (from: number, wide: number, opacity: number): void => p.corners([[x + w * from, y], [x + w * (from + wide), y], [x + w * (from + wide) - h * 0.36, y + h], [x + w * from - h * 0.36, y + h]]).fill(DRAWN.white, opacity);
      band(0.72, 0.2, 0.2);
      band(0.97, 0.05, 0.26);
    },
  );
  p.corners([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]).stroke(frame[1], 6);
  p.box(x - 16, y + h + 8, w + 32, 8, toward(frame[0], DRAWN.white, 0.4));
}

/** The plate of the money: a slot for coins and its lever, notes, the figures of what is in it, a pad for cards, and the cup of the change. */
function payment(p: Print, [x, y, w, h]: Box, make: MachineMake): void {
  const { plate, slot, figures, pad, steel, note } = DRAWN.payment;
  const { body } = DRAWN.machines[make];
  const ink = inkOf(plate[1]);
  panel(p, x, y, w, h, 16, [plate[0], plate[1], body[2]], { side: 14, foot: 14, line: 7 });
  p.box(x + 10, y + 5, w - 24, 5, DRAWN.white, 0.4);
  const tall = h > w * 1.6;
  // Places on it, as shares of a plate `cols` wide: one column where it is tall, two where it is not.
  const cell = (i: number): Box => (tall ? [x + 22, y + 24 + i * ((h - 40) / 5), w - 48, (h - 40) / 5 - 18] : [x + 20 + (i % 2) * (w / 2 - 6), y + 22 + Math.floor(i / 2) * ((h - 30) / 3), w / 2 - 34, (h - 30) / 3 - 16]);
  // The figures.
  const [dx, dy, dw, dh] = cell(0);
  p.rounded(dx, dy, dw, Math.min(dh, 78), 6).fill(slot);
  p.line('120', dx + dw - 12, dy + Math.min(dh, 78) * 0.78, { face: 'gothic', size: Math.min(dh, 78) * 0.8, weight: 700, ink: figures, align: 'right', fit: dw - 20 });
  p.rounded(dx, dy, dw, Math.min(dh, 78), 6).stroke(steel[1], 4);
  // The coins: a steel round with its slot upright, and the lever that gives them back.
  const [cx, cy, cw, ch] = cell(1);
  const r = Math.min(cw, ch) * 0.42;
  p.oval(cx + r + 2, cy + ch * 0.5, r).fill(steel[0]);
  p.inside(() => p.oval(cx + r + 2, cy + ch * 0.5, r), () => p.box(cx + r * 1.3, cy, r * 2, ch, steel[1]));
  p.oval(cx + r + 2, cy + ch * 0.5, r).stroke(ink, 5);
  p.box(cx + r - 4, cy + ch * 0.5 - r * 0.62, 11, r * 1.24, slot);
  p.rounded(cx + cw - 30, cy + ch * 0.2, 26, ch * 0.56, 8).fill(steel[0]);
  p.box(cx + cw - 13, cy + ch * 0.24, 9, ch * 0.48, steel[1]);
  p.rounded(cx + cw - 30, cy + ch * 0.2, 26, ch * 0.56, 8).stroke(ink, 4.5);
  // The notes: a lip with a slot along it and its green arrow.
  const [nx, ny, nw, nh] = cell(2);
  panel(p, nx, ny + nh * 0.1, nw, nh * 0.7, 8, [steel[0], steel[1], ink], { foot: nh * 0.2, line: 5 });
  p.box(nx + 12, ny + nh * 0.36, nw - 24, 12, slot);
  p.corners([[nx + nw / 2 - 13, ny + nh * 0.3], [nx + nw / 2, ny + nh * 0.14], [nx + nw / 2 + 13, ny + nh * 0.3]]).fill(note);
  // The pad for cards, with waves on it.
  const [px, py, pw, ph] = cell(3);
  const side = Math.min(pw, ph);
  p.rounded(px + (pw - side) / 2, py, side, side * 0.96, 12).fill(pad[0]);
  p.inside(() => p.rounded(px + (pw - side) / 2, py, side, side * 0.96, 12), () => p.corners([[px, py + side], [px + pw, py + side], [px + pw, py + side * 0.2]]).fill(shadeOf(pad[0])));
  p.rounded(px + (pw - side) / 2, py, side, side * 0.96, 12).stroke(pad[1], 6);
  for (const at of [0.14, 0.26, 0.38]) p.oval(px + pw / 2 - side * 0.14, py + side * 0.5, side * at, side * at, 0, -0.9, 0.9).stroke(pad[1], 6);
  // What is said about it, and the cup the change falls into.
  const [sx, sy, sw, sh] = cell(4);
  const [ux, uy, uw, uh] = tall ? [sx, sy + sh * 0.3, sw, sh * 0.62] : cell(5);
  if (!tall) smallPrint(p, sx, sy + 8, sw, 4, 17, steel[0], 6, 0.8);
  panel(p, ux, uy, uw, uh, 10, [slot, slot, ink], { line: 5 });
  p.inside(() => p.rounded(ux, uy, uw, uh, 10), () => p.corners([[ux, uy + uh], [ux + uw, uy + uh], [ux + uw * 0.86, uy + uh * 0.6], [ux + uw * 0.14, uy + uh * 0.6]]).fill(steel[1]));
  p.box(ux - 3, uy + uh - 5, uw + 6, 9, steel[0]);
}

/** A summer's sea, and a beach before it. */
const SUMMER_MACHINE: MachineSeason = {
  word: '夏',
  warm: false,
  picture: (p, [x, y, w, h]) => {
    const k = DRAWN.poster;
    const { c } = p;
    p.box(x, y + h * 0.56, w, h * 0.5, k.sea);
    for (let i = 0; i < 9; i++) p.box(x + w * ((i * 0.37) % 0.9), y + h * (0.6 + 0.032 * i), w * 0.14, 5, k.foam, 0.65);
    c.beginPath();
    c.moveTo(x, y + h * 0.86);
    c.bezierCurveTo(x + w * 0.3, y + h * 0.72, x + w * 0.6, y + h * 0.98, x + w, y + h * 0.82);
    c.lineTo(x + w, y + h);
    c.lineTo(x, y + h);
    p.fill(k.foam);
  },
};

/** The picture pasted on its front. */
function poster(p: Print, { poster: [x, y, w, h], picture }: MachineLook, season: MachineSeason): void {
  const k = DRAWN.poster;
  p.inside(
    () => p.rounded(x, y, w, h, 10),
    () => {
      if (picture === 'lemon') {
        p.box(x, y, w, h, k.foam);
        p.box(x, y + h * 0.72, w, h * 0.3, k.lemon[0]);
        const [mx, my, r] = [x + w * 0.5, y + h * 0.4, Math.min(w, h) * 0.32];
        p.at(mx, my, -0.4, 1, () => {
          p.oval(0, 0, r, r * 0.8).fill(k.lemon[0]);
          p.inside(() => p.oval(0, 0, r, r * 0.8), () => p.oval(-r * 0.24, -r * 0.24, r, r * 0.84).fill(k.lemon[0]));
          p.inside(() => p.oval(0, 0, r, r * 0.8), () => p.box(-r, r * 0.24, r * 2, r, k.lemon[1]));
          p.oval(0, 0, r, r * 0.8).stroke(k.lemon[1], 7);
          p.oval(-r * 0.34, -r * 0.3, r * 0.2, r * 0.12).fill(k.foam);
        });
        p.at(mx + r * 0.7, my - r * 0.8, 0.5, 1, () => p.oval(0, 0, r * 0.5, r * 0.2).fill(k.leaf));
        smallPrint(p, x + w * 0.14, y + h * 0.8, w * 0.72, 2, h * 0.09, k.ink);
        return;
      }
      p.box(x, y, w, h, p.down(y, y + h * 0.7, k.sky[0], k.sky[1]));
      // A heaped cloud, flat-footed.
      const cloud = (cx: number, foot: number, s: number): void => {
        for (const [dx, dy, r] of [[-0.62, 0.16, 0.26], [-0.24, 0.42, 0.36], [0.22, 0.32, 0.32], [0.6, 0.14, 0.22]] as const) p.oval(cx + dx * s, foot - dy * s, r * s).fill(k.foam);
        p.box(cx - s * 0.84, foot - s * 0.2, s * 1.66, s * 0.2, k.foam);
        p.box(cx - s * 0.84, foot - s * 0.09, s * 1.66, s * 0.09, shadeOf(k.sky[1]), 0.6);
      };
      cloud(x + w * 0.68, y + h * 0.56, w * 0.24);
      if (picture === 'sea') season.picture(p, [x, y, w, h]);
      else {
        p.ridge([[x - 10, y + h * 0.62], [x + w * 0.2, y + h * 0.4], [x + w * 0.46, y + h * 0.62], [x + w * 0.74, y + h * 0.5], [x + w + 10, y + h * 0.64]], y + h, k.hill[1]);
        p.ridge([[x - 10, y + h * 0.78], [x + w * 0.34, y + h * 0.66], [x + w * 0.7, y + h * 0.8], [x + w + 10, y + h * 0.7]], y + h, k.hill[0]);
        p.box(x, y + h * 0.86, w, h * 0.2, k.lemon[0]);
      }
      // A bottle standing before it, in the light.
      p.at(x + w * 0.2, y + h * 0.95, 0.06, Math.min(w, h) / 270, () => drink(p, 0, 0, 'bottle', picture === 'sea' ? 1 : 0, picture === 'sea' ? 0 : 2));
      p.line(picture === 'sea' ? season.word : '泉の水', x + w * (picture === 'sea' ? 0.42 : 0.38), y + h * 0.34, { face: 'mincho', size: h * (picture === 'sea' ? 0.3 : 0.2), ink: k.foam, edge: [k.ink, 5], fit: w * 0.56 });
    },
  );
  p.rounded(x, y, w, h, 10).stroke(inkOf(k.sea), 6);
}

/** The flap: its lid in the light at the top and dark behind, a lip under it. */
function flap(p: Print, [x, y, w, h]: Box, make: MachineMake): void {
  const [lit, shade, dark] = DRAWN.flap;
  const { body } = DRAWN.machines[make];
  // The recess it hangs in, its upper edge's shadow over it.
  p.rounded(x - 16, y - 16, w + 32, h + 34, 18).fill(body[1]);
  p.rounded(x - 16, y - 16, w + 32, h + 34, 18).stroke(body[2], 6);
  p.rounded(x, y, w, h, 12).fill(dark);
  p.inside(
    () => p.rounded(x, y, w, h, 12),
    () => {
      // Clear plastic, a grey light on it, seen from above: it leans in at its foot.
      p.corners([[x, y + h * 0.2], [x + w, y + h * 0.2], [x + w - 16, y + h * 0.84], [x + 16, y + h * 0.84]]).fill(shade);
      p.corners([[x, y + h * 0.2], [x + w * 0.52, y + h * 0.2], [x + w * 0.4, y + h * 0.84], [x + 16, y + h * 0.84]]).fill(lit);
      p.corners([[x + w * 0.62, y + h * 0.2], [x + w * 0.7, y + h * 0.2], [x + w * 0.6, y + h * 0.84], [x + w * 0.52, y + h * 0.84]]).fill(lit, 0.8);
      p.box(x + 16, y + h * 0.8, w - 32, 6, DRAWN.white, 0.55);
      p.box(x + 30, y + h * 0.26, w * 0.4, 5, DRAWN.white, 0.4);
    },
  );
  p.rounded(x, y, w, h, 12).stroke(body[2], 6);
  p.box(x - 8, y + h + 4, w + 16, 9, toward(body[0], DRAWN.white, 0.5));
}
