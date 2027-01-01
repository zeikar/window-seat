import type { InstancedMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { FIREWORKS } from '../config';
import { GOLDEN_HOUR, NIGHT, RAINY_NIGHT, type Palette } from '../palette';
import { SEASONS } from '../sim/season';
import { showNear, type FireworkShow } from '../world/fireworks';
import { shoreLateral } from '../world/coast';
import { landUseAt } from '../world/landuse';
import { Fireworks } from './fireworks';
import { GLOW, glowShape } from './lampGlow';
import { createLook } from './toon';

const SEED = 7;
const setUp = (palette: Palette = NIGHT, seed = SEED): { fire: Fireworks; mesh: InstancedMesh; show: FireworkShow; numbers: () => number[][] } => {
  const look = createLook(palette);
  const fire = new Fireworks(look, seed);
  const mesh = fire.object as InstancedMesh;
  const numbers = (): number[][] => Array.from({ length: fire.drawn }, (_, i) => [...mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16)]);
  return { fire, mesh, show: showNear(SEED, 4000, 3000)!, numbers };
};

describe('Fireworks', () => {
  it('draws nothing by day, in the rain, or where there is no show', () => {
    for (const palette of [GOLDEN_HOUR, RAINY_NIGHT]) {
      const { fire, mesh, show } = setUp(palette);
      for (let t = 0; t < 30; t += 0.5) {
        fire.update(show.x, t);
        expect(mesh.visible).toBe(false);
      }
    }
    const { fire } = setUp();
    const nowhere = Array.from({ length: 100 }, (_, i) => i * 1000).find((d) => showNear(SEED, d, 4000) === null)!;
    for (let t = 0; t < 30; t += 0.5) {
      fire.update(nowhere, t);
      expect(fire.drawn).toBe(0);
    }
  });

  it('draws one in summer alone (#365)', () => {
    const show = showNear(SEED, 4000, 3000)!;
    for (const season of SEASONS) {
      const fire = new Fireworks(createLook(NIGHT, season), SEED);
      let drawn = 0;
      for (let t = 0; t < 30; t += 0.5) {
        fire.update(show.x, t);
        drawn += fire.drawn;
      }
      expect(drawn > 0, season).toBe(season === 'summer');
    }
  });

  it('draws the show from the time alone, with room for its fullest moment', () => {
    const { fire, show, numbers } = setUp();
    let most = 0;
    let drawn = 0;
    for (let t = 0; t < 300; t += 0.1) {
      fire.update(show.x, t);
      most = Math.max(most, fire.drawn);
      if (fire.drawn > 0) drawn++;
    }
    expect(most).toBeGreaterThan(100);
    expect(most).toBeLessThanOrEqual(0.9 * FIREWORKS.most);
    // On most of the time, and dark between.
    expect(drawn / 3000).toBeGreaterThan(0.6);
    expect(drawn / 3000).toBeLessThan(0.98);
    fire.update(show.x, 41.3);
    const once = numbers();
    expect(once.flat().every(Number.isFinite)).toBe(true);
    fire.update(show.x, 100);
    fire.update(show.x, 41.3);
    expect(numbers()).toEqual(once);
  });

  it('lays its paths on the sea and nowhere else', () => {
    const { fire, show, numbers } = setUp();
    expect(show.sea).toBe(true);
    const shore = shoreLateral(SEED, show.x)!;
    let paths = 0;
    for (let t = 0; t < 60; t += 0.5) {
      fire.update(show.x, t);
      for (const n of numbers().filter((n) => glowShape(n[3]!) === GLOW.dashes)) {
        paths++;
        expect(n[7]).toBeLessThan(-shore);
        expect(n[6]).toBeLessThan(n[7]!);
      }
    }
    expect(paths).toBeGreaterThan(10);
  });

  it('breaks into strokes in a flooded paddy by the train, within its water (#305)', () => {
    // Seed 42 has a show out behind the village at 32.6 km, and a wide paddy by the line there.
    const { fire, numbers } = setUp(NIGHT, 42);
    let strokes = 0;
    for (let t = 0; t < 60; t += 0.5) {
      fire.update(32_340, t);
      for (const n of numbers().filter((n) => glowShape(n[3]!) === GLOW.strokes)) {
        strokes++;
        expect(landUseAt(42, 32_340 + (n[4]! + n[5]!) / 2, -(n[6]! + n[7]!) / 2)?.kind).toBe('paddy');
      }
    }
    expect(strokes).toBeGreaterThan(30);
  });

  it('is calmer under reduced motion', () => {
    const run = (calm: boolean): number => {
      const { fire, show } = setUp();
      fire.calm = calm;
      let sum = 0;
      for (let t = 0; t < 120; t += 0.2) {
        fire.update(show.x, t);
        sum += fire.drawn;
      }
      return sum;
    };
    expect(run(true)).toBeLessThan(run(false) / 2);
    expect(run(true)).toBeGreaterThan(0);
  });
});
