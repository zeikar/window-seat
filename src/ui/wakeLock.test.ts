import { describe, expect, it } from 'vitest';
import { ScreenWakeLock, type WakeLockLike, type WakeLockSentinelLike } from './wakeLock';

/** A stub `navigator.wakeLock` that records requests and releases; each request settles by hand. */
function stubWakeLock() {
  const log: string[] = [];
  const settle: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  const sentinels: Array<WakeLockSentinelLike & { fireRelease(): void }> = [];
  const api: WakeLockLike = {
    request(type) {
      log.push(`request:${type}`);
      return new Promise((resolve, reject) => {
        let onRelease: (() => void) | null = null;
        const sentinel = {
          release: async () => {
            log.push('release');
          },
          addEventListener: (_type: 'release', listener: () => void) => {
            onRelease = listener;
          },
          fireRelease: () => onRelease?.(),
        };
        settle.push({ resolve: () => resolve(sentinel), reject });
        sentinels.push(sentinel);
      });
    },
  };
  return { api, log, settle, sentinels };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function setup(visible = true) {
  const stub = stubWakeLock();
  const state = { visible };
  const errors: unknown[] = [];
  const lock = new ScreenWakeLock({
    wakeLock: stub.api,
    isVisible: () => state.visible,
    log: (_m, e) => errors.push(e),
  });
  return { ...stub, state, errors, lock };
}

describe('ScreenWakeLock', () => {
  it('requests a lock while riding and visible, and releases it on pause', async () => {
    const { lock, log, settle } = setup();
    expect(log).toEqual([]);
    lock.setRiding(true);
    expect(log).toEqual(['request:screen']);
    settle[0]?.resolve();
    await flush();
    expect(lock.held).toBe(true);
    lock.setRiding(false);
    expect(lock.held).toBe(false);
    await flush();
    expect(log).toEqual(['request:screen', 'release']);
    lock.setRiding(true);
    expect(log).toEqual(['request:screen', 'release', 'request:screen']);
  });

  it('does not request while hidden, and re-requests on return to visibility', async () => {
    const { lock, log, settle, state } = setup(false);
    lock.setRiding(true);
    expect(log).toEqual([]);
    state.visible = true;
    lock.visibilityChanged();
    settle[0]?.resolve();
    await flush();
    expect(lock.held).toBe(true);
    state.visible = false;
    lock.visibilityChanged();
    await flush();
    expect(lock.held).toBe(false);
    state.visible = true;
    lock.visibilityChanged();
    expect(log).toEqual(['request:screen', 'release', 'request:screen']);
  });

  it('forgets a lock the browser released, and requests again on return', async () => {
    const { lock, log, settle, sentinels, state } = setup();
    lock.setRiding(true);
    settle[0]?.resolve();
    await flush();
    sentinels[0]?.fireRelease();
    expect(lock.held).toBe(false);
    state.visible = false;
    lock.visibilityChanged();
    state.visible = true;
    lock.visibilityChanged();
    expect(log).toEqual(['request:screen', 'request:screen']);
  });

  it('never has two requests in flight', () => {
    const { lock, log } = setup();
    lock.setRiding(true);
    lock.setRiding(true);
    lock.visibilityChanged();
    expect(log).toEqual(['request:screen']);
  });

  it('releases a lock granted after it stopped being wanted', async () => {
    const { lock, log, settle } = setup();
    lock.setRiding(true);
    lock.setRiding(false);
    settle[0]?.resolve();
    await flush();
    expect(lock.held).toBe(false);
    expect(log).toEqual(['request:screen', 'release']);
  });

  it('logs a rejected request without throwing, and tries again on the next change', async () => {
    const { lock, log, settle, errors } = setup();
    lock.setRiding(true);
    settle[0]?.reject(new Error('NotAllowedError'));
    await flush();
    expect(lock.held).toBe(false);
    expect(errors).toHaveLength(1);
    lock.setRiding(false);
    lock.setRiding(true);
    expect(log).toEqual(['request:screen', 'request:screen']);
  });

  it('logs a request that throws synchronously', () => {
    const errors: unknown[] = [];
    const lock = new ScreenWakeLock({
      wakeLock: {
        request() {
          throw new TypeError('nope');
        },
      },
      isVisible: () => true,
      log: (_m, e) => errors.push(e),
    });
    expect(() => lock.setRiding(true)).not.toThrow();
    expect(errors).toHaveLength(1);
  });

  it('does nothing where the API is missing', () => {
    const lock = new ScreenWakeLock({ wakeLock: undefined, isVisible: () => true, log: () => {} });
    expect(() => lock.setRiding(true)).not.toThrow();
    expect(lock.held).toBe(false);
  });

  it('releases on dispose', async () => {
    const { lock, log, settle } = setup();
    lock.setRiding(true);
    settle[0]?.resolve();
    await flush();
    lock.dispose();
    lock.visibilityChanged();
    await flush();
    expect(log).toEqual(['request:screen', 'release']);
  });
});
