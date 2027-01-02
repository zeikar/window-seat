import {
  type BufferAttribute,
  type BufferGeometry,
  ClampToEdgeWrapping,
  InstancedMesh,
  type Material,
  Mesh,
  type Object3D,
  Points,
  RepeatWrapping,
  type ShaderMaterial,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { FALLING, MAX_TREE_CARDS, NEAR_GROUND_OUTER, TRAVEL_SCREEN_X, TREE_CARDS, VILLAGE_VENDING_HEIGHT_M, VILLAGE_VENDING_WIDTH_M } from '../config';
import { ACTIVE_PALETTE, FOREST, VILLAGE } from '../palette';
import { segmentStretches } from '../world/biomes';
import { generateChunk } from '../world/generate';
import { MAX_VILLAGE_VENDING, VILLAGE_VENDING_KINDS } from '../world/villages';
import { MAX_WAYSIDE_HALF } from '../world/wayside';
import {
  bakeCount,
  getBakedTextures,
  KAWARA_ATLAS_HEIGHT,
  KAWARA_ATLAS_WIDTH,
  KAWARA_BANDS,
  kawaraBandV,
  paintImages,
  paintKawara,
  type Raster,
} from './bake';
import type { MiddleSlot } from './ChunkBuilder';
import { CARD_STEPS, depthStep } from './depthSteps';
import { forestLayer, treePainter } from './forests';
import { MACHINE_CELLS } from './fronts/machineMesh';
import { KAWARA_COLUMNS } from './houseAtlas';
import { GROUND_COVER_DRAW, MIDDLE_LAYERS } from './layers';
import { frontCell } from './stationAtlas';
import { PRESETS } from './quality';
import { PLINTH_M } from './stationMesh';
import { lampOnAt } from './surface';
import { createLook } from './toon';
import { createHouseGeometry, fillHouses, MAX_HOUSE_TRIANGLES, MAX_HOUSE_VERTICES, VENDING_MAKES, vendingGeometry, vendingMoment, villageLayer } from './villages';
import { World } from './World';

const look = createLook(ACTIVE_PALETTE);
const textures = getBakedTextures();

/** Mean sRGB luma of a raster's rows [r0, r1). */
function luma(r: Raster, r0: number, r1: number): number {
  let sum = 0;
  for (let y = r0; y < r1; y++) {
    for (let x = 0; x < r.width; x++) {
      const i = (y * r.width + x) * 4;
      sum += (r.data[i] ?? 0) * 0.3 + (r.data[i + 1] ?? 0) * 0.59 + (r.data[i + 2] ?? 0) * 0.11;
    }
  }
  return sum / ((r1 - r0) * r.width);
}

/** The first village of a seed past the opening, as a world distance in its core. */
function villageCore(seed: number): number {
  const village = segmentStretches(seed, 1).at(-1)!;
  return (village.start + village.end) / 2;
}

/** The middle slots holding a chunk, with the layer of a kind. */
function middleLayers(world: World, name: string): { slot: MiddleSlot; index: number; object: Object3D }[] {
  const out: { slot: MiddleSlot; index: number; object: Object3D }[] = [];
  world.middle.slots.forEach((slot, i) => {
    const index = world.middle.indexAt(i);
    if (Number.isNaN(index)) return;
    const layer = slot.layers.find((l) => l.object.name === name);
    if (layer) out.push({ slot, index, object: layer.object });
  });
  return out;
}

/** A slot's instanced draws of trees: their masses and trunks, and Low's conifers' skirts. */
const TREE_POOLS = ['flat', 'crowns'] as const;

/** How far apart two places across an atlas are, its two edges the same. */
const apart = (a: number, b: number): number => Math.abs(a - b - Math.round(a - b));

const instanced = (object: Object3D, name: string): InstancedMesh =>
  object.getObjectByName(name) as InstancedMesh;
const housesOf = (object: Object3D): Mesh<BufferGeometry> => object.getObjectByName('houses-body') as Mesh<BufferGeometry>;

describe('the kawara atlas', () => {
  it('is painted once, at startup, with the other textures, and tiles its bands down the atlas', () => {
    const before = bakeCount();
    const world = new World(look, textures, { seed: 7 });
    world.prime(villageCore(7));
    for (let d = 0; d < 6000; d += 37) world.update(d);
    expect(bakeCount()).toBe(before);
    expect(bakeCount()).toBeLessThanOrEqual(1);
    expect(getBakedTextures().kawara).toBe(textures.kawara);
    // Every house samples the one baked atlas, every machine the station's, and every tree the one the GPU paints.
    const maps = { houses: new Set<unknown>(), vending: new Set<unknown>() };
    const trees = new Set<unknown>();
    world.object.traverse((o) => {
      const village = o instanceof Mesh && /^(houses|vending)(?:-(?!outline)[a-z]+)?$/.exec(o.name);
      if (village) maps[village[1] as keyof typeof maps].add(((o as Mesh).material as ShaderMaterial).uniforms.uMap?.value);
      if (o instanceof Mesh && /^trees-[a-z]+$/.test(o.name)) trees.add((o.material as ShaderMaterial).uniforms.uTrees?.value);
    });
    expect([...maps.houses]).toEqual([textures.kawara]);
    expect([...maps.vending]).toEqual([textures.station]);
    expect([...trees]).toEqual([treePainter(look).texture.value]);
    world.dispose();
    // The bands cover the atlas exactly, in order.
    const bands = Object.values(KAWARA_BANDS).sort((a, b) => a[0] - b[0]);
    expect(bands[0]?.[0]).toBe(0);
    for (let i = 1; i < bands.length; i++) expect(bands[i]?.[0]).toBe(bands[i - 1]?.[1]);
    expect(bands.at(-1)?.[1]).toBe(KAWARA_ATLAS_HEIGHT);
    // It repeats across, and is clamped down so no band wraps into another.
    expect(textures.kawara.wrapS).toBe(RepeatWrapping);
    expect(textures.kawara.wrapT).toBe(ClampToEdgeWrapping);
    expect(textures.kawara.image.width).toBe(KAWARA_ATLAS_WIDTH);
  });

  it('paints dark tiles over light walls, the same for a seed', () => {
    const a = paintKawara(11);
    expect(paintKawara(11).data).toEqual(a.data);
    expect(paintImages(11).kawara.data).toEqual(paintKawara(11 + 29).data);
    const [roof0, roof1] = KAWARA_BANDS.roof;
    const [wall0, wall1] = KAWARA_BANDS.wallPlaster;
    const [plaster0, plaster1] = KAWARA_BANDS.plaster;
    expect(luma(a, roof0, roof1)).toBeLessThan(110);
    expect(luma(a, plaster0, plaster1)).toBeGreaterThan(220);
    expect(luma(a, wall0, wall1)).toBeGreaterThan(1.6 * luma(a, roof0, roof1));
    // The roof tiles run on across the atlas's wrap without a seam: the wrap is just another
    // edge between two tile columns.
    const column = a.width / KAWARA_COLUMNS;
    let edges = 0;
    let across = 0;
    for (let y = roof0; y < roof1; y++) {
      for (let k = 1; k <= KAWARA_COLUMNS; k++) {
        const i = (y * a.width + k * column - 1) * 4;
        const j = (y * a.width + ((k * column) % a.width)) * 4;
        const d = Math.abs((a.data[i] ?? 0) - (a.data[j] ?? 0));
        if (k === KAWARA_COLUMNS) across += d;
        else edges += d / (KAWARA_COLUMNS - 1);
      }
    }
    expect(across).toBeLessThanOrEqual(edges * 1.5);
  });

  it('maps every band inside its own rows', () => {
    for (const band of Object.keys(KAWARA_BANDS) as (keyof typeof KAWARA_BANDS)[]) {
      const [r0, r1] = KAWARA_BANDS[band];
      const [v0, v1] = kawaraBandV(band);
      expect(v0).toBeGreaterThan(1 - r1 / KAWARA_ATLAS_HEIGHT);
      expect(v1).toBeLessThan(1 - r0 / KAWARA_ATLAS_HEIGHT);
      expect(v1).toBeGreaterThan(v0);
    }
  });
});

describe('village and forest geometries', () => {
  it('build fictional vending machines and trees on the atlas', () => {
    for (const kind of VILLAGE_VENDING_KINDS) {
      const g = vendingGeometry(kind);
      g.computeBoundingBox();
      expect(g.boundingBox!.max.y).toBeCloseTo(1.83, 5);
      // The front is a platform machine's drawing, in the station's atlas: in the world's mirror image
      // (TRAVEL_SCREEN_X) it reads the right way round, its left at frame left.
      const { u0, u1, v0, v1 } = frontCell(MACHINE_CELLS[VENDING_MAKES[kind]]);
      const pos = g.getAttribute('position');
      const nor = g.getAttribute('normal');
      const uv = g.getAttribute('uv');
      let front = 0;
      for (let i = 0; i < pos.count; i++) {
        if (nor.getZ(i) < 0.99) continue;
        // Under it, its dark plinth.
        if (uv.getX(i) >= 0) {
          expect(pos.getY(i)).toBeLessThan(PLINTH_M + 1e-6);
          continue;
        }
        const screenX = TRAVEL_SCREEN_X * pos.getX(i);
        const u = uv.getX(i) - Math.floor(uv.getX(i));
        // On an edge of the atlas, the whole part of `u` is the lamp's.
        expect(apart(u, u0 + (u1 - u0) * (0.5 + screenX / VILLAGE_VENDING_WIDTH_M))).toBeLessThan(1e-4);
        expect(uv.getY(i)).toBeCloseTo(v0 + ((v1 - v0) * (pos.getY(i) - PLINTH_M)) / (VILLAGE_VENDING_HEIGHT_M - PLINTH_M), 5);
        // Its whole part says which lamp it is (surface.ts, lampU).
        expect(uv.getX(i)).toBeLessThan(-60);
        front++;
      }
      expect(front).toBeGreaterThanOrEqual(4);
      g.dispose();
    }
    // Schemes that differ, their colours the palette's.
    expect(new Set(Object.values(VENDING_MAKES)).size).toBe(VILLAGE_VENDING_KINDS.length);
    for (const list of [VILLAGE.kawara, VILLAGE.plaster, VILLAGE.wood, VILLAGE.glass, VILLAGE.blockWall, FOREST.cedar, FOREST.cedarWarm, FOREST.broadleaf, FOREST.broadleafWarm, FOREST.bamboo, FOREST.bark]) {
      const l = list.map((c) => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11);
      expect([...l].sort((a, b) => a - b)).toEqual(l);
    }
    // Dark tiles, light walls.
    const lumaOf = (c: number) => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11;
    expect(Math.max(...VILLAGE.kawara.map(lumaOf))).toBeLessThan(Math.min(...VILLAGE.plaster.map(lumaOf)) / 1.5);
  });
});

describe('the village and forest layers', () => {
  it('are registered in the middle band, the forest drawing its own and the groves\u2019 floor, the hamlet\u2019s on the band\u2019s ground', () => {
    expect(MIDDLE_LAYERS).toContain(villageLayer);
    expect(MIDDLE_LAYERS).toContain(forestLayer);
    expect(GROUND_COVER_DRAW.hamlet).toBe('grass');
    expect(GROUND_COVER_DRAW.yard).toBe('yard');
    expect(GROUND_COVER_DRAW.garden).toBe('garden');
    expect(GROUND_COVER_DRAW.forest).toBe('none');
    expect(GROUND_COVER_DRAW.grove).toBe('none');
  });

  it('turn each vending machine to its road with its front reading the right way round on screen, at every quarter turn', () => {
    const turns = new Set<number>();
    const shapes = Object.fromEntries(VILLAGE_VENDING_KINDS.map((kind) => [kind, vendingGeometry(kind).getAttribute('position').count]));
    for (const seed of [7, 2024, 31337]) {
      const world = new World(look, textures, { seed });
      for (let k = 1; k < 5; k++) {
        const village = segmentStretches(seed, k).find((s) => s.biome === 'village');
        if (!village) continue;
        world.prime((village.start + village.end) / 2);
        world.object.updateMatrixWorld(true);
        for (const { index, object } of middleLayers(world, 'villages')) {
          const mesh = instanced(object, 'vending');
          const [pos, nor, uv] = (['position', 'normal', 'uv'] as const).map((name) => mesh.geometry.getAttribute(name)) as [BufferAttribute, BufferAttribute, BufferAttribute];
          let at = 0;
          for (const v of generateChunk(seed, index).middle.vendingMachines) {
            const { u0, u1 } = frontCell(MACHINE_CELLS[VENDING_MAKES[v.kind]]);
            turns.add(v.rotation);
            // Out of the front as the screen has it: x mirrored by World.object's scale.
            const out = new Vector3(TRAVEL_SCREEN_X * Math.sin(v.rotation), 0, Math.cos(v.rotation));
            // To someone standing before it, looking at it, right is up × out.
            const right = new Vector3(0, 1, 0).cross(out);
            const centre = new Vector3(v.x, 0, -v.lateral).applyMatrix4(mesh.matrixWorld);
            const shape = shapes[v.kind]!;
            for (let c = at; c < at + shape; c++) {
              if (new Vector3().fromBufferAttribute(nor, c).transformDirection(mesh.matrixWorld).dot(out) < 0.99) continue;
              const p = new Vector3().fromBufferAttribute(pos, c).applyMatrix4(mesh.matrixWorld).sub(centre);
              expect(p.dot(out)).toBeGreaterThan(0);
              // Its plinth has no picture.
              if (uv.getX(c) >= 0) continue;
              const u = uv.getX(c) - Math.floor(uv.getX(c));
              expect(apart(u, u0 + (u1 - u0) * (0.5 + p.dot(right) / VILLAGE_VENDING_WIDTH_M)), `turned ${v.rotation}`).toBeLessThan(1e-3);
              // It comes on when its light on the road does (render/lamps.ts).
              expect(lampOnAt(uv.getX(c))).toBeCloseTo(vendingMoment(v.x, -v.lateral), 6);
            }
            at += shape;
          }
        }
      }
      world.dispose();
    }
    expect([...turns].sort((a, b) => a - b)).toEqual([-Math.PI / 2, 0, Math.PI / 2, Math.PI]);
  });

  it('size each pool from the most a chunk holds: one house mesh and one of vending machines a slot, two for a chunk’s trees and two for what grows wild on its verge', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(villageCore(7));
    const villages = middleLayers(world, 'villages');
    const forests = middleLayers(world, 'forests');
    expect(villages.length).toBe(world.middle.slots.filter((s) => s.group.visible).length);
    for (const { object } of villages) {
      const { geometry } = housesOf(object);
      expect(geometry.getAttribute('position').count).toBe(MAX_HOUSE_VERTICES);
      expect(geometry.index!.count).toBe(MAX_HOUSE_TRIANGLES * 3);
      expect(instanced(object, 'vending').geometry.getAttribute('position').count).toBe(MAX_VILLAGE_VENDING * vendingGeometry('red').getAttribute('position').count);
      expect(object.children.filter((o) => o instanceof Mesh && /^houses-[a-z]+$/.test(o.name)).map((o) => (o as Mesh).geometry)).toEqual([geometry, geometry]);
    }
    for (const { object } of forests) {
      for (const k of TREE_POOLS) expect(instanced(object, `trees-${k}`).instanceMatrix.count).toBe(MAX_TREE_CARDS[k]);
      expect(object.children.filter((o) => o instanceof InstancedMesh)).toHaveLength(TREE_POOLS.length + 3);
      expect(instanced(object, 'falling').instanceMatrix.count).toBe(FALLING.pool);
      for (const half of [0, 1]) expect(instanced(object, `wayside-${half}`).instanceMatrix.count).toBe(MAX_WAYSIDE_HALF);
    }
    world.dispose();
  });

  it('leave the spare brush out of a bright wood on Low, and nothing else of it (#351)', () => {
    const world = new World(look, textures, { seed: 65536 });
    world.prime(12650);
    let spare = 0;
    for (const { index, object } of middleLayers(world, 'forests')) {
      const { near, middle } = generateChunk(65536, index);
      const share = PRESETS.low.trees.banks;
      const late = (t: { readonly rank?: number }): boolean => (t.rank ?? 0) >= share;
      const out = middle.trees.filter((t) => t.card === 'brush' && late(t)).length;
      const rest = [middle.stationTrees, middle.bankPlants].reduce((n, of) => n + of.filter((t) => !late(t)).length, 0);
      const hills = middle.hillTrees.filter((t) => t.rank < PRESETS.low.trees.hill[t.lateral < TREE_CARDS.twoWithinM ? 0 : 1]).length;
      expect(instanced(object, 'trees-flat').count).toBe(near.vergePlants.length + middle.trees.length - out + middle.pines.length + middle.yardPlants.length + middle.fieldPlants.length + rest + hills);
      spare += out;
    }
    expect(spare).toBeGreaterThan(50);
    world.dispose();
  });

  it('build every house, vending machine, tree and forest floor of a chunk where the description puts it, turned as it says', () => {
    for (const seed of [7, 2024]) {
      const world = new World(look, textures, { seed });
      world.prime(villageCore(seed));
      let houses = 0;
      let trees = 0;
      for (const { index, object } of middleLayers(world, 'villages')) {
        const chunk = generateChunk(seed, index);
        // The slot's mesh is what its houses write (render/houseMesh.test.ts: each where it stands).
        const { geometry } = housesOf(object);
        const want = createHouseGeometry();
        const triangles = fillHouses(want.geometry, want.writer, chunk.middle.houses, chunk.middle.greenhouses, chunk.middle.farmThings, chunk.middle.fieldThings, chunk.middle.yardThings);
        expect(housesOf(object).visible).toBe(triangles > 0);
        for (const name of ['position', 'normal', 'uv']) {
          const [got, wanted] = [geometry, want.geometry].map((g) => (g.getAttribute(name) as BufferAttribute).array.slice(0, want.writer.vertices * (name === 'uv' ? 2 : 3)));
          expect(got, name).toEqual(wanted);
        }
        expect(geometry.index!.array.slice(0, triangles * 3)).toEqual(want.geometry.index!.array.slice(0, triangles * 3));
        houses += chunk.middle.houses.length;
        const vending = instanced(object, 'vending');
        const each = vendingGeometry('red').index!.count;
        expect(vending.count).toBe(chunk.middle.vendingMachines.length > 0 ? 1 : 0);
        expect(vending.geometry.drawRange.count).toBe(chunk.middle.vendingMachines.length * each);
      }
      for (const { index, object } of middleLayers(world, 'forests')) {
        const chunk = generateChunk(seed, index);
        // Low's trees: one flat card each, on its foot, the nearest first (Medium's: vegetation/treeCards.test.ts); and of a great tree's leaves the larger clumps, and of a bright wood's spare brush a share.
        const leaves = chunk.middle.stationTrees.filter((t) => (t.rank ?? 0) < PRESETS.low.trees.banks);
        const planted = chunk.middle.trees.filter((t) => t.card !== 'brush' || (t.rank ?? 0) < PRESETS.low.trees.banks);
        // Of the tufts along the walls' feet, too (#350).
        const yards = chunk.middle.yardPlants.filter((t) => (t.rank ?? 0) < PRESETS.low.trees.banks);
        const wanted = [...chunk.near.vergePlants, ...planted, ...leaves, ...yards].sort((a, b) => a.lateral - b.lateral);
        const mesh = instanced(object, 'trees-flat');
        expect(mesh.count).toBe(wanted.length);
        expect(instanced(object, 'trees-crowns').count).toBe(0);
        wanted.forEach((t, i) => {
          const at = mesh.instanceMatrix.array.slice(i * 16, i * 16 + 3);
          expect(Math.abs(at[0]! - t.x)).toBeLessThan(1e-3);
          // Or a hand's breadth farther, where it would stand as deep as another it overlaps (#240).
          const depth = -at[2]!;
          expect(depth - t.lateral).toBeGreaterThan(-1e-3);
          expect(depth - t.lateral).toBeLessThan(0.02 + 60 * depthStep(t.lateral));
          for (let j = i - 1; j >= 0 && t.lateral - wanted[j]!.lateral < 1; j--) {
            const before = wanted[j]!;
            if (Math.abs(before.x - t.x) < before.crown + t.crown) expect(Math.abs(depth + mesh.instanceMatrix.array[j * 16 + 2]!)).toBeGreaterThan(CARD_STEPS * depthStep(t.lateral));
          }
          if (t.card === 'bough' || t.card === 'boughShade') expect(Math.abs(at[1]! - t.ground!)).toBeLessThan(0.06);
          // A bush on a station's rise stands in its turf.
          else if (t.ground !== undefined) expect(Math.abs(at[1]! - t.ground)).toBeLessThan(0.4);
          else expect(at[1]).toBeLessThanOrEqual(0);
        });
        // What grows wild on the verge (#302), Low's share of it, in a pool that casts no shadow, and no card of it as deep as one of the trees' it overlaps.
        const growth = chunk.near.wayside.filter((t) => (t.rank ?? 0) < PRESETS.low.trees.wayside);
        for (const half of [0, 1]) {
          const wild = instanced(object, `wayside-${half}`);
          expect(wild.count).toBe(growth.filter((t) => (t.x < chunk.length / 2 ? 0 : 1) === half).length);
          expect(wild.castShadow).toBe(false);
          for (let i = 0; i < wild.count; i++) {
            const [x, , z, , wide] = wild.instanceMatrix.array.slice(i * 16, i * 16 + 5) as unknown as number[];
            wanted.forEach((t, j) => {
              if (Math.abs(t.x - x!) < t.crown + wide! / 2.12) expect(Math.abs(z! - mesh.instanceMatrix.array[j * 16 + 2]!)).toBeGreaterThan(CARD_STEPS * depthStep(t.lateral));
            });
            expect(-z!).toBeGreaterThan(12);
            // On the verge, or before the mouth of a ditch at the near ground's edge.
            expect(-z!).toBeLessThan(NEAR_GROUND_OUTER);
          }
        }
        trees += chunk.middle.trees.length;
        const floor = object.getObjectByName('forest-ground') as Mesh;
        const floors = chunk.middle.groundStrips.filter((s) => s.cover === 'forest' || s.cover === 'grove').length;
        expect((floor.geometry as BufferGeometry).drawRange.count / 6).toBe(floors);
      }
      expect(houses).toBeGreaterThan(10);
      expect(trees).toBeGreaterThan(100);
      world.dispose();
    }
  });

  it('upload only the instances a chunk uses, and nothing for a pool it leaves empty', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(villageCore(7));
    let used = 0;
    let empty = 0;
    for (const name of ['villages', 'forests']) {
      for (const { object } of middleLayers(world, name)) {
        for (const o of object.children) {
          if (!(o instanceof InstancedMesh) || (o.material as ShaderMaterial).name === 'surface-outline') continue;
          const matrices = o.instanceMatrix;
          if (o.name.startsWith('houses-') || o.name === 'vending') {
            // One instance where its geometry says: its matrix never changes, so it is never sent again.
            expect(matrices.version, o.name).toBe(0);
          } else if (o.count > 0) {
            expect(matrices.updateRanges, o.name).toEqual([{ start: 0, count: o.count * 16 }]);
            used++;
          } else {
            // Never flagged: no upload for a pool the chunk leaves empty.
            expect(matrices.version, o.name).toBe(0);
            empty++;
          }
        }
      }
    }
    // The houses' vertices and index likewise, and the vending machines'.
    let filled = 0;
    let machines = 0;
    for (const { index, object } of middleLayers(world, 'villages')) {
      const { geometry } = housesOf(object);
      const { houses, greenhouses, farmThings, fieldThings, yardThings, vendingMachines } = generateChunk(7, index).middle;
      const vending = instanced(object, 'vending').geometry;
      const corners = vendingMachines.length * vendingGeometry('red').index!.count;
      expect(vending.index!.updateRanges).toEqual(corners > 0 ? [{ start: 0, count: corners }] : []);
      if (corners > 0) machines++;
      if (houses.length === 0) continue;
      const want = createHouseGeometry();
      const triangles = fillHouses(want.geometry, want.writer, houses, greenhouses, farmThings, fieldThings, yardThings);
      expect((geometry.getAttribute('position') as BufferAttribute).updateRanges).toEqual([{ start: 0, count: want.writer.vertices * 3 }]);
      expect(geometry.index!.updateRanges).toEqual([{ start: 0, count: triangles * 3 }]);
      filled++;
    }
    expect(filled).toBeGreaterThan(0);
    expect(machines).toBeGreaterThan(0);
    expect(used).toBeGreaterThan(3);
    expect(empty).toBeGreaterThan(0);
    world.dispose();
  });

  it('outline the houses with an inverted hull on their own geometry, and the vending machines with another on theirs', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(villageCore(7));
    const { object } = middleLayers(world, 'villages')[0]!;
    const hull = object.getObjectByName('houses-body-outline') as Mesh;
    expect(hull.geometry).toBe(housesOf(object).geometry);
    expect((hull.material as ShaderMaterial).name).toBe('surface-outline');
    const outline = object.getObjectByName('vending-outline') as Mesh;
    expect(outline.geometry).toBe(instanced(object, 'vending').geometry);
    expect((outline.material as ShaderMaterial).name).toBe('surface-outline');
    world.dispose();
  });

  it('recycle their pools: chunk churn through villages and forests adds no geometry, material or mesh', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(0);
    const collect = () => {
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      let meshes = 0;
      world.object.traverse((o) => {
        // A geometry a mesh may turn to is held by a keeper from the first frame on (a crossing's cars, render/crossings.ts).
        if (o instanceof Points) geometries.add(o.geometry);
        if (!(o instanceof Mesh)) return;
        meshes++;
        geometries.add(o.geometry);
        materials.add(o.material as Material);
      });
      return { geometries, materials, meshes };
    };
    const before = collect();
    let villages = 0;
    let treeInstances = 0;
    for (let d = 0; d < 12_000; d += 9) {
      world.update(d);
      if (d % 900 !== 0) continue;
      for (const { object } of middleLayers(world, 'villages')) if (housesOf(object).visible) villages++;
      for (const { object } of middleLayers(world, 'forests')) for (const k of TREE_POOLS) treeInstances += instanced(object, `trees-${k}`).count;
    }
    const after = collect();
    expect(after.meshes).toBe(before.meshes);
    expect(after.geometries.size).toBe(before.geometries.size);
    expect([...after.geometries].filter((g) => !before.geometries.has(g))).toEqual([]);
    expect([...after.materials]).toEqual([...before.materials]);
    // The ride passed villages and forests on the way.
    expect(villages).toBeGreaterThan(5);
    expect(treeInstances).toBeGreaterThan(200);
    world.dispose();
  });

  it('have no per-frame work, and keep the materials ready from the first frame', () => {
    const world = new World(look, textures, { seed: 7 });
    // The opening's paddies: no village in view.
    world.prime(500);
    for (const slot of world.middle.slots) {
      // But a lighthouse's lamp, which turns (render/lamps.ts).
      for (const layer of slot.layers) if (layer.object.name !== 'lamps') expect(layer.update, layer.object.name).toBeUndefined();
    }
    // There are no machines here, but their mesh is still drawn (with no instances),
    // so the atlas and its shader are ready before the first village.
    const layers = middleLayers(world, 'villages');
    expect(layers.length).toBeGreaterThan(0);
    for (const { object, index } of layers) {
      const { houses, greenhouses, farmThings, fieldThings, yardThings } = generateChunk(7, index).middle;
      const primer = instanced(object, 'vending');
      expect(primer.count).toBe(0);
      expect(primer.visible).toBe(true);
      expect(primer.frustumCulled).toBe(false);
      expect(object.getObjectByName('vending-outline')!.visible).toBe(false);
      // Drawn exactly where a farm, a field or a yard has something of its own to draw.
      expect(housesOf(object).visible).toBe(true);
      expect(housesOf(object).count > 0).toBe(houses.length + greenhouses.length + farmThings.length + fieldThings.length + yardThings.length > 0);
      // And the houses' buffers are in every frame's scene, so none is made mid-ride.
      for (const { geometry } of [housesOf(object), primer]) expect(object.children.some((o) => o instanceof Points && o.geometry === geometry && o.visible && !o.frustumCulled)).toBe(true);
    }
    world.dispose();
  });

  it('keep every slot’s walls and hedges in the scene from the first frame, though none is drawn there, so none is uploaded mid-ride (#127)', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(500);
    const groups = middleLayers(world, 'hamlet-edges').map((layer) => layer.object);
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      const edges = instanced(group, 'hamlet-boundaries');
      expect(group.children.some((o) => o instanceof Points && o.geometry === edges.geometry && o.visible && !o.frustumCulled)).toBe(true);
    }
    world.dispose();
  });
});
