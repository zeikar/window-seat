import { GREAT_TREE, STATION_DOORS_BLOCK } from '../config';
import { createRandom, hash, hash01, type Random } from '../sim/random';
import { TREE_BUILDS, type TreeBuild } from './greatTree';
import { doorSide } from './line';
import { memoBySegment } from './memo';

/*
 * What each station looks like (#195): its make, and the paints and fittings that go with it. Pure, by the
 * seed and the station's number. A make is what the platform is at a glance: what shelters it and what stands
 * along its back. Beside the train there are six, across a passing loop three.
 *
 * The makes are dealt out ten stations at a time (two blocks of doorSide's, so six with the platform beside
 * the train and four across the loop): all six of the one and all three of the other, in an order that never
 * puts two of a family next to one another, nor (where there is a way) the same make two stations on. An even ten is dealt alone and
 * an odd one so that it goes with the tens on either side of it, so a station's make needs no more than those.
 */

/** Beside the train: open to the sky; a small wooden shelter; a roof over the platform; a station house behind it; an old brick-edged one; an old goods wagon to wait in. */
export const NEAR_MAKES = ['roof', 'bare', 'shelter', 'house', 'old', 'wagon'] as const;
/** Across a passing loop: a boarded waiting hut; a shelter of concrete; none, and a row of flowers. */
export const FAR_MAKES = ['hut', 'block', 'garden'] as const;
export type StationMake = (typeof NEAR_MAKES)[number] | (typeof FAR_MAKES)[number];

/** Makes that read much alike share a family, and never stand next to one another. */
export const MAKE_FAMILY: Readonly<Record<StationMake, string>> = {
  roof: 'roof',
  bare: 'open',
  garden: 'open',
  old: 'old',
  shelter: 'hut',
  hut: 'hut',
  house: 'house',
  wagon: 'wagon',
  block: 'block',
};

/** The paint of a station's posts, frames and railings. */
export const FRAME_PAINTS = ['cream', 'green', 'blue', 'brown'] as const;
export type FramePaint = (typeof FRAME_PAINTS)[number];
/** What the deck is laid with behind the paving along its edge. */
export type DeckKind = 'slabs' | 'asphalt' | 'earth';
/** What runs along the platform's back. */
export type BackKind = 'rails' | 'pickets' | 'hedge' | 'brick';
export const BENCH_KINDS = ['slats', 'seats', 'plank'] as const;
export type BenchKind = (typeof BENCH_KINDS)[number];
export const SEAT_PAINTS = ['blue', 'orange', 'green'] as const;
/** The makes of vending machine, by their colour (render/fronts/machines.ts). */
export const MACHINE_PAINTS = ['blue', 'red', 'green'] as const;
/** The stripe across the name boards. */
export const BOARD_STRIPES = ['green', 'blue', 'red'] as const;
export type BoardStripe = (typeof BOARD_STRIPES)[number];
/** What grows in a bed along the back. */
export const BED_FLOWERS = ['mixed', 'sunflowers', 'hydrangeas'] as const;
export const CAT_COATS = ['ginger', 'black', 'white', 'grey'] as const;

export interface StationLook {
  readonly make: StationMake;
  /** Whether a roof stands over the platform before the window at the stop: the makes without one leave it to the rain. */
  readonly roofed: boolean;
  /** Which way round it is laid out: as measured in config.ts (1), or its mirror image along the line (−1). */
  readonly side: 1 | -1;
  readonly frame: FramePaint;
  /** The roof over the platform: rusty sheets, or boards. */
  readonly ceiling: 'sheets' | 'boards';
  readonly deck: DeckKind;
  readonly back: BackKind;
  readonly bench: BenchKind;
  readonly seat: (typeof SEAT_PAINTS)[number];
  /** The vending machine, or none. */
  readonly machine: (typeof MACHINE_PAINTS)[number] | null;
  readonly notice: boolean;
  readonly planter: boolean;
  readonly flowers: (typeof BED_FLOWERS)[number];
  /** A station house's roof: tiles, or painted tin. */
  readonly roofing: 'tiles' | 'tin';
  readonly stripe: BoardStripe;
  /** The cat on the bench, now and then. */
  readonly cat: (typeof CAT_COATS)[number] | null;
  /** Whether there is a forecourt behind the fence (world/forecourt.ts). */
  readonly forecourt: boolean;
  /** Whether a great old tree stands behind it (world/greatTree.ts). */
  readonly tree: boolean;
  /** How long it has stood as it is (#300): kept neat, lived with, or asleep, with grass in its joints and rust on its posts. */
  readonly age: 0 | 1 | 2;
  /** The paint of an old station's bench: a blue the sun has faded, or worn off to the wood. */
  readonly benchPaint: 'blue' | 'none';
  /** Pots of flowers set out by someone, and whether morning glories climb from them. */
  readonly pots: boolean;
  readonly climber: boolean;
  /** A round clock, under a shelter that has a wall for it. */
  readonly clock: boolean;
  /** Whether the ground rises behind its great tree, with a stone stair up it, where the land has room (world/knoll.ts). */
  readonly slope: boolean;
}

/** Stations dealt at a time, and the salts of the deal, of what goes with a make, of the great trees and of what age brings: such that seed 7's stations 0 and 1 are the ones the reference views were drawn with. */
const DEAL = 2 * STATION_DOORS_BLOCK;
const SALT_DEAL = 0x5e07;
const SALT_LOOK = 0xfd740;
const SALT_TREE = 0x74940;
const SALT_AGE = 0xa6e00;
const SALT_BUILD = 0xb1d00;

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** `items`, shuffled. */
function shuffled<T>(items: readonly T[], rng: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const alike = (a: StationMake | undefined, b: StationMake | undefined): boolean => a !== undefined && b !== undefined && MAKE_FAMILY[a] === MAKE_FAMILY[b];

/** Deal ten stations from number `10 · deal` on, between the makes just before them and just after (none for an even deal). */
function dealt(seed: number, deal: number, before: readonly StationMake[], after: readonly StationMake[]): StationMake[] {
  const rng = createRandom(hash(seed, deal, SALT_DEAL));
  const first = deal * DEAL;
  const near = shuffled(NEAR_MAKES, rng);
  // All three across the loop, and one of them again: whichever comes first that has an order.
  const hands = shuffled(FAR_MAKES, rng).map((again) => shuffled([...FAR_MAKES, again], rng));
  const row: (StationMake | undefined)[] = [...before, ...Array<undefined>(DEAL), ...after];
  const from = before.length;
  const fits = (at: number, make: StationMake, apart: boolean): boolean =>
    !alike(row[at - 1], make) && !alike(row[at + 1], make) && !(apart && (row[at - 2] === make || row[at + 2] === make));
  // Fill the row in order, taking back what leaves no way on.
  const fill = (at: number, far: StationMake[], apart: boolean): boolean => {
    if (at === from + DEAL) return true;
    const hand: StationMake[] = doorSide(seed, first + at - from) === 'left' ? far : near;
    for (let i = 0; i < hand.length; i++) {
      const make = hand[i]!;
      if (!fits(at, make, apart)) continue;
      hand.splice(i, 1);
      row[at] = make;
      if (fill(at + 1, far, apart)) return true;
      row[at] = undefined;
      hand.splice(i, 0, make);
    }
    return false;
  };
  // Now and then no order keeps a make from coming back two stations on; then only its neighbours count.
  if (![true, false].some((apart) => hands.some((far) => fill(from, far, apart)))) throw new Error(`no order of station makes for deal ${deal} of seed ${seed}`);
  return row.slice(from, from + DEAL) as StationMake[];
}

/** The make of station `k` (its segment's number). */
export function stationMake(seed: number, k: number): StationMake {
  const deal = Math.floor(k / DEAL);
  const at = k - deal * DEAL;
  if (mod(deal, 2) === 0) return dealt(seed, deal, [], [])[at]!;
  return dealt(seed, deal, dealt(seed, deal - 1, [], []).slice(-2), dealt(seed, deal + 1, [], []).slice(0, 2))[at]!;
}

const pick = <T>(of: readonly T[], roll: number): T => of[Math.min(Math.floor(roll * of.length), of.length - 1)]!;

/** What a make may be fitted with: the choices its rolls are over, and how likely what it may go without is. (Beyond a platform across a loop a forecourt would lie out of sight.) */
interface Fit {
  readonly frame: readonly FramePaint[];
  readonly deck: readonly DeckKind[];
  readonly back: readonly BackKind[];
  readonly bench: readonly BenchKind[];
  readonly machine: number;
  readonly notice: number;
  readonly planter: number;
  readonly forecourt: number;
}
const FITS: Readonly<Record<StationMake, Fit>> = {
  roof: { frame: ['cream', 'green', 'blue'], deck: ['slabs'], back: ['rails'], bench: ['slats', 'seats'], machine: 0.85, notice: 0.85, planter: 0.7, forecourt: 0.4 },
  bare: { frame: ['cream', 'blue', 'green'], deck: ['asphalt', 'slabs'], back: ['rails', 'pickets'], bench: ['seats', 'plank'], machine: 0, notice: 0.35, planter: 0.5, forecourt: 0.6 },
  shelter: { frame: FRAME_PAINTS, deck: ['asphalt', 'slabs'], back: ['pickets', 'hedge', 'rails'], bench: ['plank'], machine: 0.5, notice: 0.3, planter: 0.7, forecourt: 0.6 },
  house: { frame: ['brown'], deck: ['slabs', 'asphalt'], back: ['rails', 'pickets'], bench: ['slats', 'plank'], machine: 0.6, notice: 1, planter: 0.8, forecourt: 0.3 },
  old: { frame: ['brown'], deck: ['earth'], back: ['brick', 'hedge'], bench: ['plank', 'slats'], machine: 0, notice: 0.4, planter: 0, forecourt: 0.5 },
  wagon: { frame: ['cream', 'blue', 'green'], deck: ['asphalt', 'earth'], back: ['pickets', 'rails'], bench: ['seats', 'plank'], machine: 0.5, notice: 0.4, planter: 0.6, forecourt: 0.6 },
  hut: { frame: ['cream'], deck: ['slabs'], back: ['rails'], bench: ['slats', 'seats'], machine: 1, notice: 1, planter: 1, forecourt: 0 },
  block: { frame: ['blue', 'green'], deck: ['slabs', 'asphalt'], back: ['rails', 'pickets'], bench: ['seats'], machine: 0.6, notice: 0.7, planter: 0.6, forecourt: 0 },
  garden: { frame: ['brown', 'cream', 'green'], deck: ['asphalt', 'earth'], back: ['brick'], bench: ['plank', 'slats'], machine: 0.3, notice: 0.4, planter: 0, forecourt: 0 },
};
/** How old a make looks at the least, and the share of its stations that look a step older. A great tree adds one, too. */
const AGES: Readonly<Record<StationMake, readonly [from: 0 | 1 | 2, older: number]>> = {
  roof: [0, 0.3],
  hut: [0, 0.35],
  block: [0, 0.5],
  bare: [1, 0.4],
  house: [1, 0.35],
  garden: [1, 0.35],
  shelter: [1, 0.55],
  wagon: [1, 0.6],
  old: [2, 0],
};
/** The makes with pots by a place to sit, how many of them (none at a kept one), and the share of those from which something climbs; a bed of flowers leaves it no room. */
const POTTED: Readonly<Partial<Record<StationMake, readonly [pots: number, climber: number]>>> = {
  shelter: [0.85, 0.75],
  house: [0.8, 0.7],
  old: [0.8, 0.6],
  wagon: [0.75, 0.6],
  bare: [0.7, 0.7],
  block: [0.6, 0.6],
  garden: [0.7, 0],
};
const CLOCKED: Readonly<Partial<Record<StationMake, number>>> = { shelter: 0.6, block: 0.6 };
/** The makes whose notice board stands where their great tree's trunk is. */
const NOTICES_BEFORE_TREE: ReadonlySet<StationMake> = new Set<StationMake>(['hut', 'bare', 'old']);
/** Share of the great trees with a rise behind them, before the land has its say. */
const SLOPE_SHARE = 0.75;

/** Share of the stations with a cat, where there is a bench before the window for it. */
const CAT_SHARE = 0.16;

/** Whether a great tree falls to station `k`: of a run of those that rolled one, every other, so that it is never at two running. */
function treeFalls(seed: number, k: number): boolean {
  let run = 0;
  while (hash01(seed, k - run, SALT_TREE) < GREAT_TREE.roll) run++;
  return run % 2 === 1;
}

/** Whether a great tree stands at station `k`: not under a whole roof, over which no more than its top would show. */
const hasTree = (seed: number, k: number): boolean => treeFalls(seed, k) && stationMake(seed, k) !== 'roof';
/** The next station with a great tree from `k` on, the way `step` goes. */
function nextTree(seed: number, k: number, step: 1 | -1): number {
  let at = k + step;
  while (!hasTree(seed, at)) at += step;
  return at;
}
const buildRoll = (seed: number, k: number): number => hash01(seed, k, SALT_BUILD);
/**
 * The build of station `k`'s great tree, never that of the one before it or after: of two neighbours the one that rolled higher has its
 * pick, and the other takes one of those left. So a question goes no further than up a slope of rolls.
 */
export const treeBuild = memoBySegment(16, (seed: number, k: number): TreeBuild => {
  const roll = buildRoll(seed, k);
  const taken = ([-1, 1] as const).map((step) => nextTree(seed, k, step)).filter((n) => buildRoll(seed, n) > roll).map((n) => treeBuild(seed, n));
  return pick(TREE_BUILDS.filter((b) => !taken.includes(b)), hash01(seed, k, SALT_BUILD + 1));
});

/** The look of station `k` (its segment's number). Pure. */
export function stationLook(seed: number, k: number): StationLook {
  const make = stationMake(seed, k);
  const roll = (n: number): number => hash01(seed, k, SALT_LOOK + n);
  const fit = FITS[make];
  const tree = make !== 'roof' && treeFalls(seed, k);
  const old = (n: number): number => hash01(seed, k, SALT_AGE + n);
  const [from, older] = AGES[make];
  const age = Math.min(from + (old(0) < older ? 1 : 0) + (tree ? 1 : 0), 2) as StationLook['age'];
  const [potted, climbs] = (age > 0 && POTTED[make]) || [0, 0];
  const pots = old(2) < potted;
  return {
    make,
    roofed: make === 'roof',
    // A hut stands on either side by its own look (world/stations.ts, hutLook).
    side: make === 'hut' || roll(0) < 0.5 ? 1 : -1,
    frame: pick(fit.frame, roll(1)),
    ceiling: roll(2) < 0.5 ? 'sheets' : 'boards',
    deck: pick(fit.deck, roll(3)),
    back: pick(fit.back, roll(4)),
    bench: pick(fit.bench, roll(5)),
    seat: pick(SEAT_PAINTS, roll(6)),
    // Its trunk, its roots and the foot of a stair are left open: a machine would stand before them.
    machine: !tree && roll(7) < fit.machine ? pick(MACHINE_PAINTS, roll(8)) : null,
    notice: roll(9) < fit.notice && !(tree && NOTICES_BEFORE_TREE.has(make)),
    planter: roll(10) < fit.planter,
    flowers: pick(BED_FLOWERS, roll(15)),
    roofing: roll(16) < 0.6 ? 'tiles' : 'tin',
    stripe: pick(BOARD_STRIPES, roll(11)),
    cat: roll(12) < CAT_SHARE ? pick(CAT_COATS, roll(13)) : null,
    forecourt: roll(14) < fit.forecourt,
    tree,
    age,
    benchPaint: old(1) < 0.65 ? 'blue' : 'none',
    pots,
    climber: pots && old(3) < climbs,
    clock: old(4) < (CLOCKED[make] ?? 0),
    slope: tree && old(5) < SLOPE_SHARE,
  };
}
