// Tunable values, one flat list of exported constants. Units are in the names or comments.

// Renderer
/** Upper bound on the device pixel ratio the renderer draws at. */
export const DPR_CAP = 2;
export const CAMERA_FOV_DEG = 50;
export const CAMERA_NEAR_M = 0.1;
export const CAMERA_FAR_M = 5000;

// Look (colours live in palette.ts)
/** Aerial perspective: view distances (m) where the fade towards the fog colour starts and ends. */
export const FOG_NEAR_M = 60;
export const FOG_FAR_M = 3000;
/** Strongest fade towards the fog colour (0–1), reached at FOG_FAR_M. */
export const FOG_MAX = 0.85;
/** Extra shadow-tint colour added in the shadow band, so dark surfaces still shade to a hue. */
export const SHADOW_LIFT = 0.05;
/** Width (texels) of the shared toon ramp texture. */
export const RAMP_TEXTURE_WIDTH = 256;
/** Inverted-hull outlines: width (m) up close, fading to none between these view distances (m). */
export const OUTLINE_WIDTH_M = 0.05;
export const OUTLINE_FADE_NEAR_M = 10;
export const OUTLINE_FADE_FAR_M = 150;
/** Outline colour as a fraction of the base colour (darkened, never black). */
export const OUTLINE_DARKEN = 0.45;
/** Seed of the startup texture painting, so the baked textures are the same on every load. */
export const BAKE_SEED = 20260;
/** Number of baked cumulus shapes. */
export const BAKE_CLOUD_SHAPES = 4;
/** Sky dome radius (m): inside the camera's far plane, beyond everything else. */
export const SKY_RADIUS_M = 4500;
/** Cumulus billboards around the camera: count and distance (m). */
export const SKY_CLOUD_COUNT = 16;
export const SKY_CLOUD_DISTANCE_MIN_M = 2000;
export const SKY_CLOUD_DISTANCE_MAX_M = 3600;
/** A cloud's width as an angle seen from the camera (degrees). */
export const SKY_CLOUD_SPAN_MIN_DEG = 24;
export const SKY_CLOUD_SPAN_MAX_DEG = 40;
/** Elevation of a cloud's flat base above the horizon (degrees). */
export const SKY_CLOUD_BASE_MIN_DEG = 2;
export const SKY_CLOUD_BASE_MAX_DEG = 11;
/** Clouds near the sun's azimuth keep their base this far above it, so the sun stays in view. */
export const SKY_CLOUD_SUN_CLEARANCE_DEG = 4;
/** How fast the clouds drift around the camera (rad/s): about 2 m/s at their distance. */
export const SKY_CLOUD_DRIFT_RAD_S = 0.0006;

// Frame clock
/** Largest dt (seconds) any update ever sees, so a stall never jumps the world. */
export const MAX_DT_S = 0.1;
/** Frame-rate cap; a 120 Hz display draws every other refresh. */
export const FPS_CAP = 60;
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

// GPU timer (enabled by the `?gpu` URL flag)
export const GPU_TIMER_FLAG = 'gpu';
/** Frames in the rolling average / rolling worst window. */
export const GPU_TIMER_WINDOW = 120;
/** Timer queries kept in flight; results arrive a few frames late. */
export const GPU_TIMER_QUERY_POOL = 4;
/** How often (ms) the overlay text is refreshed. */
export const GPU_OVERLAY_REFRESH_MS = 250;
