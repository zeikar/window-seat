import {
  AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, NormalBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, type Texture, Vector4, ZeroFactor, type IUniform,
} from 'three';
import { BARE_TWIGS, EDGE_LIGHT, FALLING, GARDEN_BEDS, HEDGE_CARDS, HILL_WOODS, MIXED_WOOD, PORTAL_FACE_LATERAL, RIDGE_CROWNS, TRAVEL_SCREEN_X, TREE_CARDS, TREE_WIND, VERGE_SWAY_M, WIND, WOOD_CARDS, WOOD_WALLS, YARD_CROPS } from '../../config';
import { hash01 } from '../../sim/random';
import { WET, WOODED_FORM } from '../../materials';
import type { Season } from '../../sim/season';
import type { WoodCard, YardCrop } from '../../world/forests';
import type { VergePlant } from '../../world/verge';
import { WAYSIDE_KINDS, type WaysidePlant } from '../../world/wayside';
import { AERIAL_GLSL, ridgeFogDepth, ridgeFootHeight } from '../atmosphere/aerial';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from '../light/shadows';
import { LOOK_UNIFORMS_GLSL, type Look } from '../surface';
import { RIDGE_HAZE_GLSL, skyColorUniforms } from '../worldMaterials';
import { SNOW_LEAVES_GLSL } from '../snow';
import { BLOSSOM, LEAF_GLSL, LEAF_SHARE, type Leaf } from './leafStands';
import { FALLING_KIND } from './falling';
import { PALM_LOOKS } from './palmPicture';
import { type Plant, PLANTS } from './plants';
import { nameOf, type PlantName, SEASON_PLANTS, type SeasonTree } from './seasonPlants';
import { ATLAS_LEVELS, outlineOf, OUTLINES, picture, PINES, seasonPicture, type TreePicture, type TreeStyle, WOOD_TONE } from './treePictures';
import { WAYSIDE_VARIANTS } from './waysidePictures';
import type { Wind } from './wind';

/*
 * The painted trees (#136), two cards each, facing the line as the window does: the wood with the
 * dark masses behind it on a flat card a little back, and before it the crown's leaves on a card
 * that bulges towards the line. The bulge is what a crown is: as the train passes, its middle runs
 * ahead of its rim, evenly, so it turns and never comes apart; the wood behind it stays upright.
 *
 * - The pictures (treePictures.ts, treePainter.ts) hold masses, not colours: five greens of the hour
 *   run from the deepest shade to the brightest light by the leaf's turn to the sun, how light it
 *   is painted and the sun's shadow.
 * - A tree's own two cards never shade each other: the shadow is read past the whole crown.
 */

/** How many trees of each style there are. */
const VARIANTS: Record<TreeStyle, number> = { round: 2, tall: 2, wide: 2, fruit: 1, sugi: 3, hinoki: 1, bamboo: 2, pine: PINES, bush: 1, under: 3, canopy: 3, susuki: 2, weeds: 2, kudzu: 2, hydrangea: 1, daylilies: 1, stand: 3, boles: 3, cane: 2, sugiWall: 2, caneWall: 2, ferns: 2, willow: 2, bough: 4, boughShade: 2, palm: PALM_LOOKS, mixedWall: 2, oak: 2, sapling: 2, brush: 3, reeds: 2, ...WAYSIDE_VARIANTS, trim: 3, trimEnd: 3, grown: 3, grownEnd: 3, corn: 1, cucumber: 1, tomato: 1, aubergine: 1, taro: 1, himawari: 2, glory: 1, greens: 1, negi: 1, imo: 1, ajisai: 1, potted: 1 };
/** The number by which a bush in flower far out by a village asks for its paint: a verge plant's kind (putCard). */
export const BLOSSOM_KIND = -(PLANTS.indexOf('blossom') + 1);
/** How far the tips of a plant bow under a full lean of 1 (m). */
export const plantSway = (p: Plant): number => p === 'blossom' ? 0.06 : (p in YARD_CROPS ? YARD_CROPS[p as YardCrop].swayM : VERGE_SWAY_M[p as VergePlant]);
/** Their pictures' height as a share of a far tree's: they stand nearer than any, and are a few metres high at most. */
const PLANT_TEXELS: Record<VergePlant, readonly [low: number, rest: number]> = { susuki: [0.5, 0.75], weeds: [0.5, 0.5], kudzu: [0.5, 0.75], hydrangea: [0.5, 0.5], daylilies: [0.25, 0.375], reeds: [0.5, 0.75], grasses: [0.375, 0.5], broadleaves: [0.25, 0.375], shoots: [0.5, 0.75], goldenrod: [0.5, 0.75], daisies: [0.375, 0.5], dayflowers: [0.25, 0.25], horsetails: [0.25, 0.375], foxtails: [0.375, 0.5] };
/** The hedges' and the crops': a hedge is little over a metre high, and seen from as far as a near tree. */
const YARD_TEXELS: readonly [low: number, rest: number] = [0.25, 0.5];
/** A bed of a low crop (#350): its card is half a metre to a metre high, and lies back. */
const BED_TEXELS: readonly [low: number, rest: number] = [0.25, 0.375];

/** Those a wood is closed with, painted whole: whether they have the texels a near tree's crown has, where the preset has any; or else their share of a far tree's, which on Low a great tree's clumps have less of. */
const WOOD_NEAR: Record<WoodCard, true | readonly [low: number, rest: number]> = { stand: true, boles: true, cane: true, sugiWall: true, caneWall: true, ferns: [0.5, 0.5], willow: true, bough: [0.75, 1], boughShade: [0.5, 0.75], palm: true, mixedWall: true, oak: true, sapling: [1, 1], brush: [0.5, 0.75] };

/** How a preset's trees are painted: whether near ones take two cards, and the texels a tree's height takes near by and farther off. */
export interface TreeDetail {
  readonly twoCards: boolean;
  readonly nearTexels: number;
  readonly farTexels: number;
  /** Rows of crowns on the nearest ridge, at most; half as many on the next. */
  readonly ridgeRows: number;
  /** The share of a tunnel hill's trees that is drawn (world/hillWoods.ts), of the near ones and those farther up. */
  readonly hill: readonly [near: number, far: number];
  /** The share of the small plants along a river and on a cutting's slope, and of a bright wood's spare brush, that is drawn (world/riverside.ts, world/cutting.ts, world/woods.ts). */
  readonly banks: number;
  /** The share of what grows wild on the verge that is drawn (world/wayside.ts). */
  readonly wayside: number;
}

/** A preset's pictures: every tree whole, for the far ones and the woods' crowns, and in two parts for the near ones. */
export function treePictures(detail: TreeDetail): TreePicture[] {
  const pictures: TreePicture[] = [];
  for (const style of Object.keys(VARIANTS) as TreeStyle[]) {
    const plant = (PLANT_TEXELS[style as VergePlant] ?? (style in GARDEN_BEDS.lies ? BED_TEXELS : style in YARD_CROPS || style in HEDGE_CARDS ? YARD_TEXELS : undefined))?.[detail.twoCards ? 1 : 0];
    const share = plant ?? (style === 'canopy' || style === 'bush' || style === 'under' ? 0.5 : 1);
    const near = WOOD_NEAR[style as WoodCard];
    for (let v = 0; v < VARIANTS[style]; v++) {
      if (near !== undefined) {
        pictures.push(picture(style, 'all', v, near === true ? Math.max(detail.farTexels, detail.twoCards ? detail.nearTexels : 0) : detail.farTexels * near[detail.twoCards ? 1 : 0]));
        continue;
      }
      pictures.push(picture(style, 'all', v, detail.farTexels * share));
      if (detail.twoCards && share === 1) for (const part of ['fore', 'stem'] as const) pictures.push(picture(style, part, v, detail.nearTexels));
    }
  }
  return pictures;
}

/** A card standing on its foot, `n` cells a side. */
export function cardGrid(n: number): BufferGeometry {
  const at: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) at.push(i / n - 0.5, j / n, 0);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const o = j * (n + 1) + i;
      index.push(o, o + 1, o + n + 2, o, o + n + 2, o + n + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  g.setIndex(index);
  return g;
}

/** Low's card: cut to its tree's outline (OUTLINES), so that it draws less of nothing. `position.z` is the row's number, from 1. */
export function outlineCard(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, 1, 2].flatMap((row) => [-0.5, row / 2, row + 1, 0.5, row / 2, row + 1])), 3));
  g.setIndex([0, 2].flatMap((o) => [o, o + 1, o + 3, o, o + 3, o + 2]));
  return g;
}

/** The outlines by the number an instance gives. */
const OUTLINE_NAMES = Object.keys(OUTLINES);
const outlineRows = (of: 'up' | 'half' | 'mid'): string => `vec3[](${OUTLINE_NAMES.map((n) => `vec3(${(OUTLINES[n]![of] ?? [0, 0, 0]).map(f).join(', ')})`).join(', ')})`;

/** How deep a tree's foot stands in the ground (m). */
const FOOT_M = 0.05;
/** How far past its own width the wind, its crown's bulge and the carriage's roll can bring a card back into the window (m). */
const CLEAR_M = 4;
/** How high up a culm (share of it) its plumes begin (render/vegetation/standPictures.ts, cane). */
const CANE_BARE = 0.4;
/** How much of the light a grove's leaves let through to their shaded side: how far its second green goes towards its middle one. The darkest, between its plumes, stays as dark as any wood's, or they would run into one sheet. */
const CANE_THIN = 0.2;
/** How far the air half way into a plantation goes over to the hue of the hour's shade (#352). */
const WOOD_AIR = 0.7;
/** How much nearer than it stands a verge plant is held to be, where one hides another (m). */
const PLANT_NEARER_M = 0.45;
/** What the card of a tree by itself in the fields has for its kind (Tree.lone): a broadleaf's, under the 0.5 of a pine's greens. */
export const LONE_KIND = 0.25;
/** How such a tree's shadow widens from its foot to its crown at a low sun: half its width at the foot and at `toUp` (shares of its card's width and height), whole from `wholeM` out, and no less than `least` of it nearer, where a trunk's own shadow is seen. */
export const LONE_SHADOW = { foot: 0.06, crown: 0.3, toUp: 0.4, wholeM: 45, least: 0.45 } as const;
const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/**
 * A picture read by itself: never closer to its edge than half a texel of the coarser level read, so
 * nothing of its neighbour's shows, painted or not (`within`: its least and greatest corners). `coarser`: by
 * how many levels more than it is small; `lod` is the level read.
 */
const PICTURE_GLSL = /* glsl */ `
vec4 pictureTexel(sampler2D pictures, vec2 uv, vec4 within, float coarser, out float lod) {
  vec2 size = vec2(textureSize(pictures, 0));
  vec2 dx = dFdx(uv * size);
  vec2 dy = dFdy(uv * size);
  lod = clamp(0.5 * log2(max(dot(dx, dx), dot(dy, dy))) + coarser, 0.0, LEVELS);
  vec2 inset = 0.5 * exp2(ceil(lod)) / size;
  // Read plainly, at that same level: one asked for by number costs a software renderer much more. But a level between is asked for: by a bias each renderer reads another.
  vec2 at = clamp(uv, within.xy + inset, within.zw - inset);
  vec4 t = coarser > 0.0 ? textureLod(pictures, at, lod) : texture(pictures, at);
  // Past the last level that is painted there is nothing to read.
  return lod > LEVELS - 0.6 ? textureLod(pictures, at, LEVELS) : t;
}
`;

const VERTEX = /* glsl */ `
varying vec2 vUv;
flat varying vec4 vWithin;
uniform vec2 uWindDir;
uniform float uWindLean;
uniform float uWindGust;
uniform vec2 uGustOffset;
uniform float uFlutterPhase;
uniform float uFall;
#ifdef TREE_GUSTS
uniform sampler2DArray uGustMaps;
uniform float uGustLayer;
#endif
uniform float uGustOrigin;
#ifdef TREE_DEPTH
uniform vec3 uSunDir;
uniform float uEdgeLight;
flat varying float vNeck;
#else
${LOOK_UNIFORMS_GLSL}
uniform vec3 uGreens[15];
uniform vec4 uRidges[RIDGES];
uniform vec3 uRidge[RIDGES];
uniform vec3 uTones[2];
uniform vec3 uBark[2];
uniform vec3 uWoodLight[2];
uniform vec3 uCaneLight[3];
// The verge's plants: their leaves against the trees' greens, and their flowers' two paints.
uniform vec3 uPlantLeaves[PLANTS];
uniform vec3 uPlantBlooms[2 * PLANTS];
// The hydrangeas' in the rain, from blue to pink.
uniform vec3 uRainBlooms[3];
varying vec3 vWood[2];
flat varying vec4 vGreens[4];
flat varying vec4 vKey;
varying vec3 vKeep;
varying vec3 vAir;
varying vec3 vHeight;
${AERIAL_GLSL}
${RIDGE_HAZE_GLSL}
${LEAF_GLSL}
${SHADOW_VERTEX_GLSL}
#endif
// Each outline: its rows' heights, their half-widths, and how far their middles stand from the trunk.
const vec3 OUTLINE_UP[${OUTLINE_NAMES.length}] = ${outlineRows('up')};
const vec3 OUTLINE_HALF[${OUTLINE_NAMES.length}] = ${outlineRows('half')};
const vec3 OUTLINE_MID[${OUTLINE_NAMES.length}] = ${outlineRows('mid')};
// How far each of the verge's plants bows to a full wind (m).
const float PLANT_BOW[PLANTS] = float[](${PLANTS.map((p) => f(plantSway(p))).join(', ')});
void main() {
  // Foot, tone; width, height, mirror, kind (a verge plant's: below 0); bulge, its middle's height and half-height, outline; the picture's place.
  // A wood's flat card has, in the place of its middle: how high its dark reaches (m, 1 and up), and how much light the foot keeps;
  // and of a bulge: how far beyond it the shadow is read (m; 0: as any tree's).
  // A wooded ridge's card has for its tone how far it is in the light as well (0 to 1.1), and with its outline, 0, its hill's slope there.
  // A garden's bed of ranks (Tree.deep) has there how far its top lies behind its foot (m, below 0), and for its middle 1.
  // Out of summer a tree's outline has a share of 1 over it, for its leaves (leafStands.ts, LEAF_SHARE): it is read as a whole number everywhere else.
  // A mound (its middle under 0.5) has in their place how steeply its ground rises along the line, and how round it is below.
  vec4 a = instanceMatrix[0];
  vec4 b = instanceMatrix[1];
  vec4 c = instanceMatrix[2];
  vec4 r = instanceMatrix[3];
  #if !defined(TREE_DEPTH) && !defined(TREE_GUSTS)
    // Low draws whole chunks of them, half beyond the window's edges: none of those is worked out any further.
    vec4 foot = projectionMatrix * viewMatrix * modelMatrix * vec4(a.xyz, 1.0);
    if (abs(foot.x) > foot.w + projectionMatrix[0][0] * (0.5 * b.x + ${f(CLEAR_M)})) {
      gl_Position = vec4(vec3(2.0), 1.0);
      return;
    }
  #endif
  // Its place on the card: a card cut to its tree's outline numbers its rows from 1.
  vec2 at = position.xy;
  if (position.z > 0.5) {
    int row = int(position.z - 0.5);
    at = vec2(position.x * OUTLINE_HALF[int(c.w)][row] + 0.5 * b.z * OUTLINE_MID[int(c.w)][row], OUTLINE_UP[int(c.w)][row]);
  }
  #ifndef TREE_DEPTH
    // One that is there for its shadow alone (Tree.shadowOnly): its tone is past any other's.
    if (a.w > 1.5) at = vec2(0.0);
  #endif
  #ifdef TREE_DEPTH
    // A grove's plumes alone shade the ground: its culms are thinner than the shadow map's texels, and would fall on it in dashes.
    if (int(c.w) == ${OUTLINE_NAMES.indexOf('cane')}) at.y = mix(${f(CANE_BARE)}, 1.0, at.y);
    // A great tree's leaves let the sun through in patches of their own (render/light/leafLight.ts): their cards' whole shadows would lie over those.
    if (int(c.w) == ${OUTLINE_NAMES.indexOf('bough')} || int(c.w) == ${OUTLINE_NAMES.indexOf('boughShade')}) at = vec2(0.0);
  #endif
  vUv = r.xy + r.zw * vec2(at.x * b.z + 0.5, at.y);
  vWithin = vec4(r.xy, r.xy + r.zw);
  // How far this part of the crown stands out: round, or for a conifer round its trunk, less towards its tip.
  float u = at.x * 2.0;
  float v = (at.y - c.y) / max(c.z, 0.01);
  float ridge = step(1.5, b.w);
  float round = b.w > 0.9 && b.w < 1.5 ? (1.0 - u * u) * (1.0 - 0.8 * at.y) * smoothstep(-0.02, 0.15, at.y) : max(1.0 - 0.9 * u * u - v * v, 0.0);
  vec3 local = a.xyz + vec3(at * b.xy, c.y >= 0.5 && c.y < 1.0 ? c.x * round : 0.0);
  // How high up the tree, wherever it stands (a mound over the slope it stands on); a ridge's card, how high above the plain.
  float up = ridge > 0.5 ? local.y : at.y * b.y - ${f(FOOT_M)} - (c.y < 0.5 ? c.x * at.x * b.x : 0.0);
  vec2 gust = vec2(0.0);
#ifdef TREE_GUSTS
  vec2 ground = vec2(uGustOrigin + a.x, -a.z);
  gust = textureLod(uGustMaps, vec3(ground / ${f(WIND.gustTileM)} + uGustOffset, uGustLayer), 0.0).rg;
#endif
  vec2 dir = normalize(uWindDir + vec2(-uWindDir.y, uWindDir.x) * (gust.y - 0.5) * 0.8);
  local.x += (1.0 - ridge) * dir.x * ${f(TREE_WIND.bendM)} * (uWindLean + uWindGust * gust.x) * pow(max(up, 0.0) / ${f(TREE_WIND.atM)}, ${f(TREE_WIND.power)});
  local.x += (1.0 - ridge) * sin(uFlutterPhase + 40.0 * a.w + 9.0 * at.x + 7.0 * at.y) * ${f(TREE_WIND.flutterM)} * smoothstep(0.2, 0.6, at.y);
  int plant = b.w < -0.5 ? int(-b.w - 0.5) : -1;
  #ifdef TREE_DEPTH
    // Before a low sun (uEdgeLight) the card of a tree by itself is turned to it: a crown is round, and side on to the light its shadow would be half as wide.
    vNeck = 0.0;
    if (uEdgeLight > 0.0 && b.w > ${f(LONE_KIND / 2)} && b.w < ${f(LONE_KIND * 1.5)}) {
      vec2 side = normalize(mix(vec2(1.0, 0.0), normalize(vec2(-uSunDir.z, modelMatrix[0].x * uSunDir.x)), uEdgeLight));
      local.xz += at.x * b.x * (side - vec2(1.0, 0.0));
      // Of a near tree's two its wood's alone, which stands behind.
      if (c.x < 0.01) vNeck = uEdgeLight * clamp(-a.z / ${f(LONE_SHADOW.wholeM)}, ${f(LONE_SHADOW.least)}, 1.0);
    }
  #endif
  // A garden's bed of ranks leans back over the ground they grow on.
  if (plant >= 0 && c.y > 0.9) local.z += c.x * at.y;
  if (plant >= 0) local.x += dir.x * PLANT_BOW[plant] * (uWindLean + uWindGust * gust.x) * at.y * at.y;
  // One that falls (falling.ts): its foot is under the middle of its way, its width its length, its height how far it falls; by its own number (c.z) and how often it comes down.
  bool falls = b.w > ${f(2 * FALLING_KIND)} && b.w < ${f(FALLING_KIND / 2)};
  float glint = 0.0;
  if (falls) {
    float run = uFall * r.x + c.z;
    float turn = mod(floor(run), r.x);
    vec4 own = fract(sin(turn * 12.9898 + c.z * vec4(78.233, 39.425, 93.989, 61.317) + a.w) * 43758.5453); // palette-guard: not a colour
    // It is down before its time is over, and lies there as long.
    float gone = fract(run);
    float down = min(gone / 0.9, 1.0);
    float rock = ${f(Math.PI * 2)} * (own.x + down * b.y * (0.42 + 0.2 * own.y));
    vec3 at3 = a.xyz + vec3(dir.x, 0.0, -dir.y) * ${f(FALLING.driftM)} * (0.5 + own.z) * (down - 0.5);
    at3.xz += (own.yw - 0.5) * 1.2 + ${f(FALLING.rockM)} * vec2(sin(rock), 0.5 * cos(rock)) * (1.0 - down * down * down);
    // Slowest at either end of its swing, where it lies flat on the air.
    at3.y += 0.03 + b.y * (1.0 - down) + 0.07 * cos(2.0 * rock) * (1.0 - down);
    float lies = smoothstep(0.96, 1.0, down);
    float over = rock * 0.5 + ${f(Math.PI * 2)} * own.w;
    glint = 0.2 * sin(over) * (1.0 - lies);
    float lean = ${f(Math.PI * 2)} * own.z + 0.9 * cos(rock) + 1.5 * down;
    // Turned over, it is seen from the side; on the ground nearly so.
    vec2 flat_ = (at - 0.5) * vec2(1.0, mix(0.4 + 0.6 * abs(cos(over)), 1.0, lies));
    flat_ = mat2(cos(lean), sin(lean), -sin(lean), cos(lean)) * flat_;
    flat_.y *= mix(1.0, 0.35, lies);
    local = at3 + vec3(flat_, 0.0) * b.x * smoothstep(0.0, 0.05, gone) * (1.0 - smoothstep(0.96, 1.0, gone));
    up = 9.0;
    vUv = at;
    // Of no picture (FRAGMENT): which shape it has, by its tree's leaf and its own number.
    vWithin = vec4(0.0, 0.0, -1.0, fract(c.w) > ${f(3.5 * LEAF_SHARE)} ? 0.0 : (fract(c.w) < ${f(2.5 * LEAF_SHARE)} ? 2.0 : 1.0)); // palette-guard: not a colour
  }
  vec4 world = modelMatrix * vec4(local, 1.0);
  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  #ifndef TREE_DEPTH
    // On a tunnel's hill (its foot off the plain) a crown stands clear of the slope beside it, which
    // would cut the flat card along a line: it is drawn as deep as if nearer the eye (HILL_WOODS.clearOfSlope),
    // though never before the portal's face, nor before one that stood nearer it.
    // A wood's tall cards (c.y over 1) are: they stand behind the crest of a cutting's bank, and it hides their feet.
    if (!falls && ridge < 0.5 && c.y < 1.5 && abs(a.y + ${f(FOOT_M)}) > 0.01) {
      float nearer = min(${(HILL_WOODS.clearOfSlope / 2.12).toFixed(4)} * b.x / length(mv.xyz), 0.8 * (-${f(PORTAL_FACE_LATERAL + 0.2)} - world.z) / (cameraPosition.z - world.z));
      // Its foot is as deep as it stands: what is let into the slope is hidden by it, and the mound at its foot stands before it (#332).
      // Evenly up the card: a tree's two have not as many rows, and would show through each other.
      // A mound has no such line: its picture ends by itself (FRAGMENT).
      if (c.y > 0.5) nearer *= at.y;
      vec4 near = projectionMatrix * vec4(mv.xyz * (1.0 - clamp(nearer, 0.0, 0.7)), 1.0);
      gl_Position.z = near.z / near.w * gl_Position.w;
    }
    // A verge plant is drawn as deep as if a little nearer: the sheets of light over the ground
    // (render/lamps.ts) would lie over its foot otherwise, and light it in a strip.
    if (plant >= 0) {
      vec4 near = projectionMatrix * vec4(mv.xyz * (1.0 - ${f(PLANT_NEARER_M)} / length(mv.xyz)), 1.0);
      gl_Position.z = near.z / near.w * gl_Position.w;
    }
    // What is one for the whole card, or nearly: its five greens, the key from the sun's side (never
    // quite behind the tree nor quite level) in the picture's own frame, and the air before it.
    int k = ridge > 0.5 ? 10 : (b.w > 0.5 ? 5 : 0);
    vec3 tone = mix(uTones[0], uTones[1], a.w);
    if (ridge > 0.5) tone *= mix(${WOODED_FORM.level.map(f).join(', ')}, a.w);
    vWood[0] = uBark[0];
    vWood[1] = uBark[1];
    float thin = 0.0;
    // Within a plantation, in the sun's place the light between its trunks, brightest low down where the wood's far edge is open.
    if (int(c.w) == SUGI_WALL || int(c.w) == BOLES) {
      vWood[0] = mix(uBark[0], uGreens[5], int(c.w) == BOLES ? 0.35 : 0.75);
      vWood[1] = mix(uWoodLight[0], uWoodLight[1], clamp(up / c.y, 0.0, 1.0));
      // From across the fields a wood is dark within.
      float across = smoothstep(${WOOD_WALLS.sugi.light.outM.map(f).join(', ')}, -a.z);
      vWood[1] = mix(vWood[1], vWood[0], across * ${f(1 - WOOD_WALLS.sugi.light.left)});
      vWood[0] *= 1.0 - across * ${f(1 - WOOD_WALLS.sugi.light.dim)};
      vWood[1] *= 1.0 - across * ${f(1 - WOOD_WALLS.sugi.light.dim)};
    }
    // Within a grove its culms' green, and the light through its leaves; round its edge's plumes the same green, and no bark.
    if (int(c.w) == CANE_WALL || int(c.w) == CANE) {
      vWood[0] = uCaneLight[2];
      vWood[1] = int(c.w) == CANE ? vWood[0] : mix(uCaneLight[0], uCaneLight[1], clamp(up / c.y, 0.0, 1.0));
      float across = smoothstep(${WOOD_WALLS.bamboo.light.outM.map(f).join(', ')}, -a.z);
      vWood[1] = mix(vWood[1], vWood[0], across * ${f(1 - WOOD_WALLS.bamboo.light.left)});
      thin = ${f(CANE_THIN)};
    }
    // Within the bright mixed wood (#351) it is all leaves: from their shade to their light in the broadleaves' own greens, gone over to the blue of the nearest hill.
    if (int(c.w) == MIXED_WALL) {
      vWood[0] = ridgeWood(mix(uGreens[0], uGreens[1], 0.5), uRidge[0], 0.45);
      vWood[1] = ridgeWood(mix(uGreens[4], uGreens[3], clamp(up / (0.5 * b.y), 0.0, 1.0)), uRidge[0], 0.62);
    }
    // A trunk in the wood's green shade is darker and greener than one in the open; but not where the wood is bare.
    if (uLeafTurn[0].w <= 1.0 && (int(c.w) == OAK || int(c.w) == SAPLING)) vWood[0] = mix(uBark[0], uGreens[0], 0.45);
    // What grows low in it goes as dark as its floor does with the hour's light: at dusk it would lie there like frost.
    if (int(c.w) == BRUSH || int(c.w) == SAPLING) tone *= mix(0.5, 1.0, min(2.2 * dot(max(uSunColor, uShadowTint) + uAmbient, vec3(0.2126, 0.7152, 0.0722)), 1.0)); // palette-guard: not a colour
    if (plant >= 0) {
      // In the wood's place its flowers, in the hour's own light and shade.
      // Near and low, they stand on the ground they grow from, and go as dark as it does with the hour's light.
      float day = dot(max(uSunColor, uShadowTint) + uAmbient, vec3(0.2126, 0.7152, 0.0722)); // palette-guard: not a colour
      tone *= uPlantLeaves[plant] * mix(0.42, 1.0, min(2.2 * day, 1.0));
      vec3 bloom = mix(uPlantBlooms[2 * plant], uPlantBlooms[2 * plant + 1], a.w);
      vWood[0] = bloom * (uShadowTint + uAmbient) + uShadowLift * uShadowTint;
      vWood[1] = bloom * (uSunColor + uAmbient);
      // Rape and its like, thin as petals are, let the light through (#367): out of a low sun yellow would be brown.
      if (uLeafStands.w > 0.0) vWood[0] = mix(vWood[0], vWood[1], 0.45);
      // In the rain the hydrangeas stand in full colour (#304): one to a bush, blue, violet or pink, hardly turning over it, their heads
      // light all round under the open sky, and the leaves about them fresh.
      if (plant == HYDRANGEA && uOvercast > 0.0) {
        float turn = clamp(0.5 * floor(3.0 * fract(7.31 * a.w)) + 0.3 * (at.x + 0.4 * at.y), 0.0, 1.0);
        bloom = turn < 0.5 ? mix(uRainBlooms[0], uRainBlooms[1], 2.0 * turn) : mix(uRainBlooms[1], uRainBlooms[2], 2.0 * turn - 1.0);
        bloom *= ${f(WET.blooms.level)} * (max(uSunColor, uShadowTint) + uAmbient);
        vWood[0] = mix(vWood[0], ${f(WET.blooms.shade)} * bloom, uOvercast);
        vWood[1] = mix(vWood[1], bloom, uOvercast);
        tone *= 1.0 + ${f(WET.blooms.leaves)} * uOvercast;
      }
    }
    vec3 g0 = uGreens[k] * tone;
    vec3 g1 = mix(uGreens[k + 1], uGreens[k + 2], thin) * tone;
    vec3 g2 = uGreens[k + 2] * tone;
    vec3 g3 = uGreens[k + 3] * tone;
    vec3 g4 = uGreens[k + 4] * tone;
    // Wet leaves shine where they lie open to the sky (#304).
    if (uOvercast > 0.0 && ridge < 0.5) {
      g3 *= 1.0 + ${f(WET.leaves * 0.4)} * uOvercast;
      g4 *= 1.0 + ${f(WET.leaves)} * uOvercast;
    }
    // The season's leaves (#361): a wooded ridge's card by its place on the hill, as its slope has them; any other by its own number; the mixed wood's wall crown by crown (FRAGMENT).
    if (uLeafTurn[0].w > 0.0 && int(c.w) != MIXED_WALL) {
      int leaf = ridge > 0.5 ? leafStand(vec3(a.x, a.y + 0.5 * b.y, -a.z)) : int(fract(c.w) * ${f(1 / LEAF_SHARE)} + 0.5);
      g0 = leafTurned(g0, leaf);
      g1 = leafTurned(g1, leaf);
      g2 = leafTurned(g2, leaf);
      g3 = leafTurned(g3, leaf);
      g4 = leafTurned(g4, leaf);
    }
    // The ridge's haze, how quiet its woods are, and how far they go over to its own paint.
    int layer = ridge > 0.5 ? int(b.w - 1.5) : 0;
    vec4 of = uRidges[layer];
    if (ridge > 0.5) {
      // Out of the light bluer, and quieter.
      float shade = 1.0 - min(a.w, 1.0);
      of.zw += vec2(${f(WOODED_FORM.calm)}, ${f(WOODED_FORM.blue)}) * shade;
      of.w *= hazedLeaf(g2);
      g0 = ridgeWood(g0, uRidge[layer], of.w);
      g1 = ridgeWood(g1, uRidge[layer], of.w);
      g2 = ridgeWood(g2, uRidge[layer], of.w);
      g3 = ridgeWood(g3, uRidge[layer], of.w);
      g4 = ridgeWood(g4, uRidge[layer], of.w);
    }
    // Far woods have no bark to show: what is a trunk's or a rim's is their darkest green.
    if (ridge > 0.5) vWood[0] = vWood[1] = g0;
    // And its own crowns are paler than the trees' before it.
    if (int(c.w) == MIXED_WALL) {
      g0 = ridgeWood(g0, uRidge[0], MIXED_PALE);
      g1 = ridgeWood(g1, uRidge[0], MIXED_PALE);
      g2 = ridgeWood(g2, uRidge[0], MIXED_PALE);
      g3 = ridgeWood(g3, uRidge[0], MIXED_PALE);
      g4 = ridgeWood(g4, uRidge[0], MIXED_PALE);
    }
    vGreens[0] = vec4(g0, g4.r);
    vGreens[1] = vec4(g1, g4.g);
    vGreens[2] = vec4(g2, g4.b);
    vGreens[3] = vec4(g3, ridge * of.z);
    vec3 key = normalize(vec3(uSunDir.x, uSunDir.y + 0.3, max(uSunDir.z, 0.18)));
    vKey = vec4(key.x * b.z * modelMatrix[0].x, key.yz, ridge > 0.5 ? 1.0 : (plant >= 0 ? -0.6 : (c.y >= 1.0 ? c.z : 0.42)));
    // The haze as what it keeps of a colour and what it adds, from what it makes of black and of white: it
    // blends towards the sky's. In a loop, as each call written out is compiled whole again.
    vec3 hazed[2];
    for (int i = 0; i < 2; i++) hazed[i] = ridge > 0.5 ? ridgeHaze(vec3(float(i)), world.xyz, local.y, of.xy) : applyAtmosphereAt(vec3(float(i)), world.xyz);
    vKeep = hazed[1] - hazed[0];
    vAir = hazed[0];
    // And how far round on the sun's side of its tree (below 0: on the other), at an hour that has one.
    vHeight.y = ridge < 0.5 && c.y < 1.0 && plant < 0 ? uEdgeLight * ${EDGE_LIGHT.crown.toFixed(2)} * clamp(u * modelMatrix[0].x * uSunDir.x * 1.3, -1.0, 1.0) : 0.0;
    if (falls) vHeight.y = glint;
    // A wooded hill's masses, as its slope has them (render/worldMaterials.ts).
    if (ridge > 0.5) vHeight.y = ${f(WOODED_FORM.lean)} * (a.w - 0.5) + ${f(-TRAVEL_SCREEN_X * WOODED_FORM.slope)} * c.w * uSunFlat.x - ${f(WOODED_FORM.foot)} * (1.0 - at.y);
    vHeight.x = up / (plant >= 0 ? (c.y > 0.9 ? 0.16 : 0.4) * b.y : (c.y >= 1.0 ? c.y : (b.w > 0.9 ? 2.6 : 0.9)));
    // How much higher its leaves end at a mound's sides than under its middle (m).
    vHeight.z = c.y < 0.5 ? c.z * b.y : 0.0;
    // Below 0: the mixed wood's wall, whose crowns turn each by itself, by this and its number.
    if (uLeafTurn[0].w > 0.0 && int(c.w) == MIXED_WALL) vHeight.z = -1.0 - floor(63.0 * a.w);
    // Read level with a card among those beyond, a shadow would break up along that card: one within a plantation has it from the clear ground before the wall,
    // and a bright wood's tall trees from some way off: among themselves they would leave a low sun nothing to light.
    float past = c.y >= 1.0 && c.x > 0.0 ? c.x / max(abs(uSunDir.z), 0.2) : 1.2 + 0.55 * b.x;
    // Nor would one ever reach the brush at their feet: it comes in under the nearest crowns, and lights it in patches.
    if (int(c.w) == BRUSH || int(c.w) == SAPLING) past += uEdgeLight * ${f(MIXED_WOOD.underM)};
    sunShadowVertex(world.xyz + uSunDir * past, modelMatrix[1].xyz, -mv.z);
  #endif
}`;

const FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uTrees;
varying vec3 vWood[2];
varying vec2 vUv;
flat varying vec4 vWithin;
flat varying vec4 vGreens[4];
flat varying vec4 vKey;
varying vec3 vKeep;
varying vec3 vAir;
varying vec3 vHeight;
${PICTURE_GLSL}
${SHADOW_FRAGMENT_GLSL}
${LEAF_GLSL}
${SNOW_LEAVES_GLSL}
void main() {
  float lod;
  #ifdef TREE_MSAA
    vec4 t = pictureTexel(uTrees, vUv, vWithin, 0.0, lod);
  #else
    // Bare twigs a pixel wide would come and go as they pass, where no edge is smoothed: they are read a little coarser, as the haze they are from afar, and cut a little closer, as there each is painted broader (config.ts, BARE_TWIGS).
    // At the last level there is no coarser one, and nothing to cut.
    vec4 t = pictureTexel(uTrees, vUv, vWithin, uSnow > 0.0 ? ${f(BARE_TWIGS.coarser)} : 0.0, lod);
  #endif
  // One that falls: a petal, nicked at its tip; a leaf, pointed; or a maple's.
  if (vWithin.z < 0.0) {
    vec2 q = 2.0 * vUv - 1.0;
    float rim;
    if (vWithin.w < 0.5) {
      float wide = q.y / (0.62 + 0.2 * q.x);
      rim = min(0.5 * (0.96 - q.x * q.x - wide * wide), 0.72 - q.x + 1.2 * abs(q.y));
    } else if (vWithin.w < 1.5) rim = 0.52 * (1.0 - q.x * q.x) - abs(q.y);
    else {
      float about = atan(q.y, q.x);
      rim = 0.34 + 0.3 * (1.0 + cos(5.0 * about)) * (0.8 + 0.2 * cos(about)) - length(q);
    }
    t = vec4(0.5, 0.62, 0.74 - 0.14 * step(abs(q.y), 0.07) * step(0.5, vWithin.w), clamp(0.45 + 1.5 * rim, 0.0, 1.0));
    lod = 0.0;
  }
  // Wood or leaves go by the paint that is there, not by how little of it: a picture's rim lies over clear black, and would be bark all round its leaves, a red line on a dark wood.
  float paint = t.b / max(t.a, 0.05);
  if (vWithin.z < 0.0) paint = t.b;
  // A verge plant (its foot's shade below 0): the picture is laid over clear black, and what is a
  // tree's dark rim there would be its flowers' paint all round it; round a wood's wall, whose foot is
  // the darkest, bark against the dark of the next.
  if (vKey.w < WALL_FOOT) t.rgb /= max(t.a, 0.05);
  float a = t.a * (1.0 + 0.25 * lod);
  #ifndef TREE_MSAA
    if (uSnow > 0.0) a *= mix(1.0, ${f(BARE_TWIGS.thin)}, clamp(LEVELS - lod, 0.0, 1.0));
  #endif
  // A mound on a slope is round below, not level, and ends leaf by leaf, the dark between them first; its shade goes round with it,
  // darkest where they end: at dusk it would stand off the dark ground otherwise.
  float up = vHeight.x;
  if (vHeight.z > 0.0) {
    float u = 2.0 * (vUv.x - vWithin.x) / (vWithin.z - vWithin.x) - 1.0;
    up -= vHeight.z * u * u;
    if (up < 0.75 - 1.5 * t.b) a = 0.0;
    up -= 0.25;
  }
  float coverage = clamp((a - 0.45) / max(fwidth(a), 1e-3) + 0.5, 0.0, 1.0);
  #ifdef TREE_MSAA
    if (coverage < 0.04) discard;
  #else
    if (coverage < 0.5) discard;
    coverage = 1.0;
  #endif
  vec2 xy = t.rg * 2.0 - 1.0;
  float turned = dot(vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.0))), vKey.xyz);
  float sun = sunShadow();
  float light = mix(0.8 * turned + 0.75 * (t.b - 0.5) - 0.42 * (1.0 - sun) + vHeight.y, 0.4, vGreens[3].a);
  // The verge's go by close and fast: their masses are held nearer one another.
  if (vKey.w < 0.0) light = mix(light, 0.42, 0.32 - 0.22 * uEdgeLight);
  vec3 color = mix(vGreens[0].rgb, vGreens[1].rgb, smoothstep(0.2, 0.6, t.b));
  color = mix(color, vGreens[2].rgb, smoothstep(0.18, 0.34, light));
  color = mix(color, vGreens[3].rgb, smoothstep(0.48, 0.62, light));
  color = mix(color, vec3(vGreens[0].a, vGreens[1].a, vGreens[2].a), smoothstep(0.78, 0.92, light));
  // The mixed wood's wall holds four crowns side by side (mixedPictures.ts) and the shrubs at their feet: each turns as one, its edge going by the sprays of its leaves.
  if (vHeight.z < 0.0) {
    vec2 at = (vUv - vWithin.xy) / (vWithin.zw - vWithin.xy);
    int leaf = leafOf(leafHash(vec2(floor(4.0 * at.x - 0.25 * xy.x) + (at.y - 0.04 * xy.y < 0.42 ? 11.0 : 1.0), round(-vHeight.z))));
    // In winter they are all bare.
    color = leafTurned(color, uSnow > 0.0 && leaf > 3 ? 2 : leaf);
  }
  float wood = 1.0 - smoothstep(0.0, 0.05, paint - (vKey.w < 0.0 ? 0.07 : ${f(WOOD_TONE)}));
  bool inside = vKey.w > 0.0 && vKey.w < INSIDE_FOOT;
  if (!inside) color = mix(color, mix(vWood[0], vWood[1], smoothstep(0.35, 0.8, turned) * sun), wood);
  // A tree's foot stands in its own shade, a conifer's hanging boughs higher up: it grows out of the dark ground.
  color *= mix(abs(vKey.w), 1.0, smoothstep(0.0, 1.0, up));
  // Snow lies on its masses, and on its boughs, where they are turned up (render/snow.ts).
  if (uSnow > 0.0 && vKey.w > 0.0) color = snowOnLeaves(color, xy.y, t.b, light);
  // Inside a wood (render/vegetation/standPictures.ts, inside): how far in, and how light it is there.
  if (inside) {
    float far = t.r * t.r;
    vec3 within = mix(vWood[0], vWood[1], far);
    // In a plantation the air thickens between the trunks: half way to its light they are as light as ever, but in the hue of the hour's shade and of their own (#352).
    if (vKey.w < PLANTATION_FOOT) {
      vec3 air = 0.5 * uShadowTint + 3.0 * vWood[0];
      within = mix(within, air * dot(within, vec3(1.0)) / dot(air, vec3(1.0)), ${f(WOOD_AIR)} * 4.0 * far * (1.0 - far));
    }
    // In winter no leaves colour the light in there.
    if (uSnow > 0.0) within = mix(within, dot(within, vec3(0.2126, 0.7152, 0.0722)) * uShadowTint / max(uShadowTint.g, 1e-3), 0.85); // palette-guard: not a colour
    color = mix(color, within * (0.5 + t.g), wood);
  }
  color = color * vKeep + vAir;
  gl_FragColor = vec4(color, coverage);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createTreeCardMaterials(look: Look, atlas: IUniform<Texture | null>, wind: Wind, gustOrigin: IUniform<number>): { card: ShaderMaterial; depth: ShaderMaterial } {
  const uTrees = atlas;
  const card = receiveShadows(look, new ShaderMaterial({
    name: 'painted-trees',
    uniforms: { ...skyColorUniforms(look), ...wind.uniforms, uGustOrigin: gustOrigin, uTrees, uGreens: look.uniforms.uTreeGreens, uBark: look.uniforms.uTreeBark, uWoodLight: look.uniforms.uWoodLight, uCaneLight: look.uniforms.uCaneLight, uTones: look.uniforms.uTreeTones, uPlantLeaves: look.uniforms.uPlantLeaves, uPlantBlooms: look.uniforms.uPlantBlooms, uRainBlooms: look.uniforms.uRainBlooms, uLeafTurn: look.uniforms.uLeafTurn, uLeafStands: look.uniforms.uLeafStands, uRidges: { value: RIDGE_CROWNS.map(({ calm, blue }, i) => new Vector4(ridgeFogDepth(i), ridgeFootHeight(i), calm, blue)) }, uRidge: { value: look.uniforms.uRidge.value.slice(0, RIDGE_CROWNS.length) } },
    defines: { SUGI_WALL: OUTLINE_NAMES.indexOf('sugiWall'), BOLES: OUTLINE_NAMES.indexOf('boles'), CANE_WALL: OUTLINE_NAMES.indexOf('caneWall'), CANE: OUTLINE_NAMES.indexOf('cane'), MIXED_WALL: OUTLINE_NAMES.indexOf('mixedWall'), OAK: OUTLINE_NAMES.indexOf('oak'), SAPLING: OUTLINE_NAMES.indexOf('sapling'), BRUSH: OUTLINE_NAMES.indexOf('brush'), MIXED_PALE: WOOD_WALLS.mixed.pale.toFixed(2), INSIDE_FOOT: (Math.max(WOOD_CARDS.sugiWall.dark[1], WOOD_CARDS.boles.dark[1], WOOD_CARDS.caneWall.dark[1], WOOD_CARDS.mixedWall.dark[1]) + 0.01).toFixed(3), PLANTATION_FOOT: (WOOD_CARDS.sugiWall.dark[1] + 0.01).toFixed(3), WALL_FOOT: (HEDGE_DARK[1] + 0.01).toFixed(3), RIDGES: RIDGE_CROWNS.length, PLANTS: PLANTS.length, HYDRANGEA: PLANTS.indexOf('hydrangea'), LEVELS: (ATLAS_LEVELS - 1).toFixed(1) },
    vertexShader: VERTEX, fragmentShader: FRAGMENT, side: DoubleSide,
    blendEquation: AddEquation, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
  }));
  const depth = new ShaderMaterial({
    name: 'painted-trees-depth', uniforms: { ...wind.uniforms, uSunDir: look.uniforms.uSunDir, uEdgeLight: look.uniforms.uEdgeLight, uGustOrigin: gustOrigin, uTrees }, defines: { TREE_DEPTH: '', TREE_GUSTS: '', PLANTS: PLANTS.length, LEVELS: (ATLAS_LEVELS - 1).toFixed(1) }, vertexShader: VERTEX,
    fragmentShader: `uniform sampler2D uTrees; varying vec2 vUv; flat varying vec4 vWithin; flat varying float vNeck; ${PICTURE_GLSL} void main() {
      float lod;
      if (pictureTexel(uTrees, vUv, vWithin, 0.0, lod).a < 0.5) {
        // Lying far off over the land a bare trunk's shadow is thinner than a pixel, and the crown's lies by itself: as a painter
        // draws it, the one widens into the other from the foot.
        vec2 at = (vUv - vWithin.xy) / (vWithin.zw - vWithin.xy);
        float up = at.y / ${f(LONE_SHADOW.toUp)};
        if (up > 1.0 || abs(at.x - 0.5) > vNeck * mix(${f(LONE_SHADOW.foot)}, ${f(LONE_SHADOW.crown)}, up * up)) discard;
      }
      gl_FragColor = vec4(1.0);
    }`,
    side: DoubleSide,
  });
  return { card, depth };
}

/**
 * Put a preset's way of drawing the cards in force: whether MSAA takes the leaves' coverage, and whether
 * the wind has gusts, which are baked with the surface maps: Low draws none of those, and must not
 * upload them either once another preset has baked them. The defines are added anew, after the
 * shadows': three keys a program by their order too.
 */
export function setTreeCardQuality(card: ShaderMaterial, { msaa, gusts }: { readonly msaa: boolean; readonly gusts: boolean }): void {
  delete card.defines.TREE_MSAA;
  delete card.defines.TREE_GUSTS;
  if (msaa) card.defines.TREE_MSAA = '';
  if (gusts) card.defines.TREE_GUSTS = '';
  card.alphaToCoverage = msaa;
  card.blending = msaa ? CustomBlending : NormalBlending;
  card.needsUpdate = true;
}

const STYLES: Record<PlantName, readonly TreeStyle[]> = { broadleaf: ['round', 'round', 'wide', 'tall'], cedar: ['sugi', 'sugi', 'hinoki'], bamboo: ['bamboo'], bush: ['bush'], fruit: ['fruit'], under: ['under'], pine: ['pine'], susuki: ['susuki'], weeds: ['weeds'], kudzu: ['kudzu'], hydrangea: ['hydrangea'], daylilies: ['daylilies'], stand: ['stand'], boles: ['boles'], cane: ['cane'], sugiWall: ['sugiWall'], caneWall: ['caneWall'], ferns: ['ferns'], willow: ['willow'], bough: ['bough'], boughShade: ['boughShade'], palm: ['palm'], mixedWall: ['mixedWall'], oak: ['oak'], sapling: ['sapling'], brush: ['brush'], reeds: ['reeds'], ...(Object.fromEntries(WAYSIDE_KINDS.map((k) => [k, [k]])) as Record<WaysidePlant, [WaysidePlant]>), trim: ['trim'], trimEnd: ['trimEnd'], grown: ['grown'], grownEnd: ['grownEnd'], corn: ['corn'], cucumber: ['cucumber'], tomato: ['tomato'], aubergine: ['aubergine'], taro: ['taro'], himawari: ['himawari'], glory: ['glory'], greens: ['greens'], negi: ['negi'], imo: ['imo'], potted: ['potted'],
  // The verge's picture, in a paint of its own.
  ajisai: ['ajisai'], hana: ['daisies'], tuft: ['grasses'] };
const SALT_TREE_CARD = 0x9d00;
/** Added to the tone of a tree that is drawn into the shadow map alone. */
export const SHADOW_ONLY_TONE = 2;
/** How high a hedge's own shade reaches (m), and the share of the light its foot keeps, as WOOD_CARDS has them: a wall of leaves, no darker than a wood's (WALL_FOOT), so no bark shows where two cards meet. */
const HEDGE_DARK = [0.7, 0.32] as const;

/** What stands for one tree: its pictures' places in the set (`stem` −1: one card), its tone, and whether it is mirrored; what became of its leaves, and the season that is so in. */
export interface TreePick {
  leaves: number;
  stem: number;
  tone: number;
  mirrored: boolean;
  leaf: Leaf;
  season: Season;
}

/** The styles of a season's trees by what they are, and of each the variants: those in blossom have the ones kept for them (seasonPlants.ts), where there are any, and the others the rest. */
function stylesOf(name: PlantName, blossoms: boolean, season: Season): readonly TreeStyle[] {
  const { kept } = SEASON_PLANTS[season];
  const styles = STYLES[name];
  if (!kept) return styles;
  const fit = styles.filter((s) => (blossoms ? kept[s] !== undefined : kept[s] === undefined || VARIANTS[s] > 1));
  return fit.length > 0 ? fit : styles;
}

/** Choose tree `t`'s pictures from its place on the line, into `out`. */
export function pickTree(t: Readonly<SeasonTree>, seed: number, start: number, pictures: readonly TreePicture[], out: TreePick, season: Season = 'summer'): TreePick {
  const key = Math.round((start + t.x) * 100) + Math.round(t.lateral * 100) * 7919;
  const leaf = t.leaf ?? 0;
  const styles = stylesOf(nameOf(t), leaf === BLOSSOM, season);
  const style = styles[Math.floor(hash01(seed, key, SALT_TREE_CARD) * styles.length)]!;
  const own = hash01(seed, key, SALT_TREE_CARD + 1);
  const kept = SEASON_PLANTS[season].kept?.[style];
  let variant = t.pine ? t.pine - 1 : Math.floor(own * VARIANTS[style]);
  if (kept !== undefined && !t.pine) {
    variant = leaf === BLOSSOM || VARIANTS[style] === 1 ? kept : Math.floor(own * (VARIANTS[style] - 1));
    if (leaf !== BLOSSOM && variant >= kept) variant++;
  }
  let at = 0;
  while (pictures[at]!.style !== style || pictures[at]!.variant !== variant) at++;
  const two = t.lateral < TREE_CARDS.twoWithinM && pictures[at + 1]?.part === 'fore';
  out.leaves = two ? at + 1 : at;
  out.stem = two ? at + 2 : -1;
  out.tone = t.tone ?? hash01(seed, key, SALT_TREE_CARD + 3);
  // The world runs mirrored along the line, the card with it: a picture leans towards +x as painted.
  out.mirrored = t.lean ? t.lean < 0 : hash01(seed, key, SALT_TREE_CARD + 2) < 0.5;
  out.leaf = leaf;
  out.season = season;
  return out;
}

/** Whether a picture is drawn in a season: its style is some tree's or plant's that isn't out (seasonPlants.ts), or the season has one of its own there. */
export function isDrawn(p: { readonly style: TreeStyle; readonly variant: number }, season: Season): boolean {
  const { out } = SEASON_PLANTS[season];
  if (!out || p.style === 'canopy' || seasonPicture(p, season)) return true;
  return (Object.keys(STYLES) as PlantName[]).some((name) => STYLES[name].includes(p.style) && !out.has(name));
}

/** Write one of a tree's cards as instance `n`, sixteen numbers: `bulge` the leaves' (0: flat), `back` how far it stands behind the tree's place (both crown radii). */
export function putCard(t: Readonly<SeasonTree>, pick: Readonly<TreePick>, p: TreePicture, atlas: { readonly width: number; readonly height: number }, bulge: number, back: number, out: { [i: number]: number }, n: number): void {
  const bush = p.style === 'bush' || p.style === 'under';
  const o = n * 16;
  out[o] = t.x;
  out[o + 1] = (t.ground ?? 0) - FOOT_M;
  out[o + 2] = -t.lateral - back * t.crown;
  out[o + 3] = pick.tone + (t.shadowOnly ? SHADOW_ONLY_TONE : 0);
  out[o + 4] = t.crown * 2.12;
  out[o + 5] = t.height;
  out[o + 6] = pick.mirrored ? -1 : 1;
  // A pine has a conifer's greens, but its crown bulges as a broadleaf's.
  const plant = t.verge ?? t.crop;
  out[o + 7] = plant ? -1 - PLANTS.indexOf(plant) : t.pine ? 0.75 : t.kind === 'cedar' ? 1 : t.lone ? LONE_KIND : 0;
  // A bed of ranks leans back: how far, below 0, and its middle at 1 (VERTEX).
  out[o + 8] = t.deep ? -t.deep : t.wallM ? t.wallM - WOOD_WALLS.sugi.clearM : t.card === 'oak' ? MIXED_WOOD.clearM : bush ? (t.slope ?? 0) : bulge * t.crown;
  const dark = t.hedge ? HEDGE_DARK : t.card && WOOD_CARDS[t.card].dark;
  // A young culm's is the lower; over 1.5, as a wood's tall cards all have it (VERTEX).
  out[o + 9] = dark ? (t.card === 'cane' ? Math.max(dark[0] * Math.min(t.height / WOOD_CARDS.cane.heightM[0], 1), 1.5) : dark[0]) : bush ? 0.35 : t.deep ? 1 : 0.62;
  out[o + 10] = dark ? dark[1] : bush ? (t.slope === undefined ? 0 : HILL_WOODS.round) : 0.42;
  out[o + 11] = OUTLINE_NAMES.indexOf(outlineOf(p, pick.season)) + pick.leaf * LEAF_SHARE;
  out[o + 12] = p.x / atlas.width;
  out[o + 13] = p.y / atlas.height;
  out[o + 14] = p.w / atlas.width;
  out[o + 15] = p.h / atlas.height;
}
