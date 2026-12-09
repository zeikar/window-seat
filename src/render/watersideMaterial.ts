import { Color, type Mesh, ShaderMaterial, Vector2 } from 'three';
import { FIELD_TILE_M, SURF_WIDTH_M } from '../config';
import { ALBEDO, WATERSIDE } from '../palette';
import type { BakedTextures } from './bake';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { AERIAL_GLSL, LOOK_UNIFORMS_GLSL, NORMAL_GLSL, RAMP_GLSL, type Look } from './toon';
import { SKY_COLOR_GLSL, skyColorUniforms } from './worldMaterials';

// The ground by the water, and the water: one material for a river valley's meadow, its gravel
// banks and its river, and for the coast's beach and sea. Water mirrors the painted sky as the
// paddies do (more as the view grazes it), over a baked water texture drifting with the flow;
// the sea breaks in a line of surf along the waterline. Terrain is flat-shaded through the
// shared ramp. No outlines: terrain has none.

/** `aKind` of a vertex: what the surface is there. */
export const SURFACE_WATER = 0;
export const SURFACE_SAND = 1;
export const SURFACE_MEADOW = 2;

/** Sand texture tile (m); divides CHUNK_LENGTH, so the sand runs on across chunk edges. */
const SAND_TILE_M = 4;
/** A clip far beyond any chunk: no clip at all (m). */
const NO_CLIP = 1e9;
/** Surf wobble wavelength along the shore (m); divides CHUNK_LENGTH. */
const SURF_WAVELENGTH_M = 20;

const VERTEX = /* glsl */ `
attribute float aKind;
attribute float aEdge;
varying vec2 vLocal;
varying float vKind;
varying float vEdge;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec3 vViewPos;
${NORMAL_GLSL}
${SHADOW_VERTEX_GLSL}

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * world;
  vWorld = world.xyz;
  vViewPos = mv.xyz;
  vNormalW = normalize(transformNormal(mat3(modelMatrix), normal));
  sunShadowVertex(vWorld, vNormalW, -mv.z);
  vLocal = uv;
  vKind = aKind;
  vEdge = aEdge;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uWater;
uniform sampler2D uSand;
uniform sampler2D uGrass;
uniform float uTime;
uniform vec2 uDrift;
uniform float uWaterTile;
uniform vec3 uWaterTint;
uniform vec2 uMirror;
uniform float uGlint;
uniform float uSurf;
uniform float uSurfWidth;
uniform vec3 uSurfColor;
uniform vec3 uMeadow;
uniform vec3 uGrassMid;
uniform vec3 uWetSand;
uniform float uSandTile;
uniform float uGrassTile;
uniform float uSurfWavelength;
uniform vec2 uClip;
varying vec2 vLocal;
varying float vKind;
varying float vEdge;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec3 vViewPos;
${RAMP_GLSL}
${AERIAL_GLSL}
${SKY_COLOR_GLSL}
${SHADOW_FRAGMENT_GLSL}

void main() {
  // Derivatives first, in uniform control flow.
  float edgeWidth = max(fwidth(vEdge), 1e-3);
  // Only this chunk's own stretch: its neighbour draws the rest of a shape that crosses the edge.
  if (vLocal.x < uClip.x || vLocal.x >= uClip.y) discard;
  vec3 n = normalize(vNormalW);
  // N·L × the sun's cast shadow, which lands in the shadow band.
  // The sun's cast shadow here: it darkens the diffuse into the shadow band, and hides the glint.
  float sunLit = sunShadow();
  float level = rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0) * sunLit);
  vec3 light = mix(uShadowTint, uSunColor, level) + uAmbient;
  vec3 lift = (1.0 - level) * uShadowLift * uShadowTint;

  vec3 color;
  if (vKind < 0.5) {
    // Water: its painted colour drifting with the flow, mirroring the sky.
    vec2 uv = (vLocal - uDrift) / uWaterTile;
    vec3 painted = texture2D(uWater, uv).rgb;
    float ripple = (painted.r + painted.g + painted.b) / 3.0;
    vec3 water = uWaterTint * (0.6 + 0.8 * ripple);
    vec3 dir = normalize(vWorld - cameraPosition);
    vec3 mirrored = vec3(dir.x, -dir.y, dir.z);
    vec3 sky = skyColor(mirrored);
    float fresnel = mix(uMirror.x, uMirror.y, pow(1.0 - max(-dir.y, 0.0), 5.0));
    color = mix(water * light + lift, sky * (0.82 + 0.4 * ripple), fresnel);
    // The sun's path across the water, broken by the ripples.
    float glint = pow(max(dot(mirrored, uSunDir), 0.0), 40.0) * (0.2 + ripple) * sunLit;
    color = mix(color, uSunGlow, clamp(glint * uGlint, 0.0, 1.0));
    // Surf along the waterline, its edge rolling back and forth.
    float wobble = 0.35 * sin(vLocal.x * 6.2831853 / uSurfWavelength + uTime * 1.3) + 0.25 * sin(uTime * 0.7);
    float surf = 1.0 - smoothstep(uSurfWidth * (0.75 + wobble) - edgeWidth, uSurfWidth * (0.75 + wobble) + edgeWidth, vEdge);
    color = mix(color, uSurfColor * light + lift, surf * uSurf);
  } else if (vKind < 1.5) {
    // Sand and gravel, darker where the waves wet it.
    vec3 sand = texture2D(uSand, vLocal / uSandTile).rgb;
    float wet = (1.0 - smoothstep(0.0, uSurfWidth * 2.5, -vEdge)) * uSurf;
    color = mix(sand, sand * uWetSand, wet) * light + lift;
  } else {
    // Meadow: grass strokes softened into a flat, lush green.
    vec3 grass = texture2D(uGrass, vLocal / uGrassTile).rgb;
    color = mix(uGrassMid, grass, 0.45) * uMeadow * light + lift;
  }
  gl_FragColor = vec4(aerial(color, length(vViewPos)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface WatersideOptions {
  /** The water's own colour under its reflection (palette.ts, WATERSIDE). */
  readonly water: number;
  /** The baked water texture's tile (m); divides CHUNK_LENGTH. */
  readonly waterTile: number;
  /** How much of the sky the water mirrors, looking straight down and at a grazing angle (0–1). */
  readonly mirror: readonly [number, number];
  /** How brightly the sun's path shows on the water (0 none). */
  readonly glint: number;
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
 * (chunk-local x, lateral); `aKind` SURFACE_WATER, SURFACE_SAND or SURFACE_MEADOW; `aEdge` the
 * distance from the waterline (m), positive out over the water and negative up the beach.
 * Call `advanceWater` once a frame to move the water.
 */
export function createWatersideMaterial(look: Look, textures: BakedTextures, options: WatersideOptions): ShaderMaterial {
  const material = new ShaderMaterial({
    name: 'waterside',
    uniforms: {
      ...skyColorUniforms(look),
      uWater: { value: textures.paddyWater },
      uSand: { value: textures.sand },
      uGrass: { value: textures.grass },
      uTime: { value: 0 },
      uDrift: { value: new Vector2() },
      uWaterTile: { value: options.waterTile },
      uWaterTint: { value: new Color(options.water) },
      uMirror: { value: new Vector2(options.mirror[0], options.mirror[1]) },
      uGlint: { value: options.glint },
      uSurf: { value: options.surf ? 1 : 0 },
      uSurfWidth: { value: SURF_WIDTH_M },
      uSurfColor: { value: new Color(WATERSIDE.surf) },
      uMeadow: { value: new Color(WATERSIDE.meadow) },
      uGrassMid: { value: new Color(ALBEDO.grass[1]) },
      uWetSand: { value: new Color(WATERSIDE.wetSand) },
      uSandTile: { value: SAND_TILE_M },
      uGrassTile: { value: FIELD_TILE_M },
      uSurfWavelength: { value: SURF_WAVELENGTH_M },
      uClip: { value: new Vector2(options.clip === undefined ? -NO_CLIP : 0, options.clip ?? NO_CLIP) },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  // The meadow, the banks, the beach and the water receive the sun's cast shadows.
  return receiveShadows(look, material);
}

/**
 * Move a waterside material's water to ride time `time` (s): the painted water drifts at
 * `flow` (m/s, along the line and away from it), wrapped to the water's tile so it stays
 * precise however long the ride, and the surf rolls. Allocates nothing.
 */
export function advanceWater(material: ShaderMaterial, time: number, flowX: number, flowY: number): void {
  const u = material.uniforms;
  const tile = u.uWaterTile?.value as number;
  const drift = u.uDrift?.value as Vector2;
  drift.x = (flowX * time) % tile;
  drift.y = (flowY * time) % tile;
  (u.uTime as { value: number }).value = time;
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
