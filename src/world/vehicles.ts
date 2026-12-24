import { KEI_CAR, KEI_TALL, KEI_TRUCK } from '../config';

/*
 * The light cars about the stations and at the level crossings (#195): a small truck, bare or loaded, a
 * box-shaped van and a small car, in plain paints. Looks alone, from a roll or three; render/vehicleMesh.ts
 * draws them. Nobody is in them: their glass is dark.
 */

export const VEHICLE_KINDS = ['truck', 'loaded', 'van', 'car'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];
export const CAR_PAINTS = ['white', 'silver', 'blue', 'green'] as const;
export type CarPaint = (typeof CAR_PAINTS)[number];

export interface VehicleLook {
  readonly kind: VehicleKind;
  readonly paint: CarPaint;
}

/** Every look there is, in the paints working cars have: most of them white. A loaded truck has a hood over its bed. */
export const VEHICLE_LOOKS: readonly VehicleLook[] = [
  { kind: 'truck', paint: 'white' },
  { kind: 'loaded', paint: 'white' },
  { kind: 'van', paint: 'white' },
  { kind: 'van', paint: 'silver' },
  { kind: 'truck', paint: 'blue' },
  { kind: 'car', paint: 'silver' },
  { kind: 'car', paint: 'green' },
  { kind: 'car', paint: 'white' },
];

/** A look from a roll in [0, 1): half of them trucks. */
export function vehicleLook(roll: number): VehicleLook {
  const odds = [0.3, 0.2, 0.1, 0.06, 0.09, 0.09, 0.08, 0.08];
  let i = 0;
  while (i < odds.length - 1 && roll >= odds[i]!) roll -= odds[i++]!;
  return VEHICLE_LOOKS[i]!;
}

/** How far its mirrors stand out on either side (m). */
export const MIRROR_M = 0.19;

/** Its length, its width from mirror to mirror and its height (m). */
export function vehicleSize({ kind }: VehicleLook): { readonly length: number; readonly width: number; readonly height: number } {
  const { length, width } = kind === 'car' || kind === 'van' ? KEI_CAR : KEI_TRUCK;
  return { length: length + 0.1, width: width + 2 * MIRROR_M, height: kind === 'car' ? KEI_CAR.height : kind === 'van' ? KEI_TALL.van : KEI_TALL.truck };
}
