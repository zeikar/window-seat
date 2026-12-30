import type { Vector3, Vector4 } from 'three';
import { POLE_LATERAL, POLE_SPACING, POST_SHADE, TRAVEL_SCREEN_X } from '../../config';
import { standingPolePosition } from '../../world/generate';
import { poleKept } from '../../world/wires';

// The shadow of a pole beside the line in the carriage (#303): with the sun low ahead of the window it sweeps over the seats
// as the pole goes by. Worked out from the pole's place and the sun, like the other train's (cabin.ts), with no shadow map. Standing it is the
// pole's own width; as the train rolls it widens and pales, so that at speed the light only breathes, once a pole.

/** Half the shadow's width with its soft edges (m), and how deep it is (0–1), at `speed` (m/s); `calm` under reduced motion. */
export function postShade(speed: number, calm = false): { half: number; deep: number } {
  const v = Math.abs(speed);
  const run = Math.min(v / POST_SHADE.fastMps, 1);
  return { half: POST_SHADE.halfM + POST_SHADE.widens * v, deep: (POST_SHADE.deep + (POST_SHADE.deepFast - POST_SHADE.deep) * run) * (calm ? 1 - run : 1) };
}

/** Follows the train by the line's poles, and writes the shadow's uniform: where the pole is (the rig's x), how deep its shadow, half its width, and the pole's z. */
export class PostShade {
  /** Whether the ride is a calm one (reduced motion). */
  calm = false;
  private distance = NaN;
  private speed = 0;
  private index = NaN;
  private kept = NaN;
  /** Where that pole stands (world m), or NaN for none. */
  private place = NaN;

  constructor(private readonly seed: number, private readonly at: Vector4, private readonly sun: Readonly<Vector3>) {}

  /** The train at `distance`, `dt` seconds on, with the line's poles as dense as `density`. Allocates only where another pole comes up. */
  update(distance: number, dt: number, density: number): void {
    if (dt > 1e-4 && Number.isFinite(dt)) this.speed = Number.isFinite(this.distance) ? (distance - this.distance) / dt : 0;
    this.distance = distance;
    const { sun } = this;
    if (sun.z > -0.05 || sun.y <= 0) {
      this.at.y = 0;
      return;
    }
    const z = -POLE_LATERAL;
    // The pole whose shadow lies nearest the middle of the window: as far along as the light comes in askew.
    const middle = distance + (TRAVEL_SCREEN_X * sun.x * POLE_LATERAL) / -sun.z;
    const k = Math.round(middle / POLE_SPACING);
    if (k !== this.index || density !== this.kept) {
      this.index = k;
      this.kept = density;
      this.place = poleKept(k, density) ? (standingPolePosition(this.seed, k) ?? NaN) : NaN;
    }
    if (Number.isNaN(this.place)) {
      this.at.y = 0;
      return;
    }
    const { half, deep } = postShade(this.speed, this.calm);
    this.at.set(TRAVEL_SCREEN_X * (this.place - distance), deep, half, z);
  }
}
