import { describe, expect, it } from 'vitest';
import { HOUSE_AERIAL_M, HOUSE_DETAIL } from '../config';
import { DUSK, FOREST, GOLDEN_HOUR, NIGHT, SUMMER_DAY, VILLAGE } from '../palette';
import { generateChunk } from '../world/generate';
import { HOUSE_FORMS, type HouseForm } from '../world/houseLooks';
import { houseBox, spotBox, type House } from '../world/villages';
import { getBakedTextures, KAWARA_ATLAS_HEIGHT, KAWARA_BANDS, type KawaraBand, type Raster } from './bake';
import { houseBand, houseCell, ROOF_BANDS, WALL_BANDS } from './houseAtlas';
import { HOUSE_LAMPS, HOUSE_PARTS, type HouseWriter } from './houseMesh';
import { lampOnAt } from './surface';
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
          // Its three corners in one band's rows, so it never samples a neighbour's.
          const rows = [a, b, c].map((i) => (1 - uv[i * 2 + 1]!) * KAWARA_ATLAS_HEIGHT);
          expect(bands.some(([r0, r1]) => rows.every((r) => r >= r0 && r <= r1)), `rows ${rows}`).toBe(true);
        }
      }
    }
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

  it('lights no window by day, a few by the golden hour, and more on into the night (#194)', () => {
    const cells = (['sash4Lit', 'sash2Lit', 'smallLit'] as const).map(houseCell);
    const hours = [SUMMER_DAY, GOLDEN_HOUR, DUSK, NIGHT].map((h) => h.lampsOn);
    const lit = [0, 0, 0, 0];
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

  it('gives off light from the lit windows (its alpha), warm and brightest at the lamp, faintly from a greenhouse’s film, and from a vending machine’s front, alone', () => {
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
    // A vending machine's front: its window and its body, by night (#139).
    for (const band of ['vendingDeep', 'vendingPale'] as const) {
      const [r0, r1] = KAWARA_BANDS[band];
      let most = 0;
      for (let y = r0; y < r1; y++) {
        for (let x = 0; x < atlas.width; x++) {
          inside[y * atlas.width + x] = 1;
          most = Math.max(most, glow(x, y));
        }
      }
      expect(most, band).toBeGreaterThan(200);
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
