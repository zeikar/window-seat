import { Color, ShaderMaterial, type Texture } from 'three';
import {
  AERIAL_SKY_LIFT,
  FIELD_TILE_M,
  GARDEN_ROW_M,
  LEVEE_HEIGHT_M,
  LEVEE_WIDTH_M,
  RICE_OPACITY,
  RICE_ROW_COVER,
  RICE_ROW_M,
  RIDGE_FOOT_HAZE_M,
  RIDGE_LAYERS,
  RIDGE_SKY_LIFT,
} from '../config';
import { ALBEDO, CROSSING, LAND } from '../palette';
import { AERIAL_GLSL, ridgeFogDepth, ridgeFootHeight } from './atmosphere/aerial';
import { atmosphereUniforms, SKY_VIEW_GLSL, type AtmosphereUniforms } from './atmosphere/luts';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { reflectSky, WATER_GLSL, waterParams, waterUniforms } from './water/waterShading';
import { LOOK_UNIFORMS_GLSL, RAMP_GLSL, type Look } from './toon';

// Materials of the streamed world beyond the toon family: the middle band's paddies (with their
// raised levees), fields and verge with the lanes, farm tracks and ditches between them (paddy and
// ditch water mirror the sky: render/water/waterShading.ts; they receive the sun's cast shadows), and the far ridges' flat,
// layered silhouettes. Both read the shared look uniforms, so a palette change reaches them, and
// both are seen through the atmosphere (render/atmosphere/aerial.ts). No outlines: terrain and
// far layers have none.

/**
 * The sky's colour in a world direction (unit): the physical sky's radiance, graded by the
 * palette's art direction, from the atmosphere's sky-view table (atmosphere/luts.ts), as the dome
 * draws it without its sun disc and dither. Paddy water, rivers and the sea reflect it on Low.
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
varying vec3 vNormalW;
varying vec3 vWorld;
${SHADOW_VERTEX_GLSL}

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * world;
  vWorld = world.xyz;
  // The fields are flat (normal up); a road's sides and a ditch's walls stand upright. The
  // world group's mirror is a pure reflection, so the model's 3×3 carries normals.
  vNormalW = normalize(mat3(modelMatrix) * normal);
  sunShadowVertex(vWorld, vNormalW, -mv.z);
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
uniform vec4 uPaddyWave;
uniform vec4 uPaddyFinish;
uniform vec2 uPaddyMirror;
uniform vec3 uMud[2];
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
uniform vec3 uAsphalt;
uniform vec3 uTrack[3];
uniform vec3 uDitch[2];
uniform vec3 uDitchWater;
uniform vec3 uYard[2];
uniform vec3 uGardenSoil;
uniform vec3 uGardenRow[2];
uniform float uGardenRowM;
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vSize;
varying float vKind;
varying float vShade;
varying vec3 vNormalW;
varying vec3 vWorld;
${RAMP_GLSL}
${AERIAL_GLSL}
${SKY_COLOR_GLSL}
${WATER_GLSL}
${SHADOW_FRAGMENT_GLSL}

// 1 within about a pixel of an edge e metres away, fading out beyond: a constant-width line.
float inkLine(float e) {
  float aa = max(fwidth(e), 1e-4);
  return 1.0 - smoothstep(0.6 * aa, 1.6 * aa, e);
}

// A band of w metres either side of d = 0, antialiased.
float band(float d, float w) {
  float aa = max(fwidth(d), 1e-4);
  return 1.0 - smoothstep(w - aa, w + aa, abs(d));
}

void main() {
  // N·L × the sun's cast shadow, which lands in the shadow band. The fields' normal is straight
  // up, so there N·L is the sun's height.
  vec3 n = normalize(vNormalW);
  float sunLit = sunShadow();
  float level = rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0) * sunLit);
  vec3 light = mix(uShadowTint, uSunColor, level) + uAmbient;
  vec3 lift = (1.0 - level) * uShadowLift * uShadowTint;
  vec3 grass = texture2D(uGrass, vUv).rgb;

  vec3 color;
  if (vKind < 0.5) {
    // Paddy water: mud close by, and more and more of the sky with distance.
    vec3 ray = vWorld - cameraPosition;
    vec2 slope = waterSlope(vec2(vUv.x * FIELD_TILE, -vWorld.z), uPaddyWave);
    color = waterShade(slope, ray, mix(uMud[0], uMud[1], 0.5 * vShade) * light + lift, uPaddyFinish, uPaddyMirror, sunLit);
    // The far levee and its grass, mirrored in the strip of water before them: where the
    // mirrored ray meets the levee, how high up it.
    float climb = (vSize.y - vLocal.y - uLeveeWidth) * (0.4 * slope.y + ray.y / min(ray.z, -1.0));
    color = mix(grass * uPaddyBank * light * 0.55 + lift, color, smoothstep(LEVEE_HEIGHT, 3.0 * LEVEE_HEIGHT, climb));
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
  } else if (vKind < 1.5) {
    // Dry fields: flat patches of colour with the grass strokes softened into them.
    color = mix(uGrassMid, grass, 0.45) * mix(uFieldLow, uFieldHigh, vShade) * light + lift;
  } else if (vKind > 7.5) {
    // A hamlet's lot (world/hamlets.ts): the bare, swept earth of its yard (8), and its garden
    // (9), rows of vegetables in dug soil. The rows run along the line, as the rice's do, so
    // they never strobe, and fade to their average where they are too narrow to draw. Round the
    // edge of either, the grass comes in, ragged with its grain.
    float grain = (grass.r + grass.g + grass.b) / 3.0;
    vec3 verge = mix(uGrassMid, grass, 0.5) * mix(uFieldLow, uFieldHigh, 0.5);
    vec3 body;
    if (vKind < 8.5) {
      body = mix(uYard[0], uYard[1], vShade) * (0.92 + 0.16 * grain);
    } else {
      float rows = vLocal.y / uGardenRowM;
      float fw = max(fwidth(rows), 1e-4);
      float d = abs(fract(rows) - 0.5) * 2.0 + 0.5 * (grain - 0.5);
      float plants = 1.0 - smoothstep(0.55 - fw, 0.55 + fw, d);
      plants = mix(plants, 0.55, smoothstep(0.35, 0.8, fw));
      body = mix(uGardenSoil * (0.85 + 0.3 * grain), mix(uGardenRow[0], uGardenRow[1], vShade) * (0.8 + 0.4 * grain), plants);
    }
    vec2 inside = min(vLocal, vSize - vLocal);
    float worn = 1.0 - smoothstep(0.05, 0.35, min(inside.x, inside.y) + 0.5 * (grain - 0.5));
    color = mix(body, verge, 0.85 * worn) * light + lift;
  } else if (vKind > 5.5) {
    // Plain grass (6): the verge the land use leaves beside the line's features (and the shore
    // beyond the coast's land reach, under the sand) and an orchard's floor, the farm tracks'
    // verge a shade apart per parcel. A paddy's raised levee
    // (7): the painted levee's grass, lit by its own faces, so the face it turns to the line
    // falls in the shadow band and draws the ridge (render/parcels.ts).
    vec3 tint = vKind < 6.5 ? mix(uGrassMid, grass, 0.5) * mix(uFieldLow, uFieldHigh, 0.3 + 0.4 * vShade) : grass * uPaddyBank;
    color = tint * light + lift;
  } else {
    // The land use's lanes, farm tracks and ditches (render/roads.ts).
    float top = step(0.5, n.y);
    float grain = (grass.r + grass.g + grass.b) / 3.0;
    vec3 base;
    if (vKind < 2.5) {
      // A lane: the crossing road's asphalt, a little uneven.
      base = uAsphalt * (0.9 + 0.25 * grain);
    } else if (vKind < 3.5) {
      // A farm track: dusty earth, a shade lighter along its crown, two worn wheel ruts, a thin
      // line of grass down the middle, and its edges worn into the verge's grass (ragged with
      // the grass's grain), so it lies in the field rather than on it. Its low sides are that
      // grass too: no light rim.
      float across = vLocal.x / max(vSize.x, 1e-3) - 0.5;
      vec3 verge = mix(uGrassMid, grass, 0.5) * mix(uFieldLow, uFieldHigh, 0.5);
      vec3 body = uTrack[1] * (0.94 + 0.12 * grain);
      body = mix(body, uTrack[2], 0.4 * band(across, 0.16));
      body = mix(body, uTrack[0], 0.45 * band(abs(across) - 0.27, 0.05));
      body = mix(body, verge, (0.6 + 0.4 * grain) * band(across, 0.035));
      float worn = smoothstep(0.36, 0.5, abs(across) + 0.06 * (grain - 0.5));
      body = mix(body, verge, 0.85 * worn);
      base = mix(verge * 0.85, body, top);
    } else if (vKind < 4.5) {
      // A ditch's concrete: its rims in the light, its walls darker.
      base = mix(uDitch[0], uDitch[1], vShade) * (0.92 + 0.16 * grain);
    } else {
      base = vec3(0.0);
    }
    if (vKind > 4.5) {
      // A ditch's water lies in its channel's shade: the sky it mirrors dimmer than a paddy's.
      vec2 slope = waterSlope(vec2(vUv.x * FIELD_TILE, -vWorld.z), uPaddyWave);
      color = 0.7 * waterShade(slope, vWorld - cameraPosition, uDitchWater * light * 0.8 + lift, uPaddyFinish, uPaddyMirror, 0.0);
    } else {
      color = base * light + lift;
    }
    // An ink line along a road's edges, about a pixel wide whatever the distance, in its own
    // darkened colour, as the outlines of the things that stand beside it.
    if (vKind < 3.5 && top > 0.5) {
      float e = min(vLocal.x, vSize.x - vLocal.x);
      color = mix(color, color * 0.55, inkLine(e));
    }
  }

  if (vKind < 1.5) {
    // Grass levees round every paddy and field, a fixed width in metres, antialiased.
    vec2 edges = min(vLocal, vSize - vLocal);
    float e = min(edges.x, edges.y);
    float aa = max(fwidth(e), 1e-4);
    float levee = 1.0 - smoothstep(uLeveeWidth - aa, uLeveeWidth + aa, e);
    vec3 bank = vKind < 0.5 ? uPaddyBank : uLevee;
    color = mix(color, grass * bank * light + lift, levee);
  }

  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * The middle band's ground: paddies (`aKind` 0) and dry fields (1) as flat strips, with
 * `aLocal` the position within the parcel and `aSize` its size (m), for the levees; the land
 * use's lanes (2), farm tracks (3), ditches' concrete (4) and water (5), upright where they stand
 * (render/roads.ts, GROUND_KIND); plain grass (6), a paddy's raised levees (7)
 * (render/parcels.ts), and a hamlet lot's yard (8) and garden (9).
 */
export function createGroundMaterial(look: Look, waves: Texture, grass: Texture): ShaderMaterial {
  const { wave, finish, mirror } = waterParams('paddy');
  const material = new ShaderMaterial({
    name: 'ground',
    defines: { FIELD_TILE: FIELD_TILE_M.toFixed(1), LEVEE_HEIGHT: LEVEE_HEIGHT_M.toFixed(2) },
    uniforms: {
      ...skyColorUniforms(look),
      ...waterUniforms(look, waves),
      uPaddyWave: { value: wave },
      uPaddyFinish: { value: finish },
      uPaddyMirror: { value: mirror },
      uMud: { value: [new Color(ALBEDO.paddyWater[0]), new Color(ALBEDO.paddyWater[1])] },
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
      uAsphalt: { value: new Color(CROSSING.asphalt) },
      uTrack: { value: LAND.track.map((c) => new Color(c)) },
      uDitch: { value: LAND.ditch.map((c) => new Color(c)) },
      uDitchWater: { value: new Color(LAND.ditchWater) },
      uYard: { value: LAND.yard.map((c) => new Color(c)) },
      uGardenSoil: { value: new Color(LAND.gardenSoil) },
      uGardenRow: { value: LAND.gardenRow.map((c) => new Color(c)) },
      uGardenRowM: { value: GARDEN_ROW_M },
    },
    vertexShader: GROUND_VERTEX,
    fragmentShader: GROUND_FRAGMENT,
  });
  // The paddies and fields receive the sun's cast shadows (render/light/shadows.ts).
  return reflectSky(look, receiveShadows(look, material));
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
  // light scattered in is the sky's in its azimuth, from the horizon's at its foot (as the
  // plain's before it) to the sky's it stands against (RIDGE_SKY_LIFT).
  vec3 color = base * (uShadowTint + uAmbient) * 1.3;
  vec3 dir = normalize(vWorld - cameraPosition);
  float foot = uFogDensity * ${RIDGE_FOOT_HAZE_M.toFixed(1)} * exp(-3.0 * max(vHeight, 0.0) / footHeight);
  float through = exp(-(fogDepth + foot));
  float lift = max(through, min(dir.y * ${(1 / AERIAL_SKY_LIFT).toFixed(4)}, ${RIDGE_SKY_LIFT.toFixed(4)}));
  color = atmosphereBlend(color, aerialSky(dot(dir.xz, uSunFlat), lift), vec3(through));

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
