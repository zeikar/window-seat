import { describe, expect, it, vi } from 'vitest';
import { Ride } from '../../sim/Ride';
import { nextStop, openingStation } from '../../world/line';
import { stationName } from '../../world/stationNames';
import { spokenName, wording } from './announcements';
import { Booth, type CrewWorker, type Made, type Order } from './Booth';
import { Crew } from './Crew';
import type { Samples } from './sound';
import { hasRadio } from './timetable';
import { VOICE_RATE } from './voice';

const SEED = 7;
const DT = 1 / 60;
const SECONDS = { arrival: 7, doors: 3, opening: 2, radio: 5 } as const;

/** A worker that makes silence of the right length, when it is told to. */
class FakeWorker implements CrewWorker {
  onmessage: ((event: MessageEvent<Made>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly orders: Order[] = [];
  readonly terminate = vi.fn();
  postMessage(order: Order): void {
    this.orders.push(order);
  }
  make(order: Order): Samples {
    const sound = new Float32Array(SECONDS[order.cue] * VOICE_RATE);
    this.onmessage?.({ data: { nth: order.nth, cue: order.cue, sound } } as MessageEvent<Made>);
    return sound;
  }
}

function onBoard({ prompt = true } = {}) {
  const workers: FakeWorker[] = [];
  const booth = new Booth(SEED, 0.6, () => {
    workers.push(new FakeWorker());
    return workers.at(-1)!;
  });
  const speakers = { play: vi.fn(), hush: vi.fn(), close: vi.fn() };
  const doors = 'left' as const;
  const crew = new Crew({ seed: SEED, stationAfter: (d) => stations(d, doors), opensAt: openingStation(SEED).id, booth, speakers });
  const ride = new Ride({ stops: (d) => nextStop(SEED, d), startAt: openingStation(SEED) });
  let made = 0;
  const run = (until: () => boolean, most = 60 * 900): void => {
    for (let i = 0; !until(); i++) {
      if (i > most) throw new Error('it never came');
      ride.update(DT);
      crew.frame(ride, DT);
      const worker = workers.at(-1);
      if (prompt && worker) for (; made < worker.orders.length; made++) worker.make(worker.orders[made]!);
    }
  };
  return { crew, ride, booth, speakers, workers, run };
}

const known = new Map<number, { id: number; segment: number; stop: number; doors: 'left' }>();
function stations(after: number, doors: 'left'): { id: number; segment: number; stop: number; doors: 'left' } {
  const { id, segment, stop } = nextStop(SEED, after);
  if (!known.has(id)) known.set(id, { id, segment, stop, doors });
  return known.get(id)!;
}

describe('the crew', () => {
  it("orders the opening line first, and the next station's once the train has left", () => {
    const { ride, run, workers } = onBoard();
    run(() => ride.state === 'DEPARTING');
    expect(workers).toHaveLength(1);
    const first = openingStation(SEED);
    const second = nextStop(SEED, first.stop);
    const [opening, ...rest] = workers[0]!.orders;
    expect(opening).toMatchObject({ cue: 'opening', station: first.segment, seed: SEED, muffle: 0.6, doors: 'left' });
    expect(rest.map((o) => o.cue)).toEqual([...(hasRadio(SEED, second.id) ? ['radio'] : []), 'arrival', 'doors']);
    expect(rest.every((o) => o.station === second.segment && o.doors === 'left')).toBe(true);
    // Nothing more is asked for on the way.
    run(() => ride.state === 'BRAKING');
    expect(workers[0]!.orders).toHaveLength(1 + rest.length);
  });

  it('calls each station by the name on its board (#248)', () => {
    const { ride, run, workers } = onBoard();
    for (let i = 0; i < 4; i++) {
      run(() => ride.state === 'BRAKING');
      const ahead = nextStop(SEED, ride.distance);
      const order = workers[0]!.orders.filter((o) => o.cue === 'arrival').at(-1)!;
      // The boards' names are `stationName(seed, segment)` (world/stations.test.ts).
      const { text } = wording({ ...order, line: 'arrival' });
      expect(text).toContain(`、${spokenName(stationName(SEED, ahead.segment))}、`);
      run(() => ride.state === 'DEPARTING');
    }
  });

  it('plays each line when its time has come', () => {
    const { ride, run, speakers } = onBoard();
    run(() => ride.state === 'DEPARTING');
    expect(speakers.play).toHaveBeenCalledTimes(1);
    expect(speakers.play.mock.lastCall![0]).toHaveLength(SECONDS.opening * VOICE_RATE);
    run(() => ride.state === 'BRAKING');
    expect(speakers.play.mock.lastCall![0]).toHaveLength(SECONDS.arrival * VOICE_RATE);
    run(() => ride.state === 'DEPARTING');
    expect(speakers.play.mock.lastCall![0]).toHaveLength(SECONDS.doors * VOICE_RATE);
  });

  it('is silent when turned off, and cuts off what is being said', () => {
    const { crew, ride, run, speakers } = onBoard();
    run(() => ride.state === 'DEPARTING');
    crew.on = false;
    expect(speakers.hush).toHaveBeenCalled();
    speakers.play.mockClear();
    run(() => ride.state === 'STOPPED');
    expect(speakers.play).not.toHaveBeenCalled();
    // On again while the train stands: the station's own lines once more, not one it has missed.
    crew.on = true;
    run(() => ride.state === 'DEPARTING');
    run(() => ride.state === 'BRAKING');
    expect(speakers.play.mock.lastCall![0]).toHaveLength(SECONDS.arrival * VOICE_RATE);
  });

  it('cuts a line off when the ride is put elsewhere, and asks for the lines of where it is now', () => {
    const { ride, run, speakers, workers } = onBoard();
    run(() => ride.state === 'DEPARTING');
    const before = workers[0]!.orders.length;
    speakers.hush.mockClear();
    ride.distance += 30_000;
    ride.resetStops();
    const { segment } = nextStop(SEED, ride.distance);
    run(() => speakers.hush.mock.calls.length > 0, 2);
    expect(workers[0]!.orders.slice(before).map((o) => o.station)).toContain(segment);
  });

  it('rides on without a line whose worker is late or broken', () => {
    const { ride, run, speakers, workers, booth } = onBoard({ prompt: false });
    run(() => ride.state === 'BRAKING');
    expect(speakers.play).not.toHaveBeenCalled();
    workers[0]!.onerror?.({} as ErrorEvent);
    expect(workers[0]!.terminate).toHaveBeenCalled();
    run(() => ride.state === 'STOPPED');
    run(() => ride.state === 'DEPARTING');
    run(() => workers.length === 2, 2);
    // What the first still sends is no longer wanted.
    workers[0]!.make(workers[0]!.orders.at(-1)!);
    expect(Object.values(booth.lengths).every((s) => s === 0)).toBe(true);
  });

  it('rides on where a browser has no worker to give', () => {
    const booth = new Booth(SEED, 0.6, () => {
      throw new Error('no workers here');
    });
    expect(() => booth.order({ id: 3, segment: 0, stop: 0, doors: 'right' }, ['arrival'])).not.toThrow();
    expect(booth.lengths.arrival).toBe(0);
  });

  it('frees everything when it is closed', () => {
    const { crew, ride, run, speakers, workers } = onBoard();
    run(() => ride.state === 'DEPARTING');
    crew.close();
    expect(workers[0]!.terminate).toHaveBeenCalled();
    expect(speakers.close).toHaveBeenCalled();
  });
});
