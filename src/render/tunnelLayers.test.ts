import { BufferGeometry, FrontSide, InstancedMesh, Material, Matrix4, Mesh, type ShaderMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, CUTTING, LEAF_STANDS, PORTAL_FACE_LATERAL } from '../config';
import { ACTIVE_PALETTE } from '../palette';
import { generateChunk } from '../world/generate';
import { nextFeature } from '../world/line';
import { TUNNEL_HILL_REACH } from '../world/tunnel';
import { getBakedTextures } from './bake';
import { MIDDLE_LAYERS, NEAR_LAYERS } from './layers';
import { SHADOW_DEFINE, setShadowReceivers } from './light/shadows';
import { CREEP_GLSL } from './relief';
import { createLook } from './toon';
import {
  MAX_TUNNEL_HILLS,
  MAX_TUNNEL_LAMPS,
  MAX_TUNNEL_PORTALS,
  MAX_TUNNEL_WALLS,
  tunnelHillLayer,
  tunnelNearLayer,
} from './tunnelLayers';
import { World } from './World';

const look = createLook(ACTIVE_PALETTE);
const textures = getBakedTextures();
const SEEDS = [0, 1, 7, 42, 31337, 0xdeadbeef];

const layerMesh = (group: { children: readonly unknown[] }, name: string): InstancedMesh =>
  (group.children as InstancedMesh[]).find((c) => c.name === name)!;

describe('tunnel layers', () => {
  it('are registered in the near and middle bands', () => {
    expect(NEAR_LAYERS).toContain(tunnelNearLayer);
    expect(MIDDLE_LAYERS).toContain(tunnelHillLayer);
  });

  it('fit every chunk description round many tunnels', () => {
    for (const seed of SEEDS) {
      let from = 0;
      for (let n = 0; n < 4; n++) {
        const t = nextFeature(seed, 'tunnel', from)!;
        from = t.end;
        const first = Math.floor((t.start - TUNNEL_HILL_REACH) / CHUNK_LENGTH);
        const last = Math.floor((t.end + TUNNEL_HILL_REACH) / CHUNK_LENGTH);
        for (let k = first; k <= last; k++) {
          const chunk = generateChunk(seed, k);
          expect(chunk.near.tunnelWalls.length).toBeLessThanOrEqual(MAX_TUNNEL_WALLS);
          expect(chunk.near.tunnelLamps.length).toBeLessThanOrEqual(MAX_TUNNEL_LAMPS);
          expect(chunk.near.tunnelPortals.length).toBeLessThanOrEqual(MAX_TUNNEL_PORTALS);
          expect(chunk.middle.tunnelHills.length).toBeLessThanOrEqual(MAX_TUNNEL_HILLS);
        }
      }
    }
  });

  it('build each slot from its chunk: the lining, every lamp, the portals and the hill', () => {
    const t = nextFeature(7, 'tunnel', 0)!;
    const world = new World(look, textures, { seed: 7 });
    world.prime((t.start + t.end) / 2);
    let lamps = 0;
    let walls = 0;
    world.near.slots.forEach((slot, i) => {
      const index = world.near.indexAt(i);
      if (Number.isNaN(index)) return;
      const chunk = generateChunk(7, index);
      const layer = slot.layers.find((l) => l.object.name === 'tunnel-near')!;
      expect(layer).toBeDefined();
      const wallMesh = layerMesh(layer.object, 'tunnel-walls');
      const lampMesh = layerMesh(layer.object, 'tunnel-lamps');
      const entrances = layerMesh(layer.object, 'tunnel-portals-entrance');
      const exits = layerMesh(layer.object, 'tunnel-portals-exit');
      expect(wallMesh.count).toBe(chunk.near.tunnelWalls.length);
      expect(lampMesh.count).toBe(chunk.near.tunnelLamps.length);
      expect(layerMesh(layer.object, 'tunnel-lamp-glows').count).toBe(chunk.near.tunnelLamps.length);
      expect(entrances.count).toBe(chunk.near.tunnelPortals.filter((p) => p.side === 'entrance').length);
      expect(exits.count).toBe(chunk.near.tunnelPortals.filter((p) => p.side === 'exit').length);
      expect(layerMesh(layer.object, 'tunnel-portals-entrance-outline').count).toBe(entrances.count);
      expect(wallMesh.visible).toBe(chunk.near.tunnelWalls.length > 0);
      const m = new Matrix4();
      chunk.near.tunnelLamps.forEach((lamp, j) => {
        lampMesh.getMatrixAt(j, m);
        const at = new Vector3().setFromMatrixPosition(m);
        expect(at.x).toBeCloseTo(lamp.x, 4);
        expect(at.z).toBeCloseTo(-lamp.lateral, 6);
      });
      chunk.near.tunnelWalls.forEach((w, j) => {
        wallMesh.getMatrixAt(j, m);
        // The unit-long lining, moved to the part's start and stretched to its length.
        expect(new Vector3(0, 0, 0).applyMatrix4(m).x).toBeCloseTo(w.x0, 4);
        expect(new Vector3(1, 0, 0).applyMatrix4(m).x).toBeCloseTo(w.x1, 4);
      });
      lamps += lampMesh.count;
      walls += wallMesh.count;
    });
    expect(walls).toBeGreaterThan(0);
    expect(lamps).toBeGreaterThan(0);
    let hills = 0;
    world.middle.slots.forEach((slot, i) => {
      const index = world.middle.indexAt(i);
      if (Number.isNaN(index)) return;
      const chunk = generateChunk(7, index);
      const hill = layerMesh(slot.layers.find((l) => l.object.name === 'hills')!.object, 'tunnel-hills');
      expect(hill.count).toBe(chunk.middle.tunnelHills.length);
      chunk.middle.tunnelHills.forEach((h, j) => {
        expect(hill.instanceColor!.getX(j)).toBeCloseTo(h.x1 - h.x0, 3);
        expect(hill.instanceColor!.getY(j)).toBeCloseTo(h.peak, 4);
      });
      hills += hill.count;
    });
    expect(hills).toBeGreaterThan(0);
    world.dispose();
  });

  it('wind the hill to face the sky and the track: its near side is the one drawn, and the one that casts', () => {
    const world = new World(look, textures, { seed: 7 });
    const hill = layerMesh(world.middle.slots[0]!.layers.find((l) => l.object.name === 'hills')!.object, 'tunnel-hills');
    const { index, attributes } = hill.geometry;
    // Laid flat: along the line for a tunnel 400 m long, each flank 60 m, and out from the track.
    const at = (i: number): Vector3 => new Vector3(attributes.aAlong!.getX(i) * 400 + attributes.aAlong!.getY(i) * 60, 0, -attributes.aLateral!.getX(i));
    let up = 0;
    for (let i = 0; i < index!.count; i += 3) {
      const [a, b, c] = [at(index!.getX(i)), at(index!.getX(i + 1)), at(index!.getX(i + 2))];
      const facing = b.sub(a).cross(c.sub(a)).y;
      expect(facing).toBeGreaterThanOrEqual(0);
      if (facing > 0) up++;
    }
    expect(up).toBeGreaterThan(100);
    const material = hill.material as ShaderMaterial;
    expect(material.side).toBe(FrontSide);
    expect(material.shadowSide).toBe(FrontSide);
    world.dispose();
  });

  it('draw the portals and the wing walls beside them in one stone, by the hill’s own program (#194)', () => {
    const world = new World(look, textures, { seed: 7 });
    const hill = layerMesh(world.middle.slots[0]!.layers.find((l) => l.object.name === 'hills')!.object, 'tunnel-hills');
    const near = world.near.slots[0]!.layers.find((l) => l.object.name === 'tunnel-near')!.object;
    const material = hill.material as ShaderMaterial;
    for (const side of ['entrance', 'exit']) {
      const portal = layerMesh(near, `tunnel-portals-${side}`);
      const own = portal.material as ShaderMaterial;
      expect(own.customProgramCacheKey()).toBe(material.customProgramCacheKey());
      expect([own.vertexShader, own.fragmentShader, own.defines]).toEqual([material.vertexShader, material.fragmentShader, material.defines]);
      const [depth, hillDepth] = [portal, hill].map((m) => m.customDepthMaterial as ShaderMaterial) as [ShaderMaterial, ShaderMaterial];
      expect([depth.vertexShader, depth.fragmentShader, depth.defines, own.shadowSide]).toEqual([hillDepth.vertexShader, hillDepth.fragmentShader, hillDepth.defines, material.shadowSide]);
      // What three makes a program by of a mesh: both are instanced, with a colour an instance, and have normals.
      expect(Object.keys(hill.geometry.attributes)).toContain('normal');
      expect(portal.instanceColor).not.toBeNull();
      // Its normals, as the shader reads them back.
      const { normal, aAlong, aLateral } = portal.geometry.attributes;
      for (let v = 0; v < normal!.count; v++) {
        expect(aLateral!.getX(v)).toBe(-1);
        const back = aAlong!.getX(v) > 2;
        const nx = aAlong!.getX(v) - (back ? 4 : 0);
        const ny = aAlong!.getY(v);
        expect(nx).toBeCloseTo(normal!.getX(v), 5);
        expect(ny).toBeCloseTo(normal!.getY(v), 5);
        expect(Math.sqrt(Math.max(1 - nx * nx - ny * ny, 0)) * (back ? -1 : 1)).toBeCloseTo(normal!.getZ(v), 3);
      }
    }
    // The stone ends on the row behind the wall's: the slope there has a row of its own.
    const rows = [...new Set(Array.from(hill.geometry.attributes.aLateral!.array, (l) => Math.round(l * 1000) / 1000))];
    expect(rows.filter((l) => Math.abs(l - PORTAL_FACE_LATERAL) < 0.05)).toEqual([PORTAL_FACE_LATERAL, PORTAL_FACE_LATERAL + 0.01, PORTAL_FACE_LATERAL + 0.02]);
    // The ground's grass lies by the ground's own turn, in metres: nothing is drawn out down a slope.
    for (const plane of ['at.xz).rgb * turned.y', 'at.zy).rgb * turned.x', 'at.xy).rgb * turned.z']) expect(material.fragmentShader).toContain(plane);
    world.dispose();
  });

  it('let a cutting’s bank run out in tongues at its ends, and shade nothing between them (#273)', () => {
    const world = new World(look, textures, { seed: 7 });
    const hills = world.middle.slots[0]!.layers.find((l) => l.object.name === 'hills')!.object;
    const [hill, banks] = ['tunnel-hills', 'cutting-banks'].map((name) => layerMesh(hills, name)) as [InstancedMesh, InstancedMesh];
    // One program still draws both.
    expect(banks.material).toBe(hill.material);
    const { fragmentShader } = hill.material as ShaderMaterial;
    expect(fragmentShader).toContain(CREEP_GLSL);
    expect(fragmentShader).toContain('discard;');
    // And its woods turn with the season in stands as large as its trees' on the CPU (#361; seasonPlants.ts).
    expect(fragmentShader).toContain(`vec3(${LEAF_STANDS.near.toFixed(1)} * vOnHill.xy, 0.0)`);
    // Only a bank has ends: a hill's ground is far in from any.
    expect((hill.material as ShaderMaterial).vertexShader).toContain('vIn = 1000.0;');
    // It takes the shadows the grass before it lies in, on the presets that have them.
    setShadowReceivers(look, true);
    expect((hill.material as ShaderMaterial).defines).toHaveProperty(SHADOW_DEFINE);
    setShadowReceivers(look, false);
    expect((hill.material as ShaderMaterial).defines).not.toHaveProperty(SHADOW_DEFINE);
    // In the shadow maps it goes under the ground before its edge.
    const depth = banks.customDepthMaterial as ShaderMaterial;
    expect(depth.defines ?? {}).not.toHaveProperty('WOODED_HILL');
    expect(depth.vertexShader).toContain(`at.y -= 1.0 - smoothstep(${CUTTING.end.raggedM.toFixed(1)}, `);
    world.dispose();
  });

  it('keep one slot drawn, empty and unculled, for the first frames, so their geometries upload at the start', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(0);
    const tunnelMeshes = (): InstancedMesh[] => {
      const out: InstancedMesh[] = [];
      world.object.traverse((o) => {
        if (o instanceof InstancedMesh && o.name.startsWith('tunnel-')) out.push(o);
      });
      return out;
    };
    // Far from any tunnel: no instances anywhere.
    expect(tunnelMeshes().every((m) => m.count === 0)).toBe(true);
    const primed = tunnelMeshes().filter((m) => m.visible);
    // The near kind's seven meshes (lining, lamps, pools, two portal faces and their outlines) and the hill.
    expect(primed.map((m) => m.name).sort()).toEqual(
      [
        'tunnel-hills',
        'tunnel-lamp-glows',
        'tunnel-lamps',
        'tunnel-portals-entrance',
        'tunnel-portals-entrance-outline',
        'tunnel-portals-exit',
        'tunnel-portals-exit-outline',
        'tunnel-walls',
      ].sort(),
    );
    expect(primed.every((m) => !m.frustumCulled)).toBe(true);
    for (let i = 0; i < 3; i++) world.update(i);
    expect(tunnelMeshes().filter((m) => m.visible)).toEqual([]);
    expect(primed.filter((m) => m.name !== 'tunnel-hills').every((m) => m.frustumCulled)).toBe(true);
    world.dispose();
  });

  it('share their geometries and materials across slots, and add none as tunnels stream past', () => {
    const world = new World(look, textures, { seed: 7 });
    world.prime(0);
    const collect = () => {
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      let meshes = 0;
      world.object.traverse((o) => {
        if (!(o instanceof Mesh) || !o.name.startsWith('tunnel-')) return;
        meshes++;
        geometries.add(o.geometry);
        materials.add(o.material as Material);
      });
      return { geometries, materials, meshes };
    };
    const before = collect();
    // Every tunnel mesh of every slot uses one of the kinds' six geometries and six materials
    // (the portal faces' outlines share their geometries).
    expect(before.geometries.size).toBe(6);
    expect(before.materials.size).toBe(6);
    for (let d = 0; d < 8000; d += 9) world.update(d);
    const after = collect();
    expect(after.meshes).toBe(before.meshes);
    expect([...after.geometries]).toEqual([...before.geometries]);
    expect([...after.materials]).toEqual([...before.materials]);
    world.dispose();
  });
});
