import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED } from '../config';
import { Ride } from '../sim/Ride';
import { Engine } from './Engine';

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

  it('compiles the scene for the HDR target, and the final pass for the screen', () => {
    const bound: unknown[] = [];
    const compiled: [unknown, unknown, unknown][] = [];
    let target: unknown = null;
    const renderer = {
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => {
        target = t;
        bound.push(t);
      },
      compile: (s: unknown, c: unknown) => compiled.push([s, c, target]),
    };
    const scene = {};
    const camera = {};
    const sceneTarget = {};
    const finalPass = { mesh: {}, camera: {} };
    const compile = Engine.prototype.compile;

    compile.call({ renderer, scene, camera, post: { sceneTarget, finalPass } });
    expect(compiled).toEqual([
      [scene, camera, sceneTarget],
      [finalPass.mesh, finalPass.camera, null],
    ]);
    expect(target).toBeNull();
    compiled.length = 0;
    compile.call({ renderer, scene, camera, post: null });
    expect(compiled).toEqual([[scene, camera, null]]);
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
});
