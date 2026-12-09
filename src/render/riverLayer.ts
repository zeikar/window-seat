import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Mesh, type ShaderMaterial } from 'three';
import { RIVER_FLOW_SPEED, RIVER_WATER_TILE_M } from '../config';
import { WATERSIDE } from '../palette';
import type { ChunkDescription } from '../world/generate';
import {
  interpolateKnots,
  RIVER_ROWS,
  VALLEY_KNOTS,
  VALLEY_ROWS,
  valleyHeight,
  valleyKnots,
  waterHeight,
  channelEdges,
  type RiverValley,
} from '../world/river';
import type { FeatureLayer, LayerFactory, LayerKind } from './ChunkBuilder';
import { advanceWater, createWatersideMaterial, setDrawn, SURFACE_MEADOW, SURFACE_SAND, SURFACE_WATER } from './watersideMaterial';

/*
 * The middle band's river valleys (world/river.ts): under each bridge, the valley's ground (a
 * meadow down the sides and over the floor, gravel along the water) and the river, which runs
 * out from under the line to the far tree line and mirrors the sky. The fields stop at the
 * valley (world/generate.ts) and the near band's embankment at the abutments
 * (render/ChunkBuilder.ts), so nothing else covers it. Each chunk draws the part of a valley
 * inside [0, length); clipped edges take their heights from the valley's own polyline, so
 * neighbouring chunks meet exactly.
 */

/** Most river valleys in one chunk (a bridge per river-valley core, cores far apart). */
export const MAX_VALLEYS = 2;
/** The water drifts away from the line, downstream. */
const FLOW_X = 0;
const FLOW_Y = RIVER_FLOW_SPEED;
/** Finite-difference steps for the ground's normals (m). */
const NORMAL_DX = 0.5;
const NORMAL_DL = 2;

const ATTRIBUTES = { position: 3, normal: 3, uv: 2, aKind: 1, aEdge: 1 } as const;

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

/** Mark a refilled geometry for upload and draw its first `copies` grids. */
function refresh(mesh: Mesh, copies: number, perCopy: number): void {
  const g = mesh.geometry;
  for (const name of Object.keys(ATTRIBUTES)) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
  g.setDrawRange(0, copies * perCopy);
  if (copies > 0) g.computeBoundingSphere();
  setDrawn(mesh, copies > 0);
}

const knotX = new Float64Array(VALLEY_KNOTS);
const knotH = new Float64Array(VALLEY_KNOTS);
const knotG = new Float64Array(VALLEY_KNOTS);

function writeVertex(
  g: BufferGeometry,
  v: number,
  x: number,
  y: number,
  lateral: number,
  normal: readonly [number, number, number] | null,
  kind: number,
  edge: number,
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

class RiverLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly ground: Mesh;
  readonly water: Mesh;

  constructor(material: ShaderMaterial) {
    this.object.name = 'river';
    this.ground = new Mesh(gridGeometry(VALLEY_KNOTS, VALLEY_ROWS, MAX_VALLEYS), material);
    this.ground.name = 'river-valley';
    this.water = new Mesh(gridGeometry(2, RIVER_ROWS.length, MAX_VALLEYS), material);
    this.water.name = 'river-water';
    this.object.add(this.ground, this.water);
  }

  build(chunk: ChunkDescription): void {
    const length = chunk.length;
    const clamp = (x: number): number => Math.min(Math.max(x, 0), length);
    let count = 0;
    for (const valley of chunk.middle.rivers) {
      if (count >= MAX_VALLEYS) break;
      // The ground, row by row: the valley's polyline with its knots clipped to the chunk.
      for (let r = 0; r < VALLEY_ROWS; r++) {
        const lateral = RIVER_ROWS[r] ?? 0;
        valleyKnots(valley, lateral, knotX, knotH, knotG);
        for (let k = 0; k < VALLEY_KNOTS; k++) {
          const x = clamp(knotX[k] ?? 0);
          const h = interpolateKnots(knotX, knotH, x);
          const gravel = interpolateKnots(knotX, knotG, x);
          const v = (count * VALLEY_ROWS + r) * VALLEY_KNOTS + k;
          writeVertex(this.ground.geometry, v, x, h, lateral, groundNormal(valley, x, lateral), gravel > 0.5 ? SURFACE_SAND : SURFACE_MEADOW, 0);
        }
      }
      // The water, out to the tree line.
      for (let r = 0; r < RIVER_ROWS.length; r++) {
        const lateral = RIVER_ROWS[r] ?? 0;
        const [e0, e1] = channelEdges(valley, lateral);
        const y = waterHeight(valley, lateral);
        const v = (count * RIVER_ROWS.length + r) * 2;
        writeVertex(this.water.geometry, v, clamp(e0), y, lateral, null, SURFACE_WATER, 1e3);
        writeVertex(this.water.geometry, v + 1, clamp(e1), y, lateral, null, SURFACE_WATER, 1e3);
      }
      count++;
    }
    refresh(this.ground, count, (VALLEY_ROWS - 1) * (VALLEY_KNOTS - 1) * 6);
    refresh(this.water, count, (RIVER_ROWS.length - 1) * 6);
  }

  dispose(): void {
    this.ground.geometry.dispose();
    this.water.geometry.dispose();
  }
}

/** The middle band's river valleys: register in MIDDLE_LAYERS (render/layers.ts). */
export const riverLayer: LayerKind<ChunkDescription> = {
  name: 'river',
  setup({ look, textures }): LayerFactory<ChunkDescription> {
    const material = createWatersideMaterial(look, textures, {
      water: WATERSIDE.riverWater,
      waterTile: RIVER_WATER_TILE_M,
      mirror: [0.45, 0.9],
      glint: 0.4,
      surf: false,
    });
    return {
      create: () => new RiverLayer(material),
      update(frame) {
        advanceWater(material, frame.time, FLOW_X, FLOW_Y);
      },
      dispose() {
        material.dispose();
      },
    };
  },
};
