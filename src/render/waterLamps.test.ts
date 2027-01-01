import { describe, expect, it } from 'vitest';
import { CAMERA_HEIGHT, CHUNK_LENGTH } from '../config';
import { farVillageAt, farVillageFrom } from '../world/farVillages';
import { generateChunk, paddyShade } from '../world/generate';
import { landUseAt, landUseIn } from '../world/landuse';
import { channelEdges, RIVER_ROWS, riverRow, riverValley, waterHeight } from '../world/river';
import { featuresIn } from '../world/line';
import { ALL_WAYS, edgeScreen, farTreeScreen, houseScreens, litWindows, mirroredLevel, openWays, strokeSpan, treeScreen, WATER_LAMP, watersIn, watersUnder, WAYS } from './waterLamps';
import { riceGrowth } from './vegetation/riceRows';

describe('the water a lamp stands over (#305)', () => {
  it('is flooded paddy, never a full field, a levee, a track or dry land', () => {
    let seen = 0;
    for (const seed of [7, 42, 71]) {
      for (const w of watersIn(seed, 0, 6000).filter((w) => w.level === 0 && w.far === 0)) {
        seen++;
        for (let k = 0; k <= 10; k++) {
          for (const lateral of [w.lateral0, (w.lateral0 + w.lateral1) / 2, w.lateral1]) {
            const x = w.x0 + (w.x1 - w.x0) * (k / 10);
            const at = landUseAt(seed, x, lateral);
            expect(at?.kind, `${x}, ${lateral}`).toBe('paddy');
            expect(riceGrowth(paddyShade(seed, at as Parameters<typeof paddyShade>[1], 0))).toBeLessThanOrEqual(WATER_LAMP.covered);
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(30);
  });

  it('has every flooded paddy in it, whichever stretch is asked for', () => {
    const [from, to] = [16_000, 20_000];
    const waters = watersIn(71, from, to);
    for (const p of landUseIn(71, from, to).parcels) {
      if (p.kind !== 'paddy' || riceGrowth(paddyShade(71, p, 0)) > WATER_LAMP.covered) continue;
      const [x, lateral] = [(p.x0 + p.x1) / 2, (p.lateral0 + p.lateral1) / 2];
      expect(waters.filter((w) => w.x0 < x && x < w.x1 && w.lateral0 < lateral && lateral < w.lateral1)).toHaveLength(1);
    }
  });

  it('is every paddy in spring, and only the rivers in autumn and winter (#362)', () => {
    for (const [seed, from, to] of [[71, 16_000, 20_000], [42, 12_000, 14_000]] as const) {
      const rivers = watersIn(seed, from, to).filter((w) => w.level !== 0 || w.far !== 0);
      for (const season of ['autumn', 'winter'] as const) expect(watersIn(seed, from, to, season), season).toEqual(rivers);
      const spring = watersIn(seed, from, to, 'spring');
      for (const p of landUseIn(seed, from, to).parcels) {
        if (p.kind !== 'paddy') continue;
        const [x, lateral] = [(p.x0 + p.x1) / 2, (p.lateral0 + p.lateral1) / 2];
        expect(spring.filter((w) => w.x0 < x && x < w.x1 && w.lateral0 < lateral && lateral < w.lateral1)).toHaveLength(1);
      }
    }
    expect(watersIn(42, 12_000, 14_000, 'winter').length).toBeGreaterThan(0);
  });

  it('is a river between its banks, as high at both ends of each row as its water is drawn', () => {
    let weirs = 0;
    for (const [seed, from, to] of [[42, 12_600, 13_000], [42, 26_000, 26_300], [7, 19_700, 20_000]] as const) {
      const bridge = featuresIn(seed, from, to).find((f) => f.kind === 'bridge')!;
      const valley = riverValley(seed, bridge);
      const drawn = RIVER_ROWS.map((_, r) => riverRow(valley, r));
      const river = watersIn(seed, bridge.start, bridge.end).filter((w) => w.level !== 0 || w.far !== 0);
      expect(river.length).toBeGreaterThan(8);
      for (const w of river) {
        for (const [lateral, height] of [[w.lateral0, w.level], [w.lateral1, w.far]] as const) {
          // On a row of the river's own grid, between which its water is flat.
          expect(drawn).toContain(lateral);
          expect(height).toBe(waterHeight(valley, lateral));
          const [e0, e1] = channelEdges(valley, lateral);
          expect(w.x0).toBeGreaterThan(e0);
          expect(w.x1).toBeLessThan(e1);
        }
        // None of it is a fall.
        expect(w.far - w.level).toBeLessThan(WATER_LAMP.steep * (w.lateral1 - w.lateral0) + 1e-9);
      }
      if (!valley.weir) continue;
      weirs++;
      expect(river.some((w) => w.lateral1 === valley.weir!.lateral)).toBe(false);
    }
    expect(weirs).toBeGreaterThan(0);
  });
});

describe('a lamp’s stroke', () => {
  const lamp = { x: 100, lateral: 120, y: 2, w: 0.8 };
  it('lies between the lamp and the train, about where the lamp is mirrored, and is longer in the rain', () => {
    const [far, near] = strokeSpan(lamp, 0, CAMERA_HEIGHT, 0);
    const mirrored = (lamp.lateral * CAMERA_HEIGHT) / (CAMERA_HEIGHT + lamp.y);
    expect(far).toBeLessThan(lamp.lateral);
    expect(far).toBeGreaterThan(mirrored);
    expect(near).toBeLessThan(mirrored);
    expect(near).toBeGreaterThan(0);
    const wet = strokeSpan(lamp, 0, CAMERA_HEIGHT, 1);
    expect(wet[0]).toBe(far);
    expect(wet[1]).toBeLessThan(near);
  });

  it('finds the waters it falls on, and none behind the lamp, too near the train or too far aside', () => {
    const water = (x0: number, x1: number, lateral0: number, lateral1: number) => ({ x0, x1, lateral0, lateral1, level: 0, far: 0, share: 1 });
    const before = water(60, 140, 50, 90);
    const all = [before, water(60, 140, 125, 150), water(60, 140, 20, 24), water(300, 380, 50, 90)];
    expect(watersUnder(lamp, all, CAMERA_HEIGHT)).toEqual([before]);
  });

  it('is none where all its water together shows only a dash of it', () => {
    const strip = { x0: 60, x1: 140, lateral0: 80, lateral1: 84, level: 0, far: 0, share: 1 };
    expect(watersUnder(lamp, [strip], CAMERA_HEIGHT)).toEqual([]);
    expect(watersUnder(lamp, [strip, { ...strip, lateral0: 50, lateral1: 78 }], CAMERA_HEIGHT)).toHaveLength(2);
  });

  it('is broken in all of a river as in the water it is mirrored in', () => {
    const row = (lateral0: number, lateral1: number, level: number) => ({ x0: 60, x1: 140, lateral0, lateral1, level, far: level + 0.4, share: 1 });
    const rows = [row(40, 60, -2), row(60, 85, -1.5), row(85, 110, -1)];
    expect(mirroredLevel(lamp, rows, CAMERA_HEIGHT)).toBeCloseTo(-1.3, 6);
    expect(mirroredLevel(lamp, [rows[0]!], CAMERA_HEIGHT)).toBeCloseTo(-1.8, 6);
  });
});

/** The bit of the way whose tangent is nearest `way`: how far on along the line the train is past the lamp, for each metre that is out. */
const seenBy = (ways: number, way: number): boolean => ((ways >> Math.round(way / WAYS.step + (WAYS.count - 1) / 2)) & 1) === 1;

describe('the ways a lamp is seen by (#305)', () => {
  const lamp = { x: 100, lateral: 120, y: 2 };
  const eye = CAMERA_HEIGHT;
  it('are all of them with nothing before it, and none behind a house, a tree’s crown, bushes or a hedge right before it', () => {
    expect(openWays(lamp, [], eye)).toBe(ALL_WAYS);
    const house = { x: 100, lateral: 112, halfX: 12, halfLateral: 4, height: 6 };
    const oak = treeScreen({ kind: 'broadleaf', x: 100, lateral: 118, height: 6, crown: 4 })!;
    const crowns = farTreeScreen({ kind: 'crowns', x: 101, lateral: 116, height: 9.6 });
    const bush = farTreeScreen({ kind: 'bush', x: 99, lateral: 117, height: 4 });
    const hedge = edgeScreen({ x0: 80, x1: 120, lateral0: 114, lateral1: 114.6, height: 2.6 });
    for (const screens of [houseScreens(house), [oak], [crowns], [bush], [hedge]]) {
      expect(openWays(lamp, screens, eye)).toBe(0);
      // Behind the lamp, beside it, or under it, they hide nothing.
      expect(openWays(lamp, screens.map((s) => ({ ...s, lateral: s.lateral + 20 })), eye)).toBe(ALL_WAYS);
      expect(openWays(lamp, screens.map((s) => ({ ...s, x: s.x + 60 })), eye)).toBe(ALL_WAYS);
      expect(openWays({ ...lamp, y: 9 }, screens, eye)).toBe(ALL_WAYS);
    }
    // Of a house its own windows see out, and under a tall tree's crown one sees in.
    expect(openWays(lamp, houseScreens(house), eye, house)).toBe(ALL_WAYS);
    expect(openWays(lamp, [treeScreen({ kind: 'cedar', x: 100, lateral: 118, height: 18, crown: 4 })!], eye)).toBe(ALL_WAYS);
  });

  it('go aslant past what stands farther before it', () => {
    const tree = treeScreen({ kind: 'broadleaf', x: 100, lateral: 90, height: 7, crown: 5 })!;
    const ways = openWays(lamp, [tree], eye);
    expect(seenBy(ways, 0)).toBe(false);
    // A metre along for each two out: fifteen metres aside of it where the tree stands.
    expect(seenBy(ways, 0.5)).toBe(true);
    expect(seenBy(ways, -0.5)).toBe(true);
    const aside = openWays(lamp, [{ ...tree, x: 115 }], eye);
    expect(seenBy(aside, 0)).toBe(true);
    expect(seenBy(aside, 0.5)).toBe(false);
    expect(seenBy(aside, -0.5)).toBe(true);
  });

  it('are none for the two windows of a far village behind its tree, and some for most of its others', () => {
    // Seed 71 by 28.5 km: two windows of one house, a tree of 9.6 m right before it.
    const village = farVillageAt(71, 28_600)!;
    const screens = [...village.houses.flatMap(houseScreens), ...village.trees.map(farTreeScreen)];
    const windows = village.houses.flatMap((house) => litWindows(house).map((w) => ({ x: w.x, lateral: -w.z, y: w.y, on: w.on, house })));
    const open = windows.map((w) => openWays(w, screens, CAMERA_HEIGHT + 3, w.house));
    const behind = windows.flatMap((w, i) => (w.lateral > 194 && w.lateral < 199 && (Math.abs(w.on - 0.47) < 0.01 || Math.abs(w.on - 0.55) < 0.01) ? [open[i]!] : []));
    expect(behind.length).toBeGreaterThanOrEqual(2);
    for (const ways of behind) expect(seenBy(ways, -0.26)).toBe(false);
    expect(open.filter((ways) => ways > 0).length).toBeGreaterThan(0.4 * open.length);
  });
});

describe('a house’s lit windows', () => {
  it('stand on it and look out at the line, each with its own moment, the same every time', () => {
    let found = 0;
    const chunks = [12, 13, 14].map((i) => generateChunk(7, i).middle.houses);
    const far = Array.from({ length: 12 }, (_, i) => farVillageFrom(71, i * 8 * CHUNK_LENGTH)?.houses ?? []);
    for (const h of [...chunks, ...far].flat()) {
      const windows = litWindows(h);
      expect(litWindows(h)).toEqual(windows);
      for (const w of windows) {
        found++;
        expect(Math.hypot(w.x - h.x, w.z + h.lateral)).toBeLessThan(Math.hypot(h.halfX, h.halfLateral) + 1);
        expect(w.y).toBeGreaterThan(0);
        expect(w.y).toBeLessThan(h.height);
        expect(w.w).toBeGreaterThan(0.1);
        expect(w.on).toBeLessThanOrEqual(1);
      }
    }
    expect(found).toBeGreaterThan(60);
  });
});
