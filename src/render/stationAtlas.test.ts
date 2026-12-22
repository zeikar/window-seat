import { describe, expect, it } from 'vitest';
import { STATION } from '../palette';
import type { Raster } from './bake';
import { bandCell, glossCell, paintCell, paintStationAtlas, panelCell, DECK_PANELS, STATION_ATLAS_SIZE, STATION_BANDS, stationRowSurface, type AtlasCell, type StationBand } from './stationAtlas';

const atlas = paintStationAtlas(3, 5);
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
    expect(paintStationAtlas(3, 5).data).toEqual(atlas.data);
    expect(paintStationAtlas(4, 5).data).not.toEqual(atlas.data);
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

  it('keeps its cells apart, inside the atlas', () => {
    const cells = [glossCell('vending'), glossCell('notice'), glossCell('bin')];
    for (const c of cells) {
      expect(c.u0).toBeGreaterThanOrEqual(0);
      expect(c.u1).toBeLessThanOrEqual(1);
    }
    cells.sort((a, b) => a.u0 - b.u0);
    for (let i = 0; i + 1 < cells.length; i++) expect(cells[i]!.u1).toBeLessThan(cells[i + 1]!.u0);
    expect(paintCell('frame').u1).toBeLessThanOrEqual(1);
  });
});
