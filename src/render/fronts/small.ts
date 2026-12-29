import { DRAWN } from '../../palette';
import type { Print } from '../posters/print';
import { panel, smallPrint } from './draw';
import { drink } from './drinks';
import { frontHeight } from './layout';

/** The bin's front (millimetres, 420 wide): a pale lid, two round holes for what is brought, and a picture under each. */
export function bin(p: Print): void {
  const { body: [lit, shade, ink], lid, hole, plate, can, bottle } = DRAWN.bin;
  const [w, h] = [420, frontHeight('bin')];
  p.box(-10, -10, w + 20, h + 20, lit);
  p.box(w - 34, 0, 60, h, shade);
  p.box(0, h - 74, w, 90, shade);
  p.box(12, 118, 8, h - 210, DRAWN.white, 0.5);
  // The lid's front, and its shadow on what is under it.
  p.box(0, 100, w, 26, shade);
  p.box(-10, -10, w + 20, 110, lid[0]);
  p.box(-10, 74, w + 20, 28, lid[1]);
  p.box(-10, 100, w + 20, 6, ink);
  p.line('カン・ビン', w / 2, 62, { face: 'gothic', size: 54, weight: 800, ink: plate[1], align: 'centre', tight: 0.3 });
  for (const [x, colour, kind, look] of [[116, can, 'can', 5], [304, bottle, 'bottle', 0]] as const) {
    // The hole: a pale ring standing out, the dark in it, and the light on its lower lip.
    p.oval(x + 5, 262, 82).fill(shade);
    p.oval(x, 254, 80).fill(lid[0]);
    p.inside(() => p.oval(x, 254, 80), () => p.oval(x - 14, 242, 80).fill(DRAWN.white));
    p.oval(x, 254, 80).stroke(ink, 6);
    p.oval(x, 254, 57).fill(hole);
    p.inside(() => p.oval(x, 254, 57), () => p.oval(x, 290, 62, 40).fill(DRAWN.bin.body[2]));
    p.oval(x, 254, 57).stroke(ink, 5);
    p.oval(x - 4, 250, 70, 70, 0, 2.6, 4.4).stroke(DRAWN.white, 6);
    panel(p, x - 80, 372, 160, 250, 14, [plate[0], lid[1], ink], { side: 14, foot: 12, line: 5 });
    p.box(x - 80, 566, 160, 56, colour);
    p.line(kind === 'can' ? 'カン' : 'ビン', x, 610, { face: 'gothic', size: 46, weight: 800, ink: plate[0], align: 'centre' });
    p.at(x, 550, 0, kind === 'can' ? 1.1 : 0.78, () => drink(p, 0, 0, kind, look, kind === 'can' ? 3 : 4));
  }
  // A seal on its door, scuffs, and its own line.
  smallPrint(p, 60, 676, 220, 2, 26, plate[0], 9, 0.7);
  p.oval(362, 690, 13).fill(lid[1]);
  p.oval(362, 690, 13).stroke(ink, 4);
  for (const [x, y, l] of [[70, 772, 60], [232, 760, 44], [300, 796, 70]] as const) p.box(x, y, l, 5, lit, 0.8);
  p.box(-10, -10, 15, h + 20, ink);
  p.box(w - 9, -10, 20, h + 20, ink);
  p.box(-10, h - 9, w + 20, 20, ink);
}

/** A station clock's dial, 100 across, without its hands: they are the mesh's. */
export function clock(p: Print): void {
  const [paper, shade, ink] = DRAWN.clock;
  p.box(-5, -5, 110, 110, ink);
  p.oval(50, 50, 46).fill(shade);
  p.inside(() => p.oval(50, 50, 46), () => p.oval(55, 56, 47).fill(paper));
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    if (i % 5 === 0) continue;
    p.corners([[50 + Math.cos(a) * 41, 50 + Math.sin(a) * 41], [50 + Math.cos(a) * 43, 50 + Math.sin(a) * 43]], true).stroke(ink, 0.9);
  }
  for (let i = 1; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    p.corners([[50 + Math.cos(a) * 38, 50 + Math.sin(a) * 38], [50 + Math.cos(a) * 43, 50 + Math.sin(a) * 43]], true).stroke(ink, i % 3 === 0 ? 3.4 : 1.9);
    if (p.words) p.line(String(i), 50 + Math.cos(a) * 29.5, 50 + Math.sin(a) * 29.5 + 5, { face: 'gothic', size: 13.5, weight: 700, ink, align: 'centre' });
  }
}
