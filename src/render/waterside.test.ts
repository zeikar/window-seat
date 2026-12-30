import { BufferAttribute, Group, type Intersection, Mesh, type Object3D, PerspectiveCamera, Raycaster, type ShaderMaterial, Vector2, Vector3, type Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BEACH_WIDTH_M,
  CAMERA_FOV_DEG,
  CHUNK_LENGTH,
  COAST_SAMPLE_STEP,
  MIDDLE_BAND_MAX,
  SEA_LIFT_M,
  SEA_OUTER_M,
  WAVES,
} from '../config';
import { ACTIVE_PALETTE } from '../palette';
import { segmentStretches, stretchCore, type BiomeStretch } from '../world/biomes';
import { openSea } from '../world/coast';
import { generateChunk } from '../world/generate';
import { nextFeature, type LineFeature } from '../world/line';
import { generateRivers, RIVER_ROWS, riverValley, VALLEY_KNOTS, VALLEY_ROWS } from '../world/river';
import { getBakedTextures } from './bake';
import { bridgeLayer } from './bridgeLayer';
import { Carriage } from './Carriage';
import { FAR_CHUNK_LENGTH, type FarSlot, type MiddleSlot, type NearSlot } from './ChunkBuilder';
import { coastLayer, seaLayer } from './coastLayer';
import { FAR_LAYERS, MIDDLE_LAYERS, NEAR_LAYERS } from './layers';
import { riverFarLayer, riverLayer, WATER_COLUMNS } from './riverLayer';
import { createLook } from './toon';
import { World } from './World';

// River valleys, bridges and the coast as the world builds them: the embankment ending at a
// bridge, the valley and the sea joining across chunk and band edges, and the view from the
// seat: water below the window on a bridge, the sea meeting the sky on the coast.

const look = createLook(ACTIVE_PALETTE);
const textures = getBakedTextures();
type Bridge = LineFeature & { kind: 'bridge' };

const firstBridge = (seed: number): Bridge => nextFeature(seed, 'bridge', 0) as Bridge;
function firstCoast(seed: number): BiomeStretch {
  for (let k = 0; ; k++) for (const s of segmentStretches(seed, k)) if (s.biome === 'coast') return s;
}
/** Where the river passes under the line: the middle of its water. */
function riverMiddle(seed: number): number {
  const v = riverValley(seed, firstBridge(seed));
  return (v.channelX0 + v.channelX1) / 2;
}

/** The water's rows in the middle band: out to MIDDLE_BAND_MAX, where the far band's go on. */
const MIDDLE_ROWS = RIVER_ROWS.filter((l) => l <= MIDDLE_BAND_MAX).length;

function positions(mesh: Mesh): Float32Array {
  return (mesh.geometry.getAttribute('position') as BufferAttribute).array as Float32Array;
}

function layerMesh(group: Group, name: string): Mesh {
  const found = group.getObjectByName(name);
  if (!(found instanceof Mesh)) throw new Error(`no mesh ${name}`);
  return found;
}

describe('river valleys, bridges and the coast in the world', () => {
  it('are registered in their bands, one line each', () => {
    expect(NEAR_LAYERS).toContain(bridgeLayer);
    expect(MIDDLE_LAYERS).toContain(riverLayer);
    expect(FAR_LAYERS).toContain(riverFarLayer);
    expect(MIDDLE_LAYERS).toContain(coastLayer);
    expect(FAR_LAYERS).toContain(seaLayer);
  });

  it('ends the near embankment and its grass at the abutments, leaving the valley open below the bridge', () => {
    for (const seed of [7, 31337, 2024]) {
      const bridge = firstBridge(seed);
      const world = new World(look, textures, { seed });
      world.prime((bridge.start + bridge.end) / 2);
      let cut = 0;
      for (const [i, slot] of world.near.slots.entries()) {
        const index = world.near.indexAt(i);
        if (Number.isNaN(index)) continue;
        const start = index * CHUNK_LENGTH;
        const x0 = bridge.start - start;
        const x1 = bridge.end - start;
        const g = (slot as NearSlot).ground.geometry;
        const pos = (g.getAttribute('position') as BufferAttribute).array;
        const triangles = (g.index as BufferAttribute).array;
        for (let t = 0; t < g.drawRange.count; t += 3) {
          const a = triangles[t] ?? 0;
          const b = triangles[t + 1] ?? 0;
          const c = triangles[t + 2] ?? 0;
          if (a === b && b === c) {
            cut++;
            continue;
          }
          const xs = [pos[a * 3] ?? 0, pos[b * 3] ?? 0, pos[c * 3] ?? 0];
          // No drawn triangle reaches into the bridge's extent (to float32 precision).
          const lo = Math.min(...xs);
          const hi = Math.max(...xs);
          expect(hi <= x0 + 1e-3 || lo >= x1 - 1e-3, `seed ${seed}, chunk ${index}: triangle ${lo}–${hi} in ${x0}–${x1}`).toBe(true);
        }
      }
      expect(cut).toBeGreaterThan(0);
      world.dispose();
    }
  });

  it('costs no draw call where there is no water: a range below 0, which the renderer skips, and a bridge that keeps its own', () => {
    const world = new World(look, textures, { seed: 7 });
    let empty = 0;
    // Away from any water, then at a bridge: what was skipped is drawn again.
    const bridge = firstBridge(7);
    for (const at of [500, (bridge.start + bridge.end) / 2]) {
      world.prime(at);
      for (const slot of [...world.middle.slots, ...world.far.slots]) {
        for (const name of ['river-valley', 'river-water', 'far-river-water', 'shore', 'sea', 'sea-wall', 'sea-wall-outline']) {
          const mesh = slot.group.getObjectByName(name) as Mesh | undefined;
          if (!mesh) continue;
          expect(mesh.geometry.drawRange.count, name).not.toBe(0);
          if (mesh.geometry.drawRange.count < 0) empty++;
        }
      }
      for (const slot of world.near.slots) slot.group.getObjectByName('bridge')?.traverse((o) => o instanceof Mesh && expect(o.geometry.drawRange.count, o.name).toBeGreaterThan(0));
    }
    expect(empty).toBeGreaterThan(20);
    const valley = world.middle.slots.map((s) => s.group.getObjectByName('river-valley') as Mesh);
    expect(valley.some((m) => m.geometry.drawRange.count > 0)).toBe(true);
    world.dispose();
  });

  it('builds each valley in every chunk it crosses, its ground and water meeting exactly at chunk edges', () => {
    for (const seed of [7, 31337]) {
      const bridge = firstBridge(seed);
      const world = new World(look, textures, { seed });
      world.prime((bridge.start + bridge.end) / 2);
      // Each chunk writes the whole valley, in world distance, and draws only its own stretch.
      const written: { ground: number[]; water: number[] }[] = [];
      let crossesEdge = false;
      for (const [i, slot] of world.middle.slots.entries()) {
        const index = world.middle.indexAt(i);
        if (Number.isNaN(index)) continue;
        const chunk = generateChunk(seed, index);
        const group = (slot as MiddleSlot).group;
        const ground = layerMesh(group, 'river-valley');
        const water = layerMesh(group, 'river-water');
        // Kept in the render list either way (render/watersideMaterial.ts, setDrawn), drawing only a valley.
        expect(ground.visible && water.visible).toBe(true);
        expect(ground.geometry.drawRange.count > 0).toBe(chunk.middle.rivers.length > 0);
        expect(water.geometry.drawRange.count > 0).toBe(chunk.middle.rivers.length > 0);
        for (const mesh of [ground, water]) {
          const clip = (mesh.material as ShaderMaterial).uniforms.uClip?.value as Vector2;
          expect([clip.x, clip.y]).toEqual([0, CHUNK_LENGTH]);
        }
        if (chunk.middle.rivers.length === 0) continue;
        expect(ground.geometry.drawRange.count).toBe((VALLEY_ROWS - 1) * (VALLEY_KNOTS - 1) * 6);
        const toWorld = (pos: Float32Array, n: number): number[] => {
          const out: number[] = [];
          for (let v = 0; v < n; v++) {
            const x = pos[v * 3] ?? NaN;
            if (x < 0 || x > chunk.length) crossesEdge = true;
            out.push(chunk.start + x, pos[v * 3 + 1] ?? NaN, pos[v * 3 + 2] ?? NaN);
          }
          return out;
        };
        written.push({
          ground: toWorld(positions(ground), VALLEY_ROWS * VALLEY_KNOTS),
          water: toWorld(positions(water), MIDDLE_ROWS * WATER_COLUMNS),
        });
        // The water lies below the datum near the line.
        expect(positions(water)[1]).toBeLessThan(-3);
      }
      // The valley crosses a chunk edge, and every chunk it crosses writes the same polygons,
      // so the halves either side of the edge (each chunk's clip) meet exactly, meander and all.
      expect(written.length).toBeGreaterThan(1);
      expect(crossesEdge).toBe(true);
      const [first, ...rest] = written;
      for (const other of rest) {
        for (const part of ['ground', 'water'] as const) {
          const a = first?.[part] ?? [];
          const b = other[part];
          expect(b).toHaveLength(a.length);
          for (let k = 0; k < a.length; k++) expect(b[k] ?? NaN).toBeCloseTo(a[k] ?? NaN, 3);
        }
      }
      world.dispose();
    }
  });

  it('runs each river on in the far band from MIDDLE_BAND_MAX to the tree line, meeting the water of the middle band', () => {
    for (const seed of [7, 31337]) {
      const bridge = firstBridge(seed);
      const valley = riverValley(seed, bridge);
      const world = new World(look, textures, { seed });
      world.prime((bridge.start + bridge.end) / 2);
      // The middle band's water, its outermost row in world distance.
      let middleEdge: number[] | null = null;
      for (const [i, slot] of world.middle.slots.entries()) {
        const index = world.middle.indexAt(i);
        if (Number.isNaN(index) || generateChunk(seed, index).middle.rivers.length === 0) continue;
        const w = positions(layerMesh((slot as MiddleSlot).group, 'river-water'));
        const v = (MIDDLE_ROWS - 1) * WATER_COLUMNS;
        middleEdge = [index * CHUNK_LENGTH + (w[v * 3] ?? NaN), w[v * 3 + 1] ?? NaN, index * CHUNK_LENGTH + (w[(v + WATER_COLUMNS - 1) * 3] ?? NaN)];
        expect(-(w[v * 3 + 2] ?? NaN)).toBe(MIDDLE_BAND_MAX);
        break;
      }
      expect(middleEdge).not.toBeNull();
      let far = 0;
      for (const [i, slot] of world.far.slots.entries()) {
        const f = world.far.indexAt(i);
        if (Number.isNaN(f)) continue;
        const water = layerMesh((slot as FarSlot).group, 'far-river-water');
        const clip = (water.material as ShaderMaterial).uniforms.uClip?.value as Vector2;
        expect([clip.x, clip.y]).toEqual([0, FAR_CHUNK_LENGTH]);
        const start = f * FAR_CHUNK_LENGTH;
        const valleys = generateRivers(seed, start, start + FAR_CHUNK_LENGTH);
        expect(water.geometry.drawRange.count > 0).toBe(valleys.length > 0);
        const copy = valleys.findIndex((v) => v.id === valley.id);
        if (copy < 0) continue;
        far++;
        const w = positions(water).subarray(copy * (RIVER_ROWS.length - MIDDLE_ROWS + 1) * WATER_COLUMNS * 3);
        // Its first row is the middle band's last, at MIDDLE_BAND_MAX; its last at RIVER_REACH_M.
        expect([start + (w[0] ?? NaN), w[1] ?? NaN, start + (w[(WATER_COLUMNS - 1) * 3] ?? NaN)].map((n, k) => n - (middleEdge?.[k] ?? NaN))).toEqual([
          expect.closeTo(0, 3),
          expect.closeTo(0, 3),
          expect.closeTo(0, 3),
        ]);
        expect(-(w[2] ?? NaN)).toBe(MIDDLE_BAND_MAX);
        const last = (RIVER_ROWS.length - MIDDLE_ROWS) * WATER_COLUMNS;
        expect(-(w[last * 3 + 2] ?? NaN)).toBe(RIVER_ROWS[RIVER_ROWS.length - 1]);
      }
      expect(far).toBeGreaterThan(0);
      world.dispose();
    }
  });

  it('draws the sea wherever the shoreline has it, the middle and far bands meeting along MIDDLE_BAND_MAX', () => {
    const seed = 7;
    const coast = firstCoast(seed);
    const core = stretchCore(coast);
    const world = new World(look, textures, { seed });
    world.prime((core.start + core.end) / 2);
    let farSea = 0;
    for (const [i, slot] of world.far.slots.entries()) {
      const f = world.far.indexAt(i);
      if (Number.isNaN(f)) continue;
      const sea = layerMesh((slot as FarSlot).group, 'sea');
      const pos = positions(sea);
      let any = false;
      for (let s = 0; s * COAST_SAMPLE_STEP <= FAR_CHUNK_LENGTH; s++) {
        const shore = openSea(seed, f * FAR_CHUNK_LENGTH + s * COAST_SAMPLE_STEP);
        if (shore !== null) any = true;
        // Sample s: beach's two edges, then the sea's, from the band's inner edge out to the horizon.
        const lateral = (j: number) => -(pos[(s * 4 + j) * 3 + 2] ?? NaN);
        expect(pos[(s * 4) * 3]).toBe(s * COAST_SAMPLE_STEP);
        expect(pos[(s * 4) * 3 + 1]).toBeCloseTo(SEA_LIFT_M, 6);
        if (shore === null) {
          for (let j = 0; j < 4; j++) expect(lateral(j)).toBe(SEA_OUTER_M);
        } else {
          expect(lateral(2)).toBeCloseTo(Math.min(Math.max(shore, MIDDLE_BAND_MAX), SEA_OUTER_M), 3);
          expect(lateral(3)).toBe(SEA_OUTER_M);
        }
      }
      expect(sea.geometry.drawRange.count > 0).toBe(any);
      if (any) farSea++;
      // Its straight stretches are long pieces, few of them, and they cover all of it between the samples and no more.
      const at = (sea.geometry.index as BufferAttribute).array;
      let drawn = 0;
      for (let k = 0; k < sea.geometry.drawRange.count; k += 3) {
        const [a, b, c] = [at[k]!, at[k + 1]!, at[k + 2]!].map((v) => [pos[v * 3]!, pos[v * 3 + 2]!]) as [number[], number[], number[]];
        const area = Math.abs((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!)) / 2;
        // The white water round a headland's foot lies over it.
        if (Math.max(at[k]!, at[k + 1]!, at[k + 2]!) < (FAR_CHUNK_LENGTH / COAST_SAMPLE_STEP + 1) * 4) drawn += area;
      }
      let whole = 0;
      for (let s = 0; s * COAST_SAMPLE_STEP < FAR_CHUNK_LENGTH; s++) {
        const across = (i: number): number => pos[i * 4 * 3 + 2]! - pos[(i * 4 + 3) * 3 + 2]!;
        whole += ((across(s) + across(s + 1)) / 2) * COAST_SAMPLE_STEP;
      }
      expect(Math.abs(drawn - whole)).toBeLessThanOrEqual(1e-4 * whole + 1);
      expect(sea.geometry.drawRange.count / 3).toBeLessThan(0.5 * 4 * (FAR_CHUNK_LENGTH / COAST_SAMPLE_STEP));
    }
    expect(farSea).toBeGreaterThan(0);
    // In the coast's core the middle band's sea runs out to its outer edge, where the far sea begins.
    let middleSea = 0;
    for (const [i, slot] of world.middle.slots.entries()) {
      const index = world.middle.indexAt(i);
      if (Number.isNaN(index)) continue;
      const shore = layerMesh((slot as MiddleSlot).group, 'shore');
      const chunk = generateChunk(seed, index);
      // Drawn where any of its beach or sea reaches into the band.
      expect(shore.geometry.drawRange.count > 0).toBe(chunk.middle.shore.some((s) => s.shore !== null && s.shore - BEACH_WIDTH_M < MIDDLE_BAND_MAX));
      if (chunk.middle.shore.length === 0) continue;
      const pos = positions(shore);
      chunk.middle.shore.forEach((s, n) => {
        if (s.shore === null) return;
        expect(-(pos[(n * 4 + 3) * 3 + 2] ?? NaN)).toBe(MIDDLE_BAND_MAX);
        middleSea++;
      });
    }
    expect(middleSea).toBeGreaterThan(0);
    world.dispose();
  });

  it('moves the water once a frame without making anything new', () => {
    const world = new World(look, textures, { seed: 7, layers: { middle: [riverLayer], far: [seaLayer] } });
    const bridge = firstBridge(7);
    world.prime(bridge.start);
    const slot = world.middle.slots.find((s) => ((s.group.getObjectByName('river-water') as Mesh | undefined)?.geometry.drawRange.count ?? 0) > 0);
    const material = (slot?.group.getObjectByName('river-water') as Mesh).material as ShaderMaterial;
    const drift = material.uniforms.uWaveDrift?.value as Vector4;
    for (let i = 0; i < 600; i++) world.update(bridge.start, 0.5);
    // The same uniform objects, rewritten in place; each tile's drift wrapped to the tile.
    expect(material.uniforms.uWaveDrift?.value).toBe(drift);
    expect(material.uniforms.uTime?.value).toBeCloseTo(300, 9);
    const { swell, ripple } = WAVES.river.drift;
    [...swell, ...ripple].forEach((speed, i) => {
      const at = drift.getComponent(i);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThan(1);
      expect(Math.abs(Math.sin(Math.PI * (at - speed * 300)))).toBeLessThan(1e-6);
    });
    world.dispose();
  });
});

describe('the view from the seat', () => {
  function view(seed: number, distance: number) {
    const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, 0.1, 8000);
    const carriage = new Carriage(look, textures, camera);
    const world = new World(look, textures, { seed });
    world.prime(distance);
    const scene = new Group();
    scene.add(carriage.object, world.object);
    scene.updateMatrixWorld(true);
    return { camera, carriage, world };
  }

  /** What a ray through a canvas point (fractions from the top left) meets first: the interior, a world mesh, or nothing. */
  function firstHit({ camera, carriage, world }: ReturnType<typeof view>, sx: number, sy: number): string {
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(sx * 2 - 1, 1 - sy * 2), camera);
    ray.far = 8000;
    const hits: Intersection[] = [...ray.intersectObject(carriage.interior, true), ...ray.intersectObject(world.object, true)];
    hits.sort((a, b) => a.distance - b.distance);
    // Raycasting ignores visibility: skip what is hidden, itself or in a slot holding no chunk.
    const shown = (o: Object3D): boolean => {
      for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
      return true;
    };
    const hit = hits.find((h) => shown(h.object));
    if (!hit) return 'sky';
    return carriage.interior.getObjectById(hit.object.id) ? 'interior' : hit.object.name;
  }

  it('looks down on water through the lower part of the window, frozen on a bridge', () => {
    for (const seed of [7, 31337]) {
      const v = view(seed, riverMiddle(seed));
      for (const sx of [0.47, 0.5, 0.53]) {
        // Down the column from the horizon to the bench: the last rays through the window, just
        // above the bench, meet the river below the bridge.
        const seen: string[] = [];
        for (let sy = 0.45; sy < 0.8; sy += 0.005) {
          const what = firstHit(v, sx, sy);
          if (what === 'interior') break;
          seen.push(what);
        }
        expect(seen.length, `seed ${seed}, column ${sx}`).toBeGreaterThan(10);
        expect(seen.slice(-6), `seed ${seed}, column ${sx}: ${seen.join(' ')}`).toEqual(Array(6).fill('river-water'));
      }
      v.world.dispose();
    }
  });

  it('sees the sea meet the sky at the horizon, frozen on the coast', () => {
    const seed = 7;
    const core = stretchCore(firstCoast(seed));
    const v = view(seed, (core.start + core.end) / 2);
    // Where a point far out straight from the window falls on the canvas.
    const horizon = new Vector3(0, 0, -5000).project(v.camera);
    const hy = (1 - horizon.y) / 2;
    // Across the middle of the window, where the coast's core lies even 2.4 km out.
    for (const sx of [0.47, 0.5, 0.53]) {
      // Just above the horizon, nothing of the world: no ridge stands there.
      expect(firstHit(v, sx, hy - 0.004), `column ${sx}`).toBe('sky');
      // Just below it, the far sea; nearer, the middle band's sea, out from the beach.
      expect(firstHit(v, sx, hy + 0.004), `column ${sx}`).toBe('sea');
      expect(firstHit(v, sx, hy + 0.04), `column ${sx}`).toBe('shore');
    }
    v.world.dispose();
  });
});

describe('a valley’s ground (#197)', () => {
  it('has no strip thinner than a hand along the line between its knots: they lie apart, or in one place', () => {
    const world = new World(look, textures, { seed: 7 });
    const bridge = firstBridge(7);
    world.prime((bridge.start + bridge.end) / 2);
    let rows = 0;
    for (const slot of world.middle.slots) {
      const ground = layerMesh((slot as MiddleSlot).group, 'river-valley');
      if (ground.geometry.drawRange.count <= 0) continue;
      const p = positions(ground);
      for (let v = 0; v + 1 < VALLEY_ROWS * VALLEY_KNOTS; v++) {
        if ((v + 1) % VALLEY_KNOTS === 0) {
          rows++;
          continue;
        }
        const wide = p[(v + 1) * 3]! - p[v * 3]!;
        if (wide !== 0) expect(wide).toBeGreaterThan(0.05);
      }
    }
    expect(rows).toBeGreaterThan(20);
    world.dispose();
  });
});
