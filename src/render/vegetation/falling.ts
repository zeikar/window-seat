import { FALLING, PLATFORM_BACK_LATERAL_M } from '../../config';
import { hash01 } from '../../sim/random';
import type { Season } from '../../sim/season';
import type { ChunkDescription } from '../../world/generate';
import { BLOSSOM, LEAF_SHARE } from './leafStands';
import { nameOf, seasonTrees, type SeasonTree } from './seasonPlants';

/*
 * What comes down from the trees (#389): the cherries' petals in spring, and in autumn the leaves of what has turned. Each is an instance of the
 * trees' own cards' material, which knows one by its kind and brings it down by the ride's time alone (treeCards.ts, VERTEX): let go under the crown, rocking
 * from side to side down the wind, turning over as it goes, a moment on the ground, and then another from somewhere near. So no buffer is written in a frame,
 * and a frozen or a paused one holds still. Its shape is worked out where it is drawn, and its paint is its tree's own.
 */

/** The kind an instance has that falls (treeCards.ts, putCard: a tree's are 0 and up, a plant's −1 and down). */
export const FALLING_KIND = -0.25;
/** After so many seconds all that falls is where it was: each comes down a whole number of times in it. */
export const FALL_WRAP_S = 120;

/** One that falls: the middle of its way, from how high it comes (m), how long it is (m), how often it comes down in {@link FALL_WRAP_S}, and two numbers of its own. */
export interface Falling {
  readonly x: number;
  readonly lateral: number;
  readonly ground: number;
  readonly high: number;
  readonly size: number;
  readonly times: number;
  readonly leaf: number;
  readonly tone: number;
  readonly own: number;
}

const SALT_FALL = 0x38801;

/** Whether a tree sheds: a cherry, or in autumn one with a trunk of its own whose leaves have turned. */
export function sheds(t: Readonly<SeasonTree>, season: Season): boolean {
  if (t.shadowOnly || t.lateral > FALLING.toM) return false;
  if (season === 'spring') return t.leaf === BLOSSOM;
  if (season !== 'autumn' || !t.leaf || t.leaf > 3) return false;
  const name = nameOf(t);
  return name === 'broadleaf' || name === 'oak' || name === 'sapling';
}

/** All that falls in a chunk in a season, the nearest first, and no more than a slot holds. */
export function fallingIn(chunk: ChunkDescription, season: Season): Falling[] {
  if (season !== 'spring' && season !== 'autumn') return [];
  const { trees, stationTrees } = seasonTrees(chunk, season);
  const behind = new Set(stationTrees);
  const { most, behind: more, toM, sizeM, mps, highM } = FALLING;
  const out: Falling[] = [];
  for (const t of [...trees, ...stationTrees].filter((u) => sheds(u, season)).sort((a, b) => a.lateral - b.lateral)) {
    const n = Math.round(most * (behind.has(t) ? more : 1) * Math.min(1, 1.3 * (1 - t.lateral / toM) + 0.2));
    const key = Math.round((chunk.start + t.x) * 100) + Math.round(t.lateral * 100) * 7919;
    for (let i = 0; i < n && out.length < FALLING.pool; i++) {
      const r = (k: number): number => hash01(chunk.seed, key, SALT_FALL + i * 8 + k);
      const high = Math.min(t.height * (0.6 + 0.4 * r(0)), highM);
      // Before the crown, where it is seen; behind a platform no nearer than its back.
      const lateral = Math.max(t.lateral - t.crown * (0.25 + 0.95 * r(1)), behind.has(t) ? Math.min(PLATFORM_BACK_LATERAL_M + 1, t.lateral) : 0);
      out.push({
        x: t.x + t.crown * 3 * (r(2) - 0.5), lateral, ground: t.ground ?? 0, high,
        size: sizeM[season] * (0.8 + 0.4 * r(3)),
        times: Math.max(1, Math.round((FALL_WRAP_S * mps[season] * (0.8 + 0.4 * r(4))) / high)),
        leaf: t.leaf ?? 0, tone: r(5), own: r(6),
      });
    }
  }
  return out;
}

/** Write one as instance `n` of the cards (treeCards.ts, VERTEX): sixteen numbers. */
export function putFalling(p: Readonly<Falling>, out: { [i: number]: number }, n: number): void {
  const o = n * 16;
  out[o] = p.x;
  out[o + 1] = p.ground;
  out[o + 2] = -p.lateral;
  out[o + 3] = p.tone;
  out[o + 4] = p.size;
  out[o + 5] = p.high;
  out[o + 6] = 1;
  out[o + 7] = FALLING_KIND;
  out[o + 8] = 0;
  out[o + 9] = 0.62;
  out[o + 10] = p.own;
  // The first outline's number, and its tree's leaf over it.
  out[o + 11] = p.leaf * LEAF_SHARE;
  out[o + 12] = p.times;
  out[o + 13] = out[o + 14] = out[o + 15] = 0;
}
