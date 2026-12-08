/**
 * Read-only state exposed to end-to-end tests. Installed only by the `e2e` build mode
 * (`npm run build:e2e`); production builds never include it.
 */
export interface DebugHandle {
  readonly webgl2: boolean;
}

export const DEBUG_HANDLE_KEY = '__windowSeat';

declare global {
  interface Window {
    __windowSeat?: DebugHandle;
  }
}

export function installDebugHandle(webgl2: boolean): void {
  const handle: DebugHandle = Object.freeze({ webgl2 });
  Object.defineProperty(window, DEBUG_HANDLE_KEY, {
    value: handle,
    writable: false,
    configurable: false,
  });
}
