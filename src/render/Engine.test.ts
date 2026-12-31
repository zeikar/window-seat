import { readFileSync } from 'node:fs';
import {
  BufferGeometry,
  Color,
  DataTexture,
  Group,
  LinearToneMapping,
  Mesh,
  NearestFilter,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Texture,
  type Object3D,
  type WebGLRenderer,
  Vector3,
  type WebGLRenderTarget,
} from 'three';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { CRUISE_SPEED, DPR_CAP, MAX_DRAWN_PIXELS, REFRESH_CALLBACKS, VIEW_WIDEST } from '../config';
import { GOLDEN_HOUR, SUMMER_DAY, type Palette } from '../palette';
import { Ride } from '../sim/Ride';
import { Engine } from './Engine';
import { FrameClock } from './frameClock';
import { Sun } from './light/Sun';
import { createGradeUniforms } from './post/grade';
import { createLook } from './toon';
import type { FrameTimeFeed, FrameTimeSink, GpuTimer } from './gpuTimer';
import type { RenderPath } from './post/PostChain';
import { PRESETS, QUALITY_PRESET_NAMES, type QualityPreset } from './quality';

describe('Engine', () => {
  it('imports nothing from src/ui/', () => {
    const source = readFileSync(new URL('./Engine.ts', import.meta.url), 'utf8');
    const specifiers = [
      ...source.matchAll(
        /\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g,
      ),
    ].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
    expect(specifiers.length).toBeGreaterThan(0);
    for (const spec of specifiers) expect(spec, spec).not.toMatch(/(^|\/)ui(\/|$)/);
  });

  it('takes and reports the target speed in m/s, straight through to the ride', () => {
    // The speed API needs no renderer: call it on a stand-in that holds only the ride.
    const ride = new Ride();
    const engine = { ride } as unknown as Engine;
    const targetSpeed = Object.getOwnPropertyDescriptor(Engine.prototype, 'targetSpeed')?.get;
    expect(targetSpeed?.call(engine)).toBe(CRUISE_SPEED);
    Engine.prototype.setSpeed.call(engine, 25);
    expect(ride.targetSpeed).toBe(25);
    expect(targetSpeed?.call(engine)).toBe(25);
    // No km/h conversion anywhere on the way.
    Engine.prototype.setSpeed.call(engine, CRUISE_SPEED);
    expect(targetSpeed?.call(engine)).toBe(CRUISE_SPEED);
  });

  it('freezes time at the source: frozen, every frame draws with dt = 0 for the ride and the update', () => {
    // The frame step needs no real renderer: run it on a stand-in with a counting one.
    const ride = new Ride({ distance: 100 });
    const seen: number[] = [];
    let renders = 0;
    const engine = {
      ride,
      isFrozen: false,
      frameCount: 0,
      timer: null,
      update: (dt: number) => seen.push(dt),
      renderFrame: () => renders++,
    };
    const draw = (Engine.prototype as unknown as { draw(dt: number): void }).draw;
    const freeze = Engine.prototype.freeze;
    const unfreeze = Engine.prototype.unfreeze;
    const frozen = Object.getOwnPropertyDescriptor(Engine.prototype, 'frozen')?.get;

    draw.call(engine, 0.016);
    expect(ride.distance).toBeGreaterThan(100);
    freeze.call(engine);
    expect(frozen?.call(engine)).toBe(true);
    const held = ride.distance;
    for (let i = 0; i < 5; i++) draw.call(engine, 0.016);
    expect(ride.distance).toBe(held);
    expect(seen).toEqual([0.016, 0, 0, 0, 0, 0]);
    expect(renders).toBe(6);
    expect(engine.frameCount).toBe(6);
    unfreeze.call(engine);
    draw.call(engine, 0.016);
    expect(seen[seen.length - 1]).toBe(0.016);
    expect(ride.distance).toBeGreaterThan(held);
  });

  it('exposes the ride state read-only, and advances the ride and the update without drawing, even frozen', () => {
    const ride = new Ride({ stops: (after) => (after < 300 ? { start: 260, end: 340, stop: 300 } : null) });
    const seen: number[] = [];
    let renders = 0;
    const engine = {
      ride,
      isFrozen: true,
      update: (dt: number) => seen.push(dt),
      renderFrame: () => renders++,
    };
    const rideState = Object.getOwnPropertyDescriptor(Engine.prototype, 'rideState');
    expect(rideState?.set).toBeUndefined();
    expect(rideState?.get?.call(engine)).toBe('RUNNING');
    const advance = Engine.prototype.advance;
    for (let i = 0; i < 400; i++) advance.call(engine, 0.1);
    expect(rideState?.get?.call(engine)).toBe('STOPPED');
    expect(ride.distance).toBe(300);
    expect(seen).toHaveLength(400);
    expect(renders).toBe(0);
  });

  it('times frames only for the overlay or while auto quality reads GPU time, handing auto the frame intervals', () => {
    // No timer-query extension: frame times are the intervals between drawn frames.
    const engine = {
      ride: new Ride({ distance: 100 }),
      renderer: { getContext: () => ({ getExtension: () => null }) },
      measure: false,
      isFrozen: false,
      frameCount: 0,
      gpuTimer: null as GpuTimer | null,
      feed: null as FrameTimeFeed | null,
      renderFrame: () => undefined,
      makeTimer: (Engine.prototype as unknown as { makeTimer(): GpuTimer }).makeTimer,
    };
    const draw = (Engine.prototype as unknown as { draw(dt: number): void }).draw;
    // What the loop's frame callback does with a drawn frame.
    const frame = (now: number) => {
      engine.feed?.frame(now);
      draw.call(engine, 0.016);
    };
    const measureFrames = (sink: FrameTimeSink | null) => Engine.prototype.measureFrames.call(engine as unknown as Engine, sink);
    frame(0);
    // Off: no timer at all.
    expect(engine.gpuTimer).toBeNull();

    const got: number[] = [];
    measureFrames({ frameTime: (ms) => got.push(ms), restart: () => undefined });
    expect(engine.gpuTimer?.source).toBe('cpu');
    for (const now of [1000, 1016, 1050]) frame(now);
    expect(got).toEqual([16, 34]);
    // Auto reads intervals here, so it leaves the timer alone; the overlay times every frame.
    expect(engine.gpuTimer?.stats().samples).toBe(0);
    engine.measure = true;
    frame(1066);
    expect(engine.gpuTimer?.stats().samples).toBe(1);
    engine.measure = false;
    // Auto off: frames are no longer handed out.
    measureFrames(null);
    for (const now of [2000, 2016]) frame(now);
    expect(got).toEqual([16, 34, 16]);
    expect(engine.gpuTimer?.stats().samples).toBe(1);
  });

  it("leaves a callback undrawn for auto quality's probe, but never while frozen", () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    // A feed that would probe every callback, and a clock that draws every one.
    const feed = { tick: vi.fn(), probe: vi.fn(() => true), frame: vi.fn() };
    const engine = {
      isFrozen: true,
      rafId: 0,
      feed,
      frame: () => undefined,
      clock: { tick: vi.fn(() => 0.016) },
      draw: vi.fn(),
    };
    const onFrame = (Engine.prototype as unknown as { onFrame(now: number): void }).onFrame;
    for (let i = 0; i < 5; i++) onFrame.call(engine, i * 16);
    // Frozen: every callback draws, and the probe is never asked.
    expect(engine.draw).toHaveBeenCalledTimes(5);
    expect(engine.clock.tick).toHaveBeenCalledTimes(5);
    expect(feed.frame).toHaveBeenCalledTimes(5);
    expect(feed.probe).not.toHaveBeenCalled();
    expect(feed.tick).toHaveBeenCalledTimes(5);
    // Running: the probed callback is neither drawn nor seen by the clock.
    engine.isFrozen = false;
    onFrame.call(engine, 100);
    expect(feed.probe).toHaveBeenCalledWith(100);
    expect(engine.draw).toHaveBeenCalledTimes(5);
    expect(engine.clock.tick).toHaveBeenCalledTimes(5);
    expect(feed.frame).toHaveBeenCalledTimes(5);
  });

  it("leaves the callbacks that measure the display undrawn, and unseen by auto quality, but for the last (#276)", () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const clock = new FrameClock({ fpsCap: 60, maxDt: 0.1, earlyToleranceMs: 4, resyncMs: 1 });
    clock.measure();
    const feed = { tick: vi.fn(), probe: vi.fn(() => false), frame: vi.fn() };
    const engine = { isFrozen: false, rafId: 0, feed, frame: () => undefined, clock, draw: vi.fn() };
    const onFrame = (Engine.prototype as unknown as { onFrame(now: number): void }).onFrame;
    for (let i = 1; i < REFRESH_CALLBACKS; i++) onFrame.call(engine, i * 10);
    expect([feed.tick, feed.frame, engine.draw].map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
    // 100 Hz: known, and every other refresh drawn from here on, auto told how long they are held.
    for (let i = 0; i < 5; i++) onFrame.call(engine, (REFRESH_CALLBACKS + i) * 10);
    expect(feed.tick).toHaveBeenCalledTimes(5);
    expect(engine.draw.mock.calls).toEqual([[0], [0.02], [0.02]]);
    expect(feed.frame.mock.calls.map(([, heldMs]) => heldMs as number)).toEqual([20, 20, 20]);
  });

  it('holds time in advance while paused: the ride stays put and the update gets dt = 0', () => {
    const ride = new Ride({ distance: 100 });
    const seen: number[] = [];
    const engine = { ride, isPaused: false, update: (dt: number) => seen.push(dt) };
    const advance = Engine.prototype.advance;
    const pause = () => {
      engine.isPaused = true;
      ride.pause();
    };
    advance.call(engine, 0.1);
    const moved = ride.distance;
    expect(moved).toBeGreaterThan(100);
    pause();
    for (let i = 0; i < 5; i++) advance.call(engine, 0.1);
    expect(ride.distance).toBe(moved);
    expect(seen).toEqual([0.1, 0, 0, 0, 0, 0]);
  });

  it('draws a frame through the final pass on the HDR path, or straight to the canvas, counting the whole frame', () => {
    const calls: string[] = [];
    const info = { reset: () => calls.push('reset') };
    const scene = { name: 'scene' };
    const camera = { name: 'camera' };
    const renderer = { info, render: (s: unknown, c: unknown) => calls.push(s === scene && c === camera ? 'canvas' : 'other') };
    const renderFrame = Engine.prototype.renderFrame;

    renderFrame.call({ renderer, scene, camera, post: { render: () => calls.push('post') } });
    // renderer.info is reset once, before every pass of the frame draws.
    expect(calls).toEqual(['reset', 'post']);
    calls.length = 0;
    renderFrame.call({ renderer, scene, camera, post: null });
    expect(calls).toEqual(['reset', 'canvas']);
  });

  it('compiles through the post chain on the HDR path, or the scene for the canvas', () => {
    const calls: string[] = [];
    const scene = new Scene();
    const camera = {};
    const gradeUniforms = createGradeUniforms();
    const renderer = { compile: (s: unknown, c: unknown) => calls.push(s === scene && c === camera ? 'canvas' : 'other') };
    const compile = Engine.prototype.compile;
    compile.call({ renderer, scene, camera, gradeUniforms, post: { compile: () => calls.push('post') } });
    expect(calls).toEqual(['post']);
    calls.length = 0;
    compile.call({ renderer, scene, camera, gradeUniforms, post: null });
    expect(calls).toEqual(['canvas']);
  });

  it('gives what stands outside the window the glass’s tint in its grade, and the room the plain one (#327)', () => {
    const scene = new Scene();
    const material = (): ShaderMaterial => new ShaderMaterial();
    const [land, seat] = [new Mesh(new BufferGeometry(), material()), new Mesh(new BufferGeometry(), material())];
    const room = new Group();
    room.add(seat);
    scene.add(land, room);
    const engine = { renderer: { compile: () => {} }, scene, camera: {}, post: null, gradeUniforms: createGradeUniforms(GOLDEN_HOUR), outsideUniforms: createGradeUniforms(), pane: null };
    Engine.prototype.setWindow.call(engine, room, { color: { r: 0, g: 0, b: 0 }, opacity: 0.5 });
    Engine.prototype.compile.call(engine);
    expect(seat.material.uniforms.uLowCurve).toBe(engine.gradeUniforms.uLowCurve);
    expect(land.material.uniforms.uLowCurve).toBe(engine.outsideUniforms.uLowCurve);
    expect(engine.outsideUniforms.uLowCurve.value.x).toBeCloseTo(engine.gradeUniforms.uLowCurve.value.x / 2, 9);
  });

  it('redraws without advancing time only while started and stopped', () => {
    const drawn: number[] = [];
    const engine = { started: false, rafId: 0, draw: (dt: number) => drawn.push(dt) };
    const redraw = Engine.prototype.redraw;
    // Not started yet: nothing to show.
    redraw.call(engine);
    expect(drawn).toEqual([]);
    // Paused or hidden: one frame with dt = 0.
    engine.started = true;
    redraw.call(engine);
    expect(drawn).toEqual([0]);
    // Running: the next frame shows it.
    engine.rafId = 7;
    redraw.call(engine);
    expect(drawn).toEqual([0]);
  });

  describe('and what is on the canvas (#334)', () => {
    /** An engine whose canvas is empty, or holds what was last drawn, on a display of `hz`. */
    function shown(hz: number, sun = false) {
      const page = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 };
      const doc = { visibilityState: 'visible' };
      vi.stubGlobal('window', page);
      vi.stubGlobal('document', doc);
      vi.stubGlobal('requestAnimationFrame', () => 1);
      vi.stubGlobal('cancelAnimationFrame', () => undefined);
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
      const { engine } = qualityEngine('low', { sun });
      const canvas = { empty: true, frames: 0, seen: 0 };
      const { setSize, render } = engine.renderer;
      engine.renderer.setSize = (...size) => {
        setSize(...size);
        canvas.empty = true;
      };
      engine.renderer.render = (...frame) => {
        render(...frame);
        canvas.empty = false;
        canvas.frames++;
      };
      const clock = new FrameClock({ fpsCap: 60, maxDt: 0.1, earlyToleranceMs: 4, resyncMs: 1 });
      Object.assign(engine, { started: true, drawnOnce: [], clock, frame: () => undefined, onSeen: () => canvas.seen++ });
      const own = engine as unknown as { onFrame(now: number): void; resized(): void; lookOut(): void };
      let now = 1000;
      const callback = (): boolean => {
        own.onFrame((now += 1000 / hz));
        return !canvas.empty;
      };
      return {
        engine,
        canvas,
        callback,
        clock,
        resize: (width: number) => {
          page.innerWidth = width;
          own.resized();
        },
        show: (state: 'visible' | 'hidden') => {
          doc.visibilityState = state;
          own.lookOut();
        },
      };
    }

    it('fills it at the very next callback after a new size, one the fps cap would skip too, and time runs on as evenly', () => {
      for (const hz of [60, 120, 144, 240]) {
        const { engine, canvas, callback, resize, show } = shown(hz);
        show('visible');
        for (let i = 0; i < 40; i++) callback();
        const [from, { frames }] = [engine.ride.distance, canvas];
        const filled = Array.from({ length: hz }, (_, i) => {
          if (i % 7 === 3) resize(1280 + i);
          return callback();
        });
        expect(filled.every(Boolean), `${hz} Hz`).toBe(true);
        expect((engine.ride.distance - from) / engine.ride.speed).toBeCloseTo(1, 1);
        // No more is drawn for it than those.
        expect(canvas.frames - frames).toBeLessThanOrEqual(62 + hz / 7);
      }
    });

    it('fills it while the display is looked at too, and after a preset change or a new graphics context', () => {
      const { engine, canvas, callback, clock, resize, show } = shown(120);
      show('visible');
      expect(clock.measuring).toBe(true);
      resize(1000);
      expect([callback(), clock.measuring]).toEqual([true, true]);
      for (let i = 0; i < 40; i++) callback();
      for (const preset of ['medium', 'low', 'medium'] as const) {
        for (let skipped = 0; skipped < 2; skipped++) {
          callback();
          engine.setQuality(preset);
          expect(callback()).toBe(true);
          engine.setQuality('high');
          callback();
        }
      }
      for (let i = 0; i < 2; i++) {
        callback();
        canvas.empty = true;
        engine.restoreContext();
        expect(callback()).toBe(true);
      }
    });

    it('draws again after the frame a preset change draws for its shadow programs alone: what follows the preset after the engine is not in it', () => {
      for (let skipped = 0; skipped < 2; skipped++) {
        const { engine, callback, show } = shown(120, true);
        show('visible');
        for (let i = 0; i < 40 + skipped; i++) callback();
        const draw = vi.spyOn(engine, 'renderFrame');
        engine.setQuality('medium');
        expect(draw).toHaveBeenCalledTimes(1);
        callback();
        expect(draw).toHaveBeenCalledTimes(2);
      }
    });

    it('draws nothing out of sight, however the ride goes on and whatever changes, and where it is now as soon as it is seen', () => {
      const { engine, canvas, callback, resize, show } = shown(60);
      show('visible');
      for (let i = 0; i < 40; i++) callback();
      show('hidden');
      expect(engine.hidden).toBe(true);
      // Seen again with nothing changed: the picture there is stands, and the loop goes on by itself.
      let { frames } = canvas;
      show('visible');
      expect(canvas.frames).toBe(frames);
      const changes = [() => engine.rideUnseen(0.05), () => engine.redraw(), () => resize(900), () => engine.setQuality('medium')];
      for (const change of changes) {
        show('hidden');
        ({ frames } = canvas);
        const { seen } = canvas;
        for (let i = 0; i < 3; i++) change();
        expect(canvas.frames).toBe(frames);
        show('visible');
        expect([canvas.seen, canvas.empty]).toEqual([seen + 1, false]);
        expect(canvas.frames).toBeGreaterThan(frames);
        engine.setQuality('low');
      }
      // Paused, it is drawn at once while it is seen, and once on its return else.
      engine.pause();
      ({ frames } = canvas);
      engine.redraw();
      expect(canvas.frames).toBe(frames + 1);
      show('hidden');
      engine.redraw();
      expect(canvas.frames).toBe(frames + 1);
      show('visible');
      expect([canvas.frames, engine.looping]).toEqual([frames + 2, false]);
    });
  });
});

/**
 * A renderer stand-in that keeps three.js's books on GPU resources: like WebGLRenderer, it
 * allocates a render target (its colour and depth textures) when it is first bound and a
 * geometry when it is first drawn, and frees them on their `dispose` event. It also records
 * the pixel ratio, the drawing-buffer size and every compile.
 */
function mockRenderer() {
  const live = { targets: new Set<WebGLRenderTarget>(), textures: new Set<Texture>(), geometries: new Set<BufferGeometry>() };
  const log: string[] = [];
  let target: WebGLRenderTarget | null = null;
  let pixelRatio = 1;
  const buffer = { width: 0, height: 0 };

  const allocateTarget = (t: WebGLRenderTarget): void => {
    if (live.targets.has(t)) return;
    live.targets.add(t);
    const textures = [t.texture, t.depthTexture].filter((x): x is Texture => x !== null);
    for (const texture of textures) live.textures.add(texture);
    const free = (): void => {
      t.removeEventListener('dispose', free);
      live.targets.delete(t);
      for (const texture of textures) live.textures.delete(texture);
    };
    t.addEventListener('dispose', free);
  };
  const allocateGeometries = (object: Object3D): void => {
    object.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const geometry = o.geometry as BufferGeometry;
      if (live.geometries.has(geometry)) return;
      live.geometries.add(geometry);
      const free = (): void => {
        geometry.removeEventListener('dispose', free);
        live.geometries.delete(geometry);
      };
      geometry.addEventListener('dispose', free);
    });
  };

  const renderer = {
    toneMapping: LinearToneMapping,
    toneMappingExposure: 1,
    autoClear: true,
    info: { reset: () => undefined },
    // The clear state the AO pass saves, sets and restores around its draws.
    getClearColor: (color: unknown) => color,
    setClearColor: () => undefined,
    getClearAlpha: () => 1,
    setClearAlpha: () => undefined,
    clear: () => undefined,
    getPixelRatio: () => pixelRatio,
    setPixelRatio: (ratio: number) => {
      pixelRatio = ratio;
    },
    setSize: (width: number, height: number) => {
      buffer.width = Math.floor(width * pixelRatio);
      buffer.height = Math.floor(height * pixelRatio);
    },
    getRenderTarget: () => target,
    // The sun's shadow maps are allocated at a switch, before they are first bound.
    shadowMap: { enabled: false, type: 0 },
    initRenderTarget: (t: WebGLRenderTarget) => allocateTarget(t),
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t;
      if (t) allocateTarget(t);
    },
    compile: (object: Object3D) => {
      log.push(`compile ${object instanceof Scene ? 'scene' : object.name || 'final'} for ${target ? 'target' : 'canvas'}`);
    },
    initTexture: (texture: Texture) => {
      log.push(`upload ${texture.name}`);
    },
    render: (object: Object3D) => {
      allocateGeometries(object);
    },
  };
  const counts = () => ({ targets: live.targets.size, textures: live.textures.size, geometries: live.geometries.size });
  return { renderer: renderer as unknown as WebGLRenderer, counts, log, buffer };
}

function ditherTexture(): DataTexture {
  const texture = new DataTexture(new Uint8Array(64 * 64 * 4), 64, 64);
  texture.name = 'dither';
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = texture.minFilter = NearestFilter;
  return texture;
}

/** The engine's quality handling on a mock renderer: an Engine without its constructor. */
function qualityEngine(
  preset: QualityPreset,
  options: { hdrSupported?: boolean; forcedPath?: RenderPath | null; sun?: boolean; ao?: false; bloom?: false; shafts?: false; edges?: false; uploads?: () => readonly Texture[] } = {},
) {
  const mock = mockRenderer();
  const sun = options.sun ? new Sun(createLook(GOLDEN_HOUR)) : null;
  const edgeChanges: boolean[] = [];
  const viewports: [number, number][] = [];
  const engine = Object.create(Engine.prototype) as Engine;
  Object.assign(engine, {
    renderer: mock.renderer,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    chain: null,
    preset,
    dprCap: 1,
    hdrSupported: options.hdrSupported ?? true,
    forcedPath: options.forcedPath ?? null,
    dither: ditherTexture(),
    aoLook: options.ao === false ? null : { tint: 0x8080c0, strength: 0.9 },
    bloomStrength: options.bloom === false ? null : 0.25,
    graded: true,
    gradeUniforms: createGradeUniforms(GOLDEN_HOUR),
    lut: null,
    shaftLook: options.shafts === false ? null : { strength: 0.8, sunDirection: new Vector3(0.85, 0.21, -0.49).normalize() },
    onRenderPathChange: (path: RenderPath) => mock.log.push(`path ${path}`),
    edgeShadowTint: options.edges === false ? undefined : new Color(),
    depthEdgesOn: false,
    onDepthEdgesChange: (on: boolean) => edgeChanges.push(on),
    onViewport: (width: number, height: number) => viewports.push([width, height]),
    uploads: options.uploads,
    started: false,
    rafId: 0,
    ride: new Ride(),
    sun,
  });
  (engine as unknown as { applyQuality(): void }).applyQuality();
  engine.compile();
  engine.renderFrame();
  mock.log.length = 0;
  return { engine, edgeChanges, viewports, ...mock };
}

/** The render targets a preset's HDR chain holds: the scene's, GTAO's two, bloom's levels and the shafts' two. */
function chainTargets(preset: QualityPreset): number {
  const p = PRESETS[preset];
  if (p.renderPath !== 'hdr') return 0;
  return 1 + (p.gtao.resolution > 0 ? 2 : 0) + p.bloom.levels + (p.shafts.resolution > 0 ? 2 : 0);
}

describe('Engine quality presets', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const viewport = (devicePixelRatio: number) =>
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720, devicePixelRatio });

  it('draws each preset on its path, with its MSAA samples and its render scale', () => {
    viewport(3);
    for (const name of QUALITY_PRESET_NAMES) {
      const { engine, buffer } = qualityEngine(name);
      const settings = PRESETS[name];
      expect(engine.quality).toBe(name);
      expect(engine.renderPath, name).toBe(settings.renderPath);
      expect(engine.post?.samples ?? 0, name).toBe(settings.renderPath === 'hdr' ? settings.msaaSamples : 0);
      // The drawing buffer is min(devicePixelRatio, dprCap) × the CSS size, and so is the HDR target.
      const ratio = Math.min(3, settings.dprCap, DPR_CAP);
      expect(engine.renderer.getPixelRatio(), name).toBe(ratio);
      expect(buffer, name).toEqual({ width: Math.floor(1280 * ratio), height: Math.floor(720 * ratio) });
      if (engine.post) {
        expect([engine.post.sceneTarget.width, engine.post.sceneTarget.height], name).toEqual([buffer.width, buffer.height]);
      }
    }
    // Low is the direct path (#46), and the global cap of 2 is the most any preset draws at.
    expect(PRESETS.low.renderPath).toBe('direct');
    expect(Math.max(...QUALITY_PRESET_NAMES.map((n) => PRESETS[n].dprCap))).toBe(DPR_CAP);
  });

  it('draws a full 5K screen at no more than its most pixels, on every preset, and a large plain screen at its own', () => {
    vi.stubGlobal('window', { innerWidth: 2560, innerHeight: 1440, devicePixelRatio: 2 });
    for (const name of QUALITY_PRESET_NAMES) {
      const { engine, buffer } = qualityEngine(name);
      expect(buffer.width * buffer.height, name).toBeLessThanOrEqual(MAX_DRAWN_PIXELS);
      expect(engine.renderer.getPixelRatio(), name).toBeCloseTo(name === 'low' ? 1 : 1.25, 9);
      if (engine.post) expect([engine.post.sceneTarget.width, engine.post.sceneTarget.height], name).toEqual([buffer.width, buffer.height]);
    }
    vi.stubGlobal('window', { innerWidth: 3840, innerHeight: 2160, devicePixelRatio: 1 });
    expect(qualityEngine('ultra').buffer).toEqual({ width: 3840, height: 2160 });
  });

  it('opens the view as wide as the window up to VIEW_WIDEST, and past it takes from the top and bottom', () => {
    const sees = (innerWidth: number, innerHeight: number) => {
      vi.stubGlobal('window', { innerWidth, innerHeight, devicePixelRatio: 1 });
      const { camera } = qualityEngine('low').engine;
      expect(camera.aspect).toBe(innerWidth / innerHeight);
      const [across, up] = [1 / camera.projectionMatrix.elements[0]!, 1 / camera.projectionMatrix.elements[5]!];
      // Never squashed.
      expect(across / up).toBeCloseTo(innerWidth / innerHeight, 9);
      return { across, up };
    };
    const { across, up } = sees(1280, 720);
    // A 32:9 monitor's window, its bars taken off, still sees as far up and down.
    expect(sees(5120, 1290).up).toBeCloseTo(up, 9);
    for (const height of [256, 160, 40]) {
      const strip = sees(1280, height);
      expect(strip.across).toBeCloseTo(up * VIEW_WIDEST, 9);
      expect(strip.up).toBeLessThan(up);
    }
    expect(across).toBeLessThan(up * VIEW_WIDEST);
  });

  it('never draws at more than the device pixel ratio', () => {
    viewport(1);
    for (const name of QUALITY_PRESET_NAMES) {
      const { engine, buffer } = qualityEngine(name);
      expect(engine.renderer.getPixelRatio(), name).toBe(1);
      expect(buffer, name).toEqual({ width: 1280, height: 720 });
    }
  });

  it('switching presets and back leaves the render targets, textures and geometries where they started', () => {
    viewport(2);
    for (const start of QUALITY_PRESET_NAMES) {
      const { engine, counts } = qualityEngine(start);
      const before = counts();
      for (const name of [...QUALITY_PRESET_NAMES, ...[...QUALITY_PRESET_NAMES].reverse(), start]) {
        engine.setQuality(name);
        engine.renderFrame();
        // At most one HDR chain is ever alive: its target and its colour and depth textures,
        // its AO pass's two targets (GTAO and its denoise), bloom's levels and the shafts' two
        // on the presets with them.
        expect(counts().targets, `${start} → ${name}`).toBe(chainTargets(name));
      }
      expect(engine.quality).toBe(start);
      expect(counts(), start).toEqual(before);
    }
  });

  it('gives each HDR preset its AO, kept and reconfigured in place where the chain is kept, and none with AO off', () => {
    viewport(1);
    const { engine } = qualityEngine('medium');
    const ao = engine.post?.ao;
    expect(ao?.aoSettings).toEqual(PRESETS.medium.gtao);
    expect([ao?.gtao.width, ao?.gtao.height]).toEqual([640, 360]);
    // High has another MSAA sample count: a new chain, and a new AO pass with it.
    engine.setQuality('high');
    expect(engine.post?.ao).not.toBe(ao);
    expect(engine.post?.ao?.aoSettings).toEqual(PRESETS.high.gtao);
    // Ultra keeps High's chain: its AO pass is reconfigured in place, at the same half resolution with more samples.
    const kept = engine.post?.ao;
    engine.setQuality('ultra');
    expect(engine.post?.ao).toBe(kept);
    expect(engine.post?.ao?.aoSettings).toEqual(PRESETS.ultra.gtao);
    expect([kept?.gtao.width, kept?.gtao.height]).toEqual([640, 360]);
    expect(kept?.gtao.gtaoMaterial.defines.SAMPLES).toBe(PRESETS.ultra.gtao.directions);
    engine.setQuality('low');
    expect(engine.post).toBeNull();

    // `?ao=0`: the HDR path without AO on every preset.
    const off = qualityEngine('high', { ao: false }).engine;
    expect(off.renderPath).toBe('hdr');
    expect(off.post?.ao).toBeNull();
    expect(off.post?.finalPass.aoOn).toBe(false);
  });

  it('gives each HDR preset its bloom, shafts and lens, kept and reconfigured in place where the chain is kept, and none with each off', () => {
    viewport(1);
    const { engine } = qualityEngine('medium');
    expect(engine.post?.bloom?.bloomSettings).toEqual(PRESETS.medium.bloom);
    expect(engine.post?.shafts).toBeNull();
    expect(engine.post?.finalPass.lens).toEqual({ vignette: true, chromaticAberration: false });
    engine.setQuality('high');
    const bloom = engine.post?.bloom;
    const shafts = engine.post?.shafts;
    expect(shafts?.shaftSettings).toEqual(PRESETS.high.shafts);
    // Ultra keeps High's chain: one more bloom level, the shafts with more taps, CA on.
    engine.setQuality('ultra');
    expect(engine.post?.bloom).toBe(bloom);
    expect(engine.post?.shafts).toBe(shafts);
    expect(bloom?.targets).toHaveLength(6);
    expect(shafts?.shaftSettings).toEqual(PRESETS.ultra.shafts);
    expect(shafts?.targets[0]?.width).toBe(320);
    expect(engine.post?.finalPass.lens.chromaticAberration).toBe(true);
    // `?bloom=0`, `?shafts=0` (no sun direction): the HDR path without either.
    const off = qualityEngine('high', { bloom: false, shafts: false }).engine;
    expect(off.post?.bloom).toBeNull();
    expect(off.post?.shafts).toBeNull();
    expect(off.post?.finalPass.bloomOn).toBe(false);
    expect(off.post?.finalPass.shaftsOn).toBe(false);
  });

  it('inks the depth edges on the presets that have them, telling the hulls only when that changes (#56)', () => {
    viewport(2);
    const { engine, edgeChanges, viewports } = qualityEngine('low');
    expect(QUALITY_PRESET_NAMES.map((name) => PRESETS[name].depthEdges)).toEqual([false, true, true, true]);
    expect(edgeChanges).toEqual([]);
    // The hulls' width is in the viewport's CSS px, whatever the render scale.
    expect(viewports.at(-1)).toEqual([1280, 720]);
    for (const name of ['medium', 'high', 'ultra', 'low', 'high', 'low'] as const) {
      engine.setQuality(name);
      expect(engine.post?.finalPass.edgesOn ?? false, name).toBe(PRESETS[name].depthEdges);
    }
    expect(edgeChanges).toEqual([true, false, true, false]);

    // `?edges=0`, or no HDR path to draw them on: the hulls stay on every preset.
    for (const options of [{ edges: false }, { hdrSupported: false }] as const) {
      const off = qualityEngine('high', options);
      expect(off.engine.post?.finalPass.edgesOn ?? false).toBe(false);
      expect(off.edgeChanges).toEqual([]);
    }
  });

  it('draws with another hour’s exposure, occlusion, bloom, shafts and grade, on the chain it has and on the next (#152)', () => {
    viewport(1);
    const hour: Palette = { ...SUMMER_DAY, exposure: 1.25, aoTint: 0x406080, aoStrength: 0.5, bloomStrength: 0.4, shaftStrength: 0.3 }; // palette-guard: not a colour of the look
    const { engine } = qualityEngine('high');
    const lut = engine.gradeLut!;
    const drawn = () => {
      const u = engine.post!.finalPass.material.uniforms;
      return {
        exposure: u.toneMappingExposure!.value as number,
        tint: (u.uAoTint!.value as Color).getHex(),
        ao: u.uAoStrength!.value as number,
        bloom: (u.uBloomStrength!.value as number) * engine.post!.bloom!.blurLevels,
        shafts: (u.uShaftStrength!.value as number) / engine.post!.shafts!.weight,
        lut: u.tGrade!.value as Texture,
      };
    };
    const programs = engine.post!.finalPass.material.version;
    engine.setHour(hour);
    engine.renderFrame();
    const expected = { exposure: 1.25, tint: 0x406080, ao: 0.5, bloom: expect.closeTo(0.4, 12), shafts: expect.closeTo(0.3, 12), lut: lut.texture };
    expect(drawn()).toEqual(expected);
    // In place: nothing of the pass compiles again, and the old grade holds till the new one is whole.
    expect(engine.post!.finalPass.material.version).toBe(programs);
    expect(engine.gradeBusy).toBe(true);
    expect(lut.bakes).toBe(1);
    while (engine.gradeBusy) engine.renewGrade();
    expect(lut.bakes).toBe(2);
    // A chain made anew (Medium's samples) takes the hour in force, not the first.
    engine.setQuality('medium');
    engine.setQuality('ultra');
    engine.renderFrame();
    expect(drawn()).toEqual(expected);
    // On Low nothing reads the LUT, so it waits for a preset that does.
    engine.setQuality('low');
    engine.setHour(GOLDEN_HOUR);
    expect([engine.gradeBusy, lut.bakes]).toEqual([false, 2]);
    engine.setQuality('high');
    expect([engine.gradeBusy, lut.bakes]).toEqual([false, 3]);
  });

  it('puts a new graphics context as the page set the old one up: its clear colour, a whole grade, what is drawn once, then the programs (#153)', () => {
    viewport(1);
    const { engine, log } = qualityEngine('high', { uploads: () => [Object.assign(ditherTexture(), { name: 'surface' })] });
    engine.renderer.setClearColor = (color) => log.push(`clear ${String(color)}`);
    engine.redraw = () => log.push('redraw');
    Object.assign(engine, { gpuTimer: { restore: () => log.push('timer') }, feed: { restart: () => log.push('feed') } });
    engine.setHour(SUMMER_DAY);
    engine.renewGrade();
    expect(engine.gradeBusy).toBe(true);
    engine.redrawsWhenRestored([{ restore: () => log.push('sky') }, { restore: () => log.push(`light, grade ${engine.gradeBusy ? 'half' : 'whole'}`) }]);
    log.length = 0;
    engine.restoreContext();
    expect(log.slice(0, 4)).toEqual([`clear ${SUMMER_DAY.skySunward[0]}`, 'sky', 'light, grade whole', 'compile scene for target']);
    expect(log.slice(-4)).toEqual(['upload surface', 'timer', 'feed', 'redraw']);
  });

  it('with the sun, allocates each preset’s shadow maps at the switch, frees them on Low, and switching back leaves the counts where they started', () => {
    viewport(2);
    for (const start of QUALITY_PRESET_NAMES) {
      const { engine, counts } = qualityEngine(start, { sun: true });
      const before = counts();
      // The start preset's own: its HDR target and textures (colour, depth), its post passes'
      // targets, and its shadow maps (colour, depth each).
      const chain = chainTargets;
      const hdr = chain(start);
      expect(before.targets, start).toBe(hdr + PRESETS[start].shadows.cascades);
      for (const name of [...QUALITY_PRESET_NAMES, ...[...QUALITY_PRESET_NAMES].reverse(), start]) {
        engine.setQuality(name);
        // Allocated at the switch, before any frame: exactly the new preset's maps.
        const path = chain(name);
        expect(counts().targets, `${start} → ${name}`).toBe(path + PRESETS[name].shadows.cascades);
        expect(engine.renderer.shadowMap.enabled, `${start} → ${name}`).toBe(PRESETS[name].shadows.cascades > 0);
        engine.renderFrame();
        expect(counts().targets, `${start} → ${name}`).toBe(path + PRESETS[name].shadows.cascades);
      }
      expect(engine.quality).toBe(start);
      expect(counts(), start).toEqual(before);
    }
  });

  it('with the sun, draws a frame at the switch only for a number of cascades whose shadow pass has not been drawn (its depth programs)', () => {
    viewport(1);
    const { engine } = qualityEngine('low', { sun: true });
    const draw = vi.spyOn(engine, 'renderFrame');
    const drawsAt = (name: QualityPreset): number => {
      const before = draw.mock.calls.length;
      engine.setQuality(name);
      return draw.mock.calls.length - before;
    };
    // One cascade (Medium) compiles its depth programs, then two (High); Ultra's two are High's.
    expect(['medium', 'low', 'high', 'ultra', 'low', 'medium', 'high'].map((n) => drawsAt(n as QualityPreset))).toEqual([1, 0, 1, 0, 0, 0, 0]);
    // Started at High, its first frame has drawn two cascades' pass, not one's.
    const shadowed = qualityEngine('high', { sun: true }).engine;
    const again = vi.spyOn(shadowed, 'renderFrame');
    shadowed.setQuality('ultra');
    expect(again).not.toHaveBeenCalled();
    shadowed.setQuality('medium');
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('compiles at the switch, for the new path, after the path change is announced', () => {
    viewport(1);
    const { engine, log } = qualityEngine('low');
    engine.setQuality('medium');
    // The scene, the AO pass's GTAO and denoise programs (and its noises) and bloom's two for their
    // targets, the final pass (and its dither) for the canvas.
    const ao = ['compile scene for target', 'compile gtao for target', 'compile gtao-denoise for target', 'upload gtao-noise', 'upload gtao-denoise-noise'];
    const bloom = ['compile bloom-down for target', 'compile bloom-up for target'];
    const final = ['compile final for canvas', 'upload dither', 'upload grade-lut'];
    expect(log).toEqual(['path hdr', ...ao, ...bloom, ...final]);
    log.length = 0;
    // Medium to High: the same path, so no announcement; a new target for the new samples, and
    // the shafts' two programs.
    const chain = engine.post;
    engine.setQuality('high');
    expect(engine.post).not.toBe(chain);
    expect(log).toEqual([...ao, 'compile shafts-mask for target', 'compile shafts-blur for target', ...bloom, ...final]);
    log.length = 0;
    // High to Ultra: the same samples, so the chain is kept and resized in place.
    const kept = engine.post;
    engine.setQuality('ultra');
    expect(engine.post).toBe(kept);
    log.length = 0;
    engine.setQuality('low');
    expect(log).toEqual(['path direct', 'compile scene for canvas']);
    expect(engine.post).toBeNull();
    log.length = 0;
    // The preset in force again: nothing to do.
    engine.setQuality('low');
    expect(log).toEqual([]);
  });

  it('uploads the new preset’s textures as it compiles, so the next frame makes none', () => {
    viewport(1);
    const maps = new Texture();
    maps.name = 'maps';
    let drawn: Texture[] = [];
    const { engine, log } = qualityEngine('low', { uploads: () => drawn });
    drawn = [maps];
    engine.setQuality('medium');
    expect(log).toEqual([
      'path hdr',
      'compile scene for target',
      'compile gtao for target',
      'compile gtao-denoise for target',
      'upload gtao-noise',
      'upload gtao-denoise-noise',
      'compile bloom-down for target',
      'compile bloom-up for target',
      'compile final for canvas',
      'upload dither',
      'upload grade-lut',
      'upload maps',
    ]);
    log.length = 0;
    drawn = [];
    engine.setQuality('low');
    expect(log).toEqual(['path direct', 'compile scene for canvas']);
  });

  it('draws direct on every preset where the HDR path is unsupported or direct is forced', () => {
    viewport(1);
    for (const options of [{ hdrSupported: false }, { forcedPath: 'direct' as const }]) {
      const { engine, log } = qualityEngine('low', options);
      for (const name of QUALITY_PRESET_NAMES) {
        engine.setQuality(name);
        expect(engine.renderPath).toBe('direct');
      }
      expect(log.filter((l) => l.startsWith('path'))).toEqual([]);
    }
    // And `?pipeline=hdr` puts Low on the HDR path, with #46's 4 samples.
    const forced = qualityEngine('low', { forcedPath: 'hdr' }).engine;
    expect([forced.renderPath, forced.post?.samples]).toEqual(['hdr', 4]);
  });
});
