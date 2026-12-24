import type { BufferGeometry } from 'three';
import { RIVER_LOOK } from '../config';
import { hash01 } from '../sim/random';
import { RIVER_PART_SIZE, type RiverPartKind } from '../world/riverside';
import { box, face } from './coastShapes';
import { ShapeBuilder, type V3 } from './villages';

/*
 * The shapes along a river (world/riverside.ts, #197): boulders, the two ends of a weir, and a road's
 * bridge by the span and the pier. As the coasts' (render/coastShapes.ts): flat colours of the
 * village atlas, copied into the hamlet boundaries' mesh, so a river's cost one draw a chunk and no material.
 */

/** A river's boulder: worn round, its top pale and dry, dark to where the water comes up it. It turns the light as one round thing, with no edge from face to face. */
function boulder(kind: 'boulder-a' | 'boulder-b'): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz, height] = RIVER_PART_SIZE[kind];
  const key = kind === 'boulder-a' ? 61 : 67;
  const sides = 9;
  const rings = [[0.86, -0.3], [0.97, 0.24], [0.88, 0.6], [0.55, 0.9]] as const;
  const r = (i: number, k: number): number => hash01(key, (i % sides) + k * 64, 0x19841);
  const point = (k: number, i: number): V3 => {
    const a = ((i + 0.3 * r(i, 9)) / sides) * 2 * Math.PI;
    const [out, up] = rings[k]!;
    const reach = out * (0.86 + 0.14 * r(i, 1));
    // Higher at one side.
    return [hx * reach * Math.cos(a), up * height * (0.9 + 0.12 * Math.cos(a - 0.6)), hz * reach * Math.sin(a)];
  };
  for (let k = 0; k + 1 < rings.length; k++) {
    for (let i = 0; i < sides; i++) {
      const m = ((i + 0.5) / sides) * 2 * Math.PI;
      face(b, [point(k, i), point(k, i + 1), point(k + 1, i + 1), point(k + 1, i)], k === 0 ? 'capSilver' : k === 1 && r(i, 30) < 0.4 ? 'mortar' : 'stone', [Math.cos(m), 0.3 + 0.4 * k, Math.sin(m)]);
    }
  }
  const last = rings.length - 1;
  for (let i = 0; i < sides; i++) face(b, [point(last, i), point(last, i + 1), [0.1 * hx, height, 0]], 'stone', [0, 1, 0]);
  const g = b.geometry();
  const position = g.getAttribute('position');
  const normal = g.getAttribute('normal');
  for (let v = 0; v < position.count; v++) {
    const n = [position.getX(v) / hx ** 2, Math.max(position.getY(v), 0) / height ** 2, position.getZ(v) / hz ** 2] as const;
    const long = Math.hypot(...n);
    normal.setXYZ(v, n[0] / long, n[1] / long, n[2] / long);
  }
  return g;
}

/** A weir's end: a wall of old concrete running down along the water, stepped where the sill meets it. */
function weirEnd(): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz, height] = RIVER_PART_SIZE['weir-end'];
  for (const [z0, z1, top] of [[-hz, hz * 0.35, height], [hz * 0.35, hz, height - 0.95]] as const) {
    box(b, -hx + 0.08, hx - 0.08, z0, z1, 0, top - 0.8, 'capIbushi');
    box(b, -hx + 0.08, hx - 0.08, z0, z1, top - 0.8, top - 0.2, 'stone');
    box(b, -hx, hx, z0, z1, top - 0.2, top, 'concrete');
  }
  return b.geometry();
}

/** A span of a country road's bridge: a slab on two girders, and along either side a low kerb with a rail on posts. */
function span(): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz] = RIVER_PART_SIZE['road-span'];
  box(b, -hx, hx, -hz, hz, 0.65, 0.95, 'mortar', 'concrete');
  for (const z of [-hz + 1, hz - 1]) box(b, -hx, hx, z - 0.2, z + 0.2, 0, 0.65, 'capSilver');
  // Its underside, dark.
  face(b, [[-hx, 0.64, -hz], [hx, 0.64, -hz], [hx, 0.64, hz], [-hx, 0.64, hz]], 'capIbushi', [0, -1, 0]);
  for (const z of [-hz + 0.15, hz - 0.15]) {
    box(b, -hx, hx, z - 0.15, z + 0.15, 0.95, 1.12, 'concrete');
    for (const y of [1.45, 1.78]) box(b, -hx, hx, z - 0.05, z + 0.05, y, y + 0.1, 'washWhite');
    for (let i = 0; i < 4; i++) {
      const x = -hx + ((i + 0.5) / 4) * 2 * hx;
      box(b, x - 0.06, x + 0.06, z - 0.06, z + 0.06, 1.12, 1.86, 'washWhite');
    }
  }
  return b.geometry();
}

/** A pier under it: a cross beam on a wall narrow to the water, dark at its foot. */
function pier(): BufferGeometry {
  const b = new ShapeBuilder();
  const [hx, hz, height] = RIVER_PART_SIZE['road-pier'];
  const foot = height - RIVER_LOOK.road.deckM + 0.2;
  box(b, -hx * 0.7, hx * 0.7, -hz * 0.75, hz * 0.75, 0, foot, 'capIbushi');
  box(b, -hx * 0.7, hx * 0.7, -hz * 0.75, hz * 0.75, foot, height - 0.7, 'stone');
  box(b, -hx, hx, -hz, hz, height - 0.7, height, 'concrete');
  return b.geometry();
}

/** A part's shape, its foot's middle at the origin. */
export function riverPartGeometry(kind: RiverPartKind): BufferGeometry {
  switch (kind) {
    case 'boulder-a':
    case 'boulder-b':
      return boulder(kind);
    case 'weir-end':
      return weirEnd();
    case 'road-span':
      return span();
    case 'road-pier':
      return pier();
  }
}
