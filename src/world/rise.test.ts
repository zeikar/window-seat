import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, POLE_HEIGHT, TRACK_BED_HEIGHT, TRACK_RISE, TRACK_RISE_MAX_M } from '../config';
import { cuttingsIn } from './cutting';
import { generateChunk } from './generate';
import { featuresIn } from './line';
import { trackRise } from './rise';

const SEEDS = [1, 3, 7, 11, 2024];
const LINE_M = 30_000;

describe("the line's rise and fall (#256)", () => {
  it('lies low at everything built to its usual height, and a while to either side', () => {
    for (const seed of SEEDS) {
      const places = [
        ...featuresIn(seed, 0, LINE_M).map((f) => [f.start, f.end, TRACK_RISE.keepM[f.kind]] as const),
        ...featuresIn(seed, 0, LINE_M).flatMap((f) => (f.kind === 'station' && f.loop ? [[f.loop.start, f.loop.end, TRACK_RISE.keepM.station] as const] : [])),
        ...cuttingsIn(seed, 0, LINE_M).map((c) => [c.x0, c.x1, TRACK_RISE.keepM.cutting] as const),
      ];
      expect(places.length).toBeGreaterThan(20);
      for (const [from, to, keep] of places) for (let d = from - keep; d <= to + keep; d += 5) expect(trackRise(seed, d), `seed ${seed} at ${d}`).toBe(0);
    }
  });

  it('climbs as a country line does: under 33 in a thousand, with no kink, and never past its highest', () => {
    let high = 0;
    for (const seed of SEEDS) {
      let last = trackRise(seed, 0);
      let grade = 0;
      for (let d = 2; d < LINE_M; d += 2) {
        const now = trackRise(seed, d);
        const next = (now - last) / 2;
        expect(now).toBeGreaterThanOrEqual(0);
        expect(now).toBeLessThanOrEqual(TRACK_RISE_MAX_M);
        expect(Math.abs(next)).toBeLessThan(0.033);
        // The eye is pressed down or lifted by less than an eighth of its weight at full speed.
        if (d > 2) expect((Math.abs(next - grade) / 2) * CRUISE_SPEED ** 2).toBeLessThan(1.25);
        grade = next;
        last = now;
        if (now > 2) high++;
      }
    }
    // High for a good part of the way, and low for more of it.
    const share = high / ((SEEDS.length * LINE_M) / 2);
    expect(share).toBeGreaterThan(0.2);
    expect(share).toBeLessThan(0.5);
  });

  it('takes the bank and the poles up with it, and leaves the land', () => {
    let raised = 0;
    for (let k = 0; k < 120; k++) {
      const { start, near } = generateChunk(7, k);
      for (const s of near.embankment) expect(s.height).toBeCloseTo(TRACK_BED_HEIGHT + trackRise(7, start + s.x), 9);
      for (const p of near.poles) {
        const up = trackRise(7, start + p.x);
        if (up > 2.5) raised++;
        expect(p.height).toBeCloseTo(POLE_HEIGHT + up, 9);
        // The bank's foot stays short of the poles.
        const bank = near.embankment.reduce((a, s) => (Math.abs(s.x - p.x) < Math.abs(a.x - p.x) ? s : a));
        if (near.stations.length === 0) expect(bank.toeHalfWidth).toBeLessThan(p.lateral - 0.5);
      }
    }
    expect(raised).toBeGreaterThan(20);
  });
});
