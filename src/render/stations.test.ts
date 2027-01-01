import { Group, InstancedMesh, Mesh, PerspectiveCamera, Points, Raycaster, ShaderMaterial, Texture, Vector3, type BufferAttribute, type BufferGeometry, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_FOV_DEG,
  CAMERA_HEIGHT,
  CAMERA_NEAR_M,
  CHUNK_LENGTH,
  EMBANKMENT_SLOPE_MAX,
  FACING,
  HUT,
  LOOP_LEAD_M,
  LOOP_TRACK_SPACING_M,
  PLATFORM_EDGE_LATERAL_M,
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
  STATION_SPACING_MIN_M,
  TRACK_BED_HEIGHT,
  EMBANKMENT_CREST_HALF_WIDTH,
  TRAVEL_SCREEN_X,
  VENDING_HEIGHT_M,
  VENDING_LATERAL_M,
  VENDING_OFFSET_M,
} from '../config';
import { GOLDEN_HOUR } from '../palette';
import { generateChunk, type ChunkDescription } from '../world/generate';
import { nextStop, type StationFeature } from '../world/line';
import { stationName } from '../world/stationNames';
import { roofTopAt } from '../world/stations';
import { getBakedTextures } from './bake';
import { Carriage } from './Carriage';
import { createChunkKit, type FeatureLayer } from './ChunkBuilder';
import { poolSize } from './ChunkStreamer';
import { STATION_FONT_FAMILY } from './fonts';
import { NEAR_LAYERS } from './layers';
import { MAX_STATION_QUADS, TrimWriter, writeStation } from './stationMesh';
import {
  boardFont,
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

  it('draws a station chunk as one trim mesh, its outline and its boards, and shows nothing elsewhere', () => {
    const { factory } = setupKind();
    const layer = factory.create();
    const [a] = stations(1) as [StationFeature];
    const chunk = chunkAt(a.stop);
    layer.build(chunk);
    const meshes = layer.object.children.filter((o): o is Mesh => o instanceof Mesh);
    const named = (name: string) => meshes.find((o) => o.name === name) as Mesh;
    const trim = named('station-trim');
    const hull = named('');
    const boards = meshes.filter((o): o is InstancedMesh => o instanceof InstancedMesh && o !== trim && o !== hull);
    expect(meshes).toHaveLength(2 + STATION_BOARD_TEXTURES);
    // Every prop in the one mesh; the board faces, with their own texture, beside it.
    const writer = new TrimWriter(MAX_STATION_QUADS);
    const parts = writeStation(writer, chunk);
    expect([trim.visible, hull.visible]).toEqual([true, true]);
    expect(boards.reduce((n, o) => n + (o.visible ? o.count : 0), 0)).toBe(chunk.near.stations.filter((p) => p.kind === 'board').length);
    // The outline and the shadow maps draw the first of the trim's own vertices, and the frame all of them, in any order.
    expect(hull.geometry).toBe(trim.geometry);
    const drawn = (o: Mesh, when: 'onBeforeRender' | 'onBeforeShadow'): number => {
      (o[when] as () => void)();
      return trim.geometry.drawRange.count / 6;
    };
    // The maps leave out the pots, which come first of all.
    expect(drawn(trim, 'onBeforeShadow')).toBe(parts.casting - parts.small);
    expect(trim.geometry.drawRange.start).toBe(parts.small * 6);
    expect(drawn(trim, 'onBeforeRender')).toBe(writer.count);
    expect(trim.geometry.drawRange.start).toBe(0);
    expect(drawn(hull, 'onBeforeRender')).toBe(parts.outlined);
    expect(drawn(trim, 'onBeforeRender')).toBe(writer.count);

    // The board faces are drawn out of view; the trim is culled by its bounds.
    for (const o of meshes) expect(o.frustumCulled, o.name).toBe(!o.name.startsWith('name-boards-'));
    const position = trim.geometry.getAttribute('position');
    const sphere = trim.geometry.boundingSphere!;
    for (let i = 0; i < writer.count * 4; i++) {
      expect(new Vector3().fromBufferAttribute(position, i).distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius + 1e-3);
    }

    layer.build(chunkAt(a.start - 1000));
    for (const o of meshes) expect(o.visible, o.name).toBe(false);
    layer.dispose();
    factory.dispose();
  });

  it('has what grows by the season in force, built in it or put in it, and its boards not painted again (#363)', () => {
    const canvases = surfaces();
    const own = createLook(GOLDEN_HOUR);
    const factory = createStationLayerKind({ surface: canvases.factory, fontReady: () => true }).setup({ look: own, textures } as never) as StationLayerFactory;
    const layer = factory.create();
    const chunk = stations(12).map((f) => chunkAt(f.stop)).find((c) => c.near.stations.some((p) => p.kind === 'pots' && p.style.climber))!;
    const { geometry } = layer.object.children.find((o) => o.name === 'station-trim') as Mesh;
    const writer = new TrimWriter(MAX_STATION_QUADS);
    const held = (): number[] => Array.from((geometry.getAttribute('position').array as Float32Array).subarray(0, writer.count * 12));
    layer.build(chunk);
    const { bakes } = factory.boards;
    for (const season of ['autumn', 'winter', 'summer'] as const) {
      own.season = season;
      const { version } = geometry.getAttribute('position') as BufferAttribute;
      layer.renew!(chunk);
      expect((geometry.getAttribute('position') as BufferAttribute).version).toBeGreaterThan(version);
      const parts = writeStation(writer, chunk, season);
      expect(held(), season).toEqual(Array.from(writer.position.subarray(0, writer.count * 12)));
      const trim = layer.object.children.find((o) => o.name === 'station-trim') as Mesh;
      (trim.onBeforeRender as () => void)();
      expect(geometry.drawRange.count, season).toBe(writer.count * 6);
      (layer.object.children.find((o) => o instanceof Mesh && o !== trim && o.name === '') as Mesh & { onBeforeRender: () => void }).onBeforeRender();
      expect(geometry.drawRange.count, season).toBe(parts.outlined * 6);
      // Built in that season it is the same.
      layer.build(chunk);
      expect(held(), season).toEqual(Array.from(writer.position.subarray(0, writer.count * 12)));
    }
    expect(factory.boards.bakes).toBe(bakes);
    layer.dispose();
    factory.dispose();
  });

  it('keeps every slot’s buffers in the renderer from the first frame, station or none, and draws nothing for it', () => {
    const { factory } = setupKind();
    const layer = factory.create();
    const [a] = stations(1) as [StationFeature];
    layer.build(chunkAt(a.start - 1000));
    const keeper = layer.object.children.find((o): o is Points => o instanceof Points)!;
    // In every frame's scene, so three.js uploads its geometry; with no material, it draws nothing and compiles no program.
    expect([layer.object.visible, keeper.visible, keeper.frustumCulled]).toEqual([true, true, false]);
    expect(keeper.geometry).toBe((layer.object.children.find((o) => o.name === 'station-trim') as Mesh).geometry);
    expect(keeper.material).toEqual([]);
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

  it('shows the platform across a passing loop at a stop with the doors on the left: its board whole, large enough to read, its edge and its hut', () => {
    const face = LOOP_TRACK_SPACING_M + FACING.boardM;
    const bottom = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M;
    const top = bottom + STATION_BOARD_HEIGHT_M;
    for (const u of [0.03, 0.25, 0.5, 0.75, 0.97]) {
      for (const h of [bottom + 0.03, (bottom + top) / 2, top - 0.03]) expect(hidden(point(STATION_BOARD_OFFSET_M + (u - 0.5) * STATION_BOARD_WIDTH_M, face, h)), `board at ${u}, ${h}`).toBe(false);
    }
    const px = (screen(point(0, face, bottom)).y - screen(point(0, face, top)).y) * 720;
    expect(px * 0.4).toBeGreaterThan(27);
    // Its edge with the white line shows over the bench: the station reads as across a track, not beside the train.
    expect(hidden(point(0.4, LOOP_TRACK_SPACING_M + PLATFORM_EDGE_LATERAL_M + 0.2, PLATFORM_HEIGHT_M))).toBe(false);
    // The hut's roof up to its ridge, and the seat inside.
    const middle = (HUT.frontM + HUT.backM) / 2;
    for (const side of [-1, 1]) {
      expect(hidden(point(side * (HUT.offsetM - 1.6), LOOP_TRACK_SPACING_M + middle, PLATFORM_HEIGHT_M + HUT.topM))).toBe(false);
      expect(hidden(point(side * (HUT.offsetM - 1.1), LOOP_TRACK_SPACING_M + HUT.backM - 0.5, PLATFORM_HEIGHT_M + HUT.seat.height + 0.05))).toBe(false);
    }
  });

  it('never shows a passing loop’s rails, its bank or a wire over it, from its turnouts to the platform: they are not drawn', () => {
    // All a track has, from the rails to what would hang over them (m above the rails), and its bank's edge and foot.
    const spots: [lateral: number, height: number][] = [];
    for (let lateral = 0; lateral <= LOOP_TRACK_SPACING_M; lateral += LOOP_TRACK_SPACING_M / 8) {
      for (const h of [0, 0.2, 4.6, 5, 5.6, 6.5]) for (const rail of [-0.55, 0.55]) spots.push([lateral + rail, TRACK_BED_HEIGHT + h]);
    }
    const crest = EMBANKMENT_CREST_HALF_WIDTH + LOOP_TRACK_SPACING_M;
    spots.push([crest, TRACK_BED_HEIGHT], [crest + EMBANKMENT_SLOPE_MAX * TRACK_BED_HEIGHT, 0]);
    // The window passes all of it, so whatever its place along the loop, it is somewhere along the window.
    for (const [lateral, height] of spots) {
      for (let x = -LOOP_LEAD_M; x <= LOOP_LEAD_M; x += 0.7) {
        const p = point(x, lateral, height);
        const { x: u, y: v } = screen(p);
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        expect(hidden(p), `${x} along, ${lateral} out, ${height} up`).toBe(true);
      }
    }
  });
});
