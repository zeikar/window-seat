import { hash } from '../../sim/random';
import { deliver } from './delivery';
import { parseKana } from './kana';
import type { Speaker } from './speakers';
import { drawTracks } from './tracks';
import { speakTracks } from './voice';

export interface Saying {
  /** Which saying this is: the same number, the same samples. */
  readonly variation: number;
  /** How little the mouth bothers, 0 to 1. */
  readonly mumble?: number;
}

/** `speaker` says a line of kana (see kana.ts for its marks): mono samples at VOICE_RATE. */
export function say(text: string, speaker: Speaker, { variation, mumble = 0 }: Saying): Float32Array<ArrayBuffer> {
  const utterance = deliver(parseKana(text), speaker.delivery, variation);
  return speakTracks(drawTracks(utterance, speaker, mumble), speaker, hash(variation, 0, 9));
}
