import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, MIDDLE_BAND_MAX, TRACK_POLES } from '../config';
import { farVillageAt } from './farVillages';
import { ridgeHeight } from './generate';
import { landUseIn } from './landuse';
import { pylonsIn } from './pylons';
import { generateTrackPoles, poleLinesIn, PYLON_CLEAR_M, wireHeight } from './trackPoles';

const SPAN_M = 24_000;
const SEEDS = [7, 11, 3, 20, 21, 22, 23, 24];
const ALL = SEEDS.flatMap((seed) => poleLinesIn(seed, 0, SPAN_M).map((line) => ({ seed, line })));

describe('the poles beside the farm tracks (#302)', () => {
  it('go beside some of the tracks between fields, never beside two neighbours', () => {
    expect(ALL.length).toBeGreaterThan(30);
    for (const seed of SEEDS) {
      const tracks = poleLinesIn(seed, 0, SPAN_M).map((l) => l.track);
      for (const id of tracks) expect(tracks).not.toContain(id + 1);
    }
  });

  it('stand on the ground beside the track, clear of it, of every other and of every ditch', () => {
    for (const { seed, line } of ALL) {
      const land = landUseIn(seed, line.x - 3, line.x + 6);
      const road = land.roads.find((r) => r.id === line.track)!;
      expect(road.x0 - line.x).toBeGreaterThan(TRACK_POLES.radiusM[0]);
      expect(road.x0 - line.x).toBeLessThan(4);
      const r = TRACK_POLES.radiusM[0];
      for (const p of line.poles) {
        const under = [...land.roads, ...land.ditches].filter((o) => o.x0 < line.x + r && o.x1 > line.x - r && o.lateral0 < p.lateral + r && o.lateral1 > p.lateral - r);
        expect(under).toEqual([]);
      }
    }
  });

  it('never stand, nor carry their wires, through the foot of a pylon', () => {
    // Places where a line of pylons crosses such a track's.
    const crossed = [[158383, 37229], [182140, 19409], [213816, 15615], [316763, 24212], [388034, 37249]] as const;
    const near = [...ALL, ...crossed.flatMap(([seed, x]) => poleLinesIn(seed, x - 300, x + 300).map((line) => ({ seed, line })))];
    for (const { seed, line } of near) {
      const towers = pylonsIn(seed, line.x - PYLON_CLEAR_M, line.x + PYLON_CLEAR_M).filter(({ tower }) => Math.abs(tower.x - line.x) < PYLON_CLEAR_M && tower.lateral < line.end.lateral);
      expect(towers, `${seed} at ${line.x}`).toEqual([]);
    }
  });

  it('go out from the railway’s own wires in even steps, and their wires end at a house or among the trees', () => {
    let houses = 0;
    for (const { seed, line } of ALL) {
      expect(line.poles[0]!.lateral).toBeGreaterThanOrEqual(TRACK_POLES.firstM);
      for (let i = 1; i < line.poles.length; i++) {
        const step = line.poles[i]!.lateral - line.poles[i - 1]!.lateral;
        expect(step).toBeGreaterThan(TRACK_POLES.spacingM * 0.39);
        expect(step).toBeLessThan(TRACK_POLES.spacingM * 1.61);
      }
      const last = line.poles.at(-1)!;
      expect(line.end.lateral).toBeGreaterThan(last.lateral);
      expect(line.end.height).toBeLessThan(wireHeight(last) + 0.6);
      const village = farVillageAt(seed, line.x);
      const house = village?.houses.find((h) => Math.abs(h.x - line.end.x) <= h.halfX && Math.abs(h.lateral - line.end.lateral) <= h.halfLateral && h.height > line.end.height);
      if (house) houses++;
      // Else at the hills' foot, whose trees there are as high as the wires.
      else {
        expect(line.end.lateral).toBe(TRACK_POLES.woodsM);
        expect(ridgeHeight(seed, 0, line.x + 5)).toBeGreaterThan(TRACK_POLES.hideM - 2);
      }
    }
    expect(houses).toBeGreaterThan(2);
  });

  it('are the chunk’s that holds the track, as far as the middle band goes', () => {
    for (const seed of SEEDS.slice(0, 3)) {
      const whole = poleLinesIn(seed, 0, 8000).flatMap((l) => l.poles.filter((p) => p.lateral < MIDDLE_BAND_MAX).map((p) => `${l.x.toFixed(3)} ${p.lateral.toFixed(3)}`));
      const chunks = Array.from({ length: 8000 / CHUNK_LENGTH }, (_, k) => generateTrackPoles(seed, k * CHUNK_LENGTH, (k + 1) * CHUNK_LENGTH).map((p) => `${(p.x + k * CHUNK_LENGTH).toFixed(3)} ${p.lateral.toFixed(3)}`)).flat();
      expect(chunks).toEqual(whole);
    }
  });
});
