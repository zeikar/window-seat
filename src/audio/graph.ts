import { CROSSING_BLINK_PERIOD_S, SOUND_SYNC } from '../config';
import { createRandom } from '../sim/random';
import type { Weather } from '../sim/Weather';
import { TAU } from './dsp';
import { fileUrl } from './files';
import { limit } from './limit';
import { createTold, holdMotion, predictMotion, predictStood, RideClock, type SoundingRide, type Told } from './motion';
import type { Word } from './outside/OutsideSynth';
import type { Crossing } from './outside/scenery';
import { CABIN, EARS, MIX, ROLLING } from './tone';
import { BLOCK } from './TrainSynth';

// The sound's graph, the same in a live AudioContext and in an OfflineAudioContext:
//
//   train and what passes ─┬───────────────┬─ closed windows ─ ride ─ limiter ─ level ─ out
//                          └─ cabin's echo ─┘                          │
//                                      guard, stations ─ beside ─┘
//
// The train and what passes outside it (outside/) are made together on the audio thread. `beside` takes what is made ahead with
// its place and echo in it: the guard's voice (voice/), which turns `ride` down a little while it
// speaks, and what is heard of a station (stop/).

export interface SoundGraphOptions {
  readonly seed: number;
  /** The ride's time (s), which the crossings' lamps keep (LayerFrame.time in render/ChunkBuilder.ts). */
  readonly time?: () => number;
  /** How long the ride has stood (s), as the train met there goes by it (world/meetings.ts). */
  readonly stood?: () => number;
  /** The weather outside; clear unless given. */
  readonly weather?: Weather;
}

/** A crossing's bell is heard from no farther than this (m): its lamps come on at CROSSING_WARNING_M before the train's front. */
const BELL_HEARD_M = 400;
/** Inputs this far over full scale are still bent, not cut. */
const HEADROOM = 4;

export class SoundGraph {
  /** How far the doors stand open (0–1), as the station's sounds have them (aboard.ts). */
  doors = 0;
  private readonly motion = createTold();
  private readonly told = createTold();
  private readonly clock = new RideClock();
  /** Takes the time the audio thread counts, while it does. */
  private step: ((dt: number) => void) | null = null;
  /** The crossings told of last. */
  private crossings: readonly Crossing[] = [];
  private readonly samples = new Float32Array(2048);
  private readonly params: readonly (readonly [keyof Told, AudioParam])[];

  private constructor(
    readonly context: BaseAudioContext,
    private readonly train: AudioWorkletNode,
    private readonly time: (() => number) | undefined,
    private readonly stood: (() => number) | undefined,
    private readonly weather: Weather | undefined,
    /** The bus of the ride's sounds. */
    readonly ride: GainNode,
    /** The way in for sounds made ahead, where full scale is 1. */
    readonly beside: GainNode,
    /** The rider's volume, and silence: the last node. */
    readonly level: GainNode,
    /** What goes out, looked at by {@link peak}. */
    private readonly ear: AnalyserNode,
  ) {
    // What the audio thread says: a step of the time it counts, or that its voices broke, and why.
    train.port.onmessage = ({ data }: MessageEvent<number | { broke: string }>) => {
      if (typeof data === 'number') this.step?.(data);
      else console.warn(`window-seat: the sound broke, and begins anew (${data.broke})`);
    };
    this.params = (Object.keys(this.motion) as (keyof Told)[]).map((name) => [name, train.parameters.get(name)!]);
  }

  static async build(context: BaseAudioContext, options: SoundGraphOptions): Promise<SoundGraph> {
    await context.audioWorklet.addModule(fileUrl('train'));
    const train = new AudioWorkletNode(context, 'window-seat-train', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { seed: options.seed },
    });
    const closed = new BiquadFilterNode(context, { type: 'lowpass', frequency: CABIN.closed, Q: Math.SQRT1_2 });
    const echo = new ConvolverNode(context, { buffer: cabinEcho(context, options.seed) });
    const echoes = new GainNode(context, { gain: CABIN.echo.level });
    const ride = new GainNode(context);
    const into = new GainNode(context, { gain: MIX.level / HEADROOM });
    const beside = new GainNode(context, { gain: 1 / HEADROOM });
    const limiter = new WaveShaperNode(context, { curve: limiterCurve() });
    const level = new GainNode(context, { gain: 1 });
    const ear = new AnalyserNode(context, { fftSize: 2048 });
    train.connect(closed);
    train.connect(echo).connect(echoes).connect(closed);
    closed.connect(ride).connect(into).connect(limiter).connect(level).connect(ear).connect(context.destination);
    beside.connect(limiter);
    return new SoundGraph(context, train, options.time, options.stood, options.weather, ride, beside, level, ear);
  }

  /**
   * A frame that moved the ride on by `dt`: tells the audio thread where the train will be a
   * moment from now, as it will be heard. `now` and `latency` are the context's own unless given.
   */
  frame(ride: SoundingRide, dt: number, now = this.context.currentTime, latency = 0): void {
    const at = this.clock.frame(now, dt, latency);
    // On the audio thread's own grid of blocks, so that the motion is told for the very sample
    // it is read at.
    const block = BLOCK / this.context.sampleRate;
    const when = Math.ceil((at + SOUND_SYNC.leadS) / block - 1e-6) * block;
    const ahead = when - at + this.clock.heardAfter;
    predictMotion(ride, ahead, this.motion);
    this.keepLamps(ride.distance, ahead);
    if (this.stood) this.motion.stood = predictStood(ride, this.stood(), ahead);
    this.lookOut();
    this.tell(when);
  }

  /** The ride is paused: the train waits where it is until {@link wake}. */
  hold(ride: SoundingRide): void {
    holdMotion(ride, this.motion);
    if (this.stood) this.motion.stood = this.stood();
    this.lookOut();
    this.clock.reset();
    const now = this.context.currentTime;
    // What the last frames told of the next moment no longer comes to pass.
    for (const [name, param] of this.params) {
      param.cancelScheduledValues(now);
      this.told[name] = NaN;
    }
    this.tell(now);
  }

  /**
   * The ride goes on after {@link hold}: the train rolls from where it waited as soon as the audio
   * does, which is before a frame can be sure of the clock, so the first joint ahead is not missed.
   */
  wake(ride: SoundingRide): void {
    predictMotion(ride, 0, this.motion);
    if (this.stood) this.motion.stood = this.stood();
    this.lookOut();
    this.tell(this.context.currentTime);
  }

  /** Tells the audio thread of what stands outside, and who sings there. */
  pass(word: Word, transfer: Transferable[] = []): void {
    if (word.scenery) this.crossings = word.scenery.crossings;
    this.train.port.postMessage(word, transfer);
  }

  /**
   * Has the audio thread count the time for a page that is out of sight, whose own clocks a browser slows or stops: `step`
   * is called with every step of it (s), each as long as the audio that has been played. Null stops it.
   */
  count(step: ((dt: number) => void) | null): void {
    this.step = step;
    this.train.port.postMessage({ count: step !== null } satisfies Word);
  }

  /** The time of the crossings' lamps `ahead` seconds on, while there is one to be heard; else it is left as it is. */
  private keepLamps(distance: number, ahead: number): void {
    if (!this.time) return;
    for (let i = 0; i < this.crossings.length; i++) {
      if (Math.abs(this.crossings[i]!.post - distance) > BELL_HEARD_M) continue;
      this.motion.lamps = (this.time() + ahead) % CROSSING_BLINK_PERIOD_S;
      return;
    }
  }

  /** The weather and the doors as they are: both change so slowly that a moment ahead they are the same. */
  private lookOut(): void {
    const { motion, weather } = this;
    motion.doors = this.doors;
    if (!weather) return;
    motion.overcast = weather.overcast;
    motion.rain = weather.rain;
    motion.wet = weather.wet;
  }

  /** The loudest sample of the last moment that went out; NaN where one is no number. Nothing is allocated here. */
  peak(): number {
    const { samples } = this;
    this.ear.getFloatTimeDomainData(samples);
    let most = 0;
    for (let i = 0; i < samples.length; i++) most = Math.max(most, Math.abs(samples[i]!));
    return most;
  }

  /** Calls `listener` if the audio thread's side breaks: it is silent from then on. */
  onBroken(listener: () => void): void {
    this.train.addEventListener(
      'processorerror',
      (event) => {
        console.warn(`window-seat: the audio thread broke (${(event as ErrorEvent).message || 'no words'})`);
        listener();
      },
      { once: true },
    );
  }

  /** Sends what has changed. Nothing is made here: of a standing train only the time it has stood changes. */
  private tell(when: number): void {
    for (const [name, param] of this.params) {
      const value = this.motion[name];
      if (value === this.told[name]) continue;
      this.told[name] = value;
      // Half a sample early, so that rounding never leaves it to the block after.
      param.setValueAtTime(value, Math.max(0, when - 0.5 / this.context.sampleRate));
    }
  }
}

function limiterCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(4097);
  for (let i = 0; i < curve.length; i++) curve[i] = limit(((2 * i) / (curve.length - 1) - 1) * HEADROOM);
  return curve;
}

/**
 * The carriage's own short echo: noise dying away, its high end first. The ears share most of it, and
 * all of its low end, so that one speaker keeps it whole.
 */
function cabinEcho(context: BaseAudioContext, seed: number): AudioBuffer {
  const { seconds, decay, darkest } = CABIN.echo;
  const rate = context.sampleRate;
  const buffer = new AudioBuffer({ length: Math.round(seconds * rate), numberOfChannels: 2, sampleRate: rate });
  const random = createRandom((seed ^ 0x3c6ef372) >>> 0);
  const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
  let [shared, own, ownLow] = [0, 0, 0];
  for (let i = 0; i < left.length; i++) {
    const t = i / rate;
    const share = Math.min(1, (TAU * darkest * (0.4 + 0.6 * Math.exp(-t / decay))) / rate);
    shared += (random.range(-1, 1) - shared) * share;
    own += (random.range(-1, 1) - own) * share;
    ownLow += (own - ownLow) * Math.min(1, (TAU * 2 * EARS.middleBelow) / rate);
    const fall = Math.exp(-t / decay) * Math.min(1, t / 0.004);
    const side = (own - ownLow) * ROLLING.width.share;
    left[i] = (shared + side) * fall;
    right[i] = (shared - side) * fall;
  }
  return buffer;
}
