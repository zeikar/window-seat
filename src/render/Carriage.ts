import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CylinderGeometry,
  Euler,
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
  Float32BufferAttribute,
  type Material,
  type PerspectiveCamera,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BENCH_SEAT_WIDTH_M,
  CAMERA_ACROSS_AISLE,
  CAMERA_EYE_ABOVE_FLOOR,
  CAMERA_VIEW_SHIFT,
  CARRIAGE_FLOOR_ABOVE_RAIL,
  CARRIAGE_OUTLINE_WIDTH_PX,
  CARRIAGE_WALL_LATERAL,
  INTERIOR_LIGHT_DIRECTION,
  GAUGE_BODY_TOP,
  INTERIOR_VIEW,
  TRAIN_WINDOW_PITCH_M,
  TRAVEL_SCREEN_X,
  WINDOW_HALF_WIDTH_M,
} from '../config';
import { CARRIAGE, GLASS_TINT_OPACITY, NEUTRAL_ALBEDO } from '../palette';
import { createStrapSwing, createSwayPose, strapSwing, swayPose, type StrapSwing, type SwayPose } from '../sim/sway';
import type { Strike } from '../world/loop';
import { CABIN_OPEN, CabinLight, shadeContacts, type CabinOpening, type CabinWall } from './light/cabin';
import { SHADOW_ONLY_LAYER } from './light/Sun';
import { MOQUETTE_TILES_PER_SEAT, type BakedTextures } from './bake';
import { posterUv } from './posters/atlas';
import { ROW_PLACES } from './posters/hang';
import { GLASS_BLENDING } from './post/edges';
import type { PaneTint } from './post/grade';
import {
  createOutline,
  createOutlineMaterial,
  createSingle,
  createSurfaceMaterial,
  type LightColorUniforms,
  type Look,
} from './surface';

// The carriage interior and the camera inside it.
//
// A commuter car with longitudinal benches, seen across the aisle: the opposite wall with a
// big round-cornered window (a wide pane and a narrow one), the blue bench below it, grab
// poles in front, and above, the luggage rack, a rail of hanging straps and a row of
// advertisements (posters/) cut off by the top of the view.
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
  /**
   * The narrow pane opens: the bar where its upper sash ends, at `y`, `height` thick and `proud` of the
   * glass, with two catches of `size` (along, up, out) `inset` from its ends. The wide pane is one sheet, so
   * nothing crosses the view's middle: the clouds' tower and the station's name board stand there.
   */
  sash: { y: 1.822, height: 0.029, proud: 0.03, catchSize: [0.056, 0.042, 0.014], catchInset: 0.38 },
} as const;

/** The bench below the window, in rig-local metres (z measured out from the wall). */
export const BENCH = {
  halfLength: 4.5,
  /** One seat's width along the line: the seams fall every this many metres. */
  seatWidth: BENCH_SEAT_WIDTH_M,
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
  kickInset: 0.14,
} as const;

/** The luggage rack above the window: seen from the eye it clears the window's frame, and the posters clear it. */
const RACK = {
  height: 2.08,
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
  /** The rail they hang from: height, out from the wall, radius. Seen from the eye it lies along the rack's front, so that it crosses neither the posters nor the window. */
  railHeight: 2.052,
  railOut: 0.42,
  railRadius: 0.012,
  /**
   * Where they hang along the line: evenly, but with the low golden-hour sun's line of sight
   * falling between two of them.
   */
  spacing: 0.55,
  offset: 0.55,
  count: 15,
  /** One more hangs on the left in a wide window ({@link WIDE_HALF_LENGTH}). */
  wideCount: 16,
  /** The strap band: length, width, thickness. */
  length: 0.122,
  width: 0.024,
  thickness: 0.004,
  /** The triangular handle: circumradius and tube radius. */
  handleRadius: 0.075,
  handleTube: 0.011,
  /** The sleeve it hangs from on the rail (length along it, wall), and the handle's socket (width, height, depth). */
  sleeve: [0.036, 0.005],
  socket: [0.03, 0.026, 0.014],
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
  width: 0.4875,
  height: 0.325,
  /** The top row: bottom edge above the floor, just over the rack's front as the eye sees it, and the spacing of their centres. */
  rowBottom: 2.21,
  rowPitch: 0.585,
  /** An even number: the row has a gap in its middle, and with that pitch one behind either grab pole as the eye sees it ({@link POLES}). */
  rowCount: 14,
  /** As many more at each end in a wide window ({@link WIDE_HALF_LENGTH}). */
  wideMore: 2,
  /** The two beside the window: centre x either side, and bottom edge. */
  sideX: 2.48,
  sideBottom: 1.22,
  /** Width of their thin metal frames. */
  frame: 0.012,
} as const;

/** Wall extent: along the line each way, and up to the ceiling. */
const WALL_HALF_LENGTH = 4.5;
const WALL_HEIGHT = 2.55;
/**
 * In a wide window everything along the wall goes on to here, past the edge of the widest view
 * (config.ts, VIEW_WIDEST). These ends are the last of each geometry and drawn only there, so an
 * ordinary window's frame is without them.
 */
export const WIDE_HALF_LENGTH = 5.2;
/** How far to the side (a tangent) the view sees nothing of the ends: to where the row's next poster would be. */
export const ORDINARY_VIEW_TAN =
  (((POSTERS.rowCount + 1) / 2) * POSTERS.rowPitch - POSTERS.width / 2 - POSTERS.frame) / (CAMERA_ACROSS_AISLE + CARRIAGE_WALL_LATERAL);
/** The two ends' stretches along the line. */
const ENDS = [
  [-WIDE_HALF_LENGTH, -WALL_HALF_LENGTH],
  [WALL_HALF_LENGTH, WIDE_HALF_LENGTH],
] as const;
/** Panel seams in the wall: vertical ones along the line, and a horizontal one under the rack. */
const SEAMS_X = [-3.6, -2.17, 2.17, 3.6] as const;
const WIDE_SEAMS_X = [-5.03, 5.03] as const;
const SEAM_Y = 2.08;
const SEAM_WIDTH = 0.006;

/** The attributes a merged part keeps. */
const KEPT_ATTRIBUTES = ['position', 'normal', 'uv', 'color', CABIN_OPEN];

/**
 * Merge parts into one geometry (non-indexed: position, normal, uv, and color and the contact
 * shading where every part has them), disposing the parts. The `ends` come last, out of the range drawn
 * until {@link Carriage} widens it.
 */
function merged(parts: BufferGeometry[], ends: BufferGeometry[] = []): BufferGeometry {
  const flat = [...parts, ...ends].map((part) => {
    const out = part.index ? part.toNonIndexed() : part;
    if (out !== part) part.dispose();
    for (const name of Object.keys(out.attributes)) {
      if (!KEPT_ATTRIBUTES.includes(name)) out.deleteAttribute(name);
    }
    return out;
  });
  const drawn = flat.slice(0, parts.length).reduce((sum, part) => sum + part.getAttribute('position').count, 0);
  const geometry = mergeGeometries(flat, false);
  for (const part of flat) part.dispose();
  if (!geometry) throw new Error('carriage geometry failed to merge');
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  if (ends.length > 0) geometry.setDrawRange(0, drawn);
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

/** A round bar along the line (x), about `middle`, centred at (y, z), its ends open (they lie beyond the view). */
function rod(radius: number, halfLength: number, y: number, z: number, segments = 16, middle = 0): BufferGeometry {
  const geometry = new CylinderGeometry(radius, radius, halfLength * 2, segments, 1, true);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(middle, y, z);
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

/** Quads between corners given counter-clockwise as seen from the aisle, facing it (+z). */
function wallPanels(quads: readonly (readonly [number, number, number, number, number, number, number, number])[]): BufferGeometry {
  const position: number[] = [];
  for (const [ax, ay, bx, by, cx, cy, dx, dy] of quads) {
    position.push(ax, ay, WALL_Z, bx, by, WALL_Z, cx, cy, WALL_Z, ax, ay, WALL_Z, cx, cy, WALL_Z, dx, dy, WALL_Z);
  }
  const count = position.length / 3;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(Array.from({ length: count }, () => [0, 0, 1]).flat(), 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(count * 2), 2));
  return geometry;
}

/** Heights at which the wall is cut into strips, so its contact shading has vertices to fade over. */
const WALL_ROWS = [0.86, 1.05, 1.3, 1.55, 1.8, 1.95] as const;
const WALL_ROWS_ABOVE = [2.12, 2.18, 2.3, 2.42] as const;

/**
 * The wall: off-white panels around the window opening (and its frame), in strips from the bottom
 * up. A strip's ends lie on the opening's outline, and it shares every vertex with the next. Or its
 * `ends` alone, in the same strips.
 */
function wallGeometry(ends = false): BufferGeometry {
  const w = WINDOW;
  const [y0, y1] = [w.bottom - w.frame, w.top + w.frame];
  const radius = w.cornerRadius + w.frame;
  const half = w.halfWidth + w.frame;
  const end = WALL_HALF_LENGTH;
  /** Half the opening's width at a height. */
  const at = (y: number): number => {
    const into = Math.max(y0 + radius - y, y - (y1 - radius), 0);
    return half - radius + Math.sqrt(Math.max(radius * radius - into * into, 0));
  };
  const arc = Array.from({ length: CURVE_SEGMENTS + 1 }, (_, i) => radius * (1 - Math.cos((i / CURVE_SEGMENTS) * (Math.PI / 2))));
  const heights = [...arc.map((h) => y0 + h), ...WALL_ROWS.filter((y) => y > y0 + radius && y < y1 - radius), ...arc.map((h) => y1 - h).reverse()];
  const flat = half - radius;
  const quads: [number, number, number, number, number, number, number, number][] = [];
  const across = (y: number, top: number, cuts: readonly number[]): void => {
    for (let i = 1; i < cuts.length; i++) quads.push([cuts[i - 1]!, y, cuts[i]!, y, cuts[i]!, top, cuts[i - 1]!, top]);
  };
  across(0, y0, [-end, -flat, flat, end]);
  for (let i = 1; i < heights.length; i++) {
    const [a, b] = [heights[i - 1]!, heights[i]!];
    quads.push([-end, a, -at(a), a, -at(b), b, -end, b], [at(a), a, end, a, end, b, at(b), b]);
  }
  const above = [y1, ...WALL_ROWS_ABOVE, WALL_HEIGHT];
  if (ends) {
    const rows = [0, ...heights, ...above.slice(1)];
    return wallPanels(ENDS.flatMap(([x0, x1]) => rows.slice(1).map((top, i) => [x0, rows[i]!, x1, rows[i]!, x1, top, x0, top] as const)));
  }
  for (let i = 1; i < above.length; i++) across(above[i - 1]!, above[i]!, [-end, -flat, flat, end]);
  return wallPanels(quads);
}

/** The painted panels: the off-white wall, and its light grey metal trim. One mesh. */
function panelGeometry(): BufferGeometry {
  // The window's parts have few vertices, over which a contact would smear.
  const bare = [...frameParts(), ...sashParts()].map((part) => shadeContacts(part, []));
  const parts = [tinted(wallGeometry(), CARRIAGE.wall), ...trimParts().map((part) => tinted(part, CARRIAGE.trim))];
  const ends = [tinted(wallGeometry(true), CARRIAGE.wall), ...trimParts(true).map((part) => tinted(part, CARRIAGE.trim))];
  return merged([...bare, ...parts.map((part) => shadeContacts(part, CONTACT_WALLS))], ends.map((part) => shadeContacts(part, CONTACT_WALLS)));
}

/** The reveal's paint by its depth: a share of the way from the glass to the room, and its colour there. */
const REVEAL_ROWS = [
  [0, CARRIAGE.reveal],
  [0.68, CARRIAGE.revealDeep],
  [1, CARRIAGE.revealLip],
] as const;
/** How much of its paint's lightness the reveal keeps at the window's foot. */
const REVEAL_FOOT = 0.84;
/** Segments of the frame's rounded corners, half as many as `Path.getPoints` gives an arc. */
const FRAME_SEGMENTS = CURVE_SEGMENTS / 2;

/** A strip round the window's outline grown by `grow`, from one z to another, facing the opening's middle or away from it. */
function outlineStrip(grow: number, z0: number, z1: number, inwards: boolean): BufferGeometry {
  const points = windowOutline(new Path(), grow).getPoints(FRAME_SEGMENTS);
  const position: number[] = [];
  const normal: number[] = [];
  const turn = inwards ? 1 : -1;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const length = a.distanceTo(b);
    if (length < 1e-6) return;
    const [p, q] = inwards ? [a, b] : [b, a];
    position.push(p.x, p.y, z0, p.x, p.y, z1, q.x, q.y, z1, p.x, p.y, z0, q.x, q.y, z1, q.x, q.y, z0);
    // The outline runs counter-clockwise, so the opening is to its left.
    for (let k = 0; k < 6; k++) normal.push((turn * (a.y - b.y)) / length, (turn * (b.x - a.x)) / length, 0);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
  return geometry;
}

/**
 * The window's frame: a rounded ring standing proud of the wall, its outer edge, and the reveal lining
 * the opening back to the glass. The sun lights the reveal's planes evenly, so its falling off is painted.
 */
function frameParts(): BufferGeometry[] {
  const w = WINDOW;
  const glass = WALL_Z - w.wallThickness;
  const room = WALL_Z + w.frameProud;
  const ring = new Shape();
  windowOutline(ring, w.frame);
  ring.holes.push(windowOutline(new Path(), 0));
  const face = new ShapeGeometry(ring, FRAME_SEGMENTS);
  face.translate(0, 0, room);
  const parts = [tinted(face, CARRIAGE.trim), tinted(outlineStrip(w.frame, WALL_Z, room, false), CARRIAGE.trim)];
  for (let i = 1; i < REVEAL_ROWS.length; i++) {
    const [[from, near], [to, far]] = [REVEAL_ROWS[i - 1]!, REVEAL_ROWS[i]!];
    const z = glass + (room - glass) * from;
    const strip = tinted(outlineStrip(0, z, glass + (room - glass) * to, true), near);
    const [position, color] = [strip.getAttribute('position'), strip.getAttribute('color')];
    const [a, b] = [new Color(near), new Color(far)];
    for (let k = 0; k < position.count; k++) {
      const c = Math.abs(position.getZ(k) - z) < 1e-6 ? a : b;
      const lit = REVEAL_FOOT + ((1 - REVEAL_FOOT) * (position.getY(k) - w.bottom)) / (w.top - w.bottom);
      color.setXYZ(k, c.r * lit, c.g * lit, c.b * lit);
    }
    parts.push(strip);
  }
  return parts;
}

/** The sash bar's paint from its top to its underside: a share of its height, and its colour there. */
const SASH_ROWS = [
  [0, CARRIAGE.sashLit],
  [0.3, CARRIAGE.sash],
  [0.62, CARRIAGE.sash],
  [1, CARRIAGE.sashUnder],
] as const;

/** The mullion, and the narrow pane's sash bar with its catches. */
function sashParts(): BufferGeometry[] {
  const w = WINDOW;
  const s = w.sash;
  const glass = WALL_Z - w.wallThickness;
  const x0 = w.mullionX + w.mullionHalfWidth;
  const front = glass + s.proud;
  const [along, up, out] = s.catchSize;
  const mullion = box(
    [w.mullionX - w.mullionHalfWidth, w.mullionX + w.mullionHalfWidth],
    [w.bottom - 0.01, w.top + 0.01],
    [glass, WALL_Z + w.frameProud * 0.5],
  );
  const catches = [x0 + s.catchInset, w.halfWidth - s.catchInset].map((x) =>
    tinted(box([x - along / 2, x + along / 2], [s.y - up / 2, s.y + up / 2], [front, front + out]), CARRIAGE.sashCatch),
  );
  // The bar's rounded edges are painted, from the lit one on top to the shaded underside, for its face is flat.
  const bar = tinted(new BoxGeometry(w.halfWidth - x0, s.height, s.proud, 1, SASH_ROWS.length - 1, 1), CARRIAGE.sash);
  const [position, color] = [bar.getAttribute('position'), bar.getAttribute('color')];
  for (let i = 0; i < position.count; i++) {
    const row = SASH_ROWS[Math.round((0.5 - position.getY(i) / s.height) * (SASH_ROWS.length - 1))]!;
    const c = new Color(row[1]);
    position.setY(i, (0.5 - row[0]) * s.height);
    color.setXYZ(i, c.r, c.g, c.b);
  }
  bar.translate((x0 + w.halfWidth) / 2, s.y, (glass + front) / 2);
  return [tinted(mullion, CARRIAGE.trim), bar, ...catches];
}

/** Light grey metal: the wall's seams and the poster frames, of the ordinary wall or of its `ends`. */
function trimParts(ends = false): BufferGeometry[] {
  const parts: BufferGeometry[] = [];
  // Panel seams: thin strips just proud of the wall.
  const seam = [WALL_Z, WALL_Z + 0.002] as const;
  for (const x of ends ? WIDE_SEAMS_X : SEAMS_X) parts.push(box([x - SEAM_WIDTH / 2, x + SEAM_WIDTH / 2], [0, WALL_HEIGHT], seam));
  for (const along of ends ? ENDS : [[-WALL_HALF_LENGTH, WALL_HALF_LENGTH] as const]) parts.push(box(along, [SEAM_Y - SEAM_WIDTH / 2, SEAM_Y + SEAM_WIDTH / 2], seam));
  // Poster frames.
  const p = POSTERS;
  const z = [WALL_Z, WALL_Z + 0.01] as const;
  for (const [cx, bottom] of posterPlaces(ends)) {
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

/**
 * Centre x and bottom edge of every poster, and its place (posters/hang.ts): those of the row an ordinary window has, then the two
 * beside the window. Or those of the `ends`.
 */
function posterPlaces(ends = false): [x: number, bottom: number, place: number][] {
  const p = POSTERS;
  const inRow = (place: number): [number, number, number] => [(place - (ROW_PLACES - 1) / 2) * p.rowPitch, p.rowBottom, place];
  if (ends) return Array.from({ length: p.wideMore }, (_, i) => [inRow(i), inRow(ROW_PLACES - 1 - i)]).flat();
  const places = Array.from({ length: p.rowCount }, (_, i) => inRow(i + p.wideMore));
  places.push([-p.sideX, p.sideBottom, ROW_PLACES], [p.sideX, p.sideBottom, ROW_PLACES + 1]);
  return places;
}

/** The posters: one quad each, mapped to its place's cell of their texture. */
function posterGeometry(): BufferGeometry {
  const p = POSTERS;
  const sheet = ([cx, bottom, place]: readonly [number, number, number]): BufferGeometry => {
    const quad = new PlaneGeometry(p.width, p.height);
    const [u0, v0, u1, v1] = posterUv(place);
    const uv = quad.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) {
      uv.setXY(k, uv.getX(k) > 0.5 ? u1 : u0, uv.getY(k) > 0.5 ? v1 : v0);
    }
    quad.translate(cx, bottom + p.height / 2, WALL_Z + 0.006);
    // Untinted, so that the posters draw with the seats' program on Low.
    return shadeContacts(tinted(quad, NEUTRAL_ALBEDO), CONTACT_WALLS);
  };
  return merged(posterPlaces().map(sheet), posterPlaces(true).map(sheet));
}

/** A point of the bench's cross-section: height, z, and its normal's. */
type ProfilePoint = readonly [y: number, z: number, ny: number, nz: number];

/** Points on an arc of the cross-section about (y, z), its angles from the aisle (+z) up (+y), in degrees. */
function arcPoints(y: number, z: number, radius: number, from: number, to: number, segments: number): ProfilePoint[] {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const a = (from + ((to - from) * i) / segments) * DEG;
    return [y + Math.sin(a) * radius, z + Math.cos(a) * radius, Math.sin(a), Math.cos(a)] as const;
  });
}

/** Points on a line of the cross-section, all but its last, bowed out by `bow` metres at its middle. */
function linePoints(from: readonly [number, number], to: readonly [number, number], segments: number, bow: number): ProfilePoint[] {
  const [dy, dz] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(dy, dz);
  // The aisle's side of the line, going up the back or down the seat to its front.
  const [ny, nz] = from[0] < to[0] ? [-dz / length, dy / length] : [dz / length, -dy / length];
  return Array.from({ length: segments }, (_, i) => {
    const t = i / segments;
    const out = 4 * bow * t * (1 - t);
    const slope = (4 * bow * (1 - 2 * t)) / length;
    const n = Math.hypot(1, slope);
    return [from[0] + dy * t + ny * out, from[1] + dz * t + nz * out, (ny - (slope * dy) / length) / n, (nz - (slope * dz) / length) / n] as const;
  });
}

/** The bench's back: from the crease up its leaning face and over its rolled top to the wall. */
const BACK_PROFILE: readonly ProfilePoint[] = (() => {
  const b = BENCH;
  const tilt = b.backTiltDeg * DEG;
  const r = b.backTopRadius;
  const [y, z] = [b.backTop, WALL_Z + r * 0.9];
  // Where the face meets the roll, and down it to the seat.
  const [topY, topZ] = [y + Math.sin(tilt) * r, z + Math.cos(tilt) * r];
  const foot = topZ + (topY - b.cushionTop) * Math.tan(tilt);
  return [...linePoints([b.cushionTop, foot], [topY, topZ], 8, 0.012), ...arcPoints(y, z, r, b.backTiltDeg, 130, 8)];
})();

/** Its seat: from the crease forward, over the rolled front edge and under it to the kick plate. */
const SEAT_PROFILE: readonly ProfilePoint[] = (() => {
  const b = BENCH;
  const r = b.frontRadius;
  const front = WALL_Z + b.cushionFront - r;
  const y = b.cushionTop - r;
  return [
    ...linePoints([b.cushionTop, BACK_PROFILE[0]![1] - 0.01], [b.cushionTop, front], 6, 0.006),
    ...arcPoints(y, front, r, 90, -90, 12),
    [y - r, WALL_Z + b.cushionFront - b.kickInset - 0.01, -1, 0],
  ];
})();

/** A part of the bench: its cross-section swept along a stretch of the line, the moquette's pattern square on it. */
function sweptBench(profile: readonly ProfilePoint[], stretch: readonly [number, number]): BufferGeometry {
  const tile = BENCH.seatWidth / MOQUETTE_TILES_PER_SEAT;
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let along = 0;
  profile.forEach(([y, z, ny, nz], i) => {
    const before = profile[i - 1];
    if (before) along += Math.hypot(y - before[0], z - before[1]);
    for (const x of stretch) {
      position.push(x, y, z);
      normal.push(0, ny, nz);
      uv.push(x / tile, along / tile);
    }
    if (i > 0) index.push(2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  // The back runs up, its aisle side on the left of the way along x; the seat runs down.
  geometry.setIndex(profile === BACK_PROFILE ? index : index.reverse());
  return geometry;
}

/** The bench: its leaning back with a rolled top, and its seat with a rolled front edge. */
function seatGeometry(): BufferGeometry {
  const along = (stretch: readonly [number, number]): BufferGeometry[] =>
    [tinted(sweptBench(SEAT_PROFILE, stretch), CARRIAGE.seat), tinted(sweptBench(BACK_PROFILE, stretch), CARRIAGE.seatBack)].map((part) => shadeContacts(part, CONTACT_WALLS));
  return merged(along([-BENCH.halfLength, BENCH.halfLength]), ENDS.flatMap(along));
}

/** The window as the sun meets it, and the bench under it (render/light/cabin.ts). */
export const CABIN_OPENING: CabinOpening = {
  halfWidth: WINDOW.halfWidth,
  bottom: WINDOW.bottom,
  top: WINDOW.top,
  cornerRadius: WINDOW.cornerRadius,
  glassZ: WALL_Z - WINDOW.wallThickness,
  mullionX: WINDOW.mullionX,
  mullionHalfWidth: WINDOW.mullionHalfWidth,
  backTop: BENCH.backTop + BENCH.backTopRadius * 0.6,
  backZ: WALL_Z + BENCH.backTopRadius * 0.9,
  seatTop: BENCH.cushionTop,
  seatZ: WALL_Z + BENCH.cushionFront - 0.1,
  poles: [POLES.x[0], POLES.x[1], WALL_Z + POLES.out],
};

/**
 * What the contact shading sees of the car, end on: the wall below and above the window, the
 * luggage rack, the bench and its kick plate.
 */
const CONTACT_WALLS: readonly CabinWall[] = (() => {
  const w = WINDOW;
  const b = BENCH;
  const crease = BACK_PROFILE[0]!;
  const top = BACK_PROFILE[8]!;
  const front = WALL_Z + b.cushionFront;
  const under = b.cushionTop - b.cushionThickness;
  const kick = front - b.kickInset;
  return [
    [0, WALL_Z, w.bottom, WALL_Z],
    [w.top, WALL_Z, WALL_HEIGHT, WALL_Z],
    [RACK.height, WALL_Z, RACK.height, WALL_Z + RACK.front],
    [crease[0], crease[1], top[0], top[1]],
    [top[0], top[1], b.backTop + b.backTopRadius, WALL_Z],
    [b.cushionTop, crease[1], b.cushionTop, front - b.frontRadius],
    [b.cushionTop, front - b.frontRadius, under + b.frontRadius, front],
    [under + b.frontRadius, front, under, front - b.frontRadius],
    [under, front - b.frontRadius, under, kick],
    [0, kick, under, kick],
  ];
})();

/** Brushed stainless: grab poles, the luggage rack, the strap rail, the kick plate. Tinted. */
function stainlessGeometry(): BufferGeometry {
  const b = BENCH;
  const r = RACK;
  const parts: BufferGeometry[] = [];
  for (const x of POLES.x) {
    const pole = new CylinderGeometry(POLES.radius, POLES.radius, POLES.height, 20, 1, true);
    pole.translate(x, POLES.height / 2, WALL_Z + POLES.out);
    parts.push(pole);
  }
  const rods = (half: number, middle: number): BufferGeometry[] => [
    ...r.rods.map((out) => rod(r.rodRadius, half, r.height, WALL_Z + out, 8, middle)),
    rod(r.frontRadius, half, r.height + 0.005, WALL_Z + r.front, 16, middle),
    rod(STRAPS.railRadius, half, STRAPS.railHeight, WALL_Z + STRAPS.railOut, 16, middle),
  ];
  parts.push(...rods(WALL_HALF_LENGTH, 0));
  for (const x of r.brackets) parts.push(box([x - 0.006, x + 0.006], [r.height - 0.05, r.height + 0.01], [WALL_Z, WALL_Z + r.front]));
  const steel = (part: BufferGeometry): BufferGeometry => shadeContacts(tinted(part, CARRIAGE.stainless), []);
  // The kick plate: from the floor up under the seat, a little behind its front.
  const kick = (half: number, middle: number): BufferGeometry => {
    const plate = new PlaneGeometry(half * 2, b.cushionTop - b.cushionThickness, 1, 8);
    plate.translate(middle, (b.cushionTop - b.cushionThickness) / 2, WALL_Z + b.cushionFront - b.kickInset);
    return shadeContacts(tinted(plate, CARRIAGE.kickPlate), CONTACT_WALLS);
  };
  const ends = ENDS.flatMap(([x0, x1]) => {
    const [half, middle] = [(x1 - x0) / 2, (x0 + x1) / 2];
    return [...rods(half, middle).map(steel), kick(half, middle)];
  });
  return merged([...parts.map(steel), kick(b.halfLength, 0)], ends);
}

/** One strap, hanging from its pivot at the origin: a sleeve on the rail, a band and a worn triangular handle, point up. */
function strapGeometry(): BufferGeometry {
  const s = STRAPS;
  const band = box([-s.width / 2, s.width / 2], [-s.length, 0], [-s.thickness / 2, s.thickness / 2]);
  // Its two ends, hidden in the sleeve and the socket, are left out: every strap is drawn twice.
  const faces = Array.from(band.getIndex()!.array);
  band.setIndex([...faces.slice(0, 12), ...faces.slice(24)]);
  // Three tubular segments make the ring a triangle; turned so a corner points up to the band.
  const handle = new TorusGeometry(s.handleRadius, s.handleTube, 8, 3);
  handle.rotateZ(Math.PI / 2);
  handle.translate(0, -s.length - s.handleRadius + s.handleTube, 0);
  tinted(handle, NEUTRAL_ALBEDO);
  // Hands hold the bar along its foot: worn there, and new at the point.
  const [fresh, worn] = [new Color(NEUTRAL_ALBEDO), new Color(CARRIAGE.strapWorn)];
  const [position, color] = [handle.getAttribute('position'), handle.getAttribute('color')];
  const point = -s.length + s.handleTube;
  for (let i = 0; i < position.count; i++) {
    const c = fresh.clone().lerp(worn, Math.min(Math.max((point - position.getY(i)) / (s.handleRadius * 1.5), 0), 1));
    color.setXYZ(i, c.r, c.g, c.b);
  }
  const [along, wall] = s.sleeve;
  const sleeve = rod(s.railRadius + wall, along / 2, s.railRadius, 0, 6);
  const [w, h, d] = s.socket;
  const socket = box([-w / 2, w / 2], [-s.length - h * 0.3, -s.length + h * 0.7], [-d / 2, d / 2]);
  const parts = [tinted(band, CARRIAGE.strapBand), handle, tinted(sleeve, CARRIAGE.strapSleeve), tinted(socket, CARRIAGE.strapSleeve)];
  return merged(parts.map((part) => shadeContacts(part, [], -s.railHeight)));
}

/** A turn about the lateral axis, signed towards the direction of travel (TRAVEL_SCREEN_X); at rest exactly 0, never −0. */
function alongTravel(angle: number): number {
  return TRAVEL_SCREEN_X * angle || 0;
}

/** The shadow-only train body (#55): its length (m), and its windows' spacing along the line. */
const TRAIN_BODY = { length: 120, windowPitch: TRAIN_WINDOW_PITCH_M } as const;

/**
 * The train as the sun's shadow maps see it (#55): both side walls with a row of window openings,
 * the roof and the underframe, a train's length, as one mesh on SHADOW_ONLY_LAYER. The eye never
 * draws it (the camera sees layer 0 only), and nothing but the shadow cameras sees that layer, so
 * no later pass (GTAO, normals) does either. Placed in the scene at the carriage rig's rest pose
 * (rig-local metres from the floor on the track centreline): give it to the Sun, which puts it in
 * the scene only when its shadow can fall in view (Sun.addTrainBody). Nothing draws its `material`,
 * but the renderer compiles it with the scene: lend it one that an instanced mesh there has already.
 */
export function createTrainShadowBody(material: Material = new MeshBasicMaterial()): Mesh {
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
  // One instance, as the world's casters are instanced: it is drawn with their depth program, so a sun that
  // crosses to its side while riding compiles nothing.
  const mesh = new InstancedMesh(merged(parts), material, 1);
  mesh.setMatrixAt(0, new Matrix4());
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

/** Where strap `i` hangs along the line; those a wide window adds go on from the left end. */
export function strapX(i: number): number {
  const place = i < STRAPS.count ? i : STRAPS.count - 1 - i;
  return STRAPS.offset + (place - Math.floor(STRAPS.count / 2)) * STRAPS.spacing;
}

/** The carriage before all the world, whose own nearest layers have orders between this and 0. */
const NEAREST_FIRST = 1;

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

/** A flat tint on glass, all in one program. */
export function createGlassMaterial(color: number, opacity: number): ShaderMaterial {
  return new ShaderMaterial({
    name: 'carriage-glass',
    uniforms: { uColor: { value: new Color(color) }, uOpacity: { value: opacity } },
    vertexShader: GLASS_VERTEX,
    fragmentShader: GLASS_FRAGMENT,
    transparent: true,
    ...GLASS_BLENDING,
    depthWrite: false,
  });
}

/** The window glass's tint as the canvas shows it, for the view that is drawn straight to it (Engine.setWindow). */
export const GLASS_TINT: PaneTint = { color: new Color(CARRIAGE.glass).convertLinearToSRGB(), opacity: GLASS_TINT_OPACITY };

/** The window glass: a faint flat tint over the view. Not drawn straight to the canvas ({@link GLASS_TINT}). */
function glassMesh(): Mesh {
  const shape = new Shape();
  windowOutline(shape, 0);
  const geometry = new ShapeGeometry(shape, CURVE_SEGMENTS);
  geometry.translate(0, 0, WALL_Z - WINDOW.wallThickness + 0.004);
  const mesh = new Mesh(geometry, createGlassMaterial(CARRIAGE.glass, GLASS_TINT_OPACITY));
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
  readonly posters: Mesh<BufferGeometry, ShaderMaterial>;
  readonly straps: InstancedMesh<BufferGeometry, ShaderMaterial>;
  readonly glass: Mesh;
  /** The current sway pose (read-only outside). */
  readonly pose: SwayPose = createSwayPose();
  /** Each strap's current swing (read-only outside). */
  readonly swings: readonly StrapSwing[];
  /** World-space direction towards the interior's light, shared by its materials. */
  readonly light = new Vector3(...INTERIOR_LIGHT_DIRECTION).normalize();
  /** The interior light's colours, shared by its materials. */
  readonly lightColors: LightColorUniforms;

  /** The room's light: the sun through the window and what stainless reflects (light/cabin.ts). */
  readonly cabin: CabinLight;

  private readonly frontToBack: readonly Mesh[];
  /** The ride at the last update. */
  private readonly ridden = { distance: 0, speed: 0, amount: 0 };

  // Scratch objects for the strap matrices, so update allocates nothing.
  private readonly strapPivots: readonly Vector3[];
  private readonly euler = new Euler();
  private readonly quaternion = new Quaternion();
  private readonly unit = new Vector3(1, 1, 1);
  private readonly matrix = new Matrix4();

  private readonly camera: PerspectiveCamera;
  /** The geometries with ends for a wide window, and how much of each an ordinary one draws. */
  private readonly ended: readonly { readonly geometry: BufferGeometry; readonly ordinary: number }[];
  private wide = false;

  /** `strikes`: what the wheels strike in the turnouts about a distance along the line (world/loop.ts); nothing unless given. */
  constructor(look: Look, textures: BakedTextures, camera: PerspectiveCamera, private readonly strikes: (distance: number) => readonly Strike[] | undefined = () => undefined) {
    this.object.name = 'carriage';
    this.interior.name = 'carriage-interior';

    // Lit by the interior's own light, shaded through the shared ramp, and by the sun through the
    // window: lifted for the bench, its own for all else.
    this.cabin = new CabinLight(look, CABIN_OPENING);
    this.lightColors = this.cabin.lamps;
    const cabin = { uniforms: this.cabin.uniforms, sun: this.cabin.sun };
    const lit = { light: this.light, lightColors: this.lightColors, cabin };
    const outline = createOutlineMaterial(look, CARRIAGE.stainless, {
      width: CARRIAGE_OUTLINE_WIDTH_PX,
      lightColors: this.lightColors,
    });
    const strapOutline = createOutlineMaterial(look, CARRIAGE.strap, {
      width: CARRIAGE_OUTLINE_WIDTH_PX,
      lightColors: this.lightColors,
    });

    const tints = { color: NEUTRAL_ALBEDO, vertexColors: true, ...lit };
    // All of it in the straps' program, and the outlines in every outline's.
    this.panels = createSingle(panelGeometry(), createSurfaceMaterial(look, 'carriagePanel', tints));
    this.panels.name = 'carriage-panels';
    this.seat = createSingle(seatGeometry(), createSurfaceMaterial(look, 'moquette', { ...tints, map: textures.moquette, cabin: { ...cabin, sun: this.cabin.benchSun } }));
    this.seat.name = 'carriage-seat';
    this.stainless = createSingle(stainlessGeometry(), createSurfaceMaterial(look, 'stainless', tints));
    this.stainless.name = 'carriage-stainless';
    this.posters = createSingle(
      posterGeometry(),
      createSurfaceMaterial(look, 'paper', { color: CARRIAGE.poster, map: textures.posters, vertexColors: true, ...lit }),
    );
    this.posters.name = 'carriage-posters';
    this.straps = new InstancedMesh(
      strapGeometry(),
      createSurfaceMaterial(look, 'plastic', { color: CARRIAGE.strap, vertexColors: true, ...lit }),
      STRAPS.wideCount,
    );
    this.straps.count = STRAPS.count;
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
    this.frontToBack = [this.seat, this.stainless, this.posters, this.straps, this.panels, strapsOutline, stainlessOutline];
    this.glass = glassMesh();
    this.ended = [this.panels, this.seat, this.stainless, this.posters].map(({ geometry }) => ({ geometry, ordinary: geometry.drawRange.count }));

    this.strapPivots = Array.from(
      { length: STRAPS.wideCount },
      (_, i) => new Vector3(strapX(i), STRAPS.railHeight - STRAPS.railRadius, WALL_Z + STRAPS.railOut),
    );
    this.swings = Array.from({ length: STRAPS.wideCount }, createStrapSwing);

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
    this.camera = camera;
    this.object.add(this.interior, this.glass, camera);
    this.apply(0, 0, 0);
  }

  /**
   * Sway with the ride: `distance` (m) and `speed` (m/s) from the ride, `amount` 1 for the full
   * motion and 0 for none (reduced motion). Allocates nothing.
   */
  update(distance: number, speed: number, amount: number): void {
    this.ridden.distance = distance;
    this.ridden.speed = speed;
    this.ridden.amount = amount;
    // How far to the side the view sees, whatever the window's shape and zoom.
    this.widen(1 / this.camera.projectionMatrix.elements[0]! > ORDINARY_VIEW_TAN);
    swayPose(distance, speed, amount, this.pose, this.strikes(distance));
    this.apply(distance, speed, amount);
  }

  /**
   * Hold still as at the start, level, the straps hanging, and without a wide window's ends, so that the
   * glass's reflection is the same in any window: until {@link resume}. Allocates nothing.
   */
  rest(): void {
    this.widen(false);
    swayPose(0, 0, 0, this.pose);
    this.apply(0, 0, 0);
  }

  /** Sway again as the last {@link update} left it. */
  resume(): void {
    this.update(this.ridden.distance, this.ridden.speed, this.ridden.amount);
  }

  /** Hang the advertisements printed in `texture` (posters/Posters.ts). */
  hangPosters(texture: Texture): void {
    this.posters.material.uniforms.uMap!.value = texture;
  }

  /**
   * Draw what stands nearest first, or in whatever order three.js comes upon it. On Low the wall is not lit under the bench, the poles and the posters, nor the
   * outlines' hulls under what they are drawn round: a seventh of what the carriage costs a software renderer. The other presets keep their pictures to the last bit.
   */
  nearestFirst(on: boolean): void {
    this.frontToBack.forEach((mesh, i) => (mesh.renderOrder = on ? i - this.frontToBack.length - NEAREST_FIRST : 0));
  }

  /** Draw the wall, the bench and all along them out to a wide window's sides, or only as far as an ordinary one sees. */
  private widen(wide: boolean): void {
    if (wide === this.wide) return;
    this.wide = wide;
    for (const { geometry, ordinary } of this.ended) geometry.setDrawRange(0, wide ? Infinity : ordinary);
    this.straps.count = wide ? STRAPS.wideCount : STRAPS.count;
  }

  private apply(distance: number, speed: number, amount: number): void {
    // Roll and the knock's nod about the line's axis (x), pitch about the lateral axis (z); the
    // pivot is the floor on the track centreline. At rest the camera is at the origin. The pitch
    // (nose up positive) and the straps' swing along the line follow the direction of travel,
    // which runs towards frame left (TRAVEL_SCREEN_X).
    this.object.position.set(0, -CAMERA_EYE_ABOVE_FLOOR + this.pose.heave, -CAMERA_ACROSS_AISLE - this.pose.side);
    this.object.rotation.set(this.pose.roll + this.pose.nod, 0, alongTravel(this.pose.pitch));
    const strikes = this.strikes(distance);
    for (let i = 0; i < this.straps.count; i++) {
      const swing = this.swings[i] as StrapSwing;
      strapSwing(distance, speed, amount, i, swing, strikes);
      this.euler.set(swing.across, 0, alongTravel(swing.along));
      this.quaternion.setFromEuler(this.euler);
      this.matrix.compose(this.strapPivots[i] as Vector3, this.quaternion, this.unit);
      this.straps.setMatrixAt(i, this.matrix);
    }
    this.straps.instanceMatrix.needsUpdate = true;
  }
}
