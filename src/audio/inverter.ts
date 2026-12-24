import { valueNoise1D } from '../sim/random';
import { approach, Noise, smoothstep, TAU, throughFloor } from './dsp';
import { createPlace, Placed, placeAt, type Placing } from './place';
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

/** Whether the field, at its frequency, is made with one pulse a turn. Braking, it stays so a little lower. */
export function onePulseAt(field: number, braking: boolean): boolean {
  const { from, hysteresis } = DRIVE.onePulse;
  return field >= from * (braking ? 1 - hysteresis : 1);
}

/** The tones of one inverter, sounding: their strengths, gliding over each block. */
class Song {
  private readonly now = new Float64Array(LINES.length + SINGLE.length);
  private readonly step = new Float64Array(LINES.length + SINGLE.length);

  /** Sets where the strengths glide to in the next `samples`: `share` of the way to what the pulses give. */
  aim(field: number, onePulse: boolean, carrier: number, samples: number, share: number): void {
    const { now, step } = this;
    const depth = depthAt(field);
    const f = Math.max(field, 0.5);
    // The main field: steady while the volts rise with the hertz, weaker beyond the full volts.
    const main = Math.min(1, DRIVE.base / f);
    for (let i = 0; i < LINES.length; i++) {
      let to = 0;
      if (!onePulse) {
        const { n, p } = LINES[i]!;
        const weight = i < BREATHING ? 1 : TRAVELLING;
        to = DRIVE.carried * weight * main * (this.pull(n, p - 1, depth, carrier, f) + this.pull(n, p + 1, depth, carrier, f)) * heard(n * carrier + p * f);
      }
      step[i] = ((to - now[i]!) * share) / samples;
    }
    for (let i = 0; i < SINGLE.length; i++) {
      // The harmonics order ∓ 1 of a square wave, each as strong as one over its number, and a
      // coil passes them by one over it again.
      const order = SINGLE[i]!;
      const to = !onePulse ? 0 : DRIVE.onePulse.level * main * (1 / (order - 1) ** 2 + 1 / (order + 1) ** 2) * (REFERENCE / f) * heard(order * f);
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
  private readonly fieldRe = new Float64Array(ORDERS + 1);
  private readonly fieldIm = new Float64Array(ORDERS + 1);
  private fieldPhase = 0;
  private carrierPhase = 0;
  private rotorPhase = 0;
  private wheelPhase = 0;
  /** Frequencies at the last block's end (Hz): each glides from there. */
  private field = 0;
  private carrier: number = DRIVE.carrier;
  private rotor = 0;
  /** The current's two stages, signed as the effort is. */
  private first = 0;
  private current = 0;
  private onePulse = false;
  /** Since the pulses last changed (s). */
  private changed = Infinity;
  private level = 0;
  private hum = 0;
  private readonly tones = new Float64Array(DRIVE.tones.length);
  private readonly toneSteps = new Float64Array(DRIVE.tones.length);
  /** Each tone as a pointer on the unit circle, and the turn it takes every sample of a block. */
  private readonly toneRe = new Float64Array(DRIVE.tones.length);
  private readonly toneIm = new Float64Array(DRIVE.tones.length);
  private readonly turnRe = new Float64Array(DRIVE.tones.length);
  private readonly turnIm = new Float64Array(DRIVE.tones.length);
  private grain = 0;
  private time = 0;

  constructor(
    private readonly rate: number,
    private readonly seed: number,
    private readonly unit: number,
    private readonly placed: Placing = new Placed(placeAt(BOGIES[DRIVE.units[unit]!.bogie]!, EARS.floorM, createPlace()), rate),
  ) {
    this.noise = new Noise(seed ^ (0x2f6b1d35 + unit * 0x1000193));
  }

  /** Adds a block at a speed (m/s) and effort: 1 pulling fully, −1 braking fully, 0 coasting. */
  add(left: Float32Array, right: Float32Array, speed: number, effort: number): void {
    const { rate, seed, unit } = this;
    const samples = left.length;
    const dt = samples / rate;
    this.time += dt;
    const { level: share, tune, late } = DRIVE.units[unit]!;
    const { rough, fades, onePulse: change } = DRIVE;
    this.first += (effort - this.first) * approach(dt, DRIVE.current);
    this.current += (this.first - this.current) * approach(dt, DRIVE.current);
    const { current } = this;
    const braking = current < 0;
    const strength = Math.min(Math.abs(current), 1.3);

    // A little play between the gears: the pitch is never quite still.
    const play = 1 + rough.play * (2 * valueNoise1D(seed, 0x1c00 + unit, this.time * 8) - 1);
    // The rotor of a four-pole motor turns once for two of its field's, less the slip.
    const rotor = (tune * play * speed * DRIVE.fieldPerSpeed) / 2;
    const field = Math.max(0, 2 * rotor + (braking ? -1 : 1) * DRIVE.slip * strength);

    const onePulse = onePulseAt(field * (1 + late), braking);
    if (onePulse !== this.onePulse) {
      this.onePulse = onePulse;
      this.changed = 0;
    }
    const carrier = DRIVE.carrier * tune * play;
    const dip = this.changed < change.seconds ? 1 - change.dip * Math.sin((Math.PI * this.changed) / change.seconds) : 1;
    this.changed += dt;
    this.song.aim(field, onePulse, carrier, samples, approach(dt, FOLLOWS));

    const regen = braking ? smoothstep(DRIVE.regenEnds[0], DRIVE.regenEnds[1], speed) : 1;
    const level = DRIVE.level * share * strength ** 0.8 * regen * dip * (1 - (1 - fades.far) * smoothstep(fades.from, fades.to, speed));
    if (level < 1e-6 && this.level < 1e-6) {
      // Coasting or standing: nothing is made, and the phases keep where they are.
      this.level = 0;
      this.field = field;
      this.carrier = carrier;
      this.rotor = rotor;
      return;
    }
    const hum = DRIVE.hum * Math.min(1, DRIVE.base / Math.max(field, 1)) * smoothstep(20, 110, 2 * field);

    const per = 1 / samples;
    const fieldStep = (field - this.field) * per;
    const carrierStep = (carrier - this.carrier) * per;
    const levelStep = (level - this.level) * per;
    const humStep = (hum - this.hum) * per;
    const { tones, toneSteps, toneRe, toneIm, turnRe, turnIm } = this;
    // What the rotor turns in a sample of this block (rad), its speed the mean of the block's.
    const rotorTurn = (((this.rotor + rotor) / 2) * TAU) / rate;
    for (let i = 0; i < tones.length; i++) {
      const { of, level: loud } = DRIVE.tones[i]!;
      const to = loud * heard(of * rotor) * (0.2 + 1.4 * valueNoise1D(seed, 0x1c40 + 8 * unit + i, this.time * 0.8));
      toneSteps[i] = (to - tones[i]!) * per;
      toneRe[i] = Math.cos(of * this.rotorPhase);
      toneIm[i] = Math.sin(of * this.rotorPhase);
      turnRe[i] = Math.cos(of * rotorTurn);
      turnIm[i] = Math.sin(of * rotorTurn);
    }
    const turn = TAU / rate;
    const wheelTurn = tune * speed * DRIVE.wheelPerMetre * turn;
    const grainShare = approach(1 / rate, 1 / (TAU * rough.grainHz));
    // White noise through one pole keeps this much of itself: set it back to about ±1.
    const grainLevel = rough.grain * Math.sqrt((3 * (2 - grainShare)) / grainShare) * 0.7;
    const { fieldRe, fieldIm, song, noise, placed } = this;
    fieldRe[0] = 1;
    for (let i = 0; i < samples; i++) {
      this.field += fieldStep;
      this.carrier += carrierStep;
      this.level += levelStep;
      this.hum += humStep;
      this.fieldPhase += this.field * turn;
      this.carrierPhase += this.carrier * turn;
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
      for (let k = 0; k < tones.length; k++) {
        const re = toneRe[k]!;
        const im = toneIm[k]!;
        sum += tones[k]! * im;
        tones[k]! += toneSteps[k]!;
        toneRe[k] = re * turnRe[k]! - im * turnIm[k]!;
        toneIm[k] = re * turnIm[k]! + im * turnRe[k]!;
      }
      this.grain += (noise.next() - this.grain) * grainShare;
      const pull = 1 + rough.rotor * Math.sin(this.rotorPhase) + rough.wheel * Math.sin(this.wheelPhase) + grainLevel * this.grain;
      placed.add(sum * this.level * pull, left, right, i);
    }
    this.rotor = rotor;
    // Whole turns taken off, so that the phases stay exact over hours.
    this.fieldPhase %= TAU;
    this.carrierPhase %= TAU;
    this.rotorPhase %= TAU;
    this.wheelPhase %= TAU;
  }
}
