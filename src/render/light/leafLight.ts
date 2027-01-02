import type { Vector4 } from 'three';
import { LEAF_LIGHT, TRAVEL_SCREEN_X } from '../../config';
import { segmentIndexAt } from '../../world/biomes';
import { segmentFeatures, type StationFeature } from '../../world/line';
import { stationLook } from '../../world/stationLooks';
import { greatTreeOf } from '../../world/stations';

// The sun through a great tree's leaves (#300): in its shade the light lies over the platform and all that stands on
// it, and through the windows over the seats. Worked out from the place and the sun, like the clouds' shadows
// (cloudShadows.ts), with no caster and no texture: a point is followed towards the sun up to the level its leaves are at, and a
// pattern lies there, fixed to the land. The crown stands open in a few places alone, slow waves that say where; the rest is quiet
// shade. Under each opening lie the gaps between its leaves: slanting ovals of all sizes, at random in two grids, the large
// and the small, which overlap in its middle to one ragged pool and lie by themselves about its edge. It is not the crown's own
// shape, but goes on a little to all sides of it: over the line stands as much of a tree that the rider can't see.
//
// In the carriage the land's patches slide over the seats as it rolls, and fast they would flicker: they run together into the
// broad light of the openings as the train picks up speed, and that into one even half shade. Each is as bright as what it
// stands for on the whole, so a seat darkens once, as it comes under the crown, and then only the pattern parts out of it.

const f = (x: number): string => x.toFixed(5);
const { aroundM, outM, levelM, slant, swayM, gapM, soft, open, fill, mean, blur } = LEAF_LIGHT;

/** One gap between the leaves: how much of it lies over the point (`u`, `v`), in cells of `m`, from the cell `i`, `j` on of the four about it. `lit` holds the most so far. */
const gap = (m: number, i: number, j: number): string => /* glsl */ `
  cx = floor(u - 0.5) + ${f(i)};
  cz = floor(v - 0.5) + ${f(j)};
  // Four numbers of its own from its cell.
  a = fract(cx * 0.1031 + ${f(m)});
  b = fract(cz * 0.1130 + 0.37);
  h = a * (b + 33.33) + b * (a + 27.17) + 3.1 * a * b;
  a = fract((a + h) * (b + h));
  b = fract(a * 41.7 + 0.13);
  c = fract(b * 67.3 + 0.41);
  h = fract(c * 53.9 + 0.29);
  // Its place, and how large it is: only the opening's middle has all of them, whole.
  dx = u - cx - 0.5 - 0.55 * (a - 0.5);
  dz = v - cz - 0.5 - 0.55 * (b - 0.5);
  r = (0.24 + 0.48 * c) * smoothstep(0.55 * h, 0.55 * h + 0.45, pool);
  // Leaves hang one way, more or less: its slant is about theirs.
  a = 0.5 + 1.5 * (b - 0.5);
  h = dx * (1.0 - 0.5 * a * a) + dz * a;
  b = 1.7 * (dz * (1.0 - 0.5 * a * a) - dx * a);
  lit = max(lit, 1.0 - smoothstep(r - ${f(soft / m)}, r + ${f(soft / m)}, sqrt(h * h + b * b) + ${f(soft / m)} * step(r, 0.02)));
`;
const gaps = (m: number, u: string, v: string): string => `
  u = ${u} * ${f(1 / m)};
  v = ${v} * ${f(1 / m)};
${[[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => gap(m, i!, j!)).join('')}`;

/**
 * `leafLight(x, y, z, sun, leaf, fine)`: how much of the sun the leaves leave at a point of the world (its height from the ground's datum,
 * z its lateral, below 0), 1 for all of it. `leaf`: where the tree is (x), how deep its shade is (0 for none), how still the light
 * lies (1 on the land; in the carriage by its speed, {@link stillness}), and the wind's phase. `fine`: how many times
 * smaller it all is than LEAF_LIGHT has it.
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
  px *= fine;
  pz *= fine;
  // Where the crown stands open: bent, so that no two openings are alike nor stand in rows, and more of them out from under it.
  float crown = sin(1.9 * px + 1.3 * sin(1.1 * pz + 1.0)) + sin(1.7 * pz - 0.8 * px + 2.1 + 0.9 * sin(1.3 * px)) + 0.7 * sin(3.1 * px + 2.3 * pz);
  float pool = smoothstep(${f(open.from)}, ${f(open.whole)}, crown + ${f(open.edge)} * (1.0 - under));
  float parted = smoothstep(${f(blur.still)}, 1.0, leaf.z);
  // Its light on the whole, which is all there is of it to a train that rolls; and that fainter, as its openings pass a seat faster than it stands under one.
  float broad = ${f(mean * (1 - blur.openings))} + ${f(fill * blur.openings)} * pool * pool;
  float lit = 0.0;
  if (parted > 0.0 && pool > 0.0) {
    float u; float v; float a; float b; float c; float h; float r; float cx; float cz; float dx; float dz;
${gaps(gapM[0], '(px + 0.14 * sin(3.1 * pz))', 'pz')}
${gaps(gapM[1], '(0.8 * px - 0.6 * pz + 5.0)', '(0.8 * pz + 0.6 * px + 0.05 * sin(7.0 * px))')}
  }
  lit = mix(broad, lit, parted);
  lit = mix(${f(mean)}, lit, smoothstep(0.0, ${f(blur.still)}, leaf.z));
  return 1.0 - leaf.y * smoothstep(0.0, 0.4, under) * (1.0 - lit);
}
`;

/** How still the light lies in a carriage at `speed` (m/s): 1 standing, LEAF_LIGHT.blur.still where its patches have run together, 0 where nothing of it is told apart. */
export const stillness = (speed: number): number => {
  const v = Math.abs(speed);
  if (v < blur.patchesM) return 1 - (1 - blur.still) * (v / blur.patchesM);
  return blur.still * Math.max(1 - (v - blur.patchesM) / (blur.crownM - blur.patchesM), 0);
};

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

  /** The train at `distance`, `dt` seconds on, at `time` of the ride, under clouds whose shadows are `cloudShadow` deep (Palette.cloudShadow): 0 by night and in rain, when no sun casts any. `snowed`: its crown is white (the great trees are evergreens). */
  update(distance: number, dt: number, time: number, cloudShadow: number, snowed = false): void {
    // While no time passes, as in a frozen view, or too little to tell a speed by, it stands.
    if (dt > 1e-4 && Number.isFinite(dt)) {
      this.speed = Number.isFinite(this.distance) ? (distance - this.distance) / dt : 0;
      // The patches run together at once, and part again gently.
      this.still = Math.min(stillness(this.speed), this.still + dt / LEAF_LIGHT.settleS);
    }
    this.distance = distance;
    const sunny = Math.min(cloudShadow / LEAF_LIGHT.wholeAt, 1);
    const at = sunny > 0 ? leafShadeAt(this.seed, distance) : NaN;
    const none = Number.isNaN(at);
    const phase = ((time * LEAF_LIGHT.swayHz) % 1) * 2 * Math.PI;
    this.leaf.set(none ? 0 : TRAVEL_SCREEN_X * (at - distance), none ? 0 : LEAF_LIGHT.deep * (snowed ? LEAF_LIGHT.snowed : 1) * sunny, 1, phase);
    this.cabin.copy(this.leaf);
    this.cabin.z = this.still;
  }
}
