import { describe, expect, it } from 'vitest';
import { GOLDEN_HOUR } from '../palette';
import { getBakedTextures } from './bake';
import { createLook } from './toon';
import { RICE_ROWS_GLSL } from './vegetation/riceRows';
import { createGroundMaterial } from './worldMaterials';

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();

describe('ground material', () => {
  it('paints the rice in the rows its blades stand in, and breaks them up along their length', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    const begin = shader.indexOf('// RICE_ROWS_BEGIN');
    const end = shader.indexOf('// RICE_ROWS_END');
    expect(begin).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(begin);
    // The one rule for both (vegetation/riceRows.ts, whose test holds the rows' spacing).
    const rows = shader.slice(begin, end).replace(/\/\/.*$/gm, '');
    expect(rows).toContain('(vLocal.x - riceOffset(vLocal.y, vShade)) / RICE_ROW');
    expect(rows).toContain('riceLines(row, vLocal.y,');
    expect(shader).toContain(RICE_ROWS_GLSL);
  });
});
