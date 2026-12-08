import { Frustum, Matrix4 } from 'three';
import { bakeCount } from './render/bake';
import type { Engine } from './render/Engine';
import type { Sky } from './render/Sky';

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
  /** Cloud billboards in the sky, and how many of them are inside the camera's view. */
  readonly clouds: number;
  readonly cloudsInView: number;
  /** How many times the startup textures were painted (once). */
  readonly bakes: number;
  /**
   * Draw a frame now and read back the pixel at a fraction of the canvas width and height
   * (from the top left), as sRGB bytes `[r, g, b, a]`.
   */
  readPixel(x: number, y: number): [number, number, number, number];
}

export const DEBUG_HANDLE_KEY = '__windowSeat';

declare global {
  interface Window {
    __windowSeat?: DebugHandle;
  }
}

export function installDebugHandle(engine: Engine, sky: Sky): void {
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
    clouds: sky.clouds.length,
    get cloudsInView() {
      const camera = engine.camera;
      camera.updateMatrixWorld();
      sky.object.updateMatrixWorld();
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      return sky.clouds.filter((cloud) => frustum.intersectsObject(cloud)).length;
    },
    get bakes() {
      return bakeCount();
    },
    readPixel(x: number, y: number): [number, number, number, number] {
      const { renderer, scene, camera } = engine;
      renderer.render(scene, camera);
      const gl = renderer.getContext();
      const px = Math.min(Math.floor(x * gl.drawingBufferWidth), gl.drawingBufferWidth - 1);
      const py = Math.min(Math.floor((1 - y) * gl.drawingBufferHeight), gl.drawingBufferHeight - 1);
      const out = new Uint8Array(4);
      gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0, out[3] ?? 0];
    },
  });
  Object.defineProperty(window, DEBUG_HANDLE_KEY, {
    value: handle,
    writable: false,
    configurable: false,
  });
}
