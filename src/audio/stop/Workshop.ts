import { hire } from '../files';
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
 * Where a stop's sounds are made, off the page's thread: only the last request counts, and it waits for no more than the one
 * in hand, however fast a rider goes through the hours. One that fails, or a
 * browser without workers, leaves the stop silent, and the next request tries anew.
 */
export class Workshop implements StopMaker {
  private worker: StopWorker | null = null;
  private nth = 0;
  private done: ((sounds: StopSounds) => void) | null = null;
  /** The worker has one in hand, and the one to do after it. */
  private busy = false;
  private next: Job | null = null;

  constructor(private readonly hire: () => StopWorker = hireWorker) {}

  make(request: StopRequest, done: (sounds: StopSounds) => void): void {
    const job = { nth: ++this.nth, request };
    this.done = done;
    if (this.busy) {
      this.next = job;
      return;
    }
    try {
      this.worker ??= this.open();
      this.hand(this.worker, job);
    } catch {
      this.close();
    }
  }

  close(): void {
    this.done = this.next = null;
    this.busy = false;
    this.worker?.terminate();
    this.worker = null;
  }

  private hand(worker: StopWorker, job: Job | null): void {
    this.next = null;
    this.busy = job !== null;
    if (job) worker.postMessage(job);
  }

  private open(): StopWorker {
    const worker = this.hire();
    worker.onmessage = ({ data: { nth, sounds } }) => {
      if (worker !== this.worker) return;
      this.hand(worker, this.next);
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
  return hire('stops');
}
