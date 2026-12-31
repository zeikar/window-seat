import {
  Color,
  LinearFilter,
  Mesh,
  PerspectiveCamera,
  ShaderMaterial,
  Vector4,
  WebGLRenderTarget,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_EYE_ABOVE_FLOOR,
  CARRIAGE_WALL_LATERAL,
  REFLECTION_DIRECT_FROM,
  REFLECTION_TARGET_HEIGHT,
  REFLECTION_TARGET_WIDTH,
} from '../config';
import { CARRIAGE, GLASS_REFLECTION_LAMPLIT, GLASS_REFLECTION_LAMPLIT_SHINES, GLASS_REFLECTION_SHINING, GLASS_REFLECTION_MAX_OPACITY, GLASS_REFLECTION_NIGHT_OPACITY, GLASS_TINT_OPACITY } from '../palette';
import { tunnelDarkness, tunnelHidesView } from '../world/tunnel';
import { WINDOW, type Carriage } from './Carriage';
import type { CabinLight } from './light/cabin';
import { drawAlone } from './light/drawAlone';
import { REFLECTION_BLENDING } from './post/edges';
import type { DrawnOnce } from './drawnOnce';
import type { Look } from './toon';

/*
 * The carriage glass in a tunnel: as the view outside darkens (world/tunnel.ts,
 * tunnelDarkness), the glass shows a faint reflection of the carriage interior, and once the
 * wall fills the window the bands beyond it are not drawn. Wired from main.ts: feature layers
 * reach only the world, never the carriage (render/ChunkBuilder.ts, LayerContext).
 *
 * The reflection. The glass mirrors the half of the car behind the camera, which Carriage.ts
 * does not model; the car is symmetric about its centreline, so that half is the modelled one
 * mirrored across it. Two mirrors make a translation: the reflection is the modelled interior
 * moved out by twice the glass's distance from the centreline, seen through the glass. Seen from
 * the eye, that is the modelled interior seen from an eye moved back by the same distance,
 * through a window the size of the glass at the eye's distance from it. A camera there, with an
 * off-axis frustum through that window, renders it into a small target the glass samples by its
 * own coordinates (the glass's UVs are its rig-local x and y), so the image holds at any aspect.
 *
 * Two candidates (PLAN §6), the same render either way:
 * - `baked`: rendered once (straps at rest) when it is first seen, and once for each new hour, when it is
 *   next to be seen ({@link GlassReflection.renew}), then only sampled;
 * - `live`: rendered every frame while the view is dark at all (darkness > 0), never in
 *   daylight, so the straps' swing shows in it too.
 * Both make the target and compile the programs at startup, so they exist
 * from the first frame and resource counts stay steady. `off` draws no reflection (tests).
 * The glass shows it additively, at an opacity following the darkness (reflectionOpacity), and
 * not at all in daylight: there the frame is exactly the one without it.
 */

export const REFLECTION_MODES = ['baked', 'live', 'off'] as const;
export type ReflectionMode = (typeof REFLECTION_MODES)[number];

/** The URL parameter (e2e and dev builds) that picks a candidate, for measuring and tests. */
export const REFLECTION_PARAM = 'reflection';

/** The candidate the ride uses: the cheaper of the two, measured with `?gpu` (see the PR for #31). */
export const DEFAULT_REFLECTION_MODE: ReflectionMode = 'baked';

/** The reflection mode named by `?reflection=` in a query string, or `fallback`. */
export function reflectionMode(search: string, fallback: ReflectionMode = DEFAULT_REFLECTION_MODE): ReflectionMode {
  const value = new URLSearchParams(search).get(REFLECTION_PARAM);
  return (REFLECTION_MODES as readonly string[]).includes(value ?? '') ? (value as ReflectionMode) : fallback;
}

/**
 * The reflection's opacity for a darkness: 0 in daylight, rising with the darkness (as its
 * square: a reflection shows against the dark, hardly against daylight) to
 * GLASS_REFLECTION_MAX_OPACITY in full darkness.
 */
export function reflectionOpacity(darkness: number): number {
  if (!(darkness > 0)) return 0;
  const d = Math.min(darkness, 1);
  return d * d * GLASS_REFLECTION_MAX_OPACITY;
}

/** What the reflection asks of the renderer. */
export type ReflectionRenderer = Pick<
  WebGLRenderer,
  'render' | 'compile' | 'shadowMap' | 'setRenderTarget' | 'getRenderTarget' | 'getClearColor' | 'setClearColor' | 'getClearAlpha'
>;

/** The glass's z in the carriage rig (its distance from the centreline, towards −z). */
const GLASS_Z = -(CARRIAGE_WALL_LATERAL + WINDOW.wallThickness);
/** The camera's eye, rig-local. */
const EYE_Y = CAMERA_EYE_ABOVE_FLOOR;
const EYE_Z = CAMERA_ACROSS_AISLE;
/** The reflection camera's near and far planes (m): the interior lies 2.7–6 m from it. */
const NEAR = 0.5;
const FAR = 12;

const VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uReflection;
uniform float uOpacity;
uniform float uShines;
uniform vec4 uWindow;
uniform float uDirect;
uniform vec4 uTint;
varying vec2 vUv;

void main() {
  // The glass's UVs are its rig-local x and y: map the window onto the image.
  vec2 st = (vUv - uWindow.xy) * uWindow.zw;
  // Of a car lit by its lamps alone only what shines in it stands on the view: the walls would lie over it as boxes.
  vec3 ghost = texture2D(uReflection, st).rgb;
  ghost *= mix(1.0, smoothstep(${GLASS_REFLECTION_LAMPLIT_SHINES.map((x) => x.toFixed(2)).join(', ')}, dot(ghost, vec3(0.2126, 0.7152, 0.0722))), uShines); // palette-guard: not a colour
  // Straight to the canvas: a root is within a step of sRGB at this opacity, and the glass's own
  // tint comes with it, so that the whole view is covered once.
  gl_FragColor = uDirect > 0.0 ? vec4(sqrt(ghost) * uOpacity + uTint.rgb * uTint.a, uTint.a) : vec4(ghost * uOpacity, 0.0);
}
`;

/**
 * The interior's reflection on the carriage glass. Add nothing: it adds its mesh and camera to
 * the carriage's rig, and {@link GlassReflection.update} sets it from the darkness every frame.
 */
export class GlassReflection implements DrawnOnce {
  readonly mode: ReflectionMode;
  /** Over the glass, sharing its geometry; shown only while the opacity is above 0. */
  readonly mesh: Mesh;
  /** The interior's image (null when `off`). */
  readonly target: WebGLRenderTarget | null;
  /** The reflection camera: behind the eye, its frustum through the glass's mirror image. */
  readonly camera = new PerspectiveCamera();
  private readonly renderer: ReflectionRenderer;
  private readonly interior: Object3D;
  private readonly glass: Object3D;
  private readonly rig: Object3D;
  private readonly material: ShaderMaterial;
  private readonly savedClear = new Color();
  private readonly clear = new Color();
  private readonly carriage: Pick<Carriage, 'cabin' | 'rest' | 'resume'>;
  private draws = 0;
  /** Whether the baked image is of an hour gone by, or not drawn yet. */
  private stale = false;
  /** The scene's lights (Sun.object): the interior is drawn under them, with the scene's programs where they are linear too. */
  private readonly lights: Object3D | null;

  constructor(renderer: ReflectionRenderer, carriage: Pick<Carriage, 'object' | 'interior' | 'glass' | 'cabin' | 'rest' | 'resume'>, mode: ReflectionMode, lights: Object3D | null = null) {
    this.renderer = renderer;
    this.mode = mode;
    this.interior = carriage.interior;
    this.glass = carriage.glass;
    this.rig = carriage.object;
    this.carriage = carriage;
    this.lights = lights;
    this.clear.setScalar(0);
    this.target =
      mode === 'off'
        ? null
        : new WebGLRenderTarget(REFLECTION_TARGET_WIDTH, REFLECTION_TARGET_HEIGHT, {
            minFilter: LinearFilter,
            magFilter: LinearFilter,
            generateMipmaps: false,
            depthBuffer: true,
          });
    if (this.target) this.target.texture.name = 'glass-reflection';

    // The eye moved back by twice the glass's distance from the centreline, looking out through
    // the glass's mirror image, at the eye's own distance from the glass.
    const w = WINDOW;
    this.camera.name = 'glass-reflection-camera';
    this.camera.position.set(0, EYE_Y, EYE_Z - 2 * GLASS_Z);
    const k = NEAR / (EYE_Z - GLASS_Z);
    this.camera.projectionMatrix.makePerspective(
      -w.halfWidth * k,
      w.halfWidth * k,
      (w.top - EYE_Y) * k,
      (w.bottom - EYE_Y) * k,
      NEAR,
      FAR,
    );
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.rig.add(this.camera);

    this.material = new ShaderMaterial({
      name: 'glass-reflection',
      uniforms: {
        uReflection: { value: this.target?.texture ?? null },
        uOpacity: { value: 0 },
        uShines: { value: 0 },
        uDirect: { value: 0 },
        uTint: { value: new Vector4(...new Color(CARRIAGE.glass).convertLinearToSRGB().toArray(), GLASS_TINT_OPACITY) },
        uWindow: {
          value: new Vector4(-w.halfWidth, w.bottom, 1 / (2 * w.halfWidth), 1 / (w.top - w.bottom)),
        },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      ...REFLECTION_BLENDING,
      // Added light: graded, it would add the grade's lift too (post/grade.ts).
      toneMapped: false,
    });
    this.mesh = new Mesh(carriage.glass.geometry, this.material);
    this.mesh.name = 'glass-reflection';
    // Over the glass's own tint.
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    this.rig.add(this.mesh);

    this.restore();
  }

  /**
   * Whether the glass is drawn straight to the canvas (Low). Colours are added there as they are shown, and
   * at dusk the ghost would be a few steps of 255 over a view it does not show on: it comes only as
   * night falls (REFLECTION_DIRECT_FROM), and costs nothing till then. While it shows, it lays down the
   * glass's tint too, and the glass is not drawn.
   */
  setDirect(on: boolean): void {
    (this.material.uniforms.uDirect as { value: number }).value = on ? 1 : 0;
  }

  /** The reflection's current opacity (0 while hidden). */
  get opacity(): number {
    return this.material.uniforms.uOpacity?.value as number;
  }

  /** How many times the interior has been rendered for the reflection. */
  get renders(): number {
    return this.draws;
  }

  /**
   * Follow the darkness outside (0 daylight … 1 inside a tunnel): set the opacity, show the
   * mesh only while it is above 0, and only then render the interior again: for `live`, or for an hour
   * the baked image is not of. `lamplit` is how far the car is lit by its lamps alone.
   * Allocates nothing.
   */
  update(darkness: number, hour = 0, lamplit = 0): void {
    const from = (this.material.uniforms.uDirect as { value: number }).value * REFLECTION_DIRECT_FROM;
    const night = Math.max(hour * hour - from * from, 0) / (1 - from * from);
    // Against a tunnel's black wall all of the car is mirrored, over an open view by night only what shines in it.
    const inside = Math.min(2 * darkness, 1);
    const opacity = this.target ? Math.max(reflectionOpacity(darkness), night * GLASS_REFLECTION_NIGHT_OPACITY * (1 - lamplit * (1 - (inside * GLASS_REFLECTION_LAMPLIT + (1 - inside) * GLASS_REFLECTION_SHINING)))) : 0;
    (this.material.uniforms.uShines as { value: number }).value = lamplit * (1 - inside);
    (this.material.uniforms.uOpacity as { value: number }).value = opacity;
    this.mesh.visible = opacity > 0;
    this.glass.visible = !(opacity > 0 && from > 0);
    if (opacity === 0) return;
    if (this.mode === 'live') this.draw();
    else if (this.stale) this.bake();
  }

  /** The hour has changed: bake the interior again when the reflection is next seen (now, in a tunnel). */
  renew(): void {
    this.stale = this.target !== null;
  }

  /**
   * At the start, and on a new graphics context: the target and the interior's programs for it now, and the
   * image when it is next seen, as for a new hour: by day that may be never.
   */
  restore(): void {
    this.compile();
    this.renew();
  }

  /** Make the target, if it is not there, and the interior's programs for it in the preset in force, not in the next tunnel. */
  compile(): void {
    if (!this.target) return;
    const r = this.renderer;
    const previous = r.getRenderTarget();
    r.setRenderTarget(this.target);
    // Its lights are gathered from what is typed a scene, and three asks no more of it.
    r.compile(this.interior, this.camera, this.lights as Scene | null);
    r.setRenderTarget(previous);
  }

  /** Draw the image the baked candidate keeps: in a tunnel's dark, without the sun, everything at rest. */
  private bake(): void {
    const { cabin } = this.carriage;
    const daylight = cabin.daylight;
    this.carriage.rest();
    cabin.update(0);
    this.draw();
    cabin.update(daylight);
    this.carriage.resume();
    this.stale = false;
  }

  /** Render the interior from the reflection camera into the target. */
  private draw(): void {
    const r = this.renderer;
    const previous = r.getRenderTarget();
    r.getClearColor(this.savedClear);
    const alpha = r.getClearAlpha();
    // The camera rides in the rig with the interior; bring both up to the rig's pose.
    this.rig.updateMatrixWorld();
    r.setRenderTarget(this.target);
    r.setClearColor(this.clear, 0);
    drawAlone(r, this.interior, this.camera, this.lights);
    r.setRenderTarget(previous);
    r.setClearColor(this.savedClear, alpha);
    this.draws++;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.camera.removeFromParent();
    this.material.dispose();
    this.target?.dispose();
  }
}

/**
 * The view in tunnels, every frame: the glass's reflection follows the darkness at the train's
 * distance, the daylight in the carriage (`cabin`) goes with it, and the objects in `hidden` (the
 * bands beyond the wall and the sky) are not drawn while the wall fills the window
 * (tunnelHidesView). Allocates nothing.
 */
export class TunnelView {
  /** The darkness at the last update (0–1). */
  darkness = 0;
  /** Whether the wall filled the window at the last update. */
  hidden = false;
  private readonly seed: number;
  private readonly reflection: GlassReflection;
  private readonly hide: readonly Object3D[];
  private readonly cabin: Pick<CabinLight, 'update'> | undefined;
  private readonly look: Pick<Look, 'palette'> | undefined;

  constructor(seed: number, reflection: GlassReflection, hide: readonly Object3D[], cabin?: Pick<CabinLight, 'update'>, look?: Pick<Look, 'palette'>) {
    this.look = look;
    this.seed = seed;
    this.reflection = reflection;
    this.hide = hide;
    this.cabin = cabin;
  }

  update(distance: number): void {
    this.darkness = tunnelDarkness(this.seed, distance);
    this.cabin?.update(1 - this.darkness);
    // By night it is dark behind the glass wherever the train is.
    this.reflection.update(this.darkness, this.look?.palette.glassDark ?? 0, this.look?.palette.cabinNight ?? 0);
    this.hidden = tunnelHidesView(this.seed, distance);
    for (let i = 0; i < this.hide.length; i++) (this.hide[i] as Object3D).visible = !this.hidden;
  }
}
