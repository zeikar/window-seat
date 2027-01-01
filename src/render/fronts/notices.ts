import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { inkOf, shadeOf, smallPrint, toward } from './draw';
import type { MachineSeason } from './machines';

/*
 * The notice boards (millimetres, 1200 by 800): sheets of paper pinned to a backing behind glass, each one a thing a
 * country station would hang there. Of a line, a village and a festival of our own; what is too small to read is
 * lines of print, and nobody's name or number is on any of them.
 */

export const NOTICE_WIDTH = 1200;
export const NOTICE_HEIGHT = 800;

const TAU = Math.PI * 2;
const n = DRAWN.notice;
const k = DRAWN.prints;

/** A sheet drawn in its own millimetres from its upper left, `w` by `h`. */
export type Draw = (p: Print, w: number, h: number) => void;

/** Pin a sheet up: its shadow on the backing, the paper, what is on it, a turned-up corner, and its pins. */
function pinned(p: Print, x: number, y: number, w: number, h: number, turn: number, paper: number, pins: 1 | 2 | 4, draw: Draw): void {
  p.at(x + w / 2, y + h / 2, turn, 1, () => {
    const [l, t] = [-w / 2, -h / 2];
    p.corners([[l + 9, t + 10], [l + w + 9, t + 8], [l + w + 16, t + h + 13], [l + 6, t + h + 9]]).fill(n.back[1]);
    p.box(l, t, w, h, paper);
    p.inside(
      () => p.corners([[l, t], [l + w, t], [l + w, t + h], [l, t + h]]),
      () => {
        p.at(l, t, 0, 1, () => draw(p, w, h));
        // The paper's own roll: shade down its right edge.
        p.corners([[l + w - w * 0.05, t], [l + w, t], [l + w, t + h], [l + w - w * 0.1, t + h]]).fill(DRAWN.cool, 0.16);
      },
    );
    p.corners([[l, t], [l + w, t], [l + w, t + h], [l, t + h]]).stroke(n.edge, 4, 0.9);
    // A corner that has come up from the board, and its back.
    const c = Math.min(w, h) * 0.13;
    p.corners([[l + w + 3, t + h - c], [l + w + 3, t + h + 3], [l + w - c, t + h + 3]]).fill(n.back[1]);
    p.corners([[l + w, t + h - c], [l + w - c * 0.8, t + h - c * 0.86], [l + w - c, t + h]]).fill(toward(paper, DRAWN.cool, 0.24));
    p.corners([[l + w, t + h - c], [l + w - c * 0.8, t + h - c * 0.86], [l + w - c, t + h]]).stroke(n.edge, 3);
    const at = pins === 1 ? [[0, t + 13]] : pins === 2 ? [[l + 14, t + 13], [l + w - 14, t + 13]] : [[l + 14, t + 13], [l + w - 14, t + 13], [l + 14, t + h - 13]];
    const colour = n.pins[p.random.int(0, n.pins.length)]!;
    for (const [px, py] of at as [number, number][]) {
      p.oval(px + 4, py + 6, 8).fill(DRAWN.ink, 0.35);
      p.oval(px, py, 8.5).fill(colour);
      p.oval(px, py, 8.5).stroke(inkOf(colour), 2.5);
      p.oval(px - 2.5, py - 3, 2.6).fill(DRAWN.white);
    }
  });
}

/** The trains of the day: the hours down the middle, and the minutes of the two ways either side. */
const timetable: Draw = (p, w, h) => {
  p.box(0, 0, w, h * 0.13, n.green);
  p.line('発車時刻表', w * 0.5, h * 0.103, { face: 'gothic', size: h * 0.1, weight: 800, ink: n.papers[0], align: 'centre', track: 0.04, fit: w * 0.86 });
  const [top, rows] = [h * 0.225, 14];
  const pitch = (h * 0.945 - top) / rows;
  const [l, r] = [w * 0.055, w * 0.945];
  p.box(l, h * 0.155, (r - l) / 2, h * 0.06, n.blue);
  p.box(l + (r - l) / 2, h * 0.155, (r - l) / 2, h * 0.06, n.red);
  for (const [words, x] of [['1', 0.28], ['2', 0.72]] as const) p.line(words, w * x, h * 0.203, { face: 'gothic', size: h * 0.052, weight: 800, ink: n.papers[0], align: 'centre' });
  const minutes = ['04', '08', '12', '19', '26', '31', '38', '42', '47', '55'];
  for (let i = 0; i < rows; i++) {
    const y = top + i * pitch;
    if (i % 2 === 0) p.box(l, y, r - l, pitch, toward(n.papers[0], n.green, 0.14));
    p.line(String(6 + i), w * 0.5, y + pitch * 0.82, { face: 'gothic', size: pitch * 0.88, weight: 800, ink: n.ink, align: 'centre' });
    for (const side of [-1, 1]) {
      const trains = i < 3 || (i > 9 && i < 13) ? 2 : 1;
      const first = p.random.int(0, minutes.length / 2);
      for (let t = 0; t < trains; t++) p.line(minutes[trains === 1 ? first * 2 : side < 0 === (t === 0) ? first + 5 : first]!, w * (0.5 + side * (0.15 + 0.14 * t)), y + pitch * 0.8, { face: 'gothic', size: pitch * 0.8, weight: 600, ink: i === rows - 1 ? n.red : n.ink, align: 'centre' });
    }
  }
  p.box(w * 0.43, top, 3, pitch * rows, n.green);
  p.box(w * 0.57, top, 3, pitch * rows, n.green);
  p.corners([[l, h * 0.155], [r, h * 0.155], [r, top + pitch * rows], [l, top + pitch * rows]]).stroke(n.green, 4);
};

/** A festival's sheet: its name and its day, what stands in its sky, what lies on the hall's roof, and the colour of the lanterns and of its foot. */
export interface Festival {
  readonly name: string;
  readonly day: string;
  readonly sky: Draw;
  readonly roof?: Draw;
  readonly lantern: readonly [number, number];
  readonly foot: number;
}

/** Fireworks. */
const bursts: Draw = (p, w, h) => {
  const { c } = p;
  for (const [x, y, r, colour] of [[0.3, 0.27, 0.23, 0], [0.76, 0.18, 0.16, 1], [0.7, 0.42, 0.12, 2]] as const) {
    const ink = k.burst[colour];
    c.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      c.moveTo(w * x + Math.cos(a) * w * r * 0.25, h * y + Math.sin(a) * w * r * 0.25);
      c.lineTo(w * x + Math.cos(a) * w * r * (i % 2 ? 1 : 0.78), h * y + Math.sin(a) * w * r * (i % 2 ? 1 : 0.78));
    }
    p.stroke(ink, 5);
    p.oval(w * x, h * y, w * r * 0.12).fill(k.burst[0]);
  }
};

/** Lanterns on their strings over a dark street, and its season's sky behind the shrine's roof. */
export const festival = (own: Festival): Draw => (p, w, h) => {
  const { c } = p;
  p.box(0, 0, w, h, p.down(0, h, k.night[0], k.night[1]));
  own.sky(p, w, h);
  // The roof of the hall, and the crowd before it.
  c.beginPath();
  c.moveTo(w * 0.02, h * 0.72);
  c.quadraticCurveTo(w * 0.3, h * 0.66, w * 0.42, h * 0.5);
  c.lineTo(w * 0.58, h * 0.5);
  c.quadraticCurveTo(w * 0.7, h * 0.66, w * 0.98, h * 0.72);
  c.closePath();
  p.fill(k.hall);
  own.roof?.(p, w, h);
  p.box(w * 0.16, h * 0.7, w * 0.68, h * 0.1, k.hall);
  p.box(w * 0.4, h * 0.72, w * 0.2, h * 0.08, k.lantern[1]);
  for (let i = 0; i < 5; i++) {
    const [x, y] = [w * (0.12 + 0.19 * i), h * (0.575 + 0.05 * Math.sin((i / 4) * Math.PI))];
    if (i !== 2) lantern(p, x, y, w * 0.062, own.lantern);
  }
  p.box(0, h * 0.79, w, h * 0.21, own.foot);
  p.column(own.name, w * 0.5, h * 0.05, { face: 'mincho', size: h * 0.115, ink: n.papers[0], edge: [k.night[0], 6], tight: 0.3 });
  p.line(own.day, w * 0.5, h * 0.878, { face: 'gothic', size: h * 0.072, weight: 800, ink: n.papers[0], align: 'centre', fit: w * 0.86 });
  smallPrint(p, w * 0.14, h * 0.915, w * 0.72, 2, h * 0.032, n.papers[0], h * 0.014);
};

function lantern(p: Print, x: number, y: number, r: number, [paper, light]: readonly [number, number]): void {
  p.box(x - 1.5, y - r * 2.6, 3, r * 1.6, light);
  p.oval(x, y, r, r * 1.12).fill(paper);
  p.inside(() => p.oval(x, y, r, r * 1.12), () => {
    p.box(x - r * 0.5, y - r * 1.2, r * 0.7, r * 2.4, light);
    for (const at of [-0.5, 0, 0.5]) p.box(x - r, y + r * at, r * 2, 2, k.night[0], 0.5);
  });
  p.box(x - r * 0.5, y - r * 1.24, r, r * 0.24, k.hall);
  p.box(x - r * 0.5, y + r, r, r * 0.24, k.hall);
}

/** A cat that has not come home: its face and its stripes, drawn by whoever misses it. */
const lostCat: Draw = (p, w, h) => {
  const { c } = p;
  const [coat, pale, ink] = k.cat;
  p.line('さがしています', w * 0.5, h * 0.15, { face: 'round', size: h * 0.095, ink: n.red, align: 'centre', fit: w * 0.8 });
  const [x, y, r] = [w * 0.5, h * 0.45, w * 0.24];
  p.rounded(w * 0.12, h * 0.19, w * 0.76, h * 0.5, 12).fill(toward(k.sky[1], n.papers[0], 0.35));
  p.inside(
    () => p.rounded(w * 0.12, h * 0.19, w * 0.76, h * 0.5, 12),
    () => {
      // Its shoulders, then its head and ears.
      p.oval(x, y + r * 1.72, r * 0.95, r * 0.95).fill(coat);
      p.oval(x, y + r * 1.76, r * 0.42, r * 0.8).fill(pale);
      p.oval(x, y + r * 1.72, r * 0.95, r * 0.95).stroke(ink, 6);
    },
  );
  const face = (): void => {
    c.beginPath();
    c.moveTo(x - r * 0.98, y - r * 0.05);
    c.lineTo(x - r * 0.92, y - r * 1.12);
    c.lineTo(x - r * 0.38, y - r * 0.74);
    c.quadraticCurveTo(x, y - r * 0.86, x + r * 0.38, y - r * 0.74);
    c.lineTo(x + r * 0.92, y - r * 1.12);
    c.lineTo(x + r * 0.98, y - r * 0.05);
    c.quadraticCurveTo(x + r * 1.02, y + r * 0.78, x, y + r * 0.82);
    c.quadraticCurveTo(x - r * 1.02, y + r * 0.78, x - r * 0.98, y - r * 0.05);
    c.closePath();
  };
  face();
  p.fill(coat);
  p.inside(face, () => {
    p.box(x + r * 0.46, y - r * 1.2, r, r * 2.2, shadeOf(coat), 0.8);
    p.oval(x, y + r * 0.62, r * 0.6, r * 0.5).fill(pale);
    for (const at of [-0.24, 0, 0.24]) p.box(x + r * at - r * 0.05, y - r, r * 0.1, r * 0.56, ink, 0.75);
  });
  face();
  p.stroke(ink, 7);
  for (const s of [-1, 1]) {
    p.oval(x + s * r * 0.42, y - r * 0.02, r * 0.13, r * 0.17).fill(ink);
    p.oval(x + s * r * 0.42 - r * 0.04, y - r * 0.08, r * 0.05).fill(DRAWN.white);
    for (const at of [0.26, 0.42]) p.corners([[x + s * r * 0.62, y + r * at], [x + s * r * 1.22, y + r * (at * 1.3 - 0.1)]], true).stroke(ink, 4);
  }
  p.corners([[x - r * 0.1, y + r * 0.24], [x + r * 0.1, y + r * 0.24], [x, y + r * 0.36]]).fill(n.red);
  p.curve([[x - r * 0.24, y + r * 0.46], [x - r * 0.1, y + r * 0.52], [x, y + r * 0.38], [x + r * 0.1, y + r * 0.52], [x + r * 0.24, y + r * 0.46]], true).stroke(ink, 4.5);
  p.line('ねこ', w * 0.14, h * 0.79, { face: 'gothic', size: h * 0.075, weight: 800, ink: n.ink });
  smallPrint(p, w * 0.42, h * 0.735, w * 0.46, 2, h * 0.034, n.ink, h * 0.014);
  smallPrint(p, w * 0.12, h * 0.84, w * 0.76, 3, h * 0.042, n.text, h * 0.016);
};

/** The station's surroundings: the line, the river, the lanes, and where one stands. */
const map: Draw = (p, w, h) => {
  const { c } = p;
  p.box(0, 0, w, h, k.land);
  p.ridge([[-10, h * 0.36], [w * 0.2, h * 0.2], [w * 0.4, h * 0.34], [w * 0.62, h * 0.16], [w * 0.84, h * 0.32], [w + 10, h * 0.2]], 0, k.hill);
  const river = (): void => void p.curve([[-20, h * 0.62], [w * 0.2, h * 0.7], [w * 0.42, h * 0.56], [w * 0.66, h * 0.72], [w * 0.86, h * 0.62], [w + 20, h * 0.7]], true);
  river();
  p.stroke(toward(k.river, n.blue, 0.5), 34);
  river();
  p.stroke(k.river, 26);
  for (const lane of [[[0.16, 0.18], [0.2, 1]], [[0.5, 0.42], [0.54, 1]], [[0.78, 0.42], [0.74, 1]], [[0, 0.88], [1, 0.84]]] as const) {
    const points = lane.map(([a, b]) => [w * a, h * b] as const);
    p.corners(points, true).stroke(n.edge, 13);
    p.corners(points, true).stroke(n.papers[0], 9);
  }
  // The railway, drawn as maps draw one.
  const rail = (): void => void p.curve([[-10, h * 0.46], [w * 0.3, h * 0.42], [w * 0.6, h * 0.42], [w + 10, h * 0.34]], true);
  rail();
  p.stroke(n.ink, 13);
  rail();
  c.setLineDash([20, 20]);
  c.lineCap = 'butt';
  p.stroke(n.papers[0], 7);
  c.setLineDash([]);
  c.lineCap = 'round';
  for (const [x, y] of [[0.28, 0.8], [0.34, 0.92], [0.62, 0.92], [0.66, 0.54], [0.88, 0.76], [0.9, 0.92], [0.08, 0.76], [0.36, 0.5]] as const) p.box(w * x, h * y, 26, 18, toward(n.yellow, n.papers[0], 0.3));
  p.rounded(w * 0.4, h * 0.34, w * 0.18, h * 0.14, 5).fill(n.papers[0]);
  p.rounded(w * 0.4, h * 0.34, w * 0.18, h * 0.14, 5).stroke(n.red, 6);
  p.line('駅', w * 0.49, h * 0.453, { face: 'gothic', size: h * 0.115, weight: 800, ink: n.red, align: 'centre' });
  p.box(0, 0, w, h * 0.15, n.blue);
  p.line('駅から歩く', w * 0.1, h * 0.118, { face: 'gothic', size: h * 0.1, weight: 800, ink: n.papers[0] });
};

/** Word from the railway: a red head, lines of print and a small picture of a train at a crossing. */
const railway: Draw = (p, w, h) => {
  p.box(0, 0, w, h * 0.17, n.red);
  p.line('おしらせ', w * 0.5, h * 0.127, { face: 'gothic', size: h * 0.105, weight: 800, ink: n.papers[0], align: 'centre', fit: w * 0.86 });
  smallPrint(p, w * 0.1, h * 0.23, w * 0.8, 3, h * 0.055, n.ink, h * 0.024);
  const [x, y, tw, th] = [w * 0.1, h * 0.42, w * 0.8, h * 0.24];
  p.box(x, y, tw, th, k.sky[1]);
  p.box(x, y + th * 0.8, tw, th * 0.2, n.text);
  carriage(p, x + tw * 0.1, y + th * 0.2, tw * 0.8, th * 0.56);
  p.corners([[x, y], [x + tw, y], [x + tw, y + th], [x, y + th]]).stroke(n.edge, 3);
  smallPrint(p, w * 0.1, h * 0.73, w * 0.8, 4, h * 0.055, n.text, h * 0.022);
};

/** A country train seen from the side. */
function carriage(p: Print, x: number, y: number, w: number, h: number): void {
  const [ivory, green, dark] = k.train;
  p.rounded(x, y, w, h, h * 0.12).fill(ivory);
  p.box(x + 2, y + h * 0.6, w - 4, h * 0.36, green);
  for (let i = 0; i < 5; i++) p.box(x + w * (0.06 + 0.185 * i), y + h * 0.18, w * 0.13, h * 0.34, dark);
  p.rounded(x, y, w, h, h * 0.12).stroke(dark, 4);
  for (const at of [0.2, 0.8]) p.oval(x + w * at, y + h * 1.06, h * 0.12).fill(dark);
}

/** A hill of what flowers now: its name, from when, the ink round the name, and the hill under its sky. */
export const flowers = (name: string, from: string, edge: number, hill: Draw): Draw => (p, w, h) => {
  p.box(0, 0, w, h * 0.6, p.down(0, h * 0.55, k.sky[0], k.sky[1]));
  hill(p, w, h);
  p.box(0, h * 0.86, w, h * 0.14, n.papers[0]);
  p.line(name, w * 0.5, h * 0.225, { face: 'gothic', size: h * 0.17, weight: 800, ink: n.papers[0], edge: [edge, 7], align: 'centre', tight: 0.4, fit: w * 0.9 });
  p.line(from, w * 0.5, h * 0.95, { face: 'gothic', size: h * 0.075, weight: 800, ink: n.red, align: 'centre', fit: w * 0.84 });
};

/** Sunflowers in July, row behind row. */
const sunflowers: Draw = (p, w, h) => {
  for (const [x, y, r] of [[0.68, 0.38, 0.11], [0.8, 0.34, 0.14], [0.93, 0.39, 0.1]] as const) p.oval(w * x, h * y, w * r).fill(n.papers[0]);
  p.ridge([[-10, h * 0.5], [w * 0.4, h * 0.43], [w + 10, h * 0.5]], h * 0.64, k.stalk);
  p.box(0, h * 0.5, w, h * 0.5, k.field[1]);
  const rows = 5;
  for (let j = 0; j < rows; j++) {
    const r = w * (0.03 + 0.022 * j);
    for (let i = -1; i < w / (r * 2.2) + 1; i++) {
      const [x, y] = [(i + (j % 2) * 0.5) * r * 2.3, h * (0.52 + 0.034 * j + 0.012 * j * j)];
      p.box(x - r, y + r * 0.5, r * 2, r * 1.4, k.stalk);
      p.oval(x, y, r).fill(k.field[0]);
      p.oval(x, y, r * 0.46).fill(DRAWN.heart[0]);
    }
  }
};

/** The line and its stations, and what it costs to each: rows of figures under a plan of the way. */
const fares: Draw = (p, w, h) => {
  p.box(0, 0, w, h * 0.2, n.blue);
  p.line('路線図', w * 0.09, h * 0.155, { face: 'gothic', size: h * 0.14, weight: 800, ink: n.papers[0], track: 0.08 });
  const y = h * 0.42;
  const line: readonly (readonly [number, number])[] = [[w * 0.05, y], [w * 0.3, y], [w * 0.38, y - h * 0.08], [w * 0.66, y - h * 0.08], [w * 0.74, y], [w * 0.95, y]];
  p.corners(line, true).stroke(n.green, 13);
  p.corners([[w * 0.52, y - h * 0.08], [w * 0.62, y + h * 0.14], [w * 0.95, y + h * 0.14]], true).stroke(n.yellow, 10);
  const stops: readonly (readonly [number, number])[] = [[0.05, 0], [0.135, 0], [0.22, 0], [0.3, 0], [0.4, -0.08], [0.52, -0.08], [0.64, -0.08], [0.75, 0], [0.85, 0], [0.95, 0], [0.72, 0.14], [0.84, 0.14], [0.95, 0.14]];
  stops.forEach(([a, b], i) => {
    p.oval(w * a, y + h * b, 8.5).fill(i === 5 ? n.red : n.papers[0]);
    p.oval(w * a, y + h * b, 8.5).stroke(n.ink, 4);
  });
  for (let j = 0; j < 3; j++) {
    if (j % 2 === 0) p.box(w * 0.04, h * (0.66 + 0.1 * j), w * 0.92, h * 0.1, toward(n.papers[0], n.blue, 0.16));
    for (let i = 0; i < 6; i++) p.line(String(140 + ((j * 6 + i) * 40) % 460), w * (0.09 + 0.15 * i), h * (0.74 + 0.1 * j), { face: 'gothic', size: h * 0.082, weight: 700, ink: n.ink, fit: w * 0.1 });
  }
};

/** A school's own sheet, coloured by hand: its word, and a picture over `land`, the hills where nothing else is said. */
export const school = (word: string, picture: Draw, hill: number = k.hill, land: number = k.river): Draw => (p, w, h) => {
  p.line(word, w * 0.5, h * 0.2, { face: 'gothic', size: h * 0.16, weight: 800, ink: n.blue, align: 'centre', fit: w * 0.86 });
  p.box(w * 0.08, h * 0.27, w * 0.84, h * 0.46, k.sky[1]);
  p.inside(
    () => p.corners([[w * 0.08, h * 0.27], [w * 0.92, h * 0.27], [w * 0.92, h * 0.73], [w * 0.08, h * 0.73]]),
    () => {
      p.oval(w * 0.76, h * 0.38, w * 0.1).fill(n.yellow);
      p.ridge([[0, h * 0.58], [w * 0.3, h * 0.42], [w * 0.62, h * 0.6], [w, h * 0.48]], h * 0.8, hill);
      p.box(0, h * 0.62, w, h * 0.2, land);
      picture(p, w, h);
    },
  );
  p.corners([[w * 0.08, h * 0.27], [w * 0.92, h * 0.27], [w * 0.92, h * 0.73], [w * 0.08, h * 0.73]]).stroke(n.ink, 4);
  smallPrint(p, w * 0.1, h * 0.79, w * 0.8, 3, h * 0.062, n.ink, h * 0.024);
};

/** A melon, cut. */
const cutMelon: Draw = (p, w, h) => {
  const { c } = p;
  c.beginPath();
  c.arc(w * 0.36, h * 0.52, w * 0.19, 0.1, Math.PI + 0.1);
  c.closePath();
  p.fill(n.green);
  c.beginPath();
  c.arc(w * 0.36, h * 0.52, w * 0.155, 0.1, Math.PI + 0.1);
  c.closePath();
  p.fill(n.red);
  for (const [a, b] of [[-0.07, 0.03], [0, 0.055], [0.07, 0.035], [-0.02, 0.02], [0.045, 0.075]] as const) p.oval(w * (0.36 + a), h * 0.52 + w * (b + 0.03), 3.6).fill(n.ink);
};

/** A flyer in two colours, a market in the morning: what it sells, drawn at (x, y) some `r` across. */
export const market = (ware: string, drawn: (p: Print, x: number, y: number, r: number) => void): Draw => (p, w, h) => {
  p.box(0, 0, w, h, n.yellow);
  p.box(0, h * 0.7, w, h * 0.3, n.green);
  p.line('朝の', w * 0.08, h * 0.3, { face: 'gothic', size: h * 0.2, weight: 800, ink: n.red });
  p.line(ware, w * 0.08, h * 0.58, { face: 'gothic', size: h * 0.25, weight: 800, ink: n.red, fit: w * 0.56 });
  drawn(p, w * 0.8, h * 0.46, h * 0.2);
  smallPrint(p, w * 0.08, h * 0.78, w * 0.84, 2, h * 0.09, n.papers[0], h * 0.04);
};

/** A round fruit with its shade, its light and the leaves at its top. */
export const fruit = (colour: number) => (p: Print, x: number, y: number, r: number): void => {
  p.oval(x, y, r * 1.08, r).fill(colour);
  p.inside(() => p.oval(x, y, r * 1.08, r), () => p.box(x + r * 0.35, y - r, r, r * 2, shadeOf(colour)));
  p.oval(x - r * 0.42, y - r * 0.4, r * 0.22, r * 0.14).fill(DRAWN.white);
  for (const a of [-2.3, -1.57, -0.84]) p.at(x, y - r * 0.8, a, 1, () => p.oval(r * 0.3, 0, r * 0.34, r * 0.11).fill(n.green));
};

/** What on the boards, and on the machine beside them, is a season's own; the summer's machine is machines.ts's. */
export interface Notices {
  readonly machine?: MachineSeason;
  readonly festival: Draw;
  readonly flowers: Draw;
  readonly school: Draw;
  readonly market: Draw;
}

export const SUMMER_NOTICES: Notices = {
  festival: festival({ name: '夏まつり', day: '8月1日(土)', sky: bursts, lantern: k.lantern, foot: k.lantern[0] }),
  flowers: flowers('ひまわり', '7月20日〜', k.train[1], sunflowers),
  school: school('夏休み', cutMelon),
  market: market('トマト', fruit(n.red)),
};

/** The backing, its cloth a little faded, and the frame's shadow along its top and its left. */
function backing(p: Print): void {
  p.box(-20, -20, NOTICE_WIDTH + 40, NOTICE_HEIGHT + 40, n.back[0]);
  p.dabs(0, 0, NOTICE_WIDTH, NOTICE_HEIGHT, 90, 46, 5, n.back[1], 0.4);
  p.box(-20, -20, NOTICE_WIDTH + 40, 48, n.back[1]);
  p.box(-20, -20, 38, NOTICE_HEIGHT + 40, n.back[1]);
}

/** The glass over it all: two bands of light, crisp and thin. */
function glazed(p: Print): void {
  for (const [at, wide, opacity] of [[0.62, 0.13, 0.17], [0.79, 0.035, 0.22]] as const) {
    const [x, d] = [NOTICE_WIDTH * at, NOTICE_WIDTH * 0.24];
    p.corners([[x + d, -5], [x + d + NOTICE_WIDTH * wide, -5], [x + NOTICE_WIDTH * wide, NOTICE_HEIGHT + 5], [x, NOTICE_HEIGHT + 5]]).fill(DRAWN.white, opacity);
  }
}

/** The first board: the trains, the way about, a word from the railway, and what the village has to say. */
export function noticeTrains(p: Print, season: Notices = SUMMER_NOTICES): void {
  backing(p);
  pinned(p, 46, 52, 400, 700, 0.004, n.papers[0], 4, timetable);
  pinned(p, 476, 58, 392, 290, -0.012, n.papers[0], 2, map);
  pinned(p, 486, 384, 262, 368, 0.022, n.papers[3], 2, lostCat);
  pinned(p, 896, 52, 262, 356, 0.01, n.papers[0], 2, railway);
  pinned(p, 782, 446, 340, 226, -0.03, n.papers[1], 2, season.market);
  glazed(p);
}

/** The second: the season's own. */
export function noticeSeason(p: Print, season: Notices = SUMMER_NOTICES): void {
  backing(p);
  pinned(p, 48, 50, 440, 700, -0.006, n.papers[0], 4, season.festival);
  pinned(p, 520, 56, 316, 424, 0.014, n.papers[0], 2, season.flowers);
  pinned(p, 866, 50, 290, 390, -0.012, n.papers[2], 2, season.school);
  pinned(p, 526, 514, 430, 238, -0.006, n.papers[0], 2, fares);
  pinned(p, 986, 478, 172, 240, 0.03, n.papers[3], 2, (q, w, h) => {
    q.box(0, 0, w, h * 0.22, n.blue);
    q.line('ごみ', w * 0.5, h * 0.175, { face: 'gothic', size: h * 0.15, weight: 800, ink: n.papers[0], align: 'centre' });
    smallPrint(q, w * 0.12, h * 0.32, w * 0.76, 8, h * 0.078, n.text, h * 0.03);
  });
  glazed(p);
}
