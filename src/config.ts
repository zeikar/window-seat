// Tunable values, one flat list of exported constants. Units are in the names or comments.

// Renderer
/** Upper bound on the device pixel ratio the renderer draws at. */
export const DPR_CAP = 2;
/** Placeholder clear colour until the palette lands; the scene is just this colour for now. */
export const CLEAR_COLOR = 0x9ec9e8;
export const CAMERA_FOV_DEG = 50;
export const CAMERA_NEAR_M = 0.1;
export const CAMERA_FAR_M = 5000;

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
