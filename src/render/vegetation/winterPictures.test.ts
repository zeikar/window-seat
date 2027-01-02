import { describe, expect, it } from 'vitest';
import { createRandom } from '../../sim/random';
import { PRESETS } from '../quality';
import { DAB_FLOATS, dabPicture, layOut, outlineOf, OUTLINES, seasonPicture, type TreeStyle } from './treePictures';
import { treePictures } from './treeCards';
import { EVERGREEN_TOPS, WINTER_PICTURES } from './winterPictures';

const LOW = treePictures(PRESETS.low.trees);
layOut(LOW, 2048);
const dabs = (style: TreeStyle, season: 'summer' | 'winter', variant = 0): number[][] => {
  const out: number[] = [];
  dabPicture(LOW.find((p) => p.style === style && p.variant === variant && p.part === 'all')!, out, season);
  return Array.from({ length: out.length / DAB_FLOATS }, (_, i) => out.slice(i * DAB_FLOATS, (i + 1) * DAB_FLOATS));
};

describe('winter’s pictures (#369)', () => {
  it('are bare for every broadleaf, bush and wood that stands in winter', () => {
    for (const style of ['round', 'tall', 'wide', 'fruit', 'oak', 'sapling', 'willow', 'bush', 'under', 'mixedWall', 'canopy'] as const)
      for (const p of LOW.filter((q) => q.style === style)) expect(seasonPicture(p, 'winter'), `${style} ${p.variant}`).toBeDefined();
  });

  it('are the same each time they are painted, and another tree in each box', () => {
    expect(dabs('round', 'winter')).toEqual(dabs('round', 'winter'));
    expect(dabs('round', 'winter', 1)).not.toEqual(dabs('round', 'winter'));
  });

  it('are made of strokes alone, many of them where a leafy crown is a few clumps', () => {
    for (const style of ['round', 'tall', 'wide', 'fruit'] as const) expect(dabs(style, 'winter').length, style).toBeGreaterThan(3 * dabs(style, 'summer').length);
  });

  it('have a crown’s snow along the upper sides of its boughs, before them, and boughs the thinner the farther from the trunk', () => {
    const crown = { x: 0, y: 0.62, rx: 0.42, ry: 0.34, z: 0 };
    const { strokes = [] } = WINTER_PICTURES.round!.plan(createRandom(3), 0, () => ({ clumps: [crown], limbs: [], crown }) as never);
    const snow = strokes.flatMap((s, i) => (s.tone === 0.9 && s.ny === 0.8 ? [i] : []));
    expect(snow.length).toBeGreaterThan(70);
    for (const i of snow) {
      const on = strokes.slice(0, i).reverse().find((s) => s.turn === strokes[i]!.turn && s.ny < 0.5 && s.tone !== 0.09)!;
      expect(strokes[i]!.y).toBeGreaterThan(on.y);
      expect(strokes[i]!.z).toBeGreaterThan(on.z);
      // None on the finest twigs, which would flicker white and dark.
      expect(on.hw).toBeGreaterThan(0.004);
    }
    const widest = (from: number, to: number): number => Math.max(...strokes.filter((s) => Math.hypot(s.x, s.y - 0.25) >= from && Math.hypot(s.x, s.y - 0.25) < to).map((s) => s.hw));
    expect(widest(0.3, 0.45)).toBeLessThan(0.6 * widest(0.05, 0.2));
    expect(widest(0.45, 0.9)).toBeLessThan(0.6 * widest(0.2, 0.3));
  });

  it('end their boughs evenly all round the crown, and no thick one crosses another to a scribble', () => {
    const crown = { x: 0, y: 0.62, rx: 0.42, ry: 0.34, z: 0 };
    for (const seed of [3, 8, 21, 34]) {
      const { strokes = [] } = WINTER_PICTURES.round!.plan(createRandom(seed), 0, () => ({ clumps: [crown], limbs: [], crown }) as never);
      // Each twelfth of the crown's upper round has twigs close under its outline.
      const reach = Array.from({ length: 12 }, () => 0);
      for (const s of strokes) {
        const [dx, dy] = [(s.x - crown.x) / crown.rx, (s.y - crown.y) / crown.ry];
        const i = Math.min(Math.floor((Math.atan2(dx, dy + 0.2) / Math.PI + 0.5) * 12), 11);
        if (dy > -0.2 && s.tone > 0.4) reach[i] = Math.max(reach[i]!, Math.hypot(dx, dy));
      }
      for (const r of reach) expect(r).toBeGreaterThan(0.72);
      // A bough in bark leaves the trunk outwards: on the left side none runs to the right, and the other way about.
      const boughs = strokes.filter((s) => s.tone === 0.05 && s.y > 0.3 && Math.abs(s.x) > 0.06);
      expect(boughs.length).toBeGreaterThan(20);
      expect(boughs.filter((s) => Math.cos(s.turn) * s.x < -0.01).length / boughs.length).toBeLessThan(0.03);
    }
  });

  it('stand on the ground with the whole breadth of their trunk, and a card on Low is cut wide enough there', () => {
    for (const style of ['round', 'tall', 'wide', 'fruit'] as const) {
      for (const p of LOW.filter((q) => q.style === style && q.part === 'all')) {
        const wood = dabs(style, 'winter', p.variant).filter((d) => d[7]! < 0.13);
        const across = (y: number): number => Math.max(...wood.map(([dx, dy, hl, hw]) => (Math.abs(y * p.h + p.y - dy!) < hl! ? Math.abs(dx! - p.x - p.w / 2) + hw! * Math.sqrt(1 - ((y * p.h + p.y - dy!) / hl!) ** 2) : 0))) / (p.w / 2);
        expect(across(0), style).toBeGreaterThan(0.75 * across(0.08));
        const { up, half } = OUTLINES[outlineOf(p, 'winter')]!;
        for (const y of [0, 0.04, 0.08]) expect(across(y), `${style} ${y}`).toBeLessThan(half[0] + ((half[1] - half[0]) * y) / up[1]);
      }
    }
  });

  it('have no pure white up in the crowns of a wood’s inside, whose trunks are lost in the mist', () => {
    for (const p of LOW.filter((q) => q.style === 'mixedWall' && q.part === 'all')) {
      const high = dabs('mixedWall', 'winter', p.variant).filter((d) => d[1]! > p.y + 0.35 * p.h);
      expect(high.length).toBeGreaterThan(300);
      expect(Math.max(...high.map((d) => d[7]!)), `${p.variant}`).toBeLessThan(0.8);
    }
  });

  it('keep a picture of treetops for the evergreens, as leafy as summer’s, and let the floor show through the others', () => {
    expect(dabs('canopy', 'winter', EVERGREEN_TOPS).length).toBeLessThan(100);
    for (const variant of [0, 1]) expect(dabs('canopy', 'winter', variant).length).toBeGreaterThan(300);
  });
});
