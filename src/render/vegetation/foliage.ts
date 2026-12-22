import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  NormalBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  Vector2,
  ZeroFactor,
  type IUniform,
} from 'three';
import { LEAF_CARDS, TREE_WIND, WIND } from '../../config';
import { LEAVES } from '../../materials';
import { FOREST } from '../../palette';
import { AERIAL_GLSL } from '../atmosphere/aerial';
import { LEAF_LAYER, MAP_LAYERS, MAP_TILE_SIZE, type MapTextures } from '../bakeMaps';
import { SKY_LIGHT_GLSL, skyLightUniforms } from '../light/ibl';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from '../light/shadows';
import { LOOK_UNIFORMS_GLSL, SURFACE_RAMP_GLSL, type Look } from '../surface';
import { skyColorUniforms } from '../worldMaterials';
import { LEAF_CLUSTER_REACH, LEAF_TILES } from './leafBake';
import { MASS_CURVE, PART_KIND, type TreePart } from './treeForms';
import { Wind } from './wind';

/*
 * The leaf cards (#65; PLAN §6, "Vegetation"): how a tree's parts (treeForms.ts) are drawn from
 * Medium up. An instance is one part: a mass of leaves, drawn as a few overlapping quads of the
 * baked leaf clusters (leafBake.ts), or a length of trunk, drawn as the same quads end to end.
 *
 * - The part is packed into the instance matrix's sixteen numbers ({@link packPart}), so a slot's
 *   trees, trunks and all, are one draw of one material with no attribute of their own.
 * - The quads face the line, as the window does, each a little nearer than the last, so none ever
 *   cuts or changes places with another. The vertex shader lays them out in the mass's ellipse
 *   ({@link leafCard} mirrors it) and turns and mirrors each one's cluster.
 * - The light: the normal runs linearly over the whole mass, out of the crown's centre
 *   ({@link leafNormal}; treeForms.ts, partNormal), so a crown turns from light to shadow as one
 *   round thing whatever cards it is made of; a painted leaf tilts it a little, which breaks the
 *   edge up into leaves. The surface family's ramp, the sky's light, the haze and the grass's back
 *   light do the rest, in the palette's greens (FOREST).
 * - The edges: the coverage is sharpened to a pixel's width and goes to the MSAA samples
 *   (alpha-to-coverage), and grows with the mip level, so a far crown neither shimmers nor thins.
 * - The wind: the grass's (wind.ts), bending the whole tree by its height and shifting each card a
 *   little in its own time.
 * - The sun's shadow: the same shader, depth only ({@link createLeafDepthMaterial}).
 */

/** A leaf card's half-size, as a share of its mass's longer half-width. */
const CARD_SIZE = 0.62;
/** Of a dense preset's smaller, more numerous cards. */
const CARD_SIZE_DENSE = 0.54;
/** How far apart a mass's cards stand towards the line (m). */
const CARD_STEP_M = 0.05;
const GOLDEN_ANGLE = 2.399963;
const GOLDEN_RATIO = 0.618034;
/** A conifer's skirts of boughs hang side by side, the outer ones lower: a card's share of its tier's height. */
const SKIRT_HEIGHT = 0.8;

/** The share for a preset's number of quads. */
export function cardSize(quads: number): number {
  return quads >= LEAF_CARDS.dense ? CARD_SIZE_DENSE : CARD_SIZE;
}

/** Pack a part into sixteen numbers (the instance matrix's columns) at `offset`. */
export function packPart(p: Readonly<TreePart>, out: { [i: number]: number }, offset: number): void {
  out[offset] = p.x;
  out[offset + 1] = p.y;
  out[offset + 2] = p.z;
  out[offset + 3] = p.kind;
  out[offset + 4] = p.ox;
  out[offset + 5] = p.oy;
  out[offset + 6] = p.oz;
  out[offset + 7] = p.tone;
  out[offset + 8] = p.rx;
  out[offset + 9] = p.ry;
  out[offset + 10] = p.roll;
  out[offset + 11] = p.light;
  out[offset + 12] = p.seed;
  out[offset + 13] = 0;
  out[offset + 14] = 0;
  out[offset + 15] = 0;
}

/**
 * Card `i` of `quads` in a mass, mirroring the vertex shader: its middle and half-size (m) in the
 * mass's own axes, before its roll. The leaves in it reach LEAF_CLUSTER_REACH of its half-size, so
 * all of them stay inside `rx`, `ry`.
 */
export function leafCard(p: Readonly<TreePart>, i: number, quads: number): { x: number; y: number; halfX: number; halfY: number } {
  const hangs = p.kind === PART_KIND.conifer;
  const size = cardSize(quads) * Math.max(p.rx, p.ry);
  const halfX = Math.min(size, p.rx);
  const halfY = Math.min(size, p.ry * (hangs ? SKIRT_HEIGHT : 1));
  const reachX = p.rx - LEAF_CLUSTER_REACH * halfX;
  const reachY = p.ry - LEAF_CLUSTER_REACH * halfY;
  if (hangs) {
    const u = ((i * GOLDEN_RATIO + p.seed) % 1) * 2 - 1;
    return { x: u * reachX, y: (0.8 - 1.6 * Math.abs(u)) * reachY, halfX, halfY };
  }
  const angle = i * GOLDEN_ANGLE + p.seed * Math.PI * 2;
  const r = Math.sqrt((i + 0.35) / quads);
  return { x: Math.cos(angle) * r * reachX, y: Math.sin(angle) * r * reachY, halfX, halfY };
}

/** The crown's normal (not unit) at a corner (−1…1) of card `i`, as the vertex shader has it: the CPU mirror of its `vNormalW`, in the chunk's frame. */
export function leafNormal(p: Readonly<TreePart>, i: number, quads: number, cornerX: number, cornerY: number): { x: number; y: number; z: number } {
  const card = leafCard(p, i, quads);
  const u = (card.x + cornerX * card.halfX) / p.rx;
  const v = (card.y + cornerY * card.halfY) / p.ry;
  const c = Math.cos(p.roll);
  const s = Math.sin(p.roll);
  return { x: p.ox + MASS_CURVE * (c * u - s * v), y: p.oy + MASS_CURVE * (s * u + c * v), z: p.oz };
}

/** One part's cards: `quads` quads, `position` being (corner x, corner y, card). */
export function cardGeometry(quads: number): BufferGeometry {
  const positions = new Float32Array(quads * 12);
  const index = new Uint16Array(quads * 6);
  for (let q = 0; q < quads; q++) {
    positions.set([-1, -1, q, 1, -1, q, 1, 1, q, -1, 1, q], q * 12);
    // The nearest card first, so the ones behind it are hidden before they are shaded.
    const v = (quads - 1 - q) * 4;
    index.set([v, v + 1, v + 2, v, v + 2, v + 3], q * 6);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(positions, 3));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

const f = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

const LEAF_VERTEX = /* glsl */ `
// How many cards a part has, and their size (cardSize).
uniform vec2 uLeafCards;
uniform vec2 uWindDir;
uniform float uWindLean;
uniform float uWindGust;
uniform vec2 uGustOffset;
uniform float uFlutterPhase;
uniform sampler2DArray uGustMaps;
uniform float uGustLayer;
uniform float uGustOrigin;
varying vec3 vLeafUv;
varying vec3 vCard;
#ifndef LEAF_DEPTH
  uniform vec3 uSunDir;
  uniform vec3 uLeafColors[LEAF_COLORS];
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying vec4 vLeafAxes;
  varying vec3 vShade0;
  varying vec3 vShade1;
  varying vec3 vShade2;
  varying vec3 vShade3;
  varying vec3 vSky;
  varying vec2 vMass;
  ${SHADOW_VERTEX_GLSL}
  ${SKY_LIGHT_GLSL}
#endif

void main() {
  // The part (packPart): its middle, kind, facing, tone, size, roll, lightness and own number.
  vec3 middle = instanceMatrix[0].xyz;
  float kind = instanceMatrix[0].w;
  vec2 size = instanceMatrix[2].xy;
  float roll = instanceMatrix[2].z;
  float seed = instanceMatrix[3].x;
  float card = position.z;
  bool bark = kind > 2.5;
  float own = fract(seed * 61.7 + card * 0.61803);

  // The card, in the part's own axes (leafCard mirrors it).
  vec2 at;
  vCard = vec3(0.0);
  // The directions its cluster's right and up lie along.
  vec2 right = vec2(1.0, 0.0);
  vec2 up = vec2(0.0, 1.0);
  if (bark) {
    // A length of trunk: the cards end to end, tapering, with a slight curve of its own.
    float t = (card + position.y * 0.5 + 0.5) / uLeafCards.x;
    float curve = sin(t * 3.0 + seed * 6.283185) * 0.35;
    at = vec2((position.x * (1.0 - 0.55 * t) * (1.0 + 0.5 * exp(-t * 18.0)) + curve * t) * size.x, t * size.y);
    vLeafUv = vec3(position.x * 0.18 + seed * 7.0, t * size.y * 0.35, LEAF_BARK_LAYER);
  } else {
    bool hangs = kind > 0.5 && kind < 1.5;
    vec2 halfSize = min(vec2(uLeafCards.y * max(size.x, size.y)), vec2(size.x, hangs ? size.y * LEAF_SKIRT : size.y));
    vec2 reach = size - LEAF_REACH * halfSize;
    float angle = card * ${GOLDEN_ANGLE} + seed * 6.283185307;
    float across = fract(card * ${GOLDEN_RATIO} + seed) * 2.0 - 1.0;
    vec2 off = hangs
      ? vec2(across, 0.8 - 1.6 * abs(across)) * reach
      : vec2(cos(angle), sin(angle)) * sqrt((card + 0.35) / uLeafCards.x) * reach;
    at = off + position.xy * halfSize;
    // Its cluster: one of the layer's, turned and mirrored (a conifer's sprays hang, so little).
    float turn = (own - 0.5) * (kind < 0.5 ? 2.2 : 0.24);
    right = vec2(cos(turn), sin(turn));
    up = vec2(-right.y, right.x);
    if (fract(own * 17.3) < 0.5) right = -right;
    vec2 uv = vec2(dot(right, position.xy), dot(up, position.xy));
    vCard.xy = uv;
    vec2 tile = floor(vec2(fract(own * 5.1), fract(own * 9.7)) * LEAF_TILES);
    vLeafUv = vec3((tile + uv * 0.5 + 0.5) / LEAF_TILES, LEAF_FIRST_LAYER + kind);
  }
  vCard.z = bark ? 1.0 : 0.0;
  float rc = cos(roll);
  float rs = sin(roll);
  vec3 local = middle + vec3(rc * at.x - rs * at.y, rs * at.x + rc * at.y, bark ? 0.0 : (card - 0.5 * uLeafCards.x) * LEAF_STEP);

  // The wind: the tree bends as the gusts pass over the ground it stands on, by its height; each
  // card shifts in its own time.
  vec2 ground = vec2(uGustOrigin + middle.x, -middle.z);
  vec2 gust = textureLod(uGustMaps, vec3(ground / WIND_TILE + uGustOffset, uGustLayer), 0.0).rg;
  vec2 dir = normalize(uWindDir + vec2(-uWindDir.y, uWindDir.x) * (gust.y - 0.5) * 0.8);
  float bend = TREE_BEND * (uWindLean + uWindGust * gust.x) * pow(max(local.y, 0.0) / TREE_BEND_AT, TREE_BEND_POWER);
  vec2 sway = dir * bend;
  if (!bark) sway += vec2(sin(uFlutterPhase + own * 6.283185), 0.5 * sin(uFlutterPhase + own * 23.0)) * TREE_FLUTTER;
  local += vec3(sway.x, 0.0, -sway.y);

  vec4 world = modelMatrix * vec4(local, 1.0);
  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  #ifndef LEAF_DEPTH
    vec2 on = bark ? vec2(position.x * 0.9, 0.0) : at / size;
    vec3 n = instanceMatrix[1].xyz + LEAF_CURVE * vec3(rc * on.x - rs * on.y, rs * on.x + rc * on.y, 0.0);
    mat3 turnWorld = mat3(modelMatrix);
    vNormalW = turnWorld * n;
    vWorld = world.xyz;
    vLeafAxes = vec4(
      (turnWorld * vec3(rc * right.x - rs * right.y, rs * right.x + rc * right.y, 0.0)).xy,
      (turnWorld * vec3(rc * up.x - rs * up.y, rs * up.x + rc * up.y, 0.0)).xy
    );
    // The tree's own green: between its kind's two ends.
    int set = int(kind + 0.5) * 8;
    float tone = instanceMatrix[1].w;
    vShade0 = mix(uLeafColors[set], uLeafColors[set + 4], tone);
    vShade1 = mix(uLeafColors[set + 1], uLeafColors[set + 5], tone);
    vShade2 = mix(uLeafColors[set + 2], uLeafColors[set + 6], tone);
    vShade3 = mix(uLeafColors[set + 3], uLeafColors[set + 7], tone);
    vMass = vec2(instanceMatrix[2].w, bark ? 0.0 : at.y / size.y);
    vec3 unit = normalize(vNormalW);
    vSky = skyLight(unit);
    // Its cast shadow is read a step towards the sun, past its own mass's leaves.
    sunShadowVertex(vWorld + uSunDir * LEAF_SELF_SHADOW, unit, -mv.z);
  #endif
}
`;

/** The coverage, sharpened to a pixel's width: 0.5 at the painted leaf's edge. */
const LEAF_ALPHA_GLSL = /* glsl */ `
uniform sampler2DArray uGustMaps;
varying vec3 vLeafUv;
// Where on its cluster (−1…1 across and up), and whether it is bark.
varying vec3 vCard;
float leafCoverage(float painted) {
  // A cluster's coverage averages out as its texels shrink: grown back by the mip level.
  vec2 texels = vLeafUv.xy * LEAF_TEXELS;
  vec2 dx = dFdx(texels);
  vec2 dy = dFdy(texels);
  float lod = max(0.5 * log2(max(dot(dx, dx), dot(dy, dy))), 0.0);
  // A turned card's corners lie over its neighbours' leaves: none of those are its own.
  float own = step(max(abs(vCard.x), abs(vCard.y)), 1.0);
  float a = painted * (1.0 + 0.3 * lod) * own;
  return mix(clamp((a - LEAF_CUT) / max(fwidth(a), 1e-3) + 0.5, 0.0, 1.0), 1.0, vCard.z);
}
`;

const LEAF_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec4 vLeafAxes;
varying vec3 vShade0;
varying vec3 vShade1;
varying vec3 vShade2;
varying vec3 vShade3;
varying vec3 vSky;
varying vec2 vMass;
${LEAF_ALPHA_GLSL}
${AERIAL_GLSL}
${SURFACE_RAMP_GLSL}
${SHADOW_FRAGMENT_GLSL}

void main() {
  vec4 leaf = texture(uGustMaps, vLeafUv);
  float coverage = leafCoverage(leaf.a);
  #ifdef LEAF_MSAA
    if (coverage < 0.04) discard;
  #else
    if (coverage < 0.5) discard;
    coverage = 1.0;
  #endif

  // How light the leaves are painted: the cluster's own, over the crown's, each mass from a dark
  // foot to a light head, so one stands out from the next without a line.
  float painted = vCard.z > 0.5 ? leaf.r * 0.7 : leaf.b * 0.6 + vMass.x * 0.4 + vMass.y * 0.3 - 0.05;
  float t = clamp(painted, 0.0, 1.0) * 3.0;
  vec3 base = t < 1.0 ? mix(vShade0, vShade1, t) : (t < 2.0 ? mix(vShade1, vShade2, t - 1.0) : mix(vShade2, vShade3, t - 2.0));

  // The crown's normal, tilted by the leaf's.
  vec2 tilt = (leaf.rg * 2.0 - 1.0) * (1.0 - vCard.z);
  vec3 n = normalize(normalize(vNormalW) + vec3(vLeafAxes.xy * tilt.x + vLeafAxes.zw * tilt.y, 0.0) * LEAF_NORMAL);
  float ndl = clamp((dot(n, uSunDir) + LEAF_WRAP) / (1.0 + LEAF_WRAP), 0.0, 1.0);
  float shadow = sunShadow();
  float level = surfaceRamp(ndl * shadow, LEAF_SOFTNESS);
  #ifdef SURFACE_SHADOWS
    level = min(level, surfaceRamp(ndl, LEAF_SOFTNESS));
  #endif
  float occlusion = mix(LEAF_OCCLUSION, 1.0, clamp(painted * 1.4, 0.0, 1.0));
  vec3 tint = uShadowTint * vSky;
  vec3 light = mix(tint * occlusion, uSunColor, level) + uAmbient * vSky * occlusion;
  vec3 color = base * light + (1.0 - level) * uShadowLift * tint;

  // Back light through the leaves, seen against the sun, most at the crown's sunny side.
  vec3 v = normalize(cameraPosition - vWorld);
  float back = pow(clamp(dot(-v, uSunDir), 0.0, 1.0), LEAF_BACK_POWER);
  color += base * uSunColor * (back * LEAF_BACK * (1.0 - vCard.z) * ndl * shadow);

  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), coverage);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const LEAF_DEPTH_FRAGMENT = /* glsl */ `
${LEAF_ALPHA_GLSL}
void main() {
  if (leafCoverage(texture(uGustMaps, vLeafUv).a) < 0.5) discard;
  gl_FragColor = vec4(1.0);
}
`;

/** The palette's greens, two ends of four shades each in PART_KIND's order, then bark's (its culms' at the far end). */
function leafColors(): Color[] {
  const bark = [...FOREST.bark, FOREST.bark[2]];
  const culm = [FOREST.bamboo[0], FOREST.bamboo[0], FOREST.bamboo[1], FOREST.bamboo[2]];
  return [FOREST.broadleaf, FOREST.broadleafWarm, FOREST.cedar, FOREST.cedarWarm, FOREST.bamboo, FOREST.broadleafWarm, bark, culm].flatMap((list) => list.map((c) => new Color(c)));
}

/**
 * The target's alpha is the depth edges' mask (render/post/edges.ts), 1 where nothing is inked,
 * while alpha-to-coverage needs the leaf's coverage there. So the colour is written as it is, and
 * the alpha as `coverage + (1 − coverage) × what was there`: 1 over the sky, the ridges and the
 * ground whatever the coverage, and 1 inside a leaf over an inked house.
 */
const KEEP_MASK = {
  blendEquation: AddEquation,
  blendSrc: OneFactor,
  blendDst: ZeroFactor,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: OneMinusSrcAlphaFactor,
} as const;

/** Where the leaf's painted coverage is its edge. */
const LEAF_CUT = 0.45;

const LEAF_DEFINES: Readonly<Record<string, string>> = {
  LEAF_REACH: f(LEAF_CLUSTER_REACH),
  LEAF_SKIRT: f(SKIRT_HEIGHT),
  LEAF_TILES: f(LEAF_TILES),
  LEAF_FIRST_LAYER: f(LEAF_LAYER),
  LEAF_BARK_LAYER: f(MAP_LAYERS.indexOf('woodGrain') * 2 + 1),
  LEAF_STEP: f(CARD_STEP_M),
  LEAF_CURVE: f(MASS_CURVE),
  LEAF_CUT: f(LEAF_CUT),
  LEAF_TEXELS: f(MAP_TILE_SIZE),
  LEAF_COLORS: '32',
  WIND_TILE: f(WIND.gustTileM),
  TREE_BEND: f(TREE_WIND.bendM),
  TREE_BEND_AT: f(TREE_WIND.atM),
  TREE_BEND_POWER: f(TREE_WIND.power),
  TREE_FLUTTER: f(TREE_WIND.flutterM),
};

/** The foliage of a world: its wind and the uniforms every slot's materials share. */
export interface FoliageKit {
  readonly wind: Wind;
  readonly shared: Record<string, IUniform>;
  /** How many cards a part has and their size, for every slot at once ({@link setLeafCards}). */
  readonly cards: IUniform<Vector2>;
}

export function createFoliageKit(look: Look, maps: MapTextures): FoliageKit {
  const wind = new Wind(maps.layers);
  skyLightUniforms(look);
  const cards: IUniform<Vector2> = { value: new Vector2(LEAF_CARDS.quads, cardSize(LEAF_CARDS.quads)) };
  return { wind, cards, shared: { ...skyColorUniforms(look), ...wind.uniforms, uLeafCards: cards, uLeafColors: { value: leafColors() } } };
}

/**
 * Put a preset's number of cards in force. A uniform, not a define: the shadow pass's programs are
 * made by drawing it (Engine.setQuality, at the first switch to each number of cascades), so a
 * preset must not need another.
 */
export function setLeafCards(kit: FoliageKit, quads: number): void {
  kit.cards.value.set(quads, cardSize(quads));
}

/** A slot's leaf-card materials: its cards' and the shadow pass's, sharing the slot's place in the gusts (`gustOrigin`). */
export function createLeafMaterials(look: Look, kit: FoliageKit, gustOrigin: IUniform<number>): { cards: ShaderMaterial; depth: ShaderMaterial } {
  const cards = receiveShadows(
    look,
    new ShaderMaterial({
      name: 'leaves',
      uniforms: { ...kit.shared, uGustOrigin: gustOrigin },
      defines: {
        ...LEAF_DEFINES,
        LEAF_SOFTNESS: f(LEAVES.rampSoftness),
        LEAF_WRAP: f(LEAVES.wrap),
        LEAF_NORMAL: f(LEAVES.leafNormal),
        LEAF_OCCLUSION: f(LEAVES.occlusion),
        LEAF_BACK: f(LEAVES.translucency),
        LEAF_BACK_POWER: f(LEAVES.translucencyPower),
        LEAF_SELF_SHADOW: f(LEAVES.selfShadowM),
      },
      vertexShader: LEAF_VERTEX,
      fragmentShader: LEAF_FRAGMENT,
      side: DoubleSide,
      ...KEEP_MASK,
    }),
  );
  const depth = new ShaderMaterial({
    name: 'leaves-depth',
    uniforms: { ...kit.wind.uniforms, uLeafCards: kit.cards, uGustOrigin: gustOrigin },
    defines: { ...LEAF_DEFINES, LEAF_DEPTH: '' },
    vertexShader: LEAF_VERTEX,
    fragmentShader: LEAF_DEPTH_FRAGMENT,
    side: DoubleSide,
  });
  return { cards, depth };
}

/**
 * Put a preset in force on a slot's cards: whether MSAA takes their coverage, and where the sky's
 * light is read. The defines are always added anew, after the shadows': three keys a program by
 * their order too, so coming back to a preset must leave them in the order it first had.
 */
export function setLeafQuality(cards: ShaderMaterial, msaa: boolean, skyMap: boolean): void {
  delete cards.defines.LEAF_MSAA;
  delete cards.defines.SKY_LIGHT_MAP;
  if (msaa) cards.defines.LEAF_MSAA = '';
  if (skyMap) cards.defines.SKY_LIGHT_MAP = '';
  cards.alphaToCoverage = msaa;
  cards.blending = msaa ? CustomBlending : NormalBlending;
  cards.needsUpdate = true;
}
