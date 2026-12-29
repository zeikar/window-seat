import {
  CRUISE_SPEED,
  SPEED_EASING_RATE,
  STATION_BRAKE_DECEL,
  STATION_BRAKE_DECEL_MAX,
  STATION_DEPART_ACCEL,
  STATION_DWELL_S,
  OPENING_DWELL_S,
  WINDOW_HALF_WIDTH_M,
} from '../config';

/** The ride's states (PLAN §4): RUNNING → BRAKING → STOPPED → DEPARTING → RUNNING. */
export const RIDE_STATES = ['RUNNING', 'BRAKING', 'STOPPED', 'DEPARTING'] as const;
export type RideState = (typeof RIDE_STATES)[number];

/** A station to stop at, in world distances (m): the platform's ends and its stop point. */
export interface StopTarget {
  readonly start: number;
  readonly end: number;
  /** Where the window's centre stops: the platform's middle. */
  readonly stop: number;
}

/**
 * The first station whose stop point lies strictly beyond `after` (m), or null for none. It
 * must be pure (the same answer for the same `after`, in any order): world/line.ts's
 * `nextStop(seed, after)` is one.
 */
export type StopLookup = (after: number) => StopTarget | null;

export interface RideOptions {
  /** Starting distance along the line (m). Defaults to 0; ignored with {@link startAt}. */
  distance?: number;
  /** Target speed (m/s). Defaults to the cruise speed. */
  targetSpeed?: number;
  /**
   * Starting speed (m/s). Without it the ride starts under way, as one at the target speed would be there: at that
   * speed, or, near a station, already braking for it or still drawing away from it.
   */
  speed?: number;
  /** Easing rate towards the target speed (1/s). */
  easingRate?: number;
  /** Where the stations are. Without it the ride never stops (it only runs). */
  stops?: StopLookup;
  /** Comfortable braking deceleration (m/s²); braking begins at its braking distance. */
  brakeDecel?: number;
  /** Strongest braking deceleration (m/s²); a stop that needs more is run through. */
  maxBrakeDecel?: number;
  /** How long the train stands at a stop (s). */
  dwell?: number;
  /** How long it stands at `startAt` before it departs (s). */
  startDwell?: number;
  /** Acceleration away from a stop up to the target speed (m/s²). */
  departAccel?: number;
  /** Half the window's span along the line (m), which must stop inside the platform. */
  windowHalfWidth?: number;
  /**
   * Start standing at this station (PLAN §4): at its stop point, at rest, STOPPED for
   * `startDwell`, then departing as from any stop. Overrides `distance` and `speed`.
   */
  startAt?: StopTarget;
}

/** Most state phases one update may pass through; each but a run-through consumes time. */
const MAX_PHASES = 16;
/** Bisection steps that find, within a step, where braking must begin (2^-60 of a step). */
const BISECTION_STEPS = 60;

/**
 * The ride simulation: distance along the line (float64), current and target speed, the ride
 * state with its stop planner, and a paused flag. `update(dt)` is deterministic and reads no
 * clock, so it is tested by feeding dt values; it allocates nothing.
 *
 * RUNNING: speed eases towards the target exponentially, integrated in closed form rather than
 * by an Euler step: v(t) = vT + (v0 - vT)·e^(-kt), and the distance gained over dt is the exact
 * integral of v. Splitting a time interval into more, smaller steps therefore gives the same
 * speed and distance up to rounding, at any refresh rate and even mid-ease, and the speed
 * never overshoots its target.
 *
 * BRAKING begins at the exact moment, found within the step, when the distance left to the
 * planned stop point equals the braking distance v²/(2a) at the comfortable deceleration. The
 * deceleration is then fixed so the train stops exactly there (v²/2s: the comfortable one
 * unless the ride was put inside the braking distance at speed), and the distance follows the remaining
 * distance in closed form, stop − v²/(2a), reaching the stop point exactly. So the stop
 * position does not depend on the frame rate. If even the strongest deceleration cannot stop
 * the train with the whole window inside the platform, the train runs through and plans the
 * next station; if it can stop inside the platform only beyond the middle, it stops there.
 *
 * STOPPED holds for the dwell; DEPARTING accelerates at a constant rate up to the target speed
 * (closed form too), then the ride is RUNNING again. A target speed set while braking or stopped
 * is the one the train departs towards. Pause holds everything, the dwell included.
 */
export class Ride {
  /** Distance travelled along the line (m). */
  distance: number;
  /** Current speed (m/s). */
  speed: number;
  private target: number;
  private readonly rate: number;
  private isPaused = false;

  private readonly stops: StopLookup | null;
  private readonly brakeDecel: number;
  private readonly maxBrakeDecel: number;
  private readonly dwellTime: number;
  private readonly departAccel: number;
  private readonly halfWindow: number;

  private rideState: RideState = 'RUNNING';
  /** The station the planner is heading for, once looked up. */
  private plan: StopTarget | null = null;
  private planned = false;
  /** While braking: where the train stops (m) and the fixed deceleration that gets it there (m/s²). */
  private brakeTo = 0;
  private decel = 0;
  /** Dwell time left while stopped (s). */
  private dwellLeft = 0;
  /** Where it stands or last stood (m), null before its first stop, and for how long it did (s). */
  private stoodAtNow: number | null = null;
  private stoodNow = 0;
  /** Scratch output of {@link probe}: distance and speed a time ahead, without allocating. */
  private probeDistance = 0;
  private probeSpeed = 0;

  constructor(options: RideOptions = {}) {
    this.target = Math.max(0, options.targetSpeed ?? CRUISE_SPEED);
    this.speed = Math.max(0, options.speed ?? this.target);
    this.distance = options.distance ?? 0;
    this.rate = Math.max(0, options.easingRate ?? SPEED_EASING_RATE);
    this.stops = options.stops ?? null;
    this.brakeDecel = positive(options.brakeDecel, STATION_BRAKE_DECEL);
    this.maxBrakeDecel = Math.max(this.brakeDecel, positive(options.maxBrakeDecel, STATION_BRAKE_DECEL_MAX));
    this.dwellTime = Math.max(0, options.dwell ?? STATION_DWELL_S);
    this.departAccel = positive(options.departAccel, STATION_DEPART_ACCEL);
    this.halfWindow = Math.max(0, options.windowHalfWidth ?? WINDOW_HALF_WIDTH_M);
    const start = options.startAt;
    if (start) {
      this.distance = start.stop;
      this.speed = 0;
      this.rideState = 'STOPPED';
      this.dwellLeft = Math.max(0, options.startDwell ?? OPENING_DWELL_S);
      this.plan = start;
      this.planned = true;
      this.stoodAtNow = start.stop;
    } else if (options.speed === undefined && this.stops) this.beginUnderWay(this.stops);
  }

  get targetSpeed(): number {
    return this.target;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  /** The ride state (read-only; it changes only in {@link update} and {@link resetStops}). */
  get state(): RideState {
    return this.rideState;
  }

  /**
   * The station the planner is heading for (or standing at), or null when there is none or it
   * has not been looked up yet (the first update looks it up).
   */
  get plannedStop(): StopTarget | null {
    return this.plan;
  }

  /** Dwell time left while STOPPED (s); 0 in any other state. */
  get dwellRemaining(): number {
    return this.rideState === 'STOPPED' ? this.dwellLeft : 0;
  }

  /** Where it stands or last stood (m along the line): null before its first stop and after a jump along the line. */
  get stoodAt(): number | null {
    return this.stoodAtNow;
  }

  /** How long it has stood there (s): the whole of its dwell once it has left. */
  get stood(): number {
    return this.stoodNow;
  }

  /**
   * The acceleration at this moment (m/s²): positive while the motors pull, negative while the
   * train brakes, 0 at a steady speed, standing, or paused.
   */
  get acceleration(): number {
    if (this.isPaused) return 0;
    switch (this.rideState) {
      case 'RUNNING':
        return this.rate * (this.target - this.speed);
      case 'DEPARTING':
        return this.speed < this.target ? this.departAccel : 0;
      case 'BRAKING':
        return -this.decel;
      case 'STOPPED':
        return 0;
    }
  }

  /**
   * Sets the speed to ease towards (m/s); negative values clamp to 0. While braking or stopped
   * it is the speed the train departs towards.
   */
  setTargetSpeed(speed: number): void {
    if (Number.isFinite(speed)) this.target = Math.max(0, speed);
  }

  /** Freezes the ride: distance, speed, state and dwell hold until `resume`. */
  pause(): void {
    this.isPaused = true;
  }

  resume(): void {
    this.isPaused = false;
  }

  /**
   * Forget the stop plan after the distance was moved from outside (a jump along the line):
   * the next update plans the first stop beyond the new distance. A train braking or stopped
   * departs again (or runs on, when already at its target speed).
   */
  resetStops(): void {
    this.plan = null;
    this.planned = false;
    this.dwellLeft = 0;
    this.stoodAtNow = null;
    this.stoodNow = 0;
    if (this.rideState !== 'RUNNING') this.rideState = this.speed < this.target ? 'DEPARTING' : 'RUNNING';
  }

  /**
   * Advances the ride by `dt` seconds. Non-finite or non-positive dt is ignored. dt is
   * expected to be at most MAX_DT_S (the frame clock's cap); a longer dt is still integrated
   * exactly, through at most MAX_PHASES state phases.
   */
  update(dt: number): void {
    if (this.isPaused || !Number.isFinite(dt) || dt <= 0) return;
    let left = dt;
    for (let i = 0; i < MAX_PHASES && left > 0; i++) {
      switch (this.rideState) {
        case 'RUNNING':
        case 'DEPARTING':
          left = this.move(left);
          break;
        case 'BRAKING':
          left = this.brake(left);
          break;
        case 'STOPPED':
          left = this.dwell(left);
          break;
      }
    }
    // Reached only when the phases ran out with time left: a lookup that keeps returning
    // stations the train must run through, or a single dt long enough to span several stops.
    // The rest of the step then runs on without stopping.
    if (left > 0 && (this.rideState === 'RUNNING' || this.rideState === 'DEPARTING')) {
      this.probe(left);
      this.distance = this.probeDistance;
      this.speed = this.probeSpeed;
    }
  }

  /**
   * Take up the speed and the state a ride at its target speed has here. Stations lie farther apart than a train
   * needs to get away, so the last one it can still be drawing away from is the only one so near.
   */
  private beginUnderWay(stops: StopLookup): void {
    const { target, distance } = this;
    const last = stops(distance - (target * target) / (2 * this.departAccel));
    if (last !== null && last.stop <= distance) {
      this.speed = Math.min(target, Math.sqrt(2 * this.departAccel * (distance - last.stop)));
      this.rideState = 'DEPARTING';
      // It has stood there for the whole of a stop: what the train met there does goes by it.
      this.stoodAtNow = last.stop;
      this.stoodNow = this.dwellTime;
    }
    const plan = this.currentPlan();
    if (plan === null) return;
    const slowed = Math.sqrt(2 * this.brakeDecel * (plan.stop - distance));
    if (slowed >= this.speed) return;
    this.speed = slowed;
    this.brakeTo = plan.stop;
    this.decel = this.brakeDecel;
    this.rideState = 'BRAKING';
  }

  /** RUNNING or DEPARTING for up to `h` seconds, braking where the plan says; returns the time left. */
  private move(h: number): number {
    let step = h;
    let reachesTarget = false;
    if (this.rideState === 'DEPARTING') {
      if (this.speed >= this.target) {
        this.rideState = 'RUNNING';
        return h;
      }
      const toTarget = (this.target - this.speed) / this.departAccel;
      if (toTarget <= h) {
        step = toTarget;
        reachesTarget = true;
      }
    }
    const plan = this.currentPlan();
    if (plan !== null && this.gap(plan, step) <= 0) {
      // Braking must begin within this step: find when, to well below a nanosecond.
      let tau = 0;
      if (this.gap(plan, 0) > 0) {
        let lo = 0;
        let hi = step;
        for (let i = 0; i < BISECTION_STEPS && hi - lo > 0; i++) {
          const mid = (lo + hi) / 2;
          if (mid <= lo || mid >= hi) break;
          if (this.gap(plan, mid) > 0) lo = mid;
          else hi = mid;
        }
        tau = hi;
      }
      this.advance(tau);
      this.beginBraking(plan);
      return h - tau;
    }
    this.advance(step);
    if (reachesTarget) {
      this.speed = this.target;
      this.rideState = 'RUNNING';
    }
    return h - step;
  }

  /** BRAKING for up to `h` seconds; returns the time left after stopping, if it stops. */
  private brake(h: number): number {
    const toStop = this.speed / this.decel;
    if (h >= toStop) {
      this.distance = this.brakeTo;
      this.speed = 0;
      this.rideState = 'STOPPED';
      this.dwellLeft = this.dwellTime;
      this.stoodAtNow = this.brakeTo;
      this.stoodNow = 0;
      return h - toStop;
    }
    this.speed -= this.decel * h;
    // Follow the remaining distance: at speed v the train is v²/(2a) short of its stop.
    this.distance = Math.max(this.distance, this.brakeTo - (this.speed * this.speed) / (2 * this.decel));
    return 0;
  }

  /** STOPPED for up to `h` seconds; returns the time left after the dwell ends, if it ends. */
  private dwell(h: number): number {
    if (h < this.dwellLeft) {
      this.dwellLeft -= h;
      this.stoodNow += h;
      return 0;
    }
    const left = h - this.dwellLeft;
    this.stoodNow += this.dwellLeft;
    this.dwellLeft = 0;
    this.rideState = 'DEPARTING';
    // The next station is the first whose stop lies beyond this one.
    this.plan = this.stops ? this.stops(this.distance) : null;
    this.planned = true;
    return left;
  }

  /**
   * Braking begins now, for `plan`: stop at its stop point if the strongest deceleration allows,
   * or further on with the strongest deceleration while the whole window still fits the
   * platform, or else run through and plan the next station.
   */
  private beginBraking(plan: StopTarget): void {
    const v = this.speed;
    const shortest = this.distance + (v * v) / (2 * this.maxBrakeDecel);
    const at = Math.max(plan.stop, shortest);
    if (v > 0 && at > this.distance && at + this.halfWindow <= plan.end && at - this.halfWindow >= plan.start) {
      this.brakeTo = at;
      this.decel = (v * v) / (2 * (at - this.distance));
      this.rideState = 'BRAKING';
      return;
    }
    this.plan = this.stops ? this.stops(plan.stop) : null;
  }

  /** The station ahead, looked up on first use and again if the train is already past it. */
  private currentPlan(): StopTarget | null {
    if (!this.planned || (this.plan !== null && this.plan.stop <= this.distance)) {
      this.plan = this.stops ? this.stops(this.distance) : null;
      this.planned = true;
    }
    return this.plan;
  }

  /**
   * How far beyond the comfortable braking distance the plan's stop point lies, `t` seconds
   * into the current motion: braking begins where this reaches 0.
   */
  private gap(plan: StopTarget, t: number): number {
    this.probe(t);
    const v = this.probeSpeed;
    return plan.stop - this.probeDistance - (v * v) / (2 * this.brakeDecel);
  }

  private advance(t: number): void {
    if (t <= 0) return;
    this.probe(t);
    this.distance = this.probeDistance;
    this.speed = this.probeSpeed;
  }

  /** The distance and speed `t` seconds into the current motion (closed form), into the probe fields. */
  private probe(t: number): void {
    const v = this.speed;
    if (this.rideState === 'DEPARTING') {
      // Constant acceleration, never beyond the target (the caller ends the step there).
      const reach = Math.min(t, Math.max(0, (this.target - v) / this.departAccel));
      this.probeSpeed = v + this.departAccel * reach;
      this.probeDistance = this.distance + v * reach + 0.5 * this.departAccel * reach * reach + this.probeSpeed * (t - reach);
      return;
    }
    const delta = v - this.target;
    // ∫₀^t (vT + Δ·e^(-k·s)) ds = vT·t + Δ·(1 - e^(-k·t)) / k
    const eased = this.rate > 0 ? (delta * -Math.expm1(-this.rate * t)) / this.rate : delta * t;
    this.probeDistance = this.distance + this.target * t + eased;
    this.probeSpeed = this.target + delta * Math.exp(-this.rate * t);
  }
}

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}
