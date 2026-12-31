import {
  Color,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
  type BufferGeometry,
  type InstancedMesh,
  type Mesh,
  type ShaderMaterial,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_EYE_ABOVE_FLOOR,
  CAMERA_FOV_DEG,
  CAMERA_HEIGHT,
  CAMERA_NEAR_M,
  CARRIAGE_FLOOR_ABOVE_RAIL,
  CARRIAGE_WALL_LATERAL,
  CRUISE_SPEED,
  RAIL_JOINT_SPACING,
  GAUGE_BODY_HALF_WIDTH,
  TRACK_BED_HEIGHT,
  TRAVEL_SCREEN_X,
  VIEW_WIDEST,
  WINDOW_HALF_WIDTH_M,
} from '../config';
import { CARRIAGE, GOLDEN_HOUR } from '../palette';
import { AXLE_OFFSETS, railJointBump } from '../sim/sway';
import { getBakedTextures } from './bake';
import { POSTER_PLACES } from './posters/hang';
import { SHEET_FOLD, SHEET_HEIGHT } from './posters/print';
import { BENCH, Carriage, lookAtInterior, ORDINARY_VIEW_TAN, POLES, POSTERS, STRAPS, strapX, WIDE_HALF_LENGTH, WINDOW } from './Carriage';
import { viewZoom } from './Engine';
import { createLook, rampLevel, shadeDiffuse } from './surface';

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();

/** The vertices of the window's reveal: the frame's inner side, on the opening's outline and facing its middle. */
function revealVertices(geometry: BufferGeometry): number[] {
  const w = WINDOW;
  const middle = (w.top + w.bottom) / 2;
  const [position, normal] = [geometry.getAttribute('position'), geometry.getAttribute('normal')];
  const out: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const [x, y] = [position.getX(i), position.getY(i)];
    const dx = Math.abs(x) - w.halfWidth + w.cornerRadius;
    const dy = Math.abs(y - middle) - (w.top - w.bottom) / 2 + w.cornerRadius;
    const edge = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - w.cornerRadius;
    if (Math.abs(edge) > 1e-3) continue;
    // Which way the outline faces there: across a straight side, or out from a corner's centre.
    const [ox, oy] = dx > 0 && dy > 0 ? [dx, dy] : dx > dy ? [1, 0] : [0, 1];
    const inwards = -(normal.getX(i) * Math.sign(x) * ox + normal.getY(i) * Math.sign(y - middle) * oy) / Math.hypot(ox, oy);
    if (inwards > 0.7) out.push(i);
  }
  return out;
}

function setup(aspect = 16 / 9): { carriage: Carriage; camera: PerspectiveCamera } {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, aspect, CAMERA_NEAR_M, 8000);
  const carriage = new Carriage(look, textures, camera);
  // As the engine does on resize: the aspect changes after the carriage has framed the view.
  camera.aspect = aspect;
  camera.zoom = viewZoom(aspect);
  camera.updateProjectionMatrix();
  carriage.update(0, 0, 0);
  carriage.object.updateMatrixWorld(true);
  return { carriage, camera };
}

/** What a screen point (fractions of the canvas from the top left) sees of the interior. */
function hitAt(carriage: Carriage, camera: PerspectiveCamera, x: number, y: number, ignoreStraps = false) {
  const raycaster = new Raycaster();
  raycaster.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), camera);
  const hit = raycaster
    .intersectObject(carriage.interior, true)
    .find((h) => !h.object.name.endsWith('-outline') && !(ignoreStraps && h.object === carriage.straps));
  return hit ? { name: hit.object.name, normal: hit.face!.normal.clone(), point: hit.point.clone() } : null;
}

/** Where a rig-local point falls on the canvas, as fractions from the top left. */
function screenOf(carriage: Carriage, camera: PerspectiveCamera, local: Vector3): { x: number; y: number } {
  const p = carriage.object.localToWorld(local.clone()).project(camera);
  return { x: (p.x + 1) / 2, y: (1 - p.y) / 2 };
}

/** The fraction of the canvas from the top at which the horizon straight out falls. */
function horizonY(camera: PerspectiveCamera): number {
  const p = camera.getWorldPosition(new Vector3()).add(new Vector3(0, 0, -1000)).project(camera);
  return (1 - p.y) / 2;
}

/** The posters drawn: the middle and the bottom edge of each, and the atlas's cell it shows. */
function drawnPosters(carriage: Carriage): { x: number; bottom: number; cell: string }[] {
  const { geometry } = carriage.posters;
  const [position, uv] = [geometry.getAttribute('position'), geometry.getAttribute('uv')];
  const mean = (of: (i: number) => number, from: number) => [0, 1, 2, 3, 4, 5].reduce((sum, k) => sum + of(from + k) / 6, 0);
  return Array.from({ length: Math.min(geometry.drawRange.count, position.count) / 6 }, (_, n) => ({
    x: mean((i) => position.getX(i), n * 6),
    bottom: Number(Math.min(...[0, 1, 2, 3, 4, 5].map((k) => position.getY(n * 6 + k))).toFixed(4)),
    cell: `${mean((i) => uv.getX(i), n * 6).toFixed(3)},${mean((i) => uv.getY(i), n * 6).toFixed(3)}`,
  }));
}

/** Labels down a column of the view, with repeats collapsed. */
function column(carriage: Carriage, camera: PerspectiveCamera, x: number): string[] {
  const labels: string[] = [];
  for (let y = 0.005; y < 1; y += 0.005) {
    const label = hitAt(carriage, camera, x, y)?.name ?? 'outside';
    if (labels[labels.length - 1] !== label) labels.push(label);
  }
  return labels;
}

/** Share of a grid over the view that sees straight out through the window. */
function outsideShare(carriage: Carriage, camera: PerspectiveCamera): number {
  let outside = 0;
  let total = 0;
  for (let j = 0; j < 72; j++) {
    for (let i = 0; i < 128; i++) {
      total++;
      if (!hitAt(carriage, camera, (i + 0.5) / 128, (j + 0.5) / 72)) outside++;
    }
  }
  return outside / total;
}

/** The ride distance at the peak of the nearest axle's rail-joint knock. */
const KNOCK_PEAK = -AXLE_OFFSETS[1]! + 4 * RAIL_JOINT_SPACING + 0.3;

describe('Carriage', () => {
  it('rests the camera at the origin, at eye height across the aisle, looking sideways out of the window', () => {
    const { carriage, camera } = setup();
    expect(camera.parent).toBe(carriage.object);
    expect(CAMERA_HEIGHT).toBeCloseTo(TRACK_BED_HEIGHT + CARRIAGE_FLOOR_ABOVE_RAIL + CAMERA_EYE_ABOVE_FLOOR, 12);
    // PLAN §6: the eye at rest is the world origin.
    const eye = camera.getWorldPosition(new Vector3());
    expect(eye.toArray().map((v) => Number(v.toFixed(12)))).toEqual([0, 0, 0]);
    // The rig's origin is the carriage floor on the track centreline: the eye is
    // CAMERA_EYE_ABOVE_FLOOR above it and CAMERA_ACROSS_AISLE across the aisle, inside the
    // car's far wall, so the ground datum is CAMERA_HEIGHT below the eye.
    expect(carriage.object.position.toArray()).toEqual([0, -CAMERA_EYE_ABOVE_FLOOR, -CAMERA_ACROSS_AISLE]);
    expect(camera.position.toArray()).toEqual([0, CAMERA_EYE_ABOVE_FLOOR, CAMERA_ACROSS_AISLE]);
    expect(CAMERA_ACROSS_AISLE).toBeLessThan(CARRIAGE_WALL_LATERAL);
    const forward = camera.getWorldDirection(new Vector3());
    expect(forward.toArray().map((v) => Number(v.toFixed(9)))).toEqual([0, 0, -1]);
    // The horizon sits above the middle of the view, about 0.41 down, inside the window.
    expect(horizonY(camera)).toBeCloseTo(0.41, 3);
  });

  it('frames the window with the ads and rack above and the bench below', () => {
    const { carriage, camera } = setup();
    const horizon = horizonY(camera);
    // Straight out, at the horizon and a little above and below: nothing but the outside.
    for (const [x, y] of [
      [0.5, horizon],
      [0.2, horizon - 0.15],
      [0.6, horizon + 0.2],
    ] as const) {
      expect(hitAt(carriage, camera, x, y), `${x}, ${y}`).toBeNull();
    }
    // Down a column clear of the poles, mullion and straps: ads (cut off by the top of the
    // view), the strap rail and luggage rack, the wall and window frame, the view out, then
    // the bench, whose backrest overlaps the sill, and the kick plate under it.
    const labels = column(carriage, camera, 0.27);
    expect(labels[0]).toBe('carriage-posters');
    expect(labels.indexOf('carriage-stainless')).toBeGreaterThan(0);
    const out = labels.indexOf('outside');
    expect(out).toBeGreaterThan(labels.indexOf('carriage-stainless'));
    expect(labels[out - 1]).toBe('carriage-panels');
    expect(labels[out + 1]).toBe('carriage-seat');
    expect(labels[labels.length - 1]).toBe('carriage-stainless');
    expect(labels.filter((l) => l === 'outside')).toHaveLength(1);
    // The ads run along the whole top of the view.
    for (const x of [-1.5, -0.3, 0.3, 0.9]) {
      const p = screenOf(carriage, camera, new Vector3(x, 2.3, -CARRIAGE_WALL_LATERAL));
      expect(hitAt(carriage, camera, p.x, 0.01)?.name, `poster at ${x}`).toBe('carriage-posters');
    }
    // The grab poles stand floor to ceiling, in front of the window.
    let poles = 0;
    for (const x of POLES.x) {
      const sx = screenOf(carriage, camera, new Vector3(x, CAMERA_EYE_ABOVE_FLOOR, -CARRIAGE_WALL_LATERAL + POLES.out)).x;
      if (sx < 0 || sx > 1) continue;
      poles++;
      for (const y of [0.02, horizon, 0.98]) expect(hitAt(carriage, camera, sx, y)?.name, `pole ${x} at ${y}`).toBe('carriage-stainless');
    }
    expect(poles).toBe(2);
  });

  it('keeps the view out dominant: about half the frame, at 16:9 and more at 4:3', () => {
    const wide = setup(16 / 9);
    const share = outsideShare(wide.carriage, wide.camera);
    expect(share).toBeGreaterThan(0.43);
    const square = setup(4 / 3);
    expect(outsideShare(square.carriage, square.camera)).toBeGreaterThan(share);
  });

  // 21:9, 32:9, that with a browser's bars on two monitors, the widest view, and strips along a screen's edge.
  for (const aspect of [21 / 9, 32 / 9, 5120 / 1290, 3840 / 945, VIEW_WIDEST, 5, 8, 30]) {
    it(`fills the picture's sides from top to bottom at ${aspect.toFixed(2)}:1`, () => {
      const { carriage, camera } = setup(aspect);
      for (const x of [0.0005, 0.01, 0.03, 0.97, 0.99, 0.9995]) expect(column(carriage, camera, x), `at ${x}`).not.toContain('outside');
      // The view out is still there, about the horizon.
      expect(horizonY(camera)).toBeCloseTo(0.41, 3);
      for (const x of [0.45, 0.55]) expect(hitAt(carriage, camera, x, 0.41, true)).toBeNull();
    });
  }

  it('hangs its posters and straps on in their rhythm out to the sides of the widest view', () => {
    const { carriage, camera } = setup(VIEW_WIDEST);
    const row = drawnPosters(carriage).filter((p) => p.bottom === POSTERS.rowBottom);
    const straps = Array.from({ length: carriage.straps.count }, (_, i) => strapX(i));
    const reach = (depth: number): number => depth / camera.projectionMatrix.elements[0]!;
    const wall = CAMERA_ACROSS_AISLE + CARRIAGE_WALL_LATERAL;
    for (const [what, xs, pitch, half, side] of [
      ['posters', row.map((p) => p.x), POSTERS.rowPitch, POSTERS.width / 2, reach(wall)],
      ['straps', straps, STRAPS.spacing, STRAPS.handleRadius, reach(wall - STRAPS.railOut)],
    ] as const) {
      const sorted = [...xs].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!, what).toBeCloseTo(pitch, 5);
      // The next one either way would hang out of sight.
      expect(sorted[0]! - pitch + half, what).toBeLessThan(-side);
      expect(sorted.at(-1)! + pitch - half, what).toBeGreaterThan(side);
    }
    // No poster hangs beside its like.
    const along = [...row].sort((a, b) => a.x - b.x);
    for (let i = 1; i < along.length; i++) expect(along[i]!.cell).not.toBe(along[i - 1]!.cell);
    expect(WIDE_HALF_LENGTH).toBeGreaterThan(reach(wall));
  });

  it('draws its ends in a wide window alone, and never in the reflection at rest', () => {
    const { carriage, camera } = setup(21 / 9);
    const drawn = () => [carriage.panels, carriage.seat, carriage.stainless, carriage.posters].map((m) => Math.min(m.geometry.drawRange.count, m.geometry.getAttribute('position').count)).concat(carriage.straps.count);
    const shape = (aspect: number) => {
      camera.aspect = aspect;
      camera.zoom = viewZoom(aspect);
      camera.updateProjectionMatrix();
      carriage.update(0, 0, 0);
      return drawn();
    };
    const ordinary = shape(16 / 9);
    expect(shape(21 / 9)).toEqual(ordinary);
    // Nothing of an ordinary window's carriage lies past the old wall's end, and it reaches as far as such a window sees.
    const position = carriage.panels.geometry.getAttribute('position');
    let far = 0;
    for (let i = 0; i < ordinary[0]!; i++) far = Math.max(far, Math.abs(position.getX(i)));
    expect(far).toBe(BENCH.halfLength);
    expect(BENCH.halfLength).toBeGreaterThan(ORDINARY_VIEW_TAN * (CAMERA_ACROSS_AISLE + CARRIAGE_WALL_LATERAL));
    const wide = shape(32 / 9);
    wide.forEach((count, i) => expect(count).toBeGreaterThan(ordinary[i]!));
    carriage.rest();
    expect(drawn()).toEqual(ordinary);
    carriage.resume();
    expect(drawn()).toEqual(wide);
    // It costs a wide window little.
    const triangles = (counts: number[]) => counts.slice(0, 4).reduce((a, b) => a + b, 0) / 3;
    expect(triangles(wide) - triangles(ordinary)).toBeLessThan(1500);
  });

  it('has an interior close-up reference view: the bench, a grab pole and the kick plate fill most of it', () => {
    const { carriage, camera } = setup();
    lookAtInterior(camera);
    camera.updateMatrixWorld(true);
    // The same eye, looking down at the bench, zoomed in.
    expect(camera.getWorldPosition(new Vector3()).length()).toBeLessThan(1e-9);
    expect(camera.fov).toBeLessThan(CAMERA_FOV_DEG / 2);
    expect(outsideShare(carriage, camera)).toBeLessThan(0.3);
    // Down the middle: a strip of the view out along the top, then the bench, then the kick
    // plate to the bottom edge (no floor is modelled, so none may show).
    expect(column(carriage, camera, 0.5)).toEqual(['outside', 'carriage-seat', 'carriage-stainless']);
    // A grab pole stands in it, top to bottom (its axis is a straight line on screen).
    const z = -CARRIAGE_WALL_LATERAL + POLES.out;
    const foot = screenOf(carriage, camera, new Vector3(POLES.x[0], 0, z));
    const head = screenOf(carriage, camera, new Vector3(POLES.x[0], POLES.height, z));
    for (const y of [0.1, 0.5, 0.95]) {
      const x = foot.x + ((head.x - foot.x) * (y - foot.y)) / (head.y - foot.y);
      expect(x, `pole at ${y}`).toBeGreaterThan(0.05);
      expect(x, `pole at ${y}`).toBeLessThan(0.95);
      expect(hitAt(carriage, camera, x, y)?.name, `pole at ${y}`).toBe('carriage-stainless');
    }
  });

  it('shows its strongly rounded window corners and a mullion splitting a wide and a narrow pane', () => {
    const { carriage, camera } = setup();
    const w = WINDOW;
    expect(w.cornerRadius).toBeGreaterThan(0.2);
    // Each corner of the opening: on the diagonal just inside the square corner is the frame
    // and wall (or, at the bottom, the backrest in front of them); just inside the rounded
    // corner is the outside.
    const glassZ = -CARRIAGE_WALL_LATERAL - w.wallThickness;
    const r = w.cornerRadius;
    for (const sx of [-1, 1]) {
      for (const [sy, y] of [
        [-1, w.bottom],
        [1, w.top],
      ] as const) {
        const at = (inset: number) => {
          const p = screenOf(carriage, camera, new Vector3(sx * (w.halfWidth - inset), y - sy * inset, glassZ));
          return hitAt(carriage, camera, p.x, p.y, true)?.name ?? 'outside';
        };
        expect(at(0.02), `square corner ${sx}, ${sy}`).toBe(sy < 0 ? 'carriage-seat' : 'carriage-panels');
        expect(at(r * 0.4), `inside the rounded corner ${sx}, ${sy}`).toBe('outside');
      }
    }
    const wide = w.mullionX + w.halfWidth;
    const narrow = w.halfWidth - w.mullionX;
    expect(wide / narrow).toBeGreaterThan(1.5);
    const m = screenOf(carriage, camera, new Vector3(w.mullionX, CAMERA_EYE_ABOVE_FLOOR, glassZ + 0.01));
    expect(hitAt(carriage, camera, m.x, horizonY(camera))?.name).toBe('carriage-panels');
  });

  it('opens the window over the half-width the ride stops inside the platform (config WINDOW_HALF_WIDTH_M)', () => {
    // The ride (src/sim, which cannot import render code) reads the window's span from config.
    expect(WINDOW.halfWidth).toBe(WINDOW_HALF_WIDTH_M);
    // And the drawn opening really spans it: at eye height on the glass, just inside each end
    // is the outside, and just beyond the frame is the carriage.
    const { carriage, camera } = setup();
    const glassZ = -CARRIAGE_WALL_LATERAL - WINDOW.wallThickness;
    const at = (x: number) => {
      const p = screenOf(carriage, camera, new Vector3(x, CAMERA_EYE_ABOVE_FLOOR, glassZ));
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(1);
      return hitAt(carriage, camera, p.x, p.y, true)?.name ?? 'outside';
    };
    for (const sx of [-1, 1]) {
      expect(at(sx * (WINDOW_HALF_WIDTH_M - 0.03)), `inside ${sx}`).toBe('outside');
      expect(at(sx * (WINDOW_HALF_WIDTH_M + WINDOW.frame + 0.03)), `beyond ${sx}`).not.toBe('outside');
    }
  });

  // PLAN §6, "The sun": a three-quarter backlight just off frame. At 16:9 the disc is about 20°
  // beyond the right edge (towards the direction of travel), low over the horizon; the widest
  // window streaming plans for (3.7:1) brings it to the edge.
  for (const [label, aspect, from, to] of [
    ['16:9', 16 / 9, 1.8, 2.4],
    ['4:3', 4 / 3, 2.4, 3.2],
    ['3.7:1', 3.7, 0.95, 1.1],
  ] as const) {
    it(`keeps the low golden-hour sun just off the right of the frame at ${label}`, () => {
      const { camera } = setup(aspect);
      const sun = look.uniforms.uSunDir.value;
      const eye = camera.getWorldPosition(new Vector3());
      const p = eye.clone().add(sun.clone().multiplyScalar(1000)).project(camera);
      // In front of the camera (not mirrored from behind it), off to the right. (So far off
      // axis, the 12° sun projects about level with the frame's top.)
      expect(p.z).toBeLessThan(1);
      expect(p.x, `${p.x}, ${p.y}`).toBeGreaterThan(from);
      expect(p.x, `${p.x}, ${p.y}`).toBeLessThan(to);
      expect(Math.abs(p.y), `${p.x}, ${p.y}`).toBeLessThan(1.2);
    });
  }

  it('stays inside the carriage body, clear of the track envelope and well in front of the eye', () => {
    const { carriage } = setup();
    carriage.object.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      // Lateral is -z: nothing reaches past the wall, inside the gauge's car body.
      expect(-box.min.z, mesh.name).toBeLessThanOrEqual(CARRIAGE_WALL_LATERAL + WINDOW.wallThickness + 0.01);
      expect(-box.min.z).toBeLessThan(GAUGE_BODY_HALF_WIDTH);
      // Everything stands at least a metre in front of the eye, across the aisle.
      if (mesh.name !== 'carriage-straps' && mesh.name !== 'carriage-straps-outline') {
        expect(CAMERA_ACROSS_AISLE - box.max.z, mesh.name).toBeGreaterThan(1);
      }
    });
    // The straps hang from their rail, which is over a metre and a half away.
    expect(CAMERA_ACROSS_AISLE + CARRIAGE_WALL_LATERAL - STRAPS.railOut).toBeGreaterThan(1.5);
  });

  it('is drawn with a handful of meshes, the surface material and palette colours, lit by its own light', () => {
    const { carriage } = setup();
    const meshes: Mesh[] = [];
    carriage.object.traverse((o) => {
      if ((o as Mesh).isMesh) meshes.push(o as Mesh);
    });
    // Few draw calls: the static geometry is merged by material.
    expect(meshes.length).toBeLessThanOrEqual(9);
    const material = (mesh: Mesh): ShaderMaterial => mesh.material as ShaderMaterial;
    const surfaces = [carriage.panels, carriage.seat, carriage.stainless, carriage.posters, carriage.straps];
    for (const mesh of surfaces) {
      expect(material(mesh).name, mesh.name).toBe('surface');
      expect(material(mesh).uniforms.uSunDir!.value).toBe(carriage.light);
      expect(material(mesh).uniforms.uRamp).toBe(look.uniforms.uRamp);
      // The interior's light colours, not the sun's.
      expect(material(mesh).uniforms.uShadowTint).toBe(carriage.lightColors.uShadowTint);
      expect(material(mesh).uniforms.uSunColor).toBe(carriage.lightColors.uSunColor);
    }
    expect(carriage.lightColors.uSunColor.value.getHex()).toBe(new Color(GOLDEN_HOUR.cabinLit).getHex());
    expect(carriage.lightColors.uShadowTint.value.getHex()).toBe(new Color(GOLDEN_HOUR.cabinShade).getHex());
    expect(material(carriage.seat).uniforms.uMap!.value).toBe(textures.moquette);
    expect(material(carriage.posters).uniforms.uMap!.value).toBe(textures.posters);
    expect(material(carriage.straps).uniforms.uBaseColor!.value.getHex()).toBe(new Color(CARRIAGE.strap).getHex());
    // Vertex tints are palette colours: the wall and the trim, the cushion and the backrest.
    // (The window's reveal is painted by its depth: the test after next.)
    const tints = (mesh: Mesh): Set<number> => {
      const color = mesh.geometry.getAttribute('color');
      const reveal = mesh === carriage.panels ? new Set(revealVertices(mesh.geometry)) : new Set<number>();
      const out = new Set<number>();
      for (let i = 0; i < color.count; i++) if (!reveal.has(i)) out.add(new Color(color.getX(i), color.getY(i), color.getZ(i)).getHex());
      return out;
    };
    const hex = (c: number) => new Color(c).getHex();
    expect(tints(carriage.panels)).toEqual(new Set([CARRIAGE.wall, CARRIAGE.trim, CARRIAGE.sash, CARRIAGE.sashLit, CARRIAGE.sashUnder, CARRIAGE.sashCatch].map(hex)));
    expect(tints(carriage.seat)).toEqual(new Set([hex(CARRIAGE.seat), hex(CARRIAGE.seatBack)]));
    expect(tints(carriage.stainless)).toEqual(new Set([hex(CARRIAGE.stainless), hex(CARRIAGE.kickPlate)]));
    // The glass is a faint transparent tint over the view.
    expect(material(carriage.glass).transparent).toBe(true);
    expect(material(carriage.glass).uniforms.uOpacity!.value).toBeLessThan(0.15);
    expect(carriage.light.length()).toBeCloseTo(1, 9);
  });

  it('is drawn from the nearest layer to the wall behind them on Low, where every pixel hidden after it is drawn is dear, and as it comes elsewhere (#327)', () => {
    const { carriage } = setup();
    const layers = [carriage.seat, carriage.stainless, carriage.posters, carriage.straps, carriage.panels];
    expect(layers.map((m) => m.renderOrder)).toEqual([0, 0, 0, 0, 0]);
    carriage.nearestFirst(true);
    const orders = layers.map((m) => m.renderOrder);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
    // Before all the world, whose least is a layer's of the ground or above.
    expect(Math.max(...orders)).toBeLessThan(0);
    expect(new Set(orders).size).toBe(orders.length);
    carriage.nearestFirst(false);
    expect(layers.map((m) => m.renderOrder)).toEqual([0, 0, 0, 0, 0]);
  });

  it('opens the narrow pane alone: its slim sash bar crosses neither the horizon, the wide pane nor the straps’ handles', () => {
    const { carriage, camera } = setup();
    const w = WINDOW;
    const front = -CARRIAGE_WALL_LATERAL - w.wallThickness + w.sash.proud;
    const at = (x: number, y: number) => hitAt(carriage, camera, x, y, true)?.name ?? 'outside';
    const bar = screenOf(carriage, camera, new Vector3((w.mullionX + w.halfWidth) / 2, w.sash.y, front));
    expect(at(bar.x, bar.y)).toBe('carriage-panels');
    // Slim: glass again little more than a hundredth of the view above and below its middle.
    expect([at(bar.x, bar.y - 0.012), at(bar.x, bar.y + 0.012)]).toEqual(['outside', 'outside']);
    // Well over the horizon, and under the handles at rest.
    expect(horizonY(camera) - bar.y).toBeGreaterThan(0.1);
    const foot = screenOf(carriage, camera, new Vector3(strapX(8), STRAPS.railHeight - STRAPS.length - 1.6 * STRAPS.handleRadius, STRAPS.railOut - CARRIAGE_WALL_LATERAL));
    expect(bar.y).toBeGreaterThan(foot.y);
    // Nothing of it in the wide pane, all along (but for the poles in front).
    for (let x = -w.halfWidth + 0.05; x < w.mullionX - 0.05; x += 0.05) {
      const p = screenOf(carriage, camera, new Vector3(x, w.sash.y, front));
      expect(['outside', 'carriage-stainless'], `at ${x}`).toContain(at(p.x, p.y));
    }
  });

  it('paints the window’s reveal to fall off from the glass into the room, in a warm grey that is never pink', () => {
    const { geometry } = setup().carriage.panels;
    const [position, color] = [geometry.getAttribute('position'), geometry.getAttribute('color')];
    const at = new Map<string, number>();
    const vertices = revealVertices(geometry);
    expect(vertices.length).toBeGreaterThan(0);
    for (const i of vertices) {
      const c = new Color(color.getX(i), color.getY(i), color.getZ(i)).convertLinearToSRGB();
      expect(c.r).toBeGreaterThanOrEqual(c.g);
      expect(c.g).toBeGreaterThan(c.b);
      expect(c.r - c.g, 'more yellow than red').toBeLessThan(c.g - c.b);
      // By depth, at the window's foot, where the straight sides begin.
      if (Math.abs(position.getY(i) - (WINDOW.bottom + WINDOW.cornerRadius)) < 1e-4) at.set((position.getZ(i) + CARRIAGE_WALL_LATERAL + WINDOW.wallThickness).toFixed(4), c.g);
    }
    const byDepth = [...at].sort(([a], [b]) => Number(a) - Number(b)).map(([, g]) => g);
    expect(byDepth.length).toBeGreaterThanOrEqual(3);
    const deepest = Math.min(...byDepth);
    expect(deepest / byDepth[0]!).toBeLessThan(0.85);
    // The worn lip catches a little light again.
    expect(byDepth.at(-1)! / deepest).toBeGreaterThan(1.1);
  });

  it('puts the wall and backrest clearly inside the lit band, with an off-white wall and a darker shadow', () => {
    const { carriage } = setup();
    const ramp = GOLDEN_HOUR.ramp;
    const edges = ramp.slice(1).map((stop) => stop.from);
    const clear = (nDotL: number) => Math.min(...edges.map((e) => Math.abs(nDotL - e)));
    const wall = new Vector3(0, 0, 1).dot(carriage.light);
    const tilt = (BENCH.backTiltDeg * Math.PI) / 180;
    const backrest = new Vector3(0, Math.sin(tilt), Math.cos(tilt)).dot(carriage.light);
    const top = new Vector3(0, 1, 0).dot(carriage.light);
    for (const [name, n] of [
      ['wall', wall],
      ['backrest', backrest],
      ['cushion top', top],
    ] as const) {
      expect(rampLevel(ramp, n), name).toBe(1);
      expect(clear(n), `${name} N·L ${n}`).toBeGreaterThan(0.1);
    }
    // Every flat face of the panels and the seat sits well away from a band edge.
    for (const mesh of [carriage.panels, carriage.seat]) {
      const normal = mesh.geometry.getAttribute('normal');
      const seen = new Set<string>();
      for (let i = 0; i < normal.count; i++) {
        const n = new Vector3().fromBufferAttribute(normal, i);
        const axisAligned = [n.x, n.y, n.z].filter((v) => Math.abs(Math.abs(v) - 1) < 1e-6).length === 1;
        const key = n.toArray().map((v) => v.toFixed(3)).join();
        if (!axisAligned || seen.has(key)) continue;
        seen.add(key);
        expect(clear(n.dot(carriage.light)), `${mesh.name} face ${key}`).toBeGreaterThan(0.04);
      }
    }
    // The lit wall reads off-white or cream: bright, near neutral, a touch warm, never pink.
    const shade = (hex: number, nDotL: number, surface: 'carriagePanel' | 'moquette' = 'carriagePanel') =>
      shadeDiffuse(look, surface, new Color(hex), nDotL, new Color(), carriage.lightColors);
    const lit = shade(CARRIAGE.wall, wall).convertLinearToSRGB();
    expect(lit.r).toBeGreaterThan(0.85);
    expect(lit.r - lit.b).toBeLessThan(0.12);
    expect(lit.r - lit.g).toBeLessThan(0.05);
    expect(lit.r).toBeGreaterThanOrEqual(lit.b);
    // The moquette's shadow band is clearly darker than its lit band, not just bluer.
    const luma = (c: Color) => 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
    const seatBase = 0x2c4292; // a mid moquette texel over the neutral seat colour
    expect(luma(shade(seatBase, 0.05, 'moquette'))).toBeLessThan(luma(shade(seatBase, 0.8, 'moquette')) * 0.7);
    expect(luma(shade(CARRIAGE.wall, 0.05))).toBeLessThan(luma(lit) * 0.8);
  });

  it('maps every poster to its own cell of their texture, a wide window’s too', () => {
    const { carriage } = setup();
    const uv = carriage.posters.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
      expect(uv.getX(i)).toBeLessThanOrEqual(1);
    }
    const cells = (of: Carriage) => new Set(drawnPosters(of).map((p) => p.cell));
    expect(drawnPosters(carriage)).toHaveLength(POSTERS.rowCount + 2);
    expect(cells(carriage).size).toBe(POSTERS.rowCount + 2);
    const wide = setup(VIEW_WIDEST).carriage;
    expect(drawnPosters(wide)).toHaveLength(uv.count / 6);
    expect(cells(wide).size).toBe(POSTER_PLACES);
  });

  it('shows the lower half of the row over an ordinary window, down to its foot, with nothing across it: the poles stand in its gaps', () => {
    const { carriage, camera } = setup();
    const bottom = POSTERS.rowBottom;
    const fold = bottom + POSTERS.height * (1 - SHEET_FOLD / SHEET_HEIGHT);
    for (const cx of [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((n) => n * POSTERS.rowPitch)) {
      for (const across of [-0.46, -0.2, 0, 0.2, 0.46]) {
        for (const y of [bottom + 0.005, (bottom + fold) / 2, fold - 0.004]) {
          const at = screenOf(carriage, camera, new Vector3(cx + across * POSTERS.width, y, -CARRIAGE_WALL_LATERAL));
          expect(at.y, `${y}`).toBeGreaterThan(0);
          expect(hitAt(carriage, camera, at.x, at.y)?.name, `${cx} ${across}, ${y}`).toBe('carriage-posters');
        }
      }
    }
  });

  it('leaves a grab pole as much wall on its one side as on its other, between two advertisements', () => {
    const { carriage, camera } = setup();
    const row = drawnPosters(carriage).filter((p) => p.bottom === POSTERS.rowBottom).map((p) => p.x);
    const y = POSTERS.rowBottom + 0.02;
    const on = (x: number, z = -CARRIAGE_WALL_LATERAL): number => screenOf(carriage, camera, new Vector3(x, y, z)).x;
    for (const pole of POLES.x) {
      const z = -CARRIAGE_WALL_LATERAL + POLES.out;
      const [from, to] = [on(pole - POLES.radius, z), on(pole + POLES.radius, z)];
      const left = from - Math.max(...row.map((x) => on(x + POSTERS.width / 2)).filter((x) => x < (from + to) / 2));
      const right = Math.min(...row.map((x) => on(x - POSTERS.width / 2)).filter((x) => x > (from + to) / 2)) - to;
      expect(Math.min(left, right), `${pole}`).toBeGreaterThan(0);
      expect(Math.abs(left - right) * 1280, `${pole}`).toBeLessThan(3);
    }
  });

  it('sways with speed, holds still at rest or with sway off, and never turns its heading', () => {
    const { carriage, camera } = setup();
    const rest = { y: carriage.object.position.y, roll: carriage.object.rotation.x };
    expect(rest).toEqual({ y: -CAMERA_EYE_ABOVE_FLOOR, roll: 0 });

    for (let d = 0; d < 200; d += 0.7) {
      carriage.update(d, 0, 1);
      expect(carriage.object.position.y).toBe(rest.y);
      expect(carriage.object.rotation.x).toBe(0);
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
    expect(carriage.object.rotation.x).toBe(carriage.pose.roll + carriage.pose.nod);
  });

  it('pitches the nose up towards the direction of travel, frame left', () => {
    const { carriage } = setup();
    let checked = 0;
    for (let d = 0; d < 200; d += 0.37) {
      carriage.update(d, CRUISE_SPEED, 1);
      if (Math.abs(carriage.pose.pitch) < 1e-6) continue;
      // Nose up (pitch > 0) lifts the end ahead of the seat: towards -x on screen.
      carriage.object.updateMatrixWorld(true);
      const ahead = new Vector3(TRAVEL_SCREEN_X, 0, 0).applyMatrix4(carriage.object.matrixWorld);
      const behind = new Vector3(-TRAVEL_SCREEN_X, 0, 0).applyMatrix4(carriage.object.matrixWorld);
      expect(Math.sign(ahead.y - behind.y)).toBe(Math.sign(carriage.pose.pitch));
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('nods the view at a rail-joint knock, moving the horizon at least a pixel at 720p', () => {
    const { carriage, camera } = setup();
    expect(railJointBump(KNOCK_PEAK)).toBeGreaterThan(0.6);
    carriage.update(KNOCK_PEAK, CRUISE_SPEED, 1);
    carriage.object.updateMatrixWorld(true);
    const withNod = horizonY(camera) * 720;
    expect(carriage.pose.nod).toBeLessThan(0);
    // The same pose without the nod: the roll alone.
    carriage.object.rotation.x = carriage.pose.roll;
    carriage.object.updateMatrixWorld(true);
    const rollOnly = horizonY(camera) * 720;
    expect(Math.abs(withNod - rollOnly)).toBeGreaterThanOrEqual(1);
    // Over the knock, the horizon jumps by more than the roll alone moves it.
    let lo = Infinity;
    let hi = -Infinity;
    for (let d = KNOCK_PEAK - 0.4; d < KNOCK_PEAK + 0.3; d += 0.05) {
      carriage.update(d, CRUISE_SPEED, 1);
      carriage.object.updateMatrixWorld(true);
      const y = horizonY(camera) * 720;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    expect(hi - lo).toBeGreaterThanOrEqual(1);
    // ... and the interior, riding with the camera, does not move on screen at all.
    const seatPoint = new Vector3(0, BENCH.backTop - 0.1, -CARRIAGE_WALL_LATERAL + 0.12);
    const onScreen = (d: number) => {
      carriage.update(d, CRUISE_SPEED, 1);
      carriage.object.updateMatrixWorld(true);
      return screenOf(carriage, camera, seatPoint);
    };
    const a = onScreen(KNOCK_PEAK - 0.4);
    const b = onScreen(KNOCK_PEAK);
    expect(Math.abs(a.y - b.y) * 720).toBeLessThan(1e-6);
  });

  it('hangs the straps from their rail, swinging only while moving, within a few degrees', () => {
    const { carriage } = setup();
    const straps = carriage.straps as InstancedMesh;
    expect(straps.count).toBe(STRAPS.count);
    const m = new Matrix4();
    const position = new Vector3();
    const q = new Quaternion();
    const scale = new Vector3();
    const angle = (i: number): number => {
      straps.getMatrixAt(i, m);
      m.decompose(position, q, scale);
      expect(position.x).toBeCloseTo(strapX(i), 5);
      expect(position.y).toBeCloseTo(STRAPS.railHeight - STRAPS.railRadius, 5);
      return 2 * Math.acos(Math.min(Math.abs(q.w), 1));
    };
    for (let d = 0; d < 100; d += 2.3) {
      carriage.update(d, 0, 1);
      for (let i = 0; i < STRAPS.count; i++) expect(angle(i)).toBe(0);
      carriage.update(d, CRUISE_SPEED, 0);
      for (let i = 0; i < STRAPS.count; i++) expect(angle(i)).toBe(0);
    }
    let peak = 0;
    for (let d = 0; d < 200; d += 0.37) {
      carriage.update(d, CRUISE_SPEED, 1);
      for (let i = 0; i < STRAPS.count; i++) peak = Math.max(peak, angle(i));
    }
    expect(peak).toBeGreaterThan((1 * Math.PI) / 180);
    expect(peak).toBeLessThan((10 * Math.PI) / 180);
  });
});
