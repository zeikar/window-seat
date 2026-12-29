import { describe, expect, it } from 'vitest';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_HEIGHT,
  CARRIAGE_FLOOR_HEIGHT,
  CHUNK_LENGTH,
  FACING,
  FORECOURT,
  GAUGE_UNDERFRAME_HALF_WIDTH,
  GREAT_TREE,
  LOOP_TRACK_SPACING_M,
  MAKE_LAMP_POSTS,
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_EDGE_LATERAL_M,
  PLATFORM_HEIGHT_M,
  STATION_BACKS,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_WIDTH_M,
  STATION_EXIT_OFFSET_M,
  STATION_EXIT_WIDTH_M,
  STATION_HOUSE,
  STATION_LAMP_POST_OFFSET_M,
  STATION_PILLARS,
  STATION_PROP_MARGIN_M,
  WAGON,
} from '../config';
import { footprints, gaugeIntrusion } from './gauge';
import { generateChunk, type ChunkDescription } from './generate';
import { nextStop, type StationFeature } from './line';
import { stationLook } from './stationLooks';
import { stationName } from './stationNames';
import {
  backGaps,
  stationKnoll,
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

/** Whether the straight line between two points (x, lateral, height) goes through a prop's box. */
function crosses(a: readonly [number, number, number], b: readonly [number, number, number], p: StationProp): boolean {
  let [t0, t1] = [0, 1];
  for (const [from, to, lo, hi] of [[a[0], b[0], p.x0, p.x1], [a[1], b[1], p.lateral0, p.lateral1], [a[2], b[2], p.bottom, p.top]] as const) {
    const d = to - from;
    if (Math.abs(d) < 1e-9) {
      if (from < lo || from > hi) return false;
      continue;
    }
    const [n, f] = d > 0 ? [(lo - from) / d, (hi - from) / d] : [(hi - from) / d, (lo - from) / d];
    [t0, t1] = [Math.max(t0, n), Math.min(t1, f)];
  }
  return t0 < t1;
}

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

/** What stands on the forecourt behind a station, and its ground. */
const YARD: readonly StationPropKind[] = ['yard', 'bike-shed', 'post-box', 'car', 'palm'];
/** A great tree (greatTree.test.ts has what is its own): its bed is past the platform's back, on the ground, and its boughs reach over both. */
const GREAT: readonly StationPropKind[] = ['tree', 'boughs'];
/** The rise behind one (knoll.test.ts), from a little past the platform's back to the lane. */
const RISE: StationPropKind = 'knoll';

/** How far back a prop may reach (from its platform's track): the platform's back, but for what grows or stands just past it. */
function backOf(p: StationProp): number {
  if (p.kind === 'house') return STATION_HOUSE.backM;
  if (p.kind === 'wagon') return WAGON.backM;
  if (GREAT.includes(p.kind)) return GREAT_TREE.lateralM + 3;
  if (p.kind === 'railing' && p.style.back === 'hedge') return PLATFORM_BACK_LATERAL_M + STATION_BACKS.hedge.depthM;
  if (p.kind === 'railing' && p.style.back === 'brick') return PLATFORM_BACK_LATERAL_M + STATION_BACKS.brick.depthM;
  return PLATFORM_BACK_LATERAL_M;
}

/** A prop as the boxes it fills: a great tree's boughs are crooked, and fill far less than the one round them. */
function piecesOf(p: StationProp): StationProp[] {
  if (p.kind !== 'boughs') return [p];
  return p.limbs.filter((l) => l.kind === 'bough').flatMap(({ points }) =>
    points.slice(1).flatMap((b, i) => {
      const a = points[i]!;
      return [0, 0.25, 0.5, 0.75].map((t) => {
        const [u, v] = [t, t + 0.25].map((k) => ({ x: a.x + (b.x - a.x) * k, lateral: a.lateral + (b.lateral - a.lateral) * k, y: a.y + (b.y - a.y) * k, r: a.r + (b.r - a.r) * k })) as [typeof a, typeof a];
        return { ...p, x0: p.stopX + Math.min(u.x, v.x) - u.r, x1: p.stopX + Math.max(u.x, v.x) + u.r, lateral0: p.across + Math.min(u.lateral, v.lateral) - u.r, lateral1: p.across + Math.max(u.lateral, v.lateral) + u.r, bottom: Math.min(u.y, v.y) - u.r, top: Math.max(u.y, v.y) + u.r };
      });
    }),
  );
}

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
            // Across the line: between its edge and its back; and the forecourt behind the bank, short of the lane.
            const yard = YARD.includes(p.kind);
            expect(p.lateral0, where).toBeGreaterThanOrEqual((yard ? FORECOURT.innerM : across(f) + PLATFORM_EDGE_LATERAL_M) - EPS);
            expect(p.lateral1, where).toBeLessThanOrEqual((yard || p.kind === RISE ? FORECOURT.outerM : across(f) + backOf(p)) + EPS);
            // Everything but the platform stands on it; the station house, the forecourt and what grows past the platform's back stand on the ground.
            if (p.kind === 'platform') expect(p.top).toBe(PLATFORM_HEIGHT_M);
            else if (yard || p.kind === 'house' || p.kind === 'tree' || p.kind === RISE) expect(p.bottom, where).toBe(0);
            else if (p.kind === 'railing' && (p.style.back === 'hedge' || p.style.back === 'brick')) expect(p.lateral0, where).toBeGreaterThanOrEqual(across(f) + PLATFORM_BACK_LATERAL_M - EPS);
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

  it('builds each platform, roof and railing once along their length, and each single object once, as its make has them', () => {
    const seen = new Map<string, number>();
    for (const seed of SEEDS.slice(0, 20)) {
      for (const f of stations(seed, 3)) {
        const all = propsOf(seed, f).flatMap(({ props }) => props);
        const length = (kind: StationPropKind) => all.filter((p) => p.kind === kind).reduce((sum, p) => sum + p.x1 - p.x0, 0);
        const count = (kind: StationPropKind) => all.filter((p) => p.kind === kind).length;
        expect(length('platform')).toBeCloseTo(f.end - f.start, 6);
        const look = stationLook(seed, f.segment);
        expect(all.every((p) => p.style.make === look.make && p.segment === f.segment)).toBe(true);
        seen.set(look.make, (seen.get(look.make) ?? 0) + 1);
        // The railing is open at the exit, and where a house or a wagon stands in its line.
        const knoll = stationKnoll(seed, f.segment, f.stop, look);
        const open = backGaps(look, knoll).reduce((sum, [from, to]) => sum + to - from, 0);
        expect(open).toBeGreaterThanOrEqual(STATION_EXIT_WIDTH_M - EPS);
        if (!knoll && (look.make === 'roof' || look.make === 'hut')) expect(open).toBeCloseTo(STATION_EXIT_WIDTH_M, 6);
        expect(length('railing')).toBeCloseTo(f.end - f.start - open, 6);
        // Its own fittings, each once; a seat at every station, on the platform or in what shelters it.
        for (const [kind, has] of [['vending', look.machine !== null], ['bin', look.machine !== null], ['notice', look.notice], ['guide', look.deck !== 'earth']] as const) expect(count(kind), `${kind}, ${look.make}`).toBe(has ? 1 : 0);
        expect(count('bench') + count('block') + (look.make === 'shelter' ? count('hut') : 0), look.make).toBe(1);
        const reach = (f.end - f.start) / 2 - STATION_PROP_MARGIN_M;
        const own = { house: 'house', wagon: 'wagon', block: 'block', shelter: 'hut' } as const;
        for (const [make, kind] of Object.entries(own)) if (kind !== 'hut' || look.make !== 'hut') expect(count(kind), kind).toBe(look.make === make ? 1 : 0);
        if (look.make !== 'roof' && look.make !== 'hut') {
          for (const kind of ['roof', 'pillar', 'downpipe'] as const) expect(count(kind), kind).toBe(0);
          expect(count('planter')).toBe(look.planter ? 1 : 0);
          // A light wherever something shelters the platform, and posts along the rest of it.
          expect(count('lamp')).toBe(['house', 'block', 'shelter'].includes(look.make) ? 1 : 0);
          expect(count('lamp-post')).toBe(MAKE_LAMP_POSTS[look.make].filter((offset) => Math.abs(offset) <= reach).length);
          expect(count('lamp-post')).toBeGreaterThanOrEqual(3);
        } else if (f.doors === 'right') {
          const roof = roofSpan(look.side);
          expect(length('roof')).toBeCloseTo(roof.to - roof.from, 6);
          expect(count('pillar')).toBe(STATION_PILLARS);
          expect(count('planter')).toBe(look.planter ? 1 : 0);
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
    expect(seen.size).toBe(9);
  });

  it('keeps the name board at the stop clear to read from the seat, at every make', () => {
    let boards = 0;
    for (const seed of SEEDS) {
      for (const f of stations(seed, 6)) {
        const props = generateStations(seed, f.start, f.end - f.start);
        const board = props.find((p) => p.kind === 'board' && Math.abs((p.x0 + p.x1) / 2 - p.stopX) < 1)!;
        const eye = [board.stopX, -CAMERA_ACROSS_AISLE, CAMERA_HEIGHT] as const;
        const [b0, b1] = [PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M, PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M];
        for (const x of [board.x0, (board.x0 + board.x1) / 2, board.x1]) {
          for (const y of [b0, (b0 + b1) / 2, b1]) {
            for (const p of props.flatMap(piecesOf)) {
              if (p === board || p.kind === 'platform') continue;
              expect(crosses(eye, [x, board.lateral0 - 0.01, y], p), `${p.kind} of ${p.style.make} before the board, seed ${seed}, station ${f.id}`).toBe(false);
            }
          }
        }
        boards++;
      }
    }
    expect(boards).toBe(SEEDS.length * 6);
  });

  it('stands nothing in anything else, nor in the way out: the guide path runs clear to the gap in the railing', () => {
    // Laid on or over the platform, so meant to overlap; the furniture may not.
    // The cat lies on a bench or in a shelter, the forecourt's ground is under what stands there, and a great tree's boughs reach over it; the tree stands at the foot of its rise.
    const over: readonly StationPropKind[] = ['platform', 'roof', 'lamp', 'lamp-post', 'cat', 'yard', 'boughs', RISE];
    let weeds = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      for (const f of stations(seed, 3)) {
        for (const { props } of propsOf(seed, f)) {
          // Under a station house's eaves is room to stand: what is in the way is its wall.
          const standing = props.filter((p) => !over.includes(p.kind)).map((p) => (p.kind === 'house' ? { ...p, lateral0: STATION_HOUSE.frontM } : p));
          const house = props.find((p) => p.kind === 'house');
          for (const p of props) if (house && p.kind !== 'house' && p.lateral1 > house.lateral0 && p.lateral1 <= STATION_HOUSE.frontM && p.x1 > house.x0 && p.x0 < house.x1 && p.kind !== 'lamp-post') expect(p.top, `${p.kind} under the eaves`).toBeLessThanOrEqual(PLATFORM_HEIGHT_M + STATION_HOUSE.eavesM + 0.2);
          weeds += props.filter((p) => p.kind === 'weeds').length;
          // Nothing of a forecourt is under a rise.
          const rise = props.find((p) => p.kind === RISE);
          if (rise) for (const p of props) if (YARD.includes(p.kind)) expect(p.x1 <= rise.x0 + EPS || p.x0 >= rise.x1 - EPS, `${p.kind} under the rise`).toBe(true);
          standing.forEach((a, i) => {
            for (const b of standing.slice(i + 1)) {
              const apart = a.x1 <= b.x0 + EPS || b.x1 <= a.x0 + EPS || a.lateral1 <= b.lateral0 + EPS || b.lateral1 <= a.lateral0 + EPS;
              // A downpipe comes down over the railing from the gutter at the roof's back edge.
              // The pots at a shelter's front post are under its eaves.
              if (!apart && a.style.make === 'shelter' && [a.kind, b.kind].sort().join() === 'hut,pots') continue;
              if (!apart) expect([a.kind, b.kind].sort(), `station ${f.id}, seed ${seed}`).toEqual(['downpipe', 'railing']);
            }
          });
          const guide = props.find((p) => p.kind === 'guide');
          if (guide) {
            expect((guide.x0 + guide.x1) / 2 - guide.stopX).toBeCloseTo(guide.style.side * STATION_EXIT_OFFSET_M, 9);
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
      for (const f of stations(seed, 16)) {
        if (stationLook(seed, f.segment).make !== 'hut') continue;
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
    const kinds = new Set<string>();
    for (const seed of SEEDS) {
      for (const f of stations(seed, 5)) {
        for (const chunk of chunksOf(seed, f)) {
          for (const box of footprints(chunk)) {
            if (box.source !== 'near.stations') continue;
            const part = gaugeIntrusion(box, chunk.start);
            if (part) problems.push(`${box.kind} of station ${f.id}, seed ${seed}: enters the ${part.name}`);
            kinds.add(box.kind);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(2000);
    // Every kind of prop has a footprint.
    for (const f of stations(7, 2)) for (const chunk of chunksOf(7, f)) for (const box of footprints(chunk)) kinds.add(box.kind);
    for (const kind of STATION_PROP_KINDS) expect(kinds).toContain(`station-${kind}`);
  });
});
