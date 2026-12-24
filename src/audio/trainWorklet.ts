import { createMotion, type Motion } from './motion';
import type { DriveKind } from './tone';
import { TrainSynth } from './TrainSynth';

// The audio thread's side of the train: hands TrainSynth the motion the page last told, as
// AudioParams, and plays what it makes. Loaded with `?worker&url` (graph.ts), as its own file.

// The worklet's global scope, which TypeScript's DOM library leaves out.
declare const sampleRate: number;
declare const registerProcessor: (name: string, processor: unknown) => void;
declare const AudioWorkletProcessor: new () => object;

type MotionParams = Readonly<Record<keyof Motion, Float32Array>>;

class TrainProcessor extends AudioWorkletProcessor {
  static readonly parameterDescriptors = (Object.keys(createMotion()) as (keyof Motion)[]).map((name) => ({
    name,
    defaultValue: 0,
    automationRate: 'k-rate',
  }));

  private readonly motion = createMotion();
  private readonly synth: TrainSynth;

  constructor(options: { processorOptions: { seed: number; drive: DriveKind } }) {
    super();
    this.synth = new TrainSynth({ sampleRate, ...options.processorOptions });
  }

  process(_inputs: unknown, outputs: Float32Array[][], params: MotionParams): boolean {
    const [left, right] = outputs[0]!;
    if (!left || !right) return true;
    const { motion } = this;
    motion.joint = params.joint[0]!;
    motion.past = params.past[0]!;
    motion.speed = params.speed[0]!;
    motion.accel = params.accel[0]!;
    motion.run = params.run[0]!;
    this.synth.render(motion, left, right);
    return true;
  }
}

registerProcessor('window-seat-train', TrainProcessor);
