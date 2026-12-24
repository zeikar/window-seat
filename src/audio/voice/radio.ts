import { createRandom, type Random } from '../../sim/random';
import { bend } from './loudspeaker';
import { decibels, Filter, inCarriage, levelled, samples, smoothstep, soften, through, type Samples } from './sound';
import { say } from './say';
import { GUARD, type Speaker } from './speakers';
import { VOICE_RATE } from './voice';

/*
 * The crew's radio, heard through the cab door: a burst of noise, somebody mumbling words that
 * are no words, breaking up, and another burst. Nothing in it can be understood, because nothing
 * is said.
 */

/** How loud a burst comes out (root mean square, full scale 1): behind a door, under the announcements. */
const LEVEL = 0.1;

/** The kana the mumbling is made of: common ones, so that it has the sound of Japanese. */
const COMMON = [...'かきくこさしすせそたちつてとなにのまみもやよらりるれいうおんがごじでどだわ'];
const ENDS = ["で'す", "ま'す", "りょ'うかい", "どー'ぞ", "ました'"] as const;

/** One exchange over the crew's radio. The same `variation`, the same burst. */
export function radioBurst(variation: number): Samples {
  const random = createRandom(variation >>> 0);
  const who: Speaker = {
    ...GUARD,
    pitch: random.range(112, 158),
    nasal: 0.35,
    delivery: { pace: random.range(7.8, 9.2), range: 3.2, drawl: 0.7, fall: 2, breath: 0.2, rest: 0.38 },
  };
  const voice = say(gibberish(random), who, { variation: variation >>> 0, mumble: 1 });
  const before = samples(0.3);
  const sound = new Float32Array(before + voice.length + samples(0.42));
  sound.set(voice, before);
  levelled(sound, 0.25);
  through(sound, [new Filter('high', 480), new Filter('high', 420), new Filter('low', 2000), new Filter('low', 2300), new Filter('peak', 1250, 2.2, 7)]);
  breakUp(sound, random);
  for (let n = 0; n < sound.length; n++) sound[n] = bend(sound[n]! * 11);
  through(sound, [new Filter('high', 430), new Filter('low', 2300)]);
  levelled(sound, LEVEL);
  addAir(sound, random);
  const heard = inCarriage(sound, 0.7);
  for (let n = 0; n < heard.length; n++) heard[n] = soften(heard[n]!);
  return heard;
}

/** Two to four short phrases of nothing, in the marks of kana.ts. */
export function gibberish(random: Random): string {
  const pick = <T>(from: readonly T[]): T => from[random.int(0, from.length)]!;
  const phrases = random.int(2, 5);
  let text = '';
  for (let p = 0; p < phrases; p++) {
    const length = random.int(3, 8);
    const fall = random.int(1, length + 3);
    let before = '';
    for (let m = 1; m <= length; m++) {
      let kana = pick(COMMON);
      while (kana === before || (kana === 'ん' && (m === 1 || before === 'ん'))) kana = pick(COMMON);
      text += kana + (m === fall ? "'" : '');
      before = kana;
    }
    if (p === phrases - 1 || random.next() < 0.4) text += '/' + pick(ENDS);
    text += p === phrases - 1 || random.next() < 0.35 ? '。' : '、';
  }
  return text;
}

/** The signal fades and drops out for a moment, more than once. */
function breakUp(sound: Samples, random: Random): void {
  let from = samples(0.4);
  while (from < sound.length) {
    const length = samples(random.range(0.02, 0.09));
    const left = random.range(0.03, 0.4);
    for (let n = 0; n < length && from + n < sound.length; n++) {
      sound[from + n]! *= 1 - (1 - left) * Math.min(1, n / 24, (length - n) / 24);
    }
    from += length + samples(random.range(0.09, 0.6));
  }
  const pace = random.range(11, 17);
  for (let n = 0; n < sound.length; n++) {
    sound[n]! *= 1 - 0.28 * (0.5 + 0.5 * Math.sin((2 * Math.PI * pace * n) / VOICE_RATE));
  }
}

/** The squelch opening and closing, and the thin crackle between. */
function addAir(sound: Samples, random: Random): void {
  const low = [new Filter('low', 2600), new Filter('low', 2600)] as const;
  const high = new Filter('high', 600);
  const seconds = sound.length / VOICE_RATE;
  const opened = random.range(0.09, 0.15);
  const closing = seconds - random.range(0.2, 0.28);
  const shut = seconds - 0.03;
  for (let n = 0; n < sound.length; n++) {
    const t = n / VOICE_RATE;
    const burst = smoothstep(0.02, 0.023, t) * (1 - smoothstep(opened, opened + 0.05, t)) + smoothstep(closing, closing + 0.004, t);
    const on = smoothstep(0.02, 0.023, t) * (1 - smoothstep(shut - 0.002, shut, t));
    const crackle = random.next() < 0.0012 ? 6 : 1;
    const noise = high.pass(low[1].pass(low[0].pass((random.next() * 2 - 1) * crackle)));
    sound[n]! += on * LEVEL * noise * (decibels(-17) * 2.6 + 1.5 * burst);
  }
}
