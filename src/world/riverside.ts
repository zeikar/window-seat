import { RIVER_BROW, RIVER_LOOK, RIVER_REEDS, RIVER_STONES, RIVER_TREES, RIVER_VALLEY_LEVEL_TO_M, RIVER_VALLEY_SIDE_M, RIVER_WEEDS, VERGE_PLANT_WIDE, WOOD_CARDS } from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { barWidth, channelEdges, generateRivers, type RiverValley, valleyHeight, valleyReach, waterHeight } from './river';

/*
 * What lies and grows along a river (#197): boulders on its bars and in its shallows, reeds by the water,
 * a willow or a clump of bamboo on the bank, rough grass between, a weir's two ends, and where one crosses
 * the valley, a road's bridge from dyke to dyke. Pure functions of the seed and the valley (world/river.ts); no
 * Three.js.
 *
 * Every river has its own of them, by its seed. The valley's floor lies some metres under the train, and
 * the window shows it from about 30 m out: what matters stands from there to 110 m.
 */

/** The shapes among them (render/riverShapes.ts). */
export const RIVER_PART_KINDS = ['boulder-a', 'boulder-b', 'weir-end', 'road-span', 'road-pier'] as const;
export type RiverPartKind = (typeof RIVER_PART_KINDS)[number];

/** One of them: as CoastPart (world/coastFeatures.ts). */
export interface RiverPart {
  kind: RiverPartKind;
  x: number;
  lateral: number;
  y: number;
  rotation: number;
  scale: number;
}

/** Each shape's half sizes along and across, and its height, at scale 1 (m). */
export const RIVER_PART_SIZE: Readonly<Record<RiverPartKind, readonly [halfX: number, halfZ: number, height: number]>> = {
  'boulder-a': [1.3, 1, 1.05],
  'boulder-b': [1.1, 1.05, 0.8],
  'weir-end': [0.6, 2.6, 2.9],
  'road-span': [RIVER_LOOK.road.spanM / 2, RIVER_LOOK.road.wideM / 2, 1.9],
  'road-pier': [0.6, 2.4, 7],
};

const SALT_STONE = 0x8801;
const SALT_REED = 0x8811;
const SALT_REED_RUN = 0x8819;
const SALT_WEED = 0x8821;
const SALT_WEED_EACH = 0x8841;
const SALT_TREE = 0x8851;
const SALT_BROW = 0x8901;
const SALT_BROW_RUN = 0x8941;
const SALT_BROW_STONE = 0x8961;

interface Riverside {
  readonly parts: RiverPart[];
  readonly plants: Tree[];
}

/** Everything along valley `v`, in its frame. */
export function layRiverside(seed: number, v: RiverValley): Riverside {
  const parts: RiverPart[] = [];
  const plants: Tree[] = [];
  const own = (salt: number, k: number) => (n: number): number => hash01(seed, v.id * 256 + k, salt + n);
  const between = ([low, high]: readonly [number, number], t: number): number => low + (high - low) * t;
  /** A place `into` metres from the water's edge up the bank on a side (below 0: out in the water). */
  const from = (side: number, lateral: number, into: number): number => {
    const edges = channelEdges(v, lateral);
    return side === 0 ? edges[0] - into : edges[1] + into;
  };

  // Boulders, the most of them by the water's edges, in the shallows and round a weir's foot.
  const many = Math.round(between(RIVER_STONES.count, own(SALT_STONE, 255)(0)));
  for (let k = 0; k < many; k++) {
    const r = own(SALT_STONE, k);
    const atWeir = v.weir && k < 6;
    const lateral = atWeir ? v.weir!.lateral - 1.5 - 6 * r(1) : between(RIVER_STONES.lateral, r(1) ** 1.3);
    const side = r(2) < 0.5 ? 0 : 1;
    const bar = barWidth(v, side, lateral);
    const [e0, e1] = channelEdges(v, lateral);
    const into = atWeir ? -(e1 - e0) * 0.5 * r(3) : r(3) < 0.45 ? -between([0.2, Math.min((e1 - e0) * 0.35, 7)], r(4)) : bar * 0.85 * r(4) ** 1.5;
    const x = from(side, lateral, into);
    const scale = between(RIVER_STONES.scale, r(5) ** 2);
    const y = into < 0 ? waterHeight(v, lateral) - 0.35 * scale : valleyHeight(v, x, lateral) - 0.12 * scale;
    parts.push({ kind: r(6) < 0.5 ? 'boulder-a' : 'boulder-b', x, lateral, y, rotation: r(7) * Math.PI * 2, scale });
  }
  if (v.weir) {
    const [e0, e1] = channelEdges(v, v.weir.lateral);
    for (const x of [e0 - 0.2, e1 + 0.2]) parts.push({ kind: 'weir-end', x, lateral: v.weir.lateral - 0.6, y: waterHeight(v, v.weir.lateral) + 0.55 - RIVER_PART_SIZE['weir-end'][2], rotation: 0, scale: 1 });
  }
  if (v.road !== null) {
    const { spanM } = RIVER_LOOK.road;
    const top = Math.max(...v.dykes) + 0.12;
    const [x0, x1] = [v.x0 - valleyReach(v, 0) + 1.6, v.x1 + valleyReach(v, 1) - 1.6];
    const n = Math.ceil((x1 - x0) / spanM);
    const pitch = (x1 - x0 - spanM) / Math.max(n - 1, 1);
    for (let i = 0; i < n; i++) {
      const x = x0 + spanM / 2 + i * pitch;
      parts.push({ kind: 'road-span', x, lateral: v.road, y: top - 0.95, rotation: 0, scale: 1 });
      // A pier under every other joint.
      if (i > 0 && i < n - 1 && i % 2 === 1) parts.push({ kind: 'road-pier', x, lateral: v.road, y: top - 0.9 - RIVER_PART_SIZE['road-pier'][2], rotation: 0, scale: 1 });
    }
  }

  const plant = (t: Pick<Tree, 'kind' | 'verge' | 'card' | 'under'>, x: number, lateral: number, height: number, crown: number, turn: number, rank?: number): void => {
    // Nothing on the road, nor in a weir's way.
    if (v.road !== null && Math.abs(lateral - v.road) < RIVER_LOOK.road.wideM / 2 + 1) return;
    if (v.weir && !t.verge && Math.abs(lateral - v.weir.lateral) < 3) return;
    plants.push({ ...t, x, lateral, height, crown, rotation: turn * Math.PI * 2, ground: valleyHeight(v, x, lateral) - 0.05, ...(rank === undefined ? null : { rank }) });
  };

  // Reeds in runs along either water's edge, and by some rivers along the gravel's far border too.
  const lush = own(SALT_REED, 255)(0);
  for (const side of [0, 1] as const) {
    for (const line of [0, 1]) {
      const { pitchM, lateral: [l0, l1], heightM, run } = RIVER_REEDS;
      let k = 0;
      for (let lateral = l0; lateral < l1; lateral += pitchM * (1 + lateral / 90)) {
        const r = own(SALT_REED + 64 * (side * 2 + line), k++);
        const full = valueNoise1D(seed, SALT_REED_RUN + v.id * 4 + side * 2 + line, lateral / run.everyM) - (run.from - run.lush * lush) - (line ? 0.12 : 0);
        if (full <= 0) continue;
        const at = lateral + (r(1) - 0.5) * pitchM;
        const height = between(heightM, r(2)) * (0.6 + 0.4 * Math.min(full * 5, 1));
        const into = line ? barWidth(v, side, at) + 0.4 + 1.4 * r(3) : -0.5 + 1.5 * r(3);
        plant({ kind: 'bush', verge: 'reeds' }, from(side, at, into), at, height, (height * VERGE_PLANT_WIDE.reeds) / 2.12, r(4));
      }
    }
  }
  // Rough grass, silver grass and creepers over the floor's meadow, in patches of one or the other.
  const patches = Math.round(between(RIVER_WEEDS.patches, own(SALT_WEED, 255)(0)));
  for (let k = 0; k < patches; k++) {
    const q = own(SALT_WEED, k);
    // Most of them near the line, where they are seen one by one.
    const middle = between(RIVER_WEEDS.lateral, q(1) ** 1.5);
    const side = q(2) < 0.5 ? 0 : 1;
    const kind = q(4) < 0.42 ? 'weeds' : q(4) < 0.68 ? 'reeds' : q(4) < 0.82 ? 'susuki' : 'kudzu';
    const across = between(RIVER_WEEDS.acrossM, q(5));
    const out = q(3);
    for (let i = 0; i < RIVER_WEEDS.each; i++) {
      const r = (n: number): number => hash01(seed, v.id * 65536 + k * 256 + i, SALT_WEED_EACH + n);
      // Lower towards its edge.
      const [dx, dl] = [2 * r(1) - 1, 2 * r(2) - 1];
      const far = Math.min(Math.hypot(dx, dl), 1);
      const lateral = middle + dl * across * RIVER_WEEDS.deep;
      const [e0, e1] = channelEdges(v, lateral);
      const bar = barWidth(v, side, lateral);
      const room = (side === 0 ? e0 - v.x0 : v.x1 - e1) - bar;
      const into = bar + 1 + (room - 2) * out + dx * across;
      if (into < bar + 0.4 || into > bar + room || lateral < 14) continue;
      const height = between(RIVER_WEEDS.heightM[kind], r(3)) * (1 - 0.4 * far * far);
      plant({ kind: 'bush', verge: kind }, from(side, lateral, into), lateral, height, (height * VERGE_PLANT_WIDE[kind]) / 2.12, r(4), i / RIVER_WEEDS.each);
    }
  }
  // Where the floor steps up beside a weir, its brow is overgrown in clumps, so that no straight
  // edge runs over the valley (#332); on the gravel, stones have come out of it. The weir between its ends stays clear.
  if (v.weir) {
    const { lateral: brow } = v.weir;
    const { pitchM, everyM, from: bare, alone, heightM, stoneM, stones } = RIVER_BROW;
    const edges = channelEdges(v, brow);
    for (const side of [0, 1] as const) {
      const bar = barWidth(v, side, brow);
      const room = (side === 0 ? edges[0] - v.x0 : v.x1 - edges[1]) - 0.35 * RIVER_VALLEY_SIDE_M;
      let k = 0;
      let since = 0;
      for (let into = bar + 0.5; into < room; into += pitchM) {
        const r = own(SALT_BROW + 32 * side, k++);
        const full = valueNoise1D(seed, SALT_BROW_RUN + v.id * 2 + side, into / everyM) - bare;
        // Between two clumps a plant by itself, before the edge runs on bare too far: at every preset.
        if (full <= 0 && ++since < alone) continue;
        since = 0;
        const kind = r(1) < 0.55 ? 'weeds' : r(1) < 0.8 ? 'kudzu' : 'susuki';
        const height = between(heightM[kind], r(2)) * (0.75 + 0.25 * Math.min(Math.max(full * 5, 0), 1));
        // Most just under the edge, so that they stand over it, not on it as on a shelf; the rest at the face's foot.
        const lateral = brow - (full <= 0 || r(3) < 0.7 ? RIVER_LOOK.weir.runM * (0.1 + 0.5 * r(4)) : RIVER_LOOK.weir.runM + 0.1 + 0.5 * r(4));
        plant({ kind: 'bush', verge: kind }, from(side, lateral, into + (r(5) - 0.5) * pitchM), lateral, height, (height * VERGE_PLANT_WIDE[kind]) / 2.12, r(6), full <= 0 ? 0 : 0.4 * r(7));
      }
      k = 0;
      for (let into = 1.2; into < bar; into += stoneM) {
        const r = own(SALT_BROW_STONE + 16 * side, k++);
        if (r(1) > stones) continue;
        const lateral = brow + (r(2) < 0.6 ? 0.3 : -RIVER_LOOK.weir.runM - 0.7 * r(3));
        const x = from(side, lateral, into + (r(4) - 0.5) * stoneM);
        const scale = 0.3 + 0.55 * r(5) ** 2;
        parts.push({ kind: r(6) < 0.5 ? 'boulder-a' : 'boulder-b', x, lateral, y: valleyHeight(v, x, lateral) - 0.25 * scale, rotation: r(7) * Math.PI * 2, scale });
      }
    }
  }
  // The bank's trees: willows out on the floor, or a clump of bamboo or two on the valley's side.
  for (const side of [0, 1] as const) {
    const look = own(SALT_TREE, 200 + side)(0);
    const kind = look < RIVER_TREES.willow ? 'willow' : look < RIVER_TREES.willow + RIVER_TREES.bamboo ? 'bamboo' : null;
    if (!kind) continue;
    const n = 1 + Math.floor(own(SALT_TREE, 200 + side)(1) * 3);
    for (let i = 0; i < n; i++) {
      const r = own(SALT_TREE, side * 16 + i);
      const lateral = between(RIVER_TREES.lateral, (i + 0.15 + 0.7 * r(1)) / n);
      if (kind === 'willow') {
        const height = between(WOOD_CARDS.willow.heightM, r(2));
        const x = from(side, lateral, barWidth(v, side, lateral) + 1.5 + 2 * r(3));
        plant({ kind: 'broadleaf', card: 'willow' }, x, lateral, height, (height * WOOD_CARDS.willow.wide) / 2.12, r(4));
      } else {
        const x = side === 0 ? v.x0 + RIVER_VALLEY_SIDE_M * between([0.35, 0.8], r(3)) : v.x1 - RIVER_VALLEY_SIDE_M * between([0.35, 0.8], r(3));
        for (let j = 0; j < 3; j++) {
          const height = between([8.5, 12], r(5 + j));
          plant({ kind: 'bamboo' }, x + (j - 1) * 2.1, lateral + (r(8 + j) - 0.5) * 4, height, height * 0.24, r(11 + j));
        }
      }
    }
  }
  return { parts, plants: plants.filter((t) => t.lateral < RIVER_VALLEY_LEVEL_TO_M - 4) };
}

/** What stands along the rivers in the chunk [start, end), chunk-local. */
export function generateRiverside(seed: number, start: number, end: number): { riverParts: RiverPart[]; riverPlants: Tree[] } {
  const riverParts: RiverPart[] = [];
  const riverPlants: Tree[] = [];
  // The road's spans reach past the valley, as far as its dykes do.
  for (const v of generateRivers(seed, start, end)) {
    const { parts, plants } = layRiverside(seed, { ...v, x0: v.x0 + start, x1: v.x1 + start, channelX0: v.channelX0 + start, channelX1: v.channelX1 + start });
    for (const p of parts) if (p.x >= start && p.x < end) riverParts.push({ ...p, x: p.x - start });
    for (const t of plants) if (t.x >= start && t.x < end) riverPlants.push({ ...t, x: t.x - start });
  }
  return { riverParts, riverPlants };
}

export const riverPartFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.middle.riverParts) {
    const [hx, hz, height] = RIVER_PART_SIZE[p.kind];
    const [cos, sin] = [Math.abs(Math.cos(p.rotation)), Math.abs(Math.sin(p.rotation))];
    const along = (hx * cos + hz * sin) * p.scale;
    const across = (hx * sin + hz * cos) * p.scale;
    out.push({ source: 'middle.riverParts', kind: p.kind, x0: p.x - along, x1: p.x + along, lateral0: p.lateral - across, lateral1: p.lateral + across, bottom: p.y, top: p.y + height * p.scale });
  }
};

export const bankPlantFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.bankPlants) {
    const foot = t.ground ?? 0;
    out.push({ source: 'middle.bankPlants', kind: `bank-${t.verge ?? t.card ?? t.kind}`, x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - 0.3, lateral1: t.lateral + 0.3, bottom: foot, top: foot + t.height });
  }
};
