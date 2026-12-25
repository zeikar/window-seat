import { hash01 } from '../../sim/random';
import { approach, smoothstep, Softener } from '../dsp';
import { createPlace, Moving, placeAt } from '../place';
import { BEHIND } from '../stop/scene';
import type { Moment } from './moment';
import type { Perches } from './scenery';
import { CHORUS_COMES_S, GLASS_HZ, SOUND_MPS, type ChorusTone } from './tone';

/** One singer's song, going round and round: made ahead of the ride, off the page's thread. */
export interface Loop {
  readonly sound: Float32Array;
  readonly level: number;
}

/** What is made ahead (songs.ts): the songs of each kind of singer, and the sea's. */
export const SONGS = ['frogs', 'cicadas', 'higurashi', 'crickets', 'surf'] as const;
export type Song = (typeof SONGS)[number];
export type Songs = Readonly<Partial<Record<Song, readonly Loop[]>>>;

/** What a chorus needs of its voicing (ChorusTone in tone.ts). */
export type Singing = Pick<ChorusTone, 'every' | 'level' | 'falls' | 'halfAt'>;

/** As many of them are heard at once, half of them ahead. */
const HEARD = 6;
/** Its sound's way changes by less than this share of the time that passes, however fast the train; more is a jump of the train's place. */
const MOST_BENT = 0.5;
/** Under this nobody hears it. */
const SILENT = 1e-5;
const FROM_BEHIND = 10 ** (BEHIND.db / 20);

class Singer {
  readonly placed: Moving;
  readonly glass: Softener;
  readonly place = createPlace();
  cell = NaN;
  loop = 0;
  at = 0;
  way = NaN;

  constructor(rate: number, block: number) {
    this.placed = new Moving(rate, block);
    this.glass = new Softener(GLASS_HZ, rate);
  }
}

/**
 * What sings by the line, each in its place, and the train goes by: the nearest few of an endless row. One is
 * taken up and left where it is too far to be heard.
 */
export class Chorus {
  private readonly singers: readonly Singer[];
  private there = 0;
  private silent = true;
  private loops: readonly Loop[] = [];

  constructor(
    private readonly rate: number,
    private readonly block: number,
    private readonly seed: number,
    private readonly tone: Singing,
    private readonly loopRate: number,
  ) {
    this.singers = Array.from({ length: HEARD }, () => new Singer(rate, block));
  }

  /** Their songs, once they are made: nobody sings before. */
  learn(loops: readonly Loop[]): void {
    this.loops = loops;
    for (const singer of this.singers) singer.cell = NaN;
  }

  /**
   * `presence`: how much they sing at this hour (0–1), which they come to slowly. `loud`: how much of it comes to the
   * train now (0–1). `where`: their places, or how far off a whole row of them is (m).
   */
  add(left: Float32Array, right: Float32Array, presence: number, loud: number, where: Perches | number, moment: Moment): void {
    const { rate, block, seed, tone, loops, singers } = this;
    if (loops.length === 0) return;
    this.there += (presence - this.there) * approach(block / rate, CHORUS_COMES_S);
    if (this.there < 1e-4) return;
    const slow = 1 / (1 + (moment.speed / tone.halfAt) ** 2);
    const level = tone.level * this.there * slow * loud;
    const silent = level < SILENT;
    if (silent && this.silent) return;
    this.silent = silent;
    const { every } = tone;
    const edge = (HEARD / 2) * every;
    for (let s = 0; s < HEARD; s++) {
      const singer = singers[s]!;
      const cell = s + HEARD * Math.round((moment.distance / every - s) / HEARD);
      if (cell !== singer.cell) {
        singer.cell = cell;
        singer.loop = Math.floor(hash01(seed, cell, 1) * loops.length);
        singer.at = hash01(seed, cell, 2) * loops[singer.loop]!.sound.length;
        singer.way = NaN;
      }
      const row = typeof where === 'number';
      const along = (row ? (cell + 0.8 * (hash01(seed, cell, 4) - 0.5)) * every : (where.along[cell - where.first] ?? NaN)) - moment.distance;
      if (Number.isNaN(along)) continue;
      const away = row ? where : where.out[cell - where.first]!;
      const { sound, level: voice } = loops[singer.loop]!;
      const place = placeAt(along, away, singer.place);
      const seen = 1 - smoothstep(edge * 0.55, edge * 0.92, Math.abs(along));
      singer.placed.to(place, level * voice * (0.7 + 0.6 * hash01(seed, cell, 6)) * place.level ** tone.falls * (away < 0 ? FROM_BEHIND : 1) * seen);
      const way = Math.hypot(along, away) / SOUND_MPS;
      const bent = ((singer.way - way) * rate) / block;
      singer.way = way;
      // Put elsewhere it sings on as it did: at the pace of the jump it would run out of its song, and before its beginning (#242).
      const step = (this.loopRate / rate) * (1 + (Math.abs(bent) < MOST_BENT ? bent : 0));
      const length = sound.length;
      for (let i = 0; i < block; i++) {
        const whole = Math.floor(singer.at);
        const a = sound[whole]!;
        const b = sound[whole + 1 === length ? 0 : whole + 1]!;
        singer.placed.add(singer.glass.process(a + (b - a) * (singer.at - whole)), left, right, i);
        singer.at += step;
        if (singer.at >= length) singer.at -= length;
      }
    }
  }
}
