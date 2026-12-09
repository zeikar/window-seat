// Screen Wake Lock: held while the ride runs and the page is visible, so the display does not
// sleep during a long ride. Released on pause and when hidden (the browser drops it then
// anyway), and requested again on resume and on return to visibility. Failures are logged,
// never shown: the ride works the same without the lock.

/** The parts of a `WakeLockSentinel` used here. */
export interface WakeLockSentinelLike {
  /** True once the lock is gone, whoever released it. */
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
}

/** The parts of `navigator.wakeLock` used here. */
export interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export interface ScreenWakeLockOptions {
  /** `navigator.wakeLock`, or undefined where the API is missing (then nothing happens). */
  readonly wakeLock: WakeLockLike | undefined;
  /** Whether the page is visible now. */
  readonly isVisible: () => boolean;
  /** Where failures go. Defaults to `console.warn`. */
  readonly log?: (message: string, error: unknown) => void;
}

/**
 * The wake-lock state machine. It holds a lock exactly while riding, visible and not
 * disposed; callers report changes through {@link setRiding} and {@link visibilityChanged}.
 * A request in flight is never duplicated, and a lock granted after it stopped being wanted
 * is released at once.
 */
export class ScreenWakeLock {
  private readonly wakeLock: WakeLockLike | undefined;
  private readonly isVisible: () => boolean;
  private readonly log: (message: string, error: unknown) => void;
  private riding = false;
  private disposed = false;
  private sentinel: WakeLockSentinelLike | null = null;
  private pending = false;

  constructor(options: ScreenWakeLockOptions) {
    this.wakeLock = options.wakeLock;
    this.isVisible = options.isVisible;
    this.log = options.log ?? ((message, error) => console.warn(message, error));
  }

  /** A lock is held now. */
  get held(): boolean {
    return this.sentinel !== null;
  }

  setRiding(riding: boolean): void {
    this.riding = riding;
    this.sync();
  }

  visibilityChanged(): void {
    this.sync();
  }

  dispose(): void {
    this.disposed = true;
    this.sync();
  }

  private get wanted(): boolean {
    return this.wakeLock !== undefined && this.riding && !this.disposed && this.isVisible();
  }

  private sync(): void {
    if (this.wanted) {
      if (this.sentinel === null && !this.pending) this.request();
    } else if (this.sentinel !== null) {
      const sentinel = this.sentinel;
      this.sentinel = null;
      this.release(sentinel);
    }
  }

  private request(): void {
    const wakeLock = this.wakeLock;
    if (!wakeLock) return;
    this.pending = true;
    let request: Promise<WakeLockSentinelLike>;
    try {
      request = wakeLock.request('screen');
    } catch (error) {
      this.pending = false;
      this.log('Wake Lock request failed:', error);
      return;
    }
    request.then(
      (sentinel) => {
        this.pending = false;
        if (!this.wanted) {
          this.release(sentinel);
          return;
        }
        // The browser can release the lock before the grant arrives (the page was hidden
        // meanwhile): treat it as not granted and ask again while still wanted.
        if (sentinel.released === true) {
          this.sync();
          return;
        }
        this.sentinel = sentinel;
        // The browser releases the lock itself, e.g. when the page is hidden; ask again if it
        // is still wanted. A rejected request is only logged, so this cannot loop on refusals.
        sentinel.addEventListener?.('release', () => {
          if (this.sentinel !== sentinel) return;
          this.sentinel = null;
          this.sync();
        });
      },
      (error: unknown) => {
        this.pending = false;
        this.log('Wake Lock request failed:', error);
      },
    );
  }

  private release(sentinel: WakeLockSentinelLike): void {
    try {
      sentinel.release().catch((error: unknown) => this.log('Wake Lock release failed:', error));
    } catch (error) {
      this.log('Wake Lock release failed:', error);
    }
  }
}

/** The wake lock installed on a page. */
export interface InstalledWakeLock {
  /** A lock is held now. */
  readonly held: boolean;
  setRiding(riding: boolean): void;
  /** Releases the lock and stops following the page visibility. */
  dispose(): void;
}

/**
 * A {@link ScreenWakeLock} on the real page: `navigator.wakeLock` and the document's
 * visibility, followed through `visibilitychange`.
 */
export function installWakeLock(
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>,
  nav: Navigator,
): InstalledWakeLock {
  const api = (nav as { wakeLock?: WakeLockLike }).wakeLock;
  const lock = new ScreenWakeLock({
    wakeLock: api,
    isVisible: () => doc.visibilityState === 'visible',
  });
  const onVisibilityChange = (): void => lock.visibilityChanged();
  doc.addEventListener('visibilitychange', onVisibilityChange);
  return {
    get held() {
      return lock.held;
    },
    setRiding: (riding) => lock.setRiding(riding),
    dispose() {
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      lock.dispose();
    },
  };
}
