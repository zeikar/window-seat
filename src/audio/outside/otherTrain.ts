import { BOGIE_AXLE_SPACING, BOGIE_CENTRE_SPACING, OTHER_TRAIN_CAR_M, OTHER_TRAIN_COUPLING_M, OTHER_TRAIN_M, RAIL_JOINT_SPACING, SOUND_SYNC, STATION_DEPART_ACCEL } from '../../config';
import { otherSeed, valueNoise1D } from '../../sim/random';
import { meetingFront, type Meeting } from '../../world/meetings';
import { approach, BandPass, Noise, noiseGain, runningGain, smoothstep, Softener } from '../dsp';
import { InverterDrive } from '../inverter';
import type { JointFollower } from '../joints';
import { AxleVoice } from '../knocks';
import type { Motion } from '../motion';
import { createPlace, Moving, placeAt } from '../place';
import { Hiss } from '../rolling';
import { BLOCK } from '../TrainSynth';
import { KEEPS_UP, OTHER_TRAIN, SOUND_MPS } from './tone';

/** The train met at a station, and where that station has us stop (m along the line). */
export interface MetTrain extends Meeting {
  readonly stop: number;
}

/** The middles of its bogies behind its front (m). */
const BOGIES: readonly number[] = [0, 1].flatMap((car) =>
  [-1, 1].map((bogie) => car * (OTHER_TRAIN_CAR_M + OTHER_TRAIN_COUPLING_M) + (OTHER_TRAIN_CAR_M + bogie * BOGIE_CENTRE_SPACING) / 2),
);
/** Its axles, front to rear. */
const AXLES = BOGIES.flatMap((bogie) => [-1, 1].map((axle) => ({ behind: bogie + (axle * BOGIE_AXLE_SPACING) / 2, second: axle > 0, loss: 0 })));
/** The bogies that pull and brake: one under each car, next to the coupling. */
const DRIVEN = [1, 2] as const;

const { rush: RUSH, hum: HUM, rub: RUB, sigh: SIGH, thump: THUMP } = OTHER_TRAIN;
/** Half the time over which the speed is read off the timetable (s). */
const A_MOMENT = 1e-3;

/** How fast it runs `stood` seconds after we stopped (m/s): the timetable's own pace. */
export const meetingSpeed = (met: Meeting, stood: number): number => (meetingFront(met, stood - A_MOMENT) - meetingFront(met, stood + A_MOMENT)) / (2 * A_MOMENT);

/**
 * How long we have stood, block by block. The page tells it with every frame, for a moment ahead, and it runs on
 * from there while we stand; what each frame puts right is taken up little by little, as in OutsideSynth.
 */
class Standing {
  /** s, as heard. */
  time = 0;
  private told = NaN;
  private now = 0;
  private alone = 0;

  follow(stood: number, runs: boolean, dt: number): void {
    if (stood !== this.told) {
      this.told = stood;
      this.now = stood;
      this.alone = 0;
    } else if (runs && this.alone < SOUND_SYNC.holdS) {
      this.now += dt;
      this.alone += dt;
    } else runs = false;
    if (runs) this.time += dt;
    const off = this.now - this.time;
    if (Math.abs(off) < KEEPS_UP.jumpS) this.time += off * approach(dt, KEEPS_UP.withinS);
    else this.time = this.now;
  }
}

/**
 * The train met at a passing loop, as heard from our seat. Where it is and how fast it runs come from the same
 * timetable as the picture's (world/meetings.ts), at each block's own moment. Pure, and allocation-free once made.
 */
export class OtherTrain {
  private readonly rate: number;
  private readonly seed: number;
  private readonly standing = new Standing();
  private met: MetTrain | null = null;
  /** What takes its place once it has faded: the page may change or call off a meeting while its train is heard far off. */
  private next: MetTrain | null = null;
  private changes = false;
  private share = 1;
  /** Where its front is on the line (m), and how fast it runs (m/s), at the end of the last block. */
  front = NaN;
  speed = 0;
  /** 1 while it is let run, 0 once we have left it behind: by then it is far off. */
  private runs = 0;
  private sounded = false;

  private readonly place = createPlace();
  private readonly mono = new Float32Array(BLOCK);
  private readonly left = new Float32Array(BLOCK);
  private readonly right = new Float32Array(BLOCK);
  private readonly glass: readonly [Softener, Softener];
  private readonly noise: Noise;
  private readonly white: number;
  private readonly bogies: readonly { readonly placed: Moving; readonly bands: readonly Hiss[] }[];
  private readonly knocks: readonly { readonly placed: Moving; readonly voice: AxleVoice }[];
  /** The joint each axle struck last, by its number along the line. */
  private readonly struck = new Float64Array(AXLES.length);
  private readonly motors: readonly { readonly placed: Moving; readonly drive: InverterDrive }[];
  private readonly side: Moving;
  private readonly hum: readonly Hiss[];
  private readonly rub: readonly Hiss[];
  private readonly sigh: Hiss;
  private readonly thump: { readonly band: BandPass; readonly soft: Softener };
  private thumps = 0;

  constructor({ sampleRate, seed }: { readonly sampleRate: number; readonly seed: number }) {
    this.rate = sampleRate;
    this.seed = otherSeed(seed, 0x3b9d14c7);
    const moving = (): Moving => new Moving(sampleRate, BLOCK);
    const hisses = (bands: readonly { readonly hz: number; readonly q: number }[]): Hiss[] => bands.map(({ hz, q }) => new Hiss(hz, q, sampleRate));
    this.glass = [new Softener(OTHER_TRAIN.glass, sampleRate), new Softener(OTHER_TRAIN.glass, sampleRate)];
    this.noise = new Noise(this.seed ^ 0x1c6ef372);
    this.white = noiseGain(sampleRate);
    this.bogies = BOGIES.map(() => ({ placed: moving(), bands: hisses(RUSH.bands) }));
    this.knocks = AXLES.map((axle, i) => {
      const placed = moving();
      return { placed, voice: new AxleVoice(sampleRate, this.seed, this.noise, i, axle, placed) };
    });
    this.motors = DRIVEN.map((_, unit) => {
      const placed = moving();
      return { placed, drive: new InverterDrive(sampleRate, this.seed, unit, placed) };
    });
    this.side = moving();
    this.hum = hisses(HUM.bands);
    this.rub = hisses(RUB.hz.map((hz) => ({ hz, q: RUB.q })));
    this.sigh = new Hiss(SIGH.hz, SIGH.q, sampleRate);
    this.thump = { band: new BandPass(THUMP.hz, THUMP.q, sampleRate), soft: new Softener(THUMP.hz * 2, sampleRate) };
  }

  /** The train met at the station ahead or at hand, or null for none. */
  tell(met: MetTrain | null): void {
    this.next = met;
    this.changes = true;
    if (!this.sounded) this.change();
  }

  private change(): void {
    this.met = this.next;
    this.changes = false;
    this.front = NaN;
    this.sounded = false;
  }

  /** Adds the next BLOCK samples of it. `ours` is where our own train is, `motion` what the page last told. */
  add(left: Float32Array, right: Float32Array, ours: Pick<JointFollower, 'position' | 'speed'>, motion: Pick<Motion, 'speed' | 'accel' | 'run' | 'stood'>): void {
    const { standing } = this;
    const dt = BLOCK / this.rate;
    const stands = motion.speed === 0 && motion.accel === 0;
    standing.follow(motion.stood, stands && motion.run !== 0, dt);
    if (this.changes && this.share === 0) this.change();
    const { met } = this;
    if (met === null) return;
    const front = met.stop + meetingFront(met, standing.time);
    const from = this.front;
    // A pause leaves it as it is.
    const anew = !(Math.abs(front - from) < 1);
    if (motion.run !== 0) this.runs = anew ? Number(stands) : this.runs + (Number(stands) - this.runs) * approach(dt, OTHER_TRAIN.settles);
    this.front = front;
    const pace = meetingSpeed(met, standing.time);
    this.speed = pace * this.runs;
    const ahead = front - ours.position;
    /** The part of it nearest to us. */
    const nearest = Math.min(Math.max(0, ahead), ahead + OTHER_TRAIN_M);
    if (this.loudAt(nearest) === 0 && !this.sounded) {
      this.pass(from, front, anew, false);
      if (this.changes) this.share = 0;
      return;
    }
    this.sounded = this.loudAt(nearest) > 0;

    this.left.fill(0);
    this.right.fill(0);
    this.addRush(ahead);
    this.pass(from, front, anew, true);
    this.addKnocks(ours.position);
    this.addMotors(met, ahead, ours.speed);
    this.addSide(met, nearest);
    this.addThump(ahead);
    const [glassLeft, glassRight] = this.glass;
    const by = Math.min(Math.max(Number(!this.changes) - this.share, -dt / OTHER_TRAIN.changes), dt / OTHER_TRAIN.changes) / BLOCK;
    for (let i = 0; i < BLOCK; i++) {
      this.share += by;
      left[i]! += glassLeft.process(this.left[i]!) * this.share;
      right[i]! += glassRight.process(this.right[i]!) * this.share;
    }
    // Added up block by block it would miss its ends by a hair.
    if (this.share < 1e-6) this.share = 0;
    else if (this.share > 1 - 1e-6) this.share = 1;
  }

  /** Places something `along` the line ahead of us (m), and says how loud it is there. */
  private loudAt(along: number): number {
    const { near, out, gone } = OTHER_TRAIN;
    placeAt(along, out, this.place);
    return (near / Math.hypot(along, near)) * (1 - smoothstep(gone[0], gone[1], Math.abs(along)));
  }

  private addRush(ahead: number): void {
    const { mono, noise, speed } = this;
    const running = smoothstep(0, 1.5, speed) * runningGain(speed) ** RUSH.growth * RUSH.level;
    for (let b = 0; b < BOGIES.length; b++) {
      const { placed, bands } = this.bogies[b]!;
      const along = ahead + BOGIES[b]!;
      const drift = RUSH.drift * (2 * valueNoise1D(this.seed, 0x2a00 + b, (this.front + BOGIES[b]!) / RUSH.wave) - 1);
      mono.fill(0);
      for (let i = 0; i < bands.length; i++) bands[i]!.add(mono, noise, running * RUSH.bands[i]!.level * 10 ** (drift / 20));
      placed.to(this.place, this.loudAt(along));
      for (let i = 0; i < BLOCK; i++) placed.add(mono[i]!, this.left, this.right, i);
    }
  }

  /** Its axles go from one place to the next: each knocks once at every joint it comes over, and at none it was put past. */
  private pass(from: number, to: number, anew: boolean, heard: boolean): void {
    for (let i = 0; i < AXLES.length; i++) {
      // It runs down the line: the joint ahead of an axle is the last one below it.
      const joint = Math.ceil((to + AXLES[i]!.behind) / RAIL_JOINT_SPACING);
      const last = this.struck[i]!;
      if (anew) this.struck[i] = joint;
      if (anew || joint >= last) continue;
      this.struck[i] = joint;
      const step = from - to;
      const at = step > 0 ? Math.min(Math.max((from + AXLES[i]!.behind - joint * RAIL_JOINT_SPACING) / step, 0), 1) : 0;
      if (heard && this.speed > 0.2) this.knocks[i]!.voice.begin(joint, this.speed, Math.round(at * (BLOCK - 1)), OTHER_TRAIN.knock);
    }
  }

  private addKnocks(distance: number): void {
    for (let i = 0; i < AXLES.length; i++) {
      const { placed, voice } = this.knocks[i]!;
      placed.to(this.place, this.loudAt(this.struck[i]! * RAIL_JOINT_SPACING - distance));
      voice.add(this.left, this.right);
    }
  }

  private addMotors(met: MetTrain, ahead: number, ourSpeed: number): void {
    const { speed, runs, standing } = this;
    const { level, falls, tuned, keeps } = OTHER_TRAIN.drive;
    const pulls = met.kind === 'through' ? keeps : (meetingSpeed(met, standing.time + A_MOMENT) - meetingSpeed(met, standing.time - A_MOMENT)) / (2 * A_MOMENT) / STATION_DEPART_ACCEL;
    const effort = Math.min(Math.max(pulls, -1.5), 1.5) * runs;
    for (let unit = 0; unit < DRIVEN.length; unit++) {
      const { placed, drive } = this.motors[unit]!;
      const along = ahead + BOGIES[DRIVEN[unit]!]!;
      // It sings higher as it comes, and lower as it goes.
      const comes = ((speed + ourSpeed) * along) / Math.hypot(along, OTHER_TRAIN.out);
      placed.to(this.place, this.loudAt(along) ** falls * level);
      drive.add(this.left, this.right, (speed * tuned) / (1 - comes / SOUND_MPS), effort);
    }
  }

  /** What it makes standing, and as it comes to stand or begins to go. */
  private addSide(met: MetTrain, nearest: number): void {
    const { mono, noise, speed, standing, side } = this;
    mono.fill(0);
    for (let i = 0; i < this.hum.length; i++) this.hum[i]!.add(mono, noise, HUM.bands[i]!.level);
    const comes = met.kind === 'stops';
    const pressed = comes ? this.runs * (1 - smoothstep(RUB.below * 0.55, RUB.below * 1.3, speed)) * Math.sqrt(smoothstep(0, 1.1, speed)) : 0;
    for (const hiss of this.rub) hiss.add(mono, noise, RUB.level * pressed);
    const t = met.kind === 'through' ? -1 : standing.time - met.at - (comes ? SIGH.after : -SIGH.before);
    const breath = t > 0 && t < 12 * SIGH.decay ? (1 - Math.exp(-t / SIGH.attack)) * Math.exp(-t / SIGH.decay) : 0;
    this.sigh.add(mono, noise, SIGH.level * breath);
    side.to(this.place, this.loudAt(nearest));
    for (let i = 0; i < BLOCK; i++) side.add(mono[i]!, this.left, this.right, i);
  }

  /** The air before its front presses on our side as it comes past the window, and behind its tail lets go. */
  private addThump(ahead: number): void {
    const { band, soft } = this.thump;
    const at = (x: number): number => Math.exp(-((x / THUMP.wide) ** 2));
    const to = THUMP.level * (this.speed / 16) ** 2 * (at(ahead) + THUMP.tail * at(ahead + OTHER_TRAIN_M)) * this.white;
    const by = (to - this.thumps) / BLOCK;
    if (to < 1e-5 && this.thumps < 1e-5) return;
    for (let i = 0; i < BLOCK; i++) {
      this.thumps += by;
      const x = soft.process(band.process(this.noise.next())) * this.thumps;
      this.left[i]! += x;
      this.right[i]! += x;
    }
  }
}
