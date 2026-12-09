import { Color, PerspectiveCamera, Raycaster, Vector2, Vector3, type Mesh, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_EYE_ABOVE_FLOOR,
  CAMERA_FOV_DEG,
  CAMERA_NEAR_M,
  CARRIAGE_FLOOR_ABOVE_RAIL,
  CARRIAGE_WALL_LATERAL,
  CRUISE_SPEED,
  TRACK_BED_HEIGHT,
  TRACK_CLEARANCE,
} from '../config';
import { CARRIAGE, GOLDEN_HOUR } from '../palette';
import { getBakedTextures } from './bake';
import { CAMERA_HEIGHT, Carriage, WINDOW } from './Carriage';
import { createLook } from './toon';

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();

function setup(aspect = 16 / 9): { carriage: Carriage; camera: PerspectiveCamera } {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, aspect, CAMERA_NEAR_M, 8000);
  const carriage = new Carriage(look, textures, camera);
  // As the engine does on resize: the aspect changes after the carriage has framed the view.
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  carriage.object.updateMatrixWorld(true);
  return { carriage, camera };
}

/** What a screen point (fractions of the canvas from the top left) sees of the interior. */
function hitAt(carriage: Carriage, camera: PerspectiveCamera, x: number, y: number) {
  const raycaster = new Raycaster();
  raycaster.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), camera);
  const [hit] = raycaster.intersectObject(carriage.interior, true);
  return hit ? { name: hit.object.name, normal: hit.face!.normal.clone(), distance: hit.distance } : null;
}

/** The fraction of the canvas from the top at which the horizon straight out falls. */
function horizonY(camera: PerspectiveCamera): number {
  const p = camera.getWorldPosition(new Vector3()).add(new Vector3(0, 0, -1000)).project(camera);
  return (1 - p.y) / 2;
}

describe('Carriage', () => {
  it('holds the camera at eye height on the track centreline, looking sideways out of the window', () => {
    const { carriage, camera } = setup();
    expect(camera.parent).toBe(carriage.object);
    expect(CAMERA_HEIGHT).toBeCloseTo(TRACK_BED_HEIGHT + CARRIAGE_FLOOR_ABOVE_RAIL + CAMERA_EYE_ABOVE_FLOOR, 12);
    const eye = camera.getWorldPosition(new Vector3());
    expect(eye.x).toBeCloseTo(0, 12);
    expect(eye.y).toBeCloseTo(CAMERA_HEIGHT, 12);
    expect(eye.z).toBeCloseTo(0, 12);
    const forward = camera.getWorldDirection(new Vector3());
    expect(forward.toArray().map((v) => Number(v.toFixed(9)))).toEqual([0, 0, -1]);
    // The horizon sits above the middle of the view, inside the window.
    expect(horizonY(camera)).toBeGreaterThan(0.3);
    expect(horizonY(camera)).toBeLessThan(0.5);
  });

  it('frames the sky with the upper frame, pillars, sill and seat edge', () => {
    const { carriage, camera } = setup();
    const horizon = horizonY(camera);
    // Straight out, at the horizon and a little above and below: nothing but the outside.
    for (const [x, y] of [
      [0.5, horizon],
      [0.2, horizon - 0.2],
      [0.8, horizon + 0.2],
    ] as const) {
      expect(hitAt(carriage, camera, x, y), `${x}, ${y}`).toBeNull();
    }
    expect(hitAt(carriage, camera, 0.5, 0.01)?.name).toBe('carriage-wall');
    expect(hitAt(carriage, camera, 0.01, horizon)?.name).toBe('carriage-wall');
    expect(hitAt(carriage, camera, 0.99, horizon)?.name).toBe('carriage-wall');
    expect(hitAt(carriage, camera, 0.5, 0.99)?.name).toBe('carriage-seat');
    // Below the window: the sill's top, facing up, then its front.
    const below: string[] = [];
    for (let y = horizon; y < 1; y += 0.01) {
      const hit = hitAt(carriage, camera, 0.4, y);
      const label = hit ? `${hit.name}${hit.normal.y > 0.9 ? ' top' : ''}` : 'outside';
      if (below[below.length - 1] !== label) below.push(label);
    }
    expect(below.slice(0, 3)).toEqual(['outside', 'carriage-wood top', 'carriage-wood']);
    expect(below).toContain('carriage-seat');
    expect(below[below.length - 1]).toBe('carriage-seat');
  });

  for (const [label, aspect] of [
    ['16:9', 16 / 9],
    ['4:3', 4 / 3],
  ] as const) {
    it(`shows the low golden-hour sun through the window at ${label}`, () => {
      const { carriage, camera } = setup(aspect);
      const sun = look.uniforms.uSunDir.value;
      const eye = camera.getWorldPosition(new Vector3());
      const p = eye.clone().add(sun.clone().multiplyScalar(1000)).project(camera);
      expect(Math.abs(p.x)).toBeLessThan(0.9);
      expect(Math.abs(p.y)).toBeLessThan(0.9);
      expect(new Raycaster(eye, sun).intersectObject(carriage.interior, true)).toEqual([]);
    });
  }

  it('stays inside the carriage body, clear of the track envelope and beyond the near plane', () => {
    const { carriage } = setup();
    carriage.interior.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      // Lateral is -z: nothing reaches past the wall, well inside the clearance envelope.
      expect(-box.min.z, mesh.name).toBeLessThanOrEqual(CARRIAGE_WALL_LATERAL + WINDOW.wallThickness + 0.01);
      expect(-box.min.z).toBeLessThan(TRACK_CLEARANCE);
      // Everything is at least a metre in front of the eye.
      expect(-box.max.z, mesh.name).toBeGreaterThan(1);
    });
  });

  it('is drawn with the toon material, baked textures and palette colours, lit by its own light', () => {
    const { carriage } = setup();
    const material = (mesh: Mesh): ShaderMaterial => mesh.material as ShaderMaterial;
    for (const mesh of [carriage.wall, carriage.wood, carriage.seat]) {
      expect(material(mesh).name).toBe('toon');
      expect(material(mesh).uniforms.uSunDir!.value).toBe(carriage.light);
      expect(material(mesh).uniforms.uRamp).toBe(look.uniforms.uRamp);
      expect(material(mesh).uniforms.uShadowTint).toBe(look.uniforms.uShadowTint);
    }
    expect(material(carriage.wall).uniforms.uBaseColor!.value.getHex()).toBe(new Color(CARRIAGE.wall).getHex());
    expect(material(carriage.wood).uniforms.uMap!.value).toBe(textures.woodGrain);
    expect(material(carriage.seat).uniforms.uMap!.value).toBe(textures.moquette);
    // From above, so tops (the sill, the seat's edge) catch it and faces towards the camera are
    // lit more dimly.
    expect(carriage.light.length()).toBeCloseTo(1, 9);
    expect(carriage.light.y).toBeGreaterThan(carriage.light.z);
    expect(carriage.light.z).toBeGreaterThan(0);
  });

  it('sways with speed, holds still at rest or with sway off, and never turns its heading', () => {
    const { carriage, camera } = setup();
    const rest = { y: carriage.object.position.y, roll: carriage.object.rotation.x };
    expect(rest).toEqual({ y: TRACK_BED_HEIGHT + CARRIAGE_FLOOR_ABOVE_RAIL, roll: 0 });

    for (let d = 0; d < 200; d += 0.7) {
      carriage.update(d, 0, 1);
      expect(carriage.object.position.y).toBe(rest.y);
      carriage.update(d, CRUISE_SPEED, 0);
      expect(carriage.object.rotation.x).toBe(0);
      expect(carriage.object.rotation.z).toBe(0);
      expect(carriage.object.position.y).toBe(rest.y);
    }

    let moved = 0;
    const forward = new Vector3();
    for (let d = 0; d < 200; d += 0.7) {
      carriage.update(d, CRUISE_SPEED, 1);
      carriage.object.updateMatrixWorld(true);
      moved = Math.max(moved, Math.abs(carriage.object.rotation.x), Math.abs(carriage.object.position.y - rest.y));
      // The heading never changes: the view always points straight out, sideways.
      camera.getWorldDirection(forward);
      expect(Math.abs(forward.x)).toBeLessThan(1e-12);
    }
    expect(moved).toBeGreaterThan(0);
    expect(carriage.pose.roll).toBe(carriage.object.rotation.x);
  });
});
