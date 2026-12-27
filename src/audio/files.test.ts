import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./trainWorklet?worker&url', () => ({ default: 'train.js' }));
vi.mock('./voice/crewWorker?worker&url', () => ({ default: 'crew.js' }));
vi.mock('./stop/stopWorker?worker&url', () => ({ default: 'stops.js' }));
vi.mock('./outside/outsideWorker?worker&url', () => ({ default: 'outside.js' }));

let asked: string[];
let gone: string[];

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('DEV', false);
  asked = [];
  gone = [];
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    return Promise.resolve(new Response(`// ${url}`, { status: gone.includes(url) ? 404 : 200 }));
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the sound's files", () => {
  it('are fetched once, together, and are then loaded from the copies kept', async () => {
    const { fileUrl, keepFiles } = await import('./files');
    expect(fileUrl('train')).toBe('train.js');
    await keepFiles();
    await keepFiles();
    expect(asked.sort()).toEqual(['crew.js', 'outside.js', 'stops.js', 'train.js']);
    for (const name of ['train', 'crew', 'stops', 'outside'] as const) {
      expect(fileUrl(name)).toMatch(/^blob:/);
    }
  });

  it('one of them gone is no sound, and the next try fetches only what is not there', async () => {
    const { fileUrl, keepFiles } = await import('./files');
    gone = ['crew.js'];
    await expect(keepFiles()).rejects.toThrow('404');
    expect(fileUrl('crew')).toBe('crew.js');
    await new Promise((resolve) => setTimeout(resolve));
    [asked, gone] = [[], []];
    await keepFiles();
    expect(asked).toEqual(['crew.js']);
  });
});
