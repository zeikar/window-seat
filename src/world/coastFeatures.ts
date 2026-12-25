import { COAST_FEATURE, SHORE, SHORE_NEAR_M } from '../config';
import { hash01 } from '../sim/random';
import { segmentIndexAt, segmentStretches, stretchCore } from './biomes';
import { landReach } from './coast';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { featuresIn } from './line';
import { freezeAll, memoBySegment } from './memo';

/*
 * What each coast has of its own (#198): a windbreak of leaning pines, a small fishing harbour, a
 * breakwater among tetrapods with a lamp at its head, an islet with a pine and a red gate, or the
 * plain beach. Pure functions of (seed, world position), no Three.js.
 *
 * A stretch of coast has one of them, near its middle, in the core where the shore stands at
 * SHORE_NEAR_M, clear of the crossings. The kinds come from a deck shuffled for every few segments,
 * so one coast is not like the next. Each is laid out as a picture about its middle: the big shape
 * to one side of it, what is small or tall to the other, and open sea between; which side is which
 * is the coast's own (`side`).
 */

export const COAST_FEATURE_KINDS = ['beach', 'pines', 'harbour', 'breakwater', 'islet'] as const;
export type CoastFeatureKind = (typeof COAST_FEATURE_KINDS)[number];

export interface CoastFeature {
  readonly kind: CoastFeatureKind;
  /** Its middle and half its length along the line (world m); of a plain beach the coast's middle and nothing. */
  readonly at: number;
  readonly half: number;
  /** Which way round it is laid out along the line. */
  readonly side: 1 | -1;
  /** Its own number, for all that varies in it. */
  readonly key: number;
}

/** The shapes a feature is put together from, and what lies on the open sand (world/beachThings.ts); render/coastShapes.ts has them. */
export const COAST_PART_KINDS = ['quay', 'mole', 'breakwater', 'net-shed', 'net-rack', 'boat', 'boat-blue', 'skiff', 'tetrapod-a', 'tetrapod-b', 'tetrapod-c', 'light-red', 'light-white', 'crag', 'rock', 'sea-gate', 'driftwood', 'pile', 'floats'] as const;
export type CoastPartKind = (typeof COAST_PART_KINDS)[number];

export interface CoastPart {
  kind: CoastPartKind;
  /** Its middle: chunk-local (m), lateral, and its foot over the ground datum. */
  x: number;
  lateral: number;
  y: number;
  /** As House.rotation: at 0 its front faces the line, and a boat's bow points along it. */
  rotation: number;
  scale: number;
}

/** Each shape's half sizes along and across, and its height, at scale 1 (m). */
export const COAST_PART_SIZE: Readonly<Record<CoastPartKind, readonly [halfX: number, halfZ: number, height: number]>> = {
  quay: [5, 6.5, 1.1],
  mole: [5, 1.7, 1.5],
  breakwater: [5, 1.9, 1.9],
  'net-shed': [4.6, 2.9, 4.1],
  'net-rack': [4.1, 0.6, 2.3],
  boat: [5.2, 1.6, 5.4],
  'boat-blue': [5.2, 1.6, 5.4],
  skiff: [2.7, 0.9, 1.1],
  'tetrapod-a': [1.3, 1.3, 2],
  'tetrapod-b': [1.3, 1.3, 2],
  'tetrapod-c': [1.3, 1.3, 2],
  'light-red': [0.8, 0.8, 5.6],
  'light-white': [0.8, 0.8, 5.6],
  crag: [13.2, 10, 7.4],
  rock: [2.4, 2, 1.5],
  'sea-gate': [2.2, 0.35, 3.5],
  driftwood: [3.3, 1.1, 1.5],
  pile: [0.2, 0.2, 1.7],
  floats: [1.5, 1, 0.9],
};

/** How high over its foot a light's lamp hangs (m). */
export const HARBOUR_LIGHT_M = 4.95;

const SALT_DECK = 0x1a45f00;
const SALT_PLACE = 0x19811;
const SALT_LOOK = 0x19821;
const DECK = COAST_FEATURE_KINDS.length;

/** Segment `k`'s place in its shuffled deck of kinds, `turn` cards on. */
function dealt(seed: number, k: number, turn: number): CoastFeatureKind {
  const deck = Math.floor(k / DECK);
  const cards = [...COAST_FEATURE_KINDS];
  for (let i = DECK - 1; i > 0; i--) {
    const j = Math.floor(hash01(seed, deck * 16 + i, SALT_DECK) * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards[(((k + 2 * turn) % DECK) + DECK) % DECK]!;
}

function halfOf(kind: CoastFeatureKind, room: number, r: number): number {
  if (kind === 'beach') return 0;
  if (kind !== 'pines') return COAST_FEATURE.halfM[kind];
  const [least, most] = COAST_FEATURE.halfM.pines;
  return Math.max(least, Math.min(least + (most - least) * r, room / 2));
}

/** Every coast's feature in segment `k`, in order along the line. */
const segmentCoasts = memoBySegment(6, (seed, k): readonly CoastFeature[] => {
  const out: CoastFeature[] = [];
  for (const stretch of segmentStretches(seed, k)) {
    if (stretch.biome !== 'coast') continue;
    const { start, end } = stretchCore(stretch);
    const key = Math.round(stretch.start);
    const r = (n: number): number => hash01(seed, key, SALT_PLACE + n);
    // The core's free runs between what else is on the line.
    const free: [number, number][] = [];
    let from = start;
    for (const f of featuresIn(seed, start - COAST_FEATURE.keepM, end + COAST_FEATURE.keepM)) {
      free.push([from, f.start - COAST_FEATURE.keepM]);
      from = Math.max(from, f.end + COAST_FEATURE.keepM);
    }
    free.push([from, end]);
    const middle = (start + end) / 2 + (r(0) - 0.5) * 0.3 * (end - start);
    const turn = out.length;
    let feature: CoastFeature = { kind: 'beach', at: middle, half: 0, side: 1, key };
    // The card it was dealt, or, where that has no room, the next that has.
    for (let t = 0; t < DECK; t++) {
      const kind = dealt(seed, k, turn + t);
      if (kind === 'beach') {
        if (t === 0) break;
        continue;
      }
      let best: { at: number; half: number } | null = null;
      for (const [a, b] of free) {
        const half = halfOf(kind, b - a, r(1));
        if (b - a < 2 * half) continue;
        const at = Math.min(Math.max(middle, a + half), b - half);
        if (!best || Math.abs(at - middle) < Math.abs(best.at - middle)) best = { at, half };
      }
      if (!best) continue;
      feature = { kind, ...best, side: r(2) < 0.5 ? 1 : -1, key };
      break;
    }
    out.push(feature);
  }
  return freezeAll(out);
});

/** The coasts' features overlapping [from, to) (world m), in order; a plain beach by its middle. */
export function coastFeaturesIn(seed: number, from: number, to: number): CoastFeature[] {
  const out: CoastFeature[] = [];
  for (let k = segmentIndexAt(seed, from); k <= segmentIndexAt(seed, to); k++) {
    for (const f of segmentCoasts(seed, k)) if (f.at + f.half >= from && f.at - f.half < to) out.push(f);
  }
  return out;
}

/** How open the shore is at a world distance (0–1): 0 in a harbour and behind a breakwater, 1 from SHORE.easeM away from them. */
export function shoreOpen(seed: number, distance: number): number {
  let open = 1;
  for (const f of coastFeaturesIn(seed, distance - SHORE.easeM, distance + SHORE.easeM)) {
    if (f.kind !== 'harbour' && f.kind !== 'breakwater') continue;
    const t = Math.min(Math.max((Math.abs(distance - f.at) - f.half) / SHORE.easeM, 0), 1);
    open = Math.min(open, t * t * (3 - 2 * t));
  }
  return open;
}

/** What is shown its front, whichever way round the picture is: turned as in a mirror. A boat, a mole or a rock points along the line, and turns about. */
const FRONTED: ReadonlySet<CoastPartKind> = new Set(['net-shed', 'net-rack', 'sea-gate']);

/** The parts of a feature, placed on the line (world m): the picture each makes. */
function layOut(seed: number, f: CoastFeature): CoastPart[] {
  const out: CoastPart[] = [];
  let n = 0;
  const r = (): number => hash01(seed, f.key, SALT_LOOK + n++);
  const put = (kind: CoastPartKind, u: number, lateral: number, rotation = 0, y = 0, scale = 1): void => {
    out.push({ kind, x: f.at + f.side * u, lateral, y, rotation: f.side > 0 ? rotation : FRONTED.has(kind) ? -rotation : Math.PI - rotation, scale });
  };
  const shore = SHORE_NEAR_M;
  if (f.kind === 'harbour') {
    // The quay by the shore with its shed to one side; the mole running out from it, turning along the
    // line behind the boats, its light at the far end over open sea.
    for (const u of [-26, -16, -6]) put('quay', u, shore - 2);
    put('net-shed', -24 + 2 * r(), shore - 4.6, 0, COAST_PART_SIZE.quay[2]);
    put('net-rack', -11 + 2 * r(), shore - 6.5, 0.12 * (r() - 0.5), COAST_PART_SIZE.quay[2]);
    for (let i = 0; i < 4; i++) put('mole', -29.4, shore + 9.5 + i * 10, Math.PI / 2);
    const far = shore + 9.5 + 36.7;
    const blocks = 5 + Math.floor(r() * 2);
    for (let i = 0; i < blocks; i++) put('mole', -26.2 + i * 10, far);
    put(r() < 0.6 ? 'light-red' : 'light-white', -26.2 + (blocks - 1) * 10 + 3.2, far, 0, COAST_PART_SIZE.mole[2]);
    // At rest behind it, bows the way each was left.
    const blue = r() < 0.5;
    put(blue ? 'boat-blue' : 'boat', 5 + 3 * r(), shore + 6 + 2 * r(), 0.16 * (r() - 0.5), 0, 1.12);
    put(blue ? 'boat' : 'boat-blue', 17 + 4 * r(), shore + 17 + 4 * r(), Math.PI + 0.4 * (r() - 0.5));
    if (r() < 0.6) put('boat', -9 + 5 * r(), shore + 25, 0.2 * (r() - 0.5));
    // Drawn up on the sand, away from the rest.
    put('skiff', 21 + 5 * r(), shore - 8 - 3 * r(), 0.5 + 0.5 * r(), 0.05);
    if (r() < 0.6) put('skiff', 30 + 3 * r(), shore - 13 - 3 * r(), 0.25 + 0.4 * r(), 0.05, 0.9);
  } else if (f.kind === 'breakwater') {
    const far = shore + 31;
    const from = -44 + 6 * r();
    const blocks = 6 + Math.floor(r() * 3);
    for (let i = 0; i < blocks; i++) put('breakwater', from + 5 + i * 10, far);
    const end = from + blocks * 10;
    put(r() < 0.5 ? 'light-red' : 'light-white', end - 2.4, far, 0, COAST_PART_SIZE.breakwater[2]);
    const block = (u: number, lateral: number, y: number, scale: number): void =>
      put(`tetrapod-${'abc'[Math.floor(r() * 3)]!}` as CoastPartKind, u, lateral, 2 * Math.PI * r(), y, scale);
    // Heaped about both its ends, two and three deep.
    for (const [u0, n] of [[from - 4.5, 6], [end - 7, 7]] as const) {
      for (let i = 0; i < n; i++) {
        block(u0 + i * 1.9 + r(), far - 3.4 + 0.8 * r(), -0.7 + 0.3 * r(), 1.05);
        if (i > 0 && i + 1 < n) block(u0 + i * 1.9 + 0.8 + r(), far - 2.4 + 1.4 * r(), 0.5 + 0.4 * r(), 1.05);
      }
    }
    // And a bank of them along the water's edge, before its open side.
    const bank = 12 + 6 * r();
    for (let u = bank; u < bank + 27; u += 2.35) {
      const t = (u - bank) / 27;
      block(u + 0.6 * r(), shore + 0.6 * r(), -0.25 + 0.15 * r(), 1);
      if (t > 0.08 && t < 0.9) block(u + 1 + 0.6 * r(), shore + 1.7 + 0.5 * r(), 0.75 + 0.25 * r(), 1);
      if (r() < 0.75) block(u + r(), shore + 3.2 + 0.6 * r(), -0.4 + 0.2 * r(), 1);
    }
  } else if (f.kind === 'islet') {
    const far = shore + 40;
    const size = 0.9 + 0.2 * r();
    put('crag', 7, far, 0.6 * (r() - 0.5), -0.2, size);
    put('crag', 7 + 13 * size, far + 4, 2.4 + r(), -0.2, 0.5 + 0.12 * r());
    // The gate on its ledge, clear of the rock against the sea; stones between it and the shore.
    put('rock', -12, far - 6, 0.2, -0.5, 1.45);
    put('rock', -8.6, far - 5, 1.9, -0.5, 1.2);
    put('sea-gate', -11.4, far - 6, 0.16, 1.1, 1.4);
    put('rock', -20 - 3 * r(), far - 2, 3 * r(), -0.5, 0.8);
    put('rock', 25 + 4 * r(), far - 9, 3 * r(), -0.6, 1.2);
    if (r() < 0.6) put('rock', -27 - 3 * r(), far + 6, 3 * r(), -0.4, 1.2);
  }
  return out;
}

/** A feature's pines, and the scrub at their feet (world m along the line). */
function pinesOf(seed: number, f: CoastFeature): Tree[] {
  const out: Tree[] = [];
  let n = 0x800;
  const r = (): number => hash01(seed, f.key, SALT_LOOK + n++);
  const { looks, crown: [slim, broad], ...belt } = COAST_FEATURE.pines;
  let look = Math.floor(r() * looks);
  const pine = (x: number, lateral: number, height: number, lean: 1 | -1, ground?: number): void => {
    // Never the one before it again.
    look = (look + 1 + Math.floor(r() * (looks - 1))) % looks;
    out.push({ kind: 'cedar', pine: look + 1, x, lateral, height, crown: height * (slim + (broad - slim) * r()), rotation: 0, lean, ...(ground === undefined ? {} : { ground }) });
  };
  const scrub = (x: number, lateral: number, height: number, ground?: number): void => {
    out.push({ kind: 'bush', under: true, x, lateral, height, crown: 0.78 * height, rotation: 0, ...(ground === undefined ? {} : { ground }) });
  };
  if (f.kind === 'pines') {
    // Along the wall in clumps, all bent one way by the sea's wind but for one now and then, with the sea between them and under their crowns.
    const { heightM: [low, tall], apartM, gapM, clump } = belt;
    const between = ([a, b]: readonly [number, number]): number => a + (b - a) * r();
    for (let x = f.at - f.half + 5; x < f.at + f.half - 5; ) {
      const count = Math.round(between(clump));
      for (let i = 0; i < count && x < f.at + f.half - 5; i++) {
        const height = low + (tall - low) * r();
        const lateral = Math.min(19.6 + 3.2 * r(), landReach(seed, x) - 0.2);
        pine(x, lateral, height, (r() < 0.2 ? -f.side : f.side) as 1 | -1);
        if (r() < 0.45) scrub(x + 1.6 * (r() - 0.5), lateral - 0.5, 0.7 + 0.7 * r());
        // Unevenly: now two side by side, now one gone from between.
        x += apartM[0] + (apartM[1] - apartM[0]) * r() ** 1.6;
      }
      x += between(gapM);
    }
  } else if (f.kind === 'islet') {
    const crag = layOut(seed, f)[0]!;
    const top = crag.y + COAST_PART_SIZE.crag[2] * crag.scale - 1.6;
    // One great pine leaning out over the gate, lesser ones behind it, and scrub at their feet.
    const way = f.side > 0 ? -1 : 1;
    pine(crag.x + way * 3.5, crag.lateral - 2, 11 + r(), way, top);
    pine(crag.x - way * 1.5, crag.lateral + 1, 8 + r(), way, top + 0.3);
    if (r() < 0.7) pine(crag.x - way * 5.5, crag.lateral, 6 + r(), f.side, top - 0.6);
    for (const u of [-6.5, -1, 3.8, 7]) {
      scrub(crag.x + u + r(), crag.lateral - 3.5 - r(), 1.8 + 1.2 * r(), top - 0.9 - 0.02 * u * u);
    }
  }
  return out;
}

const laid = memoBySegment(6, (seed, k) => segmentCoasts(seed, k).map((f) => ({ parts: layOut(seed, f), pines: pinesOf(seed, f) })));

/** The coasts' parts and pines whose middles lie in the chunk at `start`, chunk-local. */
export function generateCoastFeatures(seed: number, start: number, length: number): { coastParts: CoastPart[]; pines: Tree[] } {
  const coastParts: CoastPart[] = [];
  const pines: Tree[] = [];
  const own = <T extends { x: number }>(items: readonly T[], out: T[]): void => {
    for (const item of items) if (item.x >= start && item.x < start + length) out.push({ ...item, x: item.x - start });
  };
  // A feature of the segment before or after reaches no farther than its own coast.
  for (let k = segmentIndexAt(seed, start); k <= segmentIndexAt(seed, start + length); k++) {
    for (const l of laid(seed, k)) {
      own(l.parts, coastParts);
      own(l.pines, pines);
    }
  }
  return { coastParts, pines };
}

/** The harbour lights in a chunk, as lamps: where each hangs, what light it is, and when it comes on. */
export function harbourLights(chunk: { readonly middle: { readonly coastParts: readonly CoastPart[] } }): { x: number; lateral: number; height: number; red: boolean }[] {
  return chunk.middle.coastParts.filter((p) => p.kind === 'light-red' || p.kind === 'light-white').map((p) => ({ x: p.x, lateral: p.lateral, height: p.y + HARBOUR_LIGHT_M, red: p.kind === 'light-red' }));
}

export const coastPartFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.middle.coastParts) {
    const [hx, hz, height] = COAST_PART_SIZE[p.kind];
    const [cos, sin] = [Math.abs(Math.cos(p.rotation)), Math.abs(Math.sin(p.rotation))];
    const along = (hx * cos + hz * sin) * p.scale;
    const across = (hx * sin + hz * cos) * p.scale;
    out.push({ source: 'middle.coastParts', kind: p.kind, x0: p.x - along, x1: p.x + along, lateral0: p.lateral - across, lateral1: p.lateral + across, bottom: p.y, top: p.y + height * p.scale });
  }
};

export const pineFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.pines) {
    const foot = t.ground ?? 0;
    out.push({ source: 'middle.pines', kind: 'tree-pine', x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - t.crown, lateral1: t.lateral + t.crown, bottom: foot, top: foot + t.height });
  }
};
