import { SOUND_UNSEEN_STEP_S } from '../config';
import { createTold, type Told } from './motion';
import type { Word } from './outside/OutsideSynth';
import { RideSynth } from './RideSynth';
import { BLOCK } from './TrainSynth';

// The audio thread's side of the train and of what it passes: hands RideSynth the motion the page last told, as
// AudioParams, and plays what it makes. Loaded with `?worker&url` (graph.ts), as its own file.

// The worklet's global scope, which TypeScript's DOM library leaves out.
declare const sampleRate: number;
declare const registerProcessor: (name: string, processor: unknown) => void;
declare const AudioWorkletProcessor: new () => { readonly port: MessagePort };

type MotionParams = Readonly<Record<keyof Told, Float32Array>>;

class TrainProcessor extends AudioWorkletProcessor {
  static readonly parameterDescriptors = (Object.keys(createTold()) as (keyof Told)[]).map((name) => ({
    name,
    defaultValue: 0,
    automationRate: 'k-rate',
  }));

  private readonly motion = createTold();
  private readonly synth: RideSynth;
  /** The blocks to a step of the page's time, and those of the step under way; NaN while the page keeps its own. */
  private readonly step = Math.max(1, Math.round((SOUND_UNSEEN_STEP_S * sampleRate) / BLOCK));
  private blocks = NaN;

  constructor(options: { processorOptions: { seed: number } }) {
    super();
    this.synth = new RideSynth({ sampleRate, ...options.processorOptions }, () => console.warn('window-seat: the sound broke, and begins anew'));
    this.port.onmessage = ({ data }: MessageEvent<Word>) => {
      this.synth.tell(data);
      if (data.count !== undefined) this.blocks = data.count ? 0 : NaN;
    };
  }

  process(_inputs: unknown, outputs: Float32Array[][], params: MotionParams): boolean {
    const [left, right] = outputs[0]!;
    if (!left || !right) return true;
    const { motion } = this;
    motion.joint = params.joint[0]!;
    motion.past = params.past[0]!;
    motion.speed = params.speed[0]!;
    motion.accel = params.accel[0]!;
    motion.effort = params.effort[0]!;
    motion.run = params.run[0]!;
    motion.lamps = params.lamps[0]!;
    motion.stood = params.stood[0]!;
    motion.overcast = params.overcast[0]!;
    motion.rain = params.rain[0]!;
    motion.wet = params.wet[0]!;
    motion.doors = params.doors[0]!;
    this.synth.render(motion, left, right);
    if (++this.blocks === this.step) {
      this.blocks = 0;
      this.port.postMessage((this.step * BLOCK) / sampleRate);
    }
    return true;
  }
}

registerProcessor('window-seat-train', TrainProcessor);
