import { describe, expect, it, vi } from 'vitest';
import type { Hour } from '../stop/insects';
import { Lookout, type Job, type OutsideWorker } from './Lookout';
import type { Word } from './OutsideSynth';
import { NOWHERE } from './scenery';
import { sceneryBetween } from './survey';
import { HOUR_SONGS } from './tone';

function lookout() {
  const hired: (OutsideWorker & { jobs: Job[]; terminate: ReturnType<typeof vi.fn> })[] = [];
  const words: [Word, Transferable[]][] = [];
  const outside: { hour: Hour; rains: boolean } = { hour: 'night', rains: false };
  const look = new Lookout({
    seed: 7,
    hour: () => outside.hour,
    rains: () => outside.rains,
    tell: (word, transfer) => void words.push([word, transfer]),
    hire: () => {
      const jobs: Job[] = [];
      const worker = { onmessage: null, onerror: null, jobs, postMessage: (job: Job) => void jobs.push(job), terminate: vi.fn() };
      hired.push(worker);
      return worker;
    },
  });
  const answer = (word: Word): void => hired.at(-1)!.onmessage!({ data: word } as MessageEvent);
  const songs = (): string[] => hired.flatMap(({ jobs }) => jobs.flatMap((job) => ('song' in job ? [job.song] : [])));
  const stretches = (): [number, number][] => hired.flatMap(({ jobs }) => jobs.flatMap((job) => ('from' in job ? [[job.from, job.to] as [number, number]] : [])));
  return { look, hired, words, outside, answer, songs, stretches };
}

describe('the lookout', () => {
  it('knows the line about the train all the way, in good time, and asks seldom', () => {
    const { look, stretches } = lookout();
    for (let at = 1000; at < 11_000; at += 0.4) {
      look.frame(at);
      const [from, to] = stretches().at(-1)!;
      expect(from).toBeLessThan(at);
      // A quarter of a minute at the greatest speed.
      expect(to).toBeGreaterThanOrEqual(at + 399);
    }
    expect(stretches().length).toBeLessThan(25);
  });

  it('looks again where the ride is put elsewhere', () => {
    const { look, stretches } = lookout();
    for (const at of [5000, 5001, 300, 301, 9000]) look.frame(at);
    expect(stretches().map(([from]) => from)).toEqual([4960, 260, 8960]);
  });

  it('has each song made once, when its hour comes, and the surf when there is a sea', () => {
    const { look, words, outside, answer, songs } = lookout();
    look.frame(1000);
    look.frame(1001);
    expect(words).toEqual([[{ hour: HOUR_SONGS.night }, []]]);
    expect(songs()).toEqual(['crickets', 'frogs']);
    outside.hour = 'dusk';
    look.frame(1002);
    outside.hour = 'night';
    look.frame(1003);
    expect(songs()).toEqual(['crickets', 'frogs', 'higurashi']);
    expect(words.slice(1).map(([word]) => word)).toEqual([{ hour: HOUR_SONGS.dusk }, { hour: HOUR_SONGS.night }]);
    answer({ scenery: NOWHERE });
    expect(songs()).toHaveLength(3);
    answer({ scenery: { ...NOWHERE, shore: Float32Array.of(NaN, 80) } });
    answer({ scenery: { ...NOWHERE, shore: Float32Array.of(70, 80) } });
    expect(songs().slice(3)).toEqual(['surf']);
  });

  it("has the frogs' songs made by day as well, once it rains (#191)", () => {
    const { look, outside, songs } = lookout();
    outside.hour = 'day';
    look.frame(1000);
    expect(songs()).toEqual(['cicadas']);
    outside.rains = true;
    look.frame(1001);
    expect(songs()).toEqual(['cicadas', 'frogs']);
    outside.rains = false;
    look.frame(1002);
    outside.rains = true;
    look.frame(1003);
    expect(songs()).toHaveLength(2);
  });

  it('hands on what it hears as it is, the songs without a copy', () => {
    const { look, words, answer } = lookout();
    look.frame(1000);
    const scenery = sceneryBetween(7, 960, 1900);
    answer({ scenery });
    const sound = new Float32Array(8);
    answer({ songs: { frogs: [{ sound, level: 1 }] } });
    expect(words.slice(1)).toEqual([[{ scenery }, []], [{ songs: { frogs: [{ sound, level: 1 }] } }, [sound.buffer]]]);
  });

  it('lets a worker that broke go, and hires another at the next look, not before', () => {
    const { look, hired, stretches } = lookout();
    look.frame(1000);
    hired[0]!.onerror!({} as ErrorEvent);
    expect(hired[0]!.terminate).toHaveBeenCalledOnce();
    look.frame(1001);
    expect(hired).toHaveLength(1);
    look.frame(1501);
    expect(hired).toHaveLength(2);
    expect(stretches()).toHaveLength(2);
    expect(hired[1]!.jobs).toHaveLength(3);
    look.close();
    expect(hired[1]!.terminate).toHaveBeenCalledOnce();
  });
});
