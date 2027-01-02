import { Vector3, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CARRIAGE_FLOOR_HEIGHT, CRUISE_SPEED, LEAF_LIGHT, PLATFORM_HEIGHT_M, STATION_BRAKE_DECEL } from '../../config';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY, type Palette } from '../../palette';
import { nextStop } from '../../world/line';
import { stationLook } from '../../world/stationLooks';
import { greatTreeOf } from '../../world/stations';
import { benchSun } from './cabin';
import { LEAF_LIGHT_GLSL, LeafLight, leafShadeAt, stillness } from './leafLight';

const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** The shader's own function, run here: its GLSL is plain arithmetic, but for the types. */
const run = new Function('x', 'y', 'z', 'sun', 'leaf', 'fine', 'sin', 'cos', 'sqrt', 'abs', 'min', 'max', 'floor', 'fract', 'step', 'mix', 'smoothstep', LEAF_LIGHT_GLSL.slice(LEAF_LIGHT_GLSL.indexOf('{') + 1, LEAF_LIGHT_GLSL.lastIndexOf('}')).replaceAll('float ', 'let ')) as (...args: unknown[]) => number;
const leafLight = (x: number, y: number, z: number, sun: Vector3, leaf: Vector4, fine = 1): number => run(x, y, z, sun, leaf, fine, Math.sin, Math.cos, Math.sqrt, Math.abs, Math.min, Math.max, Math.floor, (v: number) => v - Math.floor(v), (edge: number, v: number) => (v < edge ? 0 : 1), mix, smoothstep);

const sunOf = ({ sunElevationDeg, sunAzimuthDeg }: Palette): Vector3 => {
  const [e, a] = [(sunElevationDeg * Math.PI) / 180, (sunAzimuthDeg * Math.PI) / 180];
  return new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
};
const SUNS = [SUMMER_DAY, GOLDEN_HOUR].map(sunOf);
/** The light of a tree whose shade's middle is at x = 0, on the land. */
const LEAF = new Vector4(0, LEAF_LIGHT.deep, 1, 0);

describe("the sun through a great tree's leaves (#300)", () => {
  it('lies in patches over the platform: some of it in full sun, more of it in full shade, with soft edges between', () => {
    for (const sun of SUNS) {
      let [lit, shade, all] = [0, 0, 0];
      for (let x = -4; x <= 4; x += 0.05) {
        for (let z = -6.6; z < -1.6; z += 0.05) {
          const l = leafLight(x, PLATFORM_HEIGHT_M, z, sun, LEAF);
          if (l > 0.9) lit++;
          else if (l < 1 - 0.9 * LEAF_LIGHT.deep) shade++;
          all++;
        }
      }
      expect(lit / all).toBeGreaterThan(0.12);
      expect(lit / all).toBeLessThan(0.5);
      expect(shade / all).toBeGreaterThan(0.35);
      expect((all - lit - shade) / all).toBeGreaterThan(0.08);
    }
  });

  it('is roundish: about as long one way as the other, a hand to a good stride wide', () => {
    const [sun] = SUNS;
    const at = (x: number, z: number): boolean => leafLight(x, PLATFORM_HEIGHT_M, z, sun!, LEAF) > 0.55;
    // The mean length of the runs in the sun along either way.
    const runs = (along: boolean): number => {
      let [n, total] = [0, 0];
      for (let across = 0; across < 5; across += 0.1) {
        let length = 0;
        for (let u = -4; u < 4; u += 0.02) {
          if (along ? at(u, -1.7 - across) : at(-2.5 + across, -4 + u * 0.55)) length += along ? 0.02 : 0.011;
          else if (length > 0) {
            n++;
            total += length;
            length = 0;
          }
        }
      }
      return total / n;
    };
    const [along, out] = [runs(true), runs(false)];
    for (const m of [along, out]) {
      expect(m).toBeGreaterThan(0.1);
      expect(m).toBeLessThan(0.8);
    }
    expect(along / out).toBeGreaterThan(0.55);
    expect(along / out).toBeLessThan(1.8);
  });

  it('is there by the tree alone, comes on without a step, and leaves all of the sun elsewhere', () => {
    for (const sun of SUNS) {
      for (const x of [LEAF_LIGHT.aroundM[1], -LEAF_LIGHT.aroundM[1], 20, -90]) expect(leafLight(x, 1, -4, sun, LEAF)).toBe(1);
      expect(leafLight(0, 1, -LEAF_LIGHT.outM[1], sun, LEAF)).toBe(1);
      expect(leafLight(0, 1, -4, sun, new Vector4(0, 0, 1, 0))).toBe(1);
      for (const step of [[0.01, 0], [0, 0.01]] as const) {
        for (let u = 0; u < 18; u += 0.01) {
          const [x, z] = step[0] ? [u - 9, -4.3] : [1.3, -u];
          expect(Math.abs(leafLight(x + step[0], PLATFORM_HEIGHT_M, z - step[1], sun, LEAF) - leafLight(x, PLATFORM_HEIGHT_M, z, sun, LEAF))).toBeLessThan(0.35);
        }
      }
    }
  });

  it('moves by no more than some centimetres in the wind, and comes round without a jump', () => {
    const [sun] = SUNS;
    for (let x = -3; x < 3; x += 0.13) {
      const l = (phase: number): number => leafLight(x, PLATFORM_HEIGHT_M, -4, sun!, new Vector4(0, 1, 1, phase));
      expect(l(2 * Math.PI)).toBeCloseTo(l(0), 6);
      // At any moment it is the light of somewhere not a hand's breadth away.
      const near = Array.from({ length: 81 }, (_, i) => Math.floor(i / 9)).map((i, n) => leafLight(x + ((n % 9) - 4) * 0.02, PLATFORM_HEIGHT_M, -4 + (i - 4) * 0.02, sun!, new Vector4(0, 1, 1, 0)));
      expect(l(1.1)).toBeGreaterThan(Math.min(...near) - 0.12);
      expect(l(1.1)).toBeLessThan(Math.max(...near) + 0.12);
    }
    expect(LEAF_LIGHT.swayM).toBeLessThan(0.06);
  });
});

describe("the great trees' light along the line", () => {
  /** The first stop of seed 7 with a tree. */
  const stop = ((): number => {
    let after = -1;
    for (;;) {
      const f = nextStop(7, after);
      if (stationLook(7, f.segment).tree) return f.stop;
      after = f.stop;
    }
  })();
  const light = (): { leaf: Vector4; cabin: Vector4; at: LeafLight } => {
    const [leaf, cabin] = [new Vector4(), new Vector4()];
    return { leaf, cabin, at: new LeafLight(7, leaf, cabin) };
  };

  it('lies by its tree, a little towards the stop, from before its station is in sight till after; and by no other', () => {
    const f = nextStop(7, stop - 1);
    const tree = greatTreeOf(7, f.segment, stationLook(7, f.segment))!;
    for (const d of [-90, -40, 0, 40, 90]) expect(leafShadeAt(7, stop + d)).toBeCloseTo(f.stop + tree.x + tree.inward * LEAF_LIGHT.inwardM, 6);
    expect(leafShadeAt(7, stop + 600)).toBeNaN();
    // The reference views' stations have none.
    for (const s of [nextStop(7, -1), nextStop(7, nextStop(7, -1).stop)]) expect(leafShadeAt(7, s.stop)).toBeNaN();
  });

  it('is faint under a crown closed by snow (#369)', () => {
    const { leaf, cabin, at } = light();
    at.update(stop, 0, 0, SUMMER_DAY.cloudShadow, true);
    expect(leaf.y).toBeCloseTo(LEAF_LIGHT.snowed * LEAF_LIGHT.deep, 6);
    expect(cabin.y).toBe(leaf.y);
  });

  it('is there only while a sun shines, and as deep in either', () => {
    const { leaf, cabin, at } = light();
    for (const sunny of [SUMMER_DAY, GOLDEN_HOUR]) {
      at.update(stop, 0, 0, sunny.cloudShadow);
      expect(leaf.y).toBeCloseTo(LEAF_LIGHT.deep, 6);
      expect(cabin.y).toBe(leaf.y);
    }
    for (const sunless of [DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) {
      at.update(stop, 0, 0, sunless.cloudShadow);
      expect(leaf.y).toBe(0);
      expect(cabin.y).toBe(0);
    }
  });

  it('slides with the land, and in a view where no time passes stands still', () => {
    const { leaf, cabin, at } = light();
    at.update(stop, 0, 5, 1);
    const [x, still] = [leaf.x, cabin.z];
    expect(still).toBe(1);
    at.update(stop + 3, 0, 5, 1);
    expect(leaf.x - x).toBeCloseTo(3, 6);
    expect(cabin.z).toBe(1);
    at.update(stop + 3.05, 0.1, 5, 1);
    expect(cabin.z).toBeCloseTo(stillness(0.5), 6);
    expect(leaf.z).toBe(1);
  });

  it('lights the seats as much at a walk as at a stand: as the train halts only the pattern parts out of it', () => {
    const sun = new Vector3();
    for (const from of SUNS) {
      benchSun(from, sun);
      const seats = (rest: number, speed: number): number => {
        let [sum, n] = [0, 0];
        for (let x = -1.8; x <= 1.8; x += 0.06) {
          for (const [y, z] of [[0.46, -0.7], [0.46, -0.8], [0.46, -0.9], [0.46, -1], [0.7, -1.15], [0.85, -1.15]] as const) {
            sum += leafLight(x, y + CARRIAGE_FLOOR_HEIGHT, z, sun, new Vector4(rest, LEAF_LIGHT.deep, stillness(speed), 0), LEAF_LIGHT.finer);
            n++;
          }
        }
        return sum / n;
      };
      const rests = Array.from({ length: 25 }, (_, i) => (i - 12) * 0.5);
      const mean = (speed: number): number => rests.reduce((sum, r) => sum + seats(r, speed), 0) / rests.length;
      const standing = mean(0);
      for (const speed of [0.3, 0.6, 1, 2]) expect(Math.abs(mean(speed) - standing) / standing, `${speed} m/s`).toBeLessThan(0.1);
      for (const r of rests) expect(Math.abs(seats(r, 1) - seats(r, 0)), `at ${r}`).toBeLessThan(0.1);
    }
  });

  it('never flickers over the seats, from cruising speed to a stand and away: at most three changes of light in any second', () => {
    const sun = new Vector3();
    const leaf = new Vector4();
    const dt = 1 / 60;
    for (const way of [-1, 1]) {
      for (const from of SUNS) {
        benchSun(from, sun);
        // Points over the seats, a back and the floor (the rig's x, height and z).
        for (const [px, py, pz] of [-1.7, -1.1, -0.5, 0.1, 0.7, 1.3].flatMap((x) => [[x, 0.46, -0.75], [x, 0.46, -0.95], [x, 0.8, -1.15], [x, 0, -0.2]] as const)) {
          for (const rest of [-6, -4, -2.5, -1, 0, 1.2, 2.5, 4, 6]) {
            // Backwards in time from the stand, as braking and drawing away are alike.
            const moments: number[] = [];
            let [far, speed, last, rising] = [0, 0, NaN, 0];
            for (let t = 0; far < 60; t += dt) {
              speed = Math.min(speed + STATION_BRAKE_DECEL * dt, CRUISE_SPEED);
              far += speed * dt;
              leaf.set(rest + way * far, LEAF_LIGHT.deep, stillness(speed), 2 * Math.PI * LEAF_LIGHT.swayHz * t);
              const l = leafLight(px, py + CARRIAGE_FLOOR_HEIGHT, pz, sun, leaf, LEAF_LIGHT.finer);
              if (Number.isNaN(last)) last = l;
              // A change: it turns to brighter or darker by more than an eighth of the sun.
              if (rising !== 1 && l > last + 0.12) {
                moments.push(t);
                rising = 1;
              } else if (rising !== -1 && l < last - 0.12) {
                moments.push(t);
                rising = -1;
              }
              if (rising === 0) continue;
              last = rising > 0 ? Math.max(last, l) : Math.min(last, l);
            }
            for (let i = 3; i < moments.length; i++) expect(moments[i]! - moments[i - 3]!, `at ${px}, ${py}, ${pz}`).toBeGreaterThan(1);
          }
        }
      }
    }
  });
});
