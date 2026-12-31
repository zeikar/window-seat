import { afterEach, describe, expect, it, vi } from 'vitest';
import { paceByTheGpu } from './debug';
import type { Engine } from './render/Engine';

/** A display, and a GPU that has drawn what it was given when it is told so. */
function browser() {
  const asked = new Map<number, FrameRequestCallback>();
  const heard = new Map<string, () => void>();
  let [id, now, done, lost] = [0, 0, true, false];
  vi.stubGlobal('window', {
    requestAnimationFrame: (callback: FrameRequestCallback) => (asked.set(++id, callback), id),
    cancelAnimationFrame: (which: number) => void asked.delete(which),
  });
  const gl = {
    fenceSync: () => ((done = false), {}),
    getSyncParameter: () => (done ? 'signaled' : 'unsignaled'),
    SIGNALED: 'signaled',
    deleteSync: () => {},
    flush: () => {},
    isContextLost: () => lost,
  };
  const drawn: number[] = [];
  const engine = {
    renderer: { getContext: () => gl, domElement: { addEventListener: (name: string, tell: () => void) => heard.set(name, tell) } },
    renderFrame: () => void drawn.push(now),
  } as unknown as Pick<Engine, 'renderer' | 'renderFrame'>;
  paceByTheGpu(engine);
  const refresh = (): void => {
    now++;
    const due = [...asked.values()];
    asked.clear();
    for (const callback of due) callback(now);
  };
  return {
    engine,
    drawn,
    finish: () => (done = true),
    lose: () => ((lost = true), heard.get('webglcontextlost')!()),
    refresh,
  };
}

describe('paceByTheGpu', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('puts a frame off till the last one is drawn, and every other callback of that refresh with it', () => {
    const { engine, drawn, finish, refresh } = browser();
    const seen: number[] = [];
    const frame = (): void => (engine.renderFrame(), void window.requestAnimationFrame(frame));
    const look = (now: number): void => (seen.push(now), void window.requestAnimationFrame(look));
    window.requestAnimationFrame(frame);
    window.requestAnimationFrame(look);
    // The first three are not waited for.
    for (let i = 0; i < 6; i++) refresh();
    expect([drawn, seen]).toEqual([[1, 2, 3], [1, 2, 3]]);
    finish();
    for (let i = 0; i < 4; i++) refresh();
    expect([drawn, seen]).toEqual([[1, 2, 3, 7], [1, 2, 3, 7]]);
  });

  it('cancels a frame put off by the number it was first given', () => {
    const { engine, drawn, finish, refresh } = browser();
    const frame = () => window.requestAnimationFrame(() => engine.renderFrame());
    for (let i = 0; i < 3; i++) (frame(), refresh());
    const id = frame();
    refresh();
    refresh();
    window.cancelAnimationFrame(id);
    finish();
    refresh();
    expect(drawn).toEqual([1, 2, 3]);
  });

  it('waits for nothing from a context that is lost', () => {
    const { engine, drawn, lose, refresh } = browser();
    const frame = () => window.requestAnimationFrame(() => engine.renderFrame());
    for (let i = 0; i < 3; i++) (frame(), refresh());
    lose();
    for (let i = 0; i < 2; i++) (frame(), refresh());
    expect(drawn).toEqual([1, 2, 3, 4, 5]);
  });

  it('puts nothing off for frames drawn outside of the callbacks', () => {
    const { engine, refresh } = browser();
    const seen: number[] = [];
    const look = (now: number): void => (seen.push(now), void window.requestAnimationFrame(look));
    window.requestAnimationFrame(look);
    for (let i = 0; i < 5; i++) (engine.renderFrame(), refresh());
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });
});
