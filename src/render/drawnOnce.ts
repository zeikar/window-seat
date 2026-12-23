/**
 * What is drawn on the GPU once, and then only looked at: the sky's table, the captured sky, the
 * trees' pictures, the interior in the glass. When the browser takes the page's graphics context away
 * and gives it back (a driver reset, a laptop waking, a phone short of memory), three.js sends the
 * textures and buffers it has in memory again, and each frame draws its own targets anew; but these
 * come back empty, and nothing else would draw them.
 *
 * Whoever keeps such a target implements this, and main.ts hands it to the engine
 * (Engine.redrawsWhenRestored), the one place that listens. drawnOnce.test.ts fails for a file that
 * makes a render target and does neither this nor draw it every frame.
 */
export interface DrawnOnce {
  /** The graphics context is new and all that was drawn is gone: draw it again now, whole, for the hour and the preset in force. */
  restore(): void;
}
