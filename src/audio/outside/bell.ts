import { CROSSING_BLINK_PERIOD_S, CROSSING_POST_LATERAL } from '../../config';
import { createCrossingState, crossingState } from '../../world/crossings';
import { approach, Softener, TAU } from '../dsp';
import { createPlace, Moving, placeAt } from '../place';
import type { Moment } from './moment';
import type { Crossing } from './scenery';
import { BELL, GLASS_HZ, SOUND_MPS } from './tone';

/** The lamps change over this often, and each time the bell strikes (s). */
export const STROKE_S = CROSSING_BLINK_PERIOD_S / 2;
/** Longer than this from one block to the next (s) is a jump: the bell does not race through it. */
const JUMP_S = 0.05;
/** Under this a stroke has died away. */
const SILENT = 1e-5;

/**
 * One horn of a crossing's bell. It lives in the time its sound left it: what is heard now was struck the
 * air's way earlier, and that way shortens as the train comes and grows as it goes. The higher note
 * coming, the lower one going, and the strokes' own pace all follow from that alone.
 */
class Horn {
  private readonly place = createPlace();
  private readonly placed: Moving;
  private readonly glass: Softener;
  private readonly turns: Float64Array;
  private readonly steps: Float64Array;
  private readonly levels: Float64Array;
  private readonly falls: Float64Array;
  private readonly swells: number;
  private struck = 0;
  /** When what is heard now was struck (s of the ride's time). */
  private then = NaN;

  constructor(
    private readonly rate: number,
    private readonly block: number,
    private readonly horn: (typeof BELL.horns)[number],
  ) {
    this.placed = new Moving(rate, block);
    this.glass = new Softener(GLASS_HZ, rate);
    const { notes, overtones } = BELL;
    this.turns = new Float64Array(notes.length * overtones.length);
    this.steps = this.turns.map((_, i) => TAU * notes[i % notes.length]! * overtones[Math.floor(i / notes.length)]!.times * horn.tuned);
    this.levels = new Float64Array(overtones.length);
    this.falls = Float64Array.from(overtones, ({ decay }) => Math.exp(-1 / (decay * rate)));
    this.swells = approach(1 / rate, BELL.struck);
  }

  silence(): void {
    this.then = NaN;
    this.levels.fill(0);
  }

  add(left: Float32Array, right: Float32Array, crossing: Crossing, active: boolean, loud: number, moment: Moment): void {
    const { rate, block, horn, levels, turns } = this;
    const along = crossing.post - moment.distance;
    const out = horn.out ?? CROSSING_POST_LATERAL;
    const now = moment.time - Math.hypot(along, out) / SOUND_MPS;
    const passes = now - this.then;
    // Starting, or put elsewhere: as if it had come here at rest.
    const step = passes >= 0 && passes < JUMP_S ? passes / block : 1 / rate;
    let then = now - step * block;
    this.then = now;
    if (!active && levels[0]! < SILENT) return;
    // As loud as in the open where it passes, and sooner gone to either side.
    const near = placeAt(0, out, this.place).level;
    this.placed.to(placeAt(along, out, this.place), BELL.level * horn.level * near * (this.place.level / near) ** BELL.falls * loud);
    const { notes, overtones } = BELL;
    for (let i = 0; i < block; i++) {
      const before = Math.floor((then - horn.late) / STROKE_S);
      then += step;
      if (active && Math.floor((then - horn.late) / STROKE_S) !== before) {
        for (let o = 0; o < levels.length; o++) levels[o] = overtones[o]!.level;
      }
      this.struck += (levels[0]! - this.struck) * this.swells;
      let x = 0;
      for (let o = 0, t = 0; o < levels.length; o++) {
        levels[o]! *= this.falls[o]!;
        for (let n = 0; n < notes.length; n++, t++) {
          turns[t] = (turns[t]! + this.steps[t]! * step) % TAU;
          x += levels[o]! * Math.sin(turns[t]!);
        }
      }
      // A stroke comes up softly over what is left of the one before.
      const stroke = (x * this.struck) / Math.max(levels[0]!, SILENT);
      this.placed.add(this.glass.process(Math.tanh(stroke * BELL.driven) / BELL.driven), left, right, i);
    }
  }
}

/** A level crossing's bell, both its horns. */
export class CrossingBell {
  private readonly state = createCrossingState();
  private readonly horns: readonly Horn[];
  private crossing: Crossing | null = null;

  constructor(rate: number, block: number) {
    this.horns = BELL.horns.map((horn) => new Horn(rate, block, horn));
  }

  /** `loud`: how much of it comes to the train at all (0–1). */
  add(left: Float32Array, right: Float32Array, crossing: Crossing | null, loud: number, moment: Moment): void {
    if (crossing?.centre !== this.crossing?.centre) for (const horn of this.horns) horn.silence();
    this.crossing = crossing;
    if (crossing === null) return;
    // The same lamps the window shows, in the same time.
    const { active } = crossingState(crossing.centre, moment.distance, moment.time, this.state);
    for (const horn of this.horns) horn.add(left, right, crossing, active, loud, moment);
  }
}
