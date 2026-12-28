import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, RAIL_JOINT_SPACING } from '../config';
import { SONGS, type Loop, type Songs } from './outside/chorus';
import type { HourSongs } from './outside/tone';
import { sceneryBetween } from './outside/survey';
import { Noise } from './dsp';
import { createTold } from './motion';
import { RideSynth } from './RideSynth';
import { BLOCK } from './TrainSynth';

const RATE = 48_000;
const ALL: HourSongs = { frogs: 1, cicadas: 1, higurashi: 1, crickets: 1 };

/** Short songs, so that a singer is often near the beginning of its own. */
function songs(at = NaN): Songs {
  const noise = new Noise(5);
  const loop = (): Loop => ({ level: 1, sound: Float32Array.from({ length: 6000 }, (_, i) => (i === at ? NaN : 0.1 * noise.next())) });
  return Object.fromEntries(SONGS.map((song) => [song, [loop(), loop()]]));
}

/** Rides for `seconds`, telling the synth of each frame; `jumps` puts the train elsewhere (m) at a time (s). Each block's loudness, NaN where one is broken. */
function ride(synth: RideSynth, from: number, seconds: number, jumps: (t: number) => number = () => 0): number[] {
  const told = createTold();
  Object.assign(told, { speed: CRUISE_SPEED, run: 1, rain: 0.5, wet: 0.5, overcast: 0.2 });
  const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const loud: number[] = [];
  let distance = from;
  for (let t = 0; t < seconds; t += BLOCK / RATE) {
    distance += (CRUISE_SPEED * BLOCK) / RATE + jumps(t);
    told.joint = Math.floor(distance / RAIL_JOINT_SPACING);
    told.past = distance - told.joint * RAIL_JOINT_SPACING;
    told.lamps = t % 1;
    synth.render(told, left, right);
    loud.push(Math.sqrt(left.reduce((sum, x, i) => sum + x * x + right[i]! ** 2, 0) / BLOCK));
  }
  return loud;
}

describe('all the voices together (#242)', () => {
  it('sound on through hitches, after which the train is put metres ahead or back', () => {
    for (const seed of [7, 9]) {
      let broke = 0;
      const synth = new RideSynth({ sampleRate: RATE, seed }, () => broke++);
      synth.tell({ scenery: sceneryBetween(seed, 0, 3000), songs: songs(), hour: ALL });
      let hitches = 0;
      const loud = ride(synth, 900, 15, (t) => (t > (hitches + 1) * 0.25 ? (hitches++ % 3 === 2 ? -1 : 1) * (3.5 + (hitches % 9)) : 0));
      expect(hitches).toBeGreaterThan(50);
      expect(broke).toBe(0);
      expect(loud.every((x) => x > 0 && x < 2)).toBe(true);
    }
  });

  it('begin anew, with all they were told, should one of them ever break', () => {
    let broke = 0;
    const synth = new RideSynth({ sampleRate: RATE, seed: 7 }, () => broke++);
    synth.tell({ scenery: sceneryBetween(7, 0, 3000), hour: ALL });
    synth.tell({ songs: songs(3000) });
    const loud = ride(synth, 900, 2);
    expect(broke).toBeGreaterThan(0);
    // Silent for that one block, never broken, and sounding again after.
    expect(loud.filter((x) => x === 0)).toHaveLength(broke);
    expect(loud.every(Number.isFinite)).toBe(true);
    expect(broke).toBeLessThan(loud.length / 5);
  });

  it('begin anew should one throw, and rest a second should one throw again at once', () => {
    const why: string[] = [];
    const synth = new RideSynth({ sampleRate: RATE, seed: 7 }, (words) => why.push(words));
    const { train } = synth as unknown as { train: { render: () => void } };
    train.render = () => {
      throw new Error('no such voice');
    };
    const loud = ride(synth, 900, 1);
    expect(why).toEqual(['Error: no such voice']);
    expect(loud.filter((x) => x === 0)).toHaveLength(1);

    const make = Object.getPrototypeOf(train) as { render: () => void };
    const { render } = make;
    make.render = () => {
      throw new Error('never again');
    };
    try {
      expect(ride(synth, 900, 3).every((x) => x === 0)).toBe(true);
    } finally {
      make.render = render;
    }
    // At once, a block later, and then once a second.
    expect(why.length).toBeLessThanOrEqual(5);
    expect(ride(synth, 900, 2).at(-1)).toBeGreaterThan(0);
  });
});
