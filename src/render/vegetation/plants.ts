import { BLOSSOM, VERGE, YARD_CROP } from '../../palette';
import type { YardCrop } from '../../world/forests';
import type { VergePlant } from '../../world/verge';
import { WAYSIDE_KINDS } from '../../world/wayside';

/** The small plants with paints of their own: the verge's (world/verge.ts) and the gardens' crops (world/yards.ts). And a bush in flower far out by a village (world/farVillages.ts), in the hydrangea's picture. */
export type Plant = VergePlant | YardCrop | 'blossom';
/** By the number an instance gives (treeCards.ts, putCard), and in the look's own lists of their paints (render/seasonLook.ts). */
export const PLANTS: readonly Plant[] = ['susuki', 'weeds', 'kudzu', 'hydrangea', 'daylilies', 'reeds', ...WAYSIDE_KINDS, 'corn', 'cucumber', 'tomato', 'aubergine', 'taro', 'himawari', 'glory', 'greens', 'negi', 'imo', 'potted', 'ajisai', 'hana', 'tuft', 'blossom'];
/** Summer's paints of them. */
export const PLANT_PAINT: Readonly<Record<Plant, { readonly leaves: number; readonly bloom: readonly [number, number] }>> = { ...VERGE, ...YARD_CROP, blossom: BLOSSOM };
