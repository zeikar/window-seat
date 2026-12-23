import {
  BackSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Sphere,
  SphereGeometry,
  Vector3,
  Vector4,
  type Camera,
  DataTexture,
  LinearFilter,
  type DataArrayTexture,
  type IUniform,
  type WebGLRenderer,
} from 'three';
import {
  BAKE_SEED,
  CLOUD_GROUND_BOUNCE,
  CLOUD_LAYER_KINDS,
  CLOUD_PHASE_G,
  CLOUD_SKY_AMBIENT,
  CLOUD_SUN,
  CLOUD_SUN_HUE,
  SKY_CLOUD_DRIFT_AMPLITUDE_DEG,
  SKY_CLOUD_DRIFT_PERIOD_S,
  SKY_CLOUD_LAYERS,
  SKY_CLOUD_SUN_CLEARANCE_DEG,
  SKY_RADIUS_M,
  SUN_DISC_RADIUS_DEG,
  SUN_LIMB_DARKENING,
  TRAVEL_SCREEN_X,
  type CloudLayerKind,
  type CloudLayerSpec,
} from '../config';
import type { Palette } from '../palette';
import { ANIME, glsl } from './anime/look';
import { paintSky, SKY_SPAN } from './anime/skyPaint';
import { createRandom } from '../sim/random';
import { atmosphereUniforms } from './atmosphere/luts';
import type { BakedTextures } from './bake';
import { paintCloudLayer } from './cloudBake';
import { SKY_VIEW_GLSL } from './atmosphere/luts';
import { LOOK_UNIFORMS_GLSL, type Look } from './toon';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The sky: a dome showing the physical atmosphere (atmosphere/: its sky-view table, graded by
// the palette's art direction) with a limb-darkened sun disc in HDR, and layers of cloud
// billboards from the baked cloud shapes (#60): the cumulus, a mid altocumulus band and high
// cirrus streaks, far away and swaying very slowly. Both follow the camera, so the sky stays at
// infinity. The sky light (light/ibl.ts) captures it into a cube ({@link Sky.capture}).
//
// The clouds are lit by the atmosphere, every preset alike (#60): the sun through the shapes'
// baked normals and thickness (cloudBake.ts), with Henyey–Greenstein forward scattering for the
// silver lining of clouds near the sun; the sky's light from above and the ground's bounce from
// below, both read from the sky-view table (#54's SH will take over the sky's share); and the
// sky in front of them as their aerial perspective. The palette's cloud colours tint that light.

const DEG = Math.PI / 180;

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
${ANIME ? `
uniform sampler2D uPanorama;
uniform float uPanoramaTurn;
vec3 paintedClouds(vec3 sky, vec3 d) {
  vec2 at = vec2(degrees(atan(d.x, -d.z)) + uPanoramaTurn, degrees(atan(d.y, length(d.xz))));
  vec2 uv = vec2(at.x / ${(2 * SKY_SPAN.azimuth).toFixed(1)} + 0.5, (at.y - ${SKY_SPAN.bottom.toFixed(1)}) / ${(SKY_SPAN.top - SKY_SPAN.bottom).toFixed(1)});
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return sky;
  vec4 t = textureLod(uPanorama, uv, 0.0);
  float sunward = max(dot(normalize(d.xz), uSunFlat), 0.0);
  vec3 shade = mix(${glsl(ANIME.cloud.shadeHigh)}, ${glsl(ANIME.cloud.shadeLow)}, smoothstep(0.15, 0.95, t.g));
  // Towards the sun its light soaks further in and its edges burn.
  vec3 edge = ${glsl(ANIME.cloud.edge)};
  vec3 lit = mix(${glsl(ANIME.cloud.lit)}, ${glsl(ANIME.cloud.top)}, smoothstep(0.62, 1.0, t.r));
  vec3 light = mix(edge, lit, smoothstep(0.3, 0.72, t.r));
  vec3 c = mix(shade, light, smoothstep(0.05, 0.42, t.r));
  c += uSunGlow * ${ANIME.glow[1].toFixed(3)} * 0.5 * sunward * sunward * sunward * sunward * t.b;
  float haze = 0.75 * (1.0 - smoothstep(1.0, 8.5, at.y));
  c = mix(c, mix(sky, ${glsl(ANIME.cloud.haze)}, 0.4), haze);
  // Blended as paint is, and what is thin takes the sky's own hue, never a violet.
  c = mix(c, c * mix(vec3(1.0), sqrt(sky / max(max(sky.r, sky.g), sky.b)), 0.8), (1.0 - t.a) * smoothstep(4.0, 9.0, at.y));
  vec3 p = mix(sqrt(sky), sqrt(c), t.a);
  return p * p;
}` : ''}

void main() {
  // The graded sky (below the horizon, the painted ground haze), read from the sky-view table.
  vec3 color = skyColor(vDir);
  ${ANIME ? 'color = paintedClouds(color, vDir);' : ''}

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
${SKY_VIEW_GLSL}
// Per billboard: its centre in the ring's space (m) and width (m); its shape (the array
// texture's layer) and whether it is mirrored.
attribute vec4 aCloud;
attribute vec2 aShape;
// The layer: height over width, the flat base's v (0 for none), the edge's softness, its haze.
uniform vec4 uLayer;
varying vec3 vUv;
varying vec3 vSun;
varying vec3 vSkyLight;
varying vec3 vBounce;
varying vec3 vSkyFront;
varying float vHaze;
varying vec3 vView;

void main() {
  // Upright billboard: turns about the world's vertical axis to face the camera.
  vec3 centre = (modelMatrix * vec4(aCloud.xyz, 1.0)).xyz;
  vec3 toCamera = cameraPosition - centre;
  vec3 facing = normalize(vec3(toCamera.x, 0.0, toCamera.z));
  vec3 right = vec3(facing.z, 0.0, -facing.x);
  vec2 size = vec2(aCloud.w, aCloud.w * uLayer.x);
  vec3 world = centre + right * (position.x * size.x) + vec3(0.0, position.y * size.y, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  // Depth pinned just short of the far plane: the clouds are part of the sky, behind every
  // ridge at any heading, however far along the line it is.
  gl_Position.z = gl_Position.w * 0.999999;
  float mirror = aShape.y;
  vUv = vec3(mix(uv.x, 1.0 - uv.x, mirror), uv.y, aShape.x);
  // The sun in the shape's frame (x right, y up, z towards the camera): a mirrored shape's
  // normals point the other way across.
  vSun = vec3(dot(uSunDir, right) * (1.0 - 2.0 * mirror), uSunDir.y, dot(uSunDir, facing));

  // The atmosphere's light, from the sky-view table once per corner (#54's SH will replace the
  // sky's share): the sky overhead (half-way and near the zenith, towards the cloud), the
  // ground's bounce (the hazy ground below the horizon), and the sky in front of the cloud's
  // middle (one colour over the cloud, so its base is not warmed by the horizon behind it).
  vec3 view = normalize(world - cameraPosition);
  vec2 across = normalize(view.xz);
  vSkyLight = ${CLOUD_SKY_AMBIENT.toFixed(3)} * 0.5 * (
    skyView(normalize(vec3(across.x, 1.0, across.y))) + skyView(normalize(vec3(across.x * 0.3, 1.0, across.y * 0.3)))
  );
  vBounce = ${CLOUD_GROUND_BOUNCE.toFixed(3)} * skyView(normalize(vec3(across.x, -0.3, across.y)));
  vSkyFront = skyView(normalize(centre - cameraPosition));
  // Aerial perspective: the layer's haze, more for clouds low over the horizon (seen through
  // more air), the same over a whole cloud.
  vec3 toCloud = normalize(centre - cameraPosition);
  vHaze = uLayer.w + (1.0 - uLayer.w) * 0.3 * (1.0 - smoothstep(0.0, 0.25, toCloud.y));
  // The view's direction for each pixel's sun angle (the forward scattering, the sun's
  // clearance): it changes too fast near the sun to interpolate the results across a big quad.
  vView = world - cameraPosition;
}
`;

const CLOUD_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2DArray uMaps;
uniform vec4 uLayer;
// The layer's thickness scale, opacity and normal strength.
uniform vec3 uLayerLight;
varying vec3 vUv;
varying vec3 vSun;
varying vec3 vSkyLight;
varying vec3 vBounce;
varying vec3 vSkyFront;
varying float vHaze;
varying vec3 vView;

void main() {
  // R density (outline at 0.5), G and B the normal's x and y, A the thickness (cloudBake.ts).
  // The array's rows are stored top first.
  vec4 t = texture(uMaps, vec3(vUv.x, 1.0 - vUv.y, vUv.z));
  // An antialiased outline at the density's 0.5 level: about a pixel wide, or the layer's soft
  // edge; a cumulus's flat base is feathered.
  float w = max(fwidth(t.r) * 0.75, uLayer.z);
  if (uLayer.y > 0.0) w = max(w, mix(0.1, 0.004, smoothstep(uLayer.y - 0.03, uLayer.y + 0.1, vUv.y)));
  float alpha = smoothstep(0.5 - w, 0.5 + w, t.r) * uLayerLight.y;
  // Clear of the sun wherever it is (the layouts keep clear of the palette's sun; a sun moved
  // by the day or the debug hooks may not be): faded out from the clearance to the disc.
  float cosSun = dot(normalize(vView), uSunDir);
  alpha *= 1.0 - smoothstep(${Math.cos(SKY_CLOUD_SUN_CLEARANCE_DEG * DEG).toFixed(8)}, ${Math.cos((SUN_DISC_RADIUS_DEG + 0.5) * DEG).toFixed(8)}, cosSun);
  if (alpha <= 0.002) discard;

  // The 2.5D normal, faded to face the camera towards the outline (where the shape is thin), so
  // the billboard's edge never shades as a hard, flat cut-out.
  float thickness = t.a * uLayerLight.x;
  vec2 nxy = (t.gb * 2.0 - 1.0) * (uLayerLight.z * smoothstep(0.0, 0.5, t.a));
  vec3 n = vec3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.0)));

  // How high in a cumulus: its tops see the sun, while its base lies in the shadow of the cloud
  // above it (its flat base is thick, however near its outline). The thin layers have no base.
  float up = uLayer.y > 0.0 ? clamp((vUv.y - uLayer.y) / (0.8 - uLayer.y), 0.0, 1.0) : 1.0;
  float base = uLayer.y > 0.0 ? smoothstep(uLayer.y, uLayer.y + 0.15, vUv.y) : 1.0;
  // Henyey–Greenstein forward scattering (relative to an even scatter): bright on clouds near
  // the sun, the silver lining towards frame right.
  float g = ${CLOUD_PHASE_G.toFixed(3)};
  float k = 1.0 + g * g - 2.0 * g * cosSun;
  float phase = (1.0 - g * g) / (k * sqrt(k));

  // The sun, as anime clouds are lit (#60's review: white-gold tops, cool undersides): its key
  // comes from the sun's side but lifted towards the zenith and never from behind the cloud,
  // so the sun-facing tops are lit even by a low sun beyond them; a cumulus's upper parts lean
  // lit and its base leans shadowed. A wrapped lobe (light scatters round into the cloud), tinted
  // from the palette's mid tone in the terminator to its lit tone; light scattered many times
  // inside, which reaches its shadow side in the mid tone; and forward scattering through its
  // thin parts, the silver lining (the phase is strongest near the sun). The sun's strength is
  // its own, its hue only partly: the palette's lit tint colours the rest.
  vec3 key = normalize(vec3(vSun.x, max(vSun.y, 0.0) + 0.6, max(vSun.z, 0.0) + 0.3));
  float ndl = dot(n, key);
  float diffuse = clamp((ndl + 0.6) / 1.6 + 0.6 * (up - 0.5), 0.0, 1.0) * mix(0.3, 1.0, up);
  vec3 tint = mix(uCloudMid, uCloudLit, smoothstep(0.1, 0.5, diffuse));
  vec3 lumaWeights = vec3(0.2126, 0.7152, 0.0722); // palette-guard: not a colour
  vec3 sun = ${CLOUD_SUN.toFixed(3)} * mix(vec3(dot(uSunColor, lumaWeights)), uSunColor, ${CLOUD_SUN_HUE.toFixed(3)});
  vec3 color = sun * (tint * diffuse + uCloudMid * (0.15 * (1.0 - 0.4 * thickness) * mix(0.2, 1.0, up)));
  color += uSunColor * uCloudRim * (0.45 * phase * exp(-1.5 * thickness) * base);
  // The sky's light on faces turned up, the ground's bounce on the underside: their brightness
  // from the atmosphere, their hue mostly the palette's shadow tint. It shows in the shadow
  // (where the sun is, it is swamped), so the sunlit tops stay warm and the undersides cool.
  vec3 ambient = mix(vBounce, vSkyLight, 0.5 + 0.5 * n.y);
  float luma = dot(ambient, lumaWeights);
  color += mix(ambient, uCloudShadow * (luma / max(dot(uCloudShadow, lumaWeights), 1e-3)), 0.85) * (1.0 - 0.8 * diffuse);
  color = mix(color, vSkyFront, vHaze);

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
  /** Height of the billboard's centre (m); the shape's lowest point is `baseBelow` of its height below it. */
  readonly y: number;
  /** Billboard width (m); its height is the layer's `aspect` of that. */
  readonly width: number;
  readonly height: number;
  readonly shape: number;
  readonly mirror: boolean;
}

const SWAY_AMPLITUDE_RAD = SKY_CLOUD_DRIFT_AMPLITUDE_DEG * DEG;

/**
 * A cloud layer's layout (the cumulus's by default): spread evenly around the camera with
 * jitter (so any heading sees a few), alternating nearer and farther, sized by the angle they
 * span, with their lowest points above the horizon and clear of the sun however far they sway.
 * Pure and seeded.
 */
export function cloudLayout(
  seed: number,
  shapes: number,
  palette: Palette,
  layer: CloudLayerSpec = SKY_CLOUD_LAYERS.cumulus,
): CloudPlacement[] {
  const rng = createRandom(seed + layer.seedOffset);
  const [nearest, farthest] = layer.distanceM;
  const midDistance = (nearest + farthest) / 2;
  const placements: CloudPlacement[] = [];
  for (let i = 0; i < layer.count; i++) {
    const azimuth = ((i + rng.range(-0.3, 0.3)) / layer.count) * Math.PI * 2;
    const distance = i % 2 === 1 ? rng.range(midDistance, farthest) : rng.range(nearest, midDistance);
    const span = rng.range(layer.spanDeg[0], layer.spanDeg[1]);
    const width = 2 * distance * Math.tan((span / 2) * DEG);
    const height = width * layer.aspect;
    let base = rng.range(layer.baseDeg[0], layer.baseDeg[1]);
    // Angular distance in azimuth to the sun, wrapped to [0, 180] degrees.
    const offSun = Math.abs(((azimuth / DEG - palette.sunAzimuthDeg + 540) % 360) - 180);
    // The sway can bring a cloud up to its amplitude closer to the sun. A flat billboard's lowest
    // edge dips towards its ends (seen at `φ` across, at atan(tan(base)·cos φ)), so the sun's
    // clearance is kept to its corners.
    if (offSun < span / 2 + SKY_CLOUD_SUN_CLEARANCE_DEG + SKY_CLOUD_DRIFT_AMPLITUDE_DEG) {
      const clear = Math.tan((palette.sunElevationDeg + SKY_CLOUD_SUN_CLEARANCE_DEG) * DEG) / Math.cos((span / 2) * DEG);
      base = Math.max(base, Math.atan(clear) / DEG);
    }
    placements.push({
      azimuth,
      distance,
      y: distance * Math.tan(base * DEG) + height * layer.baseBelow,
      width,
      height,
      shape: i % shapes,
      mirror: rng.next() < 0.5,
    });
  }
  return placements;
}

/** One layer of cloud billboards: every billboard in one instanced draw. */
export interface CloudLayer {
  readonly kind: CloudLayerKind;
  readonly spec: CloudLayerSpec;
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** Its billboards, in the draw's order: farthest first, so nearer ones blend over them. */
  readonly placements: readonly CloudPlacement[];
}

/** A cloud billboard as the camera sees it now (see {@link Sky.billboards}). */
export interface CloudBillboard {
  readonly layer: CloudLayerKind;
  /** World-space centre (m). */
  readonly centre: Vector3;
  readonly width: number;
  readonly height: number;
  /** World height (m) of the shape's lowest point. */
  readonly baseY: number;
  /** A sphere round the billboard however it turns, for view tests. */
  readonly bounds: Sphere;
}

export interface SkyOptions {
  /** Seed of the cloud layout. */
  readonly seed?: number;
  /**
   * How many cloud layers are drawn (the preset's `clouds.layers`); default all. Only the shown
   * layers' shapes are painted.
   */
  readonly layers?: number;
}

/**
 * The sky dome and its clouds; add {@link Sky.object} to the scene. The dome reads the
 * atmosphere's uniforms from the look (atmosphere/luts.ts): make the Atmosphere first.
 */
export class Sky {
  readonly object = new Group();
  readonly dome: Mesh;
  /** The cloud layers, lowest first (CLOUD_LAYER_KINDS); a preset draws the first few. */
  readonly layers: readonly CloudLayer[];
  /** The clouds' ring, swayed slowly about the camera so they drift without ever popping. */
  private readonly ring = new Group();
  /** Time (s) into the current sway period. */
  private swayTime = 0;
  /** Cosine of the sun disc's radius (the look's, shared): above 1 while capturing, so no disc is drawn. */
  private readonly discCos: IUniform<number>;
  private layerCount: number;
  /** SPIKE: the painted panorama's sway (deg). */
  private readonly turn: IUniform<number> = { value: 0 };
  /**
   * Which layers are shown, so their textures and buffers are on the GPU: kept apart from their
   * meshes' visibility, which a test may turn off for a frame (the debug handle).
   */
  private readonly shown: boolean[];

  constructor(look: Look, textures: Pick<BakedTextures, 'clouds'>, options: SkyOptions = {}) {
    this.object.name = 'sky';
    this.discCos = atmosphereUniforms(look).uSunDiscCos;

    const domeMaterial = new ShaderMaterial({
      name: 'sky-dome',
      uniforms: { ...skyColorUniforms(look), ...(ANIME ? { uPanorama: { value: panorama() }, uPanoramaTurn: this.turn } : {}) },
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

    const seed = options.seed ?? BAKE_SEED;
    this.layers = CLOUD_LAYER_KINDS.map((kind, index) => {
      const spec = SKY_CLOUD_LAYERS[kind];
      const map = textures.clouds[kind];
      const placements = cloudLayout(seed, map.image.depth, look.palette, spec).sort((a, b) => b.distance - a.distance);
      // Each layer its own quad (four vertices), so a hidden layer frees its buffers alone.
      const mesh = new Mesh(cloudGeometry(new PlaneGeometry(1, 1), placements), cloudMaterial(look, map, spec));
      mesh.name = `clouds-${kind}`;
      // The instanced quads are placed in the shader: no bounds to cull by, so the layer is one
      // draw whenever it is shown (a few hundred vertices).
      mesh.frustumCulled = false;
      // The farthest layer first, and every layer before the scene's other transparent
      // surfaces (the carriage's glass): the clouds are behind them all.
      mesh.renderOrder = -1 - index;
      this.ring.add(mesh);
      return { kind, spec, mesh, placements };
    });
    this.layerCount = 0;
    this.shown = this.layers.map(() => false);
    this.setLayers(options.layers ?? this.layers.length);
    if (ANIME) this.ring.visible = false;
    this.object.add(this.ring);
  }

  /** How many cloud layers are drawn. */
  get cloudLayers(): number {
    return this.layerCount;
  }

  /**
   * Draw the first `count` cloud layers (the preset's `clouds.layers`) and hide the rest; a layer
   * shown for the first time has its shapes painted now. Call before the engine compiles the
   * preset (Engine.setQuality), outside the frame loop, so a newly shown layer is ready before
   * the next frame: with `renderer`, its texture is uploaded here too. A layer hidden frees its
   * texture and buffers on the GPU.
   */
  setLayers(count: number, renderer?: WebGLRenderer): void {
    this.layerCount = Math.min(Math.max(Math.round(count), 0), this.layers.length);
    this.layers.forEach((layer, i) => {
      const shown = i < this.layerCount;
      const maps = layer.mesh.material.uniforms.uMaps!.value as DataArrayTexture;
      // A layer's shapes are painted when it is first shown (cloudBake.ts), so Low never bakes
      // the layers it does not draw.
      if (shown) paintCloudLayer(maps);
      if (shown && !this.shown[i] && renderer) renderer.initTexture(maps);
      // A layer hidden again frees its GPU texture and buffers (its shapes stay painted, and are
      // uploaded again if it is shown again), so going back to Low leaves what Low had.
      if (!shown && this.shown[i]) {
        maps.dispose();
        layer.mesh.geometry.dispose();
      }
      this.shown[i] = shown;
      layer.mesh.visible = shown;
    });
  }

  /**
   * Every cloud billboard drawn now (the shown layers'), as the camera sees it: its world
   * centre, size and lowest point, and bounds. Updates the sky's world matrices; allocates
   * (for tests and the debug handle, not the frame loop).
   */
  billboards(): CloudBillboard[] {
    this.object.updateMatrixWorld(true);
    const out: CloudBillboard[] = [];
    for (const layer of this.layers) {
      if (!layer.mesh.visible) continue;
      for (const c of layer.placements) {
        const centre = new Vector3(Math.sin(c.azimuth) * c.distance, c.y, -Math.cos(c.azimuth) * c.distance).applyMatrix4(
          layer.mesh.matrixWorld,
        );
        out.push({
          layer: layer.kind,
          centre,
          width: c.width,
          height: c.height,
          baseY: centre.y - c.height * layer.spec.baseBelow,
          bounds: new Sphere(centre.clone(), Math.hypot(c.width, c.height) / 2),
        });
      }
    }
    return out;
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
    for (const layer of this.layers) layer.mesh.material.needsUpdate = true;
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
    // The sway sets off the way the landscape slides past, against the direction of travel
    // (TRAVEL_SCREEN_X): a positive turn about y moves the clouds towards -x.
    this.turn.value = TRAVEL_SCREEN_X * SKY_CLOUD_DRIFT_AMPLITUDE_DEG * Math.sin((this.swayTime / SKY_CLOUD_DRIFT_PERIOD_S) * Math.PI * 2);
    this.ring.rotation.y = TRAVEL_SCREEN_X * SWAY_AMPLITUDE_RAD * Math.sin((this.swayTime / SKY_CLOUD_DRIFT_PERIOD_S) * Math.PI * 2);
  }
}

/** SPIKE: the painted cloud panorama of the look in force. */
function panorama(): DataTexture {
  const width = 4096;
  const { height, data } = paintSky(ANIME!.scene, width, width / 4);
  const t = new DataTexture(data, width, height);
  t.magFilter = t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** A layer's billboards as instances of the shared quad: centre and width, shape and mirroring. */
function cloudGeometry(quad: PlaneGeometry, placements: readonly CloudPlacement[]): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.setAttribute('uv', quad.getAttribute('uv'));
  const cloud = new Float32Array(placements.length * 4);
  const shape = new Float32Array(placements.length * 2);
  placements.forEach((c, i) => {
    cloud.set([Math.sin(c.azimuth) * c.distance, c.y, -Math.cos(c.azimuth) * c.distance, c.width], i * 4);
    shape.set([c.shape, c.mirror ? 1 : 0], i * 2);
  });
  geometry.setAttribute('aCloud', new InstancedBufferAttribute(cloud, 4));
  geometry.setAttribute('aShape', new InstancedBufferAttribute(shape, 2));
  geometry.instanceCount = placements.length;
  return geometry;
}

/**
 * A layer's material. Every layer's is the same program (the layer's look is in uniforms), so
 * the three layers cost one program, the one Low's cumulus alone has.
 */
function cloudMaterial(look: Look, maps: DataArrayTexture, spec: CloudLayerSpec): ShaderMaterial {
  return new ShaderMaterial({
    name: 'sky-cloud',
    uniforms: {
      ...skyColorUniforms(look),
      uMaps: { value: maps },
      uLayer: { value: new Vector4(spec.aspect, spec.flatBase, spec.softness, spec.haze) },
      uLayerLight: { value: new Vector3(spec.thickness, spec.opacity, spec.normalStrength) },
    },
    vertexShader: CLOUD_VERTEX,
    fragmentShader: CLOUD_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
}
