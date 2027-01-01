import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, TRAVEL_SCREEN_X } from '../../config';
import { beat, pitch } from '../../testing/notes';
import { BandPass, Noise } from '../dsp';
import { createTold, predictMotion } from '../motion';
import { MIX } from '../tone';
import { BLOCK, TrainSynth } from '../TrainSynth';
import { guardAnnouncement } from '../voice/announcements';
import { DUCK, SPOKEN_DB } from '../voice/CarriageSpeakers';
import { VOICE_RATE } from '../voice/voice';
import type { Songs } from './chorus';
import { OutsideSynth } from './OutsideSynth';
import { CLEAR, Rain, type Air } from './rain';
import { NOWHERE, type Scenery } from './scenery';
import { HOUR_SONGS, songsAt } from './tone';
import { STOP_RATE } from '../stop/kit';
import type { Hour } from '../stop/insects';

const RATE = 48_000;
const HEAVY: Air = { overcast: 1, rain: 1, wet: 1, doors: 0 };
/** The seat stands at 1000 m. */
const STATION = [{ start: 960, end: 1040 }];
type Stereo = readonly [left: Float32Array, right: Float32Array];

interface Where {
  readonly speed?: number;
  readonly scenery?: Scenery;
  readonly seed?: number;
}

/** Calls `block` for each block of `seconds`, with where it goes, the time and the place, on from 1000 m. */
function render(seconds: number, speed: number, block: (left: Float32Array, right: Float32Array, t: number, distance: number) => void): Stereo {
  const blocks = Math.ceil((seconds * RATE) / BLOCK);
  const [left, right] = [new Float32Array(blocks * BLOCK), new Float32Array(blocks * BLOCK)];
  for (let b = 0; b < blocks; b++) {
    const t = (b * BLOCK) / RATE;
    block(left.subarray(b * BLOCK, (b + 1) * BLOCK), right.subarray(b * BLOCK, (b + 1) * BLOCK), t, 1000 + speed * t);
  }
  return [left, right];
}

/** The rain alone; `air` may change with the time. */
function hear(seconds: number, air: Air | ((t: number) => Air), { speed = 0, scenery = NOWHERE, seed = 7 }: Where = {}): Stereo {
  const rain = new Rain(RATE, BLOCK, seed);
  return render(seconds, speed, (left, right, t, distance) => rain.add(left, right, scenery, { distance, speed, time: t }, typeof air === 'function' ? air(t) : air));
}

/** All that is heard outside, the rain among it. */
function outside(seconds: number, air: Air, { speed = 0, scenery = NOWHERE, songs, hour }: Where & { songs?: Songs; hour?: Hour } = {}): Stereo {
  const synth = new OutsideSynth({ sampleRate: RATE, seed: 7 });
  synth.tell({ scenery, ...(songs ? { songs } : {}), ...(hour ? { hour: HOUR_SONGS[hour] } : {}) });
  return render(seconds, speed, (left, right, _, position) => synth.render({ position, speed, rolling: speed > 0 }, 0, left, right, air));
}
const loudness = (x: Float32Array, from = 0, to = x.length / RATE): number => {
  const part = x.subarray(Math.round(from * RATE), Math.round(to * RATE));
  return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
};
const dB = (ratio: number): number => 20 * Math.log10(ratio);
/** One band of a sound, cut twice over. */
const band = (x: Float32Array, hz: number, q = 1.4, rate = RATE): Float32Array => {
  const [once, again] = [new BandPass(hz, q, rate), new BandPass(hz, q, rate)];
  return x.map((v) => again.process(once.process(v)));
};
/** How loud it is, 10 ms at a time. */
const envelope = (x: Float32Array): Float32Array => Float32Array.from({ length: Math.floor(x.length / 480) }, (_, i) => loudness(x, i / 100, (i + 1) / 100));

describe('the rain', () => {
  it('is nowhere in the clear, not in one sample, and gone for good after a shower', () => {
    for (const speed of [0, CRUISE_SPEED]) {
      const heard = hear(2, CLEAR, { speed, scenery: { ...NOWHERE, tunnels: [{ start: 1010, end: 1020 }] } });
      for (const ear of heard) expect(ear.every((x) => x === 0)).toBe(true);
    }
    // Beside a tunnel's roar all that is new is the rain's own, and in the clear that is nothing.
    const mouth = { speed: 10, scenery: { ...NOWHERE, tunnels: [{ start: 1010, end: 1020 }] } };
    const [rainy, clear, rain] = [outside(3, HEAVY, mouth)[0], outside(3, CLEAR, mouth)[0], hear(3, HEAVY, mouth)[0]];
    expect(loudness(clear)).toBeGreaterThan(0);
    expect(loudness(rainy.map((x, i) => x - clear[i]!)) / loudness(rain)).toBeCloseTo(1, 1);
    const [left] = hear(6, (t) => (t < 2 ? HEAVY : CLEAR));
    expect(loudness(left, 1, 2)).toBeGreaterThan(1e-3);
    expect(left.subarray(5.5 * RATE).every((x) => x === 0)).toBe(true);
  });

  it('is all round: as loud in both ears, and not the same in them', () => {
    const [left, right] = hear(12, HEAVY);
    expect(Math.abs(dB(loudness(left) / loudness(right)))).toBeLessThan(1);
    expect(loudness(left.map((x, i) => x - right[i]!))).toBeGreaterThan(0.3 * loudness(left));
    // One speaker keeps it, all the same.
    expect(dB(loudness(left.map((x, i) => (x + right[i]!) / 2)) / loudness(left))).toBeGreaterThan(-3.2);
  });

  it('is dull on the roof, most of it under 1 kHz, with next to nothing at the top', () => {
    const [left] = hear(6, HEAVY);
    const by = [370, 740, 1500, 3000, 6000].map((hz) => loudness(band(left, hz)));
    expect(Math.max(...by)).toBe(Math.max(by[0]!, by[1]!));
    expect(dB(by[2]! / by[0]!)).toBeLessThan(-1);
    expect(dB(by[3]! / by[0]!)).toBeLessThan(-4);
    expect(dB(by[4]! / by[0]!)).toBeLessThan(-10);
  });

  it('is a patter, not a hiss, without beat or pitch', () => {
    const noise = new Noise(3);
    const hiss = Float32Array.from({ length: 6 * RATE }, () => noise.next());
    /** How far apart (dB) its moments are in a band. */
    const uneven = (x: Float32Array): number => {
      const by = envelope(band(x, 1000)).slice(20).map(dB);
      const mean = by.reduce((a, b) => a + b) / by.length;
      return Math.sqrt(by.reduce((a, b) => a + (b - mean) ** 2, 0) / by.length);
    };
    for (const [speed, scenery, doors] of [[0, NOWHERE, 0], [CRUISE_SPEED, NOWHERE, 0], [0, { ...NOWHERE, platforms: STATION }, 1]] as const) {
      const [left] = hear(6, { ...HEAVY, doors }, { speed, scenery });
      expect(uneven(left)).toBeGreaterThan(1.4 * uneven(hiss));
      let [ticks, sings] = [0, 0];
      const parts = 12;
      for (let n = 0; n < parts; n++) {
        const part = left.slice((0.5 + n * 0.4) * RATE, (0.9 + n * 0.4) * RATE);
        ticks += beat(part) / parts;
        sings += pitch(part) / parts;
      }
      const plain = hiss.slice(0, 0.4 * RATE);
      expect(ticks).toBeLessThan(beat(plain) + 0.15);
      // What a low band has of itself, no more: a note has 0.9.
      expect(sings).toBeLessThan(0.45);
    }
  });

  it('never comes round again', () => {
    const by = envelope(hear(40, HEAVY, { scenery: { ...NOWHERE, platforms: STATION } })[0]).slice(50);
    const mean = by.reduce((a, b) => a + b) / by.length;
    const x = by.map((v) => v - mean);
    const alike = (delay: number): number => {
      let [both, one, other] = [0, 0, 0];
      for (let i = 0; i + delay < x.length; i++) {
        both += x[i]! * x[i + delay]!;
        one += x[i]! ** 2;
        other += x[i + delay]! ** 2;
      }
      return both / Math.sqrt(one * other);
    };
    // From a tenth of a second to twenty seconds.
    for (let delay = 10; delay < 2000; delay++) expect(alike(delay)).toBeLessThan(0.25);
  });

  it('begins with single drops, and with no step however it comes', () => {
    const drops = (rain: number): number => {
      const by = envelope(hear(8, { overcast: 1, rain, wet: rain, doors: 0 })[0]);
      return by.filter((v, i) => i > 0 && v > 3 * by[i - 1]!).length;
    };
    expect(drops(0.01)).toBeGreaterThan(5);
    const loud = [0.05, 0.2, 0.5, 1].map((rain) => loudness(hear(8, { overcast: 1, rain, wet: 1, doors: 0 })[0], 1, 8));
    for (let i = 1; i < loud.length; i++) expect(loud[i]!).toBeGreaterThan(1.3 * loud[i - 1]!);
    // All at once, as where the ride is put elsewhere: it comes and goes within a second or so, not in a sample.
    let [sudden, whole, left, after] = [0, 0, 0, 0];
    for (let seed = 1; seed <= 6; seed++) {
      const [ear] = hear(4.5, (t) => (t >= 1 && t < 3 ? HEAVY : CLEAR), { seed });
      expect(loudness(ear, 0, 1)).toBe(0);
      sudden += loudness(ear, 1, 1.03) / 6;
      whole += loudness(ear, 2, 3) / 6;
      left += loudness(ear, 3, 3.1) / 6;
      after += loudness(ear, 4.2, 4.5) / 6;
    }
    expect(sudden).toBeLessThan(0.3 * whole);
    expect(left).toBeGreaterThan(0.4 * whole);
    expect(after).toBeLessThan(0.1 * whole);
  });

  it('strikes the window more often the faster the train goes, and harder', () => {
    /** Moments that stand well over the rest, above what the roof has. */
    const ticks = (speed: number): { often: number; hard: number } => {
      const by = envelope(band(hear(20, HEAVY, { speed })[0], 4200)).slice(50);
      const usual = by.slice().sort()[Math.floor(by.length / 2)]!;
      const over = by.filter((v) => v > 2 * usual);
      return { often: over.length, hard: over.reduce((a, b) => a + b, 0) / Math.max(over.length, 1) };
    };
    const [still, slow, fast] = [0, CRUISE_SPEED / 4, CRUISE_SPEED].map(ticks);
    expect(still!.often).toBeGreaterThan(5);
    expect(slow!.often).toBeGreaterThan(1.3 * still!.often);
    expect(fast!.often).toBeGreaterThan(3 * still!.often);
    expect(fast!.hard).toBeGreaterThan(1.1 * still!.hard);
  });

  it('is gone in a tunnel, over the side the train goes to first, and back at the other mouth', () => {
    const speed = 10;
    const [left, right] = hear(30, HEAVY, { speed, scenery: { ...NOWHERE, tunnels: [{ start: 1080, end: 1200 }] } });
    const [ahead, behind] = TRAVEL_SCREEN_X < 0 ? [left, right] : [right, left];
    const open = loudness(ahead, 2, 7);
    // Inside: the seat goes in at 8 s and comes out at 20.
    for (const ear of [left, right]) {
      expect(loudness(ear, 9, 19)).toBeLessThan(0.01 * open);
      expect(loudness(ear, 21, 29)).toBeGreaterThan(0.85 * open);
    }
    const [front, back] = [loudness(band(ahead, 700), 7.6, 8.4), loudness(band(behind, 700), 7.6, 8.4)];
    expect(front).toBeLessThan(0.8 * back);
    expect(loudness(band(ahead, 700), 19.6, 20.4)).toBeGreaterThan(1.25 * loudness(band(behind, 700), 19.6, 20.4));
  });

  it('is quieter than the train at speed, and the main thing where it stands', () => {
    const train = (speed: number): number => {
      const synth = new TrainSynth({ sampleRate: RATE, seed: 7 });
      const motion = createTold();
      const out = new Float32Array(6 * 375 * BLOCK);
      for (let at = 0; at < out.length; at += BLOCK) {
        predictMotion({ distance: 1000, speed, acceleration: 0, targetSpeed: speed }, at / RATE, motion);
        synth.render(motion, out.subarray(at, at + BLOCK), new Float32Array(BLOCK));
      }
      return loudness(out);
    };
    const against = (speed: number, doors = 0): number => dB(loudness(hear(6, { ...HEAVY, doors }, { speed, scenery: { ...NOWHERE, platforms: STATION } })[0]) / train(speed));
    expect(against(CRUISE_SPEED)).toBeLessThan(-7);
    expect(against(CRUISE_SPEED)).toBeGreaterThan(-14);
    expect(against(0)).toBeGreaterThan(12);
    // Nor does it grow with the doors but a little.
    expect(against(0, 1) - against(0)).toBeLessThan(4);
  });
});

describe('the rain at a stop', () => {
  /** What the station adds, `doors` open or shut. */
  const at = (side: 'platforms' | 'facing', doors: number, air: Partial<Air> = {}): Stereo => {
    const all = hear(12, { ...HEAVY, ...air, doors }, { scenery: { ...NOWHERE, [side]: STATION } });
    const without = hear(12, { ...HEAVY, ...air, doors });
    return [all[0].map((x, i) => x - without[0][i]!), all[1].map((x, i) => x - without[1][i]!)];
  };

  it("drips off the platform's roof, much clearer as the doors stand open", () => {
    for (const side of ['platforms', 'facing'] as const) {
      const [[shut], [open]] = [at(side, 0), at(side, 1)];
      expect(loudness(shut)).toBeGreaterThan(0);
      expect(dB(loudness(open) / loudness(shut))).toBeGreaterThan(6);
      expect(loudness(band(open, 3000)) / loudness(band(open, 700))).toBeGreaterThan(1.3 * (loudness(band(shut, 3000)) / loudness(band(shut, 700))));
    }
  });

  it('goes on dripping while all is wet, after the rain', () => {
    const [dripping] = at('platforms', 1, { rain: 0 });
    expect(loudness(dripping)).toBeGreaterThan(1e-4);
    expect(loudness(dripping)).toBeLessThan(0.7 * loudness(at('platforms', 1)[0]));
    expect(envelope(dripping).filter((v) => v < 1e-5).length).toBeGreaterThan(400);
  });

  it('has no roof to drum on nor eaves where the platform is open to the sky', () => {
    const open = STATION.map((span) => ({ ...span, open: true }));
    const [all, without] = [{ ...NOWHERE, platforms: open }, { ...NOWHERE, platforms: STATION }].map((scenery) => hear(4, { ...HEAVY, doors: 1 }, { scenery })[0]);
    expect(all).toEqual(hear(4, { ...HEAVY, doors: 1 })[0]);
    expect(all).not.toEqual(without);
  });

  it('has no eaves away from the roof, nor under way', () => {
    const plain = hear(3, HEAVY, { speed: CRUISE_SPEED });
    const past = hear(3, HEAVY, { speed: CRUISE_SPEED, scenery: { ...NOWHERE, platforms: [{ start: 980, end: 1060 }] } });
    expect(loudness(past[0].map((x, i) => x - plain[0][i]!))).toBeLessThan(0.05 * loudness(plain[0]));
    const far = hear(2, HEAVY, { scenery: { ...NOWHERE, platforms: [{ start: 1000, end: 1080 }] } });
    expect(far[0]).toEqual(hear(2, HEAVY)[0]);
  });
});

describe('who sings in the rain', () => {
  const hum = { sound: Float32Array.from({ length: STOP_RATE }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / STOP_RATE)), level: 1 };
  const one = { first: 0, along: Float64Array.from({ length: 200 }, (_, i) => (i === 60 ? 1010 : NaN)), out: new Float32Array(200).fill(20) };
  const slow = 0.01;
  /** Four seconds of one kind of singer under a sky, and its loudness once it has come. */
  const sung = (song: 'frogs' | 'cicadas' | 'crickets', hour: Hour, air: Partial<Air>): number => {
    const scenery = { ...NOWHERE, [song === 'frogs' ? 'frogs' : song === 'cicadas' ? 'trees' : 'crickets']: { ...one, along: one.along.map((x, i) => (Math.abs(i - (song === 'frogs' ? 77 : song === 'cicadas' ? 59 : 67)) < 2 ? 1000 + (i % 3) : x)) } };
    const at = { ...CLEAR, ...air };
    const [all, without] = [{ [song]: [hum] }, {}].map((songs) => outside(8, at, { speed: slow, scenery, songs, hour })[0]);
    return loudness(all!.map((x, i) => x - without![i]!), 6, 8);
  };

  it('the insects fall silent as the sky closes over, before the rain', () => {
    for (const [song, hour] of [['cicadas', 'day'], ['crickets', 'night']] as const) {
      const fair = sung(song, hour, {});
      expect(fair).toBeGreaterThan(1e-3);
      expect(sung(song, hour, { overcast: 0.5 })).toBeLessThan(0.8 * fair);
      expect(sung(song, hour, { overcast: 1 })).toBe(0);
    }
  });

  it('calls no frogs out where the season has none (#365)', () => {
    const air = { ...CLEAR, overcast: 1, rain: 1 };
    const scenery = { ...NOWHERE, frogs: { first: 77, along: Float64Array.of(1000), out: Float32Array.of(20) } };
    const songs = { frogs: [{ sound: Float32Array.from({ length: RATE }, (_, i) => Math.sin(i / 7)), level: 1 }] };
    const heard = (season: 'autumn' | 'spring'): number => {
      const synth = new OutsideSynth({ sampleRate: RATE, seed: 7 });
      synth.tell({ scenery, songs, hour: songsAt('day', season) });
      const without = new OutsideSynth({ sampleRate: RATE, seed: 7 });
      const of = (s: OutsideSynth) => render(3, 0, (left, right, _, position) => s.render({ position, speed: 0, rolling: false }, 0, left, right, air))[0];
      const bare = of(without);
      return loudness(of(synth).map((x, i) => x - bare[i]!), 2);
    };
    expect(heard('autumn')).toBe(0);
    expect(heard('spring')).toBeGreaterThan(0);
  });

  it('the frogs are louder in it, and some call by day', () => {
    const night = sung('frogs', 'night', {});
    expect(sung('frogs', 'night', { overcast: 1 })).toBeCloseTo(night, 6);
    expect(dB(sung('frogs', 'night', { overcast: 1, rain: 1 }) / night)).toBeGreaterThan(3);
    expect(dB(sung('frogs', 'night', { overcast: 1, rain: 1 }) / night)).toBeLessThan(6);
    expect(sung('frogs', 'day', {})).toBe(0);
    expect(dB(sung('frogs', 'day', { overcast: 1, rain: 1 }) / night)).toBeLessThan(-6);
    expect(sung('frogs', 'day', { overcast: 1, rain: 1 })).toBeGreaterThan(0);
  });
});

describe('the guard over the heaviest rain', () => {
  it('stands well clear of it in every band his words are made out by, doors open or under way', () => {
    // The rain as it goes out beside him: turned down while he speaks. Both before the shut windows' lowpass, which is above these bands.
    const down = MIX.level * 10 ** (DUCK.db / 20);
    const [stood, under] = [hear(6, { ...HEAVY, doors: 1 }, { scenery: { ...NOWHERE, platforms: STATION } }), hear(6, HEAVY, { speed: CRUISE_SPEED })];
    for (let station = 0; station < 4; station++) {
      for (const [line, rain] of [['doors', stood], ['arrival', under]] as const) {
        const said = guardAnnouncement({ seed: 7, station, line, doors: 'right' }, 0.6).map((x) => x * 10 ** (SPOKEN_DB / 20));
        for (const hz of [500, 1000, 2000]) {
          const his = band(said, hz, 1.4, VOICE_RATE);
          const n = VOICE_RATE / 20;
          const by = Array.from({ length: Math.floor(his.length / n) }, (_, i) => Math.sqrt(his.subarray(i * n, (i + 1) * n).reduce((sum, x) => sum + x * x, 0) / n)).sort((a, b) => b - a);
          // His voice, not his breaths: the louder half of it.
          const voice = Math.sqrt(by.slice(0, by.length / 2).reduce((sum, x) => sum + x * x, 0) / (by.length / 2));
          const over = dB(voice / (loudness(band(rain[0], hz), 1) * down));
          expect(over, `${line} ${station} at ${hz} Hz`).toBeGreaterThan(9);
        }
      }
    }
  });
});
