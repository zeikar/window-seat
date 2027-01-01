import type { BufferGeometry } from 'three';
import { FARM_SHED, MARKER_STONE } from '../config';
import type { PropKind } from '../world/props';
import { BLOCK_COPING_U, kawaraBandV } from './bake';
import { SNOW_MARK } from './snow';
import { ShapeBuilder, type V3 } from './villages';

/*
 * The shapes of the props placed by rule (world/props.ts): a farm shed and a marker stone, this
 * project's own, plain and with no writing. Each is mapped onto the kawara atlas
 * (render/bake.ts) and made once per world; the hamlet's boundaries' mesh copies them in where
 * they stand (render/hamletEdges.ts), so they add no draw to a slot that has one and no material.
 */

/** The wall length the bark band's width spans as weathered boards (m): its streaks, upright, a hand wide. */
const BOARDS_REPEAT_M = 3;

/** A face of plain pale concrete, stone or sheet: one texel in the middle of a block. */
const quad = (b: ShapeBuilder, points: readonly V3[], facing: V3): void => {
  const [v0, v1] = kawaraBandV('blocks');
  b.face(points, points.map(() => [BLOCK_COPING_U, (v0 + v1) / 2] as const), facing);
};

/** The four sides of a box round the origin, its half sizes `hx` × `hz` at `y0` and at `y1` narrowed by `batter`. */
function sides(hx: number, hz: number, y0: number, y1: number, batter: number, face: (points: readonly V3[], facing: V3) => void): void {
  for (const [nx, nz] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as const) {
    // Along the face, and out to it.
    const at = (t: number, y: number, k: number): V3 => [(nx * hx + nz * t * hx) * k, y, (nz * hz - nx * t * hz) * k];
    face([at(-1, y0, 1), at(1, y0, 1), at(1, y1, batter), at(-1, y1, batter)], [nx, 0, nz]);
  }
}

/**
 * A small shed: weathered boards on a low concrete footing, a pale sheet door in its front, and
 * a shallow gable of sheet iron, its ridge along the front.
 */
function shedGeometry(): BufferGeometry {
  const { width, depth, height, overhang } = FARM_SHED;
  const b = new ShapeBuilder();
  const hx = width / 2;
  const hz = depth / 2;
  const thick = 0.07;
  const foot = 0.22;
  const eave = height - 0.62;
  const ridge = height - thick;
  const low = eave - (overhang * (ridge - eave)) / hz;
  const [v0, v1] = kawaraBandV('bark');
  /** A wall of upright boards: `u` along it, `v` up it. */
  const boards = (points: readonly V3[], facing: V3): void =>
    b.face(points, points.map(([x, y, z]) => [(facing[0] !== 0 ? z : x) / BOARDS_REPEAT_M + 0.5, v0 + ((v1 - v0) * (y - foot)) / (height - foot)] as const), facing);
  sides(hx + 0.05, hz + 0.05, 0, foot, 1, (points, facing) => quad(b, points, facing));
  sides(hx, hz, foot, eave, 1, boards);
  for (const s of [1, -1]) boards([[hx * s, eave, hz], [hx * s, eave, -hz], [hx * s, ridge, 0]], [s, 0, 0]);
  // The door, a pale sheet a little off the middle.
  quad(b, [[-0.15, foot, hz + 0.02], [1.15, foot, hz + 0.02], [1.15, 1.9, hz + 0.02], [-0.15, 1.9, hz + 0.02]], [0, 0, 1]);
  // The roof: two sheets, their edges seen from every side.
  const ex = hx + overhang;
  const ez = hz + overhang;
  for (const s of [1, -1]) {
    const top: V3[] = [[-ex, low + thick, ez * s], [ex, low + thick, ez * s], [ex, ridge + thick, 0], [-ex, ridge + thick, 0]];
    b.swatch(top, 'footing', [0, 1, 0]);
    b.swatch(top.map(([x, y, z]) => [x, y - thick, z] as const), 'soffit', [0, -1, 0]);
    b.swatch([[-ex, low, ez * s], [ex, low, ez * s], [ex, low + thick, ez * s], [-ex, low + thick, ez * s]], 'ridge', [0, 0, s], SNOW_MARK.edge);
    for (const e of [1, -1]) b.swatch([[ex * e, low, ez * s], [ex * e, low + thick, ez * s], [ex * e, ridge + thick, 0], [ex * e, ridge, 0]], 'ridge', [e, 0, 0], SNOW_MARK.edge);
  }
  return b.geometry();
}

/** A marker stone: a squat, slightly tapered shaft of grey stone on a wider step, under a low pyramid. */
function markerGeometry(): BufferGeometry {
  const { width, depth, height } = MARKER_STONE;
  const b = new ShapeBuilder();
  const stone = (points: readonly V3[], facing: V3): void => quad(b, points, facing);
  const step = 0.2;
  const neck = height - 0.13;
  const half = 0.17;
  const taper = 0.86;
  sides(width / 2, depth / 2, 0, step, 1, stone);
  stone([[-width / 2, step, depth / 2], [width / 2, step, depth / 2], [width / 2, step, -depth / 2], [-width / 2, step, -depth / 2]], [0, 1, 0]);
  sides(half, half, step, neck, taper, stone);
  sides(half * taper, half * taper, neck, height, 0, (points, facing) => stone(points.slice(0, 3), [facing[0], 0.5, facing[2]]));
  return b.geometry();
}

/** A prop's shape: its base's middle at the origin, its front along +z. */
export function propGeometry(kind: PropKind): BufferGeometry {
  return kind === 'shed' ? shedGeometry() : markerGeometry();
}
