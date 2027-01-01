import { describe, expect, it } from 'vitest';
import { CLOUD_FIRST_TOWER, CLOUD_FIRST_TOWER_ALONE, CLOUD_LANES, CLOUD_SUN_CLEARANCE_DEG, CRUISE_SPEED, RAIN_LANES, STREAK_FAN, STREAK_LANES, SUN_DISC_RADIUS_DEG } from '../config';
import { DUSK, GOLDEN_HOUR, NIGHT, SUMMER_DAY } from '../palette';
import { CLOUD_PLACE_SIZE, CloudField, GAP_LANE, isSoft } from './cloudField';
import { CLOUD_TEXELS_PER_DEG, CLOUD_TILES, type CloudTile } from './cloudPaint';

type Cloud = ReturnType<CloudField['clouds']>[number];
/** What the window shows: about 37° either way. */
const inView = (c: Cloud): boolean => Math.abs(c.azimuth) < 37;
/** One hour at cruising speed (m). */
const HOUR_M = CRUISE_SPEED * 3600;
const TOWERS = CLOUD_LANES.findIndex((lane) => lane.kind === 'tower');

describe('the clouds’ places', () => {
  it('are the same for a seed and a distance, however the ride came there', () => {
    const ridden = new CloudField(7);
    for (let d = 0; d <= 40_000; d += 130) ridden.move(d, 0);
    ridden.move(40_000, 0);
    const joined = new CloudField(7);
    joined.move(40_000, 0);
    expect(ridden.clouds()).toEqual(joined.clouds());
    expect([...ridden.places]).toEqual([...joined.places]);
    expect(new CloudField(8).clouds()).not.toEqual(new CloudField(7).clouds());
  });

  it('go round the whole sky, whatever the distance', () => {
    for (const lane of CLOUD_LANES) expect(360 % lane.pitchDeg, lane.kind).toBe(0);
    const field = new CloudField(3);
    for (const d of [0, 777, 123_456, 5_000_000]) {
      field.move(d, 0);
      for (const c of field.clouds()) expect(Math.abs(c.azimuth), `${d} m`).toBeLessThan(180 + 40);
    }
  });

  describe('a ride’s first tower (#274)', () => {
    const SEEDS = 200;
    /** The towers in the pool: where each stands, its size and its tile. */
    const towersOf = ({ count, places, looks }: CloudField): { at: number; foot: number; scale: number; tile: CloudTile }[] =>
      [...Array(count).keys()]
        .filter((i) => places[4 * i + 3] === TOWERS)
        .map((i) => ({ at: places[4 * i]!, foot: places[4 * i + 1]!, scale: places[4 * i + 2]!, tile: CLOUD_TILES[looks[4 * i + 2]!]! }));
    const firsts = Array.from({ length: SEEDS }, (_, seed) => {
      const field = new CloudField(seed);
      const towers = towersOf(field).sort((a, b) => Math.abs(a.at) - Math.abs(b.at));
      const { at, foot, scale, tile } = towers[0]!;
      return { seed, field, at, scale, tile, span: (tile.width / CLOUD_TEXELS_PER_DEG) * scale, top: foot + tile.rise * scale };
    });

    it('always towers in the window, its body whole and its top just under the window’s upper edge', () => {
      for (const { seed, at, span, scale, top } of firsts) {
        // Beyond the window's side (35° out) goes less than a third of it, its slope.
        expect(-35 - (at - span / 2), `seed ${seed}`).toBeLessThan(span / 3);
        expect(at + span / 2, `seed ${seed}`).toBeLessThan(CLOUD_FIRST_TOWER.rightDeg[1] + 1e-3);
        // A tower, not a bank: more than twice as high as the hills, whatever its shape.
        expect(top, `seed ${seed}`).toBeGreaterThan(10.5);
        expect(top, `seed ${seed}`).toBeLessThan(13.7);
        expect(span, `seed ${seed}`).toBeLessThan(CLOUD_FIRST_TOWER.spanDeg + 1e-3);
        // Not so much larger than it was painted that its texels show.
        expect(scale, `seed ${seed}`).toBeLessThan(1.1);
      }
    });

    it('reaches into the picture on a phone held upright, 12° to either side', () => {
      for (const { seed, at, span } of firsts) expect(at + span / 2 + 12, `seed ${seed}`).toBeGreaterThan(5.9);
    });

    it('is of any shape, and stands elsewhere and higher or lower from seed to seed', () => {
      const shapes = CLOUD_TILES.filter((t) => t.kind === 'tower');
      for (const tile of shapes) expect(firsts.filter((f) => f.tile === tile).length).toBeGreaterThan(SEEDS / shapes.length / 2);
      const spread = (of: readonly number[]): number => Math.max(...of) - Math.min(...of);
      expect(spread(firsts.map((f) => f.at))).toBeGreaterThan(15);
      expect(spread(firsts.map((f) => f.top))).toBeGreaterThan(2.5);
      // The wide shapes too: of each, a good many stand well apart.
      for (const tile of shapes) {
        const places = firsts.filter((f) => f.tile === tile).map((f) => f.at).sort((a, b) => a - b);
        expect(places[Math.floor(0.9 * places.length)]! - places[Math.floor(0.1 * places.length)]!, `tile ${CLOUD_TILES.indexOf(tile)}`).toBeGreaterThan(8);
      }
      // Two rides seldom begin alike.
      const looks = new Set(firsts.map((f) => `${CLOUD_TILES.indexOf(f.tile)} ${Math.round(f.at / 3)} ${Math.round(f.top)}`));
      expect(looks.size).toBeGreaterThan(50);
    });

    it('stands clear of the sun at every hour: whole by day, at golden hour and at dusk, and by the night’s moon still well over the hills, if lower', () => {
      for (const [hour, { sunAzimuthDeg: azimuth, sunElevationDeg: elevation }] of Object.entries({ day: SUMMER_DAY, golden: GOLDEN_HOUR, dusk: DUSK, night: NIGHT })) {
        const tops: number[] = [];
        for (const { seed, field, at, span, scale } of firsts) {
          const find = (sun?: Parameters<CloudField['clouds']>[0]): Cloud => field.clouds(sun).find((c) => c.kind === 'tower' && Math.abs(c.azimuth - at) < 1e-3)!;
          const [whole, now] = [find(), find({ azimuth, elevation })];
          if (hour !== 'night') expect(now.top, `${hour}, seed ${seed}`).toBeCloseTo(whole.top, 6);
          // The tile's top is a little over the cloud's.
          tops.push(now.top - 1.1 * scale);
          if (Math.abs(azimuth - at) < span / 2 && elevation > 0) expect(now.top, `${hour}, seed ${seed}`).toBeLessThan(elevation);
        }
        // The hills stand some 4° high.
        expect(Math.min(...tops), hour).toBeGreaterThan(8);
        expect(tops.filter((t) => t > 9).length / SEEDS, hour).toBeGreaterThan(0.7);
      }
    });

    it('is followed by others: none of its shape or its size for the next hour, and its shape again later', () => {
      const { pitchDeg, driftDegPerKm } = CLOUD_LANES[TOWERS]!;
      for (const { seed, tile, scale } of firsts) {
        // Ridden to and fro by a few places, so that all of them come into the pool.
        const field = new CloudField(seed);
        const met = new Set<number>();
        for (let step = -CLOUD_FIRST_TOWER_ALONE; step <= CLOUD_FIRST_TOWER_ALONE; step++) {
          field.move((step * pitchDeg * 1000) / driftDegPerKm, 0);
          for (const other of towersOf(field)) {
            const place = Math.round(other.at / pitchDeg);
            if (place === 0 || Math.abs(place) > CLOUD_FIRST_TOWER_ALONE) continue;
            met.add(place);
            expect(other.tile, `seed ${seed}, place ${place}`).not.toBe(tile);
            expect(other.scale, `seed ${seed}, place ${place}`).not.toBe(scale);
          }
        }
        // The next four either way: about an hour's ride and more.
        expect(met.size).toBe(2 * 4);
      }
      const field = new CloudField(7);
      const later = new Set<CloudTile>();
      for (let hour = 2; hour < 12; hour++) {
        field.move(hour * HOUR_M, 0);
        for (const { tile } of towersOf(field)) later.add(tile);
      }
      expect(later).toContain(firsts[7]!.tile);
    });
  });

  it('move on: over an hour every tower in the window has left it, and the hours do not repeat', () => {
    const field = new CloudField(7);
    const look = (d: number): string => {
      field.move(d, 0);
      return JSON.stringify(field.clouds().filter((c) => inView(c) && c.kind === 'tower').map((c) => [Math.round(c.span * 10), Math.round(c.top * 10)]));
    };
    const seen = new Set<string>();
    for (let h = 0; h < 12; h++) seen.add(look(h * HOUR_M));
    expect(seen.size).toBeGreaterThan(9);
    // The first tower: out of the window within the hour.
    field.move(HOUR_M, 0);
    const first = CLOUD_LANES.find((l) => l.kind === 'tower')!;
    expect((HOUR_M / 1000) * first.driftDegPerKm).toBeGreaterThan(2 * 37);
  });

  it('never stand two alike side by side', () => {
    for (let seed = 0; seed < 20; seed++) {
      const field = new CloudField(seed);
      field.move(seed * 31_000, 0);
      const { places, tiles } = field;
      const lanes = CLOUD_LANES.map((_, l) => [...Array(field.count).keys()].filter((i) => places[4 * i + 3] === l).sort((a, b) => places[4 * a]! - places[4 * b]!));
      lanes.forEach((of, l) => {
        for (let i = 1; i < of.length; i++) {
          const [a, b] = [of[i - 1]!, of[i]!].map((o) => `${tiles[4 * o]},${tiles[4 * o + 1]}`);
          expect(a, `seed ${seed}, lane ${l}, place ${i}`).not.toBe(b);
        }
      });
    }
  });

  it('never hide the sun, wherever it stands, on a three-hour ride: every tower and bank passes clear under it, sinking no faster than it drifts', () => {
    for (const [azimuth, elevation] of [[60, 12], [20, 9], [-10, 5], [30, 55]] as const) {
      const sun = { azimuth, elevation };
      for (const seed of [7, 4914]) {
        const field = new CloudField(seed);
        const step = 5;
        let nearest = Infinity;
        let fastest = 0;
        let before = new Map<string, number>();
        for (let t = 0; t <= 3 * 3600; t += step) {
          field.move(t * CRUISE_SPEED, t);
          const now = new Map<string, number>();
          const seen = new Map<string, number>();
          for (const c of field.clouds(sun)) {
            if (isSoft(c.kind)) continue;
            // The same cloud from step to step: by its size, which is its own.
            const id = `${c.kind} ${c.span.toFixed(6)} ${(c.top - c.bottom).toFixed(6)}`;
            seen.set(id, (seen.get(id) ?? 0) + 1);
            now.set(id, c.foot);
            const away = Math.abs(((c.azimuth - azimuth + 540) % 360) - 180);
            if (away < c.span / 2 + SUN_DISC_RADIUS_DEG) nearest = Math.min(nearest, elevation - c.top);
            const last = before.get(id);
            if (last !== undefined && seen.get(id) === 1) fastest = Math.max(fastest, Math.abs(c.foot - last) / step);
          }
          before = now;
        }
        expect(nearest, `sun at ${azimuth}°, ${elevation}°, seed ${seed}`).toBeGreaterThanOrEqual(CLOUD_SUN_CLEARANCE_DEG - 1e-6);
        // Never faster than the clouds slide by.
        const slides = Math.max(...CLOUD_LANES.filter((l) => !isSoft(l.kind)).map((l) => (l.driftDegPerKm * CRUISE_SPEED) / 1000 + l.windDegPerMin / 60));
        expect(fastest, `sun at ${azimuth}°, ${elevation}°, seed ${seed}`).toBeLessThan(slides);
      }
    }
  });

  it('have wisps in the window at nearly every time, large and not only along its top (#233)', () => {
    let seen = 0;
    let low = 0;
    let looks = 0;
    for (const seed of [1, 7, 11, 77]) {
      const field = new CloudField(seed);
      for (let minute = 0; minute < 240; minute += 3) {
        field.move(minute * 60 * CRUISE_SPEED, minute * 60);
        // Whole in the window, which shows some 13° above the horizon.
        const wisps = field.clouds().filter((c) => c.kind === 'wisp' && Math.abs(c.azimuth) + c.span / 2 < 37 && c.top < 13);
        looks++;
        if (wisps.some((c) => c.span > 13)) seen++;
        if (wisps.some((c) => c.foot < 7)) low++;
      }
    }
    expect(seen / looks).toBeGreaterThan(0.7);
    expect(low / looks).toBeGreaterThan(0.3);
  });

  it('go with the wind while the train stands: the wisps and streaks visibly in ten seconds, the towers and banks hardly', () => {
    const field = new CloudField(7);
    const before = field.slid.slice();
    field.move(0, 10);
    CLOUD_LANES.forEach((lane, l) => {
      const went = Math.abs(field.slid[l]! - before[l]!);
      if (isSoft(lane.kind)) expect(went, lane.kind).toBeGreaterThan(0.5);
      else expect(went, lane.kind).toBeLessThan(0.1);
    });
  });

  it('are gathered for a view: all that show in it, few that do not, in their order, and written only when one comes or goes', () => {
    const field = new CloudField(7);
    let writes = 0;
    const steps = 2000;
    for (let i = 0; i <= steps; i++) {
      const rewritten = field.move(i * 10, i / 2);
      if (field.look(0, 40, -16, 16, rewritten)) writes++;
      if (i % 100 !== 0) continue;
      const seen = field.clouds().filter((c) => Math.abs(c.azimuth) < 40 + c.span / 2 && c.bottom < 16);
      expect(field.inView).toBe(seen.length);
      const lanes = [...Array(field.inView).keys()].map((n) => field.view.places[n * CLOUD_PLACE_SIZE + 3]!);
      expect(lanes).toEqual([...lanes].sort((a, b) => a - b));
    }
    expect(field.inView).toBeLessThan(field.count / 2);
    expect(writes).toBeLessThan(steps / 20);
    // Looking down at the seats, none.
    field.look(0, 30, -40, -4, false);
    expect(field.inView).toBe(0);
  });

  it('close the sky over only when asked to: under a clear one the rain clouds are not there, and closed they leave no gap', () => {
    for (const lane of RAIN_LANES) expect(360 % lane.pitchDeg).toBe(0);
    for (const seed of [7, 11, 4914]) {
      const field = new CloudField(seed);
      const bare = new CloudField(seed, CLOUD_LANES);
      for (const d of [0, 9000, 70_000]) {
        field.closing = false;
        field.look(0, 40, -16, 16, field.move(d, 0));
        bare.look(0, 40, -16, 16, bare.move(d, 0));
        expect(field.clouds()).toEqual(bare.clouds());
        expect(field.inView).toBe(bare.inView);
        const n = bare.inView * CLOUD_PLACE_SIZE;
        for (const of of ['places', 'tiles', 'looks'] as const) expect(field.view[of].subarray(0, n)).toEqual(bare.view[of].subarray(0, n));
        field.closing = true;
        expect(field.look(0, 40, -16, 16, false)).toBe(true);
        const rain = field.clouds().slice(bare.clouds().length);
        for (let azimuth = -36; azimuth <= 36; azimuth += 2) {
          const over = rain.filter((c) => Math.abs(c.azimuth - azimuth) < c.span / 2 && c.top > 11);
          expect(over.length, `seed ${seed}, ${d} m, ${azimuth}°`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('are without a tower or a bank in a season that has none, the ride’s first too, over an hour’s ride, in the view or out of it (#363)', () => {
    for (const seed of [7, 11, 4914]) {
      const field = new CloudField(seed);
      field.heaps = false;
      for (let d = 0; d <= HOUR_M; d += 500) {
        field.look(0, 40, -16, 16, field.move(d, d / CRUISE_SPEED));
        expect(field.clouds().filter((c) => !isSoft(c.kind)), `seed ${seed}, ${d} m`).toEqual([]);
        for (let n = 0; n < field.inView; n++) expect(isSoft(CLOUD_TILES[field.view.looks[n * CLOUD_PLACE_SIZE + 2]!]!.kind)).toBe(true);
      }
      // They were only not looked at: back in summer they stand where they did.
      const summers = new CloudField(seed);
      field.heaps = true;
      for (const f of [field, summers]) f.look(0, 40, -16, 16, f.move(HOUR_M, 3600));
      expect(field.clouds()).toEqual(summers.clouds());
      expect(field.inView).toBe(summers.inView);
    }
  });

  it('have a season’s high streaks behind them all, as many as show, slanting or not, and none of them in summer (#363)', () => {
    for (const lane of STREAK_LANES) expect(360 % lane.pitchDeg).toBe(0);
    const field = new CloudField(7);
    expect(field.count - field.common).toBe(STREAK_LANES.reduce((n, lane) => n + 360 / lane.pitchDeg, 0));
    const first = CLOUD_LANES.length + RAIN_LANES.length;
    const laneOf = (n: number): number => field.view.places[n * CLOUD_PLACE_SIZE + 3]!;
    const laid = (): number[] => [...Array(field.inView).keys()].map(laneOf);
    field.look(0, 40, -16, 16, field.move(500, 0));
    expect(Math.max(...laid())).toBeLessThan(first);
    const summers = field.clouds().length;
    field.streaks = true;
    for (const [lift, slant] of [[0, 0], [-3, 0.3], [4, -0.2]] as const) {
      [field.lift, field.slant] = [lift, slant];
      // They go by themselves: seen by all of what they reach, and none of them lost at the view's edge.
      for (const high of [6, 16]) {
        field.look(0, 40, -4, high, true);
        const lanes = laid();
        const own = lanes.filter((lane) => lane >= first);
        expect(own.length, `${lift} ${slant}`).toBeGreaterThan(3);
        expect(lanes.slice(0, own.length)).toEqual(own);
        const there = field.clouds().slice(summers);
        const reaches = (c: Cloud): boolean => Math.abs(c.azimuth) < 40 + c.span / 2 && c.bottom - (Math.abs(slant) * (1 + STREAK_FAN) * c.span) / 2 < high;
        expect(own.length).toBe(there.filter(reaches).length);
      }
    }
    field.streaks = false;
    field.look(0, 40, -16, 16, false);
    expect(Math.max(...laid())).toBeLessThan(first);
  });

  it('have the gap drawn after them all while the sky breaks open, and only then (#304)', () => {
    const field = new CloudField(7);
    field.closing = true;
    field.look(0, 40, -16, 16, field.move(500, 0));
    const [n, places] = [field.inView, field.view.places.slice()];
    field.opening = true;
    expect(field.look(0, 40, -16, 16, false)).toBe(true);
    expect(field.inView).toBe(n + 1);
    expect(field.view.places[n * CLOUD_PLACE_SIZE + 3]).toBe(GAP_LANE);
    expect(field.view.places.subarray(0, n * CLOUD_PLACE_SIZE)).toEqual(places.subarray(0, n * CLOUD_PLACE_SIZE));
    expect(field.look(0, 40, -16, 16, false)).toBe(false);
    field.opening = false;
    expect(field.look(0, 40, -16, 16, false)).toBe(true);
    expect(field.inView).toBe(n);
  });

  it('are written over in place: a move makes no new arrays, and says when a place changed', () => {
    const field = new CloudField(1);
    const { places, tiles, looks, slid } = field;
    field.move(1, 0);
    expect(field.move(2, 0)).toBe(false);
    expect(field.move(100_000, 0)).toBe(true);
    expect([field.places, field.tiles, field.looks, field.slid]).toEqual([places, tiles, looks, slid]);
    expect(field.places).toBe(places);
  });
});
