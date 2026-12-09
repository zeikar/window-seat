import { Group, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_FOV_DEG,
  CAMERA_HEIGHT,
  CAMERA_NEAR_M,
  FENCE_LATERAL,
  FENCE_POST_HEIGHT,
  POLE_LATERAL,
} from '../config';
import { GOLDEN_HOUR } from '../palette';
import { getBakedTextures } from './bake';
import { Carriage } from './Carriage';
import { createLook } from './toon';
import { World } from './World';

// The view out of the window as main.ts puts it together: the carriage (holding the camera)
// and the streamed world, one eye height and one convention, the camera at rest at the origin.

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();
const HEIGHT_PX = 720;

function setup(aspect = 16 / 9) {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, aspect, CAMERA_NEAR_M, 8000);
  const carriage = new Carriage(look, textures, camera);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  const world = new World(look, textures, { seed: 7 });
  const scene = new Group();
  scene.add(carriage.object, world.object);
  scene.updateMatrixWorld(true);
  return { camera, carriage, world };
}

type View = ReturnType<typeof setup>;

/** A point of the world group's frame (x along the line, height, lateral) in world space. */
function worldPoint({ world }: View, x: number, height: number, lateral: number): Vector3 {
  return world.object.localToWorld(new Vector3(x, height, -lateral));
}

/** The canvas position (fractions from the top left) of a world-space point. */
function screen({ camera }: View, p: Vector3): { x: number; y: number } {
  const q = p.clone().project(camera);
  return { x: (q.x + 1) / 2, y: (1 - q.y) / 2 };
}

/** Whether the interior hides a world-space point: anything of it between the eye and the point. */
function hidden({ camera, carriage }: View, p: Vector3): boolean {
  const eye = camera.getWorldPosition(new Vector3());
  const toPoint = p.clone().sub(eye);
  const raycaster = new Raycaster(eye, toPoint.clone().normalize(), 0, toPoint.length());
  return raycaster.intersectObject(carriage.interior, true).length > 0;
}

/** The along-line x (world group frame) at a canvas x fraction, at a lateral distance. */
function alongLineAt(view: View, sx: number, lateral: number): number {
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(sx * 2 - 1, 0), view.camera);
  const depth = lateral + CAMERA_ACROSS_AISLE;
  const at = ray.ray.direction.clone().multiplyScalar(depth / -ray.ray.direction.z).add(ray.ray.origin);
  return view.world.object.worldToLocal(at).x;
}

/** Canvas columns clear of the grab poles and the mullion (16:9). */
const COLUMNS = [0.1, 0.27, 0.5, 0.75, 0.85];

describe('the view out of the window', () => {
  it('puts the world one eye height below the camera at the origin, the track across the aisle', () => {
    const view = setup();
    expect(view.camera.getWorldPosition(new Vector3()).length()).toBeLessThan(1e-12);
    // The ground datum on the track centreline.
    expect(worldPoint(view, 0, 0, 0).toArray()).toEqual([0, -CAMERA_HEIGHT, -CAMERA_ACROSS_AISLE]);
    // The rig's floor and the world's rails meet: the floor is CARRIAGE_FLOOR_ABOVE_RAIL above the rails.
    const floor = view.carriage.object.getWorldPosition(new Vector3());
    expect(floor.z).toBe(worldPoint(view, 0, 0, 0).z);
    expect(floor.y).toBeGreaterThan(-CAMERA_HEIGHT);
    // The eye is 3.7 m up, not double that.
    expect(CAMERA_HEIGHT).toBeGreaterThan(3);
    expect(CAMERA_HEIGHT).toBeLessThan(4);
  });

  it('shows the fence along the bottom of the window: its top half is seen through the window, not the interior', () => {
    const view = setup();
    for (const sx of COLUMNS) {
      const x = alongLineAt(view, sx, FENCE_LATERAL);
      const top = worldPoint(view, x, FENCE_POST_HEIGHT - 0.02, FENCE_LATERAL);
      const at = screen(view, top);
      expect(at.x, `column ${sx}`).toBeCloseTo(sx, 6);
      // Inside the view, below the horizon, and seen through the window.
      expect(at.y).toBeGreaterThan(0.5);
      expect(at.y).toBeLessThan(1);
      expect(hidden(view, top), `fence top at column ${sx}`).toBe(false);
      // The top rail and the upper half of the posts show: at least 30 px of fence at 720p.
      const half = worldPoint(view, x, FENCE_POST_HEIGHT * 0.55, FENCE_LATERAL);
      expect(hidden(view, half), `fence middle at column ${sx}`).toBe(false);
      expect((screen(view, half).y - at.y) * HEIGHT_PX).toBeGreaterThan(30);
      // Its foot is hidden behind the bench's backrest.
      expect(hidden(view, worldPoint(view, x, 0, FENCE_LATERAL))).toBe(true);
    }
  });

  it('shows the grass verge beyond the fence, and the poles from the middle of the shaft up', () => {
    const view = setup();
    for (const sx of COLUMNS) {
      expect(hidden(view, worldPoint(view, alongLineAt(view, sx, 16), 0, 16)), `grass at ${sx}`).toBe(false);
      const pole = alongLineAt(view, sx, POLE_LATERAL);
      expect(hidden(view, worldPoint(view, pole, 1.5, POLE_LATERAL)), `pole at ${sx}`).toBe(false);
    }
  });
});
