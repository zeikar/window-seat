import {
  type BufferAttribute,
  type BufferGeometry,
  ClampToEdgeWrapping,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  type Object3D,
  RepeatWrapping,
  type ShaderMaterial,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { MAX_TREE_PARTS, TRAVEL_SCREEN_X } from '../config';
import { ACTIVE_PALETTE, FOREST, VILLAGE } from '../palette';
import { segmentStretches } from '../world/biomes';
import { generateChunk } from '../world/generate';
import { HOUSE_TYPES, MAX_HOUSES_PER_TYPE, MAX_VILLAGE_VENDING_PER_KIND, VILLAGE_VENDING_KINDS } from '../world/villages';
import {
  bakeCount,
  getBakedTextures,
  KAWARA_ATLAS_HEIGHT,
  KAWARA_ATLAS_WIDTH,
  KAWARA_BANDS,
  KAWARA_COLUMNS,
  kawaraBandV,
  paintImages,
  paintKawara,
  type Raster,
} from './bake';
import type { MiddleSlot } from './ChunkBuilder';
import { forestLayer, skirtGeometry, solidDraws, solidGeometry } from './forests';
import { GROUND_COVER_DRAW, MIDDLE_LAYERS } from './layers';
import { createLook } from './toon';
import { houseGeometry, vendingGeometry, villageLayer } from './villages';
import { PART_KIND, treeParts } from './vegetation/treeForms';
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
const TREE_POOLS = ['parts', 'skirts'] as const;

const instanced = (object: Object3D, name: string): InstancedMesh =>
  object.getObjectByName(name) as InstancedMesh;

describe('the kawara atlas', () => {
  it('is painted once, at startup, with the other textures, and tiles its bands down the atlas', () => {
    const before = bakeCount();
    const world = new World(look, textures, { seed: 7 });
    world.prime(villageCore(7));
    for (let d = 0; d < 6000; d += 37) world.update(d);
    expect(bakeCount()).toBe(before);
    expect(bakeCount()).toBeLessThanOrEqual(1);
    expect(getBakedTextures().kawara).toBe(textures.kawara);
    // Every village and forest mesh samples the one baked atlas.
    const maps = new Set<unknown>();
    world.object.traverse((o) => {
      if (o instanceof InstancedMesh && /^(houses|vending|trees)-[a-z]+$/.test(o.name)) maps.add((o.material as ShaderMaterial).uniforms.uMap?.value);
    });
    expect([...maps]).toEqual([textures.kawara]);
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
    const [wall0, wall1] = KAWARA_BANDS.wallLower;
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
  it('build each house type with walls, a kawara roof above them and a ridge, its front along +z', () => {
    for (const type of HOUSE_TYPES) {
      const g = houseGeometry(type);
      g.computeBoundingBox();
      const box = g.boundingBox!;
      expect(box.min.y).toBeGreaterThanOrEqual(0);
      expect(box.max.y).toBeGreaterThan(4);
      // Wider along x (its front) than deep.
      expect(box.max.x - box.min.x).toBeGreaterThan(box.max.z - box.min.z);
      const uv = g.getAttribute('uv') as BufferAttribute;
      const [r0, r1] = kawaraBandV('roof');
      let roofTop = 0;
      const pos = g.getAttribute('position') as BufferAttribute;
      const nor = g.getAttribute('normal') as BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        if (uv.getY(i) >= r0 && uv.getY(i) <= r1 && nor.getY(i) > 0.3) roofTop = Math.max(roofTop, pos.getY(i));
      }
      // The tiles reach the top of the house.
      expect(roofTop).toBeGreaterThan(box.max.y - 0.5);
      g.dispose();
    }
  });

  it('build fictional vending machines and trees on the atlas', () => {
    for (const kind of VILLAGE_VENDING_KINDS) {
      const g = vendingGeometry(kind);
      g.computeBoundingBox();
      expect(g.boundingBox!.max.y).toBeCloseTo(1.83, 5);
      // The front's u runs along −x, so in the world's mirror image (TRAVEL_SCREEN_X) it reads
      // the right way round: u grows towards frame right.
      const pos = g.getAttribute('position');
      const nor = g.getAttribute('normal');
      const uv = g.getAttribute('uv');
      let front = 0;
      for (let i = 0; i < pos.count; i++) {
        if (nor.getZ(i) < 0.99) continue;
        const screenX = TRAVEL_SCREEN_X * pos.getX(i);
        expect(uv.getX(i)).toBe(screenX > 0 ? 1 : 0);
        front++;
      }
      expect(front).toBeGreaterThanOrEqual(4);
      g.dispose();
    }
    // A solid tree's two shapes: flat, facing the line, no larger than the part they stand for.
    for (const g of [solidGeometry(), skirtGeometry()]) {
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect([min.z, max.z]).toEqual([0, 0]);
      expect(Math.max(-min.x, -min.y, max.x, max.y)).toBeLessThanOrEqual(1);
      const p = g.getAttribute('position');
      for (let i = 0; i < g.index!.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(p, g.index!.getX(i + k)));
        expect(b!.sub(a!).cross(c!.sub(a!)).z).toBeGreaterThan(0);
      }
      g.dispose();
    }
    // Their colours are the palette's: two schemes, plain product colours, no brand.
    expect(VILLAGE.vendingBody).toHaveLength(2);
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
    const m = new Matrix4();
    for (const seed of [7, 2024, 31337]) {
      const world = new World(look, textures, { seed });
      for (let k = 1; k < 5; k++) {
        const village = segmentStretches(seed, k).find((s) => s.biome === 'village');
        if (!village) continue;
        world.prime((village.start + village.end) / 2);
        world.object.updateMatrixWorld(true);
        for (const { index, object } of middleLayers(world, 'villages')) {
          for (const kind of VILLAGE_VENDING_KINDS) {
            const mesh = instanced(object, `vending-${kind}`);
            const list = generateChunk(seed, index).middle.vendingMachines.filter((v) => v.kind === kind);
            const pos = mesh.geometry.getAttribute('position');
            const nor = mesh.geometry.getAttribute('normal');
            const uv = mesh.geometry.getAttribute('uv');
            list.forEach((v, i) => {
              turns.add(v.rotation);
              mesh.getMatrixAt(i, m);
              m.premultiply(mesh.matrixWorld);
              // Out of the front as the screen has it: x mirrored by World.object's scale.
              const out = new Vector3(TRAVEL_SCREEN_X * Math.sin(v.rotation), 0, Math.cos(v.rotation));
              // To someone standing before it, looking at it, right is up × out.
              const right = new Vector3(0, 1, 0).cross(out);
              const centre = new Vector3().setFromMatrixPosition(m);
              for (let c = 0; c < pos.count; c++) {
                if (nor.getZ(c) < 0.99) continue;
                const p = new Vector3().fromBufferAttribute(pos, c).applyMatrix4(m).sub(centre);
                expect(p.dot(out)).toBeGreaterThan(0);
                expect(uv.getX(c), `turned ${v.rotation}`).toBe(p.dot(right) > 0 ? 1 : 0);
              }
            });
          }
        }
      }
      world.dispose();
    }
    expect([...turns].sort((a, b) => a - b)).toEqual([-Math.PI / 2, 0, Math.PI / 2, Math.PI]);
  });

  it('size each pool from the most a chunk holds, one instanced mesh per house type and vending scheme, and two for a chunk’s trees', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(villageCore(7));
    const villages = middleLayers(world, 'villages');
    const forests = middleLayers(world, 'forests');
    expect(villages.length).toBe(world.middle.slots.filter((s) => s.group.visible).length);
    for (const { object } of villages) {
      for (const t of HOUSE_TYPES) expect(instanced(object, `houses-${t}`).instanceMatrix.count).toBe(MAX_HOUSES_PER_TYPE);
      for (const k of VILLAGE_VENDING_KINDS) expect(instanced(object, `vending-${k}`).instanceMatrix.count).toBe(MAX_VILLAGE_VENDING_PER_KIND);
      expect(object.children.filter((o) => o instanceof InstancedMesh && /^houses-[a-z]+$/.test(o.name))).toHaveLength(HOUSE_TYPES.length);
    }
    for (const { object } of forests) {
      for (const k of TREE_POOLS) expect(instanced(object, `trees-${k}`).instanceMatrix.count).toBe(MAX_TREE_PARTS);
      expect(object.children.filter((o) => o instanceof InstancedMesh)).toHaveLength(TREE_POOLS.length);
    }
    world.dispose();
  });

  it('build every house, vending machine, tree and forest floor of a chunk where the description puts it, turned as it says', () => {
    for (const seed of [7, 2024]) {
      const world = new World(look, textures, { seed });
      world.prime(villageCore(seed));
      let houses = 0;
      let trees = 0;
      const m = new Matrix4();
      const at = new Vector3();
      for (const { index, object } of middleLayers(world, 'villages')) {
        const chunk = generateChunk(seed, index);
        for (const t of HOUSE_TYPES) {
          const list = chunk.middle.houses.filter((h) => h.type === t);
          const mesh = instanced(object, `houses-${t}`);
          expect(mesh.count).toBe(list.length);
          list.forEach((h, i) => {
            mesh.getMatrixAt(i, m);
            at.setFromMatrixPosition(m);
            expect(at.x).toBeCloseTo(h.x, 3);
            expect(at.z).toBeCloseTo(-h.lateral, 3);
            // Its front, the geometry's +z, towards the road it is turned to.
            const f = new Vector3(0, 0, 1).transformDirection(m);
            expect(f.x).toBeCloseTo(Math.sin(h.rotation), 5);
            expect(f.z).toBeCloseTo(Math.cos(h.rotation), 5);
            houses++;
          });
        }
        for (const k of VILLAGE_VENDING_KINDS) {
          expect(instanced(object, `vending-${k}`).count).toBe(chunk.middle.vendingMachines.filter((v) => v.kind === k).length);
        }
      }
      for (const { index, object } of middleLayers(world, 'forests')) {
        const chunk = generateChunk(seed, index);
        // Low's solid trees: every part a solid tree draws, where its form puts it.
        const places: Record<(typeof TREE_POOLS)[number], number[][]> = { parts: [], skirts: [] };
        for (const t of [...chunk.middle.trees].sort((a, b) => a.lateral - b.lateral)) {
          treeParts(t, chunk.seed, chunk.start, (p) => {
            if (solidDraws(p)) places[p.kind === PART_KIND.conifer ? 'skirts' : 'parts'].push([p.x, p.y, p.z]);
          });
        }
        for (const k of TREE_POOLS) {
          const mesh = instanced(object, `trees-${k}`);
          expect(mesh.count, k).toBe(places[k].length);
          const off = places[k].map((p, i) => {
            mesh.getMatrixAt(i, m);
            return at.setFromMatrixPosition(m).distanceTo(new Vector3().fromArray(p));
          });
          expect(Math.max(0, ...off), k).toBeLessThan(1e-3);
          trees += mesh.count;
        }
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
          if (o.count > 0) {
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
    expect(used).toBeGreaterThan(3);
    expect(empty).toBeGreaterThan(0);
    world.dispose();
  });

  it('outline every house type and vending scheme with an inverted hull sharing its instances', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(villageCore(7));
    const { object } = middleLayers(world, 'villages')[0]!;
    for (const name of [...HOUSE_TYPES.map((t) => `houses-${t}`), ...VILLAGE_VENDING_KINDS.map((k) => `vending-${k}`)]) {
      const mesh = instanced(object, name);
      const outline = object.children.find((o) => o !== mesh && o instanceof InstancedMesh && o.geometry === mesh.geometry) as InstancedMesh;
      expect(outline).toBeDefined();
      expect(outline.instanceMatrix).toBe(mesh.instanceMatrix);
      expect((outline.material as ShaderMaterial).name).toBe('surface-outline');
    }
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
        if (!(o instanceof Mesh)) return;
        meshes++;
        geometries.add(o.geometry);
        materials.add(o.material as Material);
      });
      return { geometries, materials, meshes };
    };
    const before = collect();
    let villageInstances = 0;
    let treeInstances = 0;
    for (let d = 0; d < 12_000; d += 9) {
      world.update(d);
      if (d % 900 !== 0) continue;
      for (const { object } of middleLayers(world, 'villages')) for (const t of HOUSE_TYPES) villageInstances += instanced(object, `houses-${t}`).count;
      for (const { object } of middleLayers(world, 'forests')) for (const k of TREE_POOLS) treeInstances += instanced(object, `trees-${k}`).count;
    }
    const after = collect();
    expect(after.meshes).toBe(before.meshes);
    expect([...after.geometries]).toEqual([...before.geometries]);
    expect([...after.materials]).toEqual([...before.materials]);
    // The ride passed villages and forests on the way.
    expect(villageInstances).toBeGreaterThan(20);
    expect(treeInstances).toBeGreaterThan(200);
    world.dispose();
  });

  it('have no per-frame work, and keep the shared material ready from the first frame', () => {
    const world = new World(look, textures, { seed: 7 });
    // The opening's paddies: no village in view.
    world.prime(500);
    for (const slot of world.middle.slots) {
      for (const layer of slot.layers) expect(layer.update).toBeUndefined();
    }
    // There are no houses here, but the first house mesh is still drawn (with no instances),
    // so the atlas and its shader are ready before the first village.
    const layers = middleLayers(world, 'villages');
    expect(layers.length).toBeGreaterThan(0);
    for (const { object } of layers) {
      const primer = instanced(object, `houses-${HOUSE_TYPES[0]}`);
      expect(primer.count).toBe(0);
      expect(primer.visible).toBe(true);
      expect(primer.frustumCulled).toBe(false);
      expect(instanced(object, `houses-${HOUSE_TYPES[1]}`).visible).toBe(false);
    }
    world.dispose();
  });
});
