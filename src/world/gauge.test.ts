import { describe, expect, it } from 'vitest';
import {
  CARRIAGE_FLOOR_ABOVE_RAIL,
  CHUNK_LENGTH,
  GAUGE_BODY_HALF_WIDTH,
  GAUGE_UNDERFRAME_HALF_WIDTH,
  STRUCTURE_GAUGE,
  TRACK_BED_HEIGHT,
} from '../config';
import { coastFeaturesIn } from './coastFeatures';
import { generateChunk } from './generate';
import { FOOTPRINT_SOURCES, footprints, gaugeIntrusion, TRACK_STRUCTURE, type Footprint } from './gauge';
import { FEATURE_KINDS, nextFeature } from './line';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];
const RAIL = TRACK_BED_HEIGHT;

/** A box at chunk-local x 0–1 with the given lateral and height ranges. */
const box = (lateral0: number, lateral1: number, bottom: number, top: number, extra: Partial<Footprint> = {}): Footprint => ({
  source: 'test',
  kind: 'test',
  x0: 0,
  x1: 1,
  lateral0,
  lateral1,
  bottom,
  top,
  ...extra,
});

describe('structure gauge', () => {
  it('keeps every footprint out of the structure gauge, over many seeds and chunks', () => {
    let checked = 0;
    const problems: string[] = [];
    for (const seed of SEEDS) {
      for (const from of [-10, 0, 1e6]) {
        for (let index = from; index < from + 60; index++) {
          const chunk = generateChunk(seed, index);
          for (const f of footprints(chunk)) {
            // Collected, not asserted one by one: a few hundred thousand checks.
            const where = `${f.kind} of chunk ${index}, seed ${seed}`;
            if (!(f.x1 >= f.x0 && f.lateral1 >= f.lateral0 && f.top >= f.bottom)) problems.push(`${where}: inverted box`);
            const part = gaugeIntrusion(f, chunk.start);
            if (part) problems.push(`${where}: enters the ${part.name}`);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
  });

  it('has footprints from every object array of the chunk description', () => {
    const covered = new Set<string>();
    const arrays = new Set<string>();
    // The first 30 chunks, and the chunks round the first feature of each kind and of the coasts (#198).
    const indices = new Set<number>();
    for (let index = 0; index < 30; index++) indices.add(index);
    for (const kind of FEATURE_KINDS) {
      const f = nextFeature(7, kind, 0);
      if (!f) continue;
      for (let index = Math.floor(f.start / CHUNK_LENGTH) - 1; index <= Math.floor(f.end / CHUNK_LENGTH) + 1; index++) indices.add(index);
    }
    for (const f of coastFeaturesIn(7, 0, 40_000)) for (let index = Math.floor((f.at - f.half) / CHUNK_LENGTH); index <= Math.floor((f.at + f.half) / CHUNK_LENGTH); index++) indices.add(index);
    // And the first field of sunflowers (#238), which stand kilometres apart.
    let sunflowers = 30;
    while (sunflowers < 200 && generateChunk(7, sunflowers).middle.fieldPlants.length === 0) sunflowers++;
    indices.add(sunflowers);
    for (const index of indices) {
      const chunk = generateChunk(7, index);
      for (const band of ['near', 'middle', 'far'] as const) {
        for (const [key, value] of Object.entries(chunk[band])) {
          if (Array.isArray(value) && value.length > 0) arrays.add(`${band}.${key}`);
        }
      }
      for (const f of footprints(chunk)) covered.add(f.source);
    }
    for (const t of TRACK_STRUCTURE) arrays.delete(t);
    expect([...covered].sort()).toEqual([...arrays].sort());
    // One a source, and the street lamps' (#139), which stand on the poles and in the parcels.
    expect(FOOTPRINT_SOURCES.length).toBe(arrays.size + 1);
    expect(footprints(generateChunk(7, 12)).some((f) => f.kind === 'street-lamp')).toBe(true);
  });

  it('is the car body above the floor, the narrower underframe below it and the track bed', () => {
    expect(STRUCTURE_GAUGE.map((p) => p.name)).toEqual(['body', 'underframe', 'bed']);
    // Something in the car body's way, beside the window, is caught; so is a pole on the bed.
    expect(gaugeIntrusion(box(1.6, 2, RAIL + 2, RAIL + 3), 0)?.name).toBe('body');
    expect(gaugeIntrusion(box(-0.2, 0.2, RAIL - 0.3, RAIL + 8), 0)).not.toBeNull();
    expect(gaugeIntrusion(box(-0.5, 0.5, RAIL - 0.3, RAIL - 0.1), 0)?.name).toBe('bed');
    // A platform edge just below the floor stands beside the underframe, inside the body's width.
    const platform = box(GAUGE_UNDERFRAME_HALF_WIDTH + 0.05, 5, 0, RAIL + CARRIAGE_FLOOR_ABOVE_RAIL - 0.05);
    expect(platform.lateral0).toBeLessThan(GAUGE_BODY_HALF_WIDTH);
    expect(gaugeIntrusion(platform, 0)).toBeNull();
    // Raised above the floor, it would scrape the car.
    expect(gaugeIntrusion({ ...platform, top: RAIL + CARRIAGE_FLOOR_ABOVE_RAIL + 0.1 }, 0)?.name).toBe('body');
    // A tunnel wall or a through girder beside the car, and a deck girder under the bed.
    expect(gaugeIntrusion(box(GAUGE_BODY_HALF_WIDTH + 0.3, GAUGE_BODY_HALF_WIDTH + 1, 0, RAIL + 6), 0)).toBeNull();
    expect(gaugeIntrusion(box(-1.2, 1.2, RAIL - 2.5, RAIL - 0.6), 0)).toBeNull();
    // A crossing road across the line, flush with the rail top, may lie on the bed; nothing else may.
    const road = box(-6, 20, RAIL - 0.2, RAIL);
    expect(gaugeIntrusion(road, 0)?.name).toBe('bed');
    expect(gaugeIntrusion({ ...road, onTrackBed: true }, 0)).toBeNull();
    expect(gaugeIntrusion({ ...road, onTrackBed: true, top: RAIL + 0.05 }, 0)).not.toBeNull();
    // Far along the line it is the same.
    expect(gaugeIntrusion(platform, 1e12 * CHUNK_LENGTH)).toBeNull();
  });
});
