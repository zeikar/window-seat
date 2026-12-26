import { describe, expect, it } from 'vitest';
import { HAMLET_CHARACTERS } from '../config';
import { hamletCharacter } from './hamletCharacter';
import { hedgeLook } from './hamletEdges';
import { houseLook } from './houseLooks';
import { LAND_ID_STRIDE, lotCharacter } from './landuse';

const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7 + 1);

describe('the characters of hamlets', () => {
  it('begin with the mixed one, and never come twice running', () => {
    const met = new Set<unknown>();
    for (const seed of SEEDS) {
      expect(hamletCharacter(seed, 0)).toBe(HAMLET_CHARACTERS.mixed);
      for (let k = -6; k < 12; k++) {
        expect(hamletCharacter(seed, k)).not.toBe(hamletCharacter(seed, k + 1));
        met.add(hamletCharacter(seed, k));
      }
    }
    expect(met.size).toBe(Object.keys(HAMLET_CHARACTERS).length);
  });

  it('are those of the segment a lot lies in', () => {
    for (const seed of SEEDS) for (const k of [-3, 0, 5]) for (const n of [0, 400, LAND_ID_STRIDE - 1]) expect(lotCharacter(seed, k * LAND_ID_STRIDE + n)).toBe(hamletCharacter(seed, k));
  });

  it('show in the houses and the hedges', () => {
    const { farming, newer, fading } = HAMLET_CHARACTERS;
    const lots = Array.from({ length: 400 }, (_, i) => i);
    const share = (of: (lot: number) => boolean): number => lots.filter(of).length / lots.length;
    const boarded = (hamlet: typeof farming | typeof newer): number => share((lot) => ['yakisugi', 'boards'].includes(houseLook(7, lot, 'hipped', hamlet).walls));
    expect(boarded(farming)).toBeGreaterThan(0.4);
    expect(boarded(newer)).toBeLessThan(0.2);
    expect(share((lot) => houseLook(7, lot, 'gabled', fading).lit > 0)).toBeLessThan(0.6 * share((lot) => houseLook(7, lot, 'gabled', newer).lit > 0));
    for (const lot of lots) {
      expect(houseLook(7, lot, 'hipped', newer).form).not.toBe('minka');
      expect(houseLook(7, lot, 'gabled', farming).form).not.toBe('modern');
    }
    const grown = (hamlet: unknown): number => {
      const of = SEEDS.flatMap((seed) => Array.from({ length: 12 }, (_, k) => [seed, k] as const)).filter(([seed, k]) => hamletCharacter(seed, k) === hamlet);
      return of.filter(([seed, k]) => hedgeLook(seed, k * LAND_ID_STRIDE + 100).grown).length / of.length;
    };
    expect(grown(fading)).toBeGreaterThan(0.6);
    expect(grown(newer)).toBeLessThan(0.3);
  });
});
