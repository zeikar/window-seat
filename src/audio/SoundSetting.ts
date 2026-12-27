import type { RideSound } from './RideSound';

// The rider's sound setting: on or off, and how loud; both kept for the next visit. Off by default.
// It alone is in the page's first load. The sound itself (RideSound.ts and all it needs) is fetched
// when it is first turned on.

/** The volumes, softest first, in the order of the menu. */
export const VOLUMES = ['quiet', 'medium', 'full'] as const;
export type Volume = (typeof VOLUMES)[number];
/** Each some 7 dB from the next, which is clearly softer without being lost under a room's noise. */
export const VOLUME_GAINS: Readonly<Record<Volume, number>> = { quiet: 0.2, medium: 0.45, full: 1 };

export const SOUND_STORAGE_KEY = 'window-seat.sound';
export const VOLUME_STORAGE_KEY = 'window-seat.volume';

export type SoundStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** What the setting does with the ride's sound. */
export type SettableSound = Pick<RideSound, 'start' | 'stop' | 'frame' | 'revive' | 'volume' | 'paused'>;

export interface SoundSettingOptions {
  /**
   * Opens the browser's audio. Called within the gesture that turns the sound on, before anything is
   * fetched: Safari would keep a context silent that is made later. It may throw.
   */
  readonly open: () => AudioContext;
  /** Fetches and makes the ride's sound, with all the code it will ever need, silent yet; `lost` is to be called if it goes off by itself. */
  readonly load: (lost: () => void) => Promise<SettableSound>;
  readonly storage?: SoundStorage | null;
}

/**
 * Tells Safari, where it has an audio session (17 and up), that this is something to listen to. Web Audio
 * is otherwise mute while an iPhone's silent switch is on, though the page says it sounds
 * (https://bugs.webkit.org/show_bug.cgi?id=237322). Only for a rider who has asked for the sound, as it
 * stops what else the phone was playing.
 */
export function playAsMedia(nav: object): void {
  const session = (nav as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
}

/**
 * The sound as the controls know it. A sound left on last time is only `waiting` at first, as a
 * browser lets a page sound from a gesture alone: the rider's first one, whatever it is for, brings
 * it back ({@link wake}). Its code can be fetched ahead for it ({@link prepare}).
 *
 * The ride never waits for it. Where the browser can't, or the code can't be fetched, it is off
 * again; what is kept is the rider's choice, never a failure. Code that could not be fetched is told
 * apart ({@link missing}): most often the page was left open while a new version was put up, and only a
 * reload brings the sound.
 */
export class SoundSetting {
  private isOn = false;
  private isWaiting: boolean;
  private level: Volume;
  private held = false;
  private isMissing = false;
  /** Opened in the gesture, until the sound takes it over. */
  private context: AudioContext | null = null;
  private sound: SettableSound | null = null;
  private loading: Promise<SettableSound> | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly storage: SoundStorage | null;

  constructor(private readonly options: SoundSettingOptions) {
    this.storage = options.storage ?? null;
    this.isWaiting = this.read(SOUND_STORAGE_KEY) === 'on';
    const kept = this.read(VOLUME_STORAGE_KEY) as Volume;
    this.level = VOLUMES.includes(kept) ? kept : 'full';
  }

  /** The sound is on, or on its way. */
  get on(): boolean {
    return this.isOn;
  }

  /** It was on last time, and comes back with the rider's first gesture. */
  get waiting(): boolean {
    return this.isWaiting;
  }

  /** The rider has turned it on or off before, on this visit or an earlier one. */
  get chosen(): boolean {
    return this.read(SOUND_STORAGE_KEY) !== null;
  }

  /** Its code could not be fetched when it was last turned on: a reload may bring it. */
  get missing(): boolean {
    return this.isMissing;
  }

  get volume(): Volume {
    return this.level;
  }

  /** Chooses a volume and keeps it for the next visit. It turns nothing on. */
  setVolume(volume: Volume): void {
    this.level = volume;
    this.keep(VOLUME_STORAGE_KEY, volume);
    if (this.sound) this.sound.volume = VOLUME_GAINS[volume];
  }

  /** Turns the sound on or off, from a gesture, and keeps the choice for the next visit. */
  toggle(): void {
    const on = !this.isOn;
    this.keep(SOUND_STORAGE_KEY, on ? 'on' : 'off');
    if (on) this.turnOn();
    else this.turnOff();
  }

  /**
   * The rider asks for the sound, in a gesture, while the button says it is on: one that has fallen silent by itself is brought back.
   * False if there is nothing to bring back.
   */
  revive(): boolean {
    return this.isOn && (this.sound?.revive() ?? false);
  }

  /**
   * Fetches the sound ahead for a rider who had it on last time, so that no deploy can take it away (#265). One that can't be had
   * now is asked for again when it is turned on.
   */
  async prepare(): Promise<void> {
    if (this.isWaiting) await this.fetch().catch(() => {});
  }

  /** Any gesture of the rider's: brings back a sound that waits for one. */
  wake(): void {
    if (this.isWaiting) this.turnOn();
  }

  /** The ride is paused: no sound until it goes on. */
  set paused(paused: boolean) {
    this.held = paused;
    if (this.sound) this.sound.paused = paused;
  }

  /** A frame that moved the ride on by `dt` (s). Nothing is allocated here. */
  frame(dt: number): void {
    if (this.isOn && this.sound) this.sound.frame(dt);
  }

  /** Calls `listener` when the sound comes on or goes off by itself; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private turnOn(): void {
    this.isWaiting = false;
    this.isOn = true;
    this.isMissing = false;
    this.tell();
    this.start().catch((error: unknown) => {
      console.warn('window-seat: no sound', error);
      this.lose();
    });
  }

  private async start(): Promise<void> {
    this.context = this.options.open();
    const sound = await this.fetch().catch((error: unknown) => {
      this.isMissing = this.isOn;
      throw error;
    });
    const { context } = this;
    // Turned off while it was fetched, or on once more and begun already.
    if (!context) return;
    this.context = null;
    sound.volume = VOLUME_GAINS[this.level];
    sound.paused = this.held;
    await sound.start(context);
  }

  /** The sound, fetched once; after a failure the next call tries again. */
  private fetch(): Promise<SettableSound> {
    this.loading ??= this.options.load(() => this.lose()).then(
      (sound) => (this.sound = sound),
      (error: unknown) => {
        this.loading = null;
        throw error;
      },
    );
    return this.loading;
  }

  private turnOff(): void {
    this.isOn = false;
    this.tell();
    this.shut();
    this.sound?.stop();
  }

  private lose(): void {
    if (!this.isOn) return;
    this.isOn = false;
    this.shut();
    this.tell();
  }

  /** Closes a context nobody took over. */
  private shut(): void {
    this.context?.close().catch(() => {});
    this.context = null;
  }

  private tell(): void {
    for (const listener of this.listeners) listener();
  }

  private read(key: string): string | null {
    try {
      return this.storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private keep(key: string, value: string): void {
    try {
      this.storage?.setItem(key, value);
    } catch {
      // Not kept: the choice still holds for this visit.
    }
  }
}
