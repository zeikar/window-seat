import { Color, type Mesh, ShaderMaterial, Vector2 } from 'three';
import { CHUNK_LENGTH, FIELD_TILE_M, GRASS_CREEP_M, GROUND_TILE_M, LAND_SWELL, MIDDLE_BAND_MIN, SURF_WIDTH_M } from '../config';
import { LAND_FORM } from '../materials';
import { WATERSIDE } from '../palette';
import type { BakedTextures } from './bake';
import { AERIAL_GLSL } from './atmosphere/aerial';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { WET_GLSL } from './rain/wet';
import { CELL_HASH_GLSL, CREEP_GLSL, RELIEF_GLSL } from './relief';
import { advanceWaves, reflectSky, WATER_GLSL, waterParams, waterUniforms } from './water/waterShading';
import { LOOK_UNIFORMS_GLSL, NORMAL_GLSL, RAMP_GLSL, type Look } from './toon';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The ground by the water, and the water: one material for a river valley's meadow, its gravel
// banks and its river, and for the coast's beach and sea. Water mirrors the sky as the paddies
// do (render/water/waterShading.ts), its waves drifting with the flow; the sea breaks in a line
// of surf along the waterline. Terrain is flat-shaded through the shared ramp. No outlines:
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
/** Surf wobble wavelength along the shore (m); divides CHUNK_LENGTH. */
const SURF_WAVELENGTH_M = 20;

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
uniform float uSurfWidth;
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
uniform float uSandTile;
uniform float uGrassTile;
uniform float uSurfWavelength;
uniform vec2 uClip;
varying vec2 vLocal;
varying float vKind;
varying float vEdge;
varying float vDry;
varying vec3 vNormalW;
varying vec3 vWorld;
${RAMP_GLSL}
${AERIAL_GLSL}
${SKY_COLOR_GLSL}
${WATER_GLSL}
${RELIEF_GLSL}
${CREEP_GLSL}
${CELL_HASH_GLSL}
${SHADOW_FRAGMENT_GLSL}
${WET_GLSL}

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

void main() {
  // Derivatives first, in uniform control flow.
  float edgeWidth = max(fwidth(vEdge), 1e-3);
  vec2 px = fwidth(vLocal);
  float wide = abs(dFdx(vLocal.x));
  // Only this chunk's own stretch: its neighbour draws the rest of a shape that crosses the edge.
  if (vLocal.x < uClip.x || vLocal.x >= uClip.y) discard;
  vec3 n = normalize(vNormalW);
  // N·L × the sun's cast shadow, which lands in the shadow band.
  // The sun's cast shadow here: it darkens the diffuse into the shadow band, and hides the glint.
  float sunLit = sunShadow();
  // The land leans the light either side of that (render/relief.ts), the sand in hummocks and the
  // meadow, seen from high above, in broad swells (not on Low, for its cost); water is level.
  // A valley's floor is gravel past a border ragged with its clumps and its grain, and meadow before it.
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
  bool sandy = vKind < 1.5 || bar > 0.5;
  float form = 0.0;
  // Over the edge of a valley the land's own grass runs on, some way down its side and here more, there less.
  float land = 0.0;
  if (vKind > 1.5 && !floored && vEdge < CREEP_M) land = 1.0 - smoothstep(0.35, 1.0, vEdge / (CREEP_M * (0.3 + 0.7 * creep(vLocal.y))));
  // It lies there as flat as before the edge, so a low sun leaves the slope along the tongues too and not along a rule.
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), land)); // palette-guard: not a colour
  #ifdef SURFACE_ENV_MAP
    if (vKind > 0.5) form = (sandy ? FORM_SAND : FORM_MEADOW) * landForm(landClumps(vLocal, sandy ? 1.0 : MEADOW_SWELL));
    if (land > 0.0) form = mix(form, FORM_GRASS * landForm(landClumps(vLocal, 1.0)), land);
  #else
    if (vKind > 0.5 && sandy) form = FORM_SAND * landForm(bar > 0.5 ? clumps : landClumps(vLocal, 1.0));
  #endif
  float level = clamp(rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0) * sunLit) + form * sunLit, 0.0, 1.0);
  vec3 light = (mix(uShadowTint, uSunColor, level) + uAmbient) * (1.0 + FORM_TONE * form);
  vec3 lift = (1.0 - level) * uShadowLift * uShadowTint;

  vec3 color;
  if (vKind < 0.5) {
    // Water: its own colour, shallow over the sand and where one looks down at a river's bed,
    // and the sky it mirrors.
    vec3 ray = vWorld - cameraPosition;
    float steep = -ray.y / length(ray);
    float shallow = max(exp(-max(vEdge, 0.0) * 0.04), clamp(1.2 * steep - 0.08, 0.0, 0.8));
    vec3 body = mix(uDeep, uShallow, shallow) * light + lift;
    vec2 slope = waterSlope(vLocal, uWave);
    color = waterShade(slope, ray, body, uFinish, uMirror, sunLit);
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
    // Surf along the waterline, its edge rolling back and forth.
    float wobble = 0.35 * sin(vLocal.x * 6.2831853 / uSurfWavelength + uTime * 1.3) + 0.25 * sin(uTime * 0.7);
    float surf = 1.0 - smoothstep(uSurfWidth * (0.75 + wobble) - edgeWidth, uSurfWidth * (0.75 + wobble) + edgeWidth, vEdge);
    color = mix(color, uSurfColor * light + lift, surf * uSurf);
  } else if (bar > 0.5) {
    // A river's gravel, dark by the water.
    color = gravel(vLocal, 1.6 * clumps.x, px) * mix(uWetSand, vec3(1.0), smoothstep(0.1, 0.9, vDry)) * light + lift; // palette-guard: not a colour
  } else if (vKind < 1.5) {
    // Sand and gravel, darker where the waves wet it.
    vec3 sand = texture2D(uSand, vLocal / uSandTile).rgb * uSandTint;
    float wet = (1.0 - smoothstep(0.0, uSurfWidth * 2.5, -vEdge)) * uSurf;
    color = mix(sand, sand * uWetSand, wet) * light + lift;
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
  // Wet by the rain (render/rain/wet.ts).
  if (uWet > 0.0 && vKind > 0.5) color = soaked(color, uWet * (sandy ? 1.0 : 0.5), sandy ? 1.0 : WET_GRASS);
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
}

/**
 * A waterside material. Geometry attributes: `position`, `normal`; `uv` the position in metres
 * (chunk-local x, lateral); `aKind` SURFACE_WATER, SURFACE_SAND, SURFACE_MEADOW or SURFACE_FLOOR; `aEdge`
 * the distance from the waterline (m), positive out over the water and negative up the beach, but on a
 * meadow how far in from its edge (m), where the land's own grass runs on into it, and on a valley's floor
 * from the border of its gravel (m, above 0 on the gravel). A river's have `aDry` too: how far from the water
 * its ground is (m), and how white the water runs (0–1).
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
      uSurf: { value: options.surf ? 1 : 0 },
      uSurfWidth: { value: SURF_WIDTH_M },
      uSurfColor: { value: new Color(WATERSIDE.surf) },
      uMeadow: { value: new Color(WATERSIDE.meadow) },
      uWetSand: { value: new Color(WATERSIDE.wetSand) },
      uGravel: { value: new Color(WATERSIDE.gravel) },
      uPool: { value: new Color(WATERSIDE.riverPool) },
      uWoods: { value: new Color(WATERSIDE.riverWoods) },
      uSandTile: { value: SAND_TILE_M },
      uGrassTile: { value: FIELD_TILE_M },
      uSurfWavelength: { value: SURF_WAVELENGTH_M },
      uClip: { value: new Vector2(options.clip === undefined ? -NO_CLIP : 0, options.clip ?? NO_CLIP) },
    },
    defines: {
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
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  // The meadow, the banks, the beach and the water receive the sun's cast shadows.
  return reflectSky(look, receiveShadows(look, material));
}

/**
 * Move a waterside material's water to ride time `time` (s): its waves drift (config.ts, WAVES)
 * and the surf rolls. Allocates nothing.
 */
export function advanceWater(material: ShaderMaterial, water: 'river' | 'sea', time: number): void {
  advanceWaves(material, water, time);
  (material.uniforms.uTime as { value: number }).value = time;
}

/**
 * Show a slot's mesh with or without anything to draw. A mesh with nothing to draw (its draw
 * range or instance count 0) stays in the render list, unculled, rather than hidden: its
 * buffers and shader are made with the slot's first frame, not when the first river or coast
 * comes into view, so the renderer's resources stay level however the scenery comes and goes.
 * With something to draw, it is culled by its bounds as usual (refresh them first).
 */
export function setDrawn(mesh: Mesh, drawn: boolean): void {
  mesh.visible = true;
  mesh.frustumCulled = drawn;
}
