import type { Season } from '../../sim/season';
import { hire } from '../files';
import type { Hour } from '../stop/insects';
import type { Song } from './chorus';
import type { Word } from './OutsideSynth';
import { songsAt, type HourSongs } from './tone';

/** What the page asks of outsideWorker.ts: what stands along a stretch of the line (m), or one kind's songs. It answers with the word for the audio thread. */
export type Job = { readonly seed: number; readonly from: number; readonly to: number } | { readonly seed: number; readonly song: Song };

/** The parts of a Worker the lookout uses. */
export interface OutsideWorker {
  onmessage: ((event: MessageEvent<Word>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(job: Job): void;
  terminate(): void;
}

export interface LookoutOptions {
  readonly seed: number;
  /** The hour outside. */
  readonly hour: () => Hour;
  /** The season outside; summer unless given. */
  readonly season?: () => Season;
  /** Whether it rains: by day, too, the frogs then sing. */
  readonly rains?: () => boolean;
  /** Passes word to the audio thread (../graph.ts). */
  readonly tell: (word: Word, transfer: Transferable[]) => void;
  readonly hire?: () => OutsideWorker;
}

/** The line is looked over this far behind the seat and ahead of it (m), and again once so little of it is left. */
const LOOKS = { behind: 40, ahead: 900, left: 400 } as const;
const NOTHING: Transferable[] = [];

/**
 * Looks ahead of the train, so that the audio thread knows in good time what comes: what stands along the line, who sings at the
 * hour and in the season that have come, and their songs, each made when it is first wanted. All of it is found out off the page's
 * thread. Where that fails there is nothing to hear outside, and the next look tries anew.
 */
export class Lookout {
  private worker: OutsideWorker | null = null;
  private from = NaN;
  private to = NaN;
  private hour: Hour | null = null;
  private season: Season = 'summer';
  private songs: HourSongs | null = null;
  private wet = false;
  private sea = false;
  /** The songs there are, or that are being made. */
  private readonly known = new Set<Song>();

  constructor(private readonly options: LookoutOptions) {}

  /** A frame of the ride. Allocates only where there is something new to see. */
  frame(distance: number): void {
    const hour = this.options.hour();
    const season = this.options.season?.() ?? 'summer';
    const comes = hour !== this.hour || season !== this.season;
    if (comes) {
      this.hour = hour;
      this.season = season;
      this.songs = songsAt(hour, season);
      this.options.tell({ hour: this.songs }, NOTHING);
    }
    const looks = !(distance >= this.from && distance <= this.to - LOOKS.left);
    if (looks) {
      this.from = distance - LOOKS.behind;
      this.to = distance + LOOKS.ahead;
      this.ask({ seed: this.options.seed, from: this.from, to: this.to });
    }
    const rains = this.options.rains?.() ?? false;
    const begins = rains && !this.wet;
    this.wet = rains;
    if (looks || comes || begins) this.learn();
  }

  close(): void {
    this.worker?.terminate();
    this.worker = null;
    this.known.clear();
  }

  /** Has the songs made that are wanted now. */
  private learn(): void {
    const wanted = this.songs!;
    for (const song of ['cicadas', 'higurashi', 'crickets', 'frogs'] as const) if (wanted[song] > 0 || (song === 'frogs' && this.wet && wanted.called !== 0)) this.make(song);
    if (this.sea) this.make('surf');
  }

  private make(song: Song): void {
    if (this.known.has(song)) return;
    this.known.add(song);
    this.ask({ seed: this.options.seed, song });
  }

  private ask(job: Job): void {
    try {
      this.worker ??= this.open();
      this.worker.postMessage(job);
    } catch {
      this.close();
    }
  }

  private open(): OutsideWorker {
    const worker = (this.options.hire ?? hireWorker)();
    worker.onmessage = ({ data: word }) => {
      if (this.worker !== worker) return;
      if (word.scenery?.shore.some((out) => !Number.isNaN(out))) {
        this.sea = true;
        this.make('surf');
      }
      this.options.tell(word, Object.values(word.songs ?? {}).flatMap((loops) => loops.map(({ sound }) => sound.buffer as ArrayBuffer)));
    };
    worker.onerror = () => {
      if (this.worker === worker) this.close();
    };
    return worker;
  }
}

function hireWorker(): OutsideWorker {
  return hire('outside');
}
