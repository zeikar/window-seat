import type { IUniform, Vector3 } from 'three';
import { CAMERA_ACROSS_AISLE, CARRIAGE_FLOOR_HEIGHT, CHUNK_LENGTH, LAND_SHADE, TRAVEL_SCREEN_X } from '../../config';
import { cuttingHeight, cuttingsIn } from '../../world/cutting';
import type { Tree } from '../../world/forests';
import { generateChunk, type ChunkDescription } from '../../world/generate';
import { tunnelHillHeight } from '../../world/tunnel';

// A wood, a cutting or a tunnel's hill close by keeps a low sun out of the carriage (#303): in its shade no gold may lie on the
// seats. That is worked out from how high the land and its trees stand, with no shadow map: each chunk keeps a coarse raster of that, and each
// frame a few ways to the sun are followed over it, from all along the window and some way past its ends, so that the light sinks and comes
// back over a second or so at speed and never flickers with the trunks.

const { cellM, rowM, rows, fromM, leastM, reachM, clearM } = LAND_SHADE;
/** The seats' height over the ground's datum (m). */
const SEAT_M = CARRIAGE_FLOOR_HEIGHT + 0.5;
const CELLS = CHUNK_LENGTH / cellM;
/** How high a tree keeps out all of the light, of its height, and how wide, of its crown. */
const CLOSED = 0.85;
const SPREAD = 1.6;
/** Ways followed: one a metre, each less of the whole the farther from the window's middle. */
const WAYS = 2 * reachM + 1;

type Land = Pick<ChunkDescription, 'seed' | 'index' | 'start' | 'length' | 'middle'>;

/** How high a chunk's land and trees stand (m), cell by cell along the line, row after row out from it. */
export function landHeights(chunk: Land): Float32Array {
  const heights = new Float32Array(CELLS * rows);
  const { trees, hillTrees, tunnelHills } = chunk.middle;
  const cuttings = cuttingsIn(chunk.seed, chunk.start, chunk.start + chunk.length);
  if (cuttings.length > 0 || tunnelHills.length > 0) {
    for (let r = 0; r < rows; r++) {
      const lateral = fromM + (r + 0.5) * rowM;
      for (let c = 0; c < CELLS; c++) {
        const x = (c + 0.5) * cellM;
        let top = 0;
        for (const q of cuttings) if (chunk.start + x > q.x0 && chunk.start + x < q.x1) top = Math.max(top, cuttingHeight(q, chunk.start + x, lateral));
        for (const h of tunnelHills) top = Math.max(top, tunnelHillHeight(h.x1 - h.x0, h.peak, h.phase, x - h.x0, lateral));
        heights[r * CELLS + c] = top;
      }
    }
  }
  const stand = (t: Tree): void => {
    const row = Math.floor((t.lateral - fromM) / rowM);
    if (row < 0 || row >= rows || t.height < leastM) return;
    // Trees of a wood close up over the gaps between them, up to somewhat under their tops.
    const top = (t.ground ?? 0) + CLOSED * t.height;
    const half = SPREAD * t.crown;
    for (let c = Math.max(Math.ceil((t.x - half) / cellM - 0.5), 0); c < CELLS && (c + 0.5) * cellM <= t.x + half; c++) {
      const i = row * CELLS + c;
      heights[i] = Math.max(heights[i]!, top);
    }
  };
  for (const t of trees) stand(t);
  for (const t of hillTrees) stand(t);
  return heights;
}

export class LandShade {
  private readonly heights = new Map<number, Float32Array>();

  /** `shade`: how much of a low sun ahead the land keeps out of the carriage (0–1); `sun`: the way to it. */
  constructor(private readonly shade: IUniform<number>, private readonly sun: Readonly<Vector3>) {}

  /** Keep how high a chunk built stands; those long passed go. The sun is behind, so on the first of a ride the one before it, which is never built, is worked out too. */
  hold(chunk: Land): void {
    this.heights.set(chunk.index, landHeights(chunk));
    const before = chunk.index - 1;
    if (before >= 0 && !this.heights.has(before)) this.heights.set(before, landHeights(generateChunk(chunk.seed, before)));
    for (const k of this.heights.keys()) if (Math.abs(k - chunk.index) > 8) this.heights.delete(k);
  }

  /** How much what stands at a place along the line (world m) in a row keeps out (0–1) of a way `up` m high there: eased from cell to cell, so that no trunk comes over in a frame. */
  private at(x: number, row: number, up: number): number {
    const u = x / cellM - 0.5;
    const i = Math.floor(u);
    return this.cell(i, row, up) * (1 - u + i) + this.cell(i + 1, row, up) * (u - i);
  }

  private cell(i: number, row: number, up: number): number {
    const k = Math.floor(i / CELLS);
    return Math.min(Math.max(((this.heights.get(k)?.[row * CELLS + i - k * CELLS] ?? 0) - up) / clearM, 0), 1);
  }

  /** The train at `distance`. Allocates nothing. */
  update(distance: number): void {
    const { sun } = this;
    this.shade.value = 0;
    // Along the line, or down, it lights no seat; and high it clears all of this.
    if (sun.z > -LAND_SHADE.leastZ || sun.y <= 0) return;
    const way = (TRAVEL_SCREEN_X * sun.x) / -sun.z;
    const rise = (LAND_SHADE.lower * sun.y) / -sun.z;
    let kept = 0;
    let all = 0;
    for (let i = 0; i < WAYS; i++) {
      const from = i - reachM;
      const weight = 1 - Math.abs(from) / (reachM + 1);
      let over = 0;
      for (const share of LAND_SHADE.ways) {
        for (let r = 0; r < rows && over < 1; r++) {
          const out = fromM + (r + 0.5) * rowM + CAMERA_ACROSS_AISLE;
          over = Math.max(over, this.at(distance + from + share * way * out, r, SEAT_M + rise * out));
        }
      }
      kept += weight * over;
      all += weight;
    }
    this.shade.value = (LAND_SHADE.deep * kept) / all;
  }
}
