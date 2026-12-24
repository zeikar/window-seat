import {
  AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, NormalBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, type Texture, Vector3, ZeroFactor, type IUniform,
} from 'three';
import { HILL_WOODS, PORTAL_FACE_LATERAL, RIDGE_CROWNS, TREE_CARDS, TREE_WIND, WIND } from '../../config';
import { hash01 } from '../../sim/random';
import type { Tree } from '../../world/forests';
import { AERIAL_GLSL, ridgeFogDepth, ridgeFootHeight } from '../atmosphere/aerial';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from '../light/shadows';
import { LOOK_UNIFORMS_GLSL, type Look } from '../surface';
import { RIDGE_HAZE_GLSL, skyColorUniforms } from '../worldMaterials';
import { ATLAS_LEVELS, outlineOf, OUTLINES, picture, PINES, type TreePicture, type TreeStyle, WOOD_TONE } from './treePictures';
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
const VARIANTS: Record<TreeStyle, number> = { round: 2, tall: 2, wide: 2, fruit: 1, sugi: 3, hinoki: 1, bamboo: 2, pine: PINES, bush: 1, under: 3, canopy: 3 };

/** How a preset's trees are painted: whether near ones take two cards, and the texels a tree's height takes near by and farther off. */
export interface TreeDetail {
  readonly twoCards: boolean;
  readonly nearTexels: number;
  readonly farTexels: number;
  /** Rows of crowns on the nearest ridge, at most; half as many on the next. */
  readonly ridgeRows: number;
  /** The share of a tunnel hill's trees that is drawn (world/hillWoods.ts), of the near ones and those farther up. */
  readonly hill: readonly [near: number, far: number];
}

/** A preset's pictures: every tree whole, for the far ones and the woods' crowns, and in two parts for the near ones. */
export function treePictures(detail: TreeDetail): TreePicture[] {
  const pictures: TreePicture[] = [];
  for (const style of Object.keys(VARIANTS) as TreeStyle[]) {
    const low = style === 'canopy' || style === 'bush' || style === 'under';
    for (let v = 0; v < VARIANTS[style]; v++) {
      pictures.push(picture(style, 'all', v, low ? detail.farTexels / 2 : detail.farTexels));
      if (detail.twoCards && !low) for (const part of ['fore', 'stem'] as const) pictures.push(picture(style, part, v, detail.nearTexels));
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
const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/**
 * A picture read by itself: never closer to its edge than half a texel of the coarser level read, so
 * nothing of its neighbour's shows, painted or not (`within`: its least and greatest corners).
 */
const PICTURE_GLSL = /* glsl */ `
vec4 pictureTexel(sampler2D pictures, vec2 uv, vec4 within, out float lod) {
  vec2 size = vec2(textureSize(pictures, 0));
  vec2 dx = dFdx(uv * size);
  vec2 dy = dFdy(uv * size);
  lod = clamp(0.5 * log2(max(dot(dx, dx), dot(dy, dy))), 0.0, LEVELS);
  vec2 inset = 0.5 * exp2(ceil(lod)) / size;
  // Read plainly, at that same level: one asked for by number costs a software renderer much more.
  vec2 at = clamp(uv, within.xy + inset, within.zw - inset);
  vec4 t = texture(pictures, at);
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
#ifdef TREE_GUSTS
uniform sampler2DArray uGustMaps;
uniform float uGustLayer;
#endif
uniform float uGustOrigin;
#ifndef TREE_DEPTH
${LOOK_UNIFORMS_GLSL}
uniform vec3 uGreens[15];
uniform vec3 uRidges[RIDGES];
uniform vec3 uTones[2];
flat varying vec4 vGreens[4];
flat varying vec4 vKey;
varying vec3 vKeep;
varying vec3 vAir;
varying float vHeight;
${AERIAL_GLSL}
${RIDGE_HAZE_GLSL}
${SHADOW_VERTEX_GLSL}
#endif
// Each outline: its rows' heights, their half-widths, and how far their middles stand from the trunk.
const vec3 OUTLINE_UP[${OUTLINE_NAMES.length}] = ${outlineRows('up')};
const vec3 OUTLINE_HALF[${OUTLINE_NAMES.length}] = ${outlineRows('half')};
const vec3 OUTLINE_MID[${OUTLINE_NAMES.length}] = ${outlineRows('mid')};
void main() {
  // Foot, tone; width, height, mirror, kind; bulge, its middle's height and half-height, outline; the picture's place.
  vec4 a = instanceMatrix[0];
  vec4 b = instanceMatrix[1];
  vec4 c = instanceMatrix[2];
  vec4 r = instanceMatrix[3];
  // Its place on the card: a card cut to its tree's outline numbers its rows from 1.
  vec2 at = position.xy;
  if (position.z > 0.5) {
    int row = int(position.z - 0.5);
    at = vec2(position.x * OUTLINE_HALF[int(c.w)][row] + 0.5 * b.z * OUTLINE_MID[int(c.w)][row], OUTLINE_UP[int(c.w)][row]);
  }
  vUv = r.xy + r.zw * vec2(at.x * b.z + 0.5, at.y);
  vWithin = vec4(r.xy, r.xy + r.zw);
  // How far this part of the crown stands out: round, or for a conifer round its trunk, less towards its tip.
  float u = at.x * 2.0;
  float v = (at.y - c.y) / c.z;
  float ridge = step(1.5, b.w);
  float round = b.w > 0.9 && b.w < 1.5 ? (1.0 - u * u) * (1.0 - 0.8 * at.y) * smoothstep(-0.02, 0.15, at.y) : max(1.0 - 0.9 * u * u - v * v, 0.0);
  vec3 local = a.xyz + vec3(at * b.xy, c.x * round);
  // How high up the tree, wherever it stands; a ridge's card, how high above the plain.
  float up = ridge > 0.5 ? local.y : at.y * b.y - ${f(FOOT_M)};
  vec2 gust = vec2(0.0);
#ifdef TREE_GUSTS
  vec2 ground = vec2(uGustOrigin + a.x, -a.z);
  gust = textureLod(uGustMaps, vec3(ground / ${f(WIND.gustTileM)} + uGustOffset, uGustLayer), 0.0).rg;
#endif
  vec2 dir = normalize(uWindDir + vec2(-uWindDir.y, uWindDir.x) * (gust.y - 0.5) * 0.8);
  local.x += (1.0 - ridge) * dir.x * ${f(TREE_WIND.bendM)} * (uWindLean + uWindGust * gust.x) * pow(max(up, 0.0) / ${f(TREE_WIND.atM)}, ${f(TREE_WIND.power)});
  local.x += (1.0 - ridge) * sin(uFlutterPhase + 40.0 * a.w + 9.0 * at.x + 7.0 * at.y) * ${f(TREE_WIND.flutterM)} * smoothstep(0.2, 0.6, at.y);
  vec4 world = modelMatrix * vec4(local, 1.0);
  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  #ifndef TREE_DEPTH
    // On a tunnel's hill (its foot off the plain) a crown stands clear of the slope beside it, which
    // would cut the flat card along a line: it is drawn as deep as if nearer the eye (HILL_WOODS.clearOfSlope),
    // though never before the portal's face, nor before one that stood nearer it.
    if (ridge < 0.5 && abs(a.y + ${f(FOOT_M)}) > 0.01) {
      float nearer = min(${(HILL_WOODS.clearOfSlope / 2.12).toFixed(4)} * b.x / length(mv.xyz), 0.8 * (-${f(PORTAL_FACE_LATERAL + 0.2)} - world.z) / (cameraPosition.z - world.z));
      vec4 near = projectionMatrix * vec4(mv.xyz * (1.0 - clamp(nearer, 0.0, 0.7)), 1.0);
      gl_Position.z = near.z / near.w * gl_Position.w;
    }
    // What is one for the whole card, or nearly: its five greens, the key from the sun's side (never
    // quite behind the tree nor quite level) in the picture's own frame, and the air before it.
    int k = ridge > 0.5 ? 10 : (b.w > 0.5 ? 5 : 0);
    vec3 tone = mix(uTones[0], uTones[1], a.w);
    vec3 g0 = uGreens[k] * tone;
    vec3 g1 = uGreens[k + 1] * tone;
    vec3 g2 = uGreens[k + 2] * tone;
    vec3 g3 = uGreens[k + 3] * tone;
    vec3 g4 = uGreens[k + 4] * tone;
    vGreens[0] = vec4(g0, g4.r);
    vGreens[1] = vec4(g1, g4.g);
    vGreens[2] = vec4(g2, g4.b);
    // The ridge's haze and how quiet its woods are.
    vec3 of = uRidges[ridge > 0.5 ? int(b.w - 1.5) : 0];
    vGreens[3] = vec4(g3, ridge * of.z);
    vec3 key = normalize(vec3(uSunDir.x, uSunDir.y + 0.3, max(uSunDir.z, 0.18)));
    vKey = vec4(key.x * b.z * modelMatrix[0].x, key.yz, ridge > 0.5 ? 0.0 : (b.w > 0.9 ? 2.6 : 0.9));
    // The haze as what it keeps of a colour and what it adds: it blends towards the sky's.
    vec3 black = ridge > 0.5 ? ridgeHaze(vec3(0.0), normalize(world.xyz - cameraPosition), local.y, of.xy) : applyAtmosphereAt(vec3(0.0), world.xyz);
    vec3 white = ridge > 0.5 ? ridgeHaze(vec3(1.0), normalize(world.xyz - cameraPosition), local.y, of.xy) : applyAtmosphereAt(vec3(1.0), world.xyz);
    vKeep = white - black;
    vAir = black;
    vHeight = up;
    sunShadowVertex(world.xyz + uSunDir * (1.2 + 0.55 * b.x), modelMatrix[1].xyz, -mv.z);
  #endif
}`;

const FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uTrees;
uniform vec3 uBark[2];
varying vec2 vUv;
flat varying vec4 vWithin;
flat varying vec4 vGreens[4];
flat varying vec4 vKey;
varying vec3 vKeep;
varying vec3 vAir;
varying float vHeight;
${PICTURE_GLSL}
${SHADOW_FRAGMENT_GLSL}
void main() {
  float lod;
  vec4 t = pictureTexel(uTrees, vUv, vWithin, lod);
  float a = t.a * (1.0 + 0.25 * lod);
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
  float light = mix(0.8 * turned + 0.75 * (t.b - 0.5) - 0.42 * (1.0 - sun), 0.4, vGreens[3].a);
  vec3 color = mix(vGreens[0].rgb, vGreens[1].rgb, smoothstep(0.2, 0.6, t.b));
  color = mix(color, vGreens[2].rgb, smoothstep(0.18, 0.34, light));
  color = mix(color, vGreens[3].rgb, smoothstep(0.48, 0.62, light));
  color = mix(color, vec3(vGreens[0].a, vGreens[1].a, vGreens[2].a), smoothstep(0.78, 0.92, light));
  color = mix(color, mix(uBark[0], uBark[1], smoothstep(0.35, 0.8, turned) * sun), 1.0 - smoothstep(${f(WOOD_TONE)}, ${f(WOOD_TONE + 0.05)}, t.b));
  // A tree's foot stands in its own shade, a conifer's hanging boughs higher up: it grows out of the dark ground.
  if (vKey.w > 0.0) color *= mix(0.42, 1.0, smoothstep(0.0, vKey.w, vHeight));
  color = color * vKeep + vAir;
  gl_FragColor = vec4(color, coverage);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createTreeCardMaterials(look: Look, atlas: IUniform<Texture | null>, wind: Wind, gustOrigin: IUniform<number>): { card: ShaderMaterial; depth: ShaderMaterial } {
  const uTrees = atlas;
  const card = receiveShadows(look, new ShaderMaterial({
    name: 'painted-trees',
    uniforms: { ...skyColorUniforms(look), ...wind.uniforms, uGustOrigin: gustOrigin, uTrees, uGreens: look.uniforms.uTreeGreens, uBark: look.uniforms.uTreeBark, uTones: look.uniforms.uTreeTones, uRidges: { value: RIDGE_CROWNS.map(({ calm }, i) => new Vector3(ridgeFogDepth(i), ridgeFootHeight(i), calm)) } },
    defines: { RIDGES: RIDGE_CROWNS.length, LEVELS: (ATLAS_LEVELS - 1).toFixed(1) },
    vertexShader: VERTEX, fragmentShader: FRAGMENT, side: DoubleSide,
    blendEquation: AddEquation, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
  }));
  const depth = new ShaderMaterial({
    name: 'painted-trees-depth', uniforms: { ...wind.uniforms, uGustOrigin: gustOrigin, uTrees }, defines: { TREE_DEPTH: '', TREE_GUSTS: '', LEVELS: (ATLAS_LEVELS - 1).toFixed(1) }, vertexShader: VERTEX,
    fragmentShader: `uniform sampler2D uTrees; varying vec2 vUv; flat varying vec4 vWithin; ${PICTURE_GLSL} void main() { float lod; if (pictureTexel(uTrees, vUv, vWithin, lod).a < 0.5) discard; gl_FragColor = vec4(1.0); }`,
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

const STYLES: Record<Tree['kind'] | 'fruit' | 'under' | 'pine', readonly TreeStyle[]> = { broadleaf: ['round', 'round', 'wide', 'tall'], cedar: ['sugi', 'sugi', 'hinoki'], bamboo: ['bamboo'], bush: ['bush'], fruit: ['fruit'], under: ['under'], pine: ['pine'] };
const SALT_TREE_CARD = 0x9d00;

/** What stands for one tree: its pictures' places in the set (`stem` −1: one card), its tone, and whether it is mirrored. */
export interface TreePick {
  leaves: number;
  stem: number;
  tone: number;
  mirrored: boolean;
}

/** Choose tree `t`'s pictures from its place on the line, into `out`. */
export function pickTree(t: Readonly<Tree>, seed: number, start: number, pictures: readonly TreePicture[], out: TreePick): TreePick {
  const key = Math.round((start + t.x) * 100) + Math.round(t.lateral * 100) * 7919;
  const styles = STYLES[t.under ? 'under' : t.pine ? 'pine' : t.fruit ? 'fruit' : t.kind];
  const style = styles[Math.floor(hash01(seed, key, SALT_TREE_CARD) * styles.length)]!;
  const variant = t.pine ? t.pine - 1 : Math.floor(hash01(seed, key, SALT_TREE_CARD + 1) * VARIANTS[style]);
  let at = 0;
  while (pictures[at]!.style !== style || pictures[at]!.variant !== variant) at++;
  const two = t.lateral < TREE_CARDS.twoWithinM && pictures[at + 1]?.part === 'fore';
  out.leaves = two ? at + 1 : at;
  out.stem = two ? at + 2 : -1;
  out.tone = hash01(seed, key, SALT_TREE_CARD + 3);
  // The world runs mirrored along the line, the card with it: a picture leans towards +x as painted.
  out.mirrored = t.lean ? t.lean < 0 : hash01(seed, key, SALT_TREE_CARD + 2) < 0.5;
  return out;
}

/** Write one of a tree's cards as instance `n`, sixteen numbers: `bulge` the leaves' (0: flat), `back` how far it stands behind the tree's place (both crown radii). */
export function putCard(t: Readonly<Tree>, pick: Readonly<TreePick>, p: TreePicture, atlas: { readonly width: number; readonly height: number }, bulge: number, back: number, out: { [i: number]: number }, n: number): void {
  const bush = p.style === 'bush' || p.style === 'under';
  const o = n * 16;
  out[o] = t.x;
  out[o + 1] = (t.ground ?? 0) - FOOT_M;
  out[o + 2] = -t.lateral - back * t.crown;
  out[o + 3] = pick.tone;
  out[o + 4] = t.crown * 2.12;
  out[o + 5] = t.height;
  out[o + 6] = pick.mirrored ? -1 : 1;
  // A pine has a conifer's greens, but its crown bulges as a broadleaf's.
  out[o + 7] = t.pine ? 0.75 : t.kind === 'cedar' ? 1 : 0;
  out[o + 8] = bulge * t.crown;
  out[o + 9] = bush ? 0.35 : 0.62;
  out[o + 10] = bush ? 0.6 : 0.42;
  out[o + 11] = OUTLINE_NAMES.indexOf(outlineOf(p));
  out[o + 12] = p.x / atlas.width;
  out[o + 13] = p.y / atlas.height;
  out[o + 14] = p.w / atlas.width;
  out[o + 15] = p.h / atlas.height;
}
