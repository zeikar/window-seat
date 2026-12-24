import { InstancedMesh, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_FOV_DEG,
  CARRIAGE_FLOOR_HEIGHT,
  GAUGE_BODY_TOP,
  LOOP_TRACK_SPACING_M,
  MEETING,
  OTHER_TRAIN_HALF_WIDTH_M,
  OTHER_TRAIN_M,
  PLATFORM_EDGE_LATERAL_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  PLATFORM_HEIGHT_M,
  TRACK_BED_HEIGHT,
} from '../config';
import { DUSK, GOLDEN_HOUR, NIGHT, SUMMER_DAY } from '../palette';
import { getBakedTextures } from './bake';
import { createTrainShadowBody } from './Carriage';
import { createChunkKit } from './ChunkBuilder';
import { OtherTrain, writeOtherTrain, type CarriageBeside } from './otherTrain';
import { TrimWriter } from './stationMesh';
import { applyPalette, createLook, type Look } from './toon';

// Another train at a passing loop (#177): its body within its gauge, what of it is drawn, and what it does to our own
// carriage. When it is where, is src/world/meetings.test.ts's.

const textures = getBakedTextures();
const train = (look: Look): OtherTrain => new OtherTrain({ look, textures, kit: createChunkKit(look, textures, 7) });
const ours = (): CarriageBeside => ({ passing: { from: 0, to: 0, z: 0, keeps: 0, lamps: 0 }, shadow: createTrainShadowBody() });
const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, 0.1, 1000);
/** The triangles a mesh draws from the seat. */
function drawn(mesh: InstancedMesh): number {
  mesh.onBeforeRender(null as never, null as never, camera, mesh.geometry, mesh.material as never, null as never);
  return mesh.geometry.drawRange.count / 3;
}
const named = (t: OtherTrain, name: string): InstancedMesh => t.object.getObjectByName(name) as InstancedMesh;

describe('the other train’s body', () => {
  const w = new TrimWriter(4000);
  const parts = writeOtherTrain(w);
  const at = (q: number): Vector3[] => Array.from({ length: 4 }, (_, i) => new Vector3().fromArray(w.position, (q * 4 + i) * 3));

  it('keeps the loop’s gauge, clear of the platform, from its front to its tail', () => {
    expect(w.dropped).toBe(0);
    for (let q = 0; q < w.count; q++) {
      for (const p of at(q)) {
        expect(Math.abs(-p.z - LOOP_TRACK_SPACING_M)).toBeLessThan(OTHER_TRAIN_HALF_WIDTH_M + 0.04);
        expect(-p.z).toBeLessThan(LOOP_TRACK_SPACING_M + PLATFORM_EDGE_LATERAL_M);
        expect(p.x).toBeGreaterThan(-0.03);
        expect(p.x).toBeLessThan(OTHER_TRAIN_M + 0.03);
        expect(p.y).toBeLessThan(TRACK_BED_HEIGHT + GAUGE_BODY_TOP);
      }
    }
  });

  it('is written in bays from front to tail, one run of quads each, the three parts apart', () => {
    for (const bays of [parts.side, parts.inside, parts.bare]) {
      expect(bays[0]!.x0).toBe(0);
      expect(bays.at(-1)!.x1).toBeCloseTo(OTHER_TRAIN_M, 6);
      for (let i = 1; i < bays.length; i++) expect(bays[i]!.x0).toBeCloseTo(bays[i - 1]!.x1, 6);
    }
    const reach = (bays: readonly { from: number; to: number }[]): [number, number] => [Math.min(...bays.map((b) => b.from)), Math.max(...bays.map((b) => b.to))];
    expect(reach(parts.inside)[0]).toBe(reach(parts.side)[1]);
    expect(reach(parts.bare)[0]).toBe(reach(parts.inside)[1]);
    expect(parts.casting.from).toBe(reach(parts.bare)[1]);
  });

  it('has no bar of its own across the station’s name as it stands beside us', () => {
    // The kana and the name lie in the board's middle, seen from our eye through both sides' windows.
    const eye = new Vector3(0, CARRIAGE_FLOOR_HEIGHT + 1.4, CAMERA_ACROSS_AISLE);
    const lateral = LOOP_TRACK_SPACING_M + STATION_BOARD_LATERAL_M;
    const across = (y: number, z: number): number => eye.y + ((y - eye.y) * (lateral + CAMERA_ACROSS_AISLE)) / (CAMERA_ACROSS_AISLE - z);
    const foot = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M;
    const name = [foot + 0.1 * STATION_BOARD_HEIGHT_M, foot + 0.8 * STATION_BOARD_HEIGHT_M] as const;
    for (const bays of [parts.side, parts.inside]) {
      for (const bay of bays) {
        for (let q = bay.from; q < bay.to; q++) {
          const p = at(q);
          const xs = p.map((v) => v.x + MEETING.rest.stops);
          const width = Math.max(...xs) - Math.min(...xs);
          // What runs the length of the window before our eye: a bar, a rack, a rail.
          if (width < 1.2 || Math.min(...xs) > -0.5 || Math.max(...xs) < 0.5) continue;
          const seen = p.map((v) => across(v.y, v.z));
          const clear = Math.min(...seen) > name[1] || Math.max(...seen) < name[0];
          expect(clear, `${Math.min(...seen).toFixed(2)}–${Math.max(...seen).toFixed(2)}`).toBe(true);
        }
      }
    }
  });
});

describe('OtherTrain', () => {
  it('draws nothing while there is none, and only what is before the window while there is', () => {
    const t = train(createLook(GOLDEN_HOUR));
    t.update(500);
    expect(t.object.visible).toBe(false);
    t.front = 500 + MEETING.rest.stops;
    t.update(500);
    expect(t.object.visible).toBe(true);
    expect(t.object.position.x).toBeCloseTo(MEETING.rest.stops, 9);
    const all = named(t, 'other-train').geometry.getIndex()!.count / 3;
    const some = drawn(named(t, 'other-train')) + drawn(named(t, 'other-train-inside'));
    expect(some).toBeGreaterThan(300);
    expect(some).toBeLessThan(all / 3);
    // Gone by, none of it.
    t.front = 500 - OTHER_TRAIN_M - 12;
    t.update(500);
    expect(drawn(named(t, 'other-train'))).toBe(0);
    t.front = null;
    t.update(500);
    expect(t.object.visible).toBe(false);
    t.dispose();
  });

  it('has its front drawn as soon as any of it is seen, over its far corner', () => {
    const t = train(createLook(GOLDEN_HOUR));
    const slope = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
    t.front = (LOOP_TRACK_SPACING_M + OTHER_TRAIN_HALF_WIDTH_M + CAMERA_ACROSS_AISLE) * slope;
    t.update(0);
    expect(drawn(named(t, 'other-train'))).toBeGreaterThan(60);
    t.dispose();
  });

  it('leaves out the straps of one that runs through, and has them from the start in one that stands', () => {
    const t = train(createLook(GOLDEN_HOUR));
    t.front = MEETING.rest.stops;
    t.update(0);
    const inside = named(t, 'other-train-inside');
    const full = drawn(inside);
    t.runs = true;
    expect(drawn(inside)).toBeLessThan(full - 60);
    t.dispose();
  });

  it('has its lamps’ light by night alone, moving with it, and allocates nothing for it', () => {
    const look = createLook(SUMMER_DAY);
    const t = train(look);
    const lights = ['other-train-pools', 'other-train-halos'].map((name) => named(t, name));
    const arrays = lights.map((m) => m.instanceMatrix.array);
    t.front = MEETING.rest.stops;
    t.update(0);
    expect(lights.map((m) => m.visible)).toEqual([false, false]);
    applyPalette(look, NIGHT);
    t.update(0);
    expect(lights[0]!.visible).toBe(true);
    expect(lights[0]!.count).toBeGreaterThan(6);
    // Its headlamps, once its front is before us.
    expect(lights[1]!.visible).toBe(false);
    t.front = 1;
    t.update(0);
    expect(lights[1]!.count).toBe(2);
    expect(lights.map((m) => m.instanceMatrix.array)).toEqual(arrays);
    for (const [i, m] of lights.entries()) expect(m.instanceMatrix.array).toBe(arrays[i]);
    t.dispose();
  });

  it('keeps the sun off us and lights us by night, between its ends as they pass', () => {
    const look = createLook(GOLDEN_HOUR);
    const t = train(look);
    const us = ours();
    t.beside(0, us);
    expect(us.passing.keeps).toBe(0);
    t.front = -3;
    t.beside(0, us);
    expect(us.passing.keeps).toBeGreaterThan(0.5);
    expect(us.passing.lamps).toBe(0);
    // The line runs towards frame left: its front, 3 m behind us, is 3 m to the right.
    expect(us.passing.to).toBeCloseTo(3, 9);
    expect(us.passing.from).toBeCloseTo(3 - OTHER_TRAIN_M, 9);
    applyPalette(look, DUSK);
    t.beside(0, us);
    const dusk = us.passing.lamps;
    applyPalette(look, NIGHT);
    t.beside(0, us);
    expect(dusk).toBeGreaterThan(0);
    expect(us.passing.lamps).toBeGreaterThan(dusk);
    t.dispose();
  });

  it('takes our own shadow off it, and brings that back out of sight and little by little', () => {
    const t = train(createLook(SUMMER_DAY));
    const us = ours();
    t.beside(0, us);
    const up = us.shadow.position.y;
    expect(us.shadow.visible).toBe(true);
    // At 60 frames a second a train at 58 km/h moves 0.27 m between two.
    let last = up;
    for (let front = MEETING.reach; front > -OTHER_TRAIN_M - MEETING.reach; front -= 0.27) {
      t.front = front;
      t.beside(0, us);
      const { y } = us.shadow.position;
      expect(Math.abs(y - last)).toBeLessThan(0.2);
      last = y;
      const gap = Math.max(front, -front - OTHER_TRAIN_M);
      // Whatever of it is before our window is not in our shadow.
      if (gap < 12) expect(us.shadow.visible, `${front}`).toBe(false);
    }
    t.front = null;
    t.beside(0, us);
    expect(us.shadow.visible).toBe(true);
    expect(us.shadow.position.y).toBe(up);
    t.dispose();
  });

  it('shares its programs: its body the station’s, its light the lamps’, its panes’ our own glass’s', () => {
    const t = train(createLook(GOLDEN_HOUR));
    const names = new Set<string>();
    t.object.traverse((o) => o instanceof Mesh && names.add((o.material as { name: string }).name));
    expect([...names].filter((name) => name !== 'surface' && name !== 'tunnel-lamp-glow')).toHaveLength(1);
    t.dispose();
  });
});
