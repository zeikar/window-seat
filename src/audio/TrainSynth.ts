import { Noise } from './dsp';
import { effortAt, InverterDrive } from './inverter';
import { JointFollower } from './joints';
import { Knocks } from './knocks';
import type { Motion } from './motion';
import { ResistorDrive } from './resistor';
import { Rolling } from './rolling';
import { INVERTER, type DriveKind } from './tone';

/** Samples made at a time: a block of the audio thread's. */
export const BLOCK = 128;

export interface TrainSynthOptions {
  readonly sampleRate: number;
  /** A valid seed (sim/random.ts): the knocks' and the track's small differences come from it. */
  readonly seed: number;
  readonly drive: DriveKind;
}

/**
 * The train's own sound, from its motion alone: the knocks, the rolling, the motors and the
 * brakes. Pure (plain numbers into plain arrays, no Web Audio) and allocation-free once made, so
 * the tests hear exactly what the audio thread plays (trainWorklet.ts).
 */
export class TrainSynth {
  readonly follower = new JointFollower();
  private readonly rate: number;
  private readonly rolling: Rolling;
  private readonly knocks: Knocks;
  private readonly motors: readonly (InverterDrive | ResistorDrive)[];
  private readonly floor = new Float32Array(BLOCK);

  constructor(options: TrainSynthOptions) {
    const { sampleRate, seed, drive } = options;
    this.rate = sampleRate;
    this.rolling = new Rolling(sampleRate, seed, drive, new Noise(seed ^ 0x1f123bb5));
    this.knocks = new Knocks(sampleRate, seed, new Noise(seed ^ 0x5a17c9e3));
    this.motors =
      drive === 'inverter' ? INVERTER.cars.map((_, car) => new InverterDrive(sampleRate, seed, car)) : [new ResistorDrive(sampleRate, seed)];
  }

  /** The next BLOCK samples for both ears, `motion` being the ride's as last told. */
  render(motion: Motion, left: Float32Array, right: Float32Array): void {
    const { follower, floor } = this;
    follower.tell(motion);
    follower.advance(BLOCK / this.rate, this.onJoint);
    const { speed } = follower;
    const effort = effortAt(motion.accel);
    left.fill(0);
    floor.fill(0);
    for (const motor of this.motors) motor.add(floor, speed, effort);
    right.set(floor);
    left.set(floor);
    this.rolling.add(left, right, follower.position, speed, Math.max(0, -effort));
    this.knocks.add(left, right);
  }

  private readonly onJoint = (axle: number, joint: number, at: number): void => {
    this.knocks.strike(axle, joint, this.follower.speed, Math.round(at * (BLOCK - 1)));
  };
}
