import type { DoorSide } from '../../world/line';
import type { Samples } from './sound';
import type { CrewedStation, Cue } from './timetable';
import { VOICE_RATE } from './voice';

/** What the page asks of crewWorker.ts, and what it gets back. `nth` tells one station's order from the next. */
export interface Order {
  readonly nth: number;
  readonly cue: Cue;
  readonly seed: number;
  /** Its number along the line, as its name board goes by, and not the feature's id (#248). */
  readonly station: number;
  readonly doors: DoorSide;
  readonly muffle: number;
}

export interface Made {
  readonly nth: number;
  readonly cue: Cue;
  readonly sound: Samples;
}

/** The parts of a Worker the booth uses. */
export interface CrewWorker {
  onmessage: ((event: MessageEvent<Made>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(order: Order): void;
  terminate(): void;
}

/**
 * Where the crew's lines are made ahead of time, one station's at a time, off the page's thread. A line that
 * is late, or that fails, is only not there: the ride goes on without it.
 */
export class Booth {
  /** How long each line of the station asked for is (s): 0 until it is made. */
  readonly lengths: Record<Cue, number> = { arrival: 0, doors: 0, opening: 0, radio: 0 };
  private readonly sounds = new Map<Cue, Samples>();
  private worker: CrewWorker | null = null;
  private nth = 0;

  constructor(
    private readonly seed: number,
    private readonly muffle: number,
    private readonly hire: () => CrewWorker = hireCrew,
  ) {}

  /** Asks for `cues` of `station`, and forgets every line before. */
  order({ segment, doors }: CrewedStation, cues: readonly Cue[]): void {
    this.clear();
    const { nth, seed, muffle } = this;
    try {
      this.worker ??= this.open();
      for (const cue of cues) this.worker.postMessage({ nth, cue, seed, station: segment, doors, muffle });
    } catch {
      this.close();
    }
  }

  /** The sound of a line, at VOICE_RATE. */
  sound(cue: Cue): Samples | null {
    return this.sounds.get(cue) ?? null;
  }

  /** Forgets every line, and those still being made. */
  clear(): void {
    this.nth++;
    this.sounds.clear();
    for (const cue of Object.keys(this.lengths) as Cue[]) this.lengths[cue] = 0;
  }

  close(): void {
    this.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private open(): CrewWorker {
    const worker = this.hire();
    worker.onmessage = ({ data: { nth, cue, sound } }) => {
      if (nth !== this.nth) return;
      this.sounds.set(cue, sound);
      this.lengths[cue] = sound.length / VOICE_RATE;
    };
    // One that broke says nothing more; the next station gets a new one.
    worker.onerror = () => {
      if (this.worker === worker) this.close();
    };
    return worker;
  }
}

function hireCrew(): CrewWorker {
  return new Worker(new URL('./crewWorker.ts', import.meta.url), { type: 'module' });
}
