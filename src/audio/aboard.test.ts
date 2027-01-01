import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENING_DWELL_S, STATION_DWELL_S } from '../config';
import { FEATURE_ID_STRIDE, nextStop, openingStation, type DoorSide, type StationFeature } from '../world/line';
import { showNear } from '../world/fireworks';
import { meetingAt, MeetingWatch, openingDwell } from '../world/meetings';
import { Ride } from '../sim/Ride';
import type { Season } from '../sim/season';
import { aboard, heardWeather } from './aboard';
import type { SoundGraph } from './graph';
import type { Job as OutsideJob } from './outside/Lookout';
import type { Word } from './outside/OutsideSynth';
import { NOWHERE } from './outside/scenery';
import { HOUR_SONGS, songsAt } from './outside/tone';
import { DOOR_CHIME } from './stop/platform';
import { hasMelody, MELODY_MAX_S } from './stop/melody';
import type { StopRequest } from './stop/stage';
import type { Order } from './voice/Booth';
import { guardAnnouncement } from './voice/announcements';

const SEED = 7;
const DT = 1 / 60;
const clock = { currentTime: 0 };
/** What was played, and from when to when. */
let played: { name: string; from: number; to: number }[] = [];
/** When what goes on beyond the doors was let run. */
let beyond: number[] = [];
let workers: FakeWorker[] = [];
/** The season of each stop's sounds asked for. */
let asked: (Season | undefined)[] = [];

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  setTargetAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
}
class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  connect = <T>(to: T): T => to;
  disconnect = (): void => undefined;
}
class FakeBuffer {
  duration: number;
  constructor({ length, sampleRate }: { length: number; sampleRate: number }) {
    this.duration = length / sampleRate;
  }
  copyToChannel = (): void => undefined;
}
/** Each stand-in is told from the others, and from the guard's lines, by its length. */
const PARTS = { open: 1.37, melody: MELODY_MAX_S, whistle: 0.65, chime: DOOR_CHIME.at(-1)![0] + 0.3, shut: 2.41, outside: 14 } as const;
class FakeSource extends FakeNode {
  onended = null;
  private readonly seconds: number;
  readonly loop: boolean;
  constructor(_: unknown, { buffer, loop = false }: { buffer: FakeBuffer; loop?: boolean }) {
    super();
    this.seconds = buffer.duration;
    this.loop = loop;
  }
  start(at = clock.currentTime): void {
    const name = Object.entries(PARTS).find(([, s]) => Math.abs(s - this.seconds) < 1e-3)?.[0] ?? 'guard';
    if (this.loop) beyond.push(at);
    else played.push({ name, from: at, to: at + this.seconds });
  }
  stop = (): void => undefined;
}

/** Makes the guard's real lines, stand-ins of a stop's sounds, and what is found out of the world outside, at once. */
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror = null;
  terminate = vi.fn();
  /** What was asked of it: of which station, and with its doors on which side. */
  readonly asked: { station: number; doors: DoorSide }[] = [];
  constructor() {
    workers.push(this);
  }
  postMessage(job: Order | { nth: number; request: StopRequest } | OutsideJob): void {
    if ('from' in job) return this.onmessage!({ data: { scenery: NOWHERE } });
    if ('song' in job) return this.onmessage!({ data: { songs: { [job.song]: [] } } });
    // The guard goes by the station's number, as its board does; the stop's sounds by its id.
    if ('cue' in job) this.asked.push({ station: job.station, doors: job.doors });
    else {
      asked.push(job.request.season);
      this.asked.push({ station: Math.floor(job.request.station / FEATURE_ID_STRIDE), doors: job.request.doors });
    }
    if ('cue' in job) {
      const { nth, cue, seed, station, doors, muffle } = job;
      if (cue !== 'radio') this.onmessage!({ data: { nth, cue, sound: guardAnnouncement({ seed, station, line: cue, doors }, muffle) } });
      return;
    }
    const { opening } = job.request;
    const of = (seconds: number): Float32Array[] => [0, 1].map(() => new Float32Array(Math.round(seconds * 32000)));
    const names = opening ? (['chime', 'shut', 'outside'] as const) : (Object.keys(PARTS) as (keyof typeof PARTS)[]);
    this.onmessage!({ data: { nth: job.nth, sounds: Object.fromEntries(names.map((name) => [name, of(PARTS[name])])) } });
  }
}

beforeEach(() => {
  played = [];
  beyond = [];
  workers = [];
  asked = [];
  clock.currentTime = 0;
  for (const name of ['GainNode', 'BiquadFilterNode', 'ConvolverNode']) vi.stubGlobal(name, FakeNode);
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('AudioBufferSourceNode', FakeSource);
  vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

/** The ride from the station it opens at (or from another that a link opens it at), or from shortly before `station` or another way from its stop, with the trains it meets. */
function riding({ station, from = -400, first = openingStation(SEED), reduced = false, season = 'summer' }: { station?: StationFeature; from?: number; first?: StationFeature; reduced?: boolean; season?: Season } = {}) {
  const dwell = openingDwell(SEED, first);
  const ride = new Ride({ stops: (d) => nextStop(SEED, d), ...(station ? { distance: station.stop + from } : { startAt: first, startDwell: dwell }) });
  const meeting = new MeetingWatch(SEED);
  const motion = { reduced };
  const outside = { season };
  const words: Word[] = [];
  const graph = { context: clock, beside: new FakeNode(), ride: new FakeNode(), pass: (word: Word) => void words.push(word) } as unknown as SoundGraph;
  const crew = aboard(graph, { ride, seed: SEED, stationAfter: (d) => nextStop(SEED, d), opensAt: station ? null : first.id, openingDwell: dwell, hour: () => 'day', season: () => outside.season, meeting });
  const run = (until: () => boolean): void => {
    for (let i = 0; !until(); i++) {
      if (i > 60 * 1200) throw new Error('it never came');
      clock.currentTime += DT;
      ride.update(DT);
      meeting.update(ride, motion.reduced);
      crew.frame(DT);
    }
  };
  return { ride, crew, run, words, motion, graph, outside };
}

describe('the weather as it is heard (#365)', () => {
  it('has no rain and no wet in winter, under the same sky, and is the weather itself in every other season', () => {
    const weather = { overcast: 1, rain: 0.8, wet: 0.6, opening: 0.2, tear: 0.4 };
    let season: Season = 'winter';
    const heard = heardWeather(weather, () => season);
    expect({ ...heard }).toEqual({ ...weather, rain: 0, wet: 0 });
    for (season of ['summer', 'autumn', 'spring'] as const) expect({ ...heard }).toEqual(weather);
    weather.rain = 0.3;
    expect(heard.rain).toBe(0.3);
  });
});

describe('the guard and the station together', () => {
  it('take turns: from the opening through five stops nothing said, sung or rung falls on another', () => {
    const { ride, run } = riding();
    const melodies: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      played = [];
      run(() => ride.state === 'DEPARTING');
      const stop = [...played].filter(({ name }) => name !== 'open').sort((a, b) => a.from - b.from);
      const melody = hasMelody(SEED, nextStop(SEED, ride.distance - 100).id);
      if (i > 0) melodies.push(melody);
      // The arrival is said on the way; the rest is this stop's.
      expect(stop.map(({ name }) => name)).toEqual(i === 0 ? ['guard', 'chime', 'shut'] : ['guard', ...(melody ? ['melody'] : []), 'guard', 'whistle', 'chime', 'shut']);
      for (const [n, { from }] of stop.entries()) if (n > 0) expect(from).toBeGreaterThanOrEqual(stop[n - 1]!.to - 0.02);
      run(() => ride.state === 'RUNNING');
    }
    expect(new Set(melodies).size).toBe(2);
  }, 30_000);

  it('are both told the side the doors open on at the station itself: the left where the window looks across the loop (#168)', () => {
    const { ride, run } = riding();
    const sides = new Map<number, DoorSide>();
    for (let i = 0; i < 3; i++) {
      run(() => ride.state === 'STOPPED');
      const station = nextStop(SEED, ride.distance - 100);
      sides.set(station.segment, station.doors);
      run(() => ride.state === 'RUNNING');
    }
    expect(new Set(sides.values())).toEqual(new Set(['left', 'right']));
    // The one that looks out for what passes is told of no doors.
    const told = workers.filter(({ asked }) => asked.length > 0);
    expect(told).toHaveLength(2);
    for (const { asked } of told) {
      const heard = asked.filter(({ station }) => sides.has(station));
      expect(new Set(heard.map(({ station }) => station)).size).toBe(sides.size);
      for (const { station, doors } of heard) expect(doors, `station ${station}`).toBe(sides.get(station));
    }
  }, 30_000);

  it('leave the melody out where a train runs through, and only there: with less motion it stops, and the melody is played (#184)', () => {
    let station = nextStop(SEED, 0);
    while (meetingAt(SEED, station)?.kind !== 'through' || !hasMelody(SEED, station.id)) station = nextStop(SEED, station.stop);
    for (const reduced of [false, true]) {
      played = [];
      const { ride, run, words, motion } = riding({ station, reduced });
      run(() => ride.state === 'STOPPED');
      run(() => ride.dwellRemaining < STATION_DWELL_S - 1);
      // The setting changes too late to change what the station plays.
      motion.reduced = !reduced;
      run(() => ride.state === 'DEPARTING');
      expect(played.map(({ name }) => name).includes('melody')).toBe(reduced);
      // The audio thread is told of the train that comes, and where we stand.
      expect(words.filter((word) => word.meeting).at(0)!.meeting).toEqual({ ...meetingAt(SEED, station, reduced), stop: station.stop });
    }
  }, 30_000);

  it('hold the doors open where a link opens the ride with a train to meet, and shut them just before it leaves (#275)', () => {
    let station = nextStop(SEED, 0);
    while (meetingAt(SEED, station)?.kind !== 'stops') station = nextStop(SEED, station.stop);
    for (const [first, dwell] of [[openingStation(SEED), OPENING_DWELL_S], [station, STATION_DWELL_S]] as const) {
      played = [];
      beyond = [];
      clock.currentTime = 0;
      const { ride, run, graph } = riding({ first });
      run(() => ride.stood > dwell - 4);
      expect(graph.doors).toBe(1);
      // What sings outside is heard through them from the first.
      expect(beyond).toHaveLength(1);
      expect(beyond[0]).toBeLessThan(0.1);
      run(() => ride.state === 'DEPARTING');
      expect(clock.currentTime).toBeCloseTo(dwell, 1);
      const stop = [...played].sort((a, b) => a.from - b.from);
      expect(stop.map(({ name }) => name)).toEqual(['guard', 'chime', 'shut']);
      expect(dwell - stop[2]!.from).toBeCloseTo(2.6, 1);
      for (const [n, { from }] of stop.entries()) if (n > 0) expect(from).toBeGreaterThanOrEqual(stop[n - 1]!.to - 0.02);
    }
  });

  it('say and ring nothing where a link opens the ride drawing away from the station it began at, and are ready at the next (#275, #279)', () => {
    const first = openingStation(SEED);
    const { ride, run, graph } = riding({ station: first, from: 5 });
    expect(ride.state).toBe('DEPARTING');
    run(() => ride.state === 'RUNNING');
    expect(played).toEqual([]);
    expect(beyond).toEqual([]);
    expect(graph.doors).toBe(0);
    run(() => ride.state === 'STOPPED');
    expect(ride.distance).toBe(nextStop(SEED, first.stop).stop);
    run(() => ride.state === 'DEPARTING');
    // It is a stop like any other, not the short one of an opening.
    expect([...played].sort((a, b) => a.from - b.from).map(({ name }) => name).filter((name) => name !== 'melody')).toEqual(['guard', 'open', 'guard', 'whistle', 'chime', 'shut']);
  });

  it("tell the audio thread how far the station's doors stand open, for the rain beyond them (#191)", () => {
    const { ride, run, graph } = riding();
    run(() => ride.state === 'STOPPED' && ride.dwellRemaining < 4);
    expect(graph.doors).toBe(1);
    run(() => ride.state === 'RUNNING');
    expect(graph.doors).toBe(0);
    run(() => ride.state === 'STOPPED');
    expect(graph.doors).toBe(0);
    run(() => ride.dwellRemaining < STATION_DWELL_S / 2);
    expect(graph.doors).toBe(1);
  });

  it('all go by the season outside (#365)', () => {
    const { ride, run, words, outside } = riding({ season: 'winter' });
    run(() => ride.state === 'RUNNING');
    expect(words[0]).toEqual({ hour: songsAt('day', 'winter') });
    expect(new Set(asked)).toEqual(new Set(['winter']));
    outside.season = 'autumn';
    run(() => ride.dwellRemaining > 0);
    expect(words).toContainEqual({ hour: songsAt('day', 'autumn') });
    expect(asked.at(-1)).toBe('autumn');
  });

  it('hear the fireworks of the summer alone (#365)', () => {
    const { x } = showNear(SEED, 4000, 3000)!;
    for (const season of ['winter', 'summer'] as const) {
      played = [];
      let time = 0;
      const ride = { distance: x, speed: 0, state: 'RUNNING' } as unknown as Ride;
      const { graph } = riding();
      const crew = aboard(graph, { ride, seed: SEED, stationAfter: (d) => nextStop(SEED, d), opensAt: null, openingDwell: 0, hour: () => 'night', season: () => season, fireworks: { time: () => time, shown: () => 1, calm: () => false } });
      for (; time < 30; time += DT) crew.frame(DT);
      expect(played.length > 0, season).toBe(season === 'summer');
    }
  });

  it('are both gone when the sound is, and so is who looks out for what passes', () => {
    const { crew, ride, run, words } = riding();
    run(() => ride.state === 'DEPARTING');
    expect(workers).toHaveLength(3);
    expect(words).toEqual([{ hour: HOUR_SONGS.day }, { scenery: NOWHERE }, { songs: { cicadas: [] } }]);
    crew.hush();
    crew.close();
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
