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

/** Depth bands as lateral distances from the track centreline (m). */
export const NEAR_BAND_MIN = 5;
export const NEAR_BAND_MAX = 15;
export const MIDDLE_BAND_MIN = 20;
export const MIDDLE_BAND_MAX = 150;
export const FAR_BAND_MIN = 300;
export const FAR_BAND_MAX = 3000;

/** Half-width of the envelope around the track centreline that no object may enter (m). */
export const TRACK_CLEARANCE = 2.5;
/** Height of the rails' running surface above the ground datum (m). */
export const TRACK_BED_HEIGHT = 1.2;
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
export const POLE_LATERAL = 7;
export const POLE_HEIGHT = 8;
export const POLE_RADIUS = 0.15;
/** Heights of the wire attachment points on every pole (m), top wire first. */
export const WIRE_ATTACH_HEIGHTS: readonly number[] = [7.6, 7.0, 6.3];
/** Wire sag at mid-span as a fraction of the span length. */
export const WIRE_SAG_RATIO = 0.025;

/** Fence along the line: post spacing, run length in posts, share of runs that are built (m). */
export const FENCE_POST_SPACING = 2.5;
export const FENCE_RUN_POSTS = 48;
export const FENCE_PRESENCE = 0.6;
export const FENCE_LATERAL = 10;
export const FENCE_POST_HEIGHT = 1.1;
export const FENCE_POST_RADIUS = 0.06;

/** Ground strips (paddies and fields) in the middle band: lateral row edges and field length (m). */
export const GROUND_ROW_EDGES: readonly number[] = [MIDDLE_BAND_MIN, 48, 90, MIDDLE_BAND_MAX];
export const FIELD_LENGTH = 60;
/** Field boundary jitter as a fraction of FIELD_LENGTH (< 0.5 keeps boundaries ordered). */
export const FIELD_JITTER = 0.3;
/** Share of fields that are rice paddies; the rest are dry fields. */
export const PADDY_SHARE = 0.65;

/** Far ridge layers, nearest first: lateral depth, sample step, noise wavelength, height range (m). */
export const RIDGE_LAYERS: readonly {
  readonly depth: number;
  readonly step: number;
  readonly wavelength: number;
  readonly minHeight: number;
  readonly maxHeight: number;
}[] = [
  { depth: 450, step: 20, wavelength: 320, minHeight: 15, maxHeight: 70 },
  { depth: 1100, step: 40, wavelength: 700, minHeight: 50, maxHeight: 170 },
  { depth: 2400, step: 50, wavelength: 1500, minHeight: 120, maxHeight: 380 },
];

/** Clouds: count per chunk and placement ranges (m). */
export const CLOUDS_PER_CHUNK_MAX = 2;
export const CLOUD_LATERAL_MIN = 1800;
export const CLOUD_LATERAL_MAX = 3200;
export const CLOUD_HEIGHT_MIN = 350;
export const CLOUD_HEIGHT_MAX = 900;
export const CLOUD_WIDTH_MIN = 250;
export const CLOUD_WIDTH_MAX = 700;
/** Number of baked cloud shapes a cloud's `variant` indexes. */
export const CLOUD_VARIANTS = 4;
