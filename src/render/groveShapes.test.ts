import { describe, expect, it } from 'vitest';
import { GROVE_SHAPE_KINDS, groveShape } from './groveShapes';
import { NO_INK_U } from './surface';

describe('the shapes of a grove and of the farm tracks’ poles (#302)', () => {
  it('leave out the depth edges’ ink on the poles alone', () => {
    for (const kind of GROVE_SHAPE_KINDS) {
      const uv = groveShape(kind).getAttribute('uv');
      const us = Array.from({ length: uv.count }, (_, i) => uv.getX(i));
      expect(us.every((u) => u > NO_INK_U / 2), kind).toBe(kind === 'trackPole');
      expect(us.some((u) => u > NO_INK_U / 2), kind).toBe(kind === 'trackPole');
    }
  });
});
