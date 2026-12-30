import { Color, Float32BufferAttribute, Vector2, Vector3, Vector4, type BufferGeometry, type IUniform } from 'three';
import { BENCH_SEAT_WIDTH_M, CABIN_SUN, CARRIAGE_FLOOR_HEIGHT, CARRIAGE_WALL_LATERAL, LEAF_LIGHT, RAIN_GAP, SEA_LIGHT, TRAIN_WINDOW_PITCH_M } from '../../config';
import { CABIN, PILE, STEPPED_HIGHLIGHT } from '../../materials';
import { CARRIAGE, LAMP_LIGHTS } from '../../palette';
import { LEAF_LIGHT_GLSL } from './leafLight';
import { SEA_LIGHT_GLSL } from './seaLight';
import { createLightColors, type LightColorUniforms, type Look } from '../toon';

// The light inside the carriage (#66): what the surface family (render/surface.ts) draws the
// interior with, in place of the sun-lit world's terms (SURFACE_CABIN). Nothing is captured or
// sampled for it: the room is a few planes, so every term is worked out from where a point is.
//
// - The ceiling lights: the interior's own light (config.ts, INTERIOR_LIGHT_DIRECTION) through the
//   palette's ramp, as everywhere, times the contact shading below.
// - Contact shading: how open the room is round each vertex, worked out once as the carriage is
//   built ({@link shadeContacts}), on every preset.
// - The sun through the window, or from behind through those across the aisle: a point is lit where
//   the way to the sun leaves by the glass
//   ({@link cabinSunlight}), so the frame, the mullion and the bench's back cast their soft
//   shadows with no shadow map, on every preset. Gone in tunnels and with the sun down.
// - What stainless reflects: the room itself ({@link cabinRoom} in the GLSL), the window ahead the
//   brightest thing in it, the windows across the aisle behind the eye, the ceiling's light
//   covers and the dim floor. Not a cube map: it costs no texture, no program and no capture.
//
// Positions are the carriage rig's (metres from the floor on the track centreline). Directions
// are the world's: the rig sways by under half a degree, and a patch of sun that swims over the
// seats with every sway would draw the eye from the window.

/** The window opening, and the bench's back in front of its sill, as the sun meets them. */
export interface CabinOpening {
  /** Half the opening's width, its bottom and top, its corners' radius. */
  readonly halfWidth: number;
  readonly bottom: number;
  readonly top: number;
  readonly cornerRadius: number;
  /** The glass's z, and the mullion across it: its centre and half-width. */
  readonly glassZ: number;
  readonly mullionX: number;
  readonly mullionHalfWidth: number;
  /** The top of the bench's back: its height and its z. */
  readonly backTop: number;
  readonly backZ: number;
  /** The middle of the seat (height and z), whose sunlight glows on the back above it. */
  readonly seatTop: number;
  readonly seatZ: number;
  /** The grab poles before the seats: their two x, and their z. */
  readonly poles: readonly [number, number, number];
}

/**
 * Another train before the window (#177): where its side stands, and how much of the light asked for comes by past
 * its ends (`out`) and from where it stands (`along`). It keeps the sun out, and by night its own lamps light the
 * seats; either way its ends sweep over them as it runs.
 */
export interface CabinPassing {
  /** Its ends (the rig's x), and its side's z. */
  from: number;
  to: number;
  z: number;
  out: number;
  along: number;
}

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** What another train before the window leaves (`out` to `along`) of the light that comes in to `point` along the way `sun` out ahead. The CPU mirror of the shader's `cabinPast`. */
export function cabinPast(point: Vector3, sun: Vector3, passing: CabinPassing): number {
  const at = point.x + (sun.x * (passing.z - point.z)) / Math.min(sun.z, -0.05);
  const e = CABIN.passingEdge;
  return passing.out + (passing.along - passing.out) * smoothstep(passing.from - e, passing.from + e, at) * (1 - smoothstep(passing.to - e, passing.to + e, at));
}

/**
 * How much of the sun (0–1) reaches a point of the interior through the window, `sun` being the
 * unit direction towards it: the CPU mirror of the shader's `cabinSunlight`, for tests. A sun behind
 * comes in by the row of windows across the aisle, this one's like the other way round. `upright` is
 * a pole's or a strap's (`uGloss`), which the mullion and the window's ends never shade.
 */
export function cabinSunlight(opening: CabinOpening, point: Vector3, sun: Vector3, upright = false, passing: CabinPassing | null = null): number {
  const o = opening;
  const behind = sun.z > 0;
  const t = Math.max(((behind ? -o.glassZ : o.glassZ) - point.z) / sun.z, 0);
  const soft = CABIN.edge + CABIN.edgeSpread * t;
  let x = upright ? 0 : point.x + sun.x * t;
  if (behind) x = TRAIN_WINDOW_PITCH_M * Math.floor(x / TRAIN_WINDOW_PITCH_M + 0.5) - x;
  const y = point.y + sun.y * t;
  const r = o.cornerRadius;
  const dx = Math.abs(x) - o.halfWidth + r;
  const dy = Math.abs(y - (o.top + o.bottom) / 2) - (o.top - o.bottom) / 2 + r;
  const edge = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
  let lit = 1 - smoothstep(-soft, soft, edge);
  lit *= smoothstep(-soft, soft, Math.abs(x - o.mullionX) - o.mullionHalfWidth);
  const over = point.y + (sun.y * (o.backZ - point.z)) / sun.z - o.backTop;
  if (!behind && point.z > o.backZ) lit *= smoothstep(-soft, soft, over);
  if (!behind && passing) lit *= cabinPast(point, sun, passing);
  return lit;
}

/**
 * The direction towards the sun as the bench sees it, into `target`: the sun's own bearing, but
 * never lower than CABIN_SUN.benchElevationDeg. The golden hour's 12° sun clears the bench: its light
 * passes over the seats and lands on the floor, below the frame. A painter lifts it, so that the
 * light falls across the seats; the true sun lights everything else. A high sun behind, through the
 * windows across the aisle, would land on the floor before them, and is lowered likewise
 * (CABIN_SUN.benchAcrossDeg).
 */
export function benchSun(sun: Vector3, target: Vector3): Vector3 {
  const behind = sun.z > 0;
  const bent = ((behind ? CABIN_SUN.benchAcrossDeg : CABIN_SUN.benchElevationDeg) * Math.PI) / 180;
  const level = Math.hypot(sun.x, sun.z);
  const height = Math.atan2(sun.y, level);
  if (level < 1e-6 || (behind ? height <= bent : height >= bent)) return target.copy(sun);
  return target.set((sun.x / level) * Math.cos(bent), Math.sin(bent), (sun.z / level) * Math.cos(bent));
}

/** The direction towards a sun ahead as the panes across the aisle throw it back, into `target`: from behind, on its own bearing, and low (CABIN.thrown). */
export function thrownSun(sun: Readonly<Vector3>, target: Vector3): Vector3 {
  const up = (CABIN.thrown.deg * Math.PI) / 180;
  const level = Math.max(Math.hypot(sun.x, sun.z), 1e-6);
  return target.set((sun.x / level) * Math.cos(up), Math.sin(up), Math.max(Math.abs(sun.z) / level, 0.05) * Math.cos(up));
}

/** Where the other train's light falls in from: its ceiling, across the gap, down through both windows; and as the bench is given it, so steep that it falls across the seats as a low sun does ({@link benchSun}). */
const TRAIN_LAMPS_FROM = new Vector3(0, 0.36, -1).normalize();
const TRAIN_LAMPS_ON_BENCH = new Vector3(0, 1.3, -1).normalize();

/** Where the light of a break in the rain's cloud comes in from (#304): the gap's own place in the window, and as the bench is given it, lifted likewise. */
const GAP_FROM = new Vector3(RAIN_GAP.at[0], RAIN_GAP.at[1], -1).normalize();
const GAP_ON_BENCH = new Vector3(RAIN_GAP.at[0], CABIN.gap.lift, -1).normalize();

/** The interior's light as uniforms, shared by all its materials. */
export interface CabinUniforms {
  [name: string]: IUniform;
  /** The sun's light in the car, by the daylight outside and the sun's height: 0 for none. */
  uCabinSunColor: IUniform<Color>;
  /** What the seat's pile scatters of the sun, and what its figure's light yarn glints with. */
  uPileSunlit: IUniform<Color>;
  uPileGilt: IUniform<Color>;
  /** The light through a break in the rain's cloud (#304): how far that is open (0 while the sun's light is in force), the turn its patches lie by, and how far it gilds the pile. */
  uCabinGap: IUniform<Vector3>;
  /** The sky and the land in the windows, as stainless reflects them, by the daylight. */
  uCabinSky: IUniform<Color>;
  uCabinLand: IUniform<Color>;
  /** The room stainless reflects: the ceiling, the walls and the floor. */
  uCabinCeiling: IUniform<Color>;
  uCabinWall: IUniform<Color>;
  uCabinFloor: IUniform<Color>;
  /** The opening (half-width, half-height, middle height, corner radius), the glass's z, the mullion, the bench's back and its seat. */
  uCabinOpening: IUniform<Vector4>;
  uCabinGlass: IUniform<Vector3>;
  uCabinBack: IUniform<Vector4>;
  /** Another train before the window: its ends, its side's z, and how much of the light comes past it, and from it. */
  uCabinPassing: IUniform<Vector3>;
  uCabinPassed: IUniform<Vector2>;
  /** How far a low sun fills the car (Palette.cabinGlow), and the way it is thrown back by the panes across the aisle ({@link thrownSun}). */
  uCabinGlow: IUniform<number>;
  uCabinThrown: IUniform<Vector3>;
  /** The grab poles, which stand in that light's way: their two x, and their z. */
  uCabinPoles: IUniform<Vector3>;
  /** What the water casts back of the sun's light (seaLight.ts). */
  uSeaCast: IUniform<Color>;
  /** How far the ceiling's lamps are what one sees by (Palette.cabinNight). */
  uCabinNight: IUniform<number>;
}

/**
 * The carriage's light: its uniforms, which follow the sun, the palette and the daylight in the
 * window. {@link CabinLight.update} allocates nothing.
 */
export class CabinLight {
  readonly uniforms: CabinUniforms;
  /** The ceiling lights' colours, as strong as the hour has them, shared by the interior's materials. */
  readonly lamps: LightColorUniforms = createLightColors(0, 0, 0);
  /** The sun as the bench sees it ({@link benchSun}), and as all else in the car does. */
  readonly benchSun = new Vector3();
  readonly sun = new Vector3();
  private readonly look: Look;
  /** The change of palette (Look.changes) its colours are of. */
  private change = -1;
  private daylightNow = 1;
  private readonly sunColor = new Color();
  private readonly sky = new Color();
  private readonly land = new Color();
  private readonly gapLight = new Color();
  private readonly trainLight = new Color(LAMP_LIGHTS.train);

  constructor(look: Look, opening: CabinOpening) {
    this.look = look;
    const o = opening;
    this.uniforms = {
      uCabinSunColor: { value: new Color() },
      uPileSunlit: { value: new Color() },
      uPileGilt: { value: new Color() },
      uCabinGap: { value: new Vector3() },
      uCabinSky: { value: new Color() },
      uCabinLand: { value: new Color() },
      uCabinCeiling: { value: new Color() },
      uCabinWall: { value: new Color() },
      uCabinFloor: { value: new Color() },
      uCabinOpening: { value: new Vector4(o.halfWidth, (o.top - o.bottom) / 2, (o.top + o.bottom) / 2, o.cornerRadius) },
      uCabinGlass: { value: new Vector3(o.glassZ, o.mullionX, o.mullionHalfWidth) },
      uCabinBack: { value: new Vector4(o.backTop, o.backZ, o.seatTop, o.seatZ) },
      uCabinPassing: { value: new Vector3(0, 0, -1) },
      uCabinPassed: { value: new Vector2(1, 1) },
      uCabinGlow: { value: 0 },
      uCabinThrown: { value: new Vector3(0, 0, 1) },
      uCabinPoles: { value: new Vector3(...o.poles) },
      uSeaCast: { value: new Color(CARRIAGE.seaCast) },
      uCabinNight: { value: 0 },
    };
    this.update(1);
  }

  /** The daylight last followed. */
  get daylight(): number {
    return this.daylightNow;
  }

  /**
   * The other train at a passing loop (#177), as it stands before the window: its ends and its side (the rig's x and
   * z), how much of the sun it keeps out (0–1), and how much its own lamps are lit. In force at the next update.
   */
  readonly passing = { from: 0, to: 0, z: -1, keeps: 0, lamps: 0 };

  /** Follow the sun, the palette and the `daylight` in the window (1 outside, 0 in a tunnel). */
  update(daylight: number): void {
    const { palette, uniforms: look } = this.look;
    const u = this.uniforms;
    this.daylightNow = daylight;
    if (this.look.changes !== this.change) {
      this.change = this.look.changes;
      this.sunColor.set(palette.cabinSun).multiplyScalar(palette.cabinSunLevel);
      this.lamps.uSunColor.value.set(palette.cabinLit).multiplyScalar(palette.cabinLamp);
      this.lamps.uShadowTint.value.set(palette.cabinShade).multiplyScalar(palette.cabinLamp);
      this.lamps.uAmbient.value.set(palette.cabinAmbient).multiplyScalar(palette.cabinLamp);
      this.gapLight.set(palette.gapLight).multiplyScalar(palette.gapLevel * CABIN.gap.level);
      u.uPileSunlit.value.set(palette.cabinPile);
      u.uPileGilt.value.set(palette.cabinGilt);
      this.sky.set(palette.cabinSky);
      this.land.set(palette.cabinLand);
      u.uCabinCeiling.value.set(palette.cabinCeiling);
      u.uCabinWall.value.set(palette.cabinWall);
      u.uCabinFloor.value.set(palette.cabinFloor);
    }
    const sun = look.uSunDir.value;
    benchSun(sun, this.benchSun);
    // From across the aisle one light falls in over all of it; from ahead the bench alone has it lifted.
    this.sun.copy(sun.z > 0 ? this.benchSun : sun);
    u.uCabinGlow.value = palette.cabinGlow;
    u.uCabinNight.value = palette.cabinNight;
    thrownSun(sun, u.uCabinThrown.value);
    // Through this side's window or, from behind, through those across the aisle; none along the train.
    const up = smoothstep(0, Math.sin((CABIN_SUN.fadeBelowDeg * Math.PI) / 180), sun.y);
    const facing = smoothstep(CABIN_SUN.facing[0], CABIN_SUN.facing[1], Math.abs(sun.z));
    // Behind a sky more than half closed over there is none of it.
    const level = daylight * up * facing * (1 - smoothstep(CABIN.gap.changes[0], CABIN.gap.changes[1], look.uOvercast.value));
    u.uCabinSunColor.value.copy(this.sunColor).multiplyScalar(level);
    u.uCabinSky.value.copy(this.sky).multiplyScalar(daylight);
    u.uCabinLand.value.copy(this.land).multiplyScalar(daylight);
    this.pass(level * palette.cabinSunLevel + this.gapped(look.uGap.value.x * daylight), daylight);
  }

  /**
   * The light through the break in the rain's cloud, by how far it is open. It comes from its own side, and no patch may sweep over
   * the seats from there to the sun's: it is gone before the sky is half clear, and only then does the sun's come. Returns how strong it is.
   */
  private gapped(open: number): number {
    const by = open * smoothstep(CABIN.gap.changes[1], CABIN.gap.changes[2], this.look.uniforms.uOvercast.value);
    this.uniforms.uCabinGap.value.set(by > 0 ? this.look.uniforms.uGap.value.x : 0, this.look.uniforms.uGapCast.value.w, this.look.palette.gapGild);
    if (by <= 0) return 0;
    // What the low sun throws back from across the aisle and washes over the walls is the sun's alone.
    this.uniforms.uCabinGlow.value = 0;
    this.uniforms.uCabinSunColor.value.copy(this.gapLight).multiplyScalar(by);
    this.sun.copy(GAP_FROM);
    this.benchSun.copy(GAP_ON_BENCH);
    return by * this.look.palette.gapLevel * CABIN.gap.level;
  }

  /** The other train's part: what it keeps of a sun ahead at `level`, and its lamps' light, from the way both come. */
  private pass(level: number, daylight: number): void {
    const { passing, uniforms: u } = this;
    u.uCabinPassing.value.set(passing.from, passing.to, passing.z);
    const lamps = passing.lamps * daylight;
    const kept = this.sun.z < 0 ? passing.keeps : 0;
    if (lamps <= 0) {
      u.uCabinPassed.value.set(1, 1 - kept);
      return;
    }
    const all = level + lamps;
    u.uCabinSunColor.value.r += this.trainLight.r * lamps;
    u.uCabinSunColor.value.g += this.trainLight.g * lamps;
    u.uCabinSunColor.value.b += this.trainLight.b * lamps;
    this.sun.lerp(TRAIN_LAMPS_FROM, lamps / all).normalize();
    this.benchSun.lerp(TRAIN_LAMPS_ON_BENCH, lamps / all).normalize();
    u.uCabinPassed.value.set(level / all, (level * (1 - kept) + lamps) / all);
  }
}

// Contact shading.

/** A strip of a surface that runs along the car, end on: from one (height, z) to another. */
export type CabinWall = readonly [y0: number, z0: number, y1: number, z1: number];

/**
 * How open the room is (0–1) at a point facing `ny`, `nz` across the car: the share of its light,
 * weighted by the cosine and towards the ceiling it comes from, that nothing within CABIN.contactM
 * blocks, nearer things blocking more.
 * The interior is long and the same all along, so it is worked out in its cross-section, where the
 * hemisphere's cosine-weighted share between two angles is half the difference of their sines.
 */
export function cabinOpenness(walls: readonly CabinWall[], y: number, z: number, ny: number, nz: number): number {
  const reach = CABIN.contactM;
  const n = CABIN.contactRays;
  // From a little off the surface, so that a point in a corner sees the other side of it.
  const [oy, oz] = [y + ny * 0.005, z + nz * 0.005];
  let blocked = 0;
  let all = 0;
  for (let i = 0; i < n; i++) {
    const s = -1 + (2 * i + 1) / n;
    const c = Math.sqrt(1 - s * s);
    const dy = ny * c - nz * s;
    const dz = nz * c + ny * s;
    let nearest: number = reach;
    for (const [y0, z0, y1, z1] of walls) {
      const ey = y1 - y0;
      const ez = z1 - z0;
      const det = dy * ez - dz * ey;
      if (Math.abs(det) < 1e-9) continue;
      const wy = y0 - oy;
      const wz = z0 - oz;
      const t = (wy * ez - wz * ey) / det;
      const k = (wy * dz - wz * dy) / det;
      if (t > 0 && t < nearest && k >= -1e-6 && k <= 1 + 1e-6) nearest = t;
    }
    const near = 1 - nearest / reach;
    const share = 1.2 + dy;
    blocked += near * near * share;
    all += share;
  }
  return Math.max(1 - (CABIN.contact * blocked) / all, CABIN.contactFloor);
}

/** The attribute every interior geometry carries: how much of the room's light reaches a vertex. */
export const CABIN_OPEN = 'cabinOpen';

/**
 * Give every vertex of `geometry` its share of the room's light: the ceiling lights', which falls
 * a little towards the floor, times how open the room is there ({@link cabinOpenness}). A vertex
 * that faces along the car keeps the whole. `walls` empty leaves out the contacts (thin rods,
 * poles and straps, which touch nothing broad). `floorY` is the floor's height in its own frame.
 */
export function shadeContacts(geometry: BufferGeometry, walls: readonly CabinWall[], floorY = 0): BufferGeometry {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const open = new Float32Array(position.count);
  // Many vertices share a place in the cross-section.
  const seen = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) - floorY;
    const z = position.getZ(i);
    const across = Math.hypot(normal.getY(i), normal.getZ(i));
    let share = 1;
    if (walls.length > 0 && across > 0.1) {
      const ny = normal.getY(i) / across;
      const nz = normal.getZ(i) / across;
      const key = `${y.toFixed(4)},${z.toFixed(4)},${ny.toFixed(3)},${nz.toFixed(3)}`;
      const known = seen.get(key);
      share = known ?? cabinOpenness(walls, y, z, ny, nz);
      if (known === undefined) seen.set(key, share);
    }
    const height = Math.min(Math.max(y / CABIN.lampHeightM, 0), 1);
    open[i] = share * (CABIN.lampAtFloor + (CABIN.lamp - CABIN.lampAtFloor) * height);
  }
  geometry.setAttribute(CABIN_OPEN, new Float32BufferAttribute(open, 1));
  return geometry;
}

// GLSL.

const f = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/** The interior's light at a vertex, for the surface family's vertex shader. */
export const CABIN_VERTEX_GLSL = /* glsl */ `
#ifdef SURFACE_CABIN
attribute float ${CABIN_OPEN};
varying float vCabinOpen;
varying vec3 vCabin;
#endif
`;

/**
 * The interior's fragment, for the surface family (render/surface.ts puts the ramp, the BRDF and
 * the baked maps ahead of it): a `main` of its own, without the world's terms (the sky light, the
 * sun's shadow maps, aerial perspective, which starts 15 m out), so it costs less than they would.
 * - `uPile` 1 is the moquette: each seat a soft cushion between two seams, its middle worn paler,
 *   with a pile that is lighter seen along it, and that scatters the sun in the cloth's own colour;
 * - `uGloss` 1 reflects the room: stainless wholly, plastic faintly.
 */
export const CABIN_FRAGMENT_GLSL = /* glsl */ `
varying float vCabinOpen;
varying vec3 vCabin;
uniform float uPile;
uniform float uGloss;
uniform float uStepped;
uniform vec3 uPileSheen;
uniform vec3 uPileSunlit;
uniform vec3 uPileGilt;
uniform vec3 uCabinSun;
uniform vec3 uCabinSunColor;
uniform vec3 uCabinSky;
uniform vec3 uCabinLand;
uniform vec3 uCabinCeiling;
uniform vec3 uCabinWall;
uniform vec3 uCabinFloor;
uniform vec4 uCabinOpening;
uniform vec3 uCabinGlass;
uniform vec4 uCabinBack;
uniform vec3 uCabinPassing;
uniform vec2 uCabinPassed;
uniform vec4 uLeafCabin;
uniform vec2 uSeaCabin;
uniform float uCabinGlow;
uniform vec3 uCabinGap;
uniform vec3 uCabinThrown;
uniform vec3 uCabinPoles;
uniform vec4 uPostCabin;
uniform float uLandCabin;
uniform vec3 uSeaCast;
uniform float uCabinNight;
${LEAF_LIGHT_GLSL}${SEA_LIGHT_GLSL}

// The window's opening at a point of its plane, its edge soft by w: 1 inside.
float cabinOpening(vec2 at, float w) {
  vec2 d = abs(at - vec2(0.0, uCabinOpening.z)) - uCabinOpening.xy + uCabinOpening.w;
  float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - uCabinOpening.w;
  return 1.0 - smoothstep(-w, w, edge);
}

// What another train before the window leaves of the light on a way out ahead: its ends sweep over the seats (cabinPast).
float cabinPast(vec3 p, vec3 l) {
  float past = p.x + l.x * (uCabinPassing.z - p.z) / min(l.z, -0.05);
  vec2 ends = smoothstep(uCabinPassing.xy - ${f(CABIN.passingEdge)}, uCabinPassing.xy + ${f(CABIN.passingEdge)}, vec2(past));
  return mix(uCabinPassed.x, uCabinPassed.y, ends.x * (1.0 - ends.y));
}

// How much of the sun reaches a point through the window: cabinSunlight (light/cabin.ts).
float cabinSunlight(vec3 p, vec3 l) {
  bool behind = l.z > 0.0;
  float t = max(((behind ? -uCabinGlass.x : uCabinGlass.x) - p.z) / l.z, 0.0);
  float w = ${f(CABIN.edge)} + ${f(CABIN.edgeSpread)} * t;
  // A pole or a strap takes it at the window's height, whatever upright stands in the way: the
  // mullion and the window's end would put out both poles that frame the view.
  vec2 at = vec2(uGloss > 0.5 ? 0.0 : p.x + l.x * t, p.y + l.y * t);
  // Across the aisle there is a row of windows, each this one the other way round.
  if (behind) at.x = floor(at.x * ${f(1 / TRAIN_WINDOW_PITCH_M)} + 0.5) * ${f(TRAIN_WINDOW_PITCH_M)} - at.x;
  if (abs(at.y - uCabinOpening.z) >= uCabinOpening.y + w || abs(at.x) >= uCabinOpening.x + w) return 0.0;
  float lit = cabinOpening(at, w);
  lit *= smoothstep(-w, w, abs(at.x - uCabinGlass.y) - uCabinGlass.z);
  if (!behind) lit *= cabinPast(p, l);
  // The bench's back stands in the way of a sun ahead alone.
  if (behind || p.z <= uCabinBack.y) return lit;
  return lit * smoothstep(-w, w, p.y + l.y * (uCabinBack.y - p.z) / l.z - uCabinBack.x);
}

// And of what the panes across the aisle throw back: only the narrow ones, past the mullion, stand so.
float cabinThrown(vec3 p, vec3 l) {
  float t = (-uCabinGlass.x - p.z) / l.z;
  float w = ${f(CABIN.edge)} + ${f(CABIN.thrown.spread)} * t;
  vec2 at = p.xy + l.xy * t;
  at.x = floor(at.x * ${f(1 / TRAIN_WINDOW_PITCH_M)} + 0.5) * ${f(TRAIN_WINDOW_PITCH_M)} - at.x;
  // Broken by what stands and hangs in its way into slanting bars, each fainter than the last along the bench.
  float from = at.x - uCabinGlass.y - uCabinGlass.z;
  float bars = 0.0;
${CABIN.thrown.bars.map(([a, b, level]) => `  bars += ${f(level)} * smoothstep(${f(a)} - w, ${f(a)} + w, from) * (1.0 - smoothstep(${f(b)} - w, ${f(b)} + w, from));`).join('\n')}
  return cabinOpening(at, w) * bars;
}

// The shadow of a pole beside the line (light/postShade.ts), on the way to the sun ahead: 1 out of it.
float cabinPost(vec3 p, vec3 l) {
  float off = abs(p.x + l.x * (uPostCabin.w - p.z) / min(l.z, -0.05) - uPostCabin.x);
  return 1.0 - uPostCabin.y * (1.0 - smoothstep(0.3 * uPostCabin.z, uPostCabin.z, off));
}

// Where the ceiling's lamps shine by night: broad soft pools along the car, no two as wide or as strong.
float cabinPool(float along) {
  float k = floor(along);
  float own = fract(k * 0.618 + 0.37);
  float lit = clamp((${f(CABIN.night.none)} - abs(along - k - 0.5 - 0.12 * (own - 0.5))) * (${f(1.15 / (CABIN.night.none - CABIN.night.full))} - ${f(0.3 / (CABIN.night.none - CABIN.night.full))} * own), 0.0, 1.0);
  return lit * lit * (3.0 - 2.0 * lit) * (${f(CABIN.night.least)} + ${f(1 - CABIN.night.least)} * fract(7.3 * own));
}

// The room, as brushed metal at p mirrors it along r.
vec3 cabinRoom(vec3 p, vec3 r) {
  vec3 room = mix(uCabinFloor, uCabinWall, smoothstep(-0.5, 0.1, r.y));
  room = mix(room, uCabinCeiling, smoothstep(0.1, 0.8, r.y));
  // Along the car it is deeper and dimmer: what draws the dark bands down a pole.
  room *= 1.0 - ${f(CABIN.along)} * smoothstep(0.5, 0.95, abs(r.x));
  // The window ahead, or the row of them across the aisle, dimmer: the sky over the land.
  float ahead = step(r.z, 0.0);
  float t = (mix(${f(CARRIAGE_WALL_LATERAL)}, uCabinGlass.x, ahead) - p.z) / (ahead > 0.5 ? min(r.z, -0.02) : max(r.z, 0.02));
  vec2 at = p.xy + r.xy * t;
  at.x = ahead > 0.5 ? at.x : mod(at.x + ${f(TRAIN_WINDOW_PITCH_M / 2)}, ${f(TRAIN_WINDOW_PITCH_M)}) - ${f(TRAIN_WINDOW_PITCH_M / 2)};
  vec3 view = mix(uCabinLand, uCabinSky, smoothstep(-0.12, 0.12, r.y));
  return mix(room, view, cabinOpening(at, ${f(CABIN.blur)} * (0.3 + t)) * mix(${f(CABIN.across)}, 1.0, ahead));
}

void main() {
  vec3 base = uBaseColor;
  #ifdef USE_COLOR
    base *= vTint;
  #endif
  #ifdef USE_SURFACE_MAP
    base *= texture2D(uMap, vUv).rgb;
  #endif
  vec3 n = normalize(vNormalW);
  if (!gl_FrontFacing) n = -n;
  float open = vCabinOpen;
  #ifdef SURFACE_NORMAL_MAP
    n = surfaceNormal(n);
    open *= surfaceOrm().r;
  #endif

  // Where the sun is asked for, and how much of it the surface takes there.
  vec3 at = vCabin;
  float facing = smoothstep(0.0, ${f(CABIN.sunWrap)}, dot(n, uCabinSun));
  float sheen = 0.0;
  float yarn = 0.0;
  if (uPile > 0.5) {
    float seat = fract(vCabin.x * ${f(1 / BENCH_SEAT_WIDTH_M)});
    float side = seat - 0.5;
    float seam = (0.5 - abs(side)) * ${f(BENCH_SEAT_WIDTH_M)};
    // The pile rolls into the seam: lighter on the side that turns to the window's bright end.
    float roll = 1.0 - smoothstep(0.0, ${f(PILE.rollM)}, seam);
    open *= 1.0 + roll * (side > 0.0 ? ${f(PILE.rollLit)} : ${f(-PILE.rollShade)});
    // The seam itself takes less of every light, the sun's too.
    float groove = 1.0 - ${f(PILE.groove)} * (1.0 - smoothstep(0.0, ${f(PILE.grooveM)}, seam));
    open *= groove;
    // The sun finds each seat's shape: one side of its crown nearer to it than the other, no two seats
    // quite alike, and less of it the farther out from the window.
    float crown = side * ${f(2 * PILE.crown)};
    facing = smoothstep(0.0, ${f(PILE.sunWrap)}, dot(n, uCabinSun) + crown * abs(crown) * ${f(1 / PILE.crown)} * uCabinSun.x);
    facing *= groove * (1.0 - ${f(PILE.own)} * fract(floor(vCabin.x * ${f(1 / BENCH_SEAT_WIDTH_M)}) * 0.618));
    facing *= 1.0 - ${f(PILE.fade)} * smoothstep(0.0, ${f(PILE.fadeM)}, vCabin.z - uCabinBack.y);
    yarn = min(base.r * ${f(1 / PILE.giltAt)}, 1.0);
    yarn *= yarn;
    base = mix(base, uPileSheen, ${f(PILE.wear)} * (1.0 - 4.0 * side * side));
    sheen = 1.0 - clamp(dot(n, normalize(cameraPosition - vWorld)), 0.0, 1.0);
    sheen *= sheen;
    // With the sun ahead the back turns away from it, and takes the glow of the sunlit seat below it.
    if (uCabinSun.z < 0.0 && n.z > 0.7 && vCabin.y > uCabinBack.z) {
      at = vec3(vCabin.x, uCabinBack.zw);
      facing = groove * ${f(PILE.glowOnBack)} * exp2((uCabinBack.z - vCabin.y) * ${f(1 / PILE.glowHalfM)});
      // Of the light through a break in the cloud the panes across the aisle throw some back on it, in the same patches.
      if (uCabinGap.x > 0.0) {
        float high = vCabin.y - uCabinBack.z;
        at = mix(at, vec3(vCabin.x - 0.5 * high, uCabinBack.z, uCabinBack.w + ${f(CABIN.gap.back.inM)}), min(2.0 * uCabinGap.x, 1.0));
        facing += groove * uCabinGap.x * (1.0 - ${f(CABIN.gap.back.gilded)} * uCabinGap.z) * ${f(CABIN.gap.back.share)} * smoothstep(${f(CABIN.gap.back.fromM[0])}, ${f(CABIN.gap.back.fromM[1])}, high) * (1.0 - smoothstep(${f(CABIN.gap.back.toM[0])}, ${f(CABIN.gap.back.toM[1])}, high));
      }
    }
  }
  // With no sun, as in the dark hours but for another train's lamps, nothing is asked of the way to it.
  bool lights = uCabinSunColor.r > 0.0;
  float through = lights && facing > 0.01 ? facing * cabinSunlight(at, uCabinSun) : 0.0;
  if (uPostCabin.y > 0.0 && uCabinSun.z < 0.0 && through > 0.0) through *= cabinPost(at, uCabinSun);
  // By a great tree it comes through its leaves, or those of one behind the rider.
  if (uLeafCabin.y > 0.0 && through > 0.0) through *= leafLight(at.x, at.y + ${f(CARRIAGE_FLOOR_HEIGHT)}, at.z, uCabinSun, uLeafCabin, ${f(LEAF_LIGHT.finer)});
  // Through the break in a rain cloud it comes in soft patches.
  if (uCabinGap.x > 0.0 && through > 0.0) through *= mix(1.0, smoothstep(${f(CABIN.gap.patches[0])}, ${f(CABIN.gap.patches[1])}, 0.55 * sin(${f(CABIN.gap.along)} * (at.x + 0.6 * at.z) + uCabinGap.y) + 0.45 * sin(${f(2.3 * CABIN.gap.along)} * at.x + 9.0 * at.z + 1.0 + 3.0 * uCabinGap.y)), min(2.0 * uCabinGap.x, 1.0));
  vec3 pile = vec3(0.0);
  // At the golden hour the cloth takes that as it takes the low sun: in its own gilt, or gold on blue would lie there as a brown stain.
  if (uCabinGap.x > 0.0 && uPile > 0.5) base = mix(base, mix(uPileSunlit, uPileGilt, ${f(CABIN.thrown.gilt)}), min(through * uCabinGap.z, 1.0));
  // Only a sun ahead shines across to the panes behind the rider. Where it passes over to behind the train there is none of it anyhow.
  float glow = uCabinSun.z < 0.0 ? uCabinGlow : 0.0;
  // And all of it goes with the sun in the shade of a wood or a hill.
  vec3 sunColor = uCabinSunColor * (1.0 - glow * uLandCabin);
  if (glow > 0.0 && uGloss < 0.5 && n.z > 0.55 && vCabin.y < uCabinOpening.z + uCabinOpening.y) {
    // What the panes across the aisle throw back on the seats' backs and the wall, the grab poles in its way.
    vec3 from = vec3(vCabin.x - ${f(CABIN.thrown.slant)} * (vCabin.y - uCabinBack.z), vCabin.yz);
    float thrown = cabinThrown(from, uCabinThrown);
    vec2 poles = abs(from.x + uCabinThrown.x * (uCabinPoles.z - from.z) / uCabinThrown.z - uCabinPoles.xy);
    thrown *= smoothstep(${f(CABIN.thrown.poleM * 0.4)}, ${f(CABIN.thrown.poleM)}, min(poles.x, poles.y));
    vec3 came = vec3(uCabinThrown.xy, -uCabinThrown.z);
    thrown *= cabinPost(from, came) * cabinPast(from, came);
    if (uLeafCabin.y > 0.0 && thrown > 0.0) thrown *= leafLight(from.x, from.y + ${f(CARRIAGE_FLOOR_HEIGHT)}, from.z, uCabinSun, uLeafCabin, ${f(LEAF_LIGHT.finer)});
    // Less of it on what turns up or away, and on each seat a little its own.
    thrown *= glow * ${f(CABIN.thrown.share)} * smoothstep(0.55, 0.95, n.z);
    if (uPile > 0.5) thrown *= 1.0 - ${f(CABIN.thrown.own)} * fract(floor(vCabin.x * ${f(1 / BENCH_SEAT_WIDTH_M)}) * 0.618);
    through += thrown;
    // The cloth's pile takes it as the seats before it do, the light yarn's gold in it, seen square on too.
    if (uPile > 0.5) pile = mix(uPileSunlit, uPileGilt, ${f(CABIN.thrown.gilt)}) * (thrown * ${f(CABIN.thrown.onPile)} * min(open * ${f(1 / CABIN.lamp)}, 1.0));
  }
  vec3 sun = sunColor * through;

  // The ceiling lights, through the ramp, and the sun.
  float level = surfaceRamp(clamp(dot(n, uSunDir), 0.0, 1.0), uRampSoftness);
  vec3 light = (mix(uShadowTint, uSunColor, level) + uAmbient) * open;
  vec3 lamplit = vec3(0.0);
  if (uCabinNight > 0.0 && uGloss < 0.5) {
    if (uPile > 0.5) {
      // The cloth keeps its own blue in the warm light, deep and clean between the pools; those lie slanting over the backs and on over the cushions' crowns.
      float up = max(vCabin.y - uCabinBack.z, 0.0);
      float back = clamp(3.3 * n.z - 1.8, 0.0, 1.0);
      float ahead = vCabin.z - uCabinBack.y;
      float pool = cabinPool((vCabin.x + ${f(CABIN.night.slant)} * up - 0.35 * (1.0 - back) * ahead) * ${f(1 / CABIN.night.pileM)} + 0.3);
      // Up the back it is strongest high up, where it turns to the lamps; on a cushion towards the room, and gone down its front.
      float reach = clamp(mix(3.5 * ahead * (1.7 * n.y - 0.2), 3.1 * up + 0.06, back), 0.0, 1.0);
      light = mix(light, dot(light, vec3(0.2126, 0.7152, 0.0722)) * vec3(${CABIN.night.cloth.map(f).join(', ')}), uCabinNight); // palette-guard: not a colour
      lamplit = uPileSunlit * (uCabinNight * ${f(CABIN.night.onPile)} * pool * reach * min(open * ${f(1 / CABIN.lamp)}, 1.0));
    } else {
      // On the wall it falls from under the ceiling, wide and soft, strongest under the rack and spent by the bench.
      float fall = clamp((vCabin.y - ${f(CABIN.night.wallM[0])}) * ${f(1 / (CABIN.night.wallM[1] - CABIN.night.wallM[0]))}, 0.0, 1.0);
      float pool = cabinPool((vCabin.x + 0.4 * (vCabin.y - ${f(CABIN.night.wallM[1])})) * ${f(1 / CABIN.night.pitchM)} + 0.5);
      float lies = mix(${f(CABIN.night.wall[0])}, ${f(CABIN.night.wall[1])}, pool) * mix(${f(CABIN.night.low)}, 1.0, fall * fall * (3.0 - 2.0 * fall));
      // The window's frame and the posters', which stand a finger proud of it, are smooth: along them it gathers in gleams between darker lengths.
      if (abs(vCabin.z + ${f(CARRIAGE_WALL_LATERAL - 0.012)}) < 0.006) {
        float gleam = cabinPool((vCabin.x + vCabin.y) * ${f(1 / CABIN.night.frameM)} + 0.2);
        lies *= mix(${f(CABIN.night.frame[0])}, ${f(CABIN.night.frame[1])}, gleam * gleam);
      }
      light *= mix(1.0, lies, uCabinNight);
    }
  }
  // A low sun fills the car on the side it comes in.
  float washed = ${f(CABIN.wash.even)} + ${f(CABIN.wash.turned)} * n.x * uCabinSun.x - ${f(CABIN.wash.along)} * vCabin.x * uCabinSun.x;
  if (uPile > 0.5) washed = 0.0;
  if (glow > 0.0) sun += mix(sunColor, vec3(dot(sunColor, vec3(${f(1 / 3)}))), ${f(CABIN.wash.cream)}) * (cabinPast(vCabin, uCabinSun) * glow * ${f(CABIN.wash.share)} * clamp(washed, 0.0, 1.0));
  vec3 color = base * (1.0 - uMetalness) * (light + sun) + pile * sunColor + lamplit;
  // The pile's tips, seen along them, in their own colour in the sun too: blue in its gold is a grey
  // near neutral, over the blue ground. The figure's light yarn glints gold.
  color += sheen * (uPileSheen * light * ${f(PILE.sheen)} + sun * mix(uPileSunlit * ${f(PILE.sunSheen)}, uPileGilt * ${f(PILE.gilt)}, yarn));

  if (uGloss > 0.5) {
    vec3 v = normalize(cameraPosition - vWorld);
    float ndv = clamp(dot(n, v), 0.0, 1.0);
    vec3 f0 = mix(vec3(uF0), base, uMetalness);
    color += schlickFresnel(f0, 1.0, ndv) * cabinRoom(vCabin, reflect(-v, n)) * open * ${f(1 / CABIN.lamp)};
    // And of a low sun a clear band of gold, down the side that mirrors the way to it.
    float gold = smoothstep(${f(CABIN.gold.from)}, ${f(CABIN.gold.from + 0.05)}, dot(reflect(-v, n), uCabinSun)) * min(through * 2.0, 1.0);
    color = max(color, sunColor * (${f(CABIN.gold.share)} * glow * gold * uMetalness));
    if (uCabinNight > 0.0 && uMetalness > 0.5) {
      // By night the ceiling's lamps lie on steel in bands of gold: along a rail where one hangs over it, and down a pole again and again, on the side turned to them.
      float upright = step(min(abs(vCabin.x - uCabinPoles.x), abs(vCabin.x - uCabinPoles.y)), 0.03) * step(abs(vCabin.z - uCabinPoles.z), 0.03);
      float bands = cabinPool(mix(vCabin.x * ${f(1 / CABIN.night.pitchM)} + 0.5, vCabin.y * ${f(1 / CABIN.night.poleM)} + 0.31 * floor(vCabin.x) + 0.2, upright));
      float side = mix(smoothstep(0.1, 0.8, 0.8 * n.y + 0.75 * n.z), smoothstep(-0.2, 0.5, n.x) * smoothstep(1.0, 0.5, n.x), upright);
      // Bright and narrow in the middle, and a warm brown between.
      color = mix(color, mix(color, dot(color, vec3(0.2126, 0.7152, 0.0722)) * uCabinCeiling, 0.6) * ${f(CABIN.night.steel[0])} + uCabinCeiling * (${f(CABIN.night.steel[1])} * bands * bands * side), uCabinNight); // palette-guard: not a colour
    }
    // The sun's glint: flat and hard-edged on a surface that steps its highlight.
    if (lights) {
      float a = uRoughness * uRoughness;
      vec3 h = normalize(uCabinSun + v);
      float ndl = clamp(dot(n, uCabinSun), 0.0, 1.0);
      float lobe = SURFACE_PI * ggxD(clamp(dot(n, h), 0.0, 1.0), a) * smithV(ndl, max(ndv, 1e-4), a) * ndl;
      if (uStepped > 0.5) {
        float edge = max(fwidth(lobe), ${f(STEPPED_HIGHLIGHT.edge)});
        lobe = smoothstep(${f(STEPPED_HIGHLIGHT.at)} - edge, ${f(STEPPED_HIGHLIGHT.at)} + edge, lobe) * ${f(STEPPED_HIGHLIGHT.level)};
      }
      color += schlickFresnel(f0, 1.0, clamp(dot(v, h), 0.0, 1.0)) * lobe * sun;
    }
  }
  // Along the sea the sun off the water wavers over the wall's top, the rack and the rail: over all that has a colour, metal too.
  if (uSeaCabin.x > 0.0 && uPile < 0.5) color += base * uCabinSunColor * uSeaCast * (${f(SEA_LIGHT.level)} * uCabinPassed.y * seaLight(vCabin.x, vCabin.y, vCabin.z, uSeaCabin));
  // Never bright enough to bloom (config.ts, BLOOM): a halo on a pole would outshine the view.
  gl_FragColor = vec4(min(color, vec3(${f(CABIN.cap)})), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
