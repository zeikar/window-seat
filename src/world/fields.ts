import { FIELD_JITTER, FIELD_LENGTH, PADDY_SHARE } from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights, BIOMES, type Biome } from './biomes';

// The middle band's fields: where each field of a ground row begins, and what covers it. Kept
// apart from world/generate.ts so the layers that fill fields (world/villages.ts,
// world/forests.ts) read them without importing the chunk generator that imports them.

/** Hash salts for the fields (unique across the world's streams; see world/generate.ts). */
const SALT_FIELD_BOUNDARY = 0x4001;
/** The paddy-or-dry-field draw, and (offset by 0x100) a field's shade in world/generate.ts. */
export const SALT_FIELD_KIND = 0x4801;
const SALT_FIELD_COVER = 0x5801;

/**
 * What covers a middle-band field: a rice paddy or a dry field where the biome there is
 * paddies, otherwise the biome's own cover. Children add the covers their biomes draw (houses
 * for `village`, trees for `forest`, …); until a cover is drawn by its own layer, the builder
 * draws it as a dry field.
 */
export type GroundCover = 'paddy' | 'field' | Exclude<Biome, 'paddies'>;

/** World distance where field `j` of ground row `row` begins. */
export function fieldBoundary(seed: number, row: number, j: number): number {
  const jitter = (hash01(seed, j, SALT_FIELD_BOUNDARY + row) * 2 - 1) * FIELD_JITTER;
  return (j + jitter) * FIELD_LENGTH;
}

/**
 * The cover of field `j` in ground row `row`: a biome drawn by the weights at the field's
 * middle (so where two biomes blend, their covers mix field by field), then for paddies a rice
 * paddy (PADDY_SHARE) or a dry field, and for any other biome that biome's cover.
 */
export function fieldCover(seed: number, row: number, j: number): GroundCover {
  const middle = (fieldBoundary(seed, row, j) + fieldBoundary(seed, row, j + 1)) / 2;
  const weights = biomeWeights(seed, middle);
  let r = hash01(seed, j, SALT_FIELD_COVER + row);
  let biome: Biome = 'paddies';
  for (const b of BIOMES) {
    if (weights[b] <= 0) continue;
    biome = b;
    r -= weights[b];
    if (r < 0) break;
  }
  if (biome !== 'paddies') return biome;
  return hash01(seed, j, SALT_FIELD_KIND + row) < PADDY_SHARE ? 'paddy' : 'field';
}
