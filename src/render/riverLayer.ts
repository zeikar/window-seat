import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Mesh, type ShaderMaterial } from 'three';
import { CHUNK_LENGTH, MIDDLE_BAND_MAX } from '../config';
import type { ChunkDescription } from '../world/generate';
import {
  channelEdges,
  generateRivers,
  KNOT_GAP_M,
  KNOT_FLOOR,
  RIVER_ROWS,
  riverRow,
  VALLEY_KNOTS,
  VALLEY_ROWS,
  valleyHeight,
  valleyKnots,
  valleyReach,
  valleyRow,
  WATER_LAP_M,
  waterHeight,
  whiteWater,
  type RiverValley,
} from '../world/river';
import { FAR_CHUNK_LENGTH, GROUND_RENDER_ORDER, type FarChunk, type FeatureLayer, type LayerFactory, type LayerKind } from './ChunkBuilder';
import { advanceWater, createWatersideMaterial, setDrawn, SURFACE_FLOOR, SURFACE_MEADOW, SURFACE_WATER } from './watersideMaterial';

/*
 * The river valleys (world/river.ts): under each bridge, the valley's ground (a meadow down
 * the sides and over the floor, gravel in bars along the water, a dyke's path) and the river, which runs out from
 * under the line to the far tree line and mirrors the sky. The middle band draws the valley
 * and the water out to MIDDLE_BAND_MAX; the far band the water on from there to
 * RIVER_REACH_M, since its view reaches that far along the line where the middle band's does
 * not. The stones, the weir's ends and a road's bridge are parts of the hamlet boundaries' mesh
 * (render/riverShapes.ts), the reeds and willows painted trees. The fields stop at the
 * valley (world/generate.ts) and the near band's embankment at the abutments
 * (render/ChunkBuilder.ts), so nothing else covers it. Each chunk writes the whole of every
 * valley overlapping it, the same polygons as its neighbour's, and its material draws only
 * the part inside [0, CHUNK_LENGTH): the two halves meet exactly along the chunk edge, however
 * the meander carries the channel across it.
 */

/** Most river valleys in one chunk, and in one far chunk (a bridge per river-valley core, cores far apart). */
export const MAX_VALLEYS = 2;
export const MAX_FAR_VALLEYS = 2;
/** The water's rows in the middle band (out to MIDDLE_BAND_MAX) and in the far band (from it on), sharing the row at MIDDLE_BAND_MAX. */
const SPLIT_ROW = RIVER_ROWS.indexOf(MIDDLE_BAND_MAX);
const MIDDLE_WATER_ROWS = SPLIT_ROW + 1;
const FAR_WATER_ROWS = RIVER_ROWS.length - SPLIT_ROW;
/** Finite-difference steps for the ground's normals (m). */
const NORMAL_DX = 0.5;
const NORMAL_DL = 2;

/** How far (m) a valley's ground reaches in under the land at its edges. */
const RIM_LAP_M = 0.08;
const ATTRIBUTES = { position: 3, normal: 3, uv: 2, aKind: 1, aEdge: 1, aDry: 1 } as const;
/** The water's columns: its sheet's edges under the gravel, where it is as deep as it looks, and its middle. */
export const WATER_COLUMNS = 5;
const WATER_DEEP_M = 3.5;

function gridGeometry(columns: number, rows: number, copies: number): BufferGeometry {
  const g = new BufferGeometry();
  const vertices = columns * rows * copies;
  for (const [name, size] of Object.entries(ATTRIBUTES)) {
    const attribute = new BufferAttribute(new Float32Array(vertices * size), size);
    attribute.setUsage(DynamicDrawUsage);
    g.setAttribute(name, attribute);
  }
  // Vertex (copy, row, column) at (copy · rows + row) · columns + column; rows run outwards from
  // the line, columns along it, so each quad faces up.
  const index: number[] = [];
  for (let c = 0; c < copies; c++) {
    for (let r = 0; r + 1 < rows; r++) {
      for (let k = 0; k + 1 < columns; k++) {
        const a = (c * rows + r) * columns + k;
        const d = a + columns;
        index.push(a, a + 1, d + 1, a, d + 1, d);
      }
    }
  }
  g.setIndex(index);
  return g;
}

function array(g: BufferGeometry, name: keyof typeof ATTRIBUTES): Float32Array {
  return (g.getAttribute(name) as BufferAttribute).array as Float32Array;
}

/**
 * Mark a refilled geometry for upload and draw its first `copies` grids (`perCopy` indices
 * each). The unused grids are zeroed, so a slot holds the same data however it was used before.
 */
function refresh(mesh: Mesh, copies: number, perCopy: number): void {
  const g = mesh.geometry;
  const vertices = g.getAttribute('position').count;
  const used = Math.round((vertices * copies * perCopy) / (g.index as BufferAttribute).count);
  for (const [name, size] of Object.entries(ATTRIBUTES)) {
    const attribute = g.getAttribute(name) as BufferAttribute;
    (attribute.array as Float32Array).fill(0, used * size);
    attribute.needsUpdate = true;
  }
  g.setDrawRange(0, copies * perCopy);
  if (copies > 0) g.computeBoundingSphere();
  setDrawn(mesh, copies > 0);
}

const row = valleyRow();

function writeVertex(
  g: BufferGeometry,
  v: number,
  x: number,
  y: number,
  lateral: number,
  normal: readonly [number, number, number] | null,
  kind: number,
  edge: number,
  dry: number,
): void {
  const pos = array(g, 'position');
  const nor = array(g, 'normal');
  const uv = array(g, 'uv');
  pos[v * 3] = x;
  pos[v * 3 + 1] = y;
  pos[v * 3 + 2] = -lateral;
  nor[v * 3] = normal ? normal[0] : 0;
  nor[v * 3 + 1] = normal ? normal[1] : 1;
  nor[v * 3 + 2] = normal ? normal[2] : 0;
  uv[v * 2] = x;
  uv[v * 2 + 1] = lateral;
  array(g, 'aKind')[v] = kind;
  array(g, 'aEdge')[v] = edge;
  array(g, 'aDry')[v] = dry;
}

const normalScratch: [number, number, number] = [0, 1, 0];

/** The ground's normal at (x, lateral): from its height's slope along and across the line. */
function groundNormal(valley: RiverValley, x: number, lateral: number): [number, number, number] {
  const hx = (valleyHeight(valley, x + NORMAL_DX, lateral) - valleyHeight(valley, x - NORMAL_DX, lateral)) / (2 * NORMAL_DX);
  const hl = (valleyHeight(valley, x, lateral + NORMAL_DL) - valleyHeight(valley, x, lateral - NORMAL_DL)) / (2 * NORMAL_DL);
  // Height y over (x, z = −lateral): the normal is (−∂y/∂x, 1, −∂y/∂z) = (−hx, 1, hl).
  const len = Math.hypot(hx, 1, hl);
  normalScratch[0] = -hx / len;
  normalScratch[1] = 1 / len;
  normalScratch[2] = hl / len;
  return normalScratch;
}

/** Write copy `copy` of a water grid: the channel from edge to edge at row `first` onwards, `rows` of them. */
function writeWater(g: BufferGeometry, copy: number, valley: RiverValley, first: number, rows: number): void {
  for (let r = 0; r < rows; r++) {
    const lateral = riverRow(valley, first + r);
    const [e0, e1] = channelEdges(valley, lateral);
    const y = waterHeight(valley, lateral);
    const half = (e1 - e0) / 2;
    const deep = Math.min(WATER_DEEP_M, half * 0.6);
    const white = whiteWater(valley, lateral);
    const v = (copy * rows + r) * WATER_COLUMNS;
    writeVertex(g, v, e0 - WATER_LAP_M, y, lateral, null, SURFACE_WATER, -WATER_LAP_M, white);
    writeVertex(g, v + 1, e0 + deep, y, lateral, null, SURFACE_WATER, deep, white);
    writeVertex(g, v + 2, e0 + half, y, lateral, null, SURFACE_WATER, half, white);
    writeVertex(g, v + 3, e1 - deep, y, lateral, null, SURFACE_WATER, deep, white);
    writeVertex(g, v + 4, e1 + WATER_LAP_M, y, lateral, null, SURFACE_WATER, -WATER_LAP_M, white);
  }
}

class RiverLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly ground: Mesh;
  readonly water: Mesh;

  constructor(material: ShaderMaterial) {
    this.object.name = 'river';
    this.ground = new Mesh(gridGeometry(VALLEY_KNOTS, VALLEY_ROWS, MAX_VALLEYS), material);
    this.ground.name = 'river-valley';
    this.water = new Mesh(gridGeometry(WATER_COLUMNS, MIDDLE_WATER_ROWS, MAX_VALLEYS), material);
    this.water.name = 'river-water';
    // The water hides the bed under it, and what stands on the land the land.
    this.water.renderOrder = GROUND_RENDER_ORDER - 0.01;
    this.ground.renderOrder = GROUND_RENDER_ORDER;
    this.object.add(this.ground, this.water);
  }

  build(chunk: ChunkDescription): void {
    let count = 0;
    for (const valley of chunk.middle.rivers) {
      if (count >= MAX_VALLEYS) break;
      // The ground, row by row: the valley's polyline, whole.
      const [lo, hi] = [valley.x0 - valleyReach(valley, 0), valley.x1 + valleyReach(valley, 1)];
      for (let r = 0; r < VALLEY_ROWS; r++) {
        const lateral = riverRow(valley, r);
        valleyKnots(valley, lateral, row);
        let x = row.x[0]!;
        for (let k = 0; k < VALLEY_KNOTS; k++) {
          // Two knots that differ only in what they are lie in one place: a strip a millimetre wide between them
          // shades to nonsense where a pixel falls on it, and glows red.
          if (k > 0 && row.x[k]! - row.x[k - 1]! > 1.5 * KNOT_GAP_M) x = row.x[k]!;
          const v = (count * VALLEY_ROWS + r) * VALLEY_KNOTS + k;
          // At its edge it lies as the land does, so that its side sets off without a crease, and a little
          // under it, so that no sky shows between their unlike corners.
          const rim = k === 0 ? -1 : k === VALLEY_KNOTS - 1 ? 1 : 0;
          const normal = x - lo < 0.1 || hi - x < 0.1 ? null : groundNormal(valley, x, lateral);
          writeVertex(this.ground.geometry, v, x + rim * RIM_LAP_M, row.height[k]! - Math.abs(rim) * RIM_LAP_M * 0.1, lateral, normal, row.kind[k] === KNOT_FLOOR ? SURFACE_FLOOR : SURFACE_MEADOW, row.edge[k]!, row.dry[k]!);
        }
      }
      // The water, out to the band's edge.
      writeWater(this.water.geometry, count, valley, 0, MIDDLE_WATER_ROWS);
      count++;
    }
    refresh(this.ground, count, (VALLEY_ROWS - 1) * (VALLEY_KNOTS - 1) * 6);
    refresh(this.water, count, (MIDDLE_WATER_ROWS - 1) * (WATER_COLUMNS - 1) * 6);
  }

  dispose(): void {
    this.ground.geometry.dispose();
    this.water.geometry.dispose();
  }
}

/** The far band's rivers: the water of every valley in the far chunk, from MIDDLE_BAND_MAX out. */
class RiverFarLayer implements FeatureLayer<FarChunk> {
  readonly object = new Group();
  readonly water: Mesh;

  constructor(material: ShaderMaterial) {
    this.object.name = 'far-river';
    this.water = new Mesh(gridGeometry(WATER_COLUMNS, FAR_WATER_ROWS, MAX_FAR_VALLEYS), material);
    this.water.name = 'far-river-water';
    this.water.renderOrder = GROUND_RENDER_ORDER;
    this.object.add(this.water);
  }

  build(far: FarChunk): void {
    let count = 0;
    for (const valley of generateRivers(far.seed, far.start, far.start + far.length)) {
      if (count >= MAX_FAR_VALLEYS) break;
      writeWater(this.water.geometry, count++, valley, SPLIT_ROW, FAR_WATER_ROWS);
    }
    refresh(this.water, count, (FAR_WATER_ROWS - 1) * (WATER_COLUMNS - 1) * 6);
  }

  dispose(): void {
    this.water.geometry.dispose();
  }
}

/** The river's water, its look and its flow, clipped to a band's chunks of `clip` metres. */
function riverMaterial(context: Parameters<LayerKind<unknown>['setup']>[0], clip: number): ShaderMaterial {
  return createWatersideMaterial(context.look, context.textures, {
    water: 'river',
    surf: false,
    clip,
  });
}

/** The middle band's river valleys: register in MIDDLE_LAYERS (render/layers.ts). */
export const riverLayer: LayerKind<ChunkDescription> = {
  name: 'river',
  setup(context): LayerFactory<ChunkDescription> {
    const material = riverMaterial(context, CHUNK_LENGTH);
    return {
      create: () => new RiverLayer(material),
      update(frame) {
        advanceWater(material, 'river', frame.time);
      },
      dispose() {
        material.dispose();
      },
    };
  },
};

/** The far band's rivers, out to the tree line: register in FAR_LAYERS (render/layers.ts). */
export const riverFarLayer: LayerKind<FarChunk> = {
  name: 'far-river',
  setup(context): LayerFactory<FarChunk> {
    const material = riverMaterial(context, FAR_CHUNK_LENGTH);
    return {
      create: () => new RiverFarLayer(material),
      update(frame) {
        advanceWater(material, 'river', frame.time);
      },
      dispose() {
        material.dispose();
      },
    };
  },
};
