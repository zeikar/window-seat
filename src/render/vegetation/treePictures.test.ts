import { describe, expect, it } from 'vitest';
import { COAST_FEATURE } from '../../config';
import { SEASONS, type Season } from '../../sim/season';
import { PRESETS } from '../quality';
import { isDrawn, treePictures } from './treeCards';
import { DAB_FLOATS, dabLibrary, dabPicture, layOut, LIBRARY, outlineOf, OUTLINES, PINES, SEASON_PICTURES, type TreePicture, WOOD_TONE } from './treePictures';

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
function painted(p: TreePicture, season: Season): Point[] {
  const dabs: number[] = [];
  dabPicture(p, dabs, season);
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

  it.each(SEASONS)('hold every dab of every picture of %s’s, and leave out a good part of its empty corners', (season) => {
    for (const p of pictures) {
      if (p.style === 'canopy') continue;
      const { up, half, mid = [0, 0, 0] } = OUTLINES[outlineOf(p, season)]!;
      let area = 0;
      for (let r = 0; r < 2; r++) area += ((half[r]! + half[r + 1]!) / 2) * (up[r + 1]! - up[r]!);
      expect(area, p.style).toBeLessThan(0.91);
      let above = -1;
      let beside = -1;
      for (const [x, y] of painted(p, season)) {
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

describe('the seasons’ own pictures (#361)', () => {
  it.each(SEASONS)('have no more dabs than summer’s in %s, one by one and all together', (season) => {
    for (const { trees } of [PRESETS.low, PRESETS.high]) {
      const pictures = treePictures(trees);
      layOut(pictures, 2048);
      const dabs = (p: TreePicture, of: Season): number => {
        const out: number[] = [];
        dabPicture(p, out, of);
        return out.length / DAB_FLOATS;
      };
      const most = Math.max(...pictures.map((p) => dabs(p, 'summer')));
      for (const p of pictures) if (SEASON_PICTURES[season][p.style]) expect(dabs(p, season), `${p.style} ${p.variant}`).toBeLessThanOrEqual(most);
      // Of what is drawn: the pictures of a plant that is out are not painted.
      const total = (of: Season): number => pictures.reduce((n, p) => n + (isDrawn(p, of) ? dabs(p, of) : 0), 0);
      expect(total(season)).toBeLessThanOrEqual(total('summer'));
    }
  });
});

describe.each([['plantation', 'sugiWall', 0.25, 0.45, 1e-6], ['grove', 'caneWall', 0.35, 0.58, 0.15]] as const)('a %s’s wall (#289, #297)', (_, style, nearer, farther, lean) => {
  for (const preset of ['low', 'high'] as const) {
    const pictures = treePictures(PRESETS[preset].trees).filter((p) => p.style === style);
    layOut(pictures, 2048);
    const read = pictures.map((p) => {
      const dabs: number[] = [];
      dabPicture(p, dabs);
      return { p, dabs: Array.from({ length: dabs.length / DAB_FLOATS }, (_, i) => dabs.slice(i * DAB_FLOATS, (i + 1) * DAB_FLOATS)) };
    });

    it(`has light behind its trunks from side to side, with no gap to see through, on ${preset}`, () => {
      for (const { p, dabs } of read) {
        for (const up of [0.15, 0.3, 0.4]) {
          for (let u = -0.9; u <= 0.9; u += 0.01) {
            const x = p.x + (p.w * (u + 1)) / 2;
            const y = p.y + p.h * up;
            const covered = dabs.some(([dx, dy, along, across, turn, , , tone, cell]) => {
              if (cell! >= 0 || tone! > WOOD_TONE) return false;
              const a = ((x - dx!) * Math.cos(turn!) + (y - dy!) * Math.sin(turn!)) / along!;
              const b = ((y - dy!) * Math.cos(turn!) - (x - dx!) * Math.sin(turn!)) / across!;
              return a * a + Math.abs(b) < 1;
            });
            expect(covered, `${p.variant}: ${u.toFixed(2)}, ${up}`).toBe(true);
          }
        }
      }
    });

    it(`has the darker trunks nearer: thicker, and their feet lower, on ${preset}`, () => {
      for (const { p, dabs } of read) {
        // Its trunks: upright or all but, darker than the light, and far longer than wide.
        const trunks = dabs.filter(([, , along, across, turn, , , tone, cell]) => cell! < 0 && tone! < WOOD_TONE && Math.abs(turn! - Math.PI / 2) < lean && along! > across! * 6);
        const near = trunks.filter((d) => d[5]! < 2 * nearer - 1);
        const far = trunks.filter((d) => d[5]! > 2 * farther - 1);
        const mean = (of: number[][], i: number): number => of.reduce((sum, d) => sum + d[i]!, 0) / of.length;
        const foot = (of: number[][]): number => Math.min(...of.map((d) => d[1]! - d[2]!)) - p.y;
        expect(near.length).toBeGreaterThan(0);
        expect(far.length).toBeGreaterThan(near.length);
        expect(mean(near, 3)).toBeGreaterThan(1.6 * mean(far, 3));
        expect(foot(near)).toBeLessThan(foot(far));
      }
    });
  }
});

describe('a plantation’s depth (#352)', () => {
  const pictures = treePictures(PRESETS.high.trees).filter((p) => p.style === 'sugiWall');
  layOut(pictures, 2048);

  it('is lit in a few openings of uneven height, the air between its trunks everywhere else, and its ground rises and falls', () => {
    expect(pictures.length).toBeGreaterThan(1);
    for (const p of pictures) {
      const list: number[] = [];
      dabPicture(p, list);
      const dabs = Array.from({ length: list.length / DAB_FLOATS }, (_, i) => list.slice(i * DAB_FLOATS, (i + 1) * DAB_FLOATS))
        .filter(([, , , , , , , tone, cell]) => cell! < 0 && tone! < WOOD_TONE);
      const upright = (d: number[]): boolean => Math.abs(d[4]! - Math.PI / 2) < 1e-6;
      // How high the light stands across the picture, 0 where there is none.
      const light = dabs.filter((d) => upright(d) && d[5]! > 2 * 0.8 - 1);
      const tops = Array.from({ length: 200 }, (_, i) => {
        const x = p.x + (p.w * (i + 0.5)) / 200;
        return light.filter((d) => Math.abs(d[0]! - x) < d[3]!).reduce((top, d) => Math.max(top, (d[1]! + d[2]! - p.y) / p.h), 0);
      });
      const lit = tops.filter((top) => top > 0).length / tops.length;
      expect(lit).toBeGreaterThan(0.12);
      expect(lit).toBeLessThan(0.5);
      const openings: number[] = [];
      tops.forEach((top, i) => {
        if (top > 0 && !(tops[i - 1]! > 0)) openings.push(top);
        else if (top > 0) openings[openings.length - 1] = Math.max(openings.at(-1)!, top);
      });
      expect(openings.length).toBeGreaterThan(1);
      expect(openings.length).toBeLessThan(6);
      expect(Math.max(...openings) - Math.min(...openings)).toBeGreaterThan(0.1);
      // The trunks of one rank stand on ground that isn't level.
      const far = dabs.filter((d) => upright(d) && d[2]! > d[3]! * 6 && Math.abs(d[5]! - (2 * 0.49 - 1)) < 0.09);
      const feet = new Map<number, number>();
      for (const d of far) feet.set(d[0]!, Math.min(feet.get(d[0]!) ?? Infinity, (d[1]! - d[2]! - p.y) / p.h));
      expect(feet.size).toBeGreaterThan(6);
      expect(Math.max(...feet.values()) - Math.min(...feet.values())).toBeGreaterThan(0.025);
    }
  });
});

describe('the bright mixed wood’s depth (#351)', () => {
  it('has its trunks in ranks, the nearer thicker and darker, before a haze that is light in a few places alone', () => {
    const pictures = treePictures(PRESETS.high.trees).filter((p) => p.style === 'mixedWall');
    layOut(pictures, 2048);
    expect(pictures.length).toBeGreaterThan(1);
    for (const p of pictures) {
      const list: number[] = [];
      dabPicture(p, list);
      const inside = Array.from({ length: list.length / DAB_FLOATS }, (_, i) => list.slice(i * DAB_FLOATS, (i + 1) * DAB_FLOATS)).filter(([, , , , , , , tone, cell]) => cell! < 0 && tone! < WOOD_TONE);
      const far = (d: number[]): number => (d[5]! + 1) / 2;
      const trunks = inside.filter(([, , along, across, turn]) => along! > across! * 4 && Math.abs(turn! - Math.PI / 2) < 0.12);
      const wide = (of: number[][]): number => of.reduce((sum, d) => sum + d[3]!, 0) / of.length;
      const near = trunks.filter((d) => far(d) < 0.12);
      const last = trunks.filter((d) => far(d) > 0.28 && far(d) < 0.45 && d[3]! < 0.01 * p.h);
      expect(near.length).toBeGreaterThan(8);
      expect(last.length).toBeGreaterThan(near.length);
      expect(wide(near)).toBeGreaterThan(1.6 * wide(last));
      // The sheet behind it all, and the light in it.
      const sheet = inside.filter(([, , , across, turn]) => across! > 0.025 * p.h && Math.abs(turn! - Math.PI / 2) < 1e-6).map(far);
      expect(Math.max(...sheet)).toBeLessThan(0.75);
      const light = inside.filter((d) => far(d) > 0.8).length / inside.length;
      expect(light).toBeGreaterThan(0.01);
      expect(light).toBeLessThan(0.15);
    }
  });
});

describe('the young trees within a plantation (#289)', () => {
  for (const preset of ['low', 'high'] as const) {
    it(`stand on dark feet, no paler than the boughs that hang about them, on ${preset}`, () => {
      const pictures = treePictures(PRESETS[preset].trees).filter((p) => p.style === 'boles');
      layOut(pictures, 2048);
      expect(pictures.length).toBeGreaterThan(1);
      for (const p of pictures) {
        const dabs: number[] = [];
        dabPicture(p, dabs);
        const feet = Array.from({ length: dabs.length / DAB_FLOATS }, (_, i) => dabs.slice(i * DAB_FLOATS, (i + 1) * DAB_FLOATS))
          .filter(([, y, along, , turn, , , , cell]) => cell! < 0 && y! - along! * Math.abs(Math.sin(turn!)) < p.y + 0.02 * p.h);
        // Bark at its darkest, or leaves in their own dark.
        expect(feet.length).toBeGreaterThan(1);
        for (const [, , , , , , ny, tone] of feet) expect(tone! < WOOD_TONE ? ny! : tone! - 1, `${p.variant}`).toBeLessThan(-0.7);
      }
    });
  }
});

describe('the reeds by the water (#332)', () => {
  for (const preset of ['low', 'high'] as const) {
    it(`stand in upright canes out of the ground, of differing height, with leaves that arch, on ${preset}`, () => {
      const pictures = treePictures(PRESETS[preset].trees).filter((p) => p.style === 'reeds');
      layOut(pictures, 2048);
      expect(pictures.length).toBeGreaterThan(1);
      for (const p of pictures) {
        const list: number[] = [];
        dabPicture(p, list);
        const dabs = Array.from({ length: list.length / DAB_FLOATS }, (_, i) => list.slice(i * DAB_FLOATS, (i + 1) * DAB_FLOATS) as [number, number, number, number, number]);
        // None is left out: a cane starts below the picture's foot, where the painter cuts it.
        const canes = dabs.filter(([, y, along, across, turn]) => along > 12 * across && Math.abs(turn - Math.PI / 2) < 0.3 && y - along < p.y + 0.01 * p.h);
        const tops = canes.map(([, y, along]) => (y + along - p.y) / p.h).sort((a, b) => a - b);
        expect(tops.length).toBeGreaterThan(12);
        expect(tops[0]).toBeLessThan(0.6);
        expect(tops.at(-1)! - tops[0]!).toBeGreaterThan(0.25);
        // Leaves at every slope, not at two: some in each sixth of the half-turn.
        const slopes = [0, 0, 0, 0, 0, 0];
        for (const [, , , , turn] of dabs) slopes[Math.floor((((turn % Math.PI) + Math.PI) % Math.PI) / (Math.PI / 6 + 1e-9))]!++;
        for (const n of slopes) expect(n / dabs.length, slopes.join()).toBeGreaterThan(0.03);
      }
    });
  }
});
