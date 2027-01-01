import { describe, expect, it } from 'vitest';
import { createRandom } from '../../sim/random';
import { PRESETS } from '../quality';
import { DAB_FLOATS, dabPicture, layOut, seasonPicture, type TreeStyle } from './treePictures';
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

  it('keep a picture of treetops for the evergreens, as leafy as summer’s, and let the floor show through the others', () => {
    expect(dabs('canopy', 'winter', EVERGREEN_TOPS).length).toBeLessThan(100);
    for (const variant of [0, 1]) expect(dabs('canopy', 'winter', variant).length).toBeGreaterThan(300);
  });
});
