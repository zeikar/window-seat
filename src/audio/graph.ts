import { SOUND_SYNC } from '../config';
import { createRandom } from '../sim/random';
import { TAU } from './dsp';
import { limit } from './limit';
import { createMotion, holdMotion, predictMotion, RideClock, type Motion, type SoundingRide } from './motion';
import { CABIN, EARS, MIX, ROLLING } from './tone';
import { BLOCK } from './TrainSynth';
import workletUrl from './trainWorklet?worker&url';

// The sound's graph, the same in a live AudioContext and in an OfflineAudioContext:
//
//   train ─┬───────────────┬─ closed windows ─ ride ─ limiter ─ level ─ out
//          └─ cabin's echo ─┘                  │
//              guard, stations ─ beside ─┘
//
// `ride` is the bus of everything outside the listener's own carriage and of the carriage itself:
// what the line brings later joins it there. `beside` takes what is made ahead with
// its place and echo in it: the guard's voice (voice/), which turns `ride` down a little while it
// speaks, and what is heard of a station (stop/).

export interface SoundGraphOptions {
  readonly seed: number;
}

/** Inputs this far over full scale are still bent, not cut. */
const HEADROOM = 4;

export class SoundGraph {
  private readonly motion = createMotion();
  private readonly told = createMotion();
  private readonly clock = new RideClock();
  private readonly params: readonly (readonly [keyof Motion, AudioParam])[];

  private constructor(
    readonly context: BaseAudioContext,
    private readonly train: AudioWorkletNode,
    /** The bus of the ride's sounds. */
    readonly ride: GainNode,
    /** The way in for sounds made ahead, where full scale is 1. */
    readonly beside: GainNode,
    /** The rider's volume, and silence: the last node. */
    readonly level: GainNode,
  ) {
    this.params = (Object.keys(this.motion) as (keyof Motion)[]).map((name) => [name, train.parameters.get(name)!]);
  }

  static async build(context: BaseAudioContext, options: SoundGraphOptions): Promise<SoundGraph> {
    await context.audioWorklet.addModule(workletUrl);
    const train = new AudioWorkletNode(context, 'window-seat-train', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: options,
    });
    const closed = new BiquadFilterNode(context, { type: 'lowpass', frequency: CABIN.closed, Q: Math.SQRT1_2 });
    const echo = new ConvolverNode(context, { buffer: cabinEcho(context, options.seed) });
    const echoes = new GainNode(context, { gain: CABIN.echo.level });
    const ride = new GainNode(context);
    const into = new GainNode(context, { gain: MIX.level / HEADROOM });
    const beside = new GainNode(context, { gain: 1 / HEADROOM });
    const limiter = new WaveShaperNode(context, { curve: limiterCurve() });
    const level = new GainNode(context, { gain: 1 });
    train.connect(closed);
    train.connect(echo).connect(echoes).connect(closed);
    closed.connect(ride).connect(into).connect(limiter).connect(level).connect(context.destination);
    beside.connect(limiter);
    return new SoundGraph(context, train, ride, beside, level);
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
    predictMotion(ride, when - at + this.clock.heardAfter, this.motion);
    this.tell(when);
  }

  /** The ride is paused: the train waits where it is until {@link wake}. */
  hold(ride: SoundingRide): void {
    holdMotion(ride, this.motion);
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
    this.tell(this.context.currentTime);
  }

  /** Calls `listener` if the audio thread's side breaks: it is silent from then on. */
  onBroken(listener: () => void): void {
    this.train.addEventListener('processorerror', listener, { once: true });
  }

  /** Sends what has changed. Nothing is made here: a standing train costs nothing a frame. */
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
