import { createRandom, type Random } from '../../sim/random';
import { decibels, Filter, samples, silence, smoothstep, STOP_RATE, TAU, through, type Samples } from './kit';

/*
 * One doorway of the train: two leaves on a rail, moved by air. Made after taking whole door cycles of
 * real trains apart, of which nothing is kept. In all of them the same things follow one another, each heard
 * alone: a latch; air let go all at once, sinking as it blows; only then the leaves, a low rumble with little
 * above it; the leaves meeting, 15 dB over all of that and there within a few ms; the bounce; and the car
 * ringing on for half a second.
 */

/** A light old door, all latch, puff and clatter, or a heavy one that blows, rolls and slams. */
export type DoorKind = 'light' | 'heavy';

/** When the leaves are on their way (s after the first sound), how long, and when the latch falls after they have met. */
export const OPEN = { moves: 0.5, slide: 1.1 } as const;
export const SHUT = { moves: 0.52, slide: 1.13, lock: 0.19 } as const;

/** A level that goes from point to point: seconds, dB. */
type Course = readonly (readonly [number, number])[];

/** One band of a blow (Hz): how strong it is at once and what is left ringing (dB), and for how long (time constant, s). */
type Band = readonly [from: number, to: number, at: number, after: number, ring: number];

interface Make {
  /** The latch, the air, the run and an opening door's stop, against the leaves' meeting (dB). */
  readonly latch: number;
  readonly air: number;
  readonly run: number;
  readonly stop: number;
  /** How the air goes, opening and shutting. */
  readonly opening: Course;
  readonly shutting: Course;
  /** Where its pipe sings (Hz, dB). */
  readonly pipe: readonly (readonly [number, number])[];
  /** How much of it is low. */
  readonly breath: number;
  readonly blow: readonly Band[];
  /** How much is loose on the leaves (dB). */
  readonly rattle: number;
}

const MAKES: Readonly<Record<DoorKind, Make>> = {
  light: {
    latch: -9, air: -14, run: -17, stop: -7, rattle: -13,
    // A crack, the puff, and a second one as the other leaf's engine follows; then it runs out.
    opening: [[0, -11], [0.09, -9], [0.1, 0], [0.47, -5], [0.485, 0.5], [1.25, -17], [1.7, -30], [1.95, -60]],
    shutting: [[0, 0], [0.3, -4], [0.95, -9], [1.3, -22], [1.9, -34], [2.2, -60]],
    pipe: [[3600, 4], [7000, 5], [10900, 7]], breath: 1.8,
    blow: [[60, 250, -2, -13, 0.1], [250, 800, 0, -12, 0.095], [800, 2500, -3, -16, 0.075], [2500, 7000, -5, -20, 0.055], [7000, 14000, -9, -25, 0.045]],
  },
  heavy: {
    latch: -16, air: -15, run: -14, stop: -6, rattle: -24,
    opening: [[0, 0], [0.5, -7], [1.4, -9], [1.55, -22], [1.9, -34], [2.1, -60]],
    shutting: [[0, 0], [0.5, -8], [1.62, -10], [1.95, -22], [2.25, -29], [2.45, -60]],
    pipe: [[2900, 3], [6500, 5], [8600, 4], [11200, 5]], breath: 2.8,
    blow: [[45, 250, 0, -8, 0.14], [250, 800, 0, -10, 0.13], [800, 2500, -8, -19, 0.1], [2500, 7000, -15, -27, 0.08], [7000, 14000, -21, -34, 0.06]],
  },
};

/** The leaves' meeting, at full scale. */
const BLOW = 0.62;

/** A doorway opening: the latch, the air, the leaves running back, and their stop at the end of the rail, one after the other. */
export function openDoor(variation: number, kind: DoorKind): Samples {
  const random = createRandom(variation >>> 0);
  const make = MAKES[kind];
  const out = silence(2.9);
  addLatch(out, 0.005, make.latch + random.range(-1, 1), random);
  addLatch(out, random.range(0.17, 0.22), make.latch + random.range(-5, -3), random);
  addAir(out, OPEN.moves - (kind === 'light' ? 0.1 : 0.2), make.opening, make, random);
  addRun(out, OPEN.moves, OPEN.slide, make, random);
  const end = OPEN.moves + OPEN.slide;
  addBlow(out, end, make.stop, make, random);
  addBlow(out, end + random.range(0.05, 0.11), make.stop - random.range(3, 6), make, random);
  return out;
}

/** A doorway shutting: the air alone, the leaves running together, their meeting, the bounce, and the latch. */
export function shutDoor(variation: number, kind: DoorKind): Samples {
  const random = createRandom((variation ^ 0x5bd1e995) >>> 0);
  const make = MAKES[kind];
  const out = silence(2.9);
  addLatch(out, 0.002, make.latch - 6, random);
  addAir(out, 0.012, make.shutting, make, random);
  addRun(out, SHUT.moves, SHUT.slide, make, random);
  const end = SHUT.moves + SHUT.slide;
  // They give, and meet again, and once more.
  const bounce = random.range(0.065, 0.095);
  addBlow(out, end, 0, make, random);
  addBlow(out, end + bounce, -random.range(4, 7), make, random);
  addBlow(out, end + bounce * 1.75, -random.range(12, 15), make, random);
  addLatch(out, end + SHUT.lock, make.latch - 3, random);
  return out;
}

function noise(length: number, random: Random): Samples {
  const out = new Float32Array(length);
  for (let n = 0; n < length; n++) out[n] = random.range(-1, 1);
  return out;
}

/** The band between two pitches of a noise, at a root mean square of 1. */
function band(length: number, from: number, to: number, random: Random): Samples {
  const out = through(noise(length, random), [new Filter('high', from), new Filter('high', from), new Filter('low', to), new Filter('low', to)]);
  let sum = 0;
  for (const x of out) sum += x * x;
  const level = Math.sqrt(length / Math.max(sum, 1e-9));
  for (let n = 0; n < length; n++) out[n]! *= level;
  return out;
}

/** A latch thrown over: a hard click over the whole range, the box it sits in, and the car's answer. */
function addLatch(out: Samples, at: number, db: number, random: Random): void {
  const from = samples(at);
  const length = samples(0.24);
  const hiss = through(noise(length, random), [new Filter('high', 700, 0.6)]);
  const box = [random.range(480, 620), random.range(1150, 1500), random.range(2300, 3100), random.range(4200, 5400)];
  const level = BLOW * decibels(db);
  for (let n = 0; n < length && from + n < out.length; n++) {
    const t = n / STOP_RATE;
    let x = hiss[n]! * (0.9 * Math.exp(-t / 0.005) + 0.16 * Math.exp(-t / 0.036));
    for (let i = 0; i < box.length; i++) x += (0.42 / (1 + i * 0.5)) * Math.sin(TAU * box[i]! * t) * Math.exp((-t * (1 + i * 0.6)) / 0.02);
    out[from + n]! += level * (1 - Math.exp(-t / 0.0004)) * x;
  }
}

/** The air of the door's engine, there within a few ms. */
function addAir(out: Samples, at: number, course: Course, { air, pipe, breath }: Make, random: Random): void {
  const from = samples(at);
  const length = samples(course.at(-1)![0]);
  const blown = noise(length, random);
  const low = through(blown.slice(), [new Filter('low', 1900, 0.4), new Filter('high', 90, 0.5)]);
  through(blown, [new Filter('high', 700, 0.5), ...pipe.map(([hz, db]) => new Filter('peak', hz * random.range(0.96, 1.04), 4, db))]);
  // The valve is not quite steady.
  const flutter = random.range(19, 27);
  const level = 1.35 * BLOW * decibels(air);
  for (let n = 0, i = 1; n < length && from + n < out.length; n++) {
    const t = n / STOP_RATE;
    while (t > course[i]![0]) i++;
    const [t0, a] = course[i - 1]!;
    const [t1, b] = course[i]!;
    const db = a + ((b - a) * (t - t0)) / (t1 - t0);
    out[from + n]! += level * decibels(db) * (1 - Math.exp(-t / 0.0025)) * (1 + 0.1 * Math.sin(TAU * flutter * t)) * (blown[n]! + breath * low[n]!);
  }
}

/** The leaves on their rail: thrown off, a low lumpy rumble that slackens into the cushion, and what is loose on them. */
function addRun(out: Samples, at: number, seconds: number, make: Make, random: Random): void {
  const from = samples(at);
  const length = samples(seconds);
  const level = BLOW * decibels(make.run);
  const low = band(length, 55, 240, random);
  const mid = band(length, 240, 760, random);
  const high = band(length, 760, 2600, random);
  /** How fast the leaves run. */
  const speed = (t: number): number => smoothstep(0, 0.07, t) * (1 - 0.68 * smoothstep(seconds * 0.62, seconds * 0.96, t));
  // The rollers go over the rail's joints and dents: a lump each time, more of them the faster they run.
  const lumps = new Float32Array(length);
  for (let t = 0.02; t < seconds; ) {
    const first = samples(t);
    const height = random.range(0.3, 1) ** 2;
    const decay = random.range(0.012, 0.035) * STOP_RATE;
    for (let n = first; n < Math.min(length, first + decay * 5); n++) lumps[n]! += height * Math.exp(-(n - first) / decay) * Math.min(1, (n - first) / 90);
    t += random.range(0.03, 0.09) / (0.3 + 0.7 * speed(t));
  }
  for (let n = 0; n < length && from + n < out.length; n++) {
    const v = speed(n / STOP_RATE);
    const lump = 0.42 + 0.95 * lumps[n]!;
    // Slower, it is duller as well.
    out[from + n]! += level * lump * (0.62 * v ** 0.6 * low[n]! + 0.6 * v * mid[n]! + 0.24 * v ** 1.6 * high[n]!);
  }
  // It is thrown off with a jerk.
  addBlow(out, at, make.run + 1, make, random);
  for (let t = random.range(0.03, 0.08); t < seconds - 0.03; ) {
    const v = speed(t);
    addRattle(out, at + t, make.rattle + 20 * Math.log10(v * random.range(0.25, 1)), random);
    t += random.range(0.03, 0.12) / (0.35 + 0.65 * v);
  }
}

/** Something loose: a pane in its rubber, a cover, a roller in its fork. */
function addRattle(out: Samples, at: number, db: number, random: Random): void {
  const from = samples(at);
  const level = BLOW * decibels(db);
  const modes = [0, 1, 2, 3].map((i) => ({
    step: (TAU * random.range(420, 900) * (1 + i * random.range(0.75, 1.1))) / STOP_RATE,
    decay: random.range(0.007, 0.018) / (1 + 0.4 * i),
  }));
  for (let n = 0; n < samples(0.07) && from + n < out.length; n++) {
    const t = n / STOP_RATE;
    let x = 0.5 * random.range(-1, 1) * Math.exp(-t / 0.004);
    for (const { step, decay } of modes) x += 0.36 * Math.sin(step * n) * Math.exp(-t / decay);
    out[from + n]! += level * (1 - Math.exp(-t / 0.0005)) * x;
  }
}

const BLOW_MODES = 22;

/**
 * Two heavy things meeting. At once, and so many notes so close together that none is heard; the slap of it; the
 * panels and panes, which ring on; and the car full of it, dying away from the top down.
 */
function addBlow(out: Samples, at: number, db: number, { blow, rattle }: Make, random: Random): void {
  const from = samples(at);
  const length = samples(0.66);
  const made = new Float32Array(length);
  const lowest = blow[0]![0];
  for (let m = 0; m < BLOW_MODES; m++) {
    const x = m / (BLOW_MODES - 1);
    const hz = lowest * 1.25 * (1500 / lowest) ** x * random.range(0.95, 1.05);
    const decay = 0.052 * (hz / 100) ** -0.4 * random.range(0.8, 1.2);
    const own = blow.find(([, to]) => hz < to)!;
    const share = 0.3 * decibels(own[2]) * random.range(0.6, 1.3);
    // Every one of them struck at the same moment.
    const step = (TAU * hz) / STOP_RATE;
    for (let n = 0; n < length && n < decay * 7 * STOP_RATE; n++) made[n]! += share * Math.sin(step * n) * Math.exp(-n / (decay * STOP_RATE));
  }
  for (const [low, high, atOnce, after, ring] of blow) {
    const grain = band(length, low, high, random);
    const slap = decibels(atOnce) * (low < 800 ? 0.62 : 0.7);
    const rest = decibels(after) * 0.75;
    for (let n = 0; n < length; n++) {
      const t = n / STOP_RATE;
      made[n]! += grain[n]! * (slap * Math.exp(-t / 0.009) + rest * (1 - Math.exp(-t / 0.006)) * Math.exp(-t / ring));
    }
  }
  // Panes and panels.
  for (let i = 0; i < 7; i++) {
    const step = (TAU * random.range(190, 330) * (1 + i * random.range(0.8, 1.15))) / STOP_RATE;
    const decay = (random.range(0.09, 0.2) / (1 + 0.18 * i)) * STOP_RATE;
    const share = 0.045 * random.range(0.5, 1.2) * decibels(0.35 * (rattle + 13));
    for (let n = 0; n < length; n++) made[n]! += share * Math.sin(step * n) * Math.exp(-n / decay);
  }
  const level = BLOW * decibels(db);
  for (let n = 0; n < length && from + n < out.length; n++) {
    const struck = (1 - Math.exp(-n / (0.0005 * STOP_RATE))) * (1 - smoothstep(0.42, 0.66, n / STOP_RATE));
    // Rubber gives: the very top of the blow is rounded off.
    out[from + n]! += level * 0.85 * Math.tanh((struck * made[n]!) / 0.72);
  }
}
