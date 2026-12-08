import { CRUISE_SPEED, SPEED_EASING_RATE } from '../config';

export interface RideOptions {
  /** Starting distance along the line (m). Defaults to 0. */
  distance?: number;
  /** Target speed (m/s). Defaults to the cruise speed. */
  targetSpeed?: number;
  /** Starting speed (m/s). Defaults to the target speed, so the ride starts already moving. */
  speed?: number;
  /** Easing rate towards the target speed (1/s). */
  easingRate?: number;
}

/**
 * The ride simulation: distance along the line (float64), current and target speed, and a
 * paused flag. `update(dt)` is deterministic and reads no clock, so it is tested by feeding
 * dt values. Phase 1 has only the running state.
 *
 * Speed eases towards the target exponentially, integrated in closed form rather than by an
 * Euler step: v(t) = vT + (v0 - vT)·e^(-kt), and the distance gained over dt is the exact
 * integral of v. Splitting a time interval into more, smaller steps therefore gives the same
 * speed and distance up to rounding, at any refresh rate and even mid-ease, and the speed
 * never overshoots its target.
 */
export class Ride {
  /** Distance travelled along the line (m). */
  distance: number;
  /** Current speed (m/s). */
  speed: number;
  private target: number;
  private readonly rate: number;
  private isPaused = false;

  constructor(options: RideOptions = {}) {
    this.target = Math.max(0, options.targetSpeed ?? CRUISE_SPEED);
    this.speed = Math.max(0, options.speed ?? this.target);
    this.distance = options.distance ?? 0;
    this.rate = Math.max(0, options.easingRate ?? SPEED_EASING_RATE);
  }

  get targetSpeed(): number {
    return this.target;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  /** Sets the speed to ease towards (m/s); negative values clamp to 0. */
  setTargetSpeed(speed: number): void {
    if (Number.isFinite(speed)) this.target = Math.max(0, speed);
  }

  /** Freezes the ride: distance and speed hold until `resume`. */
  pause(): void {
    this.isPaused = true;
  }

  resume(): void {
    this.isPaused = false;
  }

  /** Advances the ride by `dt` seconds. Non-finite or non-positive dt is ignored. */
  update(dt: number): void {
    if (this.isPaused || !Number.isFinite(dt) || dt <= 0) return;
    const delta = this.speed - this.target;
    const decay = Math.exp(-this.rate * dt);
    // ∫₀^dt (vT + Δ·e^(-k·t)) dt = vT·dt + Δ·(1 - e^(-k·dt)) / k
    const eased = this.rate > 0 ? (delta * -Math.expm1(-this.rate * dt)) / this.rate : delta * dt;
    this.distance += this.target * dt + eased;
    this.speed = this.target + delta * decay;
  }
}
