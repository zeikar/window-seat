import { describe, expect, it } from 'vitest';
import { LOAD_RETRY } from '../config';
import { keepLoading } from './loading';

describe('keepLoading', () => {
  it('asks again until it comes, after some seconds and then more seldom, and complains once', async () => {
    const waits: number[] = [];
    const complaints: unknown[] = [];
    let asked = 0;
    const load = () => (++asked <= 9 ? Promise.reject(new Error(`network ${asked}`)) : Promise.resolve());
    const wait = (seconds: number) => Promise.resolve(waits.push(seconds));
    await keepLoading(load, (error) => complaints.push(error), wait);
    expect(asked).toBe(10);
    expect(waits).toHaveLength(9);
    expect(waits[0]).toBe(LOAD_RETRY.firstS);
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBe(Math.min(waits[i - 1]! * 2, LOAD_RETRY.mostS));
    expect(waits.at(-1)).toBe(LOAD_RETRY.mostS);
    expect(complaints).toEqual([new Error('network 1')]);
  });

  it('asks once where it comes at once', async () => {
    let asked = 0;
    const never = () => {
      throw new Error('no wait, no complaint');
    };
    await keepLoading(() => Promise.resolve(asked++), never, never);
    expect(asked).toBe(1);
  });
});
