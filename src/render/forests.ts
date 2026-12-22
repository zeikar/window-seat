import { BufferAttribute, type BufferGeometry, ConeGeometry, CylinderGeometry, Group, InstancedMesh, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TREE_SHAPES } from '../config';
import { FOREST } from '../palette';
import { MAX_TREES_PER_KIND, TREE_KINDS, type TreeKind } from '../world/forests';
import type { ChunkDescription } from '../world/generate';
import { kawaraBandV, type KawaraBand } from './bake';
import type { FeatureLayer, LayerKind } from './ChunkBuilder';
import { createSurfaceMaterial } from './surface';
import { CoverGround, placeInstance, refreshInstances } from './villages';

/*
 * The forest layer (middle band): every tree of the chunk (the forest, orchard and grove
 * parcels' trees and village garden trees), and the forest floor under the forest and grove
 * parcels, which the band's own ground leaves to this layer.
 *
 * Each tree kind is one shared geometry made once per world at a reference height, its crown
 * and trunk mapped onto the foliage and bark bands of the kawara atlas (render/bake.ts), so the
 * trees share one toon material and one texture with the houses. Each slot holds one
 * InstancedMesh per tree kind, sized for the most a chunk can hold, refilled in place per
 * chunk; an instance is the reference tree turned and scaled to the tree's height. No
 * hulls: from Medium up the depth edges draw the crowns' silhouettes, as in a painted background.
 */

/** The reference height each kind's geometry is built at (m); its crown is TREE_SHAPES' share of it. */
export const TREE_REFERENCE_HEIGHT: Readonly<Record<TreeKind, number>> = { cedar: 14, broadleaf: 8, bush: 3, bamboo: 10 };

/**
 * Segments round and up a crown lump: coarse, as a forest frame holds hundreds of lumps and
 * toon shading draws each as a few flat bands anyway (36 triangles a lump).
 */
const LUMP_SEGMENTS = 6;
const LUMP_RINGS = 4;

/** A crown lump of radius `r`, mapped onto the broadleaf band. */
function lump(r: number): BufferGeometry {
  return intoBand(new SphereGeometry(r, LUMP_SEGMENTS, LUMP_RINGS), 'broadleaf', 1);
}

/** Map a primitive's uvs into an atlas band (v across the band, u repeated `repeat` times). */
function intoBand(g: BufferGeometry, band: KawaraBand, repeat: number): BufferGeometry {
  const [v0, v1] = kawaraBandV(band);
  const uv = g.getAttribute('uv') as BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * repeat, v0 + uv.getY(i) * (v1 - v0));
  return g;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

/** A tree kind's geometry: base of the trunk at the origin, TREE_REFERENCE_HEIGHT tall. */
export function treeGeometry(kind: TreeKind): BufferGeometry {
  const h = TREE_REFERENCE_HEIGHT[kind];
  const crown = h * TREE_SHAPES[kind].crown;
  if (kind === 'cedar') {
    // A cedar: a straight trunk and a tall, narrow crown of two stacked cones.
    const trunk = intoBand(new CylinderGeometry(0.22, 0.32, h * 0.32, 6, 1, true), 'bark', 1);
    trunk.translate(0, h * 0.16, 0);
    const lowerHeight = h * 0.56;
    const lower = intoBand(new ConeGeometry(crown, lowerHeight, 9, 1), 'cedar', 3);
    lower.translate(0, h * 0.17 + lowerHeight / 2, 0);
    const upperHeight = h * 0.55;
    const upper = intoBand(new ConeGeometry(crown * 0.72, upperHeight, 9, 1), 'cedar', 2);
    upper.translate(0, h - upperHeight / 2, 0);
    return merged([trunk, lower, upper]);
  }
  if (kind === 'bamboo') {
    // A clump of bamboo: thin culms rising from one root, leaning a little outwards, under
    // narrow plumes of leaves up the top half: tall and soft against the woods.
    const culms: [number, number, number][] = [
      // angle round the clump (turns), lean outwards (m at the top), share of the height
      [0, 0.55, 1],
      [0.36, 0.75, 0.92],
      [0.7, 0.6, 0.96],
    ];
    const parts: BufferGeometry[] = [];
    for (const [turn, lean, share] of culms) {
      const a = turn * Math.PI * 2;
      const top = h * share;
      const culm = intoBand(new CylinderGeometry(0.035, 0.06, top * 0.8, 4, 1, true), 'cedar', 1);
      culm.rotateZ(-Math.atan2(lean * 0.8, top * 0.8));
      culm.rotateY(-a);
      culm.translate(Math.cos(a) * lean * 0.4, top * 0.4, Math.sin(a) * lean * 0.4);
      parts.push(culm);
    }
    // The plumes: two tall lumps up the upper half, none reaching past the crown.
    const plumes: [number, number, number, number, number][] = [
      // x, z (shares of the crown), centre height and half-height (shares of h), radius (share of the crown)
      [0.1, -0.05, 0.64, 0.22, 0.85],
      [-0.12, 0.14, 0.82, 0.18, 0.7],
    ];
    for (const [x, z, y, half, r] of plumes) {
      const g = lump(1);
      g.scale(crown * r, h * half, crown * r);
      g.translate(crown * x, h * y, crown * z);
      parts.push(g);
    }
    return merged(parts);
  }
  if (kind === 'bush') {
    // A bush: one low lump, from just above the ground to the reference height.
    const g = lump(1);
    g.scale(crown, h * 0.47, crown);
    g.translate(0, h * 0.53, 0);
    return merged([g]);
  }
  // A broadleaf tree: a short trunk under a rounded crown of lumps, low enough to hide most of it.
  const trunk = intoBand(new CylinderGeometry(0.16, 0.26, h * 0.4, 6, 1, true), 'bark', 1);
  trunk.translate(0, h * 0.2, 0);
  const lumps: [number, number, number, number][] = [
    // x, y, z, radius as shares of the crown radius (y of the height); none reaches past the crown.
    [0, 0.64, 0, 0.8],
    [0.42, 0.44, 0.2, 0.53],
    [-0.38, 0.47, -0.24, 0.53],
    [-0.1, 0.42, 0.45, 0.5],
  ];
  const parts = lumps.map(([x, y, z, r]) => {
    const g = lump(crown * r);
    g.translate(crown * x, h * y, crown * z);
    return g;
  });
  // Keep the top of the crown at the reference height.
  const top = h * 0.64 + crown * 0.8;
  for (const p of parts) p.translate(0, h - top, 0);
  return merged([trunk, ...parts]);
}

/** The forest layer kind: trees and the forest floor, in the middle band. */
export const forestLayer: LayerKind<ChunkDescription> = {
  name: 'forests',
  setup({ look, textures }) {
    const geometries = TREE_KINDS.map(treeGeometry);
    const material = createSurfaceMaterial(look, 'foliage', { map: textures.kawara, ink: 'foliage' });
    const floorMaterial = createSurfaceMaterial(look, 'grass', { color: FOREST.floor, map: textures.grass });
    return {
      create(): FeatureLayer<ChunkDescription> {
        const object = new Group();
        object.name = 'forests';
        const floor = new CoverGround(floorMaterial, 'forest', 'grove');
        const trees = geometries.map((g, k) => {
          const mesh = new InstancedMesh(g, material, MAX_TREES_PER_KIND);
          mesh.name = `trees-${TREE_KINDS[k]}`;
          return mesh;
        });
        object.add(floor.mesh, ...trees);
        const counts = new Array<number>(TREE_KINDS.length).fill(0);
        return {
          object,
          build(chunk) {
            floor.build(chunk);
            counts.fill(0);
            for (const t of chunk.middle.trees) {
              const k = TREE_KINDS.indexOf(t.kind);
              const mesh = trees[k];
              const n = counts[k] ?? 0;
              if (!mesh || n >= MAX_TREES_PER_KIND) continue;
              placeInstance(mesh, n, t.x, t.lateral, t.rotation, t.height / TREE_REFERENCE_HEIGHT[t.kind]);
              counts[k] = n + 1;
            }
            trees.forEach((mesh, k) => refreshInstances(mesh, counts[k] ?? 0));
          },
          dispose() {
            floor.dispose();
            for (const mesh of trees) mesh.dispose();
          },
        };
      },
      dispose() {
        for (const g of geometries) g.dispose();
        material.dispose();
        floorMaterial.dispose();
      },
    };
  },
};
