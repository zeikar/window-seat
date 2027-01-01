import { describe, expect, it } from 'vitest';
import { BLADE_SHAPES, CAMERA_HEIGHT, RICE, SEASON_FIELDS } from '../../config';
import { SEASONS, type Season } from '../../sim/season';
import { dryCrop } from '../../world/crops';
import { generateChunk } from '../../world/generate';
import { biomeWeights } from '../../world/biomes';
import { WATER_LAMP } from '../waterLamps';
import { RICE_ROWS_GLSL, RICE_TUFTS, RIPE_TUFTS, STUBBLE, riceAlong, riceAlongLean, riceGrowth, riceOffset, rowCrop } from './riceRows';

describe('the rice rows', () => {
  it('stand far enough apart that a frame moves a row clearly less than half way to the next', () => {
    // The rows sweep past the window, so a frame's step is what decides how the eye pairs them up:
    // past half a row they seem to run backwards. The default speed at 30 frames a second, as
    // a weak device draws it, with room to spare on that half.
    const step = 60 / 3.6 / 30;
    expect(step / RICE.rowM).toBeLessThan(0.42);
    // Nor does a frame that comes late, at 25 a second, reach the half.
    expect(60 / 3.6 / 25 / RICE.rowM).toBeLessThan(0.5);
    // At the top speed at 60 frames a second too (at 30 they pass the half: PLAN §6).
    expect(100 / 3.6 / 60 / RICE.rowM).toBeLessThan(0.42);
  });

  it('are straight but for a few centimetres, and lean alike over a field', () => {
    for (const field of [0.03, 0.37, 0.5, 0.92]) {
      const lean = (riceOffset(170, field) - riceOffset(0, field)) / 170;
      expect(Math.abs(lean)).toBeLessThanOrEqual(RICE.lean + 1e-3);
      for (let l = 0; l < 60; l += 0.5) expect(Math.abs(riceOffset(l, field) - lean * l)).toBeLessThan(0.1);
    }
  });

  it('run nearly along the line in a share of the fields, wide enough apart to show the water between them (#302)', () => {
    const fields = Array.from({ length: 4000 }, (_, i) => (i + 0.5) / 4000);
    const share = fields.filter(riceAlong).length / fields.length;
    expect(share).toBeCloseTo(RICE.along.share, 1);
    for (const field of fields) expect(Math.abs(riceAlongLean(field))).toBeLessThanOrEqual(RICE.along.lean);
    // Just planted, a row hides less of what lies behind it than the gap to the next, as the eye looks down on the near fields.
    const lateral = 26;
    expect(BLADE_SHAPES.youngRice.maxHeight / ((CAMERA_HEIGHT + 1) / lateral)).toBeLessThan(2 * RICE.along.rowM);
    // What the train's own way makes them slide out or in by in a frame, at 100 km/h and 30 a second, is far under half a row.
    expect(((100 / 3.6 / 30) * RICE.along.lean) / RICE.along.rowM).toBeLessThan(0.1);
  });

  it('have tufts on Low no taller than the rows its shader looks at for each place on the water (#324)', () => {
    // Two rows before the place, and in a full field's rows away from the line three; each tuft stands up to `deepOff` nearer or farther than its place.
    const { deepM, deepOff, lines } = RICE_TUFTS;
    expect(lines[0]).toBeLessThanOrEqual(2);
    expect(lines[0] * deepM[0]).toBeLessThanOrEqual(2 * deepM[0] - deepOff);
    expect(lines[1] * deepM[1]).toBeLessThanOrEqual(3 * deepM[1] - 2 * deepOff);
  });

  it('go on to the far levee as strokes on a phone held sideways, where its tufts are too small to draw (#324)', () => {
    // 390 pixels high at Low’s real resolution, 50° of view; a near field ends some 50 m out.
    const px = (out: number): number => (2 * out * Math.tan((25 * Math.PI) / 180)) / 390;
    const { merge, thin, tall, deepM } = RICE_TUFTS;
    const behind = (out: number): number => (deepM[0] * CAMERA_HEIGHT) / (out * px(out));
    expect(px(50) / tall[0]).toBeLessThan((thin[0] + thin[1]) / 2);
    // The nearest are tufts yet, the farthest one stroke.
    expect(behind(22)).toBeGreaterThan(merge.px.young[0]);
    expect(behind(50)).toBeLessThan(merge.px.young[1]);
  });

  it('stand unevenly on Low along the line, so that a frame’s step pairs no tuft up with its neighbour (#324)', () => {
    const { everyM, sway } = RICE_TUFTS.along;
    // Where they crowd and where they thin out; never one before the other.
    const [far, waves] = sway;
    expect(far * waves).toBeLessThan(1);
    expect((1 + far * waves) / (1 - far * waves)).toBeGreaterThan(1.6);
    // Over one place in the row a wave moves them by a good part of the way to the next.
    expect(2 * far * Math.sin((waves * everyM) / 2)).toBeGreaterThan(0.25 * everyM);
  });

  it('pass open, just planted and full within a minute’s ride through the paddies', () => {
    const minute = 1000;
    let windows = 0;
    let all = 0;
    for (const seed of [7, 42, 1, 2, 3, 4]) {
      const seen: { from: number; to: number; stage: string }[] = [];
      for (let k = 0; k < 100; k++) {
        const chunk = generateChunk(seed, k);
        for (const s of chunk.middle.groundStrips) {
          if (s.cover !== 'paddy' || s.lateral0 > 60) continue;
          const growth = riceGrowth(s.shade);
          seen.push({ from: chunk.start + s.x0, to: chunk.start + s.x1, stage: growth === 0 ? 'open' : growth < 0.5 ? 'young' : 'full' });
        }
      }
      for (let d = 0; d < 19_000; d += 250) {
        if ([0, 250, 500, 750, 1000].some((m) => biomeWeights(seed, d + m).paddies < 1)) continue;
        windows++;
        if (new Set(seen.filter((p) => p.to > d && p.from < d + minute).map((p) => p.stage)).size === 3) all++;
      }
    }
    expect(windows).toBeGreaterThan(10);
    expect(all / windows).toBeGreaterThan(0.9);
  });
});

describe('the fields by season (#362)', () => {
  const fields = Array.from({ length: 4000 }, (_, i) => (i + 0.5) / 4000);
  /** A function of the shader's own text, run as it is written there. */
  const shader = (name: string, season: Season): ((field: number) => number) => {
    const from = RICE_ROWS_GLSL.indexOf(`float ${name}(float field) {`);
    const body = RICE_ROWS_GLSL.slice(RICE_ROWS_GLSL.indexOf('{', from) + 1, RICE_ROWS_GLSL.indexOf('\n}', from)).replaceAll('float ', 'let ');
    const { kept, ripe, wet, crops } = SEASON_FIELDS[season];
    const run = new Function('field', 'uFieldSeason', 'fract', 'mix', body) as (...args: unknown[]) => number;
    return (field) => run(field, { x: kept, y: ripe, z: wet, w: crops }, (x: number) => x - Math.floor(x), (a: number, b: number, t: number) => a + (b - a) * t);
  };

  it('have grown as far for the lamps and the blades’ table as in the shader, in every season', () => {
    for (const season of SEASONS) {
      const growth = shader('riceGrowth', season);
      for (const field of fields) expect(growth(field), `${season} ${field}`).toBeCloseTo(riceGrowth(field, season), 9);
    }
  });

  it('are ripe or cut on dry ground in autumn, all cut in winter, and water with seedlings in spring', () => {
    for (const field of fields) {
      const open = riceGrowth(field) === 0;
      expect(riceGrowth(field, 'autumn')).toBe(open ? 0 : 1);
      expect(riceGrowth(field, 'winter')).toBe(0);
      const spring = riceGrowth(field, 'spring');
      if (open) expect(spring).toBe(0);
      else expect(spring).toBeGreaterThan(0);
      // Younger than the youngest of summer's, and so a mirror to the lamps too.
      expect(spring).toBeLessThanOrEqual(0.1);
      expect(spring).toBeLessThan(WATER_LAMP.covered);
    }
    expect(SEASONS.filter((season) => SEASON_FIELDS[season].wet)).toEqual(['summer', 'spring']);
    expect(fields.filter((field) => riceGrowth(field, 'autumn') === 0).length / fields.length).toBeCloseTo(RICE.openShare, 1);
  });

  it('stand on dry ground no taller than the rows their shaders look at for each place', () => {
    const { tall, off, lines, wide, ears } = RIPE_TUFTS;
    expect(tall[1] + off).toBeLessThanOrEqual(lines);
    // Nor does a tuft ever leave bare the line next behind it for good: each is taller than the way there.
    expect(tall[0]).toBeGreaterThan(1);
    // One is wider than a frame moves it at 60 km/h and 30 a second, and they stand unevenly, as the tufts of the rows along the line do.
    expect(wide).toBeGreaterThan(60 / 3.6 / 30);
    expect(ears).toBeGreaterThan(3);
    // A tuft of stubble never reaches the foot of the next, so that the rows are dots and not stripes.
    expect(STUBBLE.most).toBeLessThan(1);
    expect(2 * STUBBLE.wide).toBeLessThan(RICE.rowM / 2 / 2);
  });

  it('have their summer crops in summer alone, and lie dug where those stood else', () => {
    for (const season of SEASONS) {
      const [rows, sunflowers, fallow] = ['rowCrop', 'sunflowerField', 'fallowField'].map((name) => shader(name, season)) as [(f: number) => number, (f: number) => number, (f: number) => number];
      for (const field of fields) {
        const crop = dryCrop(field);
        const summer = season === 'summer';
        expect(rows(field) > 0.5, `${season} ${field}`).toBe(summer && rowCrop(field));
        expect(sunflowers(field)).toBe(summer && crop === 'sunflowers' ? 1 : 0);
        expect(fallow(field)).toBe(!summer && crop !== 'grass' ? 1 : 0);
      }
    }
  });
});
