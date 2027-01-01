import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OPENING_DWELL_S, STATION_DWELL_S } from '../../config';
import { Ride } from '../../sim/Ride';
import { nextStop, openingStation } from '../../world/line';
import { silence } from './kit';
import { hasMelody } from './melody';
import type { Season } from '../../sim/season';
import type { Hour } from './insects';
import type { StopRequest, StopSounds, Stereo } from './stage';
import { Stops } from './Stops';
import { StopSound } from './StopSound';

const SEED = 7;
const DT = 1 / 60;
/** How long the stand-ins of the sounds are (s): as long as anything is heard of the real ones. */
const SECONDS = { open: 2.6, melody: 5.6, whistle: 0.95, chime: 1.1, shut: 2.4, outside: 14 } as const;
type Name = keyof typeof SECONDS;

const clock = { currentTime: 0 };

class FakeParam {
  value = 0;
  /** What it is told to go to, and when. */
  readonly told: [string, number, number][] = [];
  setValueAtTime = (v: number, t: number): void => void this.told.push(['set', v, t]);
  setTargetAtTime = (v: number, t: number): void => void this.told.push(['target', v, t]);
  exponentialRampToValueAtTime = (v: number, t: number): void => void this.told.push(['ramp', v, t]);
  cancelScheduledValues = (t: number): void => void this.told.push(['cancel', 0, t]);
}

class FakeNode {
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  connect = <T>(to: T): T => to;
  disconnect = (): void => undefined;
}

class FakeBuffer {
  constructor(private readonly options: { length: number; sampleRate: number }) {}
  copyToChannel = (): void => undefined;
  get duration(): number {
    return this.options.length / this.options.sampleRate;
  }
}

/** Every sound started, by its length. */
const started: FakeSource[] = [];
class FakeSource extends FakeNode {
  readonly loop: boolean;
  readonly name: Name;
  from = NaN;
  offset = 0;
  until = Infinity;
  onended: (() => void) | null = null;
  constructor(_: unknown, { buffer, loop }: { buffer: FakeBuffer; loop: boolean }) {
    super();
    this.loop = loop;
    this.name = (Object.keys(SECONDS) as Name[]).find((name) => Math.abs(SECONDS[name] - buffer.duration) < 1e-3)!;
  }
  start(at: number, offset: number): void {
    this.from = at;
    this.offset = offset;
    if (!this.loop) this.until = at + SECONDS[this.name] - offset;
    started.push(this);
  }
  stop(at: number): void {
    this.until = Math.min(this.until, at);
  }
  /** Whether it is heard at a time. */
  at = (t: number): boolean => t >= this.from && t < this.until;
}

beforeAll(() => {
  vi.stubGlobal('GainNode', FakeNode);
  vi.stubGlobal('BiquadFilterNode', FakeNode);
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('AudioBufferSourceNode', FakeSource);
});
afterAll(() => vi.unstubAllGlobals());

function sounds({ opening, station }: StopRequest): StopSounds {
  const of = (name: Name): Stereo => [silence(SECONDS[name]), silence(SECONDS[name])];
  const always = { outside: of('outside'), chime: of('chime'), shut: of('shut') };
  if (opening) return always;
  return { ...always, open: of('open'), whistle: of('whistle'), ...(hasMelody(SEED, station) ? { melody: of('melody') } : {}) };
}

function aboard({ late = false } = {}) {
  started.length = 0;
  clock.currentTime = 100;
  const requests: StopRequest[] = [];
  const waiting: (() => void)[] = [];
  const outside: { hour: Hour; season: Season; through: boolean } = { hour: 'day', season: 'summer', through: false };
  const first = openingStation(SEED);
  const ride = new Ride({ stops: (d) => nextStop(SEED, d), startAt: first });
  const stops = new Stops({
    seed: SEED,
    stationAfter: (d) => ({ ...nextStop(SEED, d), doors: 'right' }),
    opensAt: first.id,
    dwell: STATION_DWELL_S,
    openingDwell: OPENING_DWELL_S,
    hour: () => outside.hour,
    season: () => outside.season,
    runsThrough: () => outside.through,
    maker: {
      make: (request, done) => {
        requests.push(request);
        const hand = (): void => done(sounds(request));
        if (late) waiting.push(hand);
        else hand();
      },
      close: vi.fn(),
    },
    sound: new StopSound(clock as unknown as BaseAudioContext, new FakeNode() as unknown as AudioNode),
  });
  /** Everything but the loop outside that was heard while the train moved, and longer than a click's fade after it left. */
  const wrong: string[] = [];
  let moving = 0;
  let listening = true;
  const step = (): void => {
    clock.currentTime += DT;
    ride.update(DT);
    if (listening) stops.frame(ride);
    moving = ride.state === 'STOPPED' ? 0 : moving + DT;
    if (moving > 0.12) wrong.push(...heard().filter((name) => name !== 'outside'));
  };
  const heard = (): Name[] => started.filter((s) => s.at(clock.currentTime)).map((s) => s.name);
  const run = (until: () => boolean): void => {
    for (let i = 0; !until(); i++) {
      if (i > 60 * 1200) throw new Error('it never came');
      step();
    }
  };
  const seconds = (s: number): void => {
    for (let i = 0; i < Math.round(s / DT); i++) step();
  };
  return { ride, stops, outside, requests, waiting, wrong, heard, run, seconds, listen: (on: boolean) => { listening = on; if (!on) stops.hold(); } };
}

/** When each sound of the last layout began, or would have (s after the train stood). */
const begun = (stood: number): Partial<Record<Name, number>> => Object.fromEntries(started.filter((s) => !s.loop).map((s) => [s.name, s.from - s.offset - stood]));

describe('the sounds of a stop, against the ride', () => {
  it('are heard in full at every stop, and never while the train moves', () => {
    const { ride, run, wrong, requests } = aboard();
    run(() => ride.state === 'DEPARTING');
    expect(started.filter((s) => !s.loop).map((s) => s.name)).toEqual(['chime', 'shut']);
    for (let i = 0; i < 3; i++) {
      run(() => ride.state === 'BRAKING');
      started.length = 0;
      run(() => ride.state === 'STOPPED');
      const stood = clock.currentTime;
      run(() => ride.state === 'DEPARTING');
      const names = started.map((s) => s.name);
      expect(names.filter((n) => n !== 'melody')).toEqual(['open', 'whistle', 'chime', 'shut', 'outside']);
      expect(names.includes('melody')).toBe(hasMelody(SEED, requests[i + 1]!.station));
      // All over before the train goes, by themselves: nothing was cut off.
      for (const s of started) if (!s.loop) expect(s.until).toBeLessThan(clock.currentTime);
      expect(begun(stood).shut).toBeCloseTo(STATION_DWELL_S - 2.95, 1);
    }
    expect(wrong).toEqual([]);
    expect(requests.map((r) => r.opening)).toEqual([true, false, false, false, false].slice(0, requests.length));
    expect(new Set(requests.map((r) => r.station)).size).toBe(requests.length);
  });

  it('are joined where they are when the sound comes on in the middle', () => {
    const whole = aboard();
    whole.run(() => whole.ride.state === 'RUNNING');
    whole.run(() => whole.ride.state === 'BRAKING');
    started.length = 0;
    whole.run(() => whole.ride.state === 'STOPPED');
    const all = begun(clock.currentTime);

    const { ride, run, seconds, listen } = aboard();
    listen(false);
    run(() => ride.state === 'RUNNING');
    run(() => ride.state === 'STOPPED');
    const stood = clock.currentTime;
    seconds(15.6);
    listen(true);
    seconds(0.1);
    const joined = begun(stood);
    // The doors are on their way: they are taken up in the middle, and what is over is not heard again.
    expect(Object.keys(joined).sort()).toEqual(['shut']);
    expect(joined.shut).toBeCloseTo(all.shut!, 1);
    expect(started.find((s) => s.name === 'shut')!.offset).toBeGreaterThan(0.4);
  });

  it('wait through a pause, and go on where they were', () => {
    const { ride, run, seconds, heard, wrong } = aboard();
    run(() => ride.state === 'BRAKING');
    run(() => ride.state === 'STOPPED');
    seconds(2);
    expect(heard()).toContain('open');
    ride.pause();
    seconds(0.2);
    expect(heard()).toEqual([]);
    seconds(40);
    expect(heard()).toEqual([]);
    started.length = 0;
    ride.resume();
    seconds(0.1);
    expect(heard()).toContain('open');
    expect(started.find((s) => s.name === 'open')!.offset).toBeCloseTo(0.9, 1);
    run(() => ride.state === 'DEPARTING');
    for (const s of started) if (!s.loop) expect(s.until).toBeLessThan(clock.currentTime);
    expect(started.filter((s) => s.name === 'shut')).toHaveLength(1);
    seconds(5);
    expect(wrong).toEqual([]);
  });

  it('are cut off when the ride is put elsewhere, with the doors open or shutting', () => {
    for (const into of [3, 8, 15.5]) {
      const { ride, run, seconds, heard, wrong, requests } = aboard();
      run(() => ride.state === 'BRAKING');
      run(() => ride.state === 'STOPPED');
      seconds(into);
      const before = requests.length;
      ride.distance += 40_000;
      ride.resetStops();
      seconds(0.2);
      expect(heard().filter((n) => n !== 'outside')).toEqual([]);
      seconds(4);
      expect(heard()).toEqual([]);
      expect(requests.slice(before).map((r) => r.station)).toContain(nextStop(SEED, ride.distance).id);
      run(() => ride.state === 'STOPPED');
      seconds(5);
      expect(heard()).toContain('outside');
      expect(wrong).toEqual([]);
    }
  });

  it('are those of the station behind when the ride is put back', () => {
    const { ride, run, requests } = aboard();
    run(() => ride.state === 'BRAKING');
    const [first, second] = [openingStation(SEED), requests.at(-1)!.station];
    run(() => ride.state === 'STOPPED');
    run(() => ride.state === 'RUNNING');
    ride.distance = first.stop + 200;
    ride.resetStops();
    run(() => ride.state === 'STOPPED');
    expect(requests.at(-1)!).toMatchObject({ station: second, opening: false });
  });

  it('do not mind another speed', () => {
    const { ride, run, seconds, wrong } = aboard();
    run(() => ride.state === 'BRAKING');
    ride.setTargetSpeed(30);
    run(() => ride.state === 'STOPPED');
    seconds(16);
    ride.setTargetSpeed(4);
    run(() => ride.state === 'RUNNING');
    ride.setTargetSpeed(28);
    run(() => ride.state === 'STOPPED');
    run(() => ride.state === 'RUNNING');
    expect(wrong).toEqual([]);
  });

  it('come in where the stop is when they are made late, and those of a station left behind never', () => {
    const { ride, run, seconds, waiting } = aboard({ late: true });
    run(() => ride.state === 'BRAKING');
    // The opening station's, long gone.
    waiting.shift()!();
    run(() => ride.state === 'STOPPED');
    const stood = clock.currentTime;
    seconds(10);
    expect(started).toEqual([]);
    waiting.shift()!();
    seconds(0.1);
    expect(started.map((s) => s.name)).toEqual(['whistle', 'chime', 'shut', 'outside']);
    expect(begun(stood).shut).toBeCloseTo(STATION_DWELL_S - 2.95, 1);
  });

  it('are made anew when another hour comes on the way, and while the train brakes (#346)', () => {
    const { ride, run, seconds, outside, requests, heard, wrong } = aboard();
    run(() => ride.state === 'RUNNING');
    const { station } = requests.at(-1)!;
    seconds(5);
    expect(requests.filter((r) => r.station === station)).toHaveLength(1);
    outside.hour = 'golden';
    seconds(5);
    expect(requests.filter((r) => r.station === station).map((r) => r.hour)).toEqual(['day', 'golden']);
    run(() => ride.state === 'BRAKING');
    started.length = 0;
    outside.hour = 'dusk';
    run(() => ride.state === 'STOPPED');
    expect(requests.at(-1)).toMatchObject({ station, hour: 'dusk', opening: false });
    const before = requests.length;
    seconds(3);
    expect(requests).toHaveLength(before);
    // The dusk was there before the train stood: nothing of the golden hour is laid out.
    expect(started.filter((s) => s.name === 'outside')).toHaveLength(1);
    expect(heard()).toContain('outside');
    run(() => ride.state === 'RUNNING');
    expect(requests.at(-1)!.hour).toBe('dusk');
    expect(wrong).toEqual([]);
  });

  it('are made anew when another season comes, as for another hour (#365)', () => {
    const { ride, run, seconds, outside, requests } = aboard();
    run(() => ride.state === 'RUNNING');
    const { station } = requests.at(-1)!;
    seconds(5);
    outside.season = 'winter';
    seconds(5);
    expect(requests.filter((r) => r.station === station).map((r) => r.season)).toEqual(['summer', 'winter']);
  });

  it('change only the insects over when another hour comes while the train stands, and cut and repeat nothing (#346)', () => {
    // Asked for in the stand, or already while it braked and made late; over the melody, and over the shutting doors.
    for (const [from, asks, comes] of [['BRAKING', 0, 5], ['STOPPED', 4, 1], ['STOPPED', 14, 1.5]] as const) {
      const { ride, run, seconds, outside, requests, waiting, heard, wrong } = aboard({ late: true });
      const hand = (): void => { while (waiting.length > 0) waiting.shift()!(); };
      run(() => ride.state === 'RUNNING' && hasMelody(SEED, requests.at(-1)!.station));
      hand();
      run(() => ride.state === 'BRAKING');
      started.length = 0;
      run(() => ride.state === from);
      seconds(asks);
      outside.hour = 'night';
      run(() => ride.state === 'STOPPED');
      seconds(comes);
      expect(requests.at(-1)!.hour).toBe('night');
      expect(started.map((s) => s.name)).toEqual(['open', 'melody', 'whistle', 'chime', 'shut', 'outside']);
      const before = [...started];
      const ends = before.map((s) => s.until);
      const at = clock.currentTime;
      hand();
      // The new loop alone is begun, from nothing, and where the old one is in its round.
      const now = started.filter((s) => !before.includes(s));
      expect(now.map((s) => s.name)).toEqual(['outside']);
      expect(now[0]!.from).toBe(at);
      for (const [i, s] of before.entries()) {
        if (s.loop) {
          expect(s.until).toBeLessThan(at + 4);
          const rounds = (now[0]!.offset - s.offset - (at - s.from)) / SECONDS.outside;
          expect(rounds).toBeCloseTo(Math.round(rounds), 6);
        } else expect(s.until).toBe(ends[i]);
      }
      run(() => ride.state === 'DEPARTING');
      for (const s of started) if (!s.loop) expect(s.until).toBeLessThan(clock.currentTime);
      expect(started.filter((s) => s.loop && s.until === Infinity)).toEqual([]);
      seconds(5);
      expect(heard()).toEqual([]);
      expect(wrong).toEqual([]);
    }
  });

  it('are not held back by another hour while none have come yet: the doors before the right insects (#346)', () => {
    // At the station the ride opens at, its sound just turned on, and at a later one.
    for (const later of [false, true]) {
      const { ride, run, seconds, outside, requests, waiting, wrong } = aboard({ late: true });
      if (later) {
        run(() => ride.state === 'RUNNING');
        // The opening station's, long gone.
        waiting.shift();
        run(() => ride.state === 'STOPPED');
      }
      seconds(0.5);
      outside.hour = 'night';
      seconds(1);
      waiting.shift()!();
      seconds(0.1);
      expect(started.filter((s) => s.name === 'shut')).toHaveLength(1);
      expect(requests.at(-1)!.hour).toBe('night');
      waiting.shift()!();
      seconds(0.1);
      expect(started.filter((s) => s.name === 'shut')).toHaveLength(1);
      expect(started.filter((s) => s.loop)).toHaveLength(2);
      expect(wrong).toEqual([]);
    }
  });

  it('change the insects over smoothly, one hour after another, and leave none behind a pause (#346)', () => {
    started.length = 0;
    clock.currentTime = 100;
    const sound = new StopSound(clock as unknown as BaseAudioContext, new FakeNode() as unknown as AudioNode);
    const stop = { dwell: STATION_DWELL_S, opening: false, melody: true };
    const request: StopRequest = { seed: SEED, station: 3, stop: 9000, doors: 'right', hour: 'day', opening: false };
    sound.station(stop, sounds(request));
    const at = (gone: number, paused = false): void => {
      clock.currentTime = 100 + gone;
      sound.frame({ state: 'STOPPED', dwellRemaining: STATION_DWELL_S - gone, paused });
    };
    const fades = (): [string, number, number][][] => (sound as unknown as { playing: { source: FakeSource; fade: FakeNode }[] }).playing.filter((p) => p.source.loop).map((p) => p.fade.gain.told);
    at(0);
    at(5);
    const { outside } = sound as unknown as { outside: FakeNode };
    const doors = outside.gain.told.length;
    sound.station(stop, sounds(request));
    sound.station(stop, sounds(request));
    // The first goes; the second came and goes; the third comes. None without a glide, and the doors' course untouched.
    expect(fades().map((told) => told.map(([how, to]) => `${how} ${to}`))).toEqual([['target 0', 'target 0'], ['target 1', 'target 0'], ['target 1']]);
    for (const [, , when] of fades().flat()) expect(when).toBe(105);
    expect(outside.gain.told).toHaveLength(doors);
    at(5.1, true);
    expect(started.filter((s) => s.until > 105.1 + 0.12)).toEqual([]);
    // Another hour comes in the pause: it is laid out when the ride goes on.
    started.length = 0;
    sound.station(stop, sounds(request));
    expect(started).toEqual([]);
    at(5.1);
    expect(started.filter((s) => s.loop)).toHaveLength(1);
  });

  it('have no melody where a train runs through (#184), and nothing that changes while the train stands starts or cuts one', () => {
    for (const through of [true, false]) {
      const { ride, run, seconds, outside, requests, heard, wrong } = aboard();
      // On the way to a station with a melody.
      run(() => ride.state === 'RUNNING' && hasMelody(SEED, requests.at(-1)!.station));
      run(() => ride.state === 'BRAKING');
      outside.through = through;
      run(() => ride.state === 'STOPPED');
      // Before it, in the middle of it, and with the stop laid out anew after a pause.
      seconds(1);
      outside.through = !through;
      seconds(3.5);
      expect(heard().includes('melody')).toBe(!through);
      // Nor another hour, whose sounds are made anew (#346).
      outside.hour = 'night';
      seconds(0.5);
      expect(heard().includes('melody')).toBe(!through);
      ride.pause();
      seconds(1);
      ride.resume();
      seconds(0.5);
      expect(heard().includes('melody')).toBe(!through);
      run(() => ride.state === 'DEPARTING');
      expect(new Set(started.map((s) => s.name)).has('melody')).toBe(!through);
      // The next is settled by what it finds.
      run(() => ride.state === 'RUNNING' && hasMelody(SEED, requests.at(-1)!.station));
      run(() => ride.state === 'STOPPED');
      seconds(5);
      expect(heard().includes('melody')).toBe(through);
      expect(wrong).toEqual([]);
    }
  });

  it('are laid out once a stop: a steady ride is not put right', () => {
    const { ride, run } = aboard();
    run(() => ride.state === 'BRAKING');
    started.length = 0;
    run(() => ride.state === 'DEPARTING');
    expect(started.filter((s) => s.name === 'outside')).toHaveLength(1);
  });

  it('have no insects left under a closed sky, and tell how far the doors stand open (#191)', () => {
    started.length = 0;
    const weather = { overcast: 0 };
    const sound = new StopSound(clock as unknown as BaseAudioContext, new FakeNode() as unknown as AudioNode, weather);
    const { fair, grey } = sound as unknown as Record<'fair' | 'grey', FakeNode>;
    const last = (node: FakeNode): number | undefined => node.gain.told.at(-1)?.[1];
    const request: StopRequest = { seed: SEED, station: 3, stop: 9000, doors: 'right', hour: 'night', opening: false };
    sound.station({ dwell: STATION_DWELL_S, opening: false, melody: false }, { ...sounds(request), overcast: sounds(request).outside });
    const at = (gone: number): void => sound.frame({ state: 'STOPPED', dwellRemaining: STATION_DWELL_S - gone, paused: false });
    expect(sound.doors).toBe(0);
    at(0);
    expect(sound.doors).toBe(0);
    at(8);
    expect(sound.doors).toBe(1);
    // Under an open sky nothing is touched.
    expect(last(fair)).toBeUndefined();
    expect(last(grey)).toBeUndefined();
    weather.overcast = 1;
    at(8);
    at(8);
    // Told once, and never without a glide.
    expect(fair.gain.told.map(([how]) => how)).toEqual(['target']);
    expect(last(fair)).toBe(0);
    expect(last(grey)).toBe(1);
    weather.overcast = 0;
    at(8);
    expect(last(fair)).toBe(1);
    expect(last(grey)).toBe(0);
    sound.frame({ state: 'DEPARTING', dwellRemaining: 0, paused: false });
    expect(sound.doors).toBe(0);
  });

  it('stop with the first frame in motion, whoever drives them', () => {
    started.length = 0;
    const sound = new StopSound(clock as unknown as BaseAudioContext, new FakeNode() as unknown as AudioNode);
    const request: StopRequest = { seed: SEED, station: 3, stop: 9000, doors: 'left', hour: 'dusk', opening: false };
    sound.station({ dwell: STATION_DWELL_S, opening: false, melody: true }, sounds(request));
    sound.frame({ state: 'STOPPED', dwellRemaining: 2, paused: false });
    expect(started.some((s) => s.name === 'shut' && s.at(clock.currentTime))).toBe(true);
    sound.frame({ state: 'DEPARTING', dwellRemaining: 0, paused: false });
    expect(started.filter((s) => !s.loop && s.until > clock.currentTime + 0.12)).toEqual([]);
  });
});
