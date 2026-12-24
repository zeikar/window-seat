import { hash, hash01 } from '../../sim/random';
import { samples, silence, smoothstep, STOP_RATE, TAU, type Samples } from './kit';

/*
 * The departure melody of a station, out of its hash: four short bars over a plain run of chords, as
 * a music box would have it. Ours, every one: no station's or railway's own.
 */

export interface Note {
  /** When it is struck (s), its pitch (MIDI), and how loud it is. */
  readonly at: number;
  readonly pitch: number;
  readonly level: number;
  /** How long it rings (time constant, s). */
  readonly ring: number;
}

/** About one station in four has no melody: a small one, where the guard's whistle does. */
const WITHOUT = 0.27;

/** A melody takes no longer than this (s), its last note's ringing with it. */
export const MELODY_MAX_S = 5.6;

/** Runs of four chords, as steps of the scale: each comes home, or leaves the door open. */
const CHORDS = [
  [1, 4, 5, 1], [4, 5, 6, 1], [6, 4, 5, 1], [1, 6, 2, 5], [4, 3, 2, 1], [2, 5, 3, 6], [1, 5, 4, 1], [4, 1, 2, 5],
] as const;

/**
 * The figures of a bar: which of the chord's notes, counted up from the bar's own lowest, is struck on each
 * of its steps; a dot lets the last one ring. Of six steps, and of eight.
 */
const FIGURES = {
  6: ['0123.2', '2.0132', '3210.1', '02.413', '31.204', '0.2341', '4.3120', '1.302.'],
  8: ['0123.21.', '2.103.2.', '31.20.13', '0.2.4321', '4.2.3.10', '02.13.42', '1.0.2.34', '3.421.0.'],
} as const;
/** How the last bar comes to rest. */
const ENDINGS = { 6: ['2.3...', '31.2..', '0.24..', '432...'], 8: ['2.1.3...', '0.2.4...', '3.21....', '1.34....'] } as const;

const MAJOR = [0, 2, 4, 5, 7, 9, 11] as const;

/** Whether a melody is played at a station at all. */
export function hasMelody(seed: number, station: number): boolean {
  return hash01(seed, station, 0x3e10) >= WITHOUT;
}

/** The notes of a station's melody, the same each time. */
export function melodyOf(seed: number, station: number): Note[] {
  const pick = <T>(from: readonly T[], salt: number): T => from[hash(seed, station, 0x3e20 + salt) % from.length]!;
  const steps = pick([6, 8] as const, 0);
  const step = (steps === 6 ? 0.194 : 0.147) * (0.95 + 0.1 * hash01(seed, station, 0x3e11));
  const key = 65 + (hash(seed, station, 0x3e12) % 7);
  const chords = pick(CHORDS, 1);
  const first = pick(FIGURES[steps], 2);
  const second = pick(FIGURES[steps], 3);
  const bars = [first, second, first, pick(ENDINGS[steps], 4)];
  const notes: Note[] = [];
  let foot = key + 5;
  bars.forEach((figure, b) => {
    const tones = chordTones(key, chords[b]!);
    // Each bar starts from the chord's note nearest to where the last one did, with room above for the figure.
    const near = tones.reduce((best, tone, i) => (Math.abs(tone - foot) < Math.abs(tones[best]! - foot) ? i : best), 0);
    const from = Math.min(near, tones.length - 5);
    foot = tones[from]!;
    const start = b * steps * step;
    const last = b === bars.length - 1;
    [...figure].forEach((mark, i) => {
      if (mark === '.') return;
      const pitch = tones[from + Number(mark)]!;
      const on = i === 0 ? 1 : i % 2 === 0 ? 0.82 : 0.7;
      const rests = last && !/\d/.test(figure.slice(i + 1));
      notes.push({ at: start + i * step, pitch, level: on, ring: rests ? 0.42 : 0.3 });
    });
    // The low voice under each bar.
    const root = key - 12 + MAJOR[chords[b]! - 1]!;
    notes.push({ at: start, pitch: root, level: 0.42, ring: 0.42 });
    if (!last) notes.push({ at: start + (steps / 2) * step, pitch: tones[0]!, level: 0.3, ring: 0.3 });
  });
  return notes.sort((a, b) => a.at - b.at);
}

/** The notes of the triad on a step of the scale, from low to high over two octaves. */
function chordTones(key: number, chord: number): number[] {
  const tones: number[] = [];
  for (let octave = -1; octave <= 2; octave++) {
    for (const third of [0, 2, 4]) {
      const step = chord - 1 + third;
      tones.push(key + 12 * (octave + Math.floor(step / 7)) + MAJOR[step % 7]!);
    }
  }
  return tones.filter((tone) => tone >= key + 2 && tone <= key + 26).sort((a, b) => a - b);
}

/** Plays notes on an electric music box, as they leave the machine: what the loudspeaker makes of them is in platform.ts. */
export function play(notes: readonly Note[], seconds: number): Samples {
  const out = silence(seconds);
  for (const { at, pitch, level, ring } of notes) {
    const hz = 440 * 2 ** ((pitch - 69) / 12);
    const first = samples(at);
    const step = (TAU * hz) / STOP_RATE;
    for (let n = 0; first + n < out.length; n++) {
      const t = n / STOP_RATE;
      if (t > ring * 7) break;
      const struck = 1 - Math.exp(-t / 0.0025);
      const w = step * n;
      const bell = 1.3 * Math.exp(-t / 0.09) * Math.sin(3 * w);
      out[first + n]! += 0.2 * level * struck * Math.exp(-t / ring) * (Math.sin(w + 0.35 * bell) + 0.28 * Math.exp(-t / 0.2) * Math.sin(2 * w));
    }
  }
  for (let n = 0; n < out.length; n++) out[n]! *= 1 - smoothstep(seconds - 0.25, seconds, n / STOP_RATE);
  return out;
}
