import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, TRAVEL_SCREEN_X } from '../../config';
import { beat, pitch } from '../../testing/notes';
import { createCrossingState, crossingState } from '../../world/crossings';
import { nextFeature } from '../../world/line';
import { Noise } from '../dsp';
import { BLOCK } from '../TrainSynth';
import { STROKE_S } from './bell';
import type { Loop } from './chorus';
import { LOOP_RATE } from './loops';
import { OutsideSynth, type OutsideOptions } from './OutsideSynth';
import { HEARD_M, NOWHERE, sceneryBetween, type Scenery } from './scenery';
import { BELL, SOUND_MPS } from './tone';

const RATE = 48_000;
const SILENCE = { frogs: 0, cicadas: 0, crickets: 0 };

interface Heard {
  readonly left: Float32Array;
  readonly right: Float32Array;
  /** Where the seat was at a moment (s). */
  at(t: number): number;
}

/** What is heard outside on a ride of `seconds` from `from`, the train's own sound being `train` (silent unless given). */
function ride(scenery: Scenery, from: number, seconds: number, options: Partial<OutsideOptions> & {
  speed?: number; songs?: (t: number) => typeof SILENCE; shore?: number | null; train?: () => number; time?: number;
} = {}): Heard {
  const { speed = CRUISE_SPEED, songs = () => SILENCE, shore = null, train = () => 0, time = 0, ...rest } = options;
  const synth = new OutsideSynth({ sampleRate: RATE, seed: 7, ...rest });
  synth.tell(scenery);
  const blocks = Math.ceil((seconds * RATE) / BLOCK);
  const [left, right] = [new Float32Array(blocks * BLOCK), new Float32Array(blocks * BLOCK)];
  const [trainLeft, trainRight] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const moment = { distance: from, speed, time, run: 1 };
  for (let b = 0; b < blocks; b++) {
    const t = ((b + 1) * BLOCK) / RATE;
    moment.distance = from + speed * t;
    moment.time = time + t;
    for (let i = 0; i < BLOCK; i++) trainLeft[i] = trainRight[i] = train();
    synth.render(moment, shore, songs(t), trainLeft, trainRight, left.subarray(b * BLOCK, (b + 1) * BLOCK), right.subarray(b * BLOCK, (b + 1) * BLOCK));
  }
  return { left, right, at: (t) => from + speed * t };
}

const loudness = (x: Float32Array, from: number, to: number): number => {
  const part = x.subarray(Math.max(0, Math.round(from * RATE)), Math.round(to * RATE));
  return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
};
/** The ears by the side of the frame each is on: the one towards which the train goes, and the other. */
const ears = ({ left, right }: Heard): { ahead: Float32Array; behind: Float32Array } => (TRAVEL_SCREEN_X < 0 ? { ahead: left, behind: right } : { ahead: right, behind: left });
/** How strong a tone is in a part of a sound. */
const toneIn = (x: Float32Array, hz: number, from: number, to: number): number => {
  let [c, s] = [0, 0];
  for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) {
    c += x[i]! * Math.cos((2 * Math.PI * hz * i) / RATE);
    s += x[i]! * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return Math.hypot(c, s);
};
/** The clearest pitch within 20 Hz of one. */
const pitchNear = (x: Float32Array, hz: number, from: number, to: number): number => {
  let best = [0, 0];
  for (let f = hz - 20; f < hz + 20; f += 1) {
    const strength = toneIn(x, f, from, to);
    if (strength > best[1]!) best = [f, strength];
  }
  return best[0]!;
};

const crossing = { centre: 1003, post: 1000 };

describe("a crossing's bell", () => {
  const line: Scenery = { ...NOWHERE, crossings: [crossing] };

  it('strikes as the lamps change over, the way of the air later', () => {
    // Standing just before it.
    const { left } = ride(line, 990, 5, { speed: 0 });
    const strokes: number[] = [];
    // Over one beat of its two notes at a time.
    const beatS = 1 / (BELL.notes[1] - BELL.notes[0]);
    for (let t = beatS; t < 5 - beatS; t += 0.002) {
      const [before, now] = [loudness(left, t - beatS, t), loudness(left, t, t + beatS)];
      if (now > 1.6 * before && now > 0.005 && t - (strokes.at(-1) ?? -1) > 0.2) strokes.push(t);
    }
    const late = Math.hypot(10, 12) / SOUND_MPS;
    const state = createCrossingState();
    // The ride's time begins on a change.
    const changes = [0];
    let lamp = -2;
    for (let t = 0; t < 4.95; t += 0.001) {
      crossingState(crossing.centre, 990, t, state);
      if (lamp !== -2 && state.lamp !== lamp) changes.push(t);
      lamp = state.lamp;
    }
    expect(changes.length).toBe(1 + Math.floor(4.95 / STROKE_S));
    expect(strokes.length).toBe(changes.length);
    strokes.forEach((t, i) => expect(Math.abs(t - changes[i]! - late)).toBeLessThan(beatS));
  });

  it('is higher as it comes and lower as it goes', () => {
    const { left, right } = ride(line, 1000 - 5 * CRUISE_SPEED, 7);
    const both = left.map((x, i) => x + right[i]!);
    const [note] = BELL.notes;
    const doppler = (along: number): number => note * (1 + (CRUISE_SPEED / SOUND_MPS) * (along / Math.hypot(along, 12)));
    const [comes, goes] = [doppler(2.5 * CRUISE_SPEED), doppler(-1.3 * CRUISE_SPEED)];
    expect(comes - goes).toBeGreaterThan(60);
    expect(Math.abs(pitchNear(both, comes, 2, 3) - comes)).toBeLessThan(3);
    expect(Math.abs(pitchNear(both, goes, 6, 6.6) - goes)).toBeLessThan(4);
  });

  it('swells, passes from the side the train goes to over to the other, and falls away', () => {
    const heard = ride(line, 1000 - 8 * CRUISE_SPEED, 14);
    const { ahead, behind } = ears(heard);
    const by = [2, 4, 6, 7.5].map((t) => loudness(ahead, t - 0.5, t + 0.5));
    for (let i = 1; i < by.length; i++) expect(by[i]!).toBeGreaterThan(by[i - 1]! * 1.2);
    expect(loudness(ahead, 6, 7)).toBeGreaterThan(1.5 * loudness(behind, 6, 7));
    expect(loudness(behind, 9, 10)).toBeGreaterThan(1.5 * loudness(ahead, 9, 10));
    // The lamps go out once the train has cleared the road; the last stroke dies away.
    expect(loudness(ahead, 13, 14)).toBeLessThan(1e-4);
  });

  it('is silent far off, and where there is none', () => {
    const { left } = ride(line, 1000 - 45 * CRUISE_SPEED, 5);
    expect(left.every((x) => x === 0)).toBe(true);
    expect(ride(NOWHERE, 1000, 2).left.every((x) => x === 0)).toBe(true);
  });

  it('does not race through a jump of the ride', () => {
    const synth = new OutsideSynth({ sampleRate: RATE, seed: 7 });
    synth.tell(line);
    const [left, right, none] = [new Float32Array(BLOCK), new Float32Array(BLOCK), new Float32Array(BLOCK)];
    const moment = { distance: 700, speed: CRUISE_SPEED, time: 0, run: 1 };
    let steepest = 0;
    let last = 0;
    for (let b = 0; b < 800; b++) {
      moment.time += BLOCK / RATE;
      if (b === 400) moment.distance = 995;
      left.fill(0);
      right.fill(0);
      synth.render(moment, null, SILENCE, none, none, left, right);
      for (const x of left) {
        steepest = Math.max(steepest, Math.abs(x - last));
        last = x;
      }
    }
    // Its own highest overtone, at its loudest, is no steeper.
    expect(steepest).toBeLessThan(0.1);
  });
});

describe('what the line does to the train', () => {
  const span = { start: 1100, end: 1300 };
  const noise = new Noise(5);
  const train = (): number => 0.06 * noise.next();
  /** When (s) an ear first and last hears `share` of the most it hears. */
  const reach = (x: Float32Array, share: number): [number, number] => {
    // Without the low end, which is the air's and comes from no side.
    const above = x.map((v, i) => v - (x[i - 1] ?? 0));
    const by = Array.from({ length: Math.floor((x.length / RATE) * 10) }, (_, i) => loudness(above, i / 10, (i + 1) / 10));
    const most = by.slice().sort((a, b) => a - b)[Math.floor(by.length * 0.75)]!;
    return [by.findIndex((v) => v > share * most) / 10, (by.length - 1 - by.slice().reverse().findIndex((v) => v > share * most)) / 10];
  };

  for (const kind of ['tunnels', 'bridges', 'platforms'] as const) {
    it(`${kind}: begin and end on the side the train goes to, and nothing is left of them`, () => {
      const heard = ride({ ...NOWHERE, [kind]: [span] }, 1000, 24, { train });
      const { ahead, behind } = ears(heard);
      const [from, to] = [reach(ahead, 0.5), reach(behind, 0.5)];
      expect(from[0]).toBeLessThanOrEqual(to[0]);
      expect(from[1]).toBeLessThanOrEqual(to[1]);
      if (kind !== 'bridges') expect(to[0] - from[0]).toBeGreaterThan(0.2);
      // As it lies along the line, give or take the train's length.
      expect(Math.abs(heard.at(from[0]) - span.start)).toBeLessThan(30);
      expect(Math.abs(heard.at(to[1]) - span.end)).toBeLessThan(30);
      expect(loudness(ahead, 0, 3)).toBe(0);
      expect(loudness(behind, 23, 24)).toBeLessThan(1e-5);
    });
  }

  it('has neither beat nor pitch under an even noise', () => {
    for (const kind of ['tunnels', 'bridges', 'platforms'] as const) {
      const { left } = ride({ ...NOWHERE, [kind]: [{ start: 0, end: 2000 }] }, 1000, 3, { train });
      for (let n = 0; n < 5; n++) {
        const part = left.slice(RATE * (0.5 + n * 0.4), RATE * (0.9 + n * 0.4));
        expect(beat(part), kind).toBeLessThan(0.75);
        expect(pitch(part), kind).toBeLessThan(0.45);
      }
    }
  });

  it('says little when the train stands', () => {
    for (const kind of ['tunnels', 'bridges', 'platforms'] as const) {
      const { left } = ride({ ...NOWHERE, [kind]: [{ start: 0, end: 2000 }] }, 1000, 1, { speed: 0 });
      expect(loudness(left, 0, 1), kind).toBeLessThan(1e-4);
    }
  });
});

describe('what sings along the line', () => {
  const tone: Loop = { sound: Float32Array.from({ length: LOOP_RATE }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / LOOP_RATE)), level: 1 };
  /** One frog in all the world. */
  const one: Scenery = { ...NOWHERE, frogs: { first: 0, along: Float64Array.from({ length: 200 }, (_, i) => (i === 100 ? 1300 : NaN)), out: new Float32Array(200).fill(20) } };
  const night = { ...SILENCE, frogs: 1 };

  it('goes by from the side the train goes to, and is heard near its place only', () => {
    const heard = ride(one, 1200, 40, { speed: 5, songs: () => night, frogs: [tone] });
    const { ahead, behind } = ears(heard);
    expect(loudness(ahead, 16, 18)).toBeGreaterThan(1.2 * loudness(behind, 16, 18));
    expect(loudness(behind, 22, 24)).toBeGreaterThan(1.2 * loudness(ahead, 22, 24));
    expect(loudness(ahead, 5, 8)).toBe(0);
    expect(loudness(behind, 33, 40)).toBe(0);
  });

  it('is softer the faster the train goes', () => {
    const [slow, fast] = [2, 20].map((speed) => ride(one, 1300 - speed / 2, 1, { speed, songs: () => night, frogs: [tone] }));
    expect(loudness(slow!.left, 0, 1)).toBeGreaterThan(2 * loudness(fast!.left, 0, 1));
  });

  it('comes and goes with its hour without a cut', () => {
    const { left } = ride(one, 1300, 8, { speed: 0, songs: (t) => (t < 4 ? night : SILENCE), frogs: [tone] });
    const before = loudness(left, 3.8, 4);
    expect(loudness(left, 4, 4.2)).toBeGreaterThan(0.85 * before);
    expect(loudness(left, 7.8, 8)).toBeLessThan(0.15 * before);
  });

  it('breaks as a sea only where there is one', () => {
    expect(loudness(ride(NOWHERE, 1000, 1, { speed: 2, shore: 55, surf: [tone] }).left, 0, 1)).toBeGreaterThan(1e-3);
    expect(ride(NOWHERE, 1000, 1, { speed: 2, surf: [tone] }).left.every((x) => x === 0)).toBe(true);
  });
});

describe('the whole of it', () => {
  it('is the same for the same ride, on the line the window shows', () => {
    const at = nextFeature(3, 'crossing', 2000)!.start;
    const scenery = sceneryBetween(3, at - 100, at + 100);
    const [a, b] = [1, 2].map(() => ride(scenery, at - 30, 3));
    expect(a!.left).toEqual(b!.left);
    expect(loudness(a!.left, 0, 3)).toBeGreaterThan(1e-3);
    expect(a!.left.every(Number.isFinite)).toBe(true);
    expect(HEARD_M).toBeGreaterThan(100);
  });
});
