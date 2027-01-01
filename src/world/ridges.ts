import { RIDGE_LAYERS } from '../config';
import { fractalNoise1D, valueNoise1D } from '../sim/random';

const SALT_RIDGE = 0x5001;
const SALT_RIDGE_SWELL = 0x5801;

/**
 * The far ridges by noise alone: the height (m) of ridge `layer` at a world distance, its noise between the layer's heights, its
 * rise swelling and sinking over long stretches where it has a `swell`. What the tunnels, the mountains and the coast make of
 * it, and the wooded hills that stand in place of the two nearer ones (world/hills.ts): world/generate.ts, ridgeHeight. Pure.
 */
export function plainRidge(seed: number, layer: number, distance: number): number {
  const spec = RIDGE_LAYERS[layer];
  if (!spec) throw new RangeError(`no ridge layer ${layer}`);
  const n = fractalNoise1D(seed, SALT_RIDGE + layer * 0x100, distance / spec.wavelength);
  const { swell } = spec;
  const rise = swell ? swell.low + (1 - swell.low) * valueNoise1D(seed, SALT_RIDGE_SWELL + layer * 0x100, distance / swell.wavelength) : 1;
  return spec.minHeight + (spec.maxHeight - spec.minHeight) * n * rise;
}
