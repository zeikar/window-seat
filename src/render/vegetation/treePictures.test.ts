import { describe, expect, it } from 'vitest';
import { COAST_FEATURE } from '../../config';
import { PRESETS } from '../quality';
import { treePictures } from './treeCards';
import { DAB_FLOATS, dabLibrary, dabPicture, layOut, LIBRARY, outlineOf, OUTLINES, PINES, type TreePicture } from './treePictures';

type Point = readonly [number, number];

/** Points round a dab's edge. */
function edge(x: number, y: number, along: number, across: number, turn: number): Point[] {
  return Array.from({ length: 12 }, (_, i) => {
    const u = Math.cos((i / 6) * Math.PI) * along;
    const v = Math.sin((i / 6) * Math.PI) * across;
    return [x + u * Math.cos(turn) - v * Math.sin(turn), y + u * Math.sin(turn) + v * Math.cos(turn)];
  });
}

/** Each clump of the library, as the points its dabs reach, −1 to 1 over its cell. */
const CLUMPS: Point[][] = Array.from({ length: LIBRARY.columns * LIBRARY.rows }, () => []);
const library: number[] = [];
dabLibrary(library);
for (let i = 0; i < library.length; i += DAB_FLOATS) {
  const [x, y, along, across, turn] = library.slice(i, i + 5) as [number, number, number, number, number];
  const column = Math.floor(x / LIBRARY.w);
  const row = Math.floor(y / LIBRARY.h);
  for (const [u, v] of edge(x, y, along, across, turn)) CLUMPS[row * LIBRARY.columns + column]!.push([((u / LIBRARY.w) - column) * 2 - 1, ((v / LIBRARY.h) - row) * 2 - 1]);
}

/** Every point a picture's paint reaches: across from its middle (shares of its half-width) and up it. */
function painted(p: TreePicture): Point[] {
  const dabs: number[] = [];
  dabPicture(p, dabs);
  const out: Point[] = [];
  for (let i = 0; i < dabs.length; i += DAB_FLOATS) {
    const [x, y, along, across, turn] = dabs.slice(i, i + 5) as [number, number, number, number, number];
    const cell = dabs[i + 8]!;
    const points = cell < 0 ? edge(x, y, along, across, turn) : CLUMPS[cell]!.map(([u, v]): Point => [x + u * along * Math.cos(turn) - v * across * Math.sin(turn), y + u * along * Math.sin(turn) + v * across * Math.cos(turn)]);
    for (const [u, v] of points) out.push([(u - p.x) / p.w * 2 - 1, (v - p.y) / p.h]);
  }
  return out;
}

describe('the outlines Low’s tree cards are cut to (#149)', () => {
  const pictures = treePictures(PRESETS.low.trees);
  layOut(pictures, PRESETS.low.trees.farTexels * 4);

  it('are as many of a pine as a coast plants looks of one', () => expect(COAST_FEATURE.pines.looks).toBe(PINES));

  it('hold every dab of every picture, and leave out a good part of its empty corners', () => {
    for (const p of pictures) {
      if (p.style === 'canopy') continue;
      const { up, half, mid = [0, 0, 0] } = OUTLINES[outlineOf(p)]!;
      let area = 0;
      for (let r = 0; r < 2; r++) area += ((half[r]! + half[r + 1]!) / 2) * (up[r + 1]! - up[r]!);
      expect(area, p.style).toBeLessThan(0.91);
      let above = -1;
      let beside = -1;
      for (const [x, y] of painted(p)) {
        const r = y < up[1] ? 0 : 1;
        const t = (y - up[r]!) / (up[r + 1]! - up[r]!);
        above = Math.max(above, y - up[2]);
        beside = Math.max(beside, Math.abs(x - mid[r]! - (mid[r + 1]! - mid[r]!) * Math.max(t, 0)) - half[r]! - (half[r + 1]! - half[r]!) * Math.max(t, 0));
      }
      // To a texel or so.
      expect(above, `${p.style} ${p.variant}`).toBeLessThan(0.005);
      expect(beside, `${p.style} ${p.variant}`).toBeLessThan(0.02);
    }
  });
});
