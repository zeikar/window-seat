import type { Job } from './Lookout';
import type { Word } from './OutsideSynth';
import { sceneryBetween } from './scenery';
import { songsOf } from './songs';

// A worker of its own: the land along the line takes some milliseconds to look over, and a song a good part of a second to make.

self.addEventListener('message', ({ data: job }: MessageEvent<Job>) => {
  if ('song' in job) {
    const loops = songsOf(job.song, job.seed);
    const word: Word = { songs: { [job.song]: loops } };
    self.postMessage(word, { transfer: loops.map(({ sound }) => sound.buffer as ArrayBuffer) });
  } else {
    const word: Word = { scenery: sceneryBetween(job.seed, job.from, job.to) };
    self.postMessage(word);
  }
});
