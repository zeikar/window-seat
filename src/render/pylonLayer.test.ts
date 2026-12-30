import { describe, expect, it } from 'vitest';
import { hash01 } from '../sim/random';
import { inView, MAX_POLE_LINES, MAX_PYLONS, POLE_LINE_PIECES, POLE_LINE_VERTICES, RibbonWriter, writePoleLine } from './pylonLayer';
import { pylonsIn } from '../world/pylons';
import { poleLinesIn } from '../world/trackPoles';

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

  it('has room for every line of wooden poles of a far chunk, each with all its wires (#302)', () => {
    let most = 0;
    for (let s = 0; s < 20; s++) {
      for (let f = 0; f < 20; f++) {
        const lines = poleLinesIn(s * 7919 + 3, f * 1600, (f + 1) * 1600);
        most = Math.max(most, lines.length);
        for (const line of lines) {
          const w = new RibbonWriter(new Float32Array(9000), new Float32Array(9000), new Uint16Array(9000));
          writePoleLine(w, line, f * 1600);
          expect(w.vertices).toBeLessThanOrEqual(POLE_LINE_VERTICES);
          expect(w.indices).toBeLessThanOrEqual(POLE_LINE_PIECES * 12);
        }
      }
    }
    expect(most).toBeGreaterThan(2);
    expect(most).toBeLessThanOrEqual(MAX_POLE_LINES);
  });

  it('widens a wire that runs away from the line up and down, however its two ends differ in height: turned on its side it would be lost from anywhere but its end (#302)', () => {
    for (const [y0, y1] of [[7, 7], [7.4, 7], [7, 7.4]] as const) {
      const w = new RibbonWriter(new Float32Array(60), new Float32Array(60), new Uint16Array(60));
      const normal = (w as unknown as { normal: Float32Array }).normal;
      w.line([[0, y0, -20], [0.1, y1, -48]], 0.02, 0.02, true);
      expect(normal[1]).toBeCloseTo(0.02, 6);
      expect(Math.abs(normal[0]!)).toBeLessThan(1e-6);
    }
  });
});
