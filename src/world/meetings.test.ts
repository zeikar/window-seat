import { describe, expect, it } from 'vitest';
import {
  GAUGE_BODY_HALF_WIDTH,
  LOOP_TRACK_SPACING_M,
  MEETING,
  OPENING_DWELL_S,
  OTHER_TRAIN_HALF_WIDTH_M,
  OTHER_TRAIN_M,
  PLATFORM_EDGE_LATERAL_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_WIDTH_M,
  STATION_BRAKE_DECEL,
  STATION_DWELL_S,
  CAMERA_ACROSS_AISLE,
  CRUISE_SPEED,
  REDUCED_MOTION_SPEED,
  WINDOW_HALF_WIDTH_M,
} from '../config';
import { REFERENCE_SEED, REFERENCE_VIEWS } from '../referenceViews';
import { Ride } from '../sim/Ride';
import { hash } from '../sim/random';
import { featureAt, nextStop, openingStation, segmentFeatures, stopAt, type StationFeature } from './line';
import { loopLateral } from './loop';
import { meetingAt, meetingFront, MeetingWatch, openingDwell, type Meeting, type MeetingKind } from './meetings';

// Another train at a passing loop (#177): which stations have one, and where it is when.

const SEEDS = Array.from({ length: 60 }, (_, i) => (i * 2246822519 + 7) >>> 0);
const KINDS: readonly MeetingKind[] = ['through', 'stops', 'waits'];
const stationOf = (seed: number, k: number): StationFeature => segmentFeatures(seed, k).find((f) => f.kind === 'station') as StationFeature;

interface Met {
  seed: number;
  station: StationFeature;
  meeting: Meeting;
}
const all: Met[] = [];
let loops = 0;
for (const seed of SEEDS) {
  for (let k = 0; k < 60; k++) {
    const station = stationOf(seed, k);
    if (station.loop && k > 0) loops++;
    const meeting = meetingAt(seed, station);
    if (meeting) all.push({ seed, station, meeting });
  }
}
const of = (kind: MeetingKind): Met[] => all.filter((m) => m.meeting.kind === kind);
/** How far to either side the name board is seen through the other train's gauge, at its near side (m). */
const NEAR_SIDE_M = LOOP_TRACK_SPACING_M - OTHER_TRAIN_HALF_WIDTH_M + CAMERA_ACROSS_AISLE;
const BOARD_M = ((STATION_BOARD_WIDTH_M / 2) * (NEAR_SIDE_M + 2 * OTHER_TRAIN_HALF_WIDTH_M)) / (LOOP_TRACK_SPACING_M + STATION_BOARD_LATERAL_M + CAMERA_ACROSS_AISLE);
/** Whether a train whose front is this far ahead stands before the board. */
const hides = (front: number): boolean => front < BOARD_M && front + OTHER_TRAIN_M > -BOARD_M;

describe('which stations have a meeting', () => {
  it('is a pure function of the seed and the station', () => {
    const again = [...all].reverse().map(({ seed, station }) => meetingAt(seed, station)).reverse();
    expect(again).toEqual(all.map((m) => m.meeting));
    expect(new Set(SEEDS.map((seed) => all.filter((m) => m.seed === seed).map((m) => `${m.station.segment}${m.meeting.kind[0]}`).join(''))).size).toBe(SEEDS.length);
  });

  it('is some of those with a passing loop, each kind as often as it should be, and none without one', () => {
    for (const { station } of all) expect(station.loop).not.toBeNull();
    for (const kind of KINDS) expect(of(kind).length / loops, kind).toBeCloseTo(MEETING.shares[kind], 1);
    expect(all.length / loops).toBeGreaterThan(0.65);
    expect(all.length / loops).toBeLessThan(0.85);
  });

  it('is never the station the ride opens at, its doors about to close, nor the next, where rides once opened', () => {
    for (const k of [-1, 0]) {
      expect(SEEDS.filter((seed) => meetingAt(seed, stationOf(seed, k)))).toEqual([]);
      expect(SEEDS.filter((seed) => stationOf(seed, k).loop).length).toBeGreaterThan(5);
    }
    expect(SEEDS.every((seed) => openingStation(seed) === stationOf(seed, -1))).toBe(true);
  });

  it('is not the reference view’s, whose platform is judged with nothing before it', () => {
    const station = featureAt(REFERENCE_SEED, REFERENCE_VIEWS.facing.freeze) as StationFeature;
    expect(station.loop).not.toBeNull();
    expect(meetingAt(REFERENCE_SEED, station)).toBeNull();
  });

  it('has none run through under reduced motion: there it comes in and stops', () => {
    for (const { seed, station, meeting } of all) {
      const reduced = meetingAt(seed, station, true)!;
      expect(reduced.kind).toBe(meeting.kind === 'through' ? 'stops' : meeting.kind);
      expect(reduced.speed).toBe(0);
      if (meeting.kind !== 'through') expect(reduced).toEqual(meeting);
    }
  });
});

describe('where the other train is', () => {
  const times = Array.from({ length: STATION_DWELL_S * 10 + 1 }, (_, i) => i / 10);

  it('runs the other way, never back, and no faster than its line lets it', () => {
    for (const { meeting } of all) {
      let last = meetingFront(meeting, 0);
      for (const t of times.slice(1)) {
        const front = meetingFront(meeting, t);
        expect(front).toBeLessThanOrEqual(last);
        expect((last - front) / 0.1).toBeLessThanOrEqual(meeting.kind === 'through' ? MEETING.through.speed[1] + 1e-6 : 13);
        last = front;
      }
    }
  });

  it('runs through at 45 to 60 km/h: a few seconds’ wall of windows, all of it while we stand', () => {
    for (const { meeting } of of('through')) {
      expect(meeting.speed * 3.6).toBeGreaterThanOrEqual(45);
      expect(meeting.speed * 3.6).toBeLessThanOrEqual(60);
      const beside = times.filter((t) => hides(meetingFront(meeting, t)));
      expect(beside.length / 10).toBeGreaterThan(2);
      expect(beside.length / 10).toBeLessThan(4);
      expect(hides(meetingFront(meeting, 0)) || hides(meetingFront(meeting, STATION_DWELL_S))).toBe(false);
    }
  });

  it('comes in and stands beside us before we leave, and is still there as we do', () => {
    for (const { meeting } of of('stops')) {
      expect(meetingFront(meeting, 0)).toBeGreaterThan(MEETING.reach);
      expect(meetingFront(meeting, STATION_DWELL_S - 3)).toBe(MEETING.rest.stops);
      expect(meetingFront(meeting, STATION_DWELL_S)).toBe(MEETING.rest.stops);
    }
  });

  it('waits there as we come in, and is gone before we leave', () => {
    for (const { meeting } of of('waits')) {
      expect(meetingFront(meeting, 0)).toBe(MEETING.rest.waits);
      expect(meetingFront(meeting, 3)).toBe(MEETING.rest.waits);
      expect(meetingFront(meeting, STATION_DWELL_S - 3) + OTHER_TRAIN_M).toBeLessThan(-WINDOW_HALF_WIDTH_M);
    }
  });

  it('leaves the name board open to read for a good while of the stop, five seconds or more at a stretch', () => {
    for (const { meeting } of all) {
      let open = 0;
      let longest = 0;
      for (const t of times) {
        open = hides(meetingFront(meeting, t)) ? 0 : open + 0.1;
        longest = Math.max(longest, open);
      }
      expect(longest, meeting.kind).toBeGreaterThan(5);
    }
  });

  it('keeps clear of our own train and of the platform, on the straight of the loop wherever it can be seen', () => {
    // Its body between the two: a gauge's width clear of ours, and the platform's edge past its own gauge.
    expect(OTHER_TRAIN_HALF_WIDTH_M).toBeLessThan(GAUGE_BODY_HALF_WIDTH);
    expect(LOOP_TRACK_SPACING_M - OTHER_TRAIN_HALF_WIDTH_M).toBeGreaterThan(GAUGE_BODY_HALF_WIDTH + 0.5);
    expect(OTHER_TRAIN_HALF_WIDTH_M).toBeLessThan(PLATFORM_EDGE_LATERAL_M - 0.1);
    for (const { station, meeting } of all) {
      if (meeting.kind !== 'through') {
        // Standing, all of it is before the platform.
        const front = station.stop + MEETING.rest[meeting.kind];
        expect(front).toBeGreaterThan(station.start);
        expect(front + OTHER_TRAIN_M).toBeLessThan(station.end);
      }
      // From our seat at the stop its near side is seen this far out: there the loop is straight.
      for (const x of [-12, 0, 12]) expect(loopLateral(station, station.stop + x)).toBe(LOOP_TRACK_SPACING_M);
    }
  });
});

describe('the watch that follows the ride', () => {
  /** The ride from 300 m before a station until 300 m past it. */
  function meet({ seed, station }: Met, dt: number, reduced = false): { t: number; state: string; ahead: number | null; stood: number }[] {
    const ride = new Ride({ distance: station.stop - 300, stops: (after) => nextStop(seed, after) });
    const watch = new MeetingWatch(seed);
    const out = [];
    for (let i = 0; ride.distance < station.stop + 300; i++) {
      ride.update(dt);
      watch.update(ride, reduced);
      out.push({ t: i * dt, state: ride.state, ahead: watch.front === null ? null : watch.front - ride.distance, stood: ride.stood });
    }
    return out;
  }

  it('brings each kind in and takes it away, with nothing left behind, at any frame rate', () => {
    for (const kind of KINDS) {
      const met = of(kind)[3]!;
      const runs = [meet(met, 1 / 60), meet(met, 1 / 24)];
      for (const run of runs) {
        expect(run[0]!.ahead).toBeNull();
        expect(run.at(-1)!.ahead).toBeNull();
        const there = run.filter((s) => s.ahead !== null);
        expect(there.length).toBeGreaterThan(10);
        // Seen moving in or out only far from our window, never put there or taken away beside it.
        for (const end of [there[0]!, there.at(-1)!]) expect(Math.min(Math.abs(end.ahead!), Math.abs(end.ahead! + OTHER_TRAIN_M)), kind).toBeGreaterThan(MEETING.reach - 2);
        // No jump on the way: neither train is faster than 60 km/h.
        const dt = run[1]!.t - run[0]!.t;
        for (let i = 1; i < run.length; i++) if (run[i]!.ahead !== null && run[i - 1]!.ahead !== null) expect(Math.abs(run[i]!.ahead! - run[i - 1]!.ahead!)).toBeLessThan(17 * dt + 1e-9);
      }
      const at = (run: (typeof runs)[number], stood: number): number | null => run.find((s) => s.state === 'STOPPED' && s.stood >= stood)!.ahead;
      for (const stood of [5, 9, 15]) {
        const [a, b] = runs.map((run) => at(run, stood)) as [number | null, number | null];
        if (a === null || b === null) expect(a === b || Math.min(Math.abs(a ?? b ?? 0), 99) > MEETING.reach - 2).toBe(true);
        else expect(Math.abs(a - b)).toBeLessThan(0.8);
      }
    }
  });

  it('leaves first only when we do not, and is left standing when we do', () => {
    const waits = meet(of('waits')[0]!, 1 / 30);
    expect(waits.some((s) => s.state === 'BRAKING' && s.ahead !== null)).toBe(true);
    expect(waits.some((s) => s.state === 'DEPARTING' && s.ahead !== null)).toBe(false);
    const stops = meet(of('stops')[0]!, 1 / 30);
    expect(stops.some((s) => s.state === 'BRAKING' && s.ahead !== null)).toBe(false);
    expect(stops.some((s) => s.state === 'DEPARTING' && s.ahead !== null)).toBe(true);
  });

  it('holds while the ride is paused, and goes on from there', () => {
    const { seed, station } = of('through')[0]!;
    const ride = new Ride({ distance: station.stop - 5, speed: 2.4, stops: (after) => nextStop(seed, after) });
    const watch = new MeetingWatch(seed);
    while (ride.stood < 8) ride.update(1 / 60);
    watch.update(ride, false);
    const front = watch.front;
    ride.pause();
    for (let i = 0; i < 600; i++) {
      ride.update(1 / 60);
      watch.update(ride, false);
    }
    expect(watch.front).toBe(front);
    ride.resume();
    ride.update(1 / 60);
    watch.update(ride, false);
    expect(watch.front).toBeLessThan(front!);
  });

  it('knows nothing of a station that is passed or jumped to without a stop, but of the train that waits there', () => {
    for (const kind of KINDS) {
      const { seed, station } = of(kind)[1]!;
      const watch = new MeetingWatch(seed);
      watch.update({ distance: station.stop, stoodAt: null, stood: 0 }, false);
      expect(watch.front !== null).toBe(kind === 'waits');
      // Nor does the time stood at the station before count here.
      watch.update({ distance: station.stop, stoodAt: station.stop - 2500, stood: STATION_DWELL_S }, false);
      expect(watch.front !== null).toBe(kind === 'waits');
    }
  });

  it('takes a train away that comes only while we stand, once we are past without having stood (#275)', () => {
    for (const kind of KINDS) {
      for (const { seed, station } of of(kind).slice(0, 20)) {
        // Put there at speed, too near to stop.
        const ride = new Ride({ distance: station.stop - 30, speed: CRUISE_SPEED, stops: (after) => nextStop(seed, after) });
        const watch = new MeetingWatch(seed);
        while (ride.distance < station.loop!.end + 50) {
          ride.update(1 / 20);
          watch.update(ride, false);
          if (kind !== 'waits') expect(watch.front).toBeNull();
          // Nor is it heard.
          if (ride.distance > station.stop) expect(watch.meeting?.kind).toBe(kind === 'waits' ? kind : undefined);
        }
      }
    }
  });

  it('heeds a change to reduced motion at the next train, not in the middle of one', () => {
    const { seed, station } = of('through')[0]!;
    const watch = new MeetingWatch(seed);
    const at = (stood: number) => ({ distance: station.stop, stoodAt: station.stop, stood });
    watch.update(at(8.2), false);
    expect(watch.front).not.toBeNull();
    watch.update(at(8.3), true);
    expect(watch.meeting!.kind).toBe('through');
    watch.update(at(0), false);
    watch.update(at(0), true);
    expect(watch.meeting!.kind).toBe('stops');
  });

  it('puts no train before us, nor takes one away, by a change to or from reduced motion at any moment of a stop', () => {
    for (const met of KINDS.flatMap((kind) => of(kind).slice(0, 3))) {
      const { seed, station } = met;
      for (const first of [false, true]) {
        for (let change = 0; change < STATION_DWELL_S; change += 0.25) {
          const watch = new MeetingWatch(seed);
          const seen: { stood: number; ahead: number | null }[] = [];
          let kindAtChange: MeetingKind | undefined;
          for (let i = 0; i <= STATION_DWELL_S * 20; i++) {
            const stood = i / 20;
            const nearBefore = watch.front !== null;
            watch.update({ distance: station.stop, stoodAt: station.stop, stood }, stood < change ? first : !first);
            if (stood >= change && kindAtChange === undefined && !nearBefore) kindAtChange = watch.meeting?.kind;
            seen.push({ stood, ahead: watch.front === null ? null : watch.front - station.stop });
          }
          const where = `${met.meeting.kind}, ${first ? 'off' : 'on'} at ${change} s`;
          for (let i = 1; i < seen.length; i++) {
            const [a, b] = [seen[i - 1]!.ahead, seen[i]!.ahead];
            if (a !== null && b !== null) expect(Math.abs(a - b), where).toBeLessThan(1);
            // It comes or goes only at the end of its reach, never beside us.
            else if (a !== b) expect(Math.min(Math.abs((a ?? b)!), Math.abs((a ?? b)! + OTHER_TRAIN_M)), where).toBeGreaterThan(MEETING.reach - 1.5);
          }
          // Turned on before it is near, none runs through.
          if (!first) expect(kindAtChange, where).not.toBe('through');
        }
      }
    }
  });
});

describe('a ride that a link opens near a station (#275)', () => {
  /** As main.ts opens it: standing at the station, or as a ride would be there. */
  function open(seed: number, place: number, targetSpeed: number): Ride {
    const at = stopAt(seed, place);
    return new Ride({ distance: place, targetSpeed, stops: (after) => nextStop(seed, after), ...(at ? { startAt: at, startDwell: openingDwell(seed, at) } : {}) });
  }
  // Big seeds and small ones: a station of each kind of meeting and one with none, and the one a ride opens at, before distance 0.
  const seeds = [1, 7, 911, 0x7fffffff, 0x80000000, 0xffffffff, ...Array.from({ length: 6 }, (_, i) => hash(275, i))];
  const near = seeds.flatMap((seed) => [
    { seed, station: openingStation(seed) },
    ...[...KINDS, undefined].map((kind) => {
      let station = nextStop(seed, 5000);
      while (meetingAt(seed, station)?.kind !== kind) station = nextStop(seed, station.stop);
      return { seed, station };
    }),
  ]);

  for (const [pace, targetSpeed] of [['at the usual speed', CRUISE_SPEED], ['at the slower one of reduced motion', REDUCED_MOTION_SPEED]] as const) {
    it(`stops there, and meets its train as any ride does, from each second of the approach, the stop and the departure, ${pace}`, () => {
      const reduced = targetSpeed === REDUCED_MOTION_SPEED;
      const met = new Set<string>();
      for (const { seed, station } of near) {
        // From some seconds before the brakes until it is away.
        const reach = targetSpeed ** 2 / (2 * STATION_BRAKE_DECEL) + 5 * targetSpeed;
        const came = open(seed, station.stop - reach, targetSpeed);
        while (came.distance < station.stop + reach) {
          for (let i = 0; i < 10; i++) came.update(1 / 10);
          // The link's own rounding.
          const place = Math.round(came.distance);
          const ride = open(seed, place, targetSpeed);
          const watch = new MeetingWatch(seed);
          watch.update(ride, reduced);
          const where = `seed ${seed}, ${place - station.stop} m from the stop, ${ride.state}`;
          let front = watch.front;
          let stands = ride.state === 'STOPPED';
          for (let i = 0; i < 10 * 90 && ride.distance < station.stop + 70; i++) {
            ride.update(1 / 10);
            watch.update(ride, reduced);
            stands ||= ride.state === 'STOPPED';
            if (watch.front !== null && front !== null) {
              const kind = watch.meeting!.kind;
              met.add(kind);
              // It holds still only at its place beside the platform.
              if (watch.front === front) expect(kind !== 'through' && Math.abs(front - station.stop - MEETING.rest[kind]) < 1e-6, `${where}: ${kind} held at ${front - station.stop}`).toBe(true);
              expect(Math.abs(watch.front - front), where).toBeLessThan(17 / 10);
            }
            front = watch.front;
            if (ride.state === 'STOPPED') expect(ride.distance, where).toBe(station.stop);
          }
          if (place <= station.stop) expect(stands, where).toBe(true);
          expect(ride.distance, where).toBeGreaterThanOrEqual(station.stop + 70);
        }
      }
      expect(met).toEqual(new Set(reduced ? ['stops', 'waits'] : KINDS));
    }, 30_000);
  }

  it('stands as long as the meeting needs, and only briefly where there is none', () => {
    for (const { seed, station } of near) expect(openingDwell(seed, station)).toBe(meetingAt(seed, station) ? STATION_DWELL_S : OPENING_DWELL_S);
    for (const seed of seeds) expect(openingDwell(seed, openingStation(seed))).toBe(OPENING_DWELL_S);
  });
});
