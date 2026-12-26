import { POLE_HEIGHT } from '../config';
import { hash01 } from '../sim/random';
import type { FootprintSource } from './gauge';
import type { ChunkDescription } from './generate';
import { FRONT_ROTATION, lotPoint, lotSize } from './hamlets';

/*
 * Street lamps (#139): on the line's own poles where houses stand near or a road crosses, and on
 * posts of their own along a hamlet's lanes, at the edge of some of its lots. Pure, no Three.js: a
 * lamp's place is its pole's or its lot's, so chunks agree.
 */

export type LampMount = 'pole' | 'post';

export interface StreetLamp {
  mount: LampMount;
  /** The foot of its post, or its pole's (chunk-local, m), and its turn (as House.rotation: its arm reaches out along its front). */
  x: number;
  lateral: number;
  rotation: number;
  /** How high it hangs (m): STREET_LAMP's height, and a pole's rise with the line. */
  height: number;
  /** When it comes on, as the dusk deepens (0–1). */
  moment: number;
}

/** How high the lamp hangs, and how far out from its post (m). */
export const STREET_LAMP = {
  pole: { height: 4.75, reach: 0.7 },
  post: { height: 4.1, reach: 0.7 },
} as const;
/** Share of the lots with a lamp at their road. */
const LOT_SHARE = 0.4;
/** A pole carries a lamp with a house, or a crossing, this near along the line (m). */
const HOUSE_NEAR_M = 24;
const HOUSE_LATERAL_M = 55;
const CROSSING_NEAR_M = 30;
const SALT_LOT = 0xd101;
const SALT_MOMENT = 0xd201;

/** The street lamps a chunk holds. */
export function streetLamps(chunk: ChunkDescription): StreetLamp[] {
  const out: StreetLamp[] = [];
  const { near, middle, seed } = chunk;
  // They come on together or nearly, as a light cell sees to it.
  const moment = (id: number): number => 0.08 + 0.22 * hash01(seed, id, SALT_MOMENT);
  for (const pole of near.poles) {
    const lit =
      middle.houses.some((h) => Math.abs(h.x - pole.x) < HOUSE_NEAR_M && h.lateral < HOUSE_LATERAL_M) ||
      near.crossings.some((c) => pole.x > c.roadX0 - CROSSING_NEAR_M && pole.x < c.roadX1 + CROSSING_NEAR_M);
    if (lit) out.push({ mount: 'pole', height: STREET_LAMP.pole.height + pole.height - POLE_HEIGHT, x: pole.x, lateral: pole.lateral, rotation: -Math.PI / 2, moment: moment(pole.index) });
  }
  for (const p of middle.parcels) {
    if (!p.lot?.built || hash01(seed, p.id, SALT_LOT) >= LOT_SHARE) continue;
    const { width } = lotSize(p, p.lot.front);
    const at = lotPoint(p, p.lot.front, hash01(seed, p.id, SALT_LOT + 1) < 0.5 ? 0.3 : width - 0.3, -0.2);
    if (at.x < 0 || at.x >= chunk.length) continue;
    out.push({ mount: 'post', height: STREET_LAMP.post.height, ...at, rotation: FRONT_ROTATION[p.lot.front], moment: moment(p.id) });
  }
  return out;
}

/** Half the lamp's shade across (m). */
const SHADE_M = 0.21;

/** A lamp's post, arm and shade: on a pole, from the lamp's own height up. */
export const streetLampFootprints: FootprintSource = (chunk, out) => {
  for (const l of streetLamps(chunk)) {
    const { height } = l;
    const { reach } = STREET_LAMP[l.mount];
    const x = l.x + Math.sin(l.rotation) * reach;
    const lateral = l.lateral - Math.cos(l.rotation) * reach;
    out.push({
      source: l.mount === 'pole' ? 'near.poles' : 'middle.parcels',
      kind: 'street-lamp',
      x0: Math.min(l.x, x) - SHADE_M,
      x1: Math.max(l.x, x) + SHADE_M,
      lateral0: Math.min(l.lateral, lateral) - SHADE_M,
      lateral1: Math.max(l.lateral, lateral) + SHADE_M,
      bottom: l.mount === 'pole' ? height - 0.1 : 0,
      top: height + 0.2,
    });
  }
};
