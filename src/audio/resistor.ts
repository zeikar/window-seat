import { valueNoise1D } from '../sim/random';
import { approach, smoothstep, TAU, throughFloor } from './dsp';
import { RESISTOR } from './tone';

const { harmonics: HARMONICS } = RESISTOR;

/**
 * The pull of a motor fed through resistors, as a share of its most, at a speed (m/s): full as
 * each one is cut out, sagging as the motor turns faster against the supply, up to the next.
 */
export function surgeAt(speed: number): number {
  const { steps, sag } = RESISTOR;
  let i = 0;
  while (i + 1 < steps.length && speed >= steps[i + 1]!) i++;
  const from = steps[i]!;
  // Past the last step nothing is left to cut out, and the pull falls away more slowly.
  const to = steps[i + 1] ?? from * 1.9;
  return 1 - sag * Math.min(1, (speed - from) / (to - from));
}

/** The older train's motors: gears growling through the floor, a surge louder at each step. */
export class ResistorDrive {
  private mesh = 0;
  private meshPhase = 0;
  private turnPhase = 0;
  private pull = 0;
  private time = 0;
  private readonly now = new Float64Array(HARMONICS);
  private readonly step = new Float64Array(HARMONICS);

  constructor(
    private readonly rate: number,
    private readonly seed: number,
  ) {}

  /** Adds a block at a speed (m/s) and effort: 1 pulling fully, 0 coasting; braking is the shoes'. */
  add(out: Float32Array, speed: number, effort: number): void {
    const samples = out.length;
    const dt = samples / this.rate;
    this.time += dt;
    const strength = Math.min(Math.max(effort, 0), 1.2);
    const pull = smoothstep(0.03, 0.2, strength) * (0.5 + 0.5 * Math.min(strength, 1)) * surgeAt(speed);
    this.pull += (pull - this.pull) * approach(dt, pull > this.pull ? 0.05 : 0.12);
    const mesh = speed * RESISTOR.meshPerMetre * (1 + RESISTOR.waver * (2 * valueNoise1D(this.seed, 0x6e1, this.time * 4) - 1));
    const { fades } = RESISTOR;
    const near = 1 - (1 - fades.far) * smoothstep(fades.from, fades.to, speed);
    const meshStep = (mesh - this.mesh) / samples;
    const turning = smoothstep(0, 1, speed);
    // No two teeth are cut alike: the growl is never quite steady.
    const uneven = 0.7 + 0.6 * valueNoise1D(this.seed, 0x6e0, this.time * 9);
    const load = RESISTOR.idle + (1 - RESISTOR.idle) * this.pull;
    for (let h = 0; h < HARMONICS; h++) {
      const order = h + 1;
      // The harder it pulls, the more the teeth knock, and the brighter the growl.
      const tilt = order ** -(1.7 - 0.8 * this.pull);
      const to = RESISTOR.level * near * load * turning * uneven * tilt * throughFloor(order * mesh, RESISTOR.case, RESISTOR.passes[0], RESISTOR.passes[1]);
      this.step[h] = (to - this.now[h]!) / samples;
    }
    const { now, step } = this;
    for (let i = 0; i < samples; i++) {
      this.mesh += meshStep;
      const turn = (TAU * this.mesh) / this.rate;
      this.meshPhase += turn;
      this.turnPhase += turn / RESISTOR.teeth;
      const swing = Math.sin(this.turnPhase);
      const phase = this.meshPhase + RESISTOR.wobble * Math.sin(this.turnPhase + 0.9);
      const c1 = Math.cos(phase);
      const s1 = Math.sin(phase);
      let c = 1;
      let s = 0;
      let sum = 0;
      for (let h = 0; h < HARMONICS; h++) {
        const next = c * c1 - s * s1;
        s = c * s1 + s * c1;
        c = next;
        sum += now[h]! * (h % 2 === 0 ? s : c);
        now[h]! += step[h]!;
      }
      out[i]! += sum * (1 + RESISTOR.growl * swing + 0.3 * RESISTOR.growl * Math.sin(2 * this.turnPhase + 0.4));
    }
    this.meshPhase %= TAU;
    this.turnPhase %= TAU;
  }
}
