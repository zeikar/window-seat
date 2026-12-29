import { describe, expect, it } from 'vitest';
import { OPENING_DWELL_S, SPEED_MAX, SPEED_MIN, STATION_BRAKE_DECEL, STATION_DWELL_S } from '../../config';
import { Ride } from '../../sim/Ride';
import { nextStop, openingStation } from '../../world/line';
import { GUARD_LEAD_S, OPENING_GUARD_LEAD_S } from '../stop/scene';
import { ARRIVAL_LEAD_S, hasRadio, Timetable, type Cue } from './timetable';

const DT = 1 / 60;
const SEED = 7;
const LENGTHS: Record<Cue, number> = { arrival: 8, doors: 3.4, opening: 2, radio: 6 };
const stationAfter = (distance: number) => nextStop(SEED, distance);

interface Given {
  readonly cue: Cue;
  readonly at: number;
  readonly station: number;
}

/** A ride from the station it opens at, the times the train changed its state, and the cues given on the way. */
class Watched {
  readonly ride: Ride;
  readonly timetable = new Timetable(SEED, stationAfter, openingStation(SEED).id);
  readonly given: Given[] = [];
  readonly changes: { readonly state: string; readonly at: number }[] = [];
  lengths = { ...LENGTHS };
  time = 0;

  constructor(targetSpeed = 60 / 3.6) {
    this.ride = new Ride({ targetSpeed, stops: stationAfter, startAt: openingStation(SEED) });
    this.look(0);
  }

  run(seconds: number, dt = DT): this {
    for (const end = this.time + seconds; this.time < end - 1e-9; ) {
      const was = this.ride.state;
      this.ride.update(dt);
      this.time += dt;
      if (this.ride.state !== was) this.changes.push({ state: this.ride.state, at: this.time });
      this.look(dt);
    }
    return this;
  }

  look(dt: number): void {
    const cue = this.timetable.frame(this.ride, dt, this.lengths);
    if (cue) this.given.push({ cue, at: this.time, station: this.timetable.station!.id });
  }

  until(state: string): this {
    for (let i = 0; this.ride.state !== state; i++) {
      if (i > 60 * 600) throw new Error(`never ${state}`);
      this.run(DT);
    }
    return this;
  }

  cues(...only: Cue[]): Given[] {
    return this.given.filter(({ cue }) => only.includes(cue));
  }
}

describe('the timetable', () => {
  it.each([SPEED_MIN, 60 / 3.6, SPEED_MAX])('announces each station a fixed time before the brakes, at %f m/s, and is done before the train stands', (speed) => {
    const seen = new Watched(speed).run(2000);
    const brakes = seen.changes.filter((c) => c.state === 'BRAKING');
    const arrivals = seen.cues('arrival');
    expect(brakes.length).toBeGreaterThan(2);
    brakes.forEach(({ at }, i) => {
      expect(Math.abs(at - arrivals[i]!.at - ARRIVAL_LEAD_S)).toBeLessThan(0.05);
      const stands = seen.changes.find((c) => c.state === 'STOPPED' && c.at > at);
      if (stands) expect(arrivals[i]!.at + LENGTHS.arrival).toBeLessThan(stands.at);
    });
    // Each is about the station the train is coming to, and no two about the same.
    let at = openingStation(SEED).stop;
    for (const { station } of arrivals) {
      const next = nextStop(SEED, at);
      expect(station).toBe(next.id);
      at = next.stop;
    }
  });

  it('ends the doors line well before the train starts, and has a short one in the six seconds of the opening station', () => {
    const seen = new Watched().run(600);
    const starts = seen.changes.filter((c) => c.state === 'DEPARTING');
    const doors = seen.cues('doors', 'opening');
    expect(starts[0]!.at).toBeCloseTo(OPENING_DWELL_S, 1);
    expect(doors[0]!.at).toBeCloseTo(OPENING_DWELL_S - OPENING_GUARD_LEAD_S - LENGTHS.opening, 1);
    expect(doors.map((d) => d.cue)).toEqual(['opening', ...Array<string>(doors.length - 1).fill('doors')]);
    expect(starts.length).toBeGreaterThan(2);
    starts.forEach(({ at }, i) => {
      const { cue, at: said } = doors[i]!;
      expect(Math.abs(at - (i === 0 ? OPENING_GUARD_LEAD_S : GUARD_LEAD_S) - said - LENGTHS[cue])).toBeLessThan(0.05);
    });
    expect(doors[1]!.station).toBe(seen.cues('arrival')[0]!.station);
  });

  it('keeps the radio for some of the stations, and well clear of the guard', () => {
    const seen = new Watched().run(6000);
    const radios = seen.cues('radio');
    const arrivals = seen.cues('arrival');
    expect(radios.length).toBeGreaterThan(arrivals.length / 8);
    expect(radios.length).toBeLessThan(arrivals.length / 1.5);
    for (const { station } of radios) expect(hasRadio(SEED, station)).toBe(true);
    seen.given.forEach(({ cue, at }, i) => {
      const next = seen.given[i + 1];
      if (next) expect(next.at).toBeGreaterThan(at + LENGTHS[cue]);
    });
  });

  it('says a line once though the rider slows down and speeds up again', () => {
    const seen = new Watched().until('DEPARTING');
    while (seen.cues('arrival').length === 0) seen.run(DT);
    seen.ride.setTargetSpeed(SPEED_MIN);
    seen.run(5);
    seen.ride.setTargetSpeed(SPEED_MAX);
    seen.until('STOPPED');
    expect(seen.cues('arrival')).toHaveLength(1);
  });

  describe('when the rider speeds up while the radio speaks, and the arrival falls due in the middle of it (#277)', () => {
    /** Slowly on to a station with a radio, and at full speed from a moment after it began. */
    const hurried = (lengths: Partial<Record<Cue, number>> = {}): { seen: Watched; radio: Given } => {
      const seen = new Watched(SPEED_MIN);
      while (seen.cues('radio').length === 0) {
        seen.run(DT);
        if (seen.time > 6000) throw new Error('no radio');
      }
      seen.given.splice(0, seen.given.length - 1);
      seen.lengths = { ...LENGTHS, ...lengths };
      seen.ride.setTargetSpeed(SPEED_MAX);
      return { seen: seen.until('STOPPED'), radio: seen.given[0]! };
    };

    it('says the arrival as soon as the radio is over, once', () => {
      const { seen, radio } = hurried();
      const arrivals = seen.cues('arrival');
      expect(arrivals).toHaveLength(1);
      expect(arrivals[0]!.station).toBe(radio.station);
      // Its own moment came sooner: it is said the frame the radio ends, not at that moment nor much later.
      const brakes = seen.changes.filter((c) => c.state === 'BRAKING').at(-1)!;
      expect(brakes.at - ARRIVAL_LEAD_S).toBeLessThan(radio.at + LENGTHS.radio - 0.5);
      expect(Math.abs(arrivals[0]!.at - radio.at - LENGTHS.radio)).toBeLessThan(2 * DT);
      expect(arrivals[0]!.at + LENGTHS.arrival).toBeLessThan(seen.time);
    });

    it('leaves it out if by then it would not be over before the train stands', () => {
      const { seen, radio } = hurried();
      // Just too long for what is left once the radio has ended.
      const arrival = seen.time - radio.at - LENGTHS.radio - 0.5;
      expect(hurried({ arrival }).seen.cues('arrival')).toEqual([]);
      expect(hurried({ arrival: arrival - 1 }).seen.cues('arrival')).toHaveLength(1);
    });
  });

  it('never talks over itself, nor begins what it cannot end, whatever speeds the rider sets', () => {
    const seen = new Watched();
    for (let i = 0; i < 700; i++) {
      seen.ride.setTargetSpeed(i % 3 === 0 ? SPEED_MIN : i % 3 === 1 ? SPEED_MAX : 40 / 3.6);
      seen.run(1 + ((i * 7) % 11));
    }
    seen.given.forEach(({ cue, at }, i) => {
      const next = seen.given[i + 1];
      if (next) expect(next.at).toBeGreaterThanOrEqual(at + LENGTHS[cue] - 1e-6);
      if (cue !== 'arrival') return;
      const stands = seen.changes.find((c) => c.state === 'STOPPED' && c.at > at);
      if (stands) expect(at + LENGTHS.arrival).toBeLessThan(stands.at);
    });
    expect(seen.cues('arrival').length).toBeGreaterThan(5);
  });

  it('passes over a line that is not there in time, and does not say it late', () => {
    const seen = new Watched();
    seen.lengths = { arrival: 0, doors: 0, opening: 0, radio: 0 };
    seen.until('BRAKING').run(1);
    seen.lengths = { ...LENGTHS };
    seen.until('STOPPED');
    expect(seen.given).toEqual([]);
  });

  it('says nothing the ride has jumped past, and takes up with the next station', () => {
    const seen = new Watched().until('RUNNING').run(5);
    const { ride } = seen;
    const { stop, id } = nextStop(SEED, ride.distance);
    // Put down where the brakes begin, past the moment of the announcement.
    ride.distance = stop - ride.speed ** 2 / (2 * STATION_BRAKE_DECEL) - ride.speed * 3;
    ride.resetStops();
    seen.given.length = 0;
    seen.run(DT);
    expect(seen.timetable.jumped).toBe(true);
    seen.until('STOPPED');
    expect(seen.cues('arrival')).toEqual([]);
    seen.until('DEPARTING').until('BRAKING');
    expect(seen.cues('arrival')).toHaveLength(1);
    expect(seen.cues('arrival')[0]!.station).not.toBe(id);
  });

  it('notices a jump back, and one to a platform', () => {
    const seen = new Watched().until('RUNNING').run(10);
    seen.ride.distance -= 100;
    seen.ride.resetStops();
    seen.run(DT);
    expect(seen.timetable.jumped).toBe(true);
    seen.run(DT);
    expect(seen.timetable.jumped).toBe(false);
  });

  it('says the station\'s own line, not the opening one, after a pause at any later stop', () => {
    const seen = new Watched().until('DEPARTING').until('STOPPED').run(3);
    seen.timetable.reset();
    seen.given.length = 0;
    seen.until('DEPARTING');
    expect(seen.given.map(({ cue }) => cue)).toEqual(['doors']);
  });

  it('keeps silent at a stop whose moment passed while it heard no frames', () => {
    const seen = new Watched().until('DEPARTING').until('STOPPED').run(5);
    // Six seconds of the stop go by unheard; the line would have begun in them.
    for (let i = 0; i < 6 / DT; i++) seen.ride.update(DT);
    expect(seen.ride.dwellRemaining).toBeLessThan(STATION_DWELL_S - 10.5);
    seen.given.length = 0;
    seen.until('DEPARTING');
    expect(seen.given).toEqual([]);
  });

  it('is told nothing of what passed while nobody listened', () => {
    const seen = new Watched().until('DEPARTING');
    while (seen.ride.state !== 'BRAKING') seen.ride.update(DT);
    seen.timetable.reset();
    seen.until('STOPPED');
    expect(seen.cues('arrival', 'radio')).toEqual([]);
  });
});
