import {
  AddEquation, BufferAttribute, BufferGeometry, type Color, CustomBlending, DoubleSide, NormalBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, ZeroFactor, type IUniform,
} from 'three';
import { TREE_WIND, WIND } from '../../config';
import { hash01 } from '../../sim/random';
import type { Tree } from '../../world/forests';
import { AERIAL_GLSL } from '../atmosphere/aerial';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from '../light/shadows';
import { LOOK_UNIFORMS_GLSL, type Look } from '../surface';
import { skyColorUniforms } from '../worldMaterials';
import { type TreeAtlas, treeAtlas } from './treeBake';
import { picture, type TreePicture, type TreeStyle, WOOD_TONE } from './treePictures';
import type { Wind } from './wind';

/*
 * The painted trees (#136), two cards each, facing the line as the window does: the wood with the
 * dark masses behind it on a flat card a little back, and before it the crown's leaves on a card
 * that bulges towards the line. The bulge is what a crown is: as the train passes, its middle runs
 * ahead of its rim, evenly, so it turns and never comes apart; the wood behind it stays upright.
 *
 * - The pictures (treePictures.ts, treeBake.ts) hold masses, not colours: five greens of the hour
 *   run from the deepest shade to the brightest light by the leaf's turn to the sun, how light it
 *   is painted and the sun's shadow.
 * - A tree's own two cards never shade each other: the shadow is read past the whole crown.
 */

/** How many trees of each style there are. */
const VARIANTS: Record<TreeStyle, number> = { round: 2, tall: 2, wide: 2, fruit: 1, sugi: 3, hinoki: 1, bamboo: 2, bush: 2, canopy: 4 };
/** Two cards' depths, in crown radii: the leaves' bulge, and how far the wood stands back. */
const BULGE = 0.42;
const BACK = -0.18;
/** The bulging card's cells a side. */
export const CARD_CELLS = 6;

/** The atlas's pictures at `texels` a tree's height: each tree's `stem` and `fore`, and the woods' crowns afar. */
export function paintedTrees(texels: number): TreeAtlas {
  const pictures: TreePicture[] = [];
  for (const style of Object.keys(VARIANTS) as TreeStyle[]) {
    const h = style === 'canopy' || style === 'bush' ? texels / 2 : texels;
    for (let v = 0; v < VARIANTS[style]; v++) for (const part of style === 'canopy' ? (['all'] as const) : (['fore', 'stem'] as const)) pictures.push(picture(style, part, v, h));
  }
  return treeAtlas(pictures, texels * 4);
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

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

const VERTEX = /* glsl */ `
varying vec2 vUv;
uniform vec2 uWindDir;
uniform float uWindLean;
uniform float uWindGust;
uniform vec2 uGustOffset;
uniform float uFlutterPhase;
uniform sampler2DArray uGustMaps;
uniform float uGustLayer;
uniform float uGustOrigin;
#ifndef TREE_DEPTH
varying vec3 vWorld;
varying float vMirror;
varying vec2 vTone;
uniform vec3 uSunDir;
${SHADOW_VERTEX_GLSL}
#endif
void main() {
  // Foot, tone; width, height, mirror, kind; bulge, its middle's height and half-height, phase; the picture's place.
  vec4 a = instanceMatrix[0];
  vec4 b = instanceMatrix[1];
  vec4 c = instanceMatrix[2];
  vec4 r = instanceMatrix[3];
  vUv = r.xy + r.zw * vec2(position.x * b.z + 0.5, position.y);
  // How far this part of the crown stands out: round, or for a conifer round its trunk, less towards its tip.
  float u = position.x * 2.0;
  float v = (position.y - c.y) / c.z;
  float round = b.w > 0.5 ? (1.0 - u * u) * (1.0 - 0.8 * position.y) * smoothstep(-0.02, 0.15, position.y) : max(1.0 - 0.9 * u * u - v * v, 0.0);
  vec3 local = a.xyz + vec3(position.x * b.x, position.y * b.y, c.x * round);
  vec2 ground = vec2(uGustOrigin + a.x, -a.z);
  vec2 gust = textureLod(uGustMaps, vec3(ground / ${f(WIND.gustTileM)} + uGustOffset, uGustLayer), 0.0).rg;
  vec2 dir = normalize(uWindDir + vec2(-uWindDir.y, uWindDir.x) * (gust.y - 0.5) * 0.8);
  local.x += dir.x * ${f(TREE_WIND.bendM)} * (uWindLean + uWindGust * gust.x) * pow(max(local.y, 0.0) / ${f(TREE_WIND.atM)}, ${f(TREE_WIND.power)});
  local.x += sin(uFlutterPhase + c.w + 9.0 * position.x + 7.0 * position.y) * ${f(TREE_WIND.flutterM)} * smoothstep(0.2, 0.6, position.y);
  vec4 world = modelMatrix * vec4(local, 1.0);
  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  #ifndef TREE_DEPTH
    vWorld = world.xyz;
    vMirror = b.z * modelMatrix[0].x;
    vTone = vec2(a.w, b.w);
    sunShadowVertex(vWorld + uSunDir * (1.2 + 0.55 * b.x), modelMatrix[1].xyz, -mv.z);
  #endif
}`;

const FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uTrees;
uniform vec3 uGreens[10];
uniform vec3 uBark[2];
uniform vec3 uTones[2];
varying vec2 vUv;
varying vec3 vWorld;
varying float vMirror;
varying vec2 vTone;
${AERIAL_GLSL}
${SHADOW_FRAGMENT_GLSL}
void main() {
  vec4 t = texture2D(uTrees, vUv);
  vec2 tex = vUv * vec2(textureSize(uTrees, 0));
  vec2 dx = dFdx(tex);
  vec2 dy = dFdy(tex);
  float lod = max(0.5 * log2(max(dot(dx, dx), dot(dy, dy))), 0.0);
  float a = t.a * (1.0 + 0.25 * lod);
  float coverage = clamp((a - 0.45) / max(fwidth(a), 1e-3) + 0.5, 0.0, 1.0);
  #ifdef TREE_MSAA
    if (coverage < 0.04) discard;
  #else
    if (coverage < 0.5) discard;
    coverage = 1.0;
  #endif
  vec2 xy = (t.rg * 2.0 - 1.0) * vec2(vMirror, 1.0);
  vec3 n = vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.0)));
  // The key: from the sun's side, never quite behind the tree nor quite level.
  vec3 key = normalize(vec3(uSunDir.x, uSunDir.y + 0.3, max(uSunDir.z, 0.18)));
  float sun = sunShadow();
  float light = 0.8 * dot(n, key) + 0.75 * (t.b - 0.5) - 0.42 * (1.0 - sun);
  int k = vTone.y > 0.5 ? 5 : 0;
  vec3 color = mix(uGreens[k], uGreens[k + 1], smoothstep(0.2, 0.6, t.b));
  color = mix(color, uGreens[k + 2], smoothstep(0.18, 0.34, light));
  color = mix(color, uGreens[k + 3], smoothstep(0.48, 0.62, light));
  color = mix(color, uGreens[k + 4], smoothstep(0.78, 0.92, light));
  color *= mix(uTones[0], uTones[1], vTone.x);
  color = mix(color, mix(uBark[0], uBark[1], smoothstep(0.35, 0.8, dot(n, key)) * sun), 1.0 - smoothstep(${f(WOOD_TONE)}, ${f(WOOD_TONE + 0.05)}, t.b));
  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), coverage);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** An hour's trees: five greens each for the broadleaved and the conifers, from the deepest shade to the brightest light, and bark in shade and sun. */
export interface TreeColors {
  readonly greens: readonly Color[];
  readonly bark: readonly Color[];
  /** What a tree's greens are multiplied by, from the coolest tree to the warmest. */
  readonly tones: readonly Color[];
}

export function createTreeCardMaterials(look: Look, atlas: TreeAtlas, colors: TreeColors, wind: Wind, gustOrigin: IUniform<number>): { card: ShaderMaterial; depth: ShaderMaterial } {
  const uTrees = { value: atlas.target.texture };
  const card = receiveShadows(look, new ShaderMaterial({
    name: 'painted-trees',
    uniforms: { ...skyColorUniforms(look), ...wind.uniforms, uGustOrigin: gustOrigin, uTrees, uGreens: { value: colors.greens }, uBark: { value: colors.bark }, uTones: { value: colors.tones } },
    vertexShader: VERTEX, fragmentShader: FRAGMENT, side: DoubleSide,
    blendEquation: AddEquation, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
  }));
  const depth = new ShaderMaterial({
    name: 'painted-trees-depth', uniforms: { ...wind.uniforms, uGustOrigin: gustOrigin, uTrees }, defines: { TREE_DEPTH: '' }, vertexShader: VERTEX,
    fragmentShader: 'uniform sampler2D uTrees; varying vec2 vUv; void main() { if (texture2D(uTrees, vUv).a < 0.5) discard; gl_FragColor = vec4(1.0); }',
    side: DoubleSide,
  });
  return { card, depth };
}

/** Whether MSAA takes the leaves' coverage. */
export function setTreeCardMsaa(card: ShaderMaterial, msaa: boolean): void {
  if (msaa) card.defines.TREE_MSAA = '';
  else delete card.defines.TREE_MSAA;
  card.alphaToCoverage = msaa;
  card.blending = msaa ? CustomBlending : NormalBlending;
  card.needsUpdate = true;
}

const STYLES: Record<Tree['kind'] | 'fruit', readonly TreeStyle[]> = { broadleaf: ['round', 'round', 'wide', 'tall'], cedar: ['sugi', 'sugi', 'hinoki'], bamboo: ['bamboo'], bush: ['bush'], fruit: ['fruit'] };
const SALT_TREE_CARD = 0x9d00;
/** How deep a tree's foot stands in the ground (m). */
const FOOT_M = 0.05;

/** The most cards a tree takes. */
export const TREE_CARDS = 2;

/** Write tree `t`'s cards into the instances from the `n`th on, sixteen numbers each. */
export function putTreeCards(t: Readonly<Tree>, seed: number, start: number, atlas: TreeAtlas, out: { [i: number]: number }, n: number): void {
  const key = Math.round((start + t.x) * 100) + Math.round(t.lateral * 100) * 7919;
  const h = (i: number): number => hash01(seed, key, SALT_TREE_CARD + i);
  const styles = STYLES[t.fruit ? 'fruit' : t.kind];
  const style = styles[Math.floor(h(0) * styles.length)]!;
  const variant = Math.floor(h(1) * VARIANTS[style]);
  const first = atlas.pictures.findIndex((p) => p.style === style && p.variant === variant);
  const low = style === 'bush';
  const tone = h(3);
  const { width: W, height: H } = atlas.target;
  for (let c = 0; c < TREE_CARDS; c++) {
    const p = atlas.pictures[first + c]!;
    const o = (n + c) * 16;
    out[o] = t.x;
    out[o + 1] = -FOOT_M;
    out[o + 2] = -t.lateral + (c === 0 ? 0 : BACK) * t.crown;
    out[o + 3] = tone;
    out[o + 4] = t.crown * 2.12;
    out[o + 5] = t.height;
    out[o + 6] = h(2) < 0.5 ? -1 : 1;
    out[o + 7] = t.kind === 'cedar' ? 1 : 0;
    out[o + 8] = c === 0 ? BULGE * t.crown : 0;
    out[o + 9] = low ? 0.35 : 0.62;
    out[o + 10] = low ? 0.6 : 0.42;
    out[o + 11] = tone * 40;
    out[o + 12] = p.x / W;
    out[o + 13] = p.y / H;
    out[o + 14] = p.w / W;
    out[o + 15] = p.h / H;
  }
}
