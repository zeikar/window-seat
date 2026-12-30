import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { RAIL_JOINT_SPACING, SOUND_FADE, SOUND_WATCH } from '../config';
import { Ride } from '../sim/Ride';
import type { SoundGraph } from './graph';
import { RideSound } from './RideSound';

vi.mock('./trainWorklet?worker&url', () => ({ default: 'train.js' }));

// A browser's audio, as far as RideSound can see it: what is made, told, put to sleep and freed.

/** An AudioParam that keeps what it was told; a fade is read by where it goes. */
class FakeParam {
  value = 1;
  readonly events: [value: number, time: number][] = [];
  setValueAtTime(value: number, time: number): void {
    this.events.push([value, time]);
  }
  setTargetAtTime(value: number, time: number, tau: number): void {
    expect(tau).toBeGreaterThan(0);
    this.setValueAtTime(value, time);
  }
  cancelScheduledValues(time: number): void {
    while ((this.events.at(-1)?.[1] ?? -1) >= time) this.events.pop();
  }
  get last(): number | undefined {
    return this.events.at(-1)?.[0];
  }
}

class FakeNode extends EventTarget {
  getFloatTimeDomainData(samples: Float32Array): void {
    samples.fill(0).fill(browser.peak, 7, 8);
  }
  readonly gain = new FakeParam();
  connect<T>(to: T): T {
    return to;
  }
}

class FakeTrain extends FakeNode {
  /** The audio thread: what it was told of the time, and a step of it, when it counts. */
  readonly port = {
    counts: false,
    onmessage: null as ((event: { data: number }) => void) | null,
    postMessage(word: { count?: boolean }): void {
      if (word.count !== undefined) this.counts = word.count;
    },
  };
  /** A step the audio thread has played; one on its way when it was told to stop comes all the same. */
  step(dt: number): void {
    this.port.onmessage?.({ data: dt });
  }
  readonly parameters = new Map(['joint', 'past', 'speed', 'accel', 'effort', 'run', 'lamps', 'stood', 'overcast', 'rain', 'wet', 'doors'].map((name) => [name, new FakeParam()]));
  constructor(context: FakeContext) {
    super();
    context.train = this;
  }
}

/** How the next contexts behave. */
let browser: { load: () => Promise<void>; blocked: boolean; peak: number; refuses?: boolean };
let contexts: FakeContext[];

class FakeContext extends EventTarget {
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 1;
  readonly sampleRate = 48_000;
  readonly outputLatency = 0;
  readonly baseLatency = 0.01;
  readonly destination = new FakeNode();
  readonly audioWorklet = { addModule: () => browser.load() };
  train!: FakeTrain;
  wakes = 0;
  constructor() {
    super();
    if (browser.refuses) throw new Error('no context');
    contexts.push(this);
  }
  resume(): Promise<void> {
    this.wakes++;
    // A browser that waits for a gesture never answers.
    if (browser.blocked) return new Promise(() => {});
    if (this.state === 'closed') return Promise.reject(new Error('closed'));
    this.state = 'running';
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    if (this.state === 'closed') return Promise.reject(new Error('closed'));
    this.state = 'suspended';
    return Promise.resolve();
  }
  close(): Promise<void> {
    if (this.state === 'closed') return Promise.reject(new Error('closed'));
    this.state = 'closed';
    return Promise.resolve();
  }
}

class FakePage extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  show(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

let page: FakePage;
let ride: Ride;
let lost: number;
let onUnseen: Mock<(dt: number) => void>;

beforeEach(() => {
  vi.useFakeTimers();
  browser = { load: () => Promise.resolve(), blocked: false, peak: 0.1 };
  contexts = [];
  page = new FakePage();
  ride = new Ride({ distance: 1010 });
  lost = 0;
  onUnseen = vi.fn();
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('AudioWorkletNode', FakeTrain);
  for (const name of ['BiquadFilterNode', 'ConvolverNode', 'GainNode', 'WaveShaperNode', 'AnalyserNode']) vi.stubGlobal(name, FakeNode);
  vi.stubGlobal('AudioBuffer', class {
    private readonly data: Float32Array;
    constructor(options: { length: number }) {
      this.data = new Float32Array(options.length);
    }
    getChannelData(): Float32Array {
      return this.data;
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const make = (volume?: number): RideSound =>
  new RideSound({ ride, seed: 7, page, onUnseen, onLost: () => lost++, ...(volume === undefined ? {} : { volume }) });

/** The level faded to, as RideSound's own last node was told. */
const level = (sound: RideSound): number | undefined => (sound as unknown as { graph: { level: FakeNode } }).graph.level.gain.last;
const told = (context: FakeContext, name: string): number | undefined => context.train.parameters.get(name)!.last;
const fadeOut = (): void => void vi.advanceTimersByTime(SOUND_FADE.outS * 1000 * 10);

/** A frame of the ride and its sound. */
function frame(sound: RideSound): void {
  ride.update(1 / 60);
  sound.frame(1 / 60);
  for (const context of contexts) if (context.state === 'running') context.currentTime += 1 / 60;
}

describe('RideSound', () => {
  it('makes nothing until it is turned on', () => {
    const sound = make();
    frame(sound);
    sound.paused = true;
    sound.volume = 0.5;
    page.show('hidden');
    sound.stop();
    expect(contexts).toHaveLength(0);
    expect(sound.on).toBe(false);
  });

  it('starts silent and fades in to the volume, following the ride', async () => {
    const sound = make(0.6);
    await sound.start();
    const [context] = contexts;
    expect(sound.on).toBe(true);
    expect(context!.state).toBe('running');
    expect(level(sound)).toBe(0.6);
    frame(sound);
    expect(told(context!, 'run')).toBe(1);
    expect(told(context!, 'speed')).toBeCloseTo(ride.speed, 5);
    const events = context!.train.parameters.get('past')!.events.length;
    frame(sound);
    expect(context!.train.parameters.get('past')!.events.length).toBe(events + 1);
  });

  it('tells how long the ride has stood, for the moment it is heard, and holds it while paused (#184)', async () => {
    let stood = 0;
    const sound = new RideSound({ ride, seed: 7, page, onUnseen, stood: () => stood });
    await sound.start();
    frame(sound);
    // On the way the clock of a stop does not run.
    expect(told(contexts[0]!, 'stood') ?? 0).toBe(0);
    ride = new Ride({ distance: 1000, speed: 0, targetSpeed: 0 });
    const still = new RideSound({ ride, seed: 7, page, onUnseen, stood: () => stood });
    await still.start();
    stood = 4;
    frame(still);
    expect(told(contexts[1]!, 'stood')).toBeGreaterThan(4);
    expect(told(contexts[1]!, 'stood')).toBeLessThan(4.3);
    still.paused = true;
    expect(told(contexts[1]!, 'stood')).toBe(4);
  });

  it('tells the weather and the doors as they are, says nothing of them while they stay so, and tells a new sound anew (#191)', async () => {
    const weather = { overcast: 0, rain: 0, wet: 0, opening: 0, tear: 0 };
    let graph: SoundGraph;
    const crew = { frame: vi.fn(), hush: vi.fn(), close: vi.fn() };
    const sound = new RideSound({ ride, seed: 7, page, onUnseen, weather, crew: (made) => ((graph = made), crew) });
    const said = (context: FakeContext): (number | undefined)[] => ['overcast', 'rain', 'wet', 'doors'].map((name) => told(context, name));
    await sound.start();
    for (let i = 0; i < 3; i++) frame(sound);
    // In the clear, after what is told of anew as it wakes, there is nothing to tell.
    expect(said(contexts[0]!).map((x) => x ?? 0)).toEqual([0, 0, 0, 0]);
    const { events } = contexts[0]!.train.parameters.get('rain')!;
    const before = events.length;
    frame(sound);
    expect(events).toHaveLength(before);
    Object.assign(weather, { overcast: 1, rain: 0.5, wet: 0.25 });
    graph!.doors = 0.75;
    frame(sound);
    expect(said(contexts[0]!)).toEqual([1, 0.5, 0.25, 0.75]);
    // Chosen while the ride is paused.
    sound.paused = true;
    weather.rain = 0.8;
    sound.paused = false;
    expect(told(contexts[0]!, 'rain')).toBe(0.8);
    sound.stop();
    await sound.start();
    frame(sound);
    expect(said(contexts[1]!)).toEqual([1, 0.8, 0.25, undefined]);
  });

  it('sounds in a context opened for it, and closes that one', async () => {
    const opened = new FakeContext();
    const sound = make();
    await sound.start(opened as unknown as AudioContext);
    expect(contexts).toEqual([opened]);
    expect(opened.state).toBe('running');
    sound.stop();
    fadeOut();
    expect(opened.state).toBe('closed');
  });

  it('has the crew aboard: heard with the ride, hushed with it, and gone with the sound', async () => {
    const crew = { frame: vi.fn(), hush: vi.fn(), close: vi.fn() };
    const sound = new RideSound({ ride, seed: 7, page, onUnseen, crew: () => crew });
    frame(sound);
    expect(crew.frame).not.toHaveBeenCalled();
    await sound.start();
    frame(sound);
    expect(crew.frame).toHaveBeenCalledExactlyOnceWith(1 / 60);
    expect(crew.hush).not.toHaveBeenCalled();
    // Out of sight it is heard on.
    page.show('hidden');
    frame(sound);
    page.show('visible');
    expect(crew.hush).not.toHaveBeenCalled();
    expect(crew.frame).toHaveBeenCalledTimes(2);
    sound.paused = true;
    expect(crew.hush).toHaveBeenCalledTimes(1);
    sound.stop();
    expect(crew.close).toHaveBeenCalledTimes(1);
    frame(sound);
    expect(crew.frame).toHaveBeenCalledTimes(2);
  });

  it('is one sound however often it is started', async () => {
    const sound = make();
    await Promise.all([sound.start(), sound.start()]);
    await sound.start();
    expect(contexts).toHaveLength(1);
  });

  it('fades out and frees the context when stopped, and starts afresh', async () => {
    const sound = make();
    await sound.start();
    const fading = (sound as unknown as { graph: { level: FakeNode } }).graph.level.gain;
    sound.stop();
    expect(sound.on).toBe(false);
    expect(fading.last).toBe(0);
    expect(contexts[0]!.state).toBe('running');
    fadeOut();
    expect(contexts[0]!.state).toBe('closed');
    // Nothing is left listening.
    page.show('hidden');
    page.show('visible');
    page.dispatchEvent(new Event('pointerdown'));
    expect(contexts[0]!.wakes).toBe(1);
    await sound.start();
    expect(contexts).toHaveLength(2);
    expect(contexts[1]!.state).toBe('running');
  });

  it('changes the volume from where it is, within 0 and 1', async () => {
    const sound = make();
    await sound.start();
    sound.volume = 0.3;
    expect(level(sound)).toBe(0.3);
    sound.volume = 7;
    expect(sound.volume).toBe(1);
    sound.volume = -1;
    expect(level(sound)).toBe(0);
    sound.volume = NaN;
    expect(sound.volume).toBe(1);
  });

  it('fades out and sleeps while the ride is paused, holding the train where it is', async () => {
    const sound = make(0.8);
    await sound.start();
    frame(sound);
    ride.pause();
    sound.paused = true;
    const [context] = contexts;
    expect(level(sound)).toBe(0);
    expect(told(context!, 'run')).toBe(0);
    expect(told(context!, 'joint')! * RAIL_JOINT_SPACING + told(context!, 'past')!).toBeCloseTo(ride.distance, 3);
    expect(context!.state).toBe('running');
    fadeOut();
    expect(context!.state).toBe('suspended');
    // The volume may change meanwhile, unheard.
    sound.volume = 0.4;
    expect(level(sound)).toBe(0);

    ride.resume();
    sound.paused = false;
    expect(context!.state).toBe('running');
    expect(level(sound)).toBe(0.4);
    // Rolling again before the first frame, from the very spot.
    expect(told(context!, 'run')).toBe(1);
    expect(told(context!, 'joint')! * RAIL_JOINT_SPACING + told(context!, 'past')!).toBeCloseTo(ride.distance, 3);
  });

  it('stays awake through a pause shorter than its fade', async () => {
    const sound = make();
    await sound.start();
    sound.paused = true;
    sound.paused = false;
    fadeOut();
    expect(contexts[0]!.state).toBe('running');
    expect(level(sound)).toBe(1);
  });

  it('sounds on out of sight, taking the ride on by the audio’s own clock until it is seen again (#207)', async () => {
    const sound = make(0.8);
    onUnseen.mockImplementation((dt) => {
      ride.update(dt);
      sound.frame(dt);
    });
    await sound.start();
    const { train } = contexts[0]!;
    // Seen, the frames take it on.
    expect(train.port.counts).toBe(false);
    page.show('hidden');
    fadeOut();
    expect(contexts[0]!.state).toBe('running');
    expect(level(sound)).toBe(0.8);
    expect(train.port.counts).toBe(true);
    const from = ride.distance;
    for (let i = 0; i < 20; i++) {
      contexts[0]!.currentTime += 0.05;
      train.step(0.05);
    }
    expect(onUnseen).toHaveBeenCalledTimes(20);
    expect(ride.distance - from).toBeGreaterThan(0.5 * ride.speed);
    expect(told(contexts[0]!, 'run')).toBe(1);
    page.show('visible');
    expect(train.port.counts).toBe(false);
    train.step(0.05);
    expect(onUnseen).toHaveBeenCalledTimes(20);
  });

  it('counts no time out of sight while the ride is paused or the sound off', async () => {
    const sound = make();
    sound.paused = true;
    page.show('hidden');
    await sound.start();
    const { train } = contexts[0]!;
    fadeOut();
    expect([contexts[0]!.state, train.port.counts]).toEqual(['suspended', false]);
    sound.paused = false;
    expect([contexts[0]!.state, train.port.counts]).toEqual(['running', true]);
    sound.paused = true;
    train.step(0.05);
    expect(train.port.counts).toBe(false);
    sound.paused = false;
    sound.stop();
    train.step(0.05);
    expect(train.port.counts).toBe(false);
    expect(onUnseen).not.toHaveBeenCalled();
  });

  it('started while paused, waits asleep', async () => {
    const sound = make();
    sound.paused = true;
    await sound.start();
    fadeOut();
    expect(contexts[0]!.state).toBe('suspended');
    expect(level(sound)).toBe(0);
  });

  it('goes on without a context that stays asleep, and wakes it at a gesture', async () => {
    browser.blocked = true;
    const sound = make();
    await sound.start();
    expect(sound.on).toBe(true);
    const told = contexts[0]!.train.parameters.get('past')!.events.length;
    for (let i = 0; i < 10; i++) frame(sound);
    // No frames pile up for it.
    expect(contexts[0]!.train.parameters.get('past')!.events.length).toBe(told);
    browser.blocked = false;
    page.dispatchEvent(new Event('keydown'));
    expect(contexts[0]!.state).toBe('running');
    frame(sound);
    expect(contexts[0]!.train.parameters.get('past')!.events.length).toBe(told + 1);
  });

  it('wakes a context that the browser put to sleep by itself, but not one that sleeps with the ride', async () => {
    const sound = make();
    await sound.start();
    const context = contexts[0]!;
    await context.suspend();
    context.dispatchEvent(new Event('statechange'));
    expect(context.state).toBe('running');
    sound.paused = true;
    fadeOut();
    context.dispatchEvent(new Event('statechange'));
    expect(context.state).toBe('suspended');
    sound.stop();
    const { wakes } = context;
    context.dispatchEvent(new Event('statechange'));
    expect(context.wakes).toBe(wakes);
  });

  it('is off, and the ride goes on, where no context can be made', async () => {
    vi.stubGlobal('AudioContext', class {
      constructor() {
        throw new Error('no audio here');
      }
    });
    const sound = make();
    await expect(sound.start()).rejects.toThrow('no audio here');
    expect(sound.on).toBe(false);
    expect(() => frame(sound)).not.toThrow();
  });

  it('is off, its context freed, where the worklet fails to load; a later try may do', async () => {
    browser.load = () => Promise.reject(new Error('not found'));
    const sound = make();
    await expect(sound.start()).rejects.toThrow('not found');
    expect(sound.on).toBe(false);
    expect(contexts[0]!.state).toBe('closed');
    expect(() => frame(sound)).not.toThrow();
    browser.load = () => Promise.resolve();
    await sound.start();
    expect(sound.on).toBe(true);
  });

  it('turned off while it loads, stays off without a complaint', async () => {
    for (const outcome of [() => Promise.resolve(), () => Promise.reject(new Error('gone'))]) {
      let finish!: () => void;
      browser.load = () => new Promise<void>((resolve) => (finish = resolve)).then(outcome);
      const sound = make();
      const started = sound.start();
      sound.stop();
      expect(sound.on).toBe(false);
      finish();
      await started;
      expect(sound.on).toBe(false);
      expect(contexts.at(-1)!.state).toBe('closed');
    }
  });

  it('turned off and on again while it loads, is the second sound alone', async () => {
    const finish: (() => void)[] = [];
    browser.load = () => new Promise<void>((resolve) => finish.push(resolve));
    const sound = make();
    const first = sound.start();
    sound.stop();
    const second = sound.start();
    for (const done of finish) done();
    await Promise.all([first, second]);
    expect(contexts.map((c) => c.state)).toEqual(['closed', 'running']);
    expect(sound.on).toBe(true);
  });

  it('goes off, and says so, when the audio thread breaks', async () => {
    const sound = make();
    await sound.start();
    contexts[0]!.train.dispatchEvent(new Event('processorerror'));
    expect(sound.on).toBe(false);
    expect(lost).toBe(1);
    fadeOut();
    expect(contexts[0]!.state).toBe('closed');
  });

  describe('looks after itself (#246)', () => {
    let warn: Mock;
    beforeEach(() => void (warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) as unknown as Mock));
    afterEach(() => vi.restoreAllMocks());
    /** Seconds go by, on the running contexts' clocks too unless they stand. */
    const wait = async (seconds: number, stands = false): Promise<void> => {
      for (let i = 0; i < seconds; i++) {
        for (const context of contexts) if (context.state === 'running' && !stands) context.currentTime += 1;
        await vi.advanceTimersByTimeAsync(1000);
      }
    };
    /** The sound button: down, up, and what its click does. */
    const press = (sound: RideSound): boolean => {
      page.dispatchEvent(new Event('pointerdown'));
      page.dispatchEvent(new Event('pointerup'));
      return sound.revive();
    };

    it('leaves a sound alone that is heard, and one that is not to be', async () => {
      const sound = make();
      await sound.start();
      await wait(20);
      expect(press(sound)).toBe(false);
      browser.peak = 0;
      sound.volume = 0;
      await wait(20);
      sound.volume = 1;
      sound.paused = true;
      await wait(20);
      expect(press(sound)).toBe(false);
      expect([contexts.length, contexts[0]!.state]).toEqual([1, 'suspended']);
      expect(warn).not.toHaveBeenCalled();
    });

    it('makes one anew that runs but gives nothing, no number, or whose clock stands, following the ride again', async () => {
      for (const ail of ['silent', 'no number', 'stands'] as const) {
        contexts = [];
        const sound = make(0.6);
        await sound.start();
        await wait(3);
        browser.peak = ail === 'silent' ? 0 : ail === 'no number' ? NaN : 0.1;
        await wait(SOUND_WATCH.patience, ail === 'stands');
        browser.peak = 0.1;
        await wait(5);
        expect(contexts.map((c) => c.state)).toEqual(['closed', 'running']);
        expect([sound.on, level(sound), lost]).toEqual([true, 0.6, 0]);
        frame(sound);
        expect(told(contexts[1]!, 'run')).toBe(1);
        sound.stop();
        fadeOut();
      }
    });

    it('tries ever less often where it is in vain, and stops with the sound', async () => {
      const sound = make();
      await sound.start();
      browser.peak = 0;
      await wait(60);
      expect(contexts.length).toBeGreaterThan(3);
      expect(contexts.length).toBeLessThan(7);
      expect(contexts.filter((c) => c.state !== 'closed')).toHaveLength(1);
      sound.stop();
      fadeOut();
      const { length } = contexts;
      await wait(200);
      expect(contexts).toHaveLength(length);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('goes off, and says so, where it cannot be made anew', async () => {
      const sound = make();
      await sound.start();
      browser.peak = 0;
      browser.load = () => Promise.reject(new Error('gone'));
      await wait(6);
      expect([sound.on, lost]).toEqual([false, 1]);
    });

    it('comes on again at the next press, where the browser would open no context to make it anew', async () => {
      const sound = make();
      await sound.start();
      browser.peak = 0;
      browser.refuses = true;
      await wait(6);
      expect([sound.on, lost]).toEqual([false, 1]);
      browser.refuses = false;
      browser.peak = 0.1;
      const opened = new FakeContext() as unknown as AudioContext;
      await sound.start(opened);
      expect(sound.on).toBe(true);
      // One more that is not needed is not left open.
      await sound.start(new FakeContext() as unknown as AudioContext);
      expect(contexts.map((c) => c.state)).toEqual(['closed', 'running', 'closed']);
    });

    it('keeps waking one asleep, and at a gesture makes one anew that would not wake', async () => {
      const sound = make();
      await sound.start();
      const context = contexts[0]!;
      browser.blocked = true;
      await context.suspend();
      const { wakes } = context;
      await wait(10);
      expect(context.wakes).toBeGreaterThan(wakes + 5);
      expect(contexts).toHaveLength(1);
      browser.blocked = false;
      expect(press(sound)).toBe(true);
      await wait(2);
      expect(contexts.map((c) => c.state)).toEqual(['closed', 'running']);
    });

    it('is brought back by its button, not turned off, though the gesture woke it before the click; pressed again it means off', async () => {
      const sound = make();
      await sound.start();
      await wait(3);
      await contexts[0]!.suspend();
      expect(press(sound)).toBe(true);
      expect(contexts[0]!.state).toBe('running');
      expect(contexts).toHaveLength(1);
      expect(press(sound)).toBe(false);
      // Still asleep a moment after it was brought back: the rider wants it off.
      await contexts[0]!.suspend();
      expect(press(sound)).toBe(false);
      // A gesture elsewhere found it asleep: the next press finds it well.
      await wait(10);
      await contexts[0]!.suspend();
      page.dispatchEvent(new Event('pointerdown'));
      await wait(2);
      expect(press(sound)).toBe(false);
    });
  });
});
