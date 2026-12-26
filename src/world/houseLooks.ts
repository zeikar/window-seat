import { HAMLET_CHARACTERS, HOUSE_LIT, HOUSE_PORCH, HOUSE_RIDGE_M, HOUSE_SHAPES, LAUNDRY, type HamletCharacter } from '../config';
import { hash, hash01 } from '../sim/random';
import type { HouseType } from './villages';

/*
 * How each house of a hamlet looks (#68): its form, its walls' and roof's finishes, and the
 * fittings that say someone lives there. Pure functions of (seed, lot), no Three.js, from random
 * streams of their own, so a look changes nothing else in the world: a house's type, size and place
 * stay world/villages.ts's, and every form fits the box of its type.
 *
 * Neighbours differ first in what shows from a train: the form (a silhouette), the walls and the
 * roof. Those go together as they do in a real hamlet, by age: an old farmhouse has clay plaster or
 * charred boards under a grey roof, a house of the 1970s sprayed mortar under glazed tiles.
 * render/houseMesh.ts builds it all.
 */

/**
 * The forms of each house type:
 * - `hipped` (a one-storey farmhouse): `yosemune` under a hipped roof, `irimoya` under a hip-and-gable
 *   one, `minka` under a steep roof of painted sheet over the old thatch, and `wing`, gabled, with
 *   a wing towards the road;
 * - `gabled` (a house of two storeys): `full`, gabled over a pent roof; `stepped`, its upper floor
 *   smaller than the lower and off to one side; `modern`, a hipped box with a balcony; and `front`,
 *   its gable to the road;
 * - `storehouse`: `kura`, thick white walls on a boarded foot; `board`, the same clad in charred boards;
 *   and `shed`, a farm shed of boards or sheet.
 */
export const HOUSE_FORMS = {
  hipped: ['yosemune', 'irimoya', 'minka', 'wing'],
  gabled: ['full', 'stepped', 'modern', 'front'],
  storehouse: ['kura', 'board', 'shed'],
} as const satisfies Record<HouseType, readonly string[]>;
export type HouseForm = (typeof HOUSE_FORMS)[HouseType][number];

export const WALL_FINISHES = ['plaster', 'ochre', 'mortar', 'yakisugi', 'boards', 'tin'] as const;
export type WallFinish = (typeof WALL_FINISHES)[number];
export const ROOF_FINISHES = ['ibushi', 'silver', 'brown', 'tinRed', 'tinBlue'] as const;
export type RoofFinish = (typeof ROOF_FINISHES)[number];

/** A box about a house in its own frame, at scale 1 (m): `x` along its front, `z` out of it. */
export interface HouseSpot {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
}

export interface HouseLook {
  readonly form: HouseForm;
  /** Whether its plan is mirrored along its front. */
  readonly flip: boolean;
  readonly roof: RoofFinish;
  /** The walls' finish, and that of their foot (up to a man's waist) where it is clad apart. */
  readonly walls: WallFinish;
  readonly foot: WallFinish | null;
  /** The upper floor's, where there is one. */
  readonly upper: WallFinish;
  /** The entrance's small roof, reaching out past the eaves; null where the entrance lies under them or there is none. */
  readonly porch: HouseSpot | null;
  /** How many of its windows are lit by the golden hour (HOUSE_LIT). */
  readonly lit: number;
  /** Its fittings: air conditioners, gas cylinders, an aerial, a solar heater on its roof, pots by its door. */
  readonly aircons: number;
  readonly gas: boolean;
  readonly aerial: boolean;
  readonly solar: boolean;
  readonly pots: number;
  /** A number of its own for what render/houseMesh.ts places by hash: its windows, its walls' wear. */
  readonly detail: number;
}

const SALT_FORM = 0xb101;
const SALT_FLIP = 0xb102;
const SALT_AGE = 0xb103;
const SALT_WALLS = 0xb104;
const SALT_ROOF = 0xb105;
const SALT_FOOT = 0xb106;
const SALT_UPPER = 0xb107;
const SALT_PORCH = 0xb108;
const SALT_LIT = 0xb109;
const SALT_AIRCON = 0xb10a;
const SALT_GAS = 0xb10b;
const SALT_AERIAL = 0xb10c;
const SALT_SOLAR = 0xb10d;
const SALT_POTS = 0xb10e;
const SALT_DETAIL = 0xb10f;
const SALT_LAUNDRY = 0xb110;

type Weights<T extends string> = readonly (readonly [T, number])[];

function pick<T extends string>(r: number, from: Weights<T>): T {
  let left = r * from.reduce((s, [, w]) => s + w, 0);
  for (const [value, w] of from) {
    left -= w;
    if (left < 0) return value;
  }
  return from[from.length - 1]![0];
}

const FORM_ODDS: Readonly<Record<HouseType, Weights<HouseForm>>> = {
  hipped: [['yosemune', 2], ['irimoya', 3], ['minka', 2], ['wing', 3]],
  gabled: [['full', 2.5], ['stepped', 4], ['modern', 2], ['front', 2]],
  storehouse: [['kura', 4], ['board', 2.5], ['shed', 3.5]],
};

/** Walls and roofs by age: old houses' and newer ones'. */
const OLD_WALLS: Weights<WallFinish> = [['plaster', 3], ['ochre', 3], ['yakisugi', 3], ['boards', 2.5]];
const NEW_WALLS: Weights<WallFinish> = [['mortar', 4], ['plaster', 2.5], ['ochre', 1.5], ['tin', 0.4]];
const OLD_ROOFS: Weights<RoofFinish> = [['ibushi', 5], ['silver', 4], ['brown', 0.8]];
const NEW_ROOFS: Weights<RoofFinish> = [['ibushi', 4], ['brown', 3], ['tinBlue', 1.2], ['silver', 1]];

/** Where along its front each form's entrance is, its share of the half width, before `flip`; null for none with a porch. */
const DOOR_AT: Readonly<Record<HouseForm, number | null>> = {
  yosemune: 0.3, irimoya: 0.36, minka: 0.12, wing: null, full: 0.34, stepped: 0.38, modern: 0.4, front: -0.42, kura: null, board: null, shed: null,
};

/** The x of a form's entrance, at scale 1 (m), mirrored as it is; null for none. */
export function doorX(type: HouseType, form: HouseForm, flip: boolean): number | null {
  const at = DOOR_AT[form];
  return at === null ? null : (flip ? -1 : 1) * at * (HOUSE_SHAPES[type].width / 2);
}

/** The look of the house on lot `lot`, in a hamlet of this character. */
export function houseLook(seed: number, lot: number, type: HouseType, hamlet: HamletCharacter = HAMLET_CHARACTERS.mixed): HouseLook {
  const r = (salt: number): number => hash01(seed, lot, salt);
  const form = pick(r(SALT_FORM), FORM_ODDS[type].map(([form, w]) => [form, form === 'minka' || form === 'modern' ? w * hamlet.forms[form] : w] as const));
  const flip = r(SALT_FLIP) < 0.5;
  const old = form === 'minka' || (form !== 'modern' && r(SALT_AGE) < (type === 'gabled' ? hamlet.old.gabled : hamlet.old.hipped));
  let walls = pick(r(SALT_WALLS), old ? OLD_WALLS : NEW_WALLS);
  let roof = pick(r(SALT_ROOF), old ? OLD_ROOFS : NEW_ROOFS);
  let foot: WallFinish | null = null;
  let upper = walls;
  if (form === 'minka') roof = r(SALT_ROOF) < 0.65 ? 'tinRed' : 'tinBlue';
  if (type === 'storehouse') {
    walls = form === 'kura' ? 'plaster' : form === 'board' ? 'yakisugi' : pick(r(SALT_WALLS), [['boards', 3], ['tin', 4], ['yakisugi', 1.5]]);
    foot = form === 'kura' ? (r(SALT_FOOT) < 0.6 ? 'yakisugi' : 'boards') : null;
    upper = form === 'board' ? 'plaster' : walls;
    if (form === 'shed') roof = pick(r(SALT_ROOF), [['tinRed', 4], ['tinBlue', 3], ['silver', 2]]);
  } else {
    const plastered = walls === 'plaster' || walls === 'ochre';
    if (plastered && r(SALT_FOOT) < (old ? 0.8 : 0.3)) foot = r(SALT_FOOT) < 0.45 ? 'yakisugi' : 'boards';
    // An upper floor is often plastered over a boarded ground floor.
    if (!plastered && walls !== 'mortar' && r(SALT_UPPER) < 0.65) upper = r(SALT_UPPER) < 0.4 ? 'plaster' : 'ochre';
  }
  const at = doorX(type, form, flip);
  const shape = HOUSE_SHAPES[type];
  const porch = at !== null && r(SALT_PORCH) < HOUSE_PORCH.share ? { x: at, z: shape.depth / 2 + HOUSE_PORCH.reachM / 2, halfWidth: HOUSE_PORCH.widthM / 2, halfDepth: HOUSE_PORCH.reachM / 2 } : null;
  const home = type !== 'storehouse';
  const lived = HOUSE_LIT.share * hamlet.lived;
  const lit = home && r(SALT_LIT) < lived ? 1 + Math.floor((r(SALT_LIT) / lived) * HOUSE_LIT.most) : 0;
  return {
    form,
    flip,
    roof,
    walls,
    foot,
    upper,
    porch,
    lit,
    aircons: home ? Math.floor(r(SALT_AIRCON) * (old ? 2 : 3.4)) : 0,
    gas: home && r(SALT_GAS) < 0.7,
    aerial: home && r(SALT_AERIAL) < 0.75,
    solar: home && form !== 'minka' && r(SALT_SOLAR) < 0.16,
    pots: home ? Math.floor(r(SALT_POTS) * 6) : 0,
    detail: hash(seed, lot, SALT_DETAIL),
  };
}

/** The top of a house's ridge at scale 1 (m). */
export const houseRidge = (form: HouseForm): number => HOUSE_RIDGE_M[form];

/**
 * Where a house's washing may hang out to dry, in its own frame at scale 1, the likeliest first by
 * the lot's hash: before or behind it, or beside it at either end. A share of houses (LAUNDRY) have
 * any out; world/villages.ts takes the first of these that has room.
 */
export function laundrySpots(seed: number, lot: number, type: HouseType, hamlet: HamletCharacter = HAMLET_CHARACTERS.mixed): HouseSpot[] {
  const share = LAUNDRY.share * hamlet.lived;
  const r = hash01(seed, lot, SALT_LAUNDRY);
  if (type === 'storehouse' || r >= share) return [];
  const { width, depth, overhang } = HOUSE_SHAPES[type];
  const side = width / 2 + overhang + LAUNDRY.gapM + LAUNDRY.depthM / 2;
  const out = depth / 2 + overhang + LAUNDRY.gapM + LAUNDRY.depthM / 2;
  const long = LAUNDRY.widthM / 2;
  const deep = LAUNDRY.depthM / 2;
  const first = r / share < 0.5 ? 1 : -1;
  const across = (x: number, z: number): HouseSpot => ({ x, z, halfWidth: long, halfDepth: deep });
  const beside = (x: number): HouseSpot => ({ x, z: depth * 0.1, halfWidth: deep, halfDepth: long });
  return [across(first * width * 0.28, out), across(-first * width * 0.28, out), beside(first * side), beside(-first * side), across(first * width * 0.2, -out)];
}
