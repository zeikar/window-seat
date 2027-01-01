import { Color, InstancedMesh, type Mesh, ShaderMaterial, Vector2 } from 'three';
import { BEACH_WIDTH_M, CHUNK_LENGTH, FIELD_TILE_M, GRASS_CREEP_M, GROUND_TILE_M, LAND_SWELL, MIDDLE_BAND_MIN, SEA_STROKES, SEA_WALL_FADE_FROM_M, SEA_WALL_FADE_TO_M, SHORE } from '../config';
import { LAND_FORM, SNOW_LIES } from '../materials';
import { WATERSIDE } from '../palette';
import type { BakedTextures } from './bake';
import { RELIEF_LAYER, WAVE_TILE_SIZE } from './bakeMaps';
import { AERIAL_GLSL } from './atmosphere/aerial';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { WET_GLSL } from './rain/wet';
import { SNOW_GLSL } from './snow';
import { CELL_HASH_GLSL, CREEP_GLSL, RELIEF_GLSL } from './relief';
import { SEA_PAINT, SEA_PAINT_GLSL } from './water/seaPaint';
import { advanceWaves, reflectSky, WATER_GLSL, waterParams, waterUniforms } from './water/waterShading';
import { LOOK_UNIFORMS_GLSL, LAND_RAMP_GLSL, NORMAL_GLSL, type Look } from './toon';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The ground by the water, and the water: one material for a river valley's meadow, its gravel
// banks and its river, and for the coast's beach and sea. Water mirrors the sky as the paddies
// do (render/water/waterShading.ts), its waves drifting with the flow; the sea pales over its sand, and its waves
// break and run up a shore that wanders. Terrain is flat-shaded through the shared ramp. No outlines:
// terrain has none.

/** `aKind` of a vertex: what the surface is there. */
export const SURFACE_WATER = 0;
export const SURFACE_SAND = 1;
export const SURFACE_MEADOW = 2;
/** A valley's floor: meadow or gravel, by which side of their border it is (`aEdge`). */
export const SURFACE_FLOOR = 3;

/** Sand texture tile (m); divides CHUNK_LENGTH, so the sand runs on across chunk edges. */
const SAND_TILE_M = 4;
/** A clip far beyond any chunk: no clip at all (m). */
const NO_CLIP = 1e9;

/** `shoreWander` (world/coast.ts) in GLSL, by the chunk's own `x`. */
const wanderGlsl = (): string => SHORE.wander.map(([rounds, m, turn]) => `${m.toFixed(2)} * sin(ROUND * ${rounds.toFixed(1)} * x + ${turn.toFixed(2)})`).join(' + ');

/** `duneAt` (world/coast.ts) in GLSL for each dune: its crest and how much of one it is, then what it does to the sand. */
const dunesGlsl = (): string =>
  SHORE.dunes
    .map(([up, rounds, turn]) => {
      const wave = (n: number, t: number): string => `sin(ROUND * ${n.toFixed(1)} * x + ${t.toFixed(2)})`;
      return `dune(${up.toFixed(1)} + 2.4 * ${wave(rounds, turn)} + 1.1 * ${wave(2 * rounds + 3, 2 * turn)}, smoothstep(0.0, 0.8, ${wave(rounds + 2, 3 * turn)} + 0.6 * ${wave(9, turn)} + 0.15), up, soft)`;
    })
    .join(' + ');

const VERTEX = /* glsl */ `
attribute float aKind;
attribute float aEdge;
attribute float aDry;
varying vec2 vLocal;
varying float vKind;
varying float vEdge;
varying float vDry;
varying vec3 vNormalW;
varying vec3 vWorld;
${NORMAL_GLSL}
${SHADOW_VERTEX_GLSL}

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * world;
  vWorld = world.xyz;
  vNormalW = normalize(transformNormal(mat3(modelMatrix), normal));
  sunShadowVertex(vWorld, vNormalW, -mv.z);
  vLocal = uv;
  vKind = aKind;
  vEdge = aEdge;
  vDry = aDry;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uSand;
uniform sampler2D uGrass;
uniform float uTime;
uniform vec4 uWave;
uniform vec4 uFinish;
uniform vec4 uMirror;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform float uSurf;
uniform vec3 uSurfColor;
uniform vec3 uMeadow;
uniform vec3 uGrassMid;
uniform vec3 uGrassTint;
uniform vec3 uFieldTint[3];
uniform vec3 uSandTint;
uniform vec3 uWetSand;
uniform vec3 uGravel;
uniform vec3 uPool;
uniform vec3 uWoods;
uniform vec3 uSeaBed;
uniform vec3 uSeaTint;
uniform vec3 uSeaMid;
uniform float uSeaGlitter;
uniform float uSandTile;
uniform float uGrassTile;
uniform vec2 uClip;
varying vec2 vLocal;
varying float vKind;
varying float vEdge;
varying float vDry;
varying vec3 vNormalW;
varying vec3 vWorld;
${LAND_RAMP_GLSL}
${AERIAL_GLSL}
${SKY_COLOR_GLSL}
${WATER_GLSL}
${RELIEF_GLSL}
${CREEP_GLSL}
${CELL_HASH_GLSL}
${SEA_PAINT_GLSL}
${SHADOW_FRAGMENT_GLSL}
${WET_GLSL}
${SNOW_GLSL}

// A river's gravel: round stones of all sizes, each a tone of its own, light on top and dark where it meets the next,
// run together where they are too small to tell apart; and drifts of sand between.
// A pixel is px across there (m).
vec3 gravel(vec2 at, float drift, vec2 px) {
  vec3 stones = uGravel * 0.98;
  float sandy = smoothstep(0.35, 0.8, drift);
  float seen = 1.0 - smoothstep(0.3, 0.9, max(2.0 * px.x, 1.75 * px.y));
  if (seen > 0.0 && sandy < 1.0) {
    vec2 p = at * vec2(2.0, 1.75);
    vec2 cell = floor(p - 0.5);
    float near = 9.0;
    float own = 0.5;
    float up = 0.0;
    for (int k = 0; k < 4; k++) {
      vec2 c = cell + vec2(float(k & 1), float(k >> 1));
      vec2 h = cellHash(vec2(mod(c.x, STONES_ROUND), c.y));
      vec2 to = p - c - 0.5 - 0.62 * (h - 0.5);
      float d = length(to) / (0.34 + 0.32 * h.y);
      if (d < near) {
        near = d;
        own = fract(h.x * 7.0 + h.y * 3.0);
        up = to.y;
      }
    }
    stones = uGravel * mix(0.98, 0.8 + 0.4 * own + 0.3 * up - 0.34 * smoothstep(0.75, 1.2, near), seen);
  }
  if (sandy > 0.0) stones = mix(stones, texture2D(uSand, at / uSandTile * 0.6).rgb * 1.05 * uSandTint, sandy);
  return stones;
}

// The shore (config.ts, SHORE). Its waterline wanders in and out of the coast's own line (m; world/coast.ts, shoreWander).
float wander(float x) {
  return ${wanderGlsl()};
}
// A low dune in the open sand (world/coast.ts, duneAt), "up" from the water (m): its landward side in the shade of its crest, that crest itself in the light, for so much more or less of it.
float dune(float crest, float full, float up, float soft) {
  float over = up - crest;
  return full * (0.12 * smoothstep(-4.0, -0.3, over) * (1.0 - smoothstep(-soft, soft, over)) - 0.34 * smoothstep(-soft, soft, over) * (1.0 - smoothstep(0.6, 6.5 * full + 1.0, over)));
}
float dunes(float x, float up, float soft) {
  return ${dunesGlsl()};
}
// The waves come in one after another, here a little sooner and there later: how many have by now, and how far the next is on its way.
float waveCount(float x) {
  return uTime / SHORE_PERIOD + 40.0 + 0.2 * sin(ROUND * 3.0 * x) + 0.12 * sin(ROUND * 7.0 * x + 2.0);
}
// How far up the sand the last one has run (0-1): up at once, back slowly.
float runUp(float p) {
  return smoothstep(0.0, 0.32, p) * (1.0 - smoothstep(0.32, 1.0, p));
}
// Foam: white in the light there is, and never darker than the sky it lies under.
vec3 foamColor(vec3 light, vec3 lift, vec3 ray) {
  return max(uSurfColor * light + lift, 1.12 * aerialSky(dot(ray.xz, uSunFlat) / max(length(ray.xz), 1e-3), 0.35));
}
// The foam behind a wave's front: whole along it, in shreds towards the back, "deep" metres in all.
float foamBehind(float behind, float deep, float torn, float soft) {
  return smoothstep(-soft, soft, behind) * (1.0 - smoothstep(0.3 * deep, deep + soft, behind + 0.55 * deep * torn));
}

void main() {
  // Derivatives first, in uniform control flow.
  float edgeWidth = max(fwidth(vEdge), 1e-3);
  vec2 px = fwidth(vLocal);
  float wide = abs(dFdx(vLocal.x));
  float rows = seaRows(vLocal.y);
  float rowPx = fwidth(rows);
  // Only this chunk's own stretch: its neighbour draws the rest of a shape that crosses the edge.
  if (vLocal.x < uClip.x || vLocal.x >= uClip.y) discard;
  vec3 n = normalize(vNormalW);
  // N·L × the sun's cast shadow, which lands in the shadow band.
  // The sun's cast shadow here: it darkens the diffuse into the shadow band, and hides the glint.
  float sunLit = sunShadow();
  // The land leans the light either side of that (render/relief.ts), the sand in hummocks and the
  // meadow, seen from high above, in broad swells (not on Low, for its cost); water is level.
  // A valley's floor is gravel past a border ragged with its clumps and its grain, and meadow before it.
  bool water = vKind < 0.5;
  // The coast's own: how far out from its waterline as it wanders, how far the last wave has run up it, and how far any does (m).
  float sea = vEdge;
  float count = 0.0;
  float ran = 0.0;
  float reach = 0.0;
  if (uSurf > 0.5 && abs(vEdge) < SHORE_SEEN) {
    sea = vEdge - vDry * wander(vLocal.x);
    count = waveCount(vLocal.x);
    reach = SHORE_RUN * mix(0.25, 1.0, vDry) * (0.72 + 0.28 * sin(ROUND * 4.0 * vLocal.x + 0.6));
    // The film's edge lies on the sand always, by a pixel or two, where it can be drawn soft.
    ran = max(reach * runUp(fract(count)) * (0.75 + 0.25 * sin(2.4 * floor(count) + ROUND * 5.0 * vLocal.x)), 2.0 * edgeWidth);
    water = sea > 0.0;
  }
  if (uSurf > 0.5 && !water && vEdge > -1.5 * BEACH) {
    // At a coast's ends, where no sea wall stands, the land's grass comes down over the sand in tongues and tufts,
    // up to half of the way to the water: the ground under it shows, a few centimetres lower.
    float ends = smoothstep(WALL_FROM, WALL_TO, vLocal.y - vEdge - BEACH);
    float down = 1.0 + vEdge / BEACH;
    if (ends > 0.0 && down < 0.75) {
      float tufts = 0.45 + 0.4 * landClumps(vLocal, 1.0).x + 1.5 * (texture2D(uGrass, vLocal * 0.31).g - uGrassMid.g);
      if (down < ends * clamp(tufts, 0.08, 0.75)) discard;
    }
  }
  bool floored = vKind > 2.5;
  float bar = 0.0;
  vec2 clumps = vec2(0.0);
  // Beyond the border's reach it is all meadow.
  if (floored && vEdge > -3.2) {
    clumps = landClumps(vLocal, 1.0);
    float ragged = 1.6 * clumps.y * step(-3.0, vEdge);
    #ifdef SURFACE_ENV_MAP
      ragged += 2.4 * (texture2D(uGrass, vLocal * 0.31).g - 0.5);
    #else
      ragged += 0.7 * sin(5.3 * vLocal.x + 3.1 * vLocal.y + 9.0 * clumps.x);
    #endif
    bar = smoothstep(-0.35, 0.35, vEdge + ragged);
  }
  bool dry = !water;
  bool sandy = vKind < 1.5 || bar > 0.5;
  float form = 0.0;
  // Over the edge of a valley the land's own grass runs on, some way down its side and here more, there less.
  float land = 0.0;
  if (vKind > 1.5 && !floored && vEdge < CREEP_M) land = 1.0 - smoothstep(0.35, 1.0, vEdge / (CREEP_M * (0.3 + 0.7 * creep(vLocal.y))));
  // It lies there as flat as before the edge, so a low sun leaves the slope along the tongues too and not along a rule.
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), land)); // palette-guard: not a colour
  #ifdef SURFACE_ENV_MAP
    if (dry) form = (sandy ? FORM_SAND : FORM_MEADOW) * landForm(landClumps(vLocal, sandy ? 1.0 : MEADOW_SWELL));
    if (land > 0.0) form = mix(form, FORM_GRASS * landForm(landClumps(vLocal, 1.0)), land);
  #else
    if (dry && sandy) form = FORM_SAND * landForm(bar > 0.5 ? clumps : landClumps(vLocal, 1.0));
  #endif
  float level = clamp(rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0) * sunLit) + form * sunLit, 0.0, 1.0);
  // A cloud's shade lies thin on the open sea.
  if (water && uSurf > 0.5) level = mix(rampLevel(clamp(n.y * uSunDir.y, 0.0, 1.0)), level, SEA_CLOUD);
  vec3 light = (mix(uShadowTint, uSunColor, level) + uAmbient) * (1.0 + FORM_TONE * form);
  vec3 lift = (1.0 - level) * uShadowLift * uShadowTint;

  vec3 color;
  if (water) {
    // Water: its own colour, shallow over the sand and where one looks down at a river's bed,
    // and the sky it mirrors.
    vec3 ray = vWorld - cameraPosition;
    float steep = -ray.y / length(ray);
    float shallow = max(exp(-max(vEdge, 0.0) * 0.04), clamp(1.2 * steep - 0.08, 0.0, 0.8));
    vec3 body = mix(uDeep, uShallow, shallow) * light + lift;
    vec2 slope = waterSlope(vLocal, uWave);
    // The sea's waves are strokes of their own (render/water/seaPaint.ts): under them it lies in broad quiet bands.
    // Far out, where the sun's or the moon's one image in level water would stand as a solid block, the sparks of its path are all there is of it.
    float mirrors = 1.0 - uSurf * smoothstep(90.0, 420.0, length(ray));
    color = waterShade(uSurf > 0.5 ? SEA_CALM * slope : slope, ray, body, uFinish, uMirror, sunLit * mirrors);
    if (uSurf > 0.5) {
      color *= uSeaTint;
      // From its shallows it goes over a clear blue-green to the deep.
      float depth = log2(max(vEdge, 1.0)) + 3.0 * (slope.x + slope.y);
      // Towards a sun ahead it keeps the hour's gold.
      float gold = smoothstep(0.3, 0.9, dot(ray.xz, uSunFlat) / max(length(ray.xz), 1e-3) + 1.5 * (slope.x + slope.y));
      color = mix(color, uSeaMid * light + lift, SEA_MID * (1.0 - 0.9 * gold) * (1.0 - smoothstep(SEA_MID_FROM, SEA_MID_TO, depth)));
    }
    if (uSurf < 0.5) {
      // A river (#197) is clear: over its stones one sees them, by its edges and where it breaks, and into its
      // pools a green, until one looks across it too flatly to see anything but the sky.
      float into = smoothstep(0.03, 0.2, steep);
      float shoal = max(1.0 - smoothstep(0.0, 8.5, vEdge + 9.0 * slope.x), 0.75 * vDry);
      vec3 bed = uPool;
      if (into * shoal > 0.01) {
        // On Low the bed is of one tone, for its cost.
        vec3 under = uGravel * 0.95;
        #ifdef SURFACE_ENV_MAP
          under = gravel(vLocal, 1.6 * landClumps(vLocal, 1.0).x, px);
        #endif
        bed = mix(bed, under * mix(uWetSand, vec3(1.0), 0.45), shoal); // palette-guard: not a colour
      }
      bed = bed * light + lift;
      color = mix(color, bed, into * mix(0.5, 0.88, shoal));
      // Farther off it mirrors no sky but the woods beyond it, broken along the ripples.
      float woods = 1.0 - smoothstep(0.075, 0.145, steep + 0.55 * slope.y + 0.25 * slope.x);
      color = mix(color, uWoods * light + lift, 0.62 * woods);
      // White where it falls over a weir and breaks below it, and in dashes over a shoal.
      if (vDry > 0.02) {
        float falls = smoothstep(0.93, 0.98, vDry);
        float torn = 0.36 + 9.0 * slope.x + 6.0 * slope.y;
        float white = smoothstep(1.0 - vDry, 1.35 - vDry, torn);
        if (falls > 0.0) {
          float streaks = texture2D(uSand, vec2(vLocal.x * 0.43, vLocal.y * 0.012 + 0.05 * uTime)).g + texture2D(uSand, vec2(vLocal.x * 0.11, 0.3)).g - 1.42;
          white = mix(white, clamp(0.62 + 3.4 * streaks, 0.12, 1.0), falls);
        }
        color = mix(color, uSurfColor * light + lift, 0.94 * white);
      }
    }
    if (uRain > 0.0) color *= 1.0 + WET_RING * rainRings(linePlace(vWorld));
    if (uSurf > 0.5) {
      // Its waves: light on their backs, and the deep in the hollows before them.
      vec2 at = vec2(ray.x, vLocal.y);
      float stroke = seaStrokes(at, rows, rowPx);
      vec3 crest = 1.3 * color + 0.3 * uWaterPaint[1] * (light + lift);
      color = stroke > 0.0 ? mix(color, crest, min(SEA_LIGHT * stroke, 1.0)) : color * (1.0 + SEA_DARK * max(stroke, -1.0));
      if (uSeaGlitter > 0.0) {
        vec2 sparks = seaGlitter(at, rows, rowPx, ray.xz / max(length(ray.xz), 1e-3));
        color = color * (1.0 - SEA_UNDER * sparks.y) + uSunGlow * (SEA_SPARK * uSeaGlitter * mix(SEA_SHADE, 1.0, sunLit) * sparks.x);
      }
    }
    if (uSurf > 0.5 && sea < SHORE_SEEN) {
      // Over the sand it lies on it is clear and pale, in strokes.
      float torn = 4.0 * (slope.x + slope.y);
      color = mix(color, uShallow * light + lift, 0.72 * (1.0 - 0.45 * uRain) * (1.0 - smoothstep(0.0, SHORE_SHALLOWS, sea + 7.0 * torn)));
      // Its bed shows through it: sand, and stones and weed in dark patches, wavering with the waves, till it is too deep to see.
      color = mix(color, uSandTint * uWetSand * light + lift, 0.45 * (1.0 - smoothstep(0.0, 7.0, sea + 3.0 * torn)));
      vec3 stony = vec3((vLocal + 4.0 * slope) * vec2(0.025, 0.04), RELIEF_AT);
      #ifdef SURFACE_ENV_MAP
        vec2 bed = textureGrad(uWaves, stony, vec2(px.x * 0.025, 0.0), vec2(0.0, px.y * 0.04)).zw * 2.0 - 1.0;
        float stones = smoothstep(0.1, 0.24, bed.x + 0.4 * bed.y);
        color = mix(color, uSeaBed * light + lift, SEA_BED * stones * smoothstep(1.0, 6.0, sea) * (1.0 - smoothstep(14.0, 46.0, sea + 5.0 * torn)));
      #else
        // Low reads them only where they lie, and at a level of its own: for software a read by its gradients is the dearest there is.
        float lies = SEA_BED * smoothstep(1.0, 6.0, sea) * (1.0 - smoothstep(14.0, 46.0, sea + 5.0 * torn));
        if (lies > 0.0) {
          vec2 bed = textureLod(uWaves, stony, log2(WAVE_TILE * max(px.x * 0.025, px.y * 0.04))).zw * 2.0 - 1.0;
          color = mix(color, uSeaBed * light + lift, lies * smoothstep(0.1, 0.24, bed.x + 0.4 * bed.y));
        }
      #endif
      // The waves on their way in, the nearest breaking: a dark face, a white edge, and foam torn behind it, here broken and there still whole.
      vec3 white = foamColor(light, lift, ray);
      float p = fract(count);
      // Into a harbour or a bay none come, nor round a rock: only the film of the last washes at the wall and the stones.
      float open = smoothstep(0.3, 0.85, vDry);
      for (int i = 0; i < 3 && open > 0.0; i++) {
        float near = (p + float(i)) / 3.0;
        float id = floor(count) - float(i);
        float at = SHORE_BREAK * (1.0 - near) + 5.0 * sin(ROUND * 5.0 * vLocal.x + 2.1 * id) * near * (1.0 - near) - 2.0 * edgeWidth * near;
        float along = sin(ROUND * 4.0 * vLocal.x + 2.4 * id) + 0.6 * sin(ROUND * 11.0 * vLocal.x + 4.4 * id);
        float broken = smoothstep(0.35, 0.8, near + 0.24 * along);
        // On the sand it is the film's own edge.
        broken = mix(broken, 1.0, smoothstep(0.85, 1.0, near));
        float deep = mix(0.5, SHORE_FOAM, broken) * mix(1.0, 0.45, smoothstep(0.75, 1.0, near));
        float behind = sea - at;
        float face = smoothstep(-5.0 - edgeWidth, -0.5, behind) * (1.0 - smoothstep(-edgeWidth, edgeWidth, behind));
        color = mix(color, uDeep * light + lift, 0.4 * open * face * smoothstep(0.1, 0.45, near) * (1.0 - smoothstep(0.8, 1.0, near)));
        color = mix(color, white, foamBehind(behind, deep, torn, edgeWidth) * smoothstep(0.0, 0.2, broken) * open);
      }
      // In still water that film is in shreds, and too thin to see far off.
      float whole = max(open, smoothstep(-0.25, 0.35, sin(ROUND * 23.0 * vLocal.x + 0.9 * vLocal.y) + 0.5 * sin(1.7 * vLocal.y) + 5.0 * slope.x) * (1.0 - smoothstep(0.25, 0.9, edgeWidth)));
      color = mix(color, white, whole * foamBehind(sea + ran, 0.45 * SHORE_FOAM, torn, edgeWidth));
    }
  } else if (bar > 0.5) {
    // A river's gravel, dark by the water.
    color = gravel(vLocal, 1.6 * clumps.x, px) * mix(uWetSand, vec3(1.0), smoothstep(0.1, 0.9, vDry)) * light + lift; // palette-guard: not a colour
  } else if (vKind < 1.5) {
    // Sand and gravel, darker where the waves wet it.
    vec3 sand = texture2D(uSand, vLocal / uSandTile).rgb * uSandTint;
    float wet = uSurf * (1.0 - smoothstep(0.85 * reach, 1.25 * reach + edgeWidth, -sea));
    // What the last tide left: a line of weed, broken, a little above the waves.
    float tide = abs(-sea - 1.55 * reach - 0.8 * sin(ROUND * 13.0 * vLocal.x) - 3.0 * (sand.g - 0.6));
    sand *= 1.0 - 0.42 * uSurf * vDry * (1.0 - smoothstep(0.25, 0.55 + edgeWidth, tide)) * smoothstep(-0.4, 0.3, sin(ROUND * 7.0 * vLocal.x) + sin(ROUND * 19.0 * vLocal.x));
    // Higher up it lies in dunes.
    if (uSurf * vDry > 0.0) sand *= 1.0 + uSurf * vDry * dunes(vLocal.x, -sea - 2.4 * (sand.g - 0.6), 0.25 + edgeWidth);
    color = mix(sand, sand * uWetSand, wet) * light + lift;
    if (wet > 0.0) {
      // Where a wave has just been the sand mirrors the sky; where it still runs, a film of water, white at its edge and in shreds behind.
      vec3 ray = vWorld - cameraPosition;
      vec3 sky = aerialSky(dot(ray.xz, uSunFlat) / max(length(ray.xz), 1e-3), 0.35);
      color = mix(color, sky, 0.28 * wet);
      vec2 slope = waterSlope(vLocal, uWave);
      float film = sea + ran;
      color = mix(color, mix(uShallow * light + lift, sky, 0.35), 0.55 * smoothstep(-edgeWidth, edgeWidth, film));
      color = mix(color, foamColor(light, lift, ray), foamBehind(film, 0.45 * SHORE_FOAM, 4.0 * (slope.x + slope.y), edgeWidth));
    }
  } else {
    // Meadow: grass strokes softened into a flat, lush green.
    vec3 grass = texture2D(uGrass, vLocal / uGrassTile).rgb * uGrassTint;
    vec3 meadow = mix(uGrassMid, grass, 0.45) * uMeadow;
    // The land's, as render/worldMaterials.ts has it: the verge's, or by the line the embankment's, in its smaller tiles.
    float far = smoothstep(MIDDLE_FROM - 1.0, MIDDLE_FROM + 1.0, vLocal.y);
    if (land > 0.0 && far < 1.0) grass = mix(texture2D(uGrass, vLocal / GROUND_TILE).rgb * uGrassTint, grass, far);
    vec3 verge = mix(uGrassMid, grass, 0.7) * mix(uFieldTint[0], uFieldTint[1], mix(1.0, 0.5, far));
    #ifdef SURFACE_ENV_MAP
      // Along a river it is let grow: rough and pale in places, rank and deep in others (not on Low, for its cost).
      float rank = landClumps(vLocal, 2.2).x;
      meadow *= mix(vec3(1.0), rank > 0.0 ? vec3(1.3, 1.06, 0.66) : vec3(0.62, 0.78, 0.74), smoothstep(0.05, 0.5, abs(rank))); // palette-guard: not a colour
    #endif
    // In tussocks, each light on its crown and dark at its foot, till they are too far off to tell apart.
    // On Low the grass's own strokes stand for them.
    float close = (1.0 - land) * (1.0 - smoothstep(0.08, 0.15, wide));
    if (close > 0.0) {
      #ifdef SURFACE_ENV_MAP
        float tussock = 9.0 * (texture2D(uGrass, vLocal * vec2(0.17, 0.12)).g - texture2D(uGrass, vLocal * vec2(0.17, 0.12) + vec2(0.0, 0.035)).g);
      #else
        float tussock = 5.0 * (grass.g - uGrassMid.g) / uGrassMid.g;
      #endif
      meadow *= 1.0 + clamp(tussock, -0.45, 0.35) * close;
    }
    color = mix(meadow, verge, land) * light + lift;
    // Along the stones it stands thin, in its own shade.
    if (floored) color *= 1.0 - 0.3 * bar;
  }
  // Under the snow of winter (render/snow.ts): none on the water, nor as far up the sand as the waves come, and a river's wet stones stand out of it.
  if (uSnow > 0.0 && dry) {
    float lies = snowOn(n.y);
    float hollow = SNOW_STROKES * snowStrokes(linePlace(vWorld));
    float soft = max(edgeWidth, 0.15);
    if (bar > 0.5) lies *= 1.0 - 0.8 * smoothstep(0.35, 0.6, vDry < 0.5 ? 1.0 : 1.0 - bar + clumps.x + 0.5 * clumps.y);
    else if (vKind < 1.5) {
      float over = -sea - uSurf * (1.35 * reach + 1.2 + 0.9 * sin(ROUND * 9.0 * vLocal.x) + 0.5 * sin(ROUND * 23.0 * vLocal.x + 1.0));
      lies *= smoothstep(-soft, soft, over);
      hollow = max(hollow, 1.0 - smoothstep(0.5 - soft, 0.5 + soft, over));
      if (uSurf * vDry > 0.0) hollow = max(hollow, smoothstep(0.04, 0.1, -dunes(vLocal.x, -sea, 0.25 + edgeWidth)) * 0.8);
    }
    color = mix(color, snowIn(level, hollow, vec3(1.0)), lies); // palette-guard: not a colour
  }
  // Wet by the rain (render/rain/wet.ts).
  if (uWet > 0.0 && dry) color = soaked(color, uWet * (sandy ? 1.0 : 0.5), sandy ? 1.0 : WET_GRASS);
  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface WatersideOptions {
  /** Which water this is. */
  readonly water: 'river' | 'sea';
  /** Whether surf breaks along the waterline, and the sand is wet beside it. */
  readonly surf: boolean;
  /**
   * Draw only chunk-local x in [0, clip): for geometry written past its chunk's edges, so a
   * shape crossing an edge is cut there exactly, half in each chunk (default: no clip).
   */
  readonly clip?: number;
  /** Lie over the plain it covers however far off, where the depth can't tell a few centimetres apart. */
  readonly over?: boolean;
}

/**
 * A waterside material. Geometry attributes: `position`, `normal`; `uv` the position in metres
 * (chunk-local x, lateral); `aKind` SURFACE_WATER, SURFACE_SAND, SURFACE_MEADOW or SURFACE_FLOOR; `aEdge`
 * the distance from the waterline (m), positive out over the water and negative up the beach, but on a
 * meadow how far in from its edge (m), where the land's own grass runs on into it, and on a valley's floor
 * from the border of its gravel (m, above 0 on the gravel). A river's have `aDry` too: how far from the water
 * its ground is (m), and how white the water runs (0–1); a coast's how much of its shore's wandering and surf it has (0–1).
 * Call `advanceWater` once a frame to move the water.
 */
export function createWatersideMaterial(look: Look, textures: BakedTextures, options: WatersideOptions): ShaderMaterial {
  const { wave, finish, mirror } = waterParams(options.water);
  const material = new ShaderMaterial({
    name: 'waterside',
    uniforms: {
      ...skyColorUniforms(look),
      ...waterUniforms(look, textures.waves, options.water),
      uWave: { value: wave },
      uFinish: { value: finish },
      uMirror: { value: mirror },
      uDeep: { value: new Color(options.water === 'sea' ? WATERSIDE.seaWater : WATERSIDE.riverWater) },
      uShallow: { value: new Color(options.water === 'sea' ? WATERSIDE.seaShallow : WATERSIDE.riverShallow) },
      uSand: { value: textures.sand },
      uGrass: { value: textures.grass },
      uTime: { value: 0 },
      uSeaAt: { value: 0 },
      uSurf: { value: options.surf ? 1 : 0 },
      uSurfColor: { value: new Color(WATERSIDE.surf) },
      uMeadow: { value: new Color(WATERSIDE.meadow) },
      uWetSand: { value: new Color(WATERSIDE.wetSand) },
      uGravel: { value: new Color(WATERSIDE.gravel) },
      uPool: { value: new Color(WATERSIDE.riverPool) },
      uWoods: { value: new Color(WATERSIDE.riverWoods) },
      uSeaBed: { value: new Color(WATERSIDE.seaBed) },
      uSandTile: { value: SAND_TILE_M },
      uGrassTile: { value: FIELD_TILE_M },
      uClip: { value: new Vector2(options.clip === undefined ? -NO_CLIP : 0, options.clip ?? NO_CLIP) },
    },
    defines: {
      SNOW_STROKES: SNOW_LIES.strokes.tone.toFixed(2),
      FORM_SAND: LAND_FORM.sand.toFixed(3),
      FORM_MEADOW: LAND_FORM.meadow.toFixed(3),
      FORM_GRASS: LAND_FORM.grass.toFixed(3),
      CREEP_M: GRASS_CREEP_M.valley.toFixed(1),
      MIDDLE_FROM: MIDDLE_BAND_MIN.toFixed(1),
      GROUND_TILE: GROUND_TILE_M.toFixed(1),
      // A river's stones along a chunk, so that they join across its edge (gravel).
      STONES_ROUND: (2 * CHUNK_LENGTH).toFixed(1),
      MEADOW_SWELL: LAND_SWELL.toFixed(1),
      FORM_TONE: LAND_FORM.tone.toFixed(3),
      ROUND: ((2 * Math.PI) / CHUNK_LENGTH).toFixed(8),
      BEACH: BEACH_WIDTH_M.toFixed(1),
      WALL_FROM: SEA_WALL_FADE_FROM_M.toFixed(1),
      WALL_TO: SEA_WALL_FADE_TO_M.toFixed(1),
      SHORE_PERIOD: SHORE.periodS.toFixed(2),
      SHORE_RUN: SHORE.runM.toFixed(2),
      SHORE_BREAK: SHORE.breakM.toFixed(1),
      SHORE_SHALLOWS: SHORE.shallowsM.toFixed(1),
      SHORE_FOAM: SHORE.foamM.toFixed(1),
      SHORE_SEEN: SHORE.seenM.toFixed(1),
      SEA_CALM: SEA_STROKES.calm.toFixed(2),
      SEA_CLOUD: SEA_STROKES.cloud.toFixed(2),
      RELIEF_AT: RELIEF_LAYER.toFixed(1),
      WAVE_TILE: WAVE_TILE_SIZE.toFixed(1),
      SEA_BED: SEA_STROKES.bed.toFixed(2),
      SEA_MID: SEA_STROKES.mid.toFixed(2),
      SEA_MID_FROM: Math.log2(SEA_STROKES.midM[0]).toFixed(3),
      SEA_MID_TO: Math.log2(SEA_STROKES.midM[1]).toFixed(3),
      SEA_LIGHT: SEA_PAINT.light.toFixed(3),
      SEA_DARK: SEA_PAINT.dark.toFixed(3),
      SEA_SPARK: SEA_PAINT.level.toFixed(3),
      SEA_SHADE: SEA_PAINT.shade.toFixed(3),
      SEA_UNDER: SEA_PAINT.under.toFixed(3),
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    ...(options.over ? { polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4 } : {}),
  });
  // The meadow, the banks, the beach and the water receive the sun's cast shadows.
  return reflectSky(look, receiveShadows(look, material));
}

/**
 * Move a waterside material's water to ride time `time` (s): its waves drift (config.ts, WAVES)
 * and the surf rolls; the sea's strokes lie at places of the line, by the train's `distance` (m). Allocates nothing.
 */
export function advanceWater(material: ShaderMaterial, water: 'river' | 'sea', time: number, distance = 0): void {
  advanceWaves(material, water, time);
  (material.uniforms.uSeaAt as { value: number }).value = distance % SEA_STROKES.wrapM;
  (material.uniforms.uTime as { value: number }).value = time;
}

/**
 * Show a slot's mesh with or without anything to draw. A mesh with nothing to draw (its draw
 * range or instance count 0) stays in the render list, unculled, rather than hidden: its
 * buffers and shader are made with the slot's first frame, not when the first river or coast
 * comes into view, so the renderer's resources stay level however the scenery comes and goes.
 * With something to draw, it is culled by its bounds as usual (refresh them first, and its draw range).
 *
 * A range of 0 would still be a draw call, of nothing: some thirty of them a frame away from the water (#302). For one below 0
 * the renderer makes the program and the buffers ready and then draws nothing at all, as it does for no instances (whose own range is their box's, and stays).
 */
export function setDrawn(mesh: Mesh, drawn: boolean): void {
  mesh.visible = true;
  mesh.frustumCulled = drawn;
  if (!drawn && !(mesh instanceof InstancedMesh)) mesh.geometry.setDrawRange(0, -1);
}
