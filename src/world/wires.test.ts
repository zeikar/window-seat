import { describe, expect, it } from 'vitest';
import { POLE_DENSITY_MIN, POLE_SPACING, WIRE_ATTACH_HEIGHTS, WIRE_SAG_RATIO } from '../config';
import { generateChunk, standingPolePosition } from './generate';
import { featuresIn } from './line';
import {
  catenaryDrop,
  catenaryParameter,
  clampPoleDensity,
  keptPoles,
  keptWireSpans,
  MAX_POLE_GAP,
  MAX_WIRE_OVERHANG,
  nextKeptPole,
  poleKept,
} from './wires';
import { trackRise } from './rise';

describe('catenary wires', () => {
  it('hang through both ends and drop exactly the sag at mid-span', () => {
    for (const [span, sag] of [
      [40, 1],
      [28, 0.7],
      [52, 1.3],
      [200, 5],
    ] as const) {
      const a = catenaryParameter(span, sag);
      expect(catenaryDrop(0, span, sag, a)).toBeCloseTo(0, 6);
      expect(catenaryDrop(1, span, sag, a)).toBeCloseTo(0, 6);
      expect(catenaryDrop(0.5, span, sag, a)).toBeCloseTo(sag, 9);
      // Symmetric, and deepest in the middle.
      expect(catenaryDrop(0.2, span, sag, a)).toBeCloseTo(catenaryDrop(0.8, span, sag, a), 9);
      for (let i = 0; i < 10; i++) {
        expect(catenaryDrop(i / 20, span, sag, a)).toBeLessThan(catenaryDrop((i + 1) / 20, span, sag, a));
      }
      // A shallow catenary is close to a parabola: 4·sag·t·(1 − t).
      expect(catenaryDrop(0.25, span, sag, a)).toBeCloseTo(0.75 * sag, 1);
    }
  });

  it('are straight with no sag or no length', () => {
    expect(catenaryDrop(0.5, 40, 0)).toBe(0);
    expect(catenaryDrop(0.5, 0, 1)).toBe(0);
  });
});

describe('pole thinning', () => {
  it('clamps the density', () => {
    expect(clampPoleDensity(2)).toBe(1);
    expect(clampPoleDensity(0)).toBe(POLE_DENSITY_MIN);
    expect(clampPoleDensity(Number.NaN)).toBe(1);
    expect(clampPoleDensity(0.5)).toBe(0.5);
  });

  it('keeps every pole at density 1, and the share asked for, evenly, below it', () => {
    for (let k = -50; k < 50; k++) expect(poleKept(k, 1)).toBe(true);
    for (const density of [0.25, 0.4, 0.5, 0.75]) {
      let kept = 0;
      let gap = 0;
      let maxGap = 0;
      for (let k = -5000; k < 5000; k++) {
        gap++;
        if (poleKept(k, density)) {
          kept++;
          maxGap = Math.max(maxGap, gap);
          gap = 0;
        }
      }
      expect(kept / 10000).toBeCloseTo(density, 2);
      expect(maxGap).toBeLessThanOrEqual(Math.ceil(1 / density));
      expect(maxGap).toBeLessThanOrEqual(MAX_POLE_GAP);
    }
  });

  it('decides by global pole index alone, far down the line too', () => {
    const far = 2 ** 40 * 5;
    for (let k = far; k < far + 40; k++) {
      expect(poleKept(k, 0.5)).toBe(poleKept(k, 0.5));
      if (poleKept(k, 0.5)) expect(nextKeptPole(k, 0.5) - k).toBeLessThanOrEqual(2);
    }
  });

  it('leaves the chunk description untouched and re-hangs the wires between kept poles', () => {
    for (const seed of [1, 42, 99999]) {
      for (let index = -3; index < 12; index++) {
        const chunk = generateChunk(seed, index);
        const copy = structuredClone(chunk);
        expect(keptWireSpans(chunk, 1)).toEqual(chunk.near.wireSpans);
        expect(keptPoles(chunk, 1)).toEqual(chunk.near.poles);

        const density = 0.5;
        const poles = keptPoles(chunk, density);
        const spans = keptWireSpans(chunk, density);
        // Every kept pole hangs its wires on to the next kept pole, unless the run breaks there.
        const breaks = poles.filter((p) => {
          const next = standingPolePosition(seed, nextKeptPole(p.index, density));
          if (next === null) return true;
          return featuresIn(seed, chunk.start + p.x, next).some((f) => f.kind !== 'crossing');
        });
        expect(spans).toHaveLength((poles.length - breaks.length) * WIRE_ATTACH_HEIGHTS.length);
        for (const span of spans) {
          const pole = poles.find((p) => p.x === span.from.x);
          expect(pole).toBeDefined();
          const next = nextKeptPole(pole?.index ?? 0, density);
          expect(span.to.x).toBe((standingPolePosition(seed, next) ?? NaN) - chunk.start);
          expect(span.to.height - span.from.height).toBeCloseTo(trackRise(seed, chunk.start + span.to.x) - trackRise(seed, chunk.start + span.from.x), 9);
          expect(span.sag).toBeCloseTo((span.to.x - span.from.x) * WIRE_SAG_RATIO, 12);
          expect(span.to.x - chunk.length).toBeLessThan(MAX_WIRE_OVERHANG);
          expect(span.to.x - span.from.x).toBeGreaterThan(POLE_SPACING / 2);
        }
        expect(chunk).toEqual(copy);
      }
    }
  });
});
