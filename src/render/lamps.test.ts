import { Color, type InstancedMesh, Raycaster, Vector3, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, HUT, LOOP_TRACK_SPACING_M } from '../config';
import { SNOW_LIES } from '../materials';
import { DUSK, GOLDEN_HOUR, LAMP_LIGHTS, NIGHT, SUMMER_DAY, type Palette } from '../palette';
import { REFERENCE_VIEWS } from '../referenceViews';
import type { Season } from '../sim/season';
import { generateChunk } from '../world/generate';
import { generateHamletEdges } from '../world/hamletEdges';
import { getBakedTextures } from './bake';
import { createGlowSquare, GLOW } from './lampGlow';
import { lampLayer, lampsSeen, type LampSeen, lighthouseLevel } from './lamps';
import { applySeason } from './seasonLook';
import { applyPalette, createLook } from './toon';
import { World } from './World';

/** The village at seed 7, a hamlet with houses, vending machines and lamps. */
const VILLAGE_M = 2505;

function lamps(hour: Palette, distance = VILLAGE_M, seed = 7, season: Season = 'summer') {
  const look = createLook(hour, season);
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
    // In spring every paddy mirrors them (#362).
    for (const season of ['summer', 'spring'] as const) for (let at = 0; at < 150 * CHUNK_LENGTH; at += 15 * CHUNK_LENGTH) {
      const { world, meshes } = lamps(NIGHT, at, 7, season);
      for (const m of [...meshes('lamp-pools'), ...meshes('lamp-halos'), ...meshes('street-lamps')]) expect(m.count, `${m.name} near ${at}`).toBeLessThan(m.instanceMatrix.count);
      world.dispose();
    }
  });

  it('leaves the light of a house’s window and of a vending machine plainer and wider on snow, and a street lamp’s where it was (#369)', () => {
    // On the ground: a platform is swept.
    const pools = (season: 'summer' | 'winter', light: string): number[][] => {
      const { world, meshes } = lamps(NIGHT, VILLAGE_M, 7, season);
      const out = lights(meshes('lamp-pools')).filter((l) => Math.floor(l[3]! / 16) === GLOW.pool && Object.keys(LAMP_LIGHTS)[l[3]! % 16] === light && l[13]! < 0.1);
      world.dispose();
      return out;
    };
    for (const [light, wider] of [['window', SNOW_LIES.wider], ['vending', 1]] as const) {
      const [summer, winter] = [pools('summer', light), pools('winter', light)];
      expect(summer.length, light).toBeGreaterThan(0);
      expect(winter.length, light).toBe(summer.length);
      winter.forEach((l, i) => {
        expect(l[8]! / summer[i]![8]!, light).toBeCloseTo(SNOW_LIES.small, 4);
        expect(l[0]! / summer[i]![0]!, light).toBeCloseTo(wider, 4);
      });
    }
    expect(pools('winter', 'street')).toEqual(pools('summer', 'street'));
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

  it('by night brings the ground before a row of vending machines up by little more than before one, and as cold, by a street lamp or not (#333)', () => {
    const linear = (hex: number): number[] => new Color(hex).toArray();
    const ambient = linear(NIGHT.ambient);
    const shade = linear(NIGHT.shadowTint).map((c, k) => c + ambient[k]!);
    shade[0] = Math.max(shade[0]!, 0.52 * shade[1]!);
    const colours = Object.values(LAMP_LIGHTS).map(linear);
    // What a set of pools multiplies the ground at (x, z) by, a colour each, as the glow's shader and its blending have it: each times all before it.
    const brought = (pools: readonly number[][], x: number, z: number): number[] =>
      [0, 1, 2].map((k) =>
        pools.reduce((all, l) => {
          const e = Math.max(1 - 1.08 * (((x - l[12]!) / (1.25 * l[0]!)) ** 2 + ((z - l[14]!) / (1.25 * l[1]!)) ** 2), 0);
          return all * (1 + (0.88 * l[8]! * e * e * (0.35 + 0.65 * e * e) * colours[l[3]! % 16]![k]!) / shade[k]!);
        }, 1));
    const kind = (name: string): number => Object.keys(LAMP_LIGHTS).indexOf(name);
    const one = brought([[2.6, 2.6, 0, kind('vending'), 0, 0, 0, 0, 0.55, 0, 0, 0, 0, 0, 0, 1]], 0, 0);
    let [machines, rows, byLamp] = [0, 0, 0];
    // Rows of one, two and three, side-on and facing the line, alone and by a lamp; one laid across a chunk's end from its far end; and two threes that face each other across a lane.
    for (const [seed, at] of [[11, 2700], [11, 5455], [37, 2434], [1, 71_400], [424_242, 32_887]] as const) {
      const { world, meshes } = lamps(NIGHT, at, seed);
      // All along the line: a row's pool may lie past its chunk's end.
      const starts = meshes('lamp-pools').map((mesh) => CHUNK_LENGTH * Math.round((at - mesh.getWorldPosition(new Vector3()).x) / CHUNK_LENGTH));
      const pools = meshes('lamp-pools').flatMap((mesh, i) => lights([mesh]).map((l) => (l[12]! += starts[i]!, l))).filter((l) => Math.floor(l[3]! / 16) === GLOW.pool && [kind('street'), kind('vending')].includes(l[3]! % 16));
      for (const m of starts.flatMap((start) => generateChunk(seed, start / CHUNK_LENGTH).middle.vendingMachines.map((v) => ({ ...v, x: start + v.x })))) {
        machines++;
        for (const out of [0.6, 1.3, 2]) {
          const ground = brought(pools, m.x + Math.sin(m.rotation) * out, -m.lateral + Math.cos(m.rotation) * out);
          const where = `${out} m before ${m.x.toFixed(1)}, ${m.lateral.toFixed(1)} m out`;
          for (const k of [0, 1, 2]) expect(ground[k]! / one[k]!, where).toBeLessThan(2.25);
          expect(ground[0]! / ground[2]! / (one[0]! / one[2]!), where).toBeLessThan(1.25);
          // And lit it is still.
          if (out === 1.3) expect(ground[1]! / one[1]!, where).toBeGreaterThan(0.95);
        }
      }
      // Those of the villages: a platform's lies higher.
      rows += pools.filter((l) => l[3]! % 16 === kind('vending') && l[13]! < 0.5).length;
      byLamp += pools.filter((l) => l[3]! % 16 === kind('street') && l[0]! < 6).length;
      world.dispose();
    }
    expect(rows).toBeGreaterThan(10);
    expect(machines).toBeGreaterThan(rows);
    expect(byLamp).toBeGreaterThan(5);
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

  it('is mirrored in no dry paddy, in all of them in spring, and as before once it is summer again (#362)', () => {
    // No river runs there: what is mirrored is in the paddies.
    const { look, world, meshes } = lamps(NIGHT, 28_500, 71);
    const mirrored = (): number[][] => lights(meshes('lamp-halos')).filter((l) => ([GLOW.strokes, GLOW.streak] as number[]).includes(Math.floor(l[3]! / 16)));
    const all = (): number[][] => lights([...meshes('lamp-pools'), ...meshes('lamp-halos')]);
    const put = (season: Season): void => {
      applySeason(look, season);
      world.renew();
    };
    const summer = all();
    const count = mirrored().length;
    expect(count).toBeGreaterThan(30);
    for (const season of ['autumn', 'winter', 'spring', 'summer'] as const) {
      put(season);
      if (season === 'spring') expect(mirrored().length, season).toBeGreaterThan(count);
      else if (season !== 'summer') {
        expect(mirrored(), season).toEqual([]);
        // The lamps themselves, and their light on the ground, are there all the same.
        expect(all().length, season).toBe(summer.length - count);
      }
    }
    expect(all()).toEqual(summer);
    world.dispose();
    // Set out with a season, they are as turned to it.
    const late = lamps(NIGHT, 28_500, 71, 'spring');
    put('spring');
    expect(lights([...late.meshes('lamp-pools'), ...late.meshes('lamp-halos')])).toEqual(all());
    late.world.dispose();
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
