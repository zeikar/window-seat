import { describe, expect, it } from 'vitest';
import { inwardTriangles } from '../testing/winding';
import { box, turned } from './parts';

describe('furniture parts', () => {
  it('turn a profile into a solid that faces out, its foot open and its top closed when asked', () => {
    const tube = turned([[0.2, 0], [0.1, 1]], 8);
    expect(tube.index!.count / 3).toBe(16);
    expect(inwardTriangles(tube)).toBe(0);
    const capped = turned([[0.2, 0], [0.2, 1], [0.1, 1.1]], 8, true);
    expect(capped.index!.count / 3).toBe(16 * 2 + 6);
    expect(inwardTriangles(capped)).toBe(0);
    capped.computeBoundingBox();
    expect(capped.boundingBox!.min.y).toBe(0);
    expect(capped.boundingBox!.max.y).toBeCloseTo(1.1, 6);
    // A disc facing down, and a cone seen from inside (its profile run back down).
    expect(inwardTriangles(turned([[0, 0], [0.2, 0]], 8))).toBe(0);
    expect(inwardTriangles(turned([[0.2, 1], [0.1, 0]], 8))).toBe(0);
  });

  it('leave out a box’s hidden faces', () => {
    expect(box([1, 1, 1], [0, 0, 0]).index!.count / 3).toBe(12);
    const open = box([1, 2, 3], [4, 5, 6], ['-x', '+y']);
    expect(open.index!.count / 3).toBe(8);
    expect(inwardTriangles(open)).toBe(0);
    const nor = open.getAttribute('normal');
    for (let i = 0; i < open.index!.count; i++) {
      const v = open.index!.getX(i);
      expect(nor.getX(v) >= 0 && nor.getY(v) <= 0).toBe(true);
    }
  });
});
