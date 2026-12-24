import { BufferAttribute, BufferGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, Points, Sphere, Vector3, type ShaderMaterial } from 'three';
import { CHUNK_LENGTH, CUTTING } from '../config';
import { cuttingHeight, cuttingWall, type Cutting } from '../world/cutting';
import type { ChunkDescription } from '../world/generate';

/*
 * The banks of the cuttings in the woods (world/cutting.ts, #197): a wall of field stones or bare earth close
 * by the window, and over it the slope up to the trees. Drawn by the tunnels' hill's own programs
 * (render/tunnelLayers.ts), whose stone and grass they are: a mesh a slot, in a pool of its own, and one
 * draw where there is one.
 *
 * A vertex carries its normal in `aAlong` (along, up), and in `aLateral` what it is: −10 and under, stone, by
 * how far below the wall's top it is; −2 and a little under, grass, by how much of its light it has lost.
 */

const COLUMN_M = 2.5;
/** Rows across a bank: a wall's two, and the slope's and the hill's behind it (m out). */
const SLOPE_ROWS = [CUTTING.footM + CUTTING.batterM, 14.6, 15.8, 17.4, 19.4, 22, CUTTING.crestM, CUTTING.levelM, 39, CUTTING.outerM] as const;
const ROWS = 2 + SLOPE_ROWS.length;
/** Two cuttings' ends can lie in a chunk. */
const MAX_COLUMNS = Math.ceil(CHUNK_LENGTH / COLUMN_M) + 5;
export const MAX_CUTTING_TRIANGLES = (MAX_COLUMNS - 1) * (ROWS - 1) * 2;

/** The bank's shade under the trees, by how far out it is. */
const shade = (lateral: number): number => -0.22 - 0.33 * Math.min(Math.max((lateral - 15) / 9, 0), 1);

/** One slot's banks. */
export class CuttingBanks {
  readonly mesh: InstancedMesh;
  /** Draws nothing, in every frame: the pool is there from the first (render/ChunkBuilder.ts). */
  readonly keeper: Points;

  constructor(material: ShaderMaterial, depthMaterial: ShaderMaterial) {
    const g = new BufferGeometry();
    for (const [name, size] of [['position', 3], ['aAlong', 2], ['aLateral', 1]] as const) {
      const a = new BufferAttribute(new Float32Array(MAX_COLUMNS * ROWS * size), size);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
    }
    // Read by nothing, but the hill's box has one: without it these banks would compile a program of their own.
    g.setAttribute('normal', new BufferAttribute(new Float32Array(MAX_COLUMNS * ROWS * 3), 3));
    g.setIndex(new BufferAttribute(new Uint16Array(MAX_CUTTING_TRIANGLES * 3), 1));
    g.index!.setUsage(DynamicDrawUsage);
    g.setDrawRange(0, 0);
    this.mesh = new InstancedMesh(g, material, 1);
    this.mesh.name = 'cutting-banks';
    this.mesh.customDepthMaterial = depthMaterial;
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(3), 3);
    this.mesh.setMatrixAt(0, new Matrix4());
    this.mesh.boundingSphere = new Sphere();
    this.mesh.visible = false;
    this.keeper = new Points(g, []);
    this.keeper.frustumCulled = false;
  }

  build(chunk: ChunkDescription): void {
    const g = this.mesh.geometry;
    const index = g.index!.array;
    let columns = 0;
    let n = 0;
    let from = Infinity;
    let to = -Infinity;
    for (const c of chunk.middle.cuttings) {
      const [x0, x1] = [Math.max(c.x0, 0), Math.min(c.x1, chunk.length)];
      const steps = Math.ceil((x1 - x0) / COLUMN_M);
      if (steps < 1 || columns + steps + 1 > MAX_COLUMNS) continue;
      for (let k = 0; k <= steps; k++, columns++) {
        this.column(c, x0 + ((x1 - x0) * k) / steps, columns);
        if (k === steps) continue;
        for (let r = 0; r + 1 < ROWS; r++) {
          // The wall's top and the slope's foot are one place, with two normals.
          if (r === 1) continue;
          const o = columns * ROWS + r;
          for (const i of [o, o + ROWS, o + ROWS + 1, o, o + ROWS + 1, o + 1]) index[n++] = i;
        }
      }
      from = Math.min(from, x0);
      to = Math.max(to, x1);
    }
    g.setDrawRange(0, n);
    g.index!.needsUpdate = true;
    for (const name of ['position', 'aAlong', 'aLateral']) g.getAttribute(name).needsUpdate = true;
    this.mesh.visible = n > 0;
    if (n > 0) this.mesh.boundingSphere!.set(new Vector3((from + to) / 2, 4, -(CUTTING.footM + CUTTING.outerM) / 2), Math.hypot((to - from) / 2, (CUTTING.outerM - CUTTING.footM) / 2, 8));
  }

  private column(c: Cutting, x: number, column: number): void {
    const g = this.mesh.geometry;
    const position = g.getAttribute('position') as BufferAttribute;
    const along = g.getAttribute('aAlong') as BufferAttribute;
    const kind = g.getAttribute('aLateral') as BufferAttribute;
    const wall = cuttingWall(c, x);
    const put = (r: number, y: number, lateral: number, nx: number, ny: number, what: number): void => {
      const v = column * ROWS + r;
      position.setXYZ(v, x, y, -lateral);
      along.setXY(v, nx, ny);
      kind.setX(v, what);
    };
    // Its foot goes under the ground; where there is nothing of it left, all of it.
    const under = 0.25;
    put(0, -under, CUTTING.footM - 0.05, 0, 0.18, c.stone ? -10 - wall - under : -2.62);
    put(1, wall, SLOPE_ROWS[0], 0, 0.18, c.stone ? -10 : -2.25);
    SLOPE_ROWS.forEach((lateral, i) => {
      const at = (dx: number, dl: number): number => cuttingHeight(c, x + dx, lateral + dl);
      const h = i === 0 ? wall : at(0, 0);
      const nx = -(at(0.5, 0.01) - at(-0.5, 0.01));
      const nl = -(at(0, 0.6) - h) / 0.6;
      const long = Math.hypot(nx, 1, nl);
      put(2 + i, h > 0.02 ? h : -0.06, lateral, nx / long, 1 / long, -2 + shade(lateral));
    });
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
