import { FIREWORKS } from '../config';
import type { FireworkLight } from '../palette';
import { hash, hash01 } from '../sim/random';
import { stretchAt } from './biomes';
import { shoreLateral } from './coast';

/*
 * The fireworks of a summer night (#254): far off over the sea, or out behind a village, some place's festival, which
 * the train passes and nobody aboard remarks on. Pure in the seed, the place and the ride's time: the picture
 * (render/fireworks.ts) and the sound (audio/fireworks.ts) ask the same.
 */

const { cellM, share, lateralM, heightM, radiusM, low, beatS, round, quick, riseS } = FIREWORKS;
const SALT_SHOW = 0x25401;
const SALT_SHELL = 0x25402;

export interface FireworkShow {
  readonly cell: number;
  /** Where they are sent up from: the distance along the line, and out from it (m). */
  readonly x: number;
  readonly lateral: number;
  /** Whether over the sea, whose water has their light too. */
  readonly sea: boolean;
}

/** The show of one stretch of the line, if it has one. */
export function showIn(seed: number, cell: number): FireworkShow | null {
  if (hash01(seed, cell, SALT_SHOW) >= share) return null;
  // Clear of the stretch's ends, so that two shows are never in one window; the sea before a village, as the finer place.
  const spots = Array.from({ length: 12 }, (_, i) => (cell + 0.25 + (0.5 * i) / 11) * cellM);
  const from = hash(seed, cell, SALT_SHOW + 0x10) % spots.length;
  const order = [...spots.slice(from), ...spots.slice(0, from)];
  const atSea = order.find((x) => [-200, 0, 200].every((d) => shoreLateral(seed, x + d) !== null));
  const x = atSea ?? order.find((x) => stretchAt(seed, x).stretch.biome === 'village');
  if (x === undefined) return null;
  const [near, far] = lateralM[atSea === undefined ? 'village' : 'sea'];
  return { cell, x, lateral: near + (far - near) * hash01(seed, cell, SALT_SHOW + 0x20), sea: atSea !== undefined };
}

/** The show nearest along the line to a place on it, if there is any within `reach` (m). */
export function showNear(seed: number, distance: number, reach: number): FireworkShow | null {
  let nearest: FireworkShow | null = null;
  for (let cell = Math.floor((distance - reach) / cellM); cell * cellM < distance + reach; cell++) {
    const show = showIn(seed, cell);
    if (show && Math.abs(show.x - distance) < Math.min(reach, nearest ? Math.abs(nearest.x - distance) : Infinity)) nearest = show;
  }
  return nearest;
}

/**
 * How a shell opens: `peony`, a round of coloured stars; `chrysanthemum`, each star drawing its tail out from the middle, and
 * changing colour at the end; `willow`, gold that hangs and falls long; `ring`, one hoop.
 */
export type ShellKind = 'peony' | 'chrysanthemum' | 'willow' | 'ring';

/** Of each kind: its stars, how long they burn (s), how long their tails are (s of their way), how soon the air stops them (1/s), and how fast they sink then (m/s). */
export const SHELLS = {
  peony: { stars: 46, burnS: 1.9, tailS: 0.1, drag: 2.3, sink: 9 },
  chrysanthemum: { stars: 60, burnS: 2.3, tailS: 0.5, drag: 1.9, sink: 11 },
  willow: { stars: 48, burnS: 4.4, tailS: 1.1, drag: 1.5, sink: 21 },
  ring: { stars: 26, burnS: 1.8, tailS: 0.12, drag: 2.2, sink: 9 },
} as const satisfies Record<ShellKind, { stars: number; burnS: number; tailS: number; drag: number; sink: number }>;
export const LONGEST_BURN_S = Math.max(...Object.values(SHELLS).map(({ burnS }) => burnS));

export interface Shell {
  readonly kind: ShellKind;
  /** When it opens (s of the ride's time). */
  readonly at: number;
  /** Where: along the line from the show's place, and how high (m); and how wide it opens. */
  readonly x: number;
  readonly height: number;
  readonly radius: number;
  /** How many of its kind's stars it has (0–1): a small shell fewer. */
  readonly full: number;
  readonly light: FireworkLight;
  /** What its stars turn to towards their end. */
  readonly turnsTo: FireworkLight;
  /** Which way round it is, and its own number (0–1) for what else differs. */
  readonly turned: number;
}

const COLOURS: readonly FireworkLight[] = ['red', 'green', 'blue', 'violet', 'white'];
const between = ([a, b]: readonly [number, number], t: number): number => a + (b - a) * t;

/** The shells of the show's `n`-th volley, counted from the ride's start (and before it). `calm`: one at a time, none of the quick ones. */
export function volley(seed: number, show: FireworkShow, n: number, calm = false): Shell[] {
  const own = hash(seed, show.cell, SALT_SHELL);
  const step = ((n % round) + round) % round;
  const r = (i: number): number => hash01(own, n, i);
  if (step >= round - 2) return [];
  const isQuick = step >= round - 2 - quick;
  if (calm && (isQuick || n % 2 !== 0)) return [];
  const count = calm ? 1 : isQuick ? 3 : r(0) < 0.14 ? 0 : r(0) > 0.72 ? 2 : 1;
  return Array.from({ length: count }, (_, i) => {
    const q = (k: number): number => r(10 * (i + 1) + k);
    const kind: ShellKind = isQuick ? (q(0) < 0.7 ? 'peony' : 'ring') : q(0) < 0.42 ? 'chrysanthemum' : q(0) < 0.72 ? 'peony' : q(0) < 0.9 ? 'willow' : 'ring';
    const colour = COLOURS[Math.floor(q(1) * COLOURS.length)]!;
    const size = isQuick ? low : { heightM, radiusM };
    const light = kind === 'willow' || (kind === 'chrysanthemum' && q(2) < 0.75) ? 'gold' : colour;
    return {
      kind,
      at: n * beatS + (isQuick ? (i * beatS) / count : i * 0.5) + 0.35 * q(3),
      x: (isQuick ? 190 : 150) * (q(4) - 0.5) + (count > 1 && !isQuick ? (i - 0.5) * 190 : 0),
      height: between(size.heightM, q(5)),
      radius: between(size.radiusM, q(6)) * (kind === 'willow' ? 1.12 : kind === 'ring' ? 0.8 : 1),
      full: isQuick ? 0.6 : 1,
      light,
      turnsTo: kind === 'willow' ? 'ember' : light === 'gold' ? colour : light,
      turned: q(7),
    };
  });
}

/** The volleys any of whose shells may be on their way up or burning at a time (s): first and last. */
export function volleysAt(time: number): [number, number] {
  return [Math.floor((time - LONGEST_BURN_S) / beatS) - 1, Math.floor((time + riseS) / beatS)];
}

/** How far the stars show, and the fireworks before them, by the palette's `stars`: none before the dusk is over, nor under a closed sky. */
export function shownUnder(stars: number): number {
  const [from, to] = FIREWORKS.stars;
  const t = Math.min(Math.max((stars - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
}
