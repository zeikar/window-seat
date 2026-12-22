import { CustomBlending, type InstancedMesh, OneFactor, OneMinusSrcAlphaFactor, type ShaderMaterial, Vector3, ZeroFactor } from 'three';
import { describe, expect, it } from 'vitest';
import { LEAF_CARDS } from '../../config';
import { LEAVES } from '../../materials';
import { ACTIVE_PALETTE } from '../../palette';
import type { Tree } from '../../world/forests';
import { getBakedTextures } from '../bake';
import { setTreeQuality, treeSettings } from '../forests';
import { QUALITY_PRESET_NAMES, type QualityPreset } from '../quality';
import { createLook, setSurfaceQuality, surfaceRampLevel } from '../surface';
import { World } from '../World';
import { cardGeometry, leafCard, leafNormal, packPart } from './foliage';
import { PART_KIND, partNormal, type TreePart, treeParts } from './treeForms';

const look = createLook(ACTIVE_PALETTE);

const TREE: Tree = { kind: 'broadleaf', x: 40, lateral: 24, height: 9, crown: 3.8, rotation: 0 };
const crownOf = (t: Tree): TreePart[] => {
  const list: TreePart[] = [];
  treeParts(t, 7, 0, (p) => {
    if (p.kind !== PART_KIND.bark) list.push({ ...p });
  });
  return list;
};

/** The crown's ramp level at a normal of the chunk's frame, the sun where the palette has it (the world is mirrored along x). */
function levelAt(n: { x: number; y: number; z: number }): number {
  const sun = look.uniforms.uSunDir.value;
  const v = new Vector3(-n.x, n.y, n.z).normalize();
  const ndl = Math.max(0, (v.dot(sun) + LEAVES.wrap) / (1 + LEAVES.wrap));
  return surfaceRampLevel(look, ndl, LEAVES.rampSoftness);
}

describe('the leaf cards’ shading', () => {
  it('has the mass’s own normal at every point of every card: where two cards meet, one light', () => {
    const out = { x: 0, y: 0, z: 0 };
    for (const quads of [LEAF_CARDS.quads, LEAF_CARDS.dense]) {
      for (const p of crownOf(TREE)) {
        for (let i = 0; i < quads; i++) {
          const card = leafCard(p, i, quads);
          // The same place on another card: the corner coordinates it has there.
          for (let j = 0; j < quads; j++) {
            const other = leafCard(p, j, quads);
            for (const [cx, cy] of [[0, 0], [0.6, -0.4], [-0.7, 0.5]] as const) {
              const x = card.x + cx * card.halfX;
              const y = card.y + cy * card.halfY;
              const a = leafNormal(p, i, quads, cx, cy);
              const b = leafNormal(p, j, quads, (x - other.x) / other.halfX, (y - other.y) / other.halfY);
              partNormal(p, x / p.rx, y / p.ry, out);
              for (const axis of ['x', 'y', 'z'] as const) {
                expect(a[axis]).toBeCloseTo(b[axis], 9);
                expect(a[axis]).toBeCloseTo(out[axis], 9);
              }
            }
          }
        }
      }
    }
  });

  it('is one continuous ramp across a mass, from its shadow side to its light, with no step at a card’s edge', () => {
    // Along the way the sun lies, across every mass of the crown, over the cards there.
    const quads = LEAF_CARDS.quads;
    let lit = 0;
    let dark = 0;
    for (const p of crownOf(TREE)) {
      let before: number | null = null;
      const seen: number[] = [];
      for (let u = 1; u >= -1; u -= 0.01) {
        const over: number[] = [];
        for (let i = 0; i < quads; i++) {
          const card = leafCard(p, i, quads);
          const cx = (u * p.rx - card.x) / card.halfX;
          const cy = -card.y / card.halfY;
          if (Math.abs(cx) <= 1 && Math.abs(cy) <= 1) over.push(levelAt(leafNormal(p, i, quads, cx, cy)));
        }
        if (over.length === 0) continue;
        // Every card over this point has one level.
        expect(Math.max(...over) - Math.min(...over)).toBeLessThan(1e-9);
        // And the next point's is close by: no band's edge is sharper than the ramp's own softness.
        if (before !== null) expect(Math.abs(over[0]! - before)).toBeLessThan(0.05);
        before = over[0]!;
        seen.push(before);
      }
      // Towards the sun (frame right, −x in the chunk's frame) it only rises.
      for (let k = 1; k < seen.length; k++) expect(seen[k]!).toBeGreaterThanOrEqual(seen[k - 1]! - 1e-9);
      lit += seen.filter((l) => l > 0.9).length;
      dark += seen.filter((l) => l < 0.1).length;
    }
    // The crown has both a light side and a shadow side.
    expect(lit).toBeGreaterThan(20);
    expect(dark).toBeGreaterThan(200);
  });

  it('packs a part into its sixteen numbers', () => {
    const p = crownOf(TREE)[0]!;
    const m = new Array<number>(32).fill(-1);
    packPart(p, m, 16);
    expect(m.slice(16)).toEqual([p.x, p.y, p.z, p.kind, p.ox, p.oy, p.oz, p.tone, p.rx, p.ry, p.roll, p.light, p.seed, 0, 0, 0]);
    expect(m.slice(0, 16)).toEqual(new Array(16).fill(-1));
  });

  it('draws two triangles a card, the nearest first', () => {
    const g = cardGeometry(LEAF_CARDS.quads);
    expect(g.index!.count).toBe(LEAF_CARDS.quads * 6);
    const card = (i: number): number => g.getAttribute('position').getZ(g.index!.getX(i * 6));
    expect(Array.from({ length: LEAF_CARDS.quads }, (_, i) => card(i))).toEqual(Array.from({ length: LEAF_CARDS.quads }, (_, i) => LEAF_CARDS.quads - 1 - i));
  });
});

describe('the presets’ trees', () => {
  it('are solid on Low and cards from Medium up, more of them on Ultra', () => {
    expect(QUALITY_PRESET_NAMES.map((q) => treeSettings(q).quads)).toEqual([0, LEAF_CARDS.quads, LEAF_CARDS.quads, LEAF_CARDS.dense]);
  });

  it('switch in place: the same meshes, the cards with a depth material of their own, and back', () => {
    const own = createLook(ACTIVE_PALETTE);
    const world = new World(own, getBakedTextures(), { seed: 7 });
    world.prime(7120);
    const meshes = (name: string): InstancedMesh[] => {
      const found: InstancedMesh[] = [];
      world.object.traverse((o) => {
        if (o.name === name) found.push(o as InstancedMesh);
      });
      return found;
    };
    const parts = meshes('trees-parts');
    const names = (): string[] => [...new Set(parts.map((m) => (m.material as ShaderMaterial).name))];
    const counts = (): number[] => [...parts, ...meshes('trees-skirts')].map((m) => m.count);
    const solid = counts();
    expect(names()).toEqual(['surface']);
    expect(parts.every((m) => m.customDepthMaterial === undefined)).toBe(true);
    setTreeQuality(own, 'high');
    expect(names()).toEqual(['leaves']);
    expect(parts.every((m) => (m.customDepthMaterial as ShaderMaterial).name === 'leaves-depth')).toBe(true);
    expect((parts[0]!.material as ShaderMaterial).alphaToCoverage).toBe(true);
    // The scene target's alpha is the depth edges' mask: the coverage it needs there blends to 1
    // over whatever carries no ink, and the colour is written as it is.
    const cards = parts[0]!.material as ShaderMaterial;
    expect([cards.blending, cards.transparent]).toEqual([CustomBlending, false]);
    expect([cards.blendSrc, cards.blendDst, cards.blendSrcAlpha, cards.blendDstAlpha]).toEqual([OneFactor, ZeroFactor, OneFactor, OneMinusSrcAlphaFactor]);
    // One draw a slot: the conifers are among the parts.
    expect(meshes('trees-skirts').every((m) => m.count === 0 && !m.visible)).toBe(true);
    const drawn = parts.reduce((n, m) => n + m.count, 0);
    expect(drawn).toBeGreaterThanOrEqual(solid.reduce((a, b) => a + b, 0));
    // The cards keep the first slot's mesh drawn for a few frames, so their programs are made then.
    expect(parts[0]!.frustumCulled).toBe(false);
    for (let i = 0; i < 4; i++) world.update(7120);
    expect(parts.every((m) => m.frustumCulled)).toBe(true);
    setTreeQuality(own, 'low');
    expect(names()).toEqual(['surface']);
    expect(counts()).toEqual(solid);
    world.dispose();
  });

  it('come back to a preset with their defines in the order it first had: three keys a program by it, so another order would compile the same program again', () => {
    const own = createLook(ACTIVE_PALETTE);
    const world = new World(own, getBakedTextures(), { seed: 7 });
    world.prime(7120);
    // As main.ts switches presets, the shadows' define going in with the surfaces'.
    const defines = (preset: QualityPreset): string => {
      setSurfaceQuality(own, preset, true);
      setTreeQuality(own, preset);
      const found: string[] = [];
      world.object.traverse((o) => {
        const m = (o as InstancedMesh).material as ShaderMaterial | undefined;
        if (o.name === 'trees-parts' && m?.name === 'leaves') found.push(Object.keys(m.defines).join());
      });
      return [...new Set(found)].join('|');
    };
    const trip = (): string[] => (['low', 'medium', 'high', 'ultra', 'medium', 'low'] as const).map(defines);
    const first = trip();
    expect(first[1]).toMatch(/SURFACE_SHADOWS.*LEAF_MSAA.*SKY_LIGHT_MAP/);
    expect(trip()).toEqual(first);
    world.dispose();
  });
});
