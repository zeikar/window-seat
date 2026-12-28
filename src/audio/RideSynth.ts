import type { Told } from './motion';
import { OtherTrain } from './outside/otherTrain';
import { OutsideSynth, type Word } from './outside/OutsideSynth';
import { BLOCK, TrainSynth, type TrainSynthOptions } from './TrainSynth';

/**
 * All that the audio thread makes (trainWorklet.ts): the train, what it passes and the train it meets. Pure, and allocation-free
 * but for the voices themselves.
 *
 * What is no number never leaves it (#242). One such sample stays in every filter after it, here and in the graph, and all is silent
 * from then on. No voice makes one that we know of; were one to, that block is silent and the voices begin anew. So it is with a voice
 * that throws, which would end the audio thread's part for good (#267); should one throw again soon, they rest for a second, as making them is dear.
 */
export class RideSynth {
  private train!: TrainSynth;
  private outside!: OutsideSynth;
  private other!: OtherTrain;
  /** All that has been told, for voices made anew. */
  private known: Word = {};
  /** The blocks of a second, those since a voice last threw, and those they rest for yet. */
  private readonly second: number;
  private since = Infinity;
  private rest = 0;

  /** `onBroken` is called as the voices are made anew, with what was wrong. */
  constructor(
    private readonly options: TrainSynthOptions,
    private readonly onBroken?: (why: string) => void,
  ) {
    this.second = Math.ceil(options.sampleRate / BLOCK);
    this.make();
  }

  tell(word: Word): void {
    const { known } = this;
    this.known = { ...known, ...word, ...(word.songs ? { songs: { ...known.songs, ...word.songs } } : {}) };
    this.hand(word);
  }

  /** The next BLOCK samples for both ears, as the page last told. */
  render(told: Told, left: Float32Array, right: Float32Array): void {
    this.since++;
    if (this.rest > 0) {
      this.rest--;
      left.fill(0);
      right.fill(0);
      return;
    }
    let why = 'a sample was no number';
    try {
      const { follower } = this.train;
      this.train.render(told, left, right, told.wet);
      this.outside.render(follower, told.lamps, left, right, told);
      this.other.add(left, right, follower, told);
      let sum = 0;
      for (let i = 0; i < left.length; i++) sum += left[i]! + right[i]!;
      if (Number.isFinite(sum)) return;
    } catch (error) {
      why = String(error);
      if (this.since < 2 * this.second) this.rest = this.second;
      this.since = 0;
    }
    left.fill(0);
    right.fill(0);
    this.make();
    this.hand(this.known);
    this.onBroken?.(why);
  }

  private make(): void {
    this.train = new TrainSynth(this.options);
    this.outside = new OutsideSynth(this.options);
    this.other = new OtherTrain(this.options);
  }

  private hand(word: Word): void {
    this.outside.tell(word);
    if (word.scenery) this.train.follower.strikes = word.scenery.strikes;
    if (word.meeting !== undefined) this.other.tell(word.meeting);
  }
}
