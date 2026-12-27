import stops from './stop/stopWorker?worker&url';
import outside from './outside/outsideWorker?worker&url';
import train from './trainWorklet?worker&url';
import crew from './voice/crewWorker?worker&url';

// The code that sounds off the page's thread: the audio thread's own, and the workers'. All of it is fetched once, together, and
// kept for the visit (#265). A deploy takes the files away from under an open page, and the sound may be made anew at any time.

const URLS = { train, crew, stops, outside } as const;
export type SoundFile = keyof typeof URLS;

const kept = new Map<SoundFile, string>();

/** Fetches what is not kept yet; rejects if any of it can't be had. */
export async function keepFiles(): Promise<void> {
  // The dev server's files import others by their own address, and are never taken away.
  if (import.meta.env.DEV) return;
  await Promise.all(
    (Object.keys(URLS) as SoundFile[]).map(async (name) => {
      if (kept.has(name)) return;
      const response = await fetch(URLS[name]);
      if (!response.ok) throw new Error(`${URLS[name]}: ${response.status}`);
      const code = new Blob([await response.arrayBuffer()], { type: 'text/javascript' });
      if (!kept.has(name)) kept.set(name, URL.createObjectURL(code));
    }),
  );
}

/** Where a file's code is loaded from: the copy kept, once there is one. */
export function fileUrl(name: SoundFile): string {
  return kept.get(name) ?? URLS[name];
}

/** A worker of the page's own, from the code kept. */
export function hire(name: Exclude<SoundFile, 'train'>): Worker {
  return new Worker(fileUrl(name), { type: 'module' });
}
