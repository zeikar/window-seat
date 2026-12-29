import {
  BackSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Sphere,
  SphereGeometry,
  Vector3,
  type Camera,
  type IUniform,
  type PerspectiveCamera,
  type Vector2,
  type WebGLRenderer,
} from 'three';
import {
  BAKE_SEED,
  CLOUD_CLOSE_OVER,
  CLOUD_GONE_BY,
  RAIN_STRETCH,
  CLOUD_DISTANCE_M,
  CLOUD_HAZE,
  CLOUD_LANES,
  CLOUD_LIGHT_BODY,
  CLOUD_LIGHT_EDGE,
  CLOUD_LIGHT_TOP,
  CLOUD_SHADOW,
  CLOUD_SUN_CLEARANCE_DEG,
  SUN_DISC_RADIUS_DEG,
  CLOUD_SUN_EASE_DEG,
  CLOUD_SUN_FADE_DEG,
  CLOUD_SUN_HAZE,
  SKY_RADIUS_M,
  SUN_LIMB_DARKENING,
  type CloudLane,
} from '../config';
import { atmosphereUniforms, SKY_VIEW_GLSL } from './atmosphere/luts';
import type { BakedTextures } from './bake';
import { CLOUD_PLACE_SIZE, CLOUD_SUN_UP_DEG, CloudField, SKY_LANES } from './cloudField';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_COLUMNS, CLOUD_LIGHT_RANGE, CLOUD_TEXELS_PER_DEG, CLOUD_TILES, FIRST_SHRED, FIRST_STREAK, STREAK_STRETCH, trimClouds, type CloudAtlas } from './cloudPaint';
import { LOOK_UNIFORMS_GLSL, type Look } from './toon';
import { cloudMirrorUniforms, mirrorClouds, type CloudMirrorUniforms } from './water/cloudMirror';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The sky (#134): a dome showing the painted gradient (atmosphere/: the palette's few colours, in
// its sky-view table) with a limb-darkened sun disc in HDR, and the clouds before it, painted once
// as masses of light (cloudPaint.ts) and coloured here by the hour's palette. They stand along
// lanes that slide slowly past (cloudField.ts). Both follow the camera, so the sky stays at
// infinity. The sky light (light/ibl.ts) captures it into a cube ({@link Sky.capture}).
//
// Every preset draws the same sky: one instanced draw, one texture.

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

/** How far out from the disc the moon's glow lies: as a difference of cosines, and in the disc's radii. */
const MOON_GLOW_COS = 0.01;
const MOON_GLOW_REACH = Math.sqrt(1 + MOON_GLOW_COS / (1 - Math.cos(SUN_DISC_RADIUS_DEG * DEG)));

const DOME_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
${SKY_COLOR_GLSL}
uniform vec3 uSunDiscRadiance;
uniform float uSunDiscCos;
uniform float uStars;
uniform float uMoon;
uniform float uDiscOut;
varying vec3 vDir;

// The stars (#139): one at most in each cell of a lattice round the eye, few of them bright, a point
// about a pixel wide whatever the canvas, thinning out into the air over the horizon.
vec3 stars(vec3 dir) {
  vec3 p = dir * 90.0;
  vec3 wide = fwidth(p);
  vec3 cell = floor(p);
  // Most cells hold none, and nothing more is worked out for them.
  float held = fract(sin(dot(cell, vec3(73.16, 52.24, 9.15))) * 43758.55); // palette-guard: not a colour
  if (held < 0.72 || dir.y < 0.015) return vec3(0.0);
  vec3 h = vec3(fract(sin(vec2(dot(cell, vec3(12.99, 78.23, 37.72)), dot(cell, vec3(39.35, 11.14, 83.16)))) * 43758.55), held); // palette-guard: not a colour
  vec3 off = p - cell - 0.25 - 0.5 * h;
  // Measured across the line of sight, in pixels.
  float r = length(off - dir * dot(off, dir)) / max(length(wide), 1e-4);
  float bright = h.x * h.x * h.x * h.x * h.x * h.x;
  float size = 0.5 + 0.6 * bright;
  return mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.9, 0.76), h.y) // palette-guard: not a colour
    * ((0.1 + 1.4 * bright) * (1.0 - smoothstep(0.35 * size, size, r)) * smoothstep(0.015, 0.16, dir.y));
}

// How deep in one of the moon's seas a place on its disc lies (0–1): a few round ones run together.
float moonSeas(vec2 p) {
  float s = 0.0;
  s += 1.0 - smoothstep(0.1, 0.42, length((p - vec2(-0.3, 0.32)) * vec2(1.0, 1.15)));
  s += 1.0 - smoothstep(0.08, 0.34, length(p - vec2(0.24, 0.36)));
  s += 1.0 - smoothstep(0.06, 0.32, length((p - vec2(0.44, 0.02)) * vec2(1.0, 0.85)));
  s += 1.0 - smoothstep(0.1, 0.46, length((p - vec2(-0.52, -0.1)) * vec2(1.3, 0.8)));
  s += 0.7 * (1.0 - smoothstep(0.05, 0.26, length(p - vec2(-0.16, -0.36))));
  return min(s, 1.0);
}

void main() {
  // The painted sky (below the horizon, the painted ground haze), read from the sky-view table.
  vec3 color = skyColor(vDir);
  if (uStars > 0.0) color += uStars * stars(vDir);

  // The sun's disc in HDR, limb-darkened (cooler and dimmer towards its edge), with a soft rim.
  // Found from the interpolated direction with a margin, then measured on the unit one. Its
  // radiance clips every channel until #58's bloom spreads it (config.ts, SUN_DISC_RADIANCE), so
  // the limb darkening shows only then.
  if (dot(vDir, uSunDir) > uSunDiscCos - ${MOON_GLOW_COS.toFixed(3)}) {
    float cosSun = dot(normalize(vDir), uSunDir);
    float x = sqrt(max(1.0 - cosSun, 0.0) / (1.0 - uSunDiscCos));
    vec3 limb = pow(vec3(sqrt(max(1.0 - x * x, 0.0))), vec3(${SUN_LIMB_DARKENING.join(', ')}));
    vec3 disc = uSunDiscRadiance * limb;
    if (uMoon > 0.0) {
      // The moon's (#139): its seas a shade darker, and a soft light about it.
      vec3 aside = normalize(vec3(-uSunDir.z, 0.0, uSunDir.x));
      vec3 off = normalize(vDir) - uSunDir;
      vec2 p = vec2(dot(off, aside), dot(off, cross(aside, uSunDir))) / sqrt(2.0 * (1.0 - uSunDiscCos));
      disc = mix(disc, uSunDiscRadiance * mix(vec3(1.0), vec3(0.5, 0.54, 0.6), moonSeas(p)), uMoon); // palette-guard: not a colour
      float halo = max(1.0 - x / ${MOON_GLOW_REACH.toFixed(2)}, 0.0);
      color += uSunDiscRadiance * (uMoon * uDiscOut) * (0.02 * halo * halo + 0.09 * halo * halo * halo * halo * halo * halo);
    }
    color = mix(color, disc, uDiscOut * (1.0 - smoothstep(0.85, 1.0, x)));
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

const LANES = SKY_LANES.length;

/** GLSL's smoothstep between two constants, without its division. */
const eased = (from: number, to: number, x: string): string => `eased((${x} - ${glsl(from)}) * ${glsl(1 / (to - from))})`;
const glsl = (x: number): string => {
  const y = Number(x.toPrecision(9));
  return Number.isInteger(y) ? y.toFixed(1) : String(y);
};
const EASED_GLSL = 'float eased(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }';

const CLOUD_VERTEX = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
${SKY_VIEW_GLSL}
${EASED_GLSL}
// Per cloud (render/cloudField.ts): its place along its lane, its foot (deg), its size over the
// painted one (0 for none) and its lane; its tile's rectangle; its haze, opacity, tile and foot in the tile.
attribute vec4 aPlace;
attribute vec4 aTile;
attribute vec4 aLook;
uniform float uSlid[${LANES}];
uniform float uDiscOut;
uniform float uOvercast;
// How low and how high each tile's cloud reaches at each edge of the strip (trimClouds).
uniform vec2 uTrim[${CLOUD_TILES.length * (CLOUD_COLUMNS + 1)}];
varying vec2 vUv;
// Degrees above the horizon, and above its own foot.
varying vec2 vUp;
// Haze at least, opacity, and 1 for what is thin and soft; for a rain cloud 2 and its tone.
varying vec3 vLook;
varying vec3 vAir;
varying vec3 vBurn;
varying vec3 vThin;

void main() {
  int tile = int(aLook.z);
  // The lanes that close the sky over (#189): there are none under a clear one, and behind a closed one none of its own.
  bool rain = aPlace.w > ${glsl(CLOUD_LANES.length - 0.5)};
  if (rain ? uOvercast <= aLook.x : uOvercast >= ${glsl(CLOUD_GONE_BY[1])}) {
    gl_Position = vec4(2.0);
    return;
  }
  float soft = rain || tile >= ${FIRST_SHRED} ? 1.0 : 0.0;
  vec2 trim = uTrim[tile * ${CLOUD_COLUMNS + 1} + int(uv.x * ${CLOUD_COLUMNS}.0 + 0.5)];
  vec2 at = vec2(uv.x, mix(trim.x, trim.y, uv.y));
  // A piece of the sky's sphere, as many degrees wide and high as the cloud was painted.
  vec2 size = aTile.zw * vec2(${glsl(CLOUD_ATLAS_WIDTH / CLOUD_TEXELS_PER_DEG)}, ${glsl(CLOUD_ATLAS_HEIGHT / CLOUD_TEXELS_PER_DEG)}) * aPlace.z;
  if (rain) size.x *= ${glsl(RAIN_STRETCH)};
  else if (tile >= ${FIRST_STREAK}) size.x *= ${glsl(STREAK_STRETCH)};
  float bottom = aPlace.y - aLook.w * aPlace.z;
  float middle = radians(aPlace.x + uSlid[int(aPlace.w)]);
  // A tower or a bank sinks clear of the sun (render/cloudField.ts, sunkFor).
  float haze = aLook.x;
  if (soft < 0.5) {
    float sun = degrees(asin(clamp(uSunDir.y, -1.0, 1.0)));
    float away = degrees(acos(clamp(dot(vec2(sin(middle), -cos(middle)), uSunFlat), -1.0, 1.0)));
    float beside = 0.5 * size.x + ${glsl(CLOUD_SUN_CLEARANCE_DEG)};
    float near = (1.0 - smoothstep(beside, beside + ${glsl(CLOUD_SUN_EASE_DEG)}, away)) * ${eased(CLOUD_SUN_UP_DEG[0], CLOUD_SUN_UP_DEG[1], 'sun')} * uDiscOut;
    bottom -= max(bottom + size.y + ${glsl(CLOUD_SUN_CLEARANCE_DEG)} - sun, 0.0) * near;
    // The air there is full of light, and lies over it.
    haze = max(haze, ${glsl(CLOUD_SUN_HAZE)} * near);
  }
  float up = bottom + at.y * size.y;
  float azimuth = middle + radians((at.x - 0.5) * size.x);
  float elevation = radians(up);
  vec3 d = vec3(sin(azimuth) * cos(elevation), sin(elevation), -cos(azimuth) * cos(elevation));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(d * ${CLOUD_DISTANCE_M.toFixed(1)}, 1.0);
  // Depth pinned just short of the far plane: the clouds are part of the sky, behind every
  // ridge at any heading, however far along the line it is.
  gl_Position.z = gl_Position.w * 0.999999;
  vUv = aTile.xy + at * aTile.zw;
  vUp = vec2(up, up - bottom - aLook.w * aPlace.z);
  // What changes little across a cloud is worked out here, and what is thin fades clear of the sun.
  float toSun = dot(d, uSunDir);
  vLook = vec3(haze, aLook.y * (1.0 - soft * smoothstep(${CLOUD_SUN_FADE_DEG.map((deg) => glsl(Math.cos(deg * DEG))).join(', ')}, toSun) * uDiscOut), soft);
  if (rain) {
    // Only a bank is cut off at its foot.
    if (tile >= ${FIRST_SHRED}) vUp.y = 9.0;
    vLook = vec3(0.0, vLook.y / aLook.y * smoothstep(aLook.x, aLook.x + ${glsl(CLOUD_CLOSE_OVER)}, uOvercast), 2.0 + clamp(aLook.y + 0.035 * (9.0 - up), 0.0, 1.0));
  }
  // Those of a clear sky go behind them.
  else vLook.y *= 1.0 - smoothstep(${CLOUD_GONE_BY.map(glsl).join(', ')}, uOvercast);
  vec3 behind = skyView(normalize(vec3(d.x, max(d.y, 0.0), d.z)));
  vAir = mix(behind, uCloudHaze, ${glsl(CLOUD_HAZE.tint)});
  float sunward = max(toSun, 0.0);
  sunward *= sunward;
  vBurn = uSunGlow * (uSkyGlow * sunward * sunward);
  // The hue of the sky behind, for what is thin: over a deep blue, white alone would turn violet.
  vThin = 0.8 * soft * (1.0 - sqrt(behind / max(max(behind.r, behind.g), behind.b)));
}
`;

const CLOUD_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
${EASED_GLSL}
uniform sampler2D uClouds;
varying vec2 vUv;
varying vec2 vUp;
varying vec3 vLook;
varying vec3 vAir;
varying vec3 vBurn;
varying vec3 vThin;

void main() {
  // The masses (render/cloudPaint.ts): the light under a high sun and a low one, the shade's
  // depth, and how far inside the outline.
  vec4 t = texture2D(uClouds, vUv);
  float cover = t.a;
  if (vLook.z < 0.5) {
    // Cut crisply, a pixel wide, at the outline; a wisp keeps its soft edge.
    cover = clamp((t.a - 0.5) / max(fwidth(t.a), 0.004) + 0.5, 0.0, 1.0);
    // A heap's foot sinks into the air over the horizon, more here and less there.
    cover *= ${eased(-0.3, 1.9, 'vUp.y + 1.6 * t.b - 0.64')} * ${eased(-0.65, -0.1, 'vUp.y')};
  }
  bool rain = vLook.z > 1.5;
  if (rain) {
    // All soft, its foot too: one mass passes into the next.
    cover = eased(1.25 * t.a - 0.12) * eased(0.4 * vUp.y);
  }
  // None below the horizon, where the haze ends.
  cover *= vLook.y * ${eased(-0.6, 0.4, 'vUp.x')};
  if (cover > 0.002) {
    // One light, between the two the masses were painted under, and only then cut into shade, its
    // edge, its body and its brightest: so while the sun sinks, the light's edge travels over one cloud.
    float light = mix(t.g, t.r, uCloudSun) * ${glsl(CLOUD_LIGHT_RANGE.to - CLOUD_LIGHT_RANGE.from)} + ${glsl(CLOUD_LIGHT_RANGE.from)};
    vec3 color;
    if (rain) {
      // Large and soft: how light it is as a whole, and the painted light only stirs that.
      float tone = vLook.z - 2.0 + 0.34 * (light - 0.6);
      color = mix(uCloudDeep, uCloudShade, ${eased(0, 0.35, 'tone')});
      color = mix(color, uCloudEdge, ${eased(0.25, 0.55, 'tone')});
      color = mix(color, uCloudLit, ${eased(0.45, 0.75, 'tone')});
      color = mix(color, uCloudTop, ${eased(0.7, 1, 'tone')});
    } else {
      color = mix(uCloudDeep, uCloudShade, ${eased(0, 0.42, 't.b')});
      color = mix(color, uCloudEdge, ${eased(CLOUD_LIGHT_EDGE[0], CLOUD_LIGHT_EDGE[1], 'light')});
      color = mix(color, uCloudLit, ${eased(CLOUD_LIGHT_BODY[0], CLOUD_LIGHT_BODY[1], 'light')});
      color = mix(color, uCloudTop, ${eased(CLOUD_LIGHT_TOP[0], CLOUD_LIGHT_TOP[1], 'light')});
    }
    // Towards the sun it shines through what is thin: the outline burns.
    color += vBurn * (1.0 - t.a);
    // The air low over the horizon, and in front of what is farther.
    color = mix(color, vAir, max(${glsl(CLOUD_HAZE.most)} * (1.0 - ${eased(0, CLOUD_HAZE.topDeg, 'vUp.x')}), vLook.x));
    // What is thin takes the hue of the sky behind it.
    color *= 1.0 - vThin * (1.0 - cover);

    gl_FragColor = vec4(color, cover);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  } else {
    discard;
  }
}
`;

/** A cloud as the camera sees it now (see {@link Sky.billboards}). */
export interface CloudBillboard {
  readonly kind: CloudLane['kind'];
  /** World-space centre (m). */
  readonly centre: Vector3;
  readonly width: number;
  readonly height: number;
  /** World height (m) of its foot. */
  readonly baseY: number;
  /** A sphere round it, for view tests. */
  readonly bounds: Sphere;
}

export interface SkyOptions {
  /** Seed of the clouds' places: the line's. */
  readonly seed?: number;
}

/**
 * The sky dome and its clouds; add {@link Sky.object} to the scene. The dome reads the
 * atmosphere's uniforms from the look (atmosphere/luts.ts): make the Atmosphere first.
 */
export class Sky {
  readonly object = new Group();
  readonly dome: Mesh;
  /** The clouds in view, in one draw. */
  readonly clouds: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** The clouds all round, drawn only into a capture. */
  private readonly cloudsRound: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly field: CloudField;
  private readonly instances: readonly InstancedBufferAttribute[];
  private readonly instancesRound: readonly InstancedBufferAttribute[];
  private readonly sunDir: Vector3;
  private readonly mirror: CloudMirrorUniforms;
  private readonly forward = new Vector3();
  /** Time (s) since the ride set off, for the wind. */
  private time = 0;
  /** Cosine of the sun disc's radius (the look's, shared): above 1 while capturing, so no disc is drawn. */
  private readonly discCos: IUniform<number>;
  /** How far that disc is out (the look's, shared). */
  private readonly discOut: IUniform<number>;
  /** How far the sky is closed over (the look's, shared). */
  private readonly overcast: IUniform<number>;
  private readonly shadows: IUniform<Vector2>;

  constructor(look: Look, textures: Pick<BakedTextures, 'clouds'>, options: SkyOptions = {}) {
    this.object.name = 'sky';
    this.discCos = atmosphereUniforms(look).uSunDiscCos;
    this.discOut = look.uniforms.uDiscOut;
    this.overcast = look.uniforms.uOvercast;
    this.shadows = look.uniforms.uCloudAt;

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

    this.field = new CloudField(options.seed ?? BAKE_SEED);
    this.sunDir = look.uniforms.uSunDir.value;
    this.mirror = cloudMirrorUniforms(look);
    this.mirror.uClouds.value = textures.clouds;
    const attributes = ({ places, tiles, looks }: Pick<CloudField, 'places' | 'tiles' | 'looks'>): InstancedBufferAttribute[] =>
      [places, tiles, looks].map((data) => new InstancedBufferAttribute(data, CLOUD_PLACE_SIZE).setUsage(DynamicDrawUsage));
    this.instances = attributes(this.field.view);
    this.instancesRound = attributes(this.field);
    const material = new ShaderMaterial({
      name: 'sky-cloud',
      uniforms: { ...skyColorUniforms(look), uClouds: { value: textures.clouds }, uSlid: { value: this.field.slid }, uTrim: { value: trimClouds(textures.clouds.image as CloudAtlas) } },
      vertexShader: CLOUD_VERTEX,
      fragmentShader: CLOUD_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.clouds = new Mesh(cloudGeometry(this.instances, 0), material);
    this.clouds.name = 'clouds';
    this.cloudsRound = new Mesh(cloudGeometry(this.instancesRound, this.field.count), material);
    this.cloudsRound.name = 'clouds-round';
    this.cloudsRound.visible = false;
    // Placed in the shader: no bounds to cull by, so they are one draw.
    for (const mesh of [this.clouds, this.cloudsRound]) {
      mesh.frustumCulled = false;
      // Before the scene's other transparent surfaces (the carriage's glass): behind them all.
      mesh.renderOrder = -1;
      this.object.add(mesh);
    }
  }

  /**
   * Every cloud there is now, as the camera sees it: its world centre, size and foot, and
   * bounds. Updates the sky's world matrices; allocates (for tests and the debug handle, not the
   * frame loop).
   */
  billboards(): CloudBillboard[] {
    this.object.updateMatrixWorld(true);
    const eye = this.object.position;
    const metres = (deg: number): number => CLOUD_DISTANCE_M * Math.sin(deg * DEG);
    const sun = { azimuth: Math.atan2(this.sunDir.x, -this.sunDir.z) / DEG, elevation: Math.asin(this.sunDir.y) / DEG };
    return this.field.clouds(sun).map((c) => {
      const el = ((c.bottom + c.top) / 2) * DEG;
      const az = c.azimuth * DEG;
      const centre = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(CLOUD_DISTANCE_M).add(eye);
      const width = 2 * metres(c.span / 2);
      const height = 2 * metres((c.top - c.bottom) / 2);
      return { kind: c.kind, centre, width, height, baseY: eye.y + metres(c.foot), bounds: new Sphere(centre.clone(), Math.hypot(width, height) / 2) };
    });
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
    this.clouds.material.needsUpdate = true;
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
    const clouds = this.clouds.visible;
    const discCos = this.discCos.value;
    this.object.visible = true;
    // Those in the window's view are among those all round.
    this.clouds.visible = false;
    this.cloudsRound.visible = clouds;
    this.discCos.value = 2;
    renderer.render(this.object, camera);
    this.clouds.visible = clouds;
    this.cloudsRound.visible = false;
    this.discCos.value = discCos;
    this.object.visible = visible;
  }

  /** Free the buffers only a capture draws from, once a preset has none; the next one makes them again. */
  freeCapture(): void {
    this.cloudsRound.geometry.dispose();
  }

  /** How far the towers have slid since the ride's start (deg): what the sky light refreshes by. */
  get drift(): number {
    return this.field.slid[TOWER_LANE]!;
  }

  /**
   * Follow the camera (its world position), slide the clouds to where the `distance` (m) ridden
   * has put them, with the wind of the time passed, and draw those in its view. Allocates nothing.
   */
  update(dt: number, camera: PerspectiveCamera, distance: number): void {
    // The camera may ride inside the carriage's rig: follow where it is in the world.
    camera.getWorldPosition(this.object.position);
    this.time += dt;
    this.shadows.value.x = (distance + CLOUD_SHADOW.windMps * this.time) % CLOUD_SHADOW.wrapM;
    this.field.closing = this.overcast.value > 0;
    const rewritten = this.field.move(distance, this.time);
    if (rewritten) for (let i = 0; i < this.instancesRound.length; i++) this.instancesRound[i]!.needsUpdate = true;
    // The view's angles, from the projection: a corner of it reaches farther round than its side.
    const { elements } = camera.projectionMatrix;
    const across = 1 / elements[0]!;
    const up = Math.atan(1 / elements[5]!) / DEG;
    const { x, y, z } = camera.getWorldDirection(this.forward);
    const pitch = Math.asin(Math.min(Math.max(y, -1), 1)) / DEG;
    const reach = Math.abs(pitch) + up;
    const half = reach > 80 ? 180 : Math.atan(across / Math.cos(reach * DEG)) / DEG + VIEW_MARGIN_DEG;
    const heading = Math.atan2(x, -z) / DEG;
    const sun = this.sunDir;
    mirrorClouds(this.mirror, this.field, TOWER_LANE, CLOUD_TEXELS_PER_DEG, heading, Math.atan2(sun.x, -sun.z) / DEG, Math.asin(Math.min(Math.max(sun.y, -1), 1)) / DEG, this.discOut.value);
    if (!this.field.look(heading, half, pitch - up - VIEW_MARGIN_DEG, pitch + up + VIEW_MARGIN_DEG, rewritten)) return;
    this.clouds.geometry.instanceCount = this.field.inView;
    for (let i = 0; i < this.instances.length; i++) this.instances[i]!.needsUpdate = true;
  }
}

/** How much wider than the view clouds are drawn (deg): the carriage's sway turns it a little. */
const VIEW_MARGIN_DEG = 2;
const TOWER_LANE = CLOUD_LANES.findIndex((lane) => lane.kind === 'tower');

/** A piece of the sky for each cloud: bent round it, so of a few quads (its uv alone is read). */
function cloudGeometry(instances: readonly InstancedBufferAttribute[], count: number): InstancedBufferGeometry {
  const quad = new PlaneGeometry(1, 1, CLOUD_COLUMNS, 3);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.setAttribute('uv', quad.getAttribute('uv'));
  geometry.setAttribute('aPlace', instances[0]!);
  geometry.setAttribute('aTile', instances[1]!);
  geometry.setAttribute('aLook', instances[2]!);
  geometry.instanceCount = count;
  return geometry;
}
