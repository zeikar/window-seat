import { describe, expect, it } from 'vitest';
import { MAX_DT_S, RAIL_JOINT_SPACING, SOUND_SYNC } from '../config';
import { createRandom } from '../sim/random';
import { Ride } from '../sim/Ride';
import { railJointBump, strikeBump } from '../sim/sway';
import { nextStop, type StationFeature } from '../world/line';
import { strikesNear, strikesOf, type Strike } from '../world/loop';
import { JointFollower } from './joints';
import { createMotion, holdMotion, predictMotion, RideClock } from './motion';
import { AXLES } from './train';

const RATE = 48_000;
const BLOCK_S = 128 / RATE;

interface Knock {
  readonly t: number;
  readonly axle: number;
  readonly joint: number;
}

interface Drive {
  readonly ride: Ride;
  readonly seconds: number;
  /** The length of frame `i` (s), as the eye sees it pass. */
  readonly frame?: (i: number) => number;
  /** Called before each frame, at the time of the clock on the wall. */
  readonly before?: (t: number, hold: () => void, wake: () => void) => void;
  /** How long the audio takes to come back after a pause (s): its clock stands until then. */
  readonly waking?: number;
  /** How the audio clock's reading strays (s). */
  readonly stray?: (i: number) => number;
  /** The turnouts' strikes about, told to the sound as they are to the sway. */
  readonly strikes?: readonly Strike[];
}

interface Run {
  readonly bumps: Knock[];
  readonly knocks: Knock[];
}

/**
 * A ride and its sound side by side, as SoundGraph and the worklet run them: the bumps and the knocks, and
 * those of the turnouts' strikes, whose `joint` is how far along the line they lie.
 */
function drive({ ride, seconds, frame = () => 1 / 60, before, waking = 0, stray = () => 0, strikes = [] }: Drive): Run & { turnouts: Run } {
  const clock = new RideClock();
  const follower = new JointFollower();
  follower.strikes = strikes;
  const turnouts: Run = { bumps: [], knocks: [] };
  const bumps: Knock[] = [];
  const knocks: Knock[] = [];
  const queue: { when: number; motion: ReturnType<typeof createMotion> }[] = [];
  let now = 0;
  let block = 0;
  /** The time the audio's clock has stood, and when it goes on. */
  let stood = 0;
  let wakes = 0;
  const play = (until: number): void => {
    for (; block * BLOCK_S < until; block++) {
      const t = block * BLOCK_S;
      while (queue[0] && queue[0].when <= t + 1e-9) follower.tell(queue.shift()!.motion);
      follower.advance(
        BLOCK_S,
        (axle, joint, at) => knocks.push({ t: t + stood + at * BLOCK_S, axle, joint }),
        (axle, strike, at) => turnouts.knocks.push({ t: t + stood + at * BLOCK_S, axle, joint: strike.at }),
      );
    }
  };
  for (let i = 0; now < seconds; i++) {
    const wall = frame(i);
    before?.(
      now,
      () => {
        clock.reset();
        queue.length = 0;
        queue.push({ when: now - stood, motion: holdMotion(ride, createMotion()) });
        play(now - stood + BLOCK_S);
        wakes = Infinity;
      },
      () => {
        queue.push({ when: now - stood, motion: predictMotion(ride, 0, createMotion()) });
        wakes = now + waking;
      },
    );
    now += wall;
    if (now < wakes) stood += wall;
    else play(now - stood);
    if (ride.paused) continue;
    const dt = Math.min(wall, MAX_DT_S);
    const from = ride.distance;
    ride.update(dt);
    for (let axle = 0; axle < AXLES.length; axle++) {
      const a = (from + AXLES[axle]!.offset) / RAIL_JOINT_SPACING;
      const b = (ride.distance + AXLES[axle]!.offset) / RAIL_JOINT_SPACING;
      if (Math.floor(b) > Math.floor(a)) bumps.push({ t: now - dt + (dt * (Math.floor(b) - a)) / (b - a), axle, joint: Math.floor(b) });
      for (const { at } of strikes) {
        const due = at - AXLES[axle]!.offset;
        if (from < due && due <= ride.distance) turnouts.bumps.push({ t: now - dt + (dt * (due - from)) / (ride.distance - from), axle, joint: at });
      }
    }
    if (now < wakes) continue;
    const at = clock.frame(now - stood + stray(i), dt);
    const when = Math.ceil((at + SOUND_SYNC.leadS) / BLOCK_S) * BLOCK_S;
    queue.push({ when, motion: predictMotion(ride, when - at, createMotion()) });
  }
  const sorted = (run: Run): Run => ({ bumps: run.bumps.sort((a, b) => a.t - b.t), knocks: run.knocks.sort((a, b) => a.t - b.t) });
  return { ...sorted({ bumps, knocks }), turnouts: sorted(turnouts) };
}

const key = (k: Knock): string => `${k.axle}:${k.joint}`;

/** Every bump has its one knock, and none is further off than `within` (s). Ends of the run are left out. */
function expectTogether({ bumps, knocks }: Run, seconds: number, within: number): void {
  const inside = bumps.filter((b) => b.t > 0.1 && b.t < seconds - 0.1);
  expect(inside.length).toBeGreaterThan(10);
  expect(new Set(knocks.map(key)).size).toBe(knocks.length);
  const at = new Map(knocks.map((k) => [key(k), k.t]));
  for (const bump of inside) expect(Math.abs((at.get(key(bump)) ?? Infinity) - bump.t), `${key(bump)} at ${bump.t}`).toBeLessThan(within);
  const due = new Set(bumps.map(key));
  for (const knock of knocks.filter((k) => k.t < seconds - 0.1)) expect(due.has(key(knock)), key(knock)).toBe(true);
}

describe('the knocks and the bump', () => {
  for (const kmh of [20, 60, 120]) {
    it(`come together at ${kmh} km/h, to the millisecond`, () => {
      const seconds = 40;
      expectTogether(drive({ ride: new Ride({ distance: 1e6, targetSpeed: kmh / 3.6 }), seconds }), seconds, 0.001);
    });
  }

  it('come from the same crossings: the bump rises where a knock falls', () => {
    const { knocks } = drive({ ride: new Ride({ targetSpeed: 15 }), seconds: 10 });
    for (const { axle, joint } of knocks) {
      if (!AXLES[axle]!.own) continue;
      const distance = joint * RAIL_JOINT_SPACING - AXLES[axle]!.offset;
      expect(railJointBump(distance + 0.3) - railJointBump(distance - 0.01)).toBeGreaterThan(0.4);
    }
  });

  it('come together leaving a station, braking and standing', () => {
    const stop = { start: 400, end: 560, stop: 480 };
    const ride = new Ride({ startAt: { start: 0, end: 160, stop: 80 }, stops: (after) => (after < 480 ? stop : null), dwell: 3 });
    expectTogether(drive({ ride, seconds: 60 }), 60, 0.001);
  });

  it('come together while the rider changes the speed as fast as the keys go', () => {
    const ride = new Ride({ targetSpeed: 20 / 3.6 });
    let fast = false;
    const result = drive({
      ride,
      seconds: 40,
      before: (t) => {
        if (Math.floor(t / 4) % 2 === 1 !== fast) {
          fast = !fast;
          ride.setTargetSpeed((fast ? 120 : 20) / 3.6);
        }
      },
    });
    expectTogether(result, 40, 0.008);
  });

  it('come together however the frames and the audio clock jitter', () => {
    const random = createRandom(5);
    const lengths = Array.from({ length: 5000 }, () => random.range(0.008, 0.05));
    const strays = Array.from({ length: 5000 }, () => random.range(-0.01, 0.01));
    const result = drive({ ride: new Ride({ targetSpeed: 60 / 3.6 }), seconds: 60, frame: (i) => lengths[i]!, stray: (i) => strays[i]! });
    expectTogether(result, 60, 0.012);
  });

  it('knock once each through a stall, and never in a burst after it', () => {
    const ride = new Ride({ targetSpeed: 60 / 3.6 });
    const { bumps, knocks } = drive({ ride, seconds: 60, frame: (i) => (i % 97 === 96 ? 0.45 : 1 / 60) });
    expect(new Set(knocks.map(key)).size).toBe(knocks.length);
    // The ride stands still for the rest of the stall; the sound rolls on a little and waits.
    const at = new Map(bumps.map((b) => [key(b), b.t]));
    for (const knock of knocks.slice(0, -4)) expect(Math.abs(at.get(key(knock))! - knock.t)).toBeLessThan(0.45);
    for (let i = 1; i < knocks.length; i++) expect(knocks[i]!.t - knocks[i - 1]!.t).toBeGreaterThan(0.08);
  });

  for (const waking of [0, 0.05]) {
    it(`wait out a pause and miss nothing after it, the audio back ${waking * 1000} ms later`, () => {
      const ride = new Ride({ targetSpeed: 60 / 3.6 });
      const pauses = Array.from({ length: 40 }, (_, i) => [2 + i * 2.13, 2.9 + i * 2.13] as const);
      const seconds = 90;
      const { bumps, knocks } = drive({
        ride,
        seconds,
        waking,
        before: (t, hold, wake) => {
          const paused = pauses.some(([from, to]) => t >= from && t < to);
          if (paused && !ride.paused) {
            ride.pause();
            hold();
          } else if (!paused && ride.paused) {
            ride.resume();
            wake();
          }
        },
      });
      // Silent while it lasts.
      for (const [from, to] of pauses) expect(knocks.filter((k) => k.t > from + 0.03 && k.t < to)).toEqual([]);
      // A knock for every bump, those just after a pause as late as the audio came back.
      const late = (t: number): boolean => pauses.some(([, to]) => t > to - 0.02 && t < to + 0.1);
      const inside = bumps.filter((b) => b.t > 0.1 && b.t < seconds - 0.1);
      expect(inside.filter((b) => late(b.t)).length).toBeGreaterThan(5);
      for (const bump of inside) {
        const near = knocks.filter((k) => key(k) === key(bump) && k.t > bump.t - 0.02 && k.t < bump.t + (late(bump.t) ? waking + 0.03 : 0.02));
        expect(near.length, `${key(bump)} at ${bump.t}`).toBe(1);
      }
    });
  }

  it('drops what a jump along the line passes over', () => {
    const follower = new JointFollower();
    const heard: number[] = [];
    const tell = (distance: number): void => follower.tell({ joint: Math.floor(distance / RAIL_JOINT_SPACING), past: distance % RAIL_JOINT_SPACING, speed: 16, accel: 0, effort: 0, run: 1, lamps: 0, stood: 0 });
    tell(10);
    follower.advance(0.05, () => heard.push(1));
    tell(5010);
    follower.advance(0.01, () => heard.push(2));
    tell(260);
    follower.advance(0.01, () => heard.push(3));
    expect(heard).toEqual([]);
    follower.advance(1, () => heard.push(4));
    expect(heard).toContain(4);
  });
});

describe('the turnouts of a passing loop', () => {
  /** A station with a loop, the ride stopping there from the line before it. */
  const station = ((): StationFeature => {
    for (let after = 0; ; ) {
      const next = nextStop(7, after);
      if (next.loop) return next;
      after = next.stop;
    }
  })();
  const strikes = strikesOf(station);
  const arriving = (): Ride => new Ride({ distance: station.stop - 450, targetSpeed: 60 / 3.6, stops: (after) => (after < station.stop ? station : null), dwell: 3 });
  const seconds = 80;

  it('are struck by every axle, once each, as the sway jolts: in, standing and out again', () => {
    const { turnouts } = drive({ ride: arriving(), seconds, strikes });
    expectTogether(turnouts, seconds, 0.001);
    expect(turnouts.knocks).toHaveLength(4 * AXLES.length);
    expect(strikesNear(7, station.stop)).toEqual(strikes);
    for (const { axle, joint } of turnouts.knocks) {
      if (!AXLES[axle]!.own) continue;
      const distance = joint - AXLES[axle]!.offset;
      expect(strikeBump(strikes, distance + 0.3) - strikeBump(strikes, distance - 0.01)).toBeGreaterThan(0.05);
    }
  });

  it('are struck once each through pauses over them, and stalls', () => {
    const ride = arriving();
    const paused = (t: number): boolean => t % 1.3 > 1 && t < 70;
    const { turnouts } = drive({
      ride,
      seconds: 110,
      strikes,
      frame: (i) => (i % 97 === 96 ? 0.2 : 1 / 60),
      before: (t, hold, wake) => {
        if (paused(t) && !ride.paused) {
          ride.pause();
          hold();
        } else if (!paused(t) && ride.paused) {
          ride.resume();
          wake();
        }
      },
    });
    expect(turnouts.bumps).toHaveLength(4 * AXLES.length);
    expect(turnouts.knocks.map(key).sort()).toEqual(turnouts.bumps.map(key).sort());
  });

  const at = (distance: number): Parameters<JointFollower['tell']>[0] => ({ joint: Math.floor(distance / RAIL_JOINT_SPACING), past: distance % RAIL_JOINT_SPACING, speed: 10, accel: 0, effort: 0, run: 1, lamps: 0, stood: 0 });
  const heard = (follower: JointFollower, dt: number): string[] => {
    const out: string[] = [];
    follower.advance(dt, () => {}, (axle, strike) => out.push(`${axle}:${strike.at}`));
    return out;
  };

  it('are not struck again after a small step back, nor in a burst after a jump', () => {
    const [strike] = strikes as [Strike];
    const follower = new JointFollower();
    follower.strikes = strikes;
    const front = Math.max(...AXLES.map(({ offset }) => offset));
    follower.tell(at(strike.at - front - 0.1));
    expect(heard(follower, 0.02)).toHaveLength(1);
    follower.tell(at(strike.at - front - 0.05));
    // Behind the strike again, and then over it a second time.
    expect(heard(follower, 0.002)).toEqual([]);
    expect(heard(follower, 0.02)).toEqual([]);
    follower.tell(at(station.end + 500));
    expect(heard(follower, 0.02)).toEqual([]);
    follower.tell(at(strike.at - 200));
    expect(heard(follower, 0.02)).toEqual([]);
  });

  it('make no sound late: those told of only after the train has passed them are left out', () => {
    const [strike] = strikes as [Strike];
    const follower = new JointFollower();
    follower.tell(at(strike.at + 1));
    heard(follower, 0.02);
    follower.strikes = strikes;
    const behind = AXLES.filter(({ offset }) => offset < -1.5).length;
    let struck = 0;
    for (let i = 0; i < 1000; i++) {
      follower.tell(at(strike.at + 1 + 0.02 * 10 * (i + 1)));
      struck += heard(follower, 0.02).filter((k) => k.endsWith(`:${strike.at}`)).length;
    }
    expect(struck).toBe(behind);
  });
});

describe('Ride.acceleration', () => {
  it('is the speed gained a second, in every state', () => {
    const ride = new Ride({ startAt: { start: 0, end: 160, stop: 80 }, stops: (after) => (after < 600 ? { start: 520, end: 680, stop: 600 } : null), dwell: 2 });
    let last = ride.state;
    for (let i = 0; i < 8000; i++) {
      const before = ride.speed;
      const told = ride.acceleration;
      if (i === 6500) ride.setTargetSpeed(6);
      ride.update(0.01);
      if (ride.state === last && i !== 6500) expect((ride.speed - before) / 0.01).toBeCloseTo(told, 1);
      last = ride.state;
    }
    ride.pause();
    expect(ride.acceleration).toBe(0);
  });
});
