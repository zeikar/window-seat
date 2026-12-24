import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH } from '../config';
import { footprints } from './gauge';
import { generateChunk } from './generate';
import { STREET_LAMP, streetLamps } from './lamps';

const SEEDS = [1, 7, 2024];

describe('street lamps (#139)', () => {
  it('stand on the line’s own poles near houses and crossings, and on posts at a hamlet’s lanes, the same every time', () => {
    const found = { pole: 0, post: 0 };
    let bare = 0;
    for (const seed of SEEDS) {
      for (let index = 0; index < 60; index++) {
        const chunk = generateChunk(seed, index);
        const lamps = streetLamps(chunk);
        expect(lamps).toEqual(streetLamps(generateChunk(seed, index)));
        if (lamps.length === 0) bare++;
        for (const l of lamps) {
          found[l.mount]++;
          expect(l.x >= 0 && l.x < CHUNK_LENGTH, `at ${l.x}`).toBe(true);
          // Early in the evening: all of them before most rooms.
          expect(l.moment > 0 && l.moment < 0.35).toBe(true);
          if (l.mount === 'pole') expect(chunk.near.poles.some((p) => p.x === l.x && p.lateral === l.lateral)).toBe(true);
        }
        // Open fields have none.
        if (chunk.middle.houses.length === 0 && chunk.near.crossings.length === 0) expect(lamps.filter((l) => l.mount === 'pole')).toEqual([]);
      }
    }
    expect(found.pole).toBeGreaterThan(50);
    expect(found.post).toBeGreaterThan(200);
    expect(bare).toBeGreaterThan(30);
  });

  it('have a footprint each, their arms over the gauge’s side of nothing, and no post in a house or a machine', () => {
    let posts = 0;
    for (const seed of SEEDS) {
      for (let index = 0; index < 60; index++) {
        const chunk = generateChunk(seed, index);
        const lamps = streetLamps(chunk);
        const all = footprints(chunk);
        const own = all.filter((f) => f.kind === 'street-lamp');
        expect(own).toHaveLength(lamps.length);
        const solid = all.filter((f) => f.source === 'middle.houses' || f.source === 'middle.vendingMachines');
        lamps.forEach((l, i) => {
          expect(own[i]!.top).toBeGreaterThan(STREET_LAMP[l.mount].height);
          if (l.mount !== 'post') return;
          posts++;
          for (const s of solid) expect(l.x > s.x0 && l.x < s.x1 && l.lateral > s.lateral0 && l.lateral < s.lateral1, `${s.kind} of chunk ${index}, seed ${seed}`).toBe(false);
        });
      }
    }
    expect(posts).toBeGreaterThan(200);
  });
});
