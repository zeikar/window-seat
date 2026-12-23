import {
  AddEquation, BufferAttribute, Color, CustomBlending, DoubleSide, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, LinearFilter,
  LinearMipmapLinearFilter, Mesh, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, Scene, ShaderMaterial, SrcAlphaFactor, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { DAB_FLOATS, dabLibrary, dabPicture, layOut, LIBRARY, type TreePicture } from './treePictures';

/*
 * The trees' pictures (treePictures.ts) painted by the GPU, in two draws of instanced quads: the
 * library of clumps, leaf by leaf, then every picture of the atlas, stamped from it in order, each
 * dab over the last. R, G: the way the leaves' mass turns; B: how light it is painted (wood under
 * WOOD_TONE); A: coverage. A lost context needs it again.
 */
const VERTEX = /* glsl */ `
attribute vec4 aAt;
attribute vec4 aLeaf;
attribute vec4 aStamp;
uniform vec2 uSize;
varying vec4 vStamp;
varying vec3 vLib;
varying vec2 vOn;
varying vec4 vPaint;
void main() {
  float c = cos(aLeaf.x);
  float s = sin(aLeaf.x);
  vec2 hs = aAt.zw;
  if (aStamp.x >= 0.0) {
    // A clump out of the library, mirrored by a negative half-width.
    vec2 at = position.xy * abs(hs);
    vec2 cell = vec2(mod(aStamp.x, LIB.x), floor(aStamp.x / LIB.x));
    vLib = vec3((cell + 0.5 + 0.496 * vec2(position.x * sign(hs.x), position.y)) / LIB, sign(hs.x));
    vPaint = vec4(aLeaf.yz + position.xy * aStamp.zw, aLeaf.w, 0.0);
    vStamp = aStamp;
    vOn = vec2(0.0);
    gl_Position = vec4((aAt.xy + vec2(c * at.x - s * at.y, s * at.x + c * at.y)) / uSize * 2.0 - 1.0, 0.0, 1.0);
    return;
  }
  vStamp = vec4(-1.0);
  vLib = vec3(0.0);
  // A texel of room for the edge to fade over.
  vec2 at = position.xy * (hs * vec2(1.0, 1.0) + 1.0);
  vOn = at / hs;
  vPaint = vec4(aLeaf.yz * 0.5 + 0.5, aLeaf.w, hs.y);
  gl_Position = vec4((aAt.xy + vec2(c * at.x - s * at.y, s * at.x + c * at.y)) / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;
const FRAGMENT = /* glsl */ `
varying vec2 vOn;
varying vec4 vPaint;
varying vec4 vStamp;
varying vec3 vLib;
uniform sampler2D uLibrary;
void main() {
  if (vStamp.x >= 0.0) {
    vec4 t = texture2D(uLibrary, vLib.xy);
    if (t.a < 0.02) discard;
    vec2 n = (t.rg * 2.0 - 1.0) * vec2(vLib.z, 1.0) * vStamp.y + vPaint.xy;
    gl_FragColor = vec4(n * 0.5 + 0.5, clamp(t.b + vPaint.z, 0.2, 1.0), t.a);
    return;
  }
  // A leaf: pointed at both ends.
  float cover = clamp((1.0 - vOn.x * vOn.x - abs(vOn.y)) * vPaint.w + 0.5, 0.0, 1.0);
  if (cover <= 0.0 || abs(vOn.x) > 1.05) discard;
  gl_FragColor = vec4(vPaint.rgb, cover);
}`;

/** What lies beside the leaves, in the picture's channels: a leaf of middling tone, so mipmaps pull in no dark. */
const BESIDE = [0.5, 0.55, 0.42];

export interface TreeAtlas {
  readonly target: WebGLRenderTarget;
  readonly pictures: readonly TreePicture[];
  readonly bake: (renderer: WebGLRenderer) => void;
}

export function treeAtlas(pictures: TreePicture[], width: number): TreeAtlas {
  const height = Math.ceil(layOut(pictures, width) / 256) * 256;
  const target = new WebGLRenderTarget(width, height, {
    magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: false, anisotropy: 4,
  });
  target.texture.name = 'painted-trees';
  return {
    target,
    pictures,
    bake(renderer) {
      const list: number[] = [];
      for (const p of pictures) dabPicture(p, list);
      const own: number[] = [];
      dabLibrary(own);
      const before = renderer.getRenderTarget();
      const clear = renderer.getClearColor(new Color());
      const alpha = renderer.getClearAlpha();
      const { autoClear } = renderer;
      const { autoUpdate } = renderer.shadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = true;
      renderer.setClearColor(new Color().fromArray(BESIDE), 0);
      const material = new ShaderMaterial({
        name: 'tree-dabs', uniforms: { uSize: { value: [1, 1] }, uLibrary: { value: null } }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
        defines: { LIB: `vec2(${LIBRARY.columns}.0, ${LIBRARY.rows}.0)` },
        depthTest: false, depthWrite: false, transparent: true, side: DoubleSide, blending: CustomBlending, blendEquation: AddEquation,
        blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
      });
      const draw = (dabs: number[], into: WebGLRenderTarget): void => {
        const buffer = new InstancedInterleavedBuffer(Float32Array.from(dabs), DAB_FLOATS, 1);
        const g = new InstancedBufferGeometry();
        g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
        g.setAttribute('aAt', new InterleavedBufferAttribute(buffer, 4, 0));
        g.setAttribute('aLeaf', new InterleavedBufferAttribute(buffer, 4, 4));
        g.setAttribute('aStamp', new InterleavedBufferAttribute(buffer, 4, 8));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        g.instanceCount = dabs.length / DAB_FLOATS;
        const mesh = new Mesh(g, material);
        mesh.frustumCulled = false;
        const scene = new Scene();
        scene.add(mesh);
        (material.uniforms.uSize as { value: unknown }).value = [into.width, into.height];
        renderer.setRenderTarget(into);
        renderer.render(scene, new OrthographicCamera());
        g.dispose();
      };
      const library = new WebGLRenderTarget(LIBRARY.columns * LIBRARY.w, LIBRARY.rows * LIBRARY.h, { minFilter: LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: false });
      draw(own, library);
      (material.uniforms.uLibrary as { value: unknown }).value = library.texture;
      draw(list, target);
      library.dispose();
      material.dispose();
      renderer.setRenderTarget(before);
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = autoClear;
      renderer.shadowMap.autoUpdate = autoUpdate;
    },
  };
}
