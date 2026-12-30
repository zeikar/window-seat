import { describe, expect, it } from 'vitest';
import { housePaint, PAINT_NAMES } from './houseAtlas';

describe('the houses’ flat paints', () => {
  it('lie side by side in the atlas, each within it: one past its edge would wrap round to another’s colour', () => {
    const at = PAINT_NAMES.map((name) => housePaint(name)[0]);
    expect(new Set(at).size).toBe(PAINT_NAMES.length);
    expect(at.every((u) => u > 0 && u < 1)).toBe(true);
  });
});
