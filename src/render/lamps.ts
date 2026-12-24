import { BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Sphere, Vector3, type ShaderMaterial } from 'three';
import { BLOCK, CAMERA_HEIGHT, CROSSING_ROAD_LIFT_M, HUT, PLATFORM_HEIGHT_M, STATION_EXIT_OFFSET_M, STATION_HOUSE, VILLAGE_VENDING_DEPTH_M, VILLAGE_VENDING_HEIGHT_M } from '../config';
import { POLE_FITTINGS, STATION, type LampLight } from '../palette';
import { hash01 } from '../sim/random';
import type { ChunkDescription } from '../world/generate';
import { STREET_LAMP, streetLamps } from '../world/lamps';
import type { FeatureLayer, LayerKind } from './ChunkBuilder';
import { frontMoment } from './houseMesh';
import { capGlow, createGlowSquare, createGlowMaterial, GLOW, HALO_BLENDING, POOL_BLENDING, writeGlow, type Glow, type GlowShape } from './lampGlow';
import { box, merge, paint, turned } from './parts';
import type { Look } from './surface';
import { stationLampMoment, stationVendingMoment } from './stationMesh';
import { headlamps } from './vehicleMesh';
import { vendingMoment } from './villages';

/*
 * The dark hours' lamps (#139): the street lamps themselves (world/lamps.ts), and the light every
 * lamp of a chunk casts, as pools on what it falls on and halos round it (render/lampGlow.ts), two
 * draws a slot, and none at an hour without lamps.
 */

const MAX_POOLS = 128;
const MAX_HALOS = 160;
const MAX_STREET = 32;
/** Farther out than this (m) a street lamp is drawn by its light alone: its post is under a pixel wide. */
const LAMP_SEEN_M = 90;
/** How far out the farmhouses' lights lie (m), before the first tree line. */
const FAR_LIGHTS_M = [190, 270] as const;
const SALT_FAR = 0xd401;
/** Over the ground, clear of it in the depth buffer (m). */
const OVER_M = 0.04;

/**
 * A street lamp: its arm, its shade, its bulb and its post, which on a pole of the line's stands inside
 * that, so that every lamp is one mesh. Origin under the lamp's height, its arm along +z.
 */
function streetLampGeometry(): BufferGeometry {
  const { height, reach } = STREET_LAMP.post;
  const parts: BufferGeometry[] = [];
  parts.push(paint(turned([[0.06, 0], [0.045, height + 0.12]], 4, true), POLE_FITTINGS.steel));
  parts.push(paint(box([0.04, 0.04, reach], [0, height + 0.14, reach / 2]), POLE_FITTINGS.steel));
  const shade = turned([[0.21, 0], [0.16, 0.07], [0.04, 0.18]], 6, true);
  const bulb = turned([[0.02, -0.07], [0.13, 0.01]], 6);
  for (const [g, hex] of [[shade, POLE_FITTINGS.drum], [bulb, STATION.lampTube]] as const) {
    g.translate(0, height, reach);
    parts.push(paint(g, hex));
  }
  return merge(parts);
}

/** Fills a slot's glows from its chunk. */
class GlowWriter {
  count = 0;
  constructor(readonly mesh: InstancedMesh, readonly room: number) {}
  add(shape: GlowShape, light: LampLight, moment: number, x: number, y: number, z: number, w: number, h: number, strength: number, clip: Glow['clip'] = null): void {
    if (this.count >= this.room) return;
    writeGlow(this.mesh.instanceMatrix.array as Float32Array, this.count++, { shape, light, moment, x, y, z, w, h, strength, clip });
  }
  close(): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** The paddy a lamp at (x, z), `height` up, is mirrored in from the train, as a box for its streak; null for none. */
function paddyBefore(chunk: ChunkDescription, x: number, z: number, height: number): Glow['clip'] {
  const lateral = (-z * CAMERA_HEIGHT) / (CAMERA_HEIGHT + height);
  for (const s of chunk.middle.groundStrips) {
    if (s.cover === 'paddy' && s.x0 <= x && x < s.x1 && s.lateral0 + 0.6 <= lateral && lateral < s.lateral1 - 0.6) return [s.x0 + 0.6, s.x1 - 0.6, -s.lateral1 + 0.6, -s.lateral0 - 0.6];
  }
  return null;
}

function writeLights(chunk: ChunkDescription, pools: GlowWriter, halos: GlowWriter): void {
  const streak = (light: LampLight, moment: number, x: number, y: number, z: number, w: number, strength: number): void => {
    const water = paddyBefore(chunk, x, z, y);
    if (water) halos.add(GLOW.streak, light, moment, x, y, z, w, 5 + 0.08 * -z, strength, water);
  };

  for (const l of streetLamps(chunk)) {
    const { height, reach } = STREET_LAMP[l.mount];
    const x = l.x + Math.sin(l.rotation) * reach;
    const z = -l.lateral + Math.cos(l.rotation) * reach;
    halos.add(GLOW.halo, 'street', l.moment, x, height - 0.03, z + 0.25, 1.1, 1.1, 1);
    pools.add(GLOW.pool, 'street', l.moment, x, OVER_M, z, 6, 6, 0.75);
    streak('street', l.moment, x, height, z, 0.35, 0.35);
  }

  for (const m of chunk.middle.vendingMachines) {
    const on = vendingMoment(m.x, -m.lateral);
    const front = VILLAGE_VENDING_DEPTH_M / 2;
    const [sin, cos] = [Math.sin(m.rotation), Math.cos(m.rotation)];
    pools.add(GLOW.pool, 'vending', on, m.x + sin * (front + 0.9), OVER_M, -m.lateral + cos * (front + 0.9), 2.6, 2.6, 0.55);
    if (cos > 0.5) {
      halos.add(GLOW.wall, 'vending', on, m.x, VILLAGE_VENDING_HEIGHT_M * 0.6, -m.lateral + front + 0.3, 1.9, 1.7, 0.12);
      streak('vending', on, m.x, 1.2, -m.lateral, 0.6, 0.3);
    }
  }

  for (const h of chunk.middle.houses) {
    const on = frontMoment(h.look);
    if (on === null) continue;
    const [sin, cos] = [Math.sin(h.rotation), Math.cos(h.rotation)];
    const out = Math.abs(sin) > 0.7 ? h.halfX : h.halfLateral;
    pools.add(GLOW.pool, 'window', on, h.x + sin * (out + 0.2), OVER_M, -h.lateral + cos * (out + 0.2), Math.abs(sin) > 0.7 ? 2.6 : 4.2, Math.abs(sin) > 0.7 ? 4.2 : 2.6, 0.4);
    if (cos > 0.5) streak('window', on, h.x, 1.6, -h.lateral + out, 1.1, 0.3);
  }

  for (const p of chunk.near.stations) {
    const x = (p.x0 + p.x1) / 2;
    const z = -(p.lateral0 + p.lateral1) / 2;
    const floor = PLATFORM_HEIGHT_M + OVER_M;
    if (p.kind === 'lamp' || p.kind === 'lamp-post') {
      const on = stationLampMoment(chunk, x);
      halos.add(GLOW.wall, 'tube', on, x, p.kind === 'lamp' ? p.bottom : p.top - 0.15, -p.lateral0 + 0.05, 1.9, 0.75, 0.2);
      pools.add(GLOW.pool, 'tube', on, x, floor, z, 4.2, 2.6, 0.14);
    } else if (p.kind === 'hut') {
      // Its tube on the boards behind the seat, which a pool brings up in their own colour.
      pools.add(GLOW.wall, 'tube', stationLampMoment(chunk, x), x, PLATFORM_HEIGHT_M + 1.6, -(p.lateral1 - HUT.inset.back) + 0.05, (p.x1 - p.x0) / 2 - HUT.inset.end, 1.6, 0.34);
    } else if (p.kind === 'house') {
      // The lamp under the eaves, on its boards and plaster.
      const at = p.stopX + p.style.side * STATION_EXIT_OFFSET_M;
      pools.add(GLOW.wall, 'tube', stationLampMoment(chunk, at), at, PLATFORM_HEIGHT_M + 1.7, -STATION_HOUSE.frontM + 0.1, 3, 1.5, 0.3);
    } else if (p.kind === 'block') {
      pools.add(GLOW.wall, 'tube', stationLampMoment(chunk, x), x, PLATFORM_HEIGHT_M + 1.5, -(p.lateral0 - BLOCK.frontM + BLOCK.backM) + 0.2, BLOCK.widthM / 2 - 0.35, 1.5, 0.34);
    } else if (p.kind === 'wagon') {
      // Its own lamp, on the wall behind its open door.
      pools.add(GLOW.wall, 'window', stationLampMoment(chunk, x), x, p.bottom + 1.5, -p.lateral0 - 0.45, 0.62, 1.1, 0.5);
    } else if (p.kind === 'vending') {
      pools.add(GLOW.pool, 'vending', stationVendingMoment, x, floor, -p.lateral0 + 0.7, 1.7, 1.1, 0.4);
    }
  }

  // The headlamps of the cars that wait at the crossings, and their light on the road before them.
  for (const { car } of chunk.near.crossings) {
    if (!car) continue;
    const { x, y, z } = headlamps(car.look);
    const front = -car.lateral + x;
    for (const side of [1, -1]) halos.add(GLOW.halo, 'train', 0.05, car.x + side * z, CROSSING_ROAD_LIFT_M + y, front + 0.25, 0.8, 0.8, 1);
    pools.add(GLOW.pool, 'train', 0.05, car.x, CROSSING_ROAD_LIFT_M + OVER_M, front + 1.5, 1.6, 2, 0.6);
  }

  // Farmhouses out where the plain ends, no more of them than their lights.
  if (chunk.middle.shore.length === 0 && chunk.middle.tunnelHills.length === 0) {
    const roll = (k: number): number => hash01(chunk.seed, chunk.index * 64 + k, SALT_FAR);
    const middle = roll(0) * chunk.length;
    for (let k = 0; k < 2 + Math.floor(6 * roll(1)); k++) {
      const near = k % 3 === 0;
      const x = middle + (roll(k + 8) - 0.5) * 70;
      const light = near ? 'street' : 'window';
      const on = 0.1 + 0.8 * roll(k + 16);
      const y = 1.2 + 2.5 * roll(k + 24);
      const z = -FAR_LIGHTS_M[0] - roll(k + 32) * (FAR_LIGHTS_M[1] - FAR_LIGHTS_M[0]);
      halos.add(GLOW.halo, light, on, x, y, z, 2.6, 2.6, near ? 0.7 : 0.45);
      streak(light, on, x, y, z, 0.5, 0.6);
    }
  }

  // The train's own light on the ground beside it, wherever that is ground.
  const shut = chunk.features.filter((f) => f.kind === 'bridge' || f.kind === 'tunnel' || f.kind === 'station').sort((a, b) => a.x0 - b.x0);
  let from = 0;
  const lay = (x0: number, x1: number): void => {
    if (x1 > x0) pools.add(GLOW.train, 'train', 0.12, 0, OVER_M + 0.02, -12, 20, 7, 0.95, [x0, x1, -1e6, 1e6]);
  };
  for (const f of shut) {
    lay(from, Math.min(f.x0, chunk.length));
    from = Math.max(from, f.x1);
  }
  lay(from, chunk.length);
}

export const lampLayer: LayerKind<ChunkDescription> = {
  name: 'lamps',
  setup({ look, kit }) {
    const square = createGlowSquare();
    const pool = createGlowMaterial(look, 0, POOL_BLENDING, true);
    const halo = createGlowMaterial(look, 0, HALO_BLENDING);
    // A pool lies on the ground it lights.
    pool.polygonOffset = true;
    pool.polygonOffsetFactor = -1;
    pool.polygonOffsetUnits = -4;
    const street = streetLampGeometry();
    const follow = (): void => {
      for (const material of [pool, halo]) {
        material.visible = lampsLit(look);
        capGlow(look, material);
      }
    };
    follow();
    return {
      create(): FeatureLayer<ChunkDescription> {
        const object = new Group();
        object.name = 'lamps';
        const glows = (name: string, material: ShaderMaterial, room: number, order: number): GlowWriter => {
          const mesh = new InstancedMesh(square, material, room);
          mesh.name = name;
          mesh.count = 0;
          mesh.instanceMatrix.setUsage(DynamicDrawUsage);
          mesh.renderOrder = order;
          // Its instances hold no placement (lampGlow.ts): the slot's own bounds.
          mesh.boundingSphere = new Sphere(new Vector3(100, 0, -80), 160);
          object.add(mesh);
          return new GlowWriter(mesh, room);
        };
        const pools = glows('lamp-pools', pool, MAX_POOLS, -0.6);
        const halos = glows('lamp-halos', halo, MAX_HALOS, -0.5);
        const lamps = new InstancedMesh(street, kit.fittingMaterial, MAX_STREET);
        lamps.name = 'street-lamps';
        lamps.count = 0;
        object.add(lamps);
        return {
          object,
          build(chunk) {
            pools.count = halos.count = 0;
            writeLights(chunk, pools, halos);
            pools.close();
            halos.close();
            let n = 0;
            for (const l of streetLamps(chunk)) {
              if (l.lateral > LAMP_SEEN_M || n >= MAX_STREET) continue;
              lamps.matrix.makeRotationY(l.rotation).setPosition(l.x, STREET_LAMP[l.mount].height - STREET_LAMP.post.height, -l.lateral);
              lamps.setMatrixAt(n++, lamps.matrix);
            }
            lamps.matrix.identity();
            lamps.count = n;
            lamps.visible = n > 0;
            lamps.instanceMatrix.needsUpdate = true;
            if (n > 0) lamps.computeBoundingSphere();
          },
          dispose() {
            for (const mesh of [pools.mesh, halos.mesh, lamps]) mesh.dispose();
          },
        };
      },
      update: follow,
      dispose() {
        for (const g of [square, street]) g.dispose();
        pool.dispose();
        halo.dispose();
      },
    };
  },
};

/** Whether the hour has any lamp lit. */
export const lampsLit = (look: Look): boolean => look.uniforms.uLampsOn.value > 0;
