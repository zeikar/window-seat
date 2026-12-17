import { Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Quaternion, Raycaster, ShaderMaterial, Texture, Vector3, type BufferGeometry, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_FOV_DEG,
  CAMERA_HEIGHT,
  CAMERA_NEAR_M,
  CHUNK_LENGTH,
  PLATFORM_HEIGHT_M,
  STATION_BENCH_LATERAL_M,
  STATION_BENCH_OFFSET_M,
  STATION_BENCH_SEAT_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_TEXTURES,
  STATION_BOARD_WIDTH_M,
  STATION_ROOF_THICKNESS_M,
  STATION_SEAM_OVERLAP_M,
  STATION_SPACING_MIN_M,
  TRAVEL_SCREEN_X,
  VENDING_HEIGHT_M,
  VENDING_LATERAL_M,
  VENDING_OFFSET_M,
} from '../config';
import { GOLDEN_HOUR, VENDING } from '../palette';
import { generateChunk, type ChunkDescription } from '../world/generate';
import { nextStop, type StationFeature } from '../world/line';
import { stationName } from '../world/stationNames';
import { roofTopAt } from '../world/stations';
import { getBakedTextures, getStationTextures, paintVendingFront, VENDING_FRONT_WIDTH } from './bake';
import { Carriage } from './Carriage';
import { createChunkKit, type FeatureLayer } from './ChunkBuilder';
import { poolSize } from './ChunkStreamer';
import { STATION_FONT_FAMILY } from './fonts';
import { NEAR_LAYERS } from './layers';
import {
  BENCH_PIECE_COUNT,
  END_CAP_M,
  boardFont,
  MAX_RAFTERS,
  createStationLayerKind,
  paintStationBoard,
  readingBox,
  STATIONS_LAYER,
  type BoardContext,
  type BoardSurfaceFactory,
  type StationLayerFactory,
} from './stations';
import { createLook } from './toon';
import { NEAR_BAND, World } from './World';

const look = createLook(GOLDEN_HOUR);
const textures = getBakedTextures();
const SEED = 7;

/** A Canvas2D stand-in that records the fonts set and the text drawn. */
function recorder() {
  const log = { fonts: [] as string[], texts: [] as string[], fills: 0 };
  let font = '';
  const context: BoardContext = {
    fillStyle: '',
    get font() {
      return font;
    },
    set font(value: string) {
      font = value;
      log.fonts.push(value);
    },
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: () => {
      log.fills++;
    },
    fillText: (text: string) => {
      log.texts.push(text);
    },
    measureText: (text: string) => ({ width: text.length * 10 }),
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    closePath: () => undefined,
    fill: () => undefined,
  };
  return { log, context };
}

/** A board canvas factory recording every canvas it makes. */
function surfaces() {
  const made: ReturnType<typeof recorder>[] = [];
  const factory: BoardSurfaceFactory = (width, height) => {
    const r = recorder();
    made.push(r);
    return { image: { width, height }, context: r.context };
  };
  return { made, factory };
}

/** The first `count` stations of the test seed. */
function stations(count: number, seed = SEED): StationFeature[] {
  const out: StationFeature[] = [];
  let after = -1;
  while (out.length < count) {
    const f = nextStop(seed, after);
    out.push(f);
    after = f.stop;
  }
  return out;
}

const chunkAt = (distance: number, seed = SEED): ChunkDescription => generateChunk(seed, Math.floor(distance / CHUNK_LENGTH));

/** A stations layer kind set up on its own, with recording canvases and a font switch. */
function setupKind() {
  const canvases = surfaces();
  const font = { ready: false };
  const kind = createStationLayerKind({ surface: canvases.factory, fontReady: () => font.ready });
  const kit = createChunkKit(look, textures);
  const factory = kind.setup({ look, textures, kit }) as StationLayerFactory;
  return { canvases, font, factory, kit };
}

const frame = { distance: 0, time: 0 };

describe('station name boards', () => {
  const board = { name: stationName(SEED, 0), previous: stationName(SEED, -1), next: stationName(SEED, 1) };

  it('draw the name, its reading and romaji, and the neighbours, in the station-name face alone', () => {
    const { log, context } = recorder();
    paintStationBoard(context, 960, 320, board, true);
    expect(log.fonts.length).toBeGreaterThan(0);
    for (const font of log.fonts) expect(font).toMatch(new RegExp(`^700 \\d+px "${STATION_FONT_FAMILY}"$`));
    expect(boardFont(40)).toBe(`700 40px "${STATION_FONT_FAMILY}"`);
    // The kanji one by one (spaced out), then the reading, the romaji and the neighbours.
    expect(log.texts).toEqual([
      ...board.name.kanji,
      board.name.kana,
      board.name.romaji,
      // The next station on the left, towards the direction of travel (frame left), the previous on the right.
      `${board.next.kanji}  ${board.next.romaji}`,
      `${board.previous.kanji}  ${board.previous.romaji}`,
    ]);
  });

  it('read the right way round in the mirrored world: their faces counter-mirror the texture', () => {
    // The world group is a mirror image along the line (render/World.ts); a box face across the
    // line must still run its texture from frame left to frame right.
    const world = new Group();
    world.scale.x = TRAVEL_SCREEN_X;
    const mesh = new Mesh(readingBox());
    world.add(mesh);
    world.updateMatrixWorld(true);
    expect(mesh.matrixWorld.determinant()).toBeCloseTo(-1, 9);
    const position = mesh.geometry.getAttribute('position');
    const normal = mesh.geometry.getAttribute('normal');
    const uv = mesh.geometry.getAttribute('uv');
    for (const facing of [1, -1]) {
      // The face towards the track (+z) and its back: u grows towards frame right on the front.
      const at: [number, number][] = [];
      for (let i = 0; i < position.count; i++) {
        if (normal.getZ(i) !== facing) continue;
        at.push([new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).x, uv.getX(i)]);
      }
      expect(at.length).toBe(4);
      at.sort((a, b) => a[0] - b[0]);
      if (facing === 1) expect(at.map(([, u]) => u)).toEqual([0, 0, 1, 1]);
    }
  });

  it('are painted without text until the face has loaded', () => {
    const { log, context } = recorder();
    paintStationBoard(context, 960, 320, board, false);
    expect(log.texts).toEqual([]);
    expect(log.fonts).toEqual([]);
    expect(log.fills).toBeGreaterThan(0);
  });

  it('are painted only when a station chunk is built, and once more when the face loads', () => {
    const { canvases, font, factory } = setupKind();
    const [a, b] = stations(2) as [StationFeature, StationFeature];
    const layers: FeatureLayer<ChunkDescription>[] = [factory.create(), factory.create()];
    const [first, second] = layers as [FeatureLayer<ChunkDescription>, FeatureLayer<ChunkDescription>];
    const texts = () => canvases.made.reduce((n, c) => n + c.log.texts.length, 0);
    expect(canvases.made.length).toBe(STATION_BOARD_TEXTURES);

    // Building and updating chunks without a station paints nothing.
    first.build(chunkAt(a.start - 600));
    second.build(chunkAt(a.start - 400));
    factory.update?.(frame);
    expect(factory.boards.bakes).toBe(0);

    // The chunk holding a's stop point: painted once, without text (the face is not ready).
    first.build(chunkAt(a.stop));
    expect(factory.boards.bakes).toBe(1);
    expect(texts()).toBe(0);
    // Another chunk of the same station, or the same chunk again, shares the painted texture.
    second.build(chunkAt(a.stop - 50));
    second.build(chunkAt(a.stop + 50));
    first.build(chunkAt(a.stop));
    for (let i = 0; i < 10; i++) factory.update?.(frame);
    expect(factory.boards.bakes).toBe(1);

    // The face loads: the board is painted again, with its text, once.
    font.ready = true;
    for (let i = 0; i < 10; i++) factory.update?.(frame);
    expect(factory.boards.bakes).toBe(2);
    expect(factory.boards.textBakes).toBe(1);
    expect(texts()).toBeGreaterThan(0);

    // The next station is painted too, with text.
    second.build(chunkAt(b.stop));
    expect(factory.boards.bakes).toBe(3);
    expect(factory.boards.textBakes).toBe(2);
    // Back at a: painted again only if a and b share the pool's texture.
    first.build(chunkAt(a.stop));
    expect(factory.boards.bakes).toBe(STATION_BOARD_TEXTURES > 1 ? 3 : 4);
    for (const layer of layers) layer.dispose();
    factory.dispose();
  });

  it('share a texture only between stations far further apart than the near band holds', () => {
    // Station n shows texture n mod STATION_BOARD_TEXTURES; those stations are at least that
    // many station spacings apart, and the near band's slots hold less of the line than that.
    expect(poolSize(NEAR_BAND) * CHUNK_LENGTH).toBeLessThan(STATION_BOARD_TEXTURES * STATION_SPACING_MIN_M);
  });
});

describe('the stations layer', () => {
  it('is registered in the near band', () => {
    expect(NEAR_LAYERS).toContain(STATIONS_LAYER);
  });

  it('builds every prop of a station chunk into its pools, and shows nothing elsewhere', () => {
    const { factory } = setupKind();
    const layer = factory.create();
    const [a] = stations(1) as [StationFeature];
    const chunk = chunkAt(a.stop);
    layer.build(chunk);
    const count = (name: string): number => {
      let n = 0;
      layer.object.traverse((o) => {
        const named = name.endsWith('-') ? o.name.startsWith(name) : o.name === name;
        if (o instanceof InstancedMesh && named && o.visible) n += o.count;
      });
      return n;
    };
    const props = chunk.near.stations;
    const of = (kind: string) => props.filter((p) => p.kind === kind).length;
    expect(layer.object.visible).toBe(true);
    expect(count('platform')).toBe(of('platform'));
    expect(count('station-roof')).toBe(of('roof'));
    expect(count('station-pillars')).toBe(of('pillar'));
    expect(count('name-board-frames')).toBe(of('board'));
    expect(count('name-boards-')).toBe(of('board'));
    expect(count('name-board-posts')).toBe(2 * of('board'));
    expect(count('station-bench')).toBe(BENCH_PIECE_COUNT * of('bench'));
    expect(count('station-vending')).toBe(of('vending'));
    expect(count('station-vending-front')).toBe(of('vending'));
    expect(count('railing-rails')).toBe(2 * of('railing'));
    expect(count('railing-posts')).toBeGreaterThan(10);
    // A capped end for each end of a cut piece that is not at a chunk edge.
    const ends = (kind: string) =>
      props.filter((p) => p.kind === kind).reduce((e, p) => e + (p.x0 > 0 ? 1 : 0) + (p.x1 < chunk.length ? 1 : 0), 0);
    expect(count('platform-ends')).toBe(ends('platform'));
    expect(count('station-roof-ends')).toBe(ends('roof'));
    expect(count('station-beam-ends')).toBe(ends('roof'));
    expect(count('railing-rail-ends')).toBe(2 * ends('railing'));

    // Only the textured faces are drawn out of view; every outline shows with its source.
    layer.object.traverse((o) => {
      if (!(o instanceof InstancedMesh)) return;
      expect(o.frustumCulled, o.name).toBe(!/^(name-boards-|station-vending-front)/.test(o.name));
    });
    const meshes = layer.object.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh);
    for (const hull of meshes.filter((o) => o.name === '')) {
      const source = meshes.find((o) => o !== hull && o.instanceMatrix === hull.instanceMatrix) as InstancedMesh;
      expect(hull.visible).toBe(source.visible);
      expect(hull.count).toBe(source.count);
    }

    layer.build(chunkAt(a.start - 1000));
    expect(layer.object.visible).toBe(false);
    for (const o of meshes) expect(o.visible).toBe(false);
    layer.dispose();
    factory.dispose();
  });

  it('draws every rafter of a roof once, runs pieces cut by a chunk edge on under the next, and caps real ends', () => {
    const { factory } = setupKind();
    const layer = factory.create();
    const pool = (name: string) => layer.object.children.find((o) => o.name === name) as InstancedMesh;
    const m = new Matrix4();
    const position = new Vector3();
    const size = new Vector3();
    let checked = 0;
    // The cut pieces' bodies have no end faces (four sides of six faces, six indices each).
    for (const name of ['platform', 'station-roof', 'station-beam', 'railing-rails']) {
      expect(pool(name).geometry.getIndex()?.count, name).toBe(24);
      expect(pool(`${name === 'railing-rails' ? 'railing-rail' : name}-ends`).geometry.getIndex()?.count, name).toBe(36);
    }
    const span = (mesh: InstancedMesh, i: number): [number, number] => {
      mesh.getMatrixAt(i, m);
      m.decompose(position, new Quaternion(), size);
      return [position.x - size.x / 2, position.x + size.x / 2];
    };
    for (const f of stations(6)) {
      let rafters = 0;
      for (let i = Math.floor(f.start / CHUNK_LENGTH); i * CHUNK_LENGTH < f.end; i++) {
        const chunk = generateChunk(SEED, i);
        layer.build(chunk);
        rafters += pool('station-rafters').count;
        const platform = chunk.near.stations.find((p) => p.kind === 'platform');
        if (!platform) continue;
        const [x0, x1] = span(pool('platform'), 0);
        // Cut by the chunk's start or end: past the edge by the overlap. A real end is capped:
        // the body stops short by the cap, which closes the platform at its end.
        const cut0 = platform.x0 <= 0;
        const cut1 = platform.x1 >= chunk.length;
        expect(x0).toBeCloseTo(cut0 ? -STATION_SEAM_OVERLAP_M : platform.x0 + END_CAP_M, 3);
        expect(x1).toBeCloseTo(cut1 ? chunk.length + STATION_SEAM_OVERLAP_M : platform.x1 - END_CAP_M, 3);
        const caps = Array.from({ length: pool('platform-ends').count }, (_, i) => span(pool('platform-ends'), i));
        const expected: [number, number][] = [];
        if (!cut0) expected.push([platform.x0, platform.x0 + END_CAP_M]);
        if (!cut1) expected.push([platform.x1 - END_CAP_M, platform.x1]);
        expect(caps).toHaveLength(expected.length);
        caps.forEach(([c0, c1], i) => {
          expect(c0).toBeCloseTo(expected[i]![0], 3);
          expect(c1).toBeCloseTo(expected[i]![1], 3);
        });
        checked++;
      }
      expect(rafters, `station ${f.id}`).toBe(MAX_RAFTERS);
    }
    expect(checked).toBeGreaterThan(6);
    layer.dispose();
    factory.dispose();
  });

  it('recycles with its slots: riding past many stations adds no geometry, material or texture', () => {
    const canvases = surfaces();
    const kind = createStationLayerKind({ surface: canvases.factory, fontReady: () => true });
    const world = new World(look, textures, { seed: SEED, layers: { near: [kind], middle: [], far: [] } });
    world.prime(0);
    const collect = () => {
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      const maps = new Set<Texture>();
      let meshes = 0;
      world.object.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        meshes++;
        geometries.add(o.geometry);
        const m = o.material as ShaderMaterial;
        materials.add(m);
        for (const u of Object.values(m.uniforms ?? {})) if (u.value instanceof Texture) maps.add(u.value);
      });
      return { geometries, materials, maps, meshes };
    };
    const before = collect();
    const end = 25_000;
    for (let d = 0; d < end; d += 25) world.update(d, 1.5);
    const after = collect();
    expect(after.meshes).toBe(before.meshes);
    expect([...after.geometries]).toEqual([...before.geometries]);
    expect([...after.materials]).toEqual([...before.materials]);
    expect([...after.maps]).toEqual([...before.maps]);
    // No canvas beyond the pool's, and each station's boards painted once (three fills a paint:
    // the frame, the panel and the stripe), whichever of its chunks was built first.
    expect(canvases.made.length).toBe(STATION_BOARD_TEXTURES);
    const passed = stations(12).filter((f) => f.stop < end - 100).length;
    const ahead = stations(12).filter((f) => f.stop < end + 400).length;
    expect(passed).toBeGreaterThanOrEqual(6);
    const paints = canvases.made.reduce((n, c) => n + c.log.fills, 0) / 3;
    expect(paints).toBeGreaterThanOrEqual(passed);
    expect(paints).toBeLessThanOrEqual(ahead);
    world.dispose();
  });
});

describe('a station seen from the seat at the stop', () => {
  // The view as main.ts puts it together, with the camera at rest at the origin and the stop
  // point straight across the aisle (see view.test.ts).
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, CAMERA_NEAR_M, 8000);
  const carriage = new Carriage(look, textures, camera);
  camera.aspect = 16 / 9;
  camera.updateProjectionMatrix();
  const scene = new Group();
  const world = new Group();
  world.position.set(0, -CAMERA_HEIGHT, -CAMERA_ACROSS_AISLE);
  scene.add(carriage.object, world);
  scene.updateMatrixWorld(true);
  /** A point along the line from the stop (m), lateral and height above the ground datum, on the canvas. */
  const point = (x: number, lateral: number, height: number) => world.localToWorld(new Vector3(x, height, -lateral));
  const screen = (p: Vector3) => {
    const q = p.clone().project(camera);
    return { x: (q.x + 1) / 2, y: (1 - q.y) / 2 };
  };
  const hidden = (p: Vector3): boolean => {
    const eye = camera.getWorldPosition(new Vector3());
    const to = p.clone().sub(eye);
    return new Raycaster(eye, to.clone().normalize(), 0, to.length()).intersectObject(carriage.interior, true).length > 0;
  };

  it('shows the main name board whole through the window, its kanji large enough to read at 720p', () => {
    const bottom = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M;
    const top = bottom + STATION_BOARD_HEIGHT_M;
    for (const u of [0.03, 0.25, 0.5, 0.75, 0.97]) {
      for (const h of [bottom + 0.03, (bottom + top) / 2, top - 0.03]) {
        const x = STATION_BOARD_OFFSET_M + (u - 0.5) * STATION_BOARD_WIDTH_M;
        const p = point(x, STATION_BOARD_LATERAL_M, h);
        expect(hidden(p), `board at ${u}, ${h}`).toBe(false);
      }
    }
    // (The bench's backrest does hide the foot of the board's posts.)
    expect(hidden(point(STATION_BOARD_OFFSET_M, STATION_BOARD_LATERAL_M, PLATFORM_HEIGHT_M))).toBe(true);
    // The kanji are 0.4 of the panel's height: about 40 px at 720p.
    const px = (screen(point(0, STATION_BOARD_LATERAL_M, bottom)).y - screen(point(0, STATION_BOARD_LATERAL_M, top)).y) * 720;
    expect(px * 0.4).toBeGreaterThan(36);
  });

  it('shows the roof along the top of the window, and the bench and the vending machine below it', () => {
    const lateral = 5.8;
    const underside = roofTopAt(lateral) - STATION_ROOF_THICKNESS_M - 0.03;
    for (const x of [-3.8, -0.6, 2.7]) expect(hidden(point(x, lateral, underside)), `roof at ${x}`).toBe(false);
    const seat = point(STATION_BENCH_OFFSET_M, STATION_BENCH_LATERAL_M + 0.1, PLATFORM_HEIGHT_M + STATION_BENCH_SEAT_M + 0.05);
    expect(hidden(seat)).toBe(false);
    for (const h of [0.35, 0.6, 0.9]) {
      expect(hidden(point(VENDING_OFFSET_M, VENDING_LATERAL_M, PLATFORM_HEIGHT_M + VENDING_HEIGHT_M * h)), `vending at ${h}`).toBe(false);
    }
  });
});

describe('the vending machine face', () => {
  it('is painted once, the same for a seed, from colour blocks with a band of colour along the top', () => {
    const a = paintVendingFront(5);
    expect(paintVendingFront(5).data).toEqual(a.data);
    expect(paintVendingFront(6).data).not.toEqual(a.data);
    const band = [(VENDING.band >> 16) & 255, (VENDING.band >> 8) & 255, VENDING.band & 255];
    const i = (2 * VENDING_FRONT_WIDTH + VENDING_FRONT_WIDTH / 2) * 4;
    expect([...a.data.slice(i, i + 3)]).toEqual(band);
    expect(getStationTextures()).toBe(getStationTextures());
  });
});
