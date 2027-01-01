import { STATION_POTS, STATION_POTS_ROW } from '../config';
import { createRandom, hash, type Random } from '../sim/random';
import { EARLY, lampU } from './surface';
import type { StationProp } from '../world/stations';
import { blot, deckOf, flat } from './agedMesh';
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
  flat(w, [at(-2.5, 0.92, h - 0.02), at(2.5, 0.92, h - 0.02), at(3.4, 0.92, h - 0.02), at(-3.4, 0.92, h - 0.02)], 'timberDark', [0, 1, 0]);
}

/** The pots from the largest: how far from the row's middle, outwards (m), half across at the rim, height, and paints. */
const POTS: readonly (readonly [x: number, r: number, h: number, body: Swatch, rim: Swatch])[] = [
  [0, 0.17, 0.3, 'terracotta', 'terracotta'],
  [-0.33, 0.125, 0.23, 'zinc', 'zinc'],
  [0.31, 0.11, 0.18, 'terracotta', 'terracotta'],
];

const SALT = 0x90a5;
const rngOf = (p: StationProp, n: number): Random => createRandom(hash(p.segment >>> 0, SALT + n));

/** Whether something climbs from the largest: a summer's plant, whose canes are taken in with it. */
const climberOf = (w: TrimWriter, p: StationProp): boolean => p.style.climber && w.planted === 'summers';

/** The pots, and the canes there are for what climbs: what an outline goes round. */
export function potsFrame(w: TrimWriter, p: StationProp): void {
  const m = (p.x0 + p.x1) / 2;
  const { side, make } = p.style;
  const climber = climberOf(w, p);
  for (const [x, r, h, body, rim] of POTS) pot(w, m + side * x, p.lateral0 + 0.18, p.bottom, r, h, body, rim);
  if (!climber || !(make in STATION_POTS) || STATION_POTS[make as keyof typeof STATION_POTS].up !== 'canes') return;
  const [y0, y1, l] = [p.bottom + 0.2, p.top + 0.02, p.lateral0 + 0.2];
  // Three canes that spread a little on their way up, tied across.
  for (const t of [-1, 0, 1]) w.beam([m + t * 0.2, (y0 + y1) / 2, -l], [0.011, 0, 0], [t * 0.09, (y1 - y0) / 2, 0], [0, 0, 0.011], swatchCell('bareWood'), SIDES);
  for (const t of [0.4, 0.72, 0.95]) w.box(m - 0.14 - 0.17 * t, m + 0.14 + 0.17 * t, y0 + (y1 - y0) * t - 0.009, y0 + (y1 - y0) * t + 0.009, l - 0.03, l - 0.011, swatchCell('bareWood'), ['front']);
}

/** What grows in them, and the shade under each: in a map of the sun's shadows things this small would lie as hard specks. */
export function potPlants(w: TrimWriter, p: StationProp): void {
  const m = (p.x0 + p.x1) / 2;
  const { deck } = p.style;
  const shade = createRandom(hash(p.segment >>> 0, SALT + 3));
  for (const [x, r] of POTS) blot(w, deckOf(p.bottom, 0.0045), m + p.style.side * x + 0.03, p.lateral0 + 0.14, r * 1.25, r * 0.95, deck === 'slabs' ? 'damp' : deck === 'asphalt' ? 'asphaltPatch' : 'earthPatch', shade);
  if (w.planted === 'bare') return;
  const { side } = p.style;
  const climber = climberOf(w, p);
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

/** A stem through these places before the wall at `z`, `wide` at its foot and thinner to its end (m). */
function stem(w: TrimWriter, way: readonly (readonly [x: number, y: number])[], z: number, wide: number, cell: Swatch): void {
  for (let i = 0; i + 1 < way.length; i++) {
    const [a, b] = [way[i]!, way[i + 1]!];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [nx, ny] = [(b[1] - a[1]) / long, -(b[0] - a[0]) / long];
    const [h0, h1] = [i, i + 1].map((k) => (wide / 2) * (1 - (0.7 * k) / (way.length - 1))) as [number, number];
    flat(w, [[a[0] - nx * h0, a[1] - ny * h0, z], [a[0] + nx * h0, a[1] + ny * h0, z], [b[0] + nx * h1, b[1] + ny * h1, z], [b[0] - nx * h1, b[1] - ny * h1, z]], cell, FRONT, LIGHT);
  }
}

/** The masses of its leaves by the way it goes up: where along that (0–1), how far off it to one side, half as wide and half as high (m), how many leaves, and how many flowers together. */
type Mass = readonly [t: number, off: number, wide: number, high: number, leaves: number, flowers: number];
const UPRIGHT: readonly Mass[] = [[0.13, 0.1, 0.13, 0.08, 8, 0], [0.33, -0.05, 0.27, 0.19, 36, 3], [0.53, 0.13, 0.18, 0.13, 18, 1], [0.71, -0.06, 0.21, 0.15, 24, 3], [0.88, 0.04, 0.12, 0.1, 10, 0], [1, -0.03, 0.06, 0.06, 4, 1]];
/** Along a fence's rail `t` is from one end of it to the other. */
const TRAILING: readonly Mass[] = [[0.02, 0, 0.09, 0.06, 6, 0], [0.18, -0.02, 0.17, 0.11, 18, 2], [0.42, -0.06, 0.25, 0.18, 34, 3], [0.66, 0, 0.14, 0.08, 12, 0], [0.84, -0.04, 0.19, 0.14, 22, 3], [1, 0, 0.07, 0.05, 4, 1]];

/** The morning glory: a bare stem out of the pot, which wanders on its way up or along, thick with leaves here and open there; shoots that reach out for something to hold; and its flowers in twos and threes. */
function climbs(w: TrimWriter, p: StationProp, m: number, rng: Random): void {
  const { up } = STATION_POTS[p.style.make as keyof typeof STATION_POTS];
  const { upM } = STATION_POTS_ROW;
  const [from, high] = [p.bottom + 0.24, upM[up] - 0.24];
  const z = -(p.lateral0 + (up === 'post' ? 0.24 : 0.16));
  const flip = rng.next() < 0.5 ? -1 : 1;
  const [bend, phase] = [rng.range(0.05, 0.09), rng.range(0, 1.2)];
  /** A place `t` along its way. */
  const at = (t: number): readonly [number, number] =>
    up === 'fence' ? [m + flip * (t - 0.42) * 1.7, from + high - 0.05 + 0.03 * Math.sin(9 * t + phase)] : [m + flip * bend * (Math.sin(5.6 * t + phase) - Math.sin(phase)), from + t * high];
  const way = Array.from({ length: 9 }, (_, i) => at(i / 8));
  // From the pot to the rail, bare but for a leaf or two, and on along it.
  if (up === 'fence') {
    const [x, y] = at(0.42);
    const foot = [0, 0.3, 0.62, 1].map((t): readonly [number, number] => [x + 0.05 * Math.sin(5 * t + phase) * (1 - t), from + (y - from) * t]);
    stem(w, foot, z, 0.017, 'bladeDark');
    stem(w, foot.map(([a, b], i): readonly [number, number] => [a + (i % 2 ? 0.045 : -0.02), b]), z + 0.004, 0.012, 'mossDark');
    for (const t of [0.34, 0.55, 0.74]) leafAt(w, [x + rng.range(-0.09, 0.09), from + (y - from) * t, z + 0.01], rng.range(0.08, 0.11), rng.range(-0.9, 0.9), false);
  } else stem(w, way.map(([a, b], i): readonly [number, number] => [a + (i % 2 ? 0.04 : -0.03), b]), z, 0.012, 'mossDark');
  stem(w, way, z + 0.004, 0.017, 'bladeDark');
  const masses = (up === 'fence' ? TRAILING : UPRIGHT).map(([t, off, wide, tall, leaves, flowers]) => {
    const [x, y] = at(Math.min(Math.max(t + rng.range(-0.035, 0.035), 0), 1));
    const k = rng.range(0.85, 1.12);
    return { x: x + flip * off, y: y + (up === 'fence' ? off : 0), wide: wide * k, tall: tall * k, leaves, flowers };
  });
  for (const deep of [true, false]) {
    for (const q of masses) {
      const n = Math.round(q.leaves * (deep ? 0.42 : 0.58));
      for (let i = 0; i < n; i++) {
        const [turn, r] = [rng.range(0, 2 * Math.PI), Math.sqrt(rng.next()) * (deep ? 0.85 : 1)];
        const [s, c] = [Math.sin(turn) * r, Math.cos(turn) * r];
        // It hangs: longer under its middle than over it.
        leafAt(w, [q.x + s * q.wide, q.y + c * q.tall * (c < 0 ? 1.25 : 0.9) + 0.05, z + (deep ? 0.008 : 0.034) + 0.02 * rng.next()], rng.range(0.09, 0.155) * (1 - 0.18 * r), s * 0.8 + rng.range(-0.45, 0.45), deep);
      }
    }
  }
  // Shoots with nothing to hold yet, each with a small leaf or two.
  for (const [k, turn, long] of [[1, 1, 0.3], [3, -1, 0.26], [5, 0.35, 0.2]] as const) {
    const q = masses[k]!;
    const side = turn * flip;
    const [x, y] = [q.x + side * q.wide * 0.8, q.y + q.tall * 0.2];
    const shoot = [0, 0.4, 0.75, 1].map((t): readonly [number, number] => [x + side * long * Math.sin(t * 1.5), y + long * (0.75 * t - 0.95 * t * t + (k === 5 ? 0.7 * t : 0))]);
    stem(w, shoot, z + 0.03, 0.009, 'blade');
    leafAt(w, [shoot[2]![0], shoot[2]![1], z + 0.04], 0.07, side * 0.5, false);
    leafAt(w, [shoot[3]![0], shoot[3]![1], z + 0.04], 0.05, side * 0.9, false);
  }
  // Two colours to a plant, open to the light, those of one mass close by one another.
  const own = rng.int(0, 3);
  let n = 0;
  for (const q of masses) {
    const turn = rng.range(0, 2 * Math.PI);
    for (let i = 0; i < q.flowers; i++) {
      const a = turn + (i * 2 * Math.PI) / q.flowers + rng.range(-0.3, 0.3);
      const r = q.flowers === 1 ? 0 : 0.088;
      // The first shut while the sun goes down, the last with the lamps.
      flowerAt(w, [q.x + Math.sin(a) * r * 1.15, q.y + 0.02 + Math.cos(a) * r, z + 0.085 + 0.006 * i], rng.range(0.045, 0.07), GLORIES[(own + (n++ % 4 === 3 ? 1 : 0)) % 3]!, EARLY + 1.05 * rng.next());
    }
  }
}
