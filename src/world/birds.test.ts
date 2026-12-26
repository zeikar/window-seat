import { describe, expect, it } from 'vitest';
import { BIRDS, CAMERA_ACROSS_AISLE, POLE_SPACING, RICE, VIEW_HALF_WIDTH_TAN, WIRE_ATTACH_HEIGHTS } from '../config';
import { REFERENCE_SEED, REFERENCE_VIEWS } from '../referenceViews';
import { birdState, isOut, placeBird, SIGHTING_KINDS, sightingsOf, wireHeightAt, type Sighting, type SightingKind } from './birds';
import { paddyShade } from './generate';
import { generateLandUse } from './landuse';
import { featuresIn } from './line';
import { trackRise } from './rise';

// The birds (#198): which are where, and the way each goes. Their drawing is src/render/birds.test.ts's.

const SEEDS = [1, 2, 7, 2024, 31337, 0xdeadbeef];
const CELLS = 60;
const all: { seed: number; s: Sighting }[] = SEEDS.flatMap((seed) => Array.from({ length: CELLS }, (_, c) => sightingsOf(seed, c + 1)).flat().map((s) => ({ seed, s })));
const of = (kind: SightingKind): { seed: number; s: Sighting }[] => all.filter((x) => x.s.kind === kind);

describe('the birds', () => {
  it('are met every two or three minutes at the cruise speed, not all the time, and every kind of them', () => {
    const km = (SEEDS.length * CELLS * BIRDS.cellM) / 1000;
    const day = all.length - of('homing').length;
    // At 60 km/h a kilometre is a minute.
    expect(km / day).toBeGreaterThan(1.8);
    expect(km / day).toBeLessThan(3);
    expect(km / of('homing').length).toBeLessThan(4);
    for (const kind of SIGHTING_KINDS) expect(of(kind).length, kind).toBeGreaterThan(8);
    for (const seed of SEEDS) for (let c = 0; c < 20; c++) expect(sightingsOf(seed, c)).toEqual(sightingsOf(seed, c));
  });

  it('leave the reference views as they are', () => {
    for (const [name, { freeze }] of Object.entries(REFERENCE_VIEWS)) {
      const near = [-1, 0, 1].flatMap((k) => sightingsOf(REFERENCE_SEED, Math.floor(freeze / BIRDS.cellM) + k)).filter((s) => Math.abs(s.at - freeze) < s.reach + (s.lateral + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN);
      expect(near.map((s) => s.kind), name).toEqual([]);
    }
  });

  it('are out by day or at dusk, none of them at night, and few of them in the rain', () => {
    const [day, golden, dusk, night] = [0.015, 0, 0.45, 1];
    const kinds = (lampsOn: number, rain = 0): Set<string> => new Set(all.filter(({ s }) => isOut(s, lampsOn, rain)).map(({ s }) => s.kind));
    for (const hour of [day, golden]) expect(kinds(hour)).toEqual(new Set(['egrets', 'perched', 'kite', 'swallows']));
    expect(kinds(dusk)).toEqual(new Set(['egrets', 'perched', 'homing']));
    expect(kinds(night)).toEqual(new Set());
    expect(kinds(day, 0.8)).toEqual(new Set(['egrets', 'perched']));
    expect(kinds(dusk, 0.8)).toEqual(new Set(['egrets', 'perched']));
    const standing = all.filter(({ s }) => isOut(s, day) && (s.kind === 'egrets' || s.kind === 'perched'));
    const wet = standing.filter(({ s }) => isOut(s, day, 0.8));
    expect(wet.length / standing.length).toBeGreaterThan(0.25);
    expect(wet.length / standing.length).toBeLessThan(0.65);
  });

  it('stand, the egrets, in flooded paddies, one to three of them', () => {
    for (const { seed, s } of of('egrets')) {
      expect(s.birds.length).toBeLessThanOrEqual(3);
      for (const b of s.birds) {
        // A window's parcels are measured from where it begins.
        const field = generateLandUse(seed, b.x - 100, b.x + 100).parcels.find((p) => p.kind === 'paddy' && p.x0 < 100 && p.x1 > 100 && b.lateral > p.lateral0 && b.lateral < p.lateral1);
        expect(field, `seed ${seed} at ${b.x}`).toBeDefined();
        const stage = paddyShade(seed, field!, b.x - 100) * RICE.stages;
        expect(stage - Math.floor(stage)).toBeLessThan(RICE.openShare + RICE.youngShare);
      }
    }
    const poses = new Set(of('egrets').flatMap(({ s }) => s.birds.map((b) => b.pose)));
    expect(poses).toEqual(new Set([0, 1, 2]));
  });

  it('sit, the crows, on a wire between two poles, also where every other pole is left out', () => {
    let hung = 0;
    let thinned = 0;
    for (const { seed, s } of of('perched')) {
      for (const b of s.birds) {
        const y = wireHeightAt(seed, s.pole, s.wire, b.x, 1);
        expect(y, `seed ${seed} at ${b.x}`).not.toBeNull();
        // As high as the line has risen there, or by the straight between its poles a little off it.
        const wire = WIRE_ATTACH_HEIGHTS[s.wire]! + trackRise(seed, b.x);
        expect(y!).toBeLessThan(wire + 0.3);
        expect(y!).toBeGreaterThan(wire - POLE_SPACING * 0.1 - 0.3);
        hung++;
        const low = wireHeightAt(seed, s.pole, s.wire, b.x, 0.5);
        if (low !== null) thinned++;
        if (low !== null) expect(low).toBeLessThanOrEqual(y! + 1e-9);
      }
    }
    expect(thinned / hung).toBeGreaterThan(0.7);
  });

  it('fly nowhere near a station or a tunnel, and keep to their place whenever the train comes by', () => {
    const at = birdState();
    for (const { seed, s } of all) {
      if (s.kind === 'egrets' || s.kind === 'perched') continue;
      expect(featuresIn(seed, s.at - 40, s.at + 40).filter((f) => f.kind === 'station' || f.kind === 'tunnel')).toEqual([]);
      for (let time = 0; time < 3000; time += 171.3) {
        for (const b of s.birds) {
          placeBird(s, b, time, false, at);
          expect(Math.abs(at.x - s.at), s.kind).toBeLessThanOrEqual(s.reach);
          expect(at.lateral, s.kind).toBeLessThanOrEqual(s.lateral + 0.01);
          expect(at.lateral, s.kind).toBeGreaterThan(14);
          expect(at.y, s.kind).toBeGreaterThanOrEqual(BIRDS.swallows.heightM[0]);
          // Low enough to be seen under the window's top from the seat, but for one at the end of its way.
          expect(at.y, s.kind).toBeLessThan(3.5 + 0.27 * (at.lateral + CAMERA_ACROSS_AISLE));
        }
      }
    }
  });

  it('go smoothly, head first, and are of no size where their way begins and ends', () => {
    const [a, b] = [birdState(), birdState()];
    const dt = 1 / 60;
    for (const kind of ['kite', 'swallows', 'homing'] as const) {
      for (const { s } of of(kind).slice(0, 12)) {
        const bird = s.birds.at(-1)!;
        for (let time = 5; time < 90; time += 0.37) {
          placeBird(s, bird, time, false, a);
          placeBird(s, bird, time + dt, false, b);
          const [dx, dl] = [b.x - a.x, b.lateral - a.lateral];
          if (Math.abs(dx) > 100) {
            // Round to the start of its way, unseen.
            expect(Math.max(a.size, b.size)).toBeLessThan(0.01);
            continue;
          }
          const speed = Math.hypot(dx, dl) / dt;
          expect(speed, kind).toBeGreaterThan(1);
          expect(speed, kind).toBeLessThan(20);
          expect((dx * Math.cos(a.heading) + dl * Math.sin(a.heading)) / Math.hypot(dx, dl), kind).toBeGreaterThan(0.97);
        }
      }
    }
  });

  it('beat no wing under reduced motion: what stands is still, and what flies glides on', () => {
    const [a, b] = [birdState(), birdState()];
    for (const { s } of all) {
      const bird = s.birds[0]!;
      for (let time = 0; time < 40; time += 1.7) {
        placeBird(s, bird, time, true, a);
        placeBird(s, bird, time, false, b);
        expect(a.beat).toBe(0);
        expect([a.x, a.lateral, a.y]).toEqual([b.x, b.lateral, b.y]);
        if (s.kind === 'egrets' || s.kind === 'perched') expect(a.pitch).toBe(0);
      }
    }
  });
});
