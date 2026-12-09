import { EYE_HEIGHT_M, GPU_OVERLAY_REFRESH_MS, GPU_TIMER_FLAG } from './config';
import { installDebugHandle } from './debug';
import { ACTIVE_PALETTE } from './palette';
import { getBakedTextures } from './render/bake';
import { Engine } from './render/Engine';
import { isGpuTimerEnabled, type FrameTimeStats, type GpuTimer } from './render/gpuTimer';
import { Sky } from './render/Sky';
import { createLook } from './render/toon';
import { createWorld } from './render/World';
import { freezeDistance, resolveSeed } from './seed';
import { Ride } from './sim/Ride';

// Bootstrap: wires the engine to the page.

const container = document.getElementById('app');
if (!container) throw new Error('#app container missing');

// The look and the baked textures are made once, here, and shared by every material.
const look = createLook(ACTIVE_PALETTE);
const textures = getBakedTextures();
const sky = new Sky(look, textures);

// The line: the seed from `?seed=`, or a new one written into the URL.
const seed = resolveSeed(window.location, window.history);
// `?freeze=<distance>` (e2e and dev builds only) holds the ride at a distance with dt = 0,
// so every frame is the same.
const frozen = import.meta.env.MODE === 'e2e' || import.meta.env.DEV ? freezeDistance(window.location.search) : null;

// The ride and the world streamed along it. The world sits below the camera's eye.
const ride = new Ride({ distance: frozen ?? 0 });

const engine = new Engine({
  container,
  measure: isGpuTimerEnabled(window.location.search, GPU_TIMER_FLAG),
  update: (dt) => {
    const step = frozen === null ? dt : 0;
    ride.update(step);
    sky.update(step, engine.camera);
    world.update(ride.distance);
  },
});
engine.scene.add(sky.object);
const world = createWorld(engine.scene, look, textures, seed);
world.object.position.y = -EYE_HEIGHT_M;
world.prime(ride.distance);
engine.start();

if (engine.timer) showGpuOverlay(engine.timer);

// `import.meta.env.MODE` is replaced at build time, so this whole branch (and the
// debug module) is dropped from the production bundle.
if (import.meta.env.MODE === 'e2e') {
  installDebugHandle(engine, sky, look, textures, { world, ride });
}

function formatStats(stats: FrameTimeStats): string {
  const label = stats.source === 'gpu' ? 'GPU' : 'CPU est.';
  if (stats.samples === 0) return `${label} frame: waiting for samples`;
  return (
    `${label} frame ${stats.current.toFixed(2)} ms` +
    ` · avg ${stats.average.toFixed(2)} · worst ${stats.worst.toFixed(2)}` +
    ` (last ${stats.samples})`
  );
}

/** A small text overlay with the frame times, refreshed outside the render loop. */
function showGpuOverlay(timer: GpuTimer): void {
  const overlay = document.createElement('div');
  overlay.id = 'gpu-timer';
  // System colours only: the palette is the one place real colours live.
  overlay.style.cssText = [
    'position: fixed',
    'top: 8px',
    'left: 8px',
    'z-index: 10',
    'padding: 4px 8px',
    'font: 12px/1.4 ui-monospace, monospace',
    'color-scheme: dark',
    'background: Canvas',
    'color: CanvasText',
    'opacity: 0.8',
    'pointer-events: none',
    'white-space: pre',
  ].join(';');
  overlay.textContent = formatStats(timer.stats());
  document.body.appendChild(overlay);
  window.setInterval(() => {
    overlay.textContent = formatStats(timer.stats());
  }, GPU_OVERLAY_REFRESH_MS);
}
