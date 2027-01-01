import { Color, ShaderMaterial, Vector2, Vector3, Vector4, type IUniform, type Texture } from 'three';
import {
  AERIAL_SKY_LIFT,
  BEANS,
  DRY_CROPS,
  EDGE_LIGHT,
  POTATOES,
  CHUNK_LENGTH,
  FAR_CHUNK_SPAN,
  FIELD_TILE_M,
  FOREST_SWELL,
  FURROW_M,
  FURROW_REACH,
  FURROW_SHARE,
  FURROW_WANDER,
  GARDEN_ROW_M,
  GROUND_TILE_M,
  BALLAST_SHOULDER_M,
  BALLAST_TUFTS,
  GRASS_CREEP_M,
  LAND_SWELL,
  MIDDLE_BAND_MIN,
  LEVEE_HEIGHT_M,
  LEVEE_WIDTH_M,
  RICE,
  RIDGE_CLEAR,
  LAND_MIST,
  RAIN_MIST,
  RIDGE_FOOT_HAZE_M,
  RIDGE_HILL_ASPECT,
  RIDGE_CROWNS,
  RIDGE_WOODS,
  RIDGE_LAYERS,
  RIDGE_RELIEF,
  RIDGE_SKY_LIFT,
  RIDGE_SPUR_SPLAY,
  TRAVEL_SCREEN_X,
  WOOD_FLOOR,
  WAYSIDE_GROUND,
  WIND_WAVES,
  TRACK_RUTS,
  HILL_WOODS,
} from '../config';
import { BEAN_GREEN, LAND_FORM, PADDY_MIRROR, PADDY_ROWS, POTATO_GREEN, RICE_TONES, RIDGE_FORM, RIPE_HOLD, RIPE_TONES, SNOW_LIES, STILL_WATER, WATERS, WOODED_FORM } from '../materials';
import { ALBEDO, CROSSING, LAND, YARD_CROP } from '../palette';
import { hash01 } from '../sim/random';
import { AERIAL_GLSL, ridgeFogDepth, ridgeFootHeight } from './atmosphere/aerial';
import { atmosphereUniforms, SKY_VIEW_GLSL, type AtmosphereUniforms } from './atmosphere/luts';
import { RELIEF_LAYER } from './bakeMaps';
import { CLOUD_SHADOW_GLSL } from './light/cloudShadows';
import { SKY_LIGHT_GLSL, skyLightUniforms } from './light/ibl';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { CREEP_GLSL, RELIEF_GLSL, SLOPE_TILES_GLSL } from './relief';
import { WET_GLSL } from './rain/wet';
import { SNOW_GLSL, SNOW_LEAVES_GLSL, SNOW_OPEN_GLSL, SNOW_TRACKS_GLSL, SNOW_TUFT_GLSL } from './snow';
import { ROAD_DRY_SHADE } from './roads';
import { DRY_ROWS_GLSL, RICE_ROWS_GLSL, RICE_TUFTS, RICE_TUFTS_GLSL, riceRange, RIPE_TUFTS } from './vegetation/riceRows';
import { waveOffset, WIND_WAVES_GLSL } from './vegetation/wind';
import { EVERGREEN, LEAF_GLSL } from './vegetation/leafStands';
import { EVERGREEN_TOPS } from './vegetation/winterPictures';
import { canopyOf } from './vegetation/treePainter';
import { reflectSky, WATER_GLSL, waterParams, waterUniforms } from './water/waterShading';
import { CLOUD_WASH_DEFINE } from './water/cloudMirror';
import { landMirrorUniforms } from './water/landMirror';
import { LOOK_UNIFORMS_GLSL, LAND_RAMP_GLSL, type Look } from './toon';

// Materials of the streamed world beyond the toon family: the middle band's paddies (with their
// raised levees), fields and verge with the lanes, farm tracks and ditches between them (paddy and
// ditch water mirror the sky: render/water/waterShading.ts; they receive the sun's cast shadows),
// and the far ridges' layered silhouettes. The low sun models both (render/relief.ts). Both read
// the shared look uniforms, so a palette change reaches them, and both are seen through the
// atmosphere (render/atmosphere/aerial.ts). No outlines: terrain and far layers have none.

/**
 * The sky's colour in a world direction (unit): the painted sky's radiance, from the
 * palette's few colours, in the atmosphere's sky-view table (atmosphere/luts.ts), as the dome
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
flat varying vec3 vSky;
${SHADOW_VERTEX_GLSL}
// The ground follows the preset's sky by one define (water/waterShading.ts, WATER_ENV_DEFINE).
#if defined(SURFACE_ENV_MAP) && !defined(SKY_LIGHT_MAP)
#define SKY_LIGHT_MAP
#endif
${SKY_LIGHT_GLSL}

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
  // The embankment's grass (a shade past a parcel's) and a forest's floor lie in the sky's light
  // (light/ibl.ts), as the surfaces that stand on them do, so a shadow falls as deep on both. But
  // never in less of it than the fields beside them: a deep blue zenith (the summer day's) is so dark
  // against its horizon that shadows there would be all but black (#159).
  const vec3 up = vec3(0.0, 1.0, 0.0); // palette-guard: not a colour
  const vec3 luma = vec3(0.2126, 0.7152, 0.0722); // palette-guard: not a colour
  vec3 sky = skyLight(up);
  vSky = aKind > 9.5 || aShade > 1.0 ? sky / clamp(dot(sky, luma), 0.01, 1.0) : vec3(1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const GROUND_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec4 uPaddyWave;
uniform vec4 uPaddyFinish;
// Low's own mirror, and the one with the clouds in it (materials.ts, PADDY_MIRROR).
uniform vec4 uPaddyMirrors[2];
#ifdef SURFACE_ENV_MAP
#define uPaddyMirror uPaddyMirrors[1]
#else
#define uPaddyMirror uPaddyMirrors[0]
#endif
uniform vec3 uMud[2];
uniform sampler2D uGrass;
// The hour's land (render/toon.ts): the grass's tint and middle tone, the dry fields' two tints and
// the levees', the rice's three greens.
uniform vec3 uGrassTint;
uniform vec3 uGrassMid;
uniform vec3 uFieldTint[3];
uniform vec3 uRice[3];
uniform float uLeveeWidth;
uniform float uRiceRange;
uniform vec3 uAsphalt;
uniform vec3 uTrack[3];
uniform vec3 uDitch[2];
uniform vec3 uDitchWater;
uniform vec3 uYard[2];
uniform vec3 uGardenSoil;
uniform vec3 uGardenRow[2];
uniform vec3 uHimawari;
uniform float uGardenRowM;
uniform vec3 uFieldSoil;
uniform vec3 uStubble;
uniform vec3 uForest[2];
// The railway's verge: its two tints, green and dry, and its ballast.
uniform vec3 uVergeTint[2];
uniform vec3 uBallast[2];
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vSize;
varying float vKind;
varying float vShade;
varying vec3 vNormalW;
varying vec3 vWorld;
flat varying vec3 vSky;
${LAND_RAMP_GLSL}
${AERIAL_GLSL}
${SKY_COLOR_GLSL}
${WATER_GLSL}
${RELIEF_GLSL}
${CREEP_GLSL}
${RICE_ROWS_GLSL}
${DRY_ROWS_GLSL}
${WIND_WAVES_GLSL}
${SHADOW_FRAGMENT_GLSL}
${WET_GLSL}
${SNOW_GLSL}
${SNOW_TRACKS_GLSL}
${SNOW_TUFT_GLSL}
${SNOW_OPEN_GLSL}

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

// How bare a farm track is at a place across it (-0.5 to 0.5) and along it (m): two wheel ruts of trodden earth, their edges eaten
// into by the grass between them and beside them, here more and there less (grain: the grass's own, 0 to 1). Their
// width is no less than two pixels' of so narrow a thing, so that far off they pale into the grass and never crawl.
float trackEarth(float across, float along, float grain) {
  float side = across < 0.0 ? 0.0 : 2.1;
  float wander = 0.016 * sin(0.8 * along + side) + 0.013 * sin(2.3 * along + 2.0 * side) + 0.01 * sin(5.9 * along - side);
  float aa = max(fwidth(across), 0.012);
  float off = abs(abs(across) - TRACK_RUT - 0.4 * wander);
  float wide = TRACK_RUT_HALF + wander + 0.16 * (grain - 0.42);
  return (1.0 - smoothstep(wide - aa, wide + aa, off)) * min(1.0, 0.24 / max(aa, 0.012));
}

// The verge's own ground (world/verge.ts, #196) before light: grass nobody sows, in broad patches of green and of straw, drier where the
// stretch is (dry), at uv in the near band's smaller tiles, out0 m from the line; swell is its patches'.
vec3 vergeGround(vec3 grass, vec2 uv, vec2 clumps, float swell, float dry0, float out0) {
  float dry = smoothstep(0.55, 1.35, 0.5 + 0.8 * dry0 + 0.9 * (swell - 1.0) + 0.12 * clumps.x);
  vec3 color = mix(uGrassMid, grass, 0.75) * mix(uFieldTint[0], uFieldTint[2], 0.2 + 0.5 * dry) * mix(uVergeTint[0], uVergeTint[1], dry);
  // Under what grows wild on it (world/wayside.ts) it lies in their shade, and here and there bare; not along the land's edge, where it runs into the land's own grass.
  float under = 1.0 - smoothstep(MIDDLE_FROM - 2.4, MIDDLE_FROM - 0.5, out0 + 0.8 * (swell - 1.0) + 5.0 * (grass.g - uGrassMid.g));
  float bare = under * smoothstep(BARE_FROM, BARE_TO, textureLod(uGrass, uv * vec2(0.23, 0.46) + 0.77, 0.0).g / uGrassMid.g * uGrassTint.g + 0.1 * clumps.y + 1.6 * (grass.g - uGrassMid.g));
  return mix(color * mix(1.0, UNDERGROWTH_SHADE, under), mix(uTrack[0], color, 0.3) * (0.42 + 0.4 * grass.g / uGrassMid.g * uGrassTint.g), 0.8 * bare);
}
// Its patches (texels some 0.1 m wide, so never smaller than a pixel: read without filtering down).
float vergeSwell(vec2 uv) {
  return textureLod(uGrass, uv * vec2(0.14, 0.2) + 0.31, 0.0).g / uGrassMid.g * uGrassTint.g;
}

// How well rows r (in rows) show: 1 close by, 0 where they are too narrow to draw.
float rowsSeen(float r) {
  return 1.0 - smoothstep(0.1, 0.4, fwidth(r));
}

#ifdef SURFACE_ENV_MAP
// The rice's lines on a paddy's water, 0–1: \`row\` its place among them (in rows, a line at each half),
// \`wide\` a line's width (in rows). Soft, and broken into tufts, each a little stronger or weaker
// than the next, so that no line is a stripe; its average where they are too narrow to draw.
float riceLines(float row, float out0, float wide) {
  float aa = fwidth(row);
  float k = floor(row);
  float tuft = out0 * 1.6 + fract(k * 0.618) * 7.0;
  float strength = 0.35 + 0.65 * fract(sin(k * 12.9898 + floor(tuft) * 78.233) * 43758.5453);
  float body = 1.0 - smoothstep(0.15, 0.5, abs(fract(tuft) - 0.5));
  float along = mix(strength * body, 0.4, smoothstep(0.3, 0.8, 1.6 * fwidth(out0)));
  float line = 1.0 - smoothstep(0.2 * wide, 0.8 * wide + aa, abs(fract(row) - 0.5));
  return mix(line * along, 0.4 * wide, smoothstep(0.12, 0.45, aa));
}
#else
${RICE_TUFTS_GLSL}
#endif

// What the wind's waves (vegetation/wind.ts) make of a dry crop's colour, \`share\` of the rice's.
vec3 waved(vec3 leaf, float share) {
  return windPale(leaf, windWave(vec2(vUv.x * FIELD_TILE, -vWorld.z)), share);
}

// The slope (−1…1, rising out from the line) of ridges along the line, their crests at whole r.
float rowSlope(float r) {
  return -sin(6.2831853 * r);
}

// A place out from the line in a garden bed, in rows: as many whole ones as it is deep for, each one's middle at a half.
float gardenRow() {
  return vLocal.y / vSize.y * max(floor(vSize.y / uGardenRowM + 0.3), 1.0);
}

// How far the surface leans to the sun here (render/relief.ts): its form, by what it is.
// clumps is its tussocks' or clods' slope, rows its place among a field's furrows (in rows) and
// seen how well they show.
float groundForm(vec2 clumps, float rows, float seen) {
  if (vKind < 1.5) {
    // A dry field's furrows and clods, and the bank of the levee round it, highest at its edge.
    vec2 toEdge = min(vLocal, vSize - vLocal);
    float e = min(toEdge.x, toEdge.y);
    vec2 bank = toEdge.x < toEdge.y ? vec2(vLocal.x < toEdge.x + 0.01 ? -1.0 : 1.0, 0.0) : vec2(0.0, vLocal.y < toEdge.y + 0.01 ? -1.0 : 1.0);
    return e < uLeveeWidth
      ? FORM_LEVEE * landForm(bank) * smoothstep(0.0, 0.5, e / uLeveeWidth) + 0.5 * FORM_GRASS * landForm(clumps)
      : FORM_FURROW * seen * landForm(vec2(0.0, rowSlope(rows))) + FORM_SOIL * landForm(clumps);
  }
  if (vKind < 3.5) {
    // A farm track: worn into two ruts either side of its crown. vShade says which way it runs.
    float across = vLocal.x / max(vSize.x, 1e-3) - 0.5;
    float rut = (abs(across) - TRACK_RUT) / 0.1;
    float slope = sign(across) * (2.3 * rut * exp(-rut * rut) - 0.6 * smoothstep(0.0, 0.1, abs(across)) * (1.0 - smoothstep(0.1, TRACK_RUT, abs(across))));
    return FORM_TRACK * landForm(vShade < 0.5 ? vec2(slope, 0.0) : vec2(0.0, slope)) + 0.5 * FORM_SOIL * landForm(clumps);
  }
  if (vKind < 6.5) return FORM_GRASS * landForm(clumps);
  if (vKind < 7.5) {
    // A paddy's levee: rounded over its width (parcels.ts: its place across, its other side 0).
    // Level at its feet, so it rises out of the grass before it without an edge. Held to
    // its sides: far off a pixel's centre may lie well outside so thin a strip.
    vec2 over = clamp(vec2(vSize.x > 0.0 ? vLocal.x / vSize.x : 0.0, vSize.y > 0.0 ? vLocal.y / vSize.y : 0.0), 0.0, 1.0);
    return FORM_LEVEE * landForm(sin(6.2831853 * over)) + 0.5 * FORM_GRASS * landForm(clumps);
  }
  // A forest's floor.
  return FORM_GRASS * landForm(clumps);
}

void main() {
  // The ramp of N·L, down to the shadow band in the sun's cast shadow. The fields' normal is straight
  // up, so there N·L is the sun's height. Their relief leans the light either side of that level,
  // the sun's where it falls and the sky's everywhere.
  vec3 n = normalize(vNormalW);
  // A farm track's sides are no more than a step in the grass, and lie in its light: no line runs along it.
  if (vKind > 2.5 && vKind < 3.5) n = vec3(0.0, 1.0, 0.0); // palette-guard: not a colour
  float sunLit = sunShadow();
  // Only land turned up has it: not water, a lane, concrete, a swept yard, or a side that stands
  // upright.
  // So has a paddy in the seasons it lies dry.
  bool dry = vKind < 0.5 && uFieldSeason.z < 0.5;
  bool land = n.y > 0.5 && (dry || (vKind > 0.5 && vKind < 1.5) || (vKind > 2.5 && vKind < 3.5) || (vKind > 5.5 && vKind < 7.5) || vKind > 9.5);
  float form = 0.0;
  float furrow = 0.0;
  float seen = 0.0;
  float stubble = 0.4;
  vec2 clumps = vec2(0.0);
  if (land) {
    // The embankment's grass lies in the near band's smaller tiles.
    vec2 place = vec2(vUv.x * (vKind < 9.5 && vShade > 1.0 ? GROUND_TILE : FIELD_TILE), -vWorld.z);
    #ifdef SURFACE_ENV_MAP
      clumps = landClumps(place, vKind > 9.5 ? FOREST_SWELL : 1.0);
      if (vKind < 1.5) {
        // A dry field lies in broad patches, and its furrows, where it has any, wander with them
        // and its clods, come and go, and run out before its middle.
        vec2 patches = landClumps(place, LAND_SWELL);
        stubble = stubbleCover(patches);
        furrow = vLocal.y / FURROW;
        seen = dry ? 0.0 : (1.0 - min(rowCrop(vShade) + sunflowerField(vShade) + fallowField(vShade), 1.0)) * rowsSeen(furrow) * step(fract(vShade * 7.0), FURROW_SHARE)
          * smoothstep(-0.5, 0.4, patches.y) * (1.0 - smoothstep(0.1, FURROW_REACH, vLocal.y / vSize.y));
        furrow += dot(FURROW_WANDER, vec2(clumps.y, patches.x));
      }
    #else
      // Low has the clumps of a forest's floor alone, whose litter they lay.
      if (vKind > 9.5) clumps = landClumps(place, FOREST_SWELL);
    #endif
    form = groundForm(clumps, furrow, seen);
  } else if (vKind > 8.5) {
    // A garden bed's rows are banked up under their plants.
    float rows = gardenRow() - 0.5;
    if (vShade < 0.0) form = FORM_FURROW * rowsSeen(rows) * landForm(vec2(0.0, rowSlope(rows)));
  }
  // What of it stands out of the snow in winter (0–1): stubble, a garden's greens.
  float stands0 = 0.0;
  float level = clamp((rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0)) + form) * sunLit, 0.0, 1.0);
  // Along the railway the verge's grass has grown in under the first trees, in tongues ragged with its
  // grain, in the near band's smaller tiles as it is there: neither ends on a line.
  float grown = 0.0;
  vec3 turf = vec3(0.0);
  if (vKind > 9.5 && -vWorld.z < MIDDLE_FROM + CREEP_M) {
    turf = texture2D(uGrass, vUv * (FIELD_TILE / GROUND_TILE)).rgb * uGrassTint;
    float reach = CREEP_M * (0.1 + 0.85 * creep(vUv.x * FIELD_TILE));
    grown = 1.0 - smoothstep(-0.35, 0.35, -vWorld.z - MIDDLE_FROM - reach + 4.0 * (turf.g - uGrassMid.g) + 0.8 * clumps.y);
  }
  // Under the trees the sun comes in low between the trunks and lies in pools on the drifts.
  // In a bright wood (vShade a half) it comes down through the leaves, in dapples with edges of their own, the more the stronger it is (#351).
  float dapple = 0.0;
  if (vKind > 9.5) {
    if (abs(vShade - 0.5) < 0.1) {
      dapple = (1.0 - grown) * smoothstep(0.04, 0.12, 0.6 * clumps.x * clumps.y + 0.35 * clumps.x + 1.6 * (texture2D(uGrass, vUv * 0.61 + 0.2).g / uGrassMid.g * uGrassTint.g - 1.0));
      level *= mix(DAPPLE_SHADE, 1.0, grown);
    }
    level = mix(level, 1.0, max((1.0 - grown) * FORM_POOLS * smoothstep(0.15, 0.6, clumps.x), DAPPLES * min(uSunColor.g, 1.0) * dapple));
  }
  vec3 light = (mix(uShadowTint * vSky, uSunColor, level) + uAmbient * vSky) * (1.0 + FORM_TONE * form);
  // A low sun's long shadows lie deep over the open land, as on the grass that stands in it.
  if (vKind < 9.5) light *= 1.0 - uEdgeLight * ${EDGE_LIGHT.landShade.toFixed(2)} * (1.0 - sunLit);
  vec3 lift = (1.0 - level) * uShadowLift * uShadowTint * vSky;
  vec3 grass = texture2D(uGrass, vUv).rgb * uGrassTint;

  vec3 color;
  // How much of it is the verge's ballast.
  float ballast = 0.0;
  vec3 ray = vWorld - cameraPosition;
  vec2 slope = vec2(0.0);
  bool ditch = vKind > 4.5 && vKind < 5.5;
  // How high a wave of the wind stands over a paddy here.
  float wave = vKind < 0.5 ? windWave(vec2(vUv.x * FIELD_TILE, -vWorld.z)) : 0.0;
  if ((vKind < 0.5 && !dry) || ditch) {
    // The water of a paddy and of a ditch, in one: each call of waterShade written out is compiled whole again.
    // A paddy's: mud close by, and more and more of the sky with distance.
    slope = waterSlope(vec2(vUv.x * FIELD_TILE, -vWorld.z), uPaddyWave);
    vec3 body = mix(uMud[0], uMud[1], 0.5 * vShade) * light + lift;
    if (ditch) {
      body = uDitchWater * light * 0.8 + lift;
    } else {
      // A breath of wind runs over it now and then, where the crops' waves (vegetation/wind.ts) stand highest.
      ruffled = smoothstep(RUFFLES.x, RUFFLES.y, wave);
      slope *= 1.0 + 2.0 * ruffled;
    }
    color = waterShade(slope, ray, body, uPaddyFinish, uPaddyMirror, ditch ? 0.0 : sunLit);
    // A ditch's lies in its channel's shade: the sky it mirrors dimmer than a paddy's.
    if (ditch) color *= 0.7;
    // A low sun's long shadows go on across the water, which mirrors on in them: less deep than on the land either side, and no more
    // than there where a cloud has the sun already. A sunlit cloud mirrored in them goes over to the shade's cool, where it would be a dull
    // khaki, while the sky's blue only darkens. A thin pole's is left out: on the grass it is lost among the blades, on a mirror a row of dashes.
    else if (uEdgeLight > 0.0) {
      vec3 cool = uShadowTint / max(uSunColor, vec3(1e-3)); // palette-guard: not a colour
      cool /= max(cool.r, max(cool.g, cool.b));
      cool = mix(vec3(dot(cool, vec3(0.2126, 0.7152, 0.0722))), cool, smoothstep(0.3, 0.6, color.r / (color.r + color.b + 1e-3))); // palette-guard: not a colour
      color *= mix(vec3(1.0), cool, uEdgeLight * ${EDGE_LIGHT.waterShade.toFixed(2)} * sunTaken(${EDGE_LIGHT.waterThinM.toFixed(2)} * normalize(vec3(-uSunDir.z, 0.0, uSunDir.x))));
    }
    if (uRain > 0.0) color *= 1.0 + WET_RING * rainRings(linePlace(vWorld));
  }
  if (dry) {
    // A paddy in a season without water (#362). A pixel's width there: the window never turns, so what lies side by side on the screen lies as far off.
    float px = length(dFdx(vWorld.xz));
    // The world is drawn mirrored: along the line is -x.
    vec2 eye = vec2(-ray.x, -ray.z);
    if (riceGrowth(vShade) == 0.0) {
      // Cut: bare earth, here and there some of the straw trodden into it, and the stubble in the rows the rice stood in.
      float grain = grass.g - uGrassMid.g;
      vec3 soil = mix(mix(uFieldSoil, uGardenSoil, 0.5) * (1.0 + 0.6 * grain), uStubble, clamp(0.1 + 0.15 * stubble + 0.6 * grain, 0.0, 0.3));
      vec2 straw = riceStubble(vLocal, eye, -ray.y, vShade, px);
      color = mix(soil * (1.0 - 0.25 * straw.x), uStubble * straw.y, straw.x) * light + lift;
      stands0 = straw.x;
    } else {
      float tone = riceTone(vShade);
      vec3 gold = mix(RIPE_DEEP, RIPE_LIT, tone);
      // It keeps its own gold under a blue moon and an orange sun.
      vec3 held = mix(light, vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), RIPE_HOLD); // palette-guard: not a colour
      float ears = RIPE_EVEN;
      #ifndef SURFACE_ENV_MAP
        // Low has no blades: the whole of it is painted.
        ears = ripeRice(vLocal, -vWorld.z, vSize, eye, -ray.y, px);
      #endif
      vec3 rice = ears < 0.5 ? mix(uRice[0], uRice[1], 2.0 * ears) : mix(uRice[1], uRice[2], 2.0 * ears - 1.0);
      rice = windPale(rice * gold, wave, riceSway(1.0));
      #ifdef SURFACE_ENV_MAP
        // As far out as the preset grows blades, it is the shade between their stems.
        rice = mix(0.6 * uRice[0] * gold, rice, smoothstep(0.75 * uRiceRange, uRiceRange, -vWorld.z));
      #endif
      color = rice * held + lift;
    }
  } else if (vKind < 0.5) {
    // The far levee and its grass, mirrored in the strip of water before them: where the
    // mirrored ray meets the levee, how high up it.
    float climb = (vSize.y - vLocal.y - uLeveeWidth) * (0.4 * slope.y + ray.y / min(ray.z, -1.0));
    color = mix(grass * uFieldTint[0] * light * 0.55 + lift, color, smoothstep(LEVEE_HEIGHT, 3.0 * LEVEE_HEIGHT, climb));
    // RICE_ROWS_BEGIN
    // The rice in the field's rows (render/vegetation/riceRows.ts), where it is planted yet.
    float growth = riceGrowth(vShade);
    // Younger than any of summer's, a tuft is lower and thinner yet.
    float stands = min(growth, ROWS_LOW * growth - 0.1 * (ROWS_LOW - 1.0));
    vec4 rows = max(mix(ROWS_YOUNG, ROWS_FULL, stands), 0.0);
    #ifdef SURFACE_ENV_MAP
      float row = (vLocal.x - riceOffset(vLocal.y, vShade)) / RICE_ROW;
      float lines = riceLines(row, vLocal.y, rows.x);
      if (riceAlong(vShade)) {
        // Rows along the line, and what stands in the water before each: its own plants, drawn out towards the eye.
        row = (vLocal.y - riceAlongLean(vShade) * vLocal.x) / RICE_ALONG_ROW;
        lines = max(riceLines(row, vLocal.x, rows.x), 0.6 * riceLines(row + 0.22, vLocal.x, 0.5));
      }
    #endif
    float planted = step(1e-3, growth);
    #ifndef SURFACE_ENV_MAP
      // A pixel's width there: the window never turns, so what lies side by side on the screen lies as far off.
      float px = length(dFdx(vWorld.xz));
      // On Low nothing is asked of a field still open water.
      if (planted > 0.0)
    #endif
    {
      vec3 rice = windPale(mix(uRice[0], uRice[2], 0.3 + 0.4 * vShade) * mix(RICE_DEEP, RICE_LIT, riceTone(vShade)), wave, growth) * light + lift;
      #ifdef SURFACE_ENV_MAP
        // Blades stand here as far out as the preset grows them, and in a full one little water
        // shows between their feet; past them the field is painted, a full one all but closed.
        float past = smoothstep(0.75 * uRiceRange, uRiceRange, -vWorld.z);
        color = mix(color, 0.5 * rice, (1.0 - past) * planted * ROWS_MIRRORED * lines);
        color = mix(color, 0.6 * rice, (1.0 - past) * ROWS_SHADE * smoothstep(0.4, 1.0, growth) * mix(lines, 1.0, 0.7));
        float closed = planted * past * mix(ROWS_YOUNG.y + lines, ROWS_FULL.y, growth);
      #else
        // Low has no blades: tufts painted as they would stand there close by (vegetation/riceRows.ts), and then only a breath of green.
        float lines = 0.4 * rows.x * (1.0 - smoothstep(ROWS_FADE.x, ROWS_FADE.y, -vWorld.z));
        float drawn = planted * (1.0 - smoothstep(TUFTS_FAR.x, TUFTS_FAR.y, -vWorld.z)) * (1.0 - smoothstep(TUFTS_THIN.x, TUFTS_THIN.y, px / mix(TUFTS_TALL.x, TUFTS_TALL.y, stands)));
        if (drawn > 0.0) {
          // The world is drawn mirrored: along the line is -x.
          vec2 tufts = riceTufts(vLocal, vSize, vec2(-ray.x, -ray.z), -ray.y, vShade, stands, px, 0.6 * slope.x);
          lines = mix(lines, tufts.x, drawn);
          rice = mix(rice, mix(0.6 * uRice[0] * light + lift, 1.12 * rice, tufts.y), tufts.x * drawn);
        }
        float closed = planted * (rows.z + rows.w * lines);
      #endif
      // No more than the whole of a row (Low’s strongest add up to more): over light water the rest would leave it black (#322).
      closed = min(closed, 1.0);
      color = mix(color, rice, closed);
      gapTakes = mix(gapTakes, 1.0, closed);
    }
    // RICE_ROWS_END
  } else if (vKind < 1.5) {
    // Dry fields: flat colours with the grass strokes softened into them, in broad patches of
    // stubble and bare earth, and in some, close by, the furrows they were ploughed in: a little
    // more straw on the ridges, more soil between them.
    float ridge = 0.35 * seen * cos(6.2831853 * furrow) + 0.5 * (grass.g - uGrassMid.g);
    vec3 field = mix(uGrassMid, grass, 0.45) * mix(uFieldTint[0], uFieldTint[1], vShade);
    field = mix(field, mix(uFieldSoil, uStubble, clamp(stubble + ridge, 0.0, 1.0)), 0.2 + 0.25 * vShade);
    field = waved(field, WAVE_GRASS);
    float crop = rowCrop(vShade);
    bool fallow = fallowField(vShade) > 0.5;
    if (crop > 0.5 || fallow) {
      // Under soybeans (#223) or sweet potatoes (#238): their rows as the rice's run, dug soil between them close by. Where
      // blades stand on it (as far out as the preset grows them) it is what shows between their stems.
      bool potatoes = crop > 1.5;
      float wide = potatoes ? POTATOES_WIDE : BEANS_WIDE;
      vec2 close = potatoes ? POTATOES_CLOSE : BEANS_CLOSE;
      float row = (vLocal.x - riceOffset(vLocal.y, vShade)) / RICE_ROW;
      float aa = fwidth(row);
      float ragged = 0.6 * (grass.g - uGrassMid.g) + 0.03 * sin(9.0 * vLocal.y + 5.0 * floor(row));
      float line = 1.0 - smoothstep(0.5 * wide - 0.1, 0.5 * wide + 0.06 + aa, abs(fract(row) - 0.5) - ragged);
      line = mix(line, wide, smoothstep(0.25, 0.7, aa));
      float cover = mix(line, 1.0, 0.85 * smoothstep(close.x, close.y, -vWorld.z));
      vec3 leaves = waved(mix(uRice[0], uRice[1], 0.35 + 0.3 * vShade + 0.8 * (grass.g - uGrassMid.g)) * (potatoes ? POTATO_GREEN : BEAN_GREEN) * 1.25, WAVE_BEANS);
      #ifdef SURFACE_ENV_MAP
        leaves *= mix(0.6, 1.0, smoothstep(0.75 * uRiceRange, uRiceRange, -vWorld.z));
      #endif
      vec3 dug = mix(uGardenSoil, uFieldSoil, 0.3) * (0.7 + 0.6 * grass.g / max(uGrassMid.g, 1e-3) * 0.5);
      // Out of season its rows are bare ridges, drier than the earth between them.
      if (fallow) {
        leaves = mix(1.25 * dug, uStubble, 0.15);
        cover = line;
      }
      field = mix(dug, leaves, cover);
    } else if (sunflowerField(vShade) > 0.5) {
      // Under sunflowers (#238): the shade between their stalks, and far off, where none stand, their heads in a broken gold.
      float gold = smoothstep(SUNFLOWERS_TO, SUNFLOWERS_TO + 12.0, -vWorld.z) * smoothstep(-0.02, 0.07, grass.g - uGrassMid.g);
      field = mix(uRice[0] * BEAN_GREEN * (0.75 + 0.4 * grass.g / max(uGrassMid.g, 1e-3)), uHimawari, 0.75 * gold);
    }
    color = field * light + lift;
  } else if (vKind > 9.5) {
    // The floor of a forest or a grove (10): moss and fern, with drifts of leaf litter.
    float grain = (grass.r + grass.g + grass.b) / 3.0;
    float litter = smoothstep(-0.35, 0.45, clumps.y + 1.6 * (grain - 0.4));
    vec3 floor0 = mix(uForest[0], uForest[1], litter) * (0.7 + 0.7 * grain);
    // A bright wood's is moss and seedlings in green shade, the litter seen for the most part where the light falls on it.
    if (abs(vShade - 0.5) < 0.1) floor0 = mix(floor0, mix(uGrassMid, grass, 0.7) * uFieldTint[1] * MOSS, 0.85 - 0.25 * litter - 0.5 * dapple);
    color = mix(floor0, mix(uGrassMid, turf, 0.7) * uFieldTint[1], grown) * light + lift;
    // Under bamboo it is green with what the light through the leaves lets grow, over straw-coloured litter.
    float grove = step(0.7, vShade) * step(vShade, 0.8);
    color = mix(color, mix(uGrassMid, grass, 0.6) * uFieldTint[1] * (light + 0.25 * uSunColor) + lift, grove * (1.0 - grown) * mix(0.7, 0.15, litter));
    // In under the trees of a wood that closes (world/woods.ts) it goes dark, before the wall of them.
    color *= mix(1.0, WOOD_FLOOR_LEFT, step(0.9, vShade) * smoothstep(WOOD_FLOOR_FROM, WOOD_FLOOR_TO, -vWorld.z));
  } else if (vKind > 7.5) {
    // A hamlet's lot (world/hamlets.ts): the bare, swept earth of its yard (8), and the trodden ground of its garden (9).
    // Over them, as quads of their own with a shade below 0 (render/parcels.ts, writeYardGround), the way worn
    // from the gate to the door, and the garden's beds (#350). Along the feet of the walls the grass comes in, ragged.
    float grain = (grass.r + grass.g + grass.b) / 3.0;
    vec3 verge = mix(uGrassMid, grass, 0.6) * mix(uFieldTint[0], uFieldTint[1], 0.5);
    float swell = vergeSwell(vUv * (FIELD_TILE / GROUND_TILE) * 1.3);
    vec2 inside = min(vLocal, vSize - vLocal);
    float edge = min(inside.x, inside.y);
    // What is trodden between a garden's beds: the yard's earth and the soil carried out on it.
    vec3 ground = mix(uYard[0], uGardenSoil, 0.16) * (0.9 + 0.2 * grain);
    vec3 body;
    if (vKind < 8.5) {
      bool way = vShade < 0.0;
      bool stones = vShade < -2.5;
      float shade = way ? -vShade - (stones ? 3.0 : 1.0) : vShade;
      body = mix(uYard[0], uYard[1], shade) * (0.9 + 0.16 * grain) * (1.0 + 0.22 * clamp(swell - 1.0, -0.6, 0.6));
      // Here and there, where nobody walks, a little grass.
      if (!way) body = mix(body, verge, 0.75 * smoothstep(0.02, 0.16, swell - 1.3 + 0.8 * (grain - 0.42)));
      if (way) {
        // Worn pale down its middle and dark along its sides, where the swept earth has been kicked up.
        float across = abs(vLocal.x / vSize.x - 0.5) * 2.0 + 0.5 * (grain - 0.42) + 0.3 * (swell - 1.0);
        float aa = max(fwidth(across), 0.06);
        body *= mix(1.0, 0.9, 1.0 - smoothstep(0.84 - aa, 0.84 + aa, across));
        body = mix(body, uYard[1] * (1.14 + 0.1 * grain), 1.0 - smoothstep(0.56 - aa, 0.56 + aa, across));
        if (stones) {
          // Flat stones a step apart, each its own, set out of line.
          float step_ = (vSize.y - vLocal.y) / STEP_M;
          float n = floor(step_);
          float roll = fract(sin(n * 12.9898 + vSize.y) * 43758.5453);
          vec2 at = vec2(vLocal.x - 0.5 * vSize.x - 0.24 * (roll - 0.5), (fract(step_) - 0.5) * STEP_M) / (STONE_M * (0.85 + 0.3 * fract(7.0 * roll)));
          float d = length(at * at);
          float soft = clamp(1.5 * fwidth(d), 0.05, 0.8);
          float far = 1.0 - smoothstep(0.5, 1.1, fwidth(step_));
          float set_ = step(n, 6.5) * far;
          body = mix(body, 0.55 * uYard[0], set_ * (1.0 - smoothstep(1.7 - soft, 1.7 + soft, d)));
          body = mix(body, uDitch[1] * (1.18 + 0.25 * (grain - 0.4) + 0.1 * roll), set_ * (1.0 - smoothstep(1.0 - soft, 1.0 + soft, d)));
        }
      }
    } else {
      // Between the beds a little grass, where nobody walks.
      body = mix(ground, verge, 0.55 * smoothstep(0.0, 0.3, swell - 1.16 + 0.35 * (grain - 0.42)) * step(0.0, vShade));
      if (vShade < 0.0) {
        bool bare = vShade < -2.5;
        float rows = gardenRow();
        float fw = max(fwidth(rows), 1e-4);
        float seenRow = 1.0 - smoothstep(0.35, 0.8, fw);
        // 0 down the middle of a row, 1 between two.
        float off = abs(fract(rows) - 0.5) * 2.0;
        vec3 soil = uGardenSoil * (0.78 + 0.36 * grain) * mix(1.0, 1.2 - 0.48 * smoothstep(0.45, 0.95, off), seenRow);
        // Plant by plant along the row, each round, with the earth between them.
        float plant = vLocal.x / 0.62;
        float gap = abs(fract(plant + 0.37 * floor(rows)) - 0.5) * 2.0;
        float clump = mix(off * off + 0.5 * gap * gap, off * off + 0.17, smoothstep(0.3, 0.9, fwidth(plant))) + 0.9 * (grain - 0.42);
        float leaves = bare ? 0.0 : mix(0.5, 1.0 - smoothstep(0.4 - fw, 0.4 + fw, clump), seenRow);
        vec3 green = mix(uGardenRow[0], uGardenRow[1], clamp(-1.0 - vShade, 0.0, 1.0)) * (0.72 + 0.55 * grain);
        soil = mix(soil, green, leaves);
        stands0 = leaves;
        // Its near side stands in its own shade: a bed is dug a hand high.
        soil *= 1.0 - 0.34 * (1.0 - smoothstep(0.1, 0.24, vLocal.y + 0.2 * (grain - 0.42)));
        float reach = edge + 0.28 * (grain - 0.42) + 0.06 * sin(3.1 * vLocal.x + 5.0 * vShade);
        float ea = max(fwidth(edge), 0.02);
        body = mix(body, soil, smoothstep(0.07 - ea, 0.07 + ea, reach));
      }
    }
    // The grass along the walls: a hand's breadth here, a step there.
    float fringe = vShade < 0.0 ? 0.0 : 1.0 - smoothstep(-0.1, 0.16, edge - 0.02 - 1.7 * clamp(swell - 0.9, 0.0, 0.5) + 0.6 * (grain - 0.42));
    color = mix(body, mix(verge, ground, 0.22), 0.88 * fringe) * light + lift;
  } else if (vKind > 5.5 && vShade > 1.0) {
    // The railway's verge (vergeGround), and along the line's side of it a shoulder of ballast that
    // the grass has crept back over in tongues. vLocal has how much of that, and how dry the stretch is.
    float out0 = -vWorld.z;
    float swell = vergeSwell(vUv);
    color = vergeGround(grass, vUv, clumps, swell, vLocal.y, out0);
    // The shoulder, worked out only as far out as it can come.
    if (vLocal.x > 0.002 && out0 < VERGE_FROM + 2.2 + 1.3 * BALLAST_M * vLocal.x) {
      float reach = VERGE_FROM + BALLAST_M * vLocal.x * (0.55 + 0.75 * creep(vUv.x * GROUND_TILE)) - 1.6 * (1.0 - smoothstep(0.0, 0.15, vLocal.x));
      ballast = 1.0 - smoothstep(-0.3, 0.3, out0 - reach + 5.0 * (grass.g - uGrassMid.g) + 0.5 * (swell - 1.0));
      float stone = texture2D(uGrass, vUv * vec2(1.5, 2.6) + 0.13).g / uGrassMid.g * uGrassTint.g;
      // It darkens more than the grass as the light goes, or the train's own windows and the lamps would burn it out.
      float day = dot(uSunColor + uAmbient, vec3(0.2126, 0.7152, 0.0722)); // palette-guard: not a colour
      vec3 stones = mix(uBallast[0], uBallast[1], clamp(0.5 * stone + 0.1, 0.0, 1.0)) * mix(0.4, 1.0, min(2.2 * day, 1.0));
      // Low grass has come up through it in patches, the closer the farther out from the track, each in a little shade of its own.
      float tuft = textureLod(uGrass, vUv * TUFTS_AT + 0.57, 0.0).g / uGrassMid.g * uGrassTint.g - 1.0 + 1.1 * (grass.g - uGrassMid.g) - mix(TUFTS_LEAST.x, TUFTS_LEAST.y, smoothstep(TUFTS_FROM, TUFTS_TO, out0));
      stones = mix(stones, 0.72 * stones, smoothstep(-0.16, 0.0, tuft));
      stones = mix(stones, 0.92 * color, smoothstep(0.0, 0.06, tuft));
      color = mix(color, stones, ballast);
      // In the rain the tufts darken as grass does, and don't shine as the stones round them.
      ballast *= 1.0 - smoothstep(0.0, 0.06, tuft);
    }
    color = color * light + lift;
  } else if (vKind > 5.5) {
    // Plain grass (6): the verge the land use leaves beside the line's features (and the shore
    // beyond the coast's land reach, under the sand) and an orchard's floor, the farm tracks'
    // verge a shade apart per parcel. A paddy's raised levee
    // (7): the same grass, shaded as it rounds over (groundForm).
    // Its foot is still the verge before it, worn in raggedly with the grain.
    vec3 bank = mix(uFieldTint[0], uFieldTint[1], vKind < 6.5 ? 0.3 + 0.4 * vShade : 0.8);
    if (vKind > 6.5) bank = mix(bank, uFieldTint[0], vSize.y > 0.0 ? smoothstep(0.05, 0.4, vLocal.y + 1.2 * (grass.g - uGrassMid.g)) : 1.0);
    vec3 tint = mix(uGrassMid, grass, 0.7) * bank;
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
      // A farm track (#302): the field's own grass, and in it two ruts of pale trodden earth, the tread of
      // wheels darker down their middles, dug earth showing where the grass gives out. The grass between them is a
      // hand high and stands in the light; beside them it runs on into the verge's, so the track lies in
      // the field rather than on it, with no edge of its own.
      float across = vLocal.x / max(vSize.x, 1e-3) - 0.5;
      vec3 verge = mix(uGrassMid, grass, 0.5) * mix(uFieldTint[0], uFieldTint[1], 0.5);
      vec3 middle = mix(verge, uGrassMid * uFieldTint[1] * 1.12, 0.7 * band(across, 0.09));
      // Where it comes in over the railway's verge, that is what it is worn into (vShade has how dry it is there), up to the very ruts.
      float out0 = -vWorld.z;
      if (vShade < 0.5 && out0 < MIDDLE_FROM + 2.0) {
        vec2 uv = vUv * (FIELD_TILE / GROUND_TILE);
        vec3 near = texture2D(uGrass, uv).rgb * uGrassTint;
        float wild = 1.0 - smoothstep(MIDDLE_FROM - 1.2, MIDDLE_FROM + 0.8, out0 + 4.0 * (near.g - uGrassMid.g) + 0.5 * clumps.x);
        near = vergeGround(near, uv, clumps, vergeSwell(uv), vShade / ${ROAD_DRY_SHADE.toFixed(2)}, out0);
        verge = mix(verge, near, wild);
        middle = mix(middle, near * 1.1, wild);
      }
      float earth = trackEarth(across, vLocal.y, grain);
      // Down its middle, where the wheels go, a rut is darker and damp, in patches; and a few stones lie in it.
      float rut = abs(across) - TRACK_RUT;
      float tread = 1.0 - smoothstep(0.03, 0.1, abs(rut) + 0.09 * (grain - 0.42));
      float damp = smoothstep(-0.5, 0.7, sin(0.41 * vLocal.y + (across < 0.0 ? 0.0 : 1.9)) + 0.6 * sin(1.13 * vLocal.y));
      vec3 body = mix(uTrack[1], uTrack[2], 0.6 * smoothstep(0.3, 0.6, grain)) * (0.95 + 0.1 * grain);
      body = mix(body, uTrack[0], tread * (0.25 + 0.4 * damp));
      vec2 pebbles = vec2(across * vSize.x, vLocal.y) / 0.27;
      vec2 cell = floor(pebbles);
      float roll = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
      float stone = length((fract(pebbles) - 0.5 - 0.5 * (vec2(roll, fract(7.0 * roll)) - 0.5)) * vec2(1.0, 0.8)) - 0.1 - 0.16 * fract(13.0 * roll);
      float seen = step(roll, 0.16) * (1.0 - smoothstep(0.12, 0.3, fwidth(pebbles.x))) * (1.0 - smoothstep(0.15, 0.4, fwidth(pebbles.y)));
      body = mix(body, roll < 0.1 ? uTrack[2] * 1.12 : uTrack[0] * 0.8, seen * (1.0 - smoothstep(-0.05, 0.05, stone)));
      // Its grass lies dark along the ruts, in its own shade and that of the earth.
      body = mix(body, middle, 1.0 - earth);
      body = mix(body, mix(uTrack[0], verge, 0.55) * 0.82, 0.75 * earth * (1.0 - earth) * 4.0 * step(fwidth(across), 0.05));
      base = body;
    } else if (vKind < 4.5) {
      // A ditch's concrete: its rims in the light, its walls darker.
      base = mix(uDitch[0], uDitch[1], vShade) * (0.92 + 0.16 * grain);
    } else {
      base = vec3(0.0);
    }
    if (!ditch) color = base * light + lift;
    // An ink line along a lane's edges, about a pixel wide whatever the distance, in its own
    // darkened colour, as the outlines of the things that stand beside it.
    if (vKind < 2.5 && top > 0.5) {
      float e = min(vLocal.x, vSize.x - vLocal.x);
      color = mix(color, color * 0.55, inkLine(e));
    }
  }

  if (vKind < 1.5) {
    // Grass levees round every paddy and field, a fixed width in metres, antialiased.
    vec2 edges = min(vLocal, vSize - vLocal);
    float e = min(edges.x, edges.y);
    float aa = max(fwidth(e), 1e-4);
    float width = uLeveeWidth;
    if (vKind < 0.5) {
      // Its grass hangs over the water, more here and less there.
      float along = vLocal.x + vLocal.y + 40.0 * vShade;
      width *= 1.12 + 0.16 * sin(along * 1.3) + 0.14 * sin(along * 3.1 + 1.7) + 0.6 * (grass.g - uGrassMid.g);
    }
    float levee = 1.0 - smoothstep(width - aa, width + aa, e);
    vec3 bank = vKind < 0.5 ? uFieldTint[0] : uFieldTint[2];
    // Where it meets the water, a pale edge: young grass and wet mud in the light, and the sky at its foot.
    if (vKind < 0.5 && !dry) color = mix(color, 1.25 * mix(uGrassMid, uStubble, 0.45) * light + lift, 0.6 * (1.0 - smoothstep(width + 0.06, width + 0.2 + aa, e)));
    color = mix(color, grass * bank * light + lift, levee);
    gapTakes = mix(gapTakes, 1.0, levee);
  }

  // Under the snow of winter (render/snow.ts), all but the water in a ditch.
  if (uSnow > 0.0 && !ditch) {
    float open = snowOn(n.y) * snowOpen(vWorld);
    vec2 at = linePlace(vWorld);
    float hollow = vKind > 8.5 && vKind < 9.5 && vShade < 0.0 ? 0.0 : SNOW_STROKES * snowStrokes(at);
    // How much of it lies there: what is bare of it is the ground's own colour.
    float lies = 1.0;
    // It lies smooth over what the ground's relief was.
    float even = vKind > 9.5 ? level : clamp((rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0)) + 0.3 * form) * sunLit, 0.0, 1.0);
    if (vKind < 1.5) {
      vec2 in0 = min(vLocal, vSize - vLocal);
      float e = min(in0.x, in0.y);
      float aa = max(fwidth(e), 0.02);
      // The levee stands over the field, blue along its foot.
      float foot = smoothstep(uLeveeWidth - aa, uLeveeWidth + aa, e) * (1.0 - smoothstep(uLeveeWidth + 0.34 - aa, uLeveeWidth + 0.34 + aa, e));
      hollow = mix(max(hollow, 0.85 * foot * min(1.0, 0.34 / aa)), 0.0, 1.0 - smoothstep(uLeveeWidth - aa, uLeveeWidth + aa, e));
      if (dry) lies = 1.0 - SNOW_STUBBLE * smoothstep(0.3, 0.7, stands0) * smoothstep(uLeveeWidth, uLeveeWidth + 0.2, e);
      else {
        // A field's rows, soft under it, out to where they are too narrow to draw.
        float row = (vLocal.x - riceOffset(vLocal.y, vShade)) / (2.0 * RICE_ROW);
        float rw = fwidth(row);
        float low = smoothstep(0.3 - rw, 0.3 + rw, abs(fract(row) - 0.5)) * (1.0 - smoothstep(0.12, 0.3, rw));
        hollow = max(hollow, 0.5 * low * smoothstep(uLeveeWidth, uLeveeWidth + 0.4, e));
      }
    } else if (vKind < 2.5) {
      hollow = SNOW_PACKED;
      lies = 1.0 - snowTracks(vLocal.x - 0.5 * vSize.x, vLocal.y);
    } else if (vKind < 3.5) {
      float across = vLocal.x / max(vSize.x, 1e-3) - 0.5;
      lies = 1.0 - 0.72 * trackEarth(across, vLocal.y, 0.36);
      hollow = max(hollow, SNOW_PACKED * band(across, TRACK_RUT + 0.1));
    } else if (vKind > 5.5 && vKind < 6.5 && vShade > 1.0) {
      // The verge runs by close: here and there a tuft of dead grass stands out of it, a fan of blades drawn out from the eye as it would stand,
      // in a hollow of its own. Farther out their places are wider apart, by the distance.
      vec2 cells = vec2(at.x * ${(1 / SNOW_LIES.tufts.everyM).toFixed(6)}, SNOW_TUFT_ROWS * log2(max(at.y, 1.0)));
      vec2 cell = floor(cells);
      float roll = snowTuft(cell);
      if (roll < SNOW_TUFT_SHARE) {
        float wide = 0.08 + 0.2 * fract(7.0 * roll / SNOW_TUFT_SHARE);
        // Along the line (m), leaning with the eye's own ray, and up from its foot, in its own height's.
        vec2 to = cells - cell - vec2(0.3 + 0.4 * fract(13.0 * roll / SNOW_TUFT_SHARE), 0.12 + 0.3 * fract(5.0 * roll / SNOW_TUFT_SHARE));
        to = vec2((to.x * ${SNOW_LIES.tufts.everyM.toFixed(2)} - ray.x / min(ray.z, -1.0) * at.y * (1.0 - exp2(-to.y / SNOW_TUFT_ROWS))) / wide, 2.0 * to.y);
        float px = length(dFdx(vWorld.xz)) / wide;
        float fan = to.x / (0.35 + max(to.y, 0.0));
        float blade = floor(3.0 * fan + 0.5);
        float tall = (0.62 + 0.38 * fract(sin(blade * 91.7 + roll * 37.0) * 437.5)) * (1.0 - 0.09 * blade * blade);
        float thin = 0.2 * (1.0 - smoothstep(0.35 * tall, tall, to.y));
        float off = abs(3.0 * fan - blade);
        float drawn = (1.0 - smoothstep(thin, thin + 0.16 + 2.0 * px, off)) * step(0.0, to.y) * step(to.y, tall) * step(abs(blade), 2.5) * (1.0 - smoothstep(0.35, 0.9, px));
        float foot = length(to * vec2(0.62, 3.2));
        hollow = max(hollow, 0.55 * (1.0 - smoothstep(0.7, 0.9 + 2.0 * px, foot)));
        color = mix(color, uStubble * (0.75 + 0.35 * fract(blade * 0.37 + roll)) * light + lift, drawn);
        lies = 1.0 - drawn;
      }
    } else if (vKind > 9.5) {
      // Under the trees it lies in patches.
      float patch0 = 0.75 * clumps.y + 0.5 * clumps.x + 0.5 * (stubbleCover(clumps.yx) - 0.4);
      lies = mix(1.0 - 0.7 * smoothstep(0.46, 0.56, patch0), 1.0, grown);
      hollow = max(hollow, 0.6 * smoothstep(0.26, 0.34, patch0) * (1.0 - grown));
    } else if (vKind > 8.5) {
      if (vShade < 0.0) {
        // A bed's rows are soft ridges, blue between them, the winter greens in their caps.
        float rows = gardenRow();
        float rw = max(fwidth(rows), 1e-4);
        float off = abs(fract(rows) - 0.5) * 2.0;
        float near = 1.0 - smoothstep(0.35, 0.8, rw);
        vec2 in0 = min(vLocal, vSize - vLocal);
        float bed = smoothstep(0.05, 0.15, min(in0.x, in0.y));
        hollow = 0.9 * bed * near * smoothstep(0.66 - 2.0 * rw, 0.66 + 2.0 * rw, off);
        lies = 1.0 - 0.9 * bed * near * stands0 * smoothstep(0.16 - rw, 0.16 + rw, off);
      }
    } else if (vKind > 7.5 && vShade < 0.0) {
      // The way to the door, trodden down.
      float across = abs(vLocal.x / vSize.x - 0.5) * 2.0 + 0.1 * sin(5.0 * vLocal.y);
      float aa = max(fwidth(across), 0.04);
      float way = 1.0 - smoothstep(0.7 - aa, 0.7 + aa, across);
      hollow = 0.8 * way;
      lies = 1.0 - 0.5 * (1.0 - smoothstep(0.42 - aa, 0.42 + aa, across));
    }
    vec3 snow = snowIn(even, hollow, vSky) * (1.0 - step(vKind, 9.5) * uEdgeLight * ${EDGE_LIGHT.landShade.toFixed(2)} * (1.0 - sunLit));
    color = mix(color, snow, open * lies);
    gapTakes = mix(gapTakes, 1.0, open * lies);
  }

  // Wet by the rain (render/rain/wet.ts): roads, ballast and bare earth shine, grass and soil only darken.
  if (uWet > 0.0 && (dry || vKind > 0.5) && (vKind < 4.5 || vKind > 5.5)) {
    float wet = uWet * rainOn(vWorld);
    bool bare = vKind > 1.5 && vKind < 4.5;
    float soil = bare || (vKind > 7.5 && vKind < 9.5) ? 1.0 : ballast;
    // The grass down a farm track's middle, along its edges and on its sides stays grass.
    float across = vLocal.x / max(vSize.x, 1e-3) - 0.5;
    if (vKind > 2.5 && vKind < 3.5) soil = n.y > 0.5 ? trackEarth(across, vLocal.y, 0.42) : 0.0;
    color = soaked(color, wet * (0.5 + 0.5 * soil), mix(WET_GRASS, 1.0, soil));
    if ((bare || (vKind > 7.5 && vKind < 8.5) || ballast > 0.0) && n.y > 0.5) {
      float ndv = max(normalize(cameraPosition - vWorld).y, 0.0);
      float gloss = vKind < 2.5 ? 1.0 : vKind < 4.5 || vKind > 7.5 ? 0.6 : 0.5 * ballast;
      if (vKind > 2.5 && vKind < 3.5) {
        // A farm track's water stands in its wheel ruts; its packed earth hardly shines.
        float pool = rutPuddles(across, vLocal.y, wet);
        gloss = mix(0.3 * soil, 1.0, pool);
        color = wetPools(color, vWorld, ndv, gloss, wet, pool);
      } else {
        color = wetGround(color, vWorld, ndv, gloss, wet);
      }
      if (uRain > 0.0 && -vWorld.z < WET_SPLASH_M) color *= 1.0 + WET_SPLASH * gloss * wet * rainRings(linePlace(vWorld));
    }
  }

  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const vec4 = (v: { readonly wide: number; readonly far: number; readonly tint: number; readonly line: number }): string =>
  `vec4(${[v.wide, v.far, v.tint, v.line].map((x) => x.toFixed(3)).join(', ')})`;

/**
 * The middle band's ground: paddies (`aKind` 0) and dry fields (1) as flat strips, with
 * `aLocal` the position within the parcel and `aSize` its size (m), for the levees; the land
 * use's lanes (2), farm tracks (3), ditches' concrete (4) and water (5), upright where they stand
 * (render/roads.ts, GROUND_KIND); plain grass (6), a paddy's raised levees (7)
 * (render/parcels.ts), a hamlet lot's yard (8) and garden (9), and a forest's floor (10;
 * render/forests.ts).
 */
export function createGroundMaterial(look: Look, waves: Texture, grass: Texture): ShaderMaterial {
  const { wave, finish, mirror } = waterParams('paddy');
  const material = new ShaderMaterial({
    name: 'ground',
    defines: {
      SHADOW_CLEAN_EDGE: '',
      FIELD_TILE: FIELD_TILE_M.toFixed(1),
      GROUND_TILE: GROUND_TILE_M.toFixed(1),
      LEVEE_HEIGHT: LEVEE_HEIGHT_M.toFixed(2),
      RICE_ROW: RICE.rowM.toFixed(3),
      SNOW_STROKES: SNOW_LIES.strokes.tone.toFixed(2),
      SNOW_PACKED: SNOW_LIES.tracks.packed.toFixed(2),
      SNOW_TUFT_ROWS: SNOW_LIES.tufts.rows.toFixed(2),
      SNOW_TUFT_SHARE: SNOW_LIES.tufts.share.toFixed(2),
      SNOW_STUBBLE: SNOW_LIES.stubble.toFixed(2),
      SUNFLOWERS_TO: DRY_CROPS.himawari.toM.toFixed(1),
      POTATOES_WIDE: POTATOES.wide.toFixed(3),
      POTATOES_CLOSE: `vec2(${POTATOES.closeM.map((m) => m.toFixed(1)).join(', ')})`,
      POTATO_GREEN: `vec3(${POTATO_GREEN.map((c) => c.toFixed(3)).join(', ')})`,
      BEANS_WIDE: BEANS.wide.toFixed(3),
      BEANS_CLOSE: `vec2(${BEANS.closeM.map((m) => m.toFixed(1)).join(', ')})`,
      BEAN_GREEN: `vec3(${BEAN_GREEN.map((c) => c.toFixed(3)).join(', ')})`,
      WAVE_BEANS: WIND_WAVES.beans.toFixed(3),
      WAVE_GRASS: WIND_WAVES.grass.toFixed(3),
      ROWS_YOUNG: vec4(PADDY_ROWS.young),
      ROWS_FULL: vec4(PADDY_ROWS.full),
      ROWS_LOW: PADDY_ROWS.low.toFixed(1),
      RIPE_HOLD: RIPE_HOLD.toFixed(3),
      RIPE_EVEN: RIPE_TUFTS.even.toFixed(3),
      RIPE_DEEP: `vec3(${RIPE_TONES[0].map((c) => c.toFixed(3)).join(', ')})`,
      RIPE_LIT: `vec3(${RIPE_TONES[1].map((c) => c.toFixed(3)).join(', ')})`,
      ROWS_MIRRORED: PADDY_ROWS.mirrored.toFixed(3),
      RICE_ALONG_ROW: RICE.along.rowM.toFixed(3),
      RICE_DEEP: `vec3(${RICE_TONES[0].map((c) => c.toFixed(3)).join(', ')})`,
      RICE_LIT: `vec3(${RICE_TONES[1].map((c) => c.toFixed(3)).join(', ')})`,
      ROWS_SHADE: PADDY_ROWS.shade.toFixed(3),
      TUFTS_TALL: `vec2(${RICE_TUFTS.tall.map((m) => m.toFixed(3)).join(', ')})`,
      TUFTS_THIN: `vec2(${RICE_TUFTS.thin.map((m) => m.toFixed(3)).join(', ')})`,
      TUFTS_FAR: `vec2(${RICE_TUFTS.farM.map((m) => m.toFixed(1)).join(', ')})`,
      ROWS_FADE: `vec2(${PADDY_ROWS.fadeM.map((m) => m.toFixed(1)).join(', ')})`,
      FURROW: FURROW_M.toFixed(3),
      FURROW_WANDER: `vec2(${FURROW_WANDER.map((w) => w.toFixed(3)).join(', ')})`,
      FURROW_SHARE: FURROW_SHARE.toFixed(3),
      FURROW_REACH: FURROW_REACH.toFixed(3),
      LAND_SWELL: LAND_SWELL.toFixed(1),
      FORM_GRASS: LAND_FORM.grass.toFixed(3),
      FORM_SOIL: LAND_FORM.soil.toFixed(3),
      FORM_FURROW: LAND_FORM.furrow.toFixed(3),
      [CLOUD_WASH_DEFINE]: '',
      RUFFLES: `vec2(${STILL_WATER.ruffles.map((r) => r.toFixed(2)).join(', ')})`,
      FORM_LEVEE: LAND_FORM.levee.toFixed(3),
      FORM_TRACK: LAND_FORM.track.toFixed(3),
      TRACK_RUT: TRACK_RUTS.at.toFixed(3),
      TRACK_RUT_HALF: TRACK_RUTS.half.toFixed(3),
      FORM_TONE: LAND_FORM.tone.toFixed(3),
      FORM_POOLS: LAND_FORM.pools.toFixed(3),
      DAPPLES: LAND_FORM.dapples.toFixed(3),
      DAPPLE_SHADE: LAND_FORM.dappleShade.toFixed(3),
      MOSS: LAND_FORM.moss.toFixed(3),
      FOREST_SWELL: FOREST_SWELL.toFixed(1),
      WOOD_FLOOR_FROM: WOOD_FLOOR.darkM[0].toFixed(1),
      WOOD_FLOOR_TO: WOOD_FLOOR.darkM[1].toFixed(1),
      WOOD_FLOOR_LEFT: WOOD_FLOOR.left.toFixed(2),
      MIDDLE_FROM: MIDDLE_BAND_MIN.toFixed(1),
      CREEP_M: GRASS_CREEP_M.forest.toFixed(1),
      TUFTS_AT: `vec2(${BALLAST_TUFTS.tiles.map((t) => t.toFixed(3)).join(', ')})`,
      TUFTS_LEAST: `vec2(${BALLAST_TUFTS.least.map((t) => t.toFixed(3)).join(', ')})`,
      UNDERGROWTH_SHADE: WAYSIDE_GROUND.shade.toFixed(2),
      BARE_FROM: WAYSIDE_GROUND.bare[0].toFixed(2),
      BARE_TO: WAYSIDE_GROUND.bare[1].toFixed(2),
      TUFTS_FROM: BALLAST_TUFTS.overM[0].toFixed(1),
      TUFTS_TO: BALLAST_TUFTS.overM[1].toFixed(1),
      VERGE_FROM: BALLAST_SHOULDER_M.from.toFixed(1),
      STEP_M: '0.78',
      STONE_M: 'vec2(0.34, 0.27)',
      BALLAST_M: BALLAST_SHOULDER_M.reach.toFixed(1),
    },
    uniforms: {
      ...skyColorUniforms(look),
      ...waterUniforms(look, waves, 'paddy'),
      ...skyLightUniforms(look),
      ...landMirrorUniforms(look),
      uPaddyWave: { value: wave },
      uPaddyFinish: { value: finish },
      uPaddyMirrors: { value: [mirror, new Vector4(PADDY_MIRROR.rise, PADDY_MIRROR.graze, PADDY_MIRROR.clouds, WATERS.paddy.towers)] },
      uMud: { value: [new Color(ALBEDO.paddyWater[0]), new Color(ALBEDO.paddyWater[1])] },
      uGrass: { value: grass },
      uLeveeWidth: { value: LEVEE_WIDTH_M },
      uRiceRange: riceRange(look),
      uWaveOffset: waveOffset(look),
      uAsphalt: { value: new Color(CROSSING.asphalt) },
      uDitch: { value: LAND.ditch.map((c) => new Color(c)) },
      uDitchWater: { value: new Color(LAND.ditchWater) },
      uYard: { value: LAND.yard.map((c) => new Color(c)) },
      uHimawari: { value: new Color(YARD_CROP.himawari.bloom[0]) },
      uGardenRowM: { value: GARDEN_ROW_M },
      uBallast: { value: LAND.ballast.map((c) => new Color(c)) },
    },
    vertexShader: GROUND_VERTEX,
    fragmentShader: GROUND_FRAGMENT,
  });
  // The paddies and fields receive the sun's cast shadows (render/light/shadows.ts).
  return reflectSky(look, receiveShadows(look, material));
}

/** Sets the ridges' hillsides apart from the seed's other streams. */
const SALT_RIDGE_RELIEF = 0x70e1;

/** The length of a far chunk's ridges (m). */
const RIDGE_STRIP_M = CHUNK_LENGTH * FAR_CHUNK_SPAN;

const RIDGE_VERTEX = /* glsl */ `
attribute float aLayer;
attribute float aBelow;
attribute float aSlope;
attribute float aRaised;
attribute float aSpur;
uniform vec3 uRidge[RIDGE_LAYERS];
uniform vec3 uRidgeSunward[RIDGE_LAYERS];
uniform vec3 uRidgeLit[RIDGE_LAYERS];
uniform vec4 uWoods[WOODED];
uniform float uRidgeBlue[WOODED];
uniform vec4 uRidgeRelief[RIDGE_LAYERS];
uniform vec2 uRidgeCrest[RIDGE_LAYERS];
uniform float uRidgePhase[RIDGE_LAYERS];
uniform float uFogDepth[RIDGE_LAYERS];
uniform float uFootHeight[RIDGE_LAYERS];
uniform vec3 uClear[RIDGE_LAYERS];
${LOOK_UNIFORMS_GLSL}
flat varying vec3 vShaded;
flat varying vec3 vSunward;
flat varying vec3 vLit;
flat varying vec4 vRelief;
flat varying vec2 vFog;
flat varying vec3 vClear;
flat varying vec4 vWoods;
flat varying float vBlue;
flat varying vec3 vKey;
varying vec2 vRows;
varying float vAlong;
varying float vHeight;
varying float vBelow;
varying float vSlope;
varying float vTall;
varying float vRaised;
varying vec2 vSpur;
varying vec3 vWorld;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * world;
  // A layer's colours, as the hour paints them (palette.ts): away from the sun, towards it and in its
  // light; its relief and its haze: the same over the whole of its strip.
  int layer = int(aLayer + 0.5);
  vShaded = uRidge[layer];
  vSunward = uRidgeSunward[layer];
  vLit = uRidgeLit[layer];
  // A wooded one is laid with treetops between its cards' (render/vegetation/ridgeCrowns.ts): how many
  // stand along the strip, the texels a metre, and how far their light and shade draw together
  // (below 0: no woods); the place on it in treetops along and rows down, which wander; the cards' key.
  vWoods = layer < WOODED ? uWoods[layer] : vec4(-1.0);
  vBlue = layer < WOODED ? uRidgeBlue[layer] : 0.0;
  float round = 6.28319 * position.x / STRIP_M;
  vRows = vec2(position.x / STRIP_M * vWoods.x, (aBelow + 1.6 * sin(23.0 * round + uRidgePhase[layer]) + 0.5 * sin(61.0 * round)) * vWoods.y);
  vKey = normalize(vec3(uSunDir.x, uSunDir.y + 0.3, max(uSunDir.z, 0.18)));
  vKey.x *= modelMatrix[0].x;
  vRelief = uRidgeRelief[layer];
  vFog = vec2(uFogDepth[layer], uFootHeight[layer]);
  vClear = uClear[layer];
  // Its place on the hillside: along the ridge in its far chunk, each layer's hills its own, and up it.
  vAlong = position.x + uRidgePhase[layer];
  vHeight = position.y;
  vBelow = aBelow;
  vSlope = aSlope;
  vRaised = aRaised;
  // What stands before its slope: how high, and that much over the slope's own foot under the crest.
  vSpur = vec2(aSpur, position.y + aBelow);
  // How much of its relief the hill is tall enough for: its crest's height, the same all down it. The farther layers have it as mountains alone.
  vTall = smoothstep(uRidgeCrest[layer].x, uRidgeCrest[layer].y, position.y + aBelow) * (layer < WOODED ? 1.0 : aRaised);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

/**
 * A ridge's colour seen through the atmosphere (after AERIAL_GLSL), at one optical depth per layer (RIDGE_FOG_STEPS), whatever its
 * distance on screen, so the layers stay stepped apart, with the ground haze gathering at its
 * foot, thinning up its slopes. The light scattered in is the sky's in its azimuth, from the
 * horizon's at its foot (as the plain's before it) to the sky's it stands against
 * (RIDGE_SKY_LIFT). `fog` is the layer's depth and its haze's height.
 */
export const RIDGE_HAZE_GLSL = /* glsl */ `
// A wood's colour gone over by a share to its ridge's paint, as light or as dark, or half so.
vec3 ridgeWood(vec3 color, vec3 paint, float share) {
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722); // palette-guard: not a colour
  return mix(color, paint * sqrt(dot(color, LUMA) / max(dot(paint, LUMA), 1e-4)), share);
}

vec3 ridgeHaze(vec3 color, vec3 world, float height, vec2 fog) {
  vec3 ray = world - cameraPosition;
  float dist = length(ray);
  vec3 dir = ray / dist;
  if (uGap.x > 0.0) color = gapOnLand(color, ray, dist);
  float foot = uFogDensity * ${RIDGE_FOOT_HAZE_M.toFixed(1)} * exp(-3.0 * max(height, 0.0) / fog.y);
  float through = exp(-(fog.x + foot));
  float lift = max(through, min(dir.y * ${(1 / AERIAL_SKY_LIFT).toFixed(4)}, ${RIDGE_SKY_LIFT.toFixed(4)}));
  float sunward = dot(dir.xz, uSunFlat);
  color = atmosphereBlend(color, aerialSky(sunward, lift), vec3(through));
  // The evening's mist in the hollow before it: about as high in the view before each ridge (atmosphere/aerial.ts, ridgeMistTop).
  if (uMist.x > 0.0) {
    float depth = -world.z;
    float top = max(1.0, min((depth - ${LAND_MIST.ridge.fromM.toFixed(1)}) * ${LAND_MIST.ridge.climb.toFixed(4)}, depth * ${LAND_MIST.ridge.rise.toFixed(4)}));
    // The sheet that hangs over the bank is drawn out up the slope: as thin as over the fields it is a scratch on a dark wood.
    float up = height / top;
    float lies = uOvercast < 1.0 ? (1.0 - uOvercast) * mistBank(world.x, min(up, 1.0) + ${LAND_MIST.ridge.drawn.toFixed(2)} * max(up - 1.0, 0.0)) : 0.0;
    // In a shower it climbs them in shreds, and lies in sheets before the far ones.
    if (uOvercast > 0.0) lies += uOvercast * (depth < ${RAIN_MIST.far.fromM.toFixed(1)} ? mistShreds(world.x, height / max(${RAIN_MIST.ridge.toFixed(2)} * top, ${RAIN_MIST.leastM.toFixed(1)})) : mistSheets(world.x, height / (${RAIN_MIST.far.rise.toFixed(4)} * depth)));
    color = mix(color, mistLight(sunward), uMist.x * lies);
  }
  if (uGap.x > 0.0) color = gapInAir(color, ray, dist);
  return color;
}
`;

/**
 * A slope laid with treetops from the cards' own pictures (render/vegetation/treePictures.ts), rows of
 * them down it, in the cards' greens and light (render/vegetation/treeCards.ts): the wooded ridges'
 * and the tunnel hills'. Its uniforms: {@link treetopUniforms}.
 */
export const TREETOPS_GLSL = /* glsl */ `
uniform sampler2D uTrees;
uniform vec4 uCanopy[3];
uniform vec3 uGreens[5];
uniform vec3 uTones[2];
${LEAF_GLSL}
${SNOW_LEAVES_GLSL}
// How many texels high a picture is.
float treetopTexels() {
  return float(textureSize(uTrees, 0).y) * uCanopy[0].w;
}

// The treetops of a row at a height in it (0 its foot, 1 its head): which picture stands there, which
// way round and in what tone, by its number along the strip, of round, and the row's.
vec4 treetops(float along, float round, float row, float up, float lod, int leaf, out vec2 which) {
  float u = along + 0.5 * mod(row, 2.0) + 0.37 * mod(row, 3.0);
  float cell = floor(u);
  vec2 h = fract(vec2(mod(cell, round), row) * vec2(0.1031, 0.1037));
  h += dot(h, h.yx + 33.33);
  h = fract((h.x + h.y) * h.yx);
  which = vec2(h.x < 0.5 ? -1.0 : 1.0, h.y);
  int look = int(fract(h.x * 2.0) * 2.999);
  // In winter the evergreens have a picture of their own, and the bare crowns the others (vegetation/winterPictures.ts).
  if (uSnow > 0.0) look = leaf == ${EVERGREEN} ? ${EVERGREEN_TOPS} : int(fract(h.x * 2.0) * ${EVERGREEN_TOPS - 0.001});
  vec4 place = uCanopy[look];
  vec2 at = vec2(0.5 + which.x * (u - cell - 0.5) * 0.96, clamp(up, 0.03, 0.97));
  return textureLod(uTrees, place.xy + place.zw * at, lod);
}

// leafStand(), but on a tunnel's hill (no way out) so near that one sees trees stand on it, only those are in blossom.
int slopeLeaf(vec3 at) {
  int leaf = leafStand(at);
  return leaf == 4 && at.z < 1.0 ? 1 : leaf;
}

// The slope's colour at a place in treetops along and rows down: a row's heads over the row behind it. Its place on the hill (m: along, up, out),
// and how wide and high a picture is there, say which leaves the season has given each (vegetation/leafStands.ts).
vec3 treetopSlope(vec2 rows, float round, float lod, vec3 key, float lean, float calm, vec3 place, vec2 wide) {
  float row = floor(rows.y);
  float up = 1.0 - ROW_DOWN * (rows.y - row);
  vec2 which;
  vec2 other;
  // In winter each picture has the leaf of its middle, which says what trees it shows.
  ivec2 leaves = ivec2(0);
  if (uSnow > 0.0) {
    vec2 off = (0.5 - fract(rows.x + 0.5 * mod(row + vec2(1.0, 0.0), 2.0) + 0.37 * mod(row + vec2(1.0, 0.0), 3.0))) * wide.x;
    leaves = ivec2(slopeLeaf(place + vec3(off.x, (0.5 - up) * wide.y, 0.0)), slopeLeaf(place + vec3(off.y, (0.5 - up + ROW_DOWN) * wide.y, 0.0)));
  }
  vec4 t = treetops(rows.x, round, row + 1.0, up, lod, leaves.x, which);
  float before = smoothstep(0.3, 0.7, t.a);
  vec4 behind = t;
  other = which;
  if (before < 1.0) behind = treetops(rows.x, round, row, up - ROW_DOWN, lod, leaves.y, other);
  vec2 n = mix((behind.rg * 2.0 - 1.0) * vec2(other.x, 1.0), (t.rg * 2.0 - 1.0) * vec2(which.x, 1.0), before);
  float tone = mix(mix(0.22, behind.b, behind.a), t.b, before);
  float light = 0.8 * dot(vec3(n, sqrt(max(1.0 - dot(n, n), 0.0))), key) + 0.75 * (tone - 0.5) + lean;
  light = mix(light, 0.4, calm);
  // Where a wood is quiet the dark between its crowns is too, or their rows would show as a pattern.
  vec3 color = mix(uGreens[0], uGreens[1], max(smoothstep(0.2, 0.6, tone), 1.7 * (calm - 0.3)));
  color = mix(color, uGreens[2], smoothstep(0.18, 0.34, light));
  color = mix(color, uGreens[3], smoothstep(0.48, 0.62, light));
  color = mix(color, uGreens[4], smoothstep(0.78, 0.92, light));
  if (uSnow > 0.0) color = mix(leafTurned(color, leaves.y), leafTurned(color, leaves.x), before); // palette-guard: not a colour
  else if (uLeafTurn[0].w > 0.0) {
    // Each row by its middle, as a card is (vegetation/treeCards.ts); and along it a stand ends with a mass of leaves, or it would end where two pictures meet, in a line.
    place.x += 0.4 * wide.x * n.x;
    vec3 turned = leafTurned(color, slopeLeaf(place + vec3(0.0, (0.5 - up) * wide.y, 0.0))); // palette-guard: not a colour
    if (before < 1.0) turned = mix(leafTurned(color, slopeLeaf(place + vec3(0.0, (0.5 - up + ROW_DOWN) * wide.y, 0.0))), turned, before); // palette-guard: not a colour
    color = turned;
  }
  color *= mix(uTones[0], uTones[1], mix(other.y, which.y, before));
  // Snow on what of the heads is turned up (render/snow.ts), and on the ground between the trees.
  // On a tunnel's hill, where trees and bushes stand on it, a bare wood is a mere shade on its white floor.
  if (uSnow > 0.0) {
    float wood = max(before, smoothstep(0.25, 0.6, behind.a));
    if (place.z < 1.0 && (before > 0.5 ? leaves.x : leaves.y) != ${EVERGREEN}) wood *= ${HILL_WOODS.bare};
    color = mix(snowIn(place.z < 1.0 ? 0.85 : 0.55, 0.25, vec3(1.0)), snowOnLeaves(color, n.y, tone, light), wood); // palette-guard: not a colour
  }
  return color;
}
`;

/**
 * `woodedMass(below, crest)`: how far a wooded slope is in the light (0–1) so far (m) under the crest it hangs from, itself so high: lit at
 * its head, dark down it (materials.ts, WOODED_FORM). {@link woodedMass} is the same for the cards.
 */
const WOODED_FORM_GLSL = /* glsl */ `
float woodedMass(float below, float crest) {
  return 1.0 - smoothstep(${WOODED_FORM.down.map((v) => v.toFixed(3)).join(', ')}, below / max(crest, 1.0));
}
`;
export function woodedMass(below: number, crest: number): number {
  const [from, to] = WOODED_FORM.down;
  const t = Math.min(Math.max((below / Math.max(crest, 1) - from) / (to - from), 0), 1);
  return 1 - t * t * (3 - 2 * t);
}

/** What {@link TREETOPS_GLSL} reads: the trees' pictures, and five greens and the trees' tones of the hour in force, and the season's leaves. */
export function treetopUniforms(look: Look, greens: IUniform<Color[]>): Record<'uTrees' | 'uCanopy' | 'uGreens' | 'uTones' | 'uLeafTurn' | 'uLeafStands', IUniform> {
  const { uTreeTones: uTones, uLeafTurn, uLeafStands } = look.uniforms;
  return { ...canopyOf(look), uGreens: greens, uTones, uLeafTurn, uLeafStands };
}
export const TREETOPS_DEFINES = { ROW_DOWN: RIDGE_WOODS.down.toFixed(2) } as const;

const RIDGE_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
flat varying vec3 vShaded;
flat varying vec3 vSunward;
flat varying vec3 vLit;
flat varying vec4 vRelief;
flat varying vec2 vFog;
flat varying vec3 vClear;
flat varying vec4 vWoods;
flat varying float vBlue;
flat varying vec3 vKey;
varying vec2 vRows;
varying float vAlong;
varying float vHeight;
varying float vBelow;
varying float vSlope;
varying float vTall;
varying float vRaised;
varying vec2 vSpur;
varying vec3 vWorld;
${AERIAL_GLSL}
${RIDGE_HAZE_GLSL}
${SLOPE_TILES_GLSL}
#ifdef SURFACE_ENV_MAP
${CLOUD_SHADOW_GLSL}
#endif

${TREETOPS_GLSL}
${WOODED_FORM_GLSL}
uniform vec3 uMountain[3];
// A white mountain's blue side: spurs run down it from its crest, apart as the crest falls, and each is in its own shade on the side away from the sun, from a clean edge along
// its back to a ragged one in the gully; smaller ones between them. As wide as they are seen, however far off it is.
float mountainShade() {
  float side = ALONG * sign(uSunFlat.x);
  float down = vBelow / max(vHeight + vBelow, 1.0);
  float wide = ${SNOW_LIES.mountain.wide.toFixed(4)} * -vWorld.z;
  float at = -side * (vAlong + RIDGE_SPLAY * vSlope * vBelow) / wide;
  float shade = 0.0;
  for (int i = 0; i < 2; i++) {
    float p = at + 0.9 * sin(0.37 * at + 1.3) + 0.3 * sin(1.1 * at) + 0.12 * sin(5.0 * down + 2.1 * floor(at)) + 1.5 * down * sqrt(down);
    float cell = floor(p);
    float roll = fract(sin(cell * 12.9898 + float(i) * 7.3) * 43758.5453);
    float share = clamp((mix(0.25, 0.65, roll) - 0.3 * vSlope * side) * smoothstep(0.0, 0.16, down - 0.13 * fract(7.0 * roll)) + 0.06 * sin(13.0 * down + 9.0 * roll) * smoothstep(0.1, 0.4, down), 0.0, 0.85);
    float w = clamp(fwidth(p), 0.01, 0.5);
    float x = p - cell;
    shade = max(shade, smoothstep(0.0, w, x) * (1.0 - smoothstep(share - w, share + w, x)) * (i == 0 ? 1.0 : 0.4));
    at = at * 2.7 + 0.37;
  }
  return shade;
}
void main() {
  // A flat, backlit silhouette in the shadow band, but for the hills that have relief (from
  // Medium up; config.ts, RIDGE_RELIEF): the crest's own slope, falling away in spurs that splay
  // down the way the crest does, or the tree line's crowns. All of it slopes of one hill, and how
  // far they lean to the sun (as render/relief.ts's landForm) takes it from the shadow to the light.
  vec3 dir = normalize(vWorld - cameraPosition);
  float sunward = max(dot(dir.xz, uSunFlat), 0.0);
  sunward *= sunward * sunward;
  // How far it is a mountain's head, clear of the haze at its foot and in colours of its own (config.ts, RIDGE_CLEAR).
  float head = vRaised * smoothstep(vClear.x, vClear.y, vHeight);
  // Under snow every bare ridge is one.
  if (uSnow > 0.0 && vWoods.x <= 0.0) head = max(head, smoothstep(0.1, 0.6, vHeight / max(vHeight + vBelow, 1.0)));
  vec3 color = mix(mix(vShaded, vSunward, sunward), mix(uMountain[0], uMountain[1], sunward), head);
  float lean = 0.0;
  if (uSnow > 0.0 && head > 0.0) color = mix(color, mix(uMountain[2], color, mountainShade()), head);
  #ifdef SURFACE_ENV_MAP
    float tall = vRelief.z * vTall;
    if (tall > 0.0) {
      vec2 at = vec2(vAlong + vRelief.w * vSlope * vBelow * RIDGE_SPLAY, vHeight) * vRelief.xy;
      vec4 tile = texture(uWaves, vec3(at, RELIEF_LAYER)) * 2.0 - 1.0;
      vec2 slope = vec2(vSlope * FORM_CREST, 0.0) + mix(tile.zw, tile.xy, vRelief.w) * vRelief.z;
      float lit = vTall * smoothstep(FORM_DARK, FORM_LIT, dot(slope, vec2(ALONG, 1.0) * uSunFlat));
      color = mix(color, mix(vLit, uMountain[2], head), uSnow > 0.0 ? lit * (1.0 - head) : lit);
      lean = 0.3 * lit - 0.15 * vTall;
    }
    lean -= 0.45 * (1.0 - cloudLight(vWorld.xz));
  #endif
  if (vWoods.x > 0.0) {
    float lod = max(log2(fwidth(vBelow) * vWoods.z * treetopTexels()), 0.0);
    // The spur before the slope has rows of its own from its crest down, which the heads of its first row break.
    float bumps = abs(sin(3.14159 * vRows.x)) * 0.3 / vWoods.z;
    float crest = vSpur.x + bumps > vHeight ? vSpur.x : vSpur.y;
    vec2 rows = vRows + vec2(0.0, (crest - vSpur.y) * vWoods.y);
    // A line of trees has no spur to tell from it: its light goes down it whole, and its foot is dark.
    float from = mix(vSpur.y, crest, smoothstep(${WOODED_FORM.hillM.map((v) => v.toFixed(1)).join(', ')}, vSpur.y));
    float mass = woodedMass(from - vHeight, from);
    lean += ${WOODED_FORM.lean.toFixed(3)} * (mass - 0.5) + ${WOODED_FORM.slope.toFixed(3)} * vSlope * ALONG * uSunFlat.x;
    // Out of the light a wood is quiet and bluer: one dark body under its lit heads.
    color = treetopSlope(rows, vWoods.x, lod, vKey, lean, vWoods.w + ${WOODED_FORM.calm.toFixed(3)} * (1.0 - mass), vec3(vRows.x / vWoods.x * STRIP_M, vHeight, -vWorld.z), vec2(STRIP_M / vWoods.x, 1.0 / vWoods.z));
    color = ridgeWood(color, vShaded, (vBlue + ${WOODED_FORM.blue.toFixed(3)} * (1.0 - mass)) * hazedLeaf(color)) * mix(${WOODED_FORM.level.map((v) => v.toFixed(3)).join(', ')}, mass);
  }

  color = ridgeHaze(color, vWorld, vHeight, vec2(vFog.x * (1.0 - vClear.z * head), vFog.y));

  // A thin warm rim along the crest, brightest towards the sun behind it: about two pixels. A mountain has
  // it right before the sun alone: anywhere else it would be a pale outline round a darker body.
  float w = max(fwidth(vBelow), 1e-4);
  if (vBelow < w * 2.5) {
    float rim = 1.0 - smoothstep(w * 0.5, w * 2.5, vBelow);
    float glow = sunward * sunward;
    color = mix(color, uSunGlow, rim * uRimIntensity * mix(0.15 + 0.6 * glow, 0.6 * glow * glow * glow, head));
  }

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * The far ridges: vertical silhouette strips with `aLayer` the ridge layer, `aBelow` the depth
 * below the crest (m), `aSlope` the crest's slope there (rise per metre along the line) and
 * `aRaised` how far the ridge is a mountain there (0–1), with no outline. Each layer is seen through its own optical depth (render/atmosphere/aerial.ts,
 * ridgeDepth) and modelled by the low sun: its crest's slope and the baked relief
 * (`slopes`: render/bakeMaps.ts, slopeTexture) lean its hillsides to the light or into the shadow
 * band. `seed` moves each layer's hillsides along the line, so no two lines have the same ones.
 */
export function createRidgeMaterial(look: Look, slopes: Texture, seed = 0): ShaderMaterial {
  const layered = <T>(value: (layer: number) => T): { value: T[] } => ({ value: RIDGE_LAYERS.map((_, i) => value(i)) });
  // Its tiles per metre along the ridge and up it, its strength, and whether it is the spurs' (1).
  const relief = (layer: number): Vector4 => {
    const tile = RIDGE_RELIEF[layer];
    if (!tile) return new Vector4();
    return new Vector4(1 / tile.tileM, (tile.spurs ? RIDGE_HILL_ASPECT : 1) / tile.tileM, RIDGE_FORM.relief[layer], tile.spurs ? 1 : 0);
  };
  const material = new ShaderMaterial({
    name: 'ridge',
    uniforms: {
      ...skyColorUniforms(look),
      uWaves: { value: slopes },
      // The woods' greens of the hour, as the cards on their crests have them.
      ...treetopUniforms(look, look.uniforms.uWoodGreens),
      uRidgeBlue: { value: RIDGE_CROWNS.map((c) => c.blue) },
      uWoods: { value: RIDGE_CROWNS.map(({ calm }, i) => new Vector4(Math.round(RIDGE_STRIP_M / (RIDGE_WOODS.heightM[i]! * 2)), 1 / (RIDGE_WOODS.heightM[i]! * RIDGE_WOODS.down), 1 / RIDGE_WOODS.heightM[i]!, calm)) },
      uRidgeRelief: layered(relief),
      uRidgeCrest: layered((i) => new Vector2(...(RIDGE_RELIEF[i]?.crest ?? [0, 1]))),
      uRidgePhase: layered((i) => hash01(seed, i, SALT_RIDGE_RELIEF) * CHUNK_LENGTH * FAR_CHUNK_SPAN),
      uFogDepth: layered(ridgeFogDepth),
      uFootHeight: layered(ridgeFootHeight),
      uClear: layered((i) => new Vector3(...RIDGE_CLEAR[i]!)),
    },
    defines: {
      RIDGE_LAYERS: RIDGE_LAYERS.length,
      WOODED: RIDGE_CROWNS.length,
      STRIP_M: RIDGE_STRIP_M.toFixed(1),
      ...TREETOPS_DEFINES,
      RIDGE_SPLAY: RIDGE_SPUR_SPLAY.toFixed(3),
      RELIEF_LAYER: RELIEF_LAYER.toFixed(1),
      ALONG: (-TRAVEL_SCREEN_X).toFixed(1),
      FORM_CREST: RIDGE_FORM.crest.toFixed(3),
      FORM_DARK: RIDGE_FORM.dark.toFixed(3),
      FORM_LIT: RIDGE_FORM.lit.toFixed(3),
    },
    vertexShader: RIDGE_VERTEX,
    fragmentShader: RIDGE_FRAGMENT,
  });
  // It mirrors nothing, but Low, where the ridges have no relief, goes by the same define.
  return reflectSky(look, material);
}
