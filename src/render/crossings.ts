import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Vector3,
  type Material,
  type ShaderMaterial,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CHUNK_LENGTH,
  CROSSING_ARM_RADIUS,
  CROSSING_ARM_STRIPE_M,
  CROSSING_ARM_UP_DEG,
  CROSSING_BARRIER_LATERAL,
  CROSSING_BARRIER_OFFSET_M,
  CROSSING_BARRIER_PIVOT_HEIGHT,
  CROSSING_EDGE_LINE_INSET_M,
  CROSSING_EDGE_LINE_M,
  CROSSING_EDGE_LINE_OUTER_M,
  CROSSING_LAMP_HALF_SPACING,
  CROSSING_LAMP_HEIGHT,
  CROSSING_LAMP_PLATE_RADIUS,
  CROSSING_LAMP_RADIUS,
  CROSSING_MACHINE_LATERAL,
  CROSSING_POST_BAND_M,
  CROSSING_POST_HEIGHT,
  CROSSING_POST_LATERAL,
  CROSSING_POST_RADIUS,
  CROSSING_RAMP_RUN_M,
  CROSSING_ROAD_WIDTH_M,
  CROSSING_SIGN_ANGLE_DEG,
  CROSSING_SIGN_HEIGHT,
  CROSSING_SIGN_LENGTH,
  CROSSING_SIGN_WIDTH,
  CROSSING_STRIPE_M,
  EMBANKMENT_CREST_HALF_WIDTH,
  FEATURE_SPACING_M,
} from '../config';
import { CROSSING } from '../palette';
import {
  CROSSING_ARM_LENGTH,
  CROSSING_COUNTERWEIGHT_M,
  CROSSING_LAMP_OFFSETS,
  CROSSING_MACHINE_HALF_SIZE,
  CROSSING_MACHINE_HEIGHT,
  CROSSING_ROAD_INNER,
  createCrossingState,
  crossingRoadHeight,
  crossingState,
} from '../world/crossings';
import type { ChunkDescription } from '../world/generate';
import { LANE_INNER } from '../world/landuse';
import { CROSSING_HALF_EXTENT, ownsPoint } from '../world/line';
import type { FeatureLayer, LayerFactory, LayerFrame, LayerKind } from './ChunkBuilder';
import { createLightColors, createOutline, createOutlineMaterial, createSurfaceMaterial } from './surface';

/*
 * Level crossings (world/crossings.ts), as two feature layers:
 *
 * - `crossingSignals` (near band): each crossing's signal post, with its black-and-yellow
 *   bands, the striped crossing sign and the two lamps on their black backplates, and its
 *   barrier, a machine with a striped arm. Posts, sign and arm are outlined. Drawn by the chunk
 *   that owns the road centre. Every frame each lamp shows the lit or the unlit red and the arm
 *   turns to the barrier's angle, from crossingState: pure in the train's distance and the ride
 *   time, so `?freeze` holds them still. A lit lamp shows its full red whatever the sun, with
 *   no glow.
 * - `crossingRoads` (middle band, as the road runs out across the fields): each crossing's road
 *   from the track down its ramp to LANE_INNER, with white edge lines out to
 *   CROSSING_EDGE_LINE_OUTER_M; each chunk draws the part of the road inside it. From the ramp's
 *   foot the road runs on as the land use's lane (world/landuse.ts), which the middle band's
 *   ground draws with the farm tracks and ditches (render/roads.ts), so nothing is drawn twice.
 */

/**
 * Most crossings with a road in one chunk: their road centres lie within half a road of the
 * chunk, and two crossings' centres are at least a crossing's extent plus FEATURE_SPACING_M
 * apart (world/line.ts).
 */
export const MAX_CROSSINGS = Math.ceil((CHUNK_LENGTH + CROSSING_ROAD_WIDTH_M) / (2 * CROSSING_HALF_EXTENT + FEATURE_SPACING_M));

const UP_RAD = (CROSSING_ARM_UP_DEG * Math.PI) / 180;

/** Fill a geometry's `color` attribute with one palette colour (linear), for a vertex-coloured merge. */
function paint(g: BufferGeometry, hex: number): BufferGeometry {
  const c = new Color(hex);
  const n = g.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    data[i * 3] = c.r;
    data[i * 3 + 1] = c.g;
    data[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new BufferAttribute(data, 3));
  return g;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** Alternating black and yellow, from the first stripe's colour. */
function stripe(i: number, firstYellow: boolean): number {
  return (i % 2 === 0) === firstYellow ? CROSSING.stripeYellow : CROSSING.stripeBlack;
}

/**
 * The signal post with its lamps' backplates and bracket, the crossing sign, and the barrier's
 * machine: one vertex-coloured geometry, its origin at the post's foot, `z = −lateral` (the
 * train's side is +z).
 */
function signalGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const black = CROSSING.stripeBlack;
  const bands = Math.round(CROSSING_POST_HEIGHT / CROSSING_POST_BAND_M);
  const band = CROSSING_POST_HEIGHT / bands;
  for (let i = 0; i < bands; i++) {
    const g = new CylinderGeometry(CROSSING_POST_RADIUS, CROSSING_POST_RADIUS, band, 12, 1);
    g.translate(0, band * (i + 0.5), 0);
    parts.push(paint(g, stripe(i, false)));
  }
  const cap = new CylinderGeometry(CROSSING_POST_RADIUS * 1.25, CROSSING_POST_RADIUS * 1.25, 0.06, 12, 1);
  cap.translate(0, CROSSING_POST_HEIGHT + 0.03, 0);
  parts.push(paint(cap, black));

  // The lamps' bracket across the post, their backplates (each lens shows through both faces)
  // and a visor over each lens, front and back.
  // The bracket ends under the backplates, short of the lenses, so its outline stays behind them.
  const bracket = new BoxGeometry(2 * (CROSSING_LAMP_HALF_SPACING - CROSSING_LAMP_PLATE_RADIUS + 0.06), 0.07, 0.04);
  bracket.translate(0, CROSSING_LAMP_HEIGHT, 0);
  parts.push(paint(bracket, black));
  for (const dx of CROSSING_LAMP_OFFSETS) {
    const plate = new CylinderGeometry(CROSSING_LAMP_PLATE_RADIUS, CROSSING_LAMP_PLATE_RADIUS, 0.05, 24, 1);
    plate.rotateX(Math.PI / 2);
    plate.translate(dx, CROSSING_LAMP_HEIGHT, 0);
    parts.push(paint(plate, black));
    for (const side of [1, -1]) {
      const visor = new BoxGeometry(CROSSING_LAMP_RADIUS * 2.1, 0.03, 0.13);
      visor.translate(dx, CROSSING_LAMP_HEIGHT + CROSSING_LAMP_RADIUS + 0.03, side * 0.09);
      parts.push(paint(visor, black));
    }
  }

  // The crossing sign: an X of two boards in black and yellow stripes, on the train's side of the post.
  const angle = (CROSSING_SIGN_ANGLE_DEG * Math.PI) / 180;
  const stripes = 2 * Math.round((CROSSING_SIGN_LENGTH / CROSSING_STRIPE_M - 1) / 2) + 1;
  const piece = CROSSING_SIGN_LENGTH / stripes;
  [angle, -angle].forEach((a, board) => {
    for (let i = 0; i < stripes; i++) {
      const g = new BoxGeometry(piece, CROSSING_SIGN_WIDTH, 0.03);
      g.translate(-CROSSING_SIGN_LENGTH / 2 + piece * (i + 0.5), 0, 0);
      g.rotateZ(a);
      g.translate(0, CROSSING_SIGN_HEIGHT, CROSSING_POST_RADIUS + 0.03 + board * 0.035);
      parts.push(paint(g, stripe(i, true)));
    }
  });

  // The barrier's machine, behind the arm's pivot (towards the road, +x), with a black band.
  const mx = CROSSING_BARRIER_OFFSET_M;
  const mz = -(CROSSING_MACHINE_LATERAL - CROSSING_POST_LATERAL);
  const size = 2 * CROSSING_MACHINE_HALF_SIZE;
  const machine = new BoxGeometry(size, CROSSING_MACHINE_HEIGHT, size);
  machine.translate(mx, CROSSING_MACHINE_HEIGHT / 2, mz);
  parts.push(paint(machine, CROSSING.stripeYellow));
  const belt = new BoxGeometry(size + 0.02, 0.14, size + 0.02);
  belt.translate(mx, CROSSING_MACHINE_HEIGHT * 0.45, mz);
  parts.push(paint(belt, black));
  return merge(parts);
}

/** The barrier's arm in black and yellow stripes, along +x from its pivot (across the road), with the counterweight behind it. */
function armGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const stripes = 2 * Math.round((CROSSING_ARM_LENGTH / CROSSING_ARM_STRIPE_M - 1) / 2) + 1;
  const piece = CROSSING_ARM_LENGTH / stripes;
  for (let i = 0; i < stripes; i++) {
    const g = new CylinderGeometry(CROSSING_ARM_RADIUS, CROSSING_ARM_RADIUS, piece, 10, 1);
    g.rotateZ(Math.PI / 2);
    g.translate(piece * (i + 0.5), 0, 0);
    parts.push(paint(g, stripe(i, true)));
  }
  const weight = new BoxGeometry(CROSSING_COUNTERWEIGHT_M, 0.2, 0.16);
  weight.translate(-CROSSING_COUNTERWEIGHT_M / 2, 0, 0);
  parts.push(paint(weight, CROSSING.stripeBlack));
  const hub = new CylinderGeometry(0.1, 0.1, 0.2, 12, 1);
  hub.rotateX(Math.PI / 2);
  parts.push(paint(hub, CROSSING.stripeBlack));
  return merge(parts);
}

interface SignalKit {
  readonly signal: BufferGeometry;
  readonly arm: BufferGeometry;
  readonly lens: BufferGeometry;
  readonly material: ShaderMaterial;
  readonly outline: ShaderMaterial;
  readonly lampLit: Material;
  readonly lampUnlit: Material;
}

/**
 * One crossing's signal post and barrier in a slot: placed at the post; per frame each lamp
 * shows its lit or its unlit lens (two meshes, one visible, so no material ever changes) and
 * the arm turns to the barrier's angle.
 */
interface SignalAssembly {
  readonly group: Group;
  /** Per lamp (CROSSING_LAMP_OFFSETS): its lit and its unlit lens. */
  readonly lit: readonly [Mesh, Mesh];
  readonly unlit: readonly [Mesh, Mesh];
  readonly pivot: Group;
}

function signalAssembly(kit: SignalKit): SignalAssembly {
  const group = new Group();
  group.name = 'crossing-signal';
  const post = new Mesh(kit.signal, kit.material);
  post.name = 'crossing-post';
  const lens = (lamp: 0 | 1, lit: boolean): Mesh => {
    const m = new Mesh(kit.lens, lit ? kit.lampLit : kit.lampUnlit);
    m.name = lit ? 'crossing-lamp-lit' : 'crossing-lamp';
    m.position.set(CROSSING_LAMP_OFFSETS[lamp], CROSSING_LAMP_HEIGHT, 0);
    return m;
  };
  const lit: [Mesh, Mesh] = [lens(0, true), lens(1, true)];
  const unlit: [Mesh, Mesh] = [lens(0, false), lens(1, false)];
  const pivot = new Group();
  pivot.name = 'crossing-barrier';
  pivot.position.set(CROSSING_BARRIER_OFFSET_M, CROSSING_BARRIER_PIVOT_HEIGHT, -(CROSSING_BARRIER_LATERAL - CROSSING_POST_LATERAL));
  const arm = new Mesh(kit.arm, kit.material);
  arm.name = 'crossing-arm';
  pivot.add(arm, createOutline(arm, kit.outline));
  group.add(post, createOutline(post, kit.outline), lit[0], lit[1], unlit[0], unlit[1], pivot);
  group.visible = false;
  const assembly = { group, lit, unlit, pivot };
  show(assembly, -1, 0);
  return assembly;
}

/** Light lamp `lamp` (or none, −1) and set the barrier `down` (0 up … 1 down). Allocates nothing. */
function show({ lit, unlit, pivot }: SignalAssembly, lamp: number, down: number): void {
  lit[0].visible = lamp === 0;
  unlit[0].visible = lamp !== 0;
  lit[1].visible = lamp === 1;
  unlit[1].visible = lamp !== 1;
  // The arm runs along +x: a positive turn about z lifts its tip.
  pivot.rotation.z = (1 - down) * UP_RAD;
}

const state = createCrossingState();

/** The signal posts and barriers of a chunk's crossings (near band). */
class SignalLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  private readonly assemblies: SignalAssembly[] = [];
  /** World distance of each shown crossing's road centre (float64). */
  private readonly centres = new Float64Array(MAX_CROSSINGS);
  private count = 0;

  constructor(kit: SignalKit) {
    this.object.name = 'crossing-signals';
    for (let i = 0; i < MAX_CROSSINGS; i++) {
      const a = signalAssembly(kit);
      this.assemblies.push(a);
      this.object.add(a.group);
    }
  }

  build(chunk: ChunkDescription): void {
    let n = 0;
    for (const c of chunk.near.crossings) {
      const s = c.signal;
      const a = this.assemblies[n];
      if (!s || !a) continue;
      a.group.position.set(s.postX, 0, -s.postLateral);
      a.group.visible = true;
      this.centres[n] = chunk.start + s.centreX;
      n++;
    }
    // Unused assemblies hide, back in their rest pose, so a slot's meshes depend only on its chunk.
    for (let i = n; i < this.assemblies.length; i++) {
      const a = this.assemblies[i] as SignalAssembly;
      a.group.visible = false;
      a.group.position.set(0, 0, 0);
      show(a, -1, 0);
    }
    this.count = n;
  }

  update(frame: LayerFrame): void {
    for (let i = 0; i < this.count; i++) {
      const a = this.assemblies[i] as SignalAssembly;
      crossingState(this.centres[i] as number, frame.distance, frame.time, state);
      show(a, state.lamp, state.down);
    }
  }

  dispose(): void {
    // Every geometry and material is the kind's.
  }
}

/** Signal posts, lamps and barriers: register in NEAR_LAYERS. */
export const crossingSignals: LayerKind<ChunkDescription> = {
  name: 'crossing-signals',
  setup({ look }): LayerFactory<ChunkDescription> {
    const lens = new CylinderGeometry(CROSSING_LAMP_RADIUS, CROSSING_LAMP_RADIUS, 0.12, 24, 1);
    lens.rotateX(Math.PI / 2);
    const kit: SignalKit = {
      signal: signalGeometry(),
      arm: armGeometry(),
      lens,
      material: createSurfaceMaterial(look, 'vertexPaintedMetal', { vertexColors: true }),
      outline: createOutlineMaterial(look, CROSSING.stripeYellow),
      // A lit lamp shows its own red, whatever the sun: lit by a white light of its own from
      // straight ahead of its lens, so its face shades to its colour. No glow. (The same
      // shader as the unlit lamp, so lighting it compiles nothing new mid-ride.)
      lampLit: createSurfaceMaterial(look, 'litLens', {
        color: CROSSING.lampLit,
        light: new Vector3(0, 0, 1),
        lightColors: createLightColors(CROSSING.lampLight, CROSSING.lampLight, CROSSING.lampShade),
      }),
      lampUnlit: createSurfaceMaterial(look, 'signalLens', { color: CROSSING.lampUnlit }),
    };
    return {
      create: () => new SignalLayer(kit),
      dispose() {
        for (const value of Object.values(kit)) (value as { dispose(): void }).dispose();
      },
    };
  },
};

/**
 * A strip across the line following the road's profile (crossingRoadHeight) from `lateral0` to
 * `lateral1`, `lift` above it, one metre long from x = 0 (instances scale it to their width).
 */
function roadGeometry(lateral0: number, lateral1: number, lift: number): BufferGeometry {
  const crest = EMBANKMENT_CREST_HALF_WIDTH;
  const breaks = [lateral0, crest, crest + CROSSING_RAMP_RUN_M, lateral1].filter((l) => l >= lateral0 && l <= lateral1);
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  for (let i = 0; i + 1 < breaks.length; i++) {
    const l0 = breaks[i] as number;
    const l1 = breaks[i + 1] as number;
    if (l1 <= l0) continue;
    const h0 = crossingRoadHeight(l0) + lift;
    const h1 = crossingRoadHeight(l1) + lift;
    const len = Math.hypot(l1 - l0, h1 - h0);
    const ny = (l1 - l0) / len;
    const nz = (h1 - h0) / len;
    const v = position.length / 3;
    // Corners counter-clockwise seen from above: (0, l0), (1, l0), (1, l1), (0, l1).
    position.push(0, h0, -l0, 1, h0, -l0, 1, h1, -l1, 0, h1, -l1);
    for (let k = 0; k < 4; k++) normal.push(0, ny, nz);
    index.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
  g.setIndex(index);
  return g;
}

interface RoadKit {
  readonly road: BufferGeometry;
  readonly line: BufferGeometry;
  readonly asphalt: ShaderMaterial;
  readonly paint: ShaderMaterial;
}

const scratch = new Matrix4();

function refresh(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (count > 0) mesh.computeBoundingSphere();
}

/** The roads of a chunk's crossings (middle band). */
class RoadLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  private readonly roads: InstancedMesh;
  private readonly lines: InstancedMesh;

  constructor(kit: RoadKit) {
    this.object.name = 'crossing-roads';
    this.roads = new InstancedMesh(kit.road, kit.asphalt, MAX_CROSSINGS);
    this.roads.name = 'crossing-road';
    this.lines = new InstancedMesh(kit.line, kit.paint, 2 * MAX_CROSSINGS);
    this.lines.name = 'crossing-road-lines';
    this.object.add(this.roads, this.lines);
  }

  build(chunk: ChunkDescription): void {
    let roads = 0;
    let lines = 0;
    for (const c of chunk.near.crossings) {
      const x0 = Math.max(c.roadX0, 0);
      const x1 = Math.min(c.roadX1, chunk.length);
      if (x1 > x0 && roads < MAX_CROSSINGS) {
        scratch.makeScale(x1 - x0, 1, 1).setPosition(x0, 0, 0);
        this.roads.setMatrixAt(roads++, scratch);
      }
      // Each edge line belongs to the chunk that owns its start.
      for (const x of [c.roadX0 + CROSSING_EDGE_LINE_INSET_M, c.roadX1 - CROSSING_EDGE_LINE_INSET_M - CROSSING_EDGE_LINE_M]) {
        if (!ownsPoint(chunk, x) || lines >= 2 * MAX_CROSSINGS) continue;
        scratch.makeScale(CROSSING_EDGE_LINE_M, 1, 1).setPosition(x, 0, 0);
        this.lines.setMatrixAt(lines++, scratch);
      }
    }
    refresh(this.roads, roads);
    refresh(this.lines, lines);
  }

  dispose(): void {
    this.roads.dispose();
    this.lines.dispose();
  }
}

/** Crossing roads out across the fields: register in MIDDLE_LAYERS. */
export const crossingRoads: LayerKind<ChunkDescription> = {
  name: 'crossing-roads',
  setup({ look }): LayerFactory<ChunkDescription> {
    const asphalt = createSurfaceMaterial(look, 'asphalt', { color: CROSSING.asphalt });
    const paintMaterial = createSurfaceMaterial(look, 'roadPaint', { color: CROSSING.roadLine });
    const kit: RoadKit = {
      road: roadGeometry(CROSSING_ROAD_INNER, LANE_INNER, 0),
      line: roadGeometry(EMBANKMENT_CREST_HALF_WIDTH, CROSSING_EDGE_LINE_OUTER_M, 0.012),
      asphalt,
      paint: paintMaterial,
    };
    return {
      create: () => new RoadLayer(kit),
      dispose() {
        for (const value of Object.values(kit)) (value as { dispose(): void }).dispose();
      },
    };
  },
};
