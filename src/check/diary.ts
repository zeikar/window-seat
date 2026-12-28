// All that happens to the ride's sound, written down from the page's start to be read later (`?check`, #267): the
// contexts opened and what became of them, the presses that may have done it, what was said in the console.
// It stays in the page.

/** The sound as the diary knows it (audio/SoundSetting.ts). */
export interface WatchedSound {
  readonly on: boolean;
  readonly waiting: boolean;
  readonly missing: boolean;
  subscribe(listener: () => void): () => void;
}

/** So many lines are kept: the first and the last of them. */
const KEPT = 160;
const LINE = 220;

export class Diary {
  private readonly lines: string[] = [];
  private left = 0;
  private said = '';
  private times = 1;

  constructor(private readonly now: () => number = () => performance.now()) {}

  write(what: string): void {
    const text = what.replace(/\s+/g, ' ').slice(0, LINE);
    if (text === this.said) {
      this.times++;
      return;
    }
    this.flush();
    this.said = text;
    this.lines.push(`${(this.now() / 1000).toFixed(1)} s  ${text}`);
    if (this.lines.length <= KEPT) return;
    this.lines.splice(KEPT / 2, 1);
    this.left++;
  }

  text(): string {
    this.flush();
    if (this.left === 0) return this.lines.join('\n');
    return [...this.lines.slice(0, KEPT / 2), `(${this.left} lines left out)`, ...this.lines.slice(KEPT / 2)].join('\n');
  }

  private flush(): void {
    if (this.times > 1) this.lines[this.lines.length - 1] += `  (×${this.times})`;
    this.times = 1;
  }
}

const words = (value: unknown): string => (value instanceof Error ? `${value.name}: ${value.message}` : typeof value === 'object' ? Object.prototype.toString.call(value) : String(value));
/** How often (ms) the contexts are looked at. */
const LOOK_MS = 1000;

/** Begins to write: from here on every AudioContext the page opens is watched. `ride` says where the ride is, in a word or two. */
export function keepDiary(diary: Diary, sound: WatchedSound, ride: () => string): void {
  for (const kind of ['warn', 'error'] as const) {
    const say = console[kind].bind(console);
    console[kind] = (...what: unknown[]) => {
      say(...what);
      diary.write(`console ${kind}: ${what.map(words).join(' ')}`);
    };
  }
  window.addEventListener('error', (event) => diary.write(`error: ${event.message}`));
  window.addEventListener('unhandledrejection', (event) => diary.write(`rejected: ${words(event.reason)}`));
  document.addEventListener('visibilitychange', () => diary.write(`page ${document.visibilityState}`));
  navigator.mediaDevices?.addEventListener?.('devicechange', () => diary.write('the sound devices changed'));
  for (const kind of ['pointerdown', 'pointerup', 'click', 'keydown'] as const) {
    window.addEventListener(
      kind,
      (event) => {
        const on = (event.target as Element | null)?.closest?.('button')?.id;
        const key = event instanceof KeyboardEvent ? event.code : null;
        if (key === null || key === 'KeyM' || on) diary.write(`${kind}${key ? ` ${key}` : ''} on ${on || 'the page'} (button ${sound.on ? 'on' : 'off'})`);
      },
      { capture: true, passive: true },
    );
  }
  const tell = (): void => diary.write(`the button: ${sound.on ? 'on' : 'off'}${sound.waiting ? ', waiting' : ''}${sound.missing ? ', missing' : ''}`);
  tell();
  sound.subscribe(tell);

  const contexts = new Map<number, { context: AudioContext; clock: number }>();
  let opened = 0;
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(options?: AudioContextOptions) {
      try {
        super(options);
      } catch (error) {
        diary.write(`no context: ${words(error)}`);
        throw error;
      }
      const id = ++opened;
      contexts.set(id, { context: this, clock: 0 });
      diary.write(`context ${id} opened: ${this.state}, ${this.sampleRate} Hz, latency ${this.baseLatency.toFixed(3)} s`);
      this.addEventListener('statechange', () => {
        diary.write(`context ${id}: ${this.state} at ${this.currentTime.toFixed(2)} s`);
        if (this.state === 'closed') contexts.delete(id);
      });
      for (const kind of ['error', 'sinkchange']) this.addEventListener(kind, () => diary.write(`context ${id}: ${kind}`));
      for (const kind of ['resume', 'suspend', 'close'] as const) {
        const call = super[kind].bind(this);
        this[kind] = async () => {
          diary.write(`context ${id}: ${kind} asked`);
          await call().catch((error: unknown) => {
            diary.write(`context ${id}: ${kind} refused, ${words(error)}`);
            throw error;
          });
        };
      }
    }
  };

  let was = '';
  let looked = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (now - looked > 2 * LOOK_MS) diary.write(`the page stood for ${((now - looked) / 1000).toFixed(1)} s`);
    looked = now;
    for (const [id, seen] of contexts) {
      const { context } = seen;
      if (context.state === 'running' && context.currentTime === seen.clock) diary.write(`context ${id}: its clock stands`);
      seen.clock = context.currentTime;
    }
    const is = ride();
    if (is !== was) diary.write(`the ride: ${is}`);
    was = is;
  }, LOOK_MS);
}

/** Plays a plain beep, with nothing of the ride's in it, and writes down what came of it. */
export async function beep(diary: Diary): Promise<void> {
  try {
    const context = new AudioContext();
    const tone = new OscillatorNode(context, { frequency: 660 });
    const ear = new AnalyserNode(context);
    tone.connect(new GainNode(context, { gain: 0.15 })).connect(ear).connect(context.destination);
    tone.start();
    await new Promise((resolve) => setTimeout(resolve, 600));
    const samples = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(samples);
    diary.write(`a plain beep: ${context.state}, clock ${context.currentTime.toFixed(2)} s after 0.60 s, peak ${samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0).toFixed(3)}`);
    await context.close();
  } catch (error) {
    diary.write(`a plain beep: ${words(error)}`);
  }
}
