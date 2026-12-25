import { CAMERA_NEAR_M } from '../config';

/*
 * Flat cards that overlap at one and the same depth (#240): which is in front is left to the GPU's rounding, another
 * at every pixel and in every frame, and their pictures crackle. So no two such cards may stand nearer one another in
 * depth than the depth buffer tells apart with room to spare.
 */

/** The least difference in distance that a 24-bit depth buffer tells apart, `m` away (m): the camera's far plane hardly matters. */
export const depthStep = (m: number): number => (m * m) / (CAMERA_NEAR_M * 2 ** 24);

/** How many such steps apart two overlapping cards stand at least. */
export const CARD_STEPS = 4;

/**
 * Finds each card of a pool its depth: its own, or as little farther as sets it apart from every card before it that it
 * overlaps. Cards come nearest first, or nearly (within `slackM`). Holds up to `most`; allocates only when made.
 */
export class CardDepths {
  private readonly depth: Float64Array;
  private readonly from: Float64Array;
  private readonly to: Float64Array;
  private count = 0;
  private half = 0;

  constructor(most: number, private readonly slackM: number) {
    this.depth = new Float64Array(most);
    this.from = new Float64Array(most);
    this.to = new Float64Array(most);
  }

  /** Begin a chunk's cards. Those of every `other` chunk stand half a gap farther, clear of the next chunk's where a row runs on into it. */
  start(other: boolean): void {
    this.count = 0;
    this.half = other ? 0.5 : 0;
  }

  /** The depth for a card at `depth` (m from the line) that reaches from `from` to `to` along it. */
  place(depth: number, from: number, to: number): number {
    // Twice as far apart in a chunk as two chunks' cards must be.
    const gap = 2 * CARD_STEPS * depthStep(depth);
    let at = depth + this.half * gap;
    for (let clear = false; !clear; ) {
      clear = true;
      for (let i = this.count - 1; i >= 0 && this.depth[i]! > depth - this.slackM; i--) {
        if (this.to[i]! <= from || this.from[i]! >= to || Math.abs(this.depth[i]! - at) >= gap * 0.999) continue;
        at = this.depth[i]! + gap;
        clear = false;
      }
    }
    if (this.count < this.depth.length) {
      this.depth[this.count] = at;
      this.from[this.count] = from;
      this.to[this.count++] = to;
    }
    return at;
  }
}
