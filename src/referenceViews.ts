// The reference views (docs/PLAN.md §6): where the look is judged and its budgets are held. The
// e2e tests open them (e2e/budgets.ts passes them on), and `?measure` times them (src/measure/).

/** The seed of every reference view. */
export const REFERENCE_SEED = 7;

/** A reference view: where the ride is frozen, and the camera view (`?view=`). */
export interface ReferenceView {
  /** The `?freeze=` distance (m). */
  readonly freeze: number;
  /** `interior` for the interior close-up (config.ts, INTERIOR_VIEW); else out of the window. */
  readonly view?: 'interior';
}

/**
 * The seven reference views (PLAN §6; #48's screenshot views and #168's), at seed 7. Each is where a rule
 * puts it (src/budgets.test.ts checks them against the line):
 * - paddies: 500 m, in the first stretch of paddies alone (biome weight 1);
 * - village: 70 m past the platform of the first station beyond distance 0 (a ride opens at the one before), in its village (weight 1), as
 *   e2e/villages.spec.ts looks;
 * - station: standing at that station's stop (`nextStop(7, 0).stop`);
 * - coast: the middle of the first stretch of coast alone, as e2e/waterside.spec.ts looks;
 * - portal: the first tunnel's entrance (`nextFeature(7, 'tunnel', 0).start`), the window half
 *   in daylight and half on the tunnel wall;
 * - interior: at the paddies, the camera turned to the interior close-up (`?view=interior`);
 * - facing: standing at the first stop with the doors on the left, before the platform across the
 *   passing loop (#168).
 */
export const REFERENCE_VIEWS = {
  paddies: { freeze: 500 },
  village: { freeze: 2505 },
  station: { freeze: 2399.219177593477 },
  coast: { freeze: 3895 },
  portal: { freeze: 1467.549761865474 },
  interior: { freeze: 500, view: 'interior' },
  facing: { freeze: 5407.206637132913 },
} as const satisfies Record<string, ReferenceView>;

export type ReferenceViewName = keyof typeof REFERENCE_VIEWS;
