import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  Vector3,
  type BufferGeometry,
  type PerspectiveCamera,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CAMERA_EYE_ABOVE_FLOOR,
  CAMERA_VIEW_SHIFT,
  CARRIAGE_FLOOR_ABOVE_RAIL,
  CARRIAGE_WALL_LATERAL,
  INTERIOR_LIGHT_DIRECTION,
  TRACK_BED_HEIGHT,
} from '../config';
import { CARRIAGE } from '../palette';
import { createSwayPose, swayPose, type SwayPose } from '../sim/sway';
import type { BakedTextures } from './bake';
import { createToonMaterial, type Look } from './toon';

// The carriage interior and the camera inside it.
//
// The carriage is a rig at the origin: the camera and the interior foreground (window frame,
// sill, seat edge) are its children, so they sway together and the interior holds still on
// screen while the world outside appears to move. Its heading never turns: the camera always
// looks out sideways towards -z (`lateral`), and the line runs along x (see config.ts).
//
// Rig-local units are metres from the carriage floor, on the track centreline.

const DEG = Math.PI / 180;

/** Height of the carriage floor above the ground datum (m). */
export const CARRIAGE_FLOOR_HEIGHT = TRACK_BED_HEIGHT + CARRIAGE_FLOOR_ABOVE_RAIL;
/** Height of the camera above the ground datum at rest (m). */
export const CAMERA_HEIGHT = CARRIAGE_FLOOR_HEIGHT + CAMERA_EYE_ABOVE_FLOOR;

/** The window and the wall around it, in rig-local metres. */
export const WINDOW = {
  /** Top of the sill (its inner edge) above the floor. */
  sill: 0.86,
  /** Top of the opening above the floor. */
  top: 1.72,
  /** Half the opening's width along the line. */
  halfWidth: 0.95,
  /** Pillar of wall between neighbouring windows. */
  pillar: 0.42,
  /** Wall thickness: the glass line is this far beyond the wall's inner face. */
  wallThickness: 0.07,
  /** Width of the wooden frame around the opening, and how far it stands proud of the wall. */
  frame: 0.045,
  frameProud: 0.015,
  /** The sill: thickness, how far it reaches into the carriage, and its tilt towards the glass. */
  sillThickness: 0.035,
  sillDepth: 0.13,
  sillTiltDeg: 4,
} as const;

/** The bench seat under the window: the rolled top of its backrest and the backrest itself. */
const SEAT = {
  rollRadius: 0.075,
  /** Centre of the roll above the floor, and in front of the wall. */
  rollHeight: 0.73,
  rollOut: 0.17,
  backBottom: 0.4,
  backThickness: 0.08,
  backTiltDeg: 10,
  halfLength: 3,
} as const;

/** How far along the line the wall runs each way (m), with windows repeating along it. */
const WALL_HALF_LENGTH = 6;
/** Metres of surface per repeat of a baked texture. */
const WOOD_TILE_M = 0.6;
const MOQUETTE_TILE_M = 0.3;

type Axis = 'x' | 'y' | 'z';
const AXES: readonly Axis[] = ['x', 'y', 'z'];

interface Slab {
  readonly x: readonly [number, number];
  readonly y: readonly [number, number];
  readonly z: readonly [number, number];
}

/**
 * A box between two corners, with UVs mapped from its own position (texture `v` running along
 * `grain`), so a baked texture tiles at a constant size on every face instead of stretching.
 * Tilted by `tiltDeg` about the along-line axis through its centre.
 */
function slab(s: Slab, tile: number, grain: Axis, tiltDeg = 0): BufferGeometry {
  const size = (a: readonly [number, number]): number => Math.abs(a[1] - a[0]);
  const mid = (a: readonly [number, number]): number => (a[0] + a[1]) / 2;
  const geometry = new BoxGeometry(size(s.x), size(s.y), size(s.z));
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const centre = { x: mid(s.x), y: mid(s.y), z: mid(s.z) };
  for (let i = 0; i < position.count; i++) {
    const p = { x: position.getX(i) + centre.x, y: position.getY(i) + centre.y, z: position.getZ(i) + centre.z };
    const n = [Math.abs(normal.getX(i)), Math.abs(normal.getY(i)), Math.abs(normal.getZ(i))];
    const facing = AXES[n.indexOf(Math.max(...n))] ?? 'z';
    const across = AXES.filter((a) => a !== facing);
    const v = facing === grain ? (across[1] ?? 'y') : grain;
    const u = across.find((a) => a !== v) ?? 'x';
    uv.setXY(i, p[u] / tile, p[v] / tile);
  }
  geometry.rotateX(tiltDeg * DEG);
  geometry.translate(centre.x, centre.y, centre.z);
  return geometry;
}

/** A round bar along the line (x), with UVs in metres / tile. */
function bar(radius: number, halfLength: number, y: number, z: number, tile: number): BufferGeometry {
  const geometry = new CylinderGeometry(radius, radius, halfLength * 2, 24, 1);
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) * 2 * Math.PI * radius) / tile, (uv.getY(i) * halfLength * 2) / tile);
  }
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(0, y, z);
  return geometry;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const geometry = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!geometry) throw new Error('carriage geometry failed to merge');
  geometry.computeBoundingSphere();
  return geometry;
}

/** Wall panels and pillars: cream painted metal. */
function wallGeometry(): BufferGeometry {
  const w = WINDOW;
  const face = -CARRIAGE_WALL_LATERAL;
  const z = [face - w.wallThickness, face] as const;
  const span = [-WALL_HALF_LENGTH, WALL_HALF_LENGTH] as const;
  const parts = [
    // Below the sill (its top hidden inside the sill), and above the window frame.
    slab({ x: span, y: [0, w.sill - 0.03], z }, 1, 'x'),
    slab({ x: span, y: [w.top + 0.01, 2.6], z }, 1, 'x'),
  ];
  // Pillars between the windows, tucked just behind the frames so their sides never fight them.
  const pitch = 2 * w.halfWidth + w.pillar;
  for (let k = -3; k <= 2; k++) {
    const x0 = k * pitch + w.halfWidth + 0.01;
    const x1 = (k + 1) * pitch - w.halfWidth - 0.01;
    if (x1 < -WALL_HALF_LENGTH || x0 > WALL_HALF_LENGTH) continue;
    parts.push(slab({ x: [x0, x1], y: [w.sill - 0.03, w.top + 0.02], z }, 1, 'x'));
  }
  return merged(parts);
}

/** The window frames and the sill: varnished wood. */
function woodGeometry(): BufferGeometry {
  const w = WINDOW;
  const face = -CARRIAGE_WALL_LATERAL;
  const glass = face - w.wallThickness;
  const z = [glass, face + w.frameProud] as const;
  const parts: BufferGeometry[] = [];
  const pitch = 2 * w.halfWidth + w.pillar;
  for (let k = -2; k <= 2; k++) {
    const c = k * pitch;
    const outer = w.halfWidth + w.frame;
    if (c + outer < -WALL_HALF_LENGTH || c - outer > WALL_HALF_LENGTH) continue;
    // Stiles either side, and the head rail across the top: they line the opening's reveal.
    parts.push(slab({ x: [c - outer, c - w.halfWidth], y: [w.sill - 0.01, w.top + w.frame], z }, WOOD_TILE_M, 'y'));
    parts.push(slab({ x: [c + w.halfWidth, c + outer], y: [w.sill - 0.01, w.top + w.frame], z }, WOOD_TILE_M, 'y'));
    parts.push(slab({ x: [c - outer, c + outer], y: [w.top, w.top + w.frame], z }, WOOD_TILE_M, 'x'));
  }
  // The sill: one ledge along the wall, reaching to the glass, tilted a little towards it.
  parts.push(
    slab(
      {
        x: [-WALL_HALF_LENGTH, WALL_HALF_LENGTH],
        y: [w.sill - w.sillThickness, w.sill],
        z: [glass, face + w.sillDepth],
      },
      WOOD_TILE_M,
      'x',
      -w.sillTiltDeg,
    ),
  );
  return merged(parts);
}

/** The bench seat's backrest under the window, with its rolled moquette top edge. */
function seatGeometry(): BufferGeometry {
  const s = SEAT;
  const face = -CARRIAGE_WALL_LATERAL;
  const rollZ = face + s.rollOut;
  const back = slab(
    {
      x: [-s.halfLength, s.halfLength],
      y: [s.backBottom, s.rollHeight],
      z: [rollZ - s.backThickness / 2, rollZ + s.backThickness / 2],
    },
    MOQUETTE_TILE_M,
    'x',
    // Top leaning back towards the wall.
    -s.backTiltDeg,
  );
  return merged([back, bar(s.rollRadius, s.halfLength, s.rollHeight, rollZ, MOQUETTE_TILE_M)]);
}

/**
 * The carriage: the interior foreground and the camera, swaying together with the ride.
 * Add {@link Carriage.object} to the scene; it holds the camera.
 */
export class Carriage {
  /** The rig: moves with the carriage body's sway. */
  readonly object = new Group();
  /** The interior foreground meshes. */
  readonly interior = new Group();
  readonly wall: Mesh;
  readonly wood: Mesh;
  readonly seat: Mesh;
  /** The current sway pose (read-only outside). */
  readonly pose: SwayPose = createSwayPose();
  /** World-space direction towards the interior's light, shared by its materials. */
  readonly light = new Vector3(...INTERIOR_LIGHT_DIRECTION).normalize();

  constructor(look: Look, textures: BakedTextures, camera: PerspectiveCamera) {
    this.object.name = 'carriage';
    this.interior.name = 'carriage-interior';

    // Lit by the interior's own light, shaded through the shared ramp and palette colours.
    const light = this.light;
    this.wall = new Mesh(wallGeometry(), createToonMaterial(look, { color: CARRIAGE.wall, light }));
    this.wall.name = 'carriage-wall';
    this.wood = new Mesh(
      woodGeometry(),
      createToonMaterial(look, { color: CARRIAGE.wood, map: textures.woodGrain, light }),
    );
    this.wood.name = 'carriage-wood';
    this.seat = new Mesh(
      seatGeometry(),
      createToonMaterial(look, { color: CARRIAGE.seat, map: textures.moquette, light }),
    );
    this.seat.name = 'carriage-seat';
    this.interior.add(this.wall, this.wood, this.seat);

    // Level, looking out of the window (-z); the lens shift frames the sill and seat below.
    camera.position.set(0, CAMERA_EYE_ABOVE_FLOOR, 0);
    camera.rotation.set(0, 0, 0);
    // Offsets are fractions of a 1 × 1 full view, so the shift holds at any aspect ratio.
    // (setViewOffset also sets the aspect to the full view's, so put the real one back.)
    const aspect = camera.aspect;
    camera.setViewOffset(1, 1, 0, CAMERA_VIEW_SHIFT, 1, 1);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    this.object.add(this.interior, camera);
    this.apply();
  }

  /**
   * Sway with the ride: `distance` (m) and `speed` (m/s) from the ride, `amount` 1 for the full
   * motion and 0 for none (reduced motion). Allocates nothing.
   */
  update(distance: number, speed: number, amount: number): void {
    swayPose(distance, speed, amount, this.pose);
    this.apply();
  }

  private apply(): void {
    // Roll about the line's axis (x), pitch about the lateral axis (z); the pivot is the floor.
    this.object.position.set(0, CARRIAGE_FLOOR_HEIGHT + this.pose.heave, 0);
    this.object.rotation.set(this.pose.roll, 0, this.pose.pitch);
  }
}
