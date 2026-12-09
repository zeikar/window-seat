// Render budgets (docs/PLAN.md §6, "Quality presets and budgets").
//
// #46 records the pre-epic baseline here, before any rendering change of the look overhaul
// (#44): main at 455947c, which renders exactly as the Phase 2 sign-off (8f513e6). #48 turns it
// into the per-preset budget checks; #71 signs the presets off against it.
//
// How it was measured (to repeat it, measure the same way):
// - The e2e build (`npm run build:e2e`), served by `vite preview`, in Playwright's Chromium
//   with SwiftShader (the launch arguments of playwright.config.ts), headless, 1280×720 at a
//   device pixel ratio of 1.
// - Frame time: that Chromium's SwiftShader exposes no `EXT_disjoint_timer_query_webgl2`, so
//   `?gpu` shows only its CPU estimate. Instead each sample is the wall time of one frame drawn
//   and waited for: `readPixel(0.5, 0.5)` on the debug handle (Engine.renderFrame, then a 1-px
//   readback), back to back for 12 s after 2 s of warm-up. That is the whole frame's
//   software-rendered cost.
// - Three interleaved rounds (each round visits every view, and in each view every
//   configuration), pooled per view, on a 4-core machine other jobs were also using. Compare
//   p10 and p50 first; p90 carries the machine's noise.
// - Counts: renderer.info after a frame (the debug handle's `renderInfo`; on main, a
//   measurement-only getter): draw calls and triangles over the whole frame, and the live
//   programs, textures and geometries.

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
 * The six reference views (PLAN §6; #48's screenshot views), at seed 7. Each is where a rule
 * puts it (src/budgets.test.ts checks them against the line):
 * - paddies: 500 m, in the first stretch of paddies alone (biome weight 1);
 * - village: 70 m past the first station's platform, in its village (weight 1), as
 *   e2e/villages.spec.ts looks;
 * - station: standing at the first stop (`nextStop(7, 0).stop`);
 * - coast: the middle of the first stretch of coast alone, as e2e/waterside.spec.ts looks;
 * - portal: the first tunnel's entrance (`nextFeature(7, 'tunnel', 0).start`), the window half
 *   in daylight and half on the tunnel wall;
 * - interior: at the paddies, the camera turned to the interior close-up (`?view=interior`).
 */
export const REFERENCE_VIEWS = {
  paddies: { freeze: 500 },
  village: { freeze: 2505 },
  station: { freeze: 2399.219177593477 },
  coast: { freeze: 3895 },
  portal: { freeze: 1467.549761865474 },
  interior: { freeze: 500, view: 'interior' },
} as const satisfies Record<string, ReferenceView>;

export type ReferenceViewName = keyof typeof REFERENCE_VIEWS;

/** The URL query (after `./?`) of a reference view. */
export function referenceQuery(name: ReferenceViewName): string {
  const view: ReferenceView = REFERENCE_VIEWS[name];
  return `seed=${REFERENCE_SEED}&freeze=${view.freeze}${view.view ? `&view=${view.view}` : ''}`;
}

/** Frame times (ms) at a view: percentiles of the pooled samples, and how many there were. */
export interface FrameTimes {
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
  readonly samples: number;
}

/** renderer.info at a view, after one frame. */
export interface RenderCounts {
  readonly calls: number;
  readonly triangles: number;
  readonly programs: number;
  readonly textures: number;
  readonly geometries: number;
}

export interface Measurement {
  readonly frameMs: Readonly<Record<ReferenceViewName, FrameTimes>>;
  readonly counts: Readonly<Record<ReferenceViewName, RenderCounts>>;
}

/** The pre-epic baseline: main at 455947c (renders as 8f513e6), SwiftShader, 1280×720. */
export const PRE_EPIC_BASELINE: Measurement = {
  frameMs: {
    paddies: { p10: 105.7, p50: 128.6, p90: 154, samples: 281 },
    village: { p10: 117.7, p50: 146.8, p90: 175, samples: 248 },
    station: { p10: 120.4, p50: 142.5, p90: 169.2, samples: 249 },
    coast: { p10: 117.4, p50: 136.8, p90: 159.7, samples: 263 },
    portal: { p10: 117.4, p50: 133.5, p90: 163.7, samples: 261 },
    interior: { p10: 83.9, p50: 105.7, p90: 122.4, samples: 347 },
  },
  counts: {
    paddies: { calls: 65, triangles: 18236, programs: 25, textures: 14, geometries: 59 },
    village: { calls: 92, triangles: 42322, programs: 25, textures: 16, geometries: 67 },
    station: { calls: 131, triangles: 37496, programs: 25, textures: 16, geometries: 69 },
    coast: { calls: 68, triangles: 20688, programs: 25, textures: 14, geometries: 60 },
    portal: { calls: 73, triangles: 23862, programs: 25, textures: 14, geometries: 56 },
    interior: { calls: 58, triangles: 16594, programs: 25, textures: 12, geometries: 55 },
  },
};

/**
 * #46's two Low-path candidates, measured in the same interleaved rounds as the baseline:
 * `direct`, straight to the canvas with its MSAA and no post (each material tone maps and
 * encodes itself), and `hdr`, the linear half-float target (4× MSAA, depth texture) plus the
 * final pass. The rule (PLAN §6): `hdr` if it costs no more than 8% over the baseline, else
 * `direct`.
 *
 * Over the six views (geometric means of the ratios to the baseline), `hdr` cost +20.5% at
 * p10, +24.3% at p50 and +23.4% at p90. `direct` cost +3.2%, +6.3% and +2.7%: it draws exactly
 * what the baseline draws, plus a clamp per fragment, and one round's median of the same
 * configuration differs from another's by up to 30% on this machine. So Low draws `direct`
 * (config.ts, RENDER_PATH).
 *
 * `hdr`'s counts add the final pass (one call, one triangle, one geometry) and its target's
 * colour and depth textures. It has 5 fewer programs (20, the final pass's own included):
 * every material draws into a target (linear output, no tone mapping), the same variant the
 * glass reflection's bake compiles.
 */
export const LOW_PATH_CANDIDATES: Readonly<Record<'direct' | 'hdr', Measurement>> = {
  direct: {
    frameMs: {
      paddies: { p10: 108.9, p50: 133.3, p90: 153.6, samples: 273 },
      village: { p10: 119.8, p50: 151.9, p90: 176.1, samples: 243 },
      station: { p10: 125.3, p50: 158.1, p90: 177.6, samples: 237 },
      coast: { p10: 123.2, p50: 149.8, p90: 170.9, samples: 246 },
      portal: { p10: 121, p50: 143.9, p90: 169.7, samples: 249 },
      interior: { p10: 85.7, p50: 108.4, p90: 122.8, samples: 342 },
    },
    counts: {
      paddies: { calls: 65, triangles: 18236, programs: 25, textures: 14, geometries: 59 },
      village: { calls: 92, triangles: 42322, programs: 25, textures: 16, geometries: 67 },
      station: { calls: 131, triangles: 37496, programs: 25, textures: 16, geometries: 69 },
      coast: { calls: 68, triangles: 20688, programs: 25, textures: 14, geometries: 60 },
      portal: { calls: 73, triangles: 23862, programs: 25, textures: 14, geometries: 56 },
      interior: { calls: 58, triangles: 16594, programs: 25, textures: 12, geometries: 55 },
    },
  },
  hdr: {
    frameMs: {
      paddies: { p10: 128.9, p50: 150.9, p90: 185.9, samples: 230 },
      village: { p10: 144, p50: 177.3, p90: 206, samples: 205 },
      station: { p10: 139.8, p50: 182.6, p90: 202.9, samples: 210 },
      coast: { p10: 138.2, p50: 169.8, p90: 204.9, samples: 212 },
      portal: { p10: 140.2, p50: 162.5, p90: 203.6, samples: 214 },
      interior: { p10: 105.6, p50: 142.2, p90: 159.3, samples: 267 },
    },
    counts: {
      paddies: { calls: 66, triangles: 18237, programs: 20, textures: 16, geometries: 60 },
      village: { calls: 93, triangles: 42323, programs: 20, textures: 18, geometries: 68 },
      station: { calls: 132, triangles: 37497, programs: 20, textures: 18, geometries: 70 },
      coast: { calls: 69, triangles: 20689, programs: 20, textures: 16, geometries: 61 },
      portal: { calls: 74, triangles: 23863, programs: 20, textures: 16, geometries: 57 },
      interior: { calls: 59, triangles: 16595, programs: 20, textures: 14, geometries: 56 },
    },
  },
};
