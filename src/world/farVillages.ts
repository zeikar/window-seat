import { FAR_CHUNK_SPAN, CHUNK_LENGTH, FAR_VILLAGE, HOUSE_SHAPES } from '../config';
import { hash01 } from '../sim/random';
import { landReachOver } from './coast';
import { houseLook, houseRidge } from './houseLooks';
import { featuresIn } from './line';
import { memoBySegment } from './memo';
import { pylonsIn } from './pylons';
import { TUNNEL_HILL_REACH } from './tunnel';
import { biomePresent, type House, type HouseType } from './villages';

/*
 * The villages at the foot of the woods, beyond the fields (#302). Pure functions of (seed, world position), no Three.js.
 *
 * Out past the middle band the plain runs on to the first hills. Along some stretches of it a village lies there: a few rows of houses, their
 * roofs one behind another, among trees and with the woods close behind; between the villages the plain stays open. They are
 * the hamlets' own houses (world/houseLooks.ts), seen from so far that little but their roofs, their walls and at dusk their windows is left.
 *
 * A village lies whole within one far slot's length of the line, so each is one slot's.
 */

/** A tree of the village: one card of a few crowns, a bush, or one in flower. */
export interface FarTree {
  readonly kind: 'crowns' | 'bush' | 'blossom';
  readonly x: number;
  readonly lateral: number;
  readonly height: number;
  /** Whose greens it has: the near trees', the cedars', or those of the woods behind it. */
  readonly greens: 'near' | 'dark' | 'wood';
  readonly tone: number;
  readonly look: number;
}
export interface FarVillage {
  readonly from: number;
  readonly to: number;
  /** How far out its first row stands (m). */
  readonly lateral: number;
  readonly houses: readonly House[];
  readonly trees: readonly FarTree[];
}

const CELL_M = FAR_CHUNK_SPAN * CHUNK_LENGTH;
const SALT = 0x30301;
const SALT_HOUSE = 0x30341;
const SALT_TREE = 0x30381;
const TRIES = 3;
/** The houses' numbers, for their looks: apart from every lot's (world/landuse.ts). */
const LOOK_IDS = 0x20000000;

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

const village = memoBySegment(6, (seed, m): FarVillage | null => {
  const r = (k: number): number => hash01(seed, m, SALT + k);
  if (r(0) >= FAR_VILLAGE.share) return null;
  const length = between(FAR_VILLAGE.lengthM, r(1));
  const lateral = between(FAR_VILLAGE.nearM, r(2));
  for (let t = 0; t < TRIES; t++) {
    const from = m * CELL_M + 20 + (CELL_M - 40 - length) * r(4 + t);
    const to = from + length;
    // Beyond fields, not behind a hamlet's houses or a wood; and nowhere near a river, a tunnel's hill or the sea.
    if ([from, (from + to) / 2, to].some((x) => !biomePresent(seed, 'paddies', x))) continue;
    if (featuresIn(seed, from - TUNNEL_HILL_REACH - 80, to + TUNNEL_HILL_REACH + 80).some((f) => f.kind === 'tunnel' || f.kind === 'bridge')) continue;
    // Nor under a power line's tower.
    if (pylonsIn(seed, from - 20, to + 20).some(({ tower }) => tower.lateral < lateral + 80)) continue;
    // The shore last: it is the dearest to ask.
    if (landReachOver(seed, from - 200, to + 200) < Infinity) continue;
    return Object.freeze({ from, to, lateral, ...settle(seed, m, from, to, lateral) });
  }
  return null;
});

/** Whose greens a tree among the houses has: only here and there one as bright as the near trees. */
const among = (r: number): FarTree['greens'] => (r < 0.36 ? 'dark' : r < 0.74 ? 'wood' : 'near');

/** Its houses and trees. */
function settle(seed: number, m: number, from: number, to: number, near: number): Pick<FarVillage, 'houses' | 'trees'> {
  const { rows, rowM, pitchM, filled, scale, beltM, bushM, blossomM } = FAR_VILLAGE;
  const houses: House[] = [];
  const trees: FarTree[] = [];
  const middle = (from + to) / 2;
  const half = (to - from) / 2;
  let n = 0;
  const tree = (kind: FarTree['kind'], x: number, lateral: number, height: number, r: (k: number) => number, greens: FarTree['greens'] = 'near'): void => {
    trees.push(Object.freeze({ kind, x, lateral, height, greens, tone: r(6), look: r(7) }));
  };
  for (let row = 0; row < rows; row++) {
    // Each row back is shorter, so the village draws in to its ends.
    const reach = half * (1 - 0.16 * row);
    const places = Math.floor((2 * reach) / pitchM);
    for (let i = 0; i < places; i++) {
      const r = (k: number): number => hash01(seed, m * 4096 + n, SALT_HOUSE + k);
      n++;
      const x = middle - reach + (i + 0.5 + (r(0) - 0.5) * 0.36) * ((2 * reach) / places);
      const lateral = near + row * rowM + (r(1) - 0.5) * 7;
      // Fewer towards its ends.
      const out = Math.abs(x - middle) / half;
      if (r(2) >= filled[row]! * (1.12 - 0.5 * out * out)) {
        // A tree in a gap, or a garden's low green.
        const s = (k: number): number => hash01(seed, m * 4096 + n, SALT_TREE + k);
        if (s(0) < 0.75) tree('crowns', x, lateral + 2, between(beltM, 0.55 * s(1)), s, among(s(3)));
        continue;
      }
      const type: HouseType = r(3) < 0.5 ? 'hipped' : r(3) < 0.9 ? 'gabled' : 'storehouse';
      const shape = HOUSE_SHAPES[type];
      const size = between(scale, r(4));
      const aside = r(5) < 0.3;
      const rotation = (aside ? (r(6) < 0.5 ? -1 : 1) * (Math.PI / 2) : 0) + (r(7) - 0.5) * 0.3;
      const cos = Math.abs(Math.cos(rotation));
      const sin = Math.abs(Math.sin(rotation));
      const [hx, hz] = [(shape.width / 2 + shape.overhang) * size, (shape.depth / 2 + shape.overhang) * size];
      const look = { ...houseLook(seed, LOOK_IDS + m * 4096 + n, type), porch: null };
      houses.push(Object.freeze({ type, x, lateral, rotation, scale: size, halfX: cos * hx + sin * hz, halfLateral: sin * hx + cos * hz, height: houseRidge(look.form) * size, look, laundry: null }));
      // Something green before its walls, now and then in flower, and a tree at its shoulder.
      const s = (k: number): number => hash01(seed, m * 4096 + n, SALT_TREE + 16 + k);
      const front = lateral - (sin * hx + cos * hz) - 1.5 - s(3) * 2;
      if (row === 0 && s(0) < 0.2) tree('blossom', x + (s(1) - 0.5) * 12, front, between(blossomM, s(2)), s);
      else if (s(0) < (row === 0 ? 0.75 : 0.35)) tree('bush', x + (s(1) - 0.5) * 12, front, between(bushM, s(2)), s);
      if (s(4) < 0.4) tree('crowns', x + (s(5) < 0.5 ? -1 : 1) * pitchM * 0.55, lateral + 5, between(beltM, 0.7 * s(2)), s, among(s(3)));
    }
  }
  // The trees behind them all, taller in the middle, where its houses stand deepest: the woods' own, come down to it, and an old dark one
  // standing over them here and there.
  const count = Math.round((2 * half) / 11);
  for (let i = 0; i < count; i++) {
    const s = (k: number): number => hash01(seed, m * 4096 + i, SALT_TREE + 64 + k);
    const x = middle - half + (i + 0.5 + (s(0) - 0.5) * 0.8) * ((2 * half) / count);
    const out = Math.abs(x - middle) / half;
    if (s(1) < 0.12) continue;
    const old = s(4) < 0.24;
    tree('crowns', x, near + (rows - 0.6 * out * rows) * rowM + 2 + s(2) * 8, between(beltM, 0.3 + 0.7 * s(3)) * (old ? 1.4 : 1), s, old ? 'dark' : 'wood');
  }
  return { houses: Object.freeze(houses), trees: Object.freeze(trees) };
}

/** The village out beyond the fields at world distance `x`, if one lies there. */
export function farVillageAt(seed: number, x: number): FarVillage | null {
  const v = village(seed, Math.floor(x / CELL_M));
  return v && x >= v.from && x <= v.to ? v : null;
}

/** The village of the far slot's length of line that starts at `start` (world m), if it has one. */
export const farVillageFrom = (seed: number, start: number): FarVillage | null => village(seed, Math.round(start / CELL_M));
