import { describe, expect, it } from 'vitest';
import { nextStop } from '../../world/line';
import { createPlace, placeAt, Placed } from '../place';
import type { Hour } from '../stop/insects';
import { Filter, STOP_RATE, through } from '../stop/kit';
import { makeStop } from '../stop/stage';
import { SHUT_OUT } from '../stop/StopSound';
import { CABIN, MIX } from '../tone';
import { BLOCK } from '../TrainSynth';
import type { Song } from './chorus';
import { OutsideSynth } from './OutsideSynth';
import { songsOf } from './songs';
import { sceneryBetween } from './survey';
import { HOUR_SONGS } from './tone';

const SEED = 7;
const loudness = (x: Float32Array): number => 10 * Math.log10(x.reduce((sum, v) => sum + v * v, 0) / x.length);

describe('the insects of a station', () => {
  // One with its doors under the window, and one with them behind the rider.
  const first = nextStop(SEED, 0);
  const stations = [first, nextStop(SEED, first.stop)];

  it('sit in its yard, all along its platform, whatever land that is', () => {
    expect(stations.map(({ doors }) => doors).sort()).toEqual(['left', 'right']);
    for (const station of stations) {
      const { trees, crickets } = sceneryBetween(SEED, station.stop - 100, station.stop + 100);
      for (const { along, out } of [trees, crickets]) {
        const there = [...along].flatMap((x, i) => (x > station.start && x < station.end ? [out[i]!] : []));
        expect(there.length).toBeGreaterThanOrEqual(Math.floor((station.end - station.start) / 17) - 1);
        // On the side the doors open on, where they are at the stand.
        for (const x of there) {
          expect(Math.sign(x)).toBe(station.doors === 'right' ? 1 : -1);
          expect(Math.abs(x)).toBeLessThan(31);
        }
      }
    }
  });

  it.each(stations.map((station) => [station.doors, station] as const))('are as loud as the train creeps in as they are behind its shut doors once it stands, at every hour, with the doors on the %s', (_, station) => {
    for (const hour of ['day', 'golden', 'dusk', 'night'] as const satisfies readonly Hour[]) {
      const songs = (Object.keys(HOUR_SONGS[hour]) as Exclude<Song, 'surf'>[]).filter((song) => HOUR_SONGS[hour][song] > 0);
      const synth = new OutsideSynth({ sampleRate: STOP_RATE, seed: SEED });
      const scenery = { ...sceneryBetween(SEED, station.stop - 60, station.stop + 60), crossings: [], platforms: [], facing: [] };
      synth.tell({ scenery, hour: HOUR_SONGS[hour], songs: Object.fromEntries(songs.map((song) => [song, songsOf(song, SEED)])) });
      const blocks = Math.round((18 * STOP_RATE) / BLOCK);
      const heard = new Float32Array(blocks * BLOCK);
      const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      for (let b = 0; b < blocks; b++) {
        left.fill(0);
        right.fill(0);
        synth.render({ position: station.stop - 2 + (0.1 * b * BLOCK) / STOP_RATE, speed: 0.1, rolling: true }, 0, left, right);
        heard.set(left.map((x, i) => ((x + right[i]!) / 2) * MIX.level), b * BLOCK);
      }
      const creeping = through(heard, [new Filter('low', CABIN.closed)]).subarray(8 * STOP_RATE);
      const { outside } = makeStop(
        { seed: SEED, station: station.id, stop: station.stop, doors: station.doors, hour, opening: true },
        (along, out) => new Placed(placeAt(along, out, createPlace()), STOP_RATE),
      );
      const standing = through(outside[0].map((x, i) => ((x + outside[1][i]!) / 2) * SHUT_OUT.level), [new Filter('low', SHUT_OUT.hz)]);
      expect(Math.abs(loudness(creeping) - loudness(standing)), hour).toBeLessThan(5);
    }
  }, 30_000);
});
