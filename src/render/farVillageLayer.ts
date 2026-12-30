import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Points, Sphere } from 'three';
import { WINDOW_GLOW } from '../materials';
import { farVillageFrom, type FarVillage } from '../world/farVillages';
import type { FarChunk, FeatureLayer, LayerKind } from './ChunkBuilder';
import { FACE, HOUSE_LAMPS, HouseWriter } from './houseMesh';
import { createSurfaceMaterial } from './surface';
import { flagFilled } from './villages';

/*
 * The villages at the foot of the woods, in the far band (#302; world/farVillages.ts): their houses, as the hamlets' own farthest
 * ones are built (render/houseMesh.ts) and in their material, so no program or texture is added: one mesh a slot and one draw where a
 * village is in view. Of each house only its body and what lies flat on it are drawn: windows, that light up at dusk, and eave ends.
 * Their trees are cards of the ridges' crowns' mesh (render/vegetation/ridgeCrowns.ts).
 */

/** The most vertices and triangles a village is written in; render/farVillageLayer.test.ts keeps a sample within 80% of them. */
export const MAX_FAR_VILLAGE_VERTICES = 16_000;
export const MAX_FAR_VILLAGE_TRIANGLES = 8_000;

/** Write a village's houses in the frame of a slot that starts at `start`; returns the triangles drawn of them. */
export function writeFarVillage(writer: HouseWriter, village: FarVillage | null, start: number): number {
  writer.reset();
  // The nearest row first: it hides the most.
  for (const h of [...(village?.houses ?? [])].sort((a, b) => a.lateral - b.lateral)) writer.house({ ...h, x: h.x - start });
  writer.finish();
  return writer.triangles[0]! + writer.triangles[FACE]!;
}

/** A slot's empty geometry for a village, and its writer. */
export function createFarVillageGeometry(): { geometry: BufferGeometry; writer: HouseWriter } {
  const geometry = new BufferGeometry();
  const attribute = (name: string, size: number): Float32Array => {
    const a = new BufferAttribute(new Float32Array(MAX_FAR_VILLAGE_VERTICES * size), size);
    a.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a.array as Float32Array;
  };
  const index = new BufferAttribute(new Uint16Array(MAX_FAR_VILLAGE_TRIANGLES * 3), 1);
  index.setUsage(DynamicDrawUsage);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  geometry.boundingSphere = new Sphere();
  return { geometry, writer: new HouseWriter(attribute('position', 3), attribute('normal', 3), attribute('uv', 2), index.array as Uint16Array) };
}

/** The far villages' houses: register in FAR_LAYERS (render/layers.ts). */
export const farVillageLayer: LayerKind<FarChunk> = {
  name: 'far-villages',
  setup({ look, textures }) {
    // No ink: they stand past where the depth edges fade out (EDGE_FADE_FAR_M).
    const material = createSurfaceMaterial(look, 'kawara', { map: textures.kawara, glow: WINDOW_GLOW, lamps: { kinds: HOUSE_LAMPS } });
    return {
      create(): FeatureLayer<FarChunk> {
        const object = new Group();
        object.name = 'far-villages';
        const { geometry, writer } = createFarVillageGeometry();
        // One instance, so it draws with the houses' own program.
        const mesh = new InstancedMesh(geometry, material, 1);
        mesh.name = 'far-village';
        mesh.visible = false;
        // Never drawn, but in every frame's scene, so its buffers are there from the first (render/villages.ts).
        const keeper = new Points(geometry, []);
        keeper.frustumCulled = false;
        object.add(mesh, keeper);
        return {
          object,
          build(far) {
            const filled = writer.vertices;
            const triangles = writeFarVillage(writer, farVillageFrom(far.seed, far.start), far.start);
            mesh.visible = triangles > 0;
            geometry.setDrawRange(0, triangles * 3);
            if (triangles === 0) return;
            // Nothing of the last village is left past what this one wrote.
            if (filled > writer.vertices) writer.position.fill(0, writer.vertices * 3, filled * 3);
            flagFilled(geometry, writer.vertices, triangles * 3);
            mesh.computeBoundingSphere();
          },
          dispose() {
            geometry.dispose();
            mesh.dispose();
          },
        };
      },
      dispose() {
        material.dispose();
      },
    };
  },
};
