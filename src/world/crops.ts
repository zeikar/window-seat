import { DRY_CROPS, LANDUSE_PARCEL_MIN_LENGTH_M, LEVEE_WIDTH_M, YARD_CROPS } from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import type { LandParcel, LandUse } from './landuse';

/*
 * What the dry fields grow in high summer: soybeans on half of them (#223), and of the rest sweet potatoes on
 * some and, now and then, sunflowers in flower (#238). Pure functions of (seed, world position), no Three.js.
 *
 * A field's crop follows from its shade alone, as a paddy's rice does (render/vegetation/riceRows.ts has the same
 * rule for the shaders). Beans and potatoes are painted and grown there; sunflowers stand here, plant by
 * plant, in rows along the line, each on a card of the trees' (render/forests.ts), and turn their heads to the train.
 */

export type DryCrop = 'beans' | 'potatoes' | 'sunflowers' | 'grass';

const fract = (x: number): number => x - Math.floor(x);

/** What a dry field of this shade grows. */
export function dryCrop(shade: number): DryCrop {
  if (fract(shade * 19) <= DRY_CROPS.beans) return 'beans';
  const turn = fract(shade * 13);
  return turn < DRY_CROPS.sunflowers ? 'sunflowers' : turn < DRY_CROPS.sunflowers + DRY_CROPS.potatoes ? 'potatoes' : 'grass';
}

const SALT_PLANT = 0x23801;
/** How much wider than its crown's radius a card is drawn (render/vegetation/treeCards.ts). */
const CARD_WIDE = 2.12;
/** Half the depth a sunflower takes (m). */
const HALF_M = 0.35;

/** One field's sunflowers whose middles lie in [0, length), nearest row first. */
function sow(seed: number, p: LandParcel, length: number, out: Tree[]): void {
  const { edgeM, rowM, plantM, spread, fromM, heightM } = DRY_CROPS.himawari;
  const { wide } = YARD_CROPS.himawari;
  const edge = LEVEE_WIDTH_M + edgeM;
  let line = 0;
  for (let lateral = p.lateral0 + edge + HALF_M; lateral < p.lateral1 - edge - HALF_M; line++) {
    // Farther out each stands for more of them, on a wider card.
    const far = (lateral / fromM) ** spread;
    const pitch = plantM * far;
    const n = Math.floor((p.x1 - p.x0 - 2 * edge) / pitch);
    for (let i = 0; i < n; i++) {
      const r = (k: number): number => hash01(seed, p.id, SALT_PLANT + line * 4096 + i * 4 + k);
      const height = heightM[0] + (heightM[1] - heightM[0]) * r(0);
      const half = Math.min((height * wide * far) / 2, pitch);
      const x = Math.min(Math.max(p.x0 + edge + (i + 0.5 + 0.3 * (r(1) - 0.5)) * pitch, p.x0 + edge + half), p.x1 - edge - half);
      if (x < 0 || x >= length) continue;
      out.push({ kind: 'bush', x, lateral, height, crown: (2 * half) / CARD_WIDE, rotation: 0, crop: 'himawari', tone: 0.3 + 0.4 * r(2) });
    }
    lateral += rowM * far;
  }
}

/** The plants that stand in a stretch's dry fields, in its frame. `shade` is a parcel's. */
export function generateFieldPlants(seed: number, land: LandUse, length: number, shade: (p: LandParcel) => number): Tree[] {
  const out: Tree[] = [];
  for (const p of land.parcels) {
    if (p.kind !== 'field' || p.lateral0 > DRY_CROPS.himawari.toM || p.x1 - p.x0 < LANDUSE_PARCEL_MIN_LENGTH_M) continue;
    if (dryCrop(shade(p)) === 'sunflowers') sow(seed, p, length, out);
  }
  return out;
}

export const fieldPlantFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.fieldPlants) {
    const half = (t.crown * CARD_WIDE) / 2;
    out.push({ source: 'middle.fieldPlants', kind: `field-${t.crop!}`, x0: t.x - half, x1: t.x + half, lateral0: t.lateral - HALF_M, lateral1: t.lateral + HALF_M, bottom: 0, top: t.height });
  }
};
