import {
  BackSide,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  type Camera,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three';
import {
  BAKE_SEED,
  SKY_CLOUD_BASE_MAX_DEG,
  SKY_CLOUD_BASE_MIN_DEG,
  SKY_CLOUD_COUNT,
  SKY_CLOUD_DISTANCE_MAX_M,
  SKY_CLOUD_DISTANCE_MIN_M,
  SKY_CLOUD_DRIFT_AMPLITUDE_DEG,
  SKY_CLOUD_DRIFT_PERIOD_S,
  SKY_CLOUD_SPAN_MAX_DEG,
  SKY_CLOUD_SPAN_MIN_DEG,
  SKY_CLOUD_SUN_CLEARANCE_DEG,
  SKY_RADIUS_M,
  SUN_LIMB_DARKENING,
} from '../config';
import type { Palette } from '../palette';
import { createRandom } from '../sim/random';
import { atmosphereUniforms } from './atmosphere/luts';
import type { BakedTextures } from './bake';
import { LOOK_UNIFORMS_GLSL, RAMP_GLSL, type Look } from './toon';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The sky: a dome showing the physical atmosphere (atmosphere/: its sky-view table, graded by
// the palette's art direction) with a limb-darkened sun disc in HDR, and large cumulus
// billboards from the baked cloud shapes, far away and swaying very slowly. Both follow the
// camera, so the sky stays at infinity. The sky light (light/ibl.ts) captures it into a cube
// ({@link Sky.capture}).

const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;

void main() {
  // The view direction, unit at the vertices: across a facet it is within a percent of unit,
  // which the sky's lookup allows (it normalises the azimuth itself), so no pixel normalises it.
  vDir = position * ${(1 / SKY_RADIUS_M).toExponential(8)};
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // Depth pinned just short of the far plane, as for the clouds: the dome is drawn after the
  // opaque scene, and only where nothing else is.
  gl_Position.z = gl_Position.w * 0.999999;
}
`;

const DOME_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
${SKY_COLOR_GLSL}
uniform vec3 uSunDiscRadiance;
uniform float uSunDiscCos;
varying vec3 vDir;

void main() {
  // The graded sky (below the horizon, the painted ground haze), read from the sky-view table.
  vec3 color = skyColor(vDir);

  // The sun's disc in HDR, limb-darkened (cooler and dimmer towards its edge), with a soft rim.
  // Found from the interpolated direction with a margin, then measured on the unit one. Its
  // radiance clips every channel until #58's bloom spreads it (config.ts, SUN_DISC_RADIANCE), so
  // the limb darkening shows only then.
  if (dot(vDir, uSunDir) > uSunDiscCos - 0.01) {
    float cosSun = dot(normalize(vDir), uSunDir);
    float x = sqrt(max(1.0 - cosSun, 0.0) / (1.0 - uSunDiscCos));
    vec3 limb = pow(vec3(sqrt(max(1.0 - x * x, 0.0))), vec3(${SUN_LIMB_DARKENING.join(', ')}));
    color = mix(color, uSunDiscRadiance * limb, 1.0 - smoothstep(0.85, 1.0, x));
  }

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef OUTPUT_DITHER
    // Dither in output space, so the gradient does not band in 8 bits. Drawn straight to the
    // canvas only: on the HDR path the final pass dithers the whole frame instead. Interleaved
    // gradient noise (Jimenez 2014) rather than the baked pattern: on SwiftShader a second
    // texture fetch on every sky pixel costs about 5% of the dome, and Low's sky must cost no
    // more than the painted dome's did.
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    gl_FragColor.rgb += (n - 0.5) / 255.0;
  #endif
}
`;

const CLOUD_VERTEX = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform float uMirror;
varying vec2 vUv;
varying float vSunRight;
varying float vBacklit;
varying float vHaze;

void main() {
  // Upright billboard: turns about the world's vertical axis to face the camera.
  vec3 centre = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; // palette-guard: not a colour
  vec3 toCamera = cameraPosition - centre;
  vec3 facing = normalize(vec3(toCamera.x, 0.0, toCamera.z));
  vec3 right = vec3(facing.z, 0.0, -facing.x);
  vec2 size = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  vec3 world = centre + right * position.x * size.x + vec3(0.0, position.y * size.y, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  // Depth pinned just short of the far plane: the clouds are part of the sky, behind every
  // ridge at any heading, however far along the line it is.
  gl_Position.z = gl_Position.w * 0.999999;
  vUv = vec2(mix(uv.x, 1.0 - uv.x, uMirror), uv.y);

  vec3 view = normalize(centre - cameraPosition);
  // Which side the sun lights, and how far the cloud is backlit by a sun behind it.
  vSunRight = smoothstep(-0.35, 0.35, dot(uSunDir, right));
  vBacklit = smoothstep(0.5, 0.97, dot(view, uSunDir));
  // Low clouds sink into the horizon haze.
  vHaze = 0.4 * (1.0 - smoothstep(0.02, 0.3, view.y));
}
`;

const CLOUD_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uMap;
uniform float uMirror;
varying vec2 vUv;
varying float vSunRight;
varying float vBacklit;
varying float vHaze;
${RAMP_GLSL}

void main() {
  vec4 t = texture2D(uMap, vUv);
  // Crisp, antialiased outline at the density's 0.5 level.
  // The flat base is feathered; everywhere else the edge is about a pixel wide.
  float w = max(fwidth(t.r) * 0.75, mix(0.1, 0.004, smoothstep(0.17, 0.3, vUv.y)));
  float alpha = smoothstep(0.5 - w, 0.5 + w, t.r);
  if (alpha <= 0.002) discard;

  // The same ramp as every surface: shadow → mid → lit.
  // A mirrored shape swaps its left- and right-lit channels.
  vec2 lit = mix(t.gb, t.bg, uMirror);
  float light = mix(lit.x, lit.y, vSunRight) * mix(1.0, 0.4, vBacklit);
  float level = rampLevel(light);
  vec3 color = mix(uCloudShadow, uCloudMid, clamp(level * 2.0, 0.0, 1.0));
  color = mix(color, uCloudLit, clamp(level * 2.0 - 1.0, 0.0, 1.0));

  // Bright rim along the outline of clouds near the sun.
  // Only along the upper outline: the flat base stays soft.
  float edge = (1.0 - smoothstep(0.5, mix(0.58, 0.8, vBacklit), t.r)) * smoothstep(0.3, 0.45, vUv.y);
  color = mix(color, uCloudRim, edge * (0.2 + 0.8 * vBacklit));

  color = mix(color, uFogColor, vHaze);
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Where one cloud billboard sits around the camera. */
export interface CloudPlacement {
  /** Radians clockwise (towards +x) from -z. */
  readonly azimuth: number;
  /** Horizontal distance from the camera (m). */
  readonly distance: number;
  /** Height of the billboard's centre (m); the shape's flat base is 0.3 of its height below. */
  readonly y: number;
  /** Billboard width (m); its height is half that. */
  readonly width: number;
  readonly shape: number;
  readonly mirror: boolean;
}

const DEG = Math.PI / 180;
const SWAY_AMPLITUDE_RAD = SKY_CLOUD_DRIFT_AMPLITUDE_DEG * DEG;

/**
 * The cloud layout: spread evenly around the camera with jitter (so any heading sees a few),
 * alternating nearer and farther, sized by the angle they span, with bases above the horizon
 * and clear of the sun however far they sway. Pure and seeded.
 */
export function cloudLayout(seed: number, shapes: number, palette: Palette): CloudPlacement[] {
  const rng = createRandom(seed + 500);
  const midDistance = (SKY_CLOUD_DISTANCE_MIN_M + SKY_CLOUD_DISTANCE_MAX_M) / 2;
  const placements: CloudPlacement[] = [];
  for (let i = 0; i < SKY_CLOUD_COUNT; i++) {
    const azimuth = ((i + rng.range(-0.3, 0.3)) / SKY_CLOUD_COUNT) * Math.PI * 2;
    const distance =
      i % 2 === 1 ? rng.range(midDistance, SKY_CLOUD_DISTANCE_MAX_M) : rng.range(SKY_CLOUD_DISTANCE_MIN_M, midDistance);
    const span = rng.range(SKY_CLOUD_SPAN_MIN_DEG, SKY_CLOUD_SPAN_MAX_DEG);
    const width = 2 * distance * Math.tan((span / 2) * DEG);
    let base = rng.range(SKY_CLOUD_BASE_MIN_DEG, SKY_CLOUD_BASE_MAX_DEG);
    // Angular distance in azimuth to the sun, wrapped to [0, 180] degrees.
    const offSun = Math.abs(((azimuth / DEG - palette.sunAzimuthDeg + 540) % 360) - 180);
    // The sway can bring a cloud up to its amplitude closer to the sun.
    if (offSun < span / 2 + SKY_CLOUD_SUN_CLEARANCE_DEG + SKY_CLOUD_DRIFT_AMPLITUDE_DEG) {
      base = Math.max(base, palette.sunElevationDeg + SKY_CLOUD_SUN_CLEARANCE_DEG);
    }
    placements.push({
      azimuth,
      distance,
      y: distance * Math.tan(base * DEG) + (width / 2) * 0.3,
      width,
      shape: i % shapes,
      mirror: rng.next() < 0.5,
    });
  }
  return placements;
}

export interface SkyOptions {
  /** Seed of the cloud layout. */
  readonly seed?: number;
}

/**
 * The sky dome and its clouds; add {@link Sky.object} to the scene. The dome reads the
 * atmosphere's uniforms from the look (atmosphere/luts.ts): make the Atmosphere first.
 */
export class Sky {
  readonly object = new Group();
  readonly dome: Mesh;
  readonly clouds: readonly Mesh[];
  /** The clouds' ring, swayed slowly about the camera so they drift without ever popping. */
  private readonly ring = new Group();
  /** Time (s) into the current sway period. */
  private swayTime = 0;
  /** Cosine of the sun disc's radius (the look's, shared): above 1 while capturing, so no disc is drawn. */
  private readonly discCos: IUniform<number>;

  constructor(look: Look, textures: BakedTextures, options: SkyOptions = {}) {
    this.object.name = 'sky';
    this.discCos = atmosphereUniforms(look).uSunDiscCos;

    const domeMaterial = new ShaderMaterial({
      name: 'sky-dome',
      uniforms: { ...skyColorUniforms(look) },
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
      side: BackSide,
      depthWrite: false,
    });
    domeMaterial.defines = { OUTPUT_DITHER: '' };
    this.dome = new Mesh(new SphereGeometry(SKY_RADIUS_M, 48, 32), domeMaterial);
    this.dome.name = 'sky-dome';
    // Drawn after every opaque surface (render order 0), so the depth test skips the dome's
    // per-pixel sky lookup wherever the interior (or later the land) already covers it:
    // most of the screen. Its pinned depth keeps it behind them all.
    this.dome.renderOrder = 1;
    this.dome.frustumCulled = false;
    this.object.add(this.dome);

    // Two materials per baked shape (as painted and mirrored); they share its texture.
    const materials = textures.clouds.flatMap((map) => [
      cloudMaterial(look, map, false),
      cloudMaterial(look, map, true),
    ]);
    const quad = new PlaneGeometry(1, 1);
    const clouds: Mesh[] = [];
    for (const c of cloudLayout(options.seed ?? BAKE_SEED, textures.clouds.length, look.palette)) {
      const material = materials[c.shape * 2 + (c.mirror ? 1 : 0)];
      if (!material) continue;
      const cloud = new Mesh(quad, material);
      cloud.name = 'cloud';
      cloud.position.set(Math.sin(c.azimuth) * c.distance, c.y, -Math.cos(c.azimuth) * c.distance);
      cloud.scale.set(c.width, c.width / 2, 1);
      clouds.push(cloud);
      this.ring.add(cloud);
    }
    this.clouds = clouds;
    this.object.add(this.ring);
  }

  /**
   * Whether the dome dithers its own output (it is drawn straight to the canvas) or leaves
   * that to the final pass (the HDR path). Set before the first compile, and again (before the
   * recompile) when a preset change moves to the other path.
   */
  setOutputDither(on: boolean): void {
    const material = this.dome.material as ShaderMaterial;
    if (('OUTPUT_DITHER' in material.defines) === on) return;
    if (on) material.defines.OUTPUT_DITHER = '';
    else delete material.defines.OUTPUT_DITHER;
    material.needsUpdate = true;
  }

  /** Whether the dome dithers its own output (see {@link setOutputDither}). */
  get outputDither(): boolean {
    return 'OUTPUT_DITHER' in (this.dome.material as ShaderMaterial).defines;
  }

  /**
   * Have the dome and the clouds pick their programs anew at their next draw. Neither uses three's
   * lights, so each keeps the program it last picked, and three keys that by the light count of
   * what it was drawn with: after a preset switch, a capture drawn first would pick a lightless
   * one, the scene drawn first a lit one. The sky light calls this before its capture at each
   * switch, so a switch compiles the same programs whichever is drawn first (and a round trip
   * through the presets makes no more). Allocates nothing.
   */
  repickPrograms(): void {
    (this.dome.material as ShaderMaterial).needsUpdate = true;
    for (const cloud of this.clouds) (cloud.material as ShaderMaterial).needsUpdate = true;
  }

  /**
   * Draw the sky as an environment into the render target (a cube face) in force: from `camera`,
   * at the sky's centre (where it follows the eye), without the sun's disc, as surfaces light by
   * the sun themselves, and even where the tunnels hide it. The dome and clouds draw with a render
   * target's programs (linear, not tone mapped), as for the HDR scene, which the scene's draws and
   * the captures share (see {@link repickPrograms}), so a refresh compiles none. Allocates nothing.
   */
  capture(renderer: WebGLRenderer, camera: Camera): void {
    const visible = this.object.visible;
    const discCos = this.discCos.value;
    this.object.visible = true;
    this.discCos.value = 2;
    renderer.render(this.object, camera);
    this.discCos.value = discCos;
    this.object.visible = visible;
  }

  /**
   * Follow the camera (its world position) and sway the clouds: a slow, bounded turn about the camera, so they
   * never drift over the sun however long the ride. Allocates nothing.
   */
  update(dt: number, camera: Camera): void {
    // The camera may ride inside the carriage's rig: follow where it is in the world.
    camera.getWorldPosition(this.object.position);
    this.swayTime = (this.swayTime + dt) % SKY_CLOUD_DRIFT_PERIOD_S;
    this.ring.rotation.y = SWAY_AMPLITUDE_RAD * Math.sin((this.swayTime / SKY_CLOUD_DRIFT_PERIOD_S) * Math.PI * 2);
  }
}

function cloudMaterial(look: Look, map: Texture, mirror: boolean): ShaderMaterial {
  return new ShaderMaterial({
    name: 'sky-cloud',
    uniforms: { ...look.uniforms, uMap: { value: map }, uMirror: { value: mirror ? 1 : 0 } },
    vertexShader: CLOUD_VERTEX,
    fragmentShader: CLOUD_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
}
