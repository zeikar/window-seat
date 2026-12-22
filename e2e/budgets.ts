// Render budgets (docs/PLAN.md §6, "Quality presets and budgets").
//
// #46 records the pre-epic baseline here, before any rendering change of the look overhaul
// (#44): main at 455947c, which renders exactly as the Phase 2 sign-off (8f513e6). #48 turns it
// into the per-preset budget checks (RENDER_BUDGETS, checked by e2e/screens.spec.ts at Low and
// e2e/presets.spec.ts at Medium, High and Ultra); #71 signs the presets off against it.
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

import { QUALITY_PRESET_NAMES, type QualityPreset } from '../src/render/quality';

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

/**
 * The counts a preset is held to at a reference view, over one whole frame (the debug handle's
 * `renderInfo`): draw calls and triangles over every pass, the live programs and textures, and
 * the render targets the frame draws into.
 */
export interface RenderBudget {
  readonly calls: number;
  readonly triangles: number;
  readonly programs: number;
  readonly textures: number;
  readonly renderTargets: number;
}

/** The counts {@link RenderBudget} limits, as measured. */
export type RenderMeasure = Readonly<Record<keyof RenderBudget, number>>;

/**
 * Each preset's budget, as factors of the pre-epic baseline's counts at the same view, and a
 * number of render targets. Calls follow PLAN §6 (Low 1.15×, High 1.94×, Medium 1.5× and Ultra
 * 2×, the last two until #71 measures them); the other factors are this plan's starting room
 * for the look: shadow passes redraw their casters, grass and denser foliage add triangles, and
 * the baked maps (normals, ORM, the PMREM, the grading LUT, shadow maps) add textures. Render
 * targets: none on Low (no shadows, no post), and on the HDR presets one per pass of PLAN §6's
 * table, GTAO counted as its two (#57, the AO and its denoise), bloom as its levels and the
 * shafts as their two (#58, the mask and the blur): the HDR target, the shadow map per cascade,
 * GTAO's two, bloom's levels, the shafts' two and the planar reflection. Medium: 1 + 1 + 2 + 4
 * + 1 (no shafts) = 9; High: 1 + 2 + 2 + 5 + 2 + 1 = 13; Ultra: 1 + 2 + 2 + 6 + 2 + 1 = 14.
 *
 * Raising a budget: a child that needs more raises its preset's entry in its own pull request,
 * with the measured counts and why. Low's and High's draw calls are PLAN §6's limits, which
 * src/budgets.test.ts pins, so raising either is a change to PLAN §6 first (and its table).
 *
 * The sun's shadows (#55) raised calls on High and Ultra, and triangles on Medium, High and
 * Ultra. Measured at 640×360 as CI measures them (the debug handle's `renderInfo`;
 * `shadowCalls` is the shadow pass's share), main's frame is unchanged and the shadow pass
 * adds, per view (paddies, village, station, coast, portal, interior):
 * - Medium (one 2048 map to 60 m): 10, 24, 51, 10, 12 and 10 calls; the worst frame is the
 *   station's, 183 calls (1.40× its baseline, at 1.4×'s floor exactly) and 65 769 triangles
 *   (1.75×, over 1.5×);
 * - High and Ultra (two 2048 maps, 0–25 m and 25–150 m; Ultra's are 4096 with soft PCF, the same
 *   draws): 18, 50, 103, 17, 23 and 17 calls; the station's frame is 235 calls (1.79×, over
 *   1.6×) and 95 159 triangles (2.54×, over 2×). The station is the worst view by far (village
 *   1.55×, the others 1.25–1.33×): its platform furniture is many small meshes, each one draw
 *   per cascade it falls in.
 * So calls: Medium stays 1.4× (its floor at the station, 183, holds the station's 183 exactly:
 * the next pass that draws more there raises it), High 1.6× → 1.85× (242; PLAN §6 changed with it)
 * and Ultra 1.75× → 2× (no less room than High). Triangles: each preset keeps its earlier room
 * for its other features and adds the shadow pass's worst share of the baseline, rounded up:
 * Medium 1.5 + 0.8, High 2 + 1.55, Ultra 2.5 + 1.55. Programs (14 more on Medium and High, 38
 * with the physical sky's: the receivers' shadowed variants, two depth programs and the tunnel
 * hill's depth program, and a second variant of each carriage material, which also draws into
 * the glass reflection's lightless bake: three keys every program by the scene's light count),
 * textures (2 more: the maps) and render targets stay within their earlier factors. Low's
 * counts are unchanged, its 30 programs (all its budget) among them.
 *
 * GTAO (#57) draws no scene: at every view of Medium, High and Ultra it adds exactly
 * {@link GTAO_ADDS}, its two full-screen triangles (2 calls, 2 triangles), 2 programs, 4
 * textures and 2 render targets. That puts Medium's station frame at 185 calls, over the 183
 * its 1.4× floor held exactly, so Medium's calls go 1.4× → 1.42× (186 there). Medium's
 * programs are then 40 at the station, all of its 1.6× (40). Render targets count GTAO as its
 * two.
 *
 * #51's baked normal and ORM maps add {@link MAPS_ADDS} on Medium and up (nothing on Low, which
 * draws every row flat): 3 programs and 2 textures at every view. Medium had no room for either:
 * its programs go 40 → 43, so its factor goes 1.6× → 1.75× (43), and the interior's textures go
 * 23 → 25, over 2× its 12 (24), so its textures go 2× → 2.1× (25 there). Both stay below
 * High's, and High and Ultra hold the maps within their factors.
 *
 * The lit cloud layers (#60): each layer is one instanced draw of every billboard, all three
 * layers one program (the cumulus's, which Low already had), and each layer's shapes one array
 * texture (render/Sky.ts, cloudBake.ts). Where the cumulus took a draw and a texture per shape
 * (uploaded as its clouds were first drawn), it now takes one of each, uploaded at once: Low
 * draws 4 fewer calls at every outside view (1 fewer at the interior) with 3 fewer textures (13
 * of its 17 at the paddies), and its programs stay 30. Medium and up draw the altocumulus and
 * cirrus too, all three layers' textures live wherever the camera looks: 2 fewer calls at every
 * outside view (183 at Medium's station, under its 186) and 1 more at the interior, and
 * {@link CLOUD_LAYERS_TEXTURES} (1 fewer texture outside, 1 more at the interior, where the
 * cumulus's few shapes in view had uploaded only theirs). Their programs are unchanged (43).
 * Counted at 640×360 (04d0ff8 merged), textures at paddies, village, station, coast, portal and
 * interior: Medium 26, 28, 28, 26, 26 and 26; High and Ultra 28, 30, 30, 28, 28 and 28. So
 * Medium's interior goes 25 → 26, over 2.1× its 12 (25): its textures go 2.1× → 2.2× (26
 * there), still below High's 2.5×, which holds High's 28 (30).
 * Bloom (#58, Medium and up) and the sun shafts (#58, High and up) draw no scene either: bloom
 * adds {@link bloomAdds} (its levels' downsamples and upsamples, two programs, a target and
 * texture per level) and the shafts {@link SHAFTS_ADDS} (their mask and blur), at every view the
 * sun is within reach of (all but the interior close-up, which looks down, 44° from the sun:
 * there the shafts draw nothing, though their two targets stay allocated and their programs
 * compiled). Measured at 640×360 (main e70a17e, with #51's maps and #60's cloud layers, then
 * this branch; paddies, village, station, coast, portal, interior):
 * - Medium (4 levels: 6 calls, 2 programs, 4 textures, 4 targets): 82, 123, 189, 85, 92 and 78
 *   calls; 45 programs; 30, 32, 32, 30, 30 and 30 textures; 8 targets;
 * - High (5 levels and the shafts: 10 calls, 4 programs, 7 textures, 7 targets): 94, 153, 245,
 *   96, 107 and 87 calls (the interior's without the shafts' 2); 47 programs; 35, 37, 37, 35, 35
 *   and 35 textures; 12 targets (10 at the interior);
 * - Ultra (6 levels and the shafts: 12 calls): 96, 155, 247, 98, 109 and 89 calls; 47
 *   programs; 36, 38, 38, 36, 36 and 36 textures; 13 targets (11 at the interior).
 * So calls: Medium 1.42× → 1.45× (the station's 189, at its floor exactly) and High 1.85× →
 * 1.88× (the station's 245; 1.87× would allow 244; PLAN §6 changed with both); Ultra's 2×
 * holds (262). Programs: Medium 1.75× → 1.8× (45) and High 1.8× → 1.88× (47), each at its
 * floor; Ultra's 2× holds (50). Textures: the interior has the fewest of the baseline's (12),
 * so it is the tightest: Medium 2.2× → 2.5× (30) and High 2.5× → 2.92× (35), each at its floor;
 * Ultra's 3× holds (36, at its floor). Render targets: one per level and two for the shafts,
 * as above.
 *
 * The sky's image-based light (#54; src/render/light/ibl.ts) adds {@link SKY_LIGHT_ADDS} on
 * Medium, High and Ultra, over the maps, the cloud layers and the post, at every view: 6 programs
 * (three's PMREMGenerator's three: the cube's copy, the GGX filter and the rough mips'
 * integration; the SH pass; and a second variant of the sky dome and of the clouds, which it
 * captures without the scene's lights, as three keys every program by the light count), kept
 * compiled so a sun or palette change compiles nothing, and 4 textures (its capture cube, the
 * PMREM, the generator's copy of the cube and the SH). Counted at 640×360 (b19ffe5 merged;
 * paddies, village, station, coast, portal, interior): programs 51 on Medium (from 45) and 53 on
 * High and Ultra (from 47); textures Medium 34, 36, 36, 34, 34 and 34, High 39, 41, 41, 39, 39
 * and 39, Ultra 40, 42, 42, 40, 40 and 40; calls and the frame's targets unchanged. So programs:
 * Medium 1.8× → 2.04× (51), High 1.88× → 2.12× and Ultra 2× → 2.12× (53), each at its floor.
 * Textures, for the interior (the fewest baseline textures, 12): Medium 2.5× → 2.84× (34), High
 * 2.92× → 3.25× (39) and Ultra 3× → 3.34× (40), each at its floor. Its own render targets are
 * not a frame's (see SKY_LIGHT_RENDER_TARGETS). Low is unchanged: no cube, its SH projected on
 * the CPU.
 *
 * #64's grass and rice (Medium to 50 m, High to 100 m, Ultra to 150 m and denser) draw one
 * instanced call per middle slot whose bounds are in view, no shadow (they cast none), and one
 * program more (the grass material, with the sun's shadows), at no texture (its gust noise is a
 * layer of the maps' array texture) and no target: {@link GRASS_FRAME}. That takes:
 * - calls at the station, two slots in view: Medium's 189 → 191, over its 1.45× (189), so its
 *   calls go 1.45× → 1.46× (191 there), and High's 245 → 247, over its 1.88× (246), so its calls
 *   go 1.88× → 1.89× (247 there; PLAN §6 changed with both); Ultra's 2× (262) holds its 249.
 *   The line's mirror image (#92: the train runs towards frame left, the sun now at the rear of
 *   travel) puts one more caster in High's cascades at the station (shadow draws 103 → 104,
 *   248 calls), over its 1.89× (247), so High's calls go 1.89× → 1.9× (248 there);
 * - programs, one more at every view (over #54's sky light): Medium's 51 → 52, over its 2.04×
 *   (51), so they go 2.04× → 2.08× (52), and High's and Ultra's 53 → 54, over their 2.12× (53),
 *   so they go 2.12× → 2.16× (54), each at its floor;
 * - triangles by far the most, so they are budgeted apart: the clumps are 12 triangles each, up
 *   to `GRASS.maxClumps` (39 445; 40 000 until #96) to a slot, and a slot's whole draw counts wherever any of it is in view (the
 *   interior close-up counts the slot in the strip of window above the bench). The checks take
 *   the grass's own triangles (the debug handle's `renderInfo.grassTriangles`) out of the
 *   frame's before its factor applies, so the triangle factors stay the look's and catch any
 *   other growth, and hold the grass to {@link GRASS_TRIANGLES}: each preset's worst view,
 *   rounded up to 10 000. High's paddies stay within #64's 1.5 M, frame and grass together, and
 *   Ultra's grass within three slots of `GRASS.maxClumps` (config.ts).
 *
 * #97's parcels ({@link PARCEL_FRAME}): the hamlets' lots move, so the station's slots hold
 * another vending scheme and a storehouse more: Medium's calls go 1.46× → 1.49× (195 there) and
 * High's 1.9× → 1.92× (251 there; PLAN §6 changed with both), each its floor. The trees, now
 * filling the forests', orchards' and groves' parcels (and the mountain's woods round the
 * tunnels), are budgeted apart as the grass is: the checks take their triangles (the debug
 * handle's `renderInfo.treeTriangles`) out of the frame's too and hold them to
 * {@link TREE_TRIANGLES}, so the triangle factors stay the look's. Medium's grass goes to
 * 280 000 ({@link GRASS_TRIANGLES}).
 *
 * #99's block walls, hedges and shrine ({@link EDGES_FRAME}) are one mesh per middle slot: at the
 * station a draw for each of the two slots in view and one for each of the three in each cascade.
 * So Medium's calls go 1.49× → 1.5× (196 there) and High's 1.92× → 1.94× (253 there, where 1.93×
 * allows 252; PLAN §6 changed with both), each its floor.
 *
 * Raises foreseen now:
 * - calls: the planar reflection (the water child) is a second scene render;
 * - textures: Low's 1.25× leaves 3 more at the paddies (14 → 17); the physical sky (#52) keeps
 *   its three tables live (transmittance, multiple scattering, sky view), so Low has 16 of its 17
 *   at the paddies. #51's normal and ORM maps take none of it: Low draws no maps (config.ts,
 *   `normalMaps`);
 * - programs: the sky's three table passes stay compiled, so a sun or palette change redraws
 *   without a compile: with the surface material's (SURFACE_PROGRAMS) that is all of Low's 30
 *   (25 × 1.2), and the next program on Low raises its factor;
 * - render targets: none; the planar reflection's (the water child) is already in the room.
 */
export const BUDGET_FACTORS: Readonly<
  Record<QualityPreset, Readonly<Record<'calls' | 'triangles' | 'programs' | 'textures', number>> & { readonly renderTargets: number }>
> = {
  low: { calls: 1.15, triangles: 1.15, programs: 1.2, textures: 1.25, renderTargets: 0 },
  medium: { calls: 1.5, triangles: 2.3, programs: 2.08, textures: 2.84, renderTargets: 9 },
  high: { calls: 1.94, triangles: 3.55, programs: 2.16, textures: 3.25, renderTargets: 13 },
  ultra: { calls: 2, triangles: 4.05, programs: 2.16, textures: 3.34, renderTargets: 14 },
};

/** A preset's budget at a view: its factors of the pre-epic baseline there, rounded down. */
function budgetAt(preset: QualityPreset, view: ReferenceViewName): RenderBudget {
  const f = BUDGET_FACTORS[preset];
  const base = PRE_EPIC_BASELINE.counts[view];
  return {
    calls: Math.floor(base.calls * f.calls),
    triangles: Math.floor(base.triangles * f.triangles),
    programs: Math.floor(base.programs * f.programs),
    textures: Math.floor(base.textures * f.textures),
    renderTargets: f.renderTargets,
  };
}

/** Every preset's render budget at every reference view (CI checks them at 640×360). */
export const RENDER_BUDGETS: Readonly<Record<QualityPreset, Readonly<Record<ReferenceViewName, RenderBudget>>>> = Object.fromEntries(
  QUALITY_PRESET_NAMES.map((preset) => [
    preset,
    Object.fromEntries((Object.keys(REFERENCE_VIEWS) as ReferenceViewName[]).map((view) => [view, budgetAt(preset, view)])),
  ]),
) as Record<QualityPreset, Record<ReferenceViewName, RenderBudget>>;

/**
 * How many render targets each preset's frame draws into now (the smoke tests expect exactly
 * this): none on Low's direct path; on the others the HDR scene target, a shadow map per sun
 * cascade (#55: one on Medium, two on High and Ultra), GTAO's two (#57: the AO and its
 * denoise, at half resolution on Medium and High, full on Ultra), bloom's levels (#58: 4, 5 and
 * 6) and the shafts' two (#58, High and Ultra; not drawn into where the sun is out of their
 * reach, as at the interior close-up: e2e/views.ts allows for it). A pass that adds a target
 * updates it (and stays within {@link BUDGET_FACTORS}' render targets).
 */
export const EXPECTED_RENDER_TARGETS: Readonly<Record<QualityPreset, number>> = {
  low: 0,
  medium: 8,
  high: 12,
  ultra: 13,
};

/**
 * What GTAO (#57) adds to a frame of the HDR presets over the same frame with `?ao=0`, at every
 * view: its two full-screen triangles (the AO and its denoise; it re-renders no scene, so the
 * scene's draw calls are unchanged), its two targets, its two programs, and four textures (its
 * two targets' and its two noise tiles).
 */
export const GTAO_ADDS: Readonly<RenderMeasure> = {
  calls: 2,
  triangles: 2,
  programs: 2,
  textures: 4,
  renderTargets: 2,
};

/**
 * What bloom (#58) adds to a frame of the presets that have it over the same frame with
 * `?bloom=0`, at every view, for a chain of `levels`: its downsamples (the first thresholds the
 * scene) and its upsamples back to level 1 (none into level 0), each one full-screen triangle
 * into its own level (no scene re-render),
 * its two programs (the downsample and the upsample), and a target and its texture per level.
 */
export function bloomAdds(levels: number): RenderMeasure {
  return { calls: 2 * levels - 2, triangles: 2 * levels - 2, programs: 2, textures: levels, renderTargets: levels };
}

/**
 * What the sun shafts (#58) add to a frame where they draw: the mask and the radial blur, each a
 * full-screen triangle into its own target, with their two programs and the targets' textures.
 * Where the sun is out of their reach they draw nothing: no call and no target drawn into, while
 * the programs and textures stay (made at the preset switch, never at a sun move).
 */
export const SHAFTS_ADDS: Readonly<RenderMeasure> = {
  calls: 2,
  triangles: 2,
  programs: 2,
  textures: 2,
  renderTargets: 2,
};

/**
 * What #51's baked normal and ORM maps add to a frame of Medium, High and Ultra, at every view:
 * 3 programs (the mapped sun-lit surfaces with and without a colour map, each with and without
 * the sun's shadows, and the carriage's moquette and wood, lit by its own light and in the glass
 * reflection's lightless bake, less the variants they replace) and 2 textures (every surface's
 * normal and ORM layers, in the square tiles' array texture and the kawara atlas's). No draw,
 * no target: the same meshes draw with other programs.
 */
export const MAPS_ADDS: Readonly<RenderMeasure> = {
  calls: 0,
  triangles: 0,
  programs: 3,
  textures: 2,
  renderTargets: 0,
};

/**
 * Draw calls that running towards frame left (#92) raised, at 640×360 as CI measures them: the
 * line's mirror image puts one more caster in High's two cascades at the station (shadow draws
 * 103 → 104). Every other count at every view is as {@link GRASS_FRAME}'s `after` has it.
 */
export const LEFTWARD_CALLS: Readonly<Partial<Record<QualityPreset, Partial<Record<ReferenceViewName, number>>>>> = {
  high: { station: 248 },
};

/**
 * A frame of each preset with grass (#64) at every view, at main before it (b19ffe5, plus #54's sky light's 6 programs: a734559) and with it,
 * at 640×360 as CI measures them (the debug handle's `renderInfo`): its calls (one per middle
 * slot drawing grass), its triangles and its programs. Textures and render targets are
 * unchanged, and so are the shadow pass's calls (grass casts no shadow). Low draws no grass: its
 * frame is unchanged.
 */
export const GRASS_FRAME: Readonly<
  Record<'medium' | 'high' | 'ultra', Readonly<Record<'before' | 'after', Readonly<Record<ReferenceViewName, Pick<RenderMeasure, 'calls' | 'triangles' | 'programs'>>>>>>
> = {
  medium: {
    before: {
      paddies: { calls: 82, triangles: 26383, programs: 51 },
      village: { calls: 123, triangles: 66281, programs: 51 },
      station: { calls: 189, triangles: 65835, programs: 51 },
      coast: { calls: 85, triangles: 30503, programs: 51 },
      portal: { calls: 92, triangles: 34085, programs: 51 },
      interior: { calls: 78, triangles: 24747, programs: 51 },
    },
    after: {
      paddies: { calls: 83, triangles: 283639, programs: 52 },
      village: { calls: 124, triangles: 204089, programs: 52 },
      station: { calls: 191, triangles: 333831, programs: 52 },
      coast: { calls: 86, triangles: 48695, programs: 52 },
      portal: { calls: 92, triangles: 34085, programs: 52 },
      interior: { calls: 79, triangles: 282003, programs: 52 },
    },
  },
  high: {
    before: {
      paddies: { calls: 94, triangles: 30627, programs: 53 },
      village: { calls: 153, triangles: 87237, programs: 53 },
      station: { calls: 245, triangles: 95229, programs: 53 },
      coast: { calls: 96, triangles: 36295, programs: 53 },
      portal: { calls: 107, triangles: 44117, programs: 53 },
      interior: { calls: 87, triangles: 28605, programs: 53 },
    },
    after: {
      paddies: { calls: 95, triangles: 450819, programs: 54 },
      village: { calls: 154, triangles: 300909, programs: 54 },
      station: { calls: 247, triangles: 512709, programs: 54 },
      coast: { calls: 97, triangles: 54487, programs: 54 },
      portal: { calls: 108, triangles: 444005, programs: 54 },
      interior: { calls: 88, triangles: 448797, programs: 54 },
    },
  },
  ultra: {
    before: {
      paddies: { calls: 96, triangles: 30629, programs: 53 },
      village: { calls: 155, triangles: 87239, programs: 53 },
      station: { calls: 247, triangles: 95231, programs: 53 },
      coast: { calls: 98, triangles: 36297, programs: 53 },
      portal: { calls: 109, triangles: 44119, programs: 53 },
      interior: { calls: 89, triangles: 28607, programs: 53 },
    },
    after: {
      paddies: { calls: 99, triangles: 1450097, programs: 54 },
      village: { calls: 158, triangles: 1175711, programs: 54 },
      station: { calls: 249, triangles: 805619, programs: 54 },
      coast: { calls: 101, triangles: 122277, programs: 54 },
      portal: { calls: 110, triangles: 507379, programs: 54 },
      interior: { calls: 90, triangles: 490175, programs: 54 },
    },
  },
};

/**
 * The grass's own triangles (#64) each preset may draw at any reference view, apart from its
 * triangle factor: its worst view in {@link GRASS_FRAME} (after − before) or in
 * {@link PARCEL_FRAME} (`grassTriangles`), rounded up to 10 000 (Medium the paddies' and
 * interior's 271 800 with #97's levees, over #64's 270 000; High the paddies' and interior's
 * 420 192 at #64; Ultra the paddies' 1 419 468 at #64). Low draws no grass.
 */
export const GRASS_TRIANGLES: Readonly<Record<QualityPreset, number>> = { low: 0, medium: 280_000, high: 430_000, ultra: 1_420_000 };

/** A frame's counts with the grass's and the trees' triangles among them (the debug handle's `renderInfo`). */
type ParcelFrameCounts = Pick<RenderMeasure, 'calls' | 'triangles'> & { readonly grassTriangles: number };

/**
 * A frame of each preset at every view with #97's parcels (paddy blocks with levees, dry fields,
 * orchards, groves, forests and hamlets laid on the land use's parcels), at main before it
 * (59946f8) and with it, at 640×360 as CI measures them: calls, triangles, and the grass's and
 * the trees' triangles among them (`renderInfo.grassTriangles` and `treeTriangles`; main's
 * handle had no `treeTriangles`). Programs, textures and render targets are unchanged: the
 * levees draw in the ground's own mesh and material, the bamboo in an instanced mesh of the
 * trees' material, as the other tree kinds.
 * - Calls: the hamlets' lots and machines fall elsewhere, so another vending scheme and a
 *   storehouse stand in the station's two slots (with their outlines and shadows): 195 on
 *   Medium, over its 1.46× (191), and 251 on High, over its 1.9× (248), so their calls go to
 *   1.49× and 1.92× (each its floor; PLAN §6 changed with both). Ultra's 253 fits its 2× (262).
 * - Trees: forests, orchards and groves now fill their parcels in the forest's and the
 *   mountain's stretches (the mountain had none before), and an instanced slot's whole draw
 *   counts wherever any of it is in view, shadow passes included: at the portal the mountain's
 *   woods are 27 408 triangles on Low (the frame 51 320, over Low's 1.15× of 27 441). So the
 *   trees are budgeted apart, as the grass is: {@link TREE_TRIANGLES}.
 * - Grass: the levees' rows take Medium's paddies and interior to 271 800, over #64's 270 000
 *   ({@link GRASS_TRIANGLES}).
 */
export const PARCEL_FRAME: Readonly<
  Record<
    QualityPreset,
    {
      readonly before: Readonly<Record<ReferenceViewName, ParcelFrameCounts>>;
      readonly after: Readonly<Record<ReferenceViewName, ParcelFrameCounts & { readonly treeTriangles: number }>>;
    }
  >
> = {
  low: {
    before: {
      paddies: { calls: 60, triangles: 18926, grassTriangles: 0 },
      village: { calls: 89, triangles: 37806, grassTriangles: 0 },
      station: { calls: 126, triangles: 34516, grassTriangles: 0 },
      coast: { calls: 62, triangles: 20872, grassTriangles: 0 },
      portal: { calls: 69, triangles: 23950, grassTriangles: 0 },
      interior: { calls: 56, triangles: 16898, grassTriangles: 0 },
    },
    after: {
      paddies: { calls: 60, triangles: 19284, grassTriangles: 0, treeTriangles: 0 },
      village: { calls: 88, triangles: 34270, grassTriangles: 0, treeTriangles: 8112 },
      station: { calls: 129, triangles: 36960, grassTriangles: 0, treeTriangles: 7488 },
      coast: { calls: 62, triangles: 20850, grassTriangles: 0, treeTriangles: 0 },
      portal: { calls: 73, triangles: 51320, grassTriangles: 0, treeTriangles: 27408 },
      interior: { calls: 56, triangles: 17014, grassTriangles: 0, treeTriangles: 0 },
    },
  },
  medium: {
    before: {
      paddies: { calls: 82, triangles: 277695, grassTriangles: 250668 },
      village: { calls: 126, triangles: 189551, grassTriangles: 130824 },
      station: { calls: 189, triangles: 315641, grassTriangles: 258504 },
      coast: { calls: 82, triangles: 45017, grassTriangles: 18192 },
      portal: { calls: 94, triangles: 37991, grassTriangles: 0 },
      interior: { calls: 78, triangles: 275667, grassTriangles: 250668 },
    },
    after: {
      paddies: { calls: 82, triangles: 299185, grassTriangles: 271800, treeTriangles: 0 },
      village: { calls: 124, triangles: 188423, grassTriangles: 133776, treeTriangles: 18720 },
      station: { calls: 195, triangles: 342501, grassTriangles: 269328, treeTriangles: 29640 },
      coast: { calls: 82, triangles: 43243, grassTriangles: 16440, treeTriangles: 0 },
      portal: { calls: 104, triangles: 93369, grassTriangles: 0, treeTriangles: 55416 },
      interior: { calls: 78, triangles: 296915, grassTriangles: 271800, treeTriangles: 0 },
    },
  },
  high: {
    before: {
      paddies: { calls: 94, triangles: 399011, grassTriangles: 367740 },
      village: { calls: 154, triangles: 278667, grassTriangles: 203544 },
      station: { calls: 244, triangles: 484403, grassTriangles: 403452 },
      coast: { calls: 93, triangles: 50829, grassTriangles: 18192 },
      portal: { calls: 113, triangles: 436483, grassTriangles: 384492 },
      interior: { calls: 87, triangles: 396597, grassTriangles: 367740 },
    },
    after: {
      paddies: { calls: 94, triangles: 410649, grassTriangles: 379020, treeTriangles: 0 },
      village: { calls: 153, triangles: 277731, grassTriangles: 204888, treeTriangles: 26208 },
      station: { calls: 251, triangles: 521013, grassTriangles: 410424, treeTriangles: 51792 },
      coast: { calls: 93, triangles: 49055, grassTriangles: 16440, treeTriangles: 0 },
      portal: { calls: 127, triangles: 174317, grassTriangles: 39396, treeTriangles: 82968 },
      interior: { calls: 87, triangles: 407993, grassTriangles: 379020, treeTriangles: 0 },
    },
  },
  ultra: {
    before: {
      paddies: { calls: 98, triangles: 1439101, grassTriangles: 1407828 },
      village: { calls: 158, triangles: 1193897, grassTriangles: 1118772 },
      station: { calls: 246, triangles: 811897, grassTriangles: 730944 },
      coast: { calls: 97, triangles: 116255, grassTriangles: 83616 },
      portal: { calls: 115, triangles: 524277, grassTriangles: 472284 },
      interior: { calls: 89, triangles: 502199, grassTriangles: 473340 },
    },
    after: {
      paddies: { calls: 98, triangles: 1446347, grassTriangles: 1414716, treeTriangles: 0 },
      village: { calls: 157, triangles: 1122017, grassTriangles: 1049172, treeTriangles: 26208 },
      station: { calls: 253, triangles: 772355, grassTriangles: 661764, treeTriangles: 51792 },
      coast: { calls: 97, triangles: 654553, grassTriangles: 621936, treeTriangles: 0 },
      portal: { calls: 129, triangles: 236995, grassTriangles: 102072, treeTriangles: 82968 },
      interior: { calls: 89, triangles: 498247, grassTriangles: 469272, treeTriangles: 0 },
    },
  },
};

/**
 * A frame of each preset at the two views #98's hamlet changes (lanes, lots, yards and gardens,
 * houses facing their lane), at 640×360 as CI measures them; before it the frame was
 * {@link PARCEL_FRAME}'s `after` (4351937), which every other view still is, and programs,
 * textures and render targets are unchanged. Every count fits its budget as it was:
 * - Calls: fewer at both views on every preset. The hamlet's ground (lanes, yards, gardens) draws
 *   in the band's own ground mesh, where the village layer had a mesh of its own per slot.
 * - Grass: yards and gardens grow none, so the hamlets' is a fraction of what it was.
 * - Trees: fewer lots are without a house, so fewer hold garden trees.
 * The factors stay as #97 left them.
 */
export const HAMLET_FRAME: Readonly<
  Record<QualityPreset, Readonly<Record<'village' | 'station', ParcelFrameCounts & { readonly treeTriangles: number }>>>
> = {
  low: {
    village: { calls: 85, triangles: 33406, grassTriangles: 0, treeTriangles: 2652 },
    station: { calls: 127, triangles: 36630, grassTriangles: 0, treeTriangles: 2964 },
  },
  medium: {
    village: { calls: 122, triangles: 77707, grassTriangles: 29004, treeTriangles: 5616 },
    station: { calls: 191, triangles: 113801, grassTriangles: 58308, treeTriangles: 5928 },
  },
  high: {
    village: { calls: 152, triangles: 94379, grassTriangles: 29004, treeTriangles: 9828 },
    station: { calls: 245, triangles: 132923, grassTriangles: 58308, treeTriangles: 7488 },
  },
  ultra: {
    village: { calls: 156, triangles: 251497, grassTriangles: 186120, treeTriangles: 9828 },
    station: { calls: 247, triangles: 162457, grassTriangles: 87840, treeTriangles: 7488 },
  },
};

/**
 * A frame of each preset at the two views #99's hamlet boundaries change (block walls, hedges and
 * the shrine groves), at 640×360 as CI measures them; before it the frame was
 * {@link HAMLET_FRAME} (e1bcedd). Every other view, and the programs, textures and render targets
 * at both, are unchanged: a slot's walls, hedges, shrine gate and hall are one mesh, in the
 * foliage's surface on the kawara atlas.
 * - Calls: that mesh's draw per slot in view (2 at the station) and per cascade a slot falls in (3
 *   on Medium's one map, 6 on High's and Ultra's two): 191 → 196 on Medium, over its 1.49× (195),
 *   and 245 → 253 on High, over its 1.92× (251), so they go to 1.5× and 1.94×. The village's also
 *   hold the shrine's trees.
 * - Triangles, the trees' apart: 13 462 more at Low's village and 8 782 at its station, which
 *   leaves the station 672 under its 1.15×. Hedges are the most of them, so they are coarser the
 *   further out they run (config.ts, HAMLET_HEDGE_STEP).
 */
export const EDGES_FRAME: typeof HAMLET_FRAME = {
  low: {
    village: { calls: 88, triangles: 47180, grassTriangles: 0, treeTriangles: 2964 },
    station: { calls: 129, triangles: 45412, grassTriangles: 0, treeTriangles: 2964 },
  },
  medium: {
    village: { calls: 129, triangles: 106571, grassTriangles: 29004, treeTriangles: 7488 },
    station: { calls: 196, triangles: 134853, grassTriangles: 58308, treeTriangles: 5928 },
  },
  high: {
    village: { calls: 160, triangles: 130777, grassTriangles: 29004, treeTriangles: 10452 },
    station: { calls: 253, triangles: 166245, grassTriangles: 58308, treeTriangles: 7488 },
  },
  ultra: {
    village: { calls: 164, triangles: 303159, grassTriangles: 201384, treeTriangles: 10452 },
    station: { calls: 255, triangles: 195779, grassTriangles: 87840, treeTriangles: 7488 },
  },
};

/**
 * A frame of each preset at the two views #100's placement by rule changes (garden trees behind
 * the walls, machines and marker stones at corners), at 640×360 as CI measures them; before it
 * the frame was {@link EDGES_FRAME}. No factor is raised:
 * - Calls: the farm sheds and marker stones are copied into the mesh of a slot's walls and
 *   hedges, and no slot in view gains a kind it had not. Which slots' machines and trees the
 *   camera and the cascades reach moves them by 2 at most: 127, 194, 254 and 256 at the station.
 * - Triangles, the trees' apart: within 200 either way at both views.
 * - Trees: gardens hold more, which is nearly all of the added triangles, in the trees' own
 *   allowance ({@link TREE_TRIANGLES}, still the portal's).
 * Elsewhere only the paddies change: a marker stone or shed drawn far off (2 triangles more), and
 * Ultra's grass there loses 540 triangles to the verge plots.
 */
export const PLACEMENT_FRAME: typeof HAMLET_FRAME = {
  low: {
    village: { calls: 88, triangles: 55570, grassTriangles: 0, treeTriangles: 11388 },
    station: { calls: 127, triangles: 54904, grassTriangles: 0, treeTriangles: 12636 },
  },
  medium: {
    village: { calls: 128, triangles: 127443, grassTriangles: 29004, treeTriangles: 28548 },
    station: { calls: 194, triangles: 172345, grassTriangles: 58308, treeTriangles: 43680 },
  },
  high: {
    village: { calls: 160, triangles: 165805, grassTriangles: 29004, treeTriangles: 45708 },
    station: { calls: 254, triangles: 233211, grassTriangles: 58308, treeTriangles: 74724 },
  },
  ultra: {
    village: { calls: 164, triangles: 338187, grassTriangles: 201384, treeTriangles: 45708 },
    station: { calls: 256, triangles: 262745, grassTriangles: 87840, treeTriangles: 74724 },
  },
};

/**
 * The trees' own triangles (#97: forests, orchards, groves and the hamlets' garden trees, every
 * pass's) each preset may draw at any reference view, apart from its triangle factor: its worst
 * view in {@link PARCEL_FRAME} (`treeTriangles`), rounded up to 10 000 (the portal's on every
 * preset: Low 27 408, Medium 55 416, High and Ultra 82 968, the shadow cascades redrawing them).
 */
export const TREE_TRIANGLES: Readonly<Record<QualityPreset, number>> = { low: 30_000, medium: 60_000, high: 90_000, ultra: 90_000 };

/** How many middle slots' grass a view can hold at most (Ultra's grass cap: that many slots of `maxClumps`). */
export const GRASS_SLOTS_IN_VIEW = 3;

/** #64's limits on High at the paddies: triangles, and grass's draw calls per middle slot. */
export const GRASS_HIGH_PADDIES_TRIANGLES = 1_500_000;
export const GRASS_CALLS_PER_SLOT = 6;

/**
 * What the sky's image-based light (#54) adds to a frame of Medium, High and Ultra over main
 * with #51's maps, #60's cloud layers and #58's post (b19ffe5), at each view: 6 programs and 4
 * textures (see BUDGET_FACTORS). No draw and no target of the frame's: it captures and filters only when the
 * sun or the palette changes, into targets of its own (SKY_LIGHT_RENDER_TARGETS).
 */
export const SKY_LIGHT_ADDS: Readonly<Record<ReferenceViewName, Pick<RenderMeasure, 'programs' | 'textures'>>> = {
  paddies: { programs: 6, textures: 4 },
  village: { programs: 6, textures: 4 },
  station: { programs: 6, textures: 4 },
  coast: { programs: 6, textures: 4 },
  portal: { programs: 6, textures: 4 },
  interior: { programs: 6, textures: 4 },
};

/**
 * Medium's counts at main before the maps (07e17e8, #57's GTAO merged), the frame the maps add to:
 * 40 programs at every view, and its textures.
 */
export const MEDIUM_BEFORE_MAPS: Readonly<Record<ReferenceViewName, Pick<RenderMeasure, 'programs' | 'textures'>>> = {
  paddies: { programs: 40, textures: 25 },
  village: { programs: 40, textures: 27 },
  station: { programs: 40, textures: 27 },
  coast: { programs: 40, textures: 25 },
  portal: { programs: 40, textures: 25 },
  interior: { programs: 40, textures: 23 },
};

/**
 * The textures the lit cloud layers (#60) change on Medium and up, against main with the maps
 * (04d0ff8): one array texture per layer, all three live at every view, where the cumulus had a
 * texture per shape, uploaded as its clouds were first drawn (4 outside, 2 at the interior).
 */
export const CLOUD_LAYERS_TEXTURES: Readonly<Record<ReferenceViewName, number>> = {
  paddies: -1,
  village: -1,
  station: -1,
  coast: -1,
  portal: -1,
  interior: 1,
};

/**
 * The programs the surface material (#50) and its baked maps (#51) add over the toon material
 * they replaced: the live programs after one frame (the debug handle's `renderInfo`), the same
 * at every reference view, on main before #50 (7f470bc) and with both, at 640×360 as CI
 * measures them.
 *
 * Material parameters are uniforms, so the surface rows add programs only through their
 * defines (src/materials.ts, surfaceDefines): `combinations` is how many distinct sets of
 * them the table holds on each preset, the default (none) among them: the default, the stepped
 * highlight (stainless), and where the preset draws them (config.ts, `normalMaps`) the baked
 * normal and ORM maps (#51; a tile projected by position, concrete's and asphalt's, is the
 * same variant, by a uniform). The preset's own defines (the sky's environment specular, the
 * sun's shadows) replace a variant rather than adding one. Each set beyond the default adds at most a program per kind
 * of mesh it draws (instanced or not) and per output it draws to: on Low the carriage draws to
 * the screen (tone mapped) and into the glass reflection's bake (a linear target), so the
 * stepped variant adds two; on the HDR presets both are the linear target. Low draws no maps
 * (config.ts, `normalMaps`), so its count is #50's; on the HDR presets the maps add three to
 * #50's 21 (see BUDGET_FACTORS). src/budgets.test.ts holds the added
 * programs to (the preset's combinations − 1) × 2 × its outputs, so map defines leaking onto
 * Low would not fit.
 */
export const SURFACE_PROGRAMS: {
  readonly combinations: Readonly<Record<QualityPreset, number>>;
  readonly outputs: Readonly<Record<QualityPreset, number>>;
  readonly before: Readonly<Record<QualityPreset, number>>;
  readonly after: Readonly<Record<QualityPreset, number>>;
} = {
  combinations: { low: 2, medium: 3, high: 3, ultra: 3 },
  outputs: { low: 2, medium: 1, high: 1, ultra: 1 },
  before: { low: 25, medium: 20, high: 20, ultra: 20 },
  after: { low: 27, medium: 24, high: 24, ultra: 24 },
};

/**
 * The startup bake's budget (PLAN §6, "Baked once": 500 ms of CPU or less on the CI runner), and
 * the share of it #51's normal and ORM maps may add (200 ms), baked when a preset first draws
 * them (never on Low). The times are wall clock, read from the page (the debug handle's
 * `bakeTimes`). The timing job's bake trend (e2e/bake-times.trend.ts) measures the median of
 * several loads against both budgets (the maps' own, and the painting and the maps together
 * against the startup's) and gives a within/over verdict for each, never gating, as the
 * frame-time trend. e2e/look.spec.ts reports one load's times, annotates the maps' over their
 * budget, holds Low's painting to the startup's, and holds the maps only to
 * {@link BAKE_WALL_CLOCK_SLACK} times theirs.
 */
export const STARTUP_BAKE_BUDGET_MS = 500;
export const MAP_BAKE_BUDGET_MS = 200;

/**
 * How far over its budget one load's map bake may run in the suite before it fails. One
 * wall-clock sample on a shared runner is not a budget check: a loaded CI runner baked the maps
 * in 300–415 ms (#89), up to about 2× MAP_BAKE_BUDGET_MS, where a typical CI run takes 215–240 ms.
 * 3× still catches a bake gone badly wrong (several times the work it does now).
 */
export const BAKE_WALL_CLOCK_SLACK = 3;

/** The counts over their budget, one line each (empty when every count is within it). */
export function budgetOverruns(measured: RenderMeasure, budget: RenderBudget): string[] {
  return (Object.keys(budget) as (keyof RenderBudget)[])
    .filter((key) => measured[key] > budget[key])
    .map((key) => `${key}: ${measured[key]} > budget ${budget[key]}`);
}

/**
 * Low's frame-time budget (PLAN §6): its p90 at most this times the pre-epic baseline's p90 at
 * the same view, at 1280×720. Shared runners are too noisy to gate on (PR #41's medians), so
 * e2e-tools' dispatched timing job only reports it (e2e/frame-times.trend.ts), against
 * {@link CI_TREND_REFERENCE} as well as the baseline.
 */
export const LOW_P90_BUDGET_FACTOR = 1.25;

/**
 * The frame-time trend's reference on CI's runner: Low at main's rendering (bf67c2c, which draws
 * Low exactly as the pre-epic baseline did: LOW_PATH_CANDIDATES.direct), measured by
 * e2e/frame-times.trend.ts in e2e-tools' timing job (then CI's; run 48314315692): 1280×720,
 * 10 s per view after 2 s of warm-up. #46's baseline was measured on another machine, and a
 * shared runner is slower (up to +38% at p50 at the station), so the trend's verdict compares
 * a run's p90 with this reference's p90, from the same kind of runner; the ratio to #46's p90
 * (PLAN §6's Low budget) is reported beside it. Refresh it from a timing run when the runner
 * image changes, never to absorb a look change's cost.
 */
export const CI_TREND_REFERENCE: Readonly<Record<ReferenceViewName, FrameTimes>> = {
  paddies: { p10: 138.7, p50: 141.5, p90: 180.4, samples: 67 },
  village: { p10: 174.7, p50: 177.6, p90: 192.8, samples: 56 },
  station: { p10: 194.3, p50: 196.7, p90: 202.2, samples: 51 },
  coast: { p10: 158.6, p50: 161.3, p90: 165.2, samples: 62 },
  portal: { p10: 178.1, p50: 179.5, p90: 183.8, samples: 56 },
  interior: { p10: 128.8, p50: 129.9, p90: 133.3, samples: 76 },
};

/** The p-th percentile (0–100) of samples, interpolated linearly between the nearest ranks. */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return Number.NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (Math.min(Math.max(p, 0), 100) / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const a = sorted[lo] ?? Number.NaN;
  const b = sorted[hi] ?? Number.NaN;
  return a + (b - a) * (rank - lo);
}

/** Frame-time samples (ms) as {@link FrameTimes}, rounded to 0.1 ms. */
export function frameTimes(samples: readonly number[]): FrameTimes {
  const round = (v: number): number => Math.round(v * 10) / 10;
  return {
    p10: round(percentile(samples, 10)),
    p50: round(percentile(samples, 50)),
    p90: round(percentile(samples, 90)),
    samples: samples.length,
  };
}

/**
 * The render targets the sky's image-based light (#54; src/render/light/ibl.ts) keeps on each
 * preset, besides those a frame draws into ({@link EXPECTED_RENDER_TARGETS}): on Medium and up
 * the capture cube (its face the preset's `pmremSize`), the PMREM, three's PMREMGenerator's copy
 * of the cube it filters from, and the 9 × 1 SH target (SKY_LIGHT_GPU_TARGETS); none on Low,
 * whose SH is projected on the CPU. They are drawn only at startup and when the sun or the
 * palette moves, never in a steady frame, so no frame's count includes them. Their textures are
 * among each preset's live textures.
 */
export const SKY_LIGHT_RENDER_TARGETS: Readonly<Record<QualityPreset, number>> = {
  low: 0,
  medium: 4,
  high: 4,
  ultra: 4,
};
