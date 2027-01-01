import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Points,
  Sphere,
  Vector3,
  type Mesh,
  type Material,
  type ShaderMaterial,
} from 'three';
import {
  CHUNK_LENGTH,
  CROSSING_ARM_RADIUS,
  CROSSING_ARM_STRIPE_M,
  CROSSING_ARM_UP_DEG,
  CROSSING_BARRIER_LATERAL,
  CROSSING_BARRIER_OFFSET_M,
  CROSSING_BARRIER_PIVOT_HEIGHT,
  CROSSING_ARROWS_HEIGHT,
  CROSSING_BOARD_HEIGHT,
  CROSSING_CAR,
  CROSSING_EDGE_LINE_INSET_M,
  CROSSING_EDGE_LINE_M,
  CROSSING_EDGE_LINE_OUTER_M,
  CROSSING_HOOD_DEPTH_M,
  CROSSING_HORN_HEIGHT,
  CROSSING_HORN_LENGTH,
  CROSSING_HORN_RADIUS,
  CROSSING_LAMP_HALF_SPACING,
  CROSSING_LAMP_HEIGHT,
  CROSSING_LAMP_LIT_INTENSITY,
  CROSSING_LAMP_PLATE_RADIUS,
  CROSSING_LAMP_RADIUS,
  CROSSING_MACHINE_LATERAL,
  CROSSING_POST_BAND_M,
  CROSSING_POST_HEIGHT,
  CROSSING_POST_LATERAL,
  CROSSING_POST_OFFSET_M,
  CROSSING_POST_RADIUS,
  CROSSING_RAMP_RUN_M,
  CROSSING_ROAD_LIFT_M,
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
import { capGlow, createGlowSquare, createGlowMaterial, GLOW, HALO_BLENDING, writeGlow } from './lampGlow';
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
import { VEHICLE_LOOKS, vehicleSize, type VehicleLook } from '../world/vehicles';
import type { FeatureLayer, LayerFactory, LayerFrame, LayerKind } from './ChunkBuilder';
import { box, merge, paint, solid, turned } from './parts';
import { vehicleGeometry } from './vehicleMesh';
import { SNOW_MARK } from './snow';
import { createLightColors, createOutline, createOutlineMaterial, createSurfaceMaterial, surfaceEnvSpecular } from './surface';

/*
 * Level crossings (world/crossings.ts), as two feature layers:
 *
 * - `crossingSignals` (near band): each crossing's signal post, with its black-and-yellow
 *   bands, its horn, the striped crossing sign, the two lamps in their hooded black housings,
 *   the arrow box, the warning board and the control box, and its barrier, a machine with a
 *   striped arm. Posts, sign and arm are outlined. The car waiting behind the barrier, where there is
 *   one, is part of the post's mesh, which so has a geometry for each look a car has, and none of
 *   them costs a draw. Drawn by the chunk
 *   that owns the road centre. Every frame each lamp shows the lit or the unlit red and the arm
 *   turns to the barrier's angle, from crossingState: pure in the train's distance and the ride
 *   time, so `?freeze` holds them still. A lit lamp shows its full red whatever the sun, and
 *   from Medium up a glow (the bloom).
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

/** Alternating black and yellow, from the first stripe's colour. */
function stripe(i: number, firstYellow: boolean): number {
  return (i % 2 === 0) === firstYellow ? CROSSING.stripeYellow : CROSSING.stripeBlack;
}

/** A stroke of a painted character: its size, and its middle from the character's (m). */
type Stroke = readonly [width: number, height: number, dx: number, dy: number];

/**
 * The signal post: its black and yellow bands, the two horns on its top, the crossing sign,
 * the two lamps' round black housings with their hoods, the box with the arrows that say which way
 * a train comes, a warning board and a control box, and the barrier's machine beside it: one
 * vertex-coloured geometry, its origin at the post's foot, `z = −lateral` (the train's side is +z).
 */
function signalGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const black = CROSSING.stripeBlack;
  const r = CROSSING_POST_RADIUS;
  const bands = Math.round(CROSSING_POST_HEIGHT / CROSSING_POST_BAND_M);
  const band = CROSSING_POST_HEIGHT / bands;
  for (let i = 0; i < bands; i++) {
    parts.push(paint(turned([[r, band * i], [r, band * (i + 1)]], 10), stripe(i, false)));
  }
  parts.push(paint(turned([[r * 1.25, CROSSING_POST_HEIGHT - 0.02], [r * 1.25, CROSSING_POST_HEIGHT + 0.04]], 10, true), black));

  // The horns: a trumpet each way along the line on a stub over the cap, dark inside.
  const [mouth, throat, horn] = [CROSSING_HORN_RADIUS, 0.04, CROSSING_HORN_LENGTH];
  parts.push(paint(turned([[0.03, CROSSING_POST_HEIGHT], [0.03, CROSSING_HORN_HEIGHT]], 6), CROSSING.fitting));
  for (const side of [1, -1]) {
    const bell = turned([[throat, 0], [throat * 1.4, horn * 0.5], [mouth, horn]], 10);
    const inside = turned([[mouth, horn], [0, horn * 0.4]], 10);
    for (const [g, hex] of [[bell, CROSSING.fitting], [inside, black]] as const) {
      g.rotateZ(-side * (Math.PI / 2 + 0.15));
      g.translate(0, CROSSING_HORN_HEIGHT, 0);
      parts.push(paint(g, hex));
    }
  }

  // The lamps' bracket across the post, ending under the housings, short of the lenses, so its
  // outline stays behind them.
  const reach = 2 * (CROSSING_LAMP_HALF_SPACING - CROSSING_LAMP_PLATE_RADIUS + 0.06);
  parts.push(paint(box([reach, 0.07, 0.05], [0, CROSSING_LAMP_HEIGHT, 0], ['+x', '-x']), black));
  for (const dx of CROSSING_LAMP_OFFSETS) {
    // A housing: a thick round backplate, bevelled to its rim (each lens shows through both
    // faces), and a deep hood over each lens.
    const R = CROSSING_LAMP_PLATE_RADIUS;
    const plate = turned([[R * 0.86, -0.06], [R, -0.03], [R, 0.03], [R * 0.86, 0.06]], 18, true);
    const back = turned([[0, -0.06], [R * 0.86, -0.06]], 18);
    for (const g of [plate, back]) {
      g.rotateX(Math.PI / 2);
      g.translate(dx, CROSSING_LAMP_HEIGHT, 0);
      parts.push(paint(g, black));
    }
    for (const side of [1, -1] as const) {
      const hood = hoodGeometry(side);
      hood.translate(dx, CROSSING_LAMP_HEIGHT, 0);
      parts.push(paint(hood, black));
    }
  }

  // The crossing sign: an X of two boards in black and yellow stripes, on the train's side of the post.
  const angle = (CROSSING_SIGN_ANGLE_DEG * Math.PI) / 180;
  const stripes = 2 * Math.round((CROSSING_SIGN_LENGTH / CROSSING_STRIPE_M - 1) / 2) + 1;
  const piece = CROSSING_SIGN_LENGTH / stripes;
  [angle, -angle].forEach((a, board) => {
    for (let i = 0; i < stripes; i++) {
      const g = box([piece, CROSSING_SIGN_WIDTH, 0.03], [-CROSSING_SIGN_LENGTH / 2 + piece * (i + 0.5), 0, 0], [
        ...(i > 0 ? (['-x'] as const) : []),
        ...(i < stripes - 1 ? (['+x'] as const) : []),
      ]);
      g.rotateZ(a);
      g.translate(0, CROSSING_SIGN_HEIGHT, r + 0.03 + board * 0.035);
      parts.push(paint(g, stripe(i, true)));
    }
  });

  // Down the post, towards the train: the arrow box, a yellow warning board edged and lettered in
  // black, and the control box on the side away from the road.
  const front = r + 0.05;
  const board = (width: number, height: number, y: number, z: number, hex: number, x = 0, depth = 0.04): void => {
    parts.push(paint(box([width, height, depth], [x, y, z]), hex));
  };
  /** A flat mark on a board's face. */
  const mark = (width: number, height: number, x: number, y: number, z: number, hex: number): void => {
    parts.push(paint(box([width, height, 0.01], [x, y, z], ['+x', '-x', '+y', '-y', '-z']), hex));
  };
  board(0.66, 0.24, CROSSING_ARROWS_HEIGHT, front, black, 0, 0.1);
  for (const side of [1, -1] as const) {
    const [x, y, z] = [side * 0.17, CROSSING_ARROWS_HEIGHT, front + 0.055];
    mark(0.13, 0.05, x - side * 0.03, y, z, CROSSING.arrow);
    parts.push(paint(arrowHead(x + side * 0.03, y, z, side * 0.09, 0.075), CROSSING.arrow));
  }
  board(0.5, 0.36, CROSSING_BOARD_HEIGHT, front, black);
  mark(0.45, 0.31, 0, CROSSING_BOARD_HEIGHT, front + 0.022, CROSSING.stripeYellow);
  // Its four characters, two by two, as strokes: too small to read from the train, but writing.
  const bar = (dy: number, width = 0.12): Stroke => [width, 0.022, 0, dy];
  const upright = (dx: number): Stroke => [0.024, 0.11, dx, 0];
  const characters: readonly (readonly [number, number, readonly Stroke[]])[] = [
    [-0.1, 0.075, [bar(0.045), bar(0), bar(-0.045, 0.14), upright(-0.02)]],
    [0.1, 0.075, [bar(0.045), bar(-0.045), upright(-0.05), upright(0.05)]],
    [-0.1, -0.075, [bar(0.03, 0.14), bar(-0.02, 0.1), upright(0)]],
    [0.1, -0.075, [bar(0.045, 0.1), bar(0.005), bar(-0.045), upright(0.045)]],
  ];
  for (const [x, y, strokes] of characters) {
    for (const [w, h, dx, dy] of strokes) mark(w, h, x + dx, CROSSING_BOARD_HEIGHT + y + dy, front + 0.026, black);
  }
  board(0.26, 0.42, CROSSING_BOARD_HEIGHT - 0.02, 0, CROSSING.fitting, -0.4, 0.2);
  parts.push(paint(box([0.2, 0.06, 0.05], [-0.2, CROSSING_BOARD_HEIGHT, 0], ['+x', '-x']), CROSSING.fitting));

  // The barrier's machine, behind the arm's pivot (towards the road, +x), with a black band and a
  // lid standing over its sides.
  const mx = CROSSING_BARRIER_OFFSET_M;
  const mz = -(CROSSING_MACHINE_LATERAL - CROSSING_POST_LATERAL);
  const size = 2 * CROSSING_MACHINE_HALF_SIZE;
  const machine = (width: number, from: number, to: number, hex: number): void => {
    parts.push(paint(box([width, to - from, width], [mx, (from + to) / 2, mz], ['-y']), hex));
  };
  machine(size - 0.03, 0, CROSSING_MACHINE_HEIGHT - 0.1, CROSSING.stripeYellow);
  machine(size, CROSSING_MACHINE_HEIGHT * 0.62, CROSSING_MACHINE_HEIGHT * 0.75, black);
  machine(size, CROSSING_MACHINE_HEIGHT - 0.1, CROSSING_MACHINE_HEIGHT, CROSSING.fitting);
  return merge(parts);
}

/** A flat triangle in the plane `z` with its point `length` along x from (x, y), towards the train. */
function arrowHead(x: number, y: number, z: number, length: number, half: number): BufferGeometry {
  const flip = length > 0 ? 1 : -1;
  return solid([x, y - half * flip, z, x + length, y, z, x, y + half * flip, z], [0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 0, 1], [0, 1, 2]);
}

/**
 * A lamp's hood on one face of its housing: the upper part of a tube round the lens, long at the
 * top and short at its sides (so the lens shows from up and down the line too), seen from without and within, its lip closed.
 */
function hoodGeometry(side: 1 | -1): BufferGeometry {
  const [outer, inner] = [CROSSING_LAMP_RADIUS + 0.035, CROSSING_LAMP_RADIUS + 0.015];
  const steps = 8;
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const half = (100 * Math.PI) / 180;
  for (let s = 0; s <= steps; s++) {
    const a = (s / steps) * 2 * half - half;
    const [sin, cos] = [Math.sin(a), Math.cos(a)];
    const front = side * (0.06 + CROSSING_HOOD_DEPTH_M * (0.2 + 0.8 * Math.max(cos, 0) ** 2));
    // Outside, from the housing to the lip; the lip; inside, back to the housing.
    const ring: readonly [number, number, number, number][] = [
      [outer, side * 0.05, 1, 0], [outer, front, 1, 0],
      [outer, front, 0, side], [inner, front, 0, side],
      [inner, front, -1, 0], [inner, side * 0.05, -1, 0],
    ];
    for (const [r, z, out, along] of ring) {
      position.push(r * sin, r * cos, z);
      normal.push(sin * out, cos * out, along);
      uv.push(0, 0);
    }
    if (s === steps) continue;
    for (const k of [0, 2, 4]) {
      const [a0, a1, b0, b1] = [s * 6 + k, s * 6 + k + 1, s * 6 + k + 6, s * 6 + k + 7];
      if (side > 0) index.push(a0, a1, b1, a0, b1, b0);
      else index.push(a0, b1, a1, a0, b0, b1);
    }
  }
  return solid(position, normal, uv, index);
}

/** A lamp's lens: a shallow glass dome on each face of its housing, about the origin. */
function lensGeometry(): BufferGeometry {
  const r = CROSSING_LAMP_RADIUS;
  return merge(
    [1, -1].map((side) => {
      const dome = turned([[r, 0.055], [r * 0.7, 0.08], [r * 0.3, 0.092]], 14, true);
      dome.rotateX((side * Math.PI) / 2);
      return dome;
    }),
  );
}

/** The barrier's arm in black and yellow stripes, along +x from its pivot (across the road), with the counterweight behind it. */
function armGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const stripes = 2 * Math.round((CROSSING_ARM_LENGTH / CROSSING_ARM_STRIPE_M - 1) / 2) + 1;
  const piece = CROSSING_ARM_LENGTH / stripes;
  for (let i = 0; i < stripes; i++) {
    const g = turned([[CROSSING_ARM_RADIUS, piece * i], [CROSSING_ARM_RADIUS, piece * (i + 1)]], 10, i === stripes - 1);
    g.rotateZ(-Math.PI / 2);
    parts.push(paint(g, stripe(i, true)));
  }
  parts.push(paint(box([CROSSING_COUNTERWEIGHT_M, 0.2, 0.16], [-CROSSING_COUNTERWEIGHT_M / 2, 0, 0]), CROSSING.stripeBlack));
  for (const side of [1, -1]) {
    const hub = turned([[0.1, 0], [0.1, 0.1]], 10, true);
    hub.rotateX((side * Math.PI) / 2);
    parts.push(paint(hub, CROSSING.stripeBlack));
  }
  return merge(parts);
}

/** The signal with a car of a look waiting on the road beside it, its front to the track. */
function signalWithCar(signal: BufferGeometry, look: VehicleLook): BufferGeometry {
  const car = vehicleGeometry(look);
  car.rotateY(-Math.PI / 2);
  // From the post's foot: across the road's edge, and out behind the barrier.
  car.translate(CROSSING_POST_OFFSET_M + CROSSING_CAR.acrossM, CROSSING_ROAD_LIFT_M, CROSSING_POST_LATERAL - CROSSING_CAR.frontM - vehicleSize(look).length / 2);
  // `merge` disposes what it joins, and the signal goes into every one of them.
  return merge([signal.clone(), car]);
}

interface SignalKit {
  /** The signal alone, then with each of the cars (VEHICLE_LOOKS) waiting beside it. */
  readonly signals: readonly BufferGeometry[];
  readonly arm: BufferGeometry;
  readonly lens: BufferGeometry;
  readonly material: ShaderMaterial;
  readonly armMaterial: ShaderMaterial;
  readonly outline: ShaderMaterial;
  readonly lampLit: Material;
  readonly lampUnlit: Material;
  /** A lit lamp's glow by night (render/lampGlow.ts). */
  readonly square: BufferGeometry;
  readonly halo: ShaderMaterial;
}

/**
 * One crossing's signal post and barrier in a slot: placed at the post; per frame each lamp
 * shows its lit or its unlit lens (two meshes, one visible, so no material ever changes) and
 * the arm turns to the barrier's angle.
 */
interface SignalAssembly {
  readonly group: Group;
  /** The post and its outline, over the geometry of whichever car waits beside it. */
  readonly post: readonly [InstancedMesh, Mesh];
  /** Per lamp (CROSSING_LAMP_OFFSETS): its lit and its unlit lens. */
  readonly lit: readonly [InstancedMesh, InstancedMesh];
  readonly unlit: readonly [InstancedMesh, InstancedMesh];
  readonly pivot: Group;
}

/** A mesh of one instance where the mesh stands, so it draws with the instanced furniture's programs and needs none of its own. */
const single = (geometry: BufferGeometry, material: Material): InstancedMesh => new InstancedMesh(geometry, material, 1);

function signalAssembly(kit: SignalKit): SignalAssembly {
  const group = new Group();
  group.name = 'crossing-signal';
  const post = single(kit.signals[0]!, kit.material);
  post.name = 'crossing-post';
  const lens = (lamp: 0 | 1, lit: boolean): InstancedMesh => {
    const m = single(kit.lens, lit ? kit.lampLit : kit.lampUnlit);
    m.name = lit ? 'crossing-lamp-lit' : 'crossing-lamp';
    m.position.set(CROSSING_LAMP_OFFSETS[lamp], CROSSING_LAMP_HEIGHT, 0);
    if (lit) {
      const halo = new InstancedMesh(kit.square, kit.halo, 1);
      halo.name = 'crossing-lamp-halo';
      writeGlow(halo.instanceMatrix.array as Float32Array, 0, { shape: GLOW.halo, light: 'signal', moment: 0.02, x: 0, y: 0, z: 0.22, w: 1.7, h: 1.7, strength: 0.9, clip: null });
      halo.boundingSphere = new Sphere(new Vector3(), 1.5);
      halo.renderOrder = -0.5;
      m.add(halo);
    }
    return m;
  };
  const lit: [InstancedMesh, InstancedMesh] = [lens(0, true), lens(1, true)];
  const unlit: [InstancedMesh, InstancedMesh] = [lens(0, false), lens(1, false)];
  const pivot = new Group();
  pivot.name = 'crossing-barrier';
  pivot.position.set(CROSSING_BARRIER_OFFSET_M, CROSSING_BARRIER_PIVOT_HEIGHT, -(CROSSING_BARRIER_LATERAL - CROSSING_POST_LATERAL));
  const arm = single(kit.arm, kit.armMaterial);
  arm.name = 'crossing-arm';
  pivot.add(arm, createOutline(arm, kit.outline));
  const outline = createOutline(post, kit.outline);
  outline.name = 'outline-crossing-post';
  group.add(post, outline, lit[0], lit[1], unlit[0], unlit[1], pivot);
  group.visible = false;
  const assembly: SignalAssembly = { group, post: [post, outline], lit, unlit, pivot };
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

  constructor(private readonly kit: SignalKit) {
    this.object.name = 'crossing-signals';
    for (let i = 0; i < MAX_CROSSINGS; i++) {
      const a = signalAssembly(kit);
      this.assemblies.push(a);
      this.object.add(a.group);
    }
    // Never drawn, but in every frame's scene, so the renderer has every car's buffers from the first frame on.
    for (const geometry of kit.signals) {
      const keeper = new Points(geometry, []);
      keeper.frustumCulled = false;
      this.object.add(keeper);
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
      this.park(a, c.car ? 1 + VEHICLE_LOOKS.indexOf(c.car.look) : 0);
      this.centres[n] = chunk.start + s.centreX;
      n++;
    }
    // Unused assemblies hide, back in their rest pose, so a slot's meshes depend only on its chunk.
    for (let i = n; i < this.assemblies.length; i++) {
      const a = this.assemblies[i] as SignalAssembly;
      a.group.visible = false;
      a.group.position.set(0, 0, 0);
      this.park(a, 0);
      show(a, -1, 0);
    }
    this.count = n;
  }

  /** Show a crossing's signal with car `i − 1` of VEHICLE_LOOKS waiting beside it, or with none (0). */
  private park(a: SignalAssembly, i: number): void {
    for (const mesh of a.post) {
      mesh.geometry = this.kit.signals[i]!;
      if (mesh instanceof InstancedMesh) mesh.computeBoundingSphere();
    }
  }

  update(frame: LayerFrame): void {
    for (let i = 0; i < this.count; i++) {
      const a = this.assemblies[i] as SignalAssembly;
      crossingState(this.centres[i] as number, frame.distance, frame.time, state);
      show(a, state.lamp, state.down);
    }
  }

  dispose(): void {
    // Every geometry and material is the kind's; the instances are the slot's own.
    for (const { group } of this.assemblies) {
      group.traverse((o) => {
        if (o instanceof InstancedMesh) o.dispose();
      });
    }
  }
}

/** Signal posts, lamps and barriers: register in NEAR_LAYERS. */
export const crossingSignals: LayerKind<ChunkDescription> = {
  name: 'crossing-signals',
  setup({ look }): LayerFactory<ChunkDescription> {
    const lampLight = createLightColors(CROSSING.lampLight, CROSSING.lampLight, CROSSING.lampShade);
    const signal = signalGeometry();
    const kit: SignalKit = {
      signals: [signal, ...VEHICLE_LOOKS.map((car) => signalWithCar(signal, car))],
      arm: armGeometry(),
      lens: lensGeometry(),
      material: createSurfaceMaterial(look, 'vertexPaintedMetal', { vertexColors: true }),
      armMaterial: createSurfaceMaterial(look, 'barrierPaint', { vertexColors: true }),
      outline: createOutlineMaterial(look, CROSSING.ink),
      // A lit lamp shows its own red, whatever the sun: lit by a white light of its own from
      // straight ahead of its lens, so its face shades to its colour. (The same shader as the
      // unlit lamp, so lighting it compiles nothing new mid-ride.)
      lampLit: createSurfaceMaterial(look, 'litLens', {
        color: CROSSING.lampLit,
        light: new Vector3(0, 0, 1),
        lightColors: lampLight,
      }),
      lampUnlit: createSurfaceMaterial(look, 'signalLens', { color: CROSSING.lampUnlit }),
      square: createGlowSquare(),
      halo: createGlowMaterial(look, 0, HALO_BLENDING),
    };
    const plain = lampLight.uSunColor.value.clone();
    return {
      create: () => new SignalLayer(kit),
      // Where the frame is HDR (Medium and up) a lit lamp is brighter than the screen can show, so
      // the bloom puts a glow round it. Its red alone, or the lens would clip to a pale pink.
      update() {
        lampLight.uSunColor.value.copy(plain).r *= surfaceEnvSpecular(look) ? CROSSING_LAMP_LIT_INTENSITY : 1;
        kit.halo.visible = look.uniforms.uLampsOn.value > 0;
        capGlow(look, kit.halo);
      },
      dispose() {
        const { signals, ...rest } = kit;
        for (const value of [...signals, ...Object.values(rest)]) value.dispose();
      },
    };
  },
};

/**
 * A strip across the line following the road's profile (crossingRoadHeight) from `lateral0` to
 * `lateral1`, `lift` above it, one metre long from x = 0 (instances scale it to their width). `sides`: what
 * the lengths of its normals say at either side, for the wheel tracks in the snow (snow.ts).
 */
function roadGeometry(lateral0: number, lateral1: number, lift: number, sides: readonly [number, number] = [1, 1]): BufferGeometry {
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
    for (const mark of [sides[0], sides[1], sides[1], sides[0]]) normal.push(0, ny * mark, nz * mark);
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
      road: roadGeometry(CROSSING_ROAD_INNER, LANE_INNER, 0, [SNOW_MARK.roadFrom, SNOW_MARK.roadTo]),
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
