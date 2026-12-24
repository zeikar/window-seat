import { DynamicDrawUsage, InstancedMesh, Sphere, Vector3 } from 'three';
import { FISHING_LIGHTS, SEA_LIFT_M } from '../config';
import { hash01 } from '../sim/random';
import { shoreLateral } from '../world/coast';
import type { FarChunk, FeatureLayer, LayerFactory, LayerKind } from './ChunkBuilder';
import { capGlow, createGlowMaterial, createGlowSquare, GLOW, HALO_BLENDING, writeGlow } from './lampGlow';
import type { Look } from './surface';

/*
 * The fishing boats out on the horizon by night (#198): no more of them than the lamps they fish by, a
 * few low white lights kilometres off and each one's path on the water, in the lamps' one program
 * (render/lampGlow.ts). One draw in a far slot, at a coast and in the dark hours alone.
 */

const SALT_BOATS = 0x19901;

/** Where a boat lies: its place along the line (world m), how far out, and how bright (0–1). Pure in (seed, cell). */
export interface FishingBoat {
  readonly x: number;
  readonly lateral: number;
  readonly bright: number;
}

/** The boats over a stretch of the line [from, to) (world m), wherever the sea is there. */
export function fishingBoats(seed: number, from: number, to: number): FishingBoat[] {
  const { cellM, share, lateralM } = FISHING_LIGHTS;
  const out: FishingBoat[] = [];
  for (let k = Math.ceil(from / cellM); k * cellM < to; k++) {
    const r = (n: number): number => hash01(seed, k, SALT_BOATS + n);
    // A few of the cells hold a boat, their places uneven, so they gather and part.
    if (r(0) >= share || shoreLateral(seed, k * cellM) === null) continue;
    out.push({ x: k * cellM + r(1) * cellM * 0.8, lateral: lateralM[0] + (lateralM[1] - lateralM[0]) * r(2), bright: 0.35 + 0.65 * r(3) });
  }
  return out;
}

const lit = (look: Look): boolean => look.uniforms.uLampsOn.value > FISHING_LIGHTS.moment;

/** The far band's fishing lights: register in FAR_LAYERS (render/layers.ts). */
export const fishingLightLayer: LayerKind<FarChunk> = {
  name: 'fishing-lights',
  setup({ look }): LayerFactory<FarChunk> {
    const square = createGlowSquare();
    const material = createGlowMaterial(look, 0, HALO_BLENDING);
    const follow = (): void => {
      material.visible = lit(look);
      capGlow(look, material);
    };
    follow();
    return {
      create(): FeatureLayer<FarChunk> {
        const mesh = new InstancedMesh(square, material, FISHING_LIGHTS.most * 2);
        mesh.name = 'fishing-lights';
        mesh.count = 0;
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.renderOrder = -0.5;
        mesh.boundingSphere = new Sphere(new Vector3(), 0);
        return {
          object: mesh,
          build(far) {
            const boats = fishingBoats(far.seed, far.start, far.start + far.length).slice(0, FISHING_LIGHTS.most);
            const { haloM, heightM, moment, strength, streak } = FISHING_LIGHTS;
            boats.forEach((b, i) => {
              const at = { light: 'tube', moment, x: b.x - far.start, y: heightM, z: -b.lateral, clip: null } as const;
              const size = haloM * (b.lateral / 1000);
              writeGlow(mesh.instanceMatrix.array as Float32Array, i * 2, { ...at, shape: GLOW.halo, w: size, h: size, strength: strength * b.bright });
              writeGlow(mesh.instanceMatrix.array as Float32Array, i * 2 + 1, { ...at, shape: GLOW.streak, w: size * 0.4, h: b.lateral * 0.3, strength: streak * b.bright, ground: SEA_LIFT_M });
            });
            mesh.count = boats.length * 2;
            mesh.visible = boats.length > 0;
            mesh.instanceMatrix.needsUpdate = true;
            // Its instances hold no placement (lampGlow.ts): the slot's stretch of sea.
            const [near, out] = FISHING_LIGHTS.lateralM;
            mesh.boundingSphere!.center.set(far.length / 2, 0, -(near + out) / 2);
            mesh.boundingSphere!.radius = Math.hypot(far.length / 2, (out - near) / 2) + 50;
          },
          dispose() {
            mesh.dispose();
          },
        };
      },
      update: follow,
      dispose() {
        square.dispose();
        material.dispose();
      },
    };
  },
};
