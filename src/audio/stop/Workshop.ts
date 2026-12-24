import type { StopRequest, StopSounds } from './stage';
import type { StopMaker } from './Stops';

/** What the page asks of stopWorker.ts, and what it gets back. `nth` tells one request from the next. */
export interface Job {
  readonly nth: number;
  readonly request: StopRequest;
}

export interface Done {
  readonly nth: number;
  readonly sounds: StopSounds;
}

/** The parts of a Worker the workshop uses. */
export interface StopWorker {
  onmessage: ((event: MessageEvent<Done>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(job: Job): void;
  terminate(): void;
}

/**
 * Where a stop's sounds are made, off the page's thread: only the last request counts. One that fails, or a
 * browser without workers, leaves the stop silent, and the next request tries anew.
 */
export class Workshop implements StopMaker {
  private worker: StopWorker | null = null;
  private nth = 0;
  private done: ((sounds: StopSounds) => void) | null = null;

  constructor(private readonly hire: () => StopWorker = hireWorker) {}

  make(request: StopRequest, done: (sounds: StopSounds) => void): void {
    const nth = ++this.nth;
    this.done = done;
    try {
      this.worker ??= this.open();
      this.worker.postMessage({ nth, request });
    } catch {
      this.close();
    }
  }

  close(): void {
    this.done = null;
    this.worker?.terminate();
    this.worker = null;
  }

  private open(): StopWorker {
    const worker = this.hire();
    worker.onmessage = ({ data: { nth, sounds } }) => {
      if (nth !== this.nth) return;
      const { done } = this;
      this.done = null;
      done?.(sounds);
    };
    worker.onerror = () => {
      if (this.worker === worker) this.close();
    };
    return worker;
  }
}

function hireWorker(): StopWorker {
  return new Worker(new URL('./stopWorker.ts', import.meta.url), { type: 'module' });
}
