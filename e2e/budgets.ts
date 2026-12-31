// Render budgets (docs/PLAN.md §6, "Quality presets and budgets").
//
// #46 records the pre-epic baseline here, before any rendering change of the look overhaul
// (#44): main at 455947c, which renders exactly as the Phase 2 sign-off (8f513e6). #48 turns it
// into the per-preset budget checks (RENDER_BUDGETS, checked by e2e/screens.spec.ts at Low and
// e2e/visualPresets.spec.ts at Medium, High and Ultra); #71 signs the presets off against it.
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

import { REFERENCE_SEED, REFERENCE_VIEWS, type ReferenceView, type ReferenceViewName } from '../src/referenceViews';
import { QUALITY_PRESET_NAMES, type QualityPreset } from '../src/render/quality';

// The views themselves live in src/, where `?measure` times them too.
export { REFERENCE_SEED, REFERENCE_VIEWS, type ReferenceView, type ReferenceViewName };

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

/** The views there were from #46 on. The records of what the older changes cost cover these; the platform across the loop (`facing`) came with #168. */
export type FirstViewName = Exclude<ReferenceViewName, 'facing'>;

/** The view whose frame times a view is held to: its own, or the station's for the other station, which was never timed on the older machines. */
export const timesHeldTo = (view: ReferenceViewName): FirstViewName => (view === 'facing' ? 'station' : view);

export interface Measurement {
  readonly frameMs: Readonly<Record<FirstViewName, FrameTimes>>;
  readonly counts: Readonly<Record<FirstViewName, RenderCounts>>;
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
 * The pre-epic baseline's counts at every reference view. `facing` was read when it became one
 * (#168), from the same commit (455947c, built again with its `renderer.info` on the handle, which
 * reads the station's counts exactly as above): a roofed platform beside the train stood there then.
 */
export const BASELINE_COUNTS: Readonly<Record<ReferenceViewName, RenderCounts>> = {
  ...PRE_EPIC_BASELINE.counts,
  facing: { calls: 123, triangles: 35460, programs: 25, textures: 16, geometries: 68 },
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
 * number of render targets. Calls follow PLAN §6 (Low 1.15×, Medium 2×, High and Ultra
 * 3×). Shadow passes redraw their casters, which adds calls and triangles, and the baked
 * maps (normals, ORM, the PMREM, the grading LUT, shadow maps) add textures. The grass's and the
 * trees' triangles are apart: {@link GRASS_TRIANGLES} and {@link TREE_TRIANGLES}. Render
 * targets: none on Low (no shadows, no post), and on the HDR presets one per pass of PLAN §6's
 * table, GTAO counted as its two (#57, the AO and its denoise), bloom as its levels and the
 * shafts as their two (#58, the mask and the blur): the HDR target, the shadow map per cascade,
 * GTAO's two, bloom's levels, the shafts' two and one that nothing draws into: it was kept for a
 * planar reflection, which was decided against (#63). Medium: 1 + 1 + 2 + 4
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
 * layer of the maps' array texture) and no target. That takes:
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
 * The place (#96–#100: lanes, tracks and ditches, parcels, hamlets, walls and hedges, placed
 * trees and props; {@link PLACE_FRAME}) adds draws and triangles, no program, texture or target.
 * With it:
 * - calls: from Medium up the station holds the most, 194 on Medium (its lots' houses, machines
 *   and storehouse, and a mesh of walls and hedges per slot, in each cascade too), 254 on High
 *   and 256 on Ultra. So Medium's go 1.46× → 1.49× (195) and High's 1.9× → 1.94× (254; PLAN §6
 *   changed with both), and Ultra's 2× comes down to 1.96× (256), each its floor. Low's 1.15× is
 *   PLAN §6's, above every view's (73 at the portal, its baseline's 73, is the nearest);
 * - triangles: the trees fill the forests', orchards' and groves' parcels, the mountain's woods
 *   round the tunnels among them, so they are budgeted apart as the grass is: the checks take
 *   the debug handle's `renderInfo.treeTriangles` out of the frame's too. The room the triangle
 *   factors held for grass and foliage is then not needed: the rest of the frame is at most
 *   1.13× on Low (its 1.15× stays), 1.88× on Medium and 2.68× on High and Ultra, all at the
 *   station, so Medium's factor comes down 2.3× → 1.9×, High's 3.55× → 2.7× and Ultra's 4.05× →
 *   2.7×: rounded up to 0.1.
 *
 * The depth edges (#56, Medium and up) are a variant of the final pass: no draw, program,
 * texture or target more. The large objects' inverted hulls (houses and
 * vending machines, the station, the portal, the sea wall) are not drawn where they are:
 * at the station 32 draws and 7 260 triangles fewer, at the village 12 and 5 288, at the others 4 or 5.
 * So the calls come down, each to its floor: Medium 1.49× → 1.36× (99, now at the portal), High
 * 1.94× → 1.7× (222, at the station; PLAN §6 changed with both) and Ultra 1.96× → 1.71× (224). And
 * the triangles, at the station: Medium 1.9× → 1.7× and High and Ultra 2.7× → 2.5×. Low has no
 * post: it keeps every hull, and its counts.
 *
 * The near band (#67: the poles' fittings, the wires, the fence and the crossings) adds no program,
 * texture or target. It takes 4 programs away from Medium up ({@link NEAR_BAND_PROGRAMS}): the
 * wires draw with the hulls' program, and the crossings, the sea wall, the hamlets' edges and the
 * stations are drawn as one instance each, so with the instanced programs that were there. So
 * programs: Medium 2.08× → 1.92× (48) and High and Ultra 2.16× → 2× (50), each at its floor. Low
 * keeps its 30.
 *
 * The houses (#68: each of its own form, finishes and fittings) add no program, texture or target.
 * A slot's houses are one mesh, its fittings a second draw over the same buffers, where each type
 * of house was a pool: at the station 6 calls fewer on Low and Medium and 11 on High and Ultra.
 * The sides turned from the line aren't built and few parts cast, so High and Ultra draw about 3 800
 * triangles fewer there, and their factor goes 2.5× → 2.4×; Medium's and Low's stay.
 *
 * Room for draw calls (the owner's decision, after #56): from Medium up the calls' limits are no
 * longer the least that holds the frame, but 2× on Medium and 3× on High and Ultra (262 and 393 at
 * the station, which drew 162, 222 and 224 then), so that the detail children needn't give up props for
 * a few draws. They stand: with the draws High makes today, far under its limit, it rides at 60 fps on an Apple
 * M4 without a late frame (#71, 2026-12-31). Low's stays, and so do the other
 * counts' limits. A change that adds draws still says how many, here and in {@link PLACE_FRAME}.
 *
 * The leaf cards (#65, Medium and up) draw a slot's trees, trunks and all, in one instanced draw
 * where each kind of tree took one, in the scene and in each shadow cascade. They add
 * two: the cards', and the depth variant that cuts their shadows to the leaves.
 * No texture (the leaf clusters are layers of the maps' array texture, as the gusts are) and no
 * target. So programs at every view: Medium 48 → 50, over its 1.92× (48), so 1.92× → 2× (50), and
 * High and Ultra 50 → 52, over their 2× (50), so 2× → 2.08× (52), each at its floor. Low
 * draws its trees solid, in the surface material it has: its programs stay 30. The trees' own
 * triangles are in {@link TREE_TRIANGLES}.
 *
 * The grade (#59; {@link GRADE_LUT_ADDS}) adds its LUT, one texture, to every preset with a final
 * pass, at every view. The interior has the fewest baseline textures (12), so it is the tightest:
 * Medium 2.84× → 2.92× (35), High 3.25× → 3.34× (40) and Ultra 3.34× → 3.42× (41), each at its
 * floor. Low grades in its materials, and adds nothing.
 *
 * The first frame (#42) uploads every surface's texture, where the station's atlas and board and the
 * poles' wood grain waited to be drawn. The ride's most is the same, the village's that draws all
 * three, but now every view has it: 15 on Low, 37 on Medium, 42 on High and 43 on Ultra, so up to
 * two more ({@link FIRST_FRAME_TEXTURES}). The interior has the fewest baseline textures (12): Medium
 * 2.92× → 3.09× (37), High 3.34× → 3.5× (42) and Ultra 3.42× → 3.59× (43), each at its floor, and Low
 * takes all of its 15 there.
 *
 * The carriage's own light (#66) adds no draw, program, texture or target: its materials share fewer
 * shader variants (stainless steps its highlight by a uniform, and every part takes vertex colours),
 * 1 program fewer from Medium up ({@link CARRIAGE_PROGRAMS}) and 2 on Low (28 of its 30). So
 * programs: Medium 2× → 1.96× (49) and High and Ultra 2.08× → 2.04× (51), each at its floor.
 *
 * The painted sky (#134; {@link PAINTED_SKY_ADDS}) draws every cloud in view at once, from one
 * texture, where Medium and up had three layers of them, and paints its table without the physical
 * sky's transmittance and multiple scattering. So it takes 2 programs and 2 textures off Low, 2 and
 * 4 off the others, and 2 calls (3 at the interior; on Low 1 there). A cloud is a strip bent round
 * the sky and trimmed to its shape, 48 triangles where a card had 2: 508 to 640 more at every
 * view but the interior, which has fewer. So the limits come down: programs Medium 1.96× → 1.88× (47),
 * High and Ultra 2.04× → 1.96× (49), and Low 1.2× → 1.08× (27, which the surface material's record
 * holds, {@link SURFACE_PROGRAMS}; it has 26); textures, for the interior's 12, Medium 3.09× → 2.75×
 * (33), High 3.5× → 3.17× (38), Ultra 3.59× → 3.25× (39) and Low 1.25× → 1.09× (13), each but Low's
 * programs at its floor.
 *
 * The painted trees (#136) take the leaf cards' place: {@link TREE_PROGRAMS} and
 * {@link TREE_TEXTURES}, on Low too (its cards and the brush). So programs: Low 1.08× → 1.12× (28),
 * Medium 1.88× → 1.92× (48) and High and Ultra 1.96× → 2× (50); and textures, tightest at the
 * interior: Low 1.09× → 1.25× (15), Medium 2.75× → 2.92× (35), High 3.17× → 3.34× (40) and Ultra
 * 3.25× → 3.42× (41), each at its floor and none above what it was before the painted sky.
 *
 * The tunnel's hill (#149) is drawn only where it is in view, where every slot near one drew it, in
 * each cascade too. The station's frame has 8 640 triangles fewer on Medium and 12 960 on High
 * and Ultra, so the triangles come down: Medium 1.7× → 1.6× (the village's), High and Ultra 2.4× → 2.1×.
 *
 * The rain (#190) has two programs of its own, the drops on the window and the streaks outside, made with
 * the first frame on every preset whatever the weather, so that the first drop makes none. So programs at every
 * view: Low 28 → 30, Medium 48 → 50 and High and Ultra 50 → 52, and the factors, each at its floor: Low 1.12×
 * → 1.2× (30), Medium 1.92× → 2× (50) and High and Ultra 2× → 2.08× (52), none above what it was before the
 * painted sky. What it draws while it rains has an allowance of its own ({@link RAIN_TRIANGLES}).
 *
 * The hedges' bodies (#222) are plain under their leaves, which are trees' cards, so the station's frame has 5 622
 * triangles fewer on High and Ultra, what stands in the yards among them: 2.1× → 1.9×.
 *
 * The lighter start (#316) takes programs away and changes no picture ({@link START_PROGRAMS}). Low 30 → 21, Medium 50 → 35
 * and High and Ultra 52 → 37 at every view, so Low 1.2× → 0.84× (21), Medium 2× → 1.4× (35) and High and Ultra
 * 2.08× → 1.48× (37), each at its floor.
 *
 * Raises foreseen now:
 * - textures: a new one has no room on any preset at the interior. #51's normal and ORM maps take
 *   none on Low, which draws no maps (config.ts, `normalMaps`);
 * - programs: no preset has one to spare. The sky's one table pass stays compiled, so a
 *   sun or palette change redraws without a compile;
 * - render targets: none; the HDR presets have one to spare.
 */
export const BUDGET_FACTORS: Readonly<
  Record<QualityPreset, Readonly<Record<'calls' | 'triangles' | 'programs' | 'textures', number>> & { readonly renderTargets: number }>
> = {
  low: { calls: 1.15, triangles: 1.15, programs: 0.84, textures: 1.25, renderTargets: 0 },
  medium: { calls: 2, triangles: 1.6, programs: 1.4, textures: 2.92, renderTargets: 9 },
  high: { calls: 3, triangles: 1.9, programs: 1.48, textures: 3.34, renderTargets: 13 },
  ultra: { calls: 3, triangles: 1.9, programs: 1.48, textures: 3.42, renderTargets: 14 },
};

/**
 * What the platform across the loop (`facing`, #168) may draw over its triangle factor, from Medium
 * up: the least 500 that holds {@link PLACE_FRAME}'s `after`. The village round that station has more
 * houses in view than the first station's, and has grown more since the baseline: main before #168,
 * with a roofed platform there, drew 59 482 triangles on Medium, 81 514 on High and 81 516 on Ultra
 * without the grass's and the trees' (40 452 on Low), over the factors already (56 736 and 74 466),
 * where no test looked. The platform across the loop with its waiting hut adds 400 on Medium and
 * 478 on High and Ultra (282 on Low, whose 40 734 stay within its factor's 40 779). The verge (#196) has fewer
 * fence posts in the sun's shadow maps, so High and Ultra draw 1 844 fewer there: 8 000 → 6 000.
 * With the hedges' plain bodies (#222) it draws 1 328 fewer on Medium, 3 500 → 2 000, and 3 736 on High and Ultra, whose
 * factor came down from 2.1× to 1.9×: 6 000 → 9 500 over it, and 3 592 lower in all.
 */
export const FACING_TRIANGLES: Readonly<Record<QualityPreset, number>> = { low: 0, medium: 2_000, high: 9_500, ultra: 9_500 };

/**
 * A frame with another train before the window (#177), at the view where one can be met (`facing`; none stands there on
 * the ride): the triangles without it and with it at its most, its cars' coupling a little past the middle (its front
 * MEETING_WORST_M behind it), less the grass's and the trees', at 640×360 at the golden hour; and what it adds by
 * night, with its own lamps' light. It adds 3 draws on Low, 4 on Medium and 5 on High and Ultra (the sun's cascades
 * draw it too), two more by night, and no program, texture or target.
 */
export const MEETING_FRAME: Readonly<Record<QualityPreset, { readonly without: number; readonly with: number; readonly byNight: number }>> = {
  low: { without: 40_264, with: 41_896, byNight: 1_664 },
  medium: { without: 58_606, with: 60_366, byNight: 1_792 },
  high: { without: 76_412, with: 78_300, byNight: 1_920 },
  ultra: { without: 76_414, with: 78_302, byNight: 1_920 },
};
export const MEETING_WORST_M = -16;

/**
 * What a frame with another train before the window may draw over its view's triangles (#177): the least hundred that
 * holds it. For those few seconds alone: the views' own limits stay as they are.
 */
export const MEETING_TRIANGLES: Readonly<Record<QualityPreset, number>> = { low: 1_700, medium: 1_800, high: 2_000, ultra: 2_000 };

/**
 * A frame in the rain (#190), at the view with the most of it to draw (`village`, by night, whose lamps lie in streaks on the wet roads):
 * the triangles it adds, at 640×360. It is two draws, the drops on the window and the streaks outside, and no program, texture or target
 * more: their two programs are made with the first frame's, whatever the weather. Clear, dry weather draws neither.
 */
export const RAIN_FRAME: Readonly<Record<QualityPreset, number>> = { low: 3_854, medium: 6_404, high: 7_764, ultra: 8_784 };
/** What a frame in the rain may draw over its view's triangles (#190): the least thousand that holds it. The views' own limits stay as they are. */
export const RAIN_TRIANGLES: Readonly<Record<QualityPreset, number>> = { low: 4_000, medium: 7_000, high: 8_000, ultra: 9_000 };

/** A preset's budget at a view: its factors of the pre-epic baseline there, rounded down, and what {@link FACING_TRIANGLES} allows. */
function budgetAt(preset: QualityPreset, view: ReferenceViewName): RenderBudget {
  const f = BUDGET_FACTORS[preset];
  const base = BASELINE_COUNTS[view];
  return {
    calls: Math.floor(base.calls * f.calls),
    triangles: Math.floor(base.triangles * f.triangles) + (view === 'facing' ? FACING_TRIANGLES[preset] : 0),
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
 * denoise, at half resolution), bloom's levels (#58: 4, 5 and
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
 * What #59's colour grade adds to a frame of Medium, High and Ultra, at every view: its LUT, the 3D
 * texture the final pass reads. No program (the final pass's own variant), draw or target. Low
 * grades in its materials' own programs, and adds nothing.
 */
export const GRADE_LUT_ADDS: Readonly<RenderMeasure> = {
  calls: 0,
  triangles: 0,
  programs: 0,
  textures: 1,
  renderTargets: 0,
};

/** What the grass (#64) adds to a frame's programs on Medium and up: its one material. */
export const GRASS_PROGRAMS = 1;
/** What the rain (#190) adds to every preset's programs, whatever the weather: the drops' on the window and the streaks' outside. */
export const RAIN_PROGRAMS = 2;
/** What the painted trees (#136) add to a frame's programs on Medium and up: the cards', their shadow pass's and the brush that paints their pictures. */
export const TREE_PROGRAMS = 3;
/** And to its textures, on every preset: the pictures, and the clumps they are stamped from. */
export const TREE_TEXTURES = 2;

/**
 * What the lighter start (#316) takes off every view's programs. What stands once is drawn as one instance, in its material's
 * instanced program (render/surface.ts, createSingle): the far plain, the carriage's panels and stainless, and every hull
 * and wire that was not. That is 3, and 5 on Low, whose glass reflection had two of them again in its own output. And from Medium up
 * the sky light's capture and the reflection are drawn under the scene's lights, so in the scene's programs
 * (render/light/drawAlone.ts): the second variants of the dome, the clouds and the carriage's six materials go, 8 more.
 * And whether a surface has tints, and a map, is a uniform (createSurfaceMaterial): 4 more on every preset.
 */
export const START_PROGRAMS: Readonly<Record<QualityPreset, number>> = { low: -9, medium: -15, high: -15, ultra: -15 };

/**
 * What painting the trees' pictures (#136) may take on the CI runner (ms; SwiftShader), measured by
 * e2e/tree-paint.trend.ts: before the first frame, and the longest step after it. The GPU does it, so
 * it is no part of the startup bake's 500 ms of CPU, but for the lists' own (counted there).
 */
export const TREE_PAINT_BUDGET_MS = { beforeFirstFrame: { low: 200, high: 300 }, laterStep: 50 } as const;

/** A frame's counts in {@link PLACE_FRAME}: `triangles` holds the grass's and the trees' too. */
export type PlaceCounts = Pick<RenderMeasure, 'calls' | 'triangles' | 'programs' | 'textures'> & {
  readonly grassTriangles: number;
  readonly treeTriangles: number;
};

/**
 * What the place (epic #94, PLAN §9) cost: a frame of each preset at every view, before it (main
 * before #96, 2a4a898) and with it (b970c9c), at 640×360 as CI measures them (the debug handle's
 * `renderInfo`). Render targets are unchanged ({@link EXPECTED_RENDER_TARGETS}). The older
 * handle has no `treeTriangles`: `before`'s were read by building 2a4a898 with this handle's
 * counter (the triangles drawn by meshes named `trees-<kind>`, as both name them), and its other
 * counts are the same with and without it.
 *
 * `after` is what the budgets hold now: src/budgets.test.ts checks it against
 * {@link BUDGET_FACTORS} and the grass's and the trees' allowances, and that none of
 * those is higher than it needs (but Low's factors, PLAN §6's own, and the calls' from Medium up,
 * which have room on purpose). A later change that moves a count updates `after` and says so
 * here, so the budgets are checked against one record: since b970c9c, the depth edges (#56) took
 * the large objects' hulls out of Medium's, High's and Ultra's calls and triangles, the
 * water's shading (#62) thinned the paddies' rice, so that the water shows between its rows (the
 * grass's triangles at the paddies and the interior close-up, from Medium up). The station's
 * one mesh (#69) took 33 calls off Low at the station, 39 off Medium and 60 off High and Ultra,
 * and a texture off each; its fittings added 588 to 640 triangles there. The near band
 * (#67) added its poles' fittings: at most 3 calls at any view, with up to 4 808 triangles fewer
 * (84 and 96 more at Low's village and station), and 4 programs fewer from Medium up. The masses and
 * leaf cards (#65) changed the trees' triangles, took draws from the portal, added one to the
 * village on Low and Medium, and two programs from Medium up. The
 * houses (#68) changed the village and the station alone: 2 to 11 calls fewer, and at most 6 940
 * triangles more (Medium's village). And the grade's LUT added a texture to each preset from Medium
 * up (#59, {@link GRADE_LUT_ADDS}). And since #42 every view holds every texture of the ride
 * ({@link FIRST_FRAME_TEXTURES}). The carriage's own light (#66) took 542 triangles and a
 * program off every view (two programs on Low), and no draw or texture more. The rice in rows and
 * the levees' slopes (#126) changed the paddies and the interior close-up alone: the grass's
 * triangles there are 2 to 7% fewer from Medium up, and the ground's at most 324 more. The farmland
 * between the hamlets (#127) put a farmstead's trees at the paddies' edge: 2 calls more on Low and
 * Medium and 4 on High and Ultra, 668 to 1 208 triangles besides the grass's, and the field it
 * shortened has 4 to 7% less grass on High and Ultra. The coast has 12 triangles more, the
 * interior close-up at most a call and 276. The painted sky (#134) took 2 programs, 2 to 4 textures
 * and up to 3 calls, and added up to 640 triangles. The painted trees (#136) took at least
 * three quarters of the trees' triangles where trees stand and gave the ridges their crowns, which are
 * counted with them, at every view; they added 2 textures, 2 programs on Low and 1 from Medium up, and up to 9 calls.
 * The carriage's sash bar, window reveal and strap handles (#131) took 140 triangles at every view,
 * and the tunnel lamps' round pools 110 more at the portal. The woods on the tunnel's hill (#149)
 * added 1 682 of the trees' triangles at the portal on Low, 3 412 on Medium and 5 058 on High and
 * Ultra; the hill is no longer drawn out of view, which took up to 2 calls and 4 158 triangles on
 * Low, 4 and 8 640 on Medium and 6 and 12 960 on High and Ultra; and Low's trees have four
 * triangles a card for two, cut to their outlines. The platform across a passing loop (#168) changes no
 * view there was; `facing` is its own, a view since then, so without a `before`. The rain (#190) added its two programs
 * at every view, and nothing else in clear weather.
 * The stone wing walls (#194) and the bushes behind them add at most 834 triangles at the portal besides the grass's,
 * and the grass that creeps in under the woods near it 67 392 of the grass's on Ultra.
 * The railway's verge (#196) grows its plants as trees of a kind, up to 2 470 of the trees' triangles more (1 984 on Low),
 * and has fewer fences, and those without rails: besides them at most 252 triangles more (Low's station) and up to 10 872 fewer, and
 * -4 to 8 draws (one at most on Low; the most at the coast on High and Ultra, whose bushes cast). It adds no program, and the fence's
 * wood grain, which only it had, takes a texture off every view.
 * The rivers and the woods (#197) come to these views only by a wood's edge: up to 330 of the trees' triangles more, at the portal, for
 * its ferns, and up to 1 372 fewer elsewhere, with up to 3 fewer draws. They add no program, texture or target, and move no limit.
 * The yards and hedges (#222): the hedges' leaves and what grows in the gardens are up to 7 456 of the trees' triangles more
 * on Low (the village), 7 600 on Medium and 10 144 on High and Ultra, within the allowances there were; what stands in the
 * yards and the hedges' bodies, together, 182 to 5 622 fewer at the village, the station and `facing`. No draw, program, texture or target.
 * The farm tracks' poles, the groves and the far villages (#302) are not in `after`, which is from before them. By one measure
 * before and after them they add 3 to 5 draws at the paddies and the interior close-up and none elsewhere; besides the grass and the trees at most
 * 2 918 triangles on Low and 4 096 from Medium up, both there; up to 118 of the trees'; and of the grass's, between the tracks' ruts, up
 * to 15 360 on High (the portal) and 77 076 on Ultra (the paddies), and none on Medium, whose allowance the paddies fill. No program,
 * texture or target, and every limit is as it was. At dusk the lamps' pools and halos come on top, which on Low would have gone over: the
 * empty draw calls of rivers and coasts that are not there, some thirty a frame, went instead (render/watersideMaterial.ts, setDrawn).
 * The lighter start (#316) took 9 programs off Low and 15 off the others at every view ({@link START_PROGRAMS}), and nothing else.
 */
export const PLACE_FRAME: Readonly<Record<QualityPreset, { readonly before: Readonly<Record<FirstViewName, PlaceCounts>>; readonly after: Readonly<Record<ReferenceViewName, PlaceCounts>> }>> = {
  low: {
    before: {
      paddies: { calls: 61, triangles: 18258, grassTriangles: 0, treeTriangles: 0, programs: 30, textures: 13 },
      village: { calls: 88, triangles: 42344, grassTriangles: 0, treeTriangles: 14508, programs: 30, textures: 15 },
      station: { calls: 127, triangles: 37518, grassTriangles: 0, treeTriangles: 9516, programs: 30, textures: 15 },
      coast: { calls: 64, triangles: 20710, grassTriangles: 0, treeTriangles: 0, programs: 30, textures: 13 },
      portal: { calls: 69, triangles: 23884, grassTriangles: 0, treeTriangles: 0, programs: 30, textures: 13 },
      interior: { calls: 57, triangles: 16622, grassTriangles: 0, treeTriangles: 0, programs: 30, textures: 13 },
    },
    after: {
      paddies: { calls: 64, triangles: 18340, grassTriangles: 0, treeTriangles: 2992, programs: 21, textures: 14 },
      village: { calls: 88, triangles: 54382, grassTriangles: 0, treeTriangles: 9600, programs: 21, textures: 14 },
      station: { calls: 89, triangles: 44054, grassTriangles: 0, treeTriangles: 6184, programs: 21, textures: 14 },
      coast: { calls: 66, triangles: 18298, grassTriangles: 0, treeTriangles: 1504, programs: 21, textures: 14 },
      portal: { calls: 72, triangles: 25604, grassTriangles: 0, treeTriangles: 4656, programs: 21, textures: 14 },
      interior: { calls: 57, triangles: 13552, grassTriangles: 0, treeTriangles: 1484, programs: 21, textures: 14 },
      facing: { calls: 87, triangles: 46212, grassTriangles: 0, treeTriangles: 5948, programs: 21, textures: 14 },
    },
  },
  medium: {
    before: {
      paddies: { calls: 83, triangles: 283615, grassTriangles: 257256, treeTriangles: 0, programs: 52, textures: 34 },
      village: { calls: 125, triangles: 204789, grassTriangles: 137808, treeTriangles: 29016, programs: 52, textures: 36 },
      station: { calls: 191, triangles: 331263, grassTriangles: 267996, treeTriangles: 22464, programs: 52, textures: 36 },
      coast: { calls: 84, triangles: 44855, grassTriangles: 18192, treeTriangles: 0, programs: 52, textures: 34 },
      portal: { calls: 94, triangles: 37925, grassTriangles: 0, treeTriangles: 0, programs: 52, textures: 34 },
      interior: { calls: 79, triangles: 281979, grassTriangles: 257256, treeTriangles: 0, programs: 52, textures: 34 },
    },
    after: {
      paddies: { calls: 78, triangles: 212309, grassTriangles: 189996, treeTriangles: 6312, programs: 35, textures: 34 },
      village: { calls: 117, triangles: 106421, grassTriangles: 29004, treeTriangles: 13014, programs: 35, textures: 34 },
      station: { calls: 119, triangles: 123904, grassTriangles: 58308, treeTriangles: 11164, programs: 35, textures: 34 },
      coast: { calls: 81, triangles: 36895, grassTriangles: 16440, treeTriangles: 2380, programs: 35, textures: 34 },
      portal: { calls: 93, triangles: 39921, grassTriangles: 0, treeTriangles: 13470, programs: 35, textures: 34 },
      interior: { calls: 71, triangles: 206173, grassTriangles: 189996, treeTriangles: 3456, programs: 35, textures: 34 },
      facing: { calls: 117, triangles: 130276, grassTriangles: 60876, treeTriangles: 10794, programs: 35, textures: 34 },
    },
  },
  high: {
    before: {
      paddies: { calls: 95, triangles: 450795, grassTriangles: 420192, treeTriangles: 0, programs: 54, textures: 39 },
      village: { calls: 153, triangles: 299377, grassTriangles: 213672, treeTriangles: 38532, programs: 54, textures: 41 },
      station: { calls: 248, triangles: 507939, grassTriangles: 417480, treeTriangles: 35412, programs: 54, textures: 41 },
      coast: { calls: 95, triangles: 50667, grassTriangles: 18192, treeTriangles: 0, programs: 54, textures: 39 },
      portal: { calls: 113, triangles: 451813, grassTriangles: 399888, treeTriangles: 0, programs: 54, textures: 39 },
      interior: { calls: 88, triangles: 448773, grassTriangles: 420192, treeTriangles: 0, programs: 54, textures: 39 },
    },
    after: {
      paddies: { calls: 93, triangles: 286319, grassTriangles: 262212, treeTriangles: 7344, programs: 37, textures: 39 },
      village: { calls: 142, triangles: 121016, grassTriangles: 29004, treeTriangles: 16216, programs: 37, textures: 39 },
      station: { calls: 151, triangles: 144856, grassTriangles: 58308, treeTriangles: 16652, programs: 37, textures: 39 },
      coast: { calls: 93, triangles: 39093, grassTriangles: 16440, treeTriangles: 2982, programs: 37, textures: 39 },
      portal: { calls: 113, triangles: 133589, grassTriangles: 81636, treeTriangles: 17750, programs: 37, textures: 39 },
      interior: { calls: 79, triangles: 279149, grassTriangles: 262212, treeTriangles: 3966, programs: 37, textures: 39 },
      facing: { calls: 148, triangles: 156388, grassTriangles: 63612, treeTriangles: 16364, programs: 37, textures: 39 },
    },
  },
  ultra: {
    before: {
      paddies: { calls: 99, triangles: 1450073, grassTriangles: 1419468, treeTriangles: 0, programs: 54, textures: 40 },
      village: { calls: 157, triangles: 1174179, grassTriangles: 1088472, treeTriangles: 38532, programs: 54, textures: 42 },
      station: { calls: 250, triangles: 800849, grassTriangles: 710388, treeTriangles: 35412, programs: 54, textures: 42 },
      coast: { calls: 99, triangles: 118457, grassTriangles: 85980, treeTriangles: 0, programs: 54, textures: 40 },
      portal: { calls: 115, triangles: 515187, grassTriangles: 463260, treeTriangles: 0, programs: 54, textures: 40 },
      interior: { calls: 90, triangles: 490151, grassTriangles: 461568, treeTriangles: 0, programs: 54, textures: 40 },
    },
    after: {
      paddies: { calls: 97, triangles: 1342237, grassTriangles: 1318128, treeTriangles: 7344, programs: 37, textures: 40 },
      village: { calls: 146, triangles: 293398, grassTriangles: 201384, treeTriangles: 16216, programs: 37, textures: 40 },
      station: { calls: 153, triangles: 174390, grassTriangles: 87840, treeTriangles: 16652, programs: 37, textures: 40 },
      coast: { calls: 97, triangles: 648539, grassTriangles: 625884, treeTriangles: 2982, programs: 37, textures: 40 },
      portal: { calls: 115, triangles: 221419, grassTriangles: 169464, treeTriangles: 17750, programs: 37, textures: 40 },
      interior: { calls: 81, triangles: 424507, grassTriangles: 407568, treeTriangles: 3966, programs: 37, textures: 40 },
      facing: { calls: 150, triangles: 188142, grassTriangles: 95364, treeTriangles: 16364, programs: 37, textures: 40 },
    },
  },
};

/**
 * The grass's own triangles (#64) each preset may draw at any reference view, apart from its
 * triangle factor: its worst view in {@link PLACE_FRAME}'s `after`, rounded up to 10 000 (the
 * paddies' on every preset: Medium 189 996, High 262 212, Ultra 1 318 128). Low draws no grass.
 * Before the farmland (#127) shortened a field there High's was 290 000 and Ultra's 1 370 000.
 * Before the rice stood in rows (#126) Medium's was 200 000 and Ultra's 1 410 000.
 * Before the place they were 270 000, 430 000 and 1 420 000, and before the water's shading (#62)
 * 280 000, 380 000 and 1 420 000.
 */
export const GRASS_TRIANGLES: Readonly<Record<QualityPreset, number>> = { low: 0, medium: 190_000, high: 270_000, ultra: 1_320_000 };

/**
 * The trees' own triangles (#97: forests, orchards, groves, shrines, verges, the hamlets' garden
 * trees and, since #136, the ridges' crowns and, since #149, the woods on the tunnels' hills; every pass's) each preset may draw at any reference
 * view, apart from its triangle factor: its worst view in {@link PLACE_FRAME}'s `after`, rounded
 * up to 10 000. The woods on the tunnel's hill (#149) took Medium's worst, the portal, from 8 990 to
 * 12 402, so its allowance from 10 000 to 20 000. The leaf cards (#65) had 30 000, 50 000, 70 000
 * and 90 000.
 */
export const TREE_TRIANGLES: Readonly<Record<QualityPreset, number>> = { low: 10_000, medium: 20_000, high: 20_000, ultra: 20_000 };

/**
 * The trees' own triangles in the middle of a forest, where every slot in view is woods: more than
 * at any reference view, so {@link TREE_TRIANGLES} doesn't speak for it. Seed 7 at 7050 m, rounded
 * up to 10 000: Low 5 016 (2 740 before its cards were cut to their outlines, #149) and High 17 226, where the leaf cards (#65) drew 59 586 and 134 940.
 * e2e/villages.spec.ts holds them.
 */
export const FOREST_TREE_TRIANGLES: Readonly<Record<'low' | 'high', number>> = { low: 10_000, high: 20_000 };

/** How many middle slots' grass a view can hold at most (Ultra's grass cap: that many slots of `maxClumps`). */
export const GRASS_SLOTS_IN_VIEW = 3;

/** #64's limits on High at the paddies: triangles, and grass's draw calls per middle slot. */
export const GRASS_HIGH_PADDIES_TRIANGLES = 1_500_000;
export const GRASS_CALLS_PER_SLOT = 6;

/**
 * What the sky's image-based light (#54) adds to a frame of Medium, High and Ultra over main
 * with #51's maps, #60's cloud layers and #58's post (b19ffe5), at each view: 6 programs and 4
 * textures (see BUDGET_FACTORS). No draw and no target of the frame's: it captures and filters only when the
 * sun or the palette changes or the clouds have drifted on, into targets of its own (SKY_LIGHT_RENDER_TARGETS).
 */
export const SKY_LIGHT_ADDS: Readonly<Record<FirstViewName, Pick<RenderMeasure, 'programs' | 'textures'>>> = {
  paddies: { programs: 6, textures: 4 },
  village: { programs: 6, textures: 4 },
  station: { programs: 6, textures: 4 },
  coast: { programs: 6, textures: 4 },
  portal: { programs: 6, textures: 4 },
  interior: { programs: 6, textures: 4 },
};

/** The programs the near band (#67) changes on Medium and up, at every view (see BUDGET_FACTORS). */
export const NEAR_BAND_PROGRAMS = -4;

/** The programs the carriage's own light (#66) changes on Medium and up, at every view (see BUDGET_FACTORS). */
export const CARRIAGE_PROGRAMS = -1;

/**
 * Medium's counts at main before the maps (07e17e8, #57's GTAO merged), the frame the maps add to:
 * 40 programs at every view, and its textures.
 */
export const MEDIUM_BEFORE_MAPS: Readonly<Record<FirstViewName, Pick<RenderMeasure, 'programs' | 'textures'>>> = {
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
export const CLOUD_LAYERS_TEXTURES: Readonly<Record<FirstViewName, number>> = {
  paddies: -1,
  village: -1,
  station: -1,
  coast: -1,
  portal: -1,
  interior: 1,
};

/**
 * What the painted sky (#134) changes on Medium and up, at every view: the physical sky's
 * transmittance and multiple scattering tables are gone, a pass and a texture each, and so are two
 * of the three cloud layers' textures (see BUDGET_FACTORS).
 */
export const PAINTED_SKY_ADDS: Readonly<Pick<RenderMeasure, 'programs' | 'textures'>> = { programs: -2, textures: -4 };

/**
 * The textures the first frame's upload of every surface's texture (#42) adds to a view on every
 * preset: the station's atlas and its board, where no station is in the pools. (The station itself
 * gains the poles' wood grain, which it had when the counts it is added to were taken.)
 */
export const FIRST_FRAME_TEXTURES: Readonly<Record<FirstViewName, number>> = {
  paddies: 2,
  village: 0,
  station: 0,
  coast: 2,
  portal: 2,
  interior: 2,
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
 * Low would not fit. Since #66 the carriage steps its highlight by a uniform, so no frame draws the
 * stepped variant any more.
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
 * in 300–415 ms (#89), up to about 2× MAP_BAKE_BUDGET_MS, where a typical CI run then took 215–240 ms
 * (and 110–135 ms since #122). 3× still catches a bake gone badly wrong.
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
export const CI_TREND_REFERENCE: Readonly<Record<FirstViewName, FrameTimes>> = {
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
