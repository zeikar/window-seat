import { hash } from '../../sim/random';
import { guardAnnouncement } from './announcements';
import type { Made, Order } from './Booth';
import { radioBurst } from './radio';

// A worker of its own: a line takes some tens of milliseconds to make, which no frame has to spare.

self.addEventListener('message', ({ data }: MessageEvent<Order>) => {
  const { nth, cue, seed, station, doors, muffle } = data;
  const sound = cue === 'radio' ? radioBurst(hash(seed, station, 0x7ad)) : guardAnnouncement({ seed, station, line: cue, doors }, muffle);
  const made: Made = { nth, cue, sound };
  self.postMessage(made, { transfer: [sound.buffer] });
});
