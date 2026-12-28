import { CarBody } from './body';
import { Noise } from './dsp';
import { InverterDrive } from './inverter';
import { JointFollower } from './joints';
import { Knocks } from './knocks';
import type { Motion } from './motion';
import { Rolling } from './rolling';
import { otherSeed } from '../sim/random';
import type { Strike } from '../world/loop';
import { DRIVE, TURNOUT, WET } from './tone';

/** Samples made at a time: a block of the audio thread's. */
export const BLOCK = 128;

export interface TrainSynthOptions {
  readonly sampleRate: number;
  /** A valid seed (sim/random.ts): the knocks' and the track's small differences come from it. */
  readonly seed: number;
}

/**
 * The train's own sound, from its motion alone: the knocks, the rolling, the motors, the
 * brakes and the body. Pure (plain numbers into plain arrays, no Web Audio) and allocation-free once made, so
 * the tests hear exactly what the audio thread plays (trainWorklet.ts).
 */
export class TrainSynth {
  readonly follower = new JointFollower();
  private readonly rate: number;
  private readonly rolling: Rolling;
  private readonly knocks: Knocks;
  /** The turnouts' own, so that no joint near one is cut short by it, nor cuts it. */
  private readonly turnouts: Knocks;
  private readonly body: CarBody;
  private readonly motors: readonly InverterDrive[];
  /** How loud the rail's blows are, against a dry one's (1). */
  private dry = 1;

  constructor(options: TrainSynthOptions) {
    const { sampleRate, seed } = options;
    this.rate = sampleRate;
    this.rolling = new Rolling(sampleRate, seed, new Noise(seed ^ 0x1f123bb5));
    this.knocks = new Knocks(sampleRate, seed, new Noise(seed ^ 0x5a17c9e3));
    this.turnouts = new Knocks(sampleRate, otherSeed(seed, 0x2e1b2138), new Noise(seed ^ 0x51ed270b));
    this.body = new CarBody(sampleRate, seed, new Noise(seed ^ 0x3c6ef372));
    this.motors = DRIVE.units.map((_, unit) => new InverterDrive(sampleRate, seed, unit));
  }

  /** The next BLOCK samples for both ears, `motion` being the ride's as last told, and `wet` how wet the rail is (0–1). */
  render(motion: Motion, left: Float32Array, right: Float32Array, wet = 0): void {
    const { follower } = this;
    this.dry = 1 - (1 - WET.knocks) * wet;
    this.body.creaking = 1 - (1 - WET.creak) * wet;
    follower.tell(motion);
    follower.advance(BLOCK / this.rate, this.onJoint, this.onStrike);
    const { speed } = follower;
    const { effort } = motion;
    left.fill(0);
    right.fill(0);
    for (const motor of this.motors) motor.add(left, right, speed, effort);
    this.rolling.add(left, right, follower.position, speed, Math.max(0, -effort));
    this.knocks.add(left, right);
    this.turnouts.add(left, right);
    this.body.add(left, right, follower.position, speed);
  }

  private readonly onJoint = (axle: number, joint: number, at: number): void => {
    const wait = Math.round(at * (BLOCK - 1));
    this.knocks.strike(axle, joint, this.follower.speed, wait, undefined, this.dry);
    this.body.strike(axle, joint, this.follower.speed, wait);
  };

  private readonly onStrike = (axle: number, { kind, at }: Strike, when: number): void => {
    this.turnouts.strike(axle, Math.round(at), this.follower.speed, Math.round(when * (BLOCK - 1)), TURNOUT[kind], this.dry);
  };
}
