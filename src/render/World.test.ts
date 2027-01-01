import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Material, Matrix4, Mesh, PerspectiveCamera, type ShaderMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_RAILING_POST_SPACING,
  CAMERA_ACROSS_AISLE,
  CAMERA_FAR_M,
  CAMERA_HEIGHT,
  CAMERA_FOV_DEG,
  CAMERA_NEAR_M,
  CHUNK_LENGTH,
  CRUISE_SPEED,
  FAR_PLAIN_OUTER,
  FENCE_RAIL_HEIGHTS,
  MIDDLE_BAND_MAX,
  NEAR_GROUND_OUTER,
  VIEW_HALF_WIDTH_TAN,
  LAND_CLUMPS,
  LAND_SWELL,
  RIDGE_LAYERS,
  RIDGE_RELIEF,
  WOODED_HILLS,
  TRAVEL_SCREEN_X,
  WIRE_SEGMENTS,
} from '../config';
import { ACTIVE_PALETTE } from '../palette';
import { seaWallPieces } from '../world/coast';
import { generateChunk, ridgeHeight, type ChunkDescription } from '../world/generate';
import { spurAt } from '../world/hills';
import { standsIn } from '../world/gardens';
import { generateRivers } from '../world/river';
import { MAX_FENCE_POSTS, MAX_LINE_POSTS, MAX_TROUGHS } from '../world/verge';
import { keptWireSpans, MAX_WIRE_OVERHANG } from '../world/wires';
import { getBakedTextures } from './bake';
import {
  createChunkKit,
  FAR_CHUNK_LENGTH,
  type FarChunk,
  type FeatureLayer,
  type GroundCoverDraw,
  type LayerFrame,
  type LayerKind,
  MAX_GROUND_STRIPS,
  MAX_POLES,
  MAX_WIRE_SPANS,
  MiddleSlot,
  type FarSlot,
  type NearSlot,
} from './ChunkBuilder';
import { fenceWires } from './fence';
import { setTreeQuality } from './forests';
import { SHADOW_ONLY_LAYER } from './light/Sun';
import { Sky } from './Sky';
import { createLook } from './toon';
import { FAR_LAYERS, GROUND_COVER_DRAW, MIDDLE_LAYERS, NEAR_LAYERS } from './layers';
import { createWorld, FAR_BAND, MIDDLE_BAND, NEAR_BAND, viewHalfWidth, World } from './World';
import { MAX_CONCRETE, MAX_GIRDERS, MAX_RAILING } from './bridgeLayer';
import { MAX_WALL_PIECES } from './coastLayer';
import { MAX_FAR_VALLEYS, MAX_VALLEYS } from './riverLayer';
import { GROUND_KIND, GroundWriter, MAX_LAND_QUADS, writeLandUse } from './roads';
import { MAX_BANK_QUADS, writeBank } from './banks';
import { MAX_LEVEE_QUADS, MAX_YARD_QUADS, MAX_LEVEED_PADDIES, MAX_LUMP_QUADS, QUADS_PER_PADDY, writeLevees } from './parcels';

/** How many quads a chunk's lanes, farm tracks and ditches are drawn with (render/roads.ts). */
function landQuads(chunk: ChunkDescription): number {
  const n = 4 * MAX_LAND_QUADS;
  const arrays = {
    position: new Float32Array(n * 3),
    normal: new Float32Array(n * 3),
    uv: new Float32Array(n * 2),
    local: new Float32Array(n * 2),
    size: new Float32Array(n * 2),
    kind: new Float32Array(n),
    shade: new Float32Array(n),
  };
  const writer = new GroundWriter(arrays, 0, MAX_LAND_QUADS + 1);
  writeLandUse(writer, chunk);
  return writer.count;
}

/** How many quads a chunk's grassy banks are drawn with (render/banks.ts). */
function bankQuads(chunk: ChunkDescription): number {
  const w = { count: 0, quad: () => w.count++ };
  for (const s of chunk.middle.groundStrips) if (GROUND_COVER_DRAW[s.cover] === 'bank') writeBank(w as unknown as GroundWriter, s, chunk.length);
  return w.count;
}

/** How many quads a chunk's paddies' levees are drawn with (render/parcels.ts), where paddies draw. */
function leveeQuads(chunk: ChunkDescription, draw: GroundCoverDraw = GROUND_COVER_DRAW): number {
  const n = 4 * (MAX_LEVEE_QUADS + 1);
  const arrays = {
    position: new Float32Array(n * 3),
    normal: new Float32Array(n * 3),
    uv: new Float32Array(n * 2),
    local: new Float32Array(n * 2),
    size: new Float32Array(n * 2),
    kind: new Float32Array(n),
    shade: new Float32Array(n),
  };
  const writer = new GroundWriter(arrays, 0, MAX_LEVEE_QUADS + 1);
  for (const s of chunk.middle.groundStrips) if (draw[s.cover] === 'paddy') writeLevees(writer, s, chunk.length);
  return writer.count;
}

/** How many boxes the verge's fence and the line's own posts are (render/fence.ts), and how many wires the fence has. */
const fenceBoxes = ({ near }: ChunkDescription): number =>
  near.fencePosts.reduce((n, p) => n + 1 + (p.kind === 'ranch' && p.next && !p.broken ? FENCE_RAIL_HEIGHTS.length : 0), 0) + near.linePosts.reduce((n, p) => n + (p.arms ? 4 : 3), 0);
const wiresOfFence = ({ near }: ChunkDescription): number => {
  let n = 0;
  fenceWires(near.fencePosts, () => n++);
  return n;
};

const look = createLook(ACTIVE_PALETTE);
const textures = getBakedTextures();

function makeWorld(seed: number, poleDensity?: number): World {
  return new World(look, textures, { seed, ...(poleDensity === undefined ? {} : { poleDensity }) });
}

/** Every array the world would hand the GPU for the chunks shown now, keyed by band and chunk. */
function snapshot(world: World): Record<string, number[][]> {
  world.object.updateMatrixWorld(true);
  const out: Record<string, number[][]> = {};
  const bands = { near: world.near, middle: world.middle, far: world.far } as const;
  for (const [band, streamer] of Object.entries(bands)) {
    streamer.slots.forEach((slot, i) => {
      if (!slot.group.visible) return;
      const arrays: number[][] = [];
      slot.group.traverse((o) => {
        if (!o.visible || !(o instanceof Mesh)) return;
        arrays.push(o.matrixWorld.elements.slice());
        const g = o.geometry as BufferGeometry;
        if ('instanceMatrix' in o) {
          const count = (o as unknown as { count: number }).count;
          arrays.push(Array.from((o as unknown as { instanceMatrix: BufferAttribute }).instanceMatrix.array.slice(0, count * 16)));
        } else if (g.drawRange.count !== Number.POSITIVE_INFINITY) {
          arrays.push(Array.from((g.getAttribute('position') as BufferAttribute).array));
        }
      });
      out[`${band} ${streamer.indexAt(i)}`] = arrays;
    });
  }
  return out;
}

const visibleNear = (world: World): NearSlot[] => world.near.slots.filter((s) => s.group.visible);
const visibleFar = (world: World): FarSlot[] => world.far.slots.filter((s) => s.group.visible);

describe('World', () => {
  it('builds the same meshes for the same seed and distance, and different ones for another seed', () => {
    const a = makeWorld(1234);
    const b = makeWorld(1234);
    const c = makeWorld(4321);
    a.prime(5000.25);
    b.update(2000);
    b.prime(5000.25);
    c.prime(5000.25);
    expect(snapshot(b)).toEqual(snapshot(a));
    expect(snapshot(c)).not.toEqual(snapshot(a));
  });

  it('keeps every chunk description within the slot capacities', () => {
    let bridges = 0;
    let walls = 0;
    let strips = 0;
    let quads = 0;
    let paddies = 0;
    let levees = 0;
    let banks = 0;
    let yards = 0;
    for (const seed of [0, 1, 7, 42, 12345, 0xffffffff]) {
      for (let index = -40; index < 160; index++) {
        const chunk = generateChunk(seed, index);
        expect(chunk.near.poles.length).toBeLessThanOrEqual(MAX_POLES);
        expect(chunk.near.wireSpans.length).toBeLessThanOrEqual(MAX_WIRE_SPANS);
        expect(chunk.near.fencePosts.length).toBeLessThanOrEqual(MAX_FENCE_POSTS);
        expect(chunk.near.linePosts.length).toBeLessThanOrEqual(MAX_LINE_POSTS);
        expect(chunk.near.troughs.length).toBeLessThanOrEqual(MAX_TROUGHS);
        // The ground strips and the land use's quads are sized from measured maxima (render/ChunkBuilder.ts, render/roads.ts).
        strips = Math.max(strips, chunk.middle.groundStrips.length);
        paddies = Math.max(paddies, chunk.middle.groundStrips.filter((s) => s.cover === 'paddy').length);
        levees = Math.max(levees, leveeQuads(chunk));
        quads = Math.max(quads, landQuads(chunk));
        banks = Math.max(banks, bankQuads(chunk));
        yards = Math.max(yards, chunk.middle.yardGround.length);
        // River valleys, bridges and the coast (#30).
        const parts = chunk.near.bridgeParts;
        const ofKind = (...kinds: string[]) => parts.filter((p) => kinds.includes(p.kind));
        expect(ofKind('girder').length).toBeLessThanOrEqual(MAX_GIRDERS);
        expect(ofKind('pier', 'abutment').length).toBeLessThanOrEqual(MAX_CONCRETE);
        // The walkway, then per railing two rails and a post on every multiple of the spacing.
        let railing = ofKind('walkway').length;
        for (const p of ofKind('railing')) {
          railing += 2;
          for (let k = Math.ceil((chunk.start + p.x0) / BRIDGE_RAILING_POST_SPACING); k * BRIDGE_RAILING_POST_SPACING < chunk.start + p.x1; k++) railing++;
        }
        expect(railing).toBeLessThanOrEqual(MAX_RAILING);
        expect(chunk.middle.rivers.length).toBeLessThanOrEqual(MAX_VALLEYS);
        expect(seaWallPieces(chunk).length).toBeLessThanOrEqual(MAX_WALL_PIECES);
        bridges += ofKind('girder').length;
        walls += seaWallPieces(chunk).length;
      }
      // The far band's rivers, over the same stretch.
      for (let f = -5; f < 20; f++) {
        const start = f * FAR_CHUNK_LENGTH;
        expect(generateRivers(seed, start, start + FAR_CHUNK_LENGTH).length).toBeLessThanOrEqual(MAX_FAR_VALLEYS);
      }
    }
    // The bridges and the sea wall were there to count.
    expect(bridges).toBeGreaterThan(0);
    expect(walls).toBeGreaterThan(0);
    expect(strips).toBeLessThanOrEqual(0.8 * MAX_GROUND_STRIPS);
    expect(paddies).toBeLessThanOrEqual(0.8 * MAX_LEVEED_PADDIES);
    expect(levees).toBeLessThanOrEqual(paddies * QUADS_PER_PADDY + MAX_LUMP_QUADS);
    expect(levees).toBeGreaterThan(0);
    expect(quads).toBeLessThanOrEqual(0.8 * MAX_LAND_QUADS);
    expect(quads).toBeGreaterThan(0);
    expect(banks).toBeLessThanOrEqual(0.8 * MAX_BANK_QUADS);
    expect(banks).toBeGreaterThan(0);
    expect(yards).toBeLessThanOrEqual(0.8 * MAX_YARD_QUADS);
    expect(yards).toBeGreaterThan(100);
  });

  it('builds every pole, wire span, fence post and ground strip of a chunk', () => {
    const world = makeWorld(77);
    world.prime(0);
    for (const [i, slot] of world.near.slots.entries()) {
      const index = world.near.indexAt(i);
      if (Number.isNaN(index)) continue;
      const chunk = generateChunk(77, index);
      expect(slot.poles.count).toBe(chunk.near.poles.length);
      expect(slot.fence.posts.count).toBe(fenceBoxes(chunk));
      expect(slot.wires.geometry.drawRange.count / 6).toBe(chunk.near.wireSpans.length * WIRE_SEGMENTS + wiresOfFence(chunk));
      // Poles stand where the description puts them, chunk-local.
      const m = new Matrix4();
      chunk.near.poles.forEach((pole, p) => {
        slot.poles.getMatrixAt(p, m);
        const at = new Vector3().setFromMatrixPosition(m);
        expect(at.x).toBe(Math.fround(pole.x));
        expect(at.z).toBe(-pole.lateral);
      });
    }
    for (const [i, slot] of world.middle.slots.entries()) {
      const index = world.middle.indexAt(i);
      if (Number.isNaN(index)) continue;
      const chunk = generateChunk(77, index);
      const strips = chunk.middle.groundStrips.filter((s) => GROUND_COVER_DRAW[s.cover] !== 'none' && GROUND_COVER_DRAW[s.cover] !== 'bank');
      // The strips, the paddies' levees, the grassy banks, the lanes, farm tracks and ditches, then the beds and the yards' ways (#350).
      expect(slot.ground.geometry.drawRange.count / 6).toBe(strips.length + leveeQuads(chunk) + bankQuads(chunk) + landQuads(chunk) + chunk.middle.yardGround.length);
    }
  });

  it('draws a garden nobody digs as mown grass, and tells its beds and its yard’s worn ways from their own ground by a shade below 0 (#350)', () => {
    const chunk = Array.from({ length: 40 }, (_, i) => generateChunk(77007, 40 + i)).find(({ middle: m }) => m.groundStrips.some((s) => s.mown) && m.yardGround.some((g) => g.kind === 'bed' && g.painted) && m.yardGround.some((g) => g.kind === 'way' && g.stones) && m.yardGround.some((g) => g.kind === 'way' && !g.stones))!;
    expect(chunk).toBeDefined();
    const slot = new MiddleSlot(createChunkKit(createLook(ACTIVE_PALETTE), getBakedTextures()), GROUND_COVER_DRAW);
    slot.build(chunk);
    const of = (name: string): ArrayLike<number> => slot.ground.geometry.getAttribute(name).array;
    const [kind, shade] = [of('aKind'), of('aShade')];
    const strips = chunk.middle.groundStrips.filter((s) => GROUND_COVER_DRAW[s.cover] !== 'none' && GROUND_COVER_DRAW[s.cover] !== 'bank');
    strips.forEach((s, q) => {
      if (s.cover !== 'garden') return;
      expect(kind[q * 4]).toBe(s.mown ? GROUND_KIND.grass : GROUND_KIND.garden);
      expect(shade[q * 4]).toBeGreaterThanOrEqual(0);
    });
    const first = slot.ground.geometry.drawRange.count / 6 - chunk.middle.yardGround.length;
    chunk.middle.yardGround.forEach((g, i) => {
      const [k, s] = [kind[(first + i) * 4], shade[(first + i) * 4]!];
      expect(k).toBe(g.kind === 'way' ? GROUND_KIND.yard : GROUND_KIND.garden);
      // What grows on it only as its ground's greens; the earth of the others, and of a way with stones, is below −2.5 (worldMaterials.ts).
      const green = g.kind === 'bed' && g.crop !== null && !standsIn(g);
      if (green) expect(s).toBeCloseTo(-1 - g.tone, 5);
      else expect(s < -2.5).toBe(g.kind === 'bed' || g.stones);
      expect(s).toBeLessThanOrEqual(-1);
    });
  });

  it('builds far ridges straight from the chunk descriptions, joined across far chunks', () => {
    const seed = 2024;
    const world = makeWorld(seed);
    world.prime(10_000);
    for (const [i, slot] of world.far.slots.entries()) {
      const f = world.far.indexAt(i);
      if (Number.isNaN(f)) continue;
      const pos = (slot.ridges.geometry.getAttribute('position') as BufferAttribute).array;
      const layer = (slot.ridges.geometry.getAttribute('aLayer') as BufferAttribute).array;
      const spur = (slot.ridges.geometry.getAttribute('aSpur') as BufferAttribute).array;
      let checked = 0;
      for (let v = 1; v < layer.length; v += 2) {
        const spec = RIDGE_LAYERS[layer[v] ?? 0];
        const x = pos[v * 3] ?? 0;
        expect(pos[v * 3 + 2]).toBe(-(spec?.depth ?? 0));
        const crest = ridgeHeight(seed, layer[v] ?? 0, f * FAR_CHUNK_LENGTH + x);
        expect(pos[v * 3 + 1]).toBeCloseTo(crest, 4);
        // What stands before a wooded one (#353), the same at its foot and its crest.
        expect(spur[v]).toBeCloseTo((layer[v] ?? 0) < WOODED_HILLS.layers.length ? spurAt(seed, layer[v] ?? 0, f * FAR_CHUNK_LENGTH + x, crest) : 0, 4);
        expect(spur[v - 1]).toBe(spur[v]);
        checked++;
      }
      // Both ends of every layer: far chunk f ends exactly where f + 1 starts.
      expect(checked).toBe(RIDGE_LAYERS.reduce((n, l) => n + FAR_CHUNK_LENGTH / l.step + 1, 0));
    }
  });

  it('joins the ridges’ relief across far chunks: one slope at every join, and tiles that divide a far chunk (#70)', () => {
    const seed = 2024;
    const world = makeWorld(seed);
    world.prime(10_000);
    const slopes = new Map<string, number>();
    let joins = 0;
    for (const [i, slot] of world.far.slots.entries()) {
      const f = world.far.indexAt(i);
      if (Number.isNaN(f)) continue;
      const read = (name: string) => (slot.ridges.geometry.getAttribute(name) as BufferAttribute).array;
      const [pos, layer, slope] = [read('position'), read('aLayer'), read('aSlope')];
      for (let v = 0; v < layer.length; v += 2) {
        const l = layer[v]!;
        const x = f * FAR_CHUNK_LENGTH + pos[v * 3]!;
        const step = RIDGE_LAYERS[l]!.step;
        // The foot and the crest, and the far chunk either side of a join, have the crest's own slope.
        expect(slope[v + 1]).toBe(slope[v]);
        expect(slope[v]).toBeCloseTo((ridgeHeight(seed, l, x + step) - ridgeHeight(seed, l, x - step)) / (2 * step), 6);
        const other = slopes.get(`${l}:${x}`);
        if (other !== undefined) {
          expect(slope[v]).toBe(other);
          joins++;
        }
        slopes.set(`${l}:${x}`, slope[v]!);
      }
    }
    expect(joins).toBeGreaterThanOrEqual(RIDGE_LAYERS.length);
    const whole = (tiles: number): void => expect(Math.abs(tiles - Math.round(tiles))).toBeLessThan(1e-9);
    for (const { tileM } of RIDGE_RELIEF) whole(FAR_CHUNK_LENGTH / tileM);
    // The ground's clumps and the grass's swells, across the nearer bands' chunks.
    whole(CHUNK_LENGTH / LAND_CLUMPS.tileM);
    whole(CHUNK_LENGTH / (LAND_CLUMPS.tileM * LAND_SWELL));
  });

  it('hands the GPU only camera-relative positions, however far along the line', () => {
    const world = makeWorld(99);
    for (const d of [1e9 + 0.5, 3e11 + 0.125]) {
      world.prime(d);
      for (const slot of [...world.near.slots, ...world.middle.slots, ...world.far.slots]) {
        if (!slot.group.visible) continue;
        expect(Math.abs(slot.group.position.x)).toBeLessThan(10_000);
      }
      let instances = 0;
      // Plain comparisons, failing only on a violation: an `expect` per float is slow.
      const positionLimit = FAR_CHUNK_LENGTH + 3000;
      const translationLimit = CHUNK_LENGTH + MAX_WIRE_OVERHANG;
      // Geometry shared by many meshes (pooled assemblies, outlines) is checked once.
      const seen = new Set<unknown>();
      world.object.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        if (!seen.has(o.geometry)) {
          seen.add(o.geometry);
          const array = (o.geometry.getAttribute('position') as BufferAttribute).array;
          for (let i = 0; i < array.length; i++) {
            const value = array[i] ?? Number.NaN;
            if (!(Math.abs(value) < positionLimit)) expect.fail(`${o.name} position ${i} is ${value} at ${d}`);
          }
        }
        // Instance translations are chunk-local too: within a chunk, or a wire's reach past it; a far layer's (#198, the fishing lights) within a far chunk, as its positions are.
        if (o instanceof InstancedMesh && o.visible) {
          const m = o.instanceMatrix.array;
          const limit = o.name === 'fishing-lights' ? positionLimit : translationLimit;
          for (let i = 0; i < o.count; i++) {
            for (let k = 12; k <= 14; k++) {
              const t = m[i * 16 + k] ?? Number.NaN;
              if (!(Math.abs(t) < limit)) expect.fail(`${o.name} instance ${i} translation ${t} at ${d}`);
            }
            instances++;
          }
        }
      });
      expect(instances).toBeGreaterThan(0);
    }
  });

  it('recycles its slots: chunk churn over many kilometres adds no geometry, material or mesh', () => {
    const world = makeWorld(5);
    world.prime(0);
    const collect = () => {
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      let meshes = 0;
      world.object.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        meshes++;
        geometries.add(o.geometry);
        materials.add(o.material as Material);
      });
      return { geometries, materials, meshes };
    };
    const before = collect();
    for (let d = 0; d < 12_000; d += 7) world.update(d);
    const after = collect();
    expect(after.meshes).toBe(before.meshes);
    expect([...after.geometries]).toEqual([...before.geometries]);
    expect([...after.materials]).toEqual([...before.materials]);
    expect(world.stats.builds.near).toBeGreaterThan(50);
    expect(world.stats.active.near).toBeLessThanOrEqual(world.stats.slots.near);
  });

  it('thins near poles deterministically without changing the chunk descriptions', () => {
    const full = makeWorld(8);
    const thinned = makeWorld(8, 0.5);
    full.prime(3000);
    thinned.prime(3000);
    const poles = (w: World) => visibleNear(w).reduce((n, s) => n + s.poles.count, 0);
    const wires = (w: World) => visibleNear(w).reduce((n, s) => n + s.wires.geometry.drawRange.count, 0);
    expect(poles(thinned)).toBeGreaterThan(0);
    expect(poles(thinned)).toBeLessThan(poles(full));
    expect(poles(thinned)).toBeGreaterThanOrEqual(Math.floor(poles(full) / 2) - 1);
    // Each built span is a ribbon of WIRE_SEGMENTS quads, one span per wire from each kept pole
    // whose run goes on (world/wires.ts), and the verge's fence has the same wires at any density.
    const fences = (w: World) =>
      w.near.slots.reduce((n, _slot, i) => {
        const index = w.near.indexAt(i);
        return Number.isNaN(index) ? n : n + wiresOfFence(generateChunk(8, index));
      }, 0);
    const spans = (w: World, density: number) =>
      w.near.slots.reduce((n, _slot, i) => {
        const index = w.near.indexAt(i);
        return Number.isNaN(index) ? n : n + keptWireSpans(generateChunk(8, index), density).length;
      }, 0);
    expect(wires(thinned)).toBe((spans(thinned, 0.5) * WIRE_SEGMENTS + fences(thinned)) * 6);
    expect(wires(full)).toBe((spans(full, 1) * WIRE_SEGMENTS + fences(full)) * 6);
    expect(spans(thinned, 0.5)).toBeGreaterThan(0);
    // Changing it at runtime rebuilds the near chunks in place, matching a world built that way.
    full.setPoleDensity(0.5);
    expect(full.poleDensity).toBe(0.5);
    expect(snapshot(full)).toEqual(snapshot(thinned));
    full.setPoleDensity(1);
    expect(poles(full)).toBeGreaterThan(poles(thinned));
    // The fence, ground and far bands are untouched by thinning.
    expect(visibleFar(full).length).toBe(visibleFar(thinned).length);
  });

  it('moves near > middle > far > clouds across the screen as the train runs', () => {
    const world = makeWorld(31);
    const sky = new Sky(look, textures);
    const root = new Group();
    root.add(world.object, sky.object);
    const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, CAMERA_NEAR_M, CAMERA_FAR_M);
    camera.updateMatrixWorld();

    // A tracked point per band, read back from the built meshes in world space.
    const pole = (): Vector3 => {
      const slot = world.near.slots.find((s) => s.group.visible && s.poles.count > 0) as NearSlot;
      const m = new Matrix4();
      slot.poles.getMatrixAt(0, m);
      return new Vector3().setFromMatrixPosition(m).applyMatrix4(slot.group.matrixWorld);
    };
    const vertex = (mesh: Mesh, v: number): Vector3 =>
      new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position') as BufferAttribute, v).applyMatrix4(mesh.matrixWorld);
    const middleSlot = () => world.middle.slots.find((s) => s.group.visible && s.ground.geometry.drawRange.count > 0);
    const farSlot = () => world.far.slots.find((s) => s.group.visible);
    const ridgeTop = (layer: number): Vector3 => {
      const slot = farSlot();
      const layers = slot?.ridges.geometry.getAttribute('aLayer') as BufferAttribute;
      let v = 1;
      while (layers.getX(v) !== layer) v += 2;
      return vertex(slot?.ridges as Mesh, v);
    };

    const d0 = 2500;
    world.prime(d0);
    sky.update(0, camera, d0);
    root.updateMatrixWorld(true);
    const near0 = pole();
    const tracked = { middle: middleSlot(), far: farSlot() };
    const middle0 = vertex(tracked.middle?.ground as Mesh, 0);
    const ridges0 = RIDGE_LAYERS.map((_, l) => ridgeTop(l));
    // The cloud straightest out of the window.
    const inView = (c: { centre: Vector3 }): number => c.centre.z;
    const nearest = sky.billboards().map(inView);
    const cloudAt = nearest.indexOf(Math.min(...nearest));
    const cloud0 = sky.billboards()[cloudAt]!.centre;

    // One frame at cruise speed.
    const dt = 1 / 60;
    const step = CRUISE_SPEED * dt;
    world.update(d0 + step);
    sky.update(dt, camera, d0 + step);
    root.updateMatrixWorld(true);
    const near1 = pole();
    const middle1 = vertex(tracked.middle?.ground as Mesh, 0);
    const ridges1 = RIDGE_LAYERS.map((_, l) => ridgeTop(l));
    const cloud1 = sky.billboards()[cloudAt]!.centre;

    // Apparent speed: how far a point moves across the screen (NDC x) in that frame.
    const speed = (a: Vector3, b: Vector3): number => Math.abs(b.clone().project(camera).x - a.clone().project(camera).x);
    const near = speed(near0, near1);
    const mid = speed(middle0, middle1);
    const far = ridges0.map((r, l) => speed(r, ridges1[l] as Vector3));
    const clouds = speed(cloud0, cloud1);

    expect(near).toBeGreaterThan(mid);
    for (const f of far) expect(mid).toBeGreaterThan(f);
    // Nearer ridge layers slide faster than those behind them.
    for (let l = 1; l < far.length; l++) expect(far[l - 1]).toBeGreaterThan(far[l] as number);
    expect(Math.min(...far)).toBeGreaterThan(clouds);
    // Parallax: each moves as the inverse of its lateral distance.
    expect(near / (far[0] as number)).toBeGreaterThan(10);
    // The train travels towards frame left, so the landscape and the clouds slide towards frame right.
    expect(TRAVEL_SCREEN_X).toBe(-1);
    const dx = (a: Vector3, b: Vector3): number => b.clone().project(camera).x - a.clone().project(camera).x;
    expect(dx(near0, near1)).toBeGreaterThan(0);
    expect(dx(middle0, middle1)).toBeGreaterThan(0);
    for (const [l, r] of ridges0.entries()) expect(dx(r, ridges1[l] as Vector3)).toBeGreaterThan(0);
    expect(dx(cloud0, cloud1)).toBeGreaterThan(0);
  });

  it('is a mirror image along the line, so the line runs towards frame left, with every band under it', () => {
    const world = makeWorld(1);
    expect(world.object.scale.toArray()).toEqual([TRAVEL_SCREEN_X, 1, 1]);
    world.prime(1000);
    world.object.updateMatrixWorld(true);
    for (const band of Object.values(world.bands)) expect(band.matrixWorld.determinant()).toBeCloseTo(-1, 9);
    // A point further along the line lies further towards frame left (-x).
    const at = (x: number): number => world.object.localToWorld(new Vector3(x, 0, 0)).x;
    expect(at(10)).toBeLessThan(at(0));
  });

  it('sits one eye height below the camera, the track across the aisle, and streams as wide as each band is deep', () => {
    const world = makeWorld(1);
    expect(world.object.position.toArray()).toEqual([0, -CAMERA_HEIGHT, -CAMERA_ACROSS_AISLE]);
    // A band's content is its lateral reach plus the aisle deep from the eye.
    expect(NEAR_BAND.view).toBeCloseTo((NEAR_GROUND_OUTER + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN, 9);
    expect(MIDDLE_BAND.view).toBeCloseTo((MIDDLE_BAND_MAX + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN, 9);
    expect(FAR_BAND.view).toBeCloseTo((FAR_PLAIN_OUTER + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN, 9);
    expect(viewHalfWidth(0)).toBeCloseTo(CAMERA_ACROSS_AISLE * VIEW_HALF_WIDTH_TAN, 9);
    // The windows cover a wide 21:9 view's horizontal half field of view.
    const tanHalfVertical = Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
    expect(VIEW_HALF_WIDTH_TAN).toBeGreaterThan(tanHalfVertical * (21 / 9));
  });

  it('casts the sun’s shadow from the near and middle bands’ standing things, never the ground, wires or outlines, and receives it on both bands only', () => {
    const world = makeWorld(7);
    const casters = new Set<string>();
    const others = new Set<string>();
    for (const band of [world.bands.near, world.bands.middle]) {
      band.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        expect(o.receiveShadow, o.name).toBe(true);
        if (o.castShadow) casters.add(o.name);
        else others.add(o.name || '(outline)');
        if (o.castShadow) expect((o.material as Material).name, o.name).not.toBe('surface-outline');
      });
    }
    expect([...casters].sort()).toEqual(
      [
        'poles', 'fence-posts',
        'crossing-post', 'crossing-lamp-lit', 'crossing-lamp', 'crossing-arm',
        'station-trim', 'name-boards-0',
        'bridge-girders', 'bridge-railing', 'bridge-concrete', 'tunnel-portals-entrance', 'tunnel-portals-exit',
        'houses-body', 'vending',
        'hamlet-boundaries', 'cutting-banks', 'trees-flat', 'trees-crowns', 'sea-wall', 'tunnel-hills',
      ].sort(),
    );
    for (const ground of ['embankment', 'wires', 'houses-fittings', 'paddies', 'crossing-road', 'forest-ground', 'river-valley', 'shore', 'tunnel-walls']) {
      expect(others.has(ground), ground).toBe(true);
    }
    world.bands.far.traverse((o) => {
      if (o instanceof Mesh) expect([o.name, o.castShadow, o.receiveShadow]).toEqual([o.name, false, false]);
    });
    // The hill is shaped in its vertex shader, so its shadow is drawn with the same shader.
    world.bands.middle.traverse((o) => {
      if (o instanceof Mesh && o.name === 'tunnel-hills') expect((o.customDepthMaterial as Material | undefined)?.name).toBe('tunnel-hill-depth');
    });
    world.dispose();
  });

  it('adds itself to a parent with createWorld, and disposes cleanly', () => {
    const parent = new Group();
    const world = createWorld(parent, look, textures, 3);
    expect(world.object.parent).toBe(parent);
    expect(world.seed).toBe(3);
    world.dispose();
    expect(world.object.parent).toBeNull();
  });

  it('builds registered feature layers in every slot from its chunk, updates them each frame and disposes them', () => {
    const log: string[] = [];
    const frames: LayerFrame[] = [];
    const kindFrames: string[] = [];
    const built = new Map<string, unknown>();
    const kind = <C>(name: string, id: (chunk: C) => number): LayerKind<C> => ({
      name,
      setup: (context) => {
        expect(context.look).toBe(look);
        expect(context.textures).toBe(textures);
        log.push(`setup ${name}`);
        let made = 0;
        return {
          create: (): FeatureLayer<C> => {
            const object = new Group();
            object.name = `${name}-${made++}`;
            return {
              object,
              build: (chunk) => built.set(object.name, id(chunk)),
              update: (frame) => frames.push(frame),
              dispose: () => log.push(`dispose ${object.name}`),
            };
          },
          update: (frame) => kindFrames.push(`${name} ${frame.distance}`),
          dispose: () => log.push(`dispose kit ${name}`),
        };
      },
    });
    const byIndex = (chunk: ChunkDescription): number => chunk.index;
    const world = new World(look, textures, {
      seed: 21,
      layers: {
        near: [kind('near-test', byIndex)],
        middle: [kind('middle-test', byIndex)],
        far: [kind('far-test', (far: FarChunk) => far.index)],
      },
    });
    expect(log).toEqual(['setup near-test', 'setup middle-test', 'setup far-test']);
    world.prime(4000);
    // Each slot holds its layer, inside its group, built from the chunk the slot holds.
    const bands = { near: world.near, middle: world.middle, far: world.far } as const;
    for (const [band, streamer] of Object.entries(bands)) {
      streamer.slots.forEach((slot, i) => {
        expect(slot.layers).toHaveLength(1);
        const layer = slot.layers[0]!;
        expect(layer.object.parent).toBe(slot.group);
        const index = streamer.indexAt(i);
        if (!Number.isNaN(index)) expect(built.get(layer.object.name), `${band} slot ${i}`).toBe(index);
      });
    }
    const farSlot = world.far.slots.find((s) => s.group.visible)!;
    expect(farSlot).toBeDefined();
    // Every frame, the built slots' layers see the train's distance and the ride time, in one reused object.
    frames.length = 0;
    kindFrames.length = 0;
    world.update(4010, 0.25);
    world.update(4020, 0.25);
    // Each layer kind updates exactly once per frame.
    expect(kindFrames).toEqual([
      'near-test 4010',
      'middle-test 4010',
      'far-test 4010',
      'near-test 4020',
      'middle-test 4020',
      'far-test 4020',
    ]);
    const active = world.stats.active;
    expect(frames).toHaveLength(2 * (active.near + active.middle + active.far));
    expect(new Set(frames).size).toBe(1);
    expect(frames[0]).toEqual({ distance: 4020, time: 0.5 });
    world.dispose();
    const slots = world.stats.slots;
    expect(log.filter((l) => l.startsWith('dispose near-test-'))).toHaveLength(slots.near);
    expect(log.filter((l) => l.startsWith('dispose far-test-'))).toHaveLength(slots.far);
    expect(log.slice(-3)).toEqual(['dispose kit near-test', 'dispose kit middle-test', 'dispose kit far-test']);
  });

  it('has what was built in every band write the season again from the chunk it holds, each kind first and then the slots, and no empty one', () => {
    const log: string[] = [];
    const seasonal = <C>(name: string): LayerKind<C> => ({
      name,
      setup: () => ({
        create: () => {
          let built: C | null = null;
          return {
            object: new Group(),
            build: (chunk) => void (built = chunk),
            renew: (chunk) => {
              expect(chunk).toBe(built);
              log.push(name);
            },
            dispose: () => {},
          };
        },
        renew: () => log.push(`kind ${name}`),
        dispose: () => {},
      }),
    });
    // A kind that has nothing of the season in its buffers need not know of it.
    const plain: LayerKind<FarChunk> = { name: 'plain', setup: () => ({ create: () => ({ object: new Group(), build: () => {}, dispose: () => {} }), dispose: () => {} }) };
    const world = new World(look, textures, { seed: 5, layers: { near: [seasonal('near')], middle: [seasonal('middle')], far: [plain, seasonal('far')] } });
    const kinds = ['kind near', 'kind middle', 'kind far'];
    world.renew();
    expect(log).toEqual(kinds);
    world.prime(4000);
    log.length = 0;
    world.renew();
    const { active } = world.stats;
    const whole = [...kinds, ...(['near', 'middle', 'far'] as const).flatMap((band) => new Array<string>(active[band]).fill(band))];
    expect(log).toEqual(whole);
    // And bit by bit, a slot a call (#370).
    log.length = 0;
    world.startRenewal();
    expect(log).toEqual(kinds);
    for (let n = kinds.length + 1; n <= whole.length; n++) {
      expect(world.renewNext()).toBe(true);
      expect(log).toEqual(whole.slice(0, n));
    }
    expect([world.renewNext(), log]).toEqual([false, whole]);
    world.dispose();
  });

  it('hands far layers a fresh, frozen far chunk per build, which they may keep', () => {
    const kept: FarChunk[] = [];
    const farKind: LayerKind<FarChunk> = {
      name: 'far-keeper',
      setup: () => ({
        create: () => ({ object: new Group(), build: (far) => kept.push(far), dispose: () => {} }),
        dispose: () => {},
      }),
    };
    const world = new World(look, textures, { seed: 5, layers: { far: [farKind] } });
    world.prime(0);
    const snapshot0 = kept.map((f) => ({ index: f.index, start: f.start, first: f.chunks[0]?.start }));
    world.prime(40_000);
    expect(kept.length).toBeGreaterThan(snapshot0.length);
    expect(new Set(kept).size).toBe(kept.length);
    for (const far of kept) {
      expect(Object.isFrozen(far)).toBe(true);
      expect(Object.isFrozen(far.chunks)).toBe(true);
      expect(far.start).toBe(far.index * FAR_CHUNK_LENGTH);
      expect(far.chunks[0]?.start).toBe(far.start);
    }
    // What the first builds handed over is unchanged by the later ones.
    expect(kept.slice(0, snapshot0.length).map((f) => ({ index: f.index, start: f.start, first: f.chunks[0]?.start }))).toEqual(
      snapshot0,
    );
  });

  it("leaves a cover drawn 'none' to its layer, drawing every other strip", () => {
    const seed = 77;
    const draw: GroundCoverDraw = { ...GROUND_COVER_DRAW, paddy: 'none', verge: 'none' };
    const world = new World(look, textures, { seed, groundCoverDraw: draw });
    world.prime(1500);
    let skipped = 0;
    for (const [i, slot] of world.middle.slots.entries()) {
      const index = world.middle.indexAt(i);
      if (Number.isNaN(index)) continue;
      const chunk = generateChunk(seed, index);
      const strips = chunk.middle.groundStrips;
      const drawn = strips.filter((s) => draw[s.cover] !== 'none');
      skipped += strips.filter((s) => s.cover === 'paddy' || s.cover === 'verge').length;
      // A paddy drawn by another layer draws its own levees too.
      expect(leveeQuads(chunk, { ...GROUND_COVER_DRAW, paddy: 'none' })).toBe(0);
      expect(slot.ground.geometry.drawRange.count / 6).toBe(drawn.length + landQuads(chunk) + chunk.middle.yardGround.length);
    }
    expect(skipped).toBeGreaterThan(0);
    // By default the band's own ground draws the paddies and dry fields.
    expect(GROUND_COVER_DRAW.paddy).toBe('paddy');
    expect(GROUND_COVER_DRAW.field).toBe('field');
  });

  it('builds one layer per registered kind in every slot', () => {
    const world = makeWorld(3);
    for (const slot of world.near.slots) expect(slot.layers).toHaveLength(NEAR_LAYERS.length);
    for (const slot of world.middle.slots) expect(slot.layers).toHaveLength(MIDDLE_LAYERS.length);
    for (const slot of world.far.slots) expect(slot.layers).toHaveLength(FAR_LAYERS.length);
  });

  it('builds no feature layers when no kind is registered', () => {
    const world = new World(look, textures, { seed: 3, layers: { near: [], middle: [], far: [] } });
    for (const slot of [...world.near.slots, ...world.middle.slots, ...world.far.slots]) expect(slot.layers).toEqual([]);
  });

  it('has an empty caster beside the bands for every depth material of a layer’s own, so no shadow program waits for its caster to come into view (#42)', () => {
    const own = createLook(ACTIVE_PALETTE);
    setTreeQuality(own, 'high');
    const world = new World(own, textures, { seed: 7 });
    world.prime(0);
    const depths = (meshes: InstancedMesh[]): Set<string> => new Set(meshes.map((m) => (m.customDepthMaterial as ShaderMaterial | undefined)?.name ?? 'none'));
    const casters = world.object.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh);
    const inBands: InstancedMesh[] = [];
    for (const band of Object.values(world.bands)) band.traverse((o) => o instanceof InstancedMesh && o.customDepthMaterial && inBands.push(o));
    expect(depths(inBands)).toEqual(new Set(['tunnel-portal-depth', 'tunnel-hill-depth', 'painted-trees-depth']));
    expect(depths(casters)).toEqual(depths(inBands));
    for (const c of casters) {
      // Nothing to draw, in every shadow pass and in no other.
      expect([c.count, c.visible, c.castShadow, c.frustumCulled]).toEqual([0, true, true, false]);
      expect(c.layers.mask).toBe(1 << SHADOW_ONLY_LAYER);
      // The program is keyed by what the pass takes from the mesh and its material, too.
      const like = inBands.find((m) => (m.customDepthMaterial as ShaderMaterial).name === (c.customDepthMaterial as ShaderMaterial).name)!;
      expect([c.geometry, (c.material as Material).side, c.instanceColor !== null]).toEqual([like.geometry, (like.material as Material).side, like.instanceColor !== null]);
    }
    // Each slot has a trees' depth material of its own, and three keys its program by the cascades when
    // it is first drawn: at a switch the caster asks again, for the slots yet to be drawn.
    const leaves = casters.map((c) => c.customDepthMaterial as ShaderMaterial).find((m) => m.name === 'painted-trees-depth')!;
    const asked = leaves.version;
    setTreeQuality(own, 'medium');
    expect(leaves.version).toBeGreaterThan(asked);
    world.dispose();
  });

  it('rejects an invalid seed', () => {
    expect(() => makeWorld(-1)).toThrow(RangeError);
    expect(() => makeWorld(1.5)).toThrow(RangeError);
  });
});
