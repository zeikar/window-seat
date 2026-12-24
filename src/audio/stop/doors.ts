import { createRandom, type Random } from '../../sim/random';
import { Filter, mixInto, samples, silence, smoothstep, STOP_RATE, TAU, through, type Samples } from './kit';

/*
 * One doorway of the train: two leaves on old rails, moved by air. Chosen after measuring the doors
 * of real trains, of which nothing is kept: two clicks of the latch, air let go for a second and a half
 * and more, and a thud that is no single note, as strong at 70 Hz as at 700, with little above.
 */

/** How long the leaves are on their way, and what comes before and after (s). */
export const OPEN = { unlock: 0.24, moves: 0.34, slide: 1.3 } as const;
export const SHUT = { moves: 0.08, slide: 1.55, lock: 0.17 } as const;

/** The levels of the parts, against each other. */
const LEVELS = { click: 0.5, air: 0.068, roll: 0.17, tick: 0.24, thud: 0.62 } as const;

/** A doorway opening: the latch, the air, the leaves running back, and their stop at the end of the rail. */
export function openDoor(variation: number): Samples {
  const random = createRandom(variation >>> 0);
  const out = silence(2.7);
  addClick(out, 0.01, LEVELS.click * random.range(0.8, 1), random);
  addClick(out, OPEN.unlock, LEVELS.click * random.range(0.5, 0.7), random);
  addAir(out, OPEN.moves - 0.05, 1.75, LEVELS.air, random);
  addSlide(out, OPEN.moves, OPEN.slide, 0.8, random);
  const end = OPEN.moves + OPEN.slide;
  addThud(out, end, LEVELS.thud * 0.62, 1.25, random);
  // The other leaf comes to its stop a moment later.
  addThud(out, end + random.range(0.05, 0.1), LEVELS.thud * 0.42, 1.35, random);
  return out;
}

/** A doorway shutting: the air first, the leaves running together, the thud of rubber on rubber, and the latch. */
export function shutDoor(variation: number): Samples {
  const random = createRandom((variation ^ 0x5bd1e995) >>> 0);
  const out = silence(2.6);
  addAir(out, 0.01, SHUT.moves + SHUT.slide - 0.03, LEVELS.air * 1.1, random);
  addSlide(out, SHUT.moves, SHUT.slide, 1, random);
  const end = SHUT.moves + SHUT.slide;
  addThud(out, end, LEVELS.thud, 1, random);
  // They give, and meet again.
  addThud(out, end + random.range(0.085, 0.12), LEVELS.thud * 0.3, 0.8, random);
  addClick(out, end + SHUT.lock, LEVELS.click * 0.4, random);
  return out;
}

/** A latch or a valve: a hard little noise over the whole range, gone in some 25 ms, and the box it sits in. */
function addClick(out: Samples, at: number, level: number, random: Random): void {
  const from = samples(at);
  const low = new Filter('low', 8500);
  const box = random.range(560, 740);
  for (let n = 0; n < samples(0.07) && from + n < out.length; n++) {
    const t = n / STOP_RATE;
    const rise = 1 - Math.exp(-t / 0.0006);
    const snap = low.pass(random.range(-1, 1)) * Math.exp(-t / 0.011);
    const ring = 0.35 * Math.sin(TAU * box * t) * Math.exp(-t / 0.014) + 0.18 * Math.sin(TAU * box * 2.63 * t) * Math.exp(-t / 0.008);
    out[from + n]! += level * rise * (0.5 * snap + ring);
  }
}

/** The air of the door's engine: it starts at once, sinks slowly, and is shut off. */
function addAir(out: Samples, at: number, seconds: number, level: number, random: Random): void {
  const from = samples(at);
  const length = samples(seconds);
  const filters = [
    new Filter('high', 900, 0.6), new Filter('low', 11500, 0.6), new Filter('low', 9500, 0.5),
    new Filter('peak', random.range(3700, 4300), 3, 5), new Filter('peak', random.range(6400, 7400), 3, 4), new Filter('peak', 1250, 1.2, 3),
  ];
  const air = new Float32Array(length);
  for (let n = 0; n < length; n++) air[n] = random.range(-1, 1);
  through(air, filters);
  // The valve chatters a little.
  const flutter = random.range(23, 31);
  for (let n = 0; n < length && from + n < out.length; n++) {
    const t = n / STOP_RATE;
    const envelope = (1 - Math.exp(-t / 0.028)) * Math.exp(-t / (seconds * 1.1)) * (1 - smoothstep(seconds - 0.22, seconds, t));
    out[from + n]! += level * 1.9 * envelope * (1 + 0.12 * Math.sin(TAU * flutter * t)) * air[n]!;
  }
}

/** The leaves on their rail: the rollers' rumble, the joints of the rail, and all that is loose in a door. */
function addSlide(out: Samples, at: number, seconds: number, level: number, random: Random): void {
  const from = samples(at);
  const length = samples(seconds);
  const roll = new Float32Array(length);
  for (let n = 0; n < length; n++) roll[n] = random.range(-1, 1);
  const bands = [[210, 0.9, 1.5], [470, 1.1, 1.15], [980, 1.2, 0.5], [2300, 1.1, 0.2]] as const;
  const made = new Float32Array(length);
  for (const [hz, q, share] of bands) mixInto(made, through(roll.slice(), [new Filter('band', hz, q)]), 0, share);
  // How fast the leaves run: away with a jerk, and held back by the cushion at the end.
  const speed = (t: number): number => smoothstep(0, 0.16, t) * (1 - 0.72 * smoothstep(seconds * 0.72, seconds * 0.97, t));
  const turns = random.range(7.5, 9.5);
  let gone = 0;
  for (let n = 0; n < length && from + n < out.length; n++) {
    const v = speed(n / STOP_RATE);
    gone += v / STOP_RATE;
    // The rollers are no longer round.
    out[from + n]! += LEVELS.roll * level * 1.7 * v * (0.72 + 0.28 * Math.sin(TAU * turns * gone)) * made[n]!;
  }
  let next = random.range(0.03, 0.07);
  while (next < seconds - 0.04) {
    const v = speed(next);
    addTick(out, at + next, LEVELS.tick * level * v * random.range(0.25, 1) ** 1.6, random);
    next += random.range(0.025, 0.085) / (0.35 + 0.65 * v);
  }
  // Where the rail is joined, or bent.
  for (const share of [random.range(0.22, 0.34), random.range(0.55, 0.68)]) {
    addThud(out, at + share * seconds, LEVELS.thud * 0.13 * level, 1.5, random);
  }
}

/** Something loose: a pane, a cover, a roller in its fork. */
function addTick(out: Samples, at: number, level: number, random: Random): void {
  const from = samples(at);
  const hz = random.range(620, 1500);
  const [second, third] = [hz * random.range(1.45, 1.75), hz * random.range(2.2, 2.9)];
  const decay = random.range(0.006, 0.016);
  for (let n = 0; n < samples(0.05) && from + n < out.length; n++) {
    const t = n / STOP_RATE;
    const rise = 1 - Math.exp(-t / 0.0009);
    out[from + n]! += level * rise * (
      Math.sin(TAU * hz * t) * Math.exp(-t / decay) + 0.6 * Math.sin(TAU * second * t) * Math.exp(-t / (decay * 0.7))
      + 0.3 * Math.sin(TAU * third * t) * Math.exp(-t / (decay * 0.5)) + 0.35 * random.range(-1, 1) * Math.exp(-t / 0.004)
    );
  }
}

const THUD_MODES = 19;

/**
 * A blow on something large and soft-edged. So many notes lie so close that none is heard: a body, not a block
 * of wood. The low ones last 0.1 s, the high ones half of it. `bright` tips it up or down.
 */
export function addThud(out: Samples, at: number, level: number, bright: number, random: Random): void {
  const from = samples(at);
  const length = samples(0.42);
  const blow = new Float32Array(length);
  for (let m = 0; m < THUD_MODES; m++) {
    const x = m / (THUD_MODES - 1);
    const hz = 58 * (980 / 58) ** x * random.range(0.95, 1.05);
    const decay = 0.1 * (hz / 70) ** -0.43 * random.range(0.8, 1.2);
    const share = (0.16 / Math.sqrt(decay * 10)) * bright ** (4 * (x - 0.5)) * random.range(0.6, 1.25);
    const phase = random.range(0, TAU);
    const step = (TAU * hz) / STOP_RATE;
    for (let n = 0; n < length; n++) blow[n]! += share * Math.sin(phase + step * n) * Math.exp(-n / (decay * STOP_RATE));
  }
  const grain = new Float32Array(samples(0.16));
  for (let n = 0; n < grain.length; n++) grain[n] = random.range(-1, 1) * Math.exp(-n / (0.026 * STOP_RATE));
  mixInto(blow, through(grain, [new Filter('band', 1700, 0.5), new Filter('low', 3600)]), 0, 1.25 * bright);
  for (let n = 0; n < length && from + n < out.length; n++) {
    out[from + n]! += level * (1 - Math.exp(-n / (0.0032 * STOP_RATE))) * (1 - smoothstep(0.3, 0.42, n / STOP_RATE)) * blow[n]!;
  }
}
