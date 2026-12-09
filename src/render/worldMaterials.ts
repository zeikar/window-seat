import { Color, ShaderMaterial, type Texture } from 'three';
import { LEVEE_WIDTH_M, RICE_OPACITY, RICE_ROW_COVER, RICE_ROW_M, RIDGE_FOOT_HAZE_M, RIDGE_LAYERS } from '../config';
import { ALBEDO } from '../palette';
import { AERIAL_GLSL, ridgeFogDepth, ridgeFootHeight } from './atmosphere/aerial';
import { atmosphereUniforms, SKY_VIEW_GLSL, type AtmosphereUniforms } from './atmosphere/luts';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { LOOK_UNIFORMS_GLSL, RAMP_GLSL, type Look } from './toon';

// Materials of the streamed world beyond the toon family: the middle band's paddies and fields
// (paddy water mirrors the sky; they receive the sun's cast shadows), and the far ridges' flat,
// layered silhouettes. Both read the shared look uniforms, so a palette change reaches them, and
// both are seen through the atmosphere (render/atmosphere/aerial.ts). No outlines: terrain and
// far layers have none.

/**
 * The sky's colour in a world direction (unit): the physical sky's radiance, graded by the
 * palette's art direction, from the atmosphere's sky-view table (atmosphere/luts.ts), as the dome
 * draws it without its sun disc and dither. Paddy water, rivers and the sea reflect it.
 */
/**
 * The look's shared uniforms with those {@link SKY_COLOR_GLSL} reads (the atmosphere's sky view and
 * the sun's azimuth) put in if they are not there yet. A material that compiles `skyColor`
 * spreads these rather than `look.uniforms`, so it shares them whichever is made first, the
 * material or the Atmosphere.
 */
export function skyColorUniforms(look: Look): Look['uniforms'] & AtmosphereUniforms {
  atmosphereUniforms(look);
  return look.uniforms as Look['uniforms'] & AtmosphereUniforms;
}

export const SKY_COLOR_GLSL = /* glsl */ `
${SKY_VIEW_GLSL}
vec3 skyColor(vec3 d) {
  return skyView(d);
}
`;

const GROUND_VERTEX = /* glsl */ `
attribute vec2 aLocal;
attribute vec2 aSize;
attribute float aKind;
attribute float aShade;
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vSize;
varying float vKind;
varying float vShade;
varying vec3 vWorld;
${SHADOW_VERTEX_GLSL}

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * world;
  vWorld = world.xyz;
  // Flat ground: the normal is the model's up.
  sunShadowVertex(vWorld, normalize(mat3(modelMatrix)[1]), -mv.z);
  vUv = uv;
  vLocal = aLocal;
  vSize = aSize;
  vKind = aKind;
  vShade = aShade;
  gl_Position = projectionMatrix * mv;
}
`;

const GROUND_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uWater;
uniform sampler2D uGrass;
uniform vec3 uFieldLow;
uniform vec3 uFieldHigh;
uniform vec3 uLevee;
uniform vec3 uGrassMid;
uniform float uLeveeWidth;
uniform vec3 uRiceLow;
uniform vec3 uRiceHigh;
uniform vec3 uPaddyBank;
uniform float uRiceRow;
uniform float uRiceCover;
uniform float uRiceOpacity;
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vSize;
varying float vKind;
varying float vShade;
varying vec3 vWorld;
${RAMP_GLSL}
${AERIAL_GLSL}
${SKY_COLOR_GLSL}
${SHADOW_FRAGMENT_GLSL}

void main() {
  // Flat ground: the normal is straight up, so N·L is the sun's height; × the sun's cast
  // shadow, which lands in the shadow band.
  float level = rampLevel(clamp(uSunDir.y, 0.0, 1.0) * sunShadow());
  vec3 light = mix(uShadowTint, uSunColor, level) + uAmbient;
  vec3 lift = (1.0 - level) * uShadowLift * uShadowTint;
  vec3 grass = texture2D(uGrass, vUv).rgb;

  vec3 color;
  if (vKind < 0.5) {
    // Paddy water: the painted water, mirroring the sky (more as the view grazes it).
    vec3 dir = normalize(vWorld - cameraPosition);
    vec3 sky = skyColor(vec3(dir.x, -dir.y, dir.z));
    vec3 water = texture2D(uWater, vUv).rgb;
    float ripple = (water.r + water.g + water.b) / 3.0;
    float fresnel = 0.6 + 0.4 * pow(1.0 - max(-dir.y, 0.0), 5.0);
    color = mix(water * light + lift, sky * (0.82 + 0.4 * ripple), fresnel);
    // RICE_ROWS_BEGIN
    // Young rice in rows ALONG the line (a function of the lateral position only), standing out
    // of the water. The train runs parallel to the rows, so they never strobe at any speed.
    // Crisp where a row spans a few pixels, fading to its average cover where it is narrower.
    float rows = vLocal.y / uRiceRow;
    float fw = max(fwidth(rows), 1e-4);
    float d = abs(fract(rows) - 0.5) * 2.0;
    float plants = 1.0 - smoothstep(uRiceCover - fw, uRiceCover + fw, d);
    plants = mix(plants, uRiceCover, smoothstep(0.25, 0.6, fw));
    // RICE_ROWS_END
    vec3 rice = mix(uRiceLow, uRiceHigh, vShade) * light + lift;
    color = mix(color, rice, plants * uRiceOpacity);
  } else {
    // Dry fields: flat patches of colour with the grass strokes softened into them.
    color = mix(uGrassMid, grass, 0.45) * mix(uFieldLow, uFieldHigh, vShade) * light + lift;
  }

  // Grass levees round every paddy and field, a fixed width in metres, antialiased.
  vec2 edges = min(vLocal, vSize - vLocal);
  float e = min(edges.x, edges.y);
  float aa = max(fwidth(e), 1e-4);
  float levee = 1.0 - smoothstep(uLeveeWidth - aa, uLeveeWidth + aa, e);
  vec3 bank = vKind < 0.5 ? uPaddyBank : uLevee;
  color = mix(color, grass * bank * light + lift, levee);

  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * The middle band's ground: paddies (`aKind` 0) and dry fields (`aKind` 1) as flat strips,
 * with `aLocal` the position within the strip and `aSize` its size (m), for the levees.
 */
export function createGroundMaterial(look: Look, water: Texture, grass: Texture): ShaderMaterial {
  const material = new ShaderMaterial({
    name: 'ground',
    uniforms: {
      ...skyColorUniforms(look),
      uWater: { value: water },
      uGrass: { value: grass },
      uFieldLow: { value: new Color(ALBEDO.fieldTint[0]) },
      uFieldHigh: { value: new Color(ALBEDO.fieldTint[1]) },
      uLevee: { value: new Color(ALBEDO.fieldTint[2]) },
      uGrassMid: { value: new Color(ALBEDO.grass[1]) },
      uLeveeWidth: { value: LEVEE_WIDTH_M },
      uRiceLow: { value: new Color(ALBEDO.rice[0]) },
      uRiceHigh: { value: new Color(ALBEDO.rice[2]) },
      uPaddyBank: { value: new Color(ALBEDO.fieldTint[0]) },
      uRiceRow: { value: RICE_ROW_M },
      uRiceCover: { value: RICE_ROW_COVER },
      uRiceOpacity: { value: RICE_OPACITY },
    },
    vertexShader: GROUND_VERTEX,
    fragmentShader: GROUND_FRAGMENT,
  });
  // The paddies and fields receive the sun's cast shadows (render/light/shadows.ts).
  return receiveShadows(look, material);
}

const RIDGE_VERTEX = /* glsl */ `
attribute float aLayer;
attribute float aBelow;
varying float vLayer;
varying float vBelow;
varying float vHeight;
varying vec3 vWorld;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * world;
  vLayer = aLayer;
  vBelow = aBelow;
  vHeight = position.y;
  vWorld = world.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const RIDGE_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uRidge[RIDGE_LAYERS];
uniform float uFogDepth[RIDGE_LAYERS];
uniform float uFootHeight[RIDGE_LAYERS];
varying float vLayer;
varying float vBelow;
varying float vHeight;
varying vec3 vWorld;
${AERIAL_GLSL}

void main() {
  int layer = int(vLayer + 0.5);
  vec3 base = uRidge[0];
  float fogDepth = uFogDepth[0];
  float footHeight = uFootHeight[0];
  for (int i = 1; i < RIDGE_LAYERS; i++) {
    if (i == layer) {
      base = uRidge[i];
      fogDepth = uFogDepth[i];
      footHeight = uFootHeight[i];
    }
  }

  // A flat, backlit silhouette: a shadow-tinted body seen through the atmosphere at one optical
  // depth per layer (RIDGE_FOG_STEPS), whatever its distance on screen, so the layers stay flat
  // and stepped apart, with the ground haze gathering at its foot, thinning up its slopes. The
  // light scattered in is the sky's in its direction, the sky it stands against.
  vec3 color = base * (uShadowTint + uAmbient) * 1.3;
  vec3 dir = normalize(vWorld - cameraPosition);
  float foot = uFogDensity * ${RIDGE_FOOT_HAZE_M.toFixed(1)} * exp(-3.0 * max(vHeight, 0.0) / footHeight);
  color = atmosphereBlend(color, dir, vec3(fogDepth + foot));

  // A thin warm rim along the crest, brightest towards the sun behind it: about two pixels.
  vec2 flatDir = dir.xz / max(length(dir.xz), 1e-4);
  vec2 flatSun = uSunDir.xz / max(length(uSunDir.xz), 1e-4);
  float sunward = pow(max(dot(flatDir, flatSun), 0.0), 6.0);
  float w = max(fwidth(vBelow), 1e-4);
  float rim = 1.0 - smoothstep(w * 0.5, w * 2.5, vBelow);
  color = mix(color, uSunGlow, rim * (0.15 + 0.6 * sunward));

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * The far ridges: vertical silhouette strips with `aLayer` the ridge layer and `aBelow` the
 * depth below the crest (m), pale and flat, with no outline. Each layer is seen through its own
 * optical depth (render/atmosphere/aerial.ts, ridgeDepth).
 */
export function createRidgeMaterial(look: Look): ShaderMaterial {
  return new ShaderMaterial({
    name: 'ridge',
    uniforms: {
      ...skyColorUniforms(look),
      uRidge: { value: RIDGE_LAYERS.map((_, i) => new Color(ALBEDO.ridge[Math.min(i, ALBEDO.ridge.length - 1)])) },
      uFogDepth: { value: RIDGE_LAYERS.map((_, i) => ridgeFogDepth(i)) },
      uFootHeight: { value: RIDGE_LAYERS.map((_, i) => ridgeFootHeight(i)) },
    },
    defines: { RIDGE_LAYERS: RIDGE_LAYERS.length },
    vertexShader: RIDGE_VERTEX,
    fragmentShader: RIDGE_FRAGMENT,
  });
}
