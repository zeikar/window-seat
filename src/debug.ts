import type { Engine } from './render/Engine';

/**
 * Read-only state exposed to end-to-end tests. Installed only by the `e2e` build mode
 * (`npm run build:e2e`); production builds never include it.
 */
export interface DebugHandle {
  readonly webgl2: boolean;
  /** The camera's current aspect ratio. */
  readonly cameraAspect: number;
  /** Renderer size in CSS pixels. */
  readonly width: number;
  readonly height: number;
  /** Pixel ratio the renderer draws at (the device's, capped). */
  readonly pixelRatio: number;
  /** Frames drawn so far. */
  readonly frames: number;
}

export const DEBUG_HANDLE_KEY = '__windowSeat';

declare global {
  interface Window {
    __windowSeat?: DebugHandle;
  }
}

export function installDebugHandle(engine: Engine): void {
  // Frozen, with getters, so tests read live values but cannot change anything.
  const handle: DebugHandle = Object.freeze({
    webgl2: engine.webgl2,
    get cameraAspect() {
      return engine.camera.aspect;
    },
    get width() {
      return engine.renderer.domElement.clientWidth;
    },
    get height() {
      return engine.renderer.domElement.clientHeight;
    },
    get pixelRatio() {
      return engine.renderer.getPixelRatio();
    },
    get frames() {
      return engine.frames;
    },
  });
  Object.defineProperty(window, DEBUG_HANDLE_KEY, {
    value: handle,
    writable: false,
    configurable: false,
  });
}
