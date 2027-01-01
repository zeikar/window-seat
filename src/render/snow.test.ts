import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PLATFORM_EDGE_LATERAL_M, PLATFORM_HEIGHT_M, PLATFORM_WIDTH_M, CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, LOOP_TRACK_SPACING_M, RAIN } from '../config';
import { SNOW_LIES } from '../materials';
import { generateChunk } from '../world/generate';
import { VEHICLE_LOOKS } from '../world/vehicles';
import { placedShapes } from './hamletEdges';
import { HOUSE_PARTS } from './houseMesh';
import { WET_GLSL } from './rain/wet';
import { SNOW_COVER_GLSL, SNOW_GLSL, SNOW_MARK, SNOW_MARK_GLSL, SNOW_OPEN_GLSL, SNOW_TRACKS_GLSL, SNOW_TUFT_GLSL, snowCover } from './snow';
import { vehicleGeometry } from './vehicleMesh';
import { createHouseGeometry, fillHouses } from './villages';

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
/** What the shader's functions call, at a place where nothing changes from pixel to pixel. */
const BUILT_IN = {
  smoothstep,
  clamp: (x: number, a: number, b: number): number => Math.min(Math.max(x, a), b),
  fwidth: () => 0,
  vec2: (x: number, y: number) => ({ x, y }),
  mix: (a: number, b: number, t: number): number => a + (b - a) * t,
  fract: (x: number): number => x - Math.floor(x),
  mod: (x: number, y: number): number => x - y * Math.floor(x / y),
  sin: Math.sin, abs: Math.abs, min: Math.min, max: Math.max, log2: Math.log2, length: (v: Vector3) => v.length(),
};
/** A GLSL function of numbers, as JavaScript: the shader's own text is what is tried here. */
function run<F>(glsl: string, name: string, args: readonly string[], scope: Record<string, unknown> = {}): F {
  const from = glsl.indexOf('{', glsl.search(new RegExp(`(float|vec3) ${name}\\(`)));
  let depth = 0;
  let to = from;
  do depth += glsl[to] === '{' ? 1 : glsl[to] === '}' ? -1 : 0;
  while (depth > 0 && ++to);
  const body = glsl.slice(from + 1, to).replace(/\b(float|vec2|vec4) (\w+) =/g, 'let $2 =');
  const given = { ...BUILT_IN, ...scope };
  return new Function(...Object.keys(given), `return (${args.join(', ')}) => {${body}}`)(...Object.values(given)) as F;
}

const snowOn = run<(up: number) => number>(SNOW_GLSL, 'snowOn', ['up']);
const strokesAt = (sun: number) => run<(p: { x: number; y: number }) => number>(SNOW_GLSL, 'snowStrokes', ['p'], { uSunDir: { y: sun } });
const tuft = run<(cell: { x: number; y: number }) => number>(SNOW_TUFT_GLSL, 'snowTuft', ['cell']);
const tracks = run<(across: number, along: number) => number>(SNOW_TRACKS_GLSL, 'snowTracks', ['across', 'along']);
const markOf = run<(n: Vector3) => number>(SNOW_MARK_GLSL, 'snowMark', ['n']);
const cover = (open: number, deck = 0): ((turn: Vector3, world: Vector3, mark: number, mapped: boolean, bend: number, hollow: number) => number) =>
  run(SNOW_COVER_GLSL, 'snowCover', ['turn', 'world', 'mark', 'mapped', 'bend', 'hollow'], { snowOn, snowTracks: tracks, snowOpen: () => open, uRainAt: 0, uDeckAt: deck });

describe('the snow that lies (#368)', () => {
  it('lies in the shader where its twin says, by view and by shelter', () => {
    for (const open of [0, 1]) {
      const shader = cover(open);
      for (const up of [-1, 0, 0.2, 0.34, 0.42, 0.7, 1]) {
        for (const mark of [0, -1, -2, 1, 2]) {
          for (const bend of [0, 20]) {
            const turn = new Vector3(Math.sqrt(1 - up * up), up, 0);
            expect(shader(turn, new Vector3(3, 1, -60), mark, false, bend, 0), `${open} ${up} ${mark} ${bend}`).toBeCloseTo(snowCover({ up, mark, open, bend }), 6);
          }
        }
      }
    }
  });

  it('lies on no upright face, no underside, no wire, and nowhere the rain would not reach', () => {
    for (const up of [-1, -0.3, 0, 0.1, 0.3]) expect(snowCover({ up }), `${up}`).toBe(0);
    for (const up of [0.46, 0.7, 1]) expect(snowCover({ up }), `${up}`).toBe(1);
    expect(snowCover({ up: 1, bend: SNOW_LIES.thin[1] })).toBe(0);
    for (const mark of [0, -1, 1, 1.5, 2, 3.5]) expect(snowCover({ up: 1, mark, open: 0 })).toBe(0);
  });

  it('keeps out of a tunnel and from under a roof near the line, by the rain’s own shelter, and lies on all the land farther out', () => {
    // Inside from 10 m behind to 10 m before, out to 12 m from the eye and up to 2 m over it.
    const rainOn = run<(world: Vector3) => number>(WET_GLSL, 'rainOn', ['world'], {
      uShelter: { x: -10, y: 10, z: -12, w: 0 },
      uShelterTop: 2,
      vec4: (x: number, y: number, z: number, w: number) => ({ x, y, z, w }),
    });
    const open = run<(world: Vector3) => number>(SNOW_OPEN_GLSL, 'snowOpen', ['world'], { rainOn });
    expect(open(new Vector3(0, 0, -6))).toBe(0);
    expect(open(new Vector3(0, 2.5, -6))).toBe(1);
    expect(open(new Vector3(14, 0, -6))).toBe(1);
    expect(open(new Vector3(0, 0, -14))).toBe(1);
    // What is told of near by is not asked of the land beyond.
    const beyond = run<(world: Vector3) => number>(SNOW_OPEN_GLSL, 'snowOpen', ['world'], { rainOn: () => 0 });
    expect(beyond(new Vector3(0, 0, -60))).toBe(1);
  });

  it('is swept from a platform but for a strip along its back, by the track and across a passing loop', () => {
    const up = new Vector3(0, 1, 0);
    for (const across of [0, LOOP_TRACK_SPACING_M]) {
      const shader = cover(1, across);
      const at = (back: number): number => {
        const lateral = PLATFORM_EDGE_LATERAL_M + across + back;
        // The edge waves: along 60 m of it, at the same place out.
        const all = Array.from({ length: 60 }, (_, x) => shader(up, new Vector3(x, PLATFORM_HEIGHT_M - CAMERA_HEIGHT, -lateral - CAMERA_ACROSS_AISLE), 0, true, 0, 0));
        expect(Math.round(all.reduce((a, b) => a + b) / 60), `${across} ${back}`).toBe(snowCover({ up: 1, lateral, height: PLATFORM_HEIGHT_M, deck: across, mapped: true }));
        return Math.max(...all);
      };
      for (const back of [0.3, 1.5, 2.5]) expect(at(back)).toBe(0);
      expect(at(PLATFORM_WIDTH_M - 0.2)).toBe(1);
    }
    // What stands on it, and the ground behind it, are not its deck.
    expect(snowCover({ up: 1, lateral: PLATFORM_EDGE_LATERAL_M + 1, height: PLATFORM_HEIGHT_M + 0.45, mapped: true })).toBe(1);
    expect(snowCover({ up: 1, lateral: PLATFORM_EDGE_LATERAL_M + 1, height: PLATFORM_HEIGHT_M })).toBe(1);
  });

  it('leaves a lane its two wheel tracks, and stays where it lies when the place along the line comes round', () => {
    for (let z = 0; z < 40; z += 0.7) {
      for (const s of [-1, 1]) expect(tracks(s * SNOW_LIES.tracks.atM, z)).toBeGreaterThan(0.9);
      for (const across of [0, 1.5, -1.5]) expect(tracks(across, z)).toBe(0);
    }
    const strokes = strokesAt(0.6);
    for (let x = 0; x < 300; x += 1.7) for (const y of [7, 19, 60, 140]) expect(strokes({ x: x + RAIN.rings.wrapM, y })).toBeCloseTo(strokes({ x, y }), 2);
    const tufts = RAIN.rings.wrapM / SNOW_LIES.tufts.everyM;
    expect(tufts).toBe(Math.round(tufts));
    let stand = 0;
    for (let x = 0; x < tufts; x++) {
      for (let y = 8; y < 14; y++) {
        expect(tuft({ x: x - tufts, y })).toBe(tuft({ x, y }));
        if (tuft({ x, y }) < SNOW_LIES.tufts.share) stand++;
      }
    }
    expect(stand / (6 * tufts)).toBeGreaterThan(0.05);
    expect(stand / (6 * tufts)).toBeLessThan(0.25);
  });

  it('has more of its hollows the lower the sun, and never all of the land in them or none', () => {
    const share = (sun: number): number => {
      const strokes = strokesAt(sun);
      let all = 0;
      for (let x = 0; x < 600; x += 3) for (let y = 7; y < 120; y *= 1.05) all += strokes({ x, y }) > 0.2 ? 1 : 0;
      return all / (200 * Math.ceil(Math.log(120 / 7) / Math.log(1.05)));
    };
    const [low, high] = [share(0.1), share(0.6)];
    expect(low).toBeGreaterThan(high + 0.08);
    expect(high).toBeGreaterThan(0.15);
    expect(low).toBeLessThan(0.6);
  });

  it('takes the sun whole by day, less of it in a hollow, and little of the moon', () => {
    const lit = (day: number) => run<(level: number, hollow: number) => number>(SNOW_GLSL, 'snowLit', ['level', 'hollow'], { snowDay: () => day });
    expect(lit(1)(1, 0)).toBe(1);
    expect(lit(1)(1, 1)).toBeCloseTo(1 - SNOW_LIES.hollow, 4);
    expect(lit(0)(1, 0)).toBeCloseTo(SNOW_LIES.moon, 4);
    expect(lit(1)(0, 0)).toBe(0);
  });

  it('reads the marks of a normal’s length, and nothing of a unit one', () => {
    const n = new Vector3(0.36, 0.48, 0.8);
    const at = (length: number): number => markOf(n.clone().multiplyScalar(length));
    for (const unit of [1, 0.999, 1.001]) expect(at(unit)).toBe(0);
    expect(at(SNOW_MARK.foot)).toBeCloseTo(1, 6);
    expect(at(SNOW_MARK.top)).toBeCloseTo(2, 6);
    expect(at(SNOW_MARK.roof)).toBe(-1);
    expect(at(SNOW_MARK.edge)).toBe(-2);
    expect(at(SNOW_MARK.roadFrom)).toBeCloseTo(3, 6);
    expect(at(SNOW_MARK.roadTo)).toBeCloseTo(4, 6);
    // Drawn to length one each is the unit one to the last bit, so that no other season knows of it.
    const unit = Float32Array.from([0.36, 0.48, 0.8]);
    for (const mark of Object.values(SNOW_MARK)) for (const x of unit) expect(Math.fround(x * mark) / mark).toBe(x);
  });
});

describe('the eaves that carry it', () => {
  it('are marked on the roofs of every finish, tiles and sheet alike, and nothing else of a house is', () => {
    const { geometry, writer } = createHouseGeometry();
    const finishes = new Map<string, number>();
    for (let k = 0; k < 120; k++) {
      for (const house of generateChunk(7, k).middle.houses) {
        fillHouses(geometry, writer, [house]);
        let edges = 0;
        for (let t = 0; t < writer.triangles.slice(0, HOUSE_PARTS.length).reduce((a, b) => a + b, 0); t++) {
          const at = [0, 1, 2].map((i) => writer.index[t * 3 + i]!);
          const n = at.map((i) => new Vector3().fromArray(writer.normal, i * 3));
          const marks = n.map(markOf);
          const up = n[0]!.clone().normalize().y;
          // Of what stands upright only an eave's edge: it reaches from its foot, which is bare, to its top, which is white.
          const white = marks.map((mark) => snowCover({ up, mark }));
          if (Math.abs(up) < 0.2 && Math.max(...white) > 0) {
            const y = at.map((i) => writer.position[i * 3 + 1]!);
            expect(Math.min(...y), house.look.form).toBeGreaterThan(1.5);
            if (Math.min(...white) === 0) edges++;
          }
        }
        finishes.set(house.look.roof, Math.max(finishes.get(house.look.roof) ?? 0, edges));
      }
    }
    expect([...finishes.keys()].length).toBeGreaterThanOrEqual(4);
    for (const [finish, edges] of finishes) expect(edges, finish).toBeGreaterThanOrEqual(4);
  });

  it('are marked on the roofs of sheds and shrines, and on no boat, pier, vehicle or other thing in the same paints', () => {
    const edged = Object.entries(placedShapes()).filter(([, shape]) => {
      const n = shape.getAttribute('normal');
      return Array.from({ length: n.count }, (_, i) => markOf(new Vector3().fromBufferAttribute(n, i))).some((mark) => mark !== 0);
    });
    expect(edged.map(([kind]) => kind).sort()).toMatchInlineSnapshot(`
      [
        "hall",
        "harbour-shed",
        "house-a",
        "house-b",
        "house-c",
        "net-shed",
        "shed",
      ]
    `);
    for (const shape of VEHICLE_LOOKS.map(vehicleGeometry)) {
      const n = shape.getAttribute('normal');
      for (let i = 0; i < n.count; i++) expect(markOf(new Vector3().fromBufferAttribute(n, i))).toBe(0);
    }
  });
});
