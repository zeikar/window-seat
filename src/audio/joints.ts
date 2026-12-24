import { RAIL_JOINT_SPACING, SOUND_SYNC } from '../config';
import { createMotion, type Motion } from './motion';
import { AXLES } from './train';

/** Told of an axle (of AXLES) crossing a rail joint, at a share (0–1) of the time being stepped over. */
export type OnJoint = (axle: number, joint: number, at: number) => void;

/**
 * Follows the train along the line between the moments the picture tells (motion.ts), and finds
 * every crossing of the train's axles (train.ts) over a joint, once: for the carriage's own, the same
 * crossings it bumps to (sim/sway.ts). Pure, and it allocates nothing.
 *
 * Each axle remembers the last joint it knocked at. So a correction that takes the train back a
 * little knocks nothing twice, and one that takes it past a joint knocks at once, a hair late; a
 * long step forward (the audio had stalled, or the ride jumped) drops what it passes, never a burst.
 */
export class JointFollower {
  /** Distance of the seat (m). */
  position = 0;
  speed = 0;
  accel = 0;

  private readonly passed = new Float64Array(AXLES.length);
  private readonly told: Motion = { ...createMotion(), joint: NaN };
  /** Time rolled on since the motion was last told (s). */
  private alone = 0;
  private primed = false;

  /** The motion as last told, at this very moment. The same one again says nothing new. */
  tell(motion: Motion): void {
    const told = this.told;
    if (
      motion.joint === told.joint &&
      motion.past === told.past &&
      motion.speed === told.speed &&
      motion.accel === told.accel &&
      motion.effort === told.effort &&
      motion.run === told.run
    ) {
      return;
    }
    told.joint = motion.joint;
    told.past = motion.past;
    told.speed = motion.speed;
    told.accel = motion.accel;
    told.effort = motion.effort;
    told.run = motion.run;
    const position = motion.joint * RAIL_JOINT_SPACING + motion.past;
    // A pause may take back a moment that already sounded: the bump is still to come, and so is
    // its knock.
    const step = position - this.position;
    const anew = !this.primed || motion.run === 0 || step < -SOUND_SYNC.jumpM || step > this.speed * SOUND_SYNC.lateS;
    this.position = position;
    this.speed = motion.speed;
    this.accel = motion.accel;
    this.alone = 0;
    this.primed = true;
    if (anew) for (let i = 0; i < this.passed.length; i++) this.passed[i] = this.jointBehind(i);
  }

  /** Whether the train moves on. */
  get rolling(): boolean {
    return this.told.run !== 0 && (this.speed > 0 || this.accel > 0) && this.alone < SOUND_SYNC.holdS;
  }

  /** Rolls on by `dt` seconds, telling every joint crossed. */
  advance(dt: number, onJoint: OnJoint): void {
    if (!this.rolling) return;
    this.alone += dt;
    const t = this.accel < 0 ? Math.min(dt, this.speed / -this.accel) : dt;
    const from = this.position;
    const step = this.speed * t + 0.5 * this.accel * t * t;
    this.position = from + step;
    this.speed = Math.max(0, this.speed + this.accel * t);
    for (let i = 0; i < this.passed.length; i++) {
      const joint = this.jointBehind(i);
      const last = this.passed[i]!;
      if (joint <= last) continue;
      this.passed[i] = joint;
      const left = joint * RAIL_JOINT_SPACING - (from + AXLES[i]!.offset);
      onJoint(i, joint, step > 0 ? Math.min(Math.max(left / step, 0), 1) : 0);
    }
  }

  private jointBehind(axle: number): number {
    return Math.floor((this.position + AXLES[axle]!.offset) / RAIL_JOINT_SPACING);
  }
}
