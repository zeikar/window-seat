import { STATION_DEPART_ACCEL } from '../config';
import { valueNoise1D } from '../sim/random';
import { approach, smoothstep, TAU, throughFloor } from './dsp';
import { INVERTER } from './tone';

// The inverter's song, worked out rather than imitated. A motor's field is fed by comparing a sine
// (the field's frequency, f) with a triangle (the carrier, c): the pulses that come out hold the
// sine, and tones round the carrier's multiples. Their strengths are known in closed form, Bessel
// functions of the modulation depth M (the double Fourier series of sine-triangle PWM). Each such
// tone pulls on the motor's case together with the main field, which moves it by ±f. So the case
// is shaken at n·c + p·f, for the few n and p below, and only those are summed: every one is far
// under half the sample rate, and nothing can fold back, as it would from drawn pulses.

/** The tones: which multiple of the carrier, and how many field frequencies beside it. */
interface Line {
  readonly n: number;
  readonly p: number;
}

/** Those that make the whole case breathe, then the weaker ones that travel round it. */
const LINES: readonly Line[] = [
  { n: 1, p: -3 }, { n: 1, p: 3 }, { n: 2, p: 0 }, { n: 2, p: -6 }, { n: 2, p: 6 }, { n: 3, p: -3 }, { n: 3, p: 3 }, { n: 4, p: 0 },
  { n: 1, p: -1 }, { n: 1, p: 1 }, { n: 1, p: -5 }, { n: 1, p: 5 }, { n: 2, p: -2 }, { n: 2, p: 2 },
];
const BREATHING = 8;
/** How much of the travelling lines' pull is heard against the breathing ones'. */
const TRAVELLING = 0.35;
/** With one pulse a turn there is no carrier left: the 6th, 12th and 18th of the field remain. */
const SINGLE = [6, 12, 18] as const;

/** Bessel function of the first kind, for the small orders and arguments here. */
export function bessel(order: number, x: number): number {
  let term = 1;
  for (let i = 1; i <= order; i++) term *= x / 2 / i;
  let sum = 0;
  const q = (x * x) / 4;
  for (let i = 0; i < 24; i++) {
    sum += term;
    term *= -q / ((i + 1) * (i + 1 + order));
  }
  return sum;
}

/**
 * The line-to-line voltage of the pulses at n·c + k·f, for a depth M (1 is a full sine): signed,
 * as a share of the supply. Zero for the even sums, and for every third k, which the three phases
 * cancel.
 */
export function pulseVoltage(n: number, k: number, depth: number): number {
  const a = Math.abs(k);
  // J₋ₖ = (−1)ᵏ·Jₖ
  const j = bessel(a, (n * Math.PI * depth) / 2) * (k < 0 && a % 2 === 1 ? -1 : 1);
  return ((4 / (Math.PI * n)) * j * Math.sin(((n + k) * Math.PI) / 2) * Math.sin((k * Math.PI) / 3) * 2) / Math.sqrt(3);
}

/** The modulation depth at a field frequency: volts by the hertz, a little more at rest. */
export function depthAt(field: number): number {
  const { base, boost } = INVERTER;
  return Math.min(1, boost + ((1 - boost) * field) / base);
}

/**
 * Pulses a turn of the field at its frequency, 0 for the free carrier. Braking, each change waits
 * a little lower.
 */
export function pulsesAt(field: number, braking: boolean): number {
  let pulses = 0;
  for (const mode of INVERTER.modes) if (field >= mode.from * (braking ? 1 - INVERTER.hysteresis : 1)) pulses = mode.pulses;
  return pulses;
}

/** The carrier's frequency (Hz): the pitch the ear follows. */
export function carrierAt(field: number, pulses: number): number {
  return pulses === 0 ? INVERTER.carrier : pulses * field;
}

/** One way of pulsing, sounding: its lines' strengths, gliding over each block. */
class Pulsing {
  pulses = -1;
  private readonly now = new Float64Array(LINES.length + SINGLE.length);
  private readonly step = new Float64Array(LINES.length + SINGLE.length);
  private readonly lines = new Float64Array(LINES.length);

  /** Sets where the strengths glide to over `samples`. */
  aim(field: number, samples: number, level: number): void {
    const { now, step } = this;
    const depth = depthAt(field);
    const f = Math.max(field, 0.5);
    // The main field: steady while the volts rise with the hertz, weaker beyond the full volts.
    const main = Math.min(1, INVERTER.base / f);
    const carrier = carrierAt(field, this.pulses);
    for (let i = 0; i < LINES.length; i++) {
      let to = 0;
      if (this.pulses !== 1) {
        const { n, p } = LINES[i]!;
        const share = i < BREATHING ? 1 : TRAVELLING;
        const tone = n * carrier + p * f;
        to = share * main * (this.pull(n, p - 1, depth, carrier, f) + this.pull(n, p + 1, depth, carrier, f)) * heard(tone);
      }
      this.lines[i] = to;
    }
    for (let i = 0; i < now.length; i++) {
      let to = this.lines[i] ?? 0;
      const order = SINGLE[i - LINES.length];
      if (order !== undefined) {
        // The harmonics order ∓ 1 of a square wave, each as strong as one over its number, and a
        // coil passes them by one over it again.
        const lower = 1 / (order - 1) ** 2;
        const upper = 1 / (order + 1) ** 2;
        to = this.pulses !== 1 ? 0 : main * (lower + upper) * (REFERENCE / f) * heard(order * f);
      }
      step[i] = (to * level - now[i]!) / samples;
    }
  }

  /** The pull of the voltage at n·c + k·f: a coil passes the less of it the higher it is. */
  private pull(n: number, k: number, depth: number, carrier: number, field: number): number {
    const hz = n * carrier + k * field;
    return hz > 20 ? (pulseVoltage(n, k, depth) * REFERENCE) / hz : 0;
  }

  /** The next sample, at the field's phase and the carrier's (rad). */
  sample(fieldRe: Float64Array, fieldIm: Float64Array, carrier: number): number {
    const { now, step } = this;
    let sum = 0;
    if (this.pulses === 1) {
      for (let i = 0; i < SINGLE.length; i++) sum += now[LINES.length + i]! * fieldIm[SINGLE[i]!]!;
    } else {
      const c1 = Math.cos(carrier);
      const s1 = Math.sin(carrier);
      let c = 1;
      let s = 0;
      let at = 0;
      for (let i = 0; i < LINES.length; i++) {
        const { n, p } = LINES[i]!;
        // The lines are written in runs of one carrier multiple: turn on to it, or start over.
        if (n < at) {
          at = 0;
          c = 1;
          s = 0;
        }
        for (; at < n; at++) {
          const next = c * c1 - s * s1;
          s = c * s1 + s * c1;
          c = next;
        }
        const q = p < 0 ? -p : p;
        const im = p < 0 ? -fieldIm[q]! : fieldIm[q]!;
        sum += now[i]! * (c * fieldRe[q]! - s * im);
      }
    }
    for (let i = 0; i < now.length; i++) now[i]! += step[i]!;
    return sum;
  }
}

/** Puts the strengths near 1: the tones' usual height (Hz). */
const REFERENCE = 400;

function heard(hz: number): number {
  return throughFloor(Math.abs(hz), INVERTER.case, INVERTER.passes[0], INVERTER.passes[1]);
}

/** Highest multiple of the field's phase used: 1 to 6, 12 and 18. */
const ORDERS = 18;

/** The inverter train's motors and gears. */
export class InverterDrive {
  private field = 0;
  private fieldPhase = 0;
  private carrierPhase = 0;
  private gearPhase = 0;
  private readonly fieldRe = new Float64Array(ORDERS + 1);
  private readonly fieldIm = new Float64Array(ORDERS + 1);
  private current = new Pulsing();
  private last = new Pulsing();
  /** 1 once the last mode has given way. */
  private changed = 1;
  private pull = 0;
  private gear = 0;
  private hum = 0;
  private mesh = 0;
  private time = 0;

  /** The drive of car `car` (INVERTER.cars): 0 is the listener's own. */
  constructor(
    private readonly rate: number,
    private readonly seed: number,
    private readonly car: number,
  ) {}

  /** Adds a block at a speed (m/s) and effort: 1 pulling fully, −1 braking fully, 0 coasting. */
  add(out: Float32Array, speed: number, effort: number): void {
    const samples = out.length;
    const dt = samples / this.rate;
    const braking = effort < 0;
    const strength = Math.min(Math.abs(effort), 1.3);
    const regen = braking ? smoothstep(INVERTER.regenEnds[0], INVERTER.regenEnds[1], speed) : 1;
    // Resting, the inverter is off; at work it pulses however light the load.
    const pull = smoothstep(0.03, 0.2, strength) * (0.55 + 0.45 * Math.min(strength, 1)) * regen;
    this.pull += (pull - this.pull) * approach(dt, 0.07);
    this.time += dt;
    const { level: share, tune } = INVERTER.cars[this.car]!;
    const { fades } = INVERTER;
    const slow = (salt: number, seconds: number): number => 2 * valueNoise1D(this.seed, 0x1c00 + this.car * 16 + salt, this.time / seconds) - 1;
    const field = Math.max(0, tune * speed * INVERTER.fieldPerSpeed + (braking ? -1 : 1) * INVERTER.slip * Math.min(strength, 1));
    const fieldStep = (field - this.field) / samples;

    const pulses = pulsesAt(field * tune ** 3, braking);
    if (this.current.pulses === -1) this.current.pulses = pulses;
    if (pulses !== this.current.pulses && this.changed >= 1) {
      const before = this.last;
      this.last = this.current;
      this.current = before;
      this.current.pulses = pulses;
      this.changed = 0;
    }
    const on = this.pull > 1e-4;
    const level =
      INVERTER.level *
      share *
      this.pull *
      (1 - (1 - fades.far) * smoothstep(fades.from, fades.to, speed)) *
      10 ** ((INVERTER.wander * slow(0, INVERTER.wanderS)) / 20);
    this.current.aim(field, samples, level);
    if (this.changed < 1) this.last.aim(field, samples, level);
    const humTo = on ? level * INVERTER.hum * Math.min(1, INVERTER.base / Math.max(field, 1)) * smoothstep(20, 110, 2 * field) : 0;
    const humStep = (humTo - this.hum) / samples;

    const { gear } = INVERTER;
    const mesh = tune * speed * gear.perMetre * (1 + gear.waver * slow(1, 0.23));
    const meshStep = (mesh - this.mesh) / samples;
    const gearTo = share * gear.level * (1 + 0.6 * slow(2, 0.4)) * Math.min(1, speed / 6) * (gear.idle + (1 - gear.idle) * Math.min(1, this.pull)) * heard(mesh);
    const gearStep = (gearTo - this.gear) / samples;

    const change = 1 / (INVERTER.change * this.rate);
    const { fieldRe, fieldIm } = this;
    fieldRe[0] = 1;
    for (let i = 0; i < samples; i++) {
      this.field += fieldStep;
      const turn = (TAU * this.field) / this.rate;
      this.fieldPhase += turn;
      this.carrierPhase += (TAU * INVERTER.carrier * tune) / this.rate;
      let sum = 0;
      if (on) {
        const c = Math.cos(this.fieldPhase);
        const s = Math.sin(this.fieldPhase);
        for (let p = 1; p <= 6; p++) {
          fieldRe[p] = fieldRe[p - 1]! * c - fieldIm[p - 1]! * s;
          fieldIm[p] = fieldRe[p - 1]! * s + fieldIm[p - 1]! * c;
        }
        for (let p = 12; p <= ORDERS; p += 6) {
          fieldRe[p] = fieldRe[p - 6]! * fieldRe[6]! - fieldIm[p - 6]! * fieldIm[6]!;
          fieldIm[p] = fieldRe[p - 6]! * fieldIm[6]! + fieldIm[p - 6]! * fieldRe[6]!;
        }
        sum = this.current.sample(fieldRe, fieldIm, this.phaseOf(this.current));
        if (this.changed < 1) {
          this.changed = Math.min(1, this.changed + change);
          sum = sum * this.changed + this.last.sample(fieldRe, fieldIm, this.phaseOf(this.last)) * (1 - this.changed);
        }
        sum += this.hum * fieldIm[2]!;
      }
      this.hum += humStep;
      this.mesh += meshStep;
      this.gearPhase += (TAU * this.mesh) / this.rate;
      this.gear += gearStep;
      sum += this.gear * (Math.sin(this.gearPhase) + 0.2 * Math.sin(2 * this.gearPhase + 1));
      out[i]! += sum;
    }
    // Whole turns taken off, so that the phases stay exact over hours.
    this.fieldPhase %= TAU;
    this.carrierPhase %= TAU;
    this.gearPhase %= TAU;
  }

  /** Locked, the carrier turns a whole number of times with the field. */
  private phaseOf(pulsing: Pulsing): number {
    return pulsing.pulses === 0 ? this.carrierPhase : pulsing.pulses * this.fieldPhase;
  }
}

/** How hard the drive works at an acceleration (m/s²): 1 is the ride's own departure. */
export function effortAt(acceleration: number): number {
  return Math.min(Math.max(acceleration / STATION_DEPART_ACCEL, -1.5), 1.5);
}
