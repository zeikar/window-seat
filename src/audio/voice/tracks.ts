import type { Beat, Delivery, Utterance } from './delivery';
import type { Mora } from './kana';
import { CONSONANTS, HI, NEUTRAL, PALATAL, VOWELS, type ConsonantSound, type Formants, type Hiss } from './phones';
import type { Speaker } from './speakers';
import { pitchOf } from './tune';

/*
 * The movements of the voice, sampled every FRAME_S: what the throat and the mouth do from moment
 * to moment, which voice.ts then turns into sound.
 */

export const FRAME_S = 0.002;

/** How much quieter a word gets where it is swallowed (dB). */
const SWALLOWED_DB = 9;

export interface Tracks {
  readonly frames: number;
  /** The voice's pitch (Hz) and how loud it is. */
  readonly pitch: Float32Array;
  readonly voice: Float32Array;
  /** The highest the voice's overtones reach (Hz). */
  readonly dark: Float32Array;
  /** Breath through the mouth. */
  readonly breath: Float32Array;
  /** The mouth's first three resonances (Hz). */
  readonly formants: readonly [Float32Array, Float32Array, Float32Array];
  /** 0 with the nose shut off, 1 with the sound coming out of it. */
  readonly nose: Float32Array;
  /** Two bands of hissing: where, how wide (Hz) and how loud. */
  readonly hissHz: readonly [Float32Array, Float32Array];
  readonly hissWidth: readonly [Float32Array, Float32Array];
  readonly hissLevel: readonly [Float32Array, Float32Array];
}

/**
 * Draws the movements of `speaker` saying `utterance`. `mumble`, 0 to 1, is how little the mouth bothers: vowels
 * drift towards the middle, stops don't quite close, everything runs together.
 */
export function drawTracks(utterance: Utterance, speaker: Speaker, mumble: number): Tracks {
  const frames = Math.ceil(utterance.duration / FRAME_S) + 1;
  const track = (fill = 0): Float32Array => new Float32Array(frames).fill(fill);
  const tracks: Tracks = {
    frames,
    pitch: track(),
    voice: track(),
    dark: track(speaker.bright),
    breath: track(),
    formants: [track(), track(), track()],
    nose: track(speaker.nasal + 0.12 * mumble),
    hissHz: [track(3000), track(5000)],
    hissWidth: [track(1000), track(2000)],
    hissLevel: [track(), track()],
  };
  const { beats } = utterance;
  const care = track(1);
  const mouth = new Path();
  beats.forEach((beat, i) => {
    const before = beat.first ? null : beats[i - 1]!;
    const after = beat.last ? null : beats[i + 1]!;
    // A swallowed word is hardly formed, and hardly voiced.
    drawBeat(tracks, mouth, beat, before, after, mumble + (1 - mumble) * beat.swallowed);
    fill(care, beat.start, beat.end, 10 ** ((-SWALLOWED_DB * beat.swallowed) / 20));
  });
  mouth.draw(tracks.formants, frames);
  drawPitch(tracks.pitch, utterance, speaker.pitch, 1 - 0.35 * mumble);
  // The mouth has weight; a mumbled one hardly moves.
  for (const f of tracks.formants) smooth(f, 0.018 + 0.03 * mumble);
  smooth(tracks.nose, 0.036);
  effort(tracks);
  smooth(care, 0.08);
  sag(care, utterance, speaker.delivery.sag);
  for (const level of [tracks.voice, tracks.breath, ...tracks.hissLevel]) for (let n = 0; n < frames; n++) level[n]! *= care[n]!;
  smooth(tracks.voice, 0.014 + 0.012 * mumble);
  smooth(tracks.dark, 0.014);
  smooth(tracks.breath, 0.014);
  for (const level of tracks.hissLevel) smooth(level, 0.007);
  return tracks;
}

function drawBeat(t: Tracks, mouth: Path, beat: Beat, before: Beat | null, after: Beat | null, mumble: number): void {
  const { mora } = beat;
  const sound = mora.consonant === null ? null : CONSONANTS[mora.consonant];
  const lazy = 1 - 0.55 * mumble;

  if (sound) {
    const vowel = VOWELS[mora.vowel!];
    const raised = isRaised(mora);
    // っ is this consonant's own hold, begun a mora early.
    const held = before?.mora.kind === 'stop' ? before.start : beat.start;
    const from = before ? resonances(before.mora) : null;
    if (from) mouth.to(held, near(sound, from, raised));
    mouth.to(beat.release, near(sound, vowel, raised));
    if (beat.vowel > beat.release) mouth.to(beat.vowel, lerp(near(sound, vowel, raised), vowel, sound.releaseBreath > 0.1 ? 0.35 : 0.12));

    // A stop said lazily leaks the voice through.
    const leak = sound.holdHiss || sound.nasal ? 0 : 0.2 * mumble;
    fill(t.voice, held, beat.release, sound.voice + leak * (1 - sound.voice));
    fill(t.voice, beat.release, beat.vowel, sound.releaseVoice + leak);
    fill(t.dark, held, beat.release, sound.dark + 500 * mumble);
    fill(t.breath, held, beat.release, sound.holdBreath * lazy);
    fill(t.breath, beat.release, beat.vowel, sound.releaseBreath * lazy);
    if (sound.nasal) fill(t.nose, held - 0.015, beat.release + 0.01, 1);
    const hold = mora.consonant === 'h' && raised ? HI : sound.holdHiss;
    if (hold) drawHiss(t, held, beat.release, hold, lazy, vowel);
    if (sound.releaseHiss) {
      // A burst at the end of a hold; a longer hiss dies towards the vowel.
      drawHiss(t, beat.release, beat.vowel, sound.releaseHiss, lazy, vowel);
      for (const level of t.hissLevel) ramp(level, beat.release, beat.vowel, 1.3, 0.5);
    }
  }

  if (mora.kind === 'stop') return;
  if (mora.kind === 'nasal') {
    // ん takes the place of what follows it.
    const next = after?.mora ?? null;
    const place = next?.consonant ? near(CONSONANTS[next.consonant], NASAL, isRaised(next)) : NASAL;
    mouth.to(beat.start + 0.03, place);
    mouth.to(beat.end - 0.01, place);
    fill(t.voice, beat.start, beat.end, 0.72);
    fill(t.dark, beat.start + 0.01, beat.end, 850);
    fill(t.nose, beat.start - 0.02, beat.end, 1);
    return;
  }

  const target = resonances(mora);
  const length = beat.end - beat.vowel;
  const next = after ? nextOf(after) : null;
  // How far the vowel falls short of itself: the shorter it is, and the lazier the mouth.
  const short = Math.min(0.32, 0.55 * Math.exp(-length / 0.06)) * (sound ? 1 : 0.5) + 0.12 * mumble;
  const sides = lerp(sound ? near(sound, target, isRaised(mora)) : target, next ?? target, 0.5);
  const reached = lerp(lerp(target, sides, short), NEUTRAL, 0.06 + 0.45 * mumble);
  const glideIn = sound ? sound.glide / 1000 : 0.045;
  const glideOut = after?.mora.consonant ? CONSONANTS[after.mora.consonant].glide / 1000 : 0.045;
  const fit = Math.min(1, length / (glideIn + glideOut));
  if (!sound && !beat.first) mouth.to(beat.vowel, lerp(before ? resonances(before.mora) : target, target, 0.5));
  mouth.to(beat.vowel + glideIn * fit, reached);
  if (beat.end - glideOut * fit > beat.vowel + glideIn * fit) mouth.to(beat.end - glideOut * fit, reached);
  if (!after) mouth.to(beat.end, lerp(reached, NEUTRAL, 0.25));

  if (mora.devoiced) {
    whisper(t, beat, sound!, target, lazy);
    return;
  }
  // i and u are thin; the crew speak up on them.
  const strength = mora.vowel === 'i' || mora.vowel === 'u' ? 1.15 : mora.vowel === 'a' ? 0.92 : 1;
  fill(t.voice, beat.vowel, beat.end, strength);
  // The voice takes a few cycles to catch, breathily, after silence or a voiceless sound.
  if (!sound ? beat.first : sound.voice < 0.3) {
    ramp(t.voice, beat.vowel, beat.vowel + 0.035, beat.first ? 0.3 : 0.55, 1);
    ramp(t.dark, beat.vowel, beat.vowel + 0.03, 0.6, 1);
    fill(t.breath, beat.vowel, beat.vowel + 0.02, 0.05);
  }
  if (beat.last || (after?.last === true && after.mora.devoiced)) {
    // The end of a breath fades and turns breathy.
    const from = Math.max(beat.vowel, beat.end - (after ? 0.05 : 0.14));
    ramp(t.voice, from, beat.end, 1, after ? 0.6 : 0.12);
    ramp(t.dark, from, beat.end, 1, 0.55);
    if (!after) fill(t.breath, beat.end - 0.09, beat.end, 0.05);
  }
}

/** A vowel without its voice: the consonant's hiss or breath goes on and dies away. */
function whisper(t: Tracks, beat: Beat, sound: ConsonantSound, target: Formants, lazy: number): void {
  const hiss = sound.holdHiss ?? (sound.releaseBreath > 0.1 ? null : sound.releaseHiss) ?? null;
  const from = sound.holdHiss ? beat.start : beat.release;
  if (hiss) {
    drawHiss(t, from, beat.end, hiss, lazy, target);
    // A long hiss dies slowly; one let go from a shut mouth is over sooner.
    const start = sound.holdHiss ? beat.vowel : beat.release;
    // At a sentence's end there is little breath left for it.
    if (beat.last) for (const level of t.hissLevel) ramp(level, from, beat.end, 0.55, 0.55);
    for (const level of t.hissLevel) ramp(level, start, beat.end, sound.holdHiss ? 1 : 1.3, beat.last ? 0.05 : sound.holdHiss ? 0.5 : 0.15);
  }
  fill(t.breath, beat.vowel, beat.end, (hiss ? 0.03 : 0.2) * lazy);
  ramp(t.breath, beat.vowel, beat.end, 1, 0.3);
}

function drawHiss(t: Tracks, from: number, to: number, hiss: Hiss, level: number, vowel: Formants): void {
  for (const band of [0, 1] as const) {
    // A band without a place of its own follows the vowel: k is said where the vowel will be.
    const hz = hiss.hz[band] || Math.min(3100, vowel[1] * 1.35);
    fill(t.hissHz[band], from - 0.004, to + 0.004, hz);
    fill(t.hissWidth[band], from - 0.004, to + 0.004, hiss.width[band]);
    fill(t.hissLevel[band], from, to, hiss.level[band] * level);
  }
}

/** ん's own resonances, when nothing follows to shape it. */
const NASAL: Formants = [400, 1150, 2300];

function resonances(mora: Mora): Formants {
  return mora.vowel === null ? NASAL : VOWELS[mora.vowel];
}

function isRaised({ consonant, palatal, vowel }: Mora): boolean {
  return palatal || (vowel === 'i' && !LIPS.has(consonant));
}

/** Said with the lips, which leave the tongue to the vowel. */
const LIPS: ReadonlySet<string | null> = new Set(['m', 'b', 'p', 'f']);

/** Where the mouth is heading at the end of a vowel. */
function nextOf(after: Beat): Formants | null {
  const { mora } = after;
  if (mora.consonant) return near(CONSONANTS[mora.consonant], resonances(mora), isRaised(mora));
  return mora.kind === 'stop' ? null : resonances(mora);
}

/** The mouth at the edge of a consonant, beside `vowel`. */
function near(sound: ConsonantSound, vowel: Formants, raised: boolean): Formants {
  const at = (i: 0 | 1 | 2): number => {
    const plain = sound.locus[i] + sound.keep[i] * (vowel[i] - sound.locus[i]);
    if (!raised) return plain;
    return (plain + PALATAL.locus[i] + PALATAL.keep[i] * (vowel[i] - PALATAL.locus[i])) / 2;
  };
  return [at(0), at(1), at(2)];
}

function lerp(a: Formants, b: Formants, share: number): Formants {
  return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share];
}

/** The mouth's way from place to place, easing in and out of each. */
class Path {
  private readonly times: number[] = [];
  private readonly places: Formants[] = [];

  to(time: number, place: Formants): void {
    this.times.push(Math.max(time, this.times.at(-1) ?? 0));
    this.places.push(place);
  }

  draw(out: Tracks['formants'], frames: number): void {
    let k = 0;
    for (let n = 0; n < frames; n++) {
      const time = n * FRAME_S;
      while (k < this.times.length - 2 && this.times[k + 1]! <= time) k++;
      const a = this.times[k]!;
      const b = this.times[k + 1] ?? a;
      const x = b > a ? Math.min(Math.max((time - a) / (b - a), 0), 1) : time < a ? 0 : 1;
      const ease = x * x * (3 - 2 * x);
      const from = this.places[k]!;
      const to = this.places[k + 1] ?? from;
      for (const i of [0, 1, 2] as const) out[i][n] = from[i] + (to[i] - from[i]) * ease;
    }
  }
}

/** A voice pushed higher is also louder and brighter, and sinks into the throat as it falls. */
function effort(t: Tracks): void {
  let sum = 0;
  let said = 0;
  for (let n = 0; n < t.frames; n++) {
    if (t.voice[n]! < 0.3) continue;
    sum += Math.log2(t.pitch[n]!);
    said++;
  }
  const middle = said > 0 ? 2 ** (sum / said) : t.pitch[0]!;
  for (let n = 0; n < t.frames; n++) {
    const semitones = Math.min(5, Math.max(-7, 12 * Math.log2(t.pitch[n]! / middle)));
    t.voice[n]! *= 10 ** ((0.3 * semitones) / 20);
    t.dark[n]! *= 2 ** (semitones / 28);
  }
}

/** The breath runs out: each one is loudest early on and sinks by so many decibels to its end. */
function sag(level: Float32Array, { beats }: Utterance, [phrase, close]: Delivery['sag']): void {
  let from = 0;
  for (const beat of beats) {
    if (beat.first) from = beat.start;
    if (!beat.last) continue;
    const by = beat.closes ? close : phrase;
    const first = Math.round(from / FRAME_S);
    const last = Math.min(level.length, Math.round(beat.end / FRAME_S));
    for (let n = first; n < last; n++) level[n]! *= 10 ** ((-by * ((n - first) / (last - first)) ** 2) / 20);
  }
}

function drawPitch(out: Float32Array, { beats, breaths }: Utterance, ground: number, range: number): void {
  let k = 0;
  for (let n = 0; n < out.length; n++) {
    const time = n * FRAME_S;
    // Between two breaths the throat gets ready for the next.
    while (k < breaths.length - 1 && time >= breaths[k + 1]!.from - 0.06) k++;
    out[n] = pitchOf(breaths[k]!, Math.max(time, breaths[k]!.from - 0.06)) * range;
  }
  // The mouth pulls at the larynx: i and u sit higher than a, and a stopped or buzzing sound holds the pitch down.
  const pull = new Float32Array(out.length);
  for (const { mora, start, vowel, end } of beats) {
    fill(pull, vowel, end, mora.vowel === 'i' || mora.vowel === 'u' ? 0.35 : mora.vowel === 'a' ? -0.3 : 0);
    const sound = mora.consonant === null ? null : CONSONANTS[mora.consonant];
    if (sound && sound.voice > 0.2 && !sound.nasal && sound.voice < 0.7) fill(pull, start, vowel, -0.9);
  }
  smooth(pull, 0.05);
  for (let n = 0; n < out.length; n++) out[n] = ground * 2 ** ((out[n]! + pull[n]!) / 12);
}

function fill(track: Float32Array, from: number, to: number, value: number): void {
  track.fill(value, Math.max(0, Math.round(from / FRAME_S)), Math.max(0, Math.round(to / FRAME_S)));
}

/** Multiplies a stretch of a track by a line from `a` to `b`. */
function ramp(track: Float32Array, from: number, to: number, a: number, b: number): void {
  const first = Math.round(from / FRAME_S);
  const last = Math.min(track.length, Math.round(to / FRAME_S));
  for (let n = first; n < last; n++) track[n]! *= a + ((b - a) * (n - first)) / (last - first);
}

/** Runs a mean `seconds` wide over a track, twice, so that nothing turns a corner. */
function smooth(track: Float32Array, seconds: number): void {
  const reach = Math.max(1, Math.round(seconds / FRAME_S / 4));
  const from = new Float32Array(track.length);
  const last = track.length - 1;
  for (let pass = 0; pass < 2; pass++) {
    from.set(track);
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += from[Math.min(Math.max(k, 0), last)]!;
    for (let n = 0; n <= last; n++) {
      track[n] = sum / (2 * reach + 1);
      sum += from[Math.min(n + reach + 1, last)]! - from[Math.max(n - reach, 0)]!;
    }
  }
}
