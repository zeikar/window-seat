import { describe, expect, it } from 'vitest';
import { hash01 } from '../sim/random';
import { inView, MAX_PYLONS } from './pylonLayer';
import { pylonsIn } from '../world/pylons';

describe('the power lines’ mesh', () => {
  it('has room for the towers of any far chunk', () => {
    let most = 0;
    for (let s = 0; s < 80; s++) for (let f = 0; f < 60; f++) most = Math.max(most, pylonsIn(s * 7919 + 3, f * 1600, (f + 1) * 1600).length);
    expect(most).toBeGreaterThan(4);
    expect(most).toBeLessThanOrEqual(MAX_PYLONS);
  });

  it('is drawn wherever any point of a wire is in the view, and not where a whole span lies off one side', () => {
    const slope = 0.83;
    let seen = 0;
    let hidden = 0;
    for (let i = 0; i < 4000; i++) {
      const r = (k: number): number => hash01(7, i, k);
      const [x, l, nx, nl] = [r(1) * 3000 - 1500, 170 + r(2) * 1000, r(3) * 3000 - 1500, 170 + r(4) * 1000] as const;
      const shown = inView(x, l, nx, nl, slope);
      let there = false;
      for (let k = 0; k <= 200 && !there; k++) there = Math.abs(x + ((nx - x) * k) / 200) <= slope * (l + ((nl - l) * k) / 200);
      if (there) expect(shown).toBe(true);
      if (shown) seen++;
      else hidden++;
    }
    expect(seen).toBeGreaterThan(500);
    expect(hidden).toBeGreaterThan(500);
    expect(inView(905, 200, 1080, 330, slope)).toBe(false);
  });
});
