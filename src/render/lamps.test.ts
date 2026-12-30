import { type InstancedMesh, Raycaster, Vector3, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, HUT, LOOP_TRACK_SPACING_M } from '../config';
import { DUSK, GOLDEN_HOUR, LAMP_LIGHTS, NIGHT, SUMMER_DAY, type Palette } from '../palette';
import { REFERENCE_VIEWS } from '../referenceViews';
import { generateHamletEdges } from '../world/hamletEdges';
import { getBakedTextures } from './bake';
import { createGlowSquare, GLOW } from './lampGlow';
import { lampLayer, lampsSeen, type LampSeen, lighthouseLevel } from './lamps';
import { applyPalette, createLook } from './toon';
import { World } from './World';

/** The village at seed 7, a hamlet with houses, vending machines and lamps. */
const VILLAGE_M = 2505;

function lamps(hour: Palette, distance = VILLAGE_M, seed = 7) {
  const look = createLook(hour);
  const world = new World(look, getBakedTextures(), { seed, layers: { middle: [lampLayer], far: [] } });
  world.prime(distance);
  const meshes = (name: string): InstancedMesh[] => {
    const out: InstancedMesh[] = [];
    world.object.traverse((o) => void (o.name === name && out.push(o as InstancedMesh)));
    return out;
  };
  return { look, world, meshes };
}
/** The numbers of every light a set of meshes holds (lampGlow.ts, writeGlow). */
const lights = (meshes: readonly InstancedMesh[]): number[][] =>
  meshes.flatMap((m) => Array.from({ length: m.count }, (_, i) => [...(m.instanceMatrix.array as Float32Array).subarray(i * 16, i * 16 + 16)]));

describe('the lamps’ light (#139)', () => {
  it('draws nothing at an hour without lamps, and two draws a slot at one with them', () => {
    const { look, world, meshes } = lamps(GOLDEN_HOUR);
    const materials = (): boolean[] => [...new Set([...meshes('lamp-pools'), ...meshes('lamp-halos')].map((m) => m.material as ShaderMaterial))].map((m) => m.visible);
    expect(materials()).toEqual([false, false]);
    for (const [hour, lit] of [[DUSK, true], [SUMMER_DAY, false], [NIGHT, true]] as const) {
      applyPalette(look, hour);
      world.update(VILLAGE_M, 0, 0);
      expect(materials()).toEqual([lit, lit]);
    }
    world.dispose();
  });

  it('comes on lamp by lamp as the evening goes on, more at every step, and all of it by night', () => {
    const { world, meshes } = lamps(NIGHT);
    const all = lights([...meshes('lamp-pools'), ...meshes('lamp-halos')]);
    expect(all.length).toBeGreaterThan(60);
    let before = 0;
    for (const lampsOn of [0.2, 0.4, 0.6, 0.8, 1]) {
      const on = all.filter((l) => l[2]! + 0.02 <= lampsOn).length;
      expect(on, `at ${lampsOn}`).toBeGreaterThan(before);
      before = on;
    }
    expect(before).toBe(all.length);
    // Each a shape and a colour there is, of some size.
    for (const l of all) {
      expect(Object.values(GLOW)).toContain(Math.floor(l[3]! / 16));
      expect(l[3]! % 16).toBeLessThan(Object.keys(LAMP_LIGHTS).length);
      expect(l[0]! > 0 && l[1]! > 0).toBe(true);
    }
    world.dispose();
  });

  it('has room for every chunk’s, and leaves none out', () => {
    for (let at = 0; at < 150 * CHUNK_LENGTH; at += 15 * CHUNK_LENGTH) {
      const { world, meshes } = lamps(NIGHT, at);
      for (const m of [...meshes('lamp-pools'), ...meshes('lamp-halos'), ...meshes('street-lamps')]) expect(m.count, `${m.name} near ${at}`).toBeLessThan(m.instanceMatrix.count);
      world.dispose();
    }
  });

  it('by night lights the hedge or the wall a lane’s lamp stands before, and nothing where there is none (#305)', () => {
    let lit = 0;
    for (const [seed, at] of [[11, 9000], [42, 20_650], [7, VILLAGE_M]] as const) {
      const { world, meshes } = lamps(NIGHT, at, seed);
      for (const l of lights(meshes('lamp-pools')).filter((l) => Math.floor(l[3]! / 16) === GLOW.wall && l[11] === 1)) {
        lit++;
        const x = l[12]!;
        const near = (from: number): boolean => generateHamletEdges(seed, from, from + CHUNK_LENGTH).some((e) => {
          const [x0, x1] = [e.x0 + from, e.x1 + from];
          // Just this side of it, as tall as it is, and no farther along than it runs.
          return e.axis === 'along' && Math.abs(-l[14]! - e.lateral0 + 0.12) < 1e-3 && Math.abs(2 * l[13]! - e.height) < 1e-3 && Math.abs(x1 - x0 - (l[5]! - l[4]!)) < 1e-3;
        });
        expect(Array.from({ length: 12 }, (_, i) => (Math.floor(at / CHUNK_LENGTH) + i - 6) * CHUNK_LENGTH).some(near), `at ${x} of ${at}`).toBe(true);
      }
      world.dispose();
    }
    expect(lit).toBeGreaterThan(2);
  });

  it('lies in strokes in the flooded paddies before the windows, straight under them and within the water (#305)', () => {
    const { world, meshes } = lamps(NIGHT, 28_500, 71);
    const strokes = lights(meshes('lamp-halos')).filter((l) => Math.floor(l[3]! / 16) === GLOW.strokes);
    expect(strokes.length).toBeGreaterThan(30);
    for (const l of strokes) {
      // Its water lies this side of the lamp.
      expect(-l[7]!).toBeLessThan(-l[14]!);
      expect(l[5]! - l[4]!).toBeGreaterThan(1);
      expect(l[10]).toBeGreaterThanOrEqual(0);
      expect(l[10]).toBeLessThan(1);
      // It is seen by one way at least, and the paddies are level.
      expect(l[15]).toBeGreaterThan(0);
      expect(l[15]).toBeLessThan(2 ** 24);
      expect([l[1], l[11]]).toEqual([100, 0]);
    }
    // The dusk's own streaks go as they come.
    for (const l of lights(meshes('lamp-halos')).filter((l) => Math.floor(l[3]! / 16) === GLOW.streak)) expect(l[11]).toBe(-1);
    world.dispose();
  });

  it('lies in streaks on wet ground, and only on that (#190)', () => {
    const { look, world, meshes } = lamps(NIGHT);
    const wet = (): number => lights(meshes('lamp-halos')).filter((l) => Math.floor(l[3]! / 16) === GLOW.wet).length;
    world.update(VILLAGE_M, 0, 0);
    const dry = lights(meshes('lamp-halos')).length;
    expect(wet()).toBe(0);
    look.uniforms.uWet.value = 0.5;
    world.update(VILLAGE_M, 0, 0);
    expect(wet()).toBeGreaterThan(3);
    expect(lights(meshes('lamp-halos')).length - wet()).toBe(dry);
    look.uniforms.uWet.value = 0;
    world.update(VILLAGE_M, 0, 0);
    expect(wet()).toBe(0);
    world.dispose();
  });

  it('shows the drops on the window its brightest lamps, none of which comes or goes at once (#190)', () => {
    const { look, world } = lamps(NIGHT);
    const out: LampSeen[] = Array.from({ length: 4 }, () => ({ at: new Vector3(), light: 'street' as const, bright: 0 }));
    const at = (distance: number): Map<string, number> => {
      world.update(distance, 0, 0);
      world.object.updateMatrixWorld(true);
      lampsSeen(look, out);
      return new Map(out.filter((l) => l.bright > 0).map((l) => [`${(distance - l.at.x).toFixed(1)} ${l.at.z.toFixed(1)}`, l.bright]));
    };
    let before = at(VILLAGE_M);
    let most = 0;
    for (let d = 0.25; d < 60; d += 0.25) {
      const now = at(VILLAGE_M + d);
      for (const key of new Set([...before.keys(), ...now.keys()])) expect(Math.abs((now.get(key) ?? 0) - (before.get(key) ?? 0)), `${key} at ${d}`).toBeLessThan(0.15);
      most = Math.max(most, ...now.values());
      before = now;
    }
    expect(most).toBeGreaterThan(0.1);
    applyPalette(look, SUMMER_DAY);
    expect(at(VILLAGE_M).size).toBe(0);
    world.dispose();
  });

  it('lights the boards of a waiting hut from inside, no wider than its wall (#168)', () => {
    const { world, meshes } = lamps(NIGHT, REFERENCE_VIEWS.facing.freeze);
    const wall = lights(meshes('lamp-pools')).filter((l) => Math.floor(l[3]! / 16) === GLOW.wall && l[11] === 0);
    expect(wall).toHaveLength(1);
    const [light] = wall;
    expect(light![0]).toBeCloseTo(HUT.widthM / 2 - HUT.inset.end, 5);
    // In front of the back wall, behind the front one, across the loop.
    const lateral = -light![14]! - LOOP_TRACK_SPACING_M;
    expect(lateral).toBeLessThan(HUT.backM - HUT.inset.back);
    expect(lateral).toBeGreaterThan(HUT.frontM + HUT.inset.front);
    world.dispose();
  });

  it('turns a lighthouse’s lamp with the ride’s time and nothing else, and stands still with it (#301)', () => {
    // The bay of seed 7, its lighthouse in view.
    const at = 21_590;
    const { world, meshes } = lamps(NIGHT, at);
    const strengths = (): number[] => lights(meshes('lamp-halos')).map((l) => l[8]!);
    world.update(at, 0, 0);
    const first = strengths();
    world.update(at, 0, 0);
    expect(strengths()).toEqual(first);
    world.update(at, 2.5, 0);
    const later = strengths();
    const changed = later.filter((s, i) => s !== first[i]);
    // Its halo and its path on the water.
    expect(changed).toHaveLength(2);
    for (const s of changed) expect(s).toBeGreaterThan(0);
    world.dispose();
    // Once a turn it comes round, slowly enough to be no flash, and is never quite out.
    let most = 0;
    for (let t = 0; t < 7; t += 1 / 60) most = Math.max(most, Math.abs(lighthouseLevel(t + 1 / 60) - lighthouseLevel(t)));
    expect(most).toBeLessThan(0.03);
    expect(lighthouseLevel(0)).toBe(1);
    expect(lighthouseLevel(3.5)).toBeLessThan(0.01);
  });

  it('is no body: no ray meets it, and no box round it grows', () => {
    const square = createGlowSquare();
    square.computeBoundingBox();
    expect(square.boundingBox!.getSize(new Vector3()).length()).toBe(0);
    const { world, meshes } = lamps(NIGHT);
    world.object.updateMatrixWorld(true);
    const found = [...meshes('lamp-pools'), ...meshes('lamp-halos')];
    for (let k = 0; k < 40; k++) {
      const ray = new Raycaster(new Vector3(0, 3.7, 0), new Vector3((k - 20) / 40, -0.15, -1).normalize());
      expect(ray.intersectObjects(found, false)).toEqual([]);
    }
    world.dispose();
  });
});
