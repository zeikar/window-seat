import { STATION_POTS, STATION_POTS_ROW } from '../config';
import { createRandom, hash, type Random } from '../sim/random';
import type { ChunkDescription } from '../world/generate';
import { EARLY, lampU } from './surface';
import type { StationProp } from '../world/stations';
import { flat } from './agedMesh';
import { GLORIES, HEART, type GloryName } from './fronts/glory';
import { clumpAt, PLANTER_KINDS } from './fronts/clumpMesh';
import { plantSize } from './fronts/layout';
import { frontCell, swatchCell, type Swatch } from './stationAtlas';
import { SIDES, STATION_LAMP_KIND, type TrimWriter, type V3 } from './stationMesh';

/*
 * The pots somebody sets out by a country platform (#300; config.ts, STATION_POTS), and the morning glory that climbs from the largest:
 * up a post of the shelter, up a rack of canes, or along the fence. It is leaf by leaf, each cut along its heart, the ones behind in the
 * shade, and its flowers over them. By day they are open; towards the evening one after another is shut, by the way the
 * platform's lamps come on (surface.ts, `lamps`), which moves them to their other picture, and by night they all are.
 */

const FRONT: V3 = [0, 0, 1];
const LIGHT: V3 = [0, 0.6, 0.8];

/** A leaf hung at `c` by its stalk, `size` (m), its tip turned `turn` from straight down (rad). */
function leafAt(w: TrimWriter, c: V3, size: number, turn: number, deep: boolean): void {
  const { u0, u1, v0, v1 } = frontCell(deep ? 'gloryLeafDeep' : 'gloryLeaf');
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const put = (s: number, d: number): { at: V3; uv: readonly [number, number] } => {
    const [x, y] = [s * size, -(d - HEART[0]![1]) * size];
    return { at: [c[0] + x * cos + y * sin, c[1] - x * sin + y * cos, c[2] + 0.03 * size * (1 - d)], uv: [u0 + (u1 - u0) * (0.5 + s), v1 - (v1 - v0) * d] };
  };
  // The heart in two pieces, over its notch: that is drawn, dark as what lies behind it.
  const [[, , top], [rx, ry], [sx, sy], [tx, ty]] = [[0, 0, 0.04], HEART[3]!, HEART[5]!, HEART[7]!] as const;
  const round = [put(-0.24, top), put(0.24, top), put(rx, ry), put(sx, sy), put(tx, ty), put(-sx, sy), put(-rx, ry)];
  for (const [i, j, k, l] of [[0, 1, 2, 6], [6, 2, 3, 5], [5, 3, 4, 4]] as const) {
    const [a, b, d, e] = [round[i]!, round[j]!, round[k]!, round[l]!];
    w.quad([a.at, b.at, d.at, e.at], [a.uv, b.uv, d.uv, e.uv], FRONT, LIGHT);
  }
}

/** A flower at `c`, open until its moment. */
function flowerAt(w: TrimWriter, c: V3, r: number, name: GloryName, moment: number): void {
  const { u0, u1, v0, v1 } = frontCell(name);
  const rim = Array.from({ length: 8 }, (_, i): { at: V3; uv: readonly [number, number] } => {
    const [s, k] = [Math.sin((i * Math.PI) / 4), Math.cos((i * Math.PI) / 4)];
    return { at: [c[0] + s * r, c[1] + k * r * 0.94, c[2]], uv: [lampU((u0 + u1) / 2 - s * (u1 - u0) * 0.47, STATION_LAMP_KIND.flower, moment), (v0 + v1) / 2 + k * (v1 - v0) * 0.47] };
  });
  for (const [i, j, k, l] of [[0, 1, 2, 7], [7, 2, 3, 6], [6, 3, 4, 5]] as const) {
    const [a, b, d, e] = [rim[i]!, rim[j]!, rim[k]!, rim[l]!];
    w.quad([a.at, b.at, d.at, e.at], [a.uv, b.uv, d.uv, e.uv], FRONT, LIGHT);
  }
}

/** A pot about (x, lateral): round, wider at its rim, `r` half across there, `h` high, its soil dark. */
function pot(w: TrimWriter, x: number, lateral: number, foot: number, r: number, h: number, body: Swatch, rim: Swatch): void {
  const n = 10;
  const at = (i: number, k: number, y: number): V3 => {
    const a = (i / n) * 2 * Math.PI;
    return [x + Math.sin(a) * r * k, foot + y, -lateral + Math.cos(a) * r * k];
  };
  // Its rim stands out of it, and it narrows to its foot. What faces away is not seen.
  for (const [k0, y0, k1, y1, cell] of [[0.68, 0, 0.9, h * 0.78, body], [1, h * 0.78, 1, h, rim]] as const) {
    for (let i = -3; i < 3; i++) {
      const m = ((i + 0.5) / n) * 2 * Math.PI;
      flat(w, [at(i, k0, y0), at(i + 1, k0, y0), at(i + 1, k1, y1), at(i, k1, y1)], cell, [Math.sin(m), 0.01, Math.cos(m)]);
    }
  }
  flat(w, [at(-2.5, 0.92, h - 0.02), at(2.5, 0.92, h - 0.02), at(0.9 + 5 / 2, 0.92, h - 0.02), at(-0.9 - 5 / 2, 0.92, h - 0.02)], 'timberDark', [0, 1, 0]);
}

/** Its pots from the largest, as shares of the row's middle outwards: how far along (m), half across at the rim, height, and paints. */
const POTS: readonly (readonly [x: number, r: number, h: number, body: Swatch, rim: Swatch])[] = [
  [0, 0.17, 0.3, 'terracotta', 'terracotta'],
  [-0.33, 0.125, 0.23, 'zinc', 'zinc'],
  [0.31, 0.11, 0.18, 'terracotta', 'terracotta'],
];

const SALT = 0x90a5;
const rngOf = (p: StationProp, n: number): Random => createRandom(hash(p.segment >>> 0, SALT + n));

/** The pots, and the canes there are for what climbs: what an outline goes round. */
export function potsFrame(w: TrimWriter, p: StationProp): void {
  const m = (p.x0 + p.x1) / 2;
  const { side, climber, make } = p.style;
  for (const [x, r, h, body, rim] of POTS) pot(w, m + side * x, p.lateral0 + 0.18, p.bottom, r, h, body, rim);
  if (!climber || !(make in STATION_POTS) || STATION_POTS[make as keyof typeof STATION_POTS].up !== 'canes') return;
  const [y0, y1, l] = [p.bottom + 0.2, p.top + 0.02, p.lateral0 + 0.2];
  // Three canes that spread a little on their way up, tied across.
  for (const t of [-1, 0, 1]) w.beam([m + t * 0.2, (y0 + y1) / 2, -l], [0.011, 0, 0], [t * 0.09, (y1 - y0) / 2, 0], [0, 0, 0.011], swatchCell('bareWood'), SIDES);
  for (const t of [0.4, 0.72, 0.95]) w.box(m - 0.14 - 0.17 * t, m + 0.14 + 0.17 * t, y0 + (y1 - y0) * t - 0.009, y0 + (y1 - y0) * t + 0.009, l - 0.03, l - 0.011, swatchCell('bareWood'), ['front']);
}

/** What grows in them. */
export function potPlants(w: TrimWriter, p: StationProp, _chunk: ChunkDescription): void {
  const m = (p.x0 + p.x1) / 2;
  const { side, climber } = p.style;
  const rng = rngOf(p, 1);
  const first = rng.int(0, 3);
  POTS.forEach(([x, r, h], i) => {
    if (climber && i === 0) return;
    const name = PLANTER_KINDS[(first + i) % 3]!;
    const [wide, high] = plantSize(name);
    // Drawn for a box a metre long: as wide as its pot and a little over it, and taller for that.
    const half = r * 1.75;
    clumpAt(w, name, { x0: m + side * x - half, x1: m + side * x + half, foot: p.bottom + h - 0.03, height: ((2 * half * high) / wide) * 1.75, lateral: p.lateral0 + 0.12, lean: 0.06, flip: i % 2 === 1, far: true });
  });
  if (climber) climbs(w, p, m, rngOf(p, 2));
}

/** The morning glory: where its leaves may be, by the way it goes up. */
function climbs(w: TrimWriter, p: StationProp, m: number, rng: Random): void {
  const { up } = STATION_POTS[p.style.make as keyof typeof STATION_POTS];
  const { upM } = STATION_POTS_ROW;
  const [from, high] = [p.bottom + 0.24, upM[up] - 0.24];
  const l = p.lateral0 + (up === 'post' ? 0.24 : 0.16);
  // A place on it: `t` up its way, `s` to either side of that.
  const at = (t: number, s: number): readonly [number, number] => {
    if (up === 'fence') {
      // Up to the rail, and then along it to both sides, hanging.
      if (t < 0.3) return [m + s * 0.2, from + (t / 0.3) * (high - 0.1)];
      const along = (t - 0.3) / 0.7;
      return [m + (s < 0 ? -1 : 1) * along * 0.85, from + high - 0.08 - Math.abs(s) * 0.4 * (1 - 0.6 * along)];
    }
    // Fullest over the pot, thinner to a few leaves at its tip.
    const wide = (up === 'post' ? 0.33 : 0.37) * (1.3 - 0.98 * t ** 0.8) * (0.88 + 0.12 * Math.sin(t * 11 + 1));
    return [m + s * wide + 0.02 * Math.sin(t * 7), from + t * high];
  };
  const n = up === 'fence' ? 84 : 92;
  for (const deep of [true, false]) {
    for (let i = 0; i < n * (deep ? 0.5 : 0.62); i++) {
      // Closer towards the pot, where it is widest.
      const t = ((i + rng.next()) / (n * (deep ? 0.5 : 0.62))) ** (up === 'fence' ? 1 : 1.25);
      const s = rng.range(-1, 1);
      const [x, y] = at(t, s * (deep ? 0.8 : 1));
      leafAt(w, [x, y + 0.06, -l + (deep ? 0 : 0.03) + 0.02 * rng.next()], rng.range(0.1, 0.165) * (1 - 0.2 * t), s * 0.7 + rng.range(-0.5, 0.5), deep);
    }
  }
  // Two colours to a plant, open to the light, no two of them close.
  const own = rng.int(0, 3);
  const flowers: (readonly [number, number])[] = [];
  for (let tries = 0; tries < 90 && flowers.length < 13; tries++) {
    const [x, y] = at(rng.range(0.08, 0.98), rng.range(-0.85, 0.85));
    if (flowers.some(([a, b]) => Math.hypot(a - x, b - y) < 0.13)) continue;
    flowers.push([x, y]);
    // The first shut while the sun goes down, the last with the lamps.
    flowerAt(w, [x, y, -l + 0.085], rng.range(0.05, 0.075), GLORIES[(own + (flowers.length % 4 === 0 ? 1 : 0)) % 3]!, EARLY + 1.05 * rng.next());
  }
}
