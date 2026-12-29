import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED, RAIL_JOINT_SPACING } from '../config';
import { Loose } from './body';
import { Noise, noiseGain, VOICED_RATE } from './dsp';
import { InverterDrive } from './inverter';
import { Knocks } from './knocks';
import { createTold } from './motion';
import { Bridge } from './outside/bridge';
import { OtherTrain } from './outside/otherTrain';
import { Rain } from './outside/rain';
import { NOWHERE, type Scenery } from './outside/scenery';
import { Tunnel } from './outside/tunnel';
import { RideSynth } from './RideSynth';
import { Rolling } from './rolling';
import { BODY } from './tone';
import { OWN_FROM } from './train';
import { BLOCK } from './TrainSynth';

// A headset in a call plays 16 000 samples a second, a USB sound device up to 192 000. The train must be as loud from each (#277).

const OTHERS = [16_000, 24_000, 44_100, 88_200, 96_000, 192_000];
/** One voice by itself is tried at the slowest and at a fast one: what is wrong at these is wrong between them. */
const FAR_APART = [16_000, 96_000];
const SEEDS = [7, 3_735_928_559];

/** Adds a sound's next block to both ears, `t` (s) being when it begins. */
type Voice = (left: Float32Array, right: Float32Array, t: number) => void;
type Make = (rate: number, seed: number) => Voice;

/** How loud a voice is on the average (dB), over `seconds` of it with each seed, but for the first half second. */
function loudness(make: Make, rate: number, seconds: number): number {
  const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  let [sum, n] = [0, 0];
  for (const seed of SEEDS) {
    const voice = make(rate, seed);
    for (let b = 0; b < (seconds * rate) / BLOCK; b++) {
      left.fill(0);
      right.fill(0);
      voice(left, right, (b * BLOCK) / rate);
      if (b * BLOCK < rate / 2) continue;
      for (let i = 0; i < BLOCK; i++) sum += left[i]! ** 2 + right[i]! ** 2;
      n += 2 * BLOCK;
    }
  }
  return 10 * Math.log10(sum / n);
}

/** At each rate, how much louder it is than at the one its level was set at (dB). */
function against(make: Make, seconds: number, rates: readonly number[]): Record<number, number> {
  const voiced = loudness(make, VOICED_RATE, seconds);
  expect(voiced).toBeGreaterThan(-75);
  return Object.fromEntries(rates.map((rate) => [rate, loudness(make, rate, seconds) - voiced]));
}

const expectAlike = (byRate: Record<number, number>, within = 1): void => {
  for (const [rate, dB] of Object.entries(byRate)) expect(Math.abs(dB), `${dB.toFixed(2)} dB at ${rate} Hz`).toBeLessThan(within);
};

/** All that the audio thread makes, on a ride through `scenery` at a speed (m/s). */
const riding = (speed: number, scenery: Partial<Scenery> = {}, rain = 0): Make => (rate, seed) => {
  const synth = new RideSynth({ sampleRate: rate, seed });
  synth.tell({ scenery: { ...NOWHERE, ...scenery } });
  const told = Object.assign(createTold(), { speed, run: 1, rain, wet: rain, overcast: rain });
  return (left, right, t) => {
    const distance = 1000 + speed * t;
    told.joint = Math.floor(distance / RAIL_JOINT_SPACING);
    told.past = distance - told.joint * RAIL_JOINT_SPACING;
    synth.render(told, left, right);
  };
};
/** The train met, heard from ours that stands. */
const met = (kind: 'through' | 'stops'): Make => (rate, seed) => {
  const other = new OtherTrain({ sampleRate: rate, seed });
  other.tell({ kind, at: 3, speed: kind === 'through' ? 16 : 0, stop: 1000 });
  return (left, right, t) => other.add(left, right, { position: 1000, speed: 0 }, { speed: 0, accel: 0, run: 1, stood: t });
};

const EVERYWHERE = [{ start: -1e4, end: 1e5 }];
/** So short that nothing of them is heard but how the train comes on and off. */
const SHORT = Array.from({ length: 40 }, (_, i) => ({ start: 10 + 10 * i, end: 10.01 + 10 * i }));
const SILENCE = new Float32Array(BLOCK);
const moment = (t: number) => ({ distance: CRUISE_SPEED * t, speed: CRUISE_SPEED, time: t });

describe('at any rate a sound device runs at', () => {
  it('what is made at 48 kHz is made as it was', () => {
    expect(noiseGain(48_000)).toBe(1);
  });

  it.each<[string, Make, number?]>([
    ['running', riding(CRUISE_SPEED)],
    ['standing', riding(0)],
    ['in a tunnel', riding(CRUISE_SPEED, { tunnels: EVERYWHERE })],
    ['on a bridge', riding(CRUISE_SPEED, { bridges: EVERYWHERE })],
    ['along a platform', riding(CRUISE_SPEED / 2, { platforms: EVERYWHERE })],
    ['standing in the rain', riding(0, {}, 1)],
    ['past a train that runs through', met('through'), 6],
    ['beside one that comes to stand', met('stops'), 5],
  ])('the ride is as loud %s', (_, make, seconds = 4) => {
    expectAlike(against(make, seconds, OTHERS));
  }, 30_000);

  // Each voice by itself: most would be lost under the rolling, were one of them not alike.
  it.each<[string, Make, number?, number?]>([
    ['knocks', (rate, seed) => {
      const knocks = new Knocks(rate, seed, new Noise(seed));
      let joint = 0;
      return (left, right, t) => {
        if (t >= joint * 0.2) knocks.strike(OWN_FROM, joint++, CRUISE_SPEED, 0);
        knocks.add(left, right);
      };
    }],
    ...(['creak', 'rattle'] as const).map((name): [string, Make, number] => [`${name}s`, (rate, seed) => {
      const loose = new Loose(BODY[name], 0, 1, rate, seed, new Noise(seed));
      let nth = 0;
      return (left, right, t) => {
        if (t >= nth * 0.4) loose.begin(nth++, 0x6b40, CRUISE_SPEED, 0);
        loose.add(left, right);
      };
    }, 20]),
    ["brakes' rub", (rate, seed) => {
      const rolling = new Rolling(rate, seed, new Noise(seed));
      return (left, right, t) => rolling.add(left, right, t, 1, 1);
    }],
    ['motors', (rate, seed) => {
      const drive = new InverterDrive(rate, seed, 0);
      return (left, right) => drive.add(left, right, 8, 1);
    }],
    ["the air's push at a tunnel's mouths", (rate, seed) => {
      const tunnel = new Tunnel(rate, BLOCK, seed);
      return (left, right, t) => tunnel.add(left, right, SILENCE, SILENCE, SHORT, moment(t));
    }, 12],
    ["the blows at a bridge's ends", (rate, seed) => {
      const bridge = new Bridge(rate, BLOCK, seed);
      return (left, right, t) => bridge.add(left, right, SILENCE, SILENCE, SHORT, moment(t));
    }, 12],
    ['the rain on roof, window and land', (rate, seed) => {
      const rain = new Rain(rate, BLOCK, seed);
      return (left, right, t) => rain.add(left, right, NOWHERE, moment(t), { overcast: 1, rain: 1, wet: 1, doors: 1 });
    }],
    // So few, and some so much bigger, that chance alone sets them a dB or two apart.
    ["the eaves' last drops", (rate, seed) => {
      const rain = new Rain(rate, BLOCK, seed);
      return (left, right, t) => rain.add(left, right, { ...NOWHERE, platforms: [{ start: -40, end: 40 }] }, { distance: 0, speed: 0, time: t }, { overcast: 0, rain: 0, wet: 1, doors: 1 });
    }, 30, 2.5],
  ])('so is each voice by itself: %s', (_, make, seconds = 6, within = 1) => {
    expectAlike(against(make, seconds, FAR_APART), within);
  }, 30_000);
});
