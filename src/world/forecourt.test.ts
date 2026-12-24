import { describe, expect, it } from 'vitest';
import { FORECOURT } from '../config';
import { shoreLateral, WALL_INLAND_M } from './coast';
import { forecourt, YARD_THINGS } from './forecourt';
import { landUseIn } from './landuse';
import { nextStop, type StationFeature } from './line';
import { stationLook } from './stationLooks';

// What lies behind a station's fence (#195): on its own ground, off the tracks, each thing clear of the next.

const SEEDS = Array.from({ length: 40 }, (_, i) => (i * 2654435761 + 7) >>> 0);

function stops(seed: number, count: number): StationFeature[] {
  const out: StationFeature[] = [];
  for (let after = -1; out.length < count; after = out.at(-1)!.stop) out.push(nextStop(seed, after));
  return out;
}

describe('forecourts', () => {
  it('lie behind some of the stations, off every track across the fields, each thing on the ground and clear of the next', () => {
    const kinds = new Set<string>();
    let [all, yards, trees] = [0, 0, 0];
    for (const seed of SEEDS) {
      for (const f of stops(seed, 6)) {
        all++;
        const look = stationLook(seed, f.segment);
        const yard = forecourt(seed, f.segment, f.stop, look);
        // The line never runs a station along the shore so near that its ground would be on the beach.
        for (const x of [-25, 0, 25]) expect(shoreLateral(seed, f.stop + x) ?? Infinity).toBeGreaterThan(FORECOURT.outerM + WALL_INLAND_M);
        expect(forecourt(seed, f.segment, f.stop, look)).toEqual(yard);
        const tracks = landUseIn(seed, f.stop - 25, f.stop + 25).roads.filter((r) => r.lateral0 < FORECOURT.outerM);
        for (const t of yard.trees) {
          trees++;
          expect(tracks.every((r) => t.x + t.crown <= r.x0 || t.x - t.crown >= r.x1), 'a tree over a track').toBe(true);
          expect(t.lateral - t.crown).toBeGreaterThanOrEqual(FORECOURT.innerM - 1e-9);
          expect(t.lateral + t.crown).toBeLessThanOrEqual(FORECOURT.outerM + 1e-9);
        }
        if (!yard.ground) {
          expect(yard.things).toEqual([]);
          continue;
        }
        yards++;
        expect(look.forecourt).toBe(true);
        const { x0, x1 } = yard.ground;
        expect(x1 - x0).toBeGreaterThanOrEqual(FORECOURT.leastM);
        for (const r of tracks) expect(r.x1 <= x0 || r.x0 >= x1, 'a track through the yard').toBe(true);
        expect(yard.things.length).toBeGreaterThan(0);
        yard.things.forEach((t, i) => {
          kinds.add(t.kind);
          expect(t.x - t.length / 2).toBeGreaterThanOrEqual(x0);
          expect(t.x + t.length / 2).toBeLessThanOrEqual(x1);
          expect(t.lateral).toBeGreaterThanOrEqual(FORECOURT.innerM);
          expect(t.lateral + t.depth).toBeLessThanOrEqual(FORECOURT.outerM);
          expect(t.car !== null).toBe(t.kind === 'car');
          for (const o of yard.things.slice(i + 1)) expect(Math.abs(o.x - t.x)).toBeGreaterThan((o.length + t.length) / 2);
        });
      }
    }
    expect(yards / all).toBeGreaterThan(0.12);
    expect(yards / all).toBeLessThan(0.5);
    expect(trees).toBeGreaterThan(20);
    expect([...kinds].sort()).toEqual([...YARD_THINGS].sort());
  });
});
