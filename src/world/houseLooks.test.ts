import { describe, expect, it } from 'vitest';
import { HOUSE_AERIAL_M, HOUSE_RIDGE_M, HOUSE_SHAPES, HOUSE_SPOT, LAUNDRY } from '../config';
import { footprints } from './gauge';
import { generateChunk } from './generate';
import { HOUSE_FORMS, houseLook, laundrySpots, ROOF_FINISHES, WALL_FINISHES } from './houseLooks';
import { houseBox, HOUSE_TYPES, spotBox, vendingBox, type House } from './villages';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];

describe('the looks of the houses', () => {
  it('are a pure function of the seed and the lot, and no form is higher than its ridge allows', () => {
    for (const type of HOUSE_TYPES) {
      for (let lot = 0; lot < 200; lot++) {
        const look = houseLook(7, lot, type);
        expect(houseLook(7, lot, type)).toEqual(look);
        expect(HOUSE_FORMS[type] as readonly string[]).toContain(look.form);
        expect(laundrySpots(7, lot, type)).toEqual(laundrySpots(7, lot, type));
        // A storehouse is nobody's home.
        if (type === 'storehouse') expect([look.lit, look.aircons, look.pots, look.porch, laundrySpots(7, lot, type).length]).toEqual([0, 0, 0, null, 0]);
      }
    }
  });

  it('use every form and finish, none of them for most houses, and differ between neighbours', () => {
    const seen = { form: new Map<string, number>(), walls: new Map<string, number>(), roof: new Map<string, number>() };
    let houses = 0;
    let pairs = 0;
    let alike = 0;
    let lit = 0;
    let washing = 0;
    let porches = 0;
    // A big enough sample that the share of neighbours alike is the looks' own, not a few hamlets'.
    for (const seed of [...SEEDS, 8, 9, 10, 11, 12]) {
      for (let k = 0; k < 120; k++) {
        const near = generateChunk(seed, k).middle.houses.filter((h) => h.lateral < 60);
        near.sort((a, b) => a.x - b.x);
        near.forEach((h, i) => {
          houses++;
          for (const key of ['form', 'walls', 'roof'] as const) seen[key].set(h.look[key], (seen[key].get(h.look[key]) ?? 0) + 1);
          if (h.look.lit > 0) lit++;
          if (h.look.porch) porches++;
          if (h.laundry) washing++;
          const next = near[i + 1];
          if (!next) return;
          pairs++;
          if (next.look.form === h.look.form && next.look.walls === h.look.walls && next.look.roof === h.look.roof) alike++;
        });
      }
    }
    expect(houses).toBeGreaterThan(800);
    expect([...seen.form.keys()].sort()).toEqual(Object.keys(HOUSE_RIDGE_M).sort());
    expect([...seen.walls.keys()].sort()).toEqual([...WALL_FINISHES].sort());
    expect([...seen.roof.keys()].sort()).toEqual([...ROOF_FINISHES].sort());
    for (const [key, counts] of Object.entries(seen)) for (const [value, n] of counts) expect(n / houses, `${key} ${value}`).toBeLessThan(0.5);
    // Two houses side by side are the same in form, walls and roof once in fifty at most.
    expect(alike / pairs).toBeLessThan(0.02);
    // A few lights on, and signs of life on a fair share.
    expect(lit / houses).toBeGreaterThan(0.1);
    expect(lit / houses).toBeLessThan(0.4);
    expect(porches / houses).toBeGreaterThan(0.2);
    expect(washing / houses).toBeGreaterThan(0.15);
  });

  it('change nothing else: porches and washing stand on their own lots, or their farm’s land, off everything there, over many seeds', () => {
    const problems: string[] = [];
    let spots = 0;
    for (let s = 0; s < 30; s++) {
      const seed = s * 7919 + 3;
      for (let k = 0; k < 60; k++) {
        const chunk = generateChunk(seed, k);
        const { houses, vendingMachines, trees, hamletEdges, parcels } = chunk.middle;
        if (houses.length === 0) continue;
        const others = [
          ...vendingMachines.map((m) => ({ what: 'machine', ...vendingBox(m) })),
          ...trees.map((t) => ({ what: 'tree', x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - t.crown, lateral1: t.lateral + t.crown })),
          ...hamletEdges.map((e) => ({ what: e.kind, x0: e.x0, x1: e.x1, lateral0: e.lateral0, lateral1: e.lateral1 })),
        ];
        for (const h of houses) {
          for (const [what, spot] of [['porch', h.look.porch], ['washing', h.laundry]] as const) {
            if (!spot) continue;
            spots++;
            const b = spotBox(h, spot);
            const at = `${what} at ${chunk.start + h.x}, ${h.lateral}, seed ${seed}`;
            const lot = parcels.find((p) => (p.lot || p.farm) && h.x >= p.x0 && h.x <= p.x1 && h.lateral >= p.lateral0 && h.lateral <= p.lateral1);
            if (!lot || b.x0 < lot.x0 + HOUSE_SPOT.edgeM - 1e-9 || b.x1 > lot.x1 - HOUSE_SPOT.edgeM + 1e-9 || b.lateral0 < lot.lateral0 + HOUSE_SPOT.edgeM - 1e-9 || b.lateral1 > lot.lateral1 - HOUSE_SPOT.edgeM + 1e-9) problems.push(`${at}: off its lot`);
            const hit = others.find((o) => o.x0 < b.x1 && b.x0 < o.x1 && o.lateral0 < b.lateral1 && b.lateral0 < o.lateral1);
            if (hit) problems.push(`${at}: in a ${hit.what}`);
            for (const other of houses) {
              if (other === h && what === 'porch') continue;
              const o = houseBox(other);
              if (o.x0 < b.x1 && b.x0 < o.x1 && o.lateral0 < b.lateral1 && b.lateral0 < o.lateral1) problems.push(`${at}: in a house`);
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(spots).toBeGreaterThan(5000);
  });

  it('are in the footprints: each house up to its ridge or aerial, its porch and its washing', () => {
    const chunk = generateChunk(7, 12);
    const { houses } = chunk.middle;
    const own = [...footprints(chunk)].filter((f) => f.source === 'middle.houses');
    const count = (list: readonly House[], has: (h: House) => unknown): number => list.filter(has).length;
    expect(own.filter((f) => f.kind.startsWith('house-')).map((f) => f.top)).toEqual(houses.map((h) => h.height + (h.look.aerial ? HOUSE_AERIAL_M : 0)));
    expect(own.filter((f) => f.kind === 'porch')).toHaveLength(count(houses, (h) => h.look.porch));
    expect(own.filter((f) => f.kind === 'washing')).toHaveLength(count(houses, (h) => h.laundry));
    for (const h of houses) expect(h.height).toBeCloseTo(HOUSE_RIDGE_M[h.look.form] * h.scale, 9);
    // The washing hangs clear of the eaves.
    for (const h of houses) if (h.laundry) expect(Math.abs(h.laundry.x) - h.laundry.halfWidth > HOUSE_SHAPES[h.type].width / 2 || Math.abs(h.laundry.z) - h.laundry.halfDepth > HOUSE_SHAPES[h.type].depth / 2).toBe(true);
    expect(LAUNDRY.gapM).toBeGreaterThan(0);
  });
});
