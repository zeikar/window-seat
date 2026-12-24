import { describe, expect, it, vi } from 'vitest';
import type { StopRequest, StopSounds } from './stage';
import { Workshop, type Job, type StopWorker } from './Workshop';

const request = (station: number): StopRequest => ({ seed: 7, station, stop: 9000, doors: 'right', hour: 'day', opening: false });
const sounds = {} as StopSounds;

function shop() {
  const hired: (StopWorker & { jobs: Job[]; terminate: ReturnType<typeof vi.fn> })[] = [];
  const workshop = new Workshop(() => {
    const jobs: Job[] = [];
    const worker = { onmessage: null, onerror: null, jobs, postMessage: (job: Job) => void jobs.push(job), terminate: vi.fn() };
    hired.push(worker);
    return worker;
  });
  const hand = (worker: number, nth: number): void => hired[worker]!.onmessage!({ data: { nth, sounds } } as MessageEvent);
  return { workshop, hired, hand };
}

describe('the workshop', () => {
  it('hands back the last stop asked for, once, and none before it', () => {
    const { workshop, hired, hand } = shop();
    const [first, second] = [vi.fn(), vi.fn()];
    workshop.make(request(1), first);
    workshop.make(request(2), second);
    expect(hired).toHaveLength(1);
    const [a, b] = hired[0]!.jobs;
    expect(b!.request.station).toBe(2);
    hand(0, a!.nth);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    hand(0, b!.nth);
    hand(0, b!.nth);
    expect(second).toHaveBeenCalledExactlyOnceWith(sounds);
  });

  it('lets a worker that broke go, and hires another for the next stop', () => {
    const { workshop, hired } = shop();
    workshop.make(request(1), vi.fn());
    hired[0]!.onerror!({} as ErrorEvent);
    expect(hired[0]!.terminate).toHaveBeenCalledOnce();
    workshop.make(request(2), vi.fn());
    expect(hired).toHaveLength(2);
  });

  it('leaves the stop silent where there are no workers, and nothing comes after it is closed', () => {
    const none = new Workshop(() => { throw new Error('no workers here'); });
    const done = vi.fn();
    expect(() => none.make(request(1), done)).not.toThrow();
    const { workshop, hired, hand } = shop();
    workshop.make(request(1), done);
    workshop.close();
    expect(hired[0]!.terminate).toHaveBeenCalledOnce();
    hand(0, hired[0]!.jobs[0]!.nth);
    expect(done).not.toHaveBeenCalled();
  });
});
