import { BIRDS, POLE_SPACING, RICE, WIRE_SAG_RATIO } from '../config';
import { hash01 } from '../sim/random';
import { biomeWeights } from './biomes';
import { paddyShade, standingPolePosition, wirePoint, wireRunEnd } from './generate';
import { generateLandUse, type LandParcel } from './landuse';
import { featuresIn } from './line';
import { catenaryDrop, nextKeptPole, poleKept } from './wires';
import { trackRise } from './rise';

/*
 * The birds (#198): what of them is where along the line, and where each is at a moment. Pure functions
 * of (seed, world position, ride time), no Three.js; the hour's part, which of them are out, is
 * BIRDS.hours.
 *
 * A sighting is one group in a cell of the line: egrets standing in a flooded paddy, crows on a span
 * of the wires, a kite circling far up, swallows low over the fields, or at dusk a loose flight of crows
 * going home. Whatever flies goes round or over one place, so that it is there whenever the train
 * comes by, and its way is a closed one: no bird appears or vanishes in the open.
 */

export const SIGHTING_KINDS = ['egrets', 'perched', 'kite', 'swallows', 'homing'] as const;
export type SightingKind = (typeof SIGHTING_KINDS)[number];
export type Species = 'egret' | 'crow' | 'kite' | 'swallow';

export interface Bird {
  readonly species: Species;
  /** Which of its species' standing poses it holds. */
  readonly pose: number;
  /** Where it stands, or the middle of its way: the world distance, lateral and height (m). */
  readonly x: number;
  readonly lateral: number;
  readonly y: number;
  /** The way it faces along the ground (rad): 0 along the line, a quarter turn straight out from it. */
  readonly heading: number;
  /** Its own numbers (0–1), for the time of its way and of its wings. */
  readonly phase: number;
  readonly own: number;
}

export interface Sighting {
  readonly kind: SightingKind;
  /** Its middle (world m), how far to either side its birds come, and how far out the farthest is. */
  readonly at: number;
  readonly reach: number;
  readonly lateral: number;
  /** The numbers of its way: a kite's or the swallows' radius and time, which way round. */
  readonly radius: number;
  readonly period: number;
  readonly turn: 1 | -1;
  /** How little it minds the rain (0–1), the least the hardiest. */
  readonly hardy: number;
  /** For crows on a wire: the pole their span starts from, and the wire. */
  readonly pole: number;
  readonly wire: number;
  readonly birds: readonly Bird[];
}

const SALT = 0x6489a01;

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;
type Roll = (n: number) => number;
type Spec = Omit<Sighting, 'kind' | 'birds' | 'radius' | 'period' | 'turn' | 'hardy' | 'pole' | 'wire'> & Partial<Sighting> & { birds: Bird[] };

/** Whether a stretch of the line is open country, with nothing of the line's own on it that hides or bars the birds. */
function open(seed: number, from: number, to: number): boolean {
  if (featuresIn(seed, from, to).some((f) => f.kind === 'station' || f.kind === 'tunnel')) return false;
  const { forest, mountain } = biomeWeights(seed, (from + to) / 2);
  return forest + mountain < 0.4;
}

/** The flooded paddies of [from, to), those still open or just planted, that begin nearer than `lateral`; along the line from `from`. */
function flooded(seed: number, from: number, to: number, lateral: number): LandParcel[] {
  return generateLandUse(seed, from, to).parcels.filter((p) => {
    if (p.kind !== 'paddy' || p.x1 - p.x0 < 12 || p.lateral0 > lateral) return false;
    const stage = paddyShade(seed, p, from) * RICE.stages;
    return stage - Math.floor(stage) < RICE.openShare + 0.7 * RICE.youngShare;
  });
}

function egrets(seed: number, at: number, r: Roll): Spec | null {
  const { lateralM, edgeM, most } = BIRDS.egrets;
  const from = at - 100;
  const fields = flooded(seed, from, at + 100, lateralM[1] - 8);
  const field = fields[Math.floor(r(0) * fields.length)];
  if (!field) return null;
  const x0 = field.x0 + edgeM;
  const x1 = field.x1 - edgeM;
  const l0 = Math.max(field.lateral0 + edgeM, lateralM[0]);
  const l1 = Math.min(field.lateral1 - edgeM, lateralM[1]);
  if (l1 - l0 < 2 || x1 - x0 < 8) return null;
  const count = 1 + Math.floor(r(1) ** 1.4 * most);
  const middle = between([x0, x1], 0.2 + 0.6 * r(2));
  const deep = between([l0, l1], 0.5 * r(3));
  const birds = Array.from({ length: count }, (_, i): Bird => ({
    species: 'egret',
    // The first stands tall; the others as it takes them.
    pose: i === 0 && count > 1 ? 0 : Math.floor(r(8 + i * 6) * 3),
    x: from + Math.min(Math.max(middle + (i === 0 ? 0 : (i % 2 ? 1 : -1) * (2.2 + 4 * r(9 + i * 6))), x0), x1),
    lateral: Math.min(Math.max(deep + (i === 0 ? 0 : 6 * r(10 + i * 6) - 1), l0), l1),
    y: 0,
    // Side on or nearly, as one paints it.
    heading: (r(11 + i * 6) < 0.5 ? 0 : Math.PI) + 0.9 * (r(12 + i * 6) - 0.5),
    phase: r(13 + i * 6),
    own: r(14 + i * 6),
  }));
  const xs = birds.map((b) => b.x);
  return { at: (Math.min(...xs) + Math.max(...xs)) / 2, reach: (Math.max(...xs) - Math.min(...xs)) / 2 + 1, lateral: l1, birds };
}

function perched(seed: number, at: number, r: Roll): Spec | null {
  // Against the sky, not lost before a wood.
  if (biomeWeights(seed, at).forest > 0.3) return null;
  const pole = Math.round(at / POLE_SPACING);
  const p = standingPolePosition(seed, pole);
  const q = p === null ? null : wireRunEnd(seed, p, pole + 1);
  if (p === null || q === null || q - p < 30) return null;
  const { wires, apartM, most } = BIRDS.perched;
  const wire = wires[Math.floor(r(0) * wires.length)]!;
  const { lateral } = wirePoint(0, wire);
  const count = 2 + Math.floor(r(1) * (most - 1));
  const birds: Bird[] = [];
  let x = p + (q - p) * (0.14 + 0.4 * r(2));
  for (let i = 0; i < count && x < q - 3; i++) {
    birds.push({ species: 'crow', pose: Math.floor(r(8 + i * 8) * 2), x, lateral, y: 0, heading: (r(9 + i * 8) < 0.4 ? -1 : 1) * (Math.PI / 2 + (r(10 + i * 8) < 0.5 ? -1 : 1) * (0.35 + 0.8 * r(15 + i * 8))), phase: r(11 + i * 8), own: r(12 + i * 8) });
    // Close together, but for one now and then that keeps its distance.
    x += between(apartM, r(13 + i * 8) ** 2) + (r(14 + i * 8) < 0.2 ? 3 : 0);
  }
  return { at: (birds[0]!.x + birds.at(-1)!.x) / 2, reach: (birds.at(-1)!.x - birds[0]!.x) / 2 + 1, lateral, pole, wire, birds };
}

function kite(seed: number, at: number, r: Roll): Spec | null {
  if (!open(seed, at - 90, at + 90)) return null;
  const { lateralM, heightM, radiusM, roundS } = BIRDS.kite;
  const lateral = between(lateralM, r(0));
  const radius = between(radiusM, r(2));
  const bird: Bird = { species: 'kite', pose: 0, x: at, lateral, y: between(heightM, r(1)), heading: 0, phase: r(4), own: r(5) };
  return { at, reach: radius + 2, lateral: lateral + radius, radius, period: between(roundS, r(3)), birds: [bird] };
}

function swallows(seed: number, at: number, r: Roll): Spec | null {
  if (!open(seed, at - 45, at + 45)) return null;
  const { lateralM, shoreLateralM, heightM, alongM, outM, loopS, flock } = BIRDS.swallows;
  // Over water: the sea's edge, or a flooded field under most of their way.
  const shore = biomeWeights(seed, at).coast > 0.95;
  const lateral = between(shore ? shoreLateralM : lateralM, r(0));
  if (!shore && !flooded(seed, at - 20, at + 20, lateral).some((p) => p.lateral1 > lateral && p.x0 < 18 && p.x1 > 22)) return null;
  const birds = Array.from({ length: Math.round(between(flock, r(1))) }, (_, i): Bird => ({
    species: 'swallow', pose: 0, x: at + 5 * (r(8 + i * 5) - 0.5), lateral: lateral + 3 * (r(9 + i * 5) - 0.5), y: between(heightM, 0.5 * r(10 + i * 5)), heading: 0, phase: r(11 + i * 5), own: r(12 + i * 5),
  }));
  return { at, reach: alongM + 4, lateral: lateral + outM + 2, radius: alongM, period: between(loopS, r(2)), birds };
}

function homing(seed: number, at: number, r: Roll): Spec | null {
  if (!open(seed, at - 160, at + 160)) return null;
  const { lateralM, heightM, wayM, speed, flock } = BIRDS.homing;
  const lateral = between(lateralM, r(0));
  const height = between(heightM, r(1));
  const count = Math.round(between(flock, r(2)));
  const phase = r(3);
  // A loose, uneven line of them, the later ones farther back, no two level; and stragglers half a way
  // behind, so that some are over the place whenever the train comes by.
  const birds = Array.from({ length: count + Math.ceil(count / 2) }, (_, i): Bird => {
    const late = i >= count;
    const k = late ? i - count : i;
    return { species: 'crow', pose: 0, x: at - (k * 3.4 + 5 * r(8 + i * 5)), lateral: lateral + 9 * (r(9 + i * 5) - 0.5) + 0.8 * k, y: height + 3.6 * (r(10 + i * 5) - 0.5), heading: 0, phase: phase + (late ? 0.5 : 0), own: r(12 + i * 5) };
  });
  return { at, reach: wayM / 2 + count * 5, lateral: lateral + 20, period: wayM / speed, radius: wayM, birds };
}

const MAKERS: Readonly<Record<SightingKind, (seed: number, at: number, r: Roll) => Spec | null>> = { egrets, perched, kite, swallows, homing };

/** What lives in cell `cell` of the line: by day at most one sighting, and at dusk at most one flight home. */
export function sightingsOf(seed: number, cell: number): Sighting[] {
  const out: Sighting[] = [];
  const roll = (n: number): number => hash01(seed, cell, SALT + n);
  const make = (kind: SightingKind, base: number): boolean => {
    // A few places in the cell, till one has room for it.
    for (let t = 0; t < 7; t++) {
      const r: Roll = (n) => roll(base + 0x100 * (t + 1) + n);
      const at = (cell + 0.15 + 0.7 * r(0x80)) * BIRDS.cellM;
      const spec = MAKERS[kind](seed, at, r);
      if (!spec) continue;
      out.push({ radius: 0, period: 1, pole: 0, wire: 0, ...spec, kind, turn: r(0x81) < 0.5 ? 1 : -1, hardy: r(0x82) });
      return true;
    }
    return false;
  };
  if (roll(0) < BIRDS.dayShare) {
    let x = roll(1);
    let kind: SightingKind = 'perched';
    for (const [k, odds] of Object.entries(BIRDS.odds) as [SightingKind, number][]) {
      kind = k;
      if ((x -= odds) < 0) break;
    }
    // Where there is no water for the egrets or the swallows, it may be a kite over the land, or crows.
    if (!make(kind, 0x1000) && roll(2) < 0.25) make(roll(2) < 0.12 ? 'kite' : 'perched', 0x2000);
  }
  if (roll(3) < BIRDS.duskShare) make('homing', 0x3000);
  return out;
}

/** Whether a sighting is out at an hour, by its lampsOn, and in the rain (0–1): the flyers take shelter from it, and most of the rest. */
export function isOut(s: Sighting, lampsOn: number, rain = 0): boolean {
  const [from, to] = BIRDS.hours[s.kind];
  if (!(lampsOn > from && lampsOn <= to)) return false;
  return rain <= BIRDS.shelter.rain || ((s.kind === 'egrets' || s.kind === 'perched') && s.hardy < BIRDS.shelter.share);
}

/** Where a bird is and how it holds itself. */
export interface BirdState {
  /** World distance, lateral, height (m). */
  x: number;
  lateral: number;
  y: number;
  heading: number;
  /** Nose up, and the wing on its right down (rad). */
  pitch: number;
  roll: number;
  /** Its wings: how hard they beat (0: held out, gliding), and where in a beat they are (rad). */
  beat: number;
  stroke: number;
  /** Its size as a share of its whole one: 0 at the ends of its way. */
  size: number;
}

export function birdState(): BirdState {
  return { x: 0, lateral: 0, y: 0, heading: 0, pitch: 0, roll: 0, beat: 0, stroke: 0, size: 1 };
}

const TAU = Math.PI * 2;
const fract = (x: number): number => x - Math.floor(x);
const ease = (x: number): number => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * (3 - 2 * t);
};
/** 1 for the first `share` of every `period`, with soft ends. */
const spell = (t: number, period: number, share: number): number => {
  const f = fract(t / period);
  return ease(f / 0.06) * ease((share - f) / 0.06);
};

/**
 * Where a sighting's bird is at `time` (ride seconds), into `out`; allocates nothing. Under `still`
 * (reduced motion) nothing beats its wings: what flies glides on along its way, what stands is still.
 */
export function placeBird(s: Sighting, b: Bird, time: number, still: boolean, out: BirdState): BirdState {
  out.x = b.x;
  out.lateral = b.lateral;
  out.y = b.y;
  out.heading = b.heading;
  out.pitch = out.roll = out.beat = out.stroke = 0;
  out.size = 1;
  const t = time + b.phase * 97;
  if (s.kind === 'perched') {
    // A bow now and then, as they call.
    if (!still) out.pitch = -0.38 * spell(t, 5 + 6 * b.own, 0.13);
  } else if (s.kind === 'kite') {
    const a = s.turn * TAU * (time / s.period + b.phase);
    out.x += s.radius * Math.cos(a);
    out.lateral += s.radius * Math.sin(a);
    out.y += 0.8 * Math.sin(a * 0.5 + 1);
    out.heading = a + (s.turn * Math.PI) / 2;
    // It leans into its circle: right wing down round to the right, which is towards the line's far side.
    out.roll = -s.turn * BIRDS.kite.bank;
    if (!still) {
      out.beat = 0.55 * spell(t, 11, 0.14);
      out.stroke = t * 2.4 * TAU;
    }
  } else if (s.kind === 'swallows') {
    const w = (s.turn * TAU) / s.period;
    const a = w * time + TAU * b.phase;
    const own = TAU * b.own;
    const { outM, heightM } = BIRDS.swallows;
    // A slanting figure of eight, dipping where it runs fastest.
    out.x += s.radius * Math.sin(a);
    out.lateral += outM * Math.sin(2 * a + 0.6);
    const rise = (heightM[1] - heightM[0]) * 0.32;
    out.y = Math.max(out.y + rise * (1 + Math.sin(3 * a + own)), heightM[0]);
    const vx = s.radius * w * Math.cos(a);
    const vl = 2 * outM * w * Math.cos(2 * a + 0.6);
    const vy = 3 * rise * w * Math.cos(3 * a + own);
    const v = Math.hypot(vx, vl);
    out.heading = Math.atan2(vl, vx);
    out.pitch = Math.atan2(vy, v);
    // Its lean, by how fast its way turns.
    const ax = -s.radius * w * w * Math.sin(a);
    const al = -4 * outM * w * w * Math.sin(2 * a + 0.6);
    out.roll = -Math.atan((vx * al - vl * ax) / Math.max(v, 3) / 9.8);
    if (!still) {
      out.beat = spell(t, 1.7 + 0.6 * b.own, 0.55);
      out.stroke = t * 6.5 * TAU;
    }
  } else if (s.kind === 'homing') {
    const way = fract(time / s.period + b.phase);
    out.x += s.turn * (way - 0.5) * s.radius;
    out.lateral += 14 * (way - 0.5);
    out.y += 0.5 * Math.sin(t * 0.9 + 9 * b.own) + 3 * (way - 0.5);
    out.heading = s.turn > 0 ? 0.05 : Math.PI - 0.05;
    // They come out of the distance and go into it.
    out.size = ease(way / 0.07) * ease((1 - way) / 0.07);
    out.roll = 0.1 * Math.sin(t * 0.7 + 5 * b.own);
    if (!still) {
      out.beat = 0.35 + 0.65 * (1 - spell(t + 13 * b.own, 5 + 3 * b.own, 0.25));
      out.stroke = t * (2.3 + 0.5 * b.own) * TAU;
    }
  }
  return out;
}

/** How high a wire hangs at a world distance, at a pole density, from the span that starts at pole `pole` or the last one kept before it; null where none does. */
export function wireHeightAt(seed: number, pole: number, wire: number, x: number, density: number): number | null {
  let k = pole;
  while (!poleKept(k, density)) k--;
  const p = standingPolePosition(seed, k);
  const q = p === null ? null : wireRunEnd(seed, p, nextKeptPole(k, density));
  if (p === null || q === null || x < p || x > q) return null;
  const t = (x - p) / (q - p);
  return wirePoint(0, wire, trackRise(seed, p) * (1 - t) + trackRise(seed, q) * t).height - catenaryDrop(t, q - p, (q - p) * WIRE_SAG_RATIO);
}
