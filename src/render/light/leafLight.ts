import type { Vector4 } from 'three';
import { LEAF_LIGHT, TRAVEL_SCREEN_X } from '../../config';
import { segmentIndexAt } from '../../world/biomes';
import { segmentFeatures, type StationFeature } from '../../world/line';
import { stationLook } from '../../world/stationLooks';
import { greatTreeOf } from '../../world/stations';

// The sun through a great tree's leaves (#300): in its shade patches of light lie over the platform and all that stands on
// it, and through the windows over the seats. Worked out from the place and the sun, like the clouds' shadows
// (cloudShadows.ts), with no caster and no texture: a point is followed towards the sun up to the level its leaves are at, and a
// pattern lies there, fixed to the land: round patches in three waves at 120° to each other, with smaller ones laid over them that they run together with,
// more and larger where the crown stands open, fewer where it is close. It is not the crown's own shape, but goes on
// a little to all sides of it: over the line stands as much of a tree that the rider can't see.
//
// In the carriage the land's patches slide over the seats as it rolls, and fast they would flicker: they run together into the
// broad light and shade of the crown as the train picks up speed, and that into one even half shade.

const f = (x: number): string => x.toFixed(5);
const { aroundM, outM, levelM, slant, swayM, patchM, warpM, soft, open, mean, blur } = LEAF_LIGHT;
/** Three waves, `m` apart, at 120° to one another: 3 at the middle of each round patch, down to −1.5 between them. */
const patches = (m: number, x: string, z: string): string => {
  const k = (2 * Math.PI) / m;
  return `cos(${f(k)} * ${x}) + cos(${f(k)} * (0.866 * ${z} - 0.5 * ${x})) + cos(${f(k)} * (0.866 * ${z} + 0.5 * ${x}))`;
};

/**
 * `leafLight(x, y, z, sun, leaf, fine)`: how much of the sun the leaves leave at a point of the world (its height from the ground's datum,
 * z its lateral, below 0), 1 for all of it. `leaf`: where the tree is (x), how deep its shade is (0 for none), how still the light
 * lies (1 on the land; in the carriage by its speed, {@link stillness}), and the wind's phase. `fine`: how many times
 * closer the patches lie than LEAF_LIGHT.patchM has them.
 */
export const LEAF_LIGHT_GLSL = /* glsl */ `
float leafLight(float x, float y, float z, vec3 sun, vec4 leaf, float fine) {
  float under = (1.0 - smoothstep(${aroundM.map(f).join(', ')}, abs(x - leaf.x))) * (1.0 - smoothstep(${outM.map(f).join(', ')}, -z));
  if (leaf.y * under <= 0.0) return 1.0;
  // Up the way to the sun, a low one's no flatter than a painter would have it: its patches would be drawn out into lines.
  float ax = sun.x / max(sun.y, 0.05);
  float az = sun.z / max(sun.y, 0.05);
  float rise = max(${f(levelM)} - y, 0.0) * min(1.0, ${f(slant)} / max(sqrt(ax * ax + az * az), 0.01));
  float px = x - leaf.x + ax * rise;
  float pz = z + az * rise;
  px += ${f(swayM)} * sin(leaf.w + 0.9 * pz);
  pz += ${f(swayM)} * sin(2.0 * leaf.w + 0.7 * px);
  float crown = sin(1.35 * px + 1.1 * sin(0.75 * pz + 1.0)) + sin(1.15 * pz - 0.6 * px + 2.1) + 0.6 * sin(2.3 * px + 1.7 * pz);
  // Bent twice over, so that no row of them shows.
  float qx = fine * px;
  float qz = fine * pz;
  float bx = qx + ${f(warpM)} * (sin(2.9 * qz + 0.7 * qx) + 0.4 * sin(6.1 * qz - 2.3 * qx + 0.5));
  float bz = qz + ${f(warpM)} * (sin(3.4 * qx - 1.3 * qz) + 0.4 * sin(5.3 * qx + 3.1 * qz));
  float large = ${patches(patchM[0], 'bx', 'bz')};
  float small = ${patches(patchM[1], '(0.8 * bx - 0.6 * bz)', '(0.8 * bz + 0.6 * bx)')};
  // Out from under it more and more comes through.
  float from = ${f(open.from)} - ${f(open.gaps)} * crown - ${f(open.edge)} * (1.0 - under);
  float lit = smoothstep(from - ${f(soft)}, from + ${f(soft)}, 0.75 * large + 0.65 * small);
  float broad = smoothstep(-1.1, 1.1, crown + 1.5 * (1.0 - under));
  lit = mix(broad, lit, smoothstep(${f(1 - blur.patches[1] / blur.crownM)}, ${f(1 - blur.patches[0] / blur.crownM)}, leaf.z));
  lit = mix(${f(mean)}, lit, smoothstep(0.0, ${f(1 - blur.crown / blur.crownM)}, leaf.z));
  return 1.0 - leaf.y * smoothstep(0.0, 0.4, under) * (1.0 - lit);
}
`;

/** How still the patches lie in a carriage at `speed` (m/s): 1 standing, 0 where nothing of them is told apart. */
export const stillness = (speed: number): number => Math.max(1 - Math.abs(speed) / blur.crownM, 0);

/** How far along the line a tree is still looked for (m): past where its light begins, as seen from anywhere at the window. */
const REACH_M = 60;
/** The last station asked for: its tree's shade's middle (world m along the line), or NaN for none. */
const last = { seed: NaN, segment: NaN, at: NaN };

function shadeOf(seed: number, f: StationFeature): number {
  if (last.seed !== seed || last.segment !== f.segment) {
    const tree = greatTreeOf(seed, f.segment, stationLook(seed, f.segment));
    last.at = tree ? f.stop + tree.x + tree.inward * LEAF_LIGHT.inwardM : NaN;
    last.seed = seed;
    last.segment = f.segment;
  }
  return last.at;
}

/** The middle of the great tree's shade by the train at `distance`, along the line (world m), or NaN where there is none. Allocates nothing on a warm layout cache. */
export function leafShadeAt(seed: number, distance: number): number {
  const k = segmentIndexAt(seed, distance);
  for (let s = Math.max(k - 1, 0); s <= k + 1; s++) {
    const features = segmentFeatures(seed, s);
    for (let i = 0; i < features.length; i++) {
      const f = features[i]!;
      if (f.kind === 'station' && f.start - distance < REACH_M && distance - f.end < REACH_M) return shadeOf(seed, f);
    }
  }
  return NaN;
}

/** Follows the train by the great trees, and writes their light's uniforms: the land's (`leaf`) and the carriage's (`cabin`), whose patches run together with speed. */
export class LeafLight {
  private distance = NaN;
  private speed = 0;
  private still = 1;

  constructor(private readonly seed: number, private readonly leaf: Vector4, private readonly cabin: Vector4) {}

  /** The train at `distance`, `dt` seconds on, at `time` of the ride, under clouds whose shadows are `cloudShadow` deep (Palette.cloudShadow): 0 by night and in rain, when no sun casts any. */
  update(distance: number, dt: number, time: number, cloudShadow: number): void {
    // While no time passes, as in a frozen view, it stands.
    if (dt > 0 && Number.isFinite(dt)) {
      this.speed = Number.isFinite(this.distance) ? (distance - this.distance) / dt : 0;
      // The patches run together at once, and part again gently.
      this.still = Math.min(stillness(this.speed), this.still + dt / LEAF_LIGHT.settleS);
    }
    this.distance = distance;
    const sunny = Math.min(cloudShadow / LEAF_LIGHT.wholeAt, 1);
    const at = sunny > 0 ? leafShadeAt(this.seed, distance) : NaN;
    const none = Number.isNaN(at);
    const phase = ((time * LEAF_LIGHT.swayHz) % 1) * 2 * Math.PI;
    this.leaf.set(none ? 0 : TRAVEL_SCREEN_X * (at - distance), none ? 0 : LEAF_LIGHT.deep * sunny, 1, phase);
    this.cabin.copy(this.leaf);
    this.cabin.z = this.still;
  }
}
