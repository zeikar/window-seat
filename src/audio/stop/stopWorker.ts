import { createPlace, placeAt, Placed } from '../place';
import { STOP_RATE } from './kit';
import { makeStop, type Stereo } from './stage';
import type { Done, Job } from './Workshop';

// A worker of its own: a stop takes a second or two to make, which no frame has to spare.

self.addEventListener('message', ({ data: { nth, request } }: MessageEvent<Job>) => {
  const sounds = makeStop(request, (along, out) => new Placed(placeAt(along, out, createPlace()), STOP_RATE));
  const done: Done = { nth, sounds };
  self.postMessage(done, { transfer: (Object.values(sounds) as Stereo[]).flatMap(([left, right]) => [left.buffer, right.buffer]) });
});
