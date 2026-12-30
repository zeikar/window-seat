import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, CRUISE_SPEED, LAND_SHADE } from '../../config';
import { GOLDEN_HOUR, SUMMER_DAY } from '../../palette';
import { generateChunk } from '../../world/generate';
import { createLook } from '../toon';
import { LandShade } from './landShade';

const SEED = 7;
/** This seed's cutting, tunnel and wood between open country (m). */
const [OPEN, CUTTING, WOOD] = [2505, 3366, 6990] as const;

function shadeOf(palette = GOLDEN_HOUR): (distance: number) => number {
  const { uLandCabin, uSunDir } = createLook(palette).uniforms;
  const shade = new LandShade(uLandCabin, uSunDir.value);
  const held = new Set<number>();
  return (distance) => {
    const k = Math.floor(distance / CHUNK_LENGTH);
    if (!held.has(k)) shade.hold(generateChunk(SEED, k));
    held.add(k);
    shade.update(distance);
    return uLandCabin.value;
  };
}

describe('the shade of the land in the carriage (#303)', () => {
  it('keeps the low sun out in a cutting and a wood, and not in the open', () => {
    const at = shadeOf();
    expect(at(OPEN)).toBe(0);
    expect(at(CUTTING)).toBeCloseTo(LAND_SHADE.deep, 6);
    expect(at(WOOD)).toBeGreaterThan(0.6);
  });

  it('sinks and comes back over a second or so, and never flickers with the trunks', () => {
    const at = shadeOf();
    let last = at(6700);
    let most = 0;
    for (let d = 6700; d < 7100; d += CRUISE_SPEED / 60) {
      const now = at(d);
      most = Math.max(most, Math.abs(now - last));
      last = now;
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(0.03);
  });

  it('is the same on a frame a ride starts at as on one ridden to', () => {
    const ridden = shadeOf();
    for (let d = 6500; d < 7010; d += 5) ridden(d);
    expect(shadeOf()(7010)).toBe(ridden(7010));
  });

  it('is none with the sun behind the car, high by day or low', () => {
    expect(shadeOf(SUMMER_DAY)(WOOD)).toBe(0);
    const { uLandCabin, uSunDir } = createLook(GOLDEN_HOUR).uniforms;
    uSunDir.value.z *= -1;
    const shade = new LandShade(uLandCabin, uSunDir.value);
    shade.hold(generateChunk(SEED, Math.floor(WOOD / CHUNK_LENGTH)));
    shade.update(WOOD);
    expect(uLandCabin.value).toBe(0);
  });
});
