import { SOUND_FADE } from '../config';
import { SoundGraph } from './graph';
import type { SoundingRide } from './motion';
import type { DriveKind } from './tone';

export interface RideSoundOptions {
  readonly ride: SoundingRide;
  readonly seed: number;
  readonly drive: DriveKind;
  /** The rider's volume, 0–1. */
  readonly volume?: number;
}

/** A fade is over, to the ear, after this many of its time constants. */
const FADED = 7;

/**
 * The ride's sound in the page: a live AudioContext from {@link start} (which a browser allows only
 * from a gesture) to {@link stop}, and none otherwise. While the ride is paused or the tab hidden it
 * fades out and the context sleeps, the train held where it is; then it fades in again from there.
 */
export class RideSound {
  private context: AudioContext | null = null;
  private graph: SoundGraph | null = null;
  private isQuiet = false;
  private loudness: number;
  private sleep: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: RideSoundOptions) {
    this.loudness = options.volume ?? 1;
  }

  /** Whether there is an AudioContext. */
  get on(): boolean {
    return this.context !== null;
  }

  /** Makes the sound. From a gesture; a no-op while it is on. Rejects if the browser can't. */
  async start(): Promise<void> {
    if (this.context) return;
    const context = new AudioContext();
    this.context = context;
    try {
      const { seed, drive } = this.options;
      const graph = await SoundGraph.build(context, { seed, drive });
      // Turned off again meanwhile.
      if (this.context !== context) return;
      graph.level.gain.value = 0;
      this.graph = graph;
      this.apply();
    } catch (error) {
      if (this.context === context) this.context = null;
      void context.close();
      throw error;
    }
  }

  /** Fades out, then frees everything. */
  stop(): void {
    const { context, graph } = this;
    clearTimeout(this.sleep);
    this.context = null;
    this.graph = null;
    if (!context) return;
    if (!graph || context.state !== 'running') {
      void context.close();
      return;
    }
    graph.level.gain.setTargetAtTime(0, context.currentTime, SOUND_FADE.outS);
    setTimeout(() => void context.close(), FADED * SOUND_FADE.outS * 1000);
  }

  get volume(): number {
    return this.loudness;
  }

  set volume(volume: number) {
    this.loudness = Math.min(Math.max(volume, 0), 1);
    if (this.graph && this.context && !this.isQuiet) this.fade(this.loudness, SOUND_FADE.outS);
  }

  /** The ride is paused or can't be seen: no sound until it goes on. */
  set quiet(quiet: boolean) {
    if (quiet === this.isQuiet) return;
    this.isQuiet = quiet;
    this.apply();
  }

  /** A frame that moved the ride on by `dt` (s). Nothing is allocated here. */
  frame(dt: number): void {
    const { context, graph } = this;
    if (!graph || !context || this.isQuiet || context.state !== 'running') return;
    graph.frame(this.options.ride, dt, context.currentTime, context.outputLatency || context.baseLatency);
  }

  private apply(): void {
    const { context, graph } = this;
    if (!context || !graph) return;
    clearTimeout(this.sleep);
    if (this.isQuiet) {
      graph.hold(this.options.ride);
      this.fade(0, SOUND_FADE.outS);
      this.sleep = setTimeout(() => void context.suspend(), FADED * SOUND_FADE.outS * 1000);
    } else {
      void context.resume();
      this.fade(this.loudness, SOUND_FADE.inS);
    }
  }

  /** From wherever the level is now: a fade may turn round on its way without a step. */
  private fade(to: number, tau: number): void {
    this.graph!.level.gain.setTargetAtTime(to, this.context!.currentTime, tau);
  }
}
