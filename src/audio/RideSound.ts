import { SOUND_FADE, SOUND_WATCH } from '../config';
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
 *
 * A browser or its system may put the sound to sleep, or let it run on dead, with another output device, a call or a lid
 * closed. So it looks after itself ({@link look}), and the sound button brings it back rather than turn it off ({@link revive}, #246).
 */
export class RideSound {
  private context: AudioContext | null = null;
  private graph: SoundGraph | null = null;
  private crew: SoundingCrew | null = null;
  private starting: Promise<void> | null = null;
  private isPaused = false;
  private loudness: number;
  private sleep: ReturnType<typeof setTimeout> | undefined;
  private watch: ReturnType<typeof setInterval> | undefined;
  /** The last look at a sound that should be heard (ms), and its clock then; null before the first. */
  private lookedAt: number | null = null;
  private clock = 0;
  /** Looks in a row that found it asleep or dead, and how many of the dead it takes to be made anew. */
  private ill = 0;
  private patience: number = SOUND_WATCH.patience;
  /** The gesture under way found it asleep or dead. */
  private found = false;
  /** When a press last brought it back (ms). */
  private revivedAt = -Infinity;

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
    if (this.starting) {
      if (opened && opened !== this.context) close(opened);
      return this.starting;
    }
    const starting = (this.starting = this.build(opened));
    // One that failed is not kept, or every later try would fail with it. A browser that opens no context fails before it is even stored.
    starting.catch(() => {
      if (this.starting === starting) this.starting = null;
    });
    return starting;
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

  /**
   * The sound button is pressed while the sound is on, in a gesture. Should it have fallen silent by itself it is brought back, and
   * this is true; else, or if that was tried a moment ago, the press means what it says. A gesture alone wakes a sleeping one before
   * its click comes, so what counts is how the gesture found it.
   */
  revive(): boolean {
    const { context, graph, found } = this;
    this.found = false;
    if (!context || this.quiet) return false;
    // Without a graph it is on its way: at its first start, or since this very gesture.
    const unwell = graph !== null && this.unwell(context);
    const now = performance.now();
    if (!(found || unwell) || now - this.revivedAt < SOUND_WATCH.againS * 1000) return false;
    this.revivedAt = now;
    if (unwell) this.remake('was silent');
    return true;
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
      context.addEventListener('statechange', this.rouse);
      this.watch = setInterval(this.look, SOUND_WATCH.everyS * 1000);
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
    clearInterval(this.watch);
    this.lookedAt = null;
    this.ill = 0;
    this.context?.removeEventListener('statechange', this.rouse);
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
    this.lookedAt = null;
    this.ill = 0;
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

  /** A gesture: wakes one the browser held back or put to sleep, and makes one anew that has not come back by itself. */
  private readonly nudge = (event: Event): void => {
    const { context } = this;
    if (!context) return;
    const unwell = !this.quiet && this.unwell(context);
    // Its later events belong to the press.
    this.found = unwell || (this.found && event.type === 'pointerup');
    if (unwell && this.ill >= SOUND_WATCH.patience) this.remake('would not wake');
    else this.rouse();
  };

  private unwell(context: AudioContext): boolean {
    return this.ill > 0 || context.state !== 'running';
  }

  /** Sees whether it is heard as it should be. One asleep is woken; one that runs, but whose clock stands or that gives nothing, is made anew. */
  private readonly look = (): void => {
    const { context, graph, clock, lookedAt } = this;
    if (!context || !graph || this.quiet) return;
    const now = performance.now();
    // After a page's stall its looks come in a heap.
    if (lookedAt !== null && now - lookedAt < SOUND_WATCH.everyS * 500) return;
    this.lookedAt = now;
    this.clock = context.currentTime;
    if (lookedAt === null) return;
    const asleep = context.state !== 'running';
    const stands = context.currentTime === clock;
    if (!asleep && !stands && (this.loudness === 0 || graph.peak() > SOUND_WATCH.leastPeak)) {
      this.ill = 0;
      this.patience = Math.max(this.patience - 1, SOUND_WATCH.patience);
      return;
    }
    this.ill++;
    if (asleep) this.rouse();
    else if (this.ill >= this.patience) {
      this.patience = Math.min(this.patience * 2, SOUND_WATCH.mostPatience);
      this.remake(stands ? 'stood still' : 'gave nothing');
    }
  };

  /** Frees the sound there is and begins another, in a new context. */
  private remake(why: string): void {
    const { context, graph } = this;
    console.warn(`window-seat: the sound ${why} (${context?.state}), and is made anew`);
    graph?.count(null);
    this.forget();
    if (context) close(context);
    this.start().catch((error: unknown) => {
      console.warn('window-seat: no sound', error);
      this.options.onLost?.();
    });
  }

  /** Wakes a context that should not sleep. */
  private readonly rouse = (): void => {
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
