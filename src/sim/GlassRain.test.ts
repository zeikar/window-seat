import { describe, expect, it } from 'vitest';
import { GLASS_RAIN, RAIN } from '../config';
import { GlassRain, leanAt, WAKE_POINTS, type GlassWeather } from './GlassRain';

const PANE = { x0: -2, x1: 2, y0: 0.7, y1: 2 };
const weather = (over: Partial<GlassWeather> = {}): GlassWeather => ({ rain: 0.85, speed: 0, bump: 0, calm: false, ...over });
const glass = (seed = 7): GlassRain => new GlassRain(seed, PANE, RAIN.beads, RAIN.runners);
const KMH = 1 / 3.6;

/** The way the runners went over `seconds`, summed (m). */
function runs(w: GlassWeather, seconds: number, dt = 1 / 60): { x: number; y: number; far: number } {
  const g = glass();
  g.settle(w);
  const out = { x: 0, y: 0, far: 0 };
  for (let t = 0; t < seconds; t += dt) {
    g.update(dt, w);
    for (let i = 0; i < g.runners.r.length; i++) {
      if (g.runners.r[i]! <= 0) continue;
      out.x += g.runners.vx[i]! * dt;
      out.y += g.runners.vy[i]! * dt;
      out.far += Math.hypot(g.runners.vx[i]!, g.runners.vy[i]!) * dt;
    }
  }
  return out;
}

const state = (g: GlassRain): number[] => [...g.beads.x, ...g.beads.r, ...g.runners.x, ...g.runners.y, ...g.wake.x, ...g.wake.age];

describe('GlassRain (#190)', () => {
  it('runs down at a stop, and back towards frame right with speed, nearly level at a line speed', () => {
    const still = runs(weather(), 20);
    expect(still.y).toBeLessThan(-0.8 * still.far);
    expect(Math.abs(still.x)).toBeLessThan(0.3 * still.far);
    const fast = runs(weather({ speed: 100 * KMH }), 20);
    expect(fast.x).toBeGreaterThan(0.9 * fast.far);
    expect(fast.y).toBeLessThan(0);
    expect(fast.far).toBeGreaterThan(2 * still.far);
    for (let v = 0; v < 40; v++) expect(leanAt(v + 1)).toBeGreaterThan(leanAt(v));
    expect(leanAt(0)).toBe(0);
    expect(leanAt(100)).toBeLessThan(Math.PI / 2);
  });

  it('is the same rain at 30 and at 60 frames a second, and for the same seed', () => {
    const [a, b] = [glass(), glass()];
    const w = weather({ speed: 60 * KMH });
    for (let i = 0; i < 600; i++) a.update(1 / 60, w);
    for (let i = 0; i < 300; i++) b.update(1 / 30, w);
    expect(state(b)).toEqual(state(a));
    expect(a.count.beads).toBeGreaterThan(20);
    const other = glass(8);
    for (let i = 0; i < 300; i++) other.update(1 / 30, w);
    expect(state(other)).not.toEqual(state(a));
  });

  it('settles into the same glass each time, and wipes it where no rain falls', () => {
    const [a, b] = [glass(), glass()];
    const w = weather({ speed: 60 * KMH });
    a.settle(w);
    b.settle(weather());
    for (let i = 0; i < 90; i++) b.update(1 / 60, weather());
    b.settle(w);
    expect(state(b)).toEqual(state(a));
    b.settle({ ...w, rain: 0 });
    expect([b.dry, b.count]).toEqual([true, { beads: 0, runners: 0 }]);
  });

  it('leaves most of the glass clear, however long it rains', () => {
    for (const speed of [0, 60 * KMH, 100 * KMH]) {
      const g = glass();
      g.settle(weather({ speed }), 240);
      const area = (4 * 1.3) as number;
      let covered = 0;
      for (const r of [...g.beads.r, ...g.runners.r]) {
        covered += Math.PI * r * r;
        expect(r).toBeLessThanOrEqual(GLASS_RAIN.run.most);
      }
      expect(covered / area, `${speed} m/s`).toBeLessThan(0.02);
      expect(g.count.beads, `${speed} m/s`).toBeGreaterThan(25);
      expect(g.count.beads, `${speed} m/s`).toBeLessThan(RAIN.beads);
    }
  });

  it('takes no new drops where none fall, and dries', () => {
    const g = glass();
    const w = weather({ speed: 60 * KMH });
    g.settle(w);
    const before = g.count.beads;
    expect(before).toBeGreaterThan(0);
    const dry = { ...w, rain: 0 };
    let last = Infinity;
    for (let s = 0; s < 30; s++) {
      for (let i = 0; i < 60; i++) g.update(1 / 60, dry);
      const { beads, runners } = g.count;
      // A runner may leave a few behind as it goes.
      expect(beads + runners).toBeLessThanOrEqual(last + 8);
      last = beads + runners;
    }
    expect(g.dry).toBe(true);
    const at = state(g);
    g.update(1 / 60, dry);
    expect(state(g)).toEqual(at);
  });

  it('moves smoothly: no runner jumps, nor its wake', () => {
    const g = glass();
    const w = weather({ speed: 100 * KMH });
    g.settle(w);
    const { x, y, r } = g.runners;
    for (let i = 0; i < 600; i++) {
      const [x0, y0, r0] = [[...x], [...y], [...r]];
      g.update(1 / 60, { ...w, bump: i % 40 < 5 ? 1 : 0 });
      for (let k = 0; k < r.length; k++) {
        if (r0[k]! <= 0 || r[k]! <= 0) continue;
        expect(Math.hypot(x[k]! - x0[k]!, y[k]! - y0[k]!)).toBeLessThan(0.05);
      }
    }
    expect(g.wake.x.length).toBe(RAIN.runners * WAKE_POINTS);
  });

  it('is calmer with less motion: fewer runners, and slower', () => {
    const w = weather({ speed: 60 * KMH });
    expect(runs({ ...w, calm: true }, 30).far).toBeLessThan(0.5 * runs(w, 30).far);
  });

  it('has a few flakes of snow on it, none of which runs: each melts where it stuck, to a smaller drop that dries (#369)', () => {
    const snow = weather({ speed: 60 * KMH, snow: true });
    const g = glass();
    g.settle(snow);
    const seen: number[] = [];
    for (let i = 0; i < 60 * 60; i++) {
      g.update(1 / 60, snow);
      seen.push(g.count.beads);
      expect(g.count.runners).toBe(0);
    }
    expect(Math.max(...seen)).toBeLessThan(40);
    expect(Math.min(...seen)).toBeGreaterThan(3);
    expect([...g.beads.ice].filter((ice) => ice > 0).length).toBeGreaterThan(2);
    // One, from the moment it sticks.
    const one = glass();
    while (one.dry) one.update(1 / 60, snow);
    const k = one.beads.r.findIndex((r) => r > 0);
    const [x, y, full] = [one.beads.x[k]!, one.beads.y[k]!, one.beads.full[k]!];
    const none = weather({ rain: 0, snow: true });
    let [ice, melted] = [1, 0];
    while (one.beads.r[k]! > 0) {
      one.update(1 / 60, none);
      expect(one.beads.ice[k]!).toBeLessThanOrEqual(ice);
      ice = one.beads.ice[k]!;
      if (ice === 0 && melted === 0) melted = one.beads.full[k]!;
      if (one.beads.r[k]! > 0) expect([one.beads.x[k], one.beads.y[k]]).toEqual([x, y]);
    }
    expect(melted).toBeLessThan(0.7 * full);
    expect(melted).toBeGreaterThan(0.4 * full);
    expect(one.dry).toBe(true);
  });
});
