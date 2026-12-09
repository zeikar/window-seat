/**
 * How long a wait for the renderer to make progress (frames drawn, distance ridden) may take.
 * Software WebGL (SwiftShader) on a shared CI runner can draw only a few frames a second, and
 * starts slowly while it compiles its pipelines, so the default 5 s is too tight; a real hang
 * still fails, just later.
 */
export const RENDER_WAIT = { timeout: 20_000 } as const;

/**
 * The `?gpu` overlay's first frame-time samples. Where the browser has timer queries (CI's
 * Chrome does, under SwiftShader), their results arrive a dozen or more frames late, and the
 * queries slow the frames down: on a slow runner that takes 20 s or more.
 */
export const GPU_SAMPLES_WAIT = { timeout: 45_000 } as const;
