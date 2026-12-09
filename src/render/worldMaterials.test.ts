import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR } from '../palette';
import { getBakedTextures } from './bake';
import { createLook } from './toon';
import { createGroundMaterial } from './worldMaterials';

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();

describe('ground material', () => {
  it('runs the rice rows along the line, so the train moves parallel to them and they cannot strobe', () => {
    const shader = createGroundMaterial(look, textures.paddyWater, textures.grass).fragmentShader;
    const begin = shader.indexOf('// RICE_ROWS_BEGIN');
    const end = shader.indexOf('// RICE_ROWS_END');
    expect(begin).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(begin);
    // The code between the markers, without its comments.
    const rows = shader.slice(begin, end).replace(/\/\/.*$/gm, '');
    // The pattern is a function of the lateral position within the paddy (vLocal.y) alone:
    // nothing that varies along the line (x) enters it.
    expect(rows).toMatch(/vLocal\.y\s*\/\s*uRiceRow/);
    expect(rows).not.toMatch(/vLocal\.x|vLocal\)|vLocal\s*[^.]|vUv|vWorld|vViewPos|gl_FragCoord|position/);
  });
});
