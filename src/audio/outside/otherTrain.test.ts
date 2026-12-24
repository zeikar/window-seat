import { afterEach, describe, expect, it, vi } from 'vitest';
import { CRUISE_SPEED, OTHER_TRAIN_M, RAIL_JOINT_SPACING, SOUND_SYNC, STATION_DWELL_S, TRAVEL_SCREEN_X } from '../../config';
import { createRandom } from '../../sim/random';
import { Ride } from '../../sim/Ride';
import { beat, pitch } from '../../testing/notes';
import { nextStop, type StationFeature } from '../../world/line';
import { meetingAt, meetingFront, MeetingWatch, type Meeting, type MeetingKind } from '../../world/meetings';
import { InverterDrive } from '../inverter';
import { JointFollower } from '../joints';
import { AxleVoice } from '../knocks';
import { createMotion, holdMotion, predictMotion, predictStood, type Motion } from '../motion';
import { BLOCK, TrainSynth } from '../TrainSynth';
import { OtherTrain } from './otherTrain';
import { OutsideSynth } from './OutsideSynth';
import { NOWHERE } from './scenery';
import { SOUND_MPS } from './tone';

// The train met at a passing loop (#184), as it sounds: it is where the picture has it, and comes and goes with it.

const RATE = 48_000;
const BLOCK_S = BLOCK / RATE;
const SEED = 7;
const KINDS: readonly MeetingKind[] = ['through', 'stops', 'waits'];

const met = Object.fromEntries(
  KINDS.map((kind) => {
    for (let after = 0; ; ) {
      const station = nextStop(SEED, after);
      const meeting = meetingAt(SEED, station);
      if (meeting?.kind === kind) return [kind, { station, meeting }];
      after = station.stop;
    }
  }),
) as Record<MeetingKind, { station: StationFeature; meeting: Meeting }>;

interface Sitting {
  /** How long each frame lasts (s). */
  readonly frame?: () => number;
  /** From when to when the ride is paused (s after it stopped). */
  readonly pause?: readonly [number, number];
  readonly seconds?: number;
}

/** A stop at a station with a meeting, as the page and the audio thread share it: where each has the other train's front, by the moment. */
function sit(kind: MeetingKind, { frame = () => 1 / 60, pause, seconds = STATION_DWELL_S + 6 }: Sitting = {}): { t: number; off: number; ahead: number }[] {
  // Only its places count here, not what it sounds like.
  const parts = OtherTrain.prototype as unknown as Record<string, () => void>;
  for (const part of ['addRush', 'addMotors', 'addSide', 'addThump']) vi.spyOn(parts, part).mockImplementation(() => {});
  const { station, meeting } = met[kind];
  const ride = new Ride({ distance: station.stop - 8, speed: 3, stops: (after) => nextStop(SEED, after) });
  const watch = new MeetingWatch(SEED);
  const other = new OtherTrain({ sampleRate: RATE, seed: SEED });
  other.tell({ ...meeting, stop: station.stop });
  const follower = new JointFollower();
  const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const queue: { when: number; motion: Motion }[] = [];
  let motion: Motion | null = null;
  const out: { t: number; off: number; ahead: number }[] = [];
  let now = 0;
  let block = 0;
  let stopped = NaN;
  while (now < seconds) {
    const dt = frame();
    now += dt;
    if (Number.isNaN(stopped) && ride.state === 'STOPPED') stopped = now;
    const paused = pause !== undefined && now - stopped >= pause[0] && now - stopped < pause[1];
    if (paused && !ride.paused) ride.pause();
    else if (!paused && ride.paused) ride.resume();
    ride.update(dt);
    watch.update(ride, false);
    const told = paused ? holdMotion(ride, createMotion()) : predictMotion(ride, SOUND_SYNC.leadS, createMotion());
    told.stood = paused ? watch.stood : predictStood(ride, watch.stood, SOUND_SYNC.leadS);
    // What was told of a moment still to come no longer comes to pass once the ride is held.
    if (paused) queue.length = 0;
    queue.push({ when: paused ? now : now + SOUND_SYNC.leadS, motion: told });
    for (; block * BLOCK_S < now; block++) {
      while (queue[0] && queue[0].when <= (block + 1) * BLOCK_S) ({ motion } = queue.shift()!);
      if (!motion) continue;
      follower.tell(motion);
      follower.advance(BLOCK_S, () => {});
      other.add(left, right, follower, motion);
    }
    if (now > 0.3) {
      const front = station.stop + meetingFront(meeting, watch.stood);
      out.push({ t: now, off: other.front - front, ahead: front - ride.distance });
    }
  }
  return out;
}

/** What is heard of it at our stop, from the moment we stand. */
function hear(kind: MeetingKind, seconds: number): { left: Float32Array; right: Float32Array } {
  const { station, meeting } = met[kind];
  const other = new OtherTrain({ sampleRate: RATE, seed: SEED });
  other.tell({ ...meeting, stop: station.stop });
  const samples = Math.ceil(seconds / BLOCK_S) * BLOCK;
  const [left, right] = [new Float32Array(samples), new Float32Array(samples)];
  for (let at = 0; at < samples; at += BLOCK) {
    other.add(left.subarray(at, at + BLOCK), right.subarray(at, at + BLOCK), { position: station.stop, speed: 0 }, { speed: 0, accel: 0, run: 1, stood: at / RATE });
  }
  return { left, right };
}
type Ears = ReturnType<typeof hear>;
const power = (x: Float32Array, from: number, to: number): number => {
  const part = x.subarray(Math.max(0, Math.round(from * RATE)), Math.round(to * RATE));
  return part.reduce((sum, v) => sum + v * v, 0) / part.length;
};
const level = ({ left, right }: Ears, from: number, to: number): number => 10 * Math.log10((power(left, from, to) + power(right, from, to)) / 2 + 1e-14);
/** How much more of it the ear on the side it comes from has (dB). */
const side = ({ left, right }: Ears, from: number, to: number): number => {
  const lean = 10 * Math.log10((power(left, from, to) + 1e-14) / (power(right, from, to) + 1e-14));
  return TRAVEL_SCREEN_X < 0 ? lean : -lean;
};

afterEach(() => void vi.restoreAllMocks());

describe('where the other train is heard', () => {
  it('is where it is seen, whatever it does and however long a frame takes', () => {
    const random = createRandom(5);
    for (const kind of KINDS) {
      const uneven = (): number => random.range(0.008, 0.05);
      for (const frame of kind === 'through' ? [() => 1 / 60, () => 1 / 24, uneven] : [uneven]) {
        const steps = sit(kind, { frame });
        expect(steps.length).toBeGreaterThan(400);
        for (const { t, off } of steps) expect(Math.abs(off), `${kind} at ${t}`).toBeLessThan(1);
        expect(steps.reduce((sum, { off }) => sum + Math.abs(off), 0) / steps.length).toBeLessThan(0.4);
      }
    }
  });

  it('waits while the ride is paused, and goes on from there', () => {
    const { at } = met.through.meeting;
    const steps = sit('through', { pause: [at, at + 3], seconds: STATION_DWELL_S + 3 });
    for (const { t, off } of steps) expect(Math.abs(off), `at ${t}`).toBeLessThan(1);
    const held = steps.filter(({ ahead }, i) => i > 0 && Math.abs(ahead) < 5 && ahead === steps[i - 1]!.ahead);
    expect(held.length).toBeGreaterThan(170);
    expect(steps.at(-1)!.ahead).toBeLessThan(-60);
  });

  it('has every wheel strike each joint once on its way, through a pause and frames of any length', () => {
    const begin = vi.spyOn(AxleVoice.prototype, 'begin');
    const random = createRandom(9);
    const { station, meeting } = met.through;
    sit('through', { frame: () => random.range(0.008, 0.05), pause: [meeting.at + 1, meeting.at + 2], seconds: STATION_DWELL_S });
    const wheels = [...new Set(begin.mock.contexts)];
    expect(wheels).toHaveLength(8);
    const struck = begin.mock.calls.map(([joint], i) => `${wheels.indexOf(begin.mock.contexts[i]!)}:${joint}`);
    expect(new Set(struck).size).toBe(struck.length);
    for (let j = Math.ceil((station.stop - 30) / RAIL_JOINT_SPACING); j * RAIL_JOINT_SPACING < station.stop + 30; j++) {
      expect(struck.filter((s) => s.endsWith(`:${j}`)), `joint ${j}`).toHaveLength(8);
    }
  });
});

describe('the sound of the other train', () => {
  it('swells, runs from one ear to the other, and is gone: the one that runs through', () => {
    const heard = hear('through', STATION_DWELL_S);
    const { at, speed } = met.through.meeting;
    const gone = at + OTHER_TRAIN_M / speed;
    expect(side(heard, at - 2, at - 1)).toBeGreaterThan(5);
    expect(side(heard, gone + 1, gone + 2)).toBeLessThan(-5);
    const beside = level(heard, at, gone);
    // It comes up over seconds, not at once, and nothing of it is left at the end.
    expect(beside - level(heard, at - 1.5, at - 1)).toBeGreaterThan(6);
    for (let t = at - 4; t < at; t += 0.5) expect(level(heard, t + 0.5, t + 1) - level(heard, t, t + 0.5), `at ${t}`).toBeLessThan(9);
    expect(level(heard, STATION_DWELL_S - 1, STATION_DWELL_S)).toBeLessThan(beside - 45);
  });

  it('sings higher as it comes than as it goes, at one speed', () => {
    const sung = vi.spyOn(InverterDrive.prototype, 'add');
    const { at, speed } = met.through.meeting;
    hear('through', at + 5);
    const speeds = sung.mock.calls.map(([, , v]) => v);
    expect(speeds[0]! / speeds.at(-1)!).toBeCloseTo((SOUND_MPS + speed) / (SOUND_MPS - speed), 2);
    for (let i = 2; i < speeds.length; i++) expect(speeds[i]!).toBeLessThanOrEqual(speeds[i - 2]! + 1e-6);
  });

  it('is no louder than a tunnel at a cruise', () => {
    const { at, speed } = met.through.meeting;
    const other = level(hear('through', at + 4), at, at + OTHER_TRAIN_M / speed);
    const synth = new TrainSynth({ sampleRate: RATE, seed: SEED });
    const outside = new OutsideSynth({ sampleRate: RATE, seed: SEED });
    outside.tell({ scenery: { ...NOWHERE, tunnels: [{ start: 0, end: 1e4 }] } });
    const samples = Math.ceil(5 / BLOCK_S) * BLOCK;
    const [left, right] = [new Float32Array(samples), new Float32Array(samples)];
    const motion = createMotion();
    for (let b = 0; b < samples; b += BLOCK) {
      const [l, r] = [left.subarray(b, b + BLOCK), right.subarray(b, b + BLOCK)];
      predictMotion({ distance: 1200, speed: CRUISE_SPEED, acceleration: 0, targetSpeed: CRUISE_SPEED }, b / RATE, motion);
      synth.render(motion, l, r);
      outside.render(synth.follower, 0, l, r);
    }
    expect(other).toBeLessThan(level({ left, right }, 2, 5) + 1);
  });

  it('comes to stand with a sigh, and hums there, dry of any note or beat', () => {
    const { at } = met.stops.meeting;
    const heard = hear('stops', STATION_DWELL_S);
    expect(level(heard, at - 4, at - 3)).toBeGreaterThan(level(heard, at + 3, at + 4) + 10);
    expect(level(heard, at + 0.8, at + 1.3)).toBeGreaterThan(level(heard, at + 3, at + 4) + 5);
    const hum = heard.left.slice(Math.round((at + 3) * RATE), Math.round((at + 3.6) * RATE));
    expect(level(heard, at + 3, at + 4)).toBeGreaterThan(-75);
    expect(beat(hum)).toBeLessThan(0.7);
    expect(pitch(hum)).toBeLessThan(0.8);
  });

  it('pulls away as we stand: a hum, then its drive, going to the side it leaves by', () => {
    const { at } = met.waits.meeting;
    const heard = hear('waits', STATION_DWELL_S);
    expect(level(heard, at + 3, at + 4)).toBeGreaterThan(level(heard, 0.5, 1.5) + 10);
    expect(side(heard, at + 7, at + 8)).toBeLessThan(-5);
    expect(level(heard, STATION_DWELL_S - 1, STATION_DWELL_S)).toBeLessThan(level(heard, at + 3, at + 4) - 18);
  });

  it('fades, and is gone for good, when the page calls it off or changes it while it is heard', () => {
    const { station, meeting } = met.through;
    for (const instead of [null, { ...met.waits.meeting, stop: station.stop }]) {
      const other = new OtherTrain({ sampleRate: RATE, seed: SEED });
      other.tell({ ...meeting, stop: station.stop });
      const samples = Math.round(4 / BLOCK_S) * BLOCK;
      const [left, right] = [new Float32Array(samples), new Float32Array(samples)];
      const from = meeting.at - 1;
      for (let at = 0; at < samples; at += BLOCK) {
        if (at === samples / 4) other.tell(instead);
        other.add(left.subarray(at, at + BLOCK), right.subarray(at, at + BLOCK), { position: station.stop, speed: 0 }, { speed: 0, accel: 0, run: 1, stood: from + at / RATE });
      }
      const heard = { left, right };
      // It grows louder till the word, then falls away: at once it would be a click.
      expect(level(heard, 1, 1.1)).toBeGreaterThan(level(heard, 0.8, 1) - 3);
      expect(level(heard, 1.5, 1.6)).toBeLessThan(level(heard, 1, 1.1) - 8);
      expect(other.front).toBe(instead === null ? NaN : station.stop + meetingFront(instead, from + 4 - BLOCK_S));
      if (instead === null) expect(level(heard, 2, 4)).toBeLessThan(-130);
    }
  });

  it('is nothing at all where none is met, and nowhere but near the station', () => {
    const { station, meeting } = met.waits;
    const other = new OtherTrain({ sampleRate: RATE, seed: SEED });
    const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    const play = (position: number): number => {
      let most = 0;
      for (let i = 0; i < 200; i++) {
        left.fill(0);
        right.fill(0);
        other.add(left, right, { position, speed: 15 }, { speed: 15, accel: 0, run: 1, stood: 0 });
        for (let n = 0; n < BLOCK; n++) most = Math.max(most, Math.abs(left[n]!), Math.abs(right[n]!));
      }
      return most;
    };
    expect(play(station.stop)).toBe(0);
    other.tell({ ...meeting, stop: station.stop });
    expect(play(station.stop - 400)).toBe(0);
    expect(play(station.stop)).toBeGreaterThan(0);
    other.tell(null);
    // It fades first.
    for (let i = 0; i < 3; i++) play(station.stop);
    expect(play(station.stop)).toBe(0);
  });
});
