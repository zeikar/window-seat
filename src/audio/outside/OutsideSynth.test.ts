import { describe, expect, it } from 'vitest';
import { CROSSING_BLINK_PERIOD_S, CRUISE_SPEED, LOOP_TRACK_SPACING_M, TRAVEL_SCREEN_X } from '../../config';
import { beat, pitch } from '../../testing/notes';
import { createCrossingState, crossingState } from '../../world/crossings';
import { nextFeature } from '../../world/line';
import { Noise } from '../dsp';
import { BLOCK } from '../TrainSynth';
import { STROKE_S } from './bell';
import type { Loop, Songs } from './chorus';
import { STOP_RATE } from '../stop/kit';
import { OUTSIDE } from '../stop/scene';
import { OutsideSynth } from './OutsideSynth';
import { NOWHERE, type Scenery } from './scenery';
import { HEARD_M, sceneryBetween } from './survey';
import { BELL, PLATFORM, SOUND_MPS, type HourSongs } from './tone';

const RATE = 48_000;
const SILENCE: HourSongs = { frogs: 0, cicadas: 0, higurashi: 0, crickets: 0 };
const NIGHT: HourSongs = { ...SILENCE, frogs: 1 };

interface Heard {
  readonly left: Float32Array;
  readonly right: Float32Array;
  /** Where the seat was at a moment (s). */
  at(t: number): number;
}

/** What is heard outside on a ride of `seconds` from `from`, the train's own sound being `train` (silent unless given). */
function ride(scenery: Scenery, from: number, seconds: number, options: {
  speed?: number | ((t: number) => number); hour?: (t: number) => HourSongs; songs?: Songs; train?: () => number; time?: number;
} = {}): Heard {
  const { speed = CRUISE_SPEED, hour = () => SILENCE, songs, train = () => 0, time = 0 } = options;
  const synth = new OutsideSynth({ sampleRate: RATE, seed: 7 });
  synth.tell({ scenery, ...(songs ? { songs } : {}) });
  const blocks = Math.ceil((seconds * RATE) / BLOCK);
  const [left, right] = [new Float32Array(blocks * BLOCK), new Float32Array(blocks * BLOCK)];
  const own = new Float32Array(BLOCK);
  const [l, r] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const places = [from];
  let sings: HourSongs | null = null;
  for (let b = 0; b < blocks; b++) {
    const t = ((b + 1) * BLOCK) / RATE;
    const v = typeof speed === 'number' ? speed : speed(t);
    const position = places[b]! + (v * BLOCK) / RATE;
    places.push(position);
    if (hour(t) !== sings) synth.tell({ hour: (sings = hour(t)) });
    for (let i = 0; i < BLOCK; i++) l[i] = r[i] = own[i] = train();
    synth.render({ position, speed: v, rolling: v > 0 }, (time + t - BLOCK / RATE) % CROSSING_BLINK_PERIOD_S, l, r);
    left.set(l.map((x, i) => x - own[i]!), b * BLOCK);
    right.set(r.map((x, i) => x - own[i]!), b * BLOCK);
  }
  return { left, right, at: (t) => places[Math.round((t * RATE) / BLOCK)]! };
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

  it('is gone soon after it came: behind shut windows most of it is within some 35 m either side', () => {
    const heard = ride(line, 1000 - 6 * CRUISE_SPEED, 12);
    const at = (metres: number): number => {
      const t = 6 + metres / CRUISE_SPEED;
      return loudness(heard.left, t - 0.5, t + 0.5) + loudness(heard.right, t - 0.5, t + 0.5);
    };
    for (const side of [-1, 1]) {
      expect(at(side * 35)).toBeLessThan(at(0) / 3);
      expect(at(side * 70)).toBeLessThan(at(0) / 9);
    }
  });

  it('is silent far off, and where there is none', () => {
    const { left } = ride(line, 1000 - 45 * CRUISE_SPEED, 5);
    expect(left.every((x) => x === 0)).toBe(true);
    expect(ride(NOWHERE, 1000, 2).left.every((x) => x === 0)).toBe(true);
  });

  it('neither races through a jump of the ride, nor bends with the small steps by which a frame puts it right', () => {
    /** The steepest step of the bell while the ride is told so. */
    const steepest = (at: (b: number) => number, time: (b: number) => number): number => {
      const synth = new OutsideSynth({ sampleRate: RATE, seed: 7 });
      synth.tell({ scenery: line });
      const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      let [most, last] = [0, 0];
      for (let b = 0; b < 1200; b++) {
        left.fill(0);
        right.fill(0);
        synth.render({ position: at(b), speed: CRUISE_SPEED, rolling: true }, time(b) % CROSSING_BLINK_PERIOD_S, left, right);
        for (const x of left) {
          most = Math.max(most, Math.abs(x - last));
          last = x;
        }
      }
      return most;
    };
    const t = (b: number): number => (b * BLOCK) / RATE;
    const even = steepest((b) => 975 + CRUISE_SPEED * t(b), t);
    // Its own highest overtone, at its loudest, is no steeper.
    expect(even).toBeLessThan(0.1);
    const jumps = steepest((b) => (b < 400 ? 700 : 975 + CRUISE_SPEED * t(b)), (b) => t(b) + (b < 700 ? 0 : 0.31));
    expect(jumps).toBeLessThan(1.05 * even);
    // Each frame a few cm and ms to and fro.
    const shakes = (b: number): number => (Math.floor(b / 6) % 2 ? 1 : -1);
    expect(steepest((b) => 975 + CRUISE_SPEED * t(b) + 0.03 * shakes(b), (b) => t(b) + 0.003 * shakes(b))).toBeLessThan(1.05 * even);
  });

  it('keeps the note through those small steps', () => {
    const synth = new OutsideSynth({ sampleRate: RATE, seed: 7 });
    synth.tell({ scenery: line });
    const left = new Float32Array(BLOCK * 750);
    const right = new Float32Array(BLOCK);
    for (let b = 0; b < 750; b++) {
      const shake = Math.floor(b / 6) % 2 ? 1 : -1;
      const t = (b * BLOCK) / RATE;
      synth.render({ position: 990, speed: 0, rolling: false }, (t + 0.003 * shake + 1) % CROSSING_BLINK_PERIOD_S, left.subarray(b * BLOCK, (b + 1) * BLOCK), right);
    }
    expect(Math.abs(pitchNear(left, BELL.notes[0], 0.6, 0.95) - BELL.notes[0])).toBeLessThanOrEqual(3);
    expect(Math.abs(pitchNear(left, BELL.notes[0], 1.1, 1.45) - BELL.notes[0])).toBeLessThanOrEqual(3);
  });

  it('is shut out in a tunnel', () => {
    const [open, shut] = [[], [{ start: 900, end: 1100 }]].map((tunnels) => ride({ ...line, tunnels }, 990, 2, { speed: 0 }));
    expect(loudness(shut!.left, 0, 2)).toBeLessThan(0.05 * loudness(open!.left, 0, 2));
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

  for (const kind of ['tunnels', 'bridges', 'platforms', 'facing'] as const) {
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
    for (const kind of ['tunnels', 'bridges', 'platforms', 'facing'] as const) {
      const { left } = ride({ ...NOWHERE, [kind]: [{ start: 0, end: 2000 }] }, 1000, 3, { train });
      for (let n = 0; n < 5; n++) {
        const part = left.slice(RATE * (0.5 + n * 0.4), RATE * (0.9 + n * 0.4));
        expect(beat(part), kind).toBeLessThan(0.75);
        expect(pitch(part), kind).toBeLessThan(0.45);
      }
    }
  });

  it('a platform across the loop is softer than one under the window, and its echo comes later', () => {
    const along = [{ start: 0, end: 2000 }];
    const [near, across] = [ride({ ...NOWHERE, platforms: along }, 1000, 3, { train }), ride({ ...NOWHERE, facing: along }, 1000, 3, { train })];
    const softer = 20 * Math.log10(loudness(across.left, 0.5, 3) / loudness(near.left, 0.5, 3));
    expect(softer).toBeLessThan(-5);
    expect(softer).toBeGreaterThan(-12);
    // One knock in a standing train leaves only the echoes: our own platform's behind us at once, the far one's by its way later.
    const [once, twice] = [{ platforms: along }, { facing: along }].map((there) => {
      let n = 0;
      return ride({ ...NOWHERE, ...there }, 1000, 0.5, { speed: 0, train: () => (n++ === 3000 ? 0.5 : 0) }).left;
    });
    const late = Math.round(((2 * LOOP_TRACK_SPACING_M) / SOUND_MPS) * RATE);
    expect(loudness(once!, 0, 0.5)).toBeGreaterThan(1e-5);
    twice!.forEach((x, i) => expect(Math.abs(x - PLATFORM.behind.level * once![i]! - PLATFORM.across.level * (once![i - late] ?? 0))).toBeLessThan(1e-6));
  });

  it('says little when the train stands', () => {
    for (const kind of ['tunnels', 'bridges', 'platforms', 'facing'] as const) {
      const { left } = ride({ ...NOWHERE, [kind]: [{ start: 0, end: 2000 }] }, 1000, 1, { speed: 0 });
      expect(loudness(left, 0, 1), kind).toBeLessThan(1e-4);
    }
  });
});

describe('what sings along the line', () => {
  const tone: Loop = { sound: Float32Array.from({ length: STOP_RATE }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / STOP_RATE)), level: 1 };
  /** One frog in all the world. */
  const one: Scenery = { ...NOWHERE, frogs: { first: 0, along: Float64Array.from({ length: 200 }, (_, i) => (i === 100 ? 1300 : NaN)), out: new Float32Array(200).fill(20) } };

  it('goes by from the side the train goes to, and is heard near its place only', () => {
    const heard = ride(one, 1200, 40, { speed: 5, hour: () => NIGHT, songs: { frogs: [tone] } });
    const { ahead, behind } = ears(heard);
    expect(loudness(ahead, 16, 18)).toBeGreaterThan(1.2 * loudness(behind, 16, 18));
    expect(loudness(behind, 22, 24)).toBeGreaterThan(1.2 * loudness(ahead, 22, 24));
    expect(loudness(ahead, 5, 8)).toBe(0);
    expect(loudness(behind, 33, 40)).toBe(0);
  });

  it('is softer the faster the train goes', () => {
    const [slow, fast] = [2, 20].map((speed) => ride(one, 1300 - speed / 2, 1, { speed, hour: () => NIGHT, songs: { frogs: [tone] } }));
    expect(loudness(slow!.left, 0, 1)).toBeGreaterThan(2 * loudness(fast!.left, 0, 1));
  });

  it('comes and goes with its hour without a cut', () => {
    const { left } = ride(one, 1300, 8, { speed: 0.01, hour: (t) => (t < 4 ? NIGHT : SILENCE), songs: { frogs: [tone] } });
    const before = loudness(left, 3.8, 4);
    expect(loudness(left, 4, 4.2)).toBeGreaterThan(0.85 * before);
    expect(loudness(left, 7.8, 8)).toBeLessThan(0.15 * before);
  });

  it('makes way for the station\'s own singers as the train stands, and takes over from them as it goes', () => {
    const hum: Songs = { frogs: [{ sound: tone.sound, level: 1 }] };
    const [stands, goes] = [4, 8];
    // Slow all the while, so that only the stop makes the difference.
    const speed = (t: number): number => (t >= stands && t < goes ? 0 : 0.01);
    const { left } = ride(one, 1300, 12, { speed, hour: () => NIGHT, songs: hum });
    // The chorus is all but all there by then.
    const whole = loudness(ride(one, 1300, 12, { speed: 0.01, hour: () => NIGHT, songs: hum }).left, 11, 12);
    /** The station's, as StopSound brings them up and lets them go. */
    const theirs = (t: number): number => (t < stands ? 0 : t < goes ? 1 - Math.exp(-(t - stands) / OUTSIDE.up) : Math.exp(-(t - goes) / OUTSIDE.away));
    for (let t = 7; t < 12; t += 0.1) {
      const both = Math.hypot(loudness(left, t - 0.05, t + 0.05) / whole, theirs(t));
      expect(both, `${t}`).toBeGreaterThan(0.9);
      expect(both, `${t}`).toBeLessThan(1.1);
    }
    for (let t = stands; t < 7; t += 0.1) expect(Math.hypot(loudness(left, t - 0.05, t + 0.05) / loudness(left, 3.7, 3.95), theirs(t)), `${t}`).toBeGreaterThan(0.85);
    expect(loudness(left, 7.5, 7.9)).toBeLessThan(0.05 * whole);
  });

  it('nobody sings until the songs are made, and then not all at once', () => {
    const synth = new OutsideSynth({ sampleRate: RATE, seed: 7 });
    synth.tell({ scenery: one, hour: NIGHT });
    const heard = Array.from({ length: 1500 }, (_, b) => {
      const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      if (b === 700) synth.tell({ songs: { frogs: [tone] } });
      synth.render({ position: 1300, speed: 0.01, rolling: true }, 0, left, right);
      return Math.sqrt(left.reduce((sum, x) => sum + x * x, 0) / BLOCK);
    });
    expect(Math.max(...heard.slice(0, 700))).toBe(0);
    expect(Math.max(...heard.slice(700, 740))).toBeLessThan(0.15 * Math.max(...heard));
  });

  it('breaks as a sea only where there is one', () => {
    expect(loudness(ride({ ...NOWHERE, shoreFrom: 900, shore: new Float32Array(40).fill(55) }, 1000, 1, { speed: 2, songs: { surf: [tone] } }).left, 0, 1)).toBeGreaterThan(1e-3);
    expect(ride(NOWHERE, 1000, 1, { speed: 2, songs: { surf: [tone] } }).left.every((x) => x === 0)).toBe(true);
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
