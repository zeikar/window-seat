import { describe, expect, it } from 'vitest';
import { DRAWN, STATION } from '../palette';
import { FRONT_CELLS, FRONT_NAMES, frontHeight, MATTE_FROM } from './fronts/layout';
import { machineBody } from './fronts/machineMesh';
import type { Raster } from './bake';
import { bandCell, frontCell, frontPart, paintCell, paintStationAtlas, panelCell, DECK_PANELS, STATION_ATLAS_HEIGHT, STATION_ATLAS_SIZE, STATION_BANDS, STATION_MAP_SCALE, STATION_MATTE_BELOW, STATION_MATTE_UV, STATION_PLAIN_UV, stationRowSurface, type AtlasCell, type StationBand } from './stationAtlas';

const atlas = paintStationAtlas(3);
/** The mean colour (and relief) over a cell. */
function mean(r: Raster, { u0, u1, v0, v1 }: AtlasCell): [number, number, number, number] {
  const sum = [0, 0, 0, 0];
  let n = 0;
  for (let y = Math.ceil((1 - v1) * r.height); y < Math.floor((1 - v0) * r.height); y++) {
    for (let x = Math.ceil(u0 * r.width); x < Math.floor(u1 * r.width); x++, n++) for (let c = 0; c < 4; c++) sum[c]! += r.data[(y * r.width + x) * 4 + c]!;
  }
  return sum.map((s) => s / n) as [number, number, number, number];
}
const near = (a: readonly number[], hex: number, within: number): void => {
  [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].forEach((v, i) => expect(Math.abs(a[i]! - v), `channel ${i}`).toBeLessThan(within));
};

describe('the station trim atlas', () => {
  it('is deterministic, and its bands fill it without overlap, on whole texels of its half-size maps', () => {
    expect(paintStationAtlas(3).data).toEqual(atlas.data);
    expect(paintStationAtlas(4).data).not.toEqual(atlas.data);
    let row = 0;
    for (const [r0, r1] of Object.values(STATION_BANDS)) {
      expect(r0).toBe(row);
      expect(r0 % 2).toBe(0);
      row = r1;
    }
    expect(row).toBe(STATION_ATLAS_SIZE);
    for (const band of Object.keys(STATION_BANDS) as StationBand[]) expect(stationRowSurface(STATION_BANDS[band][0])).toBe(stationRowSurface(STATION_BANDS[band][1] - 1));
  });

  it('paves in yellow, with raised dots and bars', () => {
    for (const band of ['dots', 'guide'] as const) {
      const [r, g, b, relief] = mean(atlas, bandCell(band));
      expect(r).toBeGreaterThan(g);
      expect(g - b).toBeGreaterThan(90);
      expect(relief).toBeGreaterThan(135);
    }
  });

  it('weathers its concrete and roof only a little: each panel stays near its palette colour, and differs from the others', () => {
    const slabs = Array.from({ length: DECK_PANELS }, (_, i) => mean(atlas, panelCell('deck', i)));
    for (const slab of slabs) near(slab, STATION.platform, 26);
    expect(new Set(slabs.map((s) => s.map(Math.round).join())).size).toBe(DECK_PANELS);
    near(mean(atlas, panelCell('face', 0)), STATION.platform, 60);
    near(mean(atlas, panelCell('roof', 0)), STATION.roof, 40);
    near(mean(atlas, paintCell('leaf')), STATION.leaf, 1);
  });

  it('stands in flat colours for what is drawn on canvases, until it is, and gives no light from its bands', () => {
    near(mean(atlas, frontCell('bin')), DRAWN.bin.body[0], 1);
    const body = machineBody('red');
    const spot = (Math.floor((1 - body.v0) * STATION_ATLAS_HEIGHT) * STATION_ATLAS_SIZE + Math.floor(body.u0 * STATION_ATLAS_SIZE)) * 4;
    near([...atlas.data.slice(spot, spot + 3)], DRAWN.machines.red.body[0], 1);
    // The middle of the gloss band's free part, where the maps are taken from for all of it (surface.ts).
    const [u, v] = STATION_PLAIN_UV;
    const row = Math.floor((1 - v) * STATION_ATLAS_SIZE);
    expect(row).toBeGreaterThan(STATION_BANDS.gloss[0] + 2);
    expect(row).toBeLessThan(STATION_BANDS.gloss[1] - 2);
    const at = (row * STATION_ATLAS_SIZE + Math.floor(u * STATION_ATLAS_SIZE)) * 4;
    const relief = atlas.data[at + 3];
    for (const step of [-8, -4, 4, 8]) expect(atlas.data[at + step + 3]).toBe(relief);
    // What is old, an old tree's bark first, and it alone, takes them from the concrete.
    expect(stationRowSurface(Math.floor((1 - STATION_MATTE_UV[1]) * STATION_ATLAS_SIZE))).toBe('concrete');
    for (const name of FRONT_NAMES) {
      const c = frontCell(name);
      const [low, high] = [c.v0, c.v1].map((y) => 1 - (1 - y) * STATION_MAP_SCALE) as [number, number];
      if (FRONT_CELLS[name][1] >= MATTE_FROM) expect(high).toBeLessThan(STATION_MATTE_BELOW);
      else expect(low).toBeGreaterThan(STATION_MATTE_BELOW);
    }
  });

  it('keeps its cells apart, inside the atlas', () => {
    // What is drawn on canvases lies under the bands (fronts/layout.test.ts has them apart from each other).
    const under = 1 - STATION_ATLAS_SIZE / STATION_ATLAS_HEIGHT;
    for (const name of FRONT_NAMES) {
      const c = frontCell(name);
      expect(c.u0).toBeGreaterThanOrEqual(0);
      expect(c.u1).toBeLessThanOrEqual(1);
      expect(c.v0).toBeGreaterThanOrEqual(0);
      expect(c.v1).toBeLessThanOrEqual(under);
      expect(frontPart(name, [0, 0, FRONT_CELLS[name][4], frontHeight(name)])).toEqual({ u0: expect.closeTo(c.u0, 2), u1: expect.closeTo(c.u1, 2), v0: expect.closeTo(c.v0, 2), v1: expect.closeTo(c.v1, 2) });
    }
    expect(bandCell('gloss').v0).toBeGreaterThanOrEqual(under - 1e-9);
    expect(paintCell('frame').u1).toBeLessThanOrEqual(1);
  });
});
