import { Box3, type BufferAttribute, type Color, Group, Mesh, type Object3D, PerspectiveCamera, Raycaster, type ShaderMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BLOOM,
  CAMERA_FOV_DEG,
  CAMERA_NEAR_M,
  CHUNK_LENGTH,
  CROSSING_ROAD_WIDTH_M,
  FEATURE_SPACING_M,
  CROSSING_ARM_UP_DEG,
  CROSSING_ARM_RADIUS,
  CROSSING_BARRIER_PIVOT_HEIGHT,
  CROSSING_BLINK_PERIOD_S,
  CROSSING_LAMP_HEIGHT,
  CROSSING_LAMP_LIT_INTENSITY,
  CROSSING_LAMP_RADIUS,
  CROSSING_SIGN_HEIGHT,
} from '../config';
import { GOLDEN_HOUR } from '../palette';
import { CROSSING_ARM_LENGTH, CROSSING_LAMP_OFFSETS, crossingCar, crossingLayouts, crossingSignal } from '../world/crossings';
import { footprints } from '../world/gauge';
import { chunkStart, generateChunk, type ChunkDescription } from '../world/generate';
import { CROSSING_HALF_EXTENT, featuresIn, nextFeature, toChunkFeature, type CrossingFeature } from '../world/line';
import { VEHICLE_LOOKS, type VehicleLook } from '../world/vehicles';
import { inwardTriangles } from '../testing/winding';
import { getBakedTextures } from './bake';
import { Carriage } from './Carriage';
import type { LayerContext } from './ChunkBuilder';
import { crossingRoads, crossingSignals, MAX_CROSSINGS } from './crossings';
import { MIDDLE_LAYERS, NEAR_LAYERS } from './layers';
import { setSurfaceQuality } from './surface';
import { createLook } from './toon';
import { World } from './World';

// The crossings as the window shows them (as in view.test.ts): the carriage holding the camera
// and the streamed world, seed 7's first crossing.

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();
const crossing = nextFeature(7, 'crossing', 0) as CrossingFeature;
const signal = crossingSignal(crossing.roadStart, crossing.roadEnd);
/** Half the window's width (m) at the post's depth is about 10 m; these keep the post clear of the mullion and grab poles. */
const POST_ON_SCREEN = [-6, -1.3, 1.3, 6];

function setup(distance: number) {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, CAMERA_NEAR_M, 8000);
  const carriage = new Carriage(look, textures, camera);
  camera.updateProjectionMatrix();
  const world = new World(look, textures, { seed: 7 });
  const scene = new Group();
  scene.add(carriage.object, world.object);
  carriage.update(distance, 0, 0);
  world.prime(distance);
  scene.updateMatrixWorld(true);
  return { camera, carriage, world, distance };
}

type View = ReturnType<typeof setup>;

/** Canvas position (fractions from the top left) of a world point, and whether the interior hides it. */
function seen(view: View, at: number, height: number, lateral: number) {
  const p = view.world.object.localToWorld(new Vector3(at - view.distance, height, -lateral));
  const eye = view.camera.getWorldPosition(new Vector3());
  const to = p.clone().sub(eye);
  const hidden = new Raycaster(eye, to.clone().normalize(), 0, to.length()).intersectObject(view.carriage.interior, true).length > 0;
  const q = p.clone().project(view.camera);
  return { x: (q.x + 1) / 2, y: (1 - q.y) / 2, hidden };
}

/** The crossing's signal assemblies shown in the near band. */
function shownSignals(world: World): Object3D[] {
  const out: Object3D[] = [];
  for (const slot of world.near.slots) {
    if (!slot.group.visible) continue;
    slot.group.traverse((o) => {
      if (o.name === 'crossing-signal' && o.visible) out.push(o);
    });
  }
  return out;
}

/** Which lamps of a shown assembly are lit (in CROSSING_LAMP_OFFSETS order). */
function litLamps(assembly: Object3D): number[] {
  const lit = assembly.children.filter((o) => o.name === 'crossing-lamp-lit') as Mesh[];
  return lit.flatMap((m) => (m.visible ? [CROSSING_LAMP_OFFSETS.indexOf(m.position.x as never)] : []));
}

/** The first chunk of many lines with one crossing and this car waiting at it, or none (the test seed's first). */
function withCar(car: VehicleLook | null): ChunkDescription {
  for (let seed = 7; seed < 60; seed++) {
    for (const f of featuresIn(seed, 0, 30_000)) {
      if (f.kind !== 'crossing' || (crossingCar(seed, f.id, f.roadStart)?.look ?? null) !== car) continue;
      const chunk = generateChunk(seed, Math.floor((f.roadStart + f.roadEnd) / 2 / CHUNK_LENGTH));
      if (chunk.near.crossings.filter((c) => c.signal).length === 1) return chunk;
    }
  }
  throw new Error('no such crossing');
}

describe('crossing layers', () => {
  it('are registered once each, the signals in the near band and the roads in the middle band', () => {
    expect(NEAR_LAYERS.filter((k) => k === crossingSignals)).toHaveLength(1);
    expect(MIDDLE_LAYERS.filter((k) => k === crossingRoads)).toHaveLength(1);
  });

  it('sizes the signal pool to the most crossings a chunk can hold', () => {
    // The bound rests on the schedule's spacing: road centres at least a crossing's extent plus
    // FEATURE_SPACING_M apart.
    const spacing = 2 * CROSSING_HALF_EXTENT + FEATURE_SPACING_M;
    let most = 0;
    for (let i = 0; i < 40; i++) {
      const seed = (i * 2654435761 + 3) >>> 0;
      const roads = featuresIn(seed, 0, 60_000).filter((f): f is CrossingFeature => f.kind === 'crossing');
      for (let j = 1; j < roads.length; j++) {
        expect(roads[j]!.roadStart - roads[j - 1]!.roadStart).toBeGreaterThanOrEqual(spacing - 1e-9);
      }
      // As generateChunk makes them, without the rest of the chunk (12 000 whole chunks took 10 s).
      for (let index = -5; index < 300; index++) {
        const start = chunkStart(index);
        const end = chunkStart(index + 1);
        const features = featuresIn(seed, start, end).map((f) => toChunkFeature(f, start));
        most = Math.max(most, crossingLayouts(7, features, end - start).length);
      }
    }
    expect(most).toBeGreaterThanOrEqual(2);
    expect(most).toBeLessThanOrEqual(MAX_CROSSINGS);
    expect(MAX_CROSSINGS).toBe(Math.ceil((CHUNK_LENGTH + CROSSING_ROAD_WIDTH_M) / spacing));
  });

  it('shows the lamps, the sign and the lowered barrier through the window, above the bench', () => {
    for (const offset of POST_ON_SCREEN) {
      const view = setup(signal.postX - offset);
      for (const dx of CROSSING_LAMP_OFFSETS) {
        for (const dy of [-0.6, 0, 0.6]) {
          const lamp = seen(view, signal.postX + dx, CROSSING_LAMP_HEIGHT + dy * CROSSING_LAMP_RADIUS, signal.postLateral - 0.05);
          expect(lamp.hidden, `lamp at ${dx}, post ${offset} m`).toBe(false);
          expect(lamp.x).toBeGreaterThan(0);
          expect(lamp.x).toBeLessThan(1);
        }
      }
      expect(seen(view, signal.postX, CROSSING_SIGN_HEIGHT, signal.postLateral).hidden).toBe(false);
      // The arm, down across the road a metre up, shows above the bench's backrest: hidden
      // only where a grab pole or the mullion (upright, so hiding the point above it too)
      // stands in front of it.
      let shown = 0;
      let inView = 0;
      for (let t = 0.05; t <= 1; t += 0.1) {
        const x = signal.pivotX + CROSSING_ARM_LENGTH * t;
        const arm = seen(view, x, CROSSING_BARRIER_PIVOT_HEIGHT - CROSSING_ARM_RADIUS, signal.armLateral);
        if (arm.x < 0.05 || arm.x > 0.95) continue;
        inView++;
        if (!arm.hidden) shown++;
        else expect(seen(view, x, CROSSING_BARRIER_PIVOT_HEIGHT + 0.7, signal.armLateral).hidden, `arm at ${t}, post ${offset} m`).toBe(true);
        expect(arm.y).toBeLessThan(0.75);
      }
      expect(shown).toBeGreaterThanOrEqual(Math.ceil(inView * 0.7));
      view.world.dispose();
    }
  });

  it.each([null, ...VEHICLE_LOOKS])('keeps every part inside its footprint, facing out, and nothing of the furniture over the lenses, with %o waiting', (waiting) => {
    const factory = crossingSignals.setup({ look, textures } as unknown as LayerContext);
    const layer = factory.create();
    const chunk = withCar(waiting);
    layer.build(chunk);
    layer.object.updateMatrixWorld(true);
    const assembly = layer.object.children.find((o) => o.visible)!;
    const own = footprints(chunk).filter((f) => f.kind === 'crossing-signal' || f.kind === 'crossing-barrier-machine' || f.kind === 'crossing-car');
    expect(own.length).toBe(waiting ? 3 : 2);
    const [x0, x1] = [Math.min(...own.map((f) => f.x0)), Math.max(...own.map((f) => f.x1))];
    const [l0, l1] = [Math.min(...own.map((f) => f.lateral0)), Math.max(...own.map((f) => f.lateral1))];
    const top = Math.max(...own.map((f) => f.top));
    let parts = 0;
    assembly.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      parts++;
      expect(inwardTriangles(o.geometry), o.name).toBe(0);
      if (o.name === 'crossing-arm' || o.name === '') return;
      const bounds = new Box3().setFromBufferAttribute(o.geometry.getAttribute('position') as BufferAttribute).applyMatrix4(o.matrixWorld);
      expect(bounds.min.x, o.name).toBeGreaterThanOrEqual(x0 - 1e-6);
      expect(bounds.max.x, o.name).toBeLessThanOrEqual(x1 + 1e-6);
      expect(-bounds.max.z, o.name).toBeGreaterThanOrEqual(l0 - 1e-6);
      expect(-bounds.min.z, o.name).toBeLessThanOrEqual(l1 + 1e-6);
      expect(bounds.max.y, o.name).toBeLessThanOrEqual(top + 1e-6);
    });
    expect(parts).toBeGreaterThanOrEqual(8);
    layer.dispose();
    factory.dispose();
  });

  it('lights a lamp past what the screen can show where the frame is HDR, for the bloom, and to its own red on Low', () => {
    const own = createLook(GOLDEN_HOUR);
    const factory = crossingSignals.setup({ look: own, textures } as unknown as LayerContext);
    const lit = factory.create().object.getObjectByName('crossing-lamp-lit') as Mesh;
    const light = (): number => ((lit.material as ShaderMaterial).uniforms.uSunColor!.value as Color).r;
    for (const [preset, level] of [['low', 1], ['medium', CROSSING_LAMP_LIT_INTENSITY], ['ultra', CROSSING_LAMP_LIT_INTENSITY], ['low', 1]] as const) {
      setSurfaceQuality(own, preset);
      factory.update?.({ distance: 0, time: 0 });
      expect(light(), preset).toBe(level);
    }
    expect(CROSSING_LAMP_LIT_INTENSITY * own.palette.exposure).toBeGreaterThan(2 * BLOOM.threshold);
    factory.dispose();
  });

  it('draws one signal for the crossing, its lamps alternating with ride time and still while it holds, the arm down', () => {
    const at = (crossing.roadStart + crossing.roadEnd) / 2;
    const world = new World(look, textures, { seed: 7 });
    world.prime(at);
    const [assembly, ...rest] = shownSignals(world);
    expect(rest.filter((a) => Math.abs(a.getWorldPosition(new Vector3()).x) < 50)).toEqual([]);
    expect(assembly).toBeDefined();
    expect(litLamps(assembly!)).toEqual([0]);
    // Frozen: no ride time passes, nothing changes.
    for (let i = 0; i < 5; i++) world.update(at, 0);
    expect(litLamps(assembly!)).toEqual([0]);
    // Half a period on, the other lamp, and back again, in steps of a 60 Hz or a 120 Hz frame.
    for (let i = 0; i < 30; i++) world.update(at, 1 / 60);
    expect(litLamps(assembly!)).toEqual([1]);
    for (let i = 0; i < 60; i++) world.update(at, 1 / 120);
    expect(litLamps(assembly!)).toEqual([0]);
    const pivot = assembly!.getObjectByName('crossing-barrier')!;
    expect(Math.abs(pivot.rotation.z)).toBe(0);
    // Down, the arm runs from beside the post (beyond the road's −x edge) across the road to
    // just short of its +x edge, at the arm's lateral.
    world.object.updateMatrixWorld(true);
    /** A point of the arm (in the pivot's frame) as (world distance, height, lateral), the train at `distance`. */
    const along = (local: Vector3, distance = at): Vector3 => {
      const p = world.object.worldToLocal(pivot.localToWorld(local));
      return new Vector3(p.x + distance, p.y, -p.z);
    };
    const root = along(new Vector3(0, 0, 0));
    const tip = along(new Vector3(CROSSING_ARM_LENGTH, 0, 0));
    expect(root.x).toBeCloseTo(signal.pivotX, 6);
    expect(root.x).toBeLessThan(crossing.roadStart);
    expect(tip.x).toBeCloseTo(signal.tipX, 6);
    expect(tip.x).toBeGreaterThan(crossing.roadEnd - 0.5);
    expect(tip.x).toBeLessThan(crossing.roadEnd);
    expect(tip.y).toBeCloseTo(CROSSING_BARRIER_PIVOT_HEIGHT, 6);
    expect(tip.z).toBeCloseTo(signal.armLateral, 6);
    // Well past, the lights are off and the arm is up, nearly upright.
    world.update(at + 120, CROSSING_BLINK_PERIOD_S / 4);
    expect(assembly!.visible).toBe(true);
    expect(litLamps(assembly!)).toEqual([]);
    expect(pivot.rotation.z).toBeCloseTo((CROSSING_ARM_UP_DEG * Math.PI) / 180, 9);
    // Up, its tip stands over the pivot's side of the road, not over the road.
    world.object.updateMatrixWorld(true);
    const up = along(new Vector3(CROSSING_ARM_LENGTH, 0, 0), at + 120);
    expect(up.y).toBeGreaterThan(CROSSING_BARRIER_PIVOT_HEIGHT + 0.9 * CROSSING_ARM_LENGTH);
    expect(Math.abs(up.x - signal.pivotX)).toBeLessThan(0.1 * CROSSING_ARM_LENGTH);
    world.dispose();
  });
});
