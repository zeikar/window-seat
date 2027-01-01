import { InstancedMesh, type BufferAttribute } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { BIRDS } from '../config';
import { DUSK, NIGHT, SUMMER_DAY } from '../palette';
import { birdState, placeBird, sightingsOf, type Sighting, type SightingKind } from '../world/birds';
import { getBakedTextures } from './bake';
import { Birds, MAX_BIRD_INDICES, MAX_BIRD_VERTICES } from './birds';
import { birdShapes } from './birdShapes';
import { createChunkKit, type ChunkKit } from './ChunkBuilder';
import { applyPalette, createLook, type Look } from './toon';

// The birds' drawing (#198): one mesh for all in view, in a material that is there. Where they are is
// src/world/birds.test.ts's.

const SEED = 7;
const textures = getBakedTextures();
let look: Look;
let kit: ChunkKit;
beforeAll(() => {
  look = createLook(SUMMER_DAY);
  kit = createChunkKit(look, textures, SEED);
});
const birds = (density = 1): Birds => new Birds({ look, kit }, SEED, density);
const meshOf = (b: Birds): InstancedMesh => b.object.getObjectByName('birds')!.children.find((c) => c instanceof InstancedMesh) as InstancedMesh;
const first = (kind: SightingKind): Sighting => {
  for (let c = 1; c < 100; c++) for (const s of sightingsOf(SEED, c)) if (s.kind === kind) return s;
  throw new Error(`no ${kind}`);
};

describe('the birds’ shapes', () => {
  it('are a few dozen faces each, their normals of length one, forward along +x and as wide one side as the other', () => {
    for (const [name, of] of Object.entries(birdShapes())) {
      for (const s of [of].flat()) {
        expect(s.index.length / 3, name).toBeLessThan(200);
        expect(Math.max(...s.index)).toBe(s.span.length - 1);
        for (let i = 0; i < s.span.length; i++) expect(Math.hypot(s.normal[i * 3]!, s.normal[i * 3 + 1]!, s.normal[i * 3 + 2]!), name).toBeCloseTo(1, 1);
        const z = Array.from(s.span.keys(), (i) => s.position[i * 3 + 2]!);
        // But for a perched crow that looks round.
        if (name !== 'crow') expect(Math.max(...z)).toBeCloseTo(-Math.min(...z), 2);
        expect(Math.max(...s.span)).toBeCloseTo(-Math.min(...s.span), 6);
      }
    }
  });

  it('sit, the crows, upright on their feet, as long as a crow, their bill level and their tail below the wire', () => {
    for (const s of birdShapes().crow) {
      const points = Array.from(s.span.keys(), (i) => [s.position[i * 3]!, s.position[i * 3 + 1]!] as const);
      const low = points.reduce((a, b) => (b[1] < a[1] ? b : a));
      const high = points.reduce((a, b) => (b[1] > a[1] ? b : a));
      const length = Math.hypot(high[0] - low[0], high[1] - low[1]) * BIRDS.size.crow;
      expect(length).toBeGreaterThan(0.42);
      expect(length).toBeLessThan(0.56);
      expect(low[1]).toBeLessThan(-0.08);
      expect((Math.atan2(high[1] - low[1], high[0] - low[0]) * 180) / Math.PI).toBeGreaterThan(58);
    }
  });

  it('have the faces of a closed body turned outwards', () => {
    // The body's rings come before any wing: a tube about x, so its faces' own normals agree with their points'.
    for (const s of [birdShapes().flying, birdShapes().kite[0]!, birdShapes().swallow[0]!, birdShapes().egret[0]!]) {
      let out = 0;
      for (let t = 0; t < s.index.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((i) => s.index[t + i]! * 3) as [number, number, number];
        const at = (k: number, i: number): number => s.position[k + i]!;
        const u = [0, 1, 2].map((i) => at(b, i) - at(a, i));
        const v = [0, 1, 2].map((i) => at(c, i) - at(a, i));
        const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
        const size = Math.hypot(...n);
        const agrees = n.reduce((sum, x, i) => sum + x * (s.normal[a + i]! + s.normal[b + i]! + s.normal[c + i]!), 0);
        if (size > 1e-9 && agrees < 0) out++;
      }
      // But for one or two in the bends of an egret's neck.
      expect(out / (s.index.length / 3)).toBeLessThan(0.04);
    }
  });
});

describe('Birds', () => {
  it('draw in one mesh while any is in view and in none else, in the pole fittings’ own material', () => {
    const b = birds();
    const mesh = meshOf(b);
    expect(mesh.material).toBe(kit.fittingMaterial);
    expect(mesh.count).toBe(1);
    const s = first('egrets');
    b.update(s.at, 10);
    expect(mesh.visible).toBe(true);
    expect(mesh.geometry.drawRange.count).toBe(b.drawn.triangles * 3);
    expect(b.drawn.triangles).toBeGreaterThan(100);
    // They stand on the ground where the world has them, before the train.
    mesh.geometry.computeBoundingBox();
    const y = Array.from({ length: b.drawn.vertices }, (_, i) => mesh.geometry.getAttribute('position').getY(i));
    expect(Math.min(...y)).toBeCloseTo(0, 2);
    expect(Math.max(...y)).toBeLessThan(1.3);
    b.update(s.at + 200, 10);
    expect(mesh.visible).toBe(false);
    b.dispose();
  });

  it('come and go with the hour and the rain only out of sight', () => {
    const b = birds();
    const s = first('kite');
    b.update(s.at, 0);
    expect(b.drawn.triangles).toBeGreaterThan(0);
    applyPalette(look, NIGHT);
    b.update(s.at + 5, 1);
    expect(b.drawn.triangles).toBeGreaterThan(0);
    b.update(s.at + 250, 12);
    b.update(s.at, 24);
    expect(b.drawn.triangles).toBe(0);
    applyPalette(look, DUSK);
    const h = first('homing');
    const flock = birds();
    let most = 0;
    for (let time = 0; time < 80; time += 1) {
      flock.update(h.at, time);
      most = Math.max(most, flock.drawn.triangles);
    }
    expect(most).toBeGreaterThan(300);
    applyPalette(look, SUMMER_DAY);
    const wet = birds();
    wet.rain = 1;
    wet.update(s.at, 0);
    expect(wet.drawn.triangles).toBe(0);
  });

  it('come and go with the season in sight, as all of it does, and only those it has not (#365)', () => {
    const [b, s, kite] = [birds(), first('egrets'), first('kite')];
    b.update(s.at, 10);
    expect(b.drawn.triangles).toBeGreaterThan(0);
    look.season = 'winter';
    b.update(s.at, 10.1);
    expect(b.drawn.triangles).toBe(0);
    b.update(kite.at, 0);
    expect(b.drawn.triangles).toBeGreaterThan(0);
    b.update(s.at, 10.2);
    look.season = 'spring';
    b.update(s.at, 10.3);
    expect(b.drawn.triangles).toBeGreaterThan(0);
    look.season = 'summer';
    b.dispose();
  });

  it('beat their wings, and under reduced motion hold them out', () => {
    // Over a second or so, how the first crow's highest and lowest points come apart and together: its wings' tips.
    applyPalette(look, DUSK);
    const s = first('homing');
    // When they are over the middle of their way.
    const start = Array.from({ length: 60 }, (_, t) => t).find((t) => Math.abs(placeBird(s, s.birds[0]!, t, true, birdState()).x - s.at) < 12)!;
    const spread = (still: boolean): number => {
      const b = birds();
      b.still = still;
      const p = meshOf(b).geometry.getAttribute('position');
      const heights: number[] = [];
      for (let i = 0; i < 40; i++) {
        b.update(s.at, start + i / 31);
        const n = birdShapes().flying.span.length;
        const ys = Array.from({ length: n }, (_, k) => p.getY(k));
        heights.push(Math.max(...ys) - Math.min(...ys));
      }
      return Math.max(...heights) - Math.min(...heights);
    };
    expect(start).toBeDefined();
    expect(spread(false)).toBeGreaterThan(5 * spread(true));
    applyPalette(look, SUMMER_DAY);
  });

  it('hold any that meet, within the buffers, and allocate no geometry or attribute on the way', () => {
    const b = birds();
    const mesh = meshOf(b);
    const { geometry } = mesh;
    const position = geometry.getAttribute('position') as BufferAttribute;
    const range = (): unknown => position.updateRanges[0];
    let most = 0;
    let vertices = 0;
    let kept: unknown;
    for (const hour of [SUMMER_DAY, DUSK]) {
      applyPalette(look, hour);
      for (let d = 0; d < 60 * BIRDS.cellM; d += 23) {
        b.update(d, d / 16.7);
        most = Math.max(most, b.drawn.triangles);
        vertices = Math.max(vertices, b.drawn.vertices);
        if (mesh.visible) kept ??= range();
        if (mesh.visible) expect(range()).toBe(kept);
        // As the renderer does with them.
        position.clearUpdateRanges();
      }
    }
    expect(mesh.geometry).toBe(geometry);
    expect(most).toBeGreaterThan(500);
    expect(vertices).toBeLessThan(0.8 * MAX_BIRD_VERTICES);
    expect(most * 3).toBeLessThan(0.8 * MAX_BIRD_INDICES);
    applyPalette(look, SUMMER_DAY);
  });
});
