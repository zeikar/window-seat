import { RAIL_JOINT_SPACING, SOUND_SYNC, STATION_DEPART_ACCEL } from '../config';
import { smoothstep } from './dsp';
import { DRIVE } from './tone';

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
  readonly targetSpeed: number;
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
  /** How hard the motors work: 1 the ride's own departure, −1 as hard a braking, 0 coasting. */
  effort: number;
  /** 1 while time passes; 0 holds the train where it is (paused). */
  run: number;
  /** The time the crossings' lamps keep (s), within their period; as it was while there is none about. */
  lamps: number;
  /** How long the ride has stood at the station it is at, or was at last (s): the train met there goes by it. */
  stood: number;
}

/** All the audio thread is told each frame: the train's motion, the weather it runs through and its doors. */
export interface Told extends Motion {
  /** The weather the picture shows (sim/Weather.ts), each 0 to 1. */
  overcast: number;
  rain: number;
  wet: number;
  /** How far the doors stand open: 0 shut, 1 wide open. */
  doors: number;
}

export function createTold(): Told {
  return { ...createMotion(), overcast: 0, rain: 0, wet: 0, doors: 0 };
}

export function createMotion(): Motion {
  return { joint: 0, past: 0, speed: 0, accel: 0, effort: 0, run: 0, lamps: 0, stood: 0 };
}

/**
 * How hard the motors work at this moment. The ride's acceleration has corners: it is whole until the
 * very moment the speed is reached. A driver eases off before that, and so does the sound; it needs the
 * time left for it, which only the ride knows. The current's own slowness is the drive's (inverter.ts).
 */
export function effortOf(ride: SoundingRide): number {
  const { acceleration } = ride;
  const effort = Math.min(Math.max(acceleration / STATION_DEPART_ACCEL, -1.5), 1.5);
  if (acceleration <= 0) return effort;
  const left = Math.max(0, ride.targetSpeed - ride.speed) / acceleration;
  return effort * smoothstep(DRIVE.easesOff[1], DRIVE.easesOff[0], left);
}

/** Where the ride will be `ahead` seconds on, at the acceleration it has now, into `target`. */
export function predictMotion(ride: SoundingRide, ahead: number, target: Motion): Motion {
  const { speed, acceleration } = ride;
  // A braking train stops; it does not come back.
  const t = acceleration < 0 ? Math.min(ahead, speed / -acceleration) : ahead;
  setDistance(target, ride.distance + speed * t + 0.5 * acceleration * t * t);
  target.speed = Math.max(0, speed + acceleration * t);
  target.accel = acceleration;
  target.effort = effortOf(ride);
  target.run = 1;
  return target;
}

/** How long the ride will have stood `ahead` seconds on, `stood` being how long it has: that counts on only while it stands. */
export function predictStood(ride: SoundingRide, stood: number, ahead: number): number {
  return stood + (ride.speed === 0 && ride.acceleration === 0 ? ahead : 0);
}

/** The ride standing still in time, paused, where it is. */
export function holdMotion(ride: SoundingRide, target: Motion): Motion {
  setDistance(target, ride.distance);
  target.speed = ride.speed;
  target.accel = ride.acceleration;
  target.effort = effortOf(ride);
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
