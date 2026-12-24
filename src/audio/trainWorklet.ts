import { SOUND_UNSEEN_STEP_S } from '../config';
import { createTold, type Told } from './motion';
import { OtherTrain } from './outside/otherTrain';
import { OutsideSynth, type Word } from './outside/OutsideSynth';
import { BLOCK, TrainSynth } from './TrainSynth';

// The audio thread's side of the train and of what it passes: hands TrainSynth the motion the page last told, as
// AudioParams, lets OutsideSynth add the world outside, and plays what they make. Loaded with `?worker&url` (graph.ts), as its own file.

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
  private readonly synth: TrainSynth;
  private readonly outside: OutsideSynth;
  private readonly other: OtherTrain;
  /** The blocks to a step of the page's time, and those of the step under way; NaN while the page keeps its own. */
  private readonly step = Math.max(1, Math.round((SOUND_UNSEEN_STEP_S * sampleRate) / BLOCK));
  private blocks = NaN;

  constructor(options: { processorOptions: { seed: number } }) {
    super();
    this.synth = new TrainSynth({ sampleRate, ...options.processorOptions });
    this.outside = new OutsideSynth({ sampleRate, ...options.processorOptions });
    this.other = new OtherTrain({ sampleRate, ...options.processorOptions });
    this.port.onmessage = ({ data }: MessageEvent<Word>) => {
      this.outside.tell(data);
      if (data.scenery) this.synth.follower.strikes = data.scenery.strikes;
      if (data.meeting !== undefined) this.other.tell(data.meeting);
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
    motion.stood = params.stood[0]!;
    motion.overcast = params.overcast[0]!;
    motion.rain = params.rain[0]!;
    motion.wet = params.wet[0]!;
    motion.doors = params.doors[0]!;
    this.synth.render(motion, left, right, motion.wet);
    this.outside.render(this.synth.follower, params.lamps[0]!, left, right, motion);
    this.other.add(left, right, this.synth.follower, motion);
    if (++this.blocks === this.step) {
      this.blocks = 0;
      this.port.postMessage((this.step * BLOCK) / sampleRate);
    }
    return true;
  }
}

registerProcessor('window-seat-train', TrainProcessor);
