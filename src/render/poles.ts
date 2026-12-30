import { type BufferGeometry, Group, InstancedMesh, Matrix4, RingGeometry, type ShaderMaterial } from 'three';
import {
  POLE_BOLT_FROM_M,
  POLE_BOLT_LENGTH_M,
  POLE_BOLT_STEP_M,
  POLE_CABLE_BOX_RADIUS,
  POLE_CABLE_BOX_REACH_M,
  POLE_CROSSARM_LENGTH,
  POLE_HEIGHT,
  POLE_INSULATOR_HEIGHT,
  POLE_RADIUS,
  POLE_TRANSFORMER_HEIGHTS,
  POLE_TRANSFORMER_OFFSET_M,
  POLE_TRANSFORMER_RADIUS,
  TRACK_RISE_MAX_M,
  WIRE_ATTACH_HEIGHTS,
  WIRE_OFFSETS,
} from '../config';
import { POLE_FITTINGS } from '../palette';
import type { ChunkDescription } from '../world/generate';
import { POLE_FITTING_KINDS, type PoleFittingKind } from '../world/poles';
import { clampPoleDensity, poleKept } from '../world/wires';
import { box, merge, paint, type ProfilePoint, turned } from './parts';
import { createOutline } from './surface';

/*
 * The utility poles' geometry: the concrete shaft with its two crossarms (drawn with an inverted
 * hull: ChunkBuilder's NearSlot), and what hangs on it (world/poles.ts), one vertex-coloured
 * geometry and one instanced mesh a kind. Of them only the transformers carry a hull: the rest
 * are a few pixels across at the poles' distance, where a line would swallow them. Nor do they cast shadows
 * (World.ts, SHADOW_NON_CASTERS), so they have no backs.
 *
 * Origin at the pole's foot, x along the line, z = −lateral (the train is on +z).
 */

const TOP_RADIUS = POLE_RADIUS * 0.72;
const CABLE = WIRE_ATTACH_HEIGHTS.length - 1;
/** The crossarms' tops, upper first, one per height the insulators stand at, and their thickness (m). */
const ARM_TOPS = [...new Set(WIRE_ATTACH_HEIGHTS.slice(0, CABLE))].map((h) => h - POLE_INSULATOR_HEIGHT);
const ARM_THICKNESS = 0.08;

/** The shaft's radius at a height. */
const shaftRadius = (height: number): number => POLE_RADIUS + ((TOP_RADIUS - POLE_RADIUS) * height) / POLE_HEIGHT;

/** A spun-concrete pole: a tapered shaft with a bevelled top, and its two steel crossarms. Its foot goes on down, for where it stands taller and is set higher (world/rise.ts). */
export function poleGeometry(): BufferGeometry {
  const parts = [turned([[POLE_RADIUS, -TRACK_RISE_MAX_M], [TOP_RADIUS, POLE_HEIGHT - 0.05], [TOP_RADIUS * 0.6, POLE_HEIGHT]], 8, true)];
  ARM_TOPS.forEach((top, arm) => {
    const across = WIRE_ATTACH_HEIGHTS.flatMap((h, w) => (h - POLE_INSULATOR_HEIGHT === top ? [Math.abs(WIRE_OFFSETS[w] ?? 0)] : []));
    const length = arm === 0 ? POLE_CROSSARM_LENGTH : 2 * Math.max(...across) + 0.2;
    // Bolted to the pole's side, as a real one, and not through it.
    parts.push(box([0.08, ARM_THICKNESS, length], [shaftRadius(top) * (arm === 0 ? 0.5 : -0.5), top - ARM_THICKNESS / 2, 0]));
  });
  return merge(parts);
}

/** How much of the turn a fitting's round parts are drawn for: what the train sees of them (parts.ts, `turned`). */
const SEEN_DEG = 230;
/** A round fitting, or a bar where `sides` is 2: only the side the train sees. */
const seen = (profile: readonly ProfilePoint[], sides: number): BufferGeometry => turned(profile, sides, false, SEEN_DEG);

/** The insulators under the wires, white against the sky, the braces under the upper crossarm, and the step bolts up either side. */
function hardwareGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  WIRE_ATTACH_HEIGHTS.slice(0, CABLE).forEach((height, w) => {
    const h = POLE_INSULATOR_HEIGHT;
    const g = seen([[0.055, 0], [0.078, h * 0.4], [0.034, h]], 5);
    g.translate(0, height - h, -(WIRE_OFFSETS[w] ?? 0));
    parts.push(paint(g, POLE_FITTINGS.porcelain));
  });
  const top = ARM_TOPS[0]! - ARM_THICKNESS;
  for (const side of [1, -1]) {
    const brace = turned([[0.018, 0], [0.018, 0.62]], 3);
    brace.rotateX(side * 0.95);
    brace.translate(shaftRadius(top), top - 0.36, side * TOP_RADIUS * 0.4);
    parts.push(paint(brace, POLE_FITTINGS.steel));
  }
  // The telephone cable's clamp, holding it off the shaft.
  const clamp = -(WIRE_OFFSETS[CABLE] ?? 0);
  parts.push(paint(box([0.09, 0.08, clamp], [0, WIRE_ATTACH_HEIGHTS[CABLE]!, clamp / 2], ['-z', '+y']), POLE_FITTINGS.steel));
  let i = 0;
  for (let h = POLE_BOLT_FROM_M; h < ARM_TOPS[1]! - 0.2; h += POLE_BOLT_STEP_M, i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const bolt = seen([[0.013, 0], [0.013, POLE_BOLT_LENGTH_M]], 2);
    bolt.rotateZ((-side * Math.PI) / 2);
    bolt.translate(side * shaftRadius(h), h, 0);
    parts.push(paint(bolt, POLE_FITTINGS.steel));
  }
  return merge(parts);
}

/** A pole-mounted transformer beside the shaft, on +x: its drum under a flanged lid, the bushings on it, its bracket, and its leads in to the crossarm. */
function transformerGeometry(): BufferGeometry {
  const [bottom, top] = POLE_TRANSFORMER_HEIGHTS;
  const r = POLE_TRANSFORMER_RADIUS;
  const x = POLE_TRANSFORMER_OFFSET_M;
  const parts: BufferGeometry[] = [];
  const drum = seen([[r * 0.8, bottom], [r * 0.94, bottom + 0.07], [r * 0.94, top - 0.12]], 8);
  const lid = seen([[r * 0.94, top - 0.12], [r, top - 0.11], [r, top - 0.06], [r * 0.5, top + 0.02]], 8);
  for (const [g, hex] of [[drum, POLE_FITTINGS.drum], [lid, POLE_FITTINGS.lid]] as const) {
    g.translate(x, 0, 0);
    parts.push(paint(g, hex));
  }
  // Its rating plate, and the bracket's two arms from the shaft.
  parts.push(paint(box([0.16, 0.11, 0.01], [x, bottom + 0.38, r * 0.95], ['+x', '-x', '+y', '-y', '-z']), POLE_FITTINGS.porcelain));
  for (const h of [bottom + 0.16, top - 0.2]) {
    parts.push(paint(box([x, 0.07, 0.1], [x / 2, h, 0], ['+x', '-x', '+y', '-z']), POLE_FITTINGS.steel));
  }
  for (const side of [1, -1]) {
    const z = side * r * 0.5;
    const bushing = seen([[0.05, top - 0.04], [0.03, top + 0.16]], 4);
    bushing.translate(x, 0, z);
    parts.push(paint(bushing, POLE_FITTINGS.porcelain));
    // A lead from the bushing in to the lower crossarm.
    const lead = seen([[0.013, 0], [0.013, Math.hypot(x, 0.2)]], 2);
    lead.rotateZ(Math.atan2(x, 0.2));
    lead.translate(x, top + 0.14, z);
    parts.push(paint(lead, POLE_FITTINGS.cable));
  }
  return merge(parts);
}

/** The telephone cable's joint box on +x, a coil of spare cable under it, the pipe down the shaft and the pole's plate. */
function cableBoxGeometry(): BufferGeometry {
  const height = WIRE_ATTACH_HEIGHTS[CABLE] ?? 0;
  const z = -(WIRE_OFFSETS[CABLE] ?? 0);
  const r = POLE_CABLE_BOX_RADIUS;
  const length = POLE_CABLE_BOX_REACH_M - 0.3;
  const parts: BufferGeometry[] = [];
  const joint = seen([[r * 0.35, 0], [r, 0.08], [r, length - 0.08], [r * 0.35, length]], 5);
  joint.rotateZ(-Math.PI / 2);
  joint.translate(POLE_CABLE_BOX_REACH_M - length, height, z);
  parts.push(paint(joint, POLE_FITTINGS.cable));
  const coil = new RingGeometry(0.16, 0.215, 12, 1);
  coil.translate(POLE_RADIUS + 0.2, height - 0.32, z);
  parts.push(paint(coil, POLE_FITTINGS.cable));
  const pipe = seen([[0.032, -TRACK_RISE_MAX_M], [0.032, height]], 2);
  // It is lit as the shaft it lies on: its own side towards that is always in the shaft's shade, and thinner than the shadow
  // map can tell, so a low sun drew a broken line of light down it.
  const facing = pipe.getAttribute('normal');
  for (let i = 0; i < facing.count; i++) facing.setXYZ(i, 0.5, 0, Math.sqrt(0.75));
  pipe.translate(POLE_RADIUS * 0.75, 0, POLE_RADIUS * 0.75);
  parts.push(paint(pipe, POLE_FITTINGS.steel));
  // The plate wrapped round the shaft: white, a coloured band across its foot.
  for (const [from, to, hex] of [[2.1, 2.35, POLE_FITTINGS.plateBand], [2.35, 3, POLE_FITTINGS.plate]] as const) {
    parts.push(paint(seen([[POLE_RADIUS + 0.01, from], [POLE_RADIUS + 0.01, to]], 6), hex));
  }
  return merge(parts);
}

export type PoleFittingGeometries = Readonly<Record<PoleFittingKind, BufferGeometry>>;

export function poleFittingGeometries(): PoleFittingGeometries {
  return { hardware: hardwareGeometry(), transformer: transformerGeometry(), 'cable-box': cableBoxGeometry() };
}

const scratch = new Matrix4();

/**
 * One near slot's pole fittings: an instanced mesh a kind, refilled for each chunk, and the
 * transformers' hull: their drum alone is big enough for a line, as the pole's.
 */
export class PoleFittings {
  readonly object = new Group();
  readonly meshes: Readonly<Record<PoleFittingKind, InstancedMesh>>;
  private readonly outline: InstancedMesh;

  constructor(geometries: PoleFittingGeometries, material: ShaderMaterial, outline: ShaderMaterial, capacity: number) {
    this.object.name = 'pole-fittings';
    const mesh = (kind: PoleFittingKind): InstancedMesh => {
      const m = new InstancedMesh(geometries[kind], material, capacity);
      m.name = `pole-${kind}`;
      this.object.add(m);
      return m;
    };
    this.meshes = { hardware: mesh('hardware'), transformer: mesh('transformer'), 'cable-box': mesh('cable-box') };
    this.outline = createOutline(this.meshes.transformer, outline) as InstancedMesh;
    this.object.add(this.outline);
  }

  /** The fittings of the poles that stand at a density (world/wires.ts, keptPoles). */
  build(chunk: ChunkDescription, poleDensity: number): void {
    const density = clampPoleDensity(poleDensity);
    for (const kind of POLE_FITTING_KINDS) {
      const mesh = this.meshes[kind];
      let n = 0;
      for (const f of chunk.near.poleFittings) {
        if (f.kind !== kind || !poleKept(f.pole, density) || n >= mesh.instanceMatrix.count) continue;
        mesh.setMatrixAt(n++, scratch.makeTranslation(f.x, f.up, -f.lateral));
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (n > 0) mesh.computeBoundingSphere();
      if (kind === 'transformer') {
        this.outline.count = n;
        this.outline.visible = n > 0;
        if (n > 0) this.outline.computeBoundingSphere();
      }
    }
  }

  dispose(): void {
    for (const kind of POLE_FITTING_KINDS) this.meshes[kind].dispose();
  }
}
