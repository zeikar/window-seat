import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playAsMedia, SOUND_STORAGE_KEY, SoundSetting, VOLUME_GAINS, VOLUME_STORAGE_KEY, VOLUMES, type SettableSound } from './SoundSetting';

let kept: Map<string, string>;
let opened: { close: () => Promise<void>; closed: boolean }[];
let made: FakeSound[];
let lose: () => void;
/** What the fetch of the code does. */
let fetched: () => Promise<void>;

class FakeSound implements SettableSound {
  volume = 1;
  paused = false;
  frames = 0;
  context: unknown = null;
  fails: boolean | Error = false;
  start(context?: AudioContext): Promise<void> {
    if (this.fails) return Promise.reject(this.fails === true ? new Error('no audio here') : this.fails);
    this.context = context;
    return Promise.resolve();
  }
  stop(): void {
    this.context = null;
  }
  silent = false;
  revive(): boolean {
    return this.silent;
  }
  frame(): void {
    this.frames++;
  }
}

const make = (): SoundSetting =>
  new SoundSetting({
    storage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) },
    open: () => {
      const context = { closed: false, close: () => ((context.closed = true), Promise.resolve()) };
      opened.push(context);
      return context as unknown as AudioContext;
    },
    load: async (lost) => {
      lose = lost;
      await fetched();
      made.push(new FakeSound());
      return made.at(-1)!;
    },
  });
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  kept = new Map();
  opened = [];
  made = [];
  fetched = () => Promise.resolve();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('SoundSetting', () => {
  it('is off by default, and fetches and opens nothing until it is turned on', async () => {
    const setting = make();
    setting.wake();
    setting.frame(1 / 60);
    setting.setVolume('medium');
    setting.paused = true;
    await settled();
    expect([setting.on, setting.waiting, opened.length, made.length]).toEqual([false, false, 0, 0]);
  });

  it("opens the audio within the gesture, then sounds with the rider's volume, following the ride", async () => {
    const setting = make();
    setting.setVolume('quiet');
    setting.toggle();
    expect(setting.on).toBe(true);
    expect(opened).toHaveLength(1);
    await settled();
    const [sound] = made;
    expect(sound!.context).toBe(opened[0]);
    expect(sound!.volume).toBe(VOLUME_GAINS.quiet);
    setting.frame(1 / 60);
    expect(sound!.frames).toBe(1);
    setting.setVolume('full');
    expect(sound!.volume).toBe(1);
    setting.paused = true;
    expect(sound!.paused).toBe(true);
    setting.toggle();
    expect([setting.on, sound!.context]).toEqual([false, null]);
    // On again: a new context, the same code.
    setting.toggle();
    await settled();
    expect([made.length, opened.length]).toEqual([1, 2]);
    expect(sound!.context).toBe(opened[1]);
  });

  it('brings back a sound that fell silent while on, and nothing else (#246)', async () => {
    const setting = make();
    expect(setting.revive()).toBe(false);
    setting.toggle();
    expect(setting.revive()).toBe(false);
    await settled();
    expect(setting.revive()).toBe(false);
    made[0]!.silent = true;
    expect([setting.revive(), setting.on, kept.get(SOUND_STORAGE_KEY)]).toEqual([true, true, 'on']);
    setting.toggle();
    expect(setting.revive()).toBe(false);
  });

  it('keeps the choice and the volume, and waits for the first gesture to come back', async () => {
    const before = make();
    before.toggle();
    before.setVolume('medium');
    expect([kept.get(SOUND_STORAGE_KEY), kept.get(VOLUME_STORAGE_KEY)]).toEqual(['on', 'medium']);
    await settled();
    made = [];
    opened = [];

    const setting = make();
    const heard = vi.fn();
    setting.subscribe(heard);
    await settled();
    expect([setting.on, setting.waiting, setting.volume, opened.length]).toEqual([false, true, 'medium', 0]);
    setting.wake();
    expect([setting.on, setting.waiting, opened.length]).toEqual([true, false, 1]);
    expect(heard).toHaveBeenCalledTimes(1);
    setting.wake();
    await settled();
    expect(opened).toHaveLength(1);
    setting.toggle();
    expect(kept.get(SOUND_STORAGE_KEY)).toBe('off');
    expect(make().waiting).toBe(false);
  });

  it('comes on, not off, when the sound button is itself the first gesture', () => {
    kept.set(SOUND_STORAGE_KEY, 'on');
    const setting = make();
    setting.toggle();
    expect([setting.on, setting.waiting, kept.get(SOUND_STORAGE_KEY)]).toEqual([true, false, 'on']);
  });

  it('stays off when it is turned off while the code is on its way, and sounds once if on again', async () => {
    const setting = make();
    setting.toggle();
    setting.toggle();
    await settled();
    expect(opened[0]!.closed).toBe(true);
    expect(made[0]!.context).toBe(null);
    setting.toggle();
    setting.toggle();
    setting.toggle();
    await settled();
    expect(opened.map((context) => context.closed)).toEqual([true, true, false]);
    expect(made[0]!.context).toBe(opened[2]);
  });

  it('goes off, keeping the choice, where there is no sound to be had, and the next press tries again', async () => {
    const setting = make();
    const heard = vi.fn();
    setting.subscribe(heard);
    fetched = () => Promise.reject(new Error('offline'));
    setting.toggle();
    await settled();
    expect([setting.on, opened[0]!.closed, kept.get(SOUND_STORAGE_KEY)]).toEqual([false, true, 'on']);
    expect(heard).toHaveBeenCalledTimes(2);
    fetched = () => Promise.resolve();
    setting.toggle();
    await settled();
    expect([setting.on, made.length]).toEqual([true, 1]);
    // And when it breaks later.
    lose();
    expect(setting.on).toBe(false);
    made[0]!.fails = true;
    setting.toggle();
    await settled();
    expect(setting.on).toBe(false);
  });

  it('says that its code is missing, after a deploy say, and not that there is no audio', async () => {
    const setting = make();
    const seen: [boolean, boolean][] = [];
    setting.subscribe(() => seen.push([setting.on, setting.missing]));
    fetched = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
    setting.toggle();
    expect(setting.missing).toBe(false);
    await settled();
    expect(seen).toEqual([[true, false], [false, true]]);
    // Another press tries once more; one that works takes the words away.
    fetched = () => Promise.resolve();
    setting.toggle();
    expect(setting.missing).toBe(false);
    await settled();
    expect([setting.on, setting.missing]).toEqual([true, false]);
    // Once it is there nothing is fetched any more, and a browser without audio is another matter.
    fetched = () => Promise.reject(new TypeError('gone'));
    setting.toggle();
    setting.toggle();
    await settled();
    expect([setting.on, setting.missing, made.length]).toEqual([true, false, 1]);
    setting.toggle();
    made[0]!.fails = true;
    setting.toggle();
    await settled();
    expect([setting.on, setting.missing]).toEqual([false, false]);
    // Turned off while it was fetched: nobody waits for it.
    const other = make();
    fetched = () => Promise.reject(new TypeError('gone'));
    other.toggle();
    other.toggle();
    await settled();
    expect([other.on, other.missing]).toEqual([false, false]);
  });

  it('is fetched ahead for a rider who had it on last time, and for no other', async () => {
    const other = make();
    await other.prepare();
    expect(made).toHaveLength(0);
    kept.set(SOUND_STORAGE_KEY, 'on');
    const setting = make();
    await setting.prepare();
    expect([setting.on, setting.waiting, opened.length, made.length]).toEqual([false, true, 0, 1]);
    // A deploy takes its files away from under the page.
    fetched = () => Promise.reject(new TypeError('gone'));
    setting.wake();
    await settled();
    expect([setting.on, setting.missing, made.length]).toEqual([true, false, 1]);
  });

  it('that can’t be fetched ahead is asked for again when it is turned on, and is missing only then', async () => {
    kept.set(SOUND_STORAGE_KEY, 'on');
    fetched = () => Promise.reject(new TypeError('gone'));
    const setting = make();
    await setting.prepare();
    expect([setting.waiting, setting.missing]).toEqual([true, false]);
    setting.wake();
    await settled();
    expect([setting.on, setting.missing]).toEqual([false, true]);
    fetched = () => Promise.resolve();
    const again = make();
    // Turned on while it is being fetched: it is fetched once.
    const ahead = again.prepare();
    again.wake();
    await ahead;
    await settled();
    expect([again.on, made.length]).toEqual([true, 1]);
  });

  it('knows a rider who has turned the sound on or off before', () => {
    expect(make().chosen).toBe(false);
    const setting = make();
    setting.toggle();
    setting.toggle();
    expect([setting.chosen, make().chosen]).toEqual([true, true]);
  });

  it('sounds past an iPhone’s silent switch, where the browser has a session to tell', () => {
    const nav = { audioSession: { type: 'auto' } };
    playAsMedia(nav);
    expect(nav.audioSession.type).toBe('playback');
    expect(() => playAsMedia({})).not.toThrow();
  });

  it('works without storage, and takes no unknown volume', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const setting = new SoundSetting({ open: blocked, load: blocked, storage: { getItem: blocked, setItem: blocked } });
    setting.toggle();
    setting.setVolume('quiet');
    expect(setting.volume).toBe('quiet');
    kept.set(VOLUME_STORAGE_KEY, 'deafening');
    expect(make().volume).toBe('full');
  });

  it('has its volumes in order, the softest still to be heard', () => {
    const gains = VOLUMES.map((volume) => VOLUME_GAINS[volume]);
    expect(gains).toEqual([...gains].sort((a, b) => a - b));
    expect(gains[0]).toBeGreaterThan(0.1);
    expect(gains.at(-1)).toBe(1);
  });

  it('is all of the sound that the page loads at once', () => {
    // The rest comes by the dynamic import in main.ts: a value imported anywhere else would pull it in.
    const values = (file: string): string[] =>
      [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/^import (?!type)[^;]*?from '([^']*)'/gm)].map((m) => m[1]!);
    expect(values('./SoundSetting.ts')).toEqual([]);
    for (const file of ['../main.ts', '../ui/controls.ts']) {
      expect(values(file).filter((from) => from.includes('/audio/')).map((from) => from.split('/').at(-1))).toEqual(['SoundSetting']);
    }
  });
});
