import type { Vector2 } from 'three';
import { SEA_LIGHT } from '../../config';
import { coastWeight } from '../../world/coast';

// The sun off the water (#301): along the sea, by day and at the golden hour, it throws soft wavering streaks of light up into the
// carriage, over the wall above the window, the rack, the straps' rail and the feet of the advertisements. Worked out from the place and
// the time in the interior's own shader (cabin.ts), like the light under a great tree (leafLight.ts), with no texture and no program.
//
// Two trains of waves cross, each bent by a slower one, and the light gathers in the bright lines where the two cancel: the net that
// caustics draw. It keeps to the carriage, not to the land that slides by, so it wavers as slowly at full speed as at a stand, and
// at no place more than some three times a second.

const f = (x: number): string => x.toFixed(8);
const { cell, lean, hz, line, fromY, wall, paper } = SEA_LIGHT;

/** The phases' common round (s): every wave goes a whole number of times about in it, so it comes round without a jump. */
export const SEA_LIGHT_ROUND_S = 100;
/** One wave's phase at `at.y` of the round (0–1), at about `share` of the pace. */
const wave = (share: number): string => `at.y * ${f(2 * Math.PI * Math.round(hz * share * SEA_LIGHT_ROUND_S))}`;

/** `seaLight(x, y, z, at)`: how much of the light off the water (0–1) falls on a point of the carriage (the rig's metres), `at` being how strong it is and how far on in its round (0–1). */
export const SEA_LIGHT_GLSL = /* glsl */ `
float seaLight(float x, float y, float z, vec2 at) {
  if (y < ${f(fromY[0])}) return 0.0;
  float u = (x + ${f(lean)} * (y - z)) * ${f(1 / cell[0])};
  float v = (y - 0.4 * z) * ${f(1 / cell[1])};
  float a = sin(u + 0.8 * v + 1.3 * sin(0.7 * v - 0.4 * u + ${wave(0.8)}) + ${wave(1)});
  float b = sin(0.7 * u - 1.2 * v + 1.2 * sin(0.8 * u + ${wave(0.7)}) - ${wave(0.6)});
  float c = 1.0 - 0.5 * abs(a + b);
  // In some places the water gathers it, and in some it hardly does.
  float here = 0.5 + 0.5 * sin(0.31 * u + 0.45 * v - ${wave(0.5)}) * sin(0.17 * u + ${wave(0.3)});
  float lit = smoothstep(${f(line[0])}, ${f(line[1])}, c) * (0.25 + 0.75 * here);
  // From below: over the window it is whole, beside it there is a little of it, and on the paper less, for that is read.
  lit *= mix(${f(wall)}, 1.0, smoothstep(${f(fromY[1])}, ${f(fromY[2])}, y)) * smoothstep(${f(fromY[0])}, ${f(fromY[1])}, y);
  return at.x * lit * mix(1.0, ${f(paper.share)}, smoothstep(${f(paper.from)}, ${f(paper.to)}, y));
}
`;

const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** How strong the light off the water is (0–1) at `distance`, under clouds whose shadows are `cloudShadow` deep (Palette.cloudShadow): 0 by night and in rain, when no sun casts any. It comes and goes with the coast. */
export function seaLightAt(seed: number, distance: number, cloudShadow: number): number {
  const sunny = Math.min(cloudShadow / SEA_LIGHT.wholeAt, 1);
  return sunny > 0 ? sunny * smoothstep(SEA_LIGHT.coast[0], SEA_LIGHT.coast[1], coastWeight(seed, distance)) : 0;
}

/** Follows the train along the sea, and writes the light's uniform. */
export class SeaLight {
  /** Whether it lies still, for a rider who asks for less motion. */
  still = false;
  private round = 0;

  constructor(private readonly seed: number, private readonly at: Vector2) {}

  /** The train at `distance`, `dt` seconds on. Allocates nothing. */
  update(distance: number, dt: number, cloudShadow: number): void {
    if (!this.still && dt > 0 && Number.isFinite(dt)) this.round = (this.round + dt / SEA_LIGHT_ROUND_S) % 1;
    this.at.set(seaLightAt(this.seed, distance, cloudShadow), this.round);
  }
}
