import { featuresIn } from '../world/line';
import { paddyShade } from '../world/generate';
import { landUseIn, type LandBox } from '../world/landuse';
import { channelEdges, RIVER_ROWS, riverValley, waterHeight, whiteWater } from '../world/river';
import type { House } from '../world/villages';
import { HouseWriter, type LitWindow } from './houseMesh';
import { riceGrowth } from './vegetation/riceRows';

/*
 * Which lamp stands over which water (#305): worked out once, as a chunk is built (render/lamps.ts), so that the frame
 * asks nothing. A lamp's light in water lies straight under it from the eye, wherever that is: from a little nearer than
 * the lamp's own foot in to the train, on whatever paddies and rivers lie there. Each such water is one
 * stroke of the glow's program (render/lampGlow.ts, GLOW.strokes), drawn whole and seen only within that water's box.
 */

/** A piece of water with straight edges (world distances along the line, m), how high it lies, and how much of a light it gives back (0–1). */
export interface Water extends LandBox {
  readonly level: number;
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
} as const;

/** The flooded paddies and the rivers over [from, to) along the line (world m), paddies side by side in one piece: their levees stand above the light. */
export function watersIn(seed: number, from: number, to: number): Water[] {
  const out: Water[] = [];
  const paddies = landUseIn(seed, from, to).parcels.filter((p) => p.kind === 'paddy');
  const last = new Map<string, number>();
  for (const p of [...paddies].sort((a, b) => a.x0 - b.x0)) {
    const growth = riceGrowth(paddyShade(seed, p, 0));
    if (growth > WATER_LAMP.covered) continue;
    const share = growth > 0 ? 0.75 : 1;
    const { inM } = WATER_LAMP;
    const box = { x0: p.x0 + inM, x1: p.x1 - inM, lateral0: p.lateral0 + inM, lateral1: p.lateral1 - inM, level: 0, share };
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
      const [lateral0, lateral1] = [RIVER_ROWS[r]!, RIVER_ROWS[r + 1]!];
      if (lateral0 < 6) continue;
      const middle = (lateral0 + lateral1) / 2;
      const [a, b, m] = [channelEdges(valley, lateral0), channelEdges(valley, lateral1), channelEdges(valley, middle)];
      out.push({ x0: Math.max(a[0], b[0], m[0]) + 0.3, x1: Math.min(a[1], b[1], m[1]) - 0.3, lateral0, lateral1, level: waterHeight(valley, middle), share: 1 - 0.7 * whiteWater(valley, middle) });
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

/** The waters a lamp shines down on, as the window can ever show it. */
export function watersUnder(lamp: WaterLamp, waters: readonly Water[], eye: number): Water[] {
  return waters.filter((w) => {
    const [far, near] = strokeSpan(lamp, w.level, eye);
    const [l0, l1] = [Math.max(near, w.lateral0), Math.min(far, w.lateral1)];
    const over = Math.min(WATER_LAMP.leastM, 0.5 * (w.lateral1 - w.lateral0));
    if (l1 - l0 < over || w.x1 - w.x0 < WATER_LAMP.leastM) return false;
    // The nearer the water the farther aside of the lamp the light comes by.
    const aside = WATER_LAMP.aside * (lamp.lateral - l0);
    return w.x0 < lamp.x + aside && w.x1 > lamp.x - aside;
  });
}

/** Whether something nearer hides a lamp: a house it stands behind, seen square on. */
export const hidden = (lamp: WaterLamp, houses: readonly Pick<House, 'x' | 'lateral' | 'halfX' | 'halfLateral' | 'height'>[]): boolean =>
  houses.some((h) => h.lateral + h.halfLateral < lamp.lateral - 1 && Math.abs(h.x - lamp.x) < h.halfX - 1.2 && 0.7 * h.height > lamp.y);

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
