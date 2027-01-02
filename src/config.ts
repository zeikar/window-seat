// Tunable values, one flat list of exported constants. Units are in the names or comments.

// Renderer
/** Upper bound on the device pixel ratio the renderer draws at. */
export const DPR_CAP = 2;
/**
 * The most pixels a frame is drawn at (3200 × 1800): in a larger window every preset's pixel ratio
 * comes down to it, but never below 1. On an iMac M4 (#212) a full 5K screen's 3840 × 2160 on High
 * fell to 30 fps, and Ultra's 5120 × 2880 to 10. Medium holds 60 at this size; High can still take longer
 * than a frame there, and is for faster GPUs.
 */
export const MAX_DRAWN_PIXELS = 3200 * 1800;
export const CAMERA_FOV_DEG = 50;
/**
 * The widest the view opens, as width / height: a little more than a browser's window filling a 32:9
 * monitor, its bars taken off (about 4:1). In a still wider window the picture is as wide and
 * loses its top and bottom, about the horizon. The carriage is built out to this
 * (render/Carriage.ts, WIDE_HALF_LENGTH).
 */
export const VIEW_WIDEST = 4.2;
export const CAMERA_NEAR_M = 0.1;
/** Far plane (m): beyond the sky dome, which holds the clouds beyond the farthest ridges. */
export const CAMERA_FAR_M = 8000;

// Render pipeline (#46; render/post/) and quality presets (#47; render/quality.ts).
/**
 * The quality presets (PLAN §6, "Quality presets and budgets"): one entry per preset, with
 * one flag or size per feature, so each feature reads only its own entry.
 *
 * - `renderPath`: how frames reach the screen. `hdr` draws the scene into a linear half-float
 *   target, then one final pass to the canvas; `direct` draws straight to the canvas with its
 *   MSAA and no post (every material tone maps and encodes sRGB itself). Low is `direct`: on
 *   SwiftShader `hdr` cost about 24% over the pre-epic baseline, more than the 8% PLAN §6
 *   allows it (e2e/budgets.ts, LOW_PATH_CANDIDATES).
 * - `dprCap`: the render scale. A preset draws at min(devicePixelRatio, dprCap, DPR_CAP) ×
 *   the CSS size, less in a window too large for that (MAX_DRAWN_PIXELS), with no separate scale factor.
 * - `msaaSamples`: MSAA samples of the HDR scene target. Low's 4 are the canvas's on `direct`
 *   (the browser's default, 4 on SwiftShader) and its target's where `?pipeline=hdr` forces
 *   that path (#46's candidate).
 * - `shadows`: sun shadow cascades (0 for none), their map size (px) and reach (m), and soft PCF.
 * - `pmremSize`: the face size (px) of the cube the sky is captured into for its PMREM (the
 *   surfaces' environment specular) and its SH (their sky light), refreshed only when the sun or
 *   the palette changes (render/light/ibl.ts); 0 for none: the SH projected on the CPU, and the
 *   environment specular as `envSpecular` says. The PMREM is filtered at the same size.
 * - `envSpecular`: surfaces reflect the sky in their environment specular (#50): its PMREM
 *   where the preset has one, else the analytic sky. Off on Low, where SwiftShader's ALU is the
 *   frame's cost: the term reflects the sky light (the SH) at the normal instead
 *   (render/surface.ts).
 * - `normalMaps`: surfaces bend their normals by their baked normal maps and take their
 *   occlusion and roughness from their baked ORM maps (#51). Off on Low: on SwiftShader the two
 *   extra filtered fetches and the derivative frame per fragment cost about 21% of the frame
 *   (geometric mean over the reference views; 50% at the interior close-up, where the seat
 *   fills the view), against the 4% #51 allows, so Low keeps the row's flat values.
 * - `depthEdges`: ink lines from the depth (render/post/edges.ts), in place of the large objects'
 *   inverted hulls; poles, the carriage and other thin things keep theirs.
 * - `gtao`: ambient occlusion's resolution (fraction of the frame; 0 for off) and directions:
 *   three's GTAOPass `samples`, which its shader spreads over 3 slice directions, ceil(n / 3)
 *   steps each way along every one (render/post/gtao.ts).
 * - `bloom`: the bloom chain's levels (0 for off), from half the frame's resolution down, each
 *   half the one before (render/post/bloom.ts).
 * - `shafts`: sun shafts' resolution (fraction of the frame; 0 for off) and the taps of their
 *   radial blur (render/post/shafts.ts).
 * - `grade`: the grading LUT, vignette and chromatic aberration in the final pass.
 * - `water`: sizes meant for a planar reflection, which was decided against (#63, PLAN §6). Nothing
 *   draws by them: no preset renders the scene a second time for its water.
 * - `grass`: instanced grass and rice out to `rangeM` (0 for the shader rows), and denser.
 * - `trees`: alpha-card crowns with wind (else crown-normal lumps), and denser foliage; the shares drawn of
 *   the woods on a tunnel's hill (`hill`: near, far) and of the small plants along a river and on a
 *   cutting's slope, and of the brush farther in under a bright mixed wood (`banks`; WOOD_RANKS, `spare`).
 * - `posters`: how wide (texels) each advertisement in the carriage is printed: a little over what it covers of
 *   a 1920 px window at the preset's `dprCap`.
 */
export const QUALITY_PRESETS = {
  low: {
    renderPath: 'direct',
    dprCap: 1,
    msaaSamples: 4,
    shadows: { cascades: 0, mapSize: 0, distanceM: 0, softPcf: false },
    pmremSize: 0,
    envSpecular: false,
    normalMaps: false,
    depthEdges: false,
    gtao: { resolution: 0, directions: 0 },
    bloom: { levels: 0 },
    shafts: { resolution: 0, taps: 0 },
    grade: { lut: false, vignette: false, chromaticAberration: false },
    water: { reflection: 0, reflects: 'none' },
    grass: { rangeM: 0, dense: false },
    trees: { twoCards: false, nearTexels: 0, farTexels: 256, ridgeRows: 1, hill: [0.3, 0.2], banks: 0.28, wayside: 0.42 },
    posters: { texels: 240 },
  },
  medium: {
    renderPath: 'hdr',
    dprCap: 1.25,
    msaaSamples: 2,
    shadows: { cascades: 1, mapSize: 2048, distanceM: 60, softPcf: false },
    pmremSize: 64,
    envSpecular: true,
    normalMaps: true,
    depthEdges: true,
    gtao: { resolution: 0.5, directions: 8 },
    bloom: { levels: 4 },
    shafts: { resolution: 0, taps: 0 },
    grade: { lut: true, vignette: true, chromaticAberration: false },
    water: { reflection: 0.25, reflects: 'far' },
    grass: { rangeM: 50, dense: false },
    trees: { twoCards: true, nearTexels: 384, farTexels: 256, ridgeRows: 8, hill: [1, 1], banks: 1, wayside: 1 },
    posters: { texels: 336 },
  },
  high: {
    renderPath: 'hdr',
    dprCap: 1.5,
    msaaSamples: 4,
    shadows: { cascades: 2, mapSize: 2048, distanceM: 150, softPcf: false },
    pmremSize: 128,
    envSpecular: true,
    normalMaps: true,
    depthEdges: true,
    gtao: { resolution: 0.5, directions: 12 },
    bloom: { levels: 5 },
    shafts: { resolution: 0.25, taps: 32 },
    grade: { lut: true, vignette: true, chromaticAberration: false },
    water: { reflection: 0.5, reflects: 'middle' },
    grass: { rangeM: 100, dense: false },
    trees: { twoCards: true, nearTexels: 384, farTexels: 256, ridgeRows: 8, hill: [1, 1], banks: 1, wayside: 1 },
    posters: { texels: 432 },
  },
  ultra: {
    renderPath: 'hdr',
    dprCap: 2,
    msaaSamples: 4,
    shadows: { cascades: 2, mapSize: 4096, distanceM: 150, softPcf: true },
    pmremSize: 256,
    envSpecular: true,
    normalMaps: true,
    depthEdges: true,
    gtao: { resolution: 0.5, directions: 16 },
    bloom: { levels: 6 },
    shafts: { resolution: 0.25, taps: 48 },
    grade: { lut: true, vignette: true, chromaticAberration: true },
    water: { reflection: 0.5, reflects: 'vegetation' },
    grass: { rangeM: 150, dense: true },
    trees: { twoCards: true, nearTexels: 384, farTexels: 256, ridgeRows: 8, hill: [1, 1], banks: 1, wayside: 1 },
    posters: { texels: 576 },
  },
} as const;
/**
 * GTAO (#57; render/post/gtao.ts): ambient occlusion from the HDR target's depth alone (normals
 * reconstructed from it, no scene re-render), on the presets whose `gtao.resolution` is above 0.
 * - `radiusM`: the world-space reach (m) of the horizon search; `thicknessM`: a sample more
 *   than this (m) in front of or behind the pixel is no occluder, so the carriage's near frame
 *   never occludes the view beyond it (nor the view the frame).
 * - `distanceExponent`, `distanceFallOff`, `scale`: three's GTAO material parameters (the steps'
 *   spacing, the far steps' weight, and the AO's exponent).
 * - `denoise`: three's Poisson denoise over the AO: its samples, rings, radius (px of the AO
 *   target) and the luma and depth weights (no normal weight: adaptGtaoShader weighs a
 *   neighbour by the pixel's own normal, so three's normalPhi does nothing).
 */
export const GTAO = {
  radiusM: 0.7,
  thicknessM: 0.5,
  distanceExponent: 2,
  distanceFallOff: 1,
  scale: 1.25,
  denoise: { samples: 8, rings: 2, radius: 6, lumaPhi: 10, depthPhi: 2 },
} as const;
/**
 * The AO is composited (FinalPass) only nearer than this (m of view depth), fading out over the
 * last AO_FADE_M: the sky, the far ridges and the far band are left exactly as drawn.
 */
export const AO_MAX_DISTANCE_M = 150;
export const AO_FADE_M = 30;
/** The dev and e2e URL parameter that turns ambient occlusion off on every preset (`?ao=0`), to compare and measure. */
export const AO_PARAM = 'ao';
/**
 * Bloom (#58; render/post/bloom.ts), on the presets whose `bloom.levels` is above 0: what is
 * brighter than the threshold, in the exposure-scaled HDR image, spread by a dual-filter chain.
 * - `threshold`: the brightness (the brightest channel × exposure) where bloom is at full
 *   strength's slope. It sits well above the brightest lit albedo (about 1.18 on the reference
 *   views: the ad posters under the interior light; the sky by the window stays under 1), so
 *   only the sun's disc, its glints and anything as bright bloom, and the image never floods.
 * - `knee`: the soft knee's half-width either side of the threshold: from threshold − knee
 *   (1.25, still above every lit surface) bloom fades in smoothly, never at a hard edge.
 * - `clamp`: a tap brighter than this counts as this, so a sub-pixel glint cannot spread a
 *   frame-wide flash (the sun's disc is up to about 120).
 * Its strength is the palette's (`bloomStrength`).
 */
export const BLOOM = { threshold: 1.5, knee: 0.25, clamp: 64 } as const;
/** The dev and e2e URL parameter that turns bloom off on every preset (`?bloom=0`), to compare and measure. */
export const BLOOM_PARAM = 'bloom';
/**
 * Sun shafts (#58; render/post/shafts.ts), on the presets whose `shafts.resolution` is above 0:
 * the sky by the sun, masked by depth (the sky is never written, so it sits at the far plane),
 * blurred radially from the sun's place on screen, even off it.
 * - `fadeStartDeg`, `marginDeg`: how far beyond the frame's edge (degrees) the sun can be. Up
 *   to `fadeStartDeg` the shafts are at full strength; they fade out to none at `marginDeg`, and
 *   beyond it (or with the sun behind the camera, the carriage wall's side) they are not drawn.
 *   The default sun is about 20° beyond the right edge: half strength.
 * - `inFrame`: their share of that strength with the sun in frame, where bloom spreads its
 *   glow and the shafts' blurred sky would wash over the view; it rises to full over the first
 *   `fadeStartDeg` beyond the edge.
 * - `horizonFadeDeg`: they fade in over the sun's first degrees above the horizon, and are not
 *   drawn with the sun on or below it.
 * - `focus`: the mask keeps the sky by the sun, weighted by cos(angle to the sun) to this
 *   power: the glow round the sun, not the whole sky.
 * - `density`: the share of the way to the sun the blur marches from each pixel; `decay`: each
 *   tap's weight over the one before. Each pixel takes the mean light along its march, over the
 *   taps outside the carriage, fading out where fewer than `minTaps` (of weight) were.
 * - `clamp`: the brightest a mask tap's channel counts for after exposure (as BLOOM's threshold
 *   reads it), so the sun's disc (about 100) in frame lets through as much light as the bright
 *   sky round it, not a hundred times more, which would flood the view.
 * - `carriageDepthM`: view depth (m) nearer than which a pixel is the carriage (the window wall
 *   is CAMERA_ACROSS_AISLE + CARRIAGE_WALL_LATERAL = 2.6 m from the eye; outside, only a
 *   platform's nearest metre is nearer than this): it neither occludes the shafts (it is in front
 *   of the air they are in) nor takes them.
 * Its strength is the palette's (`shaftStrength`).
 */
export const SHAFTS = {
  fadeStartDeg: 10,
  marginDeg: 30,
  inFrame: 0.4,
  horizonFadeDeg: 2,
  focus: 8,
  density: 0.9,
  decay: 0.97,
  minTaps: 4,
  clamp: 1.5,
  carriageDepthM: 3.5,
} as const;
/** The dev and e2e URL parameter that turns the sun shafts off on every preset (`?shafts=0`), to compare and measure. */
export const SHAFTS_PARAM = 'shafts';
/**
 * The lens, in the final pass (#58; the preset's `grade`):
 * - `vignette`: how far the corners darken (0–1) and where it starts (the distance from the
 *   centre, as a share of the half-diagonal), on Medium and up;
 * - `aberration`: how far (px of the frame at its corners) red and blue part, outward and
 *   inward, nothing at the centre, on Ultra.
 *
 * No film grain: a pattern changing over a still carriage reads as a flickering screen (#212).
 */
export const LENS = {
  vignette: { strength: 0.22, start: 0.45 },
  aberration: { px: 1.5 },
} as const;
/**
 * Sun shadows (#55; render/light/Sun.ts). A preset's `shadows` sets its cascades, their map size
 * and reach; with two (High, Ultra), the first covers the view out to this depth (m: the
 * carriage and the near band) and the second the middle band beyond it.
 */
export const SUN_SHADOW_SPLIT_M = 25;
/**
 * Where receivers stand, in metres below and above the ground datum: the river valleys' beds
 * below it, the tallest cedars above. A cascade's box holds the view's slice between these.
 */
export const SUN_SHADOW_RECEIVERS_BELOW_M = 6;
export const SUN_SHADOW_RECEIVERS_ABOVE_M = 20;
/**
 * The tallest caster above the ground datum (m): a tunnel's hill at its highest peak. A
 * cascade's box reaches this far up towards the sun, so a caster outside the view still
 * shadows what is in it (at 12° a 55 m hill's shadow runs about 260 m).
 */
export const SUN_SHADOW_CASTERS_ABOVE_M = 60;
/**
 * The least elevation (deg) the shadows are cast from. A sun at or under the horizon would light the feet
 * of hedges and walls from below, under all that stands before them.
 */
export const SUN_SHADOW_LEAST_ELEVATION_DEG = 3;
/** Room (m) round a cascade's box for the carriage's sway (0.3° of roll is 0.8 m at 150 m). */
export const SUN_SHADOW_FIT_MARGIN_M = 1;
/**
 * As the sun moves in steps below `stepDeg` (the passing day), the texel grid turns about a point of the
 * ground this far out from the eye (m), in cascade 0, in a single one and in cascade 1: there it stays
 * still, or every edge would jump by part of a texel in every step.
 */
export const SUN_SHADOW_TURN = { stepDeg: 0.5, aboutM: [6, 12, 30] } as const;
/**
 * Normal-offset bias: a receiver looks up its shadow this many of its cascade's texels out
 * along its normal. At the 12° sun the ground's depth changes by about 4.7 texels across one
 * texel of the map; raised by 1.5 texels, a ground point sits 1.5 / sin 12° ≈ 7 texels nearer
 * the sun than the ground under it, so the ground never shadows itself (no acne), while a
 * shadow moves by under a texel and its caster's foot keeps it (no peter-panning).
 */
export const SUN_SHADOW_NORMAL_BIAS_TEXELS = 1.5;
/** A constant depth bias, in texels of the cascade, towards the sun. */
export const SUN_SHADOW_DEPTH_BIAS_TEXELS = 0.5;
/** Soft PCF's Vogel-disk radius (texels) on the presets with `softPcf` (Ultra, 4096 px maps). */
export const SUN_SHADOW_SOFT_RADIUS_TEXELS = 2;
/**
 * The last share of a preset's shadow reach over which the cast shadows fade out to lit, by
 * view depth: Medium's from 51 m to 60 m, High's and Ultra's from 127.5 m to 150 m. Without it,
 * a shadow ends where its cascade's box does, on a hard straight line along the track.
 */
export const SUN_SHADOW_FADE_FRACTION = 0.15;
/** The URL parameter that picks the preset at load (`?quality=low|medium|high|ultra|auto`). */
export const QUALITY_PARAM = 'quality';
/** The `localStorage` key the rider's quality choice persists under. */
export const QUALITY_STORAGE_KEY = 'window-seat.quality';
/**
 * The `localStorage` key of auto's record (render/quality.ts, AutoRecord): the preset a step
 * decided on GPU timer samples settled on, the preset auto last stepped down from (the
 * ceiling), and when. The next visit's `auto` starts there instead of on Medium. The choice
 * itself stays `auto`. The 2 is the rule it was kept under (#317): the records of the first, under
 * the bare key, may hold a rider on Low by the GPU timer's over-reading alone, and are never read.
 */
export const QUALITY_AUTO_STORAGE_KEY = 'window-seat.quality.auto.2';
/** Auto's record is ignored once it is older than this (ms): 7 days. */
export const QUALITY_AUTO_RECORD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Auto quality (#49; render/autoQuality.ts): the p90 GPU frame time (ms) over which a preset is
 * stepped down from where its frames come late as well (PLAN §6, "Quality preset selection"). It is
 * no gate of the preset's (#326): High rides at 60 fps over it on an Apple M4. Low has none: it is the
 * floor auto never steps below.
 */
export const AUTO_QUALITY_GPU_BUDGET_MS = { medium: 10, high: 10, ultra: 8 } as const;
/**
 * The timer alone is no ground to step down (#317): some GPUs' over-read (Apple's count overlapping
 * work twice, and slow their clock under the fps cap). The frames must come late as well: of the
 * slots the display allows (the cap's, or its refresh period where longer), more than this share
 * goes by without a frame in AUTO_QUALITY_OVERLOAD_MS. Under 57 fps at 60 Hz: 18 ms frames leave 7%
 * of them empty, which the mean's AUTO_QUALITY_RAF_SLOW would miss, 20 ms ones 17%.
 */
export const AUTO_QUALITY_LATE_SHARE = 0.05;
/**
 * And in every one of this many equal parts of that time more than the smaller share below: a stall,
 * or a second of shaders compiling, does not reach them all. One late frame does in half a second at
 * 60 Hz (3.3%), and the cap's uneven drawing at 75 Hz does not (2.7%).
 */
export const AUTO_QUALITY_LATE_PARTS = 4;
export const AUTO_QUALITY_LATE_PART_SHARE = 0.03;
/**
 * That judges an overload as it comes. Where the timer reads over its budget all along, though the
 * frames were in time, or where the load comes and goes with the scenery, no one stretch tells: auto
 * counts late parts instead, and steps down once they come to AUTO_QUALITY_OVERLOAD_MS in all. A part
 * with more than AUTO_QUALITY_LATE_SHARE empty counts by it, in full from this share on (20 ms frames
 * leave 17%), so an overload far past the slot takes that time and one just past it (18 ms, 7%) up to twice
 * it, as frames late here and there could look like that by chance.
 */
export const AUTO_QUALITY_LATE_FULL_SHARE = 0.125;
/**
 * What a part in time takes off that count, of one in full. So a second of shaders compiling is
 * forgotten in time, and frames late for more than a fifth of the ride are not.
 */
export const AUTO_QUALITY_LATE_RELIEF = 0.25;
/**
 * Where auto went up, it holds to High's own gate, 60 fps with no late frame (#326): 17 ms frames are late twice a
 * second and never leave 5% of the slots empty. On these presets, and where the clock knows how long a picture is due to be
 * shown for (render/frameClock.ts, pictureMs; at 75 Hz it is held for 13.3 ms), a part with one late frame counts in full.
 * So one late in every two seconds or so brings auto back, and a stray one now and then does not. The same count, from
 * half of AUTO_QUALITY_LATE_PARTS on, keeps auto from going up from a preset whose own frames come late.
 */
export const AUTO_QUALITY_STRICT: readonly string[] = ['high', 'ultra'];
/** The most slots one frame counts for there, so a stall leaves one empty, however long. */
export const AUTO_QUALITY_LATE_CLIP_SLOTS = 2;
/**
 * Where every frame is due one slot after the last (a refresh of about the cap's slot or longer),
 * a frame under this many slots is on time: the refresh estimate errs low, and a 60 Hz panel may
 * save power at 48. The next refresh a frame can miss to is 1.33 slots away or more. By the same
 * measure a refresh this many times longer than the estimate is another display's (gpuTimer.ts).
 */
export const AUTO_QUALITY_LATE_FRAME = 1.3;
/** A refresh period from this share of the cap's slot on is "about" it: 60 Hz with its jitter, and not 75. */
export const AUTO_QUALITY_LATE_EVEN = 0.9;
/**
 * Without timer queries auto reads the interval between drawn frames, judged by the frame rate
 * achieved, not frame by frame: the fps cap draws unevenly on a display whose refresh is not
 * a multiple of 60 Hz (75 Hz draws 13.3 and 26.7 ms apart), but averages the cap's slot. The
 * window's mean interval (each clipped at AUTO_QUALITY_RAF_CLIP_SLOTS slots, so one stall does
 * not swamp it) over the expected slot, max(1000 / FPS_CAP, the refresh period), above this
 * ratio is an overload: under 80% of the rate the display allows (48 fps at 60).
 */
export const AUTO_QUALITY_RAF_SLOW = 1.25;
/** The most slots one frame interval counts for in auto's mean (a 2 s stall counts as 4). */
export const AUTO_QUALITY_RAF_CLIP_SLOTS = 4;
/**
 * How far back (ms) auto's mean interval reaches, within AUTO_QUALITY_WINDOW frames and never
 * under AUTO_QUALITY_MIN_SAMPLES: the whole window at 60 fps. Counted in frames alone, a burst
 * of quick frames (those queued behind a shader compile) outweighs the slow ones after it for
 * as many seconds as the device is slow.
 */
export const AUTO_QUALITY_RAF_WINDOW_MS = 2000;
/**
 * A refresh period (ms) at or above this is ambiguous: a fixed-cadence throttle (Safari's Low
 * Power Mode draws at 30 fps) or a steady overload (frames of 20 to 30 ms land every other
 * refresh of a 60 Hz panel). The fallback never steps down on it; it probes the display
 * instead (AUTO_QUALITY_PROBE_INTERVAL_MS), and steps down only once a probe has found a
 * faster refresh.
 */
export const AUTO_QUALITY_THROTTLE_MS = 25;
/**
 * No browser holds a page in view to a cadence this slow (ms, 10 fps; their throttles draw at 30).
 * Frames that all take this long are an overload whatever the display's refresh; and a probe's gap
 * this long is the GPU still at work on the frames before, not a throttle.
 */
export const AUTO_QUALITY_CRAWL_MS = 100;
/**
 * The refresh period is estimated from every rAF callback (skipped refreshes included): the
 * low quantile below of the callback intervals and of the differences between consecutive
 * ones, as rAF timestamps fall on refreshes. Values under the floor (ms) are timestamp jitter;
 * fewer than the minimum values leave it unknown (no step down). The lowest estimate of a run
 * (from a loop start, a switch or a change of source) holds for the rest of it.
 */
export const AUTO_QUALITY_REFRESH_QUANTILE = 0.1;
export const AUTO_QUALITY_REFRESH_FLOOR_MS = 3;
export const AUTO_QUALITY_REFRESH_MIN_VALUES = 8;
/**
 * Where the refresh estimate is ambiguous (AUTO_QUALITY_THROTTLE_MS or more) or still unknown
 * after a run's AUTO_QUALITY_WARMUP_MS, the loop leaves one rAF callback undrawn and times the
 * gap to the next: with nothing drawn, that is one refresh of the display. A gap under
 * AUTO_QUALITY_THROTTLE_MS is the real refresh period (the cadence was an overload); a longer
 * one confirms a throttle. At most one probe per this interval (ms), doubled after each
 * throttle it confirms, up to the maximum, so a throttled display loses a frame rarely. On GPU
 * samples only while the timer is over its budget or has the room to step up, when the answer
 * decides, and then once too where the estimate is a cadence slower than 60 Hz: 25 ms frames may be
 * a 120 Hz display's.
 */
export const AUTO_QUALITY_PROBE_INTERVAL_MS = 4000;
export const AUTO_QUALITY_PROBE_MAX_INTERVAL_MS = 64_000;
/**
 * How long (ms) the callbacks may go without a value under AUTO_QUALITY_THROTTLE_MS (an
 * interval or a difference: the refresh showing) before the refresh counts as ambiguous again,
 * however low the run's estimate: a throttle that starts mid-run (Low Power Mode on unplug)
 * and a steady overload both hide it. Shorter than AUTO_QUALITY_OVERLOAD_MS, so no step down
 * comes before the probe.
 */
export const AUTO_QUALITY_REFRESH_STALE_MS = 1000;
/**
 * Drawn frames without a GPU timer-query result after which auto's timer queries count as
 * starved for the run, and it reads the frame interval instead (render/gpuTimer.ts,
 * FrameTimeFeed). Real GPUs return results one to three frames late; SwiftShader's starve.
 */
export const AUTO_QUALITY_GPU_STARVED_FRAMES = 6;
/** Frames in auto's p90 window (the last 120: 2 s at 60 fps). */
export const AUTO_QUALITY_WINDOW = 120;
/**
 * The fewest frames auto reads a p90 from. Up to 9 frames the p90 is their worst, so one spike
 * lifts it, but only until the 10th frame: far short of AUTO_QUALITY_OVERLOAD_MS at any frame
 * rate within budget. Kept low so a device drawing a few frames a second (SwiftShader) is
 * judged in seconds, not after waiting for frames.
 */
export const AUTO_QUALITY_MIN_SAMPLES = 5;
/** Time (ms) after load, a preset switch or a restart of the loop whose frames auto ignores (shaders compile). */
export const AUTO_QUALITY_WARMUP_MS = 2000;
/** How long (ms) the measure must stay over the budget before auto steps down. */
export const AUTO_QUALITY_OVERLOAD_MS = 2000;
/** How long (ms) in all the p90 must be under AUTO_QUALITY_STEP_UP_MS, the frames in time, before auto steps up. */
export const AUTO_QUALITY_STABLE_MS = 10_000;
/**
 * What time over that limit takes off it (#372), for each ms: a timer swings where the fps cap lets the GPU slow
 * its clock, so one with room may never read so for that long on end. Over 1, so a GPU under the limit for less
 * than 60% of the ride gains nothing in the long run. It never goes below nothing, and late frames take all there is.
 */
export const AUTO_QUALITY_ROOM_LOSS = 1.5;
/**
 * The p90 GPU frame time (ms) of the preset in force under which auto steps up, by the preset it goes to:
 * to High under 60% of a 60 fps slot, as High's gate is that rate (#326), to the others under 60% of their
 * own budget above. Where the next preset is too heavy after all, its late frames bring auto back.
 */
export const AUTO_QUALITY_STEP_UP_MS = { medium: 6, high: 10, ultra: 4.8 } as const;
/** The p90 auto reads: this quantile of the window. */
export const AUTO_QUALITY_QUANTILE = 0.9;
/**
 * The tone-mapping operator (#59, PLAN §6): `soft`, Khronos PBR Neutral's highlight compression without
 * its toe, so everything below the highlights shows as painted. `linear` (exposure, then a clamp),
 * `neutral` (with the toe) and `agx` stay behind `?tonemap=` in dev and e2e builds, to compare.
 */
export const TONE_MAPPING: 'linear' | 'soft' | 'neutral' | 'agx' = 'soft';
/** The grading LUT's size (texels along each axis; render/post/lut.ts). */
export const GRADE_LUT_SIZE = 32;
/** How many of its layers one frame bakes when the hour changes: the whole of it over as many frames as the sky's reflection takes. */
export const GRADE_LUT_LAYERS_PER_FRAME = 4;
/**
 * The interior close-up reference view (`?view=interior`, dev and e2e builds): the camera
 * pitched down and zoomed onto the bench below the window, a grab pole and the kick plate,
 * with a strip of the view out of the window along the top.
 */
export const INTERIOR_VIEW = { pitchDeg: -18, yawDeg: 0, fovDeg: 24 } as const;

// Look (colours live in palette.ts)
/**
 * Aerial perspective and height fog (#53; render/atmosphere/aerial.ts) start this far from the
 * eye (m). Within it nothing is touched: the carriage, the fence and the poles stay crisp, and
 * their fragments skip the haze. From here on it builds up gently through the middle band, so its
 * rows of houses and paddies step back: with the golden hour's haze (palette.ts, fogDensity) a
 * house at 30 m fades about 3% into the sky's light, at 70 m 11% and at 120 m 21%. At 150 m
 * (where it began at first) the whole middle band was clear and its scale didn't read.
 */
export const AERIAL_START_M = 15;
/**
 * How high a far ridge climbs (the sine of its elevation, about 2°; their crests stand at about 3) before its haze is all the
 * hour's own (palette.ts, hazeAway and hazeSunward); lower, it is partly the horizon's light.
 */
export const AERIAL_SKY_LIFT = 0.04;
/** Azimuths (0–180° from the sun) the haze's light is fitted over (render/atmosphere/luts.ts, AerialSkyFit). */
export const AERIAL_SKY_SAMPLES = 13;
/** Width (texels) of the shared toon ramp texture. */
export const RAMP_TEXTURE_WIDTH = 256;
/**
 * Inverted-hull outlines: their width on screen (CSS px, so × the render scale in the target's),
 * the same whatever the distance, thinning to none between these view distances (m).
 */
export const OUTLINE_WIDTH_PX = 1.5;
export const OUTLINE_FADE_NEAR_M = 30;
export const OUTLINE_FADE_FAR_M = 150;
/** The URL parameter that turns the depth edges off (`?edges=0`, dev and e2e builds). */
export const EDGES_PARAM = 'edges';
/**
 * A low sun on an edge (palette.ts, edgeLight; render/post/edges.ts, inkSun): the inverse depth beyond it, over its own, for all of its light and for none;
 * how much an edge turned along the screen, and one turned up, takes of what the sun's direction there gives; how much of the line is the light's `own` colour, whatever it lies on; and in the `hull` of what is round (render/surface.ts),
 * between how squarely it is turned to the sun its ink becomes light. The `band` down what is `round` (how fast it turns, 1/m: none of it, and all; and, `thin`, all of it, and none again) begins where that has turned `from` of the way off the eye, and is so much of the light's.
 * What comes `through` a blade before the sun, and what a `leaf` makes of that light (multipliers); and how far a tree's `crown` lies lighter on the sun's side and darker on the other. How much deeper the shade on open land (`landShade`) is, and how far a cast shadow takes a paddy's still water to its cool (`waterShade`), where what casts it is wider than about `waterThinM` (m).
 */
export const EDGE_LIGHT = { open: [0.45, 0.8], side: 1.25, top: 3.4, own: 0.55, hull: [0.12, 0.22], band: { round: [0.5, 1], thin: [16, 24], from: 0.5, share: 0.7 }, through: 0.55, leaf: [1.15, 1.1, 0.45], crown: 0.2, landShade: 0.24, waterShade: 0.5, waterThinM: 0.45 } as const;
/**
 * The depth edges' lines (#56, render/post/edges.ts) thin out between these view distances (m).
 * From close by, so that a row of houses behind another reads as paler, as in the haze, and not
 * as more lines.
 */
export const EDGE_FADE_NEAR_M = 15;
export const EDGE_FADE_FAR_M = 140;
/**
 * How far the depth must drop from one pixel to the next for a silhouette, as the tangent of the
 * slant it would take a face to drop so (5: 79° off facing the eye); a full line at twice that.
 */
export const EDGE_JUMP_TAN = 5;
/** The angle between two faces (degrees) from which their crease is inked, and where it is in full. */
export const EDGE_CREASE_FROM_DEG = 25;
export const EDGE_CREASE_FULL_DEG = 45;
/** An inner corner's line against an outer one's: contact shading (AO) draws it already. */
export const EDGE_CONCAVE = 0.35;
/** A tree's line against a building's. */
export const EDGE_FOLIAGE = 0.7;
/**
 * Baked normal maps (#51) fade out between these view distances (m): a normal mapped from
 * screen-space derivatives shimmers on distant, minified surfaces, and its relief is lost
 * there anyway.
 */
export const NORMAL_MAP_FADE_NEAR_M = 40;
export const NORMAL_MAP_FADE_FAR_M = 160;
/** Outline colour as a fraction of the base colour (darkened, never black). */
export const OUTLINE_DARKEN = 0.45;
/** Seed of the startup texture painting, so the baked textures are the same on every load. */
export const BAKE_SEED = 20260;
/** Sky dome radius (m): inside the camera's far plane, beyond everything else. */
export const SKY_RADIUS_M = 6000;
/** The clouds' distance (m), beyond the farthest ridge (RIDGE_LAYERS) and inside the dome. */
export const CLOUD_DISTANCE_M = 5000;
/**
 * The clouds never hide the sun, or the light on the land would belie the sky. A tower or a bank
 * that drifts near it sinks, whole, until it passes this far under it: slowly, over
 * CLOUD_SUN_EASE_DEG of azimuth to either side, several minutes' ride. (Cut away round the sun it
 * would show a hole.)
 */
export const CLOUD_SUN_CLEARANCE_DEG = 2.5;
export const CLOUD_SUN_EASE_DEG = 24;
/** As it sinks it pales into the bright air round the sun, up to this share, rather than stand out before it. */
export const CLOUD_SUN_HAZE = 0.62;
/** A wisp or a streak, thin and soft, fades instead: from this far off the sun to nothing (deg). */
export const CLOUD_SUN_FADE_DEG = [9, 2.5] as const;

/**
 * One lane of the sky's clouds (#134; render/cloudField.ts): an endless line of places a pitch
 * apart, that slides past as the train rides and, slowly, with the wind.
 */
export interface CloudLane {
  readonly kind: 'tower' | 'bank' | 'wisp' | 'streak';
  /** Degrees of azimuth between places: a whole number of them goes round the sky. */
  readonly pitchDeg: number;
  /** How far a cloud may stand off its place (deg). */
  readonly jitterDeg: number;
  /** The share of the places that have a cloud. */
  readonly share: number;
  /** Size over the painted one. */
  readonly scale: readonly [number, number];
  /** The share of its clouds that are huge, and their size. */
  readonly huge?: { readonly share: number; readonly scale: readonly [number, number] };
  /** Elevation of its foot (deg; a wisp's or a streak's middle). */
  readonly footDeg: readonly [number, number];
  /** How far it slides a kilometre ridden and a minute passed (deg). */
  readonly driftDegPerKm: number;
  readonly windDegPerMin: number;
  /** How far the air in front washes it out, over what it does low down. */
  readonly haze: number;
  readonly opacity: number;
  /** Whether the hour says how far its clouds are there (Palette.cloudTorn): small torn ones, cut crisper, their undersides lit from below (#303). */
  readonly torn?: true;
  /** What its draws are salted with, where that is not its place in the sky's lanes. */
  readonly salt?: number;
}

/**
 * The lanes, farthest first, as they are drawn. At cruising speed a tower crosses the window in
 * about half an hour; what is nearer passes it a little sooner. The wind hardly moves those far heaps, but the
 * high thin clouds go before them at a pace the eye sees, at a stop too (#229): a wisp crosses the window in some minutes.
 */
export const CLOUD_LANES: readonly CloudLane[] = [
  { kind: 'streak', pitchDeg: 30, jitterDeg: 9, share: 0.85, scale: [0.9, 1.5], footDeg: [9, 22], driftDegPerKm: 1.6, windDegPerMin: 6, haze: 0, opacity: 0.8 },
  { kind: 'bank', pitchDeg: 40, jitterDeg: 9, share: 0.75, scale: [0.6, 1], footDeg: [0, 0.6], driftDegPerKm: 2.1, windDegPerMin: 0.2, haze: 0.3, opacity: 1 },
  { kind: 'tower', pitchDeg: 60, jitterDeg: 10, share: 0.85, scale: [0.5, 0.95], huge: { share: 0.2, scale: [1.2, 1.45] }, footDeg: [0.6, 1.4], driftDegPerKm: 2.5, windDegPerMin: 0.25, haze: 0, opacity: 1 },
  { kind: 'bank', pitchDeg: 72, jitterDeg: 16, share: 0.6, scale: [0.7, 1.15], footDeg: [0, 0.8], driftDegPerKm: 2.9, windDegPerMin: 0.3, haze: 0.05, opacity: 1 },
  { kind: 'wisp', pitchDeg: 18, jitterDeg: 6, share: 0.85, scale: [1.2, 2.4], footDeg: [4.5, 12.5], driftDegPerKm: 3.4, windDegPerMin: 15, haze: 0, opacity: 0.95 },
  { kind: 'wisp', pitchDeg: 10, jitterDeg: 4, share: 0.85, scale: [0.4, 0.95], footDeg: [6, 15], driftDegPerKm: 3, windDegPerMin: 4, haze: 0, opacity: 1, torn: true, salt: 8 },
];

/** One lane of the cloud that closes the sky over (#189): large soft masses, one before the other. */
export interface RainLane extends CloudLane {
  /** How light its clouds are (0–1): of their colours, from the deepest shade to the brightest light. */
  readonly tone: readonly [number, number];
  /** How far the sky has closed over as they come (0–1): each within its own moment, and over CLOUD_CLOSE_OVER. */
  readonly comes: readonly [number, number];
}
export const RAIN_LANES: readonly RainLane[] = [
  { kind: 'bank', pitchDeg: 60, jitterDeg: 10, share: 1, scale: [1.5, 2], footDeg: [3.5, 5.5], driftDegPerKm: 2.6, windDegPerMin: 1.2, haze: 0, opacity: 1, tone: [0.4, 0.62], comes: [0.2, 0.5], salt: 5 },
  { kind: 'tower', pitchDeg: 45, jitterDeg: 10, share: 1, scale: [0.9, 1.3], footDeg: [6, 8.5], driftDegPerKm: 3.2, windDegPerMin: 1.8, haze: 0, opacity: 1, tone: [0.25, 0.5], comes: [0.1, 0.5], salt: 6 },
  { kind: 'tower', pitchDeg: 36, jitterDeg: 10, share: 1, scale: [1, 1.5], footDeg: [9.5, 12], driftDegPerKm: 4, windDegPerMin: 2.4, haze: 0, opacity: 1, tone: [0.1, 0.35], comes: [0, 0.4], salt: 7 },
  { kind: 'wisp', pitchDeg: 24, jitterDeg: 8, share: 0.8, scale: [1.2, 2], footDeg: [4.5, 9], driftDegPerKm: 4.4, windDegPerMin: 3, haze: 0, opacity: 1, tone: [0.45, 0.75], comes: [0.2, 0.5], salt: 9 },
];

/** One lane of the high streaks a season has in place of the heaps (#363; Palette.cloudStreaks). */
export interface StreakLane extends CloudLane {
  /** How many of them there are (Palette.cloudStreaks) as they come (0–1): each within its own moment, and over STREAK_COMES_OVER. */
  readonly comes: readonly [number, number];
}
/** The same two painted streaks as above, at other sizes: broad veils, long strokes before them, and short ones lower down. All stand behind the rest of the sky's clouds. */
export const STREAK_LANES: readonly StreakLane[] = [
  { kind: 'streak', pitchDeg: 24, jitterDeg: 9, share: 1, scale: [1.5, 2.3], footDeg: [5, 17], driftDegPerKm: 1.5, windDegPerMin: 4, haze: 0, opacity: 0.8, comes: [0, 0.6], salt: 10 },
  { kind: 'streak', pitchDeg: 18, jitterDeg: 7, share: 0.9, scale: [0.8, 1.4], footDeg: [4.5, 15], driftDegPerKm: 1.8, windDegPerMin: 5, haze: 0, opacity: 1, comes: [0, 0.6], salt: 11 },
  { kind: 'streak', pitchDeg: 15, jitterDeg: 6, share: 0.8, scale: [0.4, 0.8], footDeg: [3, 9], driftDegPerKm: 2.2, windDegPerMin: 6, haze: 0, opacity: 0.9, comes: [0.1, 0.6], salt: 12 },
];
/** Over how much of that one comes, from none of it to all. */
export const STREAK_COMES_OVER = 0.4;
/** One fades round the sun or the moon as a wisp does (CLOUD_SUN_FADE_DEG), only from farther off: the largest have an edge but every 12 degrees to do it at, and one of those has always to be near enough. */
export const STREAK_SUN_FADE_DEG = [22, 8] as const;
/** How much one's slant differs from another's, as a share of it. */
export const STREAK_FAN = 0.5;

/** How much wider than it was painted a rain cloud lies: flat layers, not heaps. */
export const RAIN_STRETCH = 1.8;
/** Over how much of the closing a cloud comes, from none of it to all. */
export const CLOUD_CLOSE_OVER = 0.45;
/** Between how much of the closing (0–1) the clouds of a clear sky go. */
export const CLOUD_GONE_BY = [0.3, 0.85] as const;
/**
 * A ride's first tower (#274): a ride always begins with one in view, but which, where and how large is the seed's.
 * Its top stands between two elevations (deg), high over the hills and just inside the window's upper edge, but it is
 * drawn no wider than `spanDeg`. Its right end stands between two azimuths (deg from straight out): farther right the
 * night's moon would sink it to the hills (a lower one sooner, so it stops as many degrees short as its top lacks), and
 * farther left a phone held upright would hardly show it. Nor does more than the share `lost` of its width, a slope,
 * go out past the window's left side at `sideDeg`.
 */
export const CLOUD_FIRST_TOWER = { topDeg: [10.8, 13.6], spanDeg: 46, rightDeg: [-6, 6], sideDeg: -35, lost: 0.33 } as const;
/** Until this many towers have come after it, none is of its shape. */
export const CLOUD_FIRST_TOWER_ALONE = 4;
/** The mixed light (render/cloudPaint.ts) at which the clouds' light sets in, is full, and is at its brightest: from, to. */
export const CLOUD_LIGHT_EDGE = [0.2, 0.3] as const;
/** At an hour with torn clouds (Palette.cloudTorn) that edge goes rosy on their undersides, and on a heap's up to so high over its foot (deg): so much of the shade's violet in it. */
export const CLOUD_ROSE = { share: 0.3, upDeg: [0.5, 5] } as const;
export const CLOUD_LIGHT_BODY = [0.42, 0.62] as const;
export const CLOUD_LIGHT_TOP = [0.72, 1.06] as const;
/** The air low over the horizon: how much of a cloud it washes out at the horizon, and of a season's high streak, up to which elevation (deg), and the palette's share of its colour (the rest is the sky behind). */
export const CLOUD_HAZE = { most: 0.72, streaks: 0.3, topDeg: 8.5, tint: 0.4 } as const;

// The air (#52; render/atmosphere/skyRadiance.ts): Earth's, in km and per km. The palette scales
// the Rayleigh, Mie and ozone terms (palette.ts); these are the physical constants it scales. They
// redden far surfaces and dim the sun's disc; the sky itself is painted (#134).
/** Radius of the ground and of the atmosphere's top (km). */
export const ATMOSPHERE_BOTTOM_RADIUS_KM = 6360;
export const ATMOSPHERE_TOP_RADIUS_KM = 6460;
/** Rayleigh scattering at the ground (per km, for red, green and blue) and its scale height (km). */
export const ATMOSPHERE_RAYLEIGH_SCATTERING = [5.802e-3, 13.558e-3, 33.1e-3] as const;
export const ATMOSPHERE_RAYLEIGH_SCALE_HEIGHT_KM = 8;
/** Mie (aerosol) scattering and absorption at the ground together (per km, grey) and their scale height (km). */
export const ATMOSPHERE_MIE_EXTINCTION = 4.44e-3;
export const ATMOSPHERE_MIE_SCALE_HEIGHT_KM = 1.2;
/** Ozone absorption at its peak (per km, for red, green and blue), in a tent-shaped layer: its peak's altitude and half-width (km). */
export const ATMOSPHERE_OZONE_ABSORPTION = [0.65e-3, 1.881e-3, 0.085e-3] as const;
export const ATMOSPHERE_OZONE_CENTRE_KM = 25;
export const ATMOSPHERE_OZONE_HALF_WIDTH_KM = 15;
/** The eye's altitude in the atmosphere (km): the sky is seen from the ground, as from the carriage. */
export const ATMOSPHERE_VIEW_ALTITUDE_KM = 0.005;
/**
 * The sky's table (texels; 8-bit, square-root encoded, linearly filtered): the sky seen from the
 * eye over elevation and azimuth from the sun, drawn in one pass per palette or sun elevation.
 */
export const ATMOSPHERE_SKY_VIEW_LUT = { width: 192, height: 108 } as const;
/** Samples of the air along the sun's ray to the eye. */
export const ATMOSPHERE_TRANSMITTANCE_STEPS = 40;
/** The elevations (deg) of the painted sky's colours (palette.ts, skyAway and skySunward): the view out of the window ends at about the fifth. */
export const SKY_STOPS_DEG = [0, 3.5, 7, 10.5, 15, 40] as const;
/**
 * The sky stays within the display's range without bleaching its hue: above this
 * level its brightest channel rolls off smoothly towards 1, and the other channels with it, so
 * the glow round the sun stays golden instead of clipping to white. Only the sun's disc is HDR.
 */
export const SKY_GRADE_SHOULDER = 0.75;
/**
 * The sun's disc: its angular radius (degrees; drawn larger than the real 0.27°, as painted),
 * its HDR radiance over the sky's sun intensity, and the limb darkening's exponent per channel
 * (the disc's edge is cooler and dimmer than its middle).
 *
 * The radiance is deliberately far above the display (about 100 at golden hour), so until #58's
 * bloom the disc clips to a flat white in every channel on Low and High, and its limb darkening
 * does not show: it is there for the bloom to spread, which needs the disc's real HDR energy.
 */
export const SUN_DISC_RADIUS_DEG = 1.3;
export const SUN_DISC_RADIANCE = 40;
export const SUN_LIMB_DARKENING = [0.397, 0.503, 0.652] as const;

// Image-based light from the sky (#54; render/light/ibl.ts). The cube's face size per preset is
// QUALITY_PRESETS' `pmremSize`.
/**
 * The spherical-harmonic projection's samples: a grid of this many by this many texel centres
 * on each of the cube's six faces, each weighted by its solid angle. On the GPU (Medium and up)
 * it reads the captured cube at the mip level this grid matches, so every texel is averaged in.
 */
export const IBL_SH_GRID = 16;
/**
 * Low's (and any preset's without half-float targets) SH: projected on the CPU, once per sun or
 * palette change, from the painted sky's mirror (atmosphere/skyRadiance.ts) at a small table and a
 * coarser grid, as the SH keeps only the sky's lowest frequencies.
 */
export const IBL_CPU_SKY_VIEW_LUT = { width: 24, height: 16 } as const;
export const IBL_CPU_SH_GRID = 8;
/**
 * The sky light's refresh threshold (degrees): a sun move starts a new capture (or, on the CPU, a
 * new SH) only once the sun is this far from where the light in force was made, or the palette
 * changed. A day cycle may move the sun every frame (Atmosphere.setSun); this keeps the 6 faces
 * and the filter (about 170 ms on Medium on SwiftShader, a few on a GPU) from running back to
 * back, and bounds how far the light lags the sun: under the sun disc's own width (about 0.53°
 * across). Angle rather than time, so the refresh follows the sky whatever the frame rate, and
 * the same moves refresh alike when paused, frozen or simulated.
 */
export const IBL_REFRESH_MIN_DEG = 0.5;
/**
 * From Medium up the same capture shows the clouds, which slide a few degrees a minute: another is
 * made once they have slid this far (deg), about every ten seconds of a ride, one face a frame: so
 * little that the water shows no step.
 */
export const IBL_REFRESH_DRIFT_DEG = 0.5;

// Frame clock
/** Largest dt (seconds) any update ever sees, so a stall never jumps the world. */
export const MAX_DT_S = 0.1;
/** Frame-rate cap; a 120 Hz display draws every other refresh. */
export const FPS_CAP = 60;
/** Low's budget (PLAN §6): its p90 (ms) at every reference view on an Apple M4, by the clock and with the cap off, is no more than this. */
export const LOW_FRAME_MS = 5.5;
/**
 * Where the refresh is no multiple of the cap (75, 90, 144 Hz) every picture is held for the same number of refreshes, the
 * fewest that keep to this many pictures a second: 75 at 75 Hz, 72 at 144, 55 at 165, 50 at 100, 45 at 90. An even 45 slides
 * more smoothly than an uneven 60, whose pictures stand for one refresh and two in turn.
 */
export const FPS_MAX = 75;
/** Where that would leave fewer than this (80 Hz), the cap's uneven grid shows more. */
export const FPS_MIN = 41;
/** The refresh is measured over this many callbacks in a row in which nothing is done, before the ride's first picture and after a hide: a sixth of a second at 60 Hz. */
export const REFRESH_CALLBACKS = 10;
/** Three in four of the gaps between them must lie this near (ms) to the middle one, or the next callbacks are asked too: the page is still busy starting. */
export const REFRESH_AGREE_MS = 1.5;
/** The picture waits no longer than this (ms) for them; after that the refresh is unknown. */
export const REFRESH_WAIT_MS = 400;
/** A refresh this near (a share) to a multiple of the cap counts as one: timestamps in whole ms measure no better. */
export const REFRESH_NEAR = 0.05;
/** While pictures are held: how far (in refreshes) from its slot one is still on it, for FRAME_EARLY_TOLERANCE_MS and FRAME_RESYNC_MS. */
export const HOLD_NEAR = 1 / 3;
/** And how far off (in refreshes) a gap may be and still tell of the refresh measured: 144 and 165 Hz are 15% apart. */
export const HOLD_OFF = 0.12;
/** A hold is given up, for the cap's grid, after this many pictures that did not keep it, each one that did making up for a quarter. */
export const HOLD_DOUBTS = 20;
/**
 * How early (ms) a refresh may arrive before the next frame slot and still be drawn.
 * Absorbs rAF timestamp jitter so a 60 Hz display never drops a frame, while staying well
 * under half a 120 Hz refresh (8.3 ms) so that display is still halved.
 */
export const FRAME_EARLY_TOLERANCE_MS = 4;
/**
 * A frame drawn within this many ms of its slot (early or late) re-anchors the frame slots
 * on it, so a display running slightly faster than the cap does not drift into a dropped
 * frame, and one slightly slower than twice the cap does not drift into back-to-back draws.
 */
export const FRAME_RESYNC_MS = 1;

// Controls (DOM UI)
/** The controls and the cursor hide after this long (ms) without input. */
export const UI_HIDE_DELAY_MS = 2500;
/** At the ride's first picture they stay this long (ms), so that a visitor sees that they, and the sound, are there. */
export const UI_FIRST_SHOWING_MS = 6000;
/** What T, W or Q has chosen is said this long (ms). */
export const UI_SAID_MS = 2000;
/** The words on the first paint's sky give way to the picture over this long (ms). */
export const FIRST_PAINT_FADE_MS = 900;
/** And where another season comes over under it, it covers the picture, and gives way again, over this long (ms). */
export const SEASON_VEIL_MS = 450;
/** How long (ms) it stays for what that season hangs in the carriage (#379), where that is still to be loaded or printed: the rest hangs when it is there. */
export const SEASON_VEIL_WAIT_MS = 4000;
/** A browser that has taken the graphics context away has this long (ms) to give it back before the page says so. */
export const CONTEXT_LOST_WORDS_MS = 4000;

// GPU timer (enabled by the `?gpu` URL flag)
export const GPU_TIMER_FLAG = 'gpu';
/** Frames in the rolling average / rolling worst window. */
export const GPU_TIMER_WINDOW = 120;
/** Timer queries kept in flight; results arrive a few frames late. */
export const GPU_TIMER_QUERY_POOL = 4;
/** How often (ms) the overlay text is refreshed. */
export const GPU_OVERLAY_REFRESH_MS = 250;
/** The URL flag of the measuring run (#123); its own tunables are in src/measure/plan.ts, out of the page's bundle. */
export const MEASURE_FLAG = 'measure';
/** The URL flag of the check of a fault on the rider's own machine (#267; src/check/). */
export const CHECK_FLAG = 'check';

// Ride and world
//
// Units are metres, seconds and metres per second. World coordinates: `x` is distance along
// the line (float64 on the CPU), `lateral` is the horizontal distance from the track
// centreline towards the window's view, and `height` is above the flat ground datum.

/** Length of one generated chunk along the line (m). */
export const CHUNK_LENGTH = 200;

/** Default cruise speed: about 60 km/h, the speed of a rural local (m/s). */
export const CRUISE_SPEED = 60 / 3.6;
/** Exponential easing rate of the speed towards its target (1/s); time constant 1/rate. */
export const SPEED_EASING_RATE = 0.5;
/** Target speed limits and the step the speed control (Up / Down, − / +) moves by (m/s). */
export const SPEED_MIN = 20 / 3.6;
export const SPEED_MAX = 100 / 3.6;
export const SPEED_STEP = 10 / 3.6;

/** Under `prefers-reduced-motion: reduce`: starting target speed (m/s), below CRUISE_SPEED. */
export const REDUCED_MOTION_SPEED = 30 / 3.6;
/**
 * Under reduced motion: the line the passing day's sun crosses over (m), twice DAY_CROSSING.lengthM, so that at
 * REDUCED_MOTION_SPEED the light goes round as slowly as it does outside the crossing. Stops are far enough apart to hold it.
 */
export const REDUCED_MOTION_SUN_CROSSING_M = 1600;
/** Under reduced motion: share (0–1) of near poles that are built; the rest are thinned out. */
export const REDUCED_MOTION_NEAR_DENSITY = 0.5;

// Station stops (sim/Ride.ts)
//
// The ride's states: RUNNING → BRAKING → STOPPED → DEPARTING → RUNNING. Braking begins where
// the distance left to the next stop point is the braking distance at STATION_BRAKE_DECEL, and
// follows the remaining distance so the window's centre ends at the platform's middle. A train
// that cannot stop with the whole window inside the platform even at STATION_BRAKE_DECEL_MAX
// (put there at speed, or a jump along the line) runs through and plans the next station. Braking
// from cruise loses CRUISE_SPEED / (2 · STATION_BRAKE_DECEL) ≈ 13.9 s against cruising on to the
// stop point; that plus the dwell fits in OPENING_STOP_RESERVE_S (a unit test checks it).

/** Comfortable service deceleration into a station (m/s²). */
export const STATION_BRAKE_DECEL = 0.6;
/** Strongest service deceleration (m/s²): beyond it, the train runs through the station. */
export const STATION_BRAKE_DECEL_MAX = 1.0;
/** How long the train stands at a platform (s): time to look at it, and for the doors and a melody (#164). */
export const STATION_DWELL_S = 18;
/**
 * How long it stands at the station the ride opens at when the page opens (s), for nothing moves until then: the
 * doors stand open, close after about 4 s (#164), and the train is away. Where a link opens the ride at a
 * station with another train to meet, it stands for STATION_DWELL_S, which the meeting is timed for.
 */
export const OPENING_DWELL_S = 6;
/** Constant acceleration away from a station, up to the rider's target speed (m/s²). */
export const STATION_DEPART_ACCEL = 0.6;
/**
 * Half the window's span along the line (m), centred on the camera and so on the train's
 * distance: the whole span stops inside the platform. render/Carriage.ts's WINDOW.halfWidth
 * is this value (a Carriage test keeps them equal).
 */
export const WINDOW_HALF_WIDTH_M = 2.05;

// The passing day (sim/DayClock.ts)
//
// A whole day takes about half an hour, most of it in the hours it rests in. It is a round of stations.

/**
 * The hours of the day in their order, how long it rests in each (s), and the way on to the next. The
 * afternoon turns to the golden hour, that to dusk and dusk to night (#139) in the open. The night turns to
 * the next afternoon in a tunnel, unseen, and lasts until one comes. If none has come in `latest.after` past
 * its rest, a dawn comes in the open: the evening run backwards, some 90 s from each hour to the one before.
 */
export const DAY_STATIONS = [
  { hour: 'day', rest: 300, exit: 'open', passage: 270, crosses: true },
  { hour: 'golden', rest: 300, exit: 'open', passage: 180 },
  { hour: 'dusk', rest: 60, exit: 'open', passage: 180 },
  { hour: 'night', rest: 180, exit: 'tunnel', passage: 8, latest: { after: 720, passage: 90 } },
] as const;
/** What is left of the first hour's rest as a ride begins (s): the first turn is seen within one sitting. */
export const DAY_START_REST_S = 120;
/** How long an hour the rider chooses takes to come (s), whatever is in force. */
export const HOUR_SWITCH_S = 2;
/**
 * The sun's own way through an open passage which `crosses` (day to golden hour, or back at dawn): near one end (up to the share `from`), then across to
 * near the other (`to`), then on. Between them hardly any sun falls on
 * the seats, and none on the platforms. It crosses over `lengthM` of line, 56° in all: a bend of 800 m radius. It sets out at `earliest` of the
 * passage, or in a tunnel that comes before `latest`, or once the next stop is `clearOfStopM` beyond the
 * crossing's end, braking and all. At a stop all of the passage stands still: it slows with the train below
 * `fullAtMps` (m/s).
 */
export const DAY_CROSSING = { from: 0.2, to: 0.8, lengthM: 800, clearOfStopM: 250, earliest: 0.3, latest: 0.7, fullAtMps: 3 } as const;
/**
 * In a tunnel a change takes at least `leastS` of hidden view, is done `marginS` before the light
 * (the renderer follows some frames behind), and the sun crosses in `crossingS`, or less.
 */
export const DAY_TUNNEL = { leastS: 3, marginS: 1.5, crossingS: 6 } as const;
/**
 * The year going by (#370; sim/SeasonClock.ts): a season gives way to the next in a tunnel that hides the window for `leastS` yet. The
 * light in the carriage takes `lightS` for it, or less, as it does for a night's end; and of the land outside what is not done
 * `forcedM` (m) before the light is done at once. What takes time is made ready from `nearS` before a day's length of riding is over, where no
 * night tells of it sooner.
 */
export const SEASON_TURN = { leastS: 4, lightS: 8, forcedM: 10, nearS: 120 } as const;
/**
 * How often each thing moves as the day passes (render/LiveHour.ts), by how far it has to go: the colours by
 * this share of the passage, some ten times a second in its middle, and the sun by this angle (degrees), so
 * every frame of its crossing. A step moves a colour by a level at most.
 */
export const DAY_STEP = { share: 0.0005, sunDeg: 0.02 } as const;
/**
 * How far the ramp's bands blend into one another midway between two hours (`N·L` to either side of an edge;
 * Palette.rampSoft), and the share of the passage over which that comes and goes. All flat ground lies
 * at one `N·L`, as do all the walls that face one way: with a crisp edge they would change band
 * together, the whole land a tenth darker within a second.
 */
export const DAY_RAMP_SOFT = { width: 0.08, over: 0.2 } as const;
/**
 * The sky's captured light and the grade's table follow by this much, on the presets where they are dear: about
 * every ten seconds, which the clouds' drift asks for anyway (IBL_REFRESH_DRIFT_DEG). Renewed, they move the picture by
 * a level at most.
 */
export const DAY_LIGHT_STEP = { share: 0.06, sunDeg: 8 } as const;

/** Depth bands as lateral distances from the track centreline (m). */
export const NEAR_BAND_MIN = 5;
export const NEAR_BAND_MAX = 15;
export const MIDDLE_BAND_MIN = 20;
export const MIDDLE_BAND_MAX = 150;
export const FAR_BAND_MIN = 300;
export const FAR_BAND_MAX = 3000;

/**
 * How the baked relief (render/bakeMaps.ts, bakeRelief) lies on the ridge layers
 * (render/worldMaterials.ts), nearest first, from Medium up; on Low every layer is a calm silhouette, and
 * so are the two farther ones but where they are mountains. For each: the tile's length along the ridge (m), which divides a far
 * chunk's, so the hills run on across far chunks; whether it is the hillsides' tile (`spurs`: 5
 * across it, wooded) or the clumps' (12 across it), which are the tree line's crowns; and the
 * crest heights (m) between which it comes in. Only a tall hill has flanks to light: on a low one,
 * its foot in the haze, their upper ends would be smudges. How strongly it shapes each is
 * materials.ts's (RIDGE_FORM).
 */
export const RIDGE_RELIEF: readonly { readonly tileM: number; readonly spurs: boolean; readonly crest: readonly [number, number] }[] = [
  { tileM: 50, spurs: false, crest: [0, 1] },
  { tileM: 1600 / 3, spurs: true, crest: [30, 36] },
  { tileM: 800, spurs: true, crest: [55, 88] },
  { tileM: 1600, spurs: true, crest: [140, 205] },
];
/** A hillside tile's length along the ridge over its height up the slope: how tall its spurs stand. */
export const RIDGE_HILL_ASPECT = 1.7;
/** How far (m per metre below the crest, per unit of its slope) a ridge's spurs run down the way its crest falls. */
export const RIDGE_SPUR_SPLAY = 0.8;

/** Height of the rails' running surface above the ground datum (m). */
export const TRACK_BED_HEIGHT = 1.2;
/**
 * How the line rises above that and falls again (world/rise.ts): the most it does over each kind of land (m), how far to each side
 * of what is built to TRACK_BED_HEIGHT it stays level (m), and the length of a climb to its full height (m).
 */
export const TRACK_RISE = {
  biomeM: { paddies: 3, coast: 3.2, village: 2.2, forest: 1.6, river: 2, mountain: 1.4 },
  keepM: { station: 45, crossing: 40, tunnel: 110, bridge: 50, cutting: 30 },
  rampM: 220,
} as const;
/** The highest it is anywhere (m). */
export const TRACK_RISE_MAX_M = Math.max(...Object.values(TRACK_RISE.biomeM));
/** Half-width of the flat embankment top (m). */
export const EMBANKMENT_CREST_HALF_WIDTH = 3;
/** Embankment side slope range, horizontal run per metre of rise. */
export const EMBANKMENT_SLOPE_MIN = 1.2;
export const EMBANKMENT_SLOPE_MAX = 1.8;
/** Distance between embankment profile samples (m); divides CHUNK_LENGTH. */
export const EMBANKMENT_SAMPLE_STEP = 10;

/** Utility poles: nominal spacing, ± jitter (< half the spacing), placement and size (m). */
export const POLE_SPACING = 40;
export const POLE_SPACING_JITTER = 6;
export const POLE_LATERAL = 12;
/**
 * Its shadow over the seats as the train goes by with the sun low ahead (render/light/postShade.ts): `halfM` half its width standing, wider by `widens` for
 * each m/s; how `deep` it lies then, and at `fastMps` and over.
 */
export const POST_SHADE = { halfM: 0.24, widens: 0.035, deep: 0.75, deepFast: 0.28, fastMps: 14 } as const;
/**
 * How a wood, a cutting or a hill close by keeps a low sun out of the carriage (render/light/landShade.ts): heights are kept in cells `cellM` along the line and `rowM` out from it, `rows` of
 * them from `fromM`, of trees `leastM` high and over; the ways to the sun are followed from `reachM` to either side of the window's middle, and what stands `clearM` over one keeps out all of it.
 * It is a painter's shade: the sun is taken `lower` than it stands (its rise times this), so that a wood dark before the window is dark within too, where the true sun would just clear it.
 * `deep`: how much of the light goes in full shade; `ways`: it is followed along the sun's bearing and along one so much of the way round to it, through the window's own end, where the rider sees what stands there. `leastZ`: a sun nearer the line than this (its direction's part across it) is not followed.
 */
export const LAND_SHADE = { cellM: 2, rowM: 4, rows: 12, fromM: 8, leastM: 5, reachM: 12, clearM: 2.5, deep: 0.8, lower: 0.55, ways: [1, 0.45], leastZ: 0.2 } as const;
/**
 * Low, as line-side poles are, so that the pole's top, its crossarms and what hangs on it show
 * under the window's top edge (about 7 m up at the poles' distance).
 */
export const POLE_HEIGHT = 6.7;
export const POLE_RADIUS = 0.15;
/** Length of the upper crossarm, across the line (m). */
export const POLE_CROSSARM_LENGTH = 1.5;
/**
 * The wires on every pole, top first: three high-voltage wires on the upper crossarm's
 * insulators, two low-voltage ones on the lower crossarm's, and a telephone cable clamped to the
 * pole's train side. Each one's height (m), offset across the line from the pole's axis (m) and
 * radius (m).
 */
export const WIRE_ATTACH_HEIGHTS: readonly number[] = [6.55, 6.55, 6.55, 5.95, 5.95, 5.15];
export const WIRE_OFFSETS: readonly number[] = [-0.66, -0.26, 0.66, -0.36, 0.36, -0.32];
export const WIRE_RADII: readonly number[] = [0.009, 0.009, 0.009, 0.011, 0.011, 0.018];
/** Wire sag at mid-span as a fraction of the span length. */
export const WIRE_SAG_RATIO = 0.02;
/** The crossarms' tops lie this far under their wires, on whose insulators they stand (m). */
export const POLE_INSULATOR_HEIGHT = 0.16;

/**
 * What hangs on the poles (world/poles.ts): the share of poles with a transformer, and of those
 * without one the share with a cable box (the telephone cable's joint box, with its pipe down
 * the pole). Step bolts climb every pole.
 */
export const POLE_TRANSFORMER_SHARE = 0.3;
export const POLE_CABLE_BOX_SHARE = 0.45;
/** The transformer's drum, hung beside the pole along the line: its axis from the pole's, radius, and the heights it spans (m). */
export const POLE_TRANSFORMER_OFFSET_M = 0.47;
export const POLE_TRANSFORMER_RADIUS = 0.27;
export const POLE_TRANSFORMER_HEIGHTS: readonly [number, number] = [4.75, 5.55];
/** The cable box, hung on the telephone cable beside the pole: how far along the line it reaches from the pole's axis, its radius (m). */
export const POLE_CABLE_BOX_REACH_M = 0.95;
export const POLE_CABLE_BOX_RADIUS = 0.085;
/** The step bolts: the first one's height, the rise from each to the next (on the other side) and how far they stand out of the pole (m). */
export const POLE_BOLT_FROM_M = 1.8;
export const POLE_BOLT_STEP_M = 0.45;
export const POLE_BOLT_LENGTH_M = 0.16;

/**
 * Fence along the line (world/verge.ts): its posts' nominal pitch, and how far each stands off it, by
 * the fence's kind (m), so that no two bays are alike and none beats with the frames. It stands just
 * inside the poles; the ground nearer than about 14 m is hidden below the window, so of a post only
 * what is above some 0.75 m shows, over the bench's backrest.
 */
export const FENCE_POST_SPACING = 3;
export const FENCE_JITTER_M = { concrete: 0.4, sleepers: 0.75, mesh: 0.1, ranch: 0.3 } as const;
export const FENCE_LATERAL = 11;
/** A post's height above the ground, from the lowest to the highest of its kind (m), and half its width along the line and across it. */
export const FENCE_HEIGHT_M = { concrete: [1.3, 1.36], sleepers: [1.02, 1.42], mesh: [1.5, 1.5], ranch: [1.3, 1.4] } as const;
export const FENCE_HALF_M = { concrete: [0.055, 0.055], sleepers: [0.115, 0.07], mesh: [0.028, 0.028], ranch: [0.07, 0.07] } as const;
/** The tallest of them, and the widest (m). */
export const FENCE_POST_HEIGHT = 1.5;
export const FENCE_POST_RADIUS = 0.115;
/** How far a post's top leans along the line, at the most (m), by its kind: a ganger's sleeper as it fell. */
export const FENCE_LEAN_M = { concrete: 0.06, sleepers: 0.12, mesh: 0.01, ranch: 0.05 } as const;
/**
 * What runs from post to post: wires, as heights (shares of the posts' own) and their radius (m); the
 * mesh's are its horizontals alone, for its uprights would strobe, and run straight over all its posts, which are one height; and the ranch fence's rails.
 */
export const FENCE_WIRES = {
  concrete: { up: [0.96, 0.78, 0.6], radius: 0.006 },
  sleepers: { up: [0.9, 0.66], radius: 0.006 },
  mesh: { up: [0.985, 0.925, 0.865, 0.805, 0.745, 0.685, 0.625, 0.565], radius: 0.005 },
  ranch: { up: [], radius: 0 },
} as const;
export const FENCE_RAIL_HEIGHTS: readonly number[] = [0.75, 1.2];
export const FENCE_RAIL_SIZE = 0.08;
/** The share of bays whose wires or rails are down. */
export const FENCE_BROKEN = 0.05;

/**
 * The verge (world/verge.ts, #196): the railway's own strip between the track and the land beyond,
 * directly under the window. It goes by in stretches: cells of `cellM` whose ends each stray by up
 * to `strayM` either way, so a stretch is 100 to 400 m long.
 */
export const VERGE = { cellM: 250, strayM: 75, outer: 20 } as const;
/**
 * How likely each kind of stretch is, by what lies beyond it (shares of their sum): mown short; a
 * shoulder of ballast; wild grass and flowers; silver grass (susuki); and kudzu over everything. Mown
 * ones are a third of the way, bare but for grass and perhaps a fence: the rest the others count against.
 */
export const VERGE_ODDS = {
  paddies: { mown: 4.4, gravel: 1.5, weeds: 2.4, susuki: 0.8, kudzu: 1.1 },
  village: { mown: 4.6, gravel: 2.6, weeds: 2.6, susuki: 0.2, kudzu: 0 },
  forest: { mown: 4, gravel: 0.9, weeds: 2, susuki: 0.6, kudzu: 2.6 },
  river: { mown: 4.2, gravel: 0.5, weeds: 2.8, susuki: 1.9, kudzu: 0.8 },
  coast: { mown: 4.4, gravel: 1.5, weeds: 2.8, susuki: 1.5, kudzu: 0 },
  mountain: { mown: 4.2, gravel: 1, weeds: 2, susuki: 0.9, kudzu: 2.1 },
} as const;
/** And each kind of fence along it: more often than not, none. */
export const FENCE_ODDS = {
  paddies: { none: 6, concrete: 2, sleepers: 1.4, mesh: 0, ranch: 0.6 },
  village: { none: 3, concrete: 1.5, sleepers: 1, mesh: 4.5, ranch: 0 },
  forest: { none: 6, concrete: 2, sleepers: 2, mesh: 0, ranch: 0 },
  river: { none: 6, concrete: 2, sleepers: 2, mesh: 0, ranch: 0 },
  coast: { none: 5.5, concrete: 3, sleepers: 1.5, mesh: 0, ranch: 0 },
  mountain: { none: 6, concrete: 2.5, sleepers: 1.5, mesh: 0, ranch: 0 },
} as const;
/**
 * What the ground is in each kind of stretch (0–1): how much ballast lies along the line's side of it,
 * and how dry and trodden its grass is; `trough` whether the cables' concrete trough runs along it.
 */
export const VERGE_GROUND = {
  mown: { ballast: 0, dry: 0.5, trough: false },
  gravel: { ballast: 1, dry: 0.75, trough: true },
  weeds: { ballast: 0.12, dry: 0.45, trough: false },
  susuki: { ballast: 0, dry: 0.65, trough: false },
  kudzu: { ballast: 0, dry: 0.2, trough: false },
} as const;
/** Where the verge comes into view over the bench, and how far out from there a full shoulder of ballast reaches (m). */
export const BALLAST_SHOULDER_M = { from: 13, reach: 3.8 } as const;
/**
 * The low grass in patches on that shoulder (#297), drawn on the ground alone: how much the grass's own picture is stretched
 * for them (tiles a ground tile, along and out; a whole number of them along a chunk), and how much it must stand over its mean to be one of them (`least`), there
 * and here over this far out (m): few by the track, close by the grass.
 */
export const BALLAST_TUFTS = { tiles: [0.36, 0.6], least: [0.42, -0.02], overM: [9.5, 15.5] } as const;
/** The cable trough: its middle's distance from the line, its width and its lids' height above the ground (m). */
export const VERGE_TROUGH = { lateral: 15.2, widthM: 0.42, heightM: 0.13 } as const;
/** How wide each plant's picture is, as a share of its height (render/vegetation/treePictures.ts). */
export const VERGE_PLANT_WIDE = { susuki: 1.25, weeds: 2.1, kudzu: 2.4, hydrangea: 1.4, daylilies: 2, reeds: 1.3, grasses: 2, broadleaves: 2, shoots: 1.3, goldenrod: 1, daisies: 1.5, dayflowers: 2.2, horsetails: 1.6, foxtails: 1.5 } as const;
/**
 * What grows in each kind of stretch, a list of rows: the plant, one place to stand every `pitchM` along
 * the line, taken by `share` of them, somewhere between two distances from the line; how tall they
 * grow (m), and half as wide as `wide` of that. With a `drift` they stand in drifts of about that
 * length (m), where a slow noise is over its second number, lower towards their ends.
 *
 * Seen from the seat a plant 2 m high 14 m off ends well below the horizon: none is ever before the
 * view, only before the first fields. Nearer than 13 m they stand low or in drifts with gaps.
 */
export const VERGE_PLANTS = {
  mown: [],
  gravel: [
    { plant: 'weeds', pitchM: 4, share: 0.45, from: 13.6, to: 16.4, heightM: [0.25, 0.6], wide: [0.85, 1.2], drift: null },
    { plant: 'weeds', pitchM: 2.4, share: 0.7, from: 17, to: 19.4, heightM: [0.4, 0.8], wide: [0.9, 1.3], drift: [30, 0.35] },
  ],
  weeds: [
    { plant: 'weeds', pitchM: 1.7, share: 0.85, from: 13, to: 14.6, heightM: [0.6, 1.15], wide: [0.85, 1.25], drift: [22, 0.4] },
    { plant: 'weeds', pitchM: 1.9, share: 0.85, from: 15.2, to: 17, heightM: [0.5, 1.05], wide: [0.85, 1.25], drift: [26, 0.36] },
    { plant: 'weeds', pitchM: 2.2, share: 0.85, from: 17.4, to: 19.4, heightM: [0.45, 0.9], wide: [0.9, 1.3], drift: [34, 0.3] },
    { plant: 'susuki', pitchM: 19, share: 0.35, from: 14, to: 18.5, heightM: [1.1, 1.8], wide: [0.5, 0.62], drift: null },
  ],
  susuki: [
    { plant: 'susuki', pitchM: 1.5, share: 0.92, from: 12.8, to: 14.2, heightM: [1.3, 2.1], wide: [0.5, 0.66], drift: [24, 0.5] },
    { plant: 'susuki', pitchM: 1.5, share: 0.92, from: 15, to: 16.6, heightM: [1.3, 2], wide: [0.5, 0.66], drift: [30, 0.42] },
    { plant: 'susuki', pitchM: 1.7, share: 0.9, from: 17.2, to: 19.2, heightM: [1.2, 1.8], wide: [0.5, 0.66], drift: [38, 0.36] },
    { plant: 'weeds', pitchM: 2.4, share: 0.7, from: 13.4, to: 18.8, heightM: [0.4, 0.8], wide: [0.9, 1.3], drift: null },
  ],
  kudzu: [
    { plant: 'kudzu', pitchM: 2.4, share: 0.97, from: 11.3, to: 12.5, heightM: [1.25, 1.9], wide: [0.95, 1.35], drift: [55, 0.42] },
    { plant: 'kudzu', pitchM: 2.8, share: 0.97, from: 13.4, to: 14.8, heightM: [0.95, 1.6], wide: [1, 1.4], drift: [70, 0.3] },
    { plant: 'kudzu', pitchM: 2.9, share: 0.96, from: 15.6, to: 17.2, heightM: [0.7, 1.3], wide: [1.1, 1.5], drift: [80, 0.24] },
    { plant: 'kudzu', pitchM: 3, share: 0.94, from: 17.8, to: 19, heightM: [0.5, 1], wide: [1.1, 1.6], drift: [90, 0.2] },
    { plant: 'weeds', pitchM: 4, share: 0.5, from: 14, to: 19.2, heightM: [0.4, 0.8], wide: [0.9, 1.3], drift: null },
  ],
} as const;
/**
 * Where a mower doesn't reach, low weeds stand at the feet of the poles and of the fences' and the line's own posts (#253), on this share of
 * them: how tall (m) and half how wide as a share of that, how far to either side along the line, and how far behind
 * the post or before it (m). A mown stretch has no other plant; one grown over has none of these.
 */
export const FOOT_WEEDS = { share: 0.7, heightM: [0.3, 0.62], wide: [0.8, 1.15], asideM: 0.16, behindM: 0.14 } as const;
/**
 * Beside a crossing or a station's end, on this share of their sides, someone has planted hydrangeas: a
 * hedge from `fromM` off it, `runM` long. Along the paddies orange daylilies flower, by this
 * share of them, in loose groups, wherever the grass isn't kept mown. All of it is midsummer's, as the ride is.
 */
export const VERGE_HYDRANGEAS = { share: 0.6, fromM: 5, runM: [12, 40], row: { plant: 'hydrangea', pitchM: 1.45, share: 0.95, from: 13.4, to: 14.4, heightM: [0.95, 1.4], wide: [0.6, 0.72], drift: null } } as const;
export const VERGE_DAYLILIES = {
  share: 0.45,
  rows: [
    { plant: 'daylilies', pitchM: 2.1, share: 0.75, from: 17.6, to: 19.4, heightM: [0.75, 0.95], wide: [0.85, 1.1], drift: [17, 0.48] },
    { plant: 'daylilies', pitchM: 2.3, share: 0.7, from: 14.2, to: 17, heightM: [0.7, 0.9], wide: [0.85, 1.1], drift: [14, 0.55] },
  ],
} as const;
/**
 * The wild growth all along the verge (#302, world/wayside.ts), under and between the stretches' own plants: rows
 * `rowM` deep from one distance to another, a place to stand every `pitchM` along the line. `thick`: thick and thin
 * places about `longM` long, with gaps of their own in each row of about `gapM`; under `bare` of their noise nothing grows,
 * over `closed` all of it. It keeps `troughM` from the middle of the cables' trough, and is no higher than `beforePostsM`
 * before a post. Along the land's edge it is never thinner than `edge`. From next to the line to its outer edge it is `nearer` of its height.
 * Goldenrod, over a man's head, stands only where the line has climbed (from none to all of it over `raisedM`) and one looks down on it.
 */
export const WAYSIDE = { from: 12.3, to: 19.7, rowM: 1.23, pitchM: 0.9, thick: { longM: 47, gapM: 6.5, bare: 0.2, closed: 0.4 }, troughM: 0.45, beforePostsM: 0.3, edge: 0.6, nearer: [0.75, 1.1], raisedM: [1, 2.6] } as const;
/** How much of it a stretch of each kind has (`share` of the places), how tall it is against its own, and how far out it begins (m): low where it is mown, beyond the stones where they lie. */
export const WAYSIDE_GROWN = {
  mown: { share: 0.95, tall: 0.8, from: 0 },
  gravel: { share: 0.8, tall: 0.85, from: 15.6 },
  weeds: { share: 0.8, tall: 1, from: 0 },
  susuki: { share: 0.7, tall: 0.9, from: 0 },
  kudzu: { share: 0.4, tall: 0.9, from: 0 },
} as const;
/**
 * What grows on a farm track where it comes in over the verge, a tuft each `stepM` of its way in rows across it (`at`, a share of its width: its
 * edges, and the middle between its ruts), in this `share` of the places; how far one may hang over a rut (`overM`), and the most it is wide by its
 * height (m); and what stands before the mouth of a ditch beside it, across that and `before` its end (m).
 */
export const WAYSIDE_TRACK = {
  stepM: 0.62,
  overM: 0.26,
  mostWideM: 0.62,
  rows: [
    { at: 0.5, share: 0.85, heightM: [0.24, 0.46] },
    { at: -0.05, share: 0.75, heightM: [0.45, 0.85] },
    { at: 1.05, share: 0.75, heightM: [0.45, 0.85] },
  ],
  leafy: ['daisies', 'broadleaves', 'dayflowers', 'broadleaves'],
  mouth: [
    { at: 0.12, before: 0.12, heightM: [0.6, 0.85], plant: 'grasses' },
    { at: 0.86, before: 0.16, heightM: [0.55, 0.8], plant: 'grasses' },
    { at: 0.5, before: 0.3, heightM: [0.5, 0.65], plant: 'broadleaves' },
  ],
} as const;
/** What it is made of: how tall each is (m), half how wide as a share of that, and how long its drifts are (m; none: it grows everywhere). */
export const WAYSIDE_PLANTS = {
  grasses: { heightM: [0.5, 1.3], wide: [0.85, 1.25], driftM: null },
  broadleaves: { heightM: [0.42, 0.85], wide: [0.9, 1.3], driftM: null },
  shoots: { heightM: [0.7, 1.45], wide: [0.55, 0.72], driftM: 31 },
  goldenrod: { heightM: [1.9, 2.9], wide: [0.42, 0.52], driftM: 29 },
  daisies: { heightM: [0.55, 0.85], wide: [0.65, 0.85], driftM: 23 },
  dayflowers: { heightM: [0.4, 0.6], wide: [0.95, 1.25], driftM: 19 },
  horsetails: { heightM: [0.5, 0.8], wide: [0.7, 0.9], driftM: 27 },
  foxtails: { heightM: [0.7, 1.1], wide: [0.65, 0.85], driftM: 37 },
} as const;
/** How much of each there is by what lies beyond (shares of their sum; a drift's count four times over within it). */
export const WAYSIDE_ODDS = {
  paddies: { grasses: 4, broadleaves: 2, shoots: 1.2, goldenrod: 2.2, daisies: 0.9, dayflowers: 1, horsetails: 1.1, foxtails: 1.4 },
  village: { grasses: 3, broadleaves: 2.6, shoots: 0.7, goldenrod: 1.2, daisies: 1.8, dayflowers: 1.4, horsetails: 0.5, foxtails: 1.1 },
  forest: { grasses: 2.4, broadleaves: 3.2, shoots: 2, goldenrod: 1.8, daisies: 0.5, dayflowers: 1, horsetails: 0.8, foxtails: 0.4 },
  river: { grasses: 4, broadleaves: 1.8, shoots: 1.7, goldenrod: 2.2, daisies: 0.8, dayflowers: 0.7, horsetails: 1.3, foxtails: 1 },
  coast: { grasses: 4.4, broadleaves: 1.6, shoots: 1, goldenrod: 1.4, daisies: 1.3, dayflowers: 0.4, horsetails: 0.3, foxtails: 1.6 },
  mountain: { grasses: 2.6, broadleaves: 3, shoots: 2.2, goldenrod: 1.8, daisies: 0.8, dayflowers: 0.6, horsetails: 0.5, foxtails: 0.6 },
} as const;
/** The verge's ground under it: how much of its light is left, and where its own noise runs over into bare earth. */
export const WAYSIDE_GROUND = { shade: 0.8, bare: [1.24, 1.5] } as const;
/** The few that stand out over it, one place every `everyM` taken by `share` of them: a clump of mugwort gone up, a hydrangea by itself. */
export const WAYSIDE_LONE = [
  { plant: 'shoots', everyM: 21, share: 0.5, lateral: [16.4, 19.6], heightM: [1.2, 1.7], wide: [0.55, 0.7] },
  { plant: 'hydrangea', everyM: 74, share: 0.45, lateral: [16.8, 18.8], heightM: [0.95, 1.35], wide: [0.6, 0.74] },
] as const;
/**
 * The line's own posts: a white distance post every `everyM`, and now and then a gradient post, with an
 * arm to either side, one place in every `gradientM` that has one by this share. Their distance from the line and their height (m).
 */
export const LINE_POSTS = { everyM: 500, gradientM: 420, share: 0.6, lateral: 13.5, distanceM: 0.95, gradientHeightM: 1.55, halfM: 0.075, armM: 0.62 } as const;

/**
 * The middle band's nominal rows across the line (m): a block of the land use (world/landuse.ts)
 * has three rows, meeting near these edges (LANDUSE_ROW_EDGES), and a parcel's row is the one its
 * near edge lies in (world/landuse.ts, parcelRow).
 */
export const GROUND_ROW_EDGES: readonly number[] = [MIDDLE_BAND_MIN, 48, 90, MIDDLE_BAND_MAX];
/**
 * How far the near band's grass runs on under the nearest row of parcels, beyond
 * MIDDLE_BAND_MIN (m): NEAR_GROUND_OUTER.
 */
export const FIELD_INNER_JITTER = 3.5;
/** Share of farmland parcels that are rice paddy blocks; the rest are dry fields. */
export const PADDY_SHARE = 0.65;

/**
 * Far ridge layers, nearest first: lateral depth, sample step, noise wavelength, height range (m).
 * In the mountain biome, round tunnels, a layer rises above its range: its heights lie between
 * minHeight and maxHeight · (1 + MOUNTAIN_RIDGE_RAISE[layer]) (world/generate.ts, ridgeHeight). Along
 * some stretches the two farther ones rise into MOUNTAINS, whose crests their short steps are for.
 * A layer's `swell` varies its rise above minHeight over long stretches: between `low` of it and
 * all of it, over noise of its own wavelength. The two nearer ones are wooded hills (WOODED_HILLS, below), and this is no more
 * than the bound they keep to before a range.
 */
export const RIDGE_LAYERS: readonly {
  readonly depth: number;
  readonly step: number;
  readonly wavelength: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly swell?: { readonly wavelength: number; readonly low: number };
}[] = [
  { depth: 300, step: 5, wavelength: 40, minHeight: 4, maxHeight: 26, swell: { wavelength: 380, low: 0.1 } },
  { depth: 450, step: 20, wavelength: 320, minHeight: 10, maxHeight: 48 },
  { depth: 1100, step: 20, wavelength: 700, minHeight: 31, maxHeight: 105 },
  { depth: 2400, step: 25, wavelength: 1500, minHeight: 74, maxHeight: 230 },
];

/**
 * The wooded hills that the two nearer ridges are (#353; world/hills.ts), nearest first: one in a cell of `cellM` at most, `stray` of
 * it about its middle, by this `share` where the land is shut in; how high, and how far to either side they reach (m); and how
 * many have a shoulder. Between them stands a line of trees, no higher than `lineM`, and in copses up to `copseM` more. The land lies open and shut in
 * by turns, over noise about `lengthM` long: none under `from`, all over `to`.
 *
 * No treetop on them reaches the lower edge of the night's moon (palette.ts, NIGHT), whatever place it stands over: that sets the
 * tallest. Where a range of MOUNTAINS shows, within `beforeM` of its ends too, over `easeM`, they stand nowhere higher
 * than the ridge that is there by noise alone (world/ridges.ts), before which the range was placed.
 *
 * Before each hill lies a spur of it, at most `spur` of the crest's height, and along the nearer ones' foot a belt of trees, `beltM` high.
 */
export const WOODED_HILLS = {
  open: { lengthM: 1500, from: 0.33, to: 0.47 },
  layers: [
    { cellM: 210, stray: 0.7, share: 0.95, heightM: [17, 25.1], reachM: [44, 112], shoulder: 0.55, lineM: 7, copseM: 4, beltM: [4, 8] },
    { cellM: 250, stray: 0.7, share: 1, heightM: [25, 38.5], reachM: [56, 140], shoulder: 0.6, lineM: 10, copseM: 5, beltM: [0, 0] },
  ],
  range: { beforeM: 860, easeM: 200 },
  spur: 0.78,
} as const;

/**
 * The mountains (#272; world/mountains.ts). One in `share` of the line's `cellM` cells has a range, `halfM` to either side of
 * its middle, rising out of the plain's own ridges over `easeM`: kilometres, as the farthest ridge slides by so slowly.
 * Its middle is the one of `places` in the cell with the most open land before it, `viewM` to either side; where none is as
 * open as `openFrom` (0–1), the cell has no range, for nobody would see it.
 *
 * A range is one of `kinds`: a cone with a shoulder, a long broken crest, or twin peaks. `leadM` is how high its leading peak
 * stands (m). In each of its ridge `layers` it has these peaks, the leading one first in the farthest: how far off the
 * middle, to the side that layer leans to or (below 0) the other; how high, as a share of the leading peak; and how far
 * out its flank has fallen to about a third (m). The foothills stand across the peak's flanks, high enough to clear the
 * woods before them and, as the eye sees them, always lower than the peak (0.45 of its height would look as high). A
 * peak's tip is round over `tipM`, two hills meet in a saddle filled by some `saddleM`, no lower
 * than `floor` of the plain's own ridge (at most the second share of the layer's leading peak), and the crest loses up to `rough`
 * of its height between spurs of `spurM`. The highest leading peak stands about a third of the way from the horizon to the
 * top of the view (under half of the way up the window as the rider sees it), and its tip just under the middle of the
 * night's moon (palette.ts, NIGHT), so that at most the lower half of the moon goes behind it.
 */
export const MOUNTAINS = {
  cellM: 13_000,
  share: 0.95,
  places: 14,
  viewM: 1100,
  openFrom: 0.45,
  halfM: [2900, 3700],
  easeM: 1500,
  tipM: 40,
  saddleM: 9,
  floor: [0.8, 0.7],
  layers: [
    { layer: 3, rough: 0.32, spurM: 430 },
    { layer: 2, rough: 0.3, spurM: 260 },
  ],
  kinds: [
    {
      leadM: [260, 274],
      peaks: {
        3: [
          { offM: [-150, 150], high: [1, 1], flankM: [480, 1000] },
          { offM: [330, 640], high: [0.74, 0.9], flankM: [500, 900] },
          { offM: [-1200, -650], high: [0.66, 0.84], flankM: [600, 1000] },
          { offM: [1000, 1500], high: [0.6, 0.8], flankM: [600, 1000] },
          { offM: [-2100, -1700], high: [0.5, 0.7], flankM: [600, 1000] },
          { offM: [1900, 2300], high: [0.5, 0.7], flankM: [600, 1000] },
        ],
        2: [
          { offM: [150, 500], high: [0.35, 0.41], flankM: [380, 700] },
          { offM: [-900, -450], high: [0.28, 0.38], flankM: [350, 600] },
          { offM: [1100, 1600], high: [0.3, 0.4], flankM: [450, 700] },
          { offM: [-1900, -1400], high: [0.28, 0.38], flankM: [450, 700] },
        ],
      },
    },
    {
      leadM: [240, 262],
      peaks: {
        3: [
          { offM: [-350, 350], high: [1, 1], flankM: [500, 900] },
          { offM: [650, 950], high: [0.82, 0.92], flankM: [600, 1000] },
          { offM: [-950, -650], high: [0.8, 0.92], flankM: [600, 1000] },
          { offM: [1300, 1700], high: [0.76, 0.9], flankM: [600, 1000] },
          { offM: [-1800, -1350], high: [0.74, 0.88], flankM: [600, 1000] },
          { offM: [2000, 2400], high: [0.6, 0.76], flankM: [600, 1000] },
        ],
        2: [
          { offM: [-250, 250], high: [0.36, 0.41], flankM: [450, 800] },
          { offM: [700, 1050], high: [0.3, 0.39], flankM: [400, 650] },
          { offM: [-1100, -700], high: [0.3, 0.39], flankM: [400, 650] },
          { offM: [1500, 2000], high: [0.3, 0.4], flankM: [450, 700] },
        ],
      },
    },
    {
      leadM: [252, 272],
      peaks: {
        3: [
          { offM: [-450, -250], high: [1, 1], flankM: [420, 700] },
          { offM: [250, 500], high: [0.86, 0.93], flankM: [420, 750] },
          { offM: [-1500, -1100], high: [0.6, 0.78], flankM: [600, 1000] },
          { offM: [1100, 1500], high: [0.6, 0.78], flankM: [600, 1000] },
          { offM: [-2200, -1900], high: [0.5, 0.7], flankM: [600, 1000] },
          { offM: [1900, 2300], high: [0.5, 0.7], flankM: [600, 1000] },
        ],
        2: [
          { offM: [-150, 250], high: [0.34, 0.4], flankM: [350, 600] },
          { offM: [650, 1000], high: [0.3, 0.4], flankM: [380, 650] },
          { offM: [-1000, -650], high: [0.28, 0.38], flankM: [380, 650] },
          { offM: [-2000, -1500], high: [0.28, 0.38], flankM: [450, 700] },
        ],
      },
    },
  ],
} as const satisfies {
  readonly layers: readonly { readonly layer: 2 | 3; readonly rough: number; readonly spurM: number }[];
  readonly kinds: readonly {
    readonly leadM: readonly [number, number];
    readonly peaks: Readonly<Record<2 | 3, readonly { readonly offM: readonly [number, number]; readonly high: readonly [number, number]; readonly flankM: readonly [number, number] }[]>>;
  }[];
  readonly [key: string]: unknown;
};

// Line layout (world/biomes.ts, world/line.ts)
//
// The line is planned in segments, one station each, laid end to end from distance 0 (a
// segment boundary) both ways. A segment is one to STRETCHES_MAX countryside stretches (paddies,
// forest, river valley, coast or mountain) followed by a village stretch round its station, so
// a station comes every 2–4 km. Each stretch has one biome; biomes blend over
// BIOME_TRANSITION_M centred on each stretch boundary, and a stretch's "core" (at least half the
// transition in from both ends) is that biome alone. Features (stations, crossings, tunnels,
// bridges) are world-distance intervals placed per segment from hash(seed, segment):
// stations in a village core, tunnels in a mountain core, bridges in a river-valley core, and
// crossings in paddies, forest, coast or village stretches, never overlapping and always at
// least FEATURE_SPACING_M apart.

/** Nominal segment length and the ± jitter of every segment boundary but the origin's (m). */
export const LINE_SEGMENT_M = 3000;
export const LINE_SEGMENT_JITTER_M = 400;
/** Biomes blend over this length (m), centred on each stretch boundary; no stretch is shorter. */
export const BIOME_TRANSITION_M = 300;
/** Length range of the village stretch that ends every segment, round its station (m). */
export const VILLAGE_LENGTH_MIN_M = 700;
export const VILLAGE_LENGTH_MAX_M = 1000;
/** Shortest countryside stretch (m), and the most countryside stretches in one segment. */
export const STRETCH_MIN_M = 600;
export const STRETCHES_MAX = 3;
/**
 * Relative odds of each countryside biome for a stretch (no stretch repeats the one before it
 * in its segment). Villages come only with stations.
 */
export const COUNTRYSIDE_ODDS: Readonly<Record<'paddies' | 'forest' | 'river' | 'coast' | 'mountain', number>> = {
  paddies: 3,
  forest: 2,
  river: 1.5,
  coast: 1.5,
  mountain: 2,
};
/** Distance between the biome samples of a chunk description (m); divides CHUNK_LENGTH. */
export const BIOME_SAMPLE_STEP = 20;

/** Least gap between the extents of any two features (m). */
export const FEATURE_SPACING_M = 30;
/** Poles and fence posts keep at least this far clear of every feature's extent (m). */
export const FEATURE_CLEARANCE_M = 1;
/** Length of the two-car train (m); every platform is longer. */
export const TRAIN_LENGTH_M = 40;
/**
 * Platform length range (m): long enough that the whole train is alongside with the window at
 * the platform's middle wherever the seat is in it.
 */
export const PLATFORM_LENGTH_MIN_M = 70;
export const PLATFORM_LENGTH_MAX_M = 100;
/** A station's stop point lies this far before its segment's end (m), so stations are 2–4 km apart. */
export const STOP_BEFORE_SEGMENT_END_MIN_M = 300;
export const STOP_BEFORE_SEGMENT_END_MAX_M = 450;
/** Station spacing the layout guarantees (m), stop point to stop point. */
export const STATION_SPACING_MIN_M = 2000;
export const STATION_SPACING_MAX_M = 4000;
/**
 * The side a stopped train's doors open on, in the direction of travel. On the right the platform
 * is the one in the window. On the left it is behind the rider, and the line has a passing loop
 * there: a second track on the window side, and across it a platform of its own, which the window
 * looks at. Of every STATION_DOORS_BLOCK stations in a row, STATION_DOORS_LEFT open on the left.
 */
export const STATION_DOORS_BLOCK = 5;
export const STATION_DOORS_LEFT = 2;
/** The passing loop: how far its track lies from the main line's (m, centre to centre) along the platform. */
export const LOOP_TRACK_SPACING_M = 4;
/**
 * How far beyond each end of the platform it leaves the main line (m), over turnouts. Within the
 * spacing every feature keeps from the next, so no crossing, tunnel or bridge cuts it and nothing
 * on the line moves for it.
 */
export const LOOP_LEAD_M = FEATURE_SPACING_M;
/** Between the rails (m): where the loop's track is this far off, its rail crosses the main line's, at the turnout's frog. */
export const TRACK_GAUGE_M = 1.067;
/**
 * The other train (#177; world/meetings.ts, render/otherTrain.ts): two cars and the coupling between them, and its
 * body's half-width (m). It keeps the loop's gauge (GAUGE_BODY_HALF_WIDTH) with room to spare.
 */
export const OTHER_TRAIN_CAR_M = 18.6;
export const OTHER_TRAIN_COUPLING_M = 0.62;
export const OTHER_TRAIN_M = 2 * OTHER_TRAIN_CAR_M + OTHER_TRAIN_COUPLING_M;
export const OTHER_TRAIN_HALF_WIDTH_M = 1.42;
/**
 * Where it is met, and when (s from our stop). `shares`: of the stations with a loop, how many have each kind of
 * meeting (the rest have none). `through`: when its front passes the middle of our window, and how fast it runs
 * (m/s, 47 to 58 km/h). `stops`: when it comes to rest, well before we leave. `waits`: when it pulls away, soon
 * enough to be gone well before we do. `rate`: how hard it brakes and pulls (m/s²). `rest`: how far ahead of the
 * middle of our window its front stands (m), a window of its own across from ours; the train that stops is passed at
 * more of its length as we leave, the one that waits as we arrive. `reach`: how far either side of our window it is
 * drawn at all (m), farther than it is seen, for its shadow and its light.
 */
export const MEETING = {
  shares: { through: 0.25, stops: 0.25, waits: 0.25 },
  through: { at: [6.5, 8], speed: [13, 16] },
  stops: { at: [13, 14] },
  waits: { at: [3.5, 4.5] },
  rate: 0.85,
  rest: { stops: -9.01, waits: 9.01 - OTHER_TRAIN_M },
  reach: 30,
} as const;
/**
 * A level crossing: the road's width along the line, and the apron each side of it that holds
 * the barrier masts and warning lights (m). The crossing's extent is the road plus both aprons.
 */
export const CROSSING_ROAD_WIDTH_M = 5;
export const CROSSING_APRON_M = 3;
/** Most crossings in one paddies, forest or coast stretch (a village has one, before its station). */
export const CROSSINGS_PER_STRETCH_MAX = 2;
/** Tunnel and bridge length ranges (m), each clipped to its stretch's core. */
export const TUNNEL_LENGTH_MIN_M = 150;
export const TUNNEL_LENGTH_MAX_M = 800;
export const BRIDGE_LENGTH_MIN_M = 60;
export const BRIDGE_LENGTH_MAX_M = 160;

/**
 * The opening stretch. From where a ride begins, standing at the last station before distance 0
 * (world/line.ts, `openingStation`), it passes a crossing, a village and a tunnel and stops at the next
 * station within OPENING_STOP_BY_S at cruise speed (PLAN §9 Phase 2, "done when").
 * OPENING_STOP_RESERVE_S of that is kept for the stops themselves: the opening dwell, the time pulling
 * away and braking lose against cruising, and the dwell (the ride planner's numbers must fit in it). So
 * the next station's stop point, and every feature before it, lies within OPENING_STRETCH_M
 * (4 km) of the opening one's, for every seed.
 */
export const OPENING_STOP_BY_S = 300;
export const OPENING_STOP_RESERVE_S = 60;
export const OPENING_STRETCH_M = CRUISE_SPEED * (OPENING_STOP_BY_S - OPENING_STOP_RESERVE_S);
/**
 * Segment 0, from distance 0, is always paddies (with one crossing), then mountain (with a
 * tunnel), then the village round its station: the paddies' length range, the crossing
 * centre's range and the village's length range (m), and the longest opening tunnel.
 */
export const OPENING_PADDIES_MIN_M = 800;
export const OPENING_PADDIES_MAX_M = 1100;
export const OPENING_CROSSING_MIN_M = 250;
export const OPENING_CROSSING_MAX_M = 600;
export const OPENING_VILLAGE_MAX_M = 800;
export const OPENING_TUNNEL_MAX_M = 500;

/**
 * A line the page picks by itself comes to the sea within this of where the ride begins (m), at cruise speed and with the
 * stops some ten minutes at most (#344). About every second seed's does; this many are drawn at most, and then the one whose sea is nearest stands.
 */
export const FIRST_COAST_MAX_M = 8000;
export const SEED_DRAWS_MAX = 20;

// River valleys and bridges (world/river.ts)
//
// Every bridge (world/line.ts) carries the line over a river valley. The rail stays level; the
// ground drops from each abutment down a valley side to the valley floor, and the river runs
// across the line in a channel cut into the floor, well inside the bridge, then away from the
// window out to the far tree line. Near the line the river runs straight under the bridge;
// further out it meanders, and the valley rises back to the ground datum at the middle band's
// outer edge, where the far plain takes over.

/** How far the valley floor lies below the ground datum at the line (m), per bridge. */
export const RIVER_VALLEY_DEPTH_MIN_M = 3.5;
export const RIVER_VALLEY_DEPTH_MAX_M = 5.5;
/** Length along the line of each valley side, from an abutment down to the floor (m). */
export const RIVER_VALLEY_SIDE_M = 10;
/** Width of the gravel bank either side of the water (m). */
export const RIVER_GRAVEL_M = 3;
/** Least floor between a valley side's foot and the gravel bank (m): room for a pier. */
export const RIVER_BANK_MARGIN_M = 4;
/** Width range of the water at the line (m), each clipped to what the bridge leaves room for. */
export const RIVER_WIDTH_MIN_M = 12;
export const RIVER_WIDTH_MAX_M = 34;
/** The water surface lies this far below the valley floor (m). */
export const RIVER_WATER_BELOW_FLOOR_M = 0.6;
/** Largest meander either side of the channel's line, its wavelength, and how far out it runs straight (m). */
export const RIVER_MEANDER_M = 9;
export const RIVER_MEANDER_WAVELENGTH_M = 260;
export const RIVER_STRAIGHT_M = 40;
/** The valley rises from its full depth back to the ground datum between these lateral distances (m). */
export const RIVER_VALLEY_LEVEL_FROM_M = 60;
export const RIVER_VALLEY_LEVEL_TO_M = 150;
/** The river runs out to here (m): the far tree line (RIDGE_LAYERS[0]) hides it beyond. */
export const RIVER_REACH_M = 300;
/**
 * What each river has of its own (world/river.ts, world/riverside.ts; #197), by its seed: how wide its bars of
 * gravel are at most on either side (m), swelling and drawing in along it by `uneven` of that, and how far its
 * waterline strays with them (m); the share of rivers with a dyke along the valley on a side, a weir, and a road's
 * bridge farther up. The dyke stands on the land beside the valley, inside the clearance the fields keep
 * (VILLAGE_FEATURE_CLEARANCE_M): its height, its foot's and its crest's distance from the valley's edge (m), and
 * where going out it has risen from the railway's land and sunk to the plain again. A weir is a sill across the
 * water, `at` this far out, `dropM` high, its face `runM` long, with white water for `foamM` below it.
 */
export const RIVER_LOOK = {
  barM: [3.5, 17],
  uneven: 0.45,
  strayM: 3.4,
  dyke: { share: 0.6, heightM: [1.3, 1.9], footM: 5.6, crestM: [3.6, 1.5], from: [12.5, 25], to: [118, 150] },
  weir: { share: 0.4, at: [46, 62], dropM: [1, 1.5], runM: 1.1, foamM: 15 },
  road: { share: 0.38, at: [96, 128], deckM: 3.4, wideM: 6.5, spanM: 10 },
} as const;
/**
 * What lies and grows along a river (world/riverside.ts): its boulders, how many, where and how big; its reeds, in
 * runs along the water; the rough grass on the valley's floor; and which rivers' banks have willows or bamboo. By a weir
 * the whole floor steps up with the water, in one straight line (world/river.ts, floorHeight): what breaks its edge
 * (`RIVER_BROW`) is a plant every `pitchM` wherever a noise `everyM` long is over `from`, one by itself at every `alone`th
 * place between, and on the gravel a stone at a share (`stones`) of the places `stoneM` apart.
 */
export const RIVER_STONES = { count: [26, 54], lateral: [19, 105], scale: [0.3, 1.7] } as const;
export const RIVER_REEDS = { pitchM: 1.25, lateral: [18, 112], heightM: [1.5, 2.5], run: { everyM: 13, from: 0.62, lush: 0.3 } } as const;
export const RIVER_WEEDS = { patches: [38, 50], each: 18, acrossM: [5, 15], deep: 0.16, lateral: [17, 110], heightM: { weeds: [1, 1.9], reeds: [1.5, 2.4], susuki: [1.5, 2.3], kudzu: [0.9, 2] } } as const;
export const RIVER_BROW = { pitchM: 1.1, everyM: 6, from: 0.28, alone: 4, heightM: { weeds: [1, 1.7], kudzu: [1, 1.6], susuki: [1.3, 2] }, stoneM: 1.5, stones: 0.75 } as const;
export const RIVER_TREES = { willow: 0.5, bamboo: 0.3, lateral: [38, 100] } as const;
/** Where the valley has levelled out, the water lies this far above the far plain (m). */
export const RIVER_WATER_LIFT_M = 0.08;
/**
 * The bridge, a deck plate girder under the track, heights from the rail top (m). The girder
 * lies below the gauge's track bed, its top just under the bed's bottom; the walkway and its
 * railing run along the window side beyond the underframe and the car body.
 */
export const BRIDGE_GIRDER_HALF_WIDTH = 1.2;
export const BRIDGE_GIRDER_TOP = -0.55;
export const BRIDGE_GIRDER_DEPTH = 1.7;
export const BRIDGE_WALKWAY_LATERAL_MIN = 1.75;
export const BRIDGE_WALKWAY_LATERAL_MAX = 2.4;
export const BRIDGE_WALKWAY_TOP = -0.3;
export const BRIDGE_WALKWAY_THICKNESS = 0.12;
/** The railing's top above the rail top, its post spacing and post size (m). */
export const BRIDGE_RAILING_TOP = 0.95;
export const BRIDGE_RAILING_POST_SPACING = 2;
export const BRIDGE_RAILING_SIZE = 0.06;
/** Concrete piers: longest girder span between them over dry ground, and their size (m). */
export const BRIDGE_SPAN_MAX_M = 22;
export const BRIDGE_PIER_LENGTH = 1.2;
export const BRIDGE_PIER_HALF_WIDTH = 1.7;
/** How far a pier stands clear of the gravel bank (m). */
export const BRIDGE_PIER_CLEARANCE_M = 1;
/** Length of an abutment along the line, inside the bridge's end, and its half-width (m). */
export const BRIDGE_ABUTMENT_M = 2;
export const BRIDGE_ABUTMENT_HALF_WIDTH = 3.2;

// The coast (world/coast.ts)
//
// Where the coast weight (world/biomes.ts) passes COAST_SEA_THRESHOLD, the sea comes in from
// beyond the far band: its waterline closes in continuously as the weight rises, from
// SEA_OUTER_M at the threshold to SHORE_NEAR_M in the coast's core, with a sand beach on its
// landward side and a low sea wall behind the beach. The far ridges run down to it in
// headlands (HEADLANDS), so in a coast's core the sea runs out to the horizon.

/** Coast weight above which the sea is present. */
export const COAST_SEA_THRESHOLD = 0.5;
/**
 * How each far ridge layer (RIDGE_LAYERS) comes down to the sea at a coast's either end: it falls
 * from its whole height `inlandM` before the coast's edge to its point `outM` past it (never past
 * HEADLAND_MOST of the coast), each a headland's own by up to HEADLAND_SPREAD of it, over hills and
 * saddles about `knollM` long that take up to `bite` of its height. The farther the longer: the window
 * shows kilometres of a far one, and over a short fall it would look sawn off.
 */
export const HEADLANDS: readonly { readonly inlandM: number; readonly outM: number; readonly knollM: number; readonly bite: number }[] = [
  { inlandM: 220, outM: 150, knollM: 60, bite: 0.45 },
  { inlandM: 380, outM: 170, knollM: 95, bite: 0.55 },
  { inlandM: 800, outM: 230, knollM: 190, bite: 0.65 },
  { inlandM: 1300, outM: 300, knollM: 330, bite: 0.7 },
];
export const HEADLAND_SPREAD = 0.3;
export const HEADLAND_MOST = 0.3;
/** Lateral distance of the waterline where the coast weight is 1 (m). */
export const SHORE_NEAR_M = 55;
/**
 * The sea's outer edge (m): out where the horizon is, 0.05° below it at the eye's height, and
 * inside the sky dome wherever it shows through the window.
 */
export const SEA_OUTER_M = 4500;
/**
 * Past either end of a coast the sea lies open still beyond its cape (world/coast.ts, openSea; #301), or a strip of flat land would run along all of
 * the horizon: from `fromM` out, just behind the nearest ridge, as far as `levelM` past the end of the coast's core, and from there so much farther out for every
 * `slant` m on, as far as the window sees past the cape; where it would begin beyond `toM` there is none. The far ridges stand in it as capes.
 */
export const OPEN_SEA = { fromM: 335, levelM: 260, slant: 0.9, toM: 2400 } as const;
/** Width of the beach on the landward side of the waterline (m). */
export const BEACH_WIDTH_M = 28;
/** The sea wall behind the beach: its height, flat top and seaward slope (m). */
export const SEA_WALL_HEIGHT_M = 0.6;
export const SEA_WALL_TOP_M = 0.7;
export const SEA_WALL_SLOPE_M = 1.2;
/**
 * The sea wall sinks into the bank as its distance from the line grows between these (m), so at each end of a coast, where
 * the shore turns away; from there on the sand runs out through the grass instead (render/watersideMaterial.ts).
 */
export const SEA_WALL_FADE_FROM_M = 26;
export const SEA_WALL_FADE_TO_M = 45;
/** A level crossing's road runs on to the beach through a gap in the sea wall, this much wider than the road each side (m). */
export const SEA_WALL_GAP_MARGIN_M = 1.5;
/** Village lots and forest trees keep this far inland of the sea wall's landward face (m). */
export const COAST_LAND_MARGIN_M = 2;
/** Step along the line at which an object's span is checked against the shoreline (m). */
export const COAST_LAND_STEP_M = 2;
/** The beach and the sea lie this far above the ground and the far plain they cover (m). */
export const SEA_LIFT_M = 0.06;
/** Distance between the coast's shoreline samples (m), short enough to round the turn at a coast's end; divides CHUNK_LENGTH. */
export const COAST_SAMPLE_STEP = 5;
/**
 * The shore (render/watersideMaterial.ts): its waterline wanders in and out of the coast's own line in waves, each so many
 * to a chunk, so far either way (m) and turned by so much (rad); a wave's period (s), how far up the sand one runs, how
 * far out they first show, how deep one's foam is and over how many metres the water pales towards the sand. Past
 * `seenM` from the line there is none of it. A harbour and what lies behind a breakwater have a shore as the coast's
 * line is, without the surf, and come to the open one over `easeM`. The open sand lies in long low dunes, their crests so far up
 * from the waterline (m), winding in so many waves to a chunk (`dunes`; world/coast.ts, duneAt).
 */
export const SHORE = {
  wander: [[2, 3.8, 1.1], [5, 2.6, 4], [11, 0.9, 2]],
  periodS: 7,
  runM: 7,
  breakM: 40,
  dunes: [[11.5, 2, 1.7], [18.5, 3, 0.4]],
  foamM: 8,
  shallowsM: 42,
  seenM: 80,
  easeM: 30,
} as const satisfies { readonly wander: readonly (readonly [rounds: number, m: number, turn: number])[]; readonly dunes: readonly (readonly [up: number, rounds: number, turn: number])[]; readonly [k: string]: unknown };

/**
 * The sea's strokes (render/water/seaPaint.ts, #301). Its rows are drawn as tall on screen as a painter has them: some pixels far
 * off, and past `nearM` in to the eye ever taller; an eye `eyeM` over it sees them so. `layers`: the rows to a doubling of
 * that, how many times as long as tall a stroke's place is, and how strong it is; the places come round every `wrapM` along the line. `upright`: how far one stands level to the eye instead of slanting off with the water's plane. One lives about `lifeS`.
 * `light`, `dark`: how far one takes the water to its lights and to its depths. Under them the waves all waters have tilt `calm` as much, and the water goes
 * from its shallows over its `mid` colour, so much of it, to the deep between `midM` out (m); a cloud's
 * shade is `cloud` as deep on it as on the land, and the stones on its bed show `bed` through its shallows.
 */
export const SEA_STROKES = {
  nearM: 160,
  eyeM: 6,
  layers: [[7, 9, 0.9], [12.5, 8, 1]],
  upright: 0.5,
  wrapM: 4800,
  lifeS: 5,
  calm: 0.5,
  mid: 0.86,
  midM: [36, 230],
  cloud: 0.5,
  bed: 0.7,
  light: 0.62,
  dark: 0.5,
} as const satisfies { readonly layers: readonly (readonly [rows: number, aspect: number, share: number])[]; readonly [k: string]: unknown };
/**
 * The light's path on the sea in sparks (#301): it lies on the light's side, no more than `aside` (deg) off the window's middle, wherever the
 * light stands; `wide`: how broad it is, far off and close by (the sine of the angle at which a third is left), `denser` how full.
 * Its kinds of spark, fine and broad, lie in `rows` to a doubling as the strokes do; close by, where a broad one would lie on the water like a scrap
 * of paper, a finer kind takes its place, from `near.from` to `near.to` of the way there. Under the path the water is `under` darker, so that it shows on a sea of the light's own gold too. One comes and goes in about `lifeS`, slow enough never
 * to flicker. `level`: how bright, as a multiple of the light's glow; `shade`: what is left of it before a cloud.
 */
export const SEA_GLITTER = {
  aside: 21,
  wide: [0.11, 0.2],
  denser: [1.25, 0.66],
  cell: [{ rows: 13, aspect: 7 }, { rows: 8, aspect: 7 }],
  near: { rows: 24, aspect: 8, from: 0.3, to: 0.62 },
  under: 0.2,
  lifeS: 3.2,
  level: 1.6,
  shade: 0.3,
} as const;

/**
 * What lies on a coast's open sand (world/beachThings.ts): the cells it is cut into, how far they keep from what else is
 * there (m), the share of the cells each thing takes, the rest bare; and the beach grass under the sea wall: one place
 * to stand every `pitchM`, in runs about `runM` long where a slow noise is over `over`, how far out and how tall (m); and more
 * along the crests of the dunes, where one is over `full` of its height, a `share` of the places taken, one in so many (`plumes`) by silver grass.
 */
export const BEACH_THINGS = {
  cellM: 32,
  keepM: 8,
  odds: { skiffs: 0.13, driftwood: 0.16, piles: 0.12, floats: 0.06 },
  grass: { pitchM: 1.7, runM: 12, over: 0.47, lateralM: [27.8, 33.5], heightM: [0.6, 1.15] },
  marram: { pitchM: 1.5, full: 0.45, share: 0.85, heightM: [0.6, 1.3], plumes: 0.16 },
} as const;

/**
 * What gives each coast its own picture (world/coastFeatures.ts): half the length of line each feature
 * takes (m; a pine belt's least and most), and how far it keeps from a crossing, a station, a
 * bridge or a tunnel. The window shows ±50 m at the shore: a harbour fills it once.
 */
export const COAST_FEATURE = {
  halfM: { pines: [75, 165], harbour: 48, breakwater: 56, islet: 34 },
  keepM: 14,
  /** The pines: their height, their crown's radius as a share of it, how many looks there are of one (render/vegetation/treePictures.ts), how far apart two of a clump stand and two clumps, and how many a clump holds. */
  pines: { heightM: [6.2, 11], crown: [0.37, 0.45], looks: 4, apartM: [3.4, 10.5], gapM: [17, 32], clump: [1, 5] },
} as const;
/**
 * The bay (world/bay.ts, #301): one coast in every `segments` of the line where the coasts have the room, a core at least `coreM`
 * long, and nothing within `clearM` behind it that its headland would stand on. Its waterline lies `inM` nearer than a beach's, at the foot of the sea wall.
 * Everything of the headland and the harbour is placed from the end of the core it stands at, on into the bay: the harbour takes
 * `harbourM` of the line, and the far ridge layers' own capes run out from there so far over the sea (`capeM`; 0: as at any coast).
 */
export const BAY = { segments: 9, coreM: 340, clearM: 330, inM: 18.4, harbourM: [-16, 136], capeM: [0, 0, 640, 1500] } as const;
/**
 * The way between the line and the sea (world/seaFront.ts, #301), at every bay and harbour and at a `share` of the breakwaters: the
 * sea wall stands `outM` farther out and is `heightM` high, and before it a lane runs along the coast, its near edge
 * and its width `laneM`, with grass and shrubs between the two. At either end they turn with the shore out to the sea: the wall
 * sinks as its distance from the line grows between `sinkM`, the lane runs on to `laneToM`, or in a bay to its wharf, and past `trackM` it is gravel where it goes to none. The land there is kept free for `landM` past the core.
 */
export const SEA_FRONT = { share: 0.6, outM: 8.4, heightM: 1.55, laneM: [26.9, 4.2], laneToM: 146, trackM: 62, sinkM: [36, 96], landM: 40 } as const;

/**
 * The fishing boats' lights on the horizon by night (render/fishingLights.ts): one in `share` of the
 * line's `cellM` cells at a coast, how far out they lie, the lamps' height and glow (m; per km out), and
 * how strong they and their paths on the water are. They come on last, as the dusk goes (`moment`).
 */
export const FISHING_LIGHTS = { cellM: 90, share: 0.2, lateralM: [1500, 3400], heightM: 5, haloM: 17, strength: 1.4, streak: 1.1, moment: 0.62, most: 32 } as const;

/**
 * The fireworks of a summer night (world/fireworks.ts, render/fireworks.ts): one in `share` of the line's `cellM` cells has a
 * show, over the sea or out behind a village, this far out (m). A volley goes up every `beatS`; in every round of `round` volleys the
 * `quick` ones before the last two, which are a pause, are small and quick. They open over the hills and under the car's straps (#305), as small and fine as so far off they are. A shell takes `riseS` to its height. It is seen as the stars come out (`stars`), and
 * heard at `hear` of full scale from `nearM` away, and from no farther along the line than `heardM`. `most` stars, glows and paths are drawn at once.
 */
export const FIREWORKS = {
  cellM: 7000,
  share: 0.5,
  lateralM: { sea: [1300, 1700], village: [1500, 2000] },
  heightM: [185, 262],
  radiusM: [48, 76],
  low: { heightM: [125, 170], radiusM: [22, 34] },
  beatS: 2.6,
  round: 24,
  quick: 5,
  riseS: 2.1,
  stars: [0.35, 0.8],
  halfWidthM: 2.2,
  strength: 4.2,
  most: 560,
  hear: 0.16,
  nearM: 1500,
  heardM: 3200,
} as const;

// The birds (world/birds.ts, render/birds.ts)
//
// The line is cut into cells; a share of them has something alive in it, one group a cell, so a
// rider at the cruise speed sees some every two or three minutes and never always.

export const BIRDS = {
  cellM: 800,
  /** The share of the cells with birds of the daylight, and with crows going home at dusk. */
  dayShare: 0.56,
  duskShare: 0.34,
  /** How often each of the day's is chosen, where the land has room for it. */
  odds: { egrets: 0.38, perched: 0.14, kite: 0.16, swallows: 0.32 },
  /** The hours they are out, as the hour's lampsOn: past the first of each pair and up to the second. */
  hours: { egrets: [-1, 0.6], perched: [-1, 0.6], kite: [-1, 0.12], swallows: [-1, 0.12], homing: [0.2, 0.8] },
  /** In rain harder than this (0–1) nothing flies, and of what stands only this share is still there. */
  shelter: { rain: 0.12, share: 0.45 },
  /** How much larger than life each is drawn: a swallow's own 33 cm would be a few pixels. */
  size: { egret: 1.25, crow: 1, homing: 1.6, kite: 1.8, swallow: 2.5 },
  /** The egrets' place: how far out (m), and how far from their paddy's edges they keep. */
  egrets: { lateralM: [21, 40], edgeM: 2, most: 3 },
  /** The wires the crows sit on (config.ts, WIRE_ATTACH_HEIGHTS), the lowest and the next, and how far apart they sit (m). */
  perched: { wires: [5, 4, 3], apartM: [0.55, 1.9], most: 6 },
  /** The kite's circle: how far out its middle lies and how high, its radius (m) and the time of a round (s), and how it banks (rad). */
  kite: { lateralM: [64, 88], heightM: [13, 18], radiusM: [9, 13], roundS: [13, 17], bank: 0.5 },
  /** The swallows' loops: their middle over the fields and, where there is a coast, over the water's edge, how far they reach along the line and out, how low and high they fly (m), and a loop's time (s). */
  swallows: { lateralM: [21, 29], shoreLateralM: [42, 50], alongM: 13, outM: 5, heightM: [0.7, 3.4], loopS: [7.5, 9.5], flock: [2, 4] },
  /** The crows going home: how far out and high, how fast (m/s), how long their way over a place is before the next are due (m), and how many come, and after them half as many, half a way behind. */
  homing: { lateralM: [42, 62], heightM: [7.5, 10], speed: 8, wayM: 260, flock: [6, 9] },
} as const;

// Water (render/water/waterShading.ts; its material numbers are materials.ts's WATERS)

/**
 * How the baked wave tiles lie on each water: `tileM`, a tile's length along the line (m;
 * divides CHUNK_LENGTH, so the waves join across chunks); `tilesPerDoubling`, the tiles out from
 * the line for each doubling of the distance (past WATER_NEAR_M), so farther waves are longer;
 * and `drift`, how far the swell and the ripples move a second, in tiles along the line and out
 * from it. A river runs out from under the line, the sea comes in to the shore, and a paddy's
 * still water only stirs. The ditches take the paddies'.
 */
export const WAVES = {
  paddy: { tileM: 20, tilesPerDoubling: 1, drift: { swell: [0.01, 0.01], ripple: [-0.013, 0.02] } },
  river: { tileM: 25, tilesPerDoubling: 1, drift: { swell: [0, -0.02], ripple: [0.01, -0.04] } },
  sea: { tileM: 40, tilesPerDoubling: 1, drift: { swell: [0, 0.035], ripple: [0.015, 0.06] } },
} as const;
/** The distance out from the line (m) over which the waves keep their size, before they grow with it. */
export const WATER_NEAR_M = 15;
/** The distance (m) at which a water's roughness and lean are half way to their far values. */
export const WATER_FAR_M = 120;
/** The ripples' tiles in one of the swell's, along the line (whole, so they too join across chunks) and out from it. */
export const WAVE_FINE = { along: 3, away: 2.5 } as const;

// The sun and the moon (render/hours.ts)
//
/** When, on the way from a sunlit hour to a moonlit one (0–1), the sun's last light is gone, and when the moon's first comes: between them the light changes its place, unseen. */
export const HANDOVER = { sunGone: 0.42, moonComes: 0.5 } as const;

// Structure gauge
//
// The space the train sweeps along the line, which no generated object may enter: a cross
// section, the same all along the line, centred on the track centreline (both sides), with
// heights measured from the rail top. It is the car body (with room for its sway) above the
// floor, the narrower underframe and bogies below it, and the track bed (rails, sleepers and
// ballast) under them. So a platform edge just below floor level, a tunnel wall or a bridge
// girder can stand close to the car without entering it, and only a surface laid on the track
// bed flush with the rail top (a crossing road's deck) may enter the bed.

/** The car body above the floor: half-width with its sway, and roof height above the rail top (m). */
export const GAUGE_BODY_HALF_WIDTH = 1.7;
export const GAUGE_BODY_TOP = 4.1;
/** Underframe and bogies, from the rail top up to the floor: half-width (m). */
export const GAUGE_UNDERFRAME_HALF_WIDTH = 1.5;
/** The track bed: half-width, and depth below the rail top (m). */
export const GAUGE_BED_HALF_WIDTH = 1.5;
export const GAUGE_BED_DEPTH = 0.5;
/** One box of the gauge's cross-section: |lateral| < halfWidth, bottom < height above rail top < top. */
export interface GaugePart {
  readonly name: 'body' | 'underframe' | 'bed';
  readonly halfWidth: number;
  readonly bottom: number;
  readonly top: number;
}
/* STRUCTURE_GAUGE itself follows the carriage's floor height, below. */

// Carriage and camera
//
// The carriage stays put and the world moves past it. The camera's eye at rest is the origin
// (PLAN §6), so everything the GPU draws near the view has small coordinates. Three.js world
// space: `x` runs along the line, `y` is up and `-z` is `lateral`, so the camera looks towards
// -z, out of the window. The train travels towards frame left (-x, TRAVEL_SCREEN_X): the window
// is on its right-hand side.
//
// - The carriage's rig (render/Carriage.ts) has its origin on the carriage floor, on the track
//   centreline: at (0, -CAMERA_EYE_ABOVE_FLOOR + heave, -CAMERA_ACROSS_AISLE), so its camera,
//   at (0, CAMERA_EYE_ABOVE_FLOOR, CAMERA_ACROSS_AISLE) inside it, rests at the origin. The rig
//   rolls and nods about its origin; its heading never changes.
// - The streamed world (render/World.ts) has its origin on the ground datum, on the track
//   centreline at the train's distance: at (0, -CAMERA_HEIGHT, -CAMERA_ACROSS_AISLE). Its
//   content sits at (x, height, -lateral) inside it, so a point `lateral` out from the track is
//   `lateral + CAMERA_ACROSS_AISLE` in front of the eye. Its `x` runs the way the train
//   travels, so the group is mirrored to it (scale.x = TRAVEL_SCREEN_X).
//
// The interior is a commuter car with longitudinal benches, seen across the aisle: the camera
// stands on the far side of the aisle and looks at the opposite wall, its bench, its window and
// the ads above it.

/**
 * Which way the train travels across the frame: -1, towards frame left (-x), as if the window
 * is on the train's right-hand side, so on a left-hand double track the opposite track lies
 * in front of it. The streamed world's group is mirrored by it (render/World.ts), its text
 * counter-mirrored; whatever moves with the direction of travel (the carriage's pitch and the
 * straps' swing along the line, the clouds' sway) takes its sign from it. The sun keeps its
 * place on screen, at frame right.
 */
export const TRAVEL_SCREEN_X = -1;
/** Height of the carriage floor above the rails' running surface (m). */
export const CARRIAGE_FLOOR_ABOVE_RAIL = 1.1;
/** The camera's eye height above the carriage floor (m). */
export const CAMERA_EYE_ABOVE_FLOOR = 1.4;
/**
 * How far the camera sits from the track centreline across the aisle, away from the window
 * (+z, m): on the far bench, back against its wall, so the bench below the window and the ads
 * above it fit the view around a big window.
 */
export const CAMERA_ACROSS_AISLE = 1.2;
/** Height of the carriage floor above the ground datum (m). */
export const CARRIAGE_FLOOR_HEIGHT = TRACK_BED_HEIGHT + CARRIAGE_FLOOR_ABOVE_RAIL;
/** Height of the camera's eye above the ground datum at rest (m): the world is drawn this far below the origin. */
export const CAMERA_HEIGHT = CARRIAGE_FLOOR_HEIGHT + CAMERA_EYE_ABOVE_FLOOR;
/**
 * The structure gauge's cross-section (see "Structure gauge" above), body first: the car body
 * from the floor up, the underframe from the rail top to the floor, and the track bed.
 */
export const STRUCTURE_GAUGE: readonly GaugePart[] = [
  { name: 'body', halfWidth: GAUGE_BODY_HALF_WIDTH, bottom: CARRIAGE_FLOOR_ABOVE_RAIL, top: GAUGE_BODY_TOP },
  { name: 'underframe', halfWidth: GAUGE_UNDERFRAME_HALF_WIDTH, bottom: 0, top: CARRIAGE_FLOOR_ABOVE_RAIL },
  { name: 'bed', halfWidth: GAUGE_BED_HALF_WIDTH, bottom: -GAUGE_BED_DEPTH, top: 0 },
];
/**
 * The camera looks level, but its frame is shifted down by this fraction of the view's height
 * (a lens shift, so verticals stay vertical): the horizon sits above the middle, the bench
 * frames the view below the window and the luggage rack and ads above it.
 */
export const CAMERA_VIEW_SHIFT = 0.09;
/**
 * Direction towards the light the carriage interior is shaded by, in world space (normalised
 * where used): the car's ceiling lights, in front of and above the wall the camera faces. The
 * wall (N·L about 0.68), the bench's backrest (about 0.81) and every top fall well inside the
 * lit band; faces turned along the line (+x about 0.2) in the middle band; undersides and the
 * other side in shadow. No flat face sits near a band edge.
 */
export const INTERIOR_LIGHT_DIRECTION: readonly [number, number, number] = [0.2, 0.7, 0.68];
/** Lateral distance from the track centreline to the inner face of the window-side wall (m). */
export const CARRIAGE_WALL_LATERAL = 1.4;
/** One seat's width along the bench (m): its seams fall every this many metres. */
export const BENCH_SEAT_WIDTH_M = 0.46;
/** The spacing of a car's windows along the line (m). */
export const TRAIN_WINDOW_PITCH_M = 5.2;
/**
 * The sun in the carriage (#66; render/light/cabin.ts):
 * - `benchElevationDeg`: the least height the bench sees the sun at. The true 12° sun passes over the
 *   seats and lands on the floor, below the frame; lifted, its light falls across the seats, as a
 *   painter would have it. Only the bench's: the window frame, the poles and the straps take the sun's own;
 * - `benchAcrossDeg`: the most height it sees it at with the sun behind, whose light comes in by the
 *   windows across the aisle: higher, it would fall on the floor, short of the seats. All of the car has it so;
 * - `fadeBelowDeg`: under this height of the sun its light in the car fades, to none at the horizon;
 * - `facing`: how squarely the sun faces the window (the cosine) for none of its light and for all.
 */
export const CABIN_SUN = { benchElevationDeg: 34, benchAcrossDeg: 24, fadeBelowDeg: 5, facing: [0.05, 0.3] } as const;
/** Outline width (CSS px) of the interior's poles, rails and straps. */
export const CARRIAGE_OUTLINE_WIDTH_PX = 1.35;
/**
 * The carriage's advertisements (render/posters/): the margin round each in their texture, a share of its width; the width (texels) of the
 * first, wordless printing, which the start waits for; and the longest wait (ms) for an idle moment to
 * print in, how long it prints at a time where none came (at the least, and as a share of the wait), and
 * the pause where a browser tells of none; and how long at a time under another season's veil, where no frame is looked at.
 */
export const POSTER_GUTTER = 1 / 48;
export const POSTER_FIRST_TEXELS = 144;
export const POSTER_IDLE = { waitMs: 120, lateMs: 16, lateShare: 0.25, elseMs: 30, veiledMs: 100 } as const;
/** How long (s) after the first picture the advertisements wait for their faces and their figures before they are printed at full size without what is not there. */
export const POSTER_LATE_S = 2;

// Sway and rail-joint bump. Both are functions of the distance travelled, scaled by speed.
//
/** Speed (m/s) at which the sway and bump reach their nominal amplitude; they grow past it. */
export const SWAY_REFERENCE_SPEED = CRUISE_SPEED;
/** Peak body roll (rad) and vertical heave (m) at the reference speed. */
export const SWAY_ROLL_RAD = 0.3 * (Math.PI / 180);
export const SWAY_HEAVE_M = 0.006;
/**
 * Wavelengths of the sway along the line (m): two incommensurate rolls and one heave, so the
 * motion never visibly repeats. At 60 km/h they are about 0.45, 1.25 and 1.2 Hz.
 */
export const SWAY_ROLL_WAVELENGTH_M = 37;
export const SWAY_ROLL_WOBBLE_WAVELENGTH_M = 13.3;
export const SWAY_HEAVE_WAVELENGTH_M = 14;

/**
 * Rail length between joints (m): two standard 25 m rails in one. Longer than the train (36 m from its
 * first axle to its last), so each joint is crossed by the whole of it, and then there is a rest.
 */
export const RAIL_JOINT_SPACING = 50;
/** Distance between the carriage's two bogie centres, and between a bogie's two axles (m). */
export const BOGIE_CENTRE_SPACING = 13.8;
export const BOGIE_AXLE_SPACING = 2.1;
/** How far the seat sits ahead of the carriage's centre (m), so the near bogie knocks louder. */
export const SEAT_AHEAD_OF_CENTRE = 3;
/** Distance past a joint at which an axle's jolt peaks (m); it dies away over a few times this. */
export const BUMP_RISE_M = 0.3;
/** Axle jolts fade with the axle's distance from the seat over this length (m). */
export const BUMP_FALLOFF_M = 8;
/** Peak vertical jolt (m) and pitch (rad) of the nearest axle's knock at the reference speed. */
export const BUMP_HEAVE_M = 0.006;
export const BUMP_PITCH_RAD = 0.08 * (Math.PI / 180);
/**
 * Peak vertical nod of the view (rad) at the nearest axle's knock at the reference speed: the
 * body rocks about the line's axis, so the world outside jumps against the interior, which
 * rides with the camera. Heave and pitch alone move it about a pixel; this is about 2 px at
 * 720p.
 */
export const BUMP_NOD_RAD = 0.18 * (Math.PI / 180);

/**
 * A turnout's jolts (world/loop.ts), against a rail joint's: smaller, for the straight way through is nearly
 * plain track.
 * - `knock`: the vertical knock at the blades and at the frog, as shares of a joint's;
 * - `lean`: how far each nudges the body sideways, as shares of the whole: towards the window at the
 *   blades, where the loop leaves on that side, and back again at the frog;
 * - `riseM`: a nudge peaks this far on (m), slower than a knock;
 * - `sideM`, `rollRad`: the whole nudge of the nearest axle at the reference speed: sideways, and leaning;
 * - `strapRad`: how far it swings the straps across.
 */
export const TURNOUT_JOLT = {
  knock: { blades: 0.2, frog: 0.5 },
  lean: { blades: 0.45, frog: -0.7 },
  riseM: 1.1,
  sideM: 0.003,
  rollRad: 0.05 * (Math.PI / 180),
  strapRad: 1.2 * (Math.PI / 180),
} as const;

// Hanging grab straps: pendulums that lag the body's sway and ring after each rail-joint knock.
//
/** Peak swing (rad) towards and away from the window, following the body's roll, at the reference speed. */
export const STRAP_SWAY_ACROSS_RAD = 4 * (Math.PI / 180);
/** Peak swing (rad) along the line from the roll's sideways wobble, at the reference speed. */
export const STRAP_SWAY_ALONG_RAD = 1.2 * (Math.PI / 180);
/** Swing (rad) along the line that the nearest axle's knock rings up, at the reference speed. */
export const STRAP_KNOCK_RAD = 2.5 * (Math.PI / 180);
/** A strap's pendulum lag behind the body (s), its swing period (s) and its ring's decay time (s). */
export const STRAP_LAG_S = 0.25;
export const STRAP_PERIOD_S = 1.15;
export const STRAP_DECAY_S = 0.7;

// The train's sound (src/audio/). Its voicing, what it is made of, is in src/audio/tone.ts.
//
/**
 * How the sound follows the ride (src/audio/motion.ts, src/audio/joints.ts):
 * - `leadS`: how far ahead of the audio clock each frame says where the train will be;
 * - `holdS`: how long the sound rolls on by itself from the last frame that said so, then waits. A
 *   little more than MAX_DT_S, the most the ride itself moves on after a stall;
 * - `resyncS`: the audio clock and the ride's this far apart (s) are set level at once, less is
 *   taken up a little (`follow`, a share) each frame;
 * - `latencyMaxS`: the most of the device's own delay that is made up for;
 * - `lateS`: a knock found later than this (s) is dropped;
 * - `jumpM`: a step back longer than this is a jump along the line, whose joints knock again.
 */
export const SOUND_SYNC = { leadS: 0.04, holdS: 0.13, resyncS: 0.04, follow: 0.08, latencyMaxS: 0.25, lateS: 0.08, jumpM: 6 } as const;
/**
 * While the page is out of sight nothing is drawn, and a ride that is heard goes on by the audio's own clock, a step
 * of about this long at a time (s). Well under `holdS`, so that the train is never left waiting for the next.
 */
export const SOUND_UNSEEN_STEP_S = 0.05;
/** How the sound comes and goes with pause and mute: the fades' time constants (s). */
export const SOUND_FADE = { inS: 0.15, outS: 0.03 } as const;
/**
 * The sound looks after itself (#246): every `everyS` it is seen to run, its clock to go on and its output to reach `leastPeak`,
 * which the quietest standing train at the lowest volume does ten times over. Dead for `patience` looks in a row it is made anew; each time in vain
 * it waits twice as long, up to `mostPatience`. Pressed within `againS` of a press that brought it back, the button turns it off.
 */
export const SOUND_WATCH = { everyS: 1, leastPeak: 1e-6, patience: 3, mostPatience: 60, againS: 5 } as const;

/** The station names' font and the advertisements' faces and figures, where one does not load (render/loading.ts): asked for again after `firstS`, then twice as long each time, up to `mostS`. */
export const LOAD_RETRY = { firstS: 5, mostS: 300 } as const;

// Chunk building and streaming (render/ChunkBuilder.ts, render/ChunkStreamer.ts)
//
// The builder lays a chunk out in the world group's frame (see "Carriage and camera"): `x`
// along the line (the train runs towards +x in it; the group is mirrored on screen by
// TRAVEL_SCREEN_X), `y` the height above the ground datum and
// `z = -lateral`, so the view side is -z. Seen from the eye, a point is `lateral +
// CAMERA_ACROSS_AISLE` deep.

/**
 * Tangent of the widest horizontal half field of view the streaming windows cover: about
 * 60°, a 3.7:1 view at the 50° vertical FOV, with room for camera sway. A band's window
 * reaches this times its farthest content's depth from the eye along the line each way. A wider
 * window (VIEW_WIDEST) needs no more: the land is seen through the carriage's window alone, at under 0.8.
 */
export const VIEW_HALF_WIDTH_TAN = 1.75;
/**
 * Lateral reach (m) of each band's content: the near grass, the paddies, the far plain. The
 * near grass runs on under the nearest fields, however far out each starts.
 */
export const NEAR_GROUND_OUTER = MIDDLE_BAND_MIN + FIELD_INNER_JITTER;
/** The near grass's outer edge sinks this far below the ground datum (m), so the fields draw over it where they overlap. */
export const NEAR_GROUND_SINK_M = 0.05;
export const FAR_PLAIN_OUTER = 2450;
/** A far chunk spans this many generated chunks, so a few far chunks cover the far band's view. */
export const FAR_CHUNK_SPAN = 8;
/** Build ahead of the view (m), per band, spread across frames. */
export const NEAR_BUILD_AHEAD_M = 200;
export const MIDDLE_BUILD_AHEAD_M = 200;
export const FAR_BUILD_AHEAD_M = 1600;
/** Keep a chunk this far behind the view (m) before recycling it, so it never pops at the edge. */
export const KEEP_BEHIND_M = 40;
/** Chunk builds per band per frame beyond those the view needs at once. */
export const CHUNK_BUILDS_PER_FRAME = 1;
/**
 * How the baked clumps (render/bakeMaps.ts, bakeRelief; 12 across the tile) lie on the land as
 * tussocks and clods (render/relief.ts): a tile's length along the line (m; divides CHUNK_LENGTH)
 * and its tiles for each doubling of the distance out from the line (past WATER_NEAR_M).
 */
export const LAND_CLUMPS = { tileM: 10, tilesPerDoubling: 1.8 } as const;
/** How much broader the swells are that the grass blades (render/vegetation/grass.ts) lie in: the same clumps, 40 m to a tile. */
export const LAND_SWELL = 4;
/** How much broader the forest floor's drifts of moss and litter are than those clumps. */
export const FOREST_SWELL = 2;
/**
 * How far (m) the grass before it grows in over another ground, at the most, in tongues (render/relief.ts, creep): the
 * railway's verge under the first trees of a forest or a grove, and the land's down the side of a river valley.
 */
export const GRASS_CREEP_M = { forest: 5, valley: 8 } as const;
/**
 * A dry field's furrows: their spacing (m), along the line, so that they never strobe as the train
 * passes; they fade out where they are too narrow to draw.
 */
export const FURROW_M = 2;
/** How far (rows) the clods, and the field's broad patches, push a furrow's line about, so the rows look ploughed, not ruled. */
export const FURROW_WANDER = [0.12, 0.45] as const;
/** The share of dry fields with furrows at all, the rest being stubble and bare earth in patches; and how far across a field (0–1) its furrows have run out. */
export const FURROW_SHARE = 0.55;
export const FURROW_REACH = 0.5;

/** Least share of utility poles kept when thinned (reduced motion); 1 keeps every pole. */
export const POLE_DENSITY_MIN = 0.25;
/** Segments per wire span: at 40 m the chords stay within 6 mm of the curve, under half a pixel. */
export const WIRE_SEGMENTS = 12;
/**
 * The wires blend over the sky and the clouds (−1 and down: render/Sky.ts) and under the window's
 * glass (0) and its reflection (1).
 */
export const WIRE_RENDER_ORDER = -0.5;
/** Ground texture tiles (m), near and middle; each divides CHUNK_LENGTH so textures run on across chunk edges. */
export const GROUND_TILE_M = 4;
export const FIELD_TILE_M = 10;
/** Far plain texture tile (m); divides CHUNK_LENGTH * FAR_CHUNK_SPAN. */
export const FAR_PLAIN_TILE_M = 40;
/** Width of the grass levees round every paddy and field (m): the painted band, and a paddy's raised levee on it. */
export const LEVEE_WIDTH_M = 0.7;
/**
 * A paddy block's levees are low grassy banks on all four sides of it (render/parcels.ts), each
 * LEVEE_WIDTH_M wide and rising to this height above the paddy's water along its middle (m). The
 * grass on a levee grows from its two slopes (render/vegetation/grass.ts).
 */
export const LEVEE_HEIGHT_M = 0.22;
/**
 * The levees along the line nearer than `toM` (lateral) are uneven along the top: every `stepM` or
 * so they rise by up to `riseM` more. Farther ones are one straight piece: it would be under a pixel.
 */
export const LEVEE_LUMPS = { toM: 26, stepM: 4.5, riseM: 0.24 } as const;
/**
 * A paddy's rice (render/vegetation/riceRows.ts), planted by machine in straight rows that run
 * away from the line:
 * - `rowM`: how far apart the rows are, along the line (m). A real paddy's 0.3 m would strobe: a
 *   row must not move half way to the next in a frame. At 60 km/h and 30 frames a second a frame
 *   moves it 0.556 m (riceRows.test.ts holds the rule);
 * - `lean`: the most a field's rows lean from straight away (m along the line per m out), and
 *   `swayM`, `swayLengthM`: how far they are off straight (m), over what length;
 * - `along`: the `share` of the fields whose rows run nearly along the line instead (#302): `rowM` apart out from it, so that
 *   the water shows between them, leaning up to `lean`; a tuft stands up to half of `jitterM` off its row, just planted and full, and
 *   between `looseM` out the rows dissolve, where they would be a pixel or two apart;
 * - `openShare`, `youngShare`: the shares of the paddies still open water and just planted; the
 *   rest are full;
 * - `falloff`: the tufts along a row stand further apart as (lateral)^falloff: seen along itself a
 *   row shortens as the square of the distance, so they stay about as close on the screen;
 * - `gaps`: the share of a row's tufts that failed, a few together;
 * - `stageM`: how far along the line (m) the paddies go once through those stages, more or less, so
 *   that a ride passes open, young and full ones within a minute (world/generate.ts); `stages`: that
 *   place in the turn is the fraction of `stages` times a parcel's shade.
 */
export const RICE = {
  rowM: 1.35,
  lean: 0.25,
  swayM: 0.04,
  swayLengthM: 17,
  along: { share: 0.4, rowM: 1.7, lean: 0.1, jitterM: [0.08, 0.5], looseM: [35, 75] },
  openShare: 0.22,
  youngShare: 0.36,
  falloff: 2,
  gaps: 0.05,
  stageM: 330,
  stages: 7,
} as const;
/**
 * The fields by season (render/seasonLook.ts, uFieldSeason), over what each grows in summer (RICE): a growing field stands at `own * kept + ripe`,
 * one in open water has no growth to keep. `wet`: whether the paddies hold water; `crops`: whether the dry fields' summer crops stand (DRY_CROPS).
 * A dry paddy without growth is cut. `blades`: whether any stand, on the presets that have them (GRASS): not in the winter.
 */
export const SEASON_FIELDS = {
  summer: { kept: 1, ripe: 0, wet: 1, crops: 1, blades: 1 },
  // All of it ripe on dry ground, and what stood open in summer cut.
  autumn: { kept: 0, ripe: 1, wet: 0, crops: 0, blades: 1 },
  // All of it cut.
  winter: { kept: 0, ripe: 0, wet: 0, crops: 0, blades: 0 },
  // Open water and seedlings.
  spring: { kept: 0.07, ripe: 0, wet: 1, crops: 0, blades: 1 },
} as const;
/**
 * The racks a cut paddy's sheaves dry on in autumn (#366; world/racks.ts): how high they stand, and how long a span is between two pairs
 * of legs (m); how many spans a rack has; the gap to the next along the line, how far apart their rows are, and how far in from the
 * levees they keep (m); and how far out a paddy may begin and still have any.
 */
export const RACKS = { heightM: [1.78, 1.92], spanM: 4, spans: [2, 5], apartM: [3, 9], rowM: 8, edgeM: 1.6, toM: 110 } as const;
/**
 * Spider lilies on the paddies' levees in autumn (#366; world/racks.ts): how high they stand (m), a clump's width over that, how far apart
 * the clumps are and how far out they still stand (m). They stand in drifts some `driftM` long, where a slow noise of 0 to 1 is over `over`.
 */
export const LEVEE_LILIES = { heightM: [0.55, 0.75], wide: 1.9, pitchM: 1.6, toM: 62, driftM: 12, over: 0.5 } as const;
/**
 * Instanced grass and rice (#64; render/vegetation/grass.ts), on the presets whose
 * `grass.rangeM` is above 0, from MIDDLE_BAND_MIN out to that lateral distance (never the near
 * band: the window hides the ground nearer than about 14 m, and blades passing at 60 km/h that
 * close alias). Clumps stand on a jittered grid in each cover region of a middle slot and thin
 * smoothly with lateral distance (which never changes as the train runs, so no clump pops):
 * - `density`: clumps per m² at MIDDLE_BAND_MIN, by kind: grass on dry fields and the
 *   embankment's verge; rice tufts, in a full field's rows (RICE), and bean plants in theirs (BEANS); the village's yards; the levees;
 *   the fringe that grows in over a forest's edge or down a valley's side (GRASS_CREEP_M);
 * - `falloff`: the density goes as (MIDDLE_BAND_MIN / lateral)^falloff, and each clump grows as
 *   (lateral / MIDDLE_BAND_MIN)^`growth`, so far grass is fewer, larger clumps;
 * - `fade`: the last share of the range over which the clumps thin to none; `edgeM`: how far
 *   (m) out from MIDDLE_BAND_MIN the clumps grow from `edgeSize` of their size to all of it, so
 *   the grass rises out of the embankment's verge instead of starting on a line;
 * - `dense`: the density factor of the presets with `grass.dense` (Ultra);
 * - `blades`: blades per clump (each 2 segments, 3 triangles), and `jitter` the share of a
 *   grid cell a clump may stray from its centre;
 * - `maxEntries`, `maxExclusions`, `maxClumps`: the per-slot table's room (cover regions; the
 *   village's house boxes, whose yards are gravel) and the most clumps one slot draws. The land
 *   use's tracks and ditches cut the fields into pieces (#96), each its own regions: High's
 *   chunks need up to about 80 (90% of them 58 or fewer, over 3 seeds × 60 chunks), and those
 *   the table leaves out are its farthest, in the range's fade. 64 regions and the exclusions
 *   stay within WebGL 2's least vertex uniforms (256 vectors) with the rest of the shader's.
 *   Ultra fills `maxClumps` in most chunks (the table skips a region past the room and takes
 *   the smaller ones after it), and the land use's smaller pieces pack it closer still, so
 *   the cap is what holds Ultra's grass (#96; 40 000 before): 39 445 is the least whose three
 *   slots (GRASS_SLOTS_IN_VIEW, 12 triangles a clump: 1 420 020) still reach its allowance
 *   (e2e/budgets.ts, GRASS_TRIANGLES: 1.42 M then, 1.37 M since #126), which src/budgets.test.ts asks of the cap.
 * - `roadMarginM`: grass keeps this far clear of a crossing road's edges along the line.
 */
export const GRASS = {
  density: { grass: 4, rice: 7, village: 2, levee: 9, fringe: 4, beans: 7 },
  falloff: 1.2,
  growth: 0.6,
  fade: 0.25,
  edgeM: 5,
  edgeSize: 0.3,
  dense: 1.5,
  blades: 4,
  jitter: 0.85,
  maxEntries: 64,
  maxExclusions: 32,
  maxClumps: 39_445,
  roadMarginM: 1,
} as const;
/**
 * The blades' shape by kind (m): height range at MIDDLE_BAND_MIN (they grow with distance:
 * GRASS.growth, but the rice only wider), base width, how far the blades stand round the clump's
 * centre, and how far the tip leans out at full height (a share of the height). Just planted,
 * a rice tuft is a few thin leaves with water round it; full, it closes up with the next. A bean plant
 * is a low bush of broad leaves.
 */
export const BLADE_SHAPES: Readonly<Record<'grass' | 'youngRice' | 'rice' | 'ripeRice' | 'beans', { minHeight: number; maxHeight: number; width: number; spread: number; lean: number }>> = {
  grass: { minHeight: 0.22, maxHeight: 0.46, width: 0.09, spread: 0.2, lean: 0.45 },
  youngRice: { minHeight: 0.15, maxHeight: 0.28, width: 0.028, spread: 0.03, lean: 0.16 },
  rice: { minHeight: 0.4, maxHeight: 0.66, width: 0.06, spread: 0.26, lean: 0.36 },
  ripeRice: { minHeight: 0.44, maxHeight: 0.66, width: 0.085, spread: 0.26, lean: 1.05 },
  beans: { minHeight: 0.3, maxHeight: 0.52, width: 0.3, spread: 0.3, lean: 0.75 },
};
/**
 * The wind over the grass (render/vegetation/wind.ts): one direction for the whole line
 * (degrees from the direction of travel, towards the window side), a steady lean, the gusts' extra
 * lean (a share of the blade's height at the tip), the baked gust noise's tile (m) and the
 * speed its pattern drifts downwind (m/s), and a quick per-clump flutter (rad/s, its amplitude
 * as a share of the height). Every phase is advanced by the engine's dt, so frozen frames hold
 * still.
 */
export const WIND = {
  directionDeg: 200,
  lean: 0.08,
  gust: 0.3,
  gustTileM: 48,
  gustSpeedMps: 5,
  flutterRadPerS: 5.5,
  flutter: 0.035,
} as const;
/**
 * The clouds' shadows on the land (render/light/cloudShadows.ts, #250): they come round every `wrapM` along the line and
 * drift by `windMps` past it; `from` is how much of the land they leave in the sun, `soft` the breadth of their edges.
 * They set in between `outFromM` from the eye.
 */
export const CLOUD_SHADOW = { wrapM: 2400, windMps: 6, from: 1.0, soft: 0.14, outFromM: [14, 34] } as const;
/**
 * The sun through a great tree's leaves (render/light/leafLight.ts, #300). Its shade is whole within `aroundM[0]` of its middle along
 * the line and gone by the second, and so out from the line (`outM`); its middle is `inwardM` from the trunk towards the stop. The leaves are at
 * `levelM` over the ground, and the sun comes through them no flatter than `slant` across to 1 down. `gapM`: the cells the gaps between its
 * leaves lie in, the large ones' and the small ones', up to twice as long as wide; over the seats, an arm's length off, all is `finer` times smaller; `soft` half the breadth of their edges (m).
 * `open`: from where, and to where wholly, the crown's waves (about ±2.7) are an opening, and how much is added towards its edge. `deep` is how much of the sun the shade keeps out,
 * `fill` how much of an opening's light its gaps let by on the whole, and `mean` how much of it all of the shade has: where nothing is told apart it lies so.
 * On a name board's face it is `onBoard` as deep, for the name is read first. The wind moves them by `swayM`, `swayHz` a second. In the carriage the patches run together by `patchesM` (m/s),
 * where its light lies as `still` as that, `openings` of the difference between an opening and its shade left, and the openings by `crownM`, so that at no seat it changes more than some three
 * times a second; as the train comes to a stand they part again, no faster than in `settleS` from 0 to 1: from half a second before it stands to about two after.
 */
export const LEAF_LIGHT = {
  aroundM: [4.2, 7.6],
  outM: [12, 17],
  inwardM: 1.4,
  levelM: 6.4,
  slant: 1.05,
  gapM: [0.5, 0.24],
  finer: 1.6,
  soft: 0.044,
  open: { from: -0.35, whole: 1.5, edge: 1.2 },
  deep: 0.86,
  /** Under snow (#369) the crown is closed: there is this much left of the pattern and its shade. */
  snowed: 0.3,
  /** It is as deep by any hour's sun whose clouds cast shadows at least this deep (Palette.cloudShadow). */
  wholeAt: 0.7,
  fill: 0.78,
  mean: 0.215,
  onBoard: 0.42,
  swayM: 0.035,
  swayHz: 0.23,
  blur: { still: 0.5, patchesM: 0.35, crownM: 2.8, openings: 0.6 },
  settleS: 5,
} as const;
/**
 * The sun off the water in the carriage (render/light/seaLight.ts, #301): streaks in waves of `cell` (m to a radian, along and up), leaning by `lean`, that waver about
 * `hz` times a second; a streak is as broad as `line` says, from where it begins to where it is whole. It sets in from `fromY[0]` to `fromY[1]` over the floor (m) as faint as `wall`
 * and is whole over the window (`fromY[2]`); over the advertisements' foot it falls to `paper.share`. It comes with the `coast`'s weight, whole
 * where the clouds' shadows are at least `wholeAt` deep, and is `level` of the sun that comes in at the window.
 */
export const SEA_LIGHT = {
  cell: [0.075, 0.032],
  lean: -0.8,
  hz: 0.1,
  line: [0.62, 1],
  fromY: [0.95, 1.9, 2.07],
  wall: 0.14,
  paper: { from: 2.2, to: 2.24, share: 0.4 },
  coast: [0.45, 0.95],
  wholeAt: 0.7,
  level: 0.85,
} as const;
/**
 * The waves the wind sends over a field of rice (#223; render/vegetation/wind.ts): long crests across the
 * wind, `crestM` apart on average, that move with the gusts. On one the leaves turn their pale undersides
 * up, `pale` of the way to it (and between two they stand `deep` darker), and lean `lean` further
 * (a share of the blade's height); `beans` and `grass` are those crops' share of it.
 */
export const WIND_WAVES = { crestM: 24, pale: 0.9, deep: 0.3, lean: 0.22, beans: 0.35, grass: 0.55 } as const;
/**
 * What the dry fields grow in high summer (world/crops.ts): the share of them under soybeans (#223), and of the
 * rest under sunflowers and under sweet potatoes (#238). The sunflowers of a field no farther than `toM` stand in rows
 * along the line, `edgeM` in from its levees: a card every `plantM` and a row every `rowM` at `fromM`, farther
 * apart and wider farther out, as (lateral / fromM)^`spread` (all m).
 */
export const DRY_CROPS = {
  beans: 0.5,
  sunflowers: 0.24,
  potatoes: 0.42,
  himawari: { toM: 40, edgeM: 0.3, rowM: 2.4, plantM: 1.65, fromM: 21, spread: 0.6, heightM: [1.6, 2.1] },
} as const;
/**
 * Soybeans and sweet potatoes stand in the rice's rows over dug soil (render/worldMaterials.ts), each row `wide` of the way
 * to the next; past `closeM` (m out, from and to) the rows close up as one sees along them. Potatoes trail over their ridges:
 * from Medium up their leaves are as the beans' but `low` as high and `broad` as wide.
 */
export const BEANS = { wide: 0.72, closeM: [30, 75] } as const;
export const POTATOES = { wide: 0.8, closeM: [55, 130], low: 0.5, broad: 1.35 } as const;
/** Ridge silhouettes reach this far below the ground datum (m), so no gap shows at their feet. */
export const RIDGE_FOOT_M = 5;
/**
 * Aerial-perspective step of each ridge layer, nearest first: how far (0–1) the atmosphere fades
 * it into the sky's light in its direction (1 − transmittance). Each layer takes one optical
 * depth, −ln(1 − step), whatever its distance on screen, so the layers stay flat and stepped
 * apart (render/atmosphere/aerial.ts, ridgeFogDepth). The nearest two rise above the ground haze
 * the plain before them lies in, so their crests stay the darkest things in the distance, and
 * the farthest is nearly the sky's own colour.
 */
export const RIDGE_FOG_STEPS: readonly number[] = [0.12, 0.25, 0.52, 0.78];
/**
 * How far (0–1) a ridge's haze passes from the horizon's light at its foot to the hour's own haze
 * (palette.ts, hazeAway and hazeSunward) as it climbs to AERIAL_SKY_LIFT.
 */
export const RIDGE_SKY_LIFT = 1;
/**
 * The haze gathering at a ridge's foot: the ground haze (the palette's density, at the eye's
 * height) over this much ground (m) before the ridge, thinning up the layer's lower slopes by e³
 * at RIDGE_FOOT_HEIGHT of its height range. Less than what lies between the eye and the nearest ridge
 * (300 m), so its slope stays dark above, and enough that the plain runs into its foot without an edge. Each layer stands for
 * hills of its own size, its foot in the haze of its own valley, so the haze parts each layer
 * from the one in front of it.
 */
export const RIDGE_FOOT_HAZE_M = 175;
export const RIDGE_FOOT_HEIGHT = 0.5;
/**
 * The low mist of an evening (palette.ts, mist; render/atmosphere/aerial.ts, mistBank): banks that keep to the land and never
 * move. Over the far fields it lies `fieldTopM` high, from `fieldFromM[0]` off and whole by the second, its front wandering by `waverM`, `fieldShare` as thick as
 * between the ridges; the thin sheet over a bank is `sheet` as thick as the bank. Before a ridge its top stands `rise` of the ridge's distance high, and
 * before the near one, whose trees stand in the plain, `climb` of what it is beyond `fromM`; what lies over the bank is drawn out up the slope, `drawn` as steep. Along the line it comes round every `wrapM`.
 */
export const LAND_MIST = { wrapM: 2400, fieldTopM: 3.4, fieldFromM: [60, 340], waverM: 26, fieldShare: 0.5, sheet: 0.45, ridge: { rise: 0.052, fromM: 262, climb: 0.13, drawn: 0.45 } } as const;
/**
 * A shower's mist (#304; render/atmosphere/rainAir.ts), in the place of those banks: shreds that hang in the woods between one ridge and the next and climb
 * them in tongues, leaning by `lean` cells over the bank's height. `full`: how high the bank stands on the whole, in its own heights (`ridge` times an evening's before a ridge, at least
 * `leastM`; `fieldTopM` over the fields), `broad`, `torn` and `fine` how far its top strays from that at three sizes, `soft` how soft its edge is. The broadest is `cellM` (m),
 * a whole part of LAND_MIST.wrapM. `far`: before the ridges and mountains beyond `fromM` it does not climb but lies, in long sheets low on the slope, the bank `rise` of their distance high.
 */
export const RAIN_MIST = { full: 0.62, broad: 2.1, torn: 0.85, fine: 0.35, soft: 0.95, lean: 0.35, cellM: 80, ridge: 2.1, leastM: 8, fieldTopM: 12, fieldFromM: [130, 330], fieldShare: 0.6, far: { fromM: 700, cellM: 480, rise: 0.03, full: 0.6, broad: 1.1, torn: 0.8, soft: 0.9, lean: 0.5 } } as const;
/**
 * Where the cloud breaks open (#304; render/atmosphere/rainAir.ts, render/Sky.ts), in the view: tangents across from the window's middle and up over
 * the horizon. Its middle stands `at`, right of the middle, clear of the window's upper edge and near enough to show in an upright phone's window;
 * `half` its half width and height; and as the `slit` it is by dusk (Palette.gapSlit), low over the hills.
 * - `cast`: what each break has of its own (gapCast): how far to either side it stands, how much wider or narrower it is and how much more or less it slants, and
 *   how far its torn edge drifts through it with the clouds round it, for each kilometre;
 * - `shafts`: how far they lean and spread as they fall, each beam's middle, half width (in the gap's own) and strength, how far under the
 *   gap they are there and over which height they end, how much of what is behind they hide and how light they are, and from how far off a thing stands behind them (m);
 * - `land`: the lit patch's half width, and by how much its edge is torn, from where to where (m), how strong it is, how much of it `water` takes, which has its path, and how much of it lies on everything;
 * - `path`: the half width of its light on the water, far off and close by, how `full` it is against the waves, and how strong.
 */
export const RAIN_GAP = {
  at: [0.36, 0.142],
  half: [0.175, 0.043],
  cast: { x: 0.04, wide: 0.16, tilt: 0.12, perKm: 0.11 },
  slit: { at: [0.33, 0.085], half: [0.26, 0.016] },
  shafts: { lean: 0.62, spread: 1.6, beams: [[-0.88, 0.2, 0.55], [-0.48, 0.22, 1], [-0.06, 0.14, 0.6], [0.3, 0.26, 1], [0.8, 0.17, 0.6]], from: [-0.01, 0.05], to: [-0.03, 0.05], share: 0.62, level: 0.94, beforeM: [90, 420] },
  land: { half: [0.05, 0.26], water: 0.2, torn: 0.035, fromM: [30, 130], toM: [380, 900], level: 2.3, breath: 0.15 },
  path: { half: [0.1, 0.22], full: 0.08, level: 1.1 },
} as const;
/**
 * A mountain (#272; world/mountains.ts) stands clear of the haze the plain's ridges lie in: between the first two heights
 * (m) of each ridge layer the air before it thins by the third, as a share of the layer's depth. There it has the hour's own
 * colours for a mountain (palette.ts, mountain), darker than the sky it reaches up into, or it would look like glass. The
 * heights are low, so its pale foot lies behind the woods or just over them, and what shows is one solid body; the farther
 * peak keeps the more haze, so the foothills part from it. The two nearer layers have no mountains.
 */
export const RIDGE_CLEAR: readonly (readonly [from: number, to: number, share: number])[] = [[0, 1, 0], [0, 1, 0], [20, 55, 0.9], [40, 110, 0.82]];

// Tunnels (world/tunnel.ts, render/tunnelLayers.ts, render/tunnelGlass.ts)
//
// A tunnel (world/line.ts) is lined with concrete: a vertical side wall beside the window that
// turns at the springline into a quarter-circle arch over the track, round the centreline. Only
// the window side is drawn (the far side of the line is not). Lamps stand on the wall at a fixed
// spacing, each lighting a pool of the wall. Each portal is a concrete face across the cutting,
// with a hill rising behind it over the whole tunnel; the hill's flanks reach out along the line
// beyond the portals, further the further out from the track they are. Heights are above the
// ground datum unless they say "above the rail top".

/** The lining's inner face beside the window, lateral (m): clear of the car body's gauge half-width. */
export const TUNNEL_WALL_LATERAL = 2.6;
/** The lining's thickness (m). */
export const TUNNEL_LINING_M = 0.4;
/** Where the side wall turns into the arch, above the rail top (m). The arch's inner radius is TUNNEL_WALL_LATERAL. */
export const TUNNEL_SPRINGLINE = 3.1;
/** How far the side wall's foot reaches below the ground datum (m). */
export const TUNNEL_WALL_FOOT_M = 0.3;
/** Straight segments of the quarter-circle arch, springline to crown. */
export const TUNNEL_ARCH_SEGMENTS = 6;
/** Lining joints along the wall (m); divides CHUNK_LENGTH, so they run on across chunk edges. */
export const TUNNEL_JOINT_M = 10;
/**
 * Lamps on the wall: spacing along the line, the least distance from each portal (m), and the
 * lamps' centre above the rail top (m): a little below the eye, so they pass through the middle
 * of the window.
 */
export const TUNNEL_LAMP_SPACING_M = 12;
export const TUNNEL_LAMP_END_MARGIN_M = 6;
export const TUNNEL_LAMP_HEIGHT = 2.2;
/** A lamp fitting's size: along the line, up, and out from the wall (m). */
export const TUNNEL_LAMP_SIZE: readonly [number, number, number] = [0.42, 0.16, 0.12];
/**
 * Half-size of the pool of light a lamp casts on the wall: along the line and up (m), where it has faded
 * to nothing. Its plane stays on the wall: no higher than a little past the springline.
 */
export const TUNNEL_LAMP_GLOW_M: readonly [number, number] = [1.5, 0.77];
/**
 * Darkness (world/tunnel.ts, tunnelDarkness) ramps from 0 to 1 over this length centred on each
 * portal (m): about the stretch of wall the window shows, so it is full once only the wall is in
 * view.
 */
export const TUNNEL_DARKNESS_RAMP_M = 8;
/**
 * The window shows nothing but the tunnel's wall once the tunnel runs on at least this far along
 * the line either side of the eye (m): the window's half-width seen on the wall (about 2.9 m),
 * plus room for the sway. Then the middle and far bands and the sky are not drawn.
 */
export const TUNNEL_HIDDEN_VIEW_HALF_M = 4.5;
/**
 * A portal's face: it runs from the track out to this lateral (m), its top PORTAL_FACE_TOP
 * above the ground at the lining (m) and rising PORTAL_FACE_RISE per metre out.
 */
export const PORTAL_FACE_LATERAL = 14;
export const PORTAL_FACE_TOP = 8.5;
export const PORTAL_FACE_RISE = 0.4;
/** The portal face's thickness along the line (m), out of the tunnel from the portal. */
export const TUNNEL_PORTAL_DEPTH_M = 0.4;
/**
 * The hill over a tunnel: from the lining's back out to its outer foot, cresting at
 * TUNNEL_HILL_CREST (m out) at a height drawn per tunnel from the range (m), which varies by up
 * to TUNNEL_HILL_VARIATION (a fraction) along the line.
 */
export const TUNNEL_HILL_CREST = 45;
export const TUNNEL_HILL_OUTER = 140;
export const TUNNEL_HILL_PEAK_MIN = 28;
export const TUNNEL_HILL_PEAK_MAX = 48;
export const TUNNEL_HILL_VARIATION = 0.15;
/**
 * Beyond a portal, the hill's flank reaches TUNNEL_HILL_FLANK_START_M along the line just beyond
 * the portal face's edge, where a wing wall of its stone holds it back, and this many metres more
 * per metre further out (m/m). Up to the face's edge (where the poles and the fence stand) it
 * reaches nowhere: there the hill ends at the face.
 */
export const TUNNEL_HILL_FLANK_START_M = 5;
export const TUNNEL_HILL_FLANK_RUN = 1.2;
/** Where the hill meets the ground, it sinks this far below the datum (m), so it never flickers against the fields. */
export const TUNNEL_HILL_SINK_M = 1;
/**
 * The woods on a tunnel's hill (world/hillWoods.ts): its cells' size (m) and the shares of them with
 * a tree where the wood is full, near the line and farther up; the hill's height above the field at
 * which the wood begins and is full (`edgeM`); how high the treetops laid over the ground between
 * are (`topsM`), how much light they have (`shade`) and how much of them shows over the snow where the wood is bare (`bare`); how near the portal face's edge a crown may
 * come (`clearM`); how much of the stands are sugi, and how long a stand is (m); the share of the
 * cells without a tree that hold a mound of undergrowth (`scrub`); the hill's height along which the
 * band of scrub at its foot runs (`footM`); the bushes over the wing wall beside a portal's
 * face and the young trees behind it (`bank`) and their feet's least height (`bankFootM`); how much of a crown's radius to each side
 * a tree is let into the slope for (`seat`), and how many of them nearer the eye its card is drawn, clear
 * of the slope at its top (`clearOfSlope`); how steeply at most a mound's shade follows the slope along the line
 * (`steepest`, m/m), and how much higher its leaves end at its sides than under its middle (`round`, of its height);
 * and how far to the side the train can see (a tangent, to a 21:9 window's edge).
 */
export const HILL_WOODS = {
  pitchM: 4.4, share: [0.95, 0.55], edgeM: [0.2, 2.2], topsM: 7.5, shade: 0.6, bare: 0.3, clearM: 0.6, cedar: 0.6, standM: 26,
  scrub: 0.5, footM: 0.35, bank: 14, bankFootM: 1, seat: 0.2, clearOfSlope: 1.8, steepest: 0.4, round: 0.32, viewTan: 1.15,
} as const;
/**
 * Far ridges in the mountain biome, round every tunnel: each layer, nearest first, rises by this
 * share of its height where the mountain weight is 1 (and in proportion to the weight elsewhere). The second's wooded hills (WOODED_HILLS)
 * do not: of theirs it raises the bound before a range alone.
 */
export const MOUNTAIN_RIDGE_RAISE: readonly number[] = [0, 0.3, 0.25, 0.12];
/** The interior's reflection in the glass (render/tunnelGlass.ts): its image size (texels). */
export const REFLECTION_TARGET_WIDTH = 512;
export const REFLECTION_TARGET_HEIGHT = 168;
/** How dark the hour's glass (the palette's `glassDark`) is before the ghost shows in the open on Low, whose canvas adds colours as shown: dusk's. */
export const REFLECTION_DIRECT_FROM = 0.45;

// Stations (#27; world/stations.ts, render/stations.ts)
//
// A station is a platform on the window side of the line, from its feature's `start` to `end`
// (world/line.ts), with a roof over its middle, a row of pillars holding the roof at the back,
// name boards facing the track, a bench, a vending machine and a railing along its back edge.
// Positions along the line are measured from the stop point (the platform's middle, where the
// train stops with the window centred on it). Seen from the seat across the aisle, the window
// frames heights within about ±0.25 m per metre of depth of the eye (the bench's backrest hides
// anything lower), and about ±0.77 m along the line per metre of depth; the props are placed and
// sized so the roof, a name board, the bench and the vending machine read through it at the stop.

/** The platform's top, just below the carriage floor, outside the gauge's underframe (m). */
export const PLATFORM_HEIGHT_M = CARRIAGE_FLOOR_HEIGHT - 0.1;
/** Lateral distance of the platform's track-side edge, just past the underframe (m). */
export const PLATFORM_EDGE_LATERAL_M = GAUGE_UNDERFRAME_HALF_WIDTH + 0.1;
/** The platform's width, from its edge to its back (m). */
export const PLATFORM_WIDTH_M = 5;
/** Lateral distance of the platform's back edge (m). */
export const PLATFORM_BACK_LATERAL_M = PLATFORM_EDGE_LATERAL_M + PLATFORM_WIDTH_M;
/**
 * The roof's pillars: how many, their spacing, the middle one's offset from the stop point, and
 * their lateral distance and radius (m). They stand at the back, holding the roof out over the
 * platform, clear of the boards, the bench and the vending machine.
 */
export const STATION_PILLARS = 5;
export const STATION_PILLAR_SPACING_M = 6.5;
export const STATION_PILLAR_OFFSET_M = -2.2;
export const STATION_PILLAR_LATERAL_M = 6.2;
export const STATION_PILLAR_RADIUS_M = 0.1;
/**
 * The roof: a single-pitch slab over the platform's back, falling towards the back. It runs this far
 * past the end pillars (m). Heights of its top at the front and the back, and its thickness (m). Its
 * underside reads along the top of the window at the stop. Its front edge lies just nearer than the
 * seat sees of it and its rafters through the window (3.5 m), and the platform's edge is open to the sky: a high sun
 * behind the train comes in between the car's roof and this one, onto the boards and the bench (#137).
 */
export const STATION_ROOF_OVERHANG_M = 1.4;
export const STATION_ROOF_FRONT_LATERAL_M = 3.25;
export const STATION_ROOF_FRONT_HEIGHT_M = PLATFORM_HEIGHT_M + 2.873;
export const STATION_ROOF_BACK_HEIGHT_M = PLATFORM_HEIGHT_M + 2.65;
export const STATION_ROOF_THICKNESS_M = 0.14;
/**
 * Under the roof: rafters across the platform every half pillar spacing, from the pillars'
 * positions, and a beam along the line over the pillars; their width and depth (m).
 */
export const STATION_RAFTER_WIDTH_M = 0.1;
export const STATION_RAFTER_DEPTH_M = 0.16;
/**
 * Name boards: the panel's width, height, thickness, and its bottom above the platform (m); the
 * lateral distance of its face, the main board's offset from the stop point (at the stop it
 * fills the window's wide pane between the grab pole and the mullion), and the spacing of the
 * other boards along the platform (m).
 */
export const STATION_BOARD_WIDTH_M = 2.4;
export const STATION_BOARD_HEIGHT_M = 0.8;
export const STATION_BOARD_THICKNESS_M = 0.08;
export const STATION_BOARD_BOTTOM_M = 1.15;
export const STATION_BOARD_LATERAL_M = 4.6;
export const STATION_BOARD_OFFSET_M = 0;
export const STATION_BOARD_SPACING_M = 24;
/** The board's two posts: their radius, and their distance in from the panel's ends (m). */
export const STATION_BOARD_POST_RADIUS_M = 0.045;
export const STATION_BOARD_POST_INSET_M = 0.3;
/** Name board texture size (texels), 3:1 like the panel. */
export const STATION_BOARD_TEXTURE_WIDTH = 960;
export const STATION_BOARD_TEXTURE_HEIGHT = 320;
/**
 * Name board textures the stations layer keeps (render/stations.ts): station `n` shows texture
 * `n mod STATION_BOARD_TEXTURES`. Stations sharing one are at least that many station spacings
 * apart (STATION_SPACING_MIN_M), and the near band's slots hold far less of the line, so one is
 * enough: it is uploaded with the first frame and only repainted in place after that.
 */
export const STATION_BOARD_TEXTURES = 1;
/**
 * Where a chunk edge cuts the platform, the roof or the railing, each chunk's piece runs this far
 * past the edge, flush under its neighbour's (m). The pieces are drawn without end faces there
 * (render/stations.ts), so no seam shows; the overlap keeps the joint closed.
 */
export const STATION_SEAM_OVERLAP_M = 0.05;
/** Board props keep this far inside the platform's ends (m). */
export const STATION_PROP_MARGIN_M = 1;
/** The bench: offset of its middle from the stop point, length, depth, seat and back heights, lateral of its front (m). */
export const STATION_BENCH_OFFSET_M = 0;
export const STATION_BENCH_LENGTH_M = 1.6;
export const STATION_BENCH_DEPTH_M = 0.45;
export const STATION_BENCH_SEAT_M = 0.44;
export const STATION_BENCH_HEIGHT_M = 0.85;
export const STATION_BENCH_LATERAL_M = 5.6;
/** The vending machine: offset of its middle from the stop point, width, depth, height, lateral of its front (m). */
export const VENDING_OFFSET_M = 3.2;
export const VENDING_WIDTH_M = 0.9;
export const VENDING_DEPTH_M = 0.7;
export const VENDING_HEIGHT_M = 1.85;
export const VENDING_LATERAL_M = 5.6;
/** The railing along the platform's back: lateral, height, post spacing, rail heights and size (m). */
export const STATION_RAILING_LATERAL_M = PLATFORM_BACK_LATERAL_M - 0.1;
export const STATION_RAILING_HEIGHT_M = 1.1;
export const STATION_RAILING_POST_SPACING_M = 2;
export const STATION_RAILING_RAIL_HEIGHTS: readonly number[] = [0.55, 1.05];
export const STATION_RAILING_SIZE_M = 0.06;
/**
 * The platform's deck, from its edge inwards (m): the coping with the white line, a strip of
 * tactile paving (one 0.4 m block wide), then precast slabs this long in two rows to the back,
 * where a low kerb carries the railing. Slabs lie at whole multiples of their length along the
 * line, so they run on across chunk edges.
 */
export const PLATFORM_COPING_M = 0.8;
export const PLATFORM_TACTILE_M = 0.4;
export const PLATFORM_SLAB_M = 2;
export const PLATFORM_KERB_WIDTH_M = 0.2;
export const PLATFORM_KERB_HEIGHT_M = 0.09;
/**
 * The exit: a gap in the railing and its kerb, its middle's offset from the stop point and its
 * width (m). A line of tactile guide blocks leads to it from the paving along the edge: the
 * platform's edge lies below the window's bench from the seat, but the path's end is in view.
 */
export const STATION_EXIT_OFFSET_M = 2.05;
export const STATION_EXIT_WIDTH_M = 1.3;
/**
 * Under the roof: the corrugated sheet's thickness, and the purlins along the line between it and
 * the rafters (the last closes the gap over the beam): their laterals and width (m; their depth is the rest of STATION_ROOF_THICKNESS_M).
 */
export const STATION_SHEET_THICKNESS_M = 0.04;
export const STATION_PURLIN_LATERALS: readonly number[] = [3.35, 4.2, 5.2, 6.15];
export const STATION_PURLIN_WIDTH_M = 0.07;
/** The gutter along the roof's back edge: its width, its depth and how far under the roof's top it hangs; and the pipe down every other pillar: its radius (m). */
export const STATION_GUTTER_WIDTH_M = 0.13;
export const STATION_GUTTER_DEPTH_M = 0.12;
export const STATION_GUTTER_DROP_M = 0.2;
export const STATION_PIPE_RADIUS_M = 0.04;
/**
 * Light fittings, unlit by day (their light is Phase 3's): one in the middle of every other bay
 * between the rafters, hung this far under the roof's top; and a lamp post either side beyond the
 * roof. Offsets from the stop point, laterals and sizes (m).
 */
export const STATION_LAMP_LATERAL_M = 5;
export const STATION_LAMP_LENGTH_M = 1.25;
export const STATION_LAMP_WIDTH_M = 0.16;
export const STATION_LAMP_DROP_M = 0.16;
export const STATION_LAMP_HEIGHT_M = 0.13;
export const STATION_LAMP_POST_OFFSET_M = 30;
export const STATION_LAMP_POST_LATERAL_M = 6.2;
export const STATION_LAMP_POST_HEIGHT_M = 3.1;
export const STATION_LAMP_POST_REACH_M = 0.9;
export const STATION_LAMP_POST_RADIUS_M = 0.05;
/** The notice board at the back: offset of its middle, lateral of its front, width, depth, its panel's bottom and its top (m). */
export const STATION_NOTICE_OFFSET_M = -3.55;
export const STATION_NOTICE_LATERAL_M = 6.15;
export const STATION_NOTICE_WIDTH_M = 1.3;
export const STATION_NOTICE_DEPTH_M = 0.12;
export const STATION_NOTICE_BOTTOM_M = 0.85;
export const STATION_NOTICE_HEIGHT_M = 1.75;
/** One under the stop's board stands this close behind its face instead: the board's shadow by day falls past it (m). */
export const STATION_PLANTER_BEHIND_BOARD_M = 0.35;
/** The planter under it: offset of its middle, lateral of its front, length, depth, its box's height and its plants' top (m). */
export const STATION_PLANTER_OFFSET_M = -3.5;
export const STATION_PLANTER_LATERAL_M = 5.75;
export const STATION_PLANTER_LENGTH_M = 1;
export const STATION_PLANTER_DEPTH_M = 0.3;
export const STATION_PLANTER_BOX_M = 0.26;
export const STATION_PLANTER_HEIGHT_M = 0.6;
/** The bottle bin beside the vending machine: offset of its middle, lateral of its front, width, depth and height (m). */
export const STATION_BIN_OFFSET_M = 3.98;
export const STATION_BIN_LATERAL_M = 5.72;
export const STATION_BIN_WIDTH_M = 0.44;
export const STATION_BIN_DEPTH_M = 0.38;
export const STATION_BIN_HEIGHT_M = 0.92;
/** Weeds in the slabs' joints along the kerb: the share of joints with a tuft, and its widest and tallest (m). */
export const STATION_WEED_SHARE = 0.4;
export const STATION_WEED_WIDTH_M = 0.34;
export const STATION_WEED_HEIGHT_M = 0.3;

/**
 * The platform across a passing loop (#168): what the window looks at where the doors open on the
 * left. The same platform as above, LOOP_TRACK_SPACING_M further out: its laterals here and there
 * are from its own track. It has no roof but a waiting hut's, so the sky shows over it, and its boards
 * stand nearer its edge, so that the name can be read across the loop. Offsets are from the stop
 * point and count away from the hut, which stands on either side of the board (but for the planter's,
 * which keeps clear of the exit).
 */
export const FACING = {
  /** Lateral of a board's face (m). */
  boardM: 3.7,
  /** The vending machine and its bin; the notice board, and its lateral; the lamp posts (m). */
  vendingAt: 3.2,
  binAt: 3.98,
  noticeAt: 6.2,
  noticeM: 5.9,
  lampPostsAt: [7.6, 19, 31.5, -15, -30],
  /** A planter beside the board, and its front's lateral (m). */
  planterAt: -1.75,
  planterM: 4.9,
  /** A bench in the open (m). */
  benchAt: 11.2,
  /** Share of the slabs' joints a tuft of weeds grows in: more than on the other platform (STATION_WEED_SHARE). */
  weedShare: 0.45,
} as const;
/**
 * The waiting hut, of boarded walls on a timber frame under a ridged roof of sheet metal. The offset
 * of its middle from the stop point; its roof's width, and the laterals of its eaves (`frontM`,
 * `backM`); its walls' inset from the roof's ends and eaves; heights over the platform of the walls'
 * top, the eaves and the ridge; the windows' sill and head; the seat's length, depth and height; the
 * light fitting's lateral from the front eaves and its top (m); and the share of the huts whose
 * front is boarded halfway across.
 */
export const HUT = {
  offsetM: 5.4,
  widthM: 5.2,
  frontM: 4.35,
  backM: 6.42,
  inset: { end: 0.26, front: 0.55, back: 0.16 },
  wallM: 2.18,
  eavesM: 2.24,
  topM: 2.95,
  window: { sill: 0.88, head: 1.78 },
  seat: { length: 2.5, depth: 0.42, height: 0.43 },
  lampM: 0.95,
  lampTopM: 2.06,
  halfOpen: 0.5,
} as const;

// Station makes (#195; world/stationLooks.ts, world/stations.ts, world/forecourt.ts)
//
// Everything above is the roofed platform and the one with the waiting hut. The rest take the same
// platform, board and exit, and stand other things on it. Offsets are from the stop point, for a
// station laid out the way round its look's `side` 1 has it, and mirrored along the line for −1. What
// shelters a platform stands on the side away from the exit, clear of the board, near enough to be
// seen whole or nearly: the window shows ±0.77 m along the line per metre of depth.

/** A small wooden shelter: the waiting hut's build (HUT), narrower, its front eaves and back (m). */
export const SHELTER = { offsetM: -3.6, widthM: 3.7, frontM: 4.5, backM: 6.42 } as const;
/**
 * A wooden station house behind the platform, standing on the ground, its floor level with the
 * platform: its ends along the line; its front wall and its back; its eaves over the platform, and
 * their height over it; the ridge's lateral and height; its passage, at the exit; the height of its
 * walls' boarding; and its windows and doors: from, to, sill and head, offsets as above (m).
 */
export const STATION_HOUSE = {
  from: -2.5,
  to: 7.6,
  frontM: 6.72,
  backM: 11,
  eavesAtM: 5.7,
  eavesM: 2.3,
  ridgeAtM: 8.9,
  ridgeM: 3.5,
  passageM: 1.5,
  boardingM: 0.85,
  windows: [
    [-1.95, -0.75, 0.95, 1.75],
    [3.2, 4.9, 0.95, 1.75],
    [5.4, 7, 0.06, 1.85],
  ],
} as const;
/** An old goods wagon, off its wheels and up on sleepers, to wait in: its middle, length, front, back, floor and top (m). */
export const WAGON = { offsetM: -4.35, lengthM: 5.7, frontM: 5.05, backM: 7.3, floorM: 0.22, topM: 2.72 } as const;
/** A shelter of concrete, open to the track, across a loop: its middle, width, front, back and top (m). */
export const BLOCK = { offsetM: -5.1, widthM: 5, frontM: 4.7, backM: 6.4, topM: 2.45 } as const;
/** What stands along the back in place of the railing: pickets; a hedge, and a brick bed with its flowers, both just past the platform's edge (m). */
export const STATION_BACKS = {
  pickets: { heightM: 0.95, spacingM: 0.28 },
  hedge: { depthM: 0.6, heightM: 0.85, footM: -0.4 },
  brick: { depthM: 0.7, heightM: 0.34, footM: -0.4, plantsM: { mixed: 0.85, hydrangeas: 0.95, sunflowers: 1.75 } },
  /** How far either side of the stop the bed is planted (m): as far as the window shows it, and more. */
  plantedM: 13,
} as const;
/** Where the other makes' lamp posts stand (m): the first in the window. */
export const MAKE_LAMP_POSTS: Readonly<Record<'bare' | 'shelter' | 'house' | 'old' | 'wagon' | 'block' | 'garden', readonly number[]>> = {
  bare: [3.9, 19, -17, 32, -32],
  shelter: [5, 19, -17, 32, -32],
  house: [-5.7, 17, -19, 32, -32],
  old: [3.7, 18, -17, 32, -32],
  wagon: [7, 19, -17, 32, -32],
  block: [8.4, 19, -17, 32, -32],
  garden: [4.7, 19, -15, 32, -32],
};
/** A cat asleep on a bench, or in a hut: its length, depth and height (m). */
export const STATION_CAT = { lengthM: 0.42, depthM: 0.24, heightM: 0.2 } as const;
/**
 * The forecourt behind the fence: the laterals of its ground, off the railway's bank and short of the
 * lane along the line; how far it runs along the line, and how little of it is worth laying (m); and
 * the sizes of what stands on it: along the line, across it and up (m).
 */
export const FORECOURT = {
  innerM: 12.6,
  outerM: 19.7,
  from: -2.5,
  to: 13,
  leastM: 5,
  shed: { length: 3.8, depth: 1.9, height: 2.15, frontM: 15.4 },
  postBox: { length: 0.44, depth: 0.44, height: 1.4, frontM: 16.4 },
  /** A palm's trunk; its crown is in WOOD_CARDS. */
  palm: { length: 0.36, depth: 0.36, frontM: 17.6 },
  carM: 17.2,
} as const;
/**
 * The great old tree behind some of the small stations' platforms (#300; world/greatTree.ts): a camphor by its form. `roll` is
 * the share of stations it falls to, before one in every running pair of them is passed over and the roofed ones are: about one
 * in three is left. Its trunk's lateral, off the platform's back and what grows along it, and its radius at a man's chest (m); where
 * it parts into boughs, over the platform (m); where it stands along the line from the stop, by make (m, as FURNITURE has it): never
 * before the clouds over the name board; and the bed of earth its roots lie on, walled up to the platform's height, half as
 * long and half as deep, and how much it rises to the trunk (m).
 */
export const GREAT_TREE = {
  roll: 0.6,
  lateralM: 8.45,
  radiusM: 0.5,
  forkM: 1.95,
  offsetM: { bare: -6.2, old: -6.2, garden: -7.6, house: -5.4, wagon: 6.2, shelter: 5.5, block: 6.6, hut: -7 },
  bed: { halfM: 1.75, deepM: 1.05, riseM: 0.2 },
  /** Its leaves hang no lower than this over the top of a name board they come before or beside, and no lower over the platform and behind it (m). */
  overBoardM: 0.14,
  hangM: 2.05,
  hangBehindM: 1.6,
} as const;
/**
 * The rise behind some of those trees (#300; world/knoll.ts), up to the lane, all in metres. It starts this far off the platform's back,
 * runs from this far before the trunk on the stop's side, or this far before its stair, to this far past the trunk (no less than `leastPastM` where a track cuts it short), and
 * is as high at its near edge, which an old wall holds, and on its top over the ground datum; how far it takes to rise to that from the stop's side, to end on the
 * other, and to fall to the lane. Its stair: how far to the trunk's side it passes the bed, as it comes from the way out and with a gap of its own, how long its landing at the platform's back is, how far onto the rise its gate stands, and where its head is, past the trunk and
 * in from the lane; and the run, and the least and the most rise of a stone. `painted` is the share of the gates that are, and the rest of stone. `behindM` is
 * how far into the land beyond the station's ground is looked at for what lies there.
 */
export const KNOLL = {
  offBackM: 2.4,
  beforeTreeM: 4.9,
  beforeStairM: 1.9,
  pastTreeM: 13.5,
  leastPastM: 10.5,
  footM: 2.6,
  topM: 5.4,
  shoulderM: 4.2,
  endM: 8,
  backM: 1.7,
  besideTreeM: [2.1, 2.6],
  landingM: 0.75,
  gateM: 0.4,
  headM: [1.7, 3.3],
  runM: 0.42,
  riseM: 0.085,
  mostM: 0.2,
  painted: 0.6,
  behindM: 16,
} as const;
/** The small gate over its stair (m): half the way between its posts' middles, half a post's width, its top, how far its top beam runs out past the posts, and where the one under that is and how deep. */
export const KNOLL_GATE = { halfM: 0.78, postM: 0.065, highM: 1.86, pastM: 0.38, tieM: [1.4, 0.12] } as const;
/**
 * The pots set out at the makes that have some (#300): their middle from the stop, as FURNITURE has it, and their row's front (m); and
 * what climbs from them, where something does: up a post of the shelter, along the fence, or up a rack of canes.
 */
export const STATION_POTS = {
  shelter: { offsetM: -2.08, frontM: 4.62, up: 'post' },
  house: { offsetM: -2.32, frontM: 6.02, up: 'canes' },
  old: { offsetM: -1.84, frontM: 5.75, up: 'canes' },
  wagon: { offsetM: -1.95, frontM: 4.58, up: 'canes' },
  bare: { offsetM: 3.3, frontM: 5.95, up: 'fence' },
  block: { offsetM: -2.12, frontM: 5.55, up: 'canes' },
  garden: { offsetM: -2.35, frontM: 5.95, up: 'canes' },
} as const;
/** A row of them: as long, deep and high as its flowers, and how high what climbs goes: up a post, up canes, and along a fence (m). */
export const STATION_POTS_ROW = { lengthM: 0.96, depthM: 0.36, heightM: 0.62, upM: { post: 1.95, canes: 1.85, fence: 1.2 } } as const;
/** A small car of the light class, as those about the stations and at the crossings are: length, width and height (m). A light truck is KEI_TRUCK. */
export const KEI_CAR = { length: 3.35, width: 1.48, height: 1.56 } as const;
/** How high a van of that class is, and a light truck with the frame behind its cab or a hood over its bed (m). */
export const KEI_TALL = { van: 1.9, truck: 1.94 } as const;

/**
 * The car that waits at some of the crossings: the share of them with one; its middle from the road's −x
 * edge, on the left of the road as it comes to the track; and the lateral of its front, back from the
 * barrier, where the signal's shadow by day falls on the road before it and its wheels show over the arm (m).
 */
export const CROSSING_CAR = { share: 0.5, acrossM: 1.35, frontM: 16.8 } as const;

// Level crossings (world/crossings.ts, render/crossings.ts)
//
// A crossing's road runs straight out from the line on the window side: over the track flush
// with the rail top, down a ramp off the embankment, through the gap in the fence and on across
// the fields. Its signal post (two red lamps under the black-and-yellow crossing sign) and its
// barrier stand by the road where it leaves the railway's land at the fence line: the window
// shows nothing of the ground nearer than about 14 m, and the barrier's arm, a metre up, only
// clears the bench's backrest from about 11 m out. The post stands beyond the road's −x edge
// along the line: the world is drawn mirrored (TRAVEL_SCREEN_X), so that is the road's
// screen-right edge, on the left of road traffic coming towards the track, as Japan drives. The
// barrier's pivot stands beside the post, and its arm reaches across the road towards +x.
//
// The lights and the barrier are pure functions of the train's distance and the ride time
// (crossingState). The seat may be anywhere in the two-car train, so the train is taken to
// reach CROSSING_TRAIN_REACH_M either side of it.

/** The road beyond the embankment's crest: its ramp down to the ground, and how far out it runs (m). */
export const CROSSING_RAMP_RUN_M = 7;
export const CROSSING_ROAD_OUTER_M = MIDDLE_BAND_MAX;
/** The road's surface lies this far above the ground off the embankment, over the fields (m). */
export const CROSSING_ROAD_LIFT_M = 0.04;
/** The road deck's thickness over the track and the ramp (m). */
export const CROSSING_DECK_DEPTH_M = 0.2;
/** White edge lines along both sides of the road, in from its edges: width and inset (m). */
export const CROSSING_EDGE_LINE_M = 0.15;
export const CROSSING_EDGE_LINE_INSET_M = 0.3;
/**
 * The edge lines run from the embankment's crest, down the ramp, to this far out (m); further
 * out they would be under a pixel wide.
 */
export const CROSSING_EDGE_LINE_OUTER_M = 50;
/** The signal post: lateral, distance beyond the road's −x edge along the line, height and radius (m). */
export const CROSSING_POST_LATERAL = 12;
export const CROSSING_POST_OFFSET_M = 0.8;
export const CROSSING_POST_HEIGHT = 3.5;
export const CROSSING_POST_RADIUS = 0.08;
/** Black and yellow bands up the post (m), up to the lamps. */
export const CROSSING_POST_BAND_M = 0.25;
/** The two lamps: height of their centres, half the distance between them, lens and backplate radii (m). */
export const CROSSING_LAMP_HEIGHT = 2.45;
export const CROSSING_LAMP_HALF_SPACING = 0.45;
export const CROSSING_LAMP_RADIUS = 0.16;
export const CROSSING_LAMP_PLATE_RADIUS = 0.26;
/** The crossing sign (an X of two striped boards): its centre's height, board length and width (m), and the boards' angle from level (degrees). */
export const CROSSING_SIGN_HEIGHT = 3.1;
export const CROSSING_SIGN_LENGTH = 1.3;
export const CROSSING_SIGN_WIDTH = 0.2;
export const CROSSING_SIGN_ANGLE_DEG = 35;
/** A lamp's hood stands out this far from its housing over the lens (m). */
export const CROSSING_HOOD_DEPTH_M = 0.2;
/** A lit lens's red from Medium up, where the frame is HDR, against its colour on Low: well past the bloom's threshold. */
export const CROSSING_LAMP_LIT_INTENSITY = 5;
/** The horns on the post's top, one each way along the line: their axis's height, mouth radius and length (m). */
export const CROSSING_HORN_HEIGHT = CROSSING_POST_HEIGHT + 0.16;
export const CROSSING_HORN_RADIUS = 0.13;
export const CROSSING_HORN_LENGTH = 0.24;
/** Heights of the middles of the arrow box (which way a train comes) and the warning board on the post (m). */
export const CROSSING_ARROWS_HEIGHT = 2;
export const CROSSING_BOARD_HEIGHT = 1.62;
/** Black and yellow bands along the sign's boards and the barrier's arm (m). */
export const CROSSING_STRIPE_M = 0.22;
export const CROSSING_ARM_STRIPE_M = 0.45;
/**
 * The barrier: its arm's lateral (just behind the post, seen from the train), how far its pivot
 * stands from the post towards the road, the pivot's height, and the machine's lateral behind
 * the arm (m).
 */
export const CROSSING_BARRIER_LATERAL = 12.2;
export const CROSSING_BARRIER_OFFSET_M = 0.35;
export const CROSSING_BARRIER_PIVOT_HEIGHT = 0.95;
export const CROSSING_MACHINE_LATERAL = 12.48;
/** The arm reaches across the road to this far short of its other edge (m); its radius (m). */
export const CROSSING_ARM_TIP_INSET_M = 0.3;
export const CROSSING_ARM_RADIUS = 0.06;
/** The raised arm's angle from level (degrees). */
export const CROSSING_ARM_UP_DEG = 85;
/**
 * How far the train reaches either side of the seat (m): the seat may be anywhere in the
 * two-car train, so the whole train lies within this of it.
 */
export const CROSSING_TRAIN_REACH_M = TRAIN_LENGTH_M;
/**
 * The lights come on when the train's front is this far from the crossing's centre (m): about
 * 20 s at cruise speed. They go off once the train's rear has cleared the road.
 */
export const CROSSING_WARNING_M = 330;
/** The barrier lowers while the train's front comes from the first to the second distance before the crossing (m). */
export const CROSSING_LOWER_START_M = 250;
export const CROSSING_LOWER_END_M = 160;
/** The barrier rises while the train's rear runs this far past the road (m). */
export const CROSSING_RAISE_M = 60;
/**
 * The lamps alternate with this period (s): each is lit for half of it, one at a time, so each
 * flashes once a second, well under the 3 Hz flash limit.
 */
export const CROSSING_BLINK_PERIOD_S = 1;

// Villages and forests (world/villages.ts, world/forests.ts; render/villages.ts, render/forests.ts)
//
// Houses, vending machines and trees stand on the land use's hamlet, forest, orchard and grove
// parcels (world/landuse.ts), whose kinds follow the biome weights block row by block row. A
// hamlet's lanes and lots come with the land use (world/hamlets.ts); each lot holds at most one
// house (with, now and then, vending machines in front) or a few garden trees; a forest parcel
// is a jittered grid of trees, an orchard a square grid of small fruit trees and a grove one of
// bamboo or broadleaf clumps.
// Everything keeps VILLAGE_FEATURE_CLEARANCE_M clear of every station's, tunnel's and bridge's
// extent, and stays inside its own lot or grid cell, so nothing
// overlaps.

/** A lot's least length along its road (m): a hamlet's land along a road is cut into lots at least this long. */
export const HOUSE_LOT_M = 16;
/** Houses keep this far in from their yard's sides (m), where the yard is wide enough. */
export const LOT_MARGIN_M = 2;
/** Share of lots holding a house, per row of the land use's blocks (world/landuse.ts, parcelRow; nearest first). */
export const HOUSE_SHARE_BY_ROW: readonly number[] = [0.85, 0.8, 0.75];
/**
 * How far a house's front wall stands back from its lot's front edge (m), and at least how far
 * with vending machines before it. The houses along a lane line up within that, and so stand
 * within LANDUSE_FRONT_SETBACK_M of it however they are jittered.
 */
export const HOUSE_SETBACK_MIN_M = 3.2;
export const HOUSE_SETBACK_MAX_M = 4.6;
/** A house faces its lane, turned off it by up to this much either way (degrees). */
export const HOUSE_ROTATION_JITTER_DEG = 5;
/** A house's size is scaled by a factor in this range. */
export const HOUSE_SCALE_MIN = 0.92;
export const HOUSE_SCALE_MAX = 1.08;
/** House types and their weights when a lot draws one. */
export const HOUSE_TYPE_ODDS: Readonly<Record<'hipped' | 'gabled' | 'storehouse', number>> = {
  hipped: 4,
  gabled: 4,
  storehouse: 1.5,
};
/**
 * House shapes at scale 1 (m): walls `width` along the house's own x by `depth` along its z,
 * `wallHeight` to the eaves, `storeys` of wall, the roof's `pitch` (rise per run), its
 * `overhang` past the walls. `hipped` is a one-storey farmhouse, `gabled` a house of two storeys
 * and `storehouse` a storehouse or a farm shed: the box each keeps to, in which its forms
 * (HOUSE_RIDGE_M, world/houseLooks.ts) differ.
 */
export const HOUSE_SHAPES: Readonly<
  Record<
    'hipped' | 'gabled' | 'storehouse',
    { width: number; depth: number; wallHeight: number; storeys: number; pitch: number; overhang: number }
  >
> = {
  hipped: { width: 11, depth: 8, wallHeight: 3, storeys: 1, pitch: 0.5, overhang: 0.8 },
  gabled: { width: 9, depth: 7, wallHeight: 5.8, storeys: 2, pitch: 0.45, overhang: 0.6 },
  storehouse: { width: 5.5, depth: 4.2, wallHeight: 4.6, storeys: 1, pitch: 0.6, overhang: 0.5 },
};

/**
 * The top of each form's ridge at scale 1 (m; world/houseLooks.ts, HOUSE_FORMS): the forms of one
 * type fill the same plot of ground and differ in what stands on it (render/houseMesh.ts).
 */
export const HOUSE_RIDGE_M = {
  yosemune: 5.3,
  irimoya: 5.55,
  minka: 7.1,
  wing: 4.75,
  full: 7.7,
  stepped: 7.1,
  modern: 7.4,
  front: 7.95,
  kura: 6.35,
  board: 6.35,
  shed: 5.05,
} as const;
/** The television aerial on a ridge (m above it). */
export const HOUSE_AERIAL_M = 1.5;
/** An entrance's small roof (m), out in front of the house's front wall past its eaves: the share of houses with one, its width and its reach. */
export const HOUSE_PORCH = { share: 0.6, widthM: 2.5, reachM: 1.45 } as const;
/**
 * Washing out to dry on poles in the yard: the share of houses with any, how far off the eaves it
 * hangs, its poles' length and the room it takes across them (m). It and a porch keep this far off
 * everything else on the lot, and `edgeM` inside the lot's edge, where its wall or hedge is.
 */
export const LAUNDRY = { share: 0.6, gapM: 0.75, widthM: 3, depthM: 0.8 } as const;
export const HOUSE_SPOT = { gapM: 0.25, edgeM: 0.75 } as const;
/** Houses with a light on indoors at the golden hour: their share, and the most windows lit in one. */
export const HOUSE_LIT = { share: 0.3, most: 2 } as const;
/**
 * How much of a house is built (render/houseMesh.ts), by its distance from the track (m): with all
 * its fittings before `nearM`, the ones that show before `midM`, and beyond that only its roof, walls
 * and windows.
 */
export const HOUSE_DETAIL = { nearM: 46, midM: 82 } as const;

/** Share of houses with vending machines out front, and the most in one row, there or at a corner. */
export const VILLAGE_VENDING_SHARE = 0.09;
export const VILLAGE_VENDING_GROUP_MAX = 3;
/** A vending machine (m): width along its front, depth, height. */
export const VILLAGE_VENDING_WIDTH_M = 1;
export const VILLAGE_VENDING_DEPTH_M = 0.8;
export const VILLAGE_VENDING_HEIGHT_M = 1.83;
/** Room kept in front of a house for its vending machines, from its lot's front edge to its eaves (m). */
export const VILLAGE_VENDING_FRONT_M = 2.4;
/** How far a house's vending machines keep from its lot's front edge, and from the middle of its entrance (m). */
export const VILLAGE_VENDING_EDGE_M = 0.3;
export const VILLAGE_VENDING_ENTRANCE_M = 1.5;
/** Village content keeps this far clear of every line feature's extent (m). */
export const VILLAGE_FEATURE_CLEARANCE_M = 6;
/**
 * A station keeps its extent (plus the clearance) free out to this lateral distance (m), for
 * its platform, building and forecourt; beyond it the village goes on behind the station.
 * Tunnels and bridges keep their extent free at every lateral distance; a crossing's road runs
 * on as a lane, which a hamlet's lots line (world/hamlets.ts).
 */
export const STATION_YARD_LATERAL_M = 48;

// A hamlet's lanes and lots (world/hamlets.ts)

/** A hamlet's lane: narrow and paved (m). */
export const HAMLET_LANE_WIDTH_M = 3.6;
/** Share of a block's hamlets laid out with spines out from the line; the rest have a lane along each row. */
export const HAMLET_ACROSS_SHARE = 0.6;
/**
 * A lot is at least this deep back from its lane (m): spines and lanes along a row are laid no
 * closer than two such lots back to back. At a row's ends the lots facing the boundary roads
 * are HAMLET_END_LOT_DEPTH_M deep.
 */
export const HAMLET_LOT_MIN_DEPTH_M = 18;
export const HAMLET_END_LOT_DEPTH_M = 20;
/**
 * A lot's bare yard reaches this far back from its front edge (m), past its house, with the
 * garden behind it; or, on a lot with room beside the house, it is this wide with the garden
 * next to it. A garden is at least HAMLET_GARDEN_MIN_M wide or deep, unless the lot has room
 * for neither: then it is the strip left behind the yard.
 */
export const HAMLET_YARD_DEPTH_M = 15.5;
export const HAMLET_YARD_WIDTH_M = 16;
export const HAMLET_GARDEN_MIN_M = 3.5;
/** A garden's vegetable rows run along the line, so that they never strobe, this far apart (m). */
export const GARDEN_ROW_M = 1.1;

// A hamlet's boundaries (world/hamletEdges.ts, render/hamletEdges.ts)

/**
 * A lot's block wall (m): the strip it takes inside its lot's edge (its gateposts' width, the
 * body and coping narrower in the middle of it), the body's courses of blocks and a course's
 * height, the coping's height over them, and how much higher than the coping a gatepost stands.
 * About 1.2 m high, so it edges the lane without hiding the houses from the train.
 */
export const HAMLET_WALL = { stripM: 0.36, bodyM: 0.14, copingM: 0.24, courseM: 0.18, courses: [5, 6], copingHeightM: 0.1, postRiseM: 0.14 } as const;
/** A lot's trimmed hedge (m): the strip it takes inside its lot's edge, and its height's range. */
export const HAMLET_HEDGE = { stripM: 0.66, minHeightM: 1.05, maxHeightM: 1.35 } as const;
/** The opening in a lot's front boundary before its entrance (m), and how far the boundary stands off a vending machine's sides. */
export const HAMLET_OPENING_M = 3;
export const HAMLET_EDGE_MACHINE_GAP_M = 0.25;
/** A run of wall or hedge left shorter than this is not built (m). */
export const HAMLET_EDGE_MIN_M = 0.8;
/**
 * Share of a road's lots with a block wall along it (the rest have a hedge): each road draws its
 * own share in this range, so one lane is mostly walls and the next mostly hedges. A lot without
 * a house, a garden, has a wall half as often.
 */
export const HAMLET_WALL_SHARE: readonly [number, number] = [0.25, 0.8];
/** Share of the boundaries between lots left open, with neither wall nor hedge. */
export const HAMLET_SIDE_OPEN_SHARE = 0.3;

/**
 * The dark inside a hedge that runs along the line (render/hamletEdges.ts), behind its leaves: a plain body in steps along it, as
 * long as this share of its distance from the track and in this range (m), `high` of its height, and `from`
 * one share of its strip's width `to` another.
 */
export const HAMLET_HEDGE_STEP = { perLateral: 1 / 10, minM: 2.6, maxM: 8, high: 0.78, from: 0.44, to: 0.95 } as const;

// What a hamlet's hedges, gardens and yards show (world/yards.ts; render/vegetation/yardPictures.ts, render/yardThings.ts)

/**
 * A hedge's leaves are painted cards facing the line: a run along the line has a row of them, one across it
 * one behind another. Each kind's width over its height, and the share of the card's height its top
 * comes to.
 */
export const HEDGE_CARDS = {
  trim: { wide: 2.4, top: 0.9 },
  trimEnd: { wide: 0.66, top: 0.9 },
  grown: { wide: 1.9, top: 0.86 },
  grownEnd: { wide: 0.72, top: 0.88 },
} as const;
/** How much of a card the next one along covers, and how far a hedge's leaves reach out over its ends, to meet those round its corner (m). */
export const HEDGE_JOIN = { overlap: 0.16, overM: 0.12 } as const;
/** How far apart the leaves of a hedge across the line stand (m): this much, and this share of their distance from the track where that is more. */
export const HEDGE_ACROSS = { pitchM: 0.84, perLateral: 1 / 40 } as const;
/**
 * Far hedges have fewer cards, drawn wider than their pictures, whose leaves are too small to tell there: along the
 * line in proportion to their distance from `fromM` (m) on, across it as wide as they stand apart, so no gap shows
 * between two at the window's edge; up to `along` and `across` times.
 */
export const HEDGE_FAR = { fromM: 50, along: 2, across: 1.6 } as const;
/** The share of lots whose hedges are let go, how much taller than a clipped one they have grown, and the share whose hedges are of a dark evergreen. */
export const HEDGE_LOOKS = { grown: 0.34, taller: [1.22, 1.55], dark: 0.35 } as const;
/**
 * The characters a hamlet can have (world/hamletCharacter.ts, #252): the odds of its houses' types, and the share of the
 * one- and two-storey ones that are old; the share of block walls among its roadside boundaries, a road's least and
 * most, and of its hedges let go. The rest are shares of what they are elsewhere: how often the oldest form of
 * house and the newest are built, how built up the hamlet is, how often a garden has trees and rows, and how lived in
 * its houses look (lit, their washing out).
 */
export interface HamletCharacter {
  readonly types: Readonly<Record<'hipped' | 'gabled' | 'storehouse', number>>;
  readonly forms: Readonly<Record<'minka' | 'modern', number>>;
  readonly old: Readonly<Record<'hipped' | 'gabled', number>>;
  readonly built: number;
  readonly trees: number;
  readonly rows: number;
  readonly lived: number;
  readonly walls: readonly [number, number];
  readonly grown: number;
}
export const HAMLET_CHARACTERS = {
  mixed: { types: HOUSE_TYPE_ODDS, forms: { minka: 1, modern: 1 }, old: { hipped: 0.75, gabled: 0.4 }, built: 1, trees: 1, rows: 1, lived: 1, walls: HAMLET_WALL_SHARE, grown: HEDGE_LOOKS.grown },
  /** Farmhouses and their storehouses behind clipped hedges, a garden to each. */
  farming: { types: { hipped: 6, gabled: 2, storehouse: 2.4 }, forms: { minka: 2, modern: 0 }, old: { hipped: 0.97, gabled: 0.85 }, built: 0.95, trees: 1, rows: 1.15, lived: 1, walls: [0.02, 0.3], grown: 0.12 },
  /** Homes of the last fifty years, side by side behind their walls. */
  newer: { types: { hipped: 1.5, gabled: 7, storehouse: 0.3 }, forms: { minka: 0, modern: 2.5 }, old: { hipped: 0.2, gabled: 0.04 }, built: 0.8, trees: 0.6, rows: 0.7, lived: 1.3, walls: [0.75, 1], grown: 0.08 },
  /** Old houses, many gone, and what is left of their hedges. */
  fading: { types: { hipped: 5, gabled: 3, storehouse: 2.2 }, forms: { minka: 1.6, modern: 0.2 }, old: { hipped: 0.95, gabled: 0.75 }, built: 0.68, trees: 1.1, rows: 0.55, lived: 0.45, walls: [0.15, 0.5], grown: 0.85 },
} as const satisfies Readonly<Record<string, HamletCharacter>>;
/**
 * What grows in the kitchen gardens in midsummer, and by the doors: each picture's width over its height, how
 * tall it stands (m), and how far its tips bow under a full lean of the wind (m).
 */
export const YARD_CROPS = {
  corn: { wide: 1.15, heightM: [1.95, 2.35], swayM: 0.3 },
  cucumber: { wide: 1.35, heightM: [1.75, 1.95], swayM: 0.04 },
  tomato: { wide: 1.3, heightM: [1.6, 1.85], swayM: 0.05 },
  aubergine: { wide: 2, heightM: [1, 1.15], swayM: 0.08 },
  taro: { wide: 1.7, heightM: [1.25, 1.45], swayM: 0.2 },
  himawari: { wide: 0.95, heightM: [1.9, 2.4], swayM: 0.12 },
  glory: { wide: 0.6, heightM: [1.25, 1.5], swayM: 0.03 },
  greens: { wide: 3.4, heightM: [0.62, 0.7], swayM: 0.02 },
  negi: { wide: 3, heightM: [0.92, 1.04], swayM: 0.05 },
  imo: { wide: 3.6, heightM: [0.54, 0.62], swayM: 0.02 },
  potted: { wide: 1.6, heightM: [0.7, 0.9], swayM: 0.02 },
  ajisai: { wide: 1.4, heightM: [0.9, 1.2], swayM: 0.02 },
  hana: { wide: 1.5, heightM: [0.75, 0.95], swayM: 0.06 },
  tuft: { wide: 2, heightM: [0.3, 0.62], swayM: 0.1 },
} as const;
/**
 * A kitchen garden: the share of gardens dug as one, on a lot with a house and on one that is all garden; its plants'
 * room on either side of a row, and how far in from a wall or a hedge it keeps, and from the lot's own yard (m). How far from the track one is
 * still dug, its tall crops still stand plant by plant, and its low ones do (m): beyond, the ground of their bed is green. How often sunflowers stand at its back. The other gardens are mown grass.
 */
export const KITCHEN_GARDEN = { share: [0.9, 0.92], halfM: 0.42, edgeM: 1, openM: 0.5, dugM: 74, farM: 56, lowM: 42, sunflowers: 0.2 } as const;
/**
 * Its beds (#350, world/gardens.ts): how deep one is out from the line and how long along it, the trodden path between two
 * bands of them and between two in a band (m); from how wide a path runs through the whole of it (m); the share of beds dug and not
 * yet sown, and of those left to the grass; how far back in a bed a tall crop's row stands (share of its depth), its dark earth seen before it, and how far a low one's ranks lie back over it (share of its depth): flat ones all the way, and those that stand upright less, as they would seem to lean at the window's ends; how much earth is seen before and behind them (m); and how far a row's pictures may be drawn out along it; and how much broader they lie past `KITCHEN_GARDEN.lowM`, and past its `farM`.
 */
export const GARDEN_BEDS = { depthM: [1.9, 3], lengthM: [2.2, 5.4], pathM: [0.8, 1.2], gapM: [0.55, 0.85], throughM: 7.5, bare: 0.08, left: 0.07, rowAt: 0.62, lies: { greens: 0.65, imo: 0.75, negi: 0.4, aubergine: 0.35, taro: 0.3 }, earthM: [0.3, 0.42], stretch: 1.7, broad: [1.8, 3.4] } as const;
/**
 * The ground of a yard (#350): the worn way from its gate to the door (m), the share of them with stepping stones in it, the share of houses
 * with a bed of flowers at the wall, how deep and long it is (m), and with pots by the door; and the grass along the feet of the walls:
 * a tuft every so many metres of a wall, taken by a share of them, and how far from the track any still stands (m).
 */
export const YARD_GROUND = { wayM: 1.5, stones: 0.45, flowers: 0.9, flowerBedM: { deep: 0.95, long: [2, 4.2] }, pots: 0.5, foot: { pitchM: 2.3, share: 0.62, farM: 46 } } as const;
/**
 * What stands about in a yard: each thing's length, width and height (m), and the share of houses with one. All
 * keep `gapM` off anything else and `edgeM` inside the lot's edge, where its wall or hedge is, and none stands farther from the track than `farM`.
 */
export const YARD_THINGS = {
  truck: { length: 3.4, width: 1.48, height: 1.8, share: 0.2 },
  van: { length: 3.35, width: 1.48, height: 1.88, share: 0.22 },
  shed: { length: 1.9, width: 1.05, height: 2, share: 0.4 },
  poles: { length: 2.7, width: 0.7, height: 2, share: 0.75 },
  bicycle: { length: 1.7, width: 0.5, height: 1.05, share: 0.4 },
  butt: { length: 0.62, width: 0.62, height: 0.95, share: 0.3 },
} as const;
export const YARD_ROOM = { gapM: 0.2, edgeM: 0.85, farM: 82 } as const;
/** The trained garden pines and the clipped round shrubs of a yard: the share of houses with one, and their heights (m); the most shrubs, and the share of doors with morning glories up their canes. */
export const YARD_TREES = { pine: 0.3, pineM: [2.7, 3.7], shrubs: 0.55, most: 3, shrubM: [1, 1.55], glory: 0.3 } as const;

// A hamlet's shrine grove (world/shrine.ts)

/** The least lot a shrine grove takes, along its road and back from it (m). */
export const SHRINE_LOT_MIN_M = 20;
/**
 * Share of hamlets whose shrine stands on the nearest row, by the window; the others' is further
 * out, where its cedars rise over the roofs. And how likely a lot is taken there whose front does
 * not face the line, against one whose gate and hall are turned to the window.
 */
export const SHRINE_NEAR_SHARE = 0.75;
export const SHRINE_ASIDE_ODDS = 0.75;
/** The hall (m): its body's width along its front, its depth, the eaves' reach past them, the ridge's height. */
export const SHRINE_HALL = { width: 3.6, depth: 3, overhang: 0.75, height: 4.7 } as const;
/** The gate (m): from pillar to pillar, its top beam's length, depth and height, and how far it stands back from the road. */
export const SHRINE_GATE = { span: 2.7, width: 4.3, depth: 0.5, height: 3.5, setback: 1.2 } as const;
/** The swept ground: the path from the gate, and the forecourt round the hall (m; its width, and how far it reaches before the hall). */
export const SHRINE_PATH_M = 2.2;
export const SHRINE_COURT = { width: 7, front: 3.2 } as const;
/** The grove's trees: the cedars' heights, how far apart they stand and where they start, back from the road, leaving its front open; the broadleaf trees' heights at its front corners (m). */
export const SHRINE_CEDAR = { minHeight: 13, maxHeight: 16.5, pitch: 4.6, start: 8 } as const;
export const SHRINE_BROADLEAF = { minHeight: 6.5, maxHeight: 8 } as const;

/**
 * What stands at a hamlet's street corners (world/villages.ts): the share of corners with a row
 * of vending machines, a marker stone or a tree; the rest are left bare. A corner of a crossing's
 * road by the line has machines or nothing, with a share of its own. They stand this far from the
 * corner along either road (m), and this far off anything else on the lot.
 */
export const HAMLET_CORNER = { crossingVending: 0.85, vending: 0.2, marker: 0.18, tree: 0.24, insetM: 1, gapM: 0.3 } as const;
/**
 * Garden trees: the share of gardens with any, per row of the land use's blocks (as
 * HOUSE_SHARE_BY_ROW), the most in one, their heights (m), and the least worth planting where a
 * garden is narrow. They stand in a strip this deep at most along the garden's back (m), `gapM` off its
 * edges, so the rest of it stays open. A tree at a corner is one of `corner`'s heights.
 */
export const GARDEN_TREES = {
  shareByRow: [0.85, 0.6, 0.45] as readonly number[],
  max: 3,
  minHeight: 4.6,
  maxHeight: 7.8,
  leastHeight: 3.2,
  stripM: 7,
  gapM: 0.3,
  corner: [4.4, 6],
} as const;
/**
 * The undergrowth of a forest and a broadleaf grove (world/forests.ts): mounds, lower than they are
 * wide, at the feet of the trees. The share of trees with one, near the line (within `nearM` of it)
 * and farther off, and of the cells without a tree; near the line, the shares of those joined by a
 * second and a third, into one drift; their height, most near the lowest, and their crown's radius
 * over their height. A grove, tended, has this share of a forest's (`grove`).
 */
export const UNDERGROWTH = { atTree: [1, 0.4], open: 0.08, nearM: 48, second: 0.6, third: 0.45, grove: 0.4, heightM: [0.7, 2.5], crown: [0.6, 1] } as const;
/** A tree stands within this fraction of its cell's size of the cell's centre, either way. */
export const TREE_JITTER = 0.3;
/**
 * The woods (#197; world/woods.ts). A forest goes by in stretches about `cellM` long, their ends
 * straying by `strayM`. Every other one is the bright mixed wood, and `longerM` longer than the ones between; of
 * those, this share (`dark`) is a plantation of tall sugi or a bamboo grove (WOOD_ODDS: shares of their sum, on the plain and on the mountains
 * round the tunnels), so no two dark ones meet.
 */
export const WOODS = { cellM: 300, strayM: 50, longerM: 120, dark: 0.92 } as const;
export const WOOD_ODDS = {
  forest: { sugi: 6, bamboo: 4 },
  mountain: { sugi: 9, bamboo: 1 },
} as const;
/** A mixed wood's trees (world/forests.ts): grid pitch (m), share of grid cells holding a tree per row (world/landuse.ts, parcelRow; nearest first). */
export const FOREST_TREE_PITCH_M = 6.5;
export const FOREST_TREE_SHARE_BY_ROW: readonly number[] = [0.7, 0.9, 0.95];
/**
 * Share of a mixed wood's parcels that are mostly cedar; the rest are mostly broadleaf. On the mountains round
 * the tunnels (where the mountain biome outweighs the forest at a parcel's centre): MOUNTAIN_CEDAR_STAND_SHARE.
 */
export const CEDAR_STAND_SHARE = 0.55;
export const MOUNTAIN_CEDAR_STAND_SHARE = 0.85;
/** Share of the other kind mixed into either. */
export const FOREST_MIX = 0.12;
/**
 * The cards a wood is closed with (render/vegetation/standPictures.ts), and a willow's, a great tree's and a palm's: a card's width over its height, its
 * heights (m), and how high the dark at its foot reaches (m) with the share of the light its foot keeps. In those
 * seen into (`boles`, `sugiWall`, `caneWall`) that height is also how far up the light between its trunks fades.
 */
export const WOOD_CARDS = {
  stand: { wide: 0.26, heightM: [17, 22], dark: [4, 0.55] },
  cane: { wide: 0.46, heightM: [9.5, 13], dark: [3.5, 0.6] },
  boles: { wide: 0.75, heightM: [10, 15], dark: [7.5, 0.22] },
  sugiWall: { wide: 1.25, heightM: [11.5, 13.5], dark: [7.5, 0.22] },
  caneWall: { wide: 1.15, heightM: [9.5, 12], dark: [7, 0.24] },
  willow: { wide: 1.1, heightM: [6.5, 9.5], dark: [3.5, 0.4] },
  ferns: { wide: 2.1, heightM: [0.6, 1.15], dark: [1, 0.55] },
  // The leaves of the great tree by a platform (world/greatTree.ts), many to a tree: a clump in the light, and one in the shade behind.
  bough: { wide: 1.6, heightM: [0.7, 3], dark: [1.5, 0.86] },
  boughShade: { wide: 1.6, heightM: [0.9, 3.4], dark: [1.5, 0.8] },
  // The bright mixed wood by the line (#351): its wall, the tall trees of its edge, young ones in its light, and the brush at their feet.
  mixedWall: { wide: 1.25, heightM: [13.5, 17], dark: [2.2, 0.24] },
  oak: { wide: 0.95, heightM: [11, 16], dark: [3, 0.66] },
  sapling: { wide: 0.95, heightM: [3.2, 6], dark: [1.5, 0.7] },
  brush: { wide: 1.7, heightM: [1.1, 2.3], dark: [1.1, 0.42] },
  // The palm in a station's yard (world/forecourt.ts), whole on one.
  palm: { wide: 0.8, heightM: [5, 6.8], dark: [1.2, 0.62] },
} as const;
/**
 * How a wood is planted, from its edge in (world/woods.ts): ranks along the line, each a card or a tree, how far
 * apart (m) and how far each strays from its place (shares of that), the share of places with one, and where
 * in from the parcel's near edge they stand (m). Behind the last of them is the wall (WOOD_WALLS), beyond which nothing is
 * planted but the parcel's ends, where one looks in from beside it (WOOD_ENDS, WOOD_MANTLE). These are the nearest row's; the rows farther out
 * have WOOD_EDGES. A mixed wood's brush stands in layers, the higher the farther in; of a layer's this share (`spare`)
 * a preset draws as it does the small plants of a bank (QUALITY_PRESETS, `banks`).
 */
export const WOOD_RANKS = {
  sugi: [
    { plant: 'ferns', pitchM: 2.1, stray: 0.45, share: 0.85, from: 0.4, to: 2.8 },
    { plant: 'under', pitchM: 7, stray: 0.4, share: 0.55, from: 1.5, to: 3.5 },
    { plant: 'stand', pitchM: 6.4, stray: 0.34, share: 0.92, from: 3, to: 5.5 },
    { plant: 'ferns', pitchM: 3.4, stray: 0.4, share: 0.7, from: 5.5, to: 8 },
    { plant: 'stand', pitchM: 6, stray: 0.34, share: 0.85, from: 8.5, to: 12 },
    { plant: 'boles', pitchM: 6.5, stray: 0.4, share: 0.95, from: 13.5, to: 20.5 },
    { plant: 'under', pitchM: 5, stray: 0.45, share: 0.7, from: 14, to: 22 },
    { plant: 'ferns', pitchM: 1.9, stray: 0.45, share: 0.95, from: 21.8, to: 23.4 },
  ],
  bamboo: [
    { plant: 'ferns', pitchM: 3.4, stray: 0.4, share: 0.6, from: 0.6, to: 1.8 },
    { plant: 'cane', pitchM: 3.7, stray: 0.3, share: 0.92, from: 2, to: 4 },
    { plant: 'cane', pitchM: 3.4, stray: 0.3, share: 0.92, from: 5.5, to: 8.5 },
    { plant: 'under', pitchM: 9, stray: 0.45, share: 0.55, from: 9.5, to: 11.5 },
  ],
  mixed: [
    { plant: 'ferns', pitchM: 2.6, stray: 0.45, share: 0.7, from: 0.5, to: 2.6 },
    { plant: 'under', pitchM: 6.5, stray: 0.4, share: 0.6, from: 1.2, to: 3 },
    { plant: 'brush', pitchM: 2.3, stray: 0.45, share: 0.9, from: 1, to: 4, heightM: [1, 2] },
    { plant: 'brush', pitchM: 2.9, stray: 0.45, share: 0.85, from: 5.5, to: 9, heightM: [1.2, 2.3], spare: 0.15 },
    { plant: 'brush', pitchM: 3.1, stray: 0.45, share: 0.85, from: 11, to: 15, heightM: [1.3, 2.6], spare: 0.3 },
    { plant: 'brush', pitchM: 3.2, stray: 0.45, share: 0.95, from: 17, to: 21, heightM: [1.5, 2.9], spare: 0.4 },
    { plant: 'brush', pitchM: 3.4, stray: 0.45, share: 0.8, from: 8, to: 12.5, heightM: [1.1, 2], spare: 0.5 },
    { plant: 'sapling', pitchM: 9, stray: 0.45, share: 0.75, from: 2, to: 6, heightM: [2.8, 4.6] },
    { plant: 'sapling', pitchM: 7.5, stray: 0.45, share: 0.8, from: 9, to: 18, heightM: [3.8, 7] },
  ],
} as const;
/**
 * The ranks of a wood farther out, seen whole across the fields before it: its edge, where the light comes in and the
 * cedars keep their boughs to the ground, the taller behind the lower, a broadleaf tree here and there among them.
 * A plain tree's heights are its rank's (m). Bamboo is the same near and far.
 */
export const WOOD_EDGES = {
  sugi: [
    { plant: 'under', pitchM: 6, stray: 0.45, share: 0.6, from: 1.2, to: 3 },
    { plant: 'broadleaf', pitchM: 19, stray: 0.4, share: 0.5, from: 3.6, to: 5, heightM: [7, 10.5] },
    { plant: 'cedar', pitchM: 4.6, stray: 0.4, share: 0.95, from: 4, to: 7, heightM: [8.5, 15] },
    { plant: 'cedar', pitchM: 5, stray: 0.4, share: 0.92, from: 8.5, to: 12, heightM: [13, 19] },
  ],
  bamboo: [{ plant: 'cane', pitchM: 3.7, stray: 0.3, share: 0.92, from: 2, to: 4 }],
} as const;
/**
 * A wood's wall: which card, how far in it stands in the nearest row and farther out (m), and how far each card strays in and out (m); a card's neighbours overlap it by a third.
 * A plantation's `boles` have their shadows from the clear ground `clearM` before it, where no card stands; and the `light`
 * within it, seen whole from the line, is down to `left` of it where it stands farther out than `outM` (m, from and to): across the fields a wood is dark within, all of it down to `dim`. A grove's `light` is so too, but keeps more of it; over a cutting its cards stand `sunkM` down into the hill (m).
 * Over a cutting it stands `hill.at` in (m), on the hill's level top (CUTTING.levelM) and not at the hill's far foot, `sunkM` down into it, so that from below the light is a low strip under the boughs; and what stands more than `fromM` in before
 * it stands `close` as far from it as elsewhere, but no nearer than `clearM`; there undergrowth takes the place of the ferns, and in a share of their places `young` cedars, `heightM` high.
 * The bright mixed wood's (#351) has one in the nearest row alone, `pale` of the way over to the blue of the nearest hill; cuttings lie in the dark woods (world/cutting.ts).
 */
export const WOOD_WALLS = {
  sugi: { card: 'sugiWall', at: [24.5, 13], hill: { at: 14.5, sunkM: 2.8, fromM: 12, close: 0.65, clearM: 1.2, young: { share: 0.36, heightM: [2.5, 8] } }, strayM: 0.9, clearM: 2, light: { outM: [48, 60], left: 0.12, dim: 0.5 } },
  bamboo: { card: 'caneWall', at: [13, 7], sunkM: 1.6, strayM: 0.7, light: { outM: [48, 70], left: 0.5 } },
  mixed: { card: 'mixedWall', at: [23.5, 23.5], strayM: 1.1, pale: 0.5 },
} as const;
/**
 * How the bright mixed wood by the line stands (#351; world/woods.ts): its trees keep the places of their cells (FOREST_TREE_PITCH_M) but
 * draw together in clumps some `clumpM` apart, each `pull` of the way to its middle along the line, and a clump is of one height (`tall`, times its
 * trees' own, the lower the farther from its middle) and mostly of one kind: of cedar in the share `cedar` of them, in a cedar parcel and in a
 * broadleaved one. An `open` share of them is an opening instead, with only low trees in it. Within `edgeM` of its near edge its broadleaves are the tall ones (WOOD_CARDS, oak).
 * The sun's shadow falls on those as it does `clearM` from them (m), past their neighbours', and at a low sun on the brush and young trees at their feet `underM` farther off than elsewhere. Behind its wall (WOOD_WALLS) none are planted but within `endsM` of its ends.
 * Among its brush, and behind it, trees have `mounds` of the undergrowth at their feet that others have (UNDERGROWTH).
 */
export const MIXED_WOOD = { clumpM: 18, pull: 0.42, tall: [0.82, 1.22], cedar: [0.45, 0.14], open: 0.13, edgeM: 22, clearM: 22, underM: 16, endsM: 15, wallInM: 2.2, mounds: 0.35 } as const;
/** The ends of a wood farther out, beyond its wall, where one sees in from a track or a clearing: how far apart its trees stand going out (m, by row), and how far in from its end each file does (m). */
export const WOOD_ENDS = { pitchM: [4.5, 6.5, 9], inM: [2.9, 7.6] } as const;
/**
 * A plantation's ends in the nearest row: it thins out in low undergrowth and young cedars with their boughs to the
 * ground, before a track or a clearing. From how far in on (m), how far apart going out (m), and each file's place in from the end
 * (m), its `young` cedars' share and heights (m), and what stands where none does.
 * And in every row one cedar that closes the wall's own end (`closeM`): how far in, how far before the wall, and how high, and how far in the wall itself begins (m);
 * on a hill one stands too wherever a card of the wall is `stepM` higher than the next.
 */
export const WOOD_MANTLE = {
  fromM: 5, pitchM: 3.1, closeM: { inM: [3.1, 4], before: 1.4, heightM: [9, 12.5], wall: 3, stepM: 0.8 },
  files: [
    { inM: [2, 4.5], young: 0.45, heightM: [3.5, 8], else: 'under' },
    { inM: [5, 8.5], young: 0.6, heightM: [7, 12.5], else: 'stand' },
  ],
} as const;
/**
 * A bamboo grove's, as WOOD_MANTLE is a plantation's (#297): culms the lower the nearer its end, their plumes the nearer
 * the ground, and bushes. In every row the wall's end is hidden by a few such `plants`, each so far in from its side (`aside`, m) and `before` it (m); over a
 * cutting two more (`steps`) stand so at the side of every card of the wall that is `stepM` higher than the next.
 * All the culms' card is a full-grown clump, bare to half its height. One lower than those stands up to `sunk` of its card down in
 * the ground, all of that `lowerM` lower: a young one has its leaves from near the ground on.
 */
export const GROVE_MANTLE = {
  fromM: 3.5, pitchM: 2.9,
  sunk: 0.3, lowerM: 4,
  closeM: {
    wall: 2.6, stepM: 0.8,
    plants: [
      { plant: 'cane', aside: [-0.4, 0.5], before: [0.8, 1.4], heightM: [4.2, 5.2] },
      { plant: 'cane', aside: [-0.1, 0.9], before: [1.6, 2.2], heightM: [6.5, 8] },
      { plant: 'cane', aside: [1.4, 2.6], before: [0.9, 1.5], heightM: [8.5, 10.5] },
      { plant: 'under', aside: [-0.3, 0.8], before: [2.2, 3], heightM: undefined },
    ],
    steps: [
      { aside: [-0.3, 0.4], before: [0.8, 1.4], heightM: [9.5, 11] },
      { aside: [-0.6, 0.2], before: [1.6, 2.2], heightM: [5, 6.5] },
    ],
  },
  files: [
    { inM: [1.5, 4], young: 0.55, heightM: [3.8, 5.6], else: 'under' },
    { inM: [4.4, 8], young: 0.75, heightM: [5, 9.5], else: 'under' },
  ],
} as const;
/** How far (m) from a gap in the wood before it a wood in a farther row is still seen. */
export const WOOD_SEEN_M = 40;
/** A wood's floor (render/worldMaterials.ts): how far out its light has gone (m, from and to), and how much is left there. */
export const WOOD_FLOOR = { darkM: [23, 35], left: 0.42 } as const;
/**
 * The cuttings in the woods (world/cutting.ts): one for each `cellM` of the line at most, in `share` of them, where
 * the land lets it, `longM` long. Across it: its sheer foot `footM` out and `batterM` deep, its crest, how far
 * it stays level behind that under the trees, and where it is down again. It comes up out of the ground over `rampM`
 * at its ends, and keeps `clearM` from the line's features. There it runs out into the verge (`end`): it stops in tongues
 * up to `raggedM` in, is the verge's own grass patch by patch over `greenM` more, and its plants come up to their
 * height over `plantsM`. What grows on it: clumps in rows over its slope (m out from and to, and the share of places
 * with one), tufts over the top of its wall (`crest`) and in its face (`face`).
 */
export const CUTTING = {
  cellM: 260, share: 0.85, tries: 8, longM: [64, 170], stone: 0.6, wallM: [1.7, 3], topM: [5.5, 8.5], rampM: 24, clearM: 40,
  footM: 13.2, batterM: 0.55, crestM: 26, levelM: 34, outerM: 44,
  clumps: {
    pitchM: 2.6, reachM: 1.5, rows: [[14.2, 15.4, 0.62], [15.6, 17.6, 0.7], [17.8, 20.2, 0.68], [20.6, 24, 0.75]],
    each: { ferns: 5, weeds: 4, under: 2, kudzu: 3 }, heightM: { ferns: [0.7, 1.7], weeds: [0.5, 1.1], under: [0.8, 1.9], kudzu: [0.7, 1.2] },
  },
  end: { raggedM: 4, greenM: 7, plantsM: 16 },
  crest: { pitchM: 0.95, share: 0.72, heightM: [0.35, 1.25] },
  face: { share: 0.3, heightM: [0.3, 0.7] },
} as const;
/** The share of a forest's odd blocks that are cleared: paddies among the woods, the farthest row more often than not still wooded. */
export const CLEARING = { share: 0.24, wooded: 0.6 } as const;
/**
 * Tree kinds: height range (m), and crown radius at the widest as a fraction of the height. A
 * `bush` is a garden's or an orchard's (the woods' undergrowth has its own: UNDERGROWTH). A
 * `bamboo` is a clump of tall culms under drooping plumes of leaves, in a bamboo grove.
 */
export const TREE_SHAPES: Readonly<Record<'cedar' | 'broadleaf' | 'bush' | 'bamboo', { minHeight: number; maxHeight: number; crown: number }>> = {
  cedar: { minHeight: 11, maxHeight: 17, crown: 0.2 },
  broadleaf: { minHeight: 6.5, maxHeight: 10.5, crown: 0.42 },
  bush: { minHeight: 2.2, maxHeight: 3.8, crown: 0.42 },
  bamboo: { minHeight: 8, maxHeight: 12, crown: 0.24 },
};
/**
 * The trees' share of the wind (WIND, render/vegetation/treeCards.ts): how far a tree's top bends at
 * `atM` high under a full lean of 1 (m; the bend grows as the height to `power`), and how far a
 * mass of leaves shifts in its own time (m). A crown is drawn that much inside the description's.
 */
export const TREE_WIND = { bendM: 0.34, atM: 10, power: 1.5, flutterM: 0.045 } as const;
/** How far the tips of the verge's plants (world/verge.ts) bow under a full lean of 1 (m). */
export const VERGE_SWAY_M = { susuki: 0.9, weeds: 0.35, kudzu: 0.1, hydrangea: 0.06, daylilies: 0.2, reeds: 0.7, grasses: 0.24, broadleaves: 0.06, shoots: 0.14, goldenrod: 0.3, daisies: 0.16, dayflowers: 0.05, horsetails: 0.08, foxtails: 0.26 } as const;
/**
 * A tree is painted cards facing the line (#136; render/vegetation/treeCards.ts): within
 * `twoWithinM` of the line, from Medium up, its leaves on a card bulging `bulge` crown radii
 * towards it (`cells` a side) and its wood on a flat one `back` radii behind; else one flat card. A
 * tree's distance from the line never changes, so none changes form.
 */
export const TREE_CARDS = { twoWithinM: 48, bulge: 0.42, back: 0.18, cells: 3 } as const;
/**
 * The most cards of each kind one chunk's trees draw: a slot's instance pools. The most over 30
 * seeds × 200 chunks is about 1400, in a village, where hedges' leaves are up to 992, and 138 near crowns; treeCards.test.ts keeps
 * a sample within 80% of both. A chunk beyond them would drop its farthest trees, not fail.
 */
export const MAX_TREE_CARDS = { flat: 1680, crowns: 240 } as const;
/**
 * The wooded ridges' crowns (render/vegetation/ridgeCrowns.ts), for each ridge layer that has them,
 * the nearest first: the metres along the line a card, and between two rows towards the line; the
 * most rows; a card's height from the scrub to the old stands (m), how long a stand is (m), and how far its
 * light and shade draw together (0–1), so a wood quietens with distance; and how far its greens go over to the ridge's own paint
 * (0–1; palette.ts, ridge), which is bluer, so the hills go from green to blue in clear steps (#302).
 */
export const RIDGE_CROWNS: readonly { readonly alongM: number; readonly rowM: number; readonly rows: number; readonly heightM: readonly [number, number]; readonly standM: number; readonly calm: number; readonly blue: number }[] = [
  { alongM: 8.2, rowM: 6.5, rows: 5, heightM: [3.8, 7.6], standM: 46, calm: 0.15, blue: 0.1 },
  { alongM: 10.2, rowM: 8, rows: 3, heightM: [4.8, 9.2], standM: 85, calm: 0.25, blue: 0.2 },
];
/**
 * The rows of treetops laid over the wooded ridges' slopes between and below their cards
 * (render/worldMaterials.ts), from the cards' own pictures: a picture's height (m), and how far down
 * the slope the next row stands, in picture heights.
 */
export const RIDGE_WOODS = { heightM: [5.8, 7], down: 0.42 } as const;
/**
 * A preset with one row of ridge cards (Low) has them for the skyline alone: farther apart (times
 * `alongM`) and as much `taller`, and without this much of their foot, where the slope shows the same woods.
 */
export const RIDGE_CREST = { apart: 1.54, taller: 1.1, cut: 0.34 } as const;
/** The most ridge cards a far slot draws: every row of both ridges over its whole length, and a bay's headland's woods (world/bay.ts), a thousand of the most it takes: 2 249, over 300 seeds the bay of seed 85 near 22 400 m; or a village's trees (world/farVillages.ts), a hundred and more, which never stand by a bay. */
export const MAX_RIDGE_CARDS = 2304;
/**
 * The trees' pictures (render/vegetation/treePainter.ts): how many are painted a frame while the
 * ride starts, and how far beyond the window's edge a tree, or its shadow, has its own already (m).
 */
export const TREE_PAINT = { perFrame: 1, aheadM: 10 } as const;
/**
 * The stands the woods turn in (#361; render/vegetation/leafStands.ts): how long a stand is along the far hills and how high up them, and
 * a tuft of crowns in blossom (m); by how much a stand by the line is smaller than those, in the woods and on a tunnel's hill, where a window shows some thirty metres; over how many metres out a wood on
 * the plain changes as a hill's does over one up; the share of the trees by the line that go their own way. Of a turned green: how much of it is the leaf's paint, and how much of the light's own colour that takes;
 * how light a paint leaves it as light as it was: a lighter one lightens it by the root of that, a darker one darkens it; and how much more light the petals of a tree in blossom let through, how far their shade is lifted towards their light, and how much brighter yet they stand in the dusk.
 */
export const LEAF_STANDS = { alongM: 44, upM: 13, blossomM: [13, 8], near: 2.5, deepM: 2.5, strayed: 0.3, takes: 0.88, light: 0.5, level: 0.4, petals: 1.4, lifted: 0.66, aglow: 0.4 } as const;
/** Autumn's persimmons among the gardens' trees (#366): their share of those no taller than `toM`. */
export const PERSIMMONS = { share: 0.4, toM: 7 } as const;
/** Bare twigs in winter where no edge is smoothed (Low): by how many levels their pictures are read coarser, and how much is left of what covers a pixel there. Coarser or fuller is calmer, and the other way finer. */
export const BARE_TWIGS = { coarser: 0.62, thin: 0.72 } as const;
/**
 * How many of the stands have which leaves, by season: the share of the first paint, the second and the third (palette.ts, SeasonColours.leaves),
 * the rest evergreens. On the wooded hills, and as the last the share of their crowns in blossom; and of the trees by the line that are no evergreens.
 * `take`: how far those three take their paint, all of it if nothing is said; the rest of a green is the hour's own, bluer in the shade and yellower in the sun; over 1, all of it, and their shade is lifted by what is over towards their light, as bare twigs have it.
 */
export const SEASON_LEAVES: Readonly<Record<'summer' | 'autumn' | 'winter' | 'spring', { readonly hills: readonly [number, number, number, number]; readonly woods: readonly [number, number, number]; readonly take?: number }>> = {
  summer: { hills: [0, 0, 0, 0], woods: [0, 0, 0] },
  autumn: { hills: [0.13, 0.36, 0.3, 0], woods: [0.36, 0.3, 0.28] },
  // Every broadleaf is bare, in one of three greys; what of the hills is none is cedars.
  winter: { hills: [0.3, 0.26, 0.2, 0], woods: [0.36, 0.34, 0.3], take: 1.8 },
  spring: { hills: [0.5, 0.24, 0, 0.15], woods: [0.55, 0.33, 0], take: 0.72 },
};
/**
 * What is in flower in spring (#367; render/vegetation/springPlants.ts). `lots`: the share of the lots of a kind whose broadleaves are cherries, all of a lot's together, and
 * in the woods and groves of single trees; `shrines`: of the trees before a shrine; `orchards`: of the orchards, all of one. `levees`: along which of them rape runs (m out), a card of it `everyM`, in drifts
 * about so long over this share of them, milk vetch over another (`vetch`), and how high their cards are, by the crop whose box each takes (m). `petals`: off the cherries this near, and how high the card of those that lie is (m).
 */
export const SPRING_BLOSSOM = {
  lots: { hamlet: 0.8, farm: 0.8, verge: 0.85, orchard: 0, forest: 0.12, grove: 0.1 } as Readonly<Partial<Record<string, number>>>,
  shrines: 0.7,
  orchards: 0.3,
  levees: { fromM: 21, toM: 80, everyM: 1.75, driftM: 16, share: 0.42, vetch: 0.44, heightM: { imo: [0.6, 0.8], aubergine: [1.1, 1.3] } },
  petals: { toM: 55, highM: 0.5 },
} as const;
/**
 * What comes down from the trees (#389; render/vegetation/falling.ts), off those no farther out than `toM`: at most so many at a time off one (`most`; `behind` times as many off one by a station, where the train stands) and in one chunk (`pool`),
 * from no higher than `highM`, each so long (`sizeM`) and falling about so fast (`mps`); on its way the wind takes it about `driftM`, half of it before the place it is given and half past it, and it rocks by `rockM` to each side.
 */
export const FALLING = { toM: 55, most: 40, behind: 2.5, pool: 1000, highM: 6.5, sizeM: { spring: 0.25, autumn: 0.34 }, mps: { spring: 0.62, autumn: 0.8 }, driftM: 3, rockM: 0.36 } as const;
/**
 * An orchard parcel (world/forests.ts) is a square grid of small, round fruit trees (a `bush`'s
 * shape, among its tallest), at least this far apart (m; each parcel's grid stretched to fit it),
 * in straight rows along and across the line; a cell holds one with this share, so a few gaps
 * break the rows.
 */
export const ORCHARD_TREE_PITCH_M = 5;
export const ORCHARD_TREE_SHARE = 0.93;
/**
 * A grove parcel is a bamboo grove (this share of them) or a broadleaf grove: clumps on a grid
 * this far apart (m), jittered as forest trees are, a cell holding one with GROVE_TREE_SHARE. A
 * broadleaf grove has the forest's undergrowth (UNDERGROWTH); a bamboo grove has none.
 */
export const GROVE_BAMBOO_SHARE = 0.5;
export const GROVE_TREE_PITCH_M = 5.2;
export const GROVE_TREE_SHARE = 0.85;

// Land use (world/landuse.ts)
//
// The middle band is laid out the way land is used before anything stands on it (PLAN §9, "The
// place"). Along the line, cross tracks (farm tracks perpendicular to the line) cut the land
// into blocks; a crossing's road, running on as a lane, is a block boundary too. Across the
// line, each block is cut into three rows near the ground rows' edges, with a farm track
// parallel to the line along a row edge where the block calls for one. An irrigation ditch runs
// beside every farm track, on the side of the block or row it feeds, and parcels (paddy blocks,
// dry fields, orchards, groves, hamlet land and forest) tile what is left. The middle band's
// ground draws the lanes, tracks and ditches (render/roads.ts) and a strip per parcel
// (world/generate.ts, render/ChunkBuilder.ts); trees fill the forest, orchard and grove parcels
// (world/forests.ts) and the hamlet's lots its parcels (world/villages.ts).

/** Nominal block length along the line, between cross tracks (m), and each inner boundary's jitter as a share of it. */
export const LANDUSE_BLOCK_M = 110;
export const LANDUSE_BLOCK_JITTER = 0.25;
/**
 * A line segment's first cross track moves to a crossing whose road centre lies within this of
 * the segment's start (m), so no block between them is too short for a parcel.
 */
export const LANDUSE_SNAP_M = 40;
/**
 * A farm track: its width (m) and its surface's height above the ground (m): a low bed of packed
 * earth, its sides little more than a step out of the grass.
 */
export const LANDUSE_TRACK_WIDTH_M = 3;
/** Its two wheel ruts: how far off its middle each lies, and half its width, as shares of its own width. */
export const TRACK_RUTS = { at: 0.27, half: 0.125 } as const;
export const LANDUSE_TRACK_TOP_M = 0.06;
/**
 * Where a cross track starts across the line (m): it runs in over the near band's grass to just
 * beyond the line's poles (POLE_LATERAL), the foot of the railway's land, below the window's
 * sill, so it never starts in a field. It passes a station's yard (STATION_YARD_LATERAL_M: open
 * ground behind the platform), leading to the station.
 */
export const LANDUSE_TRACK_INNER_M = POLE_LATERAL + 1;
/** An irrigation ditch (a concrete U-channel): its width, its depth below the ground and its rim's height above it (m). */
export const LANDUSE_DITCH_WIDTH_M = 1.2;
export const LANDUSE_DITCH_DEPTH_M = 0.6;
export const LANDUSE_DITCH_RIM_M = 0.1;
/**
 * How a ditch is drawn (render/roads.ts): its concrete walls' thickness, and how far below the
 * ground its water stands (m). A cross track's ditch starts where the near band's grass ends
 * (NEAR_GROUND_OUTER): nearer, it runs on in a culvert under the grass.
 */
export const LANDUSE_DITCH_WALL_M = 0.12;
export const LANDUSE_DITCH_WATER_M = 0.35;
/**
 * Where a block's rows meet across the line: each edge lies at the ground rows' edge
 * (GROUND_ROW_EDGES[1] and [2]) plus up to LANDUSE_ROW_EDGE_JITTER_M, hashed per block. The
 * first is never nearer than STATION_YARD_LATERAL_M, so a track there runs on behind a station.
 */
export const LANDUSE_ROW_EDGES: readonly number[] = [48, 90];
export const LANDUSE_ROW_EDGE_JITTER_M = 6;
/** Share of blocks with a farm track parallel to the line along each row edge (where a row beside it is farmland). */
export const LANDUSE_PARALLEL_TRACK_SHARE = 0.55;
/** A parcel is at least this long along the line and this deep across it (m). */
export const LANDUSE_PARCEL_MIN_LENGTH_M = 20;
export const LANDUSE_PARCEL_MIN_DEPTH_M = 12;
/** A row of farmland is cut across the line into parcels about this deep (m). */
export const LANDUSE_FARM_PARCEL_DEPTH_M = 25;
/**
 * A verge plot (world/landuse.ts, world/props.ts): the end of a paddy block or dry field at a
 * block's corner, left in rough grass beside the road there, `widthM` along the line. The share of
 * such corners with one, per row of the block (nearest first).
 */
export const LANDUSE_VERGE = { widthM: 6.4, shareByRow: [0.42, 0.2, 0.14] as readonly number[] } as const;
/**
 * What a verge plot is left for: a farm shed (this share of them), a marker stone where a farm
 * track meets its road (this share of those left there), or else a tree; and the share of sheds
 * with a tree at the plot's other end.
 */
export const VERGE_SHED_SHARE = 0.6;
export const VERGE_MARKER_SHARE = 0.55;
export const VERGE_SHED_TREE_SHARE = 0.4;
/** How far a plot's things stand from its edges, and a shed from its near or far end (m); its tree's heights. */
export const VERGE_INSET_M = 0.5;
export const VERGE_SHED_END_M = 1;
export const VERGE_TREE = { minHeight: 5.4, maxHeight: 7.2 } as const;
/** Props (world/props.ts, render/props.ts; m): width along the front, depth, height, and the shed's eaves past its walls. */
export const FARM_SHED = { width: 3.2, depth: 2.3, height: 2.75, overhang: 0.3 } as const;
export const MARKER_STONE = { width: 0.62, depth: 0.62, height: 1.15 } as const;
/** Share of the parcels at the woods' edge (forest or mountain meeting open land) that are orchards; the rest are groves. */
export const LANDUSE_ORCHARD_SHARE = 0.5;
/** A farm track and its ditch cut shorter than this by an exclusion are left out (m). */
export const LANDUSE_CORRIDOR_MIN_M = 10;
/**
 * A house fronts a road (world/landuse.ts, frontsRoad) when its front edge stands at most this
 * far back from the road's edge (m) and is turned at most this far from parallel to it (degrees).
 */
export const LANDUSE_FRONT_SETBACK_M = 6;
export const LANDUSE_FRONT_TURN_DEG = 10;

// Between the hamlets (#127; world/farmland.ts, world/pylons.ts)

/**
 * What stands out in the fields, block by block of the land use: a farmstead (called for in this share
 * of the blocks, but not two running), with greenhouses beside it (that share of farmsteads, where the
 * block is long enough), or greenhouses alone (that share of the rest); never in more than `most` blocks
 * running. The others are left to the fields. They take the end of a paddy block or dry field along the
 * cross track after it, `steadM` or `glassM` long (and `besideM` more for a farmstead's greenhouses), from
 * `nearM` to `farM` out, a farmstead no nearer than `steadNearM`, on land at least `steadDepthM` deep.
 */
export const FARMLAND = {
  steadShare: 0.5,
  steadGlassShare: 0.6,
  glassShare: 0.34,
  most: 3,
  steadM: [38, 44],
  glassM: [26, 42],
  besideM: 27,
  nearM: 46,
  farM: 110,
  steadNearM: 56,
  steadDepthM: 22.6,
} as const;
/**
 * Grassy banks: a low ridge of rough grass (m) along the near edge of a farm's land, and of this share
 * of the dry fields from `nearM` out.
 */
export const FIELD_BANK = { widthM: 1.5, heightM: 0.5, share: 0.4, nearM: 30 } as const;
/** A farmstead's main house, larger than a hamlet's (scale of HOUSE_SHAPES.hipped), and its barn. */
export const STEAD_HOUSE_SCALE = [1.14, 1.26] as const;
export const STEAD_BARN_SCALE = 1.22;
/** The windbreak behind it (m): its few tall cedars, their crowns `spread` times a forest's as they grow in the open, and the clump of broadleaves at one end. */
export const STEAD_CEDAR = { minHeight: 13, maxHeight: 17, spread: 1.4 } as const;
export const STEAD_BROADLEAF = { minHeight: 7, maxHeight: 9.6 } as const;
/** In its yard (m): a persimmon, shrubs by the walls, and how much of its front a wall or a hedge closes. */
export const STEAD_PERSIMMON = { minHeight: 3.6, maxHeight: 4.8, share: 0.75 } as const;
export const STEAD_SHRUB = { minHeight: 1.7, maxHeight: 2.5 } as const;
export const STEAD_FRONT_SHARE = [0.4, 0.68] as const;
/** A white kei truck and a stack of crates (m), and the share of farmsteads with a truck in the yard. */
export const KEI_TRUCK = { length: 3.4, width: 1.48, height: 1.8, share: 0.5 } as const;
export const CRATES = { length: 1.9, width: 1.2, height: 1.35 } as const;
/**
 * What a farmer leaves in the fields (#223; world/fieldThings.ts), each with its size (m): scarecrows in this
 * share of the paddies whose near edge is within `toM`, one to three `apartM` apart, `edgeM` clear of its edges and up to `inM`
 * further in; a water gate in the near levee of this share of those, `cornerM` from its corner; and a kei
 * truck on this share of the farm tracks, between `lateralM` out.
 */
export const FIELD_THINGS = {
  scarecrow: { length: 1.5, width: 0.5, height: 1.75, share: 0.16, toM: 34, apartM: [4, 9], edgeM: 3, inM: 9 },
  gate: { length: 0.9, width: 0.5, height: 0.95, share: 0.4, toM: 60, cornerM: 2.4 },
  truck: { share: 0.08, lateralM: [24, 70] },
} as const;
/** A greenhouse (m): its width, its height, how high its sides stand before they bend over, the gap to the next, the odds of one, two or three side by side, and the share with a lamp left on in the evening. */
export const GREENHOUSE = { width: 5.6, height: 2.9, sideM: 1.15, gapM: 1.5, odds: [0.15, 0.45, 0.4], lampShare: 0.16 } as const;

/**
 * Power lines on lattice towers (world/pylons.ts): now and then one comes over the hills, passes the
 * line beyond the fields and goes off again. It is `nearM` from the track at its nearest, where it
 * turns within about `bendM`, and climbs away by `slope` to either side, its towers `spacingM` apart along it, from behind one ridge of the
 * mountains to behind another (`farM`).
 */
export const PYLON = {
  periodM: 4400,
  share: 0.8,
  nearM: [172, 235],
  slope: [0.62, 0.95],
  bendM: 40,
  farM: 1180,
  spacingM: 185,
  heightM: [36, 43],
  /** Half its width at the foot and from its waist up, and its waist's height as a share of its own (m). */
  footM: 3.4,
  waistM: 0.75,
  waistAt: 0.6,
  /** The cross arms: heights as shares of its own, and half lengths (m). */
  arms: [[0.66, 6.2], [0.78, 5.2], [0.9, 4.4]],
  /**
   * Radii (m): its legs' at the foot, the waist and the top, its braces' at the foot and the top, its
   * arms' and its wires'. The haze lies thickest at the ground and the sky stands behind the top, so
   * thinner members up there, paler by it (render/surface.ts, createWireMaterial), keep it one tone.
   */
  legRadius: [0.36, 0.2, 0.1],
  braceRadius: [0.2, 0.08],
  armRadius: 0.1,
  wireRadius: 0.07,
  /** The wires' sag as a share of their span, and the pieces each hangs in. */
  sag: 0.035,
  wireSegments: 6,
  /** Past this far out (m) its towers and wires are drawn plainer. */
  plainM: 420,
} as const;

/**
 * Wooden power poles beside some of the farm tracks that run out between fields (#302; world/trackPoles.ts): this share of
 * them, never two running. The first stands `firstM` from the line, beyond the railway's own poles and wires, with a stay; the others
 * follow about `spacingM` apart, `strayM` at most off it, `besideM` off the track's edge, out over the plain to a village there or
 * into the woods at the hills' foot (`woodsM`), where those stand at least `hideM` high. A pole carries a cross arm, `armM` to either side and
 * `armDownM` below its top, and a wire on each insulator there, `wiresM` from its middle, that sags by `sag` of its span.
 */
export const TRACK_POLES = {
  share: 0.8,
  firstM: 18.5,
  spacingM: 28,
  strayM: 1.6,
  besideM: 0.38,
  woodsM: 292,
  hideM: 7,
  heightM: [7.3, 8.1],
  armM: 0.78,
  armDownM: 0.42,
  wiresM: [-0.68, 0.2, 0.68],
  insulatorM: 0.17,
  radiusM: [0.14, 0.095],
  wireRadiusM: 0.012,
  sag: 0.024,
  stayM: 3.6,
} as const;
/**
 * A shrine's grove out in the fields (#302; world/fieldGrove.ts): one at most in a segment of the line (LINE_SEGMENT_M), in this share
 * of those with room, `lengthM` long at the end of a block's middle row, at least `leastDepthM` deep. Its old trees
 * stand on a rise behind a wall of stone, `riseM` high, `apronM` in from its front, their tops `treeM` up.
 */
export const FIELD_GROVE = {
  share: 0.85,
  lengthM: [42, 50],
  /** Clear of a station, a tunnel and a bridge, and of its segment's ends (m). */
  clearM: 260,
  endM: 330,
  leastDepthM: 33,
  apronM: 5.6,
  riseM: [1.1, 1.5],
  edgeM: 1.4,
  pathM: 2,
  treeM: [16, 22.5],
  gateScale: 1.6,
  hallScale: 1.35,
  lantern: { height: 1.9, width: 0.86, lightM: 1.42 },
  lanternScale: 1.3,
  steps: { width: 3, runM: 0.36 },
} as const;
/**
 * A village at the foot of the woods, beyond the middle band (#302; world/farVillages.ts): one at most in a far slot's length of the
 * line, in this share of those that are fields there, `lengthM` long. Its houses stand in rows, the first from `nearM` out, the others `rowM` behind,
 * about `pitchM` apart along each, with trees behind and between them, and a flowering one here and there.
 */
export const FAR_VILLAGE = {
  share: 0.8,
  lengthM: [240, 430],
  nearM: [186, 212],
  rowM: 15,
  rows: 3,
  pitchM: 15.5,
  filled: [0.8, 0.72, 0.55],
  scale: [1, 1.24],
  beltM: [8, 12.5],
  bushM: [2.4, 4.4],
  blossomM: [2.8, 4.4],
} as const;

/**
 * The weather (#189, sim/Weather.ts): a spell of rain drifts over the line now and then. Each `cellM` of line has one
 * by the odds of `share`, its rain `lengthM` long. The sky closes over `closeM` before the first drops and opens as slowly after the
 * last; the rain itself comes and goes over `edgeM`, and swells and slackens every `swellM`, never below `least`. None falls before `clearM`,
 * so a ride opens under a clear sky. At 60 km/h a kilometre is a minute.
 */
export const RAIN_SPELL = { cellM: 16_000, share: 0.65, lengthM: [4000, 7000], closeM: 1800, edgeM: 700, swellM: 900, least: 0.45, clearM: 7000 } as const;
/**
 * The break (#304): towards a spell's end, from `beforeM` before the last drops, the cloud tears open somewhere before the
 * window, over `easeM`, and light falls through it while the share `rain` of the rain still does; then the sky clears
 * behind it. While the rider holds the rain one comes along now and then: in the share `held.share` of the line's cells of
 * `cellM`, whole over `fullM`, none before `clearM`. At 60 km/h a kilometre is a minute.
 */
export const RAIN_BREAK = { beforeM: 2300, easeM: 900, rain: 0.4, held: { cellM: 8000, share: 0.8, fullM: [1000, 1700], clearM: 1200 } } as const;
/** The ground is wet through after `soakS` of full rain, and dry again `dryS` after it (s). */
export const RAIN_WET = { soakS: 40, dryS: 240 } as const;
/** How long the weather a rider chooses takes to come (s): the sky, and the rain, which waits until the sky is half closed. */
export const WEATHER_SWITCH = { skyS: 6, rainS: 8 } as const;
/** The sky's colours close over by this much at a time (render/LiveHour.ts), some ten times a second as a spell comes: a level of a colour at most. */
export const WEATHER_STEP = 0.001;
/** How far the sky closes over (0–1) as the lamps come on for it (render/hours.ts): none of them under the blue sky that is left before. */
export const LAMPS_UNDER_CLOUD = { from: 0.4, to: 1 } as const;

/**
 * The rain on the window (#190, sim/GlassRain.ts), in metres of glass; it steps `stepS` at a time, whatever the frame rate.
 * - `perS`: drops that land in a second of the heaviest rain; `radius`: from the smallest to the largest, most of them small;
 * - `cluster`: the share of them that lands near the one before, and how near (m);
 * - `dryMS`: how fast one dries (m of its radius a second), so many times as fast by `dryWind` m/s of ride, and `dryAfter` times once
 *   no rain falls;
 * - `lean`: the speed (m/s) at which the wind along the glass pulls as hard as the drop's own weight: standing they run down, at a
 *   line's speed back, nearly level; `turnS`: how soon they follow it;
 * - `start`: how many begin to run in a second of the heaviest rain, standing and at `atSpeed`, and from what radius up;
 * - `run`: how fast a runner goes (m/s) standing, and more for every m/s of the ride; `loss`: the radius it leaves behind on each metre;
 *   `wipes`: how wide it clears the glass on its way, against itself;
 * - `wander`: how far it strays from its way (rad), standing and at speed, over how many metres of it;
 * - `trail`: how long its wake shows (s), and the drops it leaves in it: how far apart (m), and their radius.
 */
export const GLASS_RAIN = {
  stepS: 1 / 60,
  perS: 24,
  radius: [0.0036, 0.0165],
  cluster: { share: 0.45, m: 0.045 },
  dryMS: 0.00022,
  dryWind: 24,
  dryAfter: 5,
  lean: 9,
  turnS: 0.6,
  start: { standing: 1.3, moving: 3.6, atSpeed: 14, radius: 0.0085 },
  run: { standing: 0.13, perSpeed: 0.021, loss: 0.0018, least: 0.0058, most: 0.017, wipes: 1.9 },
  wander: { standing: 0.75, moving: 0.24, standingM: 0.07, movingM: 0.14 },
  trail: { s: 1.7, everyM: [0.025, 0.11], radius: [0.0028, 0.0052] },
  /** A runner's jolt at a rail joint: how much faster for a moment, and how far it dips (rad). */
  jolt: { faster: 0.7, dip: 0.6 },
  /** With less motion (`prefers-reduced-motion`): the share of runners that start, and of their speed. */
  calm: { runners: 0.3, speed: 0.4 },
  /** In snow (#369) a few flakes that stick, in a second of the heaviest: their radius; over how long one melts to a drop of so much of it (s); and that dries so many times as fast. None runs. */
  flakes: { perS: 1.8, radius: [0.01, 0.019], meltS: 7, drop: 0.5, dry: 12 },
} as const;

/**
 * The rain outside (#190, render/rain/): how many drops the window has room for, sitting and running; how many streaks fall at
 * once in the heaviest rain, by preset; `calm`: with less motion, the share of them that falls, and how fast; `rings`: on the water and
 * wet ground, the time (s) and the way along the line (m, a power of two) after which their pattern begins again.
 */
export const RAIN = {
  beads: 460,
  runners: 20,
  streaks: { low: 1050, medium: 2350, high: 3000, ultra: 3600 },
  calm: 0.45,
  rings: { wrapS: 600, wrapM: 1024 },
} as const;
