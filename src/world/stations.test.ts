import { describe, expect, it } from 'vitest';
import {
  CARRIAGE_FLOOR_HEIGHT,
  CHUNK_LENGTH,
  FACING,
  GAUGE_UNDERFRAME_HALF_WIDTH,
  LOOP_TRACK_SPACING_M,
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_EDGE_LATERAL_M,
  PLATFORM_HEIGHT_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_WIDTH_M,
  STATION_EXIT_OFFSET_M,
  STATION_EXIT_WIDTH_M,
  STATION_LAMP_POST_OFFSET_M,
  STATION_PILLARS,
  STATION_PROP_MARGIN_M,
} from '../config';
import { footprints, gaugeIntrusion } from './gauge';
import { generateChunk, type ChunkDescription } from './generate';
import { nextStop, type StationFeature } from './line';
import { stationName } from './stationNames';
import {
  boardOffsets,
  generateStations,
  HUT_ROOFS,
  hutLook,
  lampOffsets,
  MAX_STATION_PROPS,
  roofSpan,
  STATION_PROP_KINDS,
  type StationProp,
  type StationPropKind,
} from './stations';

const SEEDS = Array.from({ length: 40 }, (_, i) => (i * 2654435761 + 7) >>> 0);
const EPS = 1e-6;

/** The first `count` stations of a seed's line. */
function stations(seed: number, count: number): StationFeature[] {
  const out: StationFeature[] = [];
  let after = -1;
  while (out.length < count) {
    const f = nextStop(seed, after);
    out.push(f);
    after = f.stop;
  }
  return out;
}

/** How far out a station's platform lies: beside the train, or across the passing loop (world/loop.test.ts has the rule). */
const across = (f: StationFeature): number => (f.doors === 'left' ? LOOP_TRACK_SPACING_M : 0);

/** Every chunk a station overlaps. */
function chunksOf(seed: number, f: StationFeature): ChunkDescription[] {
  const out: ChunkDescription[] = [];
  for (let i = Math.floor(f.start / CHUNK_LENGTH); i * CHUNK_LENGTH < f.end; i++) out.push(generateChunk(seed, i));
  return out;
}

/** A station's props in each of its chunks, with the chunk. */
function propsOf(seed: number, f: StationFeature): { chunk: ChunkDescription; props: StationProp[] }[] {
  return chunksOf(seed, f).map((chunk) => ({ chunk, props: chunk.near.stations.filter((p) => p.station === f.id) }));
}

describe('station props', () => {
  it('are the same for a chunk whatever was generated before, and come only with stations', () => {
    for (const seed of SEEDS.slice(0, 5)) {
      const f = stations(seed, 3)[2] as StationFeature;
      const index = Math.floor(f.stop / CHUNK_LENGTH);
      const first = generateChunk(seed, index).near.stations;
      generateChunk(seed, index + 50);
      generateChunk(seed, -index);
      expect(generateChunk(seed, index).near.stations).toEqual(first);
      expect(generateStations(seed, index * CHUNK_LENGTH, CHUNK_LENGTH)).toEqual(first);
      expect(first.length).toBeGreaterThan(0);
    }
    // Far from any station, a chunk has none.
    const seed = SEEDS[0] as number;
    const [a, b] = stations(seed, 2) as [StationFeature, StationFeature];
    const between = Math.floor((a.end + b.start) / 2 / CHUNK_LENGTH);
    expect(generateChunk(seed, between).near.stations).toEqual([]);
  });

  it('stand inside their platform, the platform on the window side below the carriage floor', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      for (const f of stations(seed, 4)) {
        for (const { chunk, props } of propsOf(seed, f)) {
          for (const p of props) {
            const where = `${p.kind} of station ${f.id}, seed ${seed}, chunk ${chunk.index}`;
            // Along the line: inside the platform's ends.
            expect(p.x0, where).toBeGreaterThanOrEqual(f.start - chunk.start - EPS);
            expect(p.x1, where).toBeLessThanOrEqual(f.end - chunk.start + EPS);
            expect(p.x1, where).toBeGreaterThan(p.x0);
            expect(p.top, where).toBeGreaterThanOrEqual(p.bottom);
            // Across the line: between its edge and its back.
            expect(p.lateral0, where).toBeGreaterThanOrEqual(across(f) + PLATFORM_EDGE_LATERAL_M - EPS);
            expect(p.lateral1, where).toBeLessThanOrEqual(across(f) + PLATFORM_BACK_LATERAL_M + EPS);
            // Everything but the platform stands on it.
            if (p.kind === 'platform') expect(p.top).toBe(PLATFORM_HEIGHT_M);
            else expect(p.bottom, where).toBeGreaterThanOrEqual(PLATFORM_HEIGHT_M - EPS);
            // Platform, roof and railing are clipped to the chunk; single objects are owned by it.
            if (p.kind === 'platform' || p.kind === 'roof' || p.kind === 'railing') {
              expect(p.x0, where).toBeGreaterThanOrEqual(0);
              expect(p.x1, where).toBeLessThanOrEqual(chunk.length);
            } else {
              const middle = (p.x0 + p.x1) / 2;
              expect(middle >= 0 && middle < chunk.length, where).toBe(true);
            }
            expect(p.stopX).toBeCloseTo(f.stop - chunk.start, 9);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(PLATFORM_HEIGHT_M).toBeLessThan(CARRIAGE_FLOOR_HEIGHT);
    expect(PLATFORM_EDGE_LATERAL_M).toBeGreaterThan(GAUGE_UNDERFRAME_HALF_WIDTH);
  });

  it('builds each platform, roof and railing once along their length, and each single object once', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      for (const f of stations(seed, 3)) {
        const all = propsOf(seed, f).flatMap(({ props }) => props);
        const length = (kind: StationPropKind) => all.filter((p) => p.kind === kind).reduce((sum, p) => sum + p.x1 - p.x0, 0);
        const count = (kind: StationPropKind) => all.filter((p) => p.kind === kind).length;
        expect(length('platform')).toBeCloseTo(f.end - f.start, 6);
        // The railing is open at the exit.
        expect(length('railing')).toBeCloseTo(f.end - f.start - STATION_EXIT_WIDTH_M, 6);
        for (const kind of ['bench', 'vending', 'bin', 'notice', 'guide'] as const) expect(count(kind), kind).toBe(1);
        const reach = (f.end - f.start) / 2 - STATION_PROP_MARGIN_M;
        if (f.doors === 'right') {
          const roof = roofSpan();
          expect(length('roof')).toBeCloseTo(roof.to - roof.from, 6);
          expect(count('pillar')).toBe(STATION_PILLARS);
          expect(count('planter')).toBe(1);
          expect(count('downpipe')).toBe(Math.ceil(STATION_PILLARS / 2));
          expect(count('lamp')).toBe(lampOffsets().length);
          expect(count('lamp-post')).toBe(STATION_LAMP_POST_OFFSET_M <= reach ? 2 : 0);
          expect(count('hut')).toBe(0);
        } else {
          // Across the loop: no roof but the waiting hut's, with a light under it, and more lamp posts.
          for (const kind of ['roof', 'pillar', 'downpipe'] as const) expect(count(kind), kind).toBe(0);
          expect([count('hut'), count('lamp'), count('planter')]).toEqual([1, 1, 1]);
          expect(count('lamp-post')).toBe(FACING.lampPostsAt.filter((offset) => Math.abs(offset) <= reach).length);
          expect(count('lamp-post')).toBeGreaterThanOrEqual(4);
        }
        const offsets = boardOffsets((f.end - f.start) / 2);
        expect(count('board')).toBe(offsets.length);
        // The main board stands at the stop point, and more along the platform.
        expect(offsets).toContain(STATION_BOARD_OFFSET_M);
        expect(offsets.length).toBeGreaterThanOrEqual(3);
        for (const o of offsets) expect(Math.abs(o) + STATION_BOARD_WIDTH_M / 2).toBeLessThanOrEqual((f.end - f.start) / 2 - STATION_PROP_MARGIN_M);
      }
    }
  });

  it('stands nothing in anything else, nor in the way out: the guide path runs clear to the gap in the railing', () => {
    // Laid on or over the platform, so meant to overlap; the furniture may not.
    const over: readonly StationPropKind[] = ['platform', 'roof', 'lamp', 'lamp-post'];
    let weeds = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      for (const f of stations(seed, 3)) {
        for (const { props } of propsOf(seed, f)) {
          const standing = props.filter((p) => !over.includes(p.kind));
          weeds += props.filter((p) => p.kind === 'weeds').length;
          standing.forEach((a, i) => {
            for (const b of standing.slice(i + 1)) {
              const apart = a.x1 <= b.x0 + EPS || b.x1 <= a.x0 + EPS || a.lateral1 <= b.lateral0 + EPS || b.lateral1 <= a.lateral0 + EPS;
              // A downpipe comes down over the railing from the gutter at the roof's back edge.
              if (!apart) expect([a.kind, b.kind].sort(), `station ${f.id}, seed ${seed}`).toEqual(['downpipe', 'railing']);
            }
          });
          const guide = props.find((p) => p.kind === 'guide');
          if (guide) {
            expect((guide.x0 + guide.x1) / 2 - guide.stopX).toBeCloseTo(STATION_EXIT_OFFSET_M, 9);
            expect(guide.lateral1).toBe(across(f) + PLATFORM_BACK_LATERAL_M);
          }
        }
      }
    }
    expect(weeds).toBeGreaterThan(20);
  });

  it('gives each waiting hut its looks from its station: three roofs, open or half boarded, on either side of the board, clear of the exit', () => {
    const looks = new Set<string>();
    let huts = 0;
    for (const seed of SEEDS) {
      for (const f of stations(seed, 5)) {
        const look = hutLook(seed, f.segment);
        expect(hutLook(seed, f.segment)).toEqual(look);
        for (const { props } of propsOf(seed, f)) {
          for (const p of props) {
            if (p.kind !== 'hut') continue;
            huts++;
            looks.add(JSON.stringify(p.look));
            expect(p.look).toEqual(look);
            expect(Math.sign((p.x0 + p.x1) / 2 - p.stopX)).toBe(look.side);
            const [exit0, exit1] = [p.stopX + STATION_EXIT_OFFSET_M - STATION_EXIT_WIDTH_M / 2, p.stopX + STATION_EXIT_OFFSET_M + STATION_EXIT_WIDTH_M / 2];
            expect(p.x1 <= exit0 || p.x0 >= exit1).toBe(true);
          }
        }
      }
    }
    expect(huts).toBeGreaterThan(60);
    expect(looks.size).toBe(HUT_ROOFS.length * 2 * 2);
  });

  it('writes each board with its station name, and its neighbours either side', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      for (const f of stations(seed, 3)) {
        const boards = propsOf(seed, f).flatMap(({ props }) => props.filter((p) => p.kind === 'board'));
        expect(boards.length).toBeGreaterThan(0);
        for (const b of boards) {
          if (b.kind !== 'board') continue;
          expect(b.name).toEqual(stationName(seed, f.segment));
          expect(b.previous).toEqual(stationName(seed, f.segment - 1));
          expect(b.next).toEqual(stationName(seed, f.segment + 1));
          expect(b.segment).toBe(f.segment);
        }
      }
    }
  });

  it('fit the layer pools: at most MAX_STATION_PROPS of each kind in a chunk', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      for (const f of stations(seed, 3)) {
        for (const chunk of chunksOf(seed, f)) {
          for (const kind of STATION_PROP_KINDS) {
            expect(chunk.near.stations.filter((p) => p.kind === kind).length).toBeLessThanOrEqual(MAX_STATION_PROPS[kind]);
          }
        }
      }
    }
  });

  it('keep every footprint out of the structure gauge, over many seeds and stations', () => {
    let checked = 0;
    const problems: string[] = [];
    for (const seed of SEEDS) {
      for (const f of stations(seed, 5)) {
        for (const chunk of chunksOf(seed, f)) {
          for (const box of footprints(chunk)) {
            if (box.source !== 'near.stations') continue;
            const part = gaugeIntrusion(box, chunk.start);
            if (part) problems.push(`${box.kind} of station ${f.id}, seed ${seed}: enters the ${part.name}`);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(2000);
    // Every kind of prop has a footprint.
    const kinds = new Set<string>();
    for (const f of stations(7, 2)) for (const chunk of chunksOf(7, f)) for (const box of footprints(chunk)) kinds.add(box.kind);
    for (const kind of STATION_PROP_KINDS) expect(kinds).toContain(`station-${kind}`);
  });
});
