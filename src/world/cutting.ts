import { CUTTING, WOOD_CARDS } from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import { landUseIn } from './landuse';
import { featuresIn } from './line';
import { memoBySegment } from './memo';

/*
 * Cuttings (#197): here and there in the woods the line runs along the foot of a hillside, a mossy bank
 * close by the window. Its foot is either a wall of old stone or the bare earth itself, wet either way, and
 * over it the slope goes up under ferns to the trees, which stand on top of it.
 *
 * Pure functions of the seed and the cutting's cell; no Three.js. One lies only where all the land nearest the
 * line is wood, with no road over it and none of the line's features by it (world/line.ts). It takes
 * the verge from the fence's line on (world/verge.ts, inTheWay); the poles stand before it.
 */

export interface Cutting {
  /** Its cell's number. */
  readonly id: number;
  /** Where it comes out of the ground and goes back into it (m). */
  readonly x0: number;
  readonly x1: number;
  /** How high its foot stands sheer, faced in stone or of bare earth, and its top (m). */
  readonly wall: number;
  readonly top: number;
  readonly stone: boolean;
  readonly phase: number;
}

const SALT = 0x8901;
const smooth = (t: number): number => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
};

/** Whether a cutting from x0 to x1 would lie in the woods, clear of all that crosses them. */
function fits(seed: number, x0: number, x1: number): boolean {
  const { clearM, outerM } = CUTTING;
  for (const f of featuresIn(seed, x0 - clearM - 200, x1 + clearM + 200)) {
    const { start, end } = f.kind === 'station' && f.loop ? f.loop : f;
    if (start < x1 + clearM && end > x0 - clearM) return false;
  }
  const { parcels, roads } = landUseIn(seed, x0 - 4, x1 + 4);
  if (roads.some((o) => o.lateral0 < outerM && o.x1 > x0 - 4 && o.x0 < x1 + 4)) return false;
  let to = x0;
  for (const p of parcels.filter((q) => q.lateral0 < 30 && q.x1 > x0 && q.x0 < x1).sort((q, r) => q.x0 - r.x0)) {
    if (p.kind !== 'forest' || p.lateral1 < outerM || p.x0 > to + 2) return false;
    to = p.x1;
  }
  return to >= x1;
}

function compute(seed: number, id: number): Cutting | null {
  const r = (n: number): number => hash01(seed, id, SALT + n);
  const { cellM, share, longM, wallM, topM, tries } = CUTTING;
  if (r(0) >= share) return null;
  // The first of a few places in its cell where the land lets one lie, each shorter than the last.
  for (let t = 0; t < tries; t++) {
    const long = longM[1] + (longM[0] - longM[1]) * ((t + r(8 + t)) / tries);
    const x0 = id * cellM + r(16 + t) * (cellM - long);
    if (!fits(seed, x0, x0 + long)) continue;
    return Object.freeze({
      id, x0, x1: x0 + long, stone: r(3) < CUTTING.stone, phase: r(4) * Math.PI * 2,
      wall: wallM[0] + (wallM[1] - wallM[0]) * r(5), top: topM[0] + (topM[1] - topM[0]) * r(6),
    });
  }
  return null;
}

const cuttingOf = memoBySegment(16, compute);

/** The cuttings that overlap [from, to] (world m). */
export function cuttingsIn(seed: number, from: number, to: number): Cutting[] {
  const out: Cutting[] = [];
  for (let id = Math.floor(from / CUTTING.cellM); id * CUTTING.cellM < to; id++) {
    const c = cuttingOf(seed, id);
    if (c && c.x1 > from && c.x0 < to) out.push(c);
  }
  return out;
}

/** How far up a cutting has come at `x`, 0 at its ends. */
const risen = (c: Cutting, x: number): number => smooth(Math.min(x - c.x0, c.x1 - x) / CUTTING.rampM);

/** How high its foot stands sheer at `x` (m). */
export function cuttingWall(c: Cutting, x: number): number {
  const up = Math.min(risen(c, x) * 1.35, 1);
  return c.wall * up * (1 + (c.stone ? 0.05 : 0.16) * Math.sin((x - c.x0) / 9 + c.phase) + (c.stone ? 0 : 0.1) * Math.sin((x - c.x0) / 2.7 + 3 * c.phase));
}

/** How high the ground stands in a cutting (m) at `x`, `lateral` m out: 0 before its foot and past its outer one. */
export function cuttingHeight(c: Cutting, x: number, lateral: number): number {
  const { footM, batterM, crestM, levelM, outerM } = CUTTING;
  if (x <= c.x0 || x >= c.x1 || lateral <= footM || lateral >= outerM) return 0;
  const wall = cuttingWall(c, x);
  if (lateral < footM + batterM) return (wall * (lateral - footM)) / batterM;
  const roll = Math.sin((x - c.x0) / 15 + c.phase) + 0.5 * Math.sin((x - c.x0) / 6.1 + 2 * c.phase);
  const crest = Math.max(c.top * (1 + 0.12 * roll) * risen(c, x), wall);
  const t = Math.min((lateral - footM - batterM) / (crestM - footM - batterM), 1);
  const up = wall + (crest - wall) * (0.55 * t + 0.45 * smooth(t));
  return up * (1 - smooth((lateral - levelM) / (outerM - levelM)));
}

/** The ground's height in any of `cuttings` at a place (m). */
export function groundAt(cuttings: readonly Cutting[], x: number, lateral: number): number {
  for (const c of cuttings) if (x > c.x0 && x < c.x1) return cuttingHeight(c, x, lateral);
  return 0;
}

/** The ferns and low bushes on the slopes of the cuttings in the chunk [start, end), chunk-local. */
export function generateCuttingPlants(seed: number, start: number, end: number): Tree[] {
  const out: Tree[] = [];
  for (const c of cuttingsIn(seed, start, end)) {
    CUTTING.plants.forEach((row, n) => {
      for (let k = Math.floor((Math.max(c.x0, start) - c.x0) / row.pitchM) - 1; c.x0 + k * row.pitchM < Math.min(c.x1, end); k++) {
        const r = (i: number): number => hash01(seed, c.id * 4096 + n * 512 + k, SALT + 0x40 + i);
        const x = c.x0 + (k + r(0)) * row.pitchM;
        if (x < start || x >= end || r(1) >= row.share) continue;
        const lateral = row.from + (row.to - row.from) * r(2);
        const ground = cuttingHeight(c, x, lateral);
        // None where the bank has hardly begun: the wood's own come up to there.
        if (ground < 0.35) continue;
        const height = row.heightM[0] + (row.heightM[1] - row.heightM[0]) * r(3);
        const ferns = row.plant === 'ferns';
        out.push({ kind: ferns ? 'cedar' : 'bush', ...(ferns ? { card: 'ferns' } : { under: true }), x: x - start, lateral, height, crown: (height * (ferns ? WOOD_CARDS.ferns.wide : 1.65)) / 2.12, rotation: 0, ground: ground - 0.12 });
      }
    });
  }
  return out;
}
