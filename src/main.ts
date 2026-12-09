import { GPU_OVERLAY_REFRESH_MS, GPU_TIMER_FLAG } from './config';
import { installDebugHandle } from './debug';
import { motionPrefs, prefersReducedMotion, watchReducedMotion } from './motion';
import { ACTIVE_PALETTE } from './palette';
import { getBakedTextures } from './render/bake';
import { Carriage } from './render/Carriage';
import { Engine } from './render/Engine';
import { loadStationFont } from './render/fonts';
import { isGpuTimerEnabled, type FrameTimeStats, type GpuTimer } from './render/gpuTimer';
import { Sky } from './render/Sky';
import { createLook } from './render/toon';
import { DEFAULT_REFLECTION_MODE, GlassReflection, reflectionMode, TunnelView } from './render/tunnelGlass';
import { createWorld } from './render/World';
import { freezeDistance, resolveSeed } from './seed';
import { Ride } from './sim/Ride';
import { installControls } from './ui/controls';
import { installWakeLock } from './ui/wakeLock';
import { nextStop } from './world/line';

// Bootstrap: wires the engine to the page and the UI to the engine.

const container = document.getElementById('app');
if (!container) throw new Error('#app container missing');

// The look and the baked textures are made once, here, and shared by every material.
const look = createLook(ACTIVE_PALETTE);
const textures = getBakedTextures();
const sky = new Sky(look, textures);

// The line: the seed from `?seed=`, or a new one written into the URL.
const seed = resolveSeed(window.location, window.history);
// `?freeze=<distance>` (e2e and dev builds only) starts the ride at a distance with the
// engine frozen (dt = 0 for everything), so every frame is the same.
const frozen = import.meta.env.MODE === 'e2e' || import.meta.env.DEV ? freezeDistance(window.location.search) : null;

// Under reduced motion: a slower start, no sway and fewer near poles. The sway and the poles
// follow the preference live; the start speed applies only at the start, as the speed is the
// rider's from then on.
let motion = motionPrefs(prefersReducedMotion(window));

// The ride starts on load, with no interaction: the engine advances its one ride every frame,
// the carriage (holding the camera) sways with its distance and speed, and the world streams
// along it. The ride stops at the line's stations, found from the seed.
const engine = new Engine({
  container,
  measure: isGpuTimerEnabled(window.location.search, GPU_TIMER_FLAG),
  ride: new Ride({
    distance: frozen ?? 0,
    targetSpeed: motion.initialSpeed,
    stops: (after) => nextStop(seed, after),
  }),
  sway: motion.sway,
  frozen: frozen !== null,
  update: (dt) => {
    carriage.update(engine.ride.distance, engine.ride.speed, engine.sway);
    sky.update(dt, engine.camera);
    world.update(engine.ride.distance, dt);
    tunnels.update(engine.ride.distance);
  },
});
const carriage = new Carriage(look, textures, engine.camera);
engine.scene.add(sky.object, carriage.object);
const world = createWorld(engine.scene, look, textures, seed, { poleDensity: motion.nearDensity });
// In tunnels the glass reflects the interior as the view darkens, and the bands beyond the wall
// and the sky are not drawn while the wall fills the window. `?reflection=` (e2e and dev builds)
// picks the reflection's candidate, to measure them.
const reflection = import.meta.env.MODE === 'e2e' || import.meta.env.DEV ? reflectionMode(window.location.search) : DEFAULT_REFLECTION_MODE;
const tunnels = new TunnelView(seed, new GlassReflection(engine.renderer, carriage, reflection), [
  sky.object,
  world.bands.middle,
  world.bands.far,
]);
world.prime(engine.ride.distance);
// Compile every material now, the feature layers' not yet in view among them, so the renderer's
// programs are steady from the first frame on.
engine.renderer.compile(engine.scene, engine.camera);
engine.start();

// The station-name font (a Japanese subset) loads in the background, ready for the boards.
loadStationFont(document.fonts).catch((error: unknown) => {
  console.warn('window-seat: the station-name font did not load', error);
});

watchReducedMotion(window, (reduced) => {
  motion = motionPrefs(reduced);
  engine.setSway(motion.sway);
  world.setPoleDensity(motion.nearDensity);
  engine.redraw();
});

// Riding means not paused: a station stop is still riding, so the lock stays held while stopped.
const wakeLock = installWakeLock(document, navigator);
wakeLock.setRiding(!engine.paused);
installControls({
  ride: engine,
  onPausedChange: (paused) => wakeLock.setRiding(!paused),
});

if (engine.timer) showGpuOverlay(engine.timer);

// `import.meta.env.MODE` is replaced at build time, so this whole branch (and the
// debug module) is dropped from the production bundle.
if (import.meta.env.MODE === 'e2e') {
  installDebugHandle(engine, sky, carriage, look, textures, world, () => motion.reduced, tunnels);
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
