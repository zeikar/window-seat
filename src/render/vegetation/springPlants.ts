import { CHUNK_LENGTH, LEVEE_WIDTH_M, SPRING_BLOSSOM, YARD_CROPS } from '../../config';
import { hash01, valueNoise1D } from '../../sim/random';
import type { Tree } from '../../world/forests';
import type { ChunkDescription } from '../../world/generate';
import { overlapsAny, type LandParcel } from '../../world/landuse';

/*
 * What is in flower in spring (#367), in the land that stands in every season: which of its trees are cherries, and where rape runs along the
 * levees. Pure functions of the chunk; no Three.js.
 *
 * A cherry is planted, by people and for its flower: by a station, before a shrine, where a lane comes out of the fields, along the back of a garden; and where
 * trees stand in a row all of the row are. In a wood one comes up by itself here and there.
 */

const SALT_LOT = 0x36701;
const SALT_WILD = 0x36702;
const SALT_RAPE = 0x36703;
const SALT_RAPE_PLANT = 0x36704;

const within = (p: LandParcel, t: Readonly<Tree>): boolean => t.x >= p.x0 && t.x <= p.x1 && t.lateral >= p.lateral0 && t.lateral <= p.lateral1;

/** Whether a tree that is no evergreen is a cherry. */
export function isCherry(t: Readonly<Tree>, chunk: ChunkDescription): boolean {
  if (t.card || t.under) return false;
  const { seed, start, middle } = chunk;
  if (middle.stationTrees.includes(t as Tree)) return t.kind === 'broadleaf';
  const p = middle.parcels.find((q) => within(q, t));
  if (!p) return false;
  const share = t.fruit ? (p.kind === 'orchard' ? SPRING_BLOSSOM.orchards : 0) : t.kind !== 'broadleaf' ? 0 : p.sacred ? SPRING_BLOSSOM.shrines : SPRING_BLOSSOM.lots[p.kind] ?? 0;
  // All that stand on one lot together.
  if (p.kind !== 'forest' && p.kind !== 'grove') return hash01(seed, p.id, SALT_LOT) < share;
  return hash01(seed, Math.round((start + t.x) * 10) * 64 + Math.round(t.lateral), SALT_WILD) < share;
}

/** Petals off the cherries near enough to see them: one card of them to a tree, before it and a little down the wind. */
export function petalFall(chunk: ChunkDescription): Tree[] {
  const { toM, highM } = SPRING_BLOSSOM.petals;
  const out: Tree[] = [];
  for (const t of [...chunk.middle.trees, ...chunk.middle.stationTrees]) {
    if (t.lateral > toM || t.shadowOnly || !isCherry(t, chunk)) continue;
    const height = Math.min(highM, t.height * 0.9);
    out.push({ kind: 'bush', crop: 'ajisai', x: t.x + t.crown * 0.35, lateral: Math.max(t.lateral - t.crown * 0.6, chunk.middle.stationTrees.includes(t) ? t.lateral : 0), height, crown: (height * YARD_CROPS.ajisai.wide) / 2.12, rotation: 0, tone: 0.5, ...(t.ground ? { ground: t.ground } : {}) });
  }
  return out;
}

/** What stands in spring alone. */
export const springMore = (chunk: ChunkDescription): Tree[] => [...leveeFlowers(chunk), ...petalFall(chunk)];

/** The rape in flower along the levees and the banks between the fields, in drifts, wide, low cards of it end to end; and between its drifts some of milk vetch. */
export function leveeFlowers(chunk: ChunkDescription): Tree[] {
  const { seed, start, middle: { parcels, roads, ditches } } = chunk;
  const { fromM, toM, everyM, driftM, share, vetch, heightM } = SPRING_BLOSSOM.levees;
  const out: Tree[] = [];
  for (const p of parcels) {
    if ((p.kind !== 'paddy' && p.kind !== 'field' && p.kind !== 'bank') || p.lateral0 < fromM || p.lateral0 > toM) continue;
    const lateral = p.kind === 'bank' ? (p.lateral0 + p.lateral1) / 2 : p.lateral0 + LEVEE_WIDTH_M * 0.5;
    const pitch = everyM * (1 + (lateral - fromM) / 60);
    for (let k = Math.ceil((start + Math.max(p.x0, 0)) / pitch); k * pitch < start + Math.min(p.x1, CHUNK_LENGTH); k++) {
      const at = k * pitch;
      const here = valueNoise1D(seed, SALT_RAPE + Math.round(lateral), at / driftM);
      if (here > share && here < 1 - vetch) continue;
      const crop = here > share ? 'aubergine' : 'imo';
      const r = (n: number): number => hash01(seed, k * 4 + n, SALT_RAPE_PLANT + Math.round(lateral));
      const height = (heightM[crop][0] + (heightM[crop][1] - heightM[crop][0]) * r(0)) * (1 + (lateral - fromM) / 120);
      const crown = (height * YARD_CROPS[crop].wide) / 2.12;
      const x = at - start + (r(1) - 0.5) * 0.5;
      if (x - crown < p.x0 || x + crown > p.x1 || overlapsAny([...roads, ...ditches], x - crown, x + crown, lateral - 0.1, lateral + 0.1)) continue;
      out.push({ kind: 'bush', crop, x, lateral, height, crown, rotation: 0, tone: 0.3 + 0.5 * r(2) });
    }
  }
  return out;
}
