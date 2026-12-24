import { describe, expect, it } from 'vitest';
import { DOORS_SIDE, wording } from './announcements';
import { deliver } from './delivery';
import { parseKana } from './kana';
import { VOWELS } from './phones';
import { say } from './say';
import { GUARD, TAPE_VOICE, type Speaker } from './speakers';
import { drawTracks, FRAME_S } from './tracks';
import { VOICE_RATE } from './voice';

const ARRIVAL = wording({ seed: 7, station: 0, line: 'arrival' });

/** The power of `sound` around `at` seconds at `hz`. */
function power(sound: Float32Array, at: number, hz: number, seconds = 0.06): number {
  const length = Math.round(seconds * VOICE_RATE);
  const from = Math.round(at * VOICE_RATE) - length / 2;
  let re = 0;
  let im = 0;
  for (let n = 0; n < length; n++) {
    const x = sound[from + n]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / length));
    re += x * Math.cos((2 * Math.PI * hz * n) / VOICE_RATE);
    im += x * Math.sin((2 * Math.PI * hz * n) / VOICE_RATE);
  }
  return re * re + im * im;
}

function band(sound: Float32Array, at: number, from: number, to: number): number {
  let sum = 0;
  for (let hz = from; hz <= to; hz += 15) sum += power(sound, at, hz);
  return sum;
}

/** The pitch around `at` seconds, by the shift at which the sound is most like itself. */
function pitchAt(sound: Float32Array, at: number, lowest: number, highest: number): number {
  const from = Math.round(at * VOICE_RATE);
  let best = 0;
  let found = 0;
  for (let lag = Math.floor(VOICE_RATE / highest); lag <= VOICE_RATE / lowest; lag++) {
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let n = from; n < from + 480; n++) {
      xy += sound[n]! * sound[n + lag]!;
      xx += sound[n]! ** 2;
      yy += sound[n + lag]! ** 2;
    }
    const like = xy / Math.sqrt(xx * yy);
    if (like > best) [best, found] = [like, VOICE_RATE / lag];
  }
  return found;
}

describe('the delivery', () => {
  const said = (speaker: Speaker) => deliver(parseKana(ARRIVAL.text), speaker.delivery, ARRIVAL.variation);

  it('gives each sound its own length at the speaker\'s pace, and draws out the end of a phrase, the guard more than the tape', () => {
    const lengths = (speaker: Speaker): { inner: number[]; drawn: number[] } => {
      const { beats } = said(speaker);
      const drawn = beats.filter((b, i) => (b.last ? !b.mora.devoiced : beats[i + 1]!.last && beats[i + 1]!.mora.devoiced));
      const inner = beats.filter((b) => !b.last && !drawn.includes(b));
      return { inner: inner.map((b) => b.end - b.start), drawn: drawn.map((b) => b.end - b.vowel) };
    };
    for (const speaker of [GUARD, TAPE_VOICE]) {
      const { inner, drawn } = lengths(speaker);
      const mean = inner.reduce((a, b) => a + b) / inner.length;
      expect(Math.max(...inner) / Math.min(...inner)).toBeGreaterThan(1.3);
      expect(Math.max(...inner) / Math.min(...inner)).toBeLessThan(2.6);
      expect(Math.abs(1 / mean / speaker.delivery.pace - 1)).toBeLessThan(0.12);
      expect(Math.min(...drawn)).toBeGreaterThan(mean * 0.6);
    }
    expect(Math.min(...lengths(GUARD).drawn)).toBeGreaterThan(Math.max(...lengths(TAPE_VOICE).drawn));
  });

  it('cuts a vowel short before a voiceless sound', () => {
    const [short, long] = ['なたな、', 'なだな、'].map((text) => {
      const { beats } = deliver(parseKana(text), GUARD.delivery, 1);
      return beats[0]!.end - beats[0]!.vowel;
    });
    expect(short).toBeLessThan(long! * 0.96);
  });

  it('runs forward in time, and pauses only between breaths', () => {
    const { beats, duration } = said(GUARD);
    beats.forEach((b, i) => {
      expect(b.release).toBeGreaterThanOrEqual(b.start);
      expect(b.end).toBeGreaterThan(b.vowel);
      const gap = (beats[i + 1]?.start ?? duration) - b.end;
      if (b.last) expect(gap).toBeGreaterThan(0.05);
      else expect(gap).toBeCloseTo(0, 9);
    });
  });
});

describe('the voice', () => {
  it('names the side the platforms are on: the window, on the right of the way the train goes', () => {
    expect(DOORS_SIDE).toBe('みぎがわ');
    expect(ARRIVAL.text).toContain('みぎがわ');
  });

  it('says a line the same each time, and another variation of it otherwise', () => {
    const once = say('まもなく、', GUARD, { variation: 4 });
    expect(say('まもなく、', GUARD, { variation: 4 })).toEqual(once);
    expect(say('まもなく、', GUARD, { variation: 5 })).not.toEqual(once);
  });

  it.each([['guard', GUARD], ['tape', TAPE_VOICE]] as const)('keeps every sample finite and within reach (%s)', (_, speaker) => {
    for (const mumble of [0, 1]) {
      const sound = say("ぱぴぷ、きゃっか、しゅんぺい/ひゃくふじ、ざじずぜぞ、べびぶ、りょうわ、んん。" + ARRIVAL.text, speaker, { variation: 9, mumble });
      expect(sound.every((x) => Math.abs(x) < 4)).toBe(true);
      expect(sound.some((x) => Math.abs(x) > 0.3)).toBe(true);
    }
  });

  it.each([['guard', GUARD], ['tape', TAPE_VOICE]] as const)('sings each vowel at its own resonances (%s)', (_, speaker) => {
    const text = 'あ、い、う、え、お、';
    const sound = say(text, speaker, { variation: 2 });
    const { beats } = deliver(parseKana(text), speaker.delivery, 2);
    // The second resonance stands over a dip below it and over what lies above it.
    for (const beat of beats) {
      const [f1, f2] = VOWELS[beat.mora.vowel!].map((hz, i) => hz * speaker.mouth[i as 0 | 1]);
      if (f2! - f1! < 700) continue;
      const at = (beat.vowel + beat.end) / 2;
      const second = band(sound, at, f2! - 160, f2! + 160);
      let dip = Infinity;
      for (let hz = f1! + 250; hz <= f2! - 250; hz += 50) dip = Math.min(dip, band(sound, at, hz - 160, hz + 160));
      expect(second, beat.mora.vowel!).toBeGreaterThan(dip * 1.5);
      expect(second, beat.mora.vowel!).toBeGreaterThan(band(sound, at, f2! + 190, f2! + 510) * 1.2);
    }
  });

  it.each([['guard', GUARD, 90, 190], ['tape', TAPE_VOICE, 150, 320]] as const)('keeps to the tune it is given (%s)', (_, speaker, lowest, highest) => {
    const sound = say(ARRIVAL.text, speaker, { variation: ARRIVAL.variation });
    const utterance = deliver(parseKana(ARRIVAL.text), speaker.delivery, ARRIVAL.variation);
    const tracks = drawTracks(utterance, speaker, 0);
    utterance.beats.forEach((beat, i) => {
      // A drawn-out end falls too fast to have one pitch: neither it nor the で of です.
      if (beat.mora.devoiced || beat.last || utterance.beats[i + 1]!.mora.devoiced) return;
      const at = (beat.vowel + beat.end) / 2;
      // What was planned over the stretch that is listened to.
      const from = Math.round(at / FRAME_S);
      const planned = tracks.pitch.slice(from, from + 19).reduce((a, b) => a + b, 0) / 19;
      expect(Math.abs(12 * Math.log2(pitchAt(sound, at, lowest, highest) / planned))).toBeLessThan(1.2);
    });
  });

  it('whispers a devoiced vowel', () => {
    const text = 'した、しだ、';
    const sound = say(text, GUARD, { variation: 1 });
    const { beats } = deliver(parseKana(text), GUARD.delivery, 1);
    const buzz = [beats[0]!, beats[2]!].map((b) => band(sound, (b.vowel + b.end) / 2, 90, 400));
    expect(buzz[0]).toBeLessThan(buzz[1]! / 100);
  });
});
