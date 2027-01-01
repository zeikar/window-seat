import { describe, expect, it } from 'vitest';
import { BALLAST_SHOULDER_M, BALLAST_TUFTS, CHUNK_LENGTH, GRASS_CREEP_M, GROUND_TILE_M, MIDDLE_BAND_MIN } from '../config';
import { PADDY_ROWS } from '../materials';
import { GOLDEN_HOUR } from '../palette';
import { getBakedTextures } from './bake';
import { CREEP_GLSL, creep } from './relief';
import { createLook } from './toon';
import { RICE_ROWS_GLSL, RICE_TUFTS_GLSL } from './vegetation/riceRows';
import { BRIGHT_FLOOR, GROVE_FLOOR } from './villages';
import { createWatersideMaterial } from './watersideMaterial';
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

  it('stands painted tufts in the rows on Low alone, where no blades do (#324)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    // The two ways, by the define every preset above Low has: which of them a line of the shader is on.
    const side = (at: number): string | undefined => {
      const open: string[] = [];
      for (const [line] of shader.slice(0, at).matchAll(/^ *#(if|else|endif).*$/gm)) {
        const what = line.trim();
        if (what === '#endif') open.pop();
        else if (what === '#else') open.push(`not ${open.pop()}`);
        else open.push(what);
      }
      return open.at(-1);
    };
    const call = shader.indexOf('riceTufts(vLocal, vSize,');
    expect(call).toBeGreaterThan(0);
    for (const at of [shader.indexOf(RICE_TUFTS_GLSL), call]) expect(side(at)).toBe('not #ifdef SURFACE_ENV_MAP');
    expect(side(shader.indexOf('riceLines(row, vLocal.y,'))).toBe('#ifdef SURFACE_ENV_MAP');
  });

  it('asks nothing of the rice on Low in a field still open water, and one wave of the wind of the water and the rice (#327)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    const rice = shader.slice(shader.indexOf('// RICE_ROWS_BEGIN'), shader.indexOf('// RICE_ROWS_END'));
    // Derivatives before the way round, as they must be.
    expect(rice).toMatch(/#ifndef SURFACE_ENV_MAP[^#]*dFdx[^#]*if \(planted > 0\.0\)\n    #endif\n    \{\n/);
    expect(rice.trimEnd().endsWith('}')).toBe(true);
    // Eight sines each time: the function, a dry crop's, and the paddy's one.
    expect(shader.split('windWave(').length - 1).toBe(3);
    expect(rice).not.toContain('windWave(');
  });

  it('never lays more than the whole of a rice row over the water, which light water would leave black (#322)', () => {
    // A young field's strongest tufts add up to more on Low.
    const { young } = PADDY_ROWS;
    expect(young.tint + young.line).toBeGreaterThan(1);
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    const [held, laid] = ['\n      closed = min(closed, 1.0);', 'color = mix(color, rice, closed);'].map((line) => shader.indexOf(line)) as [number, number];
    expect(held).toBeGreaterThan(shader.lastIndexOf('float closed = '));
    expect(laid).toBeGreaterThan(held);
  });

  it('lays a paddy’s water, its rings and its mirrors only where the season floods it, on Low too (#362)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    expect(shader).toContain('bool dry = vKind < 0.5 && uFieldSeason.z < 0.5;');
    // All of the water is in the one branch a dry paddy has no part in, and what stands in it upside down (the far levee, the rows' own feet, Low's tufts) in another.
    const main = shader.indexOf('void main() {');
    const block = (head: string): string => {
      const at = shader.indexOf(head, main);
      expect(at, head).toBeGreaterThan(main);
      return shader.slice(at, shader.indexOf('\n  }', at));
    };
    const water = block('if ((vKind < 0.5 && !dry) || ditch) {');
    const planted = block('} else if (vKind < 0.5) {\n    // The far levee');
    const ground = block('if (dry) {\n    // A paddy in a season without water');
    // Left and right of each other: a dry one never comes to the second.
    expect(shader.indexOf(planted)).toBe(shader.indexOf(ground) + ground.length + 3);
    const calls: [string, string][] = [['waterSlope(', water], ['waterShade(', water], ['RUFFLES', water], ['WET_RING * rainRings(', water], ['climb', planted], ['riceTufts(', planted], ['ROWS_MIRRORED', planted]];
    for (const [call, where] of calls) {
      expect(where, call).toContain(call);
      expect(shader.slice(main).split(call).length, call).toBe(where.split(call).length);
    }
    expect(ground).toContain('riceStubble(vLocal,');
    // Nor has it the water's pale edge at its levees; and the rain darkens it as it does any earth.
    expect(shader).toContain('if (vKind < 0.5 && !dry) color = mix(color, 1.25 * mix(uGrassMid, uStubble, 0.45)');
    expect(shader).toContain('if (uWet > 0.0 && (dry || vKind > 0.5)');
  });

  it('paints ripe rice on Low alone, which has no blades, and keeps its gold on every preset (#362)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    expect(shader).toMatch(/#ifndef SURFACE_ENV_MAP\n[^#]*ears = ripeRice\([^#]*#endif/);
    // Its light is told by its strength alone, as far as it holds, and not in the summer's rice.
    expect(shader.split('RIPE_HOLD').length).toBe(2);
    expect(shader.indexOf('RIPE_HOLD')).toBeLessThan(shader.indexOf('// RICE_ROWS_BEGIN'));
  });

  it('stands the rain in a farm track’s wheel ruts, never in patches from side to side of it (#232)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    const track = shader.slice(shader.indexOf('if (vKind > 2.5 && vKind < 3.5) {', shader.indexOf('Wet by the rain')));
    const [own, others] = track.split('} else {') as [string, string];
    expect(own).toContain('rutPuddles(across, vLocal.y, wet)');
    expect(own).toContain('wetPools(');
    expect(own).not.toContain('wetGround(');
    expect(others).toContain('wetGround(');
  });

  it('grows the verge’s grass in over a forest’s floor, and the land’s over a valley’s side, by the one rule of the blades that stand there (#194)', () => {
    const ground = createGroundMaterial(look, textures.waves, textures.grass);
    const valley = createWatersideMaterial(look, textures, { water: 'river', surf: false });
    for (const [material, reach] of [[ground, GRASS_CREEP_M.forest], [valley, GRASS_CREEP_M.valley]] as const) {
      expect(material.fragmentShader).toContain(CREEP_GLSL);
      expect(material.fragmentShader.split('creep(').length).toBeGreaterThan(2);
      expect(Number(material.defines.CREEP_M)).toBe(reach);
      expect(Number(material.defines.MIDDLE_FROM)).toBe(MIDDLE_BAND_MIN);
    }
    // Uneven: from hardly in at all to nearly the whole way, within a few posts of the fence.
    const at = Array.from({ length: 400 }, (_, i) => creep(i / 10));
    expect(Math.min(...at)).toBeLessThan(0.25);
    expect(Math.max(...at)).toBeGreaterThan(0.75);
    for (const c of at) expect(c >= 0 && c <= 1).toBe(true);
  });

  it('grows low grass in patches over the verge’s ballast, joining across chunks, and more of it the farther out from the track (#297)', () => {
    const patches = (CHUNK_LENGTH / GROUND_TILE_M) * BALLAST_TUFTS.tiles[0];
    expect(Math.abs(patches - Math.round(patches))).toBeLessThan(1e-9);
    expect(BALLAST_TUFTS.least[0]).toBeGreaterThan(BALLAST_TUFTS.least[1]);
    // The most of it is in sight over the bench, before the ballast ends.
    expect(BALLAST_TUFTS.overM[1]).toBeGreaterThan(BALLAST_SHOULDER_M.from);
    expect(BALLAST_TUFTS.overM[1]).toBeLessThan(BALLAST_SHOULDER_M.from + BALLAST_SHOULDER_M.reach);
  });

  it('takes that grass out of what shines as wet stone in the rain (#297)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    const [mixed, less, wet] = ['color = mix(color, stones, ballast);', 'ballast *= 1.0 - smoothstep(0.0, 0.06, tuft);', '? 1.0 : ballast;'].map((line) => shader.indexOf(line)) as [number, number, number];
    expect(mixed).toBeGreaterThan(0);
    expect(less).toBeGreaterThan(mixed);
    expect(wet).toBeGreaterThan(less);
  });

  it('keeps the light on a bamboo grove’s floor, which it darkens under the cedars (#297)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    const [from, to] = /float grove = step\((\d\.\d+), vShade\) \* step\(vShade, (\d\.\d+)\)/.exec(shader)!.slice(1).map(Number) as [number, number];
    const dark = Number(/step\((\d\.\d+), vShade\) \* smoothstep\(WOOD_FLOOR_FROM/.exec(shader)![1]);
    expect(BRIGHT_FLOOR).toBeLessThan(from);
    expect(from < GROVE_FLOOR && GROVE_FLOOR < to).toBe(true);
    expect(dark > to && dark < 1).toBe(true);
  });

  it('greens the floor of a bright wood alone, by the shade it is given (#351)', () => {
    const shader = createGroundMaterial(look, textures.waves, textures.grass).fragmentShader;
    const [at, either] = /if \(abs\(vShade - (\d\.\d+)\) < (\d\.\d+)\) floor0/.exec(shader)!.slice(1).map(Number) as [number, number];
    const green = (shade: number): boolean => Math.abs(shade - at) < either;
    expect([BRIGHT_FLOOR, GROVE_FLOOR, 1].map(green)).toEqual([true, false, false]);
  });
});
