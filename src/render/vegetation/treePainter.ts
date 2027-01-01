import {
  AddEquation, BufferAttribute, Color, CustomBlending, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, LinearFilter,
  LinearMipmapLinearFilter, LinearMipmapNearestFilter, Mesh, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, Scene, ShaderMaterial, SrcAlphaFactor, Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { ATLAS_LEVELS, DAB_FLOATS, dabLibrary, dabPicture, layOut, LIBRARY, onGrid, type TreePicture } from './treePictures';
import type { Season } from '../../sim/season';
import type { DrawnOnce } from '../drawnOnce';

/*
 * The trees' pictures (treePictures.ts) painted by the GPU as instanced quads: the library of
 * clumps, leaf by leaf, then each picture of the atlas, stamped from it, each dab over the last.
 * R, G: the way the leaves' mass turns; B: how light it is painted (wood under WOOD_TONE); A:
 * coverage.
 *
 * The atlas is painted a few pictures at a time, so that the ride starts at once: a picture is
 * painted into each of its mip levels by itself, every dab cut off at its picture's edge, so none of
 * the others is touched or read. What is not yet painted is clear, and draws nothing.
 */
const VERTEX = /* glsl */ `
attribute vec4 aAt;
attribute vec4 aLeaf;
attribute vec4 aStamp;
attribute vec4 aBox;
uniform vec2 uSize;
uniform float uTexel;
varying vec4 vStamp;
varying vec3 vLib;
varying vec2 vOn;
varying vec4 vPaint;
flat varying vec4 vBox;
void main() {
  vBox = aBox;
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
uniform float uTexel;
flat varying vec4 vBox;
void main() {
  vec2 here = gl_FragCoord.xy * uTexel;
  if (any(lessThan(here, vBox.xy)) || any(greaterThan(here, vBox.zw))) discard;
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

/** The atlas and the places in it of the stretches of treetops seen from afar, as uniforms. */
export interface Canopy {
  readonly uTrees: { value: WebGLRenderTarget['texture'] | null };
  readonly uCanopy: { value: Vector4[] };
}

const canopies = new WeakMap<object, Canopy>();

/** A look's treetops: its painter's, and its ridges' to lay over their slopes. */
export function canopyOf(look: object): Canopy {
  let canopy = canopies.get(look);
  if (!canopy) canopies.set(look, (canopy = { uTrees: { value: null }, uCanopy: { value: [new Vector4(), new Vector4(), new Vector4()] } }));
  return canopy;
}

export class TreePainter implements DrawnOnce {
  /** The atlas the cards draw from, one for each set of pictures. */
  readonly texture: { value: WebGLRenderTarget['texture'] | null };
  private target: WebGLRenderTarget | null = null;
  private library: WebGLRenderTarget | null = null;
  private renderer: WebGLRenderer | null = null;
  private painted: boolean[] = [];
  private left = 0;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;

  /** `canopy`: what the ridges' own material reads, kept up to date here. */
  constructor(private readonly canopy: Canopy = { uTrees: { value: null }, uCanopy: { value: [] } }) {
    this.texture = canopy.uTrees;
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
  readonly steps: { what: string; pictures: number; ms: number; /** Of `ms`, the script's. */ script?: number; /** When it began (performance.now()). */ at?: number; /** What an empty step took just before it: the page's other work on the GPU. */ idle?: number }[] = [];

  private step(what: string, pictures: number, work: () => void): void {
    if (this.measure !== 'steps') return work();
    const wait = (): void => {
      const gl = this.renderer!.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    };
    wait();
    const at = performance.now();
    wait();
    const from = performance.now();
    work();
    const script = performance.now() - from;
    wait();
    this.steps.push({ what, pictures, ms: performance.now() - from, script, at, idle: from - at });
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
    const [w, h] = this.librarySize();
    this.library = new WebGLRenderTarget(w, h, { minFilter: LinearMipmapNearestFilter, generateMipmaps: true, depthBuffer: false });
    this.library.texture.name = 'tree-clumps';
    this.within(() => {
      renderer.setRenderTarget(this.library);
      renderer.compile(this.scene, this.camera);
    });
  }

  /** The library's texels: half its dabs' own where no picture is high enough to show them (Low). */
  private librarySize(): [number, number] {
    const k = this.pictures.some((p) => p.h > 256) ? 1 : 0.5;
    return [LIBRARY.columns * LIBRARY.w * k, LIBRARY.rows * LIBRARY.h * k];
  }

  /** On a new graphics context: all to paint again, those in view as the world is next updated, before the frame. */
  restore(): void {
    // The brush's buffers went with the old one: nothing to free.
    this.mesh.geometry = dabGeometry([]);
    this.stamped = false;
    this.blank();
  }

  /** The season the pictures are of. */
  season: Season = 'summer';
  /** Which pictures it has: the others' boxes stay clear. */
  private drawn: (p: TreePicture) => boolean = () => true;

  /** Put a season's pictures in the place of those there are: the same atlas, cleared whole by the next that is painted, so that no leaf of the old ones shines through. */
  turn(season: Season, drawn: (p: TreePicture) => boolean): void {
    this.season = season;
    this.drawn = drawn;
    this.blank();
  }

  /** All to paint again. */
  private blank(): void {
    this.painted = this.pictures.map((p) => !this.drawn(p));
    this.left = this.painted.filter((done) => !done).length;
    this.cleared = false;
  }

  /** Take a set of pictures: their places in a new atlas `width` texels wide, all still to paint. */
  set(pictures: TreePicture[], width: number): void {
    this.target?.dispose();
    const height = Math.ceil(layOut(pictures, width) / 128) * 128;
    // A card keeps its distance from the line, and so its mip level: Low reads the nearest one alone.
    const target = new WebGLRenderTarget(width, height, { magFilter: LinearFilter, minFilter: pictures.some((p) => p.h > 256) ? LinearMipmapLinearFilter : LinearMipmapNearestFilter, generateMipmaps: false, depthBuffer: false });
    target.texture.name = 'painted-trees';
    // Every level, so the texture is whole; those past ATLAS_LEVELS stay clear.
    target.texture.mipmaps = Array.from({ length: Math.floor(Math.log2(Math.max(width, height))) + 1 }, (_, i) => ({ width: Math.max(1, width >> i), height: Math.max(1, height >> i) })) as never;
    this.target = target;
    this.texture.value = target.texture;
    this.pictures = pictures;
    this.canopy.uCanopy.value = pictures.filter((p) => p.style === 'canopy').map((p) => new Vector4(p.x / width, p.y / height, p.w / width, p.h / height));
    const [w, h] = this.librarySize();
    if (this.library && this.library.width !== w) {
      this.library.setSize(w, h);
      this.stamped = false;
    }
    this.blank();
  }

  pictures: readonly TreePicture[] = [];
  private cleared = false;
  private stamped = false;

  get size(): { width: number; height: number } {
    return { width: this.target?.width ?? 1, height: this.target?.height ?? 1 };
  }

  /** The page is out of sight: nothing is painted until an update that is seen asks for what is in view. */
  resting = false;

  /**
   * While a tunnel hides all that is painted (LiveSeason.ts): how far along the line (m) it will next be seen. The layer measures what is
   * needed from there, and paints that bit by bit; nothing yet at Infinity. Null where the trees are in sight.
   */
  seenFrom: number | null = null;

  /** Paint these pictures now (those painted already are skipped). */
  paint(which: readonly number[]): void {
    const { renderer, target, library } = this;
    if (this.resting || !renderer || !target || !library || this.measure === 'off') return;
    const from = performance.now();
    const list: number[] = [];
    const boxes: number[] = [];
    let count = 0;
    for (const i of which) {
      if (this.painted[i] !== false) continue;
      const p = this.pictures[i]!;
      dabPicture(p, list, this.season);
      while (boxes.length * DAB_FLOATS < list.length * 4) boxes.push(p.x, p.y, p.x + onGrid(p.w), p.y + onGrid(p.h));
      count++;
      this.painted[i] = true;
      this.left--;
    }
    if (count === 0) return;
    if (this.measure) this.steps.push({ what: 'lists', pictures: count, ms: performance.now() - from });
    this.within(() => {
      if (!this.stamped) {
        const own: number[] = [];
        dabLibrary(own);
        this.mesh.material.uniforms.uLibrary!.value = null;
        // The first draw waits for the program.
        this.step('brush', 0, () => this.draw([0, 0, 1, 1, 0, 0, 0, 0, -1, 0, 0, 0], library));
        this.step('clumps', 0, () => this.draw(own, library));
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
      this.step('pictures', count, () => {
        this.load(list, boxes);
        for (let level = 0; level < ATLAS_LEVELS; level++) {
          this.aim(target, level);
          renderer.render(this.scene, this.camera);
        }
      });
    });
  }

  dispose(): void {
    this.target?.dispose();
    this.library?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private load(dabs: number[], boxes?: number[]): void {
    this.mesh.geometry.dispose();
    this.mesh.geometry = dabGeometry(dabs, boxes);
  }

  /** Paint the library afresh with these. */
  private draw(dabs: number[], library: WebGLRenderTarget): void {
    this.load(dabs);
    this.aim(library, 0, (LIBRARY.columns * LIBRARY.w) / library.width);
    this.renderer!.clear(true, false, false);
    this.renderer!.render(this.scene, this.camera);
  }

  /** Draw into one level of a target, whose texels are this many of the dabs' own. */
  private aim(target: WebGLRenderTarget, level: number, scale = 1): void {
    const { uSize, uTexel } = this.mesh.material.uniforms;
    uSize!.value = [target.width * scale, target.height * scale];
    uTexel!.value = scale * 2 ** level;
    target.viewport.set(0, 0, Math.max(1, target.width >> level), Math.max(1, target.height >> level));
    target.scissor.copy(target.viewport);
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

/** The quads of these dabs, each cut off at its box (min x, y, max x, y; none: at nothing). */
function dabGeometry(dabs: readonly number[], boxes: readonly number[] = []): InstancedBufferGeometry {
  const buffer = new InstancedInterleavedBuffer(new Float32Array(Math.max(dabs.length, DAB_FLOATS)), DAB_FLOATS, 1);
  buffer.array.set(dabs);
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setAttribute('aAt', new InterleavedBufferAttribute(buffer, 4, 0));
  g.setAttribute('aLeaf', new InterleavedBufferAttribute(buffer, 4, 4));
  g.setAttribute('aStamp', new InterleavedBufferAttribute(buffer, 4, 8));
  const box = new Float32Array((buffer.array.length / DAB_FLOATS) * 4);
  for (let i = 0; i < box.length; i++) box[i] = boxes[i] ?? (i % 4 < 2 ? -1e6 : 1e6);
  g.setAttribute('aBox', new InstancedBufferAttribute(box, 4));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = dabs.length / DAB_FLOATS;
  return g;
}
