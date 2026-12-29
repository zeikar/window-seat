import { hash01, valueNoise1D } from '../sim/random';
import { coastFeaturesIn, type CoastFeature } from './coastFeatures';

/*
 * A bay (#301): a coast whose view a green headland closes on one side, with a small fishing harbour at its foot, and open sea
 * on the other. Pure functions of (seed, world position), no Three.js.
 *
 * Everything is placed by `u`, metres from the end of the coast's core it stands at, on into the bay. Behind that end the shore turns out
 * and there is land; the headland stands on it, 200 m and more from the line, and runs out into the bay to a low point
 * of rocks (the harbour is laid out in world/coastFeatures.ts). It is a real body of land in the far band, so it slides past behind the harbour, and before the
 * capes the far ridges run out in (world/coast.ts, ridgeScale). Only its side towards the line is there, from its foot up to its crest: nothing else is ever seen.
 */

const SALT_HEAD = 0x30111;
const SALT_SPUR = 0x30121;
const SALT_CROWN = 0x30131;

/** Its foot along the side towards the line, from the land round its point: [u, lateral, how high its cliff stands there] (m). */
const FOOT: readonly (readonly [number, number, number])[] = [
  [-300, 330, 0], [-235, 262, 0], [-165, 222, 0], [-95, 203, 0], [-35, 196, 1], [10, 201, 6], [50, 212, 11], [88, 226, 17], [120, 246, 15], [150, 268, 17], [176, 292, 12], [198, 316, 9], [213, 340, 5], [214, 364, 4], [196, 386, 5], [168, 404, 6],
];
/** Its crest over each of those: [u, lateral, height]. */
const CREST: readonly (readonly [number, number, number])[] = [
  [-306, 372, 3], [-250, 358, 22], [-185, 345, 42], [-120, 336, 53], [-60, 330, 50], [-5, 327, 57], [40, 327, 51], [76, 328, 38], [106, 331, 35], [132, 335, 31], [156, 340, 24], [176, 346, 17], [191, 351, 12], [193, 357, 11], [183, 364, 13], [164, 372, 16],
];
/** Columns between two of those, and rows up its cliff and up its slope above that. */
const COLUMNS = 5;
export const HEADLAND_COLUMNS = (FOOT.length - 1) * COLUMNS + 1;
const CLIFF_UP = [0, 0.3, 0.72, 1] as const;
const SLOPE_ROWS = 6;
export const HEADLAND_ROWS = CLIFF_UP.length + SLOPE_ROWS;
/** The row its cliff ends at and its woods begin. */
export const HEADLAND_BRINK = CLIFF_UP.length - 1;

export interface HeadlandPoint {
  /** World distance (m), lateral, and height over the sea. */
  readonly x: number;
  readonly lateral: number;
  readonly y: number;
}

export interface Headland {
  /** Its surface, column by column from the land round its point, each from its foot up to its crest. */
  readonly columns: readonly (readonly HeadlandPoint[])[];
  /** Whether each column's foot stands in the water, and how high its cliff is (m). */
  readonly wet: readonly boolean[];
  readonly cliff: readonly number[];
  readonly key: number;
}

/** A smooth curve through a table's rows (Catmull-Rom), at `t` rows on. */
function along(table: readonly (readonly number[])[], t: number, k: number): number {
  const i = Math.min(Math.floor(t), table.length - 2);
  const f = t - i;
  const at = (j: number): number => table[Math.min(Math.max(j, 0), table.length - 1)]![k]!;
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

/** Where the bay's headland end is, world m, and which way into the bay lies. */
const placeOf = (f: CoastFeature): { end: number; side: 1 | -1 } => ({ end: f.side > 0 ? f.core[0] : f.core[1], side: f.side });

/** A bay's headland. */
export function headlandOf(seed: number, f: CoastFeature): Headland {
  const { end, side } = placeOf(f);
  const own = 0.9 + 0.24 * hash01(seed, f.key, SALT_HEAD);
  const phase = 1000 * hash01(seed, f.key, SALT_HEAD + 1);
  const noise = (salt: number, at: number): number => 2 * valueNoise1D(seed, SALT_SPUR + salt, phase + at) - 1;
  const columns: HeadlandPoint[][] = [];
  const wet: boolean[] = [];
  const cliff: number[] = [];
  for (let c = 0; c < HEADLAND_COLUMNS; c++) {
    const t = c / COLUMNS;
    const [fu, fl] = [along(FOOT, t, 0), along(FOOT, t, 1)];
    const [cu, cl] = [along(CREST, t, 0), along(CREST, t, 1)];
    const high = Math.max(along(CREST, t, 2) * own * (1 + 0.13 * noise(0, t / 1.3) + 0.07 * noise(9, t / 0.45)), 2);
    const inward = Math.hypot(cu - fu, cl - fl);
    const [iu, il] = [(cu - fu) / inward, (cl - fl) / inward];
    // Spurs and gullies down its side: the foot itself goes in and out with them.
    const spur = 0.65 * noise(1, t / 0.8) + 0.35 * noise(2, t / 0.35);
    const bank = Math.max(along(FOOT, t, 2), 0) * (0.85 + 0.6 * noise(3, t / 0.6));
    // The land's edge lies there (world/coast.ts, shoreForWeight).
    const inWater = fu > -22;
    const out = 9 * Math.min(bank / 6, 1) * spur;
    wet.push(inWater);
    cliff.push(bank);
    const column: HeadlandPoint[] = [];
    const put = (m: number, y: number): void => void column.push({ x: end + side * (fu + iu * m), lateral: fl + il * m, y });
    const jag = (k: number): number => hash01(seed, f.key + c * 16 + k, SALT_HEAD + 2) - 0.5;
    // Up the cliff in ledges, no two columns alike.
    CLIFF_UP.forEach((up, k) => put(-out + bank * (0.5 * up + (k === 0 ? 0 : 0.34 * jag(k))), k === 0 ? (inWater ? -0.8 : 0) : Math.max(bank * (up + (k < CLIFF_UP.length - 1 ? 0.22 * jag(k + 4) : 0.12 * jag(k + 4))), 0)));
    // And on up the slope, steep over the brink and rounding off to the crest.
    const from = column[CLIFF_UP.length - 1]!;
    const m0 = -out + bank * 0.5;
    for (let k = 1; k <= SLOPE_ROWS; k++) {
      const s = k / SLOPE_ROWS;
      const swell = 5.5 * Math.min(high / 30, 1) * 4 * s * (1 - s) * (0.7 * spur + 0.5 * noise(4 + k, t / 0.6));
      put(m0 + (inward - m0) * s, from.y + (high - from.y) * (1 - (1 - s) ** 1.55) + swell);
    }
    columns.push(column);
  }
  return { columns, wet, cliff, key: f.key };
}

/** The line where its foot stands in the water, world m, and the way out from it at each place. */
export function headlandFoot(head: Headland): { x: number; lateral: number; outX: number; outLateral: number }[] {
  return head.columns.flatMap((column, c) => {
    if (!head.wet[c]) return [];
    const [p, crest] = [column[0]!, column[HEADLAND_ROWS - 1]!];
    const long = Math.hypot(p.x - crest.x, p.lateral - crest.lateral);
    return [{ x: p.x, lateral: p.lateral, outX: (p.x - crest.x) / long, outLateral: (p.lateral - crest.lateral) / long }];
  });
}

/** One card of treetops on the headland's slope. */
export interface HeadlandCrown extends HeadlandPoint {
  /** The card's height (m), its shade among its stand's (0-1), which picture (0-1), and whether it is mirrored. */
  readonly height: number;
  readonly tone: number;
  readonly look: number;
  readonly mirror: boolean;
  /** Whether it is of the darker trees, which stand together here and there. */
  readonly dark: boolean;
}

/** The headland's woods, as cards `apart` times as far from one another as at the best; those that stand nearest the line first. */
export function headlandCrowns(seed: number, head: Headland, apart = 1): HeadlandCrown[] {
  const out: HeadlandCrown[] = [];
  const [acrossM, upM] = [9.4 * apart, 7.2 * apart];
  const r = (n: number, k: number): number => hash01(seed, head.key + n * 8 + k, SALT_CROWN - 1);
  const at = (c: number, k: number): HeadlandPoint => {
    const [i, j] = [Math.min(Math.floor(c), head.columns.length - 2), Math.min(Math.floor(k), HEADLAND_ROWS - 2)];
    const [fc, fk] = [c - i, k - j];
    const mix = (key: 'x' | 'lateral' | 'y'): number => {
      const p = (a: number, b: number): number => head.columns[a]![b]![key];
      return (p(i, j) * (1 - fk) + p(i, j + 1) * fk) * (1 - fc) + (p(i + 1, j) * (1 - fk) + p(i + 1, j + 1) * fk) * fc;
    };
    return { x: mix('x'), lateral: mix('lateral'), y: mix('y') };
  };
  const far = (a: HeadlandPoint, b: HeadlandPoint): number => Math.hypot(a.x - b.x, a.lateral - b.lateral, a.y - b.y);
  const last = HEADLAND_ROWS - 1;
  let n = 0;
  for (let k = 0; ; k++) {
    // Rows up the slope, each its own place between the brink and the crest by the way there: a short slope has fewer.
    let any = false;
    let walked = 0;
    let next = acrossM * r(n + 5000, 0);
    for (let c = 0; c + 1 < head.columns.length; c++) {
      const long = far(at(c, HEADLAND_BRINK), at(c, last));
      const rows = Math.max(Math.round(long / upM), 1);
      const step = far(at(c, HEADLAND_BRINK + 1), at(c + 1, HEADLAND_BRINK + 1));
      if (k <= rows) any = true;
      while (next < walked + step) {
        const cc = c + (next - walked) / step;
        next += acrossM * (0.75 + 0.5 * r(n, 1));
        const id = n++;
        if (k > rows) continue;
        const s = Math.min(Math.max((k + 0.6 * (r(id, 2) - 0.5)) / rows, 0), 1);
        const p = at(cc, HEADLAND_BRINK + s * (last - HEADLAND_BRINK));
        // A stand of old trees here, scrub there; lower where the wind has them, at the point and on the brink.
        const patch = (k: number, m: number): number => 0.5 * (valueNoise1D(seed, SALT_CROWN + k, (p.x + 0.5 * p.lateral) / m) + valueNoise1D(seed, SALT_CROWN + k + 1, (p.y * 2.2 - 0.4 * p.x) / m));
        const stand = Math.min(Math.max(2 * (patch(0x10, 30) - 0.25), 0), 1);
        const height = (5.6 + 8 * stand) * (0.8 + 0.45 * r(id, 3)) * Math.min(0.5 + p.y / 34, 1);
        out.push({ ...p, height, tone: Math.min(Math.max(2.4 * (patch(0x14, 22) - 0.5) + 0.32 + 0.3 * r(id, 4), 0), 1), look: r(id, 5), mirror: r(id, 6) < 0.5, dark: patch(0x18, 26) + 0.12 * (r(id, 7) - 0.5) > 0.63 });
      }
      walked += step;
    }
    if (!any) break;
  }
  return out.sort((a, b) => a.lateral - b.lateral);
}

/** The most of its rocks that are big ones, whose shape is the dearest. */
const MOST_CRAGS = 6;

/** The rocks in the water at the headland's foot and off its point (world m; `scale` 1: as COAST_PART_SIZE). */
export function headlandRocks(seed: number, head: Headland): (HeadlandPoint & { readonly kind: 'crag' | 'rock'; readonly rotation: number; readonly scale: number })[] {
  const out: (HeadlandPoint & { kind: 'crag' | 'rock'; rotation: number; scale: number })[] = [];
  const r = (n: number): number => hash01(seed, head.key + n, SALT_HEAD + 9);
  let n = 0;
  let crags = 0;
  head.columns.forEach((column, c) => {
    if (!head.wet[c]) return;
    const [a, b] = [column[0]!, column[HEADLAND_BRINK]!];
    const away = Math.hypot(b.x - a.x, b.lateral - a.lateral) || 1;
    const tip = c > head.columns.length * 0.72;
    for (let i = 0; i < (tip ? 2 : 1); i++) {
      const [own, size] = [r(n++), r(n++)];
      const m = 1 + (tip ? 16 : 7) * r(n++) * r(n++);
      if (own > (tip ? 0.85 : 0.6)) continue;
      const crag = own < 0.1 && crags++ < MOST_CRAGS;
      out.push({ kind: crag ? 'crag' : 'rock', x: a.x + ((a.x - b.x) / away) * m, lateral: a.lateral + ((a.lateral - b.lateral) / away) * m, y: -0.5, rotation: 6.28 * r(n++), scale: crag ? 0.34 + 0.2 * size : 1.1 + 1.9 * size });
    }
  });
  return out;
}

/** The bay whose headland stands in [from, to) (world m), if one does: they are farther apart than a far chunk is long. */
export function bayIn(seed: number, from: number, to: number): CoastFeature | null {
  for (const f of coastFeaturesIn(seed, from - 200, to + 200)) {
    if (f.kind !== 'bay') continue;
    const { end } = placeOf(f);
    if (end >= from && end < to) return f;
  }
  return null;
}
