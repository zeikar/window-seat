import { BoxGeometry, Group, InstancedMesh, type Material, Matrix4 } from 'three';
import { BRIDGE_RAILING_POST_SPACING, BRIDGE_RAILING_SIZE, CHUNK_LENGTH } from '../config';
import { ALBEDO, WATERSIDE } from '../palette';
import type { ChunkDescription } from '../world/generate';
import type { BridgePart } from '../world/river';
import type { FeatureLayer, LayerFactory, LayerKind } from './ChunkBuilder';
import { createSurfaceMaterial } from './surface';
import { setDrawn } from './watersideMaterial';

/*
 * The near band's bridges (world/river.ts, BridgePart): the oxide-red deck girder under the
 * track, the walkway along the window side with its railing (a handrail, a middle rail and
 * posts), and the concrete abutments and piers. All of it lies below the window and outside
 * the structure gauge; seen from the seat, a bridge is the ground falling away to the river.
 * No poles or fence stand on it (world/generate.ts).
 */

/** Most bridges in one chunk (one per river-valley core, and cores lie far apart). */
const MAX_BRIDGES = 1;
/** Railing posts in one chunk at most: one every BRIDGE_RAILING_POST_SPACING. */
const MAX_POSTS = Math.ceil(CHUNK_LENGTH / BRIDGE_RAILING_POST_SPACING) + 1;
/** Girder boxes, one per bridge. */
export const MAX_GIRDERS = MAX_BRIDGES;
/** Walkway and railing boxes: per bridge the walkway and two rails, then the posts. */
export const MAX_RAILING = MAX_BRIDGES * 3 + MAX_POSTS;
/** Concrete boxes: per bridge two abutments and its piers. */
export const MAX_CONCRETE = MAX_BRIDGES * 16;

const scratch = new Matrix4();

/** Write box `n` of a mesh: x along the line, a lateral range and a height range. */
function setBox(mesh: InstancedMesh, n: number, x0: number, x1: number, lateral0: number, lateral1: number, bottom: number, top: number): void {
  scratch.makeScale(x1 - x0, top - bottom, lateral1 - lateral0).setPosition(x0, bottom, -lateral1);
  mesh.setMatrixAt(n, scratch);
}

function finish(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (count > 0) mesh.computeBoundingSphere();
  setDrawn(mesh, count > 0);
}

class BridgeLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly girders: InstancedMesh;
  readonly railing: InstancedMesh;
  readonly concrete: InstancedMesh;

  constructor(box: BoxGeometry, girder: Material, railing: Material, concrete: Material) {
    this.object.name = 'bridge';
    this.girders = new InstancedMesh(box, girder, MAX_GIRDERS);
    this.girders.name = 'bridge-girders';
    this.railing = new InstancedMesh(box, railing, MAX_RAILING);
    this.railing.name = 'bridge-railing';
    this.concrete = new InstancedMesh(box, concrete, MAX_CONCRETE);
    this.concrete.name = 'bridge-concrete';
    this.object.add(this.girders, this.railing, this.concrete);
  }

  build(chunk: ChunkDescription): void {
    let girders = 0;
    let railing = 0;
    let concrete = 0;
    for (const p of chunk.near.bridgeParts) {
      if (p.kind === 'pier' || p.kind === 'abutment') {
        if (concrete < MAX_CONCRETE) setBox(this.concrete, concrete++, p.x0, p.x1, p.lateral0, p.lateral1, p.bottom, p.top);
      } else if (p.kind === 'girder') {
        if (girders < MAX_GIRDERS) setBox(this.girders, girders++, p.x0, p.x1, p.lateral0, p.lateral1, p.bottom, p.top);
      } else if (p.kind === 'railing') {
        railing = this.buildRailing(chunk, p, railing);
      } else if (railing < MAX_RAILING) {
        setBox(this.railing, railing++, p.x0, p.x1, p.lateral0, p.lateral1, p.bottom, p.top);
      }
    }
    finish(this.girders, girders);
    finish(this.railing, railing);
    finish(this.concrete, concrete);
  }

  /** A railing: its handrail and middle rail along its length, and a post on every multiple of the spacing. */
  private buildRailing(chunk: ChunkDescription, p: BridgePart, n: number): number {
    const size = BRIDGE_RAILING_SIZE;
    const rails = [p.top - size, (p.bottom + p.top) / 2 - size / 2];
    for (let i = 0; i < rails.length; i++) {
      const y = rails[i] ?? 0;
      if (n < MAX_RAILING) setBox(this.railing, n++, p.x0, p.x1, p.lateral0, p.lateral1, y, y + size);
    }
    // Posts on the world's grid, so a railing cut by a chunk edge keeps its rhythm.
    const spacing = BRIDGE_RAILING_POST_SPACING;
    for (let k = Math.ceil((chunk.start + p.x0) / spacing); k * spacing < chunk.start + p.x1; k++) {
      if (n >= MAX_RAILING) break;
      const x = k * spacing - chunk.start;
      setBox(this.railing, n++, x - size / 2, x + size / 2, p.lateral0, p.lateral1, p.bottom, p.top);
    }
    return n;
  }

  dispose(): void {
    this.girders.dispose();
    this.railing.dispose();
    this.concrete.dispose();
  }
}

/** The near band's bridges: register in NEAR_LAYERS (render/layers.ts). */
export const bridgeLayer: LayerKind<ChunkDescription> = {
  name: 'bridge',
  setup({ look }): LayerFactory<ChunkDescription> {
    const box = new BoxGeometry(1, 1, 1);
    box.translate(0.5, 0.5, 0.5);
    const girder = createSurfaceMaterial(look, 'paintedMetal', { color: WATERSIDE.girder, ink: 'solid' });
    const railing = createSurfaceMaterial(look, 'paintedMetal', { color: WATERSIDE.railing, ink: 'solid' });
    const concrete = createSurfaceMaterial(look, 'concrete', { color: ALBEDO.concrete[1], ink: 'solid' });
    return {
      create: () => new BridgeLayer(box, girder, railing, concrete),
      dispose() {
        box.dispose();
        girder.dispose();
        railing.dispose();
        concrete.dispose();
      },
    };
  },
};
