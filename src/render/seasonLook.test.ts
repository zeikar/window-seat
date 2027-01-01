import { Color, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { SEASON_LEAVES } from '../config';
import { FOREST, GOLDEN_HOUR, LAND, SEASON_COLOURS, type SeasonColours } from '../palette';
import type { Season } from '../sim/season';
import { applySeason, createSeasonUniforms } from './seasonLook';
import { createLook, type Look } from './toon';
import { PLANT_PAINT, PLANTS } from './vegetation/plants';

/** A season with colours of everything a table can have. */
const TRIAL: Readonly<Record<Season, SeasonColours>> = {
  ...SEASON_COLOURS,
  autumn: { ground: { verge: [0x112233, 0x223344], gardenSoil: 0x334455 }, leaves: [0xff0000, 0x00ff00, 0x0000ff, 0xffffff, 0x0000ff], plants: { susuki: { leaves: 0x445566, bloom: [0x556677, 0x667788] } }, rainBlooms: [0x778899, 0x8899aa, 0x99aabb] },
};

const seasonal = (look: Look): string => JSON.stringify(Object.keys(createSeasonUniforms()).map((name) => [name, look.uniforms[name as keyof Look['uniforms']]]));
const hexes = (colours: readonly Color[]): number[] => colours.map((c) => c.getHex());

describe('the season in the look', () => {
  it('is nothing at all in summer: a field stands as it grew, no leaf turns, no snow lies, the ground has its own colours', () => {
    const look = createLook(GOLDEN_HOUR);
    const u = look.uniforms;
    expect(look.season).toBe('summer');
    expect(u.uFieldSeason.value.toArray()).toEqual([1, 0, 1, 1]);
    expect(u.uLeafTurn.value.flatMap((v) => v.toArray())).toEqual(new Array(20).fill(0));
    expect(u.uSnow.value).toBe(0);
    expect([hexes(u.uVergeTint.value), hexes(u.uForest.value), hexes(u.uGardenRow.value), u.uGardenSoil.value.getHex()]).toEqual([LAND.verge, FOREST.floor, LAND.gardenRow, LAND.gardenSoil]);
  });

  it('is written in place, what a table leaves out as in summer, and gone without a trace in summer again', () => {
    const look = createLook(GOLDEN_HOUR);
    const before = seasonal(look);
    const { uVergeTint, uLeafTurn } = look.uniforms;
    const held = [uVergeTint.value[0], uLeafTurn.value[3]];
    applySeason(look, 'autumn', TRIAL);
    expect(look.season).toBe('autumn');
    expect(hexes(uVergeTint.value)).toEqual([0x112233, 0x223344]);
    expect(look.uniforms.uGardenSoil.value.getHex()).toBe(0x334455);
    expect(hexes(look.uniforms.uForest.value)).toEqual(FOREST.floor);
    expect(uLeafTurn.value[0]).toEqual(new Vector4(1, 0, 0, 1));
    expect(uLeafTurn.value[4]).toEqual(new Vector4(0, 0, 1, 1));
    expect(look.uniforms.uLeafStands.value.toArray()).toEqual(SEASON_LEAVES.autumn.hills);
    // The first of the small plants is the susuki; the next has summer's paints still.
    expect(hexes(look.uniforms.uPlantLeaves.value).slice(0, 2)).toEqual([0x445566, PLANT_PAINT[PLANTS[1]!].leaves]);
    expect(hexes(look.uniforms.uPlantBlooms.value).slice(0, 4)).toEqual([0x556677, 0x667788, ...PLANT_PAINT[PLANTS[1]!].bloom]);
    expect(hexes(look.uniforms.uRainBlooms.value)).toEqual([0x778899, 0x8899aa, 0x99aabb]);
    // Without one of their own the evergreens keep the hour's.
    applySeason(look, 'autumn', { ...TRIAL, autumn: { leaves: [0xff0000, 0x00ff00, 0x0000ff, 0xffffff] } });
    expect(uLeafTurn.value.map((v) => v.w)).toEqual([1, 1, 1, 1, 0]);
    expect([uVergeTint.value[0], uLeafTurn.value[3]].every((v, i) => v === held[i])).toBe(true);
    for (const season of ['autumn', 'winter', 'spring'] as const) {
      applySeason(look, season, TRIAL);
      applySeason(look, 'summer', TRIAL);
      expect(seasonal(look), season).toBe(before);
    }
  });

  it('is set out with as it is put in force later', () => {
    for (const season of ['autumn', 'winter', 'spring'] as const) {
      const late = createLook(GOLDEN_HOUR);
      applySeason(late, season);
      expect(seasonal(createLook(GOLDEN_HOUR, season)), season).toBe(seasonal(late));
    }
  });
});
