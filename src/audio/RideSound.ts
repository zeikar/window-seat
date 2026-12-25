import { SOUND_FADE } from '../config';
import type { Weather } from '../sim/Weather';
import { SoundGraph } from './graph';
import type { SoundingRide } from './motion';

/** The parts of the document the sound heeds. */
export type SoundPage = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

/** The guard over the loudspeakers, what is heard of the stations, and what passes outside (aboard.ts). */
export interface SoundingCrew {
  /** A frame that moved the ride on by `dt` (s), with the sound awake. */
  frame(dt: number): void;
  /** Nobody hears it now: what is being said is cut off. */
  hush(): void;
  close(): void;
}

export interface RideSoundOptions {
  readonly ride: SoundingRide;
  readonly seed: number;
  /** The ride's time (s), which the crossings' lamps keep. */
  readonly time?: () => number;
  /** How long it has stood, which the train met at a station goes by. */
  readonly stood?: () => number;
  /** The weather outside, which the rain is heard by; clear unless given. */
  readonly weather?: Weather;
  readonly page: SoundPage;
  /** The page is out of sight and the ride is heard: it goes on by `dt` (s), undrawn, and calls {@link RideSound.frame} as ever. */
  readonly onUnseen: (dt: number) => void;
  /** The rider's volume, 0–1. */
  readonly volume?: number;
  /** Brings the crew aboard, into the graph of a sound just made; without it there is only the train. */
  readonly crew?: (graph: SoundGraph) => SoundingCrew;
  /** Called when the sound goes off by itself: the audio thread's side broke. */
  readonly onLost?: () => void;
}

/** A fade is over, to the ear, after this many of its time constants. */
const FADED = 7;
/** What a browser takes for the rider's own doing, and lets a sleeping context wake from. */
const GESTURES = ['pointerdown', 'pointerup', 'keydown'] as const;

/**
 * The ride's sound in the page: a live AudioContext from {@link start} (which a browser lets sound
 * only from a gesture) to {@link stop}, and none otherwise. While the ride is paused it
 * fades out and the context sleeps, the train held where it is; then it fades in again from there.
 *
 * It is a sound to have on while doing something else (#207). On a Mac a page is out of sight behind another
 * window, too, or on another space. No frame is drawn then, so the audio's own clock takes the ride on.
 *
 * The ride never waits for it: whatever fails here leaves the ride silent, and {@link on} false.
 */
export class RideSound {
  private context: AudioContext | null = null;
  private graph: SoundGraph | null = null;
  private crew: SoundingCrew | null = null;
  private starting: Promise<void> | null = null;
  private isPaused = false;
  private loudness: number;
  private sleep: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: RideSoundOptions) {
    this.loudness = clampVolume(options.volume ?? 1);
  }

  /** Whether there is an AudioContext: the sound is on, or on its way. */
  get on(): boolean {
    return this.context !== null;
  }

  /**
   * Makes the sound; while it is on, only waits for it. In a context the caller opened in a gesture,
   * which is then this one's to close, or in one of its own. Rejects if the browser can't.
   */
  start(opened?: AudioContext): Promise<void> {
    this.starting ??= this.build(opened);
    return this.starting;
  }

  /** Fades out, then frees everything. */
  stop(): void {
    const { context, graph } = this;
    graph?.count(null);
    this.forget();
    if (!context) return;
    if (!graph || context.state !== 'running') {
      close(context);
      return;
    }
    graph.level.gain.setTargetAtTime(0, context.currentTime, SOUND_FADE.outS);
    setTimeout(() => close(context), FADED * SOUND_FADE.outS * 1000);
  }

  get volume(): number {
    return this.loudness;
  }

  set volume(volume: number) {
    this.loudness = clampVolume(volume);
    if (!this.quiet) this.fade(this.loudness, SOUND_FADE.outS);
  }

  /** The ride is paused: no sound until it goes on. */
  get paused(): boolean {
    return this.isPaused;
  }

  set paused(paused: boolean) {
    if (paused === this.isPaused) return;
    const was = this.quiet;
    this.isPaused = paused;
    if (this.quiet !== was) this.apply();
  }

  /** A frame that moved the ride on by `dt` (s). Nothing is allocated here. */
  frame(dt: number): void {
    const { context, graph } = this;
    if (!graph || !context || this.quiet || context.state !== 'running') return;
    graph.frame(this.options.ride, dt, context.currentTime, context.outputLatency || context.baseLatency);
    this.crew?.frame(dt);
  }

  private get quiet(): boolean {
    return this.isPaused;
  }

  private async build(opened?: AudioContext): Promise<void> {
    let context = opened;
    try {
      context ??= new AudioContext();
      this.context = context;
      const { seed, page, time, stood, weather } = this.options;
      const graph = await SoundGraph.build(context, { seed, ...(time ? { time } : {}), ...(stood ? { stood } : {}), ...(weather ? { weather } : {}) });
      // Turned off meanwhile.
      if (this.context !== context) return;
      graph.level.gain.value = 0;
      graph.onBroken(() => {
        if (this.graph !== graph) return;
        this.stop();
        this.options.onLost?.();
      });
      this.graph = graph;
      this.crew = this.options.crew?.(graph) ?? null;
      page.addEventListener('visibilitychange', this.apply);
      for (const gesture of GESTURES) page.addEventListener(gesture, this.nudge);
      context.addEventListener('statechange', this.nudge);
      this.apply();
    } catch (error) {
      if (context) close(context);
      // Turned off meanwhile: nobody waits for it any more.
      if (this.context !== (context ?? null)) return;
      this.forget();
      throw error;
    }
  }

  private forget(): void {
    clearTimeout(this.sleep);
    this.context?.removeEventListener('statechange', this.nudge);
    this.context = null;
    this.graph = null;
    this.crew?.close();
    this.crew = null;
    this.starting = null;
    const { page } = this.options;
    page.removeEventListener('visibilitychange', this.apply);
    for (const gesture of GESTURES) page.removeEventListener(gesture, this.nudge);
  }

  /** Sounds or sleeps, as the ride says, and takes the ride on where the page is not seen. */
  private readonly apply = (): void => {
    const { context, graph } = this;
    if (!context || !graph) return;
    clearTimeout(this.sleep);
    const { onUnseen, page } = this.options;
    graph.count(!this.quiet && page.visibilityState === 'hidden' ? onUnseen : null);
    if (this.quiet) {
      graph.hold(this.options.ride);
      this.crew?.hush();
      this.fade(0, SOUND_FADE.outS);
      this.sleep = setTimeout(() => void context.suspend().catch(ignore), FADED * SOUND_FADE.outS * 1000);
    } else {
      graph.wake(this.options.ride);
      this.fade(this.loudness, SOUND_FADE.inS);
      void context.resume().catch(ignore);
    }
  };

  /** A gesture, or the context's own sleep: wakes one the browser held back, or put to sleep (a phone call, a lost device). */
  private readonly nudge = (): void => {
    const { context } = this;
    if (context && !this.quiet && context.state !== 'running') void context.resume().catch(ignore);
  };

  /** From wherever the level is now: a fade may turn round on its way without a step. */
  private fade(to: number, tau: number): void {
    if (this.graph && this.context) this.graph.level.gain.setTargetAtTime(to, this.context.currentTime, tau);
  }
}

function clampVolume(volume: number): number {
  return Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 1) : 1;
}

/** Frees a context; one already closed is fine too. */
function close(context: AudioContext): void {
  void context.close().catch(ignore);
}

/** A context that won't wake, sleep or close now: a later gesture may, and the ride goes on. */
function ignore(): void {}
