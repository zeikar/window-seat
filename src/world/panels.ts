import { hash } from '../sim/random';

/*
 * Weathered surfaces by world position (PLAN §9, step 5). Pure; no Three.js.
 *
 * Wear is baked into the maps, never evaluated per pixel: a surface's atlas holds a few panels
 * of it, each worn differently (render/wear.ts paints them), and the surface is laid in panels,
 * each drawing one of those by its place on the line. So it runs on across chunk edges, looks
 * the same wherever the ride joins the line, and repeats nowhere in a row for long.
 */

const PANEL_SALT = 0x5ab1;

/** Which baked panel lies at a place, and how it is turned. */
export interface PanelVariant {
  /** The panel, 0 … `panels` − 1. */
  readonly panel: number;
  /** Mirrored along the surface, and across it (for one with a foot or a fall, leave that out). */
  readonly flipU: boolean;
  readonly flipV: boolean;
}

/**
 * The panel at `index` (its place along the line in whole panels: world distance over the panel's
 * length) of row `row` of a surface, from a set of `panels`. Pure and deterministic.
 */
export function panelVariant(seed: number, index: number, row: number, panels: number): PanelVariant {
  const h = hash(seed, index, PANEL_SALT + row);
  return { panel: (h >>> 8) % panels, flipU: (h & 1) !== 0, flipV: (h & 2) !== 0 };
}
