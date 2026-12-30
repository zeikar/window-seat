import { type BufferGeometry, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Points, type ShaderMaterial } from 'three';
import { FENCE_HALF_M, FENCE_HEIGHT_M, FENCE_RAIL_HEIGHTS, FENCE_RAIL_SIZE, FENCE_WIRES, LINE_POSTS } from '../config';
import { FENCE } from '../palette';
import { hash01 } from '../sim/random';
import type { ChunkDescription } from '../world/generate';
import { MAX_FENCE_POSTS, MAX_LINE_POSTS, type FencePost } from '../world/verge';
import { box } from './parts';
import { createOutline } from './surface';

/*
 * The verge's woodwork and concrete (world/verge.ts, #196): the fence's posts and rails and the line's
 * own posts, all boxes of one instanced draw and one outline, each its own size, lean and paint. They
 * draw with the poles' fittings' program (vertexPaintedMetal): an instance's colour stands where a
 * vertex's would. The fence's wires are the overhead wires' (ChunkBuilder.ts, buildWires).
 */

/** Boxes a post takes at the most: itself and its rails; a line's post, itself, two arms and two figures. */
const MAX_BOXES = MAX_FENCE_POSTS * (1 + FENCE_RAIL_HEIGHTS.length) + MAX_LINE_POSTS * 5;
/** The most wires one chunk's fence has. */
export const MAX_FENCE_WIRES = MAX_FENCE_POSTS * Math.max(...Object.values(FENCE_WIRES).map((w) => w.up.length));

const SALT_PAINT = 0xb041;

/** A box to stretch: a metre up from its foot, one either way from its middle; without its foot and its back, which the train never sees. */
export function fenceBox(): BufferGeometry {
  return box([2, 1, 2], [0, 0.5, 0], ['-y', '-z']);
}

const scratch = new Matrix4();
const paint = new Color();
const other = new Color();

/**
 * Visit every wire of a fence: from post to post along the line (chunk-local), its heights there and its distance out. A mesh's run
 * straight on over all its posts here, which stand at one height: the eye looks square at them, so they are as wide at any length.
 */
export function fenceWires(posts: readonly FencePost[], visit: (x0: number, x1: number, y0: number, y1: number, lateral: number, radius: number) => void): void {
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i]!;
    if (!p.next || p.broken) continue;
    let { next } = p;
    while (p.kind === 'mesh' && posts[i + 1]?.kind === 'mesh' && posts[i + 1]!.next && posts[i + 1]!.index === posts[i]!.index + 1) next = posts[++i]!.next!;
    const { up, radius } = FENCE_WIRES[p.kind];
    // On the posts' near side.
    const lateral = p.lateral - FENCE_HALF_M[p.kind][1] - 0.01;
    for (const u of up) visit(p.x + p.lean * u, next.x + next.lean * u, p.height * u, next.height * u, lateral, radius);
  }
}

export class VergeFence {
  readonly object = new Group();
  readonly posts: InstancedMesh;
  private readonly outline: InstancedMesh;
  private readonly colors: InstancedBufferAttribute;
  private count = 0;

  constructor(geometry: BufferGeometry, material: ShaderMaterial, outline: ShaderMaterial) {
    this.object.name = 'verge-fence';
    // The box is every slot's, its instances' paint this one's.
    const own = geometry.clone();
    this.colors = new InstancedBufferAttribute(new Float32Array(MAX_BOXES * 3), 3);
    this.colors.setUsage(DynamicDrawUsage);
    own.setAttribute('color', this.colors);
    this.posts = new InstancedMesh(own, material, MAX_BOXES);
    this.posts.name = 'fence-posts';
    this.outline = createOutline(this.posts, outline) as InstancedMesh;
    this.outline.name = 'outline-fence-posts';
    // It draws fewer than the posts, so it keeps its own count (build).
    this.outline.onBeforeRender = () => undefined;
    // And it draws just those that cast a shadow wide enough to see.
    this.posts.onBeforeShadow = () => {
      this.posts.count = this.outline.count;
    };
    this.posts.onAfterShadow = () => {
      this.posts.count = this.count;
    };
    // Never drawn, but in every frame's scene, so its geometry is there from the first (render/villages.ts).
    const keeper = new Points(own, []);
    keeper.frustumCulled = false;
    this.object.add(this.posts, this.outline, keeper);
  }

  build(chunk: ChunkDescription): void {
    this.count = 0;
    const { seed } = chunk;
    // A mesh's posts are pipes too thin for an outline or a shadow: they come last, after all that has one.
    this.putPosts(chunk, seed, false);
    this.putLinePosts(chunk);
    this.outline.count = this.count;
    this.putPosts(chunk, seed, true);
    this.posts.count = this.count;
    this.posts.visible = this.count > 0;
    this.outline.visible = this.outline.count > 0;
    if (this.count === 0) return;
    this.posts.instanceMatrix.needsUpdate = true;
    this.colors.needsUpdate = true;
    this.posts.computeBoundingSphere();
    this.outline.computeBoundingSphere();
  }

  private putPosts(chunk: ChunkDescription, seed: number, thin: boolean): void {
    for (const p of chunk.near.fencePosts) {
      if ((p.kind === 'mesh') !== thin) continue;
      const [along, across] = FENCE_HALF_M[p.kind];
      const [dark, light] = FENCE[p.kind];
      paint.set(dark).lerp(other.set(light), hash01(seed, p.index, SALT_PAINT));
      this.put(p.x, p.lean, along, 0, p.height, p.lateral, across);
      if (p.kind !== 'ranch' || !p.next || p.broken) continue;
      const long = p.next.x - p.x;
      for (const up of FENCE_RAIL_HEIGHTS) {
        // Along the line, falling or rising from post to post: at its height on the tallest of them.
        const h = up / FENCE_HEIGHT_M.ranch[1];
        const rise = h * (p.next.height - p.height);
        scratch.set(long / 2, 0, 0, p.x + long / 2, rise / 2, FENCE_RAIL_SIZE, 0, h * p.height + rise / 2 - FENCE_RAIL_SIZE / 2, 0, 0, 0.3 * FENCE_RAIL_SIZE, -(p.lateral - across), 0, 0, 0, 1);
        this.add();
      }
    }
  }

  private putLinePosts(chunk: ChunkDescription): void {
    const { halfM, armM } = LINE_POSTS;
    for (const p of chunk.near.linePosts) {
      paint.set(FENCE.linePost);
      this.put(p.x, 0, halfM, 0, p.height, p.lateral, halfM);
      p.arms?.forEach((slope, i) => {
        const side = i * 2 - 1;
        const y = p.height - 0.22;
        scratch.set(armM / 2, 0, 0, p.x + (side * armM) / 2, 0.16 * slope * side * armM * 0.5, 0.15, 0, y + 0.08 * slope * armM, 0, 0, 0.02, -(p.lateral - halfM), 0, 0, 0, 1);
        this.add();
      });
      // Its figure: a short stroke or two on its near side.
      paint.set(FENCE.figure);
      for (const at of p.arms ? [0.36] : [0.62, 0.42]) this.put(p.x, 0, halfM * 0.42, p.height * at, p.height * 0.13, p.lateral - halfM, 0.008);
    }
  }

  /** A box standing at `x`, its top `lean` along. */
  private put(x: number, lean: number, along: number, foot: number, height: number, lateral: number, across: number): void {
    scratch.set(along, lean, 0, x, 0, height, 0, foot, 0, 0, across, -lateral, 0, 0, 0, 1);
    this.add();
  }

  private add(): void {
    if (this.count >= MAX_BOXES) return;
    this.posts.setMatrixAt(this.count, scratch);
    paint.toArray(this.colors.array, this.count * 3);
    this.count++;
  }

  dispose(): void {
    this.posts.geometry.dispose();
    this.posts.dispose();
  }
}
