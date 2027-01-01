import { describe, expect, it } from 'vitest';
import { CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, RIDGE_LAYERS, TRAVEL_SCREEN_X, VIEW_HALF_WIDTH_TAN } from '../../config';
import { LAND_IN_WATER } from '../../materials';
import { GOLDEN_HOUR } from '../../palette';
import { generateChunk, ridgeHeight, type ChunkDescription } from '../../world/generate';
import { getBakedTextures } from '../bake';
import { applySeason } from '../seasonLook';
import { createLook } from '../toon';
import { STRIP_M } from '../vegetation/leafStands';
import { createGroundMaterial } from '../worldMaterials';
import { bearing, crownShare, eyeOverWater, HILL_BEARINGS, LAND_REACH, LandMirror, mirroredTrees, packed, unpacked, WOOD_BEARINGS, writeLandMirror } from './landMirror';

// The land standing upside down in the paddies (#302): its silhouettes, bearing by bearing.

const EYE = eyeOverWater(1.4);
const place = (d: number, lateral: number, height: number, crown: number): Pick<ChunkDescription, 'index' | 'middle'> =>
  ({ index: Math.floor(d / 200), middle: { trees: [{ kind: 'broadleaf', x: d - Math.floor(d / 200) * 200, lateral, height, crown, rotation: 0 }], stationTrees: [] } }) as unknown as ChunkDescription;

/** The woods' silhouette alone of the ridges, and with a tree put before them. */
function withTree(at: number, distance: number, lateral: number, height: number, crown: number): { bare: Float32Array; tree: Float32Array } {
  const [bare, tree] = [new LandMirror(7), new LandMirror(7)];
  tree.hold(place(at, lateral, height, crown));
  for (const land of [bare, tree]) land.update(distance, EYE);
  return { bare: bare.woods, tree: tree.woods };
}

describe('the land in the paddies’ water', () => {
  it('reaches past the window’s edges, and its eye is ours', () => {
    expect(LAND_REACH).toBeGreaterThan(VIEW_HALF_WIDTH_TAN);
    expect(bearing(0, WOOD_BEARINGS)).toBe(-LAND_REACH);
    expect(bearing(WOOD_BEARINGS - 1, WOOD_BEARINGS)).toBeCloseTo(LAND_REACH);
    expect(eyeOverWater(0)).toBe(CAMERA_HEIGHT);
  });

  it('stands as high as the ridges behind it do, drawn out towards the eye', () => {
    const land = new LandMirror(7);
    land.update(5000, EYE);
    for (let i = 0; i < HILL_BEARINGS; i += 5) {
      const most = Math.max(...[2, 3].map((layer) => {
        const away = RIDGE_LAYERS[layer]!.depth + CAMERA_ACROSS_AISLE;
        return (LAND_IN_WATER.stretch * (ridgeHeight(7, layer, 5000 + TRAVEL_SCREEN_X * bearing(i, HILL_BEARINGS) * away) + EYE)) / away;
      }));
      expect(land.hills[i]!).toBeCloseTo(most, 2);
    }
    // The woods are the higher in the water, being the nearer.
    expect(Math.max(...land.woods)).toBeGreaterThan(0.05);
  });

  it('has the wooded hills as they stand, their round backs and the saddles between them (#353)', () => {
    let off = 0;
    for (const seed of [7, 23, 808]) {
      const land = new LandMirror(seed);
      for (let at = 3000; at < 12_000; at += 410) {
        land.update(at, EYE);
        for (let i = 0; i < WOOD_BEARINGS; i++) {
          const away = [0, 1].map((layer) => RIDGE_LAYERS[layer]!.depth + CAMERA_ACROSS_AISLE);
          const heights = away.map((m, layer) => ridgeHeight(seed, layer, at + TRAVEL_SCREEN_X * bearing(i, WOOD_BEARINGS) * m));
          // Away from the sea, where they sink out of the picture.
          if (Math.min(...heights) < 3) continue;
          const most = Math.max(...heights.map((h, layer) => (LAND_IN_WATER.stretch * (h + EYE + LAND_IN_WATER.crownsM)) / away[layer]!));
          off = Math.max(off, Math.abs(land.woods[i]! - most));
        }
      }
    }
    // Within half a crown's height, at the farther ridge.
    expect(off).toBeLessThan((LAND_IN_WATER.stretch * 2.4) / RIDGE_LAYERS[1]!.depth);
  });

  it('mirrors a tree beyond the water at its own bearing, the higher the nearer, and moves it as the train does', () => {
    const middleOf = (d: number, lateral: number): number => {
      const { bare, tree } = withTree(1040, d, lateral, 12, 4);
      let best = 0;
      for (let i = 1; i < WOOD_BEARINGS; i++) if (tree[i]! - bare[i]! > tree[best]! - bare[best]!) best = i;
      expect(tree[best]!).toBeGreaterThan(bare[best]!);
      return bearing(best, WOOD_BEARINGS);
    };
    for (const d of [1000, 1040, 1080]) expect(middleOf(d, 60)).toBeCloseTo((TRAVEL_SCREEN_X * (1040 - d)) / (60 + CAMERA_ACROSS_AISLE), 1);
    const near = withTree(1000, 1000, 40, 12, 4).tree;
    const far = withTree(1000, 1000, 90, 12, 4).tree;
    expect(Math.max(...near)).toBeGreaterThan(1.5 * Math.max(...far));
  });

  it('never jumps from one frame to the next, whatever comes and goes', () => {
    const land = new LandMirror(11);
    for (let k = 16; k < 26; k++) land.hold(generateChunk(11, k));
    let last: Float32Array | null = null;
    for (let d = 3800; d < 4300; d += 0.28) {
      land.update(d, EYE);
      if (last) {
        let sum = 0;
        for (let i = 0; i < WOOD_BEARINGS; i++) {
          const step = Math.abs(land.woods[i]! - last[i]!);
          // A near tree's own side passing a bearing is the most.
          expect(step, `${d} m, ${i}`).toBeLessThan(0.12);
          sum += step;
        }
        expect(sum / WOOD_BEARINGS, `${d} m`).toBeLessThan(0.006);
      }
      last = land.woods.slice();
    }
  });

  it('holds a grove with its crowns’ heads and its gate in sight, and the low sun behind it', () => {
    const chunk = [0, 1, 2, 3, 4].map((k) => generateChunk(5, k)).find((c) => c.middle.groves.length > 0)!;
    const gate = chunk.middle.groves[0]!.parts.find((q) => q.kind === 'torii' || q.kind === 'toriiStone')!;
    const at = chunk.index * 200 + gate.x;
    const land = new LandMirror(5);
    land.hold(chunk);
    for (const raised of [0, 1.4, 3]) {
      const eye = eyeOverWater(raised);
      land.update(at, eye);
      // The water before it lies between its own near edge and the verge.
      const [far, near] = [chunk.middle.groves[0]!.rise.lateral0, 24].map((lateral) => eye / (lateral + CAMERA_ACROSS_AISLE)) as [number, number];
      const over = Array.from({ length: 9 }, (_, i) => land.woods[WOOD_BEARINGS / 2 - 4 + i]!);
      expect(Math.min(...over), `${raised} m`).toBeGreaterThan(far);
      expect(Math.max(...over), `${raised} m`).toBeLessThan(near);
      expect(land.gate.x).toBeCloseTo(0, 6);
      expect(land.gate.w).toBeGreaterThan(land.gate.z);
      expect(land.gate.w).toBeLessThan(near);
    }
    land.update(at - 10, EYE);
    expect(Math.sign(land.gate.x)).toBe(TRAVEL_SCREEN_X);
    // The sun low behind it lays no path; high over it, or behind the train, it does.
    for (const [sun, open] of [[{ x: 0, y: 0.1, z: -1 }, 0], [{ x: 0, y: 2, z: -1 }, 1], [{ x: 0, y: 0.1, z: 1 }, 1]] as const) {
      land.update(at, EYE, sun);
      expect(land.open).toBe(open);
    }
    let last = -1;
    for (let d = at - 60; d < at + 60; d += 0.28) {
      land.update(d, EYE, { x: 0, y: 0.1, z: -1 });
      if (last >= 0) expect(Math.abs(land.open - last)).toBeLessThan(0.3);
      last = land.open;
    }
    land.update(at + 1500, EYE);
    expect(land.gate.w).toBe(0);
  });

  it('is the same wherever the ride came from', () => {
    const [here, passed] = [new LandMirror(7), new LandMirror(7)];
    for (let d = 0; d < 6000; d += 250) passed.update(d, EYE);
    here.update(6000, EYE);
    passed.update(6000, EYE);
    expect(passed.woods).toEqual(here.woods);
    expect(passed.hills).toEqual(here.hills);
  });

  it('leaves out what is low, near, or no tree, and lets passed chunks go', () => {
    const tree = place(100, 60, 8, 3).middle.trees[0]!;
    const list = (over: object): Float32Array => mirroredTrees({ middle: { trees: [{ ...tree, ...over }], stationTrees: [] } } as unknown as ChunkDescription);
    expect(list({}).length).toBe(5);
    for (const over of [{ height: 1.2 }, { lateral: 21 }, { verge: 'weeds' }]) expect(list(over).length, JSON.stringify(over)).toBe(0);
    const land = new LandMirror(7);
    for (let k = 0; k < 40; k++) land.hold(place(200 * k + 5, 60, 8, 3));
    expect((land as unknown as { trees: Map<number, unknown> }).trees.size).toBeLessThan(20);
  });

  it('has the trees in blossom beside the woods, in the same numbers, in a season that has some (#367)', () => {
    const chunk = Array.from({ length: 60 }, (_, k) => generateChunk(7, k)).find((c) => mirroredTrees(c, 'spring').filter((_, i) => i % 5 === 4).includes(2))!;
    const look = createLook(GOLDEN_HOUR);
    const { waves, grass } = getBakedTextures();
    const { uniforms } = createGroundMaterial(look, waves, grass);
    const read = (): number[] => (uniforms.uLandWoods!.value as { toArray(): number[] }[]).flatMap((v) => v.toArray());
    const land = new LandMirror(7);
    land.hold(chunk, 'spring');
    let seen = 0;
    for (let d = 0; d <= 200; d += 20) {
      land.update(chunk.start + d, EYE);
      // No higher than the woods they are of.
      land.blossom.forEach((b, i) => expect(b).toBeLessThanOrEqual(land.woods[i]!));
      if (Math.max(...land.blossom) > 0) seen++;
      writeLandMirror(uniforms, land, 0);
      expect(read()).toEqual([...land.woods]);
      applySeason(look, 'spring');
      writeLandMirror(uniforms, land, 0);
      read().forEach((pair, i) => {
        const [wood, blossom] = unpacked(pair);
        expect(Math.abs(wood - land.woods[i]!)).toBeLessThan(0.0002);
        expect(Math.abs(blossom - Math.min(land.blossom[i]!, 1))).toBeLessThan(0.001);
      });
      applySeason(look, 'summer');
    }
    expect(seen).toBeGreaterThan(3);
    for (const [wood, blossom] of [[0, 0], [2.5, 1], [0.123, 0.999]] as const) expect(unpacked(Math.fround(packed(wood, blossom)))[1]).toBeCloseTo(blossom, 2);
    // Another season in force has the same chunks' trees without.
    land.renew('summer');
    land.update(chunk.start + 100, EYE);
    expect(Math.max(...land.blossom)).toBe(0);
  });

  it('rounds a broad crown and brings a cedar to a point', () => {
    for (const pointed of [true, false]) {
      expect(crownShare(0, pointed)).toBe(1);
      expect(crownShare(1, pointed)).toBe(0);
      expect(crownShare(-2, pointed)).toBe(0);
    }
    expect(crownShare(0.5, false)).toBeGreaterThan(crownShare(0.5, true));
  });

  it('is what the ground’s shader reads, in tones that follow the hour', () => {
    const look = createLook(GOLDEN_HOUR);
    const { waves, grass } = getBakedTextures();
    const { uniforms } = createGroundMaterial(look, waves, grass);
    const land = new LandMirror(7);
    land.update(500, EYE);
    writeLandMirror(uniforms, land, 3700);
    expect((uniforms.uLandWoods!.value as { toArray(): number[] }[]).flatMap((v) => v.toArray())).toEqual([...land.woods]);
    expect((uniforms.uLandHills!.value as { toArray(): number[] }[]).flatMap((v) => v.toArray())).toEqual([...land.hills]);
    expect((uniforms.uLandTones!.value as unknown[])[4]).toBe(look.uniforms.uRidge.value[2]);
    // And in the season's leaves, by the place in the hill's own strip (#361).
    expect(uniforms.uLandStrip!.value).toBe(3700 - 2 * STRIP_M);
    for (const name of ['uLeafTurn', 'uLeafStands'] as const) expect(uniforms[name]).toBe(look.uniforms[name]);
  });
});
