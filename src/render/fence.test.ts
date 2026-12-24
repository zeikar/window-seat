import { type InstancedMesh, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FENCE_WIRES } from '../config';
import { ACTIVE_PALETTE } from '../palette';
import { inwardTriangles } from '../testing/winding';
import { generateChunk } from '../world/generate';
import { getBakedTextures } from './bake';
import { createChunkKit } from './ChunkBuilder';
import { fenceBox, fenceWires, MAX_FENCE_WIRES, VergeFence } from './fence';
import { createLook } from './toon';

const kit = createChunkKit(createLook(ACTIVE_PALETTE), getBakedTextures());
const chunks = [1, 7, 11].flatMap((seed) => Array.from({ length: 80 }, (_, index) => generateChunk(seed, index)));

describe('the verge’s fence', () => {
  it('stands every post on the ground at its own height and lean, its rails between their tops and the ground', () => {
    const fence = new VergeFence(kit.fenceGeometry, kit.fittingMaterial, kit.fenceOutlineMaterial);
    const m = new Matrix4();
    let rails = 0;
    for (const chunk of chunks) {
      fence.build(chunk);
      expect(fence.posts.visible).toBe(chunk.near.fencePosts.length + chunk.near.linePosts.length > 0);
      // The mesh's posts, pipes too thin for an outline or a shadow, come after everything that has one.
      const outline = fence.object.children[1] as InstancedMesh;
      expect(outline.count).toBe(fence.posts.count - chunk.near.fencePosts.filter((p) => p.kind === 'mesh').length);
      const all = fence.posts.count;
      const pass = [] as unknown as Parameters<InstancedMesh['onBeforeShadow']>;
      fence.posts.onBeforeShadow(...pass);
      expect(fence.posts.count).toBe(outline.count);
      fence.posts.onAfterShadow(...pass);
      expect(fence.posts.count).toBe(all);
      let i = 0;
      for (const p of chunk.near.fencePosts.filter((q) => q.kind !== 'mesh')) {
        fence.posts.getMatrixAt(i++, m);
        const top = new Vector3(0, 1, 0).applyMatrix4(m);
        expect(top.distanceTo(new Vector3(p.x + p.lean, p.height, -p.lateral))).toBeLessThan(1e-4);
        if (p.kind !== 'ranch' || !p.next || p.broken) continue;
        for (let rail = 0; rail < 2; rail++, rails++) {
          fence.posts.getMatrixAt(i++, m);
          for (const [side, post] of [[-1, p], [1, p.next]] as const) {
            const end = new Vector3(side, 1, 0).applyMatrix4(m);
            expect(end.x).toBeCloseTo(post.x, 4);
            expect(end.y).toBeLessThan(post.height);
            expect(end.y).toBeGreaterThan(0.5);
          }
        }
      }
    }
    expect(rails).toBeGreaterThan(0);
    fence.dispose();
  });

  it('runs its wires from post to post, within the pool, a mesh’s straight over all of its, and none along a broken bay', () => {
    for (const { near } of chunks) {
      let wires = 0;
      fenceWires(near.fencePosts, (x0, x1, y0, y1, lateral) => {
        wires++;
        expect(x1).toBeGreaterThan(x0);
        expect(x1).toBeLessThan(CHUNK_LENGTH + 5);
        expect(Math.min(y0, y1)).toBeGreaterThan(0);
        expect(lateral).toBeLessThan(near.fencePosts[0]!.lateral - 0.02);
      });
      const starts = near.fencePosts.filter((p, i, all) => p.next && !p.broken && !(p.kind === 'mesh' && all[i - 1]?.kind === 'mesh' && all[i - 1]!.next));
      expect(wires).toBe(starts.reduce((n, p) => n + FENCE_WIRES[p.kind].up.length, 0));
      for (const p of near.fencePosts) if (p.kind === 'mesh' && p.next) expect([p.height, p.broken]).toEqual([p.next.height, false]);
      expect(wires).toBeLessThanOrEqual(MAX_FENCE_WIRES);
    }
  });

  it('has its box facing out, less the two sides nothing sees', () => {
    expect(inwardTriangles(fenceBox())).toBe(0);
    expect(fenceBox().getIndex()!.count / 3).toBe(8);
  });
});
