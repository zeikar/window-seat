import { describe, expect, it } from 'vitest';
import { LOAD_RETRY } from '../config';
import { importAgain, keepLoading } from './loading';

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

describe('importAgain', () => {
  const URL = 'https://a.example/window-seat/assets/figures-x_1.js';

  it('asks for a chunk that failed at another address each time, as a browser may keep the failure of the first', async () => {
    const asked: string[] = [];
    const load = importAgain(
      () => Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${URL}`)),
      (url) => (asked.push(url) < 3 ? Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${url}`)) : Promise.resolve('drawn')),
    );
    for (let i = 0; i < 3; i++) await expect(load()).rejects.toThrow('Failed to fetch');
    expect(await load()).toBe('drawn');
    expect(asked).toEqual([1, 2, 3].map((n) => `${URL}?again=${n}`));
  });

  it('makes the same import again where the error names no address, and asks once where it comes at once', async () => {
    let asked = 0;
    const never = () => Promise.reject(new Error('no other address'));
    const load = importAgain(() => (++asked === 1 ? Promise.reject(new TypeError('Importing a module script failed.')) : Promise.resolve('drawn')), never);
    await expect(load()).rejects.toThrow('Importing');
    expect(await load()).toBe('drawn');
    expect(asked).toBe(2);
  });
});
