import { PerspectiveCamera, PlaneGeometry, Vector3, type Mesh, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { BLOOM, CABIN_SUN, CAMERA_FOV_DEG, CAMERA_NEAR_M, CARRIAGE_WALL_LATERAL, TRAIN_WINDOW_PITCH_M } from '../../config';
import { CABIN } from '../../materials';
import { DUSK, GOLDEN_HOUR, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY } from '../../palette';
import { getBakedTextures } from '../bake';
import { BENCH, CABIN_OPENING, Carriage, POLES, WINDOW } from '../Carriage';
import { createLook } from '../surface';
import { benchSun, CABIN_OPEN, CabinLight, cabinOpenness, cabinPast, cabinSunlight, shadeContacts, thrownSun, type CabinWall } from './cabin';

const DEG = Math.PI / 180;
const WALL_Z = -CARRIAGE_WALL_LATERAL;

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();
const newCarriage = () => new Carriage(look, textures, new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, CAMERA_NEAR_M, 8000));

/** A mesh's contact shading at its vertices near a height and z, facing as given. */
function openAt(mesh: Mesh, keep: (p: Vector3, n: Vector3) => boolean): number[] {
  const g = mesh.geometry;
  const [position, normal, open] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute(CABIN_OPEN)];
  const found: number[] = [];
  for (let i = 0; i < position.count; i++) {
    if (keep(new Vector3().fromBufferAttribute(position, i), new Vector3().fromBufferAttribute(normal, i))) found.push(open.getX(i));
  }
  return found;
}
const mean = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

describe('contact shading', () => {
  it('is the same every time the carriage is built', () => {
    const [a, b] = [newCarriage(), newCarriage()];
    for (const part of ['panels', 'seat', 'stainless', 'posters'] as const) {
      const [x, y] = [a[part], b[part]].map((mesh) => Array.from(mesh.geometry.getAttribute(CABIN_OPEN).array));
      expect(x, part).toEqual(y);
      expect(Math.min(...x!), part).toBeGreaterThan(0);
      expect(Math.max(...x!), part).toBeLessThanOrEqual(CABIN.lamp + 1e-6);
    }
  });

  it('darkens the wall down to the bench, under the rack, and leaves its middle alone', () => {
    const { panels } = newCarriage();
    // Out by the wall's end, clear of the window and its frame.
    const wall = (y0: number, y1: number): number =>
      mean(openAt(panels, (p, n) => n.z > 0.9 && Math.abs(p.z - WALL_Z) < 1e-6 && Math.abs(p.x) > 4 && p.y >= y0 && p.y <= y1));
    const middle = wall(1.2, 1.6);
    expect(wall(BENCH.backTop - 0.1, BENCH.backTop)).toBeLessThan(middle * 0.6);
    expect(wall(2.05, 2.09)).toBeLessThan(middle * 0.85);
  });

  it('darkens the kick plate under the cushion, and the crease between the seat and its back', () => {
    const { stainless, seat } = newCarriage();
    const kick = (y0: number, y1: number): number =>
      mean(openAt(stainless, (p, n) => n.z > 0.99 && Math.abs(p.z - (WALL_Z + BENCH.cushionFront - BENCH.kickInset)) < 1e-6 && p.y >= y0 && p.y <= y1));
    expect(kick(0.3, 0.35)).toBeLessThan(kick(0, 0.05) * 0.7);
    const back = (y0: number, y1: number): number => mean(openAt(seat, (p, n) => n.z > 0.7 && p.z < WALL_Z + 0.2 && p.y >= y0 && p.y <= y1));
    expect(back(BENCH.cushionTop - 0.01, BENCH.cushionTop + 0.01)).toBeLessThan(back(0.6, 0.7) * 0.9);
  });

  it('finds an open wall open and a corner half closed, the nearer the darker', () => {
    const floor: CabinWall = [0, -1, 0, 1];
    expect(cabinOpenness([], 1, 0, 0, 1)).toBe(1);
    expect(cabinOpenness([floor], CABIN.contactM + 0.01, 0, 1, 0)).toBe(1);
    const near = cabinOpenness([floor], 0.02, -0.5, 0, 1);
    const far = cabinOpenness([floor], 0.3, -0.5, 0, 1);
    expect(near).toBeLessThan(far);
    expect(far).toBeLessThan(1);
    expect(near).toBeGreaterThanOrEqual(CABIN.contactFloor);
  });

  it('gives a surface that touches nothing the ceiling light alone, falling towards the floor', () => {
    const plane = shadeContacts(new PlaneGeometry(1, 2, 1, 1).translate(0, 1, 0), []);
    const open = plane.getAttribute(CABIN_OPEN);
    expect(open.getX(0)).toBeCloseTo(CABIN.lamp, 6);
    expect(open.getX(2)).toBeCloseTo(CABIN.lampAtFloor, 6);
  });
});

const lit = (x: number, y: number, z: number, sun: Vector3): number => cabinSunlight(CABIN_OPENING, new Vector3(x, y, z), sun);

describe('the sun through the window', () => {
  // The golden hour's sun, and a straight one to reckon with: level, square to the window.
  const golden = look.uniforms.uSunDir.value.clone();
  const square = new Vector3(0, 0, -1);
  it('lights what faces the opening, and nothing behind the wall, the mullion or the bench back', () => {
    const middle = (WINDOW.bottom + WINDOW.top) / 2;
    expect(lit(0, middle, 0, square)).toBe(1);
    expect(lit(WINDOW.halfWidth + 0.2, middle, 0, square)).toBe(0);
    expect(lit(0, WINDOW.top + 0.2, 0, square)).toBe(0);
    expect(lit(0, 0.4, 0, square)).toBe(0);
    // The mullion is thinner than its shadow is soft across the aisle: dimmed, not black.
    expect(lit(WINDOW.mullionX, middle, WALL_Z + 0.1, square)).toBeLessThan(0.2);
    // Its corners are round.
    const corner = 0.05;
    expect(lit(WINDOW.halfWidth - corner, WINDOW.top - corner, WALL_Z + 0.1, square)).toBeLessThan(0.05);
  });

  it('comes from behind through the row of windows across the aisle, with nothing but their piers in the way', () => {
    const middle = (WINDOW.bottom + WINDOW.top) / 2;
    const behind = new Vector3(0, 0, 1);
    for (const x of [0, TRAIN_WINDOW_PITCH_M, -TRAIN_WINDOW_PITCH_M]) expect(lit(x, middle, 0, behind), `${x}`).toBe(1);
    expect(lit(TRAIN_WINDOW_PITCH_M / 2, middle, 0, behind)).toBe(0);
    // Each the other way round, its mullion too; and this side's bench has no back before it.
    expect(lit(-WINDOW.mullionX, middle, -WALL_Z - 0.1, behind)).toBeLessThan(0.2);
    expect(lit(-WINDOW.mullionX - 0.3, middle, -WALL_Z - 0.1, behind)).toBeGreaterThan(0.95);
    expect(lit(0, 0.4, 0, new Vector3(0, 0.3, 0.95).normalize())).toBeGreaterThan(0.95);
  });

  it('lands on the seats from behind only as low as the bench is given it', () => {
    const day = new Vector3(0.5, 0.62, 0.6).normalize();
    const lowered = benchSun(day, new Vector3());
    expect(Math.asin(lowered.y) / DEG).toBeCloseTo(CABIN_SUN.benchAcrossDeg, 6);
    expect(Math.atan2(lowered.x, lowered.z)).toBeCloseTo(Math.atan2(day.x, day.z), 6);
    const seats = (sun: Vector3): number => Math.max(...Array.from({ length: 50 }, (_, i) => lit(-2.5 + i * 0.1, BENCH.cushionTop, WALL_Z + 0.4, sun)));
    expect(seats(lowered)).toBeGreaterThan(0.95);
    expect(seats(day)).toBe(0);
    // One low enough is left as it stands.
    const low = new Vector3(0.5, 0.2, 0.8).normalize();
    expect(benchSun(low, new Vector3()).distanceTo(low)).toBe(0);
  });

  it('is thrown back by the panes across the aisle on its own bearing, from behind and low, onto the backs of the seats (#303)', () => {
    const back = thrownSun(golden, new Vector3());
    expect(back.length()).toBeCloseTo(1, 9);
    expect(back.z).toBeGreaterThan(0);
    expect(back.x / back.z).toBeCloseTo(golden.x / -golden.z, 6);
    expect(Math.asin(back.y) / DEG).toBeCloseTo(CABIN.thrown.deg, 6);
    // Some of the backs lie in it, and some do not.
    const backs = Array.from({ length: 60 }, (_, i) => lit(-3 + i * 0.1, 0.6, WALL_Z + 0.2, back));
    expect(Math.max(...backs)).toBeGreaterThan(0.95);
    expect(Math.min(...backs)).toBe(0);
    // Only the clear golden hour has it.
    expect(GOLDEN_HOUR.cabinGlow).toBe(1);
    for (const hour of [SUMMER_DAY, DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) expect(hour.cabinGlow).toBe(0);
  });

  it('is softer the farther its shadow falls', () => {
    const width = (z: number): number => {
      let soft = 0;
      for (let y = 1.8; y < 2.3; y += 0.002) if (lit(0, y, z, square) > 0.02 && lit(0, y, z, square) < 0.98) soft += 0.002;
      return soft;
    };
    expect(width(0.5)).toBeGreaterThan(width(WALL_Z + 0.1) * 1.8);
  });

  it('is lifted for the bench alone, on the same bearing, and never lowered', () => {
    const lifted = benchSun(golden, new Vector3());
    expect(lifted.length()).toBeCloseTo(1, 6);
    expect(Math.asin(lifted.y) / DEG).toBeCloseTo(CABIN_SUN.benchElevationDeg, 6);
    expect(Math.atan2(lifted.x, lifted.z)).toBeCloseTo(Math.atan2(golden.x, golden.z), 6);
    const high = new Vector3(0.3, 0.9, -0.3).normalize();
    expect(benchSun(high, new Vector3()).distanceTo(high)).toBe(0);
  });

  it('falls across the seats, with the mullion’s shadow in it, and leaves the crease in the shade', () => {
    const sun = benchSun(golden, new Vector3());
    const seat = (x: number, out: number): number => lit(x, BENCH.cushionTop, WALL_Z + out, sun);
    const across = Array.from({ length: 60 }, (_, i) => seat(-2 + i * 0.05, 0.4));
    expect(Math.max(...across)).toBeGreaterThan(0.95);
    // The mullion's shadow: a dip with light either side.
    const dip = across.indexOf(Math.min(...across.slice(5, 50)));
    expect(across[dip]!).toBeLessThan(0.6);
    expect(across[dip - 5]!).toBeGreaterThan(0.9);
    expect(across[dip + 5]!).toBeGreaterThan(0.9);
    expect(seat(-1, 0.15)).toBe(0);
    // The true sun clears the bench: what it is lifted for.
    expect(lit(-1, BENCH.cushionTop, WALL_Z + 0.4, golden)).toBeLessThan(0.05);
  });

  it('reaches both grab poles at the height of the window, not at the floor', () => {
    for (const x of POLES.x) {
      const at = (y: number): number => cabinSunlight(CABIN_OPENING, new Vector3(x, y, WALL_Z + POLES.out), golden, true);
      expect(at(1.3), `pole ${x}`).toBeGreaterThan(0.95);
      expect(at(0.3), `pole ${x}`).toBe(0);
      expect(at(2.4), `pole ${x}`).toBe(0);
    }
  });

  it('is swept over the seats by another train before the window: its shade by day, its light by night', () => {
    const sun = benchSun(golden, new Vector3());
    const seat = new Vector3(-1, BENCH.cushionTop, WALL_Z + 0.4);
    const at = (front: number, out: number, along: number): number => cabinSunlight(CABIN_OPENING, seat, sun, false, { from: front, to: front + 40, z: -2.6, out, along });
    const free = cabinSunlight(CABIN_OPENING, seat, sun);
    expect(free).toBeGreaterThan(0.9);
    const runs = Array.from({ length: 200 }, (_, i) => 12 - i * 0.1);
    for (const [out, along] of [[1, 0.2], [0, 1]] as const) {
      const lit = runs.map((front) => at(front, out, along));
      expect(lit[0]).toBeCloseTo(free * out, 6);
      expect(lit.at(-1)).toBeCloseTo(free * along, 6);
      // Its front comes over in under a metre and a half, and by no leap.
      const steps = lit.slice(1).map((v, i) => Math.abs(v - lit[i]!));
      expect(Math.max(...steps)).toBeLessThan(0.25);
      expect(steps.filter((v) => v > 1e-6).length).toBeLessThan(15);
    }
    // One end of the bench before the other.
    const [left, right] = [-1.4, -0.4].map((x) => cabinSunlight(CABIN_OPENING, new Vector3(x, BENCH.cushionTop, WALL_Z + 0.4), sun, false, { from: sun.x * 3, to: 40, z: -2.6, out: 1, along: 0.2 }));
    expect(Math.abs(left! - right!)).toBeGreaterThan(0.3);
  });

  it('is thrown back whole while another train is beyond the window, and eases as its end comes over (#303)', () => {
    // The way the shader follows it out: on the backs of the seats, to where the sun stands.
    const back = thrownSun(golden, new Vector3());
    const came = new Vector3(back.x, back.y, -back.z);
    const seat = (x: number): Vector3 => new Vector3(x, 0.6, WALL_Z + 0.2);
    const train = (to: number) => ({ from: to - 160, to, z: -2.6, out: 1, along: 0.35 });
    // In the shader's range, 30 m off, it takes nothing yet, from the backs or from the wall the light streams over.
    for (const x of [-3, 0, 3]) for (const to of [-34, -30, -20]) expect(cabinPast(seat(x), came, train(to))).toBe(1);
    let last = 1;
    let step = 0;
    for (let to = -20; to < 40; to += 0.1) {
      const now = cabinPast(seat(0), came, train(to));
      step = Math.max(step, last - now);
      last = now;
    }
    expect(last).toBeCloseTo(0.35, 6);
    expect(step).toBeLessThan(0.25);
  });
});

describe('CabinLight', () => {
  const strength = (cabin: CabinLight): number => Math.max(...cabin.uniforms.uCabinSunColor.value.toArray());

  it('follows the daylight: no sun and black windows in a tunnel, and back out of it as before', () => {
    const cabin = new CabinLight(createLook(GOLDEN_HOUR), CABIN_OPENING);
    const day = strength(cabin);
    const sky = cabin.uniforms.uCabinSky.value.getHex();
    expect(day).toBeGreaterThan(0.5);
    cabin.update(0.5);
    expect(strength(cabin)).toBeCloseTo(day / 2, 6);
    cabin.update(0);
    expect(strength(cabin)).toBe(0);
    expect(cabin.uniforms.uCabinSky.value.getHex()).toBe(0);
    expect(cabin.uniforms.uCabinLand.value.getHex()).toBe(0);
    // The room and its ceiling lights stay.
    expect(cabin.uniforms.uCabinCeiling.value.getHex()).not.toBe(0);
    cabin.update(1);
    expect(strength(cabin)).toBe(day);
    expect(cabin.uniforms.uCabinSky.value.getHex()).toBe(sky);
  });

  it('follows the sun: none with it down or along the train, all of it on either side of the car', () => {
    const golden = strength(new CabinLight(createLook(GOLDEN_HOUR), CABIN_OPENING));
    const own = createLook(GOLDEN_HOUR);
    const cabin = new CabinLight(own, CABIN_OPENING);
    own.uniforms.uSunDir.value.set(0.5, -0.05, -0.8).normalize();
    cabin.update(1);
    expect(strength(cabin)).toBe(0);
    own.uniforms.uSunDir.value.set(0.95, 0.3, 0.02).normalize();
    cabin.update(1);
    expect(strength(cabin)).toBe(0);
    own.uniforms.uSunDir.value.set(0.5, 0.3, 0.8).normalize();
    cabin.update(1);
    expect(strength(cabin)).toBeCloseTo(golden, 6);
  });

  it('has another train’s share: most of a sun ahead kept out, its lamps lit by night, nothing of a sun behind', () => {
    const own = createLook(GOLDEN_HOUR);
    const cabin = new CabinLight(own, CABIN_OPENING);
    const passed = cabin.uniforms.uCabinPassed.value;
    expect(passed.toArray()).toEqual([1, 1]);
    Object.assign(cabin.passing, { from: -30, to: 8, z: -2.6, keeps: 0.8, lamps: 0 });
    cabin.update(1);
    expect(passed.x).toBe(1);
    expect(passed.y).toBeCloseTo(0.2, 9);
    expect(cabin.uniforms.uCabinPassing.value.toArray()).toEqual([-30, 8, -2.6]);
    // With the sun down only what faces the train is lit, by the train.
    own.uniforms.uSunDir.value.set(0.5, -0.05, -0.8).normalize();
    cabin.passing.lamps = 0.4;
    cabin.update(1);
    expect(strength(cabin)).toBeCloseTo(0.4, 1);
    expect(passed.toArray()).toEqual([0, 1]);
    expect(cabin.benchSun.z).toBeLessThan(0);
    cabin.update(0);
    expect(strength(cabin)).toBe(0);
    own.uniforms.uSunDir.value.set(0.5, 0.3, 0.8).normalize();
    cabin.passing.lamps = 0;
    cabin.update(1);
    expect(passed.toArray()).toEqual([1, 1]);
  });

  it('lets the light in through a break in the rain’s cloud, on the seats, by how far it is open (#304)', () => {
    const own = createLook(RAINY_DAY);
    const cabin = new CabinLight(own, CABIN_OPENING);
    expect(strength(cabin)).toBe(0);
    own.uniforms.uGap.value.x = 0.5;
    cabin.update(1);
    const half = strength(cabin);
    own.uniforms.uGap.value.x = 1;
    cabin.update(1);
    expect(half).toBeGreaterThan(0.2);
    expect(strength(cabin)).toBeCloseTo(2 * half, 6);
    // From ahead, through the window; onto the seats.
    expect(cabin.sun.z).toBeLessThan(0);
    const seats = Array.from({ length: 50 }, (_, i) => lit(-2.5 + i * 0.1, BENCH.cushionTop, WALL_Z + 0.4, cabin.benchSun));
    expect(Math.max(...seats)).toBeGreaterThan(0.8);
    cabin.update(0);
    expect(strength(cabin)).toBe(0);
    // It is gone before the sun's comes, so that nothing sweeps over the seats from the one's side to the other's.
    const clears = createLook(GOLDEN_HOUR);
    clears.uniforms.uGap.value.x = 1;
    clears.uniforms.uGapCast.value.w = 2;
    const both = new CabinLight(clears, CABIN_OPENING);
    const strengths: number[] = [];
    for (let k = 0; k <= 100; k++) {
      clears.uniforms.uOvercast.value = 1 - k / 100;
      both.update(1);
      strengths.push(strength(both));
      expect(both.sun.equals(clears.uniforms.uSunDir.value)).toBe(k >= 50);
      // And what a low sun throws back from across the aisle, and its wash over the walls, are never of the break's light; nor its patches of the sun's.
      expect(both.uniforms.uCabinGlow.value).toBe(k >= 50 ? 1 : 0);
      expect(both.uniforms.uCabinGap.value.x).toBe(k >= 50 ? 0 : 1);
      expect(both.uniforms.uCabinGap.value.y).toBe(2);
      if (k > 0) expect(Math.abs(strengths[k]! - strengths[k - 1]!)).toBeLessThan(0.12);
    }
    expect(strengths[50]).toBeCloseTo(0, 6);
    expect(strengths[0]).toBeGreaterThan(0.5);
    expect(strengths[100]).toBeGreaterThan(0.5);
    // By night it is next to nothing, and with the sky closed the clear hours have what they had.
    const night = createLook(RAINY_NIGHT);
    night.uniforms.uGap.value.x = 1;
    expect(strength(new CabinLight(night, CABIN_OPENING))).toBeLessThan(half);
    const golden = createLook(GOLDEN_HOUR);
    const shut = new CabinLight(golden, CABIN_OPENING);
    expect(shut.sun.equals(golden.uniforms.uSunDir.value)).toBe(true);
  });

  it('is shared by every surface of the interior, which never gets bright enough to bloom', () => {
    const { cabin, panels, seat, stainless, posters, straps } = newCarriage();
    for (const mesh of [panels, seat, stainless, posters, straps]) {
      const { uniforms, defines } = mesh.material as ShaderMaterial;
      expect(uniforms.uCabinSunColor, mesh.name).toBe(cabin.uniforms.uCabinSunColor);
      expect(uniforms.uCabinSun!.value, mesh.name).toBe(mesh === seat ? cabin.benchSun : cabin.sun);
      expect(defines, mesh.name).toHaveProperty('SURFACE_CABIN');
    }
    expect(CABIN.cap).toBeLessThan(BLOOM.threshold - BLOOM.knee);
  });
});
