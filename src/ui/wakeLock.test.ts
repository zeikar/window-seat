import { describe, expect, it } from 'vitest';
import { ScreenWakeLock, installWakeLock, type WakeLockLike, type WakeLockSentinelLike } from './wakeLock';

/** A stub `navigator.wakeLock` that records requests and releases; each request settles by hand. */
function stubWakeLock() {
  const log: string[] = [];
  const settle: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  const sentinels: Array<WakeLockSentinelLike & { released: boolean; fireRelease(): void }> = [];
  const api: WakeLockLike = {
    request(type) {
      log.push(`request:${type}`);
      return new Promise((resolve, reject) => {
        let onRelease: (() => void) | null = null;
        const sentinel = {
          released: false,
          release: async () => {
            log.push('release');
            sentinel.released = true;
          },
          addEventListener: (_type: 'release', listener: () => void) => {
            onRelease = listener;
          },
          // The browser releasing the lock on its own.
          fireRelease: () => {
            sentinel.released = true;
            onRelease?.();
          },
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

  it('forgets a lock the browser released on hide, and requests again on return', async () => {
    const { lock, log, settle, sentinels, state } = setup();
    lock.setRiding(true);
    settle[0]?.resolve();
    await flush();
    state.visible = false;
    sentinels[0]?.fireRelease();
    expect(lock.held).toBe(false);
    lock.visibilityChanged();
    expect(log).toEqual(['request:screen']);
    state.visible = true;
    lock.visibilityChanged();
    expect(log).toEqual(['request:screen', 'request:screen']);
  });

  it('requests again at once when the browser releases a lock still wanted', async () => {
    const { lock, log, settle, sentinels } = setup();
    lock.setRiding(true);
    settle[0]?.resolve();
    await flush();
    sentinels[0]?.fireRelease();
    expect(log).toEqual(['request:screen', 'request:screen']);
    settle[1]?.resolve();
    await flush();
    expect(lock.held).toBe(true);
  });

  it('requests again when a lock granted across a hide and show is then released', async () => {
    const { lock, log, settle, sentinels, state } = setup();
    lock.setRiding(true);
    state.visible = false;
    lock.visibilityChanged();
    state.visible = true;
    lock.visibilityChanged();
    // The first request is still in flight, so returning did not ask twice.
    expect(log).toEqual(['request:screen']);
    settle[0]?.resolve();
    await flush();
    expect(lock.held).toBe(true);
    sentinels[0]?.fireRelease();
    expect(lock.held).toBe(false);
    expect(log).toEqual(['request:screen', 'request:screen']);
    settle[1]?.resolve();
    await flush();
    expect(lock.held).toBe(true);
  });

  it('treats a lock released before its grant arrived as not granted, and asks again', async () => {
    const { lock, log, settle, sentinels, state } = setup();
    lock.setRiding(true);
    state.visible = false;
    lock.visibilityChanged();
    // The browser drops the lock while hidden, before the grant reaches the page.
    sentinels[0]!.released = true;
    state.visible = true;
    lock.visibilityChanged();
    settle[0]?.resolve();
    await flush();
    expect(log).toEqual(['request:screen', 'request:screen']);
    expect(lock.held).toBe(false);
    settle[1]?.resolve();
    await flush();
    expect(lock.held).toBe(true);
  });

  it('stops asking when the request after a browser release is rejected', async () => {
    const { lock, log, settle, sentinels, errors } = setup();
    lock.setRiding(true);
    settle[0]?.resolve();
    await flush();
    sentinels[0]?.fireRelease();
    settle[1]?.reject(new Error('NotAllowedError'));
    await flush();
    await flush();
    expect(errors).toHaveLength(1);
    expect(lock.held).toBe(false);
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

describe('installWakeLock', () => {
  function fakePage() {
    const listeners = new Set<() => void>();
    const doc = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (type: string, listener: () => void) => {
        if (type === 'visibilitychange') listeners.add(listener);
      },
      removeEventListener: (type: string, listener: () => void) => {
        if (type === 'visibilitychange') listeners.delete(listener);
      },
    };
    const stub = stubWakeLock();
    const nav = { wakeLock: stub.api } as unknown as Navigator;
    const fire = () => listeners.forEach((l) => l());
    return { ...stub, doc: doc as unknown as Document, raw: doc, nav, listeners, fire };
  }

  it('follows the page visibility', async () => {
    const page = fakePage();
    const lock = installWakeLock(page.doc, page.nav);
    lock.setRiding(true);
    page.settle[0]?.resolve();
    await flush();
    expect(lock.held).toBe(true);
    page.raw.visibilityState = 'hidden';
    page.fire();
    expect(lock.held).toBe(false);
    page.raw.visibilityState = 'visible';
    page.fire();
    expect(page.log).toEqual(['request:screen', 'release', 'request:screen']);
  });

  it('removes its visibilitychange listener on dispose', async () => {
    const page = fakePage();
    const lock = installWakeLock(page.doc, page.nav);
    expect(page.listeners.size).toBe(1);
    lock.setRiding(true);
    page.settle[0]?.resolve();
    await flush();
    lock.dispose();
    expect(page.listeners.size).toBe(0);
    await flush();
    expect(page.log).toEqual(['request:screen', 'release']);
  });
});
