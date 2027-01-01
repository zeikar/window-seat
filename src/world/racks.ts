import { CHUNK_LENGTH, LEVEE_LILIES, LEVEE_WIDTH_M, RACKS, RICE } from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import type { ChunkDescription, GroundStrip } from './generate';

/*
 * What autumn puts on the paddies (#366): in those that are cut, which are the ones summer has in open water, the
 * racks their sheaves dry on, in rows along the line; and along the levees red spider lilies, in drifts. Pure
 * functions of a chunk's own fields, no Three.js: the same in every chunk a field reaches into, each thing the one's
 * its middle lies in. Only the season's drawing asks for them (render/vegetation/seasonPlants.ts): the world has summer's.
 */

/** A piece of a rack between two pairs of legs, or a clump of lilies: its middle, its height and half its width (m), and its own tone (0–1). */
export interface FieldPiece {
  readonly x: number;
  readonly lateral: number;
  readonly height: number;
  readonly half: number;
  readonly tone: number;
}

const SALT_RACK = 0x36601;
const SALT_LILIES = 0x36641;

const between = ([a, b]: readonly [number, number], t: number): number => a + (b - a) * t;

/** Whether a paddy is cut in autumn: in summer it stands in open water (generate.ts, paddyShade). */
export const isCut = (strip: GroundStrip): boolean => strip.cover === 'paddy' && (strip.shade * RICE.stages) % 1 < RICE.openShare;

/** The racks of a chunk's cut paddies, a piece for each of their spans. */
export function racksIn({ seed, length, middle }: ChunkDescription): FieldPiece[] {
  const out: FieldPiece[] = [];
  const { heightM, spanM, spans, apartM, rowM, edgeM, toM } = RACKS;
  for (const s of middle.groundStrips) {
    if (!isCut(s) || s.lateral0 > toM) continue;
    const r = (k: number): number => hash01(seed, s.parcel!, SALT_RACK + k);
    const edge = LEVEE_WIDTH_M + edgeM;
    const deep = s.lateral1 - s.lateral0 - 2 * edge;
    const rows = Math.max(1, Math.round(deep / rowM));
    for (let row = 0; row < rows; row++) {
      const lateral = s.lateral0 + edge + (Math.max(deep, 0) * (row + 0.35 + 0.3 * r(16 * row))) / rows;
      if (lateral > s.lateral1 - edge) continue;
      // From the field's end: a rack of a few spans, a gap to walk through, the next.
      let x = s.parcelX0 + edge + 5 * r(16 * row + 1);
      for (let i = 0; ; i++) {
        const n = Math.round(between(spans, r(16 * row + 2 + 2 * i)));
        const fit = Math.min(n, Math.floor((s.parcelX1 - edge - x) / spanM));
        if (fit < 1) break;
        for (let j = 0; j < fit; j++) {
          const at = x + (j + 0.5) * spanM;
          // A pole that sags here and stands there: never two spans quite as high.
          if (at >= 0 && at < length) out.push({ x: at, lateral, height: between(heightM, r(1024 * (row + 1) + 64 * i + j)), half: 0.555 * spanM, tone: between([0.3, 0.7], r(16 * row + i)) });
        }
        x += fit * spanM + between(apartM, r(16 * row + 3 + 2 * i));
      }
    }
  }
  return out;
}

/** The spider lilies on a chunk's levees: along the near one of a field, and out along those at its ends. */
export function leveeLilies({ seed, start, length, middle }: ChunkDescription): FieldPiece[] {
  const out: FieldPiece[] = [];
  const { heightM, wide, pitchM, toM, driftM, over } = LEVEE_LILIES;
  const put = (x: number, lateral: number, key: number): void => {
    const height = between(heightM, hash01(seed, key, SALT_LILIES));
    if (x >= 0 && x < length) out.push({ x, lateral, height, half: (height * wide) / 2, tone: hash01(seed, key, SALT_LILIES + 1) });
  };
  for (const s of middle.groundStrips) {
    if (s.cover !== 'paddy' || s.lateral0 > toM) continue;
    const rows = Math.round(s.lateral0 * 10) * 8192;
    const near = s.lateral0 + LEVEE_WIDTH_M / 2;
    for (let k = Math.ceil((start + s.x0 + 0.5) / pitchM); k * pitchM < start + Math.min(s.x1, CHUNK_LENGTH) - 0.5; k++) {
      // A drift of them, its clumps astray from their even places.
      if (valueNoise1D(seed, SALT_LILIES + 2, (k * pitchM) / driftM + s.lateral0) < over) continue;
      put((k + 0.5 * (hash01(seed, k + rows, SALT_LILIES + 3) - 0.5)) * pitchM - start, near + 0.3 * (hash01(seed, k + rows, SALT_LILIES + 4) - 0.5), k + rows);
    }
    for (const [end, x] of [s.parcelX0 + LEVEE_WIDTH_M / 2, s.parcelX1 - LEVEE_WIDTH_M / 2].entries()) {
      if (hash01(seed, s.parcel! * 2 + end, SALT_LILIES + 5) < over) continue;
      for (let i = 1; near + i * pitchM < Math.min(s.lateral1, toM); i++) if (valueNoise1D(seed, SALT_LILIES + 7 + end, (i * pitchM) / driftM + s.parcel!) > over - 0.15) put(x + 0.2 * (hash01(seed, s.parcel! * 64 + i, SALT_LILIES + 6) - 0.5), near + i * pitchM, s.parcel! * 128 + 64 * end + i);
    }
  }
  return out;
}
