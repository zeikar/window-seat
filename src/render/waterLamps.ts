import { SEASON_FIELDS } from '../config';
import type { Season } from '../sim/season';
import { featuresIn } from '../world/line';
import { paddyShade } from '../world/generate';
import { landUseIn, type LandBox } from '../world/landuse';
import type { FarTree } from '../world/farVillages';
import type { Tree } from '../world/forests';
import type { HamletEdge } from '../world/hamletEdges';
import { channelEdges, RIVER_ROWS, riverRow, riverValley, waterHeight, whiteWater } from '../world/river';
import type { House } from '../world/villages';
import { HouseWriter, type LitWindow } from './houseMesh';
import { riceGrowth } from './vegetation/riceRows';

/*
 * Which lamp stands over which water (#305): worked out once, as a chunk is built (render/lamps.ts), so that the frame
 * asks nothing. A lamp's light in water lies straight under it from the eye, wherever that is: from a little nearer than
 * the lamp's own foot in to the train, on whatever paddies and rivers lie there. Each such water is one
 * stroke of the glow's program (render/lampGlow.ts, GLOW.strokes), cut to that water's box. From where a house or a tree
 * hides the lamp there is none: the ways the window ever sees a lamp by are tried here, and the stroke told which are open.
 */

/** A piece of water with straight edges (world distances along the line, m), how high it lies at its near edge and at its far one, for a river runs down towards the line, and how much of a light it gives back (0–1). */
export interface Water extends LandBox {
  readonly level: number;
  readonly far: number;
  readonly share: number;
}

/** A lamp over water: where it stands (world x; lateral), how high, and half its width (m). */
export interface WaterLamp {
  readonly x: number;
  readonly lateral: number;
  readonly y: number;
  readonly w: number;
}

export const WATER_LAMP = {
  /** Where a stroke begins: this far from the lamp's foot towards the place it is mirrored at, as it is on screen. */
  from: 0.45,
  /** How far below that place it runs, as a share of how far that lies under the horizon; in the rain as much again as `wet` of it. */
  reach: 1.5,
  wet: 0.6,
  /** In from a paddy's edge (m): half its levee. */
  inM: 0.45,
  /** Rice grown this far covers its water. */
  covered: 0.5,
  /** How far aside the window shows a lamp (a tangent). */
  aside: 1.2,
  /** The least of a water, along the line and across it, that is worth a stroke (m). */
  leastM: 2,
  /** The least of a stroke, over all its waters, that is one to the eye and not a stray dash (a tangent). */
  leastTan: 0.009,
  /** Water that falls faster than this towards the line gives back no lamp. */
  steep: 0.2,
} as const;

/** The ways a lamp is seen by as the train goes by it: so many tangents either side of square on, `step` apart. One bit each, as many as a float holds whole. */
export const WAYS = { count: 24, step: 0.08 } as const;
export const ALL_WAYS = 2 ** WAYS.count - 1;

/** The paddies that stand in water in a season and the rivers over [from, to) along the line (world m), paddies side by side in one piece: their levees stand above the light. */
export function watersIn(seed: number, from: number, to: number, season: Season = 'summer'): Water[] {
  const out: Water[] = [];
  const paddies = SEASON_FIELDS[season].wet ? landUseIn(seed, from, to).parcels.filter((p) => p.kind === 'paddy') : [];
  const last = new Map<string, number>();
  for (const p of [...paddies].sort((a, b) => a.x0 - b.x0)) {
    const growth = riceGrowth(paddyShade(seed, p, 0), season);
    if (growth > WATER_LAMP.covered) continue;
    const share = growth > 0 ? 0.75 : 1;
    const { inM } = WATER_LAMP;
    const box = { x0: p.x0 + inM, x1: p.x1 - inM, lateral0: p.lateral0 + inM, lateral1: p.lateral1 - inM, level: 0, far: 0, share };
    // The next one along the same row, over a levee, is the same water to a lamp.
    const key = `${p.lateral0.toFixed(2)} ${p.lateral1.toFixed(2)} ${share}`;
    const before = last.get(key);
    if (before !== undefined && box.x0 - out[before]!.x1 < 2 * inM + 0.4) out[before] = { ...out[before]!, x1: box.x1 };
    else {
      last.set(key, out.length);
      out.push(box);
    }
  }
  for (const f of featuresIn(seed, from, to)) {
    if (f.kind !== 'bridge') continue;
    const valley = riverValley(seed, f);
    for (let r = 0; r + 1 < RIVER_ROWS.length; r++) {
      // The rows its water is drawn at, between which it is flat.
      const [lateral0, lateral1] = [riverRow(valley, r), riverRow(valley, r + 1)];
      if (lateral0 < 6) continue;
      const middle = (lateral0 + lateral1) / 2;
      const [a, b] = [channelEdges(valley, lateral0), channelEdges(valley, lateral1)];
      const [level, far] = [waterHeight(valley, lateral0), waterHeight(valley, lateral1)];
      // Down a weir it runs white and too steep to mirror anything.
      if ((far - level) / (lateral1 - lateral0) > WATER_LAMP.steep) continue;
      out.push({ x0: Math.max(a[0], b[0]) + 0.3, x1: Math.min(a[1], b[1]) - 0.3, lateral0, lateral1, level, far, share: 1 - 0.7 * whiteWater(valley, middle) });
    }
  }
  return out;
}

/** From how far out to how near (m) a lamp's stroke lies on water at `level`, seen from `eye` up: in the rain, the longest it grows. */
export function strokeSpan(lamp: Pick<WaterLamp, 'lateral' | 'y'>, level: number, eye: number, wet = 1): readonly [far: number, near: number] {
  const foot = 1 / lamp.lateral;
  const mirrored = ((lamp.y - level) / (eye - level) + 1) * foot;
  return [1 / (foot + WATER_LAMP.from * (mirrored - foot)), 1 / (mirrored * (1 + WATER_LAMP.reach * (1 + WATER_LAMP.wet * wet)))];
}

/** The waters a lamp shines down on, as the window can ever show it; none where all of them together show too little of it. */
export function watersUnder(lamp: WaterLamp, waters: readonly Water[], eye: number): Water[] {
  let shown = 0;
  const under = waters.filter((w) => {
    const [far, near] = strokeSpan(lamp, (w.level + w.far) / 2, eye);
    const [l0, l1] = [Math.max(near, w.lateral0), Math.min(far, w.lateral1)];
    const over = Math.min(WATER_LAMP.leastM, 0.5 * (w.lateral1 - w.lateral0));
    if (l1 - l0 < over || w.x1 - w.x0 < WATER_LAMP.leastM) return false;
    // The nearer the water the farther aside of the lamp the light comes by.
    const aside = WATER_LAMP.aside * (lamp.lateral - l0);
    if (w.x0 >= lamp.x + aside || w.x1 <= lamp.x - aside) return false;
    // Side by side along the line they show no more of it than one.
    if (w.x0 <= lamp.x + 0.2 * aside && w.x1 >= lamp.x - 0.2 * aside) shown += (eye - w.level) * (1 / l0 - 1 / l1);
    return true;
  });
  return shown < WATER_LAMP.leastTan ? [] : under;
}

/** How high the water lies where a lamp is mirrored, among those under it; where that is dry, the nearest to it. */
export function mirroredLevel(lamp: Pick<WaterLamp, 'lateral' | 'y'>, under: readonly Water[], eye: number): number {
  let best = under[0]!;
  let least = Infinity;
  for (const w of under) {
    const at = (lamp.lateral * (eye - w.level)) / (eye + lamp.y - 2 * w.level);
    const off = Math.max(w.lateral0 - at, at - w.lateral1, 0);
    if (off < least) [best, least] = [w, off];
  }
  return (best.level + best.far) / 2;
}

/** What may stand before a lamp: upright, at one distance from the line, as wide along it as `half` either way (m), from one height to another. */
export interface Screen {
  readonly x: number;
  readonly lateral: number;
  readonly half: number;
  readonly bottom: number;
  readonly top: number;
  /** The house it is of, which hides none of its own windows: by its place. */
  readonly of?: Pick<House, 'x' | 'lateral'>;
}

/** A house as screens: its front and its back up to the eaves, and its ridge between them. */
export const houseScreens = (h: Pick<House, 'x' | 'lateral' | 'halfX' | 'halfLateral' | 'height'>): Screen[] =>
  ([[-1, 0.6], [0, 0.92], [1, 0.6]] as const).map(([side, up]) => ({ x: h.x, lateral: h.lateral + side * 0.8 * h.halfLateral, half: 0.9 * h.halfX, bottom: 0, top: up * h.height, of: h }));

/** A tree's crown, or all of one whose leaves reach the ground; nothing for what is too low or too thin to hide a light. */
export function treeScreen(t: Pick<Tree, 'x' | 'lateral' | 'height' | 'crown' | 'kind' | 'low' | 'under' | 'card' | 'ground' | 'shadowOnly'>): Screen | null {
  if (t.shadowOnly) return null;
  const ground = t.ground ?? 0;
  const down = t.kind === 'bush' || t.low || t.under || t.card;
  return { x: t.x, lateral: t.lateral, half: 0.8 * t.crown, bottom: ground + (down ? 0 : 0.25 * t.height), top: ground + 0.9 * t.height };
}

/** A far village's tree: a card of a few crowns or of a hedge's length of bush (render/vegetation/ridgeCrowns.ts), ragged at its top and its ends. */
export const farTreeScreen = (t: Pick<FarTree, 'kind' | 'x' | 'lateral' | 'height'>): Screen =>
  ({ x: t.x, lateral: t.lateral, half: (t.kind === 'crowns' ? 0.9 : t.kind === 'bush' ? 1.5 : 0.8) * t.height, bottom: 0, top: 0.78 * t.height });

/** A hedge or a wall along the line. */
export const edgeScreen = (e: Pick<HamletEdge, 'x0' | 'x1' | 'lateral0' | 'lateral1' | 'height'>): Screen =>
  ({ x: (e.x0 + e.x1) / 2, lateral: (e.lateral0 + e.lateral1) / 2, half: (e.x1 - e.x0) / 2, bottom: 0, top: e.height });

/** Which of the {@link WAYS} from the train to a lamp no screen stands across, a bit each: 0 for one never seen. `x` of both in one frame; `own` the house it is a window of. */
export function openWays(lamp: Pick<WaterLamp, 'x' | 'lateral' | 'y'>, screens: readonly Screen[], eye: number, own: Pick<House, 'x' | 'lateral'> | null = null): number {
  const before = screens.filter((s) => s.lateral < lamp.lateral - 0.8 && !(own && s.of && Math.abs(s.of.x - own.x) < 0.01 && s.of.lateral === own.lateral));
  let open = 0;
  for (let i = 0; i < WAYS.count; i++) {
    const way = (i - (WAYS.count - 1) / 2) * WAYS.step;
    const shut = before.some((s) => {
      const up = eye + ((lamp.y - eye) * s.lateral) / lamp.lateral;
      return Math.abs(lamp.x + way * (lamp.lateral - s.lateral) - s.x) < s.half && up > s.bottom && up < s.top;
    });
    if (!shut) open += 2 ** i;
  }
  return open;
}

const nowhere = new HouseWriter(new Float32Array(0), new Float32Array(0), new Float32Array(0), new Uint16Array(0));

/** The windows of a house that light up and look out at the line, as it is built (render/houseMesh.ts). */
export function litWindows(house: House): LitWindow[] {
  const out: LitWindow[] = [];
  nowhere.lit = (w) => void out.push(w);
  nowhere.reset();
  nowhere.house(house);
  nowhere.lit = null;
  return out;
}
