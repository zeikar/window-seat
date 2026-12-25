import { FIELD_THINGS, KEI_TRUCK, LANDUSE_PARCEL_MIN_LENGTH_M, LEVEE_WIDTH_M } from '../config';
import { hash01 } from '../sim/random';
import type { FootprintSource } from './gauge';
import { overlapsAny, type LandBox, type LandParcel, type LandUse } from './landuse';

/*
 * What a farmer leaves in the fields (#223): scarecrows, up to three together, in a planted paddy near enough to know
 * them; a water gate in a paddy's near levee, by its corner; and a kei truck stood on a farm track while its
 * owner sees to the water. Pure functions of (seed, world position), no Three.js, each on its own draws.
 *
 * They are the only things that stand on open field cover, and few: a house, a tree or a machine never does
 * (world/props.test.ts).
 */

export const FIELD_THING_KINDS = ['scarecrow', 'gate', 'truck'] as const;
export interface FieldThing {
  kind: (typeof FIELD_THING_KINDS)[number];
  /** Its middle, along the line and across it (m). */
  x: number;
  lateral: number;
  /** Which of its looks it has, 0–1: a scarecrow's clothes. */
  look: number;
  /** Its length across the line instead of along it, and its front the other way. */
  turned: boolean;
  flip: boolean;
}

const SALT_SCARECROW = 0x22301;
const SALT_GATE = 0x22341;
const SALT_TRUCK = 0x22381;

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

function inPaddy(seed: number, p: LandParcel, planted: boolean, out: FieldThing[]): void {
  const { scarecrow, gate } = FIELD_THINGS;
  const long = p.x1 - p.x0;
  if (long < LANDUSE_PARCEL_MIN_LENGTH_M) return;
  const s = (k: number): number => hash01(seed, p.id, SALT_SCARECROW + k);
  const deep = p.lateral1 - p.lateral0 - 2 * scarecrow.edgeM;
  if (planted && p.lateral0 <= scarecrow.toM && deep > 0 && s(0) < scarecrow.share) {
    const n = 1 + Math.floor(s(1) * 3);
    let x = p.x0 + long * (0.2 + 0.5 * s(2));
    for (let i = 0; i < n; i++) {
      if (x > p.x1 - scarecrow.edgeM) break;
      out.push({ kind: 'scarecrow', x, lateral: p.lateral0 + scarecrow.edgeM + Math.min(deep, scarecrow.inM) * s(4 + i), look: s(8 + i), turned: false, flip: s(12 + i) < 0.5 });
      x += between(scarecrow.apartM, s(16 + i));
    }
  }
  const g = (k: number): number => hash01(seed, p.id, SALT_GATE + k);
  if (p.lateral0 <= gate.toM && g(0) < gate.share) {
    const flip = g(1) < 0.5;
    out.push({ kind: 'gate', x: flip ? p.x1 - gate.cornerM : p.x0 + gate.cornerM, lateral: p.lateral0 + LEVEE_WIDTH_M / 2, look: g(2), turned: false, flip });
  }
}

/**
 * The things in the fields of a stretch's land use whose middles lie in [0, length), in its frame. `planted`
 * is whether a paddy has its rice in yet: nobody guards open water.
 */
export function generateFieldThings(seed: number, land: LandUse, length: number, planted: (p: LandParcel) => boolean): FieldThing[] {
  const out: FieldThing[] = [];
  for (const p of land.parcels) if (p.kind === 'paddy') inPaddy(seed, p, planted(p), out);
  const { truck } = FIELD_THINGS;
  for (const road of land.roads) {
    const r = (k: number): number => hash01(seed, road.id, SALT_TRUCK + k);
    if (road.kind !== 'track' || r(0) >= truck.share) continue;
    const turned = road.axis === 'across';
    const [a, b] = turned ? [Math.max(road.lateral0, truck.lateralM[0]), Math.min(road.lateral1, truck.lateralM[1])] : [road.x0, road.x1];
    if (b - a < 4 * KEI_TRUCK.length || (!turned && (road.lateral0 < truck.lateralM[0] || road.lateral1 > truck.lateralM[1]))) continue;
    const at = a + KEI_TRUCK.length + (b - a - 2 * KEI_TRUCK.length) * r(1);
    const thing: FieldThing = { kind: 'truck', x: turned ? (road.x0 + road.x1) / 2 : at, lateral: turned ? at : (road.lateral0 + road.lateral1) / 2, look: r(2), turned, flip: r(3) < 0.5 };
    // Not where another road meets this one.
    const box = fieldThingBox(thing);
    if (!overlapsAny(land.roads.filter((o) => o.id !== road.id), box.x0 - 2, box.x1 + 2, box.lateral0 - 2, box.lateral1 + 2)) out.push(thing);
  }
  return out.filter((t) => t.x >= 0 && t.x < length);
}

/** The box round a thing in the fields. */
export function fieldThingBox(t: FieldThing): LandBox {
  const { length, width } = t.kind === 'truck' ? KEI_TRUCK : FIELD_THINGS[t.kind];
  const [x, l] = t.turned ? [width / 2, length / 2] : [length / 2, width / 2];
  return { x0: t.x - x, x1: t.x + x, lateral0: t.lateral - l, lateral1: t.lateral + l };
}

export const fieldThingFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.fieldThings) out.push({ source: 'middle.fieldThings', kind: `field-${t.kind}`, ...fieldThingBox(t), bottom: 0, top: t.kind === 'truck' ? KEI_TRUCK.height : FIELD_THINGS[t.kind].height });
};
