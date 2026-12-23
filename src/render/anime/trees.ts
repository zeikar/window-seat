// SPIKE (anime look): the trees as painted cards (treePaint.ts), one instance a tree, and the
// brushy grass along the fence from the same atlas. In place of the leaf cards, on every preset.
import {
  AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter,
  OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, ZeroFactor,
} from 'three';
import type { ChunkDescription } from '../../world/generate';
import { AERIAL_GLSL } from '../atmosphere/aerial';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from '../light/shadows';
import { LOOK_UNIFORMS_GLSL, type Look } from '../toon';
import { skyColorUniforms } from '../worldMaterials';
import { ANIME, glsl } from './look';
import { paintTrees, TREE_ATLAS, TREE_TILES, type TreeStyle } from './treePaint';

let atlas: DataTexture | null = null;
function treeAtlas(): DataTexture {
  if (!atlas) {
    const { width, height, data } = paintTrees();
    atlas = new DataTexture(data, width, height);
    atlas.magFilter = LinearFilter;
    atlas.minFilter = LinearMipmapLinearFilter;
    atlas.generateMipmaps = true;
    atlas.anisotropy = 4;
    atlas.needsUpdate = true;
  }
  return atlas;
}

/** A card standing on its foot, facing the line. */
export function treeCard(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
#ifndef TREE_DEPTH
varying vec3 vWorld;
varying vec3 vRight;
varying float vTone;
varying float vStyle;
varying float vFoot;
uniform vec3 uSunDir;
${SHADOW_VERTEX_GLSL}
#endif
void main() {
  // Foot, tile; width, height, mirror, tone; style.
  vec4 a = instanceMatrix[0];
  vec4 b = instanceMatrix[1];
  float mirror = b.z;
  vec2 tile = vec2(mod(a.w, ${TREE_ATLAS.columns.toFixed(1)}), floor(a.w / ${TREE_ATLAS.columns.toFixed(1)}));
  vec2 at = vec2(position.x * mirror + 0.5, position.y);
  vUv = (tile + mix(vec2(0.003), vec2(0.997), at)) / vec2(${TREE_ATLAS.columns.toFixed(1)}, ${TREE_ATLAS.rows.toFixed(1)});
  vec3 local = a.xyz + vec3(position.x * b.x, position.y * b.y, 0.0);
  vec4 world = modelMatrix * vec4(local, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
  #ifdef TREE_DEPTH
    // Grass casts nothing: its foot melts into the turf instead.
    if (instanceMatrix[2].x > 1.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  #endif
  #ifndef TREE_DEPTH
    vWorld = world.xyz;
    vRight = mat3(modelMatrix) * vec3(mirror, 0.0, 0.0);
    vTone = b.w;
    vFoot = position.y;
    vStyle = instanceMatrix[2].x;
    sunShadowVertex(vWorld + uSunDir * 1.2, vec3(0.0, 1.0, 0.0), -(viewMatrix * world).z);
  #endif
}
`;

const greens = (list: readonly number[]): string => list.map((c, i) => `vec3 c${i} = ${glsl(c)};`).join(' ');

const FRAGMENT = (): string => /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform sampler2D uTrees;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vRight;
varying float vTone;
varying float vStyle;
varying float vFoot;
${AERIAL_GLSL}
${SHADOW_FRAGMENT_GLSL}
void main() {
  vec4 t = texture2D(uTrees, vUv);
  vec2 tex = vUv * vec2(textureSize(uTrees, 0));
  float lod = max(0.5 * log2(max(dot(dFdx(tex), dFdx(tex)), dot(dFdy(tex), dFdy(tex)))), 0.0);
  float a = t.a * (1.0 + 0.25 * lod);
  // Grass comes out of the turf blade by blade, never on a line.
  if (vStyle > 1.5) a *= smoothstep(-0.02, 0.2, vFoot - 0.16 * fract(sin(floor(vUv.x * 900.0) * 12.9898) * 43758.5));
  float coverage = clamp((a - 0.45) / max(fwidth(a), 1e-3) + 0.5, 0.0, 1.0);
  #ifdef TREE_MSAA
    if (coverage < 0.04) discard;
  #else
    if (coverage < 0.5) discard;
    coverage = 1.0;
  #endif
  vec2 xy = t.rg * 2.0 - 1.0;
  vec3 n = vRight * xy.x + vec3(0.0, xy.y, sqrt(max(1.0 - dot(xy, xy), 0.0)));
  // The key: from the sun's side, never quite behind the tree nor quite level.
  vec3 key = normalize(vec3(uSunDir.x, uSunDir.y + 0.3, max(uSunDir.z, 0.18)));
  float sun = sunShadow();
  float v = 0.8 * dot(n, key) + 0.75 * (t.b - 0.5) - 0.42 * (1.0 - sun);
  float deep = smoothstep(0.2, 0.6, t.b);
  ${greens(ANIME!.trees.broad)}
  if (vStyle > 0.5 && vStyle < 1.5) { ${ANIME!.trees.conifer.map((c, i) => `c${i} = ${glsl(c)};`).join(' ')} }
  if (vStyle > 1.5) { ${ANIME!.trees.grass.map((c, i) => `c${i} = ${glsl(c)};`).join(' ')} }
  vec3 color = mix(c0, c1, deep);
  color = mix(color, c2, smoothstep(0.18, 0.34, v));
  color = mix(color, c3, smoothstep(0.48, 0.62, v));
  color = mix(color, c4, smoothstep(0.78, 0.92, v));
  color *= mix(vec3(0.86, 0.95, 1.06), vec3(1.12, 1.03, 0.86), vTone);
  if (vStyle > 1.5) color = mix(${glsl(ANIME!.trees.turf)} * mix(0.6, 1.0, sun), color, smoothstep(0.08, 0.62, vFoot + 0.25 * (t.b - 0.5)));
  if (t.b < 0.17) color = mix(${glsl(ANIME!.trees.bark[0])}, ${glsl(ANIME!.trees.bark[1])}, smoothstep(0.35, 0.8, dot(n, key)) * sun);
  gl_FragColor = vec4(applyAtmosphereAt(color, vWorld), coverage);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function treeMaterials(look: Look, msaa: boolean): { card: ShaderMaterial; depth: ShaderMaterial } {
  const uTrees = { value: treeAtlas() };
  const card = receiveShadows(
    look,
    new ShaderMaterial({
      name: 'painted-trees',
      uniforms: { ...skyColorUniforms(look), uTrees },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT(),
      side: DoubleSide,
      blendEquation: AddEquation, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
    }),
  );
  setTreeMsaa(card, msaa);
  const depth = new ShaderMaterial({
    name: 'painted-trees-depth',
    uniforms: { uTrees },
    defines: { TREE_DEPTH: '' },
    vertexShader: VERTEX,
    fragmentShader: 'uniform sampler2D uTrees; varying vec2 vUv; void main() { if (texture2D(uTrees, vUv).a < 0.5) discard; gl_FragColor = vec4(1.0); }',
    side: DoubleSide,
  });
  return { card, depth };
}

export function setTreeMsaa(card: ShaderMaterial, msaa: boolean): void {
  if (msaa) {
    card.defines.TREE_MSAA = '';
    card.alphaToCoverage = true;
    card.blending = CustomBlending;
  } else {
    delete card.defines.TREE_MSAA;
    card.alphaToCoverage = false;
  }
  card.needsUpdate = true;
}

const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const tilesOf = (...styles: TreeStyle[]): number[] => TREE_TILES.flatMap((t, i) => (styles.includes(t.style) ? [i] : []));
const TILES = { broadleaf: tilesOf('round', 'tall', 'wide'), fruit: tilesOf('fruit'), cedar: tilesOf('sugi', 'hinoki'), bamboo: tilesOf('bamboo'), bush: tilesOf('bush'), tuft: tilesOf('tuft', 'reeds') };

/** Fill the instances from a chunk; returns how many. */
export function fillTrees(chunk: ChunkDescription, out: { [i: number]: number }, max: number, include: (x: number, y: number, z: number, r: number) => void): number {
  let n = 0;
  const put = (x: number, lateral: number, w: number, h: number, tile: number, mirror: number, tone: number, style: number): void => {
    if (n >= max) return;
    const o = n * 16;
    out[o] = x; out[o + 1] = -0.05; out[o + 2] = -lateral; out[o + 3] = tile;
    out[o + 4] = w; out[o + 5] = h; out[o + 6] = mirror; out[o + 7] = tone;
    out[o + 8] = style;
    for (let k = 9; k < 16; k++) out[o + k] = 0;
    include(x, h / 2, -lateral, Math.max(w, h));
    n++;
  };
  // The brushy grass on the bank behind the fence, clear of roads, crossings and platforms.
  const free = (x: number, lateral: number): boolean =>
    x >= 0 && x < chunk.length &&
    !chunk.features.some((f) => x > f.x0 - 4 && x < f.x1 + 4) &&
    !chunk.middle.roads.some((r) => x > r.x0 - 1.6 && x < r.x1 + 1.6 && lateral > r.lateral0 - 9 && lateral < r.lateral1 + 1);
  for (const [lateral, step, h] of [[11.7, 0.42, 0.72], [12.5, 0.5, 0.62], [13.5, 0.6, 0.56], [14.7, 0.7, 0.5], [16.1, 0.8, 0.46], [17.7, 0.9, 0.42], [19.4, 0.7, 0.5]] as const) {
    for (let x = 0, i = 0; x < chunk.length; x += step, i++) {
      const s = hash(chunk.start * 0.013 + i * 3.7 + lateral * 17);
      const s2 = hash(s * 91 + i);
      // They stand in drifts: tall in some places, a low nap in others.
      const drift = 0.5 + 0.5 * Math.sin((chunk.start + x) * 0.21 + lateral * 0.5) * Math.sin((chunk.start + x) * 0.083 + lateral * 0.3);
      const at = x + (s - 0.5) * step;
      if (drift < 0.42 + 0.3 * (s2 - 0.5) || !free(at, lateral)) continue;
      const tall = h * (0.4 + 0.75 * drift) * (0.7 + 0.6 * s);
      const reeds = s2 > 0.93 && drift > 0.5;
      put(at, lateral + (s2 - 0.5) * 0.7, Math.max(tall * 2.5, 0.8), reeds ? tall * 1.5 : tall, TILES.tuft[reeds ? 3 : Math.floor(s2 * 3)]!, s < 0.5 ? -1 : 1, s, 2);
    }
  }
  for (const t of [...chunk.middle.trees].sort((a, b) => a.lateral - b.lateral)) {
    const s = hash((chunk.start + t.x) * 1.31 + t.lateral * 7.7);
    const s2 = hash(s * 317 + 5);
    const list = t.kind === 'bush' ? (t.fruit ? TILES.fruit : TILES.bush) : TILES[t.kind];
    const tile = list[Math.floor(s * list.length)]!;
    const wide = t.kind === 'bush' && !t.fruit ? 2.2 : t.kind === 'cedar' ? 2.25 : 2.35;
    put(t.x, t.lateral, t.crown * wide * (0.92 + 0.16 * s2), t.height, tile, s2 < 0.5 ? -1 : 1, hash(s * 71 + 3), t.kind === 'cedar' ? 1 : 0);
  }
  return n;
}
