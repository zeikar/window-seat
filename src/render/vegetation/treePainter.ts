import {
  AddEquation, BufferAttribute, Color, CustomBlending, DoubleSide, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, LinearFilter,
  LinearMipmapLinearFilter, LinearMipmapNearestFilter, Mesh, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, Scene, ShaderMaterial, SrcAlphaFactor, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { ATLAS_LEVELS, DAB_FLOATS, dabLibrary, dabPicture, layOut, LIBRARY, type TreePicture } from './treePictures';

/*
 * The trees' pictures (treePictures.ts) painted by the GPU as instanced quads: the library of
 * clumps, leaf by leaf, then each picture of the atlas, stamped from it, each dab over the last.
 * R, G: the way the leaves' mass turns; B: how light it is painted (wood under WOOD_TONE); A:
 * coverage.
 *
 * The atlas is painted a few pictures at a time, so that the ride starts at once: a picture is
 * painted into each of its mip levels by itself, scissored to its place, so none of the others is
 * touched or read. What is
 * not yet painted is clear, and draws nothing.
 */
const VERTEX = /* glsl */ `
attribute vec4 aAt;
attribute vec4 aLeaf;
attribute vec4 aStamp;
uniform vec2 uSize;
uniform float uTexel;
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
  // A texel (the mip level's) of room for the edge to fade over.
  vec2 at = position.xy * (hs + uTexel);
  vOn = at / hs;
  vPaint = vec4(aLeaf.yz * 0.5 + 0.5, aLeaf.w, hs.y / uTexel);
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

/** What lies beside the leaves, in the picture's channels: a leaf of middling tone, so filtering pulls in no dark. */
const BESIDE = [0.5, 0.55, 0.42];

export class TreePainter {
  /** The atlas the cards draw from, one for each set of pictures. */
  readonly texture: { value: WebGLRenderTarget['texture'] | null } = { value: null };
  private target: WebGLRenderTarget | null = null;
  private library: WebGLRenderTarget | null = null;
  private renderer: WebGLRenderer | null = null;
  private painted: boolean[] = [];
  private left = 0;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;

  constructor() {
    const material = new ShaderMaterial({
      name: 'tree-dabs', uniforms: { uSize: { value: [1, 1] }, uTexel: { value: 1 }, uLibrary: { value: null } }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      defines: { LIB: `vec2(${LIBRARY.columns}.0, ${LIBRARY.rows}.0)` },
      depthTest: false, depthWrite: false, transparent: true, side: DoubleSide, blending: CustomBlending, blendEquation: AddEquation,
      blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
    });
    this.mesh = new Mesh(dabGeometry([]), material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** For the startup's measurement (e2e/tree-paint.trend.ts): 'off' paints nothing; 'steps' waits for the GPU round every step and keeps its time. */
  measure: 'off' | 'steps' | null = null;
  readonly steps: { what: string; pictures: number; ms: number }[] = [];

  private step(what: string, pictures: number, work: () => void): void {
    if (this.measure !== 'steps') return work();
    const wait = (): void => {
      const gl = this.renderer!.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    };
    wait();
    const from = performance.now();
    work();
    wait();
    this.steps.push({ what, pictures, ms: performance.now() - from });
  }

  /** The pictures still to paint. */
  get unpainted(): number {
    return this.renderer ? this.left : 0;
  }

  isPainted(picture: number): boolean {
    return this.painted[picture] ?? true;
  }

  /** Start compiling the brush, beside the page's other programs; nothing is painted yet. */
  attach(renderer: WebGLRenderer): void {
    this.renderer = renderer;
    // A context the browser took and gave back has lost the pictures: paint them again.
    renderer.domElement.addEventListener('webglcontextrestored', this.restart);
    this.library = new WebGLRenderTarget(LIBRARY.columns * LIBRARY.w, LIBRARY.rows * LIBRARY.h, { minFilter: LinearMipmapNearestFilter, generateMipmaps: true, depthBuffer: false });
    this.library.texture.name = 'tree-clumps';
    this.within(() => {
      renderer.setRenderTarget(this.library);
      renderer.compile(this.scene, this.camera);
    });
  }

  private readonly restart = (): void => {
    this.painted = this.pictures.map(() => false);
    this.left = this.pictures.length;
    this.cleared = this.stamped = false;
  };

  /** Take a set of pictures: their places in a new atlas `width` texels wide, all still to paint. */
  set(pictures: TreePicture[], width: number): void {
    this.target?.dispose();
    const height = Math.ceil(layOut(pictures, width) / 128) * 128;
    const target = new WebGLRenderTarget(width, height, { magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: false, depthBuffer: false });
    target.texture.name = 'painted-trees';
    // Every level, so the texture is whole; those past ATLAS_LEVELS stay clear.
    target.texture.mipmaps = Array.from({ length: Math.floor(Math.log2(Math.max(width, height))) + 1 }, (_, i) => ({ width: Math.max(1, width >> i), height: Math.max(1, height >> i) })) as never;
    this.target = target;
    this.texture.value = target.texture;
    this.pictures = pictures;
    this.painted = pictures.map(() => false);
    this.left = pictures.length;
    this.cleared = false;
  }

  pictures: readonly TreePicture[] = [];
  private cleared = false;
  private stamped = false;

  get size(): { width: number; height: number } {
    return { width: this.target?.width ?? 1, height: this.target?.height ?? 1 };
  }

  /** Paint these pictures now (those painted already are skipped). */
  paint(which: readonly number[]): void {
    const { renderer, target, library } = this;
    if (!renderer || !target || !library || this.measure === 'off') return;
    const from = performance.now();
    const lists: { readonly picture: TreePicture; readonly dabs: number[] }[] = [];
    for (const i of which) {
      if (this.painted[i] !== false) continue;
      const list = { picture: this.pictures[i]!, dabs: [] };
      dabPicture(list.picture, list.dabs);
      lists.push(list);
      this.painted[i] = true;
      this.left--;
    }
    if (lists.length === 0) return;
    if (this.measure) this.steps.push({ what: 'lists', pictures: lists.length, ms: performance.now() - from });
    this.within(() => {
      if (!this.stamped) {
        const own: number[] = [];
        dabLibrary(own);
        this.mesh.material.uniforms.uLibrary!.value = null;
        // The first draw waits for the program.
        this.step('brush', 0, () => this.draw([0, 0, 1, 1, 0, 0, 0, 0, -1, 0, 0, 0], library, 0, true));
        this.step('clumps', 0, () => this.draw(own, library, 0, true));
        this.stamped = true;
      }
      if (!this.cleared) {
        this.step('clear', 0, () => {
          for (let level = 0; level < target.texture.mipmaps!.length; level++) {
            this.aim(target, level);
            renderer.clear(true, false, false);
          }
        });
        this.cleared = true;
      }
      this.mesh.material.uniforms.uLibrary!.value = library.texture;
      this.step('pictures', lists.length, () => {
        for (const { picture, dabs } of lists) {
          this.load(dabs);
          for (let level = 0; level < ATLAS_LEVELS; level++) {
            this.aim(target, level, picture);
            renderer.render(this.scene, this.camera);
          }
        }
      });
    });
  }

  dispose(): void {
    this.renderer?.domElement.removeEventListener('webglcontextrestored', this.restart);
    this.target?.dispose();
    this.library?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private load(dabs: number[]): void {
    this.mesh.geometry.dispose();
    this.mesh.geometry = dabGeometry(dabs);
  }

  private draw(dabs: number[], into: WebGLRenderTarget, level: number, clear: boolean): void {
    this.load(dabs);
    this.aim(into, level);
    if (clear) this.renderer!.clear(true, false, false);
    this.renderer!.render(this.scene, this.camera);
  }

  /** Draw into one level of a target, or into one picture's place there. */
  private aim(target: WebGLRenderTarget, level: number, within?: TreePicture): void {
    const { uSize, uTexel } = this.mesh.material.uniforms;
    uSize!.value = [target.width, target.height];
    uTexel!.value = 2 ** level;
    target.viewport.set(0, 0, Math.max(1, target.width >> level), Math.max(1, target.height >> level));
    target.scissorTest = within !== undefined;
    if (within) target.scissor.set(within.x >> level, within.y >> level, Math.ceil(within.w / 2 ** level), Math.ceil(within.h / 2 ** level));
    else target.scissor.copy(target.viewport);
    this.renderer!.setRenderTarget(target, 0, level);
  }

  /** Run `work` with the renderer set for painting, and put it back as it was. */
  private within(work: () => void): void {
    const renderer = this.renderer!;
    const before = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    const { autoClear } = renderer;
    const { autoUpdate } = renderer.shadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setClearColor(new Color().fromArray(BESIDE), 0);
    work();
    renderer.setRenderTarget(before);
    renderer.setClearColor(clear, alpha);
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = autoUpdate;
  }
}

function dabGeometry(dabs: readonly number[]): InstancedBufferGeometry {
  const buffer = new InstancedInterleavedBuffer(new Float32Array(Math.max(dabs.length, DAB_FLOATS)), DAB_FLOATS, 1);
  buffer.array.set(dabs);
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setAttribute('aAt', new InterleavedBufferAttribute(buffer, 4, 0));
  g.setAttribute('aLeaf', new InterleavedBufferAttribute(buffer, 4, 4));
  g.setAttribute('aStamp', new InterleavedBufferAttribute(buffer, 4, 8));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = dabs.length / DAB_FLOATS;
  return g;
}
