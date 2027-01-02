import { describe, expect, it } from 'vitest';
import { HOUSE_AERIAL_M, HOUSE_DETAIL, RAIN_BREAK } from '../config';
import { DUSK, FOREST, GOLDEN_HOUR, NIGHT, RAINY_DAY, SUMMER_DAY, VILLAGE } from '../palette';
import { generateChunk } from '../world/generate';
import { HOUSE_FORMS, type HouseForm } from '../world/houseLooks';
import { houseBox, spotBox, type House } from '../world/villages';
import { getBakedTextures, KAWARA_ATLAS_HEIGHT, KAWARA_BANDS, type KawaraBand, type Raster } from './bake';
import { depthStep } from './depthSteps';
import { houseBand, houseCell, housePaint, ROOF_BANDS, WALL_BANDS } from './houseAtlas';
import { closeOverInto, createHour } from './hours';
import { HOUSE_LAMPS, HOUSE_PARTS, type HouseWriter } from './houseMesh';
import { lampOnAt, tenderV, washingIn } from './surface';
import { createHouseGeometry, fillHouses, MAX_HOUSE_TRIANGLES, MAX_HOUSE_VERTICES } from './villages';

/** The kind of the panes that never light (houseMesh.ts, HOUSE_LAMPS). */
const DARK = HOUSE_LAMPS.findIndex((k) => k.w === 0);
const { geometry, writer } = createHouseGeometry();
const write = (houses: readonly House[]): number => fillHouses(geometry, writer, houses);

/** Houses of every form, as the world places them, `each` of each. */
function sample(each: number): Map<HouseForm, House[]> {
  const out = new Map<HouseForm, House[]>(Object.values(HOUSE_FORMS).flat().map((f) => [f, []]));
  for (let seed = 1; seed < 40 && [...out.values()].some((l) => l.length < each); seed++) {
    for (let k = 0; k < 60; k++) {
      for (const h of generateChunk(seed, k).middle.houses) {
        const list = out.get(h.look.form)!;
        if (list.length < each) list.push(h);
      }
    }
  }
  return out;
}
const HOUSES = sample(40);

/** The written triangles of a part (HOUSE_PARTS), as their vertices' indices. */
function trianglesOf(w: HouseWriter, part: number): number[][] {
  let from = 0;
  for (let k = 0; k < part; k++) from += w.triangles[k]!;
  return Array.from({ length: w.triangles[part]! }, (_, t) => [...w.index.slice((from + t) * 3, (from + t) * 3 + 3)]);
}

type P2 = readonly [number, number];
const areaOf = (p: readonly P2[]): number => p.reduce((sum, [x, y], i) => sum + (x * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * y) / 2, 0);
/** What two convex shapes, both counterclockwise, have in common. */
function common(p: readonly P2[], q: readonly P2[]): P2[] {
  let left = [...p];
  for (let i = 0; i < q.length; i++) {
    const [[ax, ay], [bx, by]] = [q[i]!, q[(i + 1) % q.length]!];
    const inside = ([x, y]: P2): number => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    left = left.flatMap((c, j): P2[] => {
      const d = left[(j + 1) % left.length]!;
      const [s, t] = [inside(c), inside(d)];
      const cut: P2 = [c[0] + ((d[0] - c[0]) * s) / (s - t), c[1] + ((d[1] - c[1]) * s) / (s - t)];
      return [...(s >= 0 ? [c] : []), ...(s * t < 0 ? [cut] : [])];
    });
  }
  return left;
}

/** The largest piece (m²) of a written face that lies within `gap` of another turned the same way, towards the line, and unlike it. */
function tornArea(gap: number): number {
  const at = (a: Float32Array, i: number, n = 3): number[] => [...a.slice(i * n, i * n + n)];
  const dot = (a: number[], b: number[]): number => a.reduce((sum, x, k) => sum + x * b[k]!, 0);
  // How long a normal is says what of the snow lies there (snow.ts, SNOW_MARK).
  const unit = (a: number[]): number[] => a.map((x) => x / Math.hypot(...a));
  const faces = HOUSE_PARTS.flatMap((_, part) => trianglesOf(writer, part)).map((v) => {
    const colours = new Set(v.map((i) => at(writer.uv, i, 2).join()));
    return { of: Math.min(...v), n: unit(at(writer.normal, v[0]!)), p: v.map((i) => at(writer.position, i)), colour: colours.size === 1 ? [...colours][0]! : null };
  }).filter(({ n }) => n[2]! > -0.2 || n[1]! > 0.5);
  let most = 0;
  faces.forEach((a, i) => {
    const across = Math.abs(a.n[1]!) > 0.9 ? [1, 0, 0] : [a.n[2]!, 0, -a.n[0]!].map((x) => x / Math.hypot(a.n[0]!, a.n[2]!));
    const up = [a.n[1]! * across[2]! - a.n[2]! * across[1]!, a.n[2]! * across[0]! - a.n[0]! * across[2]!, a.n[0]! * across[1]! - a.n[1]! * across[0]!];
    const flat = (p: number[][]): P2[] => {
      const out = p.map((v): P2 => [dot(v, across), dot(v, up)]);
      return areaOf(out) < 0 ? out.reverse() : out;
    };
    for (const b of faces.slice(i + 1)) {
      if (a.of === b.of || dot(a.n, b.n) < 0.999 || Math.abs(dot(a.n, b.p[0]!) - dot(a.n, a.p[0]!)) > gap) continue;
      if (a.colour !== null && a.colour === b.colour) continue;
      most = Math.max(most, areaOf(common(flat(a.p), flat(b.p))));
    }
  });
  return most;
}

describe('the houses’ mesh', () => {
  it('stands each house inside its box, its porch’s and its washing’s, up to its ridge or its aerial', () => {
    for (const [form, houses] of HOUSES) {
      expect(houses.length, form).toBe(40);
      for (const h of houses) {
        write([h]);
        const spots = [h.look.porch, h.laundry].filter((s) => s !== null).map((s) => spotBox(h, s));
        const boxes = [houseBox(h), ...spots];
        const out: string[] = [];
        let top = 0;
        for (let i = 0; i < writer.vertices; i++) {
          const [x, y, z] = writer.position.slice(i * 3, i * 3 + 3) as unknown as [number, number, number];
          top = Math.max(top, y);
          // Within a hand's breadth: a gutter, a ridge's end and a swinging sheet reach that far over.
          const inside = boxes.some((b) => x > b.x0 - 0.3 && x < b.x1 + 0.3 && -z > b.lateral0 - 0.3 && -z < b.lateral1 + 0.3);
          if (!inside || y < -1e-6) out.push(`${x - h.x}, ${y}, ${-z - h.lateral}`);
        }
        expect(out, `${form} turned ${h.rotation}`).toEqual([]);
        const ridge = h.height + (h.look.aerial && h.lateral < HOUSE_DETAIL.nearM ? HOUSE_AERIAL_M * h.scale : 0);
        expect(top, form).toBeLessThanOrEqual(ridge + 0.05);
        expect(top, form).toBeGreaterThan(ridge - 0.5);
      }
    }
  });

  it('ends every wall and timber under the roof over it, on all four sides (#331)', () => {
    const bandsOf = (of: Record<string, KawaraBand>): readonly (readonly [number, number])[] => Object.values(of).map((b) => [houseBand(b).v0 - 1e-6, houseBand(b).v1 + 1e-6]);
    const [walls, roofs] = [bandsOf(WALL_BANDS), bandsOf(ROOF_BANDS)];
    const timber = housePaint('woodDark');
    const { position: p, normal: n, uv } = writer;
    const within = (v: number[], bands: typeof walls): boolean => bands.some(([v0, v1]) => v.every((i) => uv[i * 2 + 1]! > v0 && uv[i * 2 + 1]! < v1));
    for (const [form, houses] of HOUSES) {
      const looks = new Map(houses.map((h) => [`${h.look.walls} ${h.look.roof}`, h]));
      for (const h of looks.values()) for (const quarter of [0, 1, 2, 3]) {
        // A porch's own roof runs into the wall: the house by itself, each side of it to the line in turn.
        write([{ ...h, lateral: 30, rotation: h.rotation + (quarter * Math.PI) / 2, look: { ...h.look, porch: null }, laundry: null }]);
        const all = HOUSE_PARTS.flatMap((_, part) => trianglesOf(writer, part));
        const over = all.filter((v) => n[v[0]! * 3 + 1]! > 0.3 && within(v, roofs)).map((v) => v.map((i) => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!] as const));
        expect(over.length, form).toBeGreaterThan(1);
        const stands = all.filter((v) => Math.abs(n[v[0]! * 3 + 1]!) < 0.01 && (within(v, walls) || v.every((i) => Math.abs(uv[i * 2]! - timber[0]) + Math.abs(uv[i * 2 + 1]! - timber[1]) < 1e-6)));
        // Its corners, and three places along each of its edges.
        for (const v of stands) for (let s = 0; s < 12; s++) {
          const [i, j, t] = [v[Math.floor(s / 4)]!, v[(Math.floor(s / 4) + 1) % 3]!, (s % 4) / 4];
          const [x, y, z] = [0, 1, 2].map((k) => p[i * 3 + k]! + (p[j * 3 + k]! - p[i * 3 + k]!) * t) as [number, number, number];
          // The heights of the roofs over the point, a hand's breadth in from their edges.
          const heights = over.flatMap(([a, b, c]) => {
            const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = [a!, b!, c!];
            const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
            const u = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / area;
            const v = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / area;
            const height = [Math.hypot(cx - bx, cz - bz), Math.hypot(cx - ax, cz - az), Math.hypot(bx - ax, bz - az)].map((side) => Math.abs(area) / side);
            // From each side, but the one two triangles of a slope share.
            return Math.min((1 - u - v) * height[0]!, u * height[1]!, v * height[2]!) > 0.1 * h.scale ? [ay + (by - ay) * u + (cy - ay) * v] : [];
          }).sort((s, t) => s - t);
          // A wall that comes up through a lower roof goes on to the one above, as in the corner of two wings.
          const next = heights.find((y1) => y1 > y - 0.002);
          if (heights.length > 0) expect(next, `${form} ${h.look.walls} ${quarter}: ${(y - heights.at(-1)!).toFixed(3)} m over its roof`).toBeDefined();
        }
      }
    }
  });

  it('turns every face out, with unit normals and texture coordinates inside its band', () => {
    const bands = Object.values(KAWARA_BANDS);
    for (const houses of HOUSES.values()) {
      write(houses.slice(0, 12));
      const { position: p, normal: n, uv } = writer;
      for (let part = 0; part < HOUSE_PARTS.length; part++) {
        for (const [a, b, c] of trianglesOf(writer, part) as [number, number, number][]) {
          const e = (i: number, j: number, k: number): number => p[i * 3 + k]! - p[j * 3 + k]!;
          const cross = [e(b, a, 1) * e(c, a, 2) - e(b, a, 2) * e(c, a, 1), e(b, a, 2) * e(c, a, 0) - e(b, a, 0) * e(c, a, 2), e(b, a, 0) * e(c, a, 1) - e(b, a, 1) * e(c, a, 0)];
          const area = Math.hypot(...cross);
          if (area < 1e-6) continue;
          expect((cross[0]! * n[a * 3]! + cross[1]! * n[a * 3 + 1]! + cross[2]! * n[a * 3 + 2]!) / area).toBeGreaterThan(0.98);
          // Its three corners in one band's rows, so it never samples a neighbour's; a sheet of washing's row, and that of a plant in a pot, is its v's fraction (#348, #369).
          const rowOf = (v: number): number => (1 - (v < 0 ? v - Math.floor(v) : v)) * KAWARA_ATLAS_HEIGHT;
          const rows = [a, b, c].map((i) => rowOf(uv[i * 2 + 1]!));
          expect(bands.some(([r0, r1]) => rows.every((r) => r >= r0 && r <= r1)), `rows ${rows}`).toBe(true);
        }
      }
    }
  });

  it('lays no face over another nearer than the depth buffer tells apart, as far out as each stands (#244)', () => {
    const torn: string[] = [];
    const farthest = Math.max(...[...HOUSES.values()].flat().map((h) => h.lateral));
    for (const [form, houses] of HOUSES) {
      for (const lateral of [HOUSE_DETAIL.nearM - 0.1, HOUSE_DETAIL.midM - 0.1, farthest]) {
        for (const h of houses.slice(0, 24)) {
          write([{ ...h, lateral }]);
          const most = tornArea(2 * depthStep(lateral));
          if (most > 0.05) torn.push(`${form} at ${lateral.toFixed(0)} m: ${most.toFixed(2)} m²`);
        }
      }
    }
    const things = Array.from({ length: 120 }, (_, k) => generateChunk(7, k).middle);
    const [greenhouses, farmThings, fieldThings, yardThings] = [things.flatMap((m) => m.greenhouses), things.flatMap((m) => m.farmThings), things.flatMap((m) => m.fieldThings), things.flatMap((m) => m.yardThings)];
    const alone = (name: string, lateral: number): void => {
      const most = tornArea(2 * depthStep(lateral));
      if (most > 0.05) torn.push(`${name} at ${lateral.toFixed(0)} m: ${most.toFixed(2)} m²`);
    };
    for (const g of greenhouses.slice(0, 20)) alone('greenhouse', (fillHouses(geometry, writer, [], [g]), g.lateral));
    for (const t of farmThings.slice(0, 20)) alone(t.kind, (fillHouses(geometry, writer, [], [], [t]), t.lateral));
    for (const t of fieldThings.slice(0, 40)) alone(t.kind, (fillHouses(geometry, writer, [], [], [], [t]), t.lateral));
    for (const t of yardThings.slice(0, 80)) alone(t.kind, (fillHouses(geometry, writer, [], [], [], [], [t]), t.lateral));
    expect([...new Set(torn)]).toEqual([]);
  });

  it('builds a house by its distance: under 2,000 triangles before the window (#68), a tenth of that far out, and its fittings only near', () => {
    let near = 0;
    let far = 0;
    let count = 0;
    for (const [form, houses] of HOUSES) {
      for (const h of houses) {
        const at = (lateral: number): number[] => {
          write([{ ...h, lateral, look: { ...h.look, porch: null }, laundry: null }]);
          return [...writer.triangles];
        };
        const sum = (t: number[]): number => t.reduce((a, b) => a + b);
        const [close, middle, distant] = [at(30), at(60), at(120)] as const;
        write([{ ...h, lateral: 30 }]);
        const most = sum([...writer.triangles]);
        expect(most, form).toBeLessThanOrEqual(700);
        expect(sum(middle), form).toBeLessThanOrEqual(sum(close));
        expect(sum(distant), form).toBeLessThanOrEqual(sum(middle));
        expect(sum(distant), form).toBeLessThanOrEqual(150);
        near += sum(close);
        far += sum(distant);
        count++;
      }
    }
    expect(near / count).toBeGreaterThan(200);
    expect(far / count).toBeLessThan(100);
  });

  it('fits a chunk’s houses in 80% of its room, over many seeds, dropping no face, its greenhouses and what stands about the farms and the yards with them', () => {
    let vertices = 0;
    let triangles = 0;
    for (let seed = 0; seed < 12; seed++) {
      for (let k = -10; k < 140; k++) {
        const { houses, greenhouses, farmThings, fieldThings, yardThings } = generateChunk(seed * 7919 + 3, k).middle;
        if (houses.length + greenhouses.length + farmThings.length + fieldThings.length + yardThings.length === 0) continue;
        triangles = Math.max(triangles, fillHouses(geometry, writer, houses, greenhouses, farmThings, fieldThings, yardThings));
        vertices = Math.max(vertices, writer.vertices);
      }
    }
    expect(vertices).toBeLessThanOrEqual(0.8 * MAX_HOUSE_VERTICES);
    expect(vertices).toBeGreaterThan(0.3 * MAX_HOUSE_VERTICES);
    expect(triangles).toBeLessThanOrEqual(0.8 * MAX_HOUSE_TRIANGLES);
    expect(triangles).toBeGreaterThan(0.3 * MAX_HOUSE_TRIANGLES);
  });

  it('hangs its washing out by day in clear weather, and takes all of it in, house by house, in rain and by dusk, its poles left (#348)', () => {
    /** The washing of the written house: each corner's `v`, and its moment. */
    const sheets = (): number[] => Array.from({ length: writer.vertices }, (_, i) => writer.uv[i * 2 + 1]!).filter((v) => washingIn(v, 0, 0) !== null);
    const firstOf = (v: readonly number[], at: (v: number, x: number) => number): number => {
      for (let x = 0; x <= 1; x += 0.002) if (v.some((w) => at(w, x) > 0)) return x;
      return Infinity;
    };
    const moments = new Set<number>();
    let hung = 0;
    for (const houses of HOUSES.values()) {
      for (const h of houses.filter((h) => h.laundry)) {
        write([{ ...h, lateral: 30 }]);
        const all = sheets();
        if (all.length === 0) continue;
        hung++;
        for (const v of all) {
          // By the clear day and the golden hour as it always was.
          for (const hour of [SUMMER_DAY, GOLDEN_HOUR]) expect(washingIn(v, 0, hour.lampsOn)!.in).toBe(0);
          for (const hour of [DUSK, NIGHT]) expect(washingIn(v, 0, hour.lampsOn)!.in).toBe(1);
          // In under the thinnest rain that falls for long (config.ts, RAIN_BREAK), whatever the hour.
          expect(washingIn(v, Math.min(2 * RAIN_BREAK.rain, 1), 0)!.in).toBe(1);
        }
        moments.add(firstOf(all, (v, x) => washingIn(v, x, 0)!.in));
        // A sheet's upper corners are on the pole and its lower ones as far under it as they are written.
        const ys = Array.from({ length: writer.vertices }, (_, i) => i).filter((i) => washingIn(writer.uv[i * 2 + 1]!, 0, 0) !== null);
        for (const i of ys) expect(writer.position[i * 3 + 1]! + washingIn(writer.uv[i * 2 + 1]!, 0, 0)!.drop).toBeCloseTo(1.95 * h.scale, 1);
      }
    }
    expect(hung).toBeGreaterThan(30);
    // Not all at one moment.
    expect(moments.size).toBeGreaterThan(10);
  });

  it('has the leaves and flowers of its potted plants written as such, for winter to take them in, and their pots not (#369)', () => {
    const plant = (['leaf', 'leafDark', 'flowerPink', 'flowerYellow'] as const).map(housePaint);
    const is = (i: number, [u, v]: readonly [number, number]): boolean => writer.uv[i * 2] === Math.fround(u) && writer.uv[i * 2 + 1] === Math.fround(v);
    let potted = 0;
    for (const houses of HOUSES.values()) {
      for (const h of houses) {
        write([{ ...h, lateral: 30 }]);
        const all = Array.from({ length: writer.vertices }, (_, i) => i);
        const taken = all.filter((i) => writer.uv[i * 2 + 1]! < tenderV(1));
        if (taken.length > 0) potted++;
        for (const i of taken) expect(plant.some(([u, v]) => is(i, [u, tenderV(v)]))).toBe(true);
        // No flower is left standing; of the leaves' paints other things are painted too.
        for (const i of all) expect(is(i, plant[2]!) || is(i, plant[3]!)).toBe(false);
      }
    }
    expect(potted).toBeGreaterThan(20);
  });

  it('takes in what hangs on a yard’s drying poles, too, each yard’s at its own moment (#348)', () => {
    const from = new Set<number>();
    for (let k = 0; k < 120; k++) {
      for (const t of generateChunk(7, k).middle.yardThings.filter((t) => t.kind === 'poles' && t.look <= 0.55)) {
        fillHouses(geometry, writer, [], [], [], [], [{ ...t, lateral: 30 }]);
        const v = Array.from({ length: writer.vertices }, (_, i) => writer.uv[i * 2 + 1]!).filter((v) => washingIn(v, 0, 0) !== null);
        expect(v.length).toBeGreaterThanOrEqual(4);
        for (const w of v) {
          expect(washingIn(w, 0, SUMMER_DAY.lampsOn)!.in).toBe(0);
          expect(washingIn(w, 1, 0)!.in).toBe(1);
        }
        from.add([...Array(200).keys()].find((x) => washingIn(v[0]!, x / 1000, 0)!.in > 0)!);
      }
    }
    expect(from.size).toBeGreaterThan(3);
  });

  it('has a boarded storehouse’s window whole in the white over its boards, with a dark line round its shutters (#349)', () => {
    const paintOf = (i: number): string => `${writer.uv[i * 2]!} ${writer.uv[i * 2 + 1]!}`;
    const of = (name: 'white' | 'woodDark'): string => housePaint(name).map(Math.fround).join(' ');
    let seen = 0;
    for (const h of HOUSES.get('board')!) {
      write([{ ...h, lateral: 30, scale: 1, rotation: Math.PI / 2 }]);
      // What is painted on its gable, the side turned to the line, flat to it and under the verge.
      const faces = trianglesOf(writer, HOUSE_PARTS.indexOf('face')).filter((t) => t.every((i) => writer.normal[i * 3 + 2]! > 0.99 && writer.position[i * 3 + 1]! > 3)).filter((t) => t.every((i) => Math.abs(writer.position[i * 3]! - h.x) < 1));
      const ys = (name: 'white' | 'woodDark'): number[] => faces.filter((t) => paintOf(t[0]!) === of(name)).flatMap((t) => t.map((i) => writer.position[i * 3 + 1]!));
      const [white, dark] = [ys('white'), ys('woodDark')];
      if (white.length === 0) continue;
      seen++;
      expect(Math.min(...white, ...dark)).toBeGreaterThan(3.7);
      expect(Math.min(...dark)).toBeLessThan(Math.min(...white));
      expect(Math.max(...dark)).toBeGreaterThan(Math.max(...white));
    }
    expect(seen).toBeGreaterThan(5);
  });

  it('lights no window by day, a few by the golden hour, and more on into the night (#194)', () => {
    const cells = (['sash4Lit', 'sash2Lit', 'smallLit'] as const).map(houseCell);
    // And by day as a shower closes the sky over, or leaves it (#347).
    const clouded = [0.07, 0.4, 1].map((cover) => closeOverInto({ clear: SUMMER_DAY, rainy: RAINY_DAY }, cover, createHour(NIGHT)));
    const hours = [SUMMER_DAY, GOLDEN_HOUR, DUSK, NIGHT, ...clouded, RAINY_DAY].map((h) => h.lampsOn);
    const lit = hours.map(() => 0);
    let homes = 0;
    for (const houses of HOUSES.values()) {
      for (const h of houses) {
        if (h.type !== 'storehouse') homes++;
        write([h]);
        for (let i = 0; i < writer.vertices; i++) {
          const u = writer.uv[i * 2]!;
          const v = writer.uv[i * 2 + 1]!;
          // A window's lamplight is only ever the lamp's own: no picture of it is there at every hour.
          expect(cells.some((c) => u > c.u0 && u < c.u1 && v > c.v0 && v < c.v1)).toBe(false);
          const on = lampOnAt(u);
          // Glass that never lights has no lit picture (HOUSE_LAMPS' last): its u says when all the same.
          if (on !== null && DARK > Math.floor((-Math.floor(u) - 64) / 36)) hours.forEach((hour, k) => { if (on <= hour) lit[k]!++; });
        }
      }
    }
    // Panes that never light hold the hour's sky at every hour: a lamp with any light would hide it.
    expect(HOUSE_LAMPS[DARK]!.toArray()).toEqual([0, 0, 0, 0]);
    // Four corners a window.
    expect(lit[0]).toBe(0);
    expect(lit[1]! / 4 / homes).toBeGreaterThan(0.1);
    expect(lit[1]! / 4 / homes).toBeLessThan(1);
    expect(lit[2]).toBeGreaterThan(2 * lit[1]!);
    expect(lit[3]).toBeGreaterThan(1.3 * lit[2]!);
    expect(lit.slice(4, 6)).toEqual([0, 0]);
    expect(lit[6]).toBe(lit[7]);
    expect(lit[7]).toBeGreaterThan(lit[1]!);
  });

  it('writes nothing for a chunk without houses', () => {
    expect(write([])).toBe(0);
    expect(writer.vertices).toBe(0);
  });
});

describe('the houses’ atlas', () => {
  const atlas = getBakedTextures().kawara.image as unknown as Raster;
  /** Mean sRGB of a band's rows. */
  const mean = (band: KawaraBand): [number, number, number] => {
    const [r0, r1] = KAWARA_BANDS[band];
    const out: [number, number, number] = [0, 0, 0];
    for (let i = r0 * atlas.width; i < r1 * atlas.width; i++) for (let c = 0; c < 3; c++) out[c]! += atlas.data[i * 4 + c]! / ((r1 - r0) * atlas.width);
    return out;
  };

  it('paints each wall and roof finish apart from the others, so neighbours differ at a glance', () => {
    for (const bands of [Object.values(WALL_BANDS), Object.values(ROOF_BANDS)]) {
      for (const a of bands) for (const b of bands) {
        if (a === b) continue;
        const [p, q] = [mean(a), mean(b)];
        expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), `${a} and ${b}`).toBeGreaterThan(20);
      }
    }
  });

  it('lets the glint across a window’s glass come and go over a few texels, so its slant has no steps on a large screen (#331)', () => {
    const { u0, u1, v0, v1 } = houseCell('sash2');
    const [x0, x1, y0, y1] = [u0 * atlas.width, u1 * atlas.width, (1 - v1) * atlas.height, (1 - v0) * atlas.height].map(Math.round) as [number, number, number, number];
    const luma = (x: number, y: number): number => atlas.data[(y * atlas.width + x) * 4]! + atlas.data[(y * atlas.width + x) * 4 + 1]! + atlas.data[(y * atlas.width + x) * 4 + 2]!;
    // Its one pane and the other, inside the frame and the bar between them; the dark half, where the glint stands out.
    const middle = (x0 + x1) / 2;
    let rows = 0;
    for (let y = Math.round((y0 + y1) / 2) + 2; y < y1 - 6; y++) {
      const row = Array.from({ length: x1 - x0 }, (_, i) => x0 + i).filter((x) => x > x0 + 4 && x < x1 - 5 && Math.abs(x + 0.5 - middle) > 3);
      const lit = row.map((x) => luma(x, y));
      const most = Math.max(...lit) - Math.min(...lit);
      if (most < 30) continue;
      rows++;
      row.forEach((x, i) => row[i + 1] === x + 1 && expect(Math.abs(lit[i + 1]! - lit[i]!) / most, `${x}, ${y}`).toBeLessThan(0.6));
    }
    expect(rows).toBeGreaterThan(5);
  });

  it('gives off light from the lit windows (its alpha), warm and brightest at the lamp, and faintly from a greenhouse’s film, alone', () => {
    const glow = (x: number, y: number): number => 255 - atlas.data[(y * atlas.width + x) * 4 + 3]!;
    const lit = ['sash4Lit', 'sash2Lit', 'smallLit'] as const;
    const inside = new Uint8Array(atlas.width * atlas.height);
    for (const name of lit) {
      const { u0, u1, v0, v1 } = houseCell(name);
      let most = 0;
      for (let y = Math.floor((1 - v1) * atlas.height); y < (1 - v0) * atlas.height; y++) {
        for (let x = Math.floor(u0 * atlas.width); x < u1 * atlas.width; x++) {
          inside[y * atlas.width + x] = 1;
          most = Math.max(most, glow(x, y));
          const i = (y * atlas.width + x) * 4;
          if (glow(x, y) > 128) expect(atlas.data[i]!).toBeGreaterThan(atlas.data[i + 2]! + 60);
        }
      }
      expect(most, name).toBeGreaterThan(230);
    }
    // The sun coming through a greenhouse's film: well under half a lamp's, and more of it high up than at its foot.
    for (const name of ['film', 'filmWorn'] as const) {
      const { u0, u1, v0, v1 } = houseCell(name);
      const [x0, x1, y0, y1] = [Math.floor(u0 * atlas.width), Math.floor(u1 * atlas.width), Math.floor((1 - v1) * atlas.height), Math.floor((1 - v0) * atlas.height)];
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          inside[y * atlas.width + x] = 1;
          expect(glow(x, y)).toBeLessThan(90);
        }
      }
      expect(glow(x0 + 4, y0 + 2), name).toBeGreaterThan(glow(x0 + 4, y1) + 20);
    }
    for (let i = 0; i < inside.length; i++) if (!inside[i]) expect(atlas.data[i * 4 + 3]).toBe(255);
    // Its colours are the palette's, dark to light.
    const luma = (c: number): number => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11;
    for (const list of [VILLAGE.kawaraSilver, VILLAGE.kawaraBrown, VILLAGE.tinRed, VILLAGE.tinBlue, VILLAGE.yakisugi, VILLAGE.boards, VILLAGE.ochre, VILLAGE.mortar, FOREST.bark]) {
      expect([...list].map(luma)).toEqual([...list].map(luma).sort((a, b) => a - b));
    }
    expect(houseBand('roof').v1).toBeGreaterThan(houseBand('roof').v0);
  });
});
