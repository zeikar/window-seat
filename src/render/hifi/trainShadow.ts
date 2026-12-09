import { BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, Path, Shape, ShapeGeometry, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CARRIAGE_FLOOR_ABOVE_RAIL, CARRIAGE_WALL_LATERAL, WINDOW_HALF_WIDTH_M } from '../../config';

// SPIKE: an invisible train body that only casts shadows: both side walls with a row of window
// openings, the roof and the underframe, the length of a train. The low sun comes through the
// windows behind the eye as warm patches on the seats and wall, and the train's shadow (with
// window-shaped light in it) lies on the embankment outside.

const LENGTH = 160;
const PERIOD = 5.2;
const WINDOW_BOTTOM = 0.72;
const WINDOW_TOP = 2.05;
const ROOF = 2.55;

function wall(z: number, period: number, hw: number, offset: number): BufferGeometry {
  const shape = new Shape();
  shape.moveTo(-LENGTH / 2, -0.15);
  shape.lineTo(LENGTH / 2, -0.15);
  shape.lineTo(LENGTH / 2, ROOF);
  shape.lineTo(-LENGTH / 2, ROOF);
  shape.closePath();
  const n = Math.floor(LENGTH / 2 / period) - 1;
  for (let k = -n; k <= n; k++) {
    const x = k * period + offset;
    const hole = new Path();
    hole.moveTo(x - hw, WINDOW_BOTTOM);
    hole.lineTo(x - hw, WINDOW_TOP);
    hole.lineTo(x + hw, WINDOW_TOP);
    hole.lineTo(x + hw, WINDOW_BOTTOM);
    hole.closePath();
    shape.holes.push(hole);
  }
  const g = new ShapeGeometry(shape);
  g.translate(0, 0, z);
  return g;
}

/** Add to the carriage rig (rig-local metres from the floor on the track centreline). */
export function createTrainShadowCaster(): Group {
  const group = new Group();
  group.name = 'hifi-train-shadow';
  const roof = new BoxGeometry(LENGTH, 0.1, CARRIAGE_WALL_LATERAL * 2 + 0.1);
  roof.translate(0, ROOF + 0.05, 0);
  const under = new BoxGeometry(LENGTH, CARRIAGE_FLOOR_ABOVE_RAIL - 0.3, CARRIAGE_WALL_LATERAL * 2 - 0.4);
  under.translate(0, -(CARRIAGE_FLOOR_ABOVE_RAIL - 0.3) / 2 - 0.15, 0);
  const geometry = mergeGeometries([
    // Behind the eye: narrower windows with piers, so the light falls in stripes.
    wall(CARRIAGE_WALL_LATERAL + 0.05, 2.4, 0.75, 0.5),
    wall(-CARRIAGE_WALL_LATERAL - 0.12, PERIOD, WINDOW_HALF_WIDTH_M, 0),
    roof.toNonIndexed(),
    under.toNonIndexed(),
  ].map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    return g;
  }));
  // Draws nothing on screen; the shadow pass still renders it.
  const material = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide });
  material.name = 'hifi-shadow-only';
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  group.add(mesh);
  return group;
}
