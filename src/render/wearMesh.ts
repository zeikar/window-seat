import {
  HUT,
  PLATFORM_COPING_M,
  PLATFORM_KERB_HEIGHT_M,
  PLATFORM_KERB_WIDTH_M,
  PLATFORM_SLAB_M,
  PLATFORM_TACTILE_M,
  STATION_BACKS,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_POST_INSET_M,
  STATION_BOARD_POST_RADIUS_M,
  STATION_BOARD_THICKNESS_M,
  STATION_BOARD_WIDTH_M,
  STATION_LAMP_POST_RADIUS_M,
  STATION_RAILING_POST_SPACING_M,
  STATION_RAILING_RAIL_HEIGHTS,
  STATION_RAILING_SIZE_M,
} from '../config';
import { createRandom, hash, type Random } from '../sim/random';
import type { ChunkDescription } from '../world/generate';
import type { StationHutProp, StationProp, StationPropKind } from '../world/stations';
import { blot, crack, deckOf, flat, herb, raggedBand, stain, tuft, wallOf, type Ground } from './agedMesh';
import { DECK_SLAB_DEPTH_M } from './stationAtlas';
import type { TrimWriter, V3 } from './stationMesh';

/*
 * Where age shows at a station (#300), by how old its look is (world/stationLooks.ts, `age`): grass in the joints of the deck, along its
 * edge and at the feet of what stands on it, thickest under a great tree; a few cracks, mended places and damp ones; moss by the kerb and
 * at the foot of brick; and rust where posts, rails and tin roofs hold the wet. Little of each, in clear shapes, and none at a station
 * kept neat (age 0), which is drawn as it was made. What it lays keeps within the piece of platform a chunk has.
 */

const SALT = 0xa9ed;
/** How far either side of the stop the window shows the platform at a stand, and a little more (m): beyond, all of it is sparser and of fewer pieces. */
const SEEN_M = 9;
/** Laid, hung or grown over the deck: nothing on it is in the way of these. */
const OVER: ReadonlySet<StationPropKind> = new Set<StationPropKind>(['platform', 'roof', 'railing', 'lamp', 'lamp-post', 'board', 'cat', 'yard', 'boughs', 'tree', 'knoll', 'house', 'weeds']);

/** The deck of a platform, its edge, and the feet of what stands on it. */
export function platformWear(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  const { age, deck } = p.style;
  if (age === 0) return;
  const props = chunk.near.stations.map((q) => (q.across === 0 ? q : { ...q, lateral0: q.lateral0 - q.across, lateral1: q.lateral1 - q.across }));
  const free = (x: number, l: number, room: number): boolean => props.every((q) => OVER.has(q.kind) || x + room < q.x0 || x - room > q.x1 || l + room < q.lateral0 || l - room > q.lateral1);
  const shade = props.find((q) => q.kind === 'tree');
  const under = (x: number): boolean => shade !== undefined && Math.abs(x - (shade.x0 + shade.x1) / 2) < 6;
  const on = deckOf(p.top);
  const kerb = p.lateral1 - PLATFORM_KERB_WIDTH_M;
  const slabs = p.lateral0 + PLATFORM_COPING_M + PLATFORM_TACTILE_M;
  // Beside the train the near half of the deck is under the window; across a loop all of it shows.
  const near0 = p.across > 0 ? slabs + 0.1 : slabs + 1.1;
  const tufted = (x: number, l: number, high: number, near: boolean, rng: Random): void => {
    if (x - high < p.x0 + 0.03 || x + high > p.x1 - 0.03 || !free(x, l, 0.06)) return;
    if (rng.next() < 0.26) herb(w, x, p.top, l, high * 1.5, rng.next() < 0.4, rng);
    else tuft(w, x, p.top - 0.005, l, high, near, rng);
  };
  const laid = (x: number, l: number, rx: number, rl: number, draw: () => void): void => {
    if (x - rx > p.x0 + 0.02 && x + rx < p.x1 - 0.02 && l - rl > slabs && l + rl < kerb && free(x, l, 0)) draw();
  };
  const s = PLATFORM_SLAB_M;
  for (let k = Math.floor((chunk.start + p.x0) / s + 1e-6); k * s - chunk.start < p.x1 - 1e-6; k++) {
    const rng = createRandom(hash(chunk.seed, k, SALT));
    const x0 = k * s - chunk.start;
    const near = Math.abs(x0 + s / 2 - p.stopX) < SEEN_M;
    const shaded = under(x0 + s / 2);
    const many = (age === 2 ? 1 : 0.45) + (shaded ? 0.5 : 0);
    // Grass where one slab meets the next, across the platform and along it; on earth and asphalt anywhere, but most by the kerb.
    for (const [chance, x, l, high] of [
      [0.8, x0, kerb - rng.range(0.06, 0.2), rng.range(0.17, 0.3)],
      [0.55, x0 + s * rng.range(0.2, 0.5), kerb - 0.05, rng.range(0.12, 0.24)],
      [0.45, x0 + s * rng.range(0.55, 0.85), kerb - 0.04, rng.range(0.1, 0.2)],
      [0.55, deck === 'slabs' ? x0 : x0 + s * rng.next(), rng.range(near0, kerb - 0.4), rng.range(0.1, 0.18)],
      [0.4, x0 + s * rng.range(0.1, 0.9), deck === 'slabs' ? slabs + DECK_SLAB_DEPTH_M : rng.range(near0, kerb - 0.4), rng.range(0.1, 0.17)],
    ] as const) if (rng.next() < chance * many * (near ? 1 : 0.6)) tufted(x, l, high, near, rng);
    if (!near && rng.next() < 0.5) continue;
    // Moss runs along the kerb and the joints.
    if (rng.next() < 0.75 * many) {
      const [x, r] = [x0 + s * rng.range(0.25, 0.75), rng.range(0.25, 0.65)];
      laid(x, kerb - 0.06, r, 0.05, () => raggedBand(w, on, x - r, x + r, kerb - 0.003, kerb - rng.range(0.06, 0.1), 6, shaded ? 'mossDark' : 'moss', rng, true));
    }
    if (deck === 'slabs' && rng.next() < 0.6 * many) {
      const l = rng.range(near0 + 0.3, kerb - 0.5);
      const half = rng.range(0.16, 0.34);
      const down: Ground = { at: (a, b) => on.at(b, a), facing: on.facing };
      laid(x0 + 0.03, l, 0.04, 0.35, () => raggedBand(w, down, l - half, l + half, x0 + 0.002, x0 + 0.05, 5, shaded ? 'mossDark' : 'moss', rng, true));
    }
    // A crack, a mended place, a damp one: seldom two of them by one another.
    const what = rng.next();
    const [x, l] = [x0 + s * rng.range(0.3, 0.7), rng.range(near0 + 0.35, kerb - 0.4)];
    if (deck !== 'earth' && what < 0.34 * many) {
      const turn = rng.range(-0.7, 0.7) + (rng.next() < 0.5 ? Math.PI : 0);
      laid(x, l, 0.7, 0.25, () => {
        crack(w, on, x, l, turn, rng.range(0.6, 0.95), 0.016, 'crack', rng);
        crack(w, on, x, l, turn + 2.2, 0.3, 0.012, 'crack', rng);
      });
    } else if (deck !== 'earth' && what < 0.52) {
      const [rx, rl] = [rng.range(0.22, 0.42), rng.range(0.14, 0.24)];
      laid(x, l, rx, rl, () => blot(w, on, x, l, rx, rl, deck === 'slabs' ? 'mended' : 'asphaltPatch', rng));
    } else if (what < 0.52 + 0.2 * many) {
      // Damp comes up out of a joint, where there is one.
      const [rx, rl] = [rng.range(0.4, 0.75), rng.range(0.16, 0.3)];
      const from = deck === 'slabs' ? x0 + rx * 0.5 : x;
      laid(from, l, rx, rl, () => stain(w, deckOf(p.top, 0.0035), from, l, rx, rl, deck === 'slabs' ? 'damp' : deck === 'asphalt' ? 'asphaltPatch' : 'earthPatch', rng));
    }
    if (p.across > 0) edgeWear(w, p, x0, s, many, near, rng, tufted);
  }
  for (const q of props) feet(p, q, tufted, rngAt(chunk, (q.x0 + q.x1) / 2));
}

const rngAt = (chunk: ChunkDescription, x: number): Random => createRandom(hash(chunk.seed, Math.round((chunk.start + x) * 10), SALT + 1));

type Tufted = (x: number, l: number, high: number, near: boolean, rng: Random) => void;

/** The platform's edge across a loop, which is in full view: worn at its lip, with moss down its face and grass on it. */
function edgeWear(w: TrimWriter, p: StationProp, x0: number, s: number, many: number, near: boolean, rng: Random, tufted: Tufted): void {
  // In the joint behind its stone, clear of the train that passes it.
  if (rng.next() < 0.6 * many) tufted(x0 + s * rng.range(0.1, 0.9), p.lateral0 + PLATFORM_COPING_M - 0.02, rng.range(0.14, 0.26), near, rng);
  // Hard on the face: nothing of a platform stands out over its track.
  const face = wallOf(p.lateral0, 0.0008);
  // Damp on one half of a piece and moss on the other: neither lies over the other.
  for (const [chance, along, wide, deep, cell] of [[0.55, 0.27, 0.5, 0.22, 'damp'], [0.6, 0.74, 0.34, 0.1, 'mossDark']] as const) {
    if (rng.next() > chance * many) continue;
    const half = wide * rng.range(0.6, 1);
    const x = x0 + s * along;
    if (x - half < p.x0 + 0.02 || x + half > p.x1 - 0.02) continue;
    raggedBand(w, face, x - half, x + half, p.top - 0.012, p.top - 0.012 - deep, 7, cell, rng);
  }
  if (rng.next() < 0.6 * many) {
    // The nosing knocked off.
    const [x, half] = [x0 + s * rng.range(0.2, 0.8), rng.range(0.06, 0.16)];
    if (x - half > p.x0 + 0.02 && x + half < p.x1 - 0.02) raggedBand(w, deckOf(p.top), x - half, x + half, p.lateral0, p.lateral0 + 0.09, 2, 'crack', rng);
  }
}

/** The places at a thing's foot where grass gathers, as [along the line, lateral]. */
function footOf(q: StationProp): (readonly [number, number])[] {
  const m = (q.x0 + q.x1) / 2;
  switch (q.kind) {
    case 'board': {
      const out = STATION_BOARD_WIDTH_M / 2 - STATION_BOARD_POST_INSET_M;
      const l = q.lateral0 + STATION_BOARD_THICKNESS_M - 0.02;
      return [[m - out - 0.03, l], [m + out + 0.04, l]];
    }
    case 'lamp-post':
      return [[m + 0.05, q.lateral1 - 2 * STATION_LAMP_POST_RADIUS_M - 0.03], [m - 0.1, q.lateral1 - 0.1]];
    case 'pillar':
      return [[m - 0.16, q.lateral0 - 0.02]];
    case 'bench':
    case 'vending':
    case 'notice':
    case 'block':
    case 'wagon':
      return [[q.x0 - 0.1, q.lateral1 - 0.2], [q.x1 + 0.1, q.lateral1 - 0.25], [q.x0 + (q.x1 - q.x0) * 0.22, q.lateral0 - 0.08], [q.x1 - (q.x1 - q.x0) * 0.12, q.lateral0 - 0.08]];
    case 'hut':
      return [[q.x0 + HUT.inset.end - 0.12, q.lateral0 + HUT.inset.front], [q.x1 - HUT.inset.end + 0.12, q.lateral0 + HUT.inset.front + 0.1], [q.x1 - HUT.inset.end + 0.14, q.lateral1 - 0.5], [q.x0 + HUT.inset.end - 0.14, q.lateral1 - 0.6]];
    default:
      return [];
  }
}

function feet(p: StationProp, q: StationProp, tufted: Tufted, rng: Random): void {
  const near = Math.abs((q.x0 + q.x1) / 2 - p.stopX) < SEEN_M;
  for (const [x, l] of footOf(q)) if (rng.next() < (p.style.age === 2 ? 0.85 : 0.4)) tufted(x, l, rng.range(0.13, 0.27), near, rng);
}

/** Rust on a post's front, `half` wide each way about `x`: round its foot, and at one here and there of the joints where something meets it higher up, a ragged collar with a run or two of it down the post. */
function rustyPost(w: TrimWriter, x: number, half: number, l: number, foot: number, joints: readonly number[], rng: Random): void {
  const on = wallOf(l, 0.003);
  const high = rng.range(0.1, 0.24);
  raggedBand(w, on, x - half, x + half, foot, foot + high, 3, 'rust', rng);
  raggedBand(w, wallOf(l, 0.005), x - half, x + half, foot, foot + high * 0.45, 2, 'rustDark', rng);
  for (const y of joints) {
    if (rng.next() > 0.3) continue;
    raggedBand(w, on, x - half, x + half, y, y - rng.range(0.02, 0.045), 4, 'rust', rng);
    for (const s of rng.next() < 0.5 ? [rng.range(-0.6, 0.6)] : [-0.5, 0.45]) {
      const [c, r, long] = [x + s * half, half * rng.range(0.12, 0.24), rng.range(0.07, 0.2)];
      const corners: [V3, V3, V3, V3] = [on.at(c - r, y - 0.01), on.at(c + r, y - 0.01), on.at(c + r * 0.25, y - long), on.at(c - r * 0.25, y - long)];
      flat(w, corners, 'rust', on.facing, on.facing);
    }
  }
}

/** Along the back: rust on a railing and paint gone from its rails, from pickets the paint, and moss on the bricks of a bed. */
export function backWear(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  const { age, back, frame } = p.style;
  if (age === 0 || back === 'hedge') return;
  const l = (p.lateral0 + p.lateral1) / 2;
  const half = STATION_RAILING_SIZE_M / 2;
  if (back === 'brick') return brickWear(w, chunk, p);
  const s = STATION_RAILING_POST_SPACING_M;
  for (let k = Math.ceil((chunk.start + p.x0) / s); k * s - chunk.start < p.x1; k++) {
    const x = k * s - chunk.start;
    const rng = rngAt(chunk, x);
    const near = Math.abs(x - p.stopX) < SEEN_M;
    if (x - half < p.x0 || x + half > p.x1 || rng.next() > (age === 2 ? 1 : 0.55) * (near ? 1 : 0.5)) continue;
    // A wooden fence rots where a steel one rusts.
    if (back === 'rails' && frame !== 'brown') rustyPost(w, x, half, l - half, p.bottom + PLATFORM_KERB_HEIGHT_M, STATION_RAILING_RAIL_HEIGHTS.map((h) => p.bottom + h - half), rng);
    if (!near) continue;
    for (const [i, h] of STATION_RAILING_RAIL_HEIGHTS.entries()) {
      if (rng.next() > (age === 2 ? 0.4 : 0.2)) continue;
      const [y, at, long] = back === 'rails' ? [p.bottom + h, x + rng.range(0.25, 1.6), rng.range(0.07, 0.2)] : [p.bottom + h * 0.72 + 0.04, x + rng.range(0.25, 1.6), rng.range(0.05, 0.12)];
      if (at + long > p.x1 - 0.02) continue;
      const face = back === 'rails' ? l - half * 0.6 : l;
      // Its paint has come off along its upper edge.
      raggedBand(w, wallOf(face, 0.003), at - long, at + long, y + half * 0.8, y - half * (0.2 + 0.5 * i), 5, back === 'rails' && frame !== 'brown' ? 'rust' : 'bareWood', rng, true);
    }
  }
}

/** An old platform's brick: moss along its course of stone and up from its foot, and a brick or two gone pale. */
function brickWear(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  const { heightM } = STATION_BACKS.brick;
  const foot = p.bottom - STATION_BACKS.brick.footM;
  const s = 1.3;
  for (let k = Math.ceil((chunk.start + p.x0) / s); k * s - chunk.start < p.x1; k++) {
    const rng = createRandom(hash(chunk.seed, k, SALT + 2));
    const x = k * s - chunk.start + rng.range(0, 0.4);
    // Half as much of it where the train does not stand.
    if (rng.next() > (p.style.age === 2 ? 0.8 : 0.45) * (Math.abs(x - p.stopX) < SEEN_M ? 1 : 0.5)) continue;
    const half = rng.range(0.16, 0.42);
    if (x - half < p.x0 + 0.02 || x + half > p.x1 - 0.02) continue;
    if (rng.next() < 0.55) raggedBand(w, wallOf(p.lateral0 + 0.02, 0.004), x - half, x + half, foot, foot + rng.range(0.08, 0.17), 4, 'mossDark', rng);
    else raggedBand(w, wallOf(p.lateral0, 0.004), x - half, x + half, foot + heightM, foot + heightM - 0.05, 4, 'moss', rng);
    raggedBand(w, deckOf(foot + heightM), x + 0.1 - half * 0.8, x + 0.1 + half * 0.8, p.lateral0 + 0.01, p.lateral0 + 0.11, 4, 'moss', rng, true);
  }
}

/** A name board's posts, and the foot of its frame. */
export function boardWear(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  if (p.style.age === 0) return;
  const rng = rngAt(chunk, p.x0);
  const m = (p.x0 + p.x1) / 2;
  const r = STATION_BOARD_POST_RADIUS_M;
  for (const side of [-1, 1]) {
    if (p.style.age === 1 && rng.next() < 0.4) continue;
    rustyPost(w, m + side * (STATION_BOARD_WIDTH_M / 2 - STATION_BOARD_POST_INSET_M), r, p.lateral0 + STATION_BOARD_THICKNESS_M, p.bottom, [p.bottom + STATION_BOARD_BOTTOM_M - 0.02], rng);
  }
}

/** A lamp post's. */
export function lampPostWear(w: TrimWriter, chunk: ChunkDescription, p: StationProp): void {
  if (p.style.age === 0) return;
  const r = STATION_LAMP_POST_RADIUS_M;
  const rng = rngAt(chunk, p.x0);
  rustyPost(w, (p.x0 + p.x1) / 2, r, p.lateral1 - 2 * r, p.bottom, [p.top - 0.12], rng);
}

/** A tin roof's: runs of rust down it from its ridge and its seams, and up from its eaves. `at` is a place on it, along the line and from its eaves (0) to its ridge (1), and `high` its slope's length (m). */
export function tinWear(w: TrimWriter, on: Ground, x0: number, x1: number, high: number, bays: number, age: number, rng: Random): void {
  const bay = (x1 - x0) / bays;
  const over: Ground = { ...on, at: (s, k) => { const [px, py, pz] = on.at(s, k); return [px, py + 0.004, pz]; } };
  for (let i = 0; i < bays; i++) {
    const [a, b] = [x0 + bay * i + 0.03, x0 + bay * (i + 1) - 0.03];
    const roll = rng.next();
    // Some sheets have rusted from the ridge down, most only along their lower edge, one here and there not at all.
    if (roll < 0.12 + 0.3 * age) {
      raggedBand(w, on, a, b, 0.985, rng.range(0.1, 0.55), 5, 'rust', rng);
      raggedBand(w, over, a, b, 0.985, rng.range(0.7, 0.88), 4, 'rustDark', rng);
    }
    if (roll > 0.2) raggedBand(w, on, a, b, 0.01, rng.range(0.08, 0.2 + 0.1 * age), 5, i % 3 ? 'rust' : 'rustDark', rng);
    if (rng.next() < 0.3 + 0.2 * age) {
      // A run of it from a nail.
      const [x, half, t] = [rng.range(a + 0.05, b - 0.05), rng.range(0.018, 0.04), rng.range(0.5, 0.95)];
      raggedBand(w, over, x - half, x + half, t, t - rng.range(0.25, 0.6) / high, 2, 'rustDark', rng);
    }
  }
}

/** Under a small shelter's eaves: the line the drips have worn, damp and green in places. */
export function dripLine(w: TrimWriter, p: StationHutProp, rng: Random): void {
  const l = p.lateral0 + 0.02;
  const on = deckOf(p.bottom);
  const n = 3;
  for (let i = 0; i < n; i++) {
    const [a, b] = [p.x0 + ((p.x1 - p.x0) * (i + 0.06)) / n, p.x0 + ((p.x1 - p.x0) * (i + rng.range(0.75, 0.96))) / n];
    raggedBand(w, on, a, b, l, l + 0.15, 4, 'damp', rng);
    raggedBand(w, on, a, b, l, l - 0.13, 4, 'damp', rng);
    if (rng.next() < 0.7) blot(w, deckOf(p.bottom, 0.006), a + (b - a) * rng.range(0.2, 0.8), l + 0.02, rng.range(0.12, 0.3), 0.045, 'moss', rng);
  }
}
