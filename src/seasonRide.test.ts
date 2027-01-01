import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRUISE_SPEED } from './config';
import { DUSK, GOLDEN_HOUR, NIGHT, SUMMER_DAY } from './palette';
import { getBakedTextures } from './render/bake';
import { Birds } from './render/birds';
import { createChunkKit, type ChunkKit } from './render/ChunkBuilder';
import { Fireworks } from './render/fireworks';
import { applyPalette, createLook, type Look } from './render/toon';
import { SEASONS, type Season } from './sim/season';
import { LIFE } from './sim/seasonLife';
import { shownUnder } from './world/fireworks';
import type { SightingKind } from './world/birds';
import { HeardFireworks } from './audio/fireworks';
import type { Song } from './audio/outside/chorus';
import { Lookout, type Job } from './audio/outside/Lookout';
import type { HourSongs } from './audio/outside/tone';

// An hour's ride through a day of each season (#365): all that is drawn of the land's visitors and all that is heard of its voices.

const drawn = vi.hoisted(() => new Set<string>());
vi.mock('./world/birds', async (original) => {
  const birds = await original<typeof import('./world/birds')>();
  const placeBird: typeof birds.placeBird = (s, ...rest) => {
    drawn.add(s.kind);
    return birds.placeBird(s, ...rest);
  };
  return { ...birds, placeBird };
});

const RIDE_S = 3600;
const STEP_S = 0.2;
/** The hours go round four times. */
const HOURS = [['day', SUMMER_DAY], ['golden', GOLDEN_HOUR], ['dusk', DUSK], ['night', NIGHT]] as const;
const HOUR_S = RIDE_S / 16;

let thumps = 0;
let look: Look;
let kit: ChunkKit;
beforeAll(() => {
  look = createLook(SUMMER_DAY);
  kit = createChunkKit(look, getBakedTextures(), 7);
});
beforeEach(() => {
  class Node {
    connect = <T>(to: T): T => to;
    disconnect = (): void => undefined;
  }
  class Source extends Node {
    start = (): void => void thumps++;
    stop = (): void => undefined;
  }
  vi.stubGlobal('GainNode', Node);
  vi.stubGlobal('AudioBufferSourceNode', Source);
  vi.stubGlobal('AudioBuffer', class { copyToChannel = (): void => undefined; });
});
afterEach(() => vi.unstubAllGlobals());

/** What an hour's ride has: the visitors drawn, whether a firework was, how many were heard, who sang, and whose songs were made. */
function hourOf(seed: number, season: Season): { seen: Set<SightingKind>; lit: boolean; thumps: number; sang: Set<string>; made: Set<Song> } {
  drawn.clear();
  thumps = 0;
  look.season = season;
  const [birds, fireworks] = [new Birds({ look, kit }, seed), new Fireworks(look, seed)];
  const [sang, made] = [new Set<string>(), new Set<Song>()];
  let [time, hour, lit]: [number, (typeof HOURS)[number], boolean] = [0, HOURS[0], false];
  const heard = new HeardFireworks({ currentTime: 0 } as BaseAudioContext, {} as AudioNode, { seed, season: () => season, time: () => time, shown: () => shownUnder(look.uniforms.uStars.value), calm: () => false });
  const lookout = new Lookout({
    seed,
    hour: () => hour[0],
    season: () => season,
    // A shower in every hour, which calls the frogs out.
    rains: () => time % HOUR_S < 20,
    tell: ({ hour: songs }) => {
      for (const [song, loud] of Object.entries(songs ?? ({} as HourSongs))) if (loud > 0) sang.add(song);
    },
    hire: () => ({ onmessage: null, onerror: null, terminate: () => undefined, postMessage: (job: Job) => void ('song' in job && made.add(job.song)) }),
  });
  let was: unknown = null;
  for (; time < RIDE_S; time += STEP_S) {
    const distance = 2000 + CRUISE_SPEED * time;
    hour = HOURS[Math.floor(time / HOUR_S) % HOURS.length]!;
    if (hour !== was) applyPalette(look, hour[1]);
    was = hour;
    birds.update(distance, time);
    fireworks.update(distance, time);
    lit ||= fireworks.drawn > 0;
    heard.frame(distance);
    lookout.frame(distance);
  }
  birds.dispose();
  return { seen: new Set(drawn) as Set<SightingKind>, lit, thumps, sang, made };
}

describe('an hour’s ride on three seeds', () => {
  it.each(SEASONS)('in %s has those the season has, and of the others none, neither seen nor heard', (season) => {
    const rides = [7, 42, 2024].map((seed) => hourOf(seed, season));
    const all = <T>(of: (ride: (typeof rides)[number]) => Iterable<T>): Set<T> => new Set(rides.flatMap((ride) => [...of(ride)]));
    for (const kind of ['egrets', 'perched', 'kite', 'swallows', 'homing'] as const) expect(all((r) => r.seen).has(kind), kind).toBe(LIFE[kind][season] > 0);
    for (const song of ['cicadas', 'higurashi', 'crickets', 'frogs'] as const) {
      expect(all((r) => r.sang).has(song), song).toBe(LIFE[song][season] > 0);
      expect(all((r) => r.made).has(song), `${song}, made`).toBe(LIFE[song][season] > 0);
    }
    // Whoever hears a firework has one to see, and the other way round.
    expect([rides.some((r) => r.lit), rides.some((r) => r.thumps > 0)]).toEqual(Array(2).fill(LIFE.fireworks[season] > 0));
    for (const ride of rides) if (ride.thumps > 0) expect(ride.lit).toBe(true);
  }, 60_000);
});
