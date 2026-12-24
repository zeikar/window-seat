import { RAIL_JOINT_SPACING, SOUND_SYNC } from '../config';

// Where the train is on the audio clock (pure). The picture moves by frames, the sound by its own
// clock, on its own thread. Each frame says where the train will be a short moment ahead and how
// it moves there; from that the audio thread rolls on by itself and finds the rail joints to the
// sample (joints.ts). So a knock never waits for a frame, and no knock lies scheduled that a
// change of speed or a pause would have to call back.

/** The parts of the ride (sim/Ride.ts) the sound follows. */
export interface SoundingRide {
  readonly distance: number;
  readonly speed: number;
  readonly acceleration: number;
}

/**
 * The train at one moment of the audio clock. The distance is split at the last rail joint, so
 * that it stays exact in an AudioParam's 32 bits however far the ride has come.
 */
export interface Motion {
  /** The rail joints behind the seat. */
  joint: number;
  /** Distance past the last of them (m), in [0, RAIL_JOINT_SPACING). */
  past: number;
  /** m/s, never negative. */
  speed: number;
  /** m/s². */
  accel: number;
  /** 1 while time passes; 0 holds the train where it is (paused). */
  run: number;
}

export function createMotion(): Motion {
  return { joint: 0, past: 0, speed: 0, accel: 0, run: 0 };
}

/** Where the ride will be `ahead` seconds on, at the acceleration it has now, into `target`. */
export function predictMotion(ride: SoundingRide, ahead: number, target: Motion): Motion {
  const { speed, acceleration } = ride;
  // A braking train stops; it does not come back.
  const t = acceleration < 0 ? Math.min(ahead, speed / -acceleration) : ahead;
  setDistance(target, ride.distance + speed * t + 0.5 * acceleration * t * t);
  target.speed = Math.max(0, speed + acceleration * t);
  target.accel = acceleration;
  target.run = 1;
  return target;
}

/** The ride standing still in time, paused, where it is. */
export function holdMotion(ride: SoundingRide, target: Motion): Motion {
  setDistance(target, ride.distance);
  target.speed = ride.speed;
  target.accel = ride.acceleration;
  target.run = 0;
  return target;
}

function setDistance(target: Motion, distance: number): void {
  target.joint = Math.floor(distance / RAIL_JOINT_SPACING);
  target.past = distance - target.joint * RAIL_JOINT_SPACING;
}

/**
 * Keeps the ride's time on the audio clock. A frame's time and the audio clock both jitter (the
 * latter moves by whole buffers), so their difference is followed slowly; a stall, over which the
 * ride's time did not pass, sets it level at once.
 */
export class RideClock {
  private rideTime = 0;
  private offset = 0;
  private level = false;
  private latency = 0;

  /**
   * A frame that moved the ride on by `dt`, drawn when the audio clock says `now` and the device
   * plays it `latency` later (s). Returns the moment of the audio clock the ride is at.
   */
  frame(now: number, dt: number, latency = 0): number {
    this.rideTime += dt;
    const measured = now - this.rideTime;
    const late = Math.min(Math.max(Number.isFinite(latency) ? latency : 0, 0), SOUND_SYNC.latencyMaxS);
    if (!this.level || Math.abs(measured - this.offset) > SOUND_SYNC.resyncS) {
      this.offset = measured;
      this.latency = late;
      this.level = true;
    } else {
      this.offset += (measured - this.offset) * SOUND_SYNC.follow;
      this.latency += (late - this.latency) * SOUND_SYNC.follow;
    }
    return this.rideTime + this.offset;
  }

  /** The device's delay as followed (s): what is heard was played this long ago. */
  get heardAfter(): number {
    return this.latency;
  }

  /** After a pause: the next frame sets the clocks level. */
  reset(): void {
    this.level = false;
  }
}
