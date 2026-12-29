import { flatCell, frontPart, type AtlasCell } from '../stationAtlas';
import type { FrontName } from './layout';
import { MACHINES, MACHINE_HEIGHT, MACHINE_WIDTH, type MachineMake } from './machines';

/*
 * A vending machine's front as a mesh, on a platform (stationMesh.ts) and in a village (villages.ts): its drawing on a flat
 * front, but for the window, which on a platform stands back in it behind its four reveals.
 */

type V3 = readonly [number, number, number];
type Uv = readonly [number, number];

export interface FrontQuad {
  readonly corners: readonly [V3, V3, V3, V3];
  readonly uvs: readonly [Uv, Uv, Uv, Uv];
  readonly facing: V3;
}

/** Where each make's front is drawn (layout.ts). */
export const MACHINE_CELLS: Readonly<Record<MachineMake, FrontName>> = { blue: 'machineBlue', red: 'machineRed', green: 'machineGreen' };

/** The body's own colour, for the machine's sides and top: a plain spot of its front. */
export const machineBody = (make: MachineMake): AtlasCell => flatCell(frontPart(MACHINE_CELLS[make], [26, 1472, 8, 8]));

/**
 * The front's quads for a machine `width` by `height`, its foot's middle at the origin and its front at z = 0,
 * `recess` deep at the window (m), or all flat in one quad, for one seen from farther off. It reads left to right on screen, where the world is a mirror image: its left is at +x.
 */
export function machineFront(make: MachineMake, width: number, height: number, recess = 0): FrontQuad[] {
  const [wx, wy, ww, wh] = MACHINES[make].window;
  const x = (at: number): number => (0.5 - at / MACHINE_WIDTH) * width;
  const y = (at: number): number => (1 - at / MACHINE_HEIGHT) * height;
  const quads: FrontQuad[] = [];
  const flat = (x0: number, y0: number, w: number, h: number, z: number): void => {
    const { u0, u1, v0, v1 } = frontPart(MACHINE_CELLS[make], [x0, y0, w, h]);
    quads.push({
      corners: [[x(x0 + w), y(y0 + h), z], [x(x0), y(y0 + h), z], [x(x0), y(y0), z], [x(x0 + w), y(y0), z]],
      uvs: [[u1, v0], [u0, v0], [u0, v1], [u1, v1]],
      facing: [0, 0, 1],
    });
  };
  if (recess === 0) {
    flat(0, 0, MACHINE_WIDTH, MACHINE_HEIGHT, 0);
    return quads;
  }
  flat(0, 0, MACHINE_WIDTH, wy, 0);
  flat(0, wy, wx, wh, 0);
  flat(wx + ww, wy, MACHINE_WIDTH - wx - ww, wh, 0);
  flat(0, wy + wh, MACHINE_WIDTH, MACHINE_HEIGHT - wy - wh, 0);
  flat(wx, wy, ww, wh, -recess);
  // The reveals, in the colours along the window's edge, whose light lies on them.
  const reveal = (a: readonly [number, number], b: readonly [number, number], at: readonly [number, number, number, number], facing: V3): void => {
    const { u0, u1, v0, v1 } = frontPart(MACHINE_CELLS[make], at);
    const across = at[2] > at[3];
    const [p, q]: [Uv, Uv] = across ? [[u0, (v0 + v1) / 2], [u1, (v0 + v1) / 2]] : [[(u0 + u1) / 2, v1], [(u0 + u1) / 2, v0]];
    quads.push({ corners: [[x(a[0]), y(a[1]), 0], [x(b[0]), y(b[1]), 0], [x(b[0]), y(b[1]), -recess], [x(a[0]), y(a[1]), -recess]], uvs: [p, q, q, p], facing });
  };
  const [r, b] = [wx + ww, wy + wh];
  reveal([wx, wy], [r, wy], [wx, wy + 8, ww, 6], [0, -1, 0]);
  reveal([wx, b], [r, b], [wx, b - 14, ww, 6], [0, 1, 0]);
  reveal([wx, wy], [wx, b], [wx + 6, wy, 6, wh], [-1, 0, 0]);
  reveal([r, wy], [r, b], [r - 12, wy, 6, wh], [1, 0, 0]);
  return quads;
}
