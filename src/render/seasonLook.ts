import { Color, Vector4, type IUniform } from 'three';
import { SEASON_FIELDS, SEASON_LEAVES } from '../config';
import { FOREST, LAND, RAIN_BLOOMS, SEASON_COLOURS, type GroundPaint, type SeasonColours } from '../palette';
import type { Season } from '../sim/season';
import type { Look } from './toon';
import { PLANT_PAINT, PLANTS } from './vegetation/plants';

/*
 * What of the shared look goes by the season (#360), beside what goes by the hour (toon.ts, applyPalette). Each subject has a block
 * of its own in the interface, the values and the writing. In summer all of it is as if there were no seasons: a shader asks of
 * each only behind a branch that is shut then, for summer's picture must stay as it is to the last bit, and a define would be
 * another program.
 */

export interface SeasonUniforms {
  // The fields (#362).
  /**
   * What the season makes of a field (config.ts, SEASON_FIELDS): how much of its own growth a growing one has kept, and how far
   * all of them are ripe, so that one stands at `own * x + y`; whether the paddies hold water; and whether the dry fields' summer
   * crops stand.
   */
  uFieldSeason: IUniform<Vector4>;
  /** The ground's own colours that the season changes (palette.ts, GroundPaint). */
  uVergeTint: IUniform<Color[]>;
  uForest: IUniform<Color[]>;
  uGardenSoil: IUniform<Color>;
  uGardenRow: IUniform<Color[]>;

  // The leaves (#361).
  /** The paints of the trees that turn, by three stands, of those in blossom and of the evergreens among them, each with how far it takes the place of the hour's greens: 0 in summer, and where the season has none. */
  uLeafTurn: IUniform<Vector4[]>;
  /** How many of the wooded hills' stands have which (config.ts, SEASON_LEAVES). */
  uLeafStands: IUniform<Vector4>;
  /** The small plants' own paints (vegetation/plants.ts, by PLANTS' order): their leaves against the trees' greens, two of their flowers, and the hydrangeas' in the rain. */
  uPlantLeaves: IUniform<Color[]>;
  uPlantBlooms: IUniform<Color[]>;
  uRainBlooms: IUniform<Color[]>;

  // The snow (#368).
  /** How much of it lies (0–1). */
  uSnow: IUniform<number>;
}

const SUMMER_GROUND: GroundPaint = { verge: LAND.verge, floor: FOREST.floor, gardenSoil: LAND.gardenSoil, gardenRow: LAND.gardenRow };

/** The season's uniforms, to be written by {@link applySeason}. */
export function createSeasonUniforms(): SeasonUniforms {
  const colours = (list: readonly number[]): IUniform<Color[]> => ({ value: list.map(() => new Color()) });
  return {
    uFieldSeason: { value: new Vector4() },
    uVergeTint: colours(SUMMER_GROUND.verge),
    uForest: colours(SUMMER_GROUND.floor),
    uGardenSoil: { value: new Color() },
    uGardenRow: colours(SUMMER_GROUND.gardenRow),

    uLeafTurn: { value: Array.from({ length: 5 }, () => new Vector4()) },
    uLeafStands: { value: new Vector4() },
    uPlantLeaves: colours(PLANTS.map((p) => PLANT_PAINT[p].leaves)),
    uPlantBlooms: colours(PLANTS.flatMap((p) => PLANT_PAINT[p].bloom)),
    uRainBlooms: colours(RAIN_BLOOMS),

    uSnow: { value: 0 },
  };
}

const paint = new Color();

/** Write a season into the shared uniforms, in place, and have the look say which it is. `colours` is given by tests alone. */
export function applySeason(look: Look, season: Season, colours: Readonly<Record<Season, SeasonColours>> = SEASON_COLOURS): void {
  const u = look.uniforms;
  look.season = season;

  const { kept, ripe, wet, crops } = SEASON_FIELDS[season];
  u.uFieldSeason.value.set(kept, ripe, wet, crops);
  const ground = { ...SUMMER_GROUND, ...colours[season].ground };
  ground.verge.forEach((c, i) => u.uVergeTint.value[i]!.set(c));
  ground.floor.forEach((c, i) => u.uForest.value[i]!.set(c));
  u.uGardenSoil.value.set(ground.gardenSoil);
  ground.gardenRow.forEach((c, i) => u.uGardenRow.value[i]!.set(c));

  const { leaves, plants, rainBlooms } = colours[season];
  u.uLeafTurn.value.forEach((turn, i) => {
    const own = leaves?.[i];
    if (own === undefined) return void turn.set(0, 0, 0, 0);
    paint.set(own);
    turn.set(paint.r, paint.g, paint.b, i < 3 ? SEASON_LEAVES[season].take ?? 1 : 1);
  });
  u.uLeafStands.value.set(...SEASON_LEAVES[season].hills);
  PLANTS.forEach((p, i) => {
    const { leaves: own, bloom } = plants?.[p] ?? PLANT_PAINT[p];
    u.uPlantLeaves.value[i]!.set(own);
    bloom.forEach((c, k) => u.uPlantBlooms.value[2 * i + k]!.set(c));
  });
  (rainBlooms ?? RAIN_BLOOMS).forEach((c, i) => u.uRainBlooms.value[i]!.set(c));

  u.uSnow.value = season === 'winter' ? 1 : 0;
}
