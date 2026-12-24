import { valueNoise1D } from '../sim/random';
import { approach, Noise, smoothstep, TAU, throughFloor } from './dsp';
import { createPlace, Placed, placeAt } from './place';
import { DRIVE, EARS } from './tone';
import { BOGIES } from './train';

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
  const { base, boost } = DRIVE;
  return Math.min(1, boost + ((1 - boost) * field) / base);
}

/**
 * Pulses a turn of the field at its frequency, 0 for the free carrier. Braking, each change waits
 * a little lower.
 */
export function pulsesAt(field: number, braking: boolean): number {
  let pulses = 0;
  for (const mode of DRIVE.modes) if (field >= mode.from * (braking ? 1 - DRIVE.hysteresis : 1)) pulses = mode.pulses;
  return pulses;
}

/** The carrier's frequency (Hz): the pitch the ear follows. */
export function carrierAt(field: number, pulses: number): number {
  return pulses === 0 ? DRIVE.carrier : pulses * field;
}

/** The tones of one inverter, sounding: their strengths, gliding over each block. */
class Song {
  private readonly now = new Float64Array(LINES.length + SINGLE.length);
  private readonly step = new Float64Array(LINES.length + SINGLE.length);

  /** Sets where the strengths glide to in the next `samples`: `share` of the way to what the pulses give. */
  aim(field: number, pulses: number, carrier: number, samples: number, share: number): void {
    const { now, step } = this;
    const depth = depthAt(field);
    const f = Math.max(field, 0.5);
    // The main field: steady while the volts rise with the hertz, weaker beyond the full volts.
    const main = Math.min(1, DRIVE.base / f);
    for (let i = 0; i < LINES.length; i++) {
      let to = 0;
      if (pulses !== 1) {
        const { n, p } = LINES[i]!;
        const weight = i < BREATHING ? 1 : TRAVELLING;
        to = weight * main * (this.pull(n, p - 1, depth, carrier, f) + this.pull(n, p + 1, depth, carrier, f)) * heard(n * carrier + p * f);
      }
      step[i] = ((to - now[i]!) * share) / samples;
    }
    for (let i = 0; i < SINGLE.length; i++) {
      // The harmonics order ∓ 1 of a square wave, each as strong as one over its number, and a
      // coil passes them by one over it again.
      const order = SINGLE[i]!;
      const to = pulses !== 1 ? 0 : main * (1 / (order - 1) ** 2 + 1 / (order + 1) ** 2) * (REFERENCE / f) * heard(order * f);
      step[LINES.length + i] = ((to - now[LINES.length + i]!) * share) / samples;
    }
  }

  /** The pull of the voltage at n·c + k·f: a coil passes the less of it the higher it is. */
  private pull(n: number, k: number, depth: number, carrier: number, field: number): number {
    const hz = n * carrier + k * field;
    return hz > 20 ? (pulseVoltage(n, k, depth) * REFERENCE) / hz : 0;
  }

  /** The next sample, at the field's phases and the carrier's (rad). */
  sample(fieldRe: Float64Array, fieldIm: Float64Array, carrier: number): number {
    const { now, step } = this;
    let sum = 0;
    for (let i = 0; i < SINGLE.length; i++) sum += now[LINES.length + i]! * fieldIm[SINGLE[i]!]!;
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
    for (let i = 0; i < now.length; i++) now[i]! += step[i]!;
    return sum;
  }
}

/** Puts the strengths near 1: the tones' usual height (Hz). */
const REFERENCE = 400;

function heard(hz: number): number {
  return throughFloor(Math.abs(hz), DRIVE.sings, DRIVE.between, DRIVE.passes[0], DRIVE.passes[1]);
}

/** Highest multiple of the field's phase used: 1 to 6, 12 and 18. */
const ORDERS = 18;

/** The strengths follow a change of pulses this quickly (s). */
const FOLLOWS = 0.02;

/** One inverter with the motors and gears it drives, at their bogie: unit `unit` of DRIVE.units. */
export class InverterDrive {
  private readonly song = new Song();
  private readonly noise: Noise;
  private readonly placed: Placed;
  private readonly fieldRe = new Float64Array(ORDERS + 1);
  private readonly fieldIm = new Float64Array(ORDERS + 1);
  private fieldPhase = 0;
  private carrierPhase = 0;
  private gearPhase = 0;
  private otherGearPhase = 0;
  private rotorPhase = 0;
  private wheelPhase = 0;
  /** Frequencies at the last block's end (Hz): each glides from there. */
  private field = 0;
  private carrier: number = DRIVE.carrier;
  private mesh = 0;
  /** The current's two stages, signed as the effort is. */
  private first = 0;
  private current = 0;
  private pulses = 0;
  /** Since the last change of mode (s), and the carrier it slurs from. */
  private changed = Infinity;
  private slursFrom = 0;
  private level = 0;
  private hum = 0;
  private gear = 0;
  private grain = 0;
  private time = 0;

  constructor(
    private readonly rate: number,
    private readonly seed: number,
    private readonly unit: number,
  ) {
    this.noise = new Noise(seed ^ (0x2f6b1d35 + unit * 0x1000193));
    this.placed = new Placed(placeAt(BOGIES[DRIVE.units[unit]!.bogie]!, EARS.floorM, createPlace()), rate);
  }

  /** Adds a block at a speed (m/s) and effort: 1 pulling fully, −1 braking fully, 0 coasting. */
  add(left: Float32Array, right: Float32Array, speed: number, effort: number): void {
    const { rate, seed, unit } = this;
    const samples = left.length;
    const dt = samples / rate;
    this.time += dt;
    const { level: share, tune, late } = DRIVE.units[unit]!;
    const { rough, fades, gear, change } = DRIVE;
    this.first += (effort - this.first) * approach(dt, DRIVE.current);
    this.current += (this.first - this.current) * approach(dt, DRIVE.current);
    const { current } = this;
    const braking = current < 0;
    const strength = Math.min(Math.abs(current), 1.3);

    // A little play between the gears: the pitch is never quite still.
    const play = 1 + rough.play * (2 * valueNoise1D(seed, 0x1c00 + unit, this.time * 8) - 1);
    const field = Math.max(0, tune * play * speed * DRIVE.fieldPerSpeed + (braking ? -1 : 1) * DRIVE.slip * strength);

    const pulses = pulsesAt(field * (1 + late), braking);
    if (pulses !== this.pulses) {
      this.pulses = pulses;
      this.slursFrom = this.carrier;
      this.changed = 0;
    }
    // One pulse a turn has no carrier; it leaves the last one's fading tones where they were.
    const goal = pulses === 0 ? carrierAt(field, 0) * tune * play : carrierAt(field, Math.max(pulses, 3));
    const slur = smoothstep(0, change.seconds, this.changed);
    const carrier = slur < 1 ? this.slursFrom + (goal - this.slursFrom) * slur : goal;
    const dips = 1.6 * change.seconds;
    const dip = this.changed < dips ? 1 - change.dip * Math.sin((Math.PI * this.changed) / dips) : 1;
    this.changed += dt;
    this.song.aim(field, pulses, carrier, samples, approach(dt, FOLLOWS));

    const regen = braking ? smoothstep(DRIVE.regenEnds[0], DRIVE.regenEnds[1], speed) : 1;
    const level = DRIVE.level * share * strength ** 0.8 * regen * dip * (1 - (1 - fades.far) * smoothstep(fades.from, fades.to, speed));
    const mesh = tune * play * speed * gear.perMetre;
    if (level < 1e-6 && this.level < 1e-6) {
      // Coasting or standing: nothing is made, and the phases keep where they are.
      this.level = 0;
      this.field = field;
      this.carrier = carrier;
      this.mesh = mesh;
      return;
    }
    const hum = DRIVE.hum * Math.min(1, DRIVE.base / Math.max(field, 1)) * smoothstep(20, 110, 2 * field);
    const teeth = gear.level * smoothstep(0, 6, speed) * heard(mesh) * (0.5 + valueNoise1D(seed, 0x1c40 + unit, this.time * 3));

    const per = 1 / samples;
    const fieldStep = (field - this.field) * per;
    const carrierStep = (carrier - this.carrier) * per;
    const meshStep = (mesh - this.mesh) * per;
    const levelStep = (level - this.level) * per;
    const humStep = (hum - this.hum) * per;
    const gearStep = (teeth - this.gear) * per;
    const turn = TAU / rate;
    // The rotor of a four-pole motor turns once for two of its field's.
    const rotorTurn = (field / 2) * turn;
    const wheelTurn = tune * speed * DRIVE.wheelPerMetre * turn;
    const grainShare = approach(1 / rate, 1 / (TAU * rough.grainHz));
    // White noise through one pole keeps this much of itself: set it back to about ±1.
    const grainLevel = rough.grain * Math.sqrt((3 * (2 - grainShare)) / grainShare) * 0.7;
    const { fieldRe, fieldIm, song, noise, placed } = this;
    fieldRe[0] = 1;
    for (let i = 0; i < samples; i++) {
      this.field += fieldStep;
      this.carrier += carrierStep;
      this.mesh += meshStep;
      this.level += levelStep;
      this.hum += humStep;
      this.gear += gearStep;
      this.fieldPhase += this.field * turn;
      this.carrierPhase += this.carrier * turn;
      this.gearPhase += this.mesh * turn;
      this.otherGearPhase += this.mesh * 1.0037 * turn;
      this.rotorPhase += rotorTurn;
      this.wheelPhase += wheelTurn;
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
      let sum = song.sample(fieldRe, fieldIm, this.carrierPhase) + this.hum * fieldIm[2]!;
      // Two motors' gears, not quite alike.
      sum += this.gear * (Math.sin(this.gearPhase) + 0.7 * Math.sin(this.otherGearPhase));
      this.grain += (noise.next() - this.grain) * grainShare;
      const pull = 1 + rough.rotor * Math.sin(this.rotorPhase) + rough.wheel * Math.sin(this.wheelPhase) + grainLevel * this.grain;
      placed.add(sum * this.level * pull, left, right, i);
    }
    // Whole turns taken off, so that the phases stay exact over hours.
    this.fieldPhase %= TAU;
    this.carrierPhase %= TAU;
    this.gearPhase %= TAU;
    this.otherGearPhase %= TAU;
    this.rotorPhase %= TAU;
    this.wheelPhase %= TAU;
  }
}
