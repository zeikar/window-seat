import {
  POLE_BOLT_FROM_M,
  POLE_BOLT_LENGTH_M,
  POLE_CABLE_BOX_RADIUS,
  POLE_CABLE_BOX_REACH_M,
  POLE_CABLE_BOX_SHARE,
  POLE_CROSSARM_LENGTH,
  POLE_HEIGHT,
  POLE_RADIUS,
  POLE_TRANSFORMER_HEIGHTS,
  POLE_TRANSFORMER_OFFSET_M,
  POLE_TRANSFORMER_RADIUS,
  POLE_TRANSFORMER_SHARE,
  WIRE_ATTACH_HEIGHTS,
  WIRE_OFFSETS,
} from '../config';
import { hash01 } from '../sim/random';
import type { Footprint, FootprintSource } from './gauge';
import type { Pole } from './generate';

/*
 * What hangs on the utility poles (config.ts, POLE_*). Pure; no Three.js. Every pole carries its
 * hardware (the insulators on its crossarms and the step bolts up its shaft); some carry a
 * transformer, and some of the others a cable box on the telephone cable. Which, and on which
 * side along the line, comes from the seed and the pole's global index alone, in a random stream
 * of its own, so a pole's fittings stay with it wherever the ride joins the line and however the
 * poles are thinned.
 */

export const POLE_FITTING_KINDS = ['hardware', 'transformer', 'cable-box'] as const;
export type PoleFittingKind = (typeof POLE_FITTING_KINDS)[number];

/** One kind of fitting on one pole. */
export interface PoleFitting {
  kind: PoleFittingKind;
  /** The global index of the pole it hangs on (Pole.index). */
  pole: number;
  /** The pole's axis: chunk-local x and lateral (m). */
  x: number;
  lateral: number;
  /** Which way along the line it hangs from the pole: either for a transformer, +x for the rest (the cable box is on the train's side). */
  side: 1 | -1;
}

const SALT_FITTING = 0x1101;
const SALT_FITTING_SIDE = 0x1201;

/** What pole `k` carries besides its hardware, or null. */
export function poleCarries(seed: number, k: number): Exclude<PoleFittingKind, 'hardware'> | null {
  const r = hash01(seed, k, SALT_FITTING);
  if (r < POLE_TRANSFORMER_SHARE) return 'transformer';
  return r < POLE_TRANSFORMER_SHARE + (1 - POLE_TRANSFORMER_SHARE) * POLE_CABLE_BOX_SHARE ? 'cable-box' : null;
}

/** The fittings of a chunk's poles, pole by pole. */
export function generatePoleFittings(seed: number, poles: readonly Pole[]): PoleFitting[] {
  return poles.flatMap(({ index, x, lateral }) => {
    const carries = poleCarries(seed, index);
    const on = (kind: PoleFittingKind): PoleFitting => ({
      kind,
      pole: index,
      x,
      lateral,
      side: kind === 'transformer' && hash01(seed, index, SALT_FITTING_SIDE) < 0.5 ? -1 : 1,
    });
    return carries ? [on('hardware'), on(carries)] : [on('hardware')];
  });
}

/** A box round every pole fitting in a chunk. */
export const poleFittingFootprints: FootprintSource = (chunk, out) => {
  for (const f of chunk.near.poleFittings) {
    const box = (x0: number, x1: number, across: number, bottom: number, top: number): Footprint => ({
      source: 'near.poleFittings',
      kind: `pole-${f.kind}`,
      x0: f.x + (f.side > 0 ? x0 : -x1),
      x1: f.x + (f.side > 0 ? x1 : -x0),
      lateral0: f.lateral - across,
      lateral1: f.lateral + across,
      bottom,
      top,
    });
    if (f.kind === 'hardware') {
      const reach = POLE_RADIUS + POLE_BOLT_LENGTH_M;
      out.push(box(-reach, reach, POLE_CROSSARM_LENGTH / 2, POLE_BOLT_FROM_M, POLE_HEIGHT));
    } else if (f.kind === 'transformer') {
      // The drum, its bracket back to the pole, and the bushings on its lid.
      const [bottom, top] = POLE_TRANSFORMER_HEIGHTS;
      out.push(box(0, POLE_TRANSFORMER_OFFSET_M + POLE_TRANSFORMER_RADIUS, POLE_TRANSFORMER_RADIUS, bottom, top + 0.25));
    } else {
      // The box on the cable, on the train's side of the pole, and its pipe down the shaft.
      const cable = WIRE_ATTACH_HEIGHTS.length - 1;
      const across = Math.abs(WIRE_OFFSETS[cable] ?? 0) + POLE_CABLE_BOX_RADIUS;
      out.push(box(0, POLE_CABLE_BOX_REACH_M, across, 0, (WIRE_ATTACH_HEIGHTS[cable] ?? 0) + 0.1));
    }
  }
};
