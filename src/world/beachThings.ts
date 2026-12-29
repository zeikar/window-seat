import { BEACH_THINGS, SEA_FRONT, SEA_WALL_GAP_MARGIN_M, SHORE, SHORE_NEAR_M, VERGE_PLANT_WIDE } from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import { segmentIndexAt, segmentStretches, stretchCore } from './biomes';
import { duneAt, shoreWander } from './coast';
import { coastFeaturesIn, type CoastPart, type CoastPartKind, seaFrontAt, shoreOpen } from './coastFeatures';
import type { Tree } from './forests';
import { featuresIn } from './line';
import { memoBySegment } from './memo';

/*
 * What lies on the sand (#220): skiffs drawn up on it, a trunk the sea has left, a row of old piles running
 * down into the surf, a heap of floats, and beach grass in tufts under the sea wall and along the crests of the dunes. Pure functions of
 * (seed, world position), no Three.js.
 *
 * The open beach of a coast's core is cut into cells, most of them bare, no two in a row with the same; all of it
 * clear of what the coast has of its own (world/coastFeatures.ts) and of the roads that run on to the beach.
 */

const SALT_THING = 0x22001;
const SALT_GRASS = 0x22021;
const SALT_GRASS_RUN = 0x22031;
const SALT_MARRAM = 0x30181;

/** The waterline's lateral distance on an open shore at a world distance in a coast's core, where the waves don't reach (m). */
function edgeAt(x: number): number {
  return SHORE_NEAR_M + shoreWander(x);
}

const laid = memoBySegment(6, (seed, k): { parts: CoastPart[]; plants: Tree[] } => {
  const parts: CoastPart[] = [];
  const plants: Tree[] = [];
  const { cellM, keepM, odds, grass, marram } = BEACH_THINGS;
  for (const stretch of segmentStretches(seed, k)) {
    if (stretch.biome !== 'coast') continue;
    const { start, end } = stretchCore(stretch);
    const { front, bay } = seaFrontAt(seed, (start + end) / 2);
    // A bay has no beach.
    if (bay > 0) continue;
    const beach = grass.lateralM[0] + 1 + front * (SEA_FRONT.outM + 7);
    const taken: (readonly [number, number])[] = [
      ...featuresIn(seed, start - keepM, end + keepM).map((f) => [f.start - SEA_WALL_GAP_MARGIN_M, f.end + SEA_WALL_GAP_MARGIN_M] as const),
      // Pines stand behind the wall, and an islet out at sea: their beach is as open as a plain one.
      ...coastFeaturesIn(seed, start, end).filter((f) => f.kind === 'harbour' || f.kind === 'breakwater').map((f) => [f.at - f.half, f.at + f.half] as const),
    ];
    const free = (x: number, half: number): boolean => x - half >= start && x + half <= end && taken.every(([a, b]) => x + half < a || x - half > b);
    let before = '';
    for (let c = Math.ceil(start / cellM); (c + 1) * cellM <= end; c++) {
      const r = (n: number): number => hash01(seed, c, SALT_THING + n);
      const x = (c + 0.3 + 0.4 * r(1)) * cellM;
      if (!free(x, keepM) || shoreOpen(seed, x) < 1) continue;
      let pick = r(0);
      let kind = '';
      for (const [name, share] of Object.entries(odds)) {
        if (pick >= 0 && pick < share) kind = name;
        pick -= share;
      }
      if (kind === before) kind = '';
      before = kind;
      const put = (part: CoastPartKind, dx: number, up: number, rotation: number, y = 0, scale = 1): void => {
        // `up`: how far its middle lies up the sand from the water's edge, by its own place.
        parts.push({ kind: part, x: x + dx, lateral: edgeAt(x + dx) - up, y, rotation, scale });
      };
      const above = SHORE.runM + 2.5;
      if (kind === 'skiffs') {
        // Bows to the sea, side by side, each left a little its own way.
        const turn = Math.PI / 2 + 0.7 * (r(2) - 0.5);
        const many = 1 + Math.floor(r(3) * 2.6);
        for (let i = 0; i < many; i++) put('skiff', (i - (many - 1) / 2) * 3.4, above + 2 + 1.6 * r(4 + i), turn + 0.3 * (r(8 + i) - 0.5), 0.05, 1.15);
      } else if (kind === 'driftwood') {
        put('driftwood', 0, above + 2.5 * r(2), 0.7 * (r(3) - 0.5) + (r(4) < 0.5 ? Math.PI : 0), 0, 0.7 + 0.4 * r(5));
      } else if (kind === 'piles') {
        // From the dry sand down through the surf, some fallen, all of them shorter towards the sea.
        const lean = (0.3 + 0.5 * r(2)) * (r(3) < 0.5 ? 1 : -1);
        for (let i = 0; i < 9; i++) if (r(10 + i) < 0.86) put('pile', lean * (i - 4) * 2.1, above - 2 - 2.1 * i, 2 * Math.PI * r(20 + i), -0.05 * i - 0.25 * r(30 + i), 1);
      } else if (kind === 'floats') {
        put('floats', 0, above + 3 + 2 * r(2), Math.PI * 2 * r(3));
      }
    }
    // Beach grass in runs under the wall, taller and closer in the middle of one; behind a sea front's none of it would be seen.
    for (let c = front ? Infinity : Math.ceil(start / grass.pitchM); (c + 1) * grass.pitchM <= end; c++) {
      const r = (n: number): number => hash01(seed, c, SALT_GRASS + n);
      const x = (c + 0.15 + 0.7 * r(0)) * grass.pitchM;
      const full = valueNoise1D(seed, SALT_GRASS_RUN, x / grass.runM) - grass.over;
      if (full <= 0 || !free(x, 1)) continue;
      const height = (grass.heightM[0] + (grass.heightM[1] - grass.heightM[0]) * r(1)) * (0.65 + 0.35 * Math.min(4 * full, 1));
      const lateral = grass.lateralM[0] + (grass.lateralM[1] - grass.lateralM[0]) * r(2) ** 1.5;
      plants.push({ kind: 'bush', verge: 'weeds', x, lateral, height, crown: (height * VERGE_PLANT_WIDE.weeds) / 2.12, rotation: 2 * Math.PI * r(3) });
    }
    // Marram on the dunes, which holds them there: thickest where they are highest.
    SHORE.dunes.forEach((dune, d) => {
      for (let c = Math.ceil(start / marram.pitchM); (c + 1) * marram.pitchM <= end; c++) {
        const r = (n: number): number => hash01(seed, c * 2 + d, SALT_MARRAM + n);
        const x = (c + 0.1 + 0.8 * r(0)) * marram.pitchM;
        const { up, full } = duneAt(dune, x);
        if (full < marram.full || r(1) > marram.share * full || !free(x, 1) || shoreOpen(seed, x) < 1) continue;
        const lateral = edgeAt(x) - up - 0.9 * r(2);
        if (lateral < beach) continue;
        const verge = r(4) < marram.plumes ? 'susuki' : 'weeds';
        const height = (marram.heightM[0] + (marram.heightM[1] - marram.heightM[0]) * r(5)) * (0.6 + 0.4 * full) * (verge === 'susuki' ? 1.5 : 1);
        plants.push({ kind: 'bush', verge, x, lateral, height, crown: (height * VERGE_PLANT_WIDE[verge]) / 2.12, rotation: 2 * Math.PI * r(3) });
      }
    });
  }
  return { parts, plants };
});

/** What lies and grows on the sand whose middle lies in the chunk at `start`, chunk-local. */
export function generateBeachThings(seed: number, start: number, length: number): { parts: CoastPart[]; plants: Tree[] } {
  const out = { parts: [] as CoastPart[], plants: [] as Tree[] };
  for (let k = segmentIndexAt(seed, start); k <= segmentIndexAt(seed, start + length); k++) {
    const { parts, plants } = laid(seed, k);
    for (const p of parts) if (p.x >= start && p.x < start + length) out.parts.push({ ...p, x: p.x - start });
    for (const p of plants) if (p.x >= start && p.x < start + length) out.plants.push({ ...p, x: p.x - start });
  }
  return out;
}

