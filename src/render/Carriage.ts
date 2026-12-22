import {
  BufferAttribute,
  BoxGeometry,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Path,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  TorusGeometry,
  Vector3,
  Color,
  type BufferGeometry,
  type PerspectiveCamera,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_EYE_ABOVE_FLOOR,
  CAMERA_VIEW_SHIFT,
  CARRIAGE_FLOOR_ABOVE_RAIL,
  CARRIAGE_OUTLINE_WIDTH_PX,
  CARRIAGE_WALL_LATERAL,
  INTERIOR_LIGHT_DIRECTION,
  GAUGE_BODY_TOP,
  INTERIOR_VIEW,
  TRAVEL_SCREEN_X,
  WINDOW_HALF_WIDTH_M,
} from '../config';
import { CARRIAGE, GLASS_TINT_OPACITY, INTERIOR_LIGHT, NEUTRAL_ALBEDO } from '../palette';
import { createStrapSwing, createSwayPose, strapSwing, swayPose, type StrapSwing, type SwayPose } from '../sim/sway';
import { SHADOW_ONLY_LAYER } from './light/Sun';
import { MOQUETTE_SEAM_U, POSTER_COUNT, posterUv, type BakedTextures } from './bake';
import { GLASS_BLENDING } from './post/edges';
import {
  createLightColors,
  createOutline,
  createOutlineMaterial,
  createSurfaceMaterial,
  type LightColorUniforms,
  type Look,
} from './surface';

// The carriage interior and the camera inside it.
//
// A commuter car with longitudinal benches, seen across the aisle: the opposite wall with a
// big round-cornered window (a wide pane and a narrow one), the blue bench below it, grab
// poles in front, and above, the luggage rack, a rail of hanging straps and a row of ad
// posters cut off by the top of the view.
//
// The carriage is a rig: the camera and the interior are its children, so they sway together
// and the interior holds still on screen while the world outside appears to move. Only the
// straps swing against it, and the rail-joint knock nods the view, rocking the world outside
// against the interior. The rig's heading never turns: the camera always looks out sideways
// towards -z (`lateral`), and the line runs along x (see config.ts).
//
// Rig-local units are metres from the carriage floor, on the track centreline. The rig sits so
// that its camera rests at the world origin (config.ts, "Carriage and camera").

const DEG = Math.PI / 180;

/** The window-side wall's inner face, rig-local z. */
const WALL_Z = -CARRIAGE_WALL_LATERAL;

/** The window, in rig-local metres. */
export const WINDOW = {
  /**
   * Bottom and top of the glass opening above the floor. The bottom is a little below the
   * bench's backrest as seen from across the aisle, so the backrest overlaps the sill and the
   * view out reaches right down to it: the near fence shows along the bottom of the window.
   */
  bottom: 0.72,
  top: 2.05,
  /** Half the opening's width along the line (the ride stops this span inside the platform). */
  halfWidth: WINDOW_HALF_WIDTH_M,
  /** Radius of its strongly rounded corners. */
  cornerRadius: 0.26,
  /** Wall thickness: the glass line is this far beyond the wall's inner face. */
  wallThickness: 0.05,
  /** Face width of the thin metal frame around the opening, and how far it stands proud. */
  frame: 0.04,
  frameProud: 0.012,
  /** The mullion splitting a wide pane (towards -x) from a narrow one: centre and half-width. */
  mullionX: 0.62,
  mullionHalfWidth: 0.022,
} as const;

/** The bench below the window, in rig-local metres (z measured out from the wall). */
export const BENCH = {
  halfLength: 4.5,
  /** One seat's width along the line: the moquette's seams fall every this many metres. */
  seatWidth: 0.46,
  cushionTop: 0.44,
  cushionThickness: 0.1,
  /** The cushion's back and front, out from the wall. */
  cushionBack: 0.05,
  cushionFront: 0.54,
  /** Radius of the cushion's rolled front edge. */
  frontRadius: 0.05,
  /** The backrest: height of its top, its lean back towards the wall, thickness, top roll. */
  backTop: 0.74,
  backTiltDeg: 12,
  backThickness: 0.07,
  backTopRadius: 0.035,
  /** The stainless kick plate under the cushion's front, set back this far from it. */
  kickInset: 0.04,
} as const;

/** The luggage rack above the window and the strap rail in front of it. */
const RACK = {
  height: 2.1,
  /** Its longitudinal rods, out from the wall, and the front rail. */
  rods: [0.06, 0.11, 0.16, 0.21, 0.26] as const,
  rodRadius: 0.0055,
  front: 0.31,
  frontRadius: 0.012,
  /** Brackets holding the rack to the wall, along the line. */
  brackets: [-4.1, -2.25, 2.25, 4.1] as const,
} as const;

/** The hanging grab straps, in rig-local metres. */
export const STRAPS = {
  /** The rail they hang from: height, out from the wall, radius. */
  railHeight: 2.15,
  railOut: 0.42,
  railRadius: 0.012,
  /**
   * Where they hang along the line: evenly, but with the low golden-hour sun's line of sight
   * falling between two of them.
   */
  spacing: 0.55,
  offset: 0.55,
  count: 15,
  /** The strap band: length, width, thickness. */
  length: 0.22,
  width: 0.024,
  thickness: 0.004,
  /** The triangular handle: circumradius and tube radius. */
  handleRadius: 0.075,
  handleTube: 0.011,
} as const;

/** The stainless grab poles in front of the bench, floor to ceiling. */
export const POLES = {
  /** Along the line, on the seams between seats. */
  x: [-0.46, 1.38] as const,
  /** Out from the wall: at the cushion's front edge. */
  out: 0.56,
  radius: 0.018,
  height: 2.55,
} as const;

/** The ad posters: a row along the top of the wall, and one beside the window each side. */
export const POSTERS = {
  width: 0.51,
  height: 0.34,
  /** The top row: bottom edge above the floor, and the spacing of their centres. */
  rowBottom: 2.16,
  rowPitch: 0.6,
  rowCount: 13,
  /** The two beside the window: centre x either side, and bottom edge. */
  sideX: 2.48,
  sideBottom: 1.22,
  /** Width of their thin metal frames. */
  frame: 0.012,
} as const;

/** Wall extent: along the line each way, and up to the ceiling. */
const WALL_HALF_LENGTH = 4.5;
const WALL_HEIGHT = 2.55;
/** Panel seams in the wall: vertical ones along the line, and a horizontal one under the rack. */
const SEAMS_X = [-3.6, -2.17, 2.17, 3.6] as const;
const SEAM_Y = 2.08;
const SEAM_WIDTH = 0.006;

/** The attributes a merged part keeps. */
const KEPT_ATTRIBUTES = ['position', 'normal', 'uv', 'color'];

/**
 * Merge parts into one geometry (non-indexed: position, normal, uv, and color when every part
 * is tinted), disposing the parts.
 */
function merged(parts: BufferGeometry[]): BufferGeometry {
  const flat = parts.map((part) => {
    const out = part.index ? part.toNonIndexed() : part;
    if (out !== part) part.dispose();
    for (const name of Object.keys(out.attributes)) {
      if (!KEPT_ATTRIBUTES.includes(name)) out.deleteAttribute(name);
    }
    return out;
  });
  const geometry = mergeGeometries(flat, false);
  for (const part of flat) part.dispose();
  if (!geometry) throw new Error('carriage geometry failed to merge');
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/** Give every vertex of a part the same tint (a palette colour), for a vertex-coloured mesh. */
function tinted(geometry: BufferGeometry, hex: number): BufferGeometry {
  const c = new Color(hex);
  const count = geometry.getAttribute('position').count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) data.set([c.r, c.g, c.b], i * 3);
  geometry.setAttribute('color', new BufferAttribute(data, 3));
  return geometry;
}

/** A box between two corners. */
function box(x: readonly [number, number], y: readonly [number, number], z: readonly [number, number]): BufferGeometry {
  const geometry = new BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0]);
  geometry.translate((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2);
  return geometry;
}

/** A round bar along the line (x), centred at (y, z). */
function rod(radius: number, halfLength: number, y: number, z: number, segments = 16): BufferGeometry {
  const geometry = new CylinderGeometry(radius, radius, halfLength * 2, segments, 1);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(0, y, z);
  return geometry;
}

/** A rounded rectangle as a path (counter-clockwise), for shapes and holes. */
function roundedRect(path: Path, x0: number, y0: number, x1: number, y1: number, r: number): Path {
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0);
  path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x1, y1 - r);
  path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  path.lineTo(x0 + r, y1);
  path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x0, y0 + r);
  path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

/** The window opening's outline (the glass), grown by `grow` metres all round. */
function windowOutline(path: Path, grow: number): Path {
  const w = WINDOW;
  return roundedRect(path, -w.halfWidth - grow, w.bottom - grow, w.halfWidth + grow, w.top + grow, w.cornerRadius + grow);
}

/** Corner segments of the rounded shapes. */
const CURVE_SEGMENTS = 16;

/** The wall: off-white panels around the window opening (and its frame). */
function wallGeometry(): BufferGeometry {
  const shape = new Shape();
  shape.moveTo(-WALL_HALF_LENGTH, 0);
  shape.lineTo(WALL_HALF_LENGTH, 0);
  shape.lineTo(WALL_HALF_LENGTH, WALL_HEIGHT);
  shape.lineTo(-WALL_HALF_LENGTH, WALL_HEIGHT);
  shape.lineTo(-WALL_HALF_LENGTH, 0);
  shape.holes.push(windowOutline(new Path(), WINDOW.frame));
  const geometry = new ShapeGeometry(shape, CURVE_SEGMENTS);
  geometry.translate(0, 0, WALL_Z);
  return geometry;
}

/** The painted panels: the off-white wall, and its light grey metal trim. One mesh. */
function panelGeometry(): BufferGeometry {
  return merged([tinted(wallGeometry(), CARRIAGE.wall), ...trimParts().map((part) => tinted(part, CARRIAGE.trim))]);
}

/** Light grey metal: the window frame lining the opening, the mullion, seams, poster frames. */
function trimParts(): BufferGeometry[] {
  const w = WINDOW;
  const glass = WALL_Z - w.wallThickness;
  // The frame: a rounded ring, its face proud of the wall and its inner side lining the reveal
  // back to the glass.
  const ring = new Shape();
  windowOutline(ring, w.frame);
  ring.holes.push(windowOutline(new Path(), 0));
  const frame = new ExtrudeGeometry(ring, {
    depth: w.wallThickness + w.frameProud,
    bevelEnabled: false,
    curveSegments: CURVE_SEGMENTS,
  });
  frame.translate(0, 0, glass);
  const parts: BufferGeometry[] = [
    frame,
    box(
      [w.mullionX - w.mullionHalfWidth, w.mullionX + w.mullionHalfWidth],
      [w.bottom - 0.01, w.top + 0.01],
      [glass, WALL_Z + w.frameProud * 0.5],
    ),
  ];
  // Panel seams: thin strips just proud of the wall.
  const seam = [WALL_Z, WALL_Z + 0.002] as const;
  for (const x of SEAMS_X) parts.push(box([x - SEAM_WIDTH / 2, x + SEAM_WIDTH / 2], [0, WALL_HEIGHT], seam));
  parts.push(box([-WALL_HALF_LENGTH, WALL_HALF_LENGTH], [SEAM_Y - SEAM_WIDTH / 2, SEAM_Y + SEAM_WIDTH / 2], seam));
  // Poster frames.
  const p = POSTERS;
  const z = [WALL_Z, WALL_Z + 0.01] as const;
  for (const [cx, bottom] of posterPlaces()) {
    const x0 = cx - p.width / 2 - p.frame;
    const x1 = cx + p.width / 2 + p.frame;
    const y0 = bottom - p.frame;
    const y1 = bottom + p.height + p.frame;
    parts.push(box([x0, x1], [y0, bottom], z), box([x0, x1], [bottom + p.height, y1], z));
    parts.push(box([x0, cx - p.width / 2], [bottom, bottom + p.height], z));
    parts.push(box([cx + p.width / 2, x1], [bottom, bottom + p.height], z));
  }
  return parts;
}

/** Centre x and bottom edge of every poster: the top row, then the two beside the window. */
function posterPlaces(): [number, number][] {
  const p = POSTERS;
  const places: [number, number][] = [];
  for (let i = 0; i < p.rowCount; i++) places.push([(i - (p.rowCount - 1) / 2) * p.rowPitch, p.rowBottom]);
  places.push([-p.sideX, p.sideBottom], [p.sideX, p.sideBottom]);
  return places;
}

/** The posters: one quad each, mapped to its own cell of the baked atlas. */
function posterGeometry(): BufferGeometry {
  const p = POSTERS;
  const parts = posterPlaces().map(([cx, bottom], i) => {
    const quad = new PlaneGeometry(p.width, p.height);
    const [u0, v0, u1, v1] = posterUv(i % POSTER_COUNT);
    const uv = quad.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) {
      uv.setXY(k, uv.getX(k) > 0.5 ? u1 : u0, uv.getY(k) > 0.5 ? v1 : v0);
    }
    quad.translate(cx, bottom + p.height / 2, WALL_Z + 0.006);
    return quad;
  });
  return merged(parts);
}

/** Moquette UVs: u along the line, one tile per seat with the seam on the seat boundaries. */
function seatUvs(geometry: BufferGeometry): BufferGeometry {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const s = BENCH.seatWidth;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) / s + MOQUETTE_SEAM_U, (position.getY(i) + position.getZ(i)) / s);
  }
  return geometry;
}

/** The bench: its cushion with a rolled front edge, and the leaning backrest with a rolled top. */
function seatGeometry(): BufferGeometry {
  const b = BENCH;
  const back = WALL_Z + b.cushionBack;
  const front = WALL_Z + b.cushionFront;
  const cushion = box(
    [-b.halfLength, b.halfLength],
    [b.cushionTop - b.cushionThickness, b.cushionTop],
    [back, front - b.frontRadius],
  );
  const roll = rod(b.frontRadius, b.halfLength, b.cushionTop - b.frontRadius, front - b.frontRadius, 24);
  // The backrest leans back towards the wall, pivoting at its foot on the cushion.
  const height = (b.backTop - b.cushionTop) / Math.cos(b.backTiltDeg * DEG);
  const rest = new BoxGeometry(b.halfLength * 2, height, b.backThickness);
  rest.translate(0, height / 2, b.backThickness / 2);
  rest.rotateX(-b.backTiltDeg * DEG);
  const foot = back + b.backThickness * 0.6;
  rest.translate(0, b.cushionTop - 0.02, foot);
  const topZ = foot + b.backThickness / 2 - Math.sin(b.backTiltDeg * DEG) * height;
  const top = rod(b.backTopRadius, b.halfLength, b.backTop, topZ, 24);
  return merged([
    ...[cushion, roll].map((part) => tinted(seatUvs(part), CARRIAGE.seat)),
    ...[rest, top].map((part) => tinted(seatUvs(part), CARRIAGE.seatBack)),
  ]);
}

/** Brushed stainless: grab poles, the luggage rack, the strap rail, the kick plate. Tinted. */
function stainlessGeometry(): BufferGeometry {
  const b = BENCH;
  const r = RACK;
  const parts: BufferGeometry[] = [];
  for (const x of POLES.x) {
    const pole = new CylinderGeometry(POLES.radius, POLES.radius, POLES.height, 20, 1);
    pole.translate(x, POLES.height / 2, WALL_Z + POLES.out);
    parts.push(pole);
  }
  for (const out of r.rods) parts.push(rod(r.rodRadius, WALL_HALF_LENGTH, r.height, WALL_Z + out, 8));
  parts.push(rod(r.frontRadius, WALL_HALF_LENGTH, r.height + 0.005, WALL_Z + r.front));
  for (const x of r.brackets) parts.push(box([x - 0.006, x + 0.006], [r.height - 0.05, r.height + 0.01], [WALL_Z, WALL_Z + r.front]));
  parts.push(rod(STRAPS.railRadius, WALL_HALF_LENGTH, STRAPS.railHeight, WALL_Z + STRAPS.railOut));
  // The kick plate: from the floor up under the cushion, a little behind its front.
  const kick = box(
    [-b.halfLength, b.halfLength],
    [0.02, b.cushionTop - b.cushionThickness],
    [WALL_Z + b.cushionBack, WALL_Z + b.cushionFront - b.kickInset],
  );
  return merged([...parts.map((part) => tinted(part, CARRIAGE.stainless)), tinted(kick, CARRIAGE.kickPlate)]);
}

/** One strap, hanging from its pivot at the origin: a band and a triangular handle, point up. */
function strapGeometry(): BufferGeometry {
  const s = STRAPS;
  const band = box([-s.width / 2, s.width / 2], [-s.length, 0], [-s.thickness / 2, s.thickness / 2]);
  // Three tubular segments make the ring a triangle; turned so a corner points up to the band.
  const handle = new TorusGeometry(s.handleRadius, s.handleTube, 8, 3);
  handle.rotateZ(Math.PI / 2);
  handle.translate(0, -s.length - s.handleRadius + s.handleTube, 0);
  return merged([band, handle]);
}

/** A turn about the lateral axis, signed towards the direction of travel (TRAVEL_SCREEN_X); at rest exactly 0, never −0. */
function alongTravel(angle: number): number {
  return TRAVEL_SCREEN_X * angle || 0;
}

/** The shadow-only train body (#55): its length (m), and its windows' spacing along the line. */
const TRAIN_BODY = { length: 120, windowPitch: 5.2 } as const;

/**
 * The train as the sun's shadow maps see it (#55): both side walls with a row of window openings,
 * the roof and the underframe, a train's length, as one mesh on SHADOW_ONLY_LAYER. The eye never
 * draws it (the camera sees layer 0 only), and nothing but the shadow cameras sees that layer, so
 * no later pass (GTAO, normals) does either. Placed in the scene at the carriage rig's rest pose
 * (rig-local metres from the floor on the track centreline): give it to the Sun, which puts it in
 * the scene only when its shadow can fall in view (Sun.addTrainBody).
 */
export function createTrainShadowBody(): Mesh {
  const half = TRAIN_BODY.length / 2;
  const wall = CARRIAGE_WALL_LATERAL + 0.1;
  const roof = GAUGE_BODY_TOP - CARRIAGE_FLOOR_ABOVE_RAIL;
  const parts: BufferGeometry[] = [
    box([-half, half], [roof - 0.1, roof], [-wall, wall]),
    box([-half, half], [-CARRIAGE_FLOOR_ABOVE_RAIL + 0.3, 0], [-wall + 0.2, wall - 0.2]),
  ];
  for (const z of [-wall, wall]) {
    const side: readonly [number, number] = [z - 0.05, z + 0.05];
    parts.push(box([-half, half], [0, WINDOW.bottom], side), box([-half, half], [WINDOW.top, roof - 0.1], side));
    // Piers between the window openings.
    for (let x = -half; x < half; x += TRAIN_BODY.windowPitch) {
      const pier = TRAIN_BODY.windowPitch - 2 * WINDOW_HALF_WIDTH_M;
      parts.push(box([x, x + pier], [WINDOW.bottom, WINDOW.top], side));
    }
  }
  const material = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  material.name = 'train-shadow-body';
  const mesh = new Mesh(merged(parts), material);
  mesh.name = 'train-shadow-body';
  mesh.layers.set(SHADOW_ONLY_LAYER);
  mesh.castShadow = true;
  mesh.position.set(0, -CAMERA_EYE_ABOVE_FLOOR, -CAMERA_ACROSS_AISLE);
  return mesh;
}

/**
 * Turn the carriage's camera to the interior close-up reference view (INTERIOR_VIEW): from the
 * same eye, pitched down and zoomed onto the bench, a grab pole and the kick plate. Call once,
 * after the {@link Carriage} has placed its camera; the lens shift stays.
 */
export function lookAtInterior(camera: PerspectiveCamera): void {
  camera.rotation.set(INTERIOR_VIEW.pitchDeg * DEG, INTERIOR_VIEW.yawDeg * DEG, 0, 'YXZ');
  camera.fov = INTERIOR_VIEW.fovDeg;
  camera.updateProjectionMatrix();
}

/** Where strap `i` hangs along the line. */
export function strapX(i: number): number {
  return STRAPS.offset + (i - Math.floor(STRAPS.count / 2)) * STRAPS.spacing;
}

const GLASS_VERTEX = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GLASS_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;

void main() {
  gl_FragColor = vec4(uColor, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The window glass: a faint flat tint over the view. */
function glassMesh(): Mesh {
  const shape = new Shape();
  windowOutline(shape, 0);
  const geometry = new ShapeGeometry(shape, CURVE_SEGMENTS);
  geometry.translate(0, 0, WALL_Z - WINDOW.wallThickness + 0.004);
  const material = new ShaderMaterial({
    name: 'carriage-glass',
    uniforms: { uColor: { value: new Color(CARRIAGE.glass) }, uOpacity: { value: GLASS_TINT_OPACITY } },
    vertexShader: GLASS_VERTEX,
    fragmentShader: GLASS_FRAGMENT,
    transparent: true,
    ...GLASS_BLENDING,
    depthWrite: false,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'carriage-glass';
  return mesh;
}

/**
 * The carriage: the interior foreground and the camera, swaying together with the ride.
 * Add {@link Carriage.object} to the scene; it holds the camera.
 */
export class Carriage {
  /** The rig: moves with the carriage body's sway. */
  readonly object = new Group();
  /** The opaque interior meshes (everything but the glass). */
  readonly interior = new Group();
  /** The wall and its trim (window frame, mullion, seams, poster frames), vertex-coloured. */
  readonly panels: Mesh;
  readonly seat: Mesh;
  readonly stainless: Mesh;
  readonly posters: Mesh;
  readonly straps: InstancedMesh;
  readonly glass: Mesh;
  /** The current sway pose (read-only outside). */
  readonly pose: SwayPose = createSwayPose();
  /** Each strap's current swing (read-only outside). */
  readonly swings: readonly StrapSwing[];
  /** World-space direction towards the interior's light, shared by its materials. */
  readonly light = new Vector3(...INTERIOR_LIGHT_DIRECTION).normalize();
  /** The interior light's colours, shared by its materials. */
  readonly lightColors: LightColorUniforms = createLightColors(
    INTERIOR_LIGHT.lit,
    INTERIOR_LIGHT.shadowTint,
    INTERIOR_LIGHT.ambient,
  );

  // Scratch objects for the strap matrices, so update allocates nothing.
  private readonly strapPivots: readonly Vector3[];
  private readonly euler = new Euler();
  private readonly quaternion = new Quaternion();
  private readonly unit = new Vector3(1, 1, 1);
  private readonly matrix = new Matrix4();

  constructor(look: Look, textures: BakedTextures, camera: PerspectiveCamera) {
    this.object.name = 'carriage';
    this.interior.name = 'carriage-interior';

    // Lit by the interior's own light, shaded through the shared ramp.
    const lit = { light: this.light, lightColors: this.lightColors };
    const outline = createOutlineMaterial(look, CARRIAGE.stainless, {
      width: CARRIAGE_OUTLINE_WIDTH_PX,
      lightColors: this.lightColors,
    });
    const strapOutline = createOutlineMaterial(look, CARRIAGE.strap, {
      width: CARRIAGE_OUTLINE_WIDTH_PX,
      lightColors: this.lightColors,
    });

    const tints = { color: NEUTRAL_ALBEDO, vertexColors: true, ...lit };
    this.panels = new Mesh(panelGeometry(), createSurfaceMaterial(look, 'carriagePanel', tints));
    this.panels.name = 'carriage-panels';
    this.seat = new Mesh(seatGeometry(), createSurfaceMaterial(look, 'moquette', { ...tints, map: textures.moquette }));
    this.seat.name = 'carriage-seat';
    this.stainless = new Mesh(stainlessGeometry(), createSurfaceMaterial(look, 'stainless', tints));
    this.stainless.name = 'carriage-stainless';
    this.posters = new Mesh(
      posterGeometry(),
      createSurfaceMaterial(look, 'paper', { color: CARRIAGE.poster, map: textures.posters, ...lit }),
    );
    this.posters.name = 'carriage-posters';
    this.straps = new InstancedMesh(
      strapGeometry(),
      createSurfaceMaterial(look, 'plastic', { color: CARRIAGE.strap, ...lit }),
      STRAPS.count,
    );
    this.straps.name = 'carriage-straps';
    // They swing a little about their pivots; never cull them by the rest pose's bounds.
    this.straps.frustumCulled = false;
    const stainlessOutline = createOutline(this.stainless, outline);
    stainlessOutline.name = 'carriage-stainless-outline';
    const strapsOutline = createOutline(this.straps, strapOutline);
    strapsOutline.name = 'carriage-straps-outline';
    strapsOutline.frustumCulled = false;
    this.interior.add(this.panels, this.seat, this.stainless, this.posters, this.straps);
    this.interior.add(stainlessOutline, strapsOutline);
    this.glass = glassMesh();

    this.strapPivots = Array.from(
      { length: STRAPS.count },
      (_, i) => new Vector3(strapX(i), STRAPS.railHeight - STRAPS.railRadius, WALL_Z + STRAPS.railOut),
    );
    this.swings = Array.from({ length: STRAPS.count }, createStrapSwing);

    // Level, looking out of the window (-z) from across the aisle; the lens shift frames the
    // bench below and the rack and posters above.
    camera.position.set(0, CAMERA_EYE_ABOVE_FLOOR, CAMERA_ACROSS_AISLE);
    camera.rotation.set(0, 0, 0);
    // Offsets are fractions of a 1 × 1 full view, so the shift holds at any aspect ratio.
    // (setViewOffset also sets the aspect to the full view's, so put the real one back.)
    const aspect = camera.aspect;
    camera.setViewOffset(1, 1, 0, CAMERA_VIEW_SHIFT, 1, 1);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    this.object.add(this.interior, this.glass, camera);
    this.apply(0, 0, 0);
  }

  /**
   * Sway with the ride: `distance` (m) and `speed` (m/s) from the ride, `amount` 1 for the full
   * motion and 0 for none (reduced motion). Allocates nothing.
   */
  update(distance: number, speed: number, amount: number): void {
    swayPose(distance, speed, amount, this.pose);
    this.apply(distance, speed, amount);
  }

  private apply(distance: number, speed: number, amount: number): void {
    // Roll and the knock's nod about the line's axis (x), pitch about the lateral axis (z); the
    // pivot is the floor on the track centreline. At rest the camera is at the origin. The pitch
    // (nose up positive) and the straps' swing along the line follow the direction of travel,
    // which runs towards frame left (TRAVEL_SCREEN_X).
    this.object.position.set(0, -CAMERA_EYE_ABOVE_FLOOR + this.pose.heave, -CAMERA_ACROSS_AISLE);
    this.object.rotation.set(this.pose.roll + this.pose.nod, 0, alongTravel(this.pose.pitch));
    for (let i = 0; i < STRAPS.count; i++) {
      const swing = this.swings[i] as StrapSwing;
      strapSwing(distance, speed, amount, i, swing);
      this.euler.set(swing.across, 0, alongTravel(swing.along));
      this.quaternion.setFromEuler(this.euler);
      this.matrix.compose(this.strapPivots[i] as Vector3, this.quaternion, this.unit);
      this.straps.setMatrixAt(i, this.matrix);
    }
    this.straps.instanceMatrix.needsUpdate = true;
  }
}
