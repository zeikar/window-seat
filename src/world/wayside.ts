import { CHUNK_LENGTH, NEAR_GROUND_OUTER, TRACK_RUTS, WAYSIDE, WAYSIDE_GROWN, WAYSIDE_LONE, WAYSIDE_ODDS, WAYSIDE_PLANTS, WAYSIDE_TRACK, VERGE_TROUGH } from '../config';
import { hash, hash01, valueNoise1D } from '../sim/random';
import { biomeWeights } from './biomes';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { type LandBox, type LandRoad, landUseIn, overlapsAny } from './landuse';
import { trackRise } from './rise';
import { hedges, type LinePost, plantBoxes, vergeStretches } from './verge';

/*
 * What comes up by itself all along the railway's verge (#302): the summer bank between the window and the
 * land, under the stretches' own plants (world/verge.ts). Pure; no Three.js.
 *
 * Grass and broad leaves in clumps of every height, thick for a way and then thin, down to the bare ground
 * between two of them, and in it, in drifts of their own, what is there and not everywhere: mugwort, daisies,
 * dayflowers, horsetail, foxtail, and where the line runs high goldenrod; more of the one by the paddies and of the other under a wood. Each kind's
 * drifts have their own length, so no two hundred metres have the same of all of them. Where a stretch is
 * kept mown it is low; along a shoulder of ballast it starts beyond the stones.
 *
 * They stand clear of all that the verge's other plants do, of the line's posts and of the hedges; but the grass of a farm
 * track that comes in over the verge is theirs too, up to its wheel ruts.
 */

/** What grows there: the pictures are render/vegetation/waysidePictures.ts's. */
export type WaysidePlant = keyof typeof WAYSIDE_PLANTS;
export const WAYSIDE_KINDS = Object.keys(WAYSIDE_PLANTS) as WaysidePlant[];

const SALT_THICK = 0xb201;
const SALT_GAPS = 0xb202;
const SALT_DRIFT = 0xb210;
/** Each row's and each kind of lone plant's own streams, 16 apart. */
const SALT_ROW = 0xb300;
const SALT_LONE = 0xb380;
/** The farm tracks' rows, and what stands before their ditches. */
const SALT_TRACK = 0xb500;

const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};
/** The next number out of the last, 32 bits (xorshift): a plant's first is hashed from its place and the others follow, for a chunk asks for thousands. */
const follow = (h: number): number => {
  h ^= h << 13;
  h ^= h >>> 17;
  return (h ^ (h << 5)) >>> 0;
};
const TWO_POW_32 = 2 ** 32;
const between = ([a, b]: readonly [number, number], t: number): number => a + (b - a) * t;

/** valueNoise1D along the line, `lengthM` a step, for places asked in order: it keeps the step's two ends. */
function wave(seed: number, salt: number, lengthM: number): (x: number) => number {
  let step = NaN;
  let a = 0;
  let b = 0;
  return (x) => {
    const at = x / lengthM;
    const i = Math.floor(at);
    if (i !== step) {
      a = i === step + 1 ? b : hash01(seed, i, salt);
      b = hash01(seed, i + 1, salt);
      step = i;
    }
    const f = at - i;
    return a + (b - a) * f * f * (3 - 2 * f);
  };
}

/** How thick it grows in a row (0: bare to 1: closed), by the place along the line: thick and thin places a long way each, with gaps of their own in every row. */
export function thickness(seed: number, row: number): (x: number) => number {
  const { longM, gapM, bare, closed } = WAYSIDE.thick;
  const long = wave(seed, SALT_THICK, longM);
  const gaps = wave(seed, SALT_GAPS + row * 4, gapM);
  return (x) => smooth(bare, closed, 0.62 * long(x) + 0.38 * gaps(x));
}

/** How much of each kind grows at a place (by WAYSIDE_KINDS), and their sum: the same over a few metres of the line. */
interface Place {
  readonly odds: readonly number[];
  readonly sum: number;
}

const PLACE_M = 10;

function placeAt(seed: number, k: number): Place {
  const x = (k + 0.5) * PLACE_M;
  const biomes = biomeWeights(seed, x);
  const odds = WAYSIDE_KINDS.map((kind, i) => {
    const { driftM } = WAYSIDE_PLANTS[kind];
    let share = 0;
    for (const b of Object.keys(WAYSIDE_ODDS) as (keyof typeof WAYSIDE_ODDS)[]) share += biomes[b] * WAYSIDE_ODDS[b][kind];
    if (driftM !== null) share *= 4 * smooth(0.52, 0.74, valueNoise1D(seed, SALT_DRIFT + i, x / driftM));
    if (kind === 'goldenrod' && share > 0) share *= smooth(WAYSIDE.raisedM[0], WAYSIDE.raisedM[1], trackRise(seed, x));
    return share;
  });
  return { odds, sum: odds.reduce((a, b) => a + b, 0) };
}

/** Every wild plant of the bank whose foot is in [start, end), chunk-local; `posts` are the line's own there. `rank` (0-1) is by which a preset leaves some out. */
export function generateWayside(seed: number, start: number, end: number, posts: readonly LinePost[]): Tree[] {
  const out: Tree[] = [];
  const kept = plantBoxes(seed, start, end);
  const tracks = kept.flatMap((b) => (b.track ? [b.track] : []));
  const boxes = kept.filter((b) => !b.track);
  const ruts = trackRuts(tracks);
  const beds = hedges(seed, start, end);
  const stretches = vergeStretches(seed, start, end);
  const trough = [VERGE_TROUGH.lateral - WAYSIDE.troughM, VERGE_TROUGH.lateral + WAYSIDE.troughM] as const;
  const places = new Map<number, Place>();
  const place = (x: number): Place => {
    const k = Math.floor(x / PLACE_M);
    let at = places.get(k);
    if (!at) places.set(k, (at = placeAt(seed, k)));
    return at;
  };
  const stands = (x: number, lateral: number, crown: number, height: number): boolean =>
    !overlapsAny(boxes, x - crown, x + crown, lateral - 0.1, lateral + 0.1)
    // On a farm track they grow up to its ruts, and hang over them a little.
    && !overlapsAny(ruts, x - crown + WAYSIDE_TRACK.overM, x + crown - WAYSIDE_TRACK.overM, lateral - 0.1, lateral + 0.1)
    // Before the line's posts only what is lower than their figures.
    && !posts.some((p) => lateral < p.lateral + 0.2 && height > WAYSIDE.beforePostsM && Math.abs(p.x + start - x) < crown + 0.3)
    && !beds.some(([x0, x1]) => lateral < 15.2 && x + crown > x0 && x - crown < x1);
  const put = (verge: Tree['verge'] & string, x: number, lateral: number, height: number, crown: number, rank: number): void => {
    if (stands(x, lateral, crown, height)) out.push({ kind: 'bush', verge, x: x - start, lateral, height, crown, rotation: 0, rank });
  };

  const { from, to, rowM, pitchM } = WAYSIDE;
  const rows = Math.round((to - from) / rowM);
  for (let row = 0; row < rows; row++) {
    const salt = SALT_ROW + 16 * row;
    const thickAt = thickness(seed, row);
    let s = 0;
    for (let k = Math.floor(start / pitchM) - 1; k * pitchM < end; k++) {
      let h = hash(seed, k, salt) | 1;
      const x = (k + (0.95 * (h >>> 0)) / TWO_POW_32) * pitchM;
      if (x < start || x >= end) continue;
      while (x >= stretches[s]!.end) s++;
      const { kind } = stretches[s]!;
      const grown = WAYSIDE_GROWN[kind];
      const thick = Math.max(thickAt(x), row === rows - 1 ? WAYSIDE.edge : 0);
      if ((h = follow(h)) >= thick * grown.share * TWO_POW_32) continue;
      const lateral = from + (row + 0.05 + (0.9 * (h = follow(h))) / TWO_POW_32) * rowM;
      if (lateral < grown.from) continue;
      if (kind === 'gravel' && lateral > trough[0] && lateral < trough[1]) continue;
      const { odds, sum } = place(x);
      let left = ((h = follow(h)) / TWO_POW_32) * sum;
      let i = 0;
      while (i < odds.length - 1 && (left -= odds[i]!) >= 0) i++;
      const plant = WAYSIDE_KINDS[i]!;
      const { heightM, wide } = WAYSIDE_PLANTS[plant];
      // Most are low and a few are not; lower in the thin places, and those next to the line, which stand before the rest.
      const size = (h = follow(h)) / TWO_POW_32;
      const height = between(heightM, size * Math.sqrt(size)) * (0.65 + 0.35 * thick) * grown.tall * between(WAYSIDE.nearer, (lateral - from) / (to - from));
      put(plant, x, lateral, height, height * between(wide, (h = follow(h)) / TWO_POW_32), follow(h) / TWO_POW_32);
    }
  }
  WAYSIDE_LONE.forEach((lone, i) => {
    const salt = SALT_LONE + 16 * i;
    for (let k = Math.floor(start / lone.everyM) - 1; k * lone.everyM < end; k++) {
      const x = (k + hash01(seed, k, salt)) * lone.everyM;
      if (x < start || x >= end || hash01(seed, k, salt + 1) >= lone.share) continue;
      const height = between(lone.heightM, hash01(seed, k, salt + 2));
      // A few of them stand alone; the others have a lower one beside them.
      const crown = height * between(lone.wide, hash01(seed, k, salt + 3));
      put(lone.plant, x, between(lone.lateral, hash01(seed, k, salt + 4)), height, crown, 0);
    }
  });
  // Along a farm track's edges and down its middle they stand close, in low tufts; and thick before the mouths of the ditches beside it.
  const sow = (salt: number, k: number, x: number, lateral: number, heightM: readonly [number, number], plant: WaysidePlant): void => {
    if (x < start || x >= end || lateral < WAYSIDE_GROWN[stretches.find((s) => x < s.end)!.kind].from) return;
    const height = between(heightM, hash01(seed, k, salt + 1));
    put(plant, x, lateral, height, Math.min(height, WAYSIDE_TRACK.mostWideM) * between(WAYSIDE_PLANTS[plant].wide, hash01(seed, k, salt + 2)), 0.2 + 0.8 * hash01(seed, k, salt + 3));
  };
  for (const r of tracks) {
    const width = r.x1 - r.x0;
    const n = Math.floor((to - Math.max(r.lateral0, from)) / WAYSIDE_TRACK.stepM);
    WAYSIDE_TRACK.rows.forEach(({ at, share, heightM }, row) => {
      for (let i = 0; i < n; i++) {
        const k = r.id * 64 + i;
        const salt = SALT_TRACK + 16 * row;
        const roll = hash01(seed, k, salt + 4);
        if (roll >= share) continue;
        const x = r.x0 + width * at + (hash01(seed, k, salt + 5) - 0.5) * 0.24;
        // The middle has grass alone; at its edges a third are something in leaf or in flower.
        const plant = at !== 0.5 && roll < share / 3 ? WAYSIDE_TRACK.leafy[Math.floor((roll / share) * 3 * WAYSIDE_TRACK.leafy.length)]! : 'grasses';
        sow(salt, k, x, Math.max(r.lateral0, from) + (i + hash01(seed, k, salt + 6)) * WAYSIDE_TRACK.stepM, heightM, plant);
      }
    });
  }
  if (tracks.length > 0) {
    for (const d of landUseIn(seed, start - 4, end + 4).ditches) {
      if (d.axis !== 'across' || d.lateral0 > NEAR_GROUND_OUTER || d.lateral1 < NEAR_GROUND_OUTER + 1) continue;
      WAYSIDE_TRACK.mouth.forEach(({ at, before, heightM, plant }, i) => sow(SALT_TRACK + 64 + 16 * i, d.id, d.x0 + (d.x1 - d.x0) * at, NEAR_GROUND_OUTER - before, heightM, plant));
    }
  }
  return out;
}

/** The wheel ruts of farm tracks that come in across the line, as boxes. */
export const trackRuts = (tracks: readonly LandRoad[]): LandBox[] =>
  tracks.flatMap((r) => [-1, 1].map((side) => {
    const middle = (r.x0 + r.x1) / 2 + side * TRACK_RUTS.at * (r.x1 - r.x0);
    const half = TRACK_RUTS.half * (r.x1 - r.x0);
    return { x0: middle - half, x1: middle + half, lateral0: r.lateral0, lateral1: r.lateral1 };
  }));

export const waysideFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.near.wayside) out.push({ source: 'near.wayside', kind: `verge-${t.verge}`, x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - 0.1, lateral1: t.lateral + 0.1, bottom: 0, top: t.height });
};

/** The most one half of a chunk has, with room to spare: a slot's two instance pools. */
export const MAX_WAYSIDE_HALF = Math.ceil((Math.round((WAYSIDE.to - WAYSIDE.from) / WAYSIDE.rowM) * CHUNK_LENGTH) / WAYSIDE.pitchM / 2) + 30;
