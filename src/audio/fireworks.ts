import { FIREWORKS } from '../config';
import { hash } from '../sim/random';
import type { Season } from '../sim/season';
import { LIFE } from '../sim/seasonLife';
import { showNear, volley, volleysAt, type FireworkShow, type Shell } from '../world/fireworks';
import { featuresIn } from '../world/line';
import { Noise } from './dsp';
import { coverAll } from './outside/scenery';
import { SHUT_IN_M, SOUND_MPS } from './outside/tone';
import { Filter, samples, silence, STOP_RATE, TAU, type Samples } from './stop/kit';

/*
 * What is heard of the fireworks (world/fireworks.ts) in the carriage: a dull thump, seconds after the light, as the air is slow
 * and lets only the lowest of it through so far, and the hills give a little of it back. Three thumps are made once, when a
 * show first comes near of a night, and played quicker or slower for a small shell or a large one.
 */

const { hear, nearM, heardM } = FIREWORKS;
/** It listens for the shells that have opened this often (s), and takes a longer step for a jump in time. */
const LISTENS_S = 0.25;
const JUMP_S = 2;
/** Under this little of them to be seen, by the sky, none is heard. */
const SHOWN = 0.3;
const THUMPS = 3;
const THUMP_S = 2.4;

/** One thump as it comes from far off, its loudest about 0.7. Pure in its seed. */
export function thump(seed: number): Samples {
  const out = silence(THUMP_S);
  const noise = new Noise(hash(seed, 0x25404));
  const low = new Filter('low', 170);
  const lower = new Filter('low', 300);
  // The blow itself, and what the hills throw back of it, later and duller.
  const echoes = [0, 0.31, 0.58, 0.97].map((at, i) => ({ at: at * (1 + 0.12 * noise.next()), level: i === 0 ? 1 : 0.3 / i }));
  let peak = 0;
  for (let i = 0; i < samples(THUMP_S); i++) {
    const t = i / STOP_RATE;
    let level = 0;
    let tone = 0;
    for (const echo of echoes) {
      const s = t - echo.at;
      if (s < 0) continue;
      const env = (1 - Math.exp(-s / 0.012)) * Math.exp(-s / (echo.at === 0 ? 0.16 : 0.24)) * echo.level;
      level += env;
      // The note falls as the blow spends itself.
      tone += env * Math.sin(TAU * (58 * s + 2.6 * (1 - Math.exp(-s / 0.07))));
    }
    const x = 0.8 * tone + 2.4 * level * lower.pass(low.pass(noise.next()));
    // To nothing at the end.
    out[i] = x * Math.min(1, (THUMP_S - t) / 0.4);
    peak = Math.max(peak, Math.abs(out[i]!));
  }
  for (let i = 0; i < out.length; i++) out[i]! *= 0.7 / peak;
  return out;
}

export interface HeardFireworksOptions {
  readonly seed: number;
  /** The ride's time (s), which the show goes by. */
  readonly time: () => number;
  /** How far they are to be seen under this sky (0–1): world/fireworks.ts, shownUnder. */
  readonly shown: () => number;
  /** The season outside; summer unless given. */
  readonly season?: () => Season;
  /** Whether they go up calmly, under reduced motion. */
  readonly calm: () => boolean;
}

/** Plays the thumps into a graph, each when it comes. A shell's is laid out as it opens, a few seconds ahead of its sound. */
export class HeardFireworks {
  private readonly out: GainNode;
  private buffers: AudioBuffer[] = [];
  private show: FireworkShow | null = null;
  private lookedAt = NaN;
  private tunnels: readonly { readonly start: number; readonly end: number }[] = [];
  /** Until when the shells have been seen to open (s of the ride's time). */
  private seen = NaN;
  private season: Season = 'summer';
  private playing: AudioBufferSourceNode[] = [];

  constructor(private readonly context: BaseAudioContext, into: AudioNode, private readonly options: HeardFireworksOptions) {
    this.out = new GainNode(context, { gain: 1 });
    this.out.connect(into);
  }

  /** A frame of the ride. Allocates only as a shell opens. */
  frame(distance: number): void {
    const { seed, time, shown, calm } = this.options;
    const season = this.options.season?.() ?? 'summer';
    if (season !== this.season) {
      this.season = season;
      // What is laid out ahead is of a show that is gone.
      this.hush();
    }
    const now = time();
    const from = this.seen;
    if (now - from >= 0 && now - from < LISTENS_S) return;
    this.seen = now;
    if (!(now - from >= 0 && now - from < JUMP_S) || shown() * LIFE.fireworks[season] < SHOWN) return;
    if (!(Math.abs(distance - this.lookedAt) < 100)) {
      this.lookedAt = distance;
      this.show = showNear(seed, distance, heardM);
      this.tunnels = this.show ? featuresIn(seed, distance - 150, distance + 250).filter((f) => f.kind === 'tunnel') : [];
    }
    const { show } = this;
    if (show === null) return;
    const [first, last] = volleysAt(now);
    for (let n = first; n <= last; n++) for (const shell of volley(seed, show, n, calm())) if (shell.at > from && shell.at <= now) this.play(show, shell, distance, now - shell.at);
  }

  /** The ride is paused, or nobody hears it. */
  hush(): void {
    this.seen = NaN;
    for (const source of this.playing) source.stop();
    this.playing = [];
  }

  private play(show: FireworkShow, shell: Shell, distance: number, ago: number): void {
    const { context } = this;
    const along = show.x + shell.x - distance;
    const far = Math.hypot(along, show.lateral, shell.height);
    const open = 1 - coverAll(this.tunnels, distance, SHUT_IN_M);
    if (open < 0.05) return;
    this.buffers.length ||= this.make();
    const buffer = this.buffers[Math.floor(shell.turned * THUMPS)]!;
    const level = hear * (nearM / far) * (shell.radius / 100) * open;
    // Low notes come from no side; it stays in the middle.
    const gain = new GainNode(context, { gain: level });
    const source = new AudioBufferSourceNode(context, { buffer, playbackRate: Math.min(1.35, Math.max(0.85, (100 / shell.radius) ** 0.35)) });
    source.connect(gain).connect(this.out);
    this.playing.push(source);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      this.playing = this.playing.filter((s) => s !== source);
    };
    source.start(context.currentTime + Math.max(0, far / SOUND_MPS - ago));
  }

  private make(): number {
    this.buffers = Array.from({ length: THUMPS }, (_, i) => {
      const sound = thump(i);
      const buffer = new AudioBuffer({ length: sound.length, numberOfChannels: 1, sampleRate: STOP_RATE });
      buffer.copyToChannel(sound, 0);
      return buffer;
    });
    return THUMPS;
  }
}
