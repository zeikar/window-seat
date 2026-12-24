import { insects } from '../stop/insects';
import type { Loop } from './chorus';
import { frogs } from './frogs';
import { surf } from './sea';

/** What is made ahead, off the page's thread: the songs of each kind of singer, and the sea's. */
export const SONGS = ['frogs', 'cicadas', 'higurashi', 'crickets', 'surf'] as const;
export type Song = (typeof SONGS)[number];
export type Songs = Readonly<Partial<Record<Song, readonly Loop[]>>>;

/** Makes one kind's songs. The insects are the stations' own (../stop/insects.ts): there is one maker of each. */
export function songsOf(song: Song, seed: number): readonly Loop[] {
  if (song === 'frogs') return frogs(seed);
  if (song === 'surf') return surf(seed);
  return insects(({ cicadas: 'day', higurashi: 'golden', crickets: 'night' } as const)[song], seed).map(({ sound, level }) => ({ sound, level }));
}
