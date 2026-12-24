import { insects } from '../stop/insects';
import type { Loop, Song } from './chorus';
import { frogs } from './frogs';
import { surf } from './sea';

/** Makes one kind's songs. The insects are the stations' own (../stop/insects.ts): there is one maker of each. */
export function songsOf(song: Song, seed: number): readonly Loop[] {
  if (song === 'frogs') return frogs(seed);
  if (song === 'surf') return surf(seed);
  return insects(({ cicadas: 'day', higurashi: 'golden', crickets: 'night' } as const)[song], seed).map(({ sound, level }) => ({ sound, level }));
}
