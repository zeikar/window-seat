import {
  Camera,
  DepthFormat,
  DepthTexture,
  DirectionalLight,
  Group,
  LessEqualCompare,
  LinearFilter,
  PCFShadowMap,
  Points,
  RedFormat,
  UnsignedIntType,
  Vector3,
  WebGLRenderTarget,
  type Mesh,
  type Object3D,
  type WebGLRenderer,
} from 'three';
import {
  CAMERA_HEIGHT,
  TRACK_RISE_MAX_M,
  CAMERA_NEAR_M,
  SUN_SHADOW_CASTERS_ABOVE_M,
  SUN_SHADOW_DEPTH_BIAS_TEXELS,
  SUN_SHADOW_FIT_MARGIN_M,
  SUN_SHADOW_LEAST_ELEVATION_DEG,
  SUN_SHADOW_NORMAL_BIAS_TEXELS,
  SUN_SHADOW_RECEIVERS_ABOVE_M,
  SUN_SHADOW_RECEIVERS_BELOW_M,
  SUN_SHADOW_SOFT_RADIUS_TEXELS,
  SUN_SHADOW_SPLIT_M,
  SUN_SHADOW_TURN,
} from '../../config';
import { sunDirection, type Look } from '../toon';

// The sun's cast shadows (#55; PLAN §6, "The sun" and "Quality presets and budgets"), as
// cascades of three.js DirectionalLights with `castShadow`, following the sun's direction (the
// look's `uSunDir`, which the atmosphere owns and moves: Atmosphere.setSun, #52). Cascade 0 covers the carriage and the near band (view
// depth up to SUN_SHADOW_SPLIT_M), cascade 1 the middle band out to the preset's reach; Medium
// has one map to its reach, Low none.
//
// - Fitting. The view never turns (the carriage only sways), so each cascade's orthographic box
//   is fitted once per resize, preset change or sun move, not per frame: to the slice of the
//   view frustum between its depths, cut to the heights receivers stand at, and extended
//   towards the sun to the tallest caster, so a caster outside the view still shadows what is
//   in it (at 12° an 8 m pole's shadow is about 38 m long, a tunnel hill's far longer).
// - Texel locking. The world moves along x, the camera does not. Each shadow camera's x axis is
//   the line's direction as the sun sees it, and the camera moves with the world by
//   −(distance mod P), P the line's length that spans one texel: so a world point keeps its
//   place in the texel grid and shadow edges never crawl, and the jump back every P is exactly
//   one texel.
// - The passing day (#138). The sun's every small step turns the boxes, so the grid is laid again: with
//   the one before it as its guide, a point some way out before the window keeps its place within a
//   texel. So a shadow's edge moves by what the sun moved, not by a part of a texel at random. A
//   larger move is a fit of its own, as at the start.
// - Normal-offset bias, per cascade: receivers look up their shadow from a point pushed out
//   along their normal by SUN_SHADOW_NORMAL_BIAS_TEXELS of that cascade's texels, plus a depth
//   bias of SUN_SHADOW_DEPTH_BIAS_TEXELS: enough for the ground at the low sun's grazing light
//   without acne, too little to lift a shadow off its caster.
// - Casters: the world's meshes with `castShadow` (World.ts), and a shadow-only train body on
//   SHADOW_ONLY_LAYER (Carriage.ts), which only the shadow cameras see.
//
// Nothing here runs per frame but `update`, which allocates nothing.

/** The layer of meshes that only cast shadows (the train body): the shadow cameras see it, the eye does not. */
export const SHADOW_ONLY_LAYER = 1;

/** Most cascades any preset draws. */
export const MAX_CASCADES = 2;

/** A preset's shadows (config.ts, QUALITY_PRESETS): cascades (0 none), map size (px), reach (m), soft PCF. */
export interface ShadowSettings {
  readonly cascades: number;
  readonly mapSize: number;
  readonly distanceM: number;
  readonly softPcf: boolean;
}

/** The shadow camera's axes: `u` the line's direction as the sun sees it, `v` up the map, `s` towards the sun. */
export interface LightBasis {
  readonly u: Vector3;
  readonly v: Vector3;
  readonly s: Vector3;
}

/** The light basis for a sun direction (unit, towards the sun), written into `out`. */
export function lightBasis(sun: Vector3, out: LightBasis): LightBasis {
  out.s.copy(sun).normalize();
  // The line's direction (x) with its component along the sun taken out.
  out.u.set(1, 0, 0).addScaledVector(out.s, -out.s.x);
  if (out.u.lengthSq() < 1e-6) out.u.set(0, 0, 1).addScaledVector(out.s, -out.s.z);
  out.u.normalize();
  out.v.crossVectors(out.s, out.u);
  return out;
}

/** A cascade's box in light space: `u` and `v` across the map, `s` towards the sun (m). */
export interface CascadeBox {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
  minS: number;
  maxS: number;
}

/** The corners of a view's slice (x and y, −1 or 1, round the near end and then the far one), and the edges between them. */
const CORNERS = [-1, -1, 1, -1, 1, 1, -1, 1] as const;
const EDGES = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7] as const;

/** Room for a slice's corners and for its points: at most the corners, and two crossings an edge. */
export interface ReceiverPoints {
  readonly corners: readonly Vector3[];
  readonly points: readonly Vector3[];
  /** How many of the points are in use. */
  count: number;
}

export function createReceiverPoints(): ReceiverPoints {
  const vectors = (length: number): Vector3[] => Array.from({ length }, () => new Vector3());
  return { corners: vectors(8), points: vectors(8 + EDGES.length), count: 0 };
}

/**
 * The points spanning what a cascade's receivers can be (world space): the view frustum's slice
 * between view depths `near` and `far`, cut to the heights `yMin`–`yMax`. Its corners within
 * those heights, and where its edges cross them. The camera's world matrix must be up to date. Written
 * into `out`; allocates nothing.
 */
export function receiverPoints(camera: Camera, near: number, far: number, yMin: number, yMax: number, out: ReceiverPoints): ReceiverPoints {
  const { corners, points } = out;
  out.count = 0;
  for (let i = 0; i < 8; i++) {
    // A ray through the near plane's corner, out to the view depth.
    const p = corners[i]!.set(CORNERS[(i % 4) * 2]!, CORNERS[(i % 4) * 2 + 1]!, -1).applyMatrix4(camera.projectionMatrixInverse);
    p.multiplyScalar((i < 4 ? near : far) / -p.z).applyMatrix4(camera.matrixWorld);
    if (p.y >= yMin && p.y <= yMax) points[out.count++]!.copy(p);
  }
  for (let e = 0; e < EDGES.length; e += 2) {
    const a = corners[EDGES[e]!]!;
    const b = corners[EDGES[e + 1]!]!;
    for (let k = 0; k < 2; k++) {
      const y = k === 0 ? yMin : yMax;
      if ((a.y - y) * (b.y - y) >= 0 || a.y === b.y) continue;
      points[out.count++]!.copy(a).lerp(b, (y - a.y) / (b.y - a.y));
    }
  }
  if (out.count === 0) for (const corner of corners) points[out.count++]!.copy(corner);
  return out;
}

const SMALL_STEP_COS = Math.cos((SUN_SHADOW_TURN.stepDeg * Math.PI) / 180);

/** Grow a box to hold another. */
function joinBox(box: CascadeBox, other: CascadeBox): CascadeBox {
  box.minU = Math.min(box.minU, other.minU);
  box.maxU = Math.max(box.maxU, other.maxU);
  box.minV = Math.min(box.minV, other.minV);
  box.maxV = Math.max(box.maxV, other.maxV);
  box.minS = Math.min(box.minS, other.minS);
  box.maxS = Math.max(box.maxS, other.maxS);
  return box;
}

const emptyBox = (): CascadeBox => ({ minU: 0, maxU: 0, minV: 0, maxV: 0, minS: 0, maxS: 0 });

/**
 * The light-space box holding `points` and, extruded from each towards the sun up to the height
 * `casterTop`, every caster that can shadow it, padded by `margin` (m) on every side. Written into
 * `out`; allocates nothing with one given.
 */
export function fitCascade({ points, count }: Pick<ReceiverPoints, 'points' | 'count'>, basis: LightBasis, casterTop: number, margin: number, out = emptyBox()): CascadeBox {
  const box = out;
  box.minU = box.minV = box.minS = Infinity;
  box.maxU = box.maxV = box.maxS = -Infinity;
  const { u, v, s } = basis;
  for (let i = 0; i < count; i++) {
    const p = points[i]!;
    const pu = p.dot(u);
    const pv = p.dot(v);
    const ps = p.dot(s);
    // How far along the sun's ray it rises to the tallest caster (a sun at the horizon: far).
    const rise = s.y > 1e-3 ? Math.max(casterTop - p.y, 0) / s.y : 2000;
    box.minU = Math.min(box.minU, pu);
    box.maxU = Math.max(box.maxU, pu);
    box.minV = Math.min(box.minV, pv);
    box.maxV = Math.max(box.maxV, pv);
    box.minS = Math.min(box.minS, ps);
    box.maxS = Math.max(box.maxS, ps + rise);
  }
  box.minU -= margin;
  box.maxU += margin;
  box.minV -= margin;
  box.maxV += margin;
  box.minS -= margin;
  box.maxS += margin;
  return box;
}

/** One cascade as fitted (for tests and the debug handle). */
export interface CascadeState {
  /** View depths it covers (m). */
  near: number;
  far: number;
  readonly box: CascadeBox;
  /** Texel size across the map, along `u` and `v` (m). */
  readonly texel: { u: number; v: number };
  /** The line's length (m) that moves a world point one texel along `u`: the texel-locking period. */
  period: number;
}

/** The renderer calls the sun makes: shadow-map settings and allocating a target. */
export type ShadowRenderer = Pick<WebGLRenderer, 'shadowMap' | 'initRenderTarget'>;

/**
 * Where the sun comes from: the atmosphere (render/atmosphere/luts.ts, Atmosphere), the sun's
 * one owner, which writes the look's `uSunDir` and tells its listeners of every move.
 */
export interface SunSource {
  onSunChange(listener: (sun: { readonly azimuthDeg: number; readonly elevationDeg: number }) => void): () => void;
}

/**
 * The sun's shadow cascades, following the sun's direction (never writing it: the look's
 * `uSunDir` is the Atmosphere's, which {@link follow} subscribes to). Add {@link Sun.object} to
 * the scene; the engine puts a preset in force (`setQuality`), fits the cascades to the camera
 * (`fit`) and locks them to the distance every frame (`update`).
 */
export class Sun {
  /** The cascades' lights and their targets. */
  readonly object = new Group();
  readonly lights: readonly DirectionalLight[];
  private readonly look: Look;
  /** Where the sun stands (degrees, as in the palette). */
  private readonly at: { sunAzimuthDeg: number; sunElevationDeg: number };
  private settings: ShadowSettings = { cascades: 0, mapSize: 0, distanceM: 0, softPcf: false };
  /** The view the cascades are fitted to, as it was at {@link fit}: the carriage sways on, and a refit must not follow it, or the texels would swim. */
  private readonly view = new Camera();
  private viewed = false;
  private readonly basis: LightBasis = { u: new Vector3(), v: new Vector3(), s: new Vector3() };
  /** Each cascade's light and target position at the distance {@link origin} (mod its period). */
  private readonly bases = Array.from({ length: MAX_CASCADES }, () => ({ light: new Vector3(), target: new Vector3() }));
  /** The distance the bases are for (m): 0, or where the sun last took a small step. */
  private origin = 0;
  private readonly states: readonly CascadeState[] = Array.from({ length: MAX_CASCADES }, () => ({ near: 0, far: 0, box: emptyBox(), texel: { u: 0, v: 0 }, period: 1 }));
  /** How many of them have been fitted, and what a fit writes on. */
  private fitted = 0;
  private readonly receivers = createReceiverPoints();
  /** Those with the train at its highest, as far above the land. */
  private readonly receiversHigh = createReceiverPoints();
  private readonly high = emptyBox();
  private readonly rough = emptyBox();
  private readonly trainBodies: { readonly body: Mesh; readonly keeper: Object3D }[] = [];
  private distance = 0;
  /** How far the train has risen above the land's usual depth below it (m; World.raised): set before {@link update}. */
  raised = 0;
  /** That of the last {@link update}. */
  private placed = 0;
  /** The direction towards the sun the cascades are fitted for (a copy: `uSunDir` is not ours). */
  private readonly direction = new Vector3();
  /** Where the grids turn about, and each cascade's place in its texel there (0–1 along `u` and `v`). */
  private readonly pivot = new Vector3();
  private readonly places = Array.from({ length: MAX_CASCADES }, () => ({ u: 0, v: 0 }));
  private unfollow: (() => void) | null = null;

  constructor(look: Look) {
    this.look = look;
    this.object.name = 'sun';
    this.lights = Array.from({ length: MAX_CASCADES }, (_, i) => {
      const light = new DirectionalLight(look.uniforms.uSunColor.value, 1);
      light.name = `sun-cascade-${i}`;
      light.target.name = `sun-cascade-${i}-target`;
      light.visible = false;
      light.castShadow = false;
      // Both cascades see the world and the shadow-only layer.
      light.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
      this.object.add(light, light.target);
      return light;
    });
    this.at = { sunAzimuthDeg: look.palette.sunAzimuthDeg, sunElevationDeg: look.palette.sunElevationDeg };
    this.setDirection(this.at.sunAzimuthDeg, this.at.sunElevationDeg);
  }

  /** The sun's azimuth (degrees from the view axis towards frame right, +x: the rear of travel) and elevation (degrees). */
  get azimuthDeg(): number {
    return this.at.sunAzimuthDeg;
  }

  get elevationDeg(): number {
    return this.at.sunElevationDeg;
  }

  /** The cascades in force, as fitted (empty with none, or before the first fit): copies, for a refit writes over its own. */
  get cascades(): CascadeState[] {
    return this.states.slice(0, Math.min(this.settings.cascades, this.fitted)).map((c) => ({ ...c, box: { ...c.box }, texel: { ...c.texel } }));
  }

  /** The shadow settings in force. */
  get shadows(): ShadowSettings {
    return this.settings;
  }

  /**
   * Follow the sun's owner: the cascades take its direction now and at every move after (until
   * {@link dispose}), from no lower than SUN_SHADOW_LEAST_ELEVATION_DEG. The one way the sun moves the shadows in the app.
   */
  follow(source: SunSource): void {
    this.unfollow?.();
    this.unfollow = source.onSunChange((sun) => this.setDirection(sun.azimuthDeg, Math.max(sun.elevationDeg, SUN_SHADOW_LEAST_ELEVATION_DEG)));
  }

  /**
   * Fit the cascades for a sun at this azimuth and elevation (degrees, as the palette's
   * `sunAzimuthDeg` and `sunElevationDeg`): the shadow cameras turn to it, the cascades are
   * refitted, and the train body casts only where its shadow can be seen (below). It only
   * follows the sun, the look's `uSunDir` is left alone: the Atmosphere moves the sun and calls
   * this ({@link follow}). Allocates nothing, so a passing day can move it every frame.
   */
  setDirection(azimuthDeg: number, elevationDeg: number): void {
    // Told of a sun that stands where it stood (the sky before it closed or opened), the grids stay to the
    // last bit: laid again they would round otherwise, and a fine shadow's edge move by a texel.
    const stands = azimuthDeg === this.at.sunAzimuthDeg && elevationDeg === this.at.sunElevationDeg;
    if (stands && this.fitted > 0 && this.fitted >= this.settings.cascades) return;
    this.at.sunAzimuthDeg = azimuthDeg;
    this.at.sunElevationDeg = elevationDeg;
    const sun = sunDirection(this.at, this.direction);
    const turned = this.fitted >= this.settings.cascades && sun.dot(this.basis.s) > SMALL_STEP_COS;
    if (turned) this.markPlaces();
    lightBasis(sun, this.basis);
    for (const light of this.lights) light.shadow.camera.up.copy(this.basis.v);
    this.updateTrainBodies();
    this.refit(turned);
  }

  /**
   * A shadow-only mesh of the train (on SHADOW_ONLY_LAYER), in world coordinates. The sun puts
   * it in the scene (under {@link object}) only while it can cast into view: on a preset with
   * cascades, with the sun on the aisle's side of the carriage (`uSunDir.z` > 0). With the sun
   * on the window's side, as at golden hour, its shadow falls behind the eye, so it would cost a
   * draw per cascade for nothing on screen. Out of the scene graph rather than hidden, because
   * WebGLRenderer.compile compiles hidden meshes too: Low compiles no program for it.
   */
  addTrainBody(body: Mesh): void {
    // Holds the body's buffers on the GPU while it is out of the scene, so that no geometry is made mid-ride.
    const keeper = new Points(body.geometry, []);
    keeper.name = 'train-shadow-body-keeper';
    keeper.frustumCulled = false;
    this.trainBodies.push({ body, keeper });
    this.updateTrainBodies();
  }

  /**
   * Put a preset's shadows in force: its cascades' lights on (the rest off), the shadow maps
   * allocated at the preset's size now (and freed with the cascades a preset drops), the
   * renderer's shadow pass on or off, and the cascades refitted. Call outside the frame
   * callback (Engine.setQuality does).
   */
  setQuality(settings: ShadowSettings, renderer: ShadowRenderer): void {
    this.settings = settings;
    renderer.shadowMap.enabled = settings.cascades > 0;
    renderer.shadowMap.type = PCFShadowMap;
    this.lights.forEach((light, i) => {
      const on = i < settings.cascades;
      light.visible = on;
      light.castShadow = on;
      const shadow = light.shadow;
      if (on) {
        shadow.mapSize.set(settings.mapSize, settings.mapSize);
        if (!shadow.map || shadow.map.width !== settings.mapSize) {
          disposeMap(light);
          const map = shadowMap(settings.mapSize, light.name);
          shadow.map = map;
          renderer.initRenderTarget(map);
        }
      } else {
        disposeMap(light);
      }
    });
    // The second cascade takes over at the split; with one, it never does.
    this.look.uniforms.uSunCascadeSplit.value = settings.cascades > 1 ? SUN_SHADOW_SPLIT_M : 1e30;
    // The shadows fade out by the preset's reach, inside the last cascade's box (it holds the
    // view out to the reach and the fit margin beyond).
    this.look.uniforms.uSunShadowFar.value = settings.cascades > 0 ? settings.distanceM : 0;
    this.updateTrainBodies();
    this.refit();
  }

  /**
   * Fit the cascades to the camera's view as it is now (its projection and its place in the
   * carriage): call after a resize or a change of view.
   */
  fit(camera: Camera): void {
    camera.updateWorldMatrix(true, false);
    this.view.matrixWorld.copy(camera.matrixWorld);
    this.view.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    this.viewed = true;
    this.refit();
  }

  /**
   * Lock the cascades to the train's distance (float64 m): each shadow camera moves with the
   * world by −(distance mod its period), so the texel grid moves with the world. Every frame,
   * before the draw. Allocates nothing.
   */
  update(distance: number): void {
    this.distance = distance;
    const { raised } = this;
    this.placed = raised;
    for (let i = 0; i < this.settings.cascades; i++) {
      const state = this.states[i];
      const light = this.lights[i];
      const base = this.bases[i];
      if (i >= this.fitted || !state || !light || !base) continue;
      const offset = -((((distance - this.origin) % state.period) + state.period) % state.period);
      light.position.set(base.light.x + offset, base.light.y - raised, base.light.z);
      light.target.position.set(base.target.x + offset, base.target.y - raised, base.target.z);
    }
  }

  /** Show or hide the cast shadows without changing the preset (debug: the shadow's intensity). */
  setShadowIntensity(intensity: number): void {
    for (const light of this.lights) light.shadow.intensity = intensity;
  }

  dispose(): void {
    this.unfollow?.();
    this.unfollow = null;
    for (const light of this.lights) {
      disposeMap(light);
      light.dispose();
    }
    this.object.removeFromParent();
  }

  private updateTrainBodies(): void {
    const cast = this.settings.cascades > 0 && this.basis.s.z > 0;
    for (const { body, keeper } of this.trainBodies) {
      if (this.settings.cascades === 0 && keeper.parent) {
        // Low draws no shadow: the switch to it frees the buffers.
        keeper.removeFromParent();
        body.geometry.dispose();
      } else if (this.settings.cascades > 0 && keeper.parent !== this.object) this.object.add(keeper);
      if (!cast) body.removeFromParent();
      else if (body.parent !== this.object) this.object.add(body);
    }
  }

  /** The view's point cascade `i`'s grid turns about. */
  private pivotOf(i: number): Vector3 {
    return this.pivot.set(0, -CAMERA_HEIGHT, -SUN_SHADOW_TURN.aboutM[this.settings.cascades === 1 ? 1 : i * 2]!);
  }

  /** Note where in its texel each grid has the pivot now. */
  private markPlaces(): void {
    for (let i = 0; i < this.settings.cascades; i++) {
      const at = this.pivotOf(i).sub(this.lights[i]!.position);
      at.y -= this.placed;
      const { texel } = this.states[i]!;
      const place = this.places[i]!;
      place.u = at.dot(this.basis.u) / texel.u;
      place.v = at.dot(this.basis.v) / texel.v;
    }
  }

  /** Fit the cascades: afresh, or `turned` by a small step of the sun, the grids laid by those before them. */
  private refit(turned = false): void {
    const camera = this.view;
    const n = this.settings.cascades;
    if (!this.viewed || n === 0) return;
    const datum = -CAMERA_HEIGHT;
    const yMin = datum - SUN_SHADOW_RECEIVERS_BELOW_M;
    const yMax = datum + SUN_SHADOW_RECEIVERS_ABOVE_M;
    const casterTop = datum + SUN_SHADOW_CASTERS_ABOVE_M;
    const reach = this.settings.distanceM;
    const { u, v, s } = this.basis;
    for (let i = 0; i < n; i++) {
      const light = this.lights[i];
      const base = this.bases[i];
      const state = this.states[i];
      if (!light || !base || !state) continue;
      // Depths overlap by the margin, so sway never leaves a gap at the split.
      const near = i === 0 ? CAMERA_NEAR_M : SUN_SHADOW_SPLIT_M - SUN_SHADOW_FIT_MARGIN_M;
      const far = n > 1 && i === 0 ? SUN_SHADOW_SPLIT_M + SUN_SHADOW_FIT_MARGIN_M : reach + SUN_SHADOW_FIT_MARGIN_M;
      const points = receiverPoints(camera, near, far, yMin, yMax, this.receivers);
      // The grids go down with the land as the line rises, so they hold what is seen of it from either height.
      const high = receiverPoints(camera, near, far, yMin - TRACK_RISE_MAX_M, yMax - TRACK_RISE_MAX_M, this.receiversHigh);
      for (let k = 0; k < high.count; k++) high.points[k]!.y += TRACK_RISE_MAX_M;
      const fit = (margin: number, out: CascadeBox): CascadeBox =>
        joinBox(fitCascade(points, this.basis, casterTop, margin, out), fitCascade(high, this.basis, casterTop, margin, this.high));
      const size = this.settings.mapSize;
      // The margin, plus a texel for the texel lock's offset (up to one period).
      const rough = fit(SUN_SHADOW_FIT_MARGIN_M, this.rough);
      const pad = Math.max(rough.maxU - rough.minU, rough.maxV - rough.minV) / size;
      const { texel } = state;
      const box = fit(SUN_SHADOW_FIT_MARGIN_M + pad, state.box);
      texel.u = (box.maxU - box.minU) / size;
      texel.v = (box.maxV - box.minV) / size;
      // One texel along u is this much of the line (x), whose share along u is u.x.
      state.period = texel.u / Math.max(u.x, 1e-6);
      state.near = near;
      state.far = far;

      const cu = (box.minU + box.maxU) / 2;
      const cv = (box.minV + box.maxV) / 2;
      base.light.set(0, 0, 0).addScaledVector(u, cu).addScaledVector(v, cv).addScaledVector(s, box.maxS);
      if (turned) {
        // By less than a texel, which the padding holds: the pivot back to its place in one.
        const at = this.pivotOf(i).sub(base.light);
        const { u: placeU, v: placeV } = this.places[i]!;
        const offU = at.dot(u) / texel.u - placeU;
        const offV = at.dot(v) / texel.v - placeV;
        base.light.addScaledVector(u, (offU - Math.round(offU)) * texel.u).addScaledVector(v, (offV - Math.round(offV)) * texel.v);
      }
      base.target.copy(base.light).sub(s);
      const camera3 = light.shadow.camera;
      camera3.left = -(box.maxU - box.minU) / 2;
      camera3.right = (box.maxU - box.minU) / 2;
      camera3.bottom = -(box.maxV - box.minV) / 2;
      camera3.top = (box.maxV - box.minV) / 2;
      camera3.near = 0;
      camera3.far = box.maxS - box.minS;
      camera3.updateProjectionMatrix();

      const world = Math.max(texel.u, texel.v);
      light.shadow.normalBias = SUN_SHADOW_NORMAL_BIAS_TEXELS * world;
      light.shadow.bias = -(SUN_SHADOW_DEPTH_BIAS_TEXELS * world) / camera3.far;
      light.shadow.radius = this.settings.softPcf ? SUN_SHADOW_SOFT_RADIUS_TEXELS : 0;
    }
    this.fitted = n;
    this.origin = turned ? this.distance : 0;
    this.update(this.distance);
  }
}

/** A cascade's shadow map, as three.js makes one for PCF: a compared depth texture (and a small colour target it never reads). */
function shadowMap(size: number, name: string): WebGLRenderTarget {
  const target = new WebGLRenderTarget(size, size, { format: RedFormat, depthBuffer: true });
  const depth = new DepthTexture(size, size, UnsignedIntType);
  depth.format = DepthFormat;
  depth.compareFunction = LessEqualCompare;
  depth.minFilter = LinearFilter;
  depth.magFilter = LinearFilter;
  depth.name = `${name}.shadowMap`;
  target.depthTexture = depth;
  target.texture.name = `${name}.shadowColor`;
  return target;
}

function disposeMap(light: DirectionalLight): void {
  const map = light.shadow.map;
  if (!map) return;
  map.depthTexture?.dispose();
  map.dispose();
  light.shadow.map = null;
}

/** World-space texel coordinate of a point in a cascade's map (for tests): (u, v) in texels from the map's corner. */
export function shadowTexel(light: DirectionalLight, point: Vector3, out: Vector3): Vector3 {
  const size = light.shadow.mapSize.x;
  out.copy(point).applyMatrix4(light.shadow.matrix);
  return out.set(out.x * size, out.y * size, out.z);
}
